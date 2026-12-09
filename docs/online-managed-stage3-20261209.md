# 온관반 과제 3단계 · 2026-12-09

3단계 브랜치 `codex/online-managed-stage3-20261209`는 2단계 로컬 검증본 `bb9800e9`에서 시작한다.

- 학생 홈·과제 탭에서 주간 시간표와 공부 진도를 확인한다. 기존 커리큘럼의 직렬별 시청 강의와 날짜별 공부 체크를 사용한다.
- 월간 리포트는 한국 시간 기준 해당 월의 제출·미제출·면제 기록과 공부 체크, 유효 벌점을 집계한다. 저장된 주간평가 전체 석차를 선택 월까지 이어서 표시하며, 석차가 비어 있는 시험도 응시 기록으로 제출 여부를 확인한다.
- 과제 알림은 앱 안에서 생성한다. 24시간 이내 마감하는 미제출 과제, 검수 반려, 최근 30일 면제 결정, 상담 기준·최종 경고·강퇴 대상 상태를 보여 준다.
- 스터디카페에서는 기능 대상 학생 본인의 공용·개인 스터디룸 좌석에 방패와 랭킹 목록·시상대에 온관반 배지가 보인다. 숨김 모드에서 99001로만 확인할 수 있다.
- 관리자는 과제 현황에서 학생 이름을 눌러 월간 기록을 열고 상담 날짜, 내용, 후속 조치를 저장한다. 상담 기록에는 작성 관리자와 작성 시각이 남는다. 상담 내용은 학생 리포트에 포함되지 않는다.

학생 API는 `study-week`, `monthly-report`다. 관리자 API는 `admin-student-detail`, `admin-consultation-add`다. 각 요청은 기존 학생 기기 또는 관리자 세션으로 인증하고 활성 상태·등록 유형·기수·숨김 대상 범위를 검증한다.

운영 SQL Editor에서 미적용 파일을 순서대로 실행한다. [2단계 SQL](../supabase/migrations/20261209130000_online_managed_stage2.sql)과 [2단계 확인 쿼리](online-managed-stage2-verification-20261209.sql), [3단계 상담 기록 SQL](../supabase/migrations/20261209140000_online_managed_consultations.sql), [마감·자동 판정 보완 SQL](../supabase/migrations/20261209150000_online_managed_judgment_guards.sql) 순서다. 상담 기록 확인 결과에서 RLS와 서비스 역할 조회·추가만 `true`인지 확인한다.

```sql
select
  relrowsecurity as rls_enabled,
  has_table_privilege('service_role', oid, 'SELECT') as service_read,
  has_table_privilege('service_role', oid, 'INSERT') as service_insert,
  has_table_privilege('service_role', oid, 'UPDATE') as service_update,
  has_table_privilege('anon', oid, 'SELECT') as anon_read,
  has_table_privilege('authenticated', oid, 'SELECT') as student_read
from pg_class
where oid = to_regclass('public.online_managed_consultations');
```

마감·자동 판정 보완 SQL을 적용한 뒤 아래 조회에서 트리거 세 개의 `tgenabled`가 모두 `O`이고 마지막 확인 값이 `true`인지 확인한다.

```sql
select tgname, tgenabled from pg_trigger
where tgname in ('online_managed_daily_assignment_guard',
    'online_managed_daily_submission_guard', 'online_managed_auto_penalty_guard')
order by tgname;

select has_table_privilege('service_role', 'public.students', 'UPDATE') as student_row_lock_allowed;
```

재검토에서 숨김 모드는 학생 조회부터 99001로 한정했다. 일일 과제를 처음 준비할 때는 이미 지났거나 자정을 넘겨 도착한 날짜를 제외한다. 배정된 과제는 계속 판정하고, DB에서 마감 시각과 저장된 제출을 다시 확인한다. 월간 리포트는 가입 전 마감된 과제와 연결이 바뀐 시험의 옛 석차를 제외한다.

숨김 배포에서 99001로 홈의 시간표·리포트·과제 알림과 스터디카페의 본인 좌석·랭킹을 확인한다. 좌석을 사용하지 않거나 랭킹 기록이 없는 날에는 해당 표시가 없다. 관리자 사이트에서는 과제 현황의 학생 이름을 눌러 월을 전환하고 상담 기록을 확인한다. 실제 푸시나 예약 발송 대신 앱 안의 과제 알림을 적용했다. 직렬별 시간표는 1단계에 등록한 커리큘럼을 기준으로 한다.

자동 판정 API는 실행 시 최근 주간평가의 전체 석차도 저장한다. 예약은 별도 승인을 받은 뒤 등록하며, 푸시·후보 배포·운영 승격도 각각 최종 확인을 받는다.
