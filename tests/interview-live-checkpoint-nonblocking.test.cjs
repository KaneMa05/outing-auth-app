'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),{randomUUID}=require('node:crypto');
const {bindSocket}=require(process.env.INTERVIEW_ENGINE_SOURCE_ROOT?process.env.INTERVIEW_ENGINE_SOURCE_ROOT+'/lib/interview-live-socket':'../lib/interview-live-socket');
const {LiveEngine}=require(process.env.INTERVIEW_ENGINE_SOURCE_ROOT?process.env.INTERVIEW_ENGINE_SOURCE_ROOT+'/lib/interview-live-engine':'../lib/interview-live-engine');
const {createCloudRecorder}=require('../lib/interview-live-cloud-storage');
const {issue}=require('../lib/interview-live-ticket');
const {speech}=require('./helpers/interview-pcm.cjs');
const {acknowledgeInput}=require('./helpers/interview-live-transport.cjs');
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
async function until(check){for(let n=0;n<200;n++){if(check())return;await new Promise(r=>setImmediate(r));}assert.fail('local synchronization timeout');}
async function fixture(t,{failFirstPut=false}={}){
 let now=1000000,receive,tick,playbackTick,next=1,blocked=true,putCalls=0,firstFailed=false,accessGate=null;
 const upload=deferred(),objects=new Map(),sent=[],closed=[],saved=[],timings=[],recorders=new Map();
 const run={id:randomUUID(),session_format:'focused12',completion_policy:'questions_complete',no_answer_seconds:4,recording_state:'pending',deadline:new Date(now+900000).toISOString(),
  questions:[{id:'j1',category:'job',prompt:'판단 기준을 설명해 주시겠습니까?'},{id:'p1',category:'personality',prompt:'지원 동기를 말씀해 주시겠습니까?'}]};
 const actor={type:'student',id:'synthetic-checkpoint',testApp:true,focused12:true,questionsComplete:true,approvedPlayback:true};
 const offer='v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n';
 const store={put:async(id,name,bytes)=>{putCalls++;if(failFirstPut&&!firstFailed){firstFailed=true;throw Error('synthetic storage failure');}if(blocked)await upload.promise;objects.set(id+'/'+name,Buffer.from(bytes));},removeNames:async(id,names)=>{for(const n of names)objects.delete(id+'/'+n);}};
 const engine=new LiveEngine({now:()=>now,optimizeFollowups:false,onTiming:event=>timings.push(event),invoke:async(action,_actor,body)=>{
  if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:run.deadline};if(action==='closed')closed.push(body);if(action==='save')saved.push(structuredClone(body));return {run};
 },provider:{create:async()=>({id:'live_synthetic',sdp:offer}),verifySpeech:async()=>engine.sessions.get(run.id).playback.text,
  attach:async(_id,callback)=>{receive=callback;return {send:event=>{acknowledgeInput(event,receive);if(event.type==='session.close')receive({type:'session.closed'});},destroy(){}};},closeSession:async()=>true,
  followup:async()=>({turnComplete:true,ask:false,question:'',evidence:''})},
  recorder:()=>{const rec=createCloudRecorder(store,run.id);recorders.set(run.id,rec);return rec;},storage:{upload:async()=>recorders.get(run.id).finalize()},cleanup:()=>recorders.delete(run.id)});
 const ws=new EventEmitter();ws.readyState=1;ws.send=raw=>sent.push(JSON.parse(raw));ws.close=()=>{ws.readyState=3;ws.emit('close');};
 const secret='s'.repeat(64),oldInterval=global.setInterval;
 global.setInterval=(fn,ms)=>{if(ms===100)playbackTick=fn;else tick=fn;return oldInterval(()=>{},100000);};let binding;
 try{binding=bindSocket(ws,{secret,now:()=>now,requireMockAccess:async()=>{if(accessGate)await accessGate.promise;},createRuntime:()=>({engine,recorders})});}finally{global.setInterval=oldInterval;}
 t.after(async()=>{blocked=false;upload.resolve();accessGate?.resolve();await binding.finish();});
 async function command(action,fields={}){
  const id=next++,body={action,...(action==='start'?{}:{runId:run.id}),...fields};
  ws.emit('message',JSON.stringify({id,body,...(action==='start'?{ticket:issue(actor,body.requestKey,offer,secret,now)}:{})}),false);
  await until(()=>sent.some(x=>x.id===id));await new Promise(r=>setImmediate(r));const result=sent.find(x=>x.id===id);assert(!result.error,result.error);return result.result;
 }
 await command('start',{requestKey:randomUUID(),sdp:offer,playbackProtocol:'approved-pcm-v1'});await command('begin');
 const live=engine.sessions.get(run.id);
 const f={engine,live,run,sent,closed,saved,timings,objects,command,clock:ms=>{now=1000000+ms;},event:e=>receive(e),putCalls:()=>putCalls,
  releaseUpload:()=>{blocked=false;upload.resolve();},blockAccess:()=>{accessGate=deferred();},releaseAccess:()=>{const g=accessGate;accessGate=null;g?.resolve();},
  async playbackPulse(ms){now=1000000+ms;playbackTick();await new Promise(r=>setImmediate(r));},
  async pulse(ms){now=1000000+ms;tick();await new Promise(r=>setImmediate(r));},
  async generate(ms=2000){now=1000000+ms;const p=live.playback;receive({type:'session.output_audio.delta',delta:speech(1000),start_ms:0,end_ms:1000});receive({type:'session.output_transcript.delta',delta:p.text,start_ms:0,end_ms:1000});await f.pulse(ms+800);await p.verificationPromise;assert.equal(p.phase,'queued');return p;}};
 return f;
}
const original=global.fetch;let external=0;
test('verified playback uses its 100ms pulse without waiting for the storage and answer tick',async t=>{
 const f=await fixture(t);f.releaseUpload();const p=f.live.playback;
 f.event({type:'session.output_audio.delta',delta:speech(1000),start_ms:0,end_ms:1000});
 f.event({type:'session.output_transcript.delta',delta:p.text,start_ms:0,end_ms:1000});
 await f.playbackPulse(799);assert.equal(p.phase,'generating');
 await f.playbackPulse(800);await p.verificationPromise;assert.equal(p.phase,'queued');assert.equal(f.putCalls(),0);
});
test.before(()=>{global.fetch=async()=>{external++;throw Error('external requests prohibited');};});test.after(()=>{global.fetch=original;assert.equal(external,0);});

test('a pending storage upload cannot block first-question playback, heartbeat or the spoken-answer deadline pulse',async t=>{
 const f=await fixture(t);f.event({type:'session.input_audio.append',audio:speech(100)});await f.pulse(1000);assert.equal(f.putCalls(),1);
 const p=await f.generate();assert(f.sent.some(x=>x.event?.type==='interview.playback.begin'));assert.equal(f.closed.length,0);
 f.clock(3000);await f.command('playback_started',{utteranceId:p.id});f.clock(4000);await f.command('playback_finished',{utteranceId:p.id});
 for(let at=5000;at<=45000;at+=1000){
  f.clock(at);f.event({type:'session.input_audio.append',audio:speech(100)});f.event({type:'session.input_transcript.delta',delta:'계속 답변하고 있습니다. ',start_ms:at-100,end_ms:at});
  if(at%10000===0)await f.command('heartbeat');await f.pulse(at);
 }
 assert.equal(f.putCalls(),1);assert.equal(f.closed.length,0);assert.match(f.live.answer,/계속 답변/);assert.equal(f.live.playback,null);
 f.releaseUpload();await until(()=>f.putCalls()>1);
});
test('storage checkpoint failure stays bounded and can retry without interrupting delivery',async t=>{
 const f=await fixture(t,{failFirstPut:true});f.event({type:'session.input_audio.append',audio:speech(100)});await f.pulse(1000);
 await until(()=>f.timings.some(e=>e.type==='interview.recording_checkpoint'));assert.equal(f.closed.length,0);
 f.releaseUpload();await f.pulse(11000);await until(()=>f.putCalls()>=2);await f.generate(12000);assert.equal(f.closed.length,0);
});
test('durable finish waits for the shared storage flight once while ordinary playback was not blocked',async t=>{
 const f=await fixture(t);f.event({type:'session.input_audio.append',audio:speech(100)});await f.pulse(1000);await f.generate();
 let finished=false;const work=f.command('finish').then(()=>{finished=true;});await new Promise(r=>setImmediate(r));assert.equal(finished,false);
 f.releaseUpload();await work;assert.equal(f.closed.at(-1).recordingState,'ready');assert(f.objects.has(f.run.id+'/input.wav'));assert(f.objects.has(f.run.id+'/output.wav'));
});
test('socket freezes the completion boundary before slow enrollment authorization and retains the immediate reply once',async t=>{
 const f=await fixture(t);f.releaseUpload();const p=await f.generate(0);f.clock(900);await f.command('playback_started',{utteranceId:p.id});
 f.blockAccess();f.clock(1900);const work=f.command('playback_finished',{utteranceId:p.id});
 f.clock(2100);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'네.',start_ms:2000,end_ms:2100});assert.equal(f.live.answer,'');
 f.clock(5000);f.releaseAccess();await work;assert.equal(f.live.answer,'네.');assert.equal(f.live.recorder.sizes.input,9600);assert.equal(f.live.focus.answerStartedAt,1001900);
});

test('a received valid finish can wait for slow authorization without the old ten-second playback-ACK timeout',async t=>{
 const f=await fixture(t);f.releaseUpload();const p=await f.generate(0);f.clock(900);await f.command('playback_started',{utteranceId:p.id});
 f.blockAccess();f.clock(1900);const work=f.command('playback_finished',{utteranceId:p.id});
 f.clock(2100);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'네.',start_ms:2000,end_ms:2100});
 await f.pulse(22000);assert.equal(f.closed.length,0);assert.equal(f.live.playback,p);
 f.releaseAccess();await work;assert.equal(f.live.answer,'네.');assert.equal(f.live.recorder.sizes.input,9600);
});
