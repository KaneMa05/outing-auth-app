const {
  COOKIE_NAME,
  getConfig,
  hasPermission,
  readCookie,
  readSessionToken,
} = require("./teacher-auth-utils");

const { handleStudyCafeFeedback, createRemoteFeedbackStore } = require("./study-cafe-feedback");
const { BOT_ACTIONS, handleBotRequest } = require("./study-cafe-bots");
const { createCafeReadModels } = require("./study-cafe-read-model");
const { getStudyCafePublicSeatAppearance } = require("../lib/study-cafe-appearance");
const readCafeModel = createCafeReadModels(requestSupabase);
const ALLOWED_ACTIONS = new Set(["dashboard", "history", "history_detail", "stop_session", "release_seat", "feature_list", "feature_detail", "feature_save", "feature_highlight", "feedback_list", "feedback_replies", "feedback_reply_create", "feedback_delete", "feedback_reply_delete"]);
const PRESENCE_STALE_MS = 2 * 60 * 1000;
const STUDY_DAY_START_HOUR_KST = 4;
const STUDY_HISTORY_MAX_DAYS = 366;
const SUPABASE_PAGE_SIZE = 1000;

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ ok: false, error: "method_not_allowed" });
    return;
  }

  const session = readTeacherSession(req);
  if (!session) {
    res.status(401).json({ ok: false, error: "unauthorized" });
    return;
  }

  try {
    const body = await readJson(req);
    const action = String(body.action || "dashboard").trim();
    if (BOT_ACTIONS.has(action)) {
      const result = await handleBotRequest({ body: { ...body, action }, session,
        request: requestSupabase, broadcast: broadcastStudyCafeAdminChange });
      res.status(result.status).json(result.payload);
      return;
    }
    if (!ALLOWED_ACTIONS.has(action)) {
      res.status(400).json({ ok: false, error: "unsupported_action" });
      return;
    }
    if (["feature_list", "feature_detail", "feature_save", "feature_highlight", "feedback_list", "feedback_replies", "feedback_reply_create", "feedback_delete", "feedback_reply_delete"].includes(action)) {
      if (session.role !== "admin") {
        res.status(403).json({ ok: false, error: "forbidden" });
        return;
      }
      res.status(200).json(await handleStudyCafeFeedback({
        action, body, student: { id: "" }, admin: true, store: createRemoteFeedbackStore(requestSupabase),
      }));
      return;
    }
    const requiredPermission = ["dashboard", "history", "history_detail"].includes(action)
      ? "study_cafe.read"
      : "study_cafe.write";
    if (!hasPermission(session, requiredPermission)) {
      res.status(403).json({ ok: false, error: "forbidden" });
      return;
    }

    const now = new Date();
    if (action === "dashboard") {
      res.status(200).json({ ok: true, ...(await loadDashboard(now, body.includeScene === true)) });
      return;
    }

    if (action === "history") {
      const range = normalizeStudyHistoryRange(body.startDate, body.endDate);
      if (!range) {
        res.status(400).json({ ok: false, error: "invalid_date_range" });
        return;
      }
      await rolloverActiveSessionsIfNeeded(now);
      res.status(200).json({ ok: true, ...(await loadStudyHistory(range, now)) });
      return;
    }

    if (action === "history_detail") {
      const range = normalizeStudyHistoryRange(body.startDate, body.endDate);
      const studentId = normalizeStudentId(body.studentId);
      if (!range) {
        res.status(400).json({ ok: false, error: "invalid_date_range" });
        return;
      }
      if (!studentId) {
        res.status(400).json({ ok: false, error: "invalid_student" });
        return;
      }
      await rolloverActiveSessionsIfNeeded(now);
      res.status(200).json({ ok: true, ...(await loadStudyHistoryDetail(range, studentId, now)) });
      return;
    }

    const studentId = normalizeStudentId(body.studentId);
    if (!studentId) {
      res.status(400).json({ ok: false, error: "invalid_student" });
      return;
    }

    if (action === "stop_session") {
      const location = await getStudentSeatLocation(studentId);
      const completedSession = await completeActiveSession(studentId, now);
      if (!completedSession) {
        res.status(409).json({ ok: false, error: "active_session_not_found" });
        return;
      }
      if (location.publicPresence) {
        await requestSupabase(
          "PATCH",
          `study_cafe_presence?student_id=eq.${encodeURIComponent(studentId)}`,
          {
            status: "seated",
            current_subject: null,
            updated_at: now.toISOString(),
          },
          { Prefer: "return=minimal" }
        );
      }
      await broadcastStudyCafeAdminChange("timer", location.privateMembership?.room_id || "");
      res.status(200).json({ ok: true, stopped: true });
      return;
    }

    const location = await getStudentSeatLocation(studentId);
    if (!location.publicPresence && !location.privateMembership?.seat_number) {
      res.status(409).json({ ok: false, error: "seat_not_found" });
      return;
    }
    const completedSession = await completeActiveSession(studentId, now);
    const releaseRequests = [];
    if (location.publicPresence) {
      releaseRequests.push(requestSupabase(
        "DELETE",
        `study_cafe_presence?student_id=eq.${encodeURIComponent(studentId)}`
      ));
    }
    if (location.privateMembership?.seat_number) {
      releaseRequests.push(requestSupabase(
        "PATCH",
        `study_cafe_room_members?student_id=eq.${encodeURIComponent(studentId)}`,
        {
          seat_number: null,
          updated_at: now.toISOString(),
        },
        { Prefer: "return=minimal" }
      ));
    }
    await Promise.all(releaseRequests);
    await broadcastStudyCafeAdminChange("seat", location.privateMembership?.room_id || "");
    res.status(200).json({ ok: true, released: true, stopped: Boolean(completedSession) });
  } catch (error) {
    console.error(error);
    res.status(error.status || 500).json({ ok: false, error: error.message || "study_cafe_admin_error" });
  }
};

async function loadDashboard(now, includeScene) {
  await rolloverActiveSessionsIfNeeded(now);
  const bounds = getKstDayBounds(now);
  const [students, profiles, presenceRows, activeSessions, todaySessions, roomRows, roomMemberRows, botAppearances] = await Promise.all([
    requestSupabase(
      "GET",
      "students?student_category=in.(online_managed,lecture)&is_active=eq.true&select=id,name,track,student_category&order=id.asc"
    ),
    requestSupabase(
      "GET",
      "study_cafe_profiles?select=student_id,avatar_tone" + (includeScene ? ",hair_style,nickname" : "")
    ),
    requestSupabase(
      "GET",
      "study_cafe_presence?select=student_id,seat_number,status,current_subject,avatar_tone,last_heartbeat_at,updated_at"
        + (includeScene ? ",display_name" : "") + "&order=seat_number.asc"
    ),
    requestSupabase(
      "GET",
      "study_cafe_sessions?status=in.(running,paused)&select=id,student_id,subject_name,status,elapsed_seconds,started_at,active_started_at,ended_at"
    ),
    requestSupabase(
      "GET",
      `study_cafe_sessions?started_at=gte.${encodeURIComponent(bounds.start)}&started_at=lt.${encodeURIComponent(bounds.end)}&select=student_id,status,elapsed_seconds,active_started_at`
    ),
    requestSupabase(
      "GET",
      "study_cafe_rooms?is_active=eq.true&select=id,name,description,capacity,theme,access_type,host_student_id,created_at,updated_at&order=updated_at.desc&limit=100"
    ),
    requestSupabase(
      "GET",
      "study_cafe_room_members?select=room_id,student_id,role,seat_number,joined_at,updated_at&order=joined_at.asc"
    ),
    includeScene
      ? requestSupabase("POST", "rpc/study_cafe_bot_appearance", {}, {}, AbortSignal.timeout(2000)).catch(() => null)
      : null,
  ]);

  const studentRows = Array.isArray(students) ? students : [];
  const profileMap = new Map((Array.isArray(profiles) ? profiles : []).map((row) => [row.student_id, row]));
  const presenceMap = new Map((Array.isArray(presenceRows) ? presenceRows : []).map((row) => [row.student_id, row]));
  const rooms = Array.isArray(roomRows) ? roomRows : [];
  const roomMembers = Array.isArray(roomMemberRows) ? roomMemberRows : [];
  const roomMap = new Map(rooms.map((row) => [row.id, row]));
  const roomMembershipMap = new Map(roomMembers.map((row) => [row.student_id, row]));
  const activeMap = new Map((Array.isArray(activeSessions) ? activeSessions : []).map((row) => [row.student_id, row]));
  const totals = aggregateSessionSeconds(Array.isArray(todaySessions) ? todaySessions : [], now);
  const ids = new Set([
    ...studentRows.map((row) => row.id),
    ...presenceMap.keys(),
    ...roomMembershipMap.keys(),
    ...activeMap.keys(),
    ...totals.keys(),
  ]);
  const studentMap = new Map(studentRows.map((row) => [row.id, row]));
  const staleCutoff = now.getTime() - PRESENCE_STALE_MS;
  const members = [...ids].map((studentId) => {
    const student = studentMap.get(studentId) || {};
    const profile = profileMap.get(studentId) || {};
    const presence = presenceMap.get(studentId) || null;
    const roomMembership = roomMembershipMap.get(studentId) || null;
    const room = roomMembership ? roomMap.get(roomMembership.room_id) || null : null;
    const active = activeMap.get(studentId) || null;
    const lastHeartbeatAt = presence?.last_heartbeat_at || roomMembership?.updated_at || "";
    const connected = Boolean(
      (presence || roomMembership) &&
      lastHeartbeatAt &&
      new Date(lastHeartbeatAt).getTime() >= staleCutoff
    );
    return {
      studentId,
      name: student.name || "이름 미등록",
      track: student.track || "직렬 미등록",
      avatarTone: presence?.avatar_tone || profile.avatar_tone || "navy",
      seatNumber: presence
        ? Number(presence.seat_number)
        : roomMembership?.seat_number
          ? Number(roomMembership.seat_number)
          : null,
      locationType: presence ? "public" : roomMembership ? "private" : "offline",
      roomId: room?.id || null,
      roomName: room?.name || "",
      roomRole: roomMembership?.role || "",
      presenceStatus: presence?.status || (roomMembership?.seat_number ? "seated" : "offline"),
      currentSubject: active?.subject_name || presence?.current_subject || "",
      sessionStatus: active?.status || "",
      sessionElapsedSeconds: active ? getSessionElapsedSeconds(active, now) : 0,
      todaySeconds: totals.get(studentId) || 0,
      lastHeartbeatAt,
      connected,
    };
  }).sort((left, right) => {
    if (left.seatNumber && !right.seatNumber) return -1;
    if (!left.seatNumber && right.seatNumber) return 1;
    if (left.seatNumber && right.seatNumber) return left.seatNumber - right.seatNumber;
    if (right.todaySeconds !== left.todaySeconds) return right.todaySeconds - left.todaySeconds;
    return left.studentId.localeCompare(right.studentId, "ko");
  });

  const dashboard = {
    serverNow: now.toISOString(),
    date: bounds.date,
    summary: {
      onlineStudentCount: studentRows.length,
      seatedCount: members.filter((member) => member.seatNumber).length,
      connectedSeatedCount: members.filter((member) => member.seatNumber && member.connected).length,
      disconnectedSeatedCount: members.filter((member) => member.seatNumber && !member.connected).length,
      studyingCount: members.filter((member) => member.sessionStatus === "running" && member.connected).length,
      pausedCount: members.filter((member) => member.sessionStatus === "paused" && member.connected).length,
      totalSeconds: members.reduce((sum, member) => sum + member.todaySeconds, 0),
    },
    privateRooms: rooms.map((room) => {
      const membersInRoom = roomMembers.filter((member) => member.room_id === room.id);
      return {
        id: room.id,
        name: room.name,
        description: room.description || "",
        capacity: Math.max(2, Number(room.capacity) || 2),
        theme: room.theme || "oak",
        locked: room.access_type === "password",
        hostStudentId: room.host_student_id,
        memberCount: membersInRoom.length,
        seatedCount: membersInRoom.filter((member) => member.seat_number).length,
      };
    }),
    members,
  };
  if (includeScene) {
    const botMap = new Map((Array.isArray(botAppearances) ? botAppearances : []).map((bot) => [bot.student_id, bot]));
    dashboard.scene = {
      appearanceUnavailable: !Array.isArray(botAppearances) && presenceMap.size > 0,
      seats: members.filter((member) => member.locationType === "public").map((member) => {
        const row = presenceMap.get(member.studentId);
        const student = studentMap.get(member.studentId);
        const bot = botMap.get(member.studentId);
        return {
          seatNumber: member.seatNumber,
          ...getStudyCafePublicSeatAppearance(row, profileMap.get(member.studentId), student, bot),
          managed: !bot && student?.student_category === "online_managed",
          status: row.status,
          currentSubject: row.current_subject || "",
          todaySeconds: member.todaySeconds,
        };
      }),
    };
  }
  return dashboard;
}

async function loadStudyHistory(range, now) {
  const model = await readCafeModel("get_study_cafe_period_totals", {
    p_start: range.start, p_end: range.end, p_now: now.toISOString(),
  }, ["totals", "profiles", "presence", "onlineStudents"]);
  const sessionPath = [
    `study_cafe_sessions?started_at=gte.${encodeURIComponent(range.start)}`,
    `started_at=lt.${encodeURIComponent(range.end)}`,
    "select=student_id,status,elapsed_seconds,active_started_at",
    "order=started_at.asc,id.asc",
  ].join("&");
  const [students, sessions, applicationRows] = await Promise.all([
    requestAllSupabase(
      "students?student_category=in.(online_managed,lecture)&account_type=eq.student&select=id,name,phone,class_name,account_type,is_active&order=name.asc,id.asc"
    ),
    model ? Promise.resolve(model.totals) : requestAllSupabase(sessionPath),
    requestAllSupabase(
      "lecture_applications?status=eq.approved&approved_student_id=not.is.null&select=approved_student_id,phone&order=created_at.desc,id.desc"
    ),
  ]);
  const report = buildStudyHistorySummary(mergeStudyHistoryPhones(students, applicationRows), sessions, now);
  return {
    serverNow: now.toISOString(),
    startDate: range.startDate,
    endDate: range.endDate,
    totalSeconds: report.reduce((sum, student) => sum + student.totalSeconds, 0),
    students: report,
  };
}

async function loadStudyHistoryDetail(range, studentId, now) {
  const encodedStudentId = encodeURIComponent(studentId);
  const sessionPath = [
    `study_cafe_sessions?student_id=eq.${encodedStudentId}`,
    `started_at=gte.${encodeURIComponent(range.start)}`,
    `started_at=lt.${encodeURIComponent(range.end)}`,
    "select=id,student_id,subject_name,status,elapsed_seconds,started_at,active_started_at,ended_at",
    "order=started_at.asc,id.asc",
  ].join("&");
  const [studentRows, sessions, applicationRows] = await Promise.all([
    requestSupabase(
      "GET",
      `students?id=eq.${encodedStudentId}&student_category=in.(online_managed,lecture)&account_type=eq.student&select=id,name,phone,class_name,account_type,is_active&limit=1`
    ),
    requestAllSupabase(sessionPath),
    requestSupabase(
      "GET",
      `lecture_applications?status=eq.approved&approved_student_id=eq.${encodedStudentId}&select=approved_student_id,phone&order=created_at.desc,id.desc&limit=1`
    ),
  ]);
  const studentsWithPhones = mergeStudyHistoryPhones(studentRows, applicationRows);
  const student = studentsWithPhones[0] || null;
  if (!student || student.account_type === "teacher" || student.class_name === "스터디카페 운영계정") {
    const error = new Error("student_not_found");
    error.status = 404;
    throw error;
  }
  return {
    startDate: range.startDate,
    endDate: range.endDate,
    student: buildStudyHistoryDetail(student, sessions, now),
  };
}

function mergeStudyHistoryPhones(studentRows, applicationRows) {
  const applicationPhoneMap = new Map();
  (Array.isArray(applicationRows) ? applicationRows : []).forEach((application) => {
    const studentId = String(application?.approved_student_id || "").trim();
    const phone = String(application?.phone || "").trim();
    if (studentId && phone && !applicationPhoneMap.has(studentId)) {
      applicationPhoneMap.set(studentId, phone);
    }
  });
  return (Array.isArray(studentRows) ? studentRows : []).map((student) => {
    if (String(student?.phone || "").trim()) return student;
    const applicationPhone = applicationPhoneMap.get(student?.id);
    return applicationPhone ? { ...student, phone: applicationPhone } : student;
  });
}

function buildStudyHistorySummary(studentRows, sessionRows, now = new Date()) {
  const totals = aggregateSessionSeconds(Array.isArray(sessionRows) ? sessionRows : [], now);
  return (Array.isArray(studentRows) ? studentRows : [])
    .filter((student) => (
      student?.id &&
      student.account_type !== "teacher" &&
      student.class_name !== "스터디카페 운영계정" &&
      (student.is_active !== false || totals.has(student.id))
    ))
    .map((student) => ({
      studentId: student.id,
      name: student.name || "이름 미등록",
      phone: student.phone || "",
      totalSeconds: totals.get(student.id) || 0,
    }))
    .sort(sortStudyHistoryStudents);
}

function buildStudyHistoryDetail(student, sessionRows, now = new Date()) {
  const dates = new Map();
  (Array.isArray(sessionRows) ? sessionRows : []).forEach((session) => {
    if (!session?.started_at) return;
    const studyDate = getKstDateKey(session.started_at);
    if (!studyDate) return;
    const entry = {
      id: String(session.id || ""),
      subject: String(session.subject_name || ""),
      status: String(session.status || ""),
      startedAt: session.started_at,
      endedAt: session.ended_at || null,
      endedStudyDate: session.ended_at ? getKstDateKey(session.ended_at) : "",
      totalSeconds: getSessionElapsedSeconds(session, now),
    };
    if (!dates.has(studyDate)) dates.set(studyDate, []);
    dates.get(studyDate).push(entry);
  });
  const days = [...dates.entries()].map(([date, sessions]) => ({
    date,
    totalSeconds: sessions.reduce((sum, session) => sum + session.totalSeconds, 0),
    sessions,
  })).sort((left, right) => right.date.localeCompare(left.date));
  return {
    studentId: student.id,
    name: student.name || "이름 미등록",
    phone: student.phone || "",
    totalSeconds: days.reduce((sum, day) => sum + day.totalSeconds, 0),
    days,
  };
}

function sortStudyHistoryStudents(left, right) {
  if (right.totalSeconds !== left.totalSeconds) return right.totalSeconds - left.totalSeconds;
  const nameOrder = left.name.localeCompare(right.name, "ko");
  return nameOrder || left.studentId.localeCompare(right.studentId, "ko", { numeric: true });
}

async function getActiveSession(studentId) {
  const rows = await requestSupabase(
    "GET",
    `study_cafe_sessions?student_id=eq.${encodeURIComponent(studentId)}&status=in.(running,paused)&select=id,student_id,subject_name,status,elapsed_seconds,started_at,active_started_at,ended_at&order=started_at.desc&limit=1`
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function getStudentSeatLocation(studentId) {
  const encodedStudentId = encodeURIComponent(studentId);
  const [presenceRows, membershipRows] = await Promise.all([
    requestSupabase(
      "GET",
      `study_cafe_presence?student_id=eq.${encodedStudentId}&select=student_id,seat_number&limit=1`
    ),
    requestSupabase(
      "GET",
      `study_cafe_room_members?student_id=eq.${encodedStudentId}&select=room_id,student_id,seat_number&limit=1`
    ),
  ]);
  return {
    publicPresence: Array.isArray(presenceRows) ? presenceRows[0] || null : null,
    privateMembership: Array.isArray(membershipRows) ? membershipRows[0] || null : null,
  };
}

async function completeActiveSession(studentId, now) {
  const session = await getActiveSession(studentId);
  if (!session) return null;
  const rows = await requestSupabase(
    "PATCH",
    `study_cafe_sessions?id=eq.${encodeURIComponent(session.id)}`,
    {
      status: "completed",
      elapsed_seconds: getSessionElapsedSeconds(session, now),
      active_started_at: null,
      ended_at: now.toISOString(),
      updated_at: now.toISOString(),
    },
    { Prefer: "return=representation" }
  );
  return rows?.[0] || session;
}

async function requestSupabase(method, path, body, extraHeaders = {}, signal) {
  const supabaseUrl = process.env.SUPABASE_URL || "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!supabaseUrl || !serviceRoleKey) {
    const error = new Error("service_role_not_configured");
    error.status = 503;
    throw error;
  }
  const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/${path}`, {
    method,
    signal,
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const error = new Error("study_cafe_admin_store_unavailable");
    error.status = response.status === 404 ? 503 : 502;
    error.storeStatus = response.status;
    error.detail = await response.text().catch(() => "");
    throw error;
  }
  if (response.status === 204) return null;
  return response.json().catch(() => null);
}

async function requestAllSupabase(path, pageSize = SUPABASE_PAGE_SIZE) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await requestSupabase("GET", path, undefined, {
      Range: `${offset}-${offset + pageSize - 1}`,
    });
    const pageRows = Array.isArray(page) ? page : [];
    rows.push(...pageRows);
    if (pageRows.length < pageSize) break;
  }
  return rows;
}

async function broadcastStudyCafeAdminChange(change, roomId = "") {
  const supabaseUrl = process.env.SUPABASE_URL || "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!supabaseUrl || !serviceRoleKey) return;
  const baseUrl = supabaseUrl.replace(/\/$/, "");
  const headers = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
  };
  const changedAt = new Date().toISOString();
  const broadcasts = [
    fetch(`${baseUrl}/realtime/v1/api/broadcast/study-cafe-room-public/events/state-changed`, {
      method: "POST",
      headers,
      body: JSON.stringify({ change, source: "admin", changedAt }),
    }),
  ];
  if (roomId) {
    broadcasts.push(fetch(`${baseUrl}/realtime/v1/api/broadcast/study-cafe-room-public/events/room-changed`, {
      method: "POST",
      headers,
      body: JSON.stringify({ roomId, change: `admin-${change}`, changedAt }),
    }));
  }
  try {
    const responses = await Promise.all(broadcasts);
    responses.forEach((response) => {
      if (!response.ok) console.warn(`Study cafe admin realtime broadcast failed: ${response.status}`);
    });
  } catch (error) {
    console.warn("Study cafe admin realtime broadcast failed.", error);
  }
}

function readTeacherSession(req) {
  const { secret } = getConfig();
  const request = req?.headers ? req : { ...req, headers: {} };
  return readSessionToken(readCookie(request, COOKIE_NAME), secret);
}

async function readJson(req) {
  const maxBytes = 4 * 1024 * 1024;
  const tooLarge = () => Object.assign(new Error("request_too_large"), { status: 413 });
  if (req.body && typeof req.body === "object") {
    if (Buffer.byteLength(JSON.stringify(req.body), "utf8") > maxBytes) throw tooLarge();
    return req.body;
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > maxBytes) throw tooLarge();
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function normalizeStudentId(value) {
  const studentId = String(value || "").trim().slice(0, 64);
  return /^\d{4,6}$/.test(studentId) ? studentId : "";
}

function getSessionElapsedSeconds(session, now = new Date()) {
  const saved = Math.max(0, Number(session?.elapsed_seconds) || 0);
  if (session?.status !== "running" || !session.active_started_at) return Math.floor(saved);
  const activeMs = Math.max(0, now.getTime() - new Date(session.active_started_at).getTime());
  return Math.floor(saved + activeMs / 1000);
}

function aggregateSessionSeconds(rows, now) {
  const totals = new Map();
  rows.forEach((row) => {
    if (!row.student_id) return;
    totals.set(
      row.student_id,
      (totals.get(row.student_id) || 0) + getSessionElapsedSeconds(row, now)
    );
  });
  return totals;
}

async function rolloverActiveSessionsIfNeeded(now) {
  const activeRows = await requestSupabase(
    "GET",
    "study_cafe_sessions?status=in.(running,paused)&select=id,student_id,subject_name,status,elapsed_seconds,started_at,active_started_at,ended_at"
  );
  const currentDateKey = getKstDateKey(now);
  const boundary = kstDateKeyToUtc(currentDateKey);
  for (const session of Array.isArray(activeRows) ? activeRows : []) {
    if (!session.student_id || getKstDateKey(session.started_at) === currentDateKey) continue;
    await requestSupabase(
      "PATCH",
      `study_cafe_sessions?id=eq.${encodeURIComponent(session.id)}`,
      {
        status: "completed",
        elapsed_seconds: getSessionElapsedSeconds(session, boundary),
        active_started_at: null,
        ended_at: boundary.toISOString(),
        updated_at: boundary.toISOString(),
      },
      { Prefer: "return=minimal" }
    );
    try {
      await requestSupabase(
        "POST",
        "study_cafe_sessions",
        {
          student_id: session.student_id,
          subject_name: session.subject_name,
          status: session.status,
          elapsed_seconds: 0,
          started_at: boundary.toISOString(),
          active_started_at: session.status === "running" ? boundary.toISOString() : null,
          updated_at: now.toISOString(),
        },
        { Prefer: "return=minimal" }
      );
    } catch (error) {
      if (error.storeStatus !== 409) throw error;
    }
  }
}

function getKstDayBounds(now = new Date()) {
  const studyDate = new Date(
    now.getTime() + (9 - STUDY_DAY_START_HOUR_KST) * 60 * 60 * 1000
  );
  const year = studyDate.getUTCFullYear();
  const month = studyDate.getUTCMonth();
  const day = studyDate.getUTCDate();
  return {
    date: `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    start: new Date(Date.UTC(year, month, day, STUDY_DAY_START_HOUR_KST - 9)).toISOString(),
    end: new Date(Date.UTC(year, month, day + 1, STUDY_DAY_START_HOUR_KST - 9)).toISOString(),
  };
}

function getKstDateKey(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const studyDate = new Date(
    date.getTime() + (9 - STUDY_DAY_START_HOUR_KST) * 60 * 60 * 1000
  );
  return [
    studyDate.getUTCFullYear(),
    String(studyDate.getUTCMonth() + 1).padStart(2, "0"),
    String(studyDate.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

function kstDateKeyToUtc(dateKey) {
  const [year, month, day] = String(dateKey || "").split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, STUDY_DAY_START_HOUR_KST - 9));
}

function normalizeStudyHistoryRange(startValue, endValue) {
  const startDate = normalizeDateKey(startValue);
  const endDate = normalizeDateKey(endValue);
  if (!startDate || !endDate || startDate > endDate) return null;
  const start = kstDateKeyToUtc(startDate);
  const inclusiveEnd = kstDateKeyToUtc(endDate);
  const end = new Date(inclusiveEnd.getTime() + 24 * 60 * 60 * 1000);
  const days = Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
  if (days < 1 || days > STUDY_HISTORY_MAX_DAYS) return null;
  return {
    startDate,
    endDate,
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

function normalizeDateKey(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return "";
  return `${match[1]}-${match[2]}-${match[3]}`;
}

module.exports._private = {
  loadStudyHistory,
  aggregateSessionSeconds,
  buildStudyHistoryDetail,
  buildStudyHistorySummary,
  getKstDayBounds,
  getKstDateKey,
  getSessionElapsedSeconds,
  mergeStudyHistoryPhones,
  normalizeStudyHistoryRange,
  normalizeStudentId,
};
