const {
  COOKIE_NAME,
  getConfig,
  hasPermission,
  readCookie,
  readSessionToken,
} = require("./teacher-auth-utils");

const TABLE = "students";
const CONVERSION_ERRORS = [
  "invalid_cohort", "registration_number_cohort_mismatch", "registration_number_in_use", "student_not_found",
  "student_not_convertible", "study_session_running", "interview_records_exist", "managed_task_records_exist",
];
const INACTIVE_SELECT = "id,name,class_name,student_category,account_type,position,cohort,track,gender,app_registered_at,attendance_excluded,fitness_excluded,is_active,roster_removed_at,created_at";
const HISTORY_SEARCH_LIMIT = 30;

module.exports = async function handler(req, res) {
  const session = readSession(req);
  if (!session) {
    res.status(401).json({ ok: false, error: "unauthorized" });
    return;
  }

  try {
    if (req.method === "GET") {
      if (!hasPermission(session, "students.read")) {
        res.status(403).json({ ok: false, error: "forbidden" });
        return;
      }
      if (req.query?.history_search !== undefined) {
        if (session.role !== "admin") {
          res.status(403).json({ ok: false, error: "forbidden" });
          return;
        }
        const query = typeof req.query.history_search === "string" ? req.query.history_search.trim() : "";
        if (!query || query.length > 64) {
          res.status(400).json({ ok: false, error: "invalid_query" });
          return;
        }
        const params = new URLSearchParams({
          account_type: "eq.student",
          class_name: "neq.스터디카페 운영계정",
          select: "id,name,cohort,class_name,student_category,is_active,roster_removed_at",
          order: "cohort.desc.nullslast,id.asc",
          limit: String(HISTORY_SEARCH_LIMIT + 1),
        });
        if (/^\d+$/.test(query)) params.set("id", `eq.${query}`);
        else params.set("name", `imatch.${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
        const students = await requestSupabase("GET", `${TABLE}?${params}`) || [];
        res.setHeader("Cache-Control", "no-store");
        res.status(200).json({ ok: true, students: students.slice(0, HISTORY_SEARCH_LIMIT), hasMore: students.length > HISTORY_SEARCH_LIMIT });
        return;
      }
      const historyId = String(req.query?.history || "").trim();
      if (historyId) {
        if (session.role !== "admin") {
          res.status(403).json({ ok: false, error: "forbidden" });
          return;
        }
        const history = await requestSupabase("POST", "rpc/student_person_history", { p_student_id: historyId });
        if (history?.students?.length) {
          const ids = history.students.map((student) => JSON.stringify(student.id)).join(",");
          const params = new URLSearchParams({ id: `in.(${ids})`, select: "id,track,roster_removed_at" });
          const details = await requestSupabase("GET", `${TABLE}?${params}`) || [];
          const byId = new Map(details.map((student) => [student.id, student]));
          history.students = history.students.map((student) => ({ ...student, ...byId.get(student.id) }));
        }
        res.setHeader("Cache-Control", "no-store");
        res.status(history?.ok ? 200 : 404).json(history || { ok: false, error: "student_not_found" });
        return;
      }
      // shortcut: PostgREST returns at most 1000 rows, page this when inactive students approach that.
      const students = await requestSupabase(
        "GET",
        `${TABLE}?is_active=eq.false&account_type=eq.student&select=${INACTIVE_SELECT}&order=created_at.desc,id.asc&limit=1000`
      );
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ ok: true, students: students || [] });
      return;
    }

    if (req.method === "POST") {
      if (session.role !== "admin" || !hasPermission(session, "students.read")) {
        res.status(403).json({ ok: false, error: "forbidden" });
        return;
      }

      const body = await readJson(req);
      if (body.action) {
        await handlePersonAction(body, session, res);
        return;
      }
      const students = Array.isArray(body.students) ? body.students : [];
      const rows = students.map(normalizeStudentRow).filter(Boolean);
      if (!rows.length) {
        res.status(400).json({ ok: false, error: "missing_students" });
        return;
      }

      for (const row of rows) {
        await upsertStudent(row);
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (req.method === "DELETE") {
      if (session.role !== "admin" || !hasPermission(session, "students.read")) {
        res.status(403).json({ ok: false, error: "forbidden" });
        return;
      }

      const body = await readJson(req);
      const id = String(body.id || "").trim();
      if (!id) {
        res.status(400).json({ ok: false, error: "missing_id" });
        return;
      }

      if (body.scope === "roster") {
        const name = typeof body.name === "string" ? body.name : "";
        if (!name.trim()) {
          res.status(400).json({ ok: false, error: "invalid_request" });
          return;
        }
        const target = `${TABLE}?id=eq.${encodeURIComponent(id)}&name=eq.${encodeURIComponent(name)}&account_type=eq.student&select=roster_removed_at`;
        const changed = await requestSupabase("PATCH", `${target}&roster_removed_at=is.null`, {
          is_active: false,
          roster_removed_at: new Date().toISOString(),
        }, { Prefer: "return=representation" });
        // A retry after a successful removal should return the original removal time.
        const removed = changed?.[0] || (await requestSupabase("GET", target))?.[0];
        if (!removed?.roster_removed_at) {
          res.status(404).json({ ok: false, error: "student_not_found" });
          return;
        }
        res.status(200).json({ ok: true, rosterRemovedAt: removed.roster_removed_at });
        return;
      }

      await requestSupabase("PATCH", `${TABLE}?id=eq.${encodeURIComponent(id)}`, { is_active: false }, {
        Prefer: "return=minimal",
      });
      res.status(200).json({ ok: true });
      return;
    }

    // 기존 수강생을 온라인 관리반 기수 번호로 전환한다. 기록 이동은 DB 함수가 한 번에 처리한다.
    if (req.method === "PATCH") {
      if (session.role !== "admin" || !hasPermission(session, "students.read")) {
        res.status(403).json({ ok: false, error: "forbidden" });
        return;
      }

      const body = await readJson(req);
      const id = String(body.id || "").trim();
      const newId = String(body.newId || "").trim();
      const cohort = Number(body.cohort);
      if (!id || !newId || !Number.isInteger(cohort)) {
        res.status(400).json({ ok: false, error: "invalid_request" });
        return;
      }
      try {
        const result = await requestSupabase("POST", "rpc/convert_student_to_online_managed", {
          p_old_id: id, p_new_id: newId, p_cohort: cohort, p_actor: session.username || "admin",
        });
        res.status(200).json(result);
      } catch (error) {
        const code = CONVERSION_ERRORS.find((value) => value === error.storeMessage);
        if (!code) throw error;
        res.status(409).json({ ok: false, error: code });
      }
      return;
    }

    res.setHeader("Allow", "GET, POST, PATCH, DELETE");
    res.status(405).json({ ok: false });
  } catch (error) {
    console.error(error);
    res.status(error.status || 500).json({ ok: false, error: error.message || "student_store_error" });
  }
};

function readSession(req) {
  const { secret } = getConfig();
  return readSessionToken(readCookie(req, COOKIE_NAME), secret);
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function normalizeStudentRow(student) {
  const id = String(student.id || "").trim();
  const name = String(student.name || "").trim();
  if (!id || !name) return null;
  const className = String(student.class_name || student.className || "오프라인반").trim() || "오프라인반";
  const studentCategory = normalizeStudentCategory(student.student_category || student.studentCategory, id, className);
  const cohort = normalizeCohort(student.cohort, id, studentCategory);
  return {
    id,
    name,
    class_name: className,
    student_category: studentCategory,
    cohort,
    track: String(student.track || "").trim() || null,
    attendance_excluded: student.attendance_excluded === true || student.attendanceExcluded === true || studentCategory !== "offline",
    fitness_excluded: student.fitness_excluded === true || student.fitnessExcluded === true,
    created_at: student.created_at || student.createdAt || new Date().toISOString(),
  };
}

function isOnlineClassName(className) {
  return String(className || "").includes("온라인");
}

function normalizeStudentCategory(value, studentId, className) {
  const category = String(value || "").trim().toLowerCase();
  if (["offline", "online_managed", "lecture"].includes(category)) return category;
  if (String(studentId || "").startsWith("2") || /^9\d{5}$/.test(String(studentId || ""))) return "lecture";
  return isOnlineClassName(className) ? "online_managed" : "offline";
}

function normalizeCohort(value, studentId, studentCategory) {
  if (studentCategory === "lecture") return null;
  const explicit = Number(value);
  if (Number.isInteger(explicit) && explicit >= 1 && explicit <= 99) return explicit;
  const id = String(studentId || "").trim();
  if (!/^\d{4,5}$/.test(id)) return null;
  const inferred = Number(id.slice(0, -3));
  return Number.isInteger(inferred) && inferred >= 1 && inferred <= 99 ? inferred : null;
}

async function handlePersonAction(body, session, res) {
  const id = String(body.id || "").trim();
  if (body.action === "link_person" && id && body.otherId) {
    const result = await requestSupabase("POST", "rpc/link_student_person", {
      p_student_id: id, p_other_id: String(body.otherId).trim(), p_actor: session.username || "admin",
    });
    res.status(result?.ok ? 200 : 404).json(result || { ok: false, error: "student_not_found" });
    return;
  }
  if (body.action === "unlink_person" && id) {
    await requestSupabase("DELETE", `student_person_links?student_id=eq.${encodeURIComponent(id)}`);
    res.status(200).json({ ok: true });
    return;
  }
  const phones = body.action === "set_phones" && Array.isArray(body.phones)
    ? body.phones.map((item) => ({ id: String(item?.id || "").trim(), phone: String(item?.phone || "").replace(/\D/g, "") }))
    : [];
  if (!phones.length || phones.some((item) => !item.id || (item.phone && !/^01[0-9]{8,9}$/.test(item.phone)))) {
    res.status(400).json({ ok: false, error: "invalid_request" });
    return;
  }
  for (const item of phones) {
    await requestSupabase("PATCH", `${TABLE}?id=eq.${encodeURIComponent(item.id)}&account_type=eq.student`, { phone: item.phone || null }, {
      Prefer: "return=minimal",
    });
  }
  res.status(200).json({ ok: true });
}

async function upsertStudent(row) {
  const existingRows = await requestSupabase(
    "GET",
    `${TABLE}?id=eq.${encodeURIComponent(row.id)}&select=id,name,is_active`,
    null
  ) || [];
  const existing = existingRows[0];

  if (!existing) {
    await requestSupabase("POST", TABLE, { ...row, is_active: true }, {
      Prefer: "return=minimal",
    });
    return;
  }

  const payload = {
    name: row.name,
    class_name: row.class_name,
    student_category: row.student_category,
    cohort: row.cohort,
    track: row.track,
    attendance_excluded: row.attendance_excluded,
    fitness_excluded: row.fitness_excluded,
    is_active: true,
  };

  if (existing.is_active === false) {
    payload.gender = null;
    payload.password_hash = null;
    payload.device_token = null;
    payload.app_registered_at = null;
    payload.phone = null;
    // 비활성 번호를 다른 사람에게 다시 쓰면 이전 사람과의 연결을 끊는다.
    if (existing.name !== row.name) {
      await requestSupabase("DELETE", `student_person_links?student_id=eq.${encodeURIComponent(row.id)}`);
    }
  }

  await requestSupabase("PATCH", `${TABLE}?id=eq.${encodeURIComponent(row.id)}`, payload, {
    Prefer: "return=minimal",
  });
}

async function requestSupabase(method, path, body, extraHeaders = {}) {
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
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    const error = new Error(`supabase_${response.status}`);
    error.status = 502;
    error.storeMessage = String((await response.json().catch(() => null))?.message || "");
    throw error;
  }

  if (response.status === 204) return null;
  return response.json().catch(() => null);
}
