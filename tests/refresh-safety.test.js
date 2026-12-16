const assert = require("node:assert/strict");
const fs = require("node:fs");

const source = fs.readFileSync("shared.js", "utf8").replace(/\r\n/g, "\n");
const studentSource = fs.readFileSync("student.js", "utf8");
const schemaSource = fs.readFileSync("supabase/schema.sql", "utf8");
const outingSyncMigrationSource = fs.readFileSync("supabase/add-outing-sync-indexes.sql", "utf8");
const peerFunctionSource = source.match(/function getStudentRemotePeerIds\([\s\S]*?\n}\n\nasync function loadStudentGradesRefreshSnapshot/)?.[0]
  .replace(/\n\nasync function loadStudentGradesRefreshSnapshot[\s\S]*$/, "");
const snapshotFunctionSource = source.match(/function applyStudentGradesRefreshSnapshot\([\s\S]*?\n}\n\nasync function refreshStudentGradesStateFromRemote/)?.[0]
  .replace(/\n\nasync function refreshStudentGradesStateFromRemote[\s\S]*$/, "");

assert.ok(peerFunctionSource, "getStudentRemotePeerIds source should be available");
assert.ok(snapshotFunctionSource, "applyStudentGradesRefreshSnapshot source should be available");
{
  const start = source.indexOf("function isStudentPullRefreshDisabled()");
  const pullSource = source.slice(start, source.indexOf("function onStudentPullEnd()", start));
  const startPull = new Function("currentRoute", `
    let studentPullStartY = 0, studentPullDistance = 0, studentPullPointerId = null;
    const isRemoteLoading = false, isRemoteSaving = false, hasPendingRemoteSave = false;
    const getStudentScrollTop = () => 0, shouldPauseStudentRemoteRefresh = () => false, isStudentInteractiveTarget = () => false;
    ${pullSource}
    onStudentPullStart({ touches: [{ clientY: 50 }] });
    const touch = studentPullStartY;
    studentPullStartY = 0;
    onStudentPullPointerStart({ pointerType: "touch", pointerId: 1, clientY: 50 });
    return [touch, studentPullStartY];
  `);
  for (const route of ["study-cafe", "study-timer"]) assert.deepEqual(startPull(route), [0, 0], `${route} must not pull to refresh`);
  for (const route of ["home", "study-todo", "grades", "mypage"]) assert.deepEqual(startPull(route), [50, 50], `${route} must keep pull to refresh`);
}
assert.match(
  source,
  /if \(!submissionAnswerResult\.error && !submissionAnswerResult\.skipped\) state\.submissionAnswers/,
  "a skipped answer query must preserve cached submission answers"
);
assert.match(
  source,
  /if \(!examResult\.error && !examResult\.skipped\) state\.exams/,
  "cached exam data must not be replaced by a skipped query"
);
assert.match(
  source,
  /catch \(error\) \{\s*studentExamDataLastLoadedAt = 0;\s*console\.error\("Failed to refresh student grade data"/,
  "a scoped refresh failure must force the next cycle back to a full refresh"
);
assert.match(
  source,
  /const shouldLoadLegacyStudentGradeData = !skipStudentGrades && APP_MODE === "student" && scopedStudentId && !STUDENT_SCOPED_REFRESH_ENABLED/,
  "the emergency switch must restore the legacy student grade queries"
);
assert.match(
  source,
  /if \(!skipStudentGrades && APP_MODE === "student" && scopedStudentId && STUDENT_SCOPED_REFRESH_ENABLED\)/,
  "student query scoping must be disabled by the emergency switch"
);
assert.match(
  source,
  /const snapshot = await loadStudentGradesRefreshSnapshot\(scopedStudentId\);\s*if \(hasActiveStudentExamDraft\(\)\) return false;/,
  "a late scoped response must not overwrite an active answer draft"
);
assert.match(
  source,
  /const preserveActiveExamState = hasActiveStudentExamDraft\(\);[\s\S]*if \(!preserveActiveExamState\) \{[\s\S]*state\.examSubmissions/,
  "a late full response must preserve active submission state"
);
assert.match(
  source,
  /if \(studentExamDraft\?\.saving\) return true;\s*return currentRoute === "grades" && Boolean\(studentExamDraft\?\.sectionId\);/,
  "saving must remain protected even if the student navigates away from the grade route"
);
assert.match(
  source,
  /function scheduleStudentLocalSnapshotSave\(\)[\s\S]*requestIdleCallback\(saveSnapshot, \{ timeout: 5000 \}\)/,
  "background snapshots should be deferred to browser idle time"
);
assert.match(
  source,
  /if \(hasActiveStudentExamDraft\(\) \|\| isRemoteSaving \|\| hasPendingRemoteSave\) return;\s*saveStateToLocalStorage\(\);/,
  "background snapshots must not serialize state while answers or remote writes are active"
);
assert.match(
  source,
  /\.on\("postgres_changes", \{[\s\S]*table: "outings",[\s\S]*filter: `student_id=eq\.\$\{studentId\}`/,
  "student outing changes should use a student-scoped realtime subscription"
);
assert.doesNotMatch(
  source,
  /STUDENT_OUTING_REFRESH_INTERVAL_MS|scheduleStudentOutingRefresh/,
  "student outings must not add a short-interval polling loop"
);
assert.match(
  source,
  /const STUDENT_AUTO_REFRESH_INTERVAL_MS = 5 \* 60 \* 1000;/,
  "the general student refresh must remain a low-frequency safety fallback"
);
assert.match(
  source,
  /const STUDENT_GRADES_REFRESH_INTERVAL_MS = 30 \* 1000;/,
  "students actively viewing grades should retain a scoped refresh cadence"
);
assert.match(
  source,
  /function scheduleStudentRouteRemoteRefresh\(\)[\s\S]*\["study-todo", "study-cafe", "study-timer", "study-ranking", "study-character"\]\.includes\(currentRoute\)[\s\S]*scheduleStudentAutoRefresh\(\);[\s\S]*return;/,
  "study cafe routes must not trigger the redundant full student refresh after navigation"
);
assert.match(
  source,
  /function isStudentInteractiveTarget\(target\)[\s\S]*?button, a,[\s\S]*?\[role='dialog'\],[\s\S]*?\[role='alertdialog'\]/,
  "touches on modal controls must not begin the pull-to-refresh gesture"
);
assert.match(
  source,
  /function shouldPauseStudentRemoteRefresh\(\)[\s\S]*?hasOpenAppModal\(\)/,
  "student refresh gestures must pause while an app modal is open"
);
assert.match(
  source,
  /function openInfoModal\([\s\S]*?closeLoadingModal\(\);[\s\S]*?closeInfoModal\(\);/,
  "opening the next information modal must remove a stale loading overlay"
);
assert.match(
  source,
  /function closeLoadingModal\(\)[\s\S]*?querySelectorAll\("\.loading-modal"\)[\s\S]*?resetStudentPullRefresh\(\)/,
  "closing loading UI must remove every overlay and reset the top refresh indicator"
);
assert.match(
  source,
  /function closeInfoModal\(\)[\s\S]*?resetStudentPullRefresh\(\)/,
  "closing an information modal must clear an interrupted pull-to-refresh indicator"
);
assert.match(
  source,
  /const nextOuting = existing \|\| mapped;[\s\S]*Object\.assign\(nextOuting, mapped/,
  "realtime updates must preserve the outing object used by an in-flight photo upload"
);
assert.match(
  source,
  /function ensureTeacherOutingRealtimeSubscription\(\)[\s\S]*channel\("teacher-critical-outings"\)[\s\S]*table: "outings"/,
  "the administrator must receive new outing rows without waiting for the fallback polling interval"
);
assert.match(
  source,
  /function ensureTeacherOutingRealtimeSubscription\(\)[\s\S]*table: "outing_photos"[\s\S]*applyTeacherOutingPhotoRealtimeChange/,
  "the administrator must receive new outing photos without waiting for the fallback polling interval"
);
assert.match(
  source,
  /async function stopTeacherOutingRealtimeSync\(\)[\s\S]*removeEventListener[\s\S]*removeChannel/,
  "teacher logout must stop timers, listeners, and the realtime channel"
);
assert.match(
  source,
  /function scheduleTeacherOutingRefresh\([\s\S]*if \(!teacherAuth\.authenticated\)[\s\S]*finally \{\s*if \(teacherAuth\.authenticated\) scheduleTeacherOutingRefresh\(\)/,
  "an in-flight administrator refresh must not recreate its timer after logout"
);
assert.match(
  source,
  /const TEACHER_OUTING_REALTIME_REFRESH_INTERVAL_MS = 30000;[\s\S]*function getTeacherOutingRefreshInterval\(\)[\s\S]*teacherOutingRealtimeConnected/,
  "connected administrator clients must reduce full-table fallback polling"
);
assert.match(
  source,
  /function scheduleTeacherOutingRealtimeRender\(\)[\s\S]*clearTimeout\(teacherOutingRenderTimer\)[\s\S]*TEACHER_OUTING_RENDER_DEBOUNCE_MS/,
  "bursts of administrator realtime events must be rendered as one batch"
);
assert.doesNotMatch(
  source.match(/function applyTeacherOutingRealtimeChange\(payload\)[\s\S]*?\n}\n\nfunction scheduleTeacherOutingResumeRefresh/)?.[0] || "",
  /saveStateToLocalStorage\(\)|\brender\(\)/,
  "individual administrator realtime events must not synchronously serialize and rebuild the page"
);
assert.match(
  source,
  /async function saveNewOutingRequestToRemote\(outing\)[\s\S]*\.from\("outings"\)[\s\S]*\.upsert\(\{[\s\S]*status: "requested",[\s\S]*decision: "pending"/,
  "new outing requests must be written directly instead of waiting behind a full-state save"
);
assert.ok(
  studentSource.indexOf("await saveNewOutingRequestToRemote(outing)") < studentSource.indexOf("state.outings = state.outings.filter"),
  "the student UI must wait for the direct insert before reporting a successful request"
);
assert.match(
  studentSource,
  /state\.outings = state\.outings\.filter\(\(item\) => item\.id !== outing\.id\);\s*state\.deletedOutings = state\.deletedOutings\.filter/,
  "a realtime insert racing the direct response must not duplicate the local outing"
);
assert.match(
  studentSource,
  /const savedDirectly = await saveNewOutingRequestToRemote\(outing\);[\s\S]*saveState\(\{ skipRemote: savedDirectly \}\)/,
  "a successful direct insert must not trigger the legacy full-state save"
);
assert.match(
  studentSource,
  /function getStudentSectionSubmission\(studentId, sectionId\)[\s\S]*state\.examSubmissions[\s\S]*submission\.studentId === studentId && submission\.examSectionId === sectionId/,
  "draft weekly submissions must remain discoverable so saved answers can be resumed"
);
assert.match(
  studentSource,
  /async function startStudentSectionAnswer\(section\)[\s\S]*await ensureStudentSubmissionAnswersLoaded\(submission, section, student\)[\s\S]*getStudentSavedAnswerDraft\(section, student, submission\)[\s\S]*getStudentFirstMissingAnswerPage\(visibleAnswers, answers\)/,
  "weekly answer entry must preload saved answers and open on the first missing question page"
);
assert.match(
  studentSource,
  /function getStudentSavedAnswerDraft\(section, student, submission\)[\s\S]*normalizeExamAnswerChoice\(answer\.selectedAnswer\)[\s\S]*answers\[Number\(answer\.questionNumber\)\] = selectedAnswer/,
  "resumed weekly drafts must preserve selected stored answers"
);
assert.match(
  schemaSource,
  /create index if not exists outings_student_created_at_idx\s*on public\.outings \(student_id, created_at desc\)/,
  "student outing fallback reads must have a matching compound index"
);
assert.match(
  schemaSource,
  /create index if not exists outing_photos_outing_uploaded_idx\s*on public\.outing_photos \(outing_id, uploaded_at asc\)/,
  "scoped outing-photo reads must have a matching compound index"
);
assert.match(
  outingSyncMigrationSource,
  /alter publication supabase_realtime add table public\.outings/,
  "the deployable migration must enable outing realtime delivery"
);
assert.match(
  outingSyncMigrationSource,
  /alter publication supabase_realtime add table public\.outing_photos/,
  "the deployable migration must enable outing photo realtime delivery"
);

function getStudentCohort(student) {
  const id = String(student?.id || "").trim();
  return /^\d{4,}$/.test(id) ? id.slice(0, -3) : "";
}

function normalizeCoastGuardTrack(track) {
  return String(track || "").trim().toLowerCase();
}

function createPeerSelector(state) {
  return new Function(
    "state",
    "getStudentCohort",
    "normalizeCoastGuardTrack",
    "isSameGradeRankingGroup",
    `${peerFunctionSource}; return getStudentRemotePeerIds;`
  )(
    state,
    getStudentCohort,
    normalizeCoastGuardTrack,
    (leftTrack, rightTrack) => normalizeCoastGuardTrack(leftTrack) === normalizeCoastGuardTrack(rightTrack)
  );
}

const students = [
  { id: "18001", track: "old-track" },
  { id: "18002", track: "new-track" },
  { id: "18003", track: "old-track" },
  { id: "19001", track: "new-track" },
];

const selectorWithLocalProfile = createPeerSelector({
  settings: {
    studentProfiles: {
      "18001": { track: "new-track" },
    },
  },
});

assert.deepEqual(
  selectorWithLocalProfile(students, "18001"),
  ["18001", "18003"],
  "weekly-grade peers must follow the same roster-track priority used by the grade calculation"
);

assert.deepEqual(
  selectorWithLocalProfile(students, "18001", { matchTrack: false }),
  ["18001", "18002", "18003"],
  "cohort-scoped fitness data must include every student in the same cohort"
);

const selectorWithoutLocalProfile = createPeerSelector({ settings: { studentProfiles: {} } });

assert.deepEqual(
  selectorWithoutLocalProfile(students, "18001"),
  ["18001", "18003"],
  "server track should be used when no local profile track exists"
);

assert.deepEqual(
  selectorWithLocalProfile(students, "18001", { currentTrack: "new-track" }),
  ["18001", "18002"],
  "an explicit track override should still be honored while keeping the current student included"
);

assert.deepEqual(
  selectorWithoutLocalProfile(students, "99999"),
  ["99999"],
  "a missing roster entry must fall back to the scoped student only"
);

function createSnapshotApplier(state) {
  return new Function("state", `${snapshotFunctionSource}; return applyStudentGradesRefreshSnapshot;`)(state);
}

const gradeState = {
  examSubmissions: ["existing-submission"],
  submissionAnswers: ["existing-answer"],
  finalExamScores: ["existing-final-score"],
  fitnessScores: ["existing-fitness-score"],
};
const applySnapshot = createSnapshotApplier(gradeState);

assert.equal(applySnapshot(null), false, "a missing snapshot must not change state");
assert.deepEqual(gradeState.submissionAnswers, ["existing-answer"]);

assert.equal(applySnapshot({
  examSubmissions: [],
  submissionAnswers: null,
  finalExamScores: ["new-final-score"],
  fitnessScores: null,
}), true);
assert.deepEqual(gradeState.examSubmissions, [], "an explicit empty result should clear that dataset");
assert.deepEqual(gradeState.submissionAnswers, ["existing-answer"], "an unavailable result must preserve cached answers");
assert.deepEqual(gradeState.finalExamScores, ["new-final-score"]);
assert.deepEqual(gradeState.fitnessScores, ["existing-fitness-score"], "an unavailable result must preserve cached fitness data");

console.log("refresh safety tests passed");
