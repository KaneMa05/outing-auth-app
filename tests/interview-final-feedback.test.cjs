 'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {createDb}=require('./helpers/interview-db.cjs');
const {LiveEngine,SERVER}=require('../lib/interview-live-engine');
const {createHandler,configuration}=require('../api/interview-live');
const formats=require('../lib/interview-live-format.cjs');
const monthly=require('../lib/interview-monthly-budget.cjs');
const sql=name=>fs.readFileSync('supabase/migrations/'+name,'utf8');
const student={type:'student',id:'ip-a',testApp:true,mixed15:true,focused12:true};
const {jobFeedback,audioSegments}=require('../lib/interview-live-job-feedback.cjs');
const {transcribeSegments}=require('../lib/interview-audio-segments.cjs');
const {createReports}=require('../lib/interview-openai-report.cjs');
const sample=require('./helpers/interview-practice-v05-fixture.json').rocks;
async function fixture(t,{unlimited=false}={}){
 const {db,invoke:prep}=await createDb();t.after(()=>db.close());
 for(const file of ['20261021060740_interview_live_sessions.sql','20261103062625_interview_live_result_reports.sql','20261111043100_interview_live_usage_ledger.sql','20261106061004_interview_openai_live_reports.sql'])await db.exec(sql(file));
 await prep('admin_member_save',{type:'admin',id:'qa'},{targetStudentId:'ip-a',track:'공채',examNumber:'QA',enabled:true,expiresOn:'2099-12-01'});
 await prep('admin_enabled',{type:'admin',id:'qa'},{enabled:true});
 let scope=sql('20261111021951_interview_mock_test_question_scope.sql');
 const rows=[...scope.matchAll(/\('(job|personality)','([^']+)','([^']+)',[123]\)/g)];
 for(const [,category,id,prompt] of rows)await db.query("insert into ip_questions(id,prompt,category,status,tracks) values($1,$2,$3,'published',array['공채'])",[id,prompt,category]);
 // Install the original scope patch for Live; other services are outside this fixture.
 scope=scope.replace("array['ip_live_service','ip_openai_practice_service','ip_practice_cli_service','ip_job_exam_service','ip_personality_service']","array['ip_live_service']");
 await db.exec(scope);await db.exec(sql('20261111043000_interview_test_six_turns.sql'));
 await db.exec(sql('20261102055745_interview_original_source_tracks.sql').split('alter table public.ip_members')[0]+'commit;');
 await db.exec(`create table ip_openai_practice_attempts(id uuid primary key,owner_id text,execution_token uuid,state text,retain_until timestamptz,report jsonb,created_at timestamptz default now());
 create table ip_job_practice_cost_events(event_key text,attempt_id uuid,owner_id text,reserved_usd numeric,charged_usd numeric,settled boolean,overrun boolean,event jsonb,created_at timestamptz);
 create schema storage;create table storage.buckets(id text primary key,file_size_limit bigint);insert into storage.buckets values('interview-live',32000000);`);
 await db.exec(sql('20261130060125_interview_monthly_budget.sql'));
 if(unlimited)await db.exec(sql('20261111062812_interview_test_live_unlimited.sql'));
 await db.exec(sql('20261202011648_interview_mixed_fifteen.sql'));
 await db.exec(sql('20261202020928_interview_focused_twelve.sql'));
 await db.exec(sql('20261202022109_interview_ten_attempts.sql'));
 await db.exec(sql('20261202023958_interview_final_feedback.sql'));
 const rpc=(name,actor)=>async(action,body={})=>(await db.query(`select ${name}($1,$2::jsonb,$3::jsonb) result`,[action,JSON.stringify(actor),JSON.stringify(body)])).rows[0].result;
 const invoke=(action,actor,body)=>rpc('ip_live_service',actor)(action,body);
 return {db,invoke,budget:rpc('ip_interview_budget_service',SERVER)};
}
function pcm(seconds=4){const b=Buffer.alloc(seconds*48000);for(let i=0;i<b.length/2;i++)b.writeInt16LE(Math.round(Math.sin(i*.06)*6000),i*2);return b;}
test('live audio converts 24k to 16k without changing duration and validates all segment boundaries',async()=>{
 const source=pcm(),turns=[{audioStartBytes:0,audioEndBytes:source.length}];const parts=audioSegments(source,turns);
 assert.equal(require('../lib/interview-exam-audio').inspectWav(parts[0]).durationSeconds,4);
 assert.throws(()=>audioSegments(source,[{audioStartBytes:-2,audioEndBytes:20}]),/recording_unavailable/);
 let calls=0;const result=await transcribeSegments(parts,async(_,{pass})=>{calls++;return '독립 전사 '+pass;});
 assert.equal(calls,2);assert.deepEqual(result.transcripts,['독립 전사 0','독립 전사 1']);
});
test('job review reuses v0.5 criteria across main and follow-up audio, with actual quoted evidence',async()=>{
 const audio=pcm(),answer='노출암은 고조에 잠깁니다. 간출암은 기본수준면, 노출암은 평균해면입니다.';
 const run={recording_state:'ready',turns:[{parentQuestionId:sample.id,question:sample.prompt,answer:'기본 답변',audioStartBytes:0,audioEndBytes:96000},{parentQuestionId:sample.id,question:'근거는?',answer:'보완 답변',audioStartBytes:96000,audioEndBytes:192000}]};
 let calls=0,passes=0;const groups=await jobFeedback(run,{loadContext:async()=>({questions:[sample]}),loadAudio:async()=>audio,models:{analyzer:'fake',transcriber:'fake'},transcribe:async()=>{passes++;return answer;},infer:async input=>{calls++;return {assessment:input.criteria.map(c=>({index:c.index,status:'O',quote:answer,reason:'필수 의미를 확인했습니다.',uncertaintyReason:'none',criticalContradiction:false}))};}});
 assert.equal(groups.length,1);assert.deepEqual(groups[0].turnIds,['1','2']);assert.equal(passes,4);assert.equal(calls,1);
 assert.equal(groups[0].basis,'rubric_v05');assert(groups[0].assessment.every(r=>r.status==='O'));assert.equal(groups[0].audit.transcriptSource,'audio');
});
test('missing references or partial recordings hold job facts without any paid work',async()=>{
 for(const run of [{recording_state:'missing'},{recording_state:'ready',recording_partial:true},{recording_state:'ready'}]){
  run.turns=[{parentQuestionId:'q'}];const g=await jobFeedback(run,{loadContext:async()=>({questions:[{id:'q',prompt:'질문',category:'job'}]}),loadAudio:async()=>{throw Error('must_not_fetch');}});
  assert.equal(g[0].status,'review_required');assert(g[0].notice);assert.equal(g[0].assessment.length,0);
 }
});
test('migration exposes trusted context only to the service, permits report transcription budget, and retains extended workflow status',async t=>{
 const f=await fixture(t),{run}=await f.invoke('reserve',student,{requestKey:randomUUID()});
 const turns=[{question:'질문',answer:'답변',complete:true}];
 await f.db.query("update ip_live_runs set state='completed',turns=$2 where id=$1",[run.id,JSON.stringify(turns)]);
 const context=(await f.db.query('select ip_live_feedback_context($1) v',[run.id])).rows[0].v;assert.equal(context.questions.length,5);
 await f.db.exec('set role anon');await assert.rejects(f.db.query('select ip_live_feedback_context($1)',[run.id]),/permission denied/);await f.db.exec('reset role');
 const token=randomUUID(),sourceHash='a'.repeat(64);
 await f.db.query("select ip_live_openai_report_service('claim',$1,$2)",[JSON.stringify(student),JSON.stringify({runId:run.id,token,sourceHash,turns})]);
 const e={runId:run.id,eventKey:'transcription:'+randomUUID(),kind:'transcription',model:'gpt-transcribe',status:'unconfirmed',usage:{submittedSeconds:45},rates:{perMinute:.0045},usd:null};
 const result=await f.budget('reserve',{scope:'live',event:e,reserveUsd:.01});assert(result.allowed);
 await f.db.query("select ip_live_usage_service('record',$1,$2)",[JSON.stringify(SERVER),JSON.stringify(e)]);
 await f.db.query("update ip_live_openai_reports set created_at=now()-interval '3 minutes' where run_id=$1",[run.id]);
 const status=(await f.db.query("select ip_live_openai_report_service('get',$1,$2) v",[JSON.stringify(student),JSON.stringify({runId:run.id})])).rows[0].v;assert.equal(status.processing.state,'running');
});
test('one asynchronous final-report workflow generates global and job feedback once, and repeated reads do not bill again',async()=>{
 const answer='노출암은 고조에 잠깁니다. 간출암은 기본수준면, 노출암은 평균해면입니다.';
 const run={id:randomUUID(),session_format:'focused12',state:'completed',recording_state:'ready',turns:[{parentQuestionId:sample.id,question:sample.prompt,answer,kind:'initial',complete:true,audioStartBytes:0,audioEndBytes:192000}]};
 let claimed=false,processing=null,paid=0,asr=0;const tasks=[];
 const reports=createReports({key:'synthetic-key',model:'fake',transcriberModel:'fake',schedule:work=>tasks.push(work),
  invoke:async(action,actor,b)=>{if(action==='claim'){if(claimed)return {claimed:false,processing};claimed=true;processing={state:'running'};return {claimed:true,processing};}if(action==='complete'){processing={state:'completed',report:b.report};return {processing};}if(action==='unknown')throw Error('unexpected unknown');return {processing};},
  loadContext:async()=>({questions:[sample]}),loadAudio:async()=>pcm(),transcribe:async()=>{asr++;return answer;},
  fetchImpl:async(url,options)=>{paid++;const body=JSON.parse(options.body),input=JSON.parse(body.input);
   const output=input.criteria?{assessment:input.criteria.map(c=>({index:c.index,status:'O',quote:answer,reason:'의미 충족',uncertaintyReason:'none',criticalContradiction:false}))}:
    {summary:'답변을 검토했습니다.',strengths:[],improvements:[],nextPractice:[],groupReviews:input.questionGroups.map(g=>({groupId:g.id,evidence:[{turnId:g.turnIds[0],quote:answer}],remainingDetail:''}))};
   return {ok:true,text:async()=>JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(output)}]}]})};
  }});
 assert.equal((await reports.request(student,run)).state,'running');await Promise.all(tasks);
 assert.equal(processing.state,'completed');assert.equal(processing.report.jobFeedback.length,1);assert.equal(paid,2);assert.equal(asr,2);
 await reports.request(student,run);await reports.get(student,run.id);assert.equal(paid,2);assert.equal(asr,2);
});
