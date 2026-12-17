const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
const indexSource = fs.readFileSync(path.join(root, "index.html"), "utf8");
const styleSource = fs.readFileSync(path.join(root, "styles.css"), "utf8");
const sharedSource = fs.readFileSync(path.join(root, "shared.js"), "utf8");

assert.match(appSource, /"study-todo": \(\) => requireStudentAuth\(renderStudentPlannerHub\)/);
assert.match(appSource, /function renderStudentPlannerHub\(\)/);
assert.match(appSource, /function renderStudentPlannerViewSwitch\(activeView, curriculumPending = false, finalScopeAvailable = false, curriculumVisible = true\)/);
assert.match(appSource, /function renderStudentPlannerSoloHeader\(\)/);
assert.match(appSource, /const curriculumAvailabilityPending = curriculumQuestReleaseVerified !== true;/);
assert.match(appSource, /const showCurriculumSwitch = curriculumAvailable \|\| curriculumAvailabilityPending;/);
assert.match(appSource, /const showPlannerSwitch = showCurriculumSwitch \|\| finalScopeAvailable;/);
assert.match(appSource, /showPlannerSwitch && activeView === "planner" \? renderStudentPlannerMonthAction\(\) : null/);
assert.match(appSource, /control\.disabled = option\.id === "curriculum" && curriculumPending;/);
assert.match(appSource, /function renderStudentPlannerMonthAction\(\)/);
assert.match(appSource, /el\("strong", \{\}, "등록된 D-day"\)/);
assert.doesNotMatch(appSource, /관리자 지정 D-day|관리자 지정 일정/);
assert.match(appSource, /className: "student-planner-solo-header"/);
assert.match(appSource, /el\("h2", \{ className: "student-planner-solo-title" \}, "오늘의 할 일"\)/);
assert.doesNotMatch(appSource, /className: "student-planner-solo-spacer"/);
assert.match(styleSource, /\.student-planner-solo-title\s*\{[^}]*min-height: 50px[^}]*border: 1px solid #dbe4ed/);
assert.match(styleSource, /\.student-planner-solo-title\s*\{[^}]*font-size: clamp\(1\.28rem, 5\.4vw, 1\.5rem\)/);
assert.match(
  styleSource,
  /body\.student-online-mode \.student-planner-solo-title\s*\{[^}]*background: rgba\(255, 255, 255, 0\.09\)[^}]*color: #f2f6f8/,
  "a planner-only heading should look like a static section label rather than an active tab"
);
assert.match(appSource, /className: "study-todo-calendar-button student-planner-month-button"/);
assert.match(appSource, /className: "student-planner-month-label" \}, "월간 플래너"/);
assert.match(appSource, /label: "오늘의 할 일"[\s\S]*?label: "커리큘럼"/);
assert.doesNotMatch(appSource, /className: "study-todo-page-head"/);
assert.doesNotMatch(styleSource, /\.study-todo-page-head\s*\{/);
assert.match(appSource, /className: "study-todo-calendar-button student-planner-month-button"/);
assert.match(appSource, /function renderStudyTodoMonthlyCalendar\(selectedDateKey\)/);
assert.match(appSource, /function ensureStudyTodoMonthSummary\(monthKey\)/);
assert.match(appSource, /requestStudyCafeAction\("todo_month_summary", \{ monthKey \}\)/);
assert.match(appSource, /const completionRate = hasPlan[\s\S]*?Number\(plan\.completed\) \/ Number\(plan\.total\)/);
assert.match(appSource, /completionRate === 0[\s\S]*?"plan-not-started"[\s\S]*?completionRate > 50/);
assert.match(appSource, /className: hasPlan \? "has-plan" : "no-plan"/);
assert.match(appSource, /"플랜 없음"/);
assert.match(appSource, /"플랜 있음"/);
assert.match(appSource, /"50% 이하"/);
assert.match(appSource, /"51~99%"/);
assert.match(appSource, /"100% 달성"/);
assert.match(appSource, /className: "student-study-todo-page calendar-page"/);
assert.match(appSource, /className: "study-todo-calendar-page-head"/);
assert.match(appSource, /el\("h2", \{\}, "월간 플래너"\)/);
assert.match(appSource, /studyTodoCalendarOpen = false;[\s\S]*?renderStudyCafeStateUpdate\(\)/);
assert.match(appSource, /onclick: \(\) => selectStudyTodoDate\(dateKey\)/);
assert.doesNotMatch(appSource, /className: "study-todo-date-picker"/);
assert.doesNotMatch(appSource, /el\("span", \{\}, relativeLabel\)/);
assert.match(styleSource, /\.study-todo-calendar-icon\s*\{/);
assert.match(styleSource, /\.study-todo-calendar-page-head\s*\{/);
assert.match(styleSource, /\.study-todo-month-days\s*\{[\s\S]*?grid-template-columns: repeat\(7, minmax\(0, 1fr\)\)/);
assert.match(styleSource, /\.study-todo-month-day i\s*\{[\s\S]*?width: min\(30px, calc\(100% - 4px\)\)[\s\S]*?border-radius: 8px/);
assert.match(styleSource, /\.study-todo-month-day\s*\{[^}]*aspect-ratio: 1 \/ 1\.05/);
assert.match(styleSource, /\.study-todo-month-day\.plan-not-started i,[\s\S]*?background: #78838e/);
assert.match(styleSource, /\.study-todo-month-day\.plan-progress-low i,[\s\S]*?background: #dff3e8/);
assert.match(styleSource, /\.study-todo-month-day\.plan-progress-mid i,[\s\S]*?background: #91d5ae/);
assert.match(styleSource, /\.study-todo-month-day\.plan-completed i,[\s\S]*?background: #27a269/);
assert.match(styleSource, /\.student-planner-view-switch\s*\{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
assert.match(styleSource, /\.student-planner-view-option:disabled\s*\{[^}]*cursor: wait[^}]*opacity: 0\.58/);
assert.match(
  styleSource,
  /\.student-planner-hub\.curriculum \.curriculum-page-head\s*\{[^}]*background: transparent/
);
assert.match(
  styleSource,
  /\.student-planner-hub\.curriculum \.curriculum-content-sheet\s*\{[^}]*background: transparent[^}]*box-shadow: none/
);
assert.match(appSource, /"study-cafe": \(\) => requireStudentAuth\(renderStudentStudyCafe\)/);
assert.match(styleSource, /body\.student-study-mode \.sidebar\s*\{[^}]*display: none/);
assert.match(styleSource, /body\.student-study-mode \.main-shell\s*\{[^}]*padding-top: 8px/);
assert.match(appSource, /"study-timer": \(\) => requireStudentAuth\(renderStudentStudyTimer\)/);
assert.match(appSource, /"study-ranking": \(\) => requireStudentAuth\(renderStudentStudyRanking\)/);
assert.match(appSource, /"study-character": \(\) => requireStudentAuth\(renderStudentStudyCharacter\)/);
assert.match(appSource, /fetch\("\/api\/study-cafe"/);
assert.match(appSource, /function ensureStudyCafeRemoteLoaded\(options = \{\}\)/);
assert.match(styleSource, /\.study-todo-goal-select\s*\{[^}]*min-height: 40px[^}]*font-size: 0\.8rem/);
assert.match(styleSource, /\.study-todo-add-button\s*\{[^}]*width: 42px[^}]*height: 42px/);
assert.match(appSource, /if \(studyCafeRemoteState\.loading\) \{\s*await waitForStudyCafeRemoteLoad\(\);/);
assert.match(appSource, /scope === "full" && studyCafeRemoteState\.loadedScope === "personal" && !studyCafeRemoteState\.error/);
assert.match(appSource, /function waitForStudyCafeRemoteLoad\(\)/);
assert.match(
  appSource,
  /await ensureStudyCafeRemoteLoaded\(\{\s*render: false,\s*force: studyCafeRemoteState\.available === false,\s*\}\)/
);
assert.match(appSource, /if \(isStudyCafeLocalPreview\(\)\) return \{ ok: true, localOnly: true \}/);
assert.match(appSource, /return \{ ok: false, error: studyCafeRemoteState\.error \|\| "study_cafe_unavailable" \}/);
assert.match(appSource, /function hydrateStudyCafeSnapshot\(snapshot, options = \{\}\)/);
assert.match(
  appSource,
  /sessionRevisionAtRequest !== studyCafeSessionRevision[\s\S]*?preserveLocalSession/
);
assert.match(
  appSource,
  /if \(!options\.preserveLocalSession\) \{[\s\S]*?studyCafePreviewState\.running = active\?\.status === "running"[\s\S]*?studyCafePreviewState\.paused = active\?\.status === "paused"/
);
assert.match(
  appSource,
  /if \(!options\.preserveLocalSession\) \{\s*studyCafePreviewState\.subjectElapsedMs = totals;\s*\}/
);
assert.match(
  appSource,
  /function claimStudyCafeSeat\(seatNumber, options = \{\}\)[\s\S]*?"claim_seat"[\s\S]*?\{ refresh: false \}/
);
assert.match(
  appSource,
  /preserveLocalSession:\s*studyCafeTimerActionPending \|\|\s*Boolean\(studyCafeCountdownInterval\)/
);
assert.match(
  appSource,
  /function applyStudyCafeSubjectSelection\(seatId, subject, options = \{\}\) \{\s*beginStudyCafeLocalSessionMutation\(\);[\s\S]*?startStudyCafeCountdown\(seatId, subject\);[\s\S]*?finishStudyCafeLocalSessionMutation\(\)/
);
assert.match(
  sharedSource,
  /function closeInfoModal\(\) \{[\s\S]*?document\.querySelectorAll\("\.info-modal"\)\.forEach[\s\S]*?document\.activeElement\.blur\(\)[\s\S]*?modal\.remove\(\)/
);
assert.match(
  appSource,
  /if \(studyCafePreviewState\.selectedSeatId\) \{[\s\S]*?openStudyCafeSeatMoveModal\(seat\.id, seatNumber, \{[\s\S]*?preserveStudy: Boolean\(studyCafePreviewState\.subject\)/
);
assert.match(appSource, /"좌석을 변경하시겠어요\?"/);
assert.match(appSource, /function openStudyCafeSeatMoveModal\(seatId, seatNumber, options = \{\}\)/);
assert.match(appSource, /const preserveStudy = options\.preserveStudy === true/);
assert.match(appSource, /claimStudyCafeSeat\(seatNumber, \{ preserveStudy \}\)/);
assert.match(
  appSource,
  /studyCafePreviewState\.selectedSeatId = seatId;\s*closeInfoModal\(\);\s*renderStudyCafeStateUpdate\(\);\s*notify\(/
);
assert.match(styleSource, /\.study-cafe-seat-move-actions/);
assert.match(styleSource, /html\s*\{[^}]*background: #f4f6f8/);
assert.match(indexSource, /apple-mobile-web-app-status-bar-style" content="default"/);
assert.match(
  appSource,
  /openStudyCafeSubjectModal\(seat\.id, student, \{[\s\S]*?beforeSelect: async \(\) => \{[\s\S]*?claimStudyCafeSeat\(seatNumber\)/
);
assert.match(
  appSource,
  /selectedSubject = subject;[\s\S]*?node\.classList\.toggle\("selected", selected\)[\s\S]*?confirmButton\.disabled = false/
);
assert.match(
  appSource,
  /const confirmSelection = async \(\) => \{[\s\S]*?await beforeSelect\(selectedSubject\)[\s\S]*?applyStudyCafeSubjectSelection\(seatId, selectedSubject/
);
assert.match(
  appSource,
  /openInfoModal\(\{[\s\S]*?className: "study-cafe-subject-modal",[\s\S]*?confirmDisabled: true,[\s\S]*?onConfirm: confirmSelection/
);
assert.match(styleSource, /\.study-cafe-subject-option\.selected/);
assert.match(appSource, /function ensureStudyCafeTodosReady\(\)/);
assert.match(appSource, /function getStudyCafeTodayTodos\(student\)/);
assert.match(
  appSource,
  /if \(todoRequired && todosReady && getStudyCafeTodayTodos\(student\)\.length === 0\) \{\s*openStudyCafeTodoRedirectModal\(seat\.id, seatNumber\)/
);
assert.match(
  appSource,
  /function openStudyCafeTodoRedirectModal\(seatId, seatNumber, subject = "", options = \{\}\)/
);
assert.match(appSource, /function hasStudyCafeTodoForSubject\(student, subject\)/);
assert.match(
  appSource,
  /function requiresStudyCafeTodo\(student\) \{\s*return !\["online_managed", "lecture"\]\.includes\(getStudentCategory\(student\)\) && !isStudyCafeLocalPreview\(\);\s*\}/,
  "internet and online managed students should be able to select a study-cafe seat without creating a todo"
);
assert.match(
  appSource,
  /studyCafePlannerEntryState\.subject = subject;[\s\S]*?studyTodoEditorState\.subject = subject;[\s\S]*?navigate\("study-todo"\)/
);
assert.match(
  appSource,
  /function openStudyCafeTodoRedirectModal[\s\S]*?studyPlannerHubView = "planner";\s*studyTodoCalendarOpen = false;\s*closeInfoModal\(\);\s*navigate\("study-todo"\)/,
  "the study cafe todo redirect should always open today's planner instead of the previously selected curriculum view"
);
assert.match(
  appSource,
  /if \(todoRequired && todosReady && !hasStudyCafeTodoForSubject\(student, subject\)\)[\s\S]*?openStudyCafeTodoRedirectModal\(seat\.id, seatNumber, subject\)/
);
assert.match(
  appSource,
  /requiresStudyCafeTodo\(student\) &&[\s\S]*?!preserveTimer &&[\s\S]*?!hasStudyCafeTodoForSubject\(student, selectedSubject\)[\s\S]*?seatAlreadyClaimed: studyCafePreviewState\.selectedSeatId === seatId/
);
assert.match(appSource, /function renderStudyCafePlannerEntryGuide\(todos, selectedDateKey\)/);
assert.match(
  appSource,
  /function renderStudyCafePlannerEntryGuide\(todos, selectedDateKey\)[\s\S]*?studyCafeRemoteState\.loading && !studyCafeRemoteState\.loaded[\s\S]*?const continuingClaimedSeat = Boolean/
);
assert.match(
  appSource,
  /if \(selectedSeatId && !continuingClaimedSeat\) \{\s*clearStudyCafePlannerEntryState\(\);\s*return null;/,
  "a stale seat-selection guide should be removed after a seat is already selected"
);
assert.match(
  appSource,
  /requiredSubject[\s\S]*?continuingClaimedSeat\s*\? "공부할 과목 선택하기"\s*:\s*"좌석 선택 계속하기"/,
  "an already selected seat should offer subject selection instead of seat selection"
);
assert.match(appSource, /const requiredSubject = studyCafePlannerEntryState\.subject/);
assert.match(appSource, /function resumeStudyCafeSeatSelection\(\)/);
assert.match(appSource, /seatButton\.click\(\)/);
assert.match(styleSource, /\.study-cafe-planner-entry-guide\.ready/);
assert.match(styleSource, /\.study-cafe-todo-redirect-seat/);
assert.match(
  styleSource,
  /body\.student-online-mode \.study-cafe-planner-entry-actions \.btn\s*\{[^}]*background: #477f8c[^}]*color: #fff/
);
assert.match(
  styleSource,
  /body\.student-online-mode \.study-cafe-planner-entry-actions \.btn\.secondary\s*\{[^}]*background: #e8f1f3[^}]*color: #365f6a/
);
assert.match(
  sharedSource,
  /function openInfoModal\(\{[\s\S]*?confirmDisabled = false[\s\S]*?return \{ modal, confirmButton \}/
);
assert.match(styleSource, /\.study-cafe-seat\.empty\.loading/);
assert.match(appSource, /mutateStudyCafeRemote\("timer_pause", \{\}, \{[\s\S]*?refresh: false,[\s\S]*?keepalive: automatic/);
assert.match(appSource, /"timer_stop",\s*\{ subjectCompleted: options\.subjectCompleted === true \}/);
assert.match(appSource, /className: "study-todo-goal-select"/);
assert.doesNotMatch(appSource, /○ 목표시간 내 완료 · △ 목표시간 초과 완료/);
assert.match(appSource, /function openStudySubjectCompletionModal\(subject, studyDate, goal, options = \{\}\)/);
assert.match(appSource, /"중지만 하기"/);
assert.match(appSource, /"완료하고 종료"/);
assert.doesNotMatch(appSource, /predictedStatus/);
assert.match(appSource, /const shortLabel = onTime \? "목표 내" : "시간 초과"/);
assert.match(styleSource, /\.study-todo-goal-result\.on-time/);
assert.match(styleSource, /\.study-todo-goal-result\.overtime/);
assert.doesNotMatch(styleSource, /\.study-todo-goal-legend/);
assert.match(appSource, /function renderStudyCafeFloatingActions\(student\)/);
assert.match(appSource, /className: "study-cafe-floating-menu-button"/);
assert.match(appSource, /className: "study-cafe-floating-action-menu"/);
assert.match(appSource, /ariaLabel: "공부 메뉴 열기"/);
assert.match(styleSource, /\.study-cafe-floating-controls/);
assert.match(styleSource, /\.study-cafe-floating-menu-button/);
assert.match(styleSource, /\.study-cafe-floating-action-menu/);
assert.doesNotMatch(
  styleSource,
  /\.study-cafe-floating-controls\.open \.study-cafe-floating-menu-button\s*\{[^}]*rotate\(90deg\)/
);
assert.match(
  styleSource,
  /@media \(min-width: 768px\)[\s\S]*?\.study-cafe-my-seat-subject-button\s*\{[^}]*width: auto[^}]*min-width: 136px/
);
assert.match(
  styleSource,
  /@media \(min-width: 768px\)[\s\S]*?\.study-cafe-floating-menu-button\s*\{[^}]*min-width: 112px[^}]*display: inline-flex/
);
assert.match(
  styleSource,
  /@media \(min-width: 1200px\)[\s\S]*?\.study-cafe-floating-menu-button\s*\{[^}]*bottom: calc\(var\(--student-footer-bottom\) \+ 15px\)/
);
assert.match(appSource, /mutateStudyCafeRemote\([\s\S]*?"release_seat",[\s\S]*?options\.autoRelease === true \? \{ idleAutoRelease: true \} : \{\},[\s\S]*?\{ refresh: false \}/);
assert.match(appSource, /mutateStudyCafeRemote\("save_subjects"/);
assert.match(appSource, /mutateStudyCafeRemote\("save_profile"/);
assert.match(appSource, /mutateStudyCafeRemote\(\s*"todo_create"/);
assert.match(
  appSource,
  /const optimisticTodo = \{[\s\S]*?pending: true[\s\S]*?setStudyTodosForDate\([\s\S]*?renderStudyCafeStateUpdate\(\)[\s\S]*?await mutateStudyCafeRemote\([\s\S]*?"todo_create"[\s\S]*?\{ refresh: false \}/
);
assert.match(
  appSource,
  /if \(!result\.ok\) \{[\s\S]*?todo\.id !== optimisticTodo\.id[\s\S]*?renderStudyCafeStateUpdate\(\)/
);
assert.doesNotMatch(appSource, /notify\(`\$\{subject\} 할 일을 추가했습니다\.`\)/);
assert.match(appSource, /disabled: todo\.pending === true/);
assert.match(styleSource, /\.study-todo-item\.pending/);
assert.match(appSource, /mutateStudyCafeRemote\(\s*"todo_toggle"/);
assert.match(
  appSource,
  /async function updateStudyTodoCompletion\(todo, checkbox\)[\s\S]*?const previousCompleted = Boolean\(todo\.completed\)[\s\S]*?studyTodoTogglePendingIds\.add\(todo\.id\)[\s\S]*?setStudyTodosForDate\([\s\S]*?renderStudyCafeStateUpdate\(\)[\s\S]*?await mutateStudyCafeRemote\([\s\S]*?"todo_toggle"[\s\S]*?\{ refresh: false \}/
);
assert.match(
  appSource,
  /if \(!result\.ok\) \{[\s\S]*?completed: previousCompleted[\s\S]*?renderStudyCafeStateUpdate\(\)/
);
assert.match(appSource, /mutateStudyCafeRemote\(\s*"todo_delete"/);
assert.match(
  appSource,
  /if \(!confirm\(`"\$\{todo\.content\}" 항목을 삭제할까요\?`\)\) return;[\s\S]*?studyTodoDeletePendingKeys\.add\(deleteKey\)[\s\S]*?previousIndex[\s\S]*?renderStudyCafeStateUpdate\(\)[\s\S]*?await queueStudyTodoDelete\(todo\.id, studyDate\)[\s\S]*?if \(!result\.ok\)/
);
assert.match(
  appSource,
  /function queueStudyTodoDelete\(todoId, studyDate\)[\s\S]*?"todo_delete"[\s\S]*?\{ refresh: false \}[\s\S]*?studyTodoDeleteQueue\.then\(runDelete, runDelete\)/
);
assert.match(
  appSource,
  /preserveLocalTodos:\s*studyTodoDeletePendingKeys\.size > 0 \|\|\s*todoRevisionAtRequest !== studyTodoMutationRevision/
);
assert.match(
  appSource,
  /if \(!options\.preserveLocalTodos\) \{\s*studyCafeRemoteState\.todos = Array\.isArray\(snapshot\.todos\)/
);
assert.match(
  appSource,
  /action !== "heartbeat" && options\.refresh !== false/
);
assert.match(appSource, /studyCafeRemoteState\.refreshTimer = window\.setInterval/);
assert.match(appSource, /studyCafeRemoteState\.heartbeatTimer = window\.setInterval/);
assert.match(appSource, /const STUDY_CAFE_SAFETY_REFRESH_INTERVAL_MS = 2 \* 60 \* 1000/);
assert.match(
  appSource,
  /function ensureStudyCafeRealtimeSubscription\(\)[\s\S]*?channel\("study-cafe-room-public", \{ config: \{ private: false \} \}\)[\s\S]*?"broadcast"[\s\S]*?event: "state-changed"/
);
assert.match(
  appSource,
  /function scheduleStudyCafeRealtimeRefresh\(\)[\s\S]*?queueStudyCafeRealtimeRefresh\("cafe", 350\)/
);
assert.match(
  appSource,
  /function requestStudyCafeRemoteRefresh\(\s*delay = STUDY_CAFE_ACTION_REFRESH_DELAY_MS,\s*options = \{\}/
);
assert.match(
  appSource,
  /requestStudyCafeRemoteRefresh\(180, \{\s*retryWhenLoading: false,\s*maxAgeMs: 5000/
);
assert.match(appSource, /Date\.now\(\) - studyCafeRemoteState\.lastLoadedAt < maxAgeMs/);
assert.match(appSource, /if \(options\.retryWhenLoading !== false\)/);
assert.match(appSource, /result\.ok && action !== "heartbeat"/);
assert.match(appSource, /result\.error === "seat_taken"/);
assert.match(appSource, /document\.addEventListener\("visibilitychange", pauseWhenHidden\)/);
assert.match(appSource, /scheduleStudyCafeAutoPause\(STUDY_CAFE_AUTO_PAUSE_DELAY_MS\)/);
assert.match(appSource, /window\.addEventListener\("focus", refreshWhenActive\)/);
assert.match(appSource, /window\.addEventListener\("pageshow", refreshWhenActive\)/);
assert.match(appSource, /window\.addEventListener\("pagehide", \(\) => scheduleStudyCafeAutoPause\(0\)\)/);
assert.match(appSource, /const STUDY_CAFE_AUTO_PAUSE_DELAY_MS = 30 \* 1000/);
assert.match(appSource, /let studyCafeAutoPauseDeadline = 0/);
assert.match(
  appSource,
  /if \(document\.visibilityState === "hidden"\) \{\s*scheduleStudyCafeAutoPause\(STUDY_CAFE_AUTO_PAUSE_DELAY_MS\)/
);
assert.match(
  appSource,
  /const shouldAutoPause =\s*studyCafeAutoPauseDeadline > 0 &&\s*Date\.now\(\) >= studyCafeAutoPauseDeadline;[\s\S]*?if \(shouldAutoPause\) \{[\s\S]*?reconcileStudyCafeAfterBackgroundAutoPause\(\)/
);
// Request ordering, failures and recovery are executed in study-cafe-lifecycle.test.js.
assert.match(appSource, /function showStudyCafeAutoPauseRecoveryModal/);
assert.match(
  appSource,
  /studyCafeRemoteState\.heartbeatTimer = window\.setInterval\([\s\S]*?document\.visibilityState !== "hidden"[\s\S]*?document\.hasFocus\(\)[\s\S]*?mutateStudyCafeRemote\("heartbeat"/
);
assert.match(appSource, /keepalive: options\.keepalive === true/);
assert.match(appSource, /\}, STUDY_CAFE_SAFETY_REFRESH_INTERVAL_MS\)/);
assert.doesNotMatch(
  appSource,
  /studyCafeRemoteState\.refreshTimer = window\.setInterval\([\s\S]*?\}, 15000\)/
);
assert.match(appSource, /return getStudentCategory\(student\) === "lecture"/);
assert.match(appSource, /onlineMode \? renderStudyCafeHomeCard\(student\) : null/);
assert.match(appSource, /className: "student-study-cafe-card-title branded"/);
assert.match(appSource, /className: "brand" \}, "론박스터디"[\s\S]*?className: "online" \}, "온라인"[\s\S]*?className: "study" \}, "스터디"[\s\S]*?className: "cafe" \}, "카페"/);
assert.match(appSource, /론박스터디 온라인 스터디카페/);
assert.match(appSource, /className: "student-study-cafe-card-kicker" \}, "ONLINE STUDY CAFE"/);
assert.doesNotMatch(appSource, /active \? "집중 타이머" : seated \? "좌석 이용 중"/);
assert.match(styleSource, /\.student-study-cafe-card-title\.branded\s*\{[^}]*font-size: clamp\(1\.85rem, 7\.8vw, 2\.3rem\)/);
assert.doesNotMatch(indexSource, /family=Jua&display=swap/);
assert.match(styleSource, /@font-face\s*\{[^}]*font-family: "Hakgyoansim Poster B"[^}]*HakgyoansimPosterB\.woff2/);
assert.match(styleSource, /@font-face\s*\{[^}]*font-family: "Gong Gothic Light"[^}]*GongGothicLight\.woff/);
assert.match(styleSource, /body\s*\{[^}]*font-family: "Gong Gothic Light"/);
assert.match(styleSource, /body\.student-online-mode\s*\{[^}]*font-family: "Gong Gothic Light"/);
assert.match(styleSource, /body\.student-online-mode h1,[\s\S]*?body\.student-online-mode \.student-study-cafe-card-title\s*\{[^}]*font-family: "Hakgyoansim Poster B"/);
assert.match(styleSource, /\.student-study-cafe-card-title\.branded\s*\{[^}]*font-family: "Hakgyoansim Poster B"/);
assert.match(styleSource, /\.online-student-logo\s*\{[^}]*font-family: "Gong Gothic Light"/);
assert.doesNotMatch(styleSource, /\.student-study-cafe-card-title\.branded \.study\s*\{/);
assert.match(appSource, /onlineMode \? null : renderStudentImportantNoticeCard\(\)/);
assert.match(appSource, /function getStudyCafeFocusedCount\(\)/);
assert.match(appSource, /function updateStudyCafeHomeLiveCount\(\)/);
assert.match(appSource, /data-study-cafe-home-live-count/);
assert.match(appSource, /className: "student-study-cafe-operating-hours"[\s\S]*?"운영 시간 :"[\s\S]*?"24시간"/);
assert.match(appSource, /className: "student-study-cafe-live-badge" \}, "LIVE"/);
assert.match(appSource, /const focusedCount = getStudyCafeFocusedCount\(\)/);
assert.doesNotMatch(appSource, /현재 5명이 함께 공부하고 있어요/);
assert.match(appSource, /button\("스터디카페 입장", "btn", "button", \(\) => navigate\("study-cafe"\)\)/);
assert.doesNotMatch(appSource, /seated \? "공부방 보기" : "스터디카페 보기"/);
assert.match(appSource, /new URLSearchParams\(location\.search\)\.get\("studentMode"\) === "online"/);
assert.match(appSource, /let studyCafeLocalFallback = false/);
assert.match(appSource, /result\.error === "device_not_active"[\s\S]*?isLocalStudentPreview\(\)[\s\S]*?studyCafeLocalFallback = true/);
assert.match(appSource, /return studyCafeLocalFallback \|\| new URLSearchParams/);
assert.match(appSource, /studyCafeRemoteState\.studentId && studyCafeRemoteState\.studentId !== String\(student\.id\)[\s\S]*?studyCafeLocalFallback = false/);
assert.match(appSource, /studyCafeLocalFallback = false;\s*studyCafeRemoteState\.available = true/);
assert.match(appSource, /function ensureStudyCafePreviewClock\(\)[\s\S]*?updateLectureHomeSummary\(\);[\s\S]*?}, 1000\);/);
assert.match(appSource, /const allowedRoutes = getAllowedStudentRoutes\(category\)/);
assert.match(appSource, /function defaultRoute\(\) \{\s*return "home";/);
assert.match(appSource, /document\.body\.classList\.toggle\("student-online-mode", onlineMode\)/);
assert.match(appSource, /document\.documentElement\.classList\.toggle\("student-online-mode", onlineMode\)/);
assert.match(appSource, /themeColor\.setAttribute\("content", document\.querySelector\("\.cafe3d-black"\) \? "#050f1c" : onlineMode \? "#0b2746" : "#f3f7fb"\)/);
assert.match(styleSource, /html\.student-online-mode\s*\{[^}]*background: #0b2746/);
assert.match(appSource, /function openStudentDdayModal\(\)/);
assert.match(appSource, /function openAdminStudentDdayModal\(\)/);
const studentHomeSource = appSource.match(/function renderStudentHome\(\) \{[\s\S]*?\n\}/)?.[0];
// 오프라인 디데이는 홈 카드가 아니라 상단 알림 종 옆에 한 번만 보인다.
assert.doesNotMatch(studentHomeSource, /student-dday-card/);
assert.match(appSource, /classList\.toggle\("student-offline-mode", offlineMode\)/);
assert.doesNotMatch(studentHomeSource, /COAST_GUARD_EXAM_(DATE|LABEL)/);
assert.match(appSource, /mode: "custom"[\s\S]*?mode: "admin"/);
assert.match(indexSource, /<button[^>]*data-online-student-dday[^>]*\bhidden[^>]*>/);
assert.match(indexSource, /class="online-student-logo-icon" src="app-icon\.png"/);
assert.match(indexSource, /class="online-student-logo-copy"><strong>RONPARK<\/strong><span>STUDY<\/span>/);
assert.match(styleSource, /\.online-student-logo-icon\s*\{[^}]*width: 30px[^}]*height: 30px[^}]*border-radius: 7px/);
assert.match(appSource, /document\.body\.classList\.toggle\("student-home-route", APP_MODE !== "teacher" && currentRoute === "home"\)/);
assert.match(styleSource, /body\.student-online-mode\s*\{[^}]*--student-page-bg: #0b2746[^}]*linear-gradient\(165deg, #0a223e/);
assert.match(styleSource, /body\.student-online-mode\.student-home-route\s*\{[^}]*--student-page-bg: #0b2746/);
assert.doesNotMatch(styleSource, /body\.student-online-mode:not\(\.student-home-route\) \.content-area\s*\{[^}]*background:/);
assert.match(styleSource, /body\.student-online-mode:not\(\.student-home-route\) \.study-timer-page-head,[\s\S]*?background: transparent/);
assert.match(styleSource, /body\.student-online-mode:not\(\.student-home-route\) \.panel,[\s\S]*?box-shadow: none/);
assert.match(styleSource, /--online-brand-accent: #2a8c82/);
assert.doesNotMatch(styleSource, /--online-toss-blue|#3182f6|rgba\(49, 130, 246/);
assert.match(styleSource, /body\.student-online-mode \.student-planner-view-option\.active\s*\{[^}]*background: var\(--online-brand-accent\)[^}]*color: #fff/);
assert.match(
  styleSource,
  /body\.student-online-mode \.student-planner-view-switch\s*\{[^}]*border: 1px solid rgba\(207, 226, 232, 0\.34\)[^}]*background: rgba\(255, 255, 255, 0\.16\)/,
  "the online planner switch should retain a visible outer boundary"
);
assert.match(
  styleSource,
  /body\.student-online-mode \.student-planner-view-option\.active\s*\{[^}]*border: 1px solid rgba\(255, 255, 255, 0\.34\)/,
  "the active planner tab should retain its own boundary"
);
assert.match(styleSource, /body\.student-online-mode \.study-todo-progress-track i\s*\{[^}]*background: var\(--online-brand-accent\)/);
assert.match(styleSource, /body\.student-online-mode \.student-mypage \.student-avatar\s*\{[^}]*rgba\(42, 140, 130, 0\.2\)[^}]*color: #83d0c5/);
assert.match(styleSource, /body\.student-online-mode \.normal-student-footer\s*\{[^}]*background: rgba\(14, 42, 67, 0\.96\)/);
assert.match(styleSource, /body\.student-online-mode \.study-todo-date-navigation,[\s\S]*?background: #e9f0f2/);
assert.match(styleSource, /body\.student-online-mode \.study-todo-item\s*\{[^}]*background: #dde7ea/);
assert.match(styleSource, /body\.student-online-mode \.student-mypage \.student-profile-card,[\s\S]*?background: #e9f0f2/);
assert.match(styleSource, /body\.student-online-mode \.student-mypage \.student-install-card \.btn\.secondary\s*\{[^}]*background: #d8ebe7[^}]*color: #176d68/);
assert.match(styleSource, /body\.student-online-mode \.student-planner-hub\.curriculum \.curriculum-subject-tab\.active\s*\{[^}]*background: #2a8c82/);
assert.match(styleSource, /body\.student-online-mode \.student-planner-hub\.curriculum \.curriculum-stage-list::before\s*\{[^}]*display: none/);
assert.match(styleSource, /body\.student-online-mode \.student-planner-hub\.curriculum \.curriculum-lecture-row,[\s\S]*?background: #f7f9fa/);
assert.match(styleSource, /body\.student-online-mode\.student-home-route \.student-study-cafe-card\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)[^}]*min-height: 286px/);
assert.match(styleSource, /body\.student-online-mode\.student-home-route \.student-study-cafe-card > \.btn\s*\{[^}]*width: 100%[^}]*min-height: 52px/);
assert.match(styleSource, /\.lecture-home-shortcuts-card\s*\{[^}]*background: #d5dee8/);
assert.match(styleSource, /body\.student-online-mode\.student-home-route \.lecture-home-board-card\s*\{[^}]*linear-gradient\(145deg, #f1f7fa/);
assert.match(styleSource, /body\.student-online-mode\.student-home-route \.lecture-home-board-comments\s*\{[^}]*background: #edf4f8/);
assert.match(appSource, /document\.body\.classList\.toggle\("student-study-mode", studyMode\)/);
assert.match(indexSource, /class="student-footer-menu study-cafe-footer-menu"/);
assert.match(
  indexSource,
  /study-cafe-footer-menu[\s\S]*?data-study-cafe-back[^>]*hidden[\s\S]*?data-route="home"[\s\S]*?data-route="study-todo"[\s\S]*?data-route="study-cafe"[\s\S]*?data-route="mypage"/,
  "lecture footer should expose home, planner, cafe and my while keeping the legacy back action hidden"
);
assert.match(indexSource, /footer-icon-study-back/);
assert.match(indexSource, /footer-icon-home/);
assert.match(indexSource, /window\.__studentStudyBack/);
assert.match(indexSource, /data-study-cafe-back aria-label="학생 홈으로 나가기"/);
assert.match(
  indexSource,
  /window\.__studentStudyBack = function \(\) \{\s*navFallback\("home"\);\s*\}/
);
assert.doesNotMatch(indexSource, /window\.__studentStudyBack[\s\S]*?window\.history\.back\(\)/);
const studyFooterSource = indexSource.match(
  /<footer class="student-footer-menu study-cafe-footer-menu"[\s\S]*?<\/footer>/
)?.[0] || "";
assert.match(studyFooterSource, /data-route="home"/);
assert.doesNotMatch(studyFooterSource, /data-route="(?:question-board|study-ranking|study-timer)"/);
assert.doesNotMatch(indexSource, /student-header-identity/);
assert.doesNotMatch(indexSource, /data-student-header-name/);
assert.doesNotMatch(indexSource, /data-student-header-track/);
assert.doesNotMatch(appSource, /function updateStudentHeaderIdentity\(\)/);
assert.doesNotMatch(styleSource, /\.student-header-identity/);
assert.match(indexSource, /study-cafe-footer-menu" aria-label="스터디카페 메뉴" aria-hidden="true"/);
assert.match(indexSource, /data-route="study-cafe"[\s\S]*<span>스터디카페<\/span>/);
assert.match(appSource, /function openStudyCafeSubjectModal\(seatId, student, options = \{\}\)/);
assert.match(appSource, /preserveTimer = options\.preserveTimer === true/);
assert.match(
  appSource,
  /preserveTimer\s*\?\s*button\(\s*"과목 공부 종료",\s*"study-cafe-subject-stop-button"[\s\S]*?stopStudyCafePreviewTimer\(\{ closeModalOnSuccess: true \}\)/
);
assert.match(
  appSource,
  /async function stopStudyCafePreviewTimer\(options = \{\}\)[\s\S]*?const previousTimerState = \{[\s\S]*?renderStudyCafeStateUpdate\(\)[\s\S]*?"timer_stop"[\s\S]*?subjectCompleted: options\.subjectCompleted === true[\s\S]*?Object\.assign\(studyCafePreviewState, previousTimerState\)[\s\S]*?if \(options\.closeModalOnSuccess === true\) closeInfoModal\(\)/
);
assert.match(
  appSource,
  /async function releaseStudyCafeSeat\(options = \{\}\)[\s\S]*?const previousSeatState = \{[\s\S]*?studyCafePreviewState\.selectedSeatId = ""[\s\S]*?render\(\)[\s\S]*?mutateStudyCafeRemote\([\s\S]*?"release_seat",[\s\S]*?options\.autoRelease === true \? \{ idleAutoRelease: true \} : \{\},[\s\S]*?\{ refresh: false \}[\s\S]*?Object\.assign\(studyCafePreviewState, previousSeatState\)/
);
assert.match(styleSource, /\.study-cafe-subject-stop-button/);
assert.match(appSource, /const STUDY_CAFE_IDLE_RELEASE_MS = 15 \* 60 \* 1000/);
assert.match(appSource, /const STUDY_CAFE_IDLE_RELEASE_RETRY_MS = 10 \* 1000/);
assert.match(appSource, /function checkStudyCafeIdleSeat\(\)/);
assert.match(appSource, /function isStudyCafeIdleReleaseDue\(seatId, running, idleSince\)/);
assert.match(
  appSource,
  /releaseStudyCafeSeat\(\{ skipConfirm: true, autoRelease: true \}\)/
);
assert.match(
  appSource,
  /function showStudyCafeIdleAutoReleaseModal\(options = \{\}\)[\s\S]*?study-cafe-idle-release-modal[\s\S]*?"15분이 지나 자리가 비워졌어요"[\s\S]*?confirmLabel: "확인"/
);
assert.match(
  appSource,
  /function showStudyCafeIdleAutoReleaseModal\(options = \{\}\)[\s\S]*?studyCafePreviewState\.timerFullscreen = false[\s\S]*?if \(wasFullscreen && currentRoute === "study-timer"\) renderStudyCafeStateUpdate\(\)/
);
assert.match(
  appSource,
  /function hydrateStudyCafeSnapshot\([\s\S]*?previousIdleSince[\s\S]*?showStudyCafeIdleAutoReleaseModal\(\{[\s\S]*?isStudyCafeIdleReleaseDue\(previousSeatId, previousRunning, previousIdleSince\)/
);
assert.match(
  appSource,
  /const preservePrivateRoomSeat =[\s\S]*?startsWith\("private-seat-"\)[\s\S]*?preservePrivateRoomSeat\s*\? Number\(previousIdleSince\) \|\| Date\.now\(\)/
);
assert.match(
  appSource,
  /async function ensureStudyRoomLoaded\([\s\S]*?idleSeatWasAutoReleased[\s\S]*?isStudyCafeIdleReleaseDue\([\s\S]*?showStudyCafeIdleAutoReleaseModal\(\{ reason: idleSeatWasAutoReleased \? "idle" : "connection" \}\)/
);
assert.match(styleSource, /\.study-cafe-idle-release-notice/);
assert.match(appSource, /function startStudyCafeCountdown\(seatId, subject\)/);
assert.match(appSource, /function renderStudyCafeStateUpdate\(\)/);
assert.match(appSource, /\.classList\.add\("study-view-static"\)/);
assert.match(appSource, /function handleRouteHistoryChange\(\)/);
assert.match(appSource, /if \(button\.matches\("a"\)\) event\.preventDefault\(\)/);
assert.doesNotMatch(indexSource, /onclick="window\.__studentNav/);
assert.match(
  appSource,
  /function handleRouteHistoryChange\(\)[\s\S]*?if \(nextRoute === currentRoute\) \{[\s\S]*?return;[\s\S]*?currentRoute = nextRoute;[\s\S]*?render\(\)/
);
assert.match(appSource, /addEventListener\("hashchange", handleRouteHistoryChange\)/);
assert.match(appSource, /addEventListener\("popstate", handleRouteHistoryChange\)/);
assert.match(appSource, /let remaining = 3/);
assert.match(appSource, /studyCafeCountdownInterval = window\.setInterval/);
assert.doesNotMatch(appSource, /number\.textContent = "저장 중"/);
assert.match(appSource, /function cancelStudyCafeCountdown\(\)/);
assert.match(
  appSource,
  /async function pauseStudyCafeTimer\(options = \{\}\)[\s\S]*?if \(!automatic && !confirm\("공부 타이머를 일시정지할까요\?"\)\) return false;[\s\S]*?beginStudyCafeLocalSessionMutation\(\)[\s\S]*?const pausedElapsedMs = getStudyCafeElapsedMs\(\)[\s\S]*?studyCafePreviewState\.running = false[\s\S]*?renderStudyCafeStateUpdate\(\)[\s\S]*?mutateStudyCafeRemote\("timer_pause"[\s\S]*?keepalive: automatic/
);
assert.match(
  appSource,
  /function scheduleStudyCafeAutoPause\(delay = 0\)[\s\S]*?studyCafeAutoPauseDeadline = Date\.now\(\) \+ Math\.max[\s\S]*?reconcileStudyCafeAfterBackgroundAutoPause/
);
assert.match(
  appSource,
  /function showStudyCafeAutoPauseModal\(\)[\s\S]*?button\("계속 공부하기"[\s\S]*?beginStudyCafeTimer\([\s\S]*?true[\s\S]*?button\("공부 종료하기"[\s\S]*?closeAutoPauseModalOnSuccess: true[\s\S]*?button\("일시정지 유지"[\s\S]*?className: "study-cafe-auto-pause-modal"[\s\S]*?role: "alertdialog"[\s\S]*?className: "info-modal-backdrop"[\s\S]*?ariaHidden: "true"[\s\S]*?"타이머가 일시정지되었습니다"[\s\S]*?"다른 앱이나 창으로 이동하여 순공시간 측정을 자동으로 멈췄습니다\."/
);
assert.match(
  appSource,
  /if \(automatic && options\.deferAutoPauseModal !== true\) showStudyCafeAutoPauseModal\(\)/
);
assert.doesNotMatch(appSource, /studyCafeAutoPauseNoticePending/);
assert.match(appSource, /function closeStudyCafeAutoPauseModal\(\)[\s\S]*?\.study-cafe-auto-pause-modal/);
assert.match(appSource, /if \(options\.closeAutoPauseModalOnSuccess === true\) closeStudyCafeAutoPauseModal\(\)/);
assert.match(styleSource, /\.info-modal,\s*\.study-cafe-auto-pause-modal\s*\{/);
assert.match(appSource, /const STUDY_CAFE_TIMER_PAUSE_GUIDE_STORAGE_KEY = "ronpark-study-cafe-timer-pause-guide-v2"/);
assert.match(
  appSource,
  /function hasSeenStudyCafeTimerPauseGuide\(student = getAuthedStudent\(\)\)[\s\S]*?STUDY_CAFE_TIMER_PAUSE_GUIDE_STORAGE_KEY/
);
assert.match(
  appSource,
  /showTimerPauseGuide: !hasSeenStudyCafeTimerPauseGuide\(student\)[\s\S]*?beforeSelect: async \(\) => \{[\s\S]*?claimStudyCafeSeat\(seatNumber\)/,
  "the first public-cafe seat selection should request the timer pause guide"
);
assert.match(
  appSource,
  /function showStudyCafeTimerPauseGuide\(student, onContinue\)[\s\S]*?"순공 타이머 이용 안내"[\s\S]*?"확인하고 시작하기"[\s\S]*?markStudyCafeTimerPauseGuideAsSeen\(student\)[\s\S]*?"‘확인하고 시작하기’를 누르면 3초 카운트다운 후 순공 타이머가 시작됩니다\."[\s\S]*?"다른 앱이나 브라우저 탭·창으로 이동하거나 화면을 잠근 상태가 30초 이상 이어지면 순공시간 측정이 자동으로 일시정지됩니다\."/,
  "the onboarding modal should explain automatic pause before starting the first timer"
);
assert.match(
  appSource,
  /if \(showTimerPauseGuide\) \{\s*closeInfoModal\(\);\s*showStudyCafeTimerPauseGuide\(student, applySelection\);\s*return;\s*\}/
);
assert.match(styleSource, /\.study-cafe-timer-pause-guide\s*\{/);
assert.match(
  styleSource,
  /body\.student-online-mode \.info-modal-panel\.study-cafe-timer-pause-guide-modal > \.btn\.secondary\s*\{[^}]*background: #477f8c[^}]*color: #fff/
);
assert.match(
  appSource,
  /async function toggleStudyCafePreviewTimer\(\)[\s\S]*?if \(studyCafePreviewState\.running\) \{\s*await pauseStudyCafeTimer\(\)/
);
assert.match(
  appSource,
  /if \(!result\?\.ok\) \{[\s\S]*?Object\.assign\(studyCafePreviewState, previousTimerState\)[\s\S]*?renderStudyCafeStateUpdate\(\)/
);
assert.match(
  appSource,
  /\} else if \(studyCafePreviewState\.paused\) \{[\s\S]*?beginStudyCafeTimer\([\s\S]*?studyCafePreviewState\.subject,[\s\S]*?true[\s\S]*?\);[\s\S]*?\} else \{[\s\S]*?startStudyCafeCountdown/
);
assert.match(appSource, /async function beginStudyCafeTimer\(seatId, subject, resumeExistingSession\)/);
assert.match(
  appSource,
  /const optimisticStartedAt = Date\.now\(\)[\s\S]*?studyCafePreviewState\.running = true[\s\S]*?renderStudyCafeStateUpdate\(\)[\s\S]*?await mutateStudyCafeRemote/
);
assert.match(appSource, /Object\.assign\(studyCafePreviewState, previousTimerState\)/);
assert.match(appSource, /if \(!isStudyCafeLocalPreview\(\)\) return \[\]/);
assert.match(
  appSource,
  /async function stopStudyCafePreviewTimer\(options = \{\}\)[\s\S]*?renderStudyCafeStateUpdate\(\)/
);
assert.match(styleSource, /\.study-cafe-countdown-overlay/);
assert.doesNotMatch(styleSource, /@keyframes study-countdown-tick/);
assert.doesNotMatch(styleSource, /\.study-cafe-countdown-number\.tick/);
assert.doesNotMatch(appSource, /void number\.offsetWidth/);
assert.doesNotMatch(
  styleSource,
  /\.study-cafe-countdown-overlay\s*\{[^}]*backdrop-filter/
);
assert.match(appSource, /현재 자리와 전체 공부시간은 유지되고/);
assert.match(appSource, /button\("과목 변경"/);
assert.match(appSource, /function renderStudentStudyRanking\(\)/);
assert.match(appSource, /requestStudyRankingPeriod\(studyRankingPreviewState\.period\)/);
assert.match(appSource, /async function requestStudyRankingPeriod\(period, options = \{\}\)/);
assert.match(appSource, /requestStudyCafeAction\("ranking", \{ period \}\)/);
assert.doesNotMatch(
  appSource,
  /if \(!isStudyCafeLocalPreview\(\) && period !== "daily"\)[\s\S]*?periodButton\.disabled = true/
);
assert.match(appSource, /function renderStudentStudyCharacter\(\)/);
assert.match(appSource, /function renderStudentStudyTodo\(\)/);
assert.match(appSource, /function renderStudyTodoSubjectCard\(subject, todos\)/);
assert.match(appSource, /function renderStudyTodoItem\(todo\)/);
assert.match(appSource, /className: "study-todo-subject-copy"/);
assert.match(appSource, /className: "study-todo-subject-title"/);
assert.match(appSource, /function renderStudyTodoDateNavigation\(selectedDateKey\)/);
assert.match(appSource, /function selectStudyTodoDate\(studyDate\)/);
assert.match(appSource, /requestStudyCafeAction\("todos_load", \{ studyDate \}\)/);
assert.match(appSource, /getStudyTodoDateKeyByOffset\(-1, selectedDateKey\)/);
assert.match(appSource, /getStudyTodoDateKeyByOffset\(1, selectedDateKey\)/);
assert.match(appSource, /ariaLabel: "이전 날짜"/);
assert.match(appSource, /ariaLabel: "다음 날짜"/);
assert.doesNotMatch(appSource, /\{ offset: -1, label: "어제" \}/);
assert.match(appSource, /const subjects = getStudyTimerSubjects\(student\)/);
assert.match(appSource, /const subjectSet = new Set\(subjects\)/);
assert.match(appSource, /ariaLabel: `\$\{subject\} 학습 내용 \$\{editorOpen \? "입력 닫기" : "추가"\}`/);
assert.match(appSource, /className: "study-todo-add-button"[\s\S]*?type: "button"[\s\S]*?editorOpen \? "×" : "\+"/);
assert.match(appSource, /const studyTodoEditorState = \{[\s\S]*?dateKey: ""[\s\S]*?subject: ""[\s\S]*?draft: ""[\s\S]*?focused: false/);
assert.match(appSource, /className: "study-todo-add-form", hidden: !editorOpen/);
assert.match(
  appSource,
  /textInput\.addEventListener\("input"[\s\S]*?studyTodoEditorState\.draft = textInput\.value/
);
assert.match(
  appSource,
  /if \(editorOpen && studyTodoEditorState\.focused\)[\s\S]*?textInput\.focus\(\{ preventScroll: true \}\)/
);
assert.match(appSource, /const willOpen = form\.hidden/);
assert.match(appSource, /className: "study-todo-submit-button"/);
assert.match(appSource, /className: "study-todo-progress-card"/);
assert.match(styleSource, /\.student-study-todo-page/);
assert.match(styleSource, /\.study-todo-date-navigation/);
assert.match(styleSource, /\.study-todo-date-arrow/);
assert.match(styleSource, /\.study-todo-date-current/);
assert.match(styleSource, /\.study-todo-subject-card/);
assert.match(styleSource, /\.study-todo-subject-title\s*\{[^}]*display: flex[^}]*align-items: center/);
assert.match(
  styleSource,
  /\.study-todo-current-subject\s*\{[^}]*height: 27px[^}]*display: inline-flex[^}]*align-items: center[^}]*padding: 0 8px/
);
assert.match(styleSource, /\.study-todo-subject-actions\s*\{[^}]*display: flex/);
assert.doesNotMatch(styleSource, /\.study-todo-subject-head > div\s*\{/);
assert.match(styleSource, /\.study-todo-item\.completed/);
assert.match(styleSource, /\.study-todo-add-button\s*\{[^}]*border-radius: 50%/);
assert.match(styleSource, /\.study-todo-add-button\s*\{[^}]*min-width: 42px[^}]*flex: 0 0 42px[^}]*aspect-ratio: 1/);
assert.match(styleSource, /\.study-todo-add-form\[hidden\]\s*\{[^}]*display: none/);
assert.match(appSource, /function openStudyCafeNicknameEditor\(\)/);
assert.match(appSource, /function normalizeStudyCafeNickname\(value\)/);
assert.match(appSource, /name: getStudyCafeDisplayName\("나"\)/);
assert.match(appSource, /"data-study-character-name": "true"/);
assert.match(appSource, /el\("h2", \{ "data-study-character-name": "true" \}, characterName\)/);
assert.doesNotMatch(appSource, /\$\{characterName\}의 캐릭터/);
assert.match(styleSource, /\.study-character-page-head\s*\{[^}]*justify-content: space-between;[^}]*grid-column: 1 \/ -1/);
assert.match(styleSource, /@media \(min-width: 768px\)[\s\S]*?\.student-study-character-page \.study-character-shop-link\s*\{[^}]*grid-column: 1 \/ -1/);
assert.match(styleSource, /@media \(min-width: 768px\)[\s\S]*?\.study-character-options-card\s*\{[^}]*align-content: center/);
assert.match(styleSource, /@media \(min-width: 1200px\)[\s\S]*?body\.student-study-mode \.student-study-character-page\s*\{[^}]*width: min\(920px, 100%\)[^}]*grid-template-columns: minmax\(340px, 0\.9fr\) minmax\(420px, 1\.1fr\)[^}]*margin-inline: auto/);
assert.match(appSource, /inStudentFooter && \["study-character", "study-shop", "push-settings", "other-settings", "faq", "inquiry-board"\]\.includes\(currentRoute\)[\s\S]*?\? "mypage"/);
assert.match(appSource, /let studyRankingFooterRoute = "home"/);
assert.match(
  appSource,
  /if \(nextRoute === "study-ranking"\) \{\s*studyRankingFooterRoute = currentRoute === "study-cafe" \? "study-cafe" : "home";\s*\}/
);
assert.match(
  appSource,
  /inStudentFooter && currentRoute === "study-ranking"\s*\? studyRankingFooterRoute/
);
assert.match(
  appSource,
  /const rankingBackLabel = studyRankingFooterRoute === "study-cafe" \? "‹ 스터디카페" : "‹ 홈";[\s\S]*?"study-ranking-back-button"[\s\S]*?\(\) => navigate\(studyRankingFooterRoute\)/,
  "the ranking header should return to the route that opened it"
);
assert.match(
  styleSource,
  /\.study-ranking-page-head\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\)/
);
assert.match(styleSource, /\.study-ranking-back-button\s*\{/);
assert.match(styleSource, /\.study-ranking-page-head > div\s*\{[^}]*text-align: center/);
assert.match(styleSource, /\.study-ranking-back-button\s*\{[^}]*justify-self: start/);
assert.match(styleSource, /\.study-ranking-my-chip\s*\{[^}]*justify-self: end/);
assert.match(appSource, /inStudentFooter && currentRoute === "study-timer"\s*\? studyTimerFooterRoute/);
assert.match(appSource, /inStudentFooter && \["question-board", "notifications", "notices"\]\.includes\(currentRoute\)[\s\S]*?\? "home"/);
assert.match(appSource, /button\("← 마이", "study-character-back-button", "button", \(\) => navigate\("mypage"\)\)/);
assert.match(styleSource, /\.study-character-page-head\s*\{[^}]*grid-column: 1 \/ -1/);
assert.match(styleSource, /\.study-character-back-button/);
assert.match(appSource, /className: "study-character-name-edit-button"/);
assert.match(appSource, /"data-study-character-status-message": "true"/);
assert.match(appSource, /studyCafePreviewState\.statusMessage\s*\? el\("button"/);
assert.match(appSource, /className: "study-character-status-empty-button"|"study-character-status-empty-button"/);
assert.match(appSource, /function openStudyCafeStatusMessageEditor\(\)/);
assert.match(appSource, /className: "study-character-status-modal",[\s\S]*?showConfirm: false/);
assert.match(appSource, /maxLength: 40/);
assert.match(appSource, /mutateStudyCafeRemote\("save_profile", \{[\s\S]*?statusMessage,[\s\S]*?\}, \{ notify: false \}\)/);
assert.match(appSource, /study-cafe-member-status-message has-message/);
assert.match(appSource, /occupant\.statusMessage\s*\? el\("blockquote"/);
assert.doesNotMatch(appSource, /상태메시지가 없습니다\./);
assert.match(appSource, /onclick: openStudyCafeNicknameEditor/);
assert.doesNotMatch(appSource, /renderStudyCafeNicknameEditor\(\)/);
assert.match(appSource, /const STUDY_CAFE_TEMP_NICKNAME_MOODS = \[/);
assert.match(appSource, /const STUDY_CAFE_TEMP_NICKNAME_ANIMALS = \[/);
assert.doesNotMatch(appSource, /"코알라"/);
assert.match(appSource, /function ensureStudyCafeTemporaryNickname\(\)/);
assert.match(appSource, /function getStudyCafeDisplayName\(fallback = "나"\)/);
assert.match(appSource, /displayName: getStudyCafeDisplayName\("나"\)/);
assert.match(appSource, /temporaryNicknameAwaitingEntry = true/);
assert.doesNotMatch(appSource, /student\.id.*temporaryNickname/);
assert.match(appSource, /function updateStudyCafeCharacterSelection\(tone, label\)/);
assert.match(appSource, /studyCafePreviewState\.avatarTone = tone/);
assert.match(appSource, /"data-study-character-tone": option\.tone/);
assert.match(appSource, /previewAvatar\.classList\.remove\(\.\.\.availableTones\)/);
const characterSelectionSource = appSource.match(
  /function updateStudyCafeCharacterSelection\(tone, label\) \{[\s\S]*?\n\}/
)?.[0];
assert.ok(characterSelectionSource, "캐릭터 색상 부분 갱신 함수가 있어야 합니다.");
assert.doesNotMatch(characterSelectionSource, /\brender\(\)/);
assert.match(appSource, /function renderStudentStudyTimer\(\)/);
assert.match(appSource, /매일 오전 4시에 하루 기록이 새로 시작됩니다/);
assert.doesNotMatch(appSource, /오늘 과목별 기록 · 오전 4시 기준/);
assert.match(appSource, /function renderStudyTimerModeTabs\(\)/);
assert.match(appSource, /function renderStudyTimerStats\(\)/);
assert.match(appSource, /function formatStudyBusinessDateKey\(value = new Date\(\)\)/);
assert.match(appSource, /date\.getTime\(\) \+ 5 \* 60 \* 60 \* 1000/);
assert.match(appSource, /anchorDate: parseStudyTimerDateKey\(formatStudyBusinessDateKey\(new Date\(\)\)\)/);
assert.match(appSource, /function renderStudyTimerDailyOverview\(data\)/);
assert.match(appSource, /function renderStudyTimerWeeklyChart\(data\)/);
assert.match(appSource, /function renderStudyTimerMonthlyCalendar\(data\)/);
assert.match(appSource, /requestStudyCafeAction\("stats", range\)/);
assert.match(appSource, /studyTimerStatsState\.mode === "stats"/);
assert.match(appSource, /renderStudyTimerStatsPeriodButton\("daily", "일간"\)/);
assert.match(appSource, /renderStudyTimerStatsPeriodButton\("weekly", "주간"\)/);
assert.match(appSource, /renderStudyTimerStatsPeriodButton\("monthly", "월간"\)/);
assert.match(appSource, /function renderStudySubjectTimerRow\(subject, index, student\)/);
assert.match(appSource, /button\("■ 종료", "study-subject-stop-button"[\s\S]*?stopStudyCafePreviewTimer\(\)/);
assert.match(styleSource, /\.study-subject-stop-button\s*\{/);
assert.match(appSource, /function renderStudyTimerTodoItem\(todo\)/);
assert.match(appSource, /function updateStudyTodoCompletion\(todo, checkbox\)/);
assert.match(
  appSource,
  /const todos = getStudyTodosForDate\(studyCafeRemoteState\.studyDateKey\)\s*\.filter\(\(todo\) => todo\.subject === subject\)/
);
assert.match(appSource, /className: "study-timer-subject-todos"/);
assert.match(styleSource, /\.study-timer-subject-todos/);
assert.match(styleSource, /\.study-timer-subject-todo\.completed span/);
assert.match(appSource, /button\("전체화면", "study-timer-fullscreen-button"/);
assert.match(appSource, /function openStudyTimerFullscreen\(\)/);
assert.match(appSource, /function closeStudyTimerFullscreen\(\)/);
assert.match(appSource, /function renderStudyTimerFullscreen\(student\)/);
assert.match(appSource, /timerFullscreen: false/);
assert.match(appSource, /timerFullscreenReturnRoute: ""/);
assert.match(
  appSource,
  /function openStudyTimerFullscreen\(\)[\s\S]*?timerFullscreenReturnRoute = currentRoute === "study-cafe" \? "study-cafe" : ""/
);
assert.match(
  appSource,
  /function closeStudyTimerFullscreen\(\)[\s\S]*?const returnRoute = studyCafePreviewState\.timerFullscreenReturnRoute[\s\S]*?timerFullscreenReturnRoute = ""[\s\S]*?returnRoute === "study-cafe"[\s\S]*?navigate\(returnRoute\)/
);
assert.match(appSource, /ariaLabel: "타이머 전체화면 모드"/);
assert.match(appSource, /document\.querySelectorAll\("\[data-study-total-time\]"\)/);
assert.doesNotMatch(appSource, /button\("과목 편집", "study-subject-edit-button"/);
assert.match(appSource, /function openStudySubjectEditor\(student\)/);
assert.match(appSource, /`\$\{subjects\.length\}개 직렬 과목`/);
assert.match(
  appSource,
  /function getStudyTimerSubjects\(student\)[\s\S]*?getConfiguredWeeklySubjectsForTrack\(student\?\.track\)[\s\S]*?subject !== "기타"/
);
assert.match(
  appSource,
  /const recent = subjects\.includes\(studyCafePreviewState\.lastSubject\)[\s\S]*?\? studyCafePreviewState\.lastSubject[\s\S]*?: ""/
);
assert.doesNotMatch(
  appSource,
  /function getStudyTimerSubjects\(student\)\s*\{[\s\S]*?return \[\.\.\.studyCafePreviewState\.customSubjects\]/
);
assert.match(appSource, /customSubjects: null/);
assert.match(appSource, /과목은 최대 8개까지 등록할 수 있습니다\./);
assert.match(appSource, /같은 과목명은 한 번만 사용할 수 있습니다\./);
assert.match(appSource, /현재 측정 중인 과목은 종료 후 편집할 수 있습니다\./);
assert.match(appSource, /function getStudySubjectElapsedMs\(subject\)/);
assert.match(appSource, /function commitCurrentStudySubjectElapsed\(\)/);
assert.doesNotMatch(appSource, /function enterStudyCafePreview\(\)/);
assert.doesNotMatch(appSource, /function leaveStudyCafePreview\(\)/);
assert.doesNotMatch(appSource, /function renderStudyCafeEntrance\(\)/);
assert.doesNotMatch(appSource, /study-cafe-entry-card/);
assert.match(appSource, /studyCafePreviewState\.pendingSubject = subject/);
assert.match(appSource, /function renderStudyRankingPodiumCard\(member, rank\)/);
assert.match(appSource, /function renderStudyRankingRow\(member\)/);
assert.match(appSource, /className: "study-cafe-room-toolbar"/);
assert.match(appSource, /function renderStudyCafeMySeatCard\(student, seatNumber\)/);
assert.match(appSource, /function activateStudentFooterTapGuard\(\)/);
assert.match(appSource, /function activateStudentFooterRoute\(event\)/);
assert.match(
  appSource,
  /footer\.addEventListener\("pointerdown", \(event\) => \{[\s\S]*?activateStudentFooterRoute\(event\)/
);
assert.match(appSource, /if \(!window\.PointerEvent\) \{[\s\S]*?footer\.addEventListener\("touchstart"/);
assert.match(appSource, /function updateStudentFooterIndicator\(footer, preferredButton = null\)/);
assert.match(
  appSource,
  /footer\.querySelectorAll\(":scope > button, :scope > a"\)/
);
assert.match(appSource, /footer\.dataset\.activeIndex = String/);
assert.match(appSource, /app\.replaceChildren\(nextView\)/);
assert.match(appSource, /nextView\.classList\.add\("student-study-route-enter"\)/);
assert.match(appSource, /studentFooterTapGuardTimer = window\.setTimeout\([\s\S]*?, 450\)/);
assert.match(styleSource, /body\.student-footer-tap-guard \.study-cafe-seat\s*\{[^}]*pointer-events: none/);
assert.match(appSource, /seated \? renderStudyCafeMySeatCard\(student, selectedSeatNumber\) : null/);
assert.doesNotMatch(appSource, /study-cafe-my-seat-badge/);
assert.doesNotMatch(styleSource, /\.study-cafe-my-seat-badge/);
assert.match(appSource, /function renderStudyCafeChairBack\(isMine = false, equipment\)/);
assert.match(
  appSource,
  /className: "study-cafe-my-seat-character"[\s\S]*?renderStudyCafeSeatedVisual\(studyCafePreviewState\.avatarTone \|\| "navy", true/
);
assert.match(
  appSource,
  /className: "study-cafe-my-seat-character"[\s\S]*?ariaLabel: "내 자리 상세 보기"[\s\S]*?openMyStudyCafeSeatDetail\(student, seatNumber\)/
);
assert.match(appSource, /function openMyStudyCafeSeatDetail\(student = getAuthedStudent\(\), seatNumber = getMyStudyCafeSeatNumber\(\)\)[\s\S]*?openStudyCafeMemberModal\([\s\S]*?isMine: true/);
assert.doesNotMatch(appSource, /if \(!resolvedSeatNumber\) \{\s*navigate\("study-cafe"\)/);
assert.match(appSource, /status: !resolvedSeatNumber[\s\S]*?\? "unseated"/);
assert.match(appSource, /seatLabel: resolvedSeatNumber \? "" : "좌석 미선택"/);
assert.match(
  appSource,
  /function renderStudyCafeSeatedVisual\(tone, isMine = false, options = \{\}\)[\s\S]*?renderStudyCafeChairBack\(isMine, options\.equipment\)[\s\S]*?renderStudyCafeAvatar\(tone, isMine[\s\S]*?className: "study-cafe-desk"[\s\S]*?renderStudyCafeWritingArms\(\)/
);
assert.match(
  appSource,
  /occupant\s*\?\s*renderStudyCafeSeatedVisual\(occupant\.tone, isMine, \{[\s\S]*?studying: occupant\.status === "studying"/
);
assert.doesNotMatch(styleSource, /\.study-cafe-avatar\.is-mine::after/);
assert.match(
  appSource,
  /renderStudyCafeSeatedVisual\(occupant\.tone \|\| "navy", isMine, \{[\s\S]*?className: "study-cafe-member-seat-scene"/
);
assert.match(
  appSource,
  /active\s*\?\s*null\s*:\s*el\("div", \{ className: "study-cafe-my-seat-idle-buttons" \}/
);
assert.match(
  appSource,
  /"과목 선택",[\s\S]*?"study-cafe-my-seat-subject-button"[\s\S]*?"자리 비우기",[\s\S]*?"study-cafe-my-seat-release-button"/
);
assert.doesNotMatch(appSource, /button\("다른 과목 시작"/);
assert.ok(
  appSource.indexOf("className: `study-cafe-room theme-${activeRoom.theme}`") <
    appSource.indexOf("seated ? renderStudyCafeMySeatCard(student, selectedSeatNumber) : null") &&
    appSource.indexOf("seated ? renderStudyCafeMySeatCard(student, selectedSeatNumber) : null") <
      appSource.indexOf("className: `study-cafe-room-label-row"),
  "the selected student's seat and character should render inside the study cafe room"
);
assert.match(styleSource, /\.study-cafe-my-seat-card/);
assert.match(styleSource, /\.study-cafe-room \.study-cafe-my-seat-card/);
assert.match(styleSource, /\.study-cafe-my-seat-card\s*\{[^}]*min-height: 124px/);
assert.match(
  styleSource,
  /@media \(max-width: 430px\)[\s\S]*?\.study-cafe-my-seat-card\s*\{[^}]*min-height: 112px[^}]*padding-block: 8px/
);
assert.match(
  styleSource,
  /\.study-cafe-my-seat-character\s*\{[^}]*min-height: 0[^}]*aspect-ratio: 1 \/ 1\.08[^}]*align-self: center/
);
assert.match(styleSource, /\.study-cafe-my-seat-title\s*\{[^}]*padding-right: 86px/);
assert.doesNotMatch(
  styleSource,
  /\.study-cafe-my-seat-copy > p,\s*\.study-cafe-my-seat-detail\s*\{[^}]*padding-right/
);
assert.match(
  styleSource,
  /\.study-cafe-room \.study-cafe-my-seat-card\s*\{[^}]*grid-template-columns: 56px minmax\(0, 1fr\) auto[^}]*gap: 8px[^}]*min-height: 96px[^}]*margin: 8px 8px 2px[^}]*padding: 8px/
);
assert.match(
  styleSource,
  /\.study-cafe-room \.study-cafe-my-seat-character\s*\{[^}]*grid-column: 1[^}]*width: 100%[^}]*height: 72px[^}]*aspect-ratio: auto[^}]*justify-self: stretch[^}]*place-items: center/
);
assert.match(
  styleSource,
  /\.study-cafe-seat-visual\s*\{[^}]*position: absolute[^}]*inset: 0[^}]*width: auto[^}]*height: auto[^}]*transform: none/
);
assert.match(
  styleSource,
  /\.study-cafe-room \.study-cafe-my-seat-copy\s*\{[^}]*grid-column: 2/
);
assert.match(
  styleSource,
  /\.study-cafe-room \.study-cafe-my-seat-copy\s*\{[^}]*padding-right: 0/,
  "the selected-seat controls should keep breathing room from the card edge"
);
assert.match(
  styleSource,
  /\.study-cafe-my-seat-actions\s*\{[^}]*pointer-events: none/
);
assert.match(
  styleSource,
  /\.study-cafe-my-seat-fullscreen-button\s*\{[^}]*pointer-events: auto/
);
assert.match(styleSource, /\.study-cafe-chair-back\s*\{[^}]*z-index: 4[^}]*width: 31px[^}]*border-radius: 7px 7px 5px 5px/);
assert.match(styleSource, /\.study-cafe-chair-back::after/);
assert.doesNotMatch(styleSource, /\.study-cafe-member-seat-scene \.study-cafe-chair-back/);
assert.match(styleSource, /\.study-cafe-my-seat-subject-button/);
assert.doesNotMatch(styleSource, /\.study-cafe-my-seat-subject-button\.change/);
assert.match(
  appSource,
  /active\s*\?\s*button\(\s*"⛶ 전체화면",\s*"study-cafe-my-seat-fullscreen-button",\s*"button",\s*openStudyTimerFullscreen/
);
assert.match(
  appSource,
  /function openStudyTimerFullscreen\(\)[\s\S]*?studyTimerStatsState\.mode = "timer"[\s\S]*?if \(currentRoute !== "study-timer"\)[\s\S]*?navigate\("study-timer"\)/
);
assert.match(styleSource, /\.study-cafe-my-seat-fullscreen-button/);
assert.match(
  appSource,
  /className: "study-cafe-my-seat-actions"[\s\S]*?study-cafe-my-seat-fullscreen-button[\s\S]*?data-study-member-time/
);
assert.match(
  styleSource,
  /\.study-cafe-my-seat-actions\s*\{[^}]*flex-direction: column[^}]*align-items: flex-end[^}]*justify-content: space-between/
);
assert.match(
  styleSource,
  /\.study-cafe-my-seat-actions time\s*\{[^}]*padding: 6px 9px[^}]*font-size: 0\.92rem/
);
assert.match(
  styleSource,
  /@media \(max-width: 430px\)[\s\S]*?\.study-cafe-my-seat-actions\s*\{[^}]*top: 11px[^}]*right: 14px[^}]*bottom: 11px/
);
assert.match(appSource, /el\("strong", \{\}, "RONPARK STUDYCAFE"\)/);
assert.match(appSource, /className: `study-cafe-room theme-\$\{activeRoom\.theme\} \$\{rankingRoomActive/);
assert.match(appSource, /\$\{seated \? "has-selected-seat" : ""\}/);
assert.match(appSource, /ariaLabel: `\$\{activeRoom\.label\} \$\{activeRoom\.mood\} 좌석 배치`/);
assert.match(appSource, /theme: "oak", label: "랭킹룸", mood: "오늘 순공 랭킹"/);
assert.match(appSource, /theme: "dawn", label: "자유석", mood: "편안하게 집중하는 공간"/);
assert.doesNotMatch(appSource, /label: "[ABC]룸"/);
assert.match(appSource, /const STUDY_CAFE_ROOMS = STUDY_CAFE_ROOM_THEMES\.map/);
assert.match(styleSource, /\.study-cafe-room\.theme-dawn/);
assert.match(
  appSource,
  /className: "study-cafe-room-label-actions"[\s\S]*?className: "study-cafe-ranking-button"[\s\S]*?footer-icon-study-ranking[\s\S]*?"순공 랭킹"[\s\S]*?className: "study-room-open-button"/,
  "the study-cafe ranking shortcut should sit directly left of the study-room list button"
);
assert.match(
  appSource,
  /isOnlineStudyStudent\(student\) \|\| isStudyCafeLocalPreview\(\)[\s\S]*?onclick: \(\) => navigate\("study-ranking"\)/,
  "the ranking shortcut should be limited to the internet-student experience"
);
assert.match(
  styleSource,
  /\.study-cafe-ranking-button\s*\{[^}]*border: 1px solid #dcc58f[^}]*linear-gradient\(135deg, #fffdf6 0%, #f5e6bd 100%\)[^}]*color: #70490f/
);
assert.match(
  styleSource,
  /\.study-cafe-ranking-button-icon\s*\{[^}]*background: #f3dca5[^}]*color: #a86b12/
);
assert.match(styleSource, /\.study-cafe-room\.theme-forest/);
assert.match(styleSource, /\.study-cafe-room\.theme-classic/);
assert.match(styleSource, /\.study-cafe-room\.theme-night/);
assert.match(
  styleSource,
  /\.study-cafe-room \.study-cafe-seat\.mine\s*\{[^}]*background: rgba\(255, 255, 255, 0\.94\)[^}]*box-shadow: inset 0 0 0 3px #6ca6a3/
);
assert.match(
  styleSource,
  /\.study-cafe-room \.study-cafe-desk\s*\{[^}]*var\(--room-desk\)[^}]*var\(--room-desk-top\)[^}]*var\(--room-desk-edge\)/
);
assert.match(
  styleSource,
  /\.study-cafe-room \.study-cafe-chair-back\s*\{[^}]*var\(--room-chair-border\)[^}]*var\(--room-chair-top\)[^}]*var\(--room-chair-bottom\)/
);
assert.doesNotMatch(appSource, /renderStudyCafeActiveTimer/);
assert.doesNotMatch(styleSource, /\.study-cafe-active-timer/);
assert.doesNotMatch(appSource, /스터디카페 퇴실하기/);
assert.match(appSource, /과목 공부를 종료했습니다\. 현재 좌석은 그대로 유지됩니다\./);
assert.match(appSource, /"자리 비우기",[\s\S]*?"study-cafe-my-seat-release-button"/);
assert.doesNotMatch(
  appSource,
  /button\("다른 과목 시작", "btn", "button", \(\) => navigate\("study-timer"\)\)/
);
assert.match(appSource, /function releaseStudyCafeSeat\(options = \{\}\)/);
assert.doesNotMatch(
  appSource,
  /function stopStudyCafePreviewTimer\(options = \{\}\)\s*\{[^}]*studyCafePreviewState\.selectedSeatId = ""/
);
assert.doesNotMatch(appSource, /study-cafe-room-links/);
assert.doesNotMatch(appSource, /study-timer-header-button/);
assert.doesNotMatch(appSource, /study-ranking-header-button/);
assert.doesNotMatch(
  appSource,
  /function renderStudentStudyTimer\(\)[\s\S]*?button\("‹ 카페", "study-cafe-back-button"/
);
assert.match(
  styleSource,
  /\.study-timer-page-head\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\) auto/
);
assert.doesNotMatch(
  appSource,
  /function renderStudentStudyRanking\(\)[\s\S]*?button\("‹ 카페", "study-cafe-back-button"/
);
assert.match(
  styleSource,
  /\.study-ranking-page-head\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\)/
);
assert.match(appSource, /론박 온라인 스터디카페/);
assert.doesNotMatch(appSource, /study-ranking-teaser/);
assert.doesNotMatch(appSource, /study-cafe-room-wall/);
assert.match(appSource, /getConfiguredWeeklySubjectsForTrack\(student\?\.track\)/);
assert.match(appSource, /data-study-cafe-clock/);
assert.match(appSource, /data-study-member-time/);
assert.match(appSource, /function formatStudyCafeMemberTime\(seconds\)/);
assert.doesNotMatch(appSource, /study-cafe-subject-bubble/);
assert.doesNotMatch(styleSource, /\.study-cafe-subject-bubble/);
assert.doesNotMatch(appSource, /occupant: \{ name: "[^"]+", subject:/);
assert.match(appSource, /RONPARK ONLINE/);
assert.doesNotMatch(appSource, /RONBAK/i);
assert.match(indexSource, /"study-cafe": "론박 스터디카페"/);
assert.match(styleSource, /\.study-cafe-seat-grid/);
assert.match(
  styleSource,
  /\.study-cafe-seat-grid\s*\{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/,
  "student study cafe seats should use a four-column mobile layout"
);
assert.match(
  styleSource,
  /@media \(min-width: 768px\)[\s\S]*?\.study-cafe-seat-grid\s*\{[^}]*grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/
);
assert.match(
  styleSource,
  /@media \(min-width: 1200px\)[\s\S]*?\.study-cafe-seat-grid\s*\{[^}]*grid-template-columns: repeat\(8, minmax\(0, 1fr\)\)/
);
assert.match(
  styleSource,
  /@media \(min-width: 768px\)[\s\S]*?\.study-todo-subject-list\s*\{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/
);
assert.match(
  styleSource,
  /body\.student-study-mode \.brand,\s*body\.student-study-mode \.main-shell\s*\{[^}]*width: min\(1120px, calc\(100% - 64px\)\)/
);
assert.match(styleSource, /\.study-cafe-room-tabs/);
assert.match(styleSource, /\.study-cafe-room-tabs\s*\{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
assert.match(styleSource, /\.study-cafe-room-tab\.active/);
assert.match(appSource, /className: "study-cafe-seat-section-head"[\s\S]*?"좌석 현황"/);
assert.match(
  styleSource,
  /\.study-cafe-seat-section-head::after\s*\{[^}]*height: 1px[^}]*background: rgba\(64, 108, 120, 0\.32\)/,
  "room tabs and the seat list should be separated by a subtle labeled divider"
);
assert.match(
  styleSource,
  /body\.student-online-mode \.info-modal\s*\{[^}]*--accent: #477f8c[^}]*--study-room-modal-action: #477f8c/,
  "online-student modals should inherit the light study cafe action palette"
);
assert.match(
  styleSource,
  /\.study-room-create-button,[\s\S]*?\.study-room-join-button\s*\{[^}]*background: var\(--study-room-modal-action, #477f8c\)/,
  "study room modal actions should not use the legacy saturated blue"
);
assert.match(appSource, /className: "study-cafe-seat-number"/);
assert.match(appSource, /displaySeatLabel \? el\("span", \{ className: "study-cafe-seat-number" \}, displaySeatLabel\) : null/);
assert.match(appSource, /function getStudyCafeSeatOccupant\(seat, seatNumber, student\)/);
assert.match(appSource, /`\$\{selectedSeatNumber\}번 좌석에서 집중 중`/);
assert.match(appSource, /const STUDY_CAFE_ROOM_SIZE = 48/);
assert.match(appSource, /const STUDY_CAFE_SEAT_COUNT = 96/);
assert.match(appSource, /const STUDY_CAFE_RANKING_ROOM_INDEX = 0/);
assert.match(appSource, /const STUDY_CAFE_RANKING_REFRESH_INTERVAL_MS = 15 \* 1000/);
assert.match(appSource, /label: "랭킹룸"/);
assert.match(appSource, /label: "자유석"/);
assert.match(appSource, /endSeat: \(index \+ 1\) \* STUDY_CAFE_ROOM_SIZE/);
assert.match(styleSource, /\.study-cafe-room\s*\{[^}]*--room-floor: #dcebed[^}]*--room-muted: #4e6d79[^}]*--room-accent: #347a78[^}]*--room-button: #477f8c/);
assert.match(styleSource, /\.study-cafe-room\.theme-dawn\s*\{[^}]*--room-floor: #e1ebf1[^}]*--room-muted: #526c7a[^}]*--room-accent: #3f797f[^}]*--room-button: #4b7f8e/);
assert.match(styleSource, /\.study-cafe-room\s*\{[^}]*--room-desk: #6b4b38[^}]*--room-desk-top: #81604a[^}]*--room-desk-edge: #463225/);
assert.match(styleSource, /\.study-cafe-room\.theme-dawn\s*\{[^}]*--room-desk: #6b4b38[^}]*--room-desk-top: #81604a[^}]*--room-desk-edge: #463225/);
assert.match(styleSource, /\.study-cafe-room-tab\s*\{[^}]*background: rgba\(255, 255, 255, 0\.78\)/);
assert.match(styleSource, /\.study-cafe-room-tab\.active\s*\{[^}]*background: var\(--room-button\)[^}]*color: #fff/);
assert.match(styleSource, /\.study-cafe-seat\.empty\s*\{[^}]*var\(--room-accent\)[^}]*rgba\(255, 255, 255, 0\.46\)/);
assert.match(styleSource, /\.study-cafe-room\.has-selected-seat \.study-cafe-seat\.empty\s*\{[^}]*border-color: color-mix[^}]*background: rgba\(255, 255, 255, 0\.34\)/);
assert.doesNotMatch(styleSource, /\.study-cafe-room\.has-selected-seat \.study-cafe-seat:not\(\.mine\)\s*\{[^}]*(?:border-color: transparent|background: transparent)/);
assert.match(styleSource, /\.study-cafe-room\.has-selected-seat \.study-cafe-empty-plus\s*\{[^}]*height: 24px[^}]*background: rgba\(255, 255, 255, 0\.78\)[^}]*color: var\(--room-accent\)/);
assert.match(styleSource, /\.study-cafe-room \.study-cafe-my-seat-copy p\s*\{[^}]*color: #58717d/);
assert.match(styleSource, /\.study-cafe-room \.study-cafe-my-seat-card::after\s*\{[^}]*display: none/);
assert.match(styleSource, /\.study-cafe-room \.study-cafe-my-seat-card\s*\{[^}]*background: #edf6f7/);
assert.match(styleSource, /\.study-cafe-room \.study-cafe-seat\.mine\s*\{[^}]*background: rgba\(255, 255, 255, 0\.94\)[^}]*#6ca6a3/);
assert.match(appSource, /const emptySeatActionLabel = readOnly \? "빈자리" : hasSelectedSeat \? "좌석 변경" : "\+ 입장"/);
assert.match(appSource, /className: `study-cafe-empty-plus \$\{hasSelectedSeat \|\| readOnly \? "compact" : ""\}`/);
assert.match(styleSource, /\.study-cafe-empty-plus\s*\{[^}]*border-radius: 9px[^}]*background: var\(--room-button\)/);
assert.match(styleSource, /\.study-cafe-floating-menu-button\s*\{[^}]*min-width: 104px[^}]*border-radius: 12px[^}]*background: var\(--study-cafe-button\)/);
assert.match(styleSource, /\.study-cafe-countdown-number\s*\{[^}]*border-radius: 14px/);
assert.match(styleSource, /\.study-cafe-room \.study-cafe-my-seat-release-button,[\s\S]*?\.study-cafe-room \.study-cafe-my-seat-fullscreen-button\s*\{[^}]*background: var\(--room-button\)[^}]*color: #fff/);
assert.match(styleSource, /\.study-cafe-seat-name\s*\{[^}]*background: #315b68[^}]*color: #ffffff/);
assert.match(styleSource, /\.study-cafe-seat-name em\s*\{[^}]*color: #d8e8ec/);
assert.match(styleSource, /\.study-cafe-member-time\s*\{[^}]*background: color-mix\(in srgb, var\(--room-accent\) 24%, white\)[^}]*color: #12374a/);
assert.match(appSource, /normalizedSeat <= STUDY_CAFE_ROOM_SIZE[\s\S]*?STUDY_CAFE_RANKING_ROOM_INDEX[\s\S]*?: 1/);
assert.match(appSource, /room\.endSeat - room\.startSeat \+ 1/);
assert.match(appSource, /Array\.from\(\{ length: STUDY_CAFE_SEAT_COUNT \}/);
assert.match(appSource, /function renderStudyCafeRoomTabs\(student\)/);
assert.match(appSource, /function openStudyCafeRankingGuideModal\(\)/);
assert.match(appSource, /data-study-cafe-ranking-help/);
assert.match(appSource, /title: "랭킹룸 안내"/);
assert.doesNotMatch(appSource, /textContent: "\? 랭킹룸 안내"/);
assert.match(appSource, /오늘 누적된 순공시간이 긴 순서대로/);
assert.match(appSource, /순위는 15초마다 갱신/);
assert.match(appSource, /공부 중 이동해도 타이머는 유지됩니다/);
assert.match(styleSource, /\.study-cafe-ranking-help-button/);
assert.match(styleSource, /\.study-cafe-ranking-guide-list/);
assert.match(appSource, /function selectStudyCafeRoom\(roomIndex, student\)/);
assert.match(appSource, /function renderStudyCafeRoomSeatNodes\(roomIndex, student, options = \{\}\)/);
assert.match(appSource, /function getStudyCafeRankingRoomEntries\(student, options = \{\}\)/);
assert.match(
  appSource,
  /occupied\.sort\(\(a, b\) =>\s*b\.seconds - a\.seconds \|\| a\.physicalSeatNumber - b\.physicalSeatNumber/
);
assert.match(appSource, /return \[\.\.\.ranked, \.\.\.empty\]/);
assert.match(appSource, /function getStudyCafeProspectiveRankingRoomRank\(seatNumber, student = getAuthedStudent\(\)\)/);
assert.match(appSource, /function renderStudyCafeFirstUseGuide\(roomIndex\)/);
assert.match(appSource, /className: "study-cafe-first-use-guide"/);
assert.match(appSource, /function hasUsedStudyCafe\(student = getAuthedStudent\(\)\)/);
assert.match(appSource, /function hasUsedStudyCafeRankingRoom\(student = getAuthedStudent\(\)\)/);
assert.match(appSource, /markStudyCafeRankingRoomAsUsed\(\)/);
assert.match(appSource, /오늘 순공시간 순으로 좌석과 순위가 자동으로 바뀌는 방이에요/);
assert.doesNotMatch(appSource, /className: "study-cafe-ranking-room-guide"/);
assert.match(appSource, /function ensureStudyCafeRankingRoomRefresh\(\)/);
assert.match(appSource, /function refreshStudyCafeRankingRoomView\(\)/);
assert.match(appSource, /"data-study-cafe-physical-seat-number": String\(seatNumber\)/);
assert.match(appSource, /rankingRoom\s*\? occupant \? String\(rank\) : ""/);
assert.doesNotMatch(appSource, /study-cafe-ranking-entry-label/);
assert.match(appSource, /className: `study-cafe-rank-change/);
assert.match(appSource, /studying: occupant\.status === "studying"/);
assert.match(styleSource, /\.study-cafe-seat\.ranking-seat\.rank-1 \.study-cafe-seat-number/);
assert.match(styleSource, /\.study-cafe-rank-change\.up/);
assert.match(styleSource, /\.study-cafe-seat-visual\.is-idle/);
assert.match(appSource, /className: "study-cafe-seat-name"/);
assert.match(appSource, /function openStudyCafeMemberModal\(occupant, seatNumber, options = \{\}\)/);
assert.match(appSource, /className: "study-cafe-member-modal"/);
assert.match(appSource, /className: `study-cafe-member-avatar-stage/);
assert.match(appSource, /className: "study-cafe-member-seat-scene"/);
assert.match(
  appSource,
  /renderStudyCafeSeatedVisual\(occupant\.tone \|\| "navy", isMine, \{[\s\S]*?className: "study-cafe-member-seat-scene"/
);
assert.doesNotMatch(appSource, /className: "study-cafe-chair"/);
  assert.doesNotMatch(styleSource, /\.study-cafe-chair\s*\{/);
assert.doesNotMatch(styleSource, /\.study-cafe-member-seat-scene \.study-cafe-avatar/);
assert.match(styleSource, /\.study-cafe-member-info-list/);
assert.match(appSource, /const isPausedSeat = occupant\?\.status === "paused"/);
assert.match(appSource, /className: "study-cafe-seat-pause-icon"/);
assert.match(
  appSource,
  /studyCafePreviewState\.selectedSeatId = seatId;\s*closeInfoModal\(\);\s*renderStudyCafeStateUpdate\(\);/
);
assert.match(appSource, /ariaLabel: "일시정지"/);
assert.match(appSource, /el\("strong", \{\}, occupant\.name\)/);
assert.doesNotMatch(appSource, /el\("em", \{\}, occupant\.track\)/);
assert.match(appSource, /el\("span", \{\}, occupant\.fullTrack \|\| occupant\.track \|\| "직렬 미등록"\)/);
assert.match(appSource, /track: summarizeStudyCafeTrack\(student\?\.track\)/);
assert.match(appSource, /fullTrack: student\?\.track \|\| "온라인 수강"/);
assert.match(appSource, /function summarizeStudyCafeTrack\(value\)/);
assert.match(appSource, /\[\/해상교통관제\\\(VTS\\\)\/, "VTS"\]/);
assert.match(appSource, /\[\/해양오염방제\\s\*환경\/, "방제·환경"\]/);
assert.match(styleSource, /\.study-cafe-seat-name\s*\{[^}]*right: 4px/);
assert.doesNotMatch(styleSource, /\.study-cafe-seat-name\s*\{[^}]*left: 50%/);
assert.doesNotMatch(appSource, /label: "창가/);
assert.doesNotMatch(appSource, /label: "집중/);
assert.doesNotMatch(appSource, /label: "테이블/);
assert.doesNotMatch(appSource, /label: "조용한 자리/);
assert.match(styleSource, /\.study-cafe-seat-number/);
assert.match(styleSource, /\.study-cafe-avatar-arm/);
assert.match(
  styleSource,
  /\.study-cafe-avatar-arm\s*\{[^}]*top: 40px[^}]*width: 8px[^}]*height: 14px/
);
assert.match(styleSource, /\.study-cafe-avatar\s*\{[^}]*top: 46px/);
assert.match(styleSource, /\.study-cafe-avatar\s*\{[^}]*z-index: 5/);
assert.match(appSource, /function renderStudyCafeWritingArms\(\)/);
assert.match(appSource, /includeArms: false/);
assert.match(appSource, /const showWritingArms = options\.showWritingArms !== false/);
assert.match(styleSource, /\.study-cafe-writing-arms\s*\{[^}]*z-index: 7/);
assert.match(styleSource, /\.study-cafe-seat-visual\.is-idle \.study-cafe-avatar-arm\s*\{[^}]*animation: none/);
assert.doesNotMatch(styleSource, /\.study-cafe-desk::before/);
assert.doesNotMatch(styleSource, /\.study-cafe-desk::after/);
assert.match(styleSource, /@keyframes study-cafe-writing-left/);
assert.match(styleSource, /@keyframes study-cafe-writing-right/);
assert.match(
  styleSource,
  /@keyframes study-cafe-writing-left\s*\{[\s\S]*?rotate\(-16deg\)[\s\S]*?rotate\(-11deg\)/
);
assert.match(
  styleSource,
  /@keyframes study-cafe-writing-right\s*\{[\s\S]*?rotate\(16deg\)[\s\S]*?rotate\(11deg\)/
);
assert.match(styleSource, /@keyframes study-cafe-head-nod/);
assert.match(styleSource, /@keyframes study-cafe-body-breathe/);
assert.match(styleSource, /@keyframes study-cafe-book-page/);
assert.match(styleSource, /@keyframes study-cafe-cup-steam/);
assert.match(styleSource, /\.study-cafe-member-time/);
assert.match(styleSource, /\.study-cafe-seat-pause-icon::before/);
assert.match(styleSource, /\.study-cafe-seat-pause-icon::after/);
assert.match(styleSource, /\.study-ranking-podium/);
assert.match(styleSource, /\.study-timer-total-card/);
assert.match(styleSource, /\.study-timer-mode-tabs/);
assert.match(styleSource, /\.study-timer-stats-periods/);
assert.match(styleSource, /\.study-timer-weekly-bars/);
assert.match(styleSource, /\.study-timer-monthly-calendar/);
assert.match(styleSource, /\.study-timer-stats-summary-grid/);
assert.match(styleSource, /\.study-timer-subject-stats-list/);
assert.match(styleSource, /\.study-timer-fullscreen-button/);
assert.match(styleSource, /\.study-timer-fullscreen\s*\{/);
assert.match(styleSource, /\.study-timer-fullscreen-clock/);
assert.match(styleSource, /\.study-timer-fullscreen-actions/);
assert.match(
  appSource,
  /document\.documentElement\.classList\.toggle\("study-timer-fullscreen-mode", studyTimerFullscreenMode\)/,
  "the fullscreen state should also be applied to the root element"
);
assert.match(
  styleSource,
  /html\.study-timer-fullscreen-mode\s*\{[^}]*scrollbar-gutter: auto[^}]*background: #071d31[^}]*color-scheme: dark/,
  "fullscreen should extend its navy surface through the scrollbar gutter"
);
assert.match(
  styleSource,
  /\.study-timer-fullscreen\s*\{[^}]*linear-gradient\(160deg, #071d31 0%, #0a2942 58%, #0c3552 100%\)[^}]*color: #f2f8fc/,
  "fullscreen should use the navy focus surface"
);
assert.match(styleSource, /\.study-timer-fullscreen-clock\s*\{[^}]*color: #f8fcff[^}]*text-shadow:/);
assert.match(styleSource, /\.study-timer-fullscreen-actions \.btn\.secondary\s*\{[^}]*background: rgba\(255, 255, 255, 0\.1\)[^}]*color: #f1f8fc/);
assert.match(styleSource, /\.study-timer-fullscreen-total\s*\{[^}]*background: rgba\(255, 255, 255, 0\.08\)/);
assert.match(
  styleSource,
  /body\.study-timer-fullscreen-mode \.student-study-timer-page\s*\{[^}]*animation: none[^}]*transform: none/
);
assert.match(styleSource, /\.study-subject-timer-row\.active/);
assert.match(styleSource, /\.study-subject-edit-button/);
assert.match(styleSource, /\.study-subject-edit-modal/);
assert.match(styleSource, /\.study-subject-edit-row/);
assert.doesNotMatch(styleSource, /\.study-cafe-entry-card/);
assert.doesNotMatch(styleSource, /\.study-cafe-leave-button/);
assert.match(styleSource, /\.study-cafe-my-seat-idle-buttons/);
assert.match(styleSource, /\.study-cafe-my-seat-release-button/);
assert.doesNotMatch(
  styleSource,
  /\.study-cafe-my-seat-idle-buttons\s*\{[^}]*padding-right/
);
assert.match(styleSource, /\.study-cafe-footer-menu/);
assert.match(styleSource, /\.footer-icon-study-todo::after\s*\{[^}]*transform: rotate\(-45deg\)/);
assert.match(styleSource, /\.footer-icon-study-cafe::after\s*\{[^}]*linear-gradient/);
assert.match(styleSource, /\.footer-icon-study-ranking::before\s*\{[^}]*border-radius: 2px 2px 8px 8px/);
assert.match(styleSource, /\.footer-icon-study-timer::before\s*\{[^}]*border-radius: 50%/);
assert.match(styleSource, /\.footer-icon-study-character::after\s*\{[^}]*linear-gradient/);
assert.doesNotMatch(styleSource, /\.footer-icon-study-ranking::before\s*\{[^}]*clip-path/);
assert.doesNotMatch(styleSource, /\.footer-icon-study-ranking::after\s*\{\s*content: "1"/);
assert.match(styleSource, /\.study-cafe-footer-menu button\.active::after/);
assert.match(
  styleSource,
  /\.study-cafe-footer-menu::before\s*\{[^}]*width: calc\(25% - 6\.5px\)[^}]*transform 220ms/s
);
assert.doesNotMatch(styleSource, /\.study-cafe-footer-menu\[data-active-index="4"\]::before/);
assert.doesNotMatch(styleSource, /\.study-cafe-footer-menu\[data-active-index="5"\]::before/);
assert.match(styleSource, /@keyframes student-study-route-enter/);
assert.match(styleSource, /html\s*\{[^}]*scrollbar-gutter: stable/);
assert.doesNotMatch(
  styleSource,
  /\.study-cafe-footer-menu (?:button|a)\.active \.footer-icon\s*\{[^}]*translateY/
);
assert.match(styleSource, /transform: translateX\(-50%\) scaleX\(1\)/);
assert.doesNotMatch(styleSource, /@keyframes study-footer-tab-pop/);
assert.doesNotMatch(
  styleSource,
  /\.student-footer-menu button:active,[^}]*transform: translateY\(1px\)/
);
assert.match(
  styleSource,
  /\.student-footer-menu\s*\{[^}]*will-change: opacity, transform[^}]*opacity 160ms cubic-bezier\(0\.22, 1, 0\.36, 1\)[^}]*transform 240ms cubic-bezier\(0\.22, 1, 0\.36, 1\)[^}]*visibility 0s linear 240ms/
);
assert.doesNotMatch(styleSource, /transition-delay: 0s, 220ms/);
assert.match(
  styleSource,
  /body\.student-study-mode \.study-cafe-footer-menu\s*\{[^}]*opacity: 1[^}]*transition-delay: 0s, 0s, 0s/
);
assert.match(
  styleSource,
  /body\.student-study-mode \.normal-student-footer\s*\{[^}]*translateX\(calc\(-50% - 28px\)\)/
);
assert.match(
  styleSource,
  /\.study-cafe-footer-menu\s*\{[^}]*translateX\(calc\(-50% \+ 28px\)\)/
);
assert.match(
  styleSource,
  /body\.student-study-mode \.study-cafe-footer-menu\s*\{[^}]*grid-template-columns: repeat\(4/
);
assert.doesNotMatch(styleSource, /\[data-route="study-cafe"\]\s*\{[^}]*transform: translateX/);
assert.match(styleSource, /\.study-character-option-grid/);
assert.match(styleSource, /\.study-character-name-edit-button/);
assert.match(styleSource, /\.study-character-status-message/);
assert.match(styleSource, /\.study-character-status-empty-button/);
assert.match(styleSource, /\.study-character-status-input/);
assert.match(styleSource, /\.info-modal-panel\.study-character-status-modal > \.btn\.secondary:last-child\s*\{[^}]*display: none/);
assert.match(styleSource, /\.study-cafe-member-status-message/);
assert.match(
  styleSource,
  /\.study-character-preview-avatar\s*\{[^}]*width: 100%[^}]*height: auto[^}]*min-height: 210px[^}]*place-items: center[^}]*padding-top: 0/
);
assert.match(styleSource, /\.study-character-preview-avatar\.has-status-message\s*\{[^}]*height: auto[^}]*min-height: 238px[^}]*padding-top: 0/);
assert.match(styleSource, /\.study-character-status-message::after\s*\{[^}]*rotate\(45deg\)/);
assert.match(styleSource, /\.study-cafe-member-avatar-stage\s*\{[^}]*min-height: 210px/);
assert.match(styleSource, /\.study-cafe-member-avatar-stage\.has-status-message\s*\{[^}]*min-height: 238px/);
assert.match(styleSource, /\.study-cafe-member-status-message::after\s*\{[^}]*rotate\(45deg\)/);
assert.match(
  appSource,
  /function renderStudentStudyCharacter\(\)[\s\S]*?study-character-preview-avatar study-cafe-member-avatar-stage[\s\S]*?renderStudyCafeSeatedVisual\(studyCafePreviewState\.avatarTone \|\| "navy", true,[\s\S]*?className: "study-cafe-member-seat-scene"/
);
assert.match(appSource, /className: "study-character-seat-detail-button"[\s\S]*?ariaLabel: "내 좌석 상세 보기"[\s\S]*?openMyStudyCafeSeatDetail\(student\)/);
assert.match(styleSource, /\.study-character-seat-detail-button\s*\{[^}]*position: absolute[^}]*inset: 0[^}]*width: 100%[^}]*height: 100%/);
assert.doesNotMatch(styleSource, /study-character-preview-scene/);
assert.match(styleSource, /\.study-cafe-my-seat-character \.study-cafe-desk-cosmetics \.study-cafe-cosmetic\s*\{[^}]*scale\(0\.68\)/);
assert.match(indexSource, /app\.js\?v=[^"\s]+/);
assert.match(
  appSource,
  /renderStudyCafeSeatedVisual\(occupant\.tone \|\| "blue", isMine, \{/
);
assert.match(styleSource, /\.study-character-nickname-modal-content/);
assert.match(styleSource, /\.study-character-nickname-input/);
assert.match(appSource, /className: "study-character-nickname-feedback"/);
assert.match(appSource, /feedback\.scrollIntoView\(\{ block: "nearest" \}\)/);
assert.match(appSource, /mutateStudyCafeRemote\("save_profile",[\s\S]*?\{ notify: false \}\)/);
assert.match(styleSource, /\.study-character-nickname-modal\s*\{[^}]*max-height: calc\(100dvh - 36px\)[^}]*overflow-y: auto/);
assert.match(styleSource, /\.study-character-nickname-feedback/);
assert.doesNotMatch(styleSource, /\.study-character-nickname-card/);
assert.doesNotMatch(styleSource, /@keyframes study-view-enter/);
assert.doesNotMatch(
  styleSource,
  /body\.student-study-mode \.student-study-cafe-page\s*\{[^}]*animation/
);
assert.match(styleSource, /white-space: nowrap/);
assert.match(styleSource, /\.study-ranking-row\.mine/);
assert.match(styleSource, /\.study-cafe-room-toolbar/);
assert.doesNotMatch(styleSource, /\.study-cafe-room-links/);
assert.doesNotMatch(styleSource, /\.study-timer-header-button/);
assert.doesNotMatch(styleSource, /\.study-ranking-header-button/);
assert.doesNotMatch(styleSource, /\.study-cafe-page-head/);
assert.doesNotMatch(styleSource, /\.study-ranking-teaser/);
assert.doesNotMatch(styleSource, /\.study-cafe-room-wall/);
assert.doesNotMatch(appSource, /study-cafe-lounge/);
assert.doesNotMatch(styleSource, /\.study-cafe-lounge/);
assert.match(styleSource, /@media \(prefers-reduced-motion: reduce\)/);

console.log("study cafe UI tests passed");
