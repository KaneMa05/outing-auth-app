import {liveQuota,confirmLiveAttempt} from './client/interview-live-quota.js?v=20261204-list-consent';
import {mountWorkspace} from './interview-workspace.js?v=20261215-written-app-entry';
import {mountMyResources} from './client/interview-my-resources.mjs?v=20261210-mock-results-restore';
import {mountAptitude} from './client/interview-aptitude.mjs?v=20261127-aptitude-menu';
import {createPracticeGateway} from './client/interview-native-practice.mjs?v=20261130-result-examples';
import {mountNativePracticeLauncher} from './client/interview-native-practice-launcher.mjs?v=20261204-android-direct';
import {enrollmentEnded,enrollmentNotice,watchEnrollment} from './client/interview-enrollment-access.js?v=20261125-termination';
import {interviewReportBanner,mountInterviewReports} from './interview-2026-round3.js?v=20261214-master-mode-return';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pages={introduction:'자기소개',motivation:'지원동기',public_service:'공직관',core:'핵심 25제'};
const icons={home:'home',db:'question-board',writing:'study-todo',aptitude:'stopwatch',mock:'study-cafe',my:'mypage'};
const tabs=[['home','홈'],['aptitude','적성 모의고사'],['db','DB 정리'],['writing','작성하기'],['mock','모의면접'],['my','마이']];
const mockModes={
 records:{title:'모의면접 기록'},
 job:{title:'직무(전공) 연습모드'},
 personality:{title:'인성 연습모드'},
 ai:{title:'실전 모의면접 (AI)'},
 job_questions:{title:'직무 질문별 연습',practiceMode:'job'},
 personality_questions:{title:'인성 질문별 연습',practiceMode:'personality'}
};
function homeNotices(data={}){
 const notices=Array.isArray(data.notices)?data.notices:[];
 return `<section class="ip-panel ip-app-notices" aria-labelledby="ip-app-notices-title"><h2 id="ip-app-notices-title">공지사항</h2>${data.noticesUnavailable?'<p role="alert">공지사항을 불러오지 못했습니다.</p><button type="button" class="ip-btn" data-app-tab="home">다시 시도</button>':notices.length?notices.map(notice=>`<article class="ip-app-notice"><h3>${esc(notice.title)}</h3>${notice.imageUrl?`<a href="${esc(notice.imageUrl)}" target="_blank" rel="noopener"><img src="${esc(notice.imageUrl)}" alt="${esc(notice.title)} 첨부 사진" loading="lazy" style="display:block;max-width:100%;height:auto"></a>`:''}<p style="white-space:pre-wrap;line-height:1.8;overflow-wrap:anywhere">${esc(notice.body)}</p></article>`).join(''):'<p class="ip-help">등록된 공지사항이 없습니다.</p>'}</section>`;
}
export async function mountInterviewApp(host,{request,aiRequest,aptitudeRequest,account={},onExit,onLogout,onOpenWrittenApp,onSwitchStudentMode,onPageChange=()=>{}}){
 const mockTestApp=window.__ronparkMockTestApp===true;
 const androidLiveNative=window.__ronparkAndroidInterviewNative===true;
 const publicLiveNative=androidLiveNative||window.__ronparkLiveInterviewNative===true&&!!window.webkit?.messageHandlers?.interviewNative;
 const liveEnabled=mockTestApp||publicLiveNative;
 const meteredLive=liveEnabled&&(window.__ronparkOpenAIPractice===true||window.__ronparkWindowsPractice!==true);
 const nativePractice=!mockTestApp&&window.__ronparkBetaPracticeNative===true&&typeof window.webkit?.messageHandlers?.interviewPractice?.postMessage==='function';
 const androidPractice=!mockTestApp&&typeof navigator!=='undefined'&&/Android/i.test(navigator.userAgent)&&new URLSearchParams(location.search||'').get('nativePractice')==='1';
 let practiceGateway;
 const aptitudeOnly=account.accessProduct==='aptitude_only';
 const interviewOnly=account.accessProduct==='interview_only';
 let menuSettings=null,menuClockOffset=0,menuPending=false,menuBoundary=null,menuPoll=null,menuFooter=null,menuFooterKey='';
 const menuVisible=()=>{
  if(interviewOnly||!menuSettings?.startsOn||!menuSettings?.endsOn)return false;
  const now=Date.now()+menuClockOffset,start=Date.parse(menuSettings.startsOn+'T00:00:00+09:00'),end=Date.parse(menuSettings.endsOn+'T00:00:00+09:00')+86400000;
  return Number.isFinite(start)&&Number.isFinite(end)&&now>=start&&now<end;
 };
 const availableTabs=()=>tabs.filter(([id])=>id!=='aptitude'||menuVisible());
 const footerTabs=()=>availableTabs().filter(([id])=>id!=='mock'||mockAllowed||aptitudeOnly);
 const footerButtons=()=>footerTabs().map(([id,label])=>`<button type="button" data-app-tab="${id}" ${route.tab===id?'aria-current="page"':''} ${id==='mock'&&!mockSeen?'aria-label="모의면접, 새 기능"':''}><span class="ip-app-icon ip-app-icon-${icons[id]}" aria-hidden="true">${id==='mock'&&!mockSeen?'<span class="ip-app-new-dot"></span>':''}</span><span>${label}</span></button>`).join('');
 const mockSeenKey='outing-interview-mock-seen:'+(account.id||'guest');
 let mockSeen=false;
 try{mockSeen=localStorage.getItem(mockSeenKey)==='1';}catch{}
 let destroyed=false,busy=false,child=null,feedbackDialog=null,generation=0,route,enrollmentAccess=account.enrollmentAccess||{};
 let mockAllowed=false,liveAllowed=true,mockQuota=null,quotaPrompt=null;
 const hasMockAccess=access=>access?.allowed===true||access?.betaAllowed===true;
 function applyMockAccess(access){mockAllowed=hasMockAccess(access);liveAllowed=publicLiveNative?access?.productionLiveAllowed===true:access?.liveAllowed!==false;}
 function syncFooter(){
  if(destroyed||!route)return;
  const footer=host.querySelector('.ip-app-footer');if(!footer)return;
  const key=JSON.stringify([route.tab,mockSeen,footerTabs().map(([id])=>id)]);
  if(footer===menuFooter&&key===menuFooterKey)return;
  menuFooter=footer;menuFooterKey=key;footer.innerHTML=footerButtons();
  if(footer.style)footer.style.gridTemplateColumns=`repeat(${footerTabs().length},minmax(0,1fr))`;
 }
 function scheduleMenuBoundary(){
  if(menuBoundary!==null)window.clearTimeout?.(menuBoundary);
  menuBoundary=null;if(destroyed||!window.setTimeout||!menuSettings)return;
  const now=Date.now()+menuClockOffset;
  const boundary=[Date.parse(menuSettings.startsOn+'T00:00:00+09:00'),Date.parse(menuSettings.endsOn+'T00:00:00+09:00')+86400000].filter(t=>Number.isFinite(t)&&t>now).sort((a,b)=>a-b)[0];
  if(boundary!==undefined)menuBoundary=window.setTimeout(()=>{syncFooter();scheduleMenuBoundary();},Math.min(boundary-now,2147483647));
 }
 async function refreshMenu(){
  if(destroyed||interviewOnly||menuPending||document.hidden||typeof aptitudeRequest!=='function')return;
  menuPending=true;
  try{const next=await aptitudeRequest('menu_status');if(destroyed)return;menuSettings=next;menuClockOffset=Number.isFinite(Date.parse(next.serverNow))?Date.parse(next.serverNow)-Date.now():0;}
  catch{if(!destroyed)menuSettings=null;}
  finally{menuPending=false;if(!destroyed){syncFooter();scheduleMenuBoundary();}}
 }
 await Promise.all([refreshMenu(),(async()=>{try{applyMockAccess(await request('mock_status'));}catch{}})()]);
 route=readRoute();
 if(meteredLive&&route.tab==='mock'&&route.mockMode==='ai')route.mockMode='';
 if(route.tab==='mock'&&!mockAllowed&&!aptitudeOnly)route={...route,tab:'home',mockMode:''};
 host.className='ip-root ip-portal ip-app-shell'+(mockTestApp?' ip-test-app-shell':'');
 const canLeave=()=>!busy&&(!child?.canLeave||child.canLeave())&&(!feedbackDialog?.canLeave||feedbackDialog.canLeave());
 function readRoute(){
  const p=new URLSearchParams(location.hash.split('?')[1]||'');
  if(p.get('tab')==='preassignments')return {tab:'writing',page:'core',area:'life:basic',mockMode:''};
  const tab=availableTabs().some(([id])=>id===p.get('tab'))?p.get('tab'):'home';
  const notice=p.get('notice');
  return {tab,notice:tab==='home'&&(notice==='preassignments'||notice==='reports'&&!aptitudeOnly)?notice:'',page:Object.hasOwn(pages,p.get('page'))?p.get('page'):'introduction',area:p.get('area')||'life:basic',mockMode:!(androidLiveNative&&p.get('mockMode')==='ai')&&Object.hasOwn(mockModes,p.get('mockMode'))&&(liveEnabled||['job','personality','records'].includes(p.get('mockMode')))?p.get('mockMode'):'',...(p.get('legacyRecords')==='1'?{legacyRecords:'1'}:{})};
 }
 function url(){return '#interview-prep?'+new URLSearchParams(route);}
 function remember(){saveResume();}
 function setUrl(replace=false){history[replace?'replaceState':'pushState'](null,'',url());remember();}
 async function go(next,{historyChange=false,replace=false}={}){
  const leavingReports=route.notice==='reports'&&next.notice!=='reports';
  if(destroyed)return;
  if(!canLeave()){
   if(historyChange)setUrl(!leavingReports);
   return;
  }
  if(next.tab==='aptitude'&&!menuVisible())return;
  if(next.tab==='mock'&&!mockAllowed&&!aptitudeOnly)return;
  if(next.tab==='mock'&&next.mockMode==='ai'&&!liveAllowed)return;
  if(!mockTestApp&&next.mockMode&&!['job','personality','records',...(publicLiveNative?['ai']:[])].includes(next.mockMode))return;
  if(meteredLive&&next.tab==='mock'&&next.mockMode==='ai'&&route.mockMode!=='ai'){
   quotaPrompt=new AbortController();
   try{mockQuota=liveQuota(await liveQuotaRequest());}catch{quotaPrompt=null;return;}
   if(destroyed){quotaPrompt=null;return;}
   if(mockQuota.remainingTotal<=0){quotaPrompt=null;await render();return;}
   const counter=host.querySelector('[data-live-quota]');if(counter)counter.textContent='총 '+mockQuota.totalLimit+'회 · 가능 '+mockQuota.remainingTotal+'회';
   const proceed=await confirmLiveAttempt(mockQuota,{signal:quotaPrompt.signal,questionsComplete:liveEnabled});quotaPrompt=null;
   if(!proceed||destroyed)return;
   if(androidLiveNative||(window.__ronparkOpenAIPractice===true||publicLiveNative)&&window.webkit?.messageHandlers?.interviewNative){
    busy=true;
    try{
     const {openNativeInterview}=await import('./client/interview-native-launcher.js?v=20261204-android-native-v2');
     if(!destroyed)await openNativeInterview({platform:androidLiveNative?'android':'ios',aiDataConsent:androidLiveNative,active:()=>!destroyed,request:async(url,body)=>{
      if(aiRequest)return aiRequest(url,body);
      const response=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...(publicLiveNative&&['/api/interview-live','/api/interview-native'].includes(url)?{'X-Interview-Live-App':'1'}:{})},body:JSON.stringify(body)});
      const data=await response.json();if(!response.ok||!data.ok)throw Error(data.error||'unavailable');return data;
     }});
    }catch{const counter=host.querySelector('[data-live-quota]');if(counter)counter.textContent='면접 준비를 열지 못했습니다. 다시 눌러주세요.';}
    finally{busy=false;}return;
   }

  }
  if(androidLiveNative&&next.legacyRecords!=='1'&&['job','personality'].includes(next.mockMode)){
   busy=true;try{const {openNativePractice}=await import('./client/interview-native-practice-launcher.mjs?v=20261204-android-direct');await openNativePractice({mode:next.mockMode,request:recordRequest,active:()=>!destroyed});}
   catch{const box=host.querySelector('[data-app-content]');if(!destroyed&&box){const status=document.createElement('p');status.setAttribute('role','status');status.textContent='연습 화면을 열지 못했습니다. 다시 눌러주세요.';box.appendChild(status);}}
   finally{busy=false;}return;
  }
  route={...route,...next};if(next.legacyRecords!=='1')delete route.legacyRecords;if(!historyChange)setUrl(replace);else remember();await render();
  if(mockTestApp||route.tab!=='mock'||!['job','personality'].includes(route.mockMode))window.scrollTo({top:0,behavior:'auto'});
  if(leavingReports&&route.tab==='home'&&!route.notice)host.querySelector('[data-interview-reports]')?.focus({preventScroll:true});
 }
 const link=(label,tab,page='',area='')=>`<button type="button" class="ip-app-link" data-app-tab="${tab}" ${page?`data-page="${esc(page)}"`:''} ${area?`data-area="${esc(area)}"`:''}>${esc(label)}<span aria-hidden="true">›</span></button>`;
 function assignmentArticle(){
  return `<button type="button" class="ip-btn ip-notice-back" data-app-tab="home">‹ 홈으로</button><article class="ip-panel ip-assignment-article" aria-labelledby="ip-assignment-title"><header><span class="ip-badge">수강 안내</span><h2 id="ip-assignment-title" tabindex="-1">면접반 사전과제 안내</h2><p class="ip-assignment-lead">내 경험을 정리하고, 나만의 답변을 준비하는 3단계</p></header><p>안녕하세요, 론박스터디 면접반입니다. 면접 준비의 출발점은 자신의 경험을 돌아보고, 그 경험을 질문에 맞는 답변으로 연결하는 것입니다. 아래 순서에 따라 사전과제를 진행해주세요.</p><section><h3>1. 인생그래프 인강 듣고 DB 작성하기</h3><p>먼저 인생그래프 강의를 수강하며 기억에 남는 경험과 전환점을 정리해주세요. 성공한 경험뿐 아니라 어려움을 겪거나 생각이 달라진 순간도 좋은 답변의 재료가 됩니다.</p><ul><li>기본 이력을 입력하고, 시기별로 중요한 사건과 당시의 생각을 기록합니다.</li><li>각 경험에서 내가 한 행동, 그 결과, 배운 점을 구체적으로 적습니다.</li><li>DB 정리 항목에 실제 경험을 바탕으로 내용을 채웁니다. 처음부터 완성된 문장으로 쓰기보다 사실과 핵심 내용을 충분히 남겨주세요.</li></ul>${link('나의 DB 정리하기','db')}</section><section><h3>2. 자기소개·지원동기·공직관 초안 받고 다듬기</h3><p>DB를 정리한 뒤 자기소개, 지원동기, 공직관의 초안을 받아 확인해주세요. 초안은 답변을 완성하기 위한 출발점입니다. 내 경험과 생각에 맞게 고치고, 직접 말할 수 있는 표현으로 다듬어주세요.</p><ul><li><strong>자기소개:</strong> 나의 강점이 드러나는 경험을 골라 어떤 사람인지 전달합니다.</li><li><strong>지원동기:</strong> 지원을 결심한 계기와 직무에 대한 이해를 연결합니다.</li><li><strong>공직관:</strong> 중요하게 생각하는 공직 가치와 실천 방향을 설명합니다.</li><li>사실과 다른 내용이나 과장된 표현은 수정하고, 소리 내어 읽으며 어색한 문장을 고친 뒤 저장합니다.</li></ul>${link('자기소개 작성하기','writing','introduction')}${link('지원동기 작성하기','writing','motivation')}${link('공직관 작성하기','writing','public_service')}</section><section><h3>3. 핵심 25제 인강 듣고 답변 작성 후 진단받기</h3><p>핵심 25제 강의를 수강한 뒤, 각 질문이 무엇을 묻는지 확인하고 자신의 답변을 작성해주세요. 강의 내용을 그대로 옮기기보다 본인의 판단과 경험이 드러나도록 정리하는 것이 중요합니다.</p><ul><li>질문의 핵심을 파악하고, 전달할 결론을 먼저 정리합니다.</li><li>결론을 뒷받침할 이유와 구체적인 경험을 덧붙여 답변을 작성하고 저장합니다.</li><li>작성한 답변의 진단을 받은 뒤, 부족한 근거나 설명을 보완하고 다시 저장합니다.</li></ul>${link('핵심 25제 작성하기','writing','core')}</section><aside class="ip-assignment-check"><h3>마무리 확인</h3><p>DB에 나의 경험이 구체적으로 담겼는지, 자기소개·지원동기·공직관을 내 말로 다듬었는지, 핵심 25제 답변에 진단 내용을 반영했는지 확인해주세요.</p><p>처음부터 완벽한 답변을 만들 필요는 없습니다. 먼저 작성하고, 진단과 피드백을 바탕으로 차근차근 보완해 나가세요.</p></aside></article><button type="button" class="ip-btn ip-notice-back" data-app-tab="home">홈으로 돌아가기</button>`;
 }
 async function liveQuotaRequest(){
  if(aiRequest)return aiRequest('/api/interview-live',{action:'quota'});
  const response=await fetch('/api/interview-live',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...(publicLiveNative?{'X-Interview-Live-App':'1'}:{})},body:JSON.stringify({action:'quota'})});
  const data=await response.json();if(!response.ok||!data.ok)throw Error(data.error||'quota_unavailable');return data;
 }
 function recordsLink(){
  return mockAllowed?'<button type="button" class="ip-app-link" data-app-mock="records">모의면접 기록<span aria-hidden="true">›</span></button>':'';
 }
 async function recordRequest(url,body){
  if(aiRequest)return aiRequest(url,body);
  const response=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...(publicLiveNative&&['/api/interview-live','/api/interview-native'].includes(url)?{'X-Interview-Live-App':'1'}:{})},body:JSON.stringify(body)});
  const data=await response.json();if(!response.ok||!data.ok)throw Error(data.error||'unavailable');return data;
 }
 function mockScreen(){
  const mode=mockModes[route.mockMode];
  if(mode){
   const parent=mode.practiceMode||'';
   const back=parent?(parent==='job'?'‹ 직무 연습':'‹ 인성 연습'):'‹ 모의면접 목록';
   const backButton=!mockTestApp&&['job','personality'].includes(route.mockMode)?'':`<button type="button" class="ip-btn ip-mock-back" data-app-mock="${parent}">${back}</button>`;
   const nativePractice=['job','personality'].includes(route.mockMode)&&window.__ronparkPracticeNative===true&&!!window.webkit?.messageHandlers?.interviewPractice&&!/Android/i.test(globalThis.navigator?.userAgent||'');
   const extra=['job','personality'].includes(route.mockMode)&&!nativePractice&&mockTestApp?`<section class="ip-panel ip-mock-extra"><h2>질문별 연습</h2><button type="button" class="ip-app-link" data-app-mock="${route.mockMode}_questions">질문 골라 연습 · 즐겨찾기<span aria-hidden="true">›</span></button></section>`:'';
   return `${backButton}<section class="ip-panel ip-mock-coming-soon" data-mock-mode="${route.mockMode}"><span class="ip-badge">${mode.title}</span><h2>준비 중입니다.</h2><p role="status">서비스를 준비하고 있습니다.<br>조금만 기다려주세요.</p></section>${extra}`;
  }
  return `<nav class="ip-mock-menu" aria-label="모의면접 모드 선택">${Object.entries(mockModes).filter(([id,mode])=>id!=='records'&&!mode.practiceMode&&(id!=='ai'||liveEnabled&&liveAllowed)).map(([id,mode])=>`<button type="button" class="ip-app-link ip-mock-button" data-app-mock="${id}" ${id==='ai'&&meteredLive&&(!mockQuota||mockQuota.remainingTotal<=0)?'disabled':''}>${id==='ai'&&meteredLive?`<span class="ip-mock-ai-copy">${mode.title}<small data-live-quota>${mockQuota?'총 '+mockQuota.totalLimit+'회 · 가능 '+mockQuota.remainingTotal+'회':'이용 횟수를 확인하지 못했습니다. 다시 열어주세요.'}</small></span>`:mode.title}<span aria-hidden="true">›</span></button>`).join('')}</nav>${mockAllowed?`<div class="ip-mock-records">${recordsLink()}</div>`:''}`;
 }
 const writtenAppLink=onOpenWrittenApp?'<button type="button" class="ip-app-link" data-open-written-app>필기반 앱으로 이동<span aria-hidden="true">›</span></button>':'';
 async function render(){
  busy=true;const ticket=++generation;child?.destroy();child=null;
  onPageChange(route.tab);
  if(route.tab==='mock'&&!mockSeen){mockSeen=true;try{localStorage.setItem(mockSeenKey,'1');}catch{}}
  const recordingPractice=!mockTestApp&&(route.legacyRecords==='1'||!nativePractice&&!androidPractice)&&!aptitudeOnly&&route.tab==='mock'&&['job','personality'].includes(route.mockMode);
  host.classList.toggle('ip-app-practice',recordingPractice);
  const reports=route.tab==='home'&&route.notice==='reports'&&!aptitudeOnly&&!enrollmentEnded(enrollmentAccess);
  host.classList.toggle('ip-app-reports',reports);
  if(reports){
   host.innerHTML='<main data-app-content></main>';
   try{
    child=mountInterviewReports(host.querySelector('[data-app-content]'),{
     request,onBack:()=>go({tab:'home',notice:'',mockMode:''},{replace:true})
    });
   }finally{busy=false;}
   return;
  }
  const keepMockShell=route.tab==='mock'&&host.querySelector('[data-app-content]')?.classList.contains('ip-app-mock');
  if(!keepMockShell)host.innerHTML=`<header class="ip-app-header"><div><small>론박스터디 · ${aptitudeOnly?'인적성 단과':interviewOnly?'면접 단과':'면접반'}</small>${route.tab==='mock'&&!mockTestApp?'<span class="ip-app-beta-label">베타</span>':''}<h1>${route.tab==='db'?'나의 DB 정리하기':tabs.find(([id])=>id===route.tab)[1]}</h1></div>${aptitudeOnly&&onLogout?'<button type="button" class="ip-btn" data-app-logout>로그아웃</button>':'<span class="ip-app-mark" aria-hidden="true">R</span>'}</header><main data-app-content><p role="status">자료를 불러오는 중…</p></main><nav class="ip-app-footer" style="grid-template-columns:repeat(${footerTabs().length},minmax(0,1fr))" aria-label="면접반 하단 메뉴">${footerButtons()}</nav>`;
  syncFooter();
  const box=host.querySelector('[data-app-content]');
  box.classList.toggle('ip-app-mock',route.tab==='mock');
  if(recordingPractice){
   box.innerHTML=`<section class="ip-app-practice-loading" aria-busy="true"><div class="ip-app-practice-loading-nav">모의면접</div><div class="ip-app-practice-loading-content"><span class="ip-app-beta-label">베타</span><h2>${esc(mockModes[route.mockMode].title)}</h2><p role="status">연습 화면을 불러오는 중…</p></div></section>`;
   window.scrollTo({top:0,behavior:'auto'});
  }
  try{
   if(enrollmentEnded(enrollmentAccess)&&(enrollmentAccess.terminationScope==='app'||route.tab!=='aptitude'||interviewOnly)){
    box.innerHTML=enrollmentNotice(enrollmentAccess,{aptitude:menuVisible()&&enrollmentAccess.appEnabled===true,exit:route.tab!=='my'&&!!onExit,logout:!!onLogout});
   }else if(aptitudeOnly&&route.tab==='home'){
    const data=await request('home');
    if(destroyed||ticket!==generation)return;
    box.innerHTML=`${homeNotices(data)}<section class="ip-panel"><span class="ip-badge">인적성 단과</span><h2>나의 적성 모의고사</h2><p class="ip-help">타이머로 풀이 시간을 확인하고, 답안을 입력한 뒤 성적을 조회하세요.</p>${menuVisible()?link('적성 모의고사 이용하기','aptitude'):'<p role="status">지금은 적성 모의고사 이용 기간이 아닙니다.</p>'}</section>`;
   }else if(aptitudeOnly&&route.tab!=='aptitude'){
    box.innerHTML='<section class="ip-panel ip-package-required" aria-labelledby="ip-package-required-title"><span class="ip-badge">면접 과정 전용</span><h2 id="ip-package-required-title" tabindex="-1">면접 패키지 또는 면접 단과로 등록 후 이용할 수 있습니다</h2>'+(menuVisible()?'<button type="button" class="ip-btn ip-primary" data-app-tab="aptitude">적성 모의고사로 이동</button>':'')+'</section>';
    if(route.tab==='my'&&writtenAppLink)box.insertAdjacentHTML('beforeend',writtenAppLink);
    box.querySelector('#ip-package-required-title')?.focus?.({preventScroll:true});
   }else if(route.tab==='home'&&route.notice==='preassignments'){
    box.innerHTML=assignmentArticle();
    box.querySelector('#ip-assignment-title')?.focus?.({preventScroll:true});
   }else if(route.tab==='aptitude'){
    const next=await mountAptitude(box,{request:aptitudeRequest,accountId:account.id||''});
    if(destroyed||ticket!==generation)next.destroy();else child=next;
   }else if(['db','writing'].includes(route.tab)){
    box.classList.add('ip-app-editor',route.tab==='db'?'ip-app-db':'ip-app-writing');
    const editor=document.createElement('div');box.replaceChildren(editor);
    const next=await mountWorkspace(editor,{request,aiRequest,compactNavigation:true,initialPage:route.tab==='db'?'db':Object.hasOwn(pages,route.page)?route.page:'introduction',initialArea:route.area,onPageChange(page,area){route={...route,...(Object.hasOwn(pages,page)?{page}:{}),area};setUrl(true);}});
    if(destroyed||ticket!==generation)next.destroy();else child=next;
   }else{
    // Each mode mounts only its own controller and authenticated API.
    const data=route.tab==='mock'?null:await request('bootstrap',route.tab==='home'?{includeNotices:true}:
     route.tab==='my'?{includeMockInterviewResult:true}:undefined);
    if(destroyed||ticket!==generation)return;
    if(route.tab==='mock'){
     const access=await request('mock_status');if(destroyed||ticket!==generation)return;
     applyMockAccess(access);
     if(!hasMockAccess(access)){mockAllowed=false;route={...route,tab:'home',mockMode:''};setUrl(true);return await render();}
     if(route.mockMode==='ai'&&!liveAllowed){route={...route,mockMode:''};setUrl(true);}
     if(meteredLive&&liveAllowed&&!route.mockMode){try{mockQuota=liveQuota(await liveQuotaRequest());}catch{mockQuota=null;}if(destroyed||ticket!==generation)return;}
     if(route.mockMode==='records'){
      const nativeRecords=window.__ronparkInterviewRecords===true;
      const recordMode=(id,title,label,subtitle)=>`<button type="button" class="ip-records-mode" data-native-records="${id}" aria-label="${label}"><span class="ip-records-mode-copy"><strong>${title}</strong><small>${subtitle}</small></span><span class="ip-records-chevron" aria-hidden="true">›</span></button>`;
      const accountMode=(id,title)=>`<button type="button" class="ip-records-mode" data-server-records="${id}" aria-label="${title}"><span class="ip-records-mode-copy"><strong>${title}</strong><small>웹 · 앱 공통 기록</small></span><span class="ip-records-chevron" aria-hidden="true">›</span></button>`;
      box.innerHTML='<button type="button" class="ip-records-back" data-app-mock="">‹ 모의면접</button><section class="ip-records-hub"><header><h2>모의면접 기록</h2><p>같은 계정의 기록을 웹과 앱에서 확인하세요.</p></header><h3>계정에 저장된 기록</h3><div class="ip-records-modes">'+accountMode('job','직무(전공) 기록')+accountMode('personality','인성 기록')+(mockTestApp||publicLiveNative?accountMode('ai','실전 AI 기록'):'')+'</div>'+(nativeRecords?'<h3>이 기기의 녹음·영상</h3><div class="ip-records-modes">'+recordMode('ai','실전 모의면접','실전 모의면접 기록','기기에 저장된 영상 · 서버 음성')+(androidLiveNative||window.webkit?.messageHandlers?.interviewPractice?recordMode('job','직무(전공) 연습','직무(전공) 연습 기록','문항별 녹음과 답변')+recordMode('personality','인성 연습','인성 연습 기록','경험별 녹음과 답변'):'')+'</div>':mockTestApp?'<button type="button" class="ip-btn" data-native-records="ai">실전 음성 기록</button>':'')+'<p class="ip-records-device-note">기기에만 저장된 녹음·영상은 녹화한 기기에서 확인하세요.</p><p role="status" class="ip-records-status" data-records-status></p></section><div data-records-history></div>';
      box.querySelectorAll('[data-server-records]').forEach(button=>button.onclick=async()=>{
       if(!canLeave())return;busy=true;
       try{
        const {mountAccountRecords}=await import('./client/interview-account-records.mjs?v=20261202-account-records');
        if(destroyed||ticket!==generation)return;
        child?.destroy();
        const next=await mountAccountRecords(box.querySelector('[data-records-history]'),{mode:button.dataset.serverRecords,request:recordRequest});
        if(destroyed||ticket!==generation)next.destroy();else child=next;
       }catch{if(!destroyed&&ticket===generation)box.querySelector('[data-records-status]').textContent='기록을 열지 못했습니다. 다시 눌러주세요.';}
       finally{busy=false;}
      });
      box.querySelectorAll('[data-native-records]').forEach(button=>button.onclick=async()=>{
       if(!canLeave())return;busy=true;
       try{
        if(window.__ronparkInterviewRecords===true){
         if(button.dataset.nativeRecords==='ai'&&window.__ronparkWindowsPractice!==true){
          const {openNativeInterview}=await import('./client/interview-native-launcher.js?v=20261204-android-native-v2');
          if(!destroyed)await openNativeInterview({platform:androidLiveNative?'android':'ios',entry:'records',request:recordRequest,active:()=>!destroyed});
         }else if(androidLiveNative){const {openNativePractice}=await import('./client/interview-native-practice-launcher.mjs?v=20261204-android-direct');await openNativePractice({mode:button.dataset.nativeRecords,entry:'records',request:recordRequest,active:()=>!destroyed});}else window.webkit.messageHandlers.interviewPractice.postMessage({mode:button.dataset.nativeRecords,entry:'records'});
        }else{
         const {mountLiveHistory}=await import('./interview-live-ui.js?v=20261202-records');
         if(destroyed)return;child?.destroy();child=await mountLiveHistory(box.querySelector('[data-records-history]'),{request:(action,body)=>recordRequest('/api/interview-live',{action,...body})});
        }
       }catch{if(!destroyed)box.querySelector('[data-records-status]').textContent='기록을 열지 못했습니다. 연결 상태를 확인하고 다시 눌러주세요.';}
       finally{busy=false;}
      });
      return;
     }

     if(androidLiveNative&&route.legacyRecords!=='1'&&['job','personality'].includes(route.mockMode)){
      const mode=route.mockMode;route={...route,mockMode:''};setUrl(true);box.innerHTML=mockScreen();const {openNativePractice}=await import('./client/interview-native-practice-launcher.mjs?v=20261204-android-direct');if(!destroyed&&ticket===generation)await openNativePractice({mode,request:recordRequest,active:()=>!destroyed&&ticket===generation});return;
     }
     if(nativePractice&&route.legacyRecords!=='1'&&['job','personality'].includes(route.mockMode)){
      const mode=route.mockMode;route={...route,mockMode:''};setUrl(true);box.innerHTML=mockScreen();
      practiceGateway??=createPracticeGateway({accountId:account.id,onWebRecords:mode=>go({tab:'mock',mockMode:mode,legacyRecords:'1'}),request:async(url,body)=>{
       if(aiRequest)return aiRequest(url,body);
       const response=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...(publicLiveNative&&['/api/interview-live','/api/interview-native'].includes(url)?{'X-Interview-Live-App':'1'}:{})},body:JSON.stringify(body)});
       const data=await response.json();if(!response.ok||!data.ok)throw Error(data.error||'unavailable');return data;
      }});
      practiceGateway.open(mode);return;
     }
     if(androidPractice&&!androidLiveNative&&route.legacyRecords!=='1'&&['job','personality'].includes(route.mockMode)){
      child=mountNativePracticeLauncher(box,{mode:route.mockMode,onBack:()=>go({tab:'mock',mockMode:''}),request:async(url,body)=>{
       if(aiRequest)return aiRequest(url,body);
       const response=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...(publicLiveNative&&['/api/interview-live','/api/interview-native'].includes(url)?{'X-Interview-Live-App':'1'}:{})},body:JSON.stringify(body)});
       const data=await response.json();if(!response.ok||!data.ok)throw Error(data.error||'unavailable');return data;
      }});window.scrollTo({top:0,behavior:'auto'});return;
     }
     if(mockTestApp&&['job','personality'].includes(route.mockMode)&&window.__ronparkPracticeNative===true&&window.webkit?.messageHandlers?.interviewPractice&&!/Android/i.test(globalThis.navigator?.userAgent||'')){
      // Leave the mode list behind the native screen so dismissing it returns there.
      const mode=route.mockMode;
      route={...route,mockMode:''};setUrl(true);box.innerHTML=mockScreen();
      window.webkit.messageHandlers.interviewPractice.postMessage({mode});
      return;
     }
     if(liveEnabled&&route.mockMode==='ai'&&(window.__ronparkOpenAIPractice===true||publicLiveNative)&&window.webkit?.messageHandlers?.interviewNative){
      box.innerHTML='<section class="ip-panel"><p role="status">면접 준비 화면을 불러오고 있습니다.</p></section>';
      let launch;
      if(aiRequest)launch=await aiRequest('/api/interview-native',{action:'launch'});
      else{
       const response=await fetch('/api/interview-native',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'launch'})});
       launch=await response.json();if(!response.ok||!launch.ok)throw Error(launch.error||'unavailable');
      }
      if(destroyed||ticket!==generation)return;
      if(!/^[A-Za-z0-9_-]{43}$/.test(launch.code))throw Error('invalid_response');
      route={...route,mockMode:''};setUrl(true);box.innerHTML=mockScreen();
      window.webkit.messageHandlers.interviewNative.postMessage({code:launch.code});
      return;
     }
     if(!recordingPractice)box.innerHTML=mockScreen();
     if(!mockTestApp&&mockModes[route.mockMode]?.practiceMode)return;
     if(!mockTestApp&&['job','personality'].includes(route.mockMode)){
      const {mountPractice}=await import('./client/interview-practice.mjs?v=20261205-practice-tracks');
      if(destroyed||ticket!==generation)return;
      const next=await mountPractice(box,{mode:route.mockMode,accountId:account.id,initialScreen:route.legacyRecords==='1'?'records':'home',onClose:()=>go({tab:'mock',mockMode:''}),request:async(url,body)=>{
       if(aiRequest)return aiRequest(url,body);
       const response=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...(publicLiveNative&&['/api/interview-live','/api/interview-native'].includes(url)?{'X-Interview-Live-App':'1'}:{})},body:JSON.stringify(body)});
       const data=await response.json();if(!response.ok||!data.ok)throw Error(data.error||'unavailable');return data;
      }});
      if(destroyed||ticket!==generation)next.destroy();else child=next;
      return;
     }
     if(mockModes[route.mockMode]?.practiceMode){
      const {mountPracticePilot}=await import('./client/interview-practice-pilot.mjs?v=20261130-result-examples');
      if(destroyed||ticket!==generation)return;
      const slot=document.createElement('div');box.querySelector('[data-mock-mode="'+route.mockMode+'"]').replaceWith(slot);
      const next=await mountPracticePilot(slot,{mode:mockModes[route.mockMode].practiceMode||route.mockMode,accountId:account.id,request:async(url,body)=>{
       if(aiRequest)return aiRequest(url,body);
       const response=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...(publicLiveNative&&['/api/interview-live','/api/interview-native'].includes(url)?{'X-Interview-Live-App':'1'}:{})},body:JSON.stringify(body)});
       const data=await response.json();if(!response.ok||!data.ok)throw Error(data.error||'unavailable');return data;
      }});
      if(destroyed||ticket!==generation)next.destroy();else child=next;
      return;
     }
     // Real-time AI remains restricted to its existing test-app route.
     if(!mockTestApp&&route.mockMode==='ai')return;
     if(mockTestApp&&window.__ronparkPracticeNative===true&&((window.__ronparkOpenAIPractice===true&&['job','personality'].includes(route.mockMode))||(window.__ronparkOpenAIPractice!==true&&(route.mockMode==='job'||window.__ronparkWindowsPractice===true&&['personality','ai'].includes(route.mockMode))))){
      const slot=box.querySelector('[data-mock-mode="'+route.mockMode+'"]');
      slot.innerHTML='<h2>'+esc(mockModes[route.mockMode].title)+'</h2><p>질문을 듣고 답변한 뒤, 녹음과 피드백을 확인하세요.</p><button type="button" class="ip-btn ip-primary" data-native-practice>연습 시작</button><p role="status" data-native-status></p>';
      slot.querySelector('[data-native-practice]').onclick=async e=>{
       const button=e.currentTarget;button.disabled=true;
       try{const access=await request('mock_status');if(access.allowed!==true)throw Error('forbidden');window.webkit.messageHandlers.interviewPractice.postMessage({mode:route.mockMode});}
       catch{slot.querySelector('[data-native-status]').textContent='테스트 권한과 연결 상태를 확인해주세요.';}
       finally{button.disabled=false;}
      };
      return;
     }
     if(route.mockMode==='job'){
      const {mountJobExam}=await import('./client/interview-job-exam.mjs?v=20261106-status');
      if(destroyed||ticket!==generation)return;
      const slot=document.createElement('div');box.querySelector('[data-mock-mode="job"]').replaceWith(slot);
      child=mountJobExam(slot,{accountId:account.id,request:async(action,body={})=>{
       if(aiRequest)return aiRequest('/api/interview-job-exam',{action,...body});
       const response=await fetch('/api/interview-job-exam',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...body})});
       const data=await response.json();if(!response.ok||!data.ok)throw Object.assign(Error(data.error),{code:data.error});return data;
      }});
     }
     if(route.mockMode==='personality'){
      const {mountPersonalityPractice}=await import('./client/interview-personality.mjs?v=20261106-status');
      if(destroyed||ticket!==generation)return;
      const slot=document.createElement('div');box.querySelector('[data-mock-mode="personality"]').replaceWith(slot);
      child=mountPersonalityPractice(slot,{accountId:account.id,request:async(action,body={})=>{
       if(aiRequest)return aiRequest('/api/interview-personality',{action,...body});
       const response=await fetch('/api/interview-personality',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...body})});
       const data=await response.json();if(!response.ok||!data.ok)throw Object.assign(Error(data.error),{code:data.error});return data;
      }});
     }
     if(route.mockMode==='ai'){
      if((window.__ronparkOpenAIPractice===true||publicLiveNative)&&window.webkit?.messageHandlers?.interviewNative){
       const {mountNativeInterview}=await import('./client/interview-native-launcher.js?v=20261111-interview-preparation');
       if(destroyed||ticket!==generation)return;
       const slot=document.createElement('div');box.querySelector('[data-mock-mode="ai"]').replaceWith(slot);
       const next=await mountNativeInterview(slot,{platform:'ios',testApp:mockTestApp,request:async(url,body)=>{
        if(aiRequest)return aiRequest(url,body);
        const response=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...(publicLiveNative&&['/api/interview-live','/api/interview-native'].includes(url)?{'X-Interview-Live-App':'1'}:{})},body:JSON.stringify(body)});
        const data=await response.json();if(!response.ok||!data.ok)throw Object.assign(Error(data.error),{code:data.error});return data;
       }});
       if(destroyed||ticket!==generation)next.destroy();else child=next;
       return;
      }
      const {mountLive}=await import('./client/interview-live-view.js?v=20261204-live-track-access');
      if(destroyed||ticket!==generation)return;
      const slot=document.createElement('div');box.querySelector('[data-mock-mode="ai"]').replaceWith(slot);
      const next=await mountLive(slot,{request:async(action,body={})=>{
       if(aiRequest)return aiRequest('/api/interview-live',{action,...body});
       const response=await fetch('/api/interview-live',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...body})});
       const data=await response.json();if(!response.ok||!data.ok)throw Object.assign(Error(data.error),{code:data.error});return data;
      }});
      if(destroyed||ticket!==generation)next.destroy();else child=next;
     }
    }else if(route.tab==='my'){
     const m=data.member||{};
     box.innerHTML=`<section class="ip-panel ip-app-profile"><span class="ip-badge">면접반 수강 중</span><h2>${esc(account.name||'수강생')} 님</h2><dl><dt>지원 직렬</dt><dd>${esc(m.track||'—')}</dd><dt>수험번호</dt><dd>${esc(m.exam_number||'—')}</dd><dt>이용 기간</dt><dd>${esc(m.expires_on||'별도 종료일 없음')}</dd></dl></section>${mockAllowed?`<section class="ip-panel">${recordsLink()}</section>`:''}<div data-my-resources></div><section class="ip-panel">${account.canLinkApple?'<button class="ip-app-link" type="button" data-apple="link">Apple 계정 연결<span aria-hidden="true">›</span></button>':''}${account.canLinkKakao?'<button class="ip-app-link" type="button" data-kakao="link">카카오 계정 연결<span aria-hidden="true">›</span></button>':''}<button class="ip-app-link" type="button" data-app-feedback>의견 보내기<span aria-hidden="true">›</span></button>${onLogout?'<button class="ip-app-link" type="button" data-app-logout>로그아웃<span aria-hidden="true">›</span></button>':''}</section>`;
     if(onSwitchStudentMode){
      const switchMode=document.createElement('button');
      switchMode.type='button';switchMode.className='ip-app-link';
      switchMode.innerHTML='수강생 구분<span aria-hidden="true">›</span>';
      switchMode.onclick=()=>{if(canLeave())onSwitchStudentMode();};
      box.querySelector('.ip-app-profile').after(switchMode);
     }
     if(writtenAppLink)box.querySelector('.ip-app-profile').insertAdjacentHTML('afterend',writtenAppLink);
     child=mountMyResources(box.querySelector('[data-my-resources]'),{request,mockInterviewResult:data.mockInterviewResult});
    }else{
     box.innerHTML=`${interviewReportBanner()}<button type="button" class="ip-app-banner" data-app-notice="preassignments" aria-label="면접반 사전과제 안내 게시글 보기"><img src="./assets/interview-preassignment-banner-20261026.png" width="1024" height="572" fetchpriority="high" alt="론박스터디 면접반 사전과제 안내. 1. 인생그래프 인강듣고 DB 작성하기. 2. 자기소개, 지원동기, 공직관 초안받고 다듬기. 3. 핵심25제 인강듣고 답변 작성 후 진단받기."></button>${mockAllowed?`<button type="button" class="ip-home-mock" data-app-mock="" aria-label="모의면접 바로가기"><span class="ip-home-mock-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11v1a6 6 0 0 0 12 0v-1M12 18v3M9 21h6"/></svg></span><span class="ip-home-mock-copy"><strong>모의면접 바로가기</strong><small>직무·인성 연습과 실전 모의면접</small></span><span class="ip-home-mock-chevron" aria-hidden="true">›</span></button>`:''}${homeNotices(data)}<section class="ip-panel"><h2>나의 면접 준비</h2>${link('기본 이력과 인성 경험 정리','db')}${Object.entries(pages).map(([id,label])=>link(label+' 작성하기','writing',id)).join('')}</section>`;
    }
   }
  }catch{if(!destroyed&&ticket===generation){host.classList.toggle('ip-app-practice',false);box.innerHTML='<section class="ip-panel"><p role="alert">자료를 불러오지 못했습니다. 연결과 수강 등록 상태를 확인해주세요.</p><button type="button" class="ip-btn" data-app-reload>다시 시도</button></section>';}}
  finally{if(ticket===generation)busy=false;}
 }
 async function click(e){
  const enrollment=e.target.closest('[data-enrollment-aptitude],[data-enrollment-refresh],[data-enrollment-exit],[data-enrollment-logout]');
  if(enrollment&&!destroyed&&['data-enrollment-aptitude','data-enrollment-refresh','data-enrollment-exit','data-enrollment-logout'].some(name=>enrollment.hasAttribute(name))){
   if(enrollment.hasAttribute('data-enrollment-aptitude')){await go({tab:'aptitude',notice:'',mockMode:''});}
   else if(enrollment.hasAttribute('data-enrollment-refresh')){await enrollmentWatcher.check();if(!destroyed)await render();}
   else await (enrollment.hasAttribute('data-enrollment-exit')?onExit:onLogout)?.();
   return;
  }
  const n=e.target.closest('[data-app-notice],[data-app-tab],[data-app-mock],[data-app-logout],[data-app-reload],[data-app-feedback],[data-interview-reports],[data-open-written-app]');if(!n||n.disabled||destroyed)return;
  if(n.hasAttribute('data-open-written-app')){
   if(canLeave())onOpenWrittenApp?.();
  }
  else if(n.hasAttribute('data-interview-reports')){
   await go({tab:'home',notice:'reports',mockMode:''});
  }
  else if(n.hasAttribute('data-app-feedback')){
   if(!canLeave())return;
   if(mockTestApp&&window.webkit?.messageHandlers?.interviewFeedback){window.webkit.messageHandlers.interviewFeedback.postMessage({action:'open'});return;}
   busy=true;
   try{const {openStudentFeedback}=await import('./client/interview-student-feedback.mjs?v=20261113-production');if(!destroyed){feedbackDialog?.destroy();feedbackDialog=openStudentFeedback({screen:'portal.my'});}}
   catch{if(!destroyed){const message=document.createElement('p');message.setAttribute('role','alert');message.textContent='의견 화면을 열지 못했습니다. 잠시 후 다시 시도해주세요.';n.after(message);}}
   finally{busy=false;}
  }
  else if(n.dataset.appNotice==='preassignments')await go({tab:'home',notice:'preassignments'});
  else if(n.hasAttribute('data-app-mock')){const mode=n.dataset.appMock;if(mode&&!Object.hasOwn(mockModes,mode))return;await go({tab:'mock',notice:'',mockMode:mode});}
  else if(n.dataset.appTab){const next={tab:n.dataset.appTab,notice:'',mockMode:'',...(n.dataset.page?{page:n.dataset.page}:{}),...(n.dataset.area?{area:n.dataset.area}:{})};await go(next);}
  else if(n.hasAttribute('data-app-reload')){if(canLeave())await render();}
  else if(canLeave()){busy=true;n.disabled=true;try{await onLogout?.();}catch{if(!destroyed){n.disabled=false;const msg=document.createElement('p');msg.setAttribute('role','alert');msg.textContent='처리하지 못했습니다. 연결을 확인하고 다시 시도해주세요.';n.after(msg);}}finally{busy=false;}}
 }
 function saveResume(){if(['db','writing'].includes(route.tab))try{localStorage.setItem('outing-interview-last-editor:'+account.id,JSON.stringify(route));}catch{}}
 const pop=()=>{if(location.hash!==url())void go(readRoute(),{historyChange:true});};
 const returned=()=>{if(!destroyed&&route.tab==='mock'&&!route.mockMode)void render();};
 window.addEventListener('ronpark:interview-returned',returned);
 const keyboard=()=>{const v=window.visualViewport;host.classList.toggle('ip-keyboard-open',!!v&&window.innerHeight-v.height>140&&host.contains(document.activeElement)&&document.activeElement.matches('input:not([type=radio]):not([type=checkbox]),textarea,select:not([data-round-select]):not([data-timer-section-select])'));};
 const rememberClick=()=>saveResume();
 // Keep the active answer focused until saving handles the pointer tap.
 const preserveWritingFocus=e=>{
  const button=e.target.closest('[data-writing-save],[data-pa="save"],[data-pa="submit"],[data-pa="diagnose"]'),field=document.activeElement;
  if(e.button===0&&button&&!button.disabled&&field?.matches('[data-writing-text],[data-field]')&&host.contains(field))e.preventDefault();
 };
 host.addEventListener('pointerdown',preserveWritingFocus);
 host.addEventListener('click',click);host.addEventListener('input',rememberClick);window.addEventListener('hashchange',pop);window.addEventListener('popstate',pop);window.visualViewport?.addEventListener('resize',keyboard);
 setUrl(true);await render();
 if(!interviewOnly&&typeof aptitudeRequest==='function'){window.addEventListener('focus',refreshMenu);document.addEventListener?.('visibilitychange',refreshMenu);menuPoll=window.setInterval?.(refreshMenu,60000);}
 const enrollmentWatcher=watchEnrollment(request,async access=>{if(destroyed)return;if(access.accessProduct&&access.accessProduct!==account.accessProduct){location.reload();return;}enrollmentAccess=access;if(enrollmentEnded(access)){mockAllowed=false;route={...route,tab:'home',notice:'',mockMode:''};setUrl(true);}else{try{mockAllowed=hasMockAccess(await request('mock_status'));}catch{mockAllowed=false;}}await render();},enrollmentAccess);
 return {canLeave,destroy(){destroyed=true;quotaPrompt?.abort();window.removeEventListener('ronpark:interview-returned',returned);++generation;enrollmentWatcher.destroy();if(menuBoundary!==null)window.clearTimeout?.(menuBoundary);if(menuPoll!==null)window.clearInterval?.(menuPoll);window.removeEventListener('focus',refreshMenu);document.removeEventListener?.('visibilitychange',refreshMenu);saveResume();practiceGateway?.destroy();child?.destroy();feedbackDialog?.destroy();host.removeEventListener('pointerdown',preserveWritingFocus);host.removeEventListener('click',click);host.removeEventListener('input',rememberClick);window.removeEventListener('hashchange',pop);window.removeEventListener('popstate',pop);window.visualViewport?.removeEventListener('resize',keyboard);host.replaceChildren();}};
}
