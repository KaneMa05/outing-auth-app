'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const formats=require('../lib/interview-live-format.cjs'),fixed=require('../lib/interview-fixed-voice.cjs');
const {FollowupPreparation}=require('../lib/interview-live-preparation.cjs');
const {fixture}=require('./helpers/interview-fixed-voice-db.cjs');
const actor={type:'student',id:'ip-a',testApp:true,mixed15:true,focused12:true,questionsComplete:true,noAnswerSeconds:4,jobFollowupLimit:1};
const fixedActor={...actor,fixedVoiceTest:fixed.plan.id};
const server={type:'server',id:'single-followup-test'};
test('persisted job allowance limits both direct and prefetched context; personality and historical runs keep two',()=>{
 const run={session_format:'focused12',completion_policy:'questions_complete',job_followup_limit:1,questions:[{id:'job',category:'job',prompt:'직무 기본 질문'},{id:'personality',category:'personality',prompt:'인성 기본 질문'}]};
 const live={run,actor,index:0,followups:0,turns:[],current:{question:'직무 기본 질문',parentQuestionId:'job'},answer:'실제 합성 답변에서 기준을 확인했습니다.',startedAt:0};
 const preparation=new FollowupPreparation({now:()=>0});
 assert.equal(formats.followupLimit(live),1);assert.equal(preparation.plan(live,{}).context.remainingFollowups,1);
 live.followups=1;assert.equal(formats.remainingFollowups(live,0),0);assert.equal(preparation.plan(live,{}).context.remainingFollowups,0);
 live.followups=3;assert.equal(formats.remainingFollowups(live,0),0);
 live.index=1;live.followups=0;live.current={question:'인성 기본 질문',parentQuestionId:'personality'};
 assert.equal(formats.followupLimit(live),2);assert.equal(preparation.plan(live,{}).context.remainingFollowups,2);
 live.followups=1;assert.equal(formats.remainingFollowups(live,0),1);live.followups=2;assert.equal(formats.remainingFollowups(live,0),0);
 live.index=0;live.followups=0;run.job_followup_limit=null;assert.equal(formats.remainingFollowups(live,0),2);assert.equal(formats.format(run).maxFollowupsByCategory,undefined);
 run.job_followup_limit=1;delete run.completion_policy;assert.equal(formats.followupLimit(live),2);
});
test('new fixed script has one job probe and two personality probes; old script and no-answer jumps remain versioned',()=>{
 assert.deepEqual(fixed.basics.map(s=>s.id),['J1-M','J1-F1','J2-M','J2-F1','J3-M','J3-F1','P1-M','P1-F1','P1-F2','P2-M','P2-F1','P2-F2']);
 const older={test_scenario_version:fixed.previousVersionHash};assert.equal(fixed.basicsFor(older).length,15);assert.equal(fixed.metadata(older).versionHash,fixed.previousVersionHash);
 assert.equal(fixed.nextMainCursor(0),2);assert.equal(fixed.nextMainCursor(1),2);assert.equal(fixed.nextMainCursor(4),6);assert.equal(fixed.nextMainCursor(6),9);assert.equal(fixed.nextMainCursor(11),12);
 assert.equal(fixed.nextMainCursor(0,older),3);assert.equal(fixed.step(2,0,older).id,'J1-F2');assert.equal(fixed.step(2,0).id,'J2-M');
 assert.equal(fixed.metadata().plannedQuestions,12);assert.deepEqual(fixed.metadata().maxFollowupsByCategory,{job:1,personality:2});
});
test('only the authenticated test-app server signs the new allowance; a request body cannot choose its own limit',async()=>{
 const secret='s'.repeat(64),sdp='v=0 synthetic';let calls=0;
 const handler=require('../api/interview-live').createHandler({requireMockAccess:async()=>{},config:{enabled:true,configured:true,transport:'vercel',secret,focused12:true},authenticateWeb:async()=>({id:'ip-a'}),invoke:async()=>{calls++;return{ok:true,ready:true};}});
 const request=async(body,testApp)=>{let status,data;await handler({method:'POST',headers:{host:'localhost',...(testApp?{'x-interview-test-app':'1'}:{})},body},{setHeader(){},status(n){status=n;return this;},json(d){data=d;}});return{status,data};};
 const body={action:'start',requestKey:randomUUID(),sdp,clientFormat:'focused12'};
 for(const testApp of [true,false]){
  const response=await request(body,testApp);assert.equal(response.status,200);
  const signed=require('../lib/interview-live-ticket').read(response.data.ticket,sdp,secret).actor;assert.equal(signed.jobFollowupLimit,testApp?1:undefined);
 }
 const before=calls;assert.equal((await request({...body,jobFollowupLimit:2},true)).status,400);assert.equal(calls,before);
});
test('full DB upgrade preserves active old runs and enforces new category limits with quota, ownership and private RPCs retained',async t=>{
 const oldFixedId=randomUUID(),oldRandomId=randomUUID(),q=fixed.plan.questions.map(v=>({id:v.id,prompt:v.sourcePrompt,revision:v.revision,category:v.category,fixedKey:v.key}));
 const {db,invoke}=await fixture({beforeMigration:async(db,file)=>{
  if(!file.endsWith('_interview_job_single_followup.sql'))return;
  for(const [id,format,scenario,version] of [[oldFixedId,'mixed15',fixed.plan.id,fixed.previousVersionHash],[oldRandomId,'focused12',null,null]])
   await db.query("insert into ip_live_runs(id,student_id,request_key,state,questions,turns,retain_until,session_format,completion_policy,conversation_started_at,test_scenario_id,test_scenario_version) values($1,$7,$2,'active',$3,'[]',now()+interval '1 day',$4,'questions_complete',now(),$5,$6)",[id,randomUUID(),JSON.stringify(q),format,scenario,version,id===oldFixedId?'ip-a':'ip-b']);
 }});t.after(()=>db.close());
 const get=async id=>(await db.query('select * from ip_live_runs where id=$1',[id])).rows[0];
 const save=(r,turns)=>invoke('save',server,{runId:r.id,turns,currentQuestion:'면접 종료'});
 const close=r=>invoke('closed',server,{runId:r.id,state:'completed',recordingState:'missing'});
 await t.test('old active policy and old fifteen-step fixed plan survive the migration without backfill',async()=>{
  const oldFixed=await get(oldFixedId),oldRandom=await get(oldRandomId);
  assert.equal(oldFixed.job_followup_limit,null);assert.equal(oldRandom.job_followup_limit,null);assert.equal(oldFixed.test_scenario_version,fixed.previousVersionHash);
  assert.equal(fixed.checked(oldFixed,fixedActor).version,'20261203.1');await invoke('fixed_test_authorize',fixedActor,{runId:oldFixedId});
  await save(oldFixed,fixed.basicsFor(oldFixed).map(s=>({...fixed.current(s),testScenarioVersion:fixed.previousVersionHash,answer:'기존 합성 답변입니다.',complete:true})));
  await close(oldFixed);assert.equal((await get(oldFixedId)).turns.length,15);assert.equal((await get(oldFixedId)).job_followup_limit,null);
  await invoke('get',{...actor,id:'ip-b'},{runId:oldRandomId});assert.equal((await get(oldRandomId)).job_followup_limit,null);
  await invoke('closed',server,{runId:oldRandomId,state:'interrupted',recordingState:'missing'});
 });
 const reserve=async a=>{const {run}=await invoke('reserve',a,{requestKey:randomUUID()});await invoke('activate',server,{runId:run.id,providerId:'synthetic'});await invoke('begin_clock',server,{runId:run.id});return get(run.id);};
 await t.test('old workers continue reserving the previous script and allowance across deployment and rollback',async()=>{
  const oldActor={...fixedActor};delete oldActor.jobFollowupLimit;
  assert.equal((await invoke('fixed_test_available',oldActor)).testScenario.versionHash,fixed.previousVersionHash);
  const ready=await invoke('ready',oldActor);assert.equal(ready.format.maxFollowupsByCategory,undefined);
  const r=await reserve(oldActor);assert.equal(r.job_followup_limit,null);assert.equal(r.test_scenario_version,fixed.previousVersionHash);
  await save(r,fixed.basicsFor(r).map(s=>({...fixed.current(s),testScenarioVersion:r.test_scenario_version,answer:'기존 서버 합성 답변입니다.',complete:true})));await close(r);
  assert.equal((await get(r.id)).turns.length,15);
 });
 await t.test('new fixed mode advertises matching twelve-step metadata and rejects a second job follow-up',async()=>{
  assert.equal((await invoke('fixed_test_available',fixedActor)).testScenario.versionHash,fixed.versionHash);
  const before=await invoke('quota',fixedActor),r=await reserve(fixedActor);assert.equal(r.job_followup_limit,1);assert.deepEqual(await invoke('quota',fixedActor),before);
  const oldSteps=fixed.basicsFor({test_scenario_version:fixed.previousVersionHash});
  await save(r,oldSteps.map(s=>({...fixed.current(s),testScenarioVersion:fixed.versionHash,answer:'새 합성 답변입니다.',complete:true})));
  await assert.rejects(close(r),/planned_questions_required/);
  const turns=fixed.basics.map(s=>({...fixed.current(s),testScenarioVersion:fixed.versionHash,answer:'새 합성 답변입니다.',complete:true}));await save(r,turns);await close(r);
  const stored=(await invoke('get',fixedActor,{runId:r.id})).run;assert.equal(stored.state,'completed');assert.equal(stored.turns.length,12);assert.equal(stored.job_followup_limit,1);
 });
 await t.test('new random completion also rejects a second job probe and preserves the saved answer after correction',async()=>{
  const r=await reserve(actor);assert.equal(r.job_followup_limit,1);assert.equal(r.questions[0].category,'job');
  const mains=r.questions.map(q=>({kind:'initial',parentQuestionId:q.id,question:q.prompt,answer:'저장할 실제 합성 답변입니다.',complete:true}));
  const probe=i=>({kind:'followup',parentQuestionId:r.questions[0].id,question:'근거 확인 '+i,answer:'추가 합성 답변입니다.',complete:true});
  await save(r,[...mains,probe(1),probe(2)]);await assert.rejects(close(r),/planned_questions_required/);
  await save(r,[...mains,probe(1)]);await close(r);assert.equal((await get(r.id)).turns[0].answer,mains[0].answer);
  await assert.rejects(invoke('get',{...actor,id:'ip-b'},{runId:r.id}),/forbidden|not_found/);
 });
 await t.test('ordinary reservations, constraint and RPC ACL remain unchanged',async()=>{
  const {run}=await invoke('reserve',{type:'student',id:'ip-b',testApp:true,mixed15:true},{requestKey:randomUUID()});assert.equal(run.job_followup_limit,null);
  await assert.rejects(db.query('update ip_live_runs set job_followup_limit=2 where id=$1',[run.id]),/job_followup_limit/);
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(invoke('ready',actor),/permission denied/);await db.exec('reset role');}
  const f=(await db.query("select prosecdef from pg_proc where oid='ip_live_service(text,jsonb,jsonb)'::regprocedure")).rows[0];assert.equal(f.prosecdef,false);
 });
});
