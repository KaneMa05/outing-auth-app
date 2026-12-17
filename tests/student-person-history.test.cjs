'use strict';
// PGLITE_MODULE: @electric-sql/pglite 폴더 경로.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
Object.assign(process.env, { TEACHER_SESSION_SECRET: 'test-secret', SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'key' });
const { COOKIE_NAME, createSessionToken, getConfig } = require('../api/teacher-auth-utils');
const handler = require('../api/students');

test('휴대폰·이름이 같거나 관리자가 확인한 학생만 묶는다', async () => {
  const { PGlite } = require(process.env.PGLITE_MODULE || 'C:/Users/Public/Documents/ESTsoft/CreatorTemp/ox-db-tools/node_modules/@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table students(id text primary key,name text,cohort smallint,student_category text default 'offline',class_name text default '오프라인반',account_type text default 'student',is_active boolean default true,phone text,created_at timestamptz default now());
      create table lecture_applications(id uuid default gen_random_uuid(),approved_student_id text,status text,phone_normalized text,created_at timestamptz default now());
      create table penalties(id uuid default gen_random_uuid(),student_id text,points int,reason text,manager_name text,created_at timestamptz default now(),deleted_at timestamptz);
      create table exam_sections(id uuid primary key,exam_id uuid); create table exam_submissions(student_id text,exam_section_id uuid,status text);
      grant all on all tables in schema public to service_role;`);
    const migration = fs.readFileSync('supabase/migrations/20261217090000_student_person_history.sql', 'utf8');
    await db.exec(migration); await db.exec(migration);
    await db.exec(`insert into students(id,name,cohort,phone,account_type) values
      ('17001','김바다',17,null,'student'),('18001','김바다',18,null,'student'),('19001','김바다',19,'010-1111-2222','student'),('20001','김 바다',20,null,'student'),
      ('20002','김형제',20,'01011112222','student'),('18009','박무전',18,null,'student'),('19009','박무전',19,null,'student'),('7','김바다',null,'01011112222','teacher');
      insert into lecture_applications(approved_student_id,status,phone_normalized) values('20001','approved','01011112222'),('17001','rejected','01011112222');
      insert into penalties(student_id,points,reason,deleted_at) values('17001',3,'지각',null),('19001',2,'결석',null),('19001',9,'삭제됨',now()),('20002',5,'남의 기록',null);
      set role service_role;`);
    const call = async (sql, args) => (await db.query(`select ${sql} as v`, args)).rows[0].v;
    const history = id => call('student_person_history($1)', [id]);
    const ids = list => list.map(s => s.id).sort();

    let h = await history('20001');
    assert.deepEqual(ids(h.students), ['19001', '20001'], '가족 번호(다른 이름)와 교사 계정은 묶지 않는다');
    assert.deepEqual(ids(h.candidates), ['17001', '18001']);
    assert.deepEqual(h.penalties.map(p => p.reason), ['결석'], '삭제된 벌점은 빠진다');
    assert.deepEqual(ids((await history('18009')).students), ['18009'], '번호가 없으면 이름만으로 묶지 않는다');

    assert.equal((await call("link_student_person('17001','18001','boss')")).ok, true);
    assert.equal((await call("link_student_person('18001','20001','boss')")).ok, true);
    for (const id of ['17001', '18001', '19001', '20001']) assert.deepEqual(ids((await history(id)).students), ['17001', '18001', '19001', '20001']);
    assert.deepEqual((await history('19001')).penalties.map(p => p.reason).sort(), ['결석', '지각']);
    await db.query("delete from student_person_links where student_id='18001'");
    assert.deepEqual(ids((await history('20001')).students), ['17001', '19001', '20001']);

    assert.equal((await call("link_student_person('17001','17001','boss')")).ok, false);
    assert.equal((await call("link_student_person('17001','7','boss')")).ok, false);
    assert.equal((await history('none')).ok, false);
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`reset role; set role ${role}`);
      await assert.rejects(db.query('select * from student_person_links'), /permission denied/);
      await assert.rejects(history('17001'), /permission denied/);
    }
  } finally { await db.close(); }
});

async function request(method, session, { body, query, respond = () => ({ ok: true }) } = {}) {
  const calls = [];
  global.fetch = async (url, options) => { calls.push({ url, method: options.method, body: options.body && JSON.parse(options.body) }); return { ok: true, status: 200, json: async () => respond(new URL(url)) }; };
  const req = { method, query, headers: session ? { cookie: `${COOKIE_NAME}=${createSessionToken(getConfig().secret, session)}` } : {}, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body || {})); } };
  const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(p) { this.payload = p; } };
  await handler(req, res);
  return { code: res.code, calls, payload: res.payload };
}
const admin = { username: 'boss', role: 'admin', permissions: ['students.read'] };

test('이력 조회와 저장은 관리자만 할 수 있고 잘못된 번호는 저장하지 않는다', async () => {
  const query = { history: '18001' }, set = phones => ({ body: { action: 'set_phones', phones } });
  assert.equal((await request('GET', null, { query })).code, 401);
  const staff = await request('GET', { ...admin, role: 'assistant' }, { query });
  assert.equal(staff.code, 403); assert.equal(staff.calls.length, 0);
  assert.match((await request('GET', admin, { query })).calls[0].url, /rpc\/student_person_history$/);
  assert.equal((await request('POST', { ...admin, role: 'assistant' }, set([{ id: '18001', phone: '01011112222' }]))).code, 403);
  const bad = await request('POST', admin, set([{ id: '18001', phone: '01011112222' }, { id: '18002', phone: '123' }]));
  assert.equal(bad.code, 400); assert.equal(bad.calls.length, 0);
  assert.deepEqual((await request('POST', admin, set([{ id: '18001', phone: '010-1111-2222' }]))).calls[0].body, { phone: '01011112222' });
  assert.equal((await request('POST', admin, { body: { action: 'unknown' } })).code, 400);
});

test('이력 검색은 관리자에게만 열리고 기수·활성 상태와 무관하게 찾는다', async () => {
  const query = { history_search: '19001' };
  const archived = { id: '19001', name: '김바다', cohort: 19, is_active: false, roster_removed_at: '2026-12-17T01:00:00Z' };
  assert.equal((await request('GET', null, { query })).code, 401);
  const staff = await request('GET', { ...admin, role: 'assistant' }, { query });
  assert.equal(staff.code, 403);
  assert.equal(staff.calls.length, 0);
  const byId = await request('GET', admin, { query, respond: () => [archived] });
  const idParams = new URL(byId.calls[0].url).searchParams;
  assert.equal(idParams.get('id'), 'eq.19001');
  assert.equal(idParams.has('is_active') || idParams.has('cohort'), false);
  assert.deepEqual(byId.payload, { ok: true, students: [archived], hasMore: false });

  const byName = await request('GET', admin, { query: { history_search: '김(바다).+' }, respond: () => Array(31).fill(archived) });
  const nameParams = new URL(byName.calls[0].url).searchParams;
  assert.equal(nameParams.get('name'), 'imatch.김\\(바다\\)\\.\\+');
  assert.equal(nameParams.get('account_type'), 'eq.student');
  assert.equal(nameParams.get('select').includes('phone'), false);
  assert.equal(byName.payload.students.length, 30);
  assert.equal(byName.payload.hasMore, true);
});

test('기존 이력 조회에 명단 삭제 상태와 직렬을 보강한다', async () => {
  const student = { id: '19001', name: '김바다' };
  const history = await request('GET', admin, { query: { history: student.id }, respond: (url) => {
    if (url.pathname.endsWith('/rpc/student_person_history')) return { ok: true, students: [student], penalties: [] };
    assert.equal(url.searchParams.get('id'), 'in.("19001")');
    return [{ id: student.id, track: '공채', roster_removed_at: '2026-12-17T01:00:00Z' }];
  } });
  assert.equal(history.payload.students[0].track, '공채');
  assert.ok(history.payload.students[0].roster_removed_at);
});

test('한 등록번호로 본 주간평가와 파이널을 시험 기수별로 표시한다', () => {
  const source = fs.readFileSync('teacher-students.js', 'utf8');
  const functions = ['renderStudentPersonGrades', 'getTeacherPreviewFinalSummary'].map(name =>
    source.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0]
  ).join('\n');
  const weekly = [], finals = [];
  const records = [
    { studentId: '19001', cohort: '18', score: 75 },
    { studentId: '19001', cohort: '20', score: 90 },
    { studentId: '19001', cohort: '', score: 85 },
    { studentId: 'other', cohort: '21', score: 100 },
  ];
  const context = vm.createContext({
    state: { exams: [{ id: 'e18', cohort: '18', weekNumber: 1 }, { id: 'e19', cohort: '19', weekNumber: 1 },
      { id: 'e18_next', cohort: '18', weekNumber: 2 }, { id: 'e21', cohort: '21', weekNumber: 1 }] },
    findStudent: () => undefined,
    getStudentCohort: student => String(student?.cohort || ''), getStudentCategory: student => student.studentCategory,
    getTeacherPreviewFinalRoundOptions: () => [1], getFinalMockScoreRecords: () => records,
    hasTeacherPreviewFinalScore: record => Number.isFinite(record.score), isTeacherWeeklyGradeSummaryDataLoaded: () => true,
    el: (_, __, children) => children, renderGradeManagementStudentWeeklyHistory: (student, exams) => weekly.push([String(student.cohort), exams.map(exam => exam.id).join(',')]),
    getGradeCohortStudents: student => [student], getFinalMockGradeParticipants: (_, students) => students,
    getFinalMockGradeStudentSummary: (student, scores) => ({ student, score: scores.find(score => score.studentId === student.id)?.score }),
    applyGradeRanksByTrack: values => values, applyTeacherPreviewFinalSubjectRanks: () => {},
    getTeacherStudentRegisteredTrack: () => '공채', isSameGradeRankingGroup: () => true,
    row: { id: '19001', name: '김바다', cohort: 19, student_category: 'offline', track: '공채' },
    submitted: [{ student_id: '19001', exam_id: 'e18' }, { student_id: '19001', exam_id: 'e19' }, { student_id: 'other', exam_id: 'e21' }],
  });
  vm.runInContext(`${functions}
    const renderGradeManagementStudentFinalHistory = (student, scope) => {
      for (const round of scope.rounds) finals.push([scope.cohort, getTeacherPreviewFinalSummary(student, round, scope).score]);
    };
    renderStudentPersonGrades(row, submitted);`, Object.assign(context, { finals }));
  assert.deepEqual(weekly, [['19', 'e19'], ['18', 'e18,e18_next']]);
  assert.deepEqual(finals.map(entry => [...entry]), [['20', 90], ['19', 85], ['18', 75]]);
});

test('등록 명단의 휴대폰 번호는 이름과 나눠 읽는다', () => {
  const source = fs.readFileSync('teacher-students.js', 'utf8').match(/function parseStudentRoster\([\s\S]*?\r?\n}/)[0];
  const parse = value => JSON.parse(JSON.stringify(vm.runInNewContext(`${source};parseStudentRoster(v,'20')`, { v: value, buildStudentId: (c, n) => c + String(n).padStart(3, '0') })));
  assert.deepEqual(parse('1 홍길동 010-1234-5678\n2,김민지,01023456789\n3\t박서준\t010 1234 5678\n4 남궁 민'), [
    { id: '20001', name: '홍길동', phone: '01012345678' }, { id: '20002', name: '김민지', phone: '01023456789' },
    { id: '20003', name: '박서준', phone: '01012345678' }, { id: '20004', name: '남궁 민' }]);
});

test('학생이 가입할 때 적은 번호는 등록에 성공한 뒤에만 저장한다', async () => {
  const { createHandler } = require('../api/student-devices');
  const register = async (phone, result, fails) => {
    const saved = [], registered = [], error = console.error; console.error = () => {};
    const handle = createHandler({ photoRegistration: { prepare: async () => null, complete: async () => {} }, register: async p => { registered.push(p); return result; },
      savePhone: async (...args) => { saved.push(args); if (fails) throw new Error('down'); } });
    const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(p) { this.payload = p; } };
    try { await handle({ method: 'POST', headers: {}, body: { action: 'register', studentId: '20001', passwordHash: 'h', deviceToken: 't', phone } }, res); } finally { console.error = error; }
    return { code: res.code, error: res.payload.error, saved, registered: registered.length };
  };
  const ok = { status: 'registered' };
  assert.deepEqual((await register('010-1234-5678', ok)).saved, [['20001', '01012345678']]);
  assert.deepEqual(await register('123', ok), { code: 400, error: 'invalid_phone', saved: [], registered: 0 });
  assert.deepEqual((await register('01012345678', { error: 'password_mismatch' })).saved, []);
  const old = await register(undefined, ok); assert.equal(old.code, 200); assert.deepEqual(old.saved, []);
  assert.equal((await register('01012345678', ok, true)).code, 200, '번호 저장 실패가 가입을 막지 않는다');
});
