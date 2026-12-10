export function liveQuota(value){
 if(value?.totalLimit!==10||!Number.isInteger(value.remainingTotal)||value.remainingTotal<0||value.remainingTotal>10)throw Error('quota_unavailable');
 return {totalLimit:10,remainingTotal:value.remainingTotal,usedTotal:10-value.remainingTotal};
}
// Shared with the Android document-start adapter so an installed test build can
// enhance the existing quota dialog without publishing a server/web change.
export function attachLiveAttemptConsent(dialog,onConfirmed){
 if(dialog.__ronparkLiveConsent){dialog.__ronparkLiveConsent.observe(onConfirmed);return dialog.__ronparkLiveConsent;}
 const doc=dialog.ownerDocument,form=dialog.querySelector('form'),proceed=dialog.querySelector('[data-live-proceed]');
 if(!form||!proceed)return null;
 const section=doc.createElement('section');section.setAttribute('data-live-analysis-section','');
 section.style.cssText='margin-top:12px;color:#657680';
 section.innerHTML='<label style="display:flex;align-items:center;gap:8px;min-height:44px;font-size:13px;line-height:1.5;cursor:pointer"><input type="checkbox" data-live-analysis-consent style="width:16px;height:16px;flex:0 0 16px;margin:0;accent-color:#0b7d74"><span>답변 음성·자막의 AI 분석에 동의합니다.</span></label><details data-live-analysis-details style="font-size:12px;line-height:1.65;margin-left:24px"><summary style="min-height:32px;cursor:pointer;color:#657680">AI 분석·보관 안내</summary><p style="font-size:12px;line-height:1.65;margin:4px 0 10px">답변 음성과 자막은 녹음·피드백을 위해 서버에 저장되며, AI 분석을 위해 OpenAI에 전송됩니다. 면접 영상은 이 기기에만 저장됩니다.</p></details>';
 const actions=dialog.querySelector('.ip-live-confirm-actions');form.insertBefore(section,actions);
 const checkbox=section.querySelector('[data-live-analysis-consent]'),listeners=[];let closed=false,accepted=false,intent='';
 const sync=()=>{proceed.disabled=!checkbox.checked;proceed.setAttribute('aria-disabled',String(proceed.disabled));};
 checkbox.checked=false;checkbox.addEventListener('change',sync);sync();
 form.addEventListener('click',event=>{const button=event.target.closest?.('button');if(button&&form.contains(button))intent=button.value;},true);
 form.addEventListener('submit',event=>{const value=event.submitter?.value||intent;intent='';if(value!=='close'&&!checkbox.checked){event.preventDefault();checkbox.focus();}},true);
 dialog.addEventListener('close',()=>{if(closed)return;closed=true;accepted=dialog.returnValue==='proceed'&&checkbox.checked;
  for(const listener of listeners)listener(accepted);
 },{once:true,capture:true});
 const controller=dialog.__ronparkLiveConsent={accepted:()=>accepted,checked:()=>checkbox.checked,observe(listener){if(typeof listener==='function'){if(closed)listener(accepted);else listeners.push(listener);}}};controller.observe(onConfirmed);return controller;
}
export function confirmLiveAttempt(quota,{doc=document,signal,questionsComplete=false,analysisConsent=globalThis.__ronparkConsentInQuota===true}={}){
 if(!quota||quota.remainingTotal<=0||signal?.aborted)return Promise.resolve(false);
 return new Promise(resolve=>{
  const previous=doc.activeElement,dialog=doc.createElement('dialog');dialog.className='ip-root ip-live-confirm';
  dialog.setAttribute('aria-labelledby','ip-live-confirm-title');
  const duration=questionsComplete?'모의면접은 질문과 답변에 따라 최대 20분간 진행됩니다.':'모의면접은 최소 12분이 소요됩니다.';
  dialog.innerHTML='<form method="dialog"><span class="ip-badge">실전 모의면접</span><h2 id="ip-live-confirm-title">모의면접 횟수가 차감됩니다.</h2><p>'+duration+'<br>충분한 시간을 확보하고 조용한 장소에서 진행해주세요.</p><p>중간에 종료하더라도 모의면접 횟수가 차감됩니다.</p><p class="ip-live-confirm-quota">총 '+quota.totalLimit+'회 · 가능 '+quota.remainingTotal+'회</p><div class="ip-live-confirm-actions"><button type="submit" value="close" class="ip-btn">닫기</button><button type="submit" value="proceed" class="ip-btn ip-primary" data-live-proceed>진행</button></div></form>';
  const consent=analysisConsent?attachLiveAttemptConsent(dialog):null;
  const abort=()=>dialog.close('close');
  dialog.addEventListener('close',()=>{signal?.removeEventListener('abort',abort);const confirmed=dialog.returnValue==='proceed'&&(!consent||consent.accepted());dialog.remove();previous?.focus?.();resolve(confirmed);},{once:true});
  signal?.addEventListener('abort',abort,{once:true});doc.body.appendChild(dialog);dialog.showModal();
 });
}
