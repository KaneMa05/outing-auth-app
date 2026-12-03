export function liveQuota(value){
 if(value?.totalLimit!==10||!Number.isInteger(value.remainingTotal)||value.remainingTotal<0||value.remainingTotal>10)throw Error('quota_unavailable');
 return {totalLimit:10,remainingTotal:value.remainingTotal,usedTotal:10-value.remainingTotal};
}
export function confirmLiveAttempt(quota,{doc=document,signal,questionsComplete=false}={}){
 if(!quota||quota.remainingTotal<=0||signal?.aborted)return Promise.resolve(false);
 return new Promise(resolve=>{
  const previous=doc.activeElement,dialog=doc.createElement('dialog');dialog.className='ip-root ip-live-confirm';
  dialog.setAttribute('aria-labelledby','ip-live-confirm-title');
  const duration=questionsComplete?'모의면접은 질문과 답변에 따라 최대 20분간 진행됩니다.':'모의면접은 최소 12분이 소요됩니다.';
  dialog.innerHTML='<form method="dialog"><span class="ip-badge">실전 모의면접</span><h2 id="ip-live-confirm-title">모의면접 횟수가 차감됩니다.</h2><p>'+duration+'<br>충분한 시간을 확보하고 조용한 장소에서 진행해주세요.</p><p>중간에 종료하더라도 모의면접 횟수가 차감됩니다.</p><p class="ip-live-confirm-quota">총 '+quota.totalLimit+'회 · 가능 '+quota.remainingTotal+'회</p><div class="ip-live-confirm-actions"><button type="submit" value="close" class="ip-btn">닫기</button><button type="submit" value="proceed" class="ip-btn ip-primary" data-live-proceed>진행</button></div></form>';
  const abort=()=>dialog.close('close');
  dialog.addEventListener('close',()=>{signal?.removeEventListener('abort',abort);const confirmed=dialog.returnValue==='proceed';dialog.remove();previous?.focus?.();resolve(confirmed);},{once:true});
  signal?.addEventListener('abort',abort,{once:true});doc.body.appendChild(dialog);dialog.showModal();
 });
}
