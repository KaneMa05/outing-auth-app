-- READ ONLY. Run with an administrator connection after the record-first migration.
-- No audio, answer text, names, or individual account identifiers are returned.
-- Seven KST calendar dates including today. 'ready' means generated, not proven viewed.
with days as (
 select generate_series((now() at time zone 'Asia/Seoul')::date-6,(now() at time zone 'Asia/Seoul')::date,interval '1 day')::date metric_date
), attempts as (
 select (created_at at time zone 'Asia/Seoul')::date metric_date,count(*) recording_requests,
 count(*) filter(where length(coalesce(recording->>'text',''))>0) recording_ready,
 count(distinct owner_id) recording_users,
 count(*) filter(where feedback_requested_at is not null) feedback_requests_from_these_recordings
 from public.ip_openai_practice_attempts where record_first
 group by 1
), feedback_users as (
 select (feedback_requested_at at time zone 'Asia/Seoul')::date metric_date,owner_id,count(*) n
 from public.ip_openai_practice_attempts where record_first and feedback_requested_at is not null group by 1,2
), feedback as (
 select metric_date,sum(n) feedback_requests,count(*) feedback_users,max(n) max_requests_per_user,
 percentile_cont(0.5) within group(order by n) median_requests_per_user from feedback_users group by metric_date
), costs as (
 select (created_at at time zone 'Asia/Seoul')::date metric_date,
 sum(charged_usd) charged_or_reserved_usd,
 sum(charged_usd) filter(where settled) confirmed_usd,
 sum(charged_usd) filter(where not settled) unresolved_reserved_usd
 from public.ip_job_practice_cost_events group by 1
)
select d.metric_date,coalesce(a.recording_requests,0) recording_requests,coalesce(a.recording_ready,0) recording_ready,
 coalesce(a.recording_users,0) recording_users,
 round(100.0*a.feedback_requests_from_these_recordings/nullif(a.recording_ready,0),1) ready_to_feedback_percent,
 coalesce(f.feedback_requests,0) feedback_requests,coalesce(f.feedback_users,0) feedback_users,
 f.median_requests_per_user,f.max_requests_per_user,
 coalesce(c.charged_or_reserved_usd,0) shared_budget_used_usd,
 coalesce(c.confirmed_usd,0) confirmed_usd,coalesce(c.unresolved_reserved_usd,0) unresolved_reserved_usd
from days d left join attempts a using(metric_date) left join feedback f using(metric_date) left join costs c using(metric_date)
order by d.metric_date;
-- Costs include existing budgeted job feedback; legacy personality/AI mock costs are not included.
-- Short recent cohorts may request feedback later; compare again after several days.
