-- Bring practice-only filters in line with the existing enrollment track policy.
-- Preserve function signatures, grants, ownership checks and saved recordings.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $patch$
declare spec jsonb; definition text; before text; after text; matches integer;
begin
 for spec in select value from jsonb_array_elements($specs$[
  {"signature":"public.ip_practice_service(text,jsonb,jsonb)",
   "before":"('공채','항해','기관','방제','관제','기타')",
   "after":"('공채','항해','기관','방제','관제','구급(응급구조)','구조','항공','특공(전술)','전산','통신','특임','함정정비','간부','수사','홍보','정책','중국어','기타')"},
  {"signature":"public.ip_practice_cli_service(text,jsonb,jsonb)",
   "before":"(cardinality(tracks)=0 or m.track=any(tracks))",
   "after":"public.ip_track_matches(m.track,tracks)"},
  {"signature":"public.ip_practice_reference_answer(text,text,text,text)",
   "before":"(cardinality(tracks)=0 or p_track=any(tracks))",
   "after":"public.ip_track_matches(p_track,tracks)"}
 ]$specs$::jsonb) loop
  definition:=pg_get_functiondef((spec->>'signature')::regprocedure);
  before:=spec->>'before'; after:=spec->>'after';
  matches:=(length(definition)-length(replace(definition,before,'')))/length(before);
  if matches=1 then
   execute replace(definition,before,after);
  elsif matches<>0 or position(after in definition)=0 then
   raise exception 'unexpected_practice_track_definition: %',spec->>'signature';
  end if;
 end loop;
end $patch$;
commit;
