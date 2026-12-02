'use strict';
const {randomUUID}=require('node:crypto');
const {analyzeTask,reportInput}=require('./interview-mock-analysis.cjs');
const {digest}=require('./interview-exam-scoring');
const SERVER={type:'server',id:'openai-mock-report'};
function createOpenAIInference({key,model,fetchImpl=fetch,onUsage=async()=>{},runId,onMetrics,serviceTier}) {
 async function infer(input,{instructions,schema,signal}){
  const eventKey='report:'+randomUUID(),{backendEvent}=require('./interview-live-usage');
  const body={model,store:false,max_output_tokens:4500,...(serviceTier?{service_tier:serviceTier}:{}),instructions,input:JSON.stringify(input),text:{format:{type:'json_schema',name:'interview_practice_report',strict:true,schema}}};
  if(runId){const pending=backendEvent(runId,eventKey,model,null);pending.usage={requestBytes:Buffer.byteLength(JSON.stringify(body)),maxOutputTokens:body.max_output_tokens};await onUsage(pending);}
  if(onMetrics){
   const pending=backendEvent(undefined,eventKey,model,null);
   pending.usage={requestBytes:Buffer.byteLength(JSON.stringify(body),'utf8'),maxOutputTokens:body.max_output_tokens};
   await onMetrics(pending);
  }
  const response=await fetchImpl('https://api.openai.com/v1/responses',{method:'POST',redirect:'error',signal:signal||AbortSignal.timeout(45000),
   headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok)throw Error('provider_unavailable');
  const raw=await response.text();if(raw.length>100000)throw Error('invalid_output');const data=JSON.parse(raw);
  if(runId)await onUsage(backendEvent(runId,eventKey,model,data.usage,data.id));
  if(onMetrics)await onMetrics(backendEvent(undefined,eventKey,model,data.usage,data.id));
  const parts=(data.output||[]).filter(row=>row.type==='message').flatMap(row=>row.content||[]);
  const output=parts.filter(row=>row.type==='output_text');
  if(data.status!=='completed'||parts.some(row=>row.type==='refusal')||output.length!==1)throw Error('invalid_output');
  return JSON.parse(output[0].text);
 }
 return infer;
}
function createReports({invoke,key,model,fetchImpl=fetch,onUsage=async()=>{},schedule,loadContext,loadAudio,transcribe,transcriberModel}){
 return {
  async get(actor,runId){return (await invoke('get',actor,{runId})).processing;},
  async request(actor,run){
   const input=reportInput(run),sourceHash=digest(input),token=randomUUID();
   const claim=await invoke('claim',actor,{runId:run.id,sourceHash,token,turns:run.turns});
   if(!claim.claimed)return claim.processing;
   const work=async()=>{
    try{
     const infer=createOpenAIInference({key,model,fetchImpl,onUsage,runId:run.id,serviceTier:'default'});
     const report=await analyzeTask({kind:'report',run,testApp:actor.testApp===true},{infer,models:{analyzer:model}});
     if((run.session_format==='focused12'||run.test_scenario_id==='fixed-voice-v1')&&loadContext&&loadAudio&&transcribe){
      report.jobFeedback=await require('./interview-live-job-feedback.cjs').jobFeedback(run,{loadContext,loadAudio,infer,
       transcribe:(audio,options)=>transcribe(run,audio,options),models:{analyzer:model,transcriber:transcriberModel}});
     }
     if(run.test_scenario_id==='fixed-voice-v1')report.testScenario={id:run.test_scenario_id,versionHash:run.test_scenario_version,purpose:'voice_pipeline_only',adaptiveFollowups:false};
     return (await invoke('complete',SERVER,{runId:run.id,sourceHash,token,report})).processing;
    }catch{
     // A lost paid response must never cause an automatic second inference.
     return (await invoke('unknown',SERVER,{runId:run.id,sourceHash,token})).processing;
    }
   };
   if(schedule){schedule(work());return claim.processing;}
   return work();
  }
 };
}
module.exports={createReports,createOpenAIInference};
