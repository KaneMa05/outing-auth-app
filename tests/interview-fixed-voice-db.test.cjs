'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const fixed=require('../lib/interview-fixed-voice.cjs'),{fixture}=require('./helpers/interview-fixed-voice-db.cjs');
const {LiveEngine,SERVER}=require('../lib/interview-live-engine');
const {createCloudStorage,createCloudRecorder}=require('../lib/interview-live-cloud-storage');
const {speech}=require('./helpers/interview-pcm.cjs');
const {acknowledgeInput}=require('./helpers/interview-live-transport.cjs');
const actor={type:'student',id:'ip-a',testApp:true,mixed15:true,fixedVoiceTest:fixed.plan.id,questionsComplete:true,jobFollowupLimit:1};
test('full migration DB fixed gate, deterministic reservation, source invalidation, quota and private recording/result round trip',async t=>{
 const {db,invoke}=await fixture();t.after(()=>db.close());
 await t.test('ordinary mock-enabled account and forged flags cannot access fixed mode; real random order stays unchanged',async()=>{
  assert.equal((await invoke('fixed_test_available',actor)).available,true);
  for(const a of [{...actor,id:'ip-b'},{...actor,testApp:false},{...actor,mixed15:false},{...actor,type:'admin'}]){
   assert.equal((await invoke('fixed_test_available',a)).available,false);await assert.rejects(invoke('reserve',a,{requestKey:randomUUID()}),/forbidden/);
  }
  const normal={type:'student',id:'ip-b',testApp:true,mixed15:true};const {run}=await invoke('reserve',normal,{requestKey:randomUUID()});
  assert.equal(run.test_scenario_id,null);assert.deepEqual(run.questions.map(q=>q.category),['personality','job','personality','job','job']);
  await invoke('closed',SERVER,{runId:run.id,state:'interrupted',recordingState:'missing'});
 });
 await t.test('question publication, revision, reference answer and enrollment fail closed without random substitution',async()=>{
  const q=fixed.plan.questions[0];
  for(const change of ["status='draft'","revision=revision+1","prompt=prompt||'changed'"]){
   await db.exec('begin');await db.query('update ip_questions set '+change+' where id=$1',[q.id]);
   assert.equal((await invoke('fixed_test_available',actor)).available,false);await assert.rejects(invoke('reserve',actor,{requestKey:randomUUID()}),/fixed_test_source_changed/);await db.exec('rollback');
  }
  await db.exec('begin');await db.query("update ip_question_examples set answer=answer||' changed' where question_id=$1",[q.id]);assert.equal((await invoke('fixed_test_available',actor)).available,false);await db.exec('rollback');
  await db.exec("update ip_members set mock_test_enabled=false where student_id='ip-a'");assert.equal((await invoke('fixed_test_available',actor)).available,false);await db.exec("update ip_members set mock_test_enabled=true where student_id='ip-a'");
 });
 let recordId;
 await t.test('fixed reservations repeat identically, charge once only at begin and reject completion before planned questions finish',async()=>{
  for(let i=0;i<2;i++){
   const {run}=await invoke('reserve',actor,{requestKey:randomUUID()});assert.equal(run.session_format,'mixed15');assert.equal(run.test_scenario_version,fixed.versionHash);assert.deepEqual(run.questions.map(q=>q.id),fixed.plan.questions.map(q=>q.id));
   assert.equal((await invoke('quota',actor)).remainingTotal,10-i);await invoke('activate',SERVER,{runId:run.id,providerId:'synthetic'});
   await invoke('begin_clock',SERVER,{runId:run.id});const first=await invoke('consume_attempt',SERVER,{runId:run.id}),again=await invoke('consume_attempt',SERVER,{runId:run.id});assert.deepEqual(first,again);assert.equal(first.remainingTotal,9-i);
   await invoke('fixed_test_authorize',actor,{runId:run.id});
   await assert.rejects(invoke('closed',SERVER,{runId:run.id,state:'completed',recordingState:'missing'}),/planned_questions_required/);
   await assert.rejects(db.query('update ip_live_runs set test_scenario_version=null where id=$1',[run.id]),/ip_live_test_scenario_pair/);
   await invoke('closed',SERVER,{runId:run.id,state:'interrupted',recordingState:'missing'});
  }
 });
 await t.test('actual engine PCM/transcript save, private WAV finalization, list/get metadata and ownership survive reconstruction',async()=>{
  const objects=new Map();const storage=createCloudStorage({url:'https://local.invalid',key:'synthetic',fetchImpl:async(url,o)=>{
   const key=new URL(url).pathname.replace(/^\/storage\/v1\/object\/(authenticated\/)?interview-live\//,'');
   if(o.method==='POST'){objects.set(key,Buffer.from(o.body));return Response.json({});}
   return objects.has(key)?new Response(objects.get(key)):Response.json({},{status:404});
  }});
  let event,now=Date.now();const recorders=new Map();
  const engine=new LiveEngine({invoke,now:()=>now,provider:{create:async()=>({id:'synthetic',sdp:'v=0'}),attach:async(id,cb)=>{event=cb;return {send:e=>{acknowledgeInput(e,cb);if(e.type==='session.close')cb({type:'session.closed'});},destroy(){}};},followup:async()=>assert.fail('No adaptive inference')},recorder:(_,id)=>{const rec=createCloudRecorder(storage,id);recorders.set(id,rec);return rec;},cleanup(){},storage:{upload:async id=>recorders.get(id).finalize()}});
  const start=await engine.start(actor,{requestKey:randomUUID(),sdp:'v=0'});recordId=start.runId;await engine.command(actor,{action:'begin',runId:recordId});
  const live=engine.sessions.get(recordId),pcm=Buffer.alloc(48000,7);
  event({type:'session.output_transcript.delta',delta:live.current.expectedQuestion||live.current.question,start_ms:0,end_ms:100});event({type:'session.output_audio.delta',delta:speech(),start_ms:0,end_ms:100});now+=700;await engine.pulseFocused(live);
  event({type:'session.input_audio.append',audio:pcm.toString('base64')});event({type:'session.input_transcript.delta',delta:'합성 음성 저장 검증용 자막입니다.'});
  await engine.finish(live,'interrupted');
  const saved=(await invoke('get',actor,{runId:recordId})).run;assert.equal(saved.state,'interrupted');assert.equal(saved.recording_state,'ready');assert.equal(saved.turns[0].answer,'합성 음성 저장 검증용 자막입니다.');assert(saved.turns[0].fixedQuestionMatched);assert.equal(saved.turns[0].audioEndBytes,pcm.length);
  assert((await storage.get(recordId,'input.wav')).equals(pcm));const wav=objects.get(recordId+'/input.wav');assert.equal(wav.toString('ascii',0,4),'RIFF');
  assert.equal((await invoke('list',actor,{page:0})).runs.find(r=>r.id===recordId).test_scenario_id,fixed.plan.id);
  await assert.rejects(invoke('get',{...actor,id:'ip-b'},{runId:recordId}),/forbidden|not_found/);
 });
 await t.test('a completed full scenario is read back before fifteen minutes with its saved test metadata and result report',async()=>{
  const {run}=await invoke('reserve',actor,{requestKey:randomUUID()});await invoke('activate',SERVER,{runId:run.id,providerId:'synthetic'});await invoke('begin_clock',SERVER,{runId:run.id});await invoke('consume_attempt',SERVER,{runId:run.id});
  await invoke('save',SERVER,{runId:run.id,turns:fixed.basics.map(s=>({...fixed.current(s),testScenarioVersion:fixed.versionHash,questionDelivered:true,answer:'합성 검증 답변',complete:true})),currentQuestion:'면접 종료'});
  await invoke('closed',SERVER,{runId:run.id,state:'completed',recordingState:'missing'});const saved=(await invoke('get',actor,{runId:run.id})).run;
  assert.equal(saved.state,'completed');assert.equal(saved.turns.length,12);assert.equal(saved.test_scenario_id,fixed.plan.id);assert(saved.result_report);
 });
 await t.test('ten attempt cap remains and SQL browser roles cannot invoke the mode or private helpers',async()=>{
  for(let i=4;i<10;i++){const {run}=await invoke('reserve',actor,{requestKey:randomUUID()});await invoke('activate',SERVER,{runId:run.id,providerId:'synthetic'});await invoke('consume_attempt',SERVER,{runId:run.id});await invoke('closed',SERVER,{runId:run.id,state:'interrupted',recordingState:'missing'});}
  assert.equal((await invoke('quota',actor)).remainingTotal,0);await assert.rejects(invoke('reserve',actor,{requestKey:randomUUID()}),/attempt_limit/);
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(invoke('fixed_test_available',actor),/permission denied/);await assert.rejects(db.query('select ip_live_fixed_voice_questions($1)',[actor]),/permission denied/);await db.exec('reset role');}
 });
});
