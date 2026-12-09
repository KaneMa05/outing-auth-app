-- 읽기 전용. 새 마이그레이션을 적용한 후 사용자가 운영 SQL Editor에서 실행한다.
-- 1. 세 표가 있고 RLS=true, anon/authenticated=false, service_role=true여야 한다.
select c.relname, c.relrowsecurity,
  has_table_privilege('anon', c.oid, 'SELECT') as anon_read,
  has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_read,
  (has_table_privilege('service_role', c.oid, 'SELECT') and has_table_privilege('service_role', c.oid, 'INSERT')
    and has_table_privilege('service_role', c.oid, 'UPDATE') and has_table_privilege('service_role', c.oid, 'DELETE')) as service_access
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in
  ('online_managed_daily_tasks','online_managed_daily_submissions','online_managed_exemptions')
order by c.relname;

-- 2. 일일 과제 연결 칼럼(uuid)이 있어야 한다.
select column_name, data_type from information_schema.columns
where table_schema='public' and table_name='penalties' and column_name='online_daily_task_id';

-- 3. 승인 RPC는 security_definer=false, anon/authenticated=false, service_role=true여야 한다.
select p.proname, p.prosecdef as security_definer,
  has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
  has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
  has_function_privilege('service_role',p.oid,'EXECUTE') as service_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in
  ('online_managed_decide_exemption','online_managed_guard_auto_penalty');

-- 4. 벌점 중복·승인 경합 방지 트리거(enabled='O')와 고유 인덱스를 확인한다.
select tgname, tgenabled from pg_trigger
where tgrelid='public.penalties'::regclass and tgname='online_managed_auto_penalty_guard';
select indexname, indexdef from pg_indexes where schemaname='public' and indexname in
  ('online_managed_exemptions_task_uidx','online_managed_exemptions_daily_uidx','penalties_online_daily_rule_uidx');

-- 5. 기존 QA 설정을 확인한다. 마이그레이션은 이 설정을 변경하지 않는다.
select id, data->>'cohort' as cohort, data->>'startDate' as start_date,
  data->>'autoPenaltyEnabled' as auto_penalty_enabled
from public.online_managed_config where id='default';

-- 6. 배포 전에는 새 표가 비어 있어야 한다. 숨김 배포 후 새 학생별 데이터는 99001만 있어야 한다.
select 'daily_tasks' as source, student_id, count(*) from public.online_managed_daily_tasks group by student_id
union all
select 'daily_submissions', student_id, count(*) from public.online_managed_daily_submissions group by student_id
union all
select 'exemptions', student_id, count(*) from public.online_managed_exemptions group by student_id;
