const assert = require("node:assert/strict");
const { test } = require("node:test");
const Rules = require("../online-managed-rules.js");
const PublishedCurriculum = require("../online-managed-curriculum.js");
// 날짜·직렬 규칙은 확정 여부와 관계없이 검증한다.
const Curriculum = { ...PublishedCurriculum, confirmed: true };
require.cache[require.resolve("../online-managed-curriculum.js")].exports = Curriculum;
const { createService: createRawService, createHandler } = require("../api/online-managed.js")._private;
// 기존 시나리오는 전역 스위치가 켜진 상태를 기준으로 한다. 숨김 모드는 아래 별도 테스트에서 검사한다.
// 응답 뒤 작업(석차 갱신)은 테스트에서 끝날 때까지 기다린다.
const createService = (deps = {}) => createRawService({ access: { globalEnabled: () => true }, schedule: (promise) => promise, ...deps });

// PostgREST 호출을 흉내 내는 작은 메모리 저장소 (eq / in / is.null 필터, on_conflict upsert, PATCH).
function createMemoryStore(seed = {}) {
  const tables = JSON.parse(JSON.stringify(seed));
  const uniques = {
    penalties: (row) => row.source === "auto" && (row.online_task_id || row.online_daily_task_id) ? `${row.student_id}:${row.online_task_id || row.online_daily_task_id}:${row.rule_key}` : null,
    online_managed_exemptions: row => ['pending', 'approved'].includes(row.status) ? `${row.student_id}:${row.task_id || row.daily_task_id}` : null,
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
    return { table, filters, onConflict, limit: Number(params.get("limit")) || Infinity, order: params.get("order") };
  }
  function matches(row, filters) {
    return filters.every(([key, expr]) => {
      const value = row[key];
      if (expr === "is.null") return value === null || value === undefined;
      if (expr.startsWith("eq.")) return String(value ?? "") === expr.slice(3);
      if (expr.startsWith("gte.")) return String(value) >= expr.slice(4);
      if (expr.startsWith("gt.")) return String(value) > expr.slice(3);
      if (expr.startsWith("lt.")) return String(value) < expr.slice(3);
      if (expr.startsWith("lte.")) return String(value) <= expr.slice(4);
      if (expr.startsWith("in.(")) return expr.slice(4, -1).split(",").includes(String(value));
      throw new Error(`unsupported filter ${key}=${expr}`);
    });
  }
  async function store(method, path, body, headers = {}) {
    if (path.startsWith("rpc/validate_student_device")) {
      return { valid: (tables.devices || []).includes(`${body.p_student_id}:${body.p_device_token_hash}`) };
    }
    if (path === 'rpc/online_managed_decide_exemption') {
      const row = (tables.online_managed_exemptions || []).find(e => e.id === body.p_id);
      if (!row || row.status !== 'pending') return { ok: false };
      Object.assign(row, { status: body.p_decision, decision_note: body.p_note, decided_by: body.p_actor, decided_at: new Date().toISOString() });
      let canceled = 0;
      if (row.status === 'approved') for (const penalty of tables.penalties || []) {
        const daily = (tables.online_managed_daily_tasks || []).find(d => d.id === penalty.online_daily_task_id);
        if (penalty.student_id === row.student_id && penalty.source === 'auto' && !penalty.deleted_at &&
          ((row.task_id && (penalty.online_task_id === row.task_id || daily?.source_task_id === row.task_id)) ||
          (row.daily_task_id && penalty.online_daily_task_id === row.daily_task_id))) {
          penalty.deleted_at = new Date().toISOString(); canceled++;
        }
      }
      return { ok: true, exemption: { ...row }, canceled };
    }
    const { table, filters, onConflict, limit, order } = parse(path);
    tables[table] = tables[table] || [];
    const rows = tables[table];
    if (method === "GET") {
      const found = rows.filter((row) => matches(row, filters));
      // id 커서 페이지 조회(order=id.asc)를 흉내 낸다.
      if (order === "id.asc") found.sort((a, b) => String(a.id).localeCompare(String(b.id)));
      return found.slice(0, limit).map((row) => ({ ...row }));
    }
    if (method === "POST") {
      const list = Array.isArray(body) ? body : [body];
      const out = [];
      for (const input of list) {
        const row = { id: input.id || uuid(), created_at: new Date().toISOString(), deleted_at: null, ...input };
        if (onConflict) {
          const existing = rows.find((item) => onConflict.every((key) => String(item[key]) === String(row[key])));
          if (existing) { if (!headers.Prefer?.includes('ignore-duplicates')) Object.assign(existing, input); out.push({ ...existing }); continue; }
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
    if (method === "DELETE") {
      const keep = rows.filter((row) => !matches(row, filters));
      tables[table] = keep;
      return null;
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
  assert.equal(find(3, "wrong_note").opens_at, find(3, "weekly_exam").opens_at, "오답노트는 주간평가와 함께 열린다");
  assert.equal(Rules.formatKstDateTime(find(3, "wrong_note").opens_at), "1/11(월) 00:00");
  assert.equal(find(7, "wrong_note").opens_at, find(7, "weekly_exam").opens_at, "설 연휴 주도 주간평가와 함께 열린다");
  assert.equal(fmt(find(7, "weekly_exam")), "2/10(수) 15:00");
  assert.equal(fmt(find(7, "wrong_note")), "2/11(목) 13:00");
  assert.equal(find(3, "weekly_exam").title, "2주차 주간평가");
});

test("today's lectures use the online viewing day and the student's track", () => {
  assert.equal(Rules.lessonsForDate(Curriculum, "2026-12-28", "경찰직 - 공채(순경)").lessons.length, 0, "개강일(현장 OT)에는 시청할 강의가 없다");
  assert.deepEqual(Rules.lessonsForDate(Curriculum, "2026-12-29", "경찰직 - 공채(순경)").lessons.map((l) => l.subject), ["해양경찰학개론"]);
  const sat = Rules.lessonsForDate(Curriculum, "2027-01-02", "경찰직 - 공채(순경)").lessons;
  assert.ok(sat.some((lesson) => lesson.continued), "형사법은 토요일에 이어서 본다");
  assert.equal(Rules.lessonsForDate(Curriculum, "2027-01-02", "경찰직 - 함정요원 항해(순경)").lessons.length, 0, "형사법이 없는 직렬");
  assert.equal(Rules.trackGroup("경찰직 - 해경학과 항해(경장)"), "학특");
  assert.equal(Rules.trackGroup("경찰직 - 공채(순경)"), "공채");
  for (const [track, subject] of [["경찰직 - 경위 공채(해양-항해)", "항해학"], ["경찰직 - 경위 공채(해양-기관)", "기관학"], ["간부해양", "항해/기관"]]) {
    assert.equal(Rules.trackGroup(track), "간부", track);
    assert.deepEqual(Rules.lessonsForDate(Curriculum, "2027-01-07", track).lessons.map((l) => l.subject), [subject], track);
  }
  const checklist = Rules.studyChecklistFor([{ key: "crim" }]);
  assert.equal(checklist[1].label, "기출 분석 및 OX 학습");
  assert.equal(Rules.studyChecklistFor([], {}).length, 0, "강의 없는 날은 체크리스트가 없다");
});

test("each track's timetable carries exactly its weekly exam subjects", () => {
  // 운영의 직렬별 주간평가 과목. 함정요원 경장은 필기 주간평가가 없어 제외한다.
  const exams = {
    "경찰직 - 공채(순경)": ["해양경찰학개론", "해사법규", "형사법"],
    "경찰직 - 경위 공채(해양-항해)": ["해양경찰학개론", "해사법규", "항해학", "형사법", "형사법(공판)"],
    "경찰직 - 경위 공채(해양-기관)": ["해양경찰학개론", "해사법규", "기관학", "형사법", "형사법(공판)"],
    "경찰직 - 해경학과 항해(경장)": ["해양경찰학개론", "형사법", "항해학", "해사영어"],
    "경찰직 - 해경학과 기관(경장)": ["해양경찰학개론", "형사법", "기관학", "해사영어"],
    "경찰직 - 함정요원 항해(순경)": ["해양경찰학개론", "해사법규", "항해학", "해사영어"],
    "경찰직 - 함정요원 기관(순경)": ["해양경찰학개론", "해사법규", "기관학", "해사영어"],
    "경찰직 - 해상교통관제(VTS)(순경)": ["해양경찰학개론", "해사법규", "항해학", "해사영어"],
    "일반직 - 선박교통관제(VTS)": ["해사법규", "항해학", "해사영어"],
    "경찰직 - 구조(순경)": ["해양경찰학개론"],
    "경찰직 - 특공 전술(순경)": ["해양경찰학개론", "해사법규", "형사법"],
    "일반직 - 해양오염방제 항해": ["해사법규", "항해/기관"],
    "일반직 - 해양오염방제 기관": ["해사법규", "기관학"],
    "해수산고 특채 항해": ["해사법규", "항해학", "해사영어"],
    "해수산고 특채 기관": ["해사법규", "기관학", "해사영어"],
    "수사특채": ["해양경찰학개론", "형사법", "형사법(공판)"],
    "기타": ["해양경찰학개론", "해사법규", "형사법"],
  };
  const config = Rules.normalizeConfig({ startDate: "2026-12-28", weekCount: 15 });
  const lessons = (track) => Array.from({ length: 15 }, (_, i) => Rules.studyWeek(Curriculum, config, i + 1, track)).flat().flatMap((day) => day.lessons);
  for (const [track, subjects] of Object.entries(exams)) {
    const seen = lessons(track);
    assert.deepEqual([...new Set(seen.map((l) => l.subject))].sort(), [...subjects].sort(), track);
    assert.ok(seen.every((l) => l.text && l.text !== "undefined"), track);
  }
  assert.ok(lessons("경찰직 - 함정요원 기관(순경)").every((l) => !/선박의 개요|복원력/.test(l.text)), "기관 직렬에는 항해 진도가 없다");
  assert.ok(lessons("경찰직 - 공채(순경)").every((l) => !/공판절차/.test(l.text)), "공채에는 공판 강의가 없다");
});

test("an unconfirmed curriculum shows no lessons and plans no study items", () => {
  const draft = { ...Curriculum, confirmed: false };
  const config = Rules.normalizeConfig({ startDate: "2026-12-28" });
  assert.deepEqual(Rules.lessonsForDate(draft, "2027-01-08", "경찰직 - 공채(순경)"), { offDay: false, lessons: [] });
  assert.equal(Rules.studyWeek(draft, config, 2, "경찰직 - 공채(순경)").flatMap((day) => day.items).length, 0);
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
  // 1902는 마감 뒤에 응시했지만 응시 기록이 있으므로 자동 벌점 대상이 아니다(확정 규칙: 응시 기록이 하나도 없을 때만).
  assert.deepEqual(examPenalties.map((row) => [row.student_id, row.rule_key]).sort(), [["1901", "missing"]]);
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

test("wrong-note photo upload reads only the one task and checks kind, cohort and opening", async () => {
  const memory = createMemoryStore(seed());
  const taskReads = [];
  const store = (method, path, ...rest) => {
    if (method === "GET" && path.startsWith("online_managed_tasks")) taskReads.push(path);
    return memory.store(method, path, ...rest);
  };
  const uploads = [];
  const service = createService({
    requestStore: store,
    requestStorage: async (method, path) => { uploads.push(path); return {}; },
    now: () => new Date("2027-01-12T01:00:00Z"),
  });
  const student = memory.tables.students[0];
  const note = taskOf(memory.tables, 3, "wrong_note");
  const dataUrl = `data:image/jpeg;base64,${Buffer.from("photo").toString("base64")}`;
  const saved = await service.uploadPhoto(student, { taskId: note.id, dataUrl });
  assert.ok(saved.path.startsWith(`${note.id}/1901/`));
  assert.equal(uploads.length, 1);
  assert.ok(taskReads.every((path) => path.includes(`id=eq.${note.id}`)), "전체 과제 목록을 읽지 않는다");
  await assert.rejects(service.uploadPhoto(student, { taskId: taskOf(memory.tables, 3, "weekly_fitness").id, dataUrl }), /task_not_found/);
  await assert.rejects(service.uploadPhoto(student, { taskId: taskOf(memory.tables, 4, "wrong_note").id, dataUrl }), /not_open/);
  await assert.rejects(service.uploadPhoto(student, { taskId: "not-a-task", dataUrl }), /task_not_found/);
  memory.tables.online_managed_tasks.find((task) => task.id === note.id).cohort = "18";
  await assert.rejects(service.uploadPhoto(student, { taskId: note.id, dataUrl }), /task_not_found/, "다른 기수 과제는 막는다");
  await assert.rejects(service.submit(student, { taskId: note.id, payload: { photos: [`${note.id}/1901/a.jpg`], confirmed: true } }), /task_not_found/);
});

test("saving settings updates tasks by itself and keeps manual deadlines, turned-off tasks and passed deadlines", async () => {
  const data = seed();
  data.online_managed_tasks = [];
  data.online_managed_config[0].data.weekCount = 8;
  const memory = createMemoryStore(data);
  const writes = [];
  const store = (method, path, ...rest) => {
    if (method !== "GET" && path.startsWith("online_managed_tasks")) writes.push(method);
    return memory.store(method, path, ...rest);
  };
  const now = new Date("2027-01-12T05:00:00Z");
  const service = createService({ requestStore: store, now: () => now });
  const admin = { role: "admin", username: "admin" };
  const config = () => JSON.parse(JSON.stringify(memory.tables.online_managed_config[0].data));
  const tasks = () => memory.tables.online_managed_tasks;
  const find = (week, kind) => tasks().find((task) => task.week_number === week && task.kind === kind);
  const first = await service.adminConfigSave(admin, { config: config() });
  assert.equal(first.created, Rules.buildTaskPlan(first.config).length, "과제가 없으면 저장만으로 만든다");
  assert.equal(first.updated, 0);
  // DB(jsonb)처럼 체력 목표의 키 순서를 바꿔 둬도 바뀐 것으로 보지 않는다.
  for (const task of tasks()) task.targets = Object.fromEntries(Object.entries(task.targets || {}).reverse());
  assert.ok(tasks().some((task) => Object.keys(task.targets).length > 1));
  // 직접 고친 마감과 꺼 둔 과제는 다른 설정을 저장해도 그대로다.
  const manualDue = "2027-01-27T03:00:00.000Z";
  find(5, "weekly_exam").due_at = manualDue;
  find(6, "weekly_fitness").is_active = false;
  writes.length = 0;
  const again = await service.adminConfigSave(admin, { config: { ...config(), consultThreshold: 11 } });
  assert.deepEqual([again.created, again.updated, writes.length], [0, 0, 0], "과제 설정이 그대로면 과제를 고치지 않는다");
  // 체력 목표를 바꾸면 그 주 과제만 바뀐다.
  const targets = config();
  targets.fitnessTargets = { ...targets.fitnessTargets, 6: { pushup: 61, situp: 62, squat: 63 } };
  assert.equal((await service.adminConfigSave(admin, { config: targets })).updated, 1);
  assert.deepEqual(find(6, "weekly_fitness").targets, { pushup: 61, situp: 62, squat: 63 });
  assert.equal(find(6, "weekly_fitness").is_active, false, "꺼 둔 과제는 다시 켜지지 않는다");
  // 오답노트 마감 요일을 바꾸면 마감 전 오답노트만 바뀐다.
  const deadlines = config();
  deadlines.deadlines.wrong_note = { dow: 5, time: "23:59" };
  const notes = tasks().filter((task) => task.kind === "wrong_note");
  const future = notes.filter((task) => new Date(task.due_at) > now);
  assert.equal((await service.adminConfigSave(admin, { config: deadlines })).updated, future.length);
  assert.ok(future.every((task) => Rules.formatKstDateTime(task.due_at).includes(task.week_number === 7 ? "(목) 23:59" : "(토) 23:59")), "설 연휴 주는 정해진 요일을 지킨다");
  assert.ok(notes.filter((task) => !future.includes(task)).every((task) => Rules.formatKstDateTime(task.due_at).includes("13:00")), "지난 마감은 그대로");
  assert.equal(find(5, "weekly_exam").due_at, manualDue);
  // 주차 수를 줄이면 빠진 주의 과제는 지우지 않고 끄고, 다시 늘리면 켠다.
  const weeks = config().weekCount;
  const last = tasks().filter((task) => task.week_number === weeks);
  await service.adminConfigSave(admin, { config: { ...config(), weekCount: weeks - 1 } });
  assert.ok(last.length && last.every((task) => task.is_active === false));
  await service.adminConfigSave(admin, { config: { ...config(), weekCount: weeks } });
  assert.ok(last.every((task) => task.is_active === true));
  assert.equal(find(6, "weekly_fitness").is_active, false);
});

test("a failed task update keeps the old settings so saving again finishes the job", async () => {
  const data = seed();
  data.online_managed_tasks = [];
  data.online_managed_config[0].data.weekCount = 8;
  const memory = createMemoryStore(data);
  let broken = true;
  const service = createService({ now: () => new Date("2027-01-12T05:00:00Z"), requestStore: (method, path, ...rest) =>
    broken && method === "PATCH" && path.startsWith("online_managed_tasks") ? Promise.reject(new Error("db down")) : memory.store(method, path, ...rest) });
  const admin = { role: "admin", username: "admin" };
  await service.adminConfigSave(admin, { config: memory.tables.online_managed_config[0].data });
  const next = JSON.parse(JSON.stringify(memory.tables.online_managed_config[0].data));
  next.fitnessTargets = { ...next.fitnessTargets, 6: { pushup: 77 } };
  await assert.rejects(service.adminConfigSave(admin, { config: next }), /db down/);
  assert.notEqual(memory.tables.online_managed_config[0].data.fitnessTargets[6]?.pushup, 77);
  broken = false;
  await service.adminConfigSave(admin, { config: next });
  assert.equal(memory.tables.online_managed_tasks.find((task) => task.week_number === 6 && task.kind === "weekly_fitness").targets.pushup, 77);
});

test("weekly exams link themselves to the published exam of the same cohort and lesson week", async () => {
  const f = stage2Fixture(true); // 지금 1/18(월) 12:00 KST, 4주차 주간평가(3주차 시험) 마감 전
  const cohort = "99";
  await f.service.adminConfigSave(adminActor, { config: { ...f.tables.online_managed_config[0].data, weekCount: 7 } });
  const exam = (id, week_number, extra = {}) => ({ id, cohort, week_number, name: id, is_published: true, start_at: "2027-01-17T15:00:00Z", ...extra });
  const task = (week) => taskOf(f.tables, week, "weekly_exam");
  f.tables.online_managed_tasks.forEach((row) => { row.exam_id = null; row.is_active = true; });
  f.tables.exams = [exam("hidden", 3, { is_published: false }), exam("other-cohort", 3, { cohort: "18" }), exam("no-start", 3, { start_at: null }), exam("past", 2)];
  await f.service.studentOverview(f.student);
  assert.equal(task(4).exam_id, null, "학생이 볼 수 없는 시험은 잇지 않는다");
  f.tables.exams.push(exam("week3", 3));
  const overview = await f.service.studentOverview(f.student);
  assert.equal(overview.tasks.find((row) => row.id === task(4).id).exam_id, "week3", "시험 당일 공개하면 학생 화면에서 바로 열린다");
  assert.equal(task(4).exam_id, "week3");
  assert.equal(task(3).exam_id, null, "마감이 지난 주간평가는 뒤늦게 잇지 않는다");
  // 직접 고른 시험은 바꾸지 않고, 같은 주차 시험이 둘이면 고르지 않는다.
  task(5).exam_id = "manual";
  f.tables.exams.push(exam("week4", 4), exam("week5-a", 5), exam("week5-b", 5), exam("week6", 6));
  await f.service.adminBoard(adminActor, {});
  assert.deepEqual([task(5).exam_id, task(6).exam_id, task(7).exam_id], ["manual", null, "week6"]);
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

test("the saved fitness cafe reaches students and is kept by older settings clients", async () => {
  const data = seed();
  delete data.online_managed_config[0].data.fitnessCafeUrl;
  const memory = createMemoryStore(data);
  const service = createService({ requestStore: memory.store, now: () => new Date("2027-01-12T05:00:00Z") });
  const admin = { role: "admin" };
  const student = data.students[0];
  const oldConfig = data.online_managed_config[0].data;
  assert.equal((await service.studentOverview(student)).config.fitnessCafeUrl, "https://cafe.naver.com/2027ronpark1");

  const url = "https://cafe.naver.com/next-cohort";
  await service.adminConfigSave(admin, { config: { ...oldConfig, fitnessCafeUrl: ` ${url}/ ` } });
  await service.adminConfigSave(admin, { config: oldConfig });
  for (const value of ["", "javascript:alert(1)", "http://cafe.naver.com/next", "https://cafe.naver.com.evil.example/next"]) {
    await assert.rejects(service.adminConfigSave(admin, { config: { ...oldConfig, fitnessCafeUrl: value } }), /invalid_fitness_cafe_url/);
  }
  assert.equal((await service.adminBoard(admin, {})).config.fitnessCafeUrl, url);
  assert.equal((await service.studentOverview(student)).config.fitnessCafeUrl, url);
});

test("the feature flag opens production only through ONLINE_MANAGED_TASKS_ENABLED", () => {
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
  assert.equal(run({ VERCEL_ENV: "production", ONLINE_MANAGED_TASKS_ENABLED: "true" }), true);
  assert.equal(run({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "codex/online-managed-x" }), false, "운영은 환경 변수 없이는 열리지 않는다");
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

// ---- 숨김 모드: 전역 스위치가 꺼진 운영 배포에서는 테스트 학번과 admin만 쓴다 ----
function hiddenSeed() {
  const data = seed();
  const base = { track: "경찰직 - 공채(순경)", cohort: 99, class_name: "온라인 관리반", student_category: "online_managed", is_active: true, account_type: "student", created_at: "2026-12-01T00:00:00Z" };
  data.students.push({ id: "99001", name: "테스트학생", ...base }, { id: "99002", name: "일반온관", ...base });
  data.devices.push(`99001:${hash("device-99001")}`, `99002:${hash("device-99002")}`);
  data.online_managed_config[0].data = { ...data.online_managed_config[0].data, cohort: "99" };
  data.online_managed_tasks.forEach((task) => { task.cohort = "99"; });
  return data;
}

function makeCaller(service) {
  const handler = createHandler(service);
  return async (body, headers = {}) => {
    const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; } };
    await handler({ method: "POST", body, headers }, res);
    return res;
  };
}

test("test student ids are fixed to 99001", () => {
  assert.deepEqual([...Rules.TEST_STUDENT_IDS], ["99001"]);
  assert.equal(Rules.isTestStudentId("99001"), true);
  assert.equal(Rules.isTestStudentId(" 99001 "), true);
  assert.equal(Rules.isTestStudentId("99002"), false);
  assert.equal(Rules.isTestStudentId(""), false);
  assert.equal(Rules.isTestStudentId(undefined), false);
});

test("hidden mode: only the test student reaches the 온관반 API", async () => {
  const memory = createMemoryStore(hiddenSeed());
  const service = createRawService({ requestStore: memory.store, now: () => new Date("2027-01-12T05:00:00Z"), access: { globalEnabled: () => false } });
  const call = makeCaller(service);
  assert.equal((await call({ action: "overview", studentId: "99001", deviceToken: "device-99001" })).code, 200);
  assert.equal((await call({ action: "overview", studentId: "99002", deviceToken: "device-99002" })).code, 403, "일반 온관반 학생은 숨김 모드에서 403");
  assert.equal((await call({ action: "overview", studentId: "1901", deviceToken: "device-1901" })).code, 403);
  assert.equal((await call({ action: "overview", studentId: "1801", deviceToken: "device-1801" })).code, 403);
  assert.equal((await call({ action: "submit", studentId: "99002", deviceToken: "device-99002" })).code, 403);
});

test("hidden mode: global switch on opens the API to every 온관반 student", async () => {
  const memory = createMemoryStore(hiddenSeed());
  const service = createRawService({ requestStore: memory.store, now: () => new Date("2027-01-12T05:00:00Z"), access: { globalEnabled: () => true } });
  const call = makeCaller(service);
  assert.equal((await call({ action: "overview", studentId: "99002", deviceToken: "device-99002" })).code, 200);
  assert.equal((await call({ action: "overview", studentId: "1801", deviceToken: "device-1801" })).code, 403, "오프라인 학생은 전역 스위치와 무관하게 불가");
  memory.tables.students.find((row) => row.id === "99002").cohort = 18;
  assert.equal((await call({ action: "overview", studentId: "99002", deviceToken: "device-99002" })).code, 403, "19기 이전 온관반은 열리지 않는다");
});

test("hidden mode: the board and auto penalties only cover the test student", async () => {
  const memory = createMemoryStore(hiddenSeed());
  const service = createRawService({ requestStore: memory.store, now: () => new Date("2027-01-12T05:00:00Z"), access: { globalEnabled: () => false } });
  const board = await service.adminBoard({ role: "admin", username: "admin" }, { week: 3 });
  assert.deepEqual(board.students.map((student) => student.id), ["99001"]);
  assert.ok(memory.tables.penalties.length > 0);
  assert.ok(memory.tables.penalties.every((row) => row.student_id === "99001"), "자동 벌점은 테스트 학생만");
});

test("hidden mode: manual penalties are limited to the test student", async () => {
  const memory = createMemoryStore(hiddenSeed());
  const service = createRawService({ requestStore: memory.store, now: () => new Date("2027-01-12T05:00:00Z"), access: { globalEnabled: () => false } });
  const admin = { role: "admin", username: "admin" };
  await assert.rejects(service.adminPenaltyAdd(admin, { studentId: "99002", points: 1, reason: "x" }), /student_not_found/);
  await assert.rejects(service.adminPenaltyAdd(admin, { studentId: "1901", points: 1, reason: "x" }), /student_not_found/);
  const saved = await service.adminPenaltyAdd(admin, { studentId: "99001", points: 1, reason: "테스트" });
  assert.equal(saved.penalty.student_id, "99001");
});

test("hidden mode: assistants with penalty permissions are rejected, admins are not", async () => {
  const memory = createMemoryStore(hiddenSeed());
  const service = createRawService({ requestStore: memory.store, now: () => new Date("2027-01-12T05:00:00Z"), access: { globalEnabled: () => false } });
  const ta = { role: "student_manager", username: "ta", permissions: ["penalties.read", "penalties.write"] };
  await assert.rejects(service.adminBoard(ta, { week: 3 }), /forbidden/);
  await assert.rejects(service.adminReview(ta, { submissionIds: ["22222222-2222-4222-8222-000000000001"], decision: "ok" }), /forbidden/);
  await assert.rejects(service.adminPenaltyAdd(ta, { studentId: "99001", points: 1, reason: "x" }), /forbidden/);
  await assert.rejects(service.adminPhotoUrls(ta, { submissionId: "22222222-2222-4222-8222-000000000001" }), /forbidden/);
  assert.equal((await service.adminBoard({ role: "admin" }, { week: 3 })).ok, true);
  // 전역 스위치가 켜지면 기존처럼 권한이 있는 조교도 쓸 수 있다.
  const open = createRawService({ requestStore: memory.store, now: () => new Date("2027-01-12T05:00:00Z"), access: { globalEnabled: () => true } });
  assert.equal((await open.adminBoard(ta, { week: 3 })).ok, true);
});

test("hidden mode: the default access reads ONLINE_MANAGED_TASKS_ENABLED", async () => {
  const memory = createMemoryStore(hiddenSeed());
  const previous = process.env.ONLINE_MANAGED_TASKS_ENABLED;
  try {
    const service = createRawService({ requestStore: memory.store, now: () => new Date("2027-01-12T05:00:00Z") });
    delete process.env.ONLINE_MANAGED_TASKS_ENABLED;
    assert.equal((await makeCaller(service)({ action: "overview", studentId: "99002", deviceToken: "device-99002" })).code, 403);
    process.env.ONLINE_MANAGED_TASKS_ENABLED = "false";
    assert.equal((await makeCaller(service)({ action: "overview", studentId: "99002", deviceToken: "device-99002" })).code, 403);
    process.env.ONLINE_MANAGED_TASKS_ENABLED = "true";
    assert.equal((await makeCaller(service)({ action: "overview", studentId: "99002", deviceToken: "device-99002" })).code, 200);
  } finally {
    if (previous === undefined) delete process.env.ONLINE_MANAGED_TASKS_ENABLED;
    else process.env.ONLINE_MANAGED_TASKS_ENABLED = previous;
  }
});

function loadClientHelpers(config, { admin = false } = {}) {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const grab = (file, name) => {
    const source = fs.readFileSync(file, "utf8");
    const start = source.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} missing`);
    const bodyStart = source.indexOf("{", source.indexOf(")", start));
    let depth = 0;
    for (let index = bodyStart; index < source.length; index += 1) {
      if (source[index] === "{") depth += 1;
      if (source[index] === "}") { depth -= 1; if (depth === 0) return source.slice(start, index + 1); }
    }
    throw new Error(`${name} unterminated`);
  };
  const context = {
    window: { OUTING_APP_CONFIG: config, OnlineManagedRules: Rules },
    location: { search: "" },
    URLSearchParams,
    getAuthedStudent: () => null,
    getStudentCategory: (student) => student.category,
    isLocalStudentPreview: () => false,
    isTeacherAdmin: () => admin,
  };
  vm.createContext(context);
  vm.runInContext([
    grab("online-managed.js", "isOnlineManagedTasksEnabled"),
    grab("online-managed.js", "isOnlineManagedTasksStudent"),
    grab("online-managed-admin.js", "omAdminEnabled"),
  ].join("\n"), context);
  return context;
}

test("hidden mode: the student screen only changes for the test student", () => {
  const hidden = loadClientHelpers({ onlineManagedTasksEnabled: false });
  assert.equal(hidden.isOnlineManagedTasksStudent({ id: "99001", category: "online_managed" }), true);
  assert.equal(hidden.isOnlineManagedTasksStudent({ id: "99002", category: "online_managed" }), false);
  assert.equal(hidden.isOnlineManagedTasksStudent({ id: "1901", category: "online_managed" }), false);
  assert.equal(hidden.isOnlineManagedTasksStudent({ id: "99001", category: "offline" }), false, "다른 유형은 테스트 학번이어도 영향 없음");
  assert.equal(hidden.isOnlineManagedTasksStudent({ id: "99001", category: "lecture" }), false);
  assert.equal(hidden.isOnlineManagedTasksStudent(null), false);
  const open = loadClientHelpers({ onlineManagedTasksEnabled: true });
  assert.equal(open.isOnlineManagedTasksStudent({ id: "1901", cohort: "19", category: "online_managed" }), true);
  assert.equal(open.isOnlineManagedTasksStudent({ id: "1802", cohort: "18", category: "online_managed" }), false, "18기는 기존 화면을 그대로 쓴다");
  assert.equal(open.isOnlineManagedTasksStudent({ id: "1902", cohort: "", category: "online_managed" }), false, "기수가 없으면 열리지 않는다");
  assert.equal(open.isOnlineManagedTasksStudent({ id: "1801", category: "offline" }), false);
});

test("hidden mode: the admin menu is shown to admins only", () => {
  assert.equal(loadClientHelpers({ onlineManagedTasksEnabled: false }, { admin: true }).omAdminEnabled(), true);
  assert.equal(loadClientHelpers({ onlineManagedTasksEnabled: false }, { admin: false }).omAdminEnabled(), false, "조교에게는 숨김");
  assert.equal(loadClientHelpers({}, { admin: false }).omAdminEnabled(), false);
  assert.equal(loadClientHelpers({ onlineManagedTasksEnabled: true }, { admin: false }).omAdminEnabled(), true);
});

function stage2Fixture(hidden = false, extraDeps = {}) {
  const data = hidden ? hiddenSeed() : seed();
  const studentId = hidden ? '99001' : '1901';
  const source = taskOf(data, 3, 'weekly_fitness');
  data.online_managed_submissions.push({ id: '33333333-3333-4333-8333-000000000001', task_id: source.id, student_id: studentId,
    submitted_at: '2027-01-17T01:00:00Z', is_late: false, review_status: 'unchecked',
    payload: { counts: { pushup: 49, situp: 55, squat: 50 }, cafeUploaded: true, underQuota: false } });
  data.online_managed_daily_tasks = []; data.online_managed_daily_submissions = []; data.online_managed_exemptions = [];
  const memory = createMemoryStore(data);
  const state = { now: new Date('2027-01-18T03:00:00Z') };
  const service = createRawService({ requestStore: memory.store, now: () => state.now, access: { globalEnabled: () => !hidden }, ...extraDeps });
  return { ...memory, state, service, call: makeCaller(service), source, student: memory.tables.students.find(s => s.id === studentId) };
}
const adminActor = { role: 'admin', username: 'admin' };
const taActor = { role: 'student_manager', username: 'ta', permissions: ['penalties.read','penalties.write'] };

test('cron endpoint requires a 32-character CRON_SECRET Bearer token and never leaks failures', async () => {
  const { createHandler: createJudgeHandler } = require('../api/online-managed-judge.js');
  let calls = 0;
  const run = async (method, token, secret = 'x'.repeat(32), failure = false) => {
    const res = { headers: {}, setHeader(k,v) { this.headers[k]=v; }, status(c) { this.code=c; return this; }, json(v) { this.body=v; } };
    await createJudgeHandler({ secret, service: { async judgeAll() { calls++; if (failure) throw Error('private database detail'); return {ok:true, created:1}; } } })({ method, headers: { authorization: token } }, res);
    assert.equal(res.headers['Cache-Control'], 'no-store'); return res;
  };
  assert.equal((await run('POST', 'Bearer '+'x'.repeat(32))).code, 405);
  for (const token of [undefined, '', 'Bearer wrong', 'Bearer '+'é'.repeat(32), 'x'.repeat(39)]) assert.equal((await run('GET', token)).code, 401);
  assert.equal((await run('GET','Bearer short','short')).code, 401);
  assert.equal(calls, 0);
  assert.deepEqual((await run('GET','Bearer '+'x'.repeat(32))).body, {ok:true,created:1});
  const failure = await run('GET','Bearer '+'x'.repeat(32), 'x'.repeat(32), true);
  assert.equal(failure.code, 503); assert.equal(JSON.stringify(failure.body).includes('private'), false);
  const config = JSON.parse(require('node:fs').readFileSync('vercel.json','utf8'));
  assert.deepEqual((config.crons || []).filter(c => c.path === '/api/online-managed-judge'), [{ path: '/api/online-managed-judge', schedule: '1 * * * *' }], '매시 1분에 판정한다');
});

test('judgeAll runs without a board or student request, respects deadlines and canceled penalties', async () => {
  const f = stage2Fixture();
  f.state.now = new Date('2026-12-28T01:00:00Z');
  assert.equal((await f.service.judgeAll()).created, 0);
  assert.equal(f.tables.online_managed_daily_tasks.length, 0);
  f.state.now = new Date('2027-01-18T03:00:00Z');
  assert.ok((await f.service.judgeAll()).created > 0);
  const count = f.tables.penalties.length;
  const penalty = f.tables.penalties[0];
  await f.service.adminPenaltyCancel(adminActor, { id: penalty.id, reason: '운영 확인' });
  assert.equal((await f.service.judgeAll()).created, 0);
  assert.equal(f.tables.penalties.length, count);
  assert.ok(penalty.deleted_at);
  f.tables.online_managed_config[0].data.autoPenaltyEnabled = false;
  f.state.now = new Date('2027-01-22T03:00:00Z');
  assert.equal((await f.service.judgeAll()).disabled, true);
  assert.equal(f.tables.penalties.length, count);
});

test('hidden mode: authenticated cron judges and generates daily tasks only for 99001 in the configured cohort', async () => {
  const f = stage2Fixture(true);
  const result = await f.service.judgeAll();
  assert.equal(result.students, 1);
  assert.ok(f.tables.penalties.every(p => p.student_id === '99001'));
  assert.equal(f.tables.online_managed_daily_tasks.length, 7);
  assert.ok(f.tables.online_managed_daily_tasks.every(t => t.student_id === '99001'));
  f.tables.online_managed_config[0].data.cohort = '19';
  assert.equal((await f.service.judgeAll()).students, 0);
});

test('daily tasks inherit the prior weekly targets, run Mon–Sun, and exclude missing and successful weekly submissions', async () => {
  const f = stage2Fixture();
  f.tables.online_managed_config[0].data.fitnessTargets[4] = { pushup: 99, situp: 99, squat: 99 };
  await f.service.judgeAll();
  const tasks = f.tables.online_managed_daily_tasks;
  assert.equal(tasks.length, 7, '미제출 1902는 대상이 아니다');
  assert.deepEqual(tasks.map(t => t.task_date), ['2027-01-18','2027-01-19','2027-01-20','2027-01-21','2027-01-22','2027-01-23','2027-01-24']);
  assert.deepEqual(tasks[0].targets, { pushup:50,situp:55,squat:50 }, '다음 주 목표나 미달분이 아닌 전 주 목표');
  assert.equal(tasks[0].opens_at, '2027-01-17T15:00:00.000Z');
  assert.equal(tasks[0].due_at, '2027-01-18T15:00:00.000Z');
  await f.service.judgeAll(); assert.equal(tasks.length, 7);
  f.tables.online_managed_submissions.push({ task_id:f.source.id,student_id:'1902',submitted_at:'2027-01-17T01:00:00Z',payload:{counts:{pushup:50,situp:55,squat:50},underQuota:true} });
  await f.service.judgeAll(); assert.equal(tasks.length, 7, '클라이언트 underQuota 값은 신뢰하지 않는다');
  const board = await f.service.adminBoard(adminActor,{week:4});
  assert.equal(board.dailyTasks.length,7);
  const overview = await f.service.studentOverview(f.student);
  assert.equal(overview.tasks.filter(t => t.kind === 'daily_fitness').length,7);
  assert.equal((await f.service.studentOverview(f.tables.students[1])).tasks.filter(t => t.kind === 'daily_fitness').length,0);
});

test('daily-submit validates ownership, counts, cafe confirmation and the exact midnight boundary', async () => {
  const f = stage2Fixture(); await f.service.judgeAll();
  const task = f.tables.online_managed_daily_tasks[0];
  const payload = { counts:{pushup:50,situp:55,squat:50}, cafeUploaded:true };
  await assert.rejects(f.service.submitDaily(f.tables.students[1],{taskId:task.id,payload}),/task_not_found/);
  await assert.rejects(f.service.submitDaily(f.student,{taskId:task.id,payload:{counts:payload.counts}}),/cafe_upload_required/);
  await assert.rejects(f.service.submitDaily(f.student,{taskId:task.id,payload:{counts:{pushup:50},cafeUploaded:true}}),/count_required/);
  await assert.rejects(f.service.submitDaily(f.student,{taskId:f.tables.online_managed_daily_tasks[1].id,payload}),/not_open/);
  f.state.now = new Date('2027-01-18T14:59:59.999Z');
  const response = await f.call({ action:'daily-submit',studentId:f.student.id,deviceToken:'device-1901',taskId:task.id,payload });
  assert.equal(response.code,200);
  f.state.now = new Date('2027-01-18T15:00:00.000Z');
  await assert.rejects(f.service.submitDaily(f.student,{taskId:task.id,payload}),/deadline_passed/);
  await f.service.judgeAll(); assert.equal(f.tables.penalties.filter(p => p.online_daily_task_id).length,0);
  f.state.now = new Date('2027-01-19T15:00:00Z');
  await f.service.judgeAll();
  const auto = f.tables.penalties.filter(p => p.online_daily_task_id);
  assert.equal(auto.length,1); assert.equal(auto[0].points,1);
  await f.service.adminPenaltyCancel(adminActor,{id:auto[0].id,reason:'취소 확인'});
  await f.service.judgeAll(); assert.equal(f.tables.penalties.filter(p => p.online_daily_task_id).length,1);
});

test('daily assignments include the week after the final weekly task and avoid retroactive days for late weekly submissions', async () => {
  const f=stage2Fixture();
  const source=taskOf(f.tables,4,'weekly_fitness');
  source.targets={pushup:50,situp:55,squat:50};
  f.tables.online_managed_submissions.push({task_id:source.id,student_id:f.student.id,submitted_at:'2027-01-27T01:00:00Z',payload:{counts:{pushup:40,situp:55,squat:50}}});
  f.state.now=new Date('2027-01-27T03:00:00Z');
  const board=await f.service.adminBoard(adminActor,{week:5});
  assert.equal(board.week,5); assert.equal(board.taskWeekCount,5);
  assert.deepEqual(board.dailyTasks.map(t=>t.task_date),['2027-01-27','2027-01-28','2027-01-29','2027-01-30','2027-01-31']);
  assert.ok(!f.tables.penalties.some(p=>p.online_daily_task_id&&board.dailyTasks.some(t=>t.id===p.online_daily_task_id)),'늦은 주간 제출로 지난 날짜 벌점을 소급하지 않는다');
});

test('daily exemption approval is limited to that day and returned on-time submissions retain their on-time judgment', async () => {
  const f=stage2Fixture(); await f.service.judgeAll();
  const daily=f.tables.online_managed_daily_tasks[0];
  const request=await f.service.requestExemption(f.student,{taskId:daily.id,daily:true,kind:'sick',reason:'진료 일정'});
  await f.service.decideExemption(adminActor,{id:request.exemption.id,decision:'approved'});
  await assert.rejects(f.service.submitDaily(f.student,{taskId:daily.id,payload:{counts:{pushup:50,situp:55,squat:50},cafeUploaded:true}}),/task_excused/);
  f.state.now=new Date('2027-01-19T15:00:00Z'); await f.service.judgeAll();
  const dailyPenalties=f.tables.penalties.filter(p=>p.online_daily_task_id);
  assert.equal(dailyPenalties.length,1); assert.notEqual(dailyPenalties[0].online_daily_task_id,daily.id);
  const note=taskOf(f.tables,3,'wrong_note');
  assert.deepEqual(Rules.judgeTask(note,[f.student],{now:'2027-01-20T00:00:00Z',submissions:[{task_id:note.id,student_id:f.student.id,submitted_at:'2027-01-19T00:00:00Z',is_late:false}]}),[]);
});

test('exemption-request validates reasons, rejects duplicates and preserves rejected requests on reapplication', async () => {
  const f=stage2Fixture();
  const body={taskId:f.source.id,kind:'sick',reason:'병원 진료'};
  await assert.rejects(f.service.requestExemption(f.student,{...body,reason:''}),/invalid_exemption/);
  const result=await f.call({action:'exemption-request',studentId:f.student.id,deviceToken:'device-1901',...body});
  assert.equal(result.code,200); assert.equal(result.body.exemption.status,'pending');
  await assert.rejects(f.service.requestExemption(f.student,body),/exemption_exists/);
  await assert.rejects(f.service.decideExemption(adminActor,{id:result.body.exemption.id,decision:'rejected'}),/note_required/);
  await f.service.decideExemption(adminActor,{id:result.body.exemption.id,decision:'rejected',note:'확인 자료 필요'});
  await f.service.requestExemption(f.student,body);
  assert.deepEqual(f.tables.online_managed_exemptions.map(e=>e.status),['rejected','pending']);
});

test('sick exemption evidence stays in the student folder and only admins can open it', async () => {
  const env={url:process.env.SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY};
  process.env.SUPABASE_URL='https://local.test'; process.env.SUPABASE_SERVICE_ROLE_KEY='local-test-key';
  try {
    const calls=[];
    const f=stage2Fixture(false,{requestStorage:async(method,path,body)=>{calls.push({path,body});
      return path.startsWith('object/sign/')?JSON.parse(body).paths.map(p=>({signedURL:'/object/sign/'+p})):{};}});
    const dataUrl='data:image/jpeg;base64,'+Buffer.from('photo').toString('base64');
    const upload=await f.call({action:'upload-photo',purpose:'exemption',studentId:f.student.id,deviceToken:'device-1901',dataUrl});
    assert.equal(upload.code,200); assert.match(upload.body.path,/^exemptions\/1901\/[0-9a-f-]{36}\.jpg$/);
    await assert.rejects(f.service.uploadPhoto(f.student,{purpose:'exemption',dataUrl:'data:text/html;base64,AAAA'}),/invalid_photo/);
    const path=upload.body.path, body={taskId:f.source.id,kind:'sick',reason:'병원 진료'};
    for(const bad of [{photos:[path.replace('/1901/','/1902/')]},{photos:['exemptions/1901/../1902/a.jpg']},{photos:[7]},{photos:path},{photos:Array(6).fill(path)},{kind:'family',photos:[path]}])
      await assert.rejects(f.service.requestExemption(f.student,{...body,...bad}),/invalid_photo/);
    const {exemption}=await f.service.requestExemption(f.student,{...body,photos:[path]});
    assert.deepEqual(exemption.evidence_photos,[path]);
    await assert.rejects(f.service.adminPhotoUrls(taActor,{exemptionId:exemption.id}),/forbidden/);
    assert.deepEqual((await f.service.adminPhotoUrls(adminActor,{exemptionId:exemption.id})).urls,['https://local.test/storage/v1/object/sign/'+path]);
    assert.equal(JSON.parse(calls.at(-1).body).expiresIn,600);
  } finally {
    for(const [name,value] of [['SUPABASE_URL',env.url],['SUPABASE_SERVICE_ROLE_KEY',env.key]]) if(value===undefined) delete process.env[name]; else process.env[name]=value;
  }
});

test('admin-exemption-decide cancels only matching automatic penalties, retains history, and excludes future judgment', async () => {
  const f=stage2Fixture(); await f.service.judgeAll();
  f.state.now=new Date('2027-01-19T03:00:00Z'); await f.service.judgeAll();
  const daily=f.tables.online_managed_daily_tasks[0];
  await f.service.adminPenaltyAdd(adminActor,{studentId:f.student.id,taskId:f.source.id,points:2,reason:'수동 확인'});
  const request=await f.service.requestExemption(f.student,{taskId:f.source.id,kind:'family',reason:'경조사 참석'});
  const decision=await f.service.decideExemption(adminActor,{id:request.exemption.id,decision:'approved'});
  assert.equal(decision.canceled,1,'주간 목표 미달 자체는 벌점 없음, 연결된 일일 미제출 벌점만 취소');
  assert.ok(f.tables.penalties.find(p=>p.online_daily_task_id===daily.id).deleted_at);
  assert.ok(f.tables.penalties.some(p=>p.online_task_id===f.source.id&&p.source==='ta'&&!p.deleted_at));
  const count=f.tables.penalties.filter(p=>p.online_daily_task_id).length;
  f.state.now=new Date('2027-01-22T03:00:00Z'); await f.service.judgeAll();
  assert.equal(f.tables.penalties.filter(p=>p.online_daily_task_id).length,count);
  await assert.rejects(f.service.decideExemption(adminActor,{id:request.exemption.id,decision:'approved'}),/already_decided/);
});

test('hidden mode: exemption-request rejects ordinary and other-type students and inaccessible daily tasks', async () => {
  const f=stage2Fixture(true); await f.service.judgeAll();
  for(const id of ['99002','1901','1801']) assert.equal((await f.call({action:'exemption-request',studentId:id,deviceToken:`device-${id}`,taskId:f.source.id,kind:'sick',reason:'병가 신청'})).code,403);
  const request=await f.call({action:'exemption-request',studentId:'99001',deviceToken:'device-99001',taskId:f.source.id,kind:'sick',reason:'병가 신청'});
  assert.equal(request.code,200);
  assert.ok(f.tables.online_managed_exemptions.every(e=>e.student_id==='99001'));
});

test('hidden mode: daily-submit only accepts the test student and cannot submit another student’s task', async () => {
  const f=stage2Fixture(true); await f.service.judgeAll();
  const task=f.tables.online_managed_daily_tasks[0], payload={counts:{pushup:50,situp:55,squat:50},cafeUploaded:true};
  assert.equal((await f.call({action:'daily-submit',studentId:'99002',deviceToken:'device-99002',taskId:task.id,payload})).code,403);
  assert.equal((await f.call({action:'daily-submit',studentId:'99001',deviceToken:'device-99001',taskId:task.id,payload})).code,200);
});

test('hidden mode: admin-exemption-decide requires admin and rejects non-test student records', async () => {
  const f=stage2Fixture(true);
  const request=await f.service.requestExemption(f.student,{taskId:f.source.id,kind:'sick',reason:'진료 면제'});
  const body={id:request.exemption.id,decision:'approved'};
  await assert.rejects(f.service.decideExemption(taActor,body),/forbidden/);
  assert.equal((await f.call({action:'admin-exemption-decide',...body})).code,401);
  f.tables.online_managed_exemptions.push({id:'55555555-5555-4555-8555-000000000001',student_id:'99002',task_id:f.source.id,status:'pending'});
  await assert.rejects(f.service.decideExemption(adminActor,{...body,id:'55555555-5555-4555-8555-000000000001'}),/not_found/);
  assert.equal((await f.service.decideExemption(adminActor,body)).ok,true);
});

test('hidden mode: admin-daily-review requires admin and cannot change non-test submissions', async () => {
  const f=stage2Fixture(true); await f.service.judgeAll();
  await f.service.submitDaily(f.student,{taskId:f.tables.online_managed_daily_tasks[0].id,payload:{counts:{pushup:50,situp:55,squat:50},cafeUploaded:true}});
  const row=f.tables.online_managed_daily_submissions[0];
  const other={...row,id:'55555555-5555-4555-8555-000000000002',student_id:'99002'};
  f.tables.online_managed_daily_submissions.push(other);
  const body={submissionIds:[row.id,other.id],decision:'ok'};
  await assert.rejects(f.service.reviewDaily(taActor,body),/forbidden/);
  assert.equal((await f.call({action:'admin-daily-review',...body})).code,401);
  const result=await f.service.reviewDaily(adminActor,body);
  assert.deepEqual(result.updated.map(r=>r.id),[row.id]); assert.equal(other.review_status,'unchecked');
});

test('standing displays final warning at 13 and manual removal candidate at 15', () => {
  assert.equal(Rules.penaltyStanding(10).key,'consult'); assert.equal(Rules.penaltyStanding(12).key,'consult');
  assert.equal(Rules.penaltyStanding(13).key,'warning'); assert.equal(Rules.penaltyStanding(15).key,'removal');
  assert.equal(Rules.penaltyStanding(0).key,'normal');
});

test('new admin actions route authenticated sessions and block assistants with penalty permissions', async () => {
  const { createSessionToken } = require('../api/teacher-auth-utils.js');
  const previous = process.env.TEACHER_SESSION_SECRET;
  process.env.TEACHER_SESSION_SECRET = 'local-stage2-test-secret';
  try {
    const f=stage2Fixture(true); await f.service.judgeAll();
    const request=await f.service.requestExemption(f.student,{taskId:f.source.id,kind:'other',reason:'사유 확인'});
    const cookie=actor=>({cookie:`teacher_session=${createSessionToken(process.env.TEACHER_SESSION_SECRET,actor)}`});
    assert.equal((await f.call({action:'admin-exemption-decide',id:request.exemption.id,decision:'approved'},cookie(taActor))).code,403);
    assert.equal((await f.call({action:'admin-daily-review',submissionIds:[],decision:'ok'},cookie(taActor))).code,403);
    assert.equal((await f.call({action:'admin-exemption-decide',id:request.exemption.id,decision:'approved'},cookie(adminActor))).code,200);
    assert.equal((await f.call({action:'admin-daily-review',submissionIds:[],decision:'ok'},cookie(adminActor))).code,400, '관리자 인증 후 입력 검증까지 도달');
  } finally { if(previous===undefined)delete process.env.TEACHER_SESSION_SECRET; else process.env.TEACHER_SESSION_SECRET=previous; }
});

test('migration chain protects assignment, deadline, exemption and judgment integrity in PostgreSQL', async t => {
  const {PGlite}=require(process.env.PGLITE_MODULE || 'C:/Users/Public/Documents/ESTsoft/CreatorTemp/ox-db-tools/node_modules/@electric-sql/pglite');
  const fs=require('node:fs');
  const db=new PGlite(); t.after(()=>db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table public.students(id text primary key);
    create table public.exams(id uuid primary key);
    create table public.penalties(id uuid primary key default gen_random_uuid(),student_id text references students(id),student_name text,class_name text,points integer,reason text,manager_name text,created_at timestamptz default now(),deleted_at timestamptz,deleted_by text);
    create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    insert into students values('99001'),('99002');
    insert into penalties(student_id,points,reason) values('99001',3,'기존 수동 벌점');`);
  await db.exec(fs.readFileSync('supabase/migrations/20261209120000_online_managed_tasks.sql','utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261209130000_online_managed_stage2.sql','utf8'));
  const tables=['online_managed_daily_tasks','online_managed_daily_submissions','online_managed_exemptions'];
  for(const table of tables) {
    const security=(await db.query('select relrowsecurity from pg_class where oid=$1::regclass',[table])).rows[0]; assert.equal(security.relrowsecurity,true);
    for(const role of ['anon','authenticated']) {
      for(const op of ['SELECT','INSERT','UPDATE','DELETE']) assert.equal((await db.query('select has_table_privilege($1,$2,$3) allowed',[role,table,op])).rows[0].allowed,false);
      assert.equal((await db.query("select has_function_privilege($1,'online_managed_decide_exemption(uuid,text,text,text)','EXECUTE') allowed",[role])).rows[0].allowed,false);
    }
  }
  assert.equal((await db.query('select count(*)::int n from penalties')).rows[0].n,1,'마이그레이션이 기존 데이터를 변경하지 않는다');
  await db.exec('grant usage on schema public to service_role; grant select,insert,update on students,penalties,online_managed_tasks,online_managed_config to service_role; set role service_role;');
  const source=(await db.query("insert into online_managed_tasks(cohort,week_number,kind,title,opens_at,due_at) values('99',1,'weekly_fitness','체력','2027-01-04T00:00+09','2027-01-10T12:00+09') returning id")).rows[0].id;
  const daily=(await db.query("insert into online_managed_daily_tasks(source_task_id,student_id,task_date,week_number,title,opens_at,due_at) values($1,'99001','2027-01-11',2,'일일','2027-01-11T00:00+09','2027-01-12T00:00+09') returning id",[source])).rows[0].id;
  await assert.rejects(db.query("insert into online_managed_daily_submissions(task_id,student_id) values($1,'99002')",[daily]),/foreign key/);
  const insertAuto=async(taskId,dailyId,rule='missing')=>(await db.query("insert into penalties(student_id,points,reason,source,online_task_id,online_daily_task_id,rule_key) values('99001',1,'자동','auto',$1,$2,$3) returning id",[taskId,dailyId,rule])).rows;
  assert.equal((await insertAuto(source,null)).length,1);
  assert.equal((await insertAuto(source,null,'late')).length,0,'같은 과제의 missing/late 중복 방지');
  assert.equal((await insertAuto(null,daily)).length,1);
  await db.query("insert into penalties(student_id,points,reason,source,online_task_id) values('99001',2,'조교 벌점','ta',$1)",[source]);
  const exemption=(await db.query("insert into online_managed_exemptions(student_id,task_id,kind,reason) values('99001',$1,'sick','병원 진료') returning id",[source])).rows[0].id;
  const decision=(await db.query("select online_managed_decide_exemption($1,'approved','admin','확인') r",[exemption])).rows[0].r;
  assert.equal(decision.ok,true); assert.equal(decision.canceled,2);
  assert.equal((await db.query("select count(*)::int n from penalties where source='auto' and deleted_at is not null")).rows[0].n,2);
  assert.equal((await db.query("select sum(points)::int n from penalties where deleted_at is null")).rows[0].n,5,'기존 수동/조교 벌점 보존');
  assert.equal((await insertAuto(source,null)).length,0,'승인 뒤 재판정 차단');
  assert.equal((await insertAuto(null,daily)).length,0,'주간 면제의 일일 과제에도 재판정 차단');
  assert.equal((await db.query("select online_managed_decide_exemption($1,'approved','admin','') r",[exemption])).rows[0].r.ok,false);
  const note=(await db.query("insert into online_managed_tasks(cohort,week_number,kind,title,opens_at,due_at) values('99',2,'wrong_note','오답','2027-01-11T00:00+09','2027-01-12T13:00+09') returning id")).rows[0].id;
  const early=(await db.query("insert into online_managed_exemptions(student_id,task_id,kind,reason) values('99001',$1,'family','경조사 참석') returning id",[note])).rows[0].id;
  await db.query("select online_managed_decide_exemption($1,'approved','admin','')",[early]);
  assert.equal((await insertAuto(note,null)).length,0,'벌점 INSERT보다 승인이 먼저 완료된 경우도 안전');
  await db.exec('reset role;'+fs.readFileSync('supabase/migrations/20261216082025_online_managed_exemption_evidence.sql','utf8')+'set role service_role;');
  assert.deepEqual((await db.query('select evidence_photos from online_managed_exemptions where id=$1',[early])).rows[0].evidence_photos,[],'기존 신청은 빈 배열');
  await db.query("update online_managed_exemptions set evidence_photos=array['exemptions/99001/a.jpg'] where id=$1",[early]);
  await assert.rejects(db.query("update online_managed_exemptions set evidence_photos=array['1','2','3','4','5','6'] where id=$1",[early]),/check constraint/);
  const ordinary=(await db.query("insert into penalties(student_id,points,reason,source) values('99002',1,'다른 기능','auto') returning id")).rows;
  assert.equal(ordinary.length,1,'온관반 과제와 관계없는 기존 기능은 그대로');
  await db.exec(fs.readFileSync('docs/online-managed-stage2-verification-20261209.sql','utf8'));

  // 보완 SQL 적용 전에 이미 있던 과제·제출을 준비한다.
  const currentDate = (await db.query("select ((clock_timestamp() at time zone 'Asia/Seoul')::date)::text as date_key")).rows[0].date_key;
  const independentSource = (await db.query("insert into online_managed_tasks(cohort,week_number,kind,title,opens_at,due_at) " +
    "values('99',3,'weekly_fitness','체력','2027-01-18T00:00+09','2027-01-24T12:00+09') returning id")).rows[0].id;
  const createDaily = async (day, sourceId = independentSource) => (await db.query(
    "insert into online_managed_daily_tasks(source_task_id,student_id,task_date,week_number,title,opens_at,due_at) " +
    "values($1,'99001',$2::date,2,'자정 검증',($2::date::timestamp at time zone 'Asia/Seoul'),(($2::date+1)::timestamp at time zone 'Asia/Seoul')) returning id",
    [sourceId,Rules.addDays(currentDate,day)])).rows;
  const pastSubmitted = (await createDaily(-1))[0].id;
  const pastMissing = (await createDaily(-2, source))[0].id;
  const open = (await createDaily(0))[0].id;
  const future = (await createDaily(1))[0].id;
  const submit = (id) => db.query("insert into online_managed_daily_submissions(task_id,student_id,submitted_at) " +
    "values($1,'99001','2000-01-01T00:00:00Z') returning submitted_at,is_late",[id]);
  await submit(pastSubmitted);
  await db.exec("reset role");
  await db.exec(fs.readFileSync('supabase/migrations/20261209140000_online_managed_consultations.sql','utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261209150000_online_managed_judgment_guards.sql','utf8'));
  await db.exec("set role service_role");
  assert.deepEqual(await createDaily(-3),[],'처음 생성하는 과제는 DB 시각으로도 소급 방지');
  await assert.rejects(submit(future),{code:'PT409',message:'not_open'});
  await assert.rejects(submit(pastMissing),{code:'PT409',message:'deadline_passed'});
  const accepted = (await submit(open)).rows[0];
  assert.equal(Rules.kstDateKey(accepted.submitted_at),currentDate,'API가 제공한 시각 대신 실제 DB 접수 시각을 저장');
  assert.equal(accepted.is_late,false);
  await db.query("update online_managed_daily_submissions set review_status='ok' where task_id=$1",[pastSubmitted]);
  assert.equal((await insertAuto(null,pastSubmitted)).length,0,'오래된 판정 조회 결과가 들어와도 제출 확인 후 차단');
  assert.equal((await insertAuto(null,open)).length,0,'마감 전 벌점 차단');
  // 기존 테스트의 주간 과제는 면제된 상태이므로 해당 연결을 유지한다.
  assert.equal((await insertAuto(null,pastMissing)).length,0,'연결된 주간 면제 과제의 벌점 차단');
  await db.query("update online_managed_daily_tasks set source_task_id=$1 where id=$2",[independentSource,pastMissing]);
  assert.equal((await insertAuto(null,pastMissing)).length,1,'마감이 지난 실제 미제출의 벌점은 유지');
  assert.equal((await insertAuto(null,pastMissing)).length,0,'동일 일일 과제 벌점은 한 번만 생성');
});

test("hidden mode: study-week shows the test student's track and saved checklist only", async () => {
  const fixture = stage2Fixture(true);
  fixture.state.now = new Date("2027-01-19T04:00:00Z");
  fixture.tables.online_managed_study_checks.push(
    {student_id:"99001",study_date:"2027-01-19",items:{lecture:true}},
    {student_id:"99002",study_date:"2027-01-19",items:{analysis:true}},
  );
  const action = { action:"study-week", week:4 };
  for (const id of ["99002","1901","1801"]) {
    assert.equal((await fixture.call({...action,studentId:id,deviceToken:"device-"+id})).code,403);
  }
  const response = await fixture.call({...action,studentId:"99001",deviceToken:"device-99001"});
  assert.equal(response.code,200);
  assert.equal(response.body.days.length,7);
  const tuesday = response.body.days.find((day) => day.date === "2027-01-19");
  assert.ok(tuesday.lessons.some(({subject}) => subject === "해양경찰학개론"));
  assert.equal(tuesday.items.find(({key}) => key==="lecture").completed,true);
  assert.equal(tuesday.items.find(({key}) => key==="analysis").completed,false);
  assert.equal(response.body.days.find((day) => day.date === "2027-01-20").elapsed,false);
  assert.equal((await fixture.call({...action,week:0,studentId:"99001",deviceToken:"device-99001"})).code,400);
  fixture.tables.online_managed_config[0].data.cohort="19";
  assert.equal((await fixture.call({...action,studentId:"99001",deviceToken:"device-99001"})).code,404);
});

test("hidden mode: monthly-report includes only the test student's records and KST month totals", async () => {
  const fixture = stage2Fixture(true);
  fixture.state.now = new Date("2027-01-20T03:00:00Z");
  const exam = taskOf(fixture.tables,3,"weekly_exam");
  exam.exam_id = "exam-3";
  const unrankedExam = taskOf(fixture.tables,4,"weekly_exam");
  unrankedExam.exam_id = "exam-4";
  fixture.tables.exam_sections.push({id:"section-4",exam_id:"exam-4"});
  fixture.tables.exam_submissions.push({id:"attempt",exam_section_id:"section-4",student_id:"99001",status:"submitted"});
  fixture.tables.online_managed_weekly_ranks = [
    {task_id:exam.id,exam_id:exam.exam_id,student_id:"99001",score:78,rank:7,total:31},
    {task_id:exam.id,exam_id:exam.exam_id,student_id:"99002",score:100,rank:1,total:31},
    {task_id:unrankedExam.id,exam_id:"previous-linked-exam",student_id:"99001",score:98,rank:1,total:31},
  ];
  fixture.tables.penalties.push(
    {id:"before-month",student_id:"99001",points:2,reason:"이전 달",created_at:"2026-12-31T14:59:59Z"},
    {id:"in-month",student_id:"99001",points:1,reason:"이번 달",created_at:"2026-12-31T15:00:00Z"},
    {id:"canceled",student_id:"99001",points:5,reason:"취소",created_at:"2027-01-12T05:00:00Z",deleted_at:"2027-01-13T00:00:00Z"},
    {id:"other",student_id:"99002",points:99,reason:"다른 학생",created_at:"2027-01-12T05:00:00Z"},
  );
  fixture.tables.online_managed_consultations = [{student_id:"99001",summary:"관리자만 읽을 수 있는 메모"}];
  fixture.tables.online_managed_study_checks.push(
    {student_id:"99001",study_date:"2027-01-19",items:{lecture:true}},
    {student_id:"99002",study_date:"2027-01-19",items:{analysis:true}},
  );
  const call = (studentId, month = "2027-01") => fixture.call({
    action:"monthly-report",month,studentId,deviceToken:"device-"+studentId,targetStudentId:"99002",
  });
  for (const id of ["99002","1901","1801"]) assert.equal((await call(id)).code,403);
  const response = await call("99001");
  assert.equal(response.code,200);
  assert.equal(response.body.month,"2027-01");
  assert.deepEqual(response.body.rankHistory.map(({rank})=>rank),[7]);
  assert.equal(response.body.penaltyTotal,3);
  assert.equal(response.body.progress.completed,1);
  assert.ok(response.body.progress.planned > 1);
  assert.deepEqual(response.body.penalties.map(({id})=>id),["in-month"]);
  assert.equal(response.body.records.find((row)=>row.id===unrankedExam.id).status,"submitted");
  assert.ok(!JSON.stringify(response.body).includes("관리자만 읽을 수 있는 메모"));
  assert.equal((await call("99001","2030-01")).code,400);
});

test("hidden mode: admin-student-detail and admin-consultation-add restrict the target and protect private notes", async () => {
  const {createSessionToken} = require("../api/teacher-auth-utils.js");
  const previous = process.env.TEACHER_SESSION_SECRET;
  process.env.TEACHER_SESSION_SECRET = "stage3-local-test-only";
  try {
    const fixture = stage2Fixture(true);
    const cookie = (actor) => ({cookie:"teacher_session="+createSessionToken(process.env.TEACHER_SESSION_SECRET,actor)});
    const record = { action:"admin-consultation-add", studentId:"99001",date:"2027-01-18",time:"10:30",method:"zoom",summary:"학습 상담 완료",
      followUp:"다음 주 확인",requestId:"55555555-5555-4555-8555-000000000099" };
    const detail = { action:"admin-student-detail",studentId:"99001",month:"2027-01" };
    for (const body of [record,detail]) {
      assert.equal((await fixture.call(body)).code,401);
      assert.equal((await fixture.call(body,cookie(taActor))).code,403);
      assert.equal((await fixture.call({...body,studentId:"99002"},cookie(adminActor))).code,404);
      assert.equal((await fixture.call({...body,studentId:"1801"},cookie(adminActor))).code,404);
    }
    assert.equal((await fixture.call({...record,date:"2027-02-30"},cookie(adminActor))).code,400);
    assert.equal((await fixture.call({...record,date:"2027-01-19"},cookie(adminActor))).code,400);
    assert.equal((await fixture.call({...record,summary:" "},cookie(adminActor))).code,400);
    // 상담 일시·방식(전화/ZOOM/대면)은 필수이고 미래 시각은 받지 않는다(지금 1/18 12:00 KST).
    assert.equal((await fixture.call({...record,method:""},cookie(adminActor))).code,400);
    assert.equal((await fixture.call({...record,method:"email"},cookie(adminActor))).code,400);
    assert.equal((await fixture.call({...record,time:""},cookie(adminActor))).code,400);
    assert.equal((await fixture.call({...record,time:"24:00"},cookie(adminActor))).code,400);
    assert.equal((await fixture.call({...record,time:"12:01"},cookie(adminActor))).code,400);
    const saved = await fixture.call(record,cookie(adminActor));
    assert.equal(saved.code,200);
    assert.equal((await fixture.call(record,cookie(adminActor))).code,200);
    assert.equal((await fixture.call({...record,summary:"다른 상담 내용"},cookie(adminActor))).code,409);
    assert.equal(fixture.tables.online_managed_consultations.length,1);
    const response = await fixture.call(detail,cookie(adminActor));
    assert.equal(response.code,200);
    assert.equal(response.body.student.id,"99001");
    assert.equal(response.body.consultations[0].summary,record.summary);
    assert.equal(response.body.consultations[0].created_by,"admin");
    assert.equal(response.body.consultations[0].method,"zoom");
    assert.equal(response.body.consultations[0].consulted_at,"2027-01-18T01:30:00.000Z");
  } finally {
    if (previous === undefined) delete process.env.TEACHER_SESSION_SECRET;
    else process.env.TEACHER_SESSION_SECRET = previous;
  }
});

test("student detail adds study-cafe time by the 4am study day without exposing it to the student report", async () => {
  const f = stage2Fixture(true); // 지금 1/18 12:00 KST
  const row = (n, subject_name, started_at, elapsed_seconds, extra = {}) => ({ id: `66666666-6666-4666-8666-00000000000${n}`,
    student_id: f.student.id, subject_name, started_at, elapsed_seconds, status: "completed", ...extra });
  f.tables.study_cafe_sessions = [
    row(1, "형사법", "2026-12-31T18:30:00.000Z", 900), // 1/1 03:30 KST → 12/31
    row(2, "형사법", "2027-01-06T01:00:00.000Z", 3600), // 그 전 7일
    row(3, "헌법", "2027-01-11T18:30:00.000Z", 1800), // 1/12 03:30 KST → 1/11(그 전 7일)
    row(4, "헌법", "2027-01-12T01:00:00.000Z", 7200), // 최근 7일 첫날
    row(5, "형사법", "2027-01-18T02:00:00.000Z", 600, { status: "running", active_started_at: "2027-01-18T02:50:00.000Z" }), // 600 + 진행 중 600
    { ...row(6, "형사법", "2027-01-18T01:00:00.000Z", 99999), student_id: "other" },
  ];
  const { study } = await f.service.studentDetail(adminActor, { studentId: f.student.id, month: "2027-01" });
  assert.equal(study.monthSeconds, 13800);
  assert.equal(study.studiedDays, 4);
  assert.deepEqual(study.subjects, [{ subject: "헌법", seconds: 9000 }, { subject: "형사법", seconds: 4800 }]);
  assert.deepEqual([study.week[0], study.week[6], study.week.length], [{ date: "2027-01-12", seconds: 7200 }, { date: "2027-01-18", seconds: 1200 }, 7]);
  assert.equal(study.previousWeekSeconds, 5400);
  const december = await f.service.studentDetail(adminActor, { studentId: f.student.id, month: "2026-12" });
  assert.equal(december.study.monthSeconds, 900);
  assert.deepEqual(december.study.week, study.week);
  assert.equal("study" in await f.service.monthlyReport(f.student, { month: "2027-01" }), false);
});

test("student overview adds today's and this week's study-cafe time by the 4am study day", async () => {
  const f = stage2Fixture(true); // 지금 1/18(월) 12:00 KST
  const row = (n, started_at, elapsed_seconds, extra = {}) => ({ id: `66666666-6666-4666-8666-00000000000${n}`,
    student_id: f.student.id, subject_name: "형사법", started_at, elapsed_seconds, status: "completed", ...extra });
  f.tables.study_cafe_sessions = [
    row(1, "2027-01-17T18:30:00.000Z", 900), // 1/18 03:30 KST → 1/17(지난주 일요일)
    row(2, "2027-01-17T19:30:00.000Z", 3600), // 1/18 04:30 KST
    row(3, "2027-01-18T02:00:00.000Z", 600, { status: "running", active_started_at: "2027-01-18T02:50:00.000Z" }),
    { ...row(4, "2027-01-18T01:00:00.000Z", 99999), student_id: "other" },
  ];
  assert.deepEqual((await f.service.studentOverview(f.student)).studyTime, { date: "2027-01-18", todaySeconds: 4800, weekSeconds: 4800 });
  f.state.now = new Date("2027-01-18T18:30:00.000Z"); // 1/19 03:30 KST는 아직 1/18
  f.tables.study_cafe_sessions[2].status = "completed";
  assert.equal((await f.service.studentOverview(f.student)).studyTime.date, "2027-01-18");
  f.state.now = new Date("2027-01-19T03:00:00.000Z");
  assert.deepEqual((await f.service.studentOverview(f.student)).studyTime, { date: "2027-01-19", todaySeconds: 0, weekSeconds: 4200 });
  // 개강(2026-12-28) 전에도 순공시간을 보낸다.
  f.state.now = new Date("2026-12-15T03:00:00.000Z");
  f.tables.study_cafe_sessions = [row(5, "2026-12-15T01:00:00.000Z", 1800)];
  assert.deepEqual((await f.service.studentOverview(f.student)).studyTime, { date: "2026-12-15", todaySeconds: 1800, weekSeconds: 1800 });
});

test("students set their own study challenge goal and admins can read it", async () => {
  const f = stage2Fixture(true);
  assert.equal((await f.service.studentOverview(f.student)).studyGoal, null);
  const goal = { dailyMinutes: 390, weeklyMinutes: 2400 };
  assert.deepEqual(await f.service.saveStudyGoal(f.student, goal), { ok: true, studyGoal: goal });
  await f.service.saveStudyGoal(f.student, { ...goal, weeklyMinutes: 2100, studentId: "other" });
  assert.deepEqual(f.tables.online_managed_study_goals.map((row) => [row.student_id, row.daily_minutes, row.weekly_minutes]), [[f.student.id, 390, 2100]]);
  const saved = { dailyMinutes: 390, weeklyMinutes: 2100 };
  assert.deepEqual((await f.service.studentOverview(f.student)).studyGoal, saved);
  assert.deepEqual((await f.service.studentDetail(adminActor, { studentId: f.student.id, month: "2027-01" })).studyGoal, saved);
  for (const [dailyMinutes, weeklyMinutes] of [[30, 1800], [990, 1800], [310, 1800], [300, 240], [300, 6060], [300, 1830], ["300", 1800], [undefined, 1800]]) {
    await assert.rejects(f.service.saveStudyGoal(f.student, { dailyMinutes, weeklyMinutes }), /invalid_study_goal/);
  }
  // 목표 표를 못 읽어도 홈은 열리고, 목표는 '안 정함'(null)과 구분된다.
  const broken = createRawService({ now: () => f.state.now, access: { globalEnabled: () => false },
    requestStore: (method, path, ...rest) => path.startsWith("online_managed_study_goals") ? Promise.reject(new Error("store_error")) : f.store(method, path, ...rest) });
  const overview = await broken.studentOverview(f.student);
  assert.equal(overview.ok, true);
  assert.equal(overview.studyGoal, undefined);
});

test("stage3 in-app notices reflect upcoming deadlines, exemptions, returned work and penalty standing", () => {
  const now = new Date("2027-01-18T03:00:00Z");
  const task = (id, due, kind = "wrong_note") => ({
    id,title:id,kind,opens_at:"2027-01-17T15:00:00Z",due_at:due,
  });
  const due = "2027-01-18T15:00:00Z";
  const data = { penalties:{total:13},config:{consultThreshold:10},
    tasks:[task("오늘",due),task("면제 과제",due),task("반려",due),task("기한 지남","2027-01-18T01:00:00Z","daily_fitness"),
      task("나중","2027-01-21T03:00:00Z"),task("시험 미연결",due,"weekly_exam")],
    submissions:[{task_id:"반려",review_status:"returned",review_note:"사진을 다시 올려 주세요."},
      {task_id:"기한 지남",review_status:"returned",review_note:"영상 확인 필요"}],
    exemptions:[{student_id:"99001",task_id:"면제 과제",status:"approved",decided_at:"2027-01-18T00:00:00Z"}],
  };
  assert.deepEqual(Rules.buildNotices({studentId:"99001",data,now}).map(({title})=>title),
    ["최종 경고","마감 예정 · 오늘","다시 제출 · 반려","검수 반려 · 기한 지남","면제 승인 · 면제 과제"]);
});

test("stage3 migration allows only service-role consultation reads and inserts", async (t) => {
  const fs = require("node:fs");
  const { PGlite } = require(process.env.PGLITE_MODULE || "C:/Users/Public/Documents/ESTsoft/CreatorTemp/ox-db-tools/node_modules/@electric-sql/pglite");
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create table students(id text primary key); insert into students values ('99001');");
  await db.exec(fs.readFileSync("supabase/migrations/20261209140000_online_managed_consultations.sql","utf8"));
  const granted = await db.query("select relrowsecurity, has_table_privilege('anon',oid,'SELECT') anon_read, has_table_privilege('authenticated',oid,'INSERT') student_write, has_table_privilege('service_role',oid,'UPDATE') service_update from pg_class where oid='public.online_managed_consultations'::regclass");
  assert.deepEqual(granted.rows,[{relrowsecurity:true,anon_read:false,student_write:false,service_update:false}]);
  await db.exec("set role service_role");
  await db.exec("insert into online_managed_consultations(student_id,consulted_on,summary,created_by) values ('99001','2027-01-18','상담 기록','admin')");
  assert.equal((await db.query("select summary from online_managed_consultations")).rows[0].summary,"상담 기록");
  await db.exec("reset role; set role authenticated");
  await assert.rejects(db.query("select summary from online_managed_consultations"),/permission denied/);
});

test("hidden mode: cron filters by 99001 before the roster or assignment query hits its row limit", async () => {
  const fixture = stage2Fixture(true);
  const readPaths = [];
  const service = createRawService({
    now: () => fixture.state.now, access: {globalEnabled: () => false},
    requestStore: async (method, path, body, headers) => {
      const rows = await fixture.store(method,path,body,headers);
      if (method !== "GET") return rows;
      readPaths.push(path);
      return path.startsWith("students?") ? rows.slice(0,1) : rows;
    },
  });
  const result = await service.judgeAll();
  assert.equal(result.students,1);
  assert.ok(readPaths.some(path => path.startsWith("students?") && path.includes("&id=in.(99001)")));
  assert.ok(readPaths.filter(path => path.startsWith("online_managed_submissions?"))
    .every(path => path.includes("student_id=in.(99001)")));
  assert.ok(fixture.tables.penalties.every(row => row.student_id === "99001"));
});

test("late initialization assigns only today and future days, without dropping previously assigned penalties", async () => {
  const fixture = stage2Fixture(true);
  let inserts = 0;
  const service = createRawService({now:()=>fixture.state.now,access:{globalEnabled:()=>false},
    requestStore: (method,path,body,headers) => {
      if (method === "POST" && path.startsWith("online_managed_daily_tasks?")) inserts++;
      return fixture.store(method,path,body,headers);
    }});
  fixture.state.now = new Date("2027-01-20T04:00:00Z");
  await service.judgeAll();
  assert.deepEqual(fixture.tables.online_managed_daily_tasks.map(row=>row.task_date),
    ["2027-01-20","2027-01-21","2027-01-22","2027-01-23","2027-01-24"]);
  assert.equal(fixture.tables.penalties.filter(row=>row.online_daily_task_id).length,0);
  fixture.state.now = new Date("2027-01-21T04:00:00Z");
  await service.judgeAll();
  assert.equal(inserts,1,"같은 일일 과제를 매번 다시 저장하지 않는다");
  const dailyPenalties = fixture.tables.penalties.filter(row=>row.online_daily_task_id);
  assert.equal(dailyPenalties.length,1);
  assert.equal(dailyPenalties[0].online_daily_task_id,fixture.tables.online_managed_daily_tasks[0].id);
});

test("global preview assistants cannot read or assign daily-task records through legacy admin actions", async () => {
  const fixture = stage2Fixture();
  await fixture.service.judgeAll();
  const task = fixture.tables.online_managed_daily_tasks[0];
  await fixture.service.submitDaily(fixture.student,{taskId:task.id,payload:{counts:{pushup:50,situp:55,squat:50},cafeUploaded:true}});
  const {penalty} = await fixture.service.adminPenaltyAdd(adminActor,{
    studentId:fixture.student.id,taskId:task.id,daily:true,points:1,reason:"검수 벌점",
  });
  const board = await fixture.service.adminBoard(taActor,{week:4});
  assert.ok(board.tasks.every(row=>row.kind!=="daily_fitness"));
  assert.deepEqual(board.dailyTasks,[]);
  assert.deepEqual(board.dailySubmissions,[]);
  assert.ok(board.penalties.every(row => !row.online_daily_task_id));
  await assert.rejects(fixture.service.adminPenaltyAdd(taActor,{studentId:fixture.student.id,taskId:task.id,daily:true,points:1,reason:"x"}),/forbidden/);
  await assert.rejects(fixture.service.adminPenaltyUpdate(taActor,{id:penalty.id,points:2,reason:"수정"}),/forbidden/);
  await assert.rejects(fixture.service.adminPenaltyCancel(taActor,{id:penalty.id,reason:"취소"}),/forbidden/);
});

test("weekly ranks include all submitted scores when the exam query needs a second page", async () => {
  const fixture = stage2Fixture(true);
  const task = taskOf(fixture.tables,4,"weekly_exam");
  task.exam_id = "exam-with-pages";
  fixture.tables.exam_sections.push({id:"section",exam_id:task.exam_id,question_count:100});
  for (let i=0; i<501; i++) {
    fixture.tables.exam_submissions.push({id:String(i).padStart(5,"0"),exam_section_id:"section",
      student_id:i===500 ? "99001" : "p"+i,status:"submitted",score:i,correct_count:80,submitted_at:"2027-01-18T04:00:00Z"});
  }
  fixture.state.now = new Date("2027-01-18T07:00:00Z");
  await fixture.service.judgeAll();
  assert.equal(fixture.tables.online_managed_weekly_ranks[0].total,501);
  assert.equal(fixture.tables.online_managed_weekly_ranks[0].rank,1);
});

test("daily submission reports the DB's deadline decision if the request crossed midnight in transit", async () => {
  const fixture = stage2Fixture(true);
  await fixture.service.judgeAll();
  const task = fixture.tables.online_managed_daily_tasks[0];
  const service = createRawService({
    now: ()=>fixture.state.now,access:{globalEnabled:()=>false},
    requestStore: (method,path,body,headers) => {
      if (method === "POST" && path.startsWith("online_managed_daily_submissions?")) {
        throw Object.assign(new Error("store_error"),{status:409,detail:'{"code":"PT409","message":"deadline_passed"}'});
      }
      return fixture.store(method,path,body,headers);
    },
  });
  const response = await makeCaller(service)({action:"daily-submit",studentId:"99001",deviceToken:"device-99001",
    taskId:task.id,payload:{counts:{pushup:50,situp:55,squat:50},cafeUploaded:true}});
  assert.equal(response.code,409);
  assert.equal(response.body.error,"deadline_passed");
});


// ===== 판정 조회 페이지 처리·소급 방지 보완 (Claude, 2026-12-09) =====
// Supabase max_rows(기본 1000)처럼 모든 GET 응답을 1000행에서 자르는 저장소.
const cappedStore = (memory, urls = []) => async (method, path, body, headers) => {
  urls.push(`${method} ${path}`);
  const rows = await memory.store(method, path, body, headers);
  return method === 'GET' && Array.isArray(rows) ? rows.slice(0, 1000) : rows;
};
const onlineStudent = (id) => ({ id, name: `학생${id}`, track: '경찰직 - 공채(순경)', cohort: 19, class_name: '온라인 관리반',
  student_category: 'online_managed', is_active: true, account_type: 'student', created_at: '2026-12-01T00:00:00Z' });

test('cron judgment reads every page so on-time students never get a missing penalty when rows exceed max_rows', async () => {
  const data = seed();
  const note = taskOf(data, 2, 'wrong_note');
  const fitness = taskOf(data, 1, 'weekly_fitness');
  let n = 0;
  const sid = () => `66666666-6666-4666-8666-${String(n++).padStart(12, '0')}`;
  for (let i = 0; i < 1200; i++) {
    const id = `x${String(i).padStart(4, '0')}`;
    data.students.push(onlineStudent(id));
    data.online_managed_submissions.push({ id: sid(), task_id: note.id, student_id: id, submitted_at: '2027-01-10T00:00:00Z', is_late: false, payload: {} });
    data.online_managed_submissions.push({ id: sid(), task_id: fitness.id, student_id: id, submitted_at: '2027-01-03T00:00:00Z', is_late: false, payload: {} });
  }
  data.online_managed_submissions.push({ id: 'ffffffff-6666-4666-8666-000000000001', task_id: note.id, student_id: '1901', submitted_at: '2027-01-11T00:00:00Z', is_late: false, payload: {} });
  data.online_managed_submissions.push({ id: 'ffffffff-6666-4666-8666-000000000002', task_id: fitness.id, student_id: '1901', submitted_at: '2027-01-03T00:00:00Z', is_late: false, payload: {} });
  const memory = createMemoryStore(data);
  const urls = [];
  const service = createService({ requestStore: cappedStore(memory, urls), now: () => new Date(new Date(note.due_at).getTime() + 3600e3) });
  const result = await service.judgeAll();
  assert.equal(result.students, 1202, '1000명을 넘는 학생 명단도 끝까지 읽는다');
  assert.equal(memory.tables.penalties.filter((p) => p.student_id === '1901').length, 0, '제때 낸 학생에게 미제출 벌점이 없어야 한다');
  assert.equal(memory.tables.penalties.filter((p) => p.student_id.startsWith('x')).length, 0);
  assert.ok(memory.tables.penalties.some((p) => p.student_id === '1902' && p.rule_key === 'missing'), '실제 미제출자는 그대로 판정한다');
  assert.ok(Math.max(...urls.map((u) => u.length)) < 6000, '학생·과제 목록을 나눠 URL이 길어지지 않는다');
});

test('auto penalties only cover tasks due after the admin turned them on', async () => {
  const f = stage2Fixture();
  const config = f.tables.online_managed_config[0].data;
  config.autoPenaltyEnabled = false;
  await f.service.adminConfigSave(adminActor, { config: { ...config, autoPenaltyEnabled: false } });
  assert.equal(f.tables.online_managed_config[0].data.autoPenaltyEnabledAt, null);
  // 4주차 월요일(1/18 12:00 KST)에 처음 켠다.
  f.state.now = new Date('2027-01-18T03:00:00Z');
  await f.service.adminConfigSave(adminActor, { config: { ...config, autoPenaltyEnabled: true, autoPenaltyEnabledAt: '2020-01-01T00:00:00Z' } });
  const saved = f.tables.online_managed_config[0].data;
  assert.equal(saved.autoPenaltyEnabledAt, '2027-01-18T03:00:00.000Z', '켠 시각은 서버가 정하고 클라이언트 값은 무시한다');
  await f.service.judgeAll();
  assert.equal(f.tables.penalties.length, 0, '켜기 전에 마감한 1~3주차는 소급하지 않는다');
  // 다시 저장해도 처음 켠 시각을 유지한다.
  f.state.now = new Date('2027-01-19T03:00:00Z');
  await f.service.adminConfigSave(adminActor, { config: { ...saved, consultThreshold: 11 } });
  assert.equal(f.tables.online_managed_config[0].data.autoPenaltyEnabledAt, '2027-01-18T03:00:00.000Z');
  // 켠 뒤 마감한 4주차 오답노트(1/19 13:00 KST) 미제출은 기록한다.
  f.state.now = new Date('2027-01-19T05:00:00Z');
  await f.service.judgeAll();
  const weeks = f.tables.penalties.filter((p) => p.online_task_id).map((p) => f.tables.online_managed_tasks.find((t) => t.id === p.online_task_id)?.week_number);
  assert.ok(weeks.length > 0 && weeks.every((w) => w === 4), `4주차만 기록: ${weeks}`);
  const dailyDue = f.tables.penalties.filter((p) => p.online_daily_task_id)
    .map((p) => f.tables.online_managed_daily_tasks.find((t) => t.id === p.online_daily_task_id).due_at);
  assert.ok(dailyDue.every((due) => due >= '2027-01-18T03:00:00.000Z'), '일일 체력도 켠 뒤 마감분만 기록한다');
  // 끄면 켠 시각을 지운다.
  await f.service.adminConfigSave(adminActor, { config: { ...saved, autoPenaltyEnabled: false } });
  assert.equal(f.tables.online_managed_config[0].data.autoPenaltyEnabledAt, null);
});

test('scheduled judgment only revisits tasks due within the lookback window', async () => {
  const f = stage2Fixture();
  f.state.now = new Date('2027-03-15T03:00:00Z'); // 1~4주차 마감 후 6주 이상 지난 시점
  await f.service.judgeAll();
  assert.equal(f.tables.penalties.length, 0, '42일보다 오래된 마감은 이전 실행에서 판정한 것으로 보고 다시 보지 않는다');
});

test('daily-task judgment splits id lists so the request URL stays bounded', async () => {
  const f = stage2Fixture();
  const urls = [];
  const service = createRawService({ requestStore: cappedStore(f, urls), now: () => f.state.now, access: { globalEnabled: () => true } });
  f.state.now = new Date('2027-01-18T03:00:00Z');
  for (let i = 0; i < 300; i++) {
    const d = Rules.addDays('2026-12-08', i % 40);
    f.tables.online_managed_daily_tasks.push({ id: `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`, source_task_id: f.source.id,
      student_id: '1901', task_date: d, week_number: 4, title: 't', opens_at: Rules.kstDateTime(d).toISOString(),
      due_at: Rules.kstDateTime(Rules.addDays(d, 1)).toISOString(), targets: {}, is_active: true });
  }
  await service.judgeAll();
  assert.ok(Math.max(...urls.map((u) => u.length)) < 6000, `max URL ${Math.max(...urls.map((u) => u.length))}`);
});

test('assistant board totals include daily-fitness penalties hidden from the list', async () => {
  const f = stage2Fixture();
  const daily = { id: '77777777-7777-4777-8777-000000000001', source_task_id: f.source.id, student_id: '1901', task_date: '2027-01-18',
    week_number: 4, title: '01/18 일일 체력 과제', opens_at: '2027-01-17T15:00:00.000Z', due_at: '2027-01-18T15:00:00.000Z', targets: {}, is_active: true };
  f.tables.online_managed_daily_tasks.push(daily);
  f.tables.penalties.push({ id: '88888888-8888-4888-8888-000000000001', student_id: '1901', points: 1, reason: '일일 체력 미제출 (자동)',
    source: 'auto', online_daily_task_id: daily.id, rule_key: 'missing', created_at: '2027-01-18T15:01:00Z', deleted_at: null });
  f.tables.penalties.push({ id: '88888888-8888-4888-8888-000000000002', student_id: '1901', points: 2, reason: '거짓 제출',
    source: 'ta', online_task_id: f.source.id, rule_key: 'false_submission', created_at: '2027-01-18T02:00:00Z', deleted_at: null });
  const board = await f.service.adminBoard(taActor, { week: 4 });
  assert.ok(board.penalties.every((p) => !p.online_daily_task_id), '조교 목록에는 일일 체력 벌점을 보이지 않는다');
  assert.equal(board.hiddenPenaltyPoints['1901'], 1);
  const adminBoardData = await f.service.adminBoard(adminActor, { week: 4 });
  assert.deepEqual(adminBoardData.hiddenPenaltyPoints, {});
});

test('scheduled rank refresh rereads older exams only once a day', async () => {
  const data = seed();
  data.exams.push({ id: '33333333-3333-4333-8333-000000000001', name: '2주차 주간평가', week_number: 2 });
  data.exam_sections.push({ id: '44444444-4444-4444-8444-000000000001', exam_id: '33333333-3333-4333-8333-000000000001', question_count: 20, track: '전체', subject: '해양경찰학개론', is_active: true });
  const memory = createMemoryStore(data);
  const exam = taskOf(memory.tables, 3, 'weekly_exam');
  exam.exam_id = '33333333-3333-4333-8333-000000000001';
  const reads = (urls) => urls.filter((u) => u.startsWith('GET exam_submissions') && !u.includes('student_id=')).length;
  const run = async (iso) => {
    const urls = [];
    await createService({ requestStore: cappedStore(memory, urls), now: () => new Date(iso) }).judgeAll();
    return reads(urls);
  };
  assert.equal(await run('2027-01-11T07:00:00Z'), 1, '마감 직후(26시간 이내)에는 매시 다시 계산한다');
  assert.equal(await run('2027-01-14T07:00:00Z'), 0, '그 뒤에는 매시 실행에서 건너뛴다');
  assert.equal(await run('2027-01-14T19:00:00Z'), 1, '한국 04시 실행에서 하루 한 번 다시 계산한다');
});

test('consultation method migration is additive, keeps old rows and limits methods to phone/zoom/in_person', async (t) => {
  const fs = require('node:fs');
  const { PGlite } = require(process.env.PGLITE_MODULE || 'C:/Users/Public/Documents/ESTsoft/CreatorTemp/ox-db-tools/node_modules/@electric-sql/pglite');
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create table students(id text primary key); insert into students values ('99001');");
  await db.exec(fs.readFileSync('supabase/migrations/20261209140000_online_managed_consultations.sql', 'utf8'));
  await db.exec("grant usage on schema public to service_role; set role service_role; insert into online_managed_consultations(student_id,consulted_on,summary,created_by) values ('99001','2027-01-17','기존 상담','admin'); reset role;");
  await db.exec(fs.readFileSync('supabase/migrations/20261209160000_online_managed_consultation_method.sql', 'utf8'));
  const old = (await db.query('select summary, method, consulted_at from online_managed_consultations')).rows;
  assert.deepEqual(old, [{ summary: '기존 상담', method: null, consulted_at: null }], '기존 행은 그대로 두고 새 열은 비워 둔다');
  await db.exec('set role service_role');
  await db.exec("insert into online_managed_consultations(student_id,consulted_on,consulted_at,method,summary,created_by) values ('99001','2027-01-18','2027-01-18T10:30:00+09:00','zoom','방식 포함 상담','admin')");
  await assert.rejects(db.query("insert into online_managed_consultations(student_id,consulted_on,method,summary,created_by) values ('99001','2027-01-18','email','잘못된 방식','admin')"), /check/);
  await db.exec('reset role');
  const granted = (await db.query("select has_table_privilege('anon','public.online_managed_consultations','SELECT') anon_read, has_table_privilege('authenticated','public.online_managed_consultations','INSERT') student_write")).rows[0];
  assert.deepEqual(granted, { anon_read: false, student_write: false });
});

test('curriculum weeks follow the configured start date (QA start earlier than the real opening)', () => {
  const gongchae = '경찰직 - 공채(순경)';
  // 커리큘럼 기준(1주차 12/28)으로는 12/9가 개강 전이라 강의가 없다.
  assert.equal(Rules.lessonsForDate(Curriculum, '2026-12-09', gongchae).lessons.length, 0);
  // 운영 설정 1주차가 11/30이면 12/9(수)는 2주차 수요일: 화요일 현장 강의(해사법규)를 본다.
  const qa = Rules.lessonsForDate(Curriculum, '2026-12-09', gongchae, '2026-11-30').lessons;
  assert.deepEqual(qa.map((l) => [l.subject, l.week]), [['해사법규', 2]]);
  // 실제 개강일과 같으면 기존 결과와 같다.
  assert.deepEqual(Rules.lessonsForDate(Curriculum, '2026-12-29', gongchae, '2026-12-28'), Rules.lessonsForDate(Curriculum, '2026-12-29', gongchae));
  // 월요일이 아닌 값이나 잘못된 값은 커리큘럼 시작일로 돌아간다.
  assert.equal(Rules.lessonsForDate(Curriculum, '2026-12-09', gongchae, '2026-12-01').lessons.length, 0);
  assert.equal(Rules.lessonsForDate(Curriculum, '2026-12-09', gongchae, 'not-a-date').lessons.length, 0);
  // 주간 시간표(study-week)도 같은 기준을 쓴다.
  const config = Rules.normalizeConfig({ startDate: '2026-11-30', weekCount: 14 });
  const week2 = Rules.studyWeek(Curriculum, config, 2, gongchae, [], '2026-12-09');
  assert.ok(week2.some((day) => day.date === '2026-12-09' && day.lessons.some((l) => l.subject === '해사법규')));
});

// ===== 발급형 월간 리포트 =====
function reportFixture(hidden = true, extraDeps = {}) {
  const f = stage2Fixture(hidden, extraDeps);
  const sid = f.student.id;
  // 2·3·4주차 주간평가에 시험을 연결하고 저장된 전체 석차를 둔다.
  [2, 3, 4].forEach((week, i) => {
    const exam = taskOf(f.tables, week, 'weekly_exam');
    exam.exam_id = `55555555-5555-4555-8555-00000000000${week}`;
    (f.tables.online_managed_weekly_ranks = f.tables.online_managed_weekly_ranks || []).push({ task_id: exam.id, student_id: sid, exam_id: exam.exam_id,
      week_number: week, score: [60, 70, 80][i], wrong_count: [20, 14, 9][i], rank: [40, 25, 12][i], total: 150 });
  });
  f.tables.online_managed_reports = [];
  f.tables.study_cafe_sessions = [
    { id: '66666666-6666-4666-8666-000000000001', student_id: sid, elapsed_seconds: 7200, started_at: '2027-01-05T01:00:00Z' },
    { id: '66666666-6666-4666-8666-000000000002', student_id: sid, elapsed_seconds: 3600, started_at: '2027-01-20T01:00:00Z' },
    { id: '66666666-6666-4666-8666-000000000003', student_id: sid, elapsed_seconds: 999999, started_at: '2027-03-20T01:00:00Z' },
    // 새벽 4시 경계: 회차 첫날 03:30은 전날 공부라 빠지고, 종료 다음 날 03:30은 마지막 날 공부라 들어간다.
    { id: '66666666-6666-4666-8666-000000000004', student_id: sid, elapsed_seconds: 500000, started_at: '2026-12-27T18:30:00.000Z' },
    { id: '66666666-6666-4666-8666-000000000005', student_id: sid, elapsed_seconds: 600, started_at: '2027-01-24T18:30:00.000Z' },
  ];
  f.state.now = new Date('2027-01-25T03:00:00Z'); // 1회차(1~4주차, 12/28~1/24)가 끝난 뒤
  return f;
}

test('monthly reports: admin drafts, comments and publishes; students only see issued snapshots', async () => {
  const f = reportFixture(true);
  await assert.rejects(f.service.reportBoard(taActor, {}), /admin|forbidden|permission/i);
  const board = await f.service.reportBoard(adminActor, {});
  assert.equal(board.period.index, 1);
  assert.deepEqual([board.period.weekFrom, board.period.weekTo, board.period.from, board.period.to], [1, 4, '2026-12-28', '2027-01-24']);
  assert.equal(board.ended, true);
  assert.deepEqual(board.students.map((s) => s.student.id), ['99001'], '숨김 모드: 99001만');
  const draft = await f.service.reportDraft(adminActor, { period: 1 });
  assert.deepEqual([draft.created, draft.updated, draft.skipped], [1, 0, 0]);
  const row = f.tables.online_managed_reports[0];
  assert.equal(row.status, 'draft');
  assert.deepEqual(row.data.exams.series.map((s) => [s.week, s.wrongCount, s.rank]), [[2, 20, 40], [3, 14, 25], [4, 9, 12]]);
  assert.equal(row.data.study.seconds, 11400, '회차 기간 안의 순공시간만(새벽 4시 기준)');
  assert.match(row.comment_draft, /처음 20개였던 틀린 개수가 9개까지 줄었고, 전체 석차도 40위에서 12위로 올랐어요/);
  // 발행 전에는 학생에게 보이지 않는다.
  assert.deepEqual((await f.service.studentReports(f.student)).reports, []);
  assert.deepEqual((await f.service.studentOverview(f.student)).reports, []);
  await assert.rejects(f.service.studentReport(f.student, { id: row.id }), /report_not_found/);
  // 코멘트 저장 → 발행.
  await f.service.reportSave(adminActor, { id: row.id, comment: '꾸준히 잘했어요. 다음 회차도 법규 회독 유지!' });
  assert.ok(row.reviewed_at);
  const pub = await f.service.reportPublish(adminActor, { period: 1 });
  assert.equal(pub.published, 1);
  assert.deepEqual([row.status, row.edition, row.comment], ['published', 1, '꾸준히 잘했어요. 다음 회차도 법규 회독 유지!']);
  // 학생: 목록·새 알림·열람 기록.
  const overview = await f.service.studentOverview(f.student);
  assert.equal(overview.reports.length, 1);
  const notices = Rules.buildNotices({ studentId: f.student.id, data: overview, now: f.state.now });
  assert.ok(notices.some((n) => n.kind === 'report' && n.reportId === row.id));
  const opened = await f.service.studentReport(f.student, { id: row.id });
  assert.equal(opened.report.comment, '꾸준히 잘했어요. 다음 회차도 법규 회독 유지!');
  assert.ok(row.viewed_at, '처음 열면 열람 시각을 남긴다');
  // 발행본은 고정: 석차가 바뀌어도 그대로, 초안 다시 만들기도 건너뛴다.
  f.tables.online_managed_weekly_ranks[2].rank = 99;
  assert.equal((await f.service.studentReport(f.student, { id: row.id })).report.data.exams.series[2].rank, 12);
  assert.equal((await f.service.reportDraft(adminActor, { period: 1 })).skipped, 1);
  // 다시 발행하면 지금 숫자로 새 판이 되고 다시 새 리포트가 된다.
  await f.service.reportPublish(adminActor, { period: 1, ids: [row.id], republish: true });
  assert.deepEqual([row.edition, row.viewed_at, row.data.exams.series[2].rank], [2, null, 99]);
});

test('monthly reports: hidden mode and ownership guard every report action', async () => {
  const f = reportFixture(true);
  await f.service.reportDraft(adminActor, { period: 1 });
  await f.service.reportPublish(adminActor, { period: 1 });
  const row = f.tables.online_managed_reports[0];
  // 다른 학생(일반 온관반 99002)은 API 자체에 들어올 수 없고, 남의 리포트 id도 못 연다.
  const other = await f.call({ action: 'report-list', studentId: '99002', deviceToken: 'device-99002' });
  assert.equal(other.code, 403);
  const otherRow = { ...row, id: '77777777-7777-4777-8777-000000000099', student_id: '99002' };
  f.tables.online_managed_reports.push(otherRow);
  await assert.rejects(f.service.studentReport(f.student, { id: otherRow.id }), /report_not_found/);
  await assert.rejects(f.service.reportGet(adminActor, { id: otherRow.id }), /not_found/, '숨김 대상 밖 학생의 리포트는 관리자도 못 연다');
  await assert.rejects(f.service.reportSave(adminActor, { id: row.id, comment: 'x'.repeat(2001) }), /comment_too_long/);
  await assert.rejects(f.service.reportBoard(adminActor, { period: 99 }), /invalid_period/);
  const student = await f.call({ action: 'report-get', studentId: '99001', deviceToken: 'device-99001', id: row.id });
  assert.equal(student.code, 200);
});

test('monthly reports: publishing pushes "report arrived" to the student devices that allow study alerts', async () => {
  const sent = [];
  let failNext = null;
  const sender = async (subscription, payload) => {
    if (failNext) { const error = failNext; failNext = null; throw error; }
    sent.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) });
  };
  const f = reportFixture(true, { pushSender: sender });
  const sub = (id, endpoint, device, prefs = {}) => ({ id, student_id: '99001', device_token_hash: device, endpoint, p256dh: 'k', auth: 'a', enabled: true, notification_preferences: { admin: true, study: true, ...prefs } });
  f.tables.student_push_subscriptions = [
    sub('s1', 'https://push.example/phone', 'dev-phone'),
    sub('s2', 'https://push.example/tablet', 'dev-tablet', { study: false }), // 학습 알림 끔
    sub('s3', 'https://push.example/old', 'dev-old'), // 등록 취소된 기기
    { ...sub('s4', 'https://push.example/other', 'dev-other'), student_id: '99002' }, // 다른 학생
  ];
  f.tables.student_devices = [
    { student_id: '99001', device_token_hash: 'dev-phone', revoked_at: null },
    { student_id: '99001', device_token_hash: 'dev-tablet', revoked_at: null },
    { student_id: '99001', device_token_hash: 'dev-old', revoked_at: '2027-01-01T00:00:00Z' },
    { student_id: '99002', device_token_hash: 'dev-other', revoked_at: null },
  ];
  await f.service.reportDraft(adminActor, { period: 1 });
  const row = f.tables.online_managed_reports[0];
  const pub = await f.service.reportPublish(adminActor, { period: 1 });
  assert.equal(pub.published, 1);
  assert.deepEqual(pub.push, { sent: 1, failed: 0, students: 1 });
  assert.deepEqual(sent.map((m) => [m.endpoint, m.title, m.url]), [['https://push.example/phone', '월간 리포트가 도착했어요', '/#notifications']]);
  assert.match(sent[0].body, /1~4주차 리포트/);
  assert.equal(sent[0].tag, `online-managed-report-${row.id}-1`);
  // 이미 발행한 리포트는 일괄 발행에서 다시 보내지 않는다.
  assert.equal((await f.service.reportPublish(adminActor, { period: 1 })).published, 0);
  assert.equal(sent.length, 1);
  // 다시 발행: 새 판 알림. 만료된 구독(410)은 지우고, 발행은 그대로 성공한다.
  failNext = Object.assign(new Error('gone'), { statusCode: 410 });
  const again = await f.service.reportPublish(adminActor, { period: 1, ids: [row.id], republish: true });
  assert.equal(again.published, 1);
  assert.deepEqual(again.push, { sent: 0, failed: 1, students: 1 });
  assert.equal(row.edition, 2);
  assert.equal(f.tables.student_push_subscriptions.some((s) => s.id === 's1'), false, '만료된 구독은 지운다');
  f.tables.student_push_subscriptions.push(sub('s5', 'https://push.example/phone2', 'dev-phone'));
  await f.service.reportPublish(adminActor, { period: 1, ids: [row.id], republish: true });
  assert.equal(sent.at(-1).title, '월간 리포트가 새로 발행됐어요');
  assert.equal(sent.at(-1).tag, `online-managed-report-${row.id}-3`);
  // 학생 열람 현황: 발행 3판, 아직 안 열어 봄 → 열면 열람 수가 오른다.
  assert.equal((await f.service.reportBoard(adminActor, { period: 1 })).counts.viewed, 0);
  await f.service.studentReport(f.student, { id: row.id });
  const board = await f.service.reportBoard(adminActor, { period: 1 });
  assert.deepEqual([board.counts.published, board.counts.viewed], [1, 1]);
  assert.ok(board.students[0].report.viewedAt);
});

test('monthly reports: push is skipped, never fatal, when web push is not configured or the lookup fails', async () => {
  const saved = ['VAPID_SUBJECT', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'].map((key) => [key, process.env[key]]);
  saved.forEach(([key]) => delete process.env[key]);
  try {
    const f = reportFixture(true);
    await f.service.reportDraft(adminActor, { period: 1 });
    const pub = await f.service.reportPublish(adminActor, { period: 1 });
    assert.equal(pub.published, 1);
    assert.equal(pub.push.skipped, 'push_not_configured');
  } finally {
    saved.forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  }
  const { createPush } = require('../lib/online-managed-push.cjs');
  const broken = createPush({ store: async () => { throw new Error('db down'); }, sender: async () => {} });
  const result = await broken.notifyStudents([{ studentId: '99001', title: 't' }]);
  assert.equal(result.skipped, 'delivery_failed');
});

test('monthly report draft comment reads as short sentences for each situation', () => {
  const { draftComment } = require('../lib/online-managed-reports.cjs');
  const up = draftComment({ exams: { series: [{ week: 1, wrongCount: 22, rank: 41 }, { week: 4, wrongCount: 9, rank: 10, inPeriod: true }] },
    tasks: { rate: 100, late: 0, missing: 0 }, study: { completed: 18, planned: 20, seconds: 37800 }, penalties: { total: 1, periodPoints: 0 } });
  assert.equal(up, '처음 22개였던 틀린 개수가 9개까지 줄었고, 전체 석차도 41위에서 10위로 올랐어요. 과제는 모두 기한 안에 냈어요. 오늘의 공부 체크도 90%로 꾸준했어요. 스터디카페 순공시간은 10시간 30분이에요. 다음 회차도 지금처럼 이어가 봅시다.');
  const down = draftComment({ exams: { series: [{ week: 1, wrongCount: 9, rank: 10 }, { week: 4, wrongCount: 14, rank: 30, inPeriod: true }] },
    tasks: { rate: 75, late: 1, missing: 2 }, study: { completed: 4, planned: 10, seconds: 0 }, penalties: { total: 9, periodPoints: 3, consultThreshold: 10 } });
  assert.match(down, /틀린 개수가 9개에서 14개로 늘었어요\. 오답노트로/);
  assert.match(down, /전체 석차는 10위에서 30위로 내려갔어요/);
  assert.match(down, /과제 제출률은 75%예요\(지각 1건, 미제출 2건\)\./);
  assert.match(down, /오늘의 공부 체크는 40%였어요/);
  assert.match(down, /누적 벌점이 9점이에요\. 10점이 되면 원장님 상담/);
  assert.match(down, /다음 회차에 함께 끌어올려 봅시다\.$/);
  assert.doesNotMatch(down, /순공시간/);
  const single = draftComment({ exams: { series: [{ week: 1, wrongCount: 12, rank: 20, total: 150, inPeriod: true }] } });
  assert.match(single, /^이번 회차 주간평가는 틀린 개수 12개, 전체 석차 20위\(150명 중\)예요\./);
  assert.match(draftComment({ penalties: { total: 11, periodPoints: 2, consultThreshold: 10 } }), /원장님 상담 기준\(10점\)에 이르렀어요/);
  assert.equal(draftComment({}), '이번 회차 기록을 정리했어요. 다음 회차도 함께 꾸준히 해 봅시다.');
  assert.ok(draftComment({ tasks: { rate: 50, missing: 999, late: 999 } }).length <= 2000);
});

// ===== 학생 푸시(학습 알림): 예약 알림·검수·벌점·면제 결과 =====
function pushFixture() {
  const sent = [];
  const f = stage2Fixture(true, { pushSender: async (subscription, payload) => { sent.push(JSON.parse(payload)); } });
  f.tables.student_push_subscriptions = [{ id: 'p1', student_id: '99001', device_token_hash: 'dev-1', endpoint: 'https://push.example/1', p256dh: 'k', auth: 'a', enabled: true, notification_preferences: { study: true } },
    { id: 'p2', student_id: '99002', device_token_hash: 'dev-2', endpoint: 'https://push.example/2', p256dh: 'k', auth: 'a', enabled: true, notification_preferences: { study: true } }];
  f.tables.student_devices = [{ student_id: '99001', device_token_hash: 'dev-1', revoked_at: null }, { student_id: '99002', device_token_hash: 'dev-2', revoked_at: null }];
  f.tables.online_managed_push_log = [];
  return { ...f, sent };
}

test('push: hourly cron sends the weekly fitness target and a 2-hour deadline reminder once, skipping submitted tasks', async () => {
  const f = pushFixture();
  // 월 12:00(KST): 이번 주 주간 체력 과제가 열린 지 하루가 안 됐다.
  const first = await f.service.judgeAll();
  const fitness = f.sent.filter((m) => m.title === '이번 주 주간 체력 목표');
  assert.equal(fitness.length, 1, '숨김 모드: 99001에게만');
  assert.match(fitness[0].body, /일요일 12:00 마감/);
  assert.equal(fitness[0].url, '/#online-tasks');
  assert.ok(first.reminders.sent >= 1);
  assert.ok(f.tables.online_managed_push_log.some((row) => row.kind === 'fitness_target' && row.student_id === '99001'));
  // 같은 시각에 다시 돌아도 다시 보내지 않는다.
  const before = f.sent.length;
  await f.service.judgeAll();
  assert.equal(f.sent.filter((m) => m.title === '이번 주 주간 체력 목표').length, 1);
  assert.equal(f.sent.length, before);
  // 화 11:01(KST): 오답노트 마감 2시간 전.
  const note = taskOf(f.tables, 4, 'wrong_note');
  f.state.now = new Date(new Date(note.due_at).getTime() - 119 * 60000);
  await f.service.judgeAll();
  const reminder = f.sent.filter((m) => m.title === '오답노트 마감 2시간 전');
  assert.equal(reminder.length, 1);
  assert.equal(reminder[0].body, `${note.title}를 13:00까지 제출해 주세요.`);
  await f.service.judgeAll();
  assert.equal(f.sent.filter((m) => m.title === '오답노트 마감 2시간 전').length, 1, '한 번만');
  // 이미 낸 과제는 알리지 않는다.
  f.tables.online_managed_push_log = [];
  f.tables.online_managed_submissions.push({ id: '33333333-3333-4333-8333-000000000099', task_id: note.id, student_id: '99001', submitted_at: f.state.now.toISOString(), is_late: false, review_status: 'unchecked', payload: {} });
  f.sent.length = 0;
  await f.service.judgeAll();
  assert.equal(f.sent.filter((m) => /마감/.test(m.title) && m.tag === `online-managed-deadline-${note.id}`).length, 0);
});

test('push: auto and manual penalties, review returns/comments and exemption decisions reach the student', async () => {
  const f = pushFixture();
  // 자동 벌점(지난 마감 미제출).
  await f.service.judgeAll();
  const auto = f.sent.filter((m) => /^벌점 1점이 기록됐어요$/.test(m.title));
  assert.ok(auto.length >= 1);
  assert.ok(auto.every((m) => m.tag.startsWith('online-managed-penalty-')));
  f.sent.length = 0;
  // 조교 벌점.
  const source = f.source;
  await f.service.adminPenaltyAdd(adminActor, { studentId: '99001', taskId: source.id, points: 2, ruleKey: 'false_submission', reason: '거짓 제출' });
  assert.deepEqual(f.sent.map((m) => [m.title, m.body]), [['벌점 2점이 기록됐어요', '거짓 제출']]);
  f.sent.length = 0;
  // 검수: 반려는 알림, 코멘트 없는 이상 없음·벌점과 함께 남긴 판정(silent)은 알리지 않는다, 코멘트는 알림.
  const subId = '33333333-3333-4333-8333-000000000001';
  await f.service.adminReview(adminActor, { submissionIds: [subId], decision: 'ok' });
  await f.service.adminReview(adminActor, { submissionIds: [subId], decision: 'ok', note: '거짓 제출', silent: true });
  assert.equal(f.sent.length, 0);
  await f.service.adminReview(adminActor, { submissionIds: [subId], decision: 'returned', note: '영상 링크가 없어요' });
  await f.service.adminReview(adminActor, { submissionIds: [subId], decision: 'ok', note: '자세 좋아요' });
  assert.deepEqual(f.sent.map((m) => [m.title, m.body]), [
    ['다시 제출해 주세요', `${source.title}: 영상 링크가 없어요`],
    ['조교 코멘트가 달렸어요', `${source.title}: "자세 좋아요"`],
  ]);
  f.sent.length = 0;
  // 면제 결정.
  const exam = taskOf(f.tables, 4, 'weekly_exam');
  const requested = await f.service.requestExemption(f.student, { taskId: exam.id, kind: 'sick', reason: '독감으로 병원 진료' });
  await f.service.decideExemption(adminActor, { id: requested.exemption.id, decision: 'approved', note: '진단서 확인' });
  assert.deepEqual(f.sent.map((m) => [m.title, m.body]), [['면제 신청이 승인됐어요', `${exam.title} · 진단서 확인`]]);
});

test('push log migration is additive and service-role only', async (t) => {
  const fs = require('node:fs');
  const { PGlite } = require(process.env.PGLITE_MODULE || 'C:/Users/Public/Documents/ESTsoft/CreatorTemp/ox-db-tools/node_modules/@electric-sql/pglite');
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create table students(id text primary key); insert into students values ('99001');");
  await db.exec(fs.readFileSync('supabase/migrations/20261210100000_online_managed_push_log.sql', 'utf8'));
  const g = (await db.query("select relrowsecurity rls, has_table_privilege('anon','public.online_managed_push_log','SELECT') anon_read, has_table_privilege('authenticated','public.online_managed_push_log','INSERT') auth_write, has_table_privilege('service_role','public.online_managed_push_log','INSERT') svc from pg_class where oid='public.online_managed_push_log'::regclass")).rows[0];
  assert.deepEqual(g, { rls: true, anon_read: false, auth_write: false, svc: true });
  await db.exec("insert into online_managed_push_log(key, student_id, kind) values ('deadline_x_99001','99001','deadline') on conflict (key) do nothing; insert into online_managed_push_log(key, student_id, kind) values ('deadline_x_99001','99001','deadline') on conflict (key) do nothing;");
  assert.equal((await db.query('select count(*)::int n from online_managed_push_log')).rows[0].n, 1);
  await assert.rejects(db.exec("insert into online_managed_push_log(key, student_id, kind) values ('k','99001','spam')"));
});

test('study goal migration is service-role only and limits goals like the app does', async (t) => {
  const fs = require('node:fs');
  const { PGlite } = require(process.env.PGLITE_MODULE || 'C:/Users/Public/Documents/ESTsoft/CreatorTemp/ox-db-tools/node_modules/@electric-sql/pglite');
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create table students(id text primary key); insert into students values ('99001');");
  await db.exec(fs.readFileSync('supabase/migrations/20261215100000_online_managed_study_goals.sql', 'utf8'));
  const g = (await db.query("select relrowsecurity rls, has_table_privilege('anon','public.online_managed_study_goals','SELECT') anon_read, has_table_privilege('authenticated','public.online_managed_study_goals','INSERT') auth_write from pg_class where oid='public.online_managed_study_goals'::regclass")).rows[0];
  assert.deepEqual(g, { rls: true, anon_read: false, auth_write: false });
  await db.exec('grant usage on schema public to service_role; set role service_role');
  const save = (daily, weekly) => db.query('insert into online_managed_study_goals(student_id,daily_minutes,weekly_minutes) values ($1,$2,$3) on conflict (student_id) do update set daily_minutes=excluded.daily_minutes, weekly_minutes=excluded.weekly_minutes', ['99001', daily, weekly]);
  for (const [daily, weekly] of [[300, 1800], [60, 60], [960, 6000], [390, 2100]]) await save(daily, weekly);
  for (const [daily, weekly] of [[30, 1800], [990, 1800], [310, 1800], [300, 240], [300, 6060], [300, 1830]]) await assert.rejects(save(daily, weekly), /check/);
  assert.deepEqual((await db.query('select daily_minutes, weekly_minutes from online_managed_study_goals')).rows, [{ daily_minutes: 390, weekly_minutes: 2100 }]);
});

test('monthly report migration is additive, service-role only, and published rows need an issue time', async (t) => {
  const fs = require('node:fs');
  const { PGlite } = require(process.env.PGLITE_MODULE || 'C:/Users/Public/Documents/ESTsoft/CreatorTemp/ox-db-tools/node_modules/@electric-sql/pglite');
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create table students(id text primary key); insert into students values ('99001');");
  await db.exec(fs.readFileSync('supabase/migrations/20261209170000_online_managed_reports.sql', 'utf8'));
  const g = (await db.query("select relrowsecurity rls, has_table_privilege('anon','public.online_managed_reports','SELECT') anon_read, has_table_privilege('authenticated','public.online_managed_reports','SELECT') auth_read, has_table_privilege('service_role','public.online_managed_reports','INSERT') svc from pg_class where oid='public.online_managed_reports'::regclass")).rows[0];
  assert.deepEqual(g, { rls: true, anon_read: false, auth_read: false, svc: true });
  await db.exec('grant usage on schema public to service_role; set role service_role');
  await db.exec("insert into online_managed_reports(student_id,cohort,period_index,week_from,week_to,period_from,period_to) values ('99001','99',1,1,4,'2026-12-28','2027-01-24')");
  await assert.rejects(db.query("update online_managed_reports set status='published'"), /check/, '발행에는 발행 시각과 판 번호가 필요');
  await db.exec("update online_managed_reports set status='published', published_at=now(), edition=1");
  await assert.rejects(db.query("insert into online_managed_reports(student_id,cohort,period_index,week_from,week_to,period_from,period_to) values ('99001','99',1,1,4,'2026-12-28','2027-01-24')"), /unique|duplicate/);
});

// ===== 월간 체력평가 =====
test('monthly fitness falls in the week holding each month\'s last Sunday, due Sunday 12:00', () => {
  const plan = Rules.buildTaskPlan({ startDate: '2026-12-28', weekCount: 14 });
  const monthly = plan.filter((task) => task.kind === 'monthly_fitness');
  assert.deepEqual(monthly.map((task) => [task.week_number, task.title, Rules.formatKstDateTime(task.due_at)]),
    [[5, '1월 월간 체력평가', Rules.formatKstDateTime('2027-01-31T03:00:00Z')], [9, '2월 월간 체력평가', Rules.formatKstDateTime('2027-02-28T03:00:00Z')], [13, '3월 월간 체력평가', Rules.formatKstDateTime('2027-03-28T03:00:00Z')]]);
  assert.equal(monthly[0].opens_at, '2027-01-24T15:00:00.000Z');
  assert.equal(Rules.monthlyFitnessMonth(monthly[1]), '2027-02');
  assert.equal(plan.filter((task) => task.kind === 'weekly_fitness').length, 14, '그 주에도 주간 체력 과제는 그대로');
  assert.equal(Rules.buildTaskPlan({ startDate: '2026-12-28', weekCount: 4 }).some((task) => task.kind === 'monthly_fitness'), false);
});

test('monthly fitness payload: push-ups and sit-ups required, grip optional with one decimal', () => {
  const v = (records, cafeUploaded = true) => Rules.validateSubmissionPayload('monthly_fitness', { records, cafeUploaded });
  assert.deepEqual(v({ push_up_count: '40', sit_up_count: 50, grip_strength: '' }).payload, { records: { push_up_count: 40, sit_up_count: 50, grip_strength: null }, cafeUploaded: true });
  assert.equal(v({ push_up_count: 40, sit_up_count: 50, grip_strength: '45.26' }).payload.records.grip_strength, 45.3);
  assert.equal(v({ push_up_count: 40, sit_up_count: '' }).error, 'count_required');
  assert.equal(v({ push_up_count: 40.5, sit_up_count: 50 }).error, 'count_required');
  assert.equal(v({ push_up_count: 40, sit_up_count: 50, grip_strength: 120 }).error, 'count_required');
  assert.equal(v({ push_up_count: 40, sit_up_count: 50 }, false).error, 'cafe_upload_required');
});

test('monthly fitness converted scores match the teacher fitness table', () => {
  const fs = require('node:fs');
  const source = fs.readFileSync('teacher-fitness.js', 'utf8');
  const table = new Function(`${/const FITNESS_SCORE_RULES = \{[\s\S]*?\n\};/.exec(source)[0]}; return FITNESS_SCORE_RULES;`)();
  const { convertScores } = require('../lib/online-managed-monthly-fitness.cjs');
  const columns = { sitUp: 'sit_up_count', pushUp: 'push_up_count', grip: 'grip_strength' };
  for (const gender of ['male', 'female']) {
    for (const [scoreKey, rules] of Object.entries(table[gender])) {
      for (const rule of rules) {
        for (const value of [rule.min, rule.min + 0.5]) {
          const expected = rules.find((r) => value >= r.min).score;
          assert.equal(convertScores({ [columns[scoreKey]]: value }, gender === 'female' ? '여' : '남').converted[scoreKey], expected, `${gender} ${scoreKey} ${value}`);
        }
      }
    }
  }
  assert.deepEqual(convertScores({ push_up_count: 50, sit_up_count: 46, grip_strength: null }, '남'), { converted: { sitUp: 7, pushUp: 8, grip: 0 }, totalScore: 15 });
});

function monthlyFixture() {
  const data = seed();
  const config = Rules.normalizeConfig({ startDate: '2026-12-28', weekCount: 5, autoPenaltyEnabled: true });
  data.online_managed_config = [{ id: 'default', data: config }];
  data.online_managed_tasks = Rules.buildTaskPlan(config).map((task, index) => ({ id: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`, is_active: true, exam_id: null, ...task }));
  data.students.forEach((s) => { s.gender = '남'; });
  data.students.push(
    { id: '19101', name: '오프남1', cohort: 19, gender: '남', student_category: 'offline', is_active: true, account_type: 'student' },
    { id: '19102', name: '오프남2', cohort: 19, gender: '남', student_category: 'offline', is_active: true, account_type: 'student' },
    { id: '19103', name: '오프여', cohort: 19, gender: '여', student_category: 'offline', is_active: true, account_type: 'student' },
    { id: '18101', name: '다른기수', cohort: 18, gender: '남', student_category: 'offline', is_active: true, account_type: 'student' });
  data.fitness_scores = [
    { id: 'fitness-2027-01-19101', assessment_month: '2027-01', student_id: '19101', gender: '남', push_up_count: 60, sit_up_count: 40, grip_strength: 50, memo: null },
    { id: 'fitness-2027-01-19102', assessment_month: '2027-01', student_id: '19102', gender: '남', push_up_count: 30, sit_up_count: 60, grip_strength: null, memo: null },
    { id: 'fitness-2027-01-19103', assessment_month: '2027-01', student_id: '19103', gender: '여', push_up_count: 99, sit_up_count: 99, grip_strength: 99, memo: null },
    { id: 'fitness-2027-01-18101', assessment_month: '2027-01', student_id: '18101', gender: '남', push_up_count: 99, sit_up_count: 99, grip_strength: 99, memo: null },
    { id: 'fitness-2027-01-1902', assessment_month: '2027-01', student_id: '1902', gender: '남', push_up_count: 10, sit_up_count: 10, grip_strength: 10, memo: '학원 측정' },
  ];
  data.online_managed_daily_tasks = []; data.online_managed_daily_submissions = []; data.online_managed_exemptions = [];
  const memory = createMemoryStore(data);
  const state = { now: new Date('2027-01-30T01:00:00Z') };
  const service = createRawService({ requestStore: memory.store, now: () => state.now, access: { globalEnabled: () => true }, pushSender: null });
  const task = memory.tables.online_managed_tasks.find((t) => t.kind === 'monthly_fitness');
  return { ...memory, state, service, call: makeCaller(service), task };
}

test('monthly fitness submission goes straight into fitness records and shows per-event ranks among the same cohort and gender', async () => {
  const f = monthlyFixture();
  const submit = (records, id = '1901') => f.call({ action: 'submit', studentId: id, deviceToken: `device-${id}`, taskId: f.task.id, payload: { records, cafeUploaded: true } });
  const res = await submit({ push_up_count: 50, sit_up_count: 46, grip_strength: '' });
  assert.equal(res.code, 200, JSON.stringify(res.body));
  assert.equal(res.body.submission.payload.recorded, 'saved');
  const row = f.tables.fitness_scores.find((r) => r.student_id === '1901');
  assert.equal(row.id, 'fitness-2027-01-1901');
  assert.equal(row.assessment_month, '2027-01');
  assert.equal(row.cohort, '19');
  assert.deepEqual([row.push_up_count, row.sit_up_count, row.grip_strength, row.total_score], [50, 46, null, 15]);
  assert.deepEqual(row.converted_scores, { sitUp: 7, pushUp: 8, grip: 0 });
  const overview = (await f.call({ action: 'overview', studentId: '1901', deviceToken: 'device-1901' })).body;
  const ranks = overview.monthlyFitness[f.task.id].ranks;
  // 19기 남: 19101(60,40,50) · 19102(30,60,-) · 1901(50,46,-). 여학생·18기·학원 측정 1902(19기 남, 10)는 1902만 포함.
  assert.deepEqual(ranks.push_up_count, { value: 50, rank: 2, total: 4 });
  assert.deepEqual(ranks.sit_up_count, { value: 46, rank: 2, total: 4 });
  assert.deepEqual(ranks.grip_strength, { value: null, rank: 0, total: 2 });
  // 마감 전 고쳐 내면 같은 기록을 고친다.
  await submit({ push_up_count: 61, sit_up_count: 46, grip_strength: 52.5 });
  assert.equal(f.tables.fitness_scores.filter((r) => r.student_id === '1901').length, 1);
  assert.equal(f.tables.fitness_scores.find((r) => r.student_id === '1901').grip_strength, 52.5);
  const again = (await f.call({ action: 'overview', studentId: '1901', deviceToken: 'device-1901' })).body.monthlyFitness[f.task.id].ranks;
  assert.deepEqual([again.push_up_count.rank, again.grip_strength.rank], [1, 1]);
  // 학원에서 잰 같은 달 기록은 덮어쓰지 않는다.
  const kept = await submit({ push_up_count: 70, sit_up_count: 70 }, '1902');
  assert.equal(kept.body.submission.payload.recorded, 'kept_offline');
  assert.equal(f.tables.fitness_scores.find((r) => r.student_id === '1902').push_up_count, 10);
});

test('returning a monthly fitness submission removes it from the ranks; missing it is a 1-point auto penalty', async () => {
  const f = monthlyFixture();
  await f.call({ action: 'submit', studentId: '1901', deviceToken: 'device-1901', taskId: f.task.id, payload: { records: { push_up_count: 50, sit_up_count: 46 }, cafeUploaded: true } });
  const submission = f.tables.online_managed_submissions.find((r) => r.task_id === f.task.id);
  await f.service.adminReview(adminActor, { submissionIds: [submission.id], decision: 'returned', note: '영상과 개수가 달라요' });
  assert.equal(f.tables.fitness_scores.some((r) => r.student_id === '1901'), false);
  assert.equal(f.tables.fitness_scores.find((r) => r.student_id === '1902').push_up_count, 10, '학원 측정 기록은 그대로');
  f.state.now = new Date('2027-01-31T04:00:00Z');
  await f.service.judgeAll();
  const missing = f.tables.penalties.filter((p) => p.online_task_id === f.task.id);
  assert.deepEqual(missing.map((p) => [p.student_id, p.points, p.rule_key]), [['1902', 1, 'missing']]);
  assert.match(missing[0].reason, /1월 월간 체력평가 미제출/);
});

test('monthly fitness migration only widens the task kind check', async (t) => {
  const fs = require('node:fs');
  const { PGlite } = require(process.env.PGLITE_MODULE || 'C:/Users/Public/Documents/ESTsoft/CreatorTemp/ox-db-tools/node_modules/@electric-sql/pglite');
  const db = new PGlite();
  t.after(() => db.close());
  // 운영과 같은 이름의 기존 제약(online_managed_tasks_kind_check)을 가진 표에서 시작한다.
  await db.exec("create table online_managed_tasks(id uuid primary key default gen_random_uuid(), week_number int not null, kind text not null check (kind in ('weekly_exam','wrong_note','weekly_fitness')), title text not null, opens_at timestamptz not null, due_at timestamptz not null)");
  assert.equal((await db.query("select conname from pg_constraint where conrelid='online_managed_tasks'::regclass and contype='c'")).rows[0].conname, 'online_managed_tasks_kind_check');
  await db.exec("insert into online_managed_tasks(week_number,kind,title,opens_at,due_at) values (1,'weekly_fitness','w','2027-01-01','2027-01-02')");
  await assert.rejects(db.exec("insert into online_managed_tasks(week_number,kind,title,opens_at,due_at) values (5,'monthly_fitness','m','2027-01-25','2027-01-31')"));
  await db.exec(fs.readFileSync('supabase/migrations/20261210120000_online_managed_monthly_fitness.sql', 'utf8'));
  await db.exec("insert into online_managed_tasks(week_number,kind,title,opens_at,due_at) values (5,'monthly_fitness','m','2027-01-25','2027-01-31')");
  await assert.rejects(db.exec("insert into online_managed_tasks(week_number,kind,title,opens_at,due_at) values (6,'spam','x','2027-01-25','2027-01-31')"));
  assert.equal((await db.query('select count(*)::int n from online_managed_tasks')).rows[0].n, 2);
});

test('weekly fitness targets follow the student gender and weekly time limit everywhere', async () => {
  const sql = require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/seeds/online-managed-fitness-targets.sql'), 'utf8');
  const fitnessTargets = JSON.parse(/select '(\{[\s\S]*?\})'::jsonb/.exec(sql)[1]);
  const planned = Rules.buildTaskPlan({ fitnessTargets }).filter((task) => task.kind === 'weekly_fitness');
  assert.deepEqual(planned.map((task) => task.targets), Object.values(fitnessTargets));
  const last = planned[9].targets;
  assert.deepEqual(Rules.DEFAULT_CONFIG.fitnessItems.map((item) => Rules.fitnessTimeLabel(item, last)), ['1분 40초', '2분', '3분']);
  assert.equal(Rules.fitnessTimeLabel(Rules.DEFAULT_CONFIG.fitnessItems[1], {}), '2분');

  // 남자 목표에는 모자라지만 여자 목표는 채운 같은 기록: 남학생만 다음 주 일일 체력 대상이다.
  const run = async (gender) => {
    const f = stage2Fixture();
    f.student.gender = gender;
    f.tables.online_managed_tasks.find((task) => task.id === f.source.id).targets = { pushup: 50, pushup_female: 18, situp: 65, situp_female: 55, squat: 50 };
    f.tables.online_managed_submissions.find((row) => row.task_id === f.source.id && row.student_id === f.student.id).payload.counts = { pushup: 20, situp: 56, squat: 50 };
    const overview = await f.service.studentOverview(f.student);
    return { targets: overview.tasks.find((task) => task.id === f.source.id).targets, daily: f.tables.online_managed_daily_tasks };
  };
  const female = await run('여');
  assert.deepEqual(female.targets, { pushup: 18, situp: 55, squat: 50 });
  assert.equal(female.daily.length, 0);
  const male = await run('남');
  assert.deepEqual(male.targets, { pushup: 50, situp: 65, squat: 50 });
  assert.equal(male.daily.length, 7);
  assert.deepEqual(male.daily[0].targets, male.targets);
});
