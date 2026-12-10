'use strict';
// Shared test-app budget: legacy job feedback plus record-first job/personality calls.
// Existing env names are retained so configured caps continue to apply.
// Reserved amounts are conservative estimates, not OpenAI invoice guarantees.
const DEFAULTS=Object.freeze({dailyUsd:3,totalUsd:30,studentDailyUsd:0.5});
const ENV={dailyUsd:'INTERVIEW_JOB_PRACTICE_DAILY_USD',totalUsd:'INTERVIEW_JOB_PRACTICE_TOTAL_USD',studentDailyUsd:'INTERVIEW_JOB_PRACTICE_STUDENT_DAILY_USD'};
function limits(env=process.env){
 const result={};
 for(const [key,name] of Object.entries(ENV)){
  const raw=env[name],n=raw===undefined?DEFAULTS[key]:typeof raw==='string'&&/^\d+(\.\d{1,6})?$/.test(raw)?Number(raw):NaN;
  if(!Number.isFinite(n)||n<0||n>200)throw Error('practice_budget_unavailable');
  result[key]=n;
 }
 return result;
}
function reservation(event){
 let usd;
 if(event.kind==='transcription'&&event.model==='gpt-transcribe'){
  const seconds=event.usage?.submittedSeconds;
  if(!Number.isFinite(seconds)||seconds<1||seconds>90)throw Error('practice_budget_unavailable');
  // Round up duration and reserve double the configured transcription rate.
  usd=(Math.ceil(seconds)+1)/60*0.0045*2;
 }else if(event.kind==='backend'&&event.model==='gpt-6.1-sol'){
  const {requestBytes,maxOutputTokens}=event.usage||{};
  if(!Number.isInteger(requestBytes)||requestBytes<1||requestBytes>200000||maxOutputTokens!==4500)throw Error('practice_budget_unavailable');
  // UTF-8 bytes + framing allowance conservatively bound text tokens; no cached discount.
  usd=((requestBytes+4096)*2+maxOutputTokens*10)/1e6*2;
 }else throw Error('practice_budget_unavailable');
 return Math.ceil(usd*1e6)/1e6;
}
function createTracker({invoke,id,token,env}){
 let stopped=false;const reserved=new Set();
 return async event=>{
  const pending=!reserved.has(event.eventKey);
  if(pending&&event.status!=='unconfirmed')throw Error('practice_budget_unavailable');
  if(pending&&stopped)throw Error('practice_budget_limit');
  try{
   const result=await invoke(pending?'reserve':'settle',{id,token,testApp:true,event,
    ...(pending?{reserveUsd:reservation(event),limits:limits(env)}:{})});
   if(result?.ok!==true)throw Error('practice_budget_unavailable');
   if(pending&&result.allowed!==true){stopped=true;throw Error('practice_budget_limit');}
   if(pending)reserved.add(event.eventKey);
  }catch(error){
   if(pending)stopped=true;
   if(error.message==='practice_budget_limit')throw error;
   throw Error('practice_budget_unavailable');
  }
 };
}
function heldReport(reason,events){
 const notice=reason==='practice_budget_limit'?'이번 달 AI 이용 한도에 도달해 새 피드백 생성을 잠시 멈췄습니다. 기존 피드백은 계속 볼 수 있습니다.':'이용 한도를 확인하지 못해 새 피드백 생성을 잠시 멈췄습니다. 기존 피드백은 계속 볼 수 있습니다.';
 return {status:'review_required',grade:null,score:null,analysis:null,assessment:[],assessmentOverall:'uncertain',assessmentBasis:'budget_hold',assessmentNotice:notice,transcripts:[],reasons:[reason],audit:{version:'practice-budget-1',usageEvents:events}};
}
module.exports={DEFAULTS,limits,reservation,createTracker,heldReport};
