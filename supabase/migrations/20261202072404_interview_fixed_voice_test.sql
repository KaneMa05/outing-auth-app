begin;
set local lock_timeout='5s';
-- Opt-in test metadata; existing random runs retain NULL metadata and their format.
alter table public.ip_live_runs add column test_scenario_id text;
alter table public.ip_live_runs add column test_scenario_version text;
alter table public.ip_live_runs add constraint ip_live_test_scenario_pair check(
 (test_scenario_id is null and test_scenario_version is null) or
 (test_scenario_id is not null and test_scenario_version is not null and test_scenario_id='fixed-voice-v1' and test_scenario_version ~ '^[a-f0-9]{64}$'));
create function public.ip_live_fixed_voice_eligible(p_actor jsonb) returns boolean
language plpgsql stable security invoker set search_path='' as $$
begin
 if p_actor->>'type' is distinct from 'student' or p_actor->'testApp' is distinct from 'true'::jsonb
  or p_actor->>'fixedVoiceTest' is distinct from 'fixed-voice-v1' or p_actor->'mixed15' is distinct from 'true'::jsonb then return false;end if;
 if coalesce(pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('interview-preview-v1:'||(p_actor->>'id'),'UTF8')),'hex'),'') not in ('6633846fdda16c376bd6e082562a4f658d0366c2d8c04dd0d437fb559ec6e0ab','73c081539091b839c636abb76092aaeb4e3e6f1deb9f4da5288b3c0a596e4561') then return false;end if;
 return coalesce((public.ip_mock_access_service('mock_status',p_actor,'{}')->>'allowed')::boolean,false)
  and exists(select 1 from public.ip_members where student_id=p_actor->>'id' and track='공채');
end $$;
create function public.ip_live_fixed_voice_questions(p_actor jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare chosen jsonb;
begin
 if not public.ip_live_fixed_voice_eligible(p_actor) then return '[]';end if;
 with expected(pos,id,prompt,revision,category,test_key,spoken,answer_md5) as (values
(1,'q-1b0b4b1339e0cba9b893bc93','V-pass',2,'job','J1','브이패스의 기능과 활용 목적을 설명해 주시겠습니까?','b206e276fb9b3480c97744e59101bcb8'),
(2,'q-cfaa82f92c7ed052b0aed164','해양경찰법이 제정된 이유와 내용을 말해봐라',2,'job','J2','해양경찰법의 제정 목적과 주요 내용을 설명해 주시겠습니까?','dcdfb583c996478dcb95917c592f5505'),
(3,'q-a0e7a21f6fabc626c9a735ff','해양경찰 인명피해를 위해서 6대 안전사고를 이야기 해봐라',2,'job','J3','해양경찰이 분류하는 여섯 가지 해양사고를 말씀해 주시겠습니까?','e5dd024f36c12f261051e1c150cc2702'),
(4,'q-1a757da6894404dd4e00aaaa','학창시절 동아리 활동은?',2,'personality','P1','학창 시절 동아리에서 맡았던 활동과 역할을 말씀해 주시겠습니까?',null),
(5,'q-220afd909dd6efe1c389fae1','실패했던 경험이 있나요?  / 실패를 통해 무얼 배웠나요?',2,'personality','P2','실패했던 경험과 그 경험에서 배운 점을 말씀해 주시겠습니까?',null)
 ) select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'prompt',q.prompt,'revision',q.revision,
  'category',q.category,'fixedKey',e.test_key,'spokenPrompt',e.spoken) order by e.pos),'[]') into chosen
 from expected e join public.ip_questions q on q.id=e.id and q.prompt=e.prompt and q.revision=e.revision
  and q.category=e.category and q.status='published' and public.ip_track_matches('공채',q.tracks)
 where e.answer_md5 is null or pg_catalog.md5(public.ip_practice_reference_answer(q.id,q.prompt,'job','공채')->>'answer')=e.answer_md5;
 if jsonb_array_length(chosen)<>5 then return '[]';end if;return chosen;
end $$;
alter function public.ip_live_service(text,jsonb,jsonb) rename to ip_live_service_before_fixed_voice;
create function public.ip_live_service(p_action text,p_actor jsonb,p_body jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; chosen jsonb; r public.ip_live_runs; actor jsonb; valid boolean;
 metadata jsonb:='{"id":"fixed-voice-v1","version":"20261202.1","versionHash":"15f0af6cbe5c1a9c1f2b648f4a5613759318e70a152b01b2eb5fa1b4b5811702","label":"고정 질문 음성 테스트","minimumSeconds":900,"maximumSeconds":1200}'::jsonb;
begin
 if p_action='fixed_test_available' then
  chosen:=public.ip_live_fixed_voice_questions(p_actor);
  return jsonb_build_object('ok',true,'available',jsonb_array_length(chosen)=5,'testScenario',metadata);
 end if;
 if p_action='fixed_test_authorize' then
  if not public.ip_live_fixed_voice_eligible(p_actor) then raise exception 'forbidden';end if;
  select * into r from public.ip_live_runs where id=(p_body->>'runId')::uuid and student_id=p_actor->>'id';
  if r.id is null or r.state<>'active' or r.test_scenario_id is distinct from 'fixed-voice-v1'
   or r.test_scenario_version is distinct from '15f0af6cbe5c1a9c1f2b648f4a5613759318e70a152b01b2eb5fa1b4b5811702' then raise exception 'forbidden';end if;
  return jsonb_build_object('ok',true);
 end if;
 if p_action in ('ready','reserve') and p_actor ? 'fixedVoiceTest' then
  if not public.ip_live_fixed_voice_eligible(p_actor) then raise exception 'forbidden';end if;
  chosen:=public.ip_live_fixed_voice_questions(p_actor);valid:=jsonb_array_length(chosen)=5;
  if p_action='reserve' and not valid then raise exception 'fixed_test_source_changed';end if;
  actor:=(p_actor-'fixedVoiceTest'-'focused12')||jsonb_build_object('mixed15',true);
  result:=public.ip_live_service_before_fixed_voice(p_action,actor,p_body);
  if p_action='ready' then
   return result||jsonb_build_object('ready',coalesce((result->>'ready')::boolean,false) and valid,'testScenario',metadata,
    'reason',case when not valid then 'fixed_test_source_changed' else result->>'reason' end);
  end if;
  update public.ip_live_runs set questions=chosen,current_question=chosen->0->>'spokenPrompt',
   test_scenario_id='fixed-voice-v1',test_scenario_version='15f0af6cbe5c1a9c1f2b648f4a5613759318e70a152b01b2eb5fa1b4b5811702' where id=(result->'run'->>'id')::uuid returning * into r;
  if r.session_format<>'mixed15' then raise exception 'fixed_test_format_mismatch';end if;
  return result||jsonb_build_object('run',to_jsonb(r)||jsonb_build_object('quotaVersion',1),'testScenario',metadata);
 end if;
 result:=public.ip_live_service_before_fixed_voice(p_action,p_actor,p_body);
 if p_action in ('list','admin_list') and jsonb_typeof(result->'runs')='array' then
  select jsonb_set(result,'{runs}',coalesce(jsonb_agg(case when stored.test_scenario_id is null then item
   else item||jsonb_build_object('test_scenario_id',stored.test_scenario_id,'test_scenario_version',stored.test_scenario_version) end order by ord),'[]')) into result
  from jsonb_array_elements(result->'runs') with ordinality t(item,ord)
  left join public.ip_live_runs stored on stored.id=(item->>'id')::uuid;
 end if;
 return result;
end $$;
revoke all on function public.ip_live_fixed_voice_eligible(jsonb),public.ip_live_fixed_voice_questions(jsonb),public.ip_live_service(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ip_live_fixed_voice_eligible(jsonb),public.ip_live_fixed_voice_questions(jsonb),public.ip_live_service(text,jsonb,jsonb) to service_role;
comment on column public.ip_live_runs.test_scenario_id is 'Explicit fixed voice QA mode; NULL for real random interviews. Not evidence of adaptive follow-up quality.';
commit;
