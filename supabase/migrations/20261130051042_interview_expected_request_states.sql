begin;
set local lock_timeout='1s';
set local statement_timeout='15s';

-- Opt-in responses preserve older servers during a staged rollout. No grants,
-- admission locks, quotas, leases, evidence checks or login checks change.
do $patch$
declare definition text; change record;
begin
 for change in select * from (values
  ('public.ip_pa_diagnosis_service(text,jsonb,jsonb)',
   $old$then raise exception 'diagnosis_busy';end if;$old$,
   $new$then
     if p_body->>'statusResponse'='true' then
      return jsonb_build_object('ok',true,'claimed',false,'busy',true,'reason','diagnosis_busy','retryAfterSeconds',5,
       'activeDiagnosis',(select jsonb_build_object('id',id,'unitId',unit_id,'status',status,'queued',status='queued')
        from ip_pa_diagnoses where student_id=v_student and status in ('queued','running') order by created_at limit 1));
     end if;
     raise exception 'diagnosis_busy';end if;$new$),
  ('public.ip_pa_diagnosis_service(text,jsonb,jsonb)',
   $old$'diagnosis',v_public);$old$,
   $new$'diagnosis',v_public,'activeDiagnosis',(select jsonb_build_object('id',id,'unitId',unit_id,'status',status,'queued',status='queued')
    from ip_pa_diagnoses where student_id=v_student and status in ('queued','running') order by created_at limit 1));$new$),
  ('public.ip_pa_pc_service(text,jsonb,jsonb)',
   $old$v_ready boolean;$old$,$new$v_ready boolean; v_request_state jsonb;$new$),
  ('public.ip_pa_pc_service(text,jsonb,jsonb)',
   $old$perform ip_pa_diagnosis_service('claim',p_actor,p_body||jsonb_build_object('queueOnly',true));$old$,
   $new$v_request_state:=ip_pa_diagnosis_service('claim',p_actor,p_body||jsonb_build_object('queueOnly',true));
 if v_request_state->>'busy'='true' then return v_request_state;end if;$new$),
  ('public.ip_draft_question_service(text,jsonb,jsonb)',
   $old$then raise exception 'admission_busy';end if;$old$,
   $new$then
    if p_body->>'statusResponse'='true' then
     return jsonb_build_object('ok',true,'busy',true,'reason','admission_busy','activeJob',
      (select jsonb_build_object('id',id,'state',state) from ip_draft_question_jobs
       where student_id=sid and (state='queued' or (state='running' and expires_at>now())) order by created_at limit 1));
    end if;
    raise exception 'admission_busy';end if;$new$),
  ('public.ip_portal_service(text,jsonb,jsonb)',
   $old$if v_state.state_hash is null then raise exception 'oauth_state_invalid'; end if;$old$,
   $new$if v_state.state_hash is null then
   if p_body->>'statusResponse'='true' then return jsonb_build_object('ok',false,'error','oauth_state_invalid');end if;
   raise exception 'oauth_state_invalid'; end if;$new$)
 ) as patches(signature,old_text,new_text) loop
  definition:=pg_get_functiondef(change.signature::regprocedure);
  if (length(definition)-length(replace(definition,change.old_text,'')))/length(change.old_text)<>1 then
   raise exception 'expected request states contract changed: %',change.signature;
  end if;
  execute replace(definition,change.old_text,change.new_text);
 end loop;
end;
$patch$;
commit;
