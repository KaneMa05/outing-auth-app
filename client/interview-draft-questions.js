// Only an explicit request spends inference usage. Status checks never generate.
export function createDraftQuestions({request,show,pollMs=2000,queuedPollMs=30000}){
 const states=new Map(),cache=new Map();let dead=false,active=null;
 const waiting='앞서 요청한 질문을 준비 중입니다. 완료 후 새 질문을 요청할 수 있습니다. 내용 작성과 저장은 계속할 수 있습니다.';
 const valid=s=>s.experience.content.replace(/^질문:.*$/gm,'').replace(/\s/g,'').length>=10;
 function render(id,s){
  let qs=[],message='',ready=false;
  if(valid(s)){
   if(cache.has(s.signature)){qs=cache.get(s.signature);message='답변을 적은 뒤 저장해주세요.';}
   else if(active){
    message=active.message||(active.signature===s.signature?(active.state==='queued'?'질문 생성 요청이 대기열에 저장되었습니다. 처리기가 연결되면 순서대로 준비합니다.':'내용에 맞는 질문 2개를 준비하고 있습니다…'):waiting);
    ready=!!active.paused;
   }else{message=s.error||'작성한 내용을 바탕으로 질문 2개를 받을 수 있습니다.';ready=true;}
  }
  Object.assign(s,{questions:qs,message,ready});if(!dead)show(id,qs,message,ready);
 }
 const renderAll=()=>{for(const [id,s] of states)render(id,s);};
 function update(id,experience){
  const signature=JSON.stringify(experience);let s=states.get(id);
  if(s?.signature!==signature){s={signature,experience};states.set(id,s);}
  render(id,s);
 }
 function failed(job,e){
  if(dead||active!==job)return;
  const message={daily_limit:'최근 24시간 질문 생성 한도(40회)에 도달했습니다.',questions_unavailable:'질문 생성기가 연결되지 않았습니다. 잠시 후 다시 시도해주세요.',admission_busy:'앞서 요청한 질문을 준비 중입니다. 잠시 후 다시 시도해주세요.',queue_full:'질문 요청이 많습니다. 잠시 후 다시 시도해주세요.'}[e.code||e.message]||'질문을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.';
  if(job.id){job.paused=true;job.message='질문 진행 상태를 확인하지 못했습니다. 버튼을 누르면 기존 요청의 상태만 다시 확인합니다. 내용 작성과 저장은 계속할 수 있습니다.';}
  else{
   active=null;for(const s of states.values())if(s.signature===job.signature)s.error=message+' 내용 작성과 저장은 계속할 수 있습니다.';
  }
  renderAll();
 }
 async function accept(job,result){
  if(dead||active!==job)return;
  if(result.busy){
   if(!result.activeJob?.id)throw Error('admission_busy');
   // An existing job may belong to different text. Observe it without using its
   // questions as the result of the newly requested experience.
   job.signature=null;result=result.activeJob;
  }
  if(result.state==='queued'||result.state==='running'){
   job.id=result.id;job.state=result.state;job.message='';job.paused=false;
   if(result.state==='running'&&++job.tries>100){failed(job,Error('questions_unavailable'));return;}
   renderAll();
   job.timer=setTimeout(()=>poll(job),result.state==='queued'?queuedPollMs:pollMs);return;
  }
  if(result.state==='failed'){
   job.id=null;throw Error('questions_unavailable');
  }
  if(!Array.isArray(result.questions)||result.questions.length!==2||result.questions.some(q=>typeof q!=='string'))throw Error('invalid_output');
  if(job.signature)cache.set(job.signature,result.questions);
  active=null;renderAll();
 }
 async function poll(job){
  if(dead||active!==job)return;
  try{await accept(job,await request('draft_status',{id:job.id}));}catch(e){failed(job,e);}
 }
 async function generate(id){
  const s=states.get(id);if(dead||!s?.ready)return;
  if(active){if(active.paused){active.tries=0;active.paused=false;active.message='질문 진행 상태를 확인하고 있습니다…';renderAll();await poll(active);}return;}
  const job={signature:s.signature,id:null,state:'requesting',tries:0};active=job;s.error='';renderAll();
  try{if(!request)throw Error('questions_unavailable');await accept(job,await request('draft_questions',{experience:s.experience}));}catch(e){failed(job,e);}
 }
 return {update,generate,destroy(){dead=true;if(active)clearTimeout(active.timer);active=null;states.clear();cache.clear();}};
}
