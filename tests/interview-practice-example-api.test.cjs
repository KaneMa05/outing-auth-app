'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),fs=require('node:fs');
const {createHandler,validate}=require('../api/interview-practice-records');
const {practiceReferences}=require('../lib/interview-practice-examples.cjs');
const runId=randomUUID(),actor={type:'student',id:'student-a'};
function archive(){return {run:{id:runId,student_id:actor.id,mode:'job',track:'기관',completed:true,finished:true},turns:[
 {number:1,question_id:'q-one',question:'원문 질문',audio_bytes:32044,uploaded:true},
 {number:2,question_id:'q-two',question:'두 번째 질문',audio_bytes:32044,uploaded:false},
 {number:3,question_id:'q-three',question:'세 번째 질문',audio_bytes:32044,uploaded:true}
]};}
function harness({data=archive(),user={id:actor.id},access=true,referenceError=false}={}){
 const calls=[],read=async(method,path,body)=>{
  calls.push({method,path,body});assert.equal(method,'POST');
  if(path==='rpc/ip_service'){assert.equal(body.p_action,'bootstrap');assert.deepEqual(body.p_actor,actor);return {member:{track:'공채'}};}
  assert.equal(path,'rpc/ip_practice_reference_answer');assert.equal(body.p_track,'공채','Use current enrollment, not the client-saved track');
  if(referenceError&&body.p_id==='q-one')throw Error('temporary');
  return body.p_id==='q-one'?{answer:'관리자 예시답변\n<img src=x onerror=bad()>',private:'excluded'}:null;
 };
 const handler=createHandler({authenticateWeb:async()=>user,requirePracticeAccess:async()=>{if(!access)throw Error('forbidden');},
  invoke:async(action,who,body)=>{calls.push({action,who,body});assert.equal(action,'get');assert.equal(who.id,actor.id);return data;},
  references:(who,b,value)=>practiceReferences(read,{actor:who,...b,data:value}),
  storage:new Proxy({},{get(){throw Error('Must not touch storage');}}),transcription:()=>{throw Error('Must not start transcription');}
 });return {handler,calls,data};
}
async function api(handler,body={action:'references',runId,mode:'job'}){let status,result;await handler({method:'POST',headers:{host:'app.test',origin:'https://app.test'},body},{setHeader(){},status(n){status=n;return this;},json(value){result=value;}});return {status,result};}
test('owned completed results read existing examples only for uploaded turns and strip private fields',async()=>{
 const h=harness(),before=structuredClone(h.data),{status,result}=await api(h.handler);
 assert.equal(status,200);assert.equal(result.accountId,actor.id);assert.equal(result.runId,runId);assert.equal(result.mode,'job');assert.equal(result.state,'pending');
 assert.deepEqual(result.references,[{number:1,questionId:'q-one',status:'ready',referenceAnswer:'관리자 예시답변\n<img src=x onerror=bad()>'},{number:2,questionId:'q-two',status:'pending',referenceAnswer:null},{number:3,questionId:'q-three',status:'missing',referenceAnswer:null}]);
 assert.deepEqual(h.calls.filter(c=>c.path==='rpc/ip_practice_reference_answer').map(c=>c.body.p_id),['q-one','q-three']);assert.deepEqual(h.data,before);
});
test('iOS original prompts supplement only a matching saved question identity',async()=>{
 const h=harness();h.data.turns[0].question='음성용으로 다듬은 제목';
 assert.equal((await api(h.handler,{action:'references',runId,mode:'job',questions:[{number:1,questionId:'q-one',questionPrompt:'원문 질문'}]})).status,200);
 assert.equal(h.calls.find(c=>c.path==='rpc/ip_practice_reference_answer').body.p_prompt,'원문 질문');
 const other=harness();assert.equal((await api(other.handler,{action:'references',runId,mode:'job',questions:[{number:1,questionId:'unanswered',questionPrompt:'다른 문항'}]})).status,403);assert.equal(other.calls.filter(c=>c.path).length,0);
});
test('unfinished, interrupted and unuploaded records never release examples',async()=>{
 for(const field of ['completed','finished']){const h=harness();h.data.run[field]=false;const r=await api(h.handler);assert.equal(r.status,200);assert.deepEqual(r.result.references,[]);assert.equal(r.result.state,'incomplete');assert.equal(h.calls.filter(c=>c.path).length,0);}
 const h=harness();h.data.turns.forEach(t=>t.uploaded=false);const r=await api(h.handler);assert(r.result.references.every(row=>row.status==='pending'&&row.referenceAnswer===null));assert.equal(h.calls.filter(c=>c.path).length,0);
});
test('owner, enrollment, native mode and input shape are checked before lookup',async()=>{
 assert.equal((await api(harness({user:null}).handler)).status,401);
 const revoked=harness({access:false});assert.equal((await api(revoked.handler)).status,403);assert.equal(revoked.calls.length,0);
 const native=harness({user:{id:actor.id,practiceMode:'personality'}});assert.equal((await api(native.handler)).status,403);assert.equal(native.calls.length,0);
 const foreign=harness();foreign.data.run.student_id='other';assert.equal((await api(foreign.handler)).status,404);assert.equal(foreign.calls.filter(c=>c.path).length,0);
 for(const extra of [{track:'기관'},{accountId:'other'},{referenceAnswer:'forged'},{mode:'ai'},{questions:[{number:1,questionId:'q-one',questionPrompt:'질문',answer:'forged'}]},{questions:[{number:1,questionId:'q-one',questionPrompt:'질문'},{number:1,questionId:'q-one',questionPrompt:'질문'}]}])assert.throws(()=>validate({action:'references',runId,mode:'job',...extra}),/invalid_request/);
});
test('temporary reference failures stay retryable without discarding other rows',async()=>{
 const r=await api(harness({referenceError:true}).handler);assert.equal(r.status,200);assert.equal(r.result.state,'pending');assert.equal(r.result.references[0].status,'unavailable');assert.equal(r.result.references[2].status,'missing');
});
test('existing SQL reads edited examples and rejects changed original prompts',async t=>{
 const {fixture}=require('./helpers/interview-mock-cli-fixture.cjs'),f=await fixture();t.after(()=>f.db.close());
 for(const file of ['20261102073138_interview_question_taxonomy.sql','20261106075735_interview_portal_practice_access.sql','20261106083856_interview_practice_reference_assessment.sql','20261106084214_interview_practice_result_reference_answer.sql','20261117082257_interview_question_example_editor.sql'])await f.db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8').replace(/\r/g,''));
 const q=f.detail.question,student={type:'student',id:'ip-a'},answer='관리자가 검토한 예시답변입니다. 상황을 확인한 뒤 동료에게 보고합니다.';
 await f.rpc('ip_question_example_service')('admin_question_example_save',{type:'admin',id:'qa'},{id:q.id,revision:0,questionRevision:2,answer});
 const data={run:{id:runId,student_id:student.id,mode:'job',track:'기관',completed:true,finished:true},turns:[{number:1,question_id:q.id,question:q.prompt,audio_bytes:32044,uploaded:true}]};
 const read=async(_method,path,b)=>path==='rpc/ip_service'?f.rpc('ip_service')(b.p_action,b.p_actor,b.p_body):(await f.db.query('select public.ip_practice_reference_answer($1,$2,$3,$4) result',[b.p_id,b.p_prompt,b.p_mode,b.p_track])).rows[0].result;
 assert.equal((await practiceReferences(read,{actor:student,runId,mode:'job',data})).references[0].referenceAnswer,answer);
 data.turns[0].question='내용이 변경된 문항';assert.equal((await practiceReferences(read,{actor:student,runId,mode:'job',data})).references[0].status,'missing');assert.equal((await f.db.query('select answer from ip_question_examples where question_id=$1',[q.id])).rows[0].answer,answer);
});
