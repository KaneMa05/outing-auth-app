'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createDb}=require('./helpers/interview-db.cjs');
const {createHandler}=require('../api/interview-auth');
const webAuth=require('../lib/interview-web-auth');
const migration=fs.readFileSync('supabase/migrations/20261127081811_interview_persistent_sessions.sql','utf8');
const cfg={enabled:true,origin:'https://app.test',clientId:'test-kakao'};
const server={type:'server'};

async function request(handler,{jar={},method='GET',body,headers={},host='app.test'}={}){
 const out={headers:{}};
 await handler({method,url:'/api/interview-auth'+(method==='GET'?'?action=session':''),body,
  headers:{host,origin:cfg.origin,cookie:Object.entries(jar).map(([k,v])=>k+'='+v).join('; '),...headers},socket:{remoteAddress:'qa'}},
 {setHeader(k,v){out.headers[k]=v;},status(n){out.status=n;return this;},json(data){out.data=data;}});
 return out;
}
const jar=token=>({[webAuth.COOKIE]:token});
function checkCookie(response,token){
 assert.equal(response.status,200);
 assert.equal(response.headers['Cache-Control'],'no-store, max-age=0');
 assert.equal(response.headers.Vary,'Cookie');
 const value=response.headers['Set-Cookie'];
 assert(value.startsWith(webAuth.COOKIE+'='+token+';'));
 assert(value.includes('; Max-Age=34560000; Secure'));
 assert(value.includes('; Path=/api; HttpOnly; SameSite=Lax;'));
 assert(!value.includes('Domain='),'Cookie stays on the installed app origin');
 assert(!JSON.stringify(response.data).includes(token),'Raw login token never enters JavaScript');
}

test('migration keeps valid sessions, never revives expired/revoked sessions, and leaves learner data and grants intact',async t=>{
 const {db,invoke}=await createDb();t.after(()=>db.close());
 await db.exec("insert into ip_owners(id,legacy_student_id,name) select id,id,name from students on conflict(id) do nothing;insert into ip_members(student_id,track,exam_number) values('ip-a','공채','QA');");
 const tokens={active:webAuth.random(),expired:webAuth.random(),revoked:webAuth.random()};
 await db.exec("insert into ip_notes(student_id,topic_id,fields) values('ip-a','self','{\"situation\":\"기존 답변 보존\"}');");
 for(const [kind,token] of Object.entries(tokens)){
  await db.query("insert into ip_web_sessions(token_hash,owner_id,created_at,expires_at) values($1,'ip-a',now()-interval '6 days',now()+interval '1 day')",[webAuth.hash(token)]);
  if(kind==='expired')await db.query("update ip_web_sessions set expires_at=now()-interval '1 second' where token_hash=$1",[webAuth.hash(token)]);
  if(kind==='revoked')await invoke('logout',server,{sessionHash:webAuth.hash(token)});
 }
 const snapshot=async()=>({
  students:(await db.query('select * from students order by id')).rows,
  notes:(await db.query('select * from ip_notes order by student_id,topic_id')).rows,
  functions:(await db.query("select proname,proacl::text,prosecdef,proconfig,pg_get_functiondef(oid) definition from pg_proc where proname in ('ip_web_session','ip_portal_service') order by proname")).rows,
  privileges:(await db.query("select grantee,privilege_type from information_schema.table_privileges where table_schema='public' and table_name='ip_web_sessions' order by grantee,privilege_type")).rows,
 });
 const before=await snapshot();
 await db.exec(migration);
 assert.deepEqual(await snapshot(),before);
 assert.equal((await db.query("select expires_at='infinity'::timestamptz persistent from ip_web_sessions where token_hash=$1",[webAuth.hash(tokens.active)])).rows[0].persistent,true);
 assert.equal((await invoke('session',server,{sessionHash:webAuth.hash(tokens.active)})).authenticated,true);
 for(const kind of ['expired','revoked'])assert.equal((await invoke('session',server,{sessionHash:webAuth.hash(tokens[kind])})).authenticated,false,kind+' cannot be restored');
 assert.equal((await db.query('select count(*)::int n from ip_web_sessions')).rows[0].n,2);
 // New sessions have no fixed expiry, without changing authentication functions.
 await db.query("insert into ip_web_sessions(token_hash,owner_id) values($1,'ip-b')",[webAuth.hash('new-fixture')]);
 assert.equal((await db.query("select expires_at>now()+interval '100 years' persistent from ip_web_sessions where token_hash=$1",[webAuth.hash('new-fixture')])).rows[0].persistent,true);
 await db.exec(migration);
 assert.deepEqual(await snapshot(),before,'Applying again does not change permissions or learner records');
 assert.equal((await invoke('session',server,{sessionHash:webAuth.hash(tokens.expired)})).authenticated,false);
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);
  await assert.rejects(db.query('select * from ip_web_sessions'),/permission denied/);
  await assert.rejects(invoke('session',server,{sessionHash:webAuth.hash(tokens.active)}),/permission denied/);
  await db.exec('reset role');
 }
});

test('password login and returning app entries renew the same persistent cookie without DB writes; logout and suspension still block access',async t=>{
 const {db,invoke}=await createDb();t.after(()=>db.close());
 await db.exec(migration);
 await db.query("update students set password_hash=$1 where id='ip-a'",[webAuth.hash('test-password')]);
 const handler=createHandler({getConfig:()=>cfg,invoke:(action,body)=>invoke(action,server,body)});
 const login=await request(handler,{method:'POST',body:{action:'legacy_login',intent:'login',studentId:'ip-a',password:'test-password'}});
 const token=login.headers['Set-Cookie'].split(';')[0].slice(webAuth.COOKIE.length+1);
 checkCookie(login,token);
 const before=(await db.query('select token_hash,created_at,expires_at::text from ip_web_sessions order by token_hash')).rows;
 for(const response of await Promise.all([request(handler,{jar:jar(token)}),request(handler,{jar:jar(token)})])){
  assert.equal(response.data.authenticated,true);checkCookie(response,token);
 }
 assert.deepEqual((await db.query('select token_hash,created_at,expires_at::text from ip_web_sessions order by token_hash')).rows,before,'Returning entry does not rotate tokens or write session rows');
 // An older, still valid seven-day cookie is upgraded by this exact endpoint.
 const oldToken=webAuth.random();
 await db.query("insert into ip_web_sessions(token_hash,owner_id,expires_at) values($1,'ip-a',now()+interval '1 day')",[webAuth.hash(oldToken)]);
 await db.exec(migration);checkCookie(await request(handler,{jar:jar(oldToken)}),oldToken);
 const logout=await request(handler,{jar:jar(token),method:'POST',body:{action:'logout'}});
 assert(logout.headers['Set-Cookie'][0].includes('Max-Age=0'));
 const rejected=await request(handler,{jar:jar(token)});
 assert.equal(rejected.data.authenticated,false);assert.equal(rejected.headers['Set-Cookie'],undefined);
 await db.exec("update students set is_active=false where id='ip-a'");
 const blocked=await request(handler,{jar:jar(oldToken)});
 assert.equal(blocked.data.authenticated,false);assert.equal(blocked.headers['Set-Cookie'],undefined);
 await db.exec("update students set is_active=true where id='ip-a';update ip_owners set active=false where id='ip-a'");
 assert.equal((await request(handler,{jar:jar(oldToken)})).data.authenticated,false,'Interview owner suspension is still checked');
});

test('anonymous, malformed, expired and failed session checks never mint or clear a login cookie; both app domains retain host-only cookies',async t=>{
 const {db,invoke}=await createDb();t.after(()=>db.close());await db.exec(migration);
 await db.exec("insert into ip_owners(id,legacy_student_id,name) select id,id,name from students on conflict(id) do nothing;");
 const token=webAuth.random();
 await db.query("insert into ip_web_sessions(token_hash,owner_id,expires_at) values($1,'ip-a',now()-interval '1 second')",[webAuth.hash(token)]);
 const handler=createHandler({getConfig:()=>cfg,invoke:(action,body)=>invoke(action,server,body)});
 for(const cookieJar of [{},jar('invalid'),jar(webAuth.random()),jar(token)]){
  const response=await request(handler,{jar:cookieJar});
  assert.equal(response.data.authenticated,false);assert.equal(response.headers['Set-Cookie'],undefined);
 }
 const failed=createHandler({getConfig:()=>cfg,invoke:async()=>{throw Error('temporary-outage');}});
 const response=await request(failed,{jar:jar(token)});
 assert.equal(response.status,503);assert.equal(response.headers['Set-Cookie'],undefined,'A transient outage must not erase browser credentials');
 const disabled=createHandler({getConfig:()=>({...cfg,enabled:false}),invoke:async()=>assert.fail('Disabled portal must not query sessions')});
 assert.equal((await request(disabled,{jar:jar(token)})).headers['Set-Cookie'],undefined);
 const domains=['app.ronparkpass.com','outing-auth-app.vercel.app'];
 const persistentToken=webAuth.random();
 await db.query("insert into ip_web_sessions(token_hash,owner_id) values($1,'ip-b')",[webAuth.hash(persistentToken)]);
 const production=createHandler({getConfig:()=>({...cfg,origin:'https://'+domains[0]}),invoke:(action,body)=>invoke(action,server,body)});
 for(const host of domains)checkCookie(await request(production,{host,jar:jar(persistentToken),headers:{origin:'https://'+host}}),persistentToken);
 assert.equal((await request(production,{host:'evil.test',jar:jar(persistentToken)})).headers['Set-Cookie'],undefined);
});
