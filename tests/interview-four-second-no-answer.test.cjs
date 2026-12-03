'use strict';
const {acknowledgeInput,spokenContent,spokenCommands}=require('./helpers/interview-live-transport.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {LiveEngine}=require('../lib/interview-live-engine');
const formats=require('../lib/interview-live-format.cjs'),fixed=require('../lib/interview-fixed-voice.cjs');
const {speech}=require('./helpers/interview-pcm.cjs');
const {fixture:databaseFixture}=require('./helpers/interview-fixed-voice-db.cjs');

let externalCalls=0;
const originalFetch=global.fetch;
test.before(()=>{global.fetch=async()=>{externalCalls++;throw Error('External requests are forbidden in this timing regression');};});
test.afterEach(()=>assert.equal(externalCalls,0,'These tests must not call a model or production service'));
test.after(()=>{global.fetch=originalFetch;});

async function fixture(t,{fixedMode=true,noAnswerSeconds=4,marked=true}={}){
 let now=1000000,onEvent;
 const epoch=now,messages=[],states=[],saved=[],generated=[];
 const actor={type:'student',id:'synthetic-four-second',testApp:true,mixed15:true,questionsComplete:true,noAnswerSeconds:4,
  ...(fixedMode?{fixedVoiceTest:fixed.plan.id}:{focused12:true})};
 const run={id:randomUUID(),session_format:fixedMode?'mixed15':'focused12',no_answer_seconds:noAnswerSeconds,
  ...(marked?{completion_policy:'questions_complete'}:{}),
  ...(fixedMode?{test_scenario_id:fixed.plan.id,test_scenario_version:fixed.versionHash}:{}),
  questions:fixed.plan.questions.map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:q.category}))};
 const engine=new LiveEngine({now:()=>now,optimizeFollowups:false,invoke:async(action,_actor,body)=>{
  if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:new Date(now+(fixedMode?1200000:900000)).toISOString()};
  if(action==='save')saved.push(structuredClone(body));
  return {run};
 },provider:{create:async()=>({id:'live_synthetic',sdp:'answer'}),attach:async(_id,callback)=>{
  onEvent=callback;return {send:event=>{messages.push({...event,at:now});acknowledgeInput(event,onEvent);if(event.type==='session.close')onEvent({type:'session.closed'});},destroy(){}};
 },followup:async context=>{
  assert(!fixedMode,'Fixed test mode must not generate adaptive follow-ups');generated.push(structuredClone(context));
  return {turnComplete:true,ask:true,question:'그 판단의 근거를 조금 더 설명해 주시겠습니까?',evidence:'판단'};
 }},recorder:()=>({sizes:{input:0},append(channel,data){if(channel==='input')this.sizes.input+=Buffer.byteLength(data,'base64');},close(){}}),
 storage:{upload:async()=>{}},cleanup(){}});
 engine.onState=(_id,event)=>states.push({...event,at:now});
 const start=await engine.start(actor,{requestKey:randomUUID(),sdp:'v=0'}),live=engine.sessions.get(start.runId);
 await engine.command(actor,{action:'begin',runId:start.runId});
 t.after(()=>engine.finish(live,'interrupted'));
 const f={engine,live,run,actor,start,messages,states,saved,generated,epoch,clock:value=>{now=value;},get now(){return now;},
  event:event=>onEvent({...event,event_id:randomUUID()}),
  async pulse(value=now){now=value;await engine.pulseFocused(live);await live.autoAdvancePromise;},
  question(duration=1500){
   const asked=now;
   f.event({type:'session.output_transcript.delta',delta:live.current.expectedQuestion||live.current.question,start_ms:asked-epoch,end_ms:asked-epoch+duration});
   f.event({type:'session.output_audio.delta',delta:speech(duration),start_ms:asked-epoch});
   assert(live.focus.audioEndAt>asked,'The deadline must follow real PCM duration');
   return {asked,audibleEnd:live.focus.audioEndAt};
  },
  pcm(duration=100,amplitude=220){f.event({type:'session.input_audio.append',audio:speech(duration,amplitude)});},
  transcript(text,startAt=now-100,endAt=now){f.event({type:'session.input_transcript.delta',delta:text,start_ms:startAt-epoch,end_ms:endAt-epoch});},
  answer(text='제 판단은 위치와 식별 정보를 다시 확인하는 것입니다.'){
   f.transcript(text);f.pcm();
  }
 };
 return f;
}
const notices=f=>spokenCommands(f.messages).filter(e=>e.content.startsWith('답변이 없으면 다음 질문으로 넘어가겠습니다.'));
function assertNoAnswerNextMain(f,wait){
 assert.equal(f.live.turns.length,1);const turn=f.live.turns[0];
 assert.equal(turn.answer,'');assert.equal(turn.complete,true);assert.equal(turn.completionReason,'no_answer');
 assert.equal(turn.questionDelivered,true);assert.equal(turn.noAnswerWaitSeconds,wait);
 assert.equal(f.live.index,1);assert.equal(f.live.current.kind,'initial');assert.equal(f.live.followups,0);
 if(fixed.fixed(f.run))assert.equal(f.live.fixedCursor,3);
 assert.equal(notices(f).length,1);assert.equal(f.generated.length,0);
 assert(notices(f)[0].content.endsWith(f.live.current.expectedQuestion||f.live.current.question),'Notice and the next main question are one utterance');
}

for(const fixedMode of [true,false]){
 const mode=fixedMode?'fixed':'adaptive random';
 test(`${mode}: a new run waits 3999ms after audible question end, then advances once at 4000ms`,async t=>{
  const f=await fixture(t,{fixedMode}),q=f.question(10000);
  await f.pulse(q.asked+4000);assert.equal(f.live.turns.length,0,'Question playback time is not answer-start waiting time');
  await f.pulse(q.audibleEnd+600);assert.equal(f.live.focus.answerStartedAt,q.audibleEnd);
  await f.pulse(q.audibleEnd+3999);assert.equal(f.live.turns.length,0);assert.equal(notices(f).length,0);
  await f.pulse(q.audibleEnd+4000);assertNoAnswerNextMain(f,4);
  await f.pulse(q.audibleEnd+4000);await f.pulse(q.audibleEnd+8000);
  assert.equal(f.live.turns.length,1,'A new main question needs its own delivered audio');assert.equal(notices(f).length,1);
 });

 test(`${mode}: real microphone speech before four seconds protects ASR arriving near the eight-second grace boundary`,async t=>{
  const f=await fixture(t,{fixedMode}),q=f.question();await f.pulse(q.audibleEnd+600);
  f.clock(q.audibleEnd+3900);f.pcm();const voiceStart=f.live.focus.pendingVoiceAt;
  assert(voiceStart>=q.audibleEnd&&voiceStart<q.audibleEnd+4000);
  await f.pulse(q.audibleEnd+4000);assert.equal(f.live.turns.length,0);
  await f.pulse(voiceStart+7899);assert.equal(f.live.turns.length,0);
  const asrAt=voiceStart+7900,answer='늦게 인식되었지만 제 판단은 식별 정보를 확인하는 것입니다.';
  f.clock(asrAt);f.transcript(answer,q.audibleEnd+3800,q.audibleEnd+3900);
  await f.pulse(voiceStart+8000);assert.equal(f.live.turns.length,0,'A valid late transcript ends no-answer handling');
  await f.pulse(asrAt+1999);assert.equal(f.live.turns.length,0);
  await f.pulse(asrAt+2000);assert.equal(f.live.turns.length,1);assert.equal(f.live.turns[0].answer,answer);
  assert.notEqual(f.live.turns[0].completionReason,'no_answer');assert.equal(notices(f).length,0);
 });

 test(`${mode}: untranscribed microphone noise gets at most eight seconds of protection`,async t=>{
  const f=await fixture(t,{fixedMode}),q=f.question();await f.pulse(q.audibleEnd+600);
  f.clock(q.audibleEnd+3900);f.pcm();const voiceStart=f.live.focus.pendingVoiceAt;
  await f.pulse(q.audibleEnd+4000);assert.equal(f.live.turns.length,0);
  await f.pulse(voiceStart+7999);assert.equal(f.live.turns.length,0);
  await f.pulse(voiceStart+8000);assert.equal(f.live.turns.length,1);
  assert.equal(f.live.turns[0].completionReason,'no_answer');assert.equal(f.live.turns[0].noAnswerDetection,'untranscribed_voice_timeout');
  assert.equal(f.live.index,1);assert.equal(f.generated.length,0);assert.equal(notices(f).length,1);
 });

 test(`${mode}: overlapping PCM and recognized question echo cannot cancel the four-second deadline`,async t=>{
  const f=await fixture(t,{fixedMode}),q=f.question();
  f.clock(q.asked+500);f.pcm();assert.equal(f.live.focus.pendingVoiceAt,null,'PCM during interviewer speech is not a candidate start');
  await f.pulse(q.audibleEnd+600);
  f.clock(q.audibleEnd+900);f.pcm();f.transcript(f.live.current.expectedQuestion||f.live.current.question,q.audibleEnd+800,q.audibleEnd+900);
  assert.equal(f.live.focus.pendingVoiceAt,null,'Canonical question echo cannot extend the ASR grace');assert.equal(f.live.answer,'');
  await f.pulse(q.audibleEnd+3999);assert.equal(f.live.turns.length,0);
  await f.pulse(q.audibleEnd+4000);assertNoAnswerNextMain(f,4);
 });

 test(`${mode}: a real answer still gets exactly two quiet seconds and one acknowledgment before its follow-up`,async t=>{
  const f=await fixture(t,{fixedMode}),q=f.question();await f.pulse(q.audibleEnd+600);
  const answerAt=q.audibleEnd+3900;f.clock(answerAt);f.answer();
  await f.pulse(answerAt+1999);assert.equal(f.live.turns.length,0);
  assert(f.states.some(s=>s.type==='interview.answer_state'&&s.phase==='countdown'&&s.remainingSeconds===1));
  await f.pulse(answerAt+2000);assert.equal(f.live.turns.length,1);assert.equal(f.live.current.kind,'followup');
  assert.equal(f.live.index,0);assert.equal(f.live.followups,1);assert.equal(notices(f).length,0);
  const next=spokenCommands(f.messages).at(-1);
  assert.equal(next.content,'네, 알겠습니다. '+f.live.current.question);
  if(fixedMode){assert.equal(f.live.fixedCursor,1);assert.equal(f.generated.length,0);}
  else{assert.equal(f.generated.length,1);assert.match(f.generated[0].answer,/제 판단/);assert.equal(f.live.current.evidence,'판단');}
 });

 for(const stored of [null,2])test(`${mode}: stored ${stored===null?'historical NULL':'two-second'} run ignores the new caller default and retains 1999/2000ms`,async t=>{
  const f=await fixture(t,{fixedMode,noAnswerSeconds:stored}),q=f.question();await f.pulse(q.audibleEnd+600);
  assert.equal(f.start.format.noAnswerSeconds,2);if(fixedMode)assert.equal(f.start.testScenario.noAnswerSeconds,2);
  await f.pulse(q.audibleEnd+1999);assert.equal(f.live.turns.length,0);
  await f.pulse(q.audibleEnd+2000);assertNoAnswerNextMain(f,2);
 });
}

test('an unmarked focused session retains its existing silence behavior even if a caller or stray value says four',async t=>{
 const f=await fixture(t,{fixedMode:false,marked:false}),q=f.question();await f.pulse(q.audibleEnd+600);
 await f.pulse(q.audibleEnd+4000);await f.pulse(q.audibleEnd+10000);
 assert.equal(f.live.turns.length,0);assert.equal(notices(f).length,0);assert.equal(f.start.format.noAnswerSeconds,undefined);
 assert.equal(formats.answerQuietMs(f.run),4000);
 for(const run of [{session_format:'mixed15',no_answer_seconds:4},{session_format:'legacy',no_answer_seconds:4}]){
  assert.equal(formats.noAnswerSeconds(run),null);assert.equal(formats.format(run).noAnswerSeconds,undefined);assert.equal(formats.answerQuietMs(run),4000);
 }
});

const server={type:'server',id:'live-worker'};
function sqlActor(fixedMode){return {type:'student',id:'ip-a',testApp:true,mixed15:true,questionsComplete:true,noAnswerSeconds:4,
 ...(fixedMode?{fixedVoiceTest:fixed.plan.id}:{focused12:true})};}
async function reserve(invoke,actor,requestKey=randomUUID()){
 const {run}=await invoke('reserve',actor,{requestKey});
 await invoke('activate',server,{runId:run.id,providerId:'live_synthetic'});await invoke('begin_clock',server,{runId:run.id});
 await invoke('consume_attempt',server,{runId:run.id});return run;
}
function blankMainTurns(run,wait){
 const steps=run.test_scenario_id?fixed.basics.filter(s=>s.kind==='initial').map(s=>({...fixed.current({...s,cycle:0}),testScenarioVersion:run.test_scenario_version})):
  run.questions.map(q=>({kind:'initial',parentQuestionId:q.id,question:q.prompt}));
 return steps.map(s=>({...s,answer:'',complete:true,completionReason:'no_answer',questionDelivered:true,noAnswerWaitSeconds:wait,noAnswerDetection:'silence'}));
}

for(const fixedMode of [true,false])test(`SQL ${fixedMode?'fixed':'random'}: persisted 4/2/NULL guards reject short waits while preserving old saved results and unsafe-retry protection`,async t=>{
 const {db,invoke}=await databaseFixture();t.after(()=>db.close());const actor=sqlActor(fixedMode);
 const save=(run,turns)=>invoke('save',server,{runId:run.id,turns,currentQuestion:'면접 종료'});
 const close=run=>invoke('closed',server,{runId:run.id,state:'completed',recordingState:'missing'});
 for(const stored of [4,2,null]){
  const run=await reserve(invoke,actor);assert.equal(run.no_answer_seconds,4);
  if(stored!==4)await db.query('update ip_live_runs set no_answer_seconds=$1 where id=$2',[stored,run.id]);
  const seconds=stored??2,turns=blankMainTurns(run,seconds);
  await save(run,turns.map((turn,i)=>i===2?{...turn,noAnswerWaitSeconds:seconds-.001}:turn));
  await assert.rejects(close(run),/planned_questions_required/);
  await save(run,turns.map((turn,i)=>i===3?{...turn,questionDelivered:false}:turn));
  await assert.rejects(close(run),/planned_questions_required/);
  await save(run,turns);await close(run);
  const row=(await db.query('select state,no_answer_seconds,turns from ip_live_runs where id=$1',[run.id])).rows[0];
  assert.equal(row.state,'completed');assert.equal(row.no_answer_seconds,stored);assert.deepEqual(row.turns,turns);
  const result=await invoke('get',actor,{runId:run.id});assert.equal(result.run.no_answer_seconds,stored);
  await close(run);assert.deepEqual((await db.query('select turns from ip_live_runs where id=$1',[run.id])).rows[0].turns,turns,'Historical reads and repeated close preserve the saved evidence');
 }
 const oldActor={...actor};delete oldActor.noAnswerSeconds;
 const requestKey=randomUUID(),old=await reserve(invoke,oldActor,requestKey);assert.equal(old.no_answer_seconds,null);
 await assert.rejects(invoke('reserve',actor,{requestKey}),/unsafe_retry/);
 for(const action of ['get','heartbeat'])await invoke(action,actor,{runId:old.id});await invoke('ready',actor);
 assert.equal((await db.query('select no_answer_seconds from ip_live_runs where id=$1',[old.id])).rows[0].no_answer_seconds,null,'New clients/status reads cannot upgrade an already reserved two-second run');
 await save(old,blankMainTurns(old,2));await close(old);
 await assert.rejects(db.query('update ip_live_runs set no_answer_seconds=3 where id=$1',[old.id]),/check constraint/);
});
