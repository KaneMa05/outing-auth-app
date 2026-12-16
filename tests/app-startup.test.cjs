const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=file=>fs.readFileSync(file,'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test('only the new Android binary enables native Live and preserves capability through same-tab login',()=>{
 function load({search='',ua='Android',origin='https://outing-auth-app.vercel.app',page='student',session=new Map()}={}){
  const window={matchMedia:()=>({matches:false})};
  vm.runInNewContext(read('app-startup.js'),{window,navigator:{userAgent:ua},URLSearchParams,location:{search,origin},sessionStorage:{getItem:key=>session.get(key),setItem:(key,value)=>session.set(key,value),removeItem:key=>session.delete(key)},document:{currentScript:{dataset:{startupPage:page}},referrer:''}});
  return {window,session};
 }
 const first=load({search:'?nativeInterview=2&nativePracticePackage=com.ronpark.study.nativebeta'});assert.equal(first.window.__ronparkAndroidInterviewNative,true);assert.equal(first.window.__ronparkConsentInQuota,true);assert.equal(first.window.__ronparkAndroidNativePackage,'com.ronpark.study.nativebeta');
 assert.equal(load({session:first.session}).window.__ronparkAndroidInterviewNative,true);
 assert.equal(load({search:'?nativeInterview=1',session:first.session}).window.__ronparkAndroidInterviewNative,undefined);
 for(const options of [{search:'?nativeInterview=1'},{search:'?nativeInterview=2',ua:'iPhone'},{search:'?nativeInterview=2',origin:'https://untrusted.test'},{search:'?nativeInterview=2',page:'teacher'}])assert.equal(load(options).window.__ronparkAndroidInterviewNative,undefined);
 assert.equal(load({search:'?nativeInterview=2&nativePracticePackage=evil.app'}).window.__ronparkAndroidNativePackage,'com.ronpark.study');
});
test('installed apps restore the remembered interview before student initialization and keep the cover until navigation',()=>{
 const scenarios=[
  {remembered:true,redirect:true},
  {remembered:true,studentEntry:true,redirect:false},
  {remembered:true,page:'teacher',redirect:false},
  {remembered:true,standalone:false,redirect:false},
  {remembered:false,redirect:false},
  {remembered:false,returning:true,redirect:true},
  {brokenStorage:true,returning:true,redirect:true},
  {brokenStorage:true,redirect:false},
 ];
 for(const options of scenarios){
  const storage=new Map(options.remembered?[['outing-interview-web-app','1']]:[]),session=new Map(options.returning?[['interview-app-return','1']]:[]);
  const classes=new Set(),redirects=[],frames=[],theme={setAttribute(_key,value){this.value=value;}};
  const context=vm.createContext({navigator:{standalone:options.standalone??true},URLSearchParams,
   location:{search:options.studentEntry?'?entry=student':'',replace:url=>redirects.push(url)},
   localStorage:{getItem:key=>{if(options.brokenStorage)throw Error('storage denied');return storage.get(key);},removeItem:key=>storage.delete(key)},
   sessionStorage:{getItem:key=>session.get(key),removeItem:key=>session.delete(key)},requestAnimationFrame:fn=>frames.push(fn),
   window:{matchMedia:()=>({matches:false}),setTimeout(){},clearTimeout(){}},
   fetch:()=>assert.fail('App selection must not wait for authentication or student reads'),
   document:{currentScript:{dataset:{startupPage:options.page||'student'}},referrer:'',documentElement:{classList:{add:(...xs)=>xs.forEach(x=>classes.add(x))}},
    querySelector:()=>theme,addEventListener(){}}
  });
  vm.runInContext(read('app-startup.js'),context);
  assert.deepEqual(redirects,options.redirect?['/interview?app=1']:[]);
  if(options.redirect){
   assert(classes.has('app-starting-interview'));assert.equal(theme.value,'#050f1c');
   context.window.__appStartup.finish();assert.equal(frames.length,0,'Student readiness must not expose the wrong app during redirect');
   if(options.remembered)assert.equal(storage.get('outing-interview-web-app'),'1');
  }
  if(options.studentEntry){assert.equal(storage.has('outing-interview-web-app'),false);assert.equal(session.size,0);}
 }
});

test('only the installed iOS lecture screen restores dark full-screen edges and resets on account changes',()=>{
 for(const [category,standalone,ua,page,native] of [
  ['lecture',true,'iPhone','student',false],['offline',true,'iPhone','student',false],
  ['online_managed',true,'iPhone','student',false],['lecture',false,'iPhone','student',false],
  ['lecture',true,'Android','student',false],['lecture',true,'iPhone','teacher',false],
  ['lecture',true,'iPhone','student',true],
 ]){
  const classes=new Set();const metas=Object.fromEntries([['viewport','width=device-width, initial-scale=1'],['apple-mobile-web-app-status-bar-style','default'],['theme-color','#f3f7fb']].map(([name,value])=>[name,{value,getAttribute(){return this.value;},setAttribute(_,next){this.value=next;}}]));
  const saved={settings:{studentAuthId:'20001',studentProfiles:{'20001':{passwordHash:'test',deviceToken:'test'}}},students:[{id:'20001',studentCategory:category}]};
  const context=vm.createContext({navigator:{standalone,userAgent:ua},URLSearchParams,location:{search:''},sessionStorage:{getItem(){}},localStorage:{getItem:()=>JSON.stringify(saved)},
   window:{webkit:native?{messageHandlers:{interviewNative:{}}}:undefined,matchMedia:()=>({matches:standalone}),setTimeout(){},clearTimeout(){}},
   document:{currentScript:{dataset:{startupPage:page}},referrer:'',documentElement:{classList:{add:x=>classes.add(x),toggle:(x,on)=>on?classes.add(x):classes.delete(x)}},
    querySelector:s=>metas[s.match(/name="([^"]+)"/)?.[1]],addEventListener(){}}});
  vm.runInContext(read('app-startup.js'),context);
  const expected=category==='lecture'&&standalone&&ua==='iPhone'&&page==='student'&&!native;
  assert.equal(classes.has('student-lecture-ios-standalone'),expected);
  assert.equal(metas.viewport.value.includes('viewport-fit=cover'),expected);
  assert.equal(metas['apple-mobile-web-app-status-bar-style'].value,expected?'black-translucent':'default');
  if(expected){context.window.__studentViewport.update('offline');assert.equal(metas.viewport.value,'width=device-width, initial-scale=1');assert.equal(metas['theme-color'].value,'#f3f7fb');assert.equal(classes.has('student-lecture-ios-standalone'),false);}
 }
});
test('native iOS extends only lecture tabs and uses the latest safe-area reply',async()=>{
 const classes=new Set(),style=new Map(),messages=[],listeners=new Map();
 const initial='width=device-width, initial-scale=1';
 const viewport={value:initial,getAttribute(){return this.value;},setAttribute(_,value){this.value=value;}};
 let interview=false;
 const context=vm.createContext({
  navigator:{standalone:true,userAgent:'iPhone'},URLSearchParams,location:{search:''},
  sessionStorage:{getItem(){}},localStorage:{getItem(){}},
  window:{webkit:{messageHandlers:{interviewNative:{},studentFooterLayout:{postMessage(extend){
   const reply=deferred();messages.push({extend,reply});return reply.promise;
  }}}},matchMedia:()=>({matches:false}),setTimeout(){},addEventListener:(event,fn)=>listeners.set(event,fn)},
  document:{currentScript:{dataset:{startupPage:'student'}},referrer:'',body:{classList:{contains:()=>interview}},
   documentElement:{classList:{add:value=>classes.add(value),toggle:(value,enabled)=>enabled?classes.add(value):classes.delete(value)},
    style:{setProperty:(key,value)=>style.set(key,value),removeProperty:key=>style.delete(key)}},
   querySelector:()=>viewport,addEventListener(){}}
 });
 vm.runInContext(read('app-startup.js'),context);
 const update=category=>context.window.__studentViewport.update(category);
 const extended=()=>classes.has('student-lecture-ios-native-docked');
 update('online_managed');assert.equal(messages.length,0);
 update('lecture');update('lecture');assert.deepEqual(messages.map(m=>m.extend),[true]);
 messages[0].reply.resolve(34);await settle();
 assert(extended());assert.equal(style.get('--ios-native-footer-inset'),'34px');
 assert.equal(viewport.value,initial+', viewport-fit=cover');
 listeners.get('resize')();listeners.get('resize')();
 messages[2].reply.resolve(21);await settle();messages[1].reply.resolve(34);await settle();
 assert.equal(style.get('--ios-native-footer-inset'),'21px');
 interview=true;update('lecture');assert.equal(messages[3].extend,false);
 messages[3].reply.resolve(0);await settle();assert(!extended());assert.equal(viewport.value,initial);
 interview=false;update('lecture');update('offline');
 messages[5].reply.resolve(0);messages[4].reply.resolve(34);await settle();
 assert(!extended());assert.equal(style.size,0);
});
test('interview reserves the native edge only while a tab bar is mounted',async()=>{
 const classes=new Set(),style=new Map(),calls=[];
 const initial='width=device-width, initial-scale=1';
 const viewport={value:initial,getAttribute(){return this.value;},setAttribute(_,value){this.value=value;}};
 let footer=null,ready,observed;
 const host={querySelector(selector){
  assert.equal(selector,'.ip-app-shell:not(.ip-app-practice) > .ip-app-footer');
  return footer;
 }};
 const context=vm.createContext({
  navigator:{standalone:true,userAgent:'iPhone'},URLSearchParams,location:{search:'?app=1'},
  sessionStorage:{getItem(){}},
  MutationObserver:class {constructor(update){observed=update;}observe(target){assert.equal(target,host);}},
  window:{webkit:{messageHandlers:{interviewNative:{},studentFooterLayout:{async postMessage(extend){
   calls.push(extend);return extend?34:0;
  }}}},matchMedia:()=>({matches:false}),setTimeout(){},addEventListener(){}},
  document:{currentScript:{dataset:{startupPage:'interview'}},referrer:'',
   documentElement:{classList:{add:value=>classes.add(value),toggle:(value,enabled)=>enabled?classes.add(value):classes.delete(value)},
    style:{setProperty:(key,value)=>style.set(key,value),removeProperty:key=>style.delete(key)}},
   querySelector:selector=>selector==='meta[name="viewport"]'?viewport:null,
   getElementById:id=>id==='interview-portal'?host:null,
   addEventListener:(event,listener)=>{if(event==='DOMContentLoaded')ready=listener;}}
 });
 vm.runInContext(read('app-startup.js'),context);
 ready();assert.deepEqual(calls,[]);assert.equal(viewport.value,initial);
 footer={};observed();observed();await settle();
 assert.deepEqual(calls,[true]);assert(classes.has('interview-ios-footer-docked'));
 assert.equal(style.get('--ios-native-footer-inset'),'34px');
 assert.equal(viewport.value,initial+', viewport-fit=cover');
 footer=null;observed();await settle();
 assert.deepEqual(calls,[true,false]);assert(!classes.has('interview-ios-footer-docked'));
 assert.equal(viewport.value,initial);assert.equal(style.size,0);
});
function portalHarness(){
 const session=deferred(),home=deferred(),calls=[];
 const box={innerHTML:''},host={innerHTML:'',querySelector:()=>box,addEventListener(){}},actions={innerHTML:'',querySelector:()=>({hidden:false})};
 const context=vm.createContext({URL,URLSearchParams,AbortSignal,navigator:{},location:{search:'?app=1',href:'https://example.test/interview?app=1'},
  sessionStorage:{getItem(){},setItem(){}},localStorage:{setItem(){}},
  window:{__appStartup:{finish(){calls.push('finish');}}},
  document:{referrer:'',body:{classList:{toggle(){}}},querySelector:s=>s==='#interview-portal'?host:s==='#portal-actions'?actions:null,addEventListener(){}},
  fetch:()=>session.promise,
  mountInterviewLogin:(host,options)=>{calls.push(options.retry?'retry':'login');return ()=>{};},
  enrollmentEnded:()=>false,
  loadModule:async()=>({mountInterviewApp:async()=>{calls.push('mount');await home.promise;calls.push('home');return {destroy(){}};}})
 });
 vm.runInContext(read('interview-portal.js').replace(/^import .*\r?\n/gm,'').replace('import(useApp?', 'loadModule(useApp?'),context);
 return {session,home,calls,box};
}
test('startup waits through session AND home reads before a single reveal',async()=>{
 const h=portalHarness();await settle();assert.deepEqual(h.calls,[]);
 h.session.resolve({ok:true,json:async()=>({ok:true,authenticated:true,available:true,account:{ownerId:'test',name:'테스트'}})});
 await settle();assert.deepEqual(h.calls,['mount']);
 h.home.resolve();await settle();assert.deepEqual(h.calls,['mount','home','finish']);
});
test('expired session reveals login directly; network failure reveals retry',async()=>{
 for(const failed of [false,true]){
  const h=portalHarness();
  if(failed)h.session.reject(Error('offline'));
  else h.session.resolve({ok:true,json:async()=>({ok:true,authenticated:false})});
  await settle();assert.deepEqual(h.calls,[failed?'retry':'login','finish']);
 }
});
test('home initialization failure reveals an actionable error instead of a stuck cover',async()=>{
 const h=portalHarness();h.session.resolve({ok:true,json:async()=>({ok:true,authenticated:true,available:true,account:{ownerId:'test'}})});
 await settle();h.home.reject(Error('offline'));await settle();
 assert.deepEqual(h.calls,['mount','finish']);assert.match(h.box.innerHTML,/data-refresh/);
});
test('slow startup keeps the cover and exposes retry; completion fades only once',()=>{
 const classes=new Set(),timers=new Map(),frames=[],retry={hidden:true},message={},overlay={setAttribute(){},remove(){this.removed=true;}};
 let timerId=0,reloads=0,click;
 const context=vm.createContext({URLSearchParams,navigator:{standalone:true},location:{search:'',reload(){reloads++;}},sessionStorage:{getItem(){}},
  requestAnimationFrame:fn=>frames.push(fn),
  window:{matchMedia:()=>({matches:false}),setTimeout:(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id)},
  document:{currentScript:{dataset:{startupPage:'student'}},referrer:'',documentElement:{classList:{add:(...xs)=>xs.forEach(x=>classes.add(x)),remove:(...xs)=>xs.forEach(x=>classes.delete(x))}},
   querySelector:s=>s==='[data-startup-message]'?message:retry,getElementById:()=>overlay,addEventListener:(_,fn)=>click=fn}
 });
 vm.runInContext(read('app-startup.js'),context);
 assert(classes.has('app-starting'));timers.get(1).fn();assert.equal(retry.hidden,false);assert.match(message.textContent,/지연/);assert(classes.has('app-starting'));
 click({target:{closest:()=>retry}});assert.equal(reloads,1);
 context.window.__appStartup.finish();context.window.__appStartup.finish();assert.equal(frames.length,1);
 frames.shift()();frames.shift()();assert(classes.has('app-startup-leaving'));assert.equal(overlay.inert,true);
 [...timers.values()].find(t=>t.ms===240).fn();assert.equal(classes.size,0);assert.equal(overlay.removed,true);
});
test('student shell waits for remote data and pending interview module; ordinary ready view can reveal',()=>{
 let pending=false,finishes=0;
 const app={children:[{}],removeAttribute(){},querySelector:()=>pending?{}:null};
 const context=vm.createContext({qs:()=>app,fallbackMode:true,window:{__studentStartupDataPending:true,__appStartup:{finish(){finishes++;}}}});
 const fn=read('index.html').match(/window\.__studentAppReady = function \(\) \{[\s\S]*?\n        \};/)[0];vm.runInContext(fn,context);
 context.window.__studentAppReady();assert.equal(finishes,0);
 context.window.__studentStartupDataPending=false;pending=true;context.window.__studentAppReady();assert.equal(finishes,0);
 pending=false;context.window.__studentAppReady();assert.equal(finishes,1);
});
