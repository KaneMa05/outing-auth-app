begin;
set local lock_timeout='5s';

alter table public.ip_live_openai_reports
 add column stage text not null default 'preparing'
  check(stage in ('preparing','analyzing','transcribing','grading','saving','completed','attention')),
 add column updated_at timestamptz not null default now(),
 add column terminal_failure boolean not null default false,
 add column retry_request_key uuid;
update public.ip_live_openai_reports set
 stage=case state when 'completed' then 'completed' when 'unknown' then 'attention' else 'preparing' end,
 updated_at=created_at;

-- Patch the existing function so termination/ownership guards, the reviewed
-- 400k report cap and all prior enrollment rules remain in force.
do $patch$
declare d text:=pg_get_functiondef('public.ip_live_openai_report_service(text,jsonb,jsonb)'::regprocedure);old text;
begin
 old:=$old$ if p_action in ('get','claim') and v_report.state='running' and v_report.created_at<now()-interval '10 minutes' then
  update public.ip_live_openai_reports set state='unknown' where run_id=v_run.id returning * into v_report;
 end if;$old$;
 if strpos(d,old)=0 then
  old:=replace(old,'10 minutes','2 minutes');
  if strpos(d,old)=0 then raise exception 'unexpected_report_expiry_definition';end if;
 end if;
 -- Reading progress must not permanently invalidate a legitimate worker.
 d:=replace(d,old,'');
 old:=$old$if p_action not in ('get','claim','complete','unknown')$old$;
 if strpos(d,old)=0 then raise exception 'unexpected_report_actions';end if;
 d:=replace(d,old,$new$if p_action not in ('get','claim','progress','checkpoint','complete','unknown')$new$);
 old:=$old$elsif p_action in ('complete','unknown') then$old$;
 if strpos(d,old)=0 then raise exception 'unexpected_report_completion_actions';end if;
 d:=replace(d,old,$new$elsif p_action in ('progress','checkpoint','complete','unknown') then$new$);
 old:=$old$if v_report.state<>'running' then raise exception 'unsafe_retry'; end if;$old$;
 if strpos(d,old)=0 then raise exception 'unexpected_report_execution_guard';end if;
 d:=replace(d,old,$new$if v_report.state='completed' then
   if p_action='complete' and v_report.report is distinct from p_body->'report' then raise exception 'unsafe_retry';end if;
   return jsonb_build_object('ok',true,'claimed',false,'processing',jsonb_build_object(
    'state',v_report.state,'report',v_report.report,'stage',v_report.stage,'updatedAt',v_report.updated_at));
  end if;$new$);
 old:=$old$if p_action='complete' then$old$;
 if strpos(d,old)=0 then raise exception 'unexpected_report_completion_branch';end if;
 d:=replace(d,old,$new$if p_action='progress' then
   if coalesce(p_body->>'stage','') not in ('preparing','analyzing','transcribing','grading','saving') then raise exception 'invalid_request';end if;
   update public.ip_live_openai_reports set stage=p_body->>'stage',updated_at=now()
    where run_id=v_run.id returning * into v_report;
  elsif p_action in ('complete','checkpoint') then$new$);
 old:=$old$update public.ip_live_openai_reports set state='completed',report=p_body->'report' where run_id=v_run.id returning * into v_report;$old$;
 if strpos(d,old)=0 then raise exception 'unexpected_report_save_definition';end if;
 d:=replace(d,old,$new$if p_action='checkpoint' and coalesce(p_body->>'stage','') not in ('analyzing','transcribing','grading','saving') then raise exception 'invalid_request';end if;
   update public.ip_live_openai_reports set state=case when p_action='complete' then 'completed' else state end,
    report=p_body->'report',stage=case when p_action='complete' then 'completed' else p_body->>'stage' end,updated_at=now()
    where run_id=v_run.id returning * into v_report;$new$);
 old:=$old$update public.ip_live_openai_reports set state='unknown' where run_id=v_run.id returning * into v_report;$old$;
 if strpos(d,old)=0 then raise exception 'unexpected_report_unknown_definition';end if;
 d:=replace(d,old,$new$update public.ip_live_openai_reports set state='unknown',stage='attention',updated_at=now(),terminal_failure=coalesce(p_body->'terminalFailure'='true'::jsonb,false) where run_id=v_run.id returning * into v_report;$new$);
 old:=$old$jsonb_build_object('state',v_report.state,'report',v_report.report)$old$;
 if strpos(d,old)=0 then raise exception 'unexpected_report_processing_shape';end if;
 d:=replace(d,old,$new$jsonb_build_object(
   'state',case when v_report.state='running' and v_report.updated_at<now()-interval '10 minutes' then 'unknown' else v_report.state end,
   'report',v_report.report,
   'stage',case when v_report.state='running' and v_report.updated_at<now()-interval '10 minutes' then 'attention' else v_report.stage end,
   'updatedAt',v_report.updated_at)$new$);
 execute d;
end $patch$;

create table public.ip_live_openai_report_retries (
 run_id uuid not null references public.ip_live_runs(id) on delete cascade,
 retry_key uuid not null,
 requested_by text not null,
 old_execution_token uuid not null,
 old_source_hash text not null,
 old_state text not null check(old_state='unknown'),
 old_stage text not null,
 old_created_at timestamptz not null,
 old_updated_at timestamptz not null,
 created_at timestamptz not null default now(),
 primary key(run_id,retry_key)
);
alter table public.ip_live_openai_report_retries enable row level security;
revoke all on public.ip_live_openai_report_retries from public,anon,authenticated;
grant select,insert,update,delete on public.ip_live_openai_report_retries to service_role;

-- Keep every prior ownership/source/retention check in the existing service.
-- Only an explicit, idempotent student action may archive and replace an
-- already stopped unknown execution. Ordinary claims never retry it.
alter function public.ip_live_openai_report_service(text,jsonb,jsonb) rename to ip_live_openai_report_service_base;
create function public.ip_live_openai_report_service(p_action text,p_actor jsonb,p_body jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 r public.ip_live_openai_reports;
 answer jsonb;
 key uuid;
 attempts integer;
begin
 if p_actor->>'type'='student' and public.ip_termination_scope(p_actor->>'id')<>'active' then raise exception 'not_enrolled';end if;
 if p_action='retry_claim' then
  if p_actor->>'type' is distinct from 'student' then raise exception 'forbidden';end if;
  answer:=public.ip_live_openai_report_service_base('get',p_actor,p_body);
  key:=(p_body->>'retryKey')::uuid;
  if key is null then raise exception 'invalid_request';end if;
  -- The base get has already locked the owned run for this transaction.
  select * into r from public.ip_live_openai_reports where run_id=(p_body->>'runId')::uuid for update;
  if not found then raise exception 'report_retry_unavailable';end if;
  if r.retry_request_key=key or exists(select 1 from public.ip_live_openai_report_retries where run_id=r.run_id and retry_key=key) then
   answer:=jsonb_set(answer,'{claimed}','false'::jsonb);
  else
   select count(*) into attempts from public.ip_live_openai_report_retries where run_id=r.run_id;
   if attempts>=2 then raise exception 'report_retry_limit';end if;
   if r.state<>'unknown' or r.report is not null or
    (not r.terminal_failure and r.created_at>now()-interval '10 minutes') then raise exception 'report_retry_unavailable';end if;
   if r.source_hash is distinct from p_body->>'sourceHash' then raise exception 'source_changed';end if;
   insert into public.ip_live_openai_report_retries(run_id,retry_key,requested_by,old_execution_token,old_source_hash,old_state,old_stage,old_created_at,old_updated_at)
    values(r.run_id,key,p_actor->>'id',r.execution_token,r.source_hash,r.state,r.stage,r.created_at,r.updated_at);
   delete from public.ip_live_openai_reports where run_id=r.run_id;
   -- Any enrollment/source/format failure below rolls the archive and delete
   -- back together. Existing usage and budget reservations are never deleted.
   answer:=public.ip_live_openai_report_service_base('claim',p_actor,p_body);
   if answer->'claimed' is distinct from 'true'::jsonb then raise exception 'report_retry_unavailable';end if;
   update public.ip_live_openai_reports set retry_request_key=key where run_id=r.run_id;
  end if;
 else
  answer:=public.ip_live_openai_report_service_base(p_action,p_actor,p_body);
 end if;
 if answer->'processing' is not null and answer->'processing'<>'null'::jsonb then
  select * into r from public.ip_live_openai_reports where run_id=(p_body->>'runId')::uuid;
  select count(*) into attempts from public.ip_live_openai_report_retries where run_id=r.run_id;
  answer:=jsonb_set(answer,'{processing}',(answer->'processing')||jsonb_build_object(
   'retryAvailable',r.state='unknown' and r.report is null and attempts<2 and (r.terminal_failure or r.created_at<=now()-interval '10 minutes'),
   'retryCount',attempts));
 end if;
 return answer;
end $$;
revoke all on function public.ip_live_openai_report_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_openai_report_service(text,jsonb,jsonb) to service_role;
comment on table public.ip_live_openai_report_retries is 'Private audit of at most two explicit student-approved feedback retries per retained run. No automatic retry; prior usage and uncertain costs remain reserved.';

comment on table public.ip_live_openai_reports is 'One claimed feedback workflow per saved run. Read-only status, validated partial feedback, bounded job review and same-token delivery recovery; uncertain executions never start another paid inference.';
commit;
