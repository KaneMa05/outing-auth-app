'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {createDb}=require('./helpers/interview-db.cjs');
const {LiveEngine,SERVER}=require('../lib/interview-live-engine');
const {createProvider}=require('../lib/interview-live-provider');
const {createHandler,configuration}=require('../api/interview-live');
const monthly=require('../lib/interview-monthly-budget.cjs');
const {voiceEvent}=require('../lib/interview-live-usage');
const formats=require('../lib/interview-live-format.cjs');
const sql=name=>fs.readFileSync('supabase/migrations/'+name,'utf8');
const student={type:'student',id:'ip-a',testApp:true,mixed15:true};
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
 const rpc=(name,actor)=>async(action,body={})=>(await db.query(`select ${name}($1,$2::jsonb,$3::jsonb) result`,[action,JSON.stringify(actor),JSON.stringify(body)])).rows[0].result;
 const invoke=(action,actor,body)=>rpc('ip_live_service',actor)(action,body);
 return {db,invoke,budget:rpc('ip_interview_budget_service',SERVER)};
}
test('mixed SQL selects own-track P/J/P/J/J, preserves legacy beta and ordinary runs, and checks admission',async t=>{
 const f=await fixture(t);
 await f.db.exec("insert into ip_questions(id,prompt,category,status,tracks) values('other','다른 직렬','job','published',array['기관']),('draft','비공개','job','draft',array['공채'])");
 const ready=await f.invoke('ready',student);assert(ready.ready);assert.deepEqual(ready.format,formats.MIXED);
 for(const [actor,count,seconds,kind] of [[student,5,1200,'mixed15'],[{type:'student',id:'ip-a',testApp:true},2,600,'legacy'],[{type:'student',id:'ip-a'},3,600,'legacy']]){
  const {run}=await f.invoke('reserve',actor,{requestKey:randomUUID()});assert.equal(run.questions.length,count);assert.equal(run.session_format,kind);
  assert.equal((Date.parse(run.deadline)-Date.parse(run.created_at))/1000,seconds);
  if(kind==='mixed15'){
   assert.deepEqual(run.questions.map(q=>q.category),['personality','job','personality','job','job']);
   assert.equal(new Set(run.questions.map(q=>q.id)).size,5);assert(!run.questions.some(q=>['other','draft'].includes(q.id)));
   await assert.rejects(f.invoke('reserve',student,{requestKey:randomUUID()}),/admission_busy/);
  }
  await f.db.query("update ip_live_runs set state='interrupted' where id=$1",[run.id]);
 }
 assert.equal((await f.db.query("select file_size_limit from storage.buckets where id='interview-live'")).rows[0].file_size_limit,64000000);
 for(const role of ['anon','authenticated']){await f.db.exec('set role '+role);await assert.rejects(f.invoke('ready',student),/permission denied/);await f.db.exec('reset role');}
});
test('insufficient job pool refuses before paid work; reserve rolls back; supplementary turns are accepted only for mixed',async t=>{
 const f=await fixture(t);await f.db.exec("update ip_questions set status='draft' where category='job'");
 assert.equal((await f.invoke('ready',student)).reason,'questions_unavailable');
 await assert.rejects(f.invoke('reserve',student,{requestKey:randomUUID()}),/questions_unavailable/);
 assert.equal((await f.db.query('select count(*)::int n from ip_live_runs')).rows[0].n,0);
 await f.db.exec("update ip_questions set status='published' where category='job'");
 const {run}=await f.invoke('reserve',student,{requestKey:randomUUID()});await f.invoke('activate',SERVER,{runId:run.id,providerId:'live_test'});
 const turns=Array.from({length:241},()=>({question:'질문',answer:'답변',complete:true,kind:'initial'}));
 await f.invoke('save',SERVER,{runId:run.id,turns,currentQuestion:'면접 종료'});
 await assert.rejects(f.invoke('save',student,{runId:run.id,turns}),/forbidden/);
 await assert.rejects(f.invoke('save',SERVER,{runId:run.id,turns:[...turns,turns[0]]}),/invalid_request/);
 await f.db.query("update ip_live_runs set session_format='legacy' where id=$1",[run.id]);
 await assert.rejects(f.invoke('save',SERVER,{runId:run.id,turns}),/invalid_request/);
});
test('1200-second voice reserves $2.20 in shared monthly cap and retains a 22-minute grace',async t=>{
 const f=await fixture(t),{run}=await f.invoke('reserve',student,{requestKey:randomUUID()});
 const event={...voiceEvent(run.id,'gpt-live-1',null),usage:{maxSeconds:1200}};
 assert.equal(monthly.reservation(event),2.2);
 assert.equal(monthly.reservation({...event,usage:{maxSeconds:600}}),1.2);
 await monthly.createLiveUsage({invoke:f.budget,record:async()=>{}})(event);
 await f.db.exec("update ip_interview_cost_events set created_at=now()-interval '21 minutes'");
 assert.equal((await f.budget('status')).blocked,false);
 await f.db.exec("update ip_interview_cost_events set created_at=now()-interval '23 minutes'");
 assert.equal((await f.budget('status')).blocked,true);
 await f.budget('settle',{scope:'live',event:voiceEvent(run.id,'gpt-live-1',900,true)});
 assert.equal((await f.budget('status')).usedAndReservedUsd,.75);
 await f.db.exec("insert into ip_interview_budget_adjustments(usd,note) values(198,'boundary')");
 let calls=0;const p=createProvider({key:'fake',onUsage:monthly.createLiveUsage({invoke:f.budget,record:async()=>{}}),fetchImpl:async()=>{calls++;throw Error('must_not_call');}});
 // A second session cannot reserve $2.20 with only $1.25 left.
 await f.db.query("update ip_live_runs set state='interrupted' where id=$1",[run.id]);
 const second=await f.invoke('reserve',student,{requestKey:randomUUID()});
 await assert.rejects(p.create('v=0','noeul',{runId:second.run.id,maxSeconds:1200}),/interview_budget_limit/);assert.equal(calls,0);
});
test('minimum clock starts at conversation begin, is idempotent, and SQL refuses early normal completion',async t=>{
 const f=await fixture(t),{run}=await f.invoke('reserve',student,{requestKey:randomUUID()});
 await f.db.query("update ip_live_runs set created_at=now()-interval '3 minutes' where id=$1",[run.id]);
 await f.invoke('activate',SERVER,{runId:run.id,providerId:'live_clock'});
 await assert.rejects(f.invoke('begin_clock',student,{runId:run.id}),/forbidden/);
 const timing=await f.invoke('begin_clock',SERVER,{runId:run.id}),again=await f.invoke('begin_clock',SERVER,{runId:run.id});
 assert.deepEqual(timing,again);assert(Math.abs(Date.now()-Date.parse(timing.startedAt))<5000);
 assert.equal(Date.parse(timing.deadline)-Date.parse(timing.startedAt),1200000);
 await assert.rejects(f.invoke('closed',SERVER,{runId:run.id,state:'completed',recordingState:'missing'}),/minimum_duration_required/);
 await f.invoke('closed',SERVER,{runId:run.id,state:'interrupted',recordingState:'missing'});
});
test('five mains finishing early continue with grounded supplementary questions; only completed answers after 15 minutes end normally',async t=>{
 const f=await fixture(t);let callback,clock=Date.now(),incomplete=false;const progress=[],contexts=[],pending=[];
 const backend=createProvider({key:'fake',onUsage:async()=>{},fetchImpl:async(_url,options)=>{
  const body=JSON.parse(options.body),c=JSON.parse(body.input);contexts.push(c);
  if(c.category==='job')assert(body.instructions.includes('job-knowledge'));
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({turnComplete:!incomplete,ask:!incomplete&&c.remainingFollowups>0,question:'구체적으로 어떻게 판단하셨습니까? '+contexts.length,evidence:'근거'})}]}]});
 }});
 const engine=new LiveEngine({invoke:f.invoke,now:()=>clock,provider:{create:async(s,v,o)=>{pending.push(o);return {id:'live_fake',sdp:'answer'};},attach:async(id,fn)=>{callback=fn;return {send:e=>{if(e.type==='session.close')callback({type:'session.closed'});},destroy(){}};},followup:backend.followup},recorder:()=>({sizes:{input:0},close(){}}),cleanup(){},storage:{upload:async()=>{}}});
 engine.onQuestion=(id,q,p)=>progress.push(p);
 const result=await engine.start(student,{requestKey:randomUUID(),sdp:'v=0'}),live=engine.sessions.get(result.runId);t.after(()=>engine.finish(live,'interrupted'));
 assert.equal(pending[0].maxSeconds,1200);assert.equal(result.progress.mainIndex,1);
 await engine.command(student,{action:'begin',runId:result.runId});clock=live.startedAt;
 for(let i=0;i<15;i++){clock+=6000;callback({type:'session.input_transcript.delta',delta:'제 판단의 근거입니다.'});await engine.advance(live,null,true);}
 assert(!live.completed);assert.equal(live.turns.length,15);assert.equal(live.supplementIndex,1);
 assert.equal(contexts.filter(c=>c.category==='job').length,9);assert(contexts.at(-1).supplemental);
 assert.deepEqual(progress.slice(0,14).map(p=>p.mainIndex),[1,1,2,2,2,3,3,3,4,4,4,5,5,5]);
 assert.deepEqual(progress.at(-1),{mainIndex:1,mainTotal:5,followupIndex:0,category:'personality',supplementIndex:1});
 clock=live.startedAt+899000;callback({type:'session.input_transcript.delta',delta:'보충 설명의 근거입니다.'});await engine.advance(live,null,true);
 assert(!live.completed);assert.equal(live.supplementIndex,2);assert.equal(progress.at(-1).category,'job');
 clock=live.startedAt+905000;incomplete=true;callback({type:'session.input_transcript.delta',delta:'아직 근거를 말씀드리면'});await engine.advance(live,null,true);
 assert(!live.completed);assert(live.answer);assert.equal(live.turns.length,16);
 incomplete=false;clock+=6000;callback({type:'session.input_transcript.delta',delta:' 이렇습니다.'});
 // Advance the database clock equivalently for its independent completion guard.
 await f.db.query("update ip_live_runs set conversation_started_at=now()-interval '15 minutes' where id=$1",[live.run.id]);
 const before=contexts.length;await engine.advance(live,null,true);assert(live.completed);assert.equal(contexts.length,before+1);
 await engine.finish(live,'completed');const saved=await f.invoke('get',student,{runId:result.runId});assert.equal(saved.run.result_report.counts.plannedMainQuestions,5);assert.equal(saved.run.result_report.counts.completedAnswers,17);
 assert.equal(formats.remainingFollowups({...live,index:0,followups:0,supplementIndex:0},live.startedAt+400000),0);
 assert.equal(formats.remainingFollowups({...live,index:0,followups:0,supplementIndex:0},live.startedAt+300000),2);
 const short=await engine.start(student,{requestKey:randomUUID(),sdp:'v=0'}),shortLive=engine.sessions.get(short.runId);
 await engine.command(student,{action:'begin',runId:short.runId});clock=shortLive.startedAt+410000;
 callback({type:'session.input_transcript.delta',delta:'제 판단의 근거입니다.'});await engine.advance(shortLive,null,true);
 assert.equal(shortLive.index,1);assert.equal(shortLive.followups,0);assert.equal(contexts.at(-1).remainingFollowups,0);
 assert.deepEqual(progress.at(-1),{mainIndex:2,mainTotal:5,followupIndex:0,category:'job'});
 // Explicit user interruption is always available, even before the minimum.
 await engine.finish(shortLive,'interrupted');
 const capped=await engine.start(student,{requestKey:randomUUID(),sdp:'v=0'}),capLive=engine.sessions.get(capped.runId);
 await engine.command(student,{action:'begin',runId:capped.runId});
 clock=capLive.startedAt+1199000;capLive.heartbeat=clock;await engine.tick();assert(engine.sessions.has(capped.runId));
 callback({type:'session.input_transcript.delta',delta:'20분까지 이어지는 근거 설명'});
 clock=Date.parse(capLive.run.deadline)+1;capLive.heartbeat=clock;await engine.tick();assert(!engine.sessions.has(capped.runId));
 const cappedRecord=await f.invoke('get',student,{runId:capped.runId});assert.equal(cappedRecord.run.state,'interrupted');assert.equal(cappedRecord.run.turns[0].complete,false);

});
test('20-minute two-channel archive retains all 57.6 MB per channel, including crash recovery',async()=>{
 const {createCloudRecorder,createCloudStorage,CHUNK}=require('../lib/interview-live-cloud-storage');
 const objects=new Map();let listLimit;
 const store=createCloudStorage({url:'https://example.supabase.co',key:'fake',fetchImpl:async(url,options)=>{
  const route=new URL(url).pathname.replace('/storage/v1','');
  if(route.startsWith('/object/list/')){const {prefix,limit}=JSON.parse(options.body);listLimit=limit;return Response.json([...objects.keys()].filter(k=>k.startsWith(prefix)).map(k=>({name:k.slice(prefix.length)})).slice(0,limit));}
  if(options.method==='DELETE'){for(const k of JSON.parse(options.body).prefixes)objects.delete(k);return Response.json({});}
  const key=route.replace(/^\/object\/(authenticated\/)?interview-live\//,'');
  if(options.method==='POST'){objects.set(key,Buffer.from(options.body));return Response.json({});}
  return new Response(objects.get(key));
 }});
 const id=randomUUID(),rec=createCloudRecorder(store,id),pcm=Buffer.alloc(CHUNK,7).toString('base64');
 for(let i=0;i<60;i++){rec.append('input',pcm);rec.append('output',pcm,i*20000);}
 assert.equal(rec.sizes.input,57600000);assert.equal(rec.sizes.output,57600000);
 await rec.flush();rec.close();assert.equal(objects.size,120);assert(await store.recover(id));
 assert.equal(listLimit,200);assert.equal(objects.size,2);
 for(const c of ['input','output']){const data=await store.get(id,c+'.wav');assert.equal(data.length,57600000);assert.equal(data[0],7);assert.equal(data.at(-1),7);}
});
test('mixed readiness requires server opt-in and client support; old clients and ordinary app stay legacy',async()=>{
 const secret='s'.repeat(40),sdp='v=0 test',env={INTERVIEW_LIVE_TRANSPORT:'vercel',INTERVIEW_LIVE_WORKER_SECRET:secret,INTERVIEW_LIVE_ENABLED:'true',INTERVIEW_LIVE_MIXED_ENABLED:'true',OPENAI_API_KEY:'fake',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fake',CRON_SECRET:secret,INTERVIEW_LIVE_RUNTIME_SECONDS:'800'};
 assert.equal(configuration(env).enabled,false);assert(configuration({...env,INTERVIEW_LIVE_RUNTIME_SECONDS:'1500'}).enabled);
 for(const [flag,client,testApp,mixed] of [[true,true,true,true],[true,false,true,false],[false,true,true,false],[true,true,false,false]]){
  const actors=[];const handler=createHandler({requireMockAccess:async()=>{},config:{enabled:true,transport:'vercel',secret,mixed15:flag},authenticateWeb:async()=>({id:'ip-a'}),invoke:async(action,actor)=>{actors.push(actor);return {ok:true,ready:true,runs:[]};}});
  let data,status;await handler({method:'POST',headers:{host:'localhost',...(testApp?{'x-interview-test-app':'1'}:{})},body:{action:'start',requestKey:randomUUID(),sdp,...(client?{clientFormat:'mixed15'}:{})}},{setHeader(){},status(n){status=n;return this;},json(d){data=d;}});
  assert.equal(status,200);assert.equal(actors[0].mixed15===true,mixed);assert.equal(require('../lib/interview-live-ticket').read(data.ticket,sdp,secret).actor.mixed15===true,mixed);
 }
});
