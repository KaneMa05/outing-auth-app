'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {LiveEngine}=require('../lib/interview-live-engine');
function fixture(testApp){
 const calls=[],sent=[];const actor={type:'student',id:'synthetic-owner',testApp};
 const live={run:{id:'a1111111-1111-4111-8111-111111111111',session_format:'focused12',quotaVersion:1,deadline:'2099-01-01T00:00:00Z'},actor,started:false,ending:false,recorder:{sizes:{input:96_000,output:24_000}},current:{question:'합성 질문'},connection:{send:e=>sent.push(e)}};
 const engine=new LiveEngine({now:()=>1_000_000,invoke:async(action,a,b)=>{calls.push(action);if(action==='begin_clock')return {startedAt:'2099-01-01T00:00:00Z',deadline:'2099-01-01T00:20:00Z'};if(action==='consume_attempt'){live.recorder.sizes.input+=48_000;return {remainingTotal:9};}return {run:{id:live.run.id}};},provider:{},storage:{},spool:''});engine.sessions.set(live.run.id,live);return {engine,actor,live,calls,sent};
}
test('test app receives the existing input PCM clock at begin without exporting audio or changing debit/idempotency',async()=>{
 const {engine,actor,live,calls}=fixture(true);const value=await engine.command(actor,{action:'begin',runId:live.run.id});
 assert.deepEqual(value.recordingClock,{inputBytes:144_000,sampleRate:24000,bytesPerSample:2,processingMilliseconds:0});assert.equal(value.remainingTotal,9);assert.equal(calls.filter(x=>x==='consume_attempt').length,1);
 live.recorder.sizes.input+=48_000;const again=await engine.command(actor,{action:'begin',runId:live.run.id});assert.equal(again.recordingClock.inputBytes,192_000);assert.equal(calls.filter(x=>x==='consume_attempt').length,1);
 assert.equal('output' in value.recordingClock,false);assert.equal('audio' in value.recordingClock,false);
});
test('ordinary interview begin retains its previous response and question flow',async()=>{
 const {engine,actor,live,sent}=fixture(false);const value=await engine.command(actor,{action:'begin',runId:live.run.id});assert.equal(value.recordingClock,undefined);assert.equal(value.remainingTotal,9);assert.equal(sent.length,1);assert.equal(sent[0].type,'session.commentary.append');
});
