'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
const fixed=require('../lib/interview-fixed-voice.cjs'),script=require('../docs/testing/interview-fixed-voice-v1-script.json');
const {LiveEngine}=require('../lib/interview-live-engine');
const {createHandler,configuration}=require('../api/interview-live');
const actor={type:'student',id:'ip-a',testApp:true,mixed15:true,fixedVoiceTest:fixed.plan.id};
function run(){return {id:randomUUID(),session_format:'mixed15',test_scenario_id:fixed.plan.id,test_scenario_version:fixed.versionHash,questions:fixed.plan.questions.map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:q.category}))};}
async function runtime(t,{onSave}={}){
 let now=1000000,event;const messages=[],states=[],saved=[],r=run(),audio=[];
 const engine=new LiveEngine({now:()=>now,invoke:async(action,_actor,body)=>{
  if(action==='sweep')return {runs:[]};
  if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:new Date(now+1200000).toISOString()};
  if(action==='save'){saved.push(structuredClone(body));await onSave?.();}
  return {run:r};
 },provider:{create:async(s,v,o)=>{assert(o.fixedTest);assert.equal(o.maxSeconds,1200);return {id:'synthetic',sdp:'answer'};},attach:async(id,cb)=>{event=cb;return {send:e=>{messages.push(e);if(e.type==='session.close')event({type:'session.closed'});},destroy(){}};},followup:async()=>assert.fail('Fixed mode must never generate adaptive questions')},
 recorder:()=>({sizes:{input:0},append(type,data){const bytes=Buffer.from(data,'base64');if(type==='input'){this.sizes.input+=bytes.length;audio.push(bytes);}},close(){}}),cleanup(){},storage:{upload:async()=>{}}});
 engine.onState=(id,e)=>states.push(e);
 const start=await engine.start(actor,{requestKey:randomUUID(),sdp:'v=0'}),live=engine.sessions.get(start.runId);
 await engine.command(actor,{action:'begin',runId:start.runId});
 t.after(()=>engine.finish(live,live.completed?'completed':'interrupted'));
 return {engine,live,messages,states,saved,audio,event:e=>event(e),clock:value=>{now=value;},get now(){return now;},async answer(text='합성 테스트 답변입니다.'){
  event({type:'session.output_transcript.delta',delta:live.current.question});event({type:'session.output_audio.delta',delta:Buffer.alloc(4800).toString('base64')});now+=700;await engine.pulseFocused(live);
  event({type:'session.input_transcript.delta',delta:text});event({type:'session.input_audio.append',audio:Buffer.alloc(480,9).toString('base64')});now+=6000;await engine.advance(live,null,true);
 }};
}
test('published reviewed sources, complete 20 paired readings and separate control scripts stay in sync',()=>{
 assert.deepEqual(fixed.plan.questions.map(q=>q.category),['job','job','job','personality','personality']);
 assert.equal(fixed.basics.length,15);assert.equal(Object.keys(script.answers).length,20);
 const rubric=require('../lib/interview-practice-rubric-v05.cjs');
 for(const q of fixed.plan.questions){
  for(const id of [q.key+'-M',...q.followups.map(f=>f.id),q.supplement.id]){assert(script.answers[id].length>50,id);assert(!/\[빈칸\]|작성하세요|TODO/.test(script.answers[id]));}
  if(q.reference){const reference=script.references[q.key].reference;assert.equal(createHash('sha256').update(reference.answer).digest('hex'),q.reference.answerSha256);const resolved=rubric.resolve({id:q.id,prompt:q.sourcePrompt,revision:q.revision,reference});assert(!resolved.holdReason);assert(resolved.criteria.length);}
 }
 assert.equal(script.edgeCases.length,5);for(const e of script.edgeCases){assert.equal(e.step,'J1-M');assert(e.segments.some(s=>s.read));assert(e.segments.some(s=>s.instruction));assert(e.segments.every(s=>Boolean(s.read)!==Boolean(s.instruction)));}
 const fs=require('node:fs');assert.equal(fs.readFileSync('docs/testing/interview-fixed-voice-v1-script.txt','utf8'),require('../scripts/testing/generate-fixed-voice-script.cjs').generate());
});
test('fixed 15-step chain is answer-independent, supplements repeat until real minimum, records heard speech and boundaries',async t=>{
 const f=await runtime(t);const ids=[];
 for(let i=0;i<15;i++){ids.push(f.live.current.fixedStepId);await f.answer(i===0?script.edgeCases[0].segments[0].read:i===1?'잘 모르겠습니다.':'말씀을 정정하겠습니다. 위치와 식별 정보를 보냅니다.');}
 assert.deepEqual(ids,fixed.basics.map(s=>s.id));assert.equal(f.live.current.fixedStepId,'J1-S');assert(!f.live.completed);
 for(let i=0;i<5;i++)await f.answer();assert.equal(f.live.current.fixedStepId,'J1-S');assert.equal(f.live.current.fixedCycle,2);
 assert(f.live.turns.every(t=>t.fixedQuestionMatched&&t.testMode==='fixed_voice'&&t.testScenarioVersion===fixed.versionHash));
 assert.equal(f.live.turns[0].answer,script.edgeCases[0].segments[0].read);assert.equal(f.live.turns[0].audioStartBytes,0);assert.equal(f.live.turns[0].audioEndBytes,480);
 f.clock(f.live.startedAt+900000);await f.answer();assert(f.live.completed);assert.equal(f.messages.at(-1).content,'수고하셨습니다.');clearTimeout(f.live.timer);
});
test('actual 20-minute ceiling interrupts a long answer and preserves its audio/transcript; 15 minutes never skips remaining basic questions',async t=>{
 const f=await runtime(t);f.clock(f.live.startedAt+901000);await f.answer();assert.equal(f.live.current.fixedStepId,'J1-F1');assert(!f.live.completed);
 f.event({type:'session.output_audio.delta',delta:Buffer.alloc(4800).toString('base64')});f.clock(f.now+700);await f.engine.pulseFocused(f.live);
 f.event({type:'session.input_transcript.delta',delta:'최대 시간에 저장할 미완료 답변'});
 f.clock(f.live.startedAt+1199999);await f.engine.pulseFocused(f.live);assert(!f.live.ending);
 f.clock(f.live.startedAt+1200000);await f.engine.pulseFocused(f.live);assert(f.live.ending);assert.equal(f.saved.at(-1).turns.at(-1).complete,false);assert.equal(f.saved.at(-1).turns.at(-1).testElapsedSeconds,1200);
});
test('silence countdown cancels on resumed speech and stale database boundary cannot lose a correction',async t=>{
 let resume;const f=await runtime(t,{onSave:async()=>{if(resume){const cb=resume;resume=null;cb();}}});
 f.event({type:'session.output_audio.delta',delta:Buffer.alloc(4800).toString('base64')});f.clock(f.now+700);await f.engine.pulseFocused(f.live);
 f.event({type:'session.input_transcript.delta',delta:'첫 설명'});f.clock(f.now+2000);await f.engine.pulseFocused(f.live);assert.equal(f.states.at(-1).remainingSeconds,2);
 const pcm=Buffer.alloc(480);for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(2000,i);
 f.event({type:'session.input_audio.append',audio:pcm.toString('base64')});assert.equal(f.states.at(-1).phase,'speaking');
 f.clock(f.now+6000);resume=()=>f.event({type:'session.input_transcript.delta',delta:' 정정 설명'});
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

test('database latency crossing the minimum stops supplements; a completed closing is not cut by the active-answer deadline',async t=>{
 let cross;const f=await runtime(t,{onSave:async()=>cross?.()});
 f.live.fixedCursor=15;f.live.current=fixed.current(fixed.step(15,899));f.clock(f.live.startedAt+892000);
 cross=()=>f.clock(f.live.startedAt+900100);
 await f.answer();assert(f.live.completed);assert.equal(f.messages.at(-1).content,'수고하셨습니다.');
 f.clock(f.live.startedAt+1200001);f.live.heartbeat=f.now;await f.engine.tick();assert(!f.live.ending,'The separate closing grace finishes the already completed answer');clearTimeout(f.live.timer);
});
