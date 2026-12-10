'use strict';
const {acknowledgeInput,spokenContent,spokenCommands}=require('./helpers/interview-live-transport.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {LiveEngine}=require('../lib/interview-live-engine');
const {heardQuestion}=require('../lib/interview-live-policy');
const {deliveredQuestion,spokenMain}=require('../lib/interview-live-question-delivery.cjs');
const {speech}=require('./helpers/interview-pcm.cjs');
const formal='집행유예의 실효와 취소는 어떤 차이가 있는지 말씀해 주시겠습니까?';
const priorTail='말씀해 주시겠습니까?';
let external=0;const originalFetch=global.fetch;
test.before(()=>{global.fetch=async()=>{external++;throw Error('No external services in delivery regressions');};});
test.after(()=>{global.fetch=originalFetch;assert.equal(external,0);});

async function fixture(t,{marked=true,current={question:formal,kind:'followup',parentQuestionId:'job-1'},sourceQuestion}={}){
 let now=1000000,receive;const epoch=now,saved=[],messages=[],states=[];
 const run={id:randomUUID(),session_format:'focused12',...(marked?{completion_policy:'questions_complete'}:{}),no_answer_seconds:4,
  questions:[sourceQuestion||{id:'job-1',prompt:'선고유예, 집행유예 뭔지 말해봐라',category:'job'},{id:'p-2',prompt:'지원 동기를 말씀해 주시겠습니까?',category:'personality'}]};
 const actor={type:'student',id:'synthetic-delivery',testApp:true,focused12:true};
 const engine=new LiveEngine({now:()=>now,optimizeFollowups:false,invoke:async(action,_a,b)=>{
  if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:new Date(now+900000).toISOString()};
  if(action==='save')saved.push(structuredClone(b));return {run};
 },provider:{create:async()=>({id:'live_synthetic',sdp:'answer'}),attach:async(_id,cb)=>{receive=cb;return {send:e=>{messages.push(e);acknowledgeInput(e,receive);if(e.type==='session.close')receive({type:'session.closed'});},destroy(){}};},
  followup:async()=>({turnComplete:true,ask:false,question:'',evidence:''})},
 recorder:()=>({sizes:{input:0},append(channel,data){if(channel==='input')this.sizes.input+=Buffer.byteLength(data,'base64');},close(){}}),storage:{upload:async()=>{}},cleanup(){}});
 engine.onState=(_id,e)=>states.push(e);await engine.start(actor,{requestKey:randomUUID(),sdp:'v=0'});
 const live=engine.sessions.get(run.id);await engine.command(actor,{action:'begin',runId:run.id});live.current=current;engine.ask(live,'네, 알겠습니다. '+current.question);
 t.after(()=>engine.finish(live,'interrupted'));
 return {engine,live,run,states,saved,messages,clock:ms=>{now=epoch+ms;},event:e=>receive({...e,event_id:randomUUID()}),async pulse(ms){now=epoch+ms;await engine.pulseFocused(live);await live.autoAdvancePromise;}};
}

test('actual prior-tail cannot confirm or start the new question clock',async t=>{
 const f=await fixture(t);f.event({type:'session.output_transcript.delta',delta:priorTail,start_ms:0,end_ms:600});
 f.event({type:'session.output_audio.delta',delta:speech(600),start_ms:0});await f.pulse(1200);
 assert.equal(f.live.focus.deliveryConfirmed,false);assert.equal(f.live.focus.waiting,true);assert.equal(f.live.focus.answerStartedAt,null);
 assert.equal(f.live.turns.length,0);assert(!f.states.some(x=>x.phase==='listening'));
});
test('actual stale tail plus neutral acknowledgment preserves only the complete new heard question',async t=>{
 const f=await fixture(t);
 f.event({type:'session.output_transcript.delta',delta:priorTail+'.네, 알겠습니다. ',start_ms:0,end_ms:600});
 f.event({type:'session.output_audio.delta',delta:speech(600),start_ms:0});await f.pulse(1200);
 f.clock(1500);f.event({type:'session.output_transcript.delta',delta:formal,start_ms:1500,end_ms:3500});f.event({type:'session.output_audio.delta',delta:speech(2000),start_ms:1500});
 await f.pulse(4100);assert.equal(f.live.focus.deliveryConfirmed,true);assert.equal(f.live.focus.answerStartedAt,1003500);
 const snap=f.engine.snapshot(f.live);assert.equal(snap.question,formal);assert.equal(snap.heardQuestion,formal);assert.equal(snap.sourceQuestion,formal);
});
test('an unrelated autonomous question cannot replace stored authorized wording or extend its transcript boundary',async t=>{
 const f=await fixture(t);f.event({type:'session.output_transcript.delta',delta:formal,start_ms:0,end_ms:1500});f.event({type:'session.output_audio.delta',delta:speech(1500),start_ms:0});await f.pulse(2100);
 const end=f.live.answerWindow.questionEndMs;
 f.clock(2300);f.event({type:'session.output_transcript.delta',delta:'본인의 강점과 약점을 말씀해 주시겠습니까?',start_ms:2300,end_ms:5000});
 assert.equal(f.engine.snapshot(f.live).question,formal);assert.equal(f.live.answerWindow.questionEndMs,end);
});
test('a space before the prior generic tail is not new current-question proof or a later answer boundary',async t=>{
 const f=await fixture(t);f.event({type:'session.output_transcript.delta',delta:formal,start_ms:0,end_ms:1500});
 const boundary=f.live.answerWindow.questionEndMs,proofEnd=f.live.focus.questionProofEnd;
 f.event({type:'session.output_transcript.delta',delta:' '+priorTail,start_ms:2000,end_ms:6000});
 assert.equal(f.live.focus.questionProofEnd,proofEnd);assert.equal(f.live.answerWindow.questionEndMs,boundary);
 assert.equal(f.engine.snapshot(f.live).heardQuestion,formal);
});
test('scoped raw main notes accept their reviewed polite reading while a generic old ending remains insufficient',async t=>{
 const sourceQuestion={id:'q-79be5b94be6b24a4c95039f0',prompt:'선고유예, 집행유예 뭔지 말해봐라',category:'job'};
 const current={question:sourceQuestion.prompt,kind:'initial',parentQuestionId:sourceQuestion.id};
 const f=await fixture(t,{current,sourceQuestion});f.event({type:'session.output_transcript.delta',delta:priorTail,start_ms:0,end_ms:200});
 assert.equal(f.live.focus.deliveryConfirmed,false);
 const heard=spokenMain(sourceQuestion);
 f.event({type:'session.output_transcript.delta',delta:heard,start_ms:500,end_ms:2000});
 assert.equal(f.live.focus.deliveryConfirmed,true);assert.equal(f.engine.snapshot(f.live).question,heard);
});
test('legacy unmarked controlled behavior retains its existing spoken snapshot path',async t=>{
 const f=await fixture(t,{marked:false});f.event({type:'session.output_transcript.delta',delta:priorTail,start_ms:0,end_ms:200});assert.equal(f.live.focus.deliveryConfirmed,true);
 assert.equal(f.engine.snapshot(f.live).question,priorTail);
});
test('known acknowledgment cleanup handles leading leftover punctuation without rewriting question content',()=>{
 assert.equal(heardQuestion('.네, 알겠습니다. '+formal),formal);
 assert.equal(heardQuestion('... 예, 감사합니다. '+formal),formal);
 assert.equal(heardQuestion('0.5해리와 1.0해리는 어떤 차이가 있습니까?'),'0.5해리와 1.0해리는 어떤 차이가 있습니까?');
 assert.equal(heardQuestion('상대가 “네, 알겠습니다.”라고 했을 때 무엇을 확인하십니까?'),'상대가 “네, 알겠습니다.”라고 했을 때 무엇을 확인하십니까?');
});
test('catalog wording requires exact id and source content and does not authorize questions',()=>{
 const q={id:'q-79be5b94be6b24a4c95039f0',prompt:'선고유예, 집행유예 뭔지 말해봐라',category:'job'};
 assert.equal(spokenMain(q),'선고유예, 집행유예 뭔지 말씀해 주시겠습니까?');
 assert.equal(spokenMain({...q,prompt:'변경된 질문'}),null);assert.equal(spokenMain({...q,id:'q-unknown'}),null);
});
test('authorized random main asks the exact catalog speech while preserving its published source',async t=>{
 const sourceQuestion={id:'q-79be5b94be6b24a4c95039f0',prompt:'선고유예, 집행유예 뭔지 말해봐라',category:'job'};
 const current={question:sourceQuestion.prompt,kind:'initial',parentQuestionId:sourceQuestion.id};
 const f=await fixture(t,{current,sourceQuestion}),expected=spokenMain(sourceQuestion);
 assert.equal(f.live.current.question,sourceQuestion.prompt);assert.equal(f.live.current.expectedQuestion,expected);
 assert.equal(spokenCommands(f.messages).at(-1).content,'네, 알겠습니다. '+expected);
 f.event({type:'session.output_transcript.delta',delta:priorTail,start_ms:0,end_ms:500});assert.equal(f.live.focus.deliveryConfirmed,false);
 f.event({type:'session.output_transcript.delta',delta:expected,start_ms:1000,end_ms:2500});
 assert.equal(f.engine.snapshot(f.live).sourceQuestion,sourceQuestion.prompt);assert.equal(f.engine.snapshot(f.live).question,expected);
});
test('all shipped main catalog readings, including question-mark source notes, prove only the chosen current main',()=>{
 let count=0;
 for(const category of ['job','personality'])for(const clip of require('../assets/interview-'+category+'-audio/catalog.json').clips){
  const question={id:clip.id,prompt:clip.prompt,category},current={question:clip.prompt,kind:'initial'};
  const proof=deliveredQuestion(current,question,clip.spokenPrompt);
  assert.equal(proof?.text,clip.spokenPrompt,clip.id+' '+clip.prompt);assert.equal(deliveredQuestion(current,question,priorTail),null,clip.id);count++;
 }
 assert.equal(count,5128);
});
test('formal follow-up proof rejects similar-but-different topics and preserves current exact spoken text',()=>{
 assert.equal(deliveredQuestion({question:formal,kind:'followup'},null,'본인의 강점과 약점을 말씀해 주시겠습니까?'),null);
 assert.equal(deliveredQuestion({question:formal,kind:'followup'},null,'집행유예의 실효와 취소'),null);
 assert.equal(deliveredQuestion({question:formal,kind:'followup'},null,'.네, 알겠습니다. '+formal).text,formal);
});
test('fixed expected wording cannot be confirmed by its raw source or a previous generic ending',()=>{
 const current={question:'집행유예',expectedQuestion:formal,kind:'initial'};
 for(const heard of [priorTail,'집행유예',formal.replace('취소','선고유예')])assert.equal(deliveredQuestion(current,null,heard,{fixed:true}),null);
 const proof=deliveredQuestion(current,null,priorTail+' .네, 알겠습니다. '+formal,{fixed:true});
 assert.equal(proof.text,formal);assert.equal(proof.proof,'exact-current-question');
});
test('uncatalogued raw main notes fail closed even when another question repeats their topic words',()=>{
 const current={question:'선고유예, 집행유예 뭔지 말해봐라',kind:'initial'};
 for(const heard of [priorTail,'집행유예에 대해 말씀해 주시겠습니까?','본인의 지원 동기를 말씀해 주시겠습니까?',
  '선고유예와 집행유예는 이미 설명했습니다. 네, 알겠습니다. 말씀해 주시겠습니까?',
  '선고유예와 집행유예는 설명하지 말고 지원 동기를 말씀해 주시겠습니까?',
  '선고유예와 집행유예를 설명하지 마시고 지원 동기를 말씀해 주시겠습니까?',
  '선고유예와 집행유예가 현장에 부적절하다는 주장에 동의하십니까?',
  '선고유예와 집행유예의 차이를 설명해 주시겠습니까?'])assert.equal(deliveredQuestion(current,null,heard),null);
 assert.equal(deliveredQuestion({question:'추가 질문 1',kind:'followup'},null,'추가 질문 1'),null,'A literal source note is not a complete spoken question');
 assert.equal(deliveredQuestion({question:'V-PASS',kind:'initial'},null,'V-PASS'),null,'A partial raw topic cannot confirm delivery');
 assert.equal(deliveredQuestion({question:'장점',kind:'initial'},null,'장점을 말씀해 주시겠습니까?'),null,'An ambiguous single topic fails closed without exact catalog wording');
 assert.equal(deliveredQuestion({question:formal,kind:'initial'},null,formal).text,formal,'An uncatalogued already formal main can prove its full exact speech');
});
