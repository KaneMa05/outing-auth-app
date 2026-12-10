begin;
set local lock_timeout='5s';

-- NULL is deliberate: existing active sessions and their saved history retain
-- the two-second policy. Only a trusted new reservation can opt into four.
alter table public.ip_live_runs add column no_answer_seconds smallint
 check(no_answer_seconds is null or no_answer_seconds in (2,4));

do $$
declare d text:=pg_get_functiondef('public.ip_live_planned_questions_complete(public.ip_live_runs)'::regprocedure);
 old_fixed text:='coalesce((t->>''noAnswerWaitSeconds'')::numeric,0)<2';
 old_focused text:='(turn->>''noAnswerWaitSeconds'')::numeric>=2';
begin
 if position(old_fixed in d)=0 or position(old_focused in d)=0 then raise exception 'unexpected_no_answer_completion_guard';end if;
 execute replace(replace(d,old_fixed,'coalesce((t->>''noAnswerWaitSeconds'')::numeric,0)<coalesce(p_run.no_answer_seconds,2)'),old_focused,'(turn->>''noAnswerWaitSeconds'')::numeric>=coalesce(p_run.no_answer_seconds,2)');
end $$;

alter function public.ip_live_service(text,jsonb,jsonb) rename to ip_live_service_before_answer_start_wait;
create function public.ip_live_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; r public.ip_live_runs;
 use_four boolean:=coalesce(p_actor->'questionsComplete'='true'::jsonb and p_actor->'noAnswerSeconds'='4'::jsonb,false);
begin
 -- Preserve every existing identity, eligibility, enrollment, allowance,
 -- source/hash, unsafe-retry and admission guard before assigning timing.
 result:=public.ip_live_service_before_answer_start_wait(p_action,p_actor,p_body);
 if use_four and p_action='reserve' then
  select * into r from public.ip_live_runs where id=(result->'run'->>'id')::uuid for update;
  if r.completion_policy='questions_complete' and (r.session_format='focused12' or (r.session_format='mixed15' and r.test_scenario_id='fixed-voice-v1')) then
   update public.ip_live_runs set no_answer_seconds=4 where id=r.id returning * into r;
   result:=jsonb_set(result,'{run}',to_jsonb(r)||jsonb_build_object('quotaVersion',1));
  end if;
 end if;
 if use_four and (p_actor->'focused12'='true'::jsonb or p_actor->>'fixedVoiceTest'='fixed-voice-v1') then
  if p_action in ('ready','reserve') and result->'format'->>'completionPolicy'='questions_complete' then
   result:=jsonb_set(result,'{format,noAnswerSeconds}','4'::jsonb);
  end if;
  if p_action in ('fixed_test_available','ready','reserve') and result->'testScenario'->>'completionPolicy'='questions_complete' then
   result:=jsonb_set(result,'{testScenario,noAnswerSeconds}','4'::jsonb);
  end if;
 end if;
 return result;
end $$;
revoke all on function public.ip_live_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_service(text,jsonb,jsonb) to service_role;
comment on column public.ip_live_runs.no_answer_seconds is 'Persisted answer-start silence policy. NULL retains historical two seconds; trusted new scoped reservations select four. Answer-end quiet remains two seconds.';
commit;
