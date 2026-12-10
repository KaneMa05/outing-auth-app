'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const formats=require('../lib/interview-live-format.cjs'),fixed=require('../lib/interview-fixed-voice.cjs');
const {fixture}=require('./helpers/interview-fixed-voice-db.cjs');
const server={type:'server',id:'live-worker'};
const fixedActor={type:'student',id:'ip-a',testApp:true,mixed15:true,questionsComplete:true,jobFollowupLimit:1,fixedVoiceTest:fixed.plan.id};
const focusedActor={type:'student',id:'ip-a',testApp:true,mixed15:true,questionsComplete:true,focused12:true};

test('question completion applies only to focused random and explicit fixed runs, retaining installed-client wire values',()=>{
 const focused={session_format:'focused12',completion_policy:'questions_complete'},qa={session_format:'mixed15',test_scenario_id:fixed.plan.id,completion_policy:'questions_complete'},ordinary={session_format:'mixed15'};
 assert(formats.questionsComplete(focused));assert(formats.questionsComplete(qa));
 assert(!formats.questionsComplete({session_format:'focused12'}));assert(!formats.questionsComplete({session_format:'mixed15',test_scenario_id:fixed.plan.id}));assert(!formats.questionsComplete(ordinary));assert(!formats.questionsComplete({session_format:'legacy'}));
 for(const [run,ceiling,wireMinimum] of [[focused,900,720],[qa,1200,900]]){
  const f=formats.format(run);assert.equal(f.seconds,ceiling);assert.equal(f.minimumSeconds,wireMinimum);
  assert.equal(f.completionMinimumSeconds,0);assert.equal(f.completionPolicy,'questions_complete');
  assert(!formats.minimumReached({run,startedAt:0},ceiling*1000),'Elapsed time must not substitute for planned question coverage');
 }
 assert.deepEqual(formats.format(ordinary),{name:'mixed15',seconds:1200,minimumSeconds:900,mainQuestions:5,personalityQuestions:2,jobQuestions:3,maxFollowups:2});
 assert(formats.minimumReached({run:ordinary,startedAt:0},900000));
 assert.equal(formats.format({session_format:'legacy'}).seconds,600);
});

test('fixed mode ends after twelve answered planned steps even before the former minimum; supplement readings do not loop',()=>{
 assert.equal(fixed.basics.length,12);
 for(let cursor=0;cursor<12;cursor++)assert.equal(fixed.step(cursor,0).id,fixed.basics[cursor].id);
 for(const elapsed of [0,60,899,900,1200])assert.equal(fixed.step(12,elapsed),null);
 assert.equal(fixed.step(99,0),null);assert.throws(()=>fixed.step(-1,0),/invalid_fixed_step/);
 const metadata=fixed.metadata();assert.equal(metadata.minimumSeconds,900);assert.equal(metadata.completionMinimumSeconds,0);
 assert.equal(metadata.completionPolicy,'questions_complete');assert.equal(metadata.supplementQuestions,0);assert.equal(metadata.maximumSeconds,1200);
});

test('effective zero minimum does not eliminate follow-ups or alter ordinary mixed interview time budgeting',()=>{
 const live={run:{session_format:'focused12',completion_policy:'questions_complete',questions:Array.from({length:5},(_,i)=>({id:'q'+i}))},index:0,followups:0,startedAt:1000000};
 assert.equal(formats.remainingFollowups(live,live.startedAt),2);
 live.followups=1;assert.equal(formats.remainingFollowups(live,live.startedAt),1);
 live.index=4;live.followups=0;assert.equal(formats.remainingFollowups(live,live.startedAt+600000),2);
 assert.equal(formats.remainingFollowups(live,live.startedAt+700000),0,'Retain the prior target-based allowance for the final answer');
});

async function reserve(db,invoke,actor){
 const {run}=await invoke('reserve',actor,{requestKey:randomUUID()});
 await invoke('activate',server,{runId:run.id,providerId:'live_synthetic'});
 await invoke('begin_clock',server,{runId:run.id});
 await invoke('consume_attempt',server,{runId:run.id});
 return (await db.query('select * from ip_live_runs where id=$1',[run.id])).rows[0];
}
const fixedTurns=run=>(run.test_scenario_version===fixed.versionHash?fixed.basics:fixed.basicsFor({test_scenario_version:fixed.previousVersionHash})).map(step=>({...fixed.current(step),answer:'개인 데이터가 없는 합성 검증 답변입니다.',complete:true,testScenarioVersion:run.test_scenario_version}));
const mainTurns=run=>run.questions.map(q=>({kind:'initial',parentQuestionId:q.id,question:q.prompt,answer:'합성 답변입니다.',complete:true}));

test('SQL closes scoped interviews only after saved planned coverage, preserving authorization, allowance, old records and ordinary minimum',async t=>{
 const {db,invoke}=await fixture();t.after(()=>db.close());
 const closed=(run,actor=server)=>invoke('closed',actor,{runId:run.id,state:'completed',recordingState:'missing'});
 const save=(run,turns)=>invoke('save',server,{runId:run.id,turns,currentQuestion:'면접 종료'});
 const snapshot=async run=>(await db.query('select state,turns,test_scenario_version,completion_policy from ip_live_runs where id=$1',[run.id])).rows[0];

 await t.test('new fixed metadata is hash-consistent and ready/reserve remain compatible with installed 22',async()=>{
  const available=await invoke('fixed_test_available',fixedActor);assert(available.available);
  assert.deepEqual(available.testScenario,fixed.metadata({completion_policy:'questions_complete',test_scenario_id:fixed.plan.id}));
  const ready=await invoke('ready',fixedActor);assert.equal(ready.format.minimumSeconds,900);assert.equal(ready.format.completionMinimumSeconds,0);
  assert.equal(ready.format.completionPolicy,'questions_complete');
 });

 const qa=await reserve(db,invoke,fixedActor);assert.equal(qa.completion_policy,'questions_complete');
 await t.test('a claimed body flag, missing step, duplicate step, blank answer or wrong version cannot complete fixed mode early',async()=>{
  await assert.rejects(invoke('closed',server,{runId:qa.id,state:'completed',recordingState:'missing',questionsComplete:true}),/planned_questions_required/);
  const complete=fixedTurns(qa);
  for(const invalid of [complete.slice(0,11),[...complete.slice(0,11),complete[0]],complete.map((turn,i)=>i===11?{...turn,answer:''}:turn),complete.map((turn,i)=>i===11?{...turn,testScenarioVersion:'0'.repeat(64)}:turn)]){
   await save(qa,invalid);await assert.rejects(closed(qa),/planned_questions_required/);assert.equal((await snapshot(qa)).state,'active');
  }
 });
 await t.test('all twelve saved fixed answers can complete immediately, with unchanged server-only and tester gates',async()=>{
  await save(qa,fixedTurns(qa));await assert.rejects(closed(qa,fixedActor),/forbidden/);
  await closed(qa);assert.equal((await snapshot(qa)).state,'completed');
  assert.equal((await invoke('quota',fixedActor)).usedTotal,1);
  await assert.rejects(invoke('fixed_test_available',{...fixedActor,id:'ip-b'}).then(result=>{if(!result.available)throw Error('forbidden');}),/forbidden/);
 });

 const random=await reserve(db,invoke,focusedActor);
 await t.test('focused coverage requires every saved main question and permits the existing 90-second timeout completion',async()=>{
  const turns=mainTurns(random);await save(random,turns.slice(0,4));await assert.rejects(closed(random),/planned_questions_required/);
  await save(random,turns.map((turn,i)=>i===4?{...turn,answer:''}:turn));await assert.rejects(closed(random),/planned_questions_required/);
  await save(random,turns.map((turn,i)=>i===4?{...turn,answer:'',completionReason:'answer_limit'}:turn));await closed(random);
  assert.equal((await snapshot(random)).state,'completed');assert.equal((await invoke('quota',focusedActor)).usedTotal,2);
  const ready=await invoke('ready',focusedActor);assert.equal(ready.format.minimumSeconds,720);assert.equal(ready.format.completionMinimumSeconds,0);
 });

 const ordinaryActor={type:'student',id:'ip-b',testApp:true,mixed15:true,questionsComplete:true};
 const ordinary=await reserve(db,invoke,ordinaryActor);assert.equal(ordinary.completion_policy,null);
 await t.test('ordinary mixed15 keeps its previous minimum and completion behavior',async()=>{
  await save(ordinary,mainTurns(ordinary));await assert.rejects(closed(ordinary),/minimum_duration_required/);
  await db.query("update ip_live_runs set conversation_started_at=now()-interval '15 minutes' where id=$1",[ordinary.id]);
  await closed(ordinary);assert.equal((await snapshot(ordinary)).state,'completed');
  const ready=await invoke('ready',ordinaryActor);assert.equal(ready.format.minimumSeconds,900);assert.equal(ready.format.completionPolicy,undefined);
 });

 const oldActor={...fixedActor};delete oldActor.questionsComplete;
 const older=await reserve(db,invoke,oldActor),oldHash='15f0af6cbe5c1a9c1f2b648f4a5613759318e70a152b01b2eb5fa1b4b5811702';
 await t.test('old workers retain their hash and minimum, allowing in-flight supplementary turns and unchanged historical recovery',async()=>{
  assert.equal(older.test_scenario_version,oldHash);assert.equal(older.completion_policy,null);
  const availability=await invoke('fixed_test_available',oldActor);assert.equal(availability.testScenario.versionHash,oldHash);assert.equal(availability.testScenario.completionPolicy,undefined);
  const ready=await invoke('ready',oldActor);assert.equal(ready.format.completionPolicy,undefined);
  await invoke('fixed_test_authorize',oldActor,{runId:older.id});
  const turns=fixedTurns(older);turns.push({...turns[0],fixedStepId:'J1-S',fixedCycle:1,supplemental:true});
  await save(older,turns);await assert.rejects(closed(older),/minimum_duration_required/);
  await db.query("update ip_live_runs set conversation_started_at=now()-interval '15 minutes' where id=$1",[older.id]);
  await closed(older);assert.equal((await snapshot(older)).turns.length,16);
  await db.query("update ip_live_runs set turns='[]'::jsonb where id=$1",[older.id]);
  await closed(older);const stored=await snapshot(older);assert.equal(stored.test_scenario_version,oldHash);assert.deepEqual(stored.turns,[]);assert.equal(stored.completion_policy,null);
 });

 await t.test('new helper and existing RPC remain unavailable to public clients; enrollment checks remain effective',async()=>{
  const permissions=(await db.query("select has_function_privilege('anon','ip_live_planned_questions_complete(ip_live_runs)','execute') anon,has_function_privilege('authenticated','ip_live_planned_questions_complete(ip_live_runs)','execute') authenticated,has_function_privilege('service_role','ip_live_planned_questions_complete(ip_live_runs)','execute') service,prosecdef from pg_proc where oid='ip_live_planned_questions_complete(ip_live_runs)'::regprocedure")).rows[0];
  assert.deepEqual(permissions,{anon:false,authenticated:false,service:true,prosecdef:false});
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(invoke('ready',fixedActor),/permission denied/);await db.exec('reset role');}
  await db.exec("update ip_members set enabled=false where student_id='ip-a'");await assert.rejects(invoke('reserve',focusedActor,{requestKey:randomUUID()}),/not_enrolled/);
 });
});

test('SQL accepts only audited no-answer branch skips and never fabricates omitted fixed follow-ups',async t=>{
 const {db,invoke}=await fixture();t.after(()=>db.close());
 const save=(run,turns)=>invoke('save',server,{runId:run.id,turns,currentQuestion:'면접 종료'});
 const close=run=>invoke('closed',server,{runId:run.id,state:'completed',recordingState:'missing'});
 const qa=await reserve(db,invoke,fixedActor);
 const noAnswer=step=>({...fixed.current(step),testScenarioVersion:qa.test_scenario_version,answer:'',complete:true,completionReason:'no_answer',questionDelivered:true,noAnswerWaitSeconds:2,noAnswerDetection:'silence'});
 const turns=fixed.basics.filter(s=>s.kind==='initial').map(noAnswer);
 for(const invalid of [turns.slice(0,4),turns.map((v,i)=>i===1?{...v,questionDelivered:false}:v),turns.map((v,i)=>i===2?{...v,noAnswerWaitSeconds:1.999}:v),turns.map((v,i)=>i===3?{...v,completionReason:'fixed_silence'}:v),[turns[0],noAnswer(fixed.basics[1]),...turns.slice(1)]]){
  await save(qa,invalid);await assert.rejects(close(qa),/planned_questions_required/);
 }
 // A real main answer followed by unanswered F1 may omit only F2 of that branch.
 const mixed=[fixedTurns(qa)[0],noAnswer(fixed.basics[1]),...turns.slice(1)];
 await save(qa,mixed);await close(qa);
 assert.equal((await db.query('select jsonb_array_length(turns) count,state from ip_live_runs where id=$1',[qa.id])).rows[0].count,6);
 const random=await reserve(db,invoke,focusedActor),mains=mainTurns(random).map(v=>({...v,answer:'',completionReason:'no_answer',questionDelivered:true,noAnswerWaitSeconds:2}));
 await save(random,mains.map((v,i)=>i===4?{...v,questionDelivered:false}:v));await assert.rejects(close(random),/planned_questions_required/);
 await save(random,mains);await close(random);
});
