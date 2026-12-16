-- 기존 수강생을 온라인 관리반 기수 번호로 바꾸면서 모든 기록을 새 번호로 옮긴다.
-- 한 트랜잭션이라 중간에 하나라도 실패하면 아무것도 바뀌지 않는다.
create table if not exists public.student_number_changes (
  id bigint generated always as identity primary key,
  old_number text not null unique,
  new_number text not null unique,
  previous jsonb not null,
  moved jsonb not null,
  changed_by text not null,
  changed_at timestamptz not null default now()
);
alter table public.student_number_changes enable row level security;
revoke all on public.student_number_changes from public, anon, authenticated;
grant select on public.student_number_changes to service_role;

create or replace function public.convert_student_to_online_managed(
  p_old_id text, p_new_id text, p_cohort integer, p_actor text
) returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_old public.students%rowtype;
  v_new public.students%rowtype;
  v_ref record;
  v_count bigint;
  v_moved jsonb := '{}'::jsonb;
begin
  if p_cohort is null or p_cohort not between 1 and 99 then raise exception 'invalid_cohort'; end if;
  if p_new_id is null or p_new_id !~ ('^' || p_cohort::text || '[0-9]{3}$') or right(p_new_id, 3) = '000' then
    raise exception 'registration_number_cohort_mismatch';
  end if;
  if nullif(btrim(p_actor), '') is null then raise exception 'actor_required'; end if;

  -- 기기 확인·로그인과 같은 잠금 순서(번호 잠금 → 학생 행 잠금)를 쓴다.
  perform pg_advisory_xact_lock(hashtext(p_old_id)::bigint);
  select * into v_old from public.students where id = p_old_id for update;
  if not found then raise exception 'student_not_found'; end if;
  if not v_old.is_active or v_old.account_type <> 'student' or v_old.class_name = '스터디카페 운영계정'
    or v_old.student_category not in ('lecture', 'online_managed')
    or (v_old.student_category = 'online_managed' and p_old_id ~ ('^' || v_old.cohort::text || '[0-9]{3}$')) then
    raise exception 'student_not_convertible';
  end if;
  if exists (select 1 from public.students where id = p_new_id) then raise exception 'registration_number_in_use'; end if;
  if exists (select 1 from public.study_cafe_sessions where student_id = p_old_id and status = 'running') then
    raise exception 'study_session_running';
  end if;
  -- 면접반 기록은 ip_owners.id로, 온관반 과제는 사진 경로와 복합 키로 번호에 묶여 있어 여기서 옮기지 않는다.
  if exists (select 1 from public.ip_owners where id = p_old_id or legacy_student_id = p_old_id) then
    raise exception 'interview_records_exist';
  end if;
  if exists (select 1 from public.online_managed_submissions where student_id = p_old_id)
    or exists (select 1 from public.online_managed_daily_tasks where student_id = p_old_id) then
    raise exception 'managed_task_records_exist';
  end if;

  v_new := v_old;
  v_new.id := p_new_id;
  v_new.student_category := 'online_managed';
  v_new.class_name := '온라인 관리반';
  v_new.cohort := p_cohort;
  v_new.attendance_excluded := true;
  -- 과제 판정은 created_at 이후에 마감한 과제만 본다. 전환 전에 마감한 과제에 벌점이 생기지 않게 한다.
  v_new.created_at := now();
  -- 가입 시각은 보상 등록 기록을 옮긴 뒤에 채운다(먼저 넣으면 트리거가 보상 등록을 새로 만들어 충돌한다).
  v_new.app_registered_at := null;
  insert into public.students select v_new.*;

  -- 학생을 참조하는 모든 외래키를 카탈로그에서 읽어, 나중에 추가된 표도 함께 옮긴다.
  for v_ref in
    select c.conrelid::regclass::text as tbl, a.attname as col
    from pg_catalog.pg_constraint c
    join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.students'::regclass
    order by 1, 2
  loop
    execute format('update %s set %I = $1 where %I = $2', v_ref.tbl, v_ref.col, v_ref.col) using p_new_id, p_old_id;
    get diagnostics v_count = row_count;
    if v_count > 0 then v_moved := v_moved || jsonb_build_object(v_ref.tbl || '.' || v_ref.col, v_count); end if;
  end loop;

  -- 외래키 없이 번호를 저장하는 곳.
  update public.final_exam_scores set student_id = p_new_id where student_id = p_old_id;
  get diagnostics v_count = row_count;
  if v_count > 0 then v_moved := v_moved || jsonb_build_object('final_exam_scores.student_id', v_count); end if;
  update public.student_push_messages set target_student_ids = array_replace(target_student_ids, p_old_id, p_new_id)
    where p_old_id = any(target_student_ids);

  update public.students set app_registered_at = v_old.app_registered_at where id = p_new_id;

  -- 옛 번호를 지우면 남은 기록도 함께 지워지므로, student_id 열이 있는 모든 표에 남은 기록이 없는지 먼저 확인한다.
  for v_ref in
    select c.oid::regclass::text as tbl, a.attname as col
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where n.nspname in ('public', 'private') and c.relkind in ('r', 'p')
      and (a.attname = 'student_id' or exists (
        select 1 from pg_catalog.pg_constraint f
        where f.contype = 'f' and f.confrelid = 'public.students'::regclass and f.conrelid = c.oid and a.attnum = any(f.conkey)))
  loop
    execute format('select count(*) from %s where %I::text = $1', v_ref.tbl, v_ref.col) into v_count using p_old_id;
    if v_count > 0 then raise exception 'records_left_behind' using detail = v_ref.tbl || '.' || v_ref.col; end if;
  end loop;
  delete from public.students where id = p_old_id;

  insert into public.student_number_changes (old_number, new_number, previous, moved, changed_by)
  values (p_old_id, p_new_id, jsonb_build_object('student_category', v_old.student_category, 'class_name', v_old.class_name,
    'cohort', v_old.cohort, 'created_at', v_old.created_at), v_moved, btrim(p_actor));
  return jsonb_build_object('ok', true, 'oldId', p_old_id, 'newId', p_new_id, 'moved', v_moved);
end;
$function$;
revoke all on function public.convert_student_to_online_managed(text, text, integer, text) from public, anon, authenticated;
grant execute on function public.convert_student_to_online_managed(text, text, integer, text) to service_role;
