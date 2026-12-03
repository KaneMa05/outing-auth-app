'use strict';
const {acknowledgeInput,spokenContent,spokenCommands}=require('./helpers/interview-live-transport.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {LiveEngine}=require('../lib/interview-live-engine'),{createProvider}=require('../lib/interview-live-provider');
const {sessionConfig}=require('../lib/interview-live-policy'),fixed=require('../lib/interview-fixed-voice.cjs');
const {speech}=require('./helpers/interview-pcm.cjs');

async function fixture(t,{fixedMode=true,newPolicy=true,followup}={}){
 let now=1000000,event;const epoch=now,messages=[],saved=[],known=new Set(),quiet=new Map(),options=[];
 const actor={type:'student',id:'synthetic-delegation',testApp:true,mixed15:true,...(fixedMode?{fixedVoiceTest:fixed.plan.id}:{focused12:true})};
 const run={id:randomUUID(),session_format:fixedMode?'mixed15':'focused12',...(newPolicy?{completion_policy:'questions_complete'}:{}),
  ...(fixedMode?{test_scenario_id:fixed.plan.id,test_scenario_version:fixed.versionHash}:{}),
  questions:fixed.plan.questions.map(q=>({id:q.id,prompt:q.sourcePrompt,revision:q.revision,category:q.category}))};
 const engine=new LiveEngine({now:()=>now,optimizeFollowups:false,invoke:async(action,_actor,body)=>{
  if(action==='begin_clock')return {startedAt:new Date(now).toISOString(),deadline:new Date(now+(fixedMode?1200000:900000)).toISOString()};
  if(action==='save')saved.push(structuredClone(body));return {run};
 },provider:{create:async(_s,_v,o)=>{options.push(o);return {id:'live_synthetic',sdp:'answer'};},attach:async(_id,callback)=>{
  event=callback;return {send:e=>{
   messages.push(e);acknowledgeInput(e,event);if(e.delegation_id!==undefined&&e.delegation_id!==null)assert(known.has(e.delegation_id),'Only a known client delegation ID may be sent');
   if(e.type==='session.thinking.append'&&e.content==='')quiet.set(e.delegation_id,(quiet.get(e.delegation_id)||0)+1);
   if(e.type==='session.close')event({type:'session.closed'});
  },destroy(){}};
 },followup:followup||(async()=>assert.fail('Fixed delegation must never trigger adaptive generation'))},
 recorder:()=>({sizes:{input:0},append(channel,data){if(channel==='input')this.sizes.input+=Buffer.byteLength(data,'base64');},close(){}}),storage:{upload:async()=>{}},cleanup(){}});
 const start=await engine.start(actor,{requestKey:randomUUID(),sdp:'v=0'}),live=engine.sessions.get(start.runId);
 await engine.command(actor,{action:'begin',runId:start.runId});t.after(()=>engine.finish(live,'interrupted'));
 const emit=e=>event({...e,event_id:randomUUID()});
 const f={engine,live,messages,saved,options,quiet,clock:value=>{now=value;},get now(){return now;},
  delegate(id){known.add(id);emit({type:'session.delegation.created',delegation:{id,target:'client'}});
   // Model the pending automatic acknowledgment: the empty thinking update
   // must already be sent synchronously before backend work or a quiet timer.
   if(!quiet.has(id))messages.push({type:'synthetic.automatic_ack',content:'네'});
  },
  speak(text){emit({type:'session.input_audio.append',audio:speech(100,220)});emit({type:'session.input_transcript.delta',delta:text,start_ms:now-epoch-100,end_ms:now-epoch});},
  transcribe(text,startMs=now-epoch-100,endMs=now-epoch){emit({type:'session.input_transcript.delta',delta:text,start_ms:startMs,end_ms:endMs});},
  async question(){emit({type:'session.output_transcript.delta',delta:live.current.expectedQuestion||live.current.question,start_ms:now-epoch,end_ms:now-epoch+100});emit({type:'session.output_audio.delta',delta:speech(),start_ms:now-epoch});now+=700;await engine.pulseFocused(live);},
  async pulse(at=now){now=at;await engine.pulseFocused(live);await live.autoAdvancePromise;}
 };return f;
}

test('only the explicit new server marker enables an 800ms acknowledgment delay through the real provider request',async()=>{
 const baseline=sessionConfig({model:'synthetic'});
 assert.deepEqual(baseline.delegation,{type:'client'});
 assert.deepEqual(sessionConfig({model:'synthetic',quietDelegation:false}),baseline);
 for(const mode of [{focused12:true},{fixedTest:true}]){
  const original=sessionConfig({model:'synthetic',...mode});assert.deepEqual(original.delegation,{type:'client'});
  assert.deepEqual(sessionConfig({model:'synthetic',...mode,quietDelegation:false}),original);
 }
 const revised=sessionConfig({model:'synthetic',quietDelegation:true});assert.deepEqual(revised,{...baseline,delegation:{type:'client',acknowledgement_delay_ms:800}});
 const requests=[],provider=createProvider({key:'synthetic-not-a-key',liveModel:'synthetic',fetchImpl:async(_url,options)=>{
  requests.push(JSON.parse(options.body));return {ok:true,json:async()=>({session:{id:'live_synthetic'},transport:{sdp:'answer'}})};
 }});
 await provider.create('v=0');await provider.create('v=0','noeul',{quietDelegation:true});
 assert.deepEqual(requests[0].session,baseline);assert.deepEqual(requests[1].session,revised);
});

test('an answerless and duplicate delegation is quietly acknowledged once, then a no-answer transition is session context',async t=>{
 const f=await fixture(t);assert.equal(f.options[0].quietDelegation,true);await f.question();
 f.delegate('quiet-blank');f.delegate('quiet-blank');assert.equal(f.quiet.get('quiet-blank'),1);assert.equal(f.live.pending,null);
 assert(!f.messages.some(e=>e.type==='synthetic.automatic_ack'));assert.equal(f.live.turns.length,0);
 await f.pulse(f.live.focus.answerStartedAt+2000);assert.equal(f.live.fixedCursor,3);assert.equal(f.live.turns[0].completionReason,'no_answer');
 const next=spokenCommands(f.messages).at(-1);assert.equal(next.delegation_id,null);assert.match(next.content,/^답변이 없으면 다음 질문으로 넘어가겠습니다\./);
});

test('a valid answer delegation stays silent during its two-second quiet timer and the verified next question uses null ID',async t=>{
 const f=await fixture(t);await f.question();f.speak('위치와 식별 정보를 먼저 확인하겠습니다.');const answered=f.now;
 f.delegate('quiet-answer');assert.equal(f.quiet.get('quiet-answer'),1);assert.equal(f.live.pending.id,null);
 assert.equal(spokenCommands(f.messages).length,1);assert(!f.messages.some(e=>e.type==='synthetic.automatic_ack'));
 f.clock(answered+1999);await f.engine.advance(f.live,null,false);assert.equal(f.live.turns.length,0);
 f.clock(answered+2000);await f.engine.advance(f.live,null,false);assert.equal(f.live.fixedCursor,1);assert.equal(f.live.turns.length,1);
 const next=spokenCommands(f.messages).at(-1);assert.equal(next.delegation_id,null);assert.match(next.content,/^네, 알겠습니다\./);
});

test('resumed answer audio cancels an old delegation timer without speaking its automatic acknowledgment',async t=>{
 const f=await fixture(t);await f.question();f.speak('첫 판단입니다.');f.delegate('first-fragment');
 f.clock(f.now+1000);f.speak(' 정정하여 위치와 식별 정보를 확인하겠습니다.');assert.equal(f.live.pending,null);
 f.delegate('corrected-fragment');const corrected=f.now;
 f.clock(corrected+1999);await f.engine.advance(f.live,null,false);assert.equal(f.live.turns.length,0);
 f.clock(corrected+2000);await f.engine.advance(f.live,null,false);assert.equal(f.live.turns.length,1);assert.match(f.live.turns[0].answer,/정정하여/);
 assert.equal(f.quiet.get('first-fragment'),1);assert.equal(f.quiet.get('corrected-fragment'),1);assert(!f.messages.some(e=>e.type==='synthetic.automatic_ack'));
});

test('a delayed ASR correction reschedules only null session context and cannot reveal a premature acknowledgment',async t=>{
 const f=await fixture(t);await f.question();f.speak('위치를 확인하겠습니다.');f.delegate('before-asr-correction');const first=f.now;
 f.clock(first+1000);f.transcribe(' 그리고 식별 정보도 확인하겠습니다.',first-1000000-100,first-1000000);
 assert.equal(f.live.pending.id,null);assert.equal(f.quiet.get('before-asr-correction'),1);
 f.clock(first+2000);await f.engine.advance(f.live,null,false);assert.equal(f.live.turns.length,0,'Late transcript belongs to the same answer and gets a full quiet window');
 f.clock(first+3000);await f.engine.advance(f.live,null,false);assert.equal(f.live.turns.length,1);assert.match(f.live.turns[0].answer,/식별 정보도/);
 assert(!f.messages.some(e=>e.type==='synthetic.automatic_ack'));assert.equal(spokenCommands(f.messages).at(-1).delegation_id,null);
});

test('a quietly acknowledged delegation cannot restore a stale generated question after the ninety-second boundary',async t=>{
 let resolve;const f=await fixture(t,{fixedMode:false,followup:()=>new Promise(r=>{resolve=r;})});await f.question();f.speak('위치와 식별 정보를 확인한 판단입니다.');f.delegate('before-limit');
 f.clock(f.now+2000);const pending=f.engine.advance(f.live,null,false);await new Promise(r=>setImmediate(r));
 await f.pulse(f.live.focus.answerStartedAt+90000);assert.equal(f.live.index,1);assert.equal(f.live.turns[0].completionReason,'answer_limit');
 resolve({turnComplete:true,ask:true,question:'늦게 도착한 꼬리질문을 설명해 주시겠습니까?',evidence:'판단'});await pending;
 f.delegate('late-prior-delegation');assert.equal(f.quiet.get('late-prior-delegation'),1);assert.equal(f.live.turns.length,1);
 assert(!f.messages.some(e=>e.type==='synthetic.automatic_ack'||e.content?.includes('늦게 도착한 꼬리질문')));
 assert(spokenCommands(f.messages).every(e=>e.delegation_id===null));
});

test('unmarked focused sessions retain their existing provider configuration and delegation path',async t=>{
 const f=await fixture(t,{fixedMode:false,newPolicy:false});assert.equal(f.options[0].quietDelegation,undefined);await f.question();
 f.speak('기존 세션 답변입니다.');f.delegate('old-delegation');assert.equal(f.quiet.size,0);assert.equal(f.live.pending.id,'old-delegation');
});
