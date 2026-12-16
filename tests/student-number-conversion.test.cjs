'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
Object.assign(process.env, { TEACHER_SESSION_SECRET: 'test-secret', SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'key' });
const { COOKIE_NAME, createSessionToken, getConfig } = require('../api/teacher-auth-utils');
const handler = require('../api/students');
const extract = (file, name) => fs.readFileSync(file, 'utf8').match(new RegExp(`function ${name}\\([\\s\\S]*?\\r?\\n}`))[0];
async function patch(body, session, reply) {
  const calls = []; global.fetch = async (url, options) => { calls.push({ url, body: JSON.parse(options.body) }); return { ok: reply.status < 400, status: reply.status, json: async () => reply.body }; };
  const req = { method: 'PATCH', headers: session ? { cookie: `${COOKIE_NAME}=${createSessionToken(getConfig().secret, session)}` } : {}, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } };
  const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(p) { this.payload = p; } }; const error = console.error; console.error = () => {};
  try { await handler(req, res); } finally { console.error = error; } return { code: res.code, payload: res.payload, calls };
}
const admin = { username: 'boss', role: 'admin', permissions: ['students.read'] }, body = { id: '900081', newId: '19204', cohort: '19' };

test('관리자만 전환할 수 있고, DB 함수 하나로 처리한다', async () => {
  assert.equal((await patch(body, null, { status: 200 })).code, 401);
  const staff = await patch(body, { ...admin, role: 'assistant' }, { status: 200 }); assert.equal(staff.code, 403); assert.equal(staff.calls.length, 0);
  const bad = await patch({ ...body, cohort: 'x' }, admin, { status: 200 }); assert.equal(bad.code, 400); assert.equal(bad.calls.length, 0);
  const done = await patch(body, admin, { status: 200, body: { ok: true, newId: '19204' } }); assert.equal(done.code, 200); assert.equal(done.calls.length, 1);
  assert.match(done.calls[0].url, /rpc\/convert_student_to_online_managed$/); assert.deepEqual(done.calls[0].body, { p_old_id: '900081', p_new_id: '19204', p_cohort: 19, p_actor: 'boss' });
});
test('거부 사유는 알려주고, 알 수 없는 DB 오류 내용은 내보내지 않는다', async () => {
  const running = await patch(body, admin, { status: 400, body: { message: 'study_session_running' } }); assert.deepEqual([running.code, running.payload.error], [409, 'study_session_running']);
  const unknown = await patch(body, admin, { status: 500, body: { message: 'records_left_behind secret' } }); assert.equal(unknown.code, 502); assert.equal(unknown.payload.error, 'supabase_500');
});
test('학생 앱은 로그인과 기기 설정을 새 번호로 옮긴다', () => {
  const store = { 'dday:900081': 'mine', 'used:900081': 'true', 'other:9000812': 'keep', 'x:1900081': 'keep' }; let reloaded = 0;
  const localStorage = Object.defineProperties(store, Object.fromEntries(Object.entries({ getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } }).map(([k, value]) => [k, { value }])));
  const state = { settings: { studentAuthId: '900081', lastStudentId: '900081', studentProfiles: { 900081: { deviceToken: 'same' } } } };
  vm.runInNewContext(extract('shared.js', 'adoptNewStudentNumber') + ';adoptNewStudentNumber("900081","19204")', { state, localStorage, console, saveStateToLocalStorage() {}, location: { reload: () => reloaded++ } });
  assert.deepEqual(JSON.parse(JSON.stringify(state.settings)), { studentAuthId: '19204', lastStudentId: '19204', studentProfiles: { 19204: { deviceToken: 'same' } } });
  assert.deepEqual({ ...store }, { 'dday:19204': 'mine', 'used:19204': 'true', 'other:9000812': 'keep', 'x:1900081': 'keep' }); assert.equal(reloaded, 1);
});
test('전환 버튼은 수강생과 아직 기수 번호가 아닌 온라인 관리반에만 보인다', () => {
  const can = student => vm.runInNewContext(extract('teacher-students.js', 'canConvertToOnlineManaged') + extract('teacher-students.js', 'isRegistrationNumberForCohort') + ';canConvertToOnlineManaged(s)',
    { s: student, getStudentCategory: s => s.c, getStudentCohort: s => s.h || '', isTeacherAppAccount: s => s.id === '7', isValidCohort: v => /^\d{1,2}$/.test(v) });
  assert.equal(can({ id: '900081', c: 'lecture' }), true); assert.equal(can({ id: '900081', c: 'online_managed', h: '19' }), true);
  for (const s of [{ id: '19204', c: 'online_managed', h: '19' }, { id: '19001', c: 'offline', h: '19' }, { id: '7', c: 'lecture' }, { id: '20001', c: 'lecture', className: '스터디카페 운영계정' }]) assert.equal(can(s), false);
});
