-- 일반직 선박교통관제(VTS) 인터넷 수강생 커리큘럼.
-- 항해학·해사영어는 기존 과목에 직렬만 연결한다. 해상교통관리는 ronpark.com 일반직VTS 패키지(26하반기)의
-- 3강 해상교통안전법(1) ~ 31강 해양사고심판법(2)심화를 강의 번호 그대로 옮겼다. 다시 실행해도 결과가 같다.
begin;

update public.curriculum_subjects
set target_tracks = array_append(target_tracks, '일반직 - 선박교통관제(VTS)'), updated_at = now()
where id in ('navigation-technique', 'maritime-english')
  and not ('일반직 - 선박교통관제(VTS)' = any(target_tracks));

insert into public.curriculum_subjects
  (id, name, short_name, tone, target_tracks, sort_order, is_published, is_archived)
values
  ('vts-traffic-management', '해상교통관리', '교통', 'violet', array['일반직 - 선박교통관제(VTS)']::text[], 3, true, false)
on conflict (id) do nothing;

insert into public.curriculum_stages
  (id, subject_id, stage_number, title, sort_order, is_published, requires_wrap_up)
values
  ('vts-traffic-management-stage-1', 'vts-traffic-management', 1, '해상교통안전법(1-4)', 1, true, true),
  ('vts-traffic-management-stage-2', 'vts-traffic-management', 2, '해상교통안전법(5-9), 해사안전기본법', 2, true, true),
  ('vts-traffic-management-stage-3', 'vts-traffic-management', 3, '출제경향분석, 선박교통관제법(1-3), 선박교통관제 훈령 등', 3, true, true),
  ('vts-traffic-management-stage-4', 'vts-traffic-management', 4, '선박입출항법(1-3), VTS역대기출모음', 4, true, true),
  ('vts-traffic-management-stage-5', 'vts-traffic-management', 5, '유도선사업법(1-2), 선박안전법(1-3)', 5, true, true),
  ('vts-traffic-management-stage-6', 'vts-traffic-management', 6, '항만법, 도선법(1-2), 해양사고심판법(1-2)', 6, true, true)
on conflict (id) do nothing;

insert into public.curriculum_lectures
  (id, stage_id, lecture_number, title, sort_order)
values
  ('vts-traffic-management-lecture-3', 'vts-traffic-management-stage-1', '3강', '해상교통안전법(1)', 1),
  ('vts-traffic-management-lecture-4', 'vts-traffic-management-stage-1', '4강', '해상교통안전법(2)', 2),
  ('vts-traffic-management-lecture-5', 'vts-traffic-management-stage-1', '5강', '해상교통안전법(3)', 3),
  ('vts-traffic-management-lecture-6', 'vts-traffic-management-stage-1', '6강', '해상교통안전법(4)', 4),
  ('vts-traffic-management-lecture-7', 'vts-traffic-management-stage-2', '7강', '해상교통안전법(5)', 1),
  ('vts-traffic-management-lecture-8', 'vts-traffic-management-stage-2', '8강', '해상교통안전법(6)', 2),
  ('vts-traffic-management-lecture-9', 'vts-traffic-management-stage-2', '9강', '해상교통안전법(7)', 3),
  ('vts-traffic-management-lecture-10', 'vts-traffic-management-stage-2', '10강', '해상교통안전법(8)', 4),
  ('vts-traffic-management-lecture-11', 'vts-traffic-management-stage-2', '11강', '해상교통안전법(9)', 5),
  ('vts-traffic-management-lecture-12', 'vts-traffic-management-stage-2', '12강', '해사안전기본법', 6),
  ('vts-traffic-management-lecture-13', 'vts-traffic-management-stage-3', '13강', '출제경향분석', 1),
  ('vts-traffic-management-lecture-14', 'vts-traffic-management-stage-3', '14강', '선박교통관제법(1)', 2),
  ('vts-traffic-management-lecture-15', 'vts-traffic-management-stage-3', '15강', '선박교통관제법(2)', 3),
  ('vts-traffic-management-lecture-16', 'vts-traffic-management-stage-3', '16강', '선박교통관제법(3)심화', 4),
  ('vts-traffic-management-lecture-17', 'vts-traffic-management-stage-3', '17강', '선박교통관제 훈령 등', 5),
  ('vts-traffic-management-lecture-18', 'vts-traffic-management-stage-4', '18강', '선박입출항법(1)', 1),
  ('vts-traffic-management-lecture-19', 'vts-traffic-management-stage-4', '19강', '선박입출항법(2)', 2),
  ('vts-traffic-management-lecture-20', 'vts-traffic-management-stage-4', '20강', '선박입출항법(3)심화', 3),
  ('vts-traffic-management-lecture-21', 'vts-traffic-management-stage-4', '21강', 'VTS역대기출모음', 4),
  ('vts-traffic-management-lecture-22', 'vts-traffic-management-stage-5', '22강', '유도선사업법(1)', 1),
  ('vts-traffic-management-lecture-23', 'vts-traffic-management-stage-5', '23강', '유도선사업법(2)', 2),
  ('vts-traffic-management-lecture-24', 'vts-traffic-management-stage-5', '24강', '선박안전법(1)', 3),
  ('vts-traffic-management-lecture-25', 'vts-traffic-management-stage-5', '25강', '선박안전법(2)', 4),
  ('vts-traffic-management-lecture-26', 'vts-traffic-management-stage-5', '26강', '선박안전법(3)', 5),
  ('vts-traffic-management-lecture-27', 'vts-traffic-management-stage-6', '27강', '항만법', 1),
  ('vts-traffic-management-lecture-28', 'vts-traffic-management-stage-6', '28강', '도선법(1)', 2),
  ('vts-traffic-management-lecture-29', 'vts-traffic-management-stage-6', '29강', '도선법(2)심화', 3),
  ('vts-traffic-management-lecture-30', 'vts-traffic-management-stage-6', '30강', '해양사고심판법(1)', 4),
  ('vts-traffic-management-lecture-31', 'vts-traffic-management-stage-6', '31강', '해양사고심판법(2)심화', 5)
on conflict (id) do nothing;

commit;
