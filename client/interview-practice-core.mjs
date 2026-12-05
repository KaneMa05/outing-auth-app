import {interviewTrackMatches} from './interview-tracks.js?v=20261205-practice-tracks';
import {indexQuestionAudioCatalog,resolveQuestionAudio,questionDisplayPrompt} from './interview-question-audio.js?v=20261130-question-wording';
import {createRecordingCaptions,captionSlot,captionNotice} from './interview-recording-captions.mjs?v=20261125-recording-captions';
import {createPracticeExamples,referenceSlot} from './interview-practice-examples.mjs?v=20261130-result-examples';
import {createInputActivity} from './interview-input-activity.mjs?v=20261119-mic-entry';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hash=async blob=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(v=>v.toString(16).padStart(2,'0')).join('');
const stamp=s=>new Date(s).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
export function eligible(questions,{mode,track,field='',region=''}){return questions.filter(q=>q.id&&q.prompt&&q.category===mode&&interviewTrackMatches(track,q.tracks||[])&&(!field||q.fieldIds?.includes(field))&&(mode!=='job'||!region||q.regions?.includes(region)));}
export function questionProgress(records,id){const answered=records.filter(r=>r.turns.some(t=>t.questionId===id&&t.blob?.size>44));return {count:answered.length,latest:answered.map(r=>r.recordedAt).sort().at(-1)};}
export function progressLabel(value){return value.count?`답변 완료 · ${value.count}회 · 최근 ${stamp(value.latest)}`:'답변 미완료 · 0회 · 최근 연습 없음';}
function openStore(){return new Promise((resolve,reject)=>{const r=indexedDB.open('ronpark-practice-pilot-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('runs',{keyPath:'runId'});r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result;resolve({run(method,value){return new Promise((yes,no)=>{const tx=db.transaction('runs',method==='get'||method==='getAll'?'readonly':'readwrite'),request=tx.objectStore('runs')[method](value);let result;request.onsuccess=()=>result=request.result;tx.oncomplete=()=>yes(result);tx.onerror=()=>no(tx.error);tx.onabort=()=>no(tx.error);});},close:()=>db.close()});};});}
export async function mountPractice(host,{mode,accountId,request,renderView,initialScreen='home',onClose}){
 const recordingCaptions=createRecordingCaptions({host,request});
 const practiceExamples=createPracticeExamples({host,request,accountId,mode});
 const historyOnly=initialScreen==='records';
 let destroyed=false,busy=false,screen=historyOnly?'records':'home',catalog,store,records=[],field='',region='',count=3,stars=false,notice='',run=null,selected=[],index=0,stream,recorder,parts=[],questionAudio,questionTicket=0,answerStarted=0,timer,analyzer,audioContext,talking=false,playURLs=[],syncing=false,syncAgain=false,startGeneration=0,countdown=null,sessionStarted=0,historyResult=false;
 const scope='practice-pilot:'+encodeURIComponent(accountId)+':'+mode;
 let answerFilter='all';
 let favorites=new Set();try{favorites=new Set(JSON.parse(localStorage.getItem(scope+':favorites')||'[]'));count=Number(localStorage.getItem(scope+':count'))||3;}catch{}
 if(![3,5,10,15,20].includes(count))count=3;
 let audioCatalogs={};
 const questionTitle=question=>questionDisplayPrompt(question,audioCatalogs);
 let finishQuestion;
 let inputActivity;
 const inputWarning='마이크 입력이 확인되지 않습니다. 마이크 권한과 연결 상태를 확인하고, 기기 가까이에서 말씀해주세요. 말하기 전에는 자동으로 넘어가지 않습니다.';
 const list=()=>eligible(catalog?.questions||[],{mode,track:catalog?.track,field,region});
 const button=(label,action,attrs='')=>`<button type="button" class="ip-btn ${['quick','configured','answer'].includes(action)?'ip-primary':''}" data-pilot="${action}" ${attrs}>${esc(label)}</button>`;
 const save=async()=>{await store.run('put',run);await reload();};
 const reload=async()=>{records=(await store.run('getAll')).filter(r=>r.accountId===accountId&&r.mode===mode).sort((a,b)=>b.recordedAt.localeCompare(a.recordedAt));};
 const meta=r=>({runId:r.runId,mode:r.mode,track:r.track,fieldId:r.fieldId,fieldLabel:r.fieldLabel,region:r.region,recordedAt:r.recordedAt,questionCount:r.questionCount,completed:r.completed,finished:r.finished,turns:r.turns.map(({number,questionId,question,answer,duration,audioBytes,audioHash,audioMime})=>({number,questionId,question,answer,duration,audioBytes,audioHash,audioMime}))});
 async function sync(){syncAgain=true;if(syncing||destroyed||!store)return;syncing=true;const syncedRuns=new Set();try{while(syncAgain&&!destroyed){syncAgain=false;for(const row of (await store.run('getAll')).filter(r=>r.accountId===accountId).sort((a,b)=>a.recordedAt.localeCompare(b.recordedAt))){
   if(destroyed)break;const payload=meta(row),fingerprint=JSON.stringify(payload);if(row.synced===fingerprint)continue;
   const plan=await request('/api/interview-practice-records',{...payload,action:'sync'});
   for(const upload of plan.uploads){if(destroyed)throw Error('closed');const turn=row.turns.find(t=>t.number===upload.number&&t.audioHash===upload.audioHash);if(!turn?.blob)throw Error('missing_audio');const url=new URL(upload.url),ext={'audio/mp4':'m4a','audio/webm':'webm','audio/ogg':'ogg'}[turn.audioMime];
    if(url.protocol!=='https:'||!url.hostname.endsWith('.supabase.co')||url.username||url.password||url.port||url.pathname!==`/storage/v1/object/upload/sign/interview-practice/${row.runId}/${turn.number}-${turn.audioHash}.${ext}`)throw Error('invalid_upload');
    const response=await fetch(url,{method:'PUT',credentials:'omit',redirect:'error',headers:{'Content-Type':turn.audioMime,'x-upsert':'true'},body:turn.blob});if(!response.ok)throw Error('upload_failed');if(destroyed)throw Error('closed');await request('/api/interview-practice-records',{action:'uploaded',runId:row.runId,number:turn.number,audioHash:turn.audioHash});
   }
   const latest=await store.run('get',row.runId);if(latest&&JSON.stringify(meta(latest))===fingerprint){latest.synced=fingerprint;await store.run('put',latest);syncedRuns.add(row.runId);}
  }await reload();}}
  catch{syncAgain=false;}finally{syncing=false;if(!destroyed&&screen==='records')render();if(!destroyed&&screen==='result'){void recordingCaptions.refresh();if(syncedRuns.has(run?.runId))practiceExamples.afterSync();}if(destroyed)store?.close();}
 }
 function stopQuestion(){questionTicket++;finishQuestion?.();finishQuestion=null;if(questionAudio){questionAudio.pause();questionAudio=null;}globalThis.speechSynthesis?.cancel();}
 function stopHardware(){clearInterval(timer);stream?.getTracks().forEach(t=>t.stop());stream=null;if(audioContext){void audioContext.close();audioContext=null;}analyzer=null;}
 function releasePlayers(){host.querySelectorAll('audio').forEach(a=>a.pause());playURLs.forEach(URL.revokeObjectURL);playURLs=[];}
 function render(){if(destroyed)return;releasePlayers();const all=list(),fields=catalog?.fields||[];
  const scoped=all.filter(q=>!stars||favorites.has(q.id));
  const answeredCount=scoped.filter(q=>questionProgress(records,q.id).count>0).length;
  const listedQuestions=scoped.filter(q=>answerFilter==='all'||(questionProgress(records,q.id).count>0)===(answerFilter==='answered'));
  if(renderView){host.innerHTML=renderView({screen,mode,busy,talking,countdown,index,selected,run,field,region,count,stars,answerFilter,listedQuestions,answeredCount,unansweredCount:scoped.length-answeredCount,notice,fields,all,catalog,favorites,historyResult,historyOnly,
   records:records.map(r=>({...r,pending:r.synced!==JSON.stringify(meta(r))})),progress:id=>progressLabel(questionProgress(records,id)),
   questionTitle,audio:blob=>{const url=URL.createObjectURL(blob);playURLs.push(url);return url;}});
   host.querySelectorAll('audio').forEach(a=>a.onplay=()=>host.querySelectorAll('audio').forEach(other=>{if(a!==other)other.pause();}));recordingCaptions.show(screen==='result'?run:null);practiceExamples.show(screen==='result'?run:null);return;}
  let html=`<div class="ip-toolbar">${button(screen==='home'?'모의면접 메뉴로':'‹ 뒤로','back')}</div><h2>${screen==='catalog'?'질문 골라 연습':screen==='result'?'면접 결과':screen==='records'?'내 면접 기록':mode==='job'?'직무 질문별 연습':'인성 질문별 연습'}</h2>`;
  if(screen==='home')html+=`<section class="ip-panel"><h3>빠른 연습</h3><p>무작위 최대 3문항</p>${button(busy?'준비 중…':'바로 연습하기','quick',`${busy||!all.length?'disabled':''}`)}</section><section class="ip-panel">${button('질문 골라 연습','catalog')}${button('연습 설정','settings')}${button('내 면접 기록','records')}</section>`;
  const filters=`<label>분야<select data-pilot-field><option value="">전체 분야</option>${fields.map(f=>`<option value="${esc(f.id)}" ${field===f.id?'selected':''}>${esc(f.label)}</option>`).join('')}</select></label>`;
  if(screen==='settings')html+=`<section class="ip-panel">${filters}${mode==='job'?`<label>기출 지역<select data-pilot-region><option value="">전체 지역</option>${[...new Set(catalog.questions.flatMap(q=>q.regions||[]))].sort().map(r=>`<option ${r===region?'selected':''}>${esc(r)}</option>`).join('')}</select></label>`:''}<label>문항 수<select data-pilot-count>${[3,5,10,15,20].map(n=>`<option ${n===count?'selected':''} value="${n}">${n}문항</option>`).join('')}</select></label>${button('이 설정으로 연습하기','configured',busy||!all.length?'disabled':'')}</section>`;
  if(screen==='catalog')html+=`${filters}<div class="ip-toolbar">${button('전체 질문','all',`aria-pressed="${!stars}"`)}${button('즐겨찾기','stars',`aria-pressed="${stars}"`)}</div>${all.filter(q=>!stars||favorites.has(q.id)).map(q=>`<article class="ip-panel"><div class="ip-row"><h3>${esc(questionTitle(q))}</h3>${button(favorites.has(q.id)?'★':'☆','favorite',`data-id="${esc(q.id)}" aria-label="${favorites.has(q.id)?'즐겨찾기 해제':'즐겨찾기 추가'}"`)}</div><p data-progress="${esc(q.id)}">${esc(progressLabel(questionProgress(records,q.id)))}</p>${button('이 질문 연습하기','one',`data-id="${esc(q.id)}" ${busy?'disabled':''}`)}</article>`).join('')||'<p>해당 질문이 없습니다.</p>'}`;
  if(screen==='live')html+=`<p>질문 ${index+1} / ${selected.length}</p><h3>${esc(questionTitle(selected[index]))}</h3><p data-live-status>${talking?'질문을 듣는 중':'이제 답변해 주세요'}</p><progress data-level max="1" value="0"></progress><div class="ip-toolbar">${button('질문 다시 듣기','replay',talking||recorder?.state==='recording'?'disabled':'')}${button('답변 완료 →','answer',talking||busy?'disabled':'')}${button('면접 종료','end')}</div>`;
  if(screen==='result')html+=`${run.turns.length?captionNotice():''}${run.turns.map(t=>{const url=URL.createObjectURL(t.blob);playURLs.push(url);return `<article class="ip-panel"><h3>${t.number}. ${esc(questionTitle({id:t.questionId,prompt:t.question,category:mode}))}</h3><p>${Math.round(t.duration)}초</p><audio controls preload="none" src="${url}"></audio>${captionSlot(t.number)}${run.completed===true&&run.finished===true?referenceSlot(t.number):''}</article>`;}).join('')}${button('같은 질문으로 다시 연습','repeat')}${button('연습 홈으로','home')}${button('내 면접 기록','records')}`;
  if(screen==='records')html+=records.map(r=>`<article class="ip-panel"><h3>${esc(stamp(r.recordedAt))}</h3><p>답변 ${r.turns.length}/${r.questionCount}개 · ${r.completed?'완료':'중단'}${r.synced===JSON.stringify(meta(r))?'':' · 전송 대기'}</p>${button('기록 보기','record',`data-id="${r.runId}"`)}${button('기기 기록 삭제','delete',`data-id="${r.runId}"`)}</article>`).join('')||'<p>저장된 연습 기록이 없습니다.</p>';
  if(notice)html+=`<p role="status">${esc(notice)}</p>`;host.innerHTML=html;
  host.querySelectorAll('audio').forEach(a=>a.onplay=()=>host.querySelectorAll('audio').forEach(other=>{if(a!==other)other.pause();}));recordingCaptions.show(screen==='result'?run:null);practiceExamples.show(screen==='result'?run:null);
 }
 async function load(){const data=await request('/api/interview-prep',{action:'practice_bootstrap',mode,...(renderView?{}:{pilot:true})});if(data.accountId!==accountId||data.mode!==mode)throw Error('account_changed');catalog=data;}
 async function loadAudio(){await Promise.all(['job','personality'].map(async category=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
  try{const r=await fetch(`/assets/interview-${category}-audio/catalog.json`,{cache:'no-cache',signal:controller.signal});if(r.ok)audioCatalogs[category]=indexQuestionAudioCatalog(await r.json());}catch{}finally{clearTimeout(timer);}
 }));}
 async function start(ids){if(busy||!ids.length||destroyed)return;const ticket=++startGeneration;busy=true;notice='';render();let acquired;
  try{const Context=globalThis.AudioContext||globalThis.webkitAudioContext;if(Context){audioContext=new Context();void audioContext.resume();}await load();if(destroyed||ticket!==startGeneration)return;const available=list();selected=ids.map(id=>available.find(q=>q.id===id));if(selected.some(q=>!q)||new Set(ids).size!==ids.length)throw Error('question_changed');
   const mime=['audio/mp4','audio/webm;codecs=opus','audio/ogg;codecs=opus'].find(t=>globalThis.MediaRecorder?.isTypeSupported(t));if(!mime)throw Error('recording_unsupported');
   if(!navigator.mediaDevices?.getUserMedia)throw Error('microphone_unavailable');
   acquired=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,sampleRate:16000,echoCancellation:true,noiseSuppression:true}});if(destroyed||ticket!==startGeneration){acquired.getTracks().forEach(t=>t.stop());return;}if(!acquired.getAudioTracks().some(t=>t.readyState==='live'&&t.enabled))throw Error('microphone_unavailable');if(document.hidden)throw Error('background');stream=acquired;if(audioContext){analyzer=audioContext.createAnalyser();analyzer.fftSize=2048;audioContext.createMediaStreamSource(stream).connect(analyzer);}
   run={runId:crypto.randomUUID(),accountId,mode,track:catalog.track,fieldId:field,fieldLabel:catalog.fields.find(f=>f.id===field)?.label||'',region:mode==='job'?region:'',recordedAt:new Date().toISOString(),questionCount:selected.length,completed:false,finished:false,turns:[],mime};await save();if(destroyed||ticket!==startGeneration){acquired.getTracks().forEach(t=>t.stop());return;}if(document.hidden)throw Error('background');index=0;historyResult=false;screen='live';busy=false;void sync();
   if(renderView){for(let n=3;n>0;n--){if(destroyed||ticket!==startGeneration||screen!=='live'||document.hidden)return;countdown=n;render();await new Promise(resolve=>setTimeout(resolve,1000));}countdown=null;if(destroyed||ticket!==startGeneration||screen!=='live'||document.hidden)return;}
   sessionStarted=performance.now();await ask();
  }catch(error){acquired?.getTracks().forEach(t=>t.stop());if(destroyed||ticket!==startGeneration)return;stopHardware();busy=false;notice=['NotAllowedError','SecurityError'].includes(error.name)?'마이크 사용을 허용해야 면접을 시작할 수 있습니다. 브라우저·앱 설정에서 마이크 권한을 허용한 뒤 다시 시작해주세요.':['NotFoundError','NotReadableError'].includes(error.name)||error.message==='microphone_unavailable'?'사용 가능한 마이크가 없습니다. 기기의 마이크 연결과 사용 권한을 확인한 뒤 다시 시작해주세요.':'문항·권한·기기 저장 공간을 확인한 뒤 다시 시작해주세요.';render();}
 }
 async function playQuestion(q){
  const recorded=resolveQuestionAudio(q,audioCatalogs);
  await new Promise(resolve=>{let settled=false;const done=()=>{if(settled)return;settled=true;clearTimeout(timeout);finishQuestion=null;resolve();};const timeout=setTimeout(done,30000);finishQuestion=done;
   if(recorded.state==='matched'){questionAudio=new Audio(recorded.url);questionAudio.onended=done;questionAudio.onerror=done;void questionAudio.play().catch(done);}
   else if(globalThis.speechSynthesis){const speech=new SpeechSynthesisUtterance(q.prompt);speech.lang='ko-KR';speech.onend=done;speech.onerror=done;speechSynthesis.speak(speech);}else done();
  });
 }
 async function ask(){stopQuestion();talking=true;render();const ticket=questionTicket;await playQuestion(selected[index]);if(destroyed||ticket!==questionTicket||screen!=='live')return;talking=false;parts=[];
  try{recorder=new MediaRecorder(stream,{mimeType:run.mime,audioBitsPerSecond:32000});recorder.ondataavailable=e=>{if(e.data.size)parts.push(e.data);};answerStarted=performance.now();recorder.start(1000);
   inputActivity=createInputActivity({startedAt:Date.now()});if(notice===inputWarning)notice='';render();timer=setInterval(()=>{
    if(destroyed||screen!=='live'||busy||talking)return;
    let volume=0;if(analyzer){const samples=new Float32Array(analyzer.fftSize);analyzer.getFloatTimeDomainData(samples);volume=Math.sqrt(samples.reduce((n,v)=>n+v*v,0)/samples.length);}
    const available=!!analyzer&&audioContext?.state==='running'&&stream?.getAudioTracks().some(t=>t.readyState==='live'&&t.enabled&&!t.muted);
    const input=inputActivity.sample(Date.now(),volume,available);
    if(input.warning&&!input.confirmed&&notice!==inputWarning){notice=inputWarning;render();}else if(input.confirmed&&notice===inputWarning){notice='';render();}
    const meter=host.querySelector('[data-level]');if(meter)meter.value=Math.min(1,volume*8);
    const wave=host.querySelector('[data-practice-wave]');if(wave)wave.style.setProperty('--voice-level',String(Math.max(.12,Math.min(1,volume*12))));
    const clock=host.querySelector('[data-practice-elapsed]');if(clock){const elapsed=Math.floor((performance.now()-sessionStarted)/1000);clock.textContent=Math.floor(elapsed/60)+':'+String(elapsed%60).padStart(2,'0');}
    if(input.advance){void answer();return;}
    if(performance.now()-answerStarted>=120000){if(input.confirmed)void answer();else{notice='마이크 입력이 확인되지 않아 면접을 중단했습니다. 기기 설정을 확인한 뒤 다시 연습해주세요.';void end(false);}}
   },100);
  }catch{notice='마이크를 시작하지 못했습니다. 권한을 확인해주세요.';await end(false);}
 }
 async function capture(){clearInterval(timer);if(!recorder||!['recording','paused'].includes(recorder.state))return;const active=recorder;await new Promise(resolve=>{active.onstop=resolve;active.stop();});recorder=null;const blob=new Blob(parts,{type:active.mimeType.split(';')[0]});if(blob.size<=44)throw Error('empty_recording');const turn={number:index+1,questionId:selected[index].id,question:selected[index].prompt,answer:'',duration:Math.min(120,(performance.now()-answerStarted)/1000),audioBytes:blob.size,audioHash:await hash(blob),audioMime:blob.type,blob};run.turns.push(turn);await save();void sync();}
 async function answer(){if(busy||talking||countdown!==null||screen!=='live')return;busy=true;try{await capture();if(renderView&&mode==='job'){screen='review';busy=false;render();}else if(index+1===selected.length)await end(true);else{index++;busy=false;await ask();}}catch{notice='답변 저장에 실패했습니다. 기기 저장 공간을 확인해주세요.';busy=false;render();}}
 async function end(completed){startGeneration++;countdown=null;stopQuestion();try{await capture();run.completed=completed;run.finished=true;await save();}catch{notice='기기 저장 공간을 확인해주세요.';}stopHardware();screen='result';busy=false;historyResult=false;render();void sync();}
 const sample=n=>list().map(q=>({q,sort:crypto.getRandomValues(new Uint32Array(1))[0]})).sort((a,b)=>a.sort-b.sort).slice(0,n).map(v=>v.q.id);
 async function click(event){const b=event.target.closest('[data-pilot],[data-practice-action]');if(!b||b.disabled||!host.contains(b))return;const action=b.dataset.practiceAction||b.dataset.pilot;if(['back','home','records','record','repeat'].includes(action)&&!recordingCaptions.allowLeave())return;if(busy&&action!=='back')return;
  if(historyOnly&&!['back','records','record','delete'].includes(action))return;
  if(historyOnly&&action==='back'&&screen==='records'){onClose?.();return;}
  if(action==='back'){if(busy&&!['live','review'].includes(screen)){startGeneration++;busy=false;stopHardware();screen='home';notice='';render();return;}if(busy)return;if(['live','review'].includes(screen)){if(confirm('면접을 종료하고 지금까지의 답변을 저장할까요?'))await end(false);return;}if(screen==='home'){location.hash='#interview-prep?tab=mock';return;}screen=historyResult&&screen==='result'?'records':'home';notice='';render();return;}
  if(['catalog','settings','records','home'].includes(action)){screen=action;notice='';await reload();render();if(action==='records')void sync();}
  if(action==='all'||action==='stars'){stars=action==='stars';render();}
  if(screen==='catalog'&&action==='answer-filter'&&['all','answered','unanswered'].includes(b.dataset.value)){answerFilter=b.dataset.value;render();}
  if(action==='favorite'){const id=b.dataset.id;if(!favorites.delete(id))favorites.add(id);localStorage.setItem(scope+':favorites',JSON.stringify([...favorites]));render();}
  if(action==='quick'||action==='configured')await start(sample(action==='quick'?3:count));
  if(action==='one')await start([b.dataset.id]);
  if(action==='answer')await answer();
  if(action==='replay'&&screen==='live'&&!talking&&countdown===null){const current=recorder;if(current?.state!=='recording'||typeof current.pause!=='function')return;current.pause();const pausedAt=performance.now();stopQuestion();const ticket=questionTicket;talking=true;render();await playQuestion(selected[index]);if(destroyed||screen!=='live'||ticket!==questionTicket||current.state!=='paused')return;current.resume();answerStarted+=performance.now()-pausedAt;inputActivity?.resume(Date.now());talking=false;render();}
  if(action==='retry'){busy=true;notice='';render();try{if(!store){store=await openStore();await reload();}await load();await loadAudio();}catch{notice='문항 목록을 불러오지 못했습니다. 로그인 상태와 연결을 확인해주세요.';}busy=false;render();}
  if(action==='next'&&screen==='review'){if(index+1===selected.length)await end(true);else{index++;screen='live';await ask();}}
  if(action==='end'&&confirm('면접을 종료하고 답변을 저장할까요?'))await end(false);
  if(action==='repeat')await start(run.turns.map(t=>t.questionId));
  if(action==='record'){run=records.find(r=>r.runId===b.dataset.id);historyResult=true;screen='result';render();}
  if(action==='delete'){const row=records.find(r=>r.runId===b.dataset.id);if(row.synced!==JSON.stringify(meta(row))){notice='전송 완료 후 기기 기록을 삭제할 수 있습니다.';render();return;}if(confirm('기기에 저장된 이 연습 기록을 삭제할까요?')){await store.run('delete',row.runId);await reload();render();}}
 }
 function change(e){if(!e.target.matches('[data-pilot-field],[data-practice-field],[data-pilot-region],[data-practice-region],[data-pilot-count],[data-practice-count]'))return;if(e.target.matches('[data-pilot-field],[data-practice-field]'))field=e.target.value;if(e.target.matches('[data-pilot-region],[data-practice-region]'))region=e.target.value;if(e.target.matches('[data-pilot-count],[data-practice-count]')){count=Number(e.target.value);localStorage.setItem(scope+':count',String(count));}render();}
 function visibility(){if(document.hidden&&['live','review'].includes(screen)&&!busy)void end(false);else if(!document.hidden)void sync();}
 function unload(e){if(['live','review'].includes(screen)||busy){e.preventDefault();e.returnValue='';}}
 host.addEventListener('click',click);host.addEventListener('change',change);document.addEventListener('visibilitychange',visibility);window.addEventListener('beforeunload',unload);
 if(renderView)busy=true;
 try{store=await openStore();await reload();if(!historyOnly)await load();await loadAudio();busy=false;render();void sync();}catch{busy=false;if(renderView){notice='이용 권한이나 기기 저장 공간을 확인한 뒤 다시 열어주세요.';render();}else host.innerHTML='<p role="status">이용 권한이나 기기 저장 공간을 확인한 뒤 다시 열어주세요.</p>';}
 return {canLeave:()=>!['live','review'].includes(screen)&&!busy&&recordingCaptions.allowLeave(),destroy(){destroyed=true;recordingCaptions.destroy();practiceExamples.destroy();startGeneration++;stopQuestion();if(['recording','paused'].includes(recorder?.state))recorder.stop();stopHardware();releasePlayers();host.removeEventListener('click',click);host.removeEventListener('change',change);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('beforeunload',unload);if(!syncing)store?.close();}};
}
