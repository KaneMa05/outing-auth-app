'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {transitionText}=require('../lib/interview-live-transition.cjs');
const questions=[{id:'j1',category:'job'},{id:'j2',category:'job'},{id:'j3',category:'job'},{id:'p1',category:'personality'},{id:'p2',category:'personality'}];
const live=id=>({run:{questions},current:{parentQuestionId:id}});
const next=(id,kind='initial')=>({parentQuestionId:id,kind,question:'선택한 질문입니까?'});
test('job block then personality block announces the category once at the new main',()=>{
 assert.equal(transitionText(live('j3'),next('p1')),'네, 알겠습니다. 이번에는 지원자님의 경험과 생각을 여쭙겠습니다. 선택한 질문입니까?');
 assert.equal(transitionText(live('p1'),next('p1','followup')),'네, 알겠습니다. 선택한 질문입니까?');
 assert.equal(transitionText(live('p1'),next('p2')),'네, 알겠습니다. 선택한 질문입니까?');
});
test('job mains and their follow-ups do not repeat category or add commentary',()=>{
 assert.equal(transitionText(live('j1'),next('j1','followup')),'네, 알겠습니다. 선택한 질문입니까?');
 assert.equal(transitionText(live('j1'),next('j2')),'네, 알겠습니다. 선택한 질문입니까?');
});
test('no-answer skip retains its notice and bridges when crossing the block',()=>{
 assert.equal(transitionText(live('j3'),next('p1'),{noAnswer:true}),'답변이 없어 다음 질문으로 넘어가겠습니다. 이번에는 지원자님의 경험과 생각을 여쭙겠습니다. 선택한 질문입니까?');
});
test('opening does not invent a transition and raw question wording remains intact',()=>{
 assert.equal(transitionText(live('j1'),{...next('j1'),question:'AIS를 설명해보세요.'},{opening:true}),'면접을 시작하겠습니다. AIS를 설명해보세요.');
});

test('only isolated narration replaces the difficult no-answer phrase and preserves the actual question',()=>{
 const model={...live('j3'),narration:{}};
 const text=transitionText(model,next('p1'),{noAnswer:true});
 assert.equal(text,'답변이 없어 이어서 질문드리겠습니다. 이번에는 지원자님의 경험과 생각을 여쭙겠습니다. 선택한 질문입니까?');
 assert(!text.includes('다음'));
 const {heardQuestion}=require('../lib/interview-live-policy');
 assert.equal(heardQuestion('답변이 없어 이어서 질문드리겠습니다. 선택한 질문입니까?'),'선택한 질문입니까?');
 assert.equal(heardQuestion('답변이 없어 다음 질문으로 넘어가겠습니다. 선택한 질문입니까?'),'선택한 질문입니까?');
});
