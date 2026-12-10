# 인수인계: 12/3~12/8 운영 기능 복구 (2026-12-10)

## 1. 무슨 일이 있었나
- 12/8 운영 배포 `outing-auth-7ji5d00o8`(SW `v611-photo-performance`, 브랜치 `codex/student-photos-20261208` 끝 커밋 `4ebc5865`)까지는 정상이었다.
- 12/9 14:47 온관반 1단계 배포 `outing-auth-qski5858g`(`v597-online-managed-stage1`)가 12/3~12/8 작업이 없는 예전 main으로 빌드되어 운영을 덮어썼다. 이후 모든 운영 배포(온관반·월간 리포트·iOS 푸시, 현재 `outing-auth-g4vqi8q1p` `v616-ios-native-push`)가 같은 누락을 이어받았다.
- 운영에서 빠진 것(확인됨):
  - 실전 모의면접 공개: `interview-app-ui.js`가 `__ronparkLiveInterviewNative`를 모른다. iOS 앱 1.1.3과 1.2.0은 이 플래그를 보낸다.
  - 수강생 사진·관리자 앨범: `/api/student-identity-photo`가 404다.
  - 안드로이드 면접 연결·동의, 관리자 실전면접 화면(학생 이름 표시, 대화 재생), 직렬별 연습 분야 등(12/3~12/8 커밋 약 119개).
- DB 마이그레이션은 이미 운영에 적용돼 있다. 코드만 빠졌다.

## 2. 지금 상태
- 작업 폴더: `.tmp/restore-dec8-work`. 브랜치 `claude/restore-dec8-work-20261210`. 커밋 `212a5d8a` = `origin/main`(471810b9, 온관반 PR #1 병합 포함) + `origin/codex/student-photos-20261208` 병합. 아직 푸시하지 않았고 배포하지 않았다.
- 충돌 해결 내용:
  - 양쪽이 바꾼 파일(app.js, shared.js, student.js, styles.css)의 캐시 버전을 `20261210-restore-dec8`로 올렸다.
  - main이 건드리지 않은 면접 파일은 브랜치 버전을 그대로 쓴다(`interview-prep.js?v=20261205-practice-tracks`, `interview-app.css?v=20261202-home-practice-status`, teacher의 `interview-prep.js?v=20261207-conversation`). `tests/release-safety.test.js`가 이 버전들을 고정한다.
  - SW: `outing-auth-app-v617-restore-dec8`, 온관반과 사진 자산을 모두 포함.
  - `build-config.js`: `onlineManagedTasksEnabled`와 `studentIdentityPhotoRequired`를 둘 다 넣었다.
  - `vercel.json`: online-managed-judge, student-identity-photo, store-release-events 함수를 모두 넣었다(크론 포함).
  - `app.js` teacherRoutes: `online-managed-admin`과 `student-photos`를 모두 넣었다.
  - iOS `project.yml`: 1.2.0 (31).
  - `tests/orphan-outing-recovery.test.js`: student.js 버전 기대값을 갱신했다.
- 검증:
  - `npm test` 전체 통과(exit 0).
  - 브라우저 테스트 통과: interview-live-track-menu(실전 모의면접 메뉴 복구 확인), interview-live-admin, student-photo-album, online-managed, login-entry.
  - interview-practice-menu-browser는 실패하지만 원래 12/8 브랜치에서도 똑같이 실패한다(기존 문제).
  - student-identity-photo-browser는 병합본에서 한 번 실패했다. 실패한 단계는 "첫 등원 후 사진 등록 팝업"이다. 로컬 테스트 서버에서 클라이언트가 `/api/local-state`를 통째로 다시 저장하면서 테스트가 넣은 출석 기록을 덮어쓴 것으로 확인됐다. 진단 코드를 붙였을 때는 한 번 통과했지만, 그대로 반복 실행하면 2회 연속 실패했다. **배포 전에 원인을 확정하고 고쳐야 한다.** 12/8 브랜치에서는 통과한다. 운영은 Supabase를 쓰므로 이 경로(`scheduleLocalDevSave`)를 타지 않는다. 그래서 테스트 환경 문제일 가능성이 높지만, 병합본의 홈/마이 화면이 렌더 중에 `saveState`를 부르는지 확인해야 한다.
- 비교용 폴더 `.tmp/dec8-baseline`(detached, 12/8 브랜치)은 확인이 끝나면 `git worktree remove`로 지운다.

## 3. 남은 일 (사용자 확인 필요: 푸시·배포는 AGENTS.md에 따라 최종 확인 후)
1. student-identity-photo-browser 실패 원인을 찾는다. `NODE_PATH=C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules node tests/student-identity-photo-browser.cjs`로 실행한다. 12/8 브랜치(`.tmp/dec8-baseline`)와 비교해서, 병합본에서 `navigate('mypage')` 뒤 누가 `/api/local-state` POST(`scheduleLocalDevSave`)를 일으키는지 찾는다. 로컬 전용이면 테스트를 보강하고, 앱 코드 문제면 고친다.
2. 후보 배포: `npx vercel deploy --prod --skip-domain --yes` (`.tmp/restore-dec8-work`에서).
   - 확인: SW `v617-restore-dec8`, `interview-app-ui.js`에 `__ronparkLiveInterviewNative` 포함, `/api/student-identity-photo`가 404가 아님(POST 필요), `POST /api/student-push {"action":"config"}`에서 `nativeAvailable:true`, `config.js`의 `onlineManagedTasksEnabled:false`, `/api/online-managed-judge`가 비밀값 없이 401.
   - 보호된 후보 주소는 `npx vercel curl <url> --yes -- ...`로 확인한다.
3. 사용자 QA 후 승격: `npx vercel promote <후보 url> --yes`. 되돌릴 대상은 현재 운영 `outing-auth-g4vqi8q1p`.
4. 브랜치를 푸시하고 main으로 PR을 낸 뒤 병합한다(gh CLI가 없어 Chrome으로 PR을 만든다).
5. 재발 방지: 운영 배포 전에 후보와 현재 운영의 SW 버전·주요 API(사진, 실전면접 플래그)를 비교한다. main에 합쳐지지 않은 운영 브랜치가 있는지 확인한다(`git rev-list origin/main..<운영 브랜치>`).

## 4. 함께 진행 중인 다른 일
- iOS 1.2.0 (31) 학생 푸시: App Store 심사 대기 중이다(submission `47e8cf28-de9c-4e34-ba41-0dae6d97242e`, AFTER_APPROVAL, 업데이트 안내 "작은 버그들을 찾아 고쳤습니다."). 서명·제출은 GitHub Actions `codex/ios-signed-review-20261109-github`의 `.github/workflows/ios-native-push-release.yml`에서 한다. 출시 여부는 `https://itunes.apple.com/lookup?id=6827374000&country=kr`의 version이 1.2.0인지로 확인한다. (Claude 세션의 백그라운드 확인은 이 세션이 끝나면 멈춘다.)
- iOS 1.2.1 (32), 1.1.4 연습 분야 정책: `.tmp/ios-native-push-release`에 로컬 커밋 `afcf3347`이 있고 푸시하지 않았다. 1.2.0 출시 뒤에 업로드와 제출을 한다(각각 사용자 확인).
- 온관반: PR #1 병합 완료, 매시 크론 운영 중, 숨김 모드 유지(해제일 미정, 자동 벌점은 해제일에 함께 켬). 기록: `docs/online-managed-claude-fixes-20261209.md`, `docs/ios-native-push-20261210.md`.
- 실전 모의면접은 모든 수강생에게 보여야 한다(사용자 확인, 12/4에 공개 출시됨). 이번 복구로 다시 보이게 된다.

## 5. 주의
- 운영 DB: Supabase "RONPARK APP" `ehzrwkvuarertwvwoyus`.
- APNs 키 .p8은 사용자가 보관한다. Vercel에 APNS_* 4개가 설정돼 있다.
- 메인 체크아웃(`codex/cleanup-uncommitted-20261201`)에 다른 작업의 커밋되지 않은 면접 관련 변경이 있다. 건드리지 않는다.
- `.tmp/claude-online-managed-fixes/scripts/add-apns-private-key.ps1`은 커밋하지 않은 보조 스크립트다(키 내용 없음). 지워도 된다.
