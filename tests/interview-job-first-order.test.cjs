'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
const {fixture:databaseFixture}=require('./helpers/interview-fixed-voice-db.cjs');
const fixed=require('../lib/interview-fixed-voice.cjs');
const SERVER={type:'server',id:'job-first-regression'};
const marked={type:'student',id:'ip-a',testApp:true,mixed15:true,focused12:true,questionsComplete:true,noAnswerSeconds:4};
const expected=['job','job','job','personality','personality'];
const mixed=['personality','job','personality','job','job'];
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
let externalCalls=0;const originalFetch=global.fetch;
test.before(()=>{global.fetch=async()=>{externalCalls++;throw Error('External requests are forbidden in local ordering regressions');};});
test.afterEach(()=>assert.equal(externalCalls,0));
test.after(()=>{global.fetch=originalFetch;});

async function fixture(t){
 const f=await databaseFixture();t.after(()=>f.db.close());
 // Capture the unchanged inner service's exact selection in this disposable DB.
 // This proves stable reordering without changing production selection code.
 await f.db.exec(`create table qa_job_first_selection(run_id uuid primary key,questions jsonb,inner_result jsonb);
 alter function public.ip_live_service_before_job_first_order(text,jsonb,jsonb) rename to qa_job_first_inner;
 create function public.ip_live_service_before_job_first_order(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
 language plpgsql security invoker set search_path='' as $$
 declare result jsonb;
 begin
  result:=public.qa_job_first_inner(p_action,p_actor,p_body);
  if p_action='reserve' then
   insert into public.qa_job_first_selection values((result->'run'->>'id')::uuid,result->'run'->'questions',result);
  end if;
  return result;
 end $$;`);
 return f;
}
async function reserve(f,actor=marked,requestKey=randomUUID()){
 return f.invoke('reserve',actor,{requestKey});
}
async function close(f,run){await f.invoke('closed',SERVER,{runId:run.id,state:'interrupted',recordingState:'missing'});}
async function snapshot(f,id){return (await f.db.query('select to_jsonb(r) value from ip_live_runs r where id=$1',[id])).rows[0].value;}

test('new marked random reservations stable-sort the same selected public own-track questions job-first',async t=>{
 const f=await fixture(t);
 await f.db.exec("insert into ip_questions(id,prompt,category,status,tracks) values('qa-wrong-track','다른 직렬 질문','job','published',array['기관']),('qa-unpublished','비공개 질문','job','draft',array['공채'])");
 for(let i=0;i<4;i++){
  const actor=i===3?{...marked,testApp:false}:marked;
  const result=await reserve(f,actor),run=result.run;
  const before=(await f.db.query('select questions,inner_result from qa_job_first_selection where run_id=$1',[run.id])).rows[0];
  assert.deepEqual(before.questions.map(q=>q.category),mixed);
  const stable=before.questions.filter(q=>q.category==='job').concat(before.questions.filter(q=>q.category==='personality'));
  assert.deepEqual(run.questions.map(q=>q.category),expected);
  assert.deepEqual(run.questions,stable,'Every selected object, including id/prompt/revision/extensions, survives unchanged');
  assert.equal(hash(run.questions),hash(stable));
  assert.equal(new Set(run.questions.map(q=>q.id)).size,5);
  assert(!run.questions.some(q=>['qa-wrong-track','qa-unpublished'].includes(q.id)));
  assert.equal(run.current_question,run.questions[0].prompt);
  assert.equal(run.quotaVersion,before.inner_result.run.quotaVersion);
  for(const [key,value] of Object.entries(before.inner_result))if(key!=='run')assert.deepEqual(result[key],value,'Outer response extension stays unchanged: '+key);
  const stored=await snapshot(f,run.id);assert.deepEqual(stored.questions,stable);assert.equal(stored.current_question,stable[0].prompt);
  assert.equal(run.state,'starting');assert.equal(run.conversation_started_at,null);assert.equal(run.no_answer_seconds,4);
  assert.equal((await f.invoke('quota',marked)).usedTotal,0,'A reserve never consumes a trial');
  await close(f,run);
 }
});

test('unmarked focused, historical mixed, legacy and fixed reservations retain their exact inner result',async t=>{
 const f=await fixture(t);
 const actors=[
  {...marked,questionsComplete:false},
  {type:'student',id:'ip-a',testApp:true,mixed15:true},
  {type:'student',id:'ip-a',testApp:true},
  {type:'student',id:'ip-a',testApp:true,mixed15:true,questionsComplete:true,noAnswerSeconds:4,fixedVoiceTest:fixed.plan.id}
 ];
 for(const actor of actors){
  const result=await reserve(f,actor),run=result.run;
  const inner=(await f.db.query('select inner_result from qa_job_first_selection where run_id=$1',[run.id])).rows[0].inner_result;
  assert.deepEqual(result,inner,'Out-of-scope responses are not rewritten');
  if(actor.fixedVoiceTest){assert.deepEqual(run.questions.map(q=>q.category),expected);assert.equal(run.test_scenario_version,fixed.previousVersionHash);assert.deepEqual(run.questions.map(q=>q.id),fixed.plan.questions.map(q=>q.id));}
  else if(actor.mixed15)assert.deepEqual(run.questions.map(q=>q.category),mixed);
  else assert.equal(run.session_format,'legacy');
  await close(f,run);
 }
});

test('active and saved interviews keep their order and evidence; ready/quota do not reorder or consume trials',async t=>{
 const f=await fixture(t);
 // Simulate a marked reservation made before this ordering migration by using
 // the unchanged previous service, then use only the public wrapper thereafter.
 const old=(await f.db.query('select qa_job_first_inner($1,$2::jsonb,$3::jsonb) result',
  ['reserve',JSON.stringify(marked),JSON.stringify({requestKey:randomUUID()})])).rows[0].result,run=old.run;
 assert.equal(run.completion_policy,'questions_complete');assert.equal(run.no_answer_seconds,4);
 await f.invoke('activate',SERVER,{runId:run.id,providerId:'synthetic_ordering'});
 await f.invoke('begin_clock',SERVER,{runId:run.id});
 const turns=[{kind:'initial',parentQuestionId:run.questions[0].id,question:run.questions[0].prompt,answer:'기존 답변은 보존됩니다.',complete:true}];
 await f.invoke('save',SERVER,{runId:run.id,turns,currentQuestion:'기존 진행 질문'});
 const active=await snapshot(f,run.id);
 for(const action of ['ready','quota','get'])await f.invoke(action,marked,action==='get'?{runId:run.id}:{});
 assert.deepEqual(await snapshot(f,run.id),active);
 assert.deepEqual(active.questions.map(q=>q.category),mixed);assert.deepEqual(active.turns,turns);
 await assert.rejects(f.invoke('reserve',marked,{requestKey:run.request_key}),/unsafe_retry/);
 await assert.rejects(reserve(f),/admission_busy/);
 assert.deepEqual(await snapshot(f,run.id),active);
 await close(f,run);const saved=await snapshot(f,run.id);
 await f.invoke('get',marked,{runId:run.id});await f.invoke('ready',marked);
 assert.deepEqual(await snapshot(f,run.id),saved);
 assert.equal((await f.invoke('quota',marked)).usedTotal,0);
});

test('new ordering keeps single attempt debit, allowance, ownership, enrollment and browser-role guards',async t=>{
 const f=await fixture(t),{run}=await reserve(f);
 assert.equal((await f.invoke('quota',marked)).remainingTotal,10);
 await f.invoke('activate',SERVER,{runId:run.id,providerId:'synthetic_ordering'});await f.invoke('begin_clock',SERVER,{runId:run.id});
 const charged=await f.invoke('consume_attempt',SERVER,{runId:run.id}),again=await f.invoke('consume_attempt',SERVER,{runId:run.id});
 assert.deepEqual(again,charged);assert.equal(charged.usedTotal,1);assert.equal(charged.remainingTotal,9);
 await assert.rejects(f.invoke('get',{...marked,id:'ip-b'},{runId:run.id}),/not_found|forbidden/);
 await close(f,run);
 await f.db.exec("update ip_live_allowances set used=10 where student_id='ip-a'");
 await assert.rejects(reserve(f),/attempt_limit/);assert.equal((await f.invoke('quota',marked)).remainingTotal,0);
 await f.db.exec("update ip_live_allowances set used=1 where student_id='ip-a';update ip_members set enabled=false where student_id='ip-a'");
 await assert.rejects(reserve(f),/not_enrolled/);
 for(const role of ['anon','authenticated']){
  await f.db.exec('set role '+role);await assert.rejects(f.invoke('ready',marked),/permission denied/);await f.db.exec('reset role');
 }
});

test('insufficient selected category rolls back the new reservation rather than substituting another question',async t=>{
 const f=await fixture(t);await f.db.exec("update ip_questions set status='draft' where category='job'");
 assert.equal((await f.invoke('ready',marked)).ready,false);
 await assert.rejects(reserve(f),/questions_unavailable/);
 assert.equal((await f.db.query('select count(*)::int count from ip_live_runs')).rows[0].count,0);
 assert.equal((await f.invoke('quota',marked)).usedTotal,0);
});
