'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {LiveEngine}=require(process.env.INTERVIEW_ENGINE_SOURCE_ROOT?process.env.INTERVIEW_ENGINE_SOURCE_ROOT+'/lib/interview-live-engine':'../lib/interview-live-engine');
const {speech}=require('./helpers/interview-pcm.cjs');
const {acknowledgeInput}=require('./helpers/interview-live-transport.cjs');
const offer='v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n',answer=offer;
let external=0;const originalFetch=global.fetch;test.before(()=>{global.fetch=async()=>{external++;throw Error('No external requests');};});test.after(()=>{global.fetch=originalFetch;assert.equal(external,0);});
async function fixture(t,{autoUnmute=true,answerSdp=answer,approved=true,questions=null,fixedMode=false,verifySpeech=null,onGet=null,autoBegin=true,narrator=null,runId=null,jobFollowupLimit=null}={}){
 let now=1000000,receive,created=0;const epoch=now,states=[],messages=[],saved=[],closed=[];
 const run={id:runId||randomUUID(),session_format:'focused12',completion_policy:'questions_complete',no_answer_seconds:4,recording_state:'pending',job_followup_limit:jobFollowupLimit,
  questions:questions||[{id:'job-1',category:'job',prompt:'집행유예에 대해 말씀해 주시겠습니까?'},{id:'p-2',category:'personality',prompt:'지원 동기를 말씀해 주시겠습니까?'}]};
 const actor={type:'student',id:'synthetic-approved',testApp:true,focused12:true,...(approved?{approvedPlayback:true}:{})};
 if(fixedMode){
  const fixed=require('../lib/interview-fixed-voice.cjs');
  Object.assign(run,{session_format:'mixed15',test_scenario_id:fixed.plan.id,test_scenario_version:fixed.versionHash,
   questions:fixed.plan.questions.map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:q.category}))});
  Object.assign(actor,{mixed15:true,fixedVoiceTest:fixed.plan.id});
 }
 const engine=new LiveEngine({narrator,now:()=>now,optimizeFollowups:false,invoke:async(action,_a,b)=>{
  if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:new Date(now+900000).toISOString()};
  if(action==='get')await onGet?.(b);
  if(action==='save')saved.push(structuredClone(b));if(action==='closed')closed.push(b);return {run};
 },provider:{verifySpeech:async(audio,options)=>verifySpeech?verifySpeech(audio,options):engine.sessions.get(run.id)?.playback.text,create:async()=>{created++;return {id:'live_synthetic',sdp:answerSdp};},attach:async(_id,cb)=>{receive=cb;return {send:e=>{messages.push(e);if(autoUnmute||e.type!=='session.input_audio.unmute')acknowledgeInput(e,receive);if(e.type==='session.close')receive({type:'session.closed'});},destroy(){}};},closeSession:async()=>true,followup:async context=>({turnComplete:true,ask:true,question:'그 조건을 확인하신 방법을 말씀해 주시겠습니까?',evidence:context.answer.slice(0,4)})},
 recorder:()=>({sizes:{input:0},append(channel,data){if(channel==='input')this.sizes.input+=Buffer.byteLength(data,'base64');},close(){}}),storage:{upload:async()=>{}},cleanup(){}});
 engine.onState=(_id,event)=>states.push(event);
 const start=await engine.start(actor,{requestKey:randomUUID(),sdp:offer,...(approved?{playbackProtocol:'approved-pcm-v1'}:{})});
 const live=engine.sessions.get(run.id);if(autoBegin)await engine.command(actor,{action:'begin',runId:run.id});t.after(()=>engine.finish(live,'interrupted'));
 const f={engine,actor,run,live,start,states,messages,saved,closed,created:()=>created,clock:ms=>{now=epoch+ms;},event:e=>receive({...e,event_id:randomUUID()}),command:async(action,id=live.playback?.id)=>engine.command(actor,{action,runId:run.id,utteranceId:id}),async pulse(ms){now=epoch+ms;await engine.pulseFocused(live);await live.autoAdvancePromise;}};
 f.generate=async({text=live.playback.text,startMs=0,duration=1000,at=0,waitForVerification=true}={})=>{f.clock(at);f.event({type:'session.output_audio.delta',delta:speech(duration),start_ms:startMs,end_ms:startMs+duration});f.event({type:'session.output_transcript.delta',delta:text,start_ms:startMs,end_ms:startMs+duration});await f.pulse(at+800);if(waitForVerification)await live.playback?.verificationPromise;return live.playback;};
 return f;
}
async function heard(f,{startMs=0,at=0}={}){const p=await f.generate({startMs,at});assert.equal(p.phase,'queued');f.clock(at+900);await f.command('playback_started',p.id);f.clock(at+1900);await f.command('playback_finished',p.id);return p;}
test('opt-in start requires exact capability and the retained-muted RTC transport before attachment',async t=>{
 const f=await fixture(t);assert.equal(f.start.playbackProtocol,'approved-pcm-v1');assert.equal(f.created(),1);
 await assert.rejects(f.engine.start(f.actor,{requestKey:randomUUID(),sdp:offer}),/invalid_request/);
 await assert.rejects(f.engine.start(f.actor,{requestKey:randomUUID(),sdp:offer.replace('sendrecv','sendonly'),playbackProtocol:'approved-pcm-v1'}),/approved_playback_media_unavailable/);
 await assert.rejects(f.engine.start({...f.actor,approvedPlayback:false},{requestKey:randomUUID(),sdp:offer,playbackProtocol:'approved-pcm-v1'}),/invalid_request/);
});
test('an unsupported provider answer is rejected after one synthetic create and before begin',async t=>{
 await assert.rejects(fixture(t,{answerSdp:answer.replace('sendrecv','sendonly')}),/approved_playback_media_unavailable/);
 await assert.rejects(fixture(t,{answerSdp:answer.replace('sendrecv','recvonly')}),/approved_playback_media_unavailable/);
});
test('provider PCM/transcript alone never starts voice UI, confirms delivery or starts an answer clock',async t=>{
 const f=await fixture(t);const p=await f.generate();
 assert.equal(p.phase,'queued');assert.equal(f.live.focus.waiting,true);assert.equal(f.live.focus.deliveryConfirmed,false);assert.equal(f.live.focus.answerStartedAt,null);assert.equal(f.live.spoken,'');assert.equal(f.live.firstAudibleAt,undefined);
 assert(!f.states.some(e=>e.type==='interview.voice'&&e.speaking));assert(f.messages.some(e=>e.type==='session.input_audio.unmute'));assert.equal(f.live.providerInputMuted,false);
 assert.deepEqual(f.states.filter(e=>e.type.startsWith('interview.playback.')).map(e=>e.type),['interview.playback.begin','interview.playback.chunk','interview.playback.chunk','interview.playback.commit']);
});
test('stale, duplicate and physically early completion ACKs cannot open input',async t=>{
 const f=await fixture(t),p=await f.generate();f.clock(900);
 assert((await f.command('playback_finished',p.id)).ignored);assert((await f.command('playback_started',randomUUID())).ignored);
 await f.command('playback_started',p.id);assert((await f.command('playback_started',p.id)).ignored);
 f.clock(1000);assert((await f.command('playback_finished',p.id)).ignored);assert.equal(f.live.focus.waiting,true);
 f.clock(1900);await f.command('playback_finished',p.id);assert.equal(f.live.focus.waiting,false);assert.equal(f.live.focus.muted,false);assert.equal(f.live.focus.answerStartedAt,1001900);
 assert((await f.command('playback_finished',p.id)).ignored);assert.equal(f.live.spoken,p.text);assert.equal(f.engine.snapshot(f.live).question,f.run.questions[0].prompt);
});
test('input must be armed before a playback event reaches the phone; the four-second clock still starts after completion',async t=>{
 const f=await fixture(t,{autoUnmute:false});await f.generate();assert.equal(f.live.playback.phase,'arming');
 assert(!f.states.some(e=>e.type==='interview.playback.begin'));await f.pulse(5000);assert.equal(f.live.turns.length,0);
 const request=f.messages.filter(e=>e.type==='session.input_audio.unmute').at(-1);f.clock(6000);f.event({type:'session.input_audio.unmuted',client_event_id:request.event_id});
 assert.equal(f.live.playback.phase,'queued');assert.equal(f.live.focus.muted,true);assert.equal(f.live.focus.answerStartedAt,null);
 const id=f.live.playback.id;f.clock(6100);await f.command('playback_started',id);f.clock(7100);await f.command('playback_finished',id);
 assert.equal(f.live.focus.muted,false);assert.equal(f.live.focus.answerStartedAt,1007100);await f.pulse(11099);assert.equal(f.live.turns.length,0);
});
test('trusted socket receive timing excludes authorization delay without accepting an early finished ACK',async t=>{
 const f=await fixture(t),p=await f.generate();
 f.clock(5000);await f.engine.command(f.actor,{action:'playback_started',runId:f.run.id,utteranceId:p.id},{receivedAt:1000900});
 assert.equal(f.live.playback.startedAt,1000900);
 const early=await f.engine.command(f.actor,{action:'playback_finished',runId:f.run.id,utteranceId:p.id},{receivedAt:1001000});
 assert.equal(early.ignored,true);assert.equal(early.retryAfterMs,650);assert.equal(f.live.focus.muted,true);
 const finished=await f.engine.command(f.actor,{action:'playback_finished',runId:f.run.id,utteranceId:p.id},{receivedAt:1001900});
 assert.equal(finished.ignored,undefined);assert.equal(f.live.focus.muted,false);
});
test('later unapproved output cannot reopen delivery, extend the answer boundary or contaminate the saved question',async t=>{
 const f=await fixture(t);const p=await heard(f),boundary=f.live.focus.audioEndAt,stored=f.engine.snapshot(f.live);
 f.clock(2200);f.event({type:'session.output_audio.delta',delta:speech(3000),start_ms:2000,end_ms:5000});f.event({type:'session.output_transcript.delta',delta:'정답은 이렇습니다. 다음으로 강점을 말씀해 주시겠습니까?',start_ms:2000,end_ms:5000});await f.pulse(2500);
 assert.equal(f.live.focus.audioEndAt,boundary);assert.equal(f.live.focus.waiting,false);assert.equal(f.live.spoken,p.text);assert.equal(f.engine.snapshot(f.live).spokenQuestion,stored.spokenQuestion);assert(!f.states.some(e=>e.type==='interview.voice'&&e.speaking));
});
test('actual playback/input boundary rejects buffered question echo but accepts subsequent real microphone speech',async t=>{
 const f=await fixture(t);f.clock(100);f.event({type:'session.input_audio.append',audio:speech(100),start_ms:0,end_ms:100});await heard(f);
 f.clock(2000);f.event({type:'session.input_audio.append',audio:speech(100),start_ms:1000,end_ms:1100});f.event({type:'session.input_transcript.delta',delta:'집행유예에 대해 말씀해 주시겠습니까?',start_ms:1000,end_ms:1100});assert.equal(f.live.answer,'');
 f.clock(2300);f.event({type:'session.input_audio.append',audio:speech(300),start_ms:2000,end_ms:2300});f.event({type:'session.input_transcript.delta',delta:'저는 재판에서 정한 조건을 지키는 제도라고 생각합니다.',start_ms:2000,end_ms:2300});assert.match(f.live.answer,/재판/);
});
test('autonomous or incomplete output gets at most one retry and never an unreviewed fallback',async t=>{
 const f=await fixture(t);await f.generate({text:f.live.playback.text+' 정답은 다음과 같습니다.'});assert.equal(f.live.focus.deliveryRetries,1);assert.equal(f.states.filter(e=>e.type==='interview.playback.begin').length,0);
 await f.generate({text:f.live.playback.text+' 정답은 다음과 같습니다.',startMs:1100,at:900});assert.equal(f.live.ending,true);assert.equal(f.closed.at(-1).state,'interrupted');assert.equal(f.states.filter(e=>e.type==='interview.playback.begin').length,0);
});
test('missing evidence is bounded by 45 seconds rather than the former first-question ten-second timeout',async t=>{
 const f=await fixture(t);await f.pulse(11000);assert.equal(f.live.ending,false);await f.pulse(45000);assert.equal(f.live.ending,true);assert.equal(f.closed.at(-1).state,'interrupted');
});
test('closing finishes only after approved closing audio is actually played, not the former 6.5-second timer',async t=>{
 const f=await fixture(t);await heard(f);f.live.completed=true;f.engine.say(f.live,'수고하셨습니다.');assert.equal(f.live.playback.kind,'closing');assert.equal(f.live.timer,undefined);
 const p=await f.generate({startMs:2000,at:2000});f.clock(2900);await f.command('playback_started',p.id);assert.equal(f.live.ending,false);f.clock(3900);await f.command('playback_finished',p.id);assert.equal(f.closed.at(-1).state,'completed');assert.equal(f.live.ending,true);
});
test('a safe retry notice is approved through the same route, keeps the accepted answer and waits for explicit retry',async t=>{
 const f=await fixture(t);await heard(f);f.live.answer='저는 조건을 지키는 제도라고 답변했습니다.';f.engine.say(f.live,'추가 질문을 준비하지 못했습니다. 잠시 후 답변 완료 버튼으로 다시 진행해 주세요.');assert.equal(f.live.playback.kind,'notice');assert.equal(f.live.focus.muted,true);
 await heard(f,{startMs:2000,at:2000});f.engine.syncAnswer(f.live);assert.equal(f.live.answer,'저는 조건을 지키는 제도라고 답변했습니다.');assert.equal(f.live.focus.muted,false);
});
test('a fully played approved question leaves four actual seconds before no-answer transition and adds one category bridge',async t=>{
 const f=await fixture(t);await heard(f);await f.pulse(5899);assert.equal(f.live.turns.length,0);await f.pulse(5900);
 assert.equal(f.live.turns.length,1);assert.equal(f.live.turns[0].completionReason,'no_answer');assert.equal(f.live.index,1);
 assert.equal(f.live.playback.text,'답변이 없어 다음 질문으로 넘어가겠습니다. 이번에는 지원자님의 경험과 생각을 여쭙겠습니다. '+f.run.questions[1].prompt);
});
test('a real post-playback answer retains its two-second quiet transition and approved next-question route',async t=>{
 const f=await fixture(t);await heard(f);f.clock(2300);f.event({type:'session.input_audio.append',audio:speech(300),start_ms:2000,end_ms:2300});f.event({type:'session.input_transcript.delta',delta:'조건을 지켜야 한다고 생각합니다.',start_ms:2000,end_ms:2300});
 await f.pulse(4299);assert.equal(f.live.turns.length,0);await f.pulse(4300);assert.equal(f.live.turns.length,1);assert.equal(f.live.index,0);assert.equal(f.live.followups,1);assert.equal(f.live.focus.waiting,true);assert.equal(f.live.playback.kind,'question');
 assert.equal(f.live.playback.text,'네, 알겠습니다. 그 조건을 확인하신 방법을 말씀해 주시겠습니까?');
});
test('the ninety-second answer limit starts at actual playback completion and still owns the next question boundary',async t=>{
 const f=await fixture(t);await heard(f);f.clock(2300);f.event({type:'session.input_audio.append',audio:speech(300),start_ms:2000,end_ms:2300});f.event({type:'session.input_transcript.delta',delta:'제 판단은 이렇습니다.',start_ms:2000,end_ms:2300});
 f.clock(91899);f.event({type:'session.input_audio.append',audio:speech(100),start_ms:91799,end_ms:91899});await f.pulse(91899);assert.equal(f.live.index,0);
 await f.pulse(91900);assert.equal(f.live.index,1);assert.equal(f.live.turns[0].completionReason,'answer_limit');assert.equal(f.live.playback.kind,'question');assert.equal(f.live.focus.muted,true);
});

test('the existing hard ceiling interrupts an unfinished approved buffer even before its generation timeout',async t=>{
 const f=await fixture(t);f.live.startedAt=1000000-899500;await f.pulse(500);assert.equal(f.live.ending,true);assert.equal(f.closed.at(-1).state,'interrupted');assert(!f.states.some(e=>e.type==='interview.playback.begin'));
});

 test('first-question close preserves finite diagnostics before cancellation without content',async t=>{
  const f=await fixture(t),events=[];f.engine.preparation.onTiming=e=>events.push(e);
  await f.engine.finish(f.live,'interrupted');
  const d=events.find(e=>e.type==='interview.playback_failure');
  assert.equal(d.reason,'closed_before_first_playback');assert.equal(d.phase,'generating');assert.equal(d.audioChunks,0);
  assert(!JSON.stringify(d).includes(f.run.id));assert(!JSON.stringify(d).includes(f.live.current.question));
 });
 test('nonapproved clients do not emit playback diagnostics',async t=>{
  const f=await fixture(t,{approved:false}),events=[];f.engine.preparation.onTiming=e=>events.push(e);
  await f.engine.finish(f.live,'interrupted');assert(!events.some(e=>e.type==='interview.playback_failure'));
 });

test('official untimed microphone PCM is accepted only after playback/unmute and timed fresh transcription',async t=>{
 const f=await fixture(t);f.clock(100);f.event({type:'session.input_audio.append',audio:speech(100)});assert.equal(f.live.focus.pendingVoiceAt,null);
 await heard(f);f.clock(2300);f.event({type:'session.input_audio.append',audio:speech(300)});
 f.event({type:'session.input_transcript.delta',delta:'저는 규정과 현장 상황을 함께 검토했습니다.',start_ms:2000,end_ms:2300});
 assert.match(f.live.answer,/현장/);await f.pulse(2600);assert.equal(f.live.turns.length,0);
 await f.pulse(4300);assert.equal(f.live.turns.length,1);assert.equal(f.live.current.kind,'followup');
});
test('partial timing cannot bypass the independent microphone gate in the approved route',async t=>{
 const f=await fixture(t);await heard(f);f.clock(2300);
 for(const timing of [{start_ms:2000},{end_ms:2300},{start_ms:-1,end_ms:2300},{start_ms:2400,end_ms:2300}])f.event({type:'session.input_audio.append',audio:speech(300),...timing});
 f.event({type:'session.input_transcript.delta',delta:'오래된 음성입니다.',start_ms:2000,end_ms:2300});assert.equal(f.live.answer,'');assert.equal(f.live.focus.pendingVoiceAt,null);
});
test('streamed first question with approximate text timing and persistent quiet PCM reaches playback instead of the 45-second shutdown',async t=>{
 const f=await fixture(t),expected=f.live.playback.text;
 for(let at=0;at<2000;at+=200){f.clock(at);f.event({type:'session.output_audio.delta',delta:speech(200),start_ms:at,end_ms:at+200});}
 f.clock(2000);f.event({type:'session.output_transcript.delta',delta:expected,start_ms:500,end_ms:1800});
 for(let at=2000;at<=3200;at+=200){
  const bytes=Buffer.alloc(9600);for(let i=0;i<bytes.length;i+=2)bytes.writeInt16LE(60,i);
  f.clock(at);f.event({type:'session.output_audio.delta',delta:bytes.toString('base64'),start_ms:at,end_ms:at+200});await f.pulse(at);
 }
 assert.equal(f.live.ending,false);assert.equal(f.live.playback.phase,'queued');assert.equal(f.live.focus.waiting,true);
 const p=f.live.playback;f.clock(3300);await f.command('playback_started',p.id);f.clock(3300+p.clip.durationMs);await f.command('playback_finished',p.id);
 assert.equal(f.live.focus.waiting,false);assert.equal(f.live.focus.muted,false);assert(f.live.firstAudibleAt);
});
test('random job-first five-main interview follows answers into bounded followups and closes after actual closing playback',async t=>{
 const questions=Array.from({length:5},(_,i)=>({id:'main-'+i,category:i<3?'job':'personality',prompt:i<3?`직무 상황 ${i+1}의 판단 기준을 설명해 주시겠습니까?`:`지원자 경험 ${i+1}을 말씀해 주시겠습니까?`}));
 const f=await fixture(t,{questions,jobFollowupLimit:1});let generated=0;
 f.engine.provider.followup=async context=>({turnComplete:true,ask:context.remainingFollowups>0,question:context.remainingFollowups>0?`말씀하신 근거 ${++generated}을 확인하신 방법은 무엇입니까?`:'',evidence:context.remainingFollowups>0?context.answer.slice(0,4):''});
 for(let turn=0;turn<12;turn++){
  const at=turn*8000;await heard(f,{startMs:at,at});f.clock(at+2300);
  f.event({type:'session.input_audio.append',audio:speech(300)});f.event({type:'session.input_transcript.delta',delta:'저는 자료를 확인하고 규정에 따라 판단했습니다.',start_ms:at+2000,end_ms:at+2300});
  assert.match(f.live.answer,/규정/);await f.pulse(at+4300);assert.equal(f.live.turns.length,turn+1);assert.equal(f.live.lastError,null);
 }
 assert.equal(f.live.completed,true);assert.equal(f.live.playback.kind,'closing');assert.equal(f.live.playback.text,'수고하셨습니다.');assert.equal(f.closed.length,0);
 assert.deepEqual(f.live.turns.filter(x=>x.kind==='initial').map(x=>questions.find(q=>q.id===x.parentQuestionId).category),['job','job','job','personality','personality']);
 for(const q of questions)assert.equal(f.live.turns.filter(x=>x.parentQuestionId===q.id&&x.kind==='followup').length,q.category==='job'?1:2);
 await heard(f,{startMs:120000,at:120000});assert.equal(f.closed.at(-1).state,'completed');assert.equal(f.closed.at(-1).recordingState,'ready');assert(f.saved.some(x=>x.turns.length===12));
});

test('fixed twelve-question approved route records real untimed input and finishes without adaptive inference',async t=>{
 const fixed=require('../lib/interview-fixed-voice.cjs'),f=await fixture(t,{fixedMode:true}),ids=[];
 f.engine.provider.followup=async()=>assert.fail('Fixed mode cannot invoke adaptive followup generation');
 for(let turn=0;turn<12;turn++){
  ids.push(f.live.current.fixedStepId);const at=turn*8000;await heard(f,{startMs:at,at});f.clock(at+2300);
  f.event({type:'session.input_audio.append',audio:speech(300)});f.event({type:'session.input_transcript.delta',delta:turn===1?'잘 모르겠습니다.':'저는 조건과 절차를 확인한 뒤 판단했습니다.',start_ms:at+2000,end_ms:at+2300});
  await f.pulse(at+4300);assert.equal(f.live.turns.length,turn+1);
 }
 assert.deepEqual(ids,fixed.basics.map(s=>s.id));assert(f.live.completed);assert(f.live.turns.every(x=>x.fixedQuestionMatched));
 assert.equal(f.live.playback.text,'수고하셨습니다.');await heard(f,{startMs:120000,at:120000});assert.equal(f.closed.at(-1).state,'completed');assert.equal(f.closed.at(-1).recordingState,'ready');
});
test('untimed PCM during an unacknowledged unmute cannot start or finish an answer',async t=>{
 const f=await fixture(t,{autoUnmute:false});await f.generate();f.clock(2300);
 f.event({type:'session.input_audio.append',audio:speech(300)});f.event({type:'session.input_transcript.delta',delta:'이 답변은 입력 허용 전입니다.',start_ms:2000,end_ms:2300});
 assert.equal(f.live.answer,'');assert.equal(f.live.focus.pendingVoiceAt,null);await f.pulse(5000);assert.equal(f.live.turns.length,0);
});

function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
test('a test-app actor outside the narration allowlist retains the deployed Live playback path',async t=>{
 const narrator={enabledFor:()=>false,createSession:()=>{throw Error('Excluded actor reached narrator');}};
 const f=await fixture(t,{narrator});assert.equal(f.live.narration,undefined);assert(f.messages.some(e=>e.type==='session.instructions.append'));
 const p=await f.generate();assert.equal(p.phase,'queued');assert.equal(p.text,f.run.questions[0].prompt);
});
for(const fixedMode of [false,true])test(`${fixedMode?'fixed':'random'} isolated narration plays all questions, retains actual answers, records only heard PCM and closes on played closing`,async t=>{
 const reads=[],prepared=[],recorded=[];let stopped=0;
 const narrator={createSession:({authorize})=>({read:async text=>{
  await authorize();reads.push(text);const audio=Buffer.from(speech(400),'base64');
  return {audio,text,durationMs:400,sha256:require('node:crypto').createHash('sha256').update(audio).digest('hex')};
 },prepare:async texts=>prepared.push(...texts),close:()=>stopped++})};
 const f=await fixture(t,{narrator,fixedMode,jobFollowupLimit:1,questions:[0,1,2,3,4].map(i=>({id:'narration-'+i,category:i<3?'job':'personality',prompt:`업무 기준 ${i+1}에 대해 말씀해 주시겠습니까?`}))});
 f.engine.provider.verifySpeech=()=>{throw Error('Independent transcription must not be called for isolated narration');};
 let inferences=0;
 f.engine.provider.followup=async c=>{inferences++;return c.remainingFollowups?{turnComplete:true,ask:true,question:`판단 근거 ${c.asked.length}에 대해 말씀해 주시겠습니까?`,evidence:c.answer.slice(0,4)}:{turnComplete:true,ask:false,question:'',evidence:''};};
 const append=f.live.recorder.append.bind(f.live.recorder);f.live.recorder.append=(channel,audio,at)=>{if(channel==='output')recorded.push({audio,at});append(channel,audio,at);};
 f.event({type:'session.output_audio.delta',delta:speech(500),start_ms:0,end_ms:500});assert.equal(recorded.length,0);
 for(let n=0;n<20&&!f.live.ending;n++){
  const p=f.live.playback;await p.narrationPromise;await f.pulse(n*5000);assert.equal(p.phase,'queued');
  f.clock(n*5000+100);await f.command('playback_started',p.id);const count=recorded.length;await f.command('playback_started',p.id);assert.equal(recorded.length,count);
  f.clock(n*5000+500);await f.command('playback_finished',p.id);
  if(p.kind==='closing')break;
  f.clock(n*5000+700);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'기준을 확인하고 안전하게 처리했습니다.',start_ms:n*5000+500,end_ms:n*5000+700});
  await f.pulse(n*5000+2700);
 }
 assert(f.live.ending);await f.live.finishPromise;assert.equal(f.closed.at(-1).state,'completed',JSON.stringify({turns:f.live.turns.length,error:f.live.lastError}));assert.equal(f.live.turns.length,12);
 assert(f.live.turns.every(t=>t.answer==='기준을 확인하고 안전하게 처리했습니다.'));assert.equal(inferences,fixedMode?0:12);
 assert.equal(recorded.length,13);assert(prepared.includes('네, 알겠습니다.'));assert(stopped>=1);
 assert(!f.messages.some(e=>e.type==='session.instructions.append'),'Live must never be asked to narrate');
});
test('isolated narration preserves an answer and continues to the selected main when a paid followup response is unavailable',async t=>{
 const narrator={createSession:()=>({read:async text=>{const audio=Buffer.from(speech(400),'base64');return {text,audio,durationMs:400,sha256:require('node:crypto').createHash('sha256').update(audio).digest('hex')};},prepare:async()=>{},close(){}})};
 const f=await fixture(t,{narrator});await f.live.playback.narrationPromise;await f.pulse(0);const p=f.live.playback;
 f.clock(100);await f.command('playback_started',p.id);f.clock(500);await f.command('playback_finished',p.id);
 let calls=0;f.engine.provider.followup=async()=>{calls++;throw Error('provider_unavailable');};
 f.clock(700);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'제가 기준을 확인했습니다.',start_ms:500,end_ms:700});
 await f.pulse(2700);await f.live.playback.narrationPromise;
 assert.equal(calls,1);assert.equal(f.live.index,1);assert.equal(f.live.turns[0].completionReason,'followup_unavailable');assert.equal(f.live.turns[0].answer,'제가 기준을 확인했습니다.');
 assert.equal(f.live.current.kind,'initial');assert(!f.live.playback.text.includes('답변 완료'));assert(!f.live.ending);
});
test('two-second microphone silence owns a finished short answer even when semantic completion is false',async t=>{
 const f=await fixture(t);await heard(f);let context;
 f.engine.provider.followup=async c=>{context=c;return {turnComplete:false,ask:false,question:'',evidence:''};};
 f.clock(2100);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'네.',start_ms:2000,end_ms:2100});
 await f.pulse(4099);assert.equal(f.live.index,0);assert.equal(f.live.turns.length,0);
 await f.pulse(4100);assert.equal(context.answerCompletionPolicy,'application_silence_2s');
 assert.equal(f.live.index,1);assert.equal(f.live.turns[0].answer,'네.');assert.equal(f.live.turns[0].complete,true);
 assert.equal(f.live.turns[0].semanticCompletionAccepted,false);assert.equal(f.live.focus.waiting,true);
 assert.equal(f.live.playback.kind,'question');assert.match(f.live.playback.text,/네, 알겠습니다\./);
});
test('speech resumed during a semantic decision still cancels a pending silence transition',async t=>{
 const f=await fixture(t);await heard(f);const gate=deferred();
 f.engine.provider.followup=()=>gate.promise;
 f.clock(2100);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'우선 기준은',start_ms:2000,end_ms:2100});
 const pending=f.pulse(4100);await new Promise(r=>setImmediate(r));
 f.clock(4300);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'안전입니다.',start_ms:4200,end_ms:4300});
 gate.resolve({turnComplete:false,ask:false,question:'',evidence:''});await pending;
 assert.equal(f.live.index,0);assert.equal(f.live.turns.length,0);assert.match(f.live.answer,/안전입니다/);
});
test('an explicit repeat request repeats the same main instead of treating silence as a substantive answer',async t=>{
 const f=await fixture(t);await heard(f);f.engine.provider.followup=async()=>({turnComplete:false,ask:false,question:'',evidence:''});
 f.clock(2100);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'질문을 다시 말씀해 주시겠습니까?',start_ms:2000,end_ms:2100});
 await f.pulse(4100);assert.equal(f.live.index,0);assert.equal(f.live.turns.length,0);assert.equal(f.live.answer,'');
 assert.equal(f.live.playback.text,f.run.questions[0].prompt);assert.equal(f.live.repeatCounts['0:0'],1);
});
test('first question generation starts before begin without an introduction or premature playback/attempt clock',async t=>{
 const f=await fixture(t,{autoBegin:false}),p=f.live.playback;
 assert.equal(p.text,f.run.questions[0].prompt);assert(!f.live.started);assert(!f.live.startedAt);
 assert.equal(f.messages.filter(e=>e.type==='session.instructions.append').length,1);
 f.clock(100);f.event({type:'session.output_audio.delta',delta:speech(1000),start_ms:0,end_ms:1000});
 f.event({type:'session.output_transcript.delta',delta:p.text,start_ms:0,end_ms:1000});
 await f.pulse(900);assert.equal(p.phase,'generating');assert(!f.states.some(e=>e.type==='interview.playback.begin'));
 await f.command('begin');await f.pulse(1000);await p.verificationPromise;
 assert.equal(p.phase,'queued');assert.equal(f.messages.filter(e=>e.type==='session.instructions.append').length,1);
});
test('quiet background captions and question-time sound do not suppress the four-second no-answer notice',async t=>{
 const f=await fixture(t),p=await f.generate();f.clock(900);await f.command('playback_started',p.id);
 f.clock(1300);f.event({type:'session.input_audio.append',audio:speech(100)});
 f.event({type:'session.input_transcript.delta',delta:'잘못 인식된 소리',start_ms:1200,end_ms:1300});
 f.clock(1900);await f.command('playback_finished',p.id);assert.equal(f.live.answer,'');
 for(let at=2000;at<=5800;at+=100){f.clock(at);f.event({type:'session.input_audio.append',audio:speech(100,70)});}
 f.event({type:'session.input_transcript.delta',delta:'주변 잡음',start_ms:5700,end_ms:5800});
 await f.pulse(5900);assert.equal(f.live.turns[0].completionReason,'no_answer');
 assert.match(f.live.playback.text,/^답변이 없어 다음 질문으로 넘어가겠습니다\./);
});
test('a no-answer announcement survives one transcription mismatch and a second mismatch ends without unsafe playback',async t=>{
 const f=await fixture(t);await heard(f);await f.pulse(5900);
 const text=f.live.playback.text;f.engine.provider.verifySpeech=async()=>text+' 추가 발화';
 const first=await f.generate({at:6000,startMs:2000});assert.equal(f.live.focus.deliveryRetries,1);assert.equal(first.text,text);assert(!f.live.ending);
 await f.generate({at:8000,startMs:4000});assert(f.live.ending);
});
test('a mismatched no-answer read recovers with the complete notice and question on its single fresh attempt',async t=>{
 const f=await fixture(t);await heard(f);await f.pulse(5900);const text=f.live.playback.text;let calls=0;
 f.engine.provider.verifySpeech=async()=>++calls===1?'다른 음성':text;
 await f.generate({at:6000,startMs:2000});const recovered=await f.generate({at:8000,startMs:4000});
 assert.equal(calls,2);assert.equal(recovered.phase,'queued');assert.equal(recovered.text,text);assert(!f.live.ending);
 assert.equal(f.live.turns.length,1);assert.equal(f.live.turns[0].completionReason,'no_answer');
});
test('late extra caption cannot release 900ms of unreviewed speech: immutable candidate ASR must match before any wire event',async t=>{
 let calls=0;const extra=Buffer.from(speech(900,4000),'base64');
 const f=await fixture(t,{verifySpeech:async(pcm,options)=>{calls++;assert(pcm.subarray(48000,91200).equals(extra));assert.deepEqual(Object.keys(options).sort(),['runId','signal']);return f.live.playback.text+' 정답은 다음과 같습니다.';}});
 const p=f.live.playback;f.clock(1000);f.event({type:'session.output_audio.delta',delta:speech(1000),start_ms:0,end_ms:1000});f.event({type:'session.output_transcript.delta',delta:p.text,start_ms:0,end_ms:1000});
 f.clock(1900);f.event({type:'session.output_audio.delta',delta:extra.toString('base64'),start_ms:1000,end_ms:1900});f.clock(2100);f.event({type:'session.output_audio.delta',delta:Buffer.alloc(9600).toString('base64'),start_ms:1900,end_ms:2100});
 await f.pulse(2700);await p.verificationPromise;
 assert(!f.states.some(e=>e.type==='interview.playback.begin'),'unverified 900ms of speech must not reach the phone');assert.equal(calls,1);assert.equal(f.live.ending,false);assert.equal(f.live.focus.deliveryRetries,1);
});
test('late raw output cannot enter the immutable bytes sent to independent verification or the phone',async t=>{
 const gate=deferred();let sent;
 const f=await fixture(t,{verifySpeech:async pcm=>{sent=Buffer.from(pcm);return gate.promise;}});
 const p=await f.generate({waitForVerification:false});assert.equal(p.phase,'verifying');assert(!f.states.some(e=>e.type==='interview.playback.begin'));
 f.clock(1000);f.event({type:'session.output_audio.delta',delta:speech(900),start_ms:1000,end_ms:1900});f.event({type:'session.output_transcript.delta',delta:' 정답은 다음과 같습니다.',start_ms:1000,end_ms:1900});
 gate.resolve(p.text);await p.verificationPromise;assert.equal(p.phase,'queued');
 const wire=Buffer.concat(f.states.filter(e=>e.type==='interview.playback.chunk').map(e=>Buffer.from(e.audio,'base64')));
 assert.equal(sent.length,48000);assert.deepEqual(wire,sent);assert.equal(p.clip.audio.length,48000);
});
test('mutating verification input, missing verifier and uncertain verifier response never cause permissive playback or a paid retry',async t=>{
 for(const kind of ['mutated','missing','failed']){
  let calls=0;const f=await fixture(t,{verifySpeech:async pcm=>{calls++;if(kind==='failed')throw Error('sensitive provider response');pcm.fill(0);return f.live.playback.text;}});
  if(kind==='missing')delete f.engine.provider.verifySpeech;
  await f.generate();assert(f.live.ending);assert(!f.states.some(e=>e.type==='interview.playback.begin'));assert(calls<=1);assert.equal(f.live.focus.deliveryRetries,0);
 }
});
test('verification timeout and canceled-question results cannot later arm or replay a clip',async t=>{
 const gate=deferred();let calls=0;const f=await fixture(t,{verifySpeech:()=>{calls++;return gate.promise;}}),p=await f.generate({waitForVerification:false});
 await f.pulse(8800);assert(f.live.ending);assert.equal(calls,1);assert(p.verificationController.signal.aborted);
 gate.resolve(p.text);await p.verificationPromise;assert(!f.states.some(e=>e.type==='interview.playback.begin'));
});
test('superseded verification results cannot arm a newer read or replace its text',async t=>{
 const gate=deferred(),f=await fixture(t,{verifySpeech:()=>gate.promise}),p=await f.generate({waitForVerification:false});
 f.engine.ask(f.live,'기준을 다시 말씀해 주시겠습니까?');const current=f.live.playback;assert.notEqual(current.id,p.id);assert(p.verificationController.signal.aborted);
 gate.resolve(p.text);await p.verificationPromise;assert.equal(f.live.playback,current);assert.equal(current.phase,'generating');assert(!f.states.some(e=>e.type==='interview.playback.begin'));
});
test('immediate 200ms reply is consumed by the already armed provider and is never labeled no-answer',async t=>{
 const f=await fixture(t,{autoUnmute:false}),p=await f.generate();assert.equal(p.phase,'arming');
 const request=f.messages.findLast(e=>e.type==='session.input_audio.unmute');f.event({type:'session.input_audio.unmuted',client_event_id:request.event_id});assert.equal(p.phase,'queued');
 f.clock(900);await f.command('playback_started',p.id);f.clock(1900);await f.command('playback_finished',p.id);
 const count=f.messages.filter(e=>e.type==='session.input_audio.unmute').length;
 f.clock(2100);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'네.',start_ms:2000,end_ms:2100});
 assert.equal(f.live.answer,'네.');assert.equal(f.messages.filter(e=>e.type==='session.input_audio.unmute').length,count);await f.pulse(4100);assert.equal(f.live.turns[0].answer,'네.');assert.notEqual(f.live.turns[0].completionReason,'no_answer');
});
test('slow completion authorization retains a short reply exactly once without recording duplicate PCM',async t=>{
 const get=deferred();let block=false;
 const f=await fixture(t,{onGet:()=>block?get.promise:undefined}),p=await f.generate();f.clock(900);await f.command('playback_started',p.id);
 block=true;f.clock(1900);const finished=f.command('playback_finished',p.id);
 f.clock(2100);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'잘 모르겠습니다.',start_ms:2000,end_ms:2100});assert.equal(f.live.answer,'');
 f.clock(5000);block=false;get.resolve();await finished;
 assert.equal(f.live.answer,'잘 모르겠습니다.');assert.equal(f.live.recorder.sizes.input,9600);assert.equal(f.live.focus.answerStartedAt,1001900);assert.equal(f.live.playback,null);
 await f.pulse(5000);assert.equal(f.live.turns[0].answer,'잘 모르겠습니다.');assert.notEqual(f.live.turns[0].completionReason,'no_answer');
});
test('late completion message preserves post-playback observations using the already known playback duration',async t=>{
 const f=await fixture(t),p=await f.generate();f.clock(900);await f.command('playback_started',p.id);
 f.clock(2100);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'네.',start_ms:2000,end_ms:2100});assert.equal(f.live.answer,'');
 f.clock(2700);await f.command('playback_finished',p.id);assert.equal(f.live.answer,'네.');assert.equal(f.live.focus.answerStartedAt,1001900);
});
test('buffered microphone echo and an old answer during the question cannot become a fresh answer',async t=>{
 const f=await fixture(t),p=await f.generate();f.clock(900);await f.command('playback_started',p.id);
 f.clock(1500);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:p.text,start_ms:500,end_ms:1500});
 f.clock(1900);await f.command('playback_finished',p.id);assert.equal(f.live.answer,'');assert.equal(f.live.focus.pendingVoiceAt,null);
});
test('a delayed completion beyond the bounded quarantine fails visibly instead of fabricating no-answer',async t=>{
 const f=await fixture(t),p=await f.generate();f.clock(900);await f.command('playback_started',p.id);
 for(let at=2000;at<=14000;at+=1000){f.clock(at);f.event({type:'session.input_audio.append',audio:speech(100)});}
 await f.command('playback_finished',p.id);assert(f.live.ending);assert.equal(f.live.turns.length,0);assert(f.states.some(e=>e.type==='interview.delivery_error'));
});

test('different media/control network delays do not discard a complete immediate reply before the late start/finish markers',async t=>{
 const f=await fixture(t),p=await f.generate();
 // Phone plays at 900ms and ends at 1900ms, but its start marker takes 500ms.
 f.clock(1400);await f.command('playback_started',p.id);
 f.clock(2100);f.event({type:'session.input_audio.append',audio:speech(200)});f.event({type:'session.input_transcript.delta',delta:'네.',start_ms:2000,end_ms:2100});assert.equal(f.live.answer,'');
 f.clock(2700);await f.command('playback_finished',p.id);assert.equal(f.live.answer,'네.');await f.pulse(4100);assert.equal(f.live.turns[0].answer,'네.');assert.notEqual(f.live.turns[0].completionReason,'no_answer');
});
test('late question echo cannot erase a separate short answer retained in the armed read window',async t=>{
 const f=await fixture(t),p=await f.generate();f.clock(900);await f.command('playback_started',p.id);
 f.clock(1500);f.event({type:'session.input_audio.append',audio:speech(200)});
 f.clock(2100);f.event({type:'session.input_audio.append',audio:speech(200)});
 f.clock(2200);f.event({type:'session.input_transcript.delta',delta:f.live.current.question,start_ms:500,end_ms:1500});
 f.clock(2300);f.event({type:'session.input_transcript.delta',delta:'네.',start_ms:2000,end_ms:2100});
 f.clock(2700);await f.command('playback_finished',p.id);assert.equal(f.live.answer,'네.');
});

test('same 500ms provider-unmute latency preserves an immediate reply by moving readiness before phone playback',async t=>{
 const f=await fixture(t,{autoUnmute:false}),p=await f.generate();let startAt=900;
 // A phone starts as soon as an approved clip is available. The fake provider
 // always needs 500ms for unmute. Only the corrected route waits before output.
 if(p.phase==='arming'){
  f.clock(1300);const request=f.messages.findLast(e=>e.type==='session.input_audio.unmute');f.event({type:'session.input_audio.unmuted',client_event_id:request.event_id});startAt=1400;
 }
 f.clock(startAt);await f.command('playback_started',p.id);const endAt=startAt+1000;f.clock(endAt);await f.command('playback_finished',p.id);
 f.clock(endAt+200);f.event({type:'session.input_audio.append',audio:speech(200)});
 // Sideband PCM is reflected before muting; the model produces a caption only
 // when its own input was open. Do not invent a caption for dropped speech.
 if(f.live.providerInputMuted===false)f.event({type:'session.input_transcript.delta',delta:'네.',start_ms:endAt+50,end_ms:endAt+200});
 if(f.live.inputControl){f.clock(endAt+500);const request=f.messages.findLast(e=>e.type==='session.input_audio.unmute');f.event({type:'session.input_audio.unmuted',client_event_id:request.event_id});}
 await f.pulse(endAt+4500);assert.equal(f.live.recorder.sizes.input,9600);assert.equal(f.live.turns[0].answer,'네.');assert.notEqual(f.live.turns[0].completionReason,'no_answer');
});

test('expired or canceled authorization cannot start a late paid verification',async t=>{
 const gate=deferred();let blocked=false,calls=0;
 const f=await fixture(t,{onGet:()=>blocked?gate.promise:undefined,verifySpeech:async()=>{calls++;return f.live.playback.text;}});
 blocked=true;const p=await f.generate({waitForVerification:false});await f.pulse(8800);assert(f.live.ending);
 blocked=false;gate.resolve();await p.verificationPromise;assert.equal(calls,0);assert(!f.states.some(e=>e.type==='interview.playback.begin'));
});

function immediateNarrator(){return {createSession:()=>({read:async text=>{const audio=Buffer.from(speech(400),'base64');return {text,audio,durationMs:400,sha256:require('node:crypto').createHash('sha256').update(audio).digest('hex')};},prepare:async()=>{},close(){}})};}
test('isolated first question overlaps input preparation with native startup but releases no PCM or answer clock before begin',async t=>{
 const f=await fixture(t,{narrator:immediateNarrator(),autoBegin:false,autoUnmute:false}),p=f.live.playback;
 await p.narrationPromise;assert.equal(p.phase,'arming');
 const request=f.messages.findLast(e=>e.type==='session.input_audio.unmute');assert(request);
 f.clock(500);f.event({type:'session.input_audio.unmuted',client_event_id:request.event_id});
 assert.equal(p.phase,'armed');assert.equal(f.live.focus.answerStartedAt,null);assert.equal(f.live.started,false);
 assert(!f.states.some(e=>e.type==='interview.playback.begin'));
 const controls=f.messages.filter(e=>e.type==='session.input_audio.unmute').length;
 f.clock(1000);await f.command('begin');
 assert.equal(p.phase,'queued');assert(f.states.some(e=>e.type==='interview.playback.begin'));
 assert.equal(f.messages.filter(e=>e.type==='session.input_audio.unmute').length,controls);
 assert.equal(f.live.focus.answerStartedAt,null);
});
test('begin cannot publish prepared first-question PCM when attempt consumption fails',async t=>{
 const f=await fixture(t,{narrator:immediateNarrator(),autoBegin:false}),p=f.live.playback;
 await p.narrationPromise;assert.equal(p.phase,'armed');
 f.live.run.quotaVersion=1;const invoke=f.engine.invoke;
 f.engine.invoke=(action,...args)=>{if(action==='consume_attempt')throw Error('attempt_limit');return invoke(action,...args);};
 await assert.rejects(f.command('begin'),/attempt_limit/);
 assert.equal(f.live.started,false);assert(!f.states.some(e=>e.type==='interview.playback.begin'));
});

test('a completed first-question mismatch ends safely before playback and reports no transcript or unrelated error data',async t=>{
 const d=deferred(),narrator={createSession:()=>({read:()=>d.promise,prepare:async()=>{},close(){}})};
 const f=await fixture(t,{narrator}),p=f.live.playback,diagnostics=[];f.engine.preparation.report=e=>diagnostics.push(e);
 d.reject(Object.assign(Error('private provider error text'),{readerReason:'transcript_mismatch',chargeOutcome:'completed',validation:{expectedLength:24,streamLength:120,finalLength:120,streamMatches:false,finalMatches:false,transcript:'PRIVATE GENERATED TRANSCRIPT'}}));
 await p.narrationPromise;await f.live.finishPromise;
 assert.equal(f.closed.at(-1).state,'interrupted');assert.equal(f.live.turns.length,0);assert(!f.states.some(e=>e.type==='interview.playback.begin'));
 const event=diagnostics.find(e=>e.type==='interview.narration_failure');assert.deepEqual(event.validation,{expectedLength:24,streamLength:120,finalLength:120,streamMatches:false,finalMatches:false});
 assert(!JSON.stringify(diagnostics).includes('PRIVATE'));assert(!JSON.stringify(diagnostics).includes('private provider'));
});

for(const fixedMode of [false,true])test(`${fixedMode?'fixed':'random'} full higher-narrator transport reaches saved feedback after every main/followup and random third-main prewarm recovery`,async t=>{
 const {EventEmitter}=require('node:events'),{createQuestionReader}=require('../lib/interview-question-reader.cjs');
 const budget=await require('./helpers/interview-monthly-budget-fixture.cjs').fixture();await budget.migrate();
 const requests=[],usage=[],diagnostics=[];let failedThird=false;
 const providerUsage={input_tokens:299,output_tokens:213,input_token_details:{text_tokens:139,audio_tokens:160,cached_tokens:128,cached_tokens_details:{text_tokens:0,audio_tokens:128}},output_token_details:{text_tokens:74,audio_tokens:139}};
 class Socket extends EventEmitter{
  constructor(url){super();assert.equal(url,'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1');queueMicrotask(()=>this.emit('open'));}
  close(){}
  send(raw){const body=JSON.parse(raw).response,script=JSON.parse(body.input[0].content[0].text),text=script.response_text;requests.push(text);assert.equal(body.conversation,'none');assert.deepEqual(script,{response_text:text,require_repeat_verbatim:true});
   const invalid=!fixedMode&&!failedThird&&text==='업무 기준 3에 대해 말씀해 주시겠습니까?';if(invalid)failedThird=true;
   const spoken=invalid?text+' 정답은 이렇습니다.':text,id='resp_'+randomUUID(),emit=e=>this.emit('message',JSON.stringify({...e,event_id:randomUUID()}));
   queueMicrotask(()=>{emit({type:'response.created',response:{id}});emit({type:'response.output_audio.delta',response_id:id,delta:speech(400)});emit({type:'response.output_audio.done',response_id:id});emit({type:'response.output_audio_transcript.done',response_id:id,transcript:spoken});emit({type:'response.done',response:{id,status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_audio',transcript:spoken}]}],usage:providerUsage}});});
  }
 }
 const recordUsage=require('../lib/interview-monthly-budget.cjs').createLiveUsage({invoke:budget.invoke,record:async e=>usage.push(e)});
 const narrator=createQuestionReader({key:'synthetic',model:'gpt-realtime-2.1',WebSocket:Socket,onUsage:recordUsage,onDiagnostic:e=>diagnostics.push(e)});
 const f=await fixture(t,{runId:budget.runId,narrator,fixedMode,jobFollowupLimit:1,questions:[0,1,2,3,4].map(i=>({id:'full-'+i,category:i<3?'job':'personality',prompt:`업무 기준 ${i+1}에 대해 말씀해 주시겠습니까?`}))});t.after(()=>budget.db.close());
 let inferences=0;f.engine.provider.followup=async c=>{inferences++;return c.remainingFollowups?{turnComplete:true,ask:true,question:`판단 근거 ${c.asked.length}에 대해 말씀해 주시겠습니까?`,evidence:c.answer.slice(0,4)}:{turnComplete:true,ask:false,question:'',evidence:''};};
 f.engine.provider.verifySpeech=()=>{throw Error('Raw Live narration verification cannot be used by the isolated higher narrator');};
 for(let n=0;n<20&&!f.live.ending;n++){
  const p=f.live.playback;await p.narrationPromise;await f.pulse(n*9000);assert.equal(p.phase,'queued',JSON.stringify({phase:p.phase,error:f.live.lastError}));
  const began=n*9000+100,ended=began+p.clip.durationMs;
  f.clock(began);await f.command('playback_started',p.id);f.clock(ended);await f.command('playback_finished',p.id);
  if(p.kind==='closing')break;
  f.clock(ended+2200);f.event({type:'session.input_audio.append',audio:speech(2000)});f.event({type:'session.input_transcript.delta',delta:'기준을 확인하고 안전하게 처리했습니다.',start_ms:ended+200,end_ms:ended+2200});await f.pulse(ended+4200);
 }
 assert(f.live.ending);await f.live.finishPromise;assert.equal(f.closed.at(-1).state,'completed');assert.equal(f.closed.at(-1).recordingState,'ready');assert.equal(f.live.turns.length,12);assert.equal(inferences,fixedMode?0:12);
 assert(f.live.turns.every(turn=>turn.answer==='기준을 확인하고 안전하게 처리했습니다.'));assert(requests.length<=24);
 assert.equal(failedThird,!fixedMode);assert.equal(diagnostics.length,fixedMode?0:1);assert(usage.filter(e=>e.status==='reported').every(e=>e.usd>0));
 const run={...f.live.run,state:'completed',turns:f.live.turns,recording_state:'ready'};let processing=null,claimed=false,reportCalls=0;
 const reports=require('../lib/interview-openai-report.cjs').createReports({key:'synthetic',model:'gpt-6.1-sol',useQuoteCatalog:true,onUsage:recordUsage,
  invoke:async(action,_actor,body)=>{if(action==='claim'){if(claimed)return{claimed:false,processing};claimed=true;processing={state:'running'};return{claimed:true,processing};}if(action==='checkpoint'){processing={state:'running',report:body.report};return{processing};}if(action==='complete'){processing={state:'completed',report:body.report};return{processing};}if(action==='unknown')throw Error('Full-flow report unexpectedly failed');return{processing};},
  fetchImpl:async(_url,options)=>{reportCalls++;const input=JSON.parse(JSON.parse(options.body).input);assert(input.catalogId);const quoteId=input.turns[0].answerSegments[0].quoteId;
   const result={catalogId:input.catalogId,summary:'답변에서 안전 기준 확인 절차를 설명했습니다.',strengths:[{quoteId,feedback:'답변의 판단 기준이 드러납니다.'}],improvements:[],nextPractice:[],groupReviews:input.questionGroups.map(g=>({groupId:g.id,evidence:[{quoteId:input.turns.find(t=>t.groupId===g.id).answerSegments[0].quoteId}],remainingDetail:''}))};
   return{ok:true,text:async()=>JSON.stringify({status:'completed',id:'resp_report',usage:{input_tokens:1200,output_tokens:800},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(result)}]}]})};
  }});
 const result=await reports.request(f.actor,run);assert.equal(result.state,'completed');assert.equal(result.report.completedAnswers,12);assert.equal(result.report.analysis.strengths[0].quote,'기준을 확인하고 안전하게 처리했습니다.');assert.equal(result.report.audit.contextReview.groups.length,5);
 assert.deepEqual((await reports.get(f.actor,run.id)).report,result.report);await reports.request(f.actor,run);assert.equal(reportCalls,1);assert.equal(result.report.grade,null);assert.equal(result.report.score,null);
});
