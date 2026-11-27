begin;
set local lock_timeout='1s';
set local statement_timeout='15s';

create table public.ip_pc_worker_control(id boolean primary key default true check(id),paused boolean not null default false,changed_at timestamptz not null default now());
insert into public.ip_pc_worker_control(id) values(true);
alter table public.ip_pc_worker_control enable row level security;
revoke all on public.ip_pc_worker_control from public,anon,authenticated;
grant select,update on public.ip_pc_worker_control to service_role;
-- Share locks let a pause wait for every in-flight claim transaction to finish.
create function public.ip_pc_workers_paused() returns boolean language sql security invoker set search_path=public,pg_temp as $$
 select paused from public.ip_pc_worker_control where id for share;
$$;
create function public.ip_pc_worker_control_service(p_action text) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 if p_action not in ('pause','resume','status') then raise exception 'invalid_request';end if;
 if p_action<>'status' then update ip_pc_worker_control set paused=(p_action='pause'),changed_at=now() where id;end if;
 return jsonb_build_object('ok',true,'paused',(select paused from ip_pc_worker_control where id),
  'active',jsonb_build_object('core25',(select count(*) from ip_pa_diagnoses where status='running' and worker_queued and worker_lease is not null),
   'questions',(select count(*) from ip_draft_question_jobs where state='running'),
   'answers',(select count(*) from ip_ai_jobs where status='PROCESSING')));
end;$$;

-- Queue time is separate from the bounded, single-dispatch execution lease.
alter table public.ip_pa_diagnoses drop constraint ip_pa_diagnoses_status_check;
alter table public.ip_pa_diagnoses add constraint ip_pa_diagnoses_status_check
 check(status in ('queued','running','completed','failed'));
create index ip_pa_pc_waiting on public.ip_pa_diagnoses(created_at)
 where status='queued' and worker_queued;

-- Preserve the existing evidence validation, permissions and daily limits.
-- Fail closed if the deployed function no longer matches the reviewed contract.
do $patch$
declare definition text:=pg_get_functiondef('public.ip_pa_diagnosis_service(text,jsonb,jsonb)'::regprocedure); change record;
begin
 for change in select * from (values
  ($old$v_seen integer[]:='{}';$old$,
   $new$v_seen integer[]:='{}'; v_queue boolean:=coalesce(p_body->>'queueOnly'='true',false);$new$),
  ($old$status in ('running','completed')$old$,$new$status in ('queued','running','completed')$new$),
  ($old$'status',v_run.status,'unitId'$old$,$new$'status',case when v_run.status='queued' then 'running' else v_run.status end,'queued',v_run.status='queued','unitId'$new$),
  ($old$if exists(select 1 from ip_pa_diagnoses where student_id=v_student and status='running') or (select count(*) from ip_pa_diagnoses where status='running')>=3 then raise exception 'diagnosis_busy';end if;$old$,
   $new$if exists(select 1 from ip_pa_diagnoses where student_id=v_student and status in ('queued','running'))
    or (v_queue and (select count(*) from ip_pa_diagnoses where status='queued')>=500)
    or (not v_queue and (select count(*) from ip_pa_diagnoses where status='running')>=3)
    then raise exception 'diagnosis_busy';end if;$new$),
  ($old$insert into ip_pa_diagnoses(student_id,unit_id,answer_revision,answer_hash,criteria_hash,engine_version,snapshot,status) values(v_student,v_id,v_draft.revision,v_answer_hash,v_hash,p_body->>'engineVersion',v_snapshot,'running') returning * into v_run;$old$,
   $new$insert into ip_pa_diagnoses(student_id,unit_id,answer_revision,answer_hash,criteria_hash,engine_version,snapshot,status,worker_queued,expires_at)
    values(v_student,v_id,v_draft.revision,v_answer_hash,v_hash,p_body->>'engineVersion',v_snapshot,
     case when v_queue then 'queued' else 'running' end,v_queue,
     case when v_queue then 'infinity'::timestamptz else now()+interval '4 minutes' end) returning * into v_run;$new$)
 ) as patches(old_text,new_text) loop
  if (length(definition)-length(replace(definition,change.old_text,'')))/length(change.old_text)<>1 then
   raise exception 'core25 queue contract changed; review durable queue migration';
  end if;
  definition:=replace(definition,change.old_text,change.new_text);
 end loop;
 execute definition;
end;
$patch$;

create or replace function public.ip_pa_pc_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_engine text:=p_body->>'engineVersion'; v_ready boolean;
begin
 if p_actor->>'type' is distinct from 'student' then raise exception 'forbidden';end if;
 perform ip_service('bootstrap',p_actor,'{}');
 if length(coalesce(v_engine,'')) not between 1 and 160 then raise exception 'invalid_request';end if;
 select exists(select 1 from ip_pa_worker_presence where engine_version=v_engine and seen_at>now()-interval '60 seconds') into v_ready;
 if p_action='status' then return jsonb_build_object('ok',true,'ready',true,'workerOnline',v_ready);end if;
 if p_action<>'enqueue' then raise exception 'unsupported_action';end if;
 perform ip_pa_diagnosis_service('claim',p_actor,p_body||jsonb_build_object('queueOnly',true));
 return ip_pa_diagnosis_service('get',p_actor,p_body);
end;$$;

create or replace function public.ip_pa_worker_service(p_action text,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_engine text:=p_body->>'engineVersion';v_run ip_pa_diagnoses;
 v_jobs jsonb:='[]';v_capacity integer;v_result jsonb;
begin
 if length(coalesce(v_engine,'')) not between 1 and 160 then raise exception 'invalid_request';end if;
 if p_action not in ('poll','inspect','finish') then raise exception 'unsupported_action';end if;
 perform pg_advisory_xact_lock(182734,1);
 update ip_pa_diagnoses set status='failed',error='diagnosis_timeout',finished_at=now() where status='running' and expires_at<=now();
 if p_action='poll' then
  v_capacity:=(p_body->>'capacity')::integer;
  if v_capacity is null or v_capacity not between 0 and 3 then raise exception 'invalid_request';end if;
  insert into ip_pa_worker_presence(engine_version,seen_at) values(v_engine,now()) on conflict(engine_version) do update set seen_at=excluded.seen_at;
  if public.ip_pc_workers_paused() then return jsonb_build_object('ok',true,'jobs',v_jobs);end if;
  if not exists(select 1 from ip_pa_settings where id and enabled) then return jsonb_build_object('ok',true,'jobs',v_jobs);end if;
  v_capacity:=least(v_capacity,greatest(0,3-(select count(*) from ip_pa_diagnoses where status='running'))::integer);
  for v_run in select * from ip_pa_diagnoses where status='queued' and worker_queued and worker_lease is null
   and engine_version=v_engine order by created_at,id limit v_capacity for update loop
   update ip_pa_diagnoses set status='running',worker_lease=gen_random_uuid(),expires_at=now()+interval '4 minutes'
    where id=v_run.id returning * into v_run;
   v_jobs:=v_jobs||jsonb_build_array(jsonb_build_object('id',v_run.id,'lease',v_run.worker_lease,
    'snapshot',v_run.snapshot,'expiresAt',v_run.expires_at,'engineVersion',v_run.engine_version));
  end loop;
  return jsonb_build_object('ok',true,'jobs',v_jobs);
 end if;
 select * into v_run from ip_pa_diagnoses where id=(p_body->>'id')::uuid and worker_queued
  and engine_version=v_engine and worker_lease=(p_body->>'lease')::uuid for update;
 if not found or v_run.status='failed' then raise exception 'lease_lost';end if;
 if p_action='inspect' then return jsonb_build_object('ok',true,'status',v_run.status,'snapshot',v_run.snapshot);end if;
 if v_run.status='completed' then return jsonb_build_object('ok',true,'status','completed');end if;
 v_result:=ip_pa_diagnosis_service('finish',jsonb_build_object('type','student','id',v_run.student_id),
  jsonb_build_object('unitId',v_run.unit_id,'diagnosisId',v_run.id)||case when p_body ? 'error'
   then jsonb_build_object('error','diagnosis_unavailable') else jsonb_build_object('report',p_body->'report') end);
 return jsonb_build_object('ok',true,'status',v_result->'diagnosis'->>'status');
end;$$;

-- Only never-dispatched requests may be converted. Never replay a started model call.
update public.ip_pa_diagnoses set status='queued',expires_at='infinity'::timestamptz
 where status='running' and worker_queued and worker_lease is null;

do $patch$
declare definition text:=pg_get_functiondef('public.ip_draft_question_service(text,jsonb,jsonb)'::regprocedure);change record;
begin
 for change in select * from (values
  ($old$-- Expired work is never automatically executed again.$old$,$new$if public.ip_pc_workers_paused() then return jsonb_build_object('ok',true,'jobs','[]'::jsonb);end if;
   -- Expired work is never automatically executed again.$new$),
  ($old$state in ('queued','running') and expires_at<now()$old$,$new$state='running' and expires_at<now()$new$),
  ($old$if not active then raise exception 'questions_unavailable';end if;$old$,$new$-- Offline workers do not prevent durable admission.$new$),
  ($old$state in ('queued','running') and expires_at>now()$old$,$new$(state='queued' or (state='running' and expires_at>now()))$new$),
  ($old$values(sid,h,e,now()+interval '3 minutes')$old$,$new$values(sid,h,e,null)$new$),
  ($old$if j.state in ('queued','running') and j.expires_at<now() then$old$,$new$if j.state='running' and j.expires_at<now() then$new$)
 ) as patches(old_text,new_text) loop
  if position(change.old_text in definition)=0 then raise exception 'experience queue contract changed; review durable queue migration';end if;
  definition:=replace(definition,change.old_text,change.new_text);
 end loop;
 execute definition;
end;
$patch$;
update public.ip_draft_question_jobs set expires_at=null where state='queued';

do $patch$
declare definition text:=pg_get_functiondef('public.ip_ai_worker_service(text,text,jsonb)'::regprocedure);
 marker text:=$old$if p_action='claim' then$old$;
begin
 if (length(definition)-length(replace(definition,marker,'')))/length(marker)<>1 then raise exception 'answer worker claim contract changed';end if;
 execute replace(definition,marker,$new$if p_action='claim' then
  if public.ip_pc_workers_paused() then return jsonb_build_object('ok',true,'job',null,'reason','worker_paused');end if;$new$);
end;
$patch$;

revoke all on function public.ip_pc_workers_paused(),public.ip_pc_worker_control_service(text) from public,anon,authenticated;
grant execute on function public.ip_pc_workers_paused(),public.ip_pc_worker_control_service(text) to service_role;

-- CREATE OR REPLACE preserves existing service-role-only ACLs and invoker security.
revoke all on function public.ip_pa_diagnosis_service(text,jsonb,jsonb),public.ip_pa_pc_service(text,jsonb,jsonb),public.ip_pa_worker_service(text,jsonb),public.ip_draft_question_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_pa_diagnosis_service(text,jsonb,jsonb),public.ip_pa_pc_service(text,jsonb,jsonb),public.ip_pa_worker_service(text,jsonb),public.ip_draft_question_service(text,jsonb,jsonb) to service_role;
commit;
