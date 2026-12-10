begin;
-- Closed historical interviews retain their full conservative cost reservation.
-- They no longer imply an ongoing voice connection requiring a global stop.
-- Active, unknown, missing runs and overruns retain the existing fail-closed guard.
do $$
declare
 definition text := pg_catalog.pg_get_functiondef('public.ip_interview_budget_service(text,jsonb,jsonb)'::regprocedure);
 old_expression text := $old$not settled and event->>'kind'='voice' and created_at<now()$old$;
 new_expression text := $new$not settled and event->>'kind'='voice'
  and not exists(select 1 from public.ip_live_runs closed_run where scope='live' and closed_run.id=source_id and closed_run.state in ('completed','interrupted'))
  and created_at<now()$new$;
begin
 if position(old_expression in definition)=0 then raise exception 'budget_guard_definition_mismatch';end if;
 execute replace(definition,old_expression,new_expression);
end $$;
commit;
