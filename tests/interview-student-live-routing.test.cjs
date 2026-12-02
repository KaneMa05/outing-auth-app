'use strict';
const chooseAI=host=>host.listeners.get('click')({target:{closest:()=>({dataset:{appMock:'ai'},hasAttribute:key=>key==='data-app-mock'})}});
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function element(){const nodes=new Map(),listeners=new Map();return {nodes,listeners,innerHTML:'',style:{},classList:{add(){},toggle(){},contains(){return false;}},querySelector(s){if(!nodes.has(s))nodes.set(s,element());return nodes.get(s);},querySelectorAll(){return [];},replaceWith(){},replaceChildren(){this.innerHTML='';},addEventListener(k,v){listeners.set(k,v);},removeEventListener(k){listeners.delete(k);}};}
for(const mode of ['ai','job','job_questions','personality','personality_questions'])for(const installed of [false,true])test(`ordinary beta routes only job/personality to recording practice (mode=${mode}, installed=${installed})`,async()=>{
 const host=element(),calls=[],imports=[];
 const window={addEventListener(){},removeEventListener(){},scrollTo(){}};
 if(installed)window.webkit={messageHandlers:{interviewNative:{}}};
 const recordingMode=['job','personality'].includes(mode),mounted=[];
 const context={liveQuota:()=>({totalLimit:10,remainingTotal:10}),confirmLiveAttempt:async()=>true,URLSearchParams,AbortController,document:{createElement:element},window,location:{hash:'#interview-prep?tab=mock&mockMode='+mode},history:{replaceState(){},pushState(){}},localStorage:{setItem(){}},loadMode:async url=>{imports.push(url);return {mountPractice:async(_host,options)=>{mounted.push(options.mode);return {canLeave:()=>true,destroy(){}};}};}};
 Object.assign(context,{enrollmentEnded:()=>false,enrollmentNotice:()=>'',watchEnrollment:()=>({destroy(){}})});vm.createContext(context);vm.runInContext(fs.readFileSync('interview-app-ui.js','utf8').replace(/^import .*\r?\n/gm,'').replaceAll('export ','').replace(/await import\(([^)]+)\)/g,'await loadMode($1)'),context);
 const view=await context.mountInterviewApp(host,{account:{id:'beta-owner'},request:async action=>{calls.push(action);return {allowed:false,betaAllowed:true};},aiRequest:async()=>{throw Error('No automatic analysis APIs');}});
 assert.equal(imports.length,recordingMode?1:0);assert.deepEqual(mounted,recordingMode?[mode]:[]);assert.deepEqual(calls,['mock_status','mock_status']);
 if(recordingMode){assert.match(imports[0],/client\/interview-practice\.mjs/);assert.doesNotMatch(imports[0],/pilot/);}
 else{assert.match(host.innerHTML,/ip-app-beta-label/);assert.doesNotMatch(host.querySelector('[data-app-content]').innerHTML,/data-app-mock="ai"|준비 중/);}
 assert.equal(view.canLeave(),true);view.destroy();
});
for(const mode of ['ai','job','personality'])test(`${mode} mounts only its own authenticated student controller`,async()=>{
 const host=element(),calls=[],mounts=[],imports=[];let leave=false,destroyed=0;
 const controller=async(_host,options)=>{mounts.push(options);await options.request('ready');return {canLeave:()=>leave,destroy(){destroyed++;}};};
 // Existing job/personality mounts are synchronous.
 const syncController=(_host,options)=>{mounts.push(options);void options.request('ready');return {canLeave:()=>leave,destroy(){destroyed++;}};};
 const context={liveQuota:()=>({totalLimit:10,remainingTotal:10}),confirmLiveAttempt:async()=>true,URLSearchParams,AbortController,document:{createElement:element},window:{__ronparkMockTestApp:true,addEventListener(){},removeEventListener(){},scrollTo(){}},location:{hash:'#interview-prep?tab=mock&mockMode='+mode},history:{replaceState(){},pushState(){}},localStorage:{getItem(){return null;},setItem(){}},loadMode:async url=>{imports.push(url);return {mountLive:controller,mountJobExam:syncController,mountPersonalityPractice:syncController};}};
 Object.assign(context,{enrollmentEnded:()=>false,enrollmentNotice:()=>'',watchEnrollment:()=>({destroy(){}})});vm.createContext(context);vm.runInContext(fs.readFileSync('interview-app-ui.js','utf8').replace(/^import .*\r?\n/gm,'').replaceAll('export ','').replace(/await import\(([^)]+)\)/g,'await loadMode($1)'),context);
 const view=await context.mountInterviewApp(host,{account:{id:'ip-a'},request:async action=>{calls.push(action);return action==='mock_status'?{allowed:true}:{};},aiRequest:async(url,body)=>{calls.push({url,...body});return body.action==='quota'?{ok:true,totalLimit:10,remainingTotal:10}:{ready:true};}});
 if(mode==='ai'){assert.equal(imports.length,0);await chooseAI(host);}
 const endpoint={ai:'/api/interview-live',job:'/api/interview-job-exam',personality:'/api/interview-personality'}[mode];
 assert.deepEqual(calls.filter(c=>c.action!=='quota'),[...Array(mode==='ai'?3:2).fill('mock_status'),{url:endpoint,action:'ready'}]);assert.equal(imports.length,1);assert.equal(mounts.length,1);assert.equal(view.canLeave(),false);
 const requestCount=calls.length;const click=host.listeners.get('click');await click({target:{closest:()=>({dataset:{appTab:'home'},hasAttribute:()=>false})}});assert.equal(calls.length,requestCount);assert.equal(destroyed,0);
 leave=true;await click({target:{closest:()=>({dataset:{appTab:'my'},hasAttribute:()=>false})}});assert.equal(destroyed,1);assert.equal(calls.at(-1),'bootstrap');view.destroy();
});
for(const offline of [false,true])test(`unapproved account cannot see or deep-link into modes (offline=${offline})`,async()=>{
 const host=element(),imports=[];
 const context={liveQuota:()=>({totalLimit:10,remainingTotal:10}),confirmLiveAttempt:async()=>true,URLSearchParams,AbortController,document:{createElement:element},window:{addEventListener(){},removeEventListener(){},scrollTo(){}},location:{hash:'#interview-prep?tab=mock&mockMode=job'},history:{replaceState(){},pushState(){}},localStorage:{setItem(){}},loadMode:async url=>{imports.push(url);throw Error('must not import');}};
 Object.assign(context,{enrollmentEnded:()=>false,enrollmentNotice:()=>'',watchEnrollment:()=>({destroy(){}})});vm.createContext(context);vm.runInContext(fs.readFileSync('interview-app-ui.js','utf8').replace(/^import .*\r?\n/gm,'').replaceAll('export ','').replace(/await import\(([^)]+)\)/g,'await loadMode($1)'),context);
 const view=await context.mountInterviewApp(host,{request:async action=>{if(action==='mock_status'){if(offline)throw Error('offline');return {allowed:false};}return {};}});
 assert(!host.innerHTML.includes('data-app-tab="mock"'));assert.equal(imports.length,0);
 await host.listeners.get('click')({target:{closest:()=>({dataset:{appTab:'mock'},hasAttribute:()=>false})}});
 assert.equal(imports.length,0);view.destroy();
});
for(const mode of ['job','personality','ai'])test('test iPhone opens authorized Windows practice: '+mode,async()=>{
 const host=element(),sent=[],imports=[];
 const context={liveQuota:()=>({totalLimit:10,remainingTotal:10}),confirmLiveAttempt:async()=>true,URLSearchParams,AbortController,document:{createElement:element},window:{__ronparkMockTestApp:true,__ronparkPracticeNative:true,__ronparkWindowsPractice:true,webkit:{messageHandlers:{interviewPractice:{postMessage:v=>sent.push(v)}}},addEventListener(){},removeEventListener(){},scrollTo(){}},location:{hash:'#interview-prep?tab=mock&mockMode='+mode},history:{replaceState(){},pushState(){}},localStorage:{setItem(){}},loadMode:async url=>{imports.push(url);throw Error('must not load cloud exam');}};
 Object.assign(context,{enrollmentEnded:()=>false,enrollmentNotice:()=>'',watchEnrollment:()=>({destroy(){}})});vm.createContext(context);vm.runInContext(fs.readFileSync('interview-app-ui.js','utf8').replace(/^import .*\r?\n/gm,'').replaceAll('export ','').replace(/await import\(([^)]+)\)/g,'await loadMode($1)'),context);
 let allowed=true;const view=await context.mountInterviewApp(host,{request:async()=>({allowed})});
 if(['job','personality'].includes(mode)){
  const box=host.querySelector('[data-app-content]');
  assert.match(box.innerHTML,/ip-mock-menu/);assert(!box.innerHTML.includes('data-native-practice'));assert.equal(sent.length,1);
  await host.listeners.get('click')({target:{closest:()=>({dataset:{appMock:mode},hasAttribute:n=>n==='data-app-mock'})}});
  assert.equal(sent.length,2);assert.equal(sent[1].mode,mode);assert.match(box.innerHTML,/ip-mock-menu/);
  allowed=false;await host.listeners.get('click')({target:{closest:()=>({dataset:{appMock:mode},hasAttribute:n=>n==='data-app-mock'})}});
  assert.equal(sent.length,2);assert.equal(imports.length,0);view.destroy();return;
 }
 const slot=host.querySelector('[data-app-content]').querySelector('[data-mock-mode="'+mode+'"]');
 const button=slot.querySelector('[data-native-practice]');assert.match(slot.innerHTML,/연습 시작/);
 await button.onclick({currentTarget:button});assert.equal(sent[0].mode,mode);assert.equal(imports.length,0);
 allowed=false;await button.onclick({currentTarget:button});assert.equal(sent.length,1);view.destroy();
});

for(const mode of ['job','personality','ai'])test('OpenAI test iPhone routes only the selected mode to its authenticated API: '+mode,async()=>{
 const host=element(),calls=[],mounts=[],imports=[];
 const native=async(_host,options)=>{mounts.push('native-live');assert.equal(options.platform,'ios');await options.request('/api/interview-native',{action:'launch'});return {canLeave:()=>true,destroy(){}};};
 const exam=(_host,options)=>{mounts.push('recorded-answer');void options.request('status');return {canLeave:()=>true,destroy(){}};};
 const context={liveQuota:()=>({totalLimit:10,remainingTotal:10}),confirmLiveAttempt:async()=>true,URLSearchParams,AbortController,document:{createElement:element},window:{__ronparkMockTestApp:true,__ronparkOpenAIPractice:true,__ronparkPracticeNative:true,__ronparkWindowsPractice:true,webkit:{messageHandlers:{interviewNative:{postMessage:v=>calls.push({nativeLaunch:v.code})},interviewPractice:{postMessage:v=>calls.push({nativePractice:v.mode})}}},addEventListener(){},removeEventListener(){},scrollTo(){}},location:{hash:'#interview-prep?tab=mock&mockMode='+mode},history:{replaceState(){},pushState(){}},localStorage:{setItem(){}},loadMode:async url=>{imports.push(url);return {openNativeInterview:options=>native(null,options),mountNativeInterview:native,mountJobExam:exam,mountPersonalityPractice:exam,mountLive:()=>{throw Error('native AI must use its handoff');}};}};
 Object.assign(context,{enrollmentEnded:()=>false,enrollmentNotice:()=>'',watchEnrollment:()=>({destroy(){}})});vm.createContext(context);vm.runInContext(fs.readFileSync('interview-app-ui.js','utf8').replace(/^import .*\r?\n/gm,'').replaceAll('export ','').replace(/await import\(([^)]+)\)/g,'await loadMode($1)'),context);
 const view=await context.mountInterviewApp(host,{account:{id:'ip-a'},request:async()=>({allowed:true}),aiRequest:async(url,body)=>{calls.push({url,...body});return body.action==='quota'?{ok:true,totalLimit:10,remainingTotal:10}:{ok:true,code:'a'.repeat(43)};}});
 if(mode==='ai'){assert.equal(imports.length,0);await chooseAI(host);}
 if(['job','personality'].includes(mode)){
  assert.match(host.querySelector('[data-app-content]').innerHTML,/ip-mock-menu/);
  assert.deepEqual(calls,[{nativePractice:mode}]);assert.equal(imports.length,0);
 }else{
  assert.equal(imports.length,1);assert.match(host.querySelector('[data-app-content]').innerHTML,/ip-mock-menu/);
  assert.deepEqual(calls.filter(c=>c.action!=='quota'),[{url:'/api/interview-native',action:'launch'}]);
 }

 view.destroy();
});

for(const mode of ['job','personality'])test('test-app question menu mounts beta practice only: '+mode,async()=>{
 const host=element(),imports=[],calls=[];
 const context={liveQuota:()=>({totalLimit:10,remainingTotal:10}),confirmLiveAttempt:async()=>true,URLSearchParams,AbortController,document:{createElement:element},window:{__ronparkMockTestApp:true,addEventListener(){},removeEventListener(){},scrollTo(){}},location:{hash:'#interview-prep?tab=mock&mockMode='+mode+'_questions'},history:{replaceState(){},pushState(){}},localStorage:{setItem(){}},loadMode:async url=>{imports.push(url);return {mountPracticePilot:async(_host,options)=>{assert.equal(options.mode,mode);assert.equal(options.accountId,'ip-a');await options.request('/api/interview-prep',{action:'practice_bootstrap',mode,pilot:true});return {canLeave:()=>true,destroy(){}};}};}};
 Object.assign(context,{enrollmentEnded:()=>false,enrollmentNotice:()=>'',watchEnrollment:()=>({destroy(){}})});vm.createContext(context);vm.runInContext(fs.readFileSync('interview-app-ui.js','utf8').replace(/^import .*\r?\n/gm,'').replaceAll('export ','').replace(/await import\(([^)]+)\)/g,'await loadMode($1)'),context);
 const view=await context.mountInterviewApp(host,{account:{id:'ip-a'},request:async()=>({allowed:true}),aiRequest:async(url,body)=>{calls.push({url,...body});return {ok:true};}});
 assert.equal(imports.length,1);assert(imports[0].includes('practice-pilot'));assert.equal(calls[0].action,'practice_bootstrap');assert.equal(calls[0].pilot,true);view.destroy();
});
for(const mode of ['job_questions','personality_questions'])test('unapproved accounts cannot deep-link into new question menus: '+mode,async()=>{
 const host=element();let imported=false;
 const context={liveQuota:()=>({totalLimit:10,remainingTotal:10}),confirmLiveAttempt:async()=>true,URLSearchParams,AbortController,document:{createElement:element},window:{addEventListener(){},removeEventListener(){},scrollTo(){}},location:{hash:'#interview-prep?tab=mock&mockMode='+mode},history:{replaceState(){},pushState(){}},localStorage:{setItem(){}},loadMode:async()=>{imported=true;throw Error('must not load');}};
 Object.assign(context,{enrollmentEnded:()=>false,enrollmentNotice:()=>'',watchEnrollment:()=>({destroy(){}})});vm.createContext(context);vm.runInContext(fs.readFileSync('interview-app-ui.js','utf8').replace(/^import .*\r?\n/gm,'').replaceAll('export ','').replace(/await import\(([^)]+)\)/g,'await loadMode($1)'),context);
 const view=await context.mountInterviewApp(host,{request:async action=>action==='mock_status'?{allowed:false}:{}});assert.equal(imported,false);assert(!host.innerHTML.includes('data-app-tab="mock"'));view.destroy();
});
