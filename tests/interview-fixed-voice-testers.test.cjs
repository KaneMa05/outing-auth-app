'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),http=require('node:http'),{once}=require('node:events');
const config=require('../interview-fixed-voice-testers.json'),{isFixedVoiceTester}=require('../lib/interview-fixed-voice-testers.cjs'),{isPreviewStudent}=require('../lib/interview-preview-access');
const {createHandler}=require('../api/interview-native'),auth=require('../lib/interview-native-auth'),fixed=require('../lib/interview-fixed-voice.cjs');
const sha=id=>crypto.createHash('sha256').update('interview-preview-v1:'+id).digest('hex');
test('fixed tester audience stays separate from global preview and fails closed on malformed configuration',()=>{
 const previous=config.studentIdHashes;const id='designated-fixed-tester';
 try{config.studentIdHashes=[sha(id)];assert(isFixedVoiceTester(id));assert(!isPreviewStudent(id));assert(!isFixedVoiceTester('ordinary-member'));for(const bad of [[],['*'],[null],null,'not-an-array']){config.studentIdHashes=bad;assert(!isFixedVoiceTester(id));}}
 finally{config.studentIdHashes=previous;}
 assert(isFixedVoiceTester('18120'));assert(isFixedVoiceTester('99001'));
 const fs=require('fs'),file=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_interview_fixed_voice_add_designated_tester.sql')),sql=fs.readFileSync('supabase/migrations/'+file,'utf8');
 for(const hash of config.studentIdHashes)assert(sql.includes(hash),'Server and DB fixed tester lists must agree');
});
test('real native ready exposes fixed selection to its separately registered tester without broadening other students or default mode',async()=>{
 const previous=config.studentIdHashes,id='designated-fixed-tester',secret='n'.repeat(64);config.studentIdHashes=[...previous,sha(id)];
 const handler=createHandler({enabled:true,secret,requireMockAccess:async()=>{},live:{config:{enabled:true,configured:true,transport:'vercel',focused12:true,fixedVoice:true,secret},previewAllowed:()=>false,fixedVoiceAllowed:isFixedVoiceTester,
 invoke:async(action,actor)=>action==='fixed_test_available'?{available:true,testScenario:fixed.metadata()}:action==='list'?{ok:true,runs:[]}:{ok:true,ready:true,totalLimit:10,remainingTotal:10,format:{name:actor.fixedVoiceTest?'mixed15':'focused12'},...(actor.fixedVoiceTest?{testScenario:fixed.metadata()}:{})}}});
 const server=http.createServer((req,res)=>{res.status=n=>{res.statusCode=n;return res;};res.json=value=>res.end(JSON.stringify(value));void handler(req,res);});server.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;
 try{
  async function call(owner,testApp,selected=false){const r=await fetch(origin,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+auth.issue(owner,secret),...(testApp?{'X-Interview-Test-App':'1'}:{})},body:JSON.stringify({action:'command',command:{action:'ready',clientFormat:selected?'mixed15':'focused12',...(selected?{testScenario:fixed.plan.id}:{})}})});return {status:r.status,body:await r.json()};}
  const ready=await call(id,true);assert.equal(ready.status,200);assert.equal(ready.body.availableTestScenarios[0].id,fixed.plan.id);assert.equal(ready.body.format.name,'focused12');
  const selected=await call(id,true,true);assert.equal(selected.body.testScenario.id,fixed.plan.id);assert.equal(selected.body.format.name,'mixed15');
  assert.equal((await call(id,false)).body.availableTestScenarios,undefined);assert.equal((await call('ordinary-member',true)).body.availableTestScenarios,undefined);assert.equal((await call('ordinary-member',true,true)).status,403);
 }finally{config.studentIdHashes=previous;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
