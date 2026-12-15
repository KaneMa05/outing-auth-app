"use strict";

const Rules = require("../online-managed-rules.js");
const Curriculum = require("../online-managed-curriculum.js");
const { createPaging } = require("./online-managed-paging.cjs");
// 순공시간 조회 화면과 같은 집계(새벽 4시에 하루가 바뀜)를 쓴다.
const StudyHistory = require("../api/study-cafe-admin.js")._private;

// 상담 방식: 전화 / ZOOM / 대면
const CONSULTATION_METHODS = ["phone", "zoom", "in_person"];

function createStage3({ store, clock, loadConfig, loadTasks, loadStudent, examSubmissionsFor, isEligible, requireAdmin, stage2 }) {
  const query = encodeURIComponent;
  const paging = createPaging(store);
  function fail(message, status = 400) {
    throw Object.assign(new Error(message), { status });
  }

  function assertEligible(student, config) {
    if (!isEligible(student, config)) fail("student_not_found", 404);
  }

  async function adminStudent(session, studentId) {
    requireAdmin(session);
    if (typeof studentId !== "string" || !studentId.trim() || studentId.length > 64) fail("invalid_request");
    const [config, student] = await Promise.all([loadConfig(), loadStudent(studentId)]);
    assertEligible(student, config);
    return { student, config };
  }

  async function studyChecks(studentId, from, to) {
    return (await store("GET", "online_managed_study_checks?student_id=eq." + query(studentId) +
      "&study_date=gte." + from + "&study_date=lte." + to + "&select=study_date,items&order=study_date.asc&limit=400")) || [];
  }

  async function studyWeek(student, body) {
    const config = await loadConfig();
    assertEligible(student, config);
    const today = Rules.kstDateKey(clock());
    const currentWeek = Rules.weekOfDate(config, today);
    const week = body.week === undefined ? Math.max(1, Math.min(config.weekCount, currentWeek)) : Number(body.week);
    if (!Number.isInteger(week) || week < 1 || week > config.weekCount) fail("invalid_week");
    const monday = Rules.weekMonday(config, week);
    const checks = await studyChecks(student.id, monday, Rules.addDays(monday, 6));
    return { ok: true, week, weekCount: config.weekCount, today, days: Rules.studyWeek(Curriculum, config, week, student.track, checks, today) };
  }

  function reportMonth(input, config, today) {
    const firstMonth = config.startDate.slice(0, 7);
    const lastMonth = Rules.addDays(config.startDate, config.weekCount * 7 + 6).slice(0, 7);
    const current = today.slice(0, 7);
    const month = input === undefined ? [firstMonth, current, lastMonth].sort()[1] : String(input);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < firstMonth || month > lastMonth) fail("invalid_month");
    const end = new Date(month + "-01T00:00:00Z");
    end.setUTCMonth(end.getUTCMonth() + 1);
    return { month, firstMonth, lastMonth, from: month + "-01", to: Rules.addDays(end.toISOString().slice(0, 10), -1) };
  }

  async function reportFor(student, config, input) {
    assertEligible(student, config);
    const now = clock();
    const today = Rules.kstDateKey(now);
    const period = reportMonth(input, config, today);
    const id = query(student.id);
    const [regularTasks, exemptions, submissions, rankRows, penalties, checks] = await Promise.all([
      loadTasks(config),
      stage2.loadExemptions([student]),
      store("GET", "online_managed_submissions?student_id=eq." + id + "&select=task_id,submitted_at,is_late,review_status&limit=300"),
      store("GET", "online_managed_weekly_ranks?student_id=eq." + id + "&select=task_id,exam_id,score,wrong_count,rank,total&limit=100"),
      store("GET", "penalties?student_id=eq." + id + "&deleted_at=is.null&select=id,points,reason,source,created_at&order=created_at.desc&limit=500"),
      studyChecks(student.id, period.from, period.to),
    ]);
    const daily = await stage2.loadDailyTasks(regularTasks, [student]);
    const inMonth = (date) => date >= period.from && date <= period.to;
    const taskDate = (task) => task.task_date || Rules.kstDateKey(task.due_at);
    const selected = [...regularTasks, ...daily].filter((task) => inMonth(taskDate(task)) &&
      (!student.created_at || new Date(student.created_at) <= new Date(task.due_at)));
    const dailySubmissions = await stage2.dailySubmissions(selected.filter((task) => task.kind === "daily_fitness"), [student]);
    const examsByTask = new Map(regularTasks.filter(task => task.exam_id).map(task => [task.id, task.exam_id]));
    const rankByTask = new Map((rankRows || []).filter(row => examsByTask.has(row.task_id) &&
      examsByTask.get(row.task_id) === row.exam_id).map((row) => [row.task_id, row]));
    const allSubmissions = [...(submissions || []), ...dailySubmissions];
    const rankHistory = regularTasks.filter((task) => task.kind === "weekly_exam" && taskDate(task) <= period.to && rankByTask.has(task.id))
      .map((task) => ({ ...rankByTask.get(task.id), date: taskDate(task), title: task.title, week: task.week_number }));
    // 점수 산출 전이라도 실제 연결된 주간평가 응시 기록은 제출 상태에 반영한다.
    const exams = new Map(await Promise.all(selected.filter((task) => task.kind === "weekly_exam" && task.exam_id && !rankByTask.has(task.id))
      .map(async (task) => {
        const { submissions } = await examSubmissionsFor(task.exam_id, [student.id]);
        return [task.id, submissions.some((row) => row.status === "submitted")];
      })));
    const records = selected.map((task) => Rules.taskRecord(task, student.id, now, allSubmissions, exemptions, rankByTask.has(task.id) || exams.get(task.id)))
      .sort((a, b) => a.date.localeCompare(b.date) || a.dueAt.localeCompare(b.dueAt));
    const firstWeek = Math.max(1, Rules.weekOfDate(config, period.from));
    const lastWeek = Math.min(config.weekCount, Rules.weekOfDate(config, period.to));
    const days = [];
    for (let week = firstWeek; week <= lastWeek; week++) {
      days.push(...Rules.studyWeek(Curriculum, config, week, student.track, checks, today)
        .filter((day) => day.elapsed && inMonth(day.date)));
    }
    const items = days.flatMap((day) => day.items);
    const activePenalties = penalties || [];
    return {
      ok: true, month: period.month, firstMonth: period.firstMonth, lastMonth: period.lastMonth,
      records, rankHistory,
      progress: { completed: items.filter((item) => item.completed).length, planned: items.length },
      penaltyTotal: activePenalties.reduce((sum, row) => sum + (Number(row.points) || 0), 0),
      penalties: activePenalties.filter((row) => inMonth(Rules.kstDateKey(row.created_at))),
      consultThreshold: config.consultThreshold,
    };
  }

  async function monthlyReport(student, body) {
    return reportFor(student, await loadConfig(), body.month);
  }

  async function studyDays(student, from, to, now) {
    const range = StudyHistory.normalizeStudyHistoryRange(from, to);
    const sessions = await paging.getAll("study_cafe_sessions?student_id=eq." + query(student.id) +
      "&started_at=gte." + query(range.start) + "&started_at=lt." + query(range.end) +
      "&select=id,subject_name,status,elapsed_seconds,started_at,active_started_at,ended_at");
    return StudyHistory.buildStudyHistoryDetail(student, sessions, now).days;
  }

  // 학생 홈의 순공시간 목표: 오늘과 이번 주(월~일) 합계. 관리 시작 전에는 null.
  async function studyProgress(student, config) {
    const now = clock();
    const date = StudyHistory.getKstDayBounds(now).date;
    if (date < config.startDate) return null;
    const days = await studyDays(student, Rules.addDays(date, -Rules.kstWeekday(date)), date, now);
    return {
      date,
      todaySeconds: days.find((day) => day.date === date)?.totalSeconds || 0,
      weekSeconds: days.reduce((total, day) => total + day.totalSeconds, 0),
    };
  }

  // 학생이 정한 순공 챌린지 목표. 아직 안 정했으면 null, 못 읽었으면 undefined(응답에서 빠진다).
  async function studyGoal(student) {
    try {
      const row = (await store("GET", "online_managed_study_goals?student_id=eq." + query(student.id) +
        "&select=daily_minutes,weekly_minutes&limit=1"))?.[0];
      return row ? { dailyMinutes: row.daily_minutes, weeklyMinutes: row.weekly_minutes } : null;
    } catch (error) {
      console.error("online_managed_study_goal_failed", error?.status || "", String(error?.message || "").slice(0, 120));
      return undefined;
    }
  }

  async function saveStudyGoal(student, body) {
    const goal = Rules.parseStudyGoal(body);
    if (!goal) fail("invalid_study_goal");
    await store("POST", "online_managed_study_goals?on_conflict=student_id", {
      student_id: student.id, daily_minutes: goal.dailyMinutes, weekly_minutes: goal.weeklyMinutes, updated_at: clock().toISOString(),
    }, { Prefer: "resolution=merge-duplicates,return=minimal" });
    return { ok: true, studyGoal: goal };
  }

  // 스터디카페 순공시간: 선택한 달의 합계·과목별 합계와, 달과 관계없이 오늘까지 최근 7일·그 전 7일.
  async function studyTime(student, month, now) {
    const today = StudyHistory.getKstDayBounds(now).date;
    const weekFrom = Rules.addDays(today, -6);
    const previousFrom = Rules.addDays(today, -13);
    const monthFrom = month + "-01";
    const days = await studyDays(student, monthFrom < previousFrom ? monthFrom : previousFrom, today, now);
    const sum = (list) => list.reduce((total, row) => total + row.totalSeconds, 0);
    const monthDays = days.filter((day) => day.date.startsWith(month) && day.totalSeconds > 0);
    const subjects = new Map();
    monthDays.flatMap((day) => day.sessions).forEach((row) => {
      if (row.totalSeconds) subjects.set(row.subject, (subjects.get(row.subject) || 0) + row.totalSeconds);
    });
    return {
      monthSeconds: sum(monthDays), studiedDays: monthDays.length,
      subjects: [...subjects].map(([subject, seconds]) => ({ subject, seconds })).sort((a, b) => b.seconds - a.seconds),
      week: Array.from({ length: 7 }, (_, index) => {
        const date = Rules.addDays(weekFrom, index);
        return { date, seconds: days.find((day) => day.date === date)?.totalSeconds || 0 };
      }),
      previousWeekSeconds: sum(days.filter((day) => day.date >= previousFrom && day.date < weekFrom)),
    };
  }

  async function studentDetail(session, body) {
    const { student, config } = await adminStudent(session, body.studentId);
    const [report, goal, consultations] = await Promise.all([
      reportFor(student, config, body.month),
      studyGoal(student),
      store("GET", "online_managed_consultations?student_id=eq." + query(student.id) +
        "&select=id,consulted_on,consulted_at,method,summary,follow_up,created_by,created_at&order=consulted_on.desc,created_at.desc&limit=100"),
    ]);
    // 순공시간을 못 읽어도 상담·리포트는 보여준다. 0시간으로 오해하지 않게 null로 알린다.
    const study = await studyTime(student, report.month, clock()).catch((error) => {
      console.error("online_managed_study_time_failed", error?.status || "", String(error?.message || "").slice(0, 120));
      return null;
    });
    return { ok: true, student, report, study, studyGoal: goal, consultations: consultations || [], today: Rules.kstDateKey(clock()) };
  }

  async function addConsultation(session, body) {
    const { student } = await adminStudent(session, body.studentId);
    const date = String(body.date || "");
    const summary = typeof body.summary === "string" ? body.summary.trim() : "";
    const followUp = typeof body.followUp === "string" ? body.followUp.trim() : "";
    const requestId = String(body.requestId || "");
    const method = String(body.method || "");
    const time = String(body.time || "");
    const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
    // 상담 일시는 한국 시간으로 받는다. 미래 일시는 받지 않는다.
    const consultedAt = Rules.isDateKey(date) && timeMatch
      ? Rules.kstDateTime(date, time)
      : null;
    if (!Rules.isDateKey(date) || Rules.kstDateKey(Rules.kstDateTime(date)) !== date || !consultedAt ||
      consultedAt > clock() || !CONSULTATION_METHODS.includes(method) ||
      summary.length < 2 || summary.length > 2000 || followUp.length > 1000 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
      fail("invalid_consultation");
    }
    const fields = {
      id: requestId, student_id: student.id, consulted_on: date, method, summary,
      follow_up: followUp || null, created_by: String(session.username || "admin").slice(0, 100),
    };
    const rows = await store("POST", "online_managed_consultations?on_conflict=id", { ...fields, consulted_at: consultedAt.toISOString() }, {
      Prefer: "resolution=ignore-duplicates,return=representation",
    });
    const consultation = rows?.[0] || (await store("GET", "online_managed_consultations?id=eq." + requestId +
      "&student_id=eq." + query(student.id) + "&select=*&limit=1"))?.[0];
    // timestamptz는 DB 표기 형식이 달라질 수 있어 시각 값으로 비교한다.
    if (!consultation || Object.entries(fields).some(([key, value]) => consultation[key] !== value) ||
      Date.parse(consultation.consulted_at) !== consultedAt.getTime()) fail("consultation_conflict", 409);
    return { ok: true, consultation };
  }

  return { studyWeek, monthlyReport, studyProgress, studyGoal, saveStudyGoal, studentDetail, addConsultation };
}

module.exports = { createStage3 };
