const assert = require("node:assert/strict");
const { test } = require("node:test");
const Rules = require("../online-managed-rules.js");
const Curriculum = require("../online-managed-curriculum.js");
const { createService, createHandler } = require("../api/online-managed.js")._private;

// PostgREST 호출을 흉내 내는 작은 메모리 저장소 (eq / in / is.null 필터, on_conflict upsert, PATCH).
function createMemoryStore(seed = {}) {
  const tables = JSON.parse(JSON.stringify(seed));
  const uniques = {
    penalties: (row) => row.source === "auto" && row.online_task_id ? `${row.student_id}:${row.online_task_id}:${row.rule_key}` : null,
  };
  let idCounter = 1;
  const uuid = () => `00000000-0000-4000-8000-${String(idCounter++).padStart(12, "0")}`;
  function parse(path) {
    const [table, query = ""] = path.split("?");
    const params = new URLSearchParams(query);
    const filters = [];
    let onConflict = null;
    for (const [key, value] of params) {
      if (["select", "order", "limit"].includes(key)) continue;
      if (key === "on_conflict") { onConflict = value.split(","); continue; }
      filters.push([key, value]);
    }
    return { table, filters, onConflict, limit: Number(params.get("limit")) || Infinity };
  }
  function matches(row, filters) {
    return filters.every(([key, expr]) => {
      const value = row[key];
      if (expr === "is.null") return value === null || value === undefined;
      if (expr.startsWith("eq.")) return String(value ?? "") === expr.slice(3);
      if (expr.startsWith("in.(")) return expr.slice(4, -1).split(",").includes(String(value));
      throw new Error(`unsupported filter ${key}=${expr}`);
    });
  }
  async function store(method, path, body) {
    if (path.startsWith("rpc/validate_student_device")) {
      return { valid: (tables.devices || []).includes(`${body.p_student_id}:${body.p_device_token_hash}`) };
    }
    const { table, filters, onConflict, limit } = parse(path);
    tables[table] = tables[table] || [];
    const rows = tables[table];
    if (method === "GET") return rows.filter((row) => matches(row, filters)).slice(0, limit).map((row) => ({ ...row }));
    if (method === "POST") {
      const list = Array.isArray(body) ? body : [body];
      const out = [];
      for (const input of list) {
        const row = { id: input.id || uuid(), created_at: new Date().toISOString(), deleted_at: null, ...input };
        if (onConflict) {
          const existing = rows.find((item) => onConflict.every((key) => String(item[key]) === String(row[key])));
          if (existing) { Object.assign(existing, input); out.push({ ...existing }); continue; }
        }
        const uniqueKey = uniques[table]?.(row);
        if (uniqueKey && rows.some((item) => uniques[table](item) === uniqueKey)) {
          throw Object.assign(new Error("store_error"), { status: 409 });
        }
        rows.push(row);
        out.push({ ...row });
      }
      return out;
    }
    if (method === "PATCH") {
      const changed = rows.filter((row) => matches(row, filters));
      changed.forEach((row) => Object.assign(row, body));
      return changed.map((row) => ({ ...row }));
    }
    throw new Error(`unsupported ${method}`);
  }
  return { store, tables };
}

const crypto = require("node:crypto");
const hash = (token) => crypto.createHash("sha256").update(token).digest("hex");

function seed() {
  const config = Rules.normalizeConfig({ startDate: "2026-12-28", weekCount: 4, autoPenaltyEnabled: true, fitnessTargets: { 3: { pushup: 50, situp: 55, squat: 50 } } });
  const tasks = Rules.buildTaskPlan(config).map((task, index) => ({ id: `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`, is_active: true, exam_id: null, ...task }));
  return {
    online_managed_config: [{ id: "default", data: config }],
    online_managed_tasks: tasks,
    students: [
      { id: "1901", name: "김온관", track: "경찰직 - 공채(순경)", cohort: 19, class_name: "온라인 관리반", student_category: "online_managed", is_active: true, account_type: "student", created_at: "2026-12-01T00:00:00Z" },
      { id: "1902", name: "이온관", track: "경찰직 - 함정요원 항해(순경)", cohort: 19, class_name: "온라인 관리반", student_category: "online_managed", is_active: true, account_type: "student", created_at: "2026-12-01T00:00:00Z" },
      { id: "1801", name: "박오프", track: "경찰직 - 공채(순경)", cohort: 18, class_name: "오프라인반", student_category: "offline", is_active: true, account_type: "student", created_at: "2026-12-01T00:00:00Z" },
    ],
    devices: [`1901:${hash("device-1901")}`, `1902:${hash("device-1902")}`, `1801:${hash("device-1801")}`],
    penalties: [],
    online_managed_submissions: [],
    online_managed_study_checks: [],
    exam_sections: [],
    exam_submissions: [],
    exams: [],
  };
}

function taskOf(tables, week, kind) {
  return tables.online_managed_tasks.find((task) => task.week_number === week && task.kind === kind);
}

test("task plan follows the 온관반 deadlines and the 설 연휴 week", () => {
  const plan = Rules.buildTaskPlan({ startDate: "2026-12-28", weekCount: 14 });
  const fmt = (task) => Rules.formatKstDateTime(task.due_at);
  const find = (week, kind) => plan.find((task) => task.week_number === week && task.kind === kind);
  assert.equal(find(1, "weekly_exam"), undefined, "1주차에는 주간평가가 없다");
  assert.equal(find(1, "wrong_note"), undefined, "1주차에는 오답노트가 없다");
  assert.equal(fmt(find(1, "weekly_fitness")), "1/3(일) 12:00");
  assert.equal(fmt(find(3, "weekly_exam")), "1/11(월) 15:00");
  assert.equal(fmt(find(3, "wrong_note")), "1/12(화) 13:00");
  assert.equal(find(3, "wrong_note").opens_at, find(3, "weekly_exam").due_at, "오답노트는 주간평가 마감 뒤에 열린다");
  assert.equal(fmt(find(7, "weekly_exam")), "2/10(수) 15:00");
  assert.equal(fmt(find(7, "wrong_note")), "2/11(목) 13:00");
  assert.equal(find(3, "weekly_exam").title, "2주차 주간평가");
});

test("today's lectures use the online viewing day and the student's track", () => {
  assert.equal(Rules.lessonsForDate(Curriculum, "2026-12-28", "경찰직 - 공채(순경)").lessons.length, 0, "개강일(현장 OT)에는 시청할 강의가 없다");
  assert.deepEqual(Rules.lessonsForDate(Curriculum, "2026-12-29", "경찰직 - 공채(순경)").lessons.map((l) => l.subject), ["해경학개론"]);
  const sat = Rules.lessonsForDate(Curriculum, "2027-01-02", "경찰직 - 공채(순경)").lessons;
  assert.ok(sat.some((lesson) => lesson.continued), "형사법은 토요일에 이어서 본다");
  assert.equal(Rules.lessonsForDate(Curriculum, "2027-01-02", "경찰직 - 함정요원 항해(순경)").lessons.length, 0, "형사법이 없는 직렬");
  assert.equal(Rules.trackGroup("경찰직 - 해경학과 항해(경장)"), "학특");
  const checklist = Rules.studyChecklistFor([{ key: "crim" }]);
  assert.equal(checklist[1].label, "기출 분석 및 OX 학습");
  assert.equal(Rules.studyChecklistFor([], {}).length, 0, "강의 없는 날은 체크리스트가 없다");
});

test("fitness evaluation marks shortfalls without penalties", () => {
  const items = Rules.DEFAULT_CONFIG.fitnessItems;
  const result = Rules.evaluateFitness(items, { pushup: 50, situp: 55, squat: 50 }, { pushup: 52, situp: 48 }, ["squat"]);
  assert.equal(result.complete, true);
  assert.equal(result.underQuota, true);
  assert.equal(result.rows.find((row) => row.key === "situp").diff, -7);
  const invalid = Rules.validateSubmissionPayload("weekly_fitness", { counts: { pushup: 50, situp: "", squat: 50 }, cafeUploaded: true }, { fitnessItems: items });
  assert.equal(invalid.ok, false);
  const noCafe = Rules.validateSubmissionPayload("weekly_fitness", { counts: { pushup: 50, situp: 50, squat: 50 } }, { fitnessItems: items });
  assert.equal(noCafe.error, "cafe_upload_required");
});

test("students only see their own 온관반 overview and auto penalties are recorded once", async () => {
  const memory = createMemoryStore(seed());
  let now = new Date("2027-01-12T05:00:00Z"); // 1/12(화) 14:00 KST — 3주차 주간평가·오답노트 마감 이후
  const service = createService({ requestStore: memory.store, now: () => now });
  const handler = createHandler(service);
  const call = async (body, headers = {}) => {
    const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; } };
    await handler({ method: "POST", body, headers }, res);
    return res;
  };

  const offline = await call({ action: "overview", studentId: "1801", deviceToken: "device-1801" });
  assert.equal(offline.code, 403, "오프라인 학생은 온관반 API를 쓸 수 없다");
  const wrongDevice = await call({ action: "overview", studentId: "1901", deviceToken: "other" });
  assert.equal(wrongDevice.code, 403);

  // 1902는 3주차 오답노트를 기한 안에 냈다.
  const note = taskOf(memory.tables, 3, "wrong_note");
  memory.tables.online_managed_submissions.push({ id: "22222222-2222-4222-8222-000000000001", task_id: note.id, student_id: "1902", submitted_at: "2027-01-12T02:00:00Z", is_late: false, payload: { photos: ["x"] }, review_status: "unchecked" });

  const first = await call({ action: "overview", studentId: "1901", deviceToken: "device-1901" });
  assert.equal(first.code, 200);
  const autoFor1901 = memory.tables.penalties.filter((row) => row.student_id === "1901");
  // 1·2주차 체력, 2·3주차 오답노트가 마감됨(주간평가는 시험 연결 전이라 판정하지 않음).
  assert.deepEqual(autoFor1901.map((row) => row.reason).sort(), [
    "1주차 오답노트 미제출 (자동)",
    "1주차 주간 체력 과제 미제출 (자동)",
    "2주차 오답노트 미제출 (자동)",
    "2주차 주간 체력 과제 미제출 (자동)",
  ]);
  assert.ok(autoFor1901.every((row) => row.points === 1 && row.source === "auto" && row.manager_name === "자동"));
  assert.equal(first.body.penalties.total, 4);
  assert.equal(memory.tables.penalties.filter((row) => row.student_id === "1902").length, 0, "학생 화면은 본인만 판정한다");

  await call({ action: "overview", studentId: "1901", deviceToken: "device-1901" });
  assert.equal(memory.tables.penalties.filter((row) => row.student_id === "1901").length, 4, "다시 열어도 벌점이 늘지 않는다");

  // 조교가 취소한 자동 벌점은 다시 생기지 않는다.
  const canceled = memory.tables.penalties.find((row) => row.student_id === "1901" && row.reason.startsWith("1주차 주간 체력"));
  const adminService = createService({ requestStore: memory.store, now: () => now });
  await adminService.adminPenaltyCancel({ role: "admin", username: "admin" }, { id: canceled.id, reason: "체력 면제 확인" });
  await call({ action: "overview", studentId: "1901", deviceToken: "device-1901" });
  assert.equal(memory.tables.penalties.filter((row) => row.student_id === "1901").length, 4);
  assert.ok(canceled.id && memory.tables.penalties.find((row) => row.id === canceled.id).deleted_at);

  // 수정은 원래 값을 남긴다.
  const edited = memory.tables.penalties.find((row) => row.student_id === "1901" && !row.deleted_at);
  await adminService.adminPenaltyUpdate({ role: "admin", username: "ta" }, { id: edited.id, points: 2, reason: "사유 수정" });
  const after = memory.tables.penalties.find((row) => row.id === edited.id);
  assert.equal(after.points, 2);
  assert.equal(after.original_points, 1);
  assert.equal(after.edited_by, "ta");

  // 관리자 현황판은 모든 온관반 학생을 판정한다(오프라인 학생 제외).
  const board = await adminService.adminBoard({ role: "admin", username: "admin" }, { week: 3 });
  assert.equal(board.students.length, 2);
  assert.ok(memory.tables.penalties.some((row) => row.student_id === "1902" && row.reason === "2주차 주간 체력 과제 미제출 (자동)"));
  assert.ok(!memory.tables.penalties.some((row) => row.student_id === "1902" && row.reason.startsWith("2주차 오답노트")), "기한 안에 낸 오답노트는 벌점 없음");
  assert.ok(!memory.tables.penalties.some((row) => row.student_id === "1801"));
});

test("weekly exam judgment needs a linked exam and only penalizes students with no answers", async () => {
  const data = seed();
  data.exams.push({ id: "33333333-3333-4333-8333-000000000001", name: "2주차 주간평가", week_number: 2 });
  data.exam_sections.push(
    { id: "44444444-4444-4444-8444-000000000001", exam_id: "33333333-3333-4333-8333-000000000001", question_count: 20, track: "전체", subject: "해양경찰학개론", is_active: true },
    { id: "44444444-4444-4444-8444-000000000002", exam_id: "33333333-3333-4333-8333-000000000001", question_count: 20, track: "전체", subject: "해사법규", is_active: true },
  );
  data.exam_submissions.push(
    { student_id: "1902", exam_section_id: "44444444-4444-4444-8444-000000000001", status: "submitted", score: 80, correct_count: 16, submitted_at: "2027-01-11T06:30:00Z" },
    { student_id: "1801", exam_section_id: "44444444-4444-4444-8444-000000000001", status: "submitted", score: 90, correct_count: 18, submitted_at: "2027-01-11T03:00:00Z" },
    { student_id: "1801", exam_section_id: "44444444-4444-4444-8444-000000000002", status: "submitted", score: 70, correct_count: 14, submitted_at: "2027-01-11T03:00:00Z" },
  );
  const memory = createMemoryStore(data);
  const exam = taskOf(memory.tables, 3, "weekly_exam");
  exam.exam_id = "33333333-3333-4333-8333-000000000001";
  const now = new Date("2027-01-11T07:00:00Z"); // 1/11(월) 16:00 KST
  const service = createService({ requestStore: memory.store, now: () => now });
  await service.adminBoard({ role: "admin", username: "admin" }, { week: 3 });
  const examPenalties = memory.tables.penalties.filter((row) => row.online_task_id === exam.id);
  assert.deepEqual(examPenalties.map((row) => [row.student_id, row.rule_key]).sort(), [["1901", "missing"], ["1902", "late"]]);
  const ranks = memory.tables.online_managed_weekly_ranks || [];
  const rank1902 = ranks.find((row) => row.student_id === "1902");
  assert.equal(rank1902.rank, 2, "오프라인 학생과 합친 전체 석차");
  assert.equal(rank1902.total, 2);
  assert.equal(rank1902.wrong_count, 4);
  assert.ok(!ranks.some((row) => row.student_id === "1801"), "석차는 온관반 학생만 저장");
});

test("submissions validate photos, deadlines and on-time records", async () => {
  const memory = createMemoryStore(seed());
  let now = new Date("2027-01-12T01:00:00Z"); // 1/12(화) 10:00 KST
  const service = createService({ requestStore: memory.store, now: () => now });
  const student = memory.tables.students[0];
  const note = taskOf(memory.tables, 3, "wrong_note");
  await assert.rejects(service.submit(student, { taskId: note.id, payload: { photos: [], confirmed: true } }), /photo_required/);
  await assert.rejects(service.submit(student, { taskId: note.id, payload: { photos: [`${note.id}/1902/a.jpg`], confirmed: true } }), /invalid_photo/);
  const saved = await service.submit(student, { taskId: note.id, payload: { photos: [`${note.id}/1901/a.jpg`], confirmed: true } });
  assert.equal(saved.submission.is_late, false);
  // 기한 안 제출은 마감 뒤에 덮어쓸 수 없다.
  now = new Date("2027-01-12T05:00:00Z");
  await assert.rejects(service.submit(student, { taskId: note.id, payload: { photos: [`${note.id}/1901/b.jpg`], confirmed: true } }), /already_submitted_on_time/);
  // 반려되면 마감 뒤에도 다시 내고 기한 판정은 유지된다.
  const row = memory.tables.online_managed_submissions[0];
  row.review_status = "returned";
  const resubmitted = await service.submit(student, { taskId: note.id, payload: { photos: [`${note.id}/1901/c.jpg`], confirmed: true } });
  assert.equal(resubmitted.submission.is_late, false);
  assert.equal(resubmitted.submission.review_status, "unchecked");
  // 열리기 전 과제는 낼 수 없다.
  const future = taskOf(memory.tables, 4, "wrong_note");
  await assert.rejects(service.submit(student, { taskId: future.id, payload: { photos: [`${future.id}/1901/a.jpg`], confirmed: true } }), /not_open/);
  // 체력: 목표 미달은 접수하고 표시만 한다.
  const fitness = taskOf(memory.tables, 3, "weekly_fitness");
  const fit = await service.submit(student, { taskId: fitness.id, payload: { counts: { pushup: 52, situp: 48, squat: 50 }, cafeUploaded: true } });
  assert.equal(fit.submission.payload.underQuota, true);
  await assert.rejects(service.saveStudyCheck(student, { date: "2027-01-01", items: { lecture: true } }), /today_only/);
  const check = await service.saveStudyCheck(student, { items: { lecture: true, mbt: true, extra: true } });
  assert.deepEqual(check.items, { lecture: true, mbt: true });
});

test("admin actions need a teacher session and write permission", async () => {
  const memory = createMemoryStore(seed());
  const service = createService({ requestStore: memory.store, now: () => new Date("2027-01-12T05:00:00Z") });
  const handler = createHandler(service);
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; } };
  await handler({ method: "POST", body: { action: "admin-board" }, headers: {} }, res);
  assert.equal(res.code, 401);
  await assert.rejects(service.adminConfigSave({ role: "student_manager", permissions: ["penalties.write"] }, { config: {} }), /forbidden/);
  await assert.rejects(service.adminReview({ role: "student_manager", permissions: ["penalties.read"] }, { submissionIds: [], decision: "ok" }), /forbidden/);
  await assert.rejects(service.adminReview({ role: "admin" }, { submissionIds: ["22222222-2222-4222-8222-000000000001"], decision: "returned" }), /note_required/);
});

test("the feature flag is never on in production builds", () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const run = (env) => {
    let output = "";
    vm.runInNewContext(fs.readFileSync("build-config.js", "utf8"), {
      require: (name) => name === "./lib/interview-preview-access" ? require("../lib/interview-preview-access") : ({ existsSync: () => true, writeFileSync: (_, value) => { output = value; } }),
      process: { env: { SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "public", VERCEL: "1", ...env }, exit() {} },
      console: { log() {} }, URL,
    });
    const context = { window: {} };
    vm.runInNewContext(output, context);
    return context.window.OUTING_APP_CONFIG.onlineManagedTasksEnabled;
  };
  assert.equal(run({ VERCEL_ENV: "production", ONLINE_MANAGED_TASKS_ENABLED: "true", VERCEL_GIT_COMMIT_REF: "codex/online-managed-x" }), false);
  assert.equal(run({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "codex/online-managed-stage1-20261209" }), true);
  assert.equal(run({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "codex/other" }), false);
});

test("auto penalties stay off until an admin turns them on, and only for the configured cohort", async () => {
  const data = seed();
  data.online_managed_config[0].data.autoPenaltyEnabled = false;
  const memory = createMemoryStore(data);
  const service = createService({ requestStore: memory.store, now: () => new Date("2027-01-12T05:00:00Z") });
  await service.adminBoard({ role: "admin", username: "admin" }, { week: 3 });
  assert.equal(memory.tables.penalties.length, 0, "꺼져 있으면 벌점 없음");
  memory.tables.online_managed_config[0].data = { ...memory.tables.online_managed_config[0].data, autoPenaltyEnabled: true, cohort: "99" };
  memory.tables.online_managed_tasks.forEach((task) => { task.cohort = "99"; });
  memory.tables.students.push({ id: "9901", name: "테스트", track: "경찰직 - 공채(순경)", cohort: 99, class_name: "온라인 관리반", student_category: "online_managed", is_active: true, account_type: "student", created_at: "2026-12-01T00:00:00Z" });
  await service.adminBoard({ role: "admin", username: "admin" }, { week: 3 });
  assert.ok(memory.tables.penalties.length > 0);
  assert.ok(memory.tables.penalties.every((row) => row.student_id === "9901"), "테스트 기수 학생만 판정");
});
