'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});let checks=0;const check=(a,b)=>{assert.deepEqual(a,b);checks++;};
 try{for(const version of ['2','1']){
  const page=await browser.newPage({viewport:{width:360,height:740},userAgent:'Mozilla/5.0 (Linux; Android 9; SM-G950N) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36'}),api=[];
  await page.route('**/*',async route=>{const url=new URL(route.request().url());if(url.origin!=='https://outing-auth-app.vercel.app')throw Error('No external requests permitted');
   if(url.pathname==='/qa')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><body><main id="host"></main><script src="/app-startup.js" data-startup-page="interview"></script></body></html>'});
   if(url.pathname.startsWith('/api/')){const body=route.request().postDataJSON();api.push({path:url.pathname,action:body.action,mode:body.mode,marker:route.request().headers()['x-interview-live-app']});if(!['quota','launch'].includes(body.action))throw Error('Paid/write action forbidden');return route.fulfill({json:body.action==='quota'?{ok:true,totalLimit:10,remainingTotal:5}:{ok:true,code:'a'.repeat(43)}});}
   const file=path.resolve('.'+url.pathname);if(!file.startsWith(process.cwd()+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});let source=fs.readFileSync(file,'utf8');
   // Simulate only the final native intent; do not ask desktop Chrome to launch an Android app.
   if(['interview-native-launcher.js','interview-native-practice-launcher.mjs'].includes(path.basename(file)))source=source.replaceAll('location.assign(url)','window.syntheticNativeIntents.push(url)');
   return route.fulfill({contentType:/\.m?js$/.test(file)?'text/javascript':file.endsWith('.css')?'text/css':'text/plain',body:source});
  });
  await page.goto('https://outing-auth-app.vercel.app/qa?app=1&nativeInterview='+version+'#interview-prep?tab=mock&mockMode=ai');
  await page.evaluate(async()=>{window.syntheticNativeIntents=[];window.allowed=true;const {mountInterviewApp}=await import('/interview-app-ui.js');window.mount=async()=>{window.view?.destroy();location.hash='#interview-prep?tab=mock';window.view=await mountInterviewApp(document.querySelector('#host'),{account:{id:'synthetic-public-owner',accessProduct:'interview_package'},request:async()=>({ok:true,betaAllowed:true,productionLiveAllowed:allowed,liveAllowed:false})});};await mount();window.__appStartup?.finish();});
  check(await page.locator('[data-app-mock="ai"]').count(),version==='2'?1:0);
  if(version==='1'){check(api.filter(row=>row.action==='launch').length,0);await page.close();continue;}
  check(await page.evaluate(()=>window.__ronparkAndroidInterviewNative),true);check(api.filter(row=>row.action==='quota').every(row=>row.marker==='1'),true);
  await page.locator('[data-app-mock="ai"]').click();await page.locator('dialog').waitFor();check(await page.locator('[data-live-proceed]').isDisabled(),true);await page.getByRole('button',{name:'닫기',exact:true}).click();check(api.filter(row=>row.action==='launch').length,0);
  await page.locator('[data-app-mock="ai"]').click();await page.locator('[data-live-analysis-consent]').check();await page.locator('[data-live-proceed]').click();await page.waitForFunction(()=>syntheticNativeIntents.length===1);
  check(await page.evaluate(()=>syntheticNativeIntents[0].includes('&aiDataConsent=true#Intent;scheme=ronpark-study;package=com.ronpark.study;end')),true);check(api.find(row=>row.path==='/api/interview-native').marker,'1');
  for(const mode of ['job','personality']){await page.locator('[data-app-mock="'+mode+'"]').click();await page.waitForFunction(n=>syntheticNativeIntents.length===n,mode==='job'?2:3);check(await page.locator('[data-native-open]').count(),0);check(await page.evaluate(mode=>syntheticNativeIntents.at(-1).includes('&mode='+mode+'#'),mode),true);check(api.at(-1).mode,mode);}
  await page.locator('[data-app-mock="records"]').first().click();await page.locator('[data-native-records="ai"]').click();await page.waitForFunction(()=>syntheticNativeIntents.length===4);check(await page.evaluate(()=>syntheticNativeIntents.at(-1).includes('&entry=records#')&&!syntheticNativeIntents.at(-1).includes('aiDataConsent')),true);
  await page.locator('[data-native-records="job"]').click();await page.waitForFunction(()=>syntheticNativeIntents.length===5);check(await page.evaluate(()=>syntheticNativeIntents.at(-1).includes('&mode=job&entry=records#')),true);
  check(api.every(row=>['quota','launch'].includes(row.action)),true);
  await page.evaluate(async()=>{allowed=false;await mount();});check(await page.locator('[data-app-mock="ai"]').count(),0);check(await page.locator('[data-app-mock="records"]').count()>0,true);
  await page.close();
 }
 console.log('PASS public Android route: '+checks+' browser assertions; version isolation, paid-course marker, debit-dialog consent, direct practice, owned-record entry and unsupported-track record preservation. Native intents simulated; no paid calls or production requests.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
