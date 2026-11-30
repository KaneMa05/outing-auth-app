export const referenceSlot=number=>`<section class="ip-recording-caption" data-practice-reference="${Number(number)}" aria-label="예시답변"><strong>예시답변</strong><p data-reference-text style="white-space:pre-wrap">예시답변을 불러오는 중입니다.</p><button type="button" class="ip-mock-practice-button ip-btn" data-reference-action="retry" hidden>예시답변 다시 불러오기</button></section>`;

// Registered examples update their own nodes without replacing players or caption drafts.
export function createPracticeExamples({host,request,accountId,mode}){
 let run=null,rows=[],state='loading',error=false,loading=false,closed=false,generation=0,afterUpload=false;
 const pending=()=>state==='loading'||state==='pending'||state==='incomplete'||rows.some(row=>row.status==='pending');
 const eligible=value=>value?.accountId===accountId&&value.mode===mode&&value.completed===true&&value.finished===true&&Array.isArray(value.turns)&&value.turns.length>0;
 function paint(){
  for(const slot of host.querySelectorAll('[data-practice-reference]')){
   const row=rows.find(value=>value.number===Number(slot.dataset.practiceReference));
   const ready=state!=='incomplete'&&row?.status==='ready'&&typeof row.referenceAnswer==='string'&&row.referenceAnswer.trim();
   let text;
   if(ready)text=row.referenceAnswer;
   else if(error)text='예시답변을 불러오지 못했습니다. 연결 상태를 확인하고 다시 불러와주세요.';
   else if(state==='incomplete')text='완료한 면접 기록의 전송을 확인하고 있습니다. 전송이 끝나면 예시답변을 확인할 수 있습니다.';
   else if(row?.status==='pending'||state==='pending'&&!row)text='녹음 전송이 끝나면 등록된 예시답변을 확인할 수 있습니다.';
   else if(row?.status==='missing')text='이 질문에 등록된 예시답변이 없습니다.';
   else if(row?.status==='unavailable')text='이 질문의 예시답변을 확인할 수 없습니다.';
   else if(loading||state==='loading')text='예시답변을 불러오는 중입니다.';
   else text='이 질문에 등록된 예시답변이 없습니다.';
   slot.querySelector('[data-reference-text]').textContent=text;
   const retry=slot.querySelector('[data-reference-action=retry]');
   retry.hidden=!!ready||!error&&!pending();retry.disabled=loading;
  }
 }
 async function refresh(){
  if(closed||!run||loading)return;
  const ticket=generation,current=run;loading=true;error=false;paint();
  try{
   const result=await request('/api/interview-practice-records',{action:'references',runId:current.runId,mode,
    questions:current.turns.map(turn=>({number:turn.number,questionId:turn.questionId,questionPrompt:turn.question}))});
   if(closed||ticket!==generation)return;
   if(result.accountId!==accountId||result.runId!==current.runId||result.mode!==mode||!['ready','pending','incomplete'].includes(result.state)||!Array.isArray(result.references))throw Error('invalid_references');
   const seen=new Set();
   for(const row of result.references){
    const turn=current.turns.find(value=>value.number===row.number);
    if(!turn||turn.questionId!==row.questionId||seen.has(row.number)||!['ready','missing','pending','unavailable'].includes(row.status)||row.referenceAnswer!=null&&typeof row.referenceAnswer!=='string')throw Error('invalid_references');
    seen.add(row.number);
   }
   rows=result.references;state=result.state;
  }catch(reason){if(!closed&&ticket===generation){if(reason?.code==='not_found'||reason?.message==='not_found'){state='pending';rows=[];}else error=true;}}
  finally{
   if(!closed&&ticket===generation){loading=false;paint();const retry=afterUpload;afterUpload=false;if(retry&&!error&&pending())void refresh();}
  }
 }
 function show(value){
  const next=eligible(value)?value:null;
  if(next?.runId===run?.runId){run=next;paint();return;}
  generation++;run=next;rows=[];state='loading';error=false;loading=false;afterUpload=false;paint();if(run)void refresh();
 }
 function afterSync(){if(closed||!run||error||!pending())return;if(loading)afterUpload=true;else void refresh();}
 function click(event){const button=event.target.closest('[data-reference-action=retry]');if(button&&!button.disabled&&host.contains(button))void refresh();}
 host.addEventListener('click',click);
 return {show,refresh,afterSync,destroy(){closed=true;generation++;run=null;rows=[];host.removeEventListener('click',click);}};
}
