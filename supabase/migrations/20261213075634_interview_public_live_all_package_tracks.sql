begin;
set local lock_timeout = '5s';

-- The public app menu follows active package enrollment for every track.
create or replace function public.ip_mock_access_service(p_action text, p_actor jsonb, p_body jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare result jsonb;
begin
  result := public.ip_mock_access_service_before_public_live(p_action, p_actor, p_body);
  if p_action = 'mock_status' then
    result := result || jsonb_build_object('productionLiveAllowed', result->'betaAllowed' is not distinct from 'true'::jsonb);
  end if;
  return result;
end $$;

-- The outer public Live service still validates package enrollment, consent, and mode.
-- Keep the previous track rule for the separate QA and legacy entry points.
create or replace function public.ip_live_service_before_public_live(p_action text, p_actor jsonb, p_body jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare result jsonb;
begin
  if p_action in ('ready', 'reserve') and p_actor->>'type' = 'student'
     and p_actor->'publicLive' is distinct from 'true'::jsonb and exists (
       select 1 from public.ip_members where student_id = p_actor->>'id' and track = '기타'
     ) then
    result := public.ip_live_service_before_track_admission('ready', p_actor, '{}');
    if p_action = 'reserve' then raise exception 'track_not_supported'; end if;
    return result || jsonb_build_object('ready', false, 'reason', 'track_not_supported');
  end if;
  return public.ip_live_service_before_track_admission(p_action, p_actor, p_body);
end $$;

commit;
