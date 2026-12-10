const SAMPLE_RATE=24000,BYTES_PER_SECOND=SAMPLE_RATE*2,MAX_BYTES=60000000;

export function combineConversationPcm(student,interviewer){
 const length=Math.max(student?.byteLength||0,interviewer?.byteLength||0);
 if(!length||length>MAX_BYTES||length%2||student?.byteLength%2||interviewer?.byteLength%2)throw Error('recording_range_unavailable');
 const buffer=new ArrayBuffer(44+length),view=new DataView(buffer);
 const text=(at,value)=>{for(let i=0;i<value.length;i++)view.setUint8(at+i,value.charCodeAt(i));};
 text(0,'RIFF');view.setUint32(4,36+length,true);text(8,'WAVEfmt ');view.setUint32(16,16,true);
 view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,SAMPLE_RATE,true);view.setUint32(28,BYTES_PER_SECOND,true);view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,length,true);
 const a=student?.byteLength?new DataView(student.buffer,student.byteOffset,student.byteLength):null;
 const b=interviewer?.byteLength?new DataView(interviewer.buffer,interviewer.byteOffset,interviewer.byteLength):null;
 let questionAudible=false;
 for(let i=0;i<length;i+=2){
  const answer=a&&i<a.byteLength?a.getInt16(i,true):0,question=b&&i<b.byteLength?b.getInt16(i,true):0;
  if(question!==0)questionAudible=true;
  view.setInt16(44+i,Math.max(-32768,Math.min(32767,answer+question)),true);
 }
 return {blob:new Blob([buffer],{type:'audio/wav'}),duration:length/BYTES_PER_SECOND,hasStudent:!!a,hasQuestion:questionAudible};
}

export async function loadConversationAudio({input,output,range,signal,fetchImpl=globalThis.fetch,timeoutMs=20000}){
 const start=Math.round(range.start*SAMPLE_RATE)*2,end=Math.round(range.end*SAMPLE_RATE)*2;
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>MAX_BYTES)throw Error('recording_range_unavailable');
 const canceled=()=>Object.assign(Error('Playback canceled'),{name:'AbortError'});
 if(signal?.aborted)throw canceled();
 const request=new AbortController();let timedOut=false;
 const cancel=()=>request.abort();signal?.addEventListener('abort',cancel,{once:true});
 const timer=setTimeout(()=>{timedOut=true;request.abort();},timeoutMs);
 async function read(url){
  if(!url)return null;
  const response=await fetchImpl(url,{headers:{Range:`bytes=${44+start}-${44+end-1}`},signal:request.signal,credentials:'omit',redirect:'error'});
  if(response.status===404||response.status===416)return null;
  if(response.status!==206)throw Error(response.status===401||response.status===403?'recording_link_expired':'recording_range_unavailable');
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes.byteLength>end-start||bytes.byteLength%2)throw Error('invalid_recording');
  return bytes;
 }
 try{
  const [student,interviewer]=await Promise.all([read(input),read(output)]);
  if(signal?.aborted)throw canceled();
  return combineConversationPcm(student,interviewer);
 }catch(error){request.abort();if(signal?.aborted)throw canceled();if(timedOut)throw Error('recording_timeout');throw error;}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
}
