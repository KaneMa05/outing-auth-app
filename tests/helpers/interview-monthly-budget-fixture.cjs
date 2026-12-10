'use strict';
const fs=require('node:fs'),{randomUUID}=require('node:crypto');
async function fixture(){
 const {PGlite}=require(process.env.PGLITE_MODULE);const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table ip_openai_practice_attempts(id uuid primary key,owner_id text,execution_token uuid,state text,retain_until timestamptz,report jsonb,created_at timestamptz default now());
 create table ip_live_runs(id uuid primary key,student_id text,state text,retain_until timestamptz);
 create table ip_live_openai_reports(run_id uuid,state text);
 create table ip_job_practice_cost_events(event_key text,attempt_id uuid,owner_id text,reserved_usd numeric,charged_usd numeric,settled boolean,overrun boolean,event jsonb,created_at timestamptz);
 create table ip_live_usage_events(run_id uuid,event_key text,kind text,model text,status text,usage jsonb,rates jsonb,usd numeric,created_at timestamptz);`);
 const id=randomUUID(),token=randomUUID(),runId=randomUUID();
 await db.query("insert into ip_openai_practice_attempts values($1,'student-a',$2,'running',now()+interval '1 day',null,now())",[id,token]);
 await db.query("insert into ip_live_runs values($1,'student-b','active',now()+interval '1 day');",[runId]);
 await db.query("insert into ip_live_openai_reports values($1,'running')",[runId]);
 const migrate=async()=>{await db.exec(fs.readFileSync('supabase/migrations/20261202043802_interview_monthly_budget.sql','utf8'));await db.exec(fs.readFileSync('supabase/migrations/20261202055303_interview_closed_voice_budget_guard.sql','utf8'));};
 const invoke=async(action,body={},actor={type:'server'})=>(await db.query('select ip_interview_budget_service($1,$2::jsonb,$3::jsonb) result',[action,JSON.stringify(actor),JSON.stringify(body)])).rows[0].result;
 return {db,id,token,runId,invoke,migrate};
}
module.exports={fixture};
