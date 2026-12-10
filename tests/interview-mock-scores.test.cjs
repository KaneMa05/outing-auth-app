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
    const adminMigration = path.join(__dirname, '../supabase/migrations/20261210051906_interview_admin_mock_scores.sql');
    await db.exec(fs.readFileSync(adminMigration,'utf8'));
    const rosterLinkMigration = path.join(__dirname, '../supabase/migrations/20261210090002_interview_student_mock_roster_link.sql');
    await db.exec(fs.readFileSync(rosterLinkMigration,'utf8'));
    await db.exec(`insert into ip_in_person_mock_roster values
      (11,'가상 수강생 A','1','공채',3.25,20,2), (22,'가상 수강생 B','1','공채',4.50,2,1);
      insert into ip_in_person_mock_reviews values
      (11,1,'1/1','10:00~10:15','면접관 가',3.25,'scored','관리자용','원문','비고',false),
      (11,2,'1/1','10:00~10:15','면접관 나',null,'absent','','','불참',false),
      (22,1,'1/1','10:00~10:15','면접관 가',4.5,'scored','다른 수강생','다른 원문','',false);
      update ip_mock_interview_results set roster_id=11 where student_id='student-a';
      update ip_mock_interview_results set roster_id=22 where student_id='student-b';`);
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
        assert.equal(searchParams.get('select'), 'average,rank,ranked_count,roster:ip_in_person_mock_roster(reviews:ip_in_person_mock_reviews(interviewer,score,status))');
        const { rows } = await db.query(`select s.average::float8,s.rank,s.ranked_count,
          case when p.id is not null then jsonb_build_object('reviews', (
            select jsonb_agg(to_jsonb(r)) from public.ip_in_person_mock_reviews r where r.roster_id=p.id
          )) end as roster from public.ip_mock_interview_results s left join public.ip_in_person_mock_roster p on s.roster_id=p.id
          where s.student_id=$1 limit 1`, [searchParams.get('student_id').slice(3)]);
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

    const a = await call('sid-a', { ...opts, studentId: 'student-b', targetStudentId: 'student-b', rosterId:22, actor: { id: 'student-b' } });
    assert.deepEqual(a.payload.mockInterviewResult, { average: 3.25, rank: 20, rankedCount: 98, teacherScores: [
      {interviewer:'면접관 가',score:3.25,status:'scored'}, {interviewer:'면접관 나',score:null,status:'absent'},
    ] });
    const b = await call('sid-b', { ...opts, targetStudentId: 'student-a' });
    assert.equal(b.payload.mockInterviewResult.rank, 2);
    assert.deepEqual(b.payload.mockInterviewResult.teacherScores,[{interviewer:'면접관 가',score:4.5,status:'scored'}]);
    assert.equal((await call('sid-c', opts)).payload.mockInterviewResult.rank, null);
    assert.equal((await call('sid-c', opts)).payload.mockInterviewResult.teacherScores,undefined);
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
