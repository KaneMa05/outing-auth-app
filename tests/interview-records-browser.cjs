// Synthetic sessions only. Records navigation must never start a paid interview.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
(async()=>{
 const root=path.resolve(__dirname,'..'),output=path.join(root,'.tmp/android-records-browser');fs.mkdirSync(output,{recursive:true});
 const server=http.createServer((req,res)=>{
  const p=new URL(req.url,'http://local').pathname;
  if(p==='/qa'){res.setHeader('Content-Type','text/html');return res.end('<meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/interview-prep.css"><link rel="stylesheet" href="/interview-portal.css"><link rel="stylesheet" href="/interview-app.css"><body class="ip-portal ip-portal-app"><div id="host"></div>');}
  const file=path.resolve(root,'.'+p);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',p.endsWith('.css')?'text/css':/\.m?js$/.test(p)?'text/javascript':'application/octet-stream');res.end(fs.readFileSync(file));
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.goto(`http://127.0.0.1:${server.address().port}/qa`);
  await page.evaluate(async()=>{
   window.calls=[];window.sent=[];window.__ronparkMockTestApp=true;window.__ronparkOpenAIPractice=true;window.__ronparkInterviewRecords=true;
   window.webkit={messageHandlers:{interviewNative:{postMessage:d=>sent.push(['ai',d])},interviewPractice:{postMessage:d=>sent.push(['practice',d])}}};
   const {mountInterviewApp}=await import('/interview-app-ui.js');
   window.view=await mountInterviewApp(document.querySelector('#host'),{account:{id:'fixture'},request:async action=>{calls.push(action);return action==='mock_status'?{allowed:true}:action==='life_get'?{profile:{}}:{notes:[],topics:[],writings:[]};},aiRequest:async(url,body)=>{calls.push([url,body]);if(body.action==='quota')return {ok:true,totalLimit:10,remainingTotal:10};if(body.action==='launch')return {ok:true,code:'a'.repeat(43)};if(['list','get','audio'].includes(body.action)){const archive=url==='/api/interview-practice-records',id=archive?'archive-fixture':'web-fixture';if(body.action==='list')return {ok:true,runs:body.mode==='personality'||url==='/api/interview-personality'?[]:archive?[{id,recorded_at:'2026-12-02T00:00:00Z',track:'공채',field_label:'법규'}]:[{id,question:{prompt:'웹에서 작성한 답변'},state:'completed'}],hasMore:false};if(body.action==='audio')return {ok:true,url:'/fixture.m4a'};return archive?{ok:true,turns:[{number:1,question:'앱에서 답한 질문',answer:'앱 답변',uploaded:true}]}:{ok:true,run:{question:{prompt:'웹에서 작성한 답변'},state:'completed',report:{transcripts:['기존 웹 답변'],keywordResults:[],judgments:[]}},audioUrl:'/fixture.wav'};}throw Error('Records must not request quota, readiness or start');}});
  });
  assert.equal(await page.getByRole('button',{name:'모의면접 기록',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'모의면접 연습하기',exact:true}).count(),0);
  assert.equal(await page.getByRole('heading',{name:'모의면접',exact:true}).count(),0);
  const shortcut=page.getByRole('button',{name:'모의면접 바로가기',exact:true});
  assert.equal(await shortcut.count(),1);
  assert(await page.evaluate(()=>document.querySelector('.ip-app-banner').nextElementSibling.matches('.ip-home-mock')));
  assert.equal(await page.locator('.ip-app-stats,.ip-app-feedback').count(),0);
  for(const width of [320,390,844]){await page.setViewportSize({width,height:844});assert((await shortcut.boundingBox()).height>=44);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));}
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>Promise.allSettled(document.getAnimations().map(a=>a.finished)));await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await page.screenshot({path:path.join(output,'interview-home-mock-shortcut.png'),fullPage:true});
  await shortcut.click();
  await page.getByRole('button',{name:'모의면접 기록',exact:true}).waitFor();
  assert(await page.evaluate(()=>document.querySelector('.ip-mock-menu').nextElementSibling.matches('.ip-mock-records')));
  const geometry = await page.locator('.ip-mock-records').boundingBox();
  assert(geometry.height<=56&&geometry.height>=44, 'Records must remain a compact, tappable row');
  for(const width of [320,390,844]){
   await page.setViewportSize({width,height:844});
   const row=await page.locator('.ip-mock-records').boundingBox();
   assert(row.height<=56&&row.height>=44);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>Promise.allSettled(document.getAnimations().map(a=>a.finished)));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  console.log(JSON.stringify({recordsRowHeight:geometry.height}));
  await page.screenshot({path:process.env.INTERVIEW_RECORDS_SCREENSHOT||path.join(output,'interview-records-menu-compact.png'),fullPage:true});
  await page.evaluate(()=>{calls=[];});
  await page.getByRole('button',{name:'모의면접 기록',exact:true}).click();
  await page.getByRole('heading',{name:'모의면접 기록'}).waitFor();
  assert.equal(await page.locator('[data-native-records]').count(),3);assert.equal(await page.locator('[data-server-records]').count(),3);
  await page.screenshot({path:path.join(output,'interview-records-hub-clean.png'),fullPage:true});
  await page.getByRole('button',{name:'실전 모의면접 기록',exact:true}).click();
  await page.getByRole('button',{name:'직무(전공) 연습 기록',exact:true}).click();
  await page.getByRole('button',{name:'인성 연습 기록',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>sent),[['ai',{code:'a'.repeat(43),entry:'records'}],['practice',{mode:'job',entry:'records'}],['practice',{mode:'personality',entry:'records'}]]);
  assert.deepEqual(await page.evaluate(()=>calls.filter(v=>Array.isArray(v))),[['/api/interview-native',{action:'launch'}]]);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(output,'interview-records-hub.png'),fullPage:true});
  // Installed iPhone shell can read web submissions and uploaded native records with the same login.
  await page.getByRole('button',{name:'직무(전공) 기록',exact:true}).click();
  const archive=page.locator('[data-account-archive]'),submitted=page.locator('[data-account-submitted]');
  await archive.getByRole('button',{name:'질문·답변과 음성 보기'}).click();
  await archive.getByText('앱 답변',{exact:true}).waitFor();
  await archive.getByRole('button',{name:'답변 음성 불러오기'}).click();
  assert.equal(await archive.locator('audio').getAttribute('src'),'/fixture.m4a');
  await submitted.getByRole('button',{name:'질문·답변과 음성 보기'}).click();
  await submitted.getByText('기존 웹 답변',{exact:true}).waitFor();
  assert.equal(await submitted.locator('audio').getAttribute('src'),'/fixture.wav');
  await page.getByRole('button',{name:'인성 기록',exact:true}).click();
  await page.getByRole('heading',{name:'인성 · 계정에 저장된 기록'}).waitFor();
  await page.locator('[data-account-submitted]').getByText('저장된 기록이 없습니다.',{exact:true}).waitFor();
  assert.equal(await page.getByText('기존 웹 답변',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>calls.filter(v=>Array.isArray(v)&&['start','submit','status','questions','quota','ready'].includes(v[1].action)).length),0);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(output,'interview-account-records-verified.png'),fullPage:true});
  await page.getByRole('button',{name:'마이',exact:true}).click();
  await page.getByRole('button',{name:'모의면접 기록',exact:true}).waitFor();
  // Old binaries use the existing authenticated, paged audio history without an unsupported bridge.
  await page.evaluate(()=>{window.__ronparkInterviewRecords=false;});
  await page.route('**/api/interview-live',route=>route.fulfill({json:{ok:true,runs:[],hasMore:false}}));
  await page.evaluate(()=>{view.destroy();location.hash='#interview-prep?tab=mock&mockMode=records';});
  await page.evaluate(async()=>{const {mountInterviewApp}=await import('/interview-app-ui.js');window.view=await mountInterviewApp(document.querySelector('#host'),{request:async()=>({allowed:true})});});
  await page.getByRole('button',{name:'실전 음성 기록',exact:true}).click();
  await page.getByText('저장된 음성 면접 기록이 없습니다.').waitFor();
  assert.equal(await page.evaluate(()=>sent.length),3);
  // Ordinary web and released-app accounts share job/personality records without exposing AI access.
  await page.evaluate(async()=>{
   view.destroy();window.__ronparkMockTestApp=false;window.__ronparkInterviewRecords=false;window.__ronparkPracticeNative=false;
   history.replaceState(null,'','#interview-prep?tab=mock&mockMode=records');
   const {mountInterviewApp}=await import('/interview-app-ui.js');
   window.view=await mountInterviewApp(document.querySelector('#host'),{account:{id:'fixture'},request:async action=>action==='mock_status'?{allowed:false,betaAllowed:true}:{notes:[],topics:[],writings:[]},aiRequest:async(url,body)=>{calls.push([url,body]);if(body.action!=='list')throw Error('Read-only history');return {ok:true,runs:[],hasMore:false};}});
  });
  assert.equal(await page.locator('[data-server-records]').count(),2);
  assert.equal(await page.locator('[data-server-records=ai]').count(),0);
  assert.equal(await page.locator('[data-native-records]').count(),0);
  await page.getByRole('button',{name:'직무(전공) 기록',exact:true}).click();
  await page.locator('[data-account-archive]').getByText('저장된 기록이 없습니다.',{exact:true}).waitFor();
  await page.locator('[data-account-submitted]').getByText('저장된 기록이 없습니다.',{exact:true}).waitFor();
  console.log('PASS home shortcut below banner, removed home stats, mock/my records, native mode isolation, zero start requests, old-binary audio fallback, mobile layout');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
