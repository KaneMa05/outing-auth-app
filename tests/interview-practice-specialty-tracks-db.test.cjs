'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {fixture}=require('./helpers/interview-mock-cli-fixture.cjs');
const migration=fs.readFileSync('supabase/migrations/20261205131113_interview_practice_specialty_tracks.sql','utf8');
test('specialty migration preserves saved recordings, owner checks and permissions while enabling save, reference and legacy selection',async t=>{
 const f=await fixture();t.after(()=>f.db.close());
 for(const name of ['20261103062648_interview_mock_operations_monitor.sql','20261104053835_iphone_practice_cli.sql','20261104060123_iphone_practice_unlimited_retention.sql','20261102073138_interview_question_taxonomy.sql','20261106075735_interview_portal_practice_access.sql','20261106083856_interview_practice_reference_assessment.sql','20261106084214_interview_practice_result_reference_answer.sql','20261117082257_interview_question_example_editor.sql'])await f.db.exec(fs.readFileSync('supabase/migrations/'+name,'utf8').replace(/\r/g,''));
 await f.db.exec("create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[])");
 await f.db.exec(fs.readFileSync('supabase/migrations/20261117023716_interview_practice_admin_records.sql','utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/20261102055745_interview_original_source_tracks.sql','utf8').split('alter table public.ip_members')[0]+'commit;');
 const actor={type:'student',id:'ip-a'},q=f.detail.question;
 const save=body=>f.rpc('ip_practice_service')('sync',actor,body);
 const base={runId:randomUUID(),mode:'job',track:'공채',fieldId:'',fieldLabel:'',region:'',recordedAt:new Date().toISOString(),questionCount:1,completed:true,finished:true,turns:[{number:1,questionId:q.id,question:q.prompt,answer:'기존 답변',duration:2,audioBytes:128,audioHash:'a'.repeat(64)}]};
 await save(base);
 const before=(await f.db.query('select to_jsonb(r) row from ip_practice_runs r')).rows;
 const beforeTurns=(await f.db.query('select to_jsonb(t) row from ip_practice_turns t')).rows;
 await assert.rejects(save({...base,runId:randomUUID(),track:'중국어'}),/invalid_request/);
 await f.db.exec(migration);await f.db.exec(migration);
 assert.deepEqual((await f.db.query('select to_jsonb(r) row from ip_practice_runs r')).rows,before);
 assert.deepEqual((await f.db.query('select to_jsonb(t) row from ip_practice_turns t')).rows,beforeTurns);
 for(const track of require('../lib/interview-tracks.json')){
  const result=await save({...base,runId:randomUUID(),track});assert.equal(result.run.track,track);
  await assert.rejects(f.rpc('ip_practice_service')('get',{type:'student',id:'ip-b'},{runId:result.run.id}),/not_found/);
 }
 await assert.rejects(save({...base,runId:randomUUID(),track:'forged'}),/invalid_request/);
 await f.rpc('ip_question_example_service')('admin_question_example_save',{type:'admin',id:'qa'},{id:q.id,revision:0,questionRevision:2,answer:'관리자가 검토한 예시답변입니다.'});
 await f.db.query("update ip_questions set tracks=array['중국어'] where id=$1",[q.id]);
 await f.db.exec("update ip_members set track='기타' where student_id='ip-a'");
 const read=track=>f.db.query('select public.ip_practice_reference_answer($1,$2,$3,$4) value',[q.id,q.prompt,'job',track]);
 assert((await read('기타')).rows[0].value);assert((await read('중국어')).rows[0].value);
 assert.equal((await read('수사')).rows[0].value,null);
 const created=await f.rpc('ip_practice_cli_service')('create',actor,{id:randomUUID(),mode:'job',questionId:q.id,questionPrompt:q.prompt,audioHash:'b'.repeat(64)});
 assert.equal(created.audioNeeded,true);
 await f.db.query("update ip_questions set tracks=array['기관'] where id=$1",[q.id]);
 await assert.rejects(f.rpc('ip_practice_cli_service')('create',actor,{id:randomUUID(),mode:'job',questionId:q.id,questionPrompt:q.prompt,audioHash:'b'.repeat(64)}),/question_unavailable/);
 for(const role of ['anon','authenticated']){
  const privileges=await f.db.query("select has_function_privilege($1,'public.ip_practice_service(text,jsonb,jsonb)','execute') archive,has_function_privilege($1,'public.ip_practice_reference_answer(text,text,text,text)','execute') reference",[role]);
  assert.equal(privileges.rows[0].archive,false);assert.equal(privileges.rows[0].reference,false);
 }
});
