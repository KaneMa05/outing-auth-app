// 온라인 관리반 과제·제출·자동 벌점 API.
// 학생: studentId + deviceToken(기기 인증) / 관리자: teacher_session 쿠키.
// 새 표는 RLS로 막혀 있어 이 API(서비스 역할)만 읽고 쓴다.
const crypto = require("crypto");
const Rules = require("../online-managed-rules.js");
const {
  COOKIE_NAME,
  getConfig,
  hasPermission,
  readCookie,
  readSessionToken,
} = require("./teacher-auth-utils");

const BUCKET = "online-managed-submissions";
const MAX_BODY_BYTES = 3 * 1024 * 1024;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const STUDENT_ACTIONS = new Set(["overview", "upload-photo", "submit", "study-check", "study-goal", "exemption-request", "daily-submit", "study-week", "monthly-report", "report-list", "report-get"]);
const ADMIN_ACTIONS = new Set([
  "admin-board",
  "admin-review",
  "admin-penalty-update",
  "admin-penalty-cancel",
  "admin-penalty-add",
  "admin-config-save",
  "admin-task-update",
  "admin-photo-urls",
  "admin-exemption-decide",
  "admin-daily-review",
  "admin-student-detail",
  "admin-consultation-add",
  "admin-report-board",
  "admin-report-draft",
  "admin-report-get",
  "admin-report-save",
  "admin-report-publish",
]);
const STUDENT_SELECT = "id,name,track,cohort,class_name,student_category,is_active,account_type,created_at,gender,fitness_excluded";
// 정시 판정은 최근 마감분만 다시 본다(매시 cron 기준). 더 오래된 과제는 이전 실행에서 이미 판정됐다.
const JUDGE_LOOKBACK_DAYS = 42;
const DAY_MS = 24 * 60 * 60 * 1000;
const { createPaging, chunk } = require("../lib/online-managed-paging.cjs");
const PENALTY_SELECT = "id,student_id,student_name,points,reason,manager_name,created_at,deleted_at,deleted_by,source,online_task_id,online_daily_task_id,rule_key,original_points,original_reason,edited_at,edited_by";

function storeConfig() {
  const url = String(process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) {
    const error = new Error("store_unavailable");
    error.status = 503;
    throw error;
  }
  return { url, key };
}

async function requestStore(method, path, body, headers = {}) {
  const { url, key } = storeConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method,
    signal: AbortSignal.timeout(10000),
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const error = new Error("store_error");
    error.status = response.status;
    error.detail = await response.text().catch(() => "");
    throw error;
  }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function requestStorage(method, path, body, headers = {}) {
  const { url, key } = storeConfig();
  const response = await fetch(`${url}/storage/v1/${path}`, {
    method,
    signal: AbortSignal.timeout(15000),
    headers: { apikey: key, Authorization: `Bearer ${key}`, ...headers },
    body,
  });
  if (!response.ok) {
    const error = new Error("storage_error");
    error.status = response.status;
    error.detail = await response.text().catch(() => "");
    throw error;
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function createService(deps = {}) {
  const store = deps.requestStore || requestStore;
  const storage = deps.requestStorage || requestStorage;
  const clock = deps.now || (() => new Date());
  // 응답 뒤에 이어서 할 일(Vercel waitUntil). 테스트는 (p) => p를 넣어 끝날 때까지 기다린다.
  const schedule = deps.schedule || ((promise) => require("@vercel/functions").waitUntil(promise));
  const q = encodeURIComponent;
  // 전역 스위치(env ONLINE_MANAGED_TASKS_ENABLED=true)가 꺼져 있으면 테스트 학번과 admin 계정만 기능을 쓴다.
  const access = {
    globalEnabled: () => process.env.ONLINE_MANAGED_TASKS_ENABLED === "true",
    testStudentIds: Rules.TEST_STUDENT_IDS,
    ...(deps.access || {}),
  };
  const isGlobal = () => access.globalEnabled() === true;
  const isTestStudent = (student) => access.testStudentIds.includes(String(student?.id ?? "").trim());
  const hasStudentAccess = (student) => (isGlobal() && Rules.isOpenCohort(student)) || isTestStudent(student);
  const paging = createPaging(store);
  const stage2 = require('../lib/online-managed-stage2.cjs').createStage2({
    store, clock, loadConfig, loadTasks, loadOnlineStudents, hasStudentAccess, isOnlineManagedStudent, requireAdmin,
  });
  // 학생 푸시(학습 알림). 실패해도 호출한 작업은 그대로 끝난다.
  const push = require("../lib/online-managed-push.cjs").createPush({ store, sender: deps.pushSender });
  const notify = (messages) => (messages.length ? push.notifyStudents(messages, "study") : Promise.resolve({ sent: 0, failed: 0, students: 0, skipped: "no_targets" }));
  const reports = require("../lib/online-managed-reports.cjs").createReports({
    store, clock, loadConfig, loadTasks, loadOnlineStudents, examSubmissionsFor, requireAdmin, stage2,
    push,
    isEligible: (student, config) => isOnlineManagedStudent(student) && hasStudentAccess(student) && inCohort(student, config),
  });
  const monthlyFitness = require("../lib/online-managed-monthly-fitness.cjs").createMonthlyFitness({ store, paging, q });
  const stage3 = require("../lib/online-managed-stage3.cjs").createStage3({
    store, clock, loadConfig, loadTasks, loadStudent, examSubmissionsFor, requireAdmin, stage2,
    isEligible: (student, config) => isOnlineManagedStudent(student) && hasStudentAccess(student) && inCohort(student, config),
  });

  async function loadConfig() {
    const rows = await store("GET", "online_managed_config?id=eq.default&select=data,updated_at&limit=1");
    return Rules.normalizeConfig(rows?.[0]?.data || {});
  }

  function isOnlineManagedStudent(student) {
    if (!student || student.is_active === false) return false;
    if (student.account_type && student.account_type !== "student") return false;
    const category = String(student.student_category || "").trim().toLowerCase();
    if (category) return category === "online_managed";
    return String(student.class_name || "").includes("온라인");
  }

  function inCohort(student, config) {
    if (!config.cohort) return true;
    return String(student.cohort ?? "") === String(config.cohort);
  }

  async function loadStudent(id) {
    const rows = await store("GET", `students?id=eq.${q(id)}&select=${STUDENT_SELECT}&limit=1`);
    return rows?.[0] || null;
  }

  async function authenticateStudent(body) {
    const { studentId, deviceToken } = body || {};
    if (typeof studentId !== "string" || !studentId.trim() || studentId.length > 64
      || typeof deviceToken !== "string" || !deviceToken || deviceToken.length > 256) {
      const error = new Error("invalid_request");
      error.status = 400;
      throw error;
    }
    // 기기 확인과 학생 조회를 함께 보내 왕복을 줄인다. 기기가 맞지 않으면 학생 정보는 쓰지 않는다.
    const [validation, student] = await Promise.all([
      store("POST", "rpc/validate_student_device", {
        p_student_id: studentId,
        p_device_token_hash: crypto.createHash("sha256").update(deviceToken).digest("hex"),
        p_client_display_mode: String(body.client?.displayMode || "").slice(0, 40) || null,
        p_client_user_agent: String(body.client?.userAgent || "").slice(0, 500) || null,
      }),
      loadStudent(studentId),
    ]);
    if (validation?.valid !== true) {
      const error = new Error("device_not_active");
      error.status = 403;
      throw error;
    }
    if (!isOnlineManagedStudent(student) || !hasStudentAccess(student)) {
      const error = new Error("online_managed_only");
      error.status = 403;
      throw error;
    }
    return student;
  }

  async function loadTasks(config, filter = "") {
    const cohort = q(config.cohort);
    return (await store("GET", `online_managed_tasks?cohort=eq.${cohort}&is_active=eq.true${filter}&select=*&order=due_at.asc`)) || [];
  }

  async function loadOnlineStudents(config) {
    if (!isGlobal() && !access.testStudentIds.length) return [];
    const testFilter = isGlobal() ? "" : `&id=in.(${access.testStudentIds.map(q).join(",")})`;
    const rows = await paging.getAll(`students?is_active=eq.true${testFilter}&select=${STUDENT_SELECT}`);
    return rows.filter((student) => isOnlineManagedStudent(student) && hasStudentAccess(student) && inCohort(student, config));
  }

  async function penaltyTotal(studentId) {
    const rows = (await store("GET", `penalties?student_id=eq.${q(studentId)}&deleted_at=is.null&select=${PENALTY_SELECT}&order=created_at.desc&limit=200`)) || [];
    return { total: rows.reduce((sum, row) => sum + (Number(row.points) || 0), 0), rows };
  }

  async function examSubmissionsFor(examId, studentIds) {
    if (studentIds?.length === 0) return { sections: [], submissions: [] };
    const sections = (await store("GET", `exam_sections?exam_id=eq.${q(examId)}&select=id,question_count,track,subject,is_active`)) || [];
    if (!sections.length) return { sections, submissions: [] };
    const ids = sections.map((section) => section.id).join(",");
    const path = (studentFilter) => `exam_submissions?exam_section_id=in.(${ids})${studentFilter}&status=eq.submitted&select=id,student_id,status,score,correct_count,submitted_at,created_at,exam_section_id`;
    const submissions = studentIds
      ? await paging.getAllIn(studentIds, (list) => path(`&student_id=in.(${list})`))
      : await paging.getAll(path(""));
    return { sections, submissions };
  }

  // 마감이 지난 과제의 미제출·지각을 자동 벌점으로 기록한다. 이미 있는(취소 포함) 같은 벌점은 다시 만들지 않는다.
  // 판정할 과제: 마감이 지났고, 최근 JUDGE_LOOKBACK_DAYS 안에 마감했고, 자동 벌점을 켠 시각 이후에 마감한 과제.
  function judgeableTasks(tasks, config, now) {
    const enabledAt = Date.parse(config?.autoPenaltyEnabledAt || "");
    const floor = now.getTime() - JUDGE_LOOKBACK_DAYS * DAY_MS;
    return tasks.filter((task) => {
      const due = new Date(task.due_at).getTime();
      const passed = task.kind === "daily_fitness" ? due <= now.getTime() : due < now.getTime();
      if (!passed || (task.kind === "weekly_exam" && !task.exam_id)) return false;
      if (due < floor) return false;
      // 켜기 전에 마감한 과제는 소급하지 않는다(값이 없는 기존 설정은 이전 동작 유지).
      if (Number.isFinite(enabledAt) && due < enabledAt) return false;
      return true;
    });
  }

  async function judgeTasks(tasks, students, config) {
    if (config && config.autoPenaltyEnabled !== true) return { created: 0, disabled: true };
    const now = clock();
    students = students.filter((s) => isOnlineManagedStudent(s) && hasStudentAccess(s) && (!config || inCohort(s, config)));
    const due = judgeableTasks(tasks, config, now);
    if (!due.length || !students.length) return { created: 0 };
    const studentIds = students.map((student) => student.id);
    const allowed = new Set(studentIds);
    const existing = [], submissions = [];
    const weeklyIds = due.filter((t) => t.kind !== "daily_fitness").map((t) => t.id);
    const dailyIds = due.filter((t) => t.kind === "daily_fitness" && allowed.has(t.student_id)).map((t) => t.id);
    // 1000행 잘림과 URL 한계를 피하도록 학생·과제 목록을 나눠 끝까지 읽는다.
    for (const sids of chunk(studentIds)) {
      const sf = `&student_id=in.(${sids.map(q).join(",")})`;
      for (const tids of chunk(weeklyIds)) {
        const tf = tids.map(q).join(",");
        const [penalties, rows] = await Promise.all([
          paging.getAll(`penalties?online_task_id=in.(${tf})${sf}&source=eq.auto&select=id,student_id,online_task_id,online_daily_task_id,rule_key`),
          paging.getAll(`online_managed_submissions?task_id=in.(${tf})${sf}&select=id,task_id,student_id,submitted_at,is_late`),
        ]);
        existing.push(...penalties); submissions.push(...rows);
      }
    }
    if (dailyIds.length) {
      // 일일 과제 id는 학생별이라 과제 id만으로 범위가 정해진다.
      const [penalties, rows] = await Promise.all([
        paging.getAllIn(dailyIds, (ids) => `penalties?online_daily_task_id=in.(${ids})&source=eq.auto&select=id,student_id,online_task_id,online_daily_task_id,rule_key`),
        paging.getAllIn(dailyIds, (ids) => `online_managed_daily_submissions?task_id=in.(${ids})&select=id,task_id,student_id,submitted_at,is_late`),
      ]);
      existing.push(...penalties.filter((row) => allowed.has(row.student_id)));
      submissions.push(...rows.filter((row) => allowed.has(row.student_id)));
    }
    const exemptions = await stage2.loadExemptions(students);
    const excused = new Set();
    due.forEach(t => students.forEach(s => {
      if (Rules.exemptionFor(t, s.id, exemptions)?.status === 'approved') excused.add(`${t.id}:${s.id}`);
    }));
    const existingKeys = new Set(existing.map((row) => `${row.online_task_id || row.online_daily_task_id}:${row.student_id}`));
    const studentMap = new Map(students.map((student) => [student.id, student]));
    const inserts = [];
    for (const task of due) {
      if (task.kind === "daily_fitness" && !allowed.has(task.student_id)) continue;
      let examSubmissions = [];
      if (task.kind === "weekly_exam") examSubmissions = (await examSubmissionsFor(task.exam_id, studentIds)).submissions;
      for (const item of Rules.judgeTask(task, students, { now, submissions, examSubmissions, excused })) {
        const key = `${task.id}:${item.student_id}`;
        // 미제출 벌점이 있으면 뒤늦게 내도 지각 벌점을 또 주지 않는다.
        if (existingKeys.has(key)) continue;
        const student = studentMap.get(item.student_id);
        inserts.push({
          student_id: item.student_id,
          student_name: student?.name || "",
          class_name: student?.class_name || "온라인 관리반",
          points: item.points,
          reason: item.reason,
          manager_name: "자동",
          source: "auto",
          online_task_id: task.kind === 'daily_fitness' ? null : task.id,
          online_daily_task_id: task.kind === 'daily_fitness' ? task.id : null,
          rule_key: item.rule_key,
        });
      }
    }
    let created = 0;
    const messages = [];
    for (const row of inserts) {
      try {
        const saved = await store("POST", "penalties", row, { Prefer: "return=representation" });
        created += saved?.length || 0;
        for (const penalty of saved || []) messages.push(penaltyMessage(penalty));
      } catch (error) {
        if (error.status !== 409) throw error; // 동시에 판정한 다른 요청이 먼저 넣은 경우.
      }
    }
    await notify(messages);
    return { created };
  }

  function penaltyMessage(penalty) {
    return {
      studentId: penalty.student_id,
      title: `벌점 ${penalty.points}점이 기록됐어요`,
      body: String(penalty.reason || "과제 기록에서 확인해 주세요.").slice(0, 200),
      url: "/#notifications",
      tag: `online-managed-penalty-${penalty.id}`,
    };
  }

  // 예약 알림(매시 cron): 마감 2시간 안쪽에 아직 내지 않은 과제, 열린 지 하루 안 된 이번 주 주간 체력 목표.
  // 보낸 알림은 online_managed_push_log에 남겨 두 번 보내지 않는다. 면제·제출한 과제는 보내지 않는다.
  const REMIND_BEFORE_MS = 2 * 60 * 60 * 1000;
  // 받침이 있으면 '을', 없으면 '를'.
  const objectParticle = (text) => {
    const code = String(text || "").trim().slice(-1).charCodeAt(0) - 0xac00;
    return code >= 0 && code <= 11171 && code % 28 ? "을" : "를";
  };
  async function remindAll(tasks, dailyTasks, students, config) {
    const now = clock();
    const exemptions = students.length ? await stage2.loadExemptions(students) : [];
    const studentIds = new Set(students.map((student) => student.id));
    const open = (task) => new Date(task.opens_at) <= now && now < new Date(task.due_at);
    const deadline = [...tasks, ...dailyTasks].filter((task) => open(task) && new Date(task.due_at) - now <= REMIND_BEFORE_MS
      && !(task.kind === "weekly_exam" && !task.exam_id));
    const fitness = tasks.filter((task) => task.kind === "weekly_fitness" && open(task) && now - new Date(task.opens_at) < DAY_MS);
    if (!students.length || (!deadline.length && !fitness.length)) return { candidates: 0, sent: 0 };
    const weeklyIds = [...new Set([...deadline, ...fitness].filter((task) => task.kind !== "daily_fitness" && task.kind !== "weekly_exam").map((task) => task.id))];
    const dailyIds = deadline.filter((task) => task.kind === "daily_fitness").map((task) => task.id);
    const submitted = new Set();
    for (const sids of chunk([...studentIds])) {
      const sf = `&student_id=in.(${sids.map(q).join(",")})`;
      if (weeklyIds.length) {
        for (const row of await paging.getAllIn(weeklyIds, (ids) => `online_managed_submissions?task_id=in.(${ids})${sf}&select=id,task_id,student_id`)) submitted.add(`${row.task_id}:${row.student_id}`);
      }
      if (dailyIds.length) {
        for (const row of await paging.getAllIn(dailyIds, (ids) => `online_managed_daily_submissions?task_id=in.(${ids})${sf}&select=id,task_id,student_id`)) submitted.add(`${row.task_id}:${row.student_id}`);
      }
    }
    for (const task of deadline.filter((item) => item.kind === "weekly_exam")) {
      const { submissions } = await examSubmissionsFor(task.exam_id, [...studentIds]);
      submissions.filter((row) => row.status === "submitted").forEach((row) => submitted.add(`${task.id}:${row.student_id}`));
    }
    const pending = (task, student) => !submitted.has(`${task.id}:${student.id}`) && Rules.exemptionFor(task, student.id, exemptions)?.status !== "approved";
    const candidates = [];
    const time = (iso) => Rules.formatKstDateTime(iso, { timeOnly: true });
    for (const task of deadline) {
      const targets = task.kind === "daily_fitness" ? students.filter((student) => student.id === task.student_id) : students;
      const label = task.kind === "daily_fitness" ? "일일 체력 과제" : task.kind === "weekly_exam" ? "주간평가 답안" : Rules.TASK_LABELS[task.kind] || "과제";
      const minutes = Math.max(1, Math.round((new Date(task.due_at) - now) / 60000));
      const before = minutes >= 60 ? `${Math.round(minutes / 60)}시간 전` : `${minutes}분 전`;
      for (const student of targets.filter((item) => pending(task, item))) {
        candidates.push({ key: `deadline_${task.id}_${student.id}`, kind: "deadline", studentId: student.id,
          title: `${label} 마감 ${before}`, body: `${task.title}${objectParticle(task.title)} ${time(task.due_at)}까지 제출해 주세요.`,
          url: "/#online-tasks", tag: `online-managed-deadline-${task.id}` });
      }
    }
    for (const task of fitness) {
      const dueKey = Rules.kstDateKey(task.due_at);
      const dueText = `${Rules.DOW_LABELS[Rules.kstWeekday(dueKey)]}요일 ${time(task.due_at)} 마감`;
      for (const student of students.filter((item) => pending(task, item))) {
        const targets = Rules.fitnessTargetsFor(task.targets, student.gender);
        const goals = (config.fitnessItems || []).filter((item) => targets[item.key]).map((item) => `${item.short || item.label} ${targets[item.key]}`).join(" · ");
        candidates.push({ key: `fitness_target_${task.id}_${student.id}`, kind: "fitness_target", studentId: student.id,
          title: "이번 주 주간 체력 목표", body: [goals, dueText].filter(Boolean).join(" · "),
          url: "/#online-tasks", tag: `online-managed-fitness-${task.id}` });
      }
    }
    if (!candidates.length) return { candidates: 0, sent: 0 };
    const sentKeys = new Set();
    for (const part of chunk(candidates.map((item) => item.key), 100)) {
      const rows = (await store("GET", `online_managed_push_log?key=in.(${part.map(q).join(",")})&select=key&limit=100`)) || [];
      rows.forEach((row) => sentKeys.add(row.key));
    }
    const fresh = candidates.filter((item) => !sentKeys.has(item.key));
    if (!fresh.length) return { candidates: candidates.length, sent: 0 };
    // 먼저 기록하고 보낸다(보내는 도중 실패해도 다음 실행에서 같은 알림을 또 보내지 않는다).
    for (const part of chunk(fresh, 100)) {
      await store("POST", "online_managed_push_log?on_conflict=key", part.map((item) => ({ key: item.key, student_id: item.studentId, kind: item.kind })),
        { Prefer: "resolution=ignore-duplicates,return=minimal" });
    }
    const result = await notify(fresh);
    return { candidates: candidates.length, queued: fresh.length, sent: result.sent || 0, skipped: result.skipped };
  }

  async function judgeAll() {
    const config = await loadConfig();
    const [tasks, students] = await Promise.all([loadTasks(config), loadOnlineStudents(config)]);
    await linkExams(config, tasks);
    const since = Rules.addDays(Rules.kstDateKey(clock()), -JUDGE_LOOKBACK_DAYS);
    const extra = await stage2.prepare(tasks, students, config, { since });
    const result = await judgeTasks([...tasks, ...extra.dailyTasks], students, config);
    if (students.length) {
      await refreshWeeklyRanks(tasks, students, { scheduled: true }).catch((error) => console.error("online_managed_rank_refresh_failed", error.message));
    }
    // 예약 알림은 자동 벌점 설정과 상관없이 보낸다. 실패해도 판정 결과는 그대로 돌려준다.
    const reminders = await remindAll(tasks, extra.dailyTasks, students, config)
      .catch((error) => { console.error("online_managed_remind_failed", error?.status || "", String(error?.message || "").slice(0, 120)); return { failed: true }; });
    return { ok: true, ...result, students: students.length, tasks: tasks.length, dailyTasks: extra.dailyTasks.length, reminders };
  }

  // scheduled(매시 cron)에서는 마감 후 26시간 안의 시험만 매번, 나머지(21일 이내)는 하루 한 번(한국 04시)만 다시 계산한다.
  async function refreshWeeklyRanks(tasks, students, { scheduled = false } = {}) {
    if (!students.length) return;
    const now = clock();
    const dailyRun = new Date(now.getTime() + 9 * 60 * 60 * 1000).getUTCHours() === 4;
    const recent = tasks.filter((task) => {
      if (task.kind !== "weekly_exam" || !task.exam_id) return false;
      const age = now - new Date(task.due_at);
      if (!(age > 0 && age < 21 * DAY_MS)) return false;
      return !scheduled || dailyRun || age < 26 * 60 * 60 * 1000;
    });
    const onlineIds = new Set(students.map((student) => student.id));
    for (const task of recent) {
      const { sections, submissions } = await examSubmissionsFor(task.exam_id, null);
      const rows = Rules.computeWeeklyRanks(sections, submissions)
        .filter((row) => onlineIds.has(row.student_id))
        .map((row) => ({ ...row, task_id: task.id, exam_id: task.exam_id, week_number: task.week_number, computed_at: now.toISOString() }));
      if (rows.length) {
        await store("POST", "online_managed_weekly_ranks?on_conflict=task_id,student_id", rows, {
          Prefer: "resolution=merge-duplicates,return=minimal",
        });
      }
    }
  }

  async function studentOverview(student) {
    const config = await loadConfig();
    const regularTasks = inCohort(student, config) ? await loadTasks(config) : [];
    // 시험 당일에 공개한 시험도 정시 실행을 기다리지 않고 바로 열리게 한다.
    if (regularTasks.some((task) => task.kind === "weekly_exam" && !task.exam_id && new Date(task.opens_at) <= clock() && clock() < new Date(task.due_at))) {
      await linkExams(config, regularTasks);
    }
    const extra = await stage2.prepare(regularTasks, [student], config);
    const tasks = [...regularTasks, ...extra.dailyTasks];
    const today = Rules.kstDateKey(clock());
    // 서로 기다릴 필요 없는 조회는 한꺼번에 보낸다. 벌점 합계만 자동 판정(벌점 기록)이 끝난 뒤 읽는다.
    const examIds = [...new Set(tasks.filter((task) => task.kind === "weekly_exam" && task.exam_id).map((task) => task.exam_id))];
    const [penalties, submissions, checks, examRows, dailySubmissions, reportList, studyTime, studyGoal] = await Promise.all([
      (inCohort(student, config) ? judgeTasks(tasks, [student], config) : Promise.resolve()).then(() => penaltyTotal(student.id)),
      store("GET", `online_managed_submissions?student_id=eq.${q(student.id)}&select=id,task_id,submitted_at,is_late,payload,review_status,review_note,reviewed_at&limit=500`),
      store("GET", `online_managed_study_checks?student_id=eq.${q(student.id)}&study_date=eq.${today}&select=items&limit=1`),
      Promise.all(examIds.map((examId) => examSubmissionsFor(examId, [student.id]))),
      stage2.dailySubmissions(extra.dailyTasks, [student]),
      reports.studentList(student),
      // 순공시간을 못 읽어도 홈은 연다. 0시간으로 오해하지 않게 null로 알린다.
      stage3.studyProgress(student).catch((error) => {
        console.error("online_managed_study_progress_failed", error?.status || "", String(error?.message || "").slice(0, 120));
        return null;
      }),
      stage3.studyGoal(student),
    ]);
    const examStatus = {};
    examIds.forEach((examId, index) => {
      const submitted = (examRows[index]?.submissions || []).filter((row) => row.status === "submitted");
      examStatus[examId] = submitted.length
        ? { submittedAt: submitted.map((row) => row.submitted_at || row.created_at).sort().pop(), count: submitted.length }
        : null;
    });
    // 낸 월간 체력평가의 종목별 순위(오프라인 학생과 같은 기수·성별 기준). 실패해도 화면은 연다.
    const monthlyFitnessRanks = await monthlyFitness.ranksFor(student, tasks, submissions || [])
      .catch((error) => { console.error("online_managed_monthly_rank_failed", error?.status || "", String(error?.message || "").slice(0, 120)); return {}; });
    return {
      ok: true,
      now: clock().toISOString(),
      monthlyFitness: monthlyFitnessRanks,
      config: {
        startDate: config.startDate,
        weekCount: config.weekCount,
        consultThreshold: config.consultThreshold,
        autoPenaltyEnabled: config.autoPenaltyEnabled,
        fitnessItems: config.fitnessItems,
        fitnessCafeUrl: config.fitnessCafeUrl,
      },
      // 학생에게는 본인 성별의 체력 목표만 보낸다.
      tasks: tasks.map((task) => (task.kind === "weekly_fitness" ? { ...task, targets: Rules.fitnessTargetsFor(task.targets, student.gender) } : task)),
      exemptions: extra.exemptions,
      submissions: [...(submissions || []), ...dailySubmissions],
      examStatus,
      penalties: {
        total: penalties.total,
        recent: penalties.rows.slice(0, 20).map((row) => ({
          id: row.id, points: row.points, reason: row.reason, created_at: row.created_at, source: row.source || "manual",
          online_task_id: row.online_task_id || null, online_daily_task_id: row.online_daily_task_id || null,
        })),
      },
      studyCheck: checks?.[0]?.items || {},
      studyTime,
      studyGoal,
      // 발행된 월간 리포트 목록(새 리포트 알림·보관함). 내용은 report-get으로 연다.
      reports: reportList,
      today,
    };
  }

  // 학생 기수의 활성 과제 하나만 읽는다(전체 과제 목록을 읽지 않아 오답노트 사진·제출이 빨라진다).
  async function loadStudentTask(student, taskId) {
    if (!/^[0-9a-f-]{36}$/i.test(taskId)) throw Object.assign(new Error("task_not_found"), { status: 404 });
    const [config, rows] = await Promise.all([
      loadConfig(),
      store("GET", `online_managed_tasks?id=eq.${q(taskId)}&is_active=eq.true&select=*&limit=1`),
    ]);
    const task = rows?.[0];
    if (!task || String(task.cohort ?? "") !== String(config.cohort ?? "")
      || (config.cohort && String(student.cohort ?? "") !== config.cohort)) {
      throw Object.assign(new Error("task_not_found"), { status: 404 });
    }
    return { task, config };
  }

  async function uploadPhoto(student, body) {
    let folder = `exemptions/${student.id}`;
    if (body.purpose !== "exemption") {
      const { task } = await loadStudentTask(student, String(body.taskId || ""));
      if (task.kind !== "wrong_note") throw Object.assign(new Error("task_not_found"), { status: 404 });
      if (new Date(task.opens_at) > clock()) throw Object.assign(new Error("not_open"), { status: 409 });
      folder = `${task.id}/${student.id}`;
    }
    const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(body.dataUrl || ""));
    if (!match) throw Object.assign(new Error("invalid_photo"), { status: 400 });
    const bytes = Buffer.from(match[2], "base64");
    if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) throw Object.assign(new Error("photo_too_large"), { status: 413 });
    const ext = match[1] === "jpeg" ? "jpg" : match[1];
    const path = `${folder}/${crypto.randomUUID()}.${ext}`;
    await storage("POST", `object/${BUCKET}/${path}`, bytes, {
      "Content-Type": `image/${match[1]}`,
      "x-upsert": "false",
      "cache-control": "31536000",
    });
    return { ok: true, path };
  }

  async function submit(student, body) {
    const taskId = String(body.taskId || "");
    // 과제·설정, 면제 신청, 기존 제출을 한 번에 읽는다.
    const [{ task, config }, exemptions, existing] = await Promise.all([
      loadStudentTask(student, taskId),
      stage2.loadExemptions([student]),
      /^[0-9a-f-]{36}$/i.test(taskId)
        ? store("GET", `online_managed_submissions?task_id=eq.${q(taskId)}&student_id=eq.${q(student.id)}&select=id,submitted_at,is_late,review_status&limit=1`)
        : [],
    ]);
    if (!["wrong_note", "weekly_fitness", "monthly_fitness"].includes(task.kind)) throw Object.assign(new Error("task_not_found"), { status: 404 });
    const now = clock();
    if (new Date(task.opens_at) > now) throw Object.assign(new Error("not_open"), { status: 409 });
    if (Rules.exemptionFor(task, student.id, exemptions)?.status === 'approved') throw Object.assign(new Error('task_excused'), { status: 409 });
    const validation = Rules.validateSubmissionPayload(task.kind, body.payload, {
      fitnessItems: config.fitnessItems,
      targets: Rules.fitnessTargetsFor(task.targets, student.gender),
      exemptKeys: [],
    });
    if (!validation.ok) throw Object.assign(new Error(validation.error), { status: 400 });
    if (task.kind === "wrong_note") {
      const prefix = `${task.id}/${student.id}/`;
      if (!validation.payload.photos.every((path) => path.startsWith(prefix) && !path.includes(".."))) {
        throw Object.assign(new Error("invalid_photo"), { status: 400 });
      }
    }
    const previous = existing?.[0];
    const late = now > new Date(task.due_at);
    // 기한 안에 낸 제출을 마감 뒤에 고치면 지각이 된다. 단, 조교가 반려한 제출은 다시 내도 기한 판정을 유지한다.
    const keepOnTime = previous && previous.review_status === "returned" && previous.is_late === false;
    const row = {
      task_id: task.id,
      student_id: student.id,
      submitted_at: now.toISOString(),
      is_late: keepOnTime ? false : late,
      payload: validation.payload,
      review_status: "unchecked",
      review_note: null,
      reviewed_by: null,
      reviewed_at: null,
      updated_at: now.toISOString(),
    };
    if (previous && late && !keepOnTime && previous.is_late === false) {
      throw Object.assign(new Error("already_submitted_on_time"), { status: 409 });
    }
    // 월간 체력평가는 내는 즉시 체력평가 기록(오프라인과 같은 순위)에 넣는다.
    if (task.kind === "monthly_fitness") row.payload = { ...row.payload, recorded: await monthlyFitness.record(student, task, validation.payload.records, now) };
    const saved = await store("POST", "online_managed_submissions?on_conflict=task_id,student_id", row, {
      Prefer: "resolution=merge-duplicates,return=representation",
    });
    return { ok: true, submission: saved?.[0] || row };
  }

  async function saveStudyCheck(student, body) {
    const today = Rules.kstDateKey(clock());
    const date = String(body.date || today);
    if (date !== today) throw Object.assign(new Error("today_only"), { status: 400 });
    const items = {};
    for (const key of ["lecture", "analysis", "mbt"]) {
      if (body.items?.[key] === true) items[key] = true;
    }
    await store("POST", "online_managed_study_checks?on_conflict=student_id,study_date", {
      student_id: student.id,
      study_date: date,
      items,
      updated_at: clock().toISOString(),
    }, { Prefer: "resolution=merge-duplicates,return=minimal" });
    return { ok: true, items };
  }

  async function adminBoard(session, body) {
    if (!isGlobal()) requireAdmin(session);
    const config = await loadConfig();
    const [regularTasks, students] = await Promise.all([loadTasks(config), loadOnlineStudents(config)]);
    await linkExams(config, regularTasks);
    const extra = await stage2.prepare(regularTasks, students, config);
    await judgeTasks([...regularTasks, ...extra.dailyTasks], students, config);
    // 석차 갱신은 학원 전체 답안을 읽어 오래 걸린다. 화면을 기다리게 하지 않고 응답 뒤에 이어서 한다.
    await schedule(refreshWeeklyRanks(regularTasks, students).catch((error) => console.error("online_managed_rank_refresh_failed", error.message)));
    const isAdmin = session.role === "admin";
    const visibleDailyTasks = isAdmin ? extra.dailyTasks : [];
    const tasks = [...regularTasks, ...visibleDailyTasks];
    const nowWeek = Rules.weekOfDate(config, Rules.kstDateKey(clock()));
    const taskWeekCount = Math.max(config.weekCount, ...visibleDailyTasks.map(t => t.week_number));
    const week = Rules.isDateKey(body.date)
      ? Rules.weekOfDate(config, body.date)
      : Math.min(Math.max(Number(body.week) || nowWeek || 1, 1), taskWeekCount);
    const weekTasks = tasks.filter((task) => task.week_number === week);
    const dailyTasks = visibleDailyTasks.filter((task) => task.week_number === week);
    const taskIds = weekTasks.filter(t => t.kind !== 'daily_fitness').map((task) => task.id);
    const studentIds = students.map((student) => student.id);
    const taskFilter = taskIds.map(q).join(",");
    const [submissions, penalties, exams, dailySubmissionRows] = await Promise.all([
      taskIds.length && studentIds.length
        ? paging.getAllIn(studentIds, (ids) => `online_managed_submissions?task_id=in.(${taskFilter})&student_id=in.(${ids})&select=*`)
        : [],
      studentIds.length
        ? paging.getAllIn(studentIds, (ids) => `penalties?student_id=in.(${ids})&deleted_at=is.null&select=${PENALTY_SELECT}`)
            .then((rows) => rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))))
        : [],
      store("GET", "exams?select=id,name,cohort,week_number,start_at,is_published&order=week_number.desc&limit=200"),
      stage2.dailySubmissions(dailyTasks, students),
    ]);
    const examStatus = {};
    const examTasks = weekTasks.filter((item) => item.kind === "weekly_exam" && item.exam_id);
    const examRows = await Promise.all(examTasks.map((task) => examSubmissionsFor(task.exam_id, studentIds)));
    for (const [index, task] of examTasks.entries()) {
      const rows = examRows[index].submissions;
      examStatus[task.id] = {};
      rows.filter((row) => row.status === "submitted").forEach((row) => {
        const current = examStatus[task.id][row.student_id];
        const at = row.submitted_at || row.created_at;
        examStatus[task.id][row.student_id] = { submittedAt: !current || at > current.submittedAt ? at : current.submittedAt, count: (current?.count || 0) + 1 };
      });
    }
    return {
      ok: true,
      now: clock().toISOString(),
      canWrite: session.role === "admin" || hasPermission(session, "penalties.write"),
      isAdmin,
      config,
      week,
      taskWeekCount,
      currentWeek: nowWeek,
      tasks,
      exemptions: isAdmin ? extra.exemptions : [],
      dailyTasks,
      dailySubmissions: dailySubmissionRows,
      students,
      submissions: submissions || [],
      penalties: (penalties || []).filter((row) => isAdmin || !row.online_daily_task_id),
      // 조교에게 숨긴 일일 체력 벌점도 누적 합계·상담/경고 표시에는 포함한다.
      hiddenPenaltyPoints: isAdmin ? {} : (penalties || []).filter((row) => row.online_daily_task_id).reduce((sums, row) => {
        sums[row.student_id] = (sums[row.student_id] || 0) + (Number(row.points) || 0);
        return sums;
      }, {}),
      exams: exams || [],
      examStatus,
    };
  }

  function requireWrite(session) {
    if (!isGlobal()) return requireAdmin(session);
    if (session.role !== "admin" && !hasPermission(session, "penalties.write")) {
      throw Object.assign(new Error("forbidden"), { status: 403 });
    }
  }

  function requireAdmin(session) {
    if (session.role !== "admin") throw Object.assign(new Error("forbidden"), { status: 403 });
  }

  async function adminReview(session, body) {
    requireWrite(session);
    const ids = (Array.isArray(body.submissionIds) ? body.submissionIds : []).map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 500);
    if (!ids.length || !["ok", "returned", "unchecked"].includes(body.decision)) throw Object.assign(new Error("invalid_request"), { status: 400 });
    const note = String(body.note || "").trim().slice(0, 500) || null;
    if (body.decision === "returned" && !note) throw Object.assign(new Error("note_required"), { status: 400 });
    const students = await loadOnlineStudents(await loadConfig());
    if (!students.length) return { ok: true, updated: [] };
    const updated = await store("PATCH", `online_managed_submissions?id=in.(${ids.join(",")})&student_id=in.(${students.map(s => q(s.id)).join(',')})`, {
      review_status: body.decision,
      review_note: note,
      reviewed_by: session.username || "admin",
      reviewed_at: clock().toISOString(),
      updated_at: clock().toISOString(),
    }, { Prefer: "return=representation" });
    const config = await loadConfig();
    const taskMap = new Map((await loadTasks(config)).map((task) => [task.id, task]));
    // 반려한 월간 체력평가는 다시 낼 때까지 체력평가 순위에서 뺀다.
    if (body.decision === "returned") {
      for (const row of updated || []) {
        const task = taskMap.get(row.task_id);
        if (task?.kind === "monthly_fitness") await monthlyFitness.withdraw(row.student_id, task);
      }
    }
    await notify(reviewMessages(updated || [], body, note, (row) => taskMap.get(row.task_id)?.title));
    return { ok: true, updated: updated || [] };
  }

  // 검수 알림: 반려는 항상, 이상 없음은 코멘트를 남겼을 때만(벌점과 함께 남기는 판정은 silent로 보내지 않는다).
  function reviewMessages(rows, body, note, titleOf) {
    if (!note || body.silent === true || !["returned", "ok"].includes(body.decision)) return [];
    return rows.map((row) => ({
      studentId: row.student_id,
      title: body.decision === "returned" ? "다시 제출해 주세요" : "조교 코멘트가 달렸어요",
      body: `${titleOf(row) || "과제"}: ${body.decision === "returned" ? note : `"${note}"`}`.slice(0, 200),
      url: "/#online-tasks",
      tag: `online-managed-review-${row.id}`,
    }));
  }

  async function reviewDailyWithPush(session, body) {
    const result = await stage2.reviewDaily(session, body);
    const note = String(body.note || "").trim().slice(0, 1000);
    const ids = [...new Set((result.updated || []).map((row) => row.task_id))];
    const titles = new Map();
    if (ids.length && note) {
      for (const row of await paging.getAllIn(ids, (list) => `online_managed_daily_tasks?id=in.(${list})&select=id,title`)) titles.set(row.id, row.title);
    }
    await notify(reviewMessages(result.updated || [], body, note, (row) => titles.get(row.task_id)));
    return result;
  }

  // 면제·예외 결정 알림.
  async function decideExemptionWithPush(session, body) {
    const result = await stage2.decideExemption(session, body);
    const row = result?.exemption;
    if (row?.student_id && ["approved", "rejected"].includes(row.status)) {
      const table = row.task_id ? "online_managed_tasks" : "online_managed_daily_tasks";
      const taskId = row.task_id || row.daily_task_id;
      const task = taskId ? (await store("GET", `${table}?id=eq.${q(taskId)}&select=title&limit=1`).catch(() => null))?.[0] : null;
      await notify([{
        studentId: row.student_id,
        title: row.status === "approved" ? "면제 신청이 승인됐어요" : "면제 신청이 반려됐어요",
        body: [task?.title, row.decision_note].filter(Boolean).join(" · ").slice(0, 200) || "면제·예외 신청에서 확인해 주세요.",
        url: "/#notifications",
        tag: `online-managed-exemption-${row.id}`,
      }]);
    }
    return result;
  }

  async function adminPenaltyAdd(session, body) {
    requireWrite(session);
    if (body.daily === true) requireAdmin(session);
    const points = Math.floor(Number(body.points));
    const reason = String(body.reason || "").trim().slice(0, 200);
    const ruleKey = ["format", "false_submission", "other"].includes(body.ruleKey) ? body.ruleKey : "other";
    if (!Number.isFinite(points) || points < 1 || points > 10 || !reason) throw Object.assign(new Error("invalid_request"), { status: 400 });
    const [student, config] = await Promise.all([loadStudent(String(body.studentId || "")), loadConfig()]);
    if (!isOnlineManagedStudent(student) || !hasStudentAccess(student) || !inCohort(student, config)) throw Object.assign(new Error("student_not_found"), { status: 404 });
    const taskId = /^[0-9a-f-]{36}$/i.test(String(body.taskId || "")) ? body.taskId : null;
    const dailyId = body.daily === true ? taskId : null;
    if (dailyId) await stage2.studentTask(student, dailyId, true);
    const saved = await store("POST", "penalties", {
      student_id: student.id,
      student_name: student.name,
      class_name: student.class_name || "온라인 관리반",
      points,
      reason,
      manager_name: String(body.managerName || session.username || "조교").slice(0, 40),
      source: "ta",
      online_task_id: dailyId ? null : taskId,
      online_daily_task_id: dailyId,
      rule_key: ruleKey,
    }, { Prefer: "return=representation" });
    if (saved?.[0]) await notify([penaltyMessage(saved[0])]);
    return { ok: true, penalty: saved?.[0] || null };
  }

  async function loadEditablePenalty(id, session) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id || ""))) throw Object.assign(new Error("invalid_request"), { status: 400 });
    const rows = await store("GET", `penalties?id=eq.${q(id)}&select=${PENALTY_SELECT}&limit=1`);
    const penalty = rows?.[0];
    if (!penalty || penalty.deleted_at) throw Object.assign(new Error("not_found"), { status: 404 });
    if (penalty.online_daily_task_id) requireAdmin(session);
    if (!["auto", "ta"].includes(penalty.source)) throw Object.assign(new Error("not_online_managed_penalty"), { status: 409 });
    if (!(await loadOnlineStudents(await loadConfig())).some(s => s.id === penalty.student_id)) throw Object.assign(new Error('not_found'), { status: 404 });
    return penalty;
  }

  async function adminPenaltyUpdate(session, body) {
    requireWrite(session);
    const penalty = await loadEditablePenalty(body.id, session);
    const points = Math.floor(Number(body.points));
    const reason = String(body.reason || "").trim().slice(0, 200);
    if (!Number.isFinite(points) || points < 1 || points > 10 || !reason) throw Object.assign(new Error("invalid_request"), { status: 400 });
    const updated = await store("PATCH", `penalties?id=eq.${q(penalty.id)}`, {
      points,
      reason,
      original_points: penalty.original_points ?? penalty.points,
      original_reason: penalty.original_reason ?? penalty.reason,
      edited_at: clock().toISOString(),
      edited_by: session.username || "admin",
    }, { Prefer: "return=representation" });
    return { ok: true, penalty: updated?.[0] || null };
  }

  async function adminPenaltyCancel(session, body) {
    requireWrite(session);
    const penalty = await loadEditablePenalty(body.id, session);
    const reason = String(body.reason || "").trim().slice(0, 200);
    if (!reason) throw Object.assign(new Error("reason_required"), { status: 400 });
    const updated = await store("PATCH", `penalties?id=eq.${q(penalty.id)}`, {
      deleted_at: clock().toISOString(),
      deleted_by: `${session.username || "admin"}: ${reason}`.slice(0, 240),
    }, { Prefer: "return=representation" });
    return { ok: true, penalty: updated?.[0] || null };
  }

  async function adminConfigSave(session, body) {
    requireAdmin(session);
    const input = body.config || {};
    const hasCafeUrl = Object.hasOwn(input, "fitnessCafeUrl");
    const cafeUrl = hasCafeUrl ? Rules.parseFitnessCafeUrl(input.fitnessCafeUrl) : null;
    if (hasCafeUrl && !cafeUrl) throw Object.assign(new Error("invalid_fitness_cafe_url"), { status: 400 });
    const previous = await loadConfig();
    const config = Rules.normalizeConfig({ ...input, fitnessCafeUrl: cafeUrl || previous.fitnessCafeUrl });
    // 켠 시각은 서버가 정한다. 계속 켜져 있으면 처음 켠 시각을 유지하고, 끄면 지운다.
    // 이 값이 생기기 전부터 켜져 있던 설정(값 없음)은 그대로 둬서 기존 판정을 바꾸지 않는다.
    config.autoPenaltyEnabledAt = !config.autoPenaltyEnabled ? null
      : previous.autoPenaltyEnabled ? (previous.autoPenaltyEnabledAt || null)
      : clock().toISOString();
    // 과제를 먼저 맞춘다. 도중에 실패하면 설정이 예전 값으로 남아, 다시 저장하면 이어서 맞춰진다.
    const synced = await syncTasks(previous, config);
    await store("POST", "online_managed_config?on_conflict=id", {
      id: "default",
      data: config,
      updated_by: session.username || "admin",
      updated_at: clock().toISOString(),
    }, { Prefer: "resolution=merge-duplicates,return=minimal" });
    return { ok: true, config, ...synced };
  }

  // 저장할 설정대로 주차별 과제를 맞춘다. 없는 과제는 만들고, 마감 전 과제는 이번에 설정이 바뀐 항목만 고친다.
  // 설정이 그대로인 항목은 두므로 과제별로 직접 고친 마감이나 꺼 둔 과제가 저장할 때마다 되돌아가지 않는다.
  async function syncTasks(previous, config) {
    const keyOf = (task) => `${task.week_number}:${task.kind}`;
    const before = new Map(Rules.buildTaskPlan({ ...previous, cohort: config.cohort }).map((task) => [keyOf(task), task]));
    const rows = (await store("GET", `online_managed_tasks?cohort=eq.${q(config.cohort)}&select=id,week_number,kind,title,opens_at,due_at,targets,is_active`)) || [];
    const existing = new Map(rows.map((task) => [keyOf(task), task]));
    const now = clock();
    const sameTimes = (a, b) => ["opens_at", "due_at"].every((key) => new Date(a[key]).getTime() === new Date(b[key]).getTime());
    // DB(jsonb)는 키 순서를 바꿔 돌려주므로 키를 정렬해 비교한다.
    const stable = (targets) => JSON.stringify(Object.entries(targets || {}).sort(([a], [b]) => (a < b ? -1 : 1)));
    const creates = [];
    const patches = [];
    for (const item of Rules.buildTaskPlan(config)) {
      const current = existing.get(keyOf(item));
      existing.delete(keyOf(item));
      if (!current) {
        creates.push(item);
        continue;
      }
      if (new Date(current.due_at) <= now) continue;
      const old = before.get(keyOf(item));
      const patch = {};
      if (current.title !== item.title) patch.title = item.title;
      if ((!old || !sameTimes(old, item)) && !sameTimes(current, item)) Object.assign(patch, { opens_at: item.opens_at, due_at: item.due_at });
      if ((!old || stable(old.targets) !== stable(item.targets)) && stable(current.targets) !== stable(item.targets)) patch.targets = item.targets;
      if (!old && current.is_active === false) patch.is_active = true;
      if (Object.keys(patch).length) patches.push({ id: current.id, patch });
    }
    // 주차 수를 줄여 빠진 과제는 지우지 않고 끈다(다시 늘리면 켜진다).
    for (const [key, current] of existing) {
      if (before.has(key) && current.is_active !== false && new Date(current.due_at) > now) patches.push({ id: current.id, patch: { is_active: false } });
    }
    // 여러 건을 동시에 보낸다(한 번에 8건씩).
    for (const part of chunk(creates, 8)) {
      await Promise.all(part.map((item) => store("POST", "online_managed_tasks", item, { Prefer: "return=minimal" })));
    }
    for (const part of chunk(patches, 8)) {
      await Promise.all(part.map(({ id, patch }) => store("PATCH", `online_managed_tasks?id=eq.${q(id)}`, { ...patch, updated_at: now.toISOString() }, { Prefer: "return=minimal" })));
    }
    return { created: creates.length, updated: patches.length };
  }

  // 아직 시험이 없는 주간평가에 같은 기수·주차의 시험을 잇는다. N주차의 주간평가는 지난주(N-1주차) 시험이다(Rules의 과제 제목과 같음).
  // 공개되어 학생이 응시할 수 있는 시험만 잇는다. 비공개 시험을 이으면 낼 수 없는 시험에 미제출 벌점이 생긴다.
  async function linkExams(config, tasks) {
    const now = clock();
    const waiting = tasks.filter((task) => task.kind === "weekly_exam" && !task.exam_id && new Date(task.due_at) > now);
    if (!waiting.length || !config.cohort) return;
    try {
      const exams = (await store("GET", `exams?cohort=eq.${q(config.cohort)}&is_published=eq.true&select=id,week_number,start_at&limit=200`)) || [];
      const used = new Set(tasks.map((task) => task.exam_id).filter(Boolean));
      for (const task of waiting) {
        const matches = exams.filter((exam) => Number(exam.week_number) === Math.max(1, task.week_number - 1) && !used.has(exam.id)
          && exam.start_at && new Date(exam.start_at) < new Date(task.due_at));
        if (matches.length !== 1) continue; // 같은 주차 시험이 여럿이면 관리자가 고른다.
        await store("PATCH", `online_managed_tasks?id=eq.${q(task.id)}&exam_id=is.null`, { exam_id: matches[0].id, updated_at: now.toISOString() }, { Prefer: "return=minimal" });
        task.exam_id = matches[0].id;
        used.add(task.exam_id);
      }
    } catch (error) {
      console.error("online_managed_exam_link_failed", error?.status || "", String(error?.message || "").slice(0, 120));
    }
  }

  async function adminTaskUpdate(session, body) {
    requireAdmin(session);
    const id = String(body.taskId || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw Object.assign(new Error("invalid_request"), { status: 400 });
    const patch = { updated_at: clock().toISOString() };
    if (body.examId !== undefined) patch.exam_id = /^[0-9a-f-]{36}$/i.test(String(body.examId || "")) ? body.examId : null;
    if (body.dueAt !== undefined) {
      const due = new Date(body.dueAt);
      if (!Number.isFinite(due.getTime())) throw Object.assign(new Error("invalid_due"), { status: 400 });
      patch.due_at = due.toISOString();
    }
    if (body.isActive !== undefined) patch.is_active = body.isActive === true;
    if (body.targets && typeof body.targets === "object") {
      const targets = {};
      Object.entries(body.targets).forEach(([key, value]) => {
        const number = Math.floor(Number(value));
        if (/^[a-z_]{1,20}$/.test(key) && Number.isFinite(number) && number > 0 && number < 1000) targets[key] = number;
      });
      patch.targets = targets;
    }
    const updated = await store("PATCH", `online_managed_tasks?id=eq.${q(id)}`, patch, { Prefer: "return=representation" });
    return { ok: true, task: updated?.[0] || null };
  }

  async function adminPhotoUrls(session, body) {
    // 병가 증빙은 건강 정보라 전역 스위치와 관계없이 admin만 본다.
    const evidence = body.exemptionId !== undefined;
    if (evidence || !isGlobal()) requireAdmin(session);
    const id = String((evidence ? body.exemptionId : body.submissionId) || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw Object.assign(new Error("invalid_request"), { status: 400 });
    const students = await loadOnlineStudents(await loadConfig());
    if (!students.length) return { ok: true, urls: [] };
    const rows = await store("GET", `${evidence ? "online_managed_exemptions" : "online_managed_submissions"}?id=eq.${q(id)}&student_id=in.(${students.map(s => q(s.id)).join(',')})&select=${evidence ? "evidence_photos" : "payload"}&limit=1`);
    const saved = evidence ? rows?.[0]?.evidence_photos : rows?.[0]?.payload?.photos;
    const photos = Array.isArray(saved) ? saved : [];
    if (!photos.length) return { ok: true, urls: [] };
    const signed = await storage("POST", `object/sign/${BUCKET}`, JSON.stringify({ expiresIn: 600, paths: photos }), {
      "Content-Type": "application/json",
    });
    const { url } = storeConfig();
    return {
      ok: true,
      urls: (signed || []).map((item) => (item.signedURL ? `${url}/storage/v1${item.signedURL}` : "")).filter(Boolean),
    };
  }

  return {
    authenticateStudent,
    studentOverview,
    uploadPhoto,
    submit,
    saveStudyCheck,
    adminBoard,
    adminReview,
    adminPenaltyAdd,
    adminPenaltyUpdate,
    adminPenaltyCancel,
    adminConfigSave,
    adminTaskUpdate,
    adminPhotoUrls,
    judgeTasks,
    judgeAll,
    requestExemption: stage2.requestExemption,
    decideExemption: decideExemptionWithPush,
    submitDaily: stage2.submitDaily,
    reviewDaily: reviewDailyWithPush,
    remindAll,
    saveStudyGoal: stage3.saveStudyGoal,
    studyWeek: stage3.studyWeek,
    monthlyReport: stage3.monthlyReport,
    studentDetail: stage3.studentDetail,
    addConsultation: stage3.addConsultation,
    reportBoard: reports.adminBoard,
    reportDraft: reports.adminDraft,
    reportGet: reports.adminGet,
    reportSave: reports.adminSave,
    reportPublish: reports.adminPublish,
    studentReports: reports.studentReports,
    studentReport: reports.studentReport,
    isOnlineManagedStudent,
  };
}

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body;
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > MAX_BODY_BYTES) throw Object.assign(new Error("body_too_large"), { status: 413 });
  }
  return JSON.parse(raw || "{}");
}

function readTeacherSession(req) {
  const { secret } = getConfig();
  return readSessionToken(readCookie(req, COOKIE_NAME), secret);
}

function createHandler(service = createService()) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).json({ ok: false, error: "method_not_allowed" });
    }
    let body;
    try {
      body = await readBody(req);
    } catch (error) {
      return res.status(error.status || 400).json({ ok: false, error: error.status === 413 ? "body_too_large" : "invalid_body" });
    }
    const action = String(body?.action || "");
    try {
      if (STUDENT_ACTIONS.has(action)) {
        const student = await service.authenticateStudent(body);
        if (action === "overview") return res.status(200).json(await service.studentOverview(student));
        if (action === "upload-photo") return res.status(200).json(await service.uploadPhoto(student, body));
        if (action === "submit") return res.status(200).json(await service.submit(student, body));
        if (action === "study-check") return res.status(200).json(await service.saveStudyCheck(student, body));
        if (action === "study-goal") return res.status(200).json(await service.saveStudyGoal(student, body));
        if (action === "exemption-request") return res.status(200).json(await service.requestExemption(student, body));
        if (action === "daily-submit") return res.status(200).json(await service.submitDaily(student, body));
        if (action === "study-week") return res.status(200).json(await service.studyWeek(student, body));
        if (action === "monthly-report") return res.status(200).json(await service.monthlyReport(student, body));
        if (action === "report-list") return res.status(200).json(await service.studentReports(student, body));
        if (action === "report-get") return res.status(200).json(await service.studentReport(student, body));
      }
      if (ADMIN_ACTIONS.has(action)) {
        const session = readTeacherSession(req);
        if (!session) return res.status(401).json({ ok: false, error: "unauthorized" });
        if (session.role !== "admin" && !hasPermission(session, "penalties.read")) {
          return res.status(403).json({ ok: false, error: "forbidden" });
        }
        const map = {
          "admin-board": service.adminBoard,
          "admin-review": service.adminReview,
          "admin-penalty-add": service.adminPenaltyAdd,
          "admin-penalty-update": service.adminPenaltyUpdate,
          "admin-penalty-cancel": service.adminPenaltyCancel,
          "admin-config-save": service.adminConfigSave,
          "admin-task-update": service.adminTaskUpdate,
          "admin-photo-urls": service.adminPhotoUrls,
          "admin-exemption-decide": service.decideExemption,
          "admin-daily-review": service.reviewDaily,
          "admin-student-detail": service.studentDetail,
          "admin-report-board": service.reportBoard,
          "admin-report-draft": service.reportDraft,
          "admin-report-get": service.reportGet,
          "admin-report-save": service.reportSave,
          "admin-report-publish": service.reportPublish,
          "admin-consultation-add": service.addConsultation,
        };
        return res.status(200).json(await map[action](session, body));
      }
      return res.status(400).json({ ok: false, error: "unknown_action" });
    } catch (error) {
      const status = error.status && error.status >= 400 && error.status < 600 ? error.status : 500;
      if (status >= 500) console.error("online_managed_api_error", action, error.message, error.detail || "");
      // 저장소 내부 오류 내용은 학생에게 보내지 않는다.
      const publicError = status >= 500 || error.message === "store_error" || error.message === "storage_error"
        ? "online_managed_unavailable" : error.message;
      return res.status(status >= 500 ? 503 : status).json({ ok: false, error: publicError });
    }
  };
}

module.exports = createHandler();
module.exports._private = { createService, createHandler, readBody };
