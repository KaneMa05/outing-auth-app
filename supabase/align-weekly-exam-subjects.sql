-- 구조·해양오염방제의 주간평가 과목을 직렬 커리큘럼에 맞춘다(기존 값은 공채 과목 그대로였다).
-- 잠수이론·방제과 물리·운용이론은 주간평가 문제가 없는 과목이라 켜지 않는다. 다시 실행해도 결과가 같다.
update public.exam_subject_settings e
set is_active = e.subject = any(v.subjects), updated_at = now()
from (values
  ('경찰직 - 구조(순경)', array['해양경찰학개론']),
  ('일반직 - 해양오염방제 항해', array['해사법규', '항해학', '기관학']),
  ('일반직 - 해양오염방제 기관', array['해사법규', '기관학'])
) v(track, subjects)
where e.track = v.track and e.is_active <> (e.subject = any(v.subjects));
