const assert = require("node:assert/strict");
const fs = require("node:fs");

const appSource = fs.readFileSync("app.js", "utf8").replace(/\r\n/g, "\n");
const sharedSource = fs.readFileSync("shared.js", "utf8").replace(/\r\n/g, "\n");
const teacherSource = fs.readFileSync("teacher-students.js", "utf8");
const studentResetApiSource = fs.readFileSync("api/student-reset-registration.js", "utf8");
const teacherResetApiSource = fs.readFileSync("api/reset-student-registration.js", "utf8");

assert.match(appSource, /await registerStudentDeviceWithServer\(/);
assert.match(appSource, /registration\.error === "device_limit_reached"/);
assert.match(appSource, /registration\.error === "student_device_store_unavailable" \|\| registration\.httpStatus >= 500/);
assert.match(appSource, /saveState\(\{ skipRemote: true \}\);/);
assert.doesNotMatch(
  appSource.match(/form\.addEventListener\("submit"[\s\S]*?return el\("div", \{ className: "grid student-view"/)?.[0] || "",
  /addStudentRegistrationEvent/,
  "the client must not duplicate the registration event written by the server"
);

assert.match(sharedSource, /async function reconcileCurrentStudentDeviceWithServer/);
assert.match(sharedSource, /response\.status !== 403 \|\| data\.error !== "device_not_active"/);
assert.match(sharedSource, /console\.warn\("Student device validation was skipped\."/);
assert.match(sharedSource, /delete state\.settings\.studentProfiles\[studentId\]/);
assert.match(
  sharedSource,
  /const deviceValidationChanged = await reconcileCurrentStudentDeviceWithServer\(\{[\s\S]*?if \(shouldPauseStudentRemoteRefresh\(\)\)/,
  "device validation must run before draft-protection pauses the full refresh"
);
assert.match(
  sharedSource,
  /function applyStudentOutingRealtimeChange\([\s\S]*?activeOutingDeleted[\s\S]*?notify\("관리자가 현재 외출 신청을 삭제했습니다\."\)/,
  "a realtime change must immediately apply an active outing deletion"
);
assert.match(sharedSource, /const STUDENT_DEVICE_VALIDATION_INTERVAL_MS = 5 \* 60 \* 1000;/);
assert.match(sharedSource, /function scheduleStudentDeviceRealtimeValidation\([\s\S]*reconcileCurrentStudentDeviceWithServer\(\{ force: true \}\)/);
assert.match(appSource, /async function openStudentDeviceManager/);
assert.match(appSource, /async function revokeStudentDevice/);
assert.match(teacherSource, /async function openTeacherStudentDeviceManager/);
assert.match(teacherSource, /async function revokeTeacherStudentDevice/);
assert.match(
  teacherSource,
  /const hasAppRegistration = Boolean\([\s\S]*hasAppRegistration[\s\S]*button\("비밀번호 초기화", "student-action-menu-item danger", "button", \(\) => openStudentPasswordResetModal\(student\.id\)\)/,
  "student management must expose an individual password reset action"
);
assert.match(
  teacherSource,
  /function openStudentPasswordResetModal\([\s\S]*기존에 등록된 모든 기기도 함께 해제[\s\S]*async function resetStudentPassword/,
  "the password reset confirmation must explain that registered devices are revoked"
);
assert.match(
  teacherSource,
  /async function resetStudentPassword\([\s\S]*fetch\("\/api\/reset-student-registration"[\s\S]*student\.passwordHash = ""[\s\S]*student\.deviceToken = ""/,
  "password reset must clear both the server registration and local credentials"
);
assert.match(studentResetApiSource, /rpc\/reset_student_devices/);
assert.match(teacherResetApiSource, /rpc\/reset_student_devices/);
assert.match(teacherResetApiSource, /p_reason: "관리자 비밀번호 초기화"/);
assert.match(
  sharedSource,
  /if \(APP_MODE !== "student"\) \{\s*const registeredStudents/,
  "student saves must not rewrite the legacy students.device_token field"
);

const validationFunctionSource = sharedSource
  .match(/async function reconcileCurrentStudentDeviceWithServer\([\s\S]*?\n}\n\nfunction hasActiveStudentExamDraft/)?.[0]
  .replace(/\n\nfunction hasActiveStudentExamDraft[\s\S]*$/, "");
assert.ok(validationFunctionSource, "student device validation function should be available");

function createValidator(state, fetchImpl) {
  const getStudentProfile = (studentId) => state.settings.studentProfiles[studentId];
  const fakeConsole = { warn() {} };
  return new Function(
    "state",
    "getStudentProfile",
    "fetch",
    "console",
    "navigator",
    "isStandaloneStudentApp",
    `const APP_MODE = "student";
     const STUDENT_DEVICE_VALIDATION_INTERVAL_MS = 300000;
     let studentDeviceValidationAttemptedAt = 0;
     const STUDENT_DEVICE_REVOKED_MESSAGE = "revoked", STUDENT_ENROLLMENT_ENDED_MESSAGE = "ended";
     let studentDeviceLogoutMessage = "";
     ${validationFunctionSource};
     reconcileCurrentStudentDeviceWithServer.message = () => studentDeviceLogoutMessage;
     return reconcileCurrentStudentDeviceWithServer;`
  )(
    state,
    getStudentProfile,
    fetchImpl,
    fakeConsole,
    { userAgent: "test-agent" },
    () => true
  );
}

function createAuthState() {
  return {
    settings: {
      studentAuthId: "18001",
      lastStudentId: "18001",
      studentProfiles: {
        "18001": { deviceToken: "device-token" },
      },
    },
  };
}

(async () => {
  const networkState = createAuthState();
  const networkValidator = createValidator(networkState, async () => {
    throw new Error("offline");
  });
  assert.equal(await networkValidator({ force: true }), false);
  assert.ok(networkState.settings.studentProfiles["18001"], "network failures must preserve local auth");

  const retryState = createAuthState();
  let retryAttempts = 0;
  const retryValidator = createValidator(retryState, async () => {
    retryAttempts += 1;
    if (retryAttempts === 1) throw new Error("offline");
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, valid: true, deviceId: "device-after-retry", activeCount: 1 }),
    };
  });
  assert.equal(await retryValidator(), false);
  assert.equal(await retryValidator(), false);
  assert.equal(retryAttempts, 2, "a failed validation must be retried on the next refresh cycle");
  assert.equal(retryState.settings.studentProfiles["18001"].deviceId, "device-after-retry");

  const validState = createAuthState();
  const validValidator = createValidator(validState, async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, valid: true, deviceId: "device-1", activeCount: 2 }),
  }));
  assert.equal(await validValidator({ force: true }), false);
  assert.equal(validState.settings.studentProfiles["18001"].deviceId, "device-1");
  assert.equal(validState.settings.studentProfiles["18001"].deviceActiveCount, 2);

  const revokedState = createAuthState();
  const revokedValidator = createValidator(revokedState, async () => ({
    ok: false,
    status: 403,
    json: async () => ({ ok: false, error: "device_not_active" }),
  }));
  assert.equal(await revokedValidator({ force: true }), true);
  assert.equal(revokedState.settings.studentAuthId, "");
  assert.equal(revokedState.settings.studentProfiles["18001"], undefined);
  assert.equal(revokedValidator.message(), "revoked");

  const endedState = createAuthState();
  const endedValidator = createValidator(endedState, async () => ({
    ok: false,
    status: 403,
    json: async () => ({ ok: false, error: "device_not_active", enrollmentEnded: true }),
  }));
  assert.equal(await endedValidator({ force: true }), true);
  assert.equal(endedState.settings.studentAuthId, "");
  assert.equal(endedValidator.message(), "ended");

  console.log("student device client tests passed");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
