-- Account history is read-only and callable only by the authenticated server.
create function public.ip_practice_history(p_actor jsonb, p_body jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 v_actor text:=p_actor->>'id';
 v_page integer:=coalesce((p_body->>'page')::integer,0);
 v_mode text:=coalesce(p_body->>'mode','');
 v_rows jsonb;
begin
 if coalesce(v_actor,'')='' then raise exception 'unauthorized'; end if;
 if p_actor->>'type' is distinct from 'student' then raise exception 'forbidden'; end if;
 if v_page not between 0 and 10000 or v_mode not in ('','job','personality','ai') then raise exception 'invalid_request'; end if;
 if not exists(select 1 from public.ip_student_directory s join public.ip_members m on m.student_id=s.id
   where s.id=v_actor and s.is_active and coalesce(s.account_type,'student')='student' and m.enabled and m.access_product in ('interview_package','interview_only')
   and public.ip_termination_scope(m.student_id)='active' and exists(select 1 from public.ip_settings where id and enabled)
   and (m.expires_on is null or m.expires_on>=(now() at time zone 'Asia/Seoul')::date)) then raise exception 'not_enrolled'; end if;
 select coalesce(jsonb_agg(to_jsonb(r) order by r.recorded_at desc,r.id desc),'[]') into v_rows from (
  select r.id,r.mode,r.track,r.field_label,r.region,r.recorded_at,r.question_count,r.completed,r.finished
  from public.ip_practice_runs r
  where r.student_id=v_actor and (v_mode='' or r.mode=v_mode)
   and (r.mode in ('job','personality') or exists(select 1 from public.ip_members m where m.student_id=v_actor and m.mock_test_enabled))
  order by r.recorded_at desc,r.id desc limit 31 offset v_page*30
 ) r;
 return jsonb_build_object('ok',true,'hasMore',jsonb_array_length(v_rows)>30,'runs',
  coalesce((select jsonb_agg(value order by ordinality) from jsonb_array_elements(v_rows) with ordinality where ordinality<=30),'[]'));
end $$;
revoke all on function public.ip_practice_history(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_practice_history(jsonb,jsonb) to service_role;
