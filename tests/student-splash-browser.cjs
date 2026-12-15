'use strict';
// Real index.html in an installed-app viewport. Every non-local request is blocked.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
(async()=>{
 const root=process.cwd(),output=path.join(root,'.tmp/student-splash-qa');fs.mkdirSync(output,{recursive:true});
 const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
 const server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://local').pathname;
  const file=path.resolve(root,'.'+name);
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||fs.statSync(file).isDirectory()){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  async function open({standalone=true,app=false,holdRedirect=false,storage={},options={}}={}){
   const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,serviceWorkers:'block',...options});
   await context.addInitScript(({standalone,storage})=>{
    if(standalone)Object.defineProperty(navigator,'standalone',{value:true});
    for(const [key,value] of Object.entries(storage))localStorage.setItem(key,value);
   },{standalone,storage});
   await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==base)return route.abort();
    // Hold the cover that is visible while the interview page is still loading.
    if(holdRedirect&&url.pathname==='/app-startup.js')return route.fulfill({contentType:'text/javascript',body:fs.readFileSync('app-startup.js','utf8').replace("location.replace('/interview?app=1');",'')});
    return !app&&url.pathname.endsWith('.js')&&url.pathname!=='/app-startup.js'?route.abort():route.continue();
   });
   const page=await context.newPage();await page.goto(base+'/index.html',{waitUntil:'commit'});
   await page.locator('#app-startup').waitFor({state:'attached'});await page.waitForTimeout(400);
   return page;
  }
  const seek=(page,ms)=>page.evaluate(ms=>document.getAnimations().forEach(a=>{a.pause();a.currentTime=ms;}),ms);
  const shown=(page,selector)=>page.locator('#app-startup '+selector).isVisible();
  const shot=(page,name)=>page.screenshot({path:path.join(output,name+'.png')});

  let page=await open();
  for(const [ms,name] of [[90,'1-start'],[200,'2-rise'],[900,'3-settled'],[2700,'4-waiting']]){await seek(page,ms);await shot(page,name);}
  assert(await shown(page,'.app-splash-icon'));
  for(const selector of ['.app-startup-mark','.app-startup-spinner','[data-startup-message]','[data-startup-retry]'])assert(!await shown(page,selector),selector);
  await page.evaluate(()=>window.__appStartup.finish());await page.waitForTimeout(700);
  assert.equal(await page.locator('#app-startup').count(),0);await page.context().close();

  // 20 seconds without readiness.
  for(const [name,viewport] of [['5-slow',{width:390,height:844}],['6-slow-landscape',{width:667,height:375}]]){
   const context=await browser.newContext({viewport,serviceWorkers:'block'});await context.addInitScript(()=>{
    Object.defineProperty(navigator,'standalone',{value:true});
    const original=window.setTimeout;window.setTimeout=(fn,ms,...args)=>original(fn,ms===20000?300:ms,...args);
   });
   await context.route('**/*',route=>/\.js$/.test(new URL(route.request().url()).pathname)&&!route.request().url().includes('/app-startup.js')?route.abort():route.continue());
   page=await context.newPage();await page.goto(base+'/index.html',{waitUntil:'commit'});await page.waitForTimeout(1500);
   assert(await shown(page,'[data-startup-retry]'));assert(await shown(page,'[data-startup-message]'));assert(!await shown(page,'.app-splash-line'));
   const message=await page.locator('[data-startup-message]').boundingBox(),retry=await page.locator('[data-startup-retry]').boundingBox();
   assert(message.y+message.height<=retry.y);assert(retry.y+retry.height<=viewport.height);
   await shot(page,name);await context.close();
  }

  const iPhone='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
  const student={id:'901234',studentCategory:'lecture'};
  page=await open({options:{userAgent:iPhone},storage:{ronpark_outing_auth_v2:JSON.stringify({students:[student],settings:{studentAuthId:student.id,studentProfiles:{[student.id]:{passwordHash:'qa',deviceToken:'qa'}}}})}});
  await seek(page,2700);await shot(page,'7-lecture-ios');
  assert.equal(await page.locator('#app-startup').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(11, 39, 70)');await page.context().close();

  page=await open({holdRedirect:true,storage:{'outing-interview-web-app':'1'}});await shot(page,'8-interview-redirect');
  assert(await shown(page,'.app-startup-mark'));assert(await shown(page,'.app-startup-spinner'));assert(await shown(page,'[data-startup-message]'));assert(!await shown(page,'.app-splash-icon'));await page.context().close();

  page=await open({options:{reducedMotion:'reduce'}});
  assert.deepEqual(await page.evaluate(()=>document.getAnimations().map(a=>a.animationName)),['app-splash-fade']);
  assert(await shown(page,'strong'));await page.context().close();

  page=await open({standalone:false});assert(!await page.locator('#app-startup').isVisible());await page.context().close();

  // The complete student bundle still reveals its first view.
  page=await open({app:true});await page.locator('#app-startup').waitFor({state:'detached',timeout:30000});
  assert(await page.locator('#app').isVisible());await shot(page,'9-app-revealed');await page.context().close();
  console.log('student splash browser checks passed');
 }finally{await browser?.close();server.closeAllConnections();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
