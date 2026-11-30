'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
(async()=>{
 const root=process.cwd(),output=path.join(root,'.tmp/practice-examples');fs.mkdirSync(output,{recursive:true});
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://local').pathname;
  if(pathname==='/qa'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/interview-prep.css"><link rel="stylesheet" href="/client/interview-practice.css"><body style="margin:0"><main id="host"></main></body></html>');return;}
  if(/^\/assets\/interview-(job|personality)-audio\/catalog.json$/.test(pathname)){res.setHeader('Content-Type','application/json');res.end('{"version":1,"clips":[]}');return;}
  const file=path.resolve(root,'.'+pathname);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;res.end();return;}
  res.setHeader('Content-Type',/\.m?js$/.test(file)?'text/javascript':file.endsWith('.css')?'text/css':'application/json');res.end(fs.readFileSync(file));
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{channel:'chrome'}),args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required']});
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[],remote=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:\/\//,async route=>{if(new URL(route.request().url()).hostname==='127.0.0.1')await route.continue();else{remote.push(route.request().url());await route.abort();}});
  await page.goto('http://127.0.0.1:'+server.address().port+'/qa');
  await page.evaluate(async()=>{
   const {mountPractice,renderPractice}=await import('/client/interview-practice.mjs?v=20261130-result-examples');
   const {createPracticeExamples}=await import('/client/interview-practice-examples.mjs?v=20261130-result-examples');
   const {createRecordingCaptions}=await import('/client/interview-recording-captions.mjs');
   window.modules={mountPractice,renderPractice,createPracticeExamples,createRecordingCaptions};
   Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{cancel(){},speak(utterance){setTimeout(()=>utterance.onend(),10);}}});
   window.calls=[];window.serverReady=new Set();window.account='example-a';window.holdSync=true;window.completeSync=[];
   window.exampleText='등록된 예시답변입니다.\n<img src=x onerror="window.exampleXSS=true">';
   window.request=async(url,body)=>{
    window.calls.push({url,...body});
    if(body.action==='practice_bootstrap')return {ok:true,accountId:window.account,mode:body.mode,track:'공채',fields:[],questions:[{id:body.mode+'-one',prompt:'질문의 기출 원문',category:body.mode,tracks:['공채'],fieldIds:[],regions:[]}]};
    if(url!=='/api/interview-practice-records')throw Error('Unexpected endpoint '+url);
    if(body.action==='sync'){
     if(body.completed&&body.finished){if(window.holdSync)await new Promise(resolve=>window.completeSync.push(resolve));window.serverReady.add(body.runId);}
     return {ok:true,uploads:[]};
    }
    if(body.action==='captions')return {ok:true,runId:body.runId,estimate:{state:'completed'},captions:[{number:1,status:'completed',text:'본인이 말한 답변 자막',studentRevision:0}]};
    if(body.action==='references'){
     if(!window.serverReady.has(body.runId))throw Object.assign(Error('not_found'),{code:'not_found'});
     return {ok:true,accountId:window.account,runId:body.runId,mode:body.mode,state:'ready',references:body.questions.map(q=>({number:q.number,questionId:q.questionId,status:'ready',referenceAnswer:window.exampleText}))};
    }
    throw Error(body.action);
   };
   window.mount=async(mode,initialScreen)=>{window.view?.destroy();window.mode=mode;window.view=await mountPractice(document.querySelector('#host'),{mode,accountId:window.account,request:window.request,...(initialScreen?{initialScreen}:{})});};
  });
  for(const mode of ['job','personality']){
   await page.evaluate(mode=>{window.holdSync=true;window.completeSync=[];return window.mount(mode);},mode);
   await page.locator('[data-practice-action=catalog]').click();await page.locator('[data-practice-action=one]').click();
   await page.locator('[data-practice-action=answer]:enabled').waitFor();await page.waitForTimeout(1100);
   assert.equal(await page.locator('[data-practice-reference]').count(),0);
   const before=await page.evaluate(()=>window.calls.filter(c=>c.action==='references').length);
   await page.locator('[data-practice-action=answer]').click();
   if(mode==='job'){
    await page.locator('[data-practice-screen=review]').waitFor();assert.equal(await page.locator('[data-practice-reference]').count(),0);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.action==='references').length),before);
    await page.locator('[data-practice-action=next]').click();
   }
   await page.locator('[data-practice-screen=result]').waitFor();await page.waitForFunction(()=>document.querySelector('[data-reference-text]')?.textContent.includes('전송이 끝나면'));
   await page.locator('[data-caption-action=edit]:visible').click();await page.locator('[data-caption-input]').fill('저장 전 자막 초안');
   await page.evaluate(()=>{window.referencePlayer=document.querySelector('audio');window.referenceInput=document.querySelector('[data-caption-input]');window.pauseCount=0;window.referencePlayer.pause=()=>window.pauseCount++;});
   await page.waitForFunction(()=>window.completeSync.length>0);
   await page.evaluate(()=>{window.holdSync=false;window.completeSync.splice(0).forEach(resolve=>resolve());});
   await page.waitForFunction(()=>document.querySelector('[data-reference-text]')?.textContent.includes('등록된 예시답변'));
   assert.equal(await page.evaluate(()=>window.referencePlayer===document.querySelector('audio')&&window.referenceInput===document.querySelector('[data-caption-input]')&&!window.pauseCount),true,'Examples preserve the original player and unsaved caption editor');
   assert.equal(await page.locator('[data-caption-input]').inputValue(),'저장 전 자막 초안');assert.equal(await page.locator('[data-practice-reference] img').count(),0);assert.equal(await page.evaluate(()=>!!window.exampleXSS),false);
   assert.equal(await page.locator('[data-reference-text]').textContent(),await page.evaluate(()=>window.exampleText));
   const payload=await page.evaluate(()=>window.calls.filter(c=>c.action==='references').at(-1));assert.equal(payload.questions[0].questionPrompt,'질문의 기출 원문');assert.equal(payload.mode,mode);
   await page.locator('[data-caption-action=cancel]').click();
   const saved=await page.evaluate(()=>new Promise(resolve=>{const request=indexedDB.open('ronpark-practice-pilot-v1',1);request.onsuccess=()=>{const db=request.result,q=db.transaction('runs').objectStore('runs').getAll();q.onsuccess=()=>{db.close();resolve(q.result);};};}));
   const run=saved.find(row=>row.mode===mode);assert(run.completed&&run.finished);assert(!JSON.stringify(run).includes('등록된 예시답변'),'Examples are not persisted in recordings');
   await page.screenshot({path:path.join(output,mode+'-completed-mobile.png'),fullPage:true});
   await page.locator('[data-practice-action=records]').click();await page.locator('[data-practice-action=record]').first().click();await page.locator('[data-practice-reference]').getByText('예시답변',{exact:true}).waitFor();
   await page.waitForFunction(()=>document.querySelector('[data-reference-text]').textContent.includes('등록된 예시답변'));
  }
  // Controller-level boundary cases use the same result renderer and caption editor.
  await page.evaluate(async()=>{
   window.view.destroy();window.refFail=false;window.refStatus='missing';window.refState='ready';window.refWrong=null;window.refDelay=false;window.refCalls=[];
   const pcm=new ArrayBuffer(44+60*32000),wav=new DataView(pcm),str=(at,text)=>[...text].forEach((c,i)=>wav.setUint8(at+i,c.charCodeAt(0)));str(0,'RIFF');wav.setUint32(4,pcm.byteLength-8,true);str(8,'WAVEfmt ');wav.setUint32(16,16,true);wav.setUint16(20,1,true);wav.setUint16(22,1,true);wav.setUint32(24,16000,true);wav.setUint32(28,32000,true);wav.setUint16(32,2,true);wav.setUint16(34,16,true);str(36,'data');wav.setUint32(40,pcm.byteLength-44,true);
   window.fixtureRun={runId:crypto.randomUUID(),accountId:'example-a',mode:'job',completed:true,finished:true,questionCount:1,track:'공채',turns:[{number:1,questionId:'job-one',question:'기출 원문',duration:60,blob:new Blob([pcm],{type:'audio/wav'})}]};
   window.fixtureRequest=async(url,body)=>{window.refCalls.push({...body});if(window.refDelay)return new Promise(resolve=>window.releaseReference=resolve);if(window.refFail)throw Error('offline');return {ok:true,accountId:'example-a',runId:body.runId,mode:'job',state:window.refState,references:[{number:1,questionId:window.refWrong||'job-one',status:window.refStatus,referenceAnswer:window.refStatus==='ready'?window.exampleText:null}]};};
   window.examples=window.modules.createPracticeExamples({host:document.querySelector('#host'),request:window.fixtureRequest,accountId:'example-a',mode:'job'});
   window.drawFixture=()=>{document.querySelector('#host').innerHTML=window.modules.renderPractice({screen:'result',mode:'job',run:window.fixtureRun,fields:[],all:[],catalog:{},favorites:new Set(),records:[],audio:blob=>URL.createObjectURL(blob)});window.examples.show(window.fixtureRun);};window.drawFixture();
  });
  await page.getByText('이 질문에 등록된 예시답변이 없습니다.',{exact:true}).waitFor();
  await page.evaluate(()=>{window.refFail=true;return window.examples.refresh();});await page.getByText(/예시답변을 불러오지 못했습니다/).waitFor();assert.equal(await page.locator('[data-reference-action=retry]').isVisible(),true);
  await page.evaluate(()=>{window.refFail=false;window.refStatus='ready';});await page.locator('[data-reference-action=retry]').click();await page.waitForFunction(()=>document.querySelector('[data-reference-text]').textContent.includes('등록된 예시답변'));
  await page.evaluate(()=>{window.refWrong='foreign-question';return window.examples.refresh();});assert.equal(await page.locator('[data-practice-reference] img').count(),0);
  // A malformed response cannot replace a previously verified registered answer.
  assert.equal(await page.locator('[data-reference-text]').textContent(),await page.evaluate(()=>window.exampleText));
  await page.evaluate(()=>{window.refWrong=null;window.refState='incomplete';return window.examples.refresh();});await page.getByText(/완료한 면접 기록의 전송을/).waitFor();assert.doesNotMatch(await page.locator('[data-reference-text]').textContent(),/등록된 예시답변/);
  await page.evaluate(()=>{window.refState='pending';window.refStatus='pending';return window.examples.refresh();});await page.getByText(/녹음 전송이 끝나면 등록된 예시답변/).waitFor();const callCount=await page.evaluate(()=>window.refCalls.length);await page.waitForTimeout(250);assert.equal(await page.evaluate(()=>window.refCalls.length),callCount,'Pending examples do not poll perpetually');
  await page.evaluate(()=>{window.refState='ready';window.refStatus='ready';window.examples.afterSync();});await page.waitForFunction(()=>document.querySelector('[data-reference-text]').textContent.includes('등록된 예시답변'));
  await page.evaluate(()=>{window.refDelay=true;void window.examples.refresh();});await page.waitForFunction(()=>!!window.releaseReference);
  await page.evaluate(()=>{const previous=window.fixtureRun;window.fixtureRun={...previous,runId:crypto.randomUUID()};window.refDelay=false;window.refStatus='missing';window.drawFixture();window.releaseReference({ok:true,accountId:'example-a',mode:'job',runId:previous.runId,state:'ready',references:[{number:1,questionId:'job-one',status:'ready',referenceAnswer:'이전 기록의 답변'}]});});
  await page.getByText('이 질문에 등록된 예시답변이 없습니다.',{exact:true}).waitFor();assert.doesNotMatch(await page.locator('#host').textContent(),/이전 기록의 답변/);
  const completedCalls=await page.evaluate(()=>window.refCalls.length);await page.evaluate(()=>{window.fixtureRun={...window.fixtureRun,completed:false};window.drawFixture();});assert.equal(await page.locator('[data-practice-reference]').count(),0);assert.equal(await page.evaluate(()=>window.refCalls.length),completedCalls);
  await page.evaluate(()=>{window.fixtureRun={...window.fixtureRun,completed:true,accountId:'foreign-account'};window.drawFixture();});assert.equal(await page.evaluate(()=>window.refCalls.length),completedCalls,'Foreign accounts cannot request examples');
  await page.evaluate(()=>{window.fixtureRun={...window.fixtureRun,accountId:'example-a',mode:'personality'};window.drawFixture();});assert.equal(await page.evaluate(()=>window.refCalls.length),completedCalls,'Foreign modes cannot request examples');
  await page.evaluate(()=>window.examples.destroy());assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);
  console.log('PASS examples: actual job/personality recording results and history, upload-race retry, registered-only request, preserved audio/caption drafts, missing/failure/manual retry, XSS, incomplete and account/mode/run isolation, bounded retries and no persistence.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
