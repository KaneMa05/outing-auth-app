'use strict';
// Real current UI and local synthetic access responses; no production writes.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
(async()=>{
 const root=path.resolve(__dirname,'..'),out=path.join(root,'output/release-integration');fs.mkdirSync(out,{recursive:true});
 const server=http.createServer((req,res)=>{const pathname=new URL(req.url,'http://local').pathname;if(pathname==='/qa'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end('<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/interview-prep.css"><link rel="stylesheet" href="/interview-app.css"><div id="host"></div>');}const file=path.resolve(root,'.'+pathname);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end();}res.setHeader('Content-Type',pathname.endsWith('.css')?'text/css':/\.m?js$/.test(pathname)?'text/javascript':'application/octet-stream');res.end(fs.readFileSync(file));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const page=await browser.newPage({viewport:{width:390,height:844}}),base='http://127.0.0.1:'+server.address().port,errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());await page.goto(base+'/qa');
  const mount=async(id='release-a',product='interview_package')=>page.evaluate(async({id,product})=>{window.view?.destroy();history.replaceState(null,'','#interview-prep?tab=home');const {mountInterviewApp}=await import('/interview-app-ui.js');window.view=await mountInterviewApp(document.querySelector('#host'),{account:{id,name:'검증 수강생',accessProduct:product},aptitudeRequest:async()=>({ok:true,startsOn:null,endsOn:null}),onLogout:async()=>{},request:async action=>action==='mock_status'?{ok:true,allowed:false,betaAllowed:product!=='aptitude_only'}:action==='home'?{ok:true,notices:[{title:'기존 인적성 공지',body:'홈 공지 보존'}]}:{ok:true,member:{track:'공채'},notes:[],topics:[],writings:[],profile:null}});}, {id,product});
  await mount();const mock=page.locator('.ip-app-footer [data-app-tab=mock]');await mock.waitFor();assert.equal(await page.locator('.ip-app-new-dot').count(),1);assert.equal(await page.locator('.ip-app-footer [data-app-tab=aptitude]').count(),0);
  for(const width of [320,390,1280]){await page.setViewportSize({width,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:path.join(out,'beta-new-'+width+'.png'),fullPage:true});}
  await mock.click();await page.locator('.ip-mock-menu').waitFor();assert.equal(await page.locator('.ip-app-new-dot').count(),0);assert.equal(await page.evaluate(()=>localStorage.getItem('outing-interview-mock-seen:release-a')),'1');
  await mount();assert.equal(await page.locator('.ip-app-new-dot').count(),0);await mount('release-b');assert.equal(await page.locator('.ip-app-new-dot').count(),1);
  await page.locator('.ip-app-footer [data-app-tab=my]').click();await page.locator('[data-app-feedback]').waitFor();assert.equal(await page.locator('[data-app-logout]').count(),1);
  await mount('aptitude-user','aptitude_only');await page.getByRole('heading',{name:'나의 적성 모의고사'}).waitFor();await page.getByText('기존 인적성 공지',{exact:true}).waitFor();await page.getByText('지금은 적성 모의고사 이용 기간이 아닙니다.').waitFor();assert.equal(await page.locator('.ip-app-footer [data-app-tab=aptitude]').count(),0);
  assert.deepEqual(errors,[]);await page.evaluate(()=>view.destroy());console.log('PASS integrated release: existing beta access, mock modes, per-account new marker, feedback/logout, aptitude home/notices/hidden menu and 320/390/1280px layout.');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
