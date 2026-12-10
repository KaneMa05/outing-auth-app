begin;
set local lock_timeout='5s';

-- Keep enrollment, practice grants, named tracks and historical records intact.
-- This extension describes Live entry separately from the existing practice grant.
alter function public.ip_mock_access_service(text,jsonb,jsonb) rename to ip_mock_access_service_before_live_tracks;
create function public.ip_mock_access_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; other_track boolean;
begin
 result:=public.ip_mock_access_service_before_live_tracks(p_action,p_actor,p_body);
 if p_action='mock_status' then
  select exists(select 1 from public.ip_members where student_id=p_actor->>'id' and track='기타') into other_track;
  result:=result||jsonb_build_object('liveAllowed',coalesce(result->'allowed'='true'::jsonb,false) and not other_track,
   'liveUnavailableReason',case when other_track then 'track_not_supported' else null end);
 end if;
 return result;
end $$;
revoke all on function public.ip_mock_access_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_mock_access_service(text,jsonb,jsonb) to service_role;

-- Check before reserve, so old clients and already issued socket tickets cannot
-- create a new run, consume an attempt, or reach a paid provider for this track.
-- get/list/report/closing actions continue using the original owner checks.
alter function public.ip_live_service(text,jsonb,jsonb) rename to ip_live_service_before_track_admission;
create function public.ip_live_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 if p_action in ('ready','reserve') and p_actor->>'type'='student' and exists(
  select 1 from public.ip_members where student_id=p_actor->>'id' and track='기타') then
  -- Reuse the current read-only authentication/enrollment chain. Never call
  -- reserve before rejecting the track, and never change an existing run.
  result:=public.ip_live_service_before_track_admission('ready',p_actor,'{}');
  if p_action='reserve' then raise exception 'track_not_supported';end if;
  return result||jsonb_build_object('ready',false,'reason','track_not_supported');
 end if;
 return public.ip_live_service_before_track_admission(p_action,p_actor,p_body);
end $$;
revoke all on function public.ip_live_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_service(text,jsonb,jsonb) to service_role;
commit;
