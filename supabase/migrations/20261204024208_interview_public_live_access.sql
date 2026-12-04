begin;
set local lock_timeout='5s';
-- Existing runs stay unchanged. Only an explicitly consenting public client
-- records this versioned permission when its authenticated run is reserved.
alter table public.ip_live_runs add column ai_data_consent_at timestamptz;
alter table public.ip_live_runs add column ai_data_consent_version text;
alter table public.ip_live_runs add constraint ip_live_ai_consent_pair check(
 (ai_data_consent_at is null and ai_data_consent_version is null) or
 (ai_data_consent_at is not null and ai_data_consent_version is not null and ai_data_consent_version='20261204-v1'));

alter function public.ip_mock_access_service(text,jsonb,jsonb) rename to ip_mock_access_service_before_public_live;
create function public.ip_mock_access_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 result:=public.ip_mock_access_service_before_public_live(p_action,p_actor,p_body);
 if p_action='mock_status' then
  result:=result||jsonb_build_object('productionLiveAllowed',coalesce(result->'betaAllowed'='true'::jsonb,false) and not exists(
   select 1 from public.ip_members where student_id=p_actor->>'id' and track='기타'));
 end if;
 return result;
end $$;
revoke all on function public.ip_mock_access_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_mock_access_service(text,jsonb,jsonb) to service_role;

alter function public.ip_live_service(text,jsonb,jsonb) rename to ip_live_service_before_public_live;
create function public.ip_live_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; access jsonb; r public.ip_live_runs;
begin
 if p_actor->'publicLive'='true'::jsonb and p_action in ('ready','reserve','get') then
  access:=public.ip_mock_access_service('beta_status',p_actor,'{}');
  if access->'allowed' is distinct from 'true'::jsonb then raise exception 'forbidden';end if;
  if p_actor ? 'fixedVoiceTest' then raise exception 'forbidden';end if;
  if p_action='reserve' and p_actor->'aiDataConsent' is distinct from 'true'::jsonb then raise exception 'ai_consent_required';end if;
 end if;
 -- Preserve named-track selection, the 기타 admission gate, quota, timing,
 -- ownership and all historical get/list/closing paths from the existing chain.
 result:=public.ip_live_service_before_public_live(p_action,p_actor,p_body);
 if p_actor->'publicLive'='true'::jsonb and p_action='reserve' then
  update public.ip_live_runs set ai_data_consent_at=now(),ai_data_consent_version='20261204-v1'
   where id=(result->'run'->>'id')::uuid returning * into r;
  result:=jsonb_set(result,'{run}',(result->'run')||jsonb_build_object('ai_data_consent_at',r.ai_data_consent_at,'ai_data_consent_version',r.ai_data_consent_version));
 end if;
 return result;
end $$;
revoke all on function public.ip_live_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_service(text,jsonb,jsonb) to service_role;
commit;
