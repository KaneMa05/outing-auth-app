'use strict';
const {fail}=require('./interview-ai-validation');

// Read existing examples only after the authenticated owner has finished and
// uploaded the corresponding answer. No analysis or generation is started here.
async function practiceReferences(read,{actor,runId,mode,questions=[],data}){
 const run=data?.run,turns=data?.turns;
 if(actor?.type!=='student'||!actor.id)fail('forbidden');
 if(!run||String(run.id).toLowerCase()!==runId.toLowerCase()||run.student_id!==actor.id)fail('not_found');
 if(run.mode!==mode||!['job','personality'].includes(mode))fail('forbidden');
 if(run.completed!==true||run.finished!==true)return {state:'incomplete',references:[]};
 if(!Array.isArray(turns))fail('invalid_output');
 const originals=new Map();
 for(const q of questions){
  const turn=turns.find(t=>t.number===q.number);
  if(!turn||turn.question_id!==q.questionId)fail('forbidden');
  originals.set(q.number,q.questionPrompt);
 }
 const eligible=turns.filter(t=>t.uploaded===true&&t.audio_bytes>44);
 let track;
 if(eligible.length){
  const info=await read('POST','rpc/ip_service',{p_action:'bootstrap',p_actor:actor,p_body:{}});
  track=info?.member?.track;
  if(!require('./interview-practice-tracks.cjs').validTrack(track))fail('not_enrolled');
 }
 const references=[];
 for(let offset=0;offset<turns.length;offset+=3){
  references.push(...await Promise.all(turns.slice(offset,offset+3).map(async turn=>{
   const row={number:turn.number,questionId:turn.question_id,referenceAnswer:null};
   if(turn.audio_bytes<=44)return {...row,status:'unavailable'};
   if(turn.uploaded!==true)return {...row,status:'pending'};
   try{
    const value=await read('POST','rpc/ip_practice_reference_answer',{
     p_id:turn.question_id,p_prompt:originals.get(turn.number)||turn.question,p_mode:mode,p_track:track
    });
    const answer=typeof value?.answer==='string'?value.answer.trim():'';
    if(answer.length>20000)throw Error('invalid_example');
    return {...row,status:answer?'ready':'missing',referenceAnswer:answer||null};
   }catch{return {...row,status:'unavailable'};}
  })));
 }
 return {state:references.some(r=>r.status==='pending'||r.status==='unavailable')?'pending':'ready',references};
}
module.exports={practiceReferences};
