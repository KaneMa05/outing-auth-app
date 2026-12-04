'use strict';
const fs=require('node:fs'),{createHash}=require('node:crypto');
const fixed=require('../../lib/interview-fixed-voice.cjs'),scripts=require('../../docs/testing/interview-fixed-voice-v1-script.json');
async function fixture({beforeMigration}={}){
 const {PGlite}=require(process.env.PGLITE_MODULE);const db=new PGlite();
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table public.students(id text primary key,name text,is_active boolean default true,account_type text default 'student',password_hash text);
 grant select on public.students to service_role;
 insert into students(id,name) values('ip-a','QA fixture'),('ip-b','ordinary fixture');
 create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
 for(const file of fs.readdirSync('supabase/migrations').filter(n=>/^\d{14}_(interview_.*|iphone_practice_.*)\.sql$/.test(n)).sort()){
  await beforeMigration?.(db,file);
  if(file.endsWith('_interview_mock_test_question_scope.sql'))for(const q of require('../../lib/interview-test-question-scope.json').questions)await db.query("insert into ip_questions(id,prompt,category,status,tracks) values($1,$2,$3,'published',array['공채'])",[q.id,q.prompt,q.category]);
  let sql=fs.readFileSync('supabase/migrations/'+file,'utf8').replace(/\r\n/g,'\n');
  // Only this disposable database substitutes a synthetic identity for the private account hash.
  // Production allowlist and production identities are never modified or read by these tests.
  if(file.endsWith('_interview_fixed_voice_test.sql')||file.endsWith('_interview_fixed_voice_add_designated_tester.sql'))sql=sql.replace('6633846fdda16c376bd6e082562a4f658d0366c2d8c04dd0d437fb559ec6e0ab',createHash('sha256').update('interview-preview-v1:ip-a').digest('hex'));
  await db.exec(sql);
 }
 for(const q of fixed.plan.questions){
  await db.query("insert into ip_questions(id,prompt,revision,category,status,tracks) values($1,$2,$3,$4,'published',array['공채']) on conflict(id) do update set prompt=excluded.prompt,revision=excluded.revision,category=excluded.category,status=excluded.status,tracks=excluded.tracks",[q.id,q.sourcePrompt,q.revision,q.category]);
  if(q.reference)await db.query('insert into ip_question_examples(question_id,question_prompt,question_category,answer,revision,updated_by) values($1,$2,$3,$4,1,$5)',[q.id,q.sourcePrompt,q.category,scripts.references[q.key].reference.answer,'fixture']);
 }
 await db.exec("insert into ip_members(student_id,track,exam_number,enabled,expires_on,mock_test_enabled,access_product) values('ip-a','공채','QA-A',true,'2099-12-01',true,'interview_package'),('ip-b','공채','QA-B',true,'2099-12-01',true,'interview_package');update ip_settings set enabled=true;");
 const invoke=async(action,actor,body={})=>(await db.query('select ip_live_service($1,$2::jsonb,$3::jsonb) result',[action,JSON.stringify(actor),JSON.stringify(body)])).rows[0].result;
 return {db,invoke};
 }catch(e){await db.close();throw e;}
}
module.exports={fixture};
