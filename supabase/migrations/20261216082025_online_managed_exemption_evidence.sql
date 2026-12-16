-- 추가 전용. 병가 신청에 첨부한 증빙 사진의 비공개 저장소 경로(online-managed-submissions/exemptions/학번/…).
-- 앱 배포보다 먼저 적용한다. 기존 신청은 빈 배열로 남는다.
alter table public.online_managed_exemptions
  add column evidence_photos text[] not null default '{}' check (cardinality(evidence_photos) <= 5);
