begin;
set local lock_timeout='5s';
-- Opt-in only; existing formats and existing runs retain their timing.
alter table public.ip_live_runs drop constraint ip_live_runs_session_format_check;
alter table public.ip_live_runs add constraint ip_live_runs_session_format_check check(session_format in ('legacy','mixed15','focused12'));
create or replace function public.ip_live_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; v_questions jsonb; member_track text; r public.ip_live_runs; valid boolean;
 mixed boolean:=coalesce((p_actor->'testApp'='true'::jsonb and p_actor->'mixed15'='true'::jsonb) or p_actor->'focused12'='true'::jsonb,false);
 focused boolean:=coalesce(p_actor->'focused12'='true'::jsonb,false);
 format jsonb:='{"name":"mixed15","seconds":1200,"minimumSeconds":900,"mainQuestions":5,"personalityQuestions":2,"jobQuestions":3,"maxFollowups":2}';
begin
 if focused then format:='{"name":"focused12","seconds":900,"targetSeconds":720,"minimumSeconds":720,"answerSeconds":90,"mainQuestions":5,"personalityQuestions":2,"jobQuestions":3,"maxFollowups":2}';end if;
 if p_action in ('ready','reserve') and mixed then
  -- Existing enrollment, ownership, active-run, quota and concurrency rules run first.
  result:=public.ip_live_service_before_mixed(p_action,p_actor,p_body);
  select track into member_track from public.ip_members where student_id=p_actor->>'id';
  v_questions:=public.ip_live_mixed_questions(member_track);
  valid:=jsonb_array_length(v_questions)=5
   and (select count(*) from jsonb_array_elements(v_questions) q where q->>'category'='personality')=2
   and (select count(*) from jsonb_array_elements(v_questions) q where q->>'category'='job')=3;
  if p_action='ready' then
   return result||jsonb_build_object('format',format,'ready',coalesce((result->>'ready')::boolean,false) and valid,
    'reason',case when result->'ready'='true'::jsonb and not valid then 'questions_unavailable' else result->>'reason' end);
  end if;
  if not valid then raise exception 'questions_unavailable';end if;
  update public.ip_live_runs x set questions=v_questions,current_question=v_questions->0->>'prompt',
   session_format=case when focused then 'focused12' else 'mixed15' end,deadline=created_at+case when focused then interval '15 minutes' else interval '20 minutes' end where x.id=(result->'run'->>'id')::uuid returning x.* into r;
  return jsonb_build_object('ok',true,'run',to_jsonb(r),'format',format);
 end if;
 if p_action='begin_clock' then
  if p_actor->>'type' is distinct from 'server' or coalesce(p_actor->>'id','')='' then raise exception 'forbidden';end if;
  select * into r from public.ip_live_runs where id=(p_body->>'runId')::uuid for update;
  if r.id is null or r.session_format not in ('mixed15','focused12') or r.state<>'active' then raise exception 'session_expired';end if;
  update public.ip_live_runs set conversation_started_at=coalesce(conversation_started_at,now()),
   deadline=coalesce(conversation_started_at,now())+case when r.session_format='focused12' then interval '15 minutes' else interval '20 minutes' end where id=r.id returning * into r;
  return jsonb_build_object('ok',true,'startedAt',r.conversation_started_at,'deadline',r.deadline);
 end if;
 if p_action='closed' and p_body->>'state'='completed' then
  select * into r from public.ip_live_runs where id=(p_body->>'runId')::uuid;
  if r.session_format in ('mixed15','focused12') and (r.conversation_started_at is null or now()<r.conversation_started_at+case when r.session_format='focused12' then interval '720 seconds' else interval '15 minutes' end) then raise exception 'minimum_duration_required';end if;
 end if;
 if p_action='save' then
  if p_actor->>'type' is distinct from 'server' or coalesce(p_actor->>'id','')='' then raise exception 'forbidden';end if;
  select * into r from public.ip_live_runs where id=(p_body->>'runId')::uuid for update;
  if r.session_format in ('mixed15','focused12') then
   if r.state not in ('active','closing') then raise exception 'session_expired';end if;
   if jsonb_typeof(p_body->'turns') is distinct from 'array' or jsonb_array_length(p_body->'turns')>241
    or octet_length((p_body->'turns')::text)>720000 then raise exception 'invalid_request';end if;
   update public.ip_live_runs set turns=p_body->'turns',current_question=left(p_body->>'currentQuestion',4000) where id=r.id;
   return jsonb_build_object('ok',true);
  end if;
 end if;
 return public.ip_live_service_before_mixed(p_action,p_actor,p_body);
end $$;
revoke all on function public.ip_live_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_service(text,jsonb,jsonb) to service_role;
commit;
