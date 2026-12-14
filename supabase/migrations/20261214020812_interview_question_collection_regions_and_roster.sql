begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

-- The report tables are scoped to the 2026 third-round interview collection.
create table public.ip_interview_report_regions (
 student_id text primary key references public.ip_members(student_id) on delete cascade,
 region text check (region in ('headquarters','central','west','south','east','jeju'))
);
alter table public.ip_interview_report_regions enable row level security;
revoke all on public.ip_interview_report_regions from public, anon, authenticated;
grant select, insert, update on public.ip_interview_report_regions to service_role;

create function public.ip_interview_collection_roster(p_action text, p_actor jsonb, p_body jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 v_page integer := coalesce((p_body->>'page')::integer,0);
 v_date date;
 v_type text := p_body->>'interviewType';
 v_region text := p_body->>'interviewRegion';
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
    'phone',c.phone,'exam_number',m.exam_number,'region',reg.region,'track',m.track,'questions',q.questions)
    order by s.submitted_at desc,s.student_id),'[]'::jsonb))
 into v_result
 from selected s join questions q on q.student_id=s.student_id
 join public.ip_members m on m.student_id=s.student_id join public.ip_owners o on o.id=s.student_id
 left join public.ip_interview_report_regions reg on reg.student_id=s.student_id
 left join public.ip_admin_contacts c on c.student_id=s.student_id and exists(
   select 1 from public.ip_student_directory d where d.id=s.student_id and d.is_active and coalesce(d.account_type,'student')='student'
 );
 return v_result;
end;
$$;
revoke all on function public.ip_interview_collection_roster(text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.ip_interview_collection_roster(text,jsonb,jsonb) to service_role;

create or replace function public.ip_interview_report_service(p_action text, p_actor jsonb, p_body jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 v_actor text := p_actor->>'id';
 v_admin boolean := left(p_action,6)='admin_';
 v_student text := case when v_admin then p_body->>'targetStudentId' else v_actor end;
 v_page integer := coalesce((p_body->>'page')::integer,0);
 v_status text := p_body->>'status';
 v_type text := nullif(p_body->>'interviewType','');
 v_date date;
 v_region text := p_body->>'interviewRegion';
 v_search text := lower(btrim(coalesce(p_body->>'search','')));
 v_id uuid;
 v_revision integer;
 v_report public.ip_interview_reports;
 v_answer public.ip_interview_report_answers;
 v_item jsonb;
 v_position smallint;
 v_text text;
 v_followups text[];
 v_result jsonb;
begin
 if coalesce(v_actor,'')='' then raise exception 'unauthorized'; end if;
 if (p_actor->>'type') is distinct from (case when v_admin then 'admin' else 'student' end)
   then raise exception 'forbidden'; end if;
 if not v_admin and (
  not coalesce((public.ip_service('status',p_actor,'{}')->>'enabled')::boolean,false)
  or not exists(select 1 from public.ip_members where student_id=v_student and access_product in ('interview_package','interview_only'))
 ) then raise exception 'not_enrolled'; end if;
 if v_page not between 0 and 100000 then raise exception 'invalid_request'; end if;
 if v_type is not null and v_type not in ('pre_questionnaire','job','personality','unclassified') then raise exception 'invalid_request'; end if;

 if p_action='admin_interview_report_board' then
  if v_status is null or v_status not in ('submitted','needs_revision','approved','question_only') then
   raise exception 'invalid_request';
  end if;
  with matched as (
   select r.id as item_id,r.student_id,r.question as prompt_snapshot,r.followups,r.interview_type,r.interview_date,r.revision,r.position,
     o.name,m.track,m.exam_number,coalesce(a.submitted_at,r.created_at) as submitted_at,
     coalesce(a.status,'question_only') as submission_status,a.round as submission_round
   from public.ip_interview_reports r
   join public.ip_members m on m.student_id=r.student_id
   join public.ip_owners o on o.id=r.student_id
   left join lateral (
    select round,status,submitted_at from public.ip_interview_report_answers where report_id=r.id order by round desc limit 1
   ) a on true
   where r.hidden_at is null and (v_type is null or r.interview_type=v_type)
     and (v_search='' or strpos(lower(concat_ws(' ',r.question,array_to_string(r.followups,' '),o.name,m.track,m.exam_number,r.student_id)),v_search)>0)
  ), selected as (
   select * from matched where submission_status=v_status order by submitted_at desc,position,item_id desc limit 30 offset v_page*30
  )
  select jsonb_build_object('ok',true,'pageSize',30,'total',count(*) filter(where submission_status=v_status),
   'pending',count(*) filter(where submission_status='submitted'),'revision',count(*) filter(where submission_status='needs_revision'),
   'approved',count(*) filter(where submission_status='approved'),'questionOnly',count(*) filter(where submission_status='question_only'),
   'submissions',(select coalesce(jsonb_agg(to_jsonb(s) order by submitted_at desc,position,item_id desc),'[]') from selected s))
  into v_result from matched;
  return v_result;
 end if;

 if p_action='interview_report_defaults' then
  return jsonb_build_object('ok',true,
   'interviewRegion',(select region from public.ip_interview_report_regions where student_id=v_student),
   'interviewDate',(select interview_date from public.ip_interview_reports where student_id=v_student
    order by created_at desc,position,id desc limit 1));
 end if;

 if p_action='interview_report_list' then
  select jsonb_build_object('ok',true,'pageSize',20,
   'total',(select count(*) from public.ip_interview_reports where student_id=v_student and (v_type is null or interview_type=v_type)),
   'writings',coalesce(jsonb_agg(public.ip_interview_report_writing(r,a) order by r.created_at desc,r.position,r.id desc),'[]'))
  into v_result
  from (select * from public.ip_interview_reports where student_id=v_student and (v_type is null or interview_type=v_type)
   order by created_at desc,position,id desc limit 20 offset v_page*20) r
  left join lateral (
   select * from public.ip_interview_report_answers where report_id=r.id order by round desc limit 1
  ) a on true;
  return v_result;
 end if;

 if p_action='interview_report_submit' then
  if p_body ? 'interviewRegion' and (v_region is null or v_region not in ('headquarters','central','west','south','east','jeju')) then
   raise exception 'invalid_request';
  end if;
  if p_body ? 'interviewType' and (v_type is null or v_type not in ('pre_questionnaire','job','personality')) then raise exception 'invalid_request'; end if;
  v_type:=coalesce(v_type,'unclassified');
  if p_body->>'interviewDate' is not null then
   if (p_body->>'interviewDate') !~ '^2026-12-1[4-7]$' then raise exception 'invalid_request'; end if;
   v_date:=(p_body->>'interviewDate')::date;
  end if;
  if jsonb_typeof(p_body->'items') is distinct from 'array' then raise exception 'invalid_request'; end if;
  if jsonb_array_length(p_body->'items') not between 1 and 10 or
    (select count(distinct x->>'id') from jsonb_array_elements(p_body->'items') x)<>jsonb_array_length(p_body->'items')
    then raise exception 'invalid_request'; end if;
  -- Acquire report IDs in a consistent order when concurrent retries overlap.
  for v_item,v_position in select x,num from jsonb_array_elements(p_body->'items') with ordinality as items(x,num) order by x->>'id' loop
   v_id:=(v_item->>'id')::uuid;
   v_text:=nullif(btrim(v_item->>'answer'),'');
   v_followups:='{}';
   if v_item ? 'followups' then
    if jsonb_typeof(v_item->'followups') is distinct from 'array' then raise exception 'invalid_request'; end if;
    if jsonb_array_length(v_item->'followups')>5 or exists(
     select 1 from jsonb_array_elements(v_item->'followups') f
     where jsonb_typeof(f) is distinct from 'string' or char_length(btrim(f #>> '{}')) not between 1 and 600
    ) then raise exception 'invalid_request'; end if;
    select array(select btrim(f) from jsonb_array_elements_text(v_item->'followups') with ordinality as items(f,num) order by num) into v_followups;
   end if;
   if v_type='pre_questionnaire' and (v_item->>'answer' is not null or cardinality(v_followups)>0)
     then raise exception 'invalid_request'; end if;
   insert into public.ip_interview_reports(id,student_id,question,followups,position,interview_type,interview_date)
   values(v_id,v_student,btrim(v_item->>'question'),v_followups,v_position,v_type,v_date)
   on conflict(id) do nothing returning * into v_report;
   if found then
    if v_text is not null then
     insert into public.ip_interview_report_answers(report_id,round,submitted_revision,submitted_body)
     values(v_id,1,1,v_text);
    end if;
   else
    select * into v_report from public.ip_interview_reports where id=v_id and student_id=v_student for update;
    if not found or v_report.question is distinct from btrim(v_item->>'question') or v_report.followups is distinct from v_followups
      or v_report.interview_type is distinct from v_type or v_report.interview_date is distinct from v_date
      then raise exception 'revision_conflict'; end if;
    -- A question-only submission can be given an answer later. Its original
    -- request always contains a null answer, including on a delayed retry.
    if v_text is distinct from (
      select submitted_body from public.ip_interview_report_answers where report_id=v_id and submitted_revision=1
    ) then raise exception 'revision_conflict'; end if;
   end if;
  end loop;
  if v_region is not null then
   insert into public.ip_interview_report_regions as r(student_id,region) values(v_student,v_region)
   on conflict(student_id) do update set region=excluded.region where r.region is distinct from excluded.region;
  end if;
  return jsonb_build_object('ok',true);
 end if;

 if p_action not in ('interview_report_answer','interview_report_history','admin_interview_report_detail',
   'admin_interview_report_history','admin_interview_report_feedback','admin_interview_report_delete') then
  raise exception 'unsupported_action';
 end if;
 v_id:=(p_body->>'itemId')::uuid;
 if p_action in ('interview_report_answer','admin_interview_report_feedback','admin_interview_report_delete') then
  select * into v_report from public.ip_interview_reports where id=v_id and student_id=v_student for update;
 else
  select * into v_report from public.ip_interview_reports where id=v_id and student_id=v_student;
 end if;
 if not found or (v_admin and v_report.hidden_at is not null) then raise exception 'not_found'; end if;
 if v_report.interview_type='pre_questionnaire' and p_action in ('interview_report_answer','admin_interview_report_feedback')
   then raise exception 'invalid_request'; end if;

 if p_action in ('interview_report_history','admin_interview_report_history') then
  return jsonb_build_object('ok',true,'pageSize',10,
   'total',(select count(*) from public.ip_interview_report_answers where report_id=v_id),
   'rounds',(select coalesce(jsonb_agg(to_jsonb(a) - 'feedback_by' order by round desc),'[]') from (
    select * from public.ip_interview_report_answers where report_id=v_id order by round desc limit 10 offset v_page*10
   ) a));
 end if;
 select * into v_answer from public.ip_interview_report_answers where report_id=v_id order by round desc limit 1;
 if p_action='admin_interview_report_detail' then
  return jsonb_build_object('ok',true,'writings',jsonb_build_array(public.ip_interview_report_writing(v_report,v_answer)));
 end if;

 v_revision:=(p_body->>'revision')::integer;
 if v_revision is distinct from v_report.revision then
  -- Retrying a committed answer submission must not create another round.
  if p_action='interview_report_answer' and exists(
   select 1 from public.ip_interview_report_answers
   where report_id=v_id and submitted_revision=v_revision+1 and submitted_body=btrim(p_body->>'text')
  ) then return jsonb_build_object('ok',true,'writing',public.ip_interview_report_writing(v_report,v_answer)); end if;
  raise exception 'revision_conflict';
 end if;
 if p_action='admin_interview_report_delete' then
  update public.ip_interview_reports set hidden_at=now(),revision=revision+1 where id=v_id;
  return jsonb_build_object('ok',true);
 elsif p_action='admin_interview_report_feedback' then
  if v_answer.round is null then raise exception 'not_submitted'; end if;
  if v_status is null or v_status not in ('needs_revision','approved') then raise exception 'invalid_request'; end if;
  update public.ip_interview_report_answers set status=v_status,feedback=p_body->>'feedback',
   annotation_marks=coalesce(p_body->'annotations','[]'),feedback_by=v_actor,feedback_at=now()
   where report_id=v_id and round=v_answer.round returning * into v_answer;
 else
  if v_answer.status='submitted' and v_report.hidden_at is null then raise exception 'feedback_pending'; end if;
  insert into public.ip_interview_report_answers(report_id,round,submitted_revision,submitted_body)
   values(v_id,coalesce(v_answer.round,0)+1,v_revision+1,btrim(p_body->>'text')) returning * into v_answer;
 end if;
 update public.ip_interview_reports set revision=revision+1,hidden_at=null where id=v_id returning * into v_report;
 return jsonb_build_object('ok',true,'writing',public.ip_interview_report_writing(v_report,v_answer));
end;
$$;

notify pgrst, 'reload schema';
commit;
