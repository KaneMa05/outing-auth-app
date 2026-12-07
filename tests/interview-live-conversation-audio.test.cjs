const test=require('node:test'),assert=require('node:assert/strict');
const load=()=>import('../client/interview-live-conversation-audio.mjs');
function pcm(samples){const bytes=new Uint8Array(samples.length*2),view=new DataView(bytes.buffer);samples.forEach((s,i)=>view.setInt16(i*2,s,true));return bytes;}
async function samples(clip){const view=new DataView(await clip.blob.arrayBuffer());return Array.from({length:(view.byteLength-44)/2},(_,i)=>view.getInt16(44+i*2,true));}
test('question is audible during the student track silence, followed by the complete answer',async()=>{
 const {combineConversationPcm}=await load();const student=pcm([0,0,300,400]),question=pcm([100,200,0,0]);
 const clip=combineConversationPcm(student,question);
 assert.deepEqual(await samples(clip),[100,200,300,400]);assert.equal(clip.hasQuestion,true);assert.equal(clip.hasStudent,true);
 assert.deepEqual(Array.from(student),Array.from(pcm([0,0,300,400])));assert.deepEqual(Array.from(question),Array.from(pcm([100,200,0,0])));
});
test('a shorter question track never truncates the student answer and overlapping samples cannot overflow',async()=>{
 const {combineConversationPcm}=await load();
 assert.deepEqual(await samples(combineConversationPcm(pcm([10,20,30,40]),pcm([100]))),[110,20,30,40]);
 assert.deepEqual(await samples(combineConversationPcm(pcm([30000,-30000]),pcm([30000,-30000]))),[32767,-32768]);
});
test('absent or silent interviewer recordings are identified without inventing question audio',async()=>{
 const {combineConversationPcm}=await load();assert.equal(combineConversationPcm(pcm([10]),null).hasQuestion,false);
 assert.equal(combineConversationPcm(pcm([10]),pcm([0])).hasQuestion,false);
 assert.throws(()=>combineConversationPcm(null,null),/recording_range_unavailable/);
});
test('both channels request only the same saved PCM interval, excluding the WAV header',async()=>{
 const {loadConversationAudio}=await load(),requests=[];
 const result=await loadConversationAudio({input:'input',output:'output',range:{start:3,end:5},fetchImpl:async(url,options)=>{
  requests.push({url,options});return new Response(url==='input'?pcm([0,200]):pcm([100,0]),{status:206});
 }});
 assert.deepEqual(await samples(result),[100,200]);assert.equal(requests.length,2);
 for(const {options} of requests){assert.equal(options.headers.Range,'bytes=144044-240043');assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');}
});
test('missing question file can retain the answer while expired links and non-range servers fail clearly',async()=>{
 const {loadConversationAudio}=await load();
 const result=await loadConversationAudio({input:'input',output:'missing',range:{start:0,end:1},fetchImpl:async url=>new Response(url==='input'?pcm([12]):null,{status:url==='input'?206:404})});
 assert.equal(result.hasQuestion,false);assert.deepEqual(await samples(result),[12]);
 for(const status of [200,403])await assert.rejects(loadConversationAudio({input:'input',range:{start:0,end:1},fetchImpl:async()=>new Response(null,{status})}),status===403?/recording_link_expired/:/recording_range_unavailable/);
});
test('stalled downloads time out and closing a record cancels both channel requests',async()=>{
 const {loadConversationAudio}=await load();
 const stalled=(_url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(Error('aborted'),{name:'AbortError'})),{once:true}));
 await assert.rejects(loadConversationAudio({input:'input',output:'output',range:{start:0,end:1},timeoutMs:20,fetchImpl:stalled}),/recording_timeout/);
 const cancel=new AbortController(),pending=loadConversationAudio({input:'input',output:'output',range:{start:0,end:1},signal:cancel.signal,fetchImpl:stalled});cancel.abort();
 await assert.rejects(pending,error=>error.name==='AbortError');
});
