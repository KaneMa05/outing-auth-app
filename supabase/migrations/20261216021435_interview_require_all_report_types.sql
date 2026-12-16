begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

create function public.ip_interview_report_complete_service(p_action text, p_actor jsonb, p_body jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 v_student text := p_actor->>'id';
 v_types constant text[] := array['pre_questionnaire','job','personality'];
 v_submitted_types text[];
 v_groups jsonb := p_body->'groups';
 v_group jsonb;
 v_result jsonb;
begin
 if p_actor->>'type' is distinct from 'student' or coalesce(v_student,'')='' then
  raise exception 'forbidden';
 end if;

 if p_action='interview_report_gift_defaults' then
  v_result:=public.ip_interview_report_gift_service(p_action,p_actor,'{}');
 elsif p_action in ('interview_report_submit_all','interview_report_submit','interview_report_submit_with_contact') then
  -- Serialize submissions for the same student, including older clients that send one group.
  perform pg_advisory_xact_lock(hashtextextended('ip_interview_report_complete:'||v_student,0));
  if p_action='interview_report_submit_all' then
   if jsonb_typeof(v_groups) is distinct from 'array' or p_body->>'interviewRegion' is null then
    raise exception 'invalid_request';
   end if;
   if jsonb_array_length(v_groups) not between 1 and 3 or exists(
    select 1 from jsonb_array_elements(v_groups) g
    where g->>'interviewType' is null or not (g->>'interviewType'=any(v_types))
   ) or (select count(distinct g->>'interviewType') from jsonb_array_elements(v_groups) g)<>jsonb_array_length(v_groups) then
    raise exception 'invalid_request';
   end if;
   for v_group in select g from jsonb_array_elements(v_groups) g order by array_position(v_types,g->>'interviewType') loop
    if jsonb_typeof(v_group->'items') is distinct from 'array' then
     raise exception 'invalid_request';
    end if;
    if v_group->>'interviewType'='pre_questionnaire' and jsonb_array_length(v_group->'items')>2 then
     raise exception 'invalid_request';
    end if;
    v_result:=public.ip_interview_report_gift_service('interview_report_submit_with_contact',p_actor,
     (p_body-'groups')||jsonb_build_object('interviewType',v_group->'interviewType','items',v_group->'items'));
   end loop;
  elsif p_action='interview_report_submit_with_contact' then
   v_result:=public.ip_interview_report_gift_service(p_action,p_actor,p_body);
  else
   v_result:=public.ip_interview_report_service(p_action,p_actor,p_body);
  end if;
 else
  raise exception 'unsupported_action';
 end if;

 select array(select t.type from unnest(v_types) as t(type) where exists(
  select 1 from public.ip_interview_reports r
  where r.student_id=v_student and r.interview_type=t.type and r.hidden_at is null
 )) into v_submitted_types;

 if p_action<>'interview_report_gift_defaults' and cardinality(v_submitted_types)<>cardinality(v_types) then
  raise exception 'report_types_required';
 end if;
 return v_result||jsonb_build_object('submittedTypes',v_submitted_types);
end;
$$;
revoke all on function public.ip_interview_report_complete_service(text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.ip_interview_report_complete_service(text,jsonb,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
