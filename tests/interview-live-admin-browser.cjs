'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

(async()=>{
 const root=process.cwd(),output=path.join(root,'.tmp/live-admin-review');fs.mkdirSync(output,{recursive:true});
 const server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://local').pathname;
  if(['/sample-input.wav','/sample-output.wav'].includes(name)){
   const bytes=24000*2*30,wav=Buffer.alloc(44+bytes);wav.write('RIFF');wav.writeUInt32LE(36+bytes,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(24000,24);wav.writeUInt32LE(48000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(bytes,40);res.setHeader('Content-Type','audio/wav');res.setHeader('Accept-Ranges','bytes');
   const speech=name==='/sample-output.wav'?[[3,4,220],[8,9,330]]:[[4,5,440],[9,10,550]];
   for(const [start,end,frequency] of speech)for(let frame=start*24000;frame<end*24000;frame++)wav.writeInt16LE(Math.round(Math.sin(frame/24000*2*Math.PI*frequency)*6000),44+frame*2);
   const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
   if(range){const start=Number(range[1]),end=Math.min(wav.length-1,range[2]?Number(range[2]):wav.length-1);if(start>=wav.length){res.writeHead(416,{'Content-Range':'bytes */'+wav.length});return res.end();}res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${wav.length}`,'Content-Length':end-start+1});return res.end(wav.subarray(start,end+1));}
   res.setHeader('Content-Length',wav.length);return res.end(wav);
  }
  if(name==='/qa'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/interview-prep.css"><body data-app-mode="teacher"><main style="max-width:1140px;margin:24px auto;padding:20px"><div class="ip-root"><div id="host"></div></div></main></body></html>');}
  const file=path.resolve(root,'.'+name);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end();}res.setHeader('Content-Type',/\.m?js$/.test(file)?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.woff')?'font/woff':'application/octet-stream');res.end(fs.readFileSync(file));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/qa');
  await page.evaluate(async()=>{
   const {mountLiveAdmin}=await import('/interview-live-admin.js');window.calls=[];window.failList=false;window.failDetail=false;window.delays={};
   window.runs=['completed','active','interrupted','unknown','closing','completed'].map((state,i)=>({id:'run-'+i,student_id:'iw_demo_'+i,student_name:['김민준','이서연','박지훈','최유진','정도윤',null][i],state,recording_state:i===0?'ready':i===2?'missing':'pending',created_at:'2026-12-04T00:'+String(45-i*5).padStart(2,'0')+':00Z',retain_until:'2026-12-11T00:00:00Z'}));
   window.view=await mountLiveAdmin(document.querySelector('#host'),{request:async(action,payload)=>{
    calls.push({action,payload});if(action==='admin_list'){if(failList)throw Error('offline');return {runs:payload.page?[{...runs[0],id:'last',student_id:'iw_last',student_name:'마지막학생'}]:runs,hasMore:payload.page===0};}
    if(action!=='admin_get')throw Error('Unexpected mutation: '+action);if(failDetail)throw Error('offline');
    if(delays[payload.runId])await new Promise(resolve=>window.resolveDetail=resolve);
    const run=runs.find(r=>r.id===payload.runId)||runs[0],turns=[{kind:'main',complete:true,question:'팀원 간 의견이 충돌했을 때, 어떻게 해결했나요?',answer:'팀원들의 의견을 먼저 정리하고, 공통 목표를 다시 확인했습니다.\n각 제안의 장점을 비교한 뒤 역할을 나누어 실행했습니다.'},{kind:'followup',complete:false,question:'의견을 정리했다는 말씀을 구체적인 사례로 설명해주세요.',evidence:'팀원들의 의견을 먼저 정리했습니다.',answer:'<img src=x onerror=alert(1)>'.repeat(2)},{kind:'main',complete:true,question:'국민의 안전을 지키는 공직자에게 중요한 가치는 무엇인가요?',answer:'책임감과 공정함이라고 생각합니다. '.repeat(40)}];
    Object.assign(turns[0],{audioStartBytes:3*48000,audioEndBytes:5*48000});Object.assign(turns[1],{audioStartBytes:8*48000,audioEndBytes:10*48000});
    if(run.id==='run-2')Object.assign(turns[0],{audioStartBytes:27*48000,audioEndBytes:35*48000});
    return {run:{...run,turns,recording_partial:run.state==='interrupted',result_report:{version:1,state:run.state,createdAt:run.created_at,counts:{mainQuestions:2,plannedMainQuestions:3,followups:1,completedAnswers:2,incompleteAnswers:1,emptyTranscripts:0},turns,nextPractice:['구체적인 행동과 결과를 중심으로 다시 답변해보세요.']}},recordings:{input:'/sample-input.wav',output:'/sample-output.wav'},usage:{calculatedTotalUsd:.0482,confirmedUsd:.04,estimatedUsd:.0082,unconfirmedEvents:1,events:[{kind:'voice',model:'example-voice-model',usage:{seconds:240},usd:.04,status:'reported'}]}};
   }});
  });
  const records=page.locator('[data-live-record]');assert.equal(await records.count(),6);assert.doesNotMatch(await page.locator('[data-live-list]').innerText(),/iw_demo_|학생 ID/);assert.match(await page.locator('[data-live-list]').innerText(),/김민준/);assert.match(await page.locator('[data-live-list]').innerText(),/이름 확인 필요/);
  assert.match(await page.locator('[data-live-summary]').innerText(),/6/);assert.match(await page.locator('[data-live-count]').innerText(),/현재 페이지 기준/);
  await page.screenshot({path:path.join(output,'desktop-list.png'),fullPage:true});
  await records.first().click();await page.locator('.ila-detail').waitFor();
  assert.equal(await page.locator('[data-live-detail]').evaluate(el=>el.previousElementSibling.querySelector('[data-live-record]').dataset.liveRecord),'run-0');
  assert.equal(await records.first().getAttribute('aria-expanded'),'true');assert.equal(await page.locator('.ila-turn[open]').count(),1);
  assert.equal(await page.locator('.ila-cost').getAttribute('open'),null);assert.equal(await page.locator('.ila-audio audio').count(),2);
  assert.equal(await page.locator('[data-live-detail] img').count(),0);assert.match(await page.locator('[data-live-detail]').innerHTML(),/&lt;img/);
  await page.screenshot({path:path.join(output,'desktop-detail.png'),fullPage:true});
  assert.equal(await page.locator('.ila-full-recording').getAttribute('open'),null);
  assert.equal(await page.locator('[data-turn-listen]').count(),2);
  assert.match(await page.locator('.ila-turn').nth(2).innerText(),/기록|질문/);
  await page.evaluate(()=>{window.turnPlaybackRequests=[];const original=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){if(this.hasAttribute('data-turn-audio-source'))turnPlaybackRequests.push({time:this.currentTime,ready:this.readyState,seeking:this.seeking});return original.call(this);};});
  await page.evaluate(()=>{window.recordingRanges=[];const original=window.fetch;window.fetch=(url,options)=>{if(String(url).includes('/sample-'))recordingRanges.push({url,range:options?.headers?.Range});return original(url,options);};});
  await page.locator('[data-turn-listen="0"]').click();
  await page.waitForFunction(()=>{const a=document.querySelector('[data-turn-audio-source]');return a&&!a.paused&&a.currentTime>=0&&a.currentTime<2;});
  assert.equal(await page.evaluate(()=>turnPlaybackRequests[0].ready>=2&&!turnPlaybackRequests[0].seeking&&Math.abs(turnPlaybackRequests[0].time)<.08),true,'Audio must be positioned and buffered before play is requested');
  const audible=await page.evaluate(async()=>{
   const player=document.querySelector('[data-turn-audio-source]'),context=new AudioContext();
   try{const buffer=await context.decodeAudioData(await(await fetch(player.src)).arrayBuffer()),data=buffer.getChannelData(0);return {question:data.slice(0,data.length/4).some(value=>Math.abs(value)>.01),answer:data.slice(data.length*3/4).some(value=>Math.abs(value)>.01),duration:buffer.duration};}finally{await context.close();}
  });
  assert.equal(audible.question,true,'The question must be audible while the original student channel is silent');assert.equal(audible.answer,true,'The student answer must remain audible after the question');assert.equal(audible.duration,2);
  assert.deepEqual(await page.evaluate(()=>recordingRanges.map(request=>request.range)),['bytes=144044-240043','bytes=144044-240043']);
  await page.locator('[data-turn-listen="0"]').click();assert.equal(await page.locator('[data-turn-audio-source]').evaluate(a=>a.paused),true);
  await page.locator('[data-turn-seek="0"]').evaluate(input=>{input.value='0.7';input.dispatchEvent(new Event('input',{bubbles:true}));});
  await page.waitForFunction(()=>!document.querySelector('[data-turn-audio-source]').seeking);
  assert.match(await page.locator('[data-turn-listen="0"]').innerText(),/이어서 듣기/);
  await page.locator('[data-turn-restart="0"]').click();await page.waitForFunction(()=>!document.querySelector('[data-turn-audio-source]').paused);
  assert.equal(await page.evaluate(()=>Math.abs(turnPlaybackRequests.at(-1).time)<.08),true,'Restart must not resume at the previous position');
  await page.locator('[data-turn-context="0"]').click();await page.waitForFunction(()=>!document.querySelector('[data-turn-audio-source]').paused);
  assert.equal(await page.evaluate(()=>Math.abs(turnPlaybackRequests.at(-1).time)<.08),true,'Context playback must include the two seconds before the marker');
  assert.deepEqual(await page.evaluate(()=>recordingRanges.slice(-2).map(request=>request.range)),['bytes=48044-240043','bytes=48044-240043']);
  assert.equal(await page.locator('[data-turn-seek="0"]').getAttribute('max'),'4');
  await page.locator('[data-turn-restart="0"]').click();await page.waitForFunction(()=>!document.querySelector('[data-turn-audio-source]').paused);
  await page.locator('[data-turn-listen="0"]').click();
  await page.locator('[data-turn-speed]').selectOption('1.5');
  await page.locator('[data-turn-listen="0"]').click();
  assert.equal(await page.locator('[data-turn-audio-source]').evaluate(a=>a.playbackRate),1.5);
  await page.locator('[data-turn-seek="0"]').evaluate(input=>{input.value='1.6';input.dispatchEvent(new Event('input',{bubbles:true}));});
  await page.waitForFunction(()=>{const a=document.querySelector('[data-turn-audio-source]');return a.paused&&Math.abs(a.currentTime-2)<.05;},{},{timeout:5000}).catch(async error=>{console.error(await page.evaluate(()=>{const a=document.querySelector('[data-turn-audio-source]');return {time:a.currentTime,paused:a.paused,duration:a.duration,ready:a.readyState,button:document.querySelector('[data-turn-listen="0"]').textContent,status:document.querySelector('[data-turn-audio-status="0"]').textContent};}));throw error;});
  assert.match(await page.locator('[data-turn-listen="0"]').innerText(),/다시 듣기/);
  await page.locator('.ila-turn').nth(1).locator('summary').click();await page.locator('[data-turn-listen="1"]').click();
  await page.waitForFunction(()=>{const a=document.querySelector('[data-turn-audio-source]');return !a.paused&&a.currentTime>=0&&a.currentTime<2;});
  assert.equal(await page.locator('[data-turn-audio-source]').count(),1);
  await page.locator('.ila-turn').nth(2).locator('summary').click();assert.match(await page.locator('.ila-turn').nth(2).innerText(),/구간 정보가 없습니다/);
  await page.locator('.ila-turn').nth(1).locator('summary').click();await page.locator('.ila-turn').nth(2).locator('summary').click();
  assert.equal(await page.locator('[data-turn-audio-source]').evaluate(a=>a.paused),true);
  await page.locator('.ila-cost>summary').click();assert.match(await page.locator('.ila-cost').innerText(),/\$0.048200/);
  await page.evaluate(async()=>{window.oldPlayer=document.querySelector('audio');await oldPlayer.play();});
  assert.equal(await page.evaluate(()=>oldPlayer.paused),false);
  assert.equal(await page.locator('[data-turn-audio-source]').evaluate(a=>a.paused),true);
  await page.locator('[data-live-close]').click();assert.equal(await records.first().evaluate(el=>el===document.activeElement),true);
  assert.equal(await page.evaluate(()=>oldPlayer.paused),true);
  // Filtering affects only the fetched page and makes no additional requests.
  const before=await page.evaluate(()=>calls.length);await page.locator('[name=search]').fill('박지훈');await page.locator('[data-live-filter] button[type=submit]').click();assert.equal(await records.count(),1);assert.equal(await page.evaluate(()=>calls.length),before);
  await page.locator('[data-live-reset]').click();await page.locator('[name=state]').selectOption('interrupted');await page.locator('[data-live-filter] button[type=submit]').click();assert.equal(await records.count(),1);await records.first().click();await page.locator('.ila-notice').waitFor();
  await page.locator('[data-turn-listen="0"]').click();await page.waitForFunction(()=>document.querySelector('[data-turn-audio-source]').readyState>=2);
  assert.equal(await page.locator('[data-turn-seek="0"]').getAttribute('max'),'3');
  await page.locator('[data-live-reset]').click();
  // Older detail responses cannot replace a newer selection or revive a closed view.
  await page.evaluate(()=>delays['run-0']=true);await records.nth(0).click();await records.nth(1).click();await page.locator('.ila-detail-heading h3').filter({hasText:'이서연'}).waitFor();await page.evaluate(()=>resolveDetail());await page.waitForTimeout(50);assert.match(await page.locator('.ila-detail-heading h3').innerText(),/이서연/);
  await page.locator('[data-live-next]').click();await page.locator('.ila-student strong').filter({hasText:'마지막학생'}).waitFor();assert.equal(await page.locator('[data-live-next]').isDisabled(),true);assert.equal(await page.locator('[data-live-detail]').isHidden(),true);
  await page.locator('[data-live-prev]').click();await page.locator('.ila-student strong').filter({hasText:'김민준'}).waitFor();
  await page.evaluate(()=>{failDetail=true;});await records.first().click();await page.locator('[data-live-detail] [role=alert]').waitFor();await page.evaluate(()=>{failDetail=false;delays={};});await records.first().click();await records.first().click();await page.locator('.ila-detail').waitFor();
  for(const width of [1024,768,390,320]){
   await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'No horizontal overflow at '+width);
   if(width===390)await page.screenshot({path:path.join(output,'mobile-detail.png'),fullPage:true});
  }
  await page.evaluate(()=>{failList=true;});await page.locator('[data-live-refresh]').click();await page.locator('[data-live-list] [role=alert]').waitFor();assert.equal(await page.locator('[data-live-detail]').isHidden(),true);
  await page.evaluate(()=>{failList=false;});await page.locator('[data-live-refresh]').click();await records.first().waitFor();
  // Closing a record while a cold source is still loading cannot start audio later.
  await records.first().click();await page.locator('.ila-detail').waitFor();
  let heldAudio;await page.route('**/sample-input.wav',route=>{heldAudio=route;});
  const loadingAudio=page.waitForRequest('**/sample-input.wav');await page.locator('[data-turn-listen="0"]').click();await loadingAudio;
  await page.locator('[data-live-close]').click();await heldAudio.abort().catch(()=>{});await page.unroute('**/sample-input.wav');
  assert.equal(await page.locator('[data-turn-audio-source]').count(),0);
  await page.evaluate(()=>{delays['run-0']=true;});await records.first().click();await page.evaluate(()=>{view.destroy();resolveDetail();});await page.waitForTimeout(50);assert.equal(await page.locator('#host').innerText(),'');
  // Exercise the real parent admin shell and its bubbling submit handler.
  await page.setViewportSize({width:1440,height:1000});
  await page.addStyleTag({url:'/interview-admin-shell.css'});
  await page.evaluate(()=>document.body.classList.add('teacher-interview-mode'));
  await page.route('**/api/interview-live',route=>{
   const body=route.request().postDataJSON();assert.equal(body.action,'admin_list');
   return route.fulfill({json:{ok:true,runs:[{id:'integrated',student_id:'iw_admin_123',student_name:'김관리',state:'completed',recording_state:'pending',created_at:'2026-12-07T00:00:00Z'}],hasMore:false}});
  });
  await page.evaluate(async()=>{
   window.adminCalls=[];const {mountAdmin}=await import('/interview-prep-ui.js');
   window.adminView=await mountAdmin(document.querySelector('#host'),{initialSection:'live',request:async action=>{
    adminCalls.push(action);if(action!=='admin_catalog')throw Error('Unexpected parent request: '+action);
    return {enabled:true,topics:[],categoryCounts:{}};
   }});
  });
  assert.equal(await page.getByRole('heading',{name:'실전 모의면접',exact:true}).count(),1);
  assert.equal(await page.locator('.ip-hero').count(),0);
  await page.locator('[name=search]').fill('김관리');await page.locator('[data-live-filter] button[type=submit]').click();
  assert.equal(await page.locator('[data-live-record]').count(),1);assert.deepEqual(await page.evaluate(()=>adminCalls),['admin_catalog']);
  await page.screenshot({path:path.join(output,'integrated-admin.png'),fullPage:true});
  await page.evaluate(()=>adminView.destroy());
  assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>calls.every(c=>['admin_list','admin_get'].includes(c.action))),true);
  console.log('PASS admin live list/detail, filters, pagination, escaping, errors, request races, teardown and responsive layouts (320–1440px)');
  console.log('Review screenshots: '+output);
 }finally{await browser?.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
