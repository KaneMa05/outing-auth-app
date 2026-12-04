begin;
set local lock_timeout='5s';
-- New scoped reservations persist their allowance; NULL keeps existing runs unchanged.
alter table public.ip_live_runs add column job_followup_limit smallint
 check(job_followup_limit is null or job_followup_limit=1);

-- Keep all prior fixed hashes valid for old workers and archived runs. Only new
-- question-completion reservations receive the revised twelve-step script.
do $$
declare d text:=pg_get_functiondef('public.ip_live_service_before_question_completion(text,jsonb,jsonb)'::regprocedure);
 old_metadata text:='{"id":"fixed-voice-v1","version":"20261203.1","versionHash":"610d3b043257a6c404cf2a39dad3ca6f4df21570189bd86de4551ed08423159f","label":"고정 질문 음성 테스트","minimumSeconds":900,"completionMinimumSeconds":0,"maximumSeconds":1200,"completionPolicy":"questions_complete","answerSilenceSeconds":2,"noAnswerSeconds":2,"mainQuestions":5,"followupsPerQuestion":2,"supplementQuestions":0}';
 new_metadata text:='{"id":"fixed-voice-v1","version":"20261204.1","versionHash":"ba78e7f899258483c8dd22efb21e8ec4d7e42133fa1e229c2a0c847f32e4ce90","label":"고정 질문 음성 테스트","minimumSeconds":900,"completionMinimumSeconds":0,"maximumSeconds":1200,"completionPolicy":"questions_complete","answerSilenceSeconds":2,"noAnswerSeconds":2,"mainQuestions":5,"followupsPerQuestion":2,"supplementQuestions":0,"maxFollowupsByCategory":{"job":1,"personality":2},"plannedQuestions":12}';
 old_authorize text:='(r.test_scenario_version is distinct from ''15f0af6cbe5c1a9c1f2b648f4a5613759318e70a152b01b2eb5fa1b4b5811702'' and r.test_scenario_version is distinct from ''610d3b043257a6c404cf2a39dad3ca6f4df21570189bd86de4551ed08423159f'')';
 new_authorize text:='(r.test_scenario_version is distinct from ''15f0af6cbe5c1a9c1f2b648f4a5613759318e70a152b01b2eb5fa1b4b5811702'' and r.test_scenario_version is distinct from ''610d3b043257a6c404cf2a39dad3ca6f4df21570189bd86de4551ed08423159f'' and r.test_scenario_version is distinct from ''ba78e7f899258483c8dd22efb21e8ec4d7e42133fa1e229c2a0c847f32e4ce90'')';
begin
 if position(old_metadata in d)=0 or position(old_authorize in d)=0 then raise exception 'unexpected_fixed_followup_definition';end if;
 execute replace(replace(d,quote_literal(old_metadata)||'::jsonb',
  'case when p_actor->''testApp''=''true''::jsonb and p_actor->''jobFollowupLimit''=''1''::jsonb then '||quote_literal(new_metadata)||'::jsonb else '||quote_literal(old_metadata)||'::jsonb end'),old_authorize,new_authorize);
end $$;

-- Completion validates variable-size fixed groups and rejects extra job follow-ups
-- on new random runs. Historical runs retain their old two-follow-up sequence.
do $$
declare d text:=pg_get_functiondef('public.ip_live_planned_questions_complete(public.ip_live_runs)'::regprocedure);
 old_loop text:='for ti in 0..2 loop';
 new_loop text:='for ti in 0..(case when p_run.job_followup_limit=1 and q->>''category''=''job'' then 1 else 2 end) loop';
 old_random text:='q:=p_run.questions->qi;
   if coalesce(q->>''id'','''')='''' or not exists(';
 new_random text:='q:=p_run.questions->qi;
   if p_run.job_followup_limit=1 and q->>''category''=''job'' and
    (select count(*) from jsonb_array_elements(p_run.turns) turn
     where turn->>''parentQuestionId''=q->>''id'' and turn->>''kind''=''followup'')>1 then return false;end if;
   if coalesce(q->>''id'','''')='''' or not exists(';
begin
 if position(old_loop in d)=0 or position(old_random in d)=0 then raise exception 'unexpected_planned_followup_definition';end if;
 execute replace(replace(d,old_loop,new_loop),old_random,new_random);
end $$;

alter function public.ip_live_service(text,jsonb,jsonb) rename to ip_live_service_before_job_followup_limit;
create function public.ip_live_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; r public.ip_live_runs;
 scoped boolean:=coalesce(p_actor->'testApp'='true'::jsonb and p_actor->'questionsComplete'='true'::jsonb and p_actor->'jobFollowupLimit'='1'::jsonb,false);
begin
 -- Delegate every ownership, enrollment, test-account, source, quota and unsafe
 -- retry check before assigning the new allowance. No historical row backfill.
 result:=public.ip_live_service_before_job_followup_limit(p_action,p_actor,p_body);
 if scoped and p_action='reserve' then
  select * into r from public.ip_live_runs where id=(result->'run'->>'id')::uuid for update;
  if r.completion_policy='questions_complete' and (r.session_format='focused12' or
   (r.session_format='mixed15' and r.test_scenario_id='fixed-voice-v1' and r.test_scenario_version='ba78e7f899258483c8dd22efb21e8ec4d7e42133fa1e229c2a0c847f32e4ce90')) then
   update public.ip_live_runs set job_followup_limit=1 where id=r.id returning * into r;
   result:=jsonb_set(result,'{run}',to_jsonb(r)||jsonb_build_object('quotaVersion',1));
  end if;
 end if;
 if scoped and p_action in ('ready','reserve') and result->'format'->>'completionPolicy'='questions_complete' then
  result:=jsonb_set(result,'{format,maxFollowupsByCategory}','{"job":1,"personality":2}'::jsonb);
 end if;
 return result;
end $$;
revoke all on function public.ip_live_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_service(text,jsonb,jsonb) to service_role;
comment on column public.ip_live_runs.job_followup_limit is 'Persisted job follow-up maximum for new scoped test-app interviews. NULL retains existing runs. Personality allowance stays two.';
commit;
