import {interviewReportDates,interviewReportTypes,interviewReportTypeLabel,preQuestionnaireReportType,renderInterviewFollowups} from './client/interview-report-content.mjs?v=20261213-round3-pre-questionnaire';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const kinds={introduction:'자기소개',motivation:'지원동기',public_service:'공직관'};
const writingStatuses={submitted:'확인 대기',needs_revision:'보완요청',approved:'첨삭완료 (수고하셨습니다.)'};
const date=v=>v?new Date(v).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
export function mountWritingBoard(host,{request,canWrite=false,interviewReports=false}){
 const statuses=interviewReports?{submitted:'확인 대기',approved:'피드백 완료',question_only:'질문만 제출',needs_revision:'기존 피드백'}:writingStatuses;
 const heading=interviewReports?'2026.3차 면접 제출물':'제출물 첨삭 게시판';
 const help=interviewReports?'면접에서 받은 질문과 수강생 답변을 확인하세요. 피드백 요청은 질문별로 첨삭할 수 있습니다.':'제출한 답변을 열어 원문에 표시하고 학생에게 전달하세요. 학생별 최신 제출이 한 줄씩 표시됩니다.';
 const listAction=interviewReports?'admin_interview_report_board':'admin_writing_board';
 const initialFilter={search:'',status:'submitted',...(interviewReports?{interviewType:''}:{kind:''})};
 let destroyed=false,version=0,page=0,data=null,loading=false,filter={...initialFilter};
 const canLeave=()=>true;
 host.innerHTML=`<section class="ip-panel"><div class="ip-row"><div><h3 data-board-heading>${heading}</h3><p class="ip-help" data-board-help>${help}</p></div></div>
  <form data-board-filter class="ip-board-filter"><label>${interviewReports?'질문':'제목'} · 학생 검색<input name="search" maxlength="200" placeholder="${interviewReports?'질문':'제목'}, 이름, 수험번호 또는 학생 ID"></label>${interviewReports?`<label>면접 유형<select name="interviewType"><option value="">전체 유형</option>${Object.entries(interviewReportTypes).map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}<option value="unclassified">미분류</option></select></label>`:`<label>제출 항목<select name="kind"><option value="">전체 항목</option>${Object.entries(kinds).map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label>`}<label>처리 상태<select name="status">${Object.entries(statuses).map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label><button class="ip-btn ip-primary">검색</button><button type="button" class="ip-btn" data-board-action="reset">초기화</button></form></section>
  ${interviewReports?'':'<p class="ip-help">기본 목록에는 관리자가 확인할 제출물만 표시합니다. 보완요청·첨삭완료 건수를 누르면 해당 기록을 확인할 수 있습니다.</p>'}<p data-board-message role="status"></p><div data-board-results aria-live="polite"></div>`;
 const results=host.querySelector('[data-board-results]');
 const message=host.querySelector('[data-board-message]');
 const filterForm=host.querySelector('[data-board-filter]');
 const statusSelect=filterForm.elements.status;
 const syncStatusSelect=()=>{
  statusSelect.disabled=filterForm.elements.interviewType?.value===preQuestionnaireReportType;
  if(statusSelect.disabled)statusSelect.value='question_only';
 };
 const fail=()=>{results.innerHTML='<p role="alert">제출 목록을 불러오지 못했습니다. 다시 시도해주세요.</p><button type="button" class="ip-btn" data-board-action="reload">다시 시도</button>';};
 const itemTitle=submission=>interviewReports?submission.prompt_snapshot:kinds[submission.kind];
 function tableRow(submission,index){
  const name=esc(submission.name),item=esc(itemTitle(submission));
  const reviewable=submission.submission_status!=='question_only'&&submission.interview_type!==preQuestionnaireReportType;
  const verb=canWrite?'첨삭':'조회';
  const status=interviewReports&&submission.submission_status==='needs_revision'?'approved':submission.submission_status;
  return `<tr><td>${data.total-page*data.pageSize-index}</td><td><strong>${name}</strong><small>${esc(submission.track)} · ${esc(submission.exam_number)}</small></td>
   <td>${interviewReports?`<span class="ip-badge">${interviewReportTypeLabel(submission.interview_type)}</span> <span>${item}</span>${renderInterviewFollowups(submission.followups)}`:item}</td><td>${submission.submission_round?`${submission.submission_round}차`:'—'}</td>
   ${interviewReports?`<td>${interviewReportDates[submission.interview_date]||'—'}</td>`:''}<td>${esc(date(submission.submitted_at))}</td>
   <td><div class="ip-board-actions">${reviewable?`<button type="button" class="ip-btn" data-board-open="${index}" aria-label="${name} ${item} ${verb} 새 창 열기">${verb}</button>`:''}
   ${canWrite?`<button type="button" class="ip-btn ip-danger" data-board-delete="${index}" aria-label="${name} ${item} 제출물 삭제">삭제</button>`:''}</div></td>
   <td><span class="ip-badge ${esc(status)}">${statuses[status]}</span></td></tr>`;
 }
 function render(){
  const pending=filter.status==='submitted';
  const questionOnlyType=filter.interviewType===preQuestionnaireReportType;
  host.querySelector('[data-board-help]').textContent=questionOnlyType?'수강생이 제출한 사전질문지를 확인하세요.':help;
  const completedLabel=interviewReports?statuses.approved:'첨삭완료';
  const stateLabel={submitted:'관리자 처리 대기',needs_revision:interviewReports?statuses.needs_revision:'학생 보완 대기',approved:completedLabel,question_only:'질문만 제출'}[filter.status];
  const summary=questionOnlyType?[]:[['submitted','pending','확인 대기',data.pending],['approved','completed',completedLabel,data.approved]];
  if(interviewReports){
   summary.push(['question_only','questions','질문만 제출',data.questionOnly]);
   host.querySelector('[name=status] option[value=needs_revision]').hidden=!data.revision&&filter.status!=='needs_revision';
   if(data.revision)summary.push(['needs_revision','revision',statuses.needs_revision,data.revision]);
  }else summary.splice(1,0,['needs_revision','revision',statuses.needs_revision,data.revision]);
  host.querySelector('[data-board-heading]').textContent=interviewReports||pending?heading:filter.status==='needs_revision'?'보완요청 제출물':'첨삭완료 제출물';
  results.innerHTML=`<div class="ip-review-summary">${summary.map(([status,action,label,count])=>`<button type="button" class="ip-board-summary-button" data-board-action="${action}" aria-pressed="${filter.status===status}" aria-label="${label} ${count}건 목록 보기">${label}<strong>${count}</strong></button>`).join('')}</div><div class="ip-row"><p>${stateLabel} <strong>${data.total}건</strong></p><div class="ip-toolbar">${!pending&&!questionOnlyType?'<button type="button" class="ip-btn" data-board-action="active">제출물 게시판으로</button>':''}<button type="button" class="ip-btn" data-board-action="reload">목록 새로고침</button></div></div>
   <div class="ip-panel ip-table-wrap"><table class="ip-board-table${interviewReports?' ip-interview-report-board':''}"><caption class="ip-help">최근 제출 순${questionOnlyType?'':' · 첨삭 또는 조회 버튼으로 답변 새 창 열기'}</caption><thead><tr><th scope="col">번호</th><th scope="col">학생</th><th scope="col">${interviewReports?'받은 질문':'항목'}</th><th scope="col">차수</th>${interviewReports?'<th scope="col">면접일</th>':''}<th scope="col">제출일</th><th scope="col">관리</th><th scope="col">처리상태</th></tr></thead><tbody>${data.submissions.map(tableRow).join('')||`<tr><td colspan="${interviewReports?8:7}" class="ip-empty">조건에 맞는 제출물이 없습니다.</td></tr>`}</tbody></table></div>
   <div class="ip-toolbar"><button type="button" class="ip-btn" data-board-action="prev" ${page===0?'disabled':''}>이전</button><span>${page+1} / ${Math.max(1,Math.ceil(data.total/data.pageSize))} 페이지</span><button type="button" class="ip-btn" data-board-action="next" ${(page+1)*data.pageSize>=data.total?'disabled':''}>다음</button></div>`;
 }
 async function load(){
  const current=++version;loading=true;
  results.setAttribute('aria-busy','true');
  try{
   const next=await request(listAction,{...filter,page});if(destroyed||current!==version)return;
   if(page>0&&page*next.pageSize>=next.total){page=Math.max(0,Math.ceil(next.total/next.pageSize)-1);return load();}
   data=next;render();
  }catch(e){if(!destroyed&&current===version)fail();}
  finally{if(current===version){loading=false;results.removeAttribute('aria-busy');}}
 }
 function open(index){
  const submission=data?.submissions[index];if(!submission)return;
  const url=new URL('./interview-writing-review.html',location.href);
  url.search=new URLSearchParams({studentId:submission.student_id,kind:interviewReports?'interview_2026_round3':submission.kind,itemId:submission.item_id||''}).toString();
  url.hash=new URLSearchParams({name:submission.name}).toString();
  // Open synchronously in the click handler so the browser treats this as a user action.
  const availableWidth=window.screen.availWidth||1120,availableHeight=window.screen.availHeight||900;
  const width=Math.min(1120,availableWidth),height=Math.min(900,availableHeight);
  const left=Math.round((window.screen.availLeft??0)+(availableWidth-width)/2),top=Math.round((window.screen.availTop??0)+(availableHeight-height)/2);
  message.replaceChildren();
  let popup=null;
  try{popup=window.open(url.href,'_blank',`popup=yes,width=${width},height=${height},left=${left},top=${top}`);}catch{}
  message.textContent=popup?'첨삭 창을 열었습니다. 창이 보이지 않으면 다음 링크를 눌러주세요. ':'새 창이 열리지 않았습니다. 다음 링크를 눌러주세요. ';
  const link=document.createElement('a');link.href=url.href;link.target='_blank';link.rel='noopener';link.textContent='첨삭 새 창 열기';message.append(link);
  if(popup){try{popup.opener=null;popup.focus();}catch{}}
 }
 async function remove(index){
  const submission=data?.submissions[index];if(!canWrite||!submission)return;
  if(!confirm(`${submission.name} · ${itemTitle(submission)} 제출물을 게시판에서 삭제할까요?\n학생 원문과 첨삭 이력은 보존됩니다.`))return;
  message.textContent='삭제하는 중…';loading=true;
  host.querySelectorAll('[data-board-delete],[data-board-open]').forEach(n=>n.disabled=true);
  try{
   await request(interviewReports?'admin_interview_report_delete':'admin_writing_delete',{
    targetStudentId:submission.student_id,...(interviewReports?{}:{kind:submission.kind}),itemId:submission.item_id||'',revision:submission.revision
   });
   if(destroyed)return;message.textContent='게시판에서 삭제했습니다.';await load();
  }catch(error){
   if(destroyed)return;
   message.textContent=error.code==='revision_conflict'?'제출물이 변경되었습니다. 목록을 새로고침한 뒤 다시 확인해주세요.':'삭제하지 못했습니다. 잠시 후 다시 시도해주세요.';
   host.querySelectorAll('[data-board-delete],[data-board-open]').forEach(n=>n.disabled=false);
  }finally{loading=false;}
 }
 host.onsubmit=e=>{
  e.preventDefault();e.stopPropagation();if(e.target!==filterForm||!canLeave())return;
  syncStatusSelect();
  const status=Object.hasOwn(statuses,statusSelect.value)?statusSelect.value:'submitted';
  filter={...Object.fromEntries(new FormData(filterForm)),status};
  message.replaceChildren();statusSelect.value=status;page=0;load();
 };
 const showStatus=status=>{
  filter={...filter,status};
  if(interviewReports)filterForm.elements.interviewType.value=filter.interviewType;
  syncStatusSelect();statusSelect.value=status;page=0;load();
 };
 host.onclick=e=>{
  e.stopPropagation();const b=e.target.closest('[data-board-action],[data-board-open],[data-board-delete]');if(!b||b.disabled)return;
  // A focus-triggered list refresh must not swallow the first review click.
  if(b.dataset.boardOpen!==undefined){open(Number(b.dataset.boardOpen));return;}
  if(loading||!canLeave())return;
  if(b.dataset.boardDelete!==undefined){void remove(Number(b.dataset.boardDelete));return;}
  switch(b.dataset.boardAction){
   case 'completed':showStatus('approved');break;
   case 'questions':showStatus('question_only');break;
   case 'revision':showStatus('needs_revision');break;
   case 'pending':case 'active':showStatus('submitted');break;
   case 'reset':filterForm.reset();syncStatusSelect();filter={...initialFilter};message.replaceChildren();page=0;load();break;
   case 'prev':if(page>0){page--;load();}break;
   case 'next':if(data&&(page+1)*data.pageSize<data.total){page++;load();}break;
   case 'reload':load();break;
  }
 };
 host.oninput=e=>e.stopPropagation();host.onchange=e=>{e.stopPropagation();if(e.target.name==='interviewType')syncStatusSelect();};
 const refreshOnFocus=()=>{if(!destroyed&&!loading)load();};
 window.addEventListener('focus',refreshOnFocus);
 const ready=load();
 return {ready,canLeave,destroy(){destroyed=true;++version;window.removeEventListener('focus',refreshOnFocus);host.onclick=null;host.onsubmit=null;host.oninput=null;host.onchange=null;}};
}
