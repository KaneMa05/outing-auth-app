const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {draftQuestions}=require('../lib/interview-draft-questions');
const experience={title:'팀 프로젝트',content:'팀원이 발표를 맡기 어려워 제가 자료를 정리하고 발표했습니다.'};
const questions=['팀원이 발표하기 어려웠던 이유는 무엇인가요?','자료를 정리할 때 어떤 기준으로 내용을 골랐나요?'];
test('requires a real provider and grounded distinct questions, never template fallback',async()=>{
 await assert.rejects(draftQuestions(experience),/automation_disabled/);
 const result=await draftQuestions(experience,async payload=>{assert.deepEqual(payload.experience,experience);assert.equal(payload.kind,'draft_questions');return {questions:questions.map(text=>({text,evidence:'자료를 정리'}))};});assert.deepEqual(result,questions);
 for(const output of [{questions:[]},{questions:[{text:questions[0],evidence:'자료'}]},{questions:[...questions,'발표 결과는 무엇인가요?'].map(text=>({text,evidence:'자료'}))},{questions:questions.map(text=>({text,evidence:'우승했습니다'}))},{questions:questions.map(()=>({text:'같은 질문',evidence:'자료'}))}])await assert.rejects(draftQuestions(experience,async()=>output),/invalid_output/);
 await assert.rejects(draftQuestions(experience,async()=>{throw Error('offline');}),/offline/);
});
test('requires a click, suppresses empty drafts, ignores stale responses, restores cached results and stops on destroy',async()=>{
 const code=fs.readFileSync('client/interview-draft-questions.js','utf8');const {createDraftQuestions}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 const calls=[],shown=[];const delay=()=>new Promise(r=>setTimeout(r,15));
 const editor=createDraftQuestions({pollMs:1,request:(action,payload)=>new Promise(resolve=>calls.push({action,payload,resolve})),show:(...args)=>shown.push(args)});
 editor.update('a',{title:'갈등',content:''});await delay();assert.equal(calls.length,0);
 editor.update('a',experience);await delay();assert.equal(calls.length,0);editor.generate('a');await delay();assert.equal(calls.length,1);
 const next={...experience,content:experience.content+' 친구와 결과를 검토했습니다.'};editor.update('a',next);editor.generate('a');await delay();
 assert.equal(calls.length,1,'editing cannot start another generation while the first request is pending');
 calls[0].resolve({questions});await delay();assert(!shown.some(x=>x[1].length));
 editor.generate('a');await delay();assert.equal(calls.length,2);
 calls[1].resolve({questions});await delay();assert.deepEqual(shown.at(-1)[1],questions);
 editor.update('a',next);assert.deepEqual(shown.at(-1)[1],questions);assert.equal(calls.length,2);
 editor.update('a',{title:'',content:''});assert.deepEqual(shown.at(-1),['a',[],'',false]);
 editor.update('b',experience);editor.destroy();await delay();assert.equal(calls.length,2);
});

test('shares active work across experiences and observes a server busy response without mixing results',async()=>{
 const {createDraftQuestions}=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync('client/interview-draft-questions.js','utf8')).toString('base64'));
 const calls=[],shown=[];let statusResolve;
 const editor=createDraftQuestions({pollMs:1,queuedPollMs:1,request:async(action,payload)=>{
  calls.push({action,payload});
  if(action==='draft_questions')return {ok:true,busy:true,activeJob:{id:'existing',state:'running'}};
  return new Promise(resolve=>{statusResolve=resolve;});
 },show:(...args)=>shown.push(args)});
 try{
  editor.update('a',experience);await editor.generate('a');
  editor.update('b',{...experience,title:'다른 경험'});await editor.generate('b');
  assert.equal(calls.filter(c=>c.action==='draft_questions').length,1);
  assert.equal(shown.at(-1)[3],false);
  await new Promise(r=>setTimeout(r,15));assert.equal(calls.at(-1).payload.id,'existing');
  statusResolve({state:'completed',questions});await new Promise(r=>setTimeout(r,5));
  assert(!shown.some(s=>s[1].length),'existing questions are never attached to unrelated text');
  assert.equal(shown.at(-1)[3],true);
 }finally{editor.destroy();}
});

test('a failed status check retries the existing job only and destroy stops later polling',async()=>{
 const {createDraftQuestions}=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync('client/interview-draft-questions.js','utf8')).toString('base64'));
 let starts=0,polls=0;const shown=[];
 const editor=createDraftQuestions({pollMs:1,request:async action=>{
  if(action==='draft_questions'){starts++;return {id:'retained',state:'running'};}
  if(++polls===1)throw Error('offline');
  return {state:'completed',questions};
 },show:(...args)=>shown.push(args)});
 try{
  editor.update('a',experience);await editor.generate('a');await new Promise(r=>setTimeout(r,15));
  assert.match(shown.at(-1)[2],/기존 요청의 상태만/);assert.equal(shown.at(-1)[3],true);
  await editor.generate('a');assert.equal(starts,1);assert.equal(polls,2);assert.deepEqual(shown.at(-1)[1],questions);
 }finally{editor.destroy();}
});

test('explains the 40-request rolling quota while keeping draft editing available',async()=>{
 const code=fs.readFileSync('client/interview-draft-questions.js','utf8');const {createDraftQuestions}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 const shown=[];
 const editor=createDraftQuestions({request:async()=>{throw Object.assign(Error('daily_limit'),{code:'daily_limit'});},show:(...args)=>shown.push(args)});
 try{
  editor.update('a',experience);await editor.generate('a');
  assert.deepEqual(shown.at(-1),['a',[],'최근 24시간 질문 생성 한도(40회)에 도달했습니다. 내용 작성과 저장은 계속할 수 있습니다.',true]);
 }finally{editor.destroy();}
});

test('queued requests survive more than 100 status checks and complete without a second generation request',async()=>{
 const {createDraftQuestions}=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync('client/interview-draft-questions.js','utf8')).toString('base64'));
 let starts=0,polls=0,done;const completed=new Promise(resolve=>{done=resolve;});
 const editor=createDraftQuestions({pollMs:1,queuedPollMs:1,request:async action=>{
  if(action==='draft_questions'){starts++;return {id:'kept',state:'queued'};}
  return ++polls>105?{id:'kept',state:'completed',questions}:{id:'kept',state:'queued'};
 },show:(_id,shown)=>{if(shown.length)done();}});
 try{editor.update('queued',experience);await editor.generate('queued');await completed;assert.equal(starts,1);assert.equal(polls,106);}finally{editor.destroy();}
});
