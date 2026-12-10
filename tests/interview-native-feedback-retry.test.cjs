'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const auth=require('../lib/interview-native-auth');
const {createHandler}=require('../api/interview-native');

const secret='native-feedback-retry-test-secret-only-'.repeat(2);
const own='a1111111-1111-4111-8111-111111111111',foreign='b2222222-2222-4222-8222-222222222222';
const key='d4444444-4444-4444-8444-444444444444';
let externalCalls=0;
const originalFetch=global.fetch;
test.before(()=>{global.fetch=async()=>{externalCalls++;throw Error('External requests are forbidden in this regression');};});
test.afterEach(()=>assert.equal(externalCalls,0,'No model, database or external HTTP requests are allowed'));
test.after(()=>{global.fetch=originalFetch;});

function fixture({openaiReportsEnabled=true,cliEnabled=false,enabled=true}={}){
 const gets=[],requests=[],reads=[],access=[],retryResults=new Map();
 const records=new Map([[own,{id:own,student_id:'owner-a',state:'completed'}],[foreign,{id:foreign,student_id:'owner-b',state:'completed'}]]);
 let queueCalls=0;
 const reports={request:async(actor,run,options)=>{
  requests.push({actor,run,options});assert.equal(actor.id,run.student_id);
  if(options?.retryKey){
   if(!retryResults.has(options.retryKey))retryResults.set(options.retryKey,{state:'running',stage:'preparing',retryCount:1});
   return retryResults.get(options.retryKey);
  }
  return {state:'running',stage:'preparing',retryCount:0};
 },get:async(actor,runId)=>{reads.push({actor,runId});return {state:'unknown',stage:'attention',retryAvailable:true,retryCount:0};}};
 const handler=createHandler({enabled,secret,invoke:async()=>assert.fail('Native launch/exchange is not part of these command tests'),
  requireMockAccess:async id=>{access.push(id);if(!['owner-a','owner-b'].includes(id))throw Error('not_enrolled');},
  live:{config:{enabled:true,configured:true,transport:'vercel'},cliEnabled,openaiReportsEnabled,reports:()=>reports,
   authenticateWeb:async()=>assert.fail('The native bearer, not a portal identity, must be used'),previewAllowed:()=>false,
   queue:()=>({enqueue:async()=>{queueCalls++;assert.fail('A retry must not fall through to the CLI queue');},get:async()=>{queueCalls++;return null;}}),
   invoke:async(action,actor,body)=>{
    gets.push({action,actor,body});assert.equal(action,'get');
    const run=records.get(body.runId);if(!run)throw Error('not_found');
    if(run.student_id!==actor.id)throw Error('forbidden');
    return {ok:true,run};
   },fetchImpl:async()=>{externalCalls++;assert.fail('No provider request belongs in a native routing test');}}});
 async function call(command,{token=auth.issue('owner-a',secret),testApp=true,outer={}}={}){
  let status,data;
  await handler({method:'POST',headers:{host:'localhost',origin:'http://localhost',...(token?{authorization:'Bearer '+token}:{}),...(testApp?{'x-interview-test-app':'1'}:{})},body:{action:'command',command,...outer}},
   {setHeader(){},status(value){status=value;return this;},json(value){data=value;}});
  return {status,data};
 }
 return {call,gets,requests,reads,access,get queueCalls(){return queueCalls;}};
}

test('native bearer retry reaches the Live report service for the authenticated owner',async()=>{
 const f=fixture(),result=await f.call({action:'analysis_retry',runId:own,requestKey:key});
 assert.equal(result.status,200);assert.equal(result.data.ok,true);assert.equal(result.data.processing.state,'running');
 assert.equal(f.gets.length,1);assert.equal(f.gets[0].actor.id,'owner-a');assert.equal(f.gets[0].actor.type,'student');
 assert.deepEqual(f.requests[0].options,{retryKey:key});assert.equal(f.requests[0].run.id,own);
});

test('native retry retains the Live UUID and field validation before any report request',async()=>{
 const f=fixture();
 for(const command of [{action:'analysis_retry',runId:own},{action:'analysis_retry',runId:own,requestKey:'not-a-uuid'},
  {action:'analysis_retry',runId:'not-a-run',requestKey:key},{action:'analysis_retry',runId:own,requestKey:true},
  {action:'analysis_retry',runId:own,requestKey:key,force:true}]){
  const result=await f.call(command);assert.equal(result.status,400);assert.equal(result.data.error,'invalid_request');
 }
 assert.equal(f.gets.length,0);assert.equal(f.requests.length,0);
});

test('another students record cannot reach the retry report service',async()=>{
 const f=fixture();
 assert.equal((await f.call({action:'analysis_retry',runId:foreign,requestKey:key})).status,403);
 assert.equal((await f.call({action:'analysis_retry',runId:own,requestKey:key},{token:auth.issue('owner-b',secret)})).status,403);
 assert.equal(f.requests.length,0);assert.deepEqual(f.gets.map(g=>g.actor.id),['owner-a','owner-b']);
});

test('a missing record cannot create a retry job',async()=>{
 const f=fixture(),result=await f.call({action:'analysis_retry',runId:'c3333333-3333-4333-8333-333333333333',requestKey:key});
 assert.equal(result.status,404);assert.equal(f.requests.length,0);
});

test('normal analysis request and status reads remain available for both native client types',async()=>{
 for(const testApp of [false,true]){
  const f=fixture();
  assert.equal((await f.call({action:'analysis_request',runId:own},{testApp})).status,200);
  assert.equal((await f.call({action:'analysis_get',runId:own},{testApp})).status,200);
  assert.equal(f.requests.length,1);assert.equal(f.requests[0].options,undefined);assert.equal(f.reads.length,1);
  assert.equal(f.requests[0].actor.id,'owner-a');assert.equal(f.reads[0].runId,own);
  assert.equal(f.requests[0].actor.testApp===true,testApp);
 }
});

test('duplicate retry commands forward the same idempotency key unchanged',async()=>{
 const f=fixture(),command={action:'analysis_retry',runId:own,requestKey:key};
 const first=await f.call(command),second=await f.call(command);
 assert.equal(first.status,200);assert.equal(second.status,200);assert.deepEqual(first.data.processing,second.data.processing);
 assert.deepEqual(f.requests.map(r=>r.options.retryKey),[key,key]);
});

test('forged identities and administrator commands remain forbidden at the native bridge',async()=>{
 const f=fixture();
 for(const command of [{action:'analysis_retry',runId:own,requestKey:key,studentId:'owner-b'},
  {action:'analysis_retry',runId:own,requestKey:key,deviceToken:'forged'},{action:'admin_get',runId:own},{action:'admin_list'}]){
  assert.equal((await f.call(command)).status,403);
 }
 assert.equal((await f.call({action:'analysis_retry',runId:own,requestKey:key},{outer:{studentId:'owner-b'}})).status,400);
 assert.equal(f.gets.length,0);assert.equal(f.requests.length,0);
});

test('missing forged expired and practice bearer tokens cannot retry feedback',async()=>{
 const f=fixture();
 for(const token of [null,'not-a-token',auth.issue('owner-a',secret)+'x',auth.issue('owner-a','different-test-secret-'.repeat(3)),
  auth.issue('owner-a',secret,Date.now()-1800001),auth.issuePractice('owner-a',secret)]){
  const result=await f.call({action:'analysis_retry',runId:own,requestKey:key},{token});
  assert.equal(result.status,401);assert.equal(result.data.error,'unauthorized');
 }
 assert.equal(f.gets.length,0);assert.equal(f.requests.length,0);
});

test('retry does not bypass disabled report backends or fall through to the CLI queue',async()=>{
 for(const cliEnabled of [false,true]){
  const f=fixture({openaiReportsEnabled:false,cliEnabled}),result=await f.call({action:'analysis_retry',runId:own,requestKey:key});
  assert.equal(result.status,409);assert.equal(result.data.error,'automation_disabled');
  assert.equal(f.requests.length,0);assert.equal(f.queueCalls,0);
 }
});

test('the native feature switch still blocks retry before delegation',async()=>{
 const f=fixture({enabled:false}),result=await f.call({action:'analysis_retry',runId:own,requestKey:key});
 assert.equal(result.status,409);assert.equal(result.data.error,'automation_disabled');assert.equal(f.gets.length,0);assert.equal(f.requests.length,0);
});
