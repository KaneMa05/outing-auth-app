const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const { createHandler, _private } = require('../api/student-identity-photo');
const auth = require('../api/teacher-auth-utils');
// A frame fixture for server validation; the browser test uses a real encoded photo.
const jpeg = Buffer.from([0xff,0xd8,0xff,0xc0,0,11,8,0,32,0,32,1,1,0x11,0,0xff,0xda,0,2,0,0xff,0xd9]);
const dataUrl = 'data:image/jpeg;base64,' + jpeg.toString('base64');
const base = { studentId: '18001', deviceToken: 'active-token' };
async function invoke(handler, body, headers = {}, method = 'POST') {
  const res = { headers: {}, statusCode: 200, setHeader(k,v) { this.headers[k]=v; }, status(n) { this.statusCode=n; return this; }, json(data) { this.data=data; return this; } };
  await handler({ method, body, headers: { host: 'localhost', ...headers } }, res);
  return res;
}
function fixture({ category = 'offline', valid = true, existing = true } = {}) {
  const calls = []; let saved = existing ? jpeg : null;
  const request = async (method, route, body) => {
    calls.push({ method, route, body });
    return route.startsWith('rpc/') ? { valid: valid && body.p_device_token_hash === require('node:crypto').createHash('sha256').update(base.deviceToken).digest('hex') } : [{ id: base.studentId, student_category: category }];
  };
  const storage = async (action, id, bytes) => {
    calls.push({ action, id });
    if (action === 'upload') saved = bytes;
    if (action === 'delete') saved = null;
    return action === 'status' ? !!saved : saved;
  };
  return { handler: createHandler({ request, storage }), calls };
}

test('student can register, replace and delete own photo; status never includes the image', async () => {
  const { handler } = fixture({ existing: false });
  assert.deepEqual((await invoke(handler, { ...base, action: 'status' })).data, { ok: true, registered: false });
  for (let i=0;i<2;i++) assert.deepEqual((await invoke(handler, { ...base, action: 'upload', dataUrl })).data, { ok: true, registered: true });
  const status = await invoke(handler, { ...base, action: 'status' });
  assert.deepEqual(status.data, { ok: true, registered: true });
  assert.match(status.headers['Cache-Control'], /no-store/);
  assert.deepEqual((await invoke(handler, { ...base, action: 'view' })).data, { ok: true, registered: true, dataUrl });
  assert.deepEqual((await invoke(handler, { ...base, action: 'delete' })).data, { ok: true, registered: false });
});

test('reject revoked tokens, other student IDs, online categories and unsafe uploads', async () => {
  for (const category of ['online_managed', 'lecture']) {
    const { handler, calls } = fixture({ category });
    for (const action of ['status','view','upload','delete','reminder_status','reminder_claim']) assert.equal((await invoke(handler, { ...base, action, dataUrl })).statusCode, 403);
    assert.ok(!calls.some(call => call.action));
  }
  assert.equal((await invoke(fixture({ valid: false }).handler, { ...base, action:'status' })).statusCode, 401);
  assert.equal((await invoke(fixture().handler, { ...base, studentId:'18002', action:'delete' })).statusCode, 401);
  assert.equal((await invoke(fixture().handler, { ...base, deviceToken:'wrong', action:'status' })).statusCode, 401);
  assert.equal((await invoke(fixture().handler, { ...base, studentId:'18002', action:'view' })).statusCode, 401);
  assert.equal((await invoke(fixture({valid:false}).handler, { ...base, action:'view' })).statusCode, 401);
  for (const [payload, code] of [[{},400], [{ dataUrl:'data:image/svg+xml;base64,PHN2Zz4=' },400], [{ dataUrl:'data:image/jpeg;base64,'+Buffer.alloc(1024*1024+1).toString('base64') },413]]) {
    const result=await invoke(fixture().handler, { ...base, action:'upload', ...payload }); assert.equal(result.statusCode,code);
  }
  assert.throws(() => _private.validatePhoto('data:image/jpeg;base64,' + Buffer.from('not jpeg').toString('base64')), /invalid_photo/);
  assert.equal((await invoke(fixture().handler, { ...base, action:'status' }, { origin:'https://other.example' })).statusCode,403);
  assert.equal((await invoke(fixture().handler, base, {}, 'GET')).statusCode,405);
});

test('only signed administrator sessions can read another student photo; teachers with wildcard permissions are rejected', async () => {
  const old=process.env.TEACHER_SESSION_SECRET; process.env.TEACHER_SESSION_SECRET='photo-test-secret';
  try {
    const {handler}=fixture();
    assert.equal((await invoke(handler,{...base,action:'admin_view'})).statusCode,401);
    for(const role of ['teacher','student_manager']) {
      const token=auth.createSessionToken('photo-test-secret',{username:'test',role,permissions:['*','students.read']});
      assert.equal((await invoke(handler,{...base,action:'admin_view'},{cookie:`teacher_session=${token}`})).statusCode,403);
    }
    const token=auth.createSessionToken('photo-test-secret',{username:'test-admin',role:'admin',permissions:['*']});
    const result=await invoke(handler,{studentId:'18001',action:'admin_view'},{cookie:`teacher_session=${token}`});
    assert.deepEqual(result.data,{ok:true,registered:true,dataUrl});
    const absent=await invoke(fixture({existing:false}).handler,{studentId:'18001',action:'admin_view'},{cookie:`teacher_session=${token}`});
    assert.deepEqual(absent.data,{ok:true,registered:false});
  } finally { if(old===undefined)delete process.env.TEACHER_SESSION_SECRET;else process.env.TEACHER_SESSION_SECRET=old; }
});

test('private storage status reads metadata only and refuses a public bucket', async () => {
  const oldFetch=global.fetch,oldUrl=process.env.SUPABASE_URL,oldKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL='https://test.invalid'; process.env.SUPABASE_SERVICE_ROLE_KEY='test-server-key';
  try {
    const routes=[];
    global.fetch=async (url,options)=>{routes.push([url,options]);return {ok:true,json:async()=>url.includes('/bucket/')?{public:false}:[{name:'photo.jpg'}]};};
    assert.equal(await _private.remoteStorage('status','18001'),true);
    assert.equal(routes.length,2); assert.ok(routes.every(([url])=>!url.includes('/object/authenticated/')));
    assert.equal(JSON.parse(routes[1][1].body).prefix,'18001/');
    global.fetch=async()=>({ok:true,json:async()=>({public:true})});
    await assert.rejects(_private.remoteStorage('status','18001'),/photo_unavailable/);
  } finally {global.fetch=oldFetch;for(const [key,value] of [['SUPABASE_URL',oldUrl],['SUPABASE_SERVICE_ROLE_KEY',oldKey]]) {if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});

test('upload skips requirement lookup and still validates the active device', async () => {
  const { handler, calls } = fixture();
  const result = await invoke(createHandler({
    authenticate: body => _private.authenticateStudent(body, async (method, route, payload) => {
      calls.push({ route });
      return route.startsWith('rpc/') ? { valid: true } : [{ id: base.studentId, student_category: 'offline' }];
    }),
    required: async () => { throw Error('unnecessary lookup'); },
    storage: async action => { assert.equal(action, 'upload'); },
  }), { ...base, action: 'upload', dataUrl });
  assert.equal(result.statusCode, 200);
  assert.equal(calls.length, 2);
});

test('parallel storage operations share only the in-flight privacy check; reads download directly and failures remain errors', async () => {
  const oldFetch = global.fetch, oldUrl = process.env.SUPABASE_URL, oldKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://test.invalid'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'local-test-key';
  try {
    let checks = 0, writes = 0, publicBucket = false, missing = false, broken = false;
    global.fetch = async (url, options) => {
      if (url.includes('/bucket/')) {
        checks++; await new Promise(resolve => setTimeout(resolve, 10));
        return { ok: true, json: async () => ({ public: publicBucket }) };
      }
      if (options.method === 'POST') { writes++; return { ok: true }; }
      assert(url.includes('/object/authenticated/'));
      if (missing || broken) return { ok: false, status: broken ? 503 : 400, json: async () => ({ statusCode: '404', message: 'Object not found' }) };
      return { ok: true, arrayBuffer: async () => jpeg };
    };
    await Promise.all(Array.from({ length: 100 }, (_, i) => _private.remoteStorage('upload', String(i), jpeg)));
    assert.equal(checks, 1); assert.equal(writes, 100);
    assert.deepEqual(await _private.remoteStorage('view', '18001'), jpeg);
    assert.equal(checks, 2);
    missing = true; assert.equal(await _private.remoteStorage('view', '18001'), null);
    broken = true; await assert.rejects(_private.remoteStorage('view', '18001'), /photo_unavailable/);
    publicBucket = true;
    await assert.rejects(_private.remoteStorage('upload', '18001', jpeg), /photo_unavailable/);
    assert.equal(writes, 100);
  } finally {
    global.fetch = oldFetch;
    for (const [key, value] of [['SUPABASE_URL', oldUrl], ['SUPABASE_SERVICE_ROLE_KEY', oldKey]]) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

test('administrator missing-photo status excludes online students and returns no images',async()=>{
  const old=process.env.TEACHER_SESSION_SECRET;process.env.TEACHER_SESSION_SECRET='status-test-secret';
  try {
    const handler=createHandler({request:async(method,path)=>path.startsWith('students?')?[
      {id:'18001',student_category:'offline'},{id:'18002',student_category:'offline'},{id:'29001',student_category:'lecture'},
    ]:[{student_id:'18002'}],storage:async action=>{assert.equal(action,'admin_status');return ['18001'];}});
    const body={action:'admin_status',studentIds:['18001','18002','29001']};
    assert.equal((await invoke(handler,body)).statusCode,401);
    for(const role of ['teacher','student_manager']) {
      const token=auth.createSessionToken('status-test-secret',{username:'test',role,permissions:['*']});
      assert.equal((await invoke(handler,body,{cookie:`teacher_session=${token}`})).statusCode,403);
    }
    const token=auth.createSessionToken('status-test-secret',{username:'admin',role:'admin',permissions:['*']});
    const headers={cookie:`teacher_session=${token}`};
    const result=await invoke(handler,body,headers);
    assert.deepEqual(result.data,{ok:true,statuses:[{studentId:'18001',registered:true,required:false},{studentId:'18002',registered:false,required:true}]});
    assert.equal((await invoke(handler,{action:'admin_status',studentIds:['invalid,filter']},headers)).statusCode,400);
    assert.equal((await invoke(handler,{action:'admin_status',studentIds:Array(251).fill('18001')},headers)).statusCode,400);
  } finally {if(old===undefined)delete process.env.TEACHER_SESSION_SECRET;else process.env.TEACHER_SESSION_SECRET=old;}
});

test('administrator status paginates folder metadata without downloading photos',async()=>{
  const oldFetch=global.fetch,oldUrl=process.env.SUPABASE_URL,oldKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL='https://test.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='test-server-key';
  try {
    const offsets=[];
    global.fetch=async(url,options)=>{
      if(url.includes('/bucket/'))return {ok:true,json:async()=>({public:false})};
      assert(url.endsWith('/object/list/student-identity-photos'));
      const body=JSON.parse(options.body);assert.equal(body.prefix,'');offsets.push(body.offset);
      return {ok:true,json:async()=>body.offset===0?Array.from({length:1000},(_,i)=>({id:null,name:'student-'+i})):[{id:null,name:'18002'},{id:'file-id',name:'root-file.jpg'}]};
    };
    const ids=await _private.remoteStorage('admin_status');
    assert.deepEqual(offsets,[0,1000]);assert.equal(ids.length,1001);assert(ids.includes('18002'));assert(!ids.includes('root-file.jpg'));
  } finally {global.fetch=oldFetch;for(const [key,value] of [['SUPABASE_URL',oldUrl],['SUPABASE_SERVICE_ROLE_KEY',oldKey]]){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});

test('new-student reminder appears after first arrival and is claimed only once across devices',async()=>{
  let arrived=false,shown=null,registered=false;
  const handler=createHandler({authenticate:async()=>({student_category:'offline'}),required:async()=>true,storage:async()=>registered,request:async(method,path,body)=>{
    if(path.startsWith('attendance_checks?')){assert(path.includes('status=in.(present,pre_arrival_verified)'));return arrived?[{id:'arrival'}]:[];}
    if(method==='PATCH'){assert(path.includes('reminder_shown_at=is.null'));if(shown)return [];shown=body.reminder_shown_at;return [{student_id:'18001',reminder_shown_at:shown}];}
    return [{reminder_shown_at:shown}];
  }});
  const action=async action=>(await invoke(handler,{...base,action})).data;
  assert.deepEqual(await action('reminder_status'),{ok:true,required:true,registered:false,reminderDue:false});
  arrived=true;
  assert.equal((await action('reminder_status')).reminderDue,true);
  const claims=await Promise.all([action('reminder_claim'),action('reminder_claim')]);
  assert.equal(claims.filter(claim=>claim.showReminder).length,1);
  assert.deepEqual(await action('reminder_status'),{ok:true,required:true,registered:false,reminderDue:false});
  registered=true;
  assert.deepEqual(await action('reminder_status'),{ok:true,required:true,registered:true,reminderDue:false});
  assert.equal((await action('reminder_claim')).showReminder,false);
});

test('existing students do not trigger photo storage or attendance reads for reminders',async()=>{
  const handler=createHandler({authenticate:async()=>({student_category:'offline'}),required:async()=>false,request:async()=>assert.fail('No attendance reads for exempt students'),storage:async()=>assert.fail('No photo reads for exempt students')});
  assert.deepEqual((await invoke(handler,{...base,action:'reminder_status'})).data,{ok:true,required:false,reminderDue:false});
});

test('storage policies deny anonymous/authenticated reads and writes, including with broad existing grants', async () => {
  const {PGlite}=require(process.env.PGLITE_MODULE || 'C:/Users/Public/Documents/ESTsoft/CreatorTemp/ox-db-tools/node_modules/@electric-sql/pglite');
  const db=new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create table public.students(id text primary key);create schema storage;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(bucket_id text,name text);alter table storage.objects enable row level security;
      grant usage on schema storage to anon,authenticated;grant all on storage.objects to anon,authenticated;
      create policy broad_existing_policy on storage.objects for all to anon,authenticated using(true) with check(true);
      insert into storage.objects values('student-identity-photos','18001/photo.jpg'),('outing-photos','existing.jpg');`);
    await db.exec(fs.readFileSync('supabase/add-student-identity-photos.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/add-student-identity-photos.sql','utf8'));
    assert.equal((await db.query(`select public from storage.buckets where id='student-identity-photos'`)).rows[0].public,false);
    for(const role of ['anon','authenticated']) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query('select * from public.student_identity_photo_requirements'),/permission denied/);
      assert.deepEqual((await db.query('select * from storage.objects')).rows,[{bucket_id:'outing-photos',name:'existing.jpg'}]);
      await assert.rejects(db.exec(`insert into storage.objects values('student-identity-photos','18002/photo.jpg')`),/row-level security/);
      assert.equal((await db.query(`delete from storage.objects where bucket_id='student-identity-photos' returning *`)).rows.length,0);
      await db.exec('reset role');
    }
    assert.equal((await db.query(`select * from storage.objects where bucket_id='student-identity-photos'`)).rows.length,1);
    await db.exec(`insert into public.students(id) values('reminder-owner');insert into public.student_identity_photo_requirements(student_id) values('reminder-owner');set role service_role;`);
    const claim=`update public.student_identity_photo_requirements set reminder_shown_at=now() where student_id='reminder-owner' and reminder_shown_at is null returning student_id`;
    assert.equal((await db.query(claim)).rows.length,1);
    assert.equal((await db.query(claim)).rows.length,0);
    await db.exec('reset role');
  } finally {await db.close();}
});
