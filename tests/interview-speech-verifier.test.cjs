'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createSpeechVerifier}=require('../lib/interview-speech-verifier.cjs');
const {createProvider}=require('../lib/interview-live-provider');
const {speech}=require('./helpers/interview-pcm.cjs');
const {wavHeader}=require('../lib/interview-live-storage');
const pcm=Buffer.from(speech(1000),'base64');
const response=text=>({ok:true,text:async()=>JSON.stringify({text,usage:{type:'duration',seconds:1}})});
const original=global.fetch;let external=0;
test.before(()=>{global.fetch=async()=>{external++;throw Error('No external requests');};});
test.after(()=>{global.fetch=original;assert.equal(external,0);});
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}

test('independent verifier submits exactly the frozen PCM as a 24kHz WAV without question/caption prompts',async()=>{
 const usage=[],runId='synthetic-run';let calls=0;
 const verify=createSpeechVerifier({key:'synthetic-key',model:'gpt-transcribe',onUsage:async e=>usage.push(e),fetchImpl:async(url,options)=>{
  calls++;assert.equal(url,'https://api.openai.com/v1/audio/transcriptions');assert.equal(options.redirect,'error');
  assert.deepEqual([...options.body.keys()].sort(),['file','languages[]','model']);assert.equal(options.body.get('model'),'gpt-transcribe');assert.equal(options.body.get('languages[]'),'ko');
  const submitted=Buffer.from(await options.body.get('file').arrayBuffer());assert.deepEqual(submitted,Buffer.concat([wavHeader(pcm.length),pcm]));
  return response('검증할 발화입니다.');
 }});
 assert.equal(await verify(pcm,{runId}),'검증할 발화입니다.');assert.equal(calls,1);assert.equal(usage.length,2);assert(usage.every(e=>e.runId===runId));
 assert.equal(usage[0].status,'unconfirmed');assert.equal(usage[1].status,'reported');assert.equal(usage[0].eventKey,usage[1].eventKey);
});
test('short acknowledgments use a valid 24kHz WAV without padding or resampling away input content',async()=>{
 const short=Buffer.from(speech(200),'base64');let seconds;
 const verify=createSpeechVerifier({key:'k',model:'gpt-transcribe',onUsage:async e=>{seconds=e.usage.submittedSeconds;},fetchImpl:async(_url,options)=>{
  const wav=Buffer.from(await options.body.get('file').arrayBuffer());assert.equal(wav.readUInt32LE(24),24000);assert.deepEqual(wav.subarray(44),short);return response('네.');
 }});assert.equal(await verify(short,{runId:'r'}),'네.');assert.equal(seconds,0.2);
});
test('budget rejection happens before dispatch and a failed/unknown paid response is never retried',async()=>{
 let calls=0;
 const verify=createSpeechVerifier({key:'k',model:'gpt-transcribe',onUsage:async()=>{throw Error('interview_budget_limit');},fetchImpl:async()=>{calls++;return response('text');}});
 await assert.rejects(verify(pcm),/speech_verification_unavailable/);assert.equal(calls,0);
 for(const kind of ['http','lost','invalid-json','missing-text']){
  calls=0;const fail=createSpeechVerifier({key:'k',model:'gpt-transcribe',fetchImpl:async()=>{calls++;if(kind==='lost')throw Error('uncertain');if(kind==='http')return {ok:false};return {ok:true,text:async()=>kind==='invalid-json'?'not json':'{}'};}});
  await assert.rejects(fail(pcm),/speech_verification_unavailable/);assert.equal(calls,1);
 }
});
test('cancel during budget reservation never starts a late paid call and settles known zero usage',async()=>{
 const gate=deferred(),controller=new AbortController(),usage=[];let calls=0;
 const verify=createSpeechVerifier({key:'k',model:'gpt-transcribe',onUsage:async e=>{usage.push(e);if(usage.length===1)await gate.promise;},fetchImpl:async()=>{calls++;return response('text');}});
 const work=verify(pcm,{signal:controller.signal});controller.abort();gate.resolve();await assert.rejects(work,/speech_verification_unavailable/);
 assert.equal(calls,0);assert.equal(usage.length,2);assert.equal(usage[1].usage.seconds,0);assert.equal(usage[1].usd,0);
});
test('timeout aborts the single dispatched request without a retry',async()=>{
 let calls=0,aborted=false;
 const verify=createSpeechVerifier({key:'k',model:'gpt-transcribe',timeoutMs:5,fetchImpl:async(_url,options)=>{
  calls++;return new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>{aborted=true;reject(Error('timeout'));},{once:true});});
 }});await assert.rejects(verify(pcm),/speech_verification_unavailable/);assert(aborted);assert.equal(calls,1);
});
test('Live adapter keeps the selected live voice model and delegates only verification to the configured transcriber',async()=>{
 let model;
 const provider=createProvider({key:'k',liveModel:'gpt-live-1',followupModel:'gpt-6.1-sol',transcriberModel:'configured-transcriber',WebSocket:class {},fetchImpl:async(_url,options)=>{model=options.body.get('model');assert.equal(options.body.get('language'),'ko');return response('완료');}});
 assert.equal(provider.liveModel,'gpt-live-1');assert.equal(await provider.verifySpeech(pcm,{runId:'synthetic'}),'완료');assert.equal(model,'configured-transcriber');
});
