import {loadConversationAudio} from './interview-live-conversation-audio.mjs?v=20261207-conversation';
// Both saved channels share a mono 24 kHz signed 16-bit PCM timeline.
const BYTES_PER_SECOND=24000*2;
export function turnAudioRange(turn){
 const start=turn?.audioStartBytes,end=turn?.audioEndBytes;
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>60000000||start%2||end%2)return null;
 return {start:start/BYTES_PER_SECOND,end:end/BYTES_PER_SECOND,duration:(end-start)/BYTES_PER_SECOND};
}
export function audioClock(seconds){
 const whole=Math.max(0,Math.floor(seconds));return `${Math.floor(whole/60)}:${String(whole%60).padStart(2,'0')}`;
}
export async function seekAudioReady(audio,target,{signal,timeoutMs=20000}={}){
 const aborted=()=>Object.assign(Error('Playback canceled'),{name:'AbortError'});
 function waitFor(predicate,start){
  if(signal?.aborted)return Promise.reject(aborted());
  if(predicate())return Promise.resolve();
  return new Promise((resolve,reject)=>{
   const events=['loadedmetadata','loadeddata','canplay','seeked','durationchange'];
   let timer;
   const cleanup=()=>{clearTimeout(timer);events.forEach(name=>audio.removeEventListener(name,check));audio.removeEventListener('error',error);signal?.removeEventListener('abort',cancel);};
   const check=()=>{if(predicate()){cleanup();resolve();}};
   const error=()=>{cleanup();reject(Error('recording_unavailable'));};
   const cancel=()=>{cleanup();reject(aborted());};
   events.forEach(name=>audio.addEventListener(name,check));audio.addEventListener('error',error);signal?.addEventListener('abort',cancel,{once:true});
   timer=setTimeout(()=>{cleanup();reject(Error('recording_timeout'));},timeoutMs);
   try{start?.();check();}catch(e){cleanup();reject(e);}
  });
 }
 // Do not start audible playback while metadata or a seek to the selected start is pending.
 await waitFor(()=>audio.readyState>=1,()=>{audio.preload='auto';if(audio.networkState!==2)audio.load();});
 if(signal?.aborted)throw aborted();
 if(Number.isFinite(audio.duration)&&target>=audio.duration)throw Error('recording_range_unavailable');
 audio.currentTime=target;
 await waitFor(()=>!audio.seeking&&audio.readyState>=2&&Math.abs(audio.currentTime-target)<0.08);
 if(signal?.aborted)throw aborted();
}
export function renderTurnAudio(turn,index,available){
 const range=turnAudioRange(turn);
 if(!available)return '<p class="ila-help">이 기록의 녹음을 아직 재생할 수 없습니다.</p>';
 if(!range)return '<p class="ila-help">이 문답의 녹음 구간 정보가 없습니다. 아래 전체 녹음에서 확인해주세요.</p>';
 return `<div class="ila-turn-audio" data-turn-player="${index}"><div class="ila-turn-audio-heading"><button type="button" class="ip-btn" data-turn-listen="${index}" aria-pressed="false" aria-label="${index+1}번 문답 질문과 답변 함께 듣기">질문·답변 듣기</button><span data-turn-clock="${index}">0:00 / ${audioClock(range.duration)}</span></div><input type="range" min="0" max="${range.duration}" step="0.1" value="0" data-turn-seek="${index}" aria-label="${index+1}번 문답 녹음 위치"><div class="ila-turn-audio-actions"><button type="button" class="ip-btn" data-turn-restart="${index}" aria-label="${index+1}번 문답 처음부터 듣기">처음부터 듣기</button><button type="button" class="ip-btn" data-turn-context="${index}" aria-label="${index+1}번 문답 앞 2초 포함해서 듣기">앞 2초 포함</button></div><p class="ila-help" data-turn-audio-status="${index}" role="status">면접관 질문과 학생 답변을 함께 듣습니다. 구간 끝에서 자동으로 멈춥니다.</p></div>`;
}

export function mountTurnAudio(host,{source,questionSource,turns=[]}={}){
 const ranges=turns.map(turnAudioRange);
 if((!source&&!questionSource)||!ranges.some(Boolean))return {destroy(){}};
 const audio=host.ownerDocument.createElement('audio');
 audio.hidden=true;audio.preload='none';audio.dataset.turnAudioSource='';host.append(audio);
 let selected=-1,range=null,position=0,ended=false,destroyed=false,version=0,timer=null,pending=null,prepared=false,clip=null;
 const clipKey=value=>`${value.start}:${value.end}`;
 function cancelPending(){pending?.abort();pending=null;}
 const control=(attribute,index=selected)=>host.querySelector(`[${attribute}="${index}"]`);
 const status=(message,index=selected)=>{const node=control('data-turn-audio-status',index);if(node)node.textContent=message;};
 function clearTimer(){if(timer!==null)clearTimeout(timer);timer=null;}
 function update(){
  host.querySelectorAll('[data-turn-listen]').forEach(button=>{
   const active=Number(button.dataset.turnListen)===selected,playing=active&&!audio.paused;
   button.textContent=active&&pending&&!prepared?'준비 취소':playing?'일시정지':active&&ended?'다시 듣기':active&&position>0?'이어서 듣기':'질문·답변 듣기';
   button.setAttribute('aria-pressed',String(playing));
   button.setAttribute('aria-label',`${Number(button.dataset.turnListen)+1}번 문답 ${button.textContent}`);
  });
  if(!range)return;
  if(prepared&&!audio.seeking&&!ended)position=Math.min(range.duration,Math.max(0,audio.currentTime));
  const offset=ended?range.duration:position;
  const slider=control('data-turn-seek'),clock=control('data-turn-clock');
  if(slider){slider.max=String(range.duration);slider.value=String(offset);slider.setAttribute('aria-valuetext',`${audioClock(offset)} / ${audioClock(range.duration)}`);}
  if(clock)clock.textContent=`${audioClock(offset)} / ${audioClock(range.duration)}`;
 }
 function finish(){
  if(destroyed||!range||ended)return;clearTimer();ended=true;audio.pause();position=range.duration;
  try{audio.currentTime=range.duration;}catch{}
  update();status('구간 재생이 끝났습니다. 다시 듣기를 누르면 처음부터 재생합니다.');
 }
 function schedule(){
  clearTimer();if(destroyed||audio.paused||audio.seeking||audio.readyState<2||!range)return;
  const remaining=range.duration-audio.currentTime;
  if(remaining<=0){finish();return;}
  timer=setTimeout(finish,remaining/audio.playbackRate*1000);
 }
 function choose(index,offset=0,{leadIn=false,keep=false}={}){
  if(!ranges[index]||!control('data-turn-listen',index))return false;
  const next=keep&&index===selected&&range?{...range}:{...ranges[index]};
  if(leadIn){next.start=Math.max(0,next.start-2);next.duration=next.end-next.start;}
  version++;cancelPending();clearTimer();audio.pause();selected=index;range=next;ended=false;prepared=false;
  position=Math.min(range.duration,Math.max(0,offset));
  update();return true;
 }
 function validateDuration(){
  if(!range||!Number.isFinite(audio.duration)||audio.duration<=0)return true;
  range.duration=Math.min(range.duration,audio.duration);position=Math.min(position,range.duration);return true;
 }
 async function listen(index,{restart=false,leadIn=false,seekOffset=null}={}){
  if(destroyed)return;
  if(index===selected&&!restart&&!leadIn&&seekOffset===null&&(pending||!audio.paused)){version++;cancelPending();audio.pause();clearTimer();update();status('일시정지했습니다. 이어서 듣기 또는 처음부터 듣기를 선택하세요.');return;}
  update();
  const same=index===selected&&!restart&&!leadIn;
  const offset=seekOffset!==null?seekOffset:same&&!ended?position:0;
  if(!choose(index,offset,{leadIn,keep:same}))return;
  const ticket=version;
  const operation=new AbortController();pending=operation;
  host.querySelectorAll('audio').forEach(other=>{if(other!==audio)other.pause();});
  const speed=host.querySelector('[data-turn-speed]');audio.playbackRate=Number(speed?.value)||1;
  status('질문과 답변 음성을 준비하는 중…');update();
  try{
   const key=clipKey(range);
   if(clip?.key!==key){
    const loaded=await loadConversationAudio({input:source,output:questionSource,range,signal:operation.signal});
    if(destroyed||ticket!==version)return;
    const previous=clip?.url;clip={...loaded,key,url:URL.createObjectURL(loaded.blob)};
    audio.src=clip.url;audio.load();if(previous)URL.revokeObjectURL(previous);
   }
   range.duration=Math.min(range.duration,clip.duration);
   await seekAudioReady(audio,position,{signal:operation.signal});
   if(destroyed||ticket!==version)return;
   prepared=true;
   await audio.play();if(destroyed||ticket!==version)return;
   pending=null;status(!clip.hasQuestion?'이 구간의 질문 음성이 없어 학생 답변만 재생합니다.':!clip.hasStudent?'이 구간의 학생 음성이 없어 질문 음성만 재생합니다.':leadIn?'질문과 답변을 저장된 구간보다 최대 2초 앞부터 함께 재생합니다.':'면접관 질문과 학생 답변을 함께 재생하고 있습니다.');update();schedule();
  }catch(error){
   if(destroyed||ticket!==version||error.name==='AbortError')return;
   pending=null;operation.abort();audio.pause();update();status(error.name==='NotAllowedError'?'재생 버튼을 다시 눌러주세요.':error.message==='recording_range_unavailable'?'이 구간을 함께 재생할 수 없습니다. 아래 전체 녹음을 확인해주세요.':'음성을 재생하지 못했습니다. 기록을 닫았다 다시 열어 재시도해주세요.');
  }
 }
 function metadata(){
  if(destroyed||selected<0||clip?.key!==clipKey(range))return;
  if(!validateDuration()){version++;cancelPending();prepared=false;update();return;}
  update();
 }
 function progress(){
  if(destroyed||!range)return;if(!prepared||ended||audio.seeking){update();return;}
  if(audio.currentTime>=range.duration){finish();return;}
  update();
 }
 function pause(){clearTimer();update();if(pending&&!prepared)return;if(!audio.paused){schedule();return;}if(range&&!ended)status('일시정지했습니다. 이어서 듣기 또는 처음부터 듣기를 선택하세요.');}
 function click(event){
  const button=event.target.closest('[data-turn-listen],[data-turn-restart],[data-turn-context]');if(!button||!host.contains(button))return;
  if(button.hasAttribute('data-turn-restart'))void listen(Number(button.dataset.turnRestart),{restart:true});
  else if(button.hasAttribute('data-turn-context'))void listen(Number(button.dataset.turnContext),{leadIn:true});
  else void listen(Number(button.dataset.turnListen));
 }
 function input(event){
  if(!event.target.matches('[data-turn-seek]'))return;
  const index=Number(event.target.dataset.turnSeek),offset=Number(event.target.value);
  const playing=index===selected&&!audio.paused;
  if(index!==selected){choose(index,offset);status('녹음 위치를 옮겼습니다. 구간 듣기를 눌러 재생하세요.');return;}
  if(pending){void listen(index,{seekOffset:offset});return;}
  if(!range)return;version++;cancelPending();position=Math.min(range.duration,Math.max(0,offset));ended=false;
  try{audio.currentTime=position;}catch{}
  update();if(position>=range.duration)finish();else if(playing)schedule();
 }
 function change(event){if(event.target.matches('[data-turn-speed]')){audio.playbackRate=Number(event.target.value)||1;schedule();}}
 function toggle(event){
  const panel=event.target;if(!panel.matches('details')||panel.open)return;
  panel.querySelectorAll('audio').forEach(player=>player.pause());
  const button=panel.querySelector('[data-turn-listen]');
  if(button&&Number(button.dataset.turnListen)===selected){version++;cancelPending();audio.pause();clearTimer();update();}
 }
 function otherPlay(event){if(event.target!==audio&&event.target.matches('audio')){version++;cancelPending();audio.pause();clearTimer();update();}}
 function error(){if(destroyed||selected<0)return;version++;cancelPending();audio.pause();clearTimer();update();status('녹음 링크가 만료됐거나 음성을 읽을 수 없습니다. 기록을 닫았다 다시 열어주세요.');}
 const events={loadedmetadata:metadata,timeupdate:progress,play:schedule,playing:schedule,canplay:schedule,pause,seeking:clearTimer,waiting:clearTimer,stalled:clearTimer,seeked:schedule,ratechange:schedule,ended:finish,error};
 for(const [name,handler] of Object.entries(events))audio.addEventListener(name,handler);
 host.addEventListener('click',click);host.addEventListener('input',input);host.addEventListener('change',change);
 host.addEventListener('toggle',toggle,true);
 host.addEventListener('play',otherPlay,true);
 return {destroy(){
  if(destroyed)return;destroyed=true;version++;cancelPending();clearTimer();audio.pause();
  for(const [name,handler] of Object.entries(events))audio.removeEventListener(name,handler);
  host.removeEventListener('click',click);host.removeEventListener('input',input);host.removeEventListener('change',change);
  host.removeEventListener('toggle',toggle,true);
  host.removeEventListener('play',otherPlay,true);
  audio.removeAttribute('src');audio.load();audio.remove();
  if(clip){URL.revokeObjectURL(clip.url);clip=null;}
 }};
}
