-- Additive. Study on the lecture site (lectures and MBT) is credited only after
-- the student returns and confirms: at most 90 minutes per visit, 5 hours per
-- 04:00 KST study day. The session stays paused while the student is away.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table public.study_cafe_external_visits (
  id uuid primary key default gen_random_uuid(),
  student_id text not null references public.students(id) on delete cascade,
  session_id uuid not null references public.study_cafe_sessions(id) on delete cascade,
  subject_name text not null,
  started_at timestamptz not null,
  -- Set when the timer runs again elsewhere, so no minute is counted twice.
  ended_at timestamptz,
  max_seconds integer not null check (max_seconds between 1 and 5400),
  credited_seconds integer check (credited_seconds between 0 and max_seconds),
  confirmed_at timestamptz
);
create unique index study_cafe_external_one_pending_idx
  on public.study_cafe_external_visits (student_id) where confirmed_at is null;
create index study_cafe_external_student_started_idx
  on public.study_cafe_external_visits (student_id, started_at desc);
create index study_cafe_external_session_idx
  on public.study_cafe_external_visits (session_id);
alter table public.study_cafe_external_visits enable row level security;
revoke all on public.study_cafe_external_visits from public, anon, authenticated;
grant all on public.study_cafe_external_visits to service_role;

-- Definer: a timer started through any role must never fail on this table's grants.
create function public.close_study_cafe_external_visit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.study_cafe_external_visits
    set ended_at = greatest(started_at, new.active_started_at)
    where student_id = new.student_id and confirmed_at is null and ended_at is null;
  return new;
end;
$$;
create trigger study_cafe_external_timer_started
after insert or update of status on public.study_cafe_sessions
for each row when (new.status = 'running')
execute function public.close_study_cafe_external_visit();

create function public.study_cafe_external_remaining(p_student_id text, p_at timestamptz)
returns integer language sql stable security invoker set search_path = '' as $$
  select greatest(0, 18000 - coalesce(sum(credited_seconds), 0))::integer
  from public.study_cafe_external_visits
  where student_id = p_student_id
    and ((started_at at time zone 'Asia/Seoul') - interval '4 hours')::date
      = ((p_at at time zone 'Asia/Seoul') - interval '4 hours')::date;
$$;

create function public.study_cafe_external_status(p_student_id text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'ok', true,
    'remainingSeconds', public.study_cafe_external_remaining(p_student_id, now()),
    'visit', (
      select jsonb_build_object('id', id, 'subject', subject_name, 'maxSeconds', max_seconds,
        'elapsedSeconds', greatest(0, floor(extract(epoch from coalesce(ended_at, now()) - started_at)))::integer)
      from public.study_cafe_external_visits
      where student_id = p_student_id and confirmed_at is null));
$$;

create function public.study_cafe_external_start(p_student_id text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_session public.study_cafe_sessions%rowtype;
  v_max integer;
  v_until timestamptz;
begin
  select * into v_session from public.study_cafe_sessions
    where student_id = p_student_id and status in ('running', 'paused')
    order by started_at desc limit 1 for update;
  if exists (select 1 from public.study_cafe_external_visits
      where student_id = p_student_id and confirmed_at is null) then
    return public.study_cafe_external_status(p_student_id) || '{"ok":false,"error":"external_pending"}';
  end if;
  if v_session.status is distinct from 'running' then
    return '{"ok":false,"error":"running_session_required"}';
  end if;
  v_max := least(5400, public.study_cafe_external_remaining(p_student_id, v_now));
  if v_max < 60 then
    return '{"ok":false,"error":"external_limit_reached"}';
  end if;

  update public.study_cafe_sessions set status = 'paused', active_started_at = null, updated_at = v_now,
    elapsed_seconds = elapsed_seconds
      + greatest(0, floor(extract(epoch from v_now - v_session.active_started_at)))::integer
    where id = v_session.id;
  insert into public.study_cafe_external_visits (student_id, session_id, subject_name, started_at, max_seconds)
    values (p_student_id, v_session.id, v_session.subject_name, v_now, v_max);
  -- Future activity times keep the seat until the visit limit; the existing
  -- 15-minute idle release then applies without any change to its code.
  v_until := v_now + make_interval(secs => v_max);
  update public.study_cafe_presence set last_heartbeat_at = v_until, updated_at = v_until
    where student_id = p_student_id;
  update public.study_cafe_room_members set updated_at = v_until
    where student_id = p_student_id and seat_number is not null;
  return public.study_cafe_external_status(p_student_id);
end;
$$;

create function public.study_cafe_external_finish(p_student_id text, p_visit_id uuid, p_seconds integer)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_visit public.study_cafe_external_visits%rowtype;
  v_credit integer;
begin
  select * into v_visit from public.study_cafe_external_visits
    where id = p_visit_id and student_id = p_student_id for update;
  if not found then
    return '{"ok":false,"error":"external_not_found"}';
  end if;
  -- A repeated tap or retry returns the saved result and never adds time twice.
  if v_visit.confirmed_at is null then
    v_credit := greatest(0, least(coalesce(p_seconds, 0), v_visit.max_seconds,
      floor(extract(epoch from coalesce(v_visit.ended_at, v_now) - v_visit.started_at))::integer,
      public.study_cafe_external_remaining(p_student_id, v_visit.started_at)));
    update public.study_cafe_external_visits
      set credited_seconds = v_credit, confirmed_at = v_now where id = v_visit.id
      returning * into v_visit;
    if v_credit > 0 then
      update public.study_cafe_sessions
        set elapsed_seconds = elapsed_seconds + v_credit, updated_at = v_now
        where id = v_visit.session_id;
      insert into public.student_reward_focus_intervals (session_id, student_id, started_at, ended_at)
        values (v_visit.session_id, p_student_id, v_visit.started_at,
          v_visit.started_at + make_interval(secs => v_credit))
        on conflict (session_id, started_at) do nothing;
    end if;
    if exists (select 1 from public.study_cafe_sessions
        where student_id = p_student_id and status = 'paused') then
      update public.study_cafe_presence
        set status = 'paused', last_heartbeat_at = v_now, updated_at = v_now
        where student_id = p_student_id;
      update public.study_cafe_room_members set updated_at = v_now
        where student_id = p_student_id and seat_number is not null;
    end if;
  end if;
  return public.study_cafe_external_status(p_student_id)
    || jsonb_build_object('creditedSeconds', v_visit.credited_seconds);
end;
$$;

revoke all on function public.close_study_cafe_external_visit() from public, anon, authenticated;
revoke all on function public.study_cafe_external_remaining(text, timestamptz) from public, anon, authenticated;
revoke all on function public.study_cafe_external_status(text) from public, anon, authenticated;
revoke all on function public.study_cafe_external_start(text) from public, anon, authenticated;
revoke all on function public.study_cafe_external_finish(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.close_study_cafe_external_visit() to service_role;
grant execute on function public.study_cafe_external_remaining(text, timestamptz) to service_role;
grant execute on function public.study_cafe_external_status(text) to service_role;
grant execute on function public.study_cafe_external_start(text) to service_role;
grant execute on function public.study_cafe_external_finish(text, uuid, integer) to service_role;
notify pgrst, 'reload schema';
commit;
