// Stored input is mono 24 kHz signed 16-bit PCM; turn offsets exclude the WAV header.
const BYTES_PER_SECOND=24000*2;
export function turnAudioRange(turn){
 const start=turn?.audioStartBytes,end=turn?.audioEndBytes;
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>60000000||start%2||end%2)return null;
 return {start:start/BYTES_PER_SECOND,end:end/BYTES_PER_SECOND,duration:(end-start)/BYTES_PER_SECOND};
}
export function audioClock(seconds){
 const whole=Math.max(0,Math.floor(seconds));return `${Math.floor(whole/60)}:${String(whole%60).padStart(2,'0')}`;
}
export function renderTurnAudio(turn,index,available){
 const range=turnAudioRange(turn);
 if(!available)return '<p class="ila-help">이 기록의 학생 음성을 아직 재생할 수 없습니다.</p>';
 if(!range)return '<p class="ila-help">이 문답의 녹음 구간 정보가 없습니다. 아래 전체 녹음에서 확인해주세요.</p>';
 return `<div class="ila-turn-audio" data-turn-player="${index}"><div class="ila-turn-audio-heading"><button type="button" class="ip-btn" data-turn-listen="${index}" aria-pressed="false" aria-label="${index+1}번 문답 구간 듣기">구간 듣기</button><span data-turn-clock="${index}">0:00 / ${audioClock(range.duration)}</span></div><input type="range" min="0" max="${range.duration}" step="0.1" value="0" data-turn-seek="${index}" aria-label="${index+1}번 문답 녹음 위치"><p class="ila-help" data-turn-audio-status="${index}" role="status">이 문답 구간만 재생하고 끝에서 멈춥니다.</p></div>`;
}

export function mountTurnAudio(host,{source,turns=[]}={}){
 const ranges=turns.map(turnAudioRange);
 if(!source||!ranges.some(Boolean))return {destroy(){}};
 const audio=host.ownerDocument.createElement('audio');
 audio.hidden=true;audio.preload='none';audio.src=source;audio.dataset.turnAudioSource='';host.append(audio);
 let selected=-1,range=null,position=0,ended=false,destroyed=false,version=0,timer=null;
 const control=(attribute,index=selected)=>host.querySelector(`[${attribute}="${index}"]`);
 const status=(message,index=selected)=>{const node=control('data-turn-audio-status',index);if(node)node.textContent=message;};
 function clearTimer(){if(timer!==null)clearTimeout(timer);timer=null;}
 function update(){
  host.querySelectorAll('[data-turn-listen]').forEach(button=>{
   const active=Number(button.dataset.turnListen)===selected,playing=active&&!audio.paused;
   button.textContent=playing?'일시정지':active&&ended?'다시 듣기':'구간 듣기';
   button.setAttribute('aria-pressed',String(playing));
   button.setAttribute('aria-label',`${Number(button.dataset.turnListen)+1}번 문답 ${playing?'일시정지':ended&&active?'다시 듣기':'구간 듣기'}`);
  });
  if(!range)return;
  const offset=Math.min(range.duration,Math.max(0,audio.currentTime-range.start));
  const slider=control('data-turn-seek'),clock=control('data-turn-clock');
  if(slider){slider.max=String(range.duration);slider.value=String(offset);slider.setAttribute('aria-valuetext',`${audioClock(offset)} / ${audioClock(range.duration)}`);}
  if(clock)clock.textContent=`${audioClock(offset)} / ${audioClock(range.duration)}`;
 }
 function finish(){
  if(destroyed||!range||ended)return;clearTimer();ended=true;audio.pause();position=range.duration;
  try{audio.currentTime=range.end;}catch{}
  update();status('구간 재생이 끝났습니다. 다시 듣기를 누르면 처음부터 재생합니다.');
 }
 function schedule(){
  clearTimer();if(destroyed||audio.paused||audio.seeking||audio.readyState<2||!range)return;
  const remaining=range.end-audio.currentTime;
  if(remaining<=0){finish();return;}
  timer=setTimeout(finish,remaining/audio.playbackRate*1000);
 }
 function choose(index,offset=0){
  if(!ranges[index]||!control('data-turn-listen',index))return false;
  version++;clearTimer();audio.pause();selected=index;range={...ranges[index]};ended=false;
  position=Math.min(range.duration,Math.max(0,offset));
  if(Number.isFinite(audio.duration)&&audio.duration>0&&!validateDuration()){update();return false;}
  try{audio.currentTime=range.start+position;}catch{}
  update();return true;
 }
 function validateDuration(){
  if(!range||!Number.isFinite(audio.duration)||audio.duration<=0)return true;
  if(range.start>=audio.duration){audio.pause();clearTimer();status('저장된 녹음에 이 구간이 없습니다. 전체 녹음을 확인해주세요.');return false;}
  range.end=Math.min(range.end,audio.duration);range.duration=range.end-range.start;position=Math.min(position,range.duration);return true;
 }
 async function listen(index){
  if(destroyed)return;
  if(index===selected&&!audio.paused){version++;audio.pause();clearTimer();update();status('일시정지했습니다. 구간 듣기를 누르면 이어서 재생합니다.');return;}
  const resume=index===selected&&!ended&&range&&audio.currentTime>=range.start&&audio.currentTime<range.end;
  const offset=resume?audio.currentTime-range.start:0;
  if(!choose(index,offset))return;
  const ticket=version;
  host.querySelectorAll('audio').forEach(other=>{if(other!==audio)other.pause();});
  const speed=host.querySelector('[data-turn-speed]');audio.playbackRate=Number(speed?.value)||1;
  status('녹음을 불러오는 중…');
  try{
   await audio.play();if(destroyed||ticket!==version)return;
   status('이 문답 구간을 재생하고 있습니다.');update();schedule();
  }catch(error){
   if(destroyed||ticket!==version||error.name==='AbortError')return;
   audio.pause();update();status(error.name==='NotAllowedError'?'재생 버튼을 다시 눌러주세요.':'음성을 재생하지 못했습니다. 기록을 닫았다 다시 열어 재시도해주세요.');
  }
 }
 function metadata(){
  if(destroyed||selected<0)return;
  if(!validateDuration()){version++;update();return;}
  try{audio.currentTime=range.start+position;}catch{}
  update();schedule();
 }
 function progress(){
  if(destroyed||!range)return;if(ended||audio.seeking){update();return;}
  if(audio.currentTime>=range.end){finish();return;}
  if(audio.currentTime<range.start){try{audio.currentTime=range.start;}catch{}}
  update();
 }
 function pause(){clearTimer();update();if(!audio.paused){schedule();return;}if(range&&!ended)status('일시정지했습니다. 구간 듣기를 누르면 이어서 재생합니다.');}
 function click(event){const button=event.target.closest('[data-turn-listen]');if(button&&host.contains(button))void listen(Number(button.dataset.turnListen));}
 function input(event){
  if(!event.target.matches('[data-turn-seek]'))return;
  const index=Number(event.target.dataset.turnSeek),offset=Number(event.target.value);
  const playing=index===selected&&!audio.paused;
  if(index!==selected){choose(index,offset);status('녹음 위치를 옮겼습니다. 구간 듣기를 눌러 재생하세요.');return;}
  if(!range)return;position=Math.min(range.duration,Math.max(0,offset));ended=false;
  try{audio.currentTime=range.start+position;}catch{}
  update();if(position>=range.duration)finish();else if(playing)schedule();
 }
 function change(event){if(event.target.matches('[data-turn-speed]')){audio.playbackRate=Number(event.target.value)||1;schedule();}}
 function toggle(event){
  const panel=event.target;if(!panel.matches('details')||panel.open)return;
  panel.querySelectorAll('audio').forEach(player=>player.pause());
  const button=panel.querySelector('[data-turn-listen]');
  if(button&&Number(button.dataset.turnListen)===selected){audio.pause();clearTimer();update();}
 }
 function error(){if(destroyed||selected<0)return;audio.pause();clearTimer();update();status('녹음 링크가 만료됐거나 음성을 읽을 수 없습니다. 기록을 닫았다 다시 열어주세요.');}
 const events={loadedmetadata:metadata,timeupdate:progress,play:schedule,playing:schedule,canplay:schedule,pause,seeking:clearTimer,waiting:clearTimer,stalled:clearTimer,seeked:schedule,ratechange:schedule,ended:finish,error};
 for(const [name,handler] of Object.entries(events))audio.addEventListener(name,handler);
 host.addEventListener('click',click);host.addEventListener('input',input);host.addEventListener('change',change);
 host.addEventListener('toggle',toggle,true);
 return {destroy(){
  if(destroyed)return;destroyed=true;version++;clearTimer();audio.pause();
  for(const [name,handler] of Object.entries(events))audio.removeEventListener(name,handler);
  host.removeEventListener('click',click);host.removeEventListener('input',input);host.removeEventListener('change',change);
  host.removeEventListener('toggle',toggle,true);
  audio.removeAttribute('src');audio.load();audio.remove();
 }};
}
