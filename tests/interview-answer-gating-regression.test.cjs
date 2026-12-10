'use strict';
const {acknowledgeInput,spokenContent,spokenCommands}=require('./helpers/interview-live-transport.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {setTimeout:wait}=require('node:timers/promises');
const {LiveEngine}=require(process.env.INTERVIEW_ENGINE_UNDER_TEST||'../lib/interview-live-engine');
const fixed=require(process.env.INTERVIEW_FIXED_UNDER_TEST||'../lib/interview-fixed-voice.cjs');
const {speech}=require('./helpers/interview-pcm.cjs');

async function fixture(t,{fixedMode=true}={}){
 let now=1000000,onEvent,generated=0,priorAnswer;
 const epoch=now,messages=[],questions=[],saved=[];
 const actor={type:'student',id:'synthetic-long-session',testApp:true,mixed15:true,questionsComplete:true,
  ...(fixedMode?{fixedVoiceTest:fixed.plan.id}:{focused12:true})};
 const run={id:randomUUID(),session_format:fixedMode?'mixed15':'focused12',completion_policy:'questions_complete',
  deadline:new Date(now+(fixedMode?1200000:900000)).toISOString(),
  ...(fixedMode?{test_scenario_id:fixed.plan.id,test_scenario_version:fixed.versionHash}:{}),
  questions:fixed.plan.questions.map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:q.category}))};
 const engine=new LiveEngine({now:()=>now,optimizeFollowups:false,invoke:async(action,_actor,body)=>{
  if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:run.deadline};
  if(action==='save')saved.push(structuredClone(body));return {run};
 },provider:{create:async()=>({id:'live_synthetic',sdp:'answer'}),attach:async(_id,callback)=>{
  onEvent=callback;return {send:event=>{messages.push({...event,at:now});acknowledgeInput(event,onEvent);if(event.type==='session.close')onEvent({type:'session.closed'});},destroy(){}};
 },followup:async context=>{
  assert(!fixedMode,'Fixed mode must never generate adaptive questions');generated++;
  return context.remainingFollowups>0?{turnComplete:true,ask:true,question:`그 판단의 근거 ${generated}를 더 설명해 주시겠습니까?`,evidence:'판단'}:
   {turnComplete:true,ask:false,question:'',evidence:''};
 }},recorder:()=>({sizes:{input:0},append(channel,data){if(channel==='input')this.sizes.input+=Buffer.byteLength(data,'base64');},close(){}}),
 storage:{upload:async()=>{}},cleanup(){}});
 engine.onQuestion=(_id,question)=>questions.push({question,at:now});
 const start=await engine.start(actor,{requestKey:randomUUID(),sdp:'v=0'}),live=engine.sessions.get(start.runId);
 await engine.command(actor,{action:'begin',runId:start.runId});
 t.after(()=>engine.finish(live,'interrupted'));
 const f={engine,live,messages,questions,saved,epoch,event:event=>onEvent({...event,event_id:event.event_id||randomUUID()}),
  get now(){return now;},get generated(){return generated;},get priorAnswer(){return priorAnswer;},clock:value=>{now=value;},
  async pulse(value=now){now=value;await engine.pulseFocused(live);await live.autoAdvancePromise;},
  question(duration=100,{audioTimestamps=true,transcript=true}={}){const at=now;
   if(transcript)f.event({type:'session.output_transcript.delta',delta:live.current.expectedQuestion||live.current.question,start_ms:at-epoch,end_ms:at-epoch+duration});
   f.event({type:'session.output_audio.delta',delta:speech(duration),...(audioTimestamps?{start_ms:at-epoch,end_ms:at-epoch+duration}:{})});return at;},
  answer(text='제 판단은 위치와 식별 정보를 확인하고 절차대로 보고하는 것입니다.',amplitude=3000,duration=250){
   priorAnswer={text,start_ms:now-epoch-duration,end_ms:now-epoch};
   f.event({type:'session.input_transcript.delta',delta:text,start_ms:priorAnswer.start_ms,end_ms:priorAnswer.end_ms});
   f.event({type:'session.input_audio.append',audio:speech(duration,amplitude)});
  },
  async completedAnswer(){const at=f.question();await f.pulse(at+700);now=at+1000;f.answer();const turns=live.turns.length;
   await f.pulse(now+1999);assert.equal(live.turns.length,turns,'A real answer still gets its complete two-second quiet window');
   await f.pulse(now+1);assert.equal(live.turns.length,turns+1,'A fresh answer should advance once after two quiet seconds');
   assert.match(spokenCommands(f.messages).at(-1).content,/^네, 알겠습니다\.\s/u);
  }
 };
 return f;
}
function noAnswer(f,previousTurns){
 assert.equal(f.live.turns.length,previousTurns+1);
 const turn=f.live.turns.at(-1);
 assert.equal(turn.answer,'','Old/echoed text cannot be stored as a student answer');
 assert.equal(turn.completionReason,'no_answer');assert.equal(turn.complete,true);
 assert.equal(turn.questionDelivered,true);assert(turn.noAnswerWaitSeconds>=2);
 assert.equal(f.live.current.kind,'initial','Unanswered questions skip to the next main question');
}

for(const fixedMode of [true,false])test(`${fixedMode?'fixed':'random controlled'} later questions reject prior-answer fragments received during new question audio`,async t=>{
 const f=await fixture(t,{fixedMode});
 for(let i=0;i<(fixedMode?6:3);i++)await f.completedAnswer();
 const turns=f.live.turns.length,questionCount=f.questions.length,generated=f.generated,old={...f.priorAnswer};
 const askedAt=f.question(1000);
 // An old interval may be delivered late under a new event_id. It is not the
 // student's answer to the question that is currently being read aloud.
 f.clock(askedAt+100);f.event({type:'session.input_transcript.delta',delta:old.text,start_ms:old.start_ms,end_ms:old.end_ms});
 await f.pulse(askedAt+1700);
 await f.pulse(askedAt+2999);assert.equal(f.live.turns.length,turns,'A stale transcript must not trigger an answer transition before the start-wait expires');
 await f.pulse(askedAt+3000);noAnswer(f,turns);assert.equal(f.questions.length,questionCount+1);
 for(const offset of [7100,10100]){await f.pulse(askedAt+offset);assert.equal(f.live.turns.length,turns+1,'A fresh question needs its own delivered audio and start-wait deadline');}
 assert.equal(f.generated,generated,'Do not generate adaptive follow-ups for a delayed prior answer or no-answer timeout');
});

test('a delayed prior delegation cannot skip a later fixed question while its audio is still playing',async t=>{
 const f=await fixture(t);for(let i=0;i<6;i++)await f.completedAnswer();
 const turns=f.live.turns.length,questionCount=f.questions.length,old={...f.priorAnswer};
 const askedAt=f.question(10000);
 f.clock(askedAt+100);f.event({type:'session.input_transcript.delta',delta:old.text,start_ms:old.start_ms,end_ms:old.end_ms});
 f.clock(askedAt+5100);f.event({type:'session.delegation.created',offset_ms:old.end_ms,delegation:{id:'delayed-prior-answer',target:'client'}});
 await wait(20);await f.live.autoAdvancePromise;
 assert.equal(f.live.turns.length,turns,'A prior-answer delegation cannot finish an unplayed/unanswered question');
 assert.equal(f.questions.length,questionCount);
});

test('a fresh short answer after a later question audio ends is retained during its quiet tail and advances once',async t=>{
 const f=await fixture(t);for(let i=0;i<6;i++)await f.completedAnswer();
 const turns=f.live.turns.length,questionCount=f.questions.length,askedAt=f.question(1000);
 // Approximately .005 RMS, below the old .015 input-energy speech threshold.
 f.clock(askedAt+1100);f.answer('잘 모르겠습니다.',220,50);
 await f.pulse(askedAt+1700);
 await f.pulse(askedAt+3099);assert.equal(f.live.turns.length,turns);
 await f.pulse(askedAt+3100);assert.equal(f.live.turns.length,turns+1);assert.equal(f.questions.length,questionCount+1);
 assert.equal(f.live.turns.at(-1).answer,'잘 모르겠습니다.');
 await f.pulse(askedAt+10000);assert.equal(f.questions.length,questionCount+1,'The completed answer cannot be reused for another next question');
});

test('an ongoing random-mode answer retains its ninety-second limit after the student starts within two seconds',async t=>{
 const f=await fixture(t,{fixedMode:false}),askedAt=f.question(1000);
 await f.pulse(askedAt+1700);
 f.clock(askedAt+1800);f.answer('계속 이어서 설명하고 있습니다.');
 for(let offset=2800;offset<90000;offset+=1000){f.clock(askedAt+offset);f.event({type:'session.input_audio.append',audio:speech(100)});await f.pulse();}
 await f.pulse(askedAt+90000);assert.equal(f.live.turns.length,0,'The deadline starts after the question audio');
 await f.pulse(askedAt+91000);assert.equal(f.live.turns.length,1);assert.equal(f.questions.length,1);
 assert.equal(f.live.turns[0].completionReason,'answer_limit');assert.equal(f.live.turns[0].answer,'계속 이어서 설명하고 있습니다.');
 await f.pulse(askedAt+95000);assert.equal(f.questions.length,1,'A new question must not reuse the prior question deadline');
});

for(const transcriptDelay of [1300,1800])test(`a canonical question interval arriving at ${transcriptDelay}ms cannot promote overlapping microphone text into an answer`,async t=>{
 const f=await fixture(t);for(let i=0;i<6;i++)await f.completedAnswer();
 const turns=f.live.turns.length,questionCount=f.questions.length;
 // Reflected PCM need not carry start_ms/end_ms. Its canonical transcript can
 // arrive after microphone text, and even after the 600ms quiet-tail check.
 const askedAt=f.question(1000,{audioTimestamps:false,transcript:false});
 f.clock(askedAt+1100);f.event({type:'session.input_transcript.delta',delta:'마이크에 섞여 들어온 면접관의 질문입니다.',start_ms:askedAt-f.epoch+200,end_ms:askedAt-f.epoch+800});
 if(transcriptDelay>1700)await f.pulse(askedAt+1700);
 f.clock(askedAt+transcriptDelay);f.event({type:'session.output_transcript.delta',delta:f.live.current.question,start_ms:askedAt-f.epoch,end_ms:askedAt-f.epoch+1000});
 if(transcriptDelay<1700)await f.pulse(askedAt+1700);
 await f.pulse(askedAt+2999);assert.equal(f.live.turns.length,turns);
 await f.pulse(askedAt+3000);noAnswer(f,turns);
 await f.pulse(askedAt+6100);assert.equal(f.live.turns.length,turns+1);
 assert.equal(f.questions.length,questionCount+1);
});

test('question audio echoed into the microphone is excluded while a later fresh answer is preserved exactly',async t=>{
 const f=await fixture(t);for(let i=0;i<6;i++)await f.completedAnswer();
 const turns=f.live.turns.length,questionCount=f.questions.length,askedAt=f.question(1000);
 f.clock(askedAt+300);
 f.event({type:'session.input_transcript.delta',delta:f.live.current.question,start_ms:askedAt-f.epoch+100,end_ms:askedAt-f.epoch+300});
 f.event({type:'session.input_audio.append',audio:speech(100)});
 await f.pulse(askedAt+1700);await f.pulse(askedAt+2400);
 assert.equal(f.questions.length,questionCount,'The interviewer question is not a candidate answer');
 const answer='제 판단은 식별 정보를 다시 확인하는 것입니다.';
 f.clock(askedAt+2500);f.answer(answer);
 await f.pulse(askedAt+4499);assert.equal(f.live.turns.length,turns);
 await f.pulse(askedAt+4500);assert.equal(f.live.turns.length,turns+1);assert.equal(f.questions.length,questionCount+1);
 assert.equal(f.live.turns.at(-1).answer,answer,'Echo text must not contaminate the saved student answer');
});

test('canonical output transcript timing preserves a quiet-tail short answer when output PCM has no timestamps',async t=>{
 const f=await fixture(t);for(let i=0;i<6;i++)await f.completedAnswer();
 const turns=f.live.turns.length,questionCount=f.questions.length,askedAt=f.question(1000,{audioTimestamps:false});
 f.clock(askedAt+1100);f.answer('잘 모르겠습니다.',220,50);
 await f.pulse(askedAt+1700);
 await f.pulse(askedAt+3099);assert.equal(f.live.turns.length,turns);
 await f.pulse(askedAt+3100);assert.equal(f.live.turns.length,turns+1);assert.equal(f.questions.length,questionCount+1);
 assert.equal(f.live.turns.at(-1).answer,'잘 모르겠습니다.');
});

test('an untimed late fragment without new microphone speech cannot answer the next question',async t=>{
 const f=await fixture(t);for(let i=0;i<6;i++)await f.completedAnswer();
 const turns=f.live.turns.length,askedAt=f.question(1000);await f.pulse(askedAt+1700);
 f.clock(askedAt+2000);f.event({type:'session.input_transcript.delta',delta:'이전에 답했던 말이 늦게 도착했습니다.'});
 await f.pulse(askedAt+2999);assert.equal(f.live.turns.length,turns);
 await f.pulse(askedAt+3000);noAnswer(f,turns);
 await f.pulse(askedAt+6000);assert.equal(f.live.turns.length,turns+1);
});

test('untimed genuine answer fragments survive further microphone packets and get one complete quiet window',async t=>{
 const f=await fixture(t),askedAt=f.question(1000);await f.pulse(askedAt+1700);
 f.clock(askedAt+2000);f.event({type:'session.input_transcript.delta',delta:'제 판단은 '});
 f.event({type:'session.input_audio.append',audio:speech(100)});
 f.clock(askedAt+2500);f.event({type:'session.input_audio.append',audio:speech(100)});
 f.event({type:'session.input_transcript.delta',delta:'직접 확인한 내용입니다.'});
 await f.pulse(askedAt+4499);assert.equal(f.live.turns.length,0);
 await f.pulse(askedAt+4500);assert.equal(f.live.turns.length,1);
 assert.equal(f.live.turns[0].answer,'제 판단은 직접 확인한 내용입니다.');
});

test('a quiet real answer survives small transcript timing skew only with post-question microphone evidence',async t=>{
 for(const microphone of [false,true]){
  const f=await fixture(t),at=f.question(1000,{transcript:false});
  f.event({type:'session.output_transcript.delta',delta:f.live.current.question,start_ms:0,end_ms:1100});
  f.clock(at+1150);f.event({type:'session.input_transcript.delta',delta:'네.',start_ms:1050,end_ms:1150});
  if(microphone)f.event({type:'session.input_audio.append',audio:speech(50,220)});
  await f.pulse(at+1700);await f.pulse(at+3149);if(microphone)assert.equal(f.live.turns.length,0);
  await f.pulse(at+3150);assert.equal(f.live.turns.length,1);
  if(microphone){assert.equal(f.live.turns[0].answer,'네.');assert.notEqual(f.live.turns[0].completionReason,'no_answer');}
  else noAnswer(f,0);
 }
});

test('question echo with delayed transcript timestamps is not an answer or part of the later real answer',async t=>{
 const f=await fixture(t);for(let i=0;i<6;i++)await f.completedAnswer();
 const count=f.live.turns.length,at=f.question(1000);await f.pulse(at+1700);
 f.clock(at+1800);f.event({type:'session.input_transcript.delta',delta:f.live.current.question,start_ms:at-f.epoch+1100,end_ms:at-f.epoch+1600});
 await f.pulse(at+2400);assert.equal(f.live.turns.length,count);
 f.clock(at+2500);f.answer('잘 모르겠습니다.',220,50);
 await f.pulse(at+4499);assert.equal(f.live.turns.length,count);
 await f.pulse(at+4500);assert.equal(f.live.turns.length,count+1);
 assert.equal(f.live.turns.at(-1).answer,'잘 모르겠습니다.');
});

test('late continuation of a partial question cannot promote its echoed tail to an answer',async t=>{
 const f=await fixture(t),at=f.question(1000,{audioTimestamps:false,transcript:false});
 const question=f.live.current.question,half=Math.floor(question.length/2);
 f.event({type:'session.output_transcript.delta',delta:question.slice(0,half),start_ms:0,end_ms:400});
 f.clock(at+1100);f.event({type:'session.input_transcript.delta',delta:question.slice(half),start_ms:500,end_ms:900});
 await f.pulse(at+1700);
 f.clock(at+1800);f.event({type:'session.output_transcript.delta',delta:question.slice(half),start_ms:400,end_ms:1000});
 await f.pulse(at+2999);assert.equal(f.live.turns.length,0);
 await f.pulse(at+3000);noAnswer(f,0);
});

test('timestamped text alone cannot complete an answer or contaminate later real microphone speech',async t=>{
 const f=await fixture(t),at=f.question(1000);await f.pulse(at+1700);
 f.clock(at+2000);f.event({type:'session.input_transcript.delta',delta:'주변 소리로 생긴 전사입니다.',start_ms:1800,end_ms:1900});
 await f.pulse(at+2999);assert.equal(f.live.turns.length,0);
 await f.pulse(at+3000);noAnswer(f,0);
 const next=f.question(1000);await f.pulse(next+1700);f.clock(next+2000);f.answer('잘 모르겠습니다.',220,50);
 await f.pulse(next+3999);assert.equal(f.live.turns.length,1);
 await f.pulse(next+4000);assert.equal(f.live.turns.length,2);
 assert.equal(f.live.turns[1].answer,'잘 모르겠습니다.');
});

test('short interrogative question-tail echo is not mistaken for a student answer',async t=>{
 const f=await fixture(t),at=f.question(1000);
 f.clock(at+1200);f.event({type:'session.input_audio.append',audio:speech(100)});
 f.event({type:'session.input_transcript.delta',delta:'주시겠습니까?',start_ms:1100,end_ms:1200});
 await f.pulse(at+1700);
 await f.pulse(at+2400);assert.equal(f.live.turns.length,0);
 f.clock(at+2500);f.answer('잘 모르겠습니다.',220,50);
 await f.pulse(at+4500);assert.equal(f.live.turns[0].answer,'잘 모르겠습니다.');
});

test('microphone speech before the two-second start deadline protects a later ASR result from no-answer skipping',async t=>{
 const f=await fixture(t),at=f.question(1000);await f.pulse(at+1700);
 f.clock(at+2900);f.event({type:'session.input_audio.append',audio:speech(100,220)});
 await f.pulse(at+3000);assert.equal(f.live.turns.length,0,'Already-started speech must survive delayed ASR');
 f.clock(at+3900);f.event({type:'session.input_transcript.delta',delta:'늦게 인식된 제 답변입니다.',start_ms:at-f.epoch+2850,end_ms:at-f.epoch+2950});
 await f.pulse(at+5899);assert.equal(f.live.turns.length,0);
 await f.pulse(at+5900);assert.equal(f.live.turns.length,1);
 assert.equal(f.live.turns[0].answer,'늦게 인식된 제 답변입니다.');assert.notEqual(f.live.turns[0].completionReason,'no_answer');
});

test('recognized question-tail echo cannot cancel the two-second no-answer start deadline',async t=>{
 const f=await fixture(t),at=f.question(1000);
 f.clock(at+1200);f.event({type:'session.input_audio.append',audio:speech(100)});
 f.event({type:'session.input_transcript.delta',delta:'주시겠습니까?',start_ms:1100,end_ms:1200});
 await f.pulse(at+1700);await f.pulse(at+2999);assert.equal(f.live.turns.length,0);
 await f.pulse(at+3000);noAnswer(f,0);assert.equal(f.generated,0);
});
