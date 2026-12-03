'use strict';
const {createHash}=require('node:crypto');
const outputActivity=require('./interview-approved-output-activity.cjs');
const PROTOCOL='approved-pcm-v1',MAX_BYTES=2880000,CHUNK_BYTES=24000,MAX_WAIT_MS=45000,SETTLE_MS=800;
// Application limit, not a word-alignment guarantee from the provider. Permit
// coarse ASR edge drift, but never release substantial untranscribed speech.
const ASR_EDGE_TOLERANCE_MS=1000;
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
  Object.assign(this,{text,expected:normalizeText(text),at,afterMs,audio:[],transcripts:[],bytes:0,peakRms:0,lastChangedAt:at,state:'pending',reason:null,waitingFor:'audio',clip:null});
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
   entry.frames=outputActivity.frames(entry.bytes,entry.start);
   for(const frame of entry.frames)this.peakRms=Math.max(this.peakRms,frame.rms);
   this.audio.push(entry);this.bytes+=entry.bytes.length;this.audio.sort((a,b)=>a.start-b.start);
   if(entry.frames.some(frame=>frame.rms>outputActivity.threshold(this.peakRms)))this.lastChangedAt=now;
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
  this.transcripts.push({start,end,text:event.delta});this.transcripts.sort((a,b)=>a.start-b.start);
  if(normalizeText(event.delta))this.lastChangedAt=now;
  const actual=normalizeText(this.transcripts.map(s=>s.text).join(''));
  if(actual.length>4000)this.reject('transcript_limit');
 }
 diagnostics(){
  const actual=normalizeText(this.transcripts.map(s=>s.text).join(''));
  return {bufferState:this.state,audioChunks:this.audio.length,transcriptChunks:this.transcripts.length,audioBytes:this.bytes,
   textMatches:actual===this.expected,textIsPrefix:this.expected.startsWith(actual),
   audioHasGap:this.audio.some((entry,index)=>index>0&&Math.abs(entry.start-this.audio[index-1].end)>1),waitingFor:this.waitingFor};
 }
 pending(reason){this.waitingFor=reason;return {state:'pending'};}
 poll(now){
  if(this.state!=='pending')return {state:this.state,reason:this.reason,clip:this.clip};
  if(now-this.at>=MAX_WAIT_MS){this.reject('approval_timeout');return this.poll(now);}
  if(!this.audio.length)return this.pending('audio');
  if(!this.transcripts.length)return this.pending('transcript');
  if(now-this.lastChangedAt<SETTLE_MS)return this.pending('speech_or_text_settle');
  const actual=normalizeText(this.transcripts.map(s=>s.text).join(''));
  if(actual!==this.expected){if(!this.expected.startsWith(actual)){this.reject('unauthorized_words');return this.poll(now);}return this.pending('complete_question_text');}
  for(let i=1;i<this.audio.length;i++)if(Math.abs(this.audio[i].start-this.audio[i-1].end)>1)return this.pending('audio_gap');
  const activity=outputActivity.activity(this.audio,this.peakRms);
  if(!activity.audible)return this.pending('speech');
  const startMs=this.audio[0].start,endMs=this.audio.at(-1).end;
  // ASR fragment times are approximate, not word boundaries. They associate
  // the exact complete text with this read, but need not enclose every VAD frame.
  // Still wait for audio through the reported transcript end (lookahead text
  // can precede its PCM), and never approve a disjoint/previous read.
  // Spaces/punctuation carry no new spoken words. Their later timestamps must
  // not move the completed question's PCM boundary indefinitely.
  const spokenFragments=this.transcripts.filter(fragment=>normalizeText(fragment.text));
  if(!spokenFragments.length)return this.pending('complete_question_text');
  const transcriptStart=spokenFragments[0].start,transcriptEnd=spokenFragments.at(-1).end;
  if(transcriptEnd<=startMs||transcriptStart>=endMs)return this.pending('transcript_audio_overlap');
  if(transcriptEnd>endMs)return this.pending('audio_through_transcript_end');
  if(transcriptStart-activity.start>ASR_EDGE_TOLERANCE_MS||activity.end-transcriptEnd>ASR_EDGE_TOLERANCE_MS)return this.pending('transcript_speech_alignment');
  // Keep every received sample. ASR offsets and a noise gate must never cut
  // the first/last syllable or discard quieter speech within the candidate.
  const audio=Buffer.concat(this.audio.map(s=>s.bytes));
  this.clip=Object.freeze({audio,text:this.text,startMs,endMs,capturedStartMs:startMs,capturedEndMs:endMs,durationMs:audio.length/48,sha256:createHash('sha256').update(audio).digest('hex')});
  this.waitingFor=null;
  this.state='approved';return {state:'approved',clip:this.clip};
 }
}
function wireEvents(runId,utteranceId,kind,clip){
 const chunks=[];for(let i=0;i<clip.audio.length;i+=CHUNK_BYTES)chunks.push(clip.audio.subarray(i,i+CHUNK_BYTES));
 if(!chunks.length||chunks.length>120||clip.audio.length>MAX_BYTES)throw Error('audio_limit');
 return [{type:'interview.playback.begin',runId,utteranceId,format:'pcm_s16le',sampleRate:24000,channels:1,byteCount:clip.audio.length,chunkCount:chunks.length,sha256:clip.sha256,text:clip.text,kind},...chunks.map((chunk,sequence)=>({type:'interview.playback.chunk',runId,utteranceId,sequence,audio:chunk.toString('base64')})),{type:'interview.playback.commit',runId,utteranceId}];
}
module.exports={ApprovedPlaybackBuffer,wireEvents,normalizeText,PROTOCOL,MAX_BYTES,CHUNK_BYTES,MAX_WAIT_MS,SETTLE_MS};
