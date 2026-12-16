'use strict';
// Real handlers, SQL and persistent browser profile; synthetic local accounts only.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const {createDb}=require('./helpers/interview-db.cjs');
const {createHandler}=require('../api/interview-auth');
const webAuth=require('../lib/interview-web-auth');
(async()=>{
 const {db,invoke}=await createDb();
 let context,server,origin,unavailable=false;
 const root=process.cwd(),profile=path.join(root,'.tmp','interview-session-'+require('node:crypto').randomUUID());
 try{
  await db.exec(fs.readFileSync('supabase/migrations/20261130051058_interview_persistent_sessions.sql','utf8'));
  await db.query("update students set password_hash=$1 where id='ip-a'",[webAuth.hash('local-fixture-password')]);
  const handler=createHandler({getConfig:()=>({enabled:true,origin,clientId:'local-fixture-kakao'}),invoke:(action,body)=>invoke(action,{type:'server'},body)});
  server=http.createServer(async(req,res)=>{
   try{
    const url=new URL(req.url,'http://local');
    if(url.pathname==='/api/interview-auth'){
     res.setHeader('Content-Type','application/json');
     res.status=n=>{res.statusCode=n;return res;};res.json=data=>res.end(JSON.stringify(data));
     if(unavailable&&url.searchParams.get('action')==='session'){
      res.setHeader('Cache-Control','no-store');return res.status(503).json({ok:false,error:'interview_unavailable'});
     }
     return await handler(req,res);
    }
    if(url.pathname.startsWith('/api/')){res.statusCode=404;return res.end();}
    const file=path.resolve(root,'.'+(url.pathname==='/interview'?'/interview.html':url.pathname));
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end();}
    const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'};
    res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));
   }catch(error){res.statusCode=500;res.end('local-fixture-error');}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
  const open=async()=>{
   context=await chromium.launchPersistentContext(profile,{headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||'C:/Program Files/Google/Chrome/Application/chrome.exe',viewport:{width:390,height:844},serviceWorkers:'block'});
   await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
   return context.pages()[0]||await context.newPage();
  };
  const cookie=async()=>(await context.cookies(origin+'/api/interview-auth')).find(c=>c.name===webAuth.COOKIE);
  let page=await open();
  await page.goto(origin+'/interview?app=1');await page.locator('[data-kakao="login"]').waitFor();
  const loggedIn=await page.evaluate(async()=>{
   const r=await fetch('/api/interview-auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'legacy_login',intent:'login',studentId:'ip-a',password:'local-fixture-password'})});return r.ok;
  });
  assert(loggedIn);await page.reload();await page.locator('[data-logout]').waitFor();
  const original=await cookie();assert(original);assert(original.httpOnly);assert.equal(original.sameSite,'Lax');assert.equal(original.path,'/api');
  assert(original.expires>Date.now()/1000+399*86400);
  assert(!(await page.evaluate(()=>document.cookie)).includes(webAuth.COOKIE));
  // Simulate an old cookie near expiry; app entry upgrades it without rotation.
  await context.addCookies([{...original,expires:Date.now()/1000+60}]);
  await page.reload();await page.locator('[data-logout]').waitFor();
  const renewed=await cookie();assert.equal(renewed.value,original.value);assert(renewed.expires>Date.now()/1000+399*86400);
  assert.equal((await db.query("select count(*)::int n from ip_web_sessions where expires_at='infinity'::timestamptz")).rows[0].n,1);
  // Full process restart must preserve the HttpOnly cookie and selected app.
  await context.close();context=null;page=await open();
  await page.goto(origin+'/interview?app=1');await page.locator('[data-logout]').waitFor();
  assert.equal((await cookie()).value,original.value);
  assert.equal(await page.evaluate(()=>localStorage.getItem('outing-interview-web-app')),'1');
  // An outage can show retry UI, but must not erase credentials or server state.
  unavailable=true;await page.reload();await page.locator('[data-refresh]').waitFor();
  assert.equal((await cookie()).value,original.value);
  unavailable=false;await page.locator('[data-refresh]').click();await page.locator('[data-logout]').waitFor();
  await page.locator('[data-logout]').click();await page.waitForURL(url=>url.pathname==='/index.html');
  assert.deepEqual(await page.evaluate(()=>[localStorage.getItem('outing-interview-web-app'),sessionStorage.getItem('interview-app-return')]),[null,null]);
  assert.equal(await cookie(),undefined);
  const replay=await fetch(origin+'/api/interview-auth?action=session',{headers:{Cookie:webAuth.COOKIE+'='+original.value}});
  assert.equal((await replay.json()).authenticated,false);assert.equal(replay.headers.get('set-cookie'),null);
  await context.close();context=null;page=await open();
  await page.goto(origin+'/index.html#home');assert.equal(new URL(page.url()).pathname,'/index.html');
  await page.goto(origin+'/interview?app=1');await page.locator('[data-kakao="login"]').waitFor();assert.equal(await cookie(),undefined);
  console.log('PASS persistent Chrome app login: old-cookie upgrade, 400-day renewal, HttpOnly storage, full browser restart, temporary outage recovery, logout and revoked-cookie replay. All requests stayed local.');
 }finally{
  if(context)await context.close();
  if(server)await new Promise(resolve=>server.close(resolve));
  await db.close();
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
