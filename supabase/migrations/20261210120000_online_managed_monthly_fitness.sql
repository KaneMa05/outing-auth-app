-- 온관반 월간 체력평가 과제 종류 추가(매월 마지막 주). 추가만 하므로 기존 과제·제출은 바뀌지 않는다.
-- 학생이 낸 기록은 api/online-managed.js(서비스 역할)가 기존 fitness_scores에 넣는다(표 변경 없음).
alter table public.online_managed_tasks drop constraint if exists online_managed_tasks_kind_check;
alter table public.online_managed_tasks
  add constraint online_managed_tasks_kind_check
  check (kind in ('weekly_exam', 'wrong_note', 'weekly_fitness', 'monthly_fitness'));
