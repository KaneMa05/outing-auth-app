import {interviewReportDates,preQuestionnaireReportType} from './interview-report-content.mjs?v=20261213-round3-pre-questionnaire';
import {interviewReportRegions,interviewRegionOptions} from './interview-report-regions.mjs?v=20261214-round3-regions';
import {formatInterviewPhone} from './interview-admin-contacts.mjs?v=20261120-admin-contacts';
import {createRosterWorkbook} from './roster-workbook.mjs?v=20261214-wrapped-questions';

const action='admin_interview_collection_roster';
const undated='undated';
const unassigned='unassigned';
const types={[preQuestionnaireReportType]:'사전질문지',job:'직무',personality:'인성',unclassified:'미분류'};
const studentLabels={round:'시험 회차',submitted:'제출일시',date:'면접일',name:'이름',phone:'연락처',number:'응시번호',region:'지역',track:'직렬'};
const studentFields=Object.keys(studentLabels);
const questionLabels={[preQuestionnaireReportType]:'사전 질문지',job:'직무 질문',personality:'인성 질문',unclassified:'미분류 질문'};
const questionTypes=hasUnclassified=>Object.keys(questionLabels).filter(type=>hasUnclassified||type!=='unclassified');
const round='2026년 3차';
const submittedDate=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const regionLabel=value=>interviewReportRegions[value]||'지역청 미입력';
const columns=hasUnclassified=>[...Object.values(studentLabels),...questionTypes(hasUnclassified).map(type=>questionLabels[type])];
const questionsOfType=(questions,type)=>questions.filter(question=>question.interview_type===type);

function filterButtons(kind,choices){
  return choices.map(([value,label])=>`<button type="button" class="ip-btn" data-collection-${kind}="${value}" aria-pressed="${value===''}">${label}</button>`).join('');
}

function questionsByType(questions,type){
  return questionsOfType(questions,type).map((question,index)=>{
    const followups=question.followups.map((followup,position)=>`   꼬리질문 ${position+1}. ${followup}`);
    return [`${index+1}. ${question.question}`,...followups].join('\n');
  }).join('\n');
}

function studentValues(student){
  return {round,submitted:submittedDate.format(new Date(student.submitted_at)),date:student.interview_dates.join('\n')||'날짜 미입력',
    name:student.name,phone:formatInterviewPhone(student.phone),number:student.exam_number,region:regionLabel(student.region),track:student.track};
}

function rowValues(student,hasUnclassified){
  const values=studentValues(student);
  return [...studentFields.map(field=>values[field]),...questionTypes(hasUnclassified).map(type=>questionsByType(student.questions,type))];
}

function renderQuestionGroup(label,questions){
  return `<div class="ip-collection-question-group"><h4>${label}</h4>
    <ol class="ip-collection-question-list">${questions.map(({question,followups})=>`<li>
      <p class="ip-collection-question-text">${escapeHtml(question)}</p>
      ${followups.length?`<div class="ip-collection-followups">${followups.map((followup,index)=>`<p><strong>꼬리질문 ${index+1}.</strong> ${escapeHtml(followup)}</p>`).join('')}</div>`:''}
    </li>`).join('')}</ol></div>`;
}

export function mountQuestionCollection(host,{request,canWrite=false}){
  host.innerHTML=`<section class="ip-panel" aria-labelledby="ip-collection-title">
    <div class="ip-row ip-collection-title"><h2 id="ip-collection-title">취합 질문 관리</h2>
      <button type="button" class="ip-btn ip-primary" data-collection-export disabled>엑셀 다운로드</button></div>
    <div class="ip-collection-filters">
      <div class="ip-toolbar" role="group" aria-label="면접 날짜">${filterButtons('date',[
        ['','전체 날짜'],...Object.entries(interviewReportDates),[undated,'날짜 미입력']
      ])}</div>
      <div class="ip-toolbar" role="group" aria-label="질문 유형">${filterButtons('type',[
        ['','전체 유형'],...Object.entries(types)
      ])}</div>
      <label class="ip-collection-region-filter">지역청<select data-collection-region aria-label="지역청">
        <option value="">전체 지역청</option>${interviewRegionOptions()}<option value="${unassigned}">지역청 미입력</option>
      </select></label>
      <label class="ip-collection-missing-contact"><input type="checkbox" data-collection-missing-contact> 연락처 미입력만 보기</label>
    </div>
    <p class="ip-help">현재 조건의 전체 질문을 내려받습니다.</p>
    <p role="status" data-collection-export-message></p>
  </section>
  <div class="ip-row"><p role="status" data-collection-status></p><button type="button" class="ip-btn" data-collection-reload>새로고침</button></div>
  <p role="status" data-collection-region-message></p><div data-collection-results></div><nav class="ip-toolbar" data-collection-pages aria-label="질문 목록 페이지"></nav>`;
  const results=host.querySelector('[data-collection-results]');
  const pages=host.querySelector('[data-collection-pages]');
  const status=host.querySelector('[data-collection-status]');
  const exportButton=host.querySelector('[data-collection-export]');
  const exportMessage=host.querySelector('[data-collection-export-message]');
  const regionFilter=host.querySelector('[data-collection-region]');
  const missingContactFilter=host.querySelector('[data-collection-missing-contact]');
  const regionMessage=host.querySelector('[data-collection-region-message]');
  let date='',type='',region='',page=0,total=0,version=0,exportVersion=0,destroyed=false,loading=false,exporting=false,savingRegion=false;
  let visibleStudents=[];

  const filters=()=>({...(date?{interviewDate:date===undated?null:date}:{}),...(type?{interviewType:type}:{}),
    ...(region?{interviewRegion:region===unassigned?null:region}:{}),...(missingContactFilter.checked?{missingContact:true}:{})});
  const syncExport=()=>{exportButton.disabled=loading||exporting||savingRegion||!total;};

  function renderStudent(student,index,visibleTypes){
    const values=studentValues(student);
    const name=escapeHtml(values.name||'—');
    const metadata=studentFields.filter(field=>field!=='name').map(field=>{
      const value=field==='region'&&canWrite?`<form data-collection-region-edit="${index}"><select name="region" aria-label="${name} 지역청">
        <option value="">지역청 미입력</option>${interviewRegionOptions(student.region)}</select><button type="submit" class="ip-btn" disabled>저장</button></form>`:
        escapeHtml(values[field]||'—');
      return `<div><dt>${studentLabels[field]}</dt><dd>${value}</dd></div>`;
    }).join('');
    const questions=visibleTypes.map(type=>{
      const group=questionsOfType(student.questions,type);
      return group.length?renderQuestionGroup(questionLabels[type],group):'';
    }).join('');
    return `<article class="ip-panel ip-collection-card" aria-labelledby="ip-collection-student-${index}">
      <header class="ip-collection-card-header"><h3 id="ip-collection-student-${index}">${name}</h3><dl class="ip-collection-metadata">${metadata}</dl></header>
      <div class="ip-collection-questions">${questions}</div>
    </article>`;
  }

  async function readPage(filter,index){
    const data=await request(action,{...filter,page:index});
    if(!Array.isArray(data?.students)||!Number.isSafeInteger(data.total)||data.total<0||
      !Number.isSafeInteger(data.pageSize)||data.pageSize<1||data.students.length>data.pageSize)throw Error('invalid_collection');
    return data;
  }
  async function load(){
    const current=++version;
    loading=true;syncExport();pages.replaceChildren();results.replaceChildren();
    results.setAttribute('aria-busy','true');status.textContent='질문을 불러오는 중…';
    try{
      const data=await readPage(filters(),page);
      if(destroyed||current!==version)return;
      total=data.total;
      const count=Math.max(1,Math.ceil(total/data.pageSize));
      if(page>=count){page=count-1;return load();}
      visibleStudents=data.students;
      status.textContent=`수강생 ${total.toLocaleString('ko-KR')}명`;
      const visibleTypes=questionTypes(data.hasUnclassified);
      results.innerHTML=data.students.length?data.students.map((student,index)=>renderStudent(student,index,visibleTypes)).join(''):
        '<p class="ip-empty">선택한 조건에 해당하는 질문이 없습니다.</p>';
      if(count>1)pages.innerHTML=`<button type="button" class="ip-btn" data-collection-page="-1" ${page===0?'disabled':''}>이전</button>
        <span>${page+1} / ${count} 페이지</span><button type="button" class="ip-btn" data-collection-page="1" ${page+1===count?'disabled':''}>다음</button>`;
    }catch{
      if(!destroyed&&current===version){total=0;status.textContent='질문을 불러오지 못했습니다. 새로고침을 눌러 다시 시도해주세요.';}
    }finally{
      if(!destroyed&&current===version){loading=false;syncExport();results.removeAttribute('aria-busy');}
    }
  }

  async function download(){
    const current=++exportVersion;
    const filter=filters();
    exporting=true;syncExport();exportMessage.textContent='엑셀 다운로드를 준비하는 중…';
    try{
      const students=[],seen=new Set();
      const first=await readPage(filter,0);
      const pageCount=Math.ceil(first.total/first.pageSize);
      for(let index=0;index<pageCount;index++){
        if(destroyed||current!==exportVersion)return;
        const data=index===0?first:await readPage(filter,index);
        if(data.total!==first.total||data.pageSize!==first.pageSize||data.hasUnclassified!==first.hasUnclassified)throw Error('collection_changed');
        for(const student of data.students){
          if(!student.student_id||seen.has(student.student_id))throw Error('collection_changed');
          seen.add(student.student_id);students.push(student);
        }
      }
      if(destroyed||current!==exportVersion)return;
      if(students.length!==first.total||!students.length)throw Error('collection_changed');
      const rows=[columns(first.hasUnclassified),...students.map(student=>rowValues(student,first.hasUnclassified))];
      const book=createRosterWorkbook('취합 질문',rows,{columnWidths:[14,23,17,16,20,16,17,20,48,48,48,48].slice(0,rows[0].length),wrapColumns:[2,8,9,10,11]});
      const url=URL.createObjectURL(book),link=document.createElement('a');
      const dateName=filter.interviewDate===null?'날짜 미입력':filter.interviewDate||'전체 날짜';
      const typeName=filter.interviewType?types[filter.interviewType]:'전체 유형';
      const regionName=filter.interviewRegion!==undefined?regionLabel(filter.interviewRegion):'전체 지역청';
      link.href=url;link.download=`취합 질문_${dateName}_${regionName}_${typeName}${filter.missingContact?'_연락처 미입력':''}.xlsx`;document.body.append(link);
      try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
      exportMessage.textContent=`수강생 ${students.length.toLocaleString('ko-KR')}명의 취합 내용을 엑셀로 다운로드했습니다.`;
    }catch{
      if(!destroyed&&current===exportVersion)exportMessage.textContent='엑셀을 다운로드하지 못했습니다. 목록을 새로고침한 뒤 다시 시도해주세요.';
    }finally{
      if(!destroyed&&current===exportVersion){exporting=false;syncExport();}
    }
  }

  const resetFilters=()=>{++exportVersion;exporting=false;exportMessage.replaceChildren();regionMessage.replaceChildren();page=0;void load();};
  const change=event=>{
    const input=event.target;
    if(input===regionFilter){region=input.value;resetFilters();return;}
    if(input===missingContactFilter){resetFilters();return;}
    const form=input.closest('[data-collection-region-edit]');
    if(!form)return;
    const student=visibleStudents[form.dataset.collectionRegionEdit];
    form.querySelector('button').disabled=input.value===(student.region||'');
  };
  const saveRegion=async event=>{
    const form=event.target.closest('[data-collection-region-edit]');
    if(!form)return;
    event.preventDefault();event.stopPropagation();
    if(!canWrite||savingRegion||loading||exporting)return;
    const student=visibleStudents[form.dataset.collectionRegionEdit];
    const field=form.elements.region,button=form.querySelector('button');
    const interviewRegion=field.value||null;
    if(interviewRegion===student.region)return;
    savingRegion=true;field.disabled=button.disabled=true;syncExport();regionMessage.textContent='지역청을 저장하는 중…';
    try{
      await request('admin_interview_collection_region_save',{targetStudentId:student.student_id,interviewRegion,expectedRegion:student.region});
      if(!destroyed){regionMessage.textContent='지역청을 저장했습니다.';await load();}
    }catch(error){
      if(destroyed)return;
      if(error.code==='revision_conflict'){regionMessage.textContent='지역청이 이미 변경되었습니다. 최신 내용을 불러왔습니다.';await load();}
      else{regionMessage.textContent='지역청을 저장하지 못했습니다. 다시 시도해주세요.';field.disabled=button.disabled=false;}
    }finally{savingRegion=false;if(!destroyed)syncExport();}
  };

  const click=event=>{
    const button=event.target.closest('button');if(!button||button.disabled)return;
    const {collectionDate,collectionType,collectionPage}=button.dataset;
    if(collectionDate!==undefined||collectionType!==undefined){
      if(collectionDate===date||collectionType===type)return;
      if(collectionDate!==undefined)date=collectionDate;else type=collectionType;
      for(const choice of button.parentElement.querySelectorAll('button'))choice.setAttribute('aria-pressed',String(choice===button));
      resetFilters();
    }else if(collectionPage!==undefined){page+=Number(collectionPage);void load();}
    else if(button===exportButton)void download();
    else if(button.hasAttribute('data-collection-reload'))void load();
  };
  host.addEventListener('click',click);
  host.addEventListener('change',change);
  host.addEventListener('submit',saveRegion);
  const ready=load();
  return {ready,canLeave:()=>!savingRegion,destroy(){destroyed=true;host.removeEventListener('click',click);host.removeEventListener('change',change);host.removeEventListener('submit',saveRegion);}};
}
