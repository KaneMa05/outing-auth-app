'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createHandler,validate}=require('../api/interview-live');
const {read}=require('../lib/interview-live-ticket');
const secret='s'.repeat(64),offer='v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
function fixture({verificationReady=true,narrationReady,budgetStatus,onList}={}){
 const calls=[];
 const handler=createHandler({narrationReady,budgetStatus,config:{enabled:true,configured:true,transport:'vercel',secret,focused12:true,fixedVoice:false,approvedPlaybackConfigured:verificationReady},
  authenticateWeb:async()=>({id:'ip-a'}),requireMockAccess:async()=>{},fixedVoiceAllowed:()=>false,
  invoke:async(action,actor)=>{calls.push({action,actor});if(action==='list')await onList?.();return action==='list'?{runs:[]}:{ok:true,ready:true,totalLimit:10,usedTotal:0,remainingTotal:10};}});
 return {calls,async call(body,{testApp=true}={}){let status,data;await handler({method:'POST',headers:{host:'localhost',origin:'http://localhost',...(testApp?{'x-interview-test-app':'1'}:{})},body},{setHeader(){},status(n){status=n;return this;},json(v){data=v;}});return {status,data};}};
}
test('approved playback capability is owner-signed and negotiated only on test app scoped calls',async()=>{
 const f=fixture(),requestKey=randomUUID();
 const result=await f.call({action:'start',requestKey,sdp:offer,clientFormat:'focused12',playbackProtocol:'approved-pcm-v1'});
 assert.equal(result.status,200);assert.equal(result.data.playbackProtocol,'approved-pcm-v1');
 const ticket=read(result.data.ticket,offer,secret);
 assert.equal(ticket.actor.id,'ip-a');assert.equal(ticket.actor.approvedPlayback,true);assert.equal(ticket.actor.questionsComplete,true);
 const old=await f.call({action:'start',requestKey:randomUUID(),sdp:'v=0 legacy',clientFormat:'focused12'});
 assert.equal(old.status,200);assert.equal(old.data.playbackProtocol,undefined);
 assert.equal(read(old.data.ticket,'v=0 legacy',secret).actor.approvedPlayback,undefined);
});
test('wrong or omitted capability never silently becomes a safe audio session',async()=>{
 const f=fixture();
 assert.equal((await f.call({action:'start',requestKey:randomUUID(),sdp:offer,clientFormat:'focused12',playbackProtocol:'approved-pcm-v1'},{testApp:false})).status,403);
 assert.equal((await f.call({action:'start',requestKey:randomUUID(),sdp:offer.replace('sendrecv','sendonly'),clientFormat:'focused12',playbackProtocol:'approved-pcm-v1'})).data.error,'approved_playback_media_unavailable');
 assert.equal((await f.call({action:'start',requestKey:randomUUID(),sdp:offer,playbackProtocol:'approved-pcm-v1'})).status,403);
 assert.throws(()=>validate({action:'start',requestKey:randomUUID(),sdp:offer,playbackProtocol:'unknown'}),/invalid_request/);
});
test('ready advertises approved playback only for eligible test-app focused sessions',async()=>{
 const f=fixture();const ready=await f.call({action:'ready',clientFormat:'focused12'});
 assert.deepEqual(ready.data.availablePlaybackProtocols,['approved-pcm-v1']);
 const normal=await f.call({action:'ready',clientFormat:'focused12'},{testApp:false});
 assert.equal(normal.data.availablePlaybackProtocols,undefined);
});
test('playback acknowledgments validate ids and cannot be replayed through stateless HTTP',async()=>{
 const f=fixture(),runId=randomUUID(),utteranceId=randomUUID();
 for(const action of ['playback_started','playback_finished','playback_failed']){
  assert.doesNotThrow(()=>validate({action,runId,utteranceId}));
  assert.throws(()=>validate({action,runId,utteranceId:'stale'}),/invalid_request/);
  assert.equal((await f.call({action,runId,utteranceId})).data.error,'session_expired');
 }
});

test('missing verification configuration is advertised before start and cannot create a paid voice session',async()=>{
 const f=fixture({verificationReady:false}),ready=await f.call({action:'ready',clientFormat:'focused12'});assert.equal(ready.data.availablePlaybackProtocols,undefined);
 const start=await f.call({action:'start',requestKey:randomUUID(),sdp:offer,clientFormat:'focused12',playbackProtocol:'approved-pcm-v1'});
 assert.equal(start.data.error,'automation_disabled');assert(!f.calls.some(x=>x.action==='reserve'));
});
test('unavailable narrator cannot start a paid approved call and preserves legacy readiness',async()=>{
 const f=fixture({narrationReady:async()=>false}),ready=await f.call({action:'ready',clientFormat:'focused12'});
 assert.equal(ready.data.ready,true);assert.equal(ready.data.availablePlaybackProtocols,undefined);
 const start=await f.call({action:'start',requestKey:randomUUID(),sdp:offer,clientFormat:'focused12',playbackProtocol:'approved-pcm-v1'});
 assert.equal(start.data.error,'automation_disabled');assert(!f.calls.some(x=>x.action==='reserve'));
 const legacy=await f.call({action:'start',requestKey:randomUUID(),sdp:'v=0 legacy',clientFormat:'focused12'});assert.equal(legacy.status,200);
});

test('approved startup overlaps independent read checks and issues no ticket until all checks pass',async()=>{
 const seen=[],releases={};
 const gate=name=>new Promise(resolve=>{releases[name]=resolve;seen.push(name);});
 const f=fixture({narrationReady:()=>gate('narration'),budgetStatus:()=>gate('budget'),onList:()=>gate('history')});
 let settled=false;const work=f.call({action:'start',requestKey:randomUUID(),sdp:offer,clientFormat:'focused12',playbackProtocol:'approved-pcm-v1'}).then(v=>{settled=true;return v;});
 await new Promise(resolve=>setImmediate(resolve));assert.deepEqual([...seen].sort(),['budget','history','narration']);assert.equal(settled,false);
 releases.narration(true);releases.budget({blocked:false,remainingUsd:100});await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
 releases.history();const result=await work;assert.equal(result.status,200);assert(result.data.ticket);assert(!f.calls.some(c=>['reserve','consume_attempt'].includes(c.action)));
});
test('overlapping read checks retain narrator and budget failure precedence without a paid start',async()=>{
 const blocked=fixture({narrationReady:async()=>true,budgetStatus:async()=>({blocked:true,remainingUsd:0})});
 const first=await blocked.call({action:'start',requestKey:randomUUID(),sdp:offer,clientFormat:'focused12',playbackProtocol:'approved-pcm-v1'});assert.equal(first.data.error,'interview_budget_limit');assert.equal(first.data.ticket,undefined);
 const denied=fixture({narrationReady:async()=>false,budgetStatus:async()=>{throw Error('unavailable');}});
 const second=await denied.call({action:'start',requestKey:randomUUID(),sdp:offer,clientFormat:'focused12',playbackProtocol:'approved-pcm-v1'});assert.equal(second.data.error,'automation_disabled');assert.equal(second.data.ticket,undefined);
});

test('an all-unanswered completed test interview returns a stable final result on get/request/repeated reads without a paid report job',async()=>{
 const run={id:randomUUID(),state:'completed',session_format:'focused12',completion_policy:'questions_complete',recording_state:'missing',turns:[{question:'질문입니까?',answer:'',complete:true,completionReason:'no_answer'}]};
 let reportCalls=0;
 const handler=createHandler({config:{enabled:true,configured:true,transport:'vercel',fixedVoice:false},openaiReportsEnabled:true,
  authenticateWeb:async()=>({id:'empty-owner'}),requireMockAccess:async()=>{},fixedVoiceAllowed:()=>false,
  invoke:async(action,actor)=>{assert.equal(action,'get');assert.equal(actor.id,'empty-owner');return{ok:true,run};},
  reports:()=>{reportCalls++;throw Error('No paid report may be created for an empty answer');}});
 const call=async action=>{let status,data;await handler({method:'POST',headers:{host:'localhost',origin:'http://localhost','x-interview-test-app':'1'},body:{action,runId:run.id,...(action==='analysis_retry'?{requestKey:randomUUID()}:{})}},{setHeader(){},status(n){status=n;return this;},json(v){data=v;}});assert.equal(status,200);return data;};
 const record=await call('get');assert.equal(record.analysisEnabled,true);assert.equal(record.processing.state,'completed');assert.equal(record.processing.report.completedAnswers,0);assert.equal(record.processing.report.grade,null);assert.equal(record.processing.report.score,null);
 for(const action of ['analysis_request','analysis_get','analysis_get','analysis_retry'])assert.deepEqual((await call(action)).processing,record.processing);
 assert.equal(reportCalls,0);
});
test('empty-result handling does not change ordinary, active, historical or genuinely answered interviews',()=>{
 const {emptyFeedback}=require('../lib/interview-live-empty-feedback.cjs'),actor={testApp:true},run={id:randomUUID(),state:'completed',session_format:'focused12',completion_policy:'questions_complete',turns:[{answer:''}]};
 assert(emptyFeedback(actor,run));assert.equal(emptyFeedback({testApp:false},run),null);
 for(const variant of [{...run,state:'active'},{...run,completion_policy:null},{...run,turns:[{answer:'실제 답변입니다.'}]},{...run,turns:[{answer:3}]}])assert.equal(emptyFeedback(actor,variant),null);
 assert.equal(emptyFeedback(actor,{...run,state:'interrupted',turns:[]}).report.interrupted,true);
});
test('empty-result optimization still requires successful owner lookup before exposing any result',async()=>{
 const handler=createHandler({config:{enabled:true,configured:true,transport:'vercel',fixedVoice:false},openaiReportsEnabled:true,
  authenticateWeb:async()=>({id:'wrong-owner'}),requireMockAccess:async()=>{},fixedVoiceAllowed:()=>false,
  invoke:async()=>{throw Error('not_found');},reports:()=>{throw Error('must_not_start');}});
 let status,data;await handler({method:'POST',headers:{host:'localhost',origin:'http://localhost','x-interview-test-app':'1'},body:{action:'analysis_get',runId:randomUUID()}},{setHeader(){},status(n){status=n;return this;},json(v){data=v;}});
 assert.equal(status,404);assert.equal(data.processing,undefined);
});
