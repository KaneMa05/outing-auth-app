'use strict';
// Disposable local settings and fake identities only; no production requests.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const {createDb}=require('./helpers/interview-db.cjs'),{createHandler}=require('../api/interview-aptitude');
(async()=>{
 const root=path.resolve(__dirname,'..'),out=path.join(root,'output/aptitude-menu');fs.mkdirSync(out,{recursive:true});
 const {db}=await createDb();let browser,server,serverNow='2026-11-27T03:00:00.000Z',failStatus=false;
 try{
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261127083628_interview_aptitude_menu_period.sql'),'utf8'));
  const invoke=async(action,actor,body={})=>{
   if(['list','admin_list'].includes(action))return {ok:true,rounds:[],studentId:'ip-a'};
   if(action==='menu_status'&&failStatus)throw Error('offline');
   return {...(await db.query('select ip_aptitude_menu_service($1,$2::jsonb,$3::jsonb) result',[action,JSON.stringify(actor),JSON.stringify(body)])).rows[0].result,serverNow};
  };
  const handler=createHandler({invoke,authenticateAdmin:async(req,write)=>{if(write&&req.headers['x-qa-read-only'])throw Error('forbidden');return {id:'qa-admin'};},authenticateWeb:async()=>({id:'ip-a'}),authenticateDevice:async()=>null});
  server=http.createServer(async(req,res)=>{
   const pathname=new URL(req.url,'http://local').pathname;
   if(pathname==='/api/interview-aptitude')return handler(req,{setHeader:(...args)=>res.setHeader(...args),status(value){res.statusCode=value;return this;},json(value){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));}});
   if(pathname==='/qa'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/interview-prep.css"><link rel="stylesheet" href="/interview-app.css"><main id="host"></main>');}
   const asset=path.resolve(root,'.'+pathname);
   if(!asset.startsWith(root+path.sep)||!fs.existsSync(asset)||!fs.statSync(asset).isFile()||!['.js','.mjs','.css','.svg','.png'].includes(path.extname(asset))){res.statusCode=404;return res.end();}
   res.setHeader('Content-Type',({'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'})[path.extname(asset)]);res.end(fs.readFileSync(asset));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}}),page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'/qa');
  await page.clock.install({time:new Date(serverNow)});
  const mountAdmin=async canWrite=>page.evaluate(async canWrite=>{
   window.view?.destroy();const {mountAptitude}=await import('/client/interview-aptitude.mjs');window.view=await mountAptitude(document.querySelector('#host'),{admin:true,canWrite});
  },canWrite);
  const mountStudent=async(product='interview_package',tab='home',mockAllowed=false)=>page.evaluate(async({product,tab,mockAllowed})=>{
   window.view?.destroy();history.replaceState(null,'','#interview-prep?tab='+tab);
   const {mountInterviewApp}=await import('/interview-app-ui.js'),{createAptitudeRequest}=await import('/client/interview-aptitude.mjs');
   window.view=await mountInterviewApp(document.querySelector('#host'),{account:{id:'ip-a',name:'기간 확인 수강생',accessProduct:product},onLogout:async()=>{},aptitudeRequest:createAptitudeRequest(),request:async action=>action==='mock_status'?{allowed:mockAllowed}:{notes:[],topics:[],writings:[],profile:null}});
  },{product,tab,mockAllowed});
  const menu=()=>page.locator('.ip-app-footer [data-app-tab=aptitude]');
  // Unconfigured dates hide the menu and normalize an old direct entry to home.
  await mountStudent('interview_package','aptitude');assert.equal(await menu().count(),0);assert.equal(await page.locator('.ip-app-header h1').innerText(),'홈');
  await mountAdmin(true);await page.locator('[name=menuStartsOn]').fill('2026-11-27');await page.locator('[name=menuEndsOn]').fill('2026-11-26');await page.locator('[data-ia-action=menu-save]').click();await page.getByText(/노출 시작일과 종료일을 확인해주세요/).waitFor();
  await page.locator('[name=menuEndsOn]').fill('2026-11-27');await page.locator('[data-ia-action=menu-save]').click();await page.getByText('하단 메뉴 노출 기간을 저장했습니다.',{exact:true}).waitFor();
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(out,'admin-'+width+'.png'),fullPage:true});}
  await mountAdmin(false);assert.equal(await page.locator('[name=menuStartsOn]').inputValue(),'2026-11-27');assert.equal(await page.locator('[name=menuStartsOn]').isDisabled(),true);assert.equal(await page.locator('[data-ia-action=menu-save]').count(),0);
  for(const product of ['interview_package','aptitude_only','interview_only'])for(const width of [390,1280]){
   await page.setViewportSize({width,height:900});await mountStudent(product,product==='aptitude_only'?'aptitude':'home');assert.equal(await menu().count(),product==='interview_only'?0:1);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(out,product+'-'+width+'.png'),fullPage:true});
  }
  // Exact Korea midnight boundaries change only the footer, preserving the live timer.
  serverNow='2026-11-27T14:59:59.000Z';await page.clock.setFixedTime(new Date(serverNow));await mountStudent('aptitude_only','aptitude');
  await page.locator('[data-timer-toggle]').click();await page.locator('[data-timer-state]').filter({hasText:'진행 중'}).waitFor();
  const timerNode=await page.locator('[data-timer-clock]').elementHandle();serverNow='2026-11-27T15:00:00.100Z';await page.clock.setFixedTime(new Date(serverNow));await page.clock.runFor(1100);
  assert.equal(await menu().count(),0);assert.equal(await timerNode.evaluate(node=>node.isConnected),true);assert.match(await page.locator('[data-timer-state]').first().innerText(),/진행 중/);
  await page.screenshot({path:path.join(out,'period-ended-active-timer.png'),fullPage:true});
  await mountStudent('aptitude_only','aptitude');await page.getByRole('heading',{name:'나의 적성 모의고사'}).waitFor();await page.getByText('지금은 적성 모의고사 이용 기간이 아닙니다.').waitFor();assert.equal(await page.locator('[data-app-tab=aptitude]').count(),0);
  serverNow='2026-11-26T14:59:59.000Z';await page.clock.setFixedTime(new Date(serverNow));await mountStudent();assert.equal(await menu().count(),0);
  serverNow='2026-11-26T15:00:00.100Z';await page.clock.setFixedTime(new Date(serverNow));await page.clock.runFor(1100);assert.equal(await menu().count(),1);
  // Reloading configuration updates only the footer while an editor stays mounted.
  await page.evaluate(()=>{document.querySelector('[data-app-content]').insertAdjacentHTML('beforeend','<textarea data-preserved>저장 전 답안</textarea>');});
  await invoke('admin_menu_save',{type:'admin',id:'qa-admin'},{startsOn:null,endsOn:null,revision:1});
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await menu().waitFor({state:'detached'});assert.equal(await page.locator('[data-preserved]').inputValue(),'저장 전 답안');
  await mountAdmin(true);await page.locator('[name=menuStartsOn]').fill('2026-11-27');await page.locator('[name=menuEndsOn]').fill('2026-11-27');await page.locator('[data-ia-action=menu-save]').click();await page.getByText('하단 메뉴 노출 기간을 저장했습니다.',{exact:true}).waitFor();
  await page.locator('[data-ia-action=menu-clear]').click();await page.getByText('노출 기간을 해제했습니다. 하단 메뉴가 숨겨집니다.',{exact:true}).waitFor();assert.equal(await page.locator('[name=menuStartsOn]').inputValue(),'');
  failStatus=true;await mountStudent();assert.equal(await menu().count(),0);await page.getByRole('heading',{name:'나의 면접 준비',exact:true}).waitFor();
  assert.deepEqual(errors,[]);await page.evaluate(()=>view.destroy());
  console.log('PASS: administrator save/read-only/clear, invalid ranges, all products, mobile/desktop, Korea midnight boundaries, live timer/editor preservation, and unavailable status.');
 }finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
