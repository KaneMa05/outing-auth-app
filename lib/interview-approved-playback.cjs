'use strict';
const {createHash}=require('node:crypto');
const {voiceWindow}=require('./interview-live-audio.cjs');
const PROTOCOL='approved-pcm-v1',MAX_BYTES=2880000,CHUNK_BYTES=24000,MAX_WAIT_MS=45000,SETTLE_MS=800;
// Punctuation/spacing are transcription presentation only. Do not remove words,
// acknowledgments, alternative endings, coaching, or unsolicited questions.
function normalizeText(text){return String(text).normalize('NFKC').toLowerCase().replace(/v[\s-]*pass/gu,'브이패스').replace(/\bais\b/gu,'에이아이에스').replace(/[^\p{L}\p{N}]/gu,'');}
function pcm(event){
 if(typeof event.delta!=='string'||!event.delta.length||event.delta.length>MAX_BYTES*4/3+4||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(event.delta))throw Error('invalid_audio');
 const bytes=Buffer.from(event.delta,'base64'),start=event.start_ms,end=event.end_ms;
 if(!bytes.length||bytes.length%2||bytes.length>MAX_BYTES||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||Math.abs((end-start)-bytes.length/48)>2)throw Error('invalid_audio_timing');
 return {bytes,start,end};
}
class ApprovedPlaybackBuffer {
 constructor({text,at,afterMs=-1}){
  if(typeof text!=='string'||!text.trim()||text.length>2000||!Number.isFinite(at))throw Error('invalid_approved_text');
  Object.assign(this,{text,expected:normalizeText(text),at,afterMs,audio:[],transcripts:[],bytes:0,lastChangedAt:at,state:'pending',reason:null,clip:null});
 }
 reject(reason){if(this.state==='pending'){this.state='rejected';this.reason=reason;}return this.state;}
 addAudio(event,now){
  if(this.state!=='pending')return;
  try{
   const entry=pcm(event);if(entry.end<=this.afterMs)return;
   if(entry.start<this.afterMs)return this.reject('crossed_read_boundary');
   for(const prior of this.audio){
    if(entry.start===prior.start&&entry.end===prior.end){if(!entry.bytes.equals(prior.bytes))this.reject('audio_replay_mismatch');return;}
    if(entry.start<prior.end&&entry.end>prior.start)return this.reject('audio_overlap');
   }
   if(this.bytes+entry.bytes.length>MAX_BYTES)return this.reject('audio_limit');
   this.audio.push(entry);this.bytes+=entry.bytes.length;this.audio.sort((a,b)=>a.start-b.start);if(voiceWindow(entry.bytes.toString('base64')).audible)this.lastChangedAt=now;
  }catch(error){this.reject(error.message);}
 }
 addTranscript(event,now){
  if(this.state!=='pending')return;
  if(typeof event.delta!=='string'||!event.delta.length)return;
  const start=event.start_ms,end=event.end_ms;
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start)return this.reject('untimed_transcript');
  if(end<=this.afterMs)return;
  if(start<this.afterMs)return this.reject('crossed_read_boundary');
  if(event.delta.length>4000)return this.reject('transcript_limit');
  for(const prior of this.transcripts){
   if(start===prior.start&&end===prior.end){if(event.delta!==prior.text)this.reject('transcript_replay_mismatch');return;}
   if(start<prior.end&&end>prior.start)return this.reject('transcript_overlap');
  }
  this.transcripts.push({start,end,text:event.delta});this.transcripts.sort((a,b)=>a.start-b.start);this.lastChangedAt=now;
  const actual=normalizeText(this.transcripts.map(s=>s.text).join(''));
  if(actual.length>4000)this.reject('transcript_limit');
 }
 diagnostics(){
  const actual=normalizeText(this.transcripts.map(s=>s.text).join(''));
  return {bufferState:this.state,audioChunks:this.audio.length,transcriptChunks:this.transcripts.length,audioBytes:this.bytes,
   textMatches:actual===this.expected,textIsPrefix:this.expected.startsWith(actual),
   audioHasGap:this.audio.some((entry,index)=>index>0&&Math.abs(entry.start-this.audio[index-1].end)>1)};
 }
 poll(now){
  if(this.state!=='pending')return {state:this.state,reason:this.reason,clip:this.clip};
  if(now-this.at>=MAX_WAIT_MS){this.reject('approval_timeout');return this.poll(now);}
  if(!this.audio.length||!this.transcripts.length||now-this.lastChangedAt<SETTLE_MS)return {state:'pending'};
  const actual=normalizeText(this.transcripts.map(s=>s.text).join(''));
  if(actual!==this.expected){if(!this.expected.startsWith(actual)){this.reject('unauthorized_words');return this.poll(now);}return {state:'pending'};}
  for(let i=1;i<this.audio.length;i++)if(Math.abs(this.audio[i].start-this.audio[i-1].end)>1)return {state:'pending'};
  const bytes=Buffer.concat(this.audio.map(s=>s.bytes)),activity=voiceWindow(bytes.toString('base64'));
  if(!activity.audible)return {state:'pending'};
  const startMs=this.audio[0].start,endMs=this.audio.at(-1).end;
  // ASR intervals are approximate evidence, never a sample-level crop point.
  // Require coverage of the entire VAD speech candidate; keep all original PCM.
  if(this.transcripts[0].start>startMs+activity.firstVoiceMs+250||this.transcripts.at(-1).end<startMs+activity.lastVoiceMs-250)return {state:'pending'};
  if(this.transcripts[0].start<startMs-250||this.transcripts.at(-1).end>endMs+250)return {state:'pending'};
  // Remove generation-only silence, retaining the complete VAD speech candidate
  // plus a fixed 40ms lead/120ms tail. ASR word timings never choose samples.
  const from=Math.floor(Math.max(0,activity.firstVoiceMs-40)*24)*2,to=Math.min(bytes.length,Math.ceil((activity.lastVoiceMs+120)*24)*2);
  const audio=Buffer.from(bytes.subarray(from,to));
  this.clip=Object.freeze({audio,text:this.text,startMs:startMs+from/48,endMs:startMs+to/48,capturedStartMs:startMs,capturedEndMs:endMs,durationMs:audio.length/48,sha256:createHash('sha256').update(audio).digest('hex')});
  this.state='approved';return {state:'approved',clip:this.clip};
 }
}
function wireEvents(runId,utteranceId,kind,clip){
 const chunks=[];for(let i=0;i<clip.audio.length;i+=CHUNK_BYTES)chunks.push(clip.audio.subarray(i,i+CHUNK_BYTES));
 if(!chunks.length||chunks.length>120||clip.audio.length>MAX_BYTES)throw Error('audio_limit');
 return [{type:'interview.playback.begin',runId,utteranceId,format:'pcm_s16le',sampleRate:24000,channels:1,byteCount:clip.audio.length,chunkCount:chunks.length,sha256:clip.sha256,text:clip.text,kind},...chunks.map((chunk,sequence)=>({type:'interview.playback.chunk',runId,utteranceId,sequence,audio:chunk.toString('base64')})),{type:'interview.playback.commit',runId,utteranceId}];
}
module.exports={ApprovedPlaybackBuffer,wireEvents,normalizeText,PROTOCOL,MAX_BYTES,CHUNK_BYTES,MAX_WAIT_MS,SETTLE_MS};
