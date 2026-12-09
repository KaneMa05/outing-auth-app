# 온관반 재검토 결함 수정 (Claude Code) · 2026-12-09

- 브랜치: `claude/online-managed-fixes-20261209` (worktree `.tmp/claude-online-managed-fixes`)
- 기준: Codex 3단계 `0cfb7678` (`codex/online-managed-stage3-20261209`). Codex 브랜치와 폴더는 바꾸지 않았다.
- 푸시·main 반영·배포·운영 SQL 실행·cron 등록·환경 변수 변경은 하지 않았다.
- 검토 보고서: `.tmp/claude-review-stage3/REVIEW-stage3-claude.md`

## 고친 것

1. **판정 조회를 끝까지 읽는다(잘못된 미제출 벌점 방지).** Supabase는 한 응답을 max_rows(기본 1000)로 자른다. 그런데 cron·현황판 판정은 `limit=10000` 한 번에 의존했다. 그래서 대상 학생과 제출이 많으면 제때 낸 학생에게 `missing` 벌점이 생길 수 있었다.
   - 새 `lib/online-managed-paging.cjs`: id 커서(`order=id.asc&id=gt.…`, 500행 단위)로 끝까지 읽고, `in.(…)` 목록은 100개씩 나눈다.
   - 적용 위치: 판정(벌점·주간/일일 제출), 학생 명단, 면제, 일일 과제, 일일 과제 생성용 주간 제출, 일일 제출, 주간평가 응시, 현황판 제출·벌점.
2. **판정 범위를 최근 42일로 제한한다(URL 길이·비용).** 매시 cron 기준으로 더 오래된 마감은 이전 실행에서 이미 판정됐다고 본다. cron의 일일 과제 조회도 42일로 제한했다.
3. **자동 벌점을 켠 시각 이후 마감분만 판정한다(소급 방지).** `config.autoPenaltyEnabledAt`은 서버가 저장하고, 클라이언트가 보낸 값은 무시한다.
   - 처음 켜면 저장 시각이 기록된다. 켠 상태로 다시 저장하면 처음 켠 시각을 유지한다. 끄면 지워진다.
   - 이 값이 생기기 전부터 켜져 있던 설정(값 없음)은 기존 동작을 그대로 유지한다. 운영 QA 설정은 바꾸지 않는다. 기준 시각을 새로 잡으려면 관리자가 한 번 끄고 다시 켠다.
   - 관리자 설정 화면에 켠 시각과 "켜기 전 마감분은 소급하지 않아요" 안내를 추가했다.
4. **상담 기록에 상담 방식(전화/ZOOM/대면)과 상담 시각을 추가했다.**
   - SQL: `supabase/migrations/20261209160000_online_managed_consultation_method.sql` (추가 전용, 기존 행은 null)
   - API: `method`(phone/zoom/in_person)와 `time`(HH:MM, 한국 시간)이 필수이고, 미래 일시는 거부한다.
   - 관리자 화면: 시각·방식 입력을 추가하고, 목록에 "일시 · 방식 · 작성자"를 표시한다.
5. **사소한 것들**
   - cron 실패 원인을 Vercel 로그에 남긴다(`online_managed_judge_failed`, 상태·메시지만).
   - 조교 현황판의 누적 벌점에 숨긴 일일 체력 벌점도 더한다(`hiddenPenaltyPoints`). 목록에는 계속 보이지 않는다.
   - 주간평가는 응시 기록이 하나라도 있으면 자동 벌점을 주지 않는다. 마감 뒤에 응시해도 지각 1점을 주지 않는다. 확정 규칙("응시 기록이 하나도 없을 때만")에 맞춘 것이며, 기존 테스트의 기대값도 바꿨다.
   - cron의 주간평가 석차 재계산: 마감 후 26시간 동안은 매시, 그 뒤 21일까지는 하루 한 번(한국 04시)만 한다. 현황판 조회 시 재계산은 그대로다.
6. 캐시: `online-managed-rules.js`와 `online-managed-admin.js`의 버전을 `20261209-online-managed-fixes`로, SW를 `v602-online-managed-fixes`로 올렸다.

## 손대지 않은 것(사용자 결정 필요)

병가 증빙, 월간 리포트(4주 단위·성장 그래프·코멘트 발행), 푸시 알림, 스터디카페 관리반 표시를 다른 학생에게도 보이게 하는 것, 늦게 낸 미달자를 일일 체력 대상에 넣을지.

## 검증

- `tests/online-managed.test.cjs`: 기존 44개(주간평가 기대값 1건 수정) + 새 7개 = 51개
  - 1000행 잘림 저장소에서 1,202명을 cron으로 판정: 잘못된 벌점 0건, 최대 URL 6,000자 미만
  - 켠 시각 이후만 판정, 재저장 시 시각 유지, 끄면 삭제, 클라이언트 값 무시
  - 42일보다 오래된 마감은 판정하지 않음
  - 일일 과제 300개에서도 URL 길이 제한 유지
  - 조교 합계에 숨긴 일일 벌점 포함
  - 석차 재계산 빈도
  - 상담 방식 마이그레이션(PGlite: 추가 전용, 기존 행 보존, 방식 제약, anon·authenticated 권한 없음)
- `node tests/online-managed-browser.cjs`: 상담 방식·시각 입력 흐름 포함 통과
- `npm test` 전체(pretest/test/posttest, PGlite 경로 지정): 종료 코드 0, 실패 0
- `npm run build`: 통과(로컬 빈 config.js 빌드, 운영 빌드 아님)

## 운영 반영 순서(사용자 확인 후)

1. SQL: `20261209130000` → 2단계 확인 쿼리 → `20261209140000` → `20261209150000` → `20261209160000`
2. `20261209160000` 확인 쿼리:
   ```sql
   select column_name, data_type from information_schema.columns
   where table_schema='public' and table_name='online_managed_consultations' and column_name in ('method','consulted_at');
   ```
3. Codex 3단계 브랜치와 이 브랜치를 합친 뒤 푸시 → Preview → 99001·admin QA → 승격. 단계마다 확인을 받는다.
4. cron `1 * * * *` 등록(별도 승인). 자동 벌점은 관리자 화면에서 한 번 끄고 켜서 기준 시각을 잡는 것을 권장한다.
