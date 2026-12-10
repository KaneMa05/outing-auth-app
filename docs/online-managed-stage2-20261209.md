# 온관반 과제 2단계 — 2026-12-09

## 작업 위치와 상태

- worktree: `.tmp/online-managed-stage2`
- 브랜치: `codex/online-managed-stage2-20261209`
- 기준: 최신 원격 main `e01f753e` (1단계 `dc65c041`과 이후 면접 진입/온관반 홈 공지 제거 포함).
- 푸시·main 반영·배포·승격·cron 활성화·운영 DB 적용은 하지 않았다.
- 메인 체크아웃의 미커밋 인터뷰 변경, 1단계 worktree의 미커밋 인계/QA 문서, 99001 운영 QA 설정·데이터는 변경하지 않았다.
- `ONLINE_MANAGED_TASKS_ENABLED` 및 `build-config.js`의 production 차단 조건은 그대로다.

## 사용자와 확정한 기준

1. 2-1 정시 자동 판정, 2-2 면제·예외 신청, 2-3 일일 체력을 모두 구현한다.
2. 누적 13점 최종 경고, 15점 강퇴 대상 표시. 실제 강퇴는 관리자가 수동 처리한다. 이번 구현의 경고는 앱/관리자 화면 표시다.
3. 면제 승인 시 해당 자동 벌점은 취소하고 이력을 보존한다. 수동/조교 벌점은 유지한다.
4. 전 주 주간 체력을 **제출했지만 목표 개수가 미달한 학생만** 이번 주 일일 체력 대상이다. 미제출자는 포함하지 않는다.
5. 전 주의 종목별 목표 개수를 그대로 월~일 매일 제출한다. 개수 입력 + 카페 영상 업로드 확인 방식이다.
6. 일일 과제는 한국 시간 당일 00:00에 열리고 다음 날 00:00 직전에 마감한다. 자정부터는 제출할 수 없고 미제출 자동 벌점은 1점이다. 자동 벌점 설정이 꺼져 있으면 기록하지 않는다.

## 구현

### 2-1 자동 판정

- `GET /api/online-managed-judge`: 32자 이상 `CRON_SECRET`을 Bearer 헤더로 받아 상수 시간 비교로 인증한다. 쿼리 문자열이나 학생/교사 인증으로 실행할 수 없다.
- `createService().judgeAll()`: 설정·활성 과제·해당 기수의 활성 온관반 학생 로드 → 일일 과제 준비 → 면제 반영 → 주간/일일 판정.
- 숨김 모드에서는 기존과 동일하게 99001만 대상이다. 일반 온관반·오프라인·인터넷(lecture)·비활성/교사 계정은 대상이 아니다.
- 학생 overview와 관리자 현황판의 기존 판정도 유지한다. 취소 이력 포함 동일 과제의 자동 벌점을 다시 만들지 않는다.
- DB 트리거가 판정 INSERT와 면제 승인 RPC에 같은 학생 행 잠금을 적용한다. 승인이 먼저/나중에 완료되는 경우 모두 승인된 과제의 활성 자동 벌점이 남지 않도록 한다.

### 2-2 면제·예외

- 학생: 과제 탭의 면제·예외 신청에서 과제, 병가/경조사/기타, 사유를 입력한다. 승인 대기/승인/반려와 관리자 사유를 확인한다.
- 관리자: 새 면제·예외 신청 탭에서 승인/반려한다. 반려 사유는 필수다.
- 신청 단위는 과제 하나(주간 과제 또는 일일 과제 하루)다. 여러 과제는 각각 신청한다. 이번 구현에는 기간 일괄 신청이나 종목별 부분 면제가 없다.
- 반려 후 다시 신청할 수 있으며 이전 반려 이력은 유지한다. 승인 대기 중에는 기존 마감·벌점 규칙이 적용된다.
- 주간 체력 면제는 그 과제로 파생된 일일 체력에도 적용하고, 기존 연결 자동 벌점도 함께 취소한다. 일일 과제 하루의 면제는 다른 날에 영향을 주지 않는다.
- 새 관리자 액션은 admin만 사용할 수 있다. 기존 검수/벌점/사진 조회도 숨김 대상 밖의 레코드를 직접 지정해 접근하지 못하게 보강했다.

### 2-3 일일 체력

- 새 표에 학생별·날짜별 일일 과제를 기록한다. 주간 표와 기존 주간 제출 기록은 그대로다.
- 목표는 생성 시 전 주 목표를 복사한다. 다음 주 목표로 바꾸거나 미달분만 부여하지 않는다. 중복 실행은 기존 일일 과제를 덮어쓰지 않는다.
- 주간 마감 이후 준비하며, 학생/관리자 조회 또는 cron에서 생성된다. 마지막 주간 과제도 그 다음 주 일일 과제로 이어진다.
- 늦은 주간 제출로 새로 대상이 된 경우, 그 제출일 이전의 일일 과제를 소급 생성하지 않는다.
- 일일 목표 미달 자체는 추가 자동 벌점이나 다음 주 재배정 사유로 삼지 않는다. 일일 과제 대상은 주간 체력 판정으로 정한다.
- 학생의 홈 오늘 마감·과제 목록·입력 화면, 관리자의 일일 체력 탭·제출 검수에 연결했다.
- 화면 캐시: `20261209-online-managed-stage2`, 서비스 워커 `outing-auth-app-v600-online-managed-stage2`.

## 변경 파일

- API/서비스: `api/online-managed-judge.js`, `api/online-managed.js`, `lib/online-managed-stage2.cjs`, `online-managed-rules.js`
- 학생/관리자 화면: `online-managed.js`, `online-managed-admin.js`, `online-managed.css`
- 버전/함수 설정: `index.html`, `teacher.html`, `sw.js`, `vercel.json` (함수 실행 시간만 추가, crons 등록 없음)
- DB: `supabase/migrations/20261209130000_online_managed_stage2.sql`
- 검증: `tests/online-managed.test.cjs`, `tests/online-managed-browser.cjs`, `tests/orphan-outing-recovery.test.js`
- 기존 main의 마이 화면 테스트 fixture에 빠져 있던 `openInterviewApp` 도우미만 `tests/study-cafe-managed-access.test.js`에 추가했다. 앱의 면접 기능은 수정하지 않았다.

## 검증

- `npm.cmd test`: pretest/test/posttest 전체 통과. Windows에서 `OX_PGLITE_MODULE`과 `PGLITE_MODULE`을 기존 로컬 PGlite 경로로 지정했다.
- `tests/online-managed.test.cjs`: 기존 18개 + 새 검증 16개, 총 34개.
- 새 API별 숨김 모드, cron 인증, 마감 전/후·자정 경계, 반복 실행, 취소 후 재생성 차단, 기수/학생 필터, 일일 대상·목표·기간, 면제 승인·반려·재신청을 검사한다.
- PGlite에 1단계 → 2단계 SQL을 순서대로 적용해 RLS/권한, 다른 학생의 일일 제출 FK 차단, 승인·벌점 처리 순서, 수동 벌점 보존을 검증한다. 운영 DB에 실행하지 않았다.
- `node tests/online-managed-browser.cjs`: 학생 일일 제출, 면제 신청·관리자 승인, 일일 현황, 일반 온관반·오프라인·lecture/조교의 기존 진입 보호 통과. 모바일 학생 화면과 데스크톱 관리자 화면 캡처도 확인했다. 실제 설치된 iOS/Android 기기 검증은 사용자 QA로 남는다.
- `npm.cmd run build`: 로컬 빌드 통과. 운영 환경값 없이 빈 로컬 config.js를 생성한 빌드이며 실제 Vercel 운영 빌드는 아직 하지 않았다.

## 사용자가 진행할 운영 반영

1. 새 SQL `supabase/migrations/20261209130000_online_managed_stage2.sql` 전체를 운영 Supabase SQL Editor에서 적용한다. 기존 `20261209120000` 파일은 수정하지 않았다. 새 SQL은 설정/테스트 데이터를 초기화하지 않는다.
2. `docs/online-managed-stage2-verification-20261209.sql`의 읽기 전용 확인 쿼리를 실행한다. 기대 결과는 각 쿼리 주석에 적었다. 현재 QA 기수·시작일·자동 벌점 설정도 그대로인지 확인한다.
3. 사용자 최종 확인 후 푸시, 다시 확인 후 운영 후보 배포, 후보 검증 후 다시 확인받아 승격한다. 그 사이 main이 변경되면 최신 main과 통합·재검증한다. 배포는 미커밋 변경이 없는 깨끗한 worktree에서만 한다.
4. 운영 99001과 admin으로 면제·일일 체력 QA를 한다. 테스트 중인 기존 설정·제출·벌점을 자동으로 지우지 않는다.
5. 실행 일정과 비용을 사용자에게 확인받은 후에만 cron을 등록하고, 별도 승인한 배포에 반영한다. 전역 공개 스위치는 켜지 않는다.

## cron 조사 결과와 활성화 후보 (아직 미등록)

- 2026-12-09 Vercel CLI 읽기 전용 조회: 프로젝트 `outing-auth-app`의 소속 팀 `RONPARK`는 **Pro**다. 프로젝트 cron definitions는 빈 배열이다.
- 운영 `CRON_SECRET`은 이미 설정되어 있고, 운영 `ONLINE_MANAGED_TASKS_ENABLED`는 설정되어 있지 않음을 값 노출 없이 확인했다. 값을 변경하지 않았다. 실제 secret 길이는 인증 성공 확인 시 점검한다.
- 저장소 `.github/workflows/google-play-release-notifications.yml`의 30분 간격 작업은 Google Play 릴리스 알림용이다. 온관반 판정과 관련 없는 기존 workflow를 변경하지 않았다.
- Vercel 공식 문서: Pro는 프로젝트당 100개, 최소 1분 간격, 분 단위 스케줄을 지원하며 실행한 Functions 사용량에 비용 규칙이 적용된다. https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing
- 등록 후보: `/api/online-managed-judge`에 `1 * * * *` (UTC, 한국 시간도 매시 1분). 하루 24회이며 기본 정각 마감 뒤 약 1분, QA에서 쓰는 23:59 마감 뒤 약 2분에 처리된다. 분 단위의 임의 마감 변경은 다음 실행까지 최대 약 1시간 걸릴 수 있다. 더 촘촘한 주기는 비용·필요성을 확인하고 정한다.
- 인증된 실행은 실제 판정/일일 과제 생성을 수행하므로 운영 QA 중에는 사용자와 실행 시점을 맞춘다. 이번 작업에서는 운영 판정 API를 호출하지 않았다.

## 새 API 액션

| 액션 | 인증 | 내용 |
| --- | --- | --- |
| `GET /api/online-managed-judge` | CRON_SECRET Bearer | 주간·일일 일괄 판정 |
| `exemption-request` | 학생 기기 인증 | taskId, daily 여부, kind, reason |
| `daily-submit` | 학생 기기 인증 | taskId, payload(counts/cafeUploaded) |
| `admin-exemption-decide` | admin 세션 | id, decision(approved/rejected), note |
| `admin-daily-review` | admin 세션 | submissionIds, decision(ok/returned/unchecked), note |

앱을 이전 배포로 되돌려도 새 표/열은 남겨 둔다. 기능을 중단하기 위해 기존 QA 데이터나 새 이력을 삭제하지 않는다.
