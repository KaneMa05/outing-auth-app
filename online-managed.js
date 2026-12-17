// 온라인 관리반 학생 화면: 홈(오늘 마감·오늘의 공부)과 과제 탭(주간평가·오답노트·주간 체력).
// config.js의 onlineManagedTasksEnabled가 켜진 배포(테스트 주소)에서만 동작한다.
// 인터넷 수강생은 이 파일의 마이 탭 목록 구성만 함께 쓴다.
const OM_OVERVIEW_MAX_AGE_MS = 60 * 1000;
const omState = {
  loading: false,
  data: null,
  error: "",
  loadedAt: 0,
  studentId: "",
  view: "list",
  taskId: "",
  photos: [],
  uploading: false,
  confirmed: false,
  counts: {},
  cafeUploaded: false,
  submitting: false,
};

function isOnlineManagedTasksEnabled() {
  if (window.OUTING_APP_CONFIG?.onlineManagedTasksEnabled === true) return true;
  // 로컬 미리보기에서만 주소로 켤 수 있다.
  return typeof isLocalStudentPreview === "function" && isLocalStudentPreview()
    && new URLSearchParams(location.search).get("onlineManagedTasks") === "1";
}

// 전역 스위치가 켜진 배포에서는 19기부터, 꺼진 배포에서는 테스트 학번만 과제 기능이 보인다.
function isOnlineManagedTasksStudent(student = getAuthedStudent()) {
  if (!student || getStudentCategory(student) !== "online_managed") return false;
  if (isOnlineManagedTasksEnabled() && window.OnlineManagedRules?.isOpenCohort(student)) return true;
  return Boolean(window.OnlineManagedRules?.isTestStudentId(student.id));
}

function renderOnlineManagedCafeBadge(member, ranking = false) {
  if (member?.isMine !== true || !isOnlineManagedTasksStudent()) return null;
  return ranking
    ? el("span", { className: "om-cafe-badge om-cafe-ranking-badge", title: "온라인 관리반" }, "온관반")
    : el("span", { className: "om-cafe-seat-badge", role: "img", ariaLabel: "온라인 관리반", title: "온라인 관리반" });
}

function omNow() {
  const fake = typeof isLocalStudentPreview === "function" && isLocalStudentPreview()
    ? new URLSearchParams(location.search).get("omNow") : "";
  const parsed = fake ? new Date(fake) : null;
  return parsed && Number.isFinite(parsed.getTime()) ? parsed : new Date();
}

function omIsLocalMock() {
  return !window.OUTING_APP_CONFIG?.supabaseUrl;
}

async function omRequest(action, payload = {}) {
  const student = getAuthedStudent();
  const profile = getStudentProfile(student?.id);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), action === "upload-photo" ? 30000 : 12000);
  try {
    const response = await fetch("/api/online-managed", {
      method: "POST",
      credentials: "same-origin",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        ...payload,
        studentId: student?.id,
        deviceToken: profile?.deviceToken,
        client: { displayMode: isStandaloneStudentApp() ? "standalone" : "browser", userAgent: navigator.userAgent || "" },
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) throw Object.assign(new Error(data.error || "request_failed"), { status: response.status });
    return data;
  } finally {
    window.clearTimeout(timeout);
  }
}

// 백엔드 없이 화면을 확인하는 로컬 미리보기용 데이터.
function omBuildMockOverview(student) {
  const now = omNow();
  const config = OnlineManagedRules.normalizeConfig({
    startDate: "2026-12-28",
    fitnessTargets: { 3: { pushup: 50, situp: 55, squat: 50 }, 2: { pushup: 45, situp: 50, squat: 45 } },
  });
  const tasks = OnlineManagedRules.buildTaskPlan(config).map((task, index) => ({ ...task, id: `mock-${index}`, is_active: true, exam_id: task.kind === "weekly_exam" ? `mock-exam-${task.week_number}` : null }));
  const saved = omState.mockSubmissions || (omState.mockSubmissions = []);
  return {
    ok: true,
    now: now.toISOString(),
    config: { startDate: config.startDate, weekCount: config.weekCount, consultThreshold: config.consultThreshold, fitnessItems: config.fitnessItems },
    tasks,
    submissions: saved,
    examStatus: omState.mockExamStatus || {},
    penalties: { total: 1, recent: [{ id: "p1", points: 1, reason: "1주차 주간 체력 과제 미제출 (자동)", created_at: now.toISOString(), source: "auto" }] },
    studyCheck: omState.mockStudyCheck || {},
    studyTime: { date: omStudyDateKey(), todaySeconds: 12000, weekSeconds: 67200 },
    studyGoal: omState.mockStudyGoal || null,
    exemptions: omState.mockExemptions || [],
    today: OnlineManagedRules.kstDateKey(now),
  };
}

// 마지막으로 받은 과제 정보를 이 기기에 남겨 두고, 앱을 열면 먼저 보여 준 뒤 새로 받아 바꾼다(홈이 늦게 뜨지 않게).
const OM_OVERVIEW_CACHE_KEY = "ronpark_om_overview_v1";
const OM_OVERVIEW_CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

function omReadOverviewCache(studentId) {
  try {
    const saved = JSON.parse(localStorage.getItem(OM_OVERVIEW_CACHE_KEY) || "null");
    if (!saved || saved.studentId !== studentId || !saved.data?.ok) return null;
    if (!(Date.now() - Number(saved.savedAt) < OM_OVERVIEW_CACHE_MAX_AGE_MS)) return null;
    // 날짜가 바뀌었으면 어제의 공부 체크를 오늘 것으로 보이지 않게 비운다.
    if (saved.data.today !== OnlineManagedRules.kstDateKey(omNow())) return { ...saved.data, studyCheck: {}, studyTime: null };
    return saved.data;
  } catch {
    return null;
  }
}

function omWriteOverviewCache(studentId, data) {
  try {
    localStorage.setItem(OM_OVERVIEW_CACHE_KEY, JSON.stringify({ studentId, savedAt: Date.now(), data }));
  } catch {
    // 저장 공간이 없으면 캐시 없이 동작한다.
  }
}

function ensureOnlineManagedOverview(options = {}) {
  const student = getAuthedStudent();
  if (!isOnlineManagedTasksStudent(student)) return;
  if (omState.studentId !== student.id) {
    Object.assign(omState, { data: null, error: "", loadedAt: 0, studentId: student.id, view: "list", taskId: "" });
    const cached = omIsLocalMock() ? null : omReadOverviewCache(student.id);
    if (cached) {
      // 저장해 둔 정보로 바로 그린다. loadedAt은 0으로 두어 곧바로 새로 받는다.
      omState.data = cached;
      omStudySave.confirmed = { ...(cached.studyCheck || {}) };
    }
  }
  const fresh = omState.data && Date.now() - omState.loadedAt < OM_OVERVIEW_MAX_AGE_MS;
  if (omState.loading || (fresh && !options.force)) return;
  omState.loading = true;
  const studyVersion = omStudySave.version;
  const goalBefore = omState.data?.studyGoal;
  const request = omIsLocalMock() ? Promise.resolve(omBuildMockOverview(student)) : omRequest("overview");
  request
    .then((data) => {
      if (getAuthedStudent()?.id !== student.id) return;
      // 요청을 보낸 뒤 체크를 바꿨거나 저장 중이면, 응답에 담긴 예전 체크 상태로 화면을 되돌리지 않는다.
      if (omState.data && (omStudyCheckDirty() || omStudySave.version !== studyVersion)) data.studyCheck = omState.data.studyCheck;
      else omStudySave.confirmed = { ...(data.studyCheck || {}) };
      // 요청을 보낸 뒤 저장한 목표를 응답의 예전 목표로 되돌리지 않는다.
      if (omState.data && omState.data.studyGoal !== goalBefore) data.studyGoal = omState.data.studyGoal;
      omState.data = data;
      omState.error = "";
      omState.loadedAt = Date.now();
      omState.reportCache = {};
      if (!omIsLocalMock()) omWriteOverviewCache(student.id, data);
    })
    .catch((error) => {
      omState.error = error.message === "online_managed_only" ? "온라인 관리반 학생만 이용할 수 있어요." : "과제 정보를 불러오지 못했어요.";
    })
    .finally(() => {
      omState.loading = false;
      if (["home", "online-tasks", "mypage", "notifications"].includes(currentRoute)) render();
      else if (currentRoute === "study-cafe" && typeof updateStudyCafe3dClock === "function") updateStudyCafe3dClock();
    });
}

function omTaskStatus(task, data = omState.data) {
  const now = new Date(data?.now ? Math.max(new Date(data.now).getTime(), omNow().getTime()) : omNow().getTime());
  const opens = new Date(task.opens_at);
  const due = new Date(task.due_at);
  if (OnlineManagedRules.exemptionFor(task, getAuthedStudent()?.id, data?.exemptions)?.status === 'approved') return { key: 'excused' };
  // 시험이 아직 연결되지 않은 주간평가는 답안을 낼 수 없고 자동 벌점도 없다. 마감 뒤에는 목록에서 뺀다.
  if (task.kind === "weekly_exam" && !task.exam_id) return { key: now > due ? "unlinked-closed" : now < opens ? "upcoming" : "unlinked" };
  if (task.kind === "weekly_exam") {
    const exam = task.exam_id ? data?.examStatus?.[task.exam_id] : null;
    if (exam?.submittedAt) return { key: new Date(exam.submittedAt) > due ? "late" : "done", at: exam.submittedAt };
  } else {
    const submission = (data?.submissions || []).find((row) => row.task_id === task.id);
    if (submission?.review_status === "returned") return { key: "returned", at: submission.submitted_at, submission };
    if (submission) return { key: submission.is_late ? "late" : "done", at: submission.submitted_at, submission };
  }
  if (now < opens) return { key: "upcoming" };
  if (task.kind === 'daily_fitness' ? now >= due : now > due) return { key: "missed" };
  return { key: "open" };
}

function omCurrentWeek(data = omState.data) {
  if (!data) return 0;
  const config = { startDate: data.config.startDate };
  return OnlineManagedRules.weekOfDate(config, OnlineManagedRules.kstDateKey(omNow()));
}

function omTasksForWeek(week, data = omState.data) {
  return (data?.tasks || []).filter((task) => task.week_number === week);
}

function omTaskLabel(task) {
  if (task.kind === "weekly_exam") return task.title.replace(" 주간평가", " 주간평가 답안");
  // 시안: 이번 주 주간 체력은 주차 없이 '주간 체력 과제'로 보여준다.
  if (task.kind === "weekly_fitness" && task.week_number === omCurrentWeek()) return "주간 체력 과제";
  return task.title;
}

function omDueText(task) {
  const R = OnlineManagedRules;
  const dueKey = task.task_date || R.kstDateKey(task.due_at);
  if (task.kind === 'daily_fitness') return `${dueKey === R.kstDateKey(omNow()) ? '오늘' : dueKey.slice(5).replace('-', '/')} 자정 마감`;
  const today = R.kstDateKey(omNow());
  const time = R.formatKstDateTime(task.due_at, { timeOnly: true });
  if (dueKey === today) return `오늘 ${time} 마감`;
  const dow = R.DOW_LABELS[R.kstWeekday(dueKey)];
  return `${dow}요일 ${time} 마감`;
}

function renderOnlineManagedHome(student) {
  ensureOnlineManagedOverview();
  const data = omState.data;
  const week = omCurrentWeek(data);
  const weekTasks = omTasksForWeek(week, data).map((task) => ({ task, status: omTaskStatus(task, data).key }));
  const pending = weekTasks.filter(({ status }) => ["open", "returned"].includes(status)).map(({ task }) => task);
  const todayKey = OnlineManagedRules.kstDateKey(omNow());
  const todayDue = pending
    .filter((task) => (task.task_date || OnlineManagedRules.kstDateKey(task.due_at)) === todayKey)
    .sort((a, b) => new Date(a.due_at) - new Date(b.due_at))[0];
  // 시안: 홈은 '오늘 마감' 하나와 오늘의 공부만. 알림은 상단 종, 나머지는 과제 탭.
  const submitted = weekTasks.filter(({ status }) => ["done", "late"].includes(status));
  const todayDone = submitted.map(({ task }) => task)
    .filter((task) => (task.task_date || OnlineManagedRules.kstDateKey(task.due_at)) === todayKey);
  const allSubmitted = submitted.length > 0 && weekTasks.every(({ status }) =>
    ["done", "late", "excused", "unlinked-closed"].includes(status));
  const toast = omState.homeToast && Date.now() < omState.homeToast.until ? omState.homeToast.text : "";
  return el("div", { className: "grid student-view student-home om-home" }, [
    omSyncHeaderBell(),
    toast ? el("div", { className: "om-toast", role: "status" }, toast) : null,
    data && week === 1 ? renderOmWeekOneCard(data) : null,
    !data && omState.error ? omErrorCard() : null,
    !data && !omState.error ? el("section", { className: "om-card om-skeleton", ariaLabel: "과제 정보를 불러오는 중" }, [el("span"), el("span"), el("span")]) : null,
    data && todayDue ? renderOmTodayDueCard(todayDue) : null,
    data && !todayDue && todayDone.length ? renderOmTodayDoneCard(todayDone) : null,
    isOnlineManagedStudyCafeEnabled() ? renderStudyCafeHomeCard(student) : null,
    data ? renderOmStudyTime(data) : null,
    data ? renderOmStudyChecklist(student, data) : null,
    data ? renderOmWeekRemaining(pending, todayDue, allSubmitted) : null,
  ]);
}

// 시안: 1주차 홈 안내(적응 주간, 첫 주간평가 마감).
function renderOmWeekOneCard(data) {
  const R = OnlineManagedRules;
  const firstExam = (data.tasks || []).filter((task) => task.kind === "weekly_exam").sort((a, b) => new Date(a.due_at) - new Date(b.due_at))[0];
  return el("section", { className: "om-card om-week-one", ariaLabel: "1주차 안내" }, [
    el("span", { className: "om-week-one-kicker" }, "온라인 관리반 1주차"),
    el("strong", {}, "이번 주는 적응 주간이에요"),
    el("p", {}, [
      "주간평가와 오답노트는 다음 주부터 시작해요.",
      firstExam ? el("br") : null,
      firstExam ? `첫 주간평가: ${omDateLabel(R.kstDateKey(firstExam.due_at))} ${R.formatKstDateTime(firstExam.due_at, { timeOnly: true })} 마감` : null,
    ]),
  ]);
}

// 시안: 오늘 마감을 모두 냈을 때의 완료 카드.
function renderOmTodayDoneCard(tasks) {
  const latest = [...tasks].sort((a, b) => String(omTaskStatus(b).at || "").localeCompare(String(omTaskStatus(a).at || "")))[0];
  const status = omTaskStatus(latest);
  return el("section", { className: "om-card om-today-done", ariaLabel: "오늘 마감 완료" }, [
    el("span", { className: "om-today-done-mark", ariaHidden: "true" }, "✓"),
    el("div", {}, [
      el("strong", {}, "오늘 마감 과제 완료"),
      el("p", { className: "om-muted" }, `${omTaskLabel(latest)} · ${OnlineManagedRules.formatKstDateTime(status.at, { timeOnly: true })} 제출${tasks.length > 1 ? ` 외 ${tasks.length - 1}개` : ""}`),
    ]),
  ]);
}

// 시안의 상단 헤더는 앱 공통 상단(.sidebar의 '론박스터디 · 관리반 학생 전용')이다. 같은 헤더를 화면 안에 또 그리지 않고,
// 과제 기능이 켜진 온관반 학생과 오프라인반 학생에게만 그 오른쪽에 알림 종을 붙인다(CSS가 이 모드에서만 보이게 한다).
function omSyncHeaderBell() {
  const brand = document.querySelector(".sidebar .brand");
  if (!brand) return null;
  let bell = brand.querySelector(".om-brand-bell");
  if (!bell) {
    bell = button("", "om-bell om-brand-bell", "button", omOpenNotificationsPage, [
      el("span", { className: "om-bell-icon", ariaHidden: "true" }),
      el("span", { className: "om-bell-dot", ariaHidden: "true" }),
    ]);
    brand.append(el("span", { className: "om-brand-dday" }), bell);
  }
  // 디데이는 종 왼쪽에 작게. 과제 기능이 없는 온관반은 홈에 D-day 카드가 따로 있어 숨긴다.
  const dday = getAdminStudentDday();
  const ddayChip = brand.querySelector(".om-brand-dday");
  const tasksStudent = isOnlineManagedTasksStudent();
  ddayChip.hidden = !tasksStudent && getStudentCategory(getAuthedStudent()) !== "offline";
  ddayChip.textContent = formatDday(dday.date);
  ddayChip.title = `${dday.label} ${formatExamDate(dday.date)}`;
  // 빨간 점은 알림 화면에서 아직 보지 않은 과제 알림이나 읽지 않은 받은 알림이 있을 때만 보인다.
  const unseen = (tasksStudent && omState.data ? omUnseenNotices(omNotices(omState.data)).length : 0) + omUnreadInboxCount();
  bell.querySelector(".om-bell-dot").hidden = !unseen;
  bell.setAttribute("aria-label", unseen ? `새 알림 ${unseen}건` : "알림");
  return null;
}

// 앱 공통 받은 알림(관리자 안내 등) 중 읽지 않은 수. 앱이 불러온 목록만 센다.
function omUnreadInboxCount() {
  const student = getAuthedStudent();
  if (typeof studentNotificationInboxState === "undefined" || typeof getReadStudentNotificationIds !== "function") return 0;
  if (studentNotificationInboxState.studentId !== String(student?.id || "")) return 0;
  const read = getReadStudentNotificationIds(student.id);
  return (studentNotificationInboxState.messages || []).filter((message) => !read.has(String(message.id))).length;
}

// 알림은 과제 탭 안이 아니라 앱의 알림 화면(notifications 경로)으로 연다. 뒤로 가기는 연 곳으로 돌아간다.
function omOpenNotificationsPage() {
  if (currentRoute !== "notifications") omState.notifyBack = currentRoute || "home";
  navigate("notifications");
}

// 알림 읽음 기록(이 기기). 알림마다 내용으로 키를 만들어, 내용이 바뀌면(예: 누적 벌점 변경) 다시 새 알림이 된다.
const OM_SEEN_NOTICES_KEY = "ronpark_om_seen_notices_v1";
function omNoticeKey(notice) {
  return [notice.kind || "", notice.taskId || "", notice.title || "", notice.detail || ""].join("|");
}
function omSeenNoticeKeys() {
  try {
    const all = JSON.parse(localStorage.getItem(OM_SEEN_NOTICES_KEY) || "{}");
    return new Set(Array.isArray(all[getAuthedStudent()?.id]) ? all[getAuthedStudent()?.id] : []);
  } catch {
    return new Set();
  }
}
function omUnseenNotices(notices) {
  const seen = omSeenNoticeKeys();
  return notices.filter((notice) => !seen.has(omNoticeKey(notice)));
}
function omMarkNoticesSeen(notices) {
  const studentId = getAuthedStudent()?.id;
  if (!studentId) return;
  try {
    const all = JSON.parse(localStorage.getItem(OM_SEEN_NOTICES_KEY) || "{}");
    const keys = [...new Set([...notices.map(omNoticeKey), ...(Array.isArray(all[studentId]) ? all[studentId] : [])])].slice(0, 200);
    all[studentId] = keys;
    localStorage.setItem(OM_SEEN_NOTICES_KEY, JSON.stringify(all));
  } catch {
    // 저장소를 쓸 수 없으면 점이 계속 보일 수 있지만 기능은 그대로 동작한다.
  }
}

// 과제 탭 안의 화면 전환. back은 뒤로 가기가 돌아갈 곳: 과제 탭 안의 화면 이름이거나 앱 경로(home, mypage).
const OM_TASK_VIEWS = new Set(["list", "timetable", "exception", "exception-done", "records", "reports", "report"]);
function omGo(view, back = "list", extra = {}) {
  omState.backOf = { ...(omState.backOf || {}), [view]: back };
  Object.assign(omState, { view, back, ...extra });
  if (currentRoute !== "online-tasks") navigate("online-tasks");
  else render();
  window.scrollTo?.(0, 0);
}

function omGoBack() {
  const back = omState.backOf?.[omState.view] || omState.back || "list";
  omState.taskId = "";
  if (!OM_TASK_VIEWS.has(back)) {
    omState.view = "list";
    navigate(back);
    return;
  }
  omState.view = back;
  omState.back = omState.backOf?.[back] || "list";
  render();
  window.scrollTo?.(0, 0);
}

// 시안의 화면 머리글(‹ 뒤로 + 제목).
function renderOmPageHead(title) {
  const back = button("", "om-page-back", "button", omGoBack, [el("span", { ariaHidden: "true" }, "‹")]);
  back.setAttribute("aria-label", "뒤로");
  return el("div", { className: "om-page-head" }, [back, el("h2", {}, title)]);
}

function omNotices(data) {
  return OnlineManagedRules.buildNotices({ studentId: getAuthedStudent()?.id, data, now: omNow() });
}

function omErrorCard() {
  return el("section", { className: "om-card om-error" }, [
    el("strong", {}, omState.error),
    button("다시 불러오기", "btn secondary", "button", () => {
      omState.error = "";
      ensureOnlineManagedOverview({ force: true });
      render();
    }),
  ]);
}

function renderOmTodayDueCard(task) {
  const status = omTaskStatus(task);
  const remaining = OnlineManagedRules.remainingLabel(task.due_at, omNow());
  const copy = task.kind === "weekly_exam" ? "답안 입력" : task.kind === "wrong_note" ? "제출하기" : "입력하기";
  return el("section", { className: "om-card om-today" }, [
    el("div", { className: "om-row" }, [
      el("span", { className: "om-eyebrow" }, "오늘 마감"),
      remaining ? el("span", { className: "om-chip om-chip-warn" }, remaining) : null,
    ]),
    el("div", { className: "om-row om-today-action" }, [
      el("div", {}, [
        el("strong", { className: "om-today-title" }, status.key === "returned" ? `${omTaskLabel(task)} 다시 제출` : `${omTaskLabel(task)} 제출`),
        el("p", { className: "om-muted" }, task.kind === 'daily_fitness' ? '오늘 자정까지' : `${OnlineManagedRules.formatKstDateTime(task.due_at, { timeOnly: true })}까지`),
      ]),
      button(copy, "btn om-primary om-small om-next-action", "button", () => omOpenTask(task)),
    ]),
  ]);
}

function isOnlineManagedCurriculumPending() {
  return window.ONLINE_MANAGED_CURRICULUM?.confirmed === false;
}

// 커리큘럼 확정 전 안내. 과제 기능이 꺼진 온관반 홈(app.js)에서도 쓴다.
function renderOnlineManagedCurriculumPending() {
  return el("section", { className: "om-card om-curriculum-pending", ariaLabel: "커리큘럼 안내" }, [
    el("span", { className: "om-eyebrow" }, "커리큘럼"),
    el("strong", {}, "커리큘럼을 준비하고 있어요"),
    el("p", { className: "om-muted" }, "확정되면 앱에서 강의 시간표와 진도를 볼 수 있어요."),
  ]);
}

// 스터디카페의 하루는 새벽 4시에 바뀐다.
function omStudyDateKey() {
  return OnlineManagedRules.kstDateKey(new Date(omNow().getTime() - 4 * 60 * 60 * 1000));
}

function omStudyDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  return [minutes >= 60 ? `${Math.floor(minutes / 60)}시간` : "", minutes % 60 || minutes < 60 ? `${minutes % 60}분` : ""].filter(Boolean).join(" ");
}

function omStudyTimeBar(label, seconds, goal) {
  const done = goal && seconds >= goal;
  const text = goal ? `${omStudyDuration(seconds)} / ${omStudyDuration(goal)}` : omStudyDuration(seconds);
  return el("div", { className: "om-study-time-row" }, [
    el("div", { className: "om-row" }, [el("strong", {}, label), el("span", { className: "om-count" }, `${done ? "✓ " : ""}${text}`)]),
    goal ? el("progress", { max: goal, value: Math.min(seconds, goal), ariaLabel: `${label} ${text}` }) : null,
  ]);
}

// 순공 챌린지 카드: 스터디카페 기록으로만 채워진다. 목표를 정하기 전에는 공지 기준(평일 5시간, 주간 30시간)을 보여 준다.
function renderOmStudyTime(data) {
  // 관리자가 온관반 스터디카페를 닫아 두면 채울 수 없는 목표라 숨긴다.
  if (!isOnlineManagedStudyCafeEnabled()) return null;
  const time = data.studyTime;
  // 어제 받은 기록을 오늘 것으로 보이지 않게 한다.
  if (!time || time.date !== omStudyDateKey()) return null;
  const { studyGoal } = data;
  const base = OnlineManagedRules.STUDY_GOAL;
  const weekday = OnlineManagedRules.kstWeekday(time.date) < 5;
  // undefined는 목표를 못 읽은 것: 기준값을 본인 목표로 오해하지 않게 시간만 보여 준다.
  const known = studyGoal !== undefined;
  const daily = studyGoal ? studyGoal.dailyMinutes : known && weekday ? base.defaultDaily : 0;
  const weekly = studyGoal ? studyGoal.weeklyMinutes : known ? base.defaultWeekly : 0;
  return el("section", { className: "om-card om-study-time" }, [
    el("div", { className: "om-row" }, [
      el("span", { className: "om-eyebrow" }, "순공 챌린지"),
      button("스터디카페 →", "om-link", "button", () => navigate("study-cafe")),
    ]),
    omStudyTimeBar("오늘 순공", time.todaySeconds, daily * 60),
    omStudyTimeBar("주간 순공", time.weekSeconds, weekly * 60),
    known ? button(studyGoal ? "목표 수정" : "내 목표 정하기", "om-link om-study-goal-edit", "button", omOpenStudyGoal) : null,
  ]);
}

function omOpenStudyGoal() {
  const R = OnlineManagedRules;
  const base = R.STUDY_GOAL;
  const studentId = getAuthedStudent()?.id;
  const current = omState.data?.studyGoal || { dailyMinutes: base.defaultDaily, weeklyMinutes: base.defaultWeekly };
  const select = (label, from, to, step, value) => {
    const input = el("select", { ariaLabel: label });
    for (let minutes = from; minutes <= to; minutes += step) input.append(el("option", { value: String(minutes) }, omStudyDuration(minutes * 60)));
    input.value = String(value);
    return input;
  };
  const daily = select("하루 목표", base.minDaily, base.maxDaily, 30, current.dailyMinutes);
  const weekly = select("주간 목표", 60, base.maxWeekly, 60, current.weeklyMinutes);
  const error = el("p", { className: "om-form-error", role: "alert" });
  const save = button("저장", "btn om-primary om-block", "submit");
  const form = el("form", { className: "om-exemption-form" }, [
    el("label", {}, ["하루 목표", daily]),
    el("label", {}, ["주간 목표 (월~일)", weekly]),
    el("p", { className: "om-muted" }, "권장: 평일 5시간 · 주간 30시간. 포인트와 관계없는 개인 목표이고, 언제든 바꿀 수 있어요."),
    error,
    save,
  ]);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    const goal = R.parseStudyGoal({ dailyMinutes: Number(daily.value), weeklyMinutes: Number(weekly.value) });
    if (!goal) {
      error.textContent = "주간 목표는 하루 목표보다 작을 수 없어요.";
      return;
    }
    error.textContent = "";
    save.disabled = true;
    try {
      if (omIsLocalMock()) omState.mockStudyGoal = goal;
      else await omRequest("study-goal", goal);
    } catch {
      error.textContent = "목표를 저장하지 못했어요. 다시 시도해주세요.";
      save.disabled = false;
      return;
    }
    if (getAuthedStudent()?.id === studentId && omState.data) {
      omState.data.studyGoal = goal;
      if (!omIsLocalMock()) omWriteOverviewCache(studentId, omState.data);
    }
    // 저장하는 동안 창을 닫고 다른 창을 열었으면 그 창은 닫지 않는다.
    if (form.isConnected) closeInfoModal();
    notify("순공 목표를 저장했어요.");
    render();
  });
  openInfoModal({ title: "순공 챌린지 목표", className: "om-modal", content: form, showConfirm: false });
}

function renderOmStudyChecklist(student, data) {
  if (!window.ONLINE_MANAGED_CURRICULUM) return null;
  if (isOnlineManagedCurriculumPending()) return renderOnlineManagedCurriculumPending();
  const today = OnlineManagedRules.kstDateKey(omNow());
  const { lessons } = OnlineManagedRules.lessonsForDate(window.ONLINE_MANAGED_CURRICULUM, today, student.track, data.config?.startDate);
  const orientation = lessons.length === 1 && /오리엔테이션|OT/.test(lessons[0].text);
  const items = OnlineManagedRules.studyChecklistFor(lessons, { orientation });
  if (!items.length) return null;
  const checked = data.studyCheck || {};
  const doneCount = items.filter((item) => checked[item.key]).length;
  const subjects = [...new Set(lessons.map((lesson) => lesson.subject))].join(" · ");
  return el("section", { className: "om-card om-study" }, [
    el("div", { className: "om-row" }, [
      el("span", { className: "om-eyebrow" }, "오늘의 공부"),
      el("span", { className: "om-count" }, `${doneCount} / ${items.length}`),
    ]),
    el("strong", { className: "om-study-subject" }, subjects),
    el("p", { className: "om-muted om-study-units" }, lessons.map((lesson) => lesson.text).join(" / ")),
    el("ul", { className: "om-checklist" }, items.map((item) => {
      const input = el("input", { type: "checkbox", checked: Boolean(checked[item.key]) });
      input.addEventListener("change", () => omToggleStudyItem(item.key, input.checked));
      return el("li", {}, [
        el("label", { className: checked[item.key] ? "done" : "" }, [
          input,
          el("span", {}, [el("strong", {}, item.label), el("small", {}, item.hint)]),
        ]),
      ]);
    })),
  ]);
}

// 오늘의 공부 체크 저장. 빠르게 여러 개를 눌러도 응답 도착 순서 때문에 체크가 풀리지 않도록,
// 저장은 한 번에 하나씩 보내고 항상 화면의 최신 상태를 보낸다. 서버 응답으로 화면을 덮어쓰지 않는다.
const omStudySave = { version: 0, savedVersion: 0, inflight: false, confirmed: {} };

function omStudyCheckDirty() {
  return omStudySave.inflight || omStudySave.savedVersion < omStudySave.version;
}

function omToggleStudyItem(key, value) {
  const data = omState.data;
  if (!data) return;
  const next = { ...(data.studyCheck || {}) };
  if (value) next[key] = true;
  else delete next[key];
  data.studyCheck = next;
  omStudySave.version += 1;
  render();
  if (omIsLocalMock()) {
    omState.mockStudyCheck = next;
    omStudySave.savedVersion = omStudySave.version;
    omStudySave.confirmed = next;
    return;
  }
  omFlushStudyCheck();
}

async function omFlushStudyCheck() {
  if (omStudySave.inflight) return; // 진행 중인 저장이 끝나면 아래 반복문이 최신 상태를 이어서 보낸다.
  omStudySave.inflight = true;
  try {
    while (omStudySave.savedVersion < omStudySave.version) {
      const version = omStudySave.version;
      const items = { ...(omState.data?.studyCheck || {}) };
      try {
        await omRequest("study-check", { items });
        omStudySave.savedVersion = version;
        omStudySave.confirmed = items;
      } catch {
        // 저장에 실패하면 마지막으로 저장된 상태로 되돌린다.
        if (omState.data) omState.data.studyCheck = { ...omStudySave.confirmed };
        omStudySave.savedVersion = omStudySave.version;
        notify("체크를 저장하지 못했어요. 다시 시도해주세요.");
        render();
        break;
      }
    }
  } finally {
    omStudySave.inflight = false;
  }
}

function renderOmWeekRemaining(pending, todayDue, allSubmitted) {
  if (allSubmitted) {
    return el("section", { className: "om-card om-week-left om-all-done" }, [
      el("div", {}, [el("strong", {}, "이번 주 과제를 모두 냈어요"), el("p", { className: "om-muted" }, "다음 과제가 열리면 여기에 보여드려요.")]),
      button("과제 탭 →", "om-link", "button", () => navigate("online-tasks")),
    ]);
  }
  const R = OnlineManagedRules;
  const rest = pending.filter((task) => task !== todayDue).sort((a, b) => new Date(a.due_at) - new Date(b.due_at));
  if (!rest.length) return null;
  if (todayDue) {
    return el("section", { className: "om-card om-week-left" }, [
      el("div", {}, [
        el("strong", {}, `이번 주 남은 과제 ${rest.length}개`),
        el("p", { className: "om-muted" }, rest.map((task) => `${R.TASK_LABELS[task.kind]} (${omDueText(task).replace(" 마감", "")})`).join(" · ")),
      ]),
      button("과제 탭 →", "om-link", "button", () => navigate("online-tasks")),
    ]);
  }
  // 시안: 오늘 마감이 없으면 가장 가까운 다음 마감 하나를 바로 낼 수 있게 보여 준다.
  const next = rest[0];
  const days = Math.round((Date.parse(`${R.kstDateKey(next.due_at)}T00:00:00Z`) - Date.parse(`${R.kstDateKey(omNow())}T00:00:00Z`)) / 86400000);
  const dueKey = R.kstDateKey(next.due_at);
  const chip = `${R.DOW_LABELS[R.kstWeekday(dueKey)]} ${R.formatKstDateTime(next.due_at, { timeOnly: true })}`;
  const action = next.kind === "wrong_note" || next.kind === "monthly_fitness" ? "제출하기" : next.kind === "weekly_exam" ? "답안 입력" : "입력하기";
  return el("section", { className: "om-card om-next-card" }, [
    el("div", {}, [
      el("span", { className: "om-eyebrow" }, `다음 마감 · ${days <= 0 ? "오늘" : `${days}일 남음`}`),
      el("strong", {}, [omTaskLabel(next).replace(" 답안", ""), el("span", { className: "om-chip om-chip-soft" }, chip)]),
    ]),
    button(action, "btn om-primary om-small om-next-action", "button", () => omOpenTask(next)),
  ]);
}

function omOpenTask(task) {
  if (task.kind === "weekly_exam") return omOpenWeeklyExam(task);
  // 홈·알림에서 연 과제는 뒤로 가기와 제출 후에 연 화면으로 돌아간다(시안: 홈에서 제출 후 홈).
  omState.taskBack = currentRoute === "online-tasks" ? "list" : (currentRoute || "list");
  omState.view = task.kind;
  omState.taskId = task.id;
  omState.photos = [];
  omState.uploading = false;
  omState.confirmed = false;
  omState.counts = {};
  omState.records = {};
  omState.cafeUploaded = false;
  if (currentRoute !== "online-tasks") navigate("online-tasks");
  else render();
  window.scrollTo?.(0, 0);
}

function omOpenWeeklyExam(task) {
  const status = omTaskStatus(task);
  if (status.key === "missed") return omOpenExamClosed(task);
  // navigate("grades")가 성적 화면을 메뉴로 되돌리므로(resetStudentGradesView), 이동한 뒤에 답안 입력 화면을 고른다.
  const already = currentRoute === "grades";
  navigate("grades");
  if (typeof studentGradesView !== "undefined") {
    selectedStudentExamId = task.exam_id || "";
    studentExamDraft = createStudentExamDraft();
    studentGradesView = "entry";
  }
  // 누른 버튼의 포커스가 새 화면의 같은 자리 카드(체력평가)로 남지 않게 한다.
  document.activeElement?.blur?.();
  if (already) render();
}

function omOpenExamClosed(task) {
  openInfoModal({
    title: "답안 입력이 마감됐어요",
    className: "om-modal",
    content: el("div", { className: "om-modal-copy" }, [
      el("p", {}, `${task.title}는 ${OnlineManagedRules.formatKstDateTime(task.due_at)}에 마감됐어요. 지금은 답안을 입력할 수 없어요.`),
      el("p", { className: "om-muted" }, "마감 후 미제출은 벌점 1점이 자동으로 기록돼요."),
    ]),
  });
}

// 주간평가 답안 입력·제출 전에 온관반 마감을 확인한다. 과제 정보를 아직 못 불러왔으면 막지 않는다(서버가 제출 시각으로 판정).
function onlineManagedExamClosedFor(examId) {
  const student = getAuthedStudent();
  if (!isOnlineManagedTasksStudent(student) || !examId || !omState.data) return false;
  const task = (omState.data.tasks || []).find((item) => item.kind === "weekly_exam" && item.exam_id === examId);
  if (!task || omNow() <= new Date(task.due_at)) return false;
  omOpenExamClosed(task);
  return true;
}

function renderOnlineManagedTasks() {
  const student = getAuthedStudent();
  if (!isOnlineManagedTasksStudent(student)) return renderStudentHome();
  ensureOnlineManagedOverview();
  const data = omState.data;
  if (!data) {
    return el("div", { className: "grid student-view om-tasks" }, [
      omState.error ? omErrorCard() : el("section", { className: "om-card om-skeleton" }, [el("span"), el("span"), el("span")]),
    ]);
  }
  const task = omState.taskId ? (data.tasks || []).find((item) => item.id === omState.taskId) : null;
  if (omState.view === "wrong_note" && task) return renderOmWrongNote(task, data);
  if (omState.view === "daily_fitness" && task) return renderOmDailyFitness(task, data);
  if (omState.view === "weekly_fitness" && task) return renderOmFitness(task, data);
  if (omState.view === "monthly_fitness" && task) return renderOmMonthlyFitness(task, data);
  if (omState.view === "timetable") return renderOmTimetable(data);
  if (omState.view === "exception") return renderOmExceptionForm(data);
  if (omState.view === "exception-done") return renderOmExceptionDone(data);
  if (omState.view === "records") return renderOmRecords(data);
  if (omState.view === "reports") return renderOmReportList(data);
  if (omState.view === "report") return renderOmIssuedReportPage(data);
  omState.view = "list";
  return renderOmTaskList(data);
}

function renderOmTaskList(data) {
  const week = Math.max(1, omCurrentWeek(data));
  const R = OnlineManagedRules;
  const monday = R.weekMonday({ startDate: data.config.startDate }, week);
  const sunday = R.addDays(monday, 6);
  const tasks = omTasksForWeek(week, data);
  const lastWeekOpen = omTasksForWeek(week - 1, data).filter((task) => ["open", "returned"].includes(omTaskStatus(task).key));
  const today = R.kstDateKey(omNow());
  // 일일 체력은 오늘 것 한 줄만 보여 준다(앞으로 열릴 날은 숨기고, 지난 미제출은 한 줄로 묶는다).
  const weekAll = [...lastWeekOpen, ...tasks];
  const dailyAll = weekAll.filter((task) => task.kind === "daily_fitness");
  const dailyToday = dailyAll.find((task) => task.task_date === today);
  const dailyMissed = dailyAll.filter((task) => omTaskStatus(task).key === "missed");
  const all = [...weekAll.filter((task) => task.kind !== "daily_fitness"), ...(dailyToday ? [dailyToday] : [])];
  // 지금 낼 수 있는 과제(마감 빠른 순)를 먼저, 아직 열리지 않은 과제는 열리는 순으로 마지막에 둔다.
  const todo = all.filter((task) => ["open", "returned", "upcoming", "unlinked"].includes(omTaskStatus(task).key))
    .map((task, index) => ({ task, index, upcoming: ["upcoming", "unlinked"].includes(omTaskStatus(task).key) }))
    .sort((a, b) => Number(a.upcoming) - Number(b.upcoming)
      || (a.upcoming ? new Date(a.task.opens_at) - new Date(b.task.opens_at) : new Date(a.task.due_at) - new Date(b.task.due_at))
      || a.index - b.index)
    .map(({ task }) => task);
  const done = all.filter((task) => ["done", "late", "excused"].includes(omTaskStatus(task).key));
  const missed = all.filter((task) => task.kind !== "daily_fitness" && omTaskStatus(task).key === "missed");
  const threshold = data.config.consultThreshold || 10;
  const beforeStart = omCurrentWeek(data) < 1;
  const penaltyChip = button("", "om-penalty-chip", "button", () => omGo("records"), [`벌점 ${data.penalties.total} / ${threshold}점 `, el("span", { ariaHidden: "true" }, "›")]);
  return el("div", { className: "grid student-view om-tasks" }, [
    omSyncHeaderBell(),
    el("section", { className: "om-tasks-head" }, [
      el("div", {}, [
        el("h2", {}, beforeStart ? "개강 전" : `${week}주차 과제`),
        el("p", { className: "om-muted" }, beforeStart ? `${omDateLabel(data.config.startDate)} 개강` : `${omDateLabel(monday)} ~ ${omDateLabel(sunday)}`),
      ]),
      penaltyChip,
    ]),
    todo.length
      ? el("section", { className: "om-card om-task-card", ariaLabel: "해야 할 과제" }, [
          el("span", { className: "om-eyebrow" }, `해야 할 과제 ${todo.length}`),
          ...todo.map((task) => renderOmTaskRow(task)),
        ])
      : renderOmAllDoneCard(data, done),
    !todo.length && done.length ? renderOmDoneFullList(done) : null,
    todo.length && (done.length || missed.length || dailyMissed.length)
      ? el("section", { className: "om-card om-done-list", ariaLabel: "완료한 과제" }, [
          ...done.map((task) => {
            const status = omTaskStatus(task);
            return el("div", { className: "om-done-row" }, [
              el("span", { className: "om-done-check", ariaHidden: "true" }, "✓"),
              el("span", {}, status.key === "excused"
                ? `면제 · ${omTaskLabel(task)}`
                : `완료 · ${omTaskLabel(task)} (${omShortTime(status.at)} 제출${status.key === "late" ? " · 기한 후" : ""})`),
            ]);
          }),
          ...missed.map((task) => el("div", { className: "om-done-row om-missed-row" }, [
            el("span", { className: "om-missed-mark", ariaHidden: "true" }, "!"),
            el("span", {}, `미제출 · ${omTaskLabel(task)} (마감 ${R.formatKstDateTime(task.due_at)})`),
          ])),
          dailyMissed.length ? el("div", { className: "om-done-row om-missed-row" }, [
            el("span", { className: "om-missed-mark", ariaHidden: "true" }, "!"),
            el("span", {}, `미제출 · 일일 체력 과제 ${dailyMissed.length}일 (${dailyMissed.map((task) => task.task_date.slice(5).replace("-", "/")).join(", ")})`),
          ]) : null,
        ])
      : null,
    beforeStart ? null : omLinkCard("이번 주 시간표·진도", () => omGo("timetable")),
    el("nav", { className: "om-foot-links", ariaLabel: "과제 기록과 신청" }, [
      button("지난 기록", "om-foot-link", "button", () => omGo("records")),
      el("span", { ariaHidden: "true" }, "|"),
      button("병가·경조사 신청", "om-foot-link", "button", () => omGo("exception", "list", { exceptionResult: null, exceptionError: "", exceptionForm: null, photos: [], uploading: false })),
    ]),
  ]);
}

function omDateLabel(key) {
  const R = OnlineManagedRules;
  const [, m, d] = key.split("-").map(Number);
  return `${m}/${d}(${R.DOW_LABELS[R.kstWeekday(key)]})`;
}

// 오늘이면 시각만, 아니면 월/일(요일) 시각.
function omShortTime(iso) {
  const R = OnlineManagedRules;
  const time = R.formatKstDateTime(iso, { timeOnly: true });
  return R.kstDateKey(iso) === R.kstDateKey(omNow()) ? time : `${omDateLabel(R.kstDateKey(iso))} ${time}`;
}

function omLinkCard(label, onClick) {
  return button("", "om-card om-link-card", "button", onClick, [
    el("span", {}, label),
    el("span", { className: "om-link-chevron", ariaHidden: "true" }, "›"),
  ]);
}

// ===== 알림 화면 (시안: 알림 목록). 과제 기능이 켜진 온관반 학생이 앱의 알림 경로를 열 때 쓴다. =====
// 위에는 과제 알림(마감·반려·신청 결과·벌점 상태), 아래에는 앱 공통 받은 알림(관리자 안내 등)을 보여 준다.
function renderOnlineManagedNotificationsPage() {
  const student = getAuthedStudent();
  ensureOnlineManagedOverview();
  if (typeof ensureStudentNotificationInboxLoaded === "function") ensureStudentNotificationInboxLoaded(student);
  const data = omState.data;
  const back = button("", "om-page-back", "button", () => navigate(omState.notifyBack && omState.notifyBack !== "notifications" ? omState.notifyBack : "home"), [el("span", { ariaHidden: "true" }, "‹")]);
  back.setAttribute("aria-label", "뒤로");
  const inbox = typeof studentNotificationInboxState !== "undefined" && studentNotificationInboxState.studentId === String(student?.id || "")
    ? studentNotificationInboxState : null;
  const inboxMessages = inbox?.messages || [];
  const readIds = typeof getReadStudentNotificationIds === "function" ? getReadStudentNotificationIds(student?.id) : new Set();
  const unreadInbox = new Set(inboxMessages.filter((message) => !readIds.has(String(message.id))).map((message) => String(message.id)));
  if (inbox?.loaded && typeof markStudentNotificationsRead === "function") {
    markStudentNotificationsRead(student.id, inboxMessages);
    if (typeof updateStudentNotificationBadge === "function") window.requestAnimationFrame(() => updateStudentNotificationBadge(student));
  }
  const taskSection = data ? renderOmNoticeRows(data) : el("section", { className: "om-card om-skeleton" }, [el("span"), el("span")]);
  omSyncHeaderBell();
  return el("div", { className: "grid student-view om-tasks om-page om-notifications-page" }, [
    el("div", { className: "om-page-head" }, [back, el("h2", {}, "알림")]),
    el("span", { className: "om-eyebrow om-notice-group" }, "과제 알림"),
    taskSection,
    inbox ? el("span", { className: "om-eyebrow om-notice-group" }, "받은 알림") : null,
    !inbox ? null
      : inbox.loading && !inbox.loaded ? el("p", { className: "om-muted" }, "알림을 불러오는 중이에요.")
      : inbox.error ? el("section", { className: "om-card" }, [el("p", { className: "om-muted" }, "알림 목록을 불러오지 못했어요."),
          button("다시 불러오기", "btn secondary", "button", () => ensureStudentNotificationInboxLoaded(student, { force: true }))])
      : inboxMessages.length && typeof renderStudentNotificationItem === "function"
        ? el("section", { className: "student-notification-list om-inbox-list" }, inboxMessages.map((message) => {
            const item = renderStudentNotificationItem(message);
            if (unreadInbox.has(String(message.id))) item.classList.add("om-inbox-unread");
            return item;
          }))
        : el("section", { className: "om-card" }, [el("p", { className: "om-muted" }, "받은 알림이 없어요.")]),
  ]);
}

function renderOmNoticeRows(data) {
  const notices = omNotices(data);
  // 화면을 열면 지금 보이는 과제 알림을 읽은 것으로 기록하고, 새로 온 알림만 파란 점으로 표시한다.
  const unseen = new Set(omUnseenNotices(notices).map(omNoticeKey));
  omMarkNoticesSeen(notices);
  const icons = { deadline: ["!", "warn"], returned: ["!", "warn"], approved: ["✓", "info"], rejected: ["반", "muted"], standing: ["+", "warn"], report: ["월", "info"] };
  if (!notices.length) return el("section", { className: "om-card" }, [el("p", { className: "om-muted" }, "새 과제 알림이 없어요. 마감이 다가오거나 검수·신청 결과가 나오면 여기에 보여드려요.")]);
  return el("div", { className: "om-notice-list" }, notices.map((notice) => {
    const [mark, tone] = icons[notice.kind] || ["!", "info"];
    const open = notice.taskId ? () => {
      const task = data.tasks.find((item) => item.id === notice.taskId);
      if (task) omOpenTask(task);
    } : notice.kind === "standing" ? () => omGo("records", "notifications")
      : notice.kind === "report" ? () => omGo("report", "notifications", { reportId: notice.reportId }) : null;
    const body = [
      el("span", { className: `om-notice-mark om-tone-${tone}`, ariaHidden: "true" }, mark),
      el("span", { className: "om-notice-copy" }, [el("strong", {}, notice.title), el("span", {}, notice.detail)]),
      unseen.has(omNoticeKey(notice)) ? el("span", { className: "om-notice-new", ariaLabel: "새 알림" }) : null,
    ];
    return open ? button("", "om-card om-notice-row", "button", open, body) : el("div", { className: "om-card om-notice-row" }, body);
  }));
}

// ===== 주간 시간표·진도 (시안: Curriculum) =====
const OM_SUBJECT_COLORS = { 해양경찰학개론: "#1ea7e8", 해사법규: "#5aa832", 항해: "#d4a900", 기관: "#d4a900", 해사영어: "#f08c00", 형사법: "#c8551b" };
function omSubjectColor(subject) {
  const key = Object.keys(OM_SUBJECT_COLORS).find((name) => String(subject || "").includes(name));
  return key ? OM_SUBJECT_COLORS[key] : "#075da4";
}

function renderOmTimetable(data) {
  const R = OnlineManagedRules;
  const student = getAuthedStudent();
  const weekCount = data.config.weekCount || 1;
  const week = Math.min(weekCount, Math.max(1, omState.timetableWeek || omCurrentWeek(data) || 1));
  omState.timetableWeek = week;
  const monday = R.weekMonday({ startDate: data.config.startDate }, week);
  const today = R.kstDateKey(omNow());
  const days = window.ONLINE_MANAGED_CURRICULUM
    ? R.studyWeek(window.ONLINE_MANAGED_CURRICULUM, data.config, week, student?.track, [], today)
    : [];
  const weekTasks = omTasksForWeek(week, data).filter((task) => task.kind !== "daily_fitness" || task.student_id === student?.id);
  const move = (delta) => { omState.timetableWeek = Math.min(weekCount, Math.max(1, week + delta)); render(); };
  const prev = button("‹", "om-week-btn", "button", () => move(-1));
  prev.setAttribute("aria-label", "이전 주");
  prev.disabled = week <= 1;
  const next = button("›", "om-week-btn", "button", () => move(1));
  next.setAttribute("aria-label", "다음 주");
  next.disabled = week >= weekCount;
  return el("div", { className: "grid student-view om-tasks om-page" }, [
    renderOmPageHead("주간 시간표·진도"),
    el("div", { className: "om-week-nav" }, [
      prev,
      el("div", {}, [el("strong", {}, `${week}주차`), el("span", {}, `${omDateLabel(monday)} ~ ${omDateLabel(R.addDays(monday, 6))} · 온관반 시청일 기준`)]),
      next,
    ]),
    isOnlineManagedCurriculumPending() ? renderOnlineManagedCurriculumPending() : null,
    el("section", { className: "om-card om-tt-card", ariaLabel: "요일별 진도" }, Array.from({ length: 7 }, (_, index) => {
      const date = R.addDays(monday, index);
      const day = days.find((item) => item.date === date);
      const items = [
        ...weekTasks.filter((task) => (task.task_date || R.kstDateKey(task.due_at)) === date).map((task) => ({
          subject: "", text: task.kind === "daily_fitness" ? "일일 체력 · 자정 마감" : `${R.TASK_LABELS[task.kind]} · ${R.formatKstDateTime(task.due_at, { timeOnly: true })} 마감`, color: "#075da4",
        })),
        ...(day?.lessons || []).map((lesson) => ({ subject: lesson.subject, text: lesson.text, color: omSubjectColor(lesson.subject) })),
      ];
      if (!items.length) items.push({ subject: "", text: isOnlineManagedCurriculumPending() ? "준비 중" : day?.offDay ? "휴강" : "진도 없음 · 복습", color: "#cbd5e1" });
      const [, m, d] = date.split("-").map(Number);
      return el("div", { className: "om-tt-day" }, [
        el("div", { className: `om-tt-date${date === today ? " today" : ""}` }, [el("strong", {}, R.DOW_LABELS[index]), el("span", {}, `${m}/${d}`)]),
        el("ul", {}, items.map((item) => el("li", {}, [
          el("span", { className: "om-tt-dot", style: `background:${item.color}`, ariaHidden: "true" }),
          el("span", {}, [item.subject ? el("strong", {}, item.subject + " ") : null, item.text]),
        ]))),
      ]);
    })),
  ]);
}

// ===== 병가·경조사 신청 (시안: 예외 신청서) =====
function omExceptionTasks(data, from, to) {
  const R = OnlineManagedRules;
  const studentId = getAuthedStudent()?.id;
  return (data.tasks || []).filter((task) => {
    const date = task.task_date || R.kstDateKey(task.due_at);
    if (date < from || date > to) return false;
    const exemption = R.exemptionFor(task, studentId, data.exemptions);
    // 제때 낸 과제와 시험이 연결되지 않아 끝난 주간평가는 신청할 필요가 없다(늦게 낸 과제는 지각 벌점 취소를 위해 남긴다).
    if (["done", "unlinked-closed"].includes(omTaskStatus(task, data).key)) return false;
    return !exemption || exemption.status === "rejected";
  }).sort((a, b) => new Date(a.due_at) - new Date(b.due_at));
}

function renderOmExceptionForm(data) {
  const R = OnlineManagedRules;
  const today = R.kstDateKey(omNow());
  const form = omState.exceptionForm || (omState.exceptionForm = { kind: "sick", reason: "", from: today, to: today, selected: null });
  const candidates = omExceptionTasks(data, form.from, form.to <= form.from ? form.from : form.to);
  if (!form.selected) form.selected = candidates.map((task) => task.id);
  const kindButton = (value, label) => {
    const input = el("input", { type: "radio", name: "om-exception-kind", value, checked: form.kind === value });
    input.addEventListener("change", () => { form.kind = value; render(); });
    return el("label", { className: `om-radio${form.kind === value ? " selected" : ""}` }, [input, label]);
  };
  const reason = el("textarea", { rows: 2, maxLength: 1000, value: form.reason, placeholder: "예: 장염으로 병원 진료" });
  reason.addEventListener("input", () => { form.reason = reason.value; });
  const dateInput = (key, label) => {
    const input = el("input", { type: "date", value: form[key] });
    input.addEventListener("change", () => {
      form[key] = input.value || today;
      if (form.to < form.from) form.to = form.from;
      form.selected = null;
      render();
    });
    return el("label", { className: "om-field" }, [el("span", {}, label), input]);
  };
  const error = el("p", { className: "om-form-error", role: "status" }, omState.exceptionError || "");
  const submit = button(omState.submitting ? "신청하는 중…" : "예외 신청하기", "btn om-primary om-block", "button", () => omSubmitException(data));
  submit.disabled = omState.submitting;
  return el("div", { className: "grid student-view om-tasks om-page" }, [
    renderOmPageHead("병가·경조사 신청"),
    el("section", { className: "om-card", ariaLabel: "병가·경조사 구분과 사유" }, [
      el("strong", {}, "사유"),
      el("div", { className: "om-radio-group" }, [kindButton("sick", "병가"), kindButton("family", "경조사")]),
      el("label", { className: "om-field" }, [el("span", {}, "사유"), reason]),
      el("p", { className: "om-muted" }, form.kind === "family" ? "경조사(부모·형제)는 증빙 없이 사유만 적으면 돼요." : "병가는 해당 날짜의 진단서·진료확인서·처방전 중 하나가 필요해요."),
    ]),
    form.kind === "sick" ? renderOmEvidence() : null,
    el("section", { className: "om-card", ariaLabel: "기간과 과제" }, [
      el("strong", {}, "기간"),
      el("div", { className: "om-date-pair" }, [dateInput("from", "시작일"), dateInput("to", "종료일")]),
      el("strong", {}, "빠지는 과제"),
      candidates.length
        ? el("div", { className: "om-ex-tasks" }, candidates.map((task) => {
            const input = el("input", { type: "checkbox", checked: form.selected.includes(task.id) });
            input.addEventListener("change", () => {
              form.selected = input.checked ? [...form.selected, task.id] : form.selected.filter((id) => id !== task.id);
            });
            return el("label", {}, [input, `${omDateLabel(task.task_date || R.kstDateKey(task.due_at))} ${omTaskLabel(task)}`]);
          }))
        : el("p", { className: "om-muted" }, "이 기간에 걸린 과제가 없어요."),
      el("p", { className: "om-muted" }, "기간에 걸린 과제가 자동으로 나와요. 승인되면 해당 과제의 자동 벌점이 취소돼요."),
    ]),
    error,
    submit,
  ]);
}

function renderOmEvidence() {
  return el("section", { className: "om-card om-evidence", ariaLabel: "증빙 사진" }, [
    ...renderOmPhotoPicker(null, OM_EVIDENCE_MAX, "증빙 사진"),
    el("p", { className: "om-muted" }, "증빙 사진은 관리자만 볼 수 있어요. 신청한 뒤에는 사진을 추가할 수 없으니, 지금 사진이 없다면 매니저에게 따로 보내 주세요."),
  ]);
}

async function omSubmitException(data) {
  const form = omState.exceptionForm;
  if (!form || omState.submitting) return;
  const reason = form.reason.trim();
  const tasks = (data.tasks || []).filter((task) => (form.selected || []).includes(task.id));
  if (reason.length < 2) { omState.exceptionError = "사유를 2자 이상 적어주세요."; return render(); }
  if (!tasks.length) { omState.exceptionError = "빠지는 과제를 하나 이상 골라주세요."; return render(); }
  const sick = form.kind === "sick";
  if (sick && omState.uploading) { omState.exceptionError = "사진을 올리는 중이에요. 잠시 후 다시 눌러주세요."; return render(); }
  const photos = sick ? omState.photos.map((photo) => photo.path) : [];
  omState.exceptionError = "";
  omState.submitting = true;
  render();
  const sent = [], failed = [];
  for (const task of tasks) {
    try {
      if (omIsLocalMock()) {
        const rows = omState.mockExemptions || (omState.mockExemptions = []);
        rows.unshift({ id: `mock-ex-${Date.now()}-${task.id}`, student_id: getAuthedStudent().id, task_id: task.kind === "daily_fitness" ? null : task.id,
          daily_task_id: task.kind === "daily_fitness" ? task.id : null, kind: form.kind, reason, evidence_photos: photos, status: "pending" });
      } else {
        // 서버는 과제 하나씩 신청을 받는다. 기간에 걸린 과제마다 보낸다.
        await omRequest("exemption-request", { taskId: task.id, daily: task.kind === "daily_fitness", kind: form.kind, reason, photos });
      }
      sent.push(task);
    } catch (error) {
      failed.push({ task, error: error.message });
    }
  }
  omState.submitting = false;
  if (!sent.length) {
    omState.exceptionError = failed.every((item) => item.error === "exemption_exists") ? "이미 신청 중이거나 승인된 과제예요." : "신청하지 못했어요. 다시 시도해 주세요.";
    return render();
  }
  omState.exceptionResult = { kind: form.kind, from: form.from, to: form.to, sent, failed, photoCount: photos.length };
  omState.exceptionForm = null;
  omState.photos = [];
  omState.loadedAt = 0;
  ensureOnlineManagedOverview({ force: true });
  omGo("exception-done", "list");
}

function renderOmExceptionDone() {
  const result = omState.exceptionResult;
  if (!result) { omState.view = "list"; return renderOmTaskList(omState.data); }
  const R = OnlineManagedRules;
  const period = result.from === result.to ? omDateLabel(result.from) : `${omDateLabel(result.from)} ~ ${omDateLabel(result.to)}`;
  const row = (label, value) => el("div", { className: "om-kv" }, [el("span", {}, label), el("span", {}, value)]);
  return el("div", { className: "grid student-view om-tasks om-page" }, [
    renderOmPageHead("병가·경조사 신청"),
    el("section", { className: "om-card om-done-hero", ariaLabel: "신청 완료" }, [
      el("span", { className: "om-done-mark", ariaHidden: "true" }, "✓"),
      el("strong", {}, "예외 신청이 접수됐어요"),
      el("p", { className: "om-muted" }, "결과는 알림으로 알려드려요."),
    ]),
    el("section", { className: "om-card om-kv-card", ariaLabel: "신청 내역" }, [
      el("strong", {}, "신청 내역"),
      row("사유", result.kind === "sick" ? "병가" : "경조사"),
      row("기간", period),
      result.photoCount ? row("증빙 사진", `${result.photoCount}장`) : null,
      row("빠지는 과제", result.sent.map((task) => R.TASK_LABELS[task.kind]).join(" · ")),
      el("div", { className: "om-kv" }, [el("span", {}, "상태"), el("span", { className: "om-chip om-chip-soft" }, "검토 중")]),
      result.failed.length ? el("p", { className: "om-form-error" }, `${result.failed.map((item) => omTaskLabel(item.task)).join(", ")}은(는) 이미 신청 중이거나 신청하지 못했어요.`) : null,
    ]),
    el("section", { className: "om-card om-inline-note" }, [
      el("span", { className: "om-chip om-chip-info" }, "승인되면"),
      el("p", { className: "om-muted" }, "해당 과제가 '예외'로 바뀌고 이미 기록된 벌점은 취소돼요."),
    ]),
    button("과제 탭으로", "btn om-primary om-block", "button", () => { omState.exceptionResult = null; omGo("list"); }),
  ]);
}

// ===== 과제 기록·벌점 (시안: MyStatus) =====
function renderOmRecords(data) {
  const R = OnlineManagedRules;
  const threshold = data.config.consultThreshold || 10;
  const week = omCurrentWeek(data);
  const monday = week >= 1 ? R.weekMonday({ startDate: data.config.startDate }, week) : "";
  const recent = data.penalties.recent || [];
  const weekPoints = monday ? recent.filter((row) => R.kstDateKey(row.created_at) >= monday).reduce((sum, row) => sum + (Number(row.points) || 0), 0) : 0;
  const ownTasks = (data.tasks || []).filter((task) => task.week_number <= Math.max(week, 0));
  const closed = ownTasks.filter((task) => ["done", "late", "missed"].includes(omTaskStatus(task).key));
  const submitted = closed.filter((task) => omTaskStatus(task).key !== "missed").length;
  const rate = closed.length ? Math.round((submitted / closed.length) * 100) : null;
  const standing = R.penaltyStanding(data.penalties.total, threshold);
  const weeks = [...new Set(ownTasks.map((task) => task.week_number))].sort((a, b) => b - a);
  const exemptionLabels = { pending: "검토 중", approved: "승인", rejected: "반려" };
  const stat = (value, unit, label) => el("div", {}, [el("strong", {}, [String(value), unit ? el("span", {}, unit) : null]), el("small", {}, label)]);
  return el("div", { className: "grid student-view om-tasks om-page" }, [
    renderOmPageHead("과제 기록"),
    el("section", { className: "om-card om-stat-grid", ariaLabel: "요약" }, [
      stat(data.penalties.total, `/${threshold}`, "누적 벌점"),
      stat(weekPoints, "", "이번 주 벌점"),
      stat(rate === null ? "–" : rate, rate === null ? "" : "%", "과제 이행률"),
    ]),
    standing.key === "normal" || standing.key === "near"
      ? el("p", { className: "om-muted om-stat-note" }, `누적 벌점 ${threshold}점이 되면 원장님 상담이 진행됩니다.`)
      : el("section", { className: "om-card om-warn-box", role: "status" }, [
          el("strong", {}, `${standing.label} · 누적 ${data.penalties.total}점`),
          el("p", {}, `${threshold}점 원장님 상담 · 13점 최종 경고 · 15점 강퇴 대상(관리자 확인 후 처리)`),
        ]),
    omReportLinkCard(data),
    el("section", { className: "om-card om-week-records", ariaLabel: "주차별 기록" }, [
      el("strong", {}, "주차별 기록"),
      ...(weeks.length ? weeks.map((number) => {
        const list = ownTasks.filter((task) => task.week_number === number);
        const statuses = list.map((task) => omTaskStatus(task).key);
        const sent = statuses.filter((key) => ["done", "late", "excused"].includes(key)).length;
        const points = recent.filter((row) => list.some((task) => task.id === row.online_task_id || task.id === row.online_daily_task_id))
          .reduce((sum, row) => sum + (Number(row.points) || 0), 0);
        const current = number === week;
        return el("div", { className: "om-week-record" }, [
          el("span", {}, `${number}주차${current ? " (진행 중)" : ""}`),
          el("span", { className: "om-muted" }, `${sent} / ${list.length} 제출`),
          el("strong", { className: current ? "om-tone-text-wait" : points ? "om-tone-text-warn" : "om-tone-text-info" }, current ? "진행 중" : points ? `벌점 ${points}점` : "벌점 없음"),
        ]);
      }) : [el("p", { className: "om-muted" }, "아직 지난 과제가 없어요.")]),
    ]),
    el("section", { className: "om-card om-penalty-records", ariaLabel: "벌점 내역" }, [
      el("strong", {}, "벌점 내역"),
      ...(recent.length ? recent.map((row) => el("div", { className: "om-penalty-record" }, [
        el("span", { className: "om-penalty-dot", ariaHidden: "true" }),
        el("div", {}, [el("strong", {}, `+${row.points}점 · ${row.reason}`), el("p", { className: "om-muted" }, R.formatKstDateTime(row.created_at))]),
      ])) : [el("p", { className: "om-muted" }, "기록된 벌점이 없어요.")]),
    ]),
    (data.exemptions || []).length
      ? el("section", { className: "om-card om-penalty-records", ariaLabel: "병가·경조사 신청 내역" }, [
          el("strong", {}, "병가·경조사 신청 내역"),
          ...data.exemptions.map((row) => {
            const task = data.tasks.find((item) => item.id === (row.task_id || row.daily_task_id));
            return el("div", { className: "om-exemption-record" }, [
              el("div", {}, [el("strong", {}, task ? omTaskLabel(task) : "지난 과제"), el("p", { className: "om-muted" }, `${row.kind === "family" ? "경조사" : row.kind === "sick" ? "병가" : "기타"} · ${row.reason}`),
                row.decision_note ? el("p", { className: "om-muted" }, `조교: ${row.decision_note}`) : null]),
              el("span", { className: `om-chip ${row.status === "approved" ? "om-chip-info" : row.status === "rejected" ? "om-chip-warn" : "om-chip-soft"}` }, exemptionLabels[row.status] || row.status),
            ]);
          }),
        ])
      : null,
  ]);
}

// ===== 월간 리포트(발급형): 과제 기록 → 보관함 → 발행본 =====
// 학생은 관리자가 발행한 리포트만 본다(4주 단위 회차, 발행 시점 숫자로 고정).
function omReportLinkCard(data) {
  const reports = data.reports || [];
  const latest = reports[0];
  const unread = reports.filter((row) => !row.viewed_at).length;
  const title = latest && !latest.viewed_at ? `${latest.week_from}~${latest.week_to}주차 리포트가 도착했어요` : "월간 리포트";
  const sub = !reports.length ? "4주차가 끝나면 담당 선생님이 발행해요" : `보관함 ${reports.length}개 · 1주차부터의 성장과 담당 코멘트`;
  return button("", `om-card om-link-card om-report-link${unread ? " has-new" : ""}`, "button", () => omGo(reports.length === 1 ? "report" : "reports", "records", { reportId: latest?.id || "" }), [
    el("span", {}, [el("strong", {}, [unread ? el("span", { className: "om-chip om-new-chip" }, "NEW") : null, title]), el("small", {}, sub)]),
    el("span", { className: "om-link-chevron", ariaHidden: "true" }, "›"),
  ]);
}

function renderOmReportList(data) {
  const reports = data.reports || [];
  const R = OnlineManagedRules;
  return el("div", { className: "grid student-view om-tasks om-page" }, [
    renderOmPageHead("월간 리포트"),
    reports.length
      ? el("section", { className: "om-card om-my-group", ariaLabel: "리포트 보관함" }, [
          el("span", { className: "om-eyebrow" }, "보관함"),
          ...reports.map((row) => button("", "om-my-row", "button", () => omGo("report", "reports", { reportId: row.id }), [
            el("span", { className: "om-my-row-copy" }, [
              el("strong", {}, [!row.viewed_at ? el("span", { className: "om-chip om-new-chip" }, "NEW") : null, `제${row.period_index}회 · ${row.week_from}~${row.week_to}주차`]),
              el("small", {}, `${R.formatKstDateTime(row.published_at).split(" ")[0]} 발행${row.edition > 1 ? ` · ${row.edition}판` : ""}`),
            ]),
            el("span", { className: "om-link-chevron", ariaHidden: "true" }, "›"),
          ])),
        ])
      : el("section", { className: "om-card" }, [el("p", { className: "om-muted" }, "아직 발행된 리포트가 없어요. 4주차가 끝나면 담당 선생님이 확인하고 발행해요.")]),
  ]);
}

function renderOmIssuedReportPage(data) {
  const id = omState.reportId || (data.reports || [])[0]?.id || "";
  const host = el("div", { className: "om-report", ariaLive: "polite" });
  omState.issuedCache = omState.issuedCache || {};
  const show = (row) => host.replaceChildren(renderOmIssuedReport(row));
  if (!id) host.replaceChildren(el("p", { className: "om-muted" }, "아직 발행된 리포트가 없어요."));
  else if (omState.issuedCache[id]) show(omState.issuedCache[id]);
  else {
    host.replaceChildren(el("p", { className: "om-muted" }, "리포트를 불러오는 중…"));
    omRequest("report-get", { id }).then((result) => {
      omState.issuedCache[id] = result.report;
      // 열어 본 리포트는 새 알림·NEW 표시에서 뺀다.
      const listed = (omState.data?.reports || []).find((row) => row.id === id);
      if (listed && !listed.viewed_at) listed.viewed_at = result.report.viewed_at || new Date().toISOString();
      if (host.isConnected) show(result.report);
      omSyncHeaderBell();
    }).catch(() => {
      if (host.isConnected) host.replaceChildren(el("p", {}, "리포트를 불러오지 못했어요."), button("다시 시도", "btn secondary", "button", () => render()));
    });
  }
  return el("div", { className: "grid student-view om-tasks om-page" }, [renderOmPageHead("월간 리포트"), host]);
}

function renderOmTaskRow(task) {
  const status = omTaskStatus(task);
  const R = OnlineManagedRules;
  const data = omState.data;
  const daily = task.kind === "daily_fitness";
  const fitness = ["weekly_fitness", "daily_fitness"].includes(task.kind);
  const monthly = task.kind === "monthly_fitness";
  const items = data?.config?.fitnessItems || [];
  let icon = status.key === "returned" ? "!" : ["upcoming", "unlinked"].includes(status.key) ? "–" : fitness ? `0/${items.length || 3}` : monthly ? "1분" : "!";
  let meta = omDueText(task);
  let oneLine = true;
  if (status.key === "open") {
    // 오늘 마감은 한 줄에 들어가게 짧게: "15:00 마감 · 4시간 남음"(1시간 안쪽이면 분 단위).
    const ms = new Date(task.due_at).getTime() - omNow().getTime();
    if (R.kstDateKey(task.due_at) === R.kstDateKey(omNow()) && ms > 0) {
      const minutes = Math.max(1, Math.floor(ms / 60000));
      const left = minutes >= 60 ? `${Math.floor(minutes / 60)}시간 남음` : `${minutes}분 남음`;
      meta = `${R.formatKstDateTime(task.due_at, { timeOnly: true })} 마감 · ${left}`;
    }
  }
  if (status.key === "upcoming") meta = `${R.formatKstDateTime(task.opens_at)}에 열려요`;
  if (status.key === "unlinked") meta = "시험 준비 중이에요 · 답안 입력은 시험이 연결되면 열려요";
  if (status.key === "unlinked") oneLine = false;
  if (status.key === "returned") { meta = `다시 제출해 주세요 · ${status.submission?.review_note || "조교 확인 필요"}`; oneLine = false; }
  if (daily) {
    // 시안: 일일 체력 한 줄 = 이번 주 진행(낸 날 / 전체 날), 오늘 23:59 마감 · 목표 개수.
    const week = (data?.tasks || []).filter((item) => item.kind === "daily_fitness" && item.source_task_id === task.source_task_id);
    const sent = week.filter((item) => ["done", "late", "excused"].includes(omTaskStatus(item).key)).length;
    icon = `${sent}/${week.length}`;
    const targets = items.filter((item) => task.targets?.[item.key]).map((item) => `${item.short || item.label} ${task.targets[item.key]}개`).join(" · ");
    if (status.key === "open") meta = `오늘 23:59 마감${targets ? ` · ${targets}` : ""}`;
    oneLine = false;
  }
  const urgent = status.key === "returned" || (status.key === "open" && (daily || R.kstDateKey(task.due_at) === R.kstDateKey(omNow())));
  const actionLabel = task.kind === "weekly_exam" ? "답안 입력" : task.kind === "wrong_note" || monthly ? (status.key === "returned" ? "다시 제출" : monthly && ["done", "late"].includes(status.key) ? "내 순위" : "제출") : daily ? "올리기" : "입력";
  return el("div", { className: `om-task-row om-status-${status.key}${daily ? " om-daily" : ""}` }, [
    el("span", { className: `om-task-icon ${urgent && !daily ? "urgent" : ""}`, ariaHidden: "true" }, icon),
    el("div", { className: "om-task-copy" }, [
      el("strong", {}, [daily ? "일일 체력 과제" : omTaskLabel(task), fitness || monthly ? el("span", { className: `om-chip ${daily ? "om-chip-daily" : "om-chip-soft"}` }, daily ? "매일" : monthly ? "월 1회" : "주 1회") : null]),
      el("small", { className: [urgent ? (daily ? "om-urgent-daily" : "om-urgent") : "", oneLine ? "om-meta-line" : ""].filter(Boolean).join(" "), ...(oneLine ? { title: meta } : {}) }, meta),
    ]),
    ["upcoming", "unlinked"].includes(status.key)
      ? null
      : button(actionLabel, urgent ? "btn om-primary om-small" : "btn secondary om-small", "button", () => omOpenTask(task)),
  ]);
}

// 시안: 이번 주 과제를 모두 끝냈을 때 다음 과제를 알려 준다.
function renderOmAllDoneCard(data, done) {
  const R = OnlineManagedRules;
  const now = omNow();
  const next = (data.tasks || []).filter((task) => task.kind !== "daily_fitness" && new Date(task.due_at) > now
    && ["open", "upcoming", "unlinked", "returned"].includes(omTaskStatus(task).key)).sort((a, b) => new Date(a.due_at) - new Date(b.due_at))[0];
  return el("section", { className: "om-card om-all-done-card" }, [
    el("span", { className: "om-done-mark", ariaHidden: "true" }, "✓"),
    el("strong", {}, done.length ? "이번 주 과제를 모두 끝냈어요" : "이번 주 과제가 아직 없어요"),
    next
      ? el("p", { className: "om-muted" }, [`다음 과제는 ${omTaskLabel(next).replace(" 답안", "")}예요.`, el("br"),
          el("strong", {}, `${omDateLabel(R.kstDateKey(next.due_at))} ${R.formatKstDateTime(next.due_at, { timeOnly: true })} 마감`)])
      : el("p", { className: "om-muted" }, "다음 과제가 열리면 알려드릴게요."),
  ]);
}

// 시안: 모두 완료한 주의 완료 목록(제출 시각과 상태).
function renderOmDoneFullList(done) {
  const R = OnlineManagedRules;
  return el("section", { className: "om-card om-done-full", ariaLabel: "완료한 과제" }, [
    el("span", { className: "om-eyebrow" }, `완료 ${done.length}`),
    ...done.map((task) => {
      const status = omTaskStatus(task);
      const chip = status.key === "excused" ? ["면제", "om-chip-info"]
        : status.key === "late" ? ["기한 후 제출", "om-chip-soft"]
        : status.submission?.review_status === "ok" ? ["확인 완료", "om-chip-info"]
        : task.kind === "weekly_exam" ? ["완료", "om-chip-info"] : ["제출 완료", "om-chip-info"];
      const sub = status.key === "excused" ? "병가·경조사 승인"
        : `${omDateLabel(R.kstDateKey(status.at))} ${R.formatKstDateTime(status.at, { timeOnly: true })} 제출${task.kind === "weekly_exam" ? " · 결과는 성적 탭" : ""}`;
      return el("div", { className: "om-done-full-row" }, [
        el("span", { className: "om-done-full-mark", ariaHidden: "true" }, "✓"),
        el("div", {}, [el("strong", {}, task.kind === "daily_fitness" ? "일일 체력 과제" : omTaskLabel(task).replace(" 답안", "")), el("small", {}, sub)]),
        el("span", { className: `om-chip ${chip[1]}` }, chip[0]),
      ]);
    }),
  ]);
}

function renderOmBackHead(title, chip, tone = "warn") {
  return el("div", { className: "om-back-head" }, [
    (() => {
      const back = button("‹", "om-back", "button", omLeaveTask);
      back.setAttribute("aria-label", "뒤로");
      return back;
    })(),
    el("h2", {}, title),
    chip ? el("span", { className: `om-chip om-chip-${tone}` }, chip) : null,
  ]);
}

function omLeaveTask() {
  const back = omState.taskBack || "list";
  omState.view = "list";
  omState.taskId = "";
  omState.taskBack = "list";
  if (back !== "list") navigate(back);
  else render();
  window.scrollTo?.(0, 0);
}

function omWrongQuestions(task) {
  // 주간평가 틀린 문항(이 기기에 불러온 답안이 있을 때만). 없으면 안내 문구만 보여준다.
  const student = getAuthedStudent();
  const examTask = (omState.data?.tasks || []).find((item) => item.kind === "weekly_exam" && item.week_number === task.week_number);
  if (!examTask?.exam_id || !student) return [];
  const sections = (state.examSections || []).filter((section) => section.examId === examTask.exam_id);
  const result = [];
  sections.forEach((section) => {
    const submission = (state.examSubmissions || []).find((row) => row.studentId === student.id && row.examSectionId === section.id && row.status === "submitted");
    if (!submission) return;
    (state.submissionAnswers || [])
      .filter((answer) => answer.submissionId === submission.id && answer.isCorrect === false)
      .forEach((answer) => result.push(`${String(section.subject || "").slice(0, 2)} ${answer.questionNumber}`));
  });
  return result;
}

// 오답노트와 병가 증빙이 함께 쓰는 사진 고르기. 병가 증빙은 task가 없다.
function renderOmPhotoPicker(task, max, label) {
  const input = el("input", { type: "file", accept: "image/*", multiple: true, className: "om-file-input", ariaLabel: `${label} 추가` });
  input.addEventListener("change", () => {
    omAddPhotos(task, [...(input.files || [])], max);
    input.value = "";
  });
  return [
    el("div", { className: "om-row" }, [el("strong", {}, task ? "사진 첨부" : label), el("span", { className: "om-muted" }, `${omState.photos.length}장 · 최대 ${max}장`)]),
    el("div", { className: "om-photo-grid" }, [
      ...omState.photos.map((photo, index) => el("div", { className: photo.path ? "om-photo" : "om-photo is-uploading" }, [
        el("img", { src: photo.preview, alt: `${label} ${index + 1}` }),
        photo.path ? null : el("span", { className: "om-photo-status" }, "올리는 중…"),
        button("×", "om-photo-remove", "button", () => omRemovePhoto(photo.id)),
      ])),
      omState.photos.length < max
        ? el("label", { className: "om-photo-add" }, [input, el("span", { ariaHidden: "true" }, "+"), el("strong", {}, "촬영·추가")])
        : null,
    ]),
  ];
}

// 병가 신청서는 사유를 쓰는 동안 업로드가 끝날 수 있어, 입력이 끊기지 않게 사진 칸만 다시 그린다.
function omRefreshPhotos() {
  const section = omState.view === "exception" && document.querySelector(".om-evidence");
  if (section) section.replaceWith(renderOmEvidence());
  else render();
}

function renderOmWrongNote(task) {
  const status = omTaskStatus(task);
  const closed = status.key === "missed" || (["done", "late"].includes(status.key) && omNow() > new Date(task.due_at));
  const wrong = omWrongQuestions(task);
  const confirmInput = el("input", { type: "checkbox", checked: omState.confirmed });
  confirmInput.addEventListener("change", () => { omState.confirmed = confirmInput.checked; render(); });
  const submitLabel = omState.submitting ? "제출하는 중…"
    : omState.uploading ? "사진 올리는 중…"
    : status.key === "returned" ? "다시 제출하기" : "제출하기";
  const submitButton = button(submitLabel, "btn om-primary om-block", "button", () => omSubmitWrongNote(task));
  submitButton.disabled = omState.submitting || omState.uploading || !omState.photos.length || !omState.confirmed || closed;
  return el("div", { className: "grid student-view om-tasks om-detail" }, [
    renderOmBackHead(task.title, `${OnlineManagedRules.formatKstDateTime(task.due_at, { timeOnly: true })} 마감`),
    status.key === "returned"
      ? el("section", { className: "om-card om-returned" }, [el("strong", {}, "조교 확인 후 다시 제출이 필요해요"), el("p", {}, status.submission?.review_note || "")])
      : null,
    ["done", "late"].includes(status.key)
      ? el("section", { className: "om-card om-submitted" }, [
          el("strong", {}, "제출했어요"),
          el("p", { className: "om-muted" }, `${OnlineManagedRules.formatKstDateTime(status.at)} 제출 · 사진 ${status.submission?.payload?.photos?.length || 0}장${closed ? "" : " · 마감 전까지 다시 제출할 수 있어요"}`),
        ])
      : null,
    el("section", { className: "om-card" }, [
      el("div", { className: "om-row" }, [
        el("strong", {}, wrong.length ? `틀린 문항 ${wrong.length}개` : "틀린 문항 정리"),
        wrong.length ? el("span", { className: "om-muted" }, "주간평가 답안에서 자동") : null,
      ]),
      wrong.length
        ? el("div", { className: "om-wrong-chips" }, wrong.map((label) => el("span", {}, label)))
        : el("p", { className: "om-muted" }, "주간평가에서 틀린 문항을 오답노트에 정리하고 사진으로 올려주세요."),
    ]),
    closed
      ? el("section", { className: "om-card" }, [el("p", { className: "om-muted" }, "마감된 과제라 지금은 제출할 수 없어요.")])
      : el("section", { className: "om-card" }, renderOmPhotoPicker(task, 10, "오답노트")),
    closed ? null : el("label", { className: "om-confirm" }, [confirmInput, el("span", {}, wrong.length ? `틀린 ${wrong.length}문항을 모두 정리했습니다.` : "틀린 문항을 모두 정리했습니다.")]),
    closed ? null : submitButton,
    closed ? null : el("p", { className: "om-footnote" }, `${OnlineManagedRules.formatKstDateTime(task.due_at, { timeOnly: true })} 전까지는 다시 제출할 수 있어요.`),
  ]);
}

// 사진은 고르는 즉시 미리보기로 보여 주고, 여러 장을 동시에 줄이고 올린다.
const OM_PHOTO_UPLOAD_CONCURRENCY = 3;
const OM_EVIDENCE_MAX = 5;
let omPhotoSeq = 0;

function omSyncUploading() {
  omState.uploading = omState.photos.some((photo) => !photo.path);
}

function omRemovePhoto(id) {
  const index = omState.photos.findIndex((photo) => photo.id === id);
  if (index < 0) return;
  const [removed] = omState.photos.splice(index, 1);
  if (removed?.preview?.startsWith("blob:")) URL.revokeObjectURL(removed.preview);
  omSyncUploading();
  omRefreshPhotos();
}

function omBlobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function omUploadOnePhoto(task, photo, file) {
  const blob = await preparePhotoBlobForUpload(file, 1600, 0.72, 450000);
  const path = omIsLocalMock()
    ? `${task?.id || "exemptions"}/local/${Date.now()}-${photo.id}.jpg`
    : (await omRequest("upload-photo", { ...(task ? { taskId: task.id } : { purpose: "exemption" }), dataUrl: await omBlobToDataUrl(blob) })).path;
  // 올리는 사이 지웠거나 다른 과제로 옮겼으면 결과를 버린다.
  if (!omState.photos.includes(photo)) return;
  photo.path = path;
  if (blob !== file && photo.preview?.startsWith("blob:")) {
    URL.revokeObjectURL(photo.preview);
    photo.preview = URL.createObjectURL(blob);
  }
}

async function omAddPhotos(task, files, max = 10) {
  if (!files.length) return;
  const room = Math.max(0, max - omState.photos.length);
  const queue = files.slice(0, room).map((file) => {
    omPhotoSeq += 1;
    const photo = { id: `p${omPhotoSeq}`, path: "", preview: URL.createObjectURL(file) };
    omState.photos.push(photo);
    return { photo, file };
  });
  if (files.length > room) notify(`사진은 최대 ${max}장까지 올릴 수 있어요.`);
  omSyncUploading();
  omRefreshPhotos();
  let failed = 0;
  const worker = async () => {
    while (queue.length) {
      const { photo, file } = queue.shift();
      try {
        await omUploadOnePhoto(task, photo, file);
      } catch (error) {
        console.error(error);
        if (omState.photos.includes(photo)) {
          failed += 1;
          omState.photos.splice(omState.photos.indexOf(photo), 1);
          URL.revokeObjectURL(photo.preview);
        }
      }
      omSyncUploading();
      omRefreshPhotos();
    }
  };
  await Promise.all(Array.from({ length: Math.min(OM_PHOTO_UPLOAD_CONCURRENCY, queue.length) }, worker));
  if (failed) notify(failed > 1 ? `사진 ${failed}장을 올리지 못했어요. 다시 시도해주세요.` : "사진을 올리지 못했어요. 다시 시도해주세요.");
}

function omSubmitErrorMessage(error) {
  const messages = {
    photo_required: "사진을 한 장 이상 올려주세요.",
    confirm_required: "틀린 문항을 모두 정리했는지 확인해주세요.",
    count_required: "모든 종목의 개수를 입력해주세요.",
    cafe_upload_required: "카페에 영상을 올렸는지 확인해주세요.",
    not_open: "아직 열리지 않은 과제예요.",
    already_submitted_on_time: "기한 안에 낸 제출은 마감 뒤에 바꿀 수 없어요.",
    deadline_passed: '당일 자정이 지나 제출이 마감됐어요.',
    task_excused: '면제 승인된 과제예요.',
  };
  return messages[error.message] || "제출하지 못했어요. 네트워크를 확인하고 다시 시도해주세요.";
}

async function omSubmit(task, payload) {
  if (omState.submitting) return;
  omState.submitting = true;
  render();
  try {
    if (omIsLocalMock()) {
      const validation = OnlineManagedRules.validateSubmissionPayload(task.kind, payload, { fitnessItems: omState.data.config.fitnessItems, targets: task.targets });
      if (!validation.ok) throw new Error(validation.error);
      const list = omState.mockSubmissions;
      const index = list.findIndex((row) => row.task_id === task.id);
      const row = { id: `sub-${task.id}`, task_id: task.id, submitted_at: omNow().toISOString(), is_late: omNow() > new Date(task.due_at), payload: validation.payload, review_status: "unchecked" };
      if (index >= 0) list[index] = row;
      else list.push(row);
    } else {
      await omRequest(task.kind === 'daily_fitness' ? 'daily-submit' : "submit", { taskId: task.id, payload });
    }
    if (task.kind === "monthly_fitness") {
      // 월간 체력평가는 낸 뒤 같은 화면에 종목별 내 위치를 보여 준다.
      omState.records = {};
      omState.loadedAt = 0;
      notify("제출했어요. 체력평가 기록에 반영됐어요.");
      await ensureOnlineManagedOverview({ force: true });
      return;
    }
    const back = omState.taskBack || "list";
    omState.view = "list";
    omState.taskId = "";
    omState.taskBack = "list";
    omState.loadedAt = 0;
    ensureOnlineManagedOverview({ force: true });
    if (back === "home") {
      // 시안: 홈에서 낸 과제는 홈으로 돌아와 안내와 '오늘 마감 과제 완료' 카드를 보여 준다.
      omState.homeToast = { text: `${omTaskLabel(task).replace(/^\d{2}\/\d{2} /, "")}를 제출했어요.`, until: Date.now() + 6000 };
      navigate("home");
    } else {
      notify("제출했어요.");
      if (back !== "list") navigate(back);
    }
  } catch (error) {
    notify(omSubmitErrorMessage(error));
  } finally {
    omState.submitting = false;
    render();
  }
}

function omSubmitWrongNote(task) {
  if (omState.uploading) return;
  omSubmit(task, { photos: omState.photos.filter((photo) => photo.path).map((photo) => photo.path), confirmed: omState.confirmed === true });
}

// 체력 개수 입력 한 줄: 종목(아래에 목표 개수·시간) | 입력칸 | "개".
function omFitnessCountRow(row, closed, onChange) {
  const input = el("input", { type: "number", inputMode: "numeric", min: "0", max: "999", value: omState.counts[row.key] ?? "", ariaLabel: `${row.label} 한 개수`, disabled: closed });
  input.addEventListener("input", () => { omState.counts[row.key] = input.value; onChange(); });
  return el("label", { className: "om-count-row" }, [
    el("span", { className: "om-count-label" }, [
      el("strong", {}, row.label),
      el("small", {}, [row.target ? `목표 ${row.target}개` : "", row.time].filter(Boolean).join(" · ")),
    ]),
    input,
    el("span", { className: "om-count-unit", ariaHidden: "true" }, "개"),
  ]);
}

function renderOmFitness(task, data) {
  const status = omTaskStatus(task);
  const daily = task.kind === 'daily_fitness';
  const closed = ['missed', 'excused', 'upcoming'].includes(status.key) || (["done", "late"].includes(status.key) && (daily ? omNow() >= new Date(task.due_at) : omNow() > new Date(task.due_at)));
  const items = data.config.fitnessItems || [];
  const targets = task.targets || {};
  const hasTargets = items.some((item) => targets[item.key]);
  const previous = status.submission?.payload?.counts || {};
  items.forEach((item) => {
    if (omState.counts[item.key] === undefined && previous[item.key] !== undefined) omState.counts[item.key] = String(previous[item.key]);
    // 주간 체력: 아직 내지 않았으면 이번 주 목표 개수를 기본으로 채워 둔다(학생이 고쳐서 낸다).
    if (!daily && !closed && !status.submission && omState.counts[item.key] === undefined && targets[item.key]) omState.counts[item.key] = String(targets[item.key]);
  });
  const evaluation = OnlineManagedRules.evaluateFitness(items, targets, omState.counts, []);
  const cafeInput = el("input", { type: "checkbox", checked: omState.cafeUploaded });
  const submitButton = button(omState.submitting ? "제출하는 중…" : "개수 제출하기", "btn om-primary om-block", "button", () => {
    omSubmit(task, { counts: omState.counts, cafeUploaded: omState.cafeUploaded === true });
  });
  // 입력 중에는 화면 전체를 다시 그리지 않고 제출 버튼만 바꾼다(다음 칸 탭이 끊기지 않게).
  // 목표와 비교한 표시(✓·부족 개수)나 미달 경고는 띄우지 않는다: 미달을 보고 개수를 부풀리지 않게, 한 그대로 적도록 한다.
  const refresh = () => {
    const current = OnlineManagedRules.evaluateFitness(items, targets, omState.counts, []);
    submitButton.disabled = omState.submitting || !current.complete || !omState.cafeUploaded || closed;
  };
  cafeInput.addEventListener("change", () => { omState.cafeUploaded = cafeInput.checked; refresh(); });
  const countRows = evaluation.rows.map((row) => omFitnessCountRow(row, closed, refresh));
  refresh();
  return el("div", { className: "grid student-view om-tasks om-detail" }, [
    renderOmBackHead(daily ? task.title : "주간 체력 과제", daily ? '당일 자정 마감' : `${OnlineManagedRules.DOW_LABELS[OnlineManagedRules.kstWeekday(OnlineManagedRules.kstDateKey(task.due_at))]} ${OnlineManagedRules.formatKstDateTime(task.due_at, { timeOnly: true })} 마감`),
    daily ? el('p', { className: 'om-footnote' }, '전 주 미달한 주간 체력의 종목별 목표 개수를 매일 제출해요. 미제출은 벌점 1점이에요.') : null,
    ["done", "late"].includes(status.key)
      ? el("section", { className: "om-card om-submitted" }, [
          el("strong", {}, "제출했어요"),
          el("p", { className: "om-muted" }, `${OnlineManagedRules.formatKstDateTime(status.at)} 제출${closed ? "" : " · 마감 전까지 고칠 수 있어요"}`),
        ])
      : null,
    el("section", { className: "om-card" }, [
      el("span", { className: "om-eyebrow" }, daily ? '오늘 목표 (전 주 주간 목표)' : "이번 주 목표"),
      hasTargets
        ? el("div", { className: "om-target-grid" }, items.map((item) => el("div", {}, [
            el("strong", {}, targets[item.key] ? String(targets[item.key]) : "–"),
            el("small", {}, `${item.short || item.label} · ${OnlineManagedRules.fitnessTimeLabel(item, targets)}`),
          ])))
        : el("p", { className: "om-muted" }, "이번 주 목표가 아직 정해지지 않았어요. 기록한 개수는 그대로 제출할 수 있어요."),
    ]),
    el("section", { className: "om-card om-count-card" }, [
      el("span", { className: "om-eyebrow" }, "내가 한 개수"),
      ...countRows,
      daily ? null : el("p", { className: "om-count-note" }, "목표에 못 미쳐도 벌점은 없어요. 실제로 한 개수를 그대로 적어 주세요."),
    ]),
    closed
      ? null
      : el("section", { className: "om-card" }, [
          el("a", { className: "om-cafe-link", href: OnlineManagedRules.fitnessCafeUrl(data.config), target: "_blank", rel: "noopener" }, "카페 개인게시판에 영상 올리기"),
          el("label", { className: "om-confirm" }, [cafeInput, el("span", {}, "카페에 종목별 영상을 올렸어요")]),
        ]),
    closed ? null : submitButton,
    el("p", { className: "om-footnote" }, "입력한 개수와 영상이 다르면 벌점 2점"),
  ]);
}

// ===== 월간 체력평가 (매월 마지막 주). 오프라인 체력평가와 같은 종목·기록, 낸 뒤 종목별 내 위치. =====
function renderOmMonthlyFitness(task, data) {
  const R = OnlineManagedRules;
  const status = omTaskStatus(task);
  const submitted = ["done", "late"].includes(status.key);
  const closed = ["missed", "excused", "upcoming"].includes(status.key) || (submitted && omNow() > new Date(task.due_at));
  const editing = !closed && (!submitted || omState.monthlyEdit === task.id);
  const previous = status.submission?.payload?.records || {};
  const items = R.MONTHLY_FITNESS_ITEMS;
  omState.records = omState.records || {};
  items.forEach((item) => {
    if (omState.records[item.key] === undefined && previous[item.key] !== undefined && previous[item.key] !== null) omState.records[item.key] = String(previous[item.key]);
  });
  const cafeInput = el("input", { type: "checkbox", checked: omState.cafeUploaded });
  const submitButton = button(omState.submitting ? "제출하는 중…" : submitted ? "고쳐서 다시 제출" : "기록 제출하기", "btn om-primary om-block", "button", () => {
    omState.monthlyEdit = "";
    omSubmit(task, { records: { ...omState.records }, cafeUploaded: omState.cafeUploaded === true });
  });
  const refresh = () => {
    const check = R.validateSubmissionPayload("monthly_fitness", { records: omState.records, cafeUploaded: true });
    submitButton.disabled = omState.submitting || !check.ok || !omState.cafeUploaded || closed;
  };
  cafeInput.addEventListener("change", () => { omState.cafeUploaded = cafeInput.checked; refresh(); });
  const rows = items.map((item) => {
    const input = el("input", { type: "number", inputMode: item.decimals ? "decimal" : "numeric", min: "0", max: String(item.max), step: item.decimals ? "0.1" : "1",
      value: omState.records[item.key] ?? "", ariaLabel: `${item.label} 기록`, disabled: !editing });
    input.addEventListener("input", () => { omState.records[item.key] = input.value; refresh(); });
    return el("label", { className: "om-count-row" }, [
      el("span", { className: "om-count-label" }, [
        el("strong", {}, item.label),
        el("small", {}, item.optional ? "선택 · 악력계가 있을 때만" : "1분 동안 한 개수"),
      ]),
      input,
      el("span", { className: "om-count-unit", ariaHidden: "true" }, item.unit === "kg" ? "kg" : "개"),
    ]);
  });
  refresh();
  const result = data.monthlyFitness?.[task.id];
  const recorded = status.submission?.payload?.recorded;
  const rankCard = submitted
    ? el("section", { className: "om-card om-monthly-rank", ariaLabel: "종목별 내 위치" }, [
        el("span", { className: "om-eyebrow" }, `${Number(R.monthlyFitnessMonth(task).slice(5))}월 체력평가 · 종목별 내 위치`),
        recorded === "excluded"
          ? el("p", { className: "om-muted" }, "체력평가 순위 대상이 아니에요. 기록은 조교가 확인해요.")
          : recorded === "kept_offline"
            ? el("p", { className: "om-muted" }, "이번 달은 학원에서 측정한 기록이 있어 그 기록으로 순위가 나와요.")
            : el("div", { className: "om-monthly-rank-list" }, items.map((item) => {
                const rank = result?.ranks?.[item.key];
                const value = rank?.value ?? previous[item.key];
                return el("div", { className: "om-monthly-rank-row" }, [
                  el("strong", {}, item.label),
                  el("span", {}, value === null || value === undefined ? "기록 없음" : `${value}${item.unit === "kg" ? "kg" : "개"}`),
                  el("b", {}, rank?.rank ? `${rank.rank}위` : "–"),
                  el("small", {}, rank?.rank ? `/ ${rank.total}명` : ""),
                ]);
              })),
        el("p", { className: "om-footnote" }, "같은 기수·같은 성별 학생(학원 수강생 포함) 중 위치예요. 다른 학생이 기록을 내면 바뀔 수 있어요."),
        !closed && !editing ? button("기록 고치기", "btn secondary om-block", "button", () => { omState.monthlyEdit = task.id; render(); }) : null,
      ])
    : null;
  return el("div", { className: "grid student-view om-tasks om-detail" }, [
    renderOmBackHead(task.title, `${R.DOW_LABELS[R.kstWeekday(R.kstDateKey(task.due_at))]} ${R.formatKstDateTime(task.due_at, { timeOnly: true })} 마감`),
    status.key === "returned"
      ? el("section", { className: "om-card om-warn-box", role: "status" }, [el("strong", {}, "다시 제출해 주세요"), el("p", {}, status.submission?.review_note || "조교 확인이 필요해요.")])
      : null,
    rankCard,
    editing || !submitted
      ? el("section", { className: "om-card" }, [
          el("span", { className: "om-eyebrow" }, "평가 방법"),
          el("p", { className: "om-monthly-guide" }, "팔굽혀펴기·윗몸일으키기를 종목마다 1분 동안 하고, 영상으로 찍어 카페 개인게시판에 올려요. 악력은 악력계가 있을 때만 적어요."),
        ])
      : null,
    submitted && !editing ? null : el("section", { className: "om-card om-count-card" }, [el("span", { className: "om-eyebrow" }, "내 기록"), ...rows]),
    editing
      ? el("section", { className: "om-card" }, [
          el("a", { className: "om-cafe-link", href: OnlineManagedRules.fitnessCafeUrl(data.config), target: "_blank", rel: "noopener" }, "카페 개인게시판에 영상 올리기"),
          el("label", { className: "om-confirm" }, [cafeInput, el("span", {}, "카페에 종목별 영상을 올렸어요")]),
        ])
      : null,
    editing ? submitButton : null,
    el("p", { className: "om-footnote" }, "제출하면 바로 체력평가 기록에 들어가요. 영상과 기록이 다르면 벌점 2점, 마감까지 안 내면 벌점 1점이에요."),
  ]);
}

function renderOnlineManagedMypage(student) {
  ensureOnlineManagedOverview();
  return renderGroupedStudentMypage(student);
}

function renderGroupedStudentMypage(student, { lecture = false } = {}) {
  const data = lecture ? null : omState.data;
  const profile = (typeof getStudentProfile === "function" ? getStudentProfile(student.id) : null) || {};
  const track = typeof normalizeCoastGuardTrack === "function" ? normalizeCoastGuardTrack(profile.track || student.track) : (profile.track || student.track);
  const threshold = data?.config?.consultThreshold || 10;
  const row = (title, sub, onClick) => button("", "om-my-row", "button", onClick, [
    el("span", { className: "om-my-row-copy" }, [el("strong", {}, title), sub ? el("small", {}, sub) : null]),
    el("span", { className: "om-link-chevron", ariaHidden: "true" }, "›"),
  ]);
  const group = (title, rows) => {
    const items = rows.filter(Boolean);
    return items.length ? el("section", { className: "om-card om-my-group", ariaLabel: title }, [el("span", { className: "om-eyebrow" }, title), ...items]) : null;
  };
  const onlineExperience = typeof isOnlineStudentExperience === "function" && isOnlineStudentExperience(student);
  const rewardEligible = typeof studentRewardsState !== "undefined" && studentRewardsState.eligible
    && studentRewardsState.studentId === (lecture ? getRewardStudent()?.id : student.id);
  if (typeof ensureStudentPushNotificationLoaded === "function") ensureStudentPushNotificationLoaded(student, profile);
  const pushOff = typeof studentPushNotificationState !== "undefined" && !studentPushNotificationState.subscribed;
  const blockList = onlineExperience && typeof isStudentContentSafetyEnabled === "function" && isStudentContentSafetyEnabled() && typeof openStudentContentBlockList === "function";
  const showInstall = !lecture && typeof installToHomeScreen === "function" && typeof isRunningStandalone === "function" && !isRunningStandalone();
  const profileDetails = lecture ? [
    student.className && `반\u00a0${student.className}`,
    profile.gender && `성별\u00a0${profile.gender}`,
  ].filter(Boolean).join(" · ") : "";
  const profileLines = [lecture ? getStudentCategoryLabel(student) : "온라인 관리반", track, student.id, profileDetails];
  const editMessage = lecture ? "정보 수정은 ‘문의하기’를 이용해주세요." : "정보 수정은 사무실에 문의해주세요.";
  const pushDescription = pushOff ? "꺼짐" : (lecture ? "" : "마감 2시간 전·검수·벌점·면제 결과·리포트");
  return el("div", { className: `grid student-view om-tasks om-mypage student-mypage${lecture ? " lecture-student-mypage" : ""}` }, [
    lecture ? null : omSyncHeaderBell(),
    el("section", { className: "om-card om-my-profile" }, [
      el("span", { className: "om-my-avatar", ariaHidden: "true" }, String(student.name || "?").slice(0, 1)),
      el("div", {}, [
        el("strong", {}, student.name),
        ...profileLines.filter(Boolean).map((line) => el("small", { className: "om-my-profile-line" }, line)),
      ]),
      button("정보 수정", "om-my-edit", "button", () => notify(editMessage)),
    ]),
    group("학습", [
      lecture ? null : row("과제 기록·벌점", data ? `누적 ${data.penalties.total} / ${threshold}점 · 월간 리포트` : "주차별 기록 · 벌점 내역 · 월간 리포트", () => omGo("records", "mypage")),
      onlineExperience ? row("캐릭터", "스터디카페 캐릭터 꾸미기", () => navigate("study-character")) : null,
      rewardEligible && typeof openStudentRewardHistory === "function" ? row("포인트", "적립 내역 · 포인트 받는 방법", openStudentRewardHistory) : null,
    ]),
    group("설정", [
      row("앱 알림 설정", pushDescription, () => navigate("push-settings")),
      row("기타 설정", "화면 및 앱 사용 설정", () => navigate("other-settings")),
      typeof mountStudentDeviceManagement === "function" ? row("기기 등록·관리", "휴대폰·태블릿 등록 및 교체", omOpenDeviceManagement) : null,
      blockList ? row("차단한 사용자", "", openStudentContentBlockList) : null,
      showInstall ? row("앱처럼 사용하기", "홈 화면에 추가", installToHomeScreen) : null,
    ]),
    group("기타", [
      lecture && canApplyForOnlineManaged(student) ? row("온라인 관리반 신청", ONLINE_MANAGED_APPLICATION_PAYMENT_NOTICE, openOnlineManagedApplication) : null,
      lecture ? row("자주 묻는 질문", "기능 이용 방법과 문제 해결", () => navigate("faq")) : null,
      typeof openInterviewApp === "function" ? row("면접반 이동", "면접반 앱으로 이동합니다", openInterviewApp) : null,
    ]),
    el("nav", { className: "student-policy-links", ariaLabel: "개인정보 및 계정 안내" }, [
      el("a", { href: "./app-privacy.html" }, "개인정보처리방침"),
      el("span", { ariaHidden: "true" }, "·"),
      el("a", { href: "./community-guidelines.html" }, "커뮤니티 이용 규칙"),
      el("span", { ariaHidden: "true" }, "·"),
      el("a", { href: "./account-deletion.html", onclick: (event) => { event.preventDefault(); if (typeof openStudentAccountDeletion === "function") openStudentAccountDeletion(); } }, "계정 및 데이터 삭제"),
    ]),
  ]);
}

// 기기 등록·관리: 기존 마이 탭은 카드 안에서 펼치지만, 묶음 목록에서는 창으로 연다(같은 관리 화면을 쓴다).
function omOpenDeviceManagement() {
  const student = getAuthedStudent();
  const profile = getStudentProfile(student?.id);
  const panel = el("div", { className: "om-device-sheet" });
  let controller = null;
  const { modal } = openInfoModal({ title: "기기 등록·관리", className: "om-modal om-device-modal", content: panel }) || {};
  mountStudentDeviceManagement(panel, { studentId: student?.id, deviceToken: profile?.deviceToken }).then((value) => { controller = value; });
  // 창 제목과 겹치는 제목을 빼고 등록 기기 목록을 간추린다.
  const tidy = new MutationObserver(() => omCompactDeviceManager(panel));
  tidy.observe(panel, { childList: true });
  // 창을 닫으면 관리 화면을 정리한다.
  const observer = new MutationObserver(() => {
    if (!panel.isConnected) { controller?.destroy?.(); observer.disconnect(); tidy.disconnect(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return modal;
}

function omCompactDeviceManager(panel) {
  const section = panel.querySelector(".ox-device-panel");
  if (!section || section.dataset.omCompact === "1") return;
  section.dataset.omCompact = "1";
  section.querySelector(":scope > h3")?.remove();
  section.querySelectorAll(".ox-device-list li").forEach((item) => {
    // " · 이 기기" 글자는 이름 옆 작은 표시로, 등록 일시는 날짜만 남긴다.
    const mark = [...item.childNodes].find((node) => node.nodeType === 3 && node.textContent.includes("이 기기"));
    if (mark) {
      mark.remove();
      item.classList.add("om-device-current");
      item.querySelector("strong")?.appendChild(el("span", { className: "om-chip om-chip-info om-device-chip" }, "이 기기"));
    }
    const small = item.querySelector("small");
    const date = small?.textContent.match(/(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\./);
    if (date) small.textContent = `${date[1]}.${date[2]}.${date[3]} 등록`;
  });
}

// 하단 '과제' 탭을 누르면 마지막에 보던 과제 탭 안 화면(기록·시간표 등)이 아니라 항상 과제 목록부터 보여 준다.
if (typeof document !== "undefined") {
  document.addEventListener("click", (event) => {
    if (!event.target?.closest?.('.student-footer-menu [data-route="online-tasks"]')) return;
    omState.view = "list";
    omState.taskId = "";
  }, true);
}

// 알림 화면을 어디서 열었는지 기억한다(상단 종, 스터디카페 헤더 알림 등 경로와 상관없이). 뒤로 가기가 그곳으로 돌아간다.
if (typeof window !== "undefined") {
  window.addEventListener("hashchange", (event) => {
    const routeOf = (url) => { try { return new URL(url).hash.slice(1).split("?")[0]; } catch { return ""; } };
    const to = routeOf(event.newURL), from = routeOf(event.oldURL);
    if (to === "notifications" && from && from !== "notifications") omState.notifyBack = from;
  });
}

// ===== 일일 체력 과제 (시안: DailyFitness). 전 주 주간 체력 목표 개수를 매일 낸다(확정 규칙: 전 주 목표 그대로). =====
function renderOmDailyFitness(task, data) {
  const R = OnlineManagedRules;
  const status = omTaskStatus(task);
  const closed = ["missed", "excused", "upcoming"].includes(status.key) || (["done", "late"].includes(status.key) && omNow() >= new Date(task.due_at));
  const items = (data.config.fitnessItems || []).filter((item) => task.targets?.[item.key]);
  const allItems = data.config.fitnessItems || [];
  const previous = status.submission?.payload?.counts || {};
  allItems.forEach((item) => {
    if (omState.counts[item.key] === undefined && previous[item.key] !== undefined) omState.counts[item.key] = String(previous[item.key]);
  });
  const source = (data.tasks || []).find((item) => item.id === task.source_task_id);
  const cafeInput = el("input", { type: "checkbox", checked: omState.cafeUploaded });
  const submitButton = button(omState.submitting ? "제출하는 중…" : "오늘 일일 체력 제출", "btn om-primary om-block om-daily-btn", "button", () => {
    omSubmit(task, { counts: omState.counts, cafeUploaded: omState.cafeUploaded === true });
  });
  const refresh = () => {
    const current = R.evaluateFitness(allItems, task.targets || {}, omState.counts, []);
    submitButton.disabled = omState.submitting || !current.complete || !omState.cafeUploaded || closed;
  };
  cafeInput.addEventListener("change", () => { omState.cafeUploaded = cafeInput.checked; refresh(); });
  const rows = R.evaluateFitness(allItems, task.targets || {}, omState.counts, []).rows.map((row) => omFitnessCountRow(row, closed, refresh));
  // 이번 주 진행: 같은 주간 체력에서 생긴 일일 과제(월~일)를 요일별로 보여 준다.
  const weekDays = (data.tasks || []).filter((item) => item.kind === "daily_fitness" && item.source_task_id === task.source_task_id)
    .sort((a, b) => a.task_date.localeCompare(b.task_date));
  const today = R.kstDateKey(omNow());
  refresh();
  return el("div", { className: "grid student-view om-tasks om-detail om-daily-page" }, [
    renderOmBackHead("일일 체력 과제", closed ? "마감" : task.task_date === today ? "오늘 23:59 마감" : `${omDateLabel(task.task_date)} 23:59 마감`, "daily"),
    el("section", { className: "om-card om-daily-hero", ariaLabel: "오늘 목표" }, [
      el("span", {}, `오늘 목표 · ${omDateLabel(task.task_date)}`),
      el("div", { className: "om-daily-targets" }, items.length
        ? items.map((item) => el("div", {}, [el("strong", {}, `${task.targets[item.key]}개`), el("small", {}, `${item.short || item.label} · ${R.fitnessTimeLabel(item, task.targets)}`)]))
        : [el("small", {}, "목표가 아직 정해지지 않았어요.")]),
      el("p", {}, `${source ? `${source.week_number}주차 ` : "전 주 "}주간 체력에서 목표에 미달해 받은 과제예요.`),
    ]),
    ["done", "late"].includes(status.key)
      ? el("section", { className: "om-card om-submitted" }, [el("strong", {}, "오늘 제출했어요"),
          el("p", { className: "om-muted" }, `${R.formatKstDateTime(status.at, { timeOnly: true })} 제출${closed ? "" : " · 자정 전까지 고칠 수 있어요"}`)])
      : null,
    el("section", { className: "om-card om-count-card", ariaLabel: "오늘 한 개수" }, rows),
    closed ? null : el("section", { className: "om-card" }, [
      el("a", { className: "om-cafe-link", href: OnlineManagedRules.fitnessCafeUrl(data.config), target: "_blank", rel: "noopener" }, "카페 개인게시판에 영상 올리기"),
      el("label", { className: "om-confirm" }, [cafeInput, el("span", {}, "오늘 영상을 카페에 올렸어요")]),
    ]),
    weekDays.length ? el("section", { className: "om-card", ariaLabel: "이번 주 진행" }, [
      el("strong", {}, "이번 주 진행"),
      el("div", { className: "om-daily-week" }, weekDays.map((day) => {
        const key = omTaskStatus(day).key;
        const isToday = day.task_date === today;
        const cls = ["done", "late"].includes(key) ? "done" : key === "excused" ? "excused" : key === "missed" ? "missed" : isToday ? "today" : "";
        const mark = cls === "done" ? "✓" : cls === "excused" ? "면" : cls === "missed" ? "!" : isToday ? "오늘" : "";
        return el("div", {}, [R.DOW_LABELS[R.kstWeekday(day.task_date)], el("span", { className: `om-daily-day ${cls}` }, mark)]);
      })),
    ]) : null,
    closed ? null : submitButton,
    el("p", { className: "om-footnote" }, "23:59까지 안 올리면 벌점 1점이 기록돼요. 입력한 개수와 영상이 다르면 벌점 2점"),
  ]);
}
