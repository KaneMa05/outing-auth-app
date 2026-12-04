'use strict';
const formats=require('./interview-live-format.cjs');
const {digest}=require('./interview-exam-scoring');
// A terminal test interview with no recorded answer has nothing to infer.
// Return the same deterministic result on every read, without a paid job or
// a permanently empty analysis queue. Ownership is checked by the caller first.
function emptyFeedback(actor,run){
 if(actor?.testApp!==true||!formats.questionsComplete(run)||!['completed','interrupted'].includes(run?.state)||
  !Array.isArray(run.turns)||!run.turns.every(t=>t&&typeof t==='object'&&(t.answer==null||typeof t.answer==='string'&&!t.answer.trim())))return null;
 return {state:'completed',stage:'completed',report:{status:'practice_feedback',grade:null,score:null,
  analysis:{summary:'분석할 답변이 기록되지 않았습니다. 질문과 녹음 기록을 확인해주세요.',strengths:[],improvements:[],nextPractice:[]},
  completedAnswers:0,interrupted:run.state==='interrupted',transcriptConfirmed:false,
  audit:{version:'empty-answer-1',source:'no_recorded_answer',sourceHash:digest({runId:run.id,state:run.state,turns:run.turns})}}};
}
module.exports={emptyFeedback};
