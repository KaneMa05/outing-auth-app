import {writingCorrections} from './interview-writing-annotations.js?v=20261211-round3-feedback';
import {interviewReportDates,interviewReportTypes,interviewReportTypeLabel,preQuestionnaireReportType,renderInterviewFollowups} from './client/interview-report-content.mjs?v=20261213-round3-pre-questionnaire';
import {interviewRegionOptions,interviewReportRegions} from './client/interview-report-regions.mjs?v=20261214-round3-regions';
import {interviewReportClosesAt,interviewReportClosed} from './client/interview-report-deadline.mjs?v=20261218-round3-deadline';

const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const title='2026.3차 면접';
const giftMessage='작성시, 모두에게 작은 선물을 드립니다';
const deadlineLabel='12월 20일 오후 11시 59분 마감 (한국시간)';
const closedLabel='면접 질문 취합이 마감되었습니다.';
const defaultQuestionCount=5;
const preQuestionnaireQuestionCount=2;
const maxFollowups=5;
const writeAnswerLabel='내 답변 입력하기';
const tabLabels={pre_questionnaire:'사전질문지',job:'직무',personality:'인성'};
const statusLabels={question_only:'질문 제출 완료',submitted:'피드백 대기',approved:'피드백 완료'};
let closedByServer=false;
const failure=error=>({
  revision_conflict:'제출 내용이 바뀌었습니다. 내 제출 내역을 새로 불러온 뒤 다시 시도해주세요.',
  feedback_pending:'선생님이 답변을 확인 중입니다. 피드백을 받은 뒤 다시 제출할 수 있어요.',
  gift_contact_required:'선물 안내를 받을 휴대폰 번호를 입력해주세요.',
  report_types_required:'사전질문지·직무·인성에 질문을 한 개 이상 입력해주세요.',
  invalid_phone:'휴대폰 번호를 확인해주세요. 예시 010-1234-5678',
  not_enrolled:'면접반 등록과 이용 기간을 확인해주세요.',
  forbidden:'면접반 등록과 이용 기간을 확인해주세요.'
}[error.code]||'처리하지 못했습니다. 입력한 내용은 유지됩니다. 다시 시도해주세요.');

function watchReportClosure(onClose){
  let timer;
  function stop(){
    clearTimeout(timer);
    document.removeEventListener('visibilitychange',check);
  }
  function check(){
    clearTimeout(timer);
    const remaining=interviewReportClosesAt-Date.now();
    if(closedByServer||remaining<=0){
      stop();
      onClose();
    }else{
      timer=setTimeout(check,Math.min(remaining,2_147_483_647));
    }
  }
  document.addEventListener('visibilitychange',check);
  check();
  return stop;
}

function reportBannerCopy(closed){
  return `<span class="ip-report-banner-round">${title}</span>
    <strong>${closed?'면접 질문 취합 마감':'면접에서 어떤 질문을 받았나요?'}</strong>
    <span>${deadlineLabel}</span>${closed?'':`<span>${giftMessage}</span>`}
    <span class="ip-report-banner-cta">${closed?'내 제출·피드백 보기':'면접 질문 작성하기'} <span aria-hidden="true">→</span></span>`;
}

let watchingBanner=false;
export function interviewReportBanner(){
  const closed=closedByServer||interviewReportClosed();
  if(!closed&&!watchingBanner){
    watchingBanner=true;
    watchReportClosure(()=>{
      for(const copy of document.querySelectorAll('[data-interview-reports] .ip-report-banner-copy')){
        copy.innerHTML=reportBannerCopy(true);
      }
    });
  }
  return `<button type="button" class="ip-report-banner" data-interview-reports>
    <span class="ip-report-banner-copy">${reportBannerCopy(closed)}</span>
    <span class="ip-report-banner-art" aria-hidden="true"><span class="ip-report-gift"><i></i><i></i></span></span>
  </button>`;
}

export function mountInterviewReports(host,{request,onBack}){
  host.innerHTML=`<section class="ip-report-page" aria-labelledby="ip-report-title">
    <header class="ip-report-header">
    <button type="button" class="ip-btn ip-report-back" data-report-back><span aria-hidden="true">‹</span> 뒤로</button>
    <p>${title}</p><div class="ip-report-title-row"><h1 id="ip-report-title" tabindex="-1">면접 질문 기록</h1>
      <button type="button" class="ip-btn" data-report-view>내 제출·피드백</button></div>
    <p>${deadlineLabel}</p>
    <p class="ip-report-gift-message" data-report-gift-message>${giftMessage}</p>
    <p role="status" data-report-closed hidden>${closedLabel}</p></header>
    <nav class="ip-report-nav" aria-label="면접 유형">
      <button type="button" class="ip-btn" data-report-type="" hidden>전체</button>
      ${Object.entries(interviewReportTypes).map(([type,label])=>`<button type="button" class="ip-btn" data-report-type="${type}">${tabLabels[type]||label}</button>`).join('')}
    </nav>
    <div class="ip-report-body">
      <p class="ip-message" role="status" data-report-message></p>
      <fieldset class="ip-report-gift-contact" data-report-gift-contact hidden>
        <label>선물 받을 휴대폰 번호<input name="giftPhone" type="tel" inputmode="tel" autocomplete="tel" maxlength="24" form="ip-round3-report" required placeholder="010-1234-5678" aria-describedby="ip-report-gift-contact-help"></label>
        <p class="ip-help" id="ip-report-gift-contact-help">선물 전달 안내에 사용합니다.</p>
        <button type="button" class="ip-btn" data-report-gift-contact-save hidden>연락처만 저장</button>
      </fieldset>
      <form id="ip-round3-report" data-report-form>
        <p class="ip-help">사전질문지·직무·인성에 질문을 한 개 이상 작성하면 전체 제출할 수 있어요.<span data-report-feedback-help hidden><br>답변을 입력하면 피드백까지 해드립니다.</span></p>
        <fieldset data-report-inputs>
          <label class="ip-report-region-picker">응시 지역청
            <select name="interviewRegion" aria-label="응시 지역청" required><option value="">응시 지역청 선택</option>${interviewRegionOptions()}</select>
          </label>
          <div class="ip-report-date-picker" role="group" aria-labelledby="ip-report-date-label">
            <span id="ip-report-date-label">면접 날짜 <small>선택</small></span>
            <div class="ip-report-date-buttons">${Object.entries(interviewReportDates).map(([date,label])=>
              `<button type="button" class="ip-btn" data-report-date="${date}" aria-pressed="false">${label}</button>`).join('')}</div>
          </div>
          ${Object.keys(interviewReportTypes).map(type=>`<div class="ip-report-questions" data-report-questions="${type}"></div>`).join('')}
          <footer class="ip-report-actions"><div class="ip-report-action-buttons">
            <button type="button" class="ip-btn" data-report-add>＋ 질문 추가</button>
            <button type="submit" class="ip-btn ip-primary" data-report-submit>전체 제출하기</button>
          </div></footer>
        </fieldset>
      </form>
      <section data-report-records hidden aria-label="내 제출·피드백"></section>
    </div></section>`;

  const screen=host.querySelector('.ip-report-page');
  const form=screen.querySelector('[data-report-form]');
  const inputs=form.querySelector('fieldset');
  const region=form.elements.interviewRegion;
  const giftContact=screen.querySelector('[data-report-gift-contact]');
  const giftPhone=form.elements.giftPhone;
  const saveContactButton=giftContact.querySelector('[data-report-gift-contact-save]');
  const questionGroups=Object.fromEntries(Array.from(form.querySelectorAll('[data-report-questions]'),node=>[node.dataset.reportQuestions,node]));
  const addButton=form.querySelector('[data-report-add]');
  const feedbackHelp=form.querySelector('[data-report-feedback-help]');
  const dateButtons=form.querySelectorAll('[data-report-date]');
  const submittedTypes=new Set();
  const viewButton=screen.querySelector('[data-report-view]');
  const closedMessage=screen.querySelector('[data-report-closed]');
  const giftMessageNode=screen.querySelector('[data-report-gift-message]');
  const records=screen.querySelector('[data-report-records]');
  const message=screen.querySelector('[data-report-message]');
  const viewport=window.visualViewport;
  let destroyed=false,saving=false,page=0,loadVersion=0;
  let collectionClosed=false;
  let formType=preQuestionnaireReportType,recordType='';
  let selectedDate=null,dateChanged=false,regionChanged=false;
  let hasContact=false,hasSubmitted=false;
  let answers=new Map();
  const say=(text,error=false)=>{message.textContent=text;message.dataset.error=String(error);};
  const fields=(type=formType)=>Array.from(questionGroups[type].children);
  const editableAnswers=()=>Array.from(records.querySelectorAll('textarea'));
  const hasDraft=()=>[giftPhone,...form.querySelectorAll('textarea'),...editableAnswers()].some(field=>field.value.trim());
  const canLeave=()=>!saving&&(collectionClosed||!hasDraft()||confirm('제출하지 않은 내용이 있습니다. 이 페이지를 나갈까요?'));
  const destroy=()=>{
    if(destroyed)return;
    destroyed=true;
    stopWatchingClosure();
    window.removeEventListener('beforeunload',beforeUnload);
    viewport?.removeEventListener('resize',syncFooter);
    viewport?.removeEventListener('scroll',syncFooter);
    screen.remove();
  };
  function beforeUnload(event){
    if(saving||!collectionClosed&&hasDraft()){event.preventDefault();event.returnValue='';}
  }
  function updateQuestions(){
    const cards=fields();
    addButton.hidden=formType===preQuestionnaireReportType;
    addButton.disabled=addButton.hidden||cards.length===10;
    cards.forEach((card,index)=>{
      card.querySelector('h3').textContent='질문 '+(index+1);
      const remove=card.querySelector('[data-report-remove]');
      if(!remove)return;
      remove.hidden=cards.length===1;
      remove.setAttribute('aria-label','질문 '+(index+1)+' 삭제');
    });
  }
  function makeQuestion(type){
    const questionOnly=type===preQuestionnaireReportType;
    const card=document.createElement('section');
    card.className='ip-report-question';
    card.dataset.reportId=crypto.randomUUID();
    card.innerHTML=`<div class="ip-report-question-header">
        <h3 id="question-${card.dataset.reportId}"></h3>
        ${questionOnly?'':`<div class="ip-report-question-actions">
          <button type="button" class="ip-btn ip-report-answer-toggle" data-report-toggle aria-expanded="false" aria-controls="answer-${card.dataset.reportId}">${writeAnswerLabel}</button>
          <button type="button" class="ip-btn ip-report-remove" data-report-remove>삭제</button>
        </div>`}
      </div>
      <textarea name="question" aria-labelledby="question-${card.dataset.reportId}" rows="2" maxlength="1000" placeholder="${questionOnly?'사전질문지에 나온 질문을 적어주세요.':'면접에서 받은 질문을 적어주세요.'}"></textarea>
      ${questionOnly?'':`<div class="ip-report-followup-fields" data-report-followups></div>
      <button type="button" class="ip-btn ip-report-followup-add" data-report-followup-add><span aria-hidden="true">＋</span> 꼬리질문 추가</button>
      <label id="answer-${card.dataset.reportId}" hidden>나의 답변<textarea name="answer" rows="4" maxlength="4000" placeholder="면접에서 어떻게 답했는지 적어주세요." disabled></textarea></label>`}`;
    return card;
  }
  function resetQuestions(type){
    const length=type===preQuestionnaireReportType?preQuestionnaireQuestionCount:defaultQuestionCount;
    questionGroups[type].replaceChildren(...Array.from({length},()=>makeQuestion(type)));
  }
  function updateFollowups(card){
    const followups=card.querySelector('[data-report-followups]').children;
    card.querySelector('[data-report-followup-add]').disabled=followups.length===maxFollowups;
    for(const [index,row] of Array.from(followups).entries()){
      const label='꼬리질문 '+(index+1);
      row.querySelector('label').textContent=label;
      row.querySelector('[data-report-followup-remove]').setAttribute('aria-label',label+' 삭제');
    }
  }
  function addFollowup(card){
    const id='followup-'+crypto.randomUUID();
    const row=document.createElement('div');
    row.className='ip-report-followup-field';
    row.innerHTML=`<div class="ip-report-followup-header"><label for="${id}"></label>
      <button type="button" class="ip-btn ip-report-remove" data-report-followup-remove>삭제</button></div>
      <textarea id="${id}" name="followup" rows="2" maxlength="600" placeholder="이 질문에 이어 받은 질문을 적어주세요."></textarea>`;
    card.querySelector('[data-report-followups]').append(row);
    updateFollowups(card);
    row.querySelector('textarea').focus();
  }
  function renderRecords(data){
    answers=new Map(data.writings.map(writing=>[writing.item_id,writing]));
    records.innerHTML=data.writings.map(writing=>{
      const id=escapeHtml(writing.item_id);
      const status=writing.submission_status==='needs_revision'?'approved':writing.submission_status;
      const label=statusLabels[status]||'질문 제출 완료';
      const interviewDate=interviewReportDates[writing.interview_date];
      const questionOnly=writing.interview_type===preQuestionnaireReportType;
      return `<article class="ip-report-question ip-report-record">
        <div class="ip-report-record-meta"><span class="ip-badge">${interviewReportTypeLabel(writing.interview_type)}</span>
          ${interviewDate?`<span class="ip-badge">면접일 ${interviewDate}</span>`:''}<span class="ip-badge ${escapeHtml(status)}">${label}</span></div>
        <h3>${escapeHtml(writing.prompt_snapshot)}</h3>
        ${questionOnly?'':`${renderInterviewFollowups(writing.followups,{expanded:true})}
        ${writing.submitted_at?`<details><summary>제출한 답변 보기</summary><p class="ip-review-text">${escapeHtml(writing.body)}</p></details>`:''}
        ${writingCorrections(writing,{heading:'피드백'})}
        ${status==='approved'&&!writing.feedback&&!writing.annotation_marks?.length?'<p class="ip-help">선생님이 답변을 확인했습니다.</p>':''}
        ${!collectionClosed&&!writing.submitted_at?`<details data-report-answer-editor><summary>${writeAnswerLabel}</summary>
          <form data-report-answer="${id}"><fieldset><label>나의 답변<textarea rows="4" name="answer" maxlength="4000" required></textarea></label>
          <button class="ip-btn ip-primary" type="submit">답변 제출</button></fieldset></form></details>`:''}`}
      </article>`;
    }).join('')||'<p class="ip-empty">아직 제출한 면접 질문이 없습니다.</p>';
    if(data.total>data.pageSize){
      records.insertAdjacentHTML('beforeend',`<div class="ip-toolbar ip-report-pagination">
        <button type="button" class="ip-btn" data-report-page="-1" ${page===0?'disabled':''}>이전</button>
        <span>${page+1} / ${Math.ceil(data.total/data.pageSize)}</span>
        <button type="button" class="ip-btn" data-report-page="1" ${(page+1)*data.pageSize>=data.total?'disabled':''}>다음</button></div>`);
    }
  }
  async function loadRecords(){
    if(destroyed)return;
    const version=++loadVersion;
    records.innerHTML='<p role="status">제출 내역을 불러오는 중…</p>';
    try{
      const data=await request('interview_report_list',{page,interviewType:recordType});
      if(!destroyed&&version===loadVersion)renderRecords(data);
    }catch{
      if(!destroyed&&version===loadVersion)records.innerHTML='<p role="alert">제출 내역을 불러오지 못했습니다.</p><button type="button" class="ip-btn" data-report-retry>다시 시도</button>';
    }
  }
  function syncTypeTabs(){
    viewButton.textContent=form.hidden?'질문 작성':formType===preQuestionnaireReportType?'내 제출 내역':'내 제출·피드백';
    records.setAttribute('aria-label',recordType===preQuestionnaireReportType?'내 제출 내역':'내 제출·피드백');
    for(const button of screen.querySelectorAll('[data-report-type]')){
      const type=button.dataset.reportType;
      button.hidden=!form.hidden&&type==='';
      if(type===(form.hidden?recordType:formType))button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
  }
  function syncForm(){
    for(const [type,group] of Object.entries(questionGroups))group.hidden=type!==formType;
    feedbackHelp.hidden=formType===preQuestionnaireReportType;
    updateQuestions();
    syncTypeTabs();
    syncDates();
    syncGiftContact();
  }
  function syncDates(){
    for(const button of dateButtons)button.setAttribute('aria-pressed',String(button.dataset.reportDate===selectedDate));
  }
  function syncGiftContact(){
    giftContact.hidden=collectionClosed||hasContact||(form.hidden&&!hasSubmitted);
    giftPhone.disabled=giftContact.hidden||saving;
    saveContactButton.hidden=!hasSubmitted;
    saveContactButton.disabled=saving;
    if(hasContact)giftPhone.value='';
  }
  async function loadDefaults(){
    try{
      const defaults=await request('interview_report_gift_defaults');
      if(destroyed)return;
      const {interviewDate,interviewRegion}=defaults;
      if(!dateChanged&&Object.hasOwn(interviewReportDates,interviewDate))selectedDate=interviewDate;
      if(!regionChanged&&Object.hasOwn(interviewReportRegions,interviewRegion))region.value=interviewRegion;
      hasContact=hasContact||defaults.hasContact===true;
      hasSubmitted=hasSubmitted||defaults.hasSubmitted===true;
      for(const type of defaults.submittedTypes??[])submittedTypes.add(type);
      syncDates();
      syncGiftContact();
    }catch{
      // The form can still accept dates and regions when saved defaults are unavailable.
    }
  }
  function switchView(view){
    if(saving&&!collectionClosed)return;
    const writing=view==='write';
    form.hidden=!writing;
    records.hidden=writing;
    window.scrollTo({top:0,behavior:'instant'});
    const load=!writing&&(collectionClosed||!editableAnswers().some(field=>field.value.trim()));
    if(load&&!collectionClosed&&formType===preQuestionnaireReportType){recordType=formType;page=0;}
    syncTypeTabs();
    syncGiftContact();
    if(load)void loadRecords();
  }
  function closeCollection(){
    if(collectionClosed)return;
    collectionClosed=true;
    closedMessage.hidden=false;
    giftMessageNode.hidden=true;
    viewButton.hidden=true;
    inputs.disabled=true;
    if(!form.hidden){
      recordType='';
      switchView('records');
    }
    for(const editor of records.querySelectorAll('[data-report-answer-editor]')){
      editor.querySelector('fieldset').disabled=true;
      editor.hidden=true;
    }
    syncGiftContact();
  }
  function isClosed(){
    if(closedByServer||interviewReportClosed())closeCollection();
    return collectionClosed;
  }
  function focusQuestionError(type,field,text){
    formType=type;
    syncForm();
    say(text,true);
    field.focus();
  }
  function collectSubmission(){
    const groups=[];
    for(const type of Object.keys(questionGroups)){
      const items=[];
      for(const card of fields(type)){
        const questionField=card.querySelector('[name=question]');
        const answerField=card.querySelector('[name=answer]');
        const question=questionField.value.trim();
        const answer=!answerField||answerField.disabled?null:answerField.value.trim();
        const followups=Array.from(card.querySelectorAll('[name=followup]'),field=>field.value.trim()).filter(Boolean);
        if(!question&&!answer&&!followups.length)continue;
        if(!question||answer===''){
          focusQuestionError(type,question?answerField:questionField,
            question?'선택한 답변을 입력하거나 답변 입력을 취소해주세요.':'꼬리질문이나 답변에 해당하는 면접 질문도 입력해주세요.');
          return;
        }
        items.push({id:card.dataset.reportId,question,answer,followups});
      }
      if(items.length)groups.push({interviewType:type,items});
      else if(!submittedTypes.has(type)){
        focusQuestionError(type,questionGroups[type].querySelector('[name=question]'),`${tabLabels[type]} 탭에 질문을 한 개 이상 입력해주세요.`);
        return;
      }
    }
    if(!groups.length){
      focusQuestionError(formType,questionGroups[formType].querySelector('[name=question]'),'면접 질문을 한 개 이상 입력해주세요.');
      return;
    }
    return groups;
  }
  async function submit(event){
    const target=event.target;
    event.preventDefault();
    if(saving||isClosed())return;
    if(target===form){
      const groups=collectSubmission();
      if(!groups)return;
      dateChanged=regionChanged=true;
      const payload={groups,interviewDate:selectedDate,interviewRegion:region.value};
      if(!hasContact)payload.giftPhone=giftPhone.value.trim();
      if(!await save(inputs,'interview_report_submit_all',payload))return;
      hasContact=hasSubmitted=true;
      for(const {interviewType} of groups){
        resetQuestions(interviewType);
        submittedTypes.add(interviewType);
      }
      if(collectionClosed){
        await loadRecords();say('면접 질문을 제출했습니다.');
        return;
      }
      if(!editableAnswers().some(field=>field.value.trim())){recordType='';page=0;}
      syncForm();
      say(`면접 질문을 제출했습니다. ${viewButton.textContent}에서 확인할 수 있어요.`);
      window.scrollTo({top:0,behavior:'instant'});
      viewButton.focus({preventScroll:true});
    }else if(target.matches('[data-report-answer]')){
      const writing=answers.get(target.dataset.reportAnswer);
      const answer=target.elements.namedItem('answer');
      if(!writing||!answer.value.trim()){say('답변 내용을 입력해주세요.',true);return;}
      if(!await save(target.querySelector('fieldset'),'interview_report_answer',{itemId:writing.item_id,revision:writing.revision,text:answer.value.trim()}))return;
      await loadRecords();say('답변을 제출했습니다. 선생님의 피드백을 기다려주세요.');
    }
  }
  async function saveGiftContact(){
    if(!giftPhone.reportValidity())return;
    if(!await save(giftContact,'interview_report_gift_contact_save',{giftPhone:giftPhone.value.trim()}))return;
    hasContact=true;
    syncGiftContact();
    say('선물 안내 연락처를 등록했습니다.');
  }
  async function save(fieldset,action,payload){
    if(isClosed())return false;
    saving=true;fieldset.disabled=true;syncGiftContact();say('제출하는 중…');
    try{await request(action,payload);return !destroyed;}
    catch(error){
      if(error.code==='gift_contact_required')hasContact=false;
      if(!destroyed){
        if(error.code==='interview_report_closed'){
          closedByServer=true;
          closeCollection();
          say('');
        }
        else say(failure(error),true);
      }
      return false;
    }
    finally{saving=false;fieldset.disabled=collectionClosed;if(!destroyed)syncGiftContact();}
  }
  function syncFooter(){
    const covered=viewport?Math.max(0,Math.round(window.innerHeight-viewport.height-viewport.offsetTop)):0;
    screen.style.setProperty('--report-viewport-bottom',covered+'px');
  }
  screen.addEventListener('submit',submit);
  form.addEventListener('input',()=>{if(message.dataset.error==='true')say('');});
  region.addEventListener('change',()=>{regionChanged=true;});
  screen.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button||button.disabled||saving)return;
    if(button.hasAttribute('data-report-back')){onBack();return;}
    if(button===viewButton){if(!isClosed()){say('');switchView(form.hidden?'write':'records');}return;}
    if(button===saveContactButton){void saveGiftContact();return;}
    if(button.dataset.reportDate){
      const date=button.dataset.reportDate;
      dateChanged=true;
      selectedDate=selectedDate===date?null:date;
      syncDates();
      return;
    }
    if(button.hasAttribute('data-report-type')){
      const type=button.dataset.reportType;
      if(form.hidden){
        if(!collectionClosed&&editableAnswers().some(field=>field.value.trim())&&
          (recordType===type||!confirm('입력 중인 답변이 있습니다. 다른 유형으로 이동할까요?')))return;
        recordType=type;page=0;syncTypeTabs();void loadRecords();
      }else if(formType!==type){
        formType=type;syncForm();
      }
      say('');
      return;
    }
    if(button.hasAttribute('data-report-add')){
      const card=makeQuestion(formType);
      questionGroups[formType].append(card);updateQuestions();
      card.querySelector('[name=question]').focus();
      return;
    }
    if(button.hasAttribute('data-report-remove')){button.closest('[data-report-id]').remove();updateQuestions();addButton.focus();return;}
    if(button.hasAttribute('data-report-followup-add')){addFollowup(button.closest('[data-report-id]'));return;}
    if(button.hasAttribute('data-report-followup-remove')){
      const card=button.closest('[data-report-id]');
      button.closest('.ip-report-followup-field').remove();
      updateFollowups(card);
      card.querySelector('[data-report-followup-add]').focus();
      return;
    }
    if(button.hasAttribute('data-report-toggle')){
      const answer=button.closest('[data-report-id]').querySelector('[name=answer]');
      const show=answer.disabled;
      answer.disabled=!show;answer.closest('label').hidden=!show;
      button.setAttribute('aria-expanded',String(show));
      button.textContent=show?'답변 입력 취소':writeAnswerLabel;
      if(show)answer.focus();
    }
    if(button.dataset.reportPage){
      if(!collectionClosed&&editableAnswers().some(field=>field.value.trim())&&!confirm('입력 중인 답변이 있습니다. 다른 페이지로 이동할까요?'))return;
      page+=Number(button.dataset.reportPage);void loadRecords();
    }
    if(button.hasAttribute('data-report-retry'))void loadRecords();
  });
  for(const type of Object.keys(interviewReportTypes))resetQuestions(type);
  syncForm();
  const stopWatchingClosure=watchReportClosure(closeCollection);
  if(!collectionClosed)void loadDefaults();
  screen.querySelector('h1').focus({preventScroll:true});
  viewport?.addEventListener('resize',syncFooter);
  viewport?.addEventListener('scroll',syncFooter);
  syncFooter();
  window.addEventListener('beforeunload',beforeUnload);
  return {canLeave,destroy};
}
