'use strict';
const {createHash}=require('node:crypto');
const {inspectWav}=require('./interview-exam-audio');
async function transcribeSegments(segments,transcribe,{signal}={}){
 if(!Array.isArray(segments)||!segments.length||segments.length>30||typeof transcribe!=='function')throw Error('invalid_audio_segments');
 const hash=createHash('sha256'),usable=[];let seconds=0;const reasons=[];
 for(const audio of segments){const quality=inspectWav(audio);hash.update(audio);seconds+=quality.durationSeconds;
  if(quality.reasons.includes('audio_clipped'))reasons.push('audio_clipped');
  if(!quality.reasons.length)usable.push(audio);
 }
 if(seconds>900)throw Error('invalid_audio_segments');
 if(!usable.length)reasons.push('audio_too_quiet');
 const transcripts=[];
 if(!reasons.length){
  // Independent passes; no question, rubric or other transcript is supplied to ASR.
  let failed=false;
  const passes=await Promise.allSettled([0,1].map(async pass=>{const parts=[];try{for(const audio of usable){if(failed)throw Error('transcription_uncertain');parts.push(await transcribe(audio,{pass,signal}));}return parts.join(' ').trim();}catch(error){failed=true;throw error;}}));
  const rejected=passes.find(p=>p.status==='rejected');if(rejected)throw rejected.reason;
  transcripts.push(...passes.map(p=>p.value));
 }
 return {transcripts,quality:{reasons,durationSeconds:seconds},audioHash:hash.digest('hex')};
}
module.exports={transcribeSegments};
