begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

-- Contact numbers supplied for this interview collection stay separate from the general roster.
create table public.ip_interview_report_gift_contacts (
 student_id text primary key references public.ip_members(student_id) on delete cascade,
 phone text not null check (phone ~ '^01[0-9]{8,9}$')
);
alter table public.ip_interview_report_gift_contacts enable row level security;
revoke all on public.ip_interview_report_gift_contacts from public, anon, authenticated;
grant select, insert on public.ip_interview_report_gift_contacts to service_role;

create function public.ip_interview_report_gift_service(p_action text, p_actor jsonb, p_body jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 v_student text := p_actor->>'id';
 v_phone text := p_body->>'giftPhone';
 v_has_contact boolean;
 v_has_submitted boolean;
 v_result jsonb;
begin
 if p_actor->>'type' is distinct from 'student' or coalesce(v_student,'')='' then raise exception 'forbidden'; end if;
 if p_action is null or p_action not in ('interview_report_gift_defaults','interview_report_gift_contact_save','interview_report_submit_with_contact') then
  raise exception 'unsupported_action';
 end if;
 if v_phone is not null and v_phone !~ '^01[0-9]{8,9}$' then raise exception 'invalid_phone'; end if;
 if p_action='interview_report_submit_with_contact' then
  -- Validate the question and contact in the same transaction.
  v_result:=public.ip_interview_report_service('interview_report_submit',p_actor,p_body-'giftPhone');
 else
  v_result:=public.ip_interview_report_service('interview_report_defaults',p_actor,'{}');
 end if;

 select exists(select 1 from public.ip_interview_report_gift_contacts where student_id=v_student)
  or exists(select 1 from public.ip_admin_contacts where student_id=v_student and phone<>'')
 into v_has_contact;
 if p_action<>'interview_report_submit_with_contact' then
  select exists(select 1 from public.ip_interview_reports where student_id=v_student) into v_has_submitted;
 end if;
 if p_action='interview_report_gift_defaults' then
  return v_result||jsonb_build_object('hasContact',v_has_contact,'hasSubmitted',v_has_submitted);
 end if;
 if p_action='interview_report_gift_contact_save' and not v_has_submitted then raise exception 'not_submitted'; end if;
 if not v_has_contact then
  if v_phone is null then raise exception 'gift_contact_required'; end if;
  insert into public.ip_interview_report_gift_contacts(student_id,phone) values(v_student,v_phone)
  on conflict(student_id) do nothing;
 end if;
 return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.ip_interview_report_gift_service(text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.ip_interview_report_gift_service(text,jsonb,jsonb) to service_role;

create or replace function public.ip_interview_collection_roster(p_action text, p_actor jsonb, p_body jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 v_page integer := coalesce((p_body->>'page')::integer,0);
 v_date date;
 v_type text := p_body->>'interviewType';
 v_region text := p_body->>'interviewRegion';
 v_missing_contact boolean := coalesce((p_body->>'missingContact')::boolean,false);
 v_target text := p_body->>'targetStudentId';
 v_expected_region text := p_body->>'expectedRegion';
 v_result jsonb;
begin
 if p_actor->>'type' is distinct from 'admin' or coalesce(p_actor->>'id','')='' then
  raise exception 'forbidden';
 end if;
 if v_region is not null and v_region not in ('headquarters','central','west','south','east','jeju') then
  raise exception 'invalid_request';
 end if;
 if p_action='admin_interview_collection_region_save' then
  if not (p_body ? 'interviewRegion' and p_body ? 'expectedRegion') or coalesce(v_target,'')='' or
    (v_expected_region is not null and v_expected_region not in ('headquarters','central','west','south','east','jeju')) then
   raise exception 'invalid_request';
  end if;
  if not exists(select 1 from public.ip_interview_reports where student_id=v_target and hidden_at is null) then
   raise exception 'not_found';
  end if;
  if v_expected_region is null then
   insert into public.ip_interview_report_regions as r(student_id,region) values(v_target,v_region)
   on conflict(student_id) do update set region=excluded.region where r.region is null;
  else
   update public.ip_interview_report_regions set region=v_region where student_id=v_target and region=v_expected_region;
  end if;
  if not found then raise exception 'revision_conflict'; end if;
  return jsonb_build_object('ok',true);
 end if;

 if p_action is distinct from 'admin_interview_collection_roster' or v_page not between 0 and 100000 or
    (v_type is not null and v_type not in ('pre_questionnaire','job','personality','unclassified')) then
  raise exception 'invalid_request';
 end if;
 if p_body->>'interviewDate' is not null then
  if (p_body->>'interviewDate') !~ '^2026-12-1[4-7]$' then raise exception 'invalid_request'; end if;
  v_date:=(p_body->>'interviewDate')::date;
 end if;

 with matched as (
  select r.id,r.student_id,r.interview_date,r.interview_type,r.question,r.followups,r.created_at,r.position
  from public.ip_interview_reports r
  left join public.ip_interview_report_regions reg on reg.student_id=r.student_id
  where r.hidden_at is null and (not (p_body ? 'interviewDate') or r.interview_date is not distinct from v_date)
    and (v_type is null or r.interview_type=v_type)
    and (not (p_body ? 'interviewRegion') or reg.region is not distinct from v_region)
    and (not v_missing_contact or (
      not exists(select 1 from public.ip_interview_report_gift_contacts g where g.student_id=r.student_id)
      and not exists(select 1 from public.ip_admin_contacts c join public.ip_student_directory d on d.id=c.student_id
        where c.student_id=r.student_id and c.phone<>'' and d.is_active and coalesce(d.account_type,'student')='student')
    ))
 ), students as (
  select student_id,max(created_at) as submitted_at,
    coalesce(array_agg(distinct interview_date order by interview_date) filter(where interview_date is not null),'{}'::date[]) as interview_dates
  from matched group by student_id
 ), selected as (
  select * from students order by submitted_at desc,student_id limit 30 offset v_page*30
 ), unique_questions as (
  select distinct on (r.student_id,r.created_at,r.interview_type,r.interview_date,r.question,r.followups) r.*
  from matched r join selected s on s.student_id=r.student_id
  order by r.student_id,r.created_at,r.interview_type,r.interview_date,r.question,r.followups,r.position,r.id
 ), questions as (
  select r.student_id,jsonb_agg(jsonb_build_object('interview_type',r.interview_type,'question',r.question,'followups',r.followups)
    order by r.created_at,r.position,r.id) as questions
  from unique_questions r group by r.student_id
 )
 select jsonb_build_object('ok',true,'pageSize',30,'total',(select count(*) from students),
  'hasUnclassified',exists(select 1 from matched where interview_type='unclassified'),
  'students',coalesce(jsonb_agg(jsonb_build_object(
    'student_id',s.student_id,'submitted_at',s.submitted_at,'interview_dates',s.interview_dates,'name',o.name,
    'phone',coalesce(nullif(c.phone,''),g.phone),'exam_number',m.exam_number,'region',reg.region,'track',m.track,'questions',q.questions)
    order by s.submitted_at desc,s.student_id),'[]'::jsonb))
 into v_result
 from selected s join questions q on q.student_id=s.student_id
 join public.ip_members m on m.student_id=s.student_id join public.ip_owners o on o.id=s.student_id
 left join public.ip_interview_report_regions reg on reg.student_id=s.student_id
 left join public.ip_admin_contacts c on c.student_id=s.student_id and exists(
   select 1 from public.ip_student_directory d where d.id=s.student_id and d.is_active and coalesce(d.account_type,'student')='student'
 )
 left join public.ip_interview_report_gift_contacts g on g.student_id=s.student_id;
 return v_result;
end;
$$;

notify pgrst, 'reload schema';
commit;
