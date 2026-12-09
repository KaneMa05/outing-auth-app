# 온관반 1단계 — Claude Code 이관 메모 (2026-12-09)

## 지금 상태
- 브랜치: `codex/online-managed-stage1-20261209` (origin/main `e6fcd2ac` 기준, 로컬 커밋 2개, **아직 푸시 안 함**)
  - `dfd387e6` 온관반 과제 기능(미리보기 전용 스위치)
  - `3d1d8f8f` 자동 벌점은 관리자가 켤 때만 + 기수 제한
- 작업 폴더: `.tmp/online-managed-stage1` (Cowork 리눅스 VM에서 만든 worktree라 Windows에서는 먼저 복구 필요)
  ```powershell
  cd C:\Users\W11\Desktop\Coding\Codex_Project\outing-auth-app
  git worktree repair .tmp\online-managed-stage1
  cd .tmp\online-managed-stage1; git status; git log --oneline -3
  ```
- 구현 내용·DB·검증 정리: `docs/online-managed-stage1-20261209.txt`
- 화면 시안: https://claude.ai/artifact/14MBXWkJ65KTbY13juV3YK / 구현 계획 문서: https://claude.ai/artifact/VpRcHFtjDVexAvSkZFMC6p
- 검사: 기존 `npm test` 전체 + `node --test tests/online-managed.test.cjs`(9개) 통과
  (Windows에서 data-analytics 테스트는 기존처럼 PGlite 경로 필요)

## 사용자 결정 (최신)
- 테스트 주소(Vercel 미리보기) 방식은 중단. 이유: 미리보기에 Supabase·교사 비밀값이 없음(운영 전용), 미리보기는 Vercel 로그인 보호, iOS·Android 앱이 호스트를 고정해 재빌드 필요.
- **운영에 숨겨서 배포, 테스트 계정만** 기능이 보이게 진행하기로 함. 기존 학생·조교 화면에는 전혀 보이지 않아야 함.
- 테스트 계정은 새로 등록(온관반, 기수 99 권장, 예: 학번 `99001`). 실제 학생과 벌점이 섞이지 않게.
- AGENTS.md: 푸시·배포는 사용자 최종 확인 후. 다른 수강생 유형·교사 화면 영향 없게.

## 남은 작업 (순서대로)
1. **숨김 모드 구현** (아직 안 함)
   - `online-managed-rules.js`에 `TEST_STUDENT_IDS`(예: `["99001"]`) 추가, 서버·화면이 같이 사용.
   - 학생: `isOnlineManagedTasksStudent(student)` = 온관반 && (전역 스위치 || TEST_STUDENT_IDS 포함).
     `app.js`의 `getAllowedStudentRoutes`(호출 2곳: normalizeRoute, updateStudentNavigationVisibility)와
     `updateStudentNavigationVisibility`의 `onlineManagedTasksMode`를 학생 기준으로 바꾸기
     (`isOnlineManagedTasksEnabled()`만 보던 곳 → `isOnlineManagedTasksStudent(getAuthedStudent())`).
   - 관리자: `syncOnlineManagedAdminNav`/`omAdminEnabled` → 전역 스위치 || (TEST_STUDENT_IDS 있고 role === "admin"). 조교에게 메뉴 숨김.
   - API(`api/online-managed.js`): 전역 스위치는 env `ONLINE_MANAGED_TASKS_ENABLED === "true"`.
     꺼져 있으면 학생 인증 시 TEST_STUDENT_IDS 밖은 403, `loadOnlineStudents`·`adminPenaltyAdd`도 테스트 학생만,
     관리자 액션은 role admin만. `createService`에 `access` 주입(테스트에서 전역 켬/끔 둘 다 검사).
   - 테스트 추가: 숨김 모드에서 일반 온관반 학생 403, 현황판·자동 벌점은 테스트 학생만, 조교 메뉴 숨김.
   - 확인: 오프라인·인터넷·일반 온관반 학생 화면 변화 없음(로컬 `index.html?onlineManagedTasks=1` 미리보기는 개발용).
2. **DB 마이그레이션 적용** (사용자 승인 받음): `supabase/migrations/20261209120000_online_managed_tasks.sql`
   — 추가 전용(새 표 5개, penalties 칸 7개, 비공개 버킷). Supabase 대시보드 SQL Editor 또는 기존 방식으로 적용.
3. **테스트 계정 등록**(교사 사이트 학생 등록): 온라인 관리반 / 기수 99 / 학번 = TEST_STUDENT_IDS.
4. **배포** (사용자 최종 확인 후): 브랜치 푸시 → main 반영 → 기존 방식대로 `vercel deploy --prod --skip-domain` 후보 확인 → 승격.
   `vercel.json`은 main 자동 배포가 꺼져 있음.
5. **운영 설정**(관리자 사이트 > 온관반 과제 관리 > 마감·과제 설정): 테스트용으로 기수 `99`, 1주차 시작일(예: 지난 월요일), 체력 목표 입력,
   자동 벌점 켜기 → 저장 → 과제 만들기·맞추기. 시험 연결은 테스트 학생이 응시할 주간평가로.
   **개강 전(12/28)에는 기수를 실제 값으로, 시작일 2026-12-28로 되돌리고 테스트 과제·벌점 정리.**
6. 사용자에게 테스트 방법 안내(설치된 앱에서 테스트 계정으로 로그인). TestFlight·APK는 이 방식에선 불필요.

## 이후(2단계~)
일일 체력, 면제·예외 신청, 상담 기록, 학생 상세, 시간표 화면, 알림, 스터디카페 관리반 표시(좌석 방패·랭킹 배지),
운영 cron(정시 자동 판정), 월간 리포트. 강퇴 기준 미확정(추천 15점/13점 경고).
