// Disposable PostgreSQL only. Never connects to production.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require(process.env.PGLITE_MODULE || '../.tmp/reward-test/node_modules/@electric-sql/pglite');
const db = new PGlite();
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const call = async (fn, ...args) => (await q(`select public.study_cafe_external_${fn}(${args.map((_, i) => '$' + (i + 1))}) as v`, args))[0].v;
const session = async id => (await q('select * from study_cafe_sessions where student_id=$1', [id]))[0];
const back = (id, minutes) => q("update study_cafe_external_visits set started_at=started_at-make_interval(mins => $2::int) where student_id=$1 and confirmed_at is null", [id, minutes]);
const resume = id => q("update study_cafe_sessions set status='running',active_started_at=now() where student_id=$1", [id]);

(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table students(id text primary key);
    create table study_cafe_sessions(id uuid primary key default gen_random_uuid(), student_id text references students(id),
      subject_name text, status text, elapsed_seconds integer default 0, started_at timestamptz, active_started_at timestamptz,
      ended_at timestamptz, updated_at timestamptz default now());
    create table study_cafe_presence(student_id text primary key, status text, last_heartbeat_at timestamptz, updated_at timestamptz);
    create table study_cafe_room_members(student_id text primary key, seat_number int, updated_at timestamptz);
    create table student_reward_focus_intervals(session_id uuid, student_id text, started_at timestamptz,
      ended_at timestamptz check(ended_at > started_at), primary key(session_id, started_at));`);
  await db.exec(fs.readFileSync('supabase/migrations/20261214120000_study_cafe_external_visits.sql', 'utf8'));
  await db.exec(`grant usage on schema public to service_role; grant all on all tables in schema public to service_role;
    insert into students values('a'),('b'),('c');
    insert into study_cafe_sessions(student_id,subject_name,status,elapsed_seconds,started_at,active_started_at)
      select id,'헌법','running',100,now()-interval '10 minutes',now()-interval '10 minutes' from students where id<>'c';
    insert into study_cafe_presence values('a','studying',now(),now()); set role service_role;`);

  assert.equal((await call('start', 'c')).error, 'running_session_required');
  let r = await call('start', 'a');
  assert.equal(r.ok, true);
  assert.equal(r.visit.maxSeconds, 5400);
  assert.equal(r.remainingSeconds, 18000);
  const paused = await session('a');
  assert.equal(paused.status, 'paused');
  assert.ok(paused.elapsed_seconds >= 700 && paused.elapsed_seconds < 705);
  assert.ok((await q("select updated_at > now()+interval '80 minutes' as ok from study_cafe_presence"))[0].ok, 'seat kept while away');
  assert.equal((await call('start', 'a')).error, 'external_pending');

  // 요청한 시간이 길어도 실제 지난 시간까지만 더하고, 다시 보내도 한 번만 더한다.
  await back('a', 40);
  assert.equal((await call('finish', 'b', r.visit.id, 60)).error, 'external_not_found', 'cannot confirm another student');
  const done = await call('finish', 'a', r.visit.id, 99999);
  assert.ok(done.creditedSeconds >= 2400 && done.creditedSeconds < 2405);
  assert.equal((await session('a')).elapsed_seconds, paused.elapsed_seconds + done.creditedSeconds);
  assert.equal((await call('finish', 'a', r.visit.id, 99999)).creditedSeconds, done.creditedSeconds);
  assert.equal((await session('a')).elapsed_seconds, paused.elapsed_seconds + done.creditedSeconds);
  assert.equal((await q('select count(*)::int n from student_reward_focus_intervals'))[0].n, 1);
  assert.equal((await q('select status from study_cafe_presence'))[0].status, 'paused');

  // 다른 기기에서 타이머를 다시 켜면 그 시각까지만 인정해 겹치지 않는다.
  await resume('a');
  r = await call('start', 'a');
  await resume('a');
  assert.ok((await q('select ended_at from study_cafe_external_visits where confirmed_at is null'))[0].ended_at);
  assert.ok((await call('finish', 'a', r.visit.id, 99999)).creditedSeconds < 5);
  assert.equal((await session('a')).status, 'running');

  // '아니요'는 0분이다.
  r = await call('start', 'a');
  await back('a', 30);
  assert.equal((await call('finish', 'a', r.visit.id, 0)).creditedSeconds, 0);

  // 한 번 최대 90분, 하루 최대 5시간. 다음 공부일에는 다시 시작할 수 있다.
  for (const want of [5400, 5400, 5400, 1800]) {
    await resume('b');
    assert.equal((await call('start', 'b')).visit.maxSeconds, want);
    await q("update study_cafe_external_visits set credited_seconds=max_seconds, confirmed_at=now() where student_id='b' and confirmed_at is null");
  }
  await resume('b');
  assert.equal((await call('start', 'b')).error, 'external_limit_reached');
  assert.equal((await session('b')).status, 'running', 'limit leaves the timer running');
  await q("update study_cafe_external_visits set started_at=started_at-interval '1 day' where student_id='b'");
  r = await call('start', 'b');
  assert.equal(r.ok, true);
  await q("update study_cafe_external_visits set ended_at=started_at+interval '200 minutes' where student_id='b' and confirmed_at is null");
  assert.equal((await call('finish', 'b', r.visit.id, 99999)).creditedSeconds, 5400);

  await db.exec('reset role; set role authenticated');
  await assert.rejects(q('select * from public.study_cafe_external_visits'), /permission denied/);
  await assert.rejects(call('status', 'a'), /permission denied/);
  console.log('study cafe external visit DB checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
