'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {createDb}=require('./helpers/interview-db.cjs');
const {createHandler,validate}=require('../api/interview-aptitude');
const migration='supabase/migrations/20261127083628_interview_aptitude_menu_period.sql';
const admin={type:'admin',id:'menu-admin'},student={type:'student',id:'ip-a'};

test('menu periods use Korea dates, reject stale edits, preserve exams and remain server-only',async t=>{
 const {db}=await createDb();t.after(()=>db.close());
 await db.exec("create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); update ip_settings set enabled=true; insert into ip_members(student_id,track,exam_number) values('ip-a','공채','a');");
 await db.exec(fs.readFileSync('supabase/migrations/20261109053559_interview_aptitude_exams.sql','utf8'));
 const call=async(fn,action,actor,body={})=>(await db.query('select '+fn+'($1,$2::jsonb,$3::jsonb) result',[action,JSON.stringify(actor),JSON.stringify(body)])).rows[0].result;
 const id=randomUUID(),round={id,revision:0,kind:'half',roundNo:1,title:'기존 회차',state:'open',resultsReleased:false,opensAt:null,closesAt:null,answerKey:Array(75).fill(1)};
 await call('ip_aptitude_service','admin_save',admin,round);
 await call('ip_aptitude_service','submit',student,{id,revision:0,answers:Array(75).fill(1),requestKey:randomUUID()});
 const before=(await db.query('select * from ip_aptitude_attempts')).rows;
 const roundsBefore=(await db.query('select * from ip_aptitude_rounds')).rows;
 await db.exec(fs.readFileSync(migration,'utf8'));
 const invoke=(action,actor,body)=>call('ip_aptitude_menu_service',action,actor,body);
 let status=await invoke('menu_status',student);assert.equal(status.visible,false);assert.equal(status.revision,0);assert.equal(status.startsOn,null);
 const {today,yesterday,tomorrow}=(await db.query("select to_char(now() at time zone 'Asia/Seoul','YYYY-MM-DD') today,to_char((now() at time zone 'Asia/Seoul')-interval '1 day','YYYY-MM-DD') yesterday,to_char((now() at time zone 'Asia/Seoul')+interval '1 day','YYYY-MM-DD') tomorrow")).rows[0];
 status=await invoke('admin_menu_save',admin,{startsOn:today,endsOn:today,revision:0});assert.equal(status.visible,true);assert.equal(status.revision,1);
 await assert.rejects(invoke('admin_menu_save',admin,{startsOn:tomorrow,endsOn:tomorrow,revision:0}),/revision_conflict/);
 assert.equal((await invoke('menu_status',student)).startsOn,today);
 status=await invoke('admin_menu_save',admin,{startsOn:tomorrow,endsOn:tomorrow,revision:1});assert.equal(status.visible,false);
 status=await invoke('admin_menu_save',admin,{startsOn:yesterday,endsOn:yesterday,revision:2});assert.equal(status.visible,false);
 status=await invoke('admin_menu_save',admin,{startsOn:null,endsOn:null,revision:3});assert.equal(status.visible,false);
 for(const body of [{startsOn:today,endsOn:yesterday,revision:4},{startsOn:today,endsOn:null,revision:4},{startsOn:'2026-02-30',endsOn:today,revision:4},{startsOn:today,endsOn:today},{startsOn:null,endsOn:null,revision:-1}])await assert.rejects(invoke('admin_menu_save',admin,body),/invalid_request/);
 await assert.rejects(invoke('admin_menu_save',student,{startsOn:today,endsOn:today,revision:4}),/forbidden/);
 await assert.rejects(invoke('admin_menu_get',student),/forbidden/);
 await assert.rejects(invoke('menu_status',{type:'student'}),/unauthorized/);
 assert.deepEqual((await db.query('select * from ip_aptitude_attempts')).rows,before);
 assert.deepEqual((await db.query('select * from ip_aptitude_rounds')).rows,roundsBefore);
 assert.equal((await db.query('select enabled from ip_settings')).rows[0].enabled,true);
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);await assert.rejects(invoke('menu_status',student),/permission denied/);await db.exec('reset role');
 }
 await db.exec('set role service_role');assert.equal((await invoke('menu_status',student)).revision,4);
 assert.equal((await invoke('admin_menu_save',admin,{startsOn:today,endsOn:today,revision:4})).visible,true);await db.exec('reset role');
});

test('menu API validates dates and requires administrator write permission before saving',async()=>{
 validate({action:'menu_status'});
 validate({action:'admin_menu_save',revision:0,startsOn:'2026-11-27',endsOn:'2026-11-27'});
 validate({action:'admin_menu_save',revision:0,startsOn:null,endsOn:null});
 for(const patch of [{startsOn:'2026-02-30'},{endsOn:'2026-11-26'},{startsOn:null},{revision:-1},{startsOn:'27/11/2026'},{endsOn:undefined},{studentId:{id:'forged'}}])assert.throws(()=>validate({action:'admin_menu_save',revision:0,startsOn:'2026-11-27',endsOn:'2026-11-28',...patch}),/invalid_request/);
 let calls=0,writeFlag;
 const handler=createHandler({authenticateAdmin:async(req,write)=>{writeFlag=write;throw Error('forbidden');},invoke:async()=>{calls++;}});
 const response={setHeader(){},status(value){this.code=value;return this;},json(value){this.data=value;}};
 await handler({method:'POST',headers:{},body:{action:'admin_menu_save',revision:0,startsOn:null,endsOn:null}},response);
 assert.equal(response.code,403);assert.equal(writeFlag,true);assert.equal(calls,0);
 const studentHandler=createHandler({authenticateWeb:async()=>({id:'ip-a'}),invoke:async(action,actor)=>{assert.equal(action,'menu_status');assert.deepEqual(actor,student);return {ok:true,visible:false};}});
 await studentHandler({method:'POST',headers:{},body:{action:'menu_status',accountId:'other'}},response);assert.equal(response.code,403);
 await studentHandler({method:'POST',headers:{},body:{action:'menu_status'}},response);assert.equal(response.code,200);assert.equal(response.data.visible,false);
});
