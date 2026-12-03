'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {CODES,diagnostic}=require('../lib/interview-feedback-failure.cjs');
const {createReports}=require('../lib/interview-openai-report.cjs');
const {reportInput}=require('../lib/interview-mock-analysis.cjs'),{digest}=require('../lib/interview-exam-scoring');
const owner={type:'student',id:'ip-a',testApp:true},server={type:'server',id:'failure-diagnostic-test'};
const analysis={summary:'답변에서 본인의 행동을 설명했습니다.',strengths:[],improvements:[],nextPractice:[]};
function run(){return {id:randomUUID(),state:'completed',session_format:'focused12',recording_state:'ready',questions:[],turns:[
 {kind:'initial',parentQuestionId:'synthetic-question',question:'협업 경험을 말씀해 주시겠습니까?',answer:'확인했습니다그 다음 동료와 역할을 나누었습니다.',complete:true}
]};}
function response(output){return {ok:true,text:async()=>JSON.stringify({id:'response-synthetic',status:'completed',usage:{input_tokens:10,output_tokens:10},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(output)}]}]})};}
function grouped(input,{invalid=false}={}){return {...analysis,groupReviews:input.questionGroups.map(group=>({groupId:group.id,evidence:[{turnId:group.turnIds[0],quote:invalid?'확인했습니다. 그 다음':input.turns.find(t=>t.id===group.turnIds[0]).answer}],remainingDetail:''}))};}
function memory(){let processing=null,token,completes=0;const calls=[];return {calls,get processing(){return processing;},get completes(){return completes;},async invoke(action,_actor,body){
 calls.push({action,body:structuredClone(body)});
 if(action==='claim'){if(processing)return {claimed:false,processing};token=body.token;processing={state:'running',report:null};return {claimed:true,processing};}
 if(action==='get')return {processing};assert.equal(body.token,token);
 if(action==='checkpoint')processing={...processing,report:structuredClone(body.report)};
 if(action==='complete'){completes++;throw Error('private database connection detail must not be stored');}
 if(action==='unknown')processing={...processing,state:'unknown',failureCode:body.failureCode,failureStage:body.failureStage};
 return {processing};
}};}

test('diagnostics expose only finite codes and a fixed phase, never arbitrary error content',()=>{
 for(const code of CODES)assert.deepEqual(diagnostic(Error(code),'saving'),{failureCode:code,failureStage:'saving'});
 const secret='private-answer-token-provider-response';
 for(const error of [Error(secret),{message:secret,code:secret,name:secret},secret,null,{get code(){throw Error(secret);}}]){
  assert.deepEqual(diagnostic(error,'forged-stage-'+secret),{failureCode:'feedback_failed',failureStage:'analyzing'});
  assert(!JSON.stringify(diagnostic(error)).includes(secret));
 }
 assert.equal(diagnostic(new SyntaxError('raw JSON with '+secret)).failureCode,'invalid_json');
 assert.equal(diagnostic({name:'TimeoutError',message:secret}).failureCode,'provider_timeout');
 assert.equal(diagnostic({name:'AbortError'},'saving').failureCode,'report_storage_failed');
});

test('a rejected exact quote records its analysis failure without another paid inference',async()=>{
 const state=memory(),source=run();let paid=0;
 const reports=createReports({invoke:state.invoke,key:'synthetic-key-not-to-store',model:'synthetic-model',fetchImpl:async(_url,options)=>{paid++;return response(grouped(JSON.parse(JSON.parse(options.body).input),{invalid:true}));}});
 const result=await reports.request(owner,source);
 assert.equal(result.state,'unknown');assert.equal(result.failureCode,'invalid_context_evidence');assert.equal(result.failureStage,'analyzing');
 const failed=state.calls.find(c=>c.action==='unknown').body;assert.equal(failed.terminalFailure,true);
 assert.deepEqual(Object.keys(failed).sort(),['failureCode','failureStage','runId','sourceHash','terminalFailure','token']);
 assert(!JSON.stringify(failed).includes(source.turns[0].answer));assert(!JSON.stringify(failed).includes('synthetic-key-not-to-store'));
 await reports.get(owner,source.id);await reports.request(owner,source);assert.equal(paid,1);assert.equal(state.completes,0);
});

test('a failed final storage delivery records saving, keeps its checkpoint and retries storage only',async()=>{
 const state=memory(),source=run();let paid=0;
 const reports=createReports({invoke:state.invoke,key:'synthetic',model:'synthetic',fetchImpl:async(_url,options)=>{paid++;return response(grouped(JSON.parse(JSON.parse(options.body).input)));}});
 const result=await reports.request(owner,source);
 assert.equal(result.state,'unknown');assert.equal(result.failureCode,'report_storage_failed');assert.equal(result.failureStage,'saving');
 assert.equal(result.report.analysis.summary,analysis.summary);assert.equal(state.completes,3);assert.equal(paid,1);
 await reports.request(owner,source);assert.equal(paid,1);assert.equal(state.completes,3);
});

test('provider JSON failure is classified without preserving the malformed response',async()=>{
 const state=memory(),source=run();let paid=0;
 const reports=createReports({invoke:state.invoke,key:'synthetic',model:'synthetic',fetchImpl:async()=>{paid++;return {ok:true,text:async()=>'private malformed response'};}});
 const result=await reports.request(owner,source);assert.equal(result.failureCode,'invalid_json');assert.equal(result.failureStage,'analyzing');
 assert(!JSON.stringify(state.calls.find(c=>c.action==='unknown').body).includes('private malformed response'));assert.equal(paid,1);
});

test('full migrated DB diagnostics preserve ownership, execution, retry, partial and completed-result guards',async t=>{
 const {db}=await require('./helpers/interview-fixed-voice-db.cjs').fixture();t.after(()=>db.close());
 const invoke=async(action,actor,body={})=>(await db.query('select ip_live_openai_report_service($1,$2::jsonb,$3::jsonb) result',[action,JSON.stringify(actor),JSON.stringify(body)])).rows[0].result;
 const insert=async()=>{const source=run();return (await db.query("insert into ip_live_runs(id,student_id,request_key,state,questions,turns,retain_until,session_format) values($1,'ip-a',$2,'completed',$3,$4,now()+interval '1 day','focused12') returning *",
  [source.id,randomUUID(),JSON.stringify(source.questions),JSON.stringify(source.turns)])).rows[0];};
 const claim=async source=>{const body={runId:source.id,sourceHash:digest(reportInput(source)),token:randomUUID(),turns:source.turns};assert.equal((await invoke('claim',owner,body)).claimed,true);return body;};
 const stored=async id=>(await db.query('select failure_code,failure_stage,state,report,execution_token,source_hash from ip_live_openai_reports where run_id=$1',[id])).rows[0];
 const report=source=>({status:'practice_feedback',grade:null,score:null,analysis,audit:{sourceHash:digest(reportInput(source))}});
 const source=await insert(),body=await claim(source),failure={...body,terminalFailure:true,failureCode:'invalid_context_evidence',failureStage:'analyzing'};
 const stopped=await invoke('unknown',server,failure);assert.equal(stopped.processing.failureCode,'invalid_context_evidence');assert.equal(stopped.processing.failureStage,'analyzing');assert.equal(stopped.processing.retryAvailable,true);
 assert.equal((await invoke('get',owner,{runId:source.id})).processing.failureCode,'invalid_context_evidence');
 await assert.rejects(invoke('get',{...owner,id:'ip-b'},{runId:source.id}),/not_found|forbidden/);
 await assert.rejects(invoke('unknown',owner,failure),/forbidden/);
 for(const changed of [{token:randomUUID()},{sourceHash:'f'.repeat(64)}])await assert.rejects(invoke('unknown',server,{...failure,...changed}),/execution_mismatch/);
 const before=await stored(source.id);
 await assert.rejects(invoke('unknown',server,{...failure,failureCode:'private raw provider response'}),/invalid_request/);
 await assert.rejects(invoke('unknown',server,{...failure,failureStage:'private stage'}),/invalid_request/);
 assert.deepEqual(await stored(source.id),before);
 await invoke('unknown',server,{...failure,failureCode:'provider_unavailable'});assert.equal((await stored(source.id)).failure_code,'invalid_context_evidence','The first same-execution cause is immutable');
 const retry={...body,token:randomUUID(),retryKey:randomUUID()};const retried=await invoke('retry_claim',owner,retry);assert.equal(retried.claimed,true);assert.equal(retried.processing.failureCode,undefined);
 assert.equal((await stored(source.id)).failure_code,null);assert.equal((await stored(source.id)).failure_stage,null);
 await assert.rejects(invoke('unknown',server,failure),/execution_mismatch/);
 await invoke('complete',server,{...retry,report:report(source)});const completed=await stored(source.id);
 await invoke('unknown',server,{...retry,terminalFailure:true,failureCode:'provider_unavailable',failureStage:'analyzing'});
 assert.deepEqual(await stored(source.id),completed);assert.equal((await invoke('get',owner,{runId:source.id})).processing.failureCode,undefined);
 const partialSource=await insert(),partialBody=await claim(partialSource),partial={...report(partialSource),jobFeedbackPending:true};
 await invoke('checkpoint',server,{...partialBody,report:partial,stage:'grading'});
 const held=await invoke('unknown',server,{...partialBody,terminalFailure:true,failureCode:'invalid_output',failureStage:'saving'});
 assert.deepEqual(held.processing.report,partial);assert.equal(held.processing.retryAvailable,false);
 await invoke('complete',server,{...partialBody,report:report(partialSource)});const late=await stored(partialSource.id);
 assert.equal(late.state,'completed');assert.equal((await invoke('get',owner,{runId:partialSource.id})).processing.failureCode,undefined);
 for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(invoke('get',owner,{runId:source.id}),/permission denied/);await assert.rejects(db.query('select failure_code from ip_live_openai_reports'),/permission denied/);await db.exec('reset role');}
 assert.equal((await db.query("select prosecdef from pg_proc where proname='ip_live_openai_report_service'")).rows[0].prosecdef,false);
 const schemaCodes=(await db.query("select pg_get_constraintdef(oid) value from pg_constraint where conrelid='ip_live_openai_reports'::regclass and conname like '%failure_code%'")).rows.map(r=>r.value).join('');
 for(const code of CODES)assert(schemaCodes.includes(code),'JS/DB diagnostic allowlists must agree: '+code);
});
