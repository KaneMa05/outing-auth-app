const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { createHandler } = require('../api/interview-prep');
const auth = require('../api/teacher-auth-utils');
const { PGlite } = require(process.env.PGLITE_MODULE || 'C:/Users/Public/Documents/ESTsoft/CreatorTemp/ox-db-tools/node_modules/@electric-sql/pglite');

test('in-person scores and feedback use administrator read permission and narrow responses', async () => {
  process.env.TEACHER_SESSION_SECRET = 'in-person-score-admin-test-only';
  let reads = 0;
  const handler = createHandler({
    authenticateWeb: async () => ({ id: 'student' }),
    invoke: async () => ({ ok: true, member: { enabled: true, access_product: 'interview_only' } }),
    read: async (method, route) => {
      reads++;
      assert.equal(method, 'GET');
      if (route.startsWith('ip_mock_interview_results?')) {
        assert.match(route, /student_id=eq.student/);
        return [{ average: 4.2, rank: 3, ranked_count: 98 }];
      }
      if (route.startsWith('ip_in_person_mock_roster?')) {
        assert.doesNotMatch(route, /feedback|notes/);
        assert.match(route, /status,needs_review\)/);
        return [{id: 3, name: '가상학생', reviews: [{interviewer: '면접관', score: 4.2}]}];
      }
      assert.match(route, /^ip_in_person_mock_reviews\?roster_id=eq\.3&/);
      return [{ feedback: '정리된 문구', feedback_original: '스캔 문구', needs_review: true }];
    },
  });
  async function request(body, role, permissions = []) {
    const cookie = role ? `${auth.COOKIE_NAME}=${auth.createSessionToken(process.env.TEACHER_SESSION_SECRET, {username:'reviewer',role,permissions})}` : '';
    let status, payload, cacheControl;
    await handler({method:'POST', headers:{host:'example.test',cookie}, body}, {
      status(code) { status = code; return this; }, json(value) { payload = value; },
      setHeader(name, value) { if(name==='Cache-Control') cacheControl=value; },
    });
    assert.equal(cacheControl,'no-store');
    return {status,payload};
  }
  const roster = {action:'admin_mock_score_roster'};
  const detail = {action:'admin_mock_score_detail',rosterId:3};
  for (const action of [roster,detail]) {
    assert.equal((await request(action)).status,401);
    assert.equal((await request(action,'teacher',['interview.read'])).status,403);
    assert.equal((await request(action,'admin')).status,403);
  }
  assert.equal((await request({...detail,rosterId:'3&other'},'admin',['interview.read'])).status,400);
  assert.equal(reads,0);
  assert.equal((await request(roster,'admin',['interview.read'])).payload.students.length,1);
  assert.deepEqual((await request(detail,'admin',['interview.read'])).payload.reviews[0], {
    feedback:'정리된 문구',feedback_original:'스캔 문구',needs_review:true,
  });
  assert.deepEqual((await request({action:'bootstrap',includeMockInterviewResult:true})).payload.mockInterviewResult,
    {average:4.2,rank:3,rankedCount:98});
});

test('in-person score tables deny direct browser access and enforce roster and score consistency', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      alter default privileges grant all on tables to anon, authenticated, service_role;`);
    const migration = path.join(__dirname, '../supabase/migrations/20261210051906_interview_admin_mock_scores.sql');
    await db.exec(fs.readFileSync(migration, 'utf8'));
    await db.exec(`insert into ip_in_person_mock_roster values (3,'가상학생','A','공채',4,1,1);
      insert into ip_in_person_mock_reviews values(3,1,'1/1','10:00~10:15','면접관',4,'scored','요약','원문','',false);`);
    await assert.rejects(db.exec('update ip_in_person_mock_reviews set score=null'), /check constraint/);
    await assert.rejects(db.exec('update ip_in_person_mock_reviews set roster_id=99'), /foreign key constraint/);
    for (const role of ['anon','authenticated']) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query('select * from ip_in_person_mock_roster'),/permission denied/);
      await assert.rejects(db.query('select * from ip_in_person_mock_reviews'),/permission denied/);
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    assert.equal((await db.query('select count(*) from ip_in_person_mock_reviews')).rows[0].count,1);
    await assert.rejects(db.exec("update ip_in_person_mock_reviews set feedback='변경'"),/permission denied/);
  } finally {
    await db.close();
  }
});
