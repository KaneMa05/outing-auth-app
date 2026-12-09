-- 상담 기록에 상담 방식(전화/ZOOM/대면)과 상담 시각을 더한다. 추가 전용이며 기존 상담 기록은 그대로 둔다(새 열은 null).
-- 20261209140000_online_managed_consultations.sql 적용 후 실행한다. 표 권한(서비스 역할 SELECT·INSERT)은 새 열에도 그대로 적용된다.
begin;

alter table public.online_managed_consultations
  add column method text check (method in ('phone', 'zoom', 'in_person')),
  add column consulted_at timestamptz;

commit;
