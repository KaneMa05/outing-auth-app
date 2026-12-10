-- 온관반 월간 리포트(발급형). 4주 단위 회차마다 학생별 리포트를 관리자가 초안 → 코멘트 확인 → 발행한다.
-- 발행 시점의 숫자를 data에 그대로 저장해, 나중에 성적이 바뀌어도 발행본은 바뀌지 않는다(다시 발행하면 판 번호가 오른다).
-- 추가 전용이며 기존 표와 데이터는 바꾸지 않는다. 서비스 역할(API)만 읽고 쓴다.
begin;

create table public.online_managed_reports (
  id uuid primary key default gen_random_uuid(),
  student_id text not null references public.students(id) on delete cascade,
  cohort text not null default '',
  period_index integer not null check (period_index between 1 and 20),
  week_from integer not null check (week_from between 1 and 61),
  week_to integer not null check (week_to between week_from and 61),
  period_from date not null,
  period_to date not null check (period_to >= period_from),
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  comment_draft text not null default '' check (length(comment_draft) <= 2000),
  comment text check (comment is null or length(comment) <= 2000),
  reviewed_by text check (reviewed_by is null or length(reviewed_by) <= 100),
  reviewed_at timestamptz,
  status text not null default 'draft' check (status in ('draft', 'published')),
  edition integer not null default 0 check (edition between 0 and 99),
  published_at timestamptz,
  published_by text check (published_by is null or length(published_by) <= 100),
  viewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, cohort, period_index),
  check (status = 'draft' or (published_at is not null and edition >= 1))
);

create index online_managed_reports_period_idx on public.online_managed_reports(cohort, period_index, status);
create index online_managed_reports_student_idx on public.online_managed_reports(student_id, period_index desc) where status = 'published';

alter table public.online_managed_reports enable row level security;
revoke all on public.online_managed_reports from public, anon, authenticated;
grant select, insert, update on public.online_managed_reports to service_role;

commit;
