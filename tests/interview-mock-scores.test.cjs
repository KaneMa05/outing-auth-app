const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { createHandler } = require('../api/interview-prep');
const { PGlite } = require(process.env.PGLITE_MODULE || 'C:/Users/Public/Documents/ESTsoft/CreatorTemp/ox-db-tools/node_modules/@electric-sql/pglite');

test('My tab reads only the signed-in member’s result and leaves existing bootstrap callers alone', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.ip_members(student_id text primary key);
      insert into public.ip_members values ('student-a'),('student-b'),('student-c');
      alter default privileges grant all on tables to anon, authenticated, service_role;
    `);
    const migration = path.join(__dirname, '../supabase/migrations/20261210050159_interview_mock_interview_results.sql');
    await db.exec(fs.readFileSync(migration, 'utf8'));
    await db.exec(`insert into ip_mock_interview_results values
      ('student-a',3.25,20,98,'12월 10일 오전 반영'),
      ('student-b',4.50,2,98,'12월 10일 오전 반영'),
      ('student-c',null,null,98,'12월 10일 오전 반영');`);
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query('select * from public.ip_mock_interview_results'), /permission denied/);
      await db.exec('reset role');
    }
    await assert.rejects(db.exec("update ip_mock_interview_results set rank=null where student_id='student-a'"), /check constraint/);
    await db.exec('set role service_role');
    await assert.rejects(db.exec("update ip_mock_interview_results set rank=1 where student_id='student-a'"), /permission denied/);

    const sessions = { 'sid-a': { id: 'student-a' }, 'sid-b': { id: 'student-b' }, 'sid-c': { id: 'student-c' },
      'sid-none': { id: 'no-result' }, 'sid-aptitude': { id: 'no-interview-access' }, 'sid-ended': { id: 'ended' } };
    let reads = 0;
    let unavailable = false;
    const handler = createHandler({
      authenticateWeb: async req => sessions[req.headers.cookie] || null,
      previewAllowed: () => false,
      invoke: async (action, actor) => {
        if (actor.id === 'ended') throw Error('enrollment_ended');
        const access_product = actor.id === 'no-interview-access' ? 'aptitude_only' : 'interview_package';
        return { ok: true, member: { enabled: true, access_product }, topics: [] };
      },
      read: async (method, target) => {
        ++reads;
        if (unavailable) throw Error('score store unreachable');
        assert.equal(method, 'GET');
        const { pathname, searchParams } = new URL(target, 'https://db.invalid/');
        assert.equal(pathname, '/ip_mock_interview_results');
        assert.equal(searchParams.get('limit'), '1');
        assert.equal(searchParams.get('select'), 'average,rank,ranked_count');
        const { rows } = await db.query(`select average::float8,rank,ranked_count
          from public.ip_mock_interview_results where student_id=$1 limit 1`, [searchParams.get('student_id').slice(3)]);
        return rows;
      },
    });
    async function call(cookie, body = {}) {
      let status, payload, cacheControl;
      await handler({ method: 'POST', headers: { host: 'example.test', cookie }, body: { action: 'bootstrap', ...body } }, {
        status(code) { status = code; return this; },
        json(data) { payload = data; },
        setHeader(name, value) { if (name === 'Cache-Control') cacheControl = value; },
      });
      assert.equal(cacheControl, 'no-store');
      return { status, payload };
    }
    const opts = { includeMockInterviewResult: true };
    assert.equal((await call(null, { ...opts, studentId: 'student-a' })).status, 403);
    assert.equal((await call('sid-a', { action: 'home', ...opts })).status, 400);
    assert.equal((await call('sid-a', { includeMockInterviewResult: 'true' })).status, 400);
    for (const [sid, body] of [['sid-a', {}], ['sid-aptitude', opts], ['sid-ended', opts]]) {
      assert.equal((await call(sid, body)).payload.mockInterviewResult, undefined);
    }
    assert.equal(reads, 0);

    const a = await call('sid-a', { ...opts, studentId: 'student-b', targetStudentId: 'student-b', actor: { id: 'student-b' } });
    assert.deepEqual(a.payload.mockInterviewResult, { average: 3.25, rank: 20, rankedCount: 98 });
    const b = await call('sid-b', { ...opts, targetStudentId: 'student-a' });
    assert.equal(b.payload.mockInterviewResult.rank, 2);
    assert.equal((await call('sid-c', opts)).payload.mockInterviewResult.rank, null);
    assert.equal((await call('sid-none', opts)).payload.mockInterviewResult, undefined);
    unavailable = true;
    const fallback = await call('sid-a', opts);
    assert.equal(fallback.status, 200);
    assert.equal(fallback.payload.mockInterviewResult, undefined);
    assert.deepEqual(fallback.payload.topics, []);
  } finally {
    await db.close();
  }
});
