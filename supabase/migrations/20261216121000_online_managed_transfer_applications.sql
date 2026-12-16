create table public.online_managed_transfer_applications (
  id uuid primary key default gen_random_uuid(),
  student_id text not null references public.students(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  cohort smallint check (cohort between 1 and 99),
  rejection_reason text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.online_managed_transfer_applications enable row level security;
revoke all on public.online_managed_transfer_applications from public, anon, authenticated;
grant select, insert, update on public.online_managed_transfer_applications to service_role;

create index online_managed_transfer_applications_student_history
  on public.online_managed_transfer_applications (student_id, created_at desc);
create unique index online_managed_transfer_applications_one_pending
  on public.online_managed_transfer_applications (student_id) where status = 'pending';

create function public.review_online_managed_transfer_application(
  p_id uuid, p_status text, p_registration_number text, p_cohort integer, p_reason text, p_actor text
) returns public.online_managed_transfer_applications
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_student_id text;
  v_application public.online_managed_transfer_applications%rowtype;
begin
  if p_status is null or p_status not in ('approved', 'rejected') or nullif(btrim(p_actor), '') is null then
    raise exception 'invalid_review';
  end if;
  if p_status = 'rejected' and (nullif(btrim(p_reason), '') is null or length(p_reason) > 300) then
    raise exception 'rejection_reason_required';
  end if;

  select student_id into v_student_id from public.online_managed_transfer_applications where id = p_id;
  if not found then raise exception 'application_already_reviewed'; end if;
  -- Use the same lock order as the standalone number conversion.
  perform pg_advisory_xact_lock(hashtext(v_student_id)::bigint);
  select * into v_application from public.online_managed_transfer_applications where id = p_id for update;
  if not found or v_application.status <> 'pending' or v_application.student_id <> v_student_id then
    raise exception 'application_already_reviewed';
  end if;

  if p_status = 'approved' then
    perform public.convert_student_to_online_managed(v_student_id, p_registration_number, p_cohort, p_actor);
  end if;

  update public.online_managed_transfer_applications set
    status = p_status,
    cohort = case when p_status = 'approved' then p_cohort end,
    rejection_reason = case when p_status = 'rejected' then btrim(p_reason) end,
    reviewed_by = btrim(p_actor),
    reviewed_at = now()
  where id = p_id returning * into v_application;
  return v_application;
end;
$$;

revoke all on function public.review_online_managed_transfer_application(uuid, text, text, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.review_online_managed_transfer_application(uuid, text, text, integer, text, text)
  to service_role;
