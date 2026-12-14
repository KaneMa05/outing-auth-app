"use strict";

// 온관반 월간 리포트(발급형). 4주 단위 회차마다 관리자가 초안을 만들고, 코멘트를 확인한 뒤 학생 앱에 발행한다.
// 발행 시점의 숫자를 data에 그대로 저장한다(발행본은 이후 성적 변화에 따라 바뀌지 않는다). 모든 호출은 인증된 API에서만 받는다.
const Rules = require("../online-managed-rules.js");
const Curriculum = require("../online-managed-curriculum.js");
const { createPaging } = require("./online-managed-paging.cjs");

const WEEKS_PER_PERIOD = 4;
const REPORT_LIST_SELECT = "id,student_id,period_index,week_from,week_to,period_from,period_to,status,edition,published_at,viewed_at";

function reportPeriods(config) {
  const count = Math.max(1, Math.ceil((config.weekCount || 1) / WEEKS_PER_PERIOD));
  return Array.from({ length: count }, (_, index) => {
    const weekFrom = index * WEEKS_PER_PERIOD + 1;
    const weekTo = Math.min((index + 1) * WEEKS_PER_PERIOD, config.weekCount || weekFrom);
    return {
      index: index + 1, weekFrom, weekTo,
      from: Rules.weekMonday(config, weekFrom),
      to: Rules.addDays(Rules.weekMonday(config, weekTo), 6),
    };
  });
}

// 숫자로 자동 코멘트 초안을 만든다(관리자가 고쳐 쓴다). 성적 → 과제 → 공부 → 벌점 → 맺음 순으로 짧게 쓴다.
function draftComment(data) {
  const parts = [];
  const fin = (value) => typeof value === "number" && Number.isFinite(value);
  const series = data.exams?.series || [];
  const first = series[0];
  const inPeriod = series.filter((row) => row.inPeriod);
  const last = inPeriod[inPeriod.length - 1];
  const compare = first && last && first !== last;
  const wrongDiff = compare && fin(first.wrongCount) && fin(last.wrongCount) ? first.wrongCount - last.wrongCount : null;
  const rankDiff = compare && first.rank && last.rank ? first.rank - last.rank : null;
  if (wrongDiff !== null && wrongDiff > 0 && rankDiff !== null && rankDiff > 0) {
    parts.push(`처음 ${first.wrongCount}개였던 틀린 개수가 ${last.wrongCount}개까지 줄었고, 전체 석차도 ${first.rank}위에서 ${last.rank}위로 올랐어요.`);
  } else {
    if (wrongDiff !== null) {
      parts.push(wrongDiff > 0 ? `처음 ${first.wrongCount}개였던 틀린 개수가 ${last.wrongCount}개까지 줄었어요.`
        : wrongDiff < 0 ? `틀린 개수가 ${first.wrongCount}개에서 ${last.wrongCount}개로 늘었어요. 오답노트로 틀린 문제를 한 번 더 정리해 봅시다.`
        : `틀린 개수는 ${last.wrongCount}개로 처음과 같아요.`);
    }
    if (rankDiff !== null) {
      parts.push(rankDiff > 0 ? `전체 석차는 ${first.rank}위에서 ${last.rank}위로 올랐어요.`
        : rankDiff < 0 ? `전체 석차는 ${first.rank}위에서 ${last.rank}위로 내려갔어요.` : `전체 석차는 ${last.rank}위를 유지했어요.`);
    } else if (last && (last.rank || fin(last.wrongCount))) {
      const bits = [fin(last.wrongCount) ? `틀린 개수 ${last.wrongCount}개` : "", last.rank ? `전체 석차 ${last.rank}위${last.total ? `(${last.total}명 중)` : ""}` : ""].filter(Boolean);
      parts.push(`이번 회차 주간평가는 ${bits.join(", ")}예요.`);
    }
  }
  const tasks = data.tasks || {};
  if (fin(tasks.rate)) {
    if (tasks.rate >= 100 && !tasks.late) parts.push("과제는 모두 기한 안에 냈어요.");
    else {
      const extra = [tasks.late ? `지각 ${tasks.late}건` : "", tasks.missing ? `미제출 ${tasks.missing}건` : ""].filter(Boolean).join(", ");
      parts.push(`과제 제출률은 ${tasks.rate}%예요${extra ? `(${extra})` : ""}.${tasks.missing ? " 다음 회차에는 마감 전날 과제 탭을 한 번 더 확인해 주세요." : ""}`);
    }
  }
  const study = data.study || {};
  const hours = fin(study.seconds) && study.seconds >= 60 ? (() => {
    const minutes = Math.floor(study.seconds / 60);
    return `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}시간` : ""}${minutes % 60 ? ` ${minutes % 60}분` : ""}`.trim();
  })() : "";
  if (study.planned) {
    const rate = Math.round((study.completed / study.planned) * 100);
    parts.push(rate >= 80
      ? `오늘의 공부 체크도 ${rate}%로 꾸준했어요${hours ? `. 스터디카페 순공시간은 ${hours}이에요` : ""}.`
      : `오늘의 공부 체크는 ${rate}%였어요. 강의를 본 날 바로 체크하는 습관을 만들어 봅시다.${hours ? ` 스터디카페 순공시간은 ${hours}이에요.` : ""}`);
  } else if (hours) {
    parts.push(`스터디카페 순공시간은 ${hours}이에요.`);
  }
  const penalties = data.penalties || {};
  const threshold = penalties.consultThreshold || 10;
  if (fin(penalties.total) && penalties.total >= threshold - 2) {
    parts.push(penalties.total >= threshold
      ? `누적 벌점이 ${penalties.total}점으로 원장님 상담 기준(${threshold}점)에 이르렀어요.`
      : `누적 벌점이 ${penalties.total}점이에요. ${threshold}점이 되면 원장님 상담이 잡히니 남은 과제를 꼭 챙겨 주세요.`);
  } else if (penalties.periodPoints) {
    parts.push(`이번 회차 벌점은 ${penalties.periodPoints}점이에요.`);
  }
  if (!parts.length) return "이번 회차 기록을 정리했어요. 다음 회차도 함께 꾸준히 해 봅시다.";
  const good = (!fin(tasks.rate) || tasks.rate >= 90) && !penalties.periodPoints;
  parts.push(good ? "다음 회차도 지금처럼 이어가 봅시다." : "다음 회차에 함께 끌어올려 봅시다.");
  return parts.join(" ").slice(0, 2000);
}

function createReports({ store, clock, loadConfig, loadTasks, loadOnlineStudents, examSubmissionsFor, isEligible, requireAdmin, stage2, push }) {
  const q = encodeURIComponent;
  const paging = createPaging(store);
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
  const uuid = (value) => /^[0-9a-f-]{36}$/i.test(String(value || ""));

  function pickPeriod(config, input) {
    const periods = reportPeriods(config);
    const today = Rules.kstDateKey(clock());
    // 기본: 오늘이 속했거나 이미 끝난 회차 중 가장 최근 회차.
    const started = periods.filter((period) => period.from <= today);
    const fallback = started[started.length - 1] || periods[0];
    const period = input === undefined || input === null || input === "" ? fallback : periods.find((row) => row.index === Number(input));
    if (!period) fail("invalid_period");
    return { periods, period, today };
  }

  // 한 학생의 회차 리포트 숫자를 모은다(발행 시 그대로 저장).
  async function buildData(student, config, period) {
    const now = clock();
    const id = q(student.id);
    const tasks = await loadTasks(config);
    // 순공시간: 회차 기간 안에 시작한 스터디카페 공부 세션의 누적 시간. 스터디카페와 같이 새벽 4시에 하루가 바뀐다.
    const fromIso = Rules.kstDateTime(period.from, "04:00").toISOString();
    const toIso = new Date(Rules.kstDateTime(Rules.addDays(period.to, 1), "04:00").getTime() - 1).toISOString();
    const [daily, exemptions, submissions, rankRows, penalties, checks, sessions] = await Promise.all([
      stage2.loadDailyTasks(tasks, [student]),
      stage2.loadExemptions([student]),
      paging.getAll(`online_managed_submissions?student_id=eq.${id}&select=id,task_id,submitted_at,is_late,review_status,payload`),
      store("GET", `online_managed_weekly_ranks?student_id=eq.${id}&select=task_id,exam_id,week_number,score,wrong_count,rank,total&limit=200`),
      paging.getAll(`penalties?student_id=eq.${id}&deleted_at=is.null&select=id,points,reason,source,created_at`),
      store("GET", `online_managed_study_checks?student_id=eq.${id}&study_date=gte.${period.from}&study_date=lte.${period.to}&select=study_date,items&limit=100`),
      paging.getAll(`study_cafe_sessions?student_id=eq.${id}&started_at=gte.${q(fromIso)}&started_at=lte.${q(toIso)}&select=id,elapsed_seconds`).catch(() => []),
    ]);
    const enrolled = (task) => !student.created_at || new Date(student.created_at) <= new Date(task.due_at);
    const inPeriod = [...tasks, ...daily].filter((task) => task.week_number >= period.weekFrom && task.week_number <= period.weekTo && enrolled(task));
    const dailySubmissions = await stage2.dailySubmissions(inPeriod.filter((task) => task.kind === "daily_fitness"), [student]);
    const allSubmissions = [...(submissions || []), ...dailySubmissions];
    const examTask = new Map(tasks.filter((task) => task.kind === "weekly_exam" && task.exam_id).map((task) => [task.id, task]));
    const ranks = (rankRows || []).filter((row) => examTask.get(row.task_id)?.exam_id === row.exam_id);
    const rankByTask = new Map(ranks.map((row) => [row.task_id, row]));
    const examSubmitted = new Map();
    for (const task of inPeriod.filter((item) => item.kind === "weekly_exam" && item.exam_id && !rankByTask.has(item.id))) {
      const { submissions: rows } = await examSubmissionsFor(task.exam_id, [student.id]);
      examSubmitted.set(task.id, rows.some((row) => row.status === "submitted"));
    }
    const records = inPeriod.map((task) => Rules.taskRecord(task, student.id, now, allSubmissions, exemptions, rankByTask.has(task.id) || examSubmitted.get(task.id)));
    const count = (status) => records.filter((row) => row.status === status).length;
    const submitted = count("submitted") + count("returned");
    const late = count("late");
    const missing = count("missing");
    const closed = submitted + late + missing;
    // 성적: 1주차부터 이번 회차 끝까지(성장 흐름), 이번 회차 구간 표시.
    const series = ranks.map((row) => {
      const task = examTask.get(row.task_id);
      return { week: task.week_number, title: task.title, score: Number(row.score) || 0, wrongCount: Number.isFinite(row.wrong_count) ? row.wrong_count : null,
        rank: row.rank, total: row.total, inPeriod: task.week_number >= period.weekFrom && task.week_number <= period.weekTo };
    }).filter((row) => row.week <= period.weekTo).sort((a, b) => a.week - b.week);
    // 오늘의 공부 체크: 회차 안에서 이미 지난 날만 센다.
    const today = Rules.kstDateKey(now);
    const days = [];
    for (let week = period.weekFrom; week <= period.weekTo; week++) {
      days.push(...Rules.studyWeek(Curriculum, config, week, student.track, checks || [], today).filter((day) => day.elapsed));
    }
    const items = days.flatMap((day) => day.items);
    // 체력: 회차 안에서 마지막으로 낸 주간 체력.
    const fitnessTasks = inPeriod.filter((task) => task.kind === "weekly_fitness").sort((a, b) => b.week_number - a.week_number);
    let fitness = null;
    for (const task of fitnessTasks) {
      const submission = (submissions || []).find((row) => row.task_id === task.id);
      if (!submission) continue;
      const targets = Rules.fitnessTargetsFor(task.targets, student.gender);
      fitness = { week: task.week_number, items: (config.fitnessItems || []).map((item) => ({
        key: item.key, label: item.label, target: targets[item.key] || null,
        count: Number.isFinite(Number(submission.payload?.counts?.[item.key])) ? Number(submission.payload.counts[item.key]) : null,
      })) };
      break;
    }
    const inDates = (iso) => { const key = Rules.kstDateKey(iso); return key >= period.from && key <= period.to; };
    const periodPenalties = (penalties || []).filter((row) => inDates(row.created_at));
    const data = {
      version: 1,
      student: { name: student.name, track: student.track || "", group: Rules.trackGroup(student.track) },
      period: { index: period.index, weekFrom: period.weekFrom, weekTo: period.weekTo, from: period.from, to: period.to },
      exams: { series },
      tasks: { submitted, late, missing, excused: count("excused"), total: records.length, rate: closed ? Math.round(((submitted + late) / closed) * 100) : null },
      study: { completed: items.filter((item) => item.completed).length, planned: items.length,
        seconds: (sessions || []).reduce((sum, row) => sum + Math.max(0, Number(row.elapsed_seconds) || 0), 0) },
      fitness,
      penalties: {
        periodPoints: periodPenalties.reduce((sum, row) => sum + (Number(row.points) || 0), 0),
        total: (penalties || []).reduce((sum, row) => sum + (Number(row.points) || 0), 0),
        items: periodPenalties.slice(0, 20).map((row) => ({ points: row.points, reason: row.reason, createdAt: row.created_at })),
        consultThreshold: config.consultThreshold,
      },
      builtAt: now.toISOString(),
    };
    return data;
  }

  async function loadPeriodRows(config, period, students) {
    if (!students.length) return [];
    return paging.getAllIn(students.map((student) => student.id),
      (ids) => `online_managed_reports?student_id=in.(${ids})&cohort=eq.${q(config.cohort || "")}&period_index=eq.${period.index}&select=*`);
  }

  function summaryOf(row) {
    const data = row?.data || {};
    const series = data.exams?.series || [];
    const inPeriod = series.filter((item) => item.inPeriod);
    const last = inPeriod[inPeriod.length - 1];
    const wrongs = inPeriod.map((item) => item.wrongCount).filter(Number.isFinite);
    return {
      avgWrong: wrongs.length ? Math.round(wrongs.reduce((a, b) => a + b, 0) / wrongs.length) : null,
      rank: last?.rank || null, total: last?.total || null,
      rate: data.tasks?.rate ?? null, penaltyTotal: data.penalties?.total ?? null,
    };
  }

  // 관리자: 회차별 현황(학생, 초안·코멘트·발행 상태, 핵심 숫자). 우선 확인(벌점 8점 이상·하위권) 순.
  async function adminBoard(session, body = {}) {
    requireAdmin(session);
    const config = await loadConfig();
    const { periods, period, today } = pickPeriod(config, body.period);
    const students = await loadOnlineStudents(config);
    const rows = await loadPeriodRows(config, period, students);
    const byStudent = new Map(rows.map((row) => [row.student_id, row]));
    const list = students.map((student) => {
      const row = byStudent.get(student.id);
      const summary = row ? summaryOf(row) : {};
      const priority = (summary.penaltyTotal >= (config.consultThreshold || 10) - 2 ? 2 : 0) + (summary.rate !== null && summary.rate < 80 ? 1 : 0);
      return {
        student: { id: student.id, name: student.name, track: student.track || "" },
        report: row ? { id: row.id, status: row.status, edition: row.edition, reviewed: Boolean(row.reviewed_at), hasComment: Boolean(row.comment),
          publishedAt: row.published_at, viewedAt: row.viewed_at, updatedAt: row.updated_at } : null,
        summary, priority,
      };
    }).sort((a, b) => b.priority - a.priority || String(a.student.name).localeCompare(String(b.student.name), "ko"));
    return {
      ok: true, today, periods, period,
      ended: today > period.to,
      counts: {
        students: students.length,
        drafted: rows.length,
        reviewed: rows.filter((row) => row.reviewed_at).length,
        published: rows.filter((row) => row.status === "published").length,
        viewed: rows.filter((row) => row.status === "published" && row.viewed_at).length,
      },
      students: list,
    };
  }

  // 관리자: 회차 초안 만들기·갱신. 발행한 리포트는 건드리지 않고, 직접 고친 코멘트는 유지한다.
  async function adminDraft(session, body = {}) {
    requireAdmin(session);
    const config = await loadConfig();
    const { period } = pickPeriod(config, body.period);
    let students = await loadOnlineStudents(config);
    if (body.studentId) students = students.filter((student) => student.id === String(body.studentId));
    const rows = await loadPeriodRows(config, period, students);
    const byStudent = new Map(rows.map((row) => [row.student_id, row]));
    let created = 0, updated = 0, skipped = 0;
    const now = clock().toISOString();
    for (const student of students) {
      const row = byStudent.get(student.id);
      if (row?.status === "published") { skipped += 1; continue; }
      const data = await buildData(student, config, period);
      const fields = { data, comment_draft: draftComment(data), updated_at: now };
      if (row) {
        await store("PATCH", `online_managed_reports?id=eq.${q(row.id)}&status=eq.draft`, fields, { Prefer: "return=minimal" });
        updated += 1;
      } else {
        await store("POST", "online_managed_reports?on_conflict=student_id,cohort,period_index", {
          student_id: student.id, cohort: config.cohort || "", period_index: period.index,
          week_from: period.weekFrom, week_to: period.weekTo, period_from: period.from, period_to: period.to,
          status: "draft", edition: 0, ...fields,
        }, { Prefer: "resolution=ignore-duplicates,return=minimal" });
        created += 1;
      }
    }
    return { ok: true, period, created, updated, skipped };
  }

  async function adminRow(session, id) {
    requireAdmin(session);
    if (!uuid(id)) fail("invalid_request");
    const config = await loadConfig();
    const rows = await store("GET", `online_managed_reports?id=eq.${q(id)}&select=*&limit=1`);
    const row = rows?.[0];
    if (!row) fail("not_found", 404);
    const students = await loadOnlineStudents(config);
    const student = students.find((item) => item.id === row.student_id);
    if (!student || row.cohort !== (config.cohort || "")) fail("not_found", 404);
    return { row, student, config };
  }

  // 관리자: 한 학생 리포트(미리보기·코멘트 편집용).
  async function adminGet(session, body = {}) {
    const { row, student } = await adminRow(session, body.id);
    return { ok: true, report: { ...row, studentName: student.name } };
  }

  // 관리자: 코멘트 저장(확인 완료로 표시). 비우면 자동 초안으로 발행된다.
  async function adminSave(session, body = {}) {
    const { row } = await adminRow(session, body.id);
    const comment = typeof body.comment === "string" ? body.comment.trim() : "";
    if (comment.length > 2000) fail("comment_too_long");
    const now = clock().toISOString();
    const saved = await store("PATCH", `online_managed_reports?id=eq.${q(row.id)}`, {
      comment: comment || null, reviewed_by: String(session.username || "admin").slice(0, 100), reviewed_at: now, updated_at: now,
    }, { Prefer: "return=representation" });
    return { ok: true, report: saved?.[0] || null };
  }

  // 관리자: 발행. 발행 순간의 숫자로 다시 만들어 저장한다. 이미 발행한 리포트는 republish일 때만 다시 발행(판 번호 +1).
  async function adminPublish(session, body = {}) {
    requireAdmin(session);
    const config = await loadConfig();
    const { period } = pickPeriod(config, body.period);
    const students = await loadOnlineStudents(config);
    const studentMap = new Map(students.map((student) => [student.id, student]));
    const ids = Array.isArray(body.ids) ? body.ids.filter(uuid) : null;
    const rows = (await loadPeriodRows(config, period, students)).filter((row) =>
      (!ids || ids.includes(row.id)) && (row.status === "draft" || (body.republish === true && ids)));
    const now = clock().toISOString();
    const by = String(session.username || "admin").slice(0, 100);
    let published = 0;
    const messages = [];
    for (const row of rows) {
      const student = studentMap.get(row.student_id);
      if (!student) continue;
      const data = await buildData(student, config, period);
      const draft = draftComment(data);
      await store("PATCH", `online_managed_reports?id=eq.${q(row.id)}`, {
        data, comment_draft: draft, comment: row.comment || draft, status: "published",
        edition: (Number(row.edition) || 0) + 1, published_at: now, published_by: by, viewed_at: null, updated_at: now,
      }, { Prefer: "return=minimal" });
      published += 1;
      const again = (Number(row.edition) || 0) > 0;
      messages.push({
        studentId: student.id,
        title: again ? "월간 리포트가 새로 발행됐어요" : "월간 리포트가 도착했어요",
        body: `${period.weekFrom}~${period.weekTo}주차 리포트를 앱에서 확인해 보세요.`,
        url: "/#notifications",
        tag: `online-managed-report-${row.id}-${(Number(row.edition) || 0) + 1}`,
      });
    }
    // 발행이 끝난 뒤 학생에게 푸시를 보낸다. 실패해도 발행은 그대로다(앱 안의 알림은 항상 보인다).
    const pushResult = push && messages.length ? await push.notifyStudents(messages, "study") : { sent: 0, failed: 0, students: 0, skipped: "no_targets" };
    return { ok: true, period, published, push: pushResult };
  }

  // 학생: 발행된 내 리포트 목록(보관함).
  async function studentList(student) {
    const config = await loadConfig();
    if (!isEligible(student, config)) return [];
    return (await store("GET", `online_managed_reports?student_id=eq.${q(student.id)}&cohort=eq.${q(config.cohort || "")}&status=eq.published&select=${REPORT_LIST_SELECT}&order=period_index.desc&limit=20`)) || [];
  }

  async function studentReports(student) {
    return { ok: true, reports: await studentList(student) };
  }

  // 학생: 발행본 하나. 처음 열면 열람 시각을 남긴다.
  async function studentReport(student, body = {}) {
    if (!uuid(body.id)) fail("report_not_found", 404);
    const config = await loadConfig();
    if (!isEligible(student, config)) fail("report_not_found", 404);
    const rows = await store("GET", `online_managed_reports?id=eq.${q(body.id)}&student_id=eq.${q(student.id)}&cohort=eq.${q(config.cohort || "")}&status=eq.published&select=id,period_index,week_from,week_to,period_from,period_to,data,comment,edition,published_at,viewed_at&limit=1`);
    const row = rows?.[0];
    if (!row) fail("report_not_found", 404);
    if (!row.viewed_at) {
      const viewedAt = clock().toISOString();
      await store("PATCH", `online_managed_reports?id=eq.${q(row.id)}&student_id=eq.${q(student.id)}&viewed_at=is.null`, { viewed_at: viewedAt }, { Prefer: "return=minimal" });
      row.viewed_at = viewedAt;
    }
    return { ok: true, report: row };
  }

  return { adminBoard, adminDraft, adminGet, adminSave, adminPublish, studentList, studentReports, studentReport };
}

module.exports = { createReports, reportPeriods, draftComment, WEEKS_PER_PERIOD };
