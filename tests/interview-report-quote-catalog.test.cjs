'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const catalog=require('../lib/interview-report-quote-catalog.cjs');
const context=require('../lib/interview-test-report-context.cjs');
const {analyzeTask,reportInput,validateReport,reportSchema,reportInstructions}=require('../lib/interview-mock-analysis.cjs');
const {digest}=require('../lib/interview-exam-scoring');
const {createReports}=require('../lib/interview-openai-report.cjs');
const owner={type:'student',id:'synthetic',testApp:true};
const summary='일부 답변에서 판단과 행동을 설명했으며 빈 답변은 분석하지 않았습니다.';
const base=()=>({summary,strengths:[],improvements:[],nextPractice:[]});
function run(){return {id:randomUUID(),state:'completed',session_format:'focused12',completion_policy:'questions_complete',recording_state:'ready',questions:[],turns:[
 {kind:'initial',parentQuestionId:'a',question:'판단한 경험을 말씀해 주시겠습니까?',answer:'확인했습니다그 다음 동료와 역할을 나누었습니다.\r\n'+('제가 직접 위험을 확인하고 동료와 공유한 경험입니다. '.repeat(12))+'결과는 함께 다시 확인했습니다. 🛟',complete:true},
 {kind:'followup',parentQuestionId:'a',question:'계획을 실제로 수행하셨습니까?',answer:'처음에는 계획만 말씀드렸습니다. 정정하겠습니다. 실제로는 동료와 한 번 확인했습니다.',complete:true},
 {kind:'followup',parentQuestionId:'a',question:'무엇을 더 확인하셨습니까?',answer:'추가로 확인하려던 내용은 아직',complete:false},
 {kind:'initial',parentQuestionId:'b',question:'직무 개념을 설명해 주시겠습니까?',answer:'',complete:true},
 {kind:'initial',parentQuestionId:'c',question:'다른 개념을 설명해 주시겠습니까?',answer:'잘 모르겠습니다.',complete:true},
 {kind:'initial',parentQuestionId:'d',question:'실패한 경험을 말씀해 주시겠습니까?',answer:'모든 일을 혼자 처리하지는 않았습니다. 역할을 나눴습니다.',complete:true},
 {kind:'initial',parentQuestionId:'e',question:'다른 경험을 말씀해 주시겠습니까?',answer:' \n\t ',complete:true}
]};}
function setup(source=run()){
 const original=reportInput(source),grouped=context.groupedInput(original,source);
 return {source,original,grouped,book:catalog.build(grouped,{runId:source.id,sourceHash:digest(original)})};
}
function output(input,{findings=true}={}){
 const reviews=input.questionGroups.map(group=>({groupId:group.id,evidence:group.turnIds.map(id=>input.turns.find(t=>t.id===id)).filter(turn=>turn.answerSegments.some(part=>part.quoteId)).slice(0,3).map(turn=>({quoteId:turn.answerSegments.find(part=>part.quoteId).quoteId})),remainingDetail:''}));
 const first=input.turns.flatMap(turn=>turn.answerSegments).find(part=>part.quoteId);
 return {catalogId:input.catalogId,...base(),groupReviews:reviews,...(findings&&first?{strengths:[{quoteId:first.quoteId,feedback:'본인의 판단과 행동을 제시했습니다.'}]}:{})};
}
function legacyOutput(input){return {...base(),groupReviews:input.questionGroups.map(group=>({groupId:group.id,evidence:group.turnIds.map(id=>input.turns.find(t=>t.id===id)).filter(turn=>turn.answer.trim()).slice(0,3).map(turn=>({turnId:turn.id,quote:turn.answer.slice(0,180)})),remainingDetail:''}))};}
function response(value){return {ok:true,text:async()=>JSON.stringify({id:'synthetic-response',status:'completed',usage:{input_tokens:10,output_tokens:10},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]})};}

test('catalog sends every original answer character exactly once and restores only exact source quotes',()=>{
 const f=setup(),before=structuredClone(f.source);
 for(let i=0;i<f.original.turns.length;i++){
  const turn=f.book.input.turns[i];assert.equal(turn.answer,undefined);
  assert.equal(turn.answerSegments.map(part=>part.text).join(''),f.original.turns[i].answer);
  assert.equal(turn.complete,f.original.turns[i].complete);assert.equal(turn.kind,f.original.turns[i].kind);
  for(const part of turn.answerSegments){assert(part.text.length<=catalog.MAX_QUOTE);if(part.quoteId){assert.match(part.quoteId,/^q[1-9]\d*$/);assert(part.quoteId.length<10);assert(part.text.trim());assert(f.original.turns[i].answer.includes(part.text.trim()));}}
 }
 const raw=output(f.book.input),hydrated=f.book.hydrate(raw),review=context.validate(hydrated,f.grouped);
 assert.deepEqual(validateReport(review.analysis,f.original),review.analysis);
 assert.equal(hydrated.groupReviews.length,5);assert.equal(hydrated.groupReviews[1].evidence.length,0);assert.equal(hydrated.groupReviews[4].evidence.length,0);
 assert(!JSON.stringify(hydrated).includes('quoteId'));assert(!JSON.stringify(hydrated).includes('catalogId'));assert.deepEqual(f.source,before);
 assert.deepEqual(f.book.schema.properties.catalogId,{type:'string',enum:[f.book.input.catalogId]});
 assert(f.book.input.turns[1].answerSegments.map(part=>part.text).join('').includes('정정하겠습니다'));
 assert.equal(f.book.input.turns[2].complete,false);
});

test('a scoped report uses one inference, keeps its exact source hash and passes the existing validators',async()=>{
 const source=run(),before=structuredClone(source);let calls=0;
 const report=await analyzeTask({kind:'report',run:source,testApp:true},{quoteCatalog:true,models:{analyzer:'synthetic'},infer:async(input,config)=>{
  calls++;assert(config.instructions.includes('quoteId만 선택'));assert(config.instructions.includes('부정과 정정'));assert(config.schema.properties.strengths.items.properties.quoteId);
  assert.equal(input.turns.length,source.turns.length);assert.equal(input.questionGroups.length,5);return output(input);
 }});
 assert.equal(calls,1);assert.equal(report.audit.sourceHash,digest(reportInput(source)));assert.equal(report.audit.contextReview.groups.length,5);
 assert.equal(report.completedAnswers,4);assert.equal(report.grade,null);assert.equal(report.score,null);assert.deepEqual(source,before);
 for(const row of report.analysis.strengths){assert(source.turns[Number(row.turnId)-1].answer.includes(row.quote));assert(row.quote.length<=200);}
});

test('unknown, wrong-group, missing, duplicate and earlier-source IDs fail closed without fuzzy quote repair',()=>{
 const f=setup(),valid=output(f.book.input),other=setup();
 const otherGroupId=valid.groupReviews[2].evidence[0].quoteId;
 const mutations=[
  raw=>raw.groupReviews[0].evidence[0].quoteId='unknown',
  raw=>raw.catalogId=other.book.input.catalogId,
  raw=>delete raw.catalogId,
  raw=>raw.groupReviews[0].evidence[0].quoteId=otherGroupId,
  raw=>raw.groupReviews[0].evidence[0]={},
  raw=>raw.groupReviews[0].evidence.push(raw.groupReviews[0].evidence[0]),
  raw=>raw.groupReviews.pop(),
  raw=>raw.groupReviews[1]=structuredClone(raw.groupReviews[0]),
  raw=>raw.groupReviews[1].remainingDetail='답변이 구체적이지 않습니다.',
  raw=>raw.strengths[0].quoteId=null,
  raw=>raw.strengths.push(raw.strengths[0]),
  raw=>raw.strengths[0].quote='임의로 다시 쓴 인용'
 ];
 for(const mutate of mutations){const raw=structuredClone(valid);mutate(raw);assert.throws(()=>context.validate(f.book.hydrate(raw),f.grouped),/invalid_/);}
 const otherResponse=output(other.book.input);assert.equal(otherResponse.groupReviews[0].evidence[0].quoteId,valid.groupReviews[0].evidence[0].quoteId,'Short IDs may repeat only across different catalogs');
 assert.notEqual(otherResponse.catalogId,valid.catalogId);assert.throws(()=>f.book.hydrate(otherResponse),/invalid_context_evidence/);
 const changed=structuredClone(f.source);changed.turns[0].answer+=' 바뀐 원문';const current=setup(changed);
 assert.throws(()=>current.book.hydrate(valid),/invalid_context_evidence/);
});

test('two different quote IDs from one turn cannot evade the current group-evidence uniqueness check',()=>{
 const f=setup(),raw=output(f.book.input);const ids=f.book.input.turns[0].answerSegments.filter(p=>p.quoteId).map(p=>p.quoteId);assert(ids.length>1);
 raw.groupReviews[0].evidence=[{quoteId:ids[0]},{quoteId:ids[1]}];
 assert.throws(()=>context.validate(f.book.hydrate(raw),f.grouped),/invalid_context_review/);
});

test('disabled catalog and ordinary, unmarked or unrelated formats retain the previous report input and schema',async()=>{
 for(const variant of [
  {flag:false,testApp:true,patch:{}},
  {flag:true,testApp:false,patch:{}},
  {flag:true,testApp:true,patch:{completion_policy:null}},
  {flag:true,testApp:true,patch:{session_format:'legacy'}},
  {flag:true,testApp:true,patch:{session_format:'legacy',test_scenario_id:'fixed-voice-v1'}}
 ]){
  const source={...run(),...variant.patch};let calls=0;
  await analyzeTask({kind:'report',run:source,testApp:variant.testApp},{quoteCatalog:variant.flag,models:{analyzer:'synthetic'},infer:async(input,config)=>{
   calls++;assert(input.turns.every(turn=>typeof turn.answer==='string'&&!Object.hasOwn(turn,'answerSegments')));
   if(variant.testApp){assert.deepEqual(config.schema,context.schema(reportSchema));return legacyOutput(input);}
   assert.equal(config.schema,reportSchema);assert.equal(config.instructions,reportInstructions);return base();
  }});assert.equal(calls,1);
 }
});

test('fixed questions-complete mode uses the same source-bound catalog without changing its saved scenario metadata',async()=>{
 const fixed=require('../lib/interview-fixed-voice.cjs');const source={...run(),session_format:'mixed15',test_scenario_id:fixed.plan.id,test_scenario_version:fixed.versionHash};
 const result=await analyzeTask({kind:'report',run:source,testApp:true},{quoteCatalog:true,models:{analyzer:'synthetic'},infer:async(input)=>{assert(input.turns[0].answerSegments);return output(input);}});
 assert.equal(result.audit.sourceHash,digest(reportInput(source)));assert.equal(source.test_scenario_version,fixed.versionHash);
});

test('no spoken answers remain unready and never trigger an inference or invented assessment',async()=>{
 const source=run();source.turns.forEach(turn=>{turn.answer=' \n ';});let calls=0;
 await assert.rejects(analyzeTask({kind:'report',run:source,testApp:true},{quoteCatalog:true,models:{analyzer:'synthetic'},infer:async()=>{calls++;return base();}}),/report_not_ready/);assert.equal(calls,0);
});

test('createReports defaults to old mocks, opts in only scoped test reports and never retries a bad selected ID',async()=>{
 for(const enabled of [false,true]){
  const source=run();let processing=null,paid=0;
  const invoke=async(action,_actor,body)=>{
   if(action==='claim'){if(processing)return {claimed:false,processing};processing={state:'running',report:null};return {claimed:true,processing};}
   if(action==='get')return {processing};
   if(action==='checkpoint')processing={...processing,report:body.report};
   if(action==='complete')processing={state:'completed',report:body.report};
   if(action==='unknown')processing={...processing,state:'unknown',failureCode:body.failureCode};
   return {processing};
  };
  const reports=createReports({invoke,key:'synthetic',model:'synthetic',...(enabled?{useQuoteCatalog:true}:{}),fetchImpl:async(_url,options)=>{
   paid++;const input=JSON.parse(JSON.parse(options.body).input);assert.equal(!!input.turns[0].answerSegments,enabled);return response(enabled?output(input):legacyOutput(input));
  }});
  const result=await reports.request(owner,source);assert.equal(result.state,'completed');assert.equal(paid,1);
  assert.equal(result.report.audit.sourceHash,digest(reportInput(source)));assert(!JSON.stringify(result.report).includes('quoteId'));assert(!JSON.stringify(result.report).includes('catalogId'));
  await reports.request(owner,source);assert.equal(paid,1);
 }
 const source=run();let processing=null,paid=0;
 const reports=createReports({useQuoteCatalog:true,key:'synthetic',model:'synthetic',invoke:async(action,_actor,body)=>{
  if(action==='claim'){if(processing)return {claimed:false,processing};processing={state:'running',report:null};return {claimed:true};}
  if(action==='unknown')processing={state:'unknown',report:null,failureCode:body.failureCode};
  return {processing};
 },fetchImpl:async(_url,options)=>{paid++;const raw=output(JSON.parse(JSON.parse(options.body).input));raw.groupReviews[0].evidence[0].quoteId='wrong';return response(raw);}});
 assert.equal((await reports.request(owner,source)).failureCode,'invalid_context_evidence');await reports.request(owner,source);assert.equal(paid,1);
});
