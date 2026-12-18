-- Old applications can still be reviewed with a manually assigned number.
alter table public.lecture_applications
  add column requested_registration_number text
    constraint lecture_applications_requested_registration_number_check
    check (requested_registration_number is null or (
      course_type = 'offline'
      and requested_registration_number ~ '^[1-9][0-9]{3,4}$'
      and right(requested_registration_number, 3) <> '000'
    ));

create unique index lecture_applications_active_registration_number_idx
on public.lecture_applications (requested_registration_number)
where requested_registration_number is not null and status in ('pending', 'approved');

create or replace function public.approve_lecture_application()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  next_student_id text;
  next_class_name text;
  next_attendance_excluded boolean;
begin
  if tg_op = 'INSERT' then
    if new.requested_registration_number is not null
      and new.approved_student_id is distinct from new.requested_registration_number
      and exists (select 1 from public.students where id = new.requested_registration_number) then
      raise exception 'registration_number_in_use';
    end if;
    return new;
  end if;

  new.updated_at := now();

  if old.status = 'approved'
    and new.status <> 'approved'
    and not (
      new.status = 'cancelled'
      and new.approved_student_id is not null
      and exists (
        select 1
        from public.students
        where id = new.approved_student_id
          and is_active = false
      )
    ) then
    raise exception 'approved_application_is_final';
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    if new.course_type in ('offline', 'online_managed') then
      if old.requested_registration_number is not null then
        new.requested_registration_number := old.requested_registration_number;
        new.cohort := left(new.requested_registration_number, -3)::smallint;
        next_student_id := new.requested_registration_number;
      else
        next_student_id := nullif(btrim(new.approved_student_id), '');
      end if;
      if new.cohort is null or new.cohort < 1 or new.cohort > 99 then
        raise exception 'invalid_cohort';
      end if;
      if next_student_id is null then
        raise exception 'registration_number_required';
      end if;
      if next_student_id !~ ('^' || new.cohort::text || '[0-9]{3}$')
        or right(next_student_id, 3) = '000' then
        raise exception 'registration_number_cohort_mismatch';
      end if;
      if exists (select 1 from public.students where id = next_student_id) then
        raise exception 'registration_number_in_use';
      end if;
    else
      loop
        next_student_id := (900000 + nextval('public.lecture_student_number_seq'))::text;
        exit when not exists (select 1 from public.students where id = next_student_id);
      end loop;
    end if;

    next_class_name := case new.course_type
      when 'offline' then '오프라인반'
      when 'online_managed' then '온라인 관리반'
      else '수강생'
    end;
    next_attendance_excluded := new.course_type <> 'offline';

    insert into public.students (
      id,
      name,
      class_name,
      student_category,
      cohort,
      phone,
      track,
      gender,
      attendance_excluded,
      fitness_excluded,
      is_active,
      created_at
    ) values (
      next_student_id,
      new.name,
      next_class_name,
      new.course_type,
      case when new.course_type = 'lecture' then null else new.cohort end,
      case when new.requested_registration_number is not null then new.phone_normalized end,
      new.track,
      new.gender,
      next_attendance_excluded,
      false,
      true,
      now()
    );

    new.approved_student_id := next_student_id;
    new.reviewed_at := coalesce(new.reviewed_at, now());
    new.rejection_reason := null;
  elsif new.status = 'rejected' and old.status <> 'rejected' then
    if nullif(btrim(new.rejection_reason), '') is null then
      raise exception 'rejection_reason_required';
    end if;
    new.reviewed_at := coalesce(new.reviewed_at, now());
  end if;

  return new;
end;
$$;

drop trigger if exists lecture_application_review_trigger on public.lecture_applications;
create trigger lecture_application_review_trigger
before insert or update of status on public.lecture_applications
for each row
execute function public.approve_lecture_application();

create or replace function public.complete_offline_student_signup(p_application jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  application public.lecture_applications := jsonb_populate_record(null::public.lecture_applications, p_application);
  student public.students;
  receipt public.lecture_applications;
begin
  select * into student from public.students
  where id = application.requested_registration_number
    and id <> '99001'
    and is_active and student_category = 'offline' and account_type = 'student'
  for update;

  if not found or application.course_type is distinct from 'offline'
    or normalize(btrim(student.name)) is distinct from normalize(btrim(application.name)) then
    return jsonb_build_object('error', 'offline_roster_mismatch');
  end if;
  if student.app_registered_at is not null or student.password_hash is not null then
    return jsonb_build_object('error', 'offline_already_registered');
  end if;
  if application.lookup_token_hash is null then
    return jsonb_build_object('error', 'offline_roster_mismatch');
  end if;

  select * into receipt from public.lecture_applications
  where requested_registration_number = student.id and status in ('pending', 'approved');

  if found then
    if receipt.status <> 'approved' or receipt.reviewed_by is distinct from 'system:offline_roster'
      or receipt.approved_student_id is distinct from student.id then
      return jsonb_build_object('error', 'registration_number_in_use');
    end if;
    update public.lecture_applications set
      phone = application.phone, phone_normalized = application.phone_normalized,
      birth_date = application.birth_date, gender = application.gender, track = application.track,
      referral_source = application.referral_source, referral_source_detail = application.referral_source_detail,
      privacy_consent_at = application.privacy_consent_at, terms_consent_at = application.terms_consent_at,
      lookup_token_hash = application.lookup_token_hash, reviewed_at = now(), updated_at = now()
    where id = receipt.id returning * into receipt;
  else
    insert into public.lecture_applications (
      name, phone, phone_normalized, birth_date, gender, track, course_type, cohort,
      requested_registration_number, referral_source, referral_source_detail, lookup_token_hash,
      privacy_consent_at, terms_consent_at, status, approved_student_id, reviewed_at, reviewed_by
    ) values (
      student.name, application.phone, application.phone_normalized, application.birth_date, application.gender, application.track,
      'offline', coalesce(student.cohort, left(student.id, -3)::smallint), student.id,
      application.referral_source, application.referral_source_detail, application.lookup_token_hash,
      application.privacy_consent_at, application.terms_consent_at, 'approved', student.id, now(), 'system:offline_roster'
    ) returning * into receipt;
  end if;

  update public.students
  set track = application.track, gender = application.gender,
    phone = coalesce(nullif(btrim(student.phone), ''), application.phone_normalized)
  where id = student.id;
  return jsonb_build_object('applicationId', receipt.id, 'approvedStudentId', student.id, 'submittedAt', receipt.created_at,
    'student', jsonb_build_object('id', student.id, 'name', student.name, 'className', student.class_name,
      'cohort', receipt.cohort::text, 'studentCategory', 'offline', 'isActive', true, 'track', application.track,
      'gender', application.gender));
end;
$$;

revoke all on function public.complete_offline_student_signup(jsonb) from public, anon, authenticated;
grant execute on function public.complete_offline_student_signup(jsonb) to service_role;

create schema if not exists private;
revoke all on schema private from public;

create or replace function private.require_offline_signup_on_first_device()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.student_category = 'offline' and old.account_type = 'student' and old.is_active
    and old.id <> '99001' and old.id ~ '^[1-9][0-9]{3,4}$' and right(old.id, 3) <> '000'
    and old.app_registered_at is null and old.password_hash is null
    and (new.app_registered_at is not null or new.password_hash is not null)
    and not exists (
      select 1 from public.lecture_applications a
      where a.approved_student_id = old.id and a.status = 'approved'
        and (a.reviewed_by is distinct from 'system:offline_roster' or (
          a.lookup_token_hash = current_setting('app.offline_signup_token_hash', true)
          and normalize(btrim(a.name)) = normalize(btrim(old.name))
          and a.reviewed_at >= now() - interval '15 minutes'
        ))
    ) then
    raise exception 'offline_signup_required';
  end if;
  return new;
end;
$$;

revoke all on function private.require_offline_signup_on_first_device() from public;

drop trigger if exists require_offline_signup_on_first_device on public.students;
create trigger require_offline_signup_on_first_device
before update of app_registered_at, password_hash on public.students
for each row execute function private.require_offline_signup_on_first_device();

create or replace function public.register_student_device_with_offline_signup(
  p_student_id text, p_password_hash text, p_device_token_hash text, p_token_preview text,
  p_device_label text, p_track text, p_gender text, p_client_display_mode text, p_client_user_agent text,
  p_signup_token_hash text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
begin
  perform set_config('app.offline_signup_token_hash', p_signup_token_hash, true);
  return public.register_student_device(p_student_id, p_password_hash, p_device_token_hash, p_token_preview,
    p_device_label, p_track, p_gender, p_client_display_mode, p_client_user_agent);
end;
$$;

revoke all on function public.register_student_device_with_offline_signup(text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_student_device_with_offline_signup(text, text, text, text, text, text, text, text, text, text) to service_role;
