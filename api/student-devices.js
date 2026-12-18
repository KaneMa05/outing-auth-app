const crypto = require("crypto");
const {
  COOKIE_NAME,
  getConfig,
  hasPermission,
  readCookie,
  readSessionToken,
} = require("./teacher-auth-utils");

const MAX_TEXT_LENGTH = 500;
const MASTER_STUDENT_ID = "99001";
const MASTER_STUDENT_CATEGORIES = new Set(["offline", "online_managed", "lecture"]);
const { createPhotoRegistration } = require('../lib/student-identity-photo-registration.cjs');

function createHandler({manage=args=>requestSupabase('POST','rpc/student_device_manage',args),register=registerRemoteDevice,validateDevice=validateRemoteDevice,isEnrollmentEnded=loadEnrollmentEnded,findNewNumber=loadNewStudentNumber,revokeDevice=revokeRemoteDevice,listDevices=loadActiveDevices,savePhone=saveStudentPhone,photoRegistration=createPhotoRegistration()}={}) {
return async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ ok: false, error: "method_not_allowed" });
    return;
  }

  try {
    const body = await readJson(req);
    const action = String(body.action || "register").trim();
    if (action === "master_category") {
      res.setHeader("Cache-Control", "no-store");
      if (body.studentId !== MASTER_STUDENT_ID || (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) {
        return res.status(403).json({ ok: false, error: "forbidden" });
      }
      if (!MASTER_STUDENT_CATEGORIES.has(body.category)) {
        return res.status(400).json({ ok: false, error: "invalid_category" });
      }
      if (typeof body.deviceToken !== "string" || !body.deviceToken || body.deviceToken.length > 256) {
        return res.status(401).json({ ok: false, error: "device_not_active" });
      }
      const validation = await validateDevice({ studentId: MASTER_STUDENT_ID, deviceToken: body.deviceToken });
      if (validation?.valid !== true) {
        return res.status(403).json({ ok: false, error: "device_not_active" });
      }
      const category = await updateMasterStudentCategory(body.category);
      if (!category) return res.status(403).json({ ok: false, error: "forbidden" });
      return res.status(200).json({ ok: true, category });
    }
    if (!["register", "validate", "list", "revoke", "admin_list", "admin_revoke", "device_state", "device_replace", "device_request", "device_request_cancel", "admin_device_list", "admin_device_requests", "admin_device_decide", "enrollment_status"].includes(action)) {
      res.status(400).json({ ok: false, error: "unsupported_action" });
      return;
    }

    const studentId = normalizeText(body.studentId, 64);
    if (!studentId && !["admin_device_requests", "admin_device_decide"].includes(action)) {
      res.status(400).json({ ok: false, error: "missing_required_fields" });
      return;
    }

    if (action === "enrollment_status") {
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ ok: true, enrollmentEnded: await isEnrollmentEnded(studentId) });
      return;
    }

    if (action.startsWith("device_") || action.startsWith("admin_device_")) {
      res.setHeader("Cache-Control", "no-store");
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
        res.status(403).json({ok:false,error:"forbidden"}); return;
      }
      let actor;
      if (action.startsWith("admin_")) {
        const session=readTeacherSession(req);
        if(!session){res.status(401).json({ok:false,error:"unauthorized"});return;}
        if(!hasPermission(session, action==='admin_device_decide'?'students.reset':'students.read')){res.status(403).json({ok:false,error:"forbidden"});return;}
        actor={type:'admin',id:session.username};
      } else {
        const deviceToken=normalizeText(body.deviceToken,256);
        if(!deviceToken){res.status(401).json({ok:false,error:'unauthorized'});return;}
        actor={type:'student',id:studentId,deviceHash:hashDeviceToken(deviceToken),passwordHash:normalizeText(body.passwordHash,256)};
      }
      const payload={memberId:studentId,deviceLabel:normalizeText(body.deviceLabel,80)};
      if(['device_replace','device_request','admin_device_decide'].includes(action)){
        const key=action==='admin_device_decide'?'requestId':'targetDeviceId';
        payload[key]=normalizeUuid(body[key]);payload.reason=normalizeText(body.reason,500);
        if(!payload[key] || !payload.reason || (action==='admin_device_decide' && typeof body.approve!=='boolean')){res.status(400).json({ok:false,error:'invalid_request'});return;}
        if(action==='admin_device_decide')payload.approve=body.approve;
      }
      if(action==='admin_device_requests'){
        if(body.page!==undefined && (!Number.isInteger(body.page)||body.page<0||body.page>10000)){res.status(400).json({ok:false,error:'invalid_request'});return;}
        payload.page=body.page||0;
      }
      const result=await manage({p_action:action,p_actor:actor,p_body:payload});
      res.status(200).json(result); return;
    }

    if (action.startsWith("admin_")) {
      const session = readTeacherSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: "unauthorized" });
        return;
      }
      if (!hasPermission(session, action === "admin_list" ? "students.read" : "students.reset")) {
        res.status(403).json({ ok: false, error: "forbidden" });
        return;
      }
      if (action === "admin_list") {
        const devices = await listDevices(studentId);
        res.status(200).json({ ok: true, devices });
        return;
      }
      const targetDeviceId = normalizeUuid(body.targetDeviceId);
      if (!targetDeviceId) {
        res.status(400).json({ ok: false, error: "missing_target_device" });
        return;
      }
      const result = await revokeDevice({
        studentId,
        requesterTokenHash: "",
        targetDeviceId,
        actor: "teacher",
        reason: normalizeText(body.reason, 200) || "관리자 기기 해제",
      });
      if (result.error) {
        res.status(result.error === "device_not_found" ? 404 : 400).json({ ok: false, error: result.error });
        return;
      }
      res.status(200).json({ ok: true, activeCount: Number(result.active_count || 0) });
      return;
    }

    const deviceToken = normalizeText(body.deviceToken, 256);
    if (!deviceToken) {
      res.status(400).json({ ok: false, error: "missing_required_fields" });
      return;
    }

    const client = body.client && typeof body.client === "object" ? body.client : {};
    if (["validate", "list", "revoke"].includes(action)) {
      const validation = await validateDevice({
        studentId,
        deviceToken,
        displayMode: normalizeText(client.displayMode, 40),
        userAgent: normalizeText(client.userAgent, MAX_TEXT_LENGTH),
      });
      if (validation.error) {
        // 번호가 바뀐 학생은 같은 기기 인증이 새 번호에서도 유효할 때만 새 번호를 알려준다.
        // 403이면 아직 새 버전을 받지 못한 앱이 로그아웃하므로 409로 답한다.
        const newStudentId = action === "validate" ? await findNewNumber(studentId).catch(() => "") : "";
        if (newStudentId && (await validateDevice({ studentId: newStudentId, deviceToken }))?.valid === true) {
          res.status(409).json({ ok: false, error: "student_number_changed", newStudentId });
          return;
        }
        // The error code stays the same so already-installed clients still sign out.
        const enrollmentEnded = action === "validate" && await isEnrollmentEnded(studentId).catch(() => false);
        res.status(403).json({ ok: false, error: "device_not_active", ...(enrollmentEnded ? { enrollmentEnded: true } : {}) });
        return;
      }
      if (action === "validate") {
        res.status(200).json({
          ok: true,
          valid: validation.valid === true,
          deviceId: validation.device_id || "",
          activeCount: Number(validation.active_count || 0),
        });
        return;
      }
      if (action === "list") {
        const devices = await listDevices(studentId, hashDeviceToken(deviceToken));
        res.status(200).json({ ok: true, devices });
        return;
      }

      const targetDeviceId = normalizeUuid(body.targetDeviceId);
      if (!targetDeviceId) {
        res.status(400).json({ ok: false, error: "missing_target_device" });
        return;
      }
      const result = await revokeDevice({
        studentId,
        requesterTokenHash: hashDeviceToken(deviceToken),
        targetDeviceId,
        actor: "student",
        reason: normalizeText(body.reason, 200) || "학생 기기 해제",
      });
      if (result.error) {
        res.status(result.error === "device_not_active" ? 403 : 404).json({ ok: false, error: result.error });
        return;
      }
      res.status(200).json({
        ok: true,
        selfRevoked: result.self_revoked === true,
        activeCount: Number(result.active_count || 0),
      });
      return;
    }

    const passwordHash = normalizeText(body.passwordHash, 256);
    if (!passwordHash) {
      res.status(400).json({ ok: false, error: "missing_required_fields" });
      return;
    }

    // 이전 버전 앱은 번호를 보내지 않으므로 없으면 그대로 등록한다.
    const phone = String(body.phone || "").replace(/\D/g, "");
    if (phone && !/^01[0-9]{8,9}$/.test(phone)) {
      res.status(400).json({ ok: false, error: "invalid_phone" });
      return;
    }
    const photo = await photoRegistration.prepare(studentId, body.identityPhoto, body.deferIdentityPhoto === true);
    const offlineSignupToken = /^[A-Za-z0-9_-]{43}$/.test(body.offlineSignupToken || "") ? body.offlineSignupToken : "";
    const result = await register({
      studentId,
      passwordHash,
      deviceToken,
      deviceLabel: normalizeText(body.deviceLabel, 80) || "Registered device",
      track: normalizeText(body.track, 80),
      gender: normalizeStudentGender(body.gender),
      ...(offlineSignupToken ? { offlineSignupToken } : {}),
      displayMode: normalizeText(client.displayMode, 40),
      userAgent: normalizeText(client.userAgent, MAX_TEXT_LENGTH),
    });

    if (result.error === "device_limit_reached") {
      res.status(409).json({ ok: false, error: result.error, activeCount: result.active_count || 2 });
      return;
    }
    if (["student_not_found", "student_inactive", "password_mismatch"].includes(result.error)) {
      res.status(403).json({ ok: false, error: "invalid_credentials" });
      return;
    }
    if (result.error) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }

    // 기기 등록은 이미 끝났으므로 번호 저장 실패로 가입을 막지 않는다. 빠진 번호는 관리자가 입력할 수 있다.
    if (phone) await savePhone(studentId, phone).catch((error) => console.error("student_phone_save_failed", error.message));
    await photoRegistration.complete(studentId, photo);
    res.status(200).json({
      ok: true,
      status: result.status || "registered",
      deviceId: result.device_id || "",
      activeCount: Number(result.active_count || 0),
    });
  } catch (error) {
    console.error(error);
    res.status(error.status || 500).json({ ok: false, error: error.message || "student_device_error" });
  }
};
}
module.exports=createHandler();
module.exports.createHandler=createHandler;

async function readJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function normalizeText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function normalizeStudentGender(value) {
  const gender = normalizeText(value, 10);
  return ["남", "여"].includes(gender) ? gender : "";
}

function hashDeviceToken(deviceToken) {
  return crypto.createHash("sha256").update(deviceToken).digest("hex");
}

function normalizeUuid(value) {
  const id = normalizeText(value, 64);
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ? id : "";
}

function readTeacherSession(req) {
  const { secret } = getConfig();
  const request = req?.headers ? req : { ...req, headers: {} };
  return readSessionToken(readCookie(request, COOKIE_NAME), secret);
}

async function loadActiveDevices(studentId, currentTokenHash = "") {
  const rows = await requestSupabase(
    "GET",
    `student_devices?student_id=eq.${encodeURIComponent(studentId)}&revoked_at=is.null&select=id,device_token_hash,token_preview,device_label,client_display_mode,registered_at,last_used_at&order=registered_at.asc`
  );
  return (Array.isArray(rows) ? rows : []).map((device) => ({
    id: device.id,
    label: device.device_label || "등록 기기",
    tokenPreview: device.token_preview || "",
    displayMode: device.client_display_mode || "",
    registeredAt: device.registered_at || "",
    lastUsedAt: device.last_used_at || "",
    isCurrent: Boolean(currentTokenHash && device.device_token_hash === currentTokenHash),
  }));
}

async function saveStudentPhone(studentId, phone) {
  await requestSupabase("PATCH", `students?id=eq.${encodeURIComponent(studentId)}&is_active=eq.true&account_type=eq.student`, { phone }, { Prefer: "return=minimal" });
}

async function loadEnrollmentEnded(studentId) {
  const rows = await requestSupabase(
    "GET",
    `students?id=eq.${encodeURIComponent(studentId)}&is_active=eq.false&account_type=eq.student&select=id&limit=1`
  );
  return Array.isArray(rows) && rows.length > 0;
}

async function loadNewStudentNumber(studentId) {
  const rows = await requestSupabase("GET", `student_number_changes?old_number=eq.${encodeURIComponent(studentId)}&select=new_number&limit=1`);
  return rows?.[0]?.new_number || "";
}

async function revokeRemoteDevice({ studentId, requesterTokenHash, targetDeviceId, actor, reason }) {
  return requestSupabase("POST", "rpc/revoke_student_device", {
    p_student_id: studentId,
    p_requester_token_hash: requesterTokenHash || "",
    p_target_device_id: targetDeviceId,
    p_actor: actor,
    p_reason: reason || null,
  });
}

async function updateMasterStudentCategory(category) {
  const rows = await requestSupabase(
    "PATCH",
    `students?id=eq.${MASTER_STUDENT_ID}&is_active=eq.true&account_type=eq.student&select=student_category`,
    { student_category: category },
    { Prefer: "return=representation" },
  );
  return rows?.[0]?.student_category === category ? category : null;
}

async function requestSupabase(method, path, body, headers = {}) {
  const supabaseUrl = process.env.SUPABASE_URL || "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!supabaseUrl || !serviceRoleKey) {
    const error = new Error("service_role_not_configured");
    error.status = 503;
    throw error;
  }
  const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const detail=await response.json().catch(()=>({}));
    const known=['unauthorized','forbidden','invalid_request','device_request_changed','device_unavailable','device_already_registered','device_replace_limit','device_limit_reached','device_not_registered'];
    const error = new Error(known.includes(detail.message)?detail.message:"student_device_store_unavailable");
    error.status = response.status === 404 ? 503 : 502;
    if(known.includes(detail.message))error.status=['unauthorized','forbidden'].includes(detail.message)?403:400;
    throw error;
  }
  if (response.status === 204) return null;
  return response.json().catch(() => null);
}

async function registerRemoteDevice({
  studentId,
  passwordHash,
  deviceToken,
  deviceLabel,
  track,
  gender,
  offlineSignupToken,
  displayMode,
  userAgent,
}) {
  const supabaseUrl = process.env.SUPABASE_URL || "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!supabaseUrl || !serviceRoleKey) {
    const error = new Error("service_role_not_configured");
    error.status = 503;
    throw error;
  }

  const rpc = offlineSignupToken ? "register_student_device_with_offline_signup" : "register_student_device";
  const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/${rpc}`, {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_student_id: studentId,
      p_password_hash: passwordHash,
      p_device_token_hash: hashDeviceToken(deviceToken),
      p_token_preview: deviceToken.slice(-8),
      p_device_label: deviceLabel,
      p_track: track || null,
      p_gender: gender || null,
      p_client_display_mode: displayMode || null,
      p_client_user_agent: userAgent || null,
      ...(offlineSignupToken ? { p_signup_token_hash: crypto.createHash("sha256").update(offlineSignupToken).digest("hex") } : {}),
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 400 && /"message"\s*:\s*"offline_signup_required"/.test(detail)) {
      return { error: "offline_signup_required" };
    }
    const error = new Error("student_device_store_unavailable");
    error.status = response.status === 404 ? 503 : 502;
    error.detail = detail;
    throw error;
  }

  const result = await response.json().catch(() => null);
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    const error = new Error("invalid_student_device_response");
    error.status = 502;
    throw error;
  }
  return result;
}

async function validateRemoteDevice({ studentId, deviceToken, displayMode, userAgent }) {
  const supabaseUrl = process.env.SUPABASE_URL || "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!supabaseUrl || !serviceRoleKey) {
    const error = new Error("service_role_not_configured");
    error.status = 503;
    throw error;
  }

  const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/validate_student_device`, {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_student_id: studentId,
      p_device_token_hash: hashDeviceToken(deviceToken),
      p_client_display_mode: displayMode || null,
      p_client_user_agent: userAgent || null,
    }),
  });

  if (!response.ok) {
    const error = new Error("student_device_store_unavailable");
    error.status = response.status === 404 ? 503 : 502;
    throw error;
  }

  const result = await response.json().catch(() => null);
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    const error = new Error("invalid_student_device_response");
    error.status = 502;
    throw error;
  }
  return result;
}

module.exports._private = {
  hashDeviceToken,
  normalizeStudentGender,
  normalizeText,
  normalizeUuid,
  loadActiveDevices,
  registerRemoteDevice,
  revokeRemoteDevice,
  validateRemoteDevice,
};
