'use strict';
const {acknowledgeInput,spokenContent,spokenCommands}=require('./helpers/interview-live-transport.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {LiveEngine}=require('../lib/interview-live-engine');
const {heardQuestion}=require('../lib/interview-live-policy');
const {speech}=require('./helpers/interview-pcm.cjs');
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const result=(context,index=1)=>({turnComplete:true,ask:true,question:'추가 판단 '+index+'의 근거를 설명해 주시겠습니까?',evidence:context.answer.slice(0,4)});
const flush=()=>new Promise(r=>setImmediate(r));

async function fixture(t,{optimize=true,testApp=true,onSave,authorize,generate,onTiming}={}){
 let now=1000000,event;const sent=[],saved=[],calls=[],timings=[];
 const run={id:randomUUID(),session_format:'focused12',completion_policy:'questions_complete',questions:Array.from({length:5},(_,i)=>({id:'q'+i,prompt:'기본 질문 '+i+'에 답변해 주시겠습니까?',category:i%2?'job':'personality'})),deadline:new Date(now+900000).toISOString()};
 const actor={type:'student',id:'synthetic-preparation',testApp,mixed15:true,focused12:true};
 const engine=new LiveEngine({now:()=>now,optimizeFollowups:optimize,onTiming:entry=>{timings.push(entry);onTiming?.(entry);},invoke:async(action,_actor,body)=>{
  if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:run.deadline};
  if(action==='get')await authorize?.();if(action==='save'){saved.push(structuredClone(body));await onSave?.();}return {run};
 },provider:{followupModel:'configured-test-model',create:async()=>({id:'live_synthetic',sdp:'answer'}),attach:async(_id,cb)=>{event=cb;return {send:e=>{sent.push({...e,at:now});acknowledgeInput(e,event);if(e.type==='session.close')event({type:'session.closed'});},destroy(){}};},
  followup:async context=>{calls.push({context:structuredClone(context),at:now});return generate?generate(context,calls.length):result(context,calls.length);}},
 recorder:()=>({sizes:{input:1000},append(){},close(){}}),cleanup(){},storage:{upload:async()=>{}}});
 engine.onState=()=>{};
 const start=await engine.start(actor,{requestKey:randomUUID(),sdp:'v=0'}),live=engine.sessions.get(start.runId);
 await engine.command(actor,{action:'begin',runId:start.runId});
 event({type:'session.output_transcript.delta',delta:live.current.expectedQuestion||live.current.question,start_ms:0,end_ms:100});
 event({type:'session.output_audio.delta',delta:speech(),start_ms:0,end_ms:100});now+=700;await engine.pulseFocused(live);
 t.after(()=>engine.finish(live,'interrupted'));
 const emit=e=>event({...e,...(e.type==='session.input_transcript.delta'&&!Object.hasOwn(e,'start_ms')?{start_ms:now-live.startedAt-100,end_ms:now-live.startedAt}:{})});
 return {engine,live,sent,saved,calls,timings,event:emit,clock:n=>{now=n;},get now(){return now;},
  answer(text='제 판단의 근거는 직접 확인한 내용입니다.'){emit({type:'session.input_transcript.delta',delta:text});emit({type:'session.input_audio.append',audio:speech(100)});},
  async pulse(n=now){now=n;await engine.pulseFocused(live);await flush();}};
}

test('an early ready question stays silent until two seconds and is reused exactly once after saving',async t=>{
 const f=await fixture(t);f.answer();const ended=f.now;
 await f.pulse(ended+1000);assert.equal(f.calls.length,1);assert.equal(f.live.turns.length,0);
 assert(!f.sent.some(e=>e.content?.includes('추가 판단')));
 await f.pulse(ended+1999);assert.equal(f.live.turns.length,0);
 await f.pulse(ended+2000);await f.live.autoAdvancePromise;
 assert.equal(f.calls.length,1);assert.equal(f.live.turns.length,1);assert.equal(f.live.followups,1);
 assert.equal(f.saved.at(-1).turns[0].complete,true);
 assert.equal(f.sent.filter(e=>e.content?.includes('추가 판단')).length,1);
});

test('a simulated nine-second generation overlaps one second of the quiet guard without another paid request',async t=>{
 const measured=[];
 for(const optimize of [false,true]){
  const pending=deferred();const f=await fixture(t,{optimize,generate:context=>pending.promise.then(()=>result(context))});
  f.answer();const ended=f.now;await f.pulse(ended+1000);await f.pulse(ended+2000);
  assert.equal(f.calls.length,1);const first=f.calls[0].at;
  f.clock(first+9000);pending.resolve();await f.live.autoAdvancePromise;
  const question=f.sent.find(e=>e.content?.includes('추가 판단'));assert(question);measured.push(question.at-ended);
  if(optimize){
   f.clock(question.at+300);f.event({type:'session.output_audio.delta',delta:speech(),start_ms:14000,end_ms:14100});
   const timing=f.timings.find(e=>e.type==='interview.turn-latency');assert(timing.preparedEarly);assert.equal(timing.generationMs,9000);assert.equal(timing.requestToServerAudioMs,300);
   assert(!JSON.stringify(f.timings).includes('직접 확인'));assert(!JSON.stringify(f.timings).includes('synthetic-preparation'));
  }
 }
 assert.deepEqual(measured,[11000,10000],'Synthetic timing only; not a real API speed claim');
});

test('resumed PCM invalidates an early question before transcription and allows at most one early request per answer',async t=>{
 const pending=deferred();const f=await fixture(t,{generate:(context,index)=>index===1?pending.promise.then(()=>result(context,index)):result(context,index)});
 f.answer();const ended=f.now;await f.pulse(ended+1000);
 f.clock(ended+1100);f.event({type:'session.input_audio.append',audio:speech()});
 pending.resolve();await flush();
 await f.pulse(ended+2100);assert.equal(f.calls.length,1);assert.equal(f.live.turns.length,0);
 f.answer(' 정정해서 제 판단의 근거를 설명하겠습니다.');const corrected=f.now;
 await f.pulse(corrected+1000);assert.equal(f.calls.length,1);
 await f.pulse(corrected+2000);await f.live.autoAdvancePromise;
 assert.equal(f.calls.length,2);assert(f.calls[1].context.answer.includes('정정해서'));
 assert(!f.sent.some(e=>e.content?.includes('추가 판단 1')));assert.equal(f.live.turns.length,1);
});

test('a transcript correction alone invalidates the prepared question',async t=>{
 const f=await fixture(t);f.answer();await f.pulse(f.now+1000);
 f.answer(' 방금 말씀을 정정하겠습니다.');await f.pulse(f.now+2000);await f.live.autoAdvancePromise;
 assert.equal(f.calls.length,2);assert(f.live.turns[0].answer.endsWith('정정하겠습니다.'));
 assert(!f.sent.some(e=>e.content?.includes('추가 판단 1')));
});

test('the last planned answer ends the interview without generating a time-filling supplementary question',async t=>{
 const f=await fixture(t,{generate:()=>({turnComplete:true,ask:false,question:'',evidence:''})});f.live.index=4;f.live.followups=2;f.live.current={question:'마지막 꼬리질문',parentQuestionId:'q4',kind:'followup'};
 f.live.turns=[{question:'이전 기본 질문',parentQuestionId:'q0',kind:'initial',answer:'팀원 의견을 확인하고 조율했습니다.',complete:true}];
 f.answer('최신 판단 답변을 마치겠습니다.');await f.pulse(f.now+2000);await f.live.autoAdvancePromise;
 assert.equal(f.calls.length,1);const context=f.calls[0].context;
 assert.equal(context.answer,'최신 판단 답변을 마치겠습니다.');assert.equal(context.supplemental,undefined);
 assert(f.live.completed);assert.equal(f.live.supplementIndex,0);
 assert.equal(f.live.turns.at(-1).answer,'최신 판단 답변을 마치겠습니다.');
});

test('an incomplete last answer cannot close the interview based on a complete earlier answer',async t=>{
 const f=await fixture(t,{generate:()=>({turnComplete:false,ask:false,question:'',evidence:''})});
 f.live.index=4;f.live.followups=2;f.live.current={question:'현재 질문',parentQuestionId:'q4',kind:'followup'};
 f.live.turns=[{question:'이전 질문',parentQuestionId:'q0',kind:'initial',answer:'완료된 이전 답변입니다.',complete:true}];
 f.answer('질문을 다시 말씀해 주시겠습니까?');await f.pulse(f.now+2000);await f.live.autoAdvancePromise;
 assert.equal(f.live.turns.length,1);assert.equal(f.live.supplementIndex,undefined);assert(!f.sent.some(e=>e.content?.includes('추가 판단')));
});

test('authorization is checked before an early paid request and again before playback',async t=>{
 let allowed=true;const f=await fixture(t,{authorize:()=>{if(!allowed)throw Error('not_enrolled');}});
 f.answer();await f.pulse(f.now+1000);assert.equal(f.calls.length,1);
 allowed=false;await f.pulse(f.now+2000);await f.live.autoAdvancePromise;
 assert(f.live.ending);assert.equal(f.live.turns.length,0);assert(!f.sent.some(e=>e.content?.includes('추가 판단')));
 let earlyAllowed=true;const blocked=await fixture(t,{authorize:()=>{if(!earlyAllowed)throw Error('not_enrolled');}});earlyAllowed=false;
 blocked.answer();await blocked.pulse(blocked.now+1000);assert.equal(blocked.calls.length,0);
});

test('an uncertain early request is not retried automatically and a later explicit retry can make a new request',async t=>{
 const f=await fixture(t,{generate:(context,index)=>{if(index===1)throw Error('network_timeout');return result(context,index);}});
 f.answer();await f.pulse(f.now+1000);await f.pulse(f.now+1000);await f.live.autoAdvancePromise;
 assert.equal(f.live.lastError,'followup_unavailable');assert.equal(f.calls.length,1);assert.equal(f.live.turns.length,0);
 await f.pulse(f.now+6000);assert.equal(f.calls.length,1);
 await f.engine.advance(f.live,null,true);assert.equal(f.calls.length,2);assert.equal(f.live.turns.length,1);
});

test('ending a session settles an already paid early request without speaking its late question',async t=>{
 const pending=deferred();const f=await fixture(t,{generate:context=>pending.promise.then(()=>result(context))});
 f.answer();await f.pulse(f.now+1000);let ended=false;const closing=f.engine.finish(f.live,'interrupted').then(()=>{ended=true;});await flush();assert.equal(ended,false);
 pending.resolve();await closing;assert(ended);assert(!f.sent.some(e=>e.content?.includes('추가 판단')));
 assert(f.timings.some(e=>e.outcome==='discarded'));
});

test('ordinary sessions and the kill switch keep the original generation path',async t=>{
 for(const options of [{testApp:false},{optimize:false}]){
  const f=await fixture(t,options);f.answer();await f.pulse(f.now+1000);assert.equal(f.calls.length,0);
  await f.pulse(f.now+1000);await f.live.autoAdvancePromise;assert.equal(f.calls.length,1);assert.equal(f.timings.filter(e=>e.type!=='interview.startup').length,0);
 }
});

test('a telemetry sink failure cannot interrupt a question transition',async t=>{
 const f=await fixture(t,{onTiming:()=>{throw Error('logging_failed');}});f.answer();await f.pulse(f.now+1000);await f.pulse(f.now+1000);await f.live.autoAdvancePromise;
 assert.equal(f.live.turns.length,1);assert(!f.live.ending);
});

test('the ninety-second answer boundary wins over an early request that finishes late',async t=>{
 const pending=deferred();const f=await fixture(t,{generate:context=>pending.promise.then(()=>result(context))});
 try{
  f.clock(f.live.focus.answerStartedAt+88000);f.answer();await f.pulse(f.now+1000);assert.equal(f.calls.length,1);
  await f.pulse(f.live.focus.answerStartedAt+90000);assert.equal(f.live.index,1);assert.equal(f.live.turns[0].completionReason,'answer_limit');
  pending.resolve();await flush();assert(!f.sent.some(e=>e.content?.includes('추가 판단')));
  assert.equal(f.sent.filter(e=>e.content?.includes('네, 알겠습니다. 이어서 직무와 관련해 질문드리겠습니다. 기본 질문 1')).length,1);
 }finally{pending.resolve();}
});

test('a failed boundary save preserves the answer and cannot speak a prepared question',async t=>{
 const f=await fixture(t,{onSave:()=>{throw Error('save_unavailable');}});f.answer();const original=f.live.answer;
 await f.pulse(f.now+1000);await f.pulse(f.now+1000);await f.live.autoAdvancePromise;
 assert.equal(f.live.answer,original);assert.equal(f.live.turns.length,0);assert.equal(f.live.lastError,'followup_unavailable');
 assert(!f.sent.some(e=>e.content?.includes('추가 판단')));
});

test('question display removes only known opening acknowledgments and preserves the original text',()=>{
 const question='당시 어떤 판단을 하셨습니까?';
 for(const prefix of ['답변이 없어 다음 질문으로 넘어가겠습니다. ','네.감사합니다. ','네, 감사합니다. ','예. 감사합니다. ','네. 알겠습니다. ','감사합니다. ','면접을 시작하겠습니다. 네.감사합니다. ','답변이 없으면 다음 질문으로 넘어가겠습니다. ','네, 알겠습니다. 답변이 없으면 다음 질문으로 넘어가겠습니다. ']){
  const raw=prefix+question;assert.equal(heardQuestion(raw),question);assert.equal(raw,prefix+question);
 }
 for(const text of ['네 가지 절차를 말씀해 주시겠습니까?','감사합니다라는 표현은 언제 사용합니까?'])assert.equal(heardQuestion(text),text);
});
