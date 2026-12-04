'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {fixture}=require('./helpers/interview-fixed-voice-db.cjs');
const fixed=require('../lib/interview-fixed-voice.cjs'),formats=require('../lib/interview-live-format.cjs');
const server={type:'server',id:'synthetic-timing-test'};
const common={type:'student',id:'ip-a',testApp:true,mixed15:true,questionsComplete:true,jobFollowupLimit:1};
const fixedOld={...common,fixedVoiceTest:fixed.plan.id},fixedNew={...fixedOld,noAnswerSeconds:4};
const randomOld={...common,focused12:true},randomNew={...randomOld,noAnswerSeconds:4};
const mainTurns=(run,wait)=>run.questions.map((q,index)=>({... (run.test_scenario_id?fixed.current(fixed.basicsFor(run).filter(s=>s.kind==='initial')[index]):{kind:'initial',parentQuestionId:q.id,question:q.prompt}),
 ...(run.test_scenario_id?{testScenarioVersion:run.test_scenario_version}:{}),answer:'',complete:true,completionReason:'no_answer',questionDelivered:true,noAnswerWaitSeconds:wait}));

test('persisted answer-start wait is independent of the current caller and answer-end quiet stays two seconds',()=>{
 for(const kind of [{session_format:'focused12'},{session_format:'mixed15',test_scenario_id:fixed.plan.id}]){
  for(const seconds of [null,2,4]){
   const run={...kind,completion_policy:'questions_complete',no_answer_seconds:seconds};
   assert.equal(formats.noAnswerSeconds(run),seconds??2);assert.equal(formats.format(run).noAnswerSeconds,seconds??2);assert.equal(formats.answerQuietMs(run),2000);
   if(run.test_scenario_id)assert.equal(fixed.metadata(run).noAnswerSeconds,seconds??2);
  }
 }
 assert.equal(fixed.metadata().noAnswerSeconds,4);assert.equal(fixed.previousVersionHash,'610d3b043257a6c404cf2a39dad3ca6f4df21570189bd86de4551ed08423159f');assert.notEqual(fixed.versionHash,fixed.previousVersionHash);
 for(const run of [{session_format:'legacy',no_answer_seconds:4},{session_format:'mixed15',no_answer_seconds:4},{session_format:'focused12',no_answer_seconds:4}]){
  assert.equal(formats.noAnswerSeconds(run),null);assert.equal(formats.answerQuietMs(run),4000);assert.equal(formats.format(run).noAnswerSeconds,undefined);
 }
});

test('API timing is a trusted server selection, signed into new scoped tickets and verified before fixed availability',async()=>{
 const secret='s'.repeat(64),sdp='v=0 synthetic';let dbWait=4;const calls=[];
 const handler=require('../api/interview-live').createHandler({requireMockAccess:async()=>{},
  config:{enabled:true,configured:true,transport:'vercel',secret,mixed15:true,focused12:true,fixedVoice:true},
  authenticateWeb:async()=>({id:'ip-a'}),previewAllowed:()=>true,fixedVoiceAllowed:()=>true,
  invoke:async(action,actor)=>{calls.push({action,actor});return action==='fixed_test_available'?{available:true,testScenario:{...fixed.metadata(),noAnswerSeconds:dbWait}}:
   action==='list'?{runs:[]}:{ok:true,ready:true,totalLimit:10,remainingTotal:10,format:{noAnswerSeconds:actor.noAnswerSeconds}};}});
 const call=async body=>{let status,data;await handler({method:'POST',headers:{host:'localhost',origin:'http://localhost','x-interview-test-app':'1'},body},
  {setHeader(){},status(value){status=value;return this;},json(value){data=value;}});return {status,data};};
 const ready=await call({action:'ready',clientFormat:'focused12'});assert.equal(ready.data.format.noAnswerSeconds,4);assert.equal(ready.data.availableTestScenarios[0].noAnswerSeconds,4);
 assert(calls.filter(c=>c.action==='fixed_test_available').every(c=>c.actor.noAnswerSeconds===4&&c.actor.questionsComplete===true));
 for(const mode of [{clientFormat:'focused12'},{clientFormat:'mixed15',testScenario:fixed.plan.id},{clientFormat:'mixed15'},{}]){
  const response=await call({action:'start',requestKey:randomUUID(),sdp,...mode});assert.equal(response.status,200);
  const actor=require('../lib/interview-live-ticket').read(response.data.ticket,sdp,secret).actor;
  assert.equal(actor.noAnswerSeconds,mode.clientFormat==='focused12'||mode.testScenario?4:undefined);
 }
 const before=calls.length;assert.equal((await call({action:'start',requestKey:randomUUID(),sdp,clientFormat:'focused12',noAnswerSeconds:2})).status,400);assert.equal(calls.length,before);
 dbWait=2;const stale=await call({action:'ready',clientFormat:'focused12'});assert.equal(stale.data.availableTestScenarios,undefined);
 assert.equal((await call({action:'start',requestKey:randomUUID(),sdp,clientFormat:'mixed15',testScenario:fixed.plan.id})).status,409);
});

test('full SQL chain keeps old two-second runs and enforces four seconds only for trusted new scoped reservations',async t=>{
 const {db,invoke}=await fixture();t.after(()=>db.close());
 const saved=async id=>(await db.query('select * from ip_live_runs where id=$1',[id])).rows[0];
 const reserve=async actor=>{const requestKey=randomUUID(),result=await invoke('reserve',actor,{requestKey});const run=await saved(result.run.id);
  await invoke('activate',server,{runId:run.id,providerId:'live_synthetic'});await invoke('begin_clock',server,{runId:run.id});await invoke('consume_attempt',server,{runId:run.id});return {run,requestKey,result};};
 const save=(run,wait)=>invoke('save',server,{runId:run.id,turns:mainTurns(run,wait),currentQuestion:'면접 종료'});
 const close=run=>invoke('closed',server,{runId:run.id,state:'completed',recordingState:'missing'});

 await t.test('ready and fixed availability advertise timing without consuming or reserving an interview',async()=>{
  const quota=await invoke('quota',fixedNew);
  for(const [actor,wait] of [[fixedOld,2],[fixedNew,4]]){
   const available=await invoke('fixed_test_available',actor);assert(available.available);assert.equal(available.testScenario.noAnswerSeconds,wait);assert.equal(available.testScenario.versionHash,fixed.versionHash);
   const ready=await invoke('ready',actor);assert.equal(ready.format.noAnswerSeconds,wait);assert.equal(ready.format.answerSilenceSeconds,2);assert.equal(ready.testScenario.noAnswerSeconds,wait);
  }
  assert.equal((await invoke('ready',randomNew)).format.noAnswerSeconds,4);assert.deepEqual(await invoke('quota',fixedNew),quota);
  assert.equal((await db.query('select count(*)::int count from ip_live_runs')).rows[0].count,0);
 });
 for(const actor of [fixedNew,randomNew])await t.test(`${actor.fixedVoiceTest?'fixed':'random'} new reserve stores4, rejects a two-second no-answer and retains its ordinary completion guard`,async()=>{
  const {run,result,requestKey}=await reserve(actor);assert.equal(run.no_answer_seconds,4);assert.equal(result.run.no_answer_seconds,4);assert.equal(result.format.noAnswerSeconds,4);
  await assert.rejects(invoke('reserve',actor,{requestKey}),/unsafe_retry/);assert.equal((await saved(run.id)).no_answer_seconds,4);
  await save(run,2);await assert.rejects(close(run),/planned_questions_required/);await save(run,3.999);await assert.rejects(close(run),/planned_questions_required/);
  await save(run,4);await assert.rejects(invoke('closed',actor,{runId:run.id,state:'completed',recordingState:'missing'}),/forbidden/);
  await close(run);assert.equal((await saved(run.id)).state,'completed');
 });
 for(const actor of [fixedOld,randomOld])await t.test(`${actor.fixedVoiceTest?'fixed':'random'} old unversioned active run remainsNULL/two seconds even when read or retried by the new caller`,async()=>{
  const {run,requestKey}=await reserve(actor);assert.equal(run.no_answer_seconds,null);assert.equal(formats.noAnswerSeconds(run),2);
  const newer={...actor,noAnswerSeconds:4};await invoke('get',newer,{runId:run.id});await invoke('ready',newer);
  await assert.rejects(invoke('reserve',newer,{requestKey}),/unsafe_retry/);assert.equal((await saved(run.id)).no_answer_seconds,null);
  await save(run,1.999);await assert.rejects(close(run),/planned_questions_required/);await save(run,2);await close(run);assert.equal((await saved(run.id)).no_answer_seconds,null);
 });
 await t.test('ordinary mixed and legacy callers cannot opt in through the trusted timing field alone',async()=>{
  for(const actor of [{type:'student',id:'ip-b',testApp:true,mixed15:true,questionsComplete:true,noAnswerSeconds:4},{type:'student',id:'ip-b',questionsComplete:true,noAnswerSeconds:4}]){
   const {run}=await invoke('reserve',actor,{requestKey:randomUUID()});assert.equal(run.no_answer_seconds,null);assert.equal(run.completion_policy,null);assert.equal(formats.noAnswerSeconds(run),null);
   await invoke('closed',server,{runId:run.id,state:'interrupted',recordingState:'missing'});
  }
 });
 await t.test('column constraint, private RPC ACL, ownership and enrollment remain enforced',async()=>{
  const id=(await db.query('select id from ip_live_runs limit 1')).rows[0].id;
  await assert.rejects(db.query('update ip_live_runs set no_answer_seconds=3 where id=$1',[id]),/no_answer_seconds/);
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(invoke('ready',fixedNew),/permission denied/);await db.exec('reset role');}
  await assert.rejects(invoke('get',{...fixedNew,id:'ip-b'},{runId:id}),/forbidden|not_found/);
  const acl=(await db.query("select prosecdef,has_function_privilege('anon',oid,'execute') anon,has_function_privilege('authenticated',oid,'execute') authenticated,has_function_privilege('service_role',oid,'execute') service from pg_proc where oid='ip_live_service_before_answer_start_wait(text,jsonb,jsonb)'::regprocedure")).rows[0];
  assert.deepEqual(acl,{prosecdef:false,anon:false,authenticated:false,service:true});
  await db.exec("update ip_members set enabled=false where student_id='ip-a'");await assert.rejects(invoke('reserve',fixedNew,{requestKey:randomUUID()}),/forbidden/);await assert.rejects(invoke('reserve',randomNew,{requestKey:randomUUID()}),/not_enrolled/);
 });
});
