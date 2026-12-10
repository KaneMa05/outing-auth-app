'use strict';

// Only these finite diagnostic values may leave the report worker. Raw error
// messages, provider responses, credentials and student answers are never saved.
const CODES=Object.freeze([
 'provider_unavailable','provider_timeout','invalid_json','invalid_output',
 'invalid_context_review','invalid_context_evidence','invalid_report','invalid_evidence',
 'interview_budget_limit','interview_budget_unavailable','feedback_window_exceeded',
 'execution_mismatch','source_changed','unsafe_retry','not_found','not_enrolled',
 'report_not_ready','report_storage_failed','feedback_failed'
]);
const allowed=new Set(CODES);
function diagnostic(error,stage='analyzing'){
 const failureStage=stage==='saving'?'saving':'analyzing';
 let failureCode;
 try{
  for(const value of [error?.code,error?.message])if(typeof value==='string'&&allowed.has(value)){failureCode=value;break;}
  if(!failureCode&&error?.name==='SyntaxError')failureCode='invalid_json';
  if(!failureCode&&['AbortError','TimeoutError'].includes(error?.name))failureCode=failureStage==='saving'?'report_storage_failed':'provider_timeout';
 }catch{}
 return {failureCode:failureCode||(failureStage==='saving'?'report_storage_failed':'feedback_failed'),failureStage};
}
module.exports={CODES,diagnostic};
