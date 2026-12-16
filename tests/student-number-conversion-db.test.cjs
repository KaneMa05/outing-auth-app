'use strict';
// 저장소의 SQL 전체로 만든 일회용 DB에서, 학생을 참조하는 모든 표에 기록을 넣고 번호 전환 전후를 비교한다. 운영에는 연결하지 않는다.
// PGLITE_MODULE: @electric-sql/pglite 폴더 경로.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const pglite = process.env.PGLITE_MODULE || path.resolve('.tmp/reward-test/node_modules/@electric-sql/pglite');
const { PGlite } = require(path.join(pglite, 'dist/index.cjs')), { pgcrypto } = require(path.join(pglite, 'dist/contrib/pgcrypto.cjs'));
const MIGRATION = '20261216120000_convert_student_to_online_managed.sql', OLD = '900081', NEW = '19204';
const TRANSFER_MIGRATION = '20261216054602_online_managed_transfer_applications.sql';
// 저장소 SQL만으로는 적용되지 않는 파일: pg_cron이 필요하거나 운영에 먼저 들어간 문항 데이터가 필요하다.
const SKIPPED = new Set(['add-study-cafe-agents.sql', 'add-study-cafe-bot-admin.sql', '20260911080239_add_study_cafe_bot_admin.sql',
  '20261111021951_interview_mock_test_question_scope.sql', '20261111043000_interview_test_six_turns.sql']);

async function buildDatabase() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema extensions; create extension pgcrypto with schema extensions; create schema private; create schema auth; create schema cron; create schema storage;
    create publication supabase_realtime;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid,bucket_id text,name text); alter table storage.objects enable row level security;
    create function storage.foldername(text) returns text[] language sql as $q$select string_to_array($1,'/')$q$;
    create function auth.uid() returns uuid language sql as 'select null::uuid'; create function auth.role() returns text language sql as 'select null::text';
    create function cron.schedule(text,text,text) returns bigint language sql as 'select 1::bigint'; create function cron.unschedule(text) returns boolean language sql as 'select true';`);
  let todo = ['supabase/schema.sql',
    ...fs.readdirSync('supabase').filter(f => /^(add|expand|prepare|optimize)-.*\.sql$/.test(f)).map(f => 'supabase/' + f),
    ...fs.readdirSync('supabase/migrations').sort().filter(f => f < MIGRATION && f !== TRANSFER_MIGRATION).map(f => 'supabase/migrations/' + f)];
  for (let before = Infinity; todo.length < before;) { // 예전 파일은 이름순 의존 관계가 아니라서, 더 적용되는 것이 없을 때까지 반복한다.
    before = todo.length; const next = [];
    for (const file of todo) try { await db.exec(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')); } catch { await db.exec('rollback'); next.push(file); }
    todo = next;
  }
  assert.deepEqual(todo.map(f => path.basename(f)).filter(f => !SKIPPED.has(f)), []);
  await db.exec('begin');
  await db.exec(fs.readFileSync('supabase/migrations/' + TRANSFER_MIGRATION, 'utf8'));
  await db.exec('rollback');
  const migration = fs.readFileSync('supabase/migrations/' + MIGRATION, 'utf8');
  await db.exec(migration); await db.exec(migration); // 다시 적용해도 된다
  return db;
}

(async () => {
  const db = await buildDatabase();
  const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
  const convert = async (oldId = OLD, newId = NEW, cohort = 19) => (await rows('select public.convert_student_to_online_managed($1,$2,$3,$4) as v', [oldId, newId, cohort, 'qa-admin']))[0].v;
  const student = async id => (await rows('select * from public.students where id=$1', [id]))[0];
  const addStudent = (id, extra = {}) => { const s = { id, name: '학생' + id, class_name: '수강생', student_category: 'lecture', track: '경찰직 - 공채(순경)', gender: '남', password_hash: 'kept-hash', device_token: 'legacy', app_registered_at: '2026-09-09T01:51:57Z', created_at: '2026-09-09T00:10:00Z', ...extra }; const k = Object.keys(s); return db.query(`insert into public.students(${k}) values(${k.map((_, i) => '$' + (i + 1))})`, Object.values(s)); };
  await addStudent(OLD); await addStudent('900082'); await addStudent('19201', { student_category: 'online_managed', cohort: 19 });

  // 학생을 참조하는 모든 열. 별도로 거부하는 세 표는 아래에서 따로 확인한다.
  const refused = new Set(['ip_owners', 'online_managed_submissions', 'online_managed_daily_tasks']);
  const refs = await rows(`select c.conrelid::regclass::text t, a.attname c from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
    where c.contype='f' and c.confrelid='public.students'::regclass order by 1,2`);
  assert(refs.length >= 60, '참조 ' + refs.length);
  const tables = [...new Set([...refs.map(r => r.t), 'final_exam_scores'])].filter(t => !refused.has(t));
  const studentColumns = t => t === 'final_exam_scores' ? ['student_id'] : refs.filter(r => r.t === t).map(r => r.c);
  const sample = (type, n, id = '') => /^(text|character)/.test(type) ? 'v' + n + '-' + id.slice(-1) : type === 'uuid' ? crypto.randomUUID() : /json/.test(type) ? '{"keep":1}' : type === 'boolean' ? false
    : type === 'date' ? '2026-12-01' : /^time without/.test(type) ? '09:00' : /timestamp/.test(type) ? '2026-12-01T00:00:00Z' : type === 'ARRAY' ? '{}' : n + (id === OLD ? 0 : 50);
  const room = crypto.randomUUID(), device = crypto.randomUUID();
  const fixed = { study_cafe_rooms: { id: room }, study_cafe_room_members: { room_id: room, role: 'host' }, study_cafe_room_messages: { room_id: room }, study_cafe_sessions: { status: 'completed' }, study_cafe_profiles: { hair_style: 'default' },
    student_devices: { id: device, revoked_at: null, device_token_hash: '1'.repeat(64) }, ox_device_sessions: { device_id: device, expires_at: '2099-01-01T00:00:00Z' }, student_reward_enrollments: { eligible: true }, online_managed_exemptions: { daily_task_id: null } };
  await db.exec('set session_replication_role = replica'); // 값 검사 없이 모든 표를 채운다
  for (const c of await rows(`select conrelid::regclass::text t, conname from pg_constraint where contype='c' and connamespace='public'::regnamespace`)) if (tables.includes(c.t)) await db.exec(`alter table ${c.t} drop constraint "${c.conname}"`);
  await db.query('delete from public.student_reward_enrollments');
  for (const id of [OLD, '900082']) for (const t of tables) {
    const cols = await rows(`select column_name c, data_type d, column_default is not null or is_identity='YES' has_default, is_generated g from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position`, [t.replace('public.', '')]);
    const row = {};
    cols.forEach((c, i) => { if (c.g !== 'ALWAYS' && !c.has_default) row[c.c] = sample(c.d, i + 1, id); });
    if (id === OLD) Object.assign(row, fixed[t]); else Object.assign(row, { study_cafe_rooms: { is_active: false }, study_cafe_sessions: { status: 'completed' }, online_managed_exemptions: { daily_task_id: null }, study_cafe_room_messages: { room_id: room }, study_cafe_room_members: { room_id: room, role: 'member' }, ox_device_sessions: { device_id: device } }[t]);
    for (const c of studentColumns(t)) row[c] = id;
    const k = Object.keys(row); await db.query(`insert into ${t}(${k.map(x => `"${x}"`)}) values(${k.map((_, i) => '$' + (i + 1))})`, Object.values(row));
  }
  await db.exec('set session_replication_role = origin');
  const snapshot = async id => Object.fromEntries(await Promise.all(tables.map(async t => [t, (await rows(`select to_jsonb(x) v from ${t} x where x."${studentColumns(t)[0]}"=$1 order by x::text`, [id])).map(r => r.v)])));
  const before = await snapshot(OLD), other = await snapshot('900082');
  assert(tables.every(t => before[t].length === 1), '모든 표에 기록이 있다');
  const unchanged = async () => { assert.deepEqual(await snapshot(OLD), before); assert(await student(OLD)); assert.equal(await student(NEW), undefined); };

  // 거부되는 경우에는 아무것도 바뀌지 않는다
  await assert.rejects(convert(OLD, '19201'), /registration_number_in_use/);
  for (const id of ['18204', '19000', '1920', '192011', "19204' or 1=1"]) await assert.rejects(convert(OLD, id), /registration_number_cohort_mismatch/);
  await assert.rejects(convert('999999'), /student_not_found/);
  await db.query(`update study_cafe_sessions set status='running' where student_id=$1`, [OLD]); await assert.rejects(convert(), /study_session_running/); await db.query(`update study_cafe_sessions set status='completed' where student_id=$1`, [OLD]);
  await db.query(`insert into ip_owners(id,legacy_student_id,name) values($1,$1,'x')`, [OLD]); await assert.rejects(convert(), /interview_records_exist/); await db.query('delete from ip_owners where id=$1', [OLD]);
  for (const t of ['online_managed_submissions', 'online_managed_daily_tasks']) {
    const cols = await rows(`select column_name c, data_type d from information_schema.columns where table_schema='public' and table_name=$1 and is_nullable='NO' and column_default is null`, [t]), row = Object.fromEntries(cols.map((c, i) => [c.c, sample(c.d, i + 1)])); row.student_id = OLD;
    await db.exec('set session_replication_role = replica'); for (const c of await rows(`select conname from pg_constraint where contype='c' and conrelid=$1::regclass`, [t])) await db.exec(`alter table ${t} drop constraint "${c.conname}"`);
    await db.query(`insert into ${t}(${Object.keys(row)}) values(${Object.keys(row).map((_, i) => '$' + (i + 1))})`, Object.values(row)); await db.exec('set session_replication_role = origin');
    await assert.rejects(convert(), /managed_task_records_exist/); await db.query(`delete from ${t} where student_id=$1`, [OLD]);
  }
  await unchanged();
  // 외래키 없이 번호를 저장하는 새 표가 생기면, 기록을 남긴 채 지우지 않고 전체를 취소한다
  await db.exec(`create table public.future_records(student_id text); insert into future_records values('${OLD}')`);
  await assert.rejects(convert(), /records_left_behind/); await unchanged(); await db.exec('drop table public.future_records');

  // 관리자 API(service_role)만 실행할 수 있다
  for (const role of ['anon', 'authenticated']) { await db.exec('set role ' + role); await assert.rejects(convert(), /permission denied/); await assert.rejects(rows('select * from public.student_number_changes'), /permission denied/); await db.exec('reset role'); }
  await db.query(`insert into student_push_messages(title,body,target_type,target_student_ids,created_by) values('t','b','students',array['1',$1],'qa')`, [OLD]);
  const previous = await student(OLD);
  await db.exec('set role service_role'); const result = await convert(); await db.exec('reset role');
  assert.equal(result.newId, NEW);

  // 모든 기록이 번호만 바뀐 채 그대로다
  const after = await snapshot(NEW);
  for (const t of tables) {
    const expected = JSON.parse(JSON.stringify(before[t])), actual = after[t];
    for (const r of expected) for (const c of studentColumns(t)) if (r[c] === OLD) r[c] = NEW;
    assert.deepEqual(actual, expected, t);
  }
  const now = await student(NEW);
  assert.deepEqual([now.student_category, now.class_name, now.cohort, now.attendance_excluded], ['online_managed', '온라인 관리반', 19, true]);
  for (const k of ['device_token', 'name', 'track', 'gender', 'password_hash', 'phone', 'fitness_excluded', 'is_active', 'account_type']) assert.deepEqual(now[k], previous[k], k);
  assert.equal(+now.app_registered_at, +previous.app_registered_at); assert(now.created_at > previous.created_at);
  assert.equal(await student(OLD), undefined); assert(Object.values(await snapshot(OLD)).every(r => r.length === 0));
  assert.deepEqual(await snapshot('900082'), other, '다른 학생 기록은 그대로다');
  const [log] = await rows('select * from student_number_changes'); assert.deepEqual([log.old_number, log.new_number, log.changed_by, log.previous.student_category], [OLD, NEW, 'qa-admin', 'lecture']); assert.equal(new Date(log.previous.created_at).toISOString(), '2026-09-09T00:10:00.000Z');
  assert.deepEqual((await rows('select target_student_ids v from student_push_messages'))[0].v, ['1', NEW]);
  // 기존 기기는 새 번호에서 그대로 유효하고, 옛 번호는 쓸 수 없다
  const validate = async (id, n) => (await rows('select public.validate_student_device($1,$2) v', [id, String(n).repeat(64)]))[0].v;
  assert.equal((await validate(NEW, 1)).valid, true); assert.equal((await validate(NEW, 9)).error, 'device_not_active'); assert.equal((await validate(OLD, 1)).error, 'device_not_active');
  const register = async (id, n, hash = 'kept-hash') => (await rows('select public.register_student_device($1,$2,$3) v', [id, hash, String(n).repeat(64)]))[0].v;
  assert.equal((await register(OLD, 1)).error, 'student_not_found'); assert.equal((await register(NEW, 1, 'wrong')).error, 'password_mismatch');
  assert.equal((await register(NEW, 1)).status, 'already_registered');
  await assert.rejects(convert(), /student_not_found/, '두 번 눌러도 다시 실행되지 않는다');
  await assert.rejects(convert(NEW, '19206'), /student_not_convertible/, '이미 기수 번호인 학생은 다시 바꾸지 않는다');
  // 카테고리만 먼저 바꾼 학생(번호는 9로 시작)도 전환할 수 있다
  await db.query(`update students set student_category='online_managed', cohort=19 where id='900082'`); assert.equal((await convert('900082', '19205')).newId, '19205');

  await db.exec(fs.readFileSync('supabase/migrations/' + TRANSFER_MIGRATION, 'utf8'));
  const applicant = '900093';
  await addStudent(applicant);
  await db.exec('set role service_role');
  const apply = async () => (await rows('insert into online_managed_transfer_applications(student_id) values($1) returning id', [applicant]))[0].id;
  const review = async (id, status, newId = null, reason = null) => (await rows(
    'select * from public.review_online_managed_transfer_application($1,$2,$3,$4,$5,$6)',
    [id, status, newId, status === 'approved' ? 19 : null, reason, 'qa-admin']
  ))[0];
  const firstApplication = await apply();
  await assert.rejects(apply(), /online_managed_transfer_applications_one_pending/);
  assert.equal((await review(firstApplication, 'rejected', null, '신청 확인 필요')).status, 'rejected');
  const application = await apply();
  await assert.rejects(review(application, 'approved', '19201'), /registration_number_in_use/);
  assert.equal((await rows('select status from online_managed_transfer_applications where id=$1', [application]))[0].status, 'pending');
  const approved = await review(application, 'approved', '19207');
  assert.deepEqual([approved.status, approved.student_id, approved.cohort], ['approved', '19207', 19]);
  await assert.rejects(review(application, 'approved', '19208'), /application_already_reviewed/);
  await db.exec('reset role');
  assert.equal(await student(applicant), undefined);
  assert.equal((await student('19207')).password_hash, 'kept-hash');
  assert.equal((await rows('select student_id from online_managed_transfer_applications where id=$1', [firstApplication]))[0].student_id, '19207');
  assert.deepEqual(await rows(`select has_table_privilege('anon','online_managed_transfer_applications','select') as readable,
    has_function_privilege('authenticated','review_online_managed_transfer_application(uuid,text,text,integer,text,text)','execute') as reviewable`),
  [{ readable: false, reviewable: false }]);
  console.log(`student number conversion: ${tables.length}개 표, 참조 ${refs.length}개 통과`); process.exit(0);
})().catch(e => { console.error(e.message?.slice(0, 1500), e.detail || '', e.where?.slice(0, 400) || '', e.stack?.split('\n').filter(l => l.includes('tests')).slice(0, 3).join('\n')); process.exit(1); });
