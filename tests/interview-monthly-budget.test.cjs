'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {fixture}=require('./helpers/interview-monthly-budget-fixture.cjs');
const monthly=require('../lib/interview-monthly-budget.cjs');
const {backendEvent,voiceEvent}=require('../lib/interview-live-usage');
const pending=(runId,prefix='backend')=>({...backendEvent(runId,prefix+':'+randomUUID(),'gpt-6.1-sol',null),usage:{requestBytes:1500,maxOutputTokens:prefix==='report'?4500:1800}});
async function setup(t){const f=await fixture();t.after(()=>f.db.close());await f.migrate();return f;}
test('shared $200 cap atomically admits only one concurrent practice/live reservation at boundary; settles once',async t=>{
 const f=await setup(t);await f.db.exec("insert into ip_interview_budget_adjustments(usd,note) values(199.5,'test boundary');");
 const a={scope:'practice',id:f.id,token:f.token,event:pending(undefined,'report'),reserveUsd:.4},b={scope:'live',event:pending(f.runId),reserveUsd:.4};
 const results=await Promise.all([f.invoke('reserve',a),f.invoke('reserve',b)]);assert.equal(results.filter(x=>x.allowed).length,1);
 const accepted=results[0].allowed?a:b;assert.equal((await f.invoke('reserve',accepted)).allowed,false);
 await f.invoke('settle',{...accepted,event:{...accepted.event,status:'reported',usd:.1}});
 await f.invoke('settle',{...accepted,event:{...accepted.event,status:'reported',usd:0}});
 assert.equal((await f.invoke('status')).usedAndReservedUsd,199.6);
 const next={...b,event:pending(f.runId)};assert.equal((await f.invoke('reserve',next)).allowed,true);
});
test('rollover excludes settled previous-month spend, carries unknown calls, and accepts late settlement after cleanup',async t=>{
 const f=await setup(t),event=pending(f.runId),body={scope:'live',event,reserveUsd:.2};
 await f.invoke('reserve',body);await f.db.exec("update ip_interview_cost_events set created_at=now()-interval '2 months';delete from ip_live_runs;");
 assert.equal((await f.invoke('status')).usedAndReservedUsd,.2);
 await f.invoke('settle',{...body,event:{...event,status:'reported',usd:.1}});
 assert.equal((await f.invoke('status')).usedAndReservedUsd,0);
 await f.db.exec(require('node:fs').readFileSync('scripts/sql/interview-monthly-budget-review.sql','utf8'));
 const status=await f.invoke('status');assert.equal(status.limitUsd,200);assert.equal(new Date(status.resetAt).getUTCHours(),15);
});
test('unknown/estimated usage cannot release reservations; overrun stops all new kinds; access and leases fail closed',async t=>{
 const f=await setup(t),event=voiceEvent(f.runId,'gpt-live-1',null),b={scope:'live',event,reserveUsd:1.2};
 await f.invoke('reserve',b);await f.invoke('settle',{...b,event:voiceEvent(f.runId,'gpt-live-1',15)});
 assert.equal((await f.invoke('status')).usedAndReservedUsd,1.2);
 await f.invoke('settle',{...b,event:voiceEvent(f.runId,'gpt-live-1',1500,true)});
 assert.equal((await f.invoke('status')).blocked,true);
 assert.equal((await f.invoke('reserve',{scope:'practice',id:f.id,token:f.token,event:pending(undefined,'report'),reserveUsd:.1})).allowed,false);
 await assert.rejects(f.invoke('status',{}, {type:'student'}),/forbidden/);
 await assert.rejects(f.invoke('reserve',{scope:'practice',id:f.id,token:randomUUID(),event:pending(undefined,'report'),reserveUsd:.1}),/lease_lost/);
 for(const role of ['anon','authenticated']){await f.db.exec('set role '+role);await assert.rejects(f.db.exec('select * from ip_interview_cost_events'),/permission denied/);await assert.rejects(f.invoke('status'),/permission denied/);await f.db.exec('reset role');}
});
test('practice, voice, followups and report share SQL guard before real provider network; uncertain response never frees budget',async t=>{
 const f=await setup(t),events=[],onUsage=monthly.createLiveUsage({invoke:f.invoke,record:async e=>events.push(e)});let calls=0;
 const provider=require('../lib/interview-live-provider').createProvider({key:'fake',onUsage,fetchImpl:async()=>{calls++;throw Error('network_lost');}});
 await assert.rejects(provider.followup({answer:'answer'},{runId:f.runId}),/network_lost/);
 assert.equal(calls,1);assert((await f.invoke('status')).usedAndReservedUsd>0);
 await f.db.exec('update ip_interview_budget_settings set monthly_usd=0');
 await assert.rejects(provider.create('v=0','noeul',{runId:f.runId}),/interview_budget_limit/);
 const infer=require('../lib/interview-openai-report.cjs').createOpenAIInference({key:'fake',model:'gpt-6.1-sol',runId:f.runId,onUsage,fetchImpl:async()=>{calls++;}});
 await assert.rejects(infer({}, {instructions:'test',schema:{}}),/interview_budget_limit/);
 const tracker=require('../lib/interview-practice-budget.cjs').createTracker({id:f.id,token:f.token,invoke:(a,b)=>monthly.practice(a,b,f.invoke)});
 await assert.rejects(tracker(pending(undefined,'report')),/practice_budget_limit/);assert.equal(calls,1);
});
test('migration backfills old usage once and shared ledger survives deletion of legacy attempts',async t=>{
 const f=await fixture();t.after(()=>f.db.close());const e=pending(f.runId);
 await f.db.query("insert into ip_live_usage_events values($1,$2,'backend','gpt-6.1-sol','reported','{}','{}',.012,now())",[f.runId,e.eventKey]);
 await f.migrate();assert.equal((await f.invoke('status')).usedAndReservedUsd,.012);
 await f.db.exec('delete from ip_live_usage_events;delete from ip_live_runs;');assert.equal((await f.invoke('status')).usedAndReservedUsd,.012);
});
test('prices include voice standby and unknown model/oversized requests fail closed',()=>{
 assert(Math.abs(voiceEvent('r','gpt-live-1',{seconds:90,active_seconds:60,paused_seconds:30},true).usd-.06)<1e-12);
 assert.throws(()=>monthly.reservation({...pending('r'),model:'unknown'}),/budget_unavailable/);
 assert.throws(()=>monthly.reservation({...pending('r'),usage:{requestBytes:200001,maxOutputTokens:1800}}),/budget_unavailable/);
});
test('missing provider usage retains existing reserve without a second reserve; stale voice blocks new spending',async t=>{
 const f=await setup(t),record=monthly.createLiveUsage({invoke:f.invoke,record:async()=>{}}),event=pending(f.runId);
 await record(event);const before=(await f.invoke('status')).usedAndReservedUsd;
 await record(backendEvent(f.runId,event.eventKey,event.model,null));assert.equal((await f.invoke('status')).usedAndReservedUsd,before);
 await record(voiceEvent(f.runId,'gpt-live-1',null));await f.db.exec("update ip_interview_cost_events set created_at=now()-interval '13 minutes' where event_key='voice'");
 assert.equal((await f.invoke('status')).blocked,true);
});
test('cache writes use their 30m/12h rate without double counting input; invalid usage stays unconfirmed',()=>{
 const usage={input_tokens:12000,output_tokens:1000,input_tokens_details:{cached_tokens:4000,cache_write_tokens:7000,cache_write_tokens_details:{ttl_30m_tokens:3000,ttl_12h_tokens:4000}}};
 const e=backendEvent('r','backend:test','gpt-6.1-sol',usage);assert.equal(e.usd,.0399);assert.equal(e.usage.cacheWrite12hTokens,4000);
 usage.input_tokens_details.cache_write_tokens=99999;assert.equal(backendEvent('r','backend:test','gpt-6.1-sol',usage).usd,null);
});
test('budget rejection before voice creation closes the admission slot without an uncertain paid session',async()=>{
 const {LiveEngine}=require('../lib/interview-live-engine');let state,calls=0;
 const provider=require('../lib/interview-live-provider').createProvider({key:'fake',onUsage:async()=>{throw Error('interview_budget_limit');},fetchImpl:async()=>{calls++;}});
 const run={id:randomUUID(),questions:[{id:'q',prompt:'test'}]};
 const engine=new LiveEngine({provider,invoke:async(action,_actor,body)=>{if(action==='closed')state=body.state;return {run};},recorder:()=>({sizes:{input:0},close(){}}),cleanup(){},storage:{}});
 await assert.rejects(engine.start({testApp:false},{sdp:'v=0',requestKey:randomUUID()}),/interview_budget_limit/);
 assert.equal(calls,0);assert.equal(state,'interrupted');assert.equal(engine.sessions.size,0);
});

test('closed historical voice keeps the entire reserve without globally blocking new interviews',async t=>{
 const f=await setup(t);const record=monthly.createLiveUsage({invoke:f.invoke,record:async()=>{}});
 await record(voiceEvent(f.runId,'gpt-live-1',null));
 await f.db.exec("update ip_interview_cost_events set created_at=now()-interval '1 day' where event_key='voice'");
 const before=await f.invoke('status');assert.equal(before.blocked,true);
 for(const state of ['completed','interrupted']){
  await f.db.query('update ip_live_runs set state=$1 where id=$2',[state,f.runId]);
  const after=await f.invoke('status');assert.equal(after.blocked,false);assert.equal(after.usedAndReservedUsd,before.usedAndReservedUsd);
  await f.db.exec('update ip_interview_budget_settings set monthly_usd=0');
  assert.equal((await f.invoke('status')).blocked,true,'The monthly cap still blocks closed historical usage');
  await f.db.exec('update ip_interview_budget_settings set monthly_usd=200');
 }
 const nextRun=randomUUID();
 await f.db.query("insert into ip_live_runs values($1,'student-next','active',now()+interval '1 day')",[nextRun]);
 const event=pending(nextRun);
 assert.equal((await f.invoke('reserve',{scope:'live',event,reserveUsd:.1})).allowed,true,'A closed old connection does not block another valid reservation');
 assert.equal((await f.invoke('status')).usedAndReservedUsd,before.usedAndReservedUsd+.1);
 await f.db.exec('update ip_interview_cost_events set overrun=true');assert.equal((await f.invoke('status')).blocked,true);
 await f.db.exec('update ip_interview_cost_events set overrun=false;delete from ip_live_runs');
 assert.equal((await f.invoke('status')).blocked,true,'Missing run status must fail closed');
});
