'use strict';
// Standard pricing only. Unknown models fail closed until their reservation is reviewed.
const {reservation:practiceReservation}=require('./interview-practice-budget.cjs');
const VOICE_RESERVE_USD=1.2; // 600s interview + 120s close/recovery margin, doubled.
function reservation(event){
 if(event.kind==='backend'&&event.usage?.purpose==='question_narration'){
  const {requestBytes,maxOutputTokens,maxInputAudioTokens=2048}=event.usage,prices=require('./interview-question-reader.cjs').PRICES;
  const rates=Object.hasOwn(prices,event.model)?prices[event.model]:null;
  if(!rates||!Number.isInteger(requestBytes)||requestBytes<1||requestBytes>20000||maxOutputTokens!==2048||maxInputAudioTokens!==2048)throw Error('interview_budget_unavailable');
  return Math.ceil(((requestBytes+4096)*rates.inputText+maxInputAudioTokens*rates.inputAudio+maxOutputTokens*Math.max(rates.outputAudio,rates.outputText))*2)/1e6;
 }
 if(event.kind==='voice'&&event.model==='gpt-live-1'){if(![undefined,600,720,900,1200].includes(event.usage?.maxSeconds))throw Error('interview_budget_unavailable');return event.usage?.maxSeconds===1200?2.2:event.usage?.maxSeconds===900?1.7:event.usage?.maxSeconds===720?1.4:VOICE_RESERVE_USD;}
 if(event.kind==='transcription'){
  if(event.usage?.purpose==='playback_verification'){
   const seconds=event.usage.submittedSeconds;
   if(!Number.isFinite(seconds)||seconds<=0||seconds>60)throw Error('interview_budget_unavailable');
   // Reserve at least one second for a short acknowledgment; do not pad audio
   // or change the duration recorded and settled by the actual verifier.
   return practiceReservation({...event,usage:{...event.usage,submittedSeconds:Math.max(1,seconds)}});
  }
  return practiceReservation(event);
 }
 const {requestBytes,maxOutputTokens}=event.usage||{};
 const rates={'gpt-6.1-sol':[5,10],'gpt-6-astra':[25,50]}[event.model];
 if(event.kind!=='backend'||!rates||!Number.isInteger(requestBytes)||requestBytes<1||requestBytes>200000||![1800,4500].includes(maxOutputTokens))throw Error('interview_budget_unavailable');
 return Math.ceil(((requestBytes+4096)*rates[0]+maxOutputTokens*rates[1])*2)/1e6;
}
function rpc(action,body){return require('../api/curriculum')._private.requestSupabase('POST','rpc/ip_interview_budget_service',{p_action:action,p_actor:{type:'server',id:'interview-budget'},p_body:body});}
async function check(invoke,action,body){
 let result;try{result=await invoke(action,body);}catch{throw Error('interview_budget_unavailable');}
 if(result?.ok!==true)throw Error('interview_budget_unavailable');
 if(action==='reserve'&&result.allowed!==true)throw Error('interview_budget_limit');
 return result;
}
function practice(action,body,invoke=rpc){
 // The old pilot daily/$30 caps are superseded by the single DB-owned monthly cap.
 return check(invoke,action,{scope:'practice',id:body.id,token:body.token,event:body.event,
  ...(action==='reserve'?{reserveUsd:reservation(body.event)}:{})}).catch(e=>{throw Error(e.message==='interview_budget_limit'?'practice_budget_limit':'practice_budget_unavailable');});
}
function createLiveUsage({invoke=rpc,record=body=>require('../api/curriculum')._private.requestSupabase('POST','rpc/ip_live_usage_service',{p_action:'record',p_actor:{type:'server',id:'live-worker'},p_body:body})}={}){
 return async event=>{
  const pending=event.kind==='voice'?event.status==='pending':event.status==='unconfirmed'&&(Number.isInteger(event.usage?.requestBytes)||event.kind==='transcription'&&Number.isFinite(event.usage?.submittedSeconds));
  await check(invoke,pending?'reserve':'settle',{scope:'live',event,...(pending?{reserveUsd:reservation(event)}:{})});
  // This existing ledger remains the admin report source; only the shared ledger enforces the cap.
  await record(event);
 };
}
module.exports={VOICE_RESERVE_USD,reservation,practice,createLiveUsage,status:()=>check(rpc,'status',{})};
