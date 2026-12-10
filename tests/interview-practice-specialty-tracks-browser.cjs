'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {practiceCatalog}=require('../lib/interview-practice-catalog.cjs');
const tracks=require('../lib/interview-tracks.json'),definitions=require('../lib/interview-taxonomy.json').fields;
const specialties=tracks.slice(5,-1),knownFields=new Set(definitions.map(f=>f.id));
const sample=(track,fields,count)=>Array.from({length:count},(_,i)=>({id:track+'-'+i,prompt:track+' 연습 질문 '+(i+1),category:'job',status:'published',tracks:[track],taxonomy:{primary_field:fields[i%fields.length],related_fields:[],review_status:'classified',source_prompt:track+' 연습 질문 '+(i+1),source_category:'job'},occurrences:[{region:'본청',source:{track:'기타'}}]}));
const pool=process.env.PRACTICE_SNAPSHOT?JSON.parse(fs.readFileSync(process.env.PRACTICE_SNAPSHOT,'utf8')):tracks.flatMap(track=>sample(track,definitions.map(f=>f.id),definitions.length));
(async()=>{
 const root=path.resolve(__dirname,'..'),output=path.join(root,'.tmp/specialty-fields-review');fs.mkdirSync(output,{recursive:true});
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://local').pathname;
  if(pathname==='/qa'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><main id="host"></main></body></html>');}
  const file=path.resolve(root,'.'+pathname);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',file.endsWith('.css')?'text/css':/\.m?js$/.test(file)?'text/javascript':'application/json');res.end(fs.readFileSync(file));
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[],report=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.goto('http://127.0.0.1:'+server.address().port+'/qa');
  for(const track of tracks){
   const expectedQuestions=pool.filter(q=>q.category==='job'&&q.status==='published'&&(!q.tracks.length||q.tracks.includes(track)||track==='기타'&&q.tracks.some(value=>specialties.includes(value))||specialties.includes(track)&&q.tracks.includes('기타')));
   const usedFields=new Set(expectedQuestions.flatMap(q=>{const t=q.taxonomy;return t?.review_status==='classified'&&t.source_prompt===q.prompt&&t.source_category===q.category?[t.primary_field,...(t.related_fields||[])].filter(id=>knownFields.has(id)):[];}));
   const count=expectedQuestions.length;
   const catalog={ok:true,accountId:'fixture-owner',track,mode:'job',...await practiceCatalog(async(_method,path)=>{const offset=Number(new URL('http://fixture/'+path).searchParams.get('offset'));return pool.slice(offset,offset+500);},{track,mode:'job'})};
   assert.deepEqual(catalog.questions.map(q=>q.id),expectedQuestions.map(q=>q.id));
   assert.deepEqual(catalog.fields.map(f=>f.id).sort(),[...usedFields].sort(),track+' must expose every related field');
   await page.evaluate(async catalog=>{
    window.view?.destroy();window.micCalls=0;navigator.mediaDevices.getUserMedia=async()=>{micCalls++;throw Error('No interview should start');};
    const {mountPractice}=await import('/client/interview-practice.mjs');
    window.view=await mountPractice(document.querySelector('#host'),{mode:'job',accountId:catalog.accountId,request:async(_url,body)=>{if(body.action==='practice_bootstrap')return catalog;throw Error('Unexpected request: '+body.action);}});
   },catalog);
   const field=page.locator('[data-practice-field]');await field.waitFor();
   assert.deepEqual(await field.locator('option').allTextContents(),['전체 분야',...catalog.fields.map(f=>f.label)]);
   if((track==='수사'||track==='간부')&&usedFields.has('special_operations'))assert((await field.innerText()).includes('무기사용·현장대응'));
   if(catalog.fields.length)await field.selectOption(['수사','간부'].includes(track)&&usedFields.has('special_operations')?'special_operations':catalog.fields[0].id);
   await page.screenshot({path:path.join(output,track+'-fields.png'),fullPage:true});
   await page.locator('[data-practice-action=catalog]').click();
   for(const option of catalog.fields){
    await page.locator('[data-practice-field]').selectOption(option.id);
    const expected=catalog.questions.filter(q=>q.fieldIds.includes(option.id)).length;
    assert.equal(await page.locator('[data-practice-action=one]').count(),expected,track+'/'+option.id);
   }
   await page.locator('[data-practice-field]').selectOption('');assert.equal(await page.locator('[data-practice-action=one]').count(),count);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.equal(await page.evaluate(()=>micCalls),0);
   report.push({track,questions:count,fieldCount:catalog.fields.length,fields:catalog.fields.map(f=>f.label)});
  }
  assert.deepEqual(errors,[]);await page.evaluate(()=>view.destroy());
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
