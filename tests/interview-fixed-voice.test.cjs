'use strict';
const {acknowledgeInput,spokenContent,spokenCommands}=require('./helpers/interview-live-transport.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
const fixed=require('../lib/interview-fixed-voice.cjs'),script=require('../docs/testing/interview-fixed-voice-v1-script.json');
const {LiveEngine}=require('../lib/interview-live-engine');
const {speech}=require('./helpers/interview-pcm.cjs');
const {createHandler,configuration}=require('../api/interview-live');
const actor={type:'student',id:'ip-a',testApp:true,mixed15:true,fixedVoiceTest:fixed.plan.id};
function run(){return {id:randomUUID(),session_format:'mixed15',completion_policy:'questions_complete',test_scenario_id:fixed.plan.id,test_scenario_version:fixed.versionHash,questions:fixed.plan.questions.map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:q.category}))};}
async function runtime(t,{onSave}={}){
 let now=1000000,event;const messages=[],states=[],saved=[],r=run(),audio=[];
 const engine=new LiveEngine({now:()=>now,invoke:async(action,_actor,body)=>{
  if(action==='sweep')return {runs:[]};
  if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:new Date(now+1200000).toISOString()};
  if(action==='save'){saved.push(structuredClone(body));await onSave?.();}
  return {run:r};
 },provider:{create:async(s,v,o)=>{assert(o.fixedTest);assert.equal(o.maxSeconds,1200);return {id:'synthetic',sdp:'answer'};},attach:async(id,cb)=>{event=cb;return {send:e=>{messages.push(e);acknowledgeInput(e,event);if(e.type==='session.close')event({type:'session.closed'});},destroy(){}};},followup:async()=>assert.fail('Fixed mode must never generate adaptive questions')},
 recorder:()=>({sizes:{input:0},append(type,data){const bytes=Buffer.from(data,'base64');if(type==='input'){this.sizes.input+=bytes.length;audio.push(bytes);}},close(){}}),cleanup(){},storage:{upload:async()=>{}}});
 engine.onState=(id,e)=>states.push(e);
 const start=await engine.start(actor,{requestKey:randomUUID(),sdp:'v=0'}),live=engine.sessions.get(start.runId);
 await engine.command(actor,{action:'begin',runId:start.runId});
 t.after(()=>engine.finish(live,live.completed?'completed':'interrupted'));
 const emit=e=>{const at=now-live.startedAt;event(['session.input_transcript.delta','session.output_transcript.delta'].includes(e.type)&&e.start_ms===undefined&&e.end_ms===undefined?{...e,start_ms:e.type==='session.input_transcript.delta'?Math.max(0,at-100):at,end_ms:e.type==='session.input_transcript.delta'?at:at+100}:e);};
 const speak=(text,amplitude=3000)=>{emit({type:'session.input_audio.append',audio:speech(100,amplitude)});emit({type:'session.input_transcript.delta',delta:text});};
 const questionEnds=async()=>{emit({type:'session.output_transcript.delta',delta:live.current.expectedQuestion||live.current.question});emit({type:'session.output_audio.delta',delta:speech(),start_ms:now-live.startedAt});now+=700;await engine.pulseFocused(live);};
 return {engine,live,messages,states,saved,audio,speak,event:emit,rawEvent:e=>event(e),clock:value=>{now=value;},get now(){return now;},questionEnds,async answer(text='합성 테스트 답변입니다.'){
  await questionEnds();emit({type:'session.input_transcript.delta',delta:text});emit({type:'session.input_audio.append',audio:Buffer.alloc(480,9).toString('base64')});now+=6000;await engine.advance(live,null,true);
 }};
}
test('published sources, twelve planned plus five optional paired readings and control scripts stay in sync',()=>{
 assert.equal(script.scenarioVersion,fixed.plan.version);assert.equal(script.completionPolicy,'questions_complete');assert.equal(script.plannedReadingCount,12);
 assert.equal(script.optionalSupplementReadings,'standalone_audio_checks_only');
 assert.deepEqual(fixed.plan.questions.map(q=>q.category),['job','job','job','personality','personality']);
 assert.equal(fixed.basics.length,12);assert.equal(Object.keys(script.answers).length,17);
 const rubric=require('../lib/interview-practice-rubric-v05.cjs');
 for(const q of fixed.plan.questions){
  for(const id of [q.key+'-M',...q.followups.map(f=>f.id),q.supplement.id]){assert(script.answers[id].length>50,id);assert(!/\[빈칸\]|작성하세요|TODO/.test(script.answers[id]));}
  if(q.reference){const reference=script.references[q.key].reference;assert.equal(createHash('sha256').update(reference.answer).digest('hex'),q.reference.answerSha256);const resolved=rubric.resolve({id:q.id,prompt:q.sourcePrompt,revision:q.revision,reference});assert(!resolved.holdReason);assert(resolved.criteria.length);}
 }
 assert.equal(script.edgeCases.length,6);for(const e of script.edgeCases){assert.equal(e.step,'J1-M');if(e.id!=='E6')assert(e.segments.some(s=>s.read));else assert(!e.segments.some(s=>s.read),'No-answer test must contain no invented student reading');assert(e.segments.some(s=>s.instruction));assert(e.segments.every(s=>Boolean(s.read)!==Boolean(s.instruction)));}
 const fs=require('node:fs');assert.equal(fs.readFileSync('docs/testing/interview-fixed-voice-v1-script.txt','utf8'),require('../scripts/testing/generate-fixed-voice-script.cjs').generate());
});
test('fixed twelve-step chain waits for answers, records boundaries and closes without time-filling supplements',async t=>{
 const f=await runtime(t);const ids=[];
 for(let i=0;i<12;i++){ids.push(f.live.current.fixedStepId);await f.answer(i===0?script.edgeCases[0].segments[0].read:i===1?'잘 모르겠습니다.':'말씀을 정정하겠습니다. 위치와 식별 정보를 보냅니다.');}
 assert.deepEqual(ids,fixed.basics.map(s=>s.id));assert(f.live.completed);assert.equal(f.live.turns.length,12);
 assert.equal(f.live.current.fixedStepId,'P2-F2');assert(f.now-f.live.startedAt<900000);
 assert(!f.messages.some(e=>fixed.plan.questions.some(q=>e.content?.includes(q.supplement.question))));
 assert(f.live.turns.every(t=>t.fixedQuestionMatched&&t.testMode==='fixed_voice'&&t.testScenarioVersion===fixed.versionHash));
 assert.equal(f.live.turns[0].answer,script.edgeCases[0].segments[0].read);assert.equal(f.live.turns[0].audioStartBytes,0);assert.equal(f.live.turns[0].audioEndBytes,480);
 assert.equal(spokenCommands(f.messages).at(-1).content,'수고하셨습니다.');clearTimeout(f.live.timer);
});
test('actual 20-minute ceiling interrupts a long answer and preserves its audio/transcript; 15 minutes never skips remaining basic questions',async t=>{
 const f=await runtime(t);f.clock(f.live.startedAt+901000);await f.answer();assert.equal(f.live.current.fixedStepId,'J1-F1');assert(!f.live.completed);
 await f.questionEnds();
 f.speak('최대 시간에 저장할 미완료 답변');
 f.clock(f.live.startedAt+1199999);await f.engine.pulseFocused(f.live);assert(!f.live.ending);
 f.clock(f.live.startedAt+1200000);await f.engine.pulseFocused(f.live);assert(f.live.ending);assert.equal(f.saved.at(-1).turns.at(-1).complete,false);assert.equal(f.saved.at(-1).turns.at(-1).testElapsedSeconds,1200);
});
test('silence countdown cancels on resumed speech and stale database boundary cannot lose a correction',async t=>{
 let resume;const f=await runtime(t,{onSave:async()=>{if(resume){const cb=resume;resume=null;cb();}}});
 await f.questionEnds();
 f.speak('첫 설명');f.clock(f.now+1000);await f.engine.pulseFocused(f.live);assert.equal(f.states.at(-1).remainingSeconds,1);
 const pcm=Buffer.alloc(480);for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(2000,i);
 f.event({type:'session.input_audio.append',audio:pcm.toString('base64')});assert.equal(f.states.at(-1).phase,'speaking');
 f.clock(f.now+6000);resume=()=>f.speak(' 정정 설명');
 await f.engine.advance(f.live,null,true);assert.equal(f.live.fixedCursor,0);assert.equal(f.live.turns.length,0);assert.equal(f.saved.at(-1).turns[0].answer,'첫 설명 정정 설명');
 f.clock(f.now+6000);await f.engine.advance(f.live,null,true);assert.equal(f.live.fixedCursor,1);assert.equal(f.live.turns[0].answer,'첫 설명 정정 설명');
});
test('source mismatch fails before paid create and missing/mismatched question audio is marked, never fabricated',async t=>{
 const r=run();r.questions.reverse();let paid=0;
 const engine=new LiveEngine({invoke:async()=>({run:r}),provider:{create:async()=>paid++},cleanup(){}});
 await assert.rejects(engine.start(actor,{requestKey:randomUUID(),sdp:'v=0'}),/fixed_test_source_changed/);assert.equal(paid,0);
 const f=await runtime(t);f.event({type:'session.output_transcript.delta',delta:'다른 질문을 말씀해 주시겠습니까?'});assert.equal(f.engine.snapshot(f.live).fixedQuestionMatched,false);
});
async function call(handler,body,testApp=true){let status,data;await handler({method:'POST',headers:{host:'localhost',...(testApp?{'x-interview-test-app':'1'}:{})},body},{setHeader(){},status(n){status=n;return this;},json(d){data=d;}});return {status,data};}
test('API requires all explicit account, app, flag and source gates; normal ready/start stays random',async()=>{
 const secret='s'.repeat(64),body={action:'start',testScenario:fixed.plan.id,clientFormat:'mixed15',requestKey:randomUUID(),sdp:'v=0 test'};
 for(const [allowed,testApp,enabled] of [[false,true,true],[true,false,true],[true,true,false]]){
  let dbCalls=0;const h=createHandler({requireMockAccess:async()=>{},config:{enabled:true,transport:'vercel',secret,fixedVoice:enabled},authenticateWeb:async()=>({id:'ip-a'}),previewAllowed:()=>allowed,invoke:async()=>{dbCalls++;return {};}});
  assert.equal((await call(h,body,testApp)).status,403);assert.equal(dbCalls,0);
 }
 let available=true;const calls=[];const h=createHandler({requireMockAccess:async()=>{},config:{enabled:true,transport:'vercel',secret,fixedVoice:true,focused12:true},authenticateWeb:async()=>({id:'ip-a'}),previewAllowed:()=>true,invoke:async(action,a)=>{calls.push([action,a]);if(action==='fixed_test_available')return {available,testScenario:fixed.metadata()};return {ok:true,ready:true,totalLimit:10,remainingTotal:10,runs:[]};}});
 const ready=await call(h,{action:'ready',clientFormat:'focused12'});assert.equal(ready.data.availableTestScenarios[0].id,fixed.plan.id);
 const random=await call(h,{...body,testScenario:undefined,clientFormat:'focused12'}); // absence, rather than undefined, is required by validation
 assert.equal(random.status,400);
 const normal=await call(h,{action:'start',requestKey:body.requestKey,sdp:body.sdp,clientFormat:'focused12'});assert(!require('../lib/interview-live-ticket').read(normal.data.ticket,body.sdp,secret).actor.fixedVoiceTest);
 const chosen=await call(h,body);assert.equal(chosen.status,200);assert.equal(require('../lib/interview-live-ticket').read(chosen.data.ticket,body.sdp,secret).actor.fixedVoiceTest,fixed.plan.id);
 available=false;assert.equal((await call(h,body)).status,409);
 assert.equal((await call(h,{...body,testScenario:'forged'})).status,400);
 const env={INTERVIEW_LIVE_TRANSPORT:'vercel',INTERVIEW_FIXED_VOICE_TEST_ENABLED:'true'};
 assert(!configuration({...env,INTERVIEW_LIVE_RUNTIME_SECONDS:'1349'}).fixedVoice);assert(configuration({...env,INTERVIEW_LIVE_RUNTIME_SECONDS:'1500'}).fixedVoice);
});

test('fixed report retains QA purpose and the existing audio-based reviewed job-feedback workflow without adaptive generation',async()=>{
 const question=fixed.plan.questions[0],reference=script.references.J1.reference,answer=reference.answer;
 const r={...run(),state:'completed',recording_state:'ready',turns:[{...fixed.current(fixed.basics[0]),answer,complete:true,audioStartBytes:0,audioEndBytes:192000}]};
 let processing,claimed=false,calls=0,asr=0;
 const pcm=Buffer.alloc(192000);for(let i=0;i<pcm.length/2;i++)pcm.writeInt16LE(Math.round(Math.sin(i*.06)*6000),i*2);
 const reports=require('../lib/interview-openai-report.cjs').createReports({key:'synthetic',model:'fake',transcriberModel:'fake',
  invoke:async(action,a,b)=>{if(action==='claim'){const fresh=!claimed;claimed=true;return {claimed:fresh,processing};}if(action==='complete')processing={state:'completed',report:b.report};if(action==='unknown')assert.fail('Report should preserve the existing workflow');return {processing};},
  loadContext:async()=>({questions:[{id:question.id,prompt:question.sourcePrompt,revision:question.revision,category:'job',reference}]}),loadAudio:async()=>pcm,transcribe:async()=>{asr++;return answer;},
  fetchImpl:async(url,options)=>{calls++;const input=JSON.parse(JSON.parse(options.body).input);
   const output=input.criteria?{assessment:input.criteria.map(c=>({index:c.index,status:'O',quote:answer,reason:'등록 예시답변의 의미를 확인했습니다.',uncertaintyReason:'none',criticalContradiction:false}))}:{summary:'합성 테스트 피드백입니다.',strengths:[],improvements:[],nextPractice:[],groupReviews:input.questionGroups.map(g=>({groupId:g.id,evidence:[{turnId:g.turnIds[0],quote:answer.slice(0,120)}],remainingDetail:''}))};
   return {ok:true,text:async()=>JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(output)}]}]})};
  }});
 await reports.request(actor,r);assert.equal(processing.state,'completed');assert.equal(processing.report.testScenario.purpose,'voice_pipeline_only');assert.equal(processing.report.testScenario.adaptiveFollowups,false);assert.equal(processing.report.jobFeedback[0].basis,'rubric_v05');assert.equal(processing.report.jobFeedback[0].audit.transcriptSource,'audio');assert.equal(asr,2);assert.equal(calls,2);
 await reports.request(actor,r);assert.equal(asr,2);assert.equal(calls,2);
});

test('database latency after the final planned answer cannot add a supplement or cut the completed closing',async t=>{
 let cross;const f=await runtime(t,{onSave:async()=>cross?.()});
 const last=fixed.basics.length-1;f.live.fixedCursor=last;f.live.current=fixed.current(fixed.step(last,899));f.live.index=4;f.live.followups=2;
 f.live.turns=fixed.basics.slice(0,last).map(step=>({...fixed.current(step),answer:'이미 완료한 합성 답변',complete:true}));f.clock(f.live.startedAt+892000);
 cross=()=>f.clock(f.live.startedAt+900100);
 await f.answer();assert(f.live.completed);assert.equal(spokenCommands(f.messages).at(-1).content,'수고하셨습니다.');
 f.clock(f.live.startedAt+1200001);f.live.heartbeat=f.now;await f.engine.tick();assert(!f.live.ending,'The separate closing grace finishes the already completed answer');clearTimeout(f.live.timer);
});

test('two seconds of actual no-answer skips only that branch and five unanswered mains close honestly',async t=>{
 const f=await runtime(t);
 for(let i=0;i<5;i++){
  await f.questionEnds();const end=f.live.focus.answerStartedAt;
  f.clock(end+1999);await f.engine.pulseFocused(f.live);assert.equal(f.live.turns.length,i);
  f.clock(end+2000);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;
  assert.equal(f.live.turns.length,i+1);const turn=f.live.turns.at(-1);
  assert.equal(turn.fixedStepId,fixed.basics.filter(s=>s.kind==='initial')[i].id);assert.equal(turn.answer,'');assert.equal(turn.completionReason,'no_answer');
  assert.equal(turn.questionDelivered,true);assert(turn.noAnswerWaitSeconds>=2);
  if(i<4){assert.equal(f.live.fixedCursor,fixed.basics.findIndex(s=>s.kind==='initial'&&s.mainIndex===i+1));assert.equal(spokenCommands(f.messages).at(-1).content,'답변이 없어 다음 질문으로 넘어가겠습니다. '+(i===2?'이번에는 지원자님의 경험과 생각을 여쭙겠습니다. ':'')+f.live.current.question);}
 }
 assert(f.live.completed);assert.equal(f.live.turns.length,5);assert.equal(spokenCommands(f.messages).at(-1).content,'답변이 없어 면접을 마치겠습니다. 수고하셨습니다.');clearTimeout(f.live.timer);
});

test('untranscribed microphone noise has one bounded eight-second ASR grace, not an indefinitely resetting deadline',async t=>{
 let noisySave;const f=await runtime(t,{onSave:async()=>noisySave?.()});await f.questionEnds();const end=f.live.focus.answerStartedAt;
 f.clock(end+1900);f.event({type:'session.input_audio.append',audio:speech(100,220)});const first=f.live.focus.pendingVoiceAt;
 for(let elapsed=2000;elapsed<9800;elapsed+=500){f.clock(end+elapsed);f.event({type:'session.input_audio.append',audio:speech(100,220)});await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;assert.equal(f.live.turns.length,0);}
 noisySave=()=>f.event({type:'session.input_audio.append',audio:speech(100,220)});
 f.clock(first+8000);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;
 assert.equal(f.live.fixedCursor,fixed.nextMainCursor(0,f.live.run));assert.equal(f.live.current.fixedStepId,'J2-M');assert.equal(f.live.turns[0].noAnswerDetection,'untranscribed_voice_timeout');assert.equal(f.live.turns[0].answer,'');
});

test('a real delayed transcript still cancels the bounded-noise checkpoint before its question boundary commits',async t=>{
 let recognize;const f=await runtime(t,{onSave:async()=>{if(recognize){const cb=recognize;recognize=null;cb();}}});
 await f.questionEnds();const end=f.live.focus.answerStartedAt;
 f.clock(end+1900);f.event({type:'session.input_audio.append',audio:speech(100,220)});const first=f.live.focus.pendingVoiceAt;
 recognize=()=>f.event({type:'session.input_transcript.delta',delta:'실제로 말한 답변이 늦게 전사되었습니다.'});
 f.clock(first+8000);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;
 assert.equal(f.live.fixedCursor,0);assert.equal(f.live.turns.length,0);assert.match(f.live.answer,/늦게 전사/);assert.equal(f.saved.at(-1).turns[0].complete,false);
});

test('fresh speech while a no-answer checkpoint is being saved cancels the skip and preserves its recording boundary',async t=>{
 let resume;const f=await runtime(t,{onSave:async()=>{if(resume){const cb=resume;resume=null;cb();}}});
 await f.questionEnds();const end=f.live.focus.answerStartedAt;
 resume=()=>f.speak('늦게 시작했지만 저장 중에 실제로 답변했습니다.');
 f.clock(end+2000);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;
 assert.equal(f.live.fixedCursor,0);assert.equal(f.live.turns.length,0);assert.match(f.live.answer,/실제로 답변/);
 assert.equal(f.saved.at(-1).turns[0].complete,false);assert.equal(f.saved.at(-1).turns[0].completionReason,undefined);
 assert(!f.messages.some(m=>m.content?.startsWith('답변이 없으면')));
 f.clock(f.now+2000);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;
 assert.equal(f.live.fixedCursor,1);assert.match(f.live.turns[0].answer,/실제로 답변/);
});

test('acknowledgment-only audio retries the same undelivered question once and then fails visibly without saving a turn',async t=>{
 const f=await runtime(t),question=f.live.current.question;
 f.event({type:'session.output_transcript.delta',delta:'네, 알겠습니다.'});f.event({type:'session.output_audio.delta',delta:speech(),start_ms:0});
 f.clock(f.now+2100);await f.engine.pulseFocused(f.live);assert(f.live.focus.waiting);assert.equal(f.live.focus.answerStartedAt,null);assert.equal(f.live.turns.length,0);
 f.clock(f.live.focus.audioEndAt+4000);await f.engine.pulseFocused(f.live);
 const retries=spokenCommands(f.messages).filter(m=>m.content===question);assert.equal(retries.length,1);assert(retries[0].content.endsWith(question));assert.equal(f.live.fixedCursor,0);
 f.event({type:'session.output_transcript.delta',delta:'네.'});f.event({type:'session.output_audio.delta',delta:speech(),start_ms:f.now-f.live.startedAt});
 f.clock(f.live.focus.audioEndAt+4000);await f.engine.pulseFocused(f.live);
 assert(f.live.ending);assert.equal(f.live.turns.length,0);assert.equal(f.saved.length,0);
 assert(f.states.some(e=>e.type==='interview.delivery_error'&&e.code==='question_delivery_unavailable'));
});

test('successful delivery retry keeps a quiet-tail short answer after actual audio ends',async t=>{
 const f=await runtime(t);f.event({type:'session.output_transcript.delta',delta:'네.'});f.event({type:'session.output_audio.delta',delta:speech(),start_ms:0});
 f.clock(f.live.focus.audioEndAt+4000);await f.engine.pulseFocused(f.live);
 f.live.focus.muted=true;const at=f.now;
 f.event({type:'session.output_transcript.delta',delta:f.live.current.question});f.event({type:'session.output_audio.delta',delta:speech(),start_ms:at-f.live.startedAt});
 f.clock(at+150);f.speak('모르겠습니다.',220);assert(!f.live.focus.muted,'Input resumes at audible end, before the 600ms guard');
 f.clock(at+700);await f.engine.pulseFocused(f.live);assert.equal(f.live.answer,'모르겠습니다.');
 f.clock(at+2150);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;
 assert.equal(f.live.fixedCursor,1);assert.equal(f.live.turns[0].answer,'모르겠습니다.');
});

test('closing voice animation stops with actual audio even during the completed recording grace',async t=>{
 const f=await runtime(t);f.live.completed=true;
 f.event({type:'session.output_audio.delta',delta:speech(),start_ms:0});assert.equal(f.live.voiceSpeaking,true);
 f.clock(f.now+700);await f.engine.pulseFocused(f.live);assert.equal(f.live.voiceSpeaking,false);assert(!f.live.ending);
});

test('no initial audio waits ten seconds before a single retry and fails only after a second ten-second delivery wait',async t=>{
 const f=await runtime(t);const start=f.now;
 f.clock(start+9999);await f.engine.pulseFocused(f.live);assert.equal(spokenCommands(f.messages).filter(e=>e.content===f.live.current.question).length,0);assert(!f.live.ending);
 f.clock(start+10000);await f.engine.pulseFocused(f.live);assert.equal(spokenCommands(f.messages).filter(e=>e.content===f.live.current.question).length,1);
 f.clock(start+19999);await f.engine.pulseFocused(f.live);assert(!f.live.ending);
 f.clock(start+20000);await f.engine.pulseFocused(f.live);assert(f.live.ending);assert.equal(f.live.turns.length,0);assert.equal(spokenCommands(f.messages).filter(e=>e.content===f.live.current.question).length,1);
});

test('a delayed question-echo caption cannot erase a separate short real answer awaiting ASR',async t=>{
 const f=await runtime(t);const start=f.now;
 f.event({type:'session.output_transcript.delta',delta:f.live.current.question,start_ms:0,end_ms:1000});
 f.event({type:'session.output_audio.delta',delta:speech(1000),start_ms:0});
 f.clock(start+1800);f.event({type:'session.input_audio.append',audio:speech(50,220)});
 f.clock(start+1900);f.event({type:'session.input_transcript.delta',delta:f.live.current.question,start_ms:1100,end_ms:1500});
 await f.engine.pulseFocused(f.live);assert.equal(f.live.answer,'');assert.notEqual(f.live.focus.pendingVoiceAt,null);
 f.clock(start+3000);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;assert.equal(f.live.turns.length,0,'Fresh mic before the start deadline protects delayed ASR');
 f.clock(start+3200);f.event({type:'session.input_transcript.delta',delta:'잘 모르겠습니다.',start_ms:1750,end_ms:1800});assert.equal(f.live.answer,'잘 모르겠습니다.');
 f.clock(start+5200);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;
 assert.equal(f.live.fixedCursor,1);assert.equal(f.live.turns[0].answer,'잘 모르겠습니다.');
});
