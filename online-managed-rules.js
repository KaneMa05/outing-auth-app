// 온라인 관리반 과제 규칙. 서버(api/online-managed.js)와 학생·관리자 화면이 같은 규칙을 쓴다.
// 모든 시각은 한국 시간(UTC+9, 서머타임 없음) 기준이다.
(function (root, factory) {
  const rules = factory();
  if (typeof module === "object" && module.exports) module.exports = rules;
  else root.OnlineManagedRules = rules;
})(typeof self !== "undefined" ? self : this, function () {
  const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const TASK_KINDS = ["weekly_exam", "wrong_note", "weekly_fitness", "monthly_fitness"];
  const TASK_LABELS = { weekly_exam: "주간평가", wrong_note: "오답노트", weekly_fitness: "주간 체력 과제", daily_fitness: "일일 체력 과제", monthly_fitness: "월간 체력평가" };
  // 월간 체력평가: 오프라인 체력평가와 같은 종목. 팔굽·윗몸은 1분 동안 한 개수, 악력은 기구가 있을 때만(선택).
  // key는 fitness_scores 열 이름과 맞춘다.
  const MONTHLY_FITNESS_ITEMS = Object.freeze([
    Object.freeze({ key: "push_up_count", label: "팔굽혀펴기", short: "팔굽", unit: "회", seconds: 60, max: 999 }),
    Object.freeze({ key: "sit_up_count", label: "윗몸일으키기", short: "윗몸", unit: "회", seconds: 60, max: 999 }),
    Object.freeze({ key: "grip_strength", label: "악력", short: "악력", unit: "kg", optional: true, max: 99.9, decimals: 1 }),
  ]);
  const DOW_LABELS = ["월", "화", "수", "목", "금", "토", "일"];

  // 운영에 숨겨서 배포할 때 이 학번만 온관반 과제 기능을 쓴다(전역 스위치가 꺼진 동안).
  // 서버와 화면이 같은 목록을 쓴다. 개강 전 실제 공개 시점에 전역 스위치를 켠다.
  const TEST_STUDENT_IDS = Object.freeze(["99001"]);

  function isTestStudentId(id) {
    return TEST_STUDENT_IDS.includes(String(id ?? "").trim());
  }

  // 전역 스위치를 켜도 이 기수부터만 과제 기능이 열린다. 이전 기수 온관반은 기존 화면을 그대로 쓴다.
  const FIRST_OPEN_COHORT = 19;

  function isOpenCohort(student) {
    return Number(student?.cohort) >= FIRST_OPEN_COHORT;
  }

  const DEFAULT_CONFIG = Object.freeze({
    cohort: "",
    startDate: "2026-12-28",
    weekCount: 14,
    examStartWeek: 2,
    wrongNoteStartWeek: 2,
    consultThreshold: 10,
    fitnessCafeUrl: "https://cafe.naver.com/2027ronpark1",
    // 자동 벌점은 관리자가 켤 때만 기록한다(테스트 중 실제 학생에게 벌점이 생기지 않게).
    autoPenaltyEnabled: false,
    deadlines: {
      weekly_exam: { dow: 0, time: "15:00" },
      wrong_note: { dow: 1, time: "13:00" },
      weekly_fitness: { dow: 6, time: "12:00" },
      monthly_fitness: { dow: 6, time: "12:00" },
    },
    // 설 연휴(7주차): 주간평가 수요일, 오답노트 목요일.
    weekOverrides: {
      7: { weekly_exam: { dow: 2 }, wrong_note: { dow: 3 } },
    },
    fitnessItems: [
      { key: "pushup", label: "팔굽혀펴기", short: "팔굽", minutes: 1 },
      { key: "situp", label: "윗몸일으키기", short: "윗몸", minutes: 2 },
      { key: "squat", label: "스쿼트", short: "스쿼트", minutes: 3 },
    ],
    fitnessTargets: {},
  });

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function parseFitnessCafeUrl(value) {
    if (typeof value !== "string") return null;
    const match = /^https:\/\/cafe\.naver\.com\/([a-z\d_-]+)\/?$/i.exec(value.trim());
    return match ? `https://cafe.naver.com/${match[1]}` : null;
  }

  function fitnessCafeUrl(config) {
    return parseFitnessCafeUrl(config?.fitnessCafeUrl) || DEFAULT_CONFIG.fitnessCafeUrl;
  }

  function normalizeConfig(input) {
    const base = clone(DEFAULT_CONFIG);
    const data = input && typeof input === "object" ? input : {};
    const config = { ...base, ...data };
    config.deadlines = { ...base.deadlines };
    TASK_KINDS.forEach((kind) => {
      config.deadlines[kind] = { ...base.deadlines[kind], ...(data.deadlines?.[kind] || {}) };
    });
    config.weekOverrides = data.weekOverrides && typeof data.weekOverrides === "object" ? data.weekOverrides : base.weekOverrides;
    config.fitnessItems = Array.isArray(data.fitnessItems) && data.fitnessItems.length ? data.fitnessItems : base.fitnessItems;
    config.fitnessTargets = data.fitnessTargets && typeof data.fitnessTargets === "object" ? data.fitnessTargets : {};
    config.fitnessCafeUrl = fitnessCafeUrl(data);
    config.cohort = String(config.cohort || "").trim();
    if (!isDateKey(config.startDate) || kstWeekday(config.startDate) !== 0) config.startDate = base.startDate;
    config.weekCount = clampInt(config.weekCount, 1, 60, base.weekCount);
    config.examStartWeek = clampInt(config.examStartWeek, 1, 60, base.examStartWeek);
    config.wrongNoteStartWeek = clampInt(config.wrongNoteStartWeek, 1, 60, base.wrongNoteStartWeek);
    config.consultThreshold = clampInt(config.consultThreshold, 1, 99, base.consultThreshold);
    config.autoPenaltyEnabled = data.autoPenaltyEnabled === true;
    // 자동 벌점을 켠 시각(서버가 저장). 이 시각 전에 마감한 과제는 자동 판정하지 않는다.
    const enabledAt = Date.parse(data.autoPenaltyEnabledAt || "");
    config.autoPenaltyEnabledAt = config.autoPenaltyEnabled && Number.isFinite(enabledAt) ? new Date(enabledAt).toISOString() : null;
    return config;
  }

  function clampInt(value, min, max, fallback) {
    const number = Math.floor(Number(value));
    return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
  }

  function isDateKey(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) && Number.isFinite(Date.parse(`${value}T00:00:00Z`));
  }

  function isTime(value) {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ""));
  }

  // 'YYYY-MM-DD' + 'HH:MM' (한국 시간) → Date
  function kstDateTime(dateKey, time = "00:00") {
    const [y, m, d] = dateKey.split("-").map(Number);
    const [hh, mm] = (isTime(time) ? time : "00:00").split(":").map(Number);
    return new Date(Date.UTC(y, m - 1, d, hh, mm) - KST_OFFSET_MS);
  }

  function addDays(dateKey, days) {
    const [y, m, d] = dateKey.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
  }

  function kstDateKey(date = new Date()) {
    return new Date(new Date(date).getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
  }

  // 0 = 월요일 … 6 = 일요일
  function kstWeekday(dateKey) {
    const [y, m, d] = dateKey.split("-").map(Number);
    return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  }

  function weekMonday(config, weekNumber) {
    return addDays(config.startDate, (weekNumber - 1) * 7);
  }

  function weekOfDate(config, dateKey) {
    const diff = Math.floor((Date.parse(`${dateKey}T00:00:00Z`) - Date.parse(`${config.startDate}T00:00:00Z`)) / DAY_MS);
    if (diff < 0) return 0;
    return Math.floor(diff / 7) + 1;
  }

  function deadlineFor(config, weekNumber, kind) {
    const override = config.weekOverrides?.[weekNumber]?.[kind] || config.weekOverrides?.[String(weekNumber)]?.[kind] || {};
    const base = config.deadlines[kind];
    const dow = clampInt(override.dow ?? base.dow, 0, 6, base.dow);
    const time = isTime(override.time) ? override.time : base.time;
    return { dow, time, dateKey: addDays(weekMonday(config, weekNumber), dow) };
  }

  // 그 달의 마지막 일요일이 들어 있는 주(월~일)에 월간 체력평가를 낸다.
  function isMonthlyFitnessWeek(config, weekNumber) {
    const sunday = addDays(weekMonday(config, weekNumber), 6);
    return addDays(sunday, 7).slice(0, 7) !== sunday.slice(0, 7);
  }

  // 체력평가 기록의 평가 월(YYYY-MM): 마감일(한국 시간)이 속한 달.
  function monthlyFitnessMonth(task) {
    return kstDateKey(task.due_at).slice(0, 7);
  }

  function taskTitle(kind, weekNumber, config) {
    if (kind === "monthly_fitness") {
      const month = Number(addDays(weekMonday(config, weekNumber), 6).slice(5, 7));
      return `${month}월 월간 체력평가`;
    }
    if (kind === "weekly_fitness") return `${weekNumber}주차 주간 체력 과제`;
    // 월요일 주간평가와 오답노트는 지난주 진도를 다룬다.
    return `${Math.max(1, weekNumber - 1)}주차 ${TASK_LABELS[kind]}`;
  }

  function buildTaskPlan(input) {
    const config = normalizeConfig(input);
    const plan = [];
    for (let week = 1; week <= config.weekCount; week += 1) {
      const monday = weekMonday(config, week);
      const examDeadline = deadlineFor(config, week, "weekly_exam");
      const examOpens = kstDateTime(examDeadline.dateKey, "00:00");
      const examDue = kstDateTime(examDeadline.dateKey, examDeadline.time);
      if (week >= config.examStartWeek) {
        plan.push({
          cohort: config.cohort,
          week_number: week,
          kind: "weekly_exam",
          title: taskTitle("weekly_exam", week),
          opens_at: examOpens.toISOString(),
          due_at: examDue.toISOString(),
          targets: {},
        });
      }
      if (week >= config.wrongNoteStartWeek) {
        const deadline = deadlineFor(config, week, "wrong_note");
        // 오답노트는 주간평가와 함께 열린다(일찍 시험을 본 학생이 바로 정리해 낼 수 있게).
        let opens = week >= config.examStartWeek ? examOpens : kstDateTime(monday, "00:00");
        const due = kstDateTime(deadline.dateKey, deadline.time);
        if (opens >= due) opens = new Date(due.getTime() - DAY_MS);
        plan.push({
          cohort: config.cohort,
          week_number: week,
          kind: "wrong_note",
          title: taskTitle("wrong_note", week),
          opens_at: opens.toISOString(),
          due_at: due.toISOString(),
          targets: {},
        });
      }
      const fitness = deadlineFor(config, week, "weekly_fitness");
      plan.push({
        cohort: config.cohort,
        week_number: week,
        kind: "weekly_fitness",
        title: taskTitle("weekly_fitness", week),
        opens_at: kstDateTime(monday, "00:00").toISOString(),
        due_at: kstDateTime(fitness.dateKey, fitness.time).toISOString(),
        targets: fitnessTargetsForWeek(config, week),
      });
      if (isMonthlyFitnessWeek(config, week)) {
        const monthly = deadlineFor(config, week, "monthly_fitness");
        plan.push({
          cohort: config.cohort,
          week_number: week,
          kind: "monthly_fitness",
          title: taskTitle("monthly_fitness", week, config),
          opens_at: kstDateTime(monday, "00:00").toISOString(),
          due_at: kstDateTime(monthly.dateKey, monthly.time).toISOString(),
          targets: {},
        });
      }
    }
    return plan;
  }

  function fitnessTargetsForWeek(config, week) {
    const saved = config.fitnessTargets?.[week] || config.fitnessTargets?.[String(week)] || {};
    const targets = {};
    config.fitnessItems.forEach((item) => {
      // pushup = 기본(남) 목표, pushup_female = 여학생 목표, pushup_seconds = 그 주 제한 시간(초). 뒤 둘은 다를 때만 있다.
      [item.key, `${item.key}_female`, `${item.key}_seconds`].forEach((key) => {
        const value = Math.floor(Number(saved[key]));
        if (Number.isFinite(value) && value > 0) targets[key] = value;
      });
    });
    return targets;
  }

  function isFemale(gender) {
    return ["여", "여자", "여성", "female", "f"].includes(String(gender || "").trim().toLowerCase());
  }

  // 학생 성별에 맞는 목표만 남긴다. 여학생 목표가 없는 종목은 기본 목표를 쓴다.
  function fitnessTargetsFor(targets, gender) {
    const result = {};
    Object.entries(targets || {}).forEach(([key, value]) => {
      if (!key.endsWith("_female")) result[key] = (isFemale(gender) && targets[`${key}_female`]) || value;
    });
    return result;
  }

  function fitnessTimeLabel(item, targets) {
    const seconds = Number(targets?.[`${item.key}_seconds`]) || item.minutes * 60;
    return [seconds >= 60 ? `${Math.floor(seconds / 60)}분` : "", seconds % 60 ? `${seconds % 60}초` : ""].filter(Boolean).join(" ");
  }

  function evaluateFitness(items, targets, counts, exemptKeys = []) {
    const exempt = new Set(exemptKeys || []);
    const rows = (items || []).map((item) => {
      const target = Number(targets?.[item.key]) || 0;
      const isExempt = exempt.has(item.key);
      const raw = counts?.[item.key];
      const value = raw === "" || raw === null || raw === undefined ? null : Math.floor(Number(raw));
      const valid = value !== null && Number.isFinite(value) && value >= 0 && value <= 999;
      const diff = valid && target ? value - target : null;
      return {
        key: item.key,
        label: item.label,
        time: fitnessTimeLabel(item, targets),
        target,
        value: valid ? value : null,
        exempt: isExempt,
        diff,
        met: isExempt || !target || (valid && value >= target),
      };
    });
    return {
      rows,
      complete: rows.every((row) => row.exempt || row.value !== null),
      underQuota: rows.some((row) => !row.exempt && row.target && row.value !== null && row.value < row.target),
    };
  }

  function validateSubmissionPayload(kind, payload, options = {}) {
    const data = payload && typeof payload === "object" ? payload : {};
    if (kind === "wrong_note") {
      const photos = Array.isArray(data.photos) ? data.photos.filter((p) => typeof p === "string" && p.length < 300) : [];
      if (!photos.length) return { ok: false, error: "photo_required" };
      if (photos.length > 10) return { ok: false, error: "too_many_photos" };
      if (data.confirmed !== true) return { ok: false, error: "confirm_required" };
      return { ok: true, payload: { photos, confirmed: true } };
    }
    if (kind === "weekly_fitness" || kind === "daily_fitness") {
      const items = options.fitnessItems || DEFAULT_CONFIG.fitnessItems;
      const exempt = Array.isArray(options.exemptKeys) ? options.exemptKeys : [];
      const counts = {};
      for (const item of items) {
        if (exempt.includes(item.key)) continue;
        const value = Math.floor(Number(data.counts?.[item.key]));
        if (!Number.isFinite(value) || value < 0 || value > 999 || String(data.counts?.[item.key] ?? "").trim() === "") {
          return { ok: false, error: "count_required", item: item.key };
        }
        counts[item.key] = value;
      }
      if (data.cafeUploaded !== true) return { ok: false, error: "cafe_upload_required" };
      const evaluation = evaluateFitness(items, options.targets || {}, counts, exempt);
      return { ok: true, payload: { counts, cafeUploaded: true, exempt, underQuota: evaluation.underQuota } };
    }
    if (kind === "monthly_fitness") {
      const records = {};
      for (const item of MONTHLY_FITNESS_ITEMS) {
        const raw = String(data.records?.[item.key] ?? "").trim();
        if (!raw) {
          if (item.optional) { records[item.key] = null; continue; }
          return { ok: false, error: "count_required", item: item.key };
        }
        const number = Number(raw);
        const factor = 10 ** (item.decimals || 0);
        const value = Math.round(number * factor) / factor;
        if (!Number.isFinite(number) || value < 0 || value > item.max || (!item.decimals && !Number.isInteger(number))) {
          return { ok: false, error: "count_required", item: item.key };
        }
        records[item.key] = value;
      }
      if (data.cafeUploaded !== true) return { ok: false, error: "cafe_upload_required" };
      return { ok: true, payload: { records, cafeUploaded: true } };
    }
    return { ok: false, error: "unsupported_kind" };
  }

  // 마감이 지난 과제의 자동 벌점 대상. 같은 규칙은 DB의 고유 인덱스가 한 번만 들어가게 막는다.
  // 주간평가는 응시 기록이 하나도 없을 때만 자동 부여한다(일부 과목만 낸 경우는 조교가 판단).
  function judgeTask(task, students, context = {}) {
    const now = context.now ? new Date(context.now) : new Date();
    const due = new Date(task.due_at);
    if (!task.is_active && task.is_active !== undefined) return [];
    if (task.kind === "daily_fitness" ? !(due <= now) : !(due < now)) return [];
    if (task.kind === "weekly_exam" && !task.exam_id) return [];
    const result = [];
    const label = TASK_LABELS[task.kind];
    for (const student of students) {
      if (task.student_id && task.student_id !== student.id) continue;
      if (student.created_at && new Date(student.created_at) > due) continue;
      if (context.excused?.has?.(`${task.id}:${student.id}`)) continue;
      let submittedAt = null;
      if (task.kind === "weekly_exam") {
        const times = (context.examSubmissions || [])
          .filter((row) => row.student_id === student.id && row.status === "submitted")
          .map((row) => new Date(row.submitted_at || row.created_at).getTime())
          .filter(Number.isFinite);
        if (times.length) submittedAt = new Date(Math.max(...times));
      } else {
        const submission = (context.submissions || []).find((row) => row.task_id === task.id && row.student_id === student.id);
        if (submission) submittedAt = submission.is_late === false ? new Date(Math.min(due.getTime(), new Date(submission.submitted_at).getTime())) : new Date(submission.submitted_at);
      }
      if (!submittedAt) {
        result.push({ student_id: student.id, rule_key: "missing", points: 1, reason: `${task.title} 미제출 (자동)` });
      } else if (submittedAt > due && task.kind !== "weekly_exam") {
        // 주간평가는 응시 기록이 하나라도 있으면 자동 벌점을 주지 않는다(늦은 응시는 조교가 판단).
        result.push({ student_id: student.id, rule_key: "late", points: 1, reason: `${task.title} 기한 미준수 (자동)` });
      }
    }
    return result;
  }

  // 승인된 전 주 체력 면제는 그 과제로부터 만들어진 일일 체력에도 적용한다.
  function exemptionFor(task, studentId, exemptions = []) {
    const matches = exemptions.filter((row) => row.student_id === studentId &&
      (row.task_id === task.id || row.daily_task_id === task.id || (task.source_task_id && row.task_id === task.source_task_id)));
    return matches.find((row) => row.status === "approved") || matches.find((row) => row.status === "pending") || matches[0] || null;
  }

  function penaltyStanding(total, consultThreshold = 10) {
    if (total >= 15) return { key: "removal", label: "강퇴 대상 · 관리자 확인 필요" };
    if (total >= 13) return { key: "warning", label: "최종 경고" };
    if (total >= consultThreshold) return { key: "consult", label: "상담 필요" };
    if (total >= consultThreshold - 2) return { key: "near", label: "상담 임박" };
    return { key: "normal", label: "" };
  }

  function studyWeek(curriculum, config, week, track, checks = [], throughDate = "") {
    const recorded = new Map(checks.map((row) => [row.study_date, row.items || {}]));
    const monday = weekMonday(config, week);
    return Array.from({ length: 7 }, (_, day) => {
      const date = addDays(monday, day);
      const { lessons, offDay } = lessonsForDate(curriculum, date, track, config.startDate);
      const orientation = lessons.length === 1 && /오리엔테이션|OT/.test(lessons[0].text);
      const items = studyChecklistFor(lessons, { orientation }).map(({ key, label }) => ({
        key, label, completed: recorded.get(date)?.[key] === true,
      }));
      return { date, lessons, offDay, items, elapsed: !throughDate || date <= throughDate };
    });
  }

  function taskRecord(task, studentId, now, submissions, exemptions, rank) {
    const exemption = exemptionFor(task, studentId, exemptions);
    const submission = submissions.find((row) => row.task_id === task.id);
    const due = new Date(task.due_at);
    const isClosed = task.kind === "daily_fitness" ? now >= due : now > due;
    let status = isClosed ? "missing" : now < new Date(task.opens_at) ? "upcoming" : "open";
    if (task.kind === "weekly_exam") {
      if (!task.exam_id) status = "unlinked";
      else if (rank) status = "submitted";
    } else if (submission) {
      status = submission.review_status === "returned" ? "returned" : submission.is_late ? "late" : "submitted";
    }
    if (exemption?.status === "approved") status = "excused";
    return {
      id: task.id, title: task.title, kind: task.kind, date: task.task_date || kstDateKey(task.due_at),
      dueAt: task.due_at, week: task.week_number, status,
      submittedAt: submission?.submitted_at || null,
      exemptionStatus: exemption?.status || null,
    };
  }

  function buildNotices({ studentId, data, now }) {
    const notices = [];
    const standing = penaltyStanding(data.penalties?.total || 0, data.config?.consultThreshold);
    if (["warning", "removal", "consult"].includes(standing.key)) {
      notices.push({ kind: "standing", title: standing.label, detail: "누적 벌점 " + data.penalties.total + "점" });
    }
    for (const task of data.tasks || []) {
      const exemption = exemptionFor(task, studentId, data.exemptions);
      const submission = data.submissions?.find((row) => row.task_id === task.id);
      if (exemption?.status === "approved") continue;
      if (submission?.review_status === "returned") {
        const closedDaily = task.kind === "daily_fitness" && now >= new Date(task.due_at);
        notices.push({ kind: "returned", taskId: task.id, title: (closedDaily ? "검수 반려 · " : "다시 제출 · ") + task.title,
          detail: submission.review_note || "제출물을 확인해 주세요." });
        continue;
      }
      if (submission || (task.kind === "weekly_exam" && (!task.exam_id || data.examStatus?.[task.exam_id]))) continue;
      const remaining = Date.parse(task.due_at) - now.getTime();
      if (remaining <= 0 || remaining > DAY_MS || now < new Date(task.opens_at)) continue;
      notices.push({ kind: "deadline", taskId: task.id, title: "마감 예정 · " + task.title, detail: formatKstDateTime(task.due_at) + "까지" });
    }
    // 발행됐지만 아직 열어 보지 않은 월간 리포트.
    for (const row of data.reports || []) {
      if (row.viewed_at || !row.published_at) continue;
      notices.push({ kind: "report", reportId: row.id, title: "월간 리포트 도착 · " + row.week_from + "~" + row.week_to + "주차",
        detail: "담당 선생님 코멘트와 이번 회차 기록을 확인해 보세요." });
    }
    for (const row of data.exemptions || []) {
      if (row.status === "pending" || now.getTime() - Date.parse(row.decided_at) > 30 * DAY_MS) continue;
      const task = data.tasks.find((item) => item.id === (row.task_id || row.daily_task_id));
      notices.push({ kind: row.status === "approved" ? "approved" : "rejected", title: (row.status === "approved" ? "면제 승인" : "면제 반려") + " · " + (task?.title || "과제"),
        detail: row.decision_note || "면제·예외 신청에서 확인할 수 있어요." });
    }
    return notices;
  }

  // 같은 시험의 과목 점수를 합쳐 전체 석차(온·오프 통합)를 만든다. 동점은 같은 등수.
  function computeWeeklyRanks(sections, submissions) {
    const sectionMap = new Map((sections || []).map((section) => [section.id, section]));
    const byStudent = new Map();
    for (const row of submissions || []) {
      if (row.status !== "submitted" || !sectionMap.has(row.exam_section_id)) continue;
      const entry = byStudent.get(row.student_id) || { student_id: row.student_id, score: 0, questions: 0, correct: 0 };
      entry.score += Number(row.score) || 0;
      entry.correct += Number(row.correct_count) || 0;
      entry.questions += Number(sectionMap.get(row.exam_section_id).question_count) || 0;
      byStudent.set(row.student_id, entry);
    }
    const list = [...byStudent.values()].sort((a, b) => b.score - a.score);
    let rank = 0;
    let previous = null;
    return list.map((entry, index) => {
      if (previous === null || entry.score !== previous) rank = index + 1;
      previous = entry.score;
      return {
        student_id: entry.student_id,
        score: entry.score,
        wrong_count: entry.questions ? Math.max(0, entry.questions - entry.correct) : null,
        rank,
        total: list.length,
      };
    });
  }

  function trackGroup(track) {
    const value = String(track || "");
    // "경위 공채"(간부)에도 "공채"가 들어 있어 간부를 먼저 판정한다.
    if (value.includes("경위") || value.includes("간부")) return "간부";
    if (value.includes("공채")) return "공채";
    if (value.includes("해경학과")) return "학특";
    return "함정·일반직";
  }

  // 직렬이 보는 과목이면 강의 하나, 아니면 null. "nav"는 "항해 진도 / 기관 진도"라서 직렬에 맞는 쪽만 남긴다.
  function lessonForTrack(curriculum, allowed, key, text) {
    if (key === "nav") {
      const [sail, engine] = text.split(" / ");
      const both = allowed.includes("sail") && allowed.includes("engine");
      if (both) return { key, subject: curriculum.subjects.nav, text };
      if (allowed.includes("sail")) return { key, subject: "항해학", text: sail };
      return allowed.includes("engine") && engine ? { key, subject: "기관학", text: engine } : null;
    }
    if (!allowed.includes(key)) return null;
    // 공판도 공부 방법은 형사법과 같다(목요일 강의를 이틀에 나눠 보고 OX로 확인).
    return { key: key === "trial" ? "crim" : key, subject: curriculum.subjects[key], text };
  }

  // 온관반 시청일 기준 오늘의 강의. 현장 강의 다음날 보고, 토요일 강의는 다음 주 월요일에 본다.
  // startDate(운영 설정의 1주차 월요일)를 주면 설정의 N주차를 커리큘럼 N주차로 본다. 실제 개강(커리큘럼 시작일)과 같으면 결과가 같고,
  // QA처럼 시작일을 앞당기면 진도도 그 주차를 따라간다(휴강 표시도 주차 기준). 없으면 커리큘럼 시작일을 쓴다.
  function lessonsForDate(curriculum, dateKey, track, startDate) {
    if (!curriculum?.weeks || curriculum.confirmed === false) return { offDay: false, lessons: [] };
    const allowed = curriculum.trackSubjects?.[String(track || "").trim()] || curriculum.trackGroups?.[trackGroup(track)] || [];
    const config = { startDate: isDateKey(startDate) && kstWeekday(startDate) === 0 ? startDate : curriculum.startDate };
    const weekday = kstWeekday(dateKey);
    const lessons = [];
    let offDay = false;
    const candidates = [];
    if (weekday >= 1 && weekday <= 5) candidates.push({ week: weekOfDate(config, dateKey), liveDow: weekday - 1 });
    if (weekday === 0) candidates.push({ week: weekOfDate(config, dateKey) - 1, liveDow: 5 });
    const ownWeek = weekOfDate(config, dateKey);
    for (const [dow, key] of curriculum.weeks[String(ownWeek)] || []) {
      if (key === "off" && dow === weekday) offDay = true;
    }
    for (const { week, liveDow } of candidates) {
      const items = curriculum.weeks[String(week)] || [];
      items.forEach(([dow, key, text]) => {
        if (dow !== liveDow) return;
        const lesson = lessonForTrack(curriculum, allowed, key, text);
        if (lesson) lessons.push({ ...lesson, week });
      });
    }
    // 형사법 목요일 현장 강의는 금·토 이틀에 나눠 본다.
    if (weekday === 5) {
      (curriculum.weeks[String(ownWeek)] || []).forEach(([dow, key, text]) => {
        const lesson = dow === 3 ? lessonForTrack(curriculum, allowed, key, text) : null;
        if (lesson?.key === "crim") lessons.push({ ...lesson, text: `${text} (이어서)`, week: ownWeek, continued: true });
      });
    }
    return { offDay, lessons };
  }

  function studyChecklistFor(lessons, options = {}) {
    if (!lessons.length) return [];
    if (options.orientation) return [{ key: "lecture", label: "OT 강의 시청", hint: "오리엔테이션은 기출 분석·MBT가 없어요." }];
    const hasCrim = lessons.some((lesson) => lesson.key === "crim");
    return [
      { key: "lecture", label: "이론 강의", hint: "오늘 진도 강의를 모두 시청해 주세요." },
      hasCrim && lessons.every((lesson) => lesson.key === "crim")
        ? { key: "analysis", label: "기출 분석 및 OX 학습", hint: "기출을 분석하고 OX로 확인해 주세요." }
        : { key: "analysis", label: "기출 분석 및 단권화", hint: "기출을 분석하고 단권화 교재에 정리해 주세요." },
      { key: "mbt", label: "MBT 풀이", hint: "학습 범위 MBT 풀이 후 75~80점을 달성해야 합니다." },
    ];
  }

  function formatKstDateTime(value, options = {}) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    const key = kstDateKey(date);
    const [, m, d] = key.split("-").map(Number);
    const kst = new Date(date.getTime() + KST_OFFSET_MS);
    const hh = String(kst.getUTCHours()).padStart(2, "0");
    const mm = String(kst.getUTCMinutes()).padStart(2, "0");
    const dow = DOW_LABELS[kstWeekday(key)];
    if (options.timeOnly) return `${hh}:${mm}`;
    return `${m}/${d}(${dow}) ${hh}:${mm}`;
  }

  function remainingLabel(due, now = new Date()) {
    const ms = new Date(due).getTime() - new Date(now).getTime();
    if (!(ms > 0)) return "";
    const minutes = Math.floor(ms / 60000);
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    if (days >= 1) return `${days}일 ${hours}시간 남음`;
    if (hours >= 1) return `${hours}시간 ${mins}분 남음`;
    return `${Math.max(1, mins)}분 남음`;
  }

  // 순공 챌린지 목표(분). 하루 1~16시간은 30분 단위, 주간은 하루 목표 이상 100시간까지 1시간 단위. 벗어나면 null.
  const STUDY_GOAL = { defaultDaily: 300, defaultWeekly: 1800, minDaily: 60, maxDaily: 960, maxWeekly: 6000 };
  function parseStudyGoal(input) {
    const { dailyMinutes, weeklyMinutes } = input || {};
    if (!Number.isInteger(dailyMinutes) || !Number.isInteger(weeklyMinutes)
      || dailyMinutes < STUDY_GOAL.minDaily || dailyMinutes > STUDY_GOAL.maxDaily || dailyMinutes % 30
      || weeklyMinutes < dailyMinutes || weeklyMinutes > STUDY_GOAL.maxWeekly || weeklyMinutes % 60) return null;
    return { dailyMinutes, weeklyMinutes };
  }

  return {
    STUDY_GOAL,
    parseStudyGoal,
    DEFAULT_CONFIG,
    TASK_KINDS,
    TASK_LABELS,
    DOW_LABELS,
    MONTHLY_FITNESS_ITEMS,
    isMonthlyFitnessWeek,
    monthlyFitnessMonth,
    TEST_STUDENT_IDS,
    isTestStudentId,
    isOpenCohort,
    normalizeConfig,
    parseFitnessCafeUrl,
    fitnessCafeUrl,
    buildTaskPlan,
    fitnessTargetsForWeek,
    isFemale,
    fitnessTargetsFor,
    fitnessTimeLabel,
    evaluateFitness,
    validateSubmissionPayload,
    judgeTask,
    exemptionFor,
    penaltyStanding,
    studyWeek,
    taskRecord,
    buildNotices,
    computeWeeklyRanks,
    trackGroup,
    lessonsForDate,
    studyChecklistFor,
    kstDateTime,
    kstDateKey,
    kstWeekday,
    addDays,
    weekMonday,
    weekOfDate,
    deadlineFor,
    formatKstDateTime,
    remainingLabel,
    isDateKey,
    isTime,
  };
});
