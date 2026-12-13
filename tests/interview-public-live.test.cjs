'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {fixture}=require('./helpers/interview-fixed-voice-db.cjs');
const {createHandler}=require('../api/interview-live'),{read}=require('../lib/interview-live-ticket');
const secret='p'.repeat(64),offer='v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
const actor={type:'student',id:'ip-b',testApp:true,publicLive:true,focused12:true,mixed15:true,questionsComplete:true,noAnswerSeconds:4,jobFollowupLimit:1,aiDataConsent:true};
async function call(handler,body,headers={}){let status,data;await handler({method:'POST',headers:{host:'localhost',...headers},body},{setHeader(){},status(n){status=n;return this;},json(value){data=value;}});return{status,data};}
test('public Live uses paid enrollment, keeps QA separate and persists consent without changing quota/history',async t=>{
 const {db,invoke}=await fixture();t.after(()=>db.close());
 await db.exec("update ip_members set mock_test_enabled=false where student_id='ip-b'");
 const access=async id=>(await db.query("select ip_mock_access_service('mock_status',$1::jsonb,'{}') result",[JSON.stringify({type:'student',id})])).rows[0].result;
 const beforeCount=(await db.query('select count(*)::int n from ip_live_runs')).rows[0].n;
 await t.test('enrolled non-QA student receives only public Live eligibility',async()=>{
  const status=await access('ip-b');assert.equal(status.allowed,false);assert.equal(status.betaAllowed,true);assert.equal(status.liveAllowed,false);assert.equal(status.productionLiveAllowed,true);
  assert.equal((await invoke('ready',actor)).ready,true);
  assert.equal((await invoke('fixed_test_available',{...actor,fixedVoiceTest:'fixed-voice-v1'})).available,false);
 });
 await t.test('reserve requires explicit consent before a row or debit can be created',async()=>{
  const a={...actor};delete a.aiDataConsent;await assert.rejects(invoke('reserve',a,{requestKey:randomUUID()}),/ai_consent_required/);
  assert.equal((await db.query('select count(*)::int n from ip_live_runs')).rows[0].n,beforeCount);
 });
 await t.test('an enrolled 기타 student can start public Live with the current question pool and consent',async()=>{
  await db.exec(`begin;
   update ip_members set track='기타' where student_id='ip-b';
   insert into ip_questions(id,prompt,category,status,tracks) values
    ('other-live-j1','안전 조치는 어떻게 하시겠습니까?','job','published',array['구조']),
    ('other-live-j2','현장 위험을 어떻게 판단하시겠습니까?','job','published',array['구조']),
    ('other-live-j3','현장을 어떻게 통제하시겠습니까?','job','published',array['구조']),
    ('other-live-p1','협업 경험을 말씀해주세요.','personality','published','{}'),
    ('other-live-p2','책임감을 발휘한 경험을 말씀해주세요.','personality','published','{}');`);
  try {
   const status=await access('ip-b');
   assert.equal(status.productionLiveAllowed,true);
   assert.equal(status.allowed,false);
   assert.equal((await invoke('ready',actor)).ready,true);
   await db.exec('savepoint consent_check');
   await assert.rejects(invoke('reserve',{...actor,aiDataConsent:false},{requestKey:randomUUID()}),/ai_consent_required/);
   await db.exec('rollback to savepoint consent_check');
   const {run}=await invoke('reserve',actor,{requestKey:randomUUID()});
   assert.equal(run.ai_data_consent_version,'20261204-v1');
   assert.deepEqual(run.questions.map(q=>q.category).sort(),['job','job','job','personality','personality']);
  } finally { await db.exec('rollback'); }
 });
 await t.test('expired, disabled, terminated and aptitude-only enrollment cannot reserve',async()=>{
  for(const change of ["expires_on='2000-01-01'","enabled=false","access_product='aptitude_only'"]){
   await db.exec('begin');await db.exec('update ip_members set '+change+" where student_id='ip-b'");assert.equal((await access('ip-b')).productionLiveAllowed,false);await assert.rejects(invoke('reserve',actor,{requestKey:randomUUID()}),/forbidden|not_enrolled/);await db.exec('rollback');
  }
  await db.exec("begin; insert into ip_member_access(student_id,scope) values('ip-b','interview')");assert.equal((await access('ip-b')).productionLiveAllowed,false);await assert.rejects(invoke('reserve',actor,{requestKey:randomUUID()}),/forbidden|not_enrolled/);await db.exec('rollback');
 });
 const requireAccess=async(id,practiceOnly)=>{const a=await access(id);if((practiceOnly?a.betaAllowed:a.allowed)!==true)throw Error('forbidden');};
 const deps={config:{enabled:true,configured:true,transport:'vercel',secret,focused12:true,fixedVoice:true,approvedPlaybackConfigured:true},requireMockAccess:id=>requireAccess(id,false),requirePublicAccess:id=>requireAccess(id,true),authenticateWeb:async()=>({id:'ip-b'}),authenticateDevice:async()=>({id:'ip-b'}),previewAllowed:()=>false,fixedVoiceAllowed:()=>true,narrationReady:async()=>true,invoke};
 const handler=createHandler(deps),headers={'x-interview-live-app':'1'};
 const start={action:'start',requestKey:randomUUID(),sdp:offer,clientFormat:'focused12',playbackProtocol:'approved-pcm-v1',aiDataConsent:true};
 await t.test('public start signs the owner, public route, approved playback and one job probe',async()=>{
  const result=await call(handler,start,headers);assert.equal(result.status,200);const signed=read(result.data.ticket,offer,secret).actor;
  assert.equal(signed.id,'ip-b');assert.equal(signed.publicLive,true);assert.equal(signed.approvedPlayback,true);assert.equal(signed.jobFollowupLimit,1);assert.equal(signed.aiDataConsent,true);
 });
 await t.test('ordinary enrolled students cannot use the old QA header or fixed mode',async()=>{
  assert.equal((await call(handler,start,{'x-interview-test-app':'1'})).status,403);
  assert.equal((await call(handler,{...start,clientFormat:'mixed15',testScenario:'fixed-voice-v1'},headers)).status,403);
  const ready=await call(handler,{action:'ready',clientFormat:'focused12'},headers);assert.equal(ready.status,200);assert.equal(ready.data.availableTestScenarios,undefined);
 });
 await t.test('missing consent and missing approved playback cannot obtain a ticket',async()=>{
  const a={...start};delete a.aiDataConsent;assert.equal((await call(handler,a,headers)).data.error,'ai_consent_required');
  const b={...start};delete b.playbackProtocol;assert.equal((await call(handler,b,headers)).data.error,'approved_playback_media_unavailable');
  assert.equal((await call(handler,{...start,publicLive:true},headers)).status,400);
 });
 await t.test('authenticated legacy student devices work without joining the preview allowlist',async()=>{
  const h=createHandler({...deps,authenticateWeb:async()=>null});const r=await call(h,{...start,studentId:'ip-b',deviceToken:'synthetic'},headers);assert.equal(r.status,200);
  assert.equal((await call(h,{...start,studentId:'ip-b',deviceToken:'synthetic'},{'x-interview-test-app':'1'})).status,403);
 });
 await t.test('new public reservation stores consent and category limits and keeps prior records readable',async()=>{
  const quota=await invoke('quota',actor),{run}=await invoke('reserve',actor,{requestKey:randomUUID()});assert.equal(run.ai_data_consent_version,'20261204-v1');assert(run.ai_data_consent_at);assert.equal(run.job_followup_limit,1);
  for(const expression of ["ai_data_consent_at=null","ai_data_consent_version=null"]){await db.exec('begin');await assert.rejects(db.exec('update ip_live_runs set '+expression+" where id='"+run.id+"'"),/ip_live_ai_consent_pair/);await db.exec('rollback');}assert.equal(run.questions.length,5);
  assert.deepEqual(run.questions.map(q=>q.category),['job','job','job','personality','personality']);assert.deepEqual(await invoke('quota',actor),quota);
  await invoke('closed',{type:'server',id:'test'},{runId:run.id,state:'interrupted',recordingState:'missing'});
  await db.exec("update ip_members set track='기타' where student_id='ip-b'");assert.equal((await invoke('get',actor,{runId:run.id})).run.id,run.id);await db.exec("update ip_members set track='공채' where student_id='ip-b'");
  await assert.rejects(invoke('get',{...actor,id:'ip-a'},{runId:run.id}),/forbidden|not_found/);
 });
 await t.test('browser roles cannot call the private admission services',async()=>{
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(invoke('ready',actor),/permission denied/);await db.exec('reset role');}
 });
});
test('isolated narration keeps the private tester restriction and permits authenticated public routes',()=>{
 const reader=require('../lib/interview-question-reader.cjs'),env={INTERVIEW_QUESTION_NARRATION:'isolated',INTERVIEW_QUESTION_NARRATION_TESTERS:'private-tester'};
 assert.equal(reader.enabledFor({id:'ordinary',testApp:true,approvedPlayback:true},env),false);
 assert.equal(reader.enabledFor({id:'ordinary',testApp:true,publicLive:true,approvedPlayback:true},env),true);
 assert.equal(reader.enabledFor({id:'ordinary',publicLive:true,approvedPlayback:true},env),false);
});
