'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const quota=fs.readFileSync('client/interview-live-quota.js','utf8').replaceAll('export function ','function ');
const adapter=fs.readFileSync('native/android/interview/src/debug/assets/interview-test-portal.js','utf8');
const css=['interview-prep.css','interview-portal.css','interview-app.css'].map(file=>fs.readFileSync(file,'utf8')).join('\n');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});let checks=0;
 const check=(actual,expected)=>{assert.deepEqual(actual,expected);checks++;};
 const output=process.env.OUTPUT_DIRECTORY;if(output)fs.mkdirSync(output,{recursive:true});
 try{for(const canonical of [true,false]){
  const page=await browser.newPage({viewport:{width:360,height:740},userAgent:'Mozilla/5.0 (Linux; Android 9; SM-G950N) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36'});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.request().url()==='https://outing-auth-app.vercel.app/__quota-fixture'?route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><body><button id="menu">실전 모의면접 (AI)</button></body></html>'}):route.abort());
  await page.goto('https://outing-auth-app.vercel.app/__quota-fixture');await page.addStyleTag({content:css});
  await page.evaluate(()=>{window.messages=[];window.externalCalls=0;window.clock=1000;Date.now=()=>window.clock;window.fetch=async()=>{window.externalCalls++;throw Error('No network requests allowed');};window.ronparkTestBridge={postMessage:value=>messages.push(JSON.parse(value))};});
  await page.addScriptTag({content:quota+'\n'+adapter});
  const open=()=>page.evaluate(canonical=>{window.confirmation=confirmLiveAttempt({totalLimit:10,remainingTotal:5},{questionsComplete:true,analysisConsent:canonical});return true;},canonical);
  await open();const dialog=page.locator('dialog.ip-live-confirm'),checkbox=dialog.locator('[data-live-analysis-consent]'),proceed=dialog.locator('[data-live-proceed]'),details=dialog.locator('details');
  await checkbox.waitFor();check(await checkbox.count(),1);check(await checkbox.isChecked(),false);check(await proceed.isDisabled(),true);check(await details.evaluate(node=>node.open),false);
  if(output&&canonical)await page.screenshot({path:path.join(output,'quota-consent-folded-v15.png')});
  await details.locator('summary').click();check(await details.evaluate(node=>node.open),true);check(await details.getByText(/OpenAI/).isVisible(),true);
  check(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth),true);check(await dialog.evaluate(node=>node.getBoundingClientRect().height<=innerHeight),true);
  if(output&&canonical)await page.screenshot({path:path.join(output,'quota-consent-expanded-v15.png')});
  await checkbox.check();check(await proceed.isEnabled(),true);await dialog.getByRole('button',{name:'닫기',exact:true}).click();check(await page.evaluate(()=>confirmation),false);
  await page.evaluate(()=>webkit.messageHandlers.interviewNative.postMessage({code:'a'.repeat(43),aiDataConsent:true}));check(await page.evaluate(()=>messages.at(-1).body.aiDataConsent),undefined);
  await open();await checkbox.waitFor();check(await checkbox.isChecked(),false);await checkbox.check();await proceed.click();check(await page.evaluate(()=>confirmation),true);
  await page.evaluate(()=>{webkit.messageHandlers.interviewNative.postMessage({code:'a'.repeat(43)});webkit.messageHandlers.interviewNative.postMessage({code:'a'.repeat(43)});});check(await page.evaluate(()=>messages.at(-2).body.aiDataConsent),true);check(await page.evaluate(()=>messages.at(-1).body.aiDataConsent),undefined);
  await open();await checkbox.waitFor();await checkbox.check();await proceed.click();await page.evaluate(()=>confirmation);
  await page.evaluate(()=>webkit.messageHandlers.interviewNative.postMessage({code:'a'.repeat(43),entry:'records',aiDataConsent:true}));check(await page.evaluate(()=>messages.at(-1).body.aiDataConsent),undefined);
  await open();await checkbox.waitFor();await checkbox.check();await proceed.click();await page.evaluate(()=>confirmation);await page.evaluate(()=>{clock+=60001;webkit.messageHandlers.interviewNative.postMessage({code:'a'.repeat(43)});});check(await page.evaluate(()=>messages.at(-1).body.aiDataConsent),undefined);
  await open();await checkbox.waitFor();await page.evaluate(()=>document.querySelector('dialog').close('proceed'));await page.evaluate(()=>confirmation);await page.evaluate(()=>webkit.messageHandlers.interviewNative.postMessage({code:'a'.repeat(43)}));check(await page.evaluate(()=>messages.at(-1).body.aiDataConsent),undefined);
  check(await page.evaluate(()=>externalCalls),0);check(errors,[]);await page.close();
 }
 const ordinary=await browser.newPage();await ordinary.setContent('<!doctype html><body>');await ordinary.addScriptTag({content:quota});await ordinary.evaluate(()=>{window.result=confirmLiveAttempt({totalLimit:10,remainingTotal:5});return true;});check(await ordinary.locator('[data-live-analysis-consent]').count(),0);check(await ordinary.locator('[data-live-proceed]').isEnabled(),true);await ordinary.getByRole('button',{name:'닫기',exact:true}).click();check(await ordinary.evaluate(()=>result),false);await ordinary.close();
 console.log('PASS quota consent: '+checks+' browser assertions across canonical dialog and installed-app compatibility adapter; checkbox, disclosure, cancel, reset, one-use handoff, records isolation, expiry and forced-close rejection. Existing clients retain their route. No production requests or paid calls.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
