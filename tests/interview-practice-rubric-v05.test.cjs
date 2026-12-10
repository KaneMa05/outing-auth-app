'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {analyzeTask}=require('../lib/interview-mock-analysis.cjs');
const v05=require('../lib/interview-practice-rubric-v05.cjs'),bundle=require('../lib/data/interview-practice-rubric-v05.json');
const {wav}=require('./interview-exam.test.cjs');
const fixture=require('./helpers/interview-practice-v05-fixture.json');
const question=fixture.rocks;
const answer='노출암은 고조에 잠깁니다. 간출암은 기본수준면, 노출암은 평균해면입니다.';
const row=(index,status='O',extra={})=>({index,status,quote:answer,reason:'해당 필수 의미를 확인했습니다.',uncertaintyReason:'none',criticalContradiction:false,...extra});
const models={analyzer:'fixture-model',transcriber:'fixture-asr'};
async function run({question:questionInput=question,transcripts=[answer,answer],rows=[row(0),row(1)],testApp=true,audio=wav(),infer,option=true}={}){
 let calls=0,asr=0;
 const report=await analyzeTask({kind:'practice',testApp,question:questionInput,audio},{models,practiceReference:true,practiceRubricV05:option,
  transcribe:async(_,{pass})=>{asr++;return transcripts[pass];},infer:async(input,config)=>{calls++;return infer?infer(input,config):{assessment:rows};}});
 return {report,calls,asr};
}
test('bundle contains all frozen groups, criteria and questions; required selection and overrides are applied',()=>{
 assert.equal(bundle.groups.length,216);assert.equal(bundle.groups.flatMap(g=>g.criteria).length,427);
 assert.equal(bundle.groups.flatMap(g=>g.questions).length,598);
 let blocked=0;
 for(const g of bundle.groups)for(const q of g.questions){
  const selected=v05.resolve({id:q.id,prompt:q.prompt,revision:q.revision,reference:{answer:''}});
  assert.deepEqual(selected.criteria.map(c=>c.criterionId),q.requiredCriteria);
  for(const c of selected.criteria)assert.deepEqual(c.rule,{...g.criteria.find(r=>r.id===c.criterionId),...q.overrides[c.criterionId]});
  if(q.blocked||q.prompt!==q.evaluationPrompt)blocked++;
 }
 assert.equal(blocked,17);
});
test('critical contradiction changes affected row and overall to X while unrelated O survives',async()=>{
 const {report,calls}=await run({rows:[row(0,'partial',{criticalContradiction:true}),row(1)]});
 assert.equal(calls,1);assert.equal(report.assessmentBasis,'rubric_v05');assert.equal(report.assessmentVersion,v05.VERSION);
 assert.deepEqual(report.assessment.map(r=>r.status),['X','O']);assert.equal(report.assessmentOverall,'X');assert.equal(report.grade,null);
 assert.match(report.analysis.summary,/핵심 모순/);assert.equal(report.analysis.strengths.length,1);assert.equal(report.analysis.improvements.length,1);
});
test('noncritical verdicts aggregate without a core-contradiction penalty',async()=>{
 for(const statuses of [['O','O'],['partial','O'],['X','X']]){
  const {report}=await run({rows:statuses.map((status,i)=>row(i,status))});
  assert.equal(report.assessmentOverall,statuses[0]==='O'?'O':statuses[1]==='O'?'partial':'X');
 }
});
test('uncertainty outranks critical contradiction and does not blame audio for content uncertainty',async()=>{
 const {report}=await run({rows:[row(0,'X',{criticalContradiction:true}),row(1,'uncertain',{uncertaintyReason:'evaluation_uncertain'})]});
 assert.equal(report.assessmentOverall,'uncertain');assert.equal(report.assessment[1].holdReason,'evaluation_uncertain');
 assert.match(report.assessment[1].reason,/내용 판정 불확실/);assert(!report.analysis.summary.includes('녹음'));
});
test('stale mapped source, prompt drift, revision drift and pending scope hold without paid calls',async()=>{
 const variants=[{...question,prompt:question.prompt+' 변경'}, {...question,revision:99}, {...question,reference:{answer:'바뀐 예시'}},
  fixture.blocked];
 for(const q of variants){const {report,calls,asr}=await run({question:q});assert.equal(calls,0);assert.equal(asr,0);assert.equal(report.assessmentOverall,'uncertain');assert.equal(report.status,'review_required');assert(report.assessmentNotice);}
});
test('unmapped test-app question keeps legacy source-answer feedback instead of being newly held',async()=>{
 const {report,asr,calls}=await run({question:{...question,id:'unmapped'},infer:async input=>({summary:'기존 피드백 유지',strengths:[],improvements:[],nextPractice:[],assessment:input.criteria.map(c=>row(c.index))})});
 assert.equal(report.assessmentBasis,'source_answer');assert.equal(report.analysis.summary,'기존 피드백 유지');assert.equal(asr,2);assert.equal(calls,1);
});
test('all eight reviewed per-track references match; unreviewed edits still hold',()=>{
 const review=require('../lib/data/interview-practice-reference-variants-v05.json');
 assert.equal(new Set(review.variants.map(v=>v.id)).size,4);
 for(const q of review.variants){
  assert.equal(v05.resolve(q).holdReason,undefined);
  assert.equal(v05.resolve({...q,reference:{answer:q.reference.answer+' 임의 수정'}}).holdReason,'rubric_source_changed');
 }
 const sha=v=>require('node:crypto').createHash('sha256').update(v).digest('hex');
 for(const q of review.variants){
  const frozen=review.frozenSources.find(s=>s.id===q.id),g=bundle.groups.find(g=>g.questions.some(e=>e.id===q.id)),entry=g.questions.find(e=>e.id===q.id);
  assert.equal(sha(frozen.answer),frozen.sha256);assert.equal(frozen.sha256,entry.answerSha256);assert(frozen.answer.includes(q.reference.answer));
  for(const id of entry.requiredCriteria)for(const e of g.criteria.find(c=>c.id===id).evidence)assert(q.reference.answer.includes(e.quote));
 }
});
test('invalid, missing, duplicate, invented quotes and missing contradiction evidence fail closed',async()=>{
 for(const rows of [[],[row(0),row(0)],[row(0),row(9)],[row(0,'O',{quote:'없는 말'}),row(1)],[row(0,'X',{quote:'',criticalContradiction:true}),row(1)],[row(0,'O',{criticalContradiction:undefined}),row(1)]]){
  const {report}=await run({rows});assert.equal(report.assessmentOverall,'uncertain');assert(report.assessment.some(r=>r.holdReason==='evidence_invalid'));
 }
});
test('two transcriptions must agree on both verdict and core contradiction, without spreading X',async()=>{
 for(const variant of ['verdict','contradiction']){
  const {report,calls}=await run({transcripts:[answer,answer+' 다시 말합니다.'],infer:async input=>({assessment:[row(0,variant==='verdict'&&input.transcript!==answer?'O':'X',{criticalContradiction:input.transcript===answer}),row(1)]})});
  assert.equal(calls,2);assert.equal(report.assessment[0].status,'uncertain');assert.equal(report.assessment[0].criticalContradiction,false);assert.equal(report.assessment[1].status,'O');assert.equal(report.assessmentOverall,'uncertain');
 }
});
test('bad audio is held without inference',async()=>{const {report,calls}=await run({audio:wav(.0001)});assert.equal(calls,0);assert.equal(report.assessmentOverall,'uncertain');assert(report.assessment.every(r=>r.holdReason==='recognition_uncertain'));});
test('ordinary practice and personality keep their existing analysis paths',async()=>{
 const legacy=async input=>({summary:'기존 피드백',strengths:[],improvements:[],nextPractice:[],assessment:(input.criteria||[]).map(c=>row(c.index))});
 const ordinary=await run({testApp:false,infer:legacy});assert.equal(ordinary.report.assessmentBasis,'source_answer');
 const personal=await run({question:{...question,category:'personality'},infer:legacy});assert.equal(personal.report.assessmentBasis,'unavailable');assert.equal(personal.report.analysis.summary,'기존 피드백');
});
module.exports={question,answer,row};
