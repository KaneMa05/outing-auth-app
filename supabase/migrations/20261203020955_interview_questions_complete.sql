begin;
set local lock_timeout='5s';

-- NULL preserves historical and already-running sessions, including old workers
-- reserving during the migration/deployment gap. Only the trusted backend actor
-- can opt a new scoped reservation into the revised completion policy.
alter table public.ip_live_runs add column completion_policy text
 check(completion_policy is null or completion_policy='questions_complete');

create function public.ip_live_planned_questions_complete(p_run public.ip_live_runs)
returns boolean language plpgsql stable security invoker set search_path='' as $$
declare q jsonb; t jsonb; qi integer; ti integer; pos integer:=0; suffix text; no_answer boolean;
begin
 if p_run.completion_policy is distinct from 'questions_complete' or p_run.conversation_started_at is null
  or jsonb_typeof(p_run.questions) is distinct from 'array' or jsonb_array_length(p_run.questions)<>5
  or jsonb_typeof(p_run.turns) is distinct from 'array' then return false;end if;
 if p_run.test_scenario_id='fixed-voice-v1' and p_run.session_format='mixed15' then
  if jsonb_array_length(p_run.turns) not between 5 and 15 then return false;end if;
  for qi in 0..4 loop
   q:=p_run.questions->qi;
   if coalesce(q->>'id','')='' or coalesce(q->>'fixedKey','')='' then return false;end if;
   for ti in 0..2 loop
    t:=p_run.turns->pos;
    no_answer:=t->>'completionReason'='no_answer';
    suffix:=case ti when 0 then '-M' when 1 then '-F1' else '-F2' end;
    if t->>'parentQuestionId' is distinct from q->>'id'
     or t->>'fixedStepId' is distinct from ((q->>'fixedKey')||suffix)
     or t->>'kind' is distinct from (case ti when 0 then 'initial' else 'followup' end)
     or t->'complete' is distinct from 'true'::jsonb
     or jsonb_typeof(t->'answer') is distinct from 'string'
     or (length(btrim(t->>'answer'))=0 and not coalesce(no_answer,false))
     or (coalesce(no_answer,false) and (length(btrim(t->>'answer'))<>0
      or t->'questionDelivered' is distinct from 'true'::jsonb
      or jsonb_typeof(t->'noAnswerWaitSeconds') is distinct from 'number'
      or coalesce((t->>'noAnswerWaitSeconds')::numeric,0)<2))
     or t->>'testMode' is distinct from 'fixed_voice'
     or t->>'testScenarioVersion' is distinct from p_run.test_scenario_version
     or t->'supplemental'='true'::jsonb or coalesce(t->>'fixedCycle','0')<>'0' then return false;end if;
    pos:=pos+1;
    -- An explicitly observed no-answer ends only this planned main's branch.
    if no_answer then exit;end if;
   end loop;
  end loop;
  return pos=jsonb_array_length(p_run.turns);
 elsif p_run.session_format='focused12' and p_run.test_scenario_id is null then
  -- The existing 90-second timeout may complete an unanswered main question.
  for qi in 0..4 loop
   q:=p_run.questions->qi;
   if coalesce(q->>'id','')='' or not exists(
    select 1 from jsonb_array_elements(p_run.turns) turn
    where turn->>'parentQuestionId'=q->>'id' and turn->>'kind'='initial' and turn->'complete'='true'::jsonb
     and jsonb_typeof(turn->'answer')='string'
     and (length(btrim(turn->>'answer'))>0 or turn->>'completionReason'='answer_limit'
      or (turn->>'completionReason'='no_answer' and turn->'questionDelivered'='true'::jsonb
       and jsonb_typeof(turn->'noAnswerWaitSeconds')='number' and (turn->>'noAnswerWaitSeconds')::numeric>=2))
   ) then return false;end if;
  end loop;
  return true;
 end if;
 return false;
end $$;
revoke all on function public.ip_live_planned_questions_complete(public.ip_live_runs) from public,anon,authenticated;
grant execute on function public.ip_live_planned_questions_complete(public.ip_live_runs) to service_role;

-- Change only the known minimum guard, retaining all existing service layers.
-- Completed history remains recoverable without re-validating its old turns.
do $$
declare
 d text:=pg_get_functiondef('public.ip_live_service_before_allowance(text,jsonb,jsonb)'::regprocedure);
 previous_close_select text:='if p_action=''closed'' and p_body->>''state''=''completed'' then
  select * into r from public.ip_live_runs where id=(p_body->>''runId'')::uuid;';
 next_close_select text:='if p_action=''closed'' and p_body->>''state''=''completed'' then
  select * into r from public.ip_live_runs where id=(p_body->>''runId'')::uuid for update;';
 previous_guard text:='if r.session_format in (''mixed15'',''focused12'') and (r.conversation_started_at is null or now()<r.conversation_started_at+case when r.session_format=''focused12'' then interval ''720 seconds'' else interval ''15 minutes'' end) then raise exception ''minimum_duration_required'';end if;';
 next_guard text:='if r.completion_policy=''questions_complete'' and (r.session_format=''focused12'' or (r.session_format=''mixed15'' and r.test_scenario_id=''fixed-voice-v1'')) then
   if r.state<>''completed'' and not public.ip_live_planned_questions_complete(r) then raise exception ''planned_questions_required'';end if;
  elsif r.session_format in (''mixed15'',''focused12'') and (r.conversation_started_at is null or now()<r.conversation_started_at+case when r.session_format=''focused12'' then interval ''720 seconds'' else interval ''15 minutes'' end) then raise exception ''minimum_duration_required'';end if;';
begin
 if position(previous_guard in d)=0 or position(previous_close_select in d)=0 then raise exception 'unexpected_live_minimum_definition';end if;
 execute replace(replace(d,previous_guard,next_guard),previous_close_select,next_close_select);
end $$;

-- Old workers still receive the original fixed plan metadata/hash. New trusted
-- actors receive the revised version; no historical scenario hashes are edited.
do $$
declare
 d text:=pg_get_functiondef('public.ip_live_service(text,jsonb,jsonb)'::regprocedure);
 first_branch text:='begin
 if p_action=''fixed_test_available'' then';
 next_metadata text:='{"id":"fixed-voice-v1","version":"20261203.1","versionHash":"610d3b043257a6c404cf2a39dad3ca6f4df21570189bd86de4551ed08423159f","label":"고정 질문 음성 테스트","minimumSeconds":900,"completionMinimumSeconds":0,"maximumSeconds":1200,"completionPolicy":"questions_complete","answerSilenceSeconds":2,"noAnswerSeconds":2,"mainQuestions":5,"followupsPerQuestion":2,"supplementQuestions":0}';
 previous_authorize text:='r.test_scenario_version is distinct from ''15f0af6cbe5c1a9c1f2b648f4a5613759318e70a152b01b2eb5fa1b4b5811702''';
 next_authorize text:='(r.test_scenario_version is distinct from ''15f0af6cbe5c1a9c1f2b648f4a5613759318e70a152b01b2eb5fa1b4b5811702'' and r.test_scenario_version is distinct from ''610d3b043257a6c404cf2a39dad3ca6f4df21570189bd86de4551ed08423159f'')';
 previous_reserve text:='test_scenario_version=''15f0af6cbe5c1a9c1f2b648f4a5613759318e70a152b01b2eb5fa1b4b5811702''';
 next_reserve text:='test_scenario_version=metadata->>''versionHash''';
begin
 if position(first_branch in d)=0 or position(previous_authorize in d)=0 or position(previous_reserve in d)=0 then raise exception 'unexpected_fixed_completion_definition';end if;
 d:=replace(d,first_branch,'begin
 if p_actor->''questionsComplete''=''true''::jsonb then metadata:='||quote_literal(next_metadata)||'::jsonb;end if;
 if p_action=''fixed_test_available'' then');
 execute replace(replace(d,previous_authorize,next_authorize),previous_reserve,next_reserve);
end $$;

alter function public.ip_live_service(text,jsonb,jsonb) rename to ip_live_service_before_question_completion;
create function public.ip_live_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; r public.ip_live_runs;
 opt_in boolean:=coalesce(p_actor->'questionsComplete'='true'::jsonb,false);
begin
 -- Authenticate, verify enrollment, enforce allowance/admission and authorize
 -- the fixed tester through the unchanged existing service before adding policy.
 result:=public.ip_live_service_before_question_completion(p_action,p_actor,p_body);
 if opt_in and p_action='reserve' then
  select * into r from public.ip_live_runs where id=(result->'run'->>'id')::uuid for update;
  if r.session_format='focused12' or (r.session_format='mixed15' and r.test_scenario_id='fixed-voice-v1') then
   update public.ip_live_runs set completion_policy='questions_complete' where id=r.id returning * into r;
   result:=jsonb_set(result,'{run}',to_jsonb(r)||jsonb_build_object('quotaVersion',1));
  end if;
 end if;
 if opt_in and p_action in ('ready','reserve') and jsonb_typeof(result->'format')='object'
  and (p_actor->'focused12'='true'::jsonb or p_actor->>'fixedVoiceTest'='fixed-voice-v1') then
  result:=jsonb_set(result,'{format}',(result->'format')||jsonb_build_object('completionPolicy','questions_complete','completionMinimumSeconds',0,'answerSilenceSeconds',2,'noAnswerSeconds',2));
 end if;
 return result;
end $$;
revoke all on function public.ip_live_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_service(text,jsonb,jsonb) to service_role;
comment on column public.ip_live_runs.completion_policy is 'Trusted backend opt-in for newly reserved scoped interviews; NULL retains legacy timing and existing history.';
commit;
