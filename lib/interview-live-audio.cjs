'use strict';
// Reflected Live audio is mono PCM16LE, 24 kHz. Transport chunks can contain
// silence: packet arrival is not evidence that the interviewer is speaking.
function voiceWindow(base64){
 const pcm=Buffer.from(base64,'base64');let firstVoiceSample=null,lastVoiceSample=0;
 for(let offset=0;offset+1<pcm.length;offset+=960){
  const end=Math.min(pcm.length-(pcm.length%2),offset+960);let energy=0;
  for(let i=offset;i<end;i+=2){const value=pcm.readInt16LE(i)/32768;energy+=value*value;}
  if(Math.sqrt(energy/((end-offset)/2))>0.0015){firstVoiceSample??=offset/2;lastVoiceSample=end/2;}
 }
 return {audible:lastVoiceSample>0,firstVoiceMs:firstVoiceSample===null?null:firstVoiceSample/24,lastVoiceMs:lastVoiceSample/24};
}
module.exports={voiceWindow};
