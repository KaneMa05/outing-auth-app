import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderPractice} from '../client/interview-practice.mjs';
import {questionDisplayPrompt} from '../client/interview-question-audio.js';

function fixture(mode){
 const question={id:'q-aabbcc',prompt:'기출 원문',category:mode,tracks:['공채'],fieldIds:[],regions:[]};
 const clip={...question,spokenPrompt:'면접관이 읽는 질문입니까?',displayPrompt:'화면에 표시할 질문 2가지입니까?'};
 const catalogs={[mode]:new Map([[question.id,clip]])};
 const turn={number:1,questionId:question.id,question:question.prompt,duration:5,blob:new Blob(['recording'])};
 const run={track:'공채',questionCount:1,completed:true,turns:[turn]};
 const state={mode,busy:false,talking:false,countdown:null,index:0,selected:[question],run,field:'',region:'',count:3,stars:false,notice:'',fields:[],all:[question],catalog:{track:'공채',questions:[question]},favorites:new Set(),records:[],progress:()=>'',audio:()=>'blob:fixture',questionTitle:q=>questionDisplayPrompt(q,catalogs)};
 return {question,clip,catalogs,turn,state};
}

for(const mode of ['job','personality']){
 test(mode+' shows the same reviewed wording in catalog, interview, review and results without changing saved originals',()=>{
  const {question,clip,turn,state}=fixture(mode);
  const originalQuestion=structuredClone(question),originalTurn={...turn};
  for(const screen of ['catalog','live','review','result']){
   const html=renderPractice({...state,screen});
   assert(html.includes(clip.displayPrompt),screen+' uses the audio-linked display title');
   assert(!html.includes(question.prompt),screen+' does not show the abbreviated source as its title');
  }
  assert.deepEqual(question,originalQuestion);
  assert.deepEqual(turn,originalTurn);
 });

 test(mode+' uses spoken wording when no separate numeric display title exists',()=>{
  const {clip,state}=fixture(mode);delete clip.displayPrompt;
  for(const screen of ['catalog','live','review','result'])assert(renderPractice({...state,screen}).includes(clip.spokenPrompt));
 });

 test(mode+' keeps unmatched or changed old recordings on their own original wording',()=>{
  for(const change of [clip=>{clip.prompt='다른 원문';},clip=>{clip.id='q-ffff';}]){
   const {question,clip,turn,state}=fixture(mode);change(clip);
   state.questionTitle=q=>questionDisplayPrompt(q,{[mode]:new Map([[clip.id,clip]])});
   for(const screen of ['catalog','live','review','result']){
    const html=renderPractice({...state,screen});
    assert(html.includes(question.prompt),screen+' falls back to the matching question original');
    assert(!html.includes(clip.displayPrompt));
   }
   assert.equal(turn.question,question.prompt);
  }
 });

 test(mode+' resolves history results even without a current bootstrap catalog',()=>{
  const {clip,state}=fixture(mode);
  const html=renderPractice({...state,screen:'result',historyOnly:true,catalog:undefined,all:[],selected:[]});
  assert(html.includes(clip.displayPrompt));
  assert(!html.includes('data-practice-action="repeat"'));
 });
}
