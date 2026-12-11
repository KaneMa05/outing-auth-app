const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {test}=require('node:test');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function element(){
 const nodes=new Map(),listeners=new Map();
 return {innerHTML:'',inert:false,style:{},classList:{add(){},toggle(){},contains(){return false;}},listeners,
  querySelector(s){if(!nodes.has(s))nodes.set(s,element());return nodes.get(s);},querySelectorAll(){return [];},
  addEventListener(k,v){listeners.set(k,v);},removeEventListener(k){listeners.delete(k);},replaceChildren(){this.innerHTML='';}};
}
function load(file,extra={}){
 const context={URLSearchParams,AbortController,document:{createElement:element},window:{addEventListener(){},removeEventListener(){},scrollTo(){}},
  enrollmentEnded:access=>['interview','app'].includes(access?.terminationScope),watchEnrollment:()=>({check:async()=>{},destroy(){}}),
  interviewReportBanner:()=>'<button data-interview-reports>면접 질문 작성하기</button>',
  location:{hash:''},history:{replaceState(){},pushState(){}},localStorage:{getItem(){return null;},setItem(){}},mountMyResources:()=>({ready:Promise.resolve(),canLeave:()=>true,destroy(){}}),interviewMyProfile:()=>'<section>수강 정보</section>',...extra};
 vm.createContext(context);
 vm.runInContext(fs.readFileSync(file,'utf8').replace(/^import .*\r?\n/gm,'').replaceAll('export ',''),context);
 return context;
}

test('aptitude-only accounts start at home and only protected tabs show the course notice',async()=>{
 const calls=[],mounted=[],host=element();let canLeave=true,loggedOut=false;
 const c=load('interview-app-ui.js',{mountAptitude:async()=>{mounted.push('aptitude');return {canLeave:()=>canLeave,destroy(){}};},mountWorkspace:()=>{throw Error('Package editor must not mount');}});
 const view=await c.mountInterviewApp(host,{account:{id:'unit',accessProduct:'aptitude_only'},aptitudeRequest:async()=>({startsOn:'2000-01-01',endsOn:'2099-12-31'}),onLogout:async()=>{loggedOut=true;},request:async action=>{calls.push(action);return {allowed:false};}});
 assert.deepEqual(mounted,[]);assert.deepEqual(calls,['mock_status','home']);assert.match(host.innerHTML,/data-app-logout/);assert.match(host.innerHTML,/data-app-tab="mock"/);
 const click=tab=>host.listeners.get('click')({target:{closest:()=>({dataset:{appTab:tab},hasAttribute:()=>false})}});
 await click('aptitude');assert.deepEqual(mounted,['aptitude']);
 calls.length=0;canLeave=false;await click('db');assert.doesNotMatch(host.querySelector('[data-app-content]').innerHTML,/ip-package-required/);
 canLeave=true;
 for(const tab of ['db','writing','mock','my']){
  await click(tab);assert.match(host.querySelector('[data-app-content]').innerHTML,/면접 패키지 또는 면접 단과로 등록 후 이용할 수 있습니다/);
  assert.deepEqual(calls,[]);
 }
 await click('home');assert.deepEqual(calls,['home']);assert.match(host.querySelector('[data-app-content]').innerHTML,/나의 적성 모의고사/);
 assert.doesNotMatch(host.querySelector('[data-app-content]').innerHTML,/data-app-notice="preassignments"/);
 await click('aptitude');assert.equal(mounted.length,2);
 await host.listeners.get('click')({target:{closest:()=>({dataset:{},hasAttribute:key=>key==='data-app-logout'})}});
 assert.equal(loggedOut,true);view.destroy();
});

test('aptitude-only direct links and browser history cannot mount package pages or assignment notices',async()=>{
 for(const tab of ['home&notice=preassignments','db','writing&page=core','mock&mockMode=ai','my','preassignments']){
  const host=element(),events=new Map(),c=load('interview-app-ui.js',{location:{hash:'#interview-prep?tab='+tab},window:{addEventListener:(k,v)=>events.set(k,v),removeEventListener(){},scrollTo(){}}});
  const view=await c.mountInterviewApp(host,{account:{accessProduct:'aptitude_only'},request:async action=>{assert(['mock_status','home'].includes(action));return {allowed:false};}});
  if(tab.startsWith('home'))assert.match(host.querySelector('[data-app-content]').innerHTML,/나의 적성 모의고사/);
  else assert.match(host.querySelector('[data-app-content]').innerHTML,/면접 패키지 또는 면접 단과로 등록 후 이용할 수 있습니다/);
  assert.doesNotMatch(host.querySelector('[data-app-content]').innerHTML,/id="ip-assignment-title"/);
  c.location.hash='#interview-prep?tab=db';await events.get('popstate')();
  assert.match(host.querySelector('[data-app-content]').innerHTML,/ip-package-required/);view.destroy();
 }
});

test('home checks mock access then starts independent reads together; my loads only membership',async()=>{
 const calls=[],pending=new Map(['mock_status','bootstrap','life_get','writing_list'].map(a=>[a,deferred()]));
 const host=element(),c=load('interview-app-ui.js');
 const mounted=c.mountInterviewApp(host,{request:action=>{calls.push(action);return pending.get(action).promise;}});
 assert.deepEqual(calls,['mock_status']);
 pending.get('mock_status').resolve({enabled:false});
 await settle();
 assert.deepEqual(calls,['mock_status','bootstrap','life_get','writing_list']);
 pending.get('bootstrap').resolve({notes:[],topics:[],member:{}});
 pending.get('life_get').resolve({profile:null});pending.get('writing_list').resolve({writings:[]});
 const view=await mounted;
 assert.match(host.querySelector('[data-app-content]').innerHTML,/나의 면접 준비/);
 calls.length=0;
 await host.listeners.get('click')({target:{closest:()=>({dataset:{appTab:'my'},hasAttribute:()=>false})}});
 assert.deepEqual(calls,['bootstrap']);view.destroy();
});

test('editors load directly without an unused bootstrap; unsaved edits still block navigation',async()=>{
 for(const page of ['db','introduction','motivation','public_service']){
  const calls=[];let leave=true;
  const child=request=>({ready:request(page==='db'?'life_get':'writing_list'),canLeave:()=>leave,destroy(){}});
  const host=element(),c=load('interview-workspace.js',{
   mountLife:(host,{request})=>child(request),mountWriting:(host,{request})=>child(request),
   mountInterviewAI:()=>({destroy(){}})
  });
  const view=await c.mountWorkspace(host,{initialPage:page,request:async action=>{calls.push(action);if(action==='bootstrap')throw Error('unnecessary bootstrap');return {};}});
  assert.deepEqual(calls,[page==='db'?'life_get':'writing_list']);assert.equal(view.canLeave(),true);
  leave=false;assert.equal(view.canLeave(),false);view.destroy();
 }
});

function aiHarness(kind='self_intro'){
 const prep=deferred(),previous=deferred(),generated=deferred(),calls=[],locks=[];
 const host=element(),c=load('interview-ai-ui.js',{createInterviewAI:()=>({
  prepare(){calls.push('prepare');return prep.promise;},requests(){calls.push('requests');return previous.promise;},
  generate(){calls.push('generate');return generated.promise;},pause(){},destroy(){}
 })});
 const view=c.mountInterviewAI(host,{kind,onBusy:value=>locks.push(value)});
 return {host,view,prep,previous,generated,calls,locks};
}
test('slow AI reads run concurrently without locking the editor; generation still locks',async()=>{
 const h=aiHarness();assert.deepEqual(h.calls,['prepare','requests']);assert.deepEqual(h.locks,[]);
 h.prep.resolve({enabled:true,dbReady:true,experienceCount:3});h.previous.resolve({requests:[]});await h.view.ready;
 h.host.onclick({target:{closest:()=>({hasAttribute:key=>key==='data-ai-generate',dataset:{}})}});
 assert.deepEqual(h.locks,[true]);assert.equal(h.calls.at(-1),'generate');
 h.generated.resolve({});await settle();assert.deepEqual(h.locks,[true,false]);h.view.destroy();
});
test('AI read failure never locks editing, and late responses cannot restore a destroyed screen',async()=>{
 const failed=aiHarness();failed.prep.reject(Error('offline'));failed.previous.resolve({requests:[]});await failed.view.ready;
 assert.deepEqual(failed.locks,[]);failed.view.destroy();
 const late=aiHarness();late.view.destroy();late.prep.resolve({enabled:false});late.previous.resolve({requests:[]});await late.view.ready;
 assert.equal(late.host.innerHTML,'');assert.deepEqual(late.locks,[]);
});
test('legacy core question selection keeps its edit lock during initial refresh',async()=>{
 const h=aiHarness('core30');assert.deepEqual(h.locks,[true]);
 h.prep.resolve({enabled:false,questions:[]});h.previous.resolve({requests:[]});await h.view.ready;
 assert.deepEqual(h.locks,[true,false]);h.view.destroy();
});
test('all interview functions use the database region without changing other app regions or limits',()=>{
 const config=JSON.parse(fs.readFileSync('vercel.json','utf8'));
 for(const file of fs.readdirSync('api').filter(name=>/^interview-.*\.js$/.test(name)))assert.deepEqual(config.functions['api/'+file].regions,['syd1'],file);
 assert.equal(config.regions,undefined);assert.equal(config.functions['api/interview-preassignments.js'].maxDuration,240);
 assert.equal(config.functions['api/interview-live-socket.js'].maxDuration,800);
});


test('banner opens the assignment article without API reads and home returns to the dashboard',async()=>{
 const calls=[],host=element(),c=load('interview-app-ui.js');
 const view=await c.mountInterviewApp(host,{request:async(action,payload)=>{calls.push(action);if(action==='bootstrap'){assert.equal(payload.includeNotices,true);return {notices:[{title:'관리자 공지',body:'관리자가 수정한 안내'}]};}return {};}});
 const box=host.querySelector('[data-app-content]');
 assert.match(box.innerHTML,/data-app-notice="preassignments"/);
 assert.match(box.innerHTML,/aria-labelledby="ip-app-notices-title"/);
 assert.match(box.innerHTML,/관리자 공지/);
 assert.match(box.innerHTML,/관리자가 수정한 안내/);
 assert.doesNotMatch(box.innerHTML,/ronpark1234|RONPARK1234/);
 assert.equal((box.innerHTML.match(/data-app-notice="preassignments"/g)||[]).length,1);
 assert.doesNotMatch(box.innerHTML,/ip-app-welcome|이어서 작성하기/);
 calls.length=0;
 await host.listeners.get('click')({target:{closest:()=>({dataset:{appNotice:'preassignments'},hasAttribute:()=>false})}});
 assert.deepEqual(calls,[]);
 assert.match(box.innerHTML,/id="ip-assignment-title"/);
 assert.match(box.innerHTML,/핵심 25제 인강 듣고 답변 작성 후 진단받기/);
 await host.listeners.get('click')({target:{closest:()=>({dataset:{appTab:'home'},hasAttribute:()=>false})}});
 assert.deepEqual(calls,['bootstrap','life_get','writing_list']);
 assert.match(box.innerHTML,/data-app-notice="preassignments"/);
 assert.doesNotMatch(box.innerHTML,/id="ip-assignment-title"/);
 view.destroy();
});

test('assignment article can be reopened from its URL without loading student data',async()=>{
 const host=element(),c=load('interview-app-ui.js',{location:{hash:'#interview-prep?tab=home&notice=preassignments'}});
 const view=await c.mountInterviewApp(host,{request:async()=>{throw Error('article must not request student data');}});
 assert.match(host.querySelector('[data-app-content]').innerHTML,/id="ip-assignment-title"/);
 view.destroy();
});

test('DB section changes never open DB sections inside the writing tab',async()=>{
 const mounted=[],host=element();
 const c=load('interview-app-ui.js',{location:{hash:'#interview-prep?tab=db&page=motivation'},mountWorkspace:async(host,options)=>{mounted.push(options);return {canLeave:()=>true,destroy(){}};}});
 const view=await c.mountInterviewApp(host,{request:async()=>({})});
 mounted[0].onPageChange('db','life:experiences');
 await host.listeners.get('click')({target:{closest:()=>({dataset:{appTab:'writing'},hasAttribute:()=>false})}});
 assert.equal(mounted[1].initialPage,'motivation');
 assert.equal(mounted[1].initialArea,'life:experiences');
 view.destroy();
});
