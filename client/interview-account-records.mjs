import {renderJobReport} from './interview-job-exam.mjs';
import {renderPersonalityReport} from './interview-personality.mjs';
import {mountLiveHistory} from '../interview-live-ui.js';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const names={job:'직무(전공)',personality:'인성',ai:'실전 AI'};
const states={started:'시작',uploading:'저장 중',upload_failed:'저장 확인 필요',evaluating:'분석 중',completed:'완료',unknown:'처리 확인 필요',cancelled:'취소',expired:'제출 시간 만료'};

// Read existing account data only: no readiness, microphone, start or AI requests.
export async function mountAccountRecords(host,{mode,request}){
 if(!Object.hasOwn(names,mode))throw Error('invalid_mode');
 let destroyed=false,live;
 const sections=[];
 host.innerHTML=`<h3>${names[mode]} · 계정에 저장된 기록</h3><p>같은 계정으로 웹과 앱에서 확인할 수 있습니다. 기기에만 저장한 녹음·영상은 녹화한 기기에서 확인하세요.</p><section class="ip-panel" data-account-archive></section><section class="ip-panel" data-account-submitted></section>`;
 function mountSection(slot,{title,endpoint,archive=false}){
  let page=0,busy=false,revision=0;
  const call=(action,body={})=>request(endpoint,{action,...body});
  async function refresh(){
   const ticket=++revision;
   try{
    const data=await call('list',{page,...(archive?{mode}:{})});
    if(destroyed||ticket!==revision)return;
    slot.innerHTML=`<h4>${title}</h4><button class="ip-btn" type="button" data-account-refresh>기록 새로고침</button>${data.runs.map(run=>`<article class="ip-question"><p>${archive?esc(new Date(run.recorded_at).toLocaleString('ko-KR'))+' · '+esc(run.field_label||run.track):esc(run.question.prompt)+' · '+esc(states[run.state]||run.state)}</p><button class="ip-btn" type="button" data-account-open="${esc(run.id)}">질문·답변과 음성 보기</button></article>`).join('')||'<p>저장된 기록이 없습니다.</p>'}<div class="ip-toolbar"><button class="ip-btn" type="button" data-account-prev ${page===0?'disabled':''}>이전 기록</button><span>${page+1}페이지</span><button class="ip-btn" type="button" data-account-next ${data.hasMore?'':'disabled'}>다음 기록</button></div><p role="status" data-account-status></p><div data-account-detail></div>`;
   }catch{
    if(!destroyed&&ticket===revision)slot.innerHTML=`<h4>${title}</h4><p role="status">기록을 불러오지 못했습니다. 로그인과 연결 상태를 확인해주세요.</p><button class="ip-btn" type="button" data-account-refresh>다시 확인</button>`;
   }
  }
  async function click(event){
   const button=event.target.closest('[data-account-open],[data-account-audio],[data-account-refresh],[data-account-prev],[data-account-next]');
   if(!button||button.disabled||busy||destroyed)return;
   busy=true;button.disabled=true;
   try{
    if(button.hasAttribute('data-account-refresh')){page=0;await refresh();return;}
    if(button.hasAttribute('data-account-prev')||button.hasAttribute('data-account-next')){page=Math.max(0,page+(button.hasAttribute('data-account-next')?1:-1));await refresh();return;}
    if(button.hasAttribute('data-account-audio')){
     const data=await call('audio',{runId:button.dataset.runId,number:Number(button.dataset.accountAudio)});
     if(!destroyed){const player=button.parentElement.querySelector('audio');player.src=data.url;player.hidden=false;}
     return;
    }
    const id=button.dataset.accountOpen;
    const data=await call('get',archive?{runId:id}:{id});
    if(destroyed)return;
    const detail=slot.querySelector('[data-account-detail]');
    if(archive){
     detail.innerHTML=`<h4>연습 질문과 답변</h4>${data.turns.map(turn=>`<article class="ip-question"><h4>${turn.number}. ${esc(turn.question)}</h4><p style="white-space:pre-wrap">${esc(turn.answer||'저장된 전사문이 없습니다. 음성으로 확인해주세요.')}</p>${turn.uploaded?`<button class="ip-btn" type="button" data-account-audio="${turn.number}" data-run-id="${esc(id)}">답변 음성 불러오기</button><audio hidden controls preload="none" style="max-width:100%"></audio>`:'<p>음성 전송이 완료되지 않은 기록입니다. 녹음한 기기에서 원본을 확인해주세요.</p>'}</article>`).join('')}`;
    }else{
     detail.innerHTML=`<h4>${esc(data.run.question.prompt)}</h4>${data.audioUrl?`<audio controls preload="none" style="max-width:100%" src="${esc(data.audioUrl)}"></audio>`:'<p>서버에 저장된 음성이 없습니다.</p>'}${mode==='job'?renderJobReport(data.run.report):renderPersonalityReport(data.run.report)}`;
    }
   }catch{
    if(!destroyed)slot.querySelector('[data-account-status]').textContent='기록을 불러오지 못했습니다. 다시 눌러주세요.';
   }finally{busy=false;if(button.isConnected)button.disabled=false;}
  }
  slot.addEventListener('click',click);
  sections.push({refresh,destroy(){revision++;slot.removeEventListener('click',click);}});
 }
 mountSection(host.querySelector('[data-account-archive]'),{title:'앱에서 전송한 연습 기록',endpoint:'/api/interview-practice-records',archive:true});
 const submitted=host.querySelector('[data-account-submitted]');
 if(mode==='ai'){
  submitted.innerHTML='<h4>실전 모의면접 기록</h4><div data-account-live></div>';
  const pending=mountLiveHistory(submitted.querySelector('[data-account-live]'),{request:(action,body)=>request('/api/interview-live',{action,...body})});
  // Register disposal before the first request resolves so navigation is safe.
  live=pending;
 }else mountSection(submitted,{title:'웹에서 제출한 연습 기록',endpoint:mode==='job'?'/api/interview-job-exam':'/api/interview-personality'});
 const ready=Promise.all(sections.map(section=>section.refresh()));
 return {ready,canLeave:()=>true,destroy(){destroyed=true;sections.forEach(section=>section.destroy());if(live)void live.then(view=>view.destroy());host.replaceChildren();}};
}
