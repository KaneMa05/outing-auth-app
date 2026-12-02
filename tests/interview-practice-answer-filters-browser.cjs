'use strict';
// Saved synthetic blobs only: no microphone, paid AI, production account or DB.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
(async()=>{
 const root=path.resolve(__dirname,'..'),out=path.join(root,'.tmp/answer-filter-review');fs.mkdirSync(out,{recursive:true});
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://local').pathname;
  if(pathname==='/qa'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end('<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div id="host"></div>');}
  const file=path.resolve(root,'.'+pathname);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',pathname.endsWith('.css')?'text/css':/\.m?js$/.test(pathname)?'text/javascript':'application/json');res.end(fs.readFileSync(file));
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await page.goto('http://127.0.0.1:'+server.address().port+'/qa');
  await page.evaluate(async()=>{
   window.calls=[];window.micCalls=0;navigator.mediaDevices.getUserMedia=async()=>{micCalls++;throw Error('Catalog must not open microphone');};
   const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('ronpark-practice-pilot-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('runs',{keyPath:'runId'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
   await new Promise((resolve,reject)=>{const tx=db.transaction('runs','readwrite');
    for(const mode of ['job','personality'])for(const [account,id,size] of [['owner','done',128],['owner','todo',44],['another','todo',128]]){
     tx.objectStore('runs').put({runId:crypto.randomUUID(),accountId:account,mode,track:'공채',recordedAt:'2026-12-02T10:00:00Z',questionCount:1,completed:true,finished:true,turns:[{number:1,questionId:id,question:'가상 저장 답변',duration:2,blob:new Blob([new Uint8Array(size)],{type:'audio/webm'}),audioBytes:size,audioMime:'audio/webm',audioHash:'f'.repeat(64)}]});
    }tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
   });db.close();
   window.mount=async(mode,accountId='owner')=>{
    window.view?.destroy();const {mountPractice}=await import('/client/interview-practice.mjs');
    window.view=await mountPractice(document.querySelector('#host'),{mode,accountId,request:async(url,body)=>{
     calls.push({url,action:body.action});
     if(body.action==='practice_bootstrap')return {ok:true,accountId,mode,track:'공채',fields:[{id:'first',label:'첫 번째 분야'},{id:'second',label:'두 번째 분야'}],questions:[['done','저장된 답변이 있는 질문','first'],['todo','아직 답변하지 않은 질문','first'],['other','다른 분야의 질문','second']].map(([id,prompt,field])=>({id,prompt,category:mode,tracks:['공채'],fieldIds:[field]}))};
     if(body.action==='sync')return {ok:true,uploads:[]};
     throw Error('Unexpected API '+body.action);
    }});
   };
  });
  for(const mode of ['job','personality']){
   await page.evaluate(mode=>mount(mode),mode);await page.locator('[data-practice-action=catalog]').click();
   const filters=page.getByRole('group',{name:'답변 상태'}),counts=page.locator('[data-answer-counts]');
   assert.match(await counts.innerText(),/질문 3개 · 완료 1 · 미완료 2/);
   await filters.getByRole('button',{name:'답변 완료',exact:true}).click();assert.equal(await page.locator('[data-practice-action=one]').count(),1);assert.equal(await page.locator('[data-progress=done]').count(),1);
   await filters.getByRole('button',{name:'답변 미완료',exact:true}).click();assert.equal(await page.locator('[data-practice-action=one]').count(),2);assert.equal(await page.locator('[data-progress=done]').count(),0);assert.match(await page.locator('[data-progress=todo]').innerText(),/^답변 미완료/);
   await filters.getByRole('button',{name:'전체',exact:true}).click();await page.locator('[data-practice-action=favorite][data-id=done]').click();await page.locator('[data-practice-action=stars]').click();
   assert.match(await counts.innerText(),/질문 1개 · 완료 1 · 미완료 0/);
   await filters.getByRole('button',{name:'답변 미완료',exact:true}).click();assert.equal(await page.locator('[data-practice-action=one]').count(),0);await page.getByText('선택한 조건에 답변 미완료 질문이 없습니다.',{exact:true}).waitFor();
   await page.locator('[data-practice-action=all]').click();await page.locator('[data-practice-field]').selectOption('second');assert.match(await counts.innerText(),/질문 1개 · 완료 0 · 미완료 1/);assert.equal(await page.locator('[data-progress=other]').count(),1);
   for(const width of [320,390,844]){await page.setViewportSize({width,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));for(const b of await filters.getByRole('button').all())assert((await b.boundingBox()).height>=44);}
   await page.setViewportSize({width:390,height:844});await page.evaluate(()=>Promise.allSettled(document.getAnimations().map(a=>a.finished)));await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await page.screenshot({path:path.join(out,mode+'.png'),fullPage:true});
   await page.evaluate(mode=>mount(mode,'fresh-account'),mode);await page.locator('[data-practice-action=catalog]').click();assert.match(await counts.innerText(),/질문 3개 · 완료 0 · 미완료 3/);
  }
  assert.equal(await page.evaluate(()=>micCalls),0);assert(await page.evaluate(()=>calls.every(c=>['practice_bootstrap','sync'].includes(c.action))));assert.deepEqual(errors,[]);
  await page.evaluate(()=>view.destroy());console.log('PASS both practice modes: saved valid audio completion, empty audio/account isolation, status + favorites + field combinations, counts/empty states, 320/390/844px and 44px touch targets; microphone/paid AI calls 0.');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
