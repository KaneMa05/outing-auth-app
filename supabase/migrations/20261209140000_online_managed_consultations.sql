-- 3단계 관리자 상담 기록. 기존 학생, 과제, 벌점 데이터에는 변경을 가하지 않는다.
begin;

create table public.online_managed_consultations (
  id uuid primary key default gen_random_uuid(),
  student_id text not null references public.students(id) on delete cascade,
  consulted_on date not null,
  summary text not null check (length(btrim(summary)) between 2 and 2000),
  follow_up text check (length(follow_up) <= 1000),
  created_by text not null check (length(btrim(created_by)) between 1 and 100),
  created_at timestamptz not null default now()
);

create index online_managed_consultations_student_date_idx
  on public.online_managed_consultations(student_id, consulted_on desc, created_at desc);

alter table public.online_managed_consultations enable row level security;
revoke all on public.online_managed_consultations from public, anon, authenticated;
grant select, insert on public.online_managed_consultations to service_role;

commit;
