'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync('native/android/interview/src/debug/assets/interview-test-portal.js','utf8');
function setup({origin='https://outing-auth-app.vercel.app',frame=false}={}){
 const calls=[],messages=[],listeners=[];let clock=1000;
 const context={URL,Request,Headers,navigator:{},location:{origin,href:origin+'/interview?app=1'},ronparkTestBridge:{postMessage:x=>messages.push(JSON.parse(x))}};
 context.document={addEventListener:(event,handler,capture)=>listeners.push({event,handler,capture})};context.Date={now:()=>clock};
 context.window=context;context.top=frame?{}:context;context.fetch=async(...args)=>{calls.push(args);return {ok:true};};vm.runInNewContext(source,context);return {context,calls,messages,click:(mode,{disabled=false,advance=1000}={})=>{clock+=advance;let prevented=0,stopped=0;const button={dataset:{appMock:mode},disabled};for(const listener of listeners)listener.handler({target:{closest:selector=>selector==='button[data-app-mock]'?button:null},preventDefault:()=>prevented++,stopImmediatePropagation:()=>stopped++});return {prevented,stopped};},listeners};
}
test('test headers accompany only same-origin interview API requests and retain Request properties',async()=>{
 const {context,calls}=setup();const request=new Request('https://outing-auth-app.vercel.app/api/interview-native',{method:'POST',headers:{Authorization:'Bearer fixture'},body:'{"action":"launch"}'});
 await context.fetch(request);assert.equal(calls[0][0],request);assert.equal(calls[0][1].headers.get('X-Interview-Test-App'),'1');assert.equal(calls[0][1].headers.get('Authorization'),'Bearer fixture');assert.equal(await request.text(),'{"action":"launch"}');
 await context.fetch('/api/other');await context.fetch('https://external.test/api/interview-native');assert.equal(calls[1][1].headers,undefined);assert.equal(calls[2][1].headers,undefined);
});
test('practice menu opens native settings directly once while live/history/disabled choices retain their route',()=>{
 const {messages,click,listeners}=setup();assert.equal(listeners[0].capture,true);
 assert.deepEqual(click('job'),{prevented:1,stopped:1});click('job',{advance:0});click('personality');
 assert.deepEqual(messages,[{kind:'practice',body:{mode:'job'}},{kind:'practice',body:{mode:'personality'}}]);
 for(const mode of ['ai','records','job_questions'])assert.deepEqual(click(mode),{prevented:0,stopped:0});assert.deepEqual(click('job',{disabled:true}),{prevented:0,stopped:0});assert.equal(messages.length,2);
 for(const config of [{origin:'https://external.test'},{frame:true}])assert.equal(setup(config).listeners.length,0);
});
test('native test capability is absent on other origins and child frames',()=>{
 for(const config of [{origin:'https://external.test'},{origin:'https://kauth.kakao.com'},{origin:'https://accounts.kakao.com'},{frame:true}]){const {context}=setup(config);assert.equal(context.__ronparkMockTestApp,undefined);assert.equal(context.__ronparkConsentInQuota,undefined);assert.equal(context.webkit,undefined);}
});

test('bridge cannot claim consent from a supplied field without a confirmed quota checkbox',()=>{
 const {context,messages}=setup();assert.equal(context.__ronparkConsentInQuota,true);
 context.webkit.messageHandlers.interviewNative.postMessage({code:'a'.repeat(43),aiDataConsent:true});
 context.webkit.messageHandlers.interviewNative.postMessage({code:'a'.repeat(43),entry:'records',aiDataConsent:true});
 assert.deepEqual(messages.map(message=>message.body),[{code:'a'.repeat(43)},{code:'a'.repeat(43),entry:'records'}]);
});
test('authenticated portal emits the same native live and practice payloads as iPhone',()=>{
 const {context,messages}=setup();assert.equal(context.__ronparkMockTestApp,true);assert.equal(context.__ronparkOpenAIPractice,true);assert.equal(context.__ronparkPracticeNative,true);assert.equal(context.navigator.standalone,true);
 context.webkit.messageHandlers.interviewNative.postMessage({code:'fixture'});context.webkit.messageHandlers.interviewPractice.postMessage({mode:'job'});
 assert.deepEqual(messages,[{kind:'live',body:{code:'fixture'}},{kind:'practice',body:{mode:'job'}}]);
 assert.equal(context.__ronparkInterviewRecords,true);
 context.webkit.messageHandlers.interviewNative.postMessage({code:'fixture',entry:'records'});context.webkit.messageHandlers.interviewPractice.postMessage({mode:'personality',entry:'records'});
 assert.deepEqual(messages.slice(2),[{kind:'live',body:{code:'fixture',entry:'records'}},{kind:'practice',body:{mode:'personality',entry:'records'}}]);
});
