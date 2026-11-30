'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'..');
const samples={job:{id:'q-aabb',prompt:'직무 원문',spokenPrompt:'직무 음성 질문입니까?',displayPrompt:'직무 표시 질문 2가지입니까?'},personality:{id:'q-ccdd',prompt:'인성 원문',spokenPrompt:'인성 음성 질문입니까?',displayPrompt:'인성 표시 질문 3가지입니까?'}};
const catalogs=Object.fromEntries(Object.entries(samples).map(([mode,q])=>[mode,{version:1,clips:[{...q,file:q.id+'-0123456789abcdef.mp3'}]}]));
const server=http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://local').pathname;
 if(pathname==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end('<!doctype html><meta charset="utf-8"><main id="host"></main>');}
 const category=/^\/assets\/interview-(job|personality)-audio\/catalog.json$/.exec(pathname)?.[1];
 if(category){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(catalogs[category]));}
 const file=path.resolve(root,'.'+pathname);
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
 res.setHeader('Content-Type',/\.m?js$/.test(file)?'text/javascript':file.endsWith('.css')?'text/css':'application/json');res.end(fs.readFileSync(file));
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required']});
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.evaluate(async samples=>{
   window.calls=[];window.played=[];window.samples=samples;
   window.Audio=class{constructor(url){window.played.push(url);}play(){setTimeout(()=>this.onended?.(),5);return Promise.resolve();}pause(){}};
   window.mount=async(mode,initialScreen='home')=>{
    window.view?.destroy();const {mountPractice}=await import('/client/interview-practice.mjs');
    window.view=await mountPractice(document.querySelector('#host'),{mode,initialScreen,accountId:'wording-student',request:async(url,body)=>{
     window.calls.push({url,...body});
     if(body.action==='practice_bootstrap')return {accountId:'wording-student',mode,track:'공채',fields:[],questions:[{...samples[mode],category:mode,tracks:['공채'],fieldIds:[],regions:[]}]};
     if(body.action==='captions')return {ok:true,runId:body.runId,estimate:{state:'completed'},captions:[{number:1,status:'completed',text:'답변 자막'}]};
     if(body.action==='sync')return {ok:true,uploads:[]};
     throw Error('Unexpected request: '+body.action);
    }});
   };
  },samples);
  for(const mode of ['job','personality']){
   const sample=samples[mode];await page.evaluate(mode=>window.mount(mode),mode);
   await page.locator('[data-practice-action=catalog]').click();
   assert.equal(await page.locator('.ip-mock-practice-card h4').innerText(),sample.displayPrompt);
   await page.locator('[data-practice-action=one]').click();await page.locator('[data-practice-action=answer]:enabled').waitFor();
   assert.equal(await page.locator('.ip-mock-practice-prompt').innerText(),sample.displayPrompt);
   await page.waitForTimeout(1100);await page.locator('[data-practice-action=answer]').click();
   if(mode==='job'){await page.locator('[data-practice-screen=review]').waitFor();assert.equal(await page.locator('.ip-mock-practice-card h4').innerText(),'1. '+sample.displayPrompt);await page.locator('[data-practice-action=next]').click();}
   await page.locator('[data-practice-screen=result]').waitFor();assert.equal(await page.locator('.ip-mock-practice-card h4').innerText(),'1. '+sample.displayPrompt);
   await page.waitForFunction(mode=>window.calls.some(c=>c.action==='sync'&&c.mode===mode&&c.completed&&c.turns.length===1),mode);
   const synced=await page.evaluate(mode=>window.calls.findLast(c=>c.action==='sync'&&c.mode===mode&&c.completed),mode);
   assert.equal(synced.turns[0].question,sample.prompt);assert.equal(synced.turns[0].questionId,sample.id);
   assert((await page.evaluate(()=>window.played)).some(url=>url.endsWith(sample.id+'-0123456789abcdef.mp3')));
   const bootstrapCount=await page.evaluate(()=>window.calls.filter(c=>c.action==='practice_bootstrap').length);
   await page.evaluate(mode=>window.mount(mode,'records'),mode);
   await page.locator('[data-practice-action=record]').click();
   assert.equal(await page.locator('.ip-mock-practice-card h4').innerText(),'1. '+sample.displayPrompt);
   assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.action==='practice_bootstrap').length),bootstrapCount);
   assert.equal(await page.locator('[data-practice-action=repeat]').count(),0);
  }
  const audioCatalogURL=/\/assets\/interview-(job|personality)-audio\/catalog\.json$/;
  await page.route(audioCatalogURL,route=>route.fulfill({status:503,body:'unavailable'}));
  await page.evaluate(()=>window.mount('job','records'));await page.locator('[data-practice-action=record]').click();
  assert.equal(await page.locator('.ip-mock-practice-card h4').innerText(),'1. '+samples.job.prompt);
  await page.evaluate(()=>window.mount('personality'));await page.locator('[data-practice-action=catalog]').click();
  assert.equal(await page.locator('.ip-mock-practice-card h4').innerText(),samples.personality.prompt);
  await page.unroute(audioCatalogURL);
  const pending=[];await page.route(audioCatalogURL,route=>{pending.push(Date.now());});
  const started=Date.now();await page.evaluate(()=>window.mount('job','records'));const elapsed=Date.now()-started;
  assert.equal(pending.length,2);assert(Math.abs(pending[1]-pending[0])<1000,'optional audio catalogs load in parallel');
  assert(elapsed>=4000&&elapsed<8000,'stalled audio metadata falls back after a bounded wait: '+elapsed+'ms');
  await page.locator('[data-practice-action=record]').click();
  assert.equal(await page.locator('.ip-mock-practice-card h4').innerText(),'1. '+samples.job.prompt);
  assert.equal(await page.locator('.ip-mock-practice-notice').count(),0);
  assert.deepEqual(errors,[]);await page.evaluate(()=>window.view.destroy());
  console.log('PASS job/personality browser wording: catalog, live, review, results and history-only agree with linked audio; saved originals remain unchanged; failed or stalled optional metadata falls back safely.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
