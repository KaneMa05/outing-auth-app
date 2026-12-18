'use strict';

// Runs the app, controller and database migration with invented accounts on loopback only.
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const {randomBytes,randomUUID}=require('node:crypto');
const {createDb}=require('../tests/helpers/interview-db.cjs');
const {createHandler}=require('../api/interview-prep');
const teacherSession=require('../api/teacher-session');
const teacherAuth=require('../api/teacher-auth-utils');
const webAuth=require('../lib/interview-web-auth');

const root=path.resolve(__dirname,'..');
const migration='20261211031710_interview_2026_third_round_questions.sql';
const admin={type:'admin',id:'round3-preview-admin'};
const students={student:'ip-a',other:'ip-b',aptitude:'ip-c'};
async function createFixture(){
  const {db,invoke}=await createDb();
  const rpc=async(functionName,action,actor,body={})=>(await db.query(
    'select public.'+functionName+'($1,$2::jsonb,$3::jsonb) as result',
    [action,JSON.stringify(actor),JSON.stringify(body)]
  )).rows[0].result;
  try{
    await db.exec(`create schema storage;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      update ip_settings set enabled=true;`);
    for(const file of [
      '20261030140517_interview_mock_test_access.sql','20261031052127_fix_mock_access_portal_accounts.sql',
      '20261109053559_interview_aptitude_exams.sql','20261109054842_interview_apple_login.sql',
      '20261110074450_interview_access_products.sql','20261112152643_interview_aptitude_results_on_submission.sql',
      '20261113073836_interview_application_product_changes.sql','20261113075252_interview_application_review_products.sql',
      '20261117023716_interview_practice_admin_records.sql','20261118091656_interview_job_personality_beta.sql',
      '20261125050455_interview_only_product.sql','20261125054036_interview_member_termination.sql',
      '20261125055218_interview_course_home_and_practice.sql',migration,
      '20261213151725_interview_report_pre_questionnaire.sql','20261213151734_interview_question_collection.sql',
      '20261120080108_interview_admin_contacts.sql','20261214020812_interview_question_collection_regions_and_roster.sql','20261214050835_interview_report_gift_contacts.sql',
      '20261216021435_interview_require_all_report_types.sql'
    ])await db.exec(fs.readFileSync(path.join(root,'supabase/migrations',file),'utf8').replace(/\r\n/g,'\n'));
    for(const [id,product] of [['ip-a','interview_package'],['ip-b','interview_only'],['ip-c','aptitude_only']]){
      await rpc('ip_mock_access_service','admin_member_save',admin,{
        targetStudentId:id,track:'공채',examNumber:'QA-'+id.at(-1).toUpperCase(),enabled:true,accessProduct:product,expiresOn:'2099-12-31'
      });
    }
  }catch(error){await db.close();throw error;}
  return {db,rpc,invoke,report:(action,actor,body)=>rpc('ip_interview_report_service',action,actor,body)};
}

const mimeTypes={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
const label='<div style="font:14px system-ui;padding:10px 20px;background:#e9f4eb;color:#174e3a">로컬 미리보기 · 예시 데이터</div>';
const adminPage=`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>관리자 피드백 관리 · 로컬 미리보기</title>
<link rel="stylesheet" href="/interview-prep.css"><link rel="stylesheet" href="/interview-admin-shell.css"><link rel="stylesheet" href="/interview-review.css">
<style>body{margin:0;background:#f3f6fa;font-family:system-ui,sans-serif}main{max-width:1150px;margin:auto;padding:20px}main>header{margin-bottom:16px}a{color:#234e83}</style></head>
<body class="teacher-interview-mode">${label}<main><header><a href="/student" target="_blank" rel="noopener">학생 홈 열기</a></header><div id="app"></div></main>
<script type="module">
import {mountAdmin} from '/interview-prep-ui.js';
const request=async(action,payload={})=>{
 const response=await fetch('/api/interview-prep',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...payload})});
 const data=await response.json();if(!response.ok)throw Object.assign(Error(data.error),{code:data.error});return data;
};
const params=new URLSearchParams(location.search);
const collection=params.has('collection');
const canWrite=!params.has('readonly');
await mountAdmin(document.querySelector('#app'),{request,canWrite,initialSection:collection?'question_collection':'review'});
if(!collection&&!params.has('existing'))document.querySelector('[data-review-view="reports"]')?.click();
</script></body></html>`;

async function start({port=0,seed=true,now=Date.now}={}){
  const fixture=await createFixture();
  const {db,rpc,invoke,report}=fixture;
  const tokens={};
  const secret=randomBytes(32).toString('hex');
  const savedSecret=process.env.TEACHER_SESSION_SECRET;
  process.env.TEACHER_SESSION_SECRET=secret;
  let config;
  try{
    for(const [key,id] of Object.entries(students)){
      const token=webAuth.random();
      await db.query('insert into ip_web_sessions(token_hash,owner_id) values($1,$2)',[webAuth.hash(token),id]);
      tokens[key]=token;
    }
    if(seed){
      const student={type:'student',id:students.student};
      await report('interview_report_submit',student,{interviewType:'job',interviewDate:'2026-12-14',items:[
        {id:randomUUID(),question:'해양 사고 현장에 도착하면 무엇을 먼저 확인하겠습니까?',answer:null}
      ]});
      await report('interview_report_submit',student,{interviewType:'personality',interviewDate:'2026-12-17',items:[
        {id:randomUUID(),question:'팀원과 의견이 달랐을 때 어떻게 조율했나요?',followups:['마지막으로 결정을 내린 기준은 무엇이었나요?'],answer:'먼저 팀원의 이유를 들었습니다. 각 의견을 가능한 방법과 필요한 시간으로 나누고, 일정에 맞는 방법을 함께 선택했습니다.'}
      ]});
    }
    const session=(action,body)=>rpc('ip_portal_service',action,{type:'server'},body);
    const handler=createHandler({
      now,
      authenticateWeb:req=>webAuth.authenticatePortal(req,{getConfig:()=>config,call:session}),
      previewAllowed:()=>false,read:async()=>[],
      invoke:(action,actor,body)=>{
        if(['admin_interview_collection_roster','admin_interview_collection_region_save'].includes(action))return rpc('ip_interview_collection_roster',action,actor,body);
        if(action==='admin_interview_question_collection')return rpc('ip_interview_question_collection',action,actor,body);
        if(['interview_report_gift_defaults','interview_report_submit_all','interview_report_submit','interview_report_submit_with_contact'].includes(action))return rpc('ip_interview_report_complete_service',action,actor,body);
        if(action==='interview_report_gift_contact_save')return rpc('ip_interview_report_gift_service',action,actor,body);
        if(action.includes('interview_report_'))return report(action,actor,body);
        if(action==='mock_status')return rpc('ip_mock_access_service',action,actor,body);
        return invoke(action,actor,body);
      }
    });
    const server=http.createServer(async(req,res)=>{
      res.setHeader('Cache-Control','no-store');
      res.status=code=>{res.statusCode=code;return res;};
      res.json=data=>{res.setHeader('Content-Type','application/json; charset=utf-8');return res.end(JSON.stringify(data));};
      try{
        const url=new URL(req.url,'http://127.0.0.1');
        if(req.headers.host!==new URL(config.origin).host)return res.status(403).json({ok:false,error:'forbidden'});
        if(url.pathname==='/api/interview-prep')return await handler(req,res);
        if(url.pathname==='/api/teacher-session')return teacherSession(req,res);
        if(url.pathname==='/api/interview-auth'&&req.method==='GET'&&url.searchParams.get('action')==='session'){
          return res.json({ok:true,enabled:true,...await session('session',{sessionHash:webAuth.sessionHash(req)})});
        }
        if(url.pathname==='/api/interview-aptitude')return res.json({ok:true,serverNow:new Date().toISOString()});
        if(['/','/student','/student-desktop','/other','/aptitude'].includes(url.pathname)){
          const key=Object.hasOwn(tokens,url.pathname.slice(1))?url.pathname.slice(1):'student';
          res.setHeader('Set-Cookie',webAuth.sessionCookie(tokens[key],config));
          res.writeHead(302,{Location:url.pathname==='/student-desktop'?'/interview':'/interview?app=1'});
          return res.end();
        }
        if(url.pathname==='/admin'){
          const permissions=url.searchParams.has('readonly')?['interview.read']:['interview.read','interview.write'];
          const token=teacherAuth.createSessionToken(secret,{username:admin.id,role:'admin',permissions});
          res.setHeader('Set-Cookie',teacherAuth.COOKIE_NAME+'='+token+'; Path=/api; HttpOnly; SameSite=Lax');
          res.setHeader('Content-Type',mimeTypes['.html']);
          return res.end(adminPage);
        }
        const pathname=url.pathname==='/interview'?'/interview.html':decodeURIComponent(url.pathname);
        const file=path.resolve(root,'.'+pathname);
        const type=mimeTypes[path.extname(file)];
        if(!type||!file.startsWith(root+path.sep)||pathname.includes('\\')||pathname.split('/').some(part=>part.startsWith('.'))||
          pathname==='/config.js'||!fs.existsSync(file)||!fs.statSync(file).isFile()){
          res.writeHead(404);return res.end();
        }
        res.setHeader('Content-Type',type);
        return res.end(fs.readFileSync(file));
      }catch(error){return res.status(500).json({ok:false,error:error.message});}
    });
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
    config={enabled:true,origin:'http://127.0.0.1:'+server.address().port};
    return {url:config.origin,fixture,async close(){
      await new Promise(resolve=>server.close(resolve));await db.close();
      if(savedSecret===undefined)delete process.env.TEACHER_SESSION_SECRET;
      else process.env.TEACHER_SESSION_SECRET=savedSecret;
    }};
  }catch(error){
    if(savedSecret===undefined)delete process.env.TEACHER_SESSION_SECRET;
    else process.env.TEACHER_SESSION_SECRET=savedSecret;
    await db.close();throw error;
  }
}
module.exports={start,createFixture};
if(require.main===module)start({port:Number(process.env.INTERVIEW_ROUND3_PORT||3089)}).then(preview=>{
  console.log('학생 '+preview.url+'/student\n관리자 '+preview.url+'/admin');
  process.on('SIGINT',()=>preview.close().then(()=>process.exit(0)));
}).catch(error=>{console.error(error);process.exitCode=1;});
