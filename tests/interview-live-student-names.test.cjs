'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {loadStudentNames,withStudentNames}=require('../lib/interview-live-student-names.cjs');
const {createHandler}=require('../api/interview-live');
const {createDb}=require('./helpers/interview-db.cjs');
const id='iw_demo_student',runId=randomUUID();
async function call(handler,action){let status,body;await handler({method:'POST',headers:{host:'localhost',origin:'http://localhost'},body:{action,...(action.endsWith('get')?{runId}:{page:0})}},{setHeader(){},status(value){status=value;return this;},json(value){body=value;}});return {status,body};}

test('directory lookup includes interview-only iw_ accounts and legacy students in one scoped read',async()=>{
 const {db}=await createDb();
 try{
  await db.query('insert into ip_owners(id,name) values($1,$2)',[id,'면접전용 학생']);
  await db.exec('set role service_role');
  let reads=0;
  const names=await loadStudentNames([id,'ip-a',id],async(method,route)=>{
   reads++;assert.equal(method,'GET');const url=new URL('https://local/'+route);
   assert.equal(url.pathname,'/ip_student_directory');assert.equal(url.searchParams.get('select'),'id,name');assert.equal(url.searchParams.get('limit'),'2');
   const ids=JSON.parse('['+url.searchParams.get('id').slice(4,-1)+']');
   return (await db.query('select id,name from ip_student_directory where id=any($1::text[])',[ids])).rows;
  });
  assert.equal(reads,1);assert.equal(names.find(row=>row.id===id).name,'면접전용 학생');assert.equal(names.find(row=>row.id==='ip-a').name,'면접학생 A');
 }finally{await db.close();}
});

for(const transport of ['vercel','worker'])test('only authenticated administrator records gain directory names ('+transport+')',async()=>{
 let reads=0;const run={id:runId,student_id:id,state:'completed',turns:[]};
 const data=action=>action.endsWith('list')?{ok:true,runs:[run,{...run,id:randomUUID()}],hasMore:false}:{ok:true,run};
 const handler=createHandler({config:{enabled:true,transport,url:'https://worker.example',secret:'s'.repeat(40)},authenticateAdmin:async()=>({id:'admin'}),authenticateWeb:async()=>({id}),requireMockAccess:async()=>{},
  invoke:async action=>data(action),fetchImpl:async(_url,options)=>({ok:true,json:async()=>data(JSON.parse(options.body).body.action)}),
  studentNames:async ids=>{reads++;assert.deepEqual(ids,[id]);return [{id,name:'  홍길동  '},{id:'other',name:'다른 학생'}];}});
 for(const action of ['admin_list','admin_get']){const result=await call(handler,action);assert.equal(result.status,200);assert.equal((result.body.run||result.body.runs[0]).student_name,'홍길동');}
 assert.equal(reads,2);
 for(const action of ['list','get']){const result=await call(handler,action);assert.equal(result.status,200);assert.equal((result.body.run||result.body.runs[0]).student_name,undefined);}
 assert.equal(reads,2);
});

test('denied admin cannot trigger a student directory lookup',async()=>{
 const handler=createHandler({authenticateAdmin:async()=>{throw Error('unauthorized');},studentNames:async()=>assert.fail('Unauthorized name lookup'),invoke:async()=>assert.fail('Unauthorized record lookup')});
 assert.equal((await call(handler,'admin_list')).status,401);
});

test('missing or temporarily unavailable names preserve records without inventing a name',async()=>{
 const data={runs:[{student_id:id},{student_id:'missing'}],hasMore:true};
 const named=await withStudentNames(data,'admin_list',async()=>[{id,name:'실제 이름'}]);
 assert.equal(named.runs[0].student_name,'실제 이름');assert.equal(named.runs[1].student_name,null);assert.equal(named.hasMore,true);
 const failed=await withStudentNames(data,'admin_list',async()=>{throw Error('timeout');});assert.equal(failed.runs[0].student_name,null);assert.equal(failed.runs[0].student_id,id);
 let reads=0;assert.deepEqual(await withStudentNames({runs:[]},'admin_list',async()=>{reads++;return [];}),{runs:[]});assert.equal(reads,0);
});

test('directory filter safely quotes reserved characters and never expands the requested IDs',async()=>{
 const special='id\"),name.eq.other&select=*';
 await loadStudentNames([special],async(_method,route)=>{const url=new URL('https://local/'+route);assert.equal(url.searchParams.get('id'),'in.('+JSON.stringify(special)+')');assert.equal(url.searchParams.get('select'),'id,name');return [];});
});
