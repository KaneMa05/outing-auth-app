begin;
set local lock_timeout='5s';
-- Extend fixed voice QA only. Existing enrollment, preview and attempt limits stay in place.
create or replace function public.ip_live_fixed_voice_eligible(p_actor jsonb) returns boolean
language plpgsql stable security invoker set search_path='' as $$
begin
 if p_actor->>'type' is distinct from 'student' or p_actor->'testApp' is distinct from 'true'::jsonb
  or p_actor->>'fixedVoiceTest' is distinct from 'fixed-voice-v1' or p_actor->'mixed15' is distinct from 'true'::jsonb then return false;end if;
 if coalesce(pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('interview-preview-v1:'||(p_actor->>'id'),'UTF8')),'hex'),'') not in ('6633846fdda16c376bd6e082562a4f658d0366c2d8c04dd0d437fb559ec6e0ab','73c081539091b839c636abb76092aaeb4e3e6f1deb9f4da5288b3c0a596e4561','52e51670d41be40717666b3ddd936c54dc50630423e8e52817d731b509b709d5') then return false;end if;
 return coalesce((public.ip_mock_access_service('mock_status',p_actor,'{}')->>'allowed')::boolean,false)
  and exists(select 1 from public.ip_members where student_id=p_actor->>'id' and track='공채');
end $$;
revoke all on function public.ip_live_fixed_voice_eligible(jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_fixed_voice_eligible(jsonb) to service_role;
commit;
