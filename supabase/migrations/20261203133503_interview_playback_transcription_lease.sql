begin;
set local lock_timeout='5s';
-- Playback checks run before any report exists. Only explicitly tagged checks
-- use the active interview lease. Ordinary report transcriptions retain their
-- running-report lease; the shared cap and all settlement checks stay intact.
do $$
declare
 d text:=pg_catalog.pg_get_functiondef('public.ip_interview_budget_service(text,jsonb,jsonb)'::regprocedure);
 old_condition text:=$old$if k like 'report:%' or (k like 'transcription:%' and s='live') then$old$;
 new_condition text:=$new$if k like 'report:%' or (k like 'transcription:%' and s='live' and coalesce(e->'usage'->>'purpose','')<>'playback_verification') then$new$;
begin
 if position(old_condition in d)=0 or position('elsif live.state not in (''starting'',''active'')' in d)=0 then
  raise exception 'unexpected_playback_budget_definition';
 end if;
 execute replace(d,old_condition,new_condition);
end $$;
commit;
