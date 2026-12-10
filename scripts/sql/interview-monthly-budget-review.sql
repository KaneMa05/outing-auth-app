-- Read-only, service/admin SQL connection. No answers, audio, keys or account IDs.
select public.ip_interview_budget_service('status','{"type":"server"}'::jsonb,'{}');
with period as materialized (
 select (public.ip_interview_budget_service('status','{"type":"server"}'::jsonb,'{}')->>'resetAt')::timestamptz-interval '1 month' as starts
)
select scope,event->>'kind' as kind,event->>'model' as model,
 count(*) as events,count(*) filter(where not settled) as unconfirmed,
 sum(charged_usd) as used_and_reserved_usd,
 sum(charged_usd) filter(where settled) as reported_usd,
 count(*) filter(where overrun) as overruns
from public.ip_interview_cost_events cross join period
where created_at>=period.starts or not settled
group by scope,event->>'kind',event->>'model' order by scope,kind,model;
-- reset_day can be configured to match the credit cycle (1..28; default 1, KST).
-- Reconcile external project spend and imported unconfirmed usage before deployment.
-- Never delete unsettled reservations just to reopen the budget.
