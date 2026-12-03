'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {setImmediate:turn}=require('node:timers/promises');
const {createReports}=require('../lib/interview-openai-report.cjs');
const {reportInput}=require('../lib/interview-mock-analysis.cjs'),{digest}=require('../lib/interview-exam-scoring');
const fixed=require('../lib/interview-fixed-voice.cjs'),script=require('../docs/testing/interview-fixed-voice-v1-script.json');
const owner={type:'student',id:'ip-a',testApp:true},server={type:'server',id:'feedback-test'};
const analysis={summary:'실제 답변에서 확인할 수 있는 행동을 정리했습니다.',strengths:[],improvements:[],nextPractice:[]};
async function apiCall(handler,body){let status,data;await handler({method:'POST',headers:{host:'localhost',origin:'http://localhost','x-interview-test-app':'1'},body},{setHeader(){},status(value){status=value;return this;},json(value){data=value;}});return {status,data};}
function result(run){return {status:'practice_feedback',grade:null,score:null,analysis,audit:{sourceHash:digest(reportInput(run))}};}
function sourceRun({jobs=false}={}){
 const questions=jobs?fixed.plan.questions.slice(0,3).map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:q.category})):
  [{id:'synthetic-personality',prompt:'협업 경험을 말씀해주세요.',category:'personality'}];
 return {id:randomUUID(),state:'completed',session_format:jobs?'focused12':'legacy',recording_state:'ready',questions,
  turns:questions.map((q,index)=>({kind:'initial',question:q.prompt,parentQuestionId:q.id,answer:`실제 합성 답변 ${index+1}에서 역할을 나누었습니다.`,complete:true,audioStartBytes:index*96000,audioEndBytes:(index+1)*96000}))};
}
function memory(run,{failComplete=0}={}){
 let processing=null,execution,completes=0;const actions=[];
 return {get processing(){return processing;},get completes(){return completes;},actions,async invoke(action,_actor,body){
  actions.push(action);
  if(action==='claim'){
   if(processing)return {claimed:false,processing};execution=body.token;processing={state:'running',stage:'preparing',report:null};return {claimed:true,processing};
  }
  if(action==='get')return {processing};
  assert.equal(body.token,execution);
  if(action==='progress')processing={...processing,stage:body.stage};
  if(action==='checkpoint')processing={...processing,stage:body.stage,report:structuredClone(body.report)};
  if(action==='complete'){completes++;if(completes<=failComplete)throw Error('transient_storage');processing={state:'completed',stage:'completed',report:structuredClone(body.report)};}
  if(action==='unknown'&&processing.state!=='completed')processing={...processing,state:'unknown',stage:'attention'};
  return {processing};
 }};
}
function response(options){
 const input=JSON.parse(JSON.parse(options.body).input);
 const output=input.criteria?{assessment:input.criteria.map(c=>({index:c.index,status:'X',quote:'',reason:'합성 검사에서 필수 설명의 누락을 표시합니다.',uncertaintyReason:'none',criticalContradiction:false}))}:
  {...analysis,...(input.questionGroups?{groupReviews:input.questionGroups.map(group=>({groupId:group.id,evidence:group.turnIds.filter(id=>input.turns.find(t=>t.id===id).answer.trim()).slice(0,3).map(id=>({turnId:id,quote:input.turns.find(t=>t.id===id).answer})),remainingDetail:''}))}:{})};
 return {ok:true,text:async()=>JSON.stringify({id:'resp_synthetic_'+randomUUID(),status:'completed',usage:{input_tokens:10,output_tokens:10},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(output)}]}]})};
}

test('full migrated report service keeps reads harmless and delivers a late result only for its original execution',async t=>{
 const {db,invoke:liveInvoke}=await require('./helpers/interview-fixed-voice-db.cjs').fixture();
 const invoke=async(action,actor,body)=>(await db.query('select ip_live_openai_report_service($1,$2::jsonb,$3::jsonb) result',[action,JSON.stringify(actor),JSON.stringify(body)])).rows[0].result;
 const insert=async()=>{const run=sourceRun();return (await db.query("insert into ip_live_runs(id,student_id,request_key,state,questions,turns,retain_until) values($1,'ip-a',$2,'completed',$3,$4,now()+interval '1 day') returning *",[run.id,randomUUID(),JSON.stringify(run.questions),JSON.stringify(run.turns)])).rows[0];};
 try{
  await t.test('the actual API fixed selector negotiates new metadata before the fixed actor is assigned',async()=>{
   const old=await liveInvoke('fixed_test_available',{...owner,mixed15:true,fixedVoiceTest:fixed.plan.id},{});
   assert.notEqual(old.testScenario.versionHash,fixed.versionHash,'Existing clients retain their old fixed scenario metadata');
   const seen=[];const secret='s'.repeat(64),handler=require('../api/interview-live').createHandler({requireMockAccess:async()=>{},
    config:{enabled:true,configured:true,transport:'vercel',secret,mixed15:true,focused12:true,fixedVoice:true},
    authenticateWeb:async()=>owner,previewAllowed:()=>true,fixedVoiceAllowed:()=>true,
    invoke:async(action,actor,body)=>{seen.push({action,actor});return liveInvoke(action,actor,body);}});
   const call=async body=>{let status,data;await handler({method:'POST',headers:{host:'localhost',origin:'http://localhost','x-interview-test-app':'1'},body},{setHeader(){},status(value){status=value;return this;},json(value){data=value;}});return {status,data};};
   const ready=await call({action:'ready',clientFormat:'focused12'});
   assert.equal(ready.status,200);assert.equal(ready.data.availableTestScenarios[0].versionHash,fixed.versionHash);
   assert(seen.filter(entry=>entry.action==='fixed_test_available').every(entry=>entry.actor.questionsComplete===true));
   const sdp='v=0 synthetic',start=await call({action:'start',clientFormat:'mixed15',testScenario:fixed.plan.id,requestKey:randomUUID(),sdp});
   assert.equal(start.status,200);
   assert.equal(require('../lib/interview-live-ticket').read(start.data.ticket,sdp,secret).actor.questionsComplete,true);
  });
  await t.test('polling beyond two and ten minutes cannot overwrite the stored execution state',async()=>{
   const run=await insert(),token=randomUUID(),sourceHash=digest(reportInput(run));
   await invoke('claim',owner,{runId:run.id,sourceHash,token,turns:run.turns});
   await db.query("update ip_live_openai_reports set created_at=now()-interval '3 minutes',updated_at=now()-interval '3 minutes' where run_id=$1",[run.id]);
   assert.equal((await invoke('get',owner,{runId:run.id})).processing.state,'running');
   await db.query("update ip_live_openai_reports set created_at=now()-interval '11 minutes',updated_at=now()-interval '11 minutes' where run_id=$1",[run.id]);
   assert.equal((await invoke('get',owner,{runId:run.id})).processing.state,'unknown');
   assert.equal((await db.query('select state from ip_live_openai_reports where run_id=$1',[run.id])).rows[0].state,'running');
   const delivered=await invoke('complete',server,{runId:run.id,sourceHash,token,report:result(run)});
   assert.equal(delivered.processing.state,'completed');assert.equal(delivered.processing.stage,'completed');
   assert.equal((await invoke('complete',server,{runId:run.id,sourceHash,token,report:result(run)})).processing.state,'completed');
   assert.equal((await invoke('unknown',server,{runId:run.id,sourceHash,token})).processing.state,'completed','A late error must not erase a saved result');
  });
  await t.test('unknown never starts a second paid call and accepts a late same-token saved result',async()=>{
   const run=await insert(),token=randomUUID(),sourceHash=digest(reportInput(run));
   await invoke('claim',owner,{runId:run.id,sourceHash,token,turns:run.turns});await invoke('unknown',server,{runId:run.id,sourceHash,token});
   let paid=0;const reports=createReports({invoke,key:'synthetic',model:'gpt-6.1-sol',fetchImpl:async()=>{paid++;throw Error('Unexpected paid retry');}});
   assert.equal((await reports.request(owner,run)).state,'unknown');assert.equal(paid,0);
   await assert.rejects(invoke('complete',server,{runId:run.id,sourceHash,token:randomUUID(),report:result(run)}),/execution_mismatch/);
   await assert.rejects(invoke('checkpoint',owner,{runId:run.id,sourceHash,token,stage:'grading',report:result(run)}),/forbidden/);
   await assert.rejects(invoke('get',{type:'student',id:'ip-b'},{runId:run.id}),/not_found/);
   assert.equal((await invoke('complete',server,{runId:run.id,sourceHash,token,report:result(run)})).processing.state,'completed');
  });
  await t.test('validated partial overview remains visible while jobs run, then completed data is immutable',async()=>{
   const run=await insert(),token=randomUUID(),sourceHash=digest(reportInput(run));
   await invoke('claim',owner,{runId:run.id,sourceHash,token,turns:run.turns});
   await invoke('checkpoint',server,{runId:run.id,sourceHash,token,stage:'grading',report:{...result(run),jobFeedbackPending:true}});
   const partial=(await invoke('get',owner,{runId:run.id})).processing;
   assert.equal(partial.state,'running');assert.equal(partial.report.analysis.summary,analysis.summary);assert(partial.updatedAt);
   await assert.rejects(invoke('progress',server,{runId:run.id,sourceHash,token,stage:'completed'}),/invalid_request/);
   await invoke('complete',server,{runId:run.id,sourceHash,token,report:result(run)});
   await assert.rejects(invoke('complete',server,{runId:run.id,sourceHash,token,report:{...result(run),analysis:{...analysis,summary:'다른 결과'}}}),/unsafe_retry/);
   const definition=(await db.query("select prosecdef,pg_get_functiondef(oid) source from pg_proc where proname='ip_live_openai_report_service_base'")).rows[0];
   assert.equal(definition.prosecdef,false);assert(definition.source.includes('ip_termination_scope'));assert(definition.source.includes('>400000'));
   await db.exec('set role anon');await assert.rejects(invoke('get',owner,{runId:run.id}),/permission denied/);await db.exec('reset role');
  });
  await t.test('explicit retries archive stopped attempts, preserve prior usage, and cap distinct approvals at two',async()=>{
   const run=await insert(),token=randomUUID(),sourceHash=digest(reportInput(run)),firstKey=randomUUID(),secondKey=randomUUID();
   await invoke('claim',owner,{runId:run.id,sourceHash,token,turns:run.turns});
   const usage={...require('../lib/interview-live-usage').backendEvent(run.id,'report:'+randomUUID(),'gpt-6.1-sol',null),usage:{requestBytes:1024,maxOutputTokens:4500}};
   await db.query('select ip_live_usage_service($1,$2::jsonb,$3::jsonb)',['record',JSON.stringify(server),JSON.stringify(usage)]);
   await invoke('unknown',server,{runId:run.id,sourceHash,token});
   assert.equal((await invoke('get',owner,{runId:run.id})).processing.retryAvailable,false);
   const retry=(retryKey,newToken=randomUUID(),hash=sourceHash)=>invoke('retry_claim',owner,{runId:run.id,sourceHash:hash,token:newToken,turns:run.turns,retryKey});
   await assert.rejects(retry(firstKey),/report_retry_unavailable/);
   await db.query("update ip_live_openai_reports set created_at=now()-interval '11 minutes' where run_id=$1",[run.id]);
   assert.equal((await invoke('get',owner,{runId:run.id})).processing.retryAvailable,true);
   await assert.rejects(retry(firstKey,randomUUID(),'f'.repeat(64)),/source_changed/);
   const firstToken=randomUUID();assert.equal((await retry(firstKey,firstToken)).claimed,true);
   assert.equal((await retry(firstKey)).claimed,false);
   await assert.rejects(invoke('complete',server,{runId:run.id,sourceHash,token,report:result(run)}),/execution_mismatch/);
   const archived=(await db.query('select * from ip_live_openai_report_retries where run_id=$1',[run.id])).rows;
   assert.equal(archived.length,1);assert.equal(archived[0].old_execution_token,token);assert.equal(archived[0].old_source_hash,sourceHash);
   assert.equal((await db.query('select count(*)::int n from ip_live_usage_events where run_id=$1',[run.id])).rows[0].n,1,'Prior uncertain charges must not be deleted');
   await invoke('unknown',server,{runId:run.id,sourceHash,token:firstToken,terminalFailure:true});
   const secondToken=randomUUID();assert.equal((await retry(secondKey,secondToken)).claimed,true);
   await invoke('unknown',server,{runId:run.id,sourceHash,token:secondToken,terminalFailure:true});
   const final=(await invoke('get',owner,{runId:run.id})).processing;
   assert.equal(final.retryAvailable,false);assert.equal(final.retryCount,2);
   await assert.rejects(retry(randomUUID()),/report_retry_limit/);
   assert.equal((await retry(firstKey)).claimed,false,'An earlier request key cannot create a third execution');
   assert.equal((await invoke('claim',owner,{runId:run.id,sourceHash,token:randomUUID(),turns:run.turns})).claimed,false);
   assert(!JSON.stringify(final).includes(token));
   await db.exec('set role anon');await assert.rejects(db.query('select * from ip_live_openai_report_retries'),/permission denied/);await db.exec('reset role');
  });
  await t.test('running, completed and partial-feedback executions cannot be explicitly retried',async()=>{
   const run=await insert(),token=randomUUID(),sourceHash=digest(reportInput(run));
   const body={runId:run.id,sourceHash,token,turns:run.turns};
   await invoke('claim',owner,body);
   await db.query("update ip_live_openai_reports set created_at=now()-interval '11 minutes',updated_at=now()-interval '11 minutes' where run_id=$1",[run.id]);
   const attention=(await invoke('get',owner,{runId:run.id})).processing;assert.equal(attention.state,'unknown');assert.equal(attention.retryAvailable,false);
   await assert.rejects(invoke('retry_claim',owner,{...body,token:randomUUID(),retryKey:randomUUID()}),/report_retry_unavailable/);
   await invoke('checkpoint',server,{...body,stage:'grading',report:{...result(run),jobFeedbackPending:true}});
   await invoke('unknown',server,{...body,terminalFailure:true});
   assert.equal((await invoke('get',owner,{runId:run.id})).processing.retryAvailable,false);
   await assert.rejects(invoke('retry_claim',owner,{...body,token:randomUUID(),retryKey:randomUUID()}),/report_retry_unavailable/);
   await invoke('complete',server,{...body,report:result(run)});
   await assert.rejects(invoke('retry_claim',owner,{...body,token:randomUUID(),retryKey:randomUUID()}),/report_retry_unavailable/);
  });
  await t.test('authenticated explicit retry API is idempotent and cannot be forged by other owners or extra fields',async()=>{
   const run=await insert(),token=randomUUID(),sourceHash=digest(reportInput(run));
   await invoke('claim',owner,{runId:run.id,sourceHash,token,turns:run.turns});await invoke('unknown',server,{runId:run.id,sourceHash,token,terminalFailure:true});
   let paid=0;const reports=createReports({invoke,key:'synthetic',model:'gpt-6.1-sol',fetchImpl:async(_url,options)=>{paid++;return response(options);}});
   const handler=student=>require('../api/interview-live').createHandler({requireMockAccess:async()=>{},config:{enabled:false,configured:true,transport:'vercel'},openaiReportsEnabled:true,reports:()=>reports,authenticateWeb:async()=>student,
    invoke:async(_action,actor,body)=>{await liveInvoke('get',actor,body);return {run:(await db.query('select * from ip_live_runs where id=$1',[body.runId])).rows[0]};}});
   const request={action:'analysis_retry',runId:run.id,requestKey:randomUUID()};
   assert.equal((await apiCall(handler({type:'student',id:'ip-b'}),request)).status,404);
   assert.equal((await apiCall(handler(owner),{...request,requestKey:'invalid'})).status,400);
   assert.equal((await apiCall(handler(owner),{...request,model:'forged'})).status,400);assert.equal(paid,0);
   const results=await Promise.all([apiCall(handler(owner),request),apiCall(handler(owner),request)]);
   assert(results.every(r=>r.status===200));assert.equal(paid,1);
   assert.equal((await reports.get(owner,run.id)).state,'completed');assert.equal((await reports.get(owner,run.id)).retryCount,1);
   assert.equal((await apiCall(handler(owner),request)).status,200);assert.equal(paid,1);
   assert.equal((await apiCall(handler(owner),{...request,requestKey:randomUUID()})).status,409);
  });
  await t.test('an explicit approval cannot bypass the existing pre-request budget reservation',async()=>{
   const run=await insert(),token=randomUUID(),sourceHash=digest(reportInput(run));
   await invoke('claim',owner,{runId:run.id,sourceHash,token,turns:run.turns});await invoke('unknown',server,{runId:run.id,sourceHash,token,terminalFailure:true});
   let paid=0,reservations=0;
   const reports=createReports({invoke,key:'synthetic',model:'gpt-6.1-sol',onUsage:async()=>{reservations++;throw Error('interview_budget_limit');},fetchImpl:async()=>{paid++;throw Error('Budget gate was bypassed');}});
   assert.equal((await reports.request(owner,run,{retryKey:randomUUID()})).state,'unknown');assert.equal(paid,0);assert.equal(reservations,1);
   await reports.request(owner,run);assert.equal(paid,0);assert.equal(reservations,1,'Ordinary status/request paths never repeat the failed paid attempt');
  });
 }finally{await db.close();}
});

test('overview is available before bounded job reviews finish, with one input download and unchanged independent ASR passes',async()=>{
 const run=sourceRun({jobs:true}),state=memory(run),usage=[];let release,asr=0,downloads=0,mainCalls=0,judges=0;
 const gate=new Promise(resolve=>{release=resolve;});
 const pcm=Buffer.alloc(288000);for(let i=0;i<pcm.length/2;i++)pcm.writeInt16LE(Math.round(Math.sin(i*.06)*3000),i*2);
 const reports=createReports({invoke:state.invoke,key:'synthetic',model:'gpt-6.1-sol',onUsage:async event=>usage.push(event),
  loadContext:async()=>({questions:fixed.plan.questions.slice(0,3).map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:'job',reference:script.references[q.key].reference}))}),
  loadAudio:async()=>{downloads++;return pcm;},transcribe:async()=>{asr++;await gate;return '합성 전사에서 항목을 확인합니다.';},
  fetchImpl:async(_url,options)=>{const input=JSON.parse(JSON.parse(options.body).input);if(input.criteria)judges++;else mainCalls++;return response(options);}});
 const pending=reports.request(owner,run);
 for(let n=0;n<50&&!state.processing?.report;n++)await turn();
 assert.equal(state.processing.state,'running');assert.equal(state.processing.report.analysis.summary,analysis.summary);assert.equal(state.processing.report.jobFeedbackPending,true);
 assert.equal(asr,4,'Only two job groups, with two independent ASR passes each, may be in flight');
 assert.equal(downloads,1);
 release();const finished=await pending;
 assert.equal(finished.state,'completed');assert.equal(finished.report.jobFeedback.length,3);assert.equal(finished.report.jobFeedbackPending,undefined);
 assert.equal(asr,6);assert.equal(mainCalls,1);assert.equal(judges,3);assert.equal(downloads,1);
 assert.equal(usage.filter(e=>e.usage.requestBytes).length,4,'Parallel execution does not add model requests');
});

test('a failed job context preserves good overall feedback instead of turning the whole report unknown',async()=>{
 const run=sourceRun({jobs:true}),state=memory(run);let calls=0;
 const reports=createReports({invoke:state.invoke,key:'synthetic',model:'gpt-6.1-sol',loadContext:async()=>{throw Error('context_temporarily_unavailable');},loadAudio:async()=>assert.fail(),transcribe:async()=>assert.fail(),fetchImpl:async(_url,options)=>{calls++;return response(options);}});
 const finished=await reports.request(owner,run);assert.equal(finished.state,'completed');assert.equal(finished.report.analysis.summary,analysis.summary);
 assert.equal(finished.report.jobFeedback.length,3);assert(finished.report.jobFeedback.every(g=>g.status==='review_required'));assert.equal(calls,1);
});

test('one uncertain job recording does not erase the other independently verified job groups',async()=>{
 const run=sourceRun({jobs:true}),state=memory(run);let asr=0,judges=0;
 const pcm=Buffer.alloc(288000);for(let i=0;i<pcm.length/2;i++)pcm.writeInt16LE(Math.round(Math.sin(i*.06)*3000),i*2);
 const reports=createReports({invoke:state.invoke,key:'synthetic',model:'gpt-6.1-sol',
  loadContext:async()=>({questions:fixed.plan.questions.slice(0,3).map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:'job',reference:script.references[q.key].reference}))}),
  loadAudio:async()=>pcm,transcribe:async()=>{if(++asr===1)throw Error('uncertain_transcription');return '합성 전사에서 항목을 확인합니다.';},
  fetchImpl:async(_url,options)=>{if(JSON.parse(JSON.parse(options.body).input).criteria)judges++;return response(options);}});
 const finished=await reports.request(owner,run);
 assert.equal(finished.state,'completed');assert.equal(finished.report.analysis.summary,analysis.summary);
 assert.equal(finished.report.jobFeedback.filter(g=>g.status==='review_required').length,1);
 assert.equal(finished.report.jobFeedback.filter(g=>g.status==='practice_feedback').length,2);
 assert.equal(judges,2);assert.equal(asr,6,'Each independent transcription pass runs at most once');
});

test('transient result delivery and usage settlement retry only storage, never model generation',async()=>{
 const run=sourceRun(),state=memory(run,{failComplete:1});let calls=0,pending=0,settlements=0;const keys=new Set();
 const reports=createReports({invoke:state.invoke,key:'synthetic',model:'gpt-6.1-sol',onUsage:async event=>{keys.add(event.eventKey);if(event.usage.requestBytes){pending++;return;}settlements++;throw Error('usage_delivery_unavailable');},fetchImpl:async(_url,options)=>{calls++;return response(options);}});
 const finished=await reports.request(owner,run);
 assert.equal(finished.state,'completed');assert.equal(finished.report.audit.usageNeedsConfirmation,true);assert.equal(state.completes,2);
 assert.equal(calls,1);assert.equal(pending,1);assert.equal(settlements,3);assert.equal(keys.size,1);
 await reports.request(owner,run);assert.equal(calls,1);
});

test('the API job transcriber adapter reaches its existing provider instead of failing the readiness guard',async()=>{
 const module=require('../lib/interview-openai-report.cjs'),budget=require('../lib/interview-monthly-budget.cjs');
 const originalReports=module.createReports,originalUsage=budget.createLiveUsage,originalFetch=global.fetch,originalKey=process.env.OPENAI_API_KEY;
 let requests=0;
 try{
  process.env.OPENAI_API_KEY='synthetic-test-key';module.createReports=options=>options;budget.createLiveUsage=()=>async()=>{};
  global.fetch=async url=>{requests++;assert.equal(url,'https://api.openai.com/v1/audio/transcriptions');return {ok:true,text:async()=>JSON.stringify({text:'합성 어댑터 전사입니다.',usage:{}})};};
  const adapter=require('../api/interview-live').defaults().reports();
  const audio=require('../lib/interview-live-job-feedback.cjs').wav16(Buffer.alloc(96000,1));
  assert.equal(await adapter.transcribe({id:randomUUID()},audio,{pass:0}),'합성 어댑터 전사입니다.');assert.equal(requests,1);
 }finally{module.createReports=originalReports;budget.createLiveUsage=originalUsage;global.fetch=originalFetch;if(originalKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=originalKey;}
});

test('a slower existing mock response is accepted without retry while the practice request deadline stays unchanged',async()=>{
 const {createOpenAIInference}=require('../lib/interview-openai-report.cjs');
 const execute=async(mock,timeoutMs)=>{
  let now=0,calls=0;const timers=[];
  const deadline=milliseconds=>{const controller=new AbortController();timers.push({at:now+milliseconds,controller});return controller.signal;};
  const infer=createOpenAIInference({key:'synthetic',model:'gpt-6.1-sol',...(mock?{runId:randomUUID()}:{onMetrics:async()=>{}}),deadline,
   fetchImpl:async(_url,options)=>{
    calls++;now+=60000;for(const timer of timers)if(timer.at<=now)timer.controller.abort(new DOMException('deadline','AbortError'));
    options.signal.throwIfAborted();
    const body=JSON.parse(options.body);assert.equal(body.model,'gpt-6.1-sol');assert.equal(body.max_output_tokens,4500);assert.equal(body.reasoning,undefined);
    return response(options);
   }});
  const pending=infer({synthetic:'slow-response'},{instructions:'합성 검사',schema:{type:'object'},...(timeoutMs?{timeoutMs}:{})});
  if(mock&&!timeoutMs)assert.equal((await pending).summary,analysis.summary);else await assert.rejects(pending,{name:'AbortError'});
  assert.equal(calls,1,'A deadline decision must never repeat the paid provider request');
 };
 await execute(true);await execute(false);await execute(true,45000);
});

test('unavailable progress metadata does not add repeated writes before paid analysis',async()=>{
 const run=sourceRun(),state=memory(run),stages=[];let calls=0;
 const invoke=async(action,actor,body)=>{if(action==='progress'){stages.push(body.stage);throw Error('stage_temporarily_unavailable');}return state.invoke(action,actor,body);};
 const reports=createReports({invoke,key:'synthetic',model:'gpt-6.1-sol',fetchImpl:async(_url,options)=>{calls++;return response(options);}});
 assert.equal((await reports.request(owner,run)).state,'completed');assert.equal(calls,1);assert.deepEqual(stages,['analyzing','saving']);
});

test('late undispatched job groups are held while already paid independent groups finish and remain visible',async()=>{
 const run=sourceRun({jobs:true}),state=memory(run),counts=[0,0,0];let now=0,release,judges=0;
 const gate=new Promise(resolve=>{release=resolve;}),pcm=Buffer.alloc(288000);
 for(let group=0;group<3;group++)for(let sample=0;sample<48000;sample++)pcm.writeInt16LE(Math.round(Math.sin(sample*.06)*(group+1)*1000),group*96000+sample*2);
 const {wav16}=require('../lib/interview-live-job-feedback.cjs');
 const audios=run.turns.map(t=>wav16(pcm.subarray(t.audioStartBytes,t.audioEndBytes)));
 const reports=createReports({invoke:state.invoke,key:'synthetic',model:'gpt-6.1-sol',now:()=>now,
  loadContext:async()=>({questions:fixed.plan.questions.slice(0,3).map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:'job',reference:script.references[q.key].reference}))}),
  loadAudio:async()=>pcm,transcribe:async(_run,audio)=>{const group=audios.findIndex(a=>a.equals(audio));assert(group>=0);counts[group]++;if(group===1)await gate;return '합성 전사에서 항목을 확인합니다.';},
  fetchImpl:async(_url,options)=>{
   const input=JSON.parse(JSON.parse(options.body).input);
   if(input.criteria){judges++;if(input.question===run.questions[0].prompt){for(let n=0;n<20&&counts[1]<2;n++)await turn();assert.equal(counts[1],2);now=160000;release();}}
   return response(options);
  }});
 const finished=await reports.request(owner,run);
 assert.equal(finished.state,'completed');assert.equal(finished.report.analysis.summary,analysis.summary);
 assert.deepEqual(counts,[2,2,0],'A group that has not started after the dispatch window must not incur ASR calls');
 assert.equal(judges,2);assert(finished.report.jobFeedback.slice(0,2).every(g=>g.status==='practice_feedback'));
 assert.equal(finished.report.jobFeedback[2].status,'review_required');assert(finished.report.jobFeedback[2].notice.includes('일부 직무 분석을 완료하지 못했습니다'));
});

test('the dispatch window is checked between ASR passes and segments without grading a partial transcription',async()=>{
 const run=sourceRun({jobs:true}),state=memory(run);let now=0,asr=0,judges=0;
 run.turns[0].audioEndBytes=2256000; // 47 seconds, split into a 45s and a 2s segment.
 const pcm=Buffer.alloc(2256000);for(let sample=0;sample<pcm.length/2;sample++)pcm.writeInt16LE(Math.round(Math.sin(sample*.06)*3000),sample*2);
 const q=fixed.plan.questions[0];
 const reports=createReports({invoke:state.invoke,key:'synthetic',model:'gpt-6.1-sol',now:()=>now,
  loadContext:async()=>({questions:[{id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:'job',reference:script.references[q.key].reference}]}),
  loadAudio:async()=>pcm,transcribe:async()=>{asr++;now=160000;return '끝난 첫 구간의 합성 전사입니다.';},
  fetchImpl:async(_url,options)=>{if(JSON.parse(JSON.parse(options.body).input).criteria)judges++;return response(options);}});
 const finished=await reports.request(owner,run);
 assert.equal(finished.state,'completed');assert.equal(finished.report.analysis.summary,analysis.summary);
 assert.equal(asr,1);assert.equal(judges,0,'Incomplete independent ASR must never be passed to rubric grading');
 assert.equal(finished.report.jobFeedback[0].status,'review_required');assert(finished.report.jobFeedback[0].notice.includes('일부 직무 분석을 완료하지 못했습니다'));
});
