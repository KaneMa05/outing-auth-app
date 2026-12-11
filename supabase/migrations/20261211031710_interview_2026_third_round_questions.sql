begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

create table public.ip_interview_reports (
 id uuid primary key,
 student_id text not null references public.ip_members(student_id) on delete cascade,
 interview_type text not null default 'unclassified' check (interview_type in ('job','personality','unclassified')),
 interview_date date check (interview_date between date '2026-12-14' and date '2026-12-17'),
 question text not null check (char_length(btrim(question)) between 1 and 1000),
 followups text[] not null default '{}' check (cardinality(followups)<=5),
 created_at timestamptz not null default now(),
 position smallint not null check (position between 1 and 10),
 revision integer not null default 1,
 hidden_at timestamptz
);
create index ip_interview_reports_student_idx on public.ip_interview_reports (student_id, created_at desc, position, id desc);

create table public.ip_interview_report_answers (
 report_id uuid not null references public.ip_interview_reports(id) on delete cascade,
 round integer not null,
 submitted_revision integer not null,
 submitted_body text not null check (char_length(btrim(submitted_body)) between 1 and 4000),
 submitted_at timestamptz not null default now(),
 status text not null default 'submitted' check (status in ('submitted','needs_revision','approved')),
 feedback text not null default '' check (char_length(feedback)<=8000),
 annotation_marks jsonb not null default '[]' check (jsonb_typeof(annotation_marks)='array'),
 feedback_by text,
 feedback_at timestamptz,
 primary key (report_id, round)
);

alter table public.ip_interview_reports enable row level security;
alter table public.ip_interview_report_answers enable row level security;
revoke all on public.ip_interview_reports, public.ip_interview_report_answers from public, anon, authenticated;
grant select, insert, update on public.ip_interview_reports, public.ip_interview_report_answers to service_role;

create function public.ip_interview_report_writing(p_report public.ip_interview_reports, p_answer public.ip_interview_report_answers)
returns jsonb language sql immutable security invoker set search_path = '' as $$
 select pg_catalog.jsonb_build_object(
  'kind','interview_2026_round3','item_id',p_report.id,'prompt_snapshot',p_report.question,'followups',p_report.followups,
  'interview_type',p_report.interview_type,'interview_date',p_report.interview_date,
  'student_id',p_report.student_id,'revision',p_report.revision,'created_at',p_report.created_at,
  'hidden',p_report.hidden_at is not null,'body',p_answer.submitted_body,'submitted_body',p_answer.submitted_body,
  'submitted_revision',p_answer.submitted_revision,'submitted_at',p_answer.submitted_at,'submission_round',p_answer.round,
  'status',coalesce(p_answer.status,'question_only'),'submission_status',coalesce(p_answer.status,'question_only'),
  'feedback',p_answer.feedback,'annotation_marks',p_answer.annotation_marks,'feedback_at',p_answer.feedback_at,
  'feedback_body',p_answer.submitted_body,
  'feedback_round',case when p_answer.feedback_at is not null then p_answer.round end,
  'feedback_revision',case when p_answer.feedback_at is not null then p_answer.submitted_revision end
 );
$$;
revoke all on function public.ip_interview_report_writing(public.ip_interview_reports,public.ip_interview_report_answers) from public, anon, authenticated;
grant execute on function public.ip_interview_report_writing(public.ip_interview_reports,public.ip_interview_report_answers) to service_role;

create function public.ip_interview_report_service(p_action text, p_actor jsonb, p_body jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 v_actor text := p_actor->>'id';
 v_admin boolean := left(p_action,6)='admin_';
 v_student text := case when v_admin then p_body->>'targetStudentId' else v_actor end;
 v_page integer := coalesce((p_body->>'page')::integer,0);
 v_status text := p_body->>'status';
 v_type text := nullif(p_body->>'interviewType','');
 v_date date;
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
 if v_type is not null and v_type not in ('job','personality','unclassified') then raise exception 'invalid_request'; end if;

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
  if p_body ? 'interviewType' and (v_type is null or v_type not in ('job','personality')) then raise exception 'invalid_request'; end if;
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
revoke all on function public.ip_interview_report_service(text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.ip_interview_report_service(text,jsonb,jsonb) to service_role;

commit;
