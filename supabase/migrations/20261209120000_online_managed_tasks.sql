-- 온라인 관리반 과제·제출·자동 벌점 (1단계)
-- 추가 전용 마이그레이션: 기존 표의 데이터와 동작을 바꾸지 않는다.
-- 새 표는 RLS를 켜고 정책을 두지 않으므로 anon 키로는 읽거나 쓸 수 없다.
-- 모든 접근은 api/online-managed.js(서비스 역할)를 거친다.

create table if not exists public.online_managed_config (
  id text primary key default 'default',
  data jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists public.online_managed_tasks (
  id uuid primary key default gen_random_uuid(),
  cohort text not null default '',
  week_number integer not null check (week_number between 1 and 60),
  kind text not null check (kind in ('weekly_exam', 'wrong_note', 'weekly_fitness')),
  title text not null,
  opens_at timestamptz not null,
  due_at timestamptz not null,
  exam_id uuid references public.exams(id) on delete set null,
  targets jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (due_at > opens_at),
  unique (cohort, week_number, kind)
);

create index if not exists online_managed_tasks_due_idx
on public.online_managed_tasks (due_at)
where is_active;

create table if not exists public.online_managed_submissions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.online_managed_tasks(id) on delete cascade,
  student_id text not null references public.students(id) on delete cascade,
  submitted_at timestamptz not null default now(),
  is_late boolean not null default false,
  payload jsonb not null default '{}'::jsonb,
  review_status text not null default 'unchecked'
    check (review_status in ('unchecked', 'ok', 'returned')),
  review_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (task_id, student_id)
);

create index if not exists online_managed_submissions_student_idx
on public.online_managed_submissions (student_id, submitted_at desc);

create table if not exists public.online_managed_study_checks (
  student_id text not null references public.students(id) on delete cascade,
  study_date date not null,
  items jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (student_id, study_date)
);

-- 월간 리포트의 1주차부터의 그래프를 위해 주차별 전체 석차(온·오프 통합)를 쌓는다.
create table if not exists public.online_managed_weekly_ranks (
  task_id uuid not null references public.online_managed_tasks(id) on delete cascade,
  student_id text not null references public.students(id) on delete cascade,
  exam_id uuid not null references public.exams(id) on delete cascade,
  week_number integer not null,
  score numeric not null default 0,
  wrong_count integer,
  rank integer not null,
  total integer not null,
  computed_at timestamptz not null default now(),
  primary key (task_id, student_id)
);

-- 기존 상/벌점 표: 자동/조교 구분, 과제 연결, 수정 기록.
alter table public.penalties
add column if not exists source text not null default 'manual',
add column if not exists online_task_id uuid references public.online_managed_tasks(id) on delete set null,
add column if not exists rule_key text,
add column if not exists original_points integer,
add column if not exists original_reason text,
add column if not exists edited_at timestamptz,
add column if not exists edited_by text;

do $$
begin
  alter table public.penalties
  add constraint penalties_source_check check (source in ('manual', 'auto', 'ta'));
exception
  when duplicate_object then null;
end $$;

-- 같은 학생·과제·규칙의 자동 벌점은 한 번만 생긴다. 취소(deleted_at)한 뒤에도 다시 생기지 않는다.
create unique index if not exists penalties_online_task_rule_uidx
on public.penalties (student_id, online_task_id, rule_key)
where online_task_id is not null and source = 'auto';

alter table public.online_managed_config enable row level security;
alter table public.online_managed_tasks enable row level security;
alter table public.online_managed_submissions enable row level security;
alter table public.online_managed_study_checks enable row level security;
alter table public.online_managed_weekly_ranks enable row level security;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('online-managed-submissions', 'online-managed-submissions', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
