 'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {createDb}=require('./helpers/interview-db.cjs');
const {LiveEngine,SERVER}=require('../lib/interview-live-engine');
const {speech}=require('./helpers/interview-pcm.cjs');
const {createHandler,configuration}=require('../api/interview-live');
const formats=require('../lib/interview-live-format.cjs');
const monthly=require('../lib/interview-monthly-budget.cjs');
const sql=name=>fs.readFileSync('supabase/migrations/'+name,'utf8');
const student={type:'student',id:'ip-a',testApp:true,mixed15:true,focused12:true};
async function fixture(t){
 const {db,invoke:prep}=await createDb();t.after(()=>db.close());
 for(const file of ['20261021060740_interview_live_sessions.sql','20261103062625_interview_live_result_reports.sql','20261111043100_interview_live_usage_ledger.sql','20261106061004_interview_openai_live_reports.sql'])await db.exec(sql(file));
 await prep('admin_member_save',{type:'admin',id:'qa'},{targetStudentId:'ip-a',track:'공채',examNumber:'QA',enabled:true,expiresOn:'2099-12-01'});
 await prep('admin_enabled',{type:'admin',id:'qa'},{enabled:true});
 let scope=sql('20261111021951_interview_mock_test_question_scope.sql');
 const rows=[...scope.matchAll(/\('(job|personality)','([^']+)','([^']+)',[123]\)/g)];
 for(const [,category,id,prompt] of rows)await db.query("insert into ip_questions(id,prompt,category,status,tracks) values($1,$2,$3,'published',array['공채'])",[id,prompt,category]);
 // Install the original scope patch for Live; other services are outside this fixture.
 scope=scope.replace("array['ip_live_service','ip_openai_practice_service','ip_practice_cli_service','ip_job_exam_service','ip_personality_service']","array['ip_live_service']");
 await db.exec(scope);await db.exec(sql('20261111043000_interview_test_six_turns.sql'));
 await db.exec(sql('20261102055745_interview_original_source_tracks.sql').split('alter table public.ip_members')[0]+'commit;');
 await db.exec(`create table ip_openai_practice_attempts(id uuid primary key,owner_id text,execution_token uuid,state text,retain_until timestamptz,report jsonb,created_at timestamptz default now());
 create table ip_job_practice_cost_events(event_key text,attempt_id uuid,owner_id text,reserved_usd numeric,charged_usd numeric,settled boolean,overrun boolean,event jsonb,created_at timestamptz);
 create schema storage;create table storage.buckets(id text primary key,file_size_limit bigint);insert into storage.buckets values('interview-live',32000000);`);
 await db.exec(sql('20261202043802_interview_monthly_budget.sql'));
 await db.exec(sql('20261202043808_interview_mixed_fifteen.sql'));
 await db.exec(sql('20261202043814_interview_focused_twelve.sql'));
 const rpc=(name,actor)=>async(action,body={})=>(await db.query(`select ${name}($1,$2::jsonb,$3::jsonb) result`,[action,JSON.stringify(actor),JSON.stringify(body)])).rows[0].result;
 const invoke=(action,actor,body)=>rpc('ip_live_service',actor)(action,body);
 return {db,invoke,budget:rpc('ip_interview_budget_service',SERVER)};
}
test('focused SQL keeps enrollment, ownership and legacy timing, starts a 12-minute clock, saves and completes after 12 minutes',async t=>{
 const f=await fixture(t),ready=await f.invoke('ready',student);
 assert(ready.ready);assert.deepEqual(ready.format,formats.FOCUSED);
 for(const [actor,name,seconds,count] of [[{type:'student',id:'ip-a'},'legacy',600,3],[student,'focused12',900,5],[{type:'student',id:'ip-a',focused12:true},'focused12',900,5],[{type:'student',id:'ip-a',testApp:true,mixed15:true},'mixed15',1200,5]]){
  const {run}=await f.invoke('reserve',actor,{requestKey:randomUUID()});
  assert.equal(run.session_format,name);assert.equal(run.questions.length,count);
  assert.equal(Date.parse(run.deadline)-Date.parse(run.created_at),seconds*1000);
  await f.invoke('activate',SERVER,{runId:run.id,providerId:'live_test'});
  if(name==='focused12'){
   await assert.rejects(f.invoke('begin_clock',actor,{runId:run.id}),/forbidden/);
   const clock=await f.invoke('begin_clock',SERVER,{runId:run.id});
   assert.equal(Date.parse(clock.deadline)-Date.parse(clock.startedAt),900000);
   await assert.rejects(f.invoke('closed',SERVER,{runId:run.id,state:'completed',recordingState:'missing'}),/minimum_duration_required/);
   await assert.rejects(f.invoke('get',{type:'student',id:'ip-b'},{runId:run.id}),/forbidden|not_enrolled|not_found/);
   await f.invoke('save',SERVER,{runId:run.id,turns:Array.from({length:16},()=>({question:'질문',answer:'답변',complete:true})),currentQuestion:'면접 종료'});
   await f.db.query("update ip_live_runs set conversation_started_at=now()-interval '720 seconds' where id=$1",[run.id]);
   await f.invoke('closed',SERVER,{runId:run.id,state:'completed',recordingState:'missing'});
  }else await f.invoke('closed',SERVER,{runId:run.id,state:'interrupted',recordingState:'missing'});
  await f.db.query("update ip_live_runs set created_at=now()-interval '1 day' where id=$1",[run.id]);
 }
 await f.db.exec("update ip_live_runs set created_at=now()");
 await assert.rejects(f.invoke('reserve',{type:'student',id:'ip-a',focused12:true},{requestKey:randomUUID()}),/daily_limit/);
 for(const role of ['anon','authenticated']){await f.db.exec('set role '+role);await assert.rejects(f.invoke('ready',student),/permission denied/);await f.db.exec('reset role');}
});
async function runtime(t,{followup,onSave}={}){
 let now=1000000,event;const messages=[],states=[],saved=[],questions=Array.from({length:5},(_,i)=>({id:'q'+i,prompt:'기본 질문 '+i,category:i%2?'job':'personality'}));
 const run={id:randomUUID(),session_format:'focused12',questions,deadline:new Date(now+900000).toISOString()};
 const engine=new LiveEngine({now:()=>now,invoke:async(action,actor,body)=>{
  if(action==='reserve')return {run};if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:new Date(now+900000).toISOString()};
  if(action==='save'){saved.push(structuredClone(body));await onSave?.();}if(action==='sweep')return {runs:[]};return {run};
 },provider:{create:async(s,v,o)=>{assert.equal(o.maxSeconds,900);assert(o.focused12);return {id:'live_fake',sdp:'answer'};},attach:async(id,cb)=>{event=cb;return {send:e=>{messages.push(e);if(e.type==='session.close')event({type:'session.closed'});},destroy(){}};},followup:followup||(async()=>{throw Error('timeout_must_not_generate');})},
 recorder:()=>({sizes:{input:1024},append(){},close(){}}),cleanup(){},storage:{upload:async()=>{}}});
 engine.onState=(id,e)=>states.push(e);
 const start=await engine.start(student,{requestKey:randomUUID(),sdp:'v=0'}),live=engine.sessions.get(start.runId);
 await engine.command(student,{action:'begin',runId:start.runId});t.after(()=>engine.finish(live,'interrupted'));
 return {engine,live,messages,states,saved,event:e=>event(e),clock:value=>{now=value;},get now(){return now;},async questionEnds(){event({type:'session.output_audio.delta',delta:speech(),start_ms:now-live.startedAt,end_ms:now-live.startedAt+100});now+=700;await engine.pulseFocused(live);}};
}
test('90 seconds starts after spoken question, interrupts continuing speech once, mutes late text, and opens a fresh answer',async t=>{
 const f=await runtime(t);f.clock(f.now+20000);await f.engine.pulseFocused(f.live);assert.equal(f.live.index,0,'Question playback is not answer time');
 await f.questionEnds();const began=f.live.focus.answerStartedAt;
 f.event({type:'session.input_transcript.delta',delta:'제 판단의 근거는 이렇습니다.'});
 f.clock(began+89999);f.event({type:'session.input_transcript.delta',delta:' 계속 답변하고 있습니다.'});await f.engine.pulseFocused(f.live);assert.equal(f.live.index,0);
 f.clock(began+90000);f.event({type:'session.input_transcript.delta',delta:' 계속 말씀드리면'});await f.engine.pulseFocused(f.live);
 assert.equal(f.live.index,1);assert.equal(f.live.turns.length,1);assert.equal(f.live.turns[0].completionReason,'answer_limit');
 assert(f.messages.some(e=>e.type==='session.input_audio.mute'));
 assert.equal(f.messages.filter(e=>e.content==='네, 알겠습니다. 기본 질문 1').length,1);
 f.event({type:'session.input_transcript.delta',delta:'이전 답변이 다음 답변에 섞이면 안 됨'});assert.equal(f.live.answer,'');
 await f.engine.pulseFocused(f.live);assert.equal(f.live.turns.length,1);
 await f.questionEnds();assert(f.messages.some(e=>e.type==='session.input_audio.unmute'));
 f.event({type:'session.input_transcript.delta',delta:'지연된 이전 답변',start_ms:0,end_ms:50});assert.equal(f.live.answer,'');
 f.event({type:'session.input_transcript.delta',delta:'두 번째 답변'});assert.equal(f.live.answer,'두 번째 답변');
 assert.deepEqual(f.states.filter(e=>e.type==='interview.voice').at(-1),{type:'interview.voice',speaking:false});
});
test('a slow in-flight follow-up cannot undo the timeout boundary or speak over the next question',async t=>{
 let resolve;const f=await runtime(t,{followup:()=>new Promise(r=>{resolve=r;})});await f.questionEnds();
 f.event({type:'session.input_transcript.delta',delta:'제 판단의 근거입니다.'});f.clock(f.now+6000);
 const pending=f.engine.advance(f.live,null,true);await new Promise(r=>setImmediate(r));
 f.clock(f.live.focus.answerStartedAt+90000);await f.engine.pulseFocused(f.live);
 resolve({turnComplete:true,ask:true,question:'오래된 추가 질문입니다.',evidence:'근거'});await pending;
 assert.equal(f.live.index,1);assert.equal(f.live.turns.length,1);
 assert(!f.messages.some(e=>e.content?.includes('오래된 추가 질문')));
});
test('at 12 minutes the current answer continues, then a verified completion speaks the closing',async t=>{
 let complete=false;const f=await runtime(t,{followup:async()=>({turnComplete:complete,ask:false,question:'',evidence:''})});
 await f.questionEnds();f.clock(f.live.startedAt+720000);
 f.event({type:'session.input_transcript.delta',delta:'아직 설명하는 중입니다.'});await f.engine.pulseFocused(f.live);
 assert(!f.live.completed);assert(f.live.finalAnswer);
 f.clock(f.now+10000);f.event({type:'session.input_transcript.delta',delta:' 마저 설명하겠습니다.'});await f.engine.pulseFocused(f.live);
 assert(!f.live.completed);assert(!f.messages.some(e=>e.content==='수고하셨습니다.'));
 complete=true;f.clock(f.now+5000);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;
 assert(f.live.completed);assert.equal(f.live.turns[0].answer,'아직 설명하는 중입니다. 마저 설명하겠습니다.');
 assert(f.messages.some(e=>e.content==='수고하셨습니다.'));clearTimeout(f.live.timer);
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
 f.event({type:'session.input_transcript.delta',delta:'제 답변의 근거입니다.'});const answerStart=f.live.focus.answerStartedAt;
 f.clock(f.now+1000);f.event({type:'session.output_audio.delta',delta:speech()});
 assert.equal(f.live.focus.answerStartedAt,answerStart);
});
test('short answers continue through the five main topics and supplements until the final phase',async t=>{
 let calls=0;const f=await runtime(t,{followup:async c=>({turnComplete:true,ask:c.remainingFollowups>0,question:'추가 질문의 판단을 설명해 주세요. '+(++calls),evidence:'근거'})});
 for(let i=0;i<15;i++){
  await f.questionEnds();f.clock(f.now+6000);f.event({type:'session.input_transcript.delta',delta:'제 판단의 근거입니다.'});
  await f.engine.advance(f.live,null,true);
 }
 assert(!f.live.completed);assert.equal(f.live.supplementIndex,1);assert.equal(f.live.turns.length,15);
 f.clock(f.live.startedAt+721000);f.event({type:'session.input_transcript.delta',delta:'추가 판단의 근거입니다.'});await f.engine.advance(f.live,null,true);
 assert(f.live.completed);assert.equal(f.live.turns.length,16);clearTimeout(f.live.timer);
});
test('overall closing wins over a slow supplementary request and no new question is spoken afterwards',async t=>{
 let resolve;const f=await runtime(t,{followup:()=>new Promise(r=>{resolve=r;})});await f.questionEnds();
 f.live.index=4;f.live.current={question:'마지막 기본 질문',kind:'initial',parentQuestionId:'q0'};
 f.event({type:'session.input_transcript.delta',delta:'판단의 근거입니다.'});f.clock(f.live.focus.answerStartedAt+90000);
 const pending=f.engine.pulseFocused(f.live);await new Promise(r=>setImmediate(r));
 f.clock(f.live.startedAt+720000);await f.engine.pulseFocused(f.live);assert(!f.live.completed);
 resolve({turnComplete:true,ask:true,question:'늦게 생성된 추가 질문입니다.',evidence:'근거'});await pending;assert(f.live.completed);
 assert(!f.messages.some(e=>e.content?.includes('늦게 생성된 추가 질문')));clearTimeout(f.live.timer);
});

test('a database write crossing twelve minutes closes after the completed answer and cannot launch another question',async t=>{
 let f;f=await runtime(t,{followup:async()=>({turnComplete:true,ask:false,question:'',evidence:''}),onSave:async()=>f.clock(f.live.startedAt+721000)});
 await f.questionEnds();f.clock(f.live.startedAt+719000);f.event({type:'session.input_transcript.delta',delta:'제 답변을 마쳤습니다.'});
 await f.engine.advance(f.live,null,true);assert(f.live.completed);
 assert(!f.messages.some(e=>e.content?.includes('기본 질문 1')));assert(f.messages.some(e=>e.content==='수고하셨습니다.'));clearTimeout(f.live.timer);
});

test('four-second pause countdown cancels on resumed speech, then advances without a completion button or delegation',async t=>{
 let calls=0;const f=await runtime(t,{followup:async()=>{calls++;return {turnComplete:true,ask:true,question:'그 판단의 근거를 더 설명해 주시겠습니까?',evidence:'근거'};}});
 await f.questionEnds();await f.engine.pulseFocused(f.live);
 assert(!f.states.some(e=>e.phase==='countdown'),'No countdown before an answer');
 f.event({type:'session.input_transcript.delta',delta:'제 판단의 근거입니다.'});
 const pcm=Buffer.alloc(480);for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(2000,i);
 f.event({type:'session.input_audio.append',audio:pcm.toString('base64')});
 f.clock(f.now+1000);await f.engine.pulseFocused(f.live);assert.equal(f.states.at(-1).remainingSeconds,3);
 f.clock(f.now+1000);await f.engine.pulseFocused(f.live);assert.equal(f.states.at(-1).remainingSeconds,2);
 f.event({type:'session.input_audio.append',audio:pcm.toString('base64')});assert.equal(f.states.at(-1).phase,'speaking');assert.equal(calls,1);
 f.clock(f.now+3999);await f.engine.pulseFocused(f.live);assert.equal(calls,1);assert.equal(f.live.turns.length,0);
 f.clock(f.now+1);await f.engine.pulseFocused(f.live);await f.live.autoAdvancePromise;
 assert.equal(calls,2);assert.equal(f.live.turns.length,1);assert.equal(f.live.followups,1);
 assert(f.states.some(e=>e.phase==='processing'));
 await f.engine.pulseFocused(f.live);assert.equal(calls,2,'Only the current answer advances once; the early candidate was discarded');
});
test('speech resuming while the follow-up is being generated discards the old question even before new transcript arrives',async t=>{
 let resolve;const f=await runtime(t,{followup:()=>new Promise(r=>{resolve=r;})});await f.questionEnds();
 f.event({type:'session.input_transcript.delta',delta:'제 판단의 근거입니다.'});f.clock(f.now+4000);
 await f.engine.pulseFocused(f.live);await new Promise(r=>setImmediate(r));
 const pcm=Buffer.alloc(480);for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(2000,i);
 f.event({type:'session.input_audio.append',audio:pcm.toString('base64')});
 resolve({turnComplete:true,ask:true,question:'폐기할 추가 질문',evidence:'근거'});await f.live.autoAdvancePromise;
 assert.equal(f.live.turns.length,0);assert(!f.messages.some(e=>e.content?.includes('폐기할 추가 질문')));
 assert.equal(f.states.at(-1).phase,'speaking');
});

test('feedback stores the actual spoken question separately from source wording and excludes later backchannels',async t=>{
 const f=await runtime(t);f.live.current.question='지원 동기를 짧게 말해보라';
 f.event({type:'session.output_transcript.delta',delta:'면접을 시작하겠습니다. 지원 동기를 간략히 '});
 f.event({type:'session.output_transcript.delta',delta:'말씀해 주시겠습니까?'});
 await f.questionEnds();f.event({type:'session.input_transcript.delta',delta:'제 지원 동기는 다음과 같습니다.'});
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
