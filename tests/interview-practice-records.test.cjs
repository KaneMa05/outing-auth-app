'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),{randomUUID}=require('node:crypto');
const {createHandler,validate}=require('../api/interview-practice-records');
const {createStorage,objectKey}=require('../lib/interview-practice-storage');
const runId=randomUUID(),hash='a'.repeat(64);
const turn={number:1,question_id:'q1',question:'질문',answer:'',duration:1,audio_bytes:32044,audio_hash:hash,uploaded:false};
const payload={action:'sync',runId,mode:'job',track:'공채',fieldId:'law',fieldLabel:'법규',region:'서해',recordedAt:new Date().toISOString(),questionCount:1,completed:true,finished:true,
 turns:[{number:1,questionId:'q1',question:'질문',answer:'',duration:1,audioBytes:32044,audioHash:hash}]};
async function api(handler,body,headers={}){let code,out;await handler({method:'POST',headers:{host:'app.test',origin:'https://app.test',...headers},body},{setHeader(){},status(c){code=c;return this;},json(v){out=v;}});return {code,out};}
function setup(overrides={}){
 const calls=[];const deps={authenticateWeb:async()=>({id:'student-a'}),authenticateAdmin:async()=>({id:'admin'}),
 invoke:async(action,actor,body)=>{calls.push({action,actor,body});return {ok:true,run:{id:runId,student_id:'student-a'},turns:[turn]};},
 transcription:async()=>({ok:true,jobs:[],summaries:[]}),
 storage:{upload:async()=> 'https://test.supabase.co/storage/v1/object/upload/sign/interview-practice/x?token=fake',verify:async()=>{},signed:async()=> 'signed-audio'},...overrides};
 return {calls,deps,handler:createHandler(deps)};
}
test('sync binds identity to login and returns every pending answer without invoking AI',async()=>{
 const h=setup();const r=await api(h.handler,payload);assert.equal(r.code,200);assert.equal(r.out.uploads.length,1);
 assert.deepEqual(h.calls.map(c=>c.action),['sync']);assert.deepEqual(h.calls[0].actor,{type:'student',id:'student-a'});
 assert.equal((await api(h.handler,{...payload,studentId:'victim'})).code,400);
 assert.equal((await api(setup({authenticateWeb:async()=>null}).handler,payload)).code,401);
 assert.equal((await api(h.handler,payload,{origin:'https://evil.test'})).code,403);
});
test('production native practice tokens cannot sync or commit another mode',async()=>{
 const h=setup({authenticateWeb:async()=>null,authenticateNative:async()=>({id:'student-a',practiceMode:'personality'}),requirePracticeAccess:async()=>{}});
 assert.equal((await api(h.handler,payload)).code,403);assert.equal(h.calls.length,0);
 assert.equal((await api(h.handler,{action:'uploaded',runId,number:1,audioHash:hash})).code,403);assert.deepEqual(h.calls.map(c=>c.action),['get']);
});
test('rejects invalid dates, duplicate turns, excess audio, forged object paths and missing turn identity',()=>{
 for(const bad of [{recordedAt:'bad'},{turns:[payload.turns[0],payload.turns[0]]},{turns:[{...payload.turns[0],audioBytes:16777217}]},{turns:[{...payload.turns[0],number:2}]},{turns:[{...payload.turns[0],objectKey:'victim/1.wav'}]}])assert.throws(()=>validate({...payload,...bad}),/invalid_request/);
 assert.throws(()=>validate({action:'uploaded',runId,audioHash:hash}),/invalid_request/);
});
test('upload commit checks owned turn and actual object before marking ready',async()=>{
 let verified=0;const h=setup({storage:{verify:async(id,t)=>{assert.equal(id,runId);assert.equal(t.audio_hash,hash);verified++;}}});
 assert.equal((await api(h.handler,{action:'uploaded',runId,number:1,audioHash:hash})).code,200);
 assert.equal(verified,1);assert.deepEqual(h.calls.map(c=>c.action),['get','uploaded']);
 const failing=setup({storage:{verify:async()=>{throw Error('missing');}}});
 assert.equal((await api(failing.handler,{action:'uploaded',runId,number:1,audioHash:hash})).code,503);
 assert.deepEqual(failing.calls.map(c=>c.action),['get']);
});
test('only an authorized admin can request a ready answer playback URL',async()=>{
 const denied=setup({authenticateAdmin:async()=>{throw Error('forbidden');}});
 assert.equal((await api(denied.handler,{action:'admin_get',runId})).code,403);assert.equal(denied.calls.length,0);
 const waiting=setup();assert.equal((await api(waiting.handler,{action:'admin_audio',runId,number:1})).code,404);
 const ready=setup({invoke:async()=>({ok:true,turns:[{...turn,uploaded:true}]})});
 assert.equal((await api(ready.handler,{action:'admin_audio',runId,number:1})).out.url,'signed-audio');
});
test('private storage signs exact keys, verifies size and limits playback link lifetime',async()=>{
 const calls=[];const storage=createStorage({url:'https://test.supabase.co',key:'server-only',fetchImpl:async(url,options)=>{
  calls.push({url,options});return {ok:true,headers:new Headers({'content-length':'32044'}),json:async()=>url.includes('/upload/sign/')?{url:'/object/upload/sign/interview-practice/'+objectKey(runId,turn)+'?token=fake'}:{signedURL:'/object/sign/interview-practice/'+objectKey(runId,turn)+'?token=fake'}};
 }});
 const url=await storage.upload(runId,turn);assert(url.startsWith('https://test.supabase.co/storage/v1/object/upload/sign/interview-practice/'));
 await storage.verify(runId,turn);await storage.signed(runId,turn);
 assert.equal(calls[1].options.method,'HEAD');assert.equal(JSON.parse(calls[2].options.body).expiresIn,300);
 assert.throws(()=>objectKey('../other',turn),/invalid_request/);
 await assert.rejects(storage.verify(runId,{...turn,audio_bytes:999}),/recording_unavailable/);
});
test('authenticated ordinary students are rejected by the pilot gate before archive or storage work',async()=>{
 const h=setup({requirePracticeAccess:async id=>{assert.equal(id,'student-a');throw Error('forbidden');}});
 assert.equal((await api(h.handler,payload)).code,403);assert.equal(h.calls.length,0);
});
test('device login requires a preview account and authenticated matching device identity',async()=>{
 const h=setup({authenticateWeb:async()=>null,previewAllowed:id=>id==='student-a',authenticateDevice:async b=>b.deviceToken==='valid'?{id:'student-a'}:null,requirePracticeAccess:async()=>{}});
 assert.equal((await api(h.handler,{...payload,studentId:'student-a',deviceToken:'valid'})).code,200);
 assert.equal((await api(h.handler,{...payload,studentId:'student-a',deviceToken:'wrong'})).code,401);
 assert.equal((await api(h.handler,{...payload,studentId:'other',deviceToken:'valid'})).code,403);
});
test('web compressed formats have fixed storage extensions and reject arbitrary MIME',()=>{
 for(const [audio_mime,extension] of [['audio/mp4','m4a'],['audio/webm','webm'],['audio/ogg','ogg']])assert(objectKey(runId,{...turn,audio_mime}).endsWith('.'+extension));
 assert.throws(()=>validate({...payload,turns:[{...payload.turns[0],audioMime:'text/html'}]}),/invalid_request/);
});

test('admin transcription views merge only matching turn results, without invoking ASR',async()=>{
 const actions=[];const h=setup({transcription:async(action,actor,body)=>{actions.push(action);assert.equal(actor.type,'admin');assert.equal(body.runId,runId);return {ok:true,jobs:[{number:1,status:'completed',transcript:'아니다'}]};}});
 const r=await api(h.handler,{action:'admin_get',runId});assert.equal(r.code,200);assert.equal(r.out.turns[0].transcription.transcript,'아니다');assert.deepEqual(actions,['admin_get']);
});

test('student captions bind login identity and return only read-only subtitle fields',async()=>{
 const h=setup({captions:async(actor,id)=>{
  assert.deepEqual(actor,{type:'student',id:'student-a'});assert.equal(id,runId);
  return {mode:'job',estimate:{state:'completed'},captions:[{number:1,status:'completed',text:'내 답변',review_note:'private',corrected_text:'private',lease_id:'private'}]};
 }});
 const r=await api(h.handler,{action:'captions',runId});
 assert.equal(r.code,200);assert.deepEqual(r.out,{ok:true,mode:'job',runId,estimate:{state:'completed'},captions:[{number:1,status:'completed',text:'내 답변',studentText:null,studentRevision:0,studentUpdatedAt:null}]});
 assert.equal(h.calls.length,0,'caption read never invokes sync or admin actions');
 for(const extra of [{correctedText:'edit'},{number:1},{mode:'personality'},{actor:{type:'admin'}}])assert.equal((await api(h.handler,{action:'captions',runId,...extra})).code,400);
 assert.equal((await api(setup({authenticateWeb:async()=>null}).handler,{action:'captions',runId})).code,401);
 const denied=setup({captions:async()=>{throw Error('not_found');}});
 assert.equal((await api(denied.handler,{action:'captions',runId})).code,404);
 const native=setup({authenticateWeb:async()=>null,authenticateNative:async()=>({id:'student-a',practiceMode:'personality'}),captions:h.deps.captions});
 assert.equal((await api(native.handler,{action:'captions',runId})).code,403);
});

test('caption updates bind student identity, enforce mode before writing and validate revisions/text',async()=>{
 let writes=0;
 const h=setup({updateCaption:async(actor,b)=>{writes++;assert.equal(actor.id,'student-a');assert.equal(b.text,'고친 자막');return {mode:'job',caption:{number:1,status:'completed',text:'원문',studentText:b.text,studentRevision:1,studentUpdatedAt:'2026-11-25T00:00:00Z',review_note:'private'}};}});
 const body={action:'caption_update',runId,mode:'job',number:1,studentRevision:0,text:'고친 자막'};
 const result=await api(h.handler,body);assert.equal(result.code,200);assert.equal(result.out.caption.studentText,'고친 자막');assert.equal('review_note' in result.out.caption,false);
 for(const extra of [{studentRevision:-1},{studentRevision:0.5},{text:'x'.repeat(30001)},{number:0},{mode:'ai'},{correctedText:'forged'},{reviewStatus:'ok'}])assert.equal((await api(h.handler,{...body,...extra})).code,400);
 assert.equal(writes,1);
 const native=setup({authenticateWeb:async()=>null,authenticateNative:async()=>({id:'student-a',practiceMode:'personality'}),updateCaption:h.deps.updateCaption});
 assert.equal((await api(native.handler,body)).code,403);assert.equal(writes,1);
 assert.equal((await api(setup({updateCaption:async()=>{throw Error('revision_conflict');}}).handler,body)).code,409);
 assert.equal((await api(setup({authenticateWeb:async()=>null}).handler,body)).code,401);
});
test('transcription edits require write permission and bounded, versioned admin input',async()=>{
 const body={action:'admin_review',runId,number:1,revision:1,reviewStatus:'meaning',correctedText:'아니다',note:''};let writes=[];
 const h=setup({authenticateAdmin:async(_req,{write})=>{writes.push(write);if(write)throw Error('forbidden');return {id:'read-only'};}});
 assert.equal((await api(h.handler,body)).code,403);assert.deepEqual(writes,[true]);assert.equal(h.calls.length,0);
 for(const bad of [{revision:0},{reviewStatus:'graded'},{correctedText:''},{note:'x'.repeat(3001)},{studentId:'victim'}])assert.equal((await api(setup().handler,{...body,...bad})).code,400);
 const allowed=setup({transcription:async(action,actor,value)=>{assert.equal(action,'admin_review');assert.equal(actor.id,'admin');assert.equal(value.correctedText,'아니다');return {ok:true};}});
 assert.equal((await api(allowed.handler,body)).code,200);assert.equal(allowed.calls.length,0);
 assert.equal((await api(allowed.handler,{action:'complete',runId,number:1})).code,400);
});

test('admins can save corrections without classifying transcription accuracy',async()=>{
 const body={action:'admin_review',runId,number:1,revision:1,reviewStatus:'pending',correctedText:'녹음에 맞게 수정한 글',note:''};
 const h=setup({transcription:async(action,actor,value)=>{assert.equal(action,'admin_review');assert.equal(actor.type,'admin');assert.equal(value.reviewStatus,'pending');assert.equal(value.correctedText,body.correctedText);return {ok:true};}});
 assert.equal((await api(h.handler,body)).code,200);assert.equal(h.calls.length,0);
});

test('student history uses the authenticated owner and cannot forge identity or admin filters',async()=>{
 const h=setup();
 for(const body of [{action:'list',mode:'job',page:0},{action:'get',runId}])assert.equal((await api(h.handler,body)).code,200);
 assert.deepEqual(h.calls.map(c=>c.actor),[{type:'student',id:'student-a'},{type:'student',id:'student-a'}]);
 for(const body of [{action:'list',studentId:'victim'},{action:'list',search:'victim'},{action:'list',page:-1},{action:'list',mode:'other'}])assert.equal((await api(h.handler,body)).code,400);
 assert.equal((await api(setup({authenticateWeb:async()=>null}).handler,{action:'list'})).code,401);
});
test('student audio signs only a ready turn after checking ownership, including native auth',async()=>{
 const calls=[];
 const h=setup({authenticateWeb:async()=>null,authenticateNative:async()=>({id:'native-owner'}),invoke:async(action,actor)=>{calls.push({action,actor});return {ok:true,turns:[{...turn,uploaded:true}]};}});
 const r=await api(h.handler,{action:'audio',runId,number:1});assert.equal(r.out.url,'signed-audio');
 assert.deepEqual(calls,[{action:'get',actor:{type:'student',id:'native-owner'}}]);
 assert.equal((await api(setup().handler,{action:'audio',runId,number:1})).code,404);
 let signed=false;
 const denied=setup({invoke:async()=>{throw Error('not_found');},storage:{signed:async()=>{signed=true;}}});
 assert.equal((await api(denied.handler,{action:'audio',runId,number:1})).code,404);assert.equal(signed,false);
});
test('legacy app history verifies device credentials and never passes them to database',async()=>{
 const h=setup({authenticateWeb:async()=>null,previewAllowed:id=>id==='student-a',authenticateDevice:async b=>b.deviceToken==='valid-token'?{id:'student-a'}:null});
 assert.equal((await api(h.handler,{action:'list',studentId:'student-a',deviceToken:'valid-token'})).code,200);
 assert.deepEqual(h.calls[0],{action:'list',actor:{type:'student',id:'student-a'},body:{action:'list'}});
 assert.equal((await api(h.handler,{action:'list',studentId:'student-a',deviceToken:'bad-token'})).code,401);
 assert.equal((await api(h.handler,{action:'list',studentId:'victim',deviceToken:'valid-token'})).code,403);
 assert.equal((await api(h.handler,{...payload,studentId:'student-a',deviceToken:'valid-token'})).code,200);
});

test('mode-bound native tokens can only list and read their own practice mode',async()=>{
 const h=setup({authenticateWeb:async()=>null,authenticateNative:async()=>({id:'student-a',practiceMode:'job'}),invoke:async(action,actor,body)=>{h.calls.push({action,actor,body});return {ok:true,run:{mode:'personality'},turns:[{...turn,uploaded:true}]};}});
 assert.equal((await api(h.handler,{action:'list'})).code,200);assert.equal(h.calls[0].body.mode,'job');
 assert.equal((await api(h.handler,{action:'list',mode:'personality'})).code,403);
 assert.equal((await api(h.handler,{action:'get',runId})).code,403);
 assert.equal((await api(h.handler,{action:'audio',runId,number:1})).code,403);
});
