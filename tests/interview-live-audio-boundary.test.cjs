'use strict';
const {acknowledgeInput,spokenContent,spokenCommands}=require('./helpers/interview-live-transport.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {LiveEngine}=require(process.env.INTERVIEW_ENGINE_UNDER_TEST||'../lib/interview-live-engine');
const fixed=require('../lib/interview-fixed-voice.cjs');
const {speech}=require('./helpers/interview-pcm.cjs');
const silence=Buffer.alloc(4800).toString('base64');

async function fixture(t,{fixedMode=true}={}){
 let now=1000000,event;const messages=[],states=[],saved=[],output=[];
 const actor={type:'student',id:'synthetic-audio-qa',testApp:true,mixed15:true,...(fixedMode?{fixedVoiceTest:fixed.plan.id}:{focused12:true})};
 const run={id:randomUUID(),session_format:fixedMode?'mixed15':'focused12',completion_policy:'questions_complete',deadline:new Date(now+(fixedMode?1200000:900000)).toISOString(),
  ...(fixedMode?{test_scenario_id:fixed.plan.id,test_scenario_version:fixed.versionHash}:{}),
  questions:fixed.plan.questions.map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:q.category}))};
 const engine=new LiveEngine({now:()=>now,invoke:async(action,_actor,body)=>{
  if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:run.deadline};
  if(action==='save')saved.push(structuredClone(body));return {run};
 },provider:{create:async()=>({id:'live_synthetic',sdp:'answer'}),attach:async(_id,cb)=>{
  event=cb;return {send:e=>{messages.push({...e,at:now});acknowledgeInput(e,event);if(e.type==='session.close')event({type:'session.closed'});},destroy(){}};
 },followup:async()=>fixedMode?assert.fail('Fixed tests must not call adaptive AI'):{turnComplete:true,ask:true,question:'그 판단의 근거를 더 설명해 주시겠습니까?',evidence:'판단'}},
 recorder:()=>({sizes:{input:0},append(channel,data){if(channel==='output')output.push(data);else this.sizes.input+=Buffer.byteLength(data,'base64');},close(){}}),storage:{upload:async()=>{}},cleanup(){}});
 engine.onState=(_id,e)=>states.push({...e,at:now});
 const start=await engine.start(actor,{requestKey:randomUUID(),sdp:'v=0'}),live=engine.sessions.get(start.runId);
 await engine.command(actor,{action:'begin',runId:start.runId});
 t.after(()=>engine.finish(live,'interrupted'));
 return {engine,live,messages,states,saved,output,event:e=>event({...e,...(e.type==='session.input_transcript.delta'&&!Object.hasOwn(e,'start_ms')?{start_ms:now-live.startedAt-50,end_ms:now-live.startedAt}:{})}),clock:n=>{now=n;},get now(){return now;},
  audio(delta=silence,start=now-live.startedAt){
   if(delta!==silence&&!live.spoken)event({type:'session.output_transcript.delta',delta:live.current.expectedQuestion||live.current.question,start_ms:start,end_ms:start+100});
   event({type:'session.output_audio.delta',delta,start_ms:start,end_ms:start+100});
  },
  async pulse(n=now){now=n;await engine.pulseFocused(live);await live.autoAdvancePromise;}};
}

test('continuous silent Live output after J1-M cannot block its countdown or the J1-F1 transition',async t=>{
 const f=await fixture(t);f.audio(speech());const began=f.now;
 await f.pulse(began+700);
 f.event({type:'session.input_transcript.delta',delta:'제 판단의 근거는 배의 위치와 식별 정보를 확인하는 것입니다.'});
 f.event({type:'session.input_audio.append',audio:speech(100)});const answered=f.now;
 for(let ms=100;ms<2000;ms+=100){f.audio();f.event({type:'session.input_audio.append',audio:silence});f.event({type:'session.input_transcript.delta',delta:''});await f.pulse(answered+ms);assert.equal(f.live.fixedCursor,0);}
 f.audio();await f.pulse(answered+2000);
 assert(f.states.some(e=>e.phase==='countdown'));
 assert.equal(f.live.current.fixedStepId,'J1-F1');assert.equal(f.saved.at(-1).turns[0].complete,true);
 assert.equal(f.saved.at(-1).turns[0].answer,'제 판단의 근거는 배의 위치와 식별 정보를 확인하는 것입니다.');
 assert.equal(f.states.filter(e=>e.type==='interview.voice').at(-1).speaking,false,'Preparing the next question must not animate as speech');
 assert(f.output.filter(b=>b===silence).length>=19,'Keep silent output in the recording timeline');
});

test('interviewer indicator stays still before real audio, stops on silence, and resumes only for audible output',async t=>{
 const f=await fixture(t);assert.equal(f.states.filter(e=>e.type==='interview.voice').at(-1)?.speaking,false);
 f.audio();await f.pulse(f.now+300);assert.equal(f.states.filter(e=>e.type==='interview.voice').at(-1).speaking,false);
 f.audio(speech());assert.equal(f.states.filter(e=>e.type==='interview.voice').at(-1).speaking,true);
 const spoke=f.now;for(let ms=100;ms<=700;ms+=100){f.audio();await f.pulse(spoke+ms);}
 assert.equal(f.states.filter(e=>e.type==='interview.voice').at(-1).speaking,false);
 f.audio(speech());assert.equal(f.states.filter(e=>e.type==='interview.voice').at(-1).speaking,true);
});

test('a short answer during the question quiet-tail guard is retained and advances automatically',async t=>{
 const f=await fixture(t);f.audio(speech());const began=f.now;
 f.clock(began+200);f.event({type:'session.input_transcript.delta',delta:'잘 모르겠습니다.'});
 f.event({type:'session.input_audio.append',audio:speech(50,220)});
 const answered=f.now;
 for(let ms=100;ms<=2000;ms+=100){f.audio();await f.pulse(answered+ms);}
 assert.equal(f.live.current.fixedStepId,'J1-F1');assert.equal(f.live.turns[0].answer,'잘 모르겠습니다.');
});

test('replayed output ranges do not keep the icon speaking or delay the answer clock',async t=>{
 const f=await fixture(t);f.audio(speech(),0);const began=f.now;
 for(let ms=100;ms<=700;ms+=100){f.audio(speech(),0);await f.pulse(began+ms);}
 assert.equal(f.live.focus.waiting,false);assert.equal(f.states.filter(e=>e.type==='interview.voice').at(-1).speaking,false);
});

test('quiet audible output is distinguished from silence and remains protected until it finishes',async t=>{
 const f=await fixture(t);f.audio(speech(100,100));const began=f.now;
 assert.equal(f.states.filter(e=>e.type==='interview.voice').at(-1).speaking,true);
 await f.pulse(began+300);assert(f.live.focus.waiting);
 f.audio();await f.pulse(began+700);assert.equal(f.live.focus.waiting,false);
});

test('the random controlled interview also advances after silence and discards a resumed answer transition',async t=>{
 const f=await fixture(t,{fixedMode:false});f.audio(speech());await f.pulse(f.now+700);
 f.event({type:'session.input_transcript.delta',delta:'제 판단은 위치를 확인하고 절차대로 보고하는 것입니다.'});const answered=f.now;
 f.event({type:'session.input_audio.append',audio:speech(100)});
 f.audio();await f.pulse(answered+1000);assert.equal(f.states.at(-1).remainingSeconds,1);
 f.clock(answered+1100);f.event({type:'session.input_audio.append',audio:speech()});
 f.audio();await f.pulse(answered+2000);assert.equal(f.live.turns.length,0);
 f.audio();await f.pulse(answered+3100);assert.equal(f.live.turns.length,1);assert.equal(f.live.followups,1);
});
