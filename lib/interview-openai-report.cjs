'use strict';
const {randomUUID}=require('node:crypto');
const {analyzeTask,reportInput}=require('./interview-mock-analysis.cjs');
const {digest}=require('./interview-exam-scoring');
const {diagnostic}=require('./interview-feedback-failure.cjs');
const SERVER={type:'server',id:'openai-mock-report'};
// Repeating an idempotent storage write never repeats the paid inference.
async function persist(work){let error;for(let attempt=0;attempt<3;attempt++){try{return await work();}catch(cause){error=cause;}}throw error;}
function createOpenAIInference({key,model,fetchImpl=fetch,onUsage=async()=>{},runId,onMetrics,serviceTier,deadline=AbortSignal.timeout}) {
 async function infer(input,{instructions,schema,signal,timeoutMs}){
  const eventKey='report:'+randomUUID(),{backendEvent}=require('./interview-live-usage');
  const body={model,store:false,max_output_tokens:4500,...(serviceTier?{service_tier:serviceTier}:{}),instructions,input:JSON.stringify(input),text:{format:{type:'json_schema',name:'interview_practice_report',strict:true,schema}}};
  if(runId){const pending=backendEvent(runId,eventKey,model,null);pending.usage={requestBytes:Buffer.byteLength(JSON.stringify(body)),maxOutputTokens:body.max_output_tokens};await onUsage(pending);}
  if(onMetrics){
   const pending=backendEvent(undefined,eventKey,model,null);
   pending.usage={requestBytes:Buffer.byteLength(JSON.stringify(body),'utf8'),maxOutputTokens:body.max_output_tokens};
   await onMetrics(pending);
  }
  const response=await fetchImpl('https://api.openai.com/v1/responses',{method:'POST',redirect:'error',signal:signal||deadline(timeoutMs??(runId?90000:45000)),
   headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok)throw Error('provider_unavailable');
  const raw=await response.text();if(raw.length>100000)throw Error('invalid_output');const data=JSON.parse(raw);
  if(runId)try{await persist(()=>onUsage(backendEvent(runId,eventKey,model,data.usage,data.id)));}catch{infer.unconfirmedUsage=true;}
  if(onMetrics)await onMetrics(backendEvent(undefined,eventKey,model,data.usage,data.id));
  const parts=(data.output||[]).filter(row=>row.type==='message').flatMap(row=>row.content||[]);
  const output=parts.filter(row=>row.type==='output_text');
  if(data.status!=='completed'||parts.some(row=>row.type==='refusal')||output.length!==1)throw Error('invalid_output');
  return JSON.parse(output[0].text);
 }
 return infer;
}
function createReports({invoke,key,model,fetchImpl=fetch,onUsage=async()=>{},schedule,loadContext,loadAudio,transcribe,transcriberModel,now=Date.now,useQuoteCatalog=false}){
 return {
  async get(actor,runId){return (await invoke('get',actor,{runId})).processing;},
  async request(actor,run,{retryKey}={}){
   if(retryKey!==undefined&&!require('./interview-ai-validation').UUID.test(retryKey))throw Error('invalid_request');
   const input=reportInput(run),sourceHash=digest(input),token=randomUUID();
   const claim=await invoke(retryKey===undefined?'claim':'retry_claim',actor,{runId:run.id,sourceHash,token,turns:run.turns,...(retryKey===undefined?{}:{retryKey})});
   if(!claim.claimed)return claim.processing;
   const work=async()=>{
    let partial,workFinished=false,lastStage,failureStage='analyzing';
    const jobDispatchDeadline=now()+150000,canStartJob=()=>now()<jobDispatchDeadline;
    const progress=async stage=>{if(stage===lastStage)return;lastStage=stage;try{await invoke('progress',SERVER,{runId:run.id,sourceHash,token,stage});}catch{}};
    try{
     const infer=createOpenAIInference({key,model,fetchImpl,onUsage,runId:run.id,serviceTier:'default'});
     await progress('analyzing');
     const needsJobs=(run.session_format==='focused12'||run.test_scenario_id==='fixed-voice-v1')&&loadContext&&loadAudio&&transcribe;
     // Overall feedback and independent audio-based job review need not block
     // one another. Each adapter still reserves and settles its own paid call.
     const overall=analyzeTask({kind:'report',run,testApp:actor.testApp===true},{infer,models:{analyzer:model},
      quoteCatalog:useQuoteCatalog&&actor.testApp===true&&require('./interview-live-format.cjs').questionsComplete(run)}).then(async report=>{
      if(run.test_scenario_id==='fixed-voice-v1')report.testScenario={id:run.test_scenario_id,versionHash:run.test_scenario_version,purpose:'voice_pipeline_only',adaptiveFollowups:false};
      partial={...report,...(needsJobs?{jobFeedbackPending:true}:{})};
      try{await persist(()=>invoke('checkpoint',SERVER,{runId:run.id,sourceHash,token,report:partial,stage:needsJobs?'grading':'saving'}));}catch{}
      return report;
     });
     const jobs=needsJobs?require('./interview-live-job-feedback.cjs').jobFeedback(run,{loadContext,loadAudio,infer,onProgress:progress,canStart:canStartJob,
      transcribe:(audio,options)=>{if(!canStartJob())throw Error('feedback_window_exceeded');return transcribe(run,audio,options);},models:{analyzer:model,transcriber:transcriberModel}}):Promise.resolve(undefined);
     const [overview,review]=await Promise.allSettled([overall,jobs]);
     workFinished=true;
     if(overview.status!=='fulfilled')throw overview.reason;
     const report=overview.value;
     // Job progress can update the shared UI stage concurrently. Keep the
     // failure's own phase separate from that display state.
     failureStage='saving';
     if(needsJobs){
      report.jobFeedback=review.status==='fulfilled'?review.value:(run.questions||[]).filter(q=>q.category==='job').slice(0,3).map(q=>({questionId:q.id,question:q.prompt,turnIds:run.turns.flatMap((turn,index)=>turn.parentQuestionId===q.id?[String(index+1)]:[]),assessment:[],status:'review_required',notice:'직무 피드백을 준비하지 못했습니다. 녹음과 답변 기록을 확인해주세요.'}));
     }
     if(infer.unconfirmedUsage)report.audit.usageNeedsConfirmation=true;
     await progress('saving');
     return (await persist(()=>invoke('complete',SERVER,{runId:run.id,sourceHash,token,report}))).processing;
    }catch(error){
     // A lost paid response must never cause an automatic second inference.
     const failure=diagnostic(error,failureStage);
     try{return (await persist(()=>invoke('unknown',SERVER,{runId:run.id,sourceHash,token,terminalFailure:workFinished,...failure}))).processing;}
     catch{try{return (await invoke('get',actor,{runId:run.id})).processing;}catch{return {state:'unknown',stage:'attention',report:partial||null};}}
    }
   };
   if(schedule){schedule(work());return claim.processing;}
   return work();
  }
 };
}
module.exports={createReports,createOpenAIInference};
