const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { handleLocalQuestionBoard } = require("./local-question-board");
const { handleLocalStudyCafeFeedback } = require("./local-study-cafe-feedback");
const { isValidDateKey: isValidAttendanceDateKey, isValidAttendanceTime, normalizeAttendanceDateDeadlines } = require("./api/app-settings")._private;
const {
  createPhoneVerificationToken,
  getOfflineApplicationRegistrationNumberError,
  isValidPhone,
  normalizePhone,
  validatePhoneVerificationToken,
} = require("./api/lecture-applications")._private;
const {
  createSessionToken,
  getConfig: getTeacherAuthConfig,
  hasPermission,
  readCookie,
  readSessionToken,
  sessionCookie,
} = require("./api/teacher-auth-utils");

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const PHOTO_PREVIEW_NAME = /^[a-z0-9-]+$/.test(process.env.LOCAL_STUDENT_PHOTO_PREVIEW_NAME || '') ? process.env.LOCAL_STUDENT_PHOTO_PREVIEW_NAME : 'student-photo-preview';
const LOCAL_STATE_FILE = process.env.LOCAL_STUDENT_PHOTO_PREVIEW === "1"
  ? path.join(ROOT, ".tmp", `${PHOTO_PREVIEW_NAME}-state.json`)
  : path.join(ROOT, ".local-dev-state.json");
const LOCAL_LECTURE_APPLICATIONS_FILE = process.env.LOCAL_STUDENT_PHOTO_PREVIEW === "1"
  ? path.join(ROOT, ".tmp", `${PHOTO_PREVIEW_NAME}-applications.json`)
  : path.join(ROOT, ".local-lecture-applications.json");
const LOCAL_QUESTION_BOARD_FILE = path.join(ROOT, ".local-question-board.json");
const LOCAL_CURRICULUM_FILE = path.join(ROOT, ".local-curriculum.json");
const LOCAL_CURRICULUM_PROGRESS_FILE = path.join(ROOT, ".local-curriculum-progress.json");
const LOCAL_APP_SETTINGS_FILE = path.join(ROOT, ".local-app-settings.json");
const LOCAL_STUDENT_EXAM_NUMBERS_FILE = path.join(ROOT, ".local-student-exam-numbers.json");
const LOCAL_PHONE_VERIFICATION_SECRET = "local-development-phone-verification-secret-only";
const LOCAL_PHONE_VERIFICATION_TTL_MS = 3 * 60 * 1000;
const LOCAL_STUDENT_PREVIEW_COOKIE = "local_student_logged_out_preview";
const localPhoneVerifications = new Map();

loadEnv(path.join(ROOT, ".env"));
loadEnv(path.join(ROOT, ".env.local"));

const apiHandlers = {
  "/api/interview-auth": require("./api/interview-auth"),
  "/api/interview-prep": require("./api/interview-prep"),
  "/api/interview-preassignments": require("./api/interview-preassignments"),
  "/api/interview-ai": require("./api/interview-ai"),
  "/api/interview-life-followup": require("./api/interview-life-followup"),
  "/api/interview-ai-worker": require("./api/interview-ai-worker"),
  "/api/interview-exam": require("./api/interview-exam"),
  "/api/interview-live": require("./api/interview-live"),
  "/api/teacher-login": require("./api/teacher-login"),
  "/api/teacher-session": require("./api/teacher-session"),
  "/api/teacher-logout": require("./api/teacher-logout"),
  "/api/managers": require("./api/managers"),
  "/api/exam-files": require("./api/exam-files"),
  "/api/final-score-identities": require("./api/final-score-identities"),
  "/api/penalties": require("./api/penalties"),
  "/api/students": require("./api/students"),
  "/api/student-reset-registration": require("./api/student-reset-registration"),
  "/api/student-devices": require("./api/student-devices"),
  "/api/account-deletion": require("./api/account-deletion"),
  "/api/student-content-safety": require("./api/student-content-safety"),
  "/api/student-push": require("./api/student-push"),
  "/api/student-rewards": require("./api/student-rewards"),
  "/api/online-managed": require("./api/online-managed"),
  "/api/study-cafe": require("./api/study-cafe"),
  "/api/study-cafe-rooms": require("./api/study-cafe-rooms"),
  "/api/question-board": require("./api/question-board"),
  "/api/reset-student-registration": require("./api/reset-student-registration"),
};

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

const localHttpServer = http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (process.env.LOCAL_STUDENT_PHOTO_PREVIEW === '1' && url.pathname === '/config.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('window.OUTING_APP_CONFIG = { supabaseUrl: "", supabaseAnonKey: "", studentIdentityPhotoRequired: true };');
      return;
    }
    if (url.pathname === "/api/student-identity-photo") {
      const { request, storage } = localIdentityPhotoContext();
      const handler = require('./api/student-identity-photo').createHandler({
        authenticate: async body => {
          const student = getLocalAuthenticatedStudent(body, ['offline']);
          return student ? { ...student, student_category: 'offline' } : null;
        },
        request, storage,
        required: async id => Boolean((await request('GET', `student_identity_photo_requirements?student_id=eq.${id}&select=student_id`)).length),
      });
      await runApiHandler(handler, req, res);
      return;
    }
    if (process.env.LOCAL_STUDENT_PHOTO_PREVIEW === '1' && url.pathname === '/api/student-devices') {
      const body = await readLocalJson(req); req.body = body;
      if (body.action !== 'register') return sendLocalJson(res, 400, {ok:false,error:'local_preview_register_only'});
      const context = localIdentityPhotoContext();
      const handler = require('./api/student-devices').createHandler({
        photoRegistration: require('./lib/student-identity-photo-registration.cjs').createPhotoRegistration({...context,enabled:true}),
        register: async credentials => {
          const local = JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, 'utf8'));
          const student = local.students.find(row=>row.id===credentials.studentId);
          if (!student || student.isActive === false) return {error:'student_not_found'};
          if (!student.appRegisteredAt && student.studentCategory === 'offline' && student.phone) {
            const receipt = readLocalLectureApplications().find(row => row.approved_student_id === student.id
              && row.status === 'approved' && row.reviewed_by === 'system:offline_roster');
            if (!receipt || receipt.lookup_token_hash !== hashLocalLookupToken(credentials.offlineSignupToken)
              || Date.now() - Date.parse(receipt.reviewed_at) > 15 * 60 * 1000) return {error:'offline_signup_required'};
          }
          const profiles = local.settings.studentProfiles ||= {};
          if (profiles[student.id]?.passwordHash && profiles[student.id].passwordHash !== credentials.passwordHash) return {error:'password_mismatch'};
          profiles[student.id] = {...profiles[student.id],passwordHash:credentials.passwordHash,deviceToken:credentials.deviceToken,track:credentials.track,gender:credentials.gender};
          student.appRegisteredAt ||= new Date().toISOString();
          student.track = credentials.track; student.gender = credentials.gender;
          res.setHeader('Set-Cookie', `${LOCAL_STUDENT_PREVIEW_COOKIE}=; SameSite=Lax; Path=/; Max-Age=0`);
          fs.writeFileSync(LOCAL_STATE_FILE, JSON.stringify(local,null,2));
          return {status:'registered',device_id:'local-device-'+student.id,active_count:1};
        },
      });
      await runApiHandler(handler, req, res);
      return;
    }
    if (url.pathname === "/api/criminal-law-ox") {
      const handler = require('./api/criminal-law-ox').createHandler({
        invoke: require('./local-criminal-law-ox').invoke,
        authenticate: async body => getLocalAuthenticatedStudent(body, ['offline', 'online_managed', 'lecture']),
      });
      await runApiHandler(handler, req, res, url);
      return;
    }
    if (url.pathname === "/_local/admin-preview") {
      handleLocalAdminPreview(req, res);
      return;
    }
    if (url.pathname === "/_local/student-preview") {
      handleLocalStudentPreview(req, res);
      return;
    }
    if (url.pathname === "/api/local-state") {
      await handleLocalState(req, res);
      return;
    }
    if (url.pathname === "/api/student-exam-numbers") {
      await handleLocalStudentExamNumbers(req, res);
      return;
    }
    if (url.pathname === "/api/app-settings") {
      await handleLocalAppSettings(req, res);
      return;
    }
    if (url.pathname === "/api/attendance-holidays") {
      await handleLocalAttendanceHolidays(req, res);
      return;
    }
    if (url.pathname === "/api/lecture-applications") {
      await handleLocalLectureApplications(req, res);
      return;
    }
    if (url.pathname === "/api/curriculum") {
      await handleLocalCurriculum(req, res, url);
      return;
    }
    if (url.pathname === "/api/curriculum-progress") {
      await handleLocalCurriculumProgress(req, res);
      return;
    }
    if (url.pathname === "/api/student-push" && req.method === "POST") {
      const body = await readLocalJson(req);
      if (body.action === "inbox") {
        const localStudent = getLocalPreviewStudent(body);
        if (!localStudent) return sendLocalJson(res, 403, { ok: false, error: "device_not_active" });
        return sendLocalJson(res, 200, { ok: true, messages: [], localPreview: true });
      }
      req.body = body;
    }
    if (url.pathname === "/api/study-cafe-admin" && req.method === "POST") {
      const body = await readLocalJson(req);
      if (require("./api/study-cafe-bots").BOT_ACTIONS.has(body.action)) {
        req.body = body;
        await runApiHandler(require("./api/study-cafe-admin"), req, res);
        return;
      }
      if (["feature_list", "feature_detail", "feature_save", "feature_highlight", "feedback_list", "feedback_replies", "feedback_reply_create", "feedback_delete", "feedback_reply_delete"].includes(body.action)) {
        const session = readSessionToken(readCookie(req, "teacher_session"), getTeacherAuthConfig().secret);
        if (!session) return sendLocalJson(res, 401, { ok: false, error: "unauthorized" });
        if (session.role !== "admin") return sendLocalJson(res, 403, { ok: false, error: "forbidden" });
        const result = await handleLocalStudyCafeFeedback({
          body, student: { id: "" }, admin: true, filePath: path.join(ROOT, ".local-study-cafe-feedback.json"),
        });
        return sendLocalJson(res, result.status, result.payload);
      }
      return sendLocalJson(res, 404, { ok: false, error: "unsupported_local_action" });
    }
    if (url.pathname === "/api/study-cafe" && req.method === "POST") {
      const body = await readLocalJson(req);
      if (["feature_list", "feature_detail", "feedback_list", "feedback_create", "feedback_create_private", "feedback_replies", "feedback_reply_create", "feedback_delete", "feedback_reply_delete"].includes(body.action)) {
        const localStudent = getLocalAuthenticatedStudent(body, ["online_managed", "lecture"]);
        if (!localStudent) return sendLocalJson(res, 403, { ok: false, error: "device_not_active" });
        const result = await handleLocalStudyCafeFeedback({
          body, student: localStudent, filePath: path.join(ROOT, ".local-study-cafe-feedback.json"),
        });
        sendLocalJson(res, result.status, result.payload);
        return;
      }
      req.body = body;
    }
    if (url.pathname === "/api/question-board" && req.method === "POST") {
      const body = await readLocalJson(req);
      const localStudent = getLocalPreviewStudent(body);
      if (localStudent) {
        const result = handleLocalQuestionBoard({ body, student: localStudent, filePath: LOCAL_QUESTION_BOARD_FILE });
        sendLocalJson(res, result.status, result.payload);
        return;
      }
      req.body = body;
    }
    const handler = apiHandlers[url.pathname];
    if (handler) {
      await runApiHandler(handler, req, res);
      return;
    }
    serveStatic(url.pathname, res);
  })
  .listen(PORT, () => {
    console.log(`Local dev server running at http://localhost:${localHttpServer.address().port}/`);
  });
require('./lib/interview-live-socket').attach(localHttpServer);

function localIdentityPhotoContext() {
  return {
    request: async (method, route, body) => {
      const local = fs.existsSync(LOCAL_STATE_FILE) ? JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, 'utf8')) : {};
      if (method === 'GET' && route.startsWith('students?id=')) {
        const value = decodeURIComponent(route.split('students?id=')[1].split('&')[0]);
        const ids = value.startsWith('in.(') ? value.slice(4,-1).split(',') : [value.slice(3)];
        return (local.students || []).filter(row=>ids.includes(row.id) && row.isActive!==false && (!route.includes('student_category=eq.offline') || (row.studentCategory||row.student_category)==='offline')).map(row=>({id:row.id,student_category:row.studentCategory||row.student_category,account_type:row.accountType||'student',app_registered_at:row.appRegisteredAt||null}));
      }
      if (route.startsWith('student_identity_photo_requirements?')) {
        const file = path.join(ROOT, '.tmp', `${PHOTO_PREVIEW_NAME}-requirements.json`);
        const requirements = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
        if (method === 'GET') { const value=decodeURIComponent(route.split('student_id=')[1].split('&')[0]);const ids=value.startsWith('in.(')?value.slice(4,-1).split(','):[value.slice(3)];return requirements.filter(row=>ids.includes(row.student_id)); }
        if (method === 'POST') { if (!requirements.some(row=>row.student_id===body.student_id)) requirements.push({student_id:body.student_id});fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(requirements,null,2));return null; }
        if (method === 'PATCH') { const id=decodeURIComponent(route.split('student_id=eq.')[1].split('&')[0]);const row=requirements.find(row=>row.student_id===id&&!row.reminder_shown_at);if(!row)return [];row.reminder_shown_at=body.reminder_shown_at;fs.writeFileSync(file,JSON.stringify(requirements,null,2));return [row]; }
      }
      if (method === 'GET' && route.startsWith('attendance_checks?student_id=eq.')) {
        const id=decodeURIComponent(route.split('student_id=eq.')[1].split('&')[0]);
        return (local.attendanceChecks||[]).filter(row=>row.studentId===id&&['present','pre_arrival_verified'].includes(row.status)).slice(0,1).map(row=>({id:row.id}));
      }
      throw new Error('invalid_local_request');
    },
    storage: async (action, studentId, bytes) => {
      const directory=path.join(ROOT,'.tmp',process.env.LOCAL_STUDENT_PHOTO_PREVIEW==='1'?`${PHOTO_PREVIEW_NAME}-files`:'student-identity-photos');
      if(action==='admin_status')return fs.existsSync(directory)?fs.readdirSync(directory).filter(name=>/^[A-Za-z0-9_-]+\.jpg$/.test(name)).map(name=>name.slice(0,-4)):[];
      const file=path.join(directory,`${studentId}.jpg`);
      if(action==='upload'){fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(file,bytes);return;}
      if(action==='delete'){if(fs.existsSync(file))fs.unlinkSync(file);return;}
      if(!fs.existsSync(file))return null;
      return action==='status'?true:fs.readFileSync(file);
    },
  };
}

function handleLocalAdminPreview(req, res) {
  if (req.method !== "GET") {
    res.writeHead(405, { Allow: "GET" });
    res.end();
    return;
  }
  const { username, secret } = getTeacherAuthConfig();
  if (!secret) {
    sendLocalJson(res, 503, { ok: false, error: "teacher_auth_not_configured" });
    return;
  }
  const token = createSessionToken(secret, {
    username,
    role: "admin",
    permissions: ["*"],
  });
  res.writeHead(302, {
    "Cache-Control": "no-store",
    "Set-Cookie": sessionCookie(token, req),
    Location: new URL(req.url, 'http://localhost').searchParams.get('route') === 'student-photos' ? '/teacher.html#student-photos' : '/teacher.html#students',
  });
  res.end();
}

function handleLocalStudentPreview(req, res) {
  if (req.method !== "GET") {
    res.writeHead(405, { Allow: "GET" });
    res.end();
    return;
  }
  res.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Type": "text/html; charset=utf-8",
    "Set-Cookie": `${LOCAL_STUDENT_PREVIEW_COOKIE}=1; SameSite=Lax; Path=/; Max-Age=28800`,
  });
  res.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>수강생 비로그인 미리보기</title><script>
    localStorage.removeItem("ronpark_outing_auth_v2");
    localStorage.removeItem("ronpark_lecture_application_receipt_v1");
    location.replace("/#auth");
  </script></html>`);
}

function isLocalStudentLoggedOutPreview(req) {
  return readCookie(req, LOCAL_STUDENT_PREVIEW_COOKIE) === "1";
}

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const separator = trimmed.indexOf("=");
    if (separator < 1) return;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim().replace(/^['"]|['"]$/g, "");
    if (!(key in process.env)) process.env[key] = value;
  });
}

async function handleLocalLectureApplications(req, res) {
  const applications = readLocalLectureApplications();
  if (req.method === "POST") {
    const body = await readLocalJson(req);
    if (body.action === "request-phone-verification") {
      if (body.courseType === "offline" || readLocalAppSettings().phoneVerificationEnabled !== true) {
        return sendLocalJson(res, 403, { ok: false, error: "phone_verification_disabled", localPreview: true });
      }
      const phone = normalizePhone(body.phone);
      if (!isValidPhone(phone)) return sendLocalJson(res, 400, { ok: false, error: "invalid_phone", localPreview: true });
      const requestId = crypto.randomUUID();
      const devCode = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
      localPhoneVerifications.set(requestId, {
        phone,
        code: devCode,
        attempts: 0,
        expiresAt: Date.now() + LOCAL_PHONE_VERIFICATION_TTL_MS,
      });
      return sendLocalJson(res, 200, {
        ok: true,
        requestId,
        expiresInSeconds: LOCAL_PHONE_VERIFICATION_TTL_MS / 1000,
        devCode,
        localPreview: true,
      });
    }
    if (body.action === "verify-phone") {
      if (body.courseType === "offline" || readLocalAppSettings().phoneVerificationEnabled !== true) {
        return sendLocalJson(res, 403, { ok: false, error: "phone_verification_disabled", localPreview: true });
      }
      const phone = normalizePhone(body.phone);
      const requestId = String(body.requestId || "").trim();
      const verification = localPhoneVerifications.get(requestId);
      if (!verification || verification.phone !== phone || verification.expiresAt <= Date.now()) {
        localPhoneVerifications.delete(requestId);
        return sendLocalJson(res, 400, { ok: false, error: "invalid_or_expired_verification_code", localPreview: true });
      }
      verification.attempts += 1;
      if (verification.attempts > 5) {
        localPhoneVerifications.delete(requestId);
        return sendLocalJson(res, 429, { ok: false, error: "too_many_verification_attempts", localPreview: true });
      }
      if (String(body.authNumber || "").trim() !== verification.code) {
        return sendLocalJson(res, 400, { ok: false, error: "invalid_or_expired_verification_code", localPreview: true });
      }
      localPhoneVerifications.delete(requestId);
      return sendLocalJson(res, 200, {
        ok: true,
        phoneVerificationToken: createPhoneVerificationToken(phone, requestId, LOCAL_PHONE_VERIFICATION_SECRET),
        expiresInSeconds: 10 * 60,
        localPreview: true,
      });
    }
    if (body.action === "status") {
      const lookupTokenHash = hashLocalLookupToken(body.lookupToken);
      const application = applications.find(
        (item) => item.id === String(body.applicationId || "") && item.lookup_token_hash === lookupTokenHash
      );
      if (!application) return sendLocalJson(res, 404, { ok: false, error: "application_not_found" });
      return sendLocalJson(res, 200, {
        ok: true,
        application: mapLocalPublicApplicationStatus(application),
      });
    }
    if (body.action === "push-config") {
      return sendLocalJson(res, 200, { ok: true, available: false, publicKey: "", localPreview: true });
    }
    if (body.action === "subscribe" || body.action === "unsubscribe") {
      return sendLocalJson(res, 503, { ok: false, error: "push_not_configured", localPreview: true });
    }

    const now = new Date().toISOString();
    const phone = normalizePhone(body.phone);
    const requestedRegistrationNumber = body.courseType === "offline" ? String(body.registrationNumber || "").trim() : null;
    let roster;
    let previous;
    if (body.courseType === "offline") {
      const error = getOfflineApplicationRegistrationNumberError(requestedRegistrationNumber);
      if (error) return sendLocalJson(res, 400, { ok: false, error, localPreview: true });
      if (!isValidPhone(phone)) return sendLocalJson(res, 400, { ok: false, error: "invalid_phone", localPreview: true });
      roster = findLocalOfflineSignupStudent(body);
      if (!roster) return sendLocalJson(res, 400, { ok: false, error: "offline_roster_mismatch", localPreview: true });
      if (roster.student.appRegisteredAt) return sendLocalJson(res, 409, { ok: false, error: "offline_already_registered", localPreview: true });
      previous = applications.find(item => item.approved_student_id === requestedRegistrationNumber && item.reviewed_by === "system:offline_roster" && item.status === "approved");
      const inUse = applications.some((item) => item !== previous && (item.approved_student_id === requestedRegistrationNumber || (
        item.status === "pending" && item.requested_registration_number === requestedRegistrationNumber
      )));
      if (inUse) return sendLocalJson(res, 409, { ok: false, error: "registration_number_in_use", localPreview: true });
    }
    if (
      !roster && readLocalAppSettings().phoneVerificationEnabled === true
      && !validatePhoneVerificationToken(body.phoneVerificationToken, phone, LOCAL_PHONE_VERIFICATION_SECRET)
    ) {
      return sendLocalJson(res, 400, { ok: false, error: "phone_verification_required", localPreview: true });
    }
    const lookupToken = crypto.randomBytes(32).toString("base64url");
    const application = {
      id: previous?.id || crypto.randomUUID(),
      name: String(body.name || "").trim(),
      phone: String(body.phone || "").trim(),
      birth_date: String(body.birthDate || "").trim(),
      gender: String(body.gender || "").trim(),
      track: String(body.track || "").trim(),
      course_type: ["offline", "online_managed", "lecture"].includes(body.courseType) ? body.courseType : "lecture",
      cohort: roster ? Number(roster.student.cohort || requestedRegistrationNumber.slice(0, -3)) : null,
      requested_registration_number: requestedRegistrationNumber,
      referral_source: String(body.referralSource || "").trim(),
      referral_source_detail: String(body.referralSourceDetail || "").trim(),
      lecture_id: String(body.lectureId || "").trim(),
      privacy_consent_at: body.privacyConsent === true ? now : null,
      terms_consent_at: body.termsConsent === true ? now : null,
      lookup_token_hash: hashLocalLookupToken(lookupToken),
      status: roster ? "approved" : "pending",
      rejection_reason: "",
      approved_student_id: roster ? requestedRegistrationNumber : "",
      reviewed_at: roster ? now : "",
      reviewed_by: roster ? "system:offline_roster" : "",
      created_at: previous?.created_at || now,
      updated_at: now,
    };
    if (previous) Object.assign(previous, application);
    else applications.unshift(application);
    if (roster) {
      roster.student.track = application.track;
      roster.student.gender = application.gender;
      if (!String(roster.student.phone || "").trim()) roster.student.phone = phone;
      fs.writeFileSync(LOCAL_STATE_FILE, JSON.stringify(roster.local, null, 2));
    }
    writeLocalLectureApplications(applications);
    return sendLocalJson(res, 201, {
      ok: true,
      applicationId: application.id,
      lookupToken,
      status: application.status,
      ...(roster ? { approvedStudentId: requestedRegistrationNumber, student: {
        id: roster.student.id, name: roster.student.name, className: roster.student.className,
        cohort: roster.student.cohort, studentCategory: "offline", isActive: true, track: application.track, gender: application.gender,
      } } : {}),
      submittedAt: application.created_at,
      localPreview: true,
    });
  }

  if (req.method === "GET") {
    return sendLocalJson(res, 200, { ok: true, applications });
  }

  if (req.method === "PATCH") {
    const body = await readLocalJson(req);
    const application = applications.find((item) => item.id === String(body.id || ""));
    if (!application) return sendLocalJson(res, 404, { ok: false, error: "application_not_found" });
    application.status = String(body.status || application.status);
    application.rejection_reason = application.status === "rejected" ? String(body.rejectionReason || "") : "";
    if (application.status === "approved" && !application.approved_student_id) {
      if (["offline", "online_managed"].includes(application.course_type)) {
        const registrationNumber = application.requested_registration_number || String(body.registrationNumber || "").trim();
        const cohort = application.requested_registration_number ? registrationNumber.slice(0, -3) : String(body.cohort || "").trim();
        if (!/^\d{1,2}$/.test(cohort) || Number(cohort) < 1 || Number(cohort) > 99) {
          return sendLocalJson(res, 400, { ok: false, error: "invalid_cohort" });
        }
        const suffix = registrationNumber.startsWith(cohort) ? registrationNumber.slice(cohort.length) : "";
        if (!registrationNumber) {
          return sendLocalJson(res, 400, { ok: false, error: "registration_number_required" });
        }
        if (!/^\d{3}$/.test(suffix) || Number(suffix) < 1) {
          return sendLocalJson(res, 400, { ok: false, error: "registration_number_cohort_mismatch" });
        }
        const inUse = applications.some((item) => item !== application && item.approved_student_id === registrationNumber);
        if (inUse) return sendLocalJson(res, 409, { ok: false, error: "registration_number_in_use" });
        application.approved_student_id = registrationNumber;
        application.cohort = Number(cohort);
      } else {
        const approvedCount = applications.filter((item) => item.approved_student_id).length;
        application.approved_student_id = String(900001 + approvedCount);
      }
    }
    application.reviewed_at = new Date().toISOString();
    application.reviewed_by = "local-admin";
    application.updated_at = application.reviewed_at;
    writeLocalLectureApplications(applications);
    return sendLocalJson(res, 200, {
      ok: true,
      application,
      notification: { configured: false, sent: 0, failed: 0 },
    });
  }

  res.setHeader("Allow", "GET, POST, PATCH");
  return sendLocalJson(res, 405, { ok: false, error: "method_not_allowed" });
}

function findLocalOfflineSignupStudent(body) {
  const registrationNumber = String(body.registrationNumber || "").trim();
  const name = String(body.name || "").trim().normalize("NFC");
  if (getOfflineApplicationRegistrationNumberError(registrationNumber) || !fs.existsSync(LOCAL_STATE_FILE)) return null;
  const local = JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, "utf8"));
  const student = local.students?.find(row => row.id === registrationNumber && row.studentCategory === "offline"
    && row.isActive !== false && row.accountType !== "teacher" && row.name.trim().normalize("NFC") === name);
  return student ? { local, student } : null;
}

function readLocalLectureApplications() {
  if (!fs.existsSync(LOCAL_LECTURE_APPLICATIONS_FILE)) return [];
  try {
    const value = JSON.parse(fs.readFileSync(LOCAL_LECTURE_APPLICATIONS_FILE, "utf8") || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function writeLocalLectureApplications(applications) {
  fs.writeFileSync(LOCAL_LECTURE_APPLICATIONS_FILE, JSON.stringify(applications, null, 2));
}

async function handleLocalCurriculum(req, res, url) {
  const admin = url.searchParams.get("admin") === "1";
  if ((admin || req.method === "POST") && !readLocalTeacherSession(req)) {
    return sendLocalJson(res, 401, { ok: false, error: "unauthorized" });
  }
  const subjects = readLocalCurriculum();
  if (req.method === "GET") {
    const enabled = readLocalAppSettings().curriculumQuestEnabled === true;
    return sendLocalJson(res, 200, {
      ok: true,
      enabled: admin ? undefined : enabled,
      subjects: admin || enabled ? (admin ? subjects : subjects.filter((subject) => subject.isPublished !== false)) : [],
      localPreview: true,
    });
  }
  if (req.method === "POST") {
    const body = await readLocalJson(req);
    if (body.action === "save_subject" && body.subject?.id) {
      const nextSubject = JSON.parse(JSON.stringify(body.subject));
      const index = subjects.findIndex((subject) => subject.id === nextSubject.id);
      if (index >= 0) subjects[index] = nextSubject;
      else subjects.push(nextSubject);
      writeLocalCurriculum(subjects);
      return sendLocalJson(res, 200, { ok: true, subject: nextSubject, localPreview: true });
    }
    if (body.action === "delete_subject") {
      const nextSubjects = subjects.filter((subject) => subject.id !== String(body.subjectId || ""));
      writeLocalCurriculum(nextSubjects);
      return sendLocalJson(res, 200, { ok: true, localPreview: true });
    }
    return sendLocalJson(res, 400, { ok: false, error: "unsupported_action" });
  }
  res.setHeader("Allow", "GET, POST");
  return sendLocalJson(res, 405, { ok: false, error: "method_not_allowed" });
}

function readLocalCurriculum() {
  if (!fs.existsSync(LOCAL_CURRICULUM_FILE)) return [];
  try {
    const value = JSON.parse(fs.readFileSync(LOCAL_CURRICULUM_FILE, "utf8") || "[]");
    return Array.isArray(value) ? value.map((subject) => ({
      ...subject,
      stages: (Array.isArray(subject.stages) ? subject.stages : []).map((stage) => ({
        ...stage,
        title: String(stage.title || "").trim() || deriveLocalCurriculumStageTitle(stage.lectures),
      })),
    })) : [];
  } catch {
    return [];
  }
}

function deriveLocalCurriculumStageTitle(lectures, fallback = "") {
  const title = (Array.isArray(lectures) ? lectures : [])
    .map((lecture) => String(lecture?.title || "").trim())
    .filter(Boolean)
    .join(", ");
  return title || String(fallback || "").trim();
}

function writeLocalCurriculum(subjects) {
  fs.writeFileSync(LOCAL_CURRICULUM_FILE, JSON.stringify(subjects, null, 2));
}

function readLocalTeacherSession(req) {
  const { COOKIE_NAME, getConfig, readCookie, readSessionToken } = require("./api/teacher-auth-utils");
  const { secret } = getConfig();
  return readSessionToken(readCookie(req, COOKIE_NAME), secret);
}

async function handleLocalStudentExamNumbers(req, res) {
  const session = readLocalTeacherSession(req);
  if (!session) return sendLocalJson(res, 401, { ok: false, error: "unauthorized" });
  const requiredPermission = req.method === "GET" ? "exam_numbers.read" : "exam_numbers.write";
  if (!hasPermission(session, requiredPermission)) return sendLocalJson(res, 403, { ok: false, error: "forbidden" });

  const students = readLocalActiveOfflineStudents();
  const eligibleIds = new Set(students.map((student) => student.id));
  const saved = readLocalStudentExamNumbers();

  if (req.method === "GET") {
    return sendLocalJson(res, 200, {
      ok: true,
      students,
      examNumbers: Object.entries(saved).map(([studentId, entry]) => ({
        studentId,
        examNumber: entry.examNumber || "",
        updatedAt: entry.updatedAt || "",
      })),
      localPreview: true,
    });
  }

  if (req.method === "POST") {
    const body = await readLocalJson(req);
    const entries = Array.isArray(body.entries) ? body.entries : [];
    if (!entries.length) return sendLocalJson(res, 400, { ok: false, error: "missing_entries" });
    const normalizedEntries = entries.map((entry) => ({
      studentId: String(entry?.studentId || "").trim(),
      examNumber: String(entry?.examNumber || "").trim().replace(/\s+/g, ""),
    }));
    if (normalizedEntries.some((entry) => !eligibleIds.has(entry.studentId))) {
      return sendLocalJson(res, 400, { ok: false, error: "ineligible_student" });
    }
    if (normalizedEntries.some((entry) => entry.examNumber.length > 50)) {
      return sendLocalJson(res, 400, { ok: false, error: "invalid_exam_number" });
    }
    const savedAt = new Date().toISOString();
    normalizedEntries.forEach((entry) => {
      if (!entry.examNumber) delete saved[entry.studentId];
      else saved[entry.studentId] = { examNumber: entry.examNumber, updatedAt: savedAt };
    });
    fs.writeFileSync(LOCAL_STUDENT_EXAM_NUMBERS_FILE, JSON.stringify(saved, null, 2));
    return sendLocalJson(res, 200, {
      ok: true,
      savedAt,
      entries: normalizedEntries.map((entry) => ({ ...entry, updatedAt: entry.examNumber ? savedAt : "" })),
      localPreview: true,
    });
  }

  res.setHeader("Allow", "GET, POST");
  return sendLocalJson(res, 405, { ok: false, error: "method_not_allowed" });
}

function readLocalActiveOfflineStudents() {
  if (!fs.existsSync(LOCAL_STATE_FILE)) return [];
  try {
    const state = JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, "utf8") || "null");
    return (Array.isArray(state?.students) ? state.students : [])
      .filter((student) => {
        const id = String(student?.id || "").trim();
        const category = String(student?.studentCategory || student?.student_category || "offline").trim();
        const accountType = String(student?.accountType || student?.account_type || "student").trim();
        return id && category === "offline" && accountType === "student";
      })
      .map((student) => {
        const id = String(student.id || "").trim();
        const explicitCohort = String(student.cohort || "").trim();
        return {
          id,
          name: String(student.name || "").trim(),
          cohort: explicitCohort || (/^\d{4,5}$/.test(id) ? id.slice(0, -3) : ""),
          track: String(student.track || "").trim(),
        };
      })
      .filter((student) => student.name && student.cohort);
  } catch {
    return [];
  }
}

function readLocalStudentExamNumbers() {
  if (!fs.existsSync(LOCAL_STUDENT_EXAM_NUMBERS_FILE)) return {};
  try {
    const value = JSON.parse(fs.readFileSync(LOCAL_STUDENT_EXAM_NUMBERS_FILE, "utf8") || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

async function handleLocalCurriculumProgress(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendLocalJson(res, 405, { ok: false, error: "method_not_allowed" });
  }
  if (readLocalAppSettings().curriculumQuestEnabled !== true) {
    return sendLocalJson(res, 404, { ok: false, error: "curriculum_disabled" });
  }
  const body = await readLocalJson(req);
  const student = getLocalCurriculumStudent(body);
  if (!student) return sendLocalJson(res, 403, { ok: false, error: "curriculum_student_only" });
  const store = readLocalCurriculumProgress();
  const progress = store[student.id] || { lectureIds: [], stages: {} };
  const action = String(body.action || "");
  if (action === "load") {
    return sendLocalJson(res, 200, {
      ok: true,
      subjects: readLocalCurriculum().filter((subject) => subject.isPublished !== false),
      progress: serializeLocalCurriculumProgress(progress),
      localPreview: true,
    });
  }
  if (action === "set_lecture") {
    const lectureId = String(body.lectureId || "").trim();
    progress.lectureIds = [...new Set(progress.lectureIds || [])].filter((id) => id !== lectureId);
    if (body.completed === true && lectureId) progress.lectureIds.push(lectureId);
  } else if (action === "set_stage_task") {
    const stageId = String(body.stageId || "").trim();
    progress.stages[stageId] ||= { consolidation: false, mbt: false, completed: false };
    if (["consolidation", "mbt"].includes(body.task)) progress.stages[stageId][body.task] = body.completed === true;
    if (body.completed !== true) progress.stages[stageId].completed = false;
  } else if (action === "complete_stage") {
    const stageId = String(body.stageId || "").trim();
    progress.stages[stageId] ||= { consolidation: false, mbt: false, completed: false };
    progress.stages[stageId].completed = true;
  } else {
    return sendLocalJson(res, 400, { ok: false, error: "unsupported_action" });
  }
  store[student.id] = progress;
  fs.writeFileSync(LOCAL_CURRICULUM_PROGRESS_FILE, JSON.stringify(store, null, 2));
  return sendLocalJson(res, 200, { ok: true, progress: serializeLocalCurriculumProgress(progress), localPreview: true });
}

async function handleLocalAppSettings(req, res) {
  if (req.method === "GET") {
    return sendLocalJson(res, 200, { ok: true, settings: readLocalAppSettings(), localPreview: true });
  }
  if (req.method === "POST") {
    const session = readLocalTeacherSession(req);
    if (!session) return sendLocalJson(res, 401, { ok: false, error: "unauthorized" });
    const body = await readLocalJson(req);
    const rawSettings = body.settings || body;
    if (Object.prototype.hasOwnProperty.call(rawSettings, "finalScopePlan")) {
      if (!hasPermission(session, "curriculum.write")) return sendLocalJson(res, 403, { ok: false, error: "forbidden" });
      try {
        rawSettings.finalScopePlan = require("./final-scope-model").normalize(rawSettings.finalScopePlan);
      } catch (error) {
        return sendLocalJson(res, 400, { ok: false, error: "invalid_final_scope_plan", message: error.message });
      }
    }
    const dateOverride = rawSettings.attendanceDateOverride;
    const writesDateOverride = Object.prototype.hasOwnProperty.call(rawSettings, "attendanceDateOverride");
    if (writesDateOverride && !hasPermission(session, "attendance.write")) {
      return sendLocalJson(res, 403, { ok: false, error: "forbidden" });
    }
    if (Object.prototype.hasOwnProperty.call(rawSettings, "attendanceDateDeadlines") ||
      (writesDateOverride && (!isValidAttendanceDateKey(dateOverride?.dateKey) ||
      (dateOverride.deadline !== null && !isValidAttendanceTime(dateOverride.deadline))))) {
      return sendLocalJson(res, 400, { ok: false, error: "invalid_attendance_date_override" });
    }
    if (Object.prototype.hasOwnProperty.call(rawSettings || {}, "phoneVerificationEnabled") && session.role !== "admin") {
      return sendLocalJson(res, 403, { ok: false, error: "forbidden" });
    }
    const writesStudyCafeVisibility =
      Object.prototype.hasOwnProperty.call(rawSettings || {}, "studyRoomListEnabled") ||
      Object.prototype.hasOwnProperty.call(rawSettings || {}, "studyCafeRoomTabsEnabled");
    if (writesStudyCafeVisibility && !hasPermission(session, "study_cafe.write")) {
      return sendLocalJson(res, 403, { ok: false, error: "forbidden" });
    }
    const currentSettings = readLocalAppSettings();
    const settings = {
      ...currentSettings,
      ...(rawSettings && typeof rawSettings === "object" ? rawSettings : {}),
      studyRoomListEnabled: Object.prototype.hasOwnProperty.call(rawSettings || {}, "studyRoomListEnabled")
        ? rawSettings.studyRoomListEnabled === true
        : currentSettings.studyRoomListEnabled === true,
      studyCafeRoomTabsEnabled: Object.prototype.hasOwnProperty.call(rawSettings || {}, "studyCafeRoomTabsEnabled")
        ? rawSettings.studyCafeRoomTabsEnabled === true
        : currentSettings.studyCafeRoomTabsEnabled === true,
      curriculumQuestEnabled: Object.prototype.hasOwnProperty.call(rawSettings || {}, "curriculumQuestEnabled")
        ? rawSettings.curriculumQuestEnabled === true
        : currentSettings.curriculumQuestEnabled === true,
    };
    settings.attendanceDateDeadlines = normalizeAttendanceDateDeadlines(currentSettings.attendanceDateDeadlines);
    if (writesDateOverride) {
      if (dateOverride.deadline === null) delete settings.attendanceDateDeadlines[dateOverride.dateKey];
      else settings.attendanceDateDeadlines[dateOverride.dateKey] = dateOverride.deadline;
    }
    delete settings.attendanceDateOverride;
    fs.writeFileSync(LOCAL_APP_SETTINGS_FILE, JSON.stringify(settings, null, 2));
    return sendLocalJson(res, 200, { ok: true, settings, localPreview: true });
  }
  res.setHeader("Allow", "GET, POST");
  return sendLocalJson(res, 405, { ok: false, error: "method_not_allowed" });
}

async function handleLocalAttendanceHolidays(req, res) {
  const session = readLocalTeacherSession(req);
  if (!session) return sendLocalJson(res, 401, { ok: false, error: "unauthorized" });
  if (session.role !== "admin") return sendLocalJson(res, 403, { ok: false, error: "forbidden" });
  if (!["POST", "DELETE"].includes(req.method)) return sendLocalJson(res, 405, { ok: false });
  const body = await readLocalJson(req);
  const snapshot = fs.existsSync(LOCAL_STATE_FILE) ? JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, "utf8")) : {};
  const holidays = new Map((snapshot.attendanceHolidays || []).map((holiday) => [holiday.dateKey, holiday]));
  if (req.method === "DELETE") {
    const dateKey = body.dateKey || body.date_key;
    if (!isValidAttendanceDateKey(dateKey)) return sendLocalJson(res, 400, { ok: false, error: "invalid_date_key" });
    holidays.delete(dateKey);
  } else {
    const rows = Array.isArray(body.holidays) ? body.holidays : body.holiday ? [body.holiday] : [];
    if (!rows.length || rows.some((row) => !isValidAttendanceDateKey(row?.date_key || row?.dateKey))) {
      return sendLocalJson(res, 400, { ok: false, error: "invalid_holidays" });
    }
    for (const row of rows) {
      const dateKey = row.date_key || row.dateKey;
      const now = new Date().toISOString();
      holidays.set(dateKey, { dateKey, note: row.note || "", createdAt: row.created_at || row.createdAt || now, updatedAt: row.updated_at || row.updatedAt || now });
    }
  }
  snapshot.attendanceHolidays = [...holidays.values()];
  snapshot.settings = { ...snapshot.settings, attendanceHolidayOverrides: snapshot.attendanceHolidays.filter((row) => row.note === "__open_attendance_day__").map((row) => row.dateKey) };
  fs.writeFileSync(LOCAL_STATE_FILE, JSON.stringify(snapshot, null, 2));
  return sendLocalJson(res, 200, { ok: true, localPreview: true });
}

function readLocalAppSettings() {
  const defaults = {
    attendanceDeadline: "08:50",
    attendanceDeadlineEnabled: false,
    attendanceDateDeadlines: {},
    onlineManagedStudyCafeEnabled: false,
    studyRoomListEnabled: false,
    studyCafeRoomTabsEnabled: false,
    curriculumQuestEnabled: false,
    phoneVerificationEnabled: false,
    studentDday: null,
    finalScopePlan: null,
  };
  if (!fs.existsSync(LOCAL_APP_SETTINGS_FILE)) return defaults;
  try {
    const saved = JSON.parse(fs.readFileSync(LOCAL_APP_SETTINGS_FILE, "utf8") || "{}");
    return { ...defaults, ...(saved && typeof saved === "object" ? saved : {}), curriculumQuestEnabled: saved?.curriculumQuestEnabled === true };
  } catch {
    return defaults;
  }
}

function readLocalCurriculumProgress() {
  if (!fs.existsSync(LOCAL_CURRICULUM_PROGRESS_FILE)) return {};
  try {
    const value = JSON.parse(fs.readFileSync(LOCAL_CURRICULUM_PROGRESS_FILE, "utf8") || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function serializeLocalCurriculumProgress(progress) {
  return {
    lectureIds: [...new Set(progress.lectureIds || [])],
    stages: Object.entries(progress.stages || {}).map(([stageId, value]) => ({ stageId, ...value })),
  };
}

function getLocalPreviewStudent(body) {
  return getLocalAuthenticatedStudent(body, ["lecture"]);
}

function getLocalCurriculumStudent(body) {
  return getLocalAuthenticatedStudent(body, ["online_managed", "lecture"]);
}

function getLocalAuthenticatedStudent(body, allowedCategories) {
  const studentId = String(body.studentId || "").trim();
  const deviceToken = String(body.deviceToken || "").trim();
  if (!fs.existsSync(LOCAL_STATE_FILE)) return null;
  try {
    const state = JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, "utf8") || "null");
    const settings = state?.settings || {};
    const profile = settings.studentProfiles?.[studentId] || {};
    const student = Array.isArray(state?.students)
      ? state.students.find((item) => String(item.id || "") === studentId)
      : null;
    const category = String(student?.studentCategory || student?.student_category || "").trim();
    if (!settings.forceLocalStudentAuth || (process.env.LOCAL_STUDENT_PHOTO_PREVIEW !== '1' && settings.studentAuthId !== studentId)) return null;
    if (!studentId || !deviceToken || profile.deviceToken !== deviceToken) return null;
    if (!student || !allowedCategories.includes(category) || student.isActive === false) return null;
    return { id: studentId, name: student.name || "수강생 미리보기", track: student.track || profile.track || "" };
  } catch {
    return null;
  }
}

async function readLocalJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function hashLocalLookupToken(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

function mapLocalPublicApplicationStatus(application) {
  return {
    applicationId: application.id,
    status: application.status,
    ...(application.requested_registration_number ? { requestedRegistrationNumber: application.requested_registration_number } : {}),
    rejectionReason: application.rejection_reason || "",
    approvedStudentId: application.approved_student_id || "",
    reviewedAt: application.reviewed_at || "",
    submittedAt: application.created_at || "",
    updatedAt: application.updated_at || application.created_at || "",
  };
}

function sendLocalJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

async function handleLocalState(req, res) {
  if (req.method === "GET") {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    if (!fs.existsSync(LOCAL_STATE_FILE)) {
      res.end(JSON.stringify({ ok: true, exists: false, state: null }));
      return;
    }
    const state = JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, "utf8") || "null");
    if (isLocalStudentLoggedOutPreview(req) && state?.settings) {
      state.settings.studentAuthId = "";
      state.settings.lastStudentId = "";
      state.settings.studentProfiles = {};
      state.settings.forceLocalStudentAuth = false;
    }
    res.end(JSON.stringify({ ok: true, exists: true, state }));
    return;
  }

  if (req.method === "POST") {
    if (isLocalStudentLoggedOutPreview(req)) {
      sendLocalJson(res, 200, { ok: true, preview: true });
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    fs.writeFileSync(LOCAL_STATE_FILE, JSON.stringify(body.state || {}, null, 2));
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  res.writeHead(405, { Allow: "GET, POST" });
  res.end(JSON.stringify({ ok: false }));
}

async function runApiHandler(handler, req, res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    if (!res.headersSent) res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(payload));
  };

  try {
    await handler(req, res);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.statusCode = 500;
    res.end(JSON.stringify({ ok: false, error: "local_server_error" }));
  }
}

function serveStatic(pathname, res) {
  const safePath = pathname === "/" ? "/index.html" : pathname === "/interview" ? "/interview.html" : decodeURIComponent(pathname);
  const absolutePath = path.resolve(ROOT, "." + safePath);
  if (!absolutePath.startsWith(ROOT + path.sep) || safePath.split(/[\\/]/).some(part => part.startsWith('.')) || path.basename(absolutePath).toLowerCase().startsWith(".local-study-cafe-feedback")) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(absolutePath, (error, data) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Type": mimeTypes[path.extname(absolutePath)] || "application/octet-stream",
    });
    res.end(data);
  });
}
