'use strict';
// Default: a local WebRTC pair, no paid requests or microphone capture.
// Live mode requires explicit one-session approval and receives the key in memory.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {LiveEngine}=require('../../lib/interview-live-engine');
const {createProvider}=require('../../lib/interview-live-provider');
const fixed=require('../../lib/interview-fixed-voice.cjs');
const {heardQuestion}=require('../../lib/interview-live-policy');
const {speech}=require('../../tests/helpers/interview-pcm.cjs');

async function run({live=false,key,output}={}){
 if(live&&(process.env.RONPARK_APPROVED_LIVE_STARTUP_QA!=='one-session'||!key))throw Error('Explicit one-session Live approval and an in-memory key are required');
 const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
 const server=http.createServer((_req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><title>Synthetic Live startup QA</title>');});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 let browser,page,engine,pulse,timeout,runId,firstBrowserAudio,beginAt,providerCreates=0,questionEnded;
 const timings=[],usage=[];let resolveHeard,resolveEnded;
 const heard=new Promise(resolve=>{resolveHeard=resolve;}),ended=new Promise(resolve=>{resolveEnded=resolve;});
 const startedAt=Date.now();let result,error;
 try{
  browser=await chromium.launch({headless:true,...(process.env.STARTUP_QA_CHROME_PATH?{executablePath:process.env.STARTUP_QA_CHROME_PATH}:{}),args:['--autoplay-policy=no-user-gesture-required']});page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port);
  let callback;
  const provider=live?createProvider({key,liveModel:'gpt-live-1',onUsage:async event=>usage.push(event)}):{
   liveModel:'synthetic-local-peer',create:async sdp=>{providerCreates++;return {id:'live_synthetic',sdp:await page.evaluate(async offer=>{
    const remote=new RTCPeerConnection();window.qaRemote=remote;
    const context=new AudioContext();await context.resume();window.qaRemoteContext=context;
    const tone=context.createOscillator(),gain=context.createGain(),destination=context.createMediaStreamDestination();
    gain.gain.value=0;tone.frequency.value=220;tone.connect(gain).connect(destination);tone.start();window.qaGain=gain;
    remote.addTrack(destination.stream.getAudioTracks()[0],destination.stream);
    // Deliberately omit session.started: exercise provider + transport readiness.
    remote.ondatachannel=event=>{window.qaRemoteChannel=event.channel;};
    await remote.setRemoteDescription({type:'offer',sdp:offer});await remote.setLocalDescription(await remote.createAnswer());
    await new Promise(resolve=>{if(remote.iceGatheringState==='complete')resolve();else remote.addEventListener('icegatheringstatechange',()=>{if(remote.iceGatheringState==='complete')resolve();});});
    return remote.localDescription.sdp;
   },sdp)};},attach:async(_id,onEvent)=>{callback=onEvent;return {send:event=>{
    if(event.type==='session.commentary.append')void page.evaluate(()=>{window.qaGain.gain.value=.15;setTimeout(()=>{window.qaGain.gain.value=0;},700);});
    if(event.type==='session.commentary.append'){
     callback({type:'session.output_audio.delta',delta:speech(),start_ms:0,end_ms:100});
     callback({type:'session.output_transcript.delta',delta:'면접을 시작하겠습니다. '+fixed.plan.questions[0].spokenPrompt});
    }
    if(event.type==='session.close')callback({type:'session.closed'});
   },destroy(){}};},closeSession:async()=>true,followup:async()=>{throw Error('Unexpected follow-up request');}
  };
  if(live){const create=provider.create;provider.create=async(...args)=>{providerCreates++;if(providerCreates>1)throw Error('Paid session retry prohibited');return create(...args);};}
  const actor={type:'student',id:'synthetic-startup-qa',testApp:true,mixed15:true,fixedVoiceTest:fixed.plan.id};
  const runRecord={id:randomUUID(),session_format:'mixed15',test_scenario_id:fixed.plan.id,test_scenario_version:fixed.versionHash,
   questions:fixed.plan.questions.map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:q.category})),deadline:new Date(Date.now()+1200000).toISOString()};
  engine=new LiveEngine({provider,onTiming:event=>timings.push(event),recordUsage:async event=>usage.push(event),invoke:async action=>{
   if(action==='begin_clock')return {startedAt:new Date().toISOString(),deadline:new Date(Date.now()+1200000).toISOString()};
   return {run:runRecord};
  },recorder:()=>({sizes:{input:0},append(channel,data){if(channel==='input')this.sizes.input+=Buffer.byteLength(data,'base64');},close(){}}),storage:{upload:async()=>{}},cleanup(){}});
  engine.onState=(_id,event)=>{if(event.type==='interview.voice'&&event.speaking===false&&firstBrowserAudio){questionEnded=Date.now();resolveEnded();}};
  await page.exposeFunction('qaStart',async sdp=>{
   const response=await engine.start(actor,{requestKey:randomUUID(),sdp});runId=response.runId;
   pulse=setInterval(()=>{const session=engine.sessions.get(runId);if(session)void engine.pulseFocused(session);},100);
   return response;
  });
  await page.exposeFunction('qaBegin',async()=>{beginAt=Date.now();return engine.command(actor,{action:'begin',runId});});
  await page.exposeFunction('qaHeard',metadata=>{if(!firstBrowserAudio){firstBrowserAudio={at:Date.now(),...metadata};resolveHeard();}});
  const operation=page.evaluate(async()=>{
   const context=new AudioContext();await context.resume();window.qaContext=context;
   // A zero-gain synthetic track keeps RTP active. No getUserMedia or real microphone.
   const tone=context.createOscillator(),gain=context.createGain(),destination=context.createMediaStreamDestination();
   gain.gain.value=0;tone.connect(gain).connect(destination);tone.start();
   const peer=new RTCPeerConnection();window.qaPeer=peer;peer.addTrack(destination.stream.getAudioTracks()[0],destination.stream);
   const channel=peer.createDataChannel('oai-events');let providerReady=false,remoteApplied=false,sessionStarted=false,beginRequested=false;
   const maybeBegin=async()=>{const transportReady=channel.readyState==='open'||['connected','completed'].includes(peer.iceConnectionState);
    if(!beginRequested&&remoteApplied&&(sessionStarted||providerReady&&transportReady)){beginRequested=true;await window.qaBegin();}
   };
   channel.onopen=()=>void maybeBegin();peer.oniceconnectionstatechange=()=>void maybeBegin();
   channel.onmessage=event=>{const e=JSON.parse(event.data);if(e.type==='session.started'){sessionStarted=true;void maybeBegin();}};
   peer.ontrack=event=>{
    const audio=new Audio();audio.autoplay=true;audio.srcObject=event.streams[0]||new MediaStream([event.track]);void audio.play();
    const analyser=context.createAnalyser();analyser.fftSize=2048;context.createMediaStreamSource(audio.srcObject).connect(analyser);
    const samples=new Float32Array(analyser.fftSize);let reported=false;
    window.qaMeter=setInterval(()=>{if(reported)return;analyser.getFloatTimeDomainData(samples);const rms=Math.sqrt(samples.reduce((n,x)=>n+x*x,0)/samples.length);
     if(rms>.0015){reported=true;void window.qaHeard({rms,frontendStartedEventSeen:sessionStarted,mediaConnected:true});}
    },20);
   };
   await peer.setLocalDescription(await peer.createOffer());
   await new Promise(resolve=>{if(peer.iceGatheringState==='complete')resolve();else peer.addEventListener('icegatheringstatechange',()=>{if(peer.iceGatheringState==='complete')resolve();});});
   const response=await window.qaStart(peer.localDescription.sdp);providerReady=response.providerReady===true;
   await peer.setRemoteDescription({type:'answer',sdp:response.sdp});remoteApplied=true;await maybeBegin();
  });
  const deadline=new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('First-question verification exceeded its bounded window')),35000);});
  await Promise.race([(async()=>{await operation;await heard;await ended;})(),deadline]);
  const session=engine.sessions.get(runId),normalize=text=>text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
  const firstQuestionMatched=normalize(heardQuestion(session?.spoken||''))===normalize(fixed.plan.questions[0].spokenPrompt);
  if(!firstQuestionMatched)throw Error('Audible output did not match the supplied first question');
  result={mode:live?'live-one-session':'local-webrtc-pair',passed:true,model:provider.liveModel,providerCreates,firstAudioFromStartMs:firstBrowserAudio.at-startedAt,
   firstAudioAfterBeginMs:firstBrowserAudio.at-beginAt,frontendStartedEventSeen:firstBrowserAudio.frontendStartedEventSeen,questionOutputEnded:!!questionEnded,
   firstQuestionMatched,generatedTranscriptCharacters:session?.spoken.length||0,timings};
 }catch(cause){error=cause;result={mode:live?'live-one-session':'local-webrtc-pair',passed:false,providerCreates,error:cause.message,timings};}
 finally{
  clearInterval(pulse);clearTimeout(timeout);
  const sessions=engine?[...engine.sessions.values()]:[];
  await Promise.allSettled(sessions.map(session=>engine.finish(session,'interrupted')));
  result.providerClosed=sessions.every(session=>session.closed===true);
  if(providerCreates&&!result.providerClosed){error=Error('Provider closure was not confirmed');result.passed=false;result.error=error.message;}
  result.usage=usage.map(e=>({kind:e.kind,model:e.model,status:e.status,usage:e.usage,usd:e.usd}));
  await browser?.close();await new Promise(resolve=>server.close(resolve));
  if(output){fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n',{mode:0o600});}
 }
 if(error)throw Object.assign(Error(result.error),{result});return result;
}
if(require.main===module)run({live:process.argv.includes('--live'),key:process.env.OPENAI_API_KEY,output:process.env.STARTUP_QA_OUTPUT}).then(result=>console.log(JSON.stringify(result)),error=>{console.error(JSON.stringify(error.result||{error:error.message}));process.exitCode=1;});
module.exports={run};
