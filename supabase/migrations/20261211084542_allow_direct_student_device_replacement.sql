-- Student-initiated replacements keep the existing registration limit and account lock.

create or replace function public.revoke_student_device(p_student_id text,p_requester_token_hash text,p_target_device_id uuid,p_actor text,p_reason text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_result jsonb;
begin
  perform pg_advisory_xact_lock(hashtext(p_student_id)::bigint);
  v_result:=public.revoke_student_device_before_unification(p_student_id,p_requester_token_hash,p_target_device_id,p_actor,p_reason);
  if (v_result->>'revoked')::boolean then
    insert into public.student_device_changes(student_id,old_device_id,actor,reason) values(p_student_id,p_target_device_id,p_actor,coalesce(p_reason,'기기 해제'));
    update public.ox_device_sessions set expires_at=now() where student_id=p_student_id and device_id=p_target_device_id;
    update public.student_device_requests set status='cancelled',reviewed_at=now(),reviewed_by=p_actor where student_id=p_student_id and old_device_id=p_target_device_id and status='pending';
  end if;
  return v_result;
end; $$;

create or replace function public.student_device_manage(p_action text,p_actor jsonb,p_body jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_student text:=p_actor->>'id'; v_hash text:=p_actor->>'deviceHash';
  v_admin boolean:=coalesce(p_actor->>'type'='admin',false);
  v_password text; v_device public.student_devices; v_old public.student_devices;
  v_request public.student_device_requests; v_session public.ox_device_sessions;
  v_target text; v_result jsonb;
  v_page integer:=greatest(0,least(coalesce((p_body->>'page')::integer,0),10000));
begin
  if coalesce(v_student,'')='' then raise exception 'unauthorized'; end if;
  if p_action like 'admin_device_%' then
    if not v_admin then raise exception 'forbidden'; end if;
    if p_action='admin_device_requests' then
      return jsonb_build_object('ok',true,'total',(select count(*) from public.student_device_requests where status='pending'),
        'items',coalesce((select jsonb_agg(to_jsonb(t) order by t.requested_at,t.id) from (
          select r.id,r.student_id,s.name,s.cohort,s.student_category,r.reason,r.new_label,r.requested_at,d.device_label as old_label
          from public.student_device_requests r join public.students s on s.id=r.student_id join public.student_devices d on d.id=r.old_device_id
          where r.status='pending' order by r.requested_at,r.id limit 30 offset v_page*30)t),'[]'::jsonb));
    end if;
    if p_action='admin_device_decide' then
      if jsonb_typeof(p_body->'approve') is distinct from 'boolean' or length(trim(coalesce(p_body->>'reason',''))) not between 1 and 500 then raise exception 'invalid_request'; end if;
      select student_id into v_target from public.student_device_requests where id=(p_body->>'requestId')::uuid;
      if v_target is null then raise exception 'device_request_changed'; end if;
      perform pg_advisory_xact_lock(hashtext(v_target)::bigint);
      select * into v_request from public.student_device_requests where id=(p_body->>'requestId')::uuid for update;
      if v_request.status<>'pending' then raise exception 'device_request_changed'; end if;
      if (p_body->>'approve')::boolean then
        select password_hash into v_password from public.students where id=v_target and is_active;
        if v_password is null or encode(sha256(convert_to(v_password,'UTF8')),'hex')<>v_request.credential_fingerprint then raise exception 'device_unavailable'; end if;
        select * into v_old from public.student_devices where id=v_request.old_device_id and student_id=v_target and revoked_at is null;
        if v_old.id is null or exists(select 1 from public.student_devices where student_id=v_target and device_token_hash=v_request.new_device_hash and revoked_at is null) then raise exception 'device_request_changed'; end if;
        v_result:=public.revoke_student_device_before_unification(v_target,'',v_old.id,'teacher',trim(p_body->>'reason'));
        if v_result ? 'error' then raise exception 'device_unavailable'; end if;
        v_result:=public.register_student_device(v_target,v_password,v_request.new_device_hash,'',v_request.new_label);
        if v_result ? 'error' then raise exception 'device_unavailable'; end if;
        insert into public.student_device_changes(student_id,old_device_id,new_device_id,actor,reason) values(v_target,v_old.id,(v_result->>'device_id')::uuid,v_student,trim(p_body->>'reason'));
        update public.ox_device_sessions set expires_at=now() where student_id=v_target and device_id=v_old.id;
      end if;
      update public.student_device_requests set status=case when (p_body->>'approve')::boolean then 'approved' else 'rejected' end,
        reviewed_at=now(),reviewed_by=v_student,review_reason=trim(p_body->>'reason') where id=v_request.id;
      return jsonb_build_object('ok',true);
    end if;
    if p_action<>'admin_device_list' then raise exception 'unsupported_action'; end if;
    v_student:=p_body->>'memberId';
  elsif coalesce(p_actor->>'type','')<>'student' or coalesce(v_hash,'') !~ '^[a-f0-9]{64}$' then raise exception 'unauthorized';
  end if;
  if coalesce(v_student,'')='' then raise exception 'invalid_request'; end if;
  perform pg_advisory_xact_lock(hashtext(v_student)::bigint);
  select password_hash into v_password from public.students where id=v_student and (is_active or v_admin);
  if not found then raise exception 'unauthorized'; end if;
  select * into v_device from public.student_devices where student_id=v_student and device_token_hash=v_hash and revoked_at is null;
  -- A new device can ONLY inspect/replace after checking the existing password.
  if not v_admin and v_device.id is null and (v_password is null or v_password is distinct from p_actor->>'passwordHash') then raise exception 'unauthorized'; end if;
  -- A cached approval form must refresh before the student chooses immediate replacement.
  if p_action='device_request' then raise exception 'device_request_changed'; end if;
  if p_action='device_replace' then
    if v_device.id is not null then raise exception 'device_already_registered'; end if;
    select * into v_old from public.student_devices where id=(p_body->>'targetDeviceId')::uuid and student_id=v_student and revoked_at is null;
    if v_old.id is null or length(trim(coalesce(p_body->>'reason',''))) not between 1 and 500 then raise exception 'invalid_request'; end if;
    v_result:=public.revoke_student_device_before_unification(v_student,v_old.device_token_hash,v_old.id,'student',trim(p_body->>'reason'));
    if v_result ? 'error' then raise exception 'device_unavailable'; end if;
    v_result:=public.register_student_device(v_student,v_password,v_hash,'',left(coalesce(nullif(p_body->>'deviceLabel',''),'새 기기'),80));
    if v_result ? 'error' then raise exception 'device_unavailable'; end if;
    insert into public.student_device_changes(student_id,old_device_id,new_device_id,actor,reason) values(v_student,v_old.id,(v_result->>'device_id')::uuid,'student',trim(p_body->>'reason'));
    update public.ox_device_sessions set expires_at=now() where student_id=v_student and device_id=v_old.id;
    update public.student_device_requests set status='cancelled',reviewed_at=now(),reviewed_by='student' where student_id=v_student and status='pending';
    return jsonb_build_object('ok',true);
  end if;
  if p_action='device_request_cancel' then
    update public.student_device_requests set status='cancelled',reviewed_at=now(),reviewed_by='student' where student_id=v_student and status='pending' and (v_device.id is not null or new_device_hash=v_hash);
    return jsonb_build_object('ok',true);
  end if;
  if p_action='device_register' then
    -- Compatibility for pre-unification clients. Never creates a second registry.
    if v_device.id is null then raise exception 'device_not_registered'; end if;
    return jsonb_build_object('ok',true);
  end if;
  if p_action not in ('device_state','admin_device_list') then raise exception 'unsupported_action'; end if;
  select * into v_session from public.ox_device_sessions where student_id=v_student;
  return jsonb_build_object('ok',true,'registered',v_device.id is not null,'canRegister',false,
    'canReplace',true,'nextReplacementAt',null,
    'activeSessionId',case when v_session.expires_at>now() then v_session.session_id else null end,
    'activeHere',coalesce(v_session.expires_at>now() and v_session.device_id=v_device.id,false),
    'devices',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'label',d.device_label,'registeredAt',d.registered_at,
      'current',coalesce(d.device_token_hash=v_hash,false),'learning',coalesce(d.id=v_session.device_id and v_session.expires_at>now(),false),'appActive',true) order by d.registered_at,d.id)
      from public.student_devices d where d.student_id=v_student and d.revoked_at is null),'[]'::jsonb),
    'request',case when v_admin then (select jsonb_build_object('id',r.id,'status',r.status,'reason',r.reason,'reviewReason',r.review_reason,'requestedAt',r.requested_at)
      from public.student_device_requests r where r.student_id=v_student order by r.requested_at desc,r.id desc limit 1) else null end,
    'changes',case when v_admin then coalesce((select jsonb_agg(to_jsonb(t) order by t.changed_at desc,t.id desc) from
      (select c.id,c.changed_at,c.actor,c.reason,o.device_label as old_label,n.device_label as new_label from public.student_device_changes c
       left join public.student_devices o on o.id=c.old_device_id left join public.student_devices n on n.id=c.new_device_id
       where c.student_id=v_student order by c.changed_at desc,c.id desc limit 30)t),'[]'::jsonb) else '[]'::jsonb end);
end; $$;

revoke all on function public.revoke_student_device(text,text,uuid,text,text), public.student_device_manage(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.revoke_student_device(text,text,uuid,text,text), public.student_device_manage(text,jsonb,jsonb) to service_role;
