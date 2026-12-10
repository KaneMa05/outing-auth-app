begin;
-- One private budget for all interview-practice and Live API calls. No answer/audio content.
create table public.ip_interview_budget_settings (
 id boolean primary key default true check(id), monthly_usd numeric(12,6) not null default 200 check(monthly_usd between 0 and 200),
 reset_day integer not null default 1 check(reset_day between 1 and 28)
);
insert into public.ip_interview_budget_settings(id) values(true);
create table public.ip_interview_cost_events (
 scope text not null check(scope in ('practice','live')), source_id uuid not null, event_key text not null,
 owner_id text not null, reserved_usd numeric(16,9) not null check(reserved_usd>0 and reserved_usd<=10),
 charged_usd numeric(16,9) not null check(charged_usd>=0), settled boolean not null default false,
 overrun boolean not null default false, event jsonb not null, created_at timestamptz not null default now(),
 primary key(scope,source_id,event_key)
);
create index ip_interview_cost_period on public.ip_interview_cost_events(created_at);
-- Reconcile API-project spend outside these routes before rollout (SQL/operator only).
create table public.ip_interview_budget_adjustments (
 id uuid primary key default gen_random_uuid(), usd numeric(16,9) not null check(usd>=0),
 note text not null check(length(note) between 1 and 500), created_at timestamptz not null default now()
);
alter table public.ip_interview_budget_settings enable row level security;
alter table public.ip_interview_cost_events enable row level security;
alter table public.ip_interview_budget_adjustments enable row level security;
revoke all on public.ip_interview_budget_settings,public.ip_interview_cost_events,public.ip_interview_budget_adjustments from public,anon,authenticated;
grant select,insert,update on public.ip_interview_budget_settings,public.ip_interview_cost_events,public.ip_interview_budget_adjustments to service_role;

-- Carry forward existing known costs exactly once. Unknown historical usage stays reserved.
insert into public.ip_interview_cost_events(scope,source_id,event_key,owner_id,reserved_usd,charged_usd,settled,overrun,event,created_at)
 select 'practice',attempt_id,event_key,owner_id,reserved_usd,charged_usd,settled,overrun,event,created_at from public.ip_job_practice_cost_events;
insert into public.ip_interview_cost_events(scope,source_id,event_key,owner_id,reserved_usd,charged_usd,settled,event,created_at)
 select 'live',e.run_id,e.event_key,r.student_id,greatest(coalesce(e.usd,10),0.000001),
 case when e.status='reported' and e.usd is not null then e.usd else greatest(coalesce(e.usd,0),10) end,
 e.status='reported' and e.usd is not null,
 jsonb_build_object('eventKey',e.event_key,'kind',e.kind,'model',e.model,'status',e.status,'usage',e.usage,'rates',e.rates,'usd',e.usd),e.created_at
 from public.ip_live_usage_events e join public.ip_live_runs r on r.id=e.run_id;
insert into public.ip_interview_cost_events(scope,source_id,event_key,owner_id,reserved_usd,charged_usd,settled,event,created_at)
 select 'practice',r.id,e.key,r.owner_id,greatest(coalesce((e.value->>'usd')::numeric,10),0.000001),
 case when e.value->>'status'='reported' and e.value->>'usd' is not null then (e.value->>'usd')::numeric else 10 end,
 e.value->>'status'='reported' and e.value->>'usd' is not null,e.value,r.created_at
 from public.ip_openai_practice_attempts r cross join lateral jsonb_each(coalesce(r.report#>'{audit,usageEvents}','{}')) e
 on conflict do nothing;

create function public.ip_interview_budget_service(p_action text,p_actor jsonb,p_body jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 e jsonb:=p_body->'event'; k text:=e->>'eventKey'; s text:=p_body->>'scope'; source uuid;
 old public.ip_interview_cost_events; attempt public.ip_openai_practice_attempts; live public.ip_live_runs;
 owner text; n numeric; actual numeric; used numeric; cap numeric; reset_day integer; blocked boolean;
 local_now timestamp:=now() at time zone 'Asia/Seoul'; period_start timestamptz; next_reset timestamptz;
begin
 if p_actor->>'type' is distinct from 'server' then raise exception 'forbidden';end if;
 if p_action is null or p_action not in ('status','reserve','settle') then raise exception 'unsupported_action';end if;
 perform pg_catalog.pg_advisory_xact_lock(214637047);
 select monthly_usd,b.reset_day into cap,reset_day from public.ip_interview_budget_settings b where id;
 if cap is null then raise exception 'interview_budget_unavailable';end if;
 period_start:=(date_trunc('month',local_now)+(reset_day-1)*interval '1 day'
  -case when extract(day from local_now)<reset_day then interval '1 month' else interval '0' end) at time zone 'Asia/Seoul';
 next_reset:=((period_start at time zone 'Asia/Seoul')+interval '1 month') at time zone 'Asia/Seoul';
 select coalesce(sum(charged_usd) filter(where created_at>=period_start or not settled),0),coalesce(bool_or(overrun or (not settled and event->>'kind'='voice' and created_at<now()-interval '12 minutes')),false)
 into used,blocked from public.ip_interview_cost_events;
 used:=used+coalesce((select sum(usd) from public.ip_interview_budget_adjustments where created_at>=period_start),0);
 if p_action='status' then return jsonb_build_object('ok',true,'limitUsd',cap,'usedAndReservedUsd',used,'remainingUsd',greatest(0,cap-used),'resetAt',next_reset,'blocked',blocked or used>=cap);end if;
 if s is null or s not in ('practice','live') or jsonb_typeof(e) is distinct from 'object' or octet_length(e::text)>6000
 or k is null or k !~ '^(voice|(report|backend|transcription):[a-f0-9-]{36})$'
 or coalesce(e->>'kind','') not in ('backend','voice','transcription')
 or coalesce(e->>'status','') not in ('pending','unconfirmed','reported','estimated','unpriced')
 or jsonb_typeof(e->'usage') is distinct from 'object' or jsonb_typeof(e->'rates') is distinct from 'object'
 or jsonb_typeof(e->'model') is distinct from 'string' or length(e->>'model') not between 1 and 120
 or (jsonb_typeof(e->'usd') is distinct from 'number' and jsonb_typeof(e->'usd') is distinct from 'null') then raise exception 'invalid_usage';end if;
 if e->>'usd' is not null and ((e->>'usd')::numeric<0 or (e->>'usd')::numeric>1000) then raise exception 'invalid_usage';end if;
 source:=case when s='practice' then (p_body->>'id')::uuid else (e->>'runId')::uuid end;
 select * into old from public.ip_interview_cost_events where scope=s and source_id=source and event_key=k;
 if p_action='settle' then
  -- Settlement survives retention cleanup, worker restart and late responses.
  if old.source_id is null or old.event->>'model' is distinct from e->>'model' or old.event->>'kind' is distinct from e->>'kind' then raise exception 'lease_lost';end if;
  if old.settled then return jsonb_build_object('ok',true);end if;
  actual:=case when e->>'status'='reported' and e->>'usd' is not null then (e->>'usd')::numeric else greatest(old.charged_usd,coalesce((e->>'usd')::numeric,0)) end;
  update public.ip_interview_cost_events set charged_usd=actual,event=e,settled=e->>'status'='reported' and e->>'usd' is not null,
   overrun=old.overrun or actual>old.reserved_usd where scope=s and source_id=source and event_key=k;
  return jsonb_build_object('ok',true);
 end if;
 if old.source_id is not null then return jsonb_build_object('ok',true,'allowed',false,'reason','already_reserved');end if;
 if e->>'status' not in ('pending','unconfirmed') or e->>'usd' is not null or jsonb_typeof(p_body->'reserveUsd') is distinct from 'number' then raise exception 'invalid_budget';end if;
 n:=(p_body->>'reserveUsd')::numeric;
 if n<=0 or n>10 then raise exception 'invalid_budget';end if;
 if s='practice' then
  select * into attempt from public.ip_openai_practice_attempts where id=source;
  if not found or attempt.execution_token is distinct from (p_body->>'token')::uuid or attempt.state<>'running' or attempt.retain_until<=now() then raise exception 'lease_lost';end if;
  owner:=attempt.owner_id;
 else
  select * into live from public.ip_live_runs where id=source;
  if not found or live.retain_until<=now() then raise exception 'lease_lost';end if;
  if k like 'report:%' then
   if not exists(select 1 from public.ip_live_openai_reports where run_id=source and state='running') then raise exception 'lease_lost';end if;
  elsif live.state not in ('starting','active') then raise exception 'lease_lost';end if;
  owner:=live.student_id;
 end if;
 if blocked or used+n>cap then return jsonb_build_object('ok',true,'allowed',false,'reason','monthly_limit','resetAt',next_reset);end if;
 insert into public.ip_interview_cost_events(scope,source_id,event_key,owner_id,reserved_usd,charged_usd,event) values(s,source,k,owner,n,n,e);
 return jsonb_build_object('ok',true,'allowed',true);
end $$;
revoke all on function public.ip_interview_budget_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_interview_budget_service(text,jsonb,jsonb) to service_role;
commit;
