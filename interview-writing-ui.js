import {mountAnnotations,annotatedText,writingCorrections} from './interview-writing-annotations.js?v=20261120-history-bottom';
import {interviewReportDates,interviewReportTypeLabel,preQuestionnaireReportType,renderInterviewFollowups} from './client/interview-report-content.mjs?v=20261213-round3-pre-questionnaire';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const titles={introduction:'자기소개',motivation:'지원동기',public_service:'공직관',core:'핵심 30제',interview_2026_round3:'2026.3차 면접'};
const statuses={draft:'임시저장',saved:'저장 완료',needs_revision:'보완 필요',approved:'강사 확인'};
const submissionLabels={submitted:'교사 확인 대기',needs_revision:'보완 필요',approved:'확인 완료'};
const emptyReviewMessage='선생님이 확인했습니다. 별도로 등록된 첨삭 내용은 없습니다.';
const reviewedWithoutCorrections=(row,status)=>status==='approved'&&!row?.annotation_marks?.length&&!String(row?.feedback??'').trim();
const reviewLabels={submitted:'확인 대기',needs_revision:'보완요청',approved:'첨삭완료 (수고하셨습니다.)'};
const reportReviewLabels={submitted:'확인 대기',needs_revision:'피드백 완료',approved:'피드백 완료'};
const submittedDate=v=>new Date(v).toLocaleString('ko-KR');
const submissionOpensAt=Date.parse('2026-11-23T00:00:00+09:00');
const scheduledWritingKinds=['introduction','motivation','public_service'];
const submissionNotice='교사 제출은 11월 23일 00시(한국 시간)부터 가능합니다.';
const feedbackPendingNotice='제출한 답변은 교사 확인 중입니다. 피드백을 받은 뒤 다시 제출할 수 있습니다.';
export const writingFeedbackTitle=saved=>`${saved.feedback_revision!==saved.submitted_revision?'이전 제출 · ':''}${saved.feedback_round?`${saved.feedback_round}차 `:''}교사 피드백`;

// Load a single answer's history only on request; pending responses cannot
// populate another student/question after navigation or logout.
export function mountWritingHistory(host,{request,admin=false,studentId='',kind,itemId=''}){
 let destroyed=false,busy=false,page=0,loaded=false;
 const labels=kind==='interview_2026_round3'?reportReviewLabels:admin?reviewLabels:submissionLabels;
 host.innerHTML='<details class="ip-writing-history"><summary>회차별 제출·피드백 기록</summary><div data-rounds-content></div></details>';
 const details=host.querySelector('details'),box=host.querySelector('[data-rounds-content]');
 async function load(){
  if(busy||destroyed)return;busy=true;
  box.innerHTML='<p role="status">제출 기록을 불러오는 중…</p>';
  try{
   const result=await request(admin?'admin_writing_history':'writing_history',{kind,itemId,page,...(admin?{targetStudentId:studentId}:{})});
   if(destroyed)return;
   box.innerHTML=result.rounds.map((r,i)=>{
    const emptyReview=!admin&&reviewedWithoutCorrections(r,r.status);
    return `<details class="ip-writing-round" ${i===0?'open':''}><summary><strong>${r.round}차 제출 · ${emptyReview?'검토 완료':labels[r.status]}</strong></summary>${emptyReview?`<p class="ip-help" data-writing-review-complete>${emptyReviewMessage}</p>`:''}<p class="ip-help">제출일 ${esc(submittedDate(r.submitted_at))}</p><h4>제출한 답변</h4><div class="ip-annotated-text">${annotatedText(r.submitted_body,r.annotation_marks,{feedback:r.feedback})}</div>${r.feedback_at?`<small>첨삭 수정일 ${esc(submittedDate(r.feedback_at))}</small>`:''}</details>`;
   }).join('')||'<p>아직 제출 기록이 없습니다.</p>';
   box.insertAdjacentHTML('beforeend',`<div class="ip-toolbar"><button class="ip-btn" type="button" data-round-page="prev" ${page===0?'disabled':''}>이전</button><span>${page+1} / ${Math.max(1,Math.ceil(result.total/result.pageSize))}</span><button class="ip-btn" type="button" data-round-page="next" ${(page+1)*result.pageSize>=result.total?'disabled':''}>다음</button></div>`);
   loaded=true;
  }catch(e){if(!destroyed)box.innerHTML='<p role="alert">제출 기록을 불러오지 못했습니다.</p><button class="ip-btn" type="button" data-round-retry>다시 시도</button>';}
  finally{busy=false;}
 }
 details.ontoggle=()=>{if(details.open&&!loaded)load();};
 host.onclick=e=>{
  e.stopPropagation();const n=e.target.closest('[data-round-page],[data-round-retry]');if(!n||n.disabled||busy)return;
  if(n.dataset.roundPage)page+=n.dataset.roundPage==='next'?1:-1;
  load();
 };
 return {destroy(){destroyed=true;details.ontoggle=null;host.onclick=null;}};
}
const error=e=>({
 revision_conflict:'다른 곳에서 내용이 변경되었습니다. 입력을 복사해 보관한 뒤 페이지를 새로고침해주세요.',
 question_unavailable:'현재 공개되지 않은 질문입니다. 입력을 복사해 보관한 뒤 페이지를 새로고침해주세요.',
 invalid_request:'내용을 입력해주세요. 최대 10,000자까지 저장할 수 있습니다.',
 not_enrolled:'면접반 이용 등록과 기간을 확인해주세요.',unauthorized:'다시 로그인해주세요.',
 not_submitted:'학생이 교사에게 제출한 답변에 피드백을 남길 수 있습니다.',
 not_found:'게시판에서 이 제출물을 찾을 수 없습니다.',
 submission_not_open:submissionNotice,
 feedback_pending:feedbackPendingNotice,
 forbidden:'이 내용을 볼 권한이 없습니다.'
}[e.code||e.message]||'저장하지 못했습니다. 입력은 유지됩니다. 잠시 후 다시 시도해주세요.');

export function mountWriting(host,{request,kind='introduction',admin=false,studentId='',canWrite=true,hideQuestionPicker=false,hideSubmissionDetails=false,initialItemId='',onFeedbackSaved=()=>{},onClose=null,historyTarget=null}){
 let rows=[],items=[],selected='',dirty=false,busy=true,destroyed=false,blocked=false;
 let history=null,annotations=null;
 let submissionTimer=null;
 let feedbackSaveState='idle';
 const hideDetails=admin&&hideSubmissionDetails;
 const isInterviewReport=kind==='interview_2026_round3';
 const labels=isInterviewReport?reportReviewLabels:admin?reviewLabels:submissionLabels;
 const submissionPending=()=>!admin&&scheduledWritingKinds.includes(kind)&&Date.now()<submissionOpensAt;
 const row=()=>rows.find(r=>r.kind===(admin?items.find(i=>i.key===selected)?.kind:kind)&&r.item_id===(items.find(i=>i.key===selected)?.id||''));
 const feedbackPending=()=>!admin&&(row()?.awaiting_feedback??(row()?.submission_status==='submitted'));
 const submissionLabel=()=>feedbackPending()&&!submissionPending()?'교사 피드백 대기 중':(row()?.submitted_at?'교사에게 다시 제출':'교사에게 제출')+(submissionPending()?' (11/23 00시부터)':'');
 const item=()=>items.find(i=>i.key===selected);
 const tell=(text,failed=false)=>{const n=host.querySelector('[data-writing-message]');if(n){n.textContent=text;n.dataset.error=String(failed);}};
 function syncFeedbackSave(){
  if(destroyed||!admin)return;
  const button=host.querySelector('[data-writing-save=feedback]');if(!button)return;
  button.dataset.saveState=feedbackSaveState;
  button.textContent=({saving:'첨삭 저장 중…',saved:'✓ 첨삭 저장 완료',error:'첨삭 다시 저장'})[feedbackSaveState]||'첨삭 저장 · 학생에게 전달';
  button.disabled=busy||!canWrite||!row()?.submitted_at||feedbackSaveState==='saved';
  button.setAttribute('aria-busy',String(feedbackSaveState==='saving'));
  const close=host.querySelector('[data-writing-close]');
  if(close){close.hidden=feedbackSaveState!=='saved';close.disabled=busy;}
 }
 const markDirty=()=>{dirty=true;if(admin){feedbackSaveState='idle';syncFeedbackSave();tell('');}};
 const canLeave=()=>{if(busy){tell('저장·불러오기가 끝난 뒤 이동해주세요.');return false;}return !dirty||confirm('저장하지 않은 답변이 있습니다. 변경 내용을 버리고 이동할까요?');};
 const beforeUnload=e=>{if(dirty||busy){e.preventDefault();e.returnValue='';}};
 window.addEventListener('beforeunload',beforeUnload);
 function syncSubmission(){
  clearTimeout(submissionTimer);submissionTimer=null;
  if(destroyed)return;
  const button=host.querySelector('[data-writing-save=submitted]');
  if(button){button.disabled=busy||submissionPending()||feedbackPending();button.textContent=submissionLabel();}
  const notice=host.querySelector('[data-writing-submission-notice]');
  if(notice){notice.textContent=[submissionPending()?submissionNotice:'',feedbackPending()?feedbackPendingNotice:'',submissionPending()||feedbackPending()?'임시저장·저장은 계속 가능합니다.':''].filter(Boolean).join(' ');notice.hidden=!notice.textContent;}
  if(submissionPending())submissionTimer=setTimeout(syncSubmission,Math.min(2147483647,Math.max(1,submissionOpensAt-Date.now())));
 }
 window.addEventListener('focus',syncSubmission);
 function render(){
  history?.destroy();history=null;annotations?.destroy();annotations=null;
  const current=item(),saved=row();
  const interviewDate=interviewReportDates[saved?.interview_date];
  if(isInterviewReport&&saved?.interview_type===preQuestionnaireReportType){
   host.innerHTML=`<section class="ip-panel ip-writing-editor"><h3>${esc(current.prompt)}</h3>
    <span class="ip-badge">${interviewReportTypeLabel(saved.interview_type)}</span>
    ${interviewDate?`<span class="ip-badge">면접일 ${interviewDate}</span>`:''}</section>`;
   return;
  }
  const emptyReview=!admin&&!!saved?.submitted_at&&reviewedWithoutCorrections(saved,saved.submission_status);
  host.innerHTML=`${items.length&& (admin&&!hideQuestionPicker||kind==='core'&&!hideQuestionPicker)?`<label class="ip-writing-picker">${admin?'작성 답변 선택':'질문 선택'}<select data-writing-select>${items.map(i=>`<option value="${esc(i.key)}" ${i.key===selected?'selected':''}>${esc(i.label)}${i.retired?' (비공개·기존 답변)':''}</option>`).join('')}</select></label>`:''}
   ${admin?'':'<p class="ip-message" data-writing-message role="status"></p>'}
   ${current?`<section class="ip-panel ip-writing-editor"><div class="ip-row"><h3>${esc(current.prompt)}</h3><span class="ip-badge" data-writing-status>${emptyReview&&saved.status==='approved'?'검토 완료':(admin?labels[saved?.submission_status]:statuses[saved?.status])||statuses[saved?.status]||'미작성'}</span></div>
    ${saved?.interview_type?`<span class="ip-badge">${interviewReportTypeLabel(saved.interview_type)}</span>`:''}
    ${interviewDate?`<span class="ip-badge">면접일 ${interviewDate}</span>`:''}
    ${renderInterviewFollowups(saved?.followups,{expanded:true})}
    ${hideDetails?'':saved?.submitted_at?`<div class="ip-writing-submission"><strong>${saved.submission_round||1}차 제출 · ${emptyReview?'검토 완료':labels[saved.submission_status]}</strong>${emptyReview?`<p class="ip-help" data-writing-review-complete>${emptyReviewMessage}</p>`:''}<p class="ip-help">제출일 ${esc(submittedDate(saved.submitted_at))}${saved.body!==saved.submitted_body?' · 제출 후 수정한 내용이 있습니다. 다시 제출하면 교사에게 전달됩니다.':''}</p>${!admin?`<details><summary>제출한 답변 보기</summary><p class="ip-writing-text">${esc(saved.submitted_body)}</p></details>`:''}</div>`:'<p class="ip-help">아직 교사에게 제출하지 않은 답변입니다.</p>'}
    ${!admin||saved?.feedback_revision!==saved?.submitted_revision?writingCorrections(saved):''}
    ${admin&&!hideDetails&&saved?.submitted_at?'<div data-writing-history></div>':''}
    ${admin?`${hideDetails?'':`<p class="ip-help">${saved?.submitted_at?'교사에게 제출된 답변':'저장된 답변 · 미제출'}</p>`}<div data-writing-annotations></div>
    ${isInterviewReport?'':`<label>처리<select data-writing-review ${canWrite?'':'disabled'}><option value="needs_revision">보완요청</option><option value="approved" ${saved?.submission_status==='approved'?'selected':''}>첨삭완료 (수고하셨습니다.)</option></select></label>`}
    <div class="ip-feedback-save-actions"><button type="button" class="ip-btn ip-primary" data-writing-save="feedback" ${canWrite&&saved?.submitted_at?'':'disabled'}>첨삭 저장 · 학생에게 전달</button>${typeof onClose==='function'?'<button type="button" class="ip-btn ip-primary" data-writing-close hidden>창 닫기</button>':''}</div><p class="ip-message ip-feedback-save-message" data-writing-message role="status"></p>${hideDetails?'':'<p class="ip-help">첨삭 표시나 피드백 글 없이 처리 상태만 저장할 수 있습니다. 피드백을 수정해도 회차는 늘어나지 않습니다.</p>'}`:
    `<label>나의 답변<textarea data-writing-text maxlength="10000" placeholder="나의 DB에 정리한 경험을 바탕으로 답변을 작성해주세요." ${current.retired?'readonly':''}>${esc(saved?.body||'')}</textarea></label>
    <div class="ip-row ip-help"><span data-writing-count>${(saved?.body||'').length.toLocaleString()} / 10,000자</span><span data-writing-saved>${saved?'서버에 저장됨':'아직 저장된 내용 없음'}</span></div>
    ${current.retired?'<p class="ip-help">현재 비공개인 질문의 기존 답변입니다. 읽기만 가능합니다.</p>':`<div class="ip-toolbar ip-writing-actions"><button type="button" class="ip-btn" data-writing-save="draft">임시저장</button><button type="button" class="ip-btn" data-writing-save="saved">저장</button><button type="button" class="ip-btn ip-primary" data-writing-save="submitted" ${submissionPending()||feedbackPending()?'disabled':''}>${submissionLabel()}</button></div><p class="ip-help ip-writing-submit-notice" data-writing-submission-notice hidden></p>`}`}
    ${!admin&&!historyTarget&&saved?.submitted_at?'<div data-writing-history></div>':''}</section>`:
    `<section class="ip-panel ip-empty">${admin?'이 학생이 저장한 답변이 없습니다.':'관리자가 공개한 핵심인성 질문이 아직 없습니다. 질문이 공개되면 이곳에서 답변을 작성할 수 있습니다.'}</section>`}`;
  const annotationHost=host.querySelector('[data-writing-annotations]');
  if(annotationHost)annotations=mountAnnotations(annotationHost,{text:saved?.submitted_body??saved?.body??'',marks:saved?.feedback_revision===saved?.submitted_revision?saved?.annotation_marks:[],feedback:saved?.feedback_revision===saved?.submitted_revision?saved?.feedback||'':'',canWrite:canWrite&&!!saved?.submitted_at,showHelp:!hideDetails,onChange:markDirty});
  if(!admin&&historyTarget)historyTarget.innerHTML=saved?.submitted_at?'<section class="ip-panel" data-writing-history></section>':'';
  const historyHost=(!admin&&historyTarget?historyTarget:host).querySelector('[data-writing-history]');
  if(historyHost)history=mountWritingHistory(historyHost,{request,admin,studentId,kind:admin?current.kind:kind,itemId:current.id});
  syncFeedbackSave();syncSubmission();
 }
 async function load(){
  host.innerHTML='<p role="status">작성 내용을 불러오는 중…</p>';
  try{
   rows=(await request(admin?'admin_writing_list':'writing_list',admin?{targetStudentId:studentId}:{})).writings;
   if(destroyed)return;
   if(admin)items=rows.map(r=>({key:r.kind+':'+r.item_id,id:r.item_id,kind:r.kind,prompt:r.prompt_snapshot,label:titles[r.kind]+' · '+r.prompt_snapshot}));
   else if(kind==='core'){
    const questions=[];
    for(let page=0;page<100;page++){
     const batch=(await request('core_questions',{page})).questions;if(destroyed)return;
     questions.push(...batch);if(batch.length<30)break;
    }
    items=questions.map(q=>({key:q.id,id:q.id,prompt:q.prompt,label:(q.kind==='main'?'핵심 ':'추가 ')+q.position+'. '+q.prompt}));
    for(const r of rows.filter(r=>r.kind==='core'&&!items.some(i=>i.id===r.item_id)))items.push({key:r.item_id,id:r.item_id,prompt:r.prompt_snapshot,label:r.prompt_snapshot,retired:true});
   }else items=[{key:kind,id:'',prompt:titles[kind]+' 작성하기',label:titles[kind]}];
   selected=(admin?items.find(i=>i.kind===kind&&i.id===initialItemId):null)?.key||(admin&&hideQuestionPicker?'':items[0]?.key)||'';render();
  }catch(e){if(!destroyed)host.innerHTML=`<p role="alert">${esc(error(e))}</p><button class="ip-btn" type="button" data-writing-retry>다시 시도</button>`;}
  finally{busy=false;syncSubmission();syncFeedbackSave();}
 }
 host.oninput=e=>{
  e.stopPropagation();if(busy)return;
  if(e.target.matches('[data-writing-text]')){
   dirty=true;
   const count=host.querySelector('[data-writing-count]');if(count)count.textContent=e.target.value.length.toLocaleString()+' / 10,000자';
   const saved=host.querySelector('[data-writing-saved]');if(saved)saved.textContent='저장하지 않은 변경 내용';
  }
 };
 host.onchange=e=>{
  e.stopPropagation();
  if(e.target.matches('[data-writing-review]'))markDirty();
  if(e.target.matches('[data-writing-select]')){
   if(!canLeave()){e.target.value=selected;return;}
   selected=e.target.value;dirty=false;blocked=false;feedbackSaveState='idle';render();
  }
 };
 async function save(status){
  if(busy||destroyed)return false;
  if(status==='submitted'&&submissionPending()){tell(submissionNotice,true);return false;}
  if(status==='submitted'&&feedbackPending()){tell(feedbackPendingNotice,true);return false;}
  if(blocked){tell('입력을 복사해 보관한 뒤 새로고침해주세요.',true);return false;}
  const saved=row(),current=item();
  if(!current||current.retired)return !dirty;
  const payload={kind:admin?current.kind:kind,itemId:current.id,revision:saved?.revision||0,
   ...(admin?{targetStudentId:studentId,status:isInterviewReport?'approved':host.querySelector('[data-writing-review]').value,feedback:annotations?.getFeedback()||'',annotations:annotations?.getMarks()||[]}:
    {status,text:host.querySelector('[data-writing-text]').value})};
  if(!admin&&payload.status!=='draft'&&!payload.text.trim()){tell(payload.status==='submitted'?'답변을 입력한 뒤 제출해주세요.':'답변을 입력한 뒤 저장해주세요.',true);return false;}
  busy=true;annotations?.setDisabled(true);const controls=[...host.querySelectorAll('button,select,textarea')].map(n=>[n,n.disabled]);controls.forEach(([n])=>n.disabled=true);
  if(admin){feedbackSaveState='saving';syncFeedbackSave();tell('첨삭을 저장하고 있습니다…');}
  try{
   const result=await request(admin?'admin_writing_feedback':'writing_save',payload);if(destroyed)return;
   rows=rows.filter(r=>r.kind!==result.writing.kind||r.item_id!==result.writing.item_id).concat(result.writing);
   dirty=false;if(admin)feedbackSaveState='saved';render();tell(admin?'피드백을 저장했습니다.':payload.status==='submitted'?'교사에게 제출했습니다. 피드백을 기다려주세요.':payload.status==='draft'?'임시저장했습니다.':'저장했습니다.');
   if(admin)onFeedbackSaved(result.writing);
   return true;
  }catch(e){if(!destroyed){if(admin)feedbackSaveState='error';if(['revision_conflict','unauthorized','not_enrolled','question_unavailable'].includes(e.code||e.message))blocked=true;tell(error(e),true);controls.forEach(([n,d])=>n.disabled=d);annotations?.setDisabled(false);}return false;}
  finally{busy=false;syncSubmission();syncFeedbackSave();}
 }
 host.onclick=async e=>{
  e.stopPropagation();
  const close=e.target.closest('[data-writing-close]');
  if(close){if(!close.hidden&&!close.disabled&&feedbackSaveState==='saved'&&canLeave()&&typeof onClose==='function')onClose();return;}
  if(e.target.closest('[data-writing-retry]')){if(!busy){busy=true;await load();}return;}
  const target=e.target.closest('[data-writing-save]');if(!target||target.disabled||busy)return;
  await save(target.dataset.writingSave);
 };
 const ready=load();
 return {ready,canLeave,selectQuestion(id){
   if(destroyed||busy||dirty)return false;
   const next=items.find(i=>i.id===id&&!i.retired);if(!next)return false;
   selected=next.key;render();return true;
  },async savePending(){
   if(busy||blocked||destroyed)throw Error('save_failed');
   if(dirty&&!(await save('draft')))throw Error('save_failed');
  },adopt(itemId,text){
   if(admin||busy||blocked||destroyed)return false;
   const next=items.find(i=>i.id===itemId&&!i.retired);if(!next)return false;
   if(!canLeave())return false;
   const previous=rows.find(r=>r.kind===kind&&r.item_id===itemId);
   if(previous?.body&&!confirm('현재 저장된 답변 대신 이 초안을 편집창에 넣을까요? 저장 버튼을 누르기 전까지 DB의 답변과 피드백은 유지됩니다.'))return false;
   selected=next.key;render();
   const field=host.querySelector('[data-writing-text]');field.value=text;
   field.dispatchEvent(new Event('input',{bubbles:true}));
   tell('초안을 내 답변에 넣었습니다. 확인 후 저장하거나 교사에게 제출해주세요.');
   field.focus();return true;
  },destroy(){destroyed=true;clearTimeout(submissionTimer);history?.destroy();if(!admin&&historyTarget)historyTarget.replaceChildren();annotations?.destroy();window.removeEventListener('beforeunload',beforeUnload);window.removeEventListener('focus',syncSubmission);host.oninput=null;host.onchange=null;host.onclick=null;}};
}
