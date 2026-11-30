'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');

const root=path.resolve(__dirname,'..'),output=path.join(root,'.tmp/student-question-wording');
const clip=(id,prompt,spokenPrompt,displayPrompt)=>({id,prompt,spokenPrompt,...(displayPrompt?{displayPrompt}:{}),file:id+'-0123456789abcdef.mp3'});
const catalogs={
 job:{version:1,clips:[clip('q-a1','배기온도 상승 원인','기관의 배기 온도가 상승하는 원인은 무엇입니까?'),clip('q-a2','윤활유 기능 2가지','윤활유의 기능 두 가지를 설명해 주시겠습니까?','윤활유의 기능 2가지를 설명해 주시겠습니까?'),clip('q-a3','수정 전 질문','수정 전 질문을 설명해 주시겠습니까?')]},
 personality:{version:1,clips:[clip('q-b1','협력 경험','함께 협력해 문제를 해결한 경험을 말씀해 주시겠습니까?'),clip('q-b2','해양경찰 주요 임무','해양경찰의 주요 임무를 설명해 주시겠습니까?')]}
};
const base={revision:1,status:'published',source_count:1,topic_ids:['teamwork'],tracks:['공채']};
const questions={
 job:[...catalogs.job.clips.slice(0,2).map(q=>({...base,id:q.id,prompt:q.prompt,category:'job',topic_ids:[]})),{...base,id:'q-b2',prompt:'해양경찰 주요 임무',category:'job',topic_ids:[]},{...base,id:'q-a3',prompt:'수정 후 질문입니다.',category:'job',topic_ids:[]},{...base,id:'q-a4',prompt:'새로 등록한 질문입니다.',category:'job',topic_ids:[]}],
 personality:[{...base,id:'q-b1',prompt:'협력 경험',category:'personality'}]
};
const html=`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/interview-prep.css"><body style="margin:0"><main id="student"></main><main id="admin" hidden></main><script type="module">
import {mountStudent,mountAdmin} from '/interview-prep-ui.js?v=20261130-question-wording';
const questions=${JSON.stringify(questions)};
const topic={id:'teamwork',title:'협동심·팀워크',kind:'experience',required:false,active:true,tracks:[],revision:1,guidance:'협력 경험을 정리하세요.'};
window.calls=[];window.failCatalog=false;window.delayJob=false;window.delayCatalog=false;
const request=async(action,body={})=>{
 window.calls.push({action,...body});
 if(action==='bootstrap')return {member:{track:'공채'},topics:[topic],notes:[]};
 if(action==='questions'){
  if(body.category==='job'&&window.delayJob)await new Promise(resolve=>window.resolveJob=resolve);
  return {questions:questions[body.category]};
 }
 if(action==='core_questions')return {questions:questions.personality.map(q=>({...q,kind:'main',position:1}))};
 if(action==='admin_catalog')return {enabled:true,topics:[topic],categoryCounts:{}};
 if(action==='admin_questions')return {questions:questions[body.category],total:questions[body.category].length};
 if(action==='question_detail')return {sources:[]};
 throw Error('Unexpected fixture action '+action);
};
window.mount=async()=>{window.studentView?.destroy();window.studentView=await mountStudent(document.querySelector('#student'),{request});};
window.mountAdmin=async()=>{window.adminView?.destroy();window.adminView=await mountAdmin(document.querySelector('#admin'),{request,initialSection:'job'});};
await window.mount();window.ready=true;
</script></body></html>`;

(async()=>{
 fs.mkdirSync(output,{recursive:true});
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/qa'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);return;}
  const category=pathname.match(/^\/assets\/interview-(job|personality)-audio\/catalog\.json$/)?.[1];
  if(category){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(catalogs[category]));return;}
  const file=path.resolve(root,'.'+pathname);
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
  const mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.woff':'font/woff','.woff2':'font/woff2'}[path.extname(file)];
  if(!mime){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',mime);res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{channel:'chrome'})});
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[],remote=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route(/^https?:\/\//,async route=>{if(new URL(route.request().url()).hostname==='127.0.0.1')await route.continue();else{remote.push(route.request().url());await route.abort();}});
  await page.goto('http://127.0.0.1:'+server.address().port+'/qa');
  await page.waitForFunction(()=>window.ready);
  const student=page.locator('#student'),questionText=()=>student.locator('[data-questions] .ip-question > p').allTextContents();
  await student.locator('[data-questions]').getByText(catalogs.personality.clips[0].spokenPrompt,{exact:true}).waitFor();
  assert.deepEqual(await questionText(),[catalogs.personality.clips[0].spokenPrompt],'Related personality questions use the spoken sentence');
  await page.evaluate(()=>window.mountAdmin());
  const adminTitle=(await page.locator('#admin tbody tr').first().locator('label').innerText()).trim();
  await student.locator('[data-ip=category][data-category=job]').click();
  await student.locator('[data-questions]').getByText(catalogs.job.clips[0].spokenPrompt,{exact:true}).waitFor();
  assert.equal((await questionText())[0],adminTitle,'Student and administrator use the same sentence');
  assert.deepEqual(await questionText(),[catalogs.job.clips[0].spokenPrompt,catalogs.job.clips[1].displayPrompt,catalogs.personality.clips[1].spokenPrompt,'수정 후 질문입니다.','새로 등록한 질문입니다.'],'Numeric titles, reclassification, stale and missing clips preserve their respective display contracts');
  await page.screenshot({path:path.join(output,'job-mobile.png'),fullPage:true});
  for(const width of [320,390,844]){await page.setViewportSize({width,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Question sentences fit the '+width+'px viewport');}
  await page.setViewportSize({width:390,height:844});
  await student.locator('[data-ip=category][data-category=personality]').click();
  await student.locator('[data-ip=personality-view][data-view=core]').click();
  await student.locator('[data-questions]').getByText(catalogs.personality.clips[0].spokenPrompt,{exact:true}).waitFor();
  assert.deepEqual(await questionText(),[catalogs.personality.clips[0].spokenPrompt],'Core questions use the same matched sentence');
  await page.screenshot({path:path.join(output,'personality-core-mobile.png'),fullPage:true});
  // Failed metadata is optional and must not make authorized questions unavailable.
  await page.route('**/assets/interview-*-audio/catalog.json',route=>route.fulfill({status:503,body:'temporarily unavailable'}));
  await page.evaluate(()=>window.mount());
  await student.locator('[data-questions]').getByText('협력 경험',{exact:true}).waitFor();
  await student.locator('[data-ip=category][data-category=job]').click();
  await student.locator('[data-questions]').getByText('배기온도 상승 원인',{exact:true}).waitFor();
  assert.equal((await questionText()).length,5);
  await page.unroute('**/assets/interview-*-audio/catalog.json');
  // A response finishing after navigation cannot overwrite the current personality list.
  await page.evaluate(async()=>{window.delayJob=true;await window.mount();});
  await student.locator('[data-questions]').getByText(catalogs.personality.clips[0].spokenPrompt,{exact:true}).waitFor();
  await student.locator('[data-ip=category][data-category=job]').click();
  await page.waitForFunction(()=>typeof window.resolveJob==='function');
  await student.locator('[data-ip=category][data-category=personality]').click();
  await student.locator('[data-questions]').getByText(catalogs.personality.clips[0].spokenPrompt,{exact:true}).waitFor();
  await page.evaluate(()=>{window.delayJob=false;window.resolveJob();});
  await page.waitForFunction(()=>document.querySelector('#student [data-questions]').textContent.includes('함께 협력해'));
  assert.deepEqual(await questionText(),[catalogs.personality.clips[0].spokenPrompt]);
  // Optional catalog metadata may also finish after its question screen was left.
  let resolveCatalog,catalogStarted;
  const metadataStarted=new Promise(resolve=>catalogStarted=resolve);
  await page.route('**/assets/interview-job-audio/catalog.json',async route=>{
   catalogStarted();await new Promise(resolve=>resolveCatalog=resolve);
   await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(catalogs.job)});
  });
  await page.evaluate(()=>window.mount());
  await student.locator('[data-questions]').getByText(catalogs.personality.clips[0].spokenPrompt,{exact:true}).waitFor();
  await student.locator('[data-ip=category][data-category=job]').click();
  await metadataStarted;
  await student.locator('[data-ip=category][data-category=personality]').click();
  await student.locator('[data-questions]').getByText(catalogs.personality.clips[0].spokenPrompt,{exact:true}).waitFor();
  resolveCatalog();
  await page.waitForResponse(response=>response.url().includes('/interview-job-audio/catalog.json'));
  assert.deepEqual(await questionText(),[catalogs.personality.clips[0].spokenPrompt]);
  assert.deepEqual(remote,[],'The regression test only contacts the local fixture server');
  assert.deepEqual(errors,[]);
  console.log('PASS student wording: admin parity, job/personality/core sentences, numeric display, cross-category audio, stale/missing/failure fallbacks, navigation races and 320/390/844px layouts.');
  console.log('Screenshots: '+output);
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
