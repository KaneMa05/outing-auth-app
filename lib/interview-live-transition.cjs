'use strict';

const CATEGORY_TRANSITIONS=Object.freeze({
 'personality:job':'이어서 직무와 관련해 질문드리겠습니다.',
 'job:personality':'이번에는 지원자님의 경험과 생각을 여쭙겠습니다.'
});
// Call before updating live.current/live.index. A parent question and its
// follow-ups stay together; only a new main of another category gets a bridge.
function transitionText(live,next,{acknowledgment=true,noAnswer=false,opening=false}={}){
 if(!next||typeof next.question!=='string'||!next.question.trim())throw Error('invalid_output');
 const questions=live?.run?.questions||[];
 const previous=questions.find(q=>q.id===live?.current?.parentQuestionId);
 const upcoming=questions.find(q=>q.id===next.parentQuestionId);
 const bridge=!opening&&next.kind==='initial'&&previous&&upcoming&&previous.id!==upcoming.id
  ?CATEGORY_TRANSITIONS[previous.category+':'+upcoming.category]:'';
 const noAnswerNotice=live.narration?'답변이 없어 이어서 질문드리겠습니다.':'답변이 없어 다음 질문으로 넘어가겠습니다.';
 const lead=opening?'면접을 시작하겠습니다.':noAnswer?noAnswerNotice:acknowledgment?'네, 알겠습니다.':'';
 return [lead,bridge,next.question].filter(Boolean).join(' ');
}
module.exports={CATEGORY_TRANSITIONS,transitionText};
