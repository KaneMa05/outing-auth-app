'use strict';
const {acknowledgeInput,spokenContent,spokenCommands}=require('./helpers/interview-live-transport.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {LiveEngine}=require('../lib/interview-live-engine');
const fixed=require('../lib/interview-fixed-voice.cjs');
const {speech}=require('./helpers/interview-pcm.cjs');

async function fixture(t,{fixedMode=true,seconds=4,marked=true}={}){
 let now=1000000,receive;
 const epoch=now,states=[],messages=[],generated=[],saved=[];
 const actor={type:'student',id:'synthetic-segmented-question',testApp:true,mixed15:true,questionsComplete:true,noAnswerSeconds:4,
  ...(fixedMode?{fixedVoiceTest:fixed.plan.id}:{focused12:true})};
 const run={id:randomUUID(),session_format:fixedMode?'mixed15':'focused12',...(marked?{completion_policy:'questions_complete'}:{}),no_answer_seconds:seconds,
  ...(fixedMode?{test_scenario_id:fixed.plan.id,test_scenario_version:fixed.versionHash}:{}),
  questions:fixed.plan.questions.map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:q.category}))};
 const engine=new LiveEngine({now:()=>now,optimizeFollowups:false,invoke:async(action,_actor,body)=>{
  if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:new Date(now+1200000).toISOString()};
  if(action==='save')saved.push(structuredClone(body));return {run};
 },provider:{create:async()=>({id:'live_synthetic',sdp:'answer'}),attach:async(_id,callback)=>{
  receive=callback;return {send:event=>{messages.push({...event,at:now-epoch});acknowledgeInput(event,receive);if(event.type==='session.close')receive({type:'session.closed'});},destroy(){}};
 },followup:async context=>{generated.push(structuredClone(context));return {turnComplete:true,ask:true,question:'그 판단의 근거를 설명해 주시겠습니까?',evidence:'판단'};}},
 recorder:()=>({sizes:{input:0},append(channel,data){if(channel==='input')this.sizes.input+=Buffer.byteLength(data,'base64');},close(){}}),
 storage:{upload:async()=>{}},cleanup(){}});
 engine.onState=(_id,event)=>states.push({...event,at:now-epoch});
 const result=await engine.start(actor,{requestKey:randomUUID(),sdp:'v=0'}),live=engine.sessions.get(result.runId);
 await engine.command(actor,{action:'begin',runId:result.runId});t.after(()=>engine.finish(live,'interrupted'));
 const f={engine,live,epoch,states,messages,generated,saved,clock:ms=>{now=epoch+ms;},get now(){return now-epoch;},
  event:event=>receive({...event,event_id:randomUUID()}),
  async pulse(ms){now=epoch+ms;await engine.pulseFocused(live);await live.autoAdvancePromise;},
  pcm(ms=100,amplitude=220){f.event({type:'session.input_audio.append',audio:speech(ms,amplitude)});},
  transcript(answer,startMs,endMs){f.event({type:'session.input_transcript.delta',delta:answer,start_ms:startMs,end_ms:endMs});},
  firstChunk(){f.event({type:'session.output_transcript.delta',delta:live.current.expectedQuestion||live.current.question,start_ms:0,end_ms:100});f.event({type:'session.output_audio.delta',delta:speech(100),start_ms:0});},
  remainingChunks(){for(let ms=1000;ms<=7000;ms+=1000){f.clock(ms);f.event({type:'session.output_audio.delta',delta:speech(1000),start_ms:ms});}}
 };
 return f;
}

for(const fixedMode of [true,false]){
 const mode=fixedMode?'fixed':'random';
 for(const seconds of [4,2,null])test(`${mode}: segmented question audio after untranscribed microphone activity retains stored ${seconds??'historical two'}-second start wait`,async t=>{
  const f=await fixture(t,{fixedMode,seconds});f.firstChunk();await f.pulse(800);
  assert.equal(f.live.focus.waiting,false,'The early quiet gap initially looks like a completed question');
  f.clock(900);f.pcm();assert.equal(f.live.focus.hasStudentSpeech,true);assert.equal(f.live.answer,'');
  f.remainingChunks();
  assert.equal(f.live.focus.audioEndAt-f.epoch,8000,'Every subsequent question chunk must extend the question boundary despite pending untranscribed input');
  assert.equal(f.live.focus.pendingVoiceAt,null,'Microphone activity now overlapping the extended question is not a post-question ASR grace');
  await f.pulse(8600);assert.equal(f.live.focus.answerStartedAt-f.epoch,8000);
  const wait=(seconds??2)*1000;
  await f.pulse(8000+wait-1);assert.equal(f.live.turns.length,0,'No answer can be skipped one millisecond before the stored wait');
  await f.pulse(8000+wait);assert.equal(f.live.turns.length,1);assert.equal(f.live.turns[0].completionReason,'no_answer');
  assert.equal(f.live.turns[0].noAnswerWaitSeconds,seconds??2);assert.equal(f.live.index,1);assert.equal(f.live.current.kind,'initial');
  assert.equal(f.generated.length,0,'No answer does not generate a follow-up');
 });

 test(`${mode}: late ASR for fresh speech after the final segmented question chunk is accepted and gets the unchanged two-second answer quiet`,async t=>{
  const f=await fixture(t,{fixedMode});f.firstChunk();await f.pulse(800);f.clock(900);f.pcm();f.remainingChunks();await f.pulse(8600);
  f.clock(11900);f.pcm();const pending=f.live.focus.pendingVoiceAt;
  await f.pulse(12000);assert.equal(f.live.turns.length,0,'Fresh post-question voice protects the four-second boundary');
  await f.pulse(pending-f.epoch+7899);assert.equal(f.live.turns.length,0);
  const asrAt=pending-f.epoch+7900,answer='제 판단은 위치와 식별 정보를 다시 확인하는 것입니다.';
  f.clock(asrAt);f.transcript(answer,11800,11900);
  await f.pulse(asrAt+1999);assert.equal(f.live.turns.length,0);
  await f.pulse(asrAt+2000);assert.equal(f.live.turns.length,1);assert.equal(f.live.turns[0].answer,answer);
  assert.equal(f.live.current.kind,'followup');assert.equal(f.live.followups,1);
  const spoken=spokenCommands(f.messages).at(-1);
  assert.equal(spoken.content,'네, 알겠습니다. '+f.live.current.question);
  assert.equal(f.generated.length,fixedMode?0:1);
 });

 test(`${mode}: already transcribed genuine speech is not reopened or erased by unrelated later output PCM`,async t=>{
  const f=await fixture(t,{fixedMode});f.firstChunk();await f.pulse(800);
  f.clock(900);f.pcm();const answer='제 판단은 위치와 식별 정보를 다시 확인하는 것입니다.';f.transcript(answer,800,900);
  assert.equal(f.live.answer,answer);assert.equal(f.live.focus.waiting,false);
  f.clock(1000);f.event({type:'session.output_audio.delta',delta:speech(100),start_ms:1000});
  assert.equal(f.live.focus.waiting,false);assert.equal(f.live.answer,answer);
  await f.pulse(2899);assert.equal(f.live.turns.length,0);
  await f.pulse(2900);assert.equal(f.live.turns.length,1);assert.equal(f.live.turns[0].answer,answer);assert.equal(f.live.current.kind,'followup');
 });

 test(`${mode}: unmarked legacy controlled microphone handling does not acquire the new boundary or automatic no-answer policy`,async t=>{
  const f=await fixture(t,{fixedMode,marked:false});f.firstChunk();await f.pulse(800);
  f.clock(900);f.pcm(100,3000);assert.equal(f.live.focus.hasStudentSpeech,true);assert.equal(f.live.answer,'');
  f.remainingChunks();
  assert.equal(f.live.focus.audioEndAt-f.epoch,100,'The targeted repair does not rewrite unmarked legacy behavior');
  await f.pulse(9000);assert.equal(f.live.turns.length,0,'Legacy runs have no automatic unanswered-question skip');
 });
}
