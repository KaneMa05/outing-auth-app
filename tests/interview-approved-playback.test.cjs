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
 b.addTranscript(transcript(' 말씀해 주시겠습니까?',1100,1300),1801);assert.equal(b.poll(2500).state,'pending');
 // Approximate ASR intervals may differ slightly, without choosing PCM samples.
 assert.equal(b.poll(2601).state,'approved');
 const clip=b.clip,events=wireEvents('run','utterance','question',clip);
 assert.equal(events[0].byteCount,48000);assert.equal(events[0].chunkCount,2);assert.equal(events.at(-1).type,'interview.playback.commit');
 assert.deepEqual(Buffer.concat(events.filter(e=>e.audio).map(e=>Buffer.from(e.audio,'base64'))),Buffer.from(speech(1000),'base64'));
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
test('gapped or transcript-uncovered audio stays pending then expires',()=>{
 let b=buffer();b.addAudio(audio(speech(300),100,400),0);b.addAudio(audio(speech(300),1000,1300),1);b.addTranscript(transcript(text,100,1300),1);assert.equal(b.poll(900).state,'pending');assert.equal(b.poll(45000).reason,'approval_timeout');
 b=buffer();b.addAudio(audio(),0);b.addTranscript(transcript(text,100,400),0);assert.equal(b.poll(800).state,'pending');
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

test('generation silence is removed only by VAD with fixed lead/tail, never ASR words',()=>{
 const lead=Buffer.alloc(48000),voice=Buffer.from(speech(1000),'base64'),tail=Buffer.alloc(48000),original=Buffer.concat([lead,voice,tail]);
 const b=buffer();b.addAudio(audio(original.toString('base64'),0,3000),0);b.addTranscript(transcript(text,1100,1900),0);
 const result=b.poll(800);assert.equal(result.state,'approved');assert.equal(result.clip.durationMs,1160);assert.equal(result.clip.startMs,960);assert.equal(result.clip.endMs,2120);
 assert.deepEqual(result.clip.audio,original.subarray(960*48,2120*48));assert.equal(result.clip.capturedEndMs,3000);
});

 test('diagnostics distinguish missing evidence, text mismatch and PCM gaps without exposing speech',()=>{
  const b=buffer();assert.deepEqual(b.diagnostics(),{bufferState:'pending',audioChunks:0,transcriptChunks:0,audioBytes:0,textMatches:false,textIsPrefix:true,audioHasGap:false});
  b.addAudio(audio(speech(300),100,400),0);b.addAudio(audio(speech(300),1000,1300),1);b.addTranscript(transcript(),1);
  assert.equal(b.diagnostics().audioHasGap,true);assert.equal(b.diagnostics().textMatches,true);
  assert(!JSON.stringify(b.diagnostics()).includes(text));
 });
