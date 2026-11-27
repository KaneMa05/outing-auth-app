import {APTITUDE_MINUTES,createAptitudeTimer,formatAptitudeTime} from './interview-aptitude-timer.mjs?v=20261109-aptitude-guide';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const SECTIONS=['언어이해','언어비판','수열추리','도형추리','문제해결'];
export function rankPercentage(rank,participants){
 if(!Number.isSafeInteger(rank)||!Number.isSafeInteger(participants)||rank<1||participants<1||rank>participants)return null;
 return {percentage:rank/participants*100,withinTop33:rank*100<=participants*33};
}
const labels={half:'하프',full:'본시험'},states={draft:'작성 중',open:'응시 가능',closed:'응시 종료'};
const errors={unauthorized:'로그인 시간이 만료되었습니다. 다시 로그인해주세요.',not_enrolled:'현재 면접반 이용 등록과 수강 기간을 확인해주세요.',forbidden:'이 자료를 볼 권한이 없습니다.',revision_conflict:'다른 기기 또는 관리자가 먼저 저장했습니다. 입력을 보관하고 최신 내용을 확인해주세요.',already_submitted:'이미 제출한 회차입니다. 제출 결과를 다시 확인해주세요.',exam_not_open:'현재 응시 기간이 아닙니다.',empty_answers:'답안을 한 문항 이상 입력해주세요.',answer_key_incomplete:'모든 문항의 정답을 입력한 뒤 응시를 개방해주세요.',correction_reason_required:'제출자가 있는 시험의 정답을 변경하려면 정정 사유를 5자 이상 입력해주세요.',exam_structure_locked:'개방된 시험의 유형을 변경하거나 작성 중으로 되돌릴 수 없습니다.',results_already_released:'결과를 공개한 회차는 다시 개방할 수 없습니다.',round_exists:'같은 유형·회차가 이미 있습니다.',invalid_answers:'답안 문항 수와 선지를 확인해주세요.',invalid_file:'20MB 이하의 PDF 파일을 선택해주세요.',file_limit:'해설지는 회차당 최대 5개입니다. 불필요한 파일을 삭제해주세요.',invalid_request:'입력한 값을 확인해주세요.',aptitude_unavailable:'일시적으로 연결하지 못했습니다. 입력을 보관하고 다시 확인해주세요.',file_unavailable:'해설지를 불러오지 못했습니다. 잠시 후 다시 열어주세요.'};
export function parseAnswerKey(text,count){const value=String(text).replace(/[①②③④⑤]/g,c=>String('①②③④⑤'.indexOf(c)+1)).trim();if(!/^[1-5\s,;]+$/.test(value))throw Error('정답 1~5만 공백 또는 쉼표로 구분해 입력해주세요.');const values=value.split(/[\s,;]+/).map(Number);if(values.length!==count)throw Error(`정답 ${count}개가 필요합니다. 현재 ${values.length}개입니다.`);return values;}
export function newRound(kind='half',roundNo=1){const n=kind==='full'?150:75;return {round:{id:crypto.randomUUID(),kind,roundNo,title:`${labels[kind]} ${roundNo}회`,revision:0,state:'draft',resultsReleased:false,opensAt:null,closesAt:null,questionCount:n,perSection:n/5,sections:SECTIONS},answerKey:Array(n).fill(null),files:[],submittedCount:0};}
export function createAptitudeRequest({fetchImpl=fetch,credentials=()=>({})}={}){return async(action,body={})=>{
 const response=await fetchImpl('/api/interview-aptitude',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,...credentials(),action})});
 const data=await response.json();if(!response.ok||data.ok!==true)throw Object.assign(Error(data.error||'aptitude_unavailable'),{code:data.error||'aptitude_unavailable'});return data;
};}
const fmt=v=>v===null||v===undefined?'—':Number(v).toLocaleString('ko-KR',{maximumFractionDigits:4});
const date=v=>v?new Date(v).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'제한 없음';
const localDate=v=>v?new Date(Date.parse(v)+9*3600000).toISOString().slice(0,16):'';
const button=(label,action,extra='',primary=false)=>`<button type="button" class="ip-btn ${primary?'ip-primary':''}" data-ia-action="${action}" ${extra}>${label}</button>`;
export async function mountAptitude(host,{admin=false,canWrite=false,accountId='',request=createAptitudeRequest()}={}){
 if(!document.querySelector('link[data-aptitude-style]')){const link=document.createElement('link');link.rel='stylesheet';link.href='/interview-aptitude.css?v=20261127-aptitude-menu';link.dataset.aptitudeStyle='';document.head.append(link);}
 host.classList.add('ia-root');if(!admin)host.classList.add('ia-student');let dead=false,busy=false,dirty=false,generation=0,kind='half',adminDraft=null,data=null,rounds=[],section=null,page=0,answers=[],owner=accountId,revision=0,pendingKey=null,uncertain=false,backupConflict=false;
 let studentMenu='timer',timer=null,timerOwner=null,timerInterval=null,savedAnswerKey=null,menuSettings=null;
 const originalRequest=request;
 request=async(action,payload={})=>{const value=await originalRequest(action,{...payload,...(!admin&&owner?{accountId:owner}:{})});if(!admin&&owner&&value.studentId&&value.studentId!==owner)throw Object.assign(Error('forbidden'),{code:'forbidden'});return value;};
 const key=()=>`interview-aptitude:${encodeURIComponent(owner)}:${data?.round.id}`;
 function backup(){if(admin||!owner||!data||data.attempt?.state==='submitted'||!dirty&&!uncertain)return true;try{localStorage.setItem(key(),JSON.stringify({answers,revision,pendingKey,uncertain}));return true;}catch{return false;}}
 function clearBackup(){try{localStorage.removeItem(key());}catch{}}
 function message(text,bad=false){const node=host.querySelector('[data-ia-message]');if(node){node.textContent=text;node.setAttribute('role',bad?'alert':'status');}}
 function fail(error){message(errors[error.code]||error.message||'처리하지 못했습니다. 입력을 보관하고 다시 확인해주세요.',true);}
 function setBusy(value){busy=value;host.querySelectorAll('button,input,select,textarea').forEach(el=>{if(!el.hasAttribute('data-ia-readonly'))el.disabled=value;});if(!value)drawLocks();}
 function drawLocks(){
  if(admin&&!canWrite)host.querySelectorAll('[data-ia-write],input,textarea,select').forEach(el=>{el.disabled=true;el.dataset.iaReadonly='';});
  if(!admin&&data&&(uncertain||data.attempt?.state==='submitted'||data.round.state!=='open'||data.round.accepting===false))host.querySelectorAll('[data-answer],[data-clear],[data-ia-action="save"],[data-ia-action="submit"]').forEach(el=>el.disabled=true);
 }
 function canLeave(){if(busy)return false;return !dirty||confirm('서버에 저장하지 않은 입력이 있습니다. 이 화면을 나갈까요?');}
 function shell(title){host.innerHTML=`${admin?`<div class="ia-heading"><h2>${esc(title)}</h2>${data?button('목록','list'):''}</div>`:''}<p data-ia-message role="status" class="ia-message"></p><div data-ia-body></div>`;}
 function ensureTimer(){if(!admin&&(!timer||timerOwner!==owner)){timerOwner=owner;timer=createAptitudeTimer({storage:{getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)},storageKey:owner?`interview-aptitude-timer:${encodeURIComponent(owner)}`:null});}return timer;}
 function studentNav(){return `<nav class="ia-menus" aria-label="적성 모의고사 메뉴">${[['timer','타이머'],['answers','답안 입력'],['results','성적 조회']].map(([id,label])=>button(label,'menu',`data-menu="${id}" ${studentMenu===id?'aria-current="page"':''}`)).join('')}</nav>`;}
 function timerMini(){return studentMenu==='answers'?'<button type="button" class="ia-timer-mini" data-ia-action="menu" data-menu="timer" data-timer-mini hidden><span data-timer-subject></span><strong data-timer-clock></strong><span data-timer-state></span></button>':'';}
 function tickTimer(){if(dead||admin||!timer)return;const t=timer.snapshot();
  const text=(selector,value)=>host.querySelectorAll(selector).forEach(el=>{if(el.textContent!==value)el.textContent=value;});
  text('[data-timer-clock]',formatAptitudeTime(t.remainingMs));
  text('[data-timer-title]',SECTIONS[t.section]);
  text('[data-timer-subject]',`${labels[t.kind]} · ${SECTIONS[t.section]}`);
  text('[data-timer-state]',({idle:'준비',running:'진행 중',paused:'일시정지',finished:'시간 종료'})[t.status]);
  host.querySelectorAll('[data-timer-progress]').forEach(el=>{el.max=t.durationMs;el.value=t.durationMs-t.remainingMs;});
  text('[data-timer-toggle]',t.status==='running'?'일시정지':t.status==='paused'?'계속':t.status==='finished'?'다시 시작':'시작');
  host.querySelectorAll('[data-timer-next]').forEach(el=>el.hidden=t.status!=='finished'||t.section===4);
  host.querySelectorAll('[data-timer-mini]').forEach(el=>el.hidden=t.status==='idle'||t.kind!==data?.round.kind||section!==null&&section!==t.section||data?.attempt?.state==='submitted');
  text('[data-timer-storage]',t.persistent?'':'이 기기에 타이머를 보관하지 못했습니다.');
  if(t.status==='running'&&timerInterval===null&&window.setInterval)timerInterval=window.setInterval(tickTimer,500);
  if(t.status!=='running'&&timerInterval!==null){window.clearInterval(timerInterval);timerInterval=null;}
 }
 function drawTimer(){const t=ensureTimer().snapshot();if(!data)kind=t.kind;shell('적성 모의고사');host.querySelector('[data-ia-body]').innerHTML=studentNav()+`<div class="ia-toolbar ia-student-toolbar"><nav class="ia-types" aria-label="타이머 시험 유형">${Object.entries(labels).map(([id,label])=>button(label,'timer-kind',`data-kind="${id}" aria-pressed="${t.kind===id}"`)).join('')}</nav><select data-timer-section-select aria-label="타이머 과목 선택">${SECTIONS.map((label,i)=>`<option value="${i}" ${t.section===i?'selected':''}>${label} · ${APTITUDE_MINUTES[t.kind][i]}분</option>`).join('')}</select></div><section class="ia-panel ia-timer" aria-label="풀이 타이머"><span class="ia-timer-subject" data-timer-title></span><output class="ia-timer-clock" data-timer-clock role="timer" aria-live="off" aria-label="남은 시간"></output><span class="ia-timer-state" data-timer-state role="status" aria-live="polite"></span><progress data-timer-progress aria-label="경과 시간"></progress><div class="ia-timer-actions">${button('시작','timer-toggle','data-timer-toggle',true)}${button('초기화','timer-reset')}${button('다음 과목','timer-next','data-timer-next hidden')}</div><p data-timer-storage role="status" class="ia-message"></p></section><p class="ia-timer-note">타이머를 시작한 뒤, 제한 시간 안에 문제 풀이와 답안 입력을 완료하세요.</p>`;tickTimer();}
 function chooseTimer(nextKind,nextSection,keepPicker=false){const current=ensureTimer().snapshot();
  if(!Object.hasOwn(labels,nextKind)||!Number.isInteger(nextSection)||nextSection<0||nextSection>=SECTIONS.length)return false;
  if(nextKind===current.kind&&nextSection===current.section)return true;
  if(current.remainingMs<current.durationMs&&current.status!=='finished'&&!confirm('진행 중인 타이머를 초기화하고 다른 과목을 선택할까요?'))return false;
  timer.select(nextKind,nextSection);if(keepPicker&&nextKind===current.kind)tickTimer();else drawTimer();return true;
 }
 function studentEmpty(){shell('적성 모의고사');host.querySelector('[data-ia-body]').innerHTML=studentNav()+typeBar()+`<div class="ia-panel ia-empty">선택 가능한 회차가 없습니다.</div>${button('새로고침','reload-list')}`;tickTimer();}
 function typeBar(){return `<div class="ia-toolbar${!admin?' ia-student-toolbar':''}"><nav class="ia-types" aria-label="시험 유형">${Object.entries(labels).map(([id,label])=>button(label,'kind',`data-kind="${id}" aria-pressed="${kind===id}"`,admin&&kind===id)).join('')}</nav>${!admin?`<select data-round-select aria-label="회차 선택">${rounds.filter(r=>r.kind===kind).map(r=>`<option value="${r.id}" ${data?.round.id===r.id?'selected':''}>${r.roundNo}회</option>`).join('')||'<option value="">선택 가능한 회차 없음</option>'}</select>`:canWrite?button('회차 추가','new','',true):''}</div>`;}
 function menuSettingsPanel(){
  if(!menuSettings)return `<section class="ia-panel"><h3>하단 메뉴 노출 기간</h3><p role="alert">노출 기간을 불러오지 못했습니다.</p>${button('다시 불러오기','list')}</section>`;
  return `<section class="ia-panel ia-menu-settings"><h3>하단 메뉴 노출 기간</h3><p class="ip-help">수강생 앱의 ‘적성 모의고사’ 하단 메뉴는 시작일 00:00부터 종료일 23:59:59까지 표시됩니다. 한국시간 기준이며, 기간을 설정하지 않으면 숨겨집니다.</p><div class="ia-toolbar"><label>노출 시작일<input type="date" name="menuStartsOn" min="2000-01-01" max="9999-12-31" value="${esc(menuSettings.startsOn||'')}"></label><label>노출 종료일<input type="date" name="menuEndsOn" min="2000-01-01" max="9999-12-31" value="${esc(menuSettings.endsOn||'')}"></label></div><p class="ip-help">회차별 응시 기간과 성적 공개 설정은 각 회차에서 관리합니다.</p>${canWrite?button('노출 기간 저장','menu-save','data-ia-write',true)+button('기간 해제 · 메뉴 숨기기','menu-clear','data-ia-write'):''}</section>`;
 }
 function listView(){data=null;dirty=false;if(!admin){if(studentMenu==='timer')drawTimer();else studentEmpty();return;}shell('적성 모의고사 관리');
  const filtered=rounds.filter(r=>r.kind===kind);
  host.querySelector('[data-ia-body]').innerHTML=menuSettingsPanel()+typeBar()+(!filtered.length?'<div class="ia-empty">등록된 회차가 없습니다.</div>':admin?`<div class="ia-panel ia-table"><table><thead><tr><th>회차</th><th>응시 상태</th><th>응시 시작</th><th>마감</th><th>결과</th><th>관리</th></tr></thead><tbody>${filtered.map(r=>`<tr><td>${esc(r.title)}</td><td>${states[r.state]}</td><td>${r.opensAt?date(r.opensAt):'—'}</td><td>${r.closesAt?date(r.closesAt):'—'}</td><td>${r.resultsReleased?'공개':'대기'}</td><td>${button('관리','open',`data-id="${r.id}"`)}</td></tr>`).join('')}</tbody></table></div>`:'');
 }
 async function loadList(){const ticket=++generation;setBusy(true);try{const result=await request(admin?'admin_list':'list');if(dead||ticket!==generation)return;rounds=admin?result.rounds:[...result.rounds].sort((a,b)=>a.roundNo-b.roundNo);if(result.studentId)owner=result.studentId;
  if(admin){try{menuSettings=await request('admin_menu_get');}catch{menuSettings=null;}if(dead||ticket!==generation)return;}
  const first=rounds.find(r=>r.kind===kind);if(!admin&&studentMenu==='timer')drawTimer();else if(!admin&&first)await loadDetail(first.id);else listView();
 }catch(e){if(!dead){if(!admin&&studentMenu==='timer')drawTimer();else shell('적성 모의고사');fail(e);}}finally{if(!dead&&ticket===generation)setBusy(false);}}
 async function loadDetail(id){const ticket=++generation;let resolvedUncertain=false;setBusy(true);try{const value=await request(admin?'admin_get':'get',{id});if(dead||ticket!==generation)return;data=value;adminDraft=null;kind=value.round.kind;section=null;page=0;dirty=false;backupConflict=false;uncertain=false;
   if(admin)savedAnswerKey=[...value.answerKey];
   if(!admin){owner=value.studentId;revision=value.attempt?.revision||0;answers=value.attempt?.answers||Array(value.round.questionCount).fill(0);pendingKey=value.attempt?.requestKey||null;
    if(value.attempt?.state==='submitted')clearBackup();else try{const saved=JSON.parse(localStorage.getItem(key())||'null');if(saved&&Array.isArray(saved.answers)&&saved.answers.length===answers.length&&saved.answers.every(v=>Number.isInteger(v)&&v>=0&&v<=5)){
     if(saved.revision===revision){answers=saved.answers;dirty=true;pendingKey=saved.pendingKey;resolvedUncertain=!!saved.uncertain;uncertain=false;}else backupConflict=true;
    }}catch{}
   }drawDetail();if(resolvedUncertain){backup();message('서버에서 아직 미제출 상태임을 확인했습니다. 답안을 확인한 뒤 다시 제출할 수 있습니다.');}
  }catch(e){if(!dead)fail(e);}finally{if(!dead&&ticket===generation)setBusy(false);}}
 function fileList(files=[]){if(!admin&&!files.length)return '';return `<section class="ia-panel ia-files"><h3>해설지</h3>${files.map(f=>`<div class="ia-file"><span>${esc(f.name)} ${f.state==='pending'?'<small>전송 확인 필요</small>':''}</span>${f.state!=='pending'?button('열기','file',`data-file-id="${f.id}"`):''}${admin&&canWrite?button('삭제','delete-file',`data-file-id="${f.id}" data-ia-write`):''}</div>`).join('')||'<div class="ia-empty">등록된 파일이 없습니다.</div>'}${admin&&canWrite?'<label class="ia-upload">PDF 업로드 · 최대 20MB<input type="file" accept="application/pdf,.pdf" data-upload data-ia-write></label>':''}</section>`;}
 function subjectList(){const r=data.round,submitted=data.attempt?.state==='submitted';
  if(admin)return `<div class="ia-panel ia-table"><table><thead><tr><th>과목</th><th>문항</th><th>정답 입력</th><th>관리</th></tr></thead><tbody>${SECTIONS.map((label,i)=>`<tr><td>${label}</td><td>${r.perSection}</td><td>${data.answerKey.slice(i*r.perSection,(i+1)*r.perSection).filter(Boolean).length}/${r.perSection}</td><td>${button('정답 입력','section',`data-section="${i}"`)}</td></tr>`).join('')}</tbody></table></div>`;
  return `<div class="ia-subjects">${SECTIONS.map((label,i)=>{const count=answers.slice(i*r.perSection,(i+1)*r.perSection).filter(Boolean).length,correct=studentMenu==='results'&&data.result&&data.correctAnswers?answers.slice(i*r.perSection,(i+1)*r.perSection).filter((v,j)=>v===data.correctAnswers[i*r.perSection+j]).length:null;return `<article class="ia-subject"><div><strong>${label}</strong><span>${correct!==null?`${correct}/${r.perSection} 정답`:submitted?'제출 완료':`${count}/${r.perSection} 입력`}</span></div>${button(submitted||!r.accepting?'보기':'답안 입력','section',`data-section="${i}"`)}</article>`;}).join('')}</div>`;
 }
 function scoreView(){
  const v=data.result;if(!v)return '';
  const ongoing=data.round.state==='open',position=rankPercentage(v.rank,v.participants);
  return `<section class="ia-score" aria-label="성적"><div><span>정답 수</span><strong>${fmt(v.correctCount)} / ${fmt(v.totalQuestions)}</strong></div><div><span>정답률</span><strong>${fmt(v.accuracy)}%</strong></div><div><span>${ongoing?'현재 등수':'등수'}</span><strong>${v.rank} / ${v.participants}명</strong>${position?`<small class="ia-rank-percentage" title="등수 ÷ 전체 응시자 수 × 100 · 동점자는 같은 비율">상위 ${position.percentage.toFixed(2)}%</small>`:''}</div></section>${position?`<p class="ia-percentage-guide"><span>1·2등급 기준: 상위 33% 이내</span><strong class="${position.withinTop33?'ia-within-band':''}">${position.withinTop33?'기준 이내':'기준 밖'}</strong></p>`:''}${ongoing?`<p class="ip-help">${v.historicalParticipants?'이전 기수를 포함한 현재 제출자 기준이며':'현재 제출자 기준이며'}, 다른 수강생이 제출하면 등수가 달라질 수 있습니다.</p>`:''}`;
 }
 function drawDetail(){if(!admin&&studentMenu==='timer'){drawTimer();return;}const r=data.round,settings=adminDraft||r,submitted=data.attempt?.state==='submitted';shell(r.title);const body=host.querySelector('[data-ia-body]');
  if(admin){body.innerHTML=`<form data-admin-form><details class="ia-panel ia-settings" ${!r.revision?'open':''}><summary>회차 설정</summary><div class="ia-form"><label>회차<input name="roundNo" type="number" min="1" max="9999" value="${settings.roundNo}" data-ia-write></label><label>제목<input name="title" maxlength="120" value="${esc(settings.title)}" data-ia-write></label><label>응시 상태<select name="state" data-ia-write>${Object.entries(states).map(([id,label])=>`<option value="${id}" ${settings.state===id?'selected':''}>${label}</option>`).join('')}</select></label><label>결과 공개<select name="resultsReleased" aria-describedby="ia-release-help-${r.id}" data-ia-write><option value="false" ${!settings.resultsReleased?'selected':''}>대기 · 제출 후에도 비공개</option><option value="true" ${settings.resultsReleased?'selected':''}>공개 · 최종 제출 후 확인</option></select></label><label>응시 시작<input name="opensAt" type="datetime-local" value="${localDate(settings.opensAt)}" data-ia-write></label><label>응시 마감<input name="closesAt" type="datetime-local" value="${localDate(settings.closesAt)}" data-ia-write></label></div><p class="ip-help" id="ia-release-help-${r.id}">공개하면 본인 답안을 최종 제출한 수강생이 성적·정답·해설을 볼 수 있습니다. 응시 가능 상태에서도 결과 공개를 저장할 수 있으며, 미제출·임시저장 상태에서는 결과가 보이지 않습니다.</p></details>
   ${section===null?subjectList():`<section class="ia-panel"><div class="ia-subject-heading"><h3>${SECTIONS[section]}</h3>${button('과목 목록','subjects')}</div><div data-question-grid></div><details class="ia-bulk"><summary>정답 일괄 입력</summary><label>전체 정답 ${r.questionCount}개<textarea data-key-paste rows="3" data-ia-write></textarea></label>${button('반영','paste','data-ia-write')}</details></section>`}
   ${data.submittedCount?`<label>정정 사유 · 정답 변경 시 5자 이상<textarea name="reason" rows="2" maxlength="1000" data-ia-write>${esc(adminDraft?.reason??'')}</textarea></label>`:''}
   <div class="ia-actions">${button('저장','admin-save','data-ia-write',true)}${r.revision?button('응시·성적 현황','report'):''}${r.revision&&r.state==='draft'?button('회차 삭제','delete-round','data-ia-write'):''}</div></form>${r.revision&&section===null?fileList(data.files):''}`;
  }else{body.innerHTML=`${studentNav()}${typeBar()}${timerMini()}${section===null?studentMenu==='results'?`${data.result?scoreView()+subjectList()+fileList(data.files):`<section class="ia-panel ia-empty">${submitted?'성적 공개를 기다리고 있습니다.':'아직 제출한 답안이 없습니다.'}</section>`}<div class="ia-actions">${button('새로고침','reload')}${!submitted?button('답안 입력','menu','data-menu="answers"',true):''}</div>`:`<div class="ia-round-status"><span>${submitted?'제출 완료':r.accepting?'응시 가능':'응시 기간 아님'}</span>${button('새로고침','reload')}</div>${subjectList()}${backupConflict?'<p role="alert">다른 기기의 저장 내용이 있습니다.</p>'+button('기기 답안 보기','backup'):''}<div class="ia-actions">${!submitted?button('전체 답안 제출','submit','',true):button('성적 조회','menu','data-menu="results"')}</div>`:`<section class="ia-panel"><div class="ia-subject-heading"><h3>${SECTIONS[section]}</h3>${button('과목 목록','subjects')}</div><div class="ia-progress"><span data-answer-count></span></div><div data-question-grid></div><div class="ia-page-nav">${button('이전','page',`data-page="${page-1}" ${page===0?'data-ia-readonly disabled':''}`)}<span>${page+1} / ${Math.ceil(r.perSection/10)}</span>${button('다음','page',`data-page="${page+1}" ${page>=Math.ceil(r.perSection/10)-1?'data-ia-readonly disabled':''}`)}</div>${!submitted?`<div class="ia-actions">${button('임시저장','save','',true)}${button('과목 목록','subjects')}</div>`:''}</section>`}`;
  }drawGrid();drawLocks();if(!admin){ensureTimer();tickTimer();}if(uncertain)message('제출 상태를 확인해주세요.',true);
 }
 function drawGrid(){const r=data.round,start=section*r.perSection,grid=host.querySelector('[data-question-grid]');if(!grid||section===null)return;
  if(admin){grid.className='ia-key-grid';grid.innerHTML=Array.from({length:Math.ceil(r.perSection/5)},(_,group)=>{const indices=Array.from({length:Math.min(5,r.perSection-group*5)},(_,i)=>group*5+i);return `<div class="ia-table"><table class="ia-key-table"><thead><tr><th>문항</th>${indices.map(i=>`<th>${i+1}</th>`).join('')}</tr></thead><tbody><tr><th>정답</th>${indices.map(i=>`<td><select aria-label="${SECTIONS[section]} ${i+1}번 정답" data-key-index="${start+i}" data-ia-write><option value="">—</option>${[1,2,3,4,5].map(v=>`<option value="${v}" ${data.answerKey[start+i]===v?'selected':''}>${v}</option>`).join('')}</select></td>`).join('')}</tr></tbody></table></div>`;}).join('');return;}
  grid.className='ia-answer-grid';grid.innerHTML=Array.from({length:Math.min(10,r.perSection-page*10)},(_,i)=>{const local=page*10+i,index=start+local,correct=studentMenu==='results'?data.correctAnswers?.[index]:null;return `<article class="ia-answer ${answers[index]?'answered':''}"><div class="ia-answer-number"><strong>${local+1}번</strong>${correct?`<small>정답 ${correct}</small>`:''}</div><div class="ia-choices">${[1,2,3,4,5].map(v=>`<button type="button" data-ia-action="answer" data-answer="${index}" data-choice="${v}" aria-label="${SECTIONS[section]} ${local+1}번 ${v}번 선택" aria-pressed="${answers[index]===v}">${v}</button>`).join('')}</div></article>`;}).join('');
  const count=host.querySelector('[data-answer-count]');if(count)count.textContent=`${answers.slice(start,start+r.perSection).filter(Boolean).length}/${r.perSection} 입력`;
 }
 async function saveStudent(submit){if(!data||busy)return;if(submit&&!answers.some(Boolean)){message(errors.empty_answers,true);return;}if(submit&&!confirm(`미응답 ${answers.filter(v=>!v).length}문항입니다. 제출 후 수정할 수 없습니다. 최종 제출할까요?`))return;
  if(submit&&!pendingKey)pendingKey=crypto.randomUUID();if(submit)uncertain=true;backup();setBusy(true);
  try{const next=await request(submit?'submit':'save',{id:data.round.id,revision,answers:[...answers],...(submit?{requestKey:pendingKey}:{})});if(dead)return;data=next;revision=next.attempt.revision;dirty=false;uncertain=false;clearBackup();drawDetail();message(submit?'제출 완료':'저장 완료');}
  catch(e){if(!dead){backup();fail(e);if(submit)drawLocks();}}finally{if(!dead)setBusy(false);}}
 function adminPayload(){const f=new FormData(host.querySelector('[data-admin-form]')),r=data.round;
  return {id:r.id,revision:r.revision,kind:r.kind,roundNo:Number(f.get('roundNo')),title:String(f.get('title')),state:String(f.get('state')),resultsReleased:f.get('resultsReleased')==='true',
   opensAt:f.get('opensAt')?new Date(f.get('opensAt')+'+09:00').toISOString():null,closesAt:f.get('closesAt')?new Date(f.get('closesAt')+'+09:00').toISOString():null,answerKey:[...data.answerKey],reason:String(f.get('reason')??adminDraft?.reason??'')};
 }
 async function openFile(fileId){const popup=window.open('about:blank','_blank');if(popup)popup.opener=null;
  try{const value=await request(admin?'admin_file':'file',{id:data.round.id,fileId}),url=new URL(value.url);if(url.protocol!=='https:'||!url.pathname.includes('/object/sign/interview-aptitude/'))throw Error('파일 주소를 확인하지 못했습니다.');if(popup)popup.location.replace(url.href);else{const a=document.createElement('a');a.href=url.href;a.target='_blank';a.rel='noopener noreferrer';a.textContent='해설지 열기';host.querySelector('[data-ia-message]').replaceChildren(a);}}
  catch(e){popup?.close();if(!dead)fail(e);}}
 async function upload(file){if(!file||busy||!canWrite)return;if(dirty){message('정답·설정을 먼저 저장한 뒤 파일을 업로드해주세요.',true);return;}if(!file.name.toLowerCase().endsWith('.pdf')||file.size>20971520||file.size<10){message(errors.invalid_file,true);return;}
  setBusy(true);message('해설지 파일을 전송하고 확인하고 있습니다.');let prepared;
  try{prepared=await request('admin_upload_prepare',{id:data.round.id,revision:data.round.revision,name:file.name,bytes:file.size});const url=new URL(prepared.uploadUrl);if(url.protocol!=='https:'||!url.pathname.includes('/object/upload/sign/interview-aptitude/'))throw Error('파일 전송 주소를 확인하지 못했습니다.');
   const uploaded=await fetch(url.href,{method:'PUT',body:file,credentials:'omit',redirect:'error',headers:{'Content-Type':'application/pdf','x-upsert':'false'}});if(!uploaded.ok)throw Error('파일 전송을 완료하지 못했습니다.');
   await request('admin_upload_complete',{id:data.round.id,fileId:prepared.fileId});if(dead)return;await loadDetail(data.round.id);message('해설지를 업로드했습니다.');
  }catch(e){if(prepared)await request('admin_upload_abort',{id:data.round.id,fileId:prepared.fileId}).catch(()=>{});if(!dead)fail(e);}finally{if(!dead)setBusy(false);}}
 async function click(event){const el=event.target.closest('[data-ia-action]');if(!el||busy||dead||el.disabled)return;const action=el.dataset.iaAction;
  if(!admin&&action==='menu'){
   if(!['timer','answers','results'].includes(el.dataset.menu))return;backup();studentMenu=el.dataset.menu;section=null;page=0;
   if(studentMenu==='timer'){drawTimer();return;}
   if(data){if(studentMenu==='results')return loadDetail(data.round.id);drawDetail();return;}
   const first=rounds.find(r=>r.kind===kind);if(first)return loadDetail(first.id);studentEmpty();return;
  }
  if(!admin&&action.startsWith('timer-')){
   const current=ensureTimer().snapshot();
   if(action==='timer-toggle'){if(current.status==='running')timer.pause();else timer.start();tickTimer();return;}
   if(action==='timer-reset'){if(current.remainingMs<current.durationMs&&current.status!=='finished'&&!confirm('진행한 시간을 초기화할까요?'))return;timer.reset();tickTimer();return;}
   let nextKind=current.kind,nextSection=current.section;
   if(action==='timer-kind'){if(el.dataset.kind===current.kind)return;nextKind=el.dataset.kind;nextSection=0;}
   else if(action==='timer-next'){if(current.status!=='finished'||current.section===4)return;nextSection++;}
   else return;
   chooseTimer(nextKind,nextSection);return;
  }
  if(!admin&&action==='reload-list')return loadList();
  if(admin&&['menu-save','menu-clear'].includes(action)){
   if(!canWrite||!menuSettings)return;
   const startsOn=action==='menu-clear'?null:host.querySelector('[name="menuStartsOn"]').value||null;
   const endsOn=action==='menu-clear'?null:host.querySelector('[name="menuEndsOn"]').value||null;
   if(action==='menu-save'&&(!startsOn||!endsOn||endsOn<startsOn)){message('노출 시작일과 종료일을 확인해주세요. 종료일은 시작일보다 빠를 수 없습니다.',true);return;}
   setBusy(true);try{menuSettings=await request('admin_menu_save',{startsOn,endsOn,revision:menuSettings.revision});if(dead)return;dirty=false;listView();message(startsOn?'하단 메뉴 노출 기간을 저장했습니다.':'노출 기간을 해제했습니다. 하단 메뉴가 숨겨집니다.');}
   catch(e){if(!dead){if(e.code==='revision_conflict'){try{const latest=await request('admin_menu_get');if(!dead)menuSettings=latest;}catch{}}if(!dead)fail(e);}}
   finally{if(!dead)setBusy(false);}return;
  }
  if(['list','kind','open','new','reload','report'].includes(action)&&!canLeave())return;
  if(action==='list')return loadList();if(action==='kind'){kind=el.dataset.kind;const first=rounds.find(r=>r.kind===kind);if(!admin&&first)return loadDetail(first.id);listView();return;}
  if(action==='open'||action==='reload')return loadDetail(el.dataset.id||data.round.id);
  if(action==='new'){adminDraft=null;data=newRound(kind,Math.max(0,...rounds.filter(r=>r.kind===kind).map(r=>r.roundNo))+1);dirty=true;section=null;page=0;drawDetail();return;}
  if(admin&&['section','subjects','page'].includes(action))try{adminDraft=adminPayload();}catch(e){fail(e);return;}
  if(action==='section'){if(!data)return;section=Number(el.dataset.section);page=0;drawDetail();return;}
  if(action==='subjects'){section=null;page=0;drawDetail();return;}
  if(action==='page'){page=Math.max(0,Math.min(Math.ceil(data.round.perSection/10)-1,Number(el.dataset.page)));drawDetail();return;}
  if(action==='answer'){if(uncertain||data.attempt?.state==='submitted'||!data.round.accepting)return;const index=Number(el.dataset.answer),value=Number(el.dataset.choice);answers[index]=value;dirty=true;const stored=backup(),row=el.closest?.('.ia-answer');if(row){row.classList.add('answered');row.querySelectorAll('[data-choice]').forEach(choice=>choice.setAttribute('aria-pressed',String(Number(choice.dataset.choice)===value)));const count=host.querySelector('[data-answer-count]'),start=section*data.round.perSection;if(count)count.textContent=`${answers.slice(start,start+data.round.perSection).filter(Boolean).length}/${data.round.perSection} 입력`;}else drawGrid();drawLocks();if(!stored)message('기기 저장 실패. 임시저장을 눌러주세요.',true);return;}
  if(action==='clear'){answers[Number(el.dataset.clear)]=0;dirty=true;const stored=backup();drawGrid();drawLocks();if(!stored)message('이 기기에 임시 보관하지 못했습니다. 창을 닫기 전에 서버에 임시저장해주세요.',true);return;}
  if(action==='save'||action==='submit')return saveStudent(action==='submit');
  if(action==='backup'){const text=document.createElement('textarea');text.readOnly=true;try{text.value=JSON.parse(localStorage.getItem(key())).answers.join(' ');}catch{}host.querySelector('[data-ia-message]').replaceChildren(text);return;}
  if(action==='file')return openFile(el.dataset.fileId);
  if(action==='delete-round'){
   if(!canWrite||!canLeave()||!confirm('작성 중 회차와 해설지를 삭제할까요?'))return;setBusy(true);
   try{await request('admin_delete',{id:data.round.id,revision:data.round.revision});if(!dead){dirty=false;await loadList();}}catch(e){if(!dead)fail(e);}finally{if(!dead)setBusy(false);}return;
  }
  if(action==='paste')try{
   if(!canWrite)return;data.answerKey=parseAnswerKey(host.querySelector('[data-key-paste]').value,data.round.questionCount);
   dirty=true;drawGrid();message('화면에 반영했습니다. 저장 버튼을 눌러주세요.');return;
  }catch(e){fail(e);return;}
  if(action==='admin-save'){
   if(!canWrite)return;let payload;try{payload=adminPayload();if(data.submittedCount>0&&savedAnswerKey?.some((value,index)=>value!==payload.answerKey[index])&&Array.from(payload.reason.trim()).length<5){host.querySelector('[name="reason"]')?.focus();throw Object.assign(Error(errors.correction_reason_required),{code:'correction_reason_required'});}if(payload.resultsReleased&&payload.state==='draft')throw Error('결과를 공개하려면 응시 상태를 ‘응시 가능’ 또는 ‘응시 종료’로 선택해주세요.');}catch(e){fail(e);return;}setBusy(true);
   try{const value=await request('admin_save',payload);if(dead)return;dirty=false;await loadDetail(value.round.id);message(`저장했습니다.${value.rescored?' 제출자 '+value.rescored+'명의 정답 수·등수를 재계산했습니다.':''}`);}catch(e){if(!dead)fail(e);}finally{if(!dead)setBusy(false);}return;
  }
  if(action==='delete-file'){
   if(!canWrite||dirty){message('정답·설정을 먼저 저장해주세요.',true);return;}if(!confirm('이 해설지를 삭제할까요?'))return;setBusy(true);
   try{await request('admin_file_delete',{id:data.round.id,fileId:el.dataset.fileId,revision:data.round.revision});if(!dead)await loadDetail(data.round.id);}catch(e){if(!dead)fail(e);}finally{if(!dead)setBusy(false);}return;
  }
  if(action==='report'){setBusy(true);try{const value=await request('admin_report',{id:data.round.id});if(dead)return;shell('응시·성적 현황');host.querySelector('[data-ia-body]').innerHTML=`${button('회차 관리로','open',`data-id="${data.round.id}"`)}<div class="ia-table"><table><thead><tr><th>학생</th><th>제출 상태</th>${SECTIONS.map(label=>`<th scope="col">${label}</th>`).join('')}<th>정답 수</th><th>정답률</th><th>등수</th></tr></thead><tbody>${value.students.map(s=>`<tr><td>${esc(s.name)}</td><td>${({submitted:'제출',draft:'임시저장',not_submitted:'미제출'})[s.state]}</td>${SECTIONS.map((_,i)=>`<td>${s.state==='submitted'&&s.subjectCorrectCounts?.[i]!=null?`${fmt(s.subjectCorrectCounts[i])} / ${value.round.perSection}`:'—'}</td>`).join('')}<td>${s.correctCount==null?'—':`${s.correctCount}/${value.round.questionCount}`}</td><td>${s.accuracy==null?'—':`${fmt(s.accuracy)}%`}</td><td>${fmt(s.rank)}</td></tr>`).join('')}</tbody></table></div>`;}catch(e){if(!dead)fail(e);}finally{if(!dead)setBusy(false);}}
 }
 const changed=event=>{const el=event.target;if(dead)return;if(el.matches('[data-timer-section-select]')){if(admin||busy)return;const current=ensureTimer().snapshot();if(!chooseTimer(current.kind,Number(el.value),true))el.value=String(current.section);return;}if(el.matches('[data-round-select]')){if(el.value&&el.value!==data?.round.id){if(canLeave())void loadDetail(el.value);else el.value=data.round.id;}return;}if(el.matches('[data-upload]')){void upload(el.files?.[0]);return;}
  if(el.hasAttribute('data-answer')){answers[Number(el.dataset.answer)]=Number(el.value);dirty=true;const stored=backup();host.querySelector('[data-answer-count]').textContent=`${answers.filter(Boolean).length} / ${data.round.questionCount}문항 입력`;if(!stored)message('기기 저장 실패. 임시저장을 눌러주세요.',true);}
  else if(admin&&canWrite){if(el.hasAttribute('data-key-index'))data.answerKey[Number(el.dataset.keyIndex)]=el.value?Number(el.value):null;dirty=true;}
 };
 host.addEventListener('click',click);host.addEventListener('change',changed);host.addEventListener('input',changed);
 const unload=e=>{if(dirty||busy){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',unload);
 const syncTimer=e=>{if(dead||admin||!timer||e?.type==='storage'&&e.key!==timer.storageKey)return;if(studentMenu==='timer')drawTimer();else tickTimer();};
 if(!admin){window.addEventListener('storage',syncTimer);window.addEventListener('pageshow',syncTimer);document.addEventListener?.('visibilitychange',syncTimer);drawTimer();}
 await loadList();return {canLeave,destroy(){dead=true;++generation;backup();if(timerInterval!==null)window.clearInterval(timerInterval);host.removeEventListener('click',click);host.removeEventListener('change',changed);host.removeEventListener('input',changed);window.removeEventListener('beforeunload',unload);window.removeEventListener('storage',syncTimer);window.removeEventListener('pageshow',syncTimer);document.removeEventListener?.('visibilitychange',syncTimer);host.classList.remove('ia-root','ia-student');}};
}
