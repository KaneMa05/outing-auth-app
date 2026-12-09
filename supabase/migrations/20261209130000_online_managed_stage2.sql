-- 2단계 추가 전용. 20261209120000 파일을 적용한 뒤 사용자가 SQL Editor에서 실행한다.
-- 기존 설정·과제·제출·벌점 데이터와 cron 예약은 변경하지 않는다.
begin;

create table public.online_managed_daily_tasks (
  id uuid primary key default gen_random_uuid(),
  source_task_id uuid not null references public.online_managed_tasks(id) on delete cascade,
  student_id text not null references public.students(id) on delete cascade,
  task_date date not null,
  week_number integer not null check (week_number between 1 and 61),
  title text not null,
  opens_at timestamptz not null,
  due_at timestamptz not null,
  targets jsonb not null default '{}'::jsonb check (jsonb_typeof(targets) = 'object'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (student_id, task_date),
  unique (id, student_id),
  check (opens_at = (task_date::timestamp at time zone 'Asia/Seoul')),
  check (due_at = ((task_date + 1)::timestamp at time zone 'Asia/Seoul'))
);
create index online_managed_daily_source_idx on public.online_managed_daily_tasks(source_task_id);
create index online_managed_daily_due_idx on public.online_managed_daily_tasks(due_at) where is_active;

create table public.online_managed_daily_submissions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null,
  student_id text not null,
  submitted_at timestamptz not null default now(),
  is_late boolean not null default false,
  payload jsonb not null default '{}'::jsonb,
  review_status text not null default 'unchecked' check (review_status in ('unchecked','ok','returned')),
  review_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(task_id, student_id) references public.online_managed_daily_tasks(id, student_id) on delete cascade,
  unique(task_id, student_id)
);
create index online_managed_daily_submissions_student_idx on public.online_managed_daily_submissions(student_id, submitted_at desc);

create table public.online_managed_exemptions (
  id uuid primary key default gen_random_uuid(),
  student_id text not null references public.students(id) on delete cascade,
  task_id uuid references public.online_managed_tasks(id) on delete cascade,
  daily_task_id uuid,
  kind text not null check (kind in ('sick','family','other')),
  reason text not null check (length(trim(reason)) between 2 and 1000),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decision_note text,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key(daily_task_id, student_id) references public.online_managed_daily_tasks(id, student_id) on delete cascade,
  check (num_nonnulls(task_id, daily_task_id) = 1)
);
create index online_managed_exemptions_student_idx on public.online_managed_exemptions(student_id, created_at desc);
create index online_managed_exemptions_pending_idx on public.online_managed_exemptions(created_at) where status = 'pending';
create unique index online_managed_exemptions_task_uidx on public.online_managed_exemptions(student_id, task_id)
  where task_id is not null and status in ('pending','approved');
create unique index online_managed_exemptions_daily_uidx on public.online_managed_exemptions(student_id, daily_task_id)
  where daily_task_id is not null and status in ('pending','approved');

alter table public.penalties add column online_daily_task_id uuid references public.online_managed_daily_tasks(id) on delete set null;
create unique index penalties_online_daily_rule_uidx on public.penalties(student_id, online_daily_task_id, rule_key)
  where online_daily_task_id is not null and source = 'auto';

alter table public.online_managed_daily_tasks enable row level security;
alter table public.online_managed_daily_submissions enable row level security;
alter table public.online_managed_exemptions enable row level security;
revoke all on public.online_managed_daily_tasks, public.online_managed_daily_submissions, public.online_managed_exemptions from public, anon, authenticated;
grant select, insert, update, delete on public.online_managed_daily_tasks, public.online_managed_daily_submissions, public.online_managed_exemptions to service_role;

-- 자동 판정과 면제 승인은 같은 학생 행을 잠가 직렬화한다. 수동·다른 기능의 벌점은 그대로 둔다.
create function public.online_managed_guard_auto_penalty() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare source_id uuid;
begin
  if new.source <> 'auto' or (new.online_task_id is null and new.online_daily_task_id is null) then return new; end if;
  perform 1 from public.students where id = new.student_id for update;
  if new.online_daily_task_id is not null then
    select source_task_id into source_id from public.online_managed_daily_tasks where id = new.online_daily_task_id;
  end if;
  if exists (select 1 from public.online_managed_exemptions e where e.student_id = new.student_id and e.status = 'approved'
    and (e.task_id = new.online_task_id or e.daily_task_id = new.online_daily_task_id or e.task_id = source_id)) then return null; end if;
  -- 취소 이력도 포함해 같은 과제의 missing/late를 중복 기록하지 않는다.
  if exists (select 1 from public.penalties p where p.student_id = new.student_id and p.source = 'auto'
    and ((new.online_task_id is not null and p.online_task_id = new.online_task_id)
      or (new.online_daily_task_id is not null and p.online_daily_task_id = new.online_daily_task_id))) then return null; end if;
  return new;
end $$;
revoke all on function public.online_managed_guard_auto_penalty() from public, anon, authenticated;
grant execute on function public.online_managed_guard_auto_penalty() to service_role;
create trigger online_managed_auto_penalty_guard before insert on public.penalties
for each row execute function public.online_managed_guard_auto_penalty();

create function public.online_managed_decide_exemption(p_id uuid, p_decision text, p_actor text, p_note text default '') returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare e public.online_managed_exemptions; sid text; canceled integer := 0;
begin
  if p_decision not in ('approved','rejected') or p_decision is null or nullif(trim(p_actor),'') is null
    or length(coalesce(p_note,'')) > 1000 or (p_decision = 'rejected' and nullif(trim(p_note),'') is null) then
    raise exception 'invalid_request';
  end if;
  select student_id into sid from public.online_managed_exemptions where id = p_id;
  perform 1 from public.students where id = sid for update;
  select * into e from public.online_managed_exemptions where id = p_id for update;
  if e.id is null or e.status <> 'pending' then return jsonb_build_object('ok', false); end if;
  update public.online_managed_exemptions set status = p_decision, decision_note = p_note,
    decided_by = p_actor, decided_at = now() where id = p_id returning * into e;
  if p_decision = 'approved' then
    update public.penalties p set deleted_at = now(), deleted_by = left(p_actor || ': 면제 승인',240)
    where p.student_id = e.student_id and p.source = 'auto' and p.deleted_at is null
      and (p.online_task_id = e.task_id or p.online_daily_task_id = e.daily_task_id
        or p.online_daily_task_id in (select id from public.online_managed_daily_tasks where source_task_id = e.task_id and student_id = e.student_id));
    get diagnostics canceled = row_count;
  end if;
  return jsonb_build_object('ok',true,'exemption',to_jsonb(e),'canceled',canceled);
end $$;
revoke all on function public.online_managed_decide_exemption(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.online_managed_decide_exemption(uuid,text,text,text) to service_role;

commit;
