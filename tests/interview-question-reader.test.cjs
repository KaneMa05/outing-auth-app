'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),{randomUUID}=require('node:crypto');
const {createQuestionReader,available,usageEvent,MODEL}=require('../lib/interview-question-reader.cjs');
const {speech}=require('./helpers/interview-pcm.cjs');
const monthly=require('../lib/interview-monthly-budget.cjs');
const {fixture}=require('./helpers/interview-monthly-budget-fixture.cjs');
const usage={input_tokens:100,output_tokens:100,input_token_details:{text_tokens:100,audio_tokens:0},output_token_details:{text_tokens:20,audio_tokens:80}};
function transport({mode='success',onRequest=()=>{}}={}){
 let calls=0,closes=0;
 class Socket extends EventEmitter{
  constructor(url,options){super();assert.equal(url,'wss://api.openai.com/v1/realtime?model='+MODEL);assert.equal(options.headers.Authorization,'Bearer synthetic');queueMicrotask(()=>this.emit('open'));}
  send(raw){calls++;const event=JSON.parse(raw);assert.equal(event.type,'response.create');onRequest(event.response);
   const text=event.response.input[0].content[0].text,id='resp_'+randomUUID(),emit=e=>this.emit('message',JSON.stringify({...e,event_id:randomUUID()}));
   if(mode==='silent')return;
   queueMicrotask(()=>{
    emit({type:'response.created',response:{id}});
    if(mode==='lost'){this.emit('close');return;}
    const spoken=mode==='mismatch'?text+' 정답은 이렇습니다.':text;
    emit({type:'response.output_audio.delta',response_id:mode==='foreign'?'other':id,delta:mode==='silent-pcm'?Buffer.alloc(19200).toString('base64'):speech(400)});
    emit({type:'response.output_audio.done',response_id:id});
    emit({type:'response.output_audio_transcript.done',response_id:id,transcript:spoken});
    const output=[{type:'message',role:'assistant',content:[{type:'audio',transcript:spoken}]}];
    if(mode==='tool')output.push({type:'function_call'});
    emit({type:'response.done',response:{id,status:'completed',output,usage}});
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
test('isolated narrator receives only authored text with no student audio/history/tools and returns exact 24k PCM',async()=>{
 const events=[],f=transport({onRequest:b=>{
  assert.equal(b.conversation,'none');assert.deepEqual(b.output_modalities,['audio']);assert.equal(b.input.length,1);
  assert.deepEqual(b.input[0].content,[{type:'input_text',text:'독립 낭독 질문입니까?'}]);assert.equal(b.tools,undefined);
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
 for(const mode of ['mismatch','tool','lost','foreign','silent','silent-pcm']){
  const f=transport({mode}),s=createQuestionReader({key:'synthetic',WebSocket:f.Socket,timeoutMs:10}).createSession({runId:randomUUID(),authorize:async()=>{}});
  await assert.rejects(s.read('실패 조건 검증 질문'),/question_reader_unavailable/);assert.equal(f.calls(),1);s.close();
 }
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
test('narration uses the actual monthly DB reservation and settlement contract without a report lease',async t=>{
 const db=await fixture();t.after(()=>db.db.close());await db.migrate();await db.db.exec('delete from ip_live_openai_reports');
 const f=transport(),events=[],onUsage=monthly.createLiveUsage({invoke:db.invoke,record:async e=>events.push(e)});
 const s=createQuestionReader({key:'synthetic',WebSocket:f.Socket,onUsage}).createSession({runId:db.runId,authorize:async()=>{}});
 await s.read('월간 예산 낭독 검증');assert.equal(events.length,2);assert.equal((await db.invoke('status')).usedAndReservedUsd,.001708);s.close();
 assert.throws(()=>monthly.reservation({...usageEvent('backend:'+randomUUID(),db.runId,100),model:'unknown'}),/budget_unavailable/);
});
module.exports={transport};
