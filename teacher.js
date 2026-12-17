const teacherFilters = {
  query: "",
  sort: "name",
};
const studentAdminFilters = {
  query: "",
  category: "all",
};
const deviceHistoryFilters = {
  query: "",
  eventType: "all",
};
const studentPushAdminState = {
  loading: false,
  loaded: false,
  sending: false,
  error: "",
  messages: [],
  subscribedStudentIds: new Set(),
  selectedStudentIds: new Set(),
};
const STUDY_CAFE_ADMIN_SAFETY_REFRESH_INTERVAL_MS = 60 * 1000;
const STUDY_CAFE_ADMIN_REALTIME_REFRESH_DELAY_MS = 350;
const studyCafeAdminHistoryDefaultRange = getStudyCafeAdminDefaultHistoryRange();
const studyCafeAdminState = {
  loading: false,
  loaded: false,
  error: "",
  data: null,
  lastLoadedAt: 0,
  refreshTimer: null,
  realtimeChannel: null,
  realtimeRefreshTimer: null,
  lifecycleRefreshBound: false,
  actionStudentId: "",
  section: "public",
  activeRoomIndex: 0,
  activePrivateRoomId: "",
  preview: null,
  history: {
    loading: false,
    loaded: false,
    error: "",
    startDate: studyCafeAdminHistoryDefaultRange.startDate,
    endDate: studyCafeAdminHistoryDefaultRange.endDate,
    data: null,
    selectedStudentId: "",
    detailLoading: false,
    detailError: "",
    detailStudent: null,
    detailRequestToken: 0,
  },
};
let previewStudentId = "";
let penaltySortMode = "id";
let editingNoticeId = "";
let noticeImageDraft = null;
let noticeImageRemovalRequested = false;
let trackOptionDraft = null;
let gradeManagementMode = "weekly";
let gradeManagementTrackFilter = "";
let gradeManagementStudentQuery = "";
let gradeManagementSelectedStudentId = "";
let weeklyExamGradeWeekManuallySelected = false;
let weeklyExamGradeLastAutoCohort = "";
let finalExamGradeFilters = { round: "1" };
let studentPreviewFinalRoundByStudent = {};
let studentPreviewGradeTypeByStudent = {};
let studentPreviewWeeklyExamByStudent = {};
let weeklyExamMode = "lookup";
let weeklyExamSelectedId = "";
let weeklyExamSelectedSectionId = "";
let weeklyExamAnswerScoped = false;
let weeklyExamSelectedCohort = DEFAULT_STUDENT_COHORT;
let weeklyExamGradeFilters = { examId: "", track: "", subject: "", weekNumber: "" };
let weeklyExamAutoCreatingCohorts = new Set();
let attendanceHolidayCalendarMonth = "";
let attendanceHolidayDraftMonths = new Map();
let attendanceHolidaySavedMessage = "";
let selectedAttendanceDateKey = "";
const WEEKLY_EXAM_TRACK_ALL = "전체";
const WEEKLY_EXAM_WEEK_COUNT = 14;
const WEEKLY_EXAM_SUBJECTS = ["해사법규", "해양경찰학개론", "형사법", "형사법(공판)", "해사영어", "항해학", "기관학"];
const WEEKLY_EXAM_HISTORY_DETAIL = "weekly-exam-problem-detail";
const penaltyPeriodFilter = {
  start: "",
  end: "",
};
const LATE_ATTENDANCE_PENALTY_POINTS = 5;
const LATE_ATTENDANCE_PENALTY_REASON = "지각 - 출석 미인증";
const NOT_RETURNED_PENALTY_REASON_PREFIX = "외출 후 미복귀";
const PENALTY_PRESETS = [
  { reason: "주간과제 미제출", points: 10 },
  { reason: "개인사유", points: 5 },
  { reason: "오후 지각", points: 5 },
  { reason: "저녁 지각", points: 5 },
  { reason: "일일과제 미제출", points: 5 },
  { reason: "무단이탈", points: 10 },
];

function renderTeacherAuthLoading() {
  return el("div", { className: "grid" }, [
    el("section", { className: "student-auth-card teacher-auth-card" }, [
      el("div", {}, [
        el("span", {}, "교사 인증"),
        el("h2", {}, "세션 확인 중"),
        el("p", {}, "관리 화면 접근 권한을 확인하고 있습니다."),
      ]),
    ]),
  ]);
}

function renderTeacherAuth() {
  const usernameInput = input("username", "text", "교사 아이디", "admin");
  const passwordInput = input("password", "password", "교사 비밀번호");
  const result = el("div", { className: "student-auth-result", ariaLive: "polite" });
  const submitButton = button("로그인", "btn");
  const form = el("form", { className: "student-auth-card teacher-auth-card" }, [
    el("div", {}, [
      el("span", {}, "교사 인증"),
      el("h2", {}, "관리자 로그인"),
      el("p", {}, "교사용 관리 화면은 비밀번호 확인 후 사용할 수 있습니다."),
    ]),
    field("아이디", usernameInput),
    field("비밀번호", passwordInput),
    result,
    submitButton,
  ]);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const username = String(formData(form).username || "").trim();
    const password = String(formData(form).password || "");
    if (!username || !password) {
      result.className = "student-auth-result error";
      result.textContent = "아이디와 비밀번호를 입력해주세요.";
      return;
    }

    submitButton.disabled = true;
    submitButton.textContent = "확인 중...";
    result.textContent = "";

    try {
      const response = await fetch("/api/teacher-login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await response.json().catch(() => ({ ok: false }));

      if (!data.ok) {
        result.className = "student-auth-result error";
        if (data.error === "manager_ip_store_not_configured") {
          result.textContent = "장학생 PC 등록을 위해 Supabase 서비스 키 설정이 필요합니다.";
        } else if (data.error === "manager_ip_store_unavailable" || data.error === "manager_ip_register_failed") {
          result.textContent = "장학생 PC 등록 정보를 저장하지 못했습니다. Supabase 스키마를 확인해주세요.";
        } else if (response.status === 503) {
          result.textContent = "서버에 교사 계정이 설정되어 있지 않습니다.";
        } else if (response.status === 403) {
          result.textContent = "이 장학생 계정은 등록된 사무실 PC에서만 로그인할 수 있습니다.";
        } else {
          result.textContent = "아이디 또는 비밀번호가 일치하지 않습니다.";
        }
        return;
      }

      teacherAuth.authenticated = true;
      teacherAuth.checked = true;
      teacherAuth.user = data.user || null;
      if (!canUseRoute(currentRoute)) currentRoute = firstAllowedTeacherRoute();
      render();
      notify("교사 로그인이 완료되었습니다. 데이터를 불러오는 중입니다.");
      initRemoteStore();
    } catch (error) {
      console.error(error);
      result.className = "student-auth-result error";
      result.textContent = "로그인 요청 중 오류가 발생했습니다.";
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = "로그인";
    }
  });

  return el("div", { className: "grid" }, [form]);
}

async function logoutTeacher() {
  studyCafeAdminState.preview?.element.close();
  if (document.querySelector(".study-cafe-feedback-admin-modal, .bot-admin-modal")) closeInfoModal();
  try {
    await fetch("/api/teacher-logout", { method: "POST", credentials: "same-origin" });
  } catch (error) {
    console.error(error);
  }

  teacherAuth.authenticated = false;
  resetTeacherMenuDataLoads();
  teacherAuth.checked = true;
  teacherAuth.user = null;
  studentPersonSearch = null;
  studentPersonHistory = null;
  await stopTeacherOutingRealtimeSync();
  await resetStudyCafeAdminStateAfterLogout();
  render();
  notify("로그아웃되었습니다.");
}

function renderTeacher() {
  applyAutoApprovalForReturnedOutings();
  const selected = selectedStudentCohortCount();
  const cohortOutings = getTeacherOutingsInCohort(selected.value);
  const activeOutings = cohortOutings.filter(isActiveOuting);
  const todayEarlyLeaves = cohortOutings.filter(isTodayEarlyLeave);
  const activeOutingCases = cohortOutings.filter(isActiveOuting);
  const returnedTodayCases = cohortOutings.filter((outing) => isToday(getOutingReturnedAt(outing)));
  const visibleOutings = getFilteredTeacherOutings(selected.value);
  const pendingOutings = visibleOutings.filter(isActionRequired);
  const completedOutings = visibleOutings.filter((outing) => !isActionRequired(outing));

  return el("div", { className: "grid" }, [
    el("div", { className: "stat-groups" }, [
      studentCountStatGroup(),
      statGroup("외출 인원", [
        stat("외출 중 학생", countOutingStudents(activeOutings), "명", {
          onClick: () => scrollToFirstOuting(activeOutings, "outing-pending-section"),
        }),
        stat("조퇴 인원", countOutingStudents(todayEarlyLeaves), "명", {
          onClick: () => scrollToFirstOuting(todayEarlyLeaves, "outing-pending-section"),
        }),
      ]),
      statGroup("외출 건수", [
        stat("진행 중", activeOutingCases.length, "건", {
          onClick: () => scrollToPanel("outing-pending-section"),
        }),
        stat("외출 중", activeOutings.length, "건", {
          onClick: () => scrollToFirstOuting(activeOutings, "outing-pending-section"),
        }),
        stat("오늘 복귀", returnedTodayCases.length, "건", {
          onClick: () => scrollToFirstOuting(returnedTodayCases, "outing-completed-section"),
        }),
      ]),
    ]),
    panel("외출 신청 전체 관리", [
      el("p", { className: "subtle" }, "신청 내용, 사진 인증, 복귀 시간, 교사 판단을 이 페이지에서 확인하고 처리합니다."),
      teacherFilterControls(),
      visibleOutings.length
        ? el("div", { className: "teacher-sections" }, [
            teacherOutingSection("처리 필요", pendingOutings, { teacher: true, approvalColumns: false }, "outing-pending-section"),
            completedTeacherOutingSections(completedOutings, { teacher: true }, "outing-completed-section"),
          ])
        : el("div", { className: "empty" }, cohortOutings.length ? "검색 결과가 없습니다." : "아직 외출 신청이 없습니다."),
    ]),
  ]);
}

function renderStudyCafeAdmin() {
  if (!hasTeacherPermission("study_cafe.read")) return renderForbidden();
  requestStudyCafeAdminDashboard();
  ensureStudyCafeAdminRefresh();

  const data = studyCafeAdminState.data;
  const summary = data?.summary || {};
  const members = Array.isArray(data?.members) ? data.members : [];
  const privateRooms = Array.isArray(data?.privateRooms) ? data.privateRooms : [];
  const canWrite = hasTeacherPermission("study_cafe.write");
  const section = studyCafeAdminState.section || "public";
  const refresh = button("새로고침", "btn secondary", "button", () => loadStudyCafeAdminDashboard({ force: true }));
  refresh.disabled = studyCafeAdminState.loading;
  const page = el("div", { className: "grid study-cafe-admin-page" }, [
    el("section", { className: "study-cafe-admin-head" }, [
      el("div", {}, [
        el("h2", {}, "스터디카페 운영"),
        el("p", {}, "3D 열람실과 좌석 이용 현황을 확인하세요."),
      ]),
      el("div", { className: "study-cafe-admin-head-actions" }, [
        button("스터디카페 열기", "btn study-cafe-admin-open-preview", "button", openStudyCafeAdminPreview),
        renderStudyCafeBotAdminEntry(),
        renderStudyCafeFeedbackAdminEntry(),
      ]),
    ]),
    el("div", { className: "study-cafe-admin-overview-head" }, [
      el("h3", {}, "오늘 이용 현황"),
      el("div", {}, [
        el("span", { role: "status" }, studyCafeAdminState.loading ? "갱신 중" : studyCafeAdminState.lastLoadedAt
          ? `${formatStudyCafeAdminClock(studyCafeAdminState.lastLoadedAt)} 기준` : ""),
        refresh,
      ]),
    ]),
    data ? el("section", { className: "study-cafe-admin-stats", ariaLabel: "스터디카페 오늘 요약" }, [
      renderStudyCafeAdminStat("온라인 학생", summary.onlineStudentCount || 0, "명"),
      renderStudyCafeAdminStat("좌석 배정", summary.seatedCount || 0, "명"),
      renderStudyCafeAdminStat("집중 중", summary.studyingCount || 0, "명"),
      renderStudyCafeAdminStat("오늘 총 순공", formatStudyCafeAdminDuration(summary.totalSeconds || 0), ""),
    ]) : null,
    el("nav", { className: "study-cafe-admin-sections", ariaLabel: "스터디카페 관리 메뉴" }, [
      ["public", "공개 좌석"], ["private", "스터디방"], ["members", "오늘 순공시간"], ["settings", "표시 설정"],
    ].map(([value, label]) => el("button", {
      type: "button",
      id: `study-cafe-admin-section-${value}`,
      ariaPressed: String(section === value),
      onclick: () => {
        studyCafeAdminState.section = value;
        render();
        document.getElementById(`study-cafe-admin-section-${value}`)?.focus({ preventScroll: true });
      },
    }, label))),
  ]);

  if (section === "settings") {
    page.append(renderStudyCafeVisibilitySettingsPanel());
    return page;
  }
  if (studyCafeAdminState.error) {
    page.append(el("section", { className: "study-cafe-admin-error", role: "alert" }, [
      el("strong", {}, data ? "최신 현황으로 갱신하지 못했습니다" : "스터디카페 현황을 불러오지 못했습니다"),
      el("p", {}, studyCafeAdminState.error),
      button("다시 불러오기", "btn", "button", () => loadStudyCafeAdminDashboard({ force: true })),
    ]));
  } else if (!data) {
    const loading = renderDataLoadingState("온라인 스터디카페 현황을 불러오는 중입니다.");
    if (loading) page.append(loading);
  }
  if (!data) return page;
  if (section === "private") {
    page.append(privateRooms.length ? renderStudyCafeAdminPrivateRooms(privateRooms, members, canWrite)
      : el("section", { className: "study-cafe-admin-section study-cafe-admin-empty" }, "운영 중인 스터디방이 없습니다."));
    return page;
  }
  if (section === "members") {
    page.append(el("section", { className: "study-cafe-admin-section" }, [
      el("div", { className: "study-cafe-admin-section-head" }, [
        el("div", {}, [
          el("h3", {}, "온라인 학생 순공시간"),
          el("p", {}, `${data.date || "오늘"} 서버 기록 · 매일 오전 4시에 새 학습일 시작`),
        ]),
        el("span", {}, `${members.length}명`),
      ]),
      members.length
        ? el("div", { className: "study-cafe-admin-member-list" }, members.map((member) => renderStudyCafeAdminMember(member, canWrite)))
        : el("div", { className: "empty study-cafe-admin-empty" }, "등록된 온라인 학생이 없습니다."),
    ]));
    return page;
  }

  const seatedMembers = members.filter((member) => member.seatNumber && member.locationType !== "private");
  const legacySeatMembers = seatedMembers.filter(
    (member) => member.seatNumber < 1 || member.seatNumber > STUDY_CAFE_SEAT_COUNT
  );
  const activeRoomIndex = Math.min(
    STUDY_CAFE_ROOMS.length - 1,
    Math.max(0, Number(studyCafeAdminState.activeRoomIndex) || 0)
  );
  const activeRoom = STUDY_CAFE_ROOMS[activeRoomIndex];
  const activeRoomMembers = getStudyCafeAdminPublicRoomMembers(activeRoom, seatedMembers);
  const activeRoomEntries = buildStudyCafeAdminPublicRoomEntries(activeRoomIndex, seatedMembers);
  page.append(el("section", { className: "study-cafe-admin-section" }, [
      el("div", { className: "study-cafe-admin-section-head" }, [
        el("div", {}, [
          el("h3", {}, "현재 좌석 현황"),
          el("p", {}, `연결 중 ${summary.connectedSeatedCount || 0}명 · 연결 끊김 ${summary.disconnectedSeatedCount || 0}명`),
        ]),
        el("span", {}, `${activeRoom.label} ${activeRoomMembers.length}석 사용 중`),
      ]),
      legacySeatMembers.length
        ? el("div", { className: "study-cafe-admin-history-error", role: "alert" }, [
            el("span", {}, `이전 좌석 ${legacySeatMembers.length}건은 ‘오늘 순공시간’ 메뉴에서 비울 수 있습니다.`),
          ])
        : null,
      el(
        "div",
        { className: "study-cafe-admin-room-tabs", role: "tablist", ariaLabel: "스터디카페 열람실 선택" },
        STUDY_CAFE_ROOMS.map((room, roomIndex) => {
          const occupiedCount = getStudyCafeAdminPublicRoomMembers(room, seatedMembers).length;
          const isActive = roomIndex === activeRoomIndex;
          return el(
            "button",
            {
              className: `study-cafe-admin-room-tab ${isActive ? "active" : ""}`,
              type: "button",
              role: "tab",
              ariaSelected: String(isActive),
              ariaControls: "study-cafe-admin-active-room",
              id: `study-cafe-admin-room-tab-${roomIndex}`,
              onclick: () => {
                studyCafeAdminState.activeRoomIndex = roomIndex;
                render();
              },
            },
            [
              el("strong", {}, room.label),
              el("span", {}, `${occupiedCount}/${room.endSeat - room.startSeat + 1}`),
            ]
          );
        })
      ),
      el("section", {
        className: "study-cafe-admin-room",
        id: "study-cafe-admin-active-room",
        role: "tabpanel",
        ariaLabelledby: `study-cafe-admin-room-tab-${activeRoomIndex}`,
      }, [
        el("div", { className: "study-cafe-admin-room-head" }, [
          el("strong", {}, activeRoom.label),
          el(
            "span",
            {},
            activeRoomIndex === STUDY_CAFE_RANKING_ROOM_INDEX
              ? "오늘 순공시간 순위"
              : `${activeRoom.startSeat}–${activeRoom.endSeat}번`
          ),
        ]),
        el(
          "div",
          { className: "study-cafe-admin-seat-grid" },
          activeRoomEntries.map((entry) => renderStudyCafeAdminSeat(
            entry.seatNumber,
            entry.member,
            canWrite,
            {
              rankingRoom: activeRoomIndex === STUDY_CAFE_RANKING_ROOM_INDEX,
              rank: entry.rank,
              displaySeatLabel: entry.displaySeatLabel,
            }
          ))
        ),
      ]),
  ]));
  return page;
}

function renderStudyCafeFeedbackAdminEntry() {
  if (!isTeacherAdmin()) return null;
  return button("의견 · 새 기능 관리", "btn secondary", "button", openStudyCafeFeedbackAdminHub);
}

function openStudyCafeAdminPreview() {
  if (!hasTeacherPermission("study_cafe.read") || studyCafeAdminState.preview?.element.open) return;
  let roomIndex = studyCafeAdminState.activeRoomIndex;
  const maxZoom = 1.25;
  let fitZoom = 0;
  let requestedZoom = 0;
  let zoom = 0;
  let drag = null;
  let suppressDragClick = false;
  let selectedSeat = null;
  let renderedScene = null;
  let renderedRoomIndex = -1;
  const seats = el("div", { className: "cafe3d-seats" });
  const world = buildStudyCafe3dWorld(seats);
  const { left, right, top, bottom } = CAFE3D_BOUNDS;
  const width = (right - left) * CAFE3D_UNIT;
  const height = (bottom - top) * CAFE3D_UNIT;
  const centerX = (left + right) * CAFE3D_UNIT / 2;
  const centerY = (top + bottom) * CAFE3D_UNIT / 2;
  const canvas = el("div", { className: "study-cafe-admin-scene-canvas" }, world);
  const viewport = el("div", {
    className: "study-cafe-admin-scene-viewport",
    tabIndex: 0,
    ariaLabel: "3D 열람실",
    "aria-description": "드래그로 화면을 이동하고 마우스 휠로 확대하거나 축소할 수 있습니다.",
  }, canvas);
  const status = el("p", { className: "study-cafe-admin-scene-status", role: "status" });
  const detail = el("div", { className: "study-cafe-admin-seat-detail" });
  const detailClose = button("닫기", "btn secondary", "button", () => seatDialog.close());
  const seatDialog = el("dialog", {
    className: "study-cafe-admin-seat-dialog",
    "aria-labelledby": "study-cafe-admin-seat-title",
  }, [
    el("div", { className: "study-cafe-admin-preview-head" }, [
      el("h2", { id: "study-cafe-admin-seat-title" }, "좌석 이용 상태"),
      detailClose,
    ]),
    detail,
  ]);
  const refresh = button("새로고침", "btn secondary", "button", () => loadStudyCafeAdminDashboard({ force: true }));
  const roomButtons = STUDY_CAFE_ROOMS.map((room, index) => el("button", {
    className: "btn secondary",
    type: "button",
    onclick: () => {
      roomIndex = index;
      draw();
    },
  }, room.label));
  const shrink = button("축소", "mini-btn", "button", () => changeZoom(zoom / Math.SQRT2));
  const fit = button("전체 보기", "mini-btn", "button", () => {
    requestedZoom = 0;
    layout();
    centerViewport();
  });
  const enlarge = button("확대", "mini-btn", "button", () => changeZoom(zoom * Math.SQRT2));
  const close = button("닫기", "btn secondary", "button", () => element.close());
  const element = el("dialog", { className: "study-cafe-admin-preview-dialog", "aria-labelledby": "study-cafe-admin-preview-title" }, [
    el("div", { className: "study-cafe-admin-preview-head" }, [
      el("h2", { id: "study-cafe-admin-preview-title" }, "3D 스터디카페"),
      el("div", {}, [refresh, close]),
    ]),
    el("div", { className: "study-cafe-admin-preview-tools" }, [
      el("nav", { ariaLabel: "3D 열람실 선택" }, roomButtons),
      el("div", { role: "group", ariaLabel: "3D 보기 크기" }, [shrink, fit, enlarge]),
    ]),
    status,
    viewport,
    seatDialog,
  ]);

  function layout() {
    if (viewport.hidden || !viewport.offsetWidth) return;
    const firstLayout = zoom === 0;
    fitZoom = Math.max(0.01, Math.min((viewport.offsetWidth - 16) / width, (viewport.offsetHeight - 16) / height, 1));
    zoom = Math.max(fitZoom, Math.min(requestedZoom, maxZoom));
    // Leave room to drag even when the entire classroom fits inside the viewport.
    const panMargin = CAFE3D_UNIT * 2;
    canvas.style.width = `${Math.max(viewport.offsetWidth, Math.ceil(width * zoom)) + panMargin}px`;
    canvas.style.height = `${Math.max(viewport.offsetHeight, Math.ceil(height * zoom)) + panMargin}px`;
    world.style.transform = `translate(${-centerX * zoom}px, ${-centerY * zoom}px) scale(${zoom})`;
    if (firstLayout) centerViewport();
    updateZoomButtons();
  }

  function centerViewport() {
    viewport.scrollTo((canvas.offsetWidth - viewport.clientWidth) / 2, (canvas.offsetHeight - viewport.clientHeight) / 2);
  }

  function changeZoom(value, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
    if (viewport.hidden || !zoom) return;
    const anchorX = (viewport.scrollLeft + x - canvas.offsetWidth / 2) / zoom;
    const anchorY = (viewport.scrollTop + y - canvas.offsetHeight / 2) / zoom;
    requestedZoom = value <= fitZoom ? 0 : Math.min(value, maxZoom);
    layout();
    viewport.scrollTo(canvas.offsetWidth / 2 + anchorX * zoom - x, canvas.offsetHeight / 2 + anchorY * zoom - y);
  }

  function updateZoomButtons() {
    fit.disabled = viewport.hidden || !zoom;
    shrink.disabled = fit.disabled || zoom <= fitZoom;
    enlarge.disabled = viewport.hidden || !zoom || zoom >= maxZoom;
  }

  viewport.addEventListener("wheel", (event) => {
    if (!event.deltaY || event.shiftKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (event.deltaY > 0 ? zoom <= fitZoom : zoom >= maxZoom) return;
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    const delta = Math.max(-240, Math.min(240, event.deltaY * units));
    const bounds = viewport.getBoundingClientRect();
    changeZoom(zoom * Math.exp(-delta / 300), event.clientX - bounds.left - viewport.clientLeft,
      event.clientY - bounds.top - viewport.clientTop);
  }, { passive: false });

  viewport.addEventListener("pointerdown", (event) => {
    suppressDragClick = false;
    if (!event.isPrimary || event.button !== 0 || event.pointerType === "touch") return;
    const bounds = viewport.getBoundingClientRect();
    if (event.clientX - bounds.left >= viewport.clientLeft + viewport.clientWidth ||
        event.clientY - bounds.top >= viewport.clientTop + viewport.clientHeight) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, moved: false };
  });
  viewport.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    const x = event.clientX - drag.x;
    const y = event.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(x, y) < 6) return;
      drag.moved = true;
      viewport.setPointerCapture(event.pointerId);
      viewport.classList.add("is-dragging");
    }
    event.preventDefault();
    viewport.scrollTo(drag.left - x, drag.top - y);
  });
  const endDrag = (event) => {
    if (drag?.id !== event.pointerId) return;
    suppressDragClick = drag.moved;
    drag = null;
    viewport.classList.remove("is-dragging");
  };
  viewport.addEventListener("pointerup", endDrag);
  viewport.addEventListener("pointercancel", endDrag);
  viewport.addEventListener("lostpointercapture", endDrag);
  viewport.addEventListener("pointerleave", (event) => {
    if (!drag?.moved) endDrag(event);
  });
  viewport.addEventListener("click", (event) => {
    if (!suppressDragClick || event.detail === 0) return;
    suppressDragClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true });

  function getSeatRecord(seatNumber) {
    return studyCafeAdminState.data?.members?.find((member) => member.locationType === "public" && member.seatNumber === seatNumber);
  }

  function drawSeatDetail(member) {
    const record = getSeatRecord(selectedSeat.number);
    if (!member || (selectedSeat.studentId ? selectedSeat.studentId !== record?.studentId : selectedSeat.name !== member.name)) {
      detail.replaceChildren(el("p", { role: "status" }, "선택한 이용자가 자리를 비웠습니다."));
      return;
    }
    const state = { studying: "공부 중", paused: "일시정지", seated: "착석" }[member.status] || "착석";
    const fields = [
      ["좌석", `${STUDY_CAFE_ROOMS[roomIndex].label} · ${selectedSeat.number}번 좌석`],
      ["상태", record?.connected === false ? `${state} · 연결 끊김` : state],
      ["공부 과목", member.currentSubject || "미선택"],
      ["오늘 순공시간", formatStudyCafeAdminDuration(member.todaySeconds)],
    ];
    detail.replaceChildren(el("h3", {}, member.name), el("dl", {}, fields.map(([label, value]) =>
      el("div", {}, [el("dt", {}, label), el("dd", {}, value)])
    )));
  }

  function openSeatDetail(seatNumber, member) {
    selectedSeat = { number: seatNumber, name: member.name, studentId: getSeatRecord(seatNumber)?.studentId };
    drawSeatDetail(member);
    seatDialog.showModal();
    detailClose.focus({ preventScroll: true });
  }

  seatDialog.addEventListener("close", () => {
    if (seatDialog.open) return;
    const seat = seats.querySelector(`button[data-study-cafe-physical-seat-number="${selectedSeat?.number}"]`);
    selectedSeat = null;
    if (element.open) (seat || viewport).focus({ preventScroll: true });
  });

  function draw() {
    const scene = studyCafeAdminState.data?.scene;
    const { loading, error, lastLoadedAt } = studyCafeAdminState;
    viewport.hidden = !scene;
    refresh.disabled = loading;
    roomButtons.forEach((node, index) => node.setAttribute("aria-pressed", String(index === roomIndex)));
    const updated = lastLoadedAt ? `${formatStudyCafeAdminClock(lastLoadedAt)} 기준` : "";
    status.textContent = loading ? "3D 현황을 갱신하는 중입니다."
      : error ? `3D 현황을 갱신하지 못했습니다. ${scene ? `마지막 갱신 ${updated}` : "새로고침을 눌러 다시 시도해 주세요."}`
      : scene?.appearanceUnavailable ? `${updated} · 일부 캐릭터의 꾸미기 정보를 불러오지 못했습니다.`
      : scene ? updated : "3D 현황을 불러오지 못했습니다. 새로고침을 눌러 다시 시도해 주세요.";
    updateZoomButtons();
    if (!scene || (scene === renderedScene && roomIndex === renderedRoomIndex)) return;
    renderedScene = scene;
    renderedRoomIndex = roomIndex;
    const entries = buildStudyCafeAdminPublicRoomEntries(roomIndex, scene.seats);
    const focusedSeat = document.activeElement?.dataset?.studyCafePhysicalSeatNumber;
    seats.replaceChildren(...entries.map(({ seatNumber, member, rank }) => {
      const node = createStudyCafe3dSeat(seatNumber, member ? "button" : "div");
      node.dataset.studyCafePhysicalSeatNumber = String(seatNumber);
      node.replaceChildren(...renderStudyCafe3dSeatContents(member, {
        managed: member?.managed,
        rank,
        fire: StudyCharacterStyles.fire.getStage(member?.todaySeconds),
      }));
      if (member) {
        node.classList.add("occupied");
        if (member.status === "studying") node.classList.add("studying", "on");
        node.setAttribute("aria-label", `${member.name}, ${seatNumber}번 좌석`);
        node.setAttribute("aria-haspopup", "dialog");
        node.onclick = () => openSeatDetail(seatNumber, member);
      }
      return node;
    }));
    if (seatDialog.open && selectedSeat) {
      drawSeatDetail(entries.find((entry) => entry.seatNumber === selectedSeat.number)?.member);
    }
    if (focusedSeat) seats.querySelector(`button[data-study-cafe-physical-seat-number="${focusedSeat}"]`)?.focus({ preventScroll: true });
    layout();
  }

  const observer = new ResizeObserver(layout);
  const departure = () => element.close();
  const preview = { element, draw, refreshAfterLoad: studyCafeAdminState.loading };
  element.addEventListener("close", () => {
    if (studyCafeAdminState.preview === preview) studyCafeAdminState.preview = null;
    if (seatDialog.open) seatDialog.close();
    observer.disconnect();
    window.removeEventListener("hashchange", departure);
    element.remove();
    document.querySelector(".study-cafe-admin-open-preview")?.focus({ preventScroll: true });
  }, { once: true });
  studyCafeAdminState.preview = preview;
  document.body.appendChild(element);
  element.showModal();
  close.focus();
  observer.observe(viewport);
  window.addEventListener("hashchange", departure, { once: true });
  if (preview.refreshAfterLoad) draw();
  else loadStudyCafeAdminDashboard({ force: true });
}

function openStudyCafeFeedbackAdminModal({ featureId = "", container = null } = {}) {
  if (!isTeacherAdmin()) return;
  const username = teacherAuth.user?.username;
  let items = [];
  let cursor = null;
  let loading = false;
  const status = el("p", { role: "status", "aria-live": "polite", className: "study-cafe-feedback-message" });
  const list = el("div", { className: "study-cafe-feedback-list" });
  const more = button("의견 더 보기", "study-cafe-feedback-more", "button", () => load(true));
  more.hidden = true;
  const modalOptions = {
    title: "수강생 의견",
    className: "study-cafe-feedback-modal study-cafe-feedback-admin-modal",
    confirmLabel: "닫기",
    content: el("div", { className: "study-cafe-feedback-content" }, [
      el("div", { className: "study-cafe-feedback-list-head" }, [
        el("p", {}, "공개·비공개 의견을 최신순으로 표시합니다."),
      ]), status, list, more,
    ]),
  };
  const modal = container ? el("section", { className: "study-cafe-feedback-modal" }, [modalOptions.content]) : openInfoModal(modalOptions).modal;
  if (container) container.replaceChildren(modal);
  function isCurrent() {
    return modal.isConnected && isTeacherAdmin() && teacherAuth.user?.username === username;
  }
  async function load(append) {
    if (loading || !isCurrent()) return;
    loading = true;
    more.disabled = true;
    status.textContent = "의견을 불러오는 중…";
    try {
      const response = await fetch("/api/study-cafe-admin", {
        method: "POST", credentials: "same-origin", signal: AbortSignal.timeout(12000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "feedback_list", featureId, cursor: append ? cursor : null }),
      });
      const data = await response.json();
      if (!isCurrent()) return;
      if (!response.ok || !data.ok) {
        if (response.status === 401 || response.status === 403) {
          items = [];
          cursor = null;
          list.replaceChildren();
        }
        throw new Error("load_failed");
      }
      items = append ? [...new Map([...items, ...data.items].map((item) => [item.id, item])).values()] : data.items;
      cursor = data.nextCursor;
      list.replaceChildren(...items.map((item) => el("article", { className: "study-cafe-feedback-item" }, [
        el("div", { className: "study-cafe-feedback-item-copy" }, [
          el("div", { className: "study-cafe-feedback-item-meta" }, [
            el("strong", {}, item.authorName),
            el("span", { className: item.isPrivate ? "study-cafe-feedback-private-badge" : "study-cafe-feedback-own" }, item.isPrivate ? "비공개" : "공개"),
            el("time", { dateTime: item.createdAt }, new Date(item.createdAt).toLocaleString("ko-KR")),
          ]),
          el("p", { className: "study-cafe-feedback-body" }, item.body),
          renderStudyCafeFeedbackDelete(item, { admin: true, onDeleted: () => load(false) }),
          renderStudyCafeFeedbackReplies(item, { admin: true, onThreadEmpty: () => load(false) }),
        ]),
      ])));
      status.textContent = items.length ? "" : "아직 등록된 의견이 없습니다.";
    } catch {
      if (isCurrent()) status.textContent = "의견을 불러오지 못했습니다. 로그인 상태를 확인하고 이 화면을 다시 열어주세요.";
    } finally {
      loading = false;
      if (isCurrent()) {
        more.disabled = false;
        more.hidden = !cursor;
      }
    }
  }
  load(false);
}

function renderStudyCafeVisibilitySettingsPanel() {
  const canWrite = hasTeacherPermission("study_cafe.write");
  const options = [
    {
      key: "studyRoomListEnabled",
      title: "스터디방 목록 버튼",
      description: "수강생이 스터디방 목록을 열고 방을 만들거나 참여할 수 있는 버튼을 표시합니다.",
    },
    {
      key: "studyCafeRoomTabsEnabled",
      title: "랭킹룸 · 자유석 버튼",
      description: "수강생 스터디카페 상단에 랭킹룸과 자유석을 전환하는 버튼을 표시합니다.",
    },
  ];

  return el("section", { className: "panel study-cafe-feature-settings" }, [
    el("div", { className: "study-cafe-feature-settings-head" }, [
      el("div", {}, [
        el("h2", {}, "수강생 화면 표시 설정"),
        el("p", { className: "subtle" }, "스위치를 켜면 해당 버튼이 수강생 스터디카페 화면에 표시됩니다."),
      ]),
      canWrite ? null : el("span", { className: "module-status" }, "조회 전용"),
    ]),
    el("div", { className: "study-cafe-feature-toggle-list" }, options.map((option) => {
      const enabled = state.settings[option.key] === true;
      const toggle = el("input", {
        type: "checkbox",
        role: "switch",
        checked: enabled,
        disabled: !canWrite,
        ariaLabel: `${option.title} 표시`,
      });
      const status = el(
        "strong",
        { className: "online-managed-toggle-status" },
        enabled ? "ON" : "OFF"
      );
      toggle.addEventListener("change", async () => {
        const nextEnabled = toggle.checked;
        toggle.disabled = true;
        status.textContent = "저장 중";
        try {
          await saveAppSettingsToRemote({ [option.key]: nextEnabled });
          saveState({ skipRemote: true });
          render();
          notify(`${option.title}을 ${nextEnabled ? "표시" : "숨김"} 처리했습니다.`);
        } catch (error) {
          console.error(error);
          toggle.checked = enabled;
          toggle.disabled = !canWrite;
          status.textContent = enabled ? "ON" : "OFF";
          notify(`${option.title} 설정을 저장하지 못했습니다.`);
        }
      });
      return el("div", { className: "online-managed-toggle-row study-cafe-feature-toggle-row" }, [
        el("div", {}, [
          el("strong", {}, option.title),
          el("p", { className: "subtle" }, option.description),
        ]),
        el("label", { className: "online-managed-toggle-control" }, [toggle, status]),
      ]);
    })),
  ]);
}

function renderStudyCafeAdminHistoryPage() {
  if (!hasTeacherPermission("study_cafe.read")) return renderForbidden();
  requestStudyCafeAdminHistory();
  return el("div", { className: "grid study-cafe-admin-page study-cafe-admin-history-page" }, [
    el("section", { className: "study-cafe-admin-head" }, [
      el("div", {}, [
        el("span", {}, "RONPARK STUDYCAFE"),
        el("h2", {}, "순공시간 조회"),
        el("p", {}, "기간별 학생 순공시간을 조회하고 날짜별 기록과 엑셀 자료를 확인할 수 있습니다."),
      ]),
    ]),
    renderStudyCafeAdminHistory(),
  ]);
}

function getStudyCafeAdminPublicRoomMembers(room, members) {
  if (!room) return [];
  return members.filter((member) => (
    member.locationType !== "private"
    && member.seatNumber >= room.startSeat
    && member.seatNumber <= room.endSeat
  ));
}

function sortStudyCafeAdminRankingMembers(left, right) {
  return (Number(right.todaySeconds) || 0) - (Number(left.todaySeconds) || 0)
    || Number(left.seatNumber) - Number(right.seatNumber);
}

function buildStudyCafeAdminPublicRoomEntries(roomIndex, members) {
  const room = STUDY_CAFE_ROOMS[roomIndex];
  if (!room) return [];
  const roomMembers = getStudyCafeAdminPublicRoomMembers(room, members);
  if (roomIndex !== STUDY_CAFE_RANKING_ROOM_INDEX) {
    return Array.from({ length: room.endSeat - room.startSeat + 1 }, (_, index) => {
      const seatNumber = room.startSeat + index;
      return {
        seatNumber,
        member: roomMembers.find((entry) => entry.seatNumber === seatNumber) || null,
        rank: 0,
        displaySeatLabel: String(seatNumber),
      };
    });
  }

  const rankedMembers = [...roomMembers].sort(sortStudyCafeAdminRankingMembers);
  const occupiedSeatNumbers = new Set(rankedMembers.map((member) => member.seatNumber));
  const emptyEntries = Array.from({ length: room.endSeat - room.startSeat + 1 }, (_, index) => room.startSeat + index)
    .filter((seatNumber) => !occupiedSeatNumbers.has(seatNumber))
    .map((seatNumber) => ({
      seatNumber,
      member: null,
      rank: 0,
      displaySeatLabel: "",
    }));
  return [
    ...rankedMembers.map((member, index) => ({
      seatNumber: member.seatNumber,
      member,
      rank: index + 1,
      displaySeatLabel: String(index + 1),
    })),
    ...emptyEntries,
  ];
}

function renderStudyCafeAdminPrivateRooms(rooms, members, canWrite) {
  const selectedRoom = rooms.find((room) => room.id === studyCafeAdminState.activePrivateRoomId) || rooms[0];
  studyCafeAdminState.activePrivateRoomId = selectedRoom.id;
  const roomMembers = members.filter((member) => member.roomId === selectedRoom.id);
  const seatedMembers = roomMembers.filter((member) => member.seatNumber);
  return el("section", { className: "study-cafe-admin-section" }, [
    el("div", { className: "study-cafe-admin-section-head" }, [
      el("div", {}, [
        el("h3", {}, "개설 스터디룸"),
        el("p", {}, "학생이 만든 방의 구성원과 좌석 이용 상태를 확인합니다."),
      ]),
      el("span", {}, `${rooms.length}개 방`),
    ]),
    el("div", { className: "study-cafe-admin-private-room-tabs", role: "tablist", ariaLabel: "개설 스터디룸 선택" },
      rooms.map((room) => {
        const isActive = room.id === selectedRoom.id;
        return el("button", {
          className: `study-cafe-admin-private-room-tab ${isActive ? "active" : ""}`,
          type: "button",
          role: "tab",
          ariaSelected: String(isActive),
          ariaControls: "study-cafe-admin-private-room",
          onclick: () => {
            studyCafeAdminState.activePrivateRoomId = room.id;
            render();
          },
        }, [
          el("strong", {}, room.name),
          el("span", {}, `${room.memberCount}/${room.capacity}명`),
        ]);
      })
    ),
    el("section", {
      className: `study-cafe-admin-room study-cafe-admin-private-room theme-${selectedRoom.theme || "oak"}`,
      id: "study-cafe-admin-private-room",
      role: "tabpanel",
    }, [
      el("div", { className: "study-cafe-admin-private-room-head" }, [
        el("div", {}, [
          el("strong", {}, selectedRoom.name),
          el("p", {}, selectedRoom.description || "방 소개가 없습니다."),
        ]),
        el("span", {}, [
          selectedRoom.locked ? "비밀번호 방 · " : "공개 방 · ",
          `${roomMembers.length}/${selectedRoom.capacity}명 · ${seatedMembers.length}석 사용 중`,
        ]),
      ]),
      el("div", { className: "study-cafe-admin-seat-grid private" },
        Array.from({ length: selectedRoom.capacity }, (_, index) => {
          const seatNumber = index + 1;
          return renderStudyCafeAdminSeat(
            seatNumber,
            seatedMembers.find((member) => member.seatNumber === seatNumber),
            canWrite
          );
        })
      ),
      roomMembers.some((member) => !member.seatNumber)
        ? el("p", { className: "study-cafe-admin-private-room-waiting" },
            `입장 후 좌석을 선택하지 않은 학생 ${roomMembers.filter((member) => !member.seatNumber).length}명`
          )
        : null,
    ]),
  ]);
}

function renderStudyCafeAdminStat(label, value, unit) {
  return el("article", { className: "study-cafe-admin-stat" }, [
    el("span", {}, label),
    el("strong", {}, [
      String(value),
      unit ? el("small", {}, unit) : null,
    ]),
  ]);
}

function renderStudyCafeAdminHistory() {
  const history = studyCafeAdminState.history;
  const data = history.data;
  const students = Array.isArray(data?.students) ? data.students : [];
  const startInput = el("input", {
    type: "date",
    name: "startDate",
    value: history.startDate,
    ariaLabel: "순공시간 조회 시작일",
  });
  const endInput = el("input", {
    type: "date",
    name: "endDate",
    value: history.endDate,
    ariaLabel: "순공시간 조회 종료일",
  });
  const submitButton = button(history.loading ? "조회 중..." : "조회", "btn", "submit");
  submitButton.disabled = history.loading;
  const form = el("form", { className: "study-cafe-admin-history-filters" }, [
    field("시작일", startInput),
    field("종료일", endInput),
    el("div", { className: "field study-cafe-admin-history-submit" }, [
      el("span", {}, " "),
      submitButton,
    ]),
  ]);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const startDate = String(startInput.value || "");
    const endDate = String(endInput.value || "");
    if (!startDate || !endDate || startDate > endDate) {
      notify("조회 기간을 올바르게 선택해주세요.");
      return;
    }
    history.startDate = startDate;
    history.endDate = endDate;
    history.selectedStudentId = "";
    loadStudyCafeAdminHistory();
  });
  const downloadButton = button("엑셀 다운로드", "btn secondary", "button", downloadStudyCafeAdminHistoryWorkbook);
  downloadButton.disabled = history.loading || !data || !students.length;

  return el("section", { className: "study-cafe-admin-section study-cafe-admin-history" }, [
    el("div", { className: "study-cafe-admin-section-head" }, [
      el("div", {}, [
        el("h3", {}, "기간별 순공시간 조회"),
        el("p", {}, "매일 오전 4시부터 다음 날 오전 4시 전까지를 하루로 집계합니다."),
      ]),
      data ? el("span", {}, `${data.startDate} ~ ${data.endDate}`) : null,
    ]),
    el("div", { className: "study-cafe-admin-history-tools" }, [
      form,
      downloadButton,
    ]),
    history.error
      ? el("div", { className: "study-cafe-admin-history-error", role: "alert" }, [
          el("span", {}, history.error),
          button("다시 조회", "mini-btn", "button", loadStudyCafeAdminHistory),
        ])
      : null,
    history.loading && !data
      ? el("div", { className: "empty study-cafe-admin-empty" }, "순공시간 기록을 불러오는 중입니다.")
      : null,
    data
      ? el("div", { className: "study-cafe-admin-history-summary" }, [
          el("span", {}, `조회 인원 ${students.length}명`),
          el("strong", {}, `전체 순공 ${formatStudyCafeAdminDuration(data.totalSeconds)}`),
        ])
      : null,
    data ? renderStudyCafeAdminHistoryStudents(students) : null,
  ]);
}

function renderStudyCafeAdminHistoryStudents(students) {
  if (!students.length) {
    return el("div", { className: "empty study-cafe-admin-empty" }, "조회할 온라인 학생이 없습니다.");
  }
  return el("div", { className: "study-cafe-admin-history-table" }, [
    el("div", { className: "study-cafe-admin-history-row heading", ariaHidden: "true" }, [
      el("span", {}, "이름"),
      el("span", {}, "휴대폰 번호"),
      el("span", {}, "총 순공시간"),
    ]),
    ...students.flatMap((student) => {
      const selected = studyCafeAdminState.history.selectedStudentId === student.studentId;
      const row = el("button", {
        className: `study-cafe-admin-history-row ${selected ? "active" : ""}`,
        type: "button",
        "aria-expanded": String(selected),
        onclick: () => selectStudyCafeAdminHistoryStudent(student),
      }, [
        el("strong", {}, student.name),
        el("span", {}, formatStudyCafeAdminPhone(student.phone)),
        el("strong", {}, formatStudyCafeAdminDuration(student.totalSeconds)),
      ]);
      if (!selected) return [row];
      return [
        row,
        el("div", { className: "study-cafe-admin-history-inline-detail" }, renderStudyCafeAdminHistorySelection(student)),
      ];
    }),
  ]);
}

function renderStudyCafeAdminHistorySelection(student) {
  const history = studyCafeAdminState.history;
  if (history.detailLoading) {
    return el("div", { className: "empty study-cafe-admin-empty" }, `${student.name} 학생의 날짜별 기록을 불러오는 중입니다.`);
  }
  if (history.detailError) {
    return el("div", { className: "study-cafe-admin-history-error", role: "alert" }, [
      el("span", {}, history.detailError),
      button("다시 불러오기", "mini-btn", "button", () => loadStudyCafeAdminHistoryDetail(student)),
    ]);
  }
  return history.detailStudent?.studentId === student.studentId
    ? renderStudyCafeAdminHistoryDetail(history.detailStudent)
    : null;
}

function renderStudyCafeAdminHistoryDetail(student) {
  return el("section", { className: "study-cafe-admin-history-detail", ariaLabel: `${student.name} 날짜별 순공시간` }, [
    el("div", { className: "study-cafe-admin-history-detail-head" }, [
      el("div", {}, [
        el("h4", {}, `${student.name} 날짜별 기록`),
        el("p", {}, `${formatStudyCafeAdminPhone(student.phone)} · 총 ${formatStudyCafeAdminDuration(student.totalSeconds)}`),
      ]),
      button("닫기", "mini-btn", "button", () => {
        closeStudyCafeAdminHistoryDetail();
        render();
      }),
    ]),
    student.days.length
      ? el("div", { className: "study-cafe-admin-history-days" }, student.days.map((day) =>
          el("article", { className: "study-cafe-admin-history-day" }, [
            el("div", { className: "study-cafe-admin-history-day-head" }, [
              el("strong", {}, formatStudyCafeAdminHistoryDate(day.date)),
              el("span", {}, `순공 ${formatStudyCafeAdminDuration(day.totalSeconds)}`),
            ]),
            el("div", { className: "study-cafe-admin-history-sessions" }, day.sessions.map((session) =>
              el("div", { className: "study-cafe-admin-history-session" }, [
                el("span", { className: "study-cafe-admin-history-subject" }, session.subject || "과목 미지정"),
                el("span", {}, `${formatStudyCafeAdminHistoryTime(session.startedAt)} 시작`),
                el("span", {}, formatStudyCafeAdminHistoryEnd(session, day.date)),
                el("strong", {}, formatStudyCafeAdminDuration(session.totalSeconds)),
              ])
            )),
          ])
        ))
      : el("div", { className: "empty study-cafe-admin-empty" }, "선택한 기간의 순공 기록이 없습니다."),
  ]);
}

function renderStudyCafeAdminSeat(seatNumber, member, canWrite, options = {}) {
  const rankingRoom = options.rankingRoom === true;
  const rank = Math.max(0, Number(options.rank) || 0);
  const displaySeatLabel = Object.prototype.hasOwnProperty.call(options, "displaySeatLabel")
    ? String(options.displaySeatLabel || "")
    : String(seatNumber);
  if (!member) {
    return el("article", { className: "study-cafe-admin-seat empty" }, [
      displaySeatLabel
        ? el("span", { className: "study-cafe-admin-seat-number" }, displaySeatLabel)
        : null,
      el("strong", {}, "빈 좌석"),
      el("p", {}, "현재 이용 학생 없음"),
    ]);
  }
  const active = Boolean(member.sessionStatus);
  return el("article", {
    className: `study-cafe-admin-seat occupied ${rankingRoom ? "ranking-seat" : ""} ${member.connected ? "" : "disconnected"}`,
    "data-study-cafe-physical-seat-number": String(seatNumber),
  }, [
    el("div", { className: "study-cafe-admin-seat-top" }, [
      el("span", {
        className: "study-cafe-admin-seat-number",
        ariaLabel: rankingRoom && rank ? `랭킹룸 ${rank}위` : `${seatNumber}번 좌석`,
      }, displaySeatLabel),
      renderStudyCafeAdminStatus(member),
    ]),
    el("strong", {}, `${member.name} · ${member.studentId}`),
    el("p", {}, summarizeStudyCafeTrack(member.track)),
    active ? el("span", { className: "study-cafe-admin-subject" }, member.currentSubject || "과목 미지정") : null,
    el("time", {}, `오늘 ${formatStudyCafeAdminDuration(member.todaySeconds)}`),
    canWrite
      ? el("div", { className: "study-cafe-admin-seat-actions" }, [
          active
            ? renderStudyCafeAdminActionButton(
                "타이머 종료",
                "mini-btn",
                "stop_session",
                member
              )
            : null,
          renderStudyCafeAdminActionButton(
            "좌석 비우기",
            "mini-btn danger",
            "release_seat",
            member
          ),
        ])
      : null,
  ]);
}

function renderStudyCafeAdminMember(member, canWrite) {
  const active = Boolean(member.sessionStatus);
  return el("article", {
    className: `study-cafe-admin-member ${member.connected ? "" : "disconnected"}`,
  }, [
    el("div", { className: `study-cafe-admin-avatar ${member.avatarTone || "navy"}`, ariaHidden: "true" }, member.name.slice(0, 1)),
    el("div", { className: "study-cafe-admin-member-main" }, [
      el("div", {}, [
        el("strong", {}, member.name),
        el("span", {}, member.studentId),
        renderStudyCafeAdminStatus(member),
      ]),
      el("p", {}, [
        summarizeStudyCafeTrack(member.track),
        ` · ${formatStudyCafeAdminMemberLocation(member)}`,
        active && member.currentSubject ? ` · ${member.currentSubject}` : "",
      ]),
    ]),
    el("div", { className: "study-cafe-admin-member-time" }, [
      el("span", {}, "오늘 순공"),
      el("strong", {}, formatStudyCafeAdminDuration(member.todaySeconds)),
    ]),
    canWrite && member.seatNumber
      ? el("div", { className: "study-cafe-admin-member-actions" }, [
          active
            ? renderStudyCafeAdminActionButton("타이머 종료", "mini-btn", "stop_session", member)
            : null,
          renderStudyCafeAdminActionButton("좌석 비우기", "mini-btn danger", "release_seat", member),
        ])
      : null,
  ]);
}

function formatStudyCafeAdminMemberLocation(member) {
  if (member.locationType === "private") {
    const role = member.roomRole === "host" ? " · 방장" : "";
    return `${member.roomName || "개별 스터디룸"}${member.seatNumber ? ` ${member.seatNumber}번 좌석` : " · 좌석 선택 전"}${role}`;
  }
  if (!member.seatNumber) return "좌석 없음";
  if (member.seatNumber > STUDY_CAFE_SEAT_COUNT) {
    return `지원 종료 좌석 ${member.seatNumber}번 · 정리 필요`;
  }
  const roomIndex = getStudyCafeRoomIndexForSeat(member.seatNumber);
  const room = STUDY_CAFE_ROOMS[roomIndex];
  if (roomIndex === STUDY_CAFE_RANKING_ROOM_INDEX) {
    const rank = getStudyCafeAdminRankingRank(member);
    return rank ? `${room.label} ${rank}위` : room.label;
  }
  return `${room.label} ${member.seatNumber}번 좌석`;
}

function getStudyCafeAdminRankingRank(member) {
  const room = STUDY_CAFE_ROOMS[STUDY_CAFE_RANKING_ROOM_INDEX];
  const members = Array.isArray(studyCafeAdminState.data?.members)
    ? studyCafeAdminState.data.members
    : [];
  const rankedMembers = getStudyCafeAdminPublicRoomMembers(room, members)
    .sort(sortStudyCafeAdminRankingMembers);
  const index = rankedMembers.findIndex((entry) => entry.studentId === member.studentId);
  return index >= 0 ? index + 1 : 0;
}

function renderStudyCafeAdminStatus(member) {
  const label = !member.connected && member.seatNumber
    ? "연결 끊김"
    : member.sessionStatus === "running"
      ? "집중 중"
      : member.sessionStatus === "paused"
        ? "일시정지"
        : member.seatNumber
          ? "착석"
          : "오프라인";
  const status = !member.connected && member.seatNumber
    ? "disconnected"
    : member.sessionStatus || (member.seatNumber ? "seated" : "offline");
  return el("span", { className: `study-cafe-admin-status ${status}` }, label);
}

function requestStudyCafeAdminDashboard() {
  // Keep the error screen stable; the retry button and scheduled refresh can retry.
  if (studyCafeAdminState.loading || studyCafeAdminState.loaded || studyCafeAdminState.error) return;
  loadStudyCafeAdminDashboard();
}

async function loadStudyCafeAdminDashboard(options = {}) {
  if (studyCafeAdminState.loading) return;
  const actor = teacherAuth.user;
  const preview = studyCafeAdminState.preview;
  const includeScene = preview?.element.open === true;
  studyCafeAdminState.loading = true;
  studyCafeAdminState.error = "";
  if (currentRoute === "study-cafe-admin") render();
  if (includeScene) preview.draw();
  try {
    const response = await fetch("/api/study-cafe-admin", {
      method: "POST",
      credentials: "same-origin",
      signal: AbortSignal.timeout(20000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "dashboard", ...(includeScene ? { includeScene: true } : {}) }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) {
      throw new Error(
        data.error === "forbidden"
          ? "스터디카페 조회 권한이 없습니다. 다시 로그인해주세요."
          : "서버 또는 데이터베이스 연결 상태를 확인해주세요."
      );
    }
    if (teacherAuth.user !== actor) return;
    studyCafeAdminState.data = data;
    studyCafeAdminState.loaded = true;
    studyCafeAdminState.lastLoadedAt = Date.now();
  } catch (error) {
    if (teacherAuth.user !== actor) return;
    console.error(error);
    studyCafeAdminState.error = error.message || "현황을 불러오지 못했습니다.";
  } finally {
    if (teacherAuth.user === actor) {
      studyCafeAdminState.loading = false;
      if (currentRoute === "study-cafe-admin") {
        render();
        const currentPreview = studyCafeAdminState.preview;
        if (currentPreview?.element.open) {
          if (currentPreview.refreshAfterLoad) {
            currentPreview.refreshAfterLoad = false;
            loadStudyCafeAdminDashboard({ force: true });
          } else {
            currentPreview.draw();
          }
        }
      }
    }
  }
}

function requestStudyCafeAdminHistory() {
  const history = studyCafeAdminState.history;
  if (history.loading || history.loaded) return;
  loadStudyCafeAdminHistory();
}

async function loadStudyCafeAdminHistory() {
  const history = studyCafeAdminState.history;
  if (history.loading) return;
  const startDate = history.startDate;
  const endDate = history.endDate;
  history.loading = true;
  history.error = "";
  history.data = null;
  history.selectedStudentId = "";
  history.detailLoading = false;
  history.detailError = "";
  history.detailStudent = null;
  history.detailRequestToken += 1;
  if (currentRoute === "study-cafe-history") render();
  try {
    const response = await fetch("/api/study-cafe-admin", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "history",
        startDate,
        endDate,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) {
      const message = data.error === "invalid_date_range"
        ? "조회 기간은 최대 366일까지 선택할 수 있습니다."
        : data.error === "forbidden"
          ? "순공시간 조회 권한이 없습니다. 다시 로그인해주세요."
          : "순공시간 기록을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.";
      throw new Error(message);
    }
    history.data = data;
  } catch (error) {
    console.error(error);
    history.error = error.message || "순공시간 기록을 불러오지 못했습니다.";
  } finally {
    history.loading = false;
    history.loaded = true;
    if (currentRoute === "study-cafe-history") render();
  }
}

function selectStudyCafeAdminHistoryStudent(student) {
  const history = studyCafeAdminState.history;
  if (history.selectedStudentId === student.studentId) {
    closeStudyCafeAdminHistoryDetail();
    render();
    return;
  }
  history.selectedStudentId = student.studentId;
  loadStudyCafeAdminHistoryDetail(student);
}

function closeStudyCafeAdminHistoryDetail() {
  const history = studyCafeAdminState.history;
  history.selectedStudentId = "";
  history.detailLoading = false;
  history.detailError = "";
  history.detailStudent = null;
  history.detailRequestToken += 1;
}

async function loadStudyCafeAdminHistoryDetail(student) {
  const history = studyCafeAdminState.history;
  const data = history.data;
  if (!data || !student?.studentId) return;
  const requestToken = ++history.detailRequestToken;
  history.selectedStudentId = student.studentId;
  history.detailLoading = true;
  history.detailError = "";
  history.detailStudent = null;
  if (currentRoute === "study-cafe-history") render();
  try {
    const response = await fetch("/api/study-cafe-admin", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "history_detail",
        studentId: student.studentId,
        startDate: data.startDate,
        endDate: data.endDate,
      }),
    });
    const detail = await response.json().catch(() => ({}));
    if (!response.ok || detail.ok !== true || !detail.student) {
      const message = detail.error === "student_not_found"
        ? "해당 학생 정보를 찾을 수 없습니다. 목록을 다시 조회해주세요."
        : detail.error === "forbidden"
          ? "순공시간 상세 조회 권한이 없습니다."
          : "날짜별 순공시간을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.";
      throw new Error(message);
    }
    if (requestToken !== history.detailRequestToken) return;
    history.detailStudent = detail.student;
  } catch (error) {
    if (requestToken !== history.detailRequestToken) return;
    console.error(error);
    history.detailError = error.message || "날짜별 순공시간을 불러오지 못했습니다.";
  } finally {
    if (requestToken === history.detailRequestToken) {
      history.detailLoading = false;
      if (currentRoute === "study-cafe-history") render();
    }
  }
}

async function resetStudyCafeAdminStateAfterLogout() {
  window.clearInterval(studyCafeAdminState.refreshTimer);
  window.clearTimeout(studyCafeAdminState.realtimeRefreshTimer);
  studyCafeAdminState.refreshTimer = null;
  studyCafeAdminState.realtimeRefreshTimer = null;

  const channel = studyCafeAdminState.realtimeChannel;
  studyCafeAdminState.realtimeChannel = null;
  if (channel && remoteStore?.removeChannel) {
    try {
      await remoteStore.removeChannel(channel);
    } catch (error) {
      console.warn("Study cafe admin realtime channel cleanup failed.", error);
    }
  }

  studyCafeAdminState.loading = false;
  studyCafeAdminState.loaded = false;
  studyCafeAdminState.error = "";
  studyCafeAdminState.data = null;
  studyCafeAdminState.lastLoadedAt = 0;
  studyCafeAdminState.actionStudentId = "";
  studyCafeAdminState.section = "public";
  studyCafeAdminState.activeRoomIndex = 0;
  studyCafeAdminState.activePrivateRoomId = "";

  const defaultRange = getStudyCafeAdminDefaultHistoryRange();
  Object.assign(studyCafeAdminState.history, {
    loading: false,
    loaded: false,
    error: "",
    startDate: defaultRange.startDate,
    endDate: defaultRange.endDate,
    data: null,
    selectedStudentId: "",
    detailLoading: false,
    detailError: "",
    detailStudent: null,
    detailRequestToken: studyCafeAdminState.history.detailRequestToken + 1,
  });
}

function ensureStudyCafeAdminRefresh() {
  bindStudyCafeAdminLifecycleRefresh();
  ensureStudyCafeAdminRealtimeSubscription();
  if (studyCafeAdminState.refreshTimer) return;
  studyCafeAdminState.refreshTimer = window.setInterval(() => {
    if (isStudyCafeAdminRefreshActive() && !studyCafeAdminState.loading) {
      loadStudyCafeAdminDashboard({ force: true });
    }
  }, STUDY_CAFE_ADMIN_SAFETY_REFRESH_INTERVAL_MS);
}

function isStudyCafeAdminRefreshActive() {
  return teacherAuth.authenticated && currentRoute === "study-cafe-admin" && document.visibilityState !== "hidden";
}

function bindStudyCafeAdminLifecycleRefresh() {
  if (studyCafeAdminState.lifecycleRefreshBound) return;
  studyCafeAdminState.lifecycleRefreshBound = true;
  const refreshWhenActive = () => {
    if (!isStudyCafeAdminRefreshActive() || studyCafeAdminState.loading) return;
    loadStudyCafeAdminDashboard({ force: true });
  };
  document.addEventListener("visibilitychange", refreshWhenActive);
  window.addEventListener("focus", refreshWhenActive);
  window.addEventListener("pageshow", refreshWhenActive);
}

function ensureStudyCafeAdminRealtimeSubscription() {
  if (
    APP_MODE !== "teacher" ||
    !remoteStore?.channel ||
    studyCafeAdminState.realtimeChannel
  ) {
    return;
  }
  studyCafeAdminState.realtimeChannel = remoteStore
    .channel("study-cafe-room-public", { config: { private: false } })
    .on("broadcast", { event: "state-changed" }, scheduleStudyCafeAdminRealtimeRefresh)
    .on("broadcast", { event: "room-changed" }, scheduleStudyCafeAdminRealtimeRefresh)
    .subscribe((status) => {
      if (["CHANNEL_ERROR", "TIMED_OUT"].includes(status)) {
        console.warn("Study cafe admin realtime is unavailable; safety refresh remains active.");
      }
    });
}

function scheduleStudyCafeAdminRealtimeRefresh() {
  if (!isStudyCafeAdminRefreshActive()) return;
  window.clearTimeout(studyCafeAdminState.realtimeRefreshTimer);
  studyCafeAdminState.realtimeRefreshTimer = window.setTimeout(() => {
    studyCafeAdminState.realtimeRefreshTimer = null;
    if (!isStudyCafeAdminRefreshActive() || studyCafeAdminState.loading) return;
    loadStudyCafeAdminDashboard({ force: true });
  }, STUDY_CAFE_ADMIN_REALTIME_REFRESH_DELAY_MS);
}

function renderStudyCafeAdminActionButton(label, className, action, member) {
  const pending = studyCafeAdminState.actionStudentId === member.studentId;
  const node = button(
    pending ? "처리 중..." : label,
    className,
    "button",
    () => runStudyCafeAdminAction(action, member)
  );
  node.disabled = Boolean(studyCafeAdminState.actionStudentId);
  return node;
}

async function runStudyCafeAdminAction(action, member) {
  if (!hasTeacherPermission("study_cafe.write") || studyCafeAdminState.actionStudentId) return;
  const release = action === "release_seat";
  const question = release
    ? `${member.name} 학생의 ${formatStudyCafeAdminMemberLocation(member)}을 비울까요? 실행 중인 타이머도 종료됩니다.`
    : `${member.name} 학생의 현재 타이머를 종료할까요? 좌석은 유지됩니다.`;
  if (!confirm(question)) return;
  studyCafeAdminState.actionStudentId = member.studentId;
  render();
  try {
    const response = await fetch("/api/study-cafe-admin", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, studentId: member.studentId }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) {
      const message = data.error === "forbidden"
        ? "스터디카페 제어 권한이 없습니다."
        : data.error === "active_session_not_found"
          ? "이미 종료된 타이머입니다. 현황을 새로고침했습니다."
          : data.error === "seat_not_found"
            ? "이미 비워진 좌석입니다. 현황을 새로고침했습니다."
            : "요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.";
      notify(message);
      if (response.status === 409) {
        studyCafeAdminState.loaded = false;
        await loadStudyCafeAdminDashboard({ force: true });
      }
      return;
    }
    notify(release ? `${member.name} 학생의 좌석을 비웠습니다.` : `${member.name} 학생의 타이머를 종료했습니다.`);
    studyCafeAdminState.loaded = false;
    await loadStudyCafeAdminDashboard({ force: true });
  } catch (error) {
    console.error(error);
    notify("스터디카페 관리 서버에 연결하지 못했습니다.");
  } finally {
    studyCafeAdminState.actionStudentId = "";
    if (currentRoute === "study-cafe-admin") render();
  }
}

function formatStudyCafeAdminDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = String(Math.floor(total / 3600)).padStart(2, "0");
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const remainder = String(total % 60).padStart(2, "0");
  return `${hours}:${minutes}:${remainder}`;
}

function getStudyCafeAdminDefaultHistoryRange(now = new Date()) {
  const studyDate = new Date(now.getTime() + 5 * 60 * 60 * 1000);
  const year = studyDate.getUTCFullYear();
  const month = String(studyDate.getUTCMonth() + 1).padStart(2, "0");
  const day = String(studyDate.getUTCDate()).padStart(2, "0");
  return {
    startDate: `${year}-${month}-01`,
    endDate: `${year}-${month}-${day}`,
  };
}

function formatStudyCafeAdminPhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return String(value || "").trim() || "미등록";
}

function formatStudyCafeAdminHistoryDate(dateKey) {
  const date = new Date(`${dateKey}T12:00:00+09:00`);
  if (Number.isNaN(date.getTime())) return dateKey || "-";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "long",
    day: "numeric",
    weekday: "short",
    timeZone: "Asia/Seoul",
  }).format(date);
}

function formatStudyCafeAdminHistoryTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Seoul",
  }).format(date);
}

function formatStudyCafeAdminHistoryEnd(session, studyDate) {
  if (!session?.endedAt) return session?.status === "paused" ? "일시정지 중" : "진행 중";
  const time = formatStudyCafeAdminHistoryTime(session.endedAt);
  if (session.endedStudyDate && session.endedStudyDate !== studyDate) {
    return `${formatStudyCafeAdminHistoryDate(session.endedStudyDate)} ${time} 종료`;
  }
  return `${time} 종료`;
}

function downloadStudyCafeAdminHistoryWorkbook() {
  const data = studyCafeAdminState.history.data;
  const students = Array.isArray(data?.students) ? data.students : [];
  if (!data || !students.length) {
    notify("다운로드할 순공시간 조회 결과가 없습니다.");
    return;
  }
  if (typeof createStudentCohortWorkbookBlob !== "function") {
    notify("엑셀 파일을 만드는 기능을 불러오지 못했습니다.");
    return;
  }
  const rows = [
    ["이름", "휴대폰 번호", "총 순공시간"],
    ...students.map((student) => [
      student.name,
      formatStudyCafeAdminPhone(student.phone),
      formatStudyCafeAdminDuration(student.totalSeconds),
    ]),
  ];
  const blob = createStudentCohortWorkbookBlob("순공시간 조회", rows);
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = `순공시간_${data.startDate}_${data.endDate}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify(`순공시간 조회 결과 ${students.length}명을 다운로드했습니다.`);
}

function formatStudyCafeAdminClock(timestamp) {
  return new Intl.DateTimeFormat("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(timestamp));
}

function renderAttendanceManagement() {
  if (!hasTeacherPermission("attendance.read")) return renderForbidden();
  normalizeTeacherReasonAttendanceChecks();
  const todayKey = getTodayDateKey();
  const selectedDateKey = getSelectedAttendanceDateKey();
  const isTodayView = selectedDateKey === todayKey;
  const holiday = getAttendanceHoliday(selectedDateKey);
  const selected = selectedStudentCohortCount();
  const attendanceStudents = getAttendanceStudentsInCohort(selected.value);
  const dateChecks = getAttendanceChecksForDate(selectedDateKey).filter((check) => isAttendanceCheckInCohort(check, selected.value));
  const completeStudentIds = new Set(dateChecks.filter(isAttendanceCompleteCheck).map((check) => String(check.studentId || "").trim()));
  const reasonChecks = dateChecks.filter((check) =>
    check.status === "pre_arrival_reason"
    && !isTeacherReasonAttendanceCheck(check)
    && !completeStudentIds.has(String(check.studentId || "").trim())
  );
  const reasonStudentIds = new Set(reasonChecks.map((check) => String(check.studentId || "").trim()));
  const checkedStudentIds = new Set([...completeStudentIds, ...reasonStudentIds]);
  const absentStudents = attendanceStudents.filter((student) => !checkedStudentIds.has(String(student.id || "").trim()));
  const penaltyTargets = absentStudents.filter((student) => student.isActive !== false);
  const dateLabel = formatAttendanceDateLabel(selectedDateKey);

  return el("div", { className: "grid" }, [
    holiday
      ? el("div", { className: "attendance-holiday-banner" }, [
          el("strong", {}, isTodayView ? "오늘은 휴일입니다." : `${dateLabel}은 휴일입니다.`),
          el("span", {}, attendanceHolidayMessage(selectedDateKey)),
        ])
      : null,
    attendanceDateControls(selectedDateKey),
    el("div", { className: "stat-groups" }, [
      attendanceStudentCountStatGroup(selected, attendanceStudents.length),
      statGroup(`${dateLabel} 출석`, [
        stat("출석 완료", completeStudentIds.size, "명", { onClick: () => scrollToPanel("attendance-photos-panel") }),
        stat("사유신청 후 미등원", reasonChecks.length, "명", { onClick: () => scrollToPanel("attendance-photos-panel") }),
        stat("미인증", absentStudents.length, "명", { onClick: () => scrollToPanel("attendance-absent-panel") }),
      ]),
    ]),
    panel("미인증 학생", [
      holiday
        ? el("div", { className: "empty success-message" }, "휴일로 설정되어 미인증 학생을 처리하지 않습니다.")
        : penaltyTargets.length && isTodayView && hasTeacherPermission("penalties.write")
        ? el("div", { className: "attendance-bulk-actions" }, [
            button(
              "벌점 일괄 부여",
              "btn danger",
              "button",
              () => giveLatePenaltyToAbsentStudents(penaltyTargets)
            ),
          ])
        : null,
      !holiday && absentStudents.length
        ? table(
            isTodayView && hasTeacherPermission("attendance.write") ? ["번호", "이름", "반", "처리"] : ["번호", "이름", "반"],
            absentStudents
              .sort((a, b) => String(a.id).localeCompare(String(b.id), "ko-KR", { numeric: true }))
              .map((student) =>
                el("tr", {}, [
                  el("td", {}, formatStudentNumber(student.id)),
                  el("td", {}, student.name),
                  el("td", {}, student.className || "-"),
                  isTodayView && hasTeacherPermission("attendance.write")
                    ? el("td", { className: "action-cell" }, reasonAttendanceAction(student))
                    : null,
                ])
              )
          )
        : holiday
          ? null
          : el("div", { className: "empty success-message" }, "모든 학생이 오늘 출석 인증을 완료했습니다."),
    ], "attendance-absent-panel"),
    panel(`${dateLabel} 출석 사진`, [
      el("p", { className: "subtle" }, holiday ? attendanceHolidayMessage(selectedDateKey) : "학생이 제출한 현장 사진과 사유를 확인해 선택한 날짜의 출석 상태를 관리합니다."),
      dateChecks.length ? renderAttendanceTable(dateChecks) : el("div", { className: "empty" }, `${dateLabel} 출석 인증 내역이 없습니다.`),
    ], "attendance-photos-panel"),
  ]);
}

function scrollToPanel(id) {
  const target = document.getElementById(id);
  if (!target) return;
  target.scrollIntoView({ behavior: "smooth", block: "start" });
}

function scrollToFirstOuting(outings, fallbackId) {
  const target = outings
    .map((outing) => document.getElementById(getOutingRowId(outing)))
    .find(Boolean);
  if (target) {
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  scrollToPanel(fallbackId);
}

function attendanceStudentCountStatGroup(selected, count) {
  const cohorts = getStudentCohortStats();
  const selectNode = el("select", { className: "cohort-select", ariaLabel: "출석 학생 기수 선택" }, [
    cohorts.map((cohort) => el("option", { value: cohort.value }, cohort.label)),
  ]);
  selectNode.value = selectedStudentCohort;
  selectNode.addEventListener("change", () => {
    selectedStudentCohort = selectNode.value;
    render();
  });

  return el("section", { className: "stat-group" }, [
    el("div", { className: "stat-group-heading" }, [
      el("h2", {}, "인원 현황"),
      el("label", { className: "cohort-filter" }, [
        el("span", {}, "기수"),
        selectNode,
      ]),
    ]),
    el("div", { className: "grid stats" }, [
      stat(selected.label, count, "명"),
    ]),
  ]);
}

function getSelectedAttendanceDateKey() {
  if (!isValidDateKey(selectedAttendanceDateKey)) selectedAttendanceDateKey = getTodayDateKey();
  return selectedAttendanceDateKey;
}

function attendanceDateControls(dateKey) {
  const dateInput = el("input", {
    name: "attendanceDate",
    type: "date",
    value: dateKey,
    max: getTodayDateKey(),
  });
  const form = el("form", { className: "teacher-search attendance-date-controls" }, [
    field("조회 날짜", dateInput),
    el("div", { className: "field attendance-date-actions" }, [
      el("span", {}, " "),
      el("div", { className: "action-row" }, [
        button("이전날", "btn secondary", "button", () => moveAttendanceDate(-1)),
        button("조회", "btn"),
        button("다음날", "btn secondary", "button", () => moveAttendanceDate(1)),
        button("오늘", "btn secondary", "button", () => setAttendanceDate(getTodayDateKey())),
      ]),
    ]),
  ]);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const nextDate = String(formData(form).attendanceDate || "").trim();
    if (!isValidDateKey(nextDate)) return notify("조회할 날짜를 선택해주세요.");
    setAttendanceDate(nextDate);
  });
  return panel("출석 날짜 조회", [form]);
}

function setAttendanceDate(dateKey) {
  if (!isValidDateKey(dateKey)) return;
  selectedAttendanceDateKey = dateKey > getTodayDateKey() ? getTodayDateKey() : dateKey;
  render();
}

function moveAttendanceDate(offset) {
  const date = parseDateKeyAsLocalDate(getSelectedAttendanceDateKey());
  date.setDate(date.getDate() + offset);
  const nextDateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  setAttendanceDate(nextDateKey);
}

function formatAttendanceDateLabel(dateKey) {
  if (dateKey === getTodayDateKey()) return "오늘";
  const [year, month, day] = String(dateKey || "").split("-");
  if (!year || !month || !day) return "선택일";
  return `${Number(month)}월 ${Number(day)}일`;
}

function reasonAttendanceAction(student) {
  if (getStudentAttendanceForDate(student.id)) {
    return el("button", { className: "mini-btn", type: "button", disabled: true }, "처리 완료");
  }
  const actions = [];
  if (hasLateAttendancePenaltyForToday(student.id)) {
    actions.push(el("span", { className: "mini-status penalty-applied" }, "벌점 부여 완료"));
  }
  actions.push(button("사유 인증", "mini-btn", "button", () => openTeacherReasonAttendanceModal(student)));
  return el("div", { className: "attendance-action-stack" }, actions);
}

function hasLateAttendancePenaltyForToday(studentId) {
  const todayKey = getTodayDateKey();
  return (state.penalties || []).some((penalty) =>
    String(penalty.studentId || "").trim() === String(studentId || "").trim()
    && !isPenaltyDeleted(penalty)
    && getDateInputValue(penalty.createdAt) === todayKey
    && Number(penalty.points) === LATE_ATTENDANCE_PENALTY_POINTS
    && penalty.reason === LATE_ATTENDANCE_PENALTY_REASON
  );
}

function openTeacherReasonAttendanceModal(student) {
  if (!student || !hasTeacherPermission("attendance.write")) return;
  closeInfoModal();
  if (getStudentAttendanceForDate(student.id)) {
    notify("이미 오늘 출석 처리가 완료된 학생입니다.");
    render();
    return;
  }

  const reasonInput = textarea("reason", "사유를 입력하세요.");
  reasonInput.required = true;
  const detailInput = textarea("detail", "상세 내용 (선택)");
  const managerInput = managerNameControl();
  const form = el("form", { className: "form-grid penalty-form" }, [
    field("학생", el("strong", {}, `${student.name || "-"} (${formatStudentNumber(student.id)})`)),
    field("담당자", managerInput),
    field("사유", reasonInput, "full"),
    field("상세", detailInput, "full"),
    el("div", { className: "field full" }, [
      el("div", { className: "attendance-modal-actions" }, [
        button("출석 처리", "btn"),
        button("취소", "btn secondary", "button", closeInfoModal),
      ]),
    ]),
  ]);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = formData(form);
    const reason = String(data.reason || "").trim();
    if (!reason) return notify("사유를 입력해주세요.");
    if (getStudentAttendanceForDate(student.id)) {
      closeInfoModal();
      render();
      return notify("이미 오늘 출석 처리가 완료된 학생입니다.");
    }
    const submitButton = form.querySelector("button[type='submit']");
    if (submitButton) {
      submitButton.disabled = true;
      setButtonLoading(submitButton, "저장 중...");
    }
    try {
      await createTeacherReasonAttendanceCheck(student, reason, data.detail, data.managerName);
      closeInfoModal();
      render();
      notify("사유 인증으로 출석 처리했습니다.");
    } catch (error) {
      console.error(error);
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "출석 처리";
      }
      notify("사유 인증 출석을 서버에 저장하지 못했습니다. Supabase 스키마를 확인해주세요.");
    }
  });

  const modal = el("div", { className: "info-modal", role: "dialog", ariaModal: "true" }, [
    el("button", { className: "info-modal-backdrop", type: "button", ariaLabel: "사유 인증 닫기" }),
    el("div", { className: "info-modal-panel penalty-modal" }, [
      el("strong", {}, "사유 인증"),
      form,
    ]),
  ]);
  modal.querySelector(".info-modal-backdrop").addEventListener("click", closeInfoModal);
  document.body.appendChild(modal);
  document.addEventListener("keydown", closeInfoModalOnEscape);
}

async function createTeacherReasonAttendanceCheck(student, reason, detail, managerName) {
  const id = createId();
  const checkDate = getTodayDateKey();
  const check = {
    id,
    studentId: student.id,
    studentName: student.name,
    className: student.className || state.settings.className || "오프라인반",
    checkDate,
    status: "present",
    reason: String(reason || "").trim(),
    detail: String(detail || "").trim(),
    managerName: String(managerName || "").trim(),
    photoPath: `teacher-reason/${checkDate}/${student.id}/${id}`,
    photoUrl: "",
    photoDataUrl: "",
    originalName: "",
    createdAt: new Date().toISOString(),
  };
  if (remoteStore) {
    const row = {
      id: check.id,
      student_id: check.studentId,
      student_name: check.studentName,
      class_name: check.className,
      check_date: check.checkDate,
      status: check.status,
      reason: check.reason || null,
      detail: check.detail || null,
      manager_name: check.managerName || null,
      photo_path: check.photoPath,
      photo_url: null,
      thumbnail_path: null,
      thumbnail_url: null,
      arrival_photo_path: null,
      arrival_photo_url: null,
      arrival_thumbnail_path: null,
      arrival_thumbnail_url: null,
      arrival_original_name: null,
      arrived_at: null,
      photo_data_url: null,
      original_name: null,
      created_at: check.createdAt,
    };
    const { error } = await remoteStore.from("attendance_checks").insert(row);
    if (
      isMissingColumnError(error, "manager_name") ||
      isAttendanceManagerPermissionError(error)
    ) {
      const { error: fallbackError } = await remoteStore.from("attendance_checks").insert(stripAttendanceReasonColumnsFromRow(row, error));
      if (isDuplicateAttendanceError(fallbackError)) {
        const existingCheck = await fetchRemoteAttendanceCheck(student.id, checkDate);
        if (existingCheck) {
          upsertLocalAttendanceCheck(existingCheck);
          saveState({ skipRemote: true });
          return existingCheck;
        }
      }
      if (fallbackError) throw fallbackError;
    } else if (isDuplicateAttendanceError(error)) {
      const existingCheck = await fetchRemoteAttendanceCheck(student.id, checkDate);
      if (existingCheck) {
        upsertLocalAttendanceCheck(existingCheck);
        saveState({ skipRemote: true });
        return existingCheck;
      }
      throw error;
    } else if (error) {
      throw error;
    }
  }
  state.attendanceChecks = [
    check,
    ...(state.attendanceChecks || []).filter((item) => !(item.studentId === student.id && item.checkDate === checkDate)),
  ];
  saveState({ skipRemote: true });
  return check;
}

async function giveLatePenaltyToAbsentStudents(students) {
  if (!hasTeacherPermission("penalties.write")) return;
  const targets = (students || []).filter((student) => !hasLateAttendancePenaltyForToday(student.id));
  const skipped = (students || []).length - targets.length;
  if (!targets.length) {
    notify("오늘 지각 벌점이 모두 이미 부여되었습니다.");
    render();
    return;
  }
  openLateAttendancePenaltyModal(targets, skipped);
}

function openLateAttendancePenaltyModal(targets, skipped = 0) {
  closeInfoModal();
  const managerInput = managerNameControl();
  const form = el("form", { className: "form-grid penalty-form" }, [
    field("대상", el("strong", {}, `미인증 학생 ${targets.length}명`)),
    field("벌점", el("strong", {}, `${LATE_ATTENDANCE_PENALTY_POINTS}점`)),
    field("사유", el("span", {}, LATE_ATTENDANCE_PENALTY_REASON), "full"),
    field("담당자", managerInput),
    el("div", { className: "field full" }, [
      el("div", { className: "attendance-modal-actions" }, [
        button("벌점 부여", "btn danger"),
        button("취소", "btn secondary", "button", closeInfoModal),
      ]),
    ]),
  ]);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = formData(form);
    const managerName = String(data.managerName || "").trim();
    if (!managerName) return notify("담당자를 선택해주세요.");

    const freshTargets = targets.filter((student) => !hasLateAttendancePenaltyForToday(student.id));
    const freshSkipped = skipped + targets.length - freshTargets.length;
    if (!freshTargets.length) {
      closeInfoModal();
      render();
      return notify("오늘 지각 벌점이 모두 이미 부여되었습니다.");
    }

    const submitButton = form.querySelector("button[type='submit']");
    if (submitButton) {
      submitButton.disabled = true;
      setButtonLoading(submitButton, "저장 중...");
    }
    try {
      await Promise.all(
        freshTargets.map((student) =>
          createPenalty(student, LATE_ATTENDANCE_PENALTY_POINTS, LATE_ATTENDANCE_PENALTY_REASON, managerName)
        )
      );
      closeInfoModal();
      render();
      notify(freshSkipped ? `${freshTargets.length}명에게 지각 벌점을 부여했습니다. 이미 부여된 ${freshSkipped}명은 제외했습니다.` : `${freshTargets.length}명에게 지각 벌점을 부여했습니다.`);
    } catch (error) {
      console.error(error);
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "벌점 부여";
      }
      render();
      notify("벌점 저장 중 오류가 발생했습니다.");
    }
  });

  const modal = el("div", { className: "info-modal", role: "dialog", ariaModal: "true" }, [
    el("button", { className: "info-modal-backdrop", type: "button", ariaLabel: "지각 벌점 부여 닫기" }),
    el("div", { className: "info-modal-panel penalty-modal" }, [
      el("strong", {}, "지각 벌점 일괄 부여"),
      form,
    ]),
  ]);
  modal.querySelector(".info-modal-backdrop").addEventListener("click", closeInfoModal);
  document.body.appendChild(modal);
  document.addEventListener("keydown", closeInfoModalOnEscape);
}

function applyAutoApprovalForReturnedOutings() {
  let changed = false;
  state.outings.forEach((outing) => {
    if (outing.decision === "pending" && isReturnPhotoCompleted(outing)) {
      outing.decision = "approved";
      outing.approvedBy = outing.approvedBy || "복귀 사진 자동승인";
      outing.approvedAt = outing.approvedAt || getOutingReturnedAt(outing) || new Date().toISOString();
      outing.approvalReason = outing.approvalReason || "복귀 인증 사진 확인";
      changed = true;
      updateOutingDecisionToRemote(outing).catch((error) => console.error(error));
    }
  });
  if (changed) saveState({ skipRemote: true });
}

function isReturnPhotoCompleted(outing) {
  return outing?.status === "returned"
    && Boolean(getOutingReturnedAt(outing))
    && (outing.photos || []).some((photo) => photo.type === "복귀 인증");
}

function formatStudentNumber(studentId) {
  const value = String(studentId || "").trim();
  return value.length > 3 ? value.slice(-3) : value || "-";
}

function getStudentsInCohort(cohort = selectedStudentCohort, roster = state.students) {
  return roster.filter((student) =>
    !cohort ||
    (cohort === "lecture" ? getStudentCategory(student) === "lecture" : getStudentCohort(student) === cohort)
  );
}

function getFilteredStudentAdminStudents(students) {
  const query = studentAdminFilters.query.trim().toLowerCase();
  return students.filter((student) => {
    if (studentAdminFilters.category !== "all" && getStudentCategory(student) !== studentAdminFilters.category) return false;
    if (!query) return true;
    const id = String(student.id || "").trim();
    const displayNumber = formatStudentNumber(id);
    const numberWithoutLeadingZero = displayNumber.replace(/^0+/, "") || displayNumber;
    return [id, displayNumber, numberWithoutLeadingZero, student.name]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(query));
  });
}

function isAttendanceCompleteCheck(check) {
  return check?.status === "present"
    || check?.status === "pre_arrival_verified"
    || isTeacherReasonAttendanceCheck(check);
}

function normalizeTeacherReasonAttendanceChecks() {
  let changed = false;
  state.attendanceChecks = (state.attendanceChecks || []).map((check) => {
    if (!isTeacherReasonAttendanceCheck(check) || check.status === "present") return check;
    changed = true;
    return { ...check, status: "present" };
  });
  if (changed) saveState();
}

function getAttendanceStudentsInCohort(cohort = selectedStudentCohort) {
  return getStudentsInCohort(cohort).filter((student) => !isAttendanceExcludedStudent(student));
}

function isAttendanceCheckInCohort(check, cohort = selectedStudentCohort) {
  if (!cohort) return true;
  return getStudentCohort({ id: check.studentId }) === cohort;
}

function openAttendanceDeadlineModal() {
  if (!isTeacherAdmin()) {
    notify("출석 시간 설정 권한이 없습니다.");
    return;
  }
  closeInfoModal();
  const modal = el("div", { className: "info-modal", role: "dialog", ariaModal: "true" }, [
    el("button", { className: "info-modal-backdrop", type: "button", ariaLabel: "출석 시간 설정 닫기" }),
    el("div", { className: "info-modal-panel attendance-settings-modal" }, [
      el("strong", {}, "출석 시간 설정"),
      attendanceDeadlineForm({ modal: true }),
      attendanceDateDeadlineForm(),
    ]),
  ]);
  modal.querySelector(".info-modal-backdrop").addEventListener("click", closeInfoModal);
  document.body.appendChild(modal);
  document.addEventListener("keydown", closeInfoModalOnEscape);
}

function openAttendanceHolidayModal(options = {}) {
  if (!isTeacherAdmin()) {
    notify("출석 휴일 설정 권한이 없습니다.");
    return;
  }
  if (!options.preserveDraft) attendanceHolidayDraftMonths = new Map();
  closeInfoModal();
  const modal = el("div", { className: "info-modal", role: "dialog", ariaModal: "true" }, [
    el("button", { className: "info-modal-backdrop", type: "button", ariaLabel: "출석 휴일 설정 닫기" }),
    el("div", { className: "info-modal-panel attendance-settings-modal attendance-holiday-modal" }, [
      el("div", { className: "attendance-modal-titlebar" }, [
        el("strong", {}, "출석 휴일 설정"),
        button("×", "icon-btn attendance-modal-close", "button", closeInfoModal),
      ]),
      el("div", { className: "attendance-holiday-layout" }, [
        attendanceHolidayCalendarForm(),
        attendanceHolidayList(),
      ]),
    ]),
  ]);
  modal.querySelector(".info-modal-backdrop").addEventListener("click", closeInfoModal);
  document.body.appendChild(modal);
  document.addEventListener("keydown", closeInfoModalOnEscape);
}

function attendanceHolidayCalendarForm() {
  const monthKey = getAttendanceHolidayCalendarMonth();
  const saveButton = button("저장", "btn");
  const savedAt = attendanceHolidaySavedMessage ? state.settings.attendanceHolidaySavedAt : "";
  const form = el("form", { className: "attendance-holiday-calendar-form" }, [
    attendanceHolidaySavedMessage
      ? el("div", { className: "attendance-save-status", role: "status" }, [
          el("span", {}, attendanceHolidaySavedMessage),
          savedAt ? el("strong", {}, formatTimeOnly(savedAt)) : null,
        ])
      : null,
    el("div", { className: "attendance-calendar-head" }, [
      button("이전", "mini-btn", "button", () => moveAttendanceHolidayMonth(-1)),
      el("strong", {}, formatAttendanceHolidayMonth(monthKey)),
      button("다음", "mini-btn", "button", () => moveAttendanceHolidayMonth(1)),
    ]),
    renderAttendanceHolidayCalendar(monthKey),
    el("div", { className: "attendance-modal-actions" }, [
      saveButton,
      button("취소", "btn secondary", "button", closeInfoModal),
    ]),
    el("p", { className: "subtle attendance-deadline-note" }, "체크된 날짜는 휴일입니다. 주말·공휴일의 체크를 해제하면 출석일이 됩니다. 다른 달에서 변경한 내용도 저장 버튼을 눌러야 반영됩니다."),
  ]);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!isTeacherAdmin()) return notify("출석 휴일 설정 권한이 없습니다.");
    const checkedDates = [...form.querySelectorAll("input[name='holidayDate']:checked")]
      .map((node) => node.value)
      .filter(isValidDateKey);
    const checkedDefaultHolidayDates = [...form.querySelectorAll("input[name='openDefaultHolidayDate']:checked")]
      .map((node) => node.value)
      .filter(isValidDateKey);
    saveButton.disabled = true;
    saveButton.textContent = "저장 중...";
    try {
      const draft = getAttendanceHolidayMonthDraft(monthKey);
      draft.checkedDates = new Set(checkedDates);
      draft.checkedDefaultHolidayDates = new Set(checkedDefaultHolidayDates);
      for (const [draftMonth, monthDraft] of attendanceHolidayDraftMonths) {
        if (!monthDraft.changedDates.size) continue;
        await saveAttendanceHolidayMonth(draftMonth, [...monthDraft.checkedDates], [...monthDraft.checkedDefaultHolidayDates], monthDraft.changedDates);
        monthDraft.changedDates.clear();
      }
      state.settings.attendanceHolidaySavedAt = new Date().toISOString();
      saveState({ skipRemote: true });
      attendanceHolidaySavedMessage = "저장되었습니다.";
      attendanceHolidayDraftMonths = new Map();
      render();
      closeInfoModal();
      openAttendanceHolidayModal();
      notify("출석 휴일을 저장했습니다.");
    } catch (error) {
      console.error(error);
      notify("일부 출석 휴일을 저장하지 못했습니다. 선택은 유지되니 연결을 확인한 뒤 저장을 다시 눌러주세요.");
      saveButton.disabled = false;
      saveButton.textContent = "저장";
    }
  });

  return form;
}

function attendanceHolidayList() {
  const todayKey = getTodayDateKey();
  const rows = getVisibleAttendanceHolidays()
    .filter((holiday) => holiday.dateKey >= todayKey)
    .slice(0, 20)
    .map((holiday) =>
      el("tr", {}, [
        el("td", {}, [
          holiday.dateKey,
          holiday.isDefault ? el("span", { className: "badge" }, holiday.note || "기본 휴일") : null,
        ]),
        el("td", { className: "student-admin-actions" }, [
          holiday.isDefault
            ? button("휴일 해제", "mini-btn", "button", () => openAttendanceOnDefaultHoliday(holiday.dateKey))
            : button("삭제", "mini-btn danger", "button", () => removeAttendanceHoliday(holiday.dateKey)),
        ]),
      ])
    );

  return el("div", { className: "attendance-holiday-settings" }, [
    el("strong", {}, "자동/추가 휴일"),
    table(
      ["날짜", "관리"],
      rows.length ? rows : [el("tr", {}, [el("td", { colSpan: 2 }, el("div", { className: "empty table-empty" }, "등록된 출석 휴일이 없습니다."))])]
    ),
  ]);
}

function renderAttendanceHolidayCalendar(monthKey) {
  const [year, month] = monthKey.split("-").map(Number);
  const firstDay = new Date(year, month - 1, 1);
  const daysInMonth = new Date(year, month, 0).getDate();
  const draft = getAttendanceHolidayMonthDraft(monthKey);
  const todayKey = getTodayDateKey();
  const cells = [
    ...["일", "월", "화", "수", "목", "금", "토"].map((day) => el("div", { className: "attendance-calendar-weekday" }, day)),
  ];

  for (let index = 0; index < firstDay.getDay(); index += 1) {
    cells.push(el("div", { className: "attendance-calendar-empty" }, ""));
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateKey = `${monthKey}-${String(day).padStart(2, "0")}`;
    const disabled = dateKey < todayKey;
    const rawDefaultHoliday = getDefaultAttendanceHoliday(dateKey);
    const isOverridden = Boolean(rawDefaultHoliday) && !draft.checkedDefaultHolidayDates.has(dateKey);
    const defaultHoliday = isOverridden ? null : rawDefaultHoliday;
    const checkbox = el("input", {
      name: rawDefaultHoliday ? "openDefaultHolidayDate" : "holidayDate",
      type: "checkbox",
      value: dateKey,
      checked: rawDefaultHoliday ? !isOverridden : draft.checkedDates.has(dateKey),
      disabled,
    });
    const dayCell = el("label", { className: `attendance-calendar-day${disabled ? " disabled" : ""}${defaultHoliday ? " default-holiday" : ""}${isOverridden ? " open-default-holiday" : ""}` }, [
      checkbox,
      el("span", {}, String(day)),
      rawDefaultHoliday ? el("small", {}, isOverridden ? "출석일" : rawDefaultHoliday.note || "휴일") : null,
    ]);
    checkbox.addEventListener("change", () => {
      const dates = rawDefaultHoliday ? draft.checkedDefaultHolidayDates : draft.checkedDates;
      if (checkbox.checked) dates.add(dateKey);
      else dates.delete(dateKey);
      draft.changedDates.add(dateKey);
      attendanceHolidaySavedMessage = "";
      document.querySelector(".attendance-save-status")?.remove();
      if (rawDefaultHoliday) {
        dayCell.classList.toggle("default-holiday", checkbox.checked);
        dayCell.classList.toggle("open-default-holiday", !checkbox.checked);
        dayCell.querySelector("small").textContent = checkbox.checked ? rawDefaultHoliday.note || "휴일" : "출석일";
      }
    });
    cells.push(dayCell);
  }

  return el("div", { className: "attendance-calendar-grid" }, cells);
}

function getAttendanceHolidayCalendarMonth() {
  const fallback = getTodayDateKey().slice(0, 7);
  return /^\d{4}-\d{2}$/.test(attendanceHolidayCalendarMonth) ? attendanceHolidayCalendarMonth : fallback;
}

function moveAttendanceHolidayMonth(offset) {
  const [year, month] = getAttendanceHolidayCalendarMonth().split("-").map(Number);
  const date = new Date(year, month - 1 + offset, 1);
  attendanceHolidayCalendarMonth = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  closeInfoModal();
  openAttendanceHolidayModal({ preserveDraft: true });
}

function formatAttendanceHolidayMonth(monthKey) {
  const [year, month] = monthKey.split("-");
  return `${year}년 ${Number(month)}월`;
}

async function saveAttendanceHolidayMonth(monthKey, checkedDates, checkedDefaultHolidayDates = [], changedDates = null) {
  const checkedSet = new Set(checkedDates);
  const checkedDefaultHolidaySet = new Set(checkedDefaultHolidayDates);
  const todayKey = getTodayDateKey();
  const [year, month] = monthKey.split("-").map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const existingMonthDates = getCustomAttendanceHolidays()
    .map((holiday) => holiday.dateKey)
    .filter((dateKey) => dateKey.startsWith(`${monthKey}-`) && dateKey >= todayKey);
  const canChange = (dateKey) => dateKey.startsWith(`${monthKey}-`) && dateKey >= todayKey && (!changedDates || changedDates.has(dateKey));
  const datesToAdd = checkedDates.filter((dateKey) => canChange(dateKey) && !getAttendanceHoliday(dateKey) && !getDefaultAttendanceHoliday(dateKey));
  const datesToDelete = existingMonthDates.filter((dateKey) => canChange(dateKey) && !checkedSet.has(dateKey));

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateKey = `${monthKey}-${String(day).padStart(2, "0")}`;
    if (!canChange(dateKey) || !getDefaultAttendanceHoliday(dateKey)) continue;
    const shouldOpenAttendance = !checkedDefaultHolidaySet.has(dateKey);
    if (shouldOpenAttendance !== isAttendanceHolidayOverridden(dateKey)) {
      await setAttendanceHolidayOverride(dateKey, shouldOpenAttendance);
    }
  }

  // Finish each acknowledged change before moving on, so a failed save can be retried.
  for (const dateKey of datesToAdd) await setAttendanceHoliday(dateKey, "");
  for (const dateKey of datesToDelete) await deleteAttendanceHoliday(dateKey);
}

function getAttendanceHolidayMonthDraft(monthKey) {
  if (!attendanceHolidayDraftMonths.has(monthKey)) {
    const [year, month] = monthKey.split("-").map(Number);
    const checkedDefaultHolidayDates = new Set();
    for (let day = 1; day <= new Date(year, month, 0).getDate(); day += 1) {
      const dateKey = `${monthKey}-${String(day).padStart(2, "0")}`;
      if (getDefaultAttendanceHoliday(dateKey) && !isAttendanceHolidayOverridden(dateKey)) checkedDefaultHolidayDates.add(dateKey);
    }
    attendanceHolidayDraftMonths.set(monthKey, {
      checkedDates: new Set(getCustomAttendanceHolidays().filter((holiday) => holiday.dateKey.startsWith(`${monthKey}-`)).map((holiday) => holiday.dateKey)),
      checkedDefaultHolidayDates,
      changedDates: new Set(),
    });
  }
  return attendanceHolidayDraftMonths.get(monthKey);
}

function getVisibleAttendanceHolidays() {
  const todayKey = getTodayDateKey();
  const customHolidays = normalizeAttendanceHolidays(getCustomAttendanceHolidays());
  const holidays = new Map(customHolidays.map((holiday) => [holiday.dateKey, holiday]));
  for (let offset = 0; offset < 370; offset += 1) {
    const date = parseDateKeyAsLocalDate(todayKey);
    date.setDate(date.getDate() + offset);
    const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const defaultHoliday = getDefaultAttendanceHoliday(dateKey);
    if (defaultHoliday && !isAttendanceHolidayOverridden(dateKey) && !holidays.has(dateKey)) holidays.set(dateKey, defaultHoliday);
  }
  return [...holidays.values()].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

async function openAttendanceOnDefaultHoliday(dateKey) {
  if (!isTeacherAdmin()) return notify("출석 휴일 설정 권한이 없습니다.");
  if (!confirm(`${dateKey} 자동 휴일을 출석일로 열까요?`)) return;
  try {
    const draft = getAttendanceHolidayMonthDraft(dateKey.slice(0, 7));
    draft.checkedDefaultHolidayDates.delete(dateKey);
    draft.changedDates.add(dateKey);
    attendanceHolidaySavedMessage = "";
    closeInfoModal();
    openAttendanceHolidayModal({ preserveDraft: true });
  } catch (error) {
    console.error(error);
    notify("휴일 해제를 저장하지 못했습니다.");
  }
}

async function removeAttendanceHoliday(dateKey) {
  if (!isTeacherAdmin()) return notify("출석 휴일 설정 권한이 없습니다.");
  if (!confirm(`${dateKey} 출석 휴일을 삭제할까요?`)) return;
  try {
    await deleteAttendanceHoliday(dateKey);
    state.settings.attendanceHolidaySavedAt = new Date().toISOString();
    saveState({ skipRemote: true });
    attendanceHolidaySavedMessage = "삭제되었습니다.";
    attendanceHolidayDraftMonths = new Map();
    render();
    closeInfoModal();
    openAttendanceHolidayModal();
    notify("출석 휴일을 삭제했습니다.");
  } catch (error) {
    console.error(error);
    notify("출석 휴일 삭제를 서버에 반영하지 못했습니다.");
  }
}

function attendanceDeadlineForm(options = {}) {
  const enabledInput = el("input", {
    name: "attendanceDeadlineEnabled",
    type: "checkbox",
    checked: Boolean(state.settings.attendanceDeadlineEnabled),
  });
  const timeInput = el("input", {
    name: "attendanceDeadline",
    type: "time",
    value: state.settings.attendanceDeadline || "08:50",
  });
  const form = el("form", { className: "form-grid compact-form" }, [
    field("기본 마감 시간", timeInput),
    el("label", { className: "field attendance-toggle-field" }, [
      el("span", {}, "시간 제한"),
      el("div", { className: "attendance-toggle-control" }, [
        enabledInput,
        el("strong", {}, "출석 버튼 마감 적용"),
      ]),
    ]),
    el("div", { className: "field full" }, [
      el("div", { className: "attendance-modal-actions" }, [
        button("저장", "btn"),
        options.modal ? button("취소", "btn secondary", "button", closeInfoModal) : null,
      ]),
      el(
        "p",
        { className: "subtle attendance-deadline-note" },
        state.settings.attendanceDeadlineEnabled
          ? `기본 마감은 ${normalizeAttendanceDeadlineValue(state.settings.attendanceDeadline)}입니다. 날짜별 설정이 있으면 해당 날짜의 시간을 우선 적용합니다.`
          : "기본 시간 제한이 꺼져 있습니다. 날짜별 마감을 등록한 날에는 해당 시간 제한이 적용됩니다."
      ),
    ]),
  ]);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!isTeacherAdmin()) return notify("출석 시간 설정 권한이 없습니다.");
    const data = formData(form);
    const submitButton = form.querySelector("button[type='submit']");
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    try {
      await saveAppSettingsToRemote({
        attendanceDeadline: normalizeAttendanceDeadlineValue(data.attendanceDeadline),
        attendanceDeadlineEnabled: enabledInput.checked,
      });
      saveState({ skipRemote: true });
      if (options.modal) closeInfoModal();
      render();
      notify("출석 시간 설정을 저장했습니다.");
    } catch (error) {
      console.error(error);
      notify("출석 시간 설정을 서버에 저장하지 못했습니다.");
    } finally {
      submitButton.disabled = false;
    }
  });

  return form;
}

function attendanceDateDeadlineForm() {
  const overrides = normalizeAttendanceDateDeadlines(state.settings.attendanceDateDeadlines);
  const todayKey = getTodayDateKey();
  const dateInput = el("input", { name: "dateKey", type: "date", min: todayKey, value: todayKey, required: true });
  const timeInput = el("input", {
    name: "deadline", type: "time", required: true,
    value: overrides[todayKey] || normalizeAttendanceDeadlineValue(state.settings.attendanceDeadline),
  });
  const saveButton = button("날짜별 마감 저장", "btn");
  const holidayNote = el("p", { className: "subtle attendance-deadline-note", role: "status" });
  const updateHolidayNote = () => {
    holidayNote.textContent = isAttendanceHoliday(dateInput.value)
      ? "선택한 날짜는 휴일입니다. 출석을 받으려면 출석 휴일 설정에서 먼저 출석일로 변경해주세요."
      : "지정한 날에만 적용하며 다음 날에는 기본 설정으로 돌아갑니다. 시간은 24시간 기준입니다.";
  };
  dateInput.addEventListener("change", () => {
    timeInput.value = overrides[dateInput.value] || normalizeAttendanceDeadlineValue(state.settings.attendanceDeadline);
    updateHolidayNote();
  });
  updateHolidayNote();
  const rows = Object.entries(overrides).filter(([dateKey]) => dateKey >= todayKey)
    .sort(([a], [b]) => a.localeCompare(b)).map(([dateKey, time]) => el("tr", {}, [
      el("td", {}, dateKey),
      el("td", {}, time),
      el("td", {}, [
        button("수정", "mini-btn", "button", () => {
          dateInput.value = dateKey;
          timeInput.value = time;
          updateHolidayNote();
          timeInput.focus();
        }),
        button("삭제", "mini-btn danger", "button", () => saveOverride(dateKey, null)),
      ]),
    ]));
  const form = el("form", { className: "form-grid compact-form attendance-date-deadline-form" }, [
    el("strong", { className: "full" }, "날짜별 출석 마감"),
    field("적용 날짜", dateInput),
    field("이날의 마감 시간", timeInput),
    el("div", { className: "field full" }, [holidayNote, saveButton]),
    el("div", { className: "field full" }, [
      rows.length ? table(["날짜", "마감", "관리"], rows)
        : el("p", { className: "subtle" }, "등록된 날짜별 마감 시간이 없습니다."),
      el("p", { className: "subtle attendance-deadline-note" }, "날짜별 설정을 삭제하면 해당 날짜에도 기본 설정이 적용됩니다."),
    ]),
  ]);
  let saving = false;
  async function saveOverride(dateKey, deadline) {
    if (!isTeacherAdmin()) return notify("출석 시간 설정 권한이 없습니다.");
    if (saving) return;
    if (!isValidDateKey(dateKey) || dateKey < todayKey) return notify("오늘 이후의 날짜를 선택해주세요.");
    saving = true;
    form.querySelectorAll("button, input").forEach((node) => { node.disabled = true; });
    try {
      await saveAppSettingsToRemote({ attendanceDateOverride: { dateKey, deadline } });
      saveState({ skipRemote: true });
      render();
      openAttendanceDeadlineModal();
      notify(deadline === null ? "날짜별 마감을 삭제했습니다. 기본 설정이 적용됩니다." : "날짜별 출석 마감을 저장했습니다.");
    } catch (error) {
      console.error(error);
      notify("날짜별 출석 마감을 저장하지 못했습니다. 다시 시도해주세요.");
    } finally {
      saving = false;
      form.querySelectorAll("button, input").forEach((node) => { node.disabled = false; });
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    saveOverride(dateInput.value, timeInput.value);
  });
  return form;
}

function renderAttendanceTable(checks) {
  const headers = ["사유/출석 시각", "번호", "이름", "반", "상태", "담당자", "사유", "상세", "사진"];
  const rows = [...checks]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((check) =>
      el("tr", {}, [
        el("td", {}, formatDateCompact(check.createdAt)),
        el("td", {}, formatStudentNumber(check.studentId)),
        el("td", {}, check.studentName || "-"),
        el("td", {}, check.className || "-"),
        el("td", {}, attendanceStatusBadge(check)),
        el("td", {}, check.managerName || "-"),
        el("td", {}, check.reason || "-"),
        el("td", { className: "wide-cell" }, check.detail || "-"),
        el("td", {}, attendancePhotoButton(check)),
      ])
    );
  labelTableRows(headers, rows);

  return el("div", { className: "excel-table-wrap" }, [
    el("table", { className: "excel-table" }, [
      el("thead", {}, [
        el("tr", {}, headers.map((header) => el("th", {}, header))),
      ]),
      el("tbody", {}, rows),
    ]),
  ]);
}

function attendanceStatusBadge(check) {
  if (isTeacherReasonAttendanceCheck(check)) return el("span", { className: "badge approved" }, "사유 인증 출석");
  if (check.status === "pre_arrival_reason") return el("span", { className: "badge pending" }, "사유신청");
  if (check.status === "pre_arrival_verified") return el("span", { className: "badge approved" }, "사유 후 등원");
  return el("span", { className: "badge approved" }, "출석");
}

function attendancePhotoButton(check) {
  if (isTeacherReasonAttendanceCheck(check)) return el("span", {}, "사유 인증");
  const src = getAttendancePhotoSrc(check);
  const thumbnailSrc = getAttendanceThumbnailSrc(check);
  const arrivalSrc = getAttendanceArrivalPhotoSrc(check);
  const arrivalThumbnailSrc = getAttendanceArrivalThumbnailSrc(check);
  const buttons = [];
  if (src) {
    buttons.push(button("", "attendance-photo-thumb", "button", () => openPhotoModal({
      type: check.status === "present" ? "출석 인증" : "등원 전 사유 인증",
      photoUrl: src,
      thumbnailUrl: thumbnailSrc,
      uploadedAt: check.createdAt,
    }), [
      el("img", { src: thumbnailSrc, alt: "출석 인증 사진", loading: "lazy" }),
      el("span", {}, check.status === "present" ? "출석" : "사유"),
    ]));
  }
  if (arrivalSrc) {
    buttons.push(button("", "attendance-photo-thumb", "button", () => openPhotoModal({
      type: "등원 인증",
      photoUrl: arrivalSrc,
      thumbnailUrl: arrivalThumbnailSrc,
      uploadedAt: check.arrivedAt,
    }), [
      el("img", { src: arrivalThumbnailSrc, alt: "등원 인증 사진", loading: "lazy" }),
      el("span", {}, "등원"),
    ]));
  }
  return buttons.length ? el("div", { className: "attendance-photo-grid" }, buttons) : "-";
}

function isActionRequired(outing) {
  return isActiveOuting(outing);
}

function teacherOutingSection(titleText, outings, options, id = "") {
  const props = id ? { className: "teacher-section", id } : { className: "teacher-section" };
  return el("section", props, [
    el("div", { className: "section-heading" }, [
      el("h3", {}, titleText),
      el("span", {}, String(outings.length) + "건"),
    ]),
    outings.length ? renderTeacherOutingTable(outings, options) : el("div", { className: "empty" }, "해당 기록이 없습니다."),
  ]);
}

function completedTeacherOutingSections(outings, options, id = "") {
  const sortedOutings = sortOutingsByCreatedAtDesc(outings);
  const props = id ? { className: "teacher-section", id } : { className: "teacher-section" };
  return el("section", props, [
    el("div", { className: "section-heading" }, [
      el("h3", {}, "처리 완료"),
      el("span", {}, String(sortedOutings.length) + "건"),
    ]),
    sortedOutings.length
      ? el(
          "div",
          { className: "teacher-date-sections" },
          groupOutingsByCreatedDate(sortedOutings).map((group) =>
            el("section", { className: "teacher-date-section" }, [
              el("div", { className: "section-heading compact" }, [
                el("h3", {}, group.date),
                el("span", {}, String(group.outings.length) + "건"),
              ]),
              renderTeacherOutingTable(group.outings, options),
            ])
          )
        )
      : el("div", { className: "empty" }, "해당 기록이 없습니다."),
  ]);
}

function groupOutingsByCreatedDate(outings) {
  const groups = new Map();
  outings.forEach((outing) => {
    const date = formatDateKey(outing.createdAt);
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(outing);
  });
  return [...groups.entries()].map(([date, groupOutings]) => ({
    date,
    outings: sortOutingsByCreatedAtDesc(groupOutings),
  }));
}

function sortOutingsByCreatedAtDesc(outings) {
  return [...outings].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function renderTeacherOutingTable(outings, options = {}) {
  const showApprovalColumns = options.approvalColumns !== false;
  const headers = showApprovalColumns
    ? ["신청일", "번호", "이름", "사유", "상세", "예상", "인증", "복귀", "상태", "사진", "승인 담당자", "승인 시간", "승인 사유", "처리"]
    : ["신청일", "번호", "이름", "사유", "상세", "예상", "인증", "복귀", "상태", "사진", "처리"];
  const rows = outings.map((outing) =>
    el("tr", { id: getOutingRowId(outing) }, [
      el("td", { className: "outing-date-cell" }, formatDateCompact(outing.createdAt)),
      el("td", {}, formatStudentNumber(outing.studentId)),
      el("td", { className: "outing-name-cell" }, outing.studentName || "-"),
      el("td", { className: "outing-reason-cell" }, outing.reason || "-"),
      el("td", { className: "wide-cell" }, outing.earlyLeaveReason || outing.detail || "-"),
      el("td", { className: "outing-expected-cell" }, formatExpectedReturn(outing.expectedReturn)),
      el("td", { className: "outing-time-cell" }, formatTime(outing.verifiedAt)),
      el("td", { className: "outing-time-cell" }, formatTime(getOutingReturnedAt(outing))),
      el("td", { className: "outing-status-cell" }, statusBadge(outing)),
      el("td", { className: "outing-photo-cell" }, photoMiniList(outing.photos)),
      showApprovalColumns ? el("td", { className: "approval-history-cell" }, approvalManagerSummary(outing)) : null,
      showApprovalColumns ? el("td", { className: "approval-history-cell" }, approvalTimeSummary(outing)) : null,
      showApprovalColumns ? el("td", { className: "approval-reason-cell" }, approvalReasonSummary(outing)) : null,
      el("td", { className: "action-cell" }, teacherRowActions(outing, options)),
    ].filter(Boolean))
  );
  labelTableRows(headers, rows);

  return el("div", { className: "excel-table-wrap" }, [
    el("table", { className: `excel-table teacher-outing-table${showApprovalColumns ? "" : " no-approval-columns"}` }, [
      el("thead", {}, [
        el("tr", {}, headers.map((header) => el("th", {}, header))),
      ]),
      el("tbody", {}, rows),
    ]),
  ]);
}

function teacherRowActions(outing, options = {}) {
  if (options.trash) {
    return hasTeacherPermission("outing.delete")
      ? el("div", { className: "teacher-action-stack" }, [button("복구", "mini-btn", "button", () => restoreOuting(outing.id))])
      : [];
  }
  const canDecide = outing.decision === "pending" && outing.status !== "returned" && hasTeacherPermission("outing.approve");
  const canCancelApproval = outing.decision === "approved" && !isReturnPhotoCompleted(outing) && hasTeacherPermission("outing.approve");
  const canGiveNotReturnedPenalty = canGiveNotReturnedPenaltyForOuting(outing);
  const canRejectWithPenalty = canDecide && hasTeacherPermission("penalties.write");

  const actions = [
    canDecide ? button("승인", "mini-btn", "button", () => approveOutingFromTeacher(outing)) : null,
    canDecide ? button("반려", "mini-btn danger", "button", () => {
      if (canRejectWithPenalty) openRejectOutingPenaltyModal(outing);
      else decideOuting(outing.id, "rejected");
    }) : null,
    canGiveNotReturnedPenalty && !canDecide
      ? hasNotReturnedPenaltyForOuting(outing)
        ? el("button", { className: "mini-btn", type: "button", disabled: true }, "미복귀 벌점 부여 완료")
        : button("미복귀 벌점 부여", "mini-btn danger", "button", () => openNotReturnedPenaltyModal(outing))
      : null,
    canCancelApproval ? button("승인 취소", "mini-btn danger", "button", () => cancelOutingApproval(outing)) : null,
    hasTeacherPermission("outing.memo") ? button("메모", "mini-btn", "button", () => {
      const memo = prompt("교사용 메모", outing.teacherMemo || "");
      if (memo === null) return;
      outing.teacherMemo = memo;
      saveState();
      render();
    }) : null,
    hasTeacherPermission("outing.delete") ? button("삭제", "mini-btn danger", "button", () => deleteOuting(outing.id)) : null,
  ].filter(Boolean);

  return actions.length ? el("div", { className: "teacher-action-stack" }, actions) : [];
}

async function cancelOutingApproval(outing) {
  if (!outing || !hasTeacherPermission("outing.approve")) return;
  if (isReturnPhotoCompleted(outing)) {
    notify("복귀 인증 사진이 있는 건은 승인 취소할 수 없습니다.");
    return;
  }
  const nextStatus = getApprovalCancelStatus(outing);
  const nextStepLabel = nextStatus === "verified" ? "복귀 인증 단계" : "사진 인증 단계";
  if (!confirm(`승인을 취소하고 학생을 ${nextStepLabel}로 되돌릴까요?`)) return;

  const previous = {
    decision: outing.decision,
    status: outing.status,
    returnedAt: outing.returnedAt,
    approvedBy: outing.approvedBy,
    approvedAt: outing.approvedAt,
    approvalReason: outing.approvalReason,
  };

  outing.decision = "pending";
  outing.status = nextStatus;
  outing.returnedAt = "";
  outing.approvedBy = "";
  outing.approvedAt = "";
  outing.approvalReason = "";
  saveState({ skipRemote: true });
  render();

  try {
    await updateOutingDecisionToRemote(outing);
    notify(`승인을 취소하고 ${nextStepLabel}로 되돌렸습니다.`);
  } catch (error) {
    console.error(error);
    outing.decision = previous.decision;
    outing.status = previous.status;
    outing.returnedAt = previous.returnedAt;
    outing.approvedBy = previous.approvedBy;
    outing.approvedAt = previous.approvedAt;
    outing.approvalReason = previous.approvalReason;
    saveState({ skipRemote: true });
    render();
    notify("승인 취소 저장 중 오류가 발생했습니다.");
  }
}

function getApprovalCancelStatus(outing) {
  return isOutingReadyForReturnAfterApprovalCancel(outing) ? "verified" : "requested";
}

function isOutingReadyForReturnAfterApprovalCancel(outing) {
  return Boolean(
    outing &&
      hasTeacherOutingPhotoType(outing, "현장 인증") &&
      (!isTeacherOutingReceiptRequired(outing) || hasTeacherOutingPhotoType(outing, "영수증 인증"))
  );
}

function isTeacherOutingReceiptRequired(outing) {
  return String(outing?.reason || "").trim() === "병원";
}

function hasTeacherOutingPhotoType(outing, type) {
  return (outing?.photos || []).some((photo) => photo?.type === type);
}

function approveOutingFromTeacher(outing) {
  if (!outing || !hasTeacherPermission("outing.approve")) return;
  if (!isReturnPhotoCompleted(outing)) {
    openApprovalWithoutReturnPhotoModal(outing);
    return;
  }
  decideOuting(outing.id, "approved", {
    approvedBy: teacherAuth.user?.username || "",
    approvalReason: "복귀 인증 사진 확인",
  });
}

function openApprovalWithoutReturnPhotoModal(outing) {
  closeInfoModal();
  const managerInput = managerNameControl();
  const reasonInput = textarea("approvalReason", "복귀 사진 없이 승인하는 사유를 입력하세요.");
  reasonInput.required = true;
  const form = el("form", { className: "form-grid penalty-form" }, [
    field("학생", el("strong", {}, `${outing.studentName || "-"} (${formatStudentNumber(outing.studentId)})`)),
    field("신청일", el("span", {}, formatDateCompact(outing.createdAt))),
    field("예상 복귀", el("span", {}, formatExpectedReturn(outing.expectedReturn))),
    field("담당자", managerInput),
    field("승인 사유", reasonInput, "full"),
    el("div", { className: "field full" }, [
      el("div", { className: "attendance-modal-actions" }, [
        button("승인 처리", "btn"),
        button("취소", "btn secondary", "button", closeInfoModal),
      ]),
    ]),
  ]);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = formData(form);
    const managerName = String(data.managerName || "").trim();
    const approvalReason = String(data.approvalReason || "").trim();
    if (!managerName) return notify("담당자를 선택해주세요.");
    if (!approvalReason) return notify("승인 사유를 입력해주세요.");

    const submitButton = form.querySelector("button[type='submit']");
    if (submitButton) {
      submitButton.disabled = true;
      setButtonLoading(submitButton, "저장 중...");
    }
    try {
      await decideOuting(outing.id, "approved", { approvalManagerName: managerName, approvalReason, throwOnError: true });
      closeInfoModal();
    } catch (error) {
      console.error(error);
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "승인 처리";
      }
    }
  });

  const modal = el("div", { className: "info-modal", role: "dialog", ariaModal: "true" }, [
    el("button", { className: "info-modal-backdrop", type: "button", ariaLabel: "승인 사유 입력 닫기" }),
    el("div", { className: "info-modal-panel penalty-modal" }, [
      el("strong", {}, "복귀 사진 없이 승인"),
      form,
    ]),
  ]);
  modal.querySelector(".info-modal-backdrop").addEventListener("click", closeInfoModal);
  document.body.appendChild(modal);
  document.addEventListener("keydown", closeInfoModalOnEscape);
}

function approvalHistorySummary(outing) {
  if (outing.decision !== "approved") return "-";
  const items = [
    outing.approvedBy ? el("span", {}, outing.approvedBy) : null,
    outing.approvedAt ? el("span", {}, formatDateCompact(outing.approvedAt)) : null,
    outing.approvalReason ? el("small", {}, outing.approvalReason) : null,
  ].filter(Boolean);
  return items.length ? el("div", { className: "approval-history" }, items) : "-";
}

function approvalManagerSummary(outing) {
  if (outing.decision !== "approved") return "-";
  return outing.approvedBy || "-";
}

function approvalTimeSummary(outing) {
  if (outing.decision !== "approved") return "-";
  return outing.approvedAt ? formatDateCompact(outing.approvedAt) : "-";
}

function approvalReasonSummary(outing) {
  if (outing.decision !== "approved") return "-";
  return outing.approvalReason || "-";
}

function canGiveNotReturnedPenaltyForOuting(outing) {
  return hasTeacherPermission("penalties.write")
    && outing?.decision !== "approved"
    && outing?.decision !== "rejected"
    && outing?.status !== "returned";
}

function getOutingRowId(outing) {
  return `outing-row-${outing.id || ""}`;
}

function hasNotReturnedPenaltyForOuting(outing) {
  const label = notReturnedPenaltyReasonLabel(outing);
  return (state.penalties || []).some((penalty) =>
    String(penalty.studentId || "").trim() === String(outing?.studentId || "").trim()
    && !isPenaltyDeleted(penalty)
    && Number(penalty.points) > 0
    && String(penalty.reason || "").startsWith(label)
  );
}

function notReturnedPenaltyReasonLabel(outing) {
  return `${NOT_RETURNED_PENALTY_REASON_PREFIX} (신청: ${formatDateCompact(outing?.createdAt)})`;
}

function photoMiniList(photos = []) {
  photos = normalizeOutingPhotosByType(photos);
  if (!photos.length) return "-";
  return el(
    "div",
    { className: "photo-mini-list" },
    photos.map((photo) => {
      const thumbnailSrc = getOutingThumbnailSrc(photo);
      const label = photo.type || "인증 사진";
      const photoButton = button("", "photo-mini-button", "button", () => openLoadedOutingPhotoModal(photo), [
        thumbnailSrc
          ? el("img", { src: thumbnailSrc, alt: label, loading: "lazy" })
          : el("span", { className: "photo-mini-placeholder" }, "보기"),
        el("span", { className: "photo-mini-label" }, label.replace(" 인증", "")),
      ]);
      photoButton.title = label;
      photoButton.ariaLabel = label + " 보기";
      return photoButton;
    })
  );
}

function renderStudentsAdmin() {
  if (!hasTeacherPermission("students.read")) return renderForbidden();
  if (studentPersonHistory && isTeacherAdmin()) return renderStudentPersonHistory();
  return el("div", { className: "grid" }, [
    isTeacherAdmin() ? renderStudentPersonSearch() : null,
    renderOnlineManagedStudyCafeTogglePanel(),
    renderLectureApplicationsAdminPanel(),
    teacherStudentForm(),
  ].filter(Boolean));
}

function renderStudentPushAdmin() {
  if (!hasTeacherPermission("notices.write")) return renderForbidden();
  return el("div", { className: "grid student-push-admin" }, [renderStudentPushAdminPanel()]);
}

function renderDeviceHistoryAdmin() {
  if (!hasTeacherPermission("students.read")) return renderForbidden();
  const events = getFilteredDeviceHistoryEvents();
  const rows = events.map(({ event, student }) =>
    el("tr", {}, [
      el("td", {}, formatDateCompact(event.createdAt)),
      el("td", {}, student ? getStudentCohort(student) || "-" : getCohortFromStudentId(event.studentId)),
      el("td", {}, student ? formatStudentNumber(student.id) : formatStudentNumber(event.studentId)),
      el("td", {}, student?.name || event.studentName || "-"),
      el("td", {}, studentRegistrationEventLabel(event.eventType)),
      el("td", {}, studentRegistrationActorLabel(event.actor)),
      el("td", {}, event.reason || "-"),
      el("td", {}, event.clientDisplayMode || "-"),
      el("td", { title: event.clientUserAgent || "" }, formatUserAgentPreview(event.clientUserAgent)),
      el("td", { title: event.deviceToken || "" }, formatDeviceTokenPreview(event.deviceToken)),
      el("td", { className: "student-admin-actions" }, [
        student ? button("학생별 보기", "mini-btn", "button", () => openStudentRegistrationHistory(student.id)) : null,
      ]),
    ])
  );

  return el("div", { className: "grid device-history-admin" }, [
    panel("기기 등록 이력", [
      el("p", { className: "subtle" }, "학생 앱 기기 등록과 초기화 기록을 시간순으로 확인합니다."),
      deviceHistorySearchControls(events.length),
      table(
        ["일시", "기수", "번호", "이름", "내용", "처리자", "사유", "환경", "브라우저", "기기 토큰", "관리"],
        rows.length ? rows : [el("tr", {}, [el("td", { colSpan: 11 }, el("div", { className: "empty table-empty" }, "조회할 기기 등록 이력이 없습니다."))])]
      ),
    ]),
  ]);
}

function renderTrackOptionsAdmin() {
  if (!hasTeacherPermission("students.read")) return renderForbidden();
  return el("div", { className: "grid" }, [trackOptionAdminPanel()]);
}

function renderManagersAdmin() {
  if (!hasTeacherPermission("managers.read")) return renderForbidden();
  return el("div", { className: "grid" }, [managerAdminPanel()]);
}

function renderNoticesAdmin() {
  if (!hasTeacherPermission("notices.read")) return renderForbidden();
  return el("div", { className: "grid" }, [noticeAdminPanel()]);
}

function renderDuplicates() {
  if (!hasTeacherPermission("outing.audit")) return renderForbidden();
  return el("div", { className: "grid" }, [renderDuplicatePhotoPanel()]);
}

function teacherFilterControls() {
  const search = input("teacherSearch", "search", "이름, 고유번호, 사유 검색", teacherFilters.query);
  const sort = select("teacherSort", ["이름순", "최신순"]);
  sort.value = teacherFilters.sort === "latest" ? "최신순" : "이름순";

  const form = el("form", { className: "teacher-search" }, [
    field("검색", search),
    el("div", { className: "field" }, [
      el("span", {}, " "),
      button("검색", "btn secondary"),
    ]),
  ]);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    teacherFilters.query = search.value;
    render();
  });

  sort.addEventListener("change", (event) => {
    teacherFilters.sort = event.target.value === "최신순" ? "latest" : "name";
    render();
  });

  return el("div", { className: "teacher-tools" }, [form, field("정렬", sort)]);
}

function getTeacherOutingsInCohort(cohort = selectedStudentCohort) {
  return (state.outings || []).filter((outing) => isTeacherOutingInCohort(outing, cohort));
}

function isTeacherOutingInCohort(outing, cohort = selectedStudentCohort) {
  if (!cohort) return true;
  return getStudentCohort({ id: outing.studentId }) === cohort;
}

function getFilteredTeacherOutings(cohort = selectedStudentCohort) {
  const query = teacherFilters.query.trim().toLowerCase();
  const filtered = getTeacherOutingsInCohort(cohort).filter((outing) => {
    if (!query) return true;
    return [outing.studentName, outing.studentId, outing.reason, outing.detail, outing.className, outing.earlyLeaveReason]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(query));
  });

  return filtered.sort((a, b) => {
    if (teacherFilters.sort === "latest") return new Date(b.createdAt) - new Date(a.createdAt);
    const nameCompare = String(a.studentName || "").localeCompare(String(b.studentName || ""), "ko-KR");
    if (nameCompare !== 0) return nameCompare;
    return new Date(b.createdAt) - new Date(a.createdAt);
  });
}

function renderDuplicatePhotoPanel() {
  const groups = findDuplicatePhotoGroups(state.outings);
  if (!groups.length) return panel("중복 사진 의심", [el("div", { className: "empty" }, "같은 사진으로 보이는 인증 내역이 없습니다.")]);

  return panel("중복 사진 의심", [
    el("p", { className: "subtle" }, "같은 이미지 데이터가 여러 외출 기록에 연결된 경우입니다. 사진을 재사용한 학생이 있는지 확인할 때 참고하세요."),
    el(
      "div",
      { className: "duplicate-list" },
      groups.map((group) =>
        el("article", { className: "duplicate-item" }, [
          button("", "duplicate-photo-button", "button", () => openDuplicatePhotoModal(group), [
            el("img", { src: group.photo.dataUrl, alt: group.photo.type }),
          ]),
          el("div", {}, [
            el("strong", {}, group.photo.type + " · " + group.items.length + "건"),
            el("p", { className: "subtle" }, group.items.map((item) => item.studentName + " (" + item.studentId + ")").join(", ")),
          ]),
        ])
      )
    ),
  ]);
}

function openDuplicatePhotoModal(group) {
  openPhotoModal({
    ...group.photo,
    type: group.photo.type + " · " + group.items.length + "건",
    details: group.items.map((item) => {
      const date = formatDateKey(item.duplicatePhotoUploadedAt || item.createdAt);
      return `${item.studentName || "학생"} (${item.studentId || "-"}) · 인증 날짜 ${date}`;
    }),
  });
}

function findDuplicatePhotoGroups(outings) {
  const map = new Map();
  outings.forEach((outing) => {
    outing.photos.forEach((photo) => {
      if (!photo.dataUrl) return;
      const key = photo.dataUrl;
      if (!map.has(key)) map.set(key, { photo, items: [] });
      map.get(key).items.push({ ...outing, duplicatePhotoUploadedAt: photo.uploadedAt });
    });
  });

  return [...map.values()]
    .map((group) => ({ ...group, items: uniqueBy(group.items, (item) => item.id) }))
    .filter((group) => group.items.length > 1);
}

function uniqueBy(items, keyFn) {
  const seen = new Set();
  return items.filter((item) => {
    const key = keyFn(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function renderTrash() {
  if (!hasTeacherPermission("outing.delete")) return renderForbidden();
  const deleted = state.deletedOutings || [];
  return el("div", { className: "grid" }, [
    panel("삭제 내역", [
      el("p", { className: "subtle" }, "삭제된 외출 신청 기록을 확인하고 복구할 수 있습니다."),
      deleted.length ? renderTeacherOutingTable(deleted, { trash: true }) : el("div", { className: "empty" }, "삭제된 외출 신청 기록이 없습니다."),
    ]),
  ]);
}

function getStudentProfileForTeacher(studentId) {
  const id = String(studentId || "").trim();
  const student = findStudent(id);
  const localProfile = state.settings.studentProfiles?.[id] || null;
  if (student?.track || student?.gender || student?.passwordHash || student?.deviceToken || student?.appRegisteredAt) {
    return {
      initialTrack: normalizeCoastGuardTrack(localProfile?.initialTrack || localProfile?.track || student.track),
      track: normalizeCoastGuardTrack(localProfile?.track || student.track),
      gender: student.gender || localProfile?.gender || "",
      passwordHash: student.passwordHash || localProfile?.passwordHash || "",
      deviceToken: student.deviceToken || localProfile?.deviceToken || "",
      authedAt: student.appRegisteredAt || localProfile?.authedAt || "",
    };
  }
  return localProfile;
}

function getTeacherStudentRegisteredTrack(student) {
  const profile = getStudentProfileForTeacher(student?.id);
  return normalizeCoastGuardTrack(student?.track || profile?.track || profile?.initialTrack);
}

function upsertStudents(students, className, track = "", studentCategory = "offline", cohort = "") {
  let created = 0;
  let updated = 0;
  const nextTrack = normalizeCoastGuardTrack(track);
  const nextClassName = String(className || "").trim() || state.settings.className;
  const nextCategory = normalizeStudentCategory(studentCategory) || "offline";
  const nextCohort = nextCategory === "lecture" ? "" : String(cohort || "").trim();
  students.forEach((student) => {
    const existing = findStudent(student.id);
    const payload = {
      id: student.id,
      name: student.name,
      className: nextClassName,
      studentCategory: nextCategory,
      cohort: nextCohort || inferLegacyStudentCohort(student.id),
      track: nextTrack || normalizeCoastGuardTrack(existing?.track),
      gender: existing?.gender || "",
      passwordHash: existing?.passwordHash || "",
      deviceToken: existing?.deviceToken || "",
      appRegisteredAt: existing?.appRegisteredAt || "",
      attendanceExcluded: existing?.attendanceExcluded === true || nextCategory !== "offline",
      fitnessExcluded: existing?.fitnessExcluded === true,
      isActive: true,
      rosterRemovedAt: "",
      createdAt: existing?.createdAt || new Date().toISOString(),
    };
    if (existing) {
      Object.assign(existing, payload);
      updated += 1;
    } else {
      state.students.push(payload);
      created += 1;
    }
  });
  return { created, updated };
}
