import {interviewReportDates,preQuestionnaireReportType,renderInterviewFollowups} from './interview-report-content.mjs?v=20261213-round3-pre-questionnaire';
import {createRosterWorkbook} from './roster-workbook.mjs?v=20261214-wrapped-questions';

const action='admin_interview_question_collection';
const undated='undated';
const types={[preQuestionnaireReportType]:'사전질문지',job:'직무',personality:'인성',unclassified:'미분류'};
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const typeLabel=type=>types[type]||'미분류';
const dateLabel=date=>interviewReportDates[date]||'날짜 미입력';

function filterButtons(kind,choices){
  return choices.map(([value,label])=>`<button type="button" class="ip-btn" data-collection-${kind}="${value}" aria-pressed="${value===''}">${label}</button>`).join('');
}

function groupBy(questions,key){
  const groups=new Map();
  for(const question of questions){
    const value=question[key];
    if(!groups.has(value))groups.set(value,[]);
    groups.get(value).push(question);
  }
  return groups;
}

function questionGroups(questions){
  const days=groupBy(questions,'interview_date');
  return Array.from(days,([date,entries])=>`<section class="ip-panel ip-collection-date">
    <h3>${escapeHtml(dateLabel(date))}</h3>
    ${Array.from(groupBy(entries,'interview_type'),([type,group])=>`<section class="ip-collection-type">
      <h4>${escapeHtml(typeLabel(type))}</h4><ul>${group.map(question=>`<li>
        ${question.track?`<span class="ip-badge">${escapeHtml(question.track)}</span>`:''}
        <p>${escapeHtml(question.question)}</p>${renderInterviewFollowups(question.followups,{expanded:true})}</li>`).join('')}</ul>
    </section>`).join('')}
  </section>`).join('');
}

export function mountQuestionCollection(host,{request}){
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
    </div>
    <p class="ip-help">현재 조건의 전체 질문을 내려받습니다.</p>
    <p role="status" data-collection-export-message></p>
  </section>
  <div class="ip-row"><p role="status" data-collection-status></p><button type="button" class="ip-btn" data-collection-reload>새로고침</button></div>
  <div data-collection-results></div><nav class="ip-toolbar" data-collection-pages aria-label="질문 목록 페이지"></nav>`;
  const results=host.querySelector('[data-collection-results]');
  const pages=host.querySelector('[data-collection-pages]');
  const status=host.querySelector('[data-collection-status]');
  const exportButton=host.querySelector('[data-collection-export]');
  const exportMessage=host.querySelector('[data-collection-export-message]');
  let date='',type='',page=0,total=0,version=0,exportVersion=0,destroyed=false,loading=false,exporting=false;

  const filters=()=>({...(date?{interviewDate:date===undated?null:date}:{}),...(type?{interviewType:type}:{})});
  const syncExport=()=>{exportButton.disabled=loading||exporting||!total;};
  async function readPage(filter,index){
    const data=await request(action,{...filter,page:index});
    if(!Array.isArray(data?.questions)||!Number.isSafeInteger(data.total)||data.total<0||
      !Number.isSafeInteger(data.pageSize)||data.pageSize<1||data.questions.length>data.pageSize)throw Error('invalid_collection');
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
      status.textContent=`질문 ${total.toLocaleString('ko-KR')}건`;
      results.innerHTML=data.questions.length?questionGroups(data.questions):'<p class="ip-empty">선택한 조건에 해당하는 질문이 없습니다.</p>';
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
      const questions=[],seen=new Set();
      const first=await readPage(filter,0);
      const pageCount=Math.ceil(first.total/first.pageSize);
      for(let index=0;index<pageCount;index++){
        if(destroyed||current!==exportVersion)return;
        const data=index===0?first:await readPage(filter,index);
        if(data.total!==first.total||data.pageSize!==first.pageSize)throw Error('collection_changed');
        for(const question of data.questions){
          if(!question.id||seen.has(question.id))throw Error('collection_changed');
          seen.add(question.id);questions.push(question);
        }
      }
      if(destroyed||current!==exportVersion)return;
      if(questions.length!==first.total||!questions.length)throw Error('collection_changed');
      const rows=[['면접일','유형','직렬','질문','꼬리질문'],...questions.map(question=>[
        question.interview_date||'날짜 미입력',typeLabel(question.interview_type),question.track,question.question,
        question.followups.map((followup,index)=>`${index+1}. ${followup}`).join('\n')
      ])];
      const book=createRosterWorkbook('취합 질문',rows,{columnWidths:[16,17,20,64,60],wrapColumns:[3,4]});
      const url=URL.createObjectURL(book),link=document.createElement('a');
      const dateName=filter.interviewDate===null?'날짜 미입력':filter.interviewDate||'전체 날짜';
      const typeName=filter.interviewType?typeLabel(filter.interviewType):'전체 유형';
      link.href=url;link.download=`취합 질문_${dateName}_${typeName}.xlsx`;document.body.append(link);
      try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
      exportMessage.textContent=`질문 ${questions.length.toLocaleString('ko-KR')}건을 엑셀로 다운로드했습니다.`;
    }catch{
      if(!destroyed&&current===exportVersion)exportMessage.textContent='엑셀을 다운로드하지 못했습니다. 목록을 새로고침한 뒤 다시 시도해주세요.';
    }finally{
      if(!destroyed&&current===exportVersion){exporting=false;syncExport();}
    }
  }

  const click=event=>{
    const button=event.target.closest('button');if(!button||button.disabled)return;
    const {collectionDate,collectionType,collectionPage}=button.dataset;
    if(collectionDate!==undefined||collectionType!==undefined){
      if(collectionDate===date||collectionType===type)return;
      if(collectionDate!==undefined)date=collectionDate;else type=collectionType;
      for(const choice of button.parentElement.querySelectorAll('button'))choice.setAttribute('aria-pressed',String(choice===button));
      ++exportVersion;exporting=false;exportMessage.replaceChildren();page=0;void load();
    }else if(collectionPage!==undefined){page+=Number(collectionPage);void load();}
    else if(button===exportButton)void download();
    else if(button.hasAttribute('data-collection-reload'))void load();
  };
  host.addEventListener('click',click);
  const ready=load();
  return {ready,canLeave:()=>true,destroy(){destroyed=true;host.removeEventListener('click',click);}};
}
