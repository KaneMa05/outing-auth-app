const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter,once}=require('node:events');
const {randomUUID}=require('node:crypto');
const {bindSocket}=require('../lib/interview-live-socket'),{issue}=require('../lib/interview-live-ticket');
const {createHandler}=require('../api/interview-native'),nativeAuth=require('../lib/interview-native-auth');
test('a valid socket ticket cannot bypass revoked pilot access',async()=>{
 const ws=new EventEmitter();ws.readyState=1;const sent=[];ws.send=s=>sent.push(JSON.parse(s));ws.close=()=>{ws.readyState=3;};
 const secret='s'.repeat(64),body={action:'start',sdp:'v=0 test',requestKey:randomUUID()};let runtimeCreated=false;
 const session=bindSocket(ws,{secret,requireMockAccess:async()=>{throw Error('forbidden');},createRuntime:()=>{runtimeCreated=true;throw Error('must not run');}});
 ws.emit('message',JSON.stringify({id:1,body,ticket:issue({type:'student',id:'ip-a'},body.requestKey,body.sdp,secret)}),false);
 await session.done;assert.equal(runtimeCreated,false);assert.equal(sent[0].error,'forbidden');
});

test('an enrolled public app user can start and continue without pilot access',async t=>{
 const student={id:'package-student'};
 let enrolled=true;
 const checkAccess=async(id,{practiceOnly}={})=>{
  assert.equal(id,student.id);
  if(!practiceOnly||!enrolled)throw Error('forbidden');
 };
 const secret='s'.repeat(64);
 const start={action:'start',requestKey:randomUUID(),clientFormat:'focused12',aiDataConsent:true,
  sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n',playbackProtocol:'approved-pcm-v1'};
 const handler=createHandler({enabled:true,secret,requireMockAccess:checkAccess,
  requirePublicAccess:id=>checkAccess(id,{practiceOnly:true}),
  live:{config:{enabled:true,configured:true,transport:'vercel',focused12:true,secret},
   invoke:async action=>action==='ready'?{ok:true,ready:true}:{runs:[]}}});
 let status,issued;
 await handler({method:'POST',headers:{'x-interview-live-app':'1',authorization:'Bearer '+nativeAuth.issue(student.id,secret)},
  body:{action:'command',command:start}},
  {setHeader(){},status(code){status=code;return this;},json(data){issued=data;}});
 assert.equal(status,200);

 const ws=new EventEmitter();ws.readyState=1;
 ws.send=raw=>ws.emit('reply',JSON.parse(raw));
 ws.close=()=>{ws.readyState=3;};
 const runId=randomUUID(),actions=[];
 const session=bindSocket(ws,{secret,requireMockAccess:checkAccess,createRuntime:()=>({recorders:new Map(),engine:{
  sessions:new Map(),command:async(actor,body)=>{
   assert.equal(actor.publicLive,true);
   assert.equal(actor.aiDataConsent,true);
   actions.push(body.action);
   return {runId};
  }
 }})});
 t.after(()=>session.finish());
 async function command(message){
  const reply=once(ws,'reply');
  ws.emit('message',JSON.stringify(message),false);
  return (await reply)[0];
 }
 const {clientFormat,aiDataConsent,...offer}=start;
 assert.deepEqual(await command({id:1,ticket:issued.ticket,body:offer}),{id:1,result:{runId}});
 assert.deepEqual(await command({id:2,body:{action:'begin',runId}}),{id:2,result:{runId}});
 enrolled=false;
 assert.deepEqual(await command({id:3,body:{action:'heartbeat',runId}}),{id:3,error:'forbidden'});
 await session.done;
 assert.deepEqual(actions,['start','begin']);
});
