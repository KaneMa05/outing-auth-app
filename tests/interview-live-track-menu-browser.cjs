'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const root=process.cwd(),output='/private/tmp/ronpark-appstore-production-validation-20261204/browser';
const html=String.raw`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/interview-prep.css"><link rel="stylesheet" href="/interview-app.css"><body class="ip-portal ip-portal-app"><main id="host"></main><pre id="qa-result" hidden>pending</pre><script type="module">
const results=[],check=(value,name)=>{if(!value)throw Error(name);results.push(name);};
const settle=()=>new Promise(resolve=>setTimeout(resolve,80));
try{
 const {mountInterviewApp}=await import('/interview-app-ui.js');let view;
 async function mount({liveAllowed=false,testApp=true,mode='',legacyStatus=false,production=false,qaAllowed=true,publicAllowed=liveAllowed}={}){
  view?.destroy();localStorage.clear();history.replaceState(null,'','#interview-prep?tab=mock'+(mode?'&mockMode='+mode:''));
  window.__ronparkLiveInterviewNative=production;window.__ronparkBetaPracticeNative=production;window.__ronparkMockTestApp=testApp;window.__ronparkOpenAIPractice=true;window.__ronparkPracticeNative=true;window.__ronparkInterviewRecords=true;
  window.nativeCalls=[];window.apiCalls=[];window.webkit={messageHandlers:{interviewPractice:{postMessage:b=>window.nativeCalls.push(b)},interviewNative:{postMessage:b=>window.nativeCalls.push({...b,live:true})}}};
  view=await mountInterviewApp(document.querySelector('#host'),{account:{id:'local-ui-fixture',accessProduct:'interview_package'},request:async action=>action==='mock_status'?{ok:true,allowed:qaAllowed,betaAllowed:true,...(legacyStatus?{}:{liveAllowed,productionLiveAllowed:publicAllowed,liveUnavailableReason:liveAllowed?null:'track_not_supported'})}:{ok:true},aiRequest:async(url,body)=>{
   window.apiCalls.push({url,...body});if(body.action==='quota')return {ok:true,totalLimit:10,remainingTotal:10,usedTotal:0};
   if(body.action==='launch')return {ok:true,code:'a'.repeat(43)};throw Error('unexpected API request');
  }});await settle();
 }
 await mount();check(document.querySelectorAll('.ip-mock-menu [data-app-mock]').length===2,'기타 retains two practice entries');check(!document.querySelector('[data-app-mock="ai"]'),'기타 hides live entry');check(!!document.querySelector('[data-app-mock="records"]'),'기타 retains record entry');check(window.apiCalls.length===0,'excluded menu does not query quota or launch');
 const forged=document.createElement('button');forged.dataset.appMock='ai';document.querySelector('#host').append(forged);forged.click();await settle();forged.remove();check(window.apiCalls.length===0&&window.nativeCalls.length===0,'forged live click cannot reach popup or native launch');
 for(const mode of ['job','personality']){document.querySelector('[data-app-mock="'+mode+'"]').click();await settle();check(window.nativeCalls.at(-1)?.mode===mode,'기타 can still open '+mode+' practice');}
 document.querySelector('[data-app-mock="records"]').click();await settle();check(!!document.querySelector('[data-server-records="ai"]'),'기타 can open existing server interview history');check(!!document.querySelector('[data-native-records="ai"]'),'기타 retains local video history');
 await mount({mode:'ai'});check(!document.querySelector('[data-mock-mode="ai"]')&&window.nativeCalls.length===0,'saved live route cannot reopen excluded preparation');
 await mount({liveAllowed:true});check(document.querySelectorAll('.ip-mock-menu [data-app-mock]').length===3,'named track retains all three entries');check(!!document.querySelector('[data-app-mock="ai"]'),'named track retains live entry');check(window.apiCalls.filter(x=>x.action==='quota').length===1,'named track retains quota display');
 await mount({legacyStatus:true});check(!!document.querySelector('[data-app-mock="ai"]'),'old status response remains compatible during rollout');
 await mount({testApp:false,liveAllowed:true});const ordinary=document.querySelector('#host').innerHTML;await mount({testApp:false});check(document.querySelector('#host').innerHTML===ordinary,'ordinary app layout stays unchanged');

 await mount({testApp:false,production:true,qaAllowed:false,publicAllowed:true});
 check(!!document.querySelector('[data-app-mock="ai"]'),'production enrollment can see Live without a QA grant');
 check(document.querySelectorAll('.ip-mock-menu [data-app-mock]').length===3,'production keeps both practice entries alongside Live');
 check(!!document.querySelector('[data-app-mock="records"]'),'production keeps record entry');
 check(window.apiCalls.filter(x=>x.action==='quota').length===1,'production displays current allowance');
 document.querySelector('[data-app-mock="ai"]').click();await settle();
 check(!!document.querySelector('dialog[open]'),'production Live requires allowance confirmation');
 const close=[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()==='닫기');check(!!close,'production confirmation has cancel');close.click();await settle();
 check(window.nativeCalls.length===0&&!window.apiCalls.some(x=>x.action==='launch'),'closing production popup does not launch a session');
 await mount({testApp:false,production:true,qaAllowed:false,publicAllowed:false});
 check(!document.querySelector('[data-app-mock="ai"]')&&document.querySelectorAll('.ip-mock-menu [data-app-mock]').length===2,'production 기타 keeps practice but hides Live');
 await mount({testApp:false,production:true,qaAllowed:false,legacyStatus:true});
 check(!document.querySelector('[data-app-mock="ai"]'),'production entry fails closed before the new server capability exists');
 await mount({testApp:true,production:false,qaAllowed:false,liveAllowed:false,publicAllowed:true});
 check(!document.querySelector('[data-app-mock="ai"]'),'old internal client still requires the separate QA grant');
 await mount();document.querySelector('#qa-result').textContent=JSON.stringify({passed:true,checks:results});
}catch(error){document.querySelector('#qa-result').textContent=JSON.stringify({passed:false,error:error.message,checks:results});}
</script></body></html>`;
(async()=>{
 fs.mkdirSync(output,{recursive:true});const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/qa'){res.setHeader('Content-Type','text/html');res.end(html);return;}
  const file=path.resolve(root,'.'+pathname);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;res.end();return;}
  res.setHeader('Content-Type',/\.m?js$/.test(file)?'text/javascript':file.endsWith('.css')?'text/css':'application/json');res.end(fs.readFileSync(file));
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';assert(fs.existsSync(chrome),'Local Chrome is required');
  const args=['--headless=new','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check','--user-data-dir='+path.join(output,'profile'),'--window-size=390,844','--virtual-time-budget=10000','--screenshot='+path.join(output,'other-track-menu.png'),'--dump-dom','http://127.0.0.1:'+server.address().port+'/qa'];
  const child=spawn(chrome,args,{stdio:['ignore','pipe','pipe']});let stdout='',stderr='';child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);
  const timeout=setTimeout(()=>child.kill('SIGTERM'),25000),code=await new Promise(resolve=>child.on('close',resolve));clearTimeout(timeout);
  fs.writeFileSync(path.join(output,'dom.html'),stdout);assert.equal(code,0,stderr.slice(-600));
  const match=stdout.match(/<pre id="qa-result" hidden="">([^<]+)<\/pre>/);assert(match,'Missing browser result');const result=JSON.parse(match[1].replaceAll('&quot;','"').replaceAll('&amp;','&'));
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(result,null,2)+'\n');assert(result.passed,result.error);console.log('PASS actual Chrome menu, direct route, native practice, history, named-track and ordinary-app checks: '+result.checks.length);
 }finally{await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
