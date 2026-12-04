'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {fixture}=require('./helpers/interview-fixed-voice-db.cjs');
const actor={type:'student',id:'ip-b',testApp:true,mixed15:true,focused12:true,questionsComplete:true,noAnswerSeconds:4,jobFollowupLimit:1};
async function call(handler,body,headers={}){let status,data;await handler({method:'POST',headers:{host:'localhost',...headers},body},{setHeader(){},status(n){status=n;return this;},json(d){data=d;}});return{status,data};}
test('기타 is excluded only from new Live admission; named tracks, practice grants, old records and quota remain intact',async t=>{
 const oldId=randomUUID();
 const {db,invoke}=await fixture({beforeMigration:async(db,file)=>{
  if(file.endsWith('_interview_live_exclude_other_track.sql'))await db.query("insert into ip_live_runs(id,student_id,request_key,state,questions,turns,recording_state,result_report,retain_until) values($1,'ip-b',$2,'completed','[]','[]','missing','{\"preserved\":true}',now()+interval '1 day')",[oldId,randomUUID()]);
 }});t.after(()=>db.close());
 const mock=async(action,a=actor)=>(await db.query('select ip_mock_access_service($1,$2::jsonb,\'{}\') result',[action,JSON.stringify(a)])).rows[0].result;
 await db.exec("update ip_members set track='기타' where student_id='ip-b'");
 const quota=await invoke('quota',actor,{}),runCount=async()=>(await db.query('select count(*)::int n from ip_live_runs')).rows[0].n,before=await runCount();
 const old=(await invoke('get',actor,{runId:oldId})).run;
 await t.test('existing mock/practice authorization remains allowed while Live entry has a separate denial reason',async()=>{
  const access=await mock('mock_status');assert.equal(access.allowed,true);assert.equal(access.betaAllowed,true);assert.equal(access.liveAllowed,false);assert.equal(access.liveUnavailableReason,'track_not_supported');
  const beta=await mock('beta_status');assert.equal(beta.allowed,true);assert.equal(beta.liveAllowed,undefined);
  const previous=(await db.query('select ip_mock_access_service_before_live_tracks($1,$2::jsonb,\'{}\') result',['mock_status',JSON.stringify(actor)])).rows[0].result;
  const {liveAllowed,liveUnavailableReason,productionLiveAllowed,...rest}=access;assert.equal(productionLiveAllowed,false);assert.deepEqual(rest,previous);
  assert.equal((await db.query("select ip_track_matches('기타',array['구조']) allowed")).rows[0].allowed,true,'Question tagging and practice compatibility are not changed');
 });
 await t.test('ordinary and test-app legacy/mixed/focused reservations all fail before creating a run or charging an attempt',async()=>{
  for(const a of [{type:'student',id:'ip-b'},{type:'student',id:'ip-b',testApp:true},{...actor,focused12:false},{...actor}]){
   const ready=await invoke('ready',a,{});assert.equal(ready.ready,false);assert.equal(ready.reason,'track_not_supported');
   await assert.rejects(invoke('reserve',a,{requestKey:randomUUID(),track:'공채',studentId:'ip-a'}),/track_not_supported/);
  }
  assert.equal(await runCount(),before);assert.deepEqual(await invoke('quota',actor,{}),quota);
 });
 await t.test('all named member tracks keep the original readiness and access results',async()=>{
  for(const track of require('../lib/interview-tracks.json').filter(x=>x!=='기타')){
   await db.query("update ip_members set track=$1 where student_id='ip-a'",[track]);const a={...actor,id:'ip-a'};
   assert.equal((await mock('mock_status',a)).liveAllowed,true,track);
   const expected=(await db.query('select ip_live_service_before_track_admission($1,$2::jsonb,\'{}\') result',['ready',JSON.stringify(a)])).rows[0].result;
   assert.deepEqual(await invoke('ready',a,{}),expected,track);
  }
  await db.exec("update ip_members set track='공채' where student_id='ip-a'");
 });
 const requireMockAccess=async id=>{if(!(await mock('mock_status',{type:'student',id})).allowed)throw Error('forbidden');};
 const secret='s'.repeat(64),deps={requireMockAccess,config:{enabled:true,configured:true,transport:'vercel',secret,focused12:true},authenticateWeb:async()=>({id:'ip-b'}),invoke};
 await t.test('web and existing native tokens cannot obtain a start ticket, while list/get still work',async()=>{
  const web=require('../api/interview-live').createHandler(deps),headers={'x-interview-test-app':'1'};
  const ready=await call(web,{action:'ready',clientFormat:'focused12'},headers);assert.equal(ready.status,200);assert.equal(ready.data.ready,false);assert.equal(ready.data.reason,'track_not_supported');
  const body={action:'start',studentId:'ip-a',clientFormat:'focused12',requestKey:randomUUID(),sdp:'v=0 synthetic'};
  const start=await call(web,body,headers);assert.equal(start.status,403);assert.equal(start.data.error,'track_not_supported');assert.equal(start.data.ticket,undefined);
  assert.equal((await call(web,{action:'list'},headers)).status,200);assert.equal((await call(web,{action:'get',runId:oldId},headers)).status,200);
  const native=require('../api/interview-native').createHandler({enabled:true,secret,requireMockAccess,live:deps});
  const token=require('../lib/interview-native-auth').issue('ip-b',secret);delete body.studentId;
  const response=await call(native,{action:'command',command:body},{...headers,authorization:'Bearer '+token});assert.equal(response.status,403);assert.equal(response.data.error,'track_not_supported');
 });
 await t.test('an old signed socket path is also blocked by reservation before provider creation',async()=>{
  let paid=0;const engine=new(require('../lib/interview-live-engine').LiveEngine)({invoke,provider:{create:async()=>{paid++;throw Error('unexpected paid call');}},cleanup(){}});
  await assert.rejects(engine.start(actor,{requestKey:randomUUID(),sdp:'v=0 synthetic'}),/track_not_supported/);assert.equal(paid,0);
  assert.equal(await runCount(),before);assert.deepEqual(await invoke('quota',actor,{}),quota);assert.deepEqual((await invoke('get',actor,{runId:oldId})).run,old);
 });
 await t.test('private RPC ACL and ownership remain enforced',async()=>{
  await assert.rejects(invoke('get',{...actor,id:'ip-a'},{runId:oldId}),/forbidden|not_found/);
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(mock('mock_status'),/permission denied/);await assert.rejects(invoke('ready',actor,{}),/permission denied/);await db.exec('reset role');}
 });
});
