 'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {createDb}=require('./helpers/interview-db.cjs');
const {LiveEngine,SERVER}=require('../lib/interview-live-engine');
const {createHandler,configuration}=require('../api/interview-live');
const formats=require('../lib/interview-live-format.cjs');
const monthly=require('../lib/interview-monthly-budget.cjs');
const sql=name=>fs.readFileSync('supabase/migrations/'+name,'utf8');
const student={type:'student',id:'ip-a',testApp:true,mixed15:true,focused12:true};
async function fixture(t,{unlimited=false}={}){
 const {db,invoke:prep}=await createDb();t.after(()=>db.close());
 for(const file of ['20261021060740_interview_live_sessions.sql','20261103062625_interview_live_result_reports.sql','20261111043100_interview_live_usage_ledger.sql','20261106061004_interview_openai_live_reports.sql'])await db.exec(sql(file));
 await prep('admin_member_save',{type:'admin',id:'qa'},{targetStudentId:'ip-a',track:'공채',examNumber:'QA',enabled:true,expiresOn:'2099-12-01'});
 await prep('admin_enabled',{type:'admin',id:'qa'},{enabled:true});
 let scope=sql('20261111021951_interview_mock_test_question_scope.sql');
 const rows=[...scope.matchAll(/\('(job|personality)','([^']+)','([^']+)',[123]\)/g)];
 for(const [,category,id,prompt] of rows)await db.query("insert into ip_questions(id,prompt,category,status,tracks) values($1,$2,$3,'published',array['공채'])",[id,prompt,category]);
 // Install the original scope patch for Live; other services are outside this fixture.
 scope=scope.replace("array['ip_live_service','ip_openai_practice_service','ip_practice_cli_service','ip_job_exam_service','ip_personality_service']","array['ip_live_service']");
 await db.exec(scope);await db.exec(sql('20261111043000_interview_test_six_turns.sql'));
 await db.exec(sql('20261102055745_interview_original_source_tracks.sql').split('alter table public.ip_members')[0]+'commit;');
 await db.exec(`create table ip_openai_practice_attempts(id uuid primary key,owner_id text,execution_token uuid,state text,retain_until timestamptz,report jsonb,created_at timestamptz default now());
 create table ip_job_practice_cost_events(event_key text,attempt_id uuid,owner_id text,reserved_usd numeric,charged_usd numeric,settled boolean,overrun boolean,event jsonb,created_at timestamptz);
 create schema storage;create table storage.buckets(id text primary key,file_size_limit bigint);insert into storage.buckets values('interview-live',32000000);`);
 await db.exec(sql('20261130060125_interview_monthly_budget.sql'));
 if(unlimited)await db.exec(sql('20261111062812_interview_test_live_unlimited.sql'));
 await db.exec(sql('20261202011648_interview_mixed_fifteen.sql'));
 await db.exec(sql('20261202020928_interview_focused_twelve.sql'));
 await db.exec(sql('20261202022109_interview_ten_attempts.sql'));
 const rpc=(name,actor)=>async(action,body={})=>(await db.query(`select ${name}($1,$2::jsonb,$3::jsonb) result`,[action,JSON.stringify(actor),JSON.stringify(body)])).rows[0].result;
 const invoke=(action,actor,body)=>rpc('ip_live_service',actor)(action,body);
 return {db,invoke,budget:rpc('ip_interview_budget_service',SERVER)};
}
for(const unlimited of [false,true])test('new ten-attempt allowance ignores old runs, consumes once at begin, and survives cleanup (old beta unlimited='+unlimited+')',async t=>{
 const f=await fixture(t,{unlimited});
 for(let i=0;i<12;i++)await f.db.query("insert into ip_live_runs(student_id,request_key,questions,state,retain_until) values('ip-a',$1,'[]','interrupted',now()+interval '1 day')",[randomUUID()]);
 let quota=await f.invoke('quota',student);assert.equal(quota.remainingTotal,10);
 assert.equal((await f.invoke('ready',student)).ready,true);
 assert.equal((await f.db.query('select count(*)::int n from ip_live_allowances')).rows[0].n,0,'Reading menu never creates a debit');
 const abandoned=await f.invoke('reserve',student,{requestKey:randomUUID()});assert.equal(abandoned.run.quotaVersion,1);
 await f.invoke('closed',SERVER,{runId:abandoned.run.id,state:'interrupted',recordingState:'missing'});
 assert.equal((await f.invoke('quota',student)).remainingTotal,10,'Preparation/start failure before begin does not charge');
 for(let i=0;i<10;i++){
  const {run}=await f.invoke('reserve',student,{requestKey:randomUUID()});await f.invoke('activate',SERVER,{runId:run.id,providerId:'live_test'});
  await assert.rejects(f.invoke('consume_attempt',student,{runId:run.id}),/forbidden/);
  const first=await f.invoke('consume_attempt',SERVER,{runId:run.id}),again=await f.invoke('consume_attempt',SERVER,{runId:run.id});
  assert.deepEqual(first,again);assert.equal(first.remainingTotal,9-i);
  await f.invoke('closed',SERVER,{runId:run.id,state:'interrupted',recordingState:'missing'});
 }
 assert.equal((await f.invoke('ready',student)).reason,'attempt_limit');
 await assert.rejects(f.invoke('reserve',student,{requestKey:randomUUID()}),/attempt_limit/);
 await f.db.exec('delete from ip_live_runs');
 assert.equal((await f.invoke('quota',student)).remainingTotal,0);
 assert.equal((await f.db.query('select count(*)::int n from ip_live_attempt_debits')).rows[0].n,10);
 for(const role of ['anon','authenticated']){await f.db.exec('set role '+role);await assert.rejects(f.invoke('quota',student),/permission denied/);await f.db.exec('reset role');}
});
test('engine consumes one credit only when the spoken interview begins, including a repeated begin',async t=>{
 const f=await fixture(t);let event;
 const engine=new LiveEngine({invoke:f.invoke,provider:{create:async()=>({id:'live_test',sdp:'answer'}),attach:async(id,cb)=>{event=cb;return {send:e=>{if(e.type==='session.close')event({type:'session.closed'});},destroy(){}};}},recorder:()=>({sizes:{input:0},close(){}}),cleanup(){},storage:{upload:async()=>{}}});
 const result=await engine.start(student,{requestKey:randomUUID(),sdp:'v=0'});
 assert.equal((await f.invoke('quota',student)).remainingTotal,10);
 const first=await engine.command(student,{action:'begin',runId:result.runId});
 assert.equal(first.remainingTotal,9);
 const again=await engine.command(student,{action:'begin',runId:result.runId});assert.equal(again.remainingTotal,9);
 assert.equal((await f.invoke('quota',student)).remainingTotal,9);
 await engine.finish(engine.sessions.get(result.runId),'interrupted');
});
