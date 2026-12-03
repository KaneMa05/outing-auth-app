'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {fixture}=require('./helpers/interview-monthly-budget-fixture.cjs');
const {createLiveUsage}=require('../lib/interview-monthly-budget.cjs');
const {transcriptionEvent}=require('../lib/interview-practice-usage.cjs');
const {createSpeechVerifier}=require('../lib/interview-speech-verifier.cjs');
const migration=fs.readFileSync('supabase/migrations/20261203133503_interview_playback_transcription_lease.sql','utf8');
async function setup(t){
 const f=await fixture();t.after(()=>f.db.close());await f.migrate();
 // Install the exact production report-transcription guard added after the
 // original monthly-budget migration, then remove the fixture's fake report.
 const reportPatch=fs.readFileSync('supabase/migrations/20261202043825_interview_final_feedback.sql','utf8').match(/do \$\$ declare d text:=pg_get_functiondef\('public.ip_interview_budget_service[\s\S]*?end \$\$;/)[0];
 await f.db.exec(reportPatch);await f.db.exec('delete from ip_live_openai_reports');
 const records=[];f.onUsage=createLiveUsage({invoke:f.invoke,record:async e=>records.push(e)});f.records=records;
 return f;
}
function playbackEvent(f,seconds=7){const e=transcriptionEvent('transcription:'+randomUUID(),'gpt-transcribe',null,seconds);return {...e,runId:f.runId,usage:{...e.usage,purpose:'playback_verification'}};}
test('production first-question lease is reproduced before migration and actual verifier succeeds after migration without a report',async t=>{
 const f=await setup(t);let calls=0;
 const verify=createSpeechVerifier({key:'synthetic',model:'gpt-transcribe',onUsage:f.onUsage,fetchImpl:async(_url,o)=>{
  calls++;assert.equal((await o.body.get('file').arrayBuffer()).byteLength,336044);
  return {ok:true,text:async()=>JSON.stringify({text:'검증할 질문입니다.',usage:{type:'duration',seconds:7}})};
 }});
 const pcm=Buffer.alloc(336000);
 await assert.rejects(verify(pcm,{runId:f.runId}),/speech_verification_unavailable/);
 assert.equal(calls,0,'Production failure happens at DB reservation before paid dispatch');
 assert.equal((await f.db.query('select count(*)::int n from ip_interview_cost_events')).rows[0].n,0);
 await f.db.exec(migration);
 assert.equal(await verify(pcm,{runId:f.runId}),'검증할 질문입니다.');assert.equal(calls,1);
 assert.equal(f.records.length,2);assert(f.records.every(e=>e.usage.purpose==='playback_verification'));
 const row=(await f.db.query('select * from ip_interview_cost_events')).rows[0];assert.equal(row.settled,true);assert.equal(Number(row.charged_usd),7/60*.0045);
});
test('short spoken acknowledgments reserve safely without padding their audio or changing measured duration',async t=>{
 const f=await setup(t);await f.db.exec(migration);let calls=0;
 const verify=createSpeechVerifier({key:'synthetic',model:'gpt-transcribe',onUsage:f.onUsage,fetchImpl:async(_url,o)=>{
  calls++;assert.equal((await o.body.get('file').arrayBuffer()).byteLength,9644);
  return {ok:true,text:async()=>JSON.stringify({text:'네.',usage:{type:'duration',seconds:.2}})};
 }});
 assert.equal(await verify(Buffer.alloc(9600),{runId:f.runId}),'네.');assert.equal(calls,1);
 assert.equal(f.records[0].usage.submittedSeconds,.2);assert.equal(f.records[1].usage.seconds,.2);
});
test('report lease, run state, retention, role permissions, unknown purpose and monthly cap remain enforced',async t=>{
 const f=await setup(t);await f.db.exec(migration);
 const ordinary=()=>({...transcriptionEvent('transcription:'+randomUUID(),'gpt-transcribe',null,7),runId:f.runId});
 await assert.rejects(f.onUsage(ordinary()),/interview_budget_unavailable/);
 const unknown=ordinary();unknown.usage.purpose='other';await assert.rejects(f.onUsage(unknown),/interview_budget_unavailable/);
 for(const state of ['closing','completed','interrupted','unknown']){
  await f.db.query('update ip_live_runs set state=$1',[state]);await assert.rejects(f.onUsage(playbackEvent(f)),/interview_budget_unavailable/);
 }
 await f.db.exec("update ip_live_runs set state='active',retain_until=now()-interval '1 second'");await assert.rejects(f.onUsage(playbackEvent(f)),/interview_budget_unavailable/);
 await f.db.exec("update ip_live_runs set retain_until=now()+interval '1 day';update ip_interview_budget_settings set monthly_usd=0");
 await assert.rejects(f.onUsage(playbackEvent(f)),/interview_budget_limit/);
 await f.db.exec('update ip_interview_budget_settings set monthly_usd=200');
 await f.db.query("insert into ip_live_openai_reports values($1,'running')",[f.runId]);await f.onUsage(ordinary());
 for(const role of ['anon','authenticated']){
  await f.db.exec('set role '+role);await assert.rejects(f.invoke('status'),/permission denied/);await f.db.exec('reset role');
 }
 const fn=(await f.db.query("select prosecdef from pg_proc where oid='ip_interview_budget_service(text,jsonb,jsonb)'::regprocedure")).rows[0];assert.equal(fn.prosecdef,false);
});
test('migration refuses an unexpected definition rather than weakening an unknown guard',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.migrate();await assert.rejects(f.db.exec(migration),/unexpected_playback_budget_definition/);await f.db.exec('rollback');
});
