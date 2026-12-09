// 온라인 관리반 학생 화면: 홈(오늘 마감·오늘의 공부)과 과제 탭(주간평가·오답노트·주간 체력).
// config.js의 onlineManagedTasksEnabled가 켜진 배포(테스트 주소)에서만 동작한다.
// 다른 수강생 유형과 교사 화면은 이 파일의 영향을 받지 않는다.
const OM_CAFE_URL = "https://cafe.naver.com/2026ronpark2";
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

// 전역 스위치가 꺼진 배포(운영)에서는 테스트 학번만 과제 기능이 보인다.
function isOnlineManagedTasksStudent(student = getAuthedStudent()) {
  if (!student || getStudentCategory(student) !== "online_managed") return false;
  if (isOnlineManagedTasksEnabled()) return true;
  return Boolean(window.OnlineManagedRules?.isTestStudentId(student.id));
}

function renderOnlineManagedCafeBadge(member, ranking = false) {
  if (member?.isMine !== true || !isOnlineManagedTasksStudent()) return null;
  return ranking
    ? el("span", { className: "om-cafe-badge om-cafe-ranking-badge", title: "온라인 관리반" }, "온관반")
    : el("span", { className: "om-cafe-badge", role: "img", ariaLabel: "온라인 관리반", title: "온라인 관리반" },
        el("span", { className: "om-cafe-badge-check", ariaHidden: "true" }, "✓"));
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
    exemptions: omState.mockExemptions || [],
    today: OnlineManagedRules.kstDateKey(now),
  };
}

function omRenderStanding(data) {
  const standing = OnlineManagedRules.penaltyStanding(data.penalties.total, data.config.consultThreshold || 10);
  if (!['warning', 'removal'].includes(standing.key)) return null;
  return el('section', { className: 'om-card om-warn-box', role: 'status' }, [
    el('strong', {}, `${standing.label} · 누적 ${data.penalties.total}점`),
    el('p', {}, '13점 최종 경고 · 15점 강퇴 대상이에요. 관리자와 상담해 주세요.'),
  ]);
}

function renderOmExemptions(data) {
  const labels = { pending: '승인 대기', approved: '면제 승인', rejected: '반려' };
  const rows = data.exemptions || [];
  return el('section', { className: 'om-card' }, [
    el('div', { className: 'om-exemption-head' }, [el('strong', {}, '면제·예외 신청'), button('신청하기', 'btn secondary om-small', 'button', () => omOpenExemptionForm(data))]),
    el('p', { className: 'om-muted' }, '병가·경조사 등 사유가 있으면 과제별 면제를 신청해 주세요. 승인 전까지 마감은 그대로 적용돼요.'),
    ...rows.map(row => {
      const task = data.tasks.find(t => t.id === (row.task_id || row.daily_task_id));
      return el('div', { className: 'om-exemption-row' }, [
        el('strong', {}, `${task?.title || '지난 과제'} · ${labels[row.status] || row.status}`),
        el('p', {}, row.reason),
        row.decision_note ? el('small', {}, `관리자: ${row.decision_note}`) : null,
      ]);
    }),
  ]);
}

function omOpenExemptionForm(data) {
  const tasks = [...data.tasks].sort((a, b) => Math.abs(new Date(a.due_at) - omNow()) - Math.abs(new Date(b.due_at) - omNow()));
  if (!tasks.length) return notify('신청할 과제가 아직 없어요.');
  const target = el('select', { ariaLabel: '면제 신청 과제' }, tasks.map(task => el('option', { value: task.id }, `${task.title} (${omDueText(task)})`)));
  const kind = el('select', { ariaLabel: '면제 사유 유형' }, [['sick','병가'],['family','경조사'],['other','기타']].map(([value, label]) => el('option', { value }, label)));
  const reason = el('textarea', { rows: 4, maxLength: 1000, placeholder: '면제 신청 사유를 2자 이상 적어주세요.', ariaLabel: '면제 신청 사유' });
  const error = el('p', { className: 'om-muted', role: 'status' });
  const submit = button('면제 신청하기', 'btn om-primary', 'button', async () => {
    if (submit.disabled) return;
    if (reason.value.trim().length < 2) { error.textContent = '사유를 2자 이상 적어주세요.'; return; }
    submit.disabled = true;
    const task = tasks.find(t => t.id === target.value);
    try {
      if (omIsLocalMock()) {
        const rows = omState.mockExemptions || (omState.mockExemptions = []);
        if (rows.some(e => (e.task_id || e.daily_task_id) === task.id && e.status !== 'rejected')) throw new Error('exemption_exists');
        rows.unshift({ id: `mock-ex-${Date.now()}`, student_id: getAuthedStudent().id, task_id: task.kind === 'daily_fitness' ? null : task.id,
          daily_task_id: task.kind === 'daily_fitness' ? task.id : null, kind: kind.value, reason: reason.value.trim(), status: 'pending' });
      } else await omRequest('exemption-request', { taskId: task.id, daily: task.kind === 'daily_fitness', kind: kind.value, reason: reason.value.trim() });
      closeInfoModal();
      notify('면제 신청을 보냈어요.');
      ensureOnlineManagedOverview({ force: true });
    } catch (e) {
      error.textContent = e.message === 'exemption_exists' ? '이미 신청 중이거나 승인된 과제예요.' : '신청하지 못했어요. 다시 시도해 주세요.';
      submit.disabled = false;
    }
  });
  openInfoModal({ title: '면제·예외 신청', className: 'om-modal', content: el('div', { className: 'om-exemption-form' }, [
    el('label', {}, ['과제', target]), el('label', {}, ['사유 유형', kind]), el('label', {}, ['신청 사유', reason]),
    el('p', { className: 'om-muted' }, '승인되면 해당 과제의 자동 벌점이 취소돼요. 전 주 주간 체력 면제는 연결된 일일 체력에도 적용돼요.'), error, submit,
  ]) });
}

function ensureOnlineManagedOverview(options = {}) {
  const student = getAuthedStudent();
  if (!isOnlineManagedTasksStudent(student)) return;
  if (omState.studentId !== student.id) {
    Object.assign(omState, { data: null, error: "", loadedAt: 0, studentId: student.id, view: "list", taskId: "" });
  }
  const fresh = omState.data && Date.now() - omState.loadedAt < OM_OVERVIEW_MAX_AGE_MS;
  if (omState.loading || (fresh && !options.force)) return;
  omState.loading = true;
  const request = omIsLocalMock() ? Promise.resolve(omBuildMockOverview(student)) : omRequest("overview");
  request
    .then((data) => {
      if (getAuthedStudent()?.id !== student.id) return;
      omState.data = data;
      omState.error = "";
      omState.loadedAt = Date.now();
    })
    .catch((error) => {
      omState.error = error.message === "online_managed_only" ? "온라인 관리반 학생만 이용할 수 있어요." : "과제 정보를 불러오지 못했어요.";
    })
    .finally(() => {
      omState.loading = false;
      if (["home", "online-tasks"].includes(currentRoute)) render();
    });
}

function omTaskStatus(task, data = omState.data) {
  const now = new Date(data?.now ? Math.max(new Date(data.now).getTime(), omNow().getTime()) : omNow().getTime());
  const opens = new Date(task.opens_at);
  const due = new Date(task.due_at);
  if (OnlineManagedRules.exemptionFor(task, getAuthedStudent()?.id, data?.exemptions)?.status === 'approved') return { key: 'excused' };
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
  const weekTasks = omTasksForWeek(week, data);
  const pending = weekTasks.filter((task) => ["open", "returned"].includes(omTaskStatus(task).key));
  const todayKey = OnlineManagedRules.kstDateKey(omNow());
  const todayDue = pending
    .filter((task) => (task.task_date || OnlineManagedRules.kstDateKey(task.due_at)) === todayKey)
    .sort((a, b) => new Date(a.due_at) - new Date(b.due_at))[0];
  return el("div", { className: "grid student-view student-home om-home" }, [
    omRenderDdayCard(),
    data ? omRenderStanding(data) : null,
    !data && omState.error ? omErrorCard() : null,
    !data && !omState.error ? el("section", { className: "om-card om-skeleton", ariaLabel: "과제 정보를 불러오는 중" }, [el("span"), el("span"), el("span")]) : null,
    data && todayDue ? renderOmTodayDueCard(todayDue) : null,
    data ? renderOmStudyChecklist(student, data) : null,
    data ? renderOmWeekRemaining(pending, todayDue) : null,
    data ? renderOmStage3Links(data) : null,
  ]);
}

function omRenderDdayCard() {
  const dday = typeof getAdminStudentDday === "function" ? getAdminStudentDday() : { label: COAST_GUARD_EXAM_LABEL, date: COAST_GUARD_EXAM_DATE };
  return el("section", { className: "student-dday-card" }, [
    el("div", {}, [el("span", {}, dday.label), el("strong", {}, formatDday(dday.date))]),
    el("p", {}, `${formatExamDate(dday.date)} 시험 기준`),
  ]);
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
  const copy = task.kind === "weekly_exam" ? "답안 입력" : task.kind === "wrong_note" ? "사진 찍어서 제출하기" : "개수 입력하기";
  return el("section", { className: "om-card om-today" }, [
    el("div", { className: "om-row" }, [
      el("span", { className: "om-eyebrow" }, "오늘 마감"),
      remaining ? el("span", { className: "om-chip om-chip-warn" }, remaining) : null,
    ]),
    el("strong", { className: "om-today-title" }, status.key === "returned" ? `${omTaskLabel(task)} 다시 제출` : `${omTaskLabel(task)} 제출`),
    el("p", { className: "om-muted" }, task.kind === 'daily_fitness' ? '오늘 자정까지' : `${OnlineManagedRules.formatKstDateTime(task.due_at, { timeOnly: true })}까지`),
    button(copy, "btn om-primary", "button", () => omOpenTask(task)),
  ]);
}

function renderOmStudyChecklist(student, data) {
  if (!window.ONLINE_MANAGED_CURRICULUM) return null;
  const today = OnlineManagedRules.kstDateKey(omNow());
  const { lessons } = OnlineManagedRules.lessonsForDate(window.ONLINE_MANAGED_CURRICULUM, today, student.track);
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

async function omToggleStudyItem(key, value) {
  const data = omState.data;
  if (!data) return;
  const previous = { ...(data.studyCheck || {}) };
  data.studyCheck = { ...previous, [key]: value };
  if (!value) delete data.studyCheck[key];
  render();
  if (omIsLocalMock()) {
    omState.mockStudyCheck = data.studyCheck;
    return;
  }
  try {
    const result = await omRequest("study-check", { items: data.studyCheck });
    data.studyCheck = result.items;
  } catch {
    data.studyCheck = previous;
    notify("체크를 저장하지 못했어요. 다시 시도해주세요.");
    render();
  }
}

function renderOmWeekRemaining(pending, todayDue) {
  const rest = pending.filter((task) => task !== todayDue);
  if (!rest.length && !todayDue) {
    return el("section", { className: "om-card om-week-left om-all-done" }, [
      el("div", {}, [el("strong", {}, "이번 주 과제를 모두 냈어요"), el("p", { className: "om-muted" }, "다음 과제가 열리면 여기에 보여드려요.")]),
      button("과제 탭 →", "om-link", "button", () => navigate("online-tasks")),
    ]);
  }
  if (!rest.length) return null;
  return el("section", { className: "om-card om-week-left" }, [
    el("div", {}, [
      el("strong", {}, `이번 주 남은 과제 ${rest.length}개`),
      el("p", { className: "om-muted" }, rest.map((task) => `${OnlineManagedRules.TASK_LABELS[task.kind]} (${omDueText(task).replace(" 마감", "")})`).join(" · ")),
    ]),
    button("과제 탭 →", "om-link", "button", () => navigate("online-tasks")),
  ]);
}

function omOpenTask(task) {
  if (task.kind === "weekly_exam") return omOpenWeeklyExam(task);
  omState.view = task.kind;
  omState.taskId = task.id;
  omState.photos = [];
  omState.confirmed = false;
  omState.counts = {};
  omState.cafeUploaded = false;
  if (currentRoute !== "online-tasks") navigate("online-tasks");
  else render();
  window.scrollTo?.(0, 0);
}

function omOpenWeeklyExam(task) {
  const status = omTaskStatus(task);
  if (status.key === "missed") return omOpenExamClosed(task);
  if (typeof studentGradesView !== "undefined") {
    selectedStudentExamId = task.exam_id || "";
    studentExamDraft = createStudentExamDraft();
    studentGradesView = "entry";
  }
  navigate("grades");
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
  if (["weekly_fitness", "daily_fitness"].includes(omState.view) && task) return renderOmFitness(task, data);
  omState.view = "list";
  return renderOmTaskList(data);
}

function renderOmTaskList(data) {
  const week = Math.max(1, omCurrentWeek(data));
  const R = OnlineManagedRules;
  const monday = R.weekMonday({ startDate: data.config.startDate }, week);
  const sunday = R.addDays(monday, 6);
  const fmt = (key) => {
    const [, m, d] = key.split("-").map(Number);
    return `${m}/${d}(${R.DOW_LABELS[R.kstWeekday(key)]})`;
  };
  const tasks = omTasksForWeek(week, data);
  const lastWeekOpen = omTasksForWeek(week - 1, data).filter((task) => ["open", "returned"].includes(omTaskStatus(task).key));
  const all = [...lastWeekOpen, ...tasks];
  const todo = all.filter((task) => ["open", "returned", "upcoming"].includes(omTaskStatus(task).key));
  const done = all.filter((task) => ["done", "late", "excused"].includes(omTaskStatus(task).key));
  const missed = all.filter((task) => omTaskStatus(task).key === "missed");
  const threshold = data.config.consultThreshold || 10;
  const beforeStart = omCurrentWeek(data) < 1;
  return el("div", { className: "grid student-view om-tasks" }, [
    omRenderStanding(data),
    el("section", { className: "om-tasks-head" }, [
      el("div", {}, [
        el("h2", {}, beforeStart ? "개강 전" : `${week}주차 과제`),
        el("p", { className: "om-muted" }, beforeStart ? `${fmt(data.config.startDate)} 개강` : `${fmt(monday)} ~ ${fmt(sunday)}`),
      ]),
      button("", "om-penalty-chip", "button", omOpenPenaltyModal, [`벌점 ${data.penalties.total} / ${threshold}점 `, el("span", { ariaHidden: "true" }, "›")]),
    ]),
    todo.length
      ? el("section", { className: "om-card om-task-card" }, [
          el("span", { className: "om-eyebrow" }, `해야 할 과제 ${todo.length}`),
          ...todo.map((task) => renderOmTaskRow(task)),
        ])
      : el("section", { className: "om-card om-all-done-card" }, [
          el("span", { className: "om-done-mark", ariaHidden: "true" }, "✓"),
          el("strong", {}, done.length ? "이번 주 과제를 모두 냈어요" : "이번 주 과제가 아직 없어요"),
          el("p", { className: "om-muted" }, "다음 과제가 열리면 알려드릴게요."),
        ]),
    done.length || missed.length
      ? el("section", { className: "om-card om-done-list" }, [
          ...done.map((task) => {
            const status = omTaskStatus(task);
            return el("div", { className: "om-done-row" }, [
              el("span", { className: "om-done-check", ariaHidden: "true" }, "✓"),
              el("span", {}, status.key === 'excused' ? `면제 · ${omTaskLabel(task)}` : `완료 · ${omTaskLabel(task)} (${R.formatKstDateTime(status.at)} 제출${status.key === "late" ? " · 기한 후" : ""})`),
            ]);
          }),
          ...missed.map((task) => el("div", { className: "om-done-row om-missed-row" }, [
            el("span", { className: "om-missed-mark", ariaHidden: "true" }, "!"),
            el("span", {}, `미제출 · ${omTaskLabel(task)} (마감 ${R.formatKstDateTime(task.due_at)})`),
          ])),
        ])
      : null,
    el("div", { className: "om-task-links" }, [button("지난 기록", "om-text-link", "button", () => omOpenHistoryModal(data))]),
    renderOmExemptions(data),
    renderOmStage3Links(data),
  ]);
}

function renderOmTaskRow(task) {
  const status = omTaskStatus(task);
  const R = OnlineManagedRules;
  const fitness = ["weekly_fitness", "daily_fitness"].includes(task.kind);
  const icon = status.key === "returned" ? "!" : status.key === "upcoming" ? "–" : fitness ? "0/3" : "!";
  let meta = omDueText(task);
  if (status.key === "open") {
    const remaining = R.remainingLabel(task.due_at, omNow());
    if (R.kstDateKey(task.due_at) === R.kstDateKey(omNow()) && remaining) meta = `${meta} · ${remaining}`;
  }
  if (status.key === "upcoming") meta = `${R.formatKstDateTime(task.opens_at)}에 열려요`;
  if (status.key === "returned") meta = `다시 제출해 주세요 · ${status.submission?.review_note || "조교 확인 필요"}`;
  const urgent = status.key === "returned" || (status.key === "open" && R.kstDateKey(task.due_at) === R.kstDateKey(omNow()));
  const actionLabel = task.kind === "weekly_exam" ? "답안 입력" : task.kind === "wrong_note" ? (status.key === "returned" ? "다시 제출" : "제출") : "입력";
  return el("div", { className: `om-task-row om-status-${status.key}` }, [
    el("span", { className: `om-task-icon ${urgent ? "urgent" : ""}`, ariaHidden: "true" }, icon),
    el("div", { className: "om-task-copy" }, [
      el("strong", {}, [omTaskLabel(task), fitness ? el("span", { className: "om-chip om-chip-soft" }, task.kind === 'daily_fitness' ? '매일' : "주 1회") : null]),
      el("small", { className: urgent ? "om-urgent" : "" }, meta),
    ]),
    status.key === "upcoming"
      ? null
      : button(actionLabel, urgent ? "btn om-primary om-small" : "btn secondary om-small", "button", () => omOpenTask(task)),
  ]);
}


function renderOmStage3Links(data) {
  const notices = OnlineManagedRules.buildNotices({
    studentId: getAuthedStudent()?.id, data, now: omNow(),
  });
  return el("section", { className: "om-card om-stage3-links", ariaLabel: "학습 기록 및 알림" }, [
    button("주간 시간표·진도", "btn secondary", "button", omOpenStudyWeek),
    button("월간 리포트", "btn secondary", "button", omOpenMonthlyReport),
    button(notices.length ? "과제 알림 " + notices.length + "건" : "과제 알림", "btn secondary", "button", () => omOpenNotices(notices)),
  ]);
}

function omOpenNotices(notices) {
  openInfoModal({
    title: "과제 알림", className: "om-modal",
    content: notices.length
      ? el("ul", { className: "om-report-items" }, notices.map(({ title, detail }) =>
          el("li", {}, [el("strong", {}, title), el("p", { className: "om-muted" }, detail)])))
      : el("p", { className: "om-muted" }, "최근 과제 알림이 없어요."),
  });
}

function omOpenStudyWeek() {
  const data = omState.data;
  const student = getAuthedStudent();
  const host = el("div", { className: "om-report", ariaLive: "polite" });
  openInfoModal({ title: "주간 시간표·진도", className: "om-modal om-history-modal", content: host });
  async function load(week) {
    host.replaceChildren(el("p", { className: "om-muted" }, "불러오는 중…"));
    try {
      const current = week || Math.max(1, Math.min(data.config.weekCount, omCurrentWeek(data)));
      const result = omIsLocalMock()
        ? { week: current, weekCount: data.config.weekCount, today: OnlineManagedRules.kstDateKey(omNow()),
            days: OnlineManagedRules.studyWeek(window.ONLINE_MANAGED_CURRICULUM, data.config, current, student.track) }
        : await omRequest("study-week", week ? { week } : {});
      const select = el("select", { ariaLabel: "시간표 주차", className: "om-report-week-select" });
      select.append(...Array.from({ length: result.weekCount }, (_, index) => el("option", {
        value: String(index + 1), selected: index + 1 === result.week,
      }, (index + 1) + "주차")));
      select.addEventListener("change", () => load(Number(select.value)));
      const todayItems = result.days.flatMap((day) => day.elapsed ? day.items : []);
      const completed = todayItems.filter((item) => item.completed).length;
      host.replaceChildren(select,
        el("p", { className: "om-muted" }, "오늘까지 공부 체크 " + completed + "/" + todayItems.length),
        ...result.days.map((day) => el("section", { className: "om-study-day" }, [
          el("h3", {}, day.date.slice(5) + " (" + OnlineManagedRules.DOW_LABELS[OnlineManagedRules.kstWeekday(day.date)] + ")" +
            (day.date === result.today ? " · 오늘" : "")),
          day.lessons.length ? el("ul", { className: "om-report-items" },
            day.lessons.map(({ subject, text }) => el("li", {}, [el("strong", {}, subject), " · " + text])))
            : el("p", { className: "om-muted" }, day.offDay ? "휴강" : "예정된 시청 강의 없음"),
          day.items.length ? el("ul", { className: "om-report-items" }, day.items.map((item) =>
            el("li", {}, item.label + " · " + (item.completed ? "완료" : day.elapsed ? "미완료" : "예정")))) : null,
        ])));
    } catch {
      host.replaceChildren(el("p", {}, "시간표를 불러오지 못했어요."), button("다시 시도", "btn secondary", "button", () => load(week)));
    }
  }
  load();
}

function omOpenMonthlyReport() {
  const host = el("div", { className: "om-report", ariaLive: "polite" });
  openInfoModal({ title: "월간 리포트", className: "om-modal om-history-modal", content: host });
  async function load(month) {
    host.replaceChildren(el("p", { className: "om-muted" }, "불러오는 중…"));
    try {
      let report;
      if (omIsLocalMock()) {
        const data = omState.data;
        const now = omNow();
        const selected = month || OnlineManagedRules.kstDateKey(now).slice(0, 7);
        const records = data.tasks.map((task) =>
          OnlineManagedRules.taskRecord(task, getAuthedStudent().id, now, data.submissions, data.exemptions, false))
          .filter((record) => record.date.startsWith(selected));
        report = { month: selected, firstMonth: data.config.startDate.slice(0, 7),
          lastMonth: OnlineManagedRules.weekMonday(data.config, data.config.weekCount + 1).slice(0, 7),
          records, progress: { completed: 0, planned: 0 }, rankHistory: [], penalties: [], penaltyTotal: data.penalties.total };
      } else report = await omRequest("monthly-report", month ? { month } : {});
      host.replaceChildren(omReportMonthInput(report, load), renderOmMonthlyReport(report));
    } catch {
      host.replaceChildren(el("p", {}, "리포트를 불러오지 못했어요."), button("다시 시도", "btn secondary", "button", () => load(month)));
    }
  }
  load();
}

function omOpenPenaltyModal() {
  const data = omState.data;
  const threshold = data.config.consultThreshold || 10;
  openInfoModal({
    title: `누적 벌점 ${data.penalties.total} / ${threshold}점`,
    className: "om-modal",
    content: el("div", { className: "om-modal-copy" }, [
      el("p", { className: "om-muted" }, `누적 ${threshold}점이 되면 원장님 상담이 진행돼요. 미제출·기한 미준수 1점(자동), 형식 미준수 1점, 거짓 제출 2점.`),
      el('p', {}, '13점 최종 경고 · 15점 강퇴 대상. 실제 강퇴는 관리자가 확인 후 처리해요.'),
      data.penalties.recent.length
        ? el("ul", { className: "om-penalty-list" }, data.penalties.recent.map((row) => el("li", {}, [
            el("span", { className: "om-chip om-chip-warn" }, `+${row.points}점`),
            el("span", {}, row.reason),
            el("small", { className: "om-muted" }, OnlineManagedRules.formatKstDateTime(row.created_at)),
          ])))
        : el("p", {}, "기록된 벌점이 없어요."),
    ]),
  });
}

function omOpenHistoryModal(data) {
  const week = omCurrentWeek(data);
  const past = (data.tasks || []).filter((task) => task.week_number < week).sort((a, b) => new Date(b.due_at) - new Date(a.due_at));
  const labels = { done: "완료", late: "기한 후 제출", missed: "미제출", returned: "다시 제출 필요", open: "진행 중", upcoming: "예정", excused: "면제" };
  openInfoModal({
    title: "지난 기록",
    className: "om-modal",
    content: past.length
      ? el("ul", { className: "om-history-list" }, past.map((task) => {
          const status = omTaskStatus(task, data);
          return el("li", {}, [el("span", {}, omTaskLabel(task)), el("small", { className: `om-history-${status.key}` }, labels[status.key])]);
        }))
      : el("p", {}, "아직 지난 과제가 없어요."),
  });
}

function renderOmBackHead(title, chip) {
  return el("div", { className: "om-back-head" }, [
    (() => {
      const back = button("‹", "om-back", "button", () => {
        omState.view = "list";
        omState.taskId = "";
        render();
      });
      back.setAttribute("aria-label", "과제 목록으로");
      return back;
    })(),
    el("h2", {}, title),
    chip ? el("span", { className: "om-chip om-chip-warn" }, chip) : null,
  ]);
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

function renderOmWrongNote(task) {
  const status = omTaskStatus(task);
  const closed = status.key === "missed" || (["done", "late"].includes(status.key) && omNow() > new Date(task.due_at));
  const wrong = omWrongQuestions(task);
  const photoInput = el("input", { type: "file", accept: "image/*", multiple: true, className: "om-file-input" });
  photoInput.addEventListener("change", () => {
    omAddPhotos(task, [...(photoInput.files || [])]);
    photoInput.value = "";
  });
  const confirmInput = el("input", { type: "checkbox", checked: omState.confirmed });
  confirmInput.addEventListener("change", () => { omState.confirmed = confirmInput.checked; render(); });
  const submitButton = button(omState.submitting ? "제출하는 중…" : status.key === "returned" ? "다시 제출하기" : "제출하기", "btn om-primary om-block", "button", () => omSubmitWrongNote(task));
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
      : el("section", { className: "om-card" }, [
          el("div", { className: "om-row" }, [el("strong", {}, "사진 첨부"), el("span", { className: "om-muted" }, `${omState.photos.length}장 · 최대 10장`)]),
          el("div", { className: "om-photo-grid" }, [
            ...omState.photos.map((photo, index) => el("div", { className: "om-photo" }, [
              el("img", { src: photo.preview, alt: `오답노트 ${index + 1}` }),
              button("×", "om-photo-remove", "button", () => {
                omState.photos.splice(index, 1);
                render();
              }),
            ])),
            omState.photos.length < 10
              ? el("label", { className: "om-photo-add" }, [photoInput, el("span", { ariaHidden: "true" }, "+"), el("strong", {}, omState.uploading ? "올리는 중…" : "촬영·추가")])
              : null,
          ]),
        ]),
    closed ? null : el("label", { className: "om-confirm" }, [confirmInput, el("span", {}, wrong.length ? `틀린 ${wrong.length}문항을 모두 정리했습니다.` : "틀린 문항을 모두 정리했습니다.")]),
    closed ? null : submitButton,
  ]);
}

async function omAddPhotos(task, files) {
  if (!files.length) return;
  const room = 10 - omState.photos.length;
  omState.uploading = true;
  render();
  try {
    for (const file of files.slice(0, room)) {
      const blob = await preparePhotoBlobForUpload(file, 1600, 0.72, 450000);
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      const path = omIsLocalMock()
        ? `${task.id}/local/${Date.now()}.jpg`
        : (await omRequest("upload-photo", { taskId: task.id, dataUrl })).path;
      omState.photos.push({ path, preview: dataUrl });
    }
    if (files.length > room) notify("사진은 최대 10장까지 올릴 수 있어요.");
  } catch (error) {
    console.error(error);
    notify("사진을 올리지 못했어요. 다시 시도해주세요.");
  } finally {
    omState.uploading = false;
    render();
  }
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
    notify("제출했어요.");
    omState.view = "list";
    omState.taskId = "";
    omState.loadedAt = 0;
    ensureOnlineManagedOverview({ force: true });
  } catch (error) {
    notify(omSubmitErrorMessage(error));
  } finally {
    omState.submitting = false;
    render();
  }
}

function omSubmitWrongNote(task) {
  omSubmit(task, { photos: omState.photos.map((photo) => photo.path), confirmed: omState.confirmed === true });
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
  });
  const evaluation = OnlineManagedRules.evaluateFitness(items, targets, omState.counts, []);
  const cafeInput = el("input", { type: "checkbox", checked: omState.cafeUploaded });
  const submitButton = button(omState.submitting ? "제출하는 중…" : "개수 제출하기", "btn om-primary om-block", "button", () => {
    omSubmit(task, { counts: omState.counts, cafeUploaded: omState.cafeUploaded === true });
  });
  const warnBox = el("section", { className: "om-card om-warn-box" }, [el("p")]);
  const marks = {};
  // 입력 중에는 화면 전체를 다시 그리지 않고 표시만 바꾼다(다음 칸 탭이 끊기지 않게).
  const refresh = () => {
    const current = OnlineManagedRules.evaluateFitness(items, targets, omState.counts, []);
    current.rows.forEach((row) => {
      const mark = marks[row.key];
      if (!mark) return;
      mark.className = row.value === null ? "om-count-mark" : row.met ? "om-count-mark ok" : "om-count-mark short";
      mark.textContent = row.value === null ? "" : row.met ? "✓" : String(row.diff);
    });
    const short = current.rows.filter((row) => row.target && row.value !== null && row.value < row.target);
    warnBox.hidden = !short.length;
    warnBox.querySelector("p").textContent = short.length
      ? `${short.map((row) => `${row.label}가 목표보다 ${Math.abs(row.diff)}개`).join(", ")} 적어요. ${daily ? '미달한 개수도 기록할 수 있어요.' : '이대로 내면 다음 주 월~일 매일 같은 목표 개수를 제출해야 해요 (목표 미달 자체는 벌점 없음).'}`
      : "";
    submitButton.disabled = omState.submitting || !current.complete || !omState.cafeUploaded || closed;
  };
  cafeInput.addEventListener("change", () => { omState.cafeUploaded = cafeInput.checked; refresh(); });
  const countRows = evaluation.rows.map((row) => {
    const input = el("input", { type: "number", inputMode: "numeric", min: "0", max: "999", value: omState.counts[row.key] ?? "", ariaLabel: `${row.label} 개수`, disabled: closed });
    input.addEventListener("input", () => { omState.counts[row.key] = input.value; refresh(); });
    marks[row.key] = el("span", { className: "om-count-mark" });
    return el("div", { className: "om-count-row" }, [el("strong", {}, `${row.label} (${row.minutes}분)`), input, marks[row.key]]);
  });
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
            el("small", {}, `${item.short || item.label} · ${item.minutes}분`),
          ])))
        : el("p", { className: "om-muted" }, "이번 주 목표가 아직 정해지지 않았어요. 기록한 개수는 그대로 제출할 수 있어요."),
    ]),
    el("section", { className: "om-card om-count-card" }, countRows),
    warnBox,
    closed
      ? null
      : el("section", { className: "om-card" }, [
          el("a", { className: "om-cafe-link", href: OM_CAFE_URL, target: "_blank", rel: "noopener" }, "카페 개인게시판에 영상 올리기"),
          el("label", { className: "om-confirm" }, [cafeInput, el("span", {}, "카페에 종목별 영상을 올렸어요")]),
        ]),
    closed ? null : submitButton,
    el("p", { className: "om-footnote" }, "입력한 개수와 영상이 다르면 벌점 2점"),
  ]);
}
