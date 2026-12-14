-- 해수산고 특채를 항해·기관으로 나눠 가입받는다. 과목은 ronpark.com 해수산고 패키지(전공, 해사영어, 해사법규)를 따른다.
-- 이미 가입한 학생의 직렬은 바꾸지 않는다. 다시 실행해도 결과가 같다.
begin;

insert into public.track_options (label, sort_order, is_active)
values ('해수산고 특채 항해', 16, true), ('해수산고 특채 기관', 17, true)
on conflict (label) do nothing;

update public.curriculum_subjects s
set target_tracks = s.target_tracks || array(select t from unnest(v.tracks) t where not t = any(s.target_tracks)), updated_at = now()
from (values
  ('navigation-technique', array['해수산고 특채 항해']),
  ('marine-engineering', array['해수산고 특채 기관']),
  ('maritime-english', array['해수산고 특채 항해', '해수산고 특채 기관']),
  ('maritime-law', array['해수산고 특채 항해', '해수산고 특채 기관'])
) v(id, tracks)
where s.id = v.id and not s.target_tracks @> v.tracks;

-- 플래너·타이머 과목. 설정이 없으면 공채 과목이 나온다.
insert into public.exam_subject_settings (track, subject, question_count, total_score, is_active, sort_order)
select v.track, s.subject, s.question_count, s.total_score, s.is_active and s.subject <> '해양경찰학개론', s.sort_order
from (values
  ('해수산고 특채 항해', '경찰직 - 함정요원 항해(순경)'),
  ('해수산고 특채 기관', '경찰직 - 함정요원 기관(순경)')
) v(track, source)
join public.exam_subject_settings s on s.track = v.source
on conflict (track, subject) do nothing;

commit;
