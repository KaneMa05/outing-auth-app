-- 온관반 순공 챌린지: 학생이 직접 정한 하루·주간 순공 목표(분). 학생마다 현재 목표 한 줄만 둔다.
-- 추가 전용이며 기존 표와 데이터는 바꾸지 않는다. 서비스 역할(API)만 읽고 쓴다.
begin;

create table public.online_managed_study_goals (
  student_id text primary key references public.students(id) on delete cascade,
  daily_minutes integer not null check (daily_minutes between 60 and 960 and daily_minutes % 30 = 0),
  weekly_minutes integer not null check (weekly_minutes <= 6000 and weekly_minutes % 60 = 0),
  updated_at timestamptz not null default now(),
  check (weekly_minutes >= daily_minutes)
);

alter table public.online_managed_study_goals enable row level security;
revoke all on public.online_managed_study_goals from public, anon, authenticated;
grant select, insert, update on public.online_managed_study_goals to service_role;

commit;
