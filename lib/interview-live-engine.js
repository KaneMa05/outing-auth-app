'use strict';
const {randomUUID,createHash}=require('node:crypto');
const {ApprovedPlaybackBuffer,wireEvents,normalizeText,PROTOCOL,MAX_WAIT_MS}=require('./interview-approved-playback.cjs');
const {requireMutedRtcOffer,requireMutedRtcAnswer}=require('./interview-approved-playback-sdp.cjs');
const path=require('node:path');
const formats=require('./interview-live-format.cjs');
const fixedVoice=require('./interview-fixed-voice.cjs');
const {FollowupPreparation}=require('./interview-live-preparation.cjs');
const {voiceWindow}=require('./interview-live-audio.cjs');
const {AnswerWindow}=require('./interview-live-answer-window.cjs');
const {MicrophoneGate}=require('./interview-microphone-gate.cjs');
const {deliveredQuestion,spokenMain}=require('./interview-live-question-delivery.cjs');
const {readingInstruction}=require('./interview-live-reading.cjs');
const {transitionText}=require('./interview-live-transition.cjs');
const {LIMITS,decision,heardQuestion}=require('./interview-live-policy');
const {createRecorder,removeSpool,recoverSpool}=require('./interview-live-storage');
const SERVER={type:'server',id:'live-worker'};
const repeatRequest=text=>text.trim().length<=90&&/^(?:(?:죄송하지만|죄송합니다|잘\s*못\s*들었습니다)[,.\s]*)?(?:질문을?\s*)?(?:다시|한\s*번\s*더).*(?:말씀|질문|들려|반복|설명).*(?:주시|주세요|주실|습니까|나요|부탁)/u.test(text.trim());
class LiveEngine {
 constructor({invoke,provider,narrator=null,storage,spool,recorder=createRecorder,cleanup=removeSpool,now=Date.now,recordUsage=async()=>{},optimizeFollowups=true,onTiming=()=>{}}){
  Object.assign(this,{invoke,provider,narrator,storage,spool,recorder,cleanup,now,recordUsage});this.sessions=new Map();this.sweeping=false;
  this.preparation=new FollowupPreparation({enabled:optimizeFollowups,now,onTiming,generate:async(live,plan,work)=>{
   // Early generation still authorizes and reserves the paid request. Never
   // abort an uncertain paid call: let its usage settle, then discard its text.
   if(work.early)await this.invoke('get',live.actor,{runId:live.run.id});
   if(live.ending||live.completed||live.forcedTransition||work.invalidated||work.version!==live.version)throw Error('stale_followup');
   work.generationStartedAt=this.now();live.calls++;return this.provider.followup(plan.context,{runId:live.run.id});
  }});
 }
 startupState(live,phase){
  if(live.actor.testApp===true)this.preparation.report({type:'interview.startup',phase,elapsedMs:Math.max(0,this.now()-(live.startRequestedAt??this.now()))});
 }
 async command(actor,b,transport={}){
  const playbackReceivedAt=Number.isFinite(transport.receivedAt)&&transport.receivedAt<=this.now()&&transport.receivedAt>=this.now()-60000?transport.receivedAt:this.now();
  this.notePlaybackEvent(actor,b,playbackReceivedAt);
  const receivedAt=b.action==='begin'?this.now():null;
  if(b.action==='start')return this.start(actor,b);
  if(['ready','list','admin_list'].includes(b.action))return this.invoke(b.action,actor,{page:b.page||0});
  let result;
  try{result=await this.invoke(b.action==='admin_get'?'admin_get':b.action==='heartbeat'?'heartbeat':'get',actor,{runId:b.runId});}
  catch(error){
   if(error.message==='not_enrolled'||error.message?.includes('"message":"not_enrolled"')){
    const ended=this.sessions.get(b.runId);if(ended)await this.finish(ended,'interrupted');
   }
   throw error;
  }
  const live=this.sessions.get(b.runId);
  if(b.action==='begin'){
   if(!live||live.ending)throw Error('session_expired');
   if(!live.started){
    this.startupState(live,'begin_authorized');
    if(formats.mixed(live.run)){
     const timing=await this.invoke('begin_clock',SERVER,{runId:live.run.id});
     if(!Number.isFinite(Date.parse(timing.startedAt))||!Number.isFinite(Date.parse(timing.deadline)))throw Error('invalid_output');
     // Measure the minimum on this process's clock, after the DB clock has begun.
     // A clock offset between DB and worker must not shorten the interview.
     live.startedAt=this.now();live.run.deadline=new Date(live.startedAt+formats.format(live.run).seconds*1000).toISOString();
    }else live.startedAt=this.now();
    if(live.run.quotaVersion===1)live.quota=await this.invoke('consume_attempt',SERVER,{runId:live.run.id});
    live.started=true;
    // A prepared first question may already have its input-open confirmation.
    // Publish PCM only after the clock and attempt consumption both succeed.
    if(live.playback?.phase==='armed')this.queuePlayback(live,live.playback);
    if(!live.preparedFirstQuestion)this.ask(live,(live.actor.testApp===true||live.run.session_format==='focused12'?'면접을 시작하겠습니다.\n':'AI 모의면접을 시작합니다. 한 번에 한 질문씩 진행합니다. 첫 질문: ')+live.current.question);
    this.startupState(live,'first_question_requested');
   }
   return {ok:true,startedAt:new Date(live.startedAt).toISOString(),deadline:live.run.deadline,...(live.quota||{}),...(live.actor.testApp===true?{recordingClock:{inputBytes:live.recorder.sizes.input,sampleRate:24000,bytesPerSample:2,processingMilliseconds:Math.max(0,this.now()-receivedAt)}}:{})};
  }
  if(['playback_started','playback_finished','playback_failed'].includes(b.action)){
   if(!live||live.ending||live.actor.approvedPlayback!==true)throw Error('session_expired');
   return this.playbackAcknowledgment(live,b,playbackReceivedAt);
  }
  if(b.action==='heartbeat'&&live)live.heartbeat=this.now();
  if(b.action==='answer_done'){
   if(!live||live.ending)throw Error('session_expired');
   if(!live.answer.trim())return {ok:true,waiting:true};
   this.schedule(live,null,true);return {ok:true};
  }
  if(b.action==='finish'){
   if(live)await this.finish(live,live.completed?'completed':'interrupted');
   return {ok:true};
  }
  if(live?.lastError)result.notice=live.lastError;
  if(live&&!live.completed){result.progress=formats.progress(live);result.format=formats.format(live.run,live.actor);}
  if(result.run.recording_state==='ready')result.recordings=await this.storage.signed(b.runId,Math.floor((Date.parse(result.run.retain_until)-this.now())/1000));
  return result;
 }
 async start(actor,b){
  const startRequestedAt=this.now();
  if(actor.approvedPlayback===true){
   if(actor.testApp!==true||b.playbackProtocol!==PROTOCOL)throw Error('invalid_request');
   requireMutedRtcOffer(b.sdp);
  }else if(b.playbackProtocol!==undefined)throw Error('invalid_request');
  if(this.sessions.size>=5)throw Error('queue_full');
  const {run}=await this.invoke('reserve',actor,{requestKey:b.requestKey});
  const live={run,actor,startRequestedAt,turns:[],index:0,followups:0,answer:'',spoken:'',version:0,seen:new Set(),
   heartbeat:this.now(),lastInput:0,ending:false,started:false,processing:false,closed:false,calls:0,lastAttemptVersion:-1,lastAttemptAt:0,
   current:{question:run.questions[0].prompt,kind:'initial',parentQuestionId:run.questions[0].id},inputStart:0};
  this.sessions.set(run.id,live);
  try{
   if(actor.approvedPlayback===true&&(!formats.questionsComplete(run)||!formats.controlled(run)))throw Object.assign(Error('invalid_request'),{beforePaidRequest:true});
   if(actor.approvedPlayback===true&&(this.provider.speechVerificationReady===false||typeof this.provider.verifySpeech!=='function'))throw Object.assign(Error('speech_verification_unavailable'),{beforePaidRequest:true});
   try{fixedVoice.checked(run,actor);}catch(error){error.beforePaidRequest=true;throw error;}
   if(fixedVoice.fixed(run)){live.fixedCursor=0;live.current=fixedVoice.current(fixedVoice.step(0,0,run));}
   live.recorder=this.recorder(this.spool,run.id);
   if(actor.approvedPlayback===true&&this.narrator&&(!this.narrator.enabledFor||this.narrator.enabledFor(actor))){
    const texts=fixedVoice.fixed(run)?fixedVoice.plan.questions.map(q=>q.spokenPrompt):run.questions.map(q=>spokenMain(q)||q.prompt);
    live.narration=this.narrator.createSession({runId:run.id,voice:actor.interviewer?.startsWith('interviewer-man')?'cedar':'marin',
     authorize:()=>this.invoke('get',actor,{runId:run.id}),publicTexts:texts});
    // Read only the selected public first question in parallel with Live setup.
    // No student microphone, answers, history or feedback reach the narrator.
    const first=fixedVoice.fixed(run)?live.current.expectedQuestion||live.current.question:texts[0];
    void live.narration.prepare([first]);
   }
   // No retry on an uncertain paid create. A reserved slot stays blocked.
   const {TEST_INTERVIEWERS}=require('./interview-live-policy');
   const voice=actor.testApp===true?TEST_INTERVIEWERS[Object.hasOwn(TEST_INTERVIEWERS,actor.interviewer)?actor.interviewer:'interviewer-woman']:'noeul';
   const created=await this.provider.create(b.sdp,voice,{runId:run.id,maxSeconds:formats.format(run,actor).seconds,...(run.session_format==='focused12'?{focused12:true}:{}),...(fixedVoice.fixed(run)?{fixedTest:true}:{}),...(formats.questionsComplete(run)?{quietDelegation:true}:{})});live.providerId=created.id;
   if(actor.approvedPlayback===true)requireMutedRtcAnswer(created.sdp);
   this.startupState(live,'provider_created');
   await this.invoke('activate',SERVER,{runId:run.id,providerId:created.id});
   live.connection=await this.provider.attach(created.id,event=>this.event(live,event));
   if(live.ending||live.closed||typeof live.connection?.send!=='function')throw Error('provider_unavailable');
   this.startupState(live,'control_attached');
   if(actor.approvedPlayback===true){
    live.microphoneGate=new MicrophoneGate();
    // Generate while the SDP/start response travels to the phone. The answer
    // clock, attempt consumption and wire playback still require begin.
    live.preparedFirstQuestion=true;this.ask(live,live.current.question);
   }
   return {ok:true,runId:run.id,sdp:created.sdp,...(actor.approvedPlayback===true?{playbackProtocol:PROTOCOL}:{}),deadline:run.deadline,format:formats.format(run,actor),progress:formats.progress(live),question:live.current.question,...(actor.testApp===true?{providerReady:true}:{}),...(fixedVoice.fixed(run)?{testScenario:fixedVoice.metadata(run)}:{})};
  }catch(e){if(e.beforePaidRequest&&!live.providerId)live.closed=true;await this.finish(live,'interrupted');throw e;}
 }
 send(live,event){if(live.connection&&!live.closed)live.connection.send({event_id:randomUUID(),...event});}
 say(live,text,delegationId=null){
  if(live.actor.approvedPlayback===true)return this.approvedSay(live,text,delegationId);
  this.providerSay(live,text,delegationId);
 }
 providerSay(live,text,delegationId=null){this.send(live,{type:formats.questionsComplete(live.run)?'session.instructions.append':'session.commentary.append',delegation_id:delegationId,content:formats.questionsComplete(live.run)?readingInstruction(text):text});}
 cancelPlayback(live){
  const playback=live.playback;if(!playback)return;
  playback.verificationController?.abort();
  playback.verificationAudio=null;
  this.onState?.(live.run.id,{type:'interview.playback.cancel',runId:live.run.id,utteranceId:playback.id});
  live.playback=null;
 }
 approvedSay(live,text,delegationId=null,requestedKind=null){
  if(live.ending)return;
  const focus=live.focus,kind=requestedKind||(live.completed?'closing':focus?.waiting?'question':'notice');
  if(live.providerInputMuted!==true){this.muteQuestion(live,{text,delegationId,kind});return;}
  this.cancelPlayback(live);
  const playback={id:randomUUID(),text,kind,focus,requestedAt:this.now(),phase:'generating',startedAt:null,
   buffer:new ApprovedPlaybackBuffer({text,at:this.now(),afterMs:live.outputTimelineEndMs??-1})};
  live.playback=playback;
  // Every authored utterance, including safe notices and closing, uses the
  // same muted, reviewed output route. The next focus cannot hear raw RTC.
  if(focus){focus.muted=true;focus.inputResumedAt=null;}
  this.voiceState(live,false);
  if(live.narration){
   playback.phase='narrating';
   playback.narrationPromise=live.narration.read(text).then(clip=>{
    if(live.ending||live.playback!==playback)return;
    if(!Buffer.isBuffer(clip.audio)||normalizeText(clip.text)!==normalizeText(text)||createHash('sha256').update(clip.audio).digest('hex')!==clip.sha256)throw Error('question_reader_unavailable');
    playback.clip=clip;playback.phase='narrated';
    this.preparation.report({type:'interview.playback_timing',phase:'narration_ready',kind,elapsedMs:Math.max(0,this.now()-playback.requestedAt)});
    // Overlap the first input-control round trip with the phone's SDP/video
    // preparation. The prepared clip stays on the server until begin succeeds.
    this.armPlayback(live,playback);
   }).catch(error=>{
    if(live.ending||live.playback!==playback)return;
    const reasons=new Set(['transcript_mismatch','silent_narration','invalid_response','timeout','provider_error','transport_error','transport_closed','handshake_failed','usage_unconfirmed','canceled']);
    const validation=error.readerReason==='transcript_mismatch'&&error.validation;
    const safeValidation=validation&&['expectedLength','streamLength','finalLength'].every(k=>Number.isSafeInteger(validation[k])&&validation[k]>=0)&&['streamMatches','finalMatches'].every(k=>typeof validation[k]==='boolean')?
     {expectedLength:validation.expectedLength,streamLength:validation.streamLength,finalLength:validation.finalLength,streamMatches:validation.streamMatches,finalMatches:validation.finalMatches}:null;
    this.preparation.report({type:'interview.narration_failure',reason:reasons.has(error.readerReason)?error.readerReason:'other',chargeOutcome:['completed','unknown','not_dispatched'].includes(error.chargeOutcome)?error.chargeOutcome:'unknown',...(safeValidation?{validation:safeValidation}:{})});
    return this.playbackFailure(live,'question_reader_unavailable',false);
   });
   return;
  }
  this.providerSay(live,text,delegationId);
 }
 playbackDiagnostic(live,reason){
  if(live.actor.testApp!==true||live.actor.approvedPlayback!==true)return;
  const safeReasons=new Set(['input_control_timeout','approval_timeout','playback_ack_timeout','client_playback_failed','closed_before_first_playback',
   'invalid_audio','invalid_audio_timing','crossed_read_boundary','audio_replay_mismatch','audio_overlap','audio_limit','untimed_transcript',
   'transcript_limit','transcript_replay_mismatch','transcript_overlap','unauthorized_words',
   'speech_verification_mismatch','speech_verification_unavailable','speech_verification_timeout','answer_capture_limit','answer_capture_unavailable','question_reader_unavailable']);
  const p=live.playback;
  this.preparation.report({type:'interview.playback_failure',reason:safeReasons.has(reason)?reason:'other',
   phase:p?.phase||'none',kind:p?.kind||'none',elapsedMs:p?Math.max(0,this.now()-p.requestedAt):0,
   inputControlPending:!!live.inputControl,readRequested:live.focus?.readRequested===true,
   ...(p?.buffer.diagnostics()||{})});
 }
 async playbackFailure(live,reason,retry=true){
  if(live.ending)return;
  this.playbackDiagnostic(live,reason);
  const playback=live.playback;this.cancelPlayback(live);
  if(retry&&playback?.kind==='question'&&live.focus===playback.focus&&this.now()<live.focus.deliveryDeadline&&live.focus.deliveryRetries<1)return this.recoverQuestion(live,playback.text);
  live.lastError='question_delivery_unavailable';
  this.onState?.(live.run.id,{type:'interview.delivery_error',code:live.lastError,message:'질문 음성을 안전하게 전달하지 못했습니다. 잠시 후 다시 시도해주세요.'});
  return this.finish(live,'interrupted');
 }
 async pulsePlayback(live){
  const playback=live.playback;
  if(live.inputControl&&this.now()-live.inputControl.at>=10000)return this.playbackFailure(live,'input_control_timeout',false);
  if(!playback)return;
  const now=this.now();
  if(playback.kind==='question'&&playback.phase!=='playing'&&now>=playback.focus.deliveryDeadline)return this.playbackFailure(live,'approval_timeout',false);
  if(playback.phase==='narrated'&&live.started){this.armPlayback(live,playback);return;}
  if(playback.phase==='armed'&&live.started){this.queuePlayback(live,playback);return;}
  if(playback.phase==='generating'){
   const result=playback.buffer.poll(now);
   if(result.state==='rejected'||now>=Math.min(playback.requestedAt+MAX_WAIT_MS,playback.kind==='question'?playback.focus.deliveryDeadline:Infinity))return this.playbackFailure(live,result.reason||'approval_timeout');
   if(result.state==='approved'){
    playback.clip=result.clip;playback.phase='verifying';playback.verificationAt=now;
    if(live.actor.testApp===true)this.preparation.report({type:'interview.playback_timing',phase:'candidate_ready',kind:playback.kind,elapsedMs:Math.max(0,now-playback.requestedAt)});
    playback.verificationController=new AbortController();playback.verificationAudio=Buffer.from(result.clip.audio);
    // Later caption fragments cannot retract audio already heard. Independently
    // transcribe these exact frozen bytes before a single playback event leaves.
    playback.verificationPromise=Promise.resolve().then(async()=>{
     if(live.ending||live.playback!==playback||playback.verificationController.signal.aborted)return;
     if(typeof this.provider.verifySpeech!=='function')throw Error('speech_verification_unavailable');
     // Enrollment/ownership still authorize every new paid request. A late
     // auth result cannot dispatch verification for canceled or expired audio.
     await this.invoke('get',live.actor,{runId:live.run.id});
     if(live.ending||live.playback!==playback||playback.verificationController.signal.aborted)return;
     if(this.now()-playback.verificationAt>=8000)throw Error('speech_verification_timeout');
     return this.provider.verifySpeech(playback.verificationAudio,{runId:live.run.id,signal:playback.verificationController.signal});
    }).then(text=>{
     if(live.ending||live.playback!==playback||playback.phase!=='verifying')return;
     if(this.now()-playback.verificationAt>=8000)return this.playbackFailure(live,'speech_verification_timeout',false);
     if(playback.kind==='question'&&this.now()>=playback.focus.deliveryDeadline)return this.playbackFailure(live,'approval_timeout',false);
     if(createHash('sha256').update(playback.clip.audio).digest('hex')!==playback.clip.sha256||
      createHash('sha256').update(playback.verificationAudio).digest('hex')!==playback.clip.sha256)
      return this.playbackFailure(live,'speech_verification_mismatch',false);
     // A fresh generation may recover from a transcription mismatch; never
     // play the rejected candidate. The existing question retry and deadline
     // bound the additional paid request to one attempt.
     if(typeof text!=='string'||normalizeText(text)!==normalizeText(playback.text))
      return this.playbackFailure(live,'speech_verification_mismatch');
     playback.verificationAudio=null;
     if(live.actor.testApp===true)this.preparation.report({type:'interview.playback_timing',phase:'verified',kind:playback.kind,elapsedMs:Math.max(0,this.now()-playback.requestedAt)});
     this.armPlayback(live,playback);
    }).catch(()=>{
     if(!live.ending&&live.playback===playback&&playback.phase==='verifying')return this.playbackFailure(live,'speech_verification_unavailable',false);
    });
   }
  }else if(playback.phase==='verifying'&&now-playback.verificationAt>=8000)return this.playbackFailure(live,'speech_verification_timeout',false);
  else if((playback.phase==='queued'&&now-playback.queuedAt>10000)||
   (playback.phase==='playing'&&(playback.capture?now-playback.capture.receivedAt>=55000:now-playback.startedAt>playback.clip.durationMs+10000)))return this.playbackFailure(live,'playback_ack_timeout',false);
 }
 armPlayback(live,playback){
  if(live.ending||live.playback!==playback)return;
  playback.pendingInput=[];playback.pendingInputBytes=0;playback.phase='arming';
  // Open model input BEFORE sending the clip to the phone. Opening it after
  // playback has ended permanently loses immediate replies at the provider.
  const id=randomUUID();live.inputControl={id,focus:live.focus,mute:false,kind:'playback_arm',playbackId:playback.id,at:this.now()};
  this.send(live,{type:'session.input_audio.unmute',event_id:id});
 }
 queuePlayback(live,playback){
  if(live.ending||live.playback!==playback||!['arming','armed'].includes(playback.phase))return;
  if(!live.started){playback.phase='armed';return;}
  playback.phase='queued';playback.queuedAt=this.now();
  playback.armedAt=this.now();playback.armInputFloor=this.approvedInputFloor(live);
  for(const event of wireEvents(live.run.id,playback.id,playback.kind,playback.clip))this.onState?.(live.run.id,event);
 }
 notePlaybackEvent(actor,b,receivedAt){
  if(b.action!=='playback_finished')return;
  const live=this.sessions.get(b.runId),p=live?.playback;
  if(!live||live.ending||live.actor.id!==actor.id||!live.actor.approvedPlayback||!p||p.id!==b.utteranceId)return;
  if(p.phase!=='playing'||p.capture)return;
  if(receivedAt-p.startedAt<Math.max(0,p.clip.durationMs-250))return;
  const at=Math.min(receivedAt,p.startedAt+p.clip.durationMs);
  // Input was already opened for this read before the phone received any PCM.
  // Do not move that transcript floor to a later WS/DB acknowledgment: the
  // microphone and control paths can have very different network delays.
  p.capture={at,receivedAt,floor:Math.max(live.answerWindow?.floorMs??-1,p.armInputFloor)};
 }
 quarantineInput(live,e,at){
  const p=live.playback;
  if(!p||!['queued','playing'].includes(p.phase)||p.kind==='closing'||live.providerInputMuted!==false)return false;
  const saved=e.type==='session.input_audio.append'?{type:e.type,audio:e.audio,...(e.start_ms!==undefined?{start_ms:e.start_ms}:{}),...(e.end_ms!==undefined?{end_ms:e.end_ms}:{})}:
   {type:e.type,delta:e.delta,start_ms:e.start_ms,end_ms:e.end_ms};
  p.pendingInput.push({event:saved,at});
  const earliest=p.capture?p.armedAt:at-10000;
  for(const item of p.pendingInput)if(item.at<earliest)p.prunedInputUntilAt=Math.max(p.prunedInputUntilAt??-Infinity,item.at);
  p.pendingInput=p.pendingInput.filter(item=>item.at>=earliest);
  p.pendingInputBytes=p.pendingInput.reduce((n,item)=>n+(item.event.audio?Buffer.byteLength(item.event.audio,'base64'):Buffer.byteLength(item.event.delta||'')),0);
  if(p.pendingInputBytes>2880000||p.pendingInput.length>6000)void this.playbackFailure(live,'answer_capture_limit',false);
  return true;
 }
 async playbackAcknowledgment(live,b,receivedAt=this.now()){
  const playback=live.playback;
  if(!playback||b.runId!==live.run.id||b.utteranceId!==playback.id)return {ok:true,ignored:true};
  if(b.action==='playback_failed'){await this.playbackFailure(live,'client_playback_failed',false);return {ok:true};}
  if(b.action==='playback_started'){
   if(playback.phase!=='queued')return {ok:true,ignored:true};
   playback.phase='playing';playback.startedAt=Math.max(playback.queuedAt,receivedAt);
   if(live.narration){
    const startMs=live.recorder.sizes.input/48;
    for(let offset=0;offset<playback.clip.audio.length;offset+=960000)
     live.recorder.append('output',playback.clip.audio.subarray(offset,offset+960000).toString('base64'),startMs+offset/48);
    if(!live.narrationWarmed){
     live.narrationWarmed=true;
     // Bounded to this run's remaining selected mains and fixed notices.
     const texts=(fixedVoice.fixed(live.run)?fixedVoice.plan.questions.map(q=>q.spokenPrompt):live.run.questions.map(q=>spokenMain(q)||q.prompt)).slice(1);
     void live.narration.prepare([...require('./interview-question-reader.cjs').PHRASES,...texts]);
    }
   }
   if(!Number.isFinite(live.firstAudibleAt)){live.firstAudibleAt=this.now();this.startupState(live,'first_audible_output');}
   if(live.nextAudioTiming){const timing=live.nextAudioTiming;live.nextAudioTiming=null;this.preparation.report({...timing,answerToPlaybackMs:Math.max(0,this.now()-timing.answerEndedAt),requestToPlaybackMs:Math.max(0,this.now()-timing.requestedAt)});}
   return {ok:true};
  }
  if(b.action!=='playback_finished'||playback.phase!=='playing')return {ok:true,ignored:true};
  const remaining=Math.max(0,playback.clip.durationMs-250)-(receivedAt-playback.startedAt);
  if(remaining>0)return {ok:true,ignored:true,retryAfterMs:Math.ceil(remaining)};
  this.notePlaybackEvent(live.actor,b,receivedAt);
  if(!playback.capture||playback.prunedInputUntilAt>=playback.capture.at){
   await this.playbackFailure(live,'answer_capture_unavailable',false);return {ok:true};
  }
  live.playback=null;this.voiceState(live,false);
  if(playback.kind==='closing'){await this.finish(live,'completed');return {ok:true};}
  const focus=live.focus;if(focus!==playback.focus)return {ok:true,ignored:true};
  const boundary=playback.capture;
  // Reflected output timing is when the provider generated the clip, not when
  // this student heard it. Only the native player's actual completion opens
  // this boundary; the provider unmute acknowledgment opens input separately.
  focus.audioEndAt=boundary.at;focus.lastAudioAt=boundary.at;focus.lastOutputEndMs=boundary.floor;focus.inputResumedAt=boundary.at;focus.muted=false;
  // A full clip cannot finish before it has even been sent plus its duration.
  // Use that lower bound, not the delayed start ACK, to exclude early echo
  // without losing a short reply on a faster media path.
  focus.inputCaptureStartAt=Math.min(boundary.at,playback.queuedAt+playback.clip.durationMs);
  live.microphoneGate.resetSpeech();
  focus.inputTimelineAnchor={at:playback.armedAt,ms:playback.armInputFloor};
  if(playback.kind==='notice')live.answerPrefix=live.answer;
  live.answerWindow=new AnswerWindow(Math.max(live.answerWindow?.floorMs??-1,focus.lastOutputEndMs));
  live.answerWindow.question(focus.lastOutputEndMs);focus.acceptAfterMs=focus.lastOutputEndMs;
  if(playback.kind==='question'){
   focus.deliveryConfirmed=true;focus.verifiedQuestion=live.current.expectedQuestion||live.current.question;focus.waiting=false;focus.answerStartedAt=boundary.at;
   focus.questionProofEnd=playback.text.length;live.questionSpoken=focus.verifiedQuestion;live.spoken=playback.text;
   if(live.narration)this.send(live,{type:'session.thinking.append',delegation_id:null,content:'The application has already delivered this exact question through an external narrator: '+focus.verifiedQuestion+' Do not speak or repeat it. Listen silently to the student answer.'});
  }
  // The provider was already listening before playback began. Replay only
  // quarantined local observations, never send reflected PCM into the API.
  // Their original receipt times survive slow authorization/completion ACKs.
  for(const item of playback.pendingInput||[])if(item.at>=playback.armedAt)
   this.event(live,item.event,{replay:true,capturedAt:item.at});
  return {ok:true};
 }
 approvedInputFloor(live){
  // The input stream continues being observed while the student cannot answer.
  // Raise its timeline floor through the actual local playback/unmute boundary,
  // rather than reusing the earlier provider-generation output timestamps.
  return Number.isFinite(live.lastInputTimelineEndMs)?live.lastInputTimelineEndMs+Math.max(0,this.now()-(live.lastInputTimelineAt??this.now())):Math.max(live.outputTimelineEndMs??-1,live.answerWindow?.floorMs??-1);
 }
 closingTimer(live){if(live.actor.approvedPlayback!==true)live.timer=setTimeout(()=>void this.finish(live,'completed').catch(()=>{}),6500);}

 muteQuestion(live,read=null){
  const focus=live.focus;if(!focus||!formats.questionsComplete(live.run)||live.ending)return;
  const wasMuted=focus.muted;clearTimeout(live.unmuteTimer);focus.muted=true;
  if(read){focus.pendingRead=read;focus.readRequested=false;}
  else if(live.inputControl?.focus===focus&&live.inputControl.mute||!live.inputControl&&wasMuted)return;
  // Save correlation before send: a transport may acknowledge synchronously.
  const id=randomUUID();live.inputControl={id,focus,mute:true,at:this.now()};
  this.send(live,{type:'session.input_audio.mute',event_id:id});
 }
 inputControlEvent(live,event){
  const control=live.inputControl,focus=live.focus;
  if(!control||control.focus!==focus||event.client_event_id!==control.id||
   event.type!==(control.mute?'session.input_audio.muted':'session.input_audio.unmuted'))return;
  live.inputControl=null;
  if(live.actor.approvedPlayback===true)live.providerInputMuted=control.mute;
  if(control.kind==='playback_arm'){
   const p=live.playback;
   if(p?.id===control.playbackId)this.queuePlayback(live,p);
   return;
  }
  if(control.mute){
   const read=focus.pendingRead;
   if(read){
    if(live.actor.approvedPlayback===true&&read.kind&&read.kind!=='question'){focus.pendingRead=null;focus.readRequested=true;this.approvedSay(live,read.text,read.delegationId,read.kind);return;}
    focus.pendingRead=null;focus.readRequested=true;focus.askedAt=this.now();
    focus.lastAudioAt=null;focus.audioEndAt=null;focus.lastOutputEndMs=null;focus.inputResumedAt=null;
    // Audio received before the mute acknowledgment/read request remains raw
    // audit evidence, not proof that the new authorized question was spoken.
    live.answerWindow=new AnswerWindow(Math.max(live.answerWindow?.floorMs??-1,live.questionOutputEndMs??-1,live.lastVoicedOutputMs??-1));
    live.questionSpoken='';this.say(live,read.text,read.delegationId);
   }else this.armQuestionUnmute(live);
  }else if(!live.forcedTransition&&!live.completed){
   focus.muted=false;
   if(live.actor.approvedPlayback===true){
    const floor=this.approvedInputFloor(live);focus.lastOutputEndMs=Math.max(focus.lastOutputEndMs??-1,floor);focus.acceptAfterMs=focus.lastOutputEndMs;
    live.answerWindow=new AnswerWindow(Math.max(live.answerWindow?.floorMs??-1,focus.lastOutputEndMs));live.answerWindow.question(focus.lastOutputEndMs);
    focus.inputResumedAt=this.now();focus.answerStartedAt=Math.max(focus.answerStartedAt??this.now(),this.now());
   }
   // A delayed provider acknowledgment cannot consume the student's wait
   // while input is still muted. Zero-delay transports retain the old clock.
   if(this.now()>control.at){focus.inputResumedAt=this.now();if(focus.answerStartedAt!==null)focus.answerStartedAt=Math.max(focus.answerStartedAt,focus.inputResumedAt);}
  }
 }
 voiceState(live,speaking){
  if(!formats.controlled(live.run)||live.voiceSpeaking===speaking)return;
  live.voiceSpeaking=speaking;this.onState?.(live.run.id,{type:'interview.voice',speaking});
 }
 ask(live,text,delegationId=null,timing=null){
  if(formats.questionsComplete(live.run)&&!fixedVoice.fixed(live.run)&&live.current.kind==='initial'){
   const source=live.run.questions.find(question=>question.id===live.current.parentQuestionId&&question.prompt===live.current.question);
   const canonical=spokenMain(source);
   if(canonical&&text.endsWith(live.current.question)){
    // Existing catalogs contain reviewed spoken wording, not publication or
    // selection decisions. Keep the source question and request its exact read.
    text=text.slice(0,-live.current.question.length)+canonical;live.current.expectedQuestion=canonical;
   }
  }
  if(live.actor.approvedPlayback===true){this.cancelPlayback(live);live.answerPrefix='';}
  this.preparation.reset(live);live.nextAudioTiming=timing;
  if(formats.controlled(live.run)){
   clearTimeout(live.timer);clearTimeout(live.unmuteTimer);live.pending=null;
   const muted=live.focus?.muted||false;live.questionSpoken='';
   const floor=Math.max(live.consumedInputEndMs??-1,live.questionOutputEndMs??-1,live.lastVoicedOutputMs??-1);
   live.answerWindow=new AnswerWindow(floor);
   live.focus={waiting:true,askedAt:this.now(),lastAudioAt:null,audioEndAt:null,answerStartedAt:null,hasStudentSpeech:false,acceptAfterMs:floor,lastOutputEndMs:null,muted,deliveryConfirmed:!formats.questionsComplete(live.run),verifiedQuestion:'',questionProofEnd:0,deliveryRetries:0,pendingVoiceAt:null,lastMicAt:null,readRequested:!formats.questionsComplete(live.run),pendingRead:null,inputResumedAt:null,...(live.actor.approvedPlayback===true?{deliveryDeadline:this.now()+MAX_WAIT_MS}:{})};
   // Waiting for generated audio is not speech. Keep the icon still and the
   // answer action pending until real interviewer audio arrives.
   this.voiceState(live,false);
   this.answerState(live,'processing');
  }
  if(formats.questionsComplete(live.run))this.muteQuestion(live,{text,delegationId});
  else this.say(live,text,delegationId);
 }
 confirmQuestion(live){
  const focus=live.focus;if(!focus)return false;
  if(formats.questionsComplete(live.run)){
   if(!focus.readRequested)return false;
   const source=live.run.questions.find(question=>question.id===live.current.parentQuestionId);
   const proof=deliveredQuestion(live.current,source,live.questionSpoken,{fixed:fixedVoice.fixed(live.run)});
   if(!proof||proof.end<=focus.questionProofEnd)return false;
   focus.deliveryConfirmed=true;focus.verifiedQuestion=proof.text;focus.questionProofEnd=proof.end;
   return true;
  }
  if(focus.deliveryConfirmed)return false;
  const text=heardQuestion(live.questionSpoken),normalize=s=>s.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
  const actual=normalize(text),expected=normalize(live.current.expectedQuestion||live.current.question);
  // Acknowledgments are audio, but never delivery of the question itself.
  if(actual&&((expected&&actual.includes(expected))||(actual.length>=8&&/[?？]|(?:습니까|까요|나요|세요|시오)[.!。]?\s*$/u.test(text)))){focus.deliveryConfirmed=true;return true;}
  return false;
 }
 unmuteQuestion(live){
  const focus=live.focus;
  if(!focus||!focus.muted||!Number.isFinite(focus.audioEndAt)||this.now()<focus.audioEndAt||live.ending||live.forcedTransition)return;
  if(formats.questionsComplete(live.run)){
   if(live.actor.approvedPlayback===true&&live.playback)return;
   if(!focus.deliveryConfirmed||!focus.readRequested||live.completed||live.inputControl)return;
   const id=randomUUID();live.inputControl={id,focus,mute:false,at:this.now()};
   this.send(live,{type:'session.input_audio.unmute',event_id:id});return;
  }
  this.send(live,{type:'session.input_audio.unmute'});focus.muted=false;
 }
 armQuestionUnmute(live){
  clearTimeout(live.unmuteTimer);const focus=live.focus;
  if(!focus?.muted||!Number.isFinite(focus.audioEndAt)||formats.questionsComplete(live.run)&&(!focus.deliveryConfirmed||!focus.readRequested||live.inputControl))return;
  live.unmuteTimer=setTimeout(()=>{if(live.focus===focus)this.unmuteQuestion(live);},Math.max(0,focus.audioEndAt-this.now()));
  live.unmuteTimer.unref?.();
 }
 async recoverQuestion(live,approvedText=null){
  const focus=live.focus;if(!focus||focus.deliveryConfirmed||live.ending)return;
  if(focus.deliveryRetries>=1){
   live.lastError='question_delivery_unavailable';
   this.onState?.(live.run.id,{type:'interview.delivery_error',code:live.lastError,message:'질문 음성을 끝까지 전달하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해주세요.'});
   return this.finish(live,'interrupted');
  }
  focus.deliveryRetries++;focus.askedAt=this.now();focus.lastAudioAt=null;focus.audioEndAt=null;focus.lastOutputEndMs=null;focus.verifiedQuestion='';focus.questionProofEnd=0;
  focus.pendingVoiceAt=null;focus.lastMicAt=null;live.answerWindow=new AnswerWindow(Math.max(live.answerWindow.floorMs,live.questionOutputEndMs??-1,live.lastVoicedOutputMs??-1));
  live.questionSpoken='';live.spoken='';this.voiceState(live,false);
  if(formats.questionsComplete(live.run))this.muteQuestion(live,{text:approvedText||live.current.expectedQuestion||live.current.question,delegationId:null});
  else this.send(live,{type:'session.instructions.append',delegation_id:null,content:'방금 질문의 음성이 전달되지 않았습니다. 인사나 "네" 같은 응답 없이 다음 질문 전체를 지금 정확하게 읽고 답변을 기다리세요. 질문: '+(live.current.expectedQuestion||live.current.question)});
 }
 syncAnswer(live){
  if(!live.answerWindow||!live.focus||live.forcedTransition||live.ending||live.completed)return;
  const normalize=value=>value.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
  const hadSegments=live.answerWindow.segments.length;
  const echoEndMs=Math.max(-1,...live.answerWindow.segments.map(s=>Number.isFinite(s.endMs)?s.endMs:-1));
  live.answerWindow.discardEcho([heardQuestion(live.questionSpoken),live.current.expectedQuestion,live.current.question].filter(Boolean).map(normalize),value=>normalize(heardQuestion(value)));
  if(formats.questionsComplete(live.run)&&hadSegments&&!live.answerWindow.segments.length&&!live.answer.trim()){
   const questionEndMs=Math.max(live.answerWindow.questionEndMs??-1,live.focus.lastOutputEndMs??-1);
   const anchor=live.focus.inputTimelineAnchor;
   const echoEndAt=anchor&&echoEndMs>=0?anchor.at+echoEndMs-anchor.ms:
    echoEndMs>=0&&questionEndMs>=0&&Number.isFinite(live.focus.audioEndAt)?live.focus.audioEndAt+echoEndMs-questionEndMs:null;
   // A delayed echo caption cannot erase separate microphone speech observed
   // after that echo's interval. Keep its bounded ASR protection intact.
   if(echoEndAt===null||live.focus.lastMicAt===null||live.focus.lastMicAt<=echoEndAt+200){
    live.focus.pendingVoiceAt=null;live.focus.lastMicAt=null;live.answerWindow.voiceStartAt=null;live.lastVoice=0;
   }
  }
  const answer=live.answerWindow.read(live.focus);
  if(live.actor.approvedPlayback===true&&live.answerPrefix)answer.text=live.answerPrefix+answer.text;
  if(answer.text!==live.answer){
   live.answer=answer.text;live.version++;this.preparation.invalidate(live);
   live.lastInput=answer.at;if(answer.text.trim())live.lastError=null;
  }
  live.focus.hasStudentSpeech=!!answer.text.trim()||(formats.questionsComplete(live.run)?live.focus.pendingVoiceAt!==null:live.answerWindow.voiceStartAt!==null&&live.answerWindow.voiceStartAt>=live.focus.audioEndAt);
 }
 canAdvance(live){
  if(!formats.controlled(live.run))return true;
  if(live.ending||live.completed||live.forcedTransition)return false;
  this.syncAnswer(live);
  return !!live.focus&&!live.focus.waiting&&!live.focus.muted&&live.focus.lastAudioAt!==null&&live.focus.hasStudentSpeech;
 }
 consumeAnswer(live,endMs){
  if(live.answerWindow&&live.focus)live.consumedInputEndMs=Math.max(live.consumedInputEndMs??-1,endMs??live.answerWindow.read(live.focus).endMs);
 }
 answerState(live,phase,remainingSeconds=null){
  if(!formats.controlled(live.run))return;
  const key=phase+':'+remainingSeconds;if(live.answerStateKey===key)return;live.answerStateKey=key;
  this.onState?.(live.run.id,{type:'interview.answer_state',phase,...(remainingSeconds!==null?{remainingSeconds}:{})});
 }
 async pulseFocused(live){
  if(!formats.controlled(live.run)||!live.started||live.ending)return;
  const now=this.now(),focus=live.focus;
  if(live.actor.approvedPlayback===true){
   if(!live.completed&&now-live.startedAt>=formats.format(live.run).seconds*1000)return this.finish(live,'interrupted');
   await this.pulsePlayback(live);if(live.ending||live.playback||live.inputControl||focus?.waiting)return;
  }
  if(live.voiceSpeaking&&now-live.lastOutputVoiceAt>=600&&now>=live.lastOutputVoiceEndAt)this.voiceState(live,false);
  if(live.completed)return;
  if(now-live.startedAt>=formats.format(live.run).seconds*1000)return this.finish(live,'interrupted');
  if(live.run.session_format==='focused12'&&!formats.questionsComplete(live.run)&&now-live.startedAt>=formats.FOCUSED.targetSeconds*1000)live.finalAnswer=true;
  if(!focus||live.forcedTransition)return;
  if(formats.questionsComplete(live.run)&&live.inputControl?.focus===focus&&now-live.inputControl.at>=10000){
   live.lastError='input_audio_control_unavailable';
   this.onState?.(live.run.id,{type:'interview.delivery_error',code:live.lastError,message:'음성 연결 준비를 확인하지 못해 면접을 중단했습니다. 잠시 후 다시 시도해주세요.'});
   return this.finish(live,'interrupted');
  }
  this.unmuteQuestion(live);
  if(focus.waiting){
   // Sideband reflects PCM on the session timeline. A quiet tail identifies the
   // end of a spoken question, never the text delta or question request time.
   if(focus.lastAudioAt!==null&&now-focus.lastAudioAt>=600&&now>=focus.audioEndAt&&focus.deliveryConfirmed){
    focus.waiting=false;focus.answerStartedAt=Math.max(focus.audioEndAt,focus.inputResumedAt??-1);focus.acceptAfterMs=focus.lastOutputEndMs;
    if(focus.muted)this.unmuteQuestion(live);
    this.voiceState(live,false);
   }else if(formats.questionsComplete(live.run)&&!focus.deliveryConfirmed&&((focus.lastAudioAt===null?now-focus.askedAt>=10000:now-focus.audioEndAt>=4000)||now-focus.askedAt>=30000)){return this.recoverQuestion(live);}
   else if(focus.lastAudioAt===null&&now-focus.askedAt>30000){return this.finish(live,'interrupted');}
  }
  this.syncAnswer(live);
  if(live.run.session_format==='focused12'&&!live.finalAnswer&&!focus.waiting&&focus.answerStartedAt!==null&&now-focus.answerStartedAt>=90000)return this.forceNext(live);
  if(focus.waiting||focus.muted)return;
  if(live.processing){this.answerState(live,'processing');return;}
  if(formats.questionsComplete(live.run)&&!live.answer.trim()){
   const pending=focus.pendingVoiceAt!==null;
   if(now-focus.answerStartedAt>=formats.noAnswerSeconds(live.run)*1000&&(!pending||now-focus.pendingVoiceAt>=8000)){
    live.autoAdvancePromise=this.advanceNoAnswer(live,pending?'untranscribed_voice_timeout':'silence').catch(()=>this.finish(live,'interrupted').catch(()=>{}));return;
   }
   this.answerState(live,pending?'recognizing':'listening');return;
  }
  if(!focus.hasStudentSpeech){this.answerState(live,'listening');return;}
  const quiet=now-Math.max(live.lastInput,live.lastVoice||0);
  if(quiet<300){this.answerState(live,'speaking');return;}
  if(live.lastAttemptVersion===live.version){this.answerState(live,live.lastError?'retry':'continue');return;}
  this.preparation.prefetch(live,this.snapshot(live,true));
  const quietMs=formats.answerQuietMs(live.run);
  if(quiet<quietMs){this.answerState(live,'countdown',Math.min(quietMs/1000,Math.max(1,Math.ceil((quietMs-quiet)/1000))));return;}
  if(!live.answer.trim()){this.answerState(live,'recognizing');return;}
  this.answerState(live,'processing');
  if(!live.pending){
   // Never block the one-second pulse while a follow-up is being generated:
   // the 90-second boundary and resumed speech must remain authoritative.
   live.autoAdvancePromise=this.advance(live,null,false).catch(()=>this.finish(live,'interrupted').catch(()=>{}));
  }
 }
 async closeFocused(live,reason,acknowledged=false){
  if(live.ending||live.completed||live.closingFocused)return;
  live.closingFocused=true;
  live.forcedTransition=true;live.version++;clearTimeout(live.timer);live.pending=null;
  this.preparation.invalidate(live);
  this.send(live,{type:'session.input_audio.mute'});
  try{
   const turns=[...live.turns,{...this.snapshot(live,true),completionReason:reason}];
   await this.save(live,turns,'면접 종료');if(live.ending)return;
   live.turns=turns;live.answer='';live.completed=true;
   this.onState?.(live.run.id,{type:'interview.closing'});
   this.say(live,'수고하셨습니다.');
   this.closingTimer(live);
  }catch{await this.finish(live,'interrupted');}
 }
 async forceNext(live,reason='answer_limit'){
  if(live.ending||live.completed||live.forcedTransition)return;
  if(formats.questionsComplete(live.run)&&live.index+1>=live.run.questions.length)return this.closeFocused(live,reason);
  if(formats.minimumReached(live,this.now()))return this.closeFocused(live,reason);
  const inputEndMs=live.answerWindow?.read(live.focus).endMs;
  live.forcedTransition=true;live.version++;clearTimeout(live.timer);live.pending=null;
  this.preparation.invalidate(live);
  this.send(live,{type:'session.input_audio.mute'});
  if(live.focus)live.focus.muted=true;
  const completed={...this.snapshot(live,true),completionReason:reason};
  let index=live.index+1,next,acknowledged=false,supplementIndex=live.supplementIndex||0;
  try{
   if(index<live.run.questions.length&&!supplementIndex){
    next={question:live.run.questions[index].prompt,kind:'initial',parentQuestionId:live.run.questions[index].id};
   }else{
    // The planned topics have finished early. Acknowledge immediately while
    // preparing a grounded follow-up; never fabricate knowledge or time filler.
    this.say(live,'네, 알겠습니다.');acknowledged=true;
    index=supplementIndex%live.run.questions.length;
    const anchor=live.run.questions[index],prior=[...live.turns,completed].filter(t=>t.parentQuestionId===anchor.id&&t.answer.trim()),source=prior.at(-1);
    if(source){
     live.calls++;
     const extra=await this.provider.followup({question:source.question,originalQuestion:anchor.prompt,answer:source.answer,
      asked:[...live.turns,completed].map(t=>t.question),remainingFollowups:1,history:prior.map(t=>({kind:t.kind,question:t.question,answer:t.answer})),
      testApp:true,category:anchor.category,supplemental:true},{runId:live.run.id});
     if(live.ending||live.completed)return;
     const reviewed=decision(extra,source.answer,[...live.turns,completed].map(t=>t.question),1);
     if(!reviewed.turnComplete)throw Error('invalid_output');
     next={question:reviewed.question,kind:'followup',parentQuestionId:anchor.id,evidence:reviewed.evidence,supplemental:true};
    }else next={question:anchor.prompt,kind:'initial',parentQuestionId:anchor.id,supplemental:true};
    supplementIndex++;
   }
   if(formats.minimumReached(live,this.now()))return this.closeFocused(live,'answer_limit',acknowledged);
   const turns=[...live.turns,completed];await this.save(live,turns,next.question);if(live.ending||live.completed)return;
   const nextText=formats.questionsComplete(live.run)?transitionText(live,next,{acknowledgment:!acknowledged}):(acknowledged?'':'네, 알겠습니다. ')+next.question;
   this.consumeAnswer(live,inputEndMs);
   live.turns=turns;live.answer='';live.spoken='';live.inputStart=live.recorder.sizes.input;
   live.current=next;live.index=index;live.followups=0;live.supplementIndex=supplementIndex;live.lastError=null;
   this.onQuestion?.(live.run.id,next.question,formats.progress(live));
   this.ask(live,nextText);
  }catch(e){live.lastError=e.message;await this.finish(live,'interrupted');}
  finally{live.forcedTransition=false;}
 }
 async advanceNoAnswer(live,detection){
  const focus=live.focus;
  if(!formats.questionsComplete(live.run)||!focus?.deliveryConfirmed||focus.waiting||focus.muted||live.answer.trim()||live.processing||live.ending||live.completed)return;
  if(this.now()-focus.answerStartedAt<formats.noAnswerSeconds(live.run)*1000)return;
  live.processing=true;live.noAnswerTransition={focus,detection};this.answerState(live,'processing');
  const version=live.version,micAt=focus.lastMicAt,inputEndMs=live.answerWindow?.read(focus).endMs;
  const unchanged=()=>!live.ending&&!live.completed&&live.focus===focus&&live.version===version&&(detection==='untranscribed_voice_timeout'||focus.lastMicAt===micAt)&&!live.answer.trim();
  try{
   await this.invoke('get',live.actor,{runId:live.run.id});
   if(fixedVoice.fixed(live.run))await this.invoke('fixed_test_authorize',live.actor,{runId:live.run.id});
   if(!unchanged())return;
   const completed={...this.snapshot(live,true),answer:'',completionReason:'no_answer',questionDelivered:true,noAnswerWaitSeconds:Math.max(formats.noAnswerSeconds(live.run),(this.now()-focus.answerStartedAt)/1000),noAnswerDetection:detection};
   const index=live.index+1,cursor=fixedVoice.fixed(live.run)?fixedVoice.nextMainCursor(live.fixedCursor,live.run):null;
   const step=cursor!==null?fixedVoice.step(cursor,undefined,live.run):null;
   const next=cursor!==null?(step?fixedVoice.current(step):null):(index<live.run.questions.length?{question:live.run.questions[index].prompt,kind:'initial',parentQuestionId:live.run.questions[index].id}:null);
   const turns=[...live.turns,completed];
   await this.save(live,turns,next?.question||'면접 종료');
   if(!unchanged()){
    if(!live.ending)await this.save(live,[...live.turns,this.snapshot(live,false)]);
    return;
   }
   const nextText=next?transitionText(live,next,{noAnswer:true}):null;
   this.consumeAnswer(live,inputEndMs);clearTimeout(live.timer);live.pending=null;
   this.preparation.invalidate(live);live.turns=turns;live.answer='';live.spoken='';live.inputStart=live.recorder.sizes.input;live.lastError=null;live.lastAttemptVersion=-1;
   if(!next){
    live.completed=true;this.onState?.(live.run.id,{type:'interview.closing'});
    this.say(live,'답변이 없어 면접을 마치겠습니다. 수고하셨습니다.');
    this.closingTimer(live);return;
   }
   live.index=index;live.followups=0;live.supplementIndex=0;if(cursor!==null)live.fixedCursor=cursor;
   live.current=next;this.onQuestion?.(live.run.id,next.question,formats.progress(live));
   // A single utterance avoids a second generation pause after the notice.
   this.ask(live,nextText);
  }catch(error){
   if(!unchanged())return;
   live.lastError='no_answer_transition_unavailable';this.answerState(live,'retry');
   await this.finish(live,'interrupted');
  }finally{live.processing=false;live.noAnswerTransition=null;}
 }
 event(live,e,transport={}){
  const inputAt=transport.replay&&Number.isFinite(transport.capturedAt)?transport.capturedAt:this.now();
  if(e.event_id){if(live.seen.has(e.event_id))return;live.seen.add(e.event_id);if(live.seen.size>20000)return void this.finish(live,'interrupted').catch(()=>{});}
  try{
   if(['session.usage.updated','session.closed'].includes(e.type)&&Number.isFinite(e.usage?.seconds)&&e.usage.seconds>=0){
    const usage=require('./interview-live-usage').voiceEvent(live.run.id,this.provider.liveModel||require('./interview-openai-config.cjs').models().live,e.usage,e.type==='session.closed');
    live.pendingUsage=usage;
    live.usageQueue=(live.usageQueue||Promise.resolve()).then(()=>this.recordUsage(usage)).then(()=>{if(live.pendingUsage===usage)live.pendingUsage=null;}).catch(()=>{});
   }
   if(e.type==='session.closed'){live.closed=true;live.resolveClosed?.();if(!live.ending)void this.finish(live,live.completed?'completed':'interrupted').catch(()=>{});return;}
   if(live.ending)return;
   if(['transport.error','transport.closed','error'].includes(e.type)){void this.finish(live,'interrupted').catch(()=>{});return;}
   if(formats.questionsComplete(live.run)&&['session.input_audio.muted','session.input_audio.unmuted'].includes(e.type)){this.inputControlEvent(live,e);return;}
   if(e.type==='session.input_audio.append'&&typeof e.audio==='string'){
    if(!transport.replay)live.recorder.append('input',e.audio);
    if(!transport.replay&&live.actor.approvedPlayback===true&&live.providerInputMuted===true)live.microphoneGate?.observe(e.audio);
    if(!transport.replay&&live.actor.approvedPlayback===true&&Number.isFinite(e.end_ms)&&e.end_ms>=0){live.lastInputTimelineEndMs=Math.max(live.lastInputTimelineEndMs??-1,e.end_ms);live.lastInputTimelineAt=inputAt;}
    if(!transport.replay&&this.quarantineInput(live,e,inputAt))return;
    const pcm=Buffer.from(e.audio,'base64');let energy=0;
    this.unmuteQuestion(live);
    // Reflected microphone PCM is untimed in the Live sideband contract.
    // Playback/unmute, independent PCM energy and timed transcription still
    // own the answer boundary. Partial/invalid timing is not untimed audio.
    const untimed=e.start_ms===undefined&&e.end_ms===undefined;
    const timed=Number.isFinite(e.start_ms)&&Number.isFinite(e.end_ms)&&e.start_ms>=0&&e.end_ms>e.start_ms;
    if(live.answerWindow&&live.focus&&!live.forcedTransition&&!live.focus.muted&&(live.actor.approvedPlayback!==true||untimed||timed&&e.start_ms>=live.answerWindow.floorMs)){
     const start=inputAt-pcm.length/48,inputBoundary=live.focus.inputCaptureStartAt??live.focus.audioEndAt;
     // Do not let pre-answer playback energy prime the microphone hysteresis.
     const cut=live.actor.approvedPlayback===true&&Number.isFinite(inputBoundary)?Math.min(pcm.length,Math.max(0,Math.ceil((inputBoundary-start)*24)*2)):0;
     const activity=live.actor.approvedPlayback===true?live.microphoneGate.activity(pcm.subarray(cut).toString('base64')):voiceWindow(e.audio);
     if(activity.audible&&cut){activity.firstVoiceMs+=cut/48;activity.lastVoiceMs+=cut/48;}
     if(activity.audible){
      live.answerWindow.voice(start+activity.firstVoiceMs,start+activity.lastVoiceMs,inputBoundary);
      if(formats.questionsComplete(live.run)&&Number.isFinite(inputBoundary)&&start+activity.lastVoiceMs>=inputBoundary){
       live.focus.pendingVoiceAt??=Math.max(start+activity.firstVoiceMs,inputBoundary);live.focus.lastMicAt=inputAt;live.lastVoice=inputAt;
       const exhaustedNoise=live.noAnswerTransition?.focus===live.focus&&live.noAnswerTransition.detection==='untranscribed_voice_timeout'&&!live.answer.trim();
       if((live.processing||live.preparedFollowup)&&!exhaustedNoise){live.version++;this.preparation.invalidate(live);}
       if(live.pending){clearTimeout(live.timer);live.pending=null;}
       if(!live.focus.waiting)this.answerState(live,'speaking');
      }
      this.syncAnswer(live);
     }
    }
    for(let i=0;i+1<pcm.length;i+=2)energy+=(pcm.readInt16LE(i)/32768)**2;
    if(!formats.questionsComplete(live.run)&&pcm.length&&Math.sqrt(energy/(pcm.length/2))>0.015){
     live.lastVoice=inputAt;
     if(live.focus&&!live.focus.waiting&&!live.focus.muted){
      live.focus.hasStudentSpeech=true;
      if(live.processing||live.preparedFollowup){live.version++;this.preparation.invalidate(live);}
      if(live.pending){clearTimeout(live.timer);live.pending=null;}
      this.answerState(live,'speaking');
     }
    }
   }
   if(e.type==='session.output_audio.delta'&&typeof e.delta==='string'){
    if(live.narration)return; // Live audio is never the question/playback source.
    live.recorder.append('output',e.delta,e.start_ms);
    if(live.actor.approvedPlayback===true){
     if(Number.isFinite(e.end_ms))live.outputTimelineEndMs=Math.max(live.outputTimelineEndMs??-1,e.end_ms);
     live.playback?.buffer.addAudio(e,this.now());return;
    }
    if(!formats.controlled(live.run)||!live.started)return;
    const activity=voiceWindow(e.delta);
    if(!activity.audible)return;
    if(live.started&&!Number.isFinite(live.firstAudibleAt)){live.firstAudibleAt=this.now();this.startupState(live,'first_audible_output');}
    const endMs=Number.isFinite(e.start_ms)?e.start_ms+activity.lastVoiceMs:null;
    // Sideband replay/overlapping ranges must not queue the same audio twice.
    if(endMs!==null&&Number.isFinite(live.lastVoicedOutputMs)&&endMs<=live.lastVoicedOutputMs)return;
    const duration=endMs!==null?endMs-Math.max(e.start_ms,live.lastVoicedOutputMs??e.start_ms):activity.lastVoiceMs;
    const now=this.now();live.lastOutputVoiceAt=now;
    live.lastOutputVoiceEndAt=Math.max(now,live.lastOutputVoiceEndAt||now)+duration;
    if(endMs!==null)live.lastVoicedOutputMs=endMs;
    this.voiceState(live,true);
    if(live.nextAudioTiming){
     const timing=live.nextAudioTiming;live.nextAudioTiming=null;
     this.preparation.report({...timing,answerToServerAudioMs:Math.max(0,this.now()-timing.answerEndedAt),requestToServerAudioMs:Math.max(0,this.now()-timing.requestedAt)});
    }
    // A microphone packet in a pause can still be question echo or noise.
    // It must not freeze the question boundary while later PCM is delivered.
    // Preserve a separately accepted answer and legacy controlled behavior.
    const answered=formats.questionsComplete(live.run)?!!live.answer.trim():live.focus?.hasStudentSpeech;
    if(live.focus&&!live.focus.waiting&&!answered&&!live.forcedTransition){
     live.focus.waiting=true;live.focus.answerStartedAt=null;
    }
    if(live.focus?.waiting&&(!formats.questionsComplete(live.run)||live.focus.readRequested)){
     if(formats.questionsComplete(live.run)&&!answered){live.focus.inputResumedAt=null;this.muteQuestion(live);}
     live.focus.lastAudioAt=now;
     if(endMs!==null)live.focus.lastOutputEndMs=Math.max(live.focus.lastOutputEndMs||0,endMs);
     live.focus.audioEndAt=live.lastOutputVoiceEndAt;
     if(formats.questionsComplete(live.run)&&live.focus.lastMicAt!==null&&live.focus.lastMicAt<live.focus.audioEndAt){
      // A later chunk extended the actual question past that microphone packet.
      // It was overlap, so it cannot create a post-question ASR grace period.
      live.focus.pendingVoiceAt=null;live.focus.lastMicAt=null;if(!live.answer.trim())live.lastVoice=0;
     }
     this.armQuestionUnmute(live);
    }
   }
   if(e.type==='session.input_transcript.delta'&&typeof e.delta==='string'){
    if(!transport.replay&&this.quarantineInput(live,e,inputAt))return;
    if(formats.controlled(live.run)&&!live.started)return;
    if(formats.controlled(live.run)&&e.delta.length===0)return;
    if(formats.questionsComplete(live.run))this.unmuteQuestion(live);
    if(live.forcedTransition||live.focus?.muted)return;
    if(live.answerWindow){
     live.answerWindow.add(e,inputAt);this.syncAnswer(live);
     if(live.pending&&live.answer.trim())this.schedule(live,live.pending.id,live.pending.manual);
     return;
    }
    if(Number.isFinite(live.focus?.acceptAfterMs)&&Number.isFinite(e.end_ms)&&e.end_ms<=live.focus.acceptAfterMs)return;
    // A short real answer can arrive during the question's quiet-tail guard.
    // Preserve that evidence so it can start its countdown once audio ends.
    if(live.focus&&e.delta.trim())live.focus.hasStudentSpeech=true;
    if(live.answer.length+e.delta.length>12000)throw Error('answer_limit');
    live.answer+=e.delta;live.version++;this.preparation.invalidate(live);live.lastInput=inputAt;if(live.focus)live.lastError=null;
    if(live.pending)this.schedule(live,live.pending.id,live.pending.manual);
   }
   if(e.type==='session.output_transcript.delta'&&typeof e.delta==='string'){
    if(live.actor.approvedPlayback===true){
     if(Number.isFinite(e.end_ms))live.outputTranscriptEndMs=Math.max(live.outputTranscriptEndMs??-1,e.end_ms);
     live.playback?.buffer.addTranscript(e,this.now());return;
    }
    if(formats.questionsComplete(live.run)&&live.focus?.waiting&&Number.isFinite(e.end_ms)&&e.end_ms<=live.answerWindow?.floorMs)return;
    live.spoken=(live.spoken+e.delta).slice(0,12000);
    if(formats.questionsComplete(live.run)&&live.focus&&!live.focus.readRequested)return;
    if(live.focus&&(live.focus.waiting||(!live.focus.hasStudentSpeech&&!live.processing)||live.answerWindow?.continuesQuestion(e))){
     live.questionSpoken=((live.questionSpoken||'')+e.delta).slice(0,4000);
     const currentQuestionEvidence=this.confirmQuestion(live);
     // Unrelated speech and a previous question's late tail are retained only
     // in the raw audit transcript. They cannot move this answer boundary or
     // replace the verified question that the student actually heard.
     if((!formats.questionsComplete(live.run)||currentQuestionEvidence)&&Number.isFinite(e.end_ms)&&e.end_ms>=0){
      live.questionOutputEndMs=Math.max(live.questionOutputEndMs??-1,e.end_ms);
      live.answerWindow?.question(e.end_ms);this.syncAnswer(live);
     }
     this.armQuestionUnmute(live);
    }
   }
   if(e.type==='session.delegation.created'&&e.delegation?.target==='client'&&!live.seen.has('delegation:'+e.delegation.id)){
    live.seen.add('delegation:'+e.delegation.id);
    if(formats.questionsComplete(live.run)&&typeof e.delegation.id==='string'&&e.delegation.id.length){
     // Official Live client-delegation contract: quiet thinking cancels the
     // automatic acknowledgment immediately. The application, not this stale
     // delegation, owns the later verified question on the session timeline.
     this.send(live,{type:'session.thinking.append',delegation_id:e.delegation.id,content:''});
     this.schedule(live,null,false);
    }else this.schedule(live,e.delegation.id,false);
   }
  }catch{void this.finish(live,'interrupted').catch(()=>{});}
 }
 schedule(live,id,manual){
  if(live.ending||live.processing||live.forcedTransition)return;
  if(formats.controlled(live.run)&&(!this.canAdvance(live)||!live.answer.trim()))return;
  // A transcript fragment is never itself a completed answer. Wait for explicit
  // delegation/user completion AND a quiet window, then verify with the backend.
  const pending={id,manual,focus:live.focus};live.pending=pending;clearTimeout(live.timer);
  live.timer=setTimeout(()=>{
   if(live.pending!==pending||live.focus!==pending.focus)return;
   live.pending=null;void this.advance(live,id,manual).catch(()=>this.finish(live,'interrupted').catch(()=>{}));
  },formats.controlled(live.run)?(manual?0:Math.max(0,formats.answerQuietMs(live.run)-(this.now()-Math.max(live.lastInput,live.lastVoice||0)))):LIMITS.quietMs);
 }
 snapshot(live,complete=false){
  const heard=live.focus?(formats.questionsComplete(live.run)?live.focus.verifiedQuestion:heardQuestion(live.questionSpoken)):'';
  return {...live.current,...(heard?{sourceQuestion:live.current.question,question:heard,heardQuestion:heard}:{}),...(formats.questionsComplete(live.run)?{completionPolicy:'questions_complete'}:{}),...(fixedVoice.fixed(live.run)?{testScenarioVersion:live.run.test_scenario_version,testElapsedSeconds:Math.max(0,((live.endedAt??this.now())-live.startedAt)/1000),fixedQuestionMatched:!!heard&&heard.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'')===live.current.expectedQuestion.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'')} :{}),answer:live.answer,spokenQuestion:live.spoken,
  transcriptSource:'live_sideband_unverified',complete,audioStartBytes:live.inputStart,
  audioEndBytes:live.recorder?.sizes.input||0,grade:null,score:null};}
 async save(live,turns=live.turns,currentQuestion=live.current.question){
  // Checkpoints cannot overtake a saved question boundary or the final answer.
  live.writeQueue=(live.writeQueue||Promise.resolve()).catch(()=>{}).then(()=>this.invoke('save',SERVER,{runId:live.run.id,turns,currentQuestion}));
  await live.writeQueue;
 }
 async advance(live,delegationId,manual=false){
  if(!this.canAdvance(live))return;
  if(live.ending||live.processing||live.forcedTransition||live.completed||!live.answer.trim())return;
  if((!manual&&live.lastAttemptVersion===live.version)||(!formats.questionsComplete(live.run)&&this.now()-live.lastAttemptAt<5000))return;
  if(fixedVoice.fixed(live.run))return this.advanceFixed(live,delegationId,manual);
  if(live.calls>=(formats.mixed(live.run)?480:12))return this.finish(live,'interrupted');
  if(!manual&&this.now()-Math.max(live.lastInput,live.lastVoice||0)<(formats.controlled(live.run)?formats.answerQuietMs(live.run):LIMITS.quietMs))return this.schedule(live,delegationId,false);
  live.processing=true;this.answerState(live,'processing');const version=live.version;
  const timing=this.preparation.enabledFor(live)?{type:'interview.turn-latency',answerEndedAt:Math.max(live.lastInput,live.lastVoice||0),processingStartedAt:this.now(),model:this.provider.followupModel||'configured'}:null;
  live.lastAttemptVersion=version;live.lastAttemptAt=this.now();
  try{
   // Re-check enrollment before another paid follow-up, even on an existing call.
   await this.invoke('get',live.actor,{runId:live.run.id});
   if(timing)timing.authorizationMs=Math.max(0,this.now()-timing.processingStartedAt);
   const history=live.turns.filter(t=>t.parentQuestionId===live.current.parentQuestionId)
    .map(t=>({kind:t.kind,question:t.question,answer:t.answer}));
   const asked=[...history.map(t=>t.question),live.current.question];
   const remainingFollowups=formats.remainingFollowups(live,this.now());
   const applicationEnd=live.actor.approvedPlayback===true&&formats.questionsComplete(live.run);
   const plan=timing?this.preparation.plan(live,this.snapshot(live,true)):null;
   let proposed;
   if(plan){
    const work=this.preparation.take(live,plan),result=await work.promise;
    if(result.error)throw result.error;
    proposed=result.value;Object.assign(timing,{preparedEarly:work.early,preparationMs:Math.max(0,work.finishedAt-work.startedAt),generationMs:Math.max(0,work.finishedAt-(work.generationStartedAt??work.startedAt))});
   }else{live.calls++;proposed=await this.provider.followup({question:live.current.question,originalQuestion:live.run.questions[live.index].prompt,
    answer:live.answer,asked,remainingFollowups,...(applicationEnd?{answerCompletionPolicy:'application_silence_2s'}:{}),...(formats.mixed(live.run)?{category:live.run.questions[live.index].category}:{}),...(live.actor.testApp===true?{history,testApp:true}:{})},{runId:live.run.id});
   }
   // Speech resumed during generation: discard the proposed follow-up.
   if(live.ending||version!==live.version)return;
   const judged=decision(proposed,plan?.context.answer||live.answer,plan?.context.asked||asked,plan?plan.context.remainingFollowups:live.actor.testApp===true?remainingFollowups:undefined);
   let result=judged;
   if(applicationEnd&&!judged.turnComplete){
    // The silence guard above and the version checks still own the boundary.
    // A semantic classifier cannot leave the same finished answer parked until
    // the ninety-second cap. Its rejected question is never used as a fallback.
    const key=live.index+':'+live.followups;
    live.repeatCounts??={};
    if(repeatRequest(live.answer)&&(live.repeatCounts[key]||0)<2){
     live.repeatCounts[key]=(live.repeatCounts[key]||0)+1;
     live.answer='';live.version++;live.inputStart=live.recorder.sizes.input;live.lastAttemptVersion=-1;
     this.ask(live,live.current.expectedQuestion||live.current.question);return;
    }
    result={...judged,turnComplete:true};
    this.preparation.report({type:'interview.turn_end',source:'application_silence',semanticWaitOverridden:true});
   }
   if(!result.turnComplete&&(!manual||live.actor.testApp===true)){this.answerState(live,'continue');if(formats.controlled(live.run))this.send(live,{type:'session.thinking.append',delegation_id:delegationId,content:'학생의 답변이 아직 끝나지 않았습니다. 말하지 말고 계속 경청하세요.'});else this.say(live,'아직 답변 중입니다. 새 질문을 하지 말고 계속 경청하세요.',delegationId);return;}
   const completed={...this.snapshot(live,true),...(applicationEnd?{completionReason:'silence',semanticCompletionAccepted:judged.turnComplete}:{})},mixed=formats.mixed(live.run);let next,index=live.index,followups=live.followups,supplementIndex=live.supplementIndex||0;
   if(!mixed||!formats.minimumReached(live,this.now())){
    if(plan?.supplemental){
     index=plan.index;followups=0;supplementIndex++;
     next={question:result.question,kind:'followup',parentQuestionId:live.run.questions[index].id,evidence:result.evidence,supplemental:true};
    }else if(!supplementIndex){
     if(result.ask&&remainingFollowups>0&&followups<formats.followupLimit(live)){followups++;next={question:result.question,kind:'followup',parentQuestionId:completed.parentQuestionId,evidence:result.evidence};}
     else{index++;followups=0;if(index<live.run.questions.length)next={question:live.run.questions[index].prompt,kind:'initial',parentQuestionId:live.run.questions[index].id};}
    }
    if(mixed&&!next&&!formats.questionsComplete(live.run)){
     // Revisit the five original topics in order, using actual prior answers as evidence.
     // Never finish merely because the planned question count has been exhausted.
     index=supplementIndex%live.run.questions.length;followups=0;
     const anchor=live.run.questions[index],all=[...live.turns,completed];
     const prior=all.filter(t=>t.parentQuestionId===anchor.id&&t.complete&&t.answer.trim()),source=prior.at(-1);
     if(!source)throw Error('invalid_evidence');
     live.calls++;
     const extra=await this.provider.followup({question:source.question,originalQuestion:anchor.prompt,answer:source.answer,
      asked:all.map(t=>t.question),remainingFollowups:1,history:prior.map(t=>({kind:t.kind,question:t.question,answer:t.answer})),
      testApp:true,category:anchor.category,supplemental:true},{runId:live.run.id});
     if(live.ending||version!==live.version)return;
     if(!formats.minimumReached(live,this.now())){
      const reviewed=decision(extra,source.answer,all.map(t=>t.question),1);
      if(!reviewed.turnComplete)throw Error('invalid_output');
      supplementIndex++;
      next={question:reviewed.question,kind:'followup',parentQuestionId:anchor.id,evidence:reviewed.evidence,supplemental:true};
     }
    }
   }
   const turns=[...live.turns,completed];
   // Persist the boundary before a next question can provide any extra context.
   const saveStartedAt=this.now();
   await this.save(live,turns,next?.question||'면접 종료');
   if(timing)timing.saveMs=Math.max(0,this.now()-saveStartedAt);
   if(live.ending)return;
   if(version!==live.version){await this.save(live,[...live.turns,this.snapshot(live,false)]);return;}
   if(next&&live.run.session_format==='focused12'&&formats.minimumReached(live,this.now())){
    next=undefined;await this.save(live,turns,'면접 종료');
    if(live.ending)return;
    if(version!==live.version){await this.save(live,[...live.turns,this.snapshot(live,false)]);return;}
   }
   const nextText=next&&formats.questionsComplete(live.run)?transitionText(live,next):null;
   live.lastError=null;
   this.consumeAnswer(live);
   live.turns=turns;live.answer='';live.spoken='';live.inputStart=live.recorder.sizes.input;live.index=index;live.followups=followups;live.supplementIndex=supplementIndex;
   if(!next){live.completed=true;if(live.run.session_format==='focused12')this.onState?.(live.run.id,{type:'interview.closing'});this.say(live,live.run.session_format==='focused12'?'수고하셨습니다.':(live.actor.testApp===true?'네, 감사합니다. ':'')+'모의면접을 마쳤습니다. 수고하셨습니다. 기록을 저장하겠습니다.',delegationId);
    this.closingTimer(live);return;}
   live.current=next;this.onQuestion?.(live.run.id,next.question,formats.progress(live));
   if(timing)Object.assign(timing,{requestedAt:this.now(),processingMs:Math.max(0,this.now()-timing.processingStartedAt)});
   this.ask(live,nextText||((live.actor.testApp===true?'네, 감사합니다. ':'다음 질문만 자연스럽게 말하고 답변을 기다리세요. 정답·힌트·평가를 덧붙이지 마세요. 질문: ')+next.question),delegationId,timing);
  }catch(e){
   this.preparation.invalidate(live);
   if(live.run.session_format==='focused12'&&(version!==live.version||live.completed||live.ending))return;
   if(['interview_budget_limit','interview_budget_unavailable'].includes(e.message)){live.lastError=e.message;await this.finish(live,'interrupted');return;}
   if(e.message==='not_enrolled'||e.message?.includes('"message":"not_enrolled"')){await this.finish(live,'interrupted');return;}
   if(live.narration){
    // Never leave a hidden answer-done button as the only recovery. Preserve
    // the finished answer, skip an unavailable/invalid follow-up, and ask the
    // next already selected main without fabricating evidence or retrying the
    // uncertain paid inference. Budget/enrollment failures remain fatal above.
    this.preparation.report({type:'interview.turn_end',source:'selected_main_recovery',followupUnavailable:true});
    return this.forceNext(live,'followup_unavailable');
   }
   // Keep the original answer on backend failure. No fabricated fallback question.
   live.lastError='followup_unavailable';this.answerState(live,'retry');this.say(live,'추가 질문을 준비하지 못했습니다. 잠시 후 답변 완료 버튼으로 다시 진행해 주세요.',delegationId);
  }finally{live.processing=false;}
 }
 async advanceFixed(live,delegationId,manual){
  if(!manual&&this.now()-Math.max(live.lastInput,live.lastVoice||0)<formats.answerQuietMs(live.run))return this.schedule(live,delegationId,false);
  live.processing=true;this.answerState(live,'processing');const version=live.version;
  live.lastAttemptVersion=version;live.lastAttemptAt=this.now();
  try{
   await this.invoke('get',live.actor,{runId:live.run.id});
   await this.invoke('fixed_test_authorize',live.actor,{runId:live.run.id});
   if(live.ending||version!==live.version)return;
   if(this.now()-live.startedAt>=1200000)return this.finish(live,'interrupted');
   const completed={...this.snapshot(live,true),completionReason:manual?'fixed_manual':'fixed_silence'};
   const turns=[...live.turns,completed],cursor=live.fixedCursor+1;
   let next=fixedVoice.step(cursor,(this.now()-live.startedAt)/1000,live.run);
   await this.save(live,turns,next?.question||'면접 종료');
   if(live.ending)return;
   if(version!==live.version){await this.save(live,[...live.turns,this.snapshot(live,false)]);return;}
   // DB latency may cross the minimum: never ask an unnecessary extra question.
   next=fixedVoice.step(cursor,(this.now()-live.startedAt)/1000,live.run);
   const nextText=next&&formats.questionsComplete(live.run)?transitionText(live,fixedVoice.current(next)):null;
   this.consumeAnswer(live);
   live.turns=turns;live.answer='';live.spoken='';live.inputStart=live.recorder.sizes.input;live.lastError=null;
   if(this.now()-live.startedAt>=1200000)return this.finish(live,'interrupted');
   if(!next){
    live.completed=true;this.onState?.(live.run.id,{type:'interview.closing'});this.say(live,'수고하셨습니다.',delegationId);
    this.closingTimer(live);return;
   }
   live.fixedCursor=cursor;live.index=next.mainIndex;live.followups=next.followupIndex;
   live.supplementIndex=next.supplemental?cursor-fixedVoice.basicsFor(live.run).length+1:0;
   live.current=fixedVoice.current(next);this.onQuestion?.(live.run.id,next.question,formats.progress(live));
   this.ask(live,nextText||('네, 알겠습니다. '+next.question),delegationId);
  }catch(error){
   if(live.ending||version!==live.version)return;
   if(['forbidden','not_enrolled'].some(code=>error.message===code||error.message?.includes('"message":"'+code+'"'))){await this.finish(live,'interrupted');return;}
   live.lastError='fixed_test_unavailable';this.answerState(live,'retry');
   // No generated/random fallback and no fabricated transcript.
  }finally{live.processing=false;}
 }
 async finish(live,state){
  if(live.finishPromise)return live.finishPromise;
  if(live.started&&!Number.isFinite(live.firstAudibleAt))this.playbackDiagnostic(live,'closed_before_first_playback');
  live.ending=true;live.narration?.close();this.cancelPlayback(live);live.endedAt=this.now();clearTimeout(live.timer);clearTimeout(live.unmuteTimer);
  if(!live.started)this.startupState(live,'closed_before_begin');
  else if(!Number.isFinite(live.firstAudibleAt))this.startupState(live,'closed_without_question_audio');
  this.preparation.invalidate(live);
  live.finishPromise=(async()=>{
   let confirmed=live.closed;
   if(!confirmed&&live.connection){
    const ack=new Promise(resolve=>{live.resolveClosed=()=>resolve(true);});
    try{this.send(live,{type:'session.close'});confirmed=await Promise.race([ack,new Promise(r=>{live.closeTimer=setTimeout(()=>r(false),5000);})]);}catch{}
    clearTimeout(live.closeTimer);
   }
   if(!confirmed&&live.providerId)try{confirmed=await this.provider.closeSession(live.providerId,{runId:live.run.id});}catch{}
   live.closed=confirmed;live.connection?.destroy();
   if(live.answer.trim())try{await this.save(live,[...live.turns,this.snapshot(live,false)]);}catch{}
   let recordingState='missing';live.recorder?.close();
   if(live.recorder?.sizes.input>0){recordingState='pending';try{await this.storage.upload(live.run.id,live.recorder.dir);recordingState='ready';}catch{}}
   // Failed upload stays in the private spool for the maintenance retry.
   await this.preparation.settle(live);
   await live.usageQueue;
   if(live.pendingUsage)try{await this.recordUsage(live.pendingUsage);live.pendingUsage=null;}catch{}
   await this.invoke('closed',SERVER,{runId:live.run.id,state:confirmed?state:'unknown',recordingState});
   if(recordingState==='ready'||!live.recorder?.sizes.input)this.cleanup(this.spool,live.run.id);
   this.sessions.delete(live.run.id);
  })();
  try{return await live.finishPromise;}catch(e){live.finishPromise=null;throw e;}
 }
 async tick(){
  if(this.sweeping)return;this.sweeping=true;
  try{
   for(const live of this.sessions.values()){
    await this.pulseFocused(live);
    if(formats.controlled(live.run)&&(live.completed||live.closingFocused)&&!live.ending)continue;
    if(live.ending||this.now()-live.heartbeat>LIMITS.heartbeatMs||this.now()>Date.parse(live.run.deadline))try{await this.finish(live,live.completed?'completed':'interrupted');}catch{this.maintenanceFailed=true;}
   }
   const {runs}=await this.invoke('sweep',SERVER,{});
   for(const run of runs){try{
    if(this.sessions.has(run.id))continue;
    if(['starting','active','closing','unknown'].includes(run.state)){
     // An unknown create without a provider ID requires operator reconciliation.
     if(!run.provider_id&&Date.parse(run.retain_until)>this.now())continue;
     if(run.provider_id){
     try{await this.provider.closeSession(run.provider_id,{runId:run.id});await this.invoke('closed',SERVER,{runId:run.id,state:'interrupted',recordingState:run.recording_state});}catch{continue;}
     run.state='interrupted';
     }
    }
    if(Date.parse(run.retain_until)<=this.now()){
     await this.storage.remove(run.id);removeSpool(this.spool,run.id);await this.invoke('purge',SERVER,{runId:run.id});
    }else if(run.recording_state==='pending'){
     if(recoverSpool(this.spool,run.id)){
      try{await this.storage.upload(run.id,path.join(this.spool,run.id));await this.invoke('closed',SERVER,{runId:run.id,state:run.state,recordingState:'ready'});removeSpool(this.spool,run.id);}catch{this.maintenanceFailed=true;}
     }else await this.invoke('closed',SERVER,{runId:run.id,state:run.state,recordingState:'missing'});
    }
   }catch{this.maintenanceFailed=true;}}
  }finally{this.sweeping=false;}
 }
}
module.exports={LiveEngine,SERVER};
