'use strict';
const {analyzeTask}=require('./interview-mock-analysis.cjs');
function wav16(pcm){
 const count=Math.floor(pcm.length/2/1.5),data=Buffer.alloc(count*2);
 for(let i=0;i<count;i++){const at=i*1.5,lo=Math.floor(at),hi=Math.min(lo+1,pcm.length/2-1),fraction=at-lo;
  data.writeInt16LE(Math.round(pcm.readInt16LE(lo*2)*(1-fraction)+pcm.readInt16LE(hi*2)*fraction),i*2);}
 const h=require('./interview-live-storage').wavHeader(data.length);h.writeUInt32LE(16000,24);h.writeUInt32LE(32000,28);return Buffer.concat([h,data]);
}
function audioSegments(pcm,turns){
 const segments=[];
 for(const turn of turns){const a=turn.audioStartBytes,b=turn.audioEndBytes;
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<0||b<=a||b>pcm.length||a%2||b%2)throw Error('recording_unavailable');
  for(let from=a;from<b;from+=2160000){const end=Math.min(b,from+2160000);if(end-from>=48000)segments.push(wav16(pcm.subarray(from,end)));}
 }
 if(!segments.length)throw Error('recording_unavailable');return segments;
}
async function jobFeedback(run,{loadContext,loadAudio,infer,transcribe,models,onProgress=async()=>{},canStart=()=>true}){
 const context=await loadContext(run),questions=(context.questions||[]).filter(q=>q.category==='job').slice(0,3),groups=new Array(questions.length);
 let audioPromise,cursor=0;
 const review=async(question,index)=>{
  const selected=run.turns.map((turn,index)=>({...turn,turnId:String(index+1)})).filter(t=>t.parentQuestionId===question.id);
  if(!selected.length)return;
  const group={questionId:question.id,question:question.prompt,turnIds:selected.map(t=>t.turnId),assessment:[],status:'review_required',notice:''};
  if(!canStart()){group.notice='일부 직무 분석을 완료하지 못했습니다. 완료된 피드백과 녹음·답변 기록을 확인해주세요.';groups[index]=group;return;}
  if(run.recording_partial||run.recording_state!=='ready'){group.notice='녹음 전체를 확인하지 못해 직무 판정을 보류했습니다.';groups[index]=group;return;}
  if(!question.reference?.answer){group.notice='등록된 예시답변 또는 검토 기준이 없어 직무 판정을 보류했습니다.';groups[index]=group;return;}
  try{
   await onProgress('transcribing');
   audioPromise??=Promise.resolve().then(()=>loadAudio(run));
   const pcm=await audioPromise;
   const segments=audioSegments(pcm,selected);
   const report=await analyzeTask({kind:'practice',testApp:true,question,audioSegments:segments},{infer:async(input,options)=>{await onProgress('grading');return infer(input,{...options,timeoutMs:45000});},transcribe,models,parallelTranscription:true,practiceReference:true,practiceRubricV05:true});
   Object.assign(group,{assessment:report.assessment||[],status:report.status,notice:report.assessmentNotice||'',transcript:report.transcripts?.[0]||'',analysis:report.analysis,
    basis:report.assessmentBasis,audit:{audioHash:report.audit.audioHash,transcriptSource:report.audit.transcriptSource,assessmentVersion:report.assessmentVersion,referenceHash:report.audit.referenceHash,rubricHash:report.audit.rubricHash,models:report.audit.models}});
  }catch(error){group.notice=['interview_budget_limit','interview_budget_unavailable'].includes(error.message)?'이용 한도 또는 연결 상태를 확인해야 합니다. 직무 판정을 보류했습니다.':error.message==='feedback_window_exceeded'||!canStart()?'일부 직무 분석을 완료하지 못했습니다. 완료된 피드백과 녹음·답변 기록을 확인해주세요.':'녹음이나 근거를 확인하지 못해 직무 판정을 보류했습니다.';}
  groups[index]=group;
 };
 // At most two independent question groups run at once. The two ASR passes
 // and all rubric/evidence checks within each group are unchanged.
 await Promise.all(Array.from({length:Math.min(2,questions.length)},async()=>{while(cursor<questions.length){const index=cursor++;await review(questions[index],index);}}));
 return groups.filter(Boolean);
}
module.exports={wav16,audioSegments,jobFeedback};
