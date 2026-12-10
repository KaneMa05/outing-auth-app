'use strict';
const {bodyOf,sameOrigin,postOnly,sendError}=require('../lib/interview-ai-http');
const {UUID,fail}=require('../lib/interview-ai-validation');
const {sign}=require('../lib/interview-live-policy');
const fixedVoice=require('../lib/interview-fixed-voice.cjs');
const {CURRENT_NO_ANSWER_SECONDS}=require('../lib/interview-live-format.cjs');
function configuration(env=process.env){
 const openai=require('../lib/interview-openai-config.cjs'),models=openai.models(env);
 const mixed15=env.INTERVIEW_LIVE_MIXED_ENABLED==='true',focused12=env.INTERVIEW_LIVE_FOCUSED_ENABLED==='true';
 const fixedVoice=env.INTERVIEW_FIXED_VOICE_TEST_ENABLED==='true'&&env.INTERVIEW_LIVE_TRANSPORT==='vercel'&&Number(env.INTERVIEW_LIVE_RUNTIME_SECONDS)>=1350;
 const url=env.INTERVIEW_LIVE_WORKER_URL||'',secret=env.INTERVIEW_LIVE_WORKER_SECRET||'';
 if(env.INTERVIEW_LIVE_TRANSPORT==='vercel'){
  const configured=Boolean(env.OPENAI_API_KEY&&models.live&&models.followup&&env.SUPABASE_URL&&env.SUPABASE_SERVICE_ROLE_KEY&&secret.length>=32&&env.CRON_SECRET?.length>=32&&Number(env.INTERVIEW_LIVE_RUNTIME_SECONDS)>=(mixed15?1350:focused12?1080:720));
  return {transport:'vercel',secret,configured,mixed15,focused12,fixedVoice,approvedPlaybackConfigured:!!models.transcriber,enabled:openai.feature('INTERVIEW_LIVE_ENABLED',env)&&configured};
 }
 let valid=false;try{const u=new URL(url);valid=u.protocol==='https:'||(u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname));}catch{}
 return {url,secret,mixed15,focused12,configured:valid&&secret.length>=32,enabled:openai.feature('INTERVIEW_LIVE_ENABLED',env)&&valid&&secret.length>=32};
}
function defaults(){const auth=require('./teacher-auth-utils');return {
 narrationReady:actor=>{const reader=require('../lib/interview-question-reader.cjs');return reader.enabledFor({...actor,approvedPlayback:true})?reader.available({key:process.env.OPENAI_API_KEY,model:reader.modelFor() }):Promise.resolve(true);},
 budgetStatus:require('../lib/interview-monthly-budget.cjs').status,config:configuration(),cliEnabled:require('../lib/interview-mock-cli-queue.cjs').enabled('report'),queue:()=>require('../lib/interview-mock-cli-queue.cjs').createQueue(),authenticateWeb:require('../lib/interview-web-auth').authenticatePortal,
 openaiReportsEnabled:!!process.env.OPENAI_API_KEY&&require('../lib/interview-openai-config.cjs').feature('INTERVIEW_MOCK_REPORT_ENABLED')&&!!require('../lib/interview-openai-config.cjs').models().report,
 reports:()=>require('../lib/interview-openai-report.cjs').createReports({key:process.env.OPENAI_API_KEY,model:require('../lib/interview-openai-config.cjs').models().report,useQuoteCatalog:true,
  schedule:require('@vercel/functions').waitUntil,
  loadContext:run=>require('./curriculum')._private.requestSupabase('POST','rpc/ip_live_feedback_context',{p_run:run.id}),
  loadAudio:run=>require('../lib/interview-live-cloud-storage').createCloudStorage({url:process.env.SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY}).get(run.id,'input.wav'),
  transcriberModel:require('../lib/interview-openai-config.cjs').models().transcriber,
  transcribe:(run,audio,{pass})=>{
   const models=require('../lib/interview-openai-config.cjs').models();
   const usage=require('../lib/interview-monthly-budget.cjs').createLiveUsage();
   const provider=require('../lib/interview-exam-provider').createProvider({config:{enabled:true,ready:true,key:process.env.OPENAI_API_KEY,models:{transcriber:models.transcriber}},onTranscriptionUsage:event=>usage({...event,runId:run.id})});
   return provider.transcribe(audio,pass);
  },
  onUsage:require('../lib/interview-monthly-budget.cjs').createLiveUsage(),
  invoke:(action,actor,body)=>require('./curriculum')._private.requestSupabase('POST','rpc/ip_live_openai_report_service',{p_action:action,p_actor:actor,p_body:body})}),
 authenticateDevice:require('./criminal-law-ox')._private.authenticateStudent,
 previewAllowed:require('../lib/interview-preview-access').isPreviewStudent,
 fixedVoiceAllowed:require('../lib/interview-fixed-voice-testers.cjs').isFixedVoiceTester,
 requirePublicAccess:id=>require('../lib/interview-mock-access').requireMockAccess(id,{practiceOnly:true}),
 authenticateAdmin:async req=>{const s=auth.readSessionToken(auth.readCookie(req,auth.COOKIE_NAME),auth.getConfig().secret);
  if(!s)fail('unauthorized');if(s.role!=='admin'||!auth.hasPermission(s,'interview.read'))fail('forbidden');return {id:s.username};},fetchImpl:fetch,
 invoke:(action,actor,body)=>require('./curriculum')._private.requestSupabase('POST','rpc/ip_live_service',{p_action:action,p_actor:actor,p_body:body}),
 usage:(actor,runId)=>require('./curriculum')._private.requestSupabase('POST','rpc/ip_live_usage_service',{p_action:'get',p_actor:actor,p_body:{runId}}),
 studentNames:require('../lib/interview-live-student-names.cjs').loadStudentNames,
 storage:()=>require('../lib/interview-live-cloud-storage').createCloudStorage({url:process.env.SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY})};}
function validate(b){
 const fields={analysis_request:['runId'],analysis_get:['runId'],analysis_retry:['runId','requestKey'],quota:[],ready:['clientFormat','testScenario'],start:['requestKey','sdp','interviewer','clientFormat','testScenario','playbackProtocol','aiDataConsent'],begin:['runId'],heartbeat:['runId'],answer_done:['runId'],finish:['runId'],playback_started:['runId','utteranceId'],playback_finished:['runId','utteranceId'],playback_failed:['runId','utteranceId'],list:['page'],get:['runId'],admin_list:['page'],admin_get:['runId']};
 if(!fields[b.action])fail('unsupported_action');
 if(Object.keys(b).some(k=>!['action','studentId','deviceToken',...fields[b.action]].includes(k)))fail('invalid_request');
 if(fields[b.action].includes('runId')&&!UUID.test(b.runId||''))fail('invalid_request');
 if(b.action==='analysis_retry'&&!UUID.test(b.requestKey||''))fail('invalid_request');
 if('clientFormat' in b&&!['mixed15','focused12'].includes(b.clientFormat))fail('invalid_request');
 if('playbackProtocol' in b&&b.playbackProtocol!=='approved-pcm-v1')fail('invalid_request');
 if(b.action.startsWith('playback_')&&!UUID.test(b.utteranceId||''))fail('invalid_request');
 if('testScenario' in b&&(b.testScenario!==fixedVoice.plan.id||b.clientFormat!=='mixed15'))fail('invalid_request');
 if('page' in b&&(!Number.isInteger(b.page)||b.page<0||b.page>10000))fail('invalid_request');
 if(b.action==='start'&&(!UUID.test(b.requestKey||'')||typeof b.sdp!=='string'||b.sdp.length>60000||!b.sdp.startsWith('v=0')))fail('invalid_request');
 if('interviewer' in b&&(typeof b.interviewer!=='string'||!Object.hasOwn(require('../lib/interview-live-policy').TEST_INTERVIEWERS,b.interviewer)))fail('invalid_request');
}
function createHandler(deps){return async(req,res)=>{try{
 postOnly(req,res);sameOrigin(req);const b=await bodyOf(req,66000);validate(b);const d=deps||defaults();let actor;
 if(b.action.startsWith('admin_'))actor={type:'admin',id:(await d.authenticateAdmin(req)).id};
 else{const client=require('../lib/interview-test-app.cjs').testAppFields(req);let student=await d.authenticateWeb(req);if(!student){if(!client.publicLive&&!d.previewAllowed(b.studentId))fail('forbidden');student=await d.authenticateDevice({studentId:b.studentId,deviceToken:b.deviceToken});if(!student)fail('unauthorized');if(!client.publicLive&&!d.previewAllowed(student.id))fail('forbidden');}await (client.publicLive?(d.requirePublicAccess||(id=>require('../lib/interview-mock-access').requireMockAccess(id,{practiceOnly:true}))):(d.requireMockAccess||require('../lib/interview-mock-access').requireMockAccess))(student.id);actor={type:'student',id:student.id,...client};}
 const canUseFixed=actor.publicLive!==true&&fixedVoice.availableFor(actor,d.config,d.fixedVoiceAllowed||d.previewAllowed||(()=>false));
 let fixedStatus;
 const fixedAvailability=async()=>{
  if(!canUseFixed)return null;
  fixedStatus??=d.invoke('fixed_test_available',{...actor,mixed15:true,fixedVoiceTest:fixedVoice.plan.id,questionsComplete:true,noAnswerSeconds:CURRENT_NO_ANSWER_SECONDS,jobFollowupLimit:1},{});
  const status=await fixedStatus;
  return status?.available===true&&status.testScenario?.versionHash===fixedVoice.versionHash&&status.testScenario?.noAnswerSeconds===CURRENT_NO_ANSWER_SECONDS?fixedVoice.metadata():null;
 };
 if(b.testScenario){
  if(!canUseFixed)fail('forbidden');
  if(!await fixedAvailability())fail('fixed_test_unavailable');
  actor={...actor,mixed15:true,fixedVoiceTest:fixedVoice.plan.id,interviewer:'interviewer-woman'};
 }
 if(actor.testApp===true&&d.config.mixed15&&b.clientFormat==='mixed15')actor={...actor,mixed15:true};
 if(b.clientFormat==='focused12'){if(!d.config.focused12){if(b.action==='ready')return res.status(200).json({ok:true,ready:false,reason:'live_not_configured'});fail('automation_disabled');}actor={...actor,...(actor.testApp===true?{mixed15:true}:{}),focused12:true};}
 if(actor.focused12===true||actor.fixedVoiceTest)actor={...actor,questionsComplete:true,noAnswerSeconds:CURRENT_NO_ANSWER_SECONDS,...(actor.testApp===true?{jobFollowupLimit:1}:{})};
 if(actor.publicLive===true&&b.action==='start'){if(b.aiDataConsent!==true)fail('ai_consent_required');if(b.playbackProtocol!=='approved-pcm-v1')fail('approved_playback_media_unavailable');actor={...actor,aiDataConsent:true};}
 if(b.playbackProtocol){
  if(actor.testApp!==true||!actor.questionsComplete||d.config.transport!=='vercel')fail('forbidden');
  if(d.config.approvedPlaybackConfigured===false)fail('automation_disabled');
  require('../lib/interview-approved-playback-sdp.cjs').requireMutedRtcOffer(b.sdp);
  actor={...actor,approvedPlayback:true};
 }
 // Playback acknowledgments belong to the authenticated owner control socket,
 // never to a stateless HTTP request that cannot own an active player.
 if(b.action.startsWith('playback_'))fail('session_expired');
 if(['analysis_request','analysis_get','analysis_retry'].includes(b.action)){
  if(!d.cliEnabled&&!d.openaiReportsEnabled)fail('automation_disabled');const data=await d.invoke('get',actor,{runId:b.runId});
  const empty=require('../lib/interview-live-empty-feedback.cjs').emptyFeedback(actor,data.run);
  if(empty)return res.status(200).json({ok:true,processing:empty});
  if(d.openaiReportsEnabled){const reports=d.reports();return res.status(200).json({ok:true,processing:b.action==='analysis_get'?await reports.get(actor,b.runId):await reports.request(actor,data.run,b.action==='analysis_retry'?{retryKey:b.requestKey}:undefined)});}
  if(b.action==='analysis_retry')fail('automation_disabled');
  if(b.action==='analysis_request')await d.queue().enqueue('report',b.runId,actor);
  return res.status(200).json({ok:true,processing:await d.queue().get('report',b.runId,actor)});
 }
 async function withAnalysis(data){
  data=await require('../lib/interview-live-student-names.cjs').withStudentNames(data,b.action,d.studentNames);
  if(b.action==='get')delete data.usage;
  if(b.action==='admin_get'&&d.usage){try{data.usage=require('../lib/interview-live-usage').calculatedUsage(await d.usage(actor,b.runId));}catch{data.usage={fullyConfirmed:false,status:'unavailable'};}}
  if(b.action==='get'&&(d.cliEnabled||d.openaiReportsEnabled)&&['completed','interrupted'].includes(data.run?.state)){
  data.analysisEnabled=true;data.processing=require('../lib/interview-live-empty-feedback.cjs').emptyFeedback(actor,data.run)||(d.openaiReportsEnabled?await d.reports().get(actor,b.runId):await d.queue().get('report',b.runId,actor));
 }return data;}
 if(b.action==='quota')return res.status(200).json(await d.invoke('quota',actor,{}));
 const config=d.config;if(!config.enabled){if(b.action==='ready')return res.status(200).json({ok:true,ready:false,reason:'live_not_configured'});if(!config.configured||b.action==='start')fail('automation_disabled');}
 if(b.action==='start'&&b.interviewer){if(actor.testApp!==true)fail('forbidden');if(!b.testScenario)actor={...actor,interviewer:b.interviewer};}
 const payload={...b};delete payload.studentId;delete payload.deviceToken;delete payload.clientFormat;delete payload.testScenario;delete payload.aiDataConsent;
 async function readiness(){
  const data=await d.invoke('ready',actor,{});
  // Once the owner/enrollment ready check succeeds, these independent reads
  // can overlap. They neither reserve a run nor consume an interview attempt.
  if(data.ready&&b.action==='start'&&actor.testApp===true&&actor.approvedPlayback===true&&d.config.transport==='vercel'){
   const [narration,budget,history]=await Promise.allSettled([
    Promise.resolve().then(()=>d.narrationReady?d.narrationReady(actor):true),
    Promise.resolve().then(()=>d.budgetStatus?d.budgetStatus():null),
    Promise.resolve().then(()=>d.invoke('list',actor,{page:0}))
   ]);
   // Preserve the original failure precedence and fail closed before issuing
   // a start ticket, even if another read finishes successfully first.
   if(narration.status==='rejected')throw narration.reason;
   if(!narration.value)return {...data,ready:false,reason:'automation_disabled'};
   if(budget.status==='rejected')return {...data,ready:false,reason:'interview_budget_unavailable'};
   if(budget.value&&(budget.value.blocked||budget.value.remainingUsd<(actor.focused12?1.7:actor.mixed15?2.2:require('../lib/interview-monthly-budget.cjs').VOICE_RESERVE_USD)))return {...data,ready:false,reason:'interview_budget_limit'};
   if(history.status==='rejected')throw history.reason;
   const quota=Number.isInteger(data.totalLimit)?{...data,unlimited:false}:{...data,unlimited:true,dailyLimit:null,remainingToday:null};
   return (history.value.runs||[]).some(r=>['starting','active','closing','unknown'].includes(r.state))?{...quota,ready:false,reason:'admission_busy'}:quota;
  }
  if(data.ready&&b.action==='start'&&actor.approvedPlayback===true&&d.config.transport==='vercel'&&d.narrationReady&&!await d.narrationReady(actor))return {...data,ready:false,reason:'automation_disabled'};
  if(data.ready&&d.budgetStatus){try{const budget=await d.budgetStatus();if(budget.blocked||budget.remainingUsd<(actor.focused12?1.7:actor.mixed15?2.2:require('../lib/interview-monthly-budget.cjs').VOICE_RESERVE_USD))return {...data,ready:false,reason:'interview_budget_limit'};}catch{return {...data,ready:false,reason:'interview_budget_unavailable'};}}
  if(actor.testApp!==true||!data.ready)return data;
  const history=await d.invoke('list',actor,{page:0}),runs=history.runs||[];
  const quota=Number.isInteger(data.totalLimit)?{...data,unlimited:false}:{...data,unlimited:true,dailyLimit:null,remainingToday:null};
  if(runs.some(r=>['starting','active','closing','unknown'].includes(r.state)))return {...quota,ready:false,reason:'admission_busy'};
  return quota;
 }
 if(b.action==='ready'&&actor.testApp===true){
  const data=await readiness();let option;try{option=await fixedAvailability();}catch{}
  const narrationAvailable=!d.narrationReady||await d.narrationReady(actor);
  return res.status(200).json({...data,...(option?{availableTestScenarios:[option]}:{}),...(data.ready&&actor.questionsComplete&&d.config.transport==='vercel'&&d.config.approvedPlaybackConfigured!==false&&narrationAvailable?{availablePlaybackProtocols:['approved-pcm-v1']}:{} )});
 }
 if(config.transport==='vercel'){
  if(b.action==='start'){
   const ready=await readiness();if(!ready.ready)fail(['automation_disabled','interview_budget_limit','interview_budget_unavailable','attempt_limit','daily_limit','admission_busy','questions_unavailable','fixed_test_unavailable','fixed_test_source_changed','track_not_supported'].includes(ready.reason)?ready.reason:'not_enrolled');
   return res.status(200).json({ok:true,transport:'websocket',url:'/api/interview-live-socket',ticket:require('../lib/interview-live-ticket').issue(actor,b.requestKey,b.sdp,config.secret),...(actor.approvedPlayback?{playbackProtocol:'approved-pcm-v1'}:{})});
  }
  if(['begin','answer_done','heartbeat'].includes(b.action))fail('session_expired');
  if(b.action==='finish'){
   // A disconnected control socket is finalized by its owner or the cleanup job.
   await d.invoke('get',actor,{runId:b.runId});return res.status(200).json({ok:true,pending:true});
  }
  const data=await d.invoke(b.action,actor,payload);
  if(data.run?.recording_state==='ready')data.recordings=await d.storage().signed(b.runId,Math.floor((Date.parse(data.run.retain_until)-Date.now())/1000));
  return res.status(200).json(await withAnalysis(data));
 }
 const raw=JSON.stringify({actor,body:payload}),signed=sign(raw,config.secret);
 const r=await d.fetchImpl(config.url.replace(/\/$/,'')+'/command',{method:'POST',redirect:'error',signal:AbortSignal.timeout(55000),headers:{'Content-Type':'application/json','X-Live-Time':signed.timestamp,'X-Live-Signature':signed.signature},body:raw});
 const data=await r.json();if(!r.ok||!data.ok)throw Error(data.error||'automation_unavailable');
 res.status(200).json(await withAnalysis(data));
 }catch(e){
  const retryCode=['report_retry_unavailable','report_retry_limit'].find(code=>e.message===code||e.message?.includes(`"message":"${code}"`));
  if(retryCode)return res.status(409).json({ok:false,error:retryCode});
  sendError(res,e);
 }};}
module.exports=createHandler();module.exports.createHandler=createHandler;module.exports.validate=validate;module.exports.configuration=configuration;
module.exports.defaults=defaults;
