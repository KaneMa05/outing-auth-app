'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {LiveEngine}=require('../lib/interview-live-engine');
const {speech}=require('./helpers/interview-pcm.cjs');

async function fixture(t,{testApp=true,attachError=false,closeDuringAttach=false}={}){
 let now=1000000,event;const calls=[],messages=[],timings=[];
 const actor={type:'student',id:'synthetic-startup',testApp,focused12:true,mixed15:true};
 const run={id:randomUUID(),session_format:'focused12',quotaVersion:1,questions:Array.from({length:5},(_,i)=>({id:'q'+i,prompt:'시작 검사 질문 '+i,category:i%2?'job':'personality'})),deadline:new Date(now+900000).toISOString()};
 const engine=new LiveEngine({now:()=>now,onTiming:e=>timings.push(e),invoke:async(action,_actor,body)=>{
  calls.push(action);if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:new Date(now+900000).toISOString()};
  if(action==='consume_attempt')return {remainingTotal:9};return {run};
 },provider:{liveModel:'gpt-live-1',create:async()=>{now+=150;return {id:'live_synthetic',sdp:'answer'};},attach:async(_id,cb)=>{
  event=cb;if(attachError)throw Error('connection_failed');
  const connection={send:e=>{messages.push(e);if(e.type==='session.close')event({type:'session.closed'});},destroy(){}};
  if(closeDuringAttach)event({type:'session.closed'});return connection;
 },closeSession:async()=>true,followup:async()=>assert.fail('The first question must not need a separate model request')},
 recorder:()=>({sizes:{input:0},append(){},close(){}}),cleanup(){},storage:{upload:async()=>{}}});
 t.after(async()=>{for(const live of engine.sessions.values())await engine.finish(live,'interrupted');});
 return {engine,actor,run,calls,messages,timings,event:e=>event(e),clock:n=>{now=n;}};
}

test('provider readiness is confirmed without starting the interview or charging an attempt',async t=>{
 const f=await fixture(t);const result=await f.engine.start(f.actor,{requestKey:randomUUID(),sdp:'v=0'});
 assert.equal(result.providerReady,true);assert.equal(f.messages.length,0);
 assert(!f.calls.includes('begin_clock'));assert(!f.calls.includes('consume_attempt'));
 assert.equal(f.engine.sessions.get(f.run.id).started,false);
});

test('a single begin request sends the first question directly and repeated begin cannot charge or speak twice',async t=>{
 const f=await fixture(t);await f.engine.start(f.actor,{requestKey:randomUUID(),sdp:'v=0'});
 const response=await f.engine.command(f.actor,{action:'begin',runId:f.run.id});
 assert(response.startedAt);assert.equal(response.remainingTotal,9);
 await f.engine.command(f.actor,{action:'begin',runId:f.run.id});
 assert.equal(f.calls.filter(a=>a==='consume_attempt').length,1);
 const spoken=f.messages.filter(e=>e.type==='session.commentary.append');assert.equal(spoken.length,1);assert.equal(spoken[0].content,'면접을 시작하겠습니다.\n시작 검사 질문 0');
});

test('failed provider attachment never advertises readiness or consumes an attempt',async t=>{
 const f=await fixture(t,{attachError:true});await assert.rejects(f.engine.start(f.actor,{requestKey:randomUUID(),sdp:'v=0'}),/connection_failed/);
 assert(!f.calls.includes('begin_clock'));assert(!f.calls.includes('consume_attempt'));assert.equal(f.messages.length,0);
});

test('pre-begin audio and transcripts cannot masquerade as the first interview question or answer',async t=>{
 const f=await fixture(t);const states=[];f.engine.onState=(_id,e)=>states.push(e);
 await f.engine.start(f.actor,{requestKey:randomUUID(),sdp:'v=0'});
 f.event({type:'session.output_audio.delta',delta:speech(),start_ms:0,end_ms:100});
 f.event({type:'session.input_transcript.delta',delta:'면접 시작 전 주변 대화'});
 assert.equal(states.length,0);assert.equal(f.engine.sessions.get(f.run.id).answer,'');
 assert(!f.timings.some(e=>e.phase==='first_audible_output'));
});

test('a provider that closes during attachment cannot return a successful ready response',async t=>{
 const f=await fixture(t,{closeDuringAttach:true});await assert.rejects(f.engine.start(f.actor,{requestKey:randomUUID(),sdp:'v=0'}),/provider_unavailable/);
 assert(!f.calls.includes('begin_clock'));assert(!f.calls.includes('consume_attempt'));
});

test('startup timing distinguishes an actual first audio frame from silent packets without storing question content',async t=>{
 const f=await fixture(t);await f.engine.start(f.actor,{requestKey:randomUUID(),sdp:'v=0'});await f.engine.command(f.actor,{action:'begin',runId:f.run.id});
 f.event({type:'session.output_audio.delta',delta:Buffer.alloc(4800).toString('base64'),start_ms:0,end_ms:100});
 assert(!f.timings.some(e=>e.phase==='first_audible_output'));
 f.event({type:'session.output_audio.delta',delta:speech(),start_ms:100,end_ms:200});
 assert(f.timings.some(e=>e.phase==='first_audible_output'));
 for(const phase of ['provider_created','control_attached','begin_authorized','first_question_requested'])assert(f.timings.some(e=>e.phase===phase));
 assert(f.timings.every(e=>Number.isFinite(e.elapsedMs)));
 assert(!JSON.stringify(f.timings).includes('시작 검사 질문'));assert(!JSON.stringify(f.timings).includes('synthetic-startup'));
});

test('ordinary clients keep their original response shape and do not emit test-app startup telemetry',async t=>{
 const f=await fixture(t,{testApp:false});const result=await f.engine.start(f.actor,{requestKey:randomUUID(),sdp:'v=0'});
 assert.equal(result.providerReady,undefined);assert.equal(f.timings.length,0);
});
