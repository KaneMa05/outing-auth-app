'use strict';
// Microphone-only gate. Do not change the quieter interviewer output gate or
// the original recording. Estimate noise while the model cannot hear input.
class MicrophoneGate {
 constructor(){this.noise=[];this.speechMs=0;}
 resetSpeech(){this.speechMs=0;}
 frames(base64){
  const pcm=Buffer.from(base64,'base64'),frames=[];
  for(let offset=0;offset+1<pcm.length;offset+=960){
   const end=Math.min(pcm.length-pcm.length%2,offset+960),count=(end-offset)/2;let sum=0,sq=0;
   for(let i=offset;i<end;i+=2){const v=pcm.readInt16LE(i)/32768;sum+=v;sq+=v*v;}
   frames.push({rms:Math.sqrt(Math.max(0,sq/count-(sum/count)**2)),start:offset/48,end:end/48});
  }return frames;
 }
 observe(base64){for(const f of this.frames(base64)){this.noise.push(f.rms);if(this.noise.length>250)this.noise.shift();}}
 activity(base64){
  const sorted=[...this.noise].sort((a,b)=>a-b),floor=sorted.length?sorted[Math.floor((sorted.length-1)*.2)]:0;
  const threshold=Math.max(.006,Math.min(.02,floor*3));
  const audible=[];
  for(const f of this.frames(base64)){
   this.speechMs=f.rms>threshold?this.speechMs+f.end-f.start:0;
   if(this.speechMs>=60)audible.push(f);
  }
  return {audible:audible.length>0,firstVoiceMs:audible[0]?.start??null,lastVoiceMs:audible.at(-1)?.end??null};
 }
}
module.exports={MicrophoneGate};
