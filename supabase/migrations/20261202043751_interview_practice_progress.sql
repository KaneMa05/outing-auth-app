begin;
alter table public.ip_openai_practice_attempts add column progress jsonb;
-- Reuse the existing authenticated/owner-scoped read, including expiration handling.
create function public.ip_practice_progress_service(p_action text,p_actor jsonb,p_body jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.ip_openai_practice_attempts; result jsonb; v jsonb:=p_body->'progress'; stage text:=v->>'stage';
begin
 if p_action='get' then
  if p_actor->>'type' is distinct from 'student' or p_actor->'testApp' is distinct from 'true'::jsonb then raise exception 'forbidden';end if;
  result:=public.ip_openai_practice_service('get',p_actor,p_body);
  if result->'ok' is distinct from 'true'::jsonb then return result;end if;
  select * into r from public.ip_openai_practice_attempts where id=(p_body->>'id')::uuid and owner_id=p_actor->>'id' and retain_until>now();
  if not found then raise exception 'not_found';end if;
  return result||jsonb_build_object('progress',r.progress);
 end if;
 if p_action is distinct from 'update' then raise exception 'unsupported_action';end if;
 if p_actor->>'type' is distinct from 'server' or p_body->'testApp' is distinct from 'true'::jsonb then raise exception 'forbidden';end if;
 if jsonb_typeof(v) is distinct from 'object' or octet_length(v::text)>60000 or stage is null or stage not in ('transcribing','grading')
  or exists(select 1 from jsonb_object_keys(v) k where k not in ('stage','transcript','transcriptMatched')) then raise exception 'invalid_progress';end if;
 if stage='transcribing' and v<>jsonb_build_object('stage','transcribing') then raise exception 'invalid_progress';end if;
 if stage='grading' and (jsonb_typeof(v->'transcript') is distinct from 'string' or length(trim(v->>'transcript')) not between 1 and 12000
  or jsonb_typeof(v->'transcriptMatched') is distinct from 'boolean') then raise exception 'invalid_progress';end if;
 select * into r from public.ip_openai_practice_attempts where id=(p_body->>'id')::uuid for update;
 if not found or r.state<>'running' or r.mode not in ('job','personality') or r.execution_token is distinct from (p_body->>'token')::uuid or r.retain_until<=now() then raise exception 'lease_lost';end if;
 if r.progress->>'stage'='grading' and (r.progress-'updatedAt') is distinct from v then raise exception 'invalid_progress';end if;
 update public.ip_openai_practice_attempts set progress=v||jsonb_build_object('updatedAt',now()) where id=r.id;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.ip_practice_progress_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_practice_progress_service(text,jsonb,jsonb) to service_role;
commit;
