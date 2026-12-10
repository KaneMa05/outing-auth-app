begin;
alter table public.ip_openai_practice_attempts
 add column record_first boolean not null default false,
 add column recording jsonb,
 add column recorded_at timestamptz,
 add column feedback_requested_at timestamptz,
 add column feedback_completed_at timestamptz;

-- Private, owner-scoped workflow. Existing reports and legacy submissions stay readable.
create function public.ip_practice_record_service(p_action text,p_actor jsonb,p_body jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.ip_openai_practice_attempts; result jsonb; v jsonb:=p_body->'recording';
begin
 if p_action in ('get','create','record_create','feedback_claim') then
  if p_actor->>'type' is distinct from 'student' or p_actor->'testApp' is distinct from 'true'::jsonb then raise exception 'forbidden';end if;
  if p_action in ('create','record_create') then
   perform pg_catalog.pg_advisory_xact_lock(214637031);
   select * into r from public.ip_openai_practice_attempts where id=(p_body->>'id')::uuid;
   if found and r.record_first is distinct from (p_action='record_create') then raise exception 'idempotency_conflict';end if;
   result:=public.ip_openai_practice_service('create',p_actor,p_body);
   if p_action='record_create' then update public.ip_openai_practice_attempts set record_first=true where id=(p_body->>'id')::uuid and owner_id=p_actor->>'id';end if;
   return result;
  end if;
  result:=public.ip_practice_progress_service('get',p_actor,p_body);
  if p_action='get' then
   select * into r from public.ip_openai_practice_attempts where id=(p_body->>'id')::uuid and owner_id=p_actor->>'id' and retain_until>now();
   if not found then raise exception 'not_found';end if;
   if not r.record_first then return result;end if;
   return result||jsonb_build_object('report',case when r.state='completed' then r.report-'audit' else null end,'progress',r.progress,'workflow','record_first','phase',case when r.feedback_requested_at is null then 'recording' else 'feedback' end,
    'recording',case when r.recording is null then null else jsonb_build_object('text',r.recording->>'text','notice',r.recording->>'notice') end,
    'state',case when r.feedback_requested_at is null and r.recorded_at is not null then case when length(coalesce(r.recording->>'text',''))>0 then 'recorded' else 'record_unavailable' end else r.state end);
  end if;
  perform pg_catalog.pg_advisory_xact_lock(214637031);
  select * into r from public.ip_openai_practice_attempts where id=(p_body->>'id')::uuid and owner_id=p_actor->>'id' and retain_until>now() for update;
  if not found then raise exception 'not_found';end if;
  if not r.record_first then raise exception 'invalid_request';end if;
  if r.feedback_requested_at is not null then return jsonb_build_object('ok',true,'claimed',false);end if;
  if r.state<>'completed' or r.recorded_at is null or length(coalesce(r.recording->>'text',''))=0 then raise exception 'record_not_ready';end if;
  if (select count(*) from public.ip_openai_practice_attempts where owner_id=r.owner_id and state='running' and started_at>now()-interval '4 minutes')>=6 then raise exception 'queue_full';end if;
  update public.ip_openai_practice_attempts set state='running',execution_token=(p_body->>'token')::uuid,started_at=now(),feedback_requested_at=now(),progress=null where id=r.id;
  return jsonb_build_object('ok',true,'claimed',true,'question',r.question,'recording',r.recording,'audioHash',r.audio_hash);
 end if;
 if p_actor->>'type' is distinct from 'server' or p_body->'testApp' is distinct from 'true'::jsonb then raise exception 'forbidden';end if;
 select * into r from public.ip_openai_practice_attempts where id=(p_body->>'id')::uuid for update;
 if not found or not r.record_first or r.state<>'running' or r.execution_token is distinct from (p_body->>'token')::uuid or r.retain_until<=now() then raise exception 'lease_lost';end if;
 if p_action='record_complete' then
  if r.feedback_requested_at is not null or jsonb_typeof(v) is distinct from 'object' or octet_length(v::text)>60000
   or jsonb_typeof(v->'text') is distinct from 'string' or length(v->>'text')>12000
   or jsonb_typeof(v->'notice') is distinct from 'string' or length(v->>'notice')>500
   or jsonb_typeof(v->'model') is distinct from 'string' or length(v->>'model') not between 1 and 120
   or exists(select 1 from jsonb_object_keys(v) k where k not in ('text','notice','model')) then raise exception 'invalid_recording';end if;
  update public.ip_openai_practice_attempts set recording=v,recorded_at=now(),state='completed',progress=null where id=r.id;
  return jsonb_build_object('ok',true);
 elsif p_action='feedback_complete' then
  if r.feedback_requested_at is null then raise exception 'invalid_request';end if;
  result:=public.ip_openai_practice_service('complete',p_actor,p_body);
  update public.ip_openai_practice_attempts set feedback_completed_at=now() where id=r.id;
  return result;
 end if;
 raise exception 'unsupported_action';
end $$;
revoke all on function public.ip_practice_record_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_practice_record_service(text,jsonb,jsonb) to service_role;

-- Share the existing global ledger with both modes of the record-first workflow.
create or replace function public.ip_job_practice_budget_service(p_action text,p_actor jsonb,p_body jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.ip_openai_practice_attempts; old public.ip_job_practice_cost_events;
 e jsonb:=p_body->'event'; k text:=e->>'eventKey'; n numeric; actual numeric;
 lim jsonb:=p_body->'limits'; day_limit numeric; total_limit numeric; student_limit numeric;
 total_used numeric; day_used numeric; student_used numeric; blocked boolean;
 day_start timestamptz:=date_trunc('day',now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
 if p_actor->>'type' is distinct from 'server' or p_body->'testApp' is distinct from 'true'::jsonb then raise exception 'forbidden'; end if;
 if p_action not in ('reserve','settle') or p_action is null then raise exception 'unsupported_action'; end if;
 if jsonb_typeof(e) is distinct from 'object' or octet_length(e::text)>6000
  or k is null or k!~'^(report|transcription):[a-f0-9-]{36}$'
  or coalesce(e->>'kind','') not in ('backend','transcription')
  or coalesce(e->>'status','') not in ('unconfirmed','reported','estimated','unpriced')
  or jsonb_typeof(e->'model') is distinct from 'string' or length(e->>'model') not between 1 and 120
  or jsonb_typeof(e->'usage') is distinct from 'object' or jsonb_typeof(e->'rates') is distinct from 'object'
  or (jsonb_typeof(e->'usd') is distinct from 'number' and jsonb_typeof(e->'usd') is distinct from 'null')
  then raise exception 'invalid_usage'; end if;
 if e->'usd'<>'null'::jsonb and ((e->>'usd')::numeric<0 or (e->>'usd')::numeric>1000) then raise exception 'invalid_usage';end if;
 -- Serialize reserve AND settle globally: concurrent students cannot oversubscribe a cap.
 perform pg_catalog.pg_advisory_xact_lock(214637046);
 select * into r from public.ip_openai_practice_attempts where id=(p_body->>'id')::uuid for update;
 if not found or r.execution_token is distinct from (p_body->>'token')::uuid or (r.mode<>'job' and not (r.record_first and r.mode='personality'))
  or (p_action='reserve' and (r.state<>'running' or r.retain_until<=now())) then raise exception 'lease_lost';end if;
 select * into old from public.ip_job_practice_cost_events where event_key=k;
 if p_action='reserve' then
  if found then return jsonb_build_object('ok',true,'allowed',false,'reason','already_reserved');end if;
  if e->>'status'<>'unconfirmed' or e->'usd'<>'null'::jsonb
   or jsonb_typeof(p_body->'reserveUsd') is distinct from 'number'
   or jsonb_typeof(lim->'dailyUsd') is distinct from 'number'
   or jsonb_typeof(lim->'totalUsd') is distinct from 'number'
   or jsonb_typeof(lim->'studentDailyUsd') is distinct from 'number' then raise exception 'invalid_budget';end if;
  n:=(p_body->>'reserveUsd')::numeric;day_limit:=(lim->>'dailyUsd')::numeric;
  total_limit:=(lim->>'totalUsd')::numeric;student_limit:=(lim->>'studentDailyUsd')::numeric;
  if n<=0 or n>10 or day_limit not between 0 and 200 or total_limit not between 0 and 200
   or student_limit not between 0 and 200 then raise exception 'invalid_budget';end if;
  n:=ceil(n*1000000)/1000000;
  select coalesce(sum(charged_usd),0),coalesce(sum(charged_usd) filter(where created_at>=day_start),0),
   coalesce(sum(charged_usd) filter(where created_at>=day_start and owner_id=r.owner_id),0),coalesce(bool_or(overrun),false)
   into total_used,day_used,student_used,blocked from public.ip_job_practice_cost_events;
  if blocked or total_used+n>total_limit or day_used+n>day_limit or student_used+n>student_limit then
   return jsonb_build_object('ok',true,'allowed',false,'reason','budget_limit');end if;
  insert into public.ip_job_practice_cost_events(event_key,attempt_id,owner_id,reserved_usd,charged_usd,event)
   values(k,r.id,r.owner_id,n,n,e);
  return jsonb_build_object('ok',true,'allowed',true);
 end if;
 if old.event_key is null or old.attempt_id<>r.id or old.owner_id<>r.owner_id
  or old.event->>'kind' is distinct from e->>'kind' or old.event->>'model' is distinct from e->>'model' then raise exception 'lease_lost';end if;
 -- Only a reported amount releases the reserve. Estimated/lost usage remains reserved.
 if old.settled then return jsonb_build_object('ok',true);end if;
 actual:=case when e->>'status'='reported' and e->'usd'<>'null'::jsonb then ceil((e->>'usd')::numeric*1000000)/1000000 else old.reserved_usd end;
 update public.ip_job_practice_cost_events set event=e,charged_usd=actual,
  settled=e->>'status'='reported' and e->'usd'<>'null'::jsonb,overrun=actual>old.reserved_usd where event_key=k;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.ip_job_practice_budget_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_job_practice_budget_service(text,jsonb,jsonb) to service_role;

commit;
