// 관리자 사이트: 온라인 관리반 과제 현황 · 제출물 검수 · 벌점 · 마감/과제 설정.
// config.js의 onlineManagedTasksEnabled가 켜진 배포에서만 메뉴가 보인다.
const omAdmin = {
  tab: "board",
  loading: false,
  data: null,
  error: "",
  week: 0,
  track: "",
  status: "",
  search: "",
  reviewFilter: "all",
  reviewId: "",
  photoUrls: {},
  saving: false,
};

// 전역 스위치가 켜진 배포에서는 권한이 있는 교사에게, 꺼진 배포(운영)에서는 admin 계정에게만 보인다.
function omAdminEnabled() {
  if (window.OUTING_APP_CONFIG?.onlineManagedTasksEnabled === true) return true;
  const hasTestStudents = (window.OnlineManagedRules?.TEST_STUDENT_IDS || []).length > 0;
  return hasTestStudents && typeof isTeacherAdmin === "function" && isTeacherAdmin();
}

function syncOnlineManagedAdminNav() {
  // 권한으로 이미 숨긴 메뉴는 그대로 두고, 기능이 꺼진 배포에서는 항상 숨긴다.
  if (omAdminEnabled()) return;
  document.querySelectorAll("[data-online-managed-admin-nav]").forEach((node) => {
    node.hidden = true;
  });
}

async function omAdminRequest(action, payload = {}) {
  const response = await fetch("/api/online-managed", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...payload }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) throw Object.assign(new Error(data.error || "request_failed"), { status: response.status });
  return data;
}

// 교사 로그인(8시간)이 만료되면 일반 실패 문구 대신 다시 로그인하라고 알린다.
function omAdminFailText(error, text) {
  return error?.status === 401 ? "교사 로그인 세션이 만료되었습니다. 다시 로그인해주세요." : text;
}

function omAdminLoad(options = {}) {
  if (omAdmin.loading) return;
  omAdmin.loading = true;
  omAdmin.error = "";
  omAdminRequest("admin-board", { week: options.week || omAdmin.week || undefined })
    .then((data) => {
      omAdmin.data = data;
      omAdmin.week = data.week;
    })
    .catch((error) => {
      omAdmin.error = error.status === 403 ? "이 메뉴를 볼 권한이 없어요." : omAdminFailText(error, "온관반 과제 정보를 불러오지 못했어요.");
    })
    .finally(() => {
      omAdmin.loading = false;
      if (currentRoute === "online-managed-admin") render();
    });
}

function renderOnlineManagedAdmin() {
  if (!omAdminEnabled()) return panel("온관반 과제 관리", [el("p", {}, "이 배포에서는 온관반 과제 기능이 꺼져 있어요.")]);
  if (!omAdmin.data && !omAdmin.loading && !omAdmin.error) omAdminLoad();
  const data = omAdmin.data;
  const unchecked = data ? omAdminAllSubmissions(data).filter((row) => row.review_status === "unchecked").length : 0;
  const tabs = [
    ["board", "과제 현황"],
    ["review", "제출물 검수"],
    ["penalties", "벌점"],
    ["settings", "마감·과제 설정"],
    ...(data?.isAdmin ? [["daily", "일일 체력"], ["exemptions", "면제·예외 신청"], ["reports", "월간 리포트"]] : []),
  ];
  return el("div", { className: "om-admin" }, [
    el("div", { className: "om-admin-tabs" }, tabs.map(([key, label]) => {
      const node = button("", omAdmin.tab === key ? "active" : "", "button", () => { omAdmin.tab = key; render(); }, [
        label,
        key === "review" && unchecked ? el("span", { className: "om-badge" }, String(unchecked)) : null,
        key === 'exemptions' && data?.exemptions?.some(e => e.status === 'pending') ? el('span', { className: 'om-badge' }, String(data.exemptions.filter(e => e.status === 'pending').length)) : null,
      ]);
      return node;
    })),
    omAdmin.error ? el("div", { className: "om-panel" }, [el("p", {}, omAdmin.error), button("다시 불러오기", "btn secondary", "button", () => omAdminLoad())]) : null,
    !data ? (omAdmin.error ? null : el("div", { className: "om-panel" }, [el("p", { className: "om-note" }, "불러오는 중…")])) : null,
    data && omAdmin.tab === "board" ? renderOmAdminBoard(data) : null,
    data && omAdmin.tab === "review" ? renderOmAdminReview(data) : null,
    data && omAdmin.tab === "penalties" ? renderOmAdminPenalties(data) : null,
    data && omAdmin.tab === "settings" ? renderOmAdminSettings(data) : null,
    data && data.isAdmin && omAdmin.tab === 'daily' ? renderOmAdminDaily(data) : null,
    data && data.isAdmin && omAdmin.tab === 'exemptions' ? renderOmAdminExemptions(data) : null,
    data && data.isAdmin && omAdmin.tab === "reports" ? renderOmAdminReports() : null,
  ]);
}

function omAdminWeekTasks(data) {
  return data.tasks.filter((task) => task.week_number === data.week);
}

function omAdminAllSubmissions(data) {
  return [...data.submissions, ...(data.isAdmin ? data.dailySubmissions || [] : [])];
}

function renderOmAdminDaily(data) {
  const R = OnlineManagedRules;
  const students = new Map(data.students.map(s => [s.id, s]));
  const week = el('select', { ariaLabel: '일일 체력 주차' }, Array.from({ length: data.taskWeekCount || data.config.weekCount }, (_, i) =>
    el('option', { value: String(i + 1), selected: i + 1 === data.week }, `${i + 1}주차`)));
  week.addEventListener('change', () => omAdminLoad({ week: Number(week.value) }));
  const rows = (data.dailyTasks || []).map(task => {
    const student = students.get(task.student_id);
    if (!student) return null;
    const status = omAdminCellStatus(task, student, data);
    const submission = (data.dailySubmissions || []).find(s => s.task_id === task.id);
    return el('tr', {}, [el('td', {}, student.name), el('td', {}, task.task_date),
      el('td', {}, data.config.fitnessItems.map(item => `${item.short || item.label} ${task.targets[item.key] || '–'}`).join(' / ')),
      el('td', { className: status.cls }, status.text),
      el('td', {}, submission ? button('제출물 보기', 'btn secondary om-small', 'button', () => {
        omAdmin.tab = 'review'; omAdmin.reviewFilter = 'daily_fitness'; omAdmin.reviewId = submission.id; render();
      }) : '–'),
    ]);
  }).filter(Boolean);
  return el('section', { className: 'om-panel' }, [
    el('div', { className: 'om-panel-head' }, [el('h3', {}, '일일 체력 과제'), week, button('새로고침', 'btn secondary', 'button', () => omAdminLoad())]),
    el('p', { className: 'om-note' }, '전 주 주간 체력을 제출했지만 목표에 미달한 학생만 대상이에요. 전 주 목표 개수를 월~일 매일 제출하며 당일 자정 마감, 미제출은 1점이에요.'),
    el('div', { className: 'table-wrap' }, el('table', { className: 'om-table om-daily-table' }, [
      el('thead', {}, el('tr', {}, ['학생','날짜 (당일 자정 마감)','종목별 목표','제출 상태','검수'].map(t => el('th', {}, t)))),
      el('tbody', {}, rows.length ? rows : [el('tr', {}, el('td', { colSpan: 5 }, '이번 주 일일 체력 대상이 없어요.'))]),
    ])),
  ]);
}

function renderOmAdminExemptions(data) {
  const tasks = new Map(data.tasks.map(t => [t.id, t]));
  const students = new Map(data.students.map(s => [s.id, s]));
  const labels = { pending: '승인 대기', approved: '승인', rejected: '반려' };
  const kinds = { sick: '병가', family: '경조사', other: '기타' };
  const requests = [...(data.exemptions || [])].sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || new Date(b.created_at) - new Date(a.created_at));
  return el('section', { className: 'om-panel' }, [
    el('div', { className: 'om-panel-head' }, [el('h3', {}, '면제·예외 신청'), button('새로고침', 'btn secondary', 'button', () => omAdminLoad())]),
    el('p', { className: 'om-note' }, '승인 시 해당 자동 벌점은 이력을 남기고 취소해요. 수동 벌점은 유지해요. 주간 체력 면제는 연결된 일일 체력에도 적용돼요.'),
    ...requests.map(row => {
      const task = tasks.get(row.task_id || row.daily_task_id);
      const student = students.get(row.student_id);
      const note = el('textarea', { rows: 2, maxLength: 1000, ariaLabel: `${student?.name || row.student_id} 면제 처리 사유`, placeholder: '처리 사유 (반려 시 필수)' });
      const actions = row.status === 'pending' ? el('div', { className: 'om-review-actions' }, [
        button('승인', 'btn', 'button', () => omAdminDecideExemption(row, 'approved', note.value)),
        button('반려', 'btn secondary', 'button', () => omAdminDecideExemption(row, 'rejected', note.value)),
      ]) : null;
      return el('div', { className: 'om-exemption-row' }, [
        el('strong', {}, `${student?.name || row.student_id} · ${task?.title || '지난 과제'} · ${labels[row.status]}`),
        el('p', {}, `${kinds[row.kind]} · ${row.reason}`),
        renderOmAdminEvidence(row, student),
        row.decision_note ? el('p', {}, `처리 사유: ${row.decision_note}`) : null,
        row.decided_at ? el('small', {}, `${row.decided_by} · ${OnlineManagedRules.formatKstDateTime(row.decided_at)}`) : null,
        row.status === 'pending' ? note : null, actions,
      ]);
    }),
    !requests.length ? el('p', { className: 'om-note' }, '면제 신청이 없어요.') : null,
  ]);
}

// 건강 정보라 목록에서 바로 보여 주지 않고, 누를 때마다 새 10분짜리 주소를 받아 연다.
function renderOmAdminEvidence(row, student) {
  const count = row.evidence_photos?.length || 0;
  if (!count) return row.kind === 'sick' ? el('p', { className: 'om-note' }, '첨부한 증빙 사진이 없어요.') : null;
  const photos = el('div', { className: 'om-review-photos' });
  const open = button(`증빙 사진 ${count}장 보기`, 'btn secondary', 'button', async () => {
    open.disabled = true;
    try {
      const { urls } = await omAdminRequest('admin-photo-urls', { exemptionId: row.id });
      if (!urls.length) throw new Error('photo_missing');
      photos.replaceChildren(...urls.map((url, index) => el('a', { href: url, target: '_blank', rel: 'noopener' },
        el('img', { src: url, alt: `${student?.name || row.student_id} 증빙 사진 ${index + 1}` }))));
    } catch (error) { notify(omAdminFailText(error, '사진을 불러오지 못했어요.')); }
    finally { open.disabled = false; }
  });
  return el('div', {}, [open, photos]);
}

async function omAdminDecideExemption(row, decision, note) {
  if (omAdmin.saving) return;
  if (decision === 'rejected' && !note.trim()) return notify('반려 사유를 적어주세요.');
  omAdmin.saving = true;
  try {
    const result = await omAdminRequest('admin-exemption-decide', { id: row.id, decision, note: note.trim() });
    Object.assign(row, result.exemption);
    notify(decision === 'approved' ? `면제를 승인했어요. 자동 벌점 ${result.canceled}건을 취소했어요.` : '면제 신청을 반려했어요.');
    omAdminLoad();
  } catch (error) {
    notify(error.message === 'already_decided' ? '이미 처리된 신청이에요. 새로고침해 주세요.' : '처리하지 못했어요. 다시 시도해 주세요.');
  } finally { omAdmin.saving = false; render(); }
}

function omAdminCellStatus(task, student, data) {
  const R = OnlineManagedRules;
  const now = new Date(data.now);
  const due = new Date(task.due_at);
  if (R.exemptionFor(task, student.id, data.exemptions)?.status === 'approved') return { text: '면제', cls: 'om-cell-wait' };
  if (task.kind === "weekly_exam") {
    if (!task.exam_id) return { text: "시험 연결 필요", cls: "om-cell-wait" };
    const exam = data.examStatus?.[task.id]?.[student.id];
    if (exam) {
      const late = new Date(exam.submittedAt) > due;
      return { text: `${R.formatKstDateTime(exam.submittedAt, { timeOnly: true })}${late ? " 지각" : ""}`, cls: late ? "om-cell-late" : "" };
    }
  } else {
    const submission = omAdminAllSubmissions(data).find((row) => row.task_id === task.id && row.student_id === student.id);
    if (submission) {
      if (submission.review_status === "returned") return { text: "반려", cls: "om-cell-returned", submission };
      if (task.kind === "monthly_fitness") {
        const records = submission.payload?.records || {};
        const text = R.MONTHLY_FITNESS_ITEMS.map((item) => records[item.key] ?? "-").join(" · ");
        return { text: `${text}${submission.is_late ? " 지각" : ""}`, cls: submission.is_late ? "om-cell-late" : "", submission };
      }
      if (["weekly_fitness", "daily_fitness"].includes(task.kind)) {
        const counts = submission.payload?.counts || {};
        const text = data.config.fitnessItems.map((item) => counts[item.key] ?? "-").join(" · ");
        return { text: `${text}${submission.is_late ? " 지각" : ""}`, cls: submission.is_late ? "om-cell-late" : "", submission };
      }
      return { text: `${R.formatKstDateTime(submission.submitted_at, { timeOnly: true })}${submission.is_late ? " 지각" : ""}`, cls: submission.is_late ? "om-cell-late" : "", submission };
    }
  }
  if (now < new Date(task.opens_at)) return { text: "대기", cls: "om-cell-wait" };
  if (task.kind === 'daily_fitness' ? now >= due : now > due) return { text: "미제출", cls: "om-cell-missing" };
  return { text: "미제출", cls: "om-cell-wait" };
}

function omAdminPenaltyTotal(data, studentId) {
  // 조교 화면에서 목록에 보이지 않는 일일 체력 벌점도 누적 합계에는 더한다.
  const hidden = Number(data.hiddenPenaltyPoints?.[studentId]) || 0;
  return hidden + data.penalties.filter((row) => row.student_id === studentId).reduce((sum, row) => sum + (Number(row.points) || 0), 0);
}

// 일일 체력 칸(admin만 데이터가 온다). 오늘이 이 주에 있으면 오늘 것, 아니면 낸 날/전체 날.
function omAdminDailyCell(data, student) {
  const R = OnlineManagedRules;
  const tasks = (data.dailyTasks || []).filter((task) => task.student_id === student.id);
  if (!tasks.length) return { text: "–", cls: "om-cell-wait" };
  const today = R.kstDateKey(new Date(data.now));
  const todayTask = tasks.find((task) => task.task_date === today);
  if (todayTask) {
    const cell = omAdminCellStatus(todayTask, student, data);
    if (cell.text === "면제") return { text: "오늘 면제", cls: "om-cell-wait" };
    if (cell.submission) return cell.submission.review_status === "returned" ? { text: "오늘 반려", cls: "om-cell-returned" } : { text: "오늘 ✓", cls: "" };
    return { text: "오늘 미제출", cls: "om-cell-missing" };
  }
  const closed = tasks.filter((task) => new Date(data.now) >= new Date(task.due_at));
  if (!closed.length) return { text: "대기", cls: "om-cell-wait" };
  const done = closed.filter((task) => omAdminCellStatus(task, student, data).submission).length;
  return { text: `${done}/${closed.length}일`, cls: done < closed.length ? "om-cell-missing" : "" };
}

function omAdminDailySummary(data) {
  const R = OnlineManagedRules;
  const tasks = data.dailyTasks || [];
  const students = new Map(data.students.map((student) => [student.id, student]));
  const today = R.kstDateKey(new Date(data.now));
  // 면제된 날은 대상에서 뺀다.
  const todays = tasks.filter((task) => task.task_date === today && students.has(task.student_id)
    && omAdminCellStatus(task, students.get(task.student_id), data).text !== "면제");
  const label = el("small", {}, "일일 체력 과제 (매일 23:59)");
  if (todays.length) {
    const done = todays.filter((task) => omAdminCellStatus(task, students.get(task.student_id), data).submission).length;
    return el("div", { className: "om-summary om-summary-daily" }, [label, el("strong", {}, [String(done), el("span", {}, ` / ${todays.length}명`)]),
      el("span", { className: "om-tag om-tag-info" }, `오늘 대상 ${todays.length}명`)]);
  }
  const people = new Set(tasks.filter((task) => students.has(task.student_id)).map((task) => task.student_id)).size;
  if (!people) return el("div", { className: "om-summary om-summary-daily" }, [label, el("strong", {}, "–"), el("small", {}, "이번 주 대상 없음")]);
  const closed = tasks.filter((task) => students.has(task.student_id) && new Date(data.now) >= new Date(task.due_at)
    && omAdminCellStatus(task, students.get(task.student_id), data).text !== "면제");
  const done = closed.filter((task) => omAdminCellStatus(task, students.get(task.student_id), data).submission).length;
  return el("div", { className: "om-summary om-summary-daily" }, [label, el("strong", {}, [String(done), el("span", {}, ` / ${closed.length}건`)]),
    el("span", { className: "om-tag om-tag-info" }, `이 주 대상 ${people}명`)]);
}

// 현재 필터로 보이는 학생 현황을 엑셀에서 바로 열리는 CSV(UTF-8 BOM)로 내려받는다.
function omAdminBoardCsv(headers, rows) {
  const cell = (value) => {
    let text = String(value ?? "");
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // 수식으로 해석되지 않게
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return "\ufeff" + [headers, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
}

function omAdminDownloadBoard(filename, csv) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderOmAdminBoard(data) {
  const R = OnlineManagedRules;
  const tasks = omAdminWeekTasks(data);
  const monday = R.weekMonday(data.config, data.week);
  const fmt = (key) => {
    const [, m, d] = key.split("-").map(Number);
    return `${m}/${d}(${R.DOW_LABELS[R.kstWeekday(key)]})`;
  };
  const taskOf = (kind) => tasks.find((task) => task.kind === kind);
  // 월간 체력평가는 그 달 마지막 주에만 칸을 더한다.
  const kinds = ["weekly_exam", "wrong_note", "weekly_fitness", ...(taskOf("monthly_fitness") ? ["monthly_fitness"] : [])];
  const threshold = data.config.consultThreshold || 10;
  const students = data.students.filter((student) => {
    if (omAdmin.track && R.trackGroup(student.track) !== omAdmin.track) return false;
    if (omAdmin.search && !String(student.name || "").includes(omAdmin.search)) return false;
    if (omAdmin.status === "missing") return kinds.some((kind) => taskOf(kind) && omAdminCellStatus(taskOf(kind), student, data).cls === "om-cell-missing");
    if (omAdmin.status === "consult") return omAdminPenaltyTotal(data, student.id) >= threshold - 2;
    return true;
  });
  const showDaily = Boolean(data.isAdmin);
  const summary = kinds.map((kind) => {
    const task = taskOf(kind);
    if (!task) return el("div", { className: "om-summary" }, [el("small", {}, R.TASK_LABELS[kind]), el("strong", {}, "–"), el("small", {}, "이번 주 없음")]);
    const done = data.students.filter((student) => {
      const cell = omAdminCellStatus(task, student, data);
      return cell.cls === "" || cell.cls === "om-cell-late";
    }).length;
    const now = new Date(data.now);
    const state = now < new Date(task.opens_at) ? "열리기 전" : now > new Date(task.due_at) ? `마감 · 미제출 ${data.students.length - done}명 벌점 자동` : `진행 중 · ${R.remainingLabel(task.due_at, now)}`;
    return el("div", { className: "om-summary" }, [
      el("small", {}, `${task.title} (${R.formatKstDateTime(task.due_at)})`),
      el("strong", {}, [String(done), el("span", {}, ` / ${data.students.length}`)]),
      el("span", { className: `om-tag ${now > new Date(task.due_at) ? "om-tag-warn" : "om-tag-info"}` }, state),
    ]);
  });
  const weekSelect = el("select", { ariaLabel: "주차" }, Array.from({ length: data.taskWeekCount || data.config.weekCount }, (_, i) => el("option", { value: String(i + 1), selected: i + 1 === data.week }, `${i + 1}주차`)));
  weekSelect.addEventListener("change", () => omAdminLoad({ week: Number(weekSelect.value) }));
  const trackSelect = el("select", { ariaLabel: "직렬" }, [["", "전체 직렬"], ["공채", "공채"], ["간부", "간부"], ["학특", "학특"], ["함정·일반직", "함정·일반직"]].map(([value, label]) => el("option", { value, selected: omAdmin.track === value }, label)));
  trackSelect.addEventListener("change", () => { omAdmin.track = trackSelect.value; render(); });
  const statusSelect = el("select", { ariaLabel: "상태" }, [["", "전체 상태"], ["missing", "미제출 있음"], ["consult", "상담 임박·필요"]].map(([value, label]) => el("option", { value, selected: omAdmin.status === value }, label)));
  statusSelect.addEventListener("change", () => { omAdmin.status = statusSelect.value; render(); });
  const search = el("input", { type: "search", placeholder: "이름 검색", value: omAdmin.search });
  search.addEventListener("change", () => { omAdmin.search = search.value.trim(); render(); });
  const headers = ["이름", "직렬", "주간평가", "오답노트", "주간 체력", ...(kinds.includes("monthly_fitness") ? ["월간 체력평가 (팔굽·윗몸·악력)"] : []), ...(showDaily ? ["일일 체력"] : []), "누적 벌점", "상태"];
  const exportRows = [];
  const rows = students.map((student) => {
    const total = omAdminPenaltyTotal(data, student.id);
    const standing = R.penaltyStanding(total, threshold);
    const cells = kinds.map((kind) => (taskOf(kind) ? omAdminCellStatus(taskOf(kind), student, data) : { text: "–", cls: "om-cell-wait" }));
    const daily = showDaily ? omAdminDailyCell(data, student) : null;
    exportRows.push([student.name, R.trackGroup(student.track), ...cells.map((cell) => cell.text), ...(daily ? [daily.text] : []), `${total}점`, standing.label || ""]);
    const tag = standing.label ? el('span', { className: `om-tag ${total >= 13 ? 'om-tag-danger' : 'om-tag-warn'}` }, standing.label) : null;
    return el("tr", {}, [
      el("td", {}, data.isAdmin
        ? button(student.name, "om-link om-student-detail-link", "button", () => omOpenAdminStudent(student))
        : el("strong", {}, student.name)),
      el("td", {}, R.trackGroup(student.track)),
      ...cells.map((cell) => el("td", { className: cell.cls }, cell.text)),
      daily ? el("td", { className: `om-cell-daily ${daily.cls}` }, daily.text) : null,
      el("td", { className: total >= threshold - 2 ? "om-cell-missing" : "" }, `${total} / ${threshold}`),
      el("td", {}, tag),
    ]);
  });
  const exportButton = button("엑셀 다운로드", "btn secondary om-board-export", "button", () => {
    omAdminDownloadBoard(`온관반_과제현황_${data.week}주차.csv`, omAdminBoardCsv(headers, exportRows));
  });
  exportButton.disabled = !exportRows.length;
  return el("div", { className: "om-admin" }, [
    el("div", { className: "om-summary-grid" }, showDaily ? [...summary, omAdminDailySummary(data)] : summary),
    el("section", { className: "om-panel" }, [
      el("div", { className: "om-panel-head" }, [
        el("h3", {}, `${data.week}주차 · ${fmt(monday)}~${fmt(R.addDays(monday, 6))}`),
        el("div", { className: "om-filters" }, [weekSelect, trackSelect, statusSelect, search, button("새로고침", "btn secondary", "button", () => omAdminLoad()), exportButton]),
      ]),
      el("div", { className: "table-wrap" }, el("table", { className: "om-table" }, [
        el("thead", {}, el("tr", {}, headers.map((label) => el("th", {}, label)))),
        el("tbody", {}, rows.length ? rows : [el("tr", {}, el("td", { colSpan: headers.length }, data.students.length ? "조건에 맞는 학생이 없어요." : "등록된 온라인 관리반 학생이 없어요."))]),
      ])),
      el("p", { className: "om-note" }, data.config.autoPenaltyEnabled
        ? "마감 후 미제출·기한 미준수는 벌점 1점이 자동으로 기록돼요. 주간평가는 응시 기록이 하나도 없을 때만 자동으로 부여해요."
        : "자동 벌점이 꺼져 있어요. 마감·과제 설정에서 켜면 마감 후 미제출·기한 미준수에 1점이 기록돼요."),
    ]),
  ]);
}


function omAdminStudyTime(study, month, goal) {
  const title = el("h3", {}, "스터디카페 순공시간");
  if (!study) return el("section", {}, [title, el("p", { className: "om-muted" }, "순공시간을 불러오지 못했어요.")]);
  const time = formatStudyCafeCompactDuration;
  const weekSeconds = study.week.reduce((sum, day) => sum + day.seconds, 0);
  const change = weekSeconds - study.previousWeekSeconds;
  const row = (label, seconds, max) => el("li", { className: "om-report-rank" }, [
    el("span", {}, label + " · " + time(seconds)),
    el("span", { className: "om-report-rank-bar", ariaHidden: "true" }, el("i", { style: "width:" + (max ? (seconds / max) * 100 : 0) + "%" })),
  ]);
  const weekMax = Math.max(...study.week.map((day) => day.seconds));
  // 학생이 정한 순공 챌린지 목표. 조회만 하고, 못 읽었으면(undefined) 줄을 숨긴다.
  const goalText = goal ? "하루 " + time(goal.dailyMinutes * 60) + " · 주간 " + time(goal.weeklyMinutes * 60) : "아직 정하지 않았어요";
  return el("section", {}, [
    title,
    goal === undefined ? null : el("p", { className: "om-muted" }, "본인 목표: " + goalText),
    el("div", { className: "om-report-totals" }, [
      el("span", {}, Number(month.slice(5)) + "월 합계 " + time(study.monthSeconds)),
      el("span", {}, "공부한 날 " + study.studiedDays + "일"),
      el("span", {}, "공부한 날 평균 " + time(study.studiedDays ? study.monthSeconds / study.studiedDays : 0)),
    ]),
    el("h4", {}, "최근 7일 (오늘 포함) · " + time(weekSeconds)),
    el("p", { className: "om-muted" }, "그 전 7일 " + time(study.previousWeekSeconds) + " · " +
      (change ? time(Math.abs(change)) + (change > 0 ? " 늘었어요" : " 줄었어요") : "변화 없음")),
    el("ul", { className: "om-report-items" }, study.week.map((day) => row(day.date.slice(5).replace("-", "/"), day.seconds, weekMax))),
    el("h4", {}, Number(month.slice(5)) + "월 과목별 합계"),
    study.subjects.length
      ? el("ul", { className: "om-report-items" }, study.subjects.map((item) => row(item.subject || "과목 미지정", item.seconds, study.subjects[0].seconds)))
      : el("p", { className: "om-muted" }, "이달 순공 기록이 없어요."),
    el("p", { className: "om-note" }, "스터디카페 타이머로 잰 시간만 집계하고, 하루는 새벽 4시에 바뀌어요."),
  ]);
}

function omOpenAdminStudent(student) {
  const host = el("div", { className: "om-report", ariaLive: "polite" });
  openInfoModal({ title: student.name + " 학생 상세", className: "om-modal om-history-modal", content: host });
  async function load(month) {
    host.replaceChildren(el("p", { className: "om-muted" }, "불러오는 중…"));
    try {
      const detail = await omAdminRequest("admin-student-detail", { studentId: student.id, month });
      const { report, consultations, today } = detail;
      const standing = OnlineManagedRules.penaltyStanding(report.penaltyTotal, report.consultThreshold);
      const date = el("input", { type: "date", ariaLabel: "상담 날짜", value: today, max: today, required: true });
      const time = el("input", { type: "time", ariaLabel: "상담 시각", required: true });
      const methodLabels = { phone: "전화", zoom: "ZOOM", in_person: "대면" };
      const method = el("select", { ariaLabel: "상담 방식", required: true }, [
        el("option", { value: "" }, "상담 방식 선택"),
        ...Object.entries(methodLabels).map(([value, label]) => el("option", { value }, label)),
      ]);
      const summary = el("textarea", { rows: 3, maxLength: 2000, ariaLabel: "상담 내용", placeholder: "상담 내용 (필수)" });
      const followUp = el("textarea", { rows: 2, maxLength: 1000, ariaLabel: "후속 조치", placeholder: "후속 조치 (선택)" });
      const feedback = el("p", { role: "status", className: "om-muted" });
      const journal = el("div", {});
      let pendingRequest;
      function renderJournal() {
        journal.replaceChildren(consultations.length ? el("ul", { className: "om-report-items" }, consultations.map((row) =>
          el("li", { className: "om-exemption-row" }, [
            el("strong", {}, [
              row.consulted_at ? OnlineManagedRules.formatKstDateTime(row.consulted_at) : row.consulted_on,
              row.method ? " · " + (methodLabels[row.method] || row.method) : "",
              " · " + row.created_by,
            ].join("")),
            el("p", {}, row.summary),
            row.follow_up ? el("p", {}, "후속 조치 · " + row.follow_up) : null,
          ]))) : el("p", { className: "om-muted" }, "기록된 상담이 없어요."));
      }
      renderJournal();
      const save = button("상담 기록 저장", "btn", "button", async () => {
        if (save.disabled) return;
        if (!date.value || !date.checkValidity() || !time.value || !method.value || summary.value.trim().length < 2) {
          feedback.textContent = "상담 일시·방식·내용을 확인해 주세요.";
          return;
        }
        save.disabled = true;
        const inputs = { studentId: student.id, date: date.value, time: time.value, method: method.value, summary: summary.value.trim(), followUp: followUp.value.trim() };
        const signature = JSON.stringify(inputs);
        if (pendingRequest?.signature !== signature) pendingRequest = { signature, id: crypto.randomUUID() };
        try {
          const result = await omAdminRequest("admin-consultation-add", {
            ...inputs, requestId: pendingRequest.id,
          });
          pendingRequest = null;
          showSavedConsultation(result.consultation);
        } catch {
          feedback.textContent = "저장하지 못했어요. 입력 내용을 확인하고 다시 시도해 주세요.";
        } finally { save.disabled = false; }
      });
      function showSavedConsultation(consultation) {
        consultations.unshift(consultation);
        const when = (row) => row.consulted_at ? Date.parse(row.consulted_at) : Date.parse(row.consulted_on + "T00:00:00+09:00");
        consultations.sort((a, b) => when(b) - when(a) || String(b.created_at).localeCompare(String(a.created_at)));
        renderJournal();
        summary.value = "";
        followUp.value = "";
        feedback.textContent = "상담 기록을 저장했어요.";
      }
      host.replaceChildren(
        el("p", {}, [student.id, " · " + detail.student.track, standing.label ? " · " + standing.label : ""]),
        el("section", { className: "om-report" }, [
          el("h3", {}, "관리자 상담 기록"),
          journal,
          el("div", { className: "om-exemption-form" }, [
            el("label", {}, ["상담 날짜", date]), el("label", {}, ["상담 시각", time]), el("label", {}, ["상담 방식", method]),
            summary, followUp, save, feedback,
          ]),
        ]),
        el("section", { className: "om-report" }, [
          el("h3", {}, "월간 리포트"), omReportMonthInput(report, load), omAdminStudyTime(detail.study, report.month, detail.studyGoal), renderOmMonthlyReport(report),
        ]),
      );
    } catch {
      host.replaceChildren(el("p", {}, "학생 상세를 불러오지 못했어요."), button("다시 시도", "btn secondary", "button", () => load(month)));
    }
  }
  load();
}

function omAdminReviewItems(data) {
  const taskMap = new Map(data.tasks.map((task) => [task.id, task]));
  const studentMap = new Map(data.students.map((student) => [student.id, student]));
  return omAdminAllSubmissions(data)
    .filter((row) => row.review_status === "unchecked" && taskMap.has(row.task_id) && studentMap.has(row.student_id))
    .map((row) => {
      const task = taskMap.get(row.task_id);
      let flag = "";
      if (["weekly_fitness", "daily_fitness"].includes(task.kind)) {
        const evaluation = OnlineManagedRules.evaluateFitness(data.config.fitnessItems, OnlineManagedRules.fitnessTargetsFor(task.targets, studentMap.get(row.student_id).gender), row.payload?.counts || {}, row.payload?.exempt || []);
        const close = evaluation.rows.some((item) => item.target && item.value !== null && item.value >= item.target && item.value - item.target <= 1);
        if (evaluation.underQuota) flag = "할당량 미달";
        else if (close) flag = "목표 겨우 넘김";
      }
      if (row.is_late) flag = flag ? `${flag} · 지각` : "지각";
      return { row, task, student: studentMap.get(row.student_id), flag };
    })
    .filter((item) => omAdmin.reviewFilter === "all" || item.task.kind === omAdmin.reviewFilter)
    .sort((a, b) => Number(Boolean(b.flag)) - Number(Boolean(a.flag)) || new Date(a.row.submitted_at) - new Date(b.row.submitted_at));
}

function renderOmAdminReview(data) {
  const items = omAdminReviewItems(data);
  if (!items.find((item) => item.row.id === omAdmin.reviewId)) omAdmin.reviewId = items[0]?.row.id || "";
  const current = items.find((item) => item.row.id === omAdmin.reviewId);
  const counts = { all: 0, wrong_note: 0, weekly_fitness: 0, monthly_fitness: 0 };
  omAdminAllSubmissions(data).filter((row) => row.review_status === "unchecked").forEach((row) => {
    const task = data.tasks.find((item) => item.id === row.task_id);
    if (!task) return;
    counts.all += 1;
    counts[task.kind] = (counts[task.kind] || 0) + 1;
  });
  const filterTabs = el("div", { className: "om-admin-tabs" }, [["all", "전체"], ["wrong_note", "오답노트"], ["weekly_fitness", "주간 체력"], ...(counts.monthly_fitness || omAdmin.reviewFilter === "monthly_fitness" ? [["monthly_fitness", "월간 체력평가"]] : []), ...(data.isAdmin ? [["daily_fitness", "일일 체력"]] : [])].map(([key, label]) =>
    button(`${label} ${counts[key] || 0}`, omAdmin.reviewFilter === key ? "active" : "", "button", () => { omAdmin.reviewFilter = key; omAdmin.reviewId = ""; render(); })));
  const bulk = button(`표시된 ${items.length}건 이상 없음 일괄 처리`, "btn secondary", "button", () => omAdminReviewDecision(items.map((item) => item.row.id), "ok"));
  bulk.disabled = !items.length || !data.canWrite;
  return el("div", { className: "om-admin" }, [
    el("p", { className: "om-note" }, "제출하면 바로 완료로 기록돼요. 문제가 있는 것만 골라 판정하세요. 우선 확인할 건(지각·목표 미달·겨우 넘김)이 위에 보여요."),
    el("div", { className: "om-review-layout" }, [
      el("section", { className: "om-panel" }, [
        filterTabs,
        el("div", { className: "om-review-list" }, items.length ? items.map((item) => {
          const node = button("", `om-review-item ${item.row.id === omAdmin.reviewId ? "active" : ""}`, "button", () => { omAdmin.reviewId = item.row.id; render(); }, [
            el("strong", {}, [`${item.student.name} · ${OnlineManagedRules.trackGroup(item.student.track)} `, item.flag ? el("span", { className: "om-tag om-tag-warn" }, item.flag) : null]),
            el("small", {}, `${item.task.title} · ${OnlineManagedRules.formatKstDateTime(item.row.submitted_at)}${item.task.kind === "wrong_note" ? ` · 사진 ${item.row.payload?.photos?.length || 0}장` : ""}`),
          ]);
          return node;
        }) : [el("p", { className: "om-note" }, "확인할 제출물이 없어요.")]),
        bulk,
      ]),
      current ? renderOmAdminReviewDetail(current, data) : el("section", { className: "om-panel" }, [el("p", { className: "om-note" }, "왼쪽에서 제출물을 고르세요.")]),
    ]),
  ]);
}

function renderOmAdminReviewDetail(item, data) {
  const R = OnlineManagedRules;
  const { row, task, student } = item;
  const note = el("textarea", { rows: 3, placeholder: "학생에게 남길 코멘트 (반려 시 필수)", className: "om-review-note" });
  note.style.cssText = "width:100%;border:1px solid #d9e5f2;border-radius:8px;padding:10px;box-sizing:border-box;font:inherit";
  let body;
  if (task.kind === "monthly_fitness") {
    const records = row.payload?.records || {};
    const recorded = { saved: "체력평가 기록에 반영됨", excluded: "체력평가 제외 학생 · 기록 미반영", kept_offline: "학원 측정 기록이 있어 미반영" }[row.payload?.recorded] || "";
    body = el("div", {}, [
      el("table", { className: "om-table" }, [
        el("thead", {}, el("tr", {}, ["종목", "제출 기록"].map((label) => el("th", {}, label)))),
        el("tbody", {}, R.MONTHLY_FITNESS_ITEMS.map((item) => el("tr", {}, [
          el("td", {}, item.optional ? `${item.label} (선택)` : `${item.label} (1분)`),
          el("td", {}, el("strong", {}, records[item.key] === null || records[item.key] === undefined ? "–" : `${records[item.key]}${item.unit}`)),
        ]))),
      ]),
      recorded ? el("p", { className: "om-note" }, `${recorded} · 반려하면 다시 낼 때까지 순위에서 빠져요.`) : null,
    ]);
  } else if (["weekly_fitness", "daily_fitness"].includes(task.kind)) {
    const evaluation = R.evaluateFitness(data.config.fitnessItems, R.fitnessTargetsFor(task.targets, student.gender), row.payload?.counts || {}, row.payload?.exempt || []);
    body = el("table", { className: "om-table" }, [
      el("thead", {}, el("tr", {}, ["종목", "목표", "입력 개수", "결과"].map((label) => el("th", {}, label)))),
      el("tbody", {}, evaluation.rows.map((r) => el("tr", {}, [
        el("td", {}, `${r.label} (${r.time})`),
        el("td", {}, r.target ? String(r.target) : "–"),
        el("td", {}, el("strong", {}, r.exempt ? "면제" : String(r.value ?? "–"))),
        el("td", {}, r.exempt ? "" : !r.target ? "" : r.met ? el("span", { className: "om-tag om-tag-info" }, "달성") : el("span", { className: "om-tag om-tag-warn" }, `${r.diff} 미달`)),
      ]))),
    ]);
  } else {
    const urls = omAdmin.photoUrls[row.id];
    if (!urls) {
      omAdmin.photoUrls[row.id] = [];
      omAdminRequest("admin-photo-urls", { submissionId: row.id })
        .then((result) => { omAdmin.photoUrls[row.id] = result.urls; })
        .catch((error) => { omAdmin.photoUrls[row.id] = null; notify(omAdminFailText(error, "사진을 불러오지 못했어요.")); })
        .finally(() => render());
    }
    body = el("div", { className: "om-review-photos" }, (urls || []).length
      ? urls.map((url, index) => {
          const img = el("img", { src: url, alt: `오답노트 ${index + 1}` });
          img.addEventListener("click", () => window.open(url, "_blank", "noopener"));
          return img;
        })
      : [el("p", { className: "om-note" }, "사진을 불러오는 중…")]);
  }
  const decide = (decision, needNote) => {
    if (needNote && !note.value.trim()) return notify("반려 사유를 적어주세요.");
    omAdminReviewDecision([row.id], decision, note.value.trim());
  };
  const penalty = (points, ruleKey, label) => omAdminAddPenalty(student, task, points, ruleKey, `${task.title} ${label}`, note.value.trim(), row.id);
  const actions = data.canWrite
    ? el("div", { className: "om-review-actions" }, [
        button("이상 없음", "btn", "button", () => decide("ok", false)),
        button("다시 제출 요청(반려)", "btn secondary", "button", () => decide("returned", true)),
        button("형식 미준수 (벌점 1)", "btn secondary", "button", () => penalty(1, "format", "형식 미준수")),
        button("거짓 제출 (벌점 2)", "btn secondary", "button", () => penalty(2, "false_submission", "거짓 제출")),
      ])
    : el("p", { className: "om-note" }, "판정 권한이 없어요.");
  return el("section", { className: "om-panel" }, [
    el("div", { className: "om-panel-head" }, [
      el("div", {}, [
        el("h3", {}, `${student.name} · ${task.title}`),
        el("p", { className: "om-note" }, `${R.trackGroup(student.track)} · ${R.formatKstDateTime(row.submitted_at)} 제출 · ${row.is_late ? "기한 후" : "기한 내"}`),
      ]),
      ["weekly_fitness", "daily_fitness", "monthly_fitness"].includes(task.kind) ? el("a", { className: "btn secondary", href: OnlineManagedRules.fitnessCafeUrl(data.config), target: "_blank", rel: "noopener" }, "카페 열기 ↗") : null,
    ]),
    body,
    el("strong", {}, "판정"),
    actions,
    note,
    el("p", { className: "om-note" }, "벌점 버튼은 벌점을 기록하고 이 제출물을 확인 완료로 바꿔요. 할당량 미달은 벌점 없이 다음 주 일일 체력 과제 대상이에요."),
  ]);
}

async function omAdminReviewDecision(ids, decision, note = "") {
  if (!ids.length || omAdmin.saving) return;
  omAdmin.saving = true;
  try {
    for (const daily of [false, true]) {
      const rows = daily ? omAdmin.data.dailySubmissions || [] : omAdmin.data.submissions;
      const selected = ids.filter(id => rows.some(r => r.id === id));
      if (!selected.length) continue;
      const result = await omAdminRequest(daily ? 'admin-daily-review' : 'admin-review', { submissionIds: selected, decision, note });
      const map = new Map(result.updated.map(row => [row.id, row]));
      omAdmin.data[daily ? 'dailySubmissions' : 'submissions'] = rows.map(row => map.get(row.id) || row);
    }
    notify(decision === "ok" ? `${ids.length}건을 확인 완료로 바꿨어요.` : "다시 제출을 요청했어요.");
  } catch (error) {
    notify(error.message === "note_required" ? "반려 사유를 적어주세요." : "저장하지 못했어요.");
  } finally {
    omAdmin.saving = false;
    render();
  }
}

async function omAdminAddPenalty(student, task, points, ruleKey, reason, note, submissionId) {
  if (omAdmin.saving) return;
  if (!window.confirm(`${student.name} 학생에게 벌점 ${points}점을 기록할까요?\n사유: ${reason}`)) return;
  omAdmin.saving = true;
  try {
    const daily = task?.kind === 'daily_fitness';
    const result = await omAdminRequest("admin-penalty-add", { studentId: student.id, taskId: task?.id, daily, points, ruleKey, reason: note ? `${reason} - ${note}` : reason });
    if (result.penalty) omAdmin.data.penalties.unshift(result.penalty);
    if (submissionId) {
      const review = await omAdminRequest(daily ? 'admin-daily-review' : "admin-review", { submissionIds: [submissionId], decision: "ok", note: reason, silent: true });
      const map = new Map(review.updated.map((row) => [row.id, row]));
      const key = daily ? 'dailySubmissions' : 'submissions';
      omAdmin.data[key] = omAdmin.data[key].map((row) => map.get(row.id) || row);
    }
    notify("벌점을 기록했어요.");
  } catch (error) {
    notify(omAdminFailText(error, "벌점을 기록하지 못했어요."));
  } finally {
    omAdmin.saving = false;
    render();
  }
}

function renderOmAdminPenalties(data) {
  const R = OnlineManagedRules;
  const studentMap = new Map(data.students.map((student) => [student.id, student]));
  const sourceLabel = { auto: "자동", ta: "조교", manual: "기존" };
  const rows = data.penalties
    .filter((row) => studentMap.has(row.student_id))
    .filter((row) => !omAdmin.search || String(studentMap.get(row.student_id)?.name || "").includes(omAdmin.search))
    .slice(0, 300)
    .map((row) => {
      const editable = data.canWrite && ["auto", "ta"].includes(row.source);
      return el("tr", {}, [
        el("td", {}, R.formatKstDateTime(row.created_at)),
        el("td", {}, el("strong", {}, studentMap.get(row.student_id)?.name || row.student_name)),
        el("td", {}, el("span", { className: `om-tag ${row.source === "auto" ? "om-tag-info" : "om-tag-warn"}` }, sourceLabel[row.source] || "기존")),
        el("td", {}, `${row.points}점`),
        el("td", {}, [row.reason, row.edited_at ? el("div", { className: "om-note" }, `수정: ${row.edited_by} · 원래 ${row.original_points}점 "${row.original_reason}"`) : null]),
        el("td", {}, editable ? el("div", { className: "om-review-actions" }, [
          button("수정", "mini-btn", "button", () => omAdminEditPenalty(row)),
          button("취소", "mini-btn", "button", () => omAdminCancelPenalty(row)),
        ]) : null),
      ]);
    });
  const search = el("input", { type: "search", placeholder: "이름 검색", value: omAdmin.search });
  search.addEventListener("change", () => { omAdmin.search = search.value.trim(); render(); });
  return el("section", { className: "om-panel" }, [
    el("div", { className: "om-panel-head" }, [
      el("h3", {}, "온관반 벌점 내역"),
      el("div", { className: "om-filters" }, [search]),
    ]),
    el("div", { className: "table-wrap" }, el("table", { className: "om-table" }, [
      el("thead", {}, el("tr", {}, ["일시", "이름", "구분", "점수", "사유", ""].map((label) => el("th", {}, label)))),
      el("tbody", {}, rows.length ? rows : [el("tr", {}, el("td", { colSpan: 6 }, "벌점 기록이 없어요."))]),
    ])),
    el("p", { className: "om-note" }, "자동·조교 벌점은 여기서 사유와 점수를 고치거나 취소할 수 있어요(기록은 남아요). 취소한 자동 벌점은 다시 생기지 않아요. 기존 상/벌점은 상/벌점 관리 메뉴에서 관리해요."),
  ]);
}

function omAdminEditPenalty(row) {
  const pointsInput = el("input", { type: "number", min: "1", max: "10", value: String(row.points) });
  const reasonInput = el("input", { type: "text", value: row.reason, maxLength: 200 });
  [pointsInput, reasonInput].forEach((input) => { input.style.cssText = "width:100%;height:38px;border:1px solid #d9e5f2;border-radius:8px;padding:0 10px;box-sizing:border-box"; });
  openInfoModal({
    title: "벌점 수정",
    content: el("div", { className: "om-modal-copy", style: "display:grid;gap:10px" }, [field("점수", pointsInput), field("사유", reasonInput)]),
    confirmLabel: "저장",
    onConfirm: async () => {
      try {
        const result = await omAdminRequest("admin-penalty-update", { id: row.id, points: Number(pointsInput.value), reason: reasonInput.value });
        Object.assign(row, result.penalty || {});
        closeInfoModal();
        notify("벌점을 고쳤어요.");
        render();
      } catch {
        notify("점수(1~10)와 사유를 확인해주세요.");
      }
    },
  });
}

function omAdminCancelPenalty(row) {
  const reason = window.prompt("벌점을 취소하는 사유를 적어주세요. (예: 병가 확인)");
  if (!reason || !reason.trim()) return;
  omAdminRequest("admin-penalty-cancel", { id: row.id, reason: reason.trim() })
    .then(() => {
      omAdmin.data.penalties = omAdmin.data.penalties.filter((item) => item.id !== row.id);
      notify("벌점을 취소했어요.");
      render();
    })
    .catch((error) => notify(omAdminFailText(error, "취소하지 못했어요.")));
}

function renderOmAdminSettings(data) {
  const R = OnlineManagedRules;
  const config = JSON.parse(JSON.stringify(data.config));
  const isAdmin = data.isAdmin;
  const input = (value, attrs = {}) => {
    const node = el("input", { value: value ?? "", ...attrs });
    node.disabled = !isAdmin;
    return node;
  };
  const start = input(config.startDate, { type: "date" });
  const weeks = input(config.weekCount, { type: "number", min: "1", max: "60" });
  const threshold = input(config.consultThreshold, { type: "number", min: "1", max: "99" });
  const cohort = input(config.cohort, { type: "text", placeholder: "비우면 전체 온관반" });
  const cafe = input(R.fitnessCafeUrl(config), { type: "url", autocomplete: "off" });
  const autoPenalty = el("input", { type: "checkbox", checked: config.autoPenaltyEnabled === true });
  autoPenalty.disabled = !isAdmin;
  const deadlineInputs = {};
  const deadlineRows = R.TASK_KINDS.map((kind) => {
    const dow = el("select", { disabled: !isAdmin }, R.DOW_LABELS.map((label, index) => el("option", { value: String(index), selected: config.deadlines[kind].dow === index }, label)));
    const time = input(config.deadlines[kind].time, { type: "time" });
    deadlineInputs[kind] = { dow, time };
    return el("tr", {}, [el("td", {}, R.TASK_LABELS[kind]), el("td", {}, dow), el("td", {}, time)]);
  });
  const targetInputs = {};
  const targetColumns = config.fitnessItems.flatMap((item) => [
    { key: item.key, label: `${item.short} 남`, placeholder: "" },
    { key: `${item.key}_female`, label: `${item.short} 여`, placeholder: "같음" },
    { key: `${item.key}_seconds`, label: `${item.short} 시간(초)`, placeholder: String(item.minutes * 60) },
  ]);
  const targetRows = Array.from({ length: config.weekCount }, (_, i) => i + 1).map((week) => {
    targetInputs[week] = {};
    return el("tr", {}, [
      el("td", {}, `${week}주차`),
      ...targetColumns.map(({ key, label, placeholder }) => {
        const node = input(config.fitnessTargets?.[week]?.[key] ?? "", { type: "number", min: "0", max: "999", placeholder, ariaLabel: `${week}주차 ${label}` });
        targetInputs[week][key] = node;
        return el("td", {}, node);
      }),
    ]);
  });
  const collect = () => {
    const next = { ...config, startDate: start.value, weekCount: Number(weeks.value), consultThreshold: Number(threshold.value), cohort: cohort.value.trim(), autoPenaltyEnabled: autoPenalty.checked, deadlines: {}, fitnessTargets: {} };
    R.TASK_KINDS.forEach((kind) => { next.deadlines[kind] = { dow: Number(deadlineInputs[kind].dow.value), time: deadlineInputs[kind].time.value }; });
    Object.entries(targetInputs).forEach(([week, items]) => {
      const values = {};
      Object.entries(items).forEach(([key, node]) => { if (Number(node.value) > 0) values[key] = Number(node.value); });
      if (Object.keys(values).length) next.fitnessTargets[week] = values;
    });
    return next;
  };
  const save = button(omAdmin.savingSettings ? "저장하는 중…" : "설정 저장", "btn", "button", async () => {
    if (omAdmin.savingSettings) return;
    const next = collect();
    if (!R.isDateKey(next.startDate) || R.kstWeekday(next.startDate) !== 0) return notify("1주차 시작일은 월요일이어야 해요.");
    next.fitnessCafeUrl = R.parseFitnessCafeUrl(cafe.value);
    if (!next.fitnessCafeUrl) {
      cafe.focus();
      return notify("네이버 카페 홈 주소를 입력해 주세요. (https://cafe.naver.com/카페이름)");
    }
    if ((next.startDate !== config.startDate || next.cohort !== config.cohort || next.weekCount !== config.weekCount)
      && !window.confirm("기수·시작일·주차 수를 바꾸면 학생에게 보이는 주차별 과제가 바로 바뀝니다. 저장할까요?")) return;
    omAdmin.savingSettings = true;
    save.disabled = true;
    save.textContent = "저장하는 중…";
    try {
      const result = await omAdminRequest("admin-config-save", { config: next });
      const changed = (result.created || 0) + (result.updated || 0);
      notify(changed ? `설정을 저장하고 과제 ${changed}개에 반영했어요.` : "설정을 저장했어요.");
      omAdmin.savingSettings = false;
      omAdmin.data = null;
      omAdminLoad();
    } catch (error) {
      omAdmin.savingSettings = false;
      save.disabled = false;
      save.textContent = "설정 저장";
      return notify(omAdminFailText(error, "설정을 저장하지 못했어요."));
    }
    render();
  });
  save.disabled = !isAdmin || omAdmin.savingSettings === true;
  const examOptions = [el("option", { value: "" }, "자동 연결 (시험 공개 대기)")].concat(data.exams.map((exam) => el("option", { value: exam.id }, `${exam.name}${exam.cohort ? ` (${exam.cohort}기)` : ""}`)));
  const taskRows = data.tasks.map((task) => {
    const due = input(omAdminLocalInputValue(task.due_at), { type: "datetime-local" });
    due.addEventListener("change", () => omAdminUpdateTask(task, { dueAt: new Date(`${due.value}:00+09:00`).toISOString() }));
    let examCell = "–";
    if (task.kind === "weekly_exam") {
      const select = el("select", { disabled: !isAdmin }, examOptions.map((option) => option.cloneNode(true)));
      select.value = task.exam_id || "";
      select.addEventListener("change", () => omAdminUpdateTask(task, { examId: select.value || null }));
      examCell = select;
    }
    return el("tr", {}, [
      el("td", {}, `${task.week_number}주차`),
      el("td", {}, task.title),
      el("td", {}, R.formatKstDateTime(task.opens_at)),
      el("td", {}, due),
      el("td", {}, examCell),
    ]);
  });
  return el("div", { className: "om-admin" }, [
    isAdmin ? null : el("p", { className: "om-note" }, "설정은 관리자 계정만 바꿀 수 있어요."),
    el("div", { className: "om-settings-grid" }, [
      el("section", { className: "om-panel" }, [
        el("h3", {}, "기수 일정"),
        el("label", { className: "om-form-row" }, ["1주차 시작일(월)", start]),
        el("label", { className: "om-form-row" }, ["주차 수", weeks]),
        el("label", { className: "om-form-row" }, ["기수", cohort]),
        el("label", { className: "om-form-row" }, ["체력 과제 카페 주소", cafe]),
        el("p", { className: "om-note" }, "새 반을 개설할 때 카페 주소를 바꿔 주세요. 설정을 저장하면 체력 영상 제출·검수 링크에 반영돼요."),
        el("label", { className: "om-form-row" }, ["상담 기준 벌점", threshold]),
        el("label", { className: "om-form-row" }, ["자동 벌점", el("span", { style: "display:flex;gap:8px;align-items:center" }, [autoPenalty, "마감 후 미제출·지각에 1점 자동 기록"])]),
        el("p", { className: "om-note" }, config.autoPenaltyEnabled && config.autoPenaltyEnabledAt
          ? `${R.formatKstDateTime(config.autoPenaltyEnabledAt)}에 켰어요. 이 시각 이후 마감한 과제부터 자동 벌점이 기록돼요.`
          : "켜면 저장한 시각 이후 마감하는 과제부터 기록돼요. 켜기 전에 마감한 과제는 소급하지 않아요."),
        el("p", { className: "om-note" }, `주간평가·오답노트는 ${config.examStartWeek}주차부터 생겨요. 설 연휴(7주차)는 주간평가 수요일·오답노트 목요일로 정해져 있어요.`),
      ]),
      el("section", { className: "om-panel" }, [
        el("h3", {}, "마감 시각"),
        el("table", { className: "om-table" }, [el("thead", {}, el("tr", {}, ["과제", "요일", "마감"].map((label) => el("th", {}, label)))), el("tbody", {}, deadlineRows)]),
      ]),
    ]),
    el("section", { className: "om-panel" }, [
      el("h3", {}, "주간 체력 목표"),
      el("p", { className: "om-note" }, "여 칸을 비우면 남학생 목표와 같고, 시간을 비우면 흐리게 보이는 기본 시간을 써요."),
      el("div", { className: "table-wrap" }, el("table", { className: "om-table om-target-table" }, [
        el("thead", {}, el("tr", {}, [el("th", {}, "주차"), ...targetColumns.map(({ label }) => el("th", {}, label))])),
        el("tbody", {}, targetRows),
      ])),
    ]),
    el("div", { className: "om-review-actions" }, [save]),
    el("section", { className: "om-panel" }, [
      el("h3", {}, `주차별 과제 (${data.tasks.length}개)`),
      el("p", { className: "om-note" }, "주간평가는 성적 메뉴에서 같은 기수·주차 시험을 공개하면 자동으로 연결돼요. 다른 시험을 쓸 때만 직접 고르세요. 마감 시각을 바꾸면 바로 저장돼요."),
      el("div", { className: "table-wrap" }, el("table", { className: "om-table" }, [
        el("thead", {}, el("tr", {}, ["주차", "과제", "열림", "마감", "연결 시험"].map((label) => el("th", {}, label)))),
        el("tbody", {}, taskRows.length ? taskRows : [el("tr", {}, el("td", { colSpan: 5 }, "아직 과제가 없어요. 설정을 저장하면 주차별 과제가 만들어져요."))]),
      ])),
    ]),
  ]);
}

function omAdminLocalInputValue(iso) {
  const date = new Date(new Date(iso).getTime() + 9 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 16);
}

async function omAdminUpdateTask(task, patch) {
  try {
    const result = await omAdminRequest("admin-task-update", { taskId: task.id, ...patch });
    Object.assign(task, result.task || {});
    notify("과제를 고쳤어요.");
  } catch (error) {
    notify(omAdminFailText(error, "과제를 고치지 못했어요."));
  }
  render();
}


// ===== 월간 리포트(발급형): 회차별 자동 초안 → 코멘트 확인 → 학생 앱에 발행 (admin 전용) =====
function omAdminReportsState() {
  return omAdmin.reports || (omAdmin.reports = { board: null, loading: false, error: "", period: null, selectedId: "", row: null, rowLoading: false, busy: false, filter: "" });
}

function omAdminReportsLoad(period) {
  const st = omAdminReportsState();
  st.loading = true;
  omAdminRequest("admin-report-board", period ? { period } : {})
    .then((board) => { st.board = board; st.period = board.period.index; st.error = ""; })
    .catch(() => { st.error = "월간 리포트를 불러오지 못했어요."; })
    .finally(() => { st.loading = false; if (currentRoute === "online-managed-admin") render(); });
}

function omAdminReportSelect(reportId) {
  const st = omAdminReportsState();
  st.selectedId = reportId;
  st.row = null;
  if (!reportId) return render();
  st.rowLoading = true;
  render();
  omAdminRequest("admin-report-get", { id: reportId })
    .then((result) => { if (st.selectedId === reportId) st.row = result.report; })
    .catch((error) => notify(omAdminFailText(error, "리포트를 불러오지 못했어요.")))
    .finally(() => { st.rowLoading = false; render(); });
}

async function omAdminReportAction(action, payload, success) {
  const st = omAdminReportsState();
  if (st.busy) return null;
  st.busy = true;
  render();
  try {
    const result = await omAdminRequest(action, payload);
    if (success) notify(success(result));
    return result;
  } catch (error) {
    notify(omAdminFailText(error, "처리하지 못했어요. 다시 시도해 주세요."));
    return null;
  } finally {
    st.busy = false;
    render();
  }
}

function renderOmAdminReports() {
  const st = omAdminReportsState();
  if (!st.board && !st.loading && !st.error) omAdminReportsLoad();
  const board = st.board;
  if (!board) {
    return el("section", { className: "om-panel" }, [
      el("h3", {}, "월간 리포트"),
      st.error ? el("p", {}, [st.error, " ", button("다시 불러오기", "btn secondary", "button", () => { st.error = ""; omAdminReportsLoad(); })]) : el("p", { className: "om-note" }, "불러오는 중…"),
    ]);
  }
  const md = (key) => `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
  const periodSelect = el("select", { ariaLabel: "리포트 회차" }, board.periods.map((period) => el("option", {
    value: String(period.index), selected: period.index === board.period.index,
  }, `제${period.index}회 · ${period.weekFrom}~${period.weekTo}주차 (${md(period.from)}~${md(period.to)})`)));
  periodSelect.addEventListener("change", () => { st.selectedId = ""; st.row = null; omAdminReportsLoad(Number(periodSelect.value)); });
  const drafts = board.students.filter((item) => item.report?.status === "draft").length;
  const draftButton = button(board.counts.drafted ? "초안 다시 만들기(발행 전만)" : "초안 만들기", "btn secondary", "button", async () => {
    const result = await omAdminReportAction("admin-report-draft", { period: board.period.index },
      (r) => `초안 ${r.created}개를 만들고 ${r.updated}개를 갱신했어요.${r.skipped ? ` 발행한 ${r.skipped}개는 그대로 뒀어요.` : ""}`);
    if (result) omAdminReportsLoad(board.period.index);
  });
  const publishAll = button(`학생 앱에 일괄 발행 (${drafts}명)`, "btn", "button", async () => {
    if (!window.confirm(`제${board.period.index}회 리포트 ${drafts}명을 발행합니다. 발행하면 학생 앱에 바로 보이고, 숫자는 지금 기준으로 고정돼요. 진행할까요?`)) return;
    const result = await omAdminReportAction("admin-report-publish", { period: board.period.index }, (r) => [`리포트 ${r.published}개를 발행했어요.`, omAdminPushLabel(r.push)].filter(Boolean).join(" "));
    if (result) { st.row = null; omAdminReportsLoad(board.period.index); if (st.selectedId) omAdminReportSelect(st.selectedId); }
  });
  draftButton.disabled = st.busy;
  publishAll.disabled = st.busy || !drafts;
  const statusTag = (item) => {
    const report = item.report;
    if (!report) return el("span", { className: "om-tag" }, "초안 없음");
    if (report.status === "published") {
      const edition = report.edition > 1 ? ` ${report.edition}판` : "";
      return report.viewedAt
        ? el("span", { className: "om-tag om-tag-info" }, `발행${edition} · ${OnlineManagedRules.formatKstDateTime(report.viewedAt)} 열람`)
        : el("span", { className: "om-tag om-tag-warn" }, `발행${edition} · 미열람`);
    }
    return report.reviewed ? el("span", { className: "om-tag om-tag-info" }, "확인 완료") : el("span", { className: "om-tag om-tag-warn" }, item.priority ? "확인 필요" : "자동 초안");
  };
  const viewed = board.students.filter((item) => item.report?.status === "published" && item.report.viewedAt).length;
  const published = board.students.filter((item) => item.report?.status === "published").length;
  const filterSelect = el("select", { ariaLabel: "리포트 상태" }, [["", "전체 학생"], ["unviewed", "발행 · 미열람"], ["viewed", "발행 · 열람"], ["draft", "발행 전"]].map(([value, label]) =>
    el("option", { value, selected: (st.filter || "") === value }, label)));
  filterSelect.addEventListener("change", () => { st.filter = filterSelect.value; render(); });
  const visible = board.students.filter((item) => {
    if (st.filter === "unviewed") return item.report?.status === "published" && !item.report.viewedAt;
    if (st.filter === "viewed") return item.report?.status === "published" && Boolean(item.report.viewedAt);
    if (st.filter === "draft") return item.report?.status !== "published";
    return true;
  });
  const rows = visible.map((item) => {
    const nameButton = button(item.student.name, "om-link om-student-detail-link", "button", () => omAdminReportSelect(item.report?.id || ""));
    nameButton.disabled = !item.report;
    return el("tr", { className: st.selectedId && item.report?.id === st.selectedId ? "om-row-selected" : "" }, [
      el("td", {}, [nameButton, el("small", { className: "om-note" }, ` ${OnlineManagedRules.trackGroup(item.student.track)}`)]),
      el("td", {}, item.summary.avgWrong !== null && item.summary.avgWrong !== undefined ? `${item.summary.avgWrong}개` : "–"),
      el("td", {}, item.summary.rank ? `${item.summary.rank}위` : "–"),
      el("td", {}, item.summary.rate !== null && item.summary.rate !== undefined ? `${item.summary.rate}%` : "–"),
      el("td", { className: item.summary.penaltyTotal >= (omAdmin.data?.config?.consultThreshold || 10) - 2 ? "om-cell-missing" : "" }, item.summary.penaltyTotal !== null && item.summary.penaltyTotal !== undefined ? `${item.summary.penaltyTotal}점` : "–"),
      el("td", {}, statusTag(item)),
    ]);
  });
  return el("div", { className: "om-admin" }, [
    el("section", { className: "om-panel" }, [
      el("div", { className: "om-panel-head" }, [
        el("div", {}, [el("h3", {}, "월간 리포트"), el("p", { className: "om-note" }, "4주 단위 회차마다 자동 초안을 만들고, 코멘트를 확인한 뒤 학생 앱에 발행합니다. 발행한 숫자는 그대로 보관돼요.")]),
        el("div", { className: "om-filters" }, [periodSelect, draftButton, publishAll]),
      ]),
      el("div", { className: "om-summary-grid" }, [
        el("div", { className: "om-summary" }, [el("small", {}, "자동 초안"), el("strong", {}, [String(board.counts.drafted), el("span", {}, ` / ${board.counts.students}명`)])]),
        el("div", { className: "om-summary" }, [el("small", {}, "코멘트 확인"), el("strong", {}, [String(board.counts.reviewed), el("span", {}, ` / ${board.counts.drafted}명 · 나머지는 자동 초안 그대로`)])]),
        el("div", { className: "om-summary" }, [el("small", {}, "발행"), el("strong", {}, [String(board.counts.published), el("span", {}, ` / ${board.counts.students}명`)])]),
        el("div", { className: "om-summary om-report-priority" }, (() => {
          const flagged = board.students.filter((item) => item.priority);
          const left = flagged.filter((item) => item.report && !item.report.reviewed && item.report.status !== "published").length;
          return [el("small", {}, `우선 확인 (벌점 ${(omAdmin.data?.config?.consultThreshold || 10) - 2}점 이상·제출률 80% 미만)`),
            el("strong", {}, [String(flagged.length), el("span", {}, "명")]),
            flagged.length ? el("span", { className: `om-tag ${left ? "om-tag-warn" : "om-tag-info"}` }, left ? `${left}명 남음` : "모두 확인") : null];
        })()),
        el("div", { className: "om-summary om-report-viewed" }, [el("small", {}, "학생 열람"), el("strong", {}, [String(viewed), el("span", {}, ` / ${published}명`)]),
          published ? el("span", { className: `om-tag ${published - viewed ? "om-tag-warn" : "om-tag-info"}` }, published - viewed ? `미열람 ${published - viewed}명` : "모두 열람") : null]),
      ]),
      !board.ended ? el("p", { className: "om-note" }, `이 회차는 ${md(board.period.to)}에 끝나요. 끝나기 전에 발행하면 그때까지의 기록만 담겨요.`) : null,
    ]),
    el("div", { className: "om-report-admin-layout" }, [
      el("section", { className: "om-panel" }, [
        el("div", { className: "om-panel-head" }, [el("h3", {}, ["학생별 리포트 ", el("small", { className: "om-note" }, "· 우선 확인 순")]), filterSelect]),
        el("div", { className: "table-wrap" }, el("table", { className: "om-table" }, [
          el("thead", {}, el("tr", {}, ["학생", "평균 틀린 개수", "전체 석차", "제출률", "누적 벌점", "코멘트·발행"].map((label) => el("th", {}, label)))),
          el("tbody", {}, rows.length ? rows : [el("tr", {}, el("td", { colSpan: 6 }, board.students.length ? "조건에 맞는 학생이 없어요." : "대상 학생이 없어요."))]),
        ])),
        !board.counts.drafted ? el("p", { className: "om-note" }, "아직 초안이 없어요. '초안 만들기'를 눌러 주세요.") : null,
      ]),
      renderOmAdminReportEditor(board),
    ]),
  ]);
}

// 발행 결과의 푸시 전송 요약(관리자 안내 문구).
function omAdminPushLabel(push) {
  if (!push) return "";
  if (push.skipped === "push_not_configured") return "푸시 알림은 설정되지 않아 보내지 않았어요(앱 안의 알림에는 보여요).";
  if (push.skipped === "delivery_failed") return "푸시 알림을 보내지 못했어요(앱 안의 알림에는 보여요).";
  if (push.skipped) return "";
  return push.students ? `${push.students}명에게 푸시 알림을 보냈어요.` : "알림을 켠 기기가 없어 푸시는 보내지 않았어요(앱 안의 알림에는 보여요).";
}

function renderOmAdminReportEditor(board) {
  const st = omAdminReportsState();
  if (!st.selectedId) return el("section", { className: "om-panel" }, [el("h3", {}, "코멘트 작성"), el("p", { className: "om-note" }, "왼쪽에서 학생 이름을 누르면 리포트를 미리 보고 코멘트를 고칠 수 있어요.")]);
  if (st.rowLoading || !st.row) return el("section", { className: "om-panel" }, [el("p", { className: "om-note" }, "불러오는 중…")]);
  const row = st.row;
  const textarea = el("textarea", { rows: 5, maxLength: 2000, ariaLabel: "담당 코멘트", value: row.comment ?? row.comment_draft ?? "" });
  const order = board.students.filter((item) => item.report).map((item) => item.report.id);
  const index = order.indexOf(row.id);
  const prevButton = button("이전 학생", "btn secondary", "button", () => omAdminReportSelect(order[index - 1]));
  prevButton.disabled = st.busy || index <= 0;
  const save = async (next) => {
    const result = await omAdminReportAction("admin-report-save", { id: row.id, comment: textarea.value }, () => "코멘트를 저장했어요.");
    if (!result) return;
    st.row = { ...row, ...result.report };
    omAdminReportsLoad(board.period.index);
    if (next) {
      const index = order.indexOf(row.id);
      const nextId = order[index + 1];
      if (nextId) omAdminReportSelect(nextId);
    }
  };
  const published = row.status === "published";
  const publishOne = button(published ? "다시 발행(새 판)" : "이 학생만 발행", "btn secondary", "button", async () => {
    if (!window.confirm(published ? "지금 기준 숫자와 코멘트로 다시 발행합니다(판 번호가 올라가요). 진행할까요?" : "이 학생 리포트를 발행합니다. 진행할까요?")) return;
    if (textarea.value !== (row.comment ?? row.comment_draft ?? "")) {
      const saved = await omAdminReportAction("admin-report-save", { id: row.id, comment: textarea.value });
      if (!saved) return;
    }
    const result = await omAdminReportAction("admin-report-publish", { period: board.period.index, ids: [row.id], republish: published }, (r) => r.published ? ["발행했어요.", omAdminPushLabel(r.push)].filter(Boolean).join(" ") : "발행할 리포트가 없어요.");
    if (result) { omAdminReportsLoad(board.period.index); omAdminReportSelect(row.id); }
  });
  publishOne.disabled = st.busy;
  return el("section", { className: "om-panel om-report-editor" }, [
    el("h3", {}, `${row.studentName || row.data?.student?.name || ""} · 제${row.period_index}회`),
    published ? el("p", { className: "om-note om-report-issue-state" }, [
      `${row.edition || 1}판 · ${OnlineManagedRules.formatKstDateTime(row.published_at)} 발행 · `,
      row.viewed_at ? `${OnlineManagedRules.formatKstDateTime(row.viewed_at)} 학생 열람` : "학생이 아직 열어 보지 않았어요",
    ]) : null,
    el("label", { className: "om-report-comment" }, [
      el("span", {}, ["담당 코멘트 ", el("small", { className: "om-note" }, "· 자동 초안을 고쳐 쓰세요")]),
      textarea,
    ]),
    el("p", { className: "om-note" }, "자동 초안은 성적 변화·제출률·공부 체크·벌점으로 만들어져요. 고치지 않으면 초안 그대로 발행돼요."),
    el("div", { className: "om-review-actions" }, [
      prevButton,
      button("저장", "btn secondary", "button", () => save(false)),
      button("저장하고 다음 학생", "btn", "button", () => save(true)),
      publishOne,
    ]),
    el("div", { className: "om-report-preview" }, [renderOmIssuedReport(row, { preview: true, studentName: row.studentName })]),
  ]);
}
