begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

create function public.ip_interview_question_collection(p_action text, p_actor jsonb, p_body jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
 v_page integer := coalesce((p_body->>'page')::integer,0);
 v_date_filter boolean := p_body ? 'interviewDate';
 v_date date;
 v_type text := p_body->>'interviewType';
 v_result jsonb;
begin
 if (p_actor->>'type') is distinct from 'admin' or coalesce(p_actor->>'id','')='' then
  raise exception 'forbidden';
 end if;
 if p_action is distinct from 'admin_interview_question_collection' or v_page not between 0 and 100000 or
    (v_type is not null and v_type not in ('pre_questionnaire','job','personality','unclassified')) then
  raise exception 'invalid_request';
 end if;
 if p_body->>'interviewDate' is not null then
  if (p_body->>'interviewDate') !~ '^2026-12-1[4-7]$' then raise exception 'invalid_request'; end if;
  v_date:=(p_body->>'interviewDate')::date;
 end if;

 with matched as (
  select r.id,r.interview_date,r.interview_type,r.question,r.followups,m.track,r.created_at,r.position,
    case r.interview_type when 'pre_questionnaire' then 1 when 'job' then 2 when 'personality' then 3 else 4 end as type_order
  from public.ip_interview_reports r
  join public.ip_members m on m.student_id=r.student_id
  where r.hidden_at is null and (not v_date_filter or r.interview_date is not distinct from v_date)
    and (v_type is null or r.interview_type=v_type)
 ), selected as (
  select * from matched
  order by interview_date asc nulls last,type_order,created_at desc,position,id desc
  limit 50 offset v_page*50
 )
 select jsonb_build_object('ok',true,'pageSize',50,'total',(select count(*) from matched),
  'questions',coalesce(jsonb_agg(to_jsonb(s)-'type_order'-'created_at'-'position'
    order by interview_date asc nulls last,type_order,created_at desc,position,id desc),'[]'::jsonb))
 into v_result from selected s;
 return v_result;
end;
$$;

revoke all on function public.ip_interview_question_collection(text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.ip_interview_question_collection(text,jsonb,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
