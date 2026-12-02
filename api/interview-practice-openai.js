'use strict';
const {randomUUID,timingSafeEqual}=require('node:crypto');
const {postOnly,sameOrigin,bodyOf}=require('../lib/interview-ai-http');
const {inspectWav}=require('../lib/interview-exam-audio');
const {digest}=require('../lib/interview-exam-scoring');
const {validate}=require('./interview-practice-cli');
const {analyzeTask}=require('../lib/interview-mock-analysis.cjs');
const SERVER={type:'server',id:'openai-practice'};
function defaults(){
 const settings=require('../lib/interview-openai-config.cjs'),models=settings.models(),env=process.env;
 const enabled=settings.feature('INTERVIEW_JOB_EXAM_ENABLED')&&settings.feature('INTERVIEW_PERSONALITY_ENABLED')&&!!env.OPENAI_API_KEY&&!!models.transcriber&&!!models.report&&!!env.SUPABASE_URL&&!!env.SUPABASE_SERVICE_ROLE_KEY&&env.CRON_SECRET?.length>=32;
 return {enabled,jobFeedbackInLive:true,authenticate:require('../lib/interview-web-auth').authenticatePortal,requireAccess:require('../lib/interview-mock-access').requireMockAccess,
  invoke:(action,actor,body={})=>require('./curriculum')._private.requestSupabase('POST','rpc/'+(['get','create'].includes(action)&&actor.testApp===true?'ip_practice_record_service':'ip_openai_practice_service'),{p_action:action,p_actor:actor,p_body:body}),
  record:(action,actor,body)=>require('./curriculum')._private.requestSupabase('POST','rpc/ip_practice_record_service',{p_action:action,p_actor:actor,p_body:body}),
  progress:body=>require('./curriculum')._private.requestSupabase('POST','rpc/ip_practice_progress_service',{p_action:'update',p_actor:SERVER,p_body:body}),
  storage:()=>require('../lib/interview-job-exam-storage.cjs').createJobExamStorage({url:env.SUPABASE_URL,key:env.SUPABASE_SERVICE_ROLE_KEY,prefix:'openai-practice/'}),
  schedule:require('@vercel/functions').waitUntil,secret:env.CRON_SECRET||'',
  recordUsage:body=>require('./curriculum')._private.requestSupabase('POST','rpc/ip_practice_usage_service',{p_action:'record',p_actor:SERVER,p_body:body}),
  monthlyBudget:true,budget:require('../lib/interview-monthly-budget.cjs').practice,
  provider:({onUsage,budgeted=false}={})=>{
   const asr=require('../lib/interview-exam-provider').createProvider({onTranscriptionUsage:onUsage,config:{enabled:true,ready:true,key:env.OPENAI_API_KEY,models:{transcriber:models.transcriber},transcriptionContext:'한국어 해양경찰 면접 연습 녹음입니다. 들리는 발화를 원문 그대로 전사합니다. 부정 표현, 숫자, 단위, 전문용어, 말의 정정과 반복을 보존하며 들리지 않는 내용은 추측하거나 보충하지 않습니다.'}});
   return {models:{transcriber:models.transcriber,analyzer:models.report},transcribe:(audio,{pass})=>asr.transcribe(audio,pass),
    infer:require('../lib/interview-openai-report.cjs').createOpenAIInference({key:env.OPENAI_API_KEY,model:models.report,onMetrics:onUsage,...(budgeted?{serviceTier:'default'}:{})})};
  }};
}
async function cleanup(deps=defaults()){
 const {runs}=await deps.invoke('sweep',SERVER,{});let removed=0;
 for(const run of runs){await deps.storage().remove(run.id);await deps.invoke('purge',SERVER,{id:run.id});removed++;}
 return {ok:true,removed};
}
async function processClaim(d,{id,token,question,audio,testApp=false,recording,audioHash}){
 const jobBudget=d.monthlyBudget===true||testApp&&(question.category==='job'||!!recording),trackUsage=jobBudget||testApp&&['job','personality'].includes(question.category),events={},pending=new Set();
 const complete=report=>recording?d.record('feedback_complete',SERVER,{id,token,testApp:true,report}):d.invoke('complete',SERVER,{id,token,report});
 const budget=require('../lib/interview-practice-budget.cjs');
 const recordJob=jobBudget?budget.createTracker({invoke:d.budget,id,token,env:d.budgetEnv}):null;
 const onProgress=trackUsage?async progress=>{const result=await d.progress({id,token,testApp:true,progress});if(result?.ok!==true)throw Error('progress_unavailable');}:undefined;
 const onUsage=trackUsage?async event=>{await (jobBudget?recordJob(event):d.recordUsage({id,token,testApp:true,event}));events[event.eventKey]=event;}:undefined;
 const tracked=fn=>(...args)=>{const p=Promise.resolve().then(()=>fn(...args));pending.add(p);p.then(()=>pending.delete(p),()=>pending.delete(p));return p;};
 try{
  if(recording){audio=await d.storage().read(id);if(digest(audio)!==audioHash)throw Error('recording_unavailable');}
  const provider=d.provider({onUsage,budgeted:jobBudget}),prepared=require('../lib/interview-practice-audio.cjs').preparePracticeAudio(audio);
  const report=await analyzeTask({kind:'practice',question,audio,testApp},{...provider,infer:tracked(provider.infer),transcribe:tracked((_,options)=>recording&&options.pass===0?recording.text:provider.transcribe(prepared.audio,options)),parallelTranscription:true,practiceReference:true,practiceRubricV05:testApp,onProgress});
  report.audit.audioPreparation={gain:prepared.gain,quality:prepared.quality};
  if(trackUsage)report.audit.usageEvents=events;
  await complete(report);
 }catch(error){
  // Drain sibling calls so their reservations/usage settle before changing the lease state.
  await Promise.allSettled([...pending]);
  if(jobBudget&&['practice_budget_limit','practice_budget_unavailable'].includes(error.message)){
   try{await complete(budget.heldReport(error.message,events));return;}catch{}
  }
  // Provider/response uncertainty never creates a second paid execution.
  try{await d.invoke('unknown',SERVER,{id,token});}catch{}
 }
}
async function getResult(d,actor,id){
 const result=await d.invoke('get',actor,{id});
 // An absent/expired/foreign result is an API 404, not a database failure.
 if(result?.ok===false&&result.error==='not_found')throw Error('not_found');
 return result;
}
async function processRecording(d,{id,token,audio}){
 const budget=require('../lib/interview-practice-budget.cjs');
 const onUsage=budget.createTracker({invoke:d.budget,id,token,env:d.budgetEnv});
 const finish=(text,notice,model)=>d.record('record_complete',SERVER,{id,token,testApp:true,recording:{text,notice,model}});
 try{
  const provider=d.provider({onUsage,budgeted:true}),quality=inspectWav(audio);
  if(quality.reasons.length){await finish('','음성을 명확하게 확인하지 못했습니다. 녹음을 듣고 다시 연습해주세요.',provider.models.transcriber);return;}
  const progress=await d.progress({id,token,testApp:true,progress:{stage:'transcribing'}});
  if(progress?.ok!==true)throw Error('progress_unavailable');
  const prepared=require('../lib/interview-practice-audio.cjs').preparePracticeAudio(audio);
  const text=await provider.transcribe(prepared.audio,{pass:0});
  if(typeof text!=='string'||!text.trim()||text.length>12000){await finish('','녹음 기록을 만들지 못했습니다. 녹음을 확인해주세요.',provider.models.transcriber);return;}
  await finish(text,'자동으로 변환한 글은 실제 발화와 다를 수 있습니다.',provider.models.transcriber);
 }catch(error){
  if(['practice_budget_limit','practice_budget_unavailable'].includes(error.message)){
   try{await finish('',error.message==='practice_budget_limit'?'이번 달 AI 이용 한도에 도달해 녹음 기록 생성을 잠시 멈췄습니다. 녹음 재생과 기존 기록은 이용할 수 있습니다.':'이용 한도를 확인하지 못해 녹음 기록 생성을 잠시 멈췄습니다.','unavailable');return;}catch{}
  }
  try{await d.invoke('unknown',SERVER,{id,token});}catch{}
 }
}
function createHandler(deps){return async(req,res)=>{
 try{
  postOnly(req,res);sameOrigin(req);const b=await bodyOf(req,4100000),d=deps||defaults();
  if(b.action==='cleanup'){
   const expected='Bearer '+d.secret,actual=req.headers.authorization||'';
   if(!d.secret||d.secret.length<32||Buffer.byteLength(actual)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(actual),Buffer.from(expected)))throw Error('unauthorized');
   if(Object.keys(b).some(k=>k!=='action'))throw Error('invalid_request');
   return res.status(200).json(await cleanup(d));
  }
  validate({...b,action:b.action==='record'?'submit':b.action==='feedback'?'get':b.action});if(['submit','record'].includes(b.action)&&!['job','personality'].includes(b.mode))throw Error('invalid_request');
  const account=await d.authenticate(req);if(!account)throw Error('unauthorized');if(account.id!==b.accountId)throw Error('forbidden');
  await d.requireAccess(account.id);const actor={type:'student',id:account.id,...require('../lib/interview-test-app.cjs').testAppFields(req)};
  if(d.jobFeedbackInLive===true&&b.action==='submit'&&b.mode==='job')throw Error('job_feedback_moved');
  if(['record','feedback'].includes(b.action)&&actor.testApp!==true)throw Error('forbidden');
  // Saved reports remain readable even if generation is temporarily disabled.
  if(b.action==='get')return res.status(200).json(require('../lib/interview-practice-hold-reasons.cjs').decorateSaved(await getResult(d,actor,b.id),actor.testApp===true));
  if(!d.enabled){if(b.action==='status')return res.status(200).json({ok:true,ready:false,provider:'openai',liveCaptions:false,reason:'practice_not_configured'});throw Error('practice_not_configured');}
  if(b.action==='status')return res.status(200).json(await d.invoke('status',actor,{}));
  if(b.action==='feedback'){
   const token=randomUUID(),claim=await d.record('feedback_claim',actor,{id:b.id,token});
   if(claim.claimed)d.schedule(processClaim(d,{id:b.id,token,question:claim.question,recording:claim.recording,audioHash:claim.audioHash,testApp:true}));
   return res.status(200).json(require('../lib/interview-practice-hold-reasons.cjs').decorateSaved(await d.invoke('get',actor,{id:b.id}),true));
  }
  const audio=Buffer.from(b.audioBase64,'base64');if(audio.toString('base64')!==b.audioBase64)throw Error('invalid_audio');inspectWav(audio);
  const audioHash=digest(audio),createBody={id:b.id,mode:b.mode,questionId:b.questionId,questionPrompt:b.questionPrompt,audioHash},created=b.action==='record'?await d.record('record_create',actor,createBody):await d.invoke('create',actor,createBody);
  if(created.audioNeeded){
   await d.storage().put(b.id,audio);
   const token=randomUUID(),claim=await d.invoke('claim',SERVER,{id:b.id,audioHash,token});
   if(claim.claimed)d.schedule(b.action==='record'?processRecording(d,{id:b.id,token,audio}):processClaim(d,{id:b.id,token,question:claim.question,audio,testApp:actor.testApp===true}));
  }
  return res.status(200).json(require('../lib/interview-practice-hold-reasons.cjs').decorateSaved(await getResult(d,actor,b.id),actor.testApp===true));
 }catch(error){
  const statuses={job_feedback_moved:409,unauthorized:401,forbidden:403,method_not_allowed:405,request_too_large:413,invalid_request:400,invalid_audio:400,not_found:404,practice_not_configured:409,question_unavailable:409,idempotency_conflict:409,record_not_ready:409,queue_full:429,daily_limit:429,recording_unavailable:503};
  const code=Object.keys(statuses).find(k=>error.message===k||error.code===k||error.message?.includes('"message":"'+k+'"'))||'practice_unavailable';
  return res.status(statuses[code]||503).json({ok:false,error:code});
 }
};}
module.exports=createHandler();module.exports.createHandler=createHandler;module.exports.cleanup=cleanup;
