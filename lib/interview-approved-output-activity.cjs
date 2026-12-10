'use strict';
// Output-only gate. Leave microphone detection and the original PCM untouched.
// Remove DC bias from energy measurements and compare quiet trailing output
// with the loudest observed speech frame; a continuing PCM stream is not speech.
const FRAME_SAMPLES=480,BASE_RMS=0.0015,RELATIVE_RMS=0.08;
function frames(bytes,startMs){
 const result=[];
 for(let offset=0;offset<bytes.length;offset+=FRAME_SAMPLES*2){
  const end=Math.min(bytes.length,offset+FRAME_SAMPLES*2),count=(end-offset)/2;
  let sum=0,squares=0;
  for(let i=offset;i<end;i+=2){const value=bytes.readInt16LE(i)/32768;sum+=value;squares+=value*value;}
  const rms=Math.sqrt(Math.max(0,squares/count-(sum/count)**2));
  result.push({rms,start:startMs+offset/48,end:startMs+end/48});
 }
 return result;
}
function threshold(peak){return Math.max(BASE_RMS,peak*RELATIVE_RMS);}
function activity(entries,peak){
 const gate=threshold(peak);let first=null,last=null;
 for(const entry of entries)for(const frame of entry.frames)if(frame.rms>gate){first??=frame.start;last=frame.end;}
 return {audible:first!==null,start:first,end:last};
}
module.exports={frames,threshold,activity};
