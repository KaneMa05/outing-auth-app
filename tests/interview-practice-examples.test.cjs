'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const {test}=require('node:test');
const modulePromise=import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync('client/interview-practice-examples.mjs','utf8')).toString('base64'));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function host(){
 const text={textContent:''},retry={hidden:true,disabled:false};
 const slot={dataset:{practiceReference:'1'},querySelector:key=>key==='[data-reference-text]'?text:retry};
 const listeners=new Map();
 return {text,retry,querySelectorAll:()=>[slot],contains:()=>true,addEventListener:(event,callback)=>listeners.set(event,callback),removeEventListener:event=>listeners.delete(event),listeners};
}
const run=(id='run-a')=>({runId:id,accountId:'a',mode:'job',completed:true,finished:true,turns:[{number:1,questionId:'q-a1',question:'기출 원문'}]});
const reply=(id='run-a',status='ready')=>({ok:true,accountId:'a',mode:'job',runId:id,state:status==='pending'?'pending':'ready',references:[{number:1,questionId:'q-a1',status,referenceAnswer:status==='ready'?'등록된 답변\n두 번째 줄':null}]});

test('examples require a completed, finished, owned run and send only question identity',async()=>{
 const {createPracticeExamples}=await modulePromise,h=host(),calls=[];
 const controller=createPracticeExamples({host:h,accountId:'a',mode:'job',request:async(url,body)=>{calls.push({url,body});return reply();}});
 for(const value of [{...run(),completed:false},{...run(),finished:false},{...run(),accountId:'b'},{...run(),mode:'personality'}])controller.show(value);
 await tick();assert.equal(calls.length,0);
 const value=run();controller.show(value);await tick();
 assert.deepEqual(calls,[{url:'/api/interview-practice-records',body:{action:'references',runId:'run-a',mode:'job',questions:[{number:1,questionId:'q-a1',questionPrompt:'기출 원문'}]}}]);
 assert.equal(h.text.textContent,'등록된 답변\n두 번째 줄');assert.equal('references' in value,false);assert.equal('referenceAnswer' in value.turns[0],false);
 controller.show(value);await tick();assert.equal(calls.length,1,'Painting the same run does not refetch');controller.destroy();
});

test('an initial archive race retries after sync without polling or releasing incomplete answers',async()=>{
 const {createPracticeExamples}=await modulePromise,h=host();let calls=0,resolveFirst;
 const controller=createPracticeExamples({host:h,accountId:'a',mode:'job',request:async()=>{calls++;if(calls===1)return new Promise((resolve,reject)=>resolveFirst=()=>reject(Object.assign(Error('not_found'),{code:'not_found'})));return reply();}});
 controller.show(run());controller.afterSync();resolveFirst();await tick();await tick();
 assert.equal(calls,2);assert.equal(h.text.textContent,'등록된 답변\n두 번째 줄');controller.afterSync();await tick();assert.equal(calls,2);
 controller.destroy();
 const incomplete=createPracticeExamples({host:h,accountId:'a',mode:'job',request:async()=>({...reply(),state:'incomplete'})});
 incomplete.show(run());await tick();assert.match(h.text.textContent,/전송을 확인/);assert.doesNotMatch(h.text.textContent,/등록된 답변/);incomplete.destroy();
});

test('wrong account, mode, run and question responses cannot replace the current example',async()=>{
 const {createPracticeExamples}=await modulePromise;
 for(const foreign of [{accountId:'b'},{mode:'personality'},{runId:'other-run'},{references:[{number:1,questionId:'q-b2',status:'ready',referenceAnswer:'foreign answer'}]}]){
  const h=host(),controller=createPracticeExamples({host:h,accountId:'a',mode:'job',request:async()=>({...reply(),...foreign})});
  controller.show(run());await tick();assert.match(h.text.textContent,/불러오지 못했습니다/);assert.doesNotMatch(h.text.textContent,/foreign answer/);assert.equal(h.retry.hidden,false);controller.destroy();
 }
});

test('a late result cannot paint another run or a disposed controller',async()=>{
 const {createPracticeExamples}=await modulePromise,h=host(),pending=[];
 const controller=createPracticeExamples({host:h,accountId:'a',mode:'job',request:()=>new Promise(resolve=>pending.push(resolve))});
 controller.show(run());controller.show(run('run-b'));pending[0](reply());await tick();assert.doesNotMatch(h.text.textContent,/등록된 답변/);
 pending[1](reply('run-b','missing'));await tick();assert.match(h.text.textContent,/등록된 예시답변이 없습니다/);
 void controller.refresh();const before=h.text.textContent;controller.destroy();pending[2](reply('run-b'));await tick();assert.equal(h.text.textContent,before);assert.equal(h.listeners.size,0);
});
