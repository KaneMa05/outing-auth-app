begin;
set local lock_timeout='5s';
alter table public.ip_live_usage_events drop constraint ip_live_usage_events_kind_check;
alter table public.ip_live_usage_events add constraint ip_live_usage_events_kind_check check(kind in ('voice','backend','transcription'));
do $$ declare d text:=pg_get_functiondef('public.ip_interview_budget_service(text,jsonb,jsonb)'::regprocedure);begin
 if position('if k like ''report:%'' then' in d)=0 then raise exception 'unexpected_report_budget_definition';end if;
 execute replace(d,'if k like ''report:%'' then','if k like ''report:%'' or (k like ''transcription:%'' and s=''live'') then');
end $$;
do $$ declare d text:=pg_get_functiondef('public.ip_live_openai_report_service(text,jsonb,jsonb)'::regprocedure);begin
 if position('interval ''2 minutes''' in d)=0 or position('>100000' in d)=0 then raise exception 'unexpected_report_definition';end if;
 execute replace(replace(d,'interval ''2 minutes''','interval ''10 minutes'''),'>100000','>400000');
end $$;
create function public.ip_live_feedback_context(p_run uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('questions',coalesce(jsonb_agg(q.value||jsonb_build_object('reference',
  case when current.id is not null then (select jsonb_build_object('answer',o.answer,'occurrenceId',o.id,'sourceId',o.source_id)
   from public.ip_occurrences o join public.ip_sources s on s.id=o.source_id
   where o.question_id=q.value->>'id' and length(trim(coalesce(o.answer,'')))>20 and length(o.answer)<=20000
   order by (s.track=m.track) desc,o.id asc limit 1) else null end) order by q.ordinality),'[]'))
 from public.ip_live_runs r join public.ip_members m on m.student_id=r.student_id,
 lateral jsonb_array_elements(r.questions) with ordinality q(value,ordinality)
 left join public.ip_questions current on current.id=q.value->>'id' and current.prompt=q.value->>'prompt'
  and current.revision=(q.value->>'revision')::integer and current.status='published'
 where r.id=p_run and r.state in ('completed','interrupted') and r.retain_until>now();
$$;
revoke all on function public.ip_live_feedback_context(uuid) from public,anon,authenticated;
grant execute on function public.ip_live_feedback_context(uuid) to service_role;
-- Existing recordings stay readable; new job feedback is generated in the Live result only.
do $$ declare d text;begin
 if to_regprocedure('public.ip_practice_record_service(text,jsonb,jsonb)') is not null then
  d:=pg_get_functiondef('public.ip_practice_record_service(text,jsonb,jsonb)'::regprocedure);
  if position('if not r.record_first then' in d)=0 then raise exception 'unexpected_record_first_definition';end if;
  execute replace(d,'if not r.record_first then','if r.mode=''job'' then raise exception ''job_feedback_moved'';end if; if not r.record_first then');
 end if;
end $$;
comment on table public.ip_live_openai_reports is 'One claimed feedback workflow per saved run, including bounded independent transcription and job-criteria review. No automatic paid retries.';
commit;
