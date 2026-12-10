'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const webAuth=require('../lib/interview-web-auth'),apple=require('../lib/interview-apple-auth');
const cfg={enabled:true,origin:'https://app.test',clientId:'kakao-test'};
const ac={enabled:true,clientId:'apple-test',encryptionKey:'a'.repeat(64)};
const session='s'.repeat(43),state='a'.repeat(43),browser='b'.repeat(43);
const cookies=out=>[].concat(out.headers['Set-Cookie']||[]);
const remembered=out=>cookies(out).find(cookie=>cookie.startsWith(webAuth.LAST_LOGIN_COOKIE+'='));

async function call(handler,req){
 const out={headers:{}};
 await handler({headers:{host:'app.test',origin:cfg.origin},socket:{remoteAddress:'local-qa'},...req},
  {setHeader(k,v){out.headers[k]=v;},set statusCode(v){out.status=v;},status(v){out.status=v;return this;},json(data){out.data=data;},end(){}});
 return out;
}
async function callback(provider,{intent='login',failure,cancelled=false}={}){
 const invoke=async action=>{
  if(action==='oauth_consume')return {ok:true,intent,sessionHash:webAuth.hash(session)};
  assert.equal(action,'oauth_login');if(failure)throw Error(failure);return {ok:true};
 };
 const jar=`${webAuth.COOKIE}=${session}; ${webAuth.LAST_LOGIN_COOKIE}=kakao`;
 if(provider==='kakao'){
  const handler=require('../api/interview-auth').createHandler({getConfig:()=>cfg,invoke,exchange:async()=> 'subject'});
  return call(handler,{method:'GET',url:`/api/interview-auth?action=callback&state=${state}&${cancelled?'error=access_denied':'code=local-code'}`,
   headers:{host:'app.test',cookie:`${jar}; ${webAuth.STATE_COOKIE}=${browser}`}});
 }
 const handler=require('../api/interview-apple').createHandler({getConfig:()=>cfg,getAppleConfig:()=>ac,invoke,
  exchange:async()=>({subject:'subject',encryptedRefreshToken:'v1.local-fixture'}),login:async()=>{if(failure)throw Error(failure);return {ok:true};}});
 const result=apple.seal({state,code:cancelled?'':'local-code',cancelled,expires:Date.now()+120000},ac,'callback:'+cfg.origin);
 return call(handler,{method:'GET',url:'/api/interview-apple?action=complete',
  headers:{host:'app.test',cookie:`${jar}; ip_apple_browser=${browser}; ip_apple_result=${result}`}});
}

for(const provider of ['kakao','apple']){
 test(`${provider}: only a completed login updates the remembered login method`,async()=>{
  const success=await callback(provider);
  assert.equal(success.headers.Location,'/interview');
  assert.match(remembered(success),new RegExp(`^${webAuth.LAST_LOGIN_COOKIE}=${provider}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=34560000; Secure$`));
  assert.equal(remembered(await callback(provider,{intent:'link'})),undefined,'Adding another login method is not a new login');
  for(const options of [{cancelled:true},{failure:`${provider}_login_failed`},{failure:'account_already_linked'}]){
   const failed=await callback(provider,options);
   assert.equal(remembered(failed),undefined,'Failures preserve the previous successful login method');
   assert(!cookies(failed).some(cookie=>cookie.startsWith(webAuth.COOKIE+'=')),'Failures must not create a session');
  }
 });
 test(`${provider}: login conflicts and account-link conflicts reach different user guidance`,async()=>{
  for(const intent of ['login','link'])for(const failure of ['account_already_linked','{"message":"account_already_linked"}']){
   const out=await callback(provider,{intent,failure});
   assert.equal(out.status,303);
   assert.equal(new URL(out.headers.Location,cfg.origin).searchParams.get('auth_error'),`${provider}_${intent}_conflict`);
  }
  const cancelled=await callback(provider,{cancelled:true});
  assert.equal(new URL(cancelled.headers.Location,cfg.origin).searchParams.get('auth_error'),`${provider}_cancelled`);
 });
}

test('remembered login is an optional device hint, grants no access, and survives logout',async()=>{
 const handler=require('../api/interview-auth').createHandler({getConfig:()=>cfg,invoke:async(action,body)=>{
  if(action==='session'){assert.equal(body.sessionHash,'');return {ok:true,authenticated:false};}
  assert.equal(action,'logout');return {ok:true};
 }});
 for(const [value,expected] of [['kakao','kakao'],['apple','apple'],['invalid',null],['',null],['<script>',null]]){
  const out=await call(handler,{method:'GET',url:'/api/interview-auth?action=session',headers:{host:'app.test',cookie:`${webAuth.LAST_LOGIN_COOKIE}=${value}`}});
  assert.equal(out.data.authenticated,false);assert.equal(out.data.lastLoginProvider,expected);
  assert.equal(out.headers['Set-Cookie'],undefined);
 }
 const logout=await call(handler,{method:'POST',url:'/api/interview-auth',body:{action:'logout'},
  headers:{host:'app.test',origin:cfg.origin,cookie:`${webAuth.LAST_LOGIN_COOKIE}=kakao`}});
 assert.equal(logout.status,200);assert.equal(remembered(logout),undefined);
});

test('a successful registration-number login clears a previous social login hint',async()=>{
 const handler=require('../api/interview-auth').createHandler({getConfig:()=>cfg,invoke:async()=>({ok:true,allowed:true})});
 const out=await call(handler,{method:'POST',url:'/api/interview-auth',body:{action:'legacy_login',intent:'login',studentId:'local',password:'local-password'},
  headers:{host:'app.test',origin:cfg.origin,cookie:`${webAuth.LAST_LOGIN_COOKIE}=kakao`}});
 assert.equal(out.status,200);assert.match(remembered(out),/^ip_last_login_provider=;.*Max-Age=0/);
});
