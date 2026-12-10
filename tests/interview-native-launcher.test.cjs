const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {test}=require('node:test');
const code='A'.repeat(43),source=fs.readFileSync('client/interview-native-launcher.js','utf8').replaceAll('export ','');
const settle=()=>new Promise(r=>setImmediate(r));
function harness({userAgent='Android',search='?nativeInterview=1',webkit,request=async()=>({code})}={}){
 const timers=new Map(),nodes=new Map();let n=0;
 const host={innerHTML:'',querySelector(s){if(!nodes.has(s))nodes.set(s,{hidden:false,href:'',listeners:{},setAttribute(){},removeAttribute(k){delete this[k];},addEventListener(k,fn){this.listeners[k]=fn;},removeEventListener(k){delete this.listeners[k];}});return nodes.get(s);},replaceChildren(){this.innerHTML='';}};
 const c={navigator:{userAgent},location:{search},URLSearchParams,webkit,setTimeout(fn,ms){const id=++n;timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);}};vm.createContext(c);vm.runInContext(source,c);
 return {c,host,nodes,timers,mount:()=>c.mountNativeInterview(host,{request})};
}
test('ordinary web and home-screen iOS remain web; installed Android and iOS bridge opt into native',()=>{
 assert.equal(harness({search:''}).c.nativeInterviewPlatform(),null);
 assert.equal(harness({userAgent:'iPhone'}).c.nativeInterviewPlatform(),null);
 assert.equal(harness().c.nativeInterviewPlatform(),'android');
 assert.equal(harness({userAgent:'iPhone',webkit:{messageHandlers:{interviewNative:{}}}}).c.nativeInterviewPlatform(),'ios');
 assert.throws(()=>harness().c.nativeInterviewUrl('x;package=wrong'),/invalid_response/);
});
test('Android handoff is package-bound, expires, and discards its code after user activation',async()=>{
 const h=harness(),view=await h.mount();await settle();const link=h.nodes.get('[data-open]');
 assert.equal(link.hidden,false);assert.equal(link.href,`intent://interview/start?code=${code}#Intent;scheme=ronpark-study;package=com.ronpark.study;end`);
 const expiry=[...h.timers.values()].find(t=>t.ms===55000);assert(expiry);expiry.fn();assert.equal(link.hidden,true);assert(!link.href);
 await h.nodes.get('[data-retry]').listeners.click();link.listeners.click({preventDefault(){assert.fail('Android follows its intent link');}});
 [...h.timers.values()].find(t=>t.ms===0).fn();assert.equal(link.hidden,true);assert(!link.href);view.destroy();assert.equal(h.host.innerHTML,'');
});
test('iOS hands only the one-use code to its native bridge',async()=>{
 let delivered;const h=harness({userAgent:'iPhone',webkit:{messageHandlers:{interviewNative:{postMessage(d){delivered=d;}}}}});
 const view=await h.mount();await settle();let prevented=false;h.nodes.get('[data-open]').listeners.click({preventDefault(){prevented=true;}});
 assert(prevented);assert.equal(JSON.stringify(delivered),JSON.stringify({code}));view.destroy();
});
test('slow launch does not trap navigation and late credentials cannot revive a destroyed view',async()=>{
 let resolve;const h=harness({request:()=>new Promise(r=>resolve=r)}),view=await h.mount();assert(view.canLeave());view.destroy();
 resolve({code});await settle();assert.equal(h.host.innerHTML,'');assert.equal(h.timers.size,0);assert(!h.nodes.get('[data-open]').href);
});

test('native preparation identifies login, access, enrollment and server failures without exposing server details',async()=>{
 for(const [code,expected] of [['unauthorized','로그인이 만료'],['forbidden','이용 권한'],['not_enrolled','수강 등록'],['automation_disabled','서버 연결'],['unexpected_private_detail','잠시 후']]){
  const h=harness({request:async()=>{throw Object.assign(Error('private server detail'),{code});}}),view=await h.mount();await settle();
  assert(h.nodes.get('[data-status]').textContent.includes(expected));assert(!h.nodes.get('[data-status]').textContent.includes('private'));
  assert(h.nodes.get('[data-open]').hidden);assert.equal(h.nodes.get('[data-retry]').hidden,false);view.destroy();
 }
});

test('confirmed iPhone menu opens preparation directly once without rendering a bridge page',async()=>{
 const delivered=[],requests=[];
 const h=harness({userAgent:'iPhone',webkit:{messageHandlers:{interviewNative:{postMessage(d){delivered.push(d);}}}}});
 await h.c.openNativeInterview({request:async(path,body)=>{requests.push([path,body.action]);return {code};}});
 assert.deepEqual(requests,[['/api/interview-native','launch']]);
 assert.equal(JSON.stringify(delivered),JSON.stringify([{code}]));assert.equal(h.host.innerHTML,'');
 await assert.rejects(h.c.openNativeInterview({request:async()=>({code:'invalid'})}),/invalid_response/);
 assert.equal(delivered.length,1);
});
test('new Android starts carry explicit consent while records do not and late replies cannot navigate',async()=>{
 const h=harness(),urls=[];h.c.location.assign=url=>urls.push(url);h.c.__ronparkAndroidNativePackage='com.ronpark.study.nativebeta';
 await assert.rejects(h.c.openNativeInterview({platform:'android',request:async()=>({code})}),/invalid_request/);
 await h.c.openNativeInterview({platform:'android',aiDataConsent:true,request:async()=>({code})});assert.match(urls[0],/aiDataConsent=true#Intent;scheme=ronpark-study;package=com\.ronpark\.study\.nativebeta;end$/);
 await h.c.openNativeInterview({platform:'android',entry:'records',request:async()=>({code})});assert.match(urls[1],/entry=records#/);assert(!urls[1].includes('aiDataConsent'));
 await h.c.openNativeInterview({platform:'android',aiDataConsent:true,active:()=>false,request:async()=>({code})});assert.equal(urls.length,2);
 for(const options of [{packageName:'evil.app'},{entry:'records',aiDataConsent:true},{aiDataConsent:'true'},{entry:'skip'}])assert.throws(()=>h.c.nativeInterviewUrl(code,options));
});
