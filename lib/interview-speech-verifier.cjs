'use strict';
const {randomUUID}=require('node:crypto');
const {transcriptionEvent}=require('./interview-practice-usage.cjs');
const {wavHeader}=require('./interview-live-storage');

// An independent transcription of the immutable playback candidate. No expected
// wording, Live caption, question, rubric or student answer is sent as a prompt.
function createSpeechVerifier({key,model,fetchImpl=fetch,onUsage=async()=>{},timeoutMs=8000}){
 return async(pcm,{runId,signal}={})=>{
  if(!key||!model||!Buffer.isBuffer(pcm)||!pcm.length||pcm.length%2||pcm.length>2880000)throw Error('speech_verification_unavailable');
  const controller=new AbortController(),abort=()=>controller.abort();
  const timer=setTimeout(abort,timeoutMs);signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted)abort();
  const eventKey='transcription:'+randomUUID(),seconds=pcm.length/48000;
  const usageEvent=(usage,completed=false)=>{
   const event=transcriptionEvent(eventKey,model,usage,seconds,completed);
   return {...event,runId,usage:{...event.usage,purpose:'playback_verification'}};
  };
  let reserved=false,dispatched=false;
  try{
   controller.signal.throwIfAborted();
   await onUsage(usageEvent(null));reserved=true;
   controller.signal.throwIfAborted();
   const form=new FormData();form.set('model',model);
   if(model==='gpt-transcribe')form.append('languages[]','ko');else form.set('language','ko');
   form.set('file',new Blob([wavHeader(pcm.length),pcm],{type:'audio/wav'}),'utterance.wav');
   dispatched=true;
   const response=await fetchImpl('https://api.openai.com/v1/audio/transcriptions',{method:'POST',redirect:'error',signal:controller.signal,
    headers:{Authorization:'Bearer '+key},body:form});
   if(!response.ok)throw Error('speech_verification_unavailable');
   const raw=await response.text();if(raw.length>250000)throw Error('speech_verification_unavailable');
   const data=JSON.parse(raw);
   await onUsage(usageEvent(data.usage,true));
   if(typeof data.text!=='string'||data.text.length>12000)throw Error('speech_verification_unavailable');
   return data.text;
  }catch(error){
   // Never repeat a paid request on an uncertain response. A reservation that
   // was canceled before dispatch can be settled to known zero usage.
   if(reserved&&!dispatched)try{await onUsage(usageEvent({type:'duration',seconds:0},true));}catch{}
   throw Error('speech_verification_unavailable');
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
 };
}
module.exports={createSpeechVerifier};
