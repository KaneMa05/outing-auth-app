begin;
set local lock_timeout='5s';
alter table public.ip_live_runs add column session_format text not null default 'legacy' check(session_format in ('legacy','mixed15'));
alter table public.ip_live_runs add column conversation_started_at timestamptz;
-- The signed server actor opts in; students cannot submit this marker in request bodies.
alter function public.ip_mock_test_question_allowed(text,text,text,jsonb) rename to ip_mock_test_question_allowed_before_mixed;
create function public.ip_mock_test_question_allowed(p_mode text,p_id text,p_prompt text,p_actor jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
 select case when p_mode='ai' and p_actor->'testApp'='true'::jsonb and p_actor->'mixed15'='true'::jsonb then true
 else public.ip_mock_test_question_allowed_before_mixed(p_mode,p_id,p_prompt,p_actor) end;
$$;
revoke all on function public.ip_mock_test_question_allowed(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.ip_mock_test_question_allowed(text,text,text,jsonb) to service_role;

create function public.ip_live_mixed_questions(p_track text) returns jsonb
language sql volatile security invoker set search_path='' as $$
 with candidates as materialized (
  select id,prompt,category,revision,row_number() over(partition by category order by random()) as n
  from public.ip_questions where status='published' and length(prompt)<=180 and category in ('job','personality')
   and public.ip_track_matches(p_track,tracks)
 ), chosen as (
  select id,prompt,category,revision,case when category='personality' then n*2-1 when n=1 then 2 else n+2 end as position
  from candidates where (category='personality' and n<=2) or (category='job' and n<=3)
 ) select coalesce(jsonb_agg(to_jsonb(chosen)-'position' order by position),'[]') from chosen;
$$;
revoke all on function public.ip_live_mixed_questions(text) from public,anon,authenticated;
grant execute on function public.ip_live_mixed_questions(text) to service_role;
alter function public.ip_live_service(text,jsonb,jsonb) rename to ip_live_service_before_mixed;
create function public.ip_live_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; v_questions jsonb; member_track text; r public.ip_live_runs; valid boolean;
 mixed boolean:=coalesce(p_actor->'testApp'='true'::jsonb and p_actor->'mixed15'='true'::jsonb,false);
 format jsonb:='{"name":"mixed15","seconds":1200,"minimumSeconds":900,"mainQuestions":5,"personalityQuestions":2,"jobQuestions":3,"maxFollowups":2}';
begin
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
   session_format='mixed15',deadline=created_at+interval '20 minutes' where x.id=(result->'run'->>'id')::uuid returning x.* into r;
  return jsonb_build_object('ok',true,'run',to_jsonb(r),'format',format);
 end if;
 if p_action='begin_clock' then
  if p_actor->>'type' is distinct from 'server' or coalesce(p_actor->>'id','')='' then raise exception 'forbidden';end if;
  select * into r from public.ip_live_runs where id=(p_body->>'runId')::uuid for update;
  if r.id is null or r.session_format<>'mixed15' or r.state<>'active' then raise exception 'session_expired';end if;
  update public.ip_live_runs set conversation_started_at=coalesce(conversation_started_at,now()),
   deadline=coalesce(conversation_started_at,now())+interval '20 minutes' where id=r.id returning * into r;
  return jsonb_build_object('ok',true,'startedAt',r.conversation_started_at,'deadline',r.deadline);
 end if;
 if p_action='closed' and p_body->>'state'='completed' then
  select * into r from public.ip_live_runs where id=(p_body->>'runId')::uuid;
  if r.session_format='mixed15' and (r.conversation_started_at is null or now()<r.conversation_started_at+interval '15 minutes') then raise exception 'minimum_duration_required';end if;
 end if;
 if p_action='save' then
  if p_actor->>'type' is distinct from 'server' or coalesce(p_actor->>'id','')='' then raise exception 'forbidden';end if;
  select * into r from public.ip_live_runs where id=(p_body->>'runId')::uuid for update;
  if r.session_format='mixed15' then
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
-- 20 minutes of 24 kHz PCM16 is 57.6 MB per channel, before WAV header.
do $$ begin
 if to_regclass('storage.buckets') is not null then
  update storage.buckets set file_size_limit=greatest(coalesce(file_size_limit,0),64000000) where id='interview-live';
 end if;
end $$;
-- Keep the existing monthly accounting/locks; only extend stale-voice grace for a larger reservation.
do $$ declare d text:=pg_get_functiondef('public.ip_interview_budget_service(text,jsonb,jsonb)'::regprocedure);begin
 if position('created_at<now()-interval ''12 minutes''' in d)=0 then raise exception 'unexpected_monthly_budget_definition';end if;
 execute replace(d,'created_at<now()-interval ''12 minutes''','created_at<now()-(case when reserved_usd>1.7 then interval ''22 minutes'' when reserved_usd>1.2 then interval ''17 minutes'' else interval ''12 minutes'' end)');
end $$;
commit;
