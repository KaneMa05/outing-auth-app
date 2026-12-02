'use strict';
// USD public Standard rates verified 2026-11-30. Unknown models remain unpriced.
const VERSION='2026-11-30';
const BACKEND_RATES={'gpt-6.1-sol':{input:2,output:10,cachedInput:0.1},'gpt-6-astra':{input:10,output:50,cachedInput:1}};
function voiceEvent(runId,model,value,confirmed=false){
 const seconds=typeof value==='object'&&value!==null?value.seconds:value;
 const valid=Number.isFinite(seconds)&&seconds>=0;
 const active=value?.active_seconds,paused=value?.paused_seconds;
 const split=valid&&[active,paused].every(n=>Number.isFinite(n)&&n>=0)&&Math.abs(active+paused-seconds)<0.01;
 const usd=valid&&model==='gpt-live-1'?(split?(active*0.05+paused*0.02)/60:seconds/60*0.05):null;
 return {runId,eventKey:'voice',kind:'voice',model,status:valid?(confirmed?'reported':'estimated'):'pending',
  usage:valid?{seconds,...(split?{activeSeconds:active,pausedSeconds:paused}:{})}:{},
  rates:{version:VERSION,perMinute:model==='gpt-live-1'?0.05:null,standbyPerMinute:model==='gpt-live-1'?0.02:null},usd};
}
function backendEvent(runId,eventKey,model,usage,responseId){
 const rates=BACKEND_RATES[model],input=usage?.input_tokens,output=usage?.output_tokens,details=usage?.input_tokens_details;
 const cached=details?.cached_tokens??0,written=details?.cache_write_tokens??0;
 const longWrite=details?.cache_write_tokens_details?.ttl_12h_tokens??0;
 const shortWrite=details?.cache_write_tokens_details?.ttl_30m_tokens??(written-longWrite);
 const valid=[input,output,cached,written,longWrite,shortWrite].every(n=>Number.isInteger(n)&&n>=0)&&cached+written<=input&&shortWrite+longWrite===written;
 const usd=valid&&rates?((input-cached-written)*rates.input+cached*rates.cachedInput+shortWrite*rates.input*1.25+longWrite*rates.input*2.5+output*rates.output)/1e6:null;
 return {runId,eventKey,kind:'backend',model,status:valid?(rates?'reported':'unpriced'):'unconfirmed',
  usage:{...(responseId?{responseId}:{}),...(valid?{inputTokens:input,outputTokens:output,cachedInputTokens:cached,cacheWriteTokens:written,cacheWrite30mTokens:shortWrite,cacheWrite12hTokens:longWrite}:{})},
  rates:{version:VERSION,...rates,...(rates?{cacheWrite30m:rates.input*1.25,cacheWrite12h:rates.input*2.5}:{})},usd};
}
module.exports={voiceEvent,backendEvent};

// Read-only repricing: preserve the original ledger and its confirmation flags.
function calculatedUsage(report){
 if(!Array.isArray(report?.events))return report;
 const events=report.events.map(event=>{
  if(event.usd!=null)return {...event,calculatedUsd:event.usd};
  if(event.kind!=='backend'||event.status!=='unpriced')return {...event,calculatedUsd:null};
  const u=event.usage||{},priced=backendEvent('',event.eventKey,event.model,{input_tokens:u.inputTokens,output_tokens:u.outputTokens,input_tokens_details:{cached_tokens:u.cachedInputTokens,cache_write_tokens:u.cacheWriteTokens,cache_write_tokens_details:{ttl_30m_tokens:u.cacheWrite30mTokens,ttl_12h_tokens:u.cacheWrite12hTokens}}},u.responseId);
  return {...event,calculatedUsd:priced.usd,calculationRates:priced.rates};
 });
 const measurable=events.length>0&&events.every(e=>e.calculatedUsd!=null);
 return {...report,events,calculatedTotalUsd:measurable?events.reduce((sum,e)=>sum+Number(e.calculatedUsd),0):null,
  calculationOnly:events.some(e=>e.usd==null&&e.calculatedUsd!=null)};
}
module.exports.calculatedUsage=calculatedUsage;
