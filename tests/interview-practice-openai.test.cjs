'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {fixture}=require('./helpers/interview-mock-cli-fixture.cjs');
const {createHandler,cleanup}=require('../api/interview-practice-openai');
const {wav}=require('./interview-exam.test.cjs');
const migration=fs.readdirSync('supabase/migrations').find(n=>n.endsWith('_interview_portal_practice_access.sql'));
async function setup(t){
 const f=await fixture();t.after(()=>f.db.close());
 for(const file of ['20261031052127_fix_mock_access_portal_accounts.sql','20261103062648_interview_mock_operations_monitor.sql','20261104053835_iphone_practice_cli.sql','20261104060123_iphone_practice_unlimited_retention.sql'])await f.db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(n=>n.endsWith('_interview_practice_reference_assessment.sql')),'utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(n=>n.endsWith('_interview_practice_result_reference_answer.sql')),'utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/20261112025510_interview_personality_test_usage.sql','utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/20261117024501_interview_practice_missing_result_response.sql','utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/20261202043747_interview_job_practice_budget.sql','utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/20261202043751_interview_practice_progress.sql','utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/20261202043756_interview_practice_record_first.sql','utf8'));
 // Reproduce production: published questions, only draft rubrics, portal-only owner.
 await f.db.exec("update ip_question_rubrics set status='draft';insert into ip_owners(id,name) values('iw_practice_test','가상 면접 전용 계정');insert into ip_members(student_id,track,exam_number,expires_on,mock_test_enabled) values('iw_practice_test','공채','portal-practice-test','2099-01-01',true);");
 await f.db.exec("insert into ip_sources(id,filename,sha256,track) values('practice-source','practice-fixture.hwpx','fixture','공채');");
 await f.db.query("insert into ip_occurrences(id,source_id,question_id,number,locator,original_prompt,answer) values('practice-ref','practice-source',$1,'1','paragraph:1',$2,$3)",[f.detail.question.id,f.detail.question.prompt,'상황을 확인합니다. 동료에게 보고합니다. 조치를 기록합니다.']);
 let identity='iw_practice_test',enabled=true,uploads=0,providers=0,failUpload=false,failInference=false;
 const tasks=[],invoke=(action,actor,body)=>f.rpc(['get','create'].includes(action)&&actor.testApp===true?'ip_practice_record_service':'ip_openai_practice_service')(action,actor,body);
 const d={get enabled(){return enabled;},authenticate:async()=>({id:identity}),requireAccess:f.deps('job').requireMockAccess,invoke,
  record:f.rpc('ip_practice_record_service'),
  storage:()=>({read:async id=>{if(!f.files.has(id))throw Error('recording_unavailable');return f.files.get(id);},put:async(id,audio)=>{uploads++;if(failUpload)throw Error('recording_unavailable');f.files.set(id,audio);},remove:async id=>{if(failUpload)throw Error('offline');f.files.delete(id);}}),
  progress:body=>f.rpc('ip_practice_progress_service')('update',{type:'server',id:'test'},body),
  budget:(action,body)=>f.rpc('ip_job_practice_budget_service')(action,{type:'server',id:'test'},body),
  schedule:task=>tasks.push(task),provider:()=>{providers++;return {models:f.models,transcribe:async()=>f.personality.transcript,infer:async(...args)=>{if(failInference)throw Error('ambiguous paid response');return f.infer(...args);}};},secret:'s'.repeat(32)};
 const handler=createHandler(d),body=(mode='job')=>({action:'submit',accountId:identity,id:randomUUID(),mode,questionId:mode==='job'?f.detail.question.id:f.personality.question.id,questionPrompt:mode==='job'?f.detail.question.prompt:f.personality.question.prompt,audioBase64:wav().toString('base64')});
 return {...f,d,invoke,body,call:(b,headers)=>f.callHandler(handler,{accountId:identity,...b},headers),finish:()=>Promise.all(tasks),identity:id=>identity=id,enabled:v=>enabled=v,failUpload:v=>failUpload=v,failInference:v=>failInference=v,get providers(){return providers;},get uploads(){return uploads;}};
}
test('portal-only enrolled accounts practice published job/personality questions with draft rubrics and no grade',async t=>{
 const f=await setup(t);assert.equal((await f.call({action:'status'})).data.ready,true);
 for(const mode of ['job','personality']){
  const b=f.body(mode);assert.equal((await f.call(b)).status,200);await f.finish();
  const saved=await f.call({action:'get',id:b.id});assert.equal(saved.data.state,'completed');
  assert.equal(saved.data.report.status,'practice_feedback');assert.equal(saved.data.report.grade,null);assert.equal(saved.data.report.score,null);assert.equal(saved.data.report.audit,undefined);
 }
 assert.equal((await f.db.query("select count(*)::int n from students where id='iw_practice_test'")).rows[0].n,0);
 assert.equal((await f.db.query("select count(*)::int n from ip_question_rubrics where status='reviewed'")).rows[0].n,0);
 assert.equal((await f.db.query('select count(*)::int n from ip_job_exam_attempts')).rows[0].n,0);
 assert.equal((await f.db.query('select count(*)::int n from ip_personality_attempts')).rows[0].n,0);
});
test('concurrent and repeated submissions/rereads execute the provider exactly once',async t=>{
 const f=await setup(t),b=f.body();await Promise.all([f.call(b),f.call(b),f.call(b)]);await f.finish();assert.equal(f.providers,1);
 for(let n=0;n<3;n++){assert.equal((await f.call(b)).status,200);assert.equal((await f.call({action:'get',id:b.id})).data.state,'completed');}
 assert.equal(f.providers,1);f.enabled(false);assert.equal((await f.call({action:'get',id:b.id})).data.state,'completed');
 assert.equal((await f.call({...b,questionPrompt:'위조 질문'})).status,409);
});
test('unapproved or foreign account, unpublished/other-track questions and original-prompt tampering cannot invoke AI',async t=>{
 const f=await setup(t),b=f.body();
 assert.equal((await f.call({...b,accountId:'ip-b'})).status,403);
 assert.equal((await f.call(b,{origin:'https://evil.example'})).status,403);
 assert.equal((await f.call({...b,questionPrompt:'변경 문구'})).status,409);
 await f.db.query("update ip_questions set status='draft' where id=$1",[b.questionId]);assert.equal((await f.call(b)).status,409);
 await f.db.query("update ip_questions set status='published',tracks=array['기관'] where id=$1",[b.questionId]);assert.equal((await f.call(b)).status,409);
 await f.db.exec("update ip_members set mock_test_enabled=false where student_id='iw_practice_test'");assert.equal((await f.call({action:'status'})).status,403);
 assert.equal(f.providers,0);assert.equal(f.uploads,0);
});
test('lost provider response becomes unknown; retries and polling never repeat paid work',async t=>{
 const f=await setup(t);f.failInference(true);const b=f.body();await f.call(b);await f.finish();
 assert.equal((await f.call({action:'get',id:b.id})).data.state,'unknown');await f.call(b);await f.finish();assert.equal(f.providers,1);
});
test('upload failure is retryable before any paid execution using the same request ID',async t=>{
 const f=await setup(t),b=f.body();f.failUpload(true);assert.equal((await f.call(b)).status,503);assert.equal(f.providers,0);
 f.failUpload(false);await f.call(b);await f.finish();assert.equal(f.providers,1);assert.equal((await f.call({action:'get',id:b.id})).data.state,'completed');
});
test('owner isolation, server-only transitions, strict RLS and expiry/cleanup preserve other records',async t=>{
 const f=await setup(t),b=f.body();await f.call(b);await f.finish();
 f.identity('ip-b');assert.equal((await f.call({action:'get',id:b.id})).status,404);f.identity('iw_practice_test');
 await assert.rejects(f.invoke('claim',{type:'student',id:'iw_practice_test'},{id:b.id}),/forbidden/);
 for(const role of ['anon','authenticated']){await f.db.exec('set role '+role);await assert.rejects(f.db.query('select * from ip_openai_practice_attempts'),/permission denied/);await assert.rejects(f.invoke('status',{type:'student',id:'iw_practice_test'}),/permission denied/);await f.db.exec('reset role');}
 await f.db.query("update ip_openai_practice_attempts set retain_until=now()-interval '1 second' where id=$1",[b.id]);assert.equal((await f.call({action:'get',id:b.id})).status,404);
 f.failUpload(true);await assert.rejects(cleanup(f.d),/offline/);assert.equal((await f.db.query('select count(*)::int n from ip_openai_practice_attempts')).rows[0].n,1);
 f.failUpload(false);assert.equal((await cleanup(f.d)).removed,1);assert.equal(f.files.has(b.id),false);
 const flags=(await f.db.query("select prosecdef,proconfig from pg_proc where proname='ip_openai_practice_service'")).rows[0];assert.equal(flags.prosecdef,false);assert.ok(flags.proconfig.some(s=>s.startsWith('search_path=')));
});

test('missing, foreign and expired results return a normal RPC response and remain API 404s',async t=>{
 const f=await setup(t),actor={type:'student',id:'iw_practice_test'},missing=randomUUID();
 assert.deepEqual(await f.invoke('get',actor,{id:missing}),{ok:false,error:'not_found'});
 assert.deepEqual(await f.call({action:'get',id:missing}),{status:404,data:{ok:false,error:'not_found'}});
 const b=f.body();await f.call(b);await f.finish();
 assert.deepEqual(await f.invoke('get',{type:'student',id:'ip-b'},{id:b.id}),{ok:false,error:'not_found'});
 assert.equal((await f.call({action:'get',id:b.id})).data.state,'completed');
 await f.db.query("update ip_openai_practice_attempts set retain_until=now()-interval '1 second' where id=$1",[b.id]);
 assert.deepEqual(await f.invoke('get',actor,{id:b.id}),{ok:false,error:'not_found'});
 assert.equal((await f.call({action:'get',id:b.id})).status,404);
 assert.equal(f.providers,1);assert.equal(f.uploads,1);
});

test('API supports the previous RPC exception during rollout and checks access before lookup',async()=>{
 let invokes=0,allowed=true;
 const handler=createHandler({authenticate:async()=>({id:'owner'}),requireAccess:async()=>{if(!allowed)throw Error('forbidden');},invoke:async()=>{invokes++;throw Error('not_found');}});
 const call=async()=>{let status,data;await handler({method:'POST',headers:{host:'localhost'},body:{action:'get',accountId:'owner',id:randomUUID()}},{setHeader(){},status(n){status=n;return this;},json(value){data=value;}});return {status,data};};
 assert.deepEqual(await call(),{status:404,data:{ok:false,error:'not_found'}});
 allowed=false;assert.equal((await call()).status,403);assert.equal(invokes,1);
});
test('expired execution is held without another provider call and stale completion cannot overwrite it',async t=>{
 const f=await setup(t),b=f.body(),actor={type:'student',id:'iw_practice_test'},server={type:'server',id:'test'};
 const hash=require('../lib/interview-exam-scoring').digest(wav());
 await f.invoke('create',actor,{id:b.id,mode:b.mode,questionId:b.questionId,questionPrompt:b.questionPrompt,audioHash:hash});const token=randomUUID();assert.equal((await f.invoke('claim',server,{id:b.id,token,audioHash:hash})).claimed,true);
 await f.db.query("update ip_openai_practice_attempts set started_at=now()-interval '5 minutes' where id=$1",[b.id]);assert.equal((await f.call({action:'get',id:b.id})).data.state,'unknown');await f.call(b);assert.equal(f.providers,0);
 await assert.rejects(f.invoke('complete',server,{id:b.id,token,report:{status:'practice_feedback',grade:null,score:null}}),/lease_lost/);
});
test('OpenAI practice audio uses its own private namespace and cannot delete graded exam audio',async()=>{
 const {createJobExamStorage}=require('../lib/interview-job-exam-storage.cjs'),urls=[],id=randomUUID();
 const storage=createJobExamStorage({url:'https://db.example',key:'private-fixture',prefix:'openai-practice/',fetchImpl:async(url,opts)=>{urls.push({url,opts});return {ok:true};}});
 await storage.put(id,Buffer.from('audio'));await storage.remove(id);
 assert.ok(urls[0].url.endsWith('/openai-practice/'+id+'/answer.wav'));assert.deepEqual(JSON.parse(urls[1].opts.body).prefixes,['openai-practice/'+id+'/answer.wav']);
 assert.throws(()=>createJobExamStorage({url:'https://db.example',key:'private-fixture',prefix:'../'}),/invalid_storage_prefix/);
});

test('approved enrollment with no end date still practices with bounded private audio retention',async t=>{
 const f=await setup(t);await f.db.exec("update ip_members set expires_on=null where student_id='iw_practice_test'");
 assert.equal((await f.call({action:'status'})).data.ready,true);
 const b=f.body();assert.equal((await f.call(b)).status,200);await f.finish();
 const row=(await f.db.query('select retain_until from ip_openai_practice_attempts where id=$1',[b.id])).rows[0];
 assert.ok(Date.parse(row.retain_until)>Date.now()+30*86400000);assert.ok(Date.parse(row.retain_until)<Date.now()+32*86400000);
});

test('source-answer criteria are frozen at submission and evidence-backed practice verdict reaches the saved report',async t=>{
 const f=await setup(t),b=f.body(),spoken='상황을 확인합니다. 동료에게 보고합니다. 조치를 기록합니다.';
 f.d.provider=()=>({models:f.models,transcribe:async()=>spoken,infer:async(input,options)=>{
  assert.equal(options.schema.properties.assessment.type,'array');assert.equal(input.criteria.length,3);
  return {summary:'핵심 내용을 설명했습니다.',strengths:[{turnId:'1',quote:spoken,feedback:'조치 순서를 설명했습니다.'}],improvements:[],nextPractice:[],assessment:input.criteria.map(c=>({index:c.index,status:'O',quote:c.claim,reason:'예시답변의 핵심 내용과 일치합니다.'}))};
 }});
 await f.call(b);await f.finish();
 await f.db.exec("update ip_occurrences set answer='나중에 변경한 예시답변' where id='practice-ref'");
 const saved=await f.call({action:'get',id:b.id});assert.equal(saved.data.state,'completed');
 assert.equal(saved.data.report.assessment.length,3);assert.ok(saved.data.report.assessment.every(r=>r.status==='O'));
 assert.equal(saved.data.report.assessment[0].claim,'상황을 확인합니다.');assert.equal(saved.data.report.assessmentBasis,'source_answer');
 assert.equal(saved.data.report.grade,null);assert.equal(saved.data.report.score,null);assert.equal(saved.data.report.audit,undefined);
 assert.equal((await f.db.query("select count(*)::int n from ip_question_rubrics where status='reviewed'")).rows[0].n,0);
});

test('capacity supports twenty-question sessions for one hundred students without repeated submissions consuming extra entries',async t=>{
 const f=await setup(t),status=await f.call({action:'status'});
 assert.equal(status.data.dailyAnswerLimit,100);assert.equal(status.data.dailyServiceAnswerLimit,10000);
 const b=f.body();await f.call(b);await f.finish();
 await f.db.exec("insert into ip_openai_practice_attempts(id,owner_id,mode,question,audio_hash,state,created_at,retain_until) select gen_random_uuid(),'iw_practice_test','job','{}','"+'a'.repeat(64)+"','completed',now(),now()+interval '1 day' from generate_series(1,98)");
 assert.equal((await f.call(b)).status,200);
 const last=f.body();assert.equal((await f.call(last)).status,200);await f.finish();
 assert.equal((await f.call(f.body())).status,429);
});

test('example answers are available with the submitted result while analysis is running and on legacy records without new inference',async t=>{
 const f=await setup(t),b=f.body(),reference='상황을 확인합니다. 동료에게 보고합니다. 조치를 기록합니다.';
 const submitted=await f.call(b);assert.equal(submitted.data.referenceAnswer,reference);await f.finish();
 await f.db.exec("update ip_openai_practice_attempts set question=question-'reference'");
 const legacy=await f.call({action:'get',id:b.id});assert.equal(legacy.data.referenceAnswer,reference);assert.equal(f.providers,1);
 await f.db.query("update ip_questions set prompt='원문이 바뀐 다른 질문' where id=$1",[b.questionId]);
 assert.equal((await f.call({action:'get',id:b.id})).data.referenceAnswer,null);assert.equal(f.providers,1);
 f.identity('ip-b');assert.equal((await f.call({action:'get',id:b.id})).status,404);
});

test('personality examples can be studied without applying job knowledge verdicts',async t=>{
 const f=await setup(t),b=f.body('personality'),example='본인의 경험과 행동, 결과를 구체적으로 설명하는 예시입니다.';
 await f.db.query("insert into ip_occurrences(id,source_id,question_id,number,locator,original_prompt,answer) values('personality-ref','practice-source',$1,'2','paragraph:2',$2,$3)",[b.questionId,b.questionPrompt,example]);
 const submitted=await f.call(b);assert.equal(submitted.data.referenceAnswer,example);await f.finish();
 const saved=await f.call({action:'get',id:b.id});assert.equal(saved.data.referenceAnswer,example);assert.deepEqual(saved.data.report.assessment,[]);assert.equal(saved.data.report.grade,null);
});

test('only authenticated test-app practice can retain agreed criteria across transcription differences',async t=>{
 const f=await setup(t),v=await seedV05(f);let calls=0;
 f.d.provider=()=>({models:f.models,transcribe:async(_audio,{pass})=>pass?'V-PASS로 상황을 확인하고 보고했습니다.':'브이패스로 상황을 확인하고 보고했습니다.',infer:async input=>{
  calls++;return {summary:'상황 확인 및 보고를 설명했습니다.',strengths:[],improvements:[],nextPractice:[],assessment:input.criteria.map(c=>({index:c.index,status:'O',quote:'상황을 확인하고 보고했습니다.',reason:'전사에 직접 근거가 있습니다.',uncertaintyReason:'none',criticalContradiction:false}))};
 }});
 for(const testApp of [false,true]){
  const body={...f.body(),questionId:v.id,questionPrompt:v.prompt},headers=testApp?{'x-interview-test-app':'1'}:{};
  assert.equal((await f.call(body,headers)).status,200);await f.finish();
  const saved=await f.call({action:'get',id:body.id},headers);
  assert.equal(saved.data.report.status,testApp?'practice_feedback':'review_required');
  assert.equal(saved.data.report.audit,undefined);
  assert(saved.data.report.assessment.every(r=>r.status===(testApp?'O':'uncertain')));
 }
 assert.equal(calls,2);
});

async function trackedPersonality(f,{fail=false,duration=10}={}){
 const {createProvider}=require('../lib/interview-exam-provider');
 const {createOpenAIInference}=require('../lib/interview-openai-report.cjs');
 let asrCalls=0,analysisCalls=0;
 f.d.recordUsage=body=>f.rpc('ip_practice_usage_service')('record',{type:'server',id:'fixture'},body);
 const common='제가 역할을 나누고 진행 상황을 확인했습니다.';
 f.d.provider=({onUsage})=>({models:{transcriber:'gpt-transcribe',analyzer:'gpt-6.1-sol'},
  transcribe:async(audio,{pass})=>createProvider({config:{enabled:true,ready:true,key:'fixture',models:{transcriber:'gpt-transcribe'}},onTranscriptionUsage:onUsage,fetchImpl:async()=>{
   asrCalls++;return {ok:true,text:async()=>JSON.stringify({text:(pass?'행사를 준비했습니다. ':'행사 준비를 맡았습니다. ')+common,usage:{type:'duration',seconds:duration}})};
  }}).transcribe(audio,pass),
  infer:createOpenAIInference({key:'fixture',model:'gpt-6.1-sol',onMetrics:onUsage,fetchImpl:async()=>{
   analysisCalls++;if(fail)throw Error('lost response');
   const value={strengths:[{quote:common,verificationQuote:common,feedback:'직접 한 행동을 설명했습니다.',agreement:'supported'}],improvements:[],nextPractice:[]};
   return {ok:true,text:async()=>JSON.stringify({id:'fixture-response',status:'completed',usage:{input_tokens:100,output_tokens:50,input_tokens_details:{cached_tokens:20}},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]})};
  }})});
 return ()=>({asrCalls,analysisCalls});
}
test('test personality feedback and every paid call usage are saved privately once',async t=>{
 const f=await setup(t),counts=await trackedPersonality(f),body=f.body('personality'),headers={'x-interview-test-app':'1'};
 assert.equal((await f.call(body,headers)).status,200);await f.finish();
 const saved=(await f.call({action:'get',id:body.id},headers)).data;
 assert.equal(saved.state,'completed');assert.equal(saved.report.status,'practice_feedback');assert.equal(saved.report.analysis.strengths.length,1);
 assert(!JSON.stringify(saved).includes('usageEvents'));assert(!JSON.stringify(saved).includes('usd'));
 const events=Object.values((await f.db.query('select report from ip_openai_practice_attempts where id=$1',[body.id])).rows[0].report.audit.usageEvents);
 assert.equal(events.length,3);assert(events.every(e=>e.status==='reported'));assert(Math.abs(events.reduce((n,e)=>n+e.usd,0)-.002162)<1e-10);
 await f.call(body,headers);await f.finish();assert.deepEqual(counts(),{asrCalls:2,analysisCalls:1});
 await assert.rejects(f.rpc('ip_practice_usage_service')('record',{type:'student',id:'iw_practice_test'},{testApp:true}),/forbidden/);
});
test('lost test personality inference keeps unconfirmed cost and never automatically retries',async t=>{
 const f=await setup(t),counts=await trackedPersonality(f,{fail:true}),body=f.body('personality'),headers={'x-interview-test-app':'1'};
 await f.call(body,headers);await f.finish();const saved=(await f.call({action:'get',id:body.id},headers)).data;
 assert.equal(saved.state,'unknown');assert.equal(saved.report,null);
 const events=Object.values((await f.db.query('select report from ip_openai_practice_attempts where id=$1',[body.id])).rows[0].report.audit.usageEvents);
 assert.equal(events.length,3);assert.equal(events.filter(e=>e.status==='unconfirmed').length,1);assert.equal(events.find(e=>e.kind==='backend').usd,null);
 await f.call(body,headers);await f.finish();assert.deepEqual(counts(),{asrCalls:2,analysisCalls:1});
});

test('practice cost audit requires the execution lease and cannot downgrade confirmed usage',async t=>{
 const f=await setup(t),body=f.body('personality'),token=randomUUID(),server={type:'server',id:'test'};
 const created=await f.invoke('create',{type:'student',id:'iw_practice_test'},{id:body.id,mode:body.mode,questionId:body.questionId,questionPrompt:body.questionPrompt,audioHash:'a'.repeat(64)});
 await f.invoke('claim',server,{id:body.id,audioHash:'a'.repeat(64),token});
 const usage=f.rpc('ip_practice_usage_service'),event={eventKey:'report:'+randomUUID(),kind:'backend',model:'gpt-6.1-sol',status:'reported',usage:{inputTokens:100},rates:{version:'fixture'},usd:.001};
 const payload={id:body.id,token,testApp:true,event};
 await usage('record',server,payload);await usage('record',server,{...payload,event:{...event,status:'unconfirmed',usd:null}});
 const stored=(await f.db.query('select report from ip_openai_practice_attempts where id=$1',[body.id])).rows[0].report.audit.usageEvents[event.eventKey];assert.equal(stored.status,'reported');assert.equal(stored.usd,.001);
 await assert.rejects(usage('record',server,{...payload,token:randomUUID()}),/lease_lost/);
 await assert.rejects(usage('record',server,{...payload,testApp:false}),/forbidden/);
 for(const change of [{status:null},{kind:null},{usd:-1},{model:3}])await assert.rejects(usage('record',server,{...payload,event:{...event,...change}}),/invalid_usage/);
 const flags=(await f.db.query("select prosecdef,has_function_privilege('anon',oid,'execute') as anon from pg_proc where oid='ip_practice_usage_service(text,jsonb,jsonb)'::regprocedure")).rows[0];assert.equal(flags.prosecdef,false);assert.equal(flags.anon,false);
});

async function seedV05(f,key='rocks'){
 const q=require('./helpers/interview-practice-v05-fixture.json')[key];
 await f.db.query("insert into ip_questions(id,prompt,category,revision,status,tracks) values($1,$2,'job',$3,'published',array['공채'])",[q.id,q.prompt,q.revision]);
 await f.db.query("insert into ip_occurrences(id,source_id,question_id,number,locator,original_prompt,answer) values($1,'practice-source',$2,'3','paragraph:3',$3,$4)",['v05-'+key,q.id,q.prompt,q.reference.answer]);
 return q;
}
test('v0.5 test-app rubric and overall critical verdict survive SQL completion and repeated reads',async t=>{
 const f=await setup(t),q=await seedV05(f),headers={'x-interview-test-app':'1'},spoken='노출암은 고조에 잠깁니다. 간출암은 기본수준면, 노출암은 평균해면입니다.';
 let calls=0;
 f.d.provider=()=>({models:f.models,transcribe:async()=>spoken,infer:async(input,options)=>{
  calls++;assert.equal(input.criteria.length,2);assert.equal(input.policy.partialCredit.otherCriteriaIndependent,true);
  assert.equal(options.schema.properties.assessment.items.properties.criticalContradiction.type,'boolean');
  return {assessment:input.criteria.map((c,i)=>({index:c.index,status:i===0?'partial':'O',quote:spoken,reason:i===0?'정의에 핵심 모순이 남아 있습니다.':'높이 기준을 설명했습니다.',uncertaintyReason:'none',criticalContradiction:i===0}))};
 }});
 const body={...f.body(),questionId:q.id,questionPrompt:q.prompt};await f.call(body,headers);await f.finish();
 for(let i=0;i<3;i++){
  const saved=await f.call({action:'get',id:body.id},headers);
  assert.equal(saved.data.state,'completed');assert.equal(saved.data.report.assessmentBasis,'rubric_v05');assert.equal(saved.data.report.assessmentOverall,'X');
  assert.deepEqual(saved.data.report.assessment.map(r=>r.status),['X','O']);assert.equal(saved.data.report.audit,undefined);assert.match(saved.data.report.analysis.summary,/핵심 모순/);
 }
 assert.equal(calls,1);
 const raw=(await f.db.query('select report from ip_openai_practice_attempts where id=$1',[body.id])).rows[0].report;
 assert.equal(raw.audit.version,'practice-rubric-0.5');assert.equal(raw.audit.rubricSourceHash.length,64);
});
test('v0.5 scope hold is saved with a specific notice and no inference or transcription',async t=>{
 const f=await setup(t),q=await seedV05(f,'blocked'),headers={'x-interview-test-app':'1'};let calls=0;
 f.d.provider=()=>({models:f.models,transcribe:async()=>{calls++;throw Error('must not transcribe');},infer:async()=>{calls++;throw Error('must not infer');}});
 const body={...f.body(),questionId:q.id,questionPrompt:q.prompt};await f.call(body,headers);await f.finish();
 const saved=await f.call({action:'get',id:body.id},headers);
 assert.equal(saved.data.state,'completed');assert.equal(saved.data.report.status,'review_required');assert.equal(saved.data.report.assessmentOverall,'uncertain');
 assert.match(saved.data.report.assessmentNotice,/평가 범위/);assert(saved.data.report.assessment.every(r=>r.holdReason==='rubric_scope_pending'));assert.equal(calls,0);
});

async function budgetedJob(f,{fail=false,missingUsage=false,legacy=false}={}){
 const q=legacy?f.detail.question:await seedV05(f),spoken='노출암은 고조에도 드러납니다. 간출암은 기본수준면, 노출암은 평균해면입니다.';
 const counts={asr:0,infer:0};
 f.d.provider=({onUsage,budgeted})=>{
  const asr=require('../lib/interview-exam-provider').createProvider({onTranscriptionUsage:onUsage,config:{enabled:true,ready:true,key:'fixture',models:{transcriber:'gpt-transcribe'}},fetchImpl:async()=>{counts.asr++;return {ok:true,text:async()=>JSON.stringify({text:spoken,usage:{type:'duration',seconds:1}})};}});
  const infer=require('../lib/interview-openai-report.cjs').createOpenAIInference({key:'fixture',model:'gpt-6.1-sol',onMetrics:onUsage,serviceTier:budgeted?'default':undefined,fetchImpl:async(_,options)=>{
   counts.infer++;if(fail)throw Error('lost response');const body=JSON.parse(options.body);assert.equal(body.service_tier,'default');const input=JSON.parse(body.input);
   const value={...(legacy?{summary:'기존 예시답변 피드백을 유지합니다.',strengths:[],improvements:[],nextPractice:[]}:{}),assessment:input.criteria.map(c=>({index:c.index,status:'O',quote:spoken,reason:'필수 내용을 충족합니다.',uncertaintyReason:'none',criticalContradiction:false}))};
   return {ok:true,text:async()=>JSON.stringify({status:'completed',...(missingUsage?{}:{usage:{input_tokens:1000,output_tokens:100}}),output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]})};
  }});
  return {models:{transcriber:'gpt-transcribe',analyzer:'gpt-6.1-sol'},transcribe:(audio,{pass})=>asr.transcribe(audio,pass),infer};
 };
 return {counts,body:{...f.body(),questionId:q.id,questionPrompt:q.prompt},headers:{'x-interview-test-app':'1'}};
}
test('job budget reserves each real adapter call, settles actual usage and preserves feedback/history',async t=>{
 const f=await setup(t),s=await budgetedJob(f);await f.call(s.body,s.headers);await f.finish();
 const saved=(await f.call({action:'get',id:s.body.id},s.headers)).data;
 assert.equal(saved.state,'completed');assert.equal(saved.report.assessmentOverall,'O');assert.equal(saved.report.audit,undefined);
 const rows=(await f.db.query('select * from ip_job_practice_cost_events')).rows;
 assert.equal(rows.length,3);assert(rows.every(r=>r.settled));assert(rows.every(r=>Number(r.charged_usd)<Number(r.reserved_usd)));
 assert.equal(Object.keys((await f.db.query('select report from ip_openai_practice_attempts where id=$1',[s.body.id])).rows[0].report.audit.usageEvents).length,3);
 f.d.budgetEnv={INTERVIEW_JOB_PRACTICE_TOTAL_USD:'0'};
 await f.call(s.body,s.headers);f.enabled(false);assert.equal((await f.call({action:'get',id:s.body.id},s.headers)).data.report.assessmentOverall,'O');
 assert.deepEqual(s.counts,{asr:2,infer:1});
});
test('unmapped job still produces legacy feedback through budgeted adapters',async t=>{
 const f=await setup(t),s=await budgetedJob(f,{legacy:true});await f.call(s.body,s.headers);await f.finish();
 const report=(await f.call({action:'get',id:s.body.id},s.headers)).data.report;
 assert.equal(report.assessmentBasis,'source_answer');assert.equal(report.analysis.summary,'기존 예시답변 피드백을 유지합니다.');
 assert.deepEqual(s.counts,{asr:2,infer:1});assert.equal((await f.db.query('select count(*)::int n from ip_job_practice_cost_events')).rows[0].n,3);
});
test('zero budget and missing budget migration stop all paid calls with a saved non-audio notice',async t=>{
 for(const kind of ['zero','missing','invalid']){
  const f=await setup(t),s=await budgetedJob(f);
  if(kind==='zero')f.d.budgetEnv={INTERVIEW_JOB_PRACTICE_DAILY_USD:'0'};
  if(kind==='missing')f.d.budget=async()=>{throw Error('rpc missing');};
  if(kind==='invalid')f.d.budgetEnv={INTERVIEW_JOB_PRACTICE_TOTAL_USD:'NaN'};
  await f.call(s.body,s.headers);await f.finish();const saved=(await f.call({action:'get',id:s.body.id},s.headers)).data;
  assert.equal(saved.state,'completed');assert.equal(saved.report.assessmentBasis,'budget_hold');assert.match(saved.report.assessmentNotice,/이용 한도/);
  assert(!saved.report.assessmentNotice.includes('인식'));assert.deepEqual(s.counts,{asr:0,infer:0});
  await f.call(s.body,s.headers);await f.finish();assert.deepEqual(s.counts,{asr:0,infer:0});
 }
});
test('lost/missing job usage keeps the reserved charge and never repeats paid requests',async t=>{
 for(const missingUsage of [false,true]){
  const f=await setup(t),s=await budgetedJob(f,{fail:!missingUsage,missingUsage});await f.call(s.body,s.headers);await f.finish();
  const saved=(await f.call({action:'get',id:s.body.id},s.headers)).data;
  assert.equal(saved.state,missingUsage?'completed':'unknown');
  const row=(await f.db.query("select * from ip_job_practice_cost_events where event->>'kind'='backend'")).rows[0];
  assert.equal(row.settled,false);assert.equal(row.charged_usd,row.reserved_usd);
  await f.call(s.body,s.headers);await f.finish();assert.deepEqual(s.counts,{asr:2,infer:1});
 }
});
async function budgetLease(f){
 const b=f.body(),token=randomUUID(),actor={type:'student',id:'iw_practice_test'};
 await f.invoke('create',actor,{id:b.id,mode:'job',questionId:b.questionId,questionPrompt:b.questionPrompt,audioHash:'a'.repeat(64)});
 await f.invoke('claim',{type:'server',id:'test'},{id:b.id,token,audioHash:'a'.repeat(64)});
 return {id:b.id,token,testApp:true};
}
const budgetEvent=()=>({eventKey:'report:'+randomUUID(),kind:'backend',model:'gpt-6.1-sol',status:'unconfirmed',usage:{},rates:{},usd:null});
test('atomic budget caps, ownership, idempotency, delayed settlement and ledger retention',async t=>{
 const f=await setup(t),lease=await budgetLease(f),limits={dailyUsd:1,totalUsd:1,studentDailyUsd:1};
 const events=[budgetEvent(),budgetEvent()];
 const results=await Promise.all(events.map(event=>f.d.budget('reserve',{...lease,event,limits,reserveUsd:.6})));
 assert.equal(results.filter(r=>r.allowed).length,1);
 const event=events[results.findIndex(r=>r.allowed)];
 assert.equal((await f.d.budget('reserve',{...lease,event,limits,reserveUsd:.6})).allowed,false);
 await assert.rejects(f.d.budget('settle',{...lease,token:randomUUID(),event:{...event,status:'reported',usd:.1}}),/lease_lost/);
 await f.db.query("update ip_openai_practice_attempts set state='unknown' where id=$1",[lease.id]);
 await f.d.budget('settle',{...lease,event:{...event,status:'reported',usd:.1}});
 await f.d.budget('settle',{...lease,event:{...event,status:'unconfirmed'}});
 assert.equal(Number((await f.db.query('select charged_usd from ip_job_practice_cost_events')).rows[0].charged_usd),.1);
 await f.db.query('delete from ip_openai_practice_attempts where id=$1',[lease.id]);
 assert.equal((await f.db.query('select count(*)::int n from ip_job_practice_cost_events')).rows[0].n,1);
 for(const role of ['anon','authenticated']){await f.db.exec('set role '+role);await assert.rejects(f.db.query('select * from ip_job_practice_cost_events'),/permission denied/);await assert.rejects(f.d.budget('reserve',{}),/permission denied/);await f.db.exec('reset role');}
});
test('each monetary limit is independent and uncertain costs cannot be erased or exceeded silently',async t=>{
 for(const cap of ['dailyUsd','totalUsd','studentDailyUsd']){
  const f=await setup(t),lease=await budgetLease(f),limits={dailyUsd:1,totalUsd:1,studentDailyUsd:1,[cap]:.05};
  assert.equal((await f.d.budget('reserve',{...lease,event:budgetEvent(),limits,reserveUsd:.06})).allowed,false);
 }
 const f=await setup(t),lease=await budgetLease(f),event=budgetEvent(),limits={dailyUsd:3,totalUsd:30,studentDailyUsd:1};
 await f.d.budget('reserve',{...lease,event,limits,reserveUsd:.1});
 await f.d.budget('settle',{...lease,event:{...event,status:'estimated',usd:.01}});
 assert.equal(Number((await f.db.query('select charged_usd from ip_job_practice_cost_events')).rows[0].charged_usd),.1);
 await f.d.budget('settle',{...lease,event:{...event,status:'reported',usd:.2}});
 assert.equal((await f.d.budget('reserve',{...lease,event:budgetEvent(),limits,reserveUsd:.01})).allowed,false);
});

const gate=()=>{let release;const wait=new Promise(resolve=>release=resolve);return {wait,release};};
for(const mode of ['v05','job','personality'])test('persisted progress exposes transcript before feedback, without repeat calls: '+mode,async t=>{
 const f=await setup(t),q=mode==='v05'?await seedV05(f):null,headers={'x-interview-test-app':'1'};
 const asr=gate(),grading=gate(),asrStarted=gate(),gradingStarted=gate();t.after(()=>{asr.release();grading.release();});
 const spoken='상황을 확인하고 동료에게 보고했습니다.';let transcriptions=0,inferences=0;
 f.d.provider=()=>({models:f.models,transcribe:async()=>{transcriptions++;asrStarted.release();await asr.wait;return spoken;},infer:async input=>{
  inferences++;gradingStarted.release();await grading.wait;
  return {summary:'상황 확인과 보고를 설명했습니다.',strengths:[],improvements:[],nextPractice:[],assessment:(input.criteria||[]).map(c=>({index:c.index,status:'O',quote:spoken,reason:'답변에서 확인했습니다.',uncertaintyReason:'none',criticalContradiction:false}))};
 }});
 const b={...f.body(mode==='personality'?'personality':'job'),...(q?{questionId:q.id,questionPrompt:q.prompt}:{})};
 assert.equal((await f.call(b,headers)).status,200);await asrStarted.wait;
 const read=()=>f.call({action:'get',id:b.id},headers);
 let saved=(await read()).data;assert.equal(saved.state,'running');assert.equal(saved.progress.stage,'transcribing');assert.equal(saved.progress.transcript,undefined);
 asr.release();await gradingStarted.wait;
 for(let i=0;i<3;i++){saved=(await read()).data;assert.equal(saved.state,'running');assert.equal(saved.progress.stage,'grading');assert.equal(saved.progress.transcript,spoken);assert.equal(saved.progress.transcriptMatched,true);assert.equal(saved.report,null);}
 f.identity('ip-b');assert.equal((await read()).status,404);f.identity('iw_practice_test');
 grading.release();await f.finish();saved=(await read()).data;assert.equal(saved.state,'completed');assert.equal(saved.report.transcripts[0],spoken);
 await f.call(b,headers);await f.finish();assert.equal(transcriptions,2);assert.equal(inferences,1);
});
test('progress validates lease, state, fields and cannot be downgraded or exposed to other roles',async t=>{
 const f=await setup(t),lease=await budgetLease(f),update=progress=>f.d.progress({...lease,progress});
 await update({stage:'transcribing'});
 for(const progress of [{stage:'done'},{stage:'grading',transcript:'',transcriptMatched:true},{stage:'grading',transcript:'x'.repeat(12001),transcriptMatched:true},{stage:'grading',transcript:'답변'},{stage:'transcribing',transcript:'답변'},{stage:'transcribing',secret:'x'}])await assert.rejects(update(progress),/invalid_progress/);
 await assert.rejects(f.d.progress({...lease,token:randomUUID(),progress:{stage:'transcribing'}}),/lease_lost/);
 await assert.rejects(f.rpc('ip_practice_progress_service')('update',{type:'student',id:'iw_practice_test'},{...lease,progress:{stage:'transcribing'}}),/forbidden/);
 await update({stage:'grading',transcript:'인식된 답변',transcriptMatched:false});await assert.rejects(update({stage:'transcribing'}),/invalid_progress/);
 for(const role of ['anon','authenticated']){await f.db.exec('set role '+role);await assert.rejects(update({stage:'transcribing'}),/permission denied/);await f.db.exec('reset role');}
 await f.invoke('unknown',{type:'server',id:'test'},lease);await assert.rejects(update({stage:'transcribing'}),/lease_lost/);
 const saved=await f.call({action:'get',id:lease.id},{'x-interview-test-app':'1'});assert.equal(saved.data.state,'unknown');assert.equal(saved.data.progress.transcript,'인식된 답변');
});
test('missing progress persistence fails before paid transcription and never retries automatically',async t=>{
 const f=await setup(t);let paid=0;f.d.progress=async()=>{throw Error('unavailable');};f.d.provider=()=>({models:f.models,transcribe:async()=>{paid++;return '답변';},infer:async()=>{paid++;}});
 const b=f.body();await f.call(b,{'x-interview-test-app':'1'});await f.finish();
 assert.equal((await f.call({action:'get',id:b.id},{'x-interview-test-app':'1'})).data.state,'unknown');
 await f.call(b,{'x-interview-test-app':'1'});await f.finish();assert.equal(paid,0);
});
test('grading failure preserves the transcript for reads without repeating paid work',async t=>{
 const f=await setup(t),b=f.body(),headers={'x-interview-test-app':'1'};f.failInference(true);
 await f.call(b,headers);await f.finish();
 const saved=(await f.call({action:'get',id:b.id},headers)).data;
 assert.equal(saved.state,'unknown');assert.equal(saved.progress.stage,'grading');assert.equal(saved.progress.transcript,f.personality.transcript);
 await f.call(b,headers);await f.finish();assert.equal(f.providers,1);
});

for(const mode of ['v05','job','personality'])test('record first is one ASR only; explicit feedback reuses it and never repeats paid work: '+mode,async t=>{
 const f=await setup(t),q=mode==='v05'?await seedV05(f):null,h={'x-interview-test-app':'1'};
 let asr=0,infer=0;const spoken='상황을 확인하고 동료에게 보고했습니다.';
 f.d.provider=()=>({models:f.models,transcribe:async()=>{asr++;return spoken;},infer:async input=>{infer++;return {summary:'상황을 확인했습니다.',strengths:[],improvements:[],nextPractice:[],assessment:(input.criteria||[]).map(c=>({index:c.index,status:'O',quote:spoken,reason:'답변에 근거가 있습니다.',uncertaintyReason:'none',criticalContradiction:false}))};}});
 const b={...f.body(mode==='personality'?'personality':'job'),action:'record',...(q?{questionId:q.id,questionPrompt:q.prompt}:{})};
 assert.equal((await f.call(b,h)).status,200);await f.finish();
 for(let i=0;i<3;i++){const r=(await f.call({action:'get',id:b.id},h)).data;assert.equal(r.state,'recorded');assert.equal(r.phase,'recording');assert.equal(r.recording.text,spoken);assert.equal(r.recording.model,undefined);assert.equal(r.report,null);}
 await f.call(b,h);await f.finish();assert.equal(asr,1);assert.equal(infer,0);
 assert.equal((await f.call({...b,action:'submit'},h)).status,409);
 assert.equal((await f.call({action:'feedback',id:b.id,transcript:'위조'},h)).status,400);
 assert.equal((await f.call({action:'feedback',id:b.id})).status,403);
 f.identity('ip-b');assert.equal((await f.call({action:'feedback',id:b.id},h)).status,404);f.identity('iw_practice_test');
 await Promise.all([f.call({action:'feedback',id:b.id},h),f.call({action:'feedback',id:b.id},h)]);await f.finish();
 const r=(await f.call({action:'get',id:b.id},h)).data;assert.equal(r.state,'completed');assert.equal(r.phase,'feedback');assert.equal(r.report.transcripts[0],spoken);assert.equal(asr,2);assert.equal(infer,1);
 await f.call({action:'feedback',id:b.id},h);await f.call(b,h);await f.finish();assert.equal(asr,2);assert.equal(infer,1);
 const row=(await f.db.query('select recorded_at,feedback_requested_at,feedback_completed_at from ip_openai_practice_attempts where id=$1',[b.id])).rows[0];assert(row.recorded_at&&row.feedback_requested_at&&row.feedback_completed_at);
});
test('record-first uses shared real-adapter budget and retains recording when feedback budget is stopped',async t=>{
 const f=await setup(t),s=await budgetedJob(f),b={...s.body,action:'record'};
 await f.call(b,s.headers);await f.finish();assert.deepEqual(s.counts,{asr:1,infer:0});
 assert.equal((await f.db.query('select count(*)::int n from ip_job_practice_cost_events')).rows[0].n,1);
 f.d.budgetEnv={INTERVIEW_JOB_PRACTICE_TOTAL_USD:'0'};
 await f.call({action:'feedback',id:b.id},s.headers);await f.finish();
 const r=(await f.call({action:'get',id:b.id},s.headers)).data;
 assert.equal(r.state,'completed');assert(r.recording.text.length>0);assert.equal(r.report.assessmentBasis,'budget_hold');assert.deepEqual(s.counts,{asr:1,infer:0});
});
test('record-only budget hold, lost audio and stale leases never trigger automatic paid retries',async t=>{
 const f=await setup(t),s=await budgetedJob(f),b={...s.body,action:'record'};
 f.d.budgetEnv={INTERVIEW_JOB_PRACTICE_TOTAL_USD:'0'};await f.call(b,s.headers);await f.finish();
 assert.equal((await f.call({action:'get',id:b.id},s.headers)).data.state,'record_unavailable');
 assert.equal((await f.call({action:'feedback',id:b.id},s.headers)).status,409);assert.deepEqual(s.counts,{asr:0,infer:0});
 f.d.budgetEnv={};const next={...b,id:randomUUID()};await f.call(next,s.headers);await f.finish();assert.deepEqual(s.counts,{asr:1,infer:0});
 f.files.set(next.id,Buffer.from('tampered audio'));await f.call({action:'feedback',id:next.id},s.headers);await f.finish();
 assert.equal((await f.call({action:'get',id:next.id},s.headers)).data.state,'unknown');await f.call({action:'feedback',id:next.id},s.headers);await f.finish();assert.deepEqual(s.counts,{asr:1,infer:0});
 await assert.rejects(f.d.record('record_complete',{type:'server',id:'test'},{id:next.id,token:randomUUID(),testApp:true,recording:{text:'forged',notice:'',model:'fixture'}}),/lease_lost/);
 for(const role of ['anon','authenticated']){await f.db.exec('set role '+role);await assert.rejects(f.d.record('get',{type:'student',id:'iw_practice_test',testApp:true},{id:b.id}),/permission denied/);await f.db.exec('reset role');}
});
test('record first never disables the second recognition or independent grading of differing transcripts',async t=>{
 const f=await setup(t),q=await seedV05(f),h={'x-interview-test-app':'1'},b={...f.body(),action:'record',questionId:q.id,questionPrompt:q.prompt};let asr=0,infer=0;
 f.d.provider=()=>({models:f.models,transcribe:async()=>++asr===1?'먼저 상황을 확인하고 보고했습니다.':'현장 상황을 확인하고 보고했습니다.',infer:async input=>{infer++;return {assessment:input.criteria.map(c=>({index:c.index,status:'O',quote:'상황을 확인하고 보고했습니다.',reason:'공통 근거를 확인했습니다.',uncertaintyReason:'none',criticalContradiction:false}))};}});
 await f.call(b,h);await f.finish();assert.equal(asr,1);assert.equal(infer,0);await f.call({action:'feedback',id:b.id},h);await f.finish();
 const r=(await f.call({action:'get',id:b.id},h)).data;assert.equal(r.state,'completed');assert.equal(r.report.transcripts.length,2);assert.notEqual(r.report.transcripts[0],r.report.transcripts[1]);assert.equal(asr,2);assert.equal(infer,2);
});
test('record-first personality shares global costs and old personality flow stays compatible',async t=>{
 const f=await setup(t),counts=await trackedPersonality(f,{duration:2}),h={'x-interview-test-app':'1'},b={...f.body('personality'),action:'record'};
 await f.call(b,h);await f.finish();assert.deepEqual(counts(),{asrCalls:1,analysisCalls:0});
 await f.call({action:'feedback',id:b.id},h);await f.finish();assert.equal((await f.call({action:'get',id:b.id},h)).data.state,'completed');
 assert.deepEqual(counts(),{asrCalls:2,analysisCalls:1});assert.equal((await f.db.query('select count(*)::int n from ip_job_practice_cost_events')).rows[0].n,3);
});
test('weekly aggregate report runs without exposing answers or account identifiers',async t=>{
 const f=await setup(t),s=await budgetedJob(f);await f.call({...s.body,action:'record'},s.headers);await f.finish();
 await f.call({action:'feedback',id:s.body.id},s.headers);await f.finish();
 const report=await f.db.query(fs.readFileSync('scripts/sql/interview-practice-record-first-review.sql','utf8'));
 assert.equal(report.rows.length,7);const today=report.rows.at(-1);
 assert.equal(Number(today.recording_ready),1);assert.equal(Number(today.feedback_requests),1);assert.equal(Number(today.ready_to_feedback_percent),100);assert(Number(today.confirmed_usd)>0);
 assert(!JSON.stringify(report.rows).includes('iw_practice_test'));assert(!Object.hasOwn(today,'recording'));
});

test('production monthly adapter covers legacy personality, record-first and v0.5, preserves reads at cap',async t=>{
 const f=await setup(t);
 for(const file of ['20261111043100_interview_live_usage_ledger.sql','20261106061004_interview_openai_live_reports.sql','20261202043802_interview_monthly_budget.sql'])await f.db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
 f.d.monthlyBudget=true;
 const monthly=(action,body)=>f.rpc('ip_interview_budget_service')(action,{type:'server'},body);
 f.d.budget=(action,body)=>require('../lib/interview-monthly-budget.cjs').practice(action,body,monthly);
 const s=await budgetedJob(f);await f.call(s.body,s.headers);await f.finish();
 assert.equal((await monthly('status',{})).limitUsd,200);
 assert.equal((await f.db.query('select count(*)::int n from ip_interview_cost_events')).rows[0].n,3);
 assert.equal((await f.db.query('select count(*)::int n from ip_job_practice_cost_events')).rows[0].n,0);
 await f.db.exec('update ip_interview_budget_settings set monthly_usd=0');
 // Both ordinary legacy personality and test-app record-first obey the same cap.
 const legacy=f.body('personality');await f.call(legacy);await f.finish();
 assert.equal((await f.call({action:'get',id:legacy.id})).data.report.assessmentBasis,'budget_hold');
 const record={...f.body('personality'),action:'record'};await f.call(record,s.headers);await f.finish();
 const held=(await f.call({action:'get',id:record.id},s.headers)).data;
 assert.equal(held.state,'record_unavailable');assert.match(held.recording.notice,/이번 달 AI 이용 한도/);
 assert.equal((await f.call({action:'get',id:s.body.id},s.headers)).data.report.assessmentOverall,'O');
 assert.deepEqual(s.counts,{asr:2,infer:1});
});

test('live-job-feedback policy blocks new job practice analysis before upload or paid execution',async t=>{
 const f=await setup(t);f.d.jobFeedbackInLive=true;
 const result=await f.call(f.body('job'));
 assert.equal(result.status,409);assert.equal(result.data.error,'job_feedback_moved');
 assert.equal(f.providers,0);assert.equal(f.uploads,0);
 assert.equal((await f.call({action:'status'})).status,200);
});
