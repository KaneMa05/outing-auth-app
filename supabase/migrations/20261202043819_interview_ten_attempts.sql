begin;
set local lock_timeout='5s';
-- New allowance from this migration forward. Historical runs never debit it.
create table public.ip_live_allowances (
 student_id text primary key, total integer not null default 10 check(total=10),
 used integer not null default 0 check(used between 0 and 10)
);
create table public.ip_live_attempt_debits (
 run_id uuid primary key, student_id text not null references public.ip_live_allowances(student_id),
 created_at timestamptz not null default now()
);
create index ip_live_attempt_debits_owner on public.ip_live_attempt_debits(student_id);
-- Deliberately no run FK: retention cleanup must never replenish an allowance.
alter table public.ip_live_allowances enable row level security;
alter table public.ip_live_attempt_debits enable row level security;
revoke all on public.ip_live_allowances,public.ip_live_attempt_debits from public,anon,authenticated;
grant select,insert,update on public.ip_live_allowances,public.ip_live_attempt_debits to service_role;
-- The lifetime allowance replaces the old per-day Live restriction only.
do $$ declare d text:=pg_get_functiondef('public.ip_live_service_before_mixed(text,jsonb,jsonb)'::regprocedure);
 plain text:='if (select count(*) from public.ip_live_runs where student_id=v_id and created_at>=date_trunc(''day'',now() at time zone ''Asia/Seoul'') at time zone ''Asia/Seoul'')>=3 then raise exception ''daily_limit''; end if;';
 scoped text;
begin
 scoped:=replace(plain,'if (select','if coalesce(p_actor->''testApp'',''false''::jsonb)<>''true''::jsonb and (select');
 if position(scoped in d)>0 then execute replace(d,scoped,'');
 elsif position(plain in d)>0 then execute replace(d,plain,'');
 else raise exception 'unexpected_live_daily_limit_definition';end if;
end $$;
alter function public.ip_live_service(text,jsonb,jsonb) rename to ip_live_service_before_allowance;
create function public.ip_live_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; sid text:=p_actor->>'id'; r public.ip_live_runs; n integer; quota jsonb;
begin
 if p_action='consume_attempt' then
  if p_actor->>'type' is distinct from 'server' or coalesce(sid,'')='' then raise exception 'forbidden';end if;
  select * into r from public.ip_live_runs where id=(p_body->>'runId')::uuid for update;
  if r.id is null or r.state<>'active' then raise exception 'session_expired';end if;
  sid:=r.student_id;
  insert into public.ip_live_allowances(student_id) values(sid) on conflict do nothing;
  select used into n from public.ip_live_allowances where student_id=sid for update;
  if not exists(select 1 from public.ip_live_attempt_debits where run_id=r.id) then
   if n>=10 then raise exception 'attempt_limit';end if;
   insert into public.ip_live_attempt_debits(run_id,student_id) values(r.id,sid);
   update public.ip_live_allowances set used=used+1 where student_id=sid returning used into n;
  end if;
  return jsonb_build_object('ok',true,'totalLimit',10,'usedTotal',n,'remainingTotal',10-n,'unlimited',false);
 end if;
 if p_action in ('quota','ready','reserve') then
  -- Delegate authentication, enrollment and admission to the existing service.
  result:=public.ip_live_service_before_allowance(case when p_action='quota' then 'ready' else p_action end,p_actor,p_body);
  select coalesce((select used from public.ip_live_allowances where student_id=sid),0) into n;
  quota:=jsonb_build_object('totalLimit',10,'usedTotal',n,'remainingTotal',10-n,'unlimited',false);
  if p_action='quota' then return jsonb_build_object('ok',true)||quota;end if;
  if p_action='reserve' then
   if n>=10 then raise exception 'attempt_limit';end if;
   return jsonb_set(result,'{run,quotaVersion}','1'::jsonb)||quota;
  end if;
  return result||quota||jsonb_build_object('ready',coalesce((result->>'ready')::boolean,false) and n<10,
   'reason',case when n>=10 then 'attempt_limit' else result->>'reason' end);
 end if;
 return public.ip_live_service_before_allowance(p_action,p_actor,p_body);
end $$;
revoke all on function public.ip_live_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_service(text,jsonb,jsonb) to service_role;
commit;
