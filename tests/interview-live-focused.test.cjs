 'use strict';
const {acknowledgeInput,spokenContent,spokenCommands}=require('./helpers/interview-live-transport.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {LiveEngine,SERVER}=require('../lib/interview-live-engine');
const {speech}=require('./helpers/interview-pcm.cjs');
const {createHandler,configuration}=require('../api/interview-live');
const formats=require('../lib/interview-live-format.cjs');
const monthly=require('../lib/interview-monthly-budget.cjs');
const student={type:'student',id:'ip-a',testApp:true,mixed15:true,questionsComplete:true,focused12:true};
async function fixture(t){
 const {db,invoke}=await require('./helpers/interview-fixed-voice-db.cjs').fixture();t.after(()=>db.close());
 const budget=async(action,body={})=>(await db.query('select ip_interview_budget_service($1,$2::jsonb,$3::jsonb) result',[action,JSON.stringify(SERVER),JSON.stringify(body)])).rows[0].result;
 return {db,invoke,budget};
}
test('focused SQL completes after saved planned questions while preserving enrollment, ownership, allowance and ordinary timing',async t=>{
 const f=await fixture(t),ready=await f.invoke('ready',student);
 assert(ready.ready);assert.deepEqual(ready.format,formats.FOCUSED);
 for(const [actor,name,seconds,count] of [[{type:'student',id:'ip-a'},'legacy',600,3],[student,'focused12',900,5],[{type:'student',id:'ip-a',focused12:true},'focused12',900,5],[{type:'student',id:'ip-a',testApp:true,mixed15:true},'mixed15',1200,5]]){
  const {run}=await f.invoke('reserve',actor,{requestKey:randomUUID()});
  assert.equal(run.session_format,name);assert.equal(run.questions.length,count);
  assert.equal(Date.parse(run.deadline)-Date.parse(run.created_at),seconds*1000);
  await f.invoke('activate',SERVER,{runId:run.id,providerId:'live_test'});
  await f.invoke('consume_attempt',SERVER,{runId:run.id});
  if(name==='focused12'){
   await assert.rejects(f.invoke('begin_clock',actor,{runId:run.id}),/forbidden/);
   const clock=await f.invoke('begin_clock',SERVER,{runId:run.id});
   assert.equal(Date.parse(clock.deadline)-Date.parse(clock.startedAt),900000);
   await assert.rejects(f.invoke('closed',SERVER,{runId:run.id,state:'completed',recordingState:'missing'}),/planned_questions_required|minimum_duration_required/);
   await assert.rejects(f.invoke('get',{type:'student',id:'ip-b'},{runId:run.id}),/forbidden|not_enrolled|not_found/);
   await f.invoke('save',SERVER,{runId:run.id,turns:run.questions.map(q=>({kind:'initial',parentQuestionId:q.id,question:q.prompt,answer:'합성 답변',complete:true})),currentQuestion:'면접 종료'});
   if(!actor.questionsComplete)await f.db.query("update ip_live_runs set conversation_started_at=now()-interval '720 seconds' where id=$1",[run.id]);
   await f.invoke('closed',SERVER,{runId:run.id,state:'completed',recordingState:'missing'});
  }else await f.invoke('closed',SERVER,{runId:run.id,state:'interrupted',recordingState:'missing'});
  await f.db.query("update ip_live_runs set created_at=now()-interval '1 day' where id=$1",[run.id]);
 }
 assert.equal((await f.invoke('quota',student)).usedTotal,4);
 for(let i=0;i<6;i++){
  const {run}=await f.invoke('reserve',student,{requestKey:randomUUID()});await f.invoke('activate',SERVER,{runId:run.id,providerId:'live_test'});
  await f.invoke('consume_attempt',SERVER,{runId:run.id});await f.invoke('closed',SERVER,{runId:run.id,state:'interrupted',recordingState:'missing'});
 }
 await assert.rejects(f.invoke('reserve',student,{requestKey:randomUUID()}),/attempt_limit/);
 for(const role of ['anon','authenticated']){await f.db.exec('set role '+role);await assert.rejects(f.invoke('ready',student),/permission denied/);await f.db.exec('reset role');}
});
async function runtime(t,{followup,onSave,newPolicy=true}={}){
 let now=1000000,event;const messages=[],states=[],saved=[],questions=Array.from({length:5},(_,i)=>({id:'q'+i,prompt:'기본 질문 '+i+'에 답변해 주시겠습니까?',category:i%2?'job':'personality'}));
 const run={id:randomUUID(),session_format:'focused12',...(newPolicy?{completion_policy:'questions_complete'}:{}),questions,deadline:new Date(now+900000).toISOString()};
 const engine=new LiveEngine({now:()=>now,invoke:async(action,actor,body)=>{
  if(action==='reserve')return {run};if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:new Date(now+900000).toISOString()};
  if(action==='save'){saved.push(structuredClone(body));await onSave?.();}if(action==='sweep')return {runs:[]};return {run};
 },provider:{create:async(s,v,o)=>{assert.equal(o.maxSeconds,900);assert(o.focused12);return {id:'live_fake',sdp:'answer'};},attach:async(id,cb)=>{event=cb;return {send:e=>{messages.push(e);acknowledgeInput(e,event);if(e.type==='session.close')event({type:'session.closed'});},destroy(){}};},followup:followup||(async()=>{throw Error('timeout_must_not_generate');})},
 recorder:()=>({sizes:{input:1024},append(){},close(){}}),cleanup(){},storage:{upload:async()=>{}}});
 engine.onState=(id,e)=>states.push(e);
 const start=await engine.start(student,{requestKey:randomUUID(),sdp:'v=0'}),live=engine.sessions.get(start.runId);
 await engine.command(student,{action:'begin',runId:start.runId});t.after(()=>engine.finish(live,'interrupted'));
 const emit=e=>{const at=now-live.startedAt;event(['session.input_transcript.delta','session.output_transcript.delta'].includes(e.type)&&e.start_ms===undefined&&e.end_ms===undefined?{...e,start_ms:e.type==='session.input_transcript.delta'?Math.max(0,at-100):at,end_ms:e.type==='session.input_transcript.delta'?at:at+100}:e);};
 const speak=(text,amplitude=3000)=>{emit({type:'session.input_audio.append',audio:speech(100,amplitude)});emit({type:'session.input_transcript.delta',delta:text});};
 return {engine,live,messages,states,saved,speak,event:emit,rawEvent:e=>event(e),clock:value=>{now=value;},get now(){return now;},async questionEnds(){if(!live.questionSpoken)emit({type:'session.output_transcript.delta',delta:live.current.expectedQuestion||live.current.question});emit({type:'session.output_audio.delta',delta:speech(),start_ms:now-live.startedAt,end_ms:now-live.startedAt+100});now+=700;await engine.pulseFocused(live);}};
}
test('90 seconds starts after spoken question, interrupts continuing speech once, mutes late text, and opens a fresh answer',async t=>{
 const f=await runtime(t);f.clock(f.now+20000);await f.engine.pulseFocused(f.live);assert.equal(f.live.index,0,'Question playback is not answer time');
 await f.questionEnds();const began=f.live.focus.answerStartedAt;
 f.speak('제 판단의 근거는 이렇습니다.');
 f.clock(began+89999);f.speak(' 계속 답변하고 있습니다.');await f.engine.pulseFocused(f.live);assert.equal(f.live.index,0);
 f.clock(began+90000);f.speak(' 계속 말씀드리면');await f.engine.pulseFocused(f.live);
 assert.equal(f.live.index,1);assert.equal(f.live.turns.length,1);assert.equal(f.live.turns[0].completionReason,'answer_limit');
 assert(f.messages.some(e=>e.type==='session.input_audio.mute'));
 assert.equal(spokenCommands(f.messages).filter(e=>e.content==='네, 알겠습니다. 이어서 직무와 관련해 질문드리겠습니다. 기본 질문 1에 답변해 주시겠습니까?').length,1);
 f.event({type:'session.input_transcript.delta',delta:'이전 답변이 다음 답변에 섞이면 안 됨'});assert.equal(f.live.answer,'');
 await f.engine.pulseFocused(f.live);assert.equal(f.live.turns.length,1);
 await f.questionEnds();assert(f.messages.some(e=>e.type==='session.input_audio.unmute'));
 f.event({type:'session.input_transcript.delta',delta:'지연된 이전 답변',start_ms:0,end_ms:50});assert.equal(f.live.answer,'');
 f.speak('두 번째 답변');assert.equal(f.live.answer,'두 번째 답변');
 assert.deepEqual(f.states.filter(e=>e.type==='interview.voice').at(-1),{type:'interview.voice',speaking:false});
});
test('a slow in-flight follow-up cannot undo the timeout boundary or speak over the next question',async t=>{
 let resolve;const f=await runtime(t,{followup:()=>new Promise(r=>{resolve=r;})});await f.questionEnds();
 f.speak('제 판단의 근거입니다.');f.clock(f.now+6000);
 const pending=f.engine.advance(f.live,null,true);await new Promise(r=>setImmediate(r));
 f.clock(f.live.focus.answerStartedAt+90000);await f.engine.pulseFocused(f.live);
 resolve({turnComplete:true,ask:true,question:'오래된 추가 질문입니다.',evidence:'근거'});await pending;
 assert.equal(f.live.index,1);assert.equal(f.live.turns.length,1);
 assert(!f.messages.some(e=>e.content?.includes('오래된 추가 질문')));
});
test('crossing the former twelve-minute target cannot skip remaining planned questions or cut an active answer',async t=>{
 let complete=false;const f=await runtime(t,{followup:async()=>({turnComplete:complete,ask:false,question:'',evidence:''})});
 f.clock(f.live.startedAt+719000);await f.questionEnds();
 f.speak('아직 설명하는 중입니다.');f.clock(f.live.startedAt+720000);await f.engine.pulseFocused(f.live);
 assert(!f.live.completed);assert(!f.live.finalAnswer);assert.equal(f.live.index,0);
 f.clock(f.now+10000);f.speak(' 마저 설명하겠습니다.');await f.engine.pulseFocused(f.live);
 assert(!f.live.completed);assert(!spokenCommands(f.messages).some(e=>e.content==='수고하셨습니다.'));
 complete=true;f.clock(f.now+5000);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;
 assert(!f.live.completed);assert.equal(f.live.index,1);assert.equal(f.live.turns[0].answer,'아직 설명하는 중입니다. 마저 설명하겠습니다.');
 assert(!spokenCommands(f.messages).some(e=>e.content==='수고하셨습니다.'));
});
test('focused format requires explicit server opt-in, preserves old clients, and reserves within the shared monthly cap',async()=>{
 const secret='s'.repeat(40),sdp='v=0 test';
 for(const enabled of [false,true]){
  const actors=[];const handler=createHandler({requireMockAccess:async()=>{},config:{enabled:true,transport:'vercel',secret,focused12:enabled},authenticateWeb:async()=>({id:'ip-a'}),invoke:async(action,actor)=>{actors.push(actor);return {ok:true,ready:true,runs:[]};}});
  let status,data;await handler({method:'POST',headers:{host:'localhost','x-interview-test-app':'1'},body:{action:'start',requestKey:randomUUID(),sdp,clientFormat:'focused12'}},{setHeader(){},status(n){status=n;return this;},json(d){data=d;}});
  if(enabled){assert.equal(status,200);assert(require('../lib/interview-live-ticket').read(data.ticket,sdp,secret).actor.focused12);}
  else {assert.notEqual(status,200);assert.equal(actors.length,0);}
 }
 assert.equal(monthly.reservation({kind:'voice',model:'gpt-live-1',usage:{maxSeconds:720}}),1.4);
 const env={INTERVIEW_LIVE_TRANSPORT:'vercel',INTERVIEW_LIVE_WORKER_SECRET:secret,INTERVIEW_LIVE_ENABLED:'true',INTERVIEW_LIVE_FOCUSED_ENABLED:'true',OPENAI_API_KEY:'fake',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fake',CRON_SECRET:secret,INTERVIEW_LIVE_RUNTIME_SECONDS:'800'};
 assert(!configuration(env).enabled);assert(configuration({...env,INTERVIEW_LIVE_RUNTIME_SECONDS:'1080'}).enabled);
});


test('a pause within the spoken question does not consume the answer window; backchannels during an answer do not extend it',async t=>{
 const f=await runtime(t);await f.questionEnds();const first=f.live.focus.answerStartedAt;
 f.clock(f.now+1000);await f.questionEnds();assert(f.live.focus.answerStartedAt>first);
 f.speak('제 답변의 근거입니다.');const answerStart=f.live.focus.answerStartedAt;
 f.clock(f.now+1000);f.event({type:'session.output_audio.delta',delta:speech()});
 assert.equal(f.live.focus.answerStartedAt,answerStart);
});
test('short answers finish the five mains and ten planned follow-ups without time-filling supplements',async t=>{
 let calls=0;const f=await runtime(t,{followup:async c=>({turnComplete:true,ask:c.remainingFollowups>0,question:'추가 질문 '+(++calls)+'의 판단을 설명해 주시겠습니까?',evidence:'근거'})});
 for(let i=0;i<15;i++){
  await f.questionEnds();f.clock(f.now+6000);f.speak('제 판단의 근거입니다.');
  await f.engine.advance(f.live,null,true);
 }
 assert(f.live.completed);assert.equal(f.live.supplementIndex,0);assert.equal(f.live.turns.length,15);
 assert(f.now-f.live.startedAt<720000);assert.equal(spokenCommands(f.messages).at(-1).content,'수고하셨습니다.');clearTimeout(f.live.timer);
});
test('the hard ceiling wins over slow final-answer validation and no late question is spoken afterwards',async t=>{
 let resolve;const f=await runtime(t,{followup:()=>new Promise(r=>{resolve=r;})});
 f.live.index=4;f.live.followups=2;f.live.current={question:'마지막 꼬리질문에 답변해 주시겠습니까?',kind:'followup',parentQuestionId:'q4'};
 f.clock(f.live.startedAt+899000);await f.questionEnds();
 f.speak('판단의 근거입니다.');
 const requestedBefore=spokenCommands(f.messages).length;
 const pending=f.engine.advance(f.live,null,true);await new Promise(r=>setImmediate(r));
 f.clock(f.live.startedAt+900000);const ended=f.engine.pulseFocused(f.live);await new Promise(r=>setImmediate(r));
 resolve({turnComplete:true,ask:false,question:'',evidence:''});await Promise.all([pending,ended]);
 assert(f.live.ending);assert(!f.live.completed);assert.equal(spokenCommands(f.messages).length,requestedBefore);
});

test('a database write crossing the former target still preserves and asks the next planned main question',async t=>{
 let f;f=await runtime(t,{followup:async()=>({turnComplete:true,ask:false,question:'',evidence:''}),onSave:async()=>f.clock(f.live.startedAt+721000)});
 f.clock(f.live.startedAt+718000);await f.questionEnds();f.clock(f.live.startedAt+719000);f.speak('제 답변을 마쳤습니다.');
 await f.engine.advance(f.live,null,true);assert(!f.live.completed);assert.equal(f.live.index,1);assert.equal(f.live.turns.length,1);
 assert(f.messages.some(e=>e.content?.includes('기본 질문 1')));assert(!spokenCommands(f.messages).some(e=>e.content==='수고하셨습니다.'));
});

test('two-second pause countdown cancels on resumed speech, then advances without a completion button or delegation',async t=>{
 let calls=0;const f=await runtime(t,{followup:async()=>{calls++;return {turnComplete:true,ask:true,question:'그 판단의 근거를 더 설명해 주시겠습니까?',evidence:'근거'};}});
 await f.questionEnds();await f.engine.pulseFocused(f.live);
 assert(!f.states.some(e=>e.phase==='countdown'),'No countdown before an answer');
 f.speak('제 판단의 근거입니다.');
 const pcm=Buffer.alloc(480);for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(2000,i);
 f.event({type:'session.input_audio.append',audio:pcm.toString('base64')});
 f.clock(f.now+1000);await f.engine.pulseFocused(f.live);assert.equal(f.states.at(-1).remainingSeconds,1);
 f.clock(f.now+500);await f.engine.pulseFocused(f.live);assert.equal(f.states.at(-1).remainingSeconds,1);
 f.event({type:'session.input_audio.append',audio:pcm.toString('base64')});assert.equal(f.states.at(-1).phase,'speaking');assert.equal(calls,1);
 f.clock(f.now+1999);await f.engine.pulseFocused(f.live);assert.equal(calls,1);assert.equal(f.live.turns.length,0);
 f.clock(f.now+1);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;
 assert.equal(calls,2);assert.equal(f.live.turns.length,1);assert.equal(f.live.followups,1);
 assert(f.states.some(e=>e.phase==='processing'));
 await f.engine.pulseFocused(f.live);assert.equal(calls,2,'Only the current answer advances once; the early candidate was discarded');
});
test('speech resuming while the follow-up is being generated discards the old question even before new transcript arrives',async t=>{
 let resolve;const f=await runtime(t,{followup:()=>new Promise(r=>{resolve=r;})});await f.questionEnds();
 f.speak('제 판단의 근거입니다.');f.clock(f.now+4000);
 await f.engine.pulseFocused(f.live);await new Promise(r=>setImmediate(r));
 const pcm=Buffer.alloc(480);for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(2000,i);
 f.event({type:'session.input_audio.append',audio:pcm.toString('base64')});
 resolve({turnComplete:true,ask:true,question:'폐기할 추가 질문',evidence:'근거'});await f.live.autoAdvancePromise;
 assert.equal(f.live.turns.length,0);assert(!f.messages.some(e=>e.content?.includes('폐기할 추가 질문')));
 assert.equal(f.states.at(-1).phase,'speaking');
});

test('feedback stores the actual spoken question separately from source wording and excludes later backchannels',async t=>{
 const f=await runtime(t);f.live.current.question='지원 동기를 짧게 말해보라';f.live.current.expectedQuestion='지원 동기를 간략히 말씀해 주시겠습니까?';
 f.event({type:'session.output_transcript.delta',delta:'면접을 시작하겠습니다. 지원 동기를 간략히 '});
 f.event({type:'session.output_transcript.delta',delta:'말씀해 주시겠습니까?'});
 await f.questionEnds();f.speak('제 지원 동기는 다음과 같습니다.');
 f.event({type:'session.output_transcript.delta',delta:'네, 듣고 있습니다.'});
 const snapshot=f.engine.snapshot(f.live,true);
 assert.equal(snapshot.question,'지원 동기를 간략히 말씀해 주시겠습니까?');
 assert.equal(snapshot.sourceQuestion,'지원 동기를 짧게 말해보라');
 assert.equal(snapshot.heardQuestion,snapshot.question);
 assert(snapshot.spokenQuestion.includes('네, 듣고 있습니다.'),'Keep full speech separately for audit');
 const {sessionConfig}=require('../lib/interview-live-policy');
 assert(sessionConfig({focused12:true}).instructions.includes('professional Korean interviewer question'));
 assert(!sessionConfig({focused12:false}).instructions.includes('Question delivery:'));
});

test('unmarked focused sessions retain four-second answer quiet and no new two-second no-answer policy',async t=>{
 const f=await runtime(t,{newPolicy:false,followup:async()=>({turnComplete:true,ask:true,question:'실제 답변의 근거를 설명해 주시겠습니까?',evidence:'실제 답변'})});
 await f.questionEnds();f.clock(f.live.focus.answerStartedAt+3000);await f.engine.pulseFocused(f.live);assert.equal(f.live.turns.length,0);assert.equal(f.live.index,0);
 f.speak('기존 세션의 실제 답변입니다.');const answered=f.now;f.clock(answered+3999);await f.engine.pulseFocused(f.live);assert.equal(f.live.turns.length,0);assert.equal(f.states.at(-1).remainingSeconds,1);
 f.clock(answered+4000);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;assert.equal(f.live.turns.length,1,JSON.stringify({error:f.live.lastError,answer:f.live.answer,focus:f.live.focus}));assert.equal(f.live.turns[0].completionPolicy,undefined);assert.equal(f.live.followups,1);
});
