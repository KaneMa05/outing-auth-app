begin;
set local lock_timeout='5s';

-- Reorder only a newly reserved, explicitly opted-in random mock interview.
-- Selection, admission, enrollment, ownership, quota and fixed-plan validation
-- remain in the existing service. Already active runs and history are never
-- rewritten. Fixed voice QA already uses job/job/job/personality/personality.
alter function public.ip_live_service(text,jsonb,jsonb) rename to ip_live_service_before_job_first_order;
create function public.ip_live_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; r public.ip_live_runs; ordered_questions jsonb;
begin
 result:=public.ip_live_service_before_job_first_order(p_action,p_actor,p_body);
 if p_action='reserve' and p_actor->>'type'='student'
  and p_actor->'questionsComplete'='true'::jsonb and p_actor->'focused12'='true'::jsonb then
  select * into r from public.ip_live_runs where id=(result->'run'->>'id')::uuid
   and student_id=p_actor->>'id' and request_key=(p_body->>'requestKey')::uuid for update;
  if r.id is null then raise exception 'invalid_request';end if;
  if r.state='starting' and r.conversation_started_at is null
   and r.completion_policy='questions_complete' and r.session_format='focused12'
   and r.test_scenario_id is null then
   if jsonb_typeof(r.questions) is distinct from 'array' or jsonb_array_length(r.questions)<>5
    or (select count(*) from jsonb_array_elements(r.questions) q where q->>'category'='job')<>3
    or (select count(*) from jsonb_array_elements(r.questions) q where q->>'category'='personality')<>2 then
    raise exception 'questions_unavailable';
   end if;
   select jsonb_agg(question order by case when question->>'category'='job' then 0 else 1 end,ordinality)
    into ordered_questions from jsonb_array_elements(r.questions) with ordinality q(question,ordinality);
   update public.ip_live_runs set questions=ordered_questions,current_question=ordered_questions->0->>'prompt'
    where id=r.id returning * into r;
   -- Keep any existing service response extensions, including quotaVersion.
   result:=jsonb_set(result,'{run}',(result->'run')||to_jsonb(r));
  end if;
 end if;
 return result;
end $$;
revoke all on function public.ip_live_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_service(text,jsonb,jsonb) to service_role;
commit;
