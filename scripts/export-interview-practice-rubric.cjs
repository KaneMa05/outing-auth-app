'use strict';
// Explicit local export. Never reads credentials or modifies the source draft.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const sha=value=>createHash('sha256').update(value).digest('hex');
function bundle(source,review=require('../lib/data/interview-practice-reference-variants-v05.json')){
 const d=JSON.parse(source);if(d.version!=='0.5')throw Error('unsupported_version');
 const groups=d.rubrics.map(g=>({id:g.mapGroupId,criteria:g.criteria,questions:g.questions.map(q=>{
  const answer=g.sourceAnswers.find(a=>a.questionId===q.questionId);if(!answer||sha(answer.answer)!==answer.sha256)throw Error('source_mismatch');
  return {id:q.questionId,prompt:q.prompt,revision:q.revision,answerSha256:answer.sha256,requiredCriteria:q.requiredCriteria,overrides:q.criterionOverrides,
   scopeNote:q.scopeNote,blocked:q.overallHoldRequired||q.holdIfOriginalPromptUnchanged||!!q.blockingReviewIds?.length,
   evaluationPrompt:q.evaluationPrompt,contradictionChecks:q.sourceSupplementContradictionChecks||g.explicitContradictionChecks||[],
   ...(g.sourceSupplement?.questionIds.includes(q.questionId)?{supplement:g.sourceSupplement.referenceAnswer}:{})};
 })}));
 const ids=groups.flatMap(g=>g.questions.map(q=>q.id));if(new Set(ids).size!==598||groups.length!==216||groups.reduce((n,g)=>n+g.criteria.length,0)!==427)throw Error('bundle_count_mismatch');
 for(const g of groups)for(const q of g.questions)if(!q.requiredCriteria.length||q.requiredCriteria.some(id=>!g.criteria.some(c=>c.id===id)))throw Error('invalid_criteria');
 // Reviewed per-track sources must already occur in the frozen combined answer
 // and independently contain every evidence quote of the selected criteria.
 for(const v of review.variants){
  const g=groups.find(g=>g.questions.some(q=>q.id===v.id)),q=g?.questions.find(q=>q.id===v.id);
  const original=d.rubrics.find(g=>g.questions.some(q=>q.questionId===v.id))?.sourceAnswers.find(a=>a.questionId===v.id);
  if(!q||q.prompt!==v.prompt||q.revision!==v.revision||!v.reference?.answer||!original.answer.includes(v.reference.answer)
   ||q.requiredCriteria.some(id=>g.criteria.find(c=>c.id===id).evidence.some(e=>!v.reference.answer.includes(e.quote))))throw Error('unreviewed_reference_variant');
  q.acceptedAnswerSha256=[...new Set([...(q.acceptedAnswerSha256||[]),sha(v.reference.answer)])];
 }
 return {version:'0.5',scope:'test-app-job-practice',sourceSha256:sha(source),referenceReviewSha256:sha(JSON.stringify(review)),policy:d.policy,groups};
}
if(require.main===module){
 const source=process.argv[2];if(!source)throw Error('Pass the frozen v0.5 rubric-drafts.json path');
 const value=bundle(fs.readFileSync(source,'utf8'));
 fs.writeFileSync(path.join(__dirname,'../lib/data/interview-practice-rubric-v05.json'),JSON.stringify(value)+'\n');
 console.log(JSON.stringify({version:value.version,groups:value.groups.length,questions:value.groups.reduce((n,g)=>n+g.questions.length,0)}));
}
module.exports={bundle};
