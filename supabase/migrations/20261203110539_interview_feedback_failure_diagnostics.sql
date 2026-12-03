begin;
set local lock_timeout='5s';

alter table public.ip_live_openai_reports
 add column failure_code text check(failure_code is null or failure_code in (
  'provider_unavailable','provider_timeout','invalid_json','invalid_output',
  'invalid_context_review','invalid_context_evidence','invalid_report','invalid_evidence',
  'interview_budget_limit','interview_budget_unavailable','feedback_window_exceeded',
  'execution_mismatch','source_changed','unsafe_retry','not_found','not_enrolled',
  'report_not_ready','report_storage_failed','feedback_failed')),
 add column failure_stage text check(failure_stage is null or failure_stage in ('analyzing','saving')),
 add constraint ip_live_report_failure_pair check((failure_code is null)=(failure_stage is null));

alter function public.ip_live_openai_report_service(text,jsonb,jsonb) rename to ip_live_openai_report_service_before_failure_diagnostics;
create function public.ip_live_openai_report_service(p_action text,p_actor jsonb,p_body jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare answer jsonb; r public.ip_live_openai_reports; v_failure_code text:=p_body->>'failureCode'; v_failure_stage text:=p_body->>'failureStage';
begin
 -- The existing service authenticates the owner, retention, source, execution
 -- token and retry state before this wrapper can read or write diagnostics.
 answer:=public.ip_live_openai_report_service_before_failure_diagnostics(p_action,p_actor,p_body);
 if answer->'processing' is not null and answer->'processing'<>'null'::jsonb then
  select * into r from public.ip_live_openai_reports where run_id=(p_body->>'runId')::uuid for update;
  if p_action='unknown' and p_actor->>'type'='server' and r.state='unknown'
   and r.execution_token=(p_body->>'token')::uuid and r.source_hash=p_body->>'sourceHash'
   and (p_body ? 'failureCode' or p_body ? 'failureStage') then
   if v_failure_code is null or v_failure_code not in (
    'provider_unavailable','provider_timeout','invalid_json','invalid_output',
    'invalid_context_review','invalid_context_evidence','invalid_report','invalid_evidence',
    'interview_budget_limit','interview_budget_unavailable','feedback_window_exceeded',
    'execution_mismatch','source_changed','unsafe_retry','not_found','not_enrolled',
    'report_not_ready','report_storage_failed','feedback_failed')
    or v_failure_stage is null or v_failure_stage not in ('analyzing','saving') then raise exception 'invalid_request';end if;
   -- Preserve the first known cause of this exact stopped execution. Delivery
   -- retries may repeat unknown, but cannot replace it with a different cause.
   update public.ip_live_openai_reports set failure_code=coalesce(failure_code,v_failure_code),
    failure_stage=coalesce(failure_stage,v_failure_stage) where run_id=r.run_id returning * into r;
  elsif p_action in ('claim','retry_claim') and answer->'claimed'='true'::jsonb and r.state='running'
   and r.execution_token=(p_body->>'token')::uuid and r.source_hash=p_body->>'sourceHash' then
   update public.ip_live_openai_reports set failure_code=null,failure_stage=null where run_id=r.run_id returning * into r;
  end if;
  -- Completed reports are immutable and never display an old failure as their
  -- current state. Their private historical metadata is not rewritten here.
  if r.state='unknown' and r.failure_code is not null then
   answer:=jsonb_set(answer,'{processing}',(answer->'processing')||jsonb_build_object(
    'failureCode',r.failure_code,'failureStage',r.failure_stage));
  end if;
 end if;
 return answer;
end $$;
revoke all on function public.ip_live_openai_report_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_openai_report_service(text,jsonb,jsonb) to service_role;
comment on column public.ip_live_openai_reports.failure_code is 'Finite diagnostic code for the same authenticated report execution; never raw provider/error text or student data.';
comment on column public.ip_live_openai_reports.failure_stage is 'Failure phase independent of concurrent job-review UI progress. No inference is retried automatically.';
commit;
