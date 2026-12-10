'use strict';

// Transcript intervals share a session timeline. Audio packet arrival and
// delegation are not proof that a new question received a new answer.
class AnswerWindow {
 constructor(floorMs=-1){this.floorMs=floorMs;this.questionEndMs=null;this.segments=[];this.voiceStartAt=null;}
 question(endMs){if(Number.isFinite(endMs)&&endMs>=0)this.questionEndMs=Math.max(this.questionEndMs??-1,endMs);}
 voice(startAt,endAt,audioEndAt){
  if(Number.isFinite(audioEndAt)&&endAt>=audioEndAt){
   const began=Math.max(startAt,audioEndAt);
   this.voiceStartAt=this.voiceStartAt===null||this.voiceStartAt<audioEndAt?began:Math.min(this.voiceStartAt,began);
  }
 }
 add(event,at){
  if(Number.isFinite(event.end_ms)&&event.end_ms<=this.floorMs)return;
  if(this.segments.reduce((n,s)=>n+s.text.length,0)+event.delta.length>12000)throw Error('answer_limit');
  this.segments.push({text:event.delta,startMs:event.start_ms,endMs:event.end_ms,at});
 }
 continuesQuestion(event){
  if(!Number.isFinite(event.start_ms)||this.questionEndMs===null)return false;
  if(event.start_ms<=this.questionEndMs)return true;
  const first=Math.min(...this.segments.map(s=>Number.isFinite(s.startMs)?s.startMs:Infinity));
  return Number.isFinite(first)&&event.start_ms<=first;
 }
 discardEcho(questions,normalize){
  const text=normalize(this.segments.map(s=>s.text).join(''));
  const questionTail=/(습니까|까요|나요|세요|시오)$/u.test(text);
  if(text&&questions.some(q=>q&&(text===q||(text.length>=8||questionTail)&&q.endsWith(text))))this.segments=[];
 }
 read(focus){
  if(focus.waiting||focus.muted||focus.lastAudioAt===null)return {text:'',at:0,endMs:this.floorMs};
  const boundary=Math.max(this.floorMs,this.questionEndMs??-1,focus.lastOutputEndMs??-1);
  // An approved local player can finish before its WS completion reaches the
  // server. Its armed input window is quarantined until that completion is
  // authorized, then read with original microphone/transcript receipt times.
  const inputBoundary=focus.inputCaptureStartAt??focus.audioEndAt;
  const accepted=this.segments.filter(s=>{
   if(this.voiceStartAt===null||this.voiceStartAt<inputBoundary)return false;
   const timed=Number.isFinite(s.startMs)&&Number.isFinite(s.endMs)&&s.startMs>=0&&s.endMs>s.startMs;
   if(timed&&s.at+200<this.voiceStartAt)return false;
   const questionTimed=this.questionEndMs!==null||Number.isFinite(focus.lastOutputEndMs);
   if(timed&&questionTimed){
    if(s.startMs>=boundary&&s.endMs>boundary)return true;
    // Transcript timing is approximate. A small straddle is accepted only
    // with independent microphone energy after the audible question ended.
    return s.endMs>boundary&&s.startMs>this.floorMs&&boundary-s.startMs<=200&&
     this.voiceStartAt!==null&&this.voiceStartAt>=inputBoundary&&s.at>=this.voiceStartAt;
   }
   // Untimed fragments need separately observed microphone energy after the
   // current audible question. Include speech during the 600ms quiet guard.
   return this.voiceStartAt!==null&&this.voiceStartAt>=inputBoundary&&s.at>=this.voiceStartAt;
  });
  return {text:accepted.map(s=>s.text).join(''),at:Math.max(0,...accepted.map(s=>s.at)),
   endMs:Math.max(this.floorMs,...accepted.map(s=>Number.isFinite(s.endMs)?s.endMs:this.floorMs))};
 }
}
module.exports={AnswerWindow};
