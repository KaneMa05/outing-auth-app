'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {limits,reservation,createTracker}=require('../lib/interview-practice-budget.cjs');
test('budget defaults, zero stop and invalid overrides fail closed',()=>{
 assert.deepEqual(limits({}),{dailyUsd:3,totalUsd:30,studentDailyUsd:.5});
 assert.equal(limits({INTERVIEW_JOB_PRACTICE_TOTAL_USD:'0'}).totalUsd,0);
 for(const raw of ['', '-1','Infinity','abc','201','0.0000001'])assert.throws(()=>limits({INTERVIEW_JOB_PRACTICE_TOTAL_USD:raw}),/budget_unavailable/);
});
test('reservation covers bounded input and output without cache discounts; unknown models cannot run',()=>{
 const event={kind:'backend',model:'gpt-6.1-sol',usage:{requestBytes:10000,maxOutputTokens:4500}};
 assert(reservation(event)>(10000*2+4500*10)/1e6);
 assert(reservation({kind:'transcription',model:'gpt-transcribe',usage:{submittedSeconds:89.9}})>90/60*.0045);
 for(const e of [{...event,model:'unknown'},{...event,usage:{requestBytes:200001,maxOutputTokens:4500}},{...event,usage:{requestBytes:100,maxOutputTokens:4501}}])assert.throws(()=>reservation(e),/budget_unavailable/);
});
test('lost usage stays reserved and a denied reservation prevents later paid starts',async()=>{
 const calls=[],tracker=createTracker({id:'id',token:'token',env:{},invoke:async(action,body)=>{calls.push(action);return {ok:true,allowed:body.event.eventKey!=='denied'};}});
 const event={eventKey:'one',kind:'backend',model:'gpt-6.1-sol',status:'unconfirmed',usage:{requestBytes:100,maxOutputTokens:4500},usd:null};
 await tracker(event);await tracker({...event,usage:{}});assert.deepEqual(calls,['reserve','settle']);
 await assert.rejects(tracker({...event,eventKey:'denied'}),/budget_limit/);
 await assert.rejects(tracker({...event,eventKey:'later'}),/budget_limit/);assert.equal(calls.length,3);
});
