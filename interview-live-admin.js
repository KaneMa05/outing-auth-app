import {renderTurnAudio,mountTurnAudio} from './client/interview-live-recording-player.mjs?v=20261207-conversation';
import {liveRequest,renderLiveResult,renderLiveUsage} from './interview-live-ui.js?v=20261111-live-admin-usage';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const states={starting:'연결 중',active:'진행 중',closing:'저장 중',completed:'완료',interrupted:'중단',unknown:'종료 확인 필요'};
const recordings={pending:'저장 확인 중',ready:'저장 완료',missing:'음성 없음'};
const stamp=value=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'일시 정보 없음';
const badge=state=>`<span class="ila-badge" data-state="${esc(state)}">${esc(states[state]||'상태 미확인')}</span>`;
const student=run=>run.student_name?.trim()||'이름 확인 필요';

// Admin-only view. Student history and interview sessions retain their existing UI.
export async function mountLiveAdmin(host,{request=liveRequest}={}){
 let destroyed=false,page=0,listVersion=0,detailVersion=0,runs=[],hasMore=false,selected='',search='',state='',turnAudio=null;
 const doc=host.ownerDocument;
 if(!doc.querySelector('link[data-live-admin-style]')){
  const link=doc.createElement('link');link.rel='stylesheet';link.href='/interview-live-admin.css?v=20261207-conversation';link.dataset.liveAdminStyle='';doc.head.append(link);
 }
 host.innerHTML=`<section class="ip-live-admin" aria-label="실전 모의면접 기록"><header class="ila-heading"><div><p class="ila-eyebrow">INTERVIEW RECORDS</p><h2>실전 모의면접</h2><p>면접 진행 상태를 확인하고, 기록을 열어 질문·답변과 음성을 검토하세요.</p></div><button type="button" class="ip-btn" data-live-refresh>기록 새로고침</button></header><div data-live-summary class="ila-summary"></div><form class="ila-filters" data-live-filter><label>학생 검색<input name="search" type="search" maxlength="120" placeholder="현재 페이지의 학생 이름 검색"></label><label>면접 상태<select name="state"><option value="">전체 상태</option>${Object.entries(states).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select></label><button type="submit" class="ip-btn">검색</button><button type="button" class="ip-btn" data-live-reset>초기화</button></form><p class="ila-scope" data-live-count role="status"></p><div data-live-list></div><nav class="ila-pages" aria-label="면접 기록 페이지"><button type="button" class="ip-btn" data-live-prev>이전</button><span data-live-page></span><button type="button" class="ip-btn" data-live-next>다음</button></nav><div data-live-detail hidden></div></section>`;
 const root=host.querySelector('.ip-live-admin'),list=root.querySelector('[data-live-list]'),detail=root.querySelector('[data-live-detail]');
 const stopAudio=()=>{turnAudio?.destroy();turnAudio=null;detail.querySelectorAll('audio').forEach(player=>player.pause());};
 function closeDetail({focus=false}={}){
  const id=selected;detailVersion++;stopAudio();selected='';detail.replaceChildren();detail.hidden=true;root.append(detail);
  list.querySelectorAll('[data-live-record]').forEach(button=>{button.setAttribute('aria-expanded','false');button.textContent='기록 보기';button.closest('.ila-record').removeAttribute('data-selected');if(focus&&button.dataset.liveRecord===id)button.focus();});
 }
 function paint(){
  closeDetail();
  const filtered=runs.filter(run=>(!state||run.state===state)&&(!search||[run.student_id,run.student_name].some(value=>String(value||'').toLocaleLowerCase().includes(search.toLocaleLowerCase()))));
  root.querySelector('[data-live-summary]').innerHTML=[['불러온 기록',runs.length],['완료',runs.filter(r=>r.state==='completed').length],['진행·저장 중',runs.filter(r=>['starting','active','closing'].includes(r.state)).length],['중단·종료 확인',runs.filter(r=>['interrupted','unknown'].includes(r.state)).length]].map(([label,count])=>`<div><span>${label}</span><strong>${count}<small>건</small></strong></div>`).join('');
  root.querySelector('[data-live-count]').textContent=`${page+1}페이지 · ${runs.length}건 중 ${filtered.length}건 표시 · 요약과 검색은 현재 페이지 기준입니다. 일시는 한국 시간입니다.`;
  list.innerHTML=filtered.length?`<div class="ila-columns" aria-hidden="true"><span>학생</span><span>면접 일시</span><span>진행 상태</span><span>음성 저장</span><span>상세 기록</span></div>${filtered.map(run=>`<article class="ila-record"><div class="ila-student"><strong>${esc(student(run))}</strong></div><div><small class="ila-mobile-label">면접 일시</small><time datetime="${esc(run.created_at)}">${esc(stamp(run.created_at))}</time></div><div>${badge(run.state)}</div><div class="ila-recording"><small class="ila-mobile-label">음성 저장</small>${esc(recordings[run.recording_state]||'확인 필요')}</div><button type="button" class="ip-btn" data-live-record="${esc(run.id)}" aria-expanded="false">기록 보기</button></article>`).join('')}`:`<div class="ila-empty"><strong>${runs.length?'검색 조건에 맞는 기록이 없습니다.':'저장된 실전 모의면접 기록이 없습니다.'}</strong><p>${runs.length?'학생 이름이나 면접 상태를 바꾸거나, 다른 페이지에서 검색해주세요.':'면접 기록이 저장되면 이곳에서 확인할 수 있습니다.'}</p></div>`;
  root.querySelector('[data-live-page]').textContent=`${page+1}페이지`;
  root.querySelector('[data-live-prev]').disabled=page===0;
  root.querySelector('[data-live-next]').disabled=!hasMore;
 }
 async function refresh(){
  const ticket=++listVersion;closeDetail();runs=[];hasMore=false;root.querySelector('[data-live-refresh]').disabled=true;list.setAttribute('aria-busy','true');list.innerHTML='<p class="ila-message" role="status">면접 기록을 불러오는 중…</p>';
  root.querySelectorAll('form input,form select,form button').forEach(n=>n.disabled=true);
  root.querySelectorAll('[data-live-prev],[data-live-next]').forEach(n=>n.disabled=true);
  try{const data=await request('admin_list',{page});if(destroyed||ticket!==listVersion)return;runs=data.runs||[];hasMore=!!data.hasMore;paint();}
  catch(error){if(!destroyed&&ticket===listVersion){root.querySelector('[data-live-summary]').replaceChildren();root.querySelector('[data-live-count]').textContent='';list.innerHTML=`<div class="ila-empty" role="alert"><strong>${error.code==='unauthorized'?'로그인이 만료되었습니다. 다시 로그인해주세요.':'면접 기록을 불러오지 못했습니다.'}</strong><p>상단의 기록 새로고침으로 다시 확인해주세요.</p></div>`;root.querySelector('[data-live-prev]').disabled=page===0;root.querySelector('[data-live-page]').textContent=`${page+1}페이지`;}}
  finally{if(!destroyed&&ticket===listVersion){list.removeAttribute('aria-busy');root.querySelector('[data-live-refresh]').disabled=false;root.querySelectorAll('form input,form select,form button').forEach(n=>n.disabled=false);}}
 }
 function renderDetail(data){
  const run=data.run,turns=run.result_report?.turns||run.turns||[];
  const fullRecording=`<details class="ila-disclosure ila-full-recording"><summary>전체 녹음 듣기 · 학생 / 면접관</summary><div class="ila-audio"><section><h4>학생 음성</h4>${data.recordings?.input?`<audio controls preload="none" src="${esc(data.recordings.input)}"></audio>`:'<p>음성을 준비 중이거나 저장하지 못한 기록입니다.</p>'}</section><section><h4>면접관 음성</h4>${data.recordings?.output?`<audio controls preload="none" src="${esc(data.recordings.output)}"></audio>`:'<p>음성을 준비 중이거나 저장하지 못한 기록입니다.</p>'}</section></div><p class="ila-help">음성은 각각 재생됩니다. 링크가 만료되면 기록을 다시 열어주세요. 보관 종료: ${esc(stamp(run.retain_until))}</p></details>`;
  return `<section class="ila-detail"><header class="ila-detail-heading"><div><p class="ila-eyebrow">SELECTED RECORD</p><h3>${esc(student(run))} · 면접 기록</h3><p>${esc(stamp(run.created_at))} ${badge(run.state)}</p></div><button type="button" class="ip-btn" data-live-close>기록 닫기</button></header>${run.recording_partial?'<p class="ila-notice" role="status">연결 중단 후 복구한 음성입니다. 마지막 저장 이후 구간이 빠져 있을 수 있습니다.</p>':''}<details class="ila-disclosure"><summary>결과 리포트 · 문답 요약과 다음 연습</summary>${renderLiveResult(run,'ila-report')}</details><section class="ila-answers"><div class="ila-section-heading"><h4>질문과 답변 <span>${turns.length}개</span></h4><p>실시간 전사 기록입니다. 질문 아래에서 면접관 질문과 학생 답변을 함께 들을 수 있습니다.</p></div><label class="ila-audio-speed">구간 재생 속도<select data-turn-speed aria-label="문답 구간 재생 속도"><option value="0.75">0.75배</option><option value="1" selected>1배</option><option value="1.25">1.25배</option><option value="1.5">1.5배</option><option value="2">2배</option></select></label>${turns.map((turn,index)=>`<details class="ila-turn" ${index===0?'open':''}><summary><span class="ila-turn-number">${index+1}</span><span class="ila-turn-title"><small>${turn.kind==='followup'?'꼬리 질문':'최초 질문'}${turn.complete?'':' · 미완료'}</small><strong>${esc(turn.question)}</strong></span></summary><div class="ila-turn-body">${turn.evidence?`<p class="ila-evidence"><strong>꼬리질문의 근거 발언</strong>${esc(turn.evidence)}</p>`:''}${renderTurnAudio(turn,index,!!(data.recordings?.input||data.recordings?.output))}<h5>학생 답변</h5><p class="ila-answer">${esc(turn.answer||'인식된 답변이 없습니다.')}</p></div></details>`).join('')||'<p class="ila-message">저장된 질문·답변이 없습니다.</p>'}</section>${fullRecording}<details class="ila-disclosure ila-cost"><summary>API 사용량·비용 상세</summary>${renderLiveUsage(data.usage)}</details></section>`;
 }
 async function openRecord(button){
  const id=button.dataset.liveRecord;if(selected===id){closeDetail({focus:true});return;}
  closeDetail();selected=id;const ticket=detailVersion;
  button.setAttribute('aria-expanded','true');button.textContent='기록 닫기';button.closest('.ila-record').setAttribute('data-selected','');button.closest('.ila-record').after(detail);detail.hidden=false;detail.innerHTML='<p class="ila-message" role="status">선택한 면접 기록을 불러오는 중…</p>';
  try{const data=await request('admin_get',{runId:id});if(destroyed||ticket!==detailVersion)return;detail.innerHTML=renderDetail(data);turnAudio=mountTurnAudio(detail,{source:data.recordings?.input,questionSource:data.recordings?.output,turns:data.run.result_report?.turns||data.run.turns||[]});detail.querySelectorAll('audio').forEach(player=>player.addEventListener('play',()=>detail.querySelectorAll('audio').forEach(other=>{if(other!==player)other.pause();})));}
  catch(error){if(!destroyed&&ticket===detailVersion)detail.innerHTML=`<p class="ila-message" role="alert">${error.code==='unauthorized'?'로그인이 만료되었습니다. 다시 로그인해주세요.':'기록을 불러오지 못했습니다. 기록을 닫은 뒤 다시 열어주세요.'}</p>`;}
 }
 function click(event){
  const button=event.target.closest('[data-live-record],[data-live-close],[data-live-refresh],[data-live-prev],[data-live-next],[data-live-reset]');if(!button||button.disabled||!root.contains(button))return;
  if(button.hasAttribute('data-live-record')){void openRecord(button);return;}
  if(button.hasAttribute('data-live-close')){closeDetail({focus:true});return;}
  if(button.hasAttribute('data-live-reset')){root.querySelector('[data-live-filter]').reset();search='';state='';paint();return;}
  if(button.hasAttribute('data-live-next'))page++;else if(button.hasAttribute('data-live-prev'))page=Math.max(0,page-1);
  void refresh();
 }
 function submit(event){if(!event.target.matches('[data-live-filter]'))return;event.preventDefault();event.stopPropagation();search=event.target.elements.search.value.trim();state=event.target.elements.state.value;paint();}
 host.addEventListener('click',click);host.addEventListener('submit',submit);await refresh();
 return {refresh,canLeave:()=>true,destroy(){destroyed=true;listVersion++;detailVersion++;stopAudio();host.removeEventListener('click',click);host.removeEventListener('submit',submit);host.replaceChildren();}};
}
