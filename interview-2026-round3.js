import {mountWritingHistory} from './interview-writing-ui.js?v=20261126-review-complete';
import {writingCorrections} from './interview-writing-annotations.js?v=20261120-history-bottom';
import {interviewReportDates,interviewReportTypes,interviewReportTypeLabel,renderInterviewFollowups} from './client/interview-report-content.mjs?v=20261211-round3-dates';

const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const title='2026.3차 면접';
const giftMessage='작성시, 모두에게 작은 선물을 드립니다';
const defaultQuestionCount=5;
const maxFollowups=5;
const writeAnswerLabel='내 답변 입력하기';
const statusLabels={question_only:'질문 제출 완료',submitted:'피드백 대기',needs_revision:'보완 요청',approved:'피드백 완료'};
const failure=error=>({
  revision_conflict:'제출 내용이 바뀌었습니다. 내 제출 내역을 새로 불러온 뒤 다시 시도해주세요.',
  feedback_pending:'선생님이 답변을 확인 중입니다. 피드백을 받은 뒤 다시 제출할 수 있어요.',
  not_enrolled:'면접반 등록과 이용 기간을 확인해주세요.',
  forbidden:'면접반 등록과 이용 기간을 확인해주세요.'
}[error.code]||'처리하지 못했습니다. 입력한 내용은 유지됩니다. 다시 시도해주세요.');

export function interviewReportBanner(){
  return `<button type="button" class="ip-report-banner" data-interview-reports>
    <span class="ip-report-banner-copy"><span class="ip-report-banner-round">${title}</span>
    <strong>면접에서 어떤 질문을 받았나요?</strong><span>${giftMessage}</span>
    <span class="ip-report-banner-cta">면접 질문 작성하기 <span aria-hidden="true">→</span></span></span>
    <span class="ip-report-banner-art" aria-hidden="true"><span class="ip-report-gift"><i></i><i></i></span></span>
  </button>`;
}

export function mountInterviewReports(host,{request,onBack}){
  host.innerHTML=`<section class="ip-report-page" aria-labelledby="ip-report-title">
    <header class="ip-report-header">
    <button type="button" class="ip-btn ip-report-back" data-report-back><span aria-hidden="true">‹</span> 뒤로</button>
    <p>${title}</p><div class="ip-report-title-row"><h1 id="ip-report-title" tabindex="-1">면접 질문 기록</h1>
      <button type="button" class="ip-btn" data-report-view>내 제출·피드백</button></div>
    <p class="ip-report-gift-message">${giftMessage}</p></header>
    <nav class="ip-report-nav" aria-label="면접 유형">
      <button type="button" class="ip-btn" data-report-type="" hidden>전체</button>
      ${Object.entries(interviewReportTypes).map(([type,label])=>`<button type="button" class="ip-btn" data-report-type="${type}">${label}</button>`).join('')}
    </nav>
    <div class="ip-report-body">
      <p class="ip-message" role="status" data-report-message></p>
      <form data-report-form>
        <p class="ip-help">기억나는 질문만 적어주세요.<br>답변을 입력하면 피드백까지 해드립니다.</p>
        <fieldset data-report-inputs>
          <div class="ip-report-date-picker" role="group" aria-labelledby="ip-report-date-label">
            <span id="ip-report-date-label">면접 날짜 <small>선택</small></span>
            <div class="ip-report-date-buttons">${Object.entries(interviewReportDates).map(([date,label])=>
              `<button type="button" class="ip-btn" data-report-date="${date}" aria-pressed="false">${label}</button>`).join('')}</div>
          </div>
          ${Object.keys(interviewReportTypes).map(type=>`<div class="ip-report-questions" data-report-questions="${type}"></div>`).join('')}
          <footer class="ip-report-actions"><div class="ip-report-action-buttons">
            <button type="button" class="ip-btn" data-report-add>＋ 질문 추가</button>
            <button type="submit" class="ip-btn ip-primary" data-report-submit></button>
          </div></footer>
        </fieldset>
      </form>
      <section data-report-records hidden aria-label="내 제출·피드백"></section>
    </div></section>`;

  const screen=host.querySelector('.ip-report-page');
  const form=screen.querySelector('[data-report-form]');
  const inputs=form.querySelector('fieldset');
  const questionGroups=Object.fromEntries(Array.from(form.querySelectorAll('[data-report-questions]'),node=>[node.dataset.reportQuestions,node]));
  const addButton=form.querySelector('[data-report-add]');
  const submitButton=form.querySelector('[data-report-submit]');
  const dateButtons=form.querySelectorAll('[data-report-date]');
  const selectedDates=new Map();
  const viewButton=screen.querySelector('[data-report-view]');
  const records=screen.querySelector('[data-report-records]');
  const message=screen.querySelector('[data-report-message]');
  const viewport=window.visualViewport;
  let destroyed=false,saving=false,page=0,loadVersion=0;
  let formType='job',recordType='';
  let history=[];
  let answers=new Map();
  const say=(text,error=false)=>{message.textContent=text;message.dataset.error=String(error);};
  const fields=()=>Array.from(questionGroups[formType].children);
  const editableAnswers=()=>Array.from(records.querySelectorAll('textarea'));
  const hasDraft=()=>[...form.querySelectorAll('textarea'),...editableAnswers()].some(field=>field.value.trim());
  const canLeave=()=>!saving&&(!hasDraft()||confirm('제출하지 않은 내용이 있습니다. 이 페이지를 나갈까요?'));
  const clearHistory=()=>{history.forEach(view=>view.destroy());history=[];};
  const destroy=()=>{
    if(destroyed)return;
    destroyed=true;clearHistory();
    window.removeEventListener('beforeunload',beforeUnload);
    viewport?.removeEventListener('resize',syncFooter);
    viewport?.removeEventListener('scroll',syncFooter);
    screen.remove();
  };
  function beforeUnload(event){
    if(saving||hasDraft()){event.preventDefault();event.returnValue='';}
  }
  function updateQuestions(){
    const cards=fields();
    addButton.disabled=cards.length===10;
    cards.forEach((card,index)=>{
      card.querySelector('h3').textContent='질문 '+(index+1);
      const remove=card.querySelector('[data-report-remove]');
      remove.hidden=cards.length===1;
      remove.setAttribute('aria-label','질문 '+(index+1)+' 삭제');
    });
  }
  function makeQuestion(){
    const card=document.createElement('section');
    card.className='ip-report-question';
    card.dataset.reportId=crypto.randomUUID();
    card.innerHTML=`<div class="ip-report-question-header">
        <h3 id="question-${card.dataset.reportId}"></h3>
        <div class="ip-report-question-actions">
          <button type="button" class="ip-btn ip-report-answer-toggle" data-report-toggle aria-expanded="false" aria-controls="answer-${card.dataset.reportId}">${writeAnswerLabel}</button>
          <button type="button" class="ip-btn ip-report-remove" data-report-remove>삭제</button>
        </div>
      </div>
      <textarea name="question" aria-labelledby="question-${card.dataset.reportId}" rows="2" maxlength="1000" placeholder="면접에서 받은 질문을 적어주세요."></textarea>
      <div class="ip-report-followup-fields" data-report-followups></div>
      <button type="button" class="ip-btn ip-report-followup-add" data-report-followup-add><span aria-hidden="true">＋</span> 꼬리질문 추가</button>
      <label id="answer-${card.dataset.reportId}" hidden>나의 답변<textarea name="answer" rows="4" maxlength="4000" placeholder="면접에서 어떻게 답했는지 적어주세요." disabled></textarea></label>`;
    return card;
  }
  function resetQuestions(type){
    questionGroups[type].replaceChildren(...Array.from({length:defaultQuestionCount},makeQuestion));
    if(type===formType)updateQuestions();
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
    clearHistory();
    answers=new Map(data.writings.map(writing=>[writing.item_id,writing]));
    records.innerHTML=data.writings.map(writing=>{
      const id=escapeHtml(writing.item_id);
      const status=writing.submission_status;
      const label=statusLabels[status]||'질문 제출 완료';
      const interviewDate=interviewReportDates[writing.interview_date];
      const editable=status!=='submitted'||writing.hidden;
      return `<article class="ip-report-question ip-report-record">
        <div class="ip-report-record-meta"><span class="ip-badge">${interviewReportTypeLabel(writing.interview_type)}</span>
          ${interviewDate?`<span class="ip-badge">면접일 ${interviewDate}</span>`:''}<span class="ip-badge ${escapeHtml(status)}">${label}</span></div>
        <h3>${escapeHtml(writing.prompt_snapshot)}</h3>
        ${renderInterviewFollowups(writing.followups,{expanded:true})}
        ${writing.submitted_at?`<details><summary>제출한 답변 보기</summary><p class="ip-review-text">${escapeHtml(writing.body)}</p></details>`:''}
        ${writingCorrections(writing)}
        ${status==='approved'&&!writing.feedback&&!writing.annotation_marks?.length?'<p class="ip-help">선생님이 답변을 확인했습니다.</p>':''}
        ${writing.submitted_at?`<div data-report-history="${id}"></div>`:''}
        ${editable?`<details><summary>${writing.submitted_at?'답변 보완해서 다시 제출':writeAnswerLabel}</summary>
          <form data-report-answer="${id}"><fieldset><label>나의 답변<textarea rows="4" name="answer" maxlength="4000" required></textarea></label>
          <button class="ip-btn ip-primary" type="submit">${writing.submitted_at?'보완 답변 제출':'답변 제출'}</button></fieldset></form></details>`:''}
      </article>`;
    }).join('')||'<p class="ip-empty">아직 제출한 면접 질문이 없습니다.</p>';
    if(data.total>data.pageSize){
      records.insertAdjacentHTML('beforeend',`<div class="ip-toolbar ip-report-pagination">
        <button type="button" class="ip-btn" data-report-page="-1" ${page===0?'disabled':''}>이전</button>
        <span>${page+1} / ${Math.ceil(data.total/data.pageSize)}</span>
        <button type="button" class="ip-btn" data-report-page="1" ${(page+1)*data.pageSize>=data.total?'disabled':''}>다음</button></div>`);
    }
    for(const target of records.querySelectorAll('[data-report-history]')){
      history.push(mountWritingHistory(target,{request:(_action,payload)=>request('interview_report_history',payload),kind:'interview_2026_round3',itemId:target.dataset.reportHistory}));
    }
  }
  async function loadRecords(){
    if(destroyed)return;
    const version=++loadVersion;
    clearHistory();
    records.innerHTML='<p role="status">제출 내역을 불러오는 중…</p>';
    try{
      const data=await request('interview_report_list',{page,interviewType:recordType});
      if(!destroyed&&version===loadVersion)renderRecords(data);
    }catch{
      if(!destroyed&&version===loadVersion)records.innerHTML='<p role="alert">제출 내역을 불러오지 못했습니다.</p><button type="button" class="ip-btn" data-report-retry>다시 시도</button>';
    }
  }
  function syncTypeTabs(){
    for(const button of screen.querySelectorAll('[data-report-type]')){
      const type=button.dataset.reportType;
      button.hidden=!form.hidden&&type==='';
      if(type===(form.hidden?recordType:formType))button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
  }
  function syncForm(){
    for(const [type,group] of Object.entries(questionGroups))group.hidden=type!==formType;
    submitButton.textContent=interviewReportTypes[formType]+' 질문 제출하기';
    updateQuestions();
    syncTypeTabs();
    syncDates();
  }
  function syncDates(){
    for(const button of dateButtons)button.setAttribute('aria-pressed',String(button.dataset.reportDate===selectedDates.get(formType)));
  }
  function switchView(view,load=true){
    if(saving)return;
    const writing=view==='write';
    form.hidden=!writing;
    records.hidden=writing;
    window.scrollTo({top:0,behavior:'instant'});
    viewButton.textContent=writing?'내 제출·피드백':'질문 작성';
    syncTypeTabs();
    if(!writing&&load&&!editableAnswers().some(field=>field.value.trim()))void loadRecords();
  }
  async function submit(event){
    const target=event.target;
    event.preventDefault();
    if(saving)return;
    if(target===form){
      const items=[];
      for(const card of fields()){
        const questionField=card.querySelector('[name=question]');
        const answerField=card.querySelector('[name=answer]');
        const question=questionField.value.trim();
        const answer=answerField.disabled?null:answerField.value.trim();
        const followups=Array.from(card.querySelectorAll('[name=followup]'),field=>field.value.trim()).filter(Boolean);
        if(!question&&!answer&&!followups.length)continue;
        if(!question||answer===''){
          say(question?'선택한 답변을 입력하거나 답변 입력을 취소해주세요.':'꼬리질문이나 답변에 해당하는 면접 질문도 입력해주세요.',true);
          (question?answerField:questionField).focus();
          return;
        }
        items.push({id:card.dataset.reportId,question,answer,followups});
      }
      if(!items.length){
        say('면접 질문을 한 개 이상 입력해주세요.',true);
        questionGroups[formType].querySelector('[name=question]').focus();
        return;
      }
      if(!await save(inputs,'interview_report_submit',{items,interviewType:formType,interviewDate:selectedDates.get(formType)??null}))return;
      resetQuestions(formType);
      selectedDates.delete(formType);
      syncDates();
      const keepRecordDraft=editableAnswers().some(field=>field.value.trim());
      if(!keepRecordDraft){recordType=formType;page=0;}
      switchView('records',false);
      if(!keepRecordDraft)await loadRecords();
      say('참여해주셔서 감사합니다. 면접 질문을 제출했습니다.');
    }else if(target.matches('[data-report-answer]')){
      const writing=answers.get(target.dataset.reportAnswer);
      const answer=target.elements.namedItem('answer');
      if(!writing||!answer.value.trim()){say('답변 내용을 입력해주세요.',true);return;}
      if(!await save(target.querySelector('fieldset'),'interview_report_answer',{itemId:writing.item_id,revision:writing.revision,text:answer.value.trim()}))return;
      await loadRecords();say('답변을 제출했습니다. 선생님의 피드백을 기다려주세요.');
    }
  }
  async function save(fieldset,action,payload){
    saving=true;fieldset.disabled=true;say('제출하는 중…');
    try{await request(action,payload);return !destroyed;}
    catch(error){if(!destroyed)say(failure(error),true);return false;}
    finally{saving=false;fieldset.disabled=false;}
  }
  function syncFooter(){
    const covered=viewport?Math.max(0,Math.round(window.innerHeight-viewport.height-viewport.offsetTop)):0;
    screen.style.setProperty('--report-viewport-bottom',covered+'px');
  }
  screen.addEventListener('submit',submit);
  form.addEventListener('input',()=>{if(message.dataset.error==='true')say('');});
  screen.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button||button.disabled||saving)return;
    if(button.hasAttribute('data-report-back')){onBack();return;}
    if(button===viewButton){say('');switchView(form.hidden?'write':'records');return;}
    if(button.dataset.reportDate){
      const date=button.dataset.reportDate;
      if(selectedDates.get(formType)===date)selectedDates.delete(formType);
      else selectedDates.set(formType,date);
      syncDates();
      return;
    }
    if(button.hasAttribute('data-report-type')){
      const type=button.dataset.reportType;
      if(form.hidden){
        if(editableAnswers().some(field=>field.value.trim())&&
          (recordType===type||!confirm('입력 중인 답변이 있습니다. 다른 유형으로 이동할까요?')))return;
        recordType=type;page=0;syncTypeTabs();void loadRecords();
      }else if(formType!==type){
        formType=type;syncForm();
      }
      say('');
      return;
    }
    if(button.hasAttribute('data-report-add')){
      const card=makeQuestion();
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
      if(editableAnswers().some(field=>field.value.trim())&&!confirm('입력 중인 답변이 있습니다. 다른 페이지로 이동할까요?'))return;
      page+=Number(button.dataset.reportPage);void loadRecords();
    }
    if(button.hasAttribute('data-report-retry'))void loadRecords();
  });
  for(const type of Object.keys(interviewReportTypes))resetQuestions(type);
  syncForm();
  screen.querySelector('h1').focus({preventScroll:true});
  viewport?.addEventListener('resize',syncFooter);
  viewport?.addEventListener('scroll',syncFooter);
  syncFooter();
  window.addEventListener('beforeunload',beforeUnload);
  return {canLeave,destroy};
}
