-- 온관반 예약 알림(마감 2시간 전, 이번 주 주간 체력 목표) 발송 기록. 매시 cron이 같은 알림을 두 번 보내지 않게 한다.
-- 추가 전용이며 기존 표와 데이터는 바꾸지 않는다. 서비스 역할(API)만 읽고 쓴다. 알림 내용은 저장하지 않는다.
begin;

create table public.online_managed_push_log (
  key text primary key check (length(key) between 1 and 200),
  student_id text not null references public.students(id) on delete cascade,
  kind text not null check (kind in ('deadline', 'fitness_target')),
  created_at timestamptz not null default now()
);

create index online_managed_push_log_created_idx on public.online_managed_push_log(created_at);

alter table public.online_managed_push_log enable row level security;
revoke all on public.online_managed_push_log from public, anon, authenticated;
grant select, insert, delete on public.online_managed_push_log to service_role;

commit;
