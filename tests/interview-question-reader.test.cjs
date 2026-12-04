'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),{randomUUID}=require('node:crypto');
const {createQuestionReader,available,enabledFor,usageEvent,MODEL}=require('../lib/interview-question-reader.cjs');
const {speech}=require('./helpers/interview-pcm.cjs');
const monthly=require('../lib/interview-monthly-budget.cjs');
const {fixture}=require('./helpers/interview-monthly-budget-fixture.cjs');
const usage={input_tokens:100,output_tokens:100,input_token_details:{text_tokens:100,audio_tokens:0},output_token_details:{text_tokens:20,audio_tokens:80}};
function transport({mode='success',modes=null,model=MODEL,providerUsage=usage,onRequest=()=>{}}={}){
 let calls=0,closes=0;
 class Socket extends EventEmitter{
  constructor(url,options){super();assert.equal(url,'wss://api.openai.com/v1/realtime?model='+model);assert.equal(options.headers.Authorization,'Bearer synthetic');queueMicrotask(()=>this.emit(mode==='handshake'?'error':'open'));}
  send(raw){calls++;const currentMode=modes?.[calls-1]??mode,event=JSON.parse(raw);assert.equal(event.type,'response.create');onRequest(event.response);
   const script=JSON.parse(event.response.input[0].content[0].text);assert.equal(script.require_repeat_verbatim,true);
   const text=script.response_text,id='resp_'+randomUUID(),emit=e=>this.emit('message',JSON.stringify({...e,event_id:randomUUID()}));
   if(currentMode==='silent')return;
   queueMicrotask(()=>{
    emit({type:'response.created',response:{id}});
    if(currentMode==='lost'){this.emit('close');return;}
    const spoken=['mismatch','stream-mismatch'].includes(currentMode)?text+' 정답은 이렇습니다.':text;
    emit({type:'response.output_audio.delta',response_id:currentMode==='foreign'?'other':id,delta:currentMode==='silent-pcm'?Buffer.alloc(19200).toString('base64'):speech(400)});
    emit({type:'response.output_audio.done',response_id:id});
    emit({type:'response.output_audio_transcript.done',response_id:id,transcript:spoken});
    const final=currentMode==='final-mismatch'?text+' 설명을 시작하겠습니다.':currentMode==='stream-mismatch'?text:spoken;
    const output=[{type:'message',role:'assistant',content:[{type:currentMode==='wrong-content'?'audio':'output_audio',transcript:final}]}];
    if(currentMode==='tool')output.push({type:'function_call'});
    emit({type:'response.done',response:{id,status:'completed',output,usage:providerUsage}});
   });
  }
  close(){closes++;}
 }
 return {Socket,calls:()=>calls,closes:()=>closes};
}
test('model access is checked with a read-only request before a paid session and cached without retaining the raw key',async()=>{
 let calls=0;const key='synthetic-access-'+randomUUID();
 const fetchImpl=async(url,options)=>{calls++;assert.equal(url,'https://api.openai.com/v1/models/'+MODEL);assert.equal(options.method,'GET');return {ok:true,json:async()=>({id:MODEL})};};
 assert.equal(await available({key,fetchImpl}),true);assert.equal(await available({key,fetchImpl}),true);assert.equal(calls,1);
 assert.equal(await available({key:'denied-'+randomUUID(),fetchImpl:async()=>({ok:false})}),false);
});
test('narration is disabled by default and only the exact allowlisted approved test-app actor can opt in',()=>{
 const actor={id:'test-one',testApp:true,approvedPlayback:true},env={INTERVIEW_QUESTION_NARRATION:'isolated',INTERVIEW_QUESTION_NARRATION_TESTERS:'test-one'};
 assert.equal(enabledFor(actor,{}),false);assert.equal(enabledFor(actor,env),true);
 for(const a of [{...actor,id:'test-two'},{...actor,id:'test-one-extra'},{...actor,testApp:false},{...actor,approvedPlayback:false}])assert.equal(enabledFor(a,env),false);
 assert.equal(enabledFor(actor,{...env,INTERVIEW_QUESTION_NARRATION:'legacy'}),false);
});
test('a per-run hard response cap blocks new paid generations and still permits an already prepared read',async()=>{
 const f=transport(),s=createQuestionReader({key:'synthetic',WebSocket:f.Socket,maxResponses:1}).createSession({runId:randomUUID(),authorize:async()=>{}});
 const text='유료 횟수 한도 '+randomUUID();await s.read(text);await s.read(text);assert.equal(f.calls(),1);
 await assert.rejects(s.read('새로운 유료 낭독'),/question_reader_budget_limit/);assert.equal(f.calls(),1);s.close();
});
test('isolated narrator receives only authored text with no student audio/history/tools and returns exact 24k PCM',async()=>{
 const events=[],f=transport({onRequest:b=>{
  assert.equal(b.conversation,'none');assert.deepEqual(b.output_modalities,['audio']);assert.equal(b.input.length,1);
  assert.deepEqual(JSON.parse(b.input[0].content[0].text),{response_text:'독립 낭독 질문입니까?',require_repeat_verbatim:true});assert.equal(b.tools,undefined);
  assert.deepEqual(b.audio.output,{format:{type:'audio/pcm',rate:24000},voice:'cedar'});
 }});
 const session=createQuestionReader({key:'synthetic',WebSocket:f.Socket,onUsage:async e=>events.push(e)}).createSession({runId:randomUUID(),authorize:async()=>{}});
 const clip=await session.read('독립 낭독 질문입니까?');assert.deepEqual(clip.audio,Buffer.from(speech(400),'base64'));assert.equal(clip.durationMs,400);
 assert.equal(f.calls(),1);assert.equal(events.length,2);assert.equal(events[0].status,'unconfirmed');assert.equal(events[1].status,'reported');assert.equal(events[1].usd,.001708);session.close();
});
test('completed public prompts can be reused while student-dependent followups are never shared across runs',async()=>{
 const f=transport(),reader=createQuestionReader({key:'synthetic',WebSocket:f.Socket});const text='공개 질문 '+randomUUID()+'입니까?';
 const make=()=>reader.createSession({runId:randomUUID(),authorize:async()=>{},publicTexts:[text]});
 const first=make();await first.read(text);const second=make();await second.read(text);assert.equal(f.calls(),1);
 await first.read('개인 경험 질문');await second.read('개인 경험 질문');assert.equal(f.calls(),3);first.close();second.close();
});
test('a prepared acknowledgment joins a question without hard PCM edges or changing cached source audio',async()=>{
 const f=transport(),reader=createQuestionReader({key:'synthetic',WebSocket:f.Socket}),question='연결 질문 '+randomUUID()+'입니까?';
 const s=reader.createSession({runId:randomUUID(),authorize:async()=>{},publicTexts:[question]});
 const source=await s.read(question),joined=await s.read('네, 알겠습니다. '+question);
 assert.equal(joined.durationMs,850);assert.equal(joined.audio.readInt16LE(19200-2),0);assert(joined.audio.subarray(19200,21600).every(n=>n===0));assert.equal(joined.audio.readInt16LE(21600),0);
 assert.deepEqual((await s.read(question)).audio,source.audio);s.close();
});
test('unapproved words, multiple outputs, lost responses, foreign events and timeouts never produce a clip or retry a paid response',async()=>{
 for(const mode of ['mismatch','tool','lost','foreign','silent','silent-pcm','wrong-content']){
  const f=transport({mode}),s=createQuestionReader({key:'synthetic',WebSocket:f.Socket,timeoutMs:10}).createSession({runId:randomUUID(),authorize:async()=>{}});
  await assert.rejects(s.read('실패 조건 검증 질문'),/question_reader_unavailable/);assert.equal(f.calls(),['mismatch','silent-pcm'].includes(mode)?2:1);s.close();
 }
});
test('Realtime cached text input uses its published discounted rate and impossible cache details stay unconfirmed',()=>{
 const e=usageEvent('backend:test','synthetic',100,{...usage,input_token_details:{text_tokens:100,audio_tokens:0,image_tokens:0,cached_tokens:80,cached_tokens_details:{text_tokens:80,audio_tokens:0,image_tokens:0}}});
 assert.equal(e.status,'reported');assert.equal(e.usage.cachedInputTextTokens,80);assert.equal(e.usd,.0016648);
 const invalid=usageEvent('backend:test','synthetic',100,{...usage,input_token_details:{text_tokens:100,audio_tokens:0,cached_tokens:101}});assert.equal(invalid.status,'unconfirmed');assert.equal(invalid.usd,null);
});
test('closing a read during authorization cannot start a late generation, and closing a dispatched response never retries it',async()=>{
 let release;const auth=new Promise(r=>{release=r;}),f=transport();
 const s=createQuestionReader({key:'synthetic',WebSocket:f.Socket}).createSession({runId:randomUUID(),authorize:()=>auth});
 const pending=s.read('지연 권한 검사');s.close();release();await assert.rejects(pending);assert.equal(f.calls(),0);
 const stalled=transport({mode:'silent'});let reserved=false;
 const a=createQuestionReader({key:'synthetic',WebSocket:stalled.Socket,onUsage:async()=>{reserved=true;}}).createSession({runId:randomUUID(),authorize:async()=>{}});
 const running=a.read('취소된 낭독');await new Promise(r=>setImmediate(r));assert(reserved);assert.equal(stalled.calls(),1);a.close();await assert.rejects(running);assert.equal(stalled.calls(),1);
});
test('authorization and monthly budget block a read before any paid response; canceled work cannot populate a clip',async()=>{
 const f=transport(),reader=createQuestionReader({key:'synthetic',WebSocket:f.Socket,onUsage:async()=>{throw Error('interview_budget_limit');}});
 const s=reader.createSession({runId:randomUUID(),authorize:async()=>{}});await assert.rejects(s.read('예산 검사'));assert.equal(f.calls(),0);s.close();
 const denied=createQuestionReader({key:'synthetic',WebSocket:f.Socket}).createSession({runId:randomUUID(),authorize:async()=>{throw Error('not_enrolled');}});
 await assert.rejects(denied.read('등록 검사'));assert.equal(f.calls(),0);denied.close();
});
test('a failed connection before response dispatch settles a known zero cost instead of retaining a paid reservation',async()=>{
 const f=transport({mode:'handshake'}),events=[];
 const s=createQuestionReader({key:'synthetic',WebSocket:f.Socket,onUsage:async e=>events.push(e)}).createSession({runId:randomUUID(),authorize:async()=>{}});
 await assert.rejects(s.read('연결 전 실패 검증'));assert.equal(f.calls(),0);assert.equal(events.length,2);assert.equal(events[1].status,'reported');assert.equal(events[1].usd,0);s.close();
});
test('narration uses the actual monthly DB reservation and settlement contract without a report lease',async t=>{
 const db=await fixture();t.after(()=>db.db.close());await db.migrate();await db.db.exec('delete from ip_live_openai_reports');
 const f=transport(),events=[],onUsage=monthly.createLiveUsage({invoke:db.invoke,record:async e=>events.push(e)});
 const s=createQuestionReader({key:'synthetic',WebSocket:f.Socket,onUsage}).createSession({runId:db.runId,authorize:async()=>{}});
 await s.read('월간 예산 낭독 검증');assert.equal(events.length,2);assert.equal((await db.invoke('status')).usedAndReservedUsd,.001708);s.close();
 assert.throws(()=>monthly.reservation({...usageEvent('backend:'+randomUUID(),db.runId,100),model:'unknown'}),/budget_unavailable/);
});
module.exports={transport};

test('omitted zero modality counters settle text-only narration without fabricating missing audio usage',()=>{
 const e=usageEvent('backend:optional','synthetic',100,{input_tokens:100,output_tokens:80,input_token_details:{text_tokens:100},output_token_details:{audio_tokens:80}});
 assert.equal(e.status,'reported');assert.equal(e.usage.outputTextTokens,0);assert.equal(e.usd,.00166);
 const unknown=usageEvent('backend:unknown','synthetic',100,{input_tokens:100,output_tokens:80,input_token_details:{text_tokens:100},output_token_details:{text_tokens:0}});
 assert.equal(unknown.status,'unconfirmed');assert.equal(unknown.usd,null);
 assert.deepEqual(unknown.usage.providerTokenUsage,{inputTokens:100,outputTokens:80,inputTextTokens:100,inputAudioTokens:null,inputImageTokens:null,cachedTokens:null,cachedTextTokens:null,cachedAudioTokens:null,outputTextTokens:0,outputAudioTokens:null});
 assert.equal(unknown.usage.requestBytes,undefined);
});
test('inconsistent token totals retain only numeric diagnostics and cannot lower a paid charge to zero',()=>{
 const e=usageEvent('backend:inconsistent','synthetic',100,{...usage,output_tokens:101,audio:'private-provider-payload'});
 assert.equal(e.status,'unconfirmed');assert.equal(e.usd,null);assert.equal(e.usage.providerTokenUsage.outputTokens,101);
 assert(!JSON.stringify(e).includes('private-provider-payload'));
});

const actualProviderUsage={input_tokens:299,output_tokens:213,input_token_details:{text_tokens:139,audio_tokens:160,image_tokens:0,cached_tokens:128,cached_tokens_details:{text_tokens:0,audio_tokens:128,image_tokens:0}},output_token_details:{text_tokens:74,audio_tokens:139}};
test('actual text-request provider counters include billed and cached audio input and reconcile both totals',()=>{
 const e=usageEvent('backend:actual','synthetic',100,actualProviderUsage);
 assert.equal(e.status,'reported');assert.equal(e.usage.inputAudioTokens,160);assert.equal(e.usage.cachedInputAudioTokens,128);assert.equal(e.usd,.0033994);
 const ambiguous=structuredClone(actualProviderUsage);delete ambiguous.input_token_details.cached_tokens_details;
 assert.equal(usageEvent('backend:ambiguous','synthetic',100,ambiguous).status,'unconfirmed');
 const inconsistent=structuredClone(actualProviderUsage);inconsistent.input_token_details.cached_tokens_details.audio_tokens=129;
 assert.equal(usageEvent('backend:inconsistent-cache','synthetic',100,inconsistent).status,'unconfirmed');
});
test('failed completed prewarming is reproduced and regenerated once on demand without replaying rejected audio',async()=>{
 const f=transport({modes:['mismatch','success']}),events=[],diagnostics=[];
 const s=createQuestionReader({key:'synthetic',WebSocket:f.Socket,onUsage:async e=>events.push(e),onDiagnostic:e=>diagnostics.push(e)}).createSession({runId:randomUUID(),authorize:async()=>{}});
 await s.prepare(['준비 실패 후 다시 읽는 질문입니까?']);assert.equal(f.calls(),1);
 const clip=await s.read('준비 실패 후 다시 읽는 질문입니까?');assert.equal(clip.durationMs,400);assert.equal(f.calls(),2);assert.equal(events.filter(e=>e.status==='reported').length,2);
 assert.equal(diagnostics.length,1);assert.equal(diagnostics[0].type,'interview.narration_recovery');assert.equal(diagnostics[0].model,MODEL);assert.equal(diagnostics[0].reason,'transcript_mismatch');assert.equal(diagnostics[0].chargeOutcome,'completed');assert.equal(diagnostics[0].attempt,1);
 assert.equal(diagnostics[0].validation.streamMatches,false);assert.equal(diagnostics[0].validation.finalMatches,false);assert.equal(diagnostics[0].validation.streamLength,diagnostics[0].validation.finalLength);
 await s.read('준비 실패 후 다시 읽는 질문입니까?');assert.equal(f.calls(),2);s.close();
});
test('an uncertain paid prewarming outcome is retained and never automatically regenerated',async()=>{
 const f=transport({modes:['lost','success']}),s=createQuestionReader({key:'synthetic',WebSocket:f.Socket}).createSession({runId:randomUUID(),authorize:async()=>{}});
 await s.prepare(['결과를 모르는 유료 요청']);await assert.rejects(s.read('결과를 모르는 유료 요청'),e=>e.readerReason==='transport_closed'&&e.chargeOutcome==='unknown');assert.equal(f.calls(),1);s.close();
});
test('concurrent reads share one bounded recovery and the global fresh response cap still applies',async()=>{
 const f=transport({modes:['mismatch','success']}),s=createQuestionReader({key:'synthetic',WebSocket:f.Socket}).createSession({runId:randomUUID(),authorize:async()=>{}});
 await s.prepare(['같은 준비 질문입니까?']);const clips=await Promise.all([s.read('같은 준비 질문입니까?'),s.read('같은 준비 질문입니까?')]);assert.equal(f.calls(),2);assert.deepEqual(clips[0],clips[1]);s.close();
 const limited=transport({mode:'mismatch'}),one=createQuestionReader({key:'synthetic',WebSocket:limited.Socket,maxResponses:1}).createSession({runId:randomUUID(),authorize:async()=>{}});
 await one.prepare(['예산을 넘지 않는 복구']);await assert.rejects(one.read('예산을 넘지 않는 복구'),/question_reader_budget_limit/);assert.equal(limited.calls(),1);one.close();
});
test('actual reported audio-input pricing settles through the monthly DB contract without an extra report lease',async t=>{
 const db=await fixture();t.after(()=>db.db.close());await db.migrate();await db.db.exec('delete from ip_live_openai_reports');
 const f=transport({providerUsage:actualProviderUsage}),events=[],onUsage=monthly.createLiveUsage({invoke:db.invoke,record:async e=>events.push(e)});
 const s=createQuestionReader({key:'synthetic',WebSocket:f.Socket,onUsage}).createSession({runId:db.runId,authorize:async()=>{}});
 await s.read('실제 사용량 정산 질문입니까?');assert.equal(events.at(-1).status,'reported');assert.equal((await db.invoke('status')).usedAndReservedUsd,.0033994);s.close();
});

test('the explicitly selected higher narrator model changes only narration transport, access check and its own token pricing',async()=>{
 const model='gpt-realtime-2.1',{modelFor}=require('../lib/interview-question-reader.cjs');
 assert.equal(modelFor({INTERVIEW_QUESTION_NARRATION_MODEL:model}),model);assert.equal(modelFor({}),MODEL);assert.equal(modelFor({INTERVIEW_QUESTION_NARRATION_MODEL:'unreviewed'}),null);
 const f=transport({model,providerUsage:actualProviderUsage,onRequest:b=>{assert.deepEqual(b.output_modalities,['audio']);assert.equal(b.conversation,'none');assert.equal(b.input.length,1);assert.equal(b.tools,undefined);}}),events=[];
 const reader=createQuestionReader({key:'synthetic',model,WebSocket:f.Socket,onUsage:async e=>events.push(e)});
 assert.equal(reader.model,model);const s=reader.createSession({runId:randomUUID(),authorize:async()=>{}});
 await s.read('상위 낭독 모델의 질문입니까?');assert.equal(f.calls(),1);assert.equal(events.at(-1).model,model);assert.equal(events.at(-1).usd,.0123032);assert(monthly.reservation(events[0])>.0123032);s.close();
});
test('higher model access and cached public audio cannot be inherited from the mini model',async()=>{
 const {available}=require('../lib/interview-question-reader.cjs'),key='model-access-'+randomUUID(),calls=[];
 const fetchImpl=async url=>{calls.push(url);return{ok:true,json:async()=>({id:url.split('/').at(-1)})};};
 await available({key,model:MODEL,fetchImpl});await available({key,model:'gpt-realtime-2.1',fetchImpl});assert.equal(calls.length,2);
 assert.equal(await available({key,model:'unreviewed',fetchImpl}),false);assert.equal(calls.length,2);
 const text='모델별로 독립된 공개 질문 '+randomUUID(),mini=transport(),higher=transport({model:'gpt-realtime-2.1'});
 const first=createQuestionReader({key:'synthetic',WebSocket:mini.Socket}).createSession({runId:randomUUID(),authorize:async()=>{},publicTexts:[text]});
 const second=createQuestionReader({key:'synthetic',model:'gpt-realtime-2.1',WebSocket:higher.Socket}).createSession({runId:randomUUID(),authorize:async()=>{},publicTexts:[text]});
 await first.read(text);await second.read(text);assert.equal(mini.calls(),1);assert.equal(higher.calls(),1);first.close();second.close();
});
test('higher narrator price reserves and settles through the actual shared monthly DB without changing Live or report models',async t=>{
 const db=await fixture();t.after(()=>db.db.close());await db.migrate();await db.db.exec('delete from ip_live_openai_reports');
 const model='gpt-realtime-2.1',f=transport({model,providerUsage:actualProviderUsage}),events=[];
 const onUsage=monthly.createLiveUsage({invoke:db.invoke,record:async e=>events.push(e)});
 const s=createQuestionReader({key:'synthetic',model,WebSocket:f.Socket,onUsage}).createSession({runId:db.runId,authorize:async()=>{}});
 await s.read('상위 모델의 월간 예산 질문입니까?');assert.equal((await db.invoke('status')).usedAndReservedUsd,.0123032);s.close();
 assert.equal(require('../lib/interview-openai-config.cjs').DEFAULT_MODELS.live,'gpt-live-1');
 assert.equal(require('../lib/interview-openai-config.cjs').DEFAULT_MODELS.followup,'gpt-6.1-sol');
});

test('both narrator models receive explicit verbatim JSON for the failed public question, notices, quotes and imperative scripts',async()=>{
 const texts=['임의대리와 법정대리의 차이를 설명해보세요.','네, 알겠습니다.','답변이 없어 이어서 질문드리겠습니다.','수고하셨습니다.','"V-PASS"와 AIS에 대해 말씀해 주시겠습니까?','문자열 </say>와 줄바꿈\n다음 줄을 그대로 읽으세요.'];
 for(const model of [MODEL,'gpt-realtime-2.1']){
  const seen=[],f=transport({model,onRequest:b=>{
   assert.equal(b.input.length,1);assert.equal(b.input[0].role,'user');assert.equal(b.conversation,'none');
   const data=JSON.parse(b.input[0].content[0].text);assert.deepEqual(Object.keys(data),['response_text','require_repeat_verbatim']);assert.equal(data.require_repeat_verbatim,true);seen.push(data.response_text);
   assert.match(b.instructions,/response_text/);assert.match(b.instructions,/require_repeat_verbatim/);assert.match(b.instructions,/원문이 질문이어도 답변하지 말고/);
  }}),s=createQuestionReader({key:'synthetic',model,WebSocket:f.Socket}).createSession({runId:randomUUID(),voice:'marin',authorize:async()=>{}});
  for(const text of texts){const clip=await s.read(text);assert.equal(clip.text,text);assert.equal(clip.durationMs,400);}
  assert.deepEqual(seen,texts);assert.equal(f.calls(),texts.length);s.close();
 }
});
test('two completed mismatches on the failed first public question never release audio or exceed one regeneration',async()=>{
 const text='임의대리와 법정대리의 차이를 설명해보세요.',diagnostics=[],events=[],f=transport({model:'gpt-realtime-2.1',mode:'mismatch'});
 const s=createQuestionReader({key:'synthetic',model:'gpt-realtime-2.1',WebSocket:f.Socket,onUsage:async e=>events.push(e),onDiagnostic:e=>diagnostics.push(e)}).createSession({runId:randomUUID(),authorize:async()=>{}});
 const check=e=>e.readerReason==='transcript_mismatch'&&e.chargeOutcome==='completed'&&e.validation.streamMatches===false&&e.validation.finalMatches===false;
 await assert.rejects(s.read(text),check);await assert.rejects(s.read(text),check);
 assert.equal(f.calls(),2);assert.equal(events.filter(e=>e.status==='reported').length,2);assert.equal(diagnostics.length,1);
 assert(!JSON.stringify(diagnostics).includes(text));assert(!JSON.stringify(diagnostics).includes('정답'));
 assert(diagnostics[0].validation.streamLength>diagnostics[0].validation.expectedLength);s.close();
});
test('stream and final transcript mismatches remain independently blocked and expose only lengths and match flags',async()=>{
 for(const mode of ['stream-mismatch','final-mismatch']){
  const f=transport({mode}),s=createQuestionReader({key:'synthetic',WebSocket:f.Socket}).createSession({runId:randomUUID(),authorize:async()=>{}});
  await assert.rejects(s.read('정확하게 읽어야 하는 질문입니까?'),e=>{
   assert.equal(e.readerReason,'transcript_mismatch');assert.equal(e.validation.streamMatches,mode==='final-mismatch');assert.equal(e.validation.finalMatches,mode==='stream-mismatch');
   assert.deepEqual(Object.keys(e.validation).sort(),['expectedLength','finalLength','finalMatches','streamLength','streamMatches']);return true;
  });assert.equal(f.calls(),2);s.close();
 }
});
