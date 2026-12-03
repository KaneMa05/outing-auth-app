'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {ApprovedPlaybackBuffer,wireEvents,normalizeText,MAX_BYTES}=require('../lib/interview-approved-playback.cjs');
const {speech}=require('./helpers/interview-pcm.cjs');
const text='지원 동기를 말씀해 주시겠습니까?';
const audio=(delta=speech(1000),start_ms=100,end_ms=1100)=>({delta,start_ms,end_ms});
const transcript=(delta=text,start_ms=100,end_ms=1100)=>({delta,start_ms,end_ms});
function buffer(){return new ApprovedPlaybackBuffer({text,at:0});}
function complete(b){b.addAudio(audio(),10);b.addTranscript(transcript(),20);return b.poll(820);}
test('whole exact authorized text and stable full PCM are required before any wire event',()=>{
 const b=buffer();b.addAudio(audio(),10);assert.equal(b.poll(900).state,'pending');b.addTranscript(transcript('지원 동기를'),901);assert.equal(b.poll(1800).state,'pending');
 b.addTranscript(transcript(' 말씀해 주시겠습니까?',1100,1300),1801);b.addAudio(audio(Buffer.alloc(9600).toString('base64'),1100,1300),1801);assert.equal(b.poll(2500).state,'pending');
 // Approximate ASR intervals may differ slightly, without choosing PCM samples.
 assert.equal(b.poll(2601).state,'approved');
 const clip=b.clip,events=wireEvents('run','utterance','question',clip);
 assert.equal(events[0].byteCount,57600);assert.equal(events[0].chunkCount,3);assert.equal(events.at(-1).type,'interview.playback.commit');
 assert.deepEqual(Buffer.concat(events.filter(e=>e.audio).map(e=>Buffer.from(e.audio,'base64'))),Buffer.concat([Buffer.from(speech(1000),'base64'),Buffer.alloc(9600)]));
});
test('extra coaching or autonomous questions are never salvaged by substring matching',()=>{
 for(const extra of [' 네, 좋은 답변입니다.',' 정답은 다음과 같습니다.',' 그러면 강점을 말씀해 주시겠습니까?']){
  const b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(text+extra),0);assert.equal(b.poll(800).state,'rejected');assert.equal(b.clip,null);
 }
});
test('untimed transcript and invalid PCM timing fail closed',()=>{
 let b=buffer();b.addTranscript({delta:text},0);assert.equal(b.poll(800).state,'rejected');
 for(const event of [audio(speech(1000),100,900),{delta:'not base64',start_ms:100,end_ms:1100},audio(speech(1000),-1,999)]){b=buffer();b.addAudio(event,0);assert.equal(b.poll(800).state,'rejected');}
});
test('exact replays are deduplicated and overlapping/revised evidence is rejected',()=>{
 let b=buffer();b.addAudio(audio(),0);b.addAudio(audio(),1);b.addTranscript(transcript(),1);b.addTranscript(transcript(),2);assert.equal(b.poll(802).state,'approved');assert.equal(b.clip.audio.length,48000);
 b=buffer();b.addAudio(audio(),0);b.addAudio(audio(speech(1000,5000)),1);assert.equal(b.poll(900).reason,'audio_replay_mismatch');
 b=buffer();b.addAudio(audio(),0);b.addAudio(audio(speech(1000),1000,2000),1);assert.equal(b.poll(900).reason,'audio_overlap');
 b=buffer();b.addTranscript(transcript(),0);b.addTranscript(transcript('다른 질문'),1);assert.equal(b.poll(900).reason,'transcript_replay_mismatch');
});
test('gapped audio expires while approximate ASR boundaries do not clip or block a complete question',()=>{
 let b=buffer();b.addAudio(audio(speech(300),100,400),0);b.addAudio(audio(speech(300),1000,1300),1);b.addTranscript(transcript(text,100,1300),1);assert.equal(b.poll(900).state,'pending');assert.equal(b.poll(45000).reason,'approval_timeout');
 b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(text,100,400),0);assert.equal(b.poll(800).state,'approved');assert.equal(b.clip.audio.length,48000);
});
test('approval freezes the original full speech buffer without ASR timestamp cropping or later audio',()=>{
 const b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(text,150,1000),0);const first=b.poll(800);assert.equal(first.state,'approved');assert.equal(first.clip.audio.length,48000);
 b.addAudio(audio(speech(1000),1100,2100),900);b.addTranscript(transcript('추가 질문',1100,2100),900);assert.equal(b.poll(1700).clip,first.clip);assert.equal(first.clip.audio.length,48000);
});
test('silence cannot deliver a question and long silent tails do not starve a completed exact speech candidate',()=>{
 let b=buffer();b.addAudio(audio(Buffer.alloc(48000).toString('base64')),0);b.addTranscript(transcript(),0);assert.equal(b.poll(800).state,'pending');
 b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(),0);b.addAudio(audio(Buffer.alloc(4800).toString('base64'),1100,1200),500);assert.equal(b.poll(800).state,'approved');assert.equal(b.clip.audio.length,52800);
});
test('previous-read evidence is ignored, crossing evidence and oversized buffers are rejected',()=>{
 const b=new ApprovedPlaybackBuffer({text,at:0,afterMs:500});b.addAudio(audio(speech(100),0,100),0);b.addTranscript(transcript(text,0,100),0);assert.equal(b.audio.length,0);assert.equal(b.transcripts.length,0);b.addAudio(audio(speech(1000),100,1100),0);assert.equal(b.poll(800).reason,'crossed_read_boundary');
 const large=buffer();large.addAudio(audio(Buffer.alloc(MAX_BYTES+2).toString('base64'),0,(MAX_BYTES+2)/48),0);assert.equal(large.poll(800).state,'rejected');
});
test('normalization permits reviewed pronunciations, punctuation and spacing but not extra acknowledgments',()=>{
 assert.equal(normalizeText('V-PASS, AIS'),normalizeText('브이패스 에이아이에스'));
 const b=new ApprovedPlaybackBuffer({text:'V-PASS를 설명해 주시겠습니까?',at:0});b.addAudio(audio(),0);b.addTranscript(transcript('브이패스를 설명해 주시겠습니까?'),0);assert.equal(b.poll(800).state,'approved');
 assert.notEqual(normalizeText(text),normalizeText('네, '+text));
});

test('complete PCM is preserved including silence and quiet syllables despite approximate ASR times',()=>{
 const lead=Buffer.alloc(48000),voice=Buffer.from(speech(1000),'base64'),tail=Buffer.alloc(48000),original=Buffer.concat([lead,voice,tail]);
 const b=buffer();b.addAudio(audio(original.toString('base64'),0,3000),0);b.addTranscript(transcript(text,1100,1900),0);
 const result=b.poll(800);assert.equal(result.state,'approved');assert.equal(result.clip.durationMs,3000);assert.equal(result.clip.startMs,0);assert.equal(result.clip.endMs,3000);
 assert.deepEqual(result.clip.audio,original);assert.equal(result.clip.capturedEndMs,3000);
});

 test('diagnostics distinguish missing evidence, text mismatch and PCM gaps without exposing speech',()=>{
  const b=buffer();assert.deepEqual(b.diagnostics(),{bufferState:'pending',audioChunks:0,transcriptChunks:0,audioBytes:0,textMatches:false,textIsPrefix:true,audioHasGap:false,waitingFor:'audio'});
  b.addAudio(audio(speech(300),100,400),0);b.addAudio(audio(speech(300),1000,1300),1);b.addTranscript(transcript(),1);
  assert.equal(b.diagnostics().audioHasGap,true);assert.equal(b.diagnostics().textMatches,true);
  assert(!JSON.stringify(b.diagnostics()).includes(text));
 });

function noise(ms,amplitude=100,dc=0){
 const bytes=Buffer.alloc(ms*48);let seed=12345;
 for(let i=0;i<bytes.length;i+=2){seed=(Math.imul(seed,1664525)+1013904223)>>>0;bytes.writeInt16LE(dc+Math.round(((seed/4294967296)*2-1)*amplitude),i);}
 return bytes;
}
test('continuous DC bias and low comfort noise do not keep an exact completed question waiting for 45 seconds',()=>{
 for(const tail of [noise(200,0,60),noise(200,150)]){
  const b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(text,500,1000),0);
  for(let ms=1100;ms<2500;ms+=200){b.addAudio(audio(tail.toString('base64'),ms,ms+200),ms-100);const result=b.poll(ms-100);if(result.state==='approved')break;}
  assert.equal(b.state,'approved');assert(b.clip.durationMs<3000);assert.deepEqual(b.clip.audio.subarray(0,48000),Buffer.from(speech(1000),'base64'));
 }
});
test('lookahead transcript cannot approve before its announced audio range arrives',()=>{
 const b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(text,100,1700),0);
 assert.equal(b.poll(900).state,'pending');assert.equal(b.diagnostics().waitingFor,'audio_through_transcript_end');
 b.addAudio(audio(Buffer.alloc(600*48).toString('base64'),1100,1700),901);assert.equal(b.poll(901).state,'approved');
});
test('disjoint ASR, ongoing audible speech and missing text do not acquire an approval',()=>{
 let b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(text,2000,3000),0);assert.equal(b.poll(1000).state,'pending');assert.equal(b.diagnostics().waitingFor,'transcript_audio_overlap');
 b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(),0);b.addAudio(audio(speech(1000),1100,2100),900);assert.equal(b.poll(1000).state,'pending');assert.equal(b.diagnostics().waitingFor,'speech_or_text_settle');
 b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript('지원 동기를',100,500),0);assert.equal(b.poll(1000).state,'pending');
});
test('late unauthorized words inside the candidate quiet window still reject instead of being cropped away',()=>{
 const b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(),0);assert.equal(b.poll(700).state,'pending');
 b.addTranscript(transcript(' 정답은 이렇습니다.',1100,1500),750);assert.equal(b.poll(1600).reason,'unauthorized_words');assert.equal(b.clip,null);
});
test('punctuation-only transcript cadence does not perpetually reset a completed question',()=>{
 const b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(),0);b.addTranscript(transcript(' ',1100,1200),700);
 b.addAudio(audio(Buffer.alloc(4800).toString('base64'),1100,1200),700);assert.equal(b.poll(800).state,'approved');
});

test('full matching text cannot approve substantial later speech whose transcript has not arrived',()=>{
 const b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(),0);
 b.addAudio(audio(speech(2500),1100,3600),3500);
 assert.equal(b.poll(4400).state,'pending');assert.equal(b.diagnostics().waitingFor,'transcript_speech_alignment');
 b.addTranscript(transcript(' 추가로 강점을 말씀해 주시겠습니까?',1100,3600),4500);assert.equal(b.poll(5400).reason,'unauthorized_words');assert.equal(b.clip,null);
});

test('continuing punctuation with future timestamps cannot extend a completed word range forever',()=>{
 const b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(),0);
 b.addTranscript(transcript(' ... ',1100,6000),700);
 assert.equal(b.poll(800).state,'approved');assert.deepEqual(b.clip.audio,Buffer.from(speech(1000),'base64'));
});
