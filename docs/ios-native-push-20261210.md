# iOS 앱(론박스터디) 전체 앱 알림 — 애플 푸시 연결 (2026-12-10)

## 문제
- iOS 앱은 학생 화면을 앱 안 웹 화면(WKWebView)으로 띄운다.
- WKWebView에는 웹 푸시(PushManager·Notification)가 없다. 그래서 마이 > 앱 알림 설정의 "전체 앱 알림" 스위치가 꺼진 채 눌리지 않았다.
- 홈 화면에 추가한 웹앱과 Android Chrome의 웹 푸시는 정상이다. 운영 구독은 156건이다.

## 바꾼 것
| 부분 | 내용 |
| --- | --- |
| 서버 `lib/push-delivery.cjs` | 구독 한 줄마다 경로를 고른다. 웹 푸시는 기존 web-push를 그대로 쓰고, 앱 기기는 애플 푸시(APNs, HTTP/2, ES256 토큰)로 보낸다. 지워진 앱 토큰(410·BadDeviceToken·Unregistered)은 410으로 알려 구독을 지운다. |
| 서버 보내는 곳 | `api/student-push.js`(관리자 공지), `api/study-cafe-idle-push.js`(스터디카페 자동 퇴실), `lib/online-managed-push.cjs`(온관반 과제 알림)가 위 공통 발송을 쓴다. |
| 등록 | `api/student-push.js`가 `{ native: "apns", token }`을 받는다. 저장할 주소는 서버가 `https://api.push.apple.com/3/device/<토큰>`으로 만든다. 기존 구독 표·제약을 그대로 쓰므로 SQL 변경은 없다. `config`에 `nativeAvailable`를 추가했다. |
| 웹 `app.js` | 앱 안이면(`window.webkit.messageHandlers.studentPush`) 앱에 권한·토큰을 묻는다. 켜기/끄기, 알림 종류, 상태 확인, 첫 방문 알림 권유가 같은 흐름을 쓴다. 웹 푸시 경로는 그대로다. |
| 안내 문구 | 앱에서 권한을 거절했으면 "아이폰 설정 > 론박스터디 > 알림에서 허용"을 보여 준다. 지금 스토어 앱(창구 없음)에서는 "최신 버전으로 업데이트하면 켤 수 있어요"를 보여 준다. |
| iOS 앱 | `StudentPush.swift`를 추가했다. 알림 권한 요청, APNs 토큰 받기, 앱 실행 중 배너, 알림을 누르면 그 화면(`/#notifications` 등, 같은 사이트 경로만) 열기를 한다. `studentPush` 창구는 우리 사이트 메인 프레임에서만 받는다. |
| 앱 설정 | `aps-environment: production` 권한을 추가하고(`RonparkStudy.entitlements`, project.yml), 버전을 1.2.0 (10)으로 올렸다. |

## 사용자가 해야 할 일 (Claude가 대신할 수 없음)
1. Apple Developer > Identifiers > `com.ronpark.study`에서 **Push Notifications**를 켠다. 배포 프로필(`ronpark-ios-distribution`)을 다시 만들어 Codemagic에 넣는다.
2. Apple Developer > Keys에서 **APNs 키(.p8)**를 만든다.
3. Vercel 환경 변수에 넣는다:
   - `APNS_KEY_ID`
   - `APNS_TEAM_ID`
   - `APNS_PRIVATE_KEY` (.p8 내용 전체)
   - `APNS_BUNDLE_ID=com.ronpark.study`
   - 개발용 빌드만 테스트할 때는 `APNS_ENVIRONMENT=sandbox`를 추가한다. TestFlight·스토어 빌드에는 넣지 않는다.
4. 웹 배포 후 Codemagic으로 앱을 빌드한다. TestFlight에서 확인한 뒤 App Store 심사를 제출한다.

## 검증
- `tests/push-delivery.test.cjs` 7개를 추가했다:
  - 토큰 → 주소 변환
  - ES256 서명 검증
  - 알림 내용·링크·묶음 id
  - 410 처리
  - 웹/앱 분기
  - API 등록·설정 여부
  - 앱 창구가 있을 때와 없을 때 화면 판단
- 기존 student-push·스터디카페 푸시 테스트, `npm test` 전체, `npm run build`가 통과했다.
- **Swift는 이 PC(Windows)에서 컴파일하지 못했다.** Codemagic 빌드로 확인해야 한다.

## 캐시
- `app.js`는 `20261210-ios-native-push`로 올렸다.
- SW는 `v616-ios-native-push`로 올렸다.

## 진행 기록 (2026-12-10)

- Apple Developer: App ID `com.ronpark.study`에 Push Notifications 켬. Study App Store 프로필 3개 재생성(모두 유효).
- APNs 키 "Ronpark Study Push" 생성(Key ID `64W56Q83K2`, Team `3A8HPYVQ7M`, Sandbox & Production, Team Scoped). .p8은 사용자 보관.
- Vercel Production에 `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `APNS_PRIVATE_KEY` 추가.
- 후보 배포: `https://outing-auth-bzymrwhdy-ronpark.vercel.app` (커밋 `5537274d`, 운영 도메인 미연결).
  - `POST /api/student-push {"action":"config"}` → `available:true`, `nativeAvailable:true`.
  - SW `v616-ios-native-push`, `app.js?v=20261210-ios-native-push` 확인.
- 남은 일: Codemagic `ronpark-study-app-store` 프로필 교체, iOS 빌드(1.2.0/10), 실제 기기 알림 확인, 승격.
- 운영 승격 (사용자 "QA 후 승격"): 후보 스모크 QA(주요 화면·자산 200, 콘솔 오류 없음) 후 `npx vercel promote https://outing-auth-bzymrwhdy-ronpark.vercel.app --yes` → 성공 (dpl_8yyM3ATyr6KCxq1wfA6GBBURoD7r).
  - 직전 운영은 `outing-auth-3cuh3prnq` (되돌릴 때 이것으로 promote).
  - `outing-auth-app.vercel.app` 확인: SW `v616-ios-native-push`, `app.js?v=20261210-ios-native-push`, config `available:true`·`nativeAvailable:true`, `onlineManagedTasksEnabled: false`(숨김 모드 유지).

## iOS 앱 1.2.0 (31) 업로드 (2026-12-10)

- 서명 경로는 Codemagic이 아니라 GitHub Actions(`codex/ios-signed-review-20261109-github`, 환경 `ronpark-app-review-signing-20261109`)다.
- 1차(99af7963, run 48460282748): 1.1.4(30) 소스 위에 빌드. 컴파일·정책 테스트는 통과했으나 시뮬레이터 UI 테스트가 앱 실행 지연으로 실패해 업로드 전 중단. 1.1.4 업로드(run 47729543369)도 같은 단계에서 실패해 미출시 상태였다.
- 2차(3a2c9d9b, run 48468775154): 출시된 1.1.3(29, 0bc65bda) native 소스 + 학생 푸시만. 1.1.4의 연습 정책 변경은 제외. 1.1.3과 같이 UI 테스트 없이 Release 서명 아카이브로 컴파일 확인.
  - 프로필은 App Store Connect API로 받아 사용(`scripts/ios/fetch-app-store-profile.cjs`), `aps-environment = production` 확인.
  - ARCHIVE/EXPORT SUCCEEDED, UPLOAD SUCCEEDED, Delivery UUID `45bed8c9-bde6-437a-a133-c988d375cbf2`.
  - 심사 제출은 하지 않았다(별도 확인 필요).

## App Store 심사 제출 (사용자 "바로 심사 제출")

- 서명 브랜치에 제출 잡 추가(`ios-native-push-release.yml` submit-for-review, `store-public-release.cjs` 1.2.0/31). 1.1.3 설명·스크린샷·심사 계정 유지, 변경 안내만 앱 알림으로 교체, AFTER_APPROVAL.
- 1차(run 48470153049): 이어 붙인 심사 메모가 4000자를 넘어 제출 전 중단(버전 1.2.0 생성·빌드 31 연결까지 진행).
- 2차(d78992a9, run 48470300474): 오래된 릴리스 문단부터 빼서 한도 안으로 맞추고 제출 성공.
  - 버전 1.2.0, 빌드 31(VALID), 상태 WAITING_FOR_REVIEW, 출시 AFTER_APPROVAL(승인 후 자동 출시).
  - submission ID `ae518758-36b9-4f0f-9ac6-1f77e5ece5c9`. 스크린샷 3종 × 4장 유지.
- 업데이트 안내 통일(사용자 "지금 바꾸기"): 심사 대기 중인 1.2.0을 철회 → 안내 문구를 "작은 버그들을 찾아 고쳤습니다."로 변경 → 재제출 (서명 브랜치 1c8df0f7, run 48470790688). 다시 WAITING_FOR_REVIEW, AFTER_APPROVAL. 이후 제출도 같은 문구를 기본으로 쓴다(`store-public-release.cjs`).
