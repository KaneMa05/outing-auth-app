import {interviewTracks} from './client/interview-tracks.js?v=20261102-source-tracks';
import {interviewProducts,interviewProductLabel,interviewPurchaseProductName} from './client/interview-products.js?v=20261125-product-labels';
import {mountInterviewLogin} from './interview-login.js?v=20261216-student-return';
import {enrollmentEnded,enrollmentNotice} from './client/interview-enrollment-access.js?v=20261125-termination';
const host=document.querySelector('#interview-portal'),actions=document.querySelector('#portal-actions');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state,controller=null,busy=false,version=0,disposeLogin=null;
const appDisplay=()=>{let returning=false;try{returning=sessionStorage.getItem('interview-app-return')==='1';}catch{}return Boolean(new URLSearchParams(location.search).get('app')==='1'||window.matchMedia?.('(display-mode: standalone)').matches||navigator.standalone||document.referrer.startsWith('android-app://')||returning);};
const androidClient=()=>/Android/i.test(navigator.userAgent||'')||/Android/i.test(navigator.userAgentData?.platform||'')||document.referrer.startsWith('android-app://');
const appMode=appDisplay();
function clearInterviewAppEntry(){
 try{localStorage.removeItem('outing-interview-web-app');}catch{}
 try{sessionStorage.removeItem('interview-app-return');}catch{}
}
function openStudentApp(route='home',{replace=false}={}){
 clearInterviewAppEntry();
 const target='/index.html?entry=student#'+route;
 if(replace)location.replace(target);
 else location.assign(target);
}
if(appMode)try{sessionStorage.setItem('interview-app-return','1');}catch{}
const messages={
 unauthorized:'로그인이 만료되었습니다. 다시 로그인한 뒤 시도해주세요.',
 forbidden:'이 요청을 처리할 수 없습니다. 현재 면접반 주소에서 다시 시도해주세요.',
 account_already_linked:'회원 정보가 중복되어 요청을 완료하지 못했습니다. 관리자에게 문의해 주세요.',
 kakao_login_conflict:'카카오 로그인 중 회원 정보가 중복되어 로그인을 완료하지 못했습니다. 관리자에게 문의해 주세요.',
 apple_login_conflict:'Apple 로그인 중 회원 정보가 중복되어 로그인을 완료하지 못했습니다. 관리자에게 문의해 주세요.',
 kakao_link_conflict:'이미 연결된 카카오 계정이 있어 추가 연결을 완료하지 못했습니다. 기존 로그인 방식으로 이용해 주세요. 연결을 변경하려면 관리자에게 문의해 주세요.',
 apple_link_conflict:'이미 연결된 Apple 계정이 있어 추가 연결을 완료하지 못했습니다. 기존 로그인 방식으로 이용해 주세요. 연결을 변경하려면 관리자에게 문의해 주세요.',
 oauth_state_invalid:'로그인 요청이 만료되었거나 이미 사용되었습니다. 로그인을 시작했던 브라우저의 이 화면에서 다시 로그인해주세요.',
 kakao_cancelled:'카카오 로그인을 취소했습니다.',kakao_login_failed:'카카오 로그인을 완료하지 못했습니다. 다시 시도해주세요.',
 apple_cancelled:'Apple 로그인을 취소했습니다.',apple_login_failed:'Apple 로그인을 완료하지 못했습니다. 이 화면에서 다시 시도해주세요.',
 apple_not_configured:'Apple 로그인 연결을 준비 중입니다.',
 portal_not_configured:'면접반 웹 로그인을 준비 중입니다.',kakao_not_configured:'카카오 로그인 연결을 준비 중입니다.',
 too_many_attempts:'로그인 시도가 많습니다. 15분 후 다시 시도해주세요.',
 revision_conflict:'신청 상태가 변경되었습니다. 새로 확인한 뒤 다시 제출해주세요.',
 already_enrolled:'이미 이용 등록된 계정입니다. 등록 상태를 다시 확인해주세요.',
 enrollment_ended:'이용이 종료된 계정입니다. 학원에 문의해 주세요.',
 invalid_request:'입력 내용을 확인해주세요.',interview_unavailable:'연결하지 못했습니다. 잠시 후 다시 시도해주세요.'
};
const tell=(text,error=false)=>{const n=host.querySelector('[data-auth-message]');if(n){n.textContent=text;n.dataset.error=String(error);}};
function authMessage(code){
 const message=messages[code]||messages.interview_unavailable;
 const provider=state?.lastLoginProvider==='kakao'?'카카오 로그인':state?.lastLoginProvider==='apple'?'Apple 로그인':'';
 return state?.authenticated&&provider&&(code==='account_already_linked'||/^(kakao|apple)_(login|link)_conflict$/.test(code))
  ? `${message} 이 기기에서 최근에 사용한 로그인은 ${provider}입니다.`:message;
}
async function api(action,payload={},endpoint='/api/interview-auth'){
 const response=await fetch(endpoint,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,action})});
 const data=await response.json();if(!response.ok||!data.ok)throw Object.assign(Error(data.error),{code:data.error});return data;
}
async function logout(){
 await api('logout');
 ++version;
 if(appMode){
  controller?.destroy();controller=null;
  openStudentApp('home',{replace:true});
  return;
 }
 clearInterviewAppEntry();
 state={...state,authenticated:false,available:false,account:null};
 render();
}
const applyForm=()=>`<form data-application-form><label>수강 상품<select name="accessProduct" required>${interviewProducts.map(([id,label])=>`<option value="${id}" ${(state.application?.access_product||'interview_package')===id?'selected':''}>${label}</option>`).join('')}</select></label><p class="ip-help" aria-live="polite">구매 상품명: <strong data-purchase-product-name>${esc(interviewPurchaseProductName(state.application?.access_product))}</strong></p><p class="ip-help">면접 패키지는 면접 준비와 적성 모의고사를 모두 이용할 수 있습니다. 면접 단과는 면접 준비, 인적성 단과는 적성 모의고사를 이용할 수 있습니다.</p><label>이름<input name="name" autocomplete="name" maxlength="80" required value="${esc(state.application?.name||state.account?.name||'')}"></label><label>직렬<select name="track">${interviewTracks.map(t=>`<option ${state.application?.track===t?'selected':''}>${t}</option>`).join('')}</select></label><label>수험번호<input name="examNumber" maxlength="80" required value="${esc(state.application?.exam_number||'')}"></label><p class="ip-help">등록 신청 후 관리자가 구매한 수강 상품을 확인하고 승인합니다.</p><button class="ip-btn ip-primary">${state.application?.status==='rejected'?'재신청':state.application?'신청 정보 수정·다시 제출':'수강 등록 신청'}</button></form>`;
function render(){
 controller?.destroy();controller=null;
 disposeLogin?.();disposeLogin=null;
 document.body.classList.toggle('ip-login-page',!state.authenticated);
 document.body.classList.toggle('ip-coast-page',!state.authenticated);
 document.querySelector('meta[name="theme-color"]')?.setAttribute('content',state.authenticated?'#f2f5f7':'#050f1c');
 document.body.classList.toggle('ip-portal-app',appMode&&state.available===true);
 // Remember successful social login even if its OAuth callback lost the app query/session flag.
 if(state.authenticated)try{localStorage.setItem('outing-interview-web-app','1');}catch{}
 actions.innerHTML=state.authenticated?`${state.account?.ownerId&&state.appleEnabled&&!state.account.appleLinked?'<button type="button" data-apple="link">Apple 계정 연결</button>':''}${state.account?.ownerId&&state.kakaoEnabled&&!state.account.kakaoLinked?'<button type="button" data-kakao="link">카카오 계정 연결</button>':''}<button type="button" data-student-entry>수강생 화면</button><button type="button" data-logout>로그아웃</button>`:'';
 if(!state.authenticated){
  disposeLogin=mountInterviewLogin(host,state);
  return;
 }
 host.innerHTML='<p class="ip-auth-message" data-auth-message role="status"></p><div data-portal-content></div>';
 const box=host.querySelector('[data-portal-content]');
 if(state.access?.terminationScope==='app'){
  box.innerHTML=enrollmentNotice(state.access,{exit:true,logout:true});
 }else if(state.available||state.member?.mock_test_enabled===true||enrollmentEnded(state.access)){
  const useApp=appMode||state.member?.access_product==='aptitude_only'||enrollmentEnded(state.access);
  box.innerHTML='<p role="status">면접 준비 화면을 불러오는 중…</p>';
  const current=++version;
  const studentEntry=actions.querySelector('[data-student-entry]');
  return import(useApp?'./interview-app-ui.js?v=20261216-round3-all-types':'./interview-workspace.js?v=20261216-round3-all-types').then(async module=>{
   if(current!==version)return;
   const view=await (useApp?module.mountInterviewApp:module.mountWorkspace)(box,{account:{id:state.account.ownerId,name:state.account.name,accessProduct:state.member?.access_product,enrollmentAccess:state.access,canLinkApple:state.appleEnabled&&!state.account.appleLinked,canLinkKakao:state.kakaoEnabled&&!state.account.kakaoLinked},onLogout:logout,onExit:appMode?()=>openStudentApp():undefined,
    onOpenWrittenApp:()=>openStudentApp(),
    onSwitchStudentMode:appMode&&state.account.ownerId==='99001'?()=>openStudentApp('mypage'):undefined,
    onPageChange:page=>{studentEntry.hidden=page==='my';},
    request:async(action,payload={})=>{
    const r=await fetch('/api/interview-prep',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,action})});
    const d=await r.json();if(!r.ok||!d.ok)throw Object.assign(Error(d.error),{code:d.error});return d;
   },aptitudeRequest:async(action,payload={})=>{
    const r=await fetch('/api/interview-aptitude',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,action})});
    const d=await r.json();if(!r.ok||!d.ok)throw Object.assign(Error(d.error),{code:d.error});return d;
   },aiRequest:async(url,body)=>{
    const r=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...((window.__ronparkLiveInterviewNative===true||window.__ronparkAndroidInterviewNative===true)&&['/api/interview-live','/api/interview-native'].includes(url)?{'X-Interview-Live-App':'1'}:{})},body:JSON.stringify(body)});
    const d=await r.json();if(!r.ok||!d.ok)throw Object.assign(Error(d.error),{code:d.error,retryReason:d.retryReason});return d;
   }});
   if(current!==version)view.destroy();else controller=view;
  }).catch(()=>{if(current===version)box.innerHTML='<p role="alert">화면을 불러오지 못했습니다.</p><button class="ip-btn" type="button" data-refresh>다시 시도</button>';});
 }else if(!state.account.ownerId){
  box.innerHTML=`<section class="ip-panel ip-portal-status"><h2>면접반 수강 정보 확인</h2>${applyForm()}</section>`;
 }else{
  const app=state.application;
  const registered=state.member?.enabled&&(!state.member.expires_on||state.member.expires_on>=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Seoul'}));
  box.innerHTML=`<section class="ip-panel ip-portal-status"><span class="ip-application-status">${registered?'이용 등록 완료':app?({pending:'관리자 승인 대기',rejected:'수강 신청 반려',approved:'이용 기간·등록 확인 필요'})[app.status]:'면접반 신청'}</span>
   <h2>${registered?'면접반 운영 준비 중입니다.':app?.status==='pending'?'수강 신청을 확인하고 있습니다.':'면접반 등록'}</h2>
   ${registered?'<p>수강 등록은 확인되었습니다. 관리자가 학습 공간을 개방하면 이용할 수 있습니다.</p>':app?.status==='pending'?'<p>관리자가 수강 등록을 확인하면 이용할 수 있습니다. ‘등록 상태 확인’으로 승인 결과를 확인해주세요.</p>':''}
   ${app?.review_note?`<div class="ip-feedback"><strong>${app.status==='rejected'?'반려 사유':'관리자 안내'}</strong><br>${esc(app.review_note)}</div>`:''}
   ${app?.status==='rejected'?'<p>반려 사유를 확인하고 신청 정보를 수정한 뒤 <strong>재신청</strong>을 눌러주세요. 재신청 전까지 반려 상태가 유지됩니다.</p>':''}
   ${!registered?(app?.status==='pending'?`<p>${esc(interviewProductLabel(app.access_product))} · ${esc(app.name)} · ${esc(app.track)} · 수험번호 ${esc(app.exam_number)}</p><details><summary>신청 정보 수정</summary>${applyForm()}</details>`:applyForm()):''}
   <button class="ip-btn" type="button" data-refresh>등록 상태 확인</button></section>`;
 }
}
async function refresh(){
 const current=++version;
 const r=await fetch('/api/interview-auth?action=session',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});
 const data=await r.json();if(!r.ok||!data.ok)throw Object.assign(Error(data.error),{code:data.error});
 if(current!==version)return;
 // Keep server capabilities intact; filter Apple actions only in this device's UI.
 state={...data,appleEnabled:Boolean(data.appleEnabled)&&!androidClient()};await render();
}
async function run(task){
 if(busy)return;busy=true;
 const controls=[...document.querySelectorAll('button')].map(n=>[n,n.disabled]);controls.forEach(([n])=>n.disabled=true);
 try{await task();}catch(e){tell(authMessage(e.code||e.message),true);}
 finally{busy=false;controls.forEach(([n,disabled])=>{if(n.isConnected)n.disabled=disabled;});}
}
document.addEventListener('click',e=>{
 const n=e.target.closest('[data-kakao],[data-apple],[data-refresh],[data-logout],[data-student-entry],[data-enrollment-refresh],[data-enrollment-logout],[data-enrollment-exit]');if(!n||n.disabled)return;
 if(n.hasAttribute('data-enrollment-refresh')&&controller)return;
 if((n.hasAttribute('data-enrollment-logout')||n.hasAttribute('data-enrollment-exit'))&&controller)return;
 run(async()=>{
  if(controller?.canLeave&&!controller.canLeave())return;
  if(n.hasAttribute('data-student-entry')||n.hasAttribute('data-enrollment-exit'))openStudentApp();
  else if(n.hasAttribute('data-apple')){const d=await api('start',{intent:n.dataset.apple},'/api/interview-apple');location.assign(d.url);}
  else if(n.hasAttribute('data-kakao')){const d=await api('kakao_start',{intent:n.dataset.kakao});location.assign(d.url);}
  else if(n.hasAttribute('data-logout')||n.hasAttribute('data-enrollment-logout'))await logout();
  else await refresh();
 });
});
host.addEventListener('change',e=>{
 if(!e.target.matches('[data-application-form] [name=accessProduct]'))return;
 e.target.closest('form').querySelector('[data-purchase-product-name]').textContent=interviewPurchaseProductName(e.target.value);
});
host.addEventListener('submit',e=>{
 if(!e.target.matches('[data-application-form]'))return;
 e.preventDefault();const f=new FormData(e.target);
 run(async()=>{
  await api('apply',{name:f.get('name'),track:f.get('track'),examNumber:f.get('examNumber'),accessProduct:f.get('accessProduct'),revision:state.application?.revision||0});
  await refresh();
 });
});
refresh().then(()=>{
 const url=new URL(location.href),code=url.searchParams.get('auth_error');
 if(code){tell(authMessage(code),true);url.searchParams.delete('auth_error');history.replaceState(null,'',url.pathname+url.search+url.hash);}
}).catch(()=>{
 disposeLogin?.();disposeLogin=mountInterviewLogin(host,{retry:true});
}).finally(()=>window.__appStartup?.finish());
