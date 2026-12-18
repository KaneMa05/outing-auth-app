const STORAGE_KEY = "ronpark_outing_auth_v2";
const APP_MODE = document.body.dataset.appMode === "teacher" ? "teacher" : "student";
const DEFAULT_ATTENDANCE_DEADLINE = "08:50";
// Keep upcoming cohorts available to administrators before students enroll.
const PRE_REGISTERED_STUDENT_COHORTS = APP_MODE === "teacher" ? ["19"] : [];
const DEFAULT_STUDENT_COHORT = PRE_REGISTERED_STUDENT_COHORTS[0] || "18";
const STUDENT_CATEGORY_OPTIONS = [
  { value: "offline", label: "오프라인 학생" },
  { value: "online_managed", label: "온라인 관리반" },
  { value: "lecture", label: "수강생" },
];
const STUDENT_CATEGORY_VALUES = new Set(STUDENT_CATEGORY_OPTIONS.map((option) => option.value));
const DEFAULT_IMPORTANT_NOTICES = [];
const FINAL_GRADE_SUBJECTS = ["법규", "개론", "형사", "영어", "항해", "기관", "형소법(공판)"];
const LEGACY_SAMPLE_NOTICE_IDS = new Set(["attendance-guide", "outing-guide"]);
const APP_SETTINGS_NOTICE_ID = "__app_settings__";
const ATTENDANCE_OPEN_OVERRIDE_NOTE = "__open_attendance_day__";
const KOREA_PUBLIC_HOLIDAYS = {
  2026: {
    "2026-01-01": "신정",
    "2026-02-16": "설날",
    "2026-02-17": "설날",
    "2026-02-18": "설날",
    "2026-03-01": "3·1절",
    "2026-03-02": "3·1절 대체공휴일",
    "2026-05-01": "근로자의 날",
    "2026-05-05": "어린이날",
    "2026-05-24": "부처님오신날",
    "2026-05-25": "부처님오신날 대체공휴일",
    "2026-06-03": "전국동시지방선거일",
    "2026-06-06": "현충일",
    "2026-08-15": "광복절",
    "2026-08-17": "광복절 대체공휴일",
    "2026-09-24": "추석",
    "2026-09-25": "추석",
    "2026-09-26": "추석",
    "2026-10-03": "개천절",
    "2026-10-05": "개천절 대체공휴일",
    "2026-10-09": "한글날",
    "2026-12-25": "기독탄신일",
  },
};

const state = loadState();
let currentRoute = "";
let selectedStudentCohort = DEFAULT_STUDENT_COHORT;

const app = document.querySelector("#app");
const title = document.querySelector("#page-title");
const toast = document.querySelector("#toast");
const topActions = document.querySelector(".top-actions");
const seedButton = document.querySelector("#seed-demo");
const resetButton = document.querySelector("#reset-data");
let remoteStore = createRemoteStore();
const localDevStoreUrl = createLocalDevStoreUrl();
const STUDENT_RESUME_REFRESH_DELAY_MS = 1200;
const STUDENT_AUTO_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const STUDENT_AUTO_REFRESH_JITTER_MS = 30 * 1000;
const STUDENT_GRADES_REFRESH_INTERVAL_MS = 30 * 1000;
const TEACHER_WEEKLY_GRADE_REFRESH_INTERVAL_MS = 30 * 1000;
const TEACHER_OUTING_REFRESH_INTERVAL_MS = 5000;
const TEACHER_OUTING_REALTIME_REFRESH_INTERVAL_MS = 30000;
const TEACHER_OUTING_RENDER_DEBOUNCE_MS = 450;
const TEACHER_OUTING_RESUME_DELAY_MS = 250;
const STUDENT_EXAM_DATA_REFRESH_INTERVAL_MS = 30000;
const STUDENT_DEVICE_VALIDATION_INTERVAL_MS = 5 * 60 * 1000;
const STUDENT_DEVICE_REVOKED_MESSAGE = "이 기기의 등록이 해제되었습니다. 다시 등록해주세요.";
const STUDENT_ENROLLMENT_ENDED_MESSAGE = "수강 기간이 종료되었습니다.";
let studentDeviceLogoutMessage = STUDENT_DEVICE_REVOKED_MESSAGE;
const STUDENT_SCOPED_REFRESH_ENABLED = new URLSearchParams(location.search).get("scopedRefresh") !== "0";
const STUDENT_INTERACTION_PAUSE_MS = 15000;
const STUDENT_FILE_PICKER_PAUSE_MS = 120000;
const STUDENT_PULL_REFRESH_THRESHOLD = 82;
const APP_SETTINGS_API_FALLBACK_INTERVAL_MS = 5 * 60 * 1000;
const ATTENDANCE_PHOTO_BUCKET = "attendance-photos";
const OUTING_PHOTO_BUCKET = "outing-photos";
const ORIGINAL_PHOTO_FALLBACK_MAX_BYTES = 8 * 1024 * 1024;
const chunkArray = (items, size) => {
  const result = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
};
let isRemoteLoading = false;
let isRemoteSaving = false;
let attendanceHolidayRevision = 0;
let remoteSaveTimer = null;
let localDevSaveTimer = null;
let hasPendingRemoteSave = false;
let isLocalDevLoading = false;
let isLocalDevSaving = false;
let isRemoteRefreshStarted = false;
let remoteResumeRefreshTimer = null;
let studentRouteRefreshTimer = null;
let studentAutoRefreshTimer = null;
let studentOutingRenderPending = false;
let studentRealtimeChannel = null;
let studentRealtimeStudentId = "";
let studentRealtimeDeviceTimer = null;
let studentRealtimeRenderTimer = null;
let teacherOutingRefreshTimer = null;
let teacherOutingResumeTimer = null;
let teacherOutingRealtimeChannel = null;
let teacherOutingRealtimeConnected = false;
let teacherOutingRenderTimer = null;
let teacherWeeklyGradeRefreshTimer = null;
let isTeacherOutingRefreshing = false;
let teacherOutingRenderPending = false;
let lastTeacherOutingSignature = "";
let teacherBaseDataLoaded = false;
let teacherMenuDataEpoch = 0;
let teacherMenuDataLoads = new Map();

function resetTeacherMenuDataLoads() {
  teacherBaseDataLoaded = false;
  teacherMenuDataEpoch += 1;
  teacherMenuDataLoads = new Map();
}

function teacherDataGroupsForRoute(route) {
  if (["weekly-exams", "weekly-absences", "track-subjects"].includes(route)) return ["exams"];
  if (["grades", "student-preview", "students"].includes(route)) return ["exams", "finals"];
  if (route === "device-history") return ["devices"];
  return [];
}

async function loadTeacherMenuRows(table, columns, order, optionalColumns = [], limit = null) {
  let selected = columns;
  for (;;) {
    const rows = [];
    let failure = null;
    for (let from = 0; ; from += 500) {
      let query = remoteStore.from(table).select(selected);
      for (const [column, ascending] of order) query = query.order(column, { ascending });
      const result = await query.range(from, Math.min(from + 499, limit == null ? Infinity : limit - 1));
      if (result.error) { failure = result.error; break; }
      rows.push(...(result.data || []));
      if ((result.data || []).length < 500 || (limit != null && rows.length >= limit)) break;
    }
    if (!failure) return rows;
    if (isMissingRelationError(failure, table)) return [];
    const missing = optionalColumns.find(column => selected.split(",").includes(column) && isMissingColumnError(failure, column));
    if (!missing) throw failure;
    selected = selected.split(",").filter(column => column !== missing).join(",");
  }
}

async function loadTeacherMenuDataGroup(group) {
  const epoch = teacherMenuDataEpoch;
  const entry = teacherMenuDataLoads.get(group) || { loaded: false, error: null, promise: null };
  teacherMenuDataLoads.set(group, entry);
  if (entry.loaded) return true;
  if (entry.promise) return entry.promise;
  entry.error = null;
  entry.promise = (async () => {
    let updates;
    if (group === "exams") {
      const specs = [
        ["exams", "id,name,cohort,week_number,start_at,end_at,target_tracks,is_published,score_release_mode,explanation_release_mode,created_at,updated_at", [["week_number", false], ["created_at", false], ["id", true]], ["cohort"], "exams", mapExamFromRemote],
        ["exam_sections", "id,exam_id,track,subject,question_count,total_score,is_active,created_at", [["created_at", true], ["id", true]], [], "examSections", mapExamSectionFromRemote],
        ["exam_answers", "id,exam_section_id,question_number,correct_answer,correct_answers,points,target_tracks", [["exam_section_id", true], ["question_number", true], ["id", true]], ["correct_answers", "target_tracks"], "examAnswers", mapExamAnswerFromRemote],
        ["exam_files", "id,exam_section_id,file_type,file_path,file_url,original_name,uploaded_at", [["uploaded_at", false], ["id", true]], [], "examFiles", mapExamFileFromRemote],
        ["exam_subject_settings", "id,track,subject,question_count,total_score,is_active,sort_order,created_at,updated_at", [["sort_order", true], ["created_at", true], ["id", true]], [], "examSubjectSettings", mapExamSubjectSettingFromRemote],
      ];
      updates = Object.fromEntries(await Promise.all(specs.map(async ([table, columns, order, optional, key, mapper]) =>
        [key, (await loadTeacherMenuRows(table, columns, order, optional)).map(mapper)])));
    } else if (group === "finals") {
      const columns = "id,round,student_id,student_name,track,cohort,is_external_final_score,score,max_score,wrong_count,subject_scores,status,updated_at,created_at";
      const result = await loadStudentFinalScoresFromRemote(columns, [], "");
      if (result.error && !isMissingRelationError(result.error, "final_exam_scores")) throw result.error;
      updates = { finalExamScores: (result.data || []).map(mapFinalExamScoreFromRemote) };
    } else if (group === "devices") {
      const rows = await loadTeacherMenuRows("student_registration_events", "id,student_id,student_name,event_type,device_token,reason,actor,client_display_mode,client_user_agent,created_at", [["created_at", false], ["id", true]], [], 1000);
      updates = { studentRegistrationEvents: rows.map(mapStudentRegistrationEventFromRemote) };
    } else throw new Error("unknown_teacher_data_group");
    if (epoch !== teacherMenuDataEpoch || !teacherAuth.authenticated) return false;
    Object.assign(state, updates);
    if (group === "exams") {
      const normalized = normalizeLoadedWeeklySectionScores();
      await persistNormalizedWeeklySectionScores(normalized);
    }
    entry.loaded = true;
    return true;
  })().catch(error => {
    if (epoch === teacherMenuDataEpoch) entry.error = error;
    return false;
  }).finally(() => {
    entry.promise = null;
    if (epoch === teacherMenuDataEpoch && teacherAuth.authenticated) renderAppIfReady();
  });
  return entry.promise;
}

function renderTeacherDataRoute(renderFn) {
  if (!remoteStore) return renderFn();
  const groups = teacherDataGroupsForRoute(currentRoute);
  if (!groups.length) return renderFn();
  if (!teacherBaseDataLoaded || isRemoteLoading) return renderDataLoadingState();
  const pending = groups.filter(group => !teacherMenuDataLoads.get(group)?.loaded);
  if (!pending.length) return renderFn();
  const failed = pending.filter(group => teacherMenuDataLoads.get(group)?.error);
  if (failed.length) return el("div", { className: "empty" }, [
    el("p", {}, "자료를 불러오지 못했습니다. 다시 시도해주세요."),
    button("다시 불러오기", "btn secondary", "button", () => {
      failed.forEach(group => loadTeacherMenuDataGroup(group));
      renderAppIfReady();
    }),
  ]);
  pending.forEach(group => loadTeacherMenuDataGroup(group));
  return renderDataLoadingState();
}
const teacherWeeklyGradeLoadedExamIds = new Set();
const teacherWeeklyGradeLoadPromises = new Map();
const teacherWeeklyGradeSummaryLoadedExamIds = new Set();
const teacherWeeklyGradeSummaryLoadPromises = new Map();
const teacherFitnessLoadedScopeKeys = new Set();
const teacherFitnessLoadPromises = new Map();
let studentExamDataLastLoadedAt = 0;
let studentExamDataStudentId = "";
let studentGradeMetadataRevision = null;
let teacherOutingReadRevisions = null;
const STUDENT_GRADE_METADATA_TABLES = ["students", "notices", "track_options", "exams", "exam_sections", "exam_answers", "exam_files", "exam_subject_settings"];
let studentDeviceValidationAttemptedAt = 0;
let isStudentLocalSnapshotSavePending = false;
let deferredInstallPrompt = null;
let studentFilePickerOpenedAt = 0;
let studentInteractionPausedUntil = 0;
let isStudentInteractionTrackingStarted = false;
let isStudentPullRefreshStarted = false;
let appSettingsApiLastLoadedAt = 0;
let curriculumQuestReleaseVerified = false;
let lastRemoteAppSettingsHadSeatAssignments = false;
let studentPullStartY = 0;
let studentPullDistance = 0;
let studentPullPointerId = null;
let studentPullIndicator = null;
const teacherAuth = {
  checked: APP_MODE !== "teacher",
  authenticated: APP_MODE !== "teacher",
  user: null,
};

const routePermissions = {
  home: null,
  outing: "outing.read",
  "weekly-exams": "grades.read",
  "weekly-absences": "grades.read",
  grades: "grades.read",
  fitness: "fitness.read",
  "track-subjects": "grades.read",
  penalties: "penalties.read",
  seats: "seats.read",
  attendance: "attendance.read",
  "study-cafe-admin": "study_cafe.read",
  "study-cafe-history": "study_cafe.read",
  "question-board-admin": "question_board.read",
  "inquiry-board-admin": "inquiries.read",
  "curriculum-admin": "curriculum.read",
  "final-scope-admin": "curriculum.read",
  "criminal-law-ox-admin": "criminal_ox.read",
  "interview-prep-admin": "interview.read",
  "data-analytics": "analytics.read",
  notices: "notices.read",
  "online-managed-admin": "penalties.read",
  "teacher-accounts": "accounts.write",
  managers: "managers.read",
  students: "students.read",
  "student-photos": "students.read",
  "student-exam-numbers": "exam_numbers.read",
  "student-push": "notices.write",
  "device-history": "students.read",
  "student-preview": "students.read",
  "track-options": "students.read",
  duplicates: "outing.audit",
  trash: "outing.delete",
};

function hasTeacherPermission(permission) {
  if (APP_MODE !== "teacher") return true;
  if (!permission) return true;
  const permissions = Array.isArray(teacherAuth.user?.permissions) ? teacherAuth.user.permissions : [];
  return permissions.includes("*") || permissions.includes(permission);
}

function isTeacherAdmin() {
  return APP_MODE === "teacher" && teacherAuth.user?.role === "admin";
}

function formatTopPercentLabel(value) {
  const percent = Number(value);
  if (!Number.isFinite(percent)) return "-";
  if (percent <= 1) return "상위 1% 이내";
  return `상위 ${Math.max(1, Math.ceil(percent))}%`;
}

function canUseRoute(route) {
  if (route === 'student-photos') return isTeacherAdmin();
  return hasTeacherPermission(routePermissions[route]);
}

function firstAllowedTeacherRoute() {
  return ["home", "outing", "weekly-exams", "weekly-absences", "grades", "fitness", "penalties", "seats", "attendance", "study-cafe-admin", "study-cafe-history", "question-board-admin", "inquiry-board-admin", "curriculum-admin", "final-scope-admin", "criminal-law-ox-admin", "data-analytics", "notices", "teacher-accounts", "managers", "students", "student-exam-numbers", "student-push", "device-history", "student-preview", "track-options", "track-subjects", "duplicates", "trash"].find(canUseRoute) || "home";
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  renderAppIfReady();
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  notify("홈화면에 추가되었습니다.");
  renderAppIfReady();
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error) => console.error(error));
  });
}

function normalizeCoastGuardTrack(track) {
  const value = String(track || "").trim();
  if (/^\?+$/.test(value)) return "전체";
  const compactValue = value.replace(/\s+/g, "");
  const aliasKey = value.replace(/[\s()（）\-_·]+/g, "");
  const aliases = {
    "??": "전체",
    전체: "전체",
    공채: "경찰직 - 공채(순경)",
    공개채용: "경찰직 - 공채(순경)",
    해경학과: "경찰직 - 해경학과 항해(경장)",
    학과특채항해: "경찰직 - 해경학과 항해(경장)",
    학과특채기관: "경찰직 - 해경학과 기관(경장)",
    함정요원: "경찰직 - 함정요원 항해(경장)",
    함정요원순경항해: "경찰직 - 함정요원 항해(순경)",
    함정요원항해순경: "경찰직 - 함정요원 항해(순경)",
    함정항해순경: "경찰직 - 함정요원 항해(순경)",
    함정요원순경기관: "경찰직 - 함정요원 기관(순경)",
    함정요원기관순경: "경찰직 - 함정요원 기관(순경)",
    함정기관순경: "경찰직 - 함정요원 기관(순경)",
    함정요원경장항해: "경찰직 - 함정요원 항해(경장)",
    함정요원항해경장: "경찰직 - 함정요원 항해(경장)",
    함정항해경장: "경찰직 - 함정요원 항해(경장)",
    함정요원경장기관: "경찰직 - 함정요원 기관(경장)",
    함정요원기관경장: "경찰직 - 함정요원 기관(경장)",
    함정기관경장: "경찰직 - 함정요원 기관(경장)",
    구조: "경찰직 - 구조(순경)",
    구급: "경찰직 - 구급(순경)",
    선박교통관제: "일반직 - 선박교통관제(VTS)",
    선박관제: "일반직 - 선박교통관제(VTS)",
    일반직VTS: "일반직 - 선박교통관제(VTS)",
    VTS: "경찰직 - 해상교통관제(VTS)(순경)",
    해상교통관제: "경찰직 - 해상교통관제(VTS)(순경)",
    간부후보기관: "경찰직 - 경위 공채(해양-기관)",
    간부후보항해: "경찰직 - 경위 공채(해양-항해)",
    "간부해양-기관": "경찰직 - 경위 공채(해양-기관)",
    "간부해양-항해": "경찰직 - 경위 공채(해양-항해)",
    간부해양기관: "경찰직 - 경위 공채(해양-기관)",
    간부해양항해: "경찰직 - 경위 공채(해양-항해)",
    "경위 공채(해양)-기관": "경찰직 - 경위 공채(해양-기관)",
    "경위 공채(해양)-항해": "경찰직 - 경위 공채(해양-항해)",
    경위공채해양기관: "경찰직 - 경위 공채(해양-기관)",
    경위공채해양항해: "경찰직 - 경위 공채(해양-항해)",
    경찰직경위공채해양기관: "경찰직 - 경위 공채(해양-기관)",
    경찰직경위공채해양항해: "경찰직 - 경위 공채(해양-항해)",
    기타: "기타",
  };
  return aliases[value] || aliases[compactValue] || aliases[aliasKey] || value;
}

function expandTrackOptionAlias(option) {
  const value = String(option || "").trim();
  const compactValue = value.replace(/\s+/g, "");
  if (value === "간부해양" || compactValue === "간부해양") {
    return ["경찰직 - 경위 공채(해양-기관)", "경찰직 - 경위 공채(해양-항해)"];
  }
  return [option];
}

const WEEKLY_POLICE_VTS_TRACK = "경찰직 - 해상교통관제(VTS)(순경)";
const WEEKLY_GENERAL_VTS_TRACK = "일반직 - 선박교통관제(VTS)";
const GRADE_RANKING_COMBINED_TRACK_GROUPS = [
  ["경찰직 - 함정요원 항해(순경)", WEEKLY_POLICE_VTS_TRACK],
];

function getGradeRankingTrackKey(track) {
  const normalizedTrack = normalizeCoastGuardTrack(track);
  const combinedGroup = GRADE_RANKING_COMBINED_TRACK_GROUPS.find((tracks) => tracks.includes(normalizedTrack));
  return combinedGroup ? combinedGroup.join("||") : normalizedTrack;
}

function isSameGradeRankingGroup(leftTrack, rightTrack) {
  return getGradeRankingTrackKey(leftTrack) === getGradeRankingTrackKey(rightTrack);
}

const WEEKLY_QUESTION_FIXED_TRACKS = [
  "경찰직 - 공채(순경)",
  "경찰직 - 함정요원 항해(순경)",
  "경찰직 - 함정요원 기관(순경)",
  WEEKLY_POLICE_VTS_TRACK,
  "경찰직 - 경위 공채(해양-기관)",
  "경찰직 - 경위 공채(해양-항해)",
  "경찰직 - 특공 전술(순경)",
  "해수산고 특채 항해",
  "해수산고 특채 기관",
];
const WEEKLY_QUESTION_OPTIONAL_TRACK_GROUPS = [
  { key: "vts", label: "일반직 VTS", keywords: ["VTS"], tracks: [WEEKLY_GENERAL_VTS_TRACK] },
  { key: "academy", label: "학과특채", keywords: ["해경학과"], tracks: ["경찰직 - 해경학과 항해(경장)", "경찰직 - 해경학과 기관(경장)"] },
  { key: "pollution", label: "해양오염방제", keywords: ["해양오염방제"], tracks: ["일반직 - 해양오염방제 항해", "일반직 - 해양오염방제 기관"] },
];
const WEEKLY_QUESTION_TRACK_SCOPED_SUBJECTS = ["해사법규"];
const WEEKLY_EXAM_ROUND_ANSWER_FILE_LIMIT = 2;
const WEEKLY_EXAM_ANSWER_FILE_MAX_BYTES = 10 * 1024 * 1024;
const WEEKLY_SUBJECT_OPTIONS = ["해사법규", "해양경찰학개론", "형사법", "형사법(공판)", "해사영어", "항해학", "기관학"];
const WEEKLY_SUBJECT_DEFAULT_SPECS = {};
const WEEKLY_RETIRED_SUBJECTS = ["해상교통관리"];
const WEEKLY_TRACK_EXCLUDED_SUBJECTS = {
  "경찰직 - 해상교통관제(VTS)(순경)": ["해상교통관리"],
  "일반직 - 선박교통관제(VTS)": ["해상교통관리"],
};
const WEEKLY_NO_WRITTEN_EXAM_TRACKS = [
  "경찰직 - 함정요원 항해(경장)",
  "경찰직 - 함정요원 기관(경장)",
];
const WEEKLY_VTS_TRACKS = Object.keys(WEEKLY_TRACK_EXCLUDED_SUBJECTS);
const WEEKLY_DEFAULT_TRACK_SUBJECTS = {
  "수사특채": ["해양경찰학개론", "형사법", "형사법(공판)"],
  "경찰직 - 공채(순경)": ["해사법규", "해양경찰학개론", "형사법"],
  "경찰직 - 해경학과 항해(경장)": ["해사법규", "해양경찰학개론", "형사법", "해사영어", "항해학"],
  "경찰직 - 해경학과 기관(경장)": ["해사법규", "해양경찰학개론", "형사법", "해사영어", "기관학"],
  "경찰직 - 함정요원 항해(순경)": ["해사법규", "해양경찰학개론", "해사영어", "항해학"],
  "경찰직 - 함정요원 기관(순경)": ["해사법규", "해양경찰학개론", "해사영어", "기관학"],
  "경찰직 - 함정요원 항해(경장)": [],
  "경찰직 - 함정요원 기관(경장)": [],
  "경찰직 - 해상교통관제(VTS)(순경)": ["해사법규", "해양경찰학개론", "항해학"],
  "일반직 - 선박교통관제(VTS)": ["해사법규", "해사영어", "항해학"],
  "경찰직 - 경위 공채(해양-기관)": ["해사법규", "해양경찰학개론", "형사법", "형사법(공판)", "기관학"],
  "경찰직 - 경위 공채(해양-항해)": ["해사법규", "해양경찰학개론", "형사법", "형사법(공판)", "항해학"],
};
const WEEKLY_REQUIRED_TRACK_SUBJECTS = {
  "경찰직 - 경위 공채(해양-기관)": ["해사법규"],
  "경찰직 - 경위 공채(해양-항해)": ["해사법규"],
};

function getWeeklySubjectOrder(subject) {
  const index = WEEKLY_SUBJECT_OPTIONS.indexOf(String(subject || "").trim());
  return index >= 0 ? index : WEEKLY_SUBJECT_OPTIONS.length;
}

function getWeeklySubjectDefaultSpec(subject) {
  const spec = WEEKLY_SUBJECT_DEFAULT_SPECS[String(subject || "").trim()] || {};
  return {
    questionCount: Number(spec.questionCount) || 20,
    totalScore: Number(spec.totalScore) || 100,
  };
}

function compareWeeklySubjects(a, b) {
  const subjectCompare = getWeeklySubjectOrder(a) - getWeeklySubjectOrder(b);
  return subjectCompare || String(a || "").localeCompare(String(b || ""), "ko-KR");
}

function isWeeklySubjectExcludedForTrack(subject, track) {
  const normalizedTrack = normalizeCoastGuardTrack(track);
  const normalizedSubject = String(subject || "").trim();
  if (WEEKLY_NO_WRITTEN_EXAM_TRACKS.includes(normalizedTrack)) return true;
  if (WEEKLY_RETIRED_SUBJECTS.includes(normalizedSubject)) return true;
  const excludedSubjects = WEEKLY_TRACK_EXCLUDED_SUBJECTS[normalizedTrack] || [];
  return excludedSubjects.includes(normalizedSubject);
}

function isWeeklySubjectRequiredForTrack(subject, track) {
  const normalizedTrack = normalizeCoastGuardTrack(track);
  const normalizedSubject = String(subject || "").trim();
  return (WEEKLY_REQUIRED_TRACK_SUBJECTS[normalizedTrack] || []).includes(normalizedSubject);
}

function isWeeklyVtsTrack(track) {
  const normalizedTrack = normalizeCoastGuardTrack(track);
  return WEEKLY_VTS_TRACKS.includes(normalizedTrack);
}

function getDefaultWeeklyQuestionTargetTracks() {
  return [...WEEKLY_QUESTION_FIXED_TRACKS];
}

function normalizeWeeklyQuestionTargetTracks(tracks) {
  const normalized = normalizeTrackOptionList(Array.isArray(tracks) ? tracks : []);
  const source = normalized.length ? normalized : getDefaultWeeklyQuestionTargetTracks();
  return normalizeTrackOptionList([...WEEKLY_QUESTION_FIXED_TRACKS, ...source]);
}

function isWeeklyQuestionForTrack(answer, track) {
  const targetTracks = normalizeWeeklyQuestionTargetTracks(answer?.targetTracks);
  const normalizedTrack = normalizeCoastGuardTrack(track);
  return targetTracks.includes(normalizedTrack);
}

function isWeeklyQuestionTrackScopedSubject(subject) {
  return WEEKLY_QUESTION_TRACK_SCOPED_SUBJECTS.includes(String(subject || "").trim());
}

function getDefaultWeeklySubjectsForTrack(track) {
  const normalized = normalizeCoastGuardTrack(track);
  return (WEEKLY_DEFAULT_TRACK_SUBJECTS[normalized] || ["해양경찰학개론", "해사법규", "형사법"])
    .filter((subject) => !isWeeklySubjectExcludedForTrack(subject, normalized));
}

function getConfiguredWeeklySubjectsForTrack(track) {
  const normalized = normalizeCoastGuardTrack(track);
  if (!normalized) return [];
  const saved = (state.examSubjectSettings || [])
    .filter((setting) => normalizeCoastGuardTrack(setting.track) === normalized)
    .sort((a, b) => compareWeeklySubjects(a.subject, b.subject) || Number(a.sortOrder) - Number(b.sortOrder));
  if (saved.length) {
    const savedSubjects = saved
      .filter((setting) => setting.isActive !== false)
      .map((setting) => String(setting.subject || "").trim())
      .filter((subject) => subject && !isWeeklySubjectExcludedForTrack(subject, normalized));
    const requiredSubjects = (WEEKLY_REQUIRED_TRACK_SUBJECTS[normalized] || [])
      .filter((subject) => !isWeeklySubjectExcludedForTrack(subject, normalized));
    return [...requiredSubjects, ...savedSubjects]
      .filter((subject, index, subjects) => subjects.indexOf(subject) === index)
      .sort(compareWeeklySubjects);
  }
  return getDefaultWeeklySubjectsForTrack(normalized);
}

function preferTrackSpecificWeeklySections(sections, track) {
  const normalizedTrack = normalizeCoastGuardTrack(track);
  const specificSubjects = new Set(
    (sections || [])
      .filter((section) => normalizeCoastGuardTrack(section.track) === normalizedTrack)
      .map((section) => String(section.subject || "").trim())
      .filter(Boolean)
  );
  return (sections || []).filter((section) => {
    const sectionTrack = normalizeCoastGuardTrack(section.track);
    const subject = String(section.subject || "").trim();
    return sectionTrack === normalizedTrack || !specificSubjects.has(subject);
  });
}

function mapWeeklySubjectToFinalGradeSubject(subject) {
  const subjectMap = {
    해양경찰학개론: "개론",
    해사법규: "법규",
    형사법: "형사",
    해사영어: "영어",
    항해학: "항해",
    기관학: "기관",
    "형사법(공판)": "형소법(공판)",
  };
  return subjectMap[String(subject || "").trim()] || "";
}

function getFinalGradeSubjectsForTrack(track, finalSubjects) {
  const subjects = Array.isArray(finalSubjects) ? finalSubjects : [];
  const mapped = getConfiguredWeeklySubjectsForTrack(track)
    .map(mapWeeklySubjectToFinalGradeSubject)
    .filter((subject) => subject && subjects.includes(subject));
  return mapped.length ? mapped : subjects;
}

function formatFinalGradeSubjectDisplayName(subject, track = "") {
  if (subject === "법규" && isWeeklyVtsTrack(track)) {
    return "해사법규(해상교통관리)";
  }
  const names = {
    법규: "해사법규",
    개론: "해양경찰학개론",
    형사: "형사법",
    영어: "해사영어",
    항해: "항해학",
    기관: "기관학",
    "형소법(공판)": "형사법(공판)",
  };
  return names[subject] || subject;
}

function hasSavedWeeklySubjectSettingsForTrack(track) {
  const normalized = normalizeCoastGuardTrack(track);
  return (state.examSubjectSettings || []).some((setting) => normalizeCoastGuardTrack(setting.track) === normalized);
}

function isWeeklySubjectAllowedForTrack(subject, track) {
  const normalizedTrack = normalizeCoastGuardTrack(track);
  const normalizedSubject = String(subject || "").trim();
  if (!normalizedSubject || !normalizedTrack) return true;
  if (isWeeklySubjectExcludedForTrack(normalizedSubject, normalizedTrack)) return false;
  if (isWeeklySubjectRequiredForTrack(normalizedSubject, normalizedTrack)) return true;
  if (hasSavedWeeklySubjectSettingsForTrack(normalizedTrack)) {
    return (state.examSubjectSettings || []).some((setting) =>
      normalizeCoastGuardTrack(setting.track) === normalizedTrack &&
      String(setting.subject || "").trim() === normalizedSubject &&
      setting.isActive !== false
    );
  }
  return getDefaultWeeklySubjectsForTrack(normalizedTrack).includes(normalizedSubject);
}

function normalizeTrackOptionList(options) {
  const seen = new Set();
  return (Array.isArray(options) ? options : [])
    .flatMap((option) => expandTrackOptionAlias(option))
    .map((option) => normalizeCoastGuardTrack(option))
    .filter((option) => option && option !== "기타")
    .filter((option) => {
      if (seen.has(option)) return false;
      seen.add(option);
      return true;
    });
}

function getBaseTrackOptions() {
  const options = typeof COAST_GUARD_TRACK_OPTIONS === "undefined" ? [] : COAST_GUARD_TRACK_OPTIONS;
  return normalizeTrackOptionList(options);
}

function getCustomTrackOptions() {
  const base = new Set(getBaseTrackOptions());
  return normalizeTrackOptionList(state.settings.trackOptions).filter((option) => !base.has(option));
}

function getCoastGuardTrackOptions() {
  const savedOptions = normalizeTrackOptionList(state.settings.trackOptions);
  const baseOptions = getBaseTrackOptions();
  const requiredOptions = baseOptions.filter((option) =>
    option === "경찰직 - 함정요원 항해(순경)" ||
    option === "경찰직 - 함정요원 기관(순경)"
  );
  const orderedOptions = savedOptions.length
    ? [...savedOptions, ...requiredOptions.filter((option) => !savedOptions.includes(option))]
    : baseOptions;
  return [...orderedOptions, "기타"];
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return mergeDefaultState(saved);
  } catch {
    return defaultState();
  }
}

function defaultState() {
  return {
    settings: {
      appName: "론박스터디 외출 인증",
      className: "오프라인반",
      lastStudentId: "",
      studentAuthId: "",
      studentProfiles: {},
      trackOptions: [],
      studentStep: "request",
      earlyLeaveMode: false,
      completionType: "",
      attendanceDeadline: DEFAULT_ATTENDANCE_DEADLINE,
      attendanceDeadlineEnabled: false,
      attendanceDateDeadlines: {},
      onlineManagedStudyCafeEnabled: false,
      studyRoomListEnabled: false,
      studyCafeRoomTabsEnabled: false,
      curriculumQuestEnabled: false,
      phoneVerificationEnabled: false,
      studentDday: null,
      studentDdayVisible: false,
      finalScopePlan: null,
      attendanceHolidayOverrides: [],
      attendanceHolidaySavedAt: "",
    },
    students: [],
    managers: [],
    outings: [],
    deletedOutings: [],
    attendanceChecks: [],
    attendanceHolidays: [],
    penalties: [],
    exams: [],
    examSections: [],
    examAnswers: [],
    examSubmissions: [],
    submissionAnswers: [],
    examFiles: [],
    examSubjectSettings: [],
    finalExamScores: [],
    fitnessScores: [],
    seatAssignments: {},
    studentRegistrationEvents: [],
    notices: DEFAULT_IMPORTANT_NOTICES.map((notice) => ({ ...notice })),
  };
}

function mergeDefaultState(nextState) {
  const defaults = defaultState();
  const settings = {
    ...defaults.settings,
    ...(nextState?.settings || {}),
  };
  settings.trackOptions = normalizeTrackOptionList(settings.trackOptions);
  settings.attendanceHolidayOverrides = normalizeDateKeyList(settings.attendanceHolidayOverrides);
  settings.attendanceDateDeadlines = normalizeAttendanceDateDeadlines(settings.attendanceDateDeadlines);
  return {
    ...defaults,
    ...nextState,
    settings,
    students: Array.isArray(nextState?.students) ? nextState.students : defaults.students,
    managers: Array.isArray(nextState?.managers) ? nextState.managers : defaults.managers,
    outings: Array.isArray(nextState?.outings) ? nextState.outings : defaults.outings,
    deletedOutings: Array.isArray(nextState?.deletedOutings) ? nextState.deletedOutings : defaults.deletedOutings,
    attendanceChecks: Array.isArray(nextState?.attendanceChecks) ? nextState.attendanceChecks : defaults.attendanceChecks,
    attendanceHolidays: normalizeAttendanceHolidays(nextState?.attendanceHolidays || defaults.attendanceHolidays),
    penalties: Array.isArray(nextState?.penalties) ? nextState.penalties : defaults.penalties,
    exams: Array.isArray(nextState?.exams) ? nextState.exams : defaults.exams,
    examSections: Array.isArray(nextState?.examSections) ? nextState.examSections : defaults.examSections,
    examAnswers: Array.isArray(nextState?.examAnswers) ? nextState.examAnswers : defaults.examAnswers,
    examSubmissions: Array.isArray(nextState?.examSubmissions) ? nextState.examSubmissions : defaults.examSubmissions,
    submissionAnswers: Array.isArray(nextState?.submissionAnswers) ? nextState.submissionAnswers : defaults.submissionAnswers,
    examFiles: Array.isArray(nextState?.examFiles) ? nextState.examFiles : defaults.examFiles,
    examSubjectSettings: Array.isArray(nextState?.examSubjectSettings) ? nextState.examSubjectSettings : defaults.examSubjectSettings,
    finalExamScores: Array.isArray(nextState?.finalExamScores) ? nextState.finalExamScores : defaults.finalExamScores,
    fitnessScores: Array.isArray(nextState?.fitnessScores) ? nextState.fitnessScores : defaults.fitnessScores,
    seatAssignments: nextState?.seatAssignments && typeof nextState.seatAssignments === "object" ? nextState.seatAssignments : defaults.seatAssignments,
    studentRegistrationEvents: Array.isArray(nextState?.studentRegistrationEvents) ? nextState.studentRegistrationEvents : defaults.studentRegistrationEvents,
    notices: Array.isArray(nextState?.notices) ? removeLegacySampleNotices(nextState.notices) : defaults.notices,
  };
}

function getLocalStudentAuthSettings() {
  if (APP_MODE !== "student") return null;
  const studentAuthId = String(state.settings?.studentAuthId || "").trim();
  const studentProfiles = state.settings?.studentProfiles || {};
  if (!studentAuthId && !Object.keys(studentProfiles).length) return null;
  return {
    studentAuthId,
    lastStudentId: state.settings?.lastStudentId || "",
    studentProfiles: JSON.parse(JSON.stringify(studentProfiles)),
  };
}

function restoreLocalStudentAuthSettings(authSettings) {
  if (APP_MODE !== "student" || !authSettings) return;
  const profiles = {
    ...(state.settings.studentProfiles || {}),
    ...(authSettings.studentProfiles || {}),
  };
  state.settings.studentProfiles = profiles;
  if (authSettings.studentAuthId && profiles[authSettings.studentAuthId]) {
    state.settings.studentAuthId = authSettings.studentAuthId;
  }
  if (authSettings.lastStudentId) state.settings.lastStudentId = authSettings.lastStudentId;
}

function saveState(options = {}) {
  saveStateToLocalStorage();
  if (!options.skipRemote) scheduleRemoteSave();
  scheduleLocalDevSave();
  if (APP_MODE === "student" && isRemoteRefreshStarted) ensureStudentRealtimeSubscription();
}

function saveStateToLocalStorage() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    if (!isStorageQuotaError(error)) throw error;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(makeLocalStorageSafeState()));
    } catch (fallbackError) {
      if (!isStorageQuotaError(fallbackError)) throw fallbackError;
      console.warn("Local storage quota exceeded; storing minimal app state only.");
      try {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(makeMinimalLocalStorageState()));
      } catch (minimalError) {
        console.warn("Minimal local storage state could not be saved.", minimalError);
      }
    }
  }
}

function scheduleStudentLocalSnapshotSave() {
  if (APP_MODE !== "student" || isStudentLocalSnapshotSavePending) return;
  isStudentLocalSnapshotSavePending = true;
  const saveSnapshot = () => {
    isStudentLocalSnapshotSavePending = false;
    if (hasActiveStudentExamDraft() || isRemoteSaving || hasPendingRemoteSave) return;
    saveStateToLocalStorage();
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(saveSnapshot, { timeout: 5000 });
  } else {
    window.setTimeout(saveSnapshot, 1000);
  }
}

function isStorageQuotaError(error) {
  return (
    error?.name === "QuotaExceededError" ||
    error?.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    error?.code === 22 ||
    error?.code === 1014
  );
}

function makeLocalStorageSafeState() {
  const snapshot = JSON.parse(JSON.stringify(state));
  snapshot.outings = (snapshot.outings || []).slice(0, 30).map(stripPhotoDataForLocalStorage);
  snapshot.attendanceChecks = (snapshot.attendanceChecks || []).slice(0, 120).map(stripAttendancePhotoDataForLocalStorage);
  snapshot.deletedOutings = [];
  snapshot.examAnswers = [];
  snapshot.examSubmissions = [];
  snapshot.submissionAnswers = [];
  snapshot.finalExamScores = [];
  snapshot.fitnessScores = [];
  snapshot.seatAssignments = state.seatAssignments || {};
  snapshot.studentRegistrationEvents = (snapshot.studentRegistrationEvents || []).slice(0, 100);
  return snapshot;
}

function makeMinimalLocalStorageState() {
  const minimal = defaultState();
  minimal.settings = {
    ...minimal.settings,
    ...(state.settings || {}),
  };
  return minimal;
}

function stripPhotoDataForLocalStorage(outing) {
  return {
    ...outing,
    photos: (outing.photos || []).map((photo) => ({
      ...photo,
      dataUrl: "",
    })),
  };
}

function stripAttendancePhotoDataForLocalStorage(check) {
  return {
    ...check,
    photoDataUrl: "",
  };
}

function createRemoteStore() {
  const config = window.OUTING_APP_CONFIG || {};
  const hasConfig = Boolean(config.supabaseUrl && config.supabaseAnonKey);
  const hasSdk = Boolean(window.supabase && window.supabase.createClient);
  if (!hasConfig || !hasSdk) return null;
  return window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: "outing-app-disabled-auth-session",
    },
    global: {
      headers: {
        Authorization: `Bearer ${config.supabaseAnonKey}`,
      },
    },
  });
}

function renderAppIfReady() {
  if (typeof render === "function") render();
}

function setButtonLoading(buttonNode, text) {
  if (!buttonNode) return;
  buttonNode.innerHTML = "";
  buttonNode.appendChild(el("span", { className: "loading-spinner", ariaHidden: "true" }));
  buttonNode.appendChild(document.createTextNode(text));
}

function renderDataLoadingState(message = "데이터를 불러오는 중입니다.") {
  return el("div", { className: "data-loading-state", role: "status", ariaLive: "polite" }, [
    el("span", { className: "loading-spinner", ariaHidden: "true" }),
    el("span", {}, message),
  ]);
}

function loadSupabaseSdk() {
  if (window.supabase && window.supabase.createClient) return Promise.resolve(true);
  if (window.__outingSupabaseSdkPromise) return window.__outingSupabaseSdkPromise;
  window.__outingSupabaseSdkPromise = new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(false), 5000);
    const script = document.createElement("script");
    script.src = "./supabase.js?v=20260508-compact-dday";
    script.async = true;
    script.onload = () => {
      window.clearTimeout(timer);
      resolve(Boolean(window.supabase && window.supabase.createClient));
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    document.head.appendChild(script);
  });
  return window.__outingSupabaseSdkPromise;
}

function createLocalDevStoreUrl() {
  const isLocalHost = ["localhost", "127.0.0.1", "::1"].includes(location.hostname);
  return isLocalHost ? "/api/local-state" : "";
}

async function initRemoteStore() {
  if (!remoteStore) {
    await loadSupabaseSdk();
    remoteStore = createRemoteStore();
  }
  if (!remoteStore) {
    await initLocalDevStore();
    return;
  }
  isRemoteLoading = true;
  try {
    if (APP_MODE === "teacher") {
      teacherBaseDataLoaded = false;
      resetTeacherMenuDataLoads();
      teacherWeeklyGradeLoadedExamIds.clear();
      teacherWeeklyGradeSummaryLoadedExamIds.clear();
      teacherWeeklyGradeSummaryLoadPromises.clear();
      teacherFitnessLoadedScopeKeys.clear();
      await refreshTeacherOutingsFromRemote({ allowWhileLoading: true, renderImmediately: true });
      // Keep the lightweight outing refresh alive even if an unrelated admin dataset fails below.
      startRemoteRefresh();
    }
    await loadStateFromRemote({ forceExamData: true, deferTeacherMenuData: APP_MODE === "teacher" });
    if (APP_MODE === "teacher") teacherBaseDataLoaded = true;
    const registrationChanged = reconcileStudentRegistrationFromRemote();
    const deviceValidationChanged = registrationChanged
      ? false
      : await reconcileCurrentStudentDeviceWithServer({ force: true });
    saveStateToLocalStorage();
    if (registrationChanged || deviceValidationChanged || !shouldPreserveStudentAuthForm()) render();
    if (deviceValidationChanged) notify(studentDeviceLogoutMessage);
    startRemoteRefresh();
  } catch (error) {
    console.error(error);
    if (APP_MODE === "teacher") notify("Supabase 불러오기 중 오류가 발생했습니다.");
  } finally {
    isRemoteLoading = false;
    if (APP_MODE === "teacher" && teacherAuth.authenticated) renderAppIfReady();
  }
}

async function initLocalDevStore() {
  if (!localDevStoreUrl) return;
  isLocalDevLoading = true;
  try {
    const response = await fetch(localDevStoreUrl, { credentials: "same-origin" });
    const data = response.ok ? await response.json() : { ok: false };
    if (data.ok && data.exists && data.state) {
      const localStudentAuth = getLocalStudentAuthSettings();
      Object.assign(state, mergeDefaultState(data.state));
      if (!state.settings?.forceLocalStudentAuth) restoreLocalStudentAuthSettings(localStudentAuth);
      await loadAppSettingsFromApi();
      saveStateToLocalStorage();
      render();
      return;
    }
    await loadAppSettingsFromApi();
    if (hasLocalDevStateData(state)) scheduleLocalDevSave();
  } catch (error) {
    console.error(error);
  } finally {
    isLocalDevLoading = false;
  }
}

function startRemoteRefresh() {
  if (!remoteStore || isRemoteRefreshStarted) return;
  isRemoteRefreshStarted = true;
  if (APP_MODE === "teacher") {
    window.addEventListener("focus", scheduleTeacherOutingResumeRefresh);
    document.addEventListener("visibilitychange", handleTeacherVisibilityChange);
    ensureTeacherOutingRealtimeSubscription();
    scheduleTeacherOutingRefresh();
    return;
  }
  startStudentInteractionTracking();
  startStudentPullRefresh();
  window.addEventListener("focus", scheduleResumeRemoteRefresh);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) scheduleResumeRemoteRefresh();
  });
  ensureStudentRealtimeSubscription();
  if (typeof ensureStudyCafeRealtimeSubscription === "function") {
    ensureStudyCafeRealtimeSubscription();
  }
  scheduleStudentAutoRefresh();
}

function canRenderStudentRealtimeRefresh() {
  return !shouldPauseStudentRemoteRefresh() && !document.querySelector('[role="dialog"], .loading-modal');
}

function ensureStudentRealtimeSubscription() {
  if (APP_MODE !== "student" || !remoteStore?.channel) return;
  const studentId = String(state.settings.studentAuthId || "").trim();
  if (studentRealtimeChannel && studentRealtimeStudentId === studentId) return;

  if (studentRealtimeChannel) {
    remoteStore.removeChannel(studentRealtimeChannel).catch((error) => console.warn("Student realtime channel cleanup failed.", error));
    studentRealtimeChannel = null;
  }
  studentRealtimeStudentId = studentId;
  if (!studentId) return;

  studentRealtimeChannel = remoteStore
    .channel(`student-critical-${studentId}`)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "outings",
      filter: `student_id=eq.${studentId}`,
    }, applyStudentOutingRealtimeChange)
    .on("postgres_changes", {
      event: "UPDATE",
      schema: "public",
      table: "students",
      filter: `id=eq.${studentId}`,
    }, scheduleStudentDeviceRealtimeValidation)
    .subscribe((status) => {
      if (["CHANNEL_ERROR", "TIMED_OUT"].includes(status)) console.warn("Student realtime channel is unavailable; fallback refresh remains active.");
    });
}

function applyStudentOutingRealtimeChange(payload) {
  const studentId = String(state.settings.studentAuthId || "").trim();
  const row = payload?.new && Object.keys(payload.new).length ? payload.new : payload?.old;
  if (!studentId || !row?.id) return;
  if (row.student_id && String(row.student_id) !== studentId) return;

  const existing = [...(state.outings || []), ...(state.deletedOutings || [])].find((outing) => outing.id === row.id);
  const previousActiveOutingId = getActiveOuting(studentId)?.id || "";
  state.outings = (state.outings || []).filter((outing) => outing.id !== row.id);
  state.deletedOutings = (state.deletedOutings || []).filter((outing) => outing.id !== row.id);

  if (payload.eventType !== "DELETE") {
    const mapped = mapRemoteOutings([row], [])[0];
    if (!mapped) return;
    const photos = existing?.photos || [];
    const nextOuting = existing || mapped;
    Object.assign(nextOuting, mapped, {
      photos,
      returnedAt: mapped.returnedAt || (mapped.status === "returned" ? getReturnPhotoUploadedAt({ photos }) : ""),
    });
    if (nextOuting.deletedAt) state.deletedOutings.unshift(nextOuting);
    else state.outings.push(nextOuting);
  }

  state.outings.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  state.deletedOutings.sort((a, b) => new Date(b.deletedAt || b.createdAt) - new Date(a.deletedAt || a.createdAt));
  const activeOutingDeleted = Boolean(previousActiveOutingId && previousActiveOutingId === row.id && !state.outings.some((outing) => outing.id === row.id));
  studentOutingRenderPending = true;
  saveStateToLocalStorage();

  if (activeOutingDeleted || canRenderStudentRealtimeRefresh()) {
    render();
    studentOutingRenderPending = false;
  } else {
    scheduleStudentRealtimePendingRender();
  }
  if (activeOutingDeleted) notify("관리자가 현재 외출 신청을 삭제했습니다.");
}

function scheduleStudentRealtimePendingRender() {
  window.clearTimeout(studentRealtimeRenderTimer);
  studentRealtimeRenderTimer = window.setTimeout(() => {
    studentRealtimeRenderTimer = null;
    if (!studentOutingRenderPending) return;
    if (!canRenderStudentRealtimeRefresh()) {
      scheduleStudentRealtimePendingRender();
      return;
    }
    render();
    studentOutingRenderPending = false;
  }, 1000);
}

function scheduleStudentDeviceRealtimeValidation() {
  window.clearTimeout(studentRealtimeDeviceTimer);
  studentRealtimeDeviceTimer = window.setTimeout(async () => {
    studentRealtimeDeviceTimer = null;
    const changed = await reconcileCurrentStudentDeviceWithServer({ force: true });
    if (!changed) return;
    saveStateToLocalStorage();
    ensureStudentRealtimeSubscription();
    render();
    notify(studentDeviceLogoutMessage);
  }, 180);
}

function getTeacherOutingRefreshInterval() {
  return teacherOutingRealtimeConnected
    ? TEACHER_OUTING_REALTIME_REFRESH_INTERVAL_MS
    : TEACHER_OUTING_REFRESH_INTERVAL_MS;
}

function scheduleTeacherOutingRefresh(delay = getTeacherOutingRefreshInterval()) {
  window.clearTimeout(teacherOutingRefreshTimer);
  if (!teacherAuth.authenticated) {
    teacherOutingRefreshTimer = null;
    return;
  }
  teacherOutingRefreshTimer = window.setTimeout(async () => {
    teacherOutingRefreshTimer = null;
    try {
      if (!document.hidden) await refreshTeacherOutingsFromRemote();
    } finally {
      if (teacherAuth.authenticated) scheduleTeacherOutingRefresh();
    }
  }, delay);
}

function ensureTeacherOutingRealtimeSubscription() {
  if (APP_MODE !== "teacher" || !teacherAuth.authenticated || !remoteStore?.channel || teacherOutingRealtimeChannel) return;
  teacherOutingRealtimeChannel = remoteStore
    .channel("teacher-critical-outings")
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "outings",
    }, applyTeacherOutingRealtimeChange)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "outing_photos",
    }, applyTeacherOutingPhotoRealtimeChange)
    .subscribe((status) => {
      if (!teacherAuth.authenticated) return;
      if (status === "SUBSCRIBED") {
        teacherOutingRealtimeConnected = true;
        scheduleTeacherOutingRefresh();
        return;
      }
      if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
        teacherOutingRealtimeConnected = false;
        scheduleTeacherOutingRefresh(1000);
        console.warn("Teacher outing realtime is unavailable; fallback refresh remains active.");
      }
    });
}

function handleTeacherVisibilityChange() {
  if (!document.hidden) scheduleTeacherOutingResumeRefresh();
}

async function stopTeacherOutingRealtimeSync() {
  if (APP_MODE !== "teacher") return;
  window.clearTimeout(teacherOutingRefreshTimer);
  window.clearTimeout(teacherOutingResumeTimer);
  window.clearTimeout(teacherOutingRenderTimer);
  teacherOutingRefreshTimer = null;
  teacherOutingResumeTimer = null;
  teacherOutingRenderTimer = null;
  teacherOutingRenderPending = false;
  teacherOutingRealtimeConnected = false;
  lastTeacherOutingSignature = "";
  teacherOutingReadRevisions = null;
  window.removeEventListener("focus", scheduleTeacherOutingResumeRefresh);
  document.removeEventListener("visibilitychange", handleTeacherVisibilityChange);

  const channel = teacherOutingRealtimeChannel;
  teacherOutingRealtimeChannel = null;
  isRemoteRefreshStarted = false;
  if (!channel || !remoteStore?.removeChannel) return;
  try {
    await remoteStore.removeChannel(channel);
  } catch (error) {
    console.warn("Teacher realtime channel cleanup failed.", error);
  }
}

function scheduleTeacherOutingRealtimeRender() {
  teacherOutingRenderPending = true;
  window.clearTimeout(teacherOutingRenderTimer);
  teacherOutingRenderTimer = window.setTimeout(() => {
    teacherOutingRenderTimer = null;
    saveStateToLocalStorage();
    flushTeacherOutingPendingRender();
  }, TEACHER_OUTING_RENDER_DEBOUNCE_MS);
}

function flushTeacherOutingPendingRender() {
  if (!teacherOutingRenderPending) return;
  if (!canRenderTeacherOutingRefresh()) {
    teacherOutingRenderTimer = window.setTimeout(() => {
      teacherOutingRenderTimer = null;
      flushTeacherOutingPendingRender();
    }, 750);
    return;
  }
  render();
  teacherOutingRenderPending = false;
}

function applyTeacherOutingRealtimeChange(payload) {
  if (!teacherAuth.authenticated) return;
  const row = payload?.new && Object.keys(payload.new).length ? payload.new : payload?.old;
  if (!row?.id) return;
  const existing = [...(state.outings || []), ...(state.deletedOutings || [])].find((outing) => outing.id === row.id);
  state.outings = (state.outings || []).filter((outing) => outing.id !== row.id);
  state.deletedOutings = (state.deletedOutings || []).filter((outing) => outing.id !== row.id);

  if (payload.eventType !== "DELETE") {
    const mapped = mapRemoteOutings([row], [])[0];
    if (!mapped) return;
    const nextOuting = existing || mapped;
    const photos = existing?.photos || [];
    Object.assign(nextOuting, mapped, {
      photos,
      returnedAt: mapped.returnedAt || (mapped.status === "returned" ? getReturnPhotoUploadedAt({ photos }) : ""),
    });
    if (nextOuting.deletedAt) state.deletedOutings.unshift(nextOuting);
    else state.outings.push(nextOuting);
  }

  state.outings.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  state.deletedOutings.sort((a, b) => new Date(b.deletedAt || b.createdAt) - new Date(a.deletedAt || a.createdAt));
  scheduleTeacherOutingRealtimeRender();
}

function applyTeacherOutingPhotoRealtimeChange(payload) {
  if (!teacherAuth.authenticated) return;
  const row = payload?.new && Object.keys(payload.new).length ? payload.new : payload?.old;
  if (!row?.id) return;

  const outingId = String(row.outing_id || "").trim();
  const outing = [...(state.outings || []), ...(state.deletedOutings || [])]
    .find((item) => String(item.id || "") === outingId);
  if (!outingId || !outing) {
    scheduleTeacherOutingRefresh(250);
    return;
  }

  const photos = (outing.photos || []).filter((photo) => photo.id !== row.id);
  if (payload.eventType !== "DELETE") photos.push(mapRemoteOutingPhoto(row));
  outing.photos = normalizeOutingPhotosByType(photos);
  scheduleTeacherOutingRealtimeRender();
}

function scheduleTeacherOutingResumeRefresh() {
  window.clearTimeout(teacherOutingResumeTimer);
  if (!teacherAuth.authenticated) {
    teacherOutingResumeTimer = null;
    return;
  }
  teacherOutingResumeTimer = window.setTimeout(async () => {
    teacherOutingResumeTimer = null;
    await refreshTeacherOutingsFromRemote();
    if (teacherAuth.authenticated) scheduleTeacherOutingRefresh();
  }, TEACHER_OUTING_RESUME_DELAY_MS);
}

function canRenderTeacherOutingRefresh() {
  if (!teacherAuth.authenticated) return false;
  if (!["home", "outing", "duplicates", "trash"].includes(currentRoute)) return false;
  if (document.querySelector('[role="dialog"], .loading-modal')) return false;
  const active = document.activeElement;
  return !active || !app?.contains(active) || !active.matches("input, select, textarea, [contenteditable='true']");
}

function teacherOutingRowsSignature(outings, photos) {
  return JSON.stringify([
    (outings || []).map((outing) => [
      outing.id, outing.student_id, outing.student_name, outing.class_name, outing.reason, outing.detail,
      outing.expected_return, outing.status, outing.decision, outing.approved_by, outing.approved_at,
      outing.approval_reason, outing.receipt_note, outing.early_leave_reason, outing.created_at,
      outing.verified_at, outing.returned_at, outing.deleted_at,
    ]),
    (photos || []).map((photo) => [
      photo.id, photo.outing_id, photo.photo_type, photo.photo_path, photo.photo_url,
      photo.thumbnail_path, photo.thumbnail_url, photo.original_name, photo.uploaded_at,
    ]),
  ]);
}

async function refreshTeacherOutingsFromRemote(options = {}) {
  if (
    APP_MODE !== "teacher" ||
    !teacherAuth.authenticated ||
    !remoteStore ||
    isTeacherOutingRefreshing ||
    (!options.allowWhileLoading && (isRemoteLoading || isRemoteSaving || hasPendingRemoteSave))
  ) return false;

  isTeacherOutingRefreshing = true;
  try {
    const revisions = await loadRemoteReadRevisions(["outings", "outing_photos"]);
    const outingChanged = !revisions || !teacherOutingReadRevisions || revisions.outings !== teacherOutingReadRevisions.outings;
    const photosVisible = ["home", "outing", "duplicates", "trash"].includes(currentRoute);
    const photoChanged = photosVisible && (!revisions || !teacherOutingReadRevisions || revisions.outing_photos !== teacherOutingReadRevisions.outing_photos);
    if (!outingChanged && !photoChanged) return false;
    const outingColumns = "id,student_id,student_name,class_name,reason,detail,expected_return,status,decision,approved_by,approved_at,approval_reason,receipt_note,early_leave_reason,created_at,verified_at,returned_at,deleted_at";
    const photoColumns = "id,outing_id,photo_type,photo_path,photo_url,thumbnail_path,thumbnail_url,original_name,uploaded_at";
    let [outingResult, photoResult] = await Promise.all([
      remoteStore.from("outings").select(outingColumns).order("created_at", { ascending: false }),
      photoChanged ? loadTeacherOutingPhotosFromRemote(photoColumns) : Promise.resolve({ data: [], error: null, skipped: true }),
    ]);

    if (
      isMissingColumnError(outingResult.error, "approved_by") ||
      isMissingColumnError(outingResult.error, "approved_at") ||
      isMissingColumnError(outingResult.error, "approval_reason")
    ) {
      const fallbackColumns = outingColumns.split(",").filter((column) => !["approved_by", "approved_at", "approval_reason"].includes(column)).join(",");
      outingResult = await remoteStore.from("outings").select(fallbackColumns).order("created_at", { ascending: false });
    }
    if (outingResult.error) throw outingResult.error;

    if (
      isMissingColumnError(photoResult.error, "photo_path") ||
      isMissingColumnError(photoResult.error, "photo_url") ||
      isMissingColumnError(photoResult.error, "thumbnail_path") ||
      isMissingColumnError(photoResult.error, "thumbnail_url")
    ) {
      photoResult = await loadTeacherOutingPhotosFromRemote("id,outing_id,photo_type,data_url,original_name,uploaded_at");
    }
    if (photoResult.error) throw photoResult.error;

    const outings = outingResult.data || [];
    const photos = photoResult.data || [];
    if (!teacherAuth.authenticated) return false;
    const signature = teacherOutingRowsSignature(outings, photos);
    const changed = signature !== lastTeacherOutingSignature;
    if (changed) {
      const existingPhotos = new Map([...(state.outings || []), ...(state.deletedOutings || [])].map(row => [row.id, row.photos || []]));
      const mappedOutings = mapRemoteOutings(outings, photos).map(row => {
        if (!photoResult.skipped) return row;
        const preservedPhotos = existingPhotos.get(row.id) || [];
        return { ...row, photos: preservedPhotos,
          returnedAt: row.returnedAt || (row.status === "returned" ? getReturnPhotoUploadedAt({ photos: preservedPhotos }) : ""),
        };
      });
      state.outings = mappedOutings.filter((outing) => !outing.deletedAt);
      state.deletedOutings = mappedOutings.filter((outing) => outing.deletedAt);
      lastTeacherOutingSignature = signature;
      teacherOutingRenderPending = true;
      saveStateToLocalStorage();
    }

    teacherOutingReadRevisions = revisions ? {
      outings: revisions.outings,
      outing_photos: photoResult.skipped ? teacherOutingReadRevisions?.outing_photos : revisions.outing_photos,
    } : null;
    if ((changed || teacherOutingRenderPending) && (options.renderImmediately || canRenderTeacherOutingRefresh())) {
      render();
      teacherOutingRenderPending = false;
    }
    return changed;
  } catch (error) {
    console.error("Failed to refresh teacher outing data", error);
    return false;
  } finally {
    isTeacherOutingRefreshing = false;
  }
}

function scheduleStudentAutoRefresh() {
  window.clearTimeout(studentAutoRefreshTimer);
  const isGradesOverview = currentRoute === "grades" && !hasActiveStudentExamDraft();
  const jitter = isGradesOverview ? 0 : Math.floor(Math.random() * (STUDENT_AUTO_REFRESH_JITTER_MS + 1));
  const delay = isGradesOverview ? STUDENT_GRADES_REFRESH_INTERVAL_MS : STUDENT_AUTO_REFRESH_INTERVAL_MS + jitter;
  studentAutoRefreshTimer = window.setTimeout(async () => {
    studentAutoRefreshTimer = null;
    try {
      await runStudentAutoRefresh();
    } finally {
      scheduleStudentAutoRefresh();
    }
  }, delay);
}

function runStudentAutoRefresh() {
  if (document.hidden) return false;
  return refreshStateFromRemote();
}

async function refreshStateFromRemote(options = {}) {
  const force = Boolean(options.force);
  if (!remoteStore || isRemoteLoading || isRemoteSaving || hasPendingRemoteSave) return false;
  const deviceValidationChanged = await reconcileCurrentStudentDeviceWithServer({
    force: force || Boolean(options.forceDeviceValidation),
  });
  if (deviceValidationChanged) {
    saveStateToLocalStorage();
    render();
    notify(studentDeviceLogoutMessage);
    return true;
  }
  if (shouldPauseStudentRemoteRefresh()) {
    if (force) notify("입력 중인 내용이 있어 새로고침을 건너뛰었습니다.");
    return false;
  }
  if (shouldUseStudentGradesScopedRefresh(force)) return refreshStudentGradesStateFromRemote();
  isRemoteLoading = true;
  try {
    await loadStateFromRemote({ forceExamData: force });
    if (hasActiveStudentExamDraft()) return false;
    const registrationChanged = reconcileStudentRegistrationFromRemote();
    const preserveAuthForm = shouldPreserveStudentAuthForm();
    if (force || registrationChanged) saveStateToLocalStorage();
    else scheduleStudentLocalSnapshotSave();
    if (registrationChanged || !preserveAuthForm) render();
    if (registrationChanged) notify("앱 등록이 초기화되었습니다. 다시 등록해주세요.");
    else if (force) notify("새로고침되었습니다.");
    return true;
  } catch (error) {
    console.error(error);
    if (force) notify("새로고침 중 오류가 발생했습니다.");
    return false;
  } finally {
    isRemoteLoading = false;
  }
}

function shouldUseStudentGradesScopedRefresh(force = false) {
  if (force || !STUDENT_SCOPED_REFRESH_ENABLED || APP_MODE !== "student" || currentRoute !== "grades") return false;
  if (!studentExamDataLastLoadedAt) return false;
  return Boolean(String(state.settings.studentAuthId || "").trim());
}

function applyStudentGradesRefreshSnapshot(snapshot) {
  if (!snapshot) return false;
  if (Array.isArray(snapshot.examSubmissions)) state.examSubmissions = snapshot.examSubmissions;
  if (Array.isArray(snapshot.submissionAnswers)) state.submissionAnswers = snapshot.submissionAnswers;
  if (Array.isArray(snapshot.finalExamScores)) state.finalExamScores = snapshot.finalExamScores;
  if (Array.isArray(snapshot.fitnessScores)) state.fitnessScores = snapshot.fitnessScores;
  return true;
}

async function loadRemoteReadRevisions(names) {
  const result = await remoteStore.from("app_read_revisions").select("name,revision").in("name", names);
  if (result.error) {
    // Older deployments can still run without the additive migration. A real
    // timeout must stop this refresh instead of fanning out to expensive reads.
    if (isMissingRelationError(result.error, "app_read_revisions")) return null;
    throw result.error;
  }
  const rows = result.data || [];
  if (!names.every(name => rows.some(row => row.name === name))) return null;
  return Object.fromEntries(names.map(name => [name, String(rows.find(row => row.name === name).revision)]));
}

async function refreshStudentGradesStateFromRemote() {
  const scopedStudentId = String(state.settings.studentAuthId || "").trim();
  if (!scopedStudentId) return false;
  isRemoteLoading = true;
  try {
    const metadataDue = studentExamDataStudentId !== scopedStudentId || Date.now() - studentExamDataLastLoadedAt >= STUDENT_EXAM_DATA_REFRESH_INTERVAL_MS;
    const revision = metadataDue ? await loadRemoteReadRevisions(STUDENT_GRADE_METADATA_TABLES) : null;
    if (metadataDue && (!revision || studentExamDataStudentId !== scopedStudentId || JSON.stringify(revision) !== JSON.stringify(studentGradeMetadataRevision))) {
      await loadStateFromRemote({ gradesOnly: true, forceExamData: true, metadataRevision: revision });
      if (hasActiveStudentExamDraft()) return false;
      if (String(state.settings.studentAuthId || "").trim() !== scopedStudentId) return false;
      const registrationChanged = reconcileStudentRegistrationFromRemote();
      if (registrationChanged) saveStateToLocalStorage();
      else scheduleStudentLocalSnapshotSave();
      if (currentRoute === "grades" || registrationChanged) render();
      return true;
    }
    const snapshot = await loadStudentGradesRefreshSnapshot(scopedStudentId);
    if (hasActiveStudentExamDraft()) return false;
    if (String(state.settings.studentAuthId || "").trim() !== scopedStudentId) return false;
    if (!applyStudentGradesRefreshSnapshot(snapshot)) {
      studentExamDataLastLoadedAt = 0;
      return false;
    }
    if (metadataDue) studentExamDataLastLoadedAt = Date.now();
    scheduleStudentLocalSnapshotSave();
    if (currentRoute === "grades" && !hasActiveStudentExamDraft()) render();
    return true;
  } catch (error) {
    studentExamDataLastLoadedAt = 0;
    console.error("Failed to refresh student grade data", error);
    return false;
  } finally {
    isRemoteLoading = false;
  }
}

function scheduleResumeRemoteRefresh() {
  window.clearTimeout(remoteResumeRefreshTimer);
  remoteResumeRefreshTimer = window.setTimeout(async () => {
    remoteResumeRefreshTimer = null;
    await refreshStateFromRemote({ forceDeviceValidation: true });
    scheduleStudentAutoRefresh();
  }, STUDENT_RESUME_REFRESH_DELAY_MS);
}

function scheduleStudentRouteRemoteRefresh() {
  if (APP_MODE !== "student" || !isRemoteRefreshStarted) return;
  window.clearTimeout(studentRouteRefreshTimer);
  if (["study-todo", "study-cafe", "study-timer", "study-ranking", "study-character"].includes(currentRoute)) {
    scheduleStudentAutoRefresh();
    return;
  }
  studentRouteRefreshTimer = window.setTimeout(async () => {
    studentRouteRefreshTimer = null;
    await refreshStateFromRemote();
    scheduleStudentAutoRefresh();
  }, 180);
}

function startStudentInteractionTracking() {
  if (isStudentInteractionTrackingStarted || !app) return;
  isStudentInteractionTrackingStarted = true;
  ["focusin", "input", "change", "pointerdown"].forEach((eventName) => {
    app.addEventListener(eventName, (event) => {
      if (isStudentInteractiveTarget(event.target)) markStudentInteraction();
    });
  });
}

function isStudentInteractiveTarget(target) {
  return Boolean(
    target?.closest?.(
      ".student-view form, .student-auth-card, .photo-input-control, button, a, [role='button'], [role='dialog'], [role='alertdialog']"
    )
  );
}

function markStudentInteraction() {
  studentInteractionPausedUntil = Date.now() + STUDENT_INTERACTION_PAUSE_MS;
}

function startStudentPullRefresh() {
  if (isStudentPullRefreshStarted) return;
  isStudentPullRefreshStarted = true;
  studentPullIndicator = el("div", { className: "student-refresh-indicator", hidden: true }, "아래로 당겨 새로고침");
  document.body.appendChild(studentPullIndicator);
  if ("ontouchstart" in window) {
    window.addEventListener("touchstart", onStudentPullStart, { passive: true });
    window.addEventListener("touchmove", onStudentPullMove, { passive: false });
    window.addEventListener("touchend", onStudentPullEnd);
    window.addEventListener("touchcancel", resetStudentPullRefresh);
    return;
  }
  if (window.PointerEvent) {
    window.addEventListener("pointerdown", onStudentPullPointerStart, { passive: true });
    window.addEventListener("pointermove", onStudentPullPointerMove, { passive: false });
    window.addEventListener("pointerup", onStudentPullPointerEnd);
    window.addEventListener("pointercancel", resetStudentPullRefresh);
  }
}

function isStudentPullRefreshDisabled() {
  return ["study-cafe", "study-timer"].includes(currentRoute);
}

function onStudentPullStart(event) {
  if (isStudentPullRefreshDisabled() || getStudentScrollTop() > 0 || shouldPauseStudentRemoteRefresh() || isRemoteLoading || isRemoteSaving || hasPendingRemoteSave) return;
  if (isStudentInteractiveTarget(event.target)) return;
  studentPullStartY = event.touches[0]?.clientY || 0;
  studentPullDistance = 0;
}

function onStudentPullMove(event) {
  if (!studentPullStartY || getStudentScrollTop() > 0) return;
  studentPullDistance = Math.max(0, (event.touches[0]?.clientY || 0) - studentPullStartY);
  if (studentPullDistance < 10) return;
  event.preventDefault();
  updateStudentPullIndicator(studentPullDistance);
}

function onStudentPullPointerStart(event) {
  if (event.pointerType === "mouse") return;
  if (isStudentPullRefreshDisabled() || getStudentScrollTop() > 0 || shouldPauseStudentRemoteRefresh() || isRemoteLoading || isRemoteSaving || hasPendingRemoteSave) return;
  if (isStudentInteractiveTarget(event.target)) return;
  studentPullPointerId = event.pointerId;
  studentPullStartY = event.clientY || 0;
  studentPullDistance = 0;
}

function onStudentPullPointerMove(event) {
  if (studentPullPointerId !== event.pointerId || !studentPullStartY || getStudentScrollTop() > 0) return;
  studentPullDistance = Math.max(0, (event.clientY || 0) - studentPullStartY);
  if (studentPullDistance < 10) return;
  event.preventDefault();
  updateStudentPullIndicator(studentPullDistance);
}

function onStudentPullPointerEnd(event) {
  if (studentPullPointerId !== event.pointerId) return;
  onStudentPullEnd();
}

function onStudentPullEnd() {
  if (!studentPullStartY) return;
  const shouldRefresh = studentPullDistance >= STUDENT_PULL_REFRESH_THRESHOLD;
  resetStudentPullGesture();
  if (shouldRefresh) runStudentPullRefresh();
  else hideStudentPullIndicator();
}

async function runStudentPullRefresh() {
  updateStudentPullIndicator(STUDENT_PULL_REFRESH_THRESHOLD, "새로고침 중...");
  await refreshStateFromRemote({ force: true });
  window.setTimeout(hideStudentPullIndicator, 480);
}

function updateStudentPullIndicator(distance, text = "") {
  if (!studentPullIndicator) return;
  const progress = Math.min(1, distance / STUDENT_PULL_REFRESH_THRESHOLD);
  studentPullIndicator.hidden = false;
  studentPullIndicator.textContent = text || (progress >= 1 ? "놓으면 새로고침" : "아래로 당겨 새로고침");
  studentPullIndicator.style.transform = `translate(-50%, ${Math.round(progress * 56)}px)`;
  studentPullIndicator.style.opacity = String(0.35 + progress * 0.65);
}

function hideStudentPullIndicator() {
  if (!studentPullIndicator) return;
  studentPullIndicator.hidden = true;
  studentPullIndicator.style.transform = "";
  studentPullIndicator.style.opacity = "";
}

function resetStudentPullGesture() {
  studentPullStartY = 0;
  studentPullDistance = 0;
  studentPullPointerId = null;
}

function resetStudentPullRefresh() {
  resetStudentPullGesture();
  hideStudentPullIndicator();
}

function getStudentScrollTop() {
  return Math.max(
    window.scrollY || 0,
    document.documentElement?.scrollTop || 0,
    document.body?.scrollTop || 0
  );
}

function markStudentFilePickerOpen() {
  markStudentInteraction();
  studentFilePickerOpenedAt = Date.now();
}

function markStudentFilePickerClosed() {
  studentFilePickerOpenedAt = 0;
}

function reconcileStudentRegistrationFromRemote() {
  if (APP_MODE !== "student") return false;
  const studentId = String(state.settings.studentAuthId || "").trim();
  const profile = getStudentProfile(studentId);
  const student = findStudent(studentId);
  if (!studentId || !profile?.deviceToken || !student || student.appRegisteredAt) return false;
  if (isRecentStudentRegistration(profile)) return false;

  delete state.settings.studentProfiles[studentId];
  state.settings.studentAuthId = "";
  if (state.settings.lastStudentId === studentId) state.settings.lastStudentId = "";
  return true;
}

function isRecentStudentRegistration(profile) {
  const authedAt = profile?.authedAt ? new Date(profile.authedAt).getTime() : 0;
  return authedAt && Date.now() - authedAt < 120000;
}

function shouldPreserveStudentAuthForm() {
  if (APP_MODE !== "student" || getAuthedStudent()) return false;
  const authForm = app?.querySelector(".student-auth-card");
  if (!authForm) return false;

  const active = document.activeElement;
  if (active && authForm.contains(active)) return true;

  const textInputs = [...authForm.querySelectorAll("input")].filter((input) =>
    ["studentId", "password", "customTrack"].includes(input.name)
  );
  if (textInputs.some((input) => String(input.value || "").trim())) return true;

  const profileArea = authForm.querySelector(".student-auth-profile");
  return Boolean(profileArea && !profileArea.hidden);
}

function shouldPauseStudentRemoteRefresh() {
  if (APP_MODE !== "student") return false;
  return (
    hasOpenAppModal() ||
    hasActiveStudentExamDraft() ||
    isStudentInteractionPaused() ||
    isStudentFilePickerOpen() ||
    hasSelectedStudentPhoto() ||
    shouldPreserveStudentAuthForm() ||
    hasActiveStudentForm() ||
    hasUnsavedStudentFormValues()
  );
}

function isStudentInteractionPaused() {
  return Date.now() < studentInteractionPausedUntil;
}

function isStudentFilePickerOpen() {
  return studentFilePickerOpenedAt && Date.now() - studentFilePickerOpenedAt < STUDENT_FILE_PICKER_PAUSE_MS;
}

function hasSelectedStudentPhoto() {
  return [...document.querySelectorAll(".photo-input-control input[type='file']")].some((input) => input.files?.length);
}

function hasActiveStudentForm() {
  const active = document.activeElement;
  return Boolean(active?.closest?.(".student-view form, .student-auth-card"));
}

function hasUnsavedStudentFormValues() {
  return [...document.querySelectorAll(".student-view form, .student-auth-card")].some((form) =>
    [...form.elements].some((fieldNode) => {
      if (!fieldNode.name || fieldNode.disabled) return false;
      if (["button", "submit", "reset"].includes(fieldNode.type)) return false;
      if (fieldNode.type === "file") return Boolean(fieldNode.files?.length);
      if (fieldNode.tagName === "SELECT") return fieldNode.selectedIndex > 0;
      return String(fieldNode.value || "").trim() !== "";
    })
  );
}

function scheduleRemoteSave() {
  if (!remoteStore || isRemoteLoading) return;
  hasPendingRemoteSave = true;
  window.clearTimeout(remoteSaveTimer);
  remoteSaveTimer = window.setTimeout(() => {
    remoteSaveTimer = null;
    hasPendingRemoteSave = false;
    isRemoteSaving = true;
    saveStateToRemote()
      .catch((error) => {
        console.error(error);
        if (APP_MODE === "teacher") notify("Supabase 저장 중 오류가 발생했습니다.");
      })
      .finally(() => {
        isRemoteSaving = false;
      });
  }, 250);
}

async function flushRemoteSave() {
  if (!remoteStore || isRemoteLoading) return;
  window.clearTimeout(remoteSaveTimer);
  remoteSaveTimer = null;
  hasPendingRemoteSave = false;
  isRemoteSaving = true;
  try {
    await saveStateToRemote();
  } finally {
    isRemoteSaving = false;
  }
}

function scheduleLocalDevSave() {
  if (!localDevStoreUrl || remoteStore || isLocalDevLoading) return;
  window.clearTimeout(localDevSaveTimer);
  localDevSaveTimer = window.setTimeout(() => {
    localDevSaveTimer = null;
    isLocalDevSaving = true;
    fetch(localDevStoreUrl, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: makeLocalDevSafeState() }),
    })
      .catch((error) => console.error(error))
      .finally(() => {
        isLocalDevSaving = false;
      });
  }, 180);
}

function hasLocalDevStateData(snapshot) {
  return Boolean(
    snapshot?.students?.length ||
    snapshot?.managers?.length ||
    snapshot?.outings?.length ||
    snapshot?.deletedOutings?.length ||
    snapshot?.attendanceChecks?.length ||
    snapshot?.attendanceHolidays?.length ||
    snapshot?.penalties?.length ||
    snapshot?.fitnessScores?.length ||
    snapshot?.notices?.length
    || Object.keys(snapshot?.seatAssignments || {}).length
  );
}

function hasOpenAppModal() {
  return Boolean(
    document.querySelector(
      '[role="dialog"], [role="alertdialog"], .photo-modal, .study-cafe-auto-pause-modal'
    )
  );
}

async function reconcileCurrentStudentDeviceWithServer(options = {}) {
  if (APP_MODE !== "student") return false;
  const studentId = String(state.settings.studentAuthId || "").trim();
  const profile = getStudentProfile(studentId);
  if (!studentId || !profile?.deviceToken) return false;

  const now = Date.now();
  if (!options.force && now - studentDeviceValidationAttemptedAt < STUDENT_DEVICE_VALIDATION_INTERVAL_MS) {
    return false;
  }
  let response;
  let data;
  try {
    response = await fetch("/api/student-devices", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "validate",
        studentId,
        deviceToken: profile.deviceToken,
        client: {
          displayMode: isStandaloneStudentApp() ? "standalone" : "browser",
          userAgent: navigator.userAgent || "",
        },
      }),
    });
    data = await response.json().catch(() => ({}));
  } catch (error) {
    studentDeviceValidationAttemptedAt = 0;
    console.warn("Student device validation was skipped.", error);
    return false;
  }

  if (response.ok && data.ok === true && data.valid === true) {
    studentDeviceValidationAttemptedAt = now;
    profile.deviceId = data.deviceId || profile.deviceId || "";
    profile.deviceActiveCount = Number(data.activeCount || profile.deviceActiveCount || 1);
    profile.deviceValidatedAt = new Date().toISOString();
    return false;
  }

  if (data.newStudentId) {
    adoptNewStudentNumber(studentId, String(data.newStudentId));
    return false;
  }
  if (response.status !== 403 || data.error !== "device_not_active") {
    studentDeviceValidationAttemptedAt = 0;
    return false;
  }
  studentDeviceValidationAttemptedAt = now;
  studentDeviceLogoutMessage = data.enrollmentEnded === true ? STUDENT_ENROLLMENT_ENDED_MESSAGE : STUDENT_DEVICE_REVOKED_MESSAGE;

  delete state.settings.studentProfiles[studentId];
  state.settings.studentAuthId = "";
  if (state.settings.lastStudentId === studentId) state.settings.lastStudentId = "";
  return true;
}

// 등록번호가 바뀐 학생의 로그인과 기기 설정을 새 번호로 옮긴다. 다시 로그인하지 않아도 된다.
function adoptNewStudentNumber(oldId, newId) {
  state.settings.studentProfiles[newId] = state.settings.studentProfiles[oldId];
  delete state.settings.studentProfiles[oldId];
  state.settings.studentAuthId = newId;
  state.settings.lastStudentId = newId;
  try {
    // D-day, 읽은 알림처럼 키에 번호가 들어간 기기 설정. 번호는 숫자뿐이라 정규식에 그대로 쓴다.
    const pattern = new RegExp(`(^|[^0-9A-Za-z])${oldId}(?![0-9A-Za-z])`);
    for (const key of Object.keys(localStorage)) {
      if (!pattern.test(key)) continue;
      localStorage.setItem(key.replace(pattern, `$1${newId}`), localStorage.getItem(key));
      localStorage.removeItem(key);
    }
  } catch (error) {
    console.warn("Student device settings were not moved.", error);
  }
  saveStateToLocalStorage();
  location.reload();
}

function hasActiveStudentExamDraft() {
  if (APP_MODE !== "student") return false;
  if (typeof studentExamDraft === "undefined") return false;
  if (studentExamDraft?.saving) return true;
  return currentRoute === "grades" && Boolean(studentExamDraft?.sectionId);
}

function makeLocalDevSafeState() {
  const snapshot = JSON.parse(JSON.stringify(state));
  snapshot.outings = (snapshot.outings || []).map(stripPhotoDataForLocalStorage);
  snapshot.deletedOutings = (snapshot.deletedOutings || []).map(stripPhotoDataForLocalStorage);
  snapshot.managers = snapshot.managers || [];
  snapshot.attendanceChecks = snapshot.attendanceChecks || [];
  snapshot.attendanceHolidays = snapshot.attendanceHolidays || [];
  snapshot.penalties = snapshot.penalties || [];
  snapshot.fitnessScores = snapshot.fitnessScores || [];
  snapshot.seatAssignments = snapshot.seatAssignments || {};
  snapshot.notices = snapshot.notices || [];
  return snapshot;
}

async function loadSubmissionAnswersBySubmissionIds(submissionIds, columns) {
  if (!remoteStore || !submissionIds.length) return { data: [], error: null };
  const rows = [];
  const uniqueIds = [...new Set(submissionIds.filter(Boolean))];
  for (const idChunk of chunkArray(uniqueIds, 80)) {
    for (let from = 0; ; from += 1000) {
      const result = await remoteStore
        .from("submission_answers")
        .select(columns)
        .in("submission_id", idChunk)
        .order("submission_id", { ascending: true })
        .order("question_number", { ascending: true })
        .range(from, from + 999);
      if (result.error) return result;
      const data = result.data || [];
      rows.push(...data);
      if (data.length < 1000) break;
    }
  }
  return { data: rows, error: null };
}

async function loadExamSubmissionsBySectionIds(sectionIds, columns) {
  if (!remoteStore || !sectionIds.length) return { data: [], error: null };
  const rows = [];
  const uniqueIds = [...new Set(sectionIds.filter(Boolean))];
  for (const idChunk of chunkArray(uniqueIds, 80)) {
    for (let from = 0; ; from += 1000) {
      const result = await remoteStore
        .from("exam_submissions")
        .select(columns)
        .in("exam_section_id", idChunk)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, from + 999);
      if (result.error) return result;
      const data = result.data || [];
      rows.push(...data);
      if (data.length < 1000) break;
    }
  }
  return { data: rows, error: null };
}

function isTeacherWeeklyGradeDataLoaded(examId) {
  if (!examId || APP_MODE !== "teacher") return true;
  if (!remoteStore && !isRemoteLoading) return true;
  if (!teacherBaseDataLoaded) return false;
  return teacherWeeklyGradeLoadedExamIds.has(String(examId));
}

function isTeacherWeeklyGradeSummaryDataLoaded(examId) {
  if (!examId || APP_MODE !== "teacher") return true;
  if (!remoteStore && !isRemoteLoading) return true;
  if (!teacherBaseDataLoaded) return false;
  const normalizedExamId = String(examId);
  return teacherWeeklyGradeLoadedExamIds.has(normalizedExamId) || teacherWeeklyGradeSummaryLoadedExamIds.has(normalizedExamId);
}

async function loadTeacherWeeklyGradeExamSummaryData(examIds) {
  const normalizedExamIds = [...new Set((examIds || []).map((examId) => String(examId || "").trim()).filter(Boolean))];
  if (!normalizedExamIds.length || APP_MODE !== "teacher" || !remoteStore) return false;
  const examIdSet = new Set(normalizedExamIds);
  const sectionIds = (state.examSections || [])
    .filter((section) => examIdSet.has(String(section.examId || "")))
    .map((section) => section.id)
    .filter(Boolean);
  const examSubmissionColumns = "id,exam_section_id,student_id,student_name,track,status,score,correct_count,submitted_at,created_at";
  const submissionResult = await loadExamSubmissionsBySectionIds(sectionIds, examSubmissionColumns);
  if (submissionResult.error && !isMissingRelationError(submissionResult.error, "exam_submissions")) throw submissionResult.error;
  const remoteSubmissions = submissionResult.error ? [] : (submissionResult.data || []).map(mapExamSubmissionFromRemote);
  const targetSectionIds = new Set(sectionIds);
  state.examSubmissions = [
    ...(state.examSubmissions || []).filter((submission) => !targetSectionIds.has(submission.examSectionId)),
    ...remoteSubmissions,
  ];
  normalizedExamIds.forEach((examId) => teacherWeeklyGradeSummaryLoadedExamIds.add(examId));
  return true;
}

async function ensureTeacherWeeklyGradeSummaryDataForExamIds(examIds) {
  if (APP_MODE !== "teacher" || !remoteStore || isRemoteLoading || !teacherBaseDataLoaded) return false;
  const normalizedIds = [...new Set((examIds || []).map((examId) => String(examId || "").trim()).filter(Boolean))];
  if (!normalizedIds.length) return true;
  const pendingPromises = normalizedIds
    .map((examId) => teacherWeeklyGradeLoadPromises.get(examId) || teacherWeeklyGradeSummaryLoadPromises.get(examId))
    .filter(Boolean);
  if (pendingPromises.length) await Promise.all([...new Set(pendingPromises)]);
  const missingIds = normalizedIds.filter((examId) => !isTeacherWeeklyGradeSummaryDataLoaded(examId));
  if (!missingIds.length) return true;
  const request = loadTeacherWeeklyGradeExamSummaryData(missingIds)
    .finally(() => {
      missingIds.forEach((examId) => {
        if (teacherWeeklyGradeSummaryLoadPromises.get(examId) === request) {
          teacherWeeklyGradeSummaryLoadPromises.delete(examId);
        }
      });
    });
  missingIds.forEach((examId) => teacherWeeklyGradeSummaryLoadPromises.set(examId, request));
  await request;
  return true;
}

function requestTeacherWeeklyGradeSummaryDataForExams(exams) {
  const examIds = (exams || []).map((exam) => exam?.id).filter(Boolean);
  if (!teacherBaseDataLoaded) return;
  if (!examIds.length || examIds.every(isTeacherWeeklyGradeSummaryDataLoaded)) return;
  ensureTeacherWeeklyGradeSummaryDataForExamIds(examIds)
    .then((loaded) => {
      if (loaded && typeof render === "function") render();
    })
    .catch((error) => {
      console.error("Failed to load weekly grade summary data", error);
      notify("주간평가 성적 요약을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.");
    });
}

async function loadTeacherWeeklyGradeExamData(examId, options = {}) {
  const normalizedExamId = String(examId || "").trim();
  if (!normalizedExamId || APP_MODE !== "teacher" || !remoteStore) return false;
  const sectionIds = (state.examSections || [])
    .filter((section) => String(section.examId || "") === normalizedExamId)
    .map((section) => section.id)
    .filter(Boolean);
  const examSubmissionColumns = "id,exam_section_id,student_id,student_name,track,status,score,correct_count,submitted_at,created_at";
  const submissionAnswerColumns = "id,submission_id,question_number,selected_answer,is_correct,points_awarded";
  const submissionResult = await loadExamSubmissionsBySectionIds(sectionIds, examSubmissionColumns);
  if (submissionResult.error && !isMissingRelationError(submissionResult.error, "exam_submissions")) throw submissionResult.error;
  const remoteSubmissions = submissionResult.error ? [] : (submissionResult.data || []).map(mapExamSubmissionFromRemote);
  const submissionAnswerResult = submissionResult.error
    ? { data: [], error: null }
    : await loadSubmissionAnswersBySubmissionIds(remoteSubmissions.map((submission) => submission.id), submissionAnswerColumns);
  if (submissionAnswerResult.error && !isMissingRelationError(submissionAnswerResult.error, "submission_answers")) throw submissionAnswerResult.error;
  const remoteAnswers = submissionAnswerResult.error ? [] : (submissionAnswerResult.data || []).map(mapSubmissionAnswerFromRemote);
  const targetSectionIds = new Set(sectionIds);
  const previousSubmissionIds = new Set(
    (state.examSubmissions || [])
      .filter((submission) => targetSectionIds.has(submission.examSectionId))
      .map((submission) => submission.id)
  );
  remoteSubmissions.forEach((submission) => previousSubmissionIds.add(submission.id));
  state.examSubmissions = [
    ...(state.examSubmissions || []).filter((submission) => !targetSectionIds.has(submission.examSectionId)),
    ...remoteSubmissions,
  ];
  state.submissionAnswers = [
    ...(state.submissionAnswers || []).filter((answer) => !previousSubmissionIds.has(answer.submissionId)),
    ...remoteAnswers,
  ];
  teacherWeeklyGradeLoadedExamIds.add(normalizedExamId);
  teacherWeeklyGradeSummaryLoadedExamIds.add(normalizedExamId);
  if (options.reconcile !== false) {
    const reconciledExamGrades = reconcileLoadedExamSubmissionGrades();
    await persistReconciledExamSubmissionGrades(reconciledExamGrades);
  }
  return true;
}

async function ensureTeacherWeeklyGradeDataForExamIds(examIds, options = {}) {
  if (APP_MODE !== "teacher" || !remoteStore || isRemoteLoading || !teacherBaseDataLoaded) return false;
  const normalizedIds = [...new Set((examIds || []).map((examId) => String(examId || "").trim()).filter(Boolean))];
  if (!normalizedIds.length) return true;
  const requests = normalizedIds.map((examId) => {
    if (!options.force && teacherWeeklyGradeLoadedExamIds.has(examId)) return Promise.resolve(false);
    if (teacherWeeklyGradeLoadPromises.has(examId)) return teacherWeeklyGradeLoadPromises.get(examId);
    const request = loadTeacherWeeklyGradeExamData(examId, options)
      .finally(() => teacherWeeklyGradeLoadPromises.delete(examId));
    teacherWeeklyGradeLoadPromises.set(examId, request);
    return request;
  });
  await Promise.all(requests);
  return true;
}

function requestTeacherWeeklyGradeDataForExams(exams, options = {}) {
  const examIds = (exams || []).map((exam) => exam?.id).filter(Boolean);
  if (!teacherBaseDataLoaded) return;
  if (!examIds.length || examIds.every(isTeacherWeeklyGradeDataLoaded)) return;
  ensureTeacherWeeklyGradeDataForExamIds(examIds, options)
    .then((loaded) => {
      if (loaded && typeof render === "function") render();
    })
    .catch((error) => {
      console.error("Failed to load weekly grade data", error);
      notify("주간평가 성적 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.");
    });
}

function scheduleTeacherWeeklyGradeDataRefresh(exams) {
  window.clearTimeout(teacherWeeklyGradeRefreshTimer);
  teacherWeeklyGradeRefreshTimer = null;
  const refreshExams = (exams || []).filter((exam) => exam?.id);
  if (APP_MODE !== "teacher" || !refreshExams.length) return;
  teacherWeeklyGradeRefreshTimer = window.setTimeout(async () => {
    teacherWeeklyGradeRefreshTimer = null;
    const weeklyGradeRoutes = ["grades", "weekly-absences", "student-preview"];
    if (!weeklyGradeRoutes.includes(currentRoute)) return;
    if (document.hidden) {
      scheduleTeacherWeeklyGradeDataRefresh(refreshExams);
      return;
    }
    try {
      const loaded = await ensureTeacherWeeklyGradeDataForExamIds(
        refreshExams.map((exam) => exam.id),
        { force: true }
      );
      if (loaded && typeof render === "function") render();
      else scheduleTeacherWeeklyGradeDataRefresh(refreshExams);
    } catch (error) {
      console.error("Failed to refresh weekly grade data", error);
      scheduleTeacherWeeklyGradeDataRefresh(refreshExams);
    }
  }, TEACHER_WEEKLY_GRADE_REFRESH_INTERVAL_MS);
}

function getTeacherFitnessScopeKey(cohort, month) {
  return `${String(cohort || "").trim()}|||${String(month || "").trim()}`;
}

function isTeacherFitnessDataLoaded(cohort, months = []) {
  if (APP_MODE !== "teacher") return true;
  if (!remoteStore && !isRemoteLoading) return true;
  if (!teacherBaseDataLoaded) return false;
  const normalizedMonths = [...new Set((months || []).map((month) => String(month || "").trim()).filter(Boolean))];
  return normalizedMonths.every((month) => teacherFitnessLoadedScopeKeys.has(getTeacherFitnessScopeKey(cohort, month)));
}

async function loadTeacherFitnessScoresByStudentIds(studentIds, months, columns) {
  if (!remoteStore || !studentIds.length || !months.length) return { data: [], error: null };
  const rows = [];
  const uniqueStudentIds = [...new Set(studentIds.map((studentId) => String(studentId || "").trim()).filter(Boolean))];
  const uniqueMonths = [...new Set(months.map((month) => String(month || "").trim()).filter(Boolean))];
  for (const idChunk of chunkArray(uniqueStudentIds, 80)) {
    for (let from = 0; ; from += 1000) {
      const result = await remoteStore
        .from("fitness_scores")
        .select(columns)
        .in("student_id", idChunk)
        .in("assessment_month", uniqueMonths)
        .order("assessment_month", { ascending: false })
        .order("updated_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, from + 999);
      if (result.error) return result;
      const data = result.data || [];
      rows.push(...data);
      if (data.length < 1000) break;
    }
  }
  return { data: rows, error: null };
}

async function loadTeacherFitnessData(cohort, months) {
  const normalizedCohort = String(cohort || "").trim();
  const normalizedMonths = [...new Set((months || []).map((month) => String(month || "").trim()).filter(Boolean))];
  if (APP_MODE !== "teacher" || !remoteStore || !normalizedMonths.length) return false;
  const studentIds = (state.students || [])
    .filter((student) => getStudentCohort(student) === normalizedCohort)
    .map((student) => student.id)
    .filter(Boolean);
  const columns = "id,assessment_month,student_id,student_name,gender,cohort,sit_up_count,push_up_count,grip_strength,converted_scores,total_score,memo,measured_at,updated_at,created_at";
  let result = await loadTeacherFitnessScoresByStudentIds(studentIds, normalizedMonths, columns);
  if (isMissingColumnError(result.error, "assessment_month")) result = { data: [], error: null };
  if (result.error && !isMissingRelationError(result.error, "fitness_scores")) throw result.error;
  const targetStudentIds = new Set(studentIds.map((studentId) => String(studentId)));
  const targetMonths = new Set(normalizedMonths);
  state.fitnessScores = [
    ...(state.fitnessScores || []).filter((record) =>
      !targetStudentIds.has(String(record.studentId || "")) ||
      !targetMonths.has(String(record.assessmentMonth || ""))
    ),
    ...(result.data || []).map(mapFitnessScoreFromRemote),
  ];
  normalizedMonths.forEach((month) => teacherFitnessLoadedScopeKeys.add(getTeacherFitnessScopeKey(normalizedCohort, month)));
  return true;
}

async function ensureTeacherFitnessData(cohort, months) {
  if (APP_MODE !== "teacher" || !remoteStore || isRemoteLoading || !teacherBaseDataLoaded) return false;
  const normalizedMonths = [...new Set((months || []).map((month) => String(month || "").trim()).filter(Boolean))];
  const missingMonths = normalizedMonths.filter((month) =>
    !teacherFitnessLoadedScopeKeys.has(getTeacherFitnessScopeKey(cohort, month))
  );
  if (!missingMonths.length) return true;
  const requestKey = `${String(cohort || "").trim()}|||${missingMonths.sort().join(",")}`;
  if (!teacherFitnessLoadPromises.has(requestKey)) {
    const request = loadTeacherFitnessData(cohort, missingMonths)
      .finally(() => teacherFitnessLoadPromises.delete(requestKey));
    teacherFitnessLoadPromises.set(requestKey, request);
  }
  await teacherFitnessLoadPromises.get(requestKey);
  return true;
}

function requestTeacherFitnessData(cohort, months) {
  if (!teacherBaseDataLoaded || isTeacherFitnessDataLoaded(cohort, months)) return;
  ensureTeacherFitnessData(cohort, months)
    .then((loaded) => {
      if (loaded && typeof render === "function") render();
    })
    .catch((error) => {
      console.error("Failed to load fitness data", error);
      notify("체력평가 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.");
    });
}

function getStudentGradeAnswerSectionIds(studentRows, studentId, exams, sections) {
  const student = studentRows.find(row => String(row.id) === String(studentId));
  if (!student) return null; // Unknown scope must not hide history.
  const cohort = getStudentCohort({ ...student, studentCategory: student.student_category });
  if (!cohort) return null;
  // Keep every track, inactive section and past/future exam in the cohort.
  // Rank calculation can depend on peers and historical sections not on screen.
  const examIds = new Set(exams.filter(exam => !exam.cohort || String(exam.cohort) === cohort).map(exam => exam.id));
  return sections.filter(section => examIds.has(section.exam_id)).map(section => section.id);
}

async function loadStudentFinalScoresFromRemote(columns, studentRows, studentId) {
  const student = studentRows.find(row => String(row.id) === String(studentId));
  const cohort = student && getStudentCohort({ ...student, studentCategory: student.student_category });
  const peerIds = cohort ? getStudentRemotePeerIds(studentRows, studentId) : [];
  const ids = [...new Set([studentId, ...peerIds])];
  // Do not repeat the same cohort/external rows once per ID chunk. A large or
  // unknown scope uses one paginated full query instead of multiplying reads.
  const groups = cohort && ids.length <= 80 ? [ids] : [null];
  const byId = new Map();
  for (const ids of groups) {
    for (let from = 0; ; from += 1000) {
      let request = remoteStore.from("final_exam_scores").select(columns)
        .order("round", { ascending: false }).order("updated_at", { ascending: false }).order("id", { ascending: true });
      if (ids) {
        // Include legacy/external records with no cohort and registered peers
        // whose historical record has an outdated cohort. Never filter by the
        // external flag: old records can predate it.
        request = request.or(`cohort.is.null,cohort.eq."",cohort.eq.${JSON.stringify(cohort)},student_id.in.(${ids.map(id => JSON.stringify(String(id))).join(",")})`);
      }
      const result = await request.range(from, from + 999);
      if (result.error) return result;
      for (const row of result.data || []) byId.set(row.id, row);
      if ((result.data || []).length < 1000) break;
    }
  }
  const data = [...byId.values()].sort((a, b) => Number(b.round) - Number(a.round)
    || (a.updated_at === b.updated_at ? 0 : a.updated_at == null ? -1 : b.updated_at == null ? 1 : String(b.updated_at).localeCompare(String(a.updated_at)))
    || String(a.id).localeCompare(String(b.id)));
  return { data, error: null };
}

async function loadExamAnswersFromRemote(columns, sectionIds = null) {
  if (!remoteStore) return { data: [], error: null };
  const rows = [];
  const uniqueSectionIds = sectionIds === null ? null : [...new Set(sectionIds)];
  const groups = uniqueSectionIds === null ? [null] : Array.from(
    { length: Math.ceil(uniqueSectionIds.length / 80) }, (_, index) => uniqueSectionIds.slice(index * 80, (index + 1) * 80));
  for (const ids of groups) {
    for (let from = 0; ; from += 1000) {
      let request = remoteStore
        .from("exam_answers")
        .select(columns)
        .order("question_number", { ascending: true })
        .order("id", { ascending: true });
      if (ids) request = request.in("exam_section_id", ids);
      const result = await request.range(from, from + 999);
      if (result.error) return result;
      const data = result.data || [];
      rows.push(...data);
      if (data.length < 1000) break;
    }
  }
  if (sectionIds !== null) rows.sort((a, b) => Number(a.question_number) - Number(b.question_number) || String(a.id).localeCompare(String(b.id)));
  return { data: rows, error: null };
}

async function loadStudentScopedRows(table, studentIds, columns, orderColumns = []) {
  if (!remoteStore || !studentIds.length) return { data: [], error: null };
  const rows = [];
  const uniqueIds = [...new Set(studentIds.filter(Boolean))];
  for (const idChunk of chunkArray(uniqueIds, 80)) {
    for (let from = 0; ; from += 1000) {
      let request = remoteStore
        .from(table)
        .select(columns)
        .in("student_id", idChunk);
      orderColumns.forEach(({ column, ascending = true }) => {
        request = request.order(column, { ascending });
      });
      const result = await request.range(from, from + 999);
      if (result.error) return result;
      const data = result.data || [];
      rows.push(...data);
      if (data.length < 1000) break;
    }
  }
  return { data: rows, error: null };
}

function getStudentRemotePeerIds(studentRows, scopedStudentId, options = {}) {
  const currentStudent = (studentRows || []).find((student) => String(student.id || "") === String(scopedStudentId));
  if (!currentStudent) return scopedStudentId ? [scopedStudentId] : [];
  const cohort = getStudentCohort(currentStudent);
  const currentProfile = state.settings?.studentProfiles?.[String(scopedStudentId)] || {};
  const track = normalizeCoastGuardTrack(options.currentTrack || currentStudent.track || currentProfile.track || currentProfile.initialTrack);
  return (studentRows || [])
    .filter((student) => !cohort || getStudentCohort(student) === cohort)
    .filter((student) =>
      String(student.id || "") === String(scopedStudentId) ||
      options.matchTrack === false ||
      isSameGradeRankingGroup(student.track, track)
    )
    .map((student) => String(student.id || "").trim())
    .filter(Boolean);
}

async function loadStudentGradesRefreshSnapshot(scopedStudentId) {
  if (!remoteStore || !scopedStudentId) return null;
  if (!(state.students || []).some((student) => String(student.id || "") === String(scopedStudentId))) return null;
  const examSubmissionColumns = "id,exam_section_id,student_id,student_name,track,status,score,correct_count,submitted_at,created_at";
  const submissionAnswerColumns = "id,submission_id,question_number,selected_answer,is_correct,points_awarded";
  const finalExamScoreColumns = "id,round,student_id,student_name,track,cohort,is_external_final_score,score,max_score,wrong_count,subject_scores,status,updated_at,created_at";
  const fitnessScoreColumns = "id,assessment_month,student_id,student_name,gender,cohort,sit_up_count,push_up_count,grip_strength,converted_scores,total_score,memo,measured_at,updated_at,created_at";
  const examPeerStudentIds = getStudentRemotePeerIds(state.students || [], scopedStudentId);
  const cohortStudentIds = getStudentRemotePeerIds(state.students || [], scopedStudentId, { matchTrack: false });
  const [examSubmissionResult, finalExamScoreResult, fitnessScoreResult] = await Promise.all([
    loadStudentScopedRows("exam_submissions", examPeerStudentIds, examSubmissionColumns, [
      { column: "created_at", ascending: false },
      { column: "id", ascending: true },
    ]),
    loadStudentFinalScoresFromRemote(finalExamScoreColumns, state.students || [], scopedStudentId),
    loadStudentScopedRows("fitness_scores", cohortStudentIds, fitnessScoreColumns, [
      { column: "assessment_month", ascending: false },
      { column: "updated_at", ascending: false },
      { column: "id", ascending: true },
    ]),
  ]);
  if (examSubmissionResult.error && !isMissingRelationError(examSubmissionResult.error, "exam_submissions")) throw examSubmissionResult.error;
  if (finalExamScoreResult.error && !isMissingRelationError(finalExamScoreResult.error, "final_exam_scores")) throw finalExamScoreResult.error;
  if (
    fitnessScoreResult.error &&
    !isMissingRelationError(fitnessScoreResult.error, "fitness_scores") &&
    !isMissingColumnError(fitnessScoreResult.error, "assessment_month")
  ) throw fitnessScoreResult.error;
  const ownSubmissionIds = (examSubmissionResult.data || [])
    .filter((submission) => String(submission.student_id || "") === String(scopedStudentId))
    .map((submission) => submission.id)
    .filter(Boolean);
  const submissionAnswerResult = examSubmissionResult.error
    ? { data: null, error: null, skipped: true }
    : await loadSubmissionAnswersBySubmissionIds(ownSubmissionIds, submissionAnswerColumns);
  if (submissionAnswerResult.error && !isMissingRelationError(submissionAnswerResult.error, "submission_answers")) throw submissionAnswerResult.error;
  return {
    examSubmissions: examSubmissionResult.error ? null : (examSubmissionResult.data || []).map(mapExamSubmissionFromRemote),
    submissionAnswers: submissionAnswerResult.error || submissionAnswerResult.skipped ? null : (submissionAnswerResult.data || []).map(mapSubmissionAnswerFromRemote),
    finalExamScores: finalExamScoreResult.error ? null : (finalExamScoreResult.data || []).map(mapFinalExamScoreFromRemote),
    fitnessScores: fitnessScoreResult.error ? null : (fitnessScoreResult.data || []).map(mapFitnessScoreFromRemote),
  };
}

async function loadTeacherOutingPhotosFromRemote(columns) {
  if (!remoteStore) return { data: [], error: null };
  const rows = [];
  // A single select stops at the API row limit, hiding newer photos once
  // the archive grows past 1,000. Use a stable order across every page.
  for (let from = 0; ; from += 1000) {
    const result = await remoteStore
      .from("outing_photos")
      .select(columns)
      .order("uploaded_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (result.error) return result;
    const data = result.data || [];
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return { data: rows, error: null };
}

async function loadStateFromRemote(options = {}) {
  const deferTeacherMenuData = APP_MODE === "teacher" && options.deferTeacherMenuData === true;
  const holidayRevisionAtLoad = attendanceHolidayRevision;
  const scopedStudentId = APP_MODE === "student" ? String(state.settings.studentAuthId || "").trim() : "";
  const gradesOnly = options.gradesOnly === true && APP_MODE === "student" && Boolean(scopedStudentId);
  // Initial entry and forced refresh need the same complete cohort history as
  // periodic grades refresh. Scope only after reading the current roster.
  const scopedGradeReads = APP_MODE === "student" && Boolean(scopedStudentId);
  let shouldLoadExamData = APP_MODE !== "student" || options.forceExamData || studentExamDataStudentId !== scopedStudentId || !studentExamDataLastLoadedAt || Date.now() - studentExamDataLastLoadedAt >= STUDENT_EXAM_DATA_REFRESH_INTERVAL_MS;
  if (deferTeacherMenuData) shouldLoadExamData = false;
  const skippedRemoteResult = () => Promise.resolve({ data: null, error: null, skipped: true });
  const pendingPhotoDrafts = collectStudentPendingOutingPhotoDrafts(scopedStudentId);
  const localExamSubmissions = Array.isArray(state.examSubmissions) ? state.examSubmissions.map((submission) => ({ ...submission })) : [];
  const localSubmissionAnswers = Array.isArray(state.submissionAnswers) ? state.submissionAnswers.map((answer) => ({ ...answer })) : [];
  const localSeatAssignments = JSON.parse(JSON.stringify(state.seatAssignments || {}));
  let studentColumns = "id,name,class_name,student_category,account_type,position,cohort,track,gender,app_registered_at,attendance_excluded,fitness_excluded,is_active,created_at";
  const trackOptionColumns = "label,is_active,sort_order,created_at";
  let managerColumns = "id,name,cohort,role,memo,is_active,created_at";
  const outingColumns = [
    "id",
    "student_id",
    "student_name",
    "class_name",
    "reason",
    "detail",
    "expected_return",
    "status",
    "decision",
    "approved_by",
    "approved_at",
    "approval_reason",
    "receipt_note",
    "early_leave_reason",
    "created_at",
    "verified_at",
    "returned_at",
    "deleted_at",
  ].join(",");
  // Full-size legacy data URLs can make the initial administrator load very large.
  // They are fetched on demand by loadOutingPhotoForView when no storage URL exists.
  const photoColumns = "id,outing_id,photo_type,photo_path,photo_url,thumbnail_path,thumbnail_url,original_name,uploaded_at";
  const attendanceColumns = [
    "id",
    "student_id",
    "student_name",
    "class_name",
    "check_date",
    "status",
    "reason",
    "detail",
    "manager_name",
    "photo_path",
    "photo_url",
    "thumbnail_path",
    "thumbnail_url",
    "arrival_photo_path",
    "arrival_photo_url",
    "arrival_thumbnail_path",
    "arrival_thumbnail_url",
    "arrival_original_name",
    "arrived_at",
    "original_name",
    "created_at",
  ].join(",");
  const penaltyColumns = [
    "id",
    "student_id",
    "student_name",
    "class_name",
    "points",
    "reason",
    "manager_name",
    "created_at",
    "deleted_at",
    "deleted_by",
  ].join(",");
  const noticeColumns = "id,title,body,image_path,target_audience,is_published,created_at,updated_at";
  const noticeColumnsWithoutImage = "id,title,body,target_audience,is_published,created_at,updated_at";
  const legacyNoticeColumns = "id,title,body,is_published,created_at,updated_at";
  const attendanceHolidayColumns = "date_key,note,created_at,updated_at";
  const examColumns = "id,name,cohort,week_number,start_at,end_at,target_tracks,is_published,score_release_mode,explanation_release_mode,created_at,updated_at";
  const examSectionColumns = "id,exam_id,track,subject,question_count,total_score,is_active,created_at";
  const examAnswerColumns = "id,exam_section_id,question_number,correct_answer,correct_answers,points,target_tracks";
  const examSubmissionColumns = "id,exam_section_id,student_id,student_name,track,status,score,correct_count,submitted_at,created_at";
  const submissionAnswerColumns = "id,submission_id,question_number,selected_answer,is_correct,points_awarded";
  const examFileColumns = "id,exam_section_id,file_type,file_path,file_url,original_name,uploaded_at";
  const examSubjectSettingColumns = "id,track,subject,question_count,total_score,is_active,sort_order,created_at,updated_at";
  const finalExamScoreColumns = "id,round,student_id,student_name,track,cohort,is_external_final_score,score,max_score,wrong_count,subject_scores,status,updated_at,created_at";
  const fitnessScoreColumns = "id,assessment_month,student_id,student_name,gender,cohort,sit_up_count,push_up_count,grip_strength,converted_scores,total_score,memo,measured_at,updated_at,created_at";
  const studentRegistrationEventColumns = "id,student_id,student_name,event_type,device_token,reason,actor,client_display_mode,client_user_agent,created_at";
  // Capture before any metadata read so a concurrent roster edit is detected next time.
  let revisionBeforeRead = null;
  let revisionReadError = null;
  if (shouldLoadExamData && scopedGradeReads) {
    try {
      revisionBeforeRead = Object.prototype.hasOwnProperty.call(options, "metadataRevision")
        ? options.metadataRevision : await loadRemoteReadRevisions(STUDENT_GRADE_METADATA_TABLES);
    } catch (error) { revisionReadError = error; }
  }
  // Browser reads only return active students, so the admin site gets the rest from the teacher API.
  const inactiveStudentRequest = APP_MODE === "teacher" ? loadInactiveStudentsFromTeacherApi() : null;
  // Determine the account type from the current roster before scheduling grade reads.
  let studentResult = await remoteStore.from("students").select(studentColumns).order("created_at", { ascending: true });
  if (isMissingColumnError(studentResult.error, "account_type") || isMissingColumnError(studentResult.error, "position")) {
    studentColumns = "id,name,class_name,student_category,cohort,track,gender,app_registered_at,attendance_excluded,fitness_excluded,is_active,created_at";
    studentResult = await remoteStore.from("students").select(studentColumns).order("created_at", { ascending: true });
  }
  if (isMissingColumnError(studentResult.error, "student_category") || isMissingColumnError(studentResult.error, "cohort")) {
    studentColumns = "id,name,class_name,track,gender,app_registered_at,attendance_excluded,fitness_excluded,is_active,created_at";
    studentResult = await remoteStore.from("students").select(studentColumns).order("created_at", { ascending: true });
  }
  if (isMissingColumnError(studentResult.error, "attendance_excluded") || isMissingColumnError(studentResult.error, "fitness_excluded")) {
    studentColumns = "id,name,class_name,track,gender,app_registered_at,is_active,created_at";
    studentResult = await remoteStore.from("students").select(studentColumns).order("created_at", { ascending: true });
  }
  if (studentResult.error) throw studentResult.error;
  if (inactiveStudentRequest) {
    const activeIds = new Set((studentResult.data || []).map((student) => String(student.id)));
    const inactiveStudents = (await inactiveStudentRequest).filter((student) => !activeIds.has(String(student.id)));
    studentResult = { ...studentResult, data: [...(studentResult.data || []), ...inactiveStudents] };
  }
  const skipStudentGrades = APP_MODE === "student" && (!scopedStudentId || (studentResult.data || []).some(student => String(student.id) === scopedStudentId && student.student_category === "lecture"));
  if (skipStudentGrades) shouldLoadExamData = false;
  else if (revisionReadError) throw revisionReadError;
  const metadataRevision = skipStudentGrades ? null : revisionBeforeRead;
  const unusedGradeResult = () => skipStudentGrades ? Promise.resolve({ data: [], error: null }) : skippedRemoteResult();
  let managerRequest =
    APP_MODE === "student"
      ? Promise.resolve({ data: state.managers || [], error: null })
      : Promise.resolve({ data: [], error: null });
  let outingRequest = remoteStore.from("outings").select(outingColumns).order("created_at", { ascending: false });
  const createAttendanceRemoteRequest = (columns) => {
    if (gradesOnly) return skippedRemoteResult();
    let request = remoteStore.from("attendance_checks").select(columns).order("created_at", { ascending: false });
    if (scopedStudentId) request = request.eq("student_id", scopedStudentId).limit(30);
    else if (APP_MODE === "student") return Promise.resolve({ data: [], error: null });
    return request;
  };
  let attendanceRequest = createAttendanceRemoteRequest(attendanceColumns);
  let penaltyRequest = remoteStore.from("penalties").select(penaltyColumns).order("created_at", { ascending: false });
  if (scopedStudentId) {
    outingRequest = outingRequest.eq("student_id", scopedStudentId);
    penaltyRequest = penaltyRequest.eq("student_id", scopedStudentId).limit(100);
  } else if (APP_MODE === "student") {
    outingRequest = Promise.resolve({ data: [], error: null });
    penaltyRequest = Promise.resolve({ data: [], error: null });
  }
  if (gradesOnly) {
    outingRequest = skippedRemoteResult();
    penaltyRequest = skippedRemoteResult();
  }
  const photoRequest =
    APP_MODE === "teacher" && !deferTeacherMenuData
      ? loadTeacherOutingPhotosFromRemote(photoColumns)
      : Promise.resolve({ data: [], error: null, skipped: deferTeacherMenuData });
  const createTrackOptionRemoteRequest = (columns) =>
    remoteStore.from("track_options").select(columns).eq("is_active", true).order("sort_order", { ascending: true }).order("created_at", { ascending: true });
  let trackOptionRequest = createTrackOptionRemoteRequest(trackOptionColumns);
  const shouldLoadLegacyStudentGradeData = !skipStudentGrades && APP_MODE === "student" && scopedStudentId && !STUDENT_SCOPED_REFRESH_ENABLED;
  const examSubmissionRequest = shouldLoadLegacyStudentGradeData
    ? remoteStore.from("exam_submissions").select(examSubmissionColumns).order("created_at", { ascending: false }).limit(10000)
    : Promise.resolve({ data: [], error: null });
  const finalExamScoreRequest = deferTeacherMenuData ? skippedRemoteResult() : skipStudentGrades ? unusedGradeResult() : scopedGradeReads ? skippedRemoteResult()
    : loadStudentFinalScoresFromRemote(finalExamScoreColumns, [], "");
  const fitnessScoreRequest = shouldLoadLegacyStudentGradeData
    ? remoteStore.from("fitness_scores").select(fitnessScoreColumns).order("assessment_month", { ascending: false }).order("updated_at", { ascending: false })
    : Promise.resolve({ data: [], error: null });
  const examRequest = shouldLoadExamData
    ? remoteStore.from("exams").select(examColumns).order("week_number", { ascending: false }).order("created_at", { ascending: false })
    : unusedGradeResult();
  const examSectionRequest = shouldLoadExamData
    ? remoteStore.from("exam_sections").select(examSectionColumns).order("created_at", { ascending: true })
    : unusedGradeResult();
  const examAnswerRequest = shouldLoadExamData && !scopedGradeReads
    ? loadExamAnswersFromRemote(examAnswerColumns)
    : unusedGradeResult();
  const examFileRequest = shouldLoadExamData
    ? remoteStore.from("exam_files").select(examFileColumns).order("uploaded_at", { ascending: false })
    : unusedGradeResult();
  const examSubjectSettingRequest = shouldLoadExamData
    ? remoteStore.from("exam_subject_settings").select(examSubjectSettingColumns).order("sort_order", { ascending: true }).order("created_at", { ascending: true })
    : unusedGradeResult();
  let remoteResults = await Promise.all([
    Promise.resolve(studentResult),
    managerRequest,
    outingRequest,
    photoRequest,
    attendanceRequest,
    penaltyRequest,
    remoteStore.from("notices").select(noticeColumns).order("created_at", { ascending: false }),
    trackOptionRequest,
    gradesOnly ? skippedRemoteResult() : loadAttendanceHolidaysFromRemote(attendanceHolidayColumns),
    examRequest,
    examSectionRequest,
    examAnswerRequest,
    examSubmissionRequest,
    Promise.resolve({ data: null, error: null, skipped: true }),
    examFileRequest,
    examSubjectSettingRequest,
    finalExamScoreRequest,
    fitnessScoreRequest,
    APP_MODE === "teacher" && !deferTeacherMenuData
      ? remoteStore.from("student_registration_events").select(studentRegistrationEventColumns).order("created_at", { ascending: false }).limit(1000)
      : Promise.resolve({ data: [], error: null, skipped: deferTeacherMenuData }),
  ]);
  let managerResult = remoteResults[1];
  const [{ data: outings, error: outingsError }] = [remoteResults[2]];
  let photoResult = remoteResults[3];
  let attendanceResult = remoteResults[4];
  let penaltyResult = remoteResults[5];
  let noticeResult = remoteResults[6];
  let trackOptionResult = remoteResults[7];
  const attendanceHolidayResult = remoteResults[8];
  let examResult = remoteResults[9];
  const examSectionResult = remoteResults[10];
  let examAnswerResult = remoteResults[11];
  let examSubmissionResult = remoteResults[12];
  let submissionAnswerResult = remoteResults[13];
  const examFileResult = remoteResults[14];
  const examSubjectSettingResult = remoteResults[15];
  let finalExamScoreResult = remoteResults[16];
  let fitnessScoreResult = remoteResults[17];
  const studentRegistrationEventResult = remoteResults[18];
  let outingPhotos = photoResult.data || [];
  if (
    isMissingColumnError(attendanceResult.error, "reason") ||
    isMissingColumnError(attendanceResult.error, "detail") ||
    isMissingColumnError(attendanceResult.error, "manager_name") ||
    isAttendanceManagerPermissionError(attendanceResult.error) ||
    isMissingColumnError(attendanceResult.error, "thumbnail_path") ||
    isMissingColumnError(attendanceResult.error, "thumbnail_url") ||
    isMissingColumnError(attendanceResult.error, "arrival_photo_path") ||
    isMissingColumnError(attendanceResult.error, "arrived_at")
  ) {
    const missingColumns = getUnavailableAttendanceColumns(attendanceResult.error);
    const fallbackAttendanceColumns = attendanceColumns
      .split(",")
      .filter((column) => !missingColumns.includes(column))
      .join(",");
    attendanceResult = await createAttendanceRemoteRequest(fallbackAttendanceColumns);
  }

  if (scopedGradeReads && !skipStudentGrades && !shouldLoadExamData) {
    const previousStudent = (state.students || []).find(student => String(student.id) === scopedStudentId);
    const freshStudent = (studentResult.data || []).find(student => String(student.id) === scopedStudentId);
    // A roster edit can move the student to another cohort inside the metadata
    // interval. Reload its answer scope before publishing any partial state.
    if (getStudentCohort(previousStudent) !== getStudentCohort(freshStudent)) {
      return loadStateFromRemote({ ...options, forceExamData: true });
    }
  }
  let answerSectionIds = null;
  if (scopedGradeReads && shouldLoadExamData) {
    if (isMissingColumnError(examResult.error, "cohort")) {
      examResult = await remoteStore.from("exams").select("id,name,week_number,start_at,end_at,target_tracks,is_published,score_release_mode,explanation_release_mode,created_at,updated_at").order("week_number", { ascending: false }).order("created_at", { ascending: false });
    }
    if (examResult.error && !isMissingRelationError(examResult.error, "exams")) throw examResult.error;
    if (examSectionResult.error && !isMissingRelationError(examSectionResult.error, "exam_sections")) throw examSectionResult.error;
    if (!examResult.error && !examSectionResult.error) {
      answerSectionIds = getStudentGradeAnswerSectionIds(studentResult.data || [], scopedStudentId, examResult.data || [], examSectionResult.data || []);
    }
  }
  if (!skipStudentGrades && APP_MODE === "student" && scopedStudentId && STUDENT_SCOPED_REFRESH_ENABLED) {
    const examPeerStudentIds = getStudentRemotePeerIds(studentResult.data || [], scopedStudentId);
    const cohortStudentIds = getStudentRemotePeerIds(studentResult.data || [], scopedStudentId, { matchTrack: false });
    const gradeReads = await Promise.all([
      loadStudentScopedRows("exam_submissions", examPeerStudentIds, examSubmissionColumns, [
        { column: "created_at", ascending: false },
        { column: "id", ascending: true },
      ]),
      loadStudentScopedRows("fitness_scores", cohortStudentIds, fitnessScoreColumns, [
        { column: "assessment_month", ascending: false },
        { column: "updated_at", ascending: false },
        { column: "id", ascending: true },
      ]),
      shouldLoadExamData ? loadExamAnswersFromRemote(examAnswerColumns, answerSectionIds) : Promise.resolve(examAnswerResult),
      loadStudentFinalScoresFromRemote(finalExamScoreColumns, studentResult.data || [], scopedStudentId),
    ]);
    [examSubmissionResult, fitnessScoreResult, examAnswerResult, finalExamScoreResult] = gradeReads;
  }
  if (isMissingColumnError(managerResult.error, "cohort")) {
    managerColumns = "id,name,role,memo,is_active,created_at";
    managerResult = await remoteStore.from("managers").select(managerColumns).order("created_at", { ascending: true });
  }
  if (managerResult.error && !isMissingRelationError(managerResult.error, "managers")) throw managerResult.error;
  let loadedOutings = outings || [];
  if (
    isMissingColumnError(outingsError, "approved_by") ||
    isMissingColumnError(outingsError, "approved_at") ||
    isMissingColumnError(outingsError, "approval_reason")
  ) {
    const fallbackOutingColumns = outingColumns
      .split(",")
      .filter((column) => !["approved_by", "approved_at", "approval_reason"].includes(column))
      .join(",");
    let fallbackOutingRequest = remoteStore.from("outings").select(fallbackOutingColumns).order("created_at", { ascending: false });
    if (scopedStudentId) fallbackOutingRequest = fallbackOutingRequest.eq("student_id", scopedStudentId);
    else if (APP_MODE === "student") fallbackOutingRequest = Promise.resolve({ data: [], error: null });
    const fallbackOutingResult = await fallbackOutingRequest;
    if (fallbackOutingResult.error) throw fallbackOutingResult.error;
    loadedOutings = fallbackOutingResult.data || [];
  } else if (outingsError) {
    throw outingsError;
  }
  if (
    isMissingColumnError(photoResult.error, "photo_path") ||
    isMissingColumnError(photoResult.error, "photo_url") ||
    isMissingColumnError(photoResult.error, "thumbnail_path") ||
    isMissingColumnError(photoResult.error, "thumbnail_url")
  ) {
    const fallbackPhotoColumns = "id,outing_id,photo_type,data_url,original_name,uploaded_at";
    photoResult = APP_MODE === "teacher"
      ? await loadTeacherOutingPhotosFromRemote(fallbackPhotoColumns)
      : { data: [], error: null };
    outingPhotos = photoResult.data || [];
  }
  if (photoResult.error) throw photoResult.error;
  if (isMissingColumnError(trackOptionResult.error, "sort_order")) {
    trackOptionResult = await remoteStore.from("track_options").select("label,is_active,created_at").eq("is_active", true).order("created_at", { ascending: true });
  }
  if (attendanceResult.error && !isMissingRelationError(attendanceResult.error, "attendance_checks")) throw attendanceResult.error;
  if (
    isMissingColumnError(penaltyResult.error, "deleted_at") ||
    isMissingColumnError(penaltyResult.error, "deleted_by")
  ) {
    const fallbackPenaltyColumns = penaltyColumns
      .split(",")
      .filter((column) => !["deleted_at", "deleted_by"].includes(column))
      .join(",");
    penaltyResult = remoteStore.from("penalties").select(fallbackPenaltyColumns).order("created_at", { ascending: false });
    if (scopedStudentId) penaltyResult = await penaltyResult.eq("student_id", scopedStudentId).limit(100);
    else penaltyResult = await penaltyResult;
  }
  if (penaltyResult.error && !isMissingRelationError(penaltyResult.error, "penalties")) throw penaltyResult.error;
  if (isMissingColumnError(noticeResult.error, "image_path")) {
    noticeResult = await remoteStore.from("notices").select(noticeColumnsWithoutImage).order("created_at", { ascending: false });
  }
  if (isMissingColumnError(noticeResult.error, "target_audience")) {
    noticeResult = await remoteStore.from("notices").select(legacyNoticeColumns).order("created_at", { ascending: false });
  }
  if (noticeResult.error && !isMissingRelationError(noticeResult.error, "notices")) throw noticeResult.error;
  if (trackOptionResult.error && !isMissingRelationError(trackOptionResult.error, "track_options")) throw trackOptionResult.error;
  if (attendanceHolidayResult.error && !isMissingRelationError(attendanceHolidayResult.error, "attendance_holidays")) throw attendanceHolidayResult.error;
  if (isMissingColumnError(examResult.error, "cohort")) {
    examResult = await remoteStore.from("exams").select("id,name,week_number,start_at,end_at,target_tracks,is_published,score_release_mode,explanation_release_mode,created_at,updated_at").order("week_number", { ascending: false }).order("created_at", { ascending: false });
  }
  if (examResult.error && !isMissingRelationError(examResult.error, "exams")) throw examResult.error;
  if (examSectionResult.error && !isMissingRelationError(examSectionResult.error, "exam_sections")) throw examSectionResult.error;
  if (scopedGradeReads && !skipStudentGrades && !STUDENT_SCOPED_REFRESH_ENABLED) {
    [examAnswerResult, finalExamScoreResult] = await Promise.all([
      shouldLoadExamData ? loadExamAnswersFromRemote(examAnswerColumns, answerSectionIds) : Promise.resolve(examAnswerResult),
      loadStudentFinalScoresFromRemote(finalExamScoreColumns, studentResult.data || [], scopedStudentId),
    ]);
  }
  if (isMissingColumnError(examAnswerResult.error, "correct_answers")) {
    examAnswerResult = await loadExamAnswersFromRemote("id,exam_section_id,question_number,correct_answer,points,target_tracks", answerSectionIds);
  } else if (isMissingColumnError(examAnswerResult.error, "target_tracks")) {
    examAnswerResult = await loadExamAnswersFromRemote("id,exam_section_id,question_number,correct_answer,correct_answers,points", answerSectionIds);
  }
  if (isMissingColumnError(examAnswerResult.error, "target_tracks")) {
    examAnswerResult = await loadExamAnswersFromRemote("id,exam_section_id,question_number,correct_answer,points", answerSectionIds);
  }
  if (examAnswerResult.error && !isMissingRelationError(examAnswerResult.error, "exam_answers")) throw examAnswerResult.error;
  if (examSubmissionResult.error && !isMissingRelationError(examSubmissionResult.error, "exam_submissions")) throw examSubmissionResult.error;
  if ((APP_MODE === "teacher" || (APP_MODE === "student" && scopedStudentId)) && !examSubmissionResult.error) {
    const scopedSubmissionIds = (examSubmissionResult.data || [])
      .filter((submission) => APP_MODE === "teacher" || String(submission.student_id || "") === String(scopedStudentId))
      .map((submission) => submission.id)
      .filter(Boolean);
    submissionAnswerResult = await loadSubmissionAnswersBySubmissionIds(scopedSubmissionIds, submissionAnswerColumns);
  }
  if (submissionAnswerResult.error && !isMissingRelationError(submissionAnswerResult.error, "submission_answers")) throw submissionAnswerResult.error;
  if (examFileResult.error && !isMissingRelationError(examFileResult.error, "exam_files")) throw examFileResult.error;
  if (examSubjectSettingResult.error && !isMissingRelationError(examSubjectSettingResult.error, "exam_subject_settings")) throw examSubjectSettingResult.error;
  if (finalExamScoreResult.error && !isMissingRelationError(finalExamScoreResult.error, "final_exam_scores")) throw finalExamScoreResult.error;
  if (isMissingColumnError(fitnessScoreResult.error, "assessment_month")) {
    fitnessScoreResult = { data: [], error: null };
  }
  if (fitnessScoreResult.error && !isMissingRelationError(fitnessScoreResult.error, "fitness_scores")) throw fitnessScoreResult.error;
  if (studentRegistrationEventResult.error && !isMissingRelationError(studentRegistrationEventResult.error, "student_registration_events")) throw studentRegistrationEventResult.error;
  if (!gradesOnly && APP_MODE === "student" && loadedOutings.length) {
    const outingIds = loadedOutings.map((outing) => outing.id).filter(Boolean);
    const scopedPhotoResult = outingIds.length
      ? await remoteStore.from("outing_photos").select(photoColumns).in("outing_id", outingIds).order("uploaded_at", { ascending: true })
      : { data: [], error: null };
    if (
      isMissingColumnError(scopedPhotoResult.error, "photo_path") ||
      isMissingColumnError(scopedPhotoResult.error, "photo_url") ||
      isMissingColumnError(scopedPhotoResult.error, "thumbnail_path") ||
      isMissingColumnError(scopedPhotoResult.error, "thumbnail_url")
    ) {
      const fallbackPhotoColumns = "id,outing_id,photo_type,data_url,original_name,uploaded_at";
      const fallbackPhotoResult = outingIds.length
        ? await remoteStore.from("outing_photos").select(fallbackPhotoColumns).in("outing_id", outingIds).order("uploaded_at", { ascending: true })
        : { data: [], error: null };
      if (fallbackPhotoResult.error) throw fallbackPhotoResult.error;
      outingPhotos = fallbackPhotoResult.data || [];
    } else {
      if (scopedPhotoResult.error) throw scopedPhotoResult.error;
      outingPhotos = scopedPhotoResult.data || [];
    }
  }

  if (APP_MODE === "student" && String(state.settings.studentAuthId || "").trim() !== scopedStudentId) return;
  if (gradesOnly && hasActiveStudentExamDraft()) return;
  state.students = (studentResult.data || []).map((student) => {
    const mappedStudent = {
      id: student.id,
      name: student.name,
      className: student.class_name,
      studentCategory: normalizeStudentCategory(student.student_category),
      accountType: student.account_type === "teacher" ? "teacher" : "student",
      position: student.position || "",
      cohort: student.cohort == null ? "" : String(student.cohort),
      track: normalizeCoastGuardTrack(student.track),
      gender: student.gender || "",
      passwordHash: "",
      appRegisteredAt: student.app_registered_at || "",
      attendanceExcluded: student.attendance_excluded === true,
      fitnessExcluded: student.fitness_excluded === true,
      isActive: student.is_active !== false,
      rosterRemovedAt: student.roster_removed_at || "",
      createdAt: student.created_at,
    };
    mappedStudent.studentCategory = getStudentCategory(mappedStudent);
    if (!mappedStudent.cohort && mappedStudent.studentCategory !== "lecture") {
      mappedStudent.cohort = inferLegacyStudentCohort(mappedStudent.id);
    }
    mappedStudent.attendanceExcluded = mappedStudent.attendanceExcluded || mappedStudent.studentCategory !== "offline";
    return mappedStudent;
  }).filter((student) => APP_MODE !== "teacher" || student.accountType !== "teacher");
  if (!managerResult.error) state.managers = (managerResult.data || []).map(mapManagerFromRemote);
  if (APP_MODE === "teacher") {
    const apiManagers = await loadManagersFromTeacherApi();
    if (apiManagers) state.managers = apiManagers;
  }

  if (!gradesOnly) {
    const existingPhotos = new Map([...(state.outings || []), ...(state.deletedOutings || [])].map(row => [row.id, row.photos || []]));
    const mappedOutings = mapRemoteOutings(loadedOutings, outingPhotos).map(row => {
      if (!photoResult.skipped) return row;
      const photos = existingPhotos.get(row.id) || [];
      return { ...row, photos, returnedAt: row.returnedAt || (row.status === "returned" ? getReturnPhotoUploadedAt({ photos }) : "") };
    });
    if (APP_MODE === "teacher" && !photoResult.skipped) lastTeacherOutingSignature = teacherOutingRowsSignature(loadedOutings, outingPhotos);
    state.outings = mergePendingOutingPhotoDrafts(
      mappedOutings.filter((outing) => !outing.deletedAt),
      pendingPhotoDrafts
    );
    state.deletedOutings = mappedOutings.filter((outing) => outing.deletedAt);
    state.attendanceChecks = (attendanceResult.data || []).map(mapAttendanceCheckFromRemote);
    state.penalties = (penaltyResult.data || []).map(mapPenaltyFromRemote);
  }
  let loadedAppSettingsFromNotices = false;
  if (!noticeResult.error) {
    const remoteNotices = (noticeResult.data || []).map(mapNoticeFromRemote);
    loadedAppSettingsFromNotices = applyRemoteAppSettingsFromNotices(remoteNotices);
    state.notices = remoteNotices;
  }
  if (createLocalDevStoreUrl() || !loadedAppSettingsFromNotices) await loadAppSettingsFromApi();
  await migrateLocalSeatAssignmentsToRemoteIfNeeded(localSeatAssignments);
  state.notices = removeLegacySampleNotices(state.notices);
  if (!attendanceHolidayResult.error && !attendanceHolidayResult.skipped) applyRemoteAttendanceHolidays(attendanceHolidayResult.data, holidayRevisionAtLoad);
  if (!examResult.error && !examResult.skipped) state.exams = (examResult.data || []).map(mapExamFromRemote);
  if (!examSectionResult.error && !examSectionResult.skipped) state.examSections = (examSectionResult.data || []).map(mapExamSectionFromRemote);
  if (!examAnswerResult.error && !examAnswerResult.skipped) state.examAnswers = (examAnswerResult.data || []).map(mapExamAnswerFromRemote);
  const normalizedWeeklySectionScores = deferTeacherMenuData ? null : normalizeLoadedWeeklySectionScores();
  const preserveActiveExamState = hasActiveStudentExamDraft();
  let reconciledExamGrades = { submissions: [], answers: [] };
  if (!preserveActiveExamState) {
    if (!examSubmissionResult.error) state.examSubmissions = (examSubmissionResult.data || []).map(mapExamSubmissionFromRemote);
    if (!submissionAnswerResult.error && !submissionAnswerResult.skipped) state.submissionAnswers = (submissionAnswerResult.data || []).map(mapSubmissionAnswerFromRemote);
    if (!skipStudentGrades) mergeLocalSubmissionAnswersAfterRemoteLoad(localExamSubmissions, localSubmissionAnswers);
    if (!deferTeacherMenuData) reconciledExamGrades = reconcileLoadedExamSubmissionGrades();
  }
  if (!examFileResult.error && !examFileResult.skipped) state.examFiles = (examFileResult.data || []).map(mapExamFileFromRemote);
  if (!examSubjectSettingResult.error && !examSubjectSettingResult.skipped) state.examSubjectSettings = (examSubjectSettingResult.data || []).map(mapExamSubjectSettingFromRemote);
  if (!finalExamScoreResult.error && !finalExamScoreResult.skipped) state.finalExamScores = (finalExamScoreResult.data || []).map(mapFinalExamScoreFromRemote);
  if (!fitnessScoreResult.error) state.fitnessScores = (fitnessScoreResult.data || []).map(mapFitnessScoreFromRemote);
  if (!studentRegistrationEventResult.error && !studentRegistrationEventResult.skipped) state.studentRegistrationEvents = (studentRegistrationEventResult.data || []).map(mapStudentRegistrationEventFromRemote);
  if (!trackOptionResult.error) {
    const remoteTrackOptions = normalizeTrackOptionList((trackOptionResult.data || []).map((option) => option.label));
    if (remoteTrackOptions.length || !normalizeTrackOptionList(state.settings.trackOptions).length) {
      state.settings.trackOptions = remoteTrackOptions;
    }
  }
  if (APP_MODE === "teacher") await persistReconciledExamSubmissionGrades(reconciledExamGrades);
  if (APP_MODE === "teacher") await persistNormalizedWeeklySectionScores(normalizedWeeklySectionScores);
  if (shouldLoadExamData) {
    studentExamDataLastLoadedAt = Date.now();
    studentExamDataStudentId = scopedStudentId;
    studentGradeMetadataRevision = metadataRevision;
  } else if (skipStudentGrades) {
    studentExamDataLastLoadedAt = 0;
    studentExamDataStudentId = "";
    studentGradeMetadataRevision = null;
  }
}

async function saveStateToRemote() {
  const rosterRows = state.students
    .filter((student) => student.id && student.name && student.accountType !== "teacher" && student.isActive !== false)
    .map((student) => ({
      id: student.id,
      name: student.name,
      class_name: student.className || state.settings.className || "오프라인반",
      student_category: getStudentCategory(student),
      cohort: getStudentCohort(student) ? Number(getStudentCohort(student)) : null,
      track: normalizeCoastGuardTrack(student.track) || null,
      attendance_excluded: student.attendanceExcluded === true || getStudentCategory(student) !== "offline",
      fitness_excluded: student.fitnessExcluded === true,
      is_active: true,
      created_at: student.createdAt || new Date().toISOString(),
    }));
  // Category and cohort are managed through the authenticated teacher API.
  // Keep anonymous browser writes limited to the legacy roster columns.
  const clientRosterRows = rosterRows.map(({ student_category, cohort, ...row }) => row);

  if (clientRosterRows.length) {
    const { error } = await remoteStore
      .from("students")
      .upsert(clientRosterRows, { onConflict: "id", ignoreDuplicates: true });
    if (isMissingColumnError(error, "attendance_excluded") || isMissingColumnError(error, "fitness_excluded")) {
      const fallbackRows = clientRosterRows.map(({ attendance_excluded, fitness_excluded, ...row }) => row);
      const { error: fallbackError } = await remoteStore
        .from("students")
        .upsert(fallbackRows, { onConflict: "id", ignoreDuplicates: true });
      if (isExpectedProfileRewriteError(fallbackError)) {
        const fallbackRowsWithoutTrack = fallbackRows.map(({ track, ...row }) => row);
        const { error: finalError } = await remoteStore
          .from("students")
          .upsert(fallbackRowsWithoutTrack, { onConflict: "id", ignoreDuplicates: true });
        if (finalError) throw finalError;
      } else if (fallbackError) {
        throw fallbackError;
      }
    } else if (isExpectedProfileRewriteError(error)) {
      const fallbackRows = rosterRows.map(({ track, ...row }) => row);
      const { error: fallbackError } = await remoteStore
        .from("students")
        .upsert(fallbackRows, { onConflict: "id", ignoreDuplicates: true });
      if (fallbackError) throw fallbackError;
    } else if (error) {
      throw error;
    }
  }

  if (APP_MODE === "teacher") {
    for (const row of rosterRows) {
      const { error } = await remoteStore
        .from("students")
        .update({
          name: row.name,
          class_name: row.class_name,
          track: row.track,
          attendance_excluded: row.attendance_excluded,
          fitness_excluded: row.fitness_excluded,
        })
        .eq("id", row.id);
      if (isMissingColumnError(error, "attendance_excluded") || isMissingColumnError(error, "fitness_excluded")) {
        const { error: fallbackError } = await remoteStore
          .from("students")
          .update({
            name: row.name,
            class_name: row.class_name,
            track: row.track,
          })
          .eq("id", row.id);
        if (isExpectedProfileRewriteError(fallbackError)) continue;
        if (fallbackError) throw fallbackError;
        continue;
      }
      if (isExpectedProfileRewriteError(error)) continue;
      if (error) throw error;
    }
  }

  if (APP_MODE === "teacher") {
    const trackOptionRows = getCoastGuardTrackOptions().filter((label) => label !== "기타").map((label, index) => ({
      label,
      sort_order: index + 1,
      is_active: true,
      created_at: new Date().toISOString(),
    }));

    if (trackOptionRows.length) {
      const { error } = await remoteStore
        .from("track_options")
        .upsert(trackOptionRows, { onConflict: "label" });
      if (isMissingColumnError(error, "sort_order")) {
        const fallbackRows = trackOptionRows.map(({ sort_order, ...row }) => row);
        const { error: fallbackError } = await remoteStore
          .from("track_options")
          .upsert(fallbackRows, { onConflict: "label" });
        if (fallbackError && !isMissingRelationError(fallbackError, "track_options")) throw fallbackError;
      } else if (error && !isMissingRelationError(error, "track_options")) {
        throw error;
      }
    }

    await saveAppSettingsToRemote();

    const noticeRows = (state.notices || [])
      .filter((notice) => notice.id && String(notice.title || "").trim())
      .filter((notice) => String(notice.id) !== APP_SETTINGS_NOTICE_ID)
      .map((notice) => ({
        id: notice.id,
        title: String(notice.title || "").trim(),
        body: String(notice.body || "").trim(),
        target_audience: normalizeNoticeTargetAudience(notice.targetAudience),
        is_published: notice.isPublished !== false,
        created_at: notice.createdAt || new Date().toISOString(),
        updated_at: notice.updatedAt || new Date().toISOString(),
      }));

    if (noticeRows.length) {
      let { error } = await remoteStore
        .from("notices")
        .upsert(noticeRows, { onConflict: "id" });
      if (isMissingColumnError(error, "target_audience")) {
        const legacyNoticeRows = noticeRows.map(({ target_audience, ...row }) => row);
        ({ error } = await remoteStore.from("notices").upsert(legacyNoticeRows, { onConflict: "id" }));
      }
      if (error && !isMissingRelationError(error, "notices")) throw error;
    }

    // Holidays are saved explicitly by the attendance settings UI. Replaying a
    // browser snapshot here could restore an override another administrator removed.
    // Final scores are written only by explicit grade actions. A stale browser
    // snapshot must never replay scores during an unrelated administrator save.
  }

  await saveStudentRegistrationEventsToRemote();

  if (APP_MODE !== "student") {
    const registeredStudents = state.students
      .map((student) => {
        const profile = getStudentProfile(student.id) || {};
        return {
          ...student,
          initialTrack: profile.initialTrack || normalizeCoastGuardTrack(student.track || profile.track),
          track: normalizeCoastGuardTrack(student.track || profile.track),
          gender: student.gender || profile.gender || "",
          passwordHash: student.passwordHash || profile.passwordHash || "",
          deviceToken: student.deviceToken || profile.deviceToken || "",
          appRegisteredAt: student.appRegisteredAt || profile.authedAt || "",
        };
      })
      .filter((student) => student.passwordHash && student.deviceToken && student.appRegisteredAt);
    for (const student of registeredStudents) {
      const profileUpdate = {
        track: normalizeCoastGuardTrack(student.track) || null,
        gender: student.gender || null,
        password_hash: student.passwordHash,
        device_token: student.deviceToken || null,
        app_registered_at: student.appRegisteredAt,
      };
      const { error } = await remoteStore.from("students").update(profileUpdate).eq("id", student.id);
      if (isMissingColumnError(error, "device_token")) {
        delete profileUpdate.device_token;
        const { error: fallbackError } = await remoteStore.from("students").update(profileUpdate).eq("id", student.id);
        if (isExpectedProfileRewriteError(fallbackError)) continue;
        if (fallbackError) throw fallbackError;
        continue;
      }
      if (isExpectedProfileRewriteError(error)) continue;
      if (error) throw error;
    }
  }

  const activeOutings = state.outings.filter((outing) => !outing.deletedAt);
  const newRequestRows = activeOutings
    .filter((outing) => outing.status === "requested" && outing.decision === "pending")
    .map((outing) => ({
      id: outing.id,
      student_id: outing.studentId,
      student_name: outing.studentName,
      class_name: outing.className,
      reason: outing.reason,
      detail: outing.detail || null,
      expected_return: outing.expectedReturn || null,
      status: "requested",
      decision: "pending",
      receipt_note: outing.receiptNote || null,
      early_leave_reason: outing.earlyLeaveReason || null,
      created_at: outing.createdAt,
      verified_at: null,
      returned_at: null,
    }));

  if (newRequestRows.length) {
    const { error } = await remoteStore
      .from("outings")
      .upsert(newRequestRows, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw error;
  }

  const statusRows = activeOutings
    .filter((outing) => outing.decision !== "pending" || ["verified", "returned"].includes(outing.status) || outing.teacherMemo)
    .map((outing) => ({
      id: outing.id,
      status: outing.status,
      decision: outing.decision,
      approved_by: outing.approvedBy || null,
      approved_at: outing.approvedAt || null,
      approval_reason: outing.approvalReason || null,
      teacher_memo: outing.teacherMemo || null,
      receipt_note: outing.receiptNote || null,
      verified_at: outing.verifiedAt || null,
      returned_at: outing.returnedAt || null,
    }));

  for (const outing of statusRows) {
    const { error } = await remoteStore
      .from("outings")
      .update({
        status: outing.status,
        decision: outing.decision,
        approved_by: outing.approved_by,
        approved_at: outing.approved_at,
        approval_reason: outing.approval_reason,
        teacher_memo: outing.teacher_memo,
        receipt_note: outing.receipt_note,
        verified_at: outing.verified_at,
        returned_at: outing.returned_at,
      })
      .eq("id", outing.id);
    if (error) {
      if (
        isMissingColumnError(error, "approved_by") ||
        isMissingColumnError(error, "approved_at") ||
        isMissingColumnError(error, "approval_reason")
      ) {
        const { error: approvalFallbackError } = await remoteStore
          .from("outings")
          .update({
            status: outing.status,
            decision: outing.decision,
            teacher_memo: outing.teacher_memo,
            receipt_note: outing.receipt_note,
            verified_at: outing.verified_at,
            returned_at: outing.returned_at,
          })
          .eq("id", outing.id);
        if (!approvalFallbackError) continue;
      }
      const { error: fallbackError } = await remoteStore
        .from("outings")
        .update({
          status: outing.status,
          receipt_note: outing.receipt_note,
          verified_at: outing.verified_at,
          returned_at: outing.returned_at,
        })
        .eq("id", outing.id);
      if (fallbackError) throw fallbackError;
    }
  }

  const deletedRows = (state.deletedOutings || [])
    .filter((outing) => outing.id && outing.deletedAt)
    .map((outing) => ({
      id: outing.id,
      deleted_at: outing.deletedAt,
    }));

  for (const outing of deletedRows) {
    const { error } = await remoteStore
      .from("outings")
      .update({
        deleted_at: outing.deleted_at,
      })
      .eq("id", outing.id);
    if (error) throw error;
  }

  const photoRows = activeOutings.flatMap((outing) =>
    outing.photos.map((photo) => ({
      id: photo.id,
      outing_id: outing.id,
      photo_type: photo.type,
      data_url: photo.dataUrl || null,
      photo_path: photo.photoPath || null,
      photo_url: photo.photoUrl || null,
      thumbnail_path: photo.thumbnailPath || null,
      thumbnail_url: photo.thumbnailUrl || null,
      original_name: photo.name || null,
      uploaded_at: photo.uploadedAt,
    }))
  );

  if (photoRows.length) {
    const { error } = await remoteStore
      .from("outing_photos")
      .upsert(photoRows, { onConflict: "id", ignoreDuplicates: true });
    if (
      isMissingColumnError(error, "thumbnail_path") ||
      isMissingColumnError(error, "thumbnail_url")
    ) {
      const fallbackRows = photoRows.map(({ thumbnail_path, thumbnail_url, ...row }) => row);
      const { error: fallbackError } = await remoteStore
        .from("outing_photos")
        .upsert(fallbackRows, { onConflict: "id", ignoreDuplicates: true });
      if (fallbackError) throw fallbackError;
    } else if (error) throw error;
  }

  if (APP_MODE === "teacher") {
    const attendanceRows = (state.attendanceChecks || [])
      .filter((check) => check.id && check.studentId && check.photoPath)
      .map((check) => ({
        id: check.id,
        student_id: check.studentId,
        student_name: check.studentName,
        class_name: check.className || state.settings.className || "오프라인반",
        check_date: check.checkDate,
        status: check.status || "present",
        reason: check.reason || null,
        detail: check.detail || null,
        manager_name: check.managerName || null,
        photo_path: check.photoPath,
        photo_url: check.photoUrl || null,
        thumbnail_path: check.thumbnailPath || null,
        thumbnail_url: check.thumbnailUrl || null,
        arrival_photo_path: check.arrivalPhotoPath || null,
        arrival_photo_url: check.arrivalPhotoUrl || null,
        arrival_thumbnail_path: check.arrivalThumbnailPath || null,
        arrival_thumbnail_url: check.arrivalThumbnailUrl || null,
        arrival_original_name: check.arrivalOriginalName || null,
        arrived_at: check.arrivedAt || null,
        photo_data_url: null,
        original_name: check.originalName || null,
        created_at: check.createdAt,
      }));

    if (attendanceRows.length) {
      const { error } = await remoteStore
        .from("attendance_checks")
        .upsert(attendanceRows, { onConflict: "id", ignoreDuplicates: true });
      if (
        isMissingColumnError(error, "reason") ||
        isMissingColumnError(error, "detail") ||
        isMissingColumnError(error, "manager_name") ||
        isAttendanceManagerPermissionError(error)
      ) {
        const fallbackRows = attendanceRows.map((row) => stripAttendanceReasonColumnsFromRow(row, error));
        const { error: fallbackError } = await remoteStore
          .from("attendance_checks")
          .upsert(fallbackRows, { onConflict: "id", ignoreDuplicates: true });
        if (fallbackError && !isMissingRelationError(fallbackError, "attendance_checks")) throw fallbackError;
        return;
      }
      if (
        isMissingColumnError(error, "thumbnail_path") ||
        isMissingColumnError(error, "thumbnail_url")
      ) {
        const fallbackRows = attendanceRows.map(stripAttendanceThumbnailColumnsFromRow);
        const { error: fallbackError } = await remoteStore
          .from("attendance_checks")
          .upsert(fallbackRows, { onConflict: "id", ignoreDuplicates: true });
        if (fallbackError && !isMissingRelationError(fallbackError, "attendance_checks")) throw fallbackError;
        return;
      }
      if (
        isMissingColumnError(error, "arrival_photo_path") ||
        isMissingColumnError(error, "arrived_at")
      ) {
        const fallbackRows = attendanceRows.map(stripAttendanceArrivalColumnsFromRow);
        const { error: fallbackError } = await remoteStore
          .from("attendance_checks")
          .upsert(fallbackRows, { onConflict: "id", ignoreDuplicates: true });
        if (fallbackError && !isMissingRelationError(fallbackError, "attendance_checks")) throw fallbackError;
        return;
      }
      if (error && !isMissingRelationError(error, "attendance_checks")) throw error;
    }
  }

}

async function saveNewOutingRequestToRemote(outing) {
  if (!outing) throw new Error("outing_required");
  if (!remoteStore) {
    await loadSupabaseSdk();
    remoteStore = createRemoteStore();
  }
  if (!remoteStore) throw new Error("remote_store_unavailable");

  const { error } = await remoteStore
    .from("outings")
    .upsert({
      id: outing.id,
      student_id: outing.studentId,
      student_name: outing.studentName,
      class_name: outing.className,
      reason: outing.reason,
      detail: outing.detail || null,
      expected_return: outing.expectedReturn || null,
      status: "requested",
      decision: "pending",
      receipt_note: outing.receiptNote || null,
      early_leave_reason: outing.earlyLeaveReason || null,
      created_at: outing.createdAt,
      verified_at: null,
      returned_at: null,
    }, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw error;
  return true;
}

async function createEarlyLeaveRequest(student, reason) {
  if (!student?.id) throw new Error("student_required");
  const earlyLeaveReason = String(reason || "").trim();
  if (!earlyLeaveReason) throw new Error("early_leave_reason_required");
  if (getActiveOuting(student.id)) throw new Error("active_outing_exists");

  const outing = {
    id: createId(),
    studentId: student.id,
    studentName: student.name,
    className: student.className,
    reason: "조퇴",
    detail: "",
    expectedReturn: "",
    status: "requested",
    decision: "pending",
    teacherMemo: "",
    earlyLeaveReason,
    receiptNote: "",
    photos: [],
    createdAt: new Date().toISOString(),
    verifiedAt: null,
    returnedAt: null,
  };
  const savedDirectly = await saveNewOutingRequestToRemote(outing);
  state.outings = state.outings.filter((item) => item.id !== outing.id);
  state.deletedOutings = state.deletedOutings.filter((item) => item.id !== outing.id);
  state.outings.unshift(outing);
  saveState({ skipRemote: savedDirectly });
  return outing;
}

function stripAttendanceReasonColumnsFromRow(row, error = null) {
  const missingColumns = getUnavailableAttendanceColumns(error).filter((column) =>
    ["reason", "detail", "manager_name"].includes(column)
  );
  const columns = missingColumns.length ? missingColumns : ["reason", "detail", "manager_name"];
  const next = { ...row };
  columns.forEach((column) => {
    delete next[column];
  });
  return next;
}

function getUnavailableAttendanceColumns(error) {
  const columns = getMissingAttendanceColumns(error);
  if (isAttendanceManagerPermissionError(error) && !columns.includes("manager_name")) {
    columns.push("manager_name");
  }
  return columns;
}

function getMissingAttendanceColumns(error) {
  const knownColumns = [
    "reason",
    "detail",
    "manager_name",
    "thumbnail_path",
    "thumbnail_url",
    "arrival_photo_path",
    "arrival_photo_url",
    "arrival_thumbnail_path",
    "arrival_thumbnail_url",
    "arrival_original_name",
    "arrived_at",
  ];
  return knownColumns.filter((column) => isMissingColumnError(error, column));
}

function stripAttendanceThumbnailColumnsFromRow(row) {
  const { thumbnail_path, thumbnail_url, ...rest } = row;
  return rest;
}

function stripAttendanceArrivalColumnsFromRow(row) {
  const {
    arrival_photo_path,
    arrival_photo_url,
    arrival_thumbnail_path,
    arrival_thumbnail_url,
    arrival_original_name,
    arrived_at,
    ...rest
  } = row;
  return rest;
}

function isMissingColumnError(error, columnName) {
  if (!error) return false;
  const text = [error.message, error.details, error.hint, error.code].filter(Boolean).join(" ").toLowerCase();
  return text.includes(columnName.toLowerCase()) && (text.includes("column") || text.includes("schema cache"));
}

function isAttendanceManagerPermissionError(error) {
  if (!error) return false;
  const text = [error.message, error.details, error.hint, error.code].filter(Boolean).join(" ").toLowerCase();
  return (
    text.includes("42501") &&
    text.includes("permission denied") &&
    text.includes("attendance_checks")
  );
}

function isExpectedProfileRewriteError(error) {
  if (!error) return false;
  const text = [error.message, error.details, error.hint, error.code].filter(Boolean).join(" ").toLowerCase();
  return text.includes("42501") || text.includes("row-level security") || text.includes("violates row-level security");
}

function isMissingRelationError(error, relationName) {
  if (!error) return false;
  const text = [error.message, error.details, error.hint, error.code].filter(Boolean).join(" ").toLowerCase();
  return text.includes(String(relationName).toLowerCase()) && (text.includes("relation") || text.includes("table") || text.includes("schema cache"));
}

function renderOutingList(outings, options = {}) {
  return el(
    "div",
    { className: "grid" },
    outings.map((outing) => outingCard(outing, options))
  );
}

function renderOutingGroupsByDate(outings, options = {}) {
  const groups = outings.reduce((acc, outing) => {
    const key = formatDateKey(outing.createdAt);
    if (!acc.has(key)) acc.set(key, []);
    acc.get(key).push(outing);
    return acc;
  }, new Map());

  return el(
    "div",
    { className: "date-groups" },
    [...groups.entries()].map(([date, items]) =>
      el("section", { className: "date-group" }, [
        el("div", { className: "date-heading" }, [
          el("h3", {}, date),
          el("span", {}, String(items.length) + "건"),
        ]),
        renderOutingList(items, options),
      ])
    )
  );
}

function outingCard(outing, options = {}) {
  const nodes = [
    el("div", { className: "outing-head" }, [
      el("div", {}, [
        el("h3", {}, String(outing.studentName) + " (" + String(outing.studentId) + ")"),
        el("div", { className: "outing-meta-list" }, [
          metaChip("반", outing.className),
          metaChip("사유", outing.reason),
          metaChip("신청", formatTime(outing.createdAt)),
          metaChip("예상 복귀", formatExpectedReturn(outing.expectedReturn)),
          outing.verifiedAt ? metaChip("인증", formatTime(outing.verifiedAt)) : null,
          getOutingReturnedAt(outing) ? metaChip("복귀", formatTime(getOutingReturnedAt(outing))) : null,
        ]),
      ]),
      statusBadge(outing),
    ]),
  ];

  nodes.push(outingDataTable(outing, options));

  if (outing.photos.length) {
    nodes.push(
      el(
        "div",
        { className: "photo-grid" },
        outing.photos.map((photo) => {
          const thumbnailSrc = getOutingThumbnailSrc(photo);
          return el("div", { className: "photo-thumb" }, [
            button("", "photo-thumb-button", "button", async () => openLoadedOutingPhotoModal(photo), [
              thumbnailSrc
                ? el("img", { src: thumbnailSrc, alt: photo.type || "인증 사진", loading: "lazy" })
                : el("span", { className: "photo-placeholder" }, "사진 보기"),
            ]),
            el("span", {}, photo.type),
            el("time", { dateTime: photo.uploadedAt || "" }, formatTime(photo.uploadedAt)),
          ]);
        })
      )
    );
  }

  if (options.teacher) {
    const canDecide = outing.decision === "pending" && outing.status !== "returned";
    nodes.push(
      el("div", { className: "action-row" }, [
        canDecide ? button("승인", "btn secondary", "button", () => decideOuting(outing.id, "approved")) : null,
        canDecide ? button("반려", "btn danger", "button", () => decideOuting(outing.id, "rejected")) : null,
        button("메모", "icon-btn", "button", () => {
          const memo = prompt("교사용 메모", outing.teacherMemo || "");
          if (memo === null) return;
          outing.teacherMemo = memo;
          saveState();
          render();
        }),
        button("삭제", "icon-btn danger", "button", () => deleteOuting(outing.id)),
      ])
    );
    if (outing.teacherMemo) nodes.push(el("p", { className: "subtle" }, "교사용 메모: " + outing.teacherMemo));
  }

  if (options.trash) {
    nodes.push(
      el("div", { className: "action-row" }, [
        button("복구", "btn secondary", "button", () => restoreOuting(outing.id)),
      ])
    );
  }

  return el("article", { className: "outing-card" }, nodes);
}

function outingDataTable(outing, options = {}) {
  const rows = [
    ["상세 사유", outing.detail || "-"],
    options.hideDecision ? null : ["교사 판단", decisionText(outing.decision)],
    ["복귀 상태", outing.status === "returned" ? "복귀 완료" : "복귀 전"],
    ["사진 인증", outing.photos.length ? String(outing.photos.length) + "장 업로드" : "미제출"],
    outing.earlyLeaveReason ? ["조퇴 사유", outing.earlyLeaveReason] : null,
  ].filter(Boolean);

  return el("table", { className: "outing-data-table" }, [
    el(
      "tbody",
      {},
      rows.map(([label, value]) =>
        el("tr", {}, [
          el("th", {}, label),
          el("td", {}, value),
        ])
      )
    ),
  ]);
}
function detailItem(label, value) {
  return el("div", { className: "detail-item" }, [el("span", {}, label), el("strong", {}, value)]);
}

function metaChip(label, value) {
  return el("span", { className: "meta-chip" }, [el("em", {}, label), String(value || "-")]);
}

async function decideOuting(id, decision, options = {}) {
  const outing = state.outings.find((item) => item.id === id);
  if (!outing) return;
  const previous = {
    decision: outing.decision,
    status: outing.status,
    returnedAt: outing.returnedAt,
    approvedBy: outing.approvedBy,
    approvedAt: outing.approvedAt,
    approvalReason: outing.approvalReason,
  };
  outing.decision = decision;
  if (decision === "approved") {
    outing.approvedBy = String(options.approvalManagerName || options.approvedBy || teacherAuth.user?.username || "").trim();
    outing.approvedAt = options.approvedAt || new Date().toISOString();
    outing.approvalReason = String(options.approvalReason || "").trim();
  } else {
    outing.approvedBy = "";
    outing.approvedAt = "";
    outing.approvalReason = "";
  }
  if (decision === "approved" && !outing.earlyLeaveReason) {
    outing.status = "returned";
    outing.returnedAt = outing.returnedAt || new Date().toISOString();
  }
  saveState({ skipRemote: true });
  render();
  try {
    await updateOutingDecisionToRemote(outing);
    notify(decision === "approved" && !outing.earlyLeaveReason ? "정상 복귀 처리했습니다." : decision === "approved" ? "승인 처리했습니다." : "반려 처리했습니다.");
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
    notify(decision === "approved" && !outing.earlyLeaveReason ? "정상 복귀 저장 중 오류가 발생했습니다." : decision === "approved" ? "승인 저장 중 오류가 발생했습니다." : "반려 저장 중 오류가 발생했습니다.");
    if (options.throwOnError) throw error;
  }
}

function collectStudentPendingOutingPhotoDrafts(scopedStudentId = "") {
  if (APP_MODE !== "student") return [];
  const studentId = String(scopedStudentId || state.settings.lastStudentId || "").trim();
  if (!studentId) return [];
  return (state.outings || [])
    .filter((outing) => String(outing.studentId || "").trim() === studentId)
    .filter((outing) => outing.status !== "returned" && !outing.deletedAt)
    .map((outing) => ({
      ...outing,
      photos: (outing.photos || [])
        .filter(hasPersistedOutingPhotoSource)
        .map((photo) => ({ ...photo })),
    }))
    .filter((outing) => outing.id && outing.photos.length);
}

function mapRemoteOutings(remoteOutings = [], remotePhotos = []) {
  const existingPhotosById = new Map(
    [...(state.outings || []), ...(state.deletedOutings || [])]
      .flatMap((outing) => outing.photos || [])
      .filter((photo) => photo?.id)
      .map((photo) => [photo.id, photo])
  );
  const photosByOutingId = new Map();
  remotePhotos.forEach((photo) => {
    const mappedPhoto = mapRemoteOutingPhoto(photo, existingPhotosById.get(photo.id));
    if (!photosByOutingId.has(photo.outing_id)) photosByOutingId.set(photo.outing_id, []);
    photosByOutingId.get(photo.outing_id).push(mappedPhoto);
  });

  return remoteOutings.map((outing) => {
    const photos = normalizeOutingPhotosByType(photosByOutingId.get(outing.id) || []);
    const returnPhotoUploadedAt = getReturnPhotoUploadedAt({ photos });
    return {
      id: outing.id,
      studentId: outing.student_id,
      studentName: getCanonicalStudentName(outing.student_id, outing.student_name || ""),
      className: outing.class_name || "",
      reason: outing.reason,
      detail: outing.detail || "",
      expectedReturn: outing.expected_return || "",
      status: outing.status,
      decision: outing.decision,
      approvedBy: outing.approved_by || "",
      approvedAt: outing.approved_at || "",
      approvalReason: outing.approval_reason || "",
      teacherMemo: "",
      earlyLeaveReason: outing.early_leave_reason || "",
      receiptNote: outing.receipt_note || "",
      photos,
      createdAt: outing.created_at,
      verifiedAt: outing.verified_at,
      returnedAt: outing.returned_at || (outing.status === "returned" ? returnPhotoUploadedAt : ""),
      deletedAt: outing.deleted_at || "",
    };
  });
}

function mapRemoteOutingPhoto(photo, existingPhoto = null) {
  const existing = existingPhoto || {};
  return {
    id: photo.id,
    type: photo.photo_type,
    name: photo.original_name || "",
    dataUrl: photo.data_url || existing.dataUrl || "",
    photoPath: photo.photo_path || existing.photoPath || "",
    photoUrl: photo.photo_url || existing.photoUrl || "",
    thumbnailPath: photo.thumbnail_path || existing.thumbnailPath || "",
    thumbnailUrl: photo.thumbnail_url || existing.thumbnailUrl || "",
    uploadedAt: photo.uploaded_at,
  };
}

function mergePendingOutingPhotoDrafts(outings, drafts) {
  if (!drafts.length) return outings;
  const draftsByOutingId = new Map(drafts.map((draft) => [draft.id, draft]));
  return outings.map((outing) => {
    const draft = draftsByOutingId.get(outing.id);
    if (!draft || outing.status === "returned" || outing.deletedAt) return outing;
    const photos = [...(outing.photos || [])];
    draft.photos.forEach((draftPhoto) => {
      if (!hasPersistedOutingPhotoSource(draftPhoto)) return;
      const existingIndex = photos.findIndex((photo) => photo.id === draftPhoto.id || photo.type === draftPhoto.type);
      if (existingIndex === -1) photos.push(draftPhoto);
      else if (!hasPersistedOutingPhotoSource(photos[existingIndex])) photos[existingIndex] = draftPhoto;
    });
    return { ...outing, photos: normalizeOutingPhotosByType(photos) };
  });
}

function hasPersistedOutingPhotoSource(photo) {
  return Boolean(photo?.photoPath || photo?.photoUrl || photo?.thumbnailPath || photo?.thumbnailUrl || photo?.dataUrl);
}

async function updateOutingDecisionToRemote(outing) {
  if (!remoteStore) {
    await loadSupabaseSdk();
    remoteStore = createRemoteStore();
  }
  if (!remoteStore) return;
  const { error } = await remoteStore
    .from("outings")
    .update({
      decision: outing.decision,
      status: outing.status,
      returned_at: outing.returnedAt || null,
      approved_by: outing.approvedBy || null,
      approved_at: outing.approvedAt || null,
      approval_reason: outing.approvalReason || null,
    })
    .eq("id", outing.id);
  if (
    isMissingColumnError(error, "approved_by") ||
    isMissingColumnError(error, "approved_at") ||
    isMissingColumnError(error, "approval_reason")
  ) {
    const { error: fallbackError } = await remoteStore
      .from("outings")
      .update({
        decision: outing.decision,
        status: outing.status,
        returned_at: outing.returnedAt || null,
      })
      .eq("id", outing.id);
    if (fallbackError) throw fallbackError;
    return;
  }
  if (error) throw error;
}

async function deleteOuting(id) {
  const outing = state.outings.find((item) => item.id === id);
  if (!outing) return;
  if (!confirm(String(outing.studentName) + " 학생의 외출 신청 기록을 삭제할까요?")) return;

  const deletedAt = new Date().toISOString();
  if (remoteStore) {
    try {
      await updateRemoteOutingDeletedAt(id, deletedAt);
    } catch (error) {
      console.error(error);
      notify("외출 신청 기록을 삭제하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }
  }

  outing.deletedAt = deletedAt;
  state.outings = state.outings.filter((item) => item.id !== id);
  state.deletedOutings = [outing, ...(state.deletedOutings || [])];
  saveState({ skipRemote: true });
  render();
  notify("외출 신청 기록을 삭제 내역으로 이동했습니다.");
}

async function restoreOuting(id) {
  const outing = (state.deletedOutings || []).find((item) => item.id === id);
  if (!outing) return;
  if (remoteStore) {
    try {
      await updateRemoteOutingDeletedAt(id, null);
    } catch (error) {
      console.error(error);
      notify("외출 신청 기록을 복구하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }
  }

  outing.deletedAt = "";
  state.deletedOutings = (state.deletedOutings || []).filter((item) => item.id !== id);
  state.outings = [outing, ...state.outings].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  saveState({ skipRemote: true });
  render();
  notify("외출 신청 기록을 복구했습니다.");
}

async function updateRemoteOutingDeletedAt(id, deletedAt) {
  const { error } = await remoteStore
    .from("outings")
    .update({ deleted_at: deletedAt })
    .eq("id", id);
  if (error) throw error;
}
function stat(label, value, unit = "", options = {}) {
  const valueNode = [String(value), unit ? el("small", {}, unit) : null].filter(Boolean);
  return el("div", { className: ("stat " + (options.className || "")).trim() }, [
    el("span", {}, label),
    options.onClick
      ? el("button", { className: "stat-action", type: "button", onClick: options.onClick }, valueNode)
      : el("strong", {}, valueNode),
  ]);
}

function countOutingStudents(outings) {
  return new Set(
    outings
      .map((outing) => String(outing.studentId || "").trim())
      .filter(Boolean)
  ).size;
}

function getStudentCohort(student) {
  if (getStudentCategory(student) === "lecture") return "";
  const explicitCohort = String(student?.cohort ?? "").trim();
  if (/^\d{1,2}$/.test(explicitCohort)) return explicitCohort;
  return inferLegacyStudentCohort(student?.id);
}

function inferLegacyStudentCohort(studentId) {
  const id = String(studentId || "").trim();
  if (!/^\d{4,5}$/.test(id)) return "";
  return id.slice(0, -3);
}

function normalizeStudentCategory(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return STUDENT_CATEGORY_VALUES.has(normalized) ? normalized : "";
}

function getStudentCategory(student) {
  const explicitCategory = normalizeStudentCategory(student?.studentCategory || student?.student_category);
  if (explicitCategory) return explicitCategory;
  const id = String(student?.id || "").trim();
  if (id.startsWith("2") || /^9\d{5}$/.test(id)) return "lecture";
  if (isOnlineClassName(student?.className || student?.class_name)) return "online_managed";
  return "offline";
}

function getStudentCategoryLabel(studentOrCategory) {
  const category = typeof studentOrCategory === "string"
    ? normalizeStudentCategory(studentOrCategory)
    : getStudentCategory(studentOrCategory);
  return STUDENT_CATEGORY_OPTIONS.find((option) => option.value === category)?.label || "오프라인 학생";
}

function studentHasStudyCafeAccess(student) {
  return ["online_managed", "lecture"].includes(getStudentCategory(student));
}

function getStudentCohortStats() {
  const counts = new Map(PRE_REGISTERED_STUDENT_COHORTS.map((cohort) => [cohort, 0]));
  state.students.forEach((student) => {
    const cohort = getStudentCohort(student);
    const key = getStudentCategory(student) === "lecture" ? "lecture" : cohort || "미분류";
    counts.set(key, (counts.get(key) || 0) + 1);
  });

  return [...counts.entries()]
    .sort(([a], [b]) => {
      if (a === "lecture") return 1;
      if (b === "lecture") return -1;
      if (a === "미분류") return 1;
      if (b === "미분류") return -1;
      return Number(a) - Number(b);
    })
    .map(([cohort, count]) => ({
      value: cohort,
      label: cohort === "lecture" ? "수강생" : cohort === "미분류" ? cohort : cohort + "기",
      count,
    }));
}

function selectedStudentCohortCount() {
  const cohorts = getStudentCohortStats();
  if (!cohorts.length) {
    selectedStudentCohort = DEFAULT_STUDENT_COHORT;
    return { value: DEFAULT_STUDENT_COHORT, label: "선택 기수", count: 0 };
  }
  if (!cohorts.some((cohort) => cohort.value === selectedStudentCohort)) selectedStudentCohort = getDefaultStudentCohortValue(cohorts);
  return cohorts.find((cohort) => cohort.value === selectedStudentCohort) || cohorts[0];
}

function getDefaultStudentCohortValue(cohorts = []) {
  return cohorts.find((cohort) => cohort.value === DEFAULT_STUDENT_COHORT)?.value || cohorts[0]?.value || DEFAULT_STUDENT_COHORT;
}

function getCurrentStudentCohort() {
  const selected = selectedStudentCohortCount();
  return String(selected.value || selectedStudentCohort || DEFAULT_STUDENT_COHORT).trim();
}

function statGroup(titleText, stats) {
  return el("section", { className: "stat-group" }, [
    el("h2", {}, titleText),
    el("div", { className: "grid stats" }, stats),
  ]);
}

function getStudentClassTypeStats(cohort = selectedStudentCohort, roster = state.students) {
  const students = roster.filter((student) =>
    cohort === "lecture"
      ? getStudentCategory(student) === "lecture"
      : getStudentCohort(student) === cohort
  );
  const online = students.filter((student) => getStudentCategory(student) === "online_managed").length;
  return {
    total: students.length,
    offline: students.filter((student) => getStudentCategory(student) === "offline").length,
    online,
    lecture: students.filter((student) => getStudentCategory(student) === "lecture").length,
  };
}

function isStudentRemovedFromRoster(student) {
  return student.isActive === false && Boolean(student.rosterRemovedAt);
}

function studentCountStatGroup(roster = state.students.filter((student) => !isStudentRemovedFromRoster(student))) {
  const cohorts = getStudentCohortStats();
  const selected = selectedStudentCohortCount();
  const classTypeStats = getStudentClassTypeStats(selected.value, roster);
  const selectNode = el("select", { className: "cohort-select", ariaLabel: "등록 학생 기수 선택" }, [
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
      stat(selected.label + " 전체", classTypeStats.total, "명"),
      stat("오프라인 학생", classTypeStats.offline, "명"),
      stat("온라인 관리반", classTypeStats.online, "명"),
      stat("수강생", classTypeStats.lecture, "명"),
    ]),
  ]);
}

function panel(heading, children, id = "") {
  const props = id ? { className: "panel", id } : { className: "panel" };
  return el("section", props, [el("h2", {}, heading), ...children]);
}

function linkBox(label, url) {
  return el("div", { className: "outing-card" }, [
    el("h3", {}, label),
    el("p", { className: "subtle" }, url),
    button("주소 복사", "btn secondary", "button", async () => {
      await copyText(url);
      notify("주소를 복사했습니다.");
    }),
  ]);
}

function field(label, control, extraClass = "", hint = "") {
  const nodes = [el("span", {}, label)];
  if (hint) nodes.push(el("small", { className: "field-hint" }, hint));
  nodes.push(control);
  return el("label", { className: ("field " + extraClass).trim() }, nodes);
}

function input(name, type, placeholder, value = "") {
  return el("input", { name, type, placeholder, value, autocomplete: "off" });
}

function fileInput(name) {
  return el("input", { name, type: "file", accept: "image/*", capture: "environment" });
}

function textarea(name, placeholder) {
  return el("textarea", { name, placeholder });
}

function select(name, options) {
  return el(
    "select",
    { name },
    options.map((option) => el("option", { value: option }, option))
  );
}

function button(text, className, type = "submit", onClick, children = null) {
  const node = el("button", { className, type }, children || text);
  if (onClick) node.addEventListener("click", onClick);
  return node;
}

function table(headers, rows) {
  labelTableRows(headers, rows);
  return el("div", { className: "table-wrap" }, [
    el("table", { className: "responsive-table" }, [
      el("thead", {}, [el("tr", {}, headers.map((header) => el("th", {}, header)))]),
      el("tbody", {}, rows),
    ]),
  ]);
}

function labelTableRows(headers, rows) {
  rows.forEach((row) => {
    if (!row?.children) return;
    [...row.children].forEach((cell, index) => {
      if (!cell.dataset.label && headers[index]) cell.dataset.label = headers[index];
    });
  });
  return rows;
}

function statusBadge(outing) {
  if (outing.decision === "rejected") return el("span", { className: "badge rejected" }, "반려");
  if (outing.status === "returned") return el("span", { className: "badge returned" }, "복귀 완료");
  if (outing.decision === "approved") return el("span", { className: "badge approved" }, "승인");
  const labels = {
    requested: "신청 대기",
    verified: "인증 제출",
    returned: "복귀 완료",
  };
  return el("span", { className: "badge " + outing.status }, labels[outing.status] || "신청 대기");
}

function decisionText(decision) {
  if (decision === "approved") return "승인";
  if (decision === "rejected") return "반려";
  return "대기";
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function findStudent(id) {
  return state.students.find((student) => student.id === String(id).trim());
}

function getCanonicalStudentName(studentId, fallback = "") {
  return findStudent(studentId)?.name || fallback || "";
}

function addStudentRegistrationEvent(student, eventType, options = {}) {
  if (!student?.id) return null;
  const event = {
    id: options.id || createId(),
    studentId: String(student.id),
    studentName: student.name || "",
    eventType,
    deviceToken: options.deviceToken || student.deviceToken || "",
    reason: String(options.reason || "").trim(),
    actor: options.actor || "",
    clientDisplayMode: options.clientDisplayMode || "",
    clientUserAgent: options.clientUserAgent || "",
    createdAt: options.createdAt || new Date().toISOString(),
  };
  state.studentRegistrationEvents = [event, ...(state.studentRegistrationEvents || [])];
  return event;
}

function getStudentRegistrationEvents(studentId) {
  const id = String(studentId || "").trim();
  return (state.studentRegistrationEvents || [])
    .filter((event) => String(event.studentId) === id)
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

function isOnlineClassName(className) {
  return String(className || "").includes("온라인");
}

function isAttendanceExcludedStudent(student) {
  return student?.attendanceExcluded === true || getStudentCategory(student) !== "offline";
}

function isFitnessExcludedStudent(student) {
  return student?.fitnessExcluded === true;
}

function isActiveOuting(outing) {
  return outing?.status !== "returned"
    && outing?.decision !== "approved"
    && outing?.decision !== "rejected";
}

function isTodayEarlyLeave(outing) {
  return Boolean(outing?.earlyLeaveReason)
    && outing?.decision !== "rejected"
    && isToday(outing?.createdAt);
}

function getActiveOuting(studentId) {
  return state.outings.find(
    (outing) =>
      outing.studentId === String(studentId).trim() &&
      isActiveOuting(outing)
  );
}

function getLatestOuting(studentId) {
  return state.outings.find((outing) => outing.studentId === String(studentId).trim());
}

function mapAttendanceCheckFromRemote(check) {
  return {
    id: check.id,
    studentId: check.student_id,
    studentName: getCanonicalStudentName(check.student_id, check.student_name || ""),
    className: check.class_name || "",
    checkDate: check.check_date,
    status: check.status || "present",
    reason: check.reason || "",
    detail: check.detail || "",
    managerName: check.manager_name || "",
    photoPath: check.photo_path || "",
    photoUrl: check.photo_url || "",
    thumbnailPath: check.thumbnail_path || "",
    thumbnailUrl: check.thumbnail_url || "",
    arrivalPhotoPath: check.arrival_photo_path || "",
    arrivalPhotoUrl: check.arrival_photo_url || "",
    arrivalThumbnailPath: check.arrival_thumbnail_path || "",
    arrivalThumbnailUrl: check.arrival_thumbnail_url || "",
    arrivalOriginalName: check.arrival_original_name || "",
    arrivedAt: check.arrived_at || "",
    photoDataUrl: check.photo_data_url || "",
    originalName: check.original_name || "",
    createdAt: check.created_at,
  };
}

function mapPenaltyFromRemote(penalty) {
  return {
    id: penalty.id,
    studentId: penalty.student_id,
    studentName: getCanonicalStudentName(penalty.student_id, penalty.student_name || ""),
    className: penalty.class_name || "",
    points: Number(penalty.points) || 0,
    reason: penalty.reason || "",
    managerName: penalty.manager_name || "",
    createdAt: penalty.created_at,
    deletedAt: penalty.deleted_at || "",
    deletedBy: penalty.deleted_by || "",
  };
}

function mapAttendanceHolidayFromRemote(holiday) {
  return {
    dateKey: holiday.date_key,
    note: holiday.note || "",
    createdAt: holiday.created_at || "",
    updatedAt: holiday.updated_at || "",
  };
}

function mapExamFromRemote(exam) {
  return {
    id: exam.id,
    name: exam.name || "",
    cohort: String(exam.cohort || ""),
    weekNumber: Number(exam.week_number) || 1,
    startAt: exam.start_at || "",
    endAt: exam.end_at || "",
    targetTracks: Array.isArray(exam.target_tracks) ? exam.target_tracks.map(normalizeCoastGuardTrack).filter(Boolean) : [],
    isPublished: exam.is_published === true,
    scoreReleaseMode: exam.score_release_mode || "after_all_submitted",
    explanationReleaseMode: exam.explanation_release_mode || "after_all_submitted",
    createdAt: exam.created_at || "",
    updatedAt: exam.updated_at || exam.created_at || "",
  };
}

function mapExamSectionFromRemote(section) {
  return {
    id: section.id,
    examId: section.exam_id,
    track: normalizeCoastGuardTrack(section.track),
    subject: section.subject || "",
    questionCount: Number(section.question_count) || 20,
    totalScore: Number(section.total_score) || 100,
    isActive: section.is_active !== false,
    createdAt: section.created_at || "",
  };
}

function normalizeExamAnswerChoice(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) && value >= 1 && value <= 4 ? value : null;
  const text = String(value).trim().normalize("NFKC");
  if (!text) return null;
  const match = text.match(/[1-4]/);
  return match ? Number(match[0]) : null;
}

function getExamAnswerPointValue(answer, fallback = 5) {
  if (!answer || answer.points === null || answer.points === undefined || answer.points === "") return fallback;
  const value = Number(answer.points);
  return Number.isFinite(value) ? value : fallback;
}

function getWeeklySectionQuestionPointValue(section, fallback = 5) {
  const questionCount = Number(section?.questionCount) || 0;
  const totalScore = Number(section?.totalScore) || 0;
  if (!questionCount || !totalScore) return fallback;
  const value = totalScore / questionCount;
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) / 1000 : fallback;
}

function normalizeExamCorrectAnswers(value) {
  const source = Array.isArray(value) ? value : [value];
  const choices = [];
  source.forEach((item) => {
    if (item === null || item === undefined || item === "") return;
    const matches = String(item).trim().normalize("NFKC").match(/[1-4]/g) || [];
    matches.forEach((match) => {
      const choice = Number(match);
      if (!choices.includes(choice)) choices.push(choice);
    });
  });
  return choices.sort((a, b) => a - b);
}

function getExamCorrectAnswers(answer) {
  if (!answer) return [];
  const multipleAnswers = normalizeExamCorrectAnswers(answer.correctAnswers ?? answer.correct_answers);
  return multipleAnswers.length ? multipleAnswers : normalizeExamCorrectAnswers(answer.correctAnswer ?? answer.correct_answer);
}

function hasExamCorrectAnswer(answer) {
  return getExamCorrectAnswers(answer).length > 0;
}

function isExamAnswerCorrect(selectedAnswer, answer) {
  const selected = normalizeExamAnswerChoice(selectedAnswer);
  return Boolean(selected && getExamCorrectAnswers(answer).includes(selected));
}

function getWeeklySectionExpectedTotalScore(section) {
  return Number(getWeeklySubjectDefaultSpec(section?.subject).totalScore) || 100;
}

function getWeeklyAnswerPointValue(answer, section = null, fallback = 5) {
  return getExamAnswerPointValue(answer, getWeeklySectionQuestionPointValue(section, fallback));
}

function shouldScaleWeeklyVisibleAnswerPoints(answers = [], section = null) {
  const visibleCount = Array.isArray(answers) ? answers.length : 0;
  const questionCount = Number(section?.questionCount) || 0;
  const totalScore = Number(section?.totalScore) || 0;
  return Boolean(
    visibleCount &&
    totalScore &&
    isWeeklyQuestionTrackScopedSubject(section?.subject) &&
    (!questionCount || visibleCount !== questionCount)
  );
}

function getWeeklyVisibleAnswerPointValue(answer, section = null, visibleAnswers = [], fallback = 5) {
  if (shouldScaleWeeklyVisibleAnswerPoints(visibleAnswers, section)) {
    const value = Number(section.totalScore) / visibleAnswers.length;
    return Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) / 1000 : fallback;
  }
  return getWeeklyAnswerPointValue(answer, section, fallback);
}

function sumWeeklyAnswerPoints(answers = [], section = null) {
  if (shouldScaleWeeklyVisibleAnswerPoints(answers, section)) {
    return Math.round((Number(section.totalScore) || 0) * 10) / 10;
  }
  return Math.round((answers || []).reduce((sum, answer) => sum + getWeeklyAnswerPointValue(answer, section), 0) * 10) / 10;
}

function normalizeLoadedWeeklySectionScores() {
  const changedSections = [];
  const changedAnswers = [];
  const sections = Array.isArray(state.examSections) ? state.examSections : [];
  const answers = Array.isArray(state.examAnswers) ? state.examAnswers : [];
  sections.forEach((section) => {
    const questionCount = Number(section.questionCount) || 0;
    if (!questionCount) return;
    const expectedTotalScore = getWeeklySectionExpectedTotalScore(section);
    if (!expectedTotalScore) return;
    if (Number(section.totalScore) !== expectedTotalScore) {
      section.totalScore = expectedTotalScore;
      changedSections.push(section);
    }
    const pointValue = getWeeklySectionQuestionPointValue(section);
    answers
      .filter((answer) => answer.examSectionId === section.id)
      .filter((answer) => Number(answer.questionNumber) > 0 && Number(answer.questionNumber) <= questionCount)
      .forEach((answer) => {
        if (Number(answer.points) === pointValue) return;
        answer.points = pointValue;
        changedAnswers.push(answer);
      });
  });
  return { sections: changedSections, answers: changedAnswers };
}

function mapExamAnswerFromRemote(answer) {
  const correctAnswers = normalizeExamCorrectAnswers(answer.correct_answers);
  const normalizedCorrectAnswers = correctAnswers.length
    ? correctAnswers
    : normalizeExamCorrectAnswers(answer.correct_answer);
  return {
    id: answer.id,
    examSectionId: answer.exam_section_id,
    questionNumber: Number(answer.question_number) || 0,
    correctAnswer: normalizedCorrectAnswers[0] || 0,
    correctAnswers: normalizedCorrectAnswers,
    points: getExamAnswerPointValue(answer),
    targetTracks: Array.isArray(answer.target_tracks) ? answer.target_tracks.map(normalizeCoastGuardTrack).filter(Boolean) : [],
  };
}

function mergeLocalSubmissionAnswersAfterRemoteLoad(localSubmissions = [], localAnswers = []) {
  if (!localSubmissions.length || !localAnswers.length || !(state.examSubmissions || []).length) return;
  const currentAnswersBySubmissionId = new Map();
  (state.submissionAnswers || []).forEach((answer) => {
    if (!currentAnswersBySubmissionId.has(answer.submissionId)) currentAnswersBySubmissionId.set(answer.submissionId, []);
    currentAnswersBySubmissionId.get(answer.submissionId).push(answer);
  });
  const localAnswersBySubmissionId = new Map();
  localAnswers.forEach((answer) => {
    if (!localAnswersBySubmissionId.has(answer.submissionId)) localAnswersBySubmissionId.set(answer.submissionId, []);
    localAnswersBySubmissionId.get(answer.submissionId).push(answer);
  });
  localSubmissions.forEach((localSubmission) => {
    const currentSubmission = (state.examSubmissions || []).find((submission) =>
      submission.studentId === localSubmission.studentId &&
      submission.examSectionId === localSubmission.examSectionId &&
      submission.status === "submitted"
    );
    if (!currentSubmission) return;
    const currentAnswers = currentAnswersBySubmissionId.get(currentSubmission.id) || [];
    if (currentAnswers.length) return;
    const cachedAnswers = localAnswersBySubmissionId.get(localSubmission.id) || [];
    if (!cachedAnswers.length) return;
    cachedAnswers.forEach((answer) => {
      state.submissionAnswers.push({
        ...answer,
        id: answer.id || createId(),
        submissionId: currentSubmission.id,
        selectedAnswer: normalizeExamAnswerChoice(answer.selectedAnswer),
      });
    });
  });
}

function reconcileLoadedExamSubmissionGrades() {
  const submissions = state.examSubmissions || [];
  const submissionAnswers = state.submissionAnswers || [];
  const changedSubmissions = [];
  const changedAnswers = [];
  if (!submissions.length) return { submissions: changedSubmissions, answers: changedAnswers };
  const sectionsById = new Map((state.examSections || []).map((section) => [section.id, section]));
  const answersBySectionId = new Map();
  (state.examAnswers || []).forEach((answer) => {
    if (!answersBySectionId.has(answer.examSectionId)) answersBySectionId.set(answer.examSectionId, []);
    answersBySectionId.get(answer.examSectionId).push(answer);
  });
  const answersBySubmissionId = new Map();
  submissionAnswers.forEach((answer) => {
    if (!answersBySubmissionId.has(answer.submissionId)) answersBySubmissionId.set(answer.submissionId, []);
    answersBySubmissionId.get(answer.submissionId).push(answer);
  });
  submissions.forEach((submission) => {
    const section = sectionsById.get(submission.examSectionId);
    const savedAnswers = answersBySubmissionId.get(submission.id) || [];
    if (!section) return;
    const answerKeys = (answersBySectionId.get(section.id) || [])
      .filter((answer) => !Number(section.questionCount) || Number(answer.questionNumber) <= Number(section.questionCount))
      .filter((answer) => !isWeeklyQuestionTrackScopedSubject(section.subject) || isWeeklyQuestionForTrack(answer, submission.track))
      .sort((a, b) => Number(a.questionNumber) - Number(b.questionNumber));
    if (!answerKeys.length) return;
    const savedByQuestion = new Map(savedAnswers.map((answer) => [Number(answer.questionNumber), answer]));
    const hasCompleteSavedAnswers = answerKeys.every((answerKey) => {
      const savedAnswer = savedByQuestion.get(Number(answerKey.questionNumber));
      return Boolean(savedAnswer && normalizeExamAnswerChoice(savedAnswer.selectedAnswer));
    });
    if (!hasCompleteSavedAnswers) return;
    let score = 0;
    let correctCount = 0;
    const nextAnswers = answerKeys.map((answerKey) => {
      const previousAnswer = savedByQuestion.get(Number(answerKey.questionNumber));
      if (!previousAnswer) return null;
      const selectedAnswer = normalizeExamAnswerChoice(previousAnswer?.selectedAnswer);
      const isCorrect = isExamAnswerCorrect(selectedAnswer, answerKey);
      const pointsAwarded = isCorrect ? getWeeklyVisibleAnswerPointValue(answerKey, section, answerKeys) : 0;
      if (isCorrect) correctCount += 1;
      score += pointsAwarded;
      const nextAnswer = {
        id: previousAnswer?.id || createId(),
        submissionId: submission.id,
        questionNumber: Number(answerKey.questionNumber) || 0,
        selectedAnswer,
        isCorrect,
        pointsAwarded,
      };
      const changed = !previousAnswer ||
        normalizeExamAnswerChoice(previousAnswer.selectedAnswer) !== selectedAnswer ||
        previousAnswer.isCorrect !== isCorrect ||
        Number(previousAnswer.pointsAwarded || 0) !== pointsAwarded;
      if (changed) changedAnswers.push(nextAnswer);
      return nextAnswer;
    }).filter(Boolean);
    const nextScore = Math.round(score * 10) / 10;
    if (Number(submission.score || 0) !== nextScore || Number(submission.correctCount || 0) !== correctCount) {
      changedSubmissions.push(submission);
    }
    submission.score = nextScore;
    submission.correctCount = correctCount;
    state.submissionAnswers = [
      ...(state.submissionAnswers || []).filter((answer) => answer.submissionId !== submission.id),
      ...nextAnswers,
    ];
  });
  return { submissions: changedSubmissions, answers: changedAnswers };
}

async function persistReconciledExamSubmissionGrades(result) {
  if (!remoteStore || !result) return;
  const submissions = Array.isArray(result.submissions) ? result.submissions : [];
  const answers = Array.isArray(result.answers) ? result.answers : [];
  if (!submissions.length && !answers.length) return;
  try {
    let submissionIdChanges = new Map();
    if (submissions.length) {
      const saveResult = await upsertExamSubmissionsPreservingRemoteIds(submissions);
      submissionIdChanges = saveResult.idChanges;
    }
    if (answers.length) {
      const uniqueAnswers = new Map();
      answers.forEach((answer) => {
        const submissionId = submissionIdChanges.get(answer.submissionId) || answer.submissionId;
        if (!submissionId || !answer.questionNumber) return;
        uniqueAnswers.set(`${submissionId}|||${answer.questionNumber}`, { ...answer, submissionId });
      });
      const answerRows = [...uniqueAnswers.values()].map((answer) => ({
        id: answer.id,
        submission_id: answer.submissionId,
        question_number: answer.questionNumber,
        selected_answer: answer.selectedAnswer || null,
        is_correct: answer.isCorrect,
        points_awarded: answer.pointsAwarded || 0,
      }));
      if (answerRows.length) {
        const { error } = await remoteStore.from("submission_answers").upsert(answerRows, { onConflict: "submission_id,question_number" });
        if (error && !isMissingRelationError(error, "submission_answers")) throw error;
      }
    }
  } catch (error) {
    console.warn("Failed to persist reconciled weekly exam grades", error);
  }
}

function getExamSubmissionRemoteKey(submission) {
  return JSON.stringify([
    String(submission?.studentId ?? submission?.student_id ?? ""),
    String(submission?.examSectionId ?? submission?.exam_section_id ?? ""),
  ]);
}

function buildExamSubmissionRemoteRow(submission) {
  return {
    exam_section_id: submission.examSectionId,
    student_id: submission.studentId,
    student_name: submission.studentName,
    track: submission.track,
    status: submission.status,
    score: submission.score,
    correct_count: submission.correctCount,
    submitted_at: submission.submittedAt || null,
    created_at: submission.createdAt || new Date().toISOString(),
  };
}

async function upsertExamSubmissionsPreservingRemoteIds(submissions) {
  if (!remoteStore || !Array.isArray(submissions) || !submissions.length) {
    return { data: [], idChanges: new Map() };
  }
  const uniqueSubmissions = new Map();
  submissions.forEach((submission) => {
    if (!submission?.studentId || !submission?.examSectionId) return;
    uniqueSubmissions.set(getExamSubmissionRemoteKey(submission), submission);
  });
  if (!uniqueSubmissions.size) return { data: [], idChanges: new Map() };

  // Do not send the client-side id on a natural-key conflict. Updating the
  // primary key would break submission_answers_submission_id_fkey.
  const rows = [...uniqueSubmissions.values()].map(buildExamSubmissionRemoteRow);
  const { data, error } = await remoteStore
    .from("exam_submissions")
    .upsert(rows, { onConflict: "student_id,exam_section_id" })
    .select("id,student_id,exam_section_id");
  if (error) throw error;

  const remoteByKey = new Map((data || []).map((row) => [getExamSubmissionRemoteKey(row), row]));
  const idChanges = new Map();
  submissions.forEach((submission) => {
    if (!submission?.studentId || !submission?.examSectionId) return;
    const key = getExamSubmissionRemoteKey(submission);
    const remoteId = remoteByKey.get(key)?.id;
    if (!remoteId) throw new Error("exam_submission_remote_identity_missing");
    if (submission.id && submission.id !== remoteId) idChanges.set(submission.id, remoteId);
    submission.id = remoteId;
  });
  if (idChanges.size && Array.isArray(state?.submissionAnswers)) {
    state.submissionAnswers = state.submissionAnswers.map((answer) => {
      const submissionId = idChanges.get(answer.submissionId);
      return submissionId ? { ...answer, submissionId } : answer;
    });
  }
  return { data: data || [], idChanges };
}

async function persistNormalizedWeeklySectionScores(result) {
  if (!remoteStore || !result) return;
  const sections = Array.isArray(result.sections) ? result.sections : [];
  const answers = Array.isArray(result.answers) ? result.answers : [];
  if (!sections.length && !answers.length) return;
  try {
    for (const section of sections) {
      if (!section?.id) continue;
      const { error } = await remoteStore
        .from("exam_sections")
        .update({ total_score: Number(section.totalScore) || getWeeklySectionExpectedTotalScore(section) })
        .eq("id", section.id);
      if (error && !isMissingRelationError(error, "exam_sections")) throw error;
    }
    for (const answer of answers) {
      const points = Number(answer.points);
      if (!Number.isFinite(points)) continue;
      const payload = { points };
      const request = answer.id
        ? remoteStore.from("exam_answers").update(payload).eq("id", answer.id)
        : remoteStore
            .from("exam_answers")
            .update(payload)
            .eq("exam_section_id", answer.examSectionId)
            .eq("question_number", Number(answer.questionNumber) || 0);
      const { error } = await request;
      if (error && !isMissingRelationError(error, "exam_answers")) throw error;
    }
  } catch (error) {
    console.warn("Failed to persist normalized weekly section scores", error);
  }
}

function mapExamSubmissionFromRemote(submission) {
  return {
    id: submission.id,
    examSectionId: submission.exam_section_id,
    studentId: submission.student_id,
    studentName: getCanonicalStudentName(submission.student_id, submission.student_name || ""),
    track: normalizeCoastGuardTrack(submission.track),
    status: submission.status || "submitted",
    score: Number(submission.score) || 0,
    correctCount: Number(submission.correct_count) || 0,
    submittedAt: submission.submitted_at || "",
    createdAt: submission.created_at || submission.submitted_at || "",
  };
}

function mapSubmissionAnswerFromRemote(answer) {
  return {
    id: answer.id,
    submissionId: answer.submission_id,
    questionNumber: Number(answer.question_number) || 0,
    selectedAnswer: answer.selected_answer === null || answer.selected_answer === undefined ? null : Number(answer.selected_answer),
    isCorrect: answer.is_correct === true,
    pointsAwarded: Number(answer.points_awarded) || 0,
  };
}

function mapExamFileFromRemote(file) {
  return {
    id: file.id,
    examSectionId: file.exam_section_id,
    fileType: file.file_type || "",
    filePath: file.file_path || "",
    fileUrl: file.file_url || "",
    originalName: file.original_name || "",
    uploadedAt: file.uploaded_at || "",
  };
}

function mapExamSubjectSettingFromRemote(setting) {
  return {
    id: setting.id,
    track: normalizeCoastGuardTrack(setting.track),
    subject: setting.subject || "",
    questionCount: Number(setting.question_count) || 20,
    totalScore: Number(setting.total_score) || 100,
    isActive: setting.is_active !== false,
    sortOrder: Number(setting.sort_order) || 0,
    createdAt: setting.created_at || "",
    updatedAt: setting.updated_at || setting.created_at || "",
  };
}

function mapFinalExamScoreFromRemote(record) {
  return {
    id: record.id,
    round: Number(record.round) || 1,
    studentId: record.student_id || "",
    studentName: record.student_name || "",
    track: normalizeCoastGuardTrack(record.track || ""),
    cohort: String(record.cohort || ""),
    isExternalFinalScore: record.is_external_final_score === true,
    score: record.score === null || record.score === undefined ? "" : Number(record.score) || 0,
    maxScore: record.max_score === null || record.max_score === undefined ? "" : Number(record.max_score) || 0,
    wrongCount: record.wrong_count === null || record.wrong_count === undefined ? "" : Number(record.wrong_count) || 0,
    subjectScores: record.subject_scores && typeof record.subject_scores === "object" ? record.subject_scores : {},
    status: record.status || "",
    updatedAt: record.updated_at || record.created_at || "",
    createdAt: record.created_at || record.updated_at || "",
  };
}

function mapFitnessScoreFromRemote(record) {
  return {
    id: record.id,
    assessmentMonth: record.assessment_month || "",
    studentId: record.student_id || "",
    studentName: getCanonicalStudentName(record.student_id, record.student_name || ""),
    gender: record.gender || "",
    cohort: String(record.cohort || ""),
    sitUpCount: record.sit_up_count === null || record.sit_up_count === undefined ? "" : Number(record.sit_up_count) || 0,
    pushUpCount: record.push_up_count === null || record.push_up_count === undefined ? "" : Number(record.push_up_count) || 0,
    gripStrength: record.grip_strength === null || record.grip_strength === undefined ? "" : Number(record.grip_strength) || 0,
    convertedScores: record.converted_scores && typeof record.converted_scores === "object" ? record.converted_scores : {},
    totalScore: record.total_score === null || record.total_score === undefined ? "" : Number(record.total_score) || 0,
    memo: record.memo || "",
    measuredAt: record.measured_at || "",
    updatedAt: record.updated_at || record.created_at || "",
    createdAt: record.created_at || record.updated_at || "",
  };
}

function mapStudentRegistrationEventFromRemote(event) {
  return {
    id: event.id,
    studentId: event.student_id,
    studentName: getCanonicalStudentName(event.student_id, event.student_name || ""),
    eventType: event.event_type || "registered",
    deviceToken: event.device_token || "",
    reason: event.reason || "",
    actor: event.actor || "",
    clientDisplayMode: event.client_display_mode || "",
    clientUserAgent: event.client_user_agent || "",
    createdAt: event.created_at || "",
  };
}

function mapManagerFromRemote(manager) {
  return {
    id: manager.id,
    name: manager.name || "",
    cohort: String(manager.cohort || ""),
    role: manager.role || "",
    memo: manager.memo || "",
    isActive: manager.is_active !== false,
    createdAt: manager.created_at,
  };
}

async function loadInactiveStudentsFromTeacherApi() {
  try {
    const response = await fetch("/api/students", { credentials: "same-origin" });
    const data = await response.json().catch(() => ({ ok: false }));
    if (response.ok && data.ok) return data.students || [];
  } catch (error) {
    console.error(error);
  }
  // Keep the rows already on screen instead of dropping them on a temporary failure.
  return (state.students || []).filter((student) => student.isActive === false).map((student) => ({
    id: student.id,
    name: student.name,
    class_name: student.className,
    student_category: student.studentCategory,
    account_type: student.accountType,
    cohort: student.cohort,
    track: student.track,
    gender: student.gender,
    app_registered_at: student.appRegisteredAt,
    attendance_excluded: student.attendanceExcluded,
    fitness_excluded: student.fitnessExcluded,
    is_active: false,
    roster_removed_at: student.rosterRemovedAt,
    created_at: student.createdAt,
  }));
}

async function loadManagersFromTeacherApi() {
  try {
    const response = await fetch("/api/managers", { credentials: "same-origin" });
    const data = await response.json().catch(() => ({ ok: false }));
    if (!response.ok || !data.ok) return null;
    return (data.managers || []).map(mapManagerFromRemote);
  } catch (error) {
    console.error(error);
    return null;
  }
}

async function saveManagersToTeacherApi(managerRows) {
  const response = await fetch("/api/managers", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ managers: managerRows }),
  });
  const data = await response.json().catch(() => ({ ok: false }));
  if (!response.ok || !data.ok) throw new Error(data.error || "manager_save_failed");
}

async function deleteManagerFromTeacherApi(id) {
  const response = await fetch("/api/managers", {
    method: "DELETE",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
  const data = await response.json().catch(() => ({ ok: false }));
  if (!response.ok || !data.ok) throw new Error(data.error || "manager_delete_failed");
}

function mapNoticeFromRemote(notice) {
  return {
    id: notice.id,
    title: notice.title || "",
    body: notice.body || "",
    imagePath: notice.image_path || "",
    targetAudience: normalizeNoticeTargetAudience(notice.target_audience),
    isPublished: notice.is_published !== false,
    createdAt: notice.created_at,
    updatedAt: notice.updated_at || notice.created_at,
  };
}

function getNoticeImageUrl(notice) {
  const imagePath = String(notice?.imagePath || "").trim();
  if (!remoteStore?.storage?.from || !imagePath) return "";
  const { data } = remoteStore.storage.from("notice-images").getPublicUrl(imagePath);
  return String(data?.publicUrl || "");
}

function applyRemoteAppSettingsFromNotices(notices) {
  const settingsNotice = (notices || []).find((notice) => String(notice?.id || "") === APP_SETTINGS_NOTICE_ID);
  if (!settingsNotice) return false;
  try {
    const payload = JSON.parse(settingsNotice.body || "{}");
    applyRemoteAppSettings(payload);
    return true;
  } catch (error) {
    console.warn("Unable to read remote app settings.", error);
    return false;
  }
}

async function saveAppSettingsToRemote(patch = null) {
  const settings = patch || {
    attendanceDeadline: normalizeAttendanceDeadlineValue(state.settings.attendanceDeadline),
    attendanceDeadlineEnabled: state.settings.attendanceDeadlineEnabled === true,
  };
  if (!patch && APP_MODE === "teacher" && hasTeacherPermission("students.read")) {
    settings.onlineManagedStudyCafeEnabled = state.settings.onlineManagedStudyCafeEnabled === true;
  }
  if (!patch && APP_MODE === "teacher" && isTeacherAdmin()) {
    settings.phoneVerificationEnabled = state.settings.phoneVerificationEnabled === true;
  }
  const response = await fetch("/api/app-settings", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ settings }),
  });
  const data = await response.json().catch(() => ({ ok: false }));
  if (!response.ok || !data.ok) throw new Error(data.error || "app_settings_save_failed");
  applyRemoteAppSettings(data.settings);
}

async function saveSeatAssignmentsToRemote() {
  const response = await fetch("/api/app-settings", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      settings: {
        seatAssignments: state.seatAssignments || {},
      },
    }),
  });
  const data = await response.json().catch(() => ({ ok: false }));
  if (!response.ok || !data.ok) throw new Error(data.error || "seat_assignments_save_failed");
  applyRemoteAppSettings(data.settings);
}

async function migrateLocalSeatAssignmentsToRemoteIfNeeded(localSeatAssignments) {
  if (APP_MODE !== "teacher") return;
  if (lastRemoteAppSettingsHadSeatAssignments) return;
  if (!hasTeacherPermission("seats.write")) return;
  if (!hasSeatAssignmentData(localSeatAssignments)) return;
  state.seatAssignments = localSeatAssignments;
  try {
    await saveSeatAssignmentsToRemote();
  } catch (error) {
    console.warn("Unable to migrate local seat assignments.", error);
  }
}

function hasSeatAssignmentData(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value).some((item) => {
    if (!item || typeof item !== "object") return false;
    if (item.studentId) return true;
    return hasSeatAssignmentData(item);
  });
}

async function loadAppSettingsFromApi() {
  const now = Date.now();
  if (appSettingsApiLastLoadedAt && now - appSettingsApiLastLoadedAt < APP_SETTINGS_API_FALLBACK_INTERVAL_MS) return;
  appSettingsApiLastLoadedAt = now;
  state.settings.curriculumQuestEnabled = false;
  curriculumQuestReleaseVerified = false;
  try {
    const response = await fetch("/api/app-settings", { credentials: "same-origin" });
    const data = await response.json().catch(() => ({ ok: false }));
    if (response.ok && data.ok) applyRemoteAppSettings(data.settings);
  } catch (error) {
    console.warn("Unable to load remote app settings.", error);
  }
}

function applyRemoteAppSettings(settings) {
  if (!settings) return;
  state.settings.finalScopePlan = typeof FinalScopePlanModel !== "undefined"
    ? FinalScopePlanModel.normalizeOrNull(settings.finalScopePlan) : null;
  state.settings.attendanceDeadline = normalizeAttendanceDeadlineValue(settings.attendanceDeadline);
  state.settings.attendanceDeadlineEnabled = settings.attendanceDeadlineEnabled === true;
  state.settings.attendanceDateDeadlines = normalizeAttendanceDateDeadlines(settings.attendanceDateDeadlines);
  state.settings.onlineManagedStudyCafeEnabled = settings.onlineManagedStudyCafeEnabled === true;
  state.settings.studyRoomListEnabled = settings.studyRoomListEnabled === true;
  state.settings.studyCafeRoomTabsEnabled = settings.studyCafeRoomTabsEnabled === true;
  state.settings.curriculumQuestEnabled = settings.curriculumQuestEnabled === true;
  state.settings.phoneVerificationEnabled = settings.phoneVerificationEnabled === true;
  state.settings.studentDday = settings.studentDday && typeof settings.studentDday === "object"
    ? settings.studentDday
    : null;
  state.settings.studentDdayVisible = settings.studentDdayVisible === true;
  if (typeof updateStudentDdayHeader === "function") updateStudentDdayHeader();
  curriculumQuestReleaseVerified = true;
  if (typeof window.__enforceCurriculumQuestVisibility === "function") {
    window.__enforceCurriculumQuestVisibility();
  }
  lastRemoteAppSettingsHadSeatAssignments = Object.prototype.hasOwnProperty.call(settings, "seatAssignments");
  if (
    lastRemoteAppSettingsHadSeatAssignments &&
    settings.seatAssignments &&
    typeof settings.seatAssignments === "object" &&
    !Array.isArray(settings.seatAssignments)
  ) {
    state.seatAssignments = settings.seatAssignments;
  }
}

function normalizeNoticeTargetAudience(value) {
  const normalized = String(value || "").trim();
  if (normalized === "academy" || normalized === "interview") return normalized;
  const allowed = ["offline", "online_managed", "lecture"];
  const requested = normalized.split(",").map((item) => item.trim()).filter(Boolean);
  if (!requested.length || requested.some((item) => !allowed.includes(item))) return "academy";
  return allowed.filter((item) => requested.includes(item)).join(",");
}

function getNoticeTargetAudienceValues(value) {
  const audience = normalizeNoticeTargetAudience(value);
  return audience === "academy" ? ["offline", "online_managed"] : audience.split(",");
}

function getNoticeTargetAudienceLabel(value) {
  const labels = {
    offline: "오프라인 수강생",
    online_managed: "온라인 관리반",
    lecture: "인터넷 수강생",
    interview: "면접반",
  };
  return getNoticeTargetAudienceValues(value).map((audience) => labels[audience]).join(" · ");
}

function noticeMatchesStudentCategory(notice, studentCategory) {
  if (!studentCategory) return true;
  return getNoticeTargetAudienceValues(notice?.targetAudience).includes(studentCategory);
}

function getImportantNotices({ publishedOnly = false, studentCategory = "" } = {}) {
  const notices = studentCategory === "interview" ? state.interviewNotices : state.notices;
  return removeLegacySampleNotices(notices || [])
    .filter((notice) => String(notice.title || "").trim())
    .filter((notice) => !publishedOnly || notice.isPublished !== false)
    .filter((notice) => noticeMatchesStudentCategory(notice, studentCategory))
    .sort((a, b) => new Date(b.createdAt || b.updatedAt || 0) - new Date(a.createdAt || a.updatedAt || 0));
}

function getImportantNoticeById(id, options = {}) {
  return getImportantNotices(options).find((notice) => notice.id === String(id || ""));
}

function removeLegacySampleNotices(notices) {
  return (notices || []).filter((notice) => {
    const id = String(notice?.id || "");
    return id !== APP_SETTINGS_NOTICE_ID && !LEGACY_SAMPLE_NOTICE_IDS.has(id);
  });
}

function getPenaltiesForStudent(studentId) {
  return (state.penalties || [])
    .filter((penalty) => penalty.studentId === String(studentId || "").trim() && !isPenaltyDeleted(penalty))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function isPenaltyDeleted(penalty) {
  return Boolean(String(penalty?.deletedAt || "").trim());
}

function getPenaltyTotal(studentId) {
  return getPenaltiesForStudent(studentId).reduce((sum, penalty) => sum + (Number(penalty.points) || 0), 0);
}

function formatPenaltyPoints(points) {
  const value = Number(points) || 0;
  if (value < 0) return `상점 ${Math.abs(value)}점`;
  return `벌점 ${value}점`;
}

function getPenaltyPointClass(points) {
  const value = Number(points) || 0;
  if (value < 0) return "reward-total";
  if (value > 0) return "penalty-total";
  return "";
}

async function createPenalty(student, points, reason, managerName) {
  if (!student) throw new Error("student_required");
  const penalty = {
    id: createId(),
    studentId: student.id,
    studentName: student.name,
    className: student.className || state.settings.className || "오프라인반",
    points: Number(points) || 0,
    reason: String(reason || "").trim(),
    managerName: String(managerName || "").trim(),
    createdAt: new Date().toISOString(),
  };
  state.penalties = [penalty, ...(state.penalties || [])];
  saveState({ skipRemote: true });
  try {
    await insertPenaltyToRemote(penalty);
  } catch (error) {
    state.penalties = (state.penalties || []).filter((item) => item.id !== penalty.id);
    saveState({ skipRemote: true });
    throw error;
  }
  return penalty;
}

async function insertPenaltyToRemote(penalty) {
  if (!remoteStore) {
    await loadSupabaseSdk();
    remoteStore = createRemoteStore();
  }
  if (!remoteStore) return;
  const row = {
    id: penalty.id,
    student_id: penalty.studentId,
    student_name: penalty.studentName,
    class_name: penalty.className || state.settings.className || "오프라인반",
    points: Number(penalty.points) || 0,
    reason: penalty.reason || null,
    manager_name: penalty.managerName || null,
    created_at: penalty.createdAt,
  };
  const { error } = await remoteStore.from("penalties").insert(row);
  if (error && !isMissingRelationError(error, "penalties")) throw error;
}

function getTodayDateKey() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getAttendanceChecksForDate(dateKey = getTodayDateKey()) {
  return (state.attendanceChecks || []).filter((check) => check.checkDate === dateKey);
}

function getStudentAttendanceForDate(studentId, dateKey = getTodayDateKey()) {
  return getAttendanceChecksForDate(dateKey).find((check) => check.studentId === String(studentId || "").trim());
}

function normalizeAttendanceHolidays(holidays) {
  const map = new Map();
  (Array.isArray(holidays) ? holidays : []).forEach((holiday) => {
    const dateKey = String(holiday?.dateKey || holiday?.date_key || "").trim();
    if (!isValidDateKey(dateKey)) return;
    map.set(dateKey, {
      dateKey,
      note: String(holiday?.note || "").trim(),
      createdAt: holiday?.createdAt || holiday?.created_at || new Date().toISOString(),
      updatedAt: holiday?.updatedAt || holiday?.updated_at || holiday?.createdAt || holiday?.created_at || new Date().toISOString(),
    });
  });
  return [...map.values()].sort((a, b) => b.dateKey.localeCompare(a.dateKey));
}

function getCustomAttendanceHolidays() {
  return (state.attendanceHolidays || []).filter((holiday) => holiday.note !== ATTENDANCE_OPEN_OVERRIDE_NOTE);
}

function getDateInputValue(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isValidDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const [year, month, day] = String(value).split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function normalizeDateKeyList(dateKeys) {
  return [...new Set((Array.isArray(dateKeys) ? dateKeys : []).map((dateKey) => String(dateKey || "").trim()).filter(isValidDateKey))].sort();
}

function getAttendanceHoliday(dateKey = getTodayDateKey()) {
  if (isAttendanceHolidayOverridden(dateKey)) return null;
  const customHoliday = (state.attendanceHolidays || []).find((holiday) => holiday.dateKey === dateKey);
  if (customHoliday) return customHoliday;
  return getDefaultAttendanceHoliday(dateKey);
}

function isAttendanceHoliday(dateKey = getTodayDateKey()) {
  return Boolean(getAttendanceHoliday(dateKey));
}

function getDefaultAttendanceHoliday(dateKey = getTodayDateKey()) {
  if (!isValidDateKey(dateKey)) return null;
  const publicHolidayName = getKoreaPublicHolidayName(dateKey);
  if (publicHolidayName) return { dateKey, note: publicHolidayName, isDefault: true };
  if (isWeekendDateKey(dateKey)) return { dateKey, note: "주말", isDefault: true };
  return null;
}

function isAttendanceHolidayOverridden(dateKey) {
  return (
    normalizeDateKeyList(state.settings.attendanceHolidayOverrides).includes(dateKey) ||
    (state.attendanceHolidays || []).some((holiday) => holiday.dateKey === dateKey && holiday.note === ATTENDANCE_OPEN_OVERRIDE_NOTE)
  );
}

async function setAttendanceHolidayOverride(dateKey, overridden) {
  if (!isValidDateKey(dateKey)) return;
  const overrides = new Set(normalizeDateKeyList(state.settings.attendanceHolidayOverrides));
  if (overridden) overrides.add(dateKey);
  else overrides.delete(dateKey);
  if (overridden) {
    await setAttendanceHoliday(dateKey, ATTENDANCE_OPEN_OVERRIDE_NOTE);
  } else {
    await deleteAttendanceHoliday(dateKey);
  }
  state.settings.attendanceHolidayOverrides = normalizeDateKeyList([...overrides]);
  saveState({ skipRemote: true });
}

function getKoreaPublicHolidayName(dateKey) {
  const year = String(dateKey || "").slice(0, 4);
  return KOREA_PUBLIC_HOLIDAYS[year]?.[dateKey] || "";
}

function isWeekendDateKey(dateKey) {
  const date = parseDateKeyAsLocalDate(dateKey);
  if (!date) return false;
  return date.getDay() === 0 || date.getDay() === 6;
}

function parseDateKeyAsLocalDate(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ""))) return null;
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function attendanceHolidayMessage(dateKey = getTodayDateKey()) {
  return "오늘은 학원 휴일이라 출석체크를 하지 않습니다.";
}

async function setAttendanceHoliday(dateKey, note = "") {
  if (!isValidDateKey(dateKey)) throw new Error("invalid_holiday_date");
  const now = new Date().toISOString();
  const existing = (state.attendanceHolidays || []).find((holiday) => holiday.dateKey === dateKey);
  const holiday = {
    dateKey,
    note: String(note || "").trim(),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  await saveAttendanceHolidayToRemote(holiday);
  attendanceHolidayRevision += 1;
  state.attendanceHolidays = normalizeAttendanceHolidays([
    ...(state.attendanceHolidays || []).filter((item) => item.dateKey !== dateKey),
    holiday,
  ]);
  saveState({ skipRemote: true });
}

async function deleteAttendanceHoliday(dateKey) {
  await deleteAttendanceHolidayFromRemote(dateKey);
  attendanceHolidayRevision += 1;
  state.attendanceHolidays = (state.attendanceHolidays || []).filter((holiday) => holiday.dateKey !== dateKey);
  saveState({ skipRemote: true });
}

async function loadAttendanceHolidaysFromRemote(columns) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const result = await remoteStore.from("attendance_holidays").select(columns)
      .order("date_key", { ascending: false }).range(from, from + 999);
    if (result.error) return result;
    rows.push(...(result.data || []));
    if ((result.data || []).length < 1000) return { data: rows, error: null };
  }
}

function applyRemoteAttendanceHolidays(rows, revision = attendanceHolidayRevision) {
  if (revision !== attendanceHolidayRevision) return;
  state.attendanceHolidays = normalizeAttendanceHolidays(rows);
  // The server rows are authoritative, including removal of an open-day override.
  state.settings.attendanceHolidayOverrides = state.attendanceHolidays
    .filter((holiday) => holiday.note === ATTENDANCE_OPEN_OVERRIDE_NOTE)
    .map((holiday) => holiday.dateKey);
}

async function saveStudentRegistrationEventsToRemote() {
  if (!remoteStore || !(state.studentRegistrationEvents || []).length) return;
  const rows = (state.studentRegistrationEvents || [])
    .filter((event) => event.id && event.studentId && event.eventType)
    .map((event) => ({
      id: event.id,
      student_id: event.studentId,
      student_name: event.studentName || "",
      event_type: event.eventType,
      device_token: event.deviceToken || null,
      reason: event.reason || null,
      actor: event.actor || null,
      client_display_mode: event.clientDisplayMode || null,
      client_user_agent: event.clientUserAgent || null,
      created_at: event.createdAt || new Date().toISOString(),
    }));
  if (!rows.length) return;
  const { error } = await remoteStore.from("student_registration_events").upsert(rows, { onConflict: "id", ignoreDuplicates: true });
  if (error && !isMissingRelationError(error, "student_registration_events")) throw error;
}

async function saveAttendanceHolidayToRemote(holiday) {
  if (!holiday) return;
  const row = {
    date_key: holiday.dateKey,
    note: holiday.note || null,
    created_at: holiday.createdAt || new Date().toISOString(),
    updated_at: holiday.updatedAt || new Date().toISOString(),
  };
  if (APP_MODE === "teacher") {
    await saveAttendanceHolidayRowsToTeacherApi([row]);
    return;
  }
  if (!remoteStore) return;
  const { error } = await remoteStore.from("attendance_holidays").upsert(row, { onConflict: "date_key" });
  if (error) throw error;
}

async function deleteAttendanceHolidayFromRemote(dateKey) {
  if (APP_MODE === "teacher") {
    await deleteAttendanceHolidayFromTeacherApi(dateKey);
    return;
  }
  if (!remoteStore) return;
  const { error } = await remoteStore.from("attendance_holidays").delete().eq("date_key", dateKey);
  if (error) throw error;
}

async function saveAttendanceHolidayRowsToTeacherApi(rows) {
  const response = await fetch("/api/attendance-holidays", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ holidays: rows }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || `attendance_holidays_api_${response.status}`);
}

async function deleteAttendanceHolidayFromTeacherApi(dateKey) {
  const response = await fetch("/api/attendance-holidays", {
    method: "DELETE",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dateKey }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || `attendance_holidays_api_${response.status}`);
}

async function saveFinalExamScoresToRemote(records = []) {
  if (!remoteStore) {
    await loadSupabaseSdk();
    remoteStore = createRemoteStore();
  }
  if (!remoteStore) throw new Error("remote_store_unavailable");
  const toNullableNumber = (value) => {
    if (value === "" || value === null || value === undefined) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };
  const rows = records
    .filter((record) => record.id && record.studentId)
    .map((record) => ({
      id: record.id,
      round: Number(record.round || record.roundNumber || record.session || record.sessionNumber || record.examRound || record.examNumber || 1),
      student_id: String(record.studentId || record.student_id || record.studentNumber || "").trim(),
      student_name: record.studentName || record.student_name || record.name || null,
      track: normalizeCoastGuardTrack(record.track || record.studentTrack || record.student_track || "") || null,
      cohort: String(record.cohort || record.studentCohort || record.student_cohort || ""),
      is_external_final_score: record.isExternalFinalScore === true || record.is_external_final_score === true || record.external === true,
      score: toNullableNumber(record.score ?? record.totalScore ?? record.total_score),
      max_score: toNullableNumber(record.maxScore ?? record.max_score ?? record.totalPossible),
      wrong_count: toNullableNumber(record.wrongCount ?? record.wrong_count ?? record.incorrectCount ?? record.incorrect_count),
      subject_scores: record.subjectScores || record.subject_scores || record.scoresBySubject || record.subjects || {},
      status: record.status || null,
      updated_at: record.updatedAt || record.updated_at || new Date().toISOString(),
      created_at: record.createdAt || record.created_at || new Date().toISOString(),
    }));
  if (!rows.length) return;
  const { error } = await remoteStore.from("final_exam_scores").upsert(rows, { onConflict: "id" });
  if (error) throw error;
}

async function deleteFinalExamScoresFromRemote(recordIds = []) {
  const ids = [...new Set(recordIds.filter(Boolean))];
  if (!ids.length) return;
  if (!remoteStore) {
    await loadSupabaseSdk();
    remoteStore = createRemoteStore();
  }
  if (!remoteStore) throw new Error("remote_store_unavailable");
  const { error } = await remoteStore.from("final_exam_scores").delete().in("id", ids);
  if (error) throw error;
}

async function saveFitnessScoresToRemote(records = state.fitnessScores || []) {
  if (!remoteStore) {
    await loadSupabaseSdk();
    remoteStore = createRemoteStore();
  }
  if (!remoteStore) throw new Error("remote_store_unavailable");
  const toNullableNumber = (value) => {
    if (value === "" || value === null || value === undefined) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };
  const rows = (records || [])
    .filter((record) => record.id && record.studentId)
    .map((record) => ({
      id: record.id,
      assessment_month: record.assessmentMonth || record.assessment_month || new Date().toISOString().slice(0, 7),
      student_id: String(record.studentId || "").trim(),
      student_name: record.studentName || null,
      gender: record.gender || null,
      cohort: String(record.cohort || ""),
      sit_up_count: toNullableNumber(record.sitUpCount),
      push_up_count: toNullableNumber(record.pushUpCount),
      grip_strength: toNullableNumber(record.gripStrength),
      converted_scores: record.convertedScores || {},
      total_score: toNullableNumber(record.totalScore),
      memo: record.memo || null,
      measured_at: record.measuredAt || new Date().toISOString(),
      updated_at: record.updatedAt || new Date().toISOString(),
      created_at: record.createdAt || new Date().toISOString(),
    }));
  if (!rows.length) return;
  const { error } = await remoteStore.from("fitness_scores").upsert(rows, { onConflict: "assessment_month,student_id" });
  if (error) throw error;
}

async function deleteFitnessScoreFromRemote(record) {
  if (!remoteStore) {
    await loadSupabaseSdk();
    remoteStore = createRemoteStore();
  }
  if (!remoteStore) throw new Error("remote_store_unavailable");
  const monthText = String(record?.assessmentMonth || record?.assessment_month || "").trim();
  const assessmentMonth = /^\d{4}-\d{2}$/.test(monthText) ? monthText : "";
  const studentId = String(record?.studentId || record?.student_id || "").trim();
  const recordId = String(record?.id || "").trim();
  if (!studentId && !recordId) return;

  let request = remoteStore.from("fitness_scores").delete();
  if (assessmentMonth && studentId) {
    request = request.eq("assessment_month", assessmentMonth).eq("student_id", studentId);
  } else {
    request = request.eq("id", recordId);
  }
  const { error } = await request;
  if (error) throw error;
}

function isAttendanceCheckOpen(now = new Date()) {
  const dateKey = getDateInputValue(now);
  if (isAttendanceHoliday(dateKey)) return false;
  if (!isAttendanceDeadlineEnabled(dateKey)) return true;
  const [hour, minute] = getAttendanceDeadlineParts(dateKey);
  const deadline = new Date(now);
  deadline.setHours(hour, minute, 0, 0);
  return now <= deadline;
}

function formatAttendanceDeadline(dateKey = getTodayDateKey()) {
  const [hour, minute] = getAttendanceDeadlineParts(dateKey);
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function getAttendanceDeadlineParts(dateKey = getTodayDateKey()) {
  const value = normalizeAttendanceDateDeadlines(state.settings.attendanceDateDeadlines)[dateKey]
    || normalizeAttendanceDeadlineValue(state.settings.attendanceDeadline);
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return [8, 50];
  return [Number(match[1]), Number(match[2])];
}

function normalizeAttendanceDeadlineValue(value) {
  const text = String(value || "");
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : DEFAULT_ATTENDANCE_DEADLINE;
}

function setAttendanceDeadline(value, enabled, options = {}) {
  const nextValue = normalizeAttendanceDeadlineValue(value);
  state.settings.attendanceDeadline = nextValue;
  state.settings.attendanceDeadlineEnabled = Boolean(enabled);
  saveState({ skipRemote: options.skipRemote === true });
}

function getAttendancePhotoSrc(check) {
  if (isTeacherReasonAttendanceCheck(check)) return "";
  return check?._localPhotoUrl || check?.photoUrl || check?.photoDataUrl || getAttendancePublicPhotoUrl(check?.photoPath) || "";
}

function normalizeAttendanceDateDeadlines(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([dateKey, time]) =>
    isValidDateKey(dateKey) && typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  ));
}

function isAttendanceDeadlineEnabled(dateKey = getTodayDateKey()) {
  return Boolean(normalizeAttendanceDateDeadlines(state.settings.attendanceDateDeadlines)[dateKey])
    || state.settings.attendanceDeadlineEnabled === true;
}

function isTeacherReasonAttendanceCheck(check) {
  return String(check?.photoPath || "").startsWith("teacher-reason/");
}

function getAttendanceThumbnailSrc(check) {
  return check?.thumbnailUrl || getAttendancePublicPhotoUrl(check?.thumbnailPath) || getAttendancePhotoSrc(check);
}

function getAttendanceArrivalPhotoSrc(check) {
  return check?.arrivalPhotoUrl || getAttendancePublicPhotoUrl(check?.arrivalPhotoPath) || "";
}

function getAttendanceArrivalThumbnailSrc(check) {
  return check?.arrivalThumbnailUrl || getAttendancePublicPhotoUrl(check?.arrivalThumbnailPath) || getAttendanceArrivalPhotoSrc(check);
}

function getAttendancePublicPhotoUrl(path) {
  if (!path || !remoteStore) return "";
  const { data } = remoteStore.storage.from(ATTENDANCE_PHOTO_BUCKET).getPublicUrl(path);
  return data?.publicUrl || "";
}

function getOutingPhotoSrc(photo) {
  return photo?.photoUrl || getOutingPublicPhotoUrl(photo?.photoPath) || photo?.dataUrl || "";
}

function getOutingThumbnailSrc(photo) {
  return photo?.thumbnailUrl || getOutingPublicPhotoUrl(photo?.thumbnailPath) || getOutingPhotoSrc(photo);
}

function getOutingPublicPhotoUrl(path) {
  if (!path || !remoteStore) return "";
  const { data } = remoteStore.storage.from(OUTING_PHOTO_BUCKET).getPublicUrl(path);
  return data?.publicUrl || "";
}

function getPhotoModalSrc(photo) {
  return photo?.thumbnailUrl
    || photo?.arrivalThumbnailUrl
    || photo?.photoUrl
    || getOutingPublicPhotoUrl(photo?.photoPath)
    || photo?.dataUrl
    || photo?.photoDataUrl
    || "";
}

async function createOutingPhoto(outing, file, type, options = {}) {
  if (!outing) throw new Error("outing_required");
  if (!file) throw new Error("photo_required");
  const id = createId();
  const uploadedAt = new Date().toISOString();
  let photoPath = "";
  let photoUrl = "";
  let thumbnailPath = "";
  let thumbnailUrl = "";
  let dataUrl = "";

  if (remoteStore) {
    const blob = await preparePhotoBlobForUpload(
      file,
      options.maxSize || 640,
      options.quality || 0.58,
      options.targetBytes || 120000
    );
    photoPath = createOutingPhotoPath(outing.studentId, outing.id, id);
    const { error: uploadError } = await remoteStore.storage
      .from(OUTING_PHOTO_BUCKET)
      .upload(photoPath, blob, {
        cacheControl: "31536000",
        contentType: blob.type || "image/jpeg",
        upsert: false,
      });
    if (uploadError) throw uploadError;
    const { data } = remoteStore.storage.from(OUTING_PHOTO_BUCKET).getPublicUrl(photoPath);
    photoUrl = data?.publicUrl || "";
    dataUrl = "";
  } else {
    dataUrl = await compressImage(file);
  }

  return {
    id,
    type,
    name: file.name || "",
    dataUrl,
    photoPath,
    photoUrl,
    thumbnailPath,
    thumbnailUrl,
    uploadedAt,
  };
}

function createOutingPhotoPath(studentId, outingId, photoId, variant = "original") {
  const suffix = variant === "thumb" ? "-thumb" : "";
  return `${getTodayDateKey()}/${String(studentId || "student")}/${String(outingId || "outing")}/${String(photoId || createId())}${suffix}.jpg`;
}

async function loadOutingPhotoForView(photo) {
  if (!photo) return photo;
  if (getOutingPhotoSrc(photo)) return photo;
  if (photo.photoPath && remoteStore) {
    const { data } = remoteStore.storage.from(OUTING_PHOTO_BUCKET).getPublicUrl(photo.photoPath);
    photo.photoUrl = data?.publicUrl || "";
    if (photo.photoUrl) return photo;
  }
  if (photo.id && remoteStore) {
    let { data, error } = await remoteStore
      .from("outing_photos")
      .select("data_url,photo_path,photo_url")
      .eq("id", photo.id)
      .maybeSingle();
    if (isMissingColumnError(error, "photo_path") || isMissingColumnError(error, "photo_url")) {
      const fallbackResult = await remoteStore
        .from("outing_photos")
        .select("data_url")
        .eq("id", photo.id)
        .maybeSingle();
      data = fallbackResult.data;
      error = fallbackResult.error;
    }
    if (error) throw error;
    photo.dataUrl = data?.data_url || photo.dataUrl || "";
    photo.photoPath = data?.photo_path || photo.photoPath || "";
    photo.photoUrl = data?.photo_url || photo.photoUrl || "";
    if (!photo.photoUrl && photo.photoPath) {
      const { data: publicData } = remoteStore.storage.from(OUTING_PHOTO_BUCKET).getPublicUrl(photo.photoPath);
      photo.photoUrl = publicData?.publicUrl || "";
    }
  }
  return photo;
}

async function openLoadedOutingPhotoModal(photo) {
  try {
    if (getOutingThumbnailSrc(photo)) {
      openPhotoModal(photo);
      return;
    }
    openPhotoModal(await loadOutingPhotoForView(photo));
  } catch (error) {
    console.error(error);
    notify("사진을 불러오지 못했습니다.");
  }
}

async function createAttendanceCheck(student, file, options = {}) {
  if (!student) throw new Error("student_required");
  if (!file) throw new Error("photo_required");
  const id = createId();
  const createdAt = new Date().toISOString();
  const checkDate = getTodayDateKey();
  const status = options.status || "present";
  const photo = createAttendancePhotoAssetPlaceholders(student.id, id);
  if (remoteStore) {
    const existingCheck = await fetchRemoteAttendanceCheck(student.id, checkDate);
    if (existingCheck) {
      attachAttendanceLocalPreview(existingCheck, file);
      upsertLocalAttendanceCheck(existingCheck);
      saveState();
      if (typeof options.onAttendanceSaved === "function") options.onAttendanceSaved(existingCheck);
      return finishAttendancePhotoUpload(existingCheck, file);
    }
  }
  if (!remoteStore) {
    Object.assign(photo, await uploadAttendancePhotoAssets(student.id, id, file));
  }

  const check = {
    id,
    studentId: student.id,
    studentName: student.name,
    className: student.className || state.settings.className || "오프라인반",
    checkDate,
    status,
    reason: String(options.reason || "").trim(),
    detail: String(options.detail || "").trim(),
    managerName: String(options.managerName || "").trim(),
    photoPath: photo.photoPath,
    photoUrl: photo.photoUrl,
    thumbnailPath: photo.thumbnailPath,
    thumbnailUrl: photo.thumbnailUrl,
    photoDataUrl: photo.photoDataUrl,
    originalName: file.name || "",
    createdAt,
  };
  attachAttendanceLocalPreview(check, file);

  if (remoteStore) {
    const attendanceRow = {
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
      photo_url: check.photoUrl || null,
      thumbnail_path: check.thumbnailPath || null,
      thumbnail_url: check.thumbnailUrl || null,
      photo_data_url: null,
      original_name: check.originalName || null,
      created_at: check.createdAt,
    };
    let inserted = false;
    const { error } = await remoteStore.from("attendance_checks").insert(attendanceRow);
    if (
      isMissingColumnError(error, "reason") ||
      isMissingColumnError(error, "detail") ||
      isMissingColumnError(error, "manager_name") ||
      isAttendanceManagerPermissionError(error)
    ) {
      const { error: fallbackError } = await remoteStore.from("attendance_checks").insert(stripAttendanceReasonColumnsFromRow(attendanceRow, error));
      if (isDuplicateAttendanceError(fallbackError)) {
        const existingCheck = await fetchRemoteAttendanceCheck(student.id, checkDate);
        if (existingCheck) {
          attachAttendanceLocalPreview(existingCheck, file);
          upsertLocalAttendanceCheck(existingCheck);
          saveState();
          if (typeof options.onAttendanceSaved === "function") options.onAttendanceSaved(existingCheck);
          return finishAttendancePhotoUpload(existingCheck, file);
        }
      }
      if (fallbackError) throw fallbackError;
      inserted = true;
    } else if (
      isMissingColumnError(error, "thumbnail_path") ||
      isMissingColumnError(error, "thumbnail_url")
    ) {
      const { error: fallbackError } = await remoteStore.from("attendance_checks").insert(stripAttendanceThumbnailColumnsFromRow(attendanceRow));
      if (isDuplicateAttendanceError(fallbackError)) {
        const existingCheck = await fetchRemoteAttendanceCheck(student.id, checkDate);
        if (existingCheck) {
          attachAttendanceLocalPreview(existingCheck, file);
          upsertLocalAttendanceCheck(existingCheck);
          saveState();
          if (typeof options.onAttendanceSaved === "function") options.onAttendanceSaved(existingCheck);
          return finishAttendancePhotoUpload(existingCheck, file);
        }
      }
      if (fallbackError) throw fallbackError;
      inserted = true;
    } else if (isDuplicateAttendanceError(error)) {
      const existingCheck = await fetchRemoteAttendanceCheck(student.id, checkDate);
      if (existingCheck) {
        attachAttendanceLocalPreview(existingCheck, file);
        upsertLocalAttendanceCheck(existingCheck);
        saveState();
        if (typeof options.onAttendanceSaved === "function") options.onAttendanceSaved(existingCheck);
        return finishAttendancePhotoUpload(existingCheck, file);
      }
      throw error;
    } else if (error) throw error;
    else inserted = true;

    if (inserted) {
      upsertLocalAttendanceCheck(check);
      saveState();
      if (typeof options.onAttendanceSaved === "function") options.onAttendanceSaved(check);
      return finishAttendancePhotoUpload(check, file);
    }
  }

  upsertLocalAttendanceCheck(check);
  saveState();
  return check;
}

async function fetchRemoteAttendanceCheck(studentId, checkDate) {
  if (!remoteStore) return null;
  const columns = [
    "id",
    "student_id",
    "student_name",
    "class_name",
    "check_date",
    "status",
    "reason",
    "detail",
    "manager_name",
    "photo_path",
    "photo_url",
    "thumbnail_path",
    "thumbnail_url",
    "arrival_photo_path",
    "arrival_photo_url",
    "arrival_thumbnail_path",
    "arrival_thumbnail_url",
    "arrival_original_name",
    "arrived_at",
    "photo_data_url",
    "original_name",
    "created_at",
  ].join(",");
  let result = await remoteStore
    .from("attendance_checks")
    .select(columns)
    .eq("student_id", String(studentId || "").trim())
    .eq("check_date", checkDate)
    .maybeSingle();

  if (
    isMissingColumnError(result.error, "reason") ||
    isMissingColumnError(result.error, "detail") ||
    isMissingColumnError(result.error, "manager_name") ||
    isAttendanceManagerPermissionError(result.error) ||
    isMissingColumnError(result.error, "thumbnail_path") ||
    isMissingColumnError(result.error, "thumbnail_url") ||
    isMissingColumnError(result.error, "arrival_photo_path") ||
    isMissingColumnError(result.error, "arrived_at")
  ) {
    const missingColumns = getUnavailableAttendanceColumns(result.error);
    const fallbackColumns = columns
      .split(",")
      .filter((column) => !missingColumns.includes(column))
      .join(",");
    result = await remoteStore
      .from("attendance_checks")
      .select(fallbackColumns)
      .eq("student_id", String(studentId || "").trim())
      .eq("check_date", checkDate)
      .maybeSingle();
  }

  if (result.error || !result.data) return null;
  return mapAttendanceCheckFromRemote(result.data);
}

function upsertLocalAttendanceCheck(check) {
  state.attendanceChecks = [
    check,
    ...(state.attendanceChecks || []).filter((item) => !(item.studentId === check.studentId && item.checkDate === check.checkDate)),
  ];
}

function isDuplicateAttendanceError(error) {
  if (!error) return false;
  const text = [error.message, error.details, error.hint, error.code].filter(Boolean).join(" ").toLowerCase();
  return text.includes("23505") || text.includes("duplicate key") || text.includes("attendance_checks_student_id_check_date");
}

function createPreArrivalReasonCheck(student, file, reason, detail, options = {}) {
  return createAttendanceCheck(student, file, {
    status: "pre_arrival_reason",
    reason,
    detail,
    ...options,
  });
}

function createAttendancePhotoAssetPlaceholders(studentId, checkId) {
  return {
    photoPath: createAttendancePhotoPath(studentId, checkId),
    photoUrl: "",
    thumbnailPath: "",
    thumbnailUrl: "",
    photoDataUrl: "",
  };
}

function attachAttendanceLocalPreview(check, file) {
  if (!check || !file || !window.URL?.createObjectURL) return;
  const previewUrl = window.URL.createObjectURL(file);
  Object.defineProperties(check, {
    _localPhotoUrl: { value: previewUrl, configurable: true },
  });
}

function clearAttendanceLocalPreview(check) {
  if (!check?._localPhotoUrl || !window.URL?.revokeObjectURL) return;
  window.URL.revokeObjectURL(check._localPhotoUrl);
  delete check._localPhotoUrl;
}

async function finishAttendancePhotoUpload(check, file) {
  if (!remoteStore || !check || !file) return check;
  try {
    const photo = await uploadAttendancePhotoAssets(check.studentId, check.id, file, {
      photoPath: check.photoPath,
      thumbnailPath: check.thumbnailPath,
    });
    const current = (state.attendanceChecks || []).find((item) => item.id === check.id) || check;
    current.photoPath = photo.photoPath || current.photoPath || "";
    current.photoUrl = photo.photoUrl || current.photoUrl || "";
    current.thumbnailPath = photo.thumbnailPath || current.thumbnailPath || "";
    current.thumbnailUrl = photo.thumbnailUrl || current.thumbnailUrl || "";
    current.photoDataUrl = "";
    clearAttendanceLocalPreview(current);
    upsertLocalAttendanceCheck(current);
    saveState();
    return current;
  } catch (error) {
    error.attendanceSaved = true;
    error.attendanceCheck = check;
    throw error;
  }
}

async function completePreArrivalAttendanceCheck(student, check, file) {
  if (!student) throw new Error("student_required");
  if (!check || check.status !== "pre_arrival_reason") throw new Error("pre_arrival_check_required");
  if (!file) throw new Error("photo_required");
  const arrivedAt = new Date().toISOString();
  const photo = await uploadAttendancePhotoAssets(student.id, `${check.id}-arrival`, file);
  const nextCheck = {
    ...check,
    status: "pre_arrival_verified",
    arrivalPhotoPath: photo.photoPath,
    arrivalPhotoUrl: photo.photoUrl,
    arrivalThumbnailPath: photo.thumbnailPath,
    arrivalThumbnailUrl: photo.thumbnailUrl,
    arrivalOriginalName: file.name || "",
    arrivedAt,
  };

  if (remoteStore) {
    const attendanceRow = {
      status: nextCheck.status,
      arrival_photo_path: nextCheck.arrivalPhotoPath || null,
      arrival_photo_url: nextCheck.arrivalPhotoUrl || null,
      arrival_thumbnail_path: nextCheck.arrivalThumbnailPath || null,
      arrival_thumbnail_url: nextCheck.arrivalThumbnailUrl || null,
      arrival_original_name: nextCheck.arrivalOriginalName || null,
      arrived_at: nextCheck.arrivedAt || null,
    };
    const { error } = await remoteStore
      .from("attendance_checks")
      .update(attendanceRow)
      .eq("id", nextCheck.id)
      .eq("student_id", String(student.id || "").trim())
      .eq("check_date", nextCheck.checkDate);
    if (
      isMissingColumnError(error, "arrival_photo_path") ||
      isMissingColumnError(error, "arrived_at")
    ) {
      const { error: fallbackError } = await remoteStore
        .from("attendance_checks")
        .update({ status: "present" })
        .eq("id", nextCheck.id)
        .eq("student_id", String(student.id || "").trim())
        .eq("check_date", nextCheck.checkDate);
      if (fallbackError) throw fallbackError;
      nextCheck.status = "present";
    } else if (error) throw error;
  }

  upsertLocalAttendanceCheck(nextCheck);
  saveState();
  return nextCheck;
}

async function uploadAttendancePhotoAssets(studentId, checkId, file, options = {}) {
  const compressedBlob = await preparePhotoBlobForUpload(file, 560, 0.52, 60000);
  let photoPath = "";
  let photoUrl = "";
  let thumbnailPath = "";
  let thumbnailUrl = "";
  let photoDataUrl = remoteStore ? "" : await blobToDataUrl(compressedBlob);

  if (remoteStore) {
    photoPath = options.photoPath || createAttendancePhotoPath(studentId, checkId);
    thumbnailPath = options.thumbnailPath || "";
    const { error: uploadError } = await remoteStore.storage
      .from(ATTENDANCE_PHOTO_BUCKET)
      .upload(photoPath, compressedBlob, {
        cacheControl: "31536000",
        contentType: compressedBlob.type || "image/jpeg",
        upsert: false,
      });
    if (uploadError && !isDuplicateStorageObjectError(uploadError)) throw uploadError;
    const { data } = remoteStore.storage.from(ATTENDANCE_PHOTO_BUCKET).getPublicUrl(photoPath);
    photoUrl = data?.publicUrl || "";
    thumbnailUrl = "";
    photoDataUrl = "";
  }

  return { photoPath, photoUrl, thumbnailPath, thumbnailUrl, photoDataUrl };
}

function isDuplicateStorageObjectError(error) {
  if (!error) return false;
  const text = [error.message, error.error, error.statusCode, error.name].filter(Boolean).join(" ").toLowerCase();
  return text.includes("duplicate") || text.includes("already exists") || text.includes("409");
}

function createAttendancePhotoPath(studentId, checkId, variant = "original") {
  const suffix = variant === "thumb" ? "-thumb" : "";
  return `${getTodayDateKey()}/${String(studentId || "student")}/${checkId}${suffix}.jpg`;
}

function dataUrlToBlob(dataUrl) {
  const [meta, content] = String(dataUrl || "").split(",");
  const mime = /data:([^;]+)/.exec(meta || "")?.[1] || "image/jpeg";
  const binary = atob(content || "");
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function compressImage(file, maxSize = 960, quality = 0.68, targetBytes = 240000) {
  if (!file.type.startsWith("image/")) return readFile(file);

  const blob = await compressImageBlob(file, maxSize, quality, targetBytes);
  return blobToDataUrl(blob);
}

async function preparePhotoBlobForUpload(file, maxSize = 960, quality = 0.68, targetBytes = 240000) {
  try {
    return await compressImageBlob(file, maxSize, quality, targetBytes);
  } catch (error) {
    if (canUploadOriginalPhotoAfterCompressionFailure(file, error)) return file;
    throw error;
  }
}

function canUploadOriginalPhotoAfterCompressionFailure(file, error) {
  return (
    remoteStore &&
    file instanceof Blob &&
    file.size > 0 &&
    file.size <= ORIGINAL_PHOTO_FALLBACK_MAX_BYTES &&
    (isPhotoCompressionMemoryError(error) || isPhotoCompressionDecodeError(error))
  );
}

function isPhotoCompressionMemoryError(error) {
  const text = getSharedErrorText(error);
  return text.includes("memory") || text.includes("allocation") || text.includes("out of memory");
}

function isPhotoCompressionDecodeError(error) {
  const text = getSharedErrorText(error);
  return text.includes("decode") || text.includes("image") || text.includes("load") || text.includes("photo_decode_timeout") || error instanceof Event;
}

function getSharedErrorText(error) {
  return [error?.message, error?.details, error?.hint, error?.code, error?.error, error?.statusCode, error?.name]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

async function compressImageBlob(file, maxSize = 960, quality = 0.68, targetBytes = 240000) {
  if (!file.type.startsWith("image/")) return file;

  const sourceUrl = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  let currentMaxSize = maxSize;
  let currentQuality = quality;
  let output = file;
  let image = null;

  try {
    image = await loadImage(sourceUrl);
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const scale = Math.min(1, currentMaxSize / Math.max(image.width, image.height));
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("photo_canvas_unavailable");
      context.drawImage(image, 0, 0, width, height);
      output = await canvasToBlob(canvas, currentQuality);
      if (output.size <= targetBytes) return output;
      currentQuality = Math.max(0.42, currentQuality - 0.08);
      if (attempt >= 3) currentMaxSize = Math.max(520, Math.round(currentMaxSize * 0.82));
    }
    return output;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    if (image) image.src = "";
    URL.revokeObjectURL(sourceUrl);
  }
}

function canvasToBlob(canvas, quality) {
  if (!canvas.toBlob) {
    return Promise.resolve(dataUrlToBlob(canvas.toDataURL("image/jpeg", quality)));
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("photo_encode_failed"));
    }, "image/jpeg", quality);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function estimateDataUrlBytes(dataUrl) {
  const base64 = String(dataUrl || "").split(",")[1] || "";
  return Math.ceil((base64.length * 3) / 4);
}

function loadImage(src, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timer = window.setTimeout(() => {
      image.onload = null;
      image.onerror = null;
      image.src = "";
      reject(new Error("photo_decode_timeout"));
    }, timeoutMs);
    image.onload = () => {
      window.clearTimeout(timer);
      resolve(image);
    };
    image.onerror = (error) => {
      window.clearTimeout(timer);
      reject(error);
    };
    image.src = src;
  });
}

function makeUrl(route) {
  return location.href.split("#")[0] + "#" + route;
}

function makeStudentUrl(route) {
  const base = location.href.split("#")[0].replace(/teacher\.html$/i, "index.html");
  return base + "#" + route;
}

function formatTime(value) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function getReturnPhotoUploadedAt(outing) {
  const returnPhotos = (outing?.photos || [])
    .filter((photo) => photo.type === "복귀 인증" && photo.uploadedAt)
    .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
  return returnPhotos[0]?.uploadedAt || "";
}

function getOutingReturnedAt(outing) {
  return outing?.returnedAt || getReturnPhotoUploadedAt(outing);
}

function normalizeOutingPhotosByType(photos = []) {
  const latestByType = new Map();
  photos.forEach((photo) => {
    const key = photo?.type ? `type:${photo.type}` : `id:${photo?.id || createId()}`;
    const current = latestByType.get(key);
    if (!current || new Date(photo?.uploadedAt || 0) >= new Date(current?.uploadedAt || 0)) {
      latestByType.set(key, photo);
    }
  });
  return [...latestByType.values()].sort((a, b) => new Date(a?.uploadedAt || 0) - new Date(b?.uploadedAt || 0));
}

function formatDateKey(value) {
  if (!value) return "?좎쭨 ?놁쓬";
  return new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).format(new Date(value));
}

function formatExpectedReturn(value) {
  if (!value) return "-";
  return String(value).slice(0, 5);
}

function formatDateCompact(value) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function isToday(value) {
  if (!value) return false;
  const date = new Date(value);
  const today = new Date();
  return date.toDateString() === today.toDateString();
}

function notify(message) {
  toast.textContent = message;
  toast.classList.add("show");
  window.setTimeout(() => toast.classList.remove("show"), 2400);
}

function openPhotoModal(photo) {
  closePhotoModal();
  const details = Array.isArray(photo.details) ? photo.details.filter(Boolean) : [];
  const src = getPhotoModalSrc(photo);
  const modal = el("div", { className: "photo-modal", role: "dialog", ariaModal: "true" }, [
    el("button", { className: "photo-modal-backdrop", type: "button", ariaLabel: "사진 닫기" }),
    el("div", { className: "photo-modal-panel" }, [
      el("div", { className: "photo-modal-head" }, [
        el("div", {}, [
          el("strong", {}, photo.type || "사진"),
          el("span", {}, formatTime(photo.uploadedAt)),
        ]),
        button("닫기", "mini-btn", "button", closePhotoModal),
      ]),
      details.length
        ? el(
            "div",
            { className: "photo-modal-details" },
            details.map((detail) => el("p", {}, detail))
          )
        : null,
      el("img", { src, alt: photo.type || "인증 사진" }),
    ]),
  ]);

  modal.querySelector(".photo-modal-backdrop").addEventListener("click", closePhotoModal);
  document.body.appendChild(modal);
  document.addEventListener("keydown", closePhotoModalOnEscape);
}

function openUnreleasedModal(featureName = "해당 기능") {
  openInfoModal({
    title: "준비 중인 기능입니다",
    content: el("p", {}, featureName + " 기능은 추후 업데이트 예정입니다."),
  });
}

function openInfoModal({
  title,
  content,
  className = "",
  confirmLabel = "확인",
  onConfirm = closeInfoModal,
  confirmDisabled = false,
  showConfirm = true,
  dismissible = true,
}) {
  closeLoadingModal();
  closeInfoModal();
  const confirmButton = showConfirm
    ? button(confirmLabel, "btn secondary", "button", onConfirm)
    : null;
  if (confirmButton) confirmButton.disabled = confirmDisabled;
  const backdrop = dismissible
    ? el("button", { className: "info-modal-backdrop", type: "button", ariaLabel: "안내 닫기" })
    : el("div", { className: "info-modal-backdrop", "aria-hidden": "true" });
  if (dismissible) backdrop.addEventListener("click", closeInfoModal);
  const modal = el("div", { className: "info-modal", role: "dialog", ariaModal: "true" }, [
    backdrop,
    el("div", { className: ("info-modal-panel " + className).trim() }, [
      el("strong", {}, title),
      content,
      confirmButton,
    ].filter(Boolean)),
  ]);
  document.body.appendChild(modal);
  if (dismissible) document.addEventListener("keydown", closeInfoModalOnEscape);
  return { modal, confirmButton };
}

function openLoadingModal(title, message) {
  resetStudentPullRefresh();
  closeLoadingModal();
  const modal = el("div", { className: "loading-modal", role: "alertdialog", ariaModal: "true", ariaLive: "assertive" }, [
    el("div", { className: "loading-modal-backdrop" }),
    el("div", { className: "loading-modal-panel" }, [
      el("span", { className: "loading-spinner", ariaHidden: "true" }),
      el("strong", {}, title || "처리 중"),
      el("p", {}, message || "잠시만 기다려주세요."),
    ]),
  ]);
  document.body.appendChild(modal);
}

function closeLoadingModal() {
  document.querySelectorAll(".loading-modal").forEach((modal) => modal.remove());
  resetStudentPullRefresh();
}

function closeInfoModal() {
  document.querySelectorAll(".info-modal").forEach((modal) => {
    if (modal.contains(document.activeElement)) document.activeElement.blur();
    modal.remove();
  });
  document.removeEventListener("keydown", closeInfoModalOnEscape);
  resetStudentPullRefresh();
}

function closeInfoModalOnEscape(event) {
  if (event.key === "Escape") closeInfoModal();
}

function closePhotoModal() {
  document.querySelector(".photo-modal")?.remove();
  document.removeEventListener("keydown", closePhotoModalOnEscape);
}

function closePhotoModalOnEscape(event) {
  if (event.key === "Escape") closePhotoModal();
}

function focusSection(id) {
  const section = document.getElementById(id);
  if (!section) return;
  section.scrollIntoView({ behavior: "smooth", block: "start" });
  const firstField = section.querySelector("input, select, textarea, button");
  if (firstField) firstField.focus({ preventScroll: true });
}

async function copyText(text) {
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const helper = el("textarea", { value: text, style: "position:fixed;left:-9999px;top:0" });
  document.body.appendChild(helper);
  helper.select();
  document.execCommand("copy");
  helper.remove();
}

function seedDemo() {
  if (!state.students.some((student) => student.id === "240001")) {
    state.students.push(
      { id: "240001", name: "홍길동", className: "오프라인반", createdAt: new Date().toISOString() },
      { id: "240002", name: "김민지", className: "오프라인반", createdAt: new Date().toISOString() }
    );
  }
  if (!state.outings.length) {
    state.outings.push({
      id: createId(),
      studentId: "240001",
      studentName: "홍길동",
      className: "오프라인반",
      reason: "병원",
      detail: "근처 병원 진료",
      expectedReturn: "18:30",
      status: "requested",
      decision: "pending",
      teacherMemo: "",
      receiptNote: "",
      photos: [],
      createdAt: new Date().toISOString(),
      verifiedAt: null,
      returnedAt: null,
    });
  }
  saveState();
}
function createId() {
  return crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + "-" + Math.random().toString(16).slice(2);
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (key === "className") node.className = value;
    else if (key === "style") node.setAttribute("style", value);
    else if (key === "ariaModal") node.setAttribute("aria-modal", value);
    else if (key === "ariaLabel") node.setAttribute("aria-label", value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  });

  const items = Array.isArray(children) ? children : [children];
  items.flat().forEach((child) => {
    if (child === null || child === undefined || child === "") return;
    node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  });
  return node;
}




