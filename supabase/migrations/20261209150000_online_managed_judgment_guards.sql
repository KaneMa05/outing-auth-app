-- 3단계 재검토 보완. 기존 일일 과제와 제출·벌점 이력은 그대로 유지한다.
begin;

create function public.online_managed_guard_daily_assignment() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  -- Vercel의 생성 요청이 자정을 넘어 도착한 경우 지난 과제를 만들지 않는다.
  if new.due_at <= clock_timestamp() then return null; end if;
  return new;
end $$;
revoke all on function public.online_managed_guard_daily_assignment() from public, anon, authenticated;
grant execute on function public.online_managed_guard_daily_assignment() to service_role;
create trigger online_managed_daily_assignment_guard before insert on public.online_managed_daily_tasks
for each row execute function public.online_managed_guard_daily_assignment();

create function public.online_managed_guard_daily_submission() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare task public.online_managed_daily_tasks; accepted_at timestamptz;
begin
  -- 자동 벌점 및 면제 승인과 같은 학생 행을 먼저 잠근다.
  perform 1 from public.students where id = new.student_id for update;
  select d.* into task
  from public.online_managed_daily_tasks d
  join public.online_managed_tasks s on s.id = d.source_task_id and s.is_active
  where d.id = new.task_id and d.student_id = new.student_id and d.is_active;
  if not found then raise sqlstate 'PT404' using message = 'task_not_found'; end if;
  accepted_at := clock_timestamp();
  if accepted_at < task.opens_at then raise sqlstate 'PT409' using message = 'not_open'; end if;
  if accepted_at >= task.due_at then raise sqlstate 'PT409' using message = 'deadline_passed'; end if;
  if exists (select 1 from public.online_managed_exemptions e
    where e.student_id = new.student_id and e.status = 'approved'
      and (e.daily_task_id = task.id or e.task_id = task.source_task_id)) then
    raise sqlstate 'PT409' using message = 'task_excused';
  end if;
  new.submitted_at := accepted_at;
  new.updated_at := accepted_at;
  new.is_late := false;
  return new;
end $$;
revoke all on function public.online_managed_guard_daily_submission() from public, anon, authenticated;
grant execute on function public.online_managed_guard_daily_submission() to service_role;
create trigger online_managed_daily_submission_guard
before insert or update of payload, submitted_at on public.online_managed_daily_submissions
for each row execute function public.online_managed_guard_daily_submission();

create or replace function public.online_managed_guard_auto_penalty() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare source_id uuid;
begin
  if new.source <> 'auto' or (new.online_task_id is null and new.online_daily_task_id is null) then return new; end if;
  perform 1 from public.students where id = new.student_id for update;
  if new.online_daily_task_id is not null then
    select d.source_task_id into source_id
    from public.online_managed_daily_tasks d
    join public.online_managed_tasks s on s.id = d.source_task_id and s.is_active
    where d.id = new.online_daily_task_id and d.student_id = new.student_id and d.is_active
      and d.due_at <= clock_timestamp();
    if not found then return null; end if;
    -- API 판정이 제출 커밋 전에 조회했더라도 잠금 뒤에 제출 유무를 다시 본다.
    if exists (select 1 from public.online_managed_daily_submissions s
      where s.task_id = new.online_daily_task_id and s.student_id = new.student_id) then return null; end if;
  end if;
  if exists (select 1 from public.online_managed_exemptions e where e.student_id = new.student_id and e.status = 'approved'
    and (e.task_id = new.online_task_id or e.daily_task_id = new.online_daily_task_id or e.task_id = source_id)) then return null; end if;
  if exists (select 1 from public.penalties p where p.student_id = new.student_id and p.source = 'auto'
    and ((new.online_task_id is not null and p.online_task_id = new.online_task_id)
      or (new.online_daily_task_id is not null and p.online_daily_task_id = new.online_daily_task_id))) then return null; end if;
  return new;
end $$;

commit;
