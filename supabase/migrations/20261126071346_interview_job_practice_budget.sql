begin;
-- Independent ledger survives attempt/audio cleanup and never stores answers or audio.
create table public.ip_job_practice_cost_events (
 event_key text primary key check(event_key ~ '^(report|transcription):[a-f0-9-]{36}$'),
 attempt_id uuid not null, owner_id text not null,
 reserved_usd numeric(12,6) not null check(reserved_usd>0 and reserved_usd<=10),
 charged_usd numeric(12,6) not null check(charged_usd>=0),
 settled boolean not null default false, overrun boolean not null default false,
 event jsonb not null, created_at timestamptz not null default now()
);
create index ip_job_practice_cost_owner_day on public.ip_job_practice_cost_events(owner_id,created_at);
alter table public.ip_job_practice_cost_events enable row level security;
revoke all on public.ip_job_practice_cost_events from public,anon,authenticated;
grant select,insert,update on public.ip_job_practice_cost_events to service_role;

create function public.ip_job_practice_budget_service(p_action text,p_actor jsonb,p_body jsonb default '{}')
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
 if not found or r.execution_token is distinct from (p_body->>'token')::uuid or r.mode<>'job'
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
