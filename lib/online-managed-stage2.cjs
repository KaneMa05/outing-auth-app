const Rules = require('../online-managed-rules.js');
const { createPaging } = require('./online-managed-paging.cjs');

// 주간 표·제출 기록을 바꾸지 않는 일일 체력/면제 서비스. 모든 호출은 인증된 API에서만 받는다.
function createStage2({ store, clock, loadConfig, loadTasks, loadOnlineStudents, hasStudentAccess, isOnlineManagedStudent, requireAdmin }) {
  const q = encodeURIComponent;
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
  const uuid = (value) => /^[0-9a-f-]{36}$/i.test(String(value || ''));
  const paging = createPaging(store);
  async function loadExemptions(students) {
    if (!students.length) return [];
    const rows = await paging.getAllIn(students.map(s => s.id), ids => `online_managed_exemptions?student_id=in.(${ids})&select=*`);
    // exemptionFor는 승인 → 대기 → 최근 반려 순으로 고르므로 최신순을 유지한다.
    return rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  }
  // since(YYYY-MM-DD)를 주면 그날 이후 일일 과제만 읽는다. 정시 판정은 최근 과제만 보면 된다.
  async function loadDailyTasks(tasks, students, { since } = {}) {
    if (!students.length || !tasks.length) return [];
    const sinceFilter = Rules.isDateKey(since) ? `&task_date=gte.${since}` : '';
    const rows = await paging.getAllIn(students.map(s => s.id),
      ids => `online_managed_daily_tasks?student_id=in.(${ids})&is_active=eq.true${sinceFilter}&select=*`);
    const sources = new Set(tasks.filter(t => t.kind === 'weekly_fitness').map(t => t.id));
    return rows.filter(t => sources.has(t.source_task_id)).map(t => ({ ...t, kind: 'daily_fitness' }))
      .sort((a, b) => String(a.task_date).localeCompare(String(b.task_date)) || String(a.student_id).localeCompare(String(b.student_id)));
  }
  async function generateDaily(tasks, students, config, exemptions, existingTasks) {
    const now = clock();
    const today = Rules.kstDateKey(now);
    const assignedDates = new Set(existingTasks.map(task => `${task.student_id}:${task.task_date}`));
    const sources = tasks.filter(task => {
      if (task.kind !== 'weekly_fitness' || new Date(task.due_at) >= now) return false;
      const monday = Rules.weekMonday(config, task.week_number + 1);
      return Rules.addDays(monday, 6) >= today;
    });
    if (!sources.length || !students.length) return false;
    const sourceIds = sources.map(t => q(t.id)).join(',');
    const submissions = await paging.getAllIn(students.map(s => s.id),
      ids => `online_managed_submissions?task_id=in.(${sourceIds})&student_id=in.(${ids})&select=id,task_id,student_id,payload,submitted_at`);
    const rows = [];
    for (const source of sources) {
      for (const student of students) {
        if (student.created_at && new Date(student.created_at) > new Date(source.due_at)) continue;
        if (Rules.exemptionFor(source, student.id, exemptions)?.status === 'approved') continue;
        const submission = submissions.find(s => s.task_id === source.id && s.student_id === student.id);
        const targets = Rules.fitnessTargetsFor(source.targets, student.gender);
        // 미제출자는 일일 과제 대상이 아니다. 클라이언트가 보낸 underQuota/exempt 값도 신뢰하지 않는다.
        if (!submission || !Rules.evaluateFitness(config.fitnessItems, targets, submission.payload?.counts, []).underQuota) continue;
        const submittedDate = Rules.kstDateKey(submission.submitted_at);
        for (let day = 0; day < 7; day++) {
          const date = Rules.addDays(Rules.weekMonday(config, source.week_number + 1), day);
          // 배포·조회가 늦어져도 처음부터 없던 지난 과제에 벌점을 매기지 않는다.
          const key = `${student.id}:${date}`;
          if (date < today || date < submittedDate || assignedDates.has(key)) continue;
          assignedDates.add(key);
          rows.push({ student_id: student.id, source_task_id: source.id, task_date: date,
            week_number: source.week_number + 1, title: `${date.slice(5).replace('-', '/')} 일일 체력 과제`,
            opens_at: Rules.kstDateTime(date).toISOString(), due_at: Rules.kstDateTime(Rules.addDays(date, 1)).toISOString(),
            targets, is_active: true });
        }
      }
    }
    if (!rows.length) return false;
    await store('POST', 'online_managed_daily_tasks?on_conflict=student_id,task_date', rows,
      { Prefer: 'resolution=ignore-duplicates,return=minimal' });
    return true;
  }
  async function prepare(tasks, students, config, options = {}) {
    const [exemptions, existingTasks] = await Promise.all([loadExemptions(students), loadDailyTasks(tasks, students, options)]);
    const created = await generateDaily(tasks, students, config, exemptions, existingTasks);
    const dailyTasks = created ? await loadDailyTasks(tasks, students, options) : existingTasks;
    return { dailyTasks, exemptions };
  }
  // 일일 과제는 학생별로 만들어지므로 과제 id만으로 조회하고, 대상 학생 범위는 한 번 더 거른다.
  async function dailySubmissions(tasks, students) {
    if (!tasks.length || !students.length) return [];
    const allowed = new Set(students.map(s => s.id));
    const rows = await paging.getAllIn(tasks.map(t => t.id), ids => `online_managed_daily_submissions?task_id=in.(${ids})&select=*`);
    return rows.filter(row => allowed.has(row.student_id));
  }
  async function studentTask(student, id, daily = false) {
    if (!isOnlineManagedStudent(student) || !hasStudentAccess(student)) fail('online_managed_only', 403);
    if (!uuid(id)) fail('task_not_found', 404);
    const config = await loadConfig();
    const tasks = await loadTasks(config);
    if (config.cohort && String(student.cohort ?? '') !== config.cohort) fail('task_not_found', 404);
    const task = daily
      ? (await loadDailyTasks(tasks, [student])).find(t => t.id === id)
      : tasks.find(t => t.id === id);
    if (!task) fail('task_not_found', 404);
    return { task, config };
  }
  async function requestExemption(student, body) {
    const { task } = await studentTask(student, body.taskId, body.daily === true);
    const reason = String(body.reason || '').trim();
    if (!['sick', 'family', 'other'].includes(body.kind) || reason.length < 2 || reason.length > 1000) fail('invalid_exemption');
    const photos = body.photos ?? [];
    const folder = `exemptions/${student.id}/`;
    if (!Array.isArray(photos) || photos.length > 5 || (photos.length && body.kind !== 'sick')
      || !photos.every(path => typeof path === 'string' && path.startsWith(folder)
        && /^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(path.slice(folder.length)))) fail('invalid_photo');
    const existing = await loadExemptions([student]);
    if (Rules.exemptionFor(task, student.id, existing)?.status === 'approved' || existing.some(e =>
      e.status === 'pending' && (e.task_id === task.id || e.daily_task_id === task.id))) fail('exemption_exists', 409);
    try {
      const saved = await store('POST', 'online_managed_exemptions', {
        student_id: student.id, task_id: body.daily === true ? null : task.id,
        daily_task_id: body.daily === true ? task.id : null,
        kind: body.kind, reason, status: 'pending',
        ...(photos.length ? { evidence_photos: photos } : {}),
      }, { Prefer: 'return=representation' });
      return { ok: true, exemption: saved?.[0] };
    } catch (error) { if (error.status === 409) fail('exemption_exists', 409); throw error; }
  }
  async function decideExemption(session, body) {
    requireAdmin(session);
    if (!uuid(body.id) || !['approved', 'rejected'].includes(body.decision)) fail('invalid_request');
    const rows = await store('GET', `online_managed_exemptions?id=eq.${q(body.id)}&select=*&limit=1`);
    const exemption = rows?.[0];
    if (!exemption) fail('not_found', 404);
    const config = await loadConfig();
    const students = await loadOnlineStudents(config);
    if (!students.some(s => s.id === exemption.student_id)) fail('not_found', 404);
    const note = String(body.note || '').trim();
    if (note.length > 1000 || (body.decision === 'rejected' && !note)) fail('note_required');
    // RPC는 승인·자동 벌점 취소를 한 트랜잭션에서 수행한다. 판정 INSERT와 학생 행 잠금을 공유한다.
    const result = await store('POST', 'rpc/online_managed_decide_exemption', {
      p_id: exemption.id, p_decision: body.decision, p_actor: session.username || 'admin', p_note: note,
    });
    if (!result?.ok) fail('already_decided', 409);
    return result;
  }
  async function submitDaily(student, body) {
    const { task, config } = await studentTask(student, body.taskId, true);
    const now = clock();
    if (now < new Date(task.opens_at)) fail('not_open', 409);
    if (now >= new Date(task.due_at)) fail('deadline_passed', 409);
    const exemptions = await loadExemptions([student]);
    if (Rules.exemptionFor(task, student.id, exemptions)?.status === 'approved') fail('task_excused', 409);
    const validation = Rules.validateSubmissionPayload('daily_fitness', body.payload, { fitnessItems: config.fitnessItems, targets: task.targets });
    if (!validation.ok) fail(validation.error);
    try {
      const saved = await store('POST', 'online_managed_daily_submissions?on_conflict=task_id,student_id', {
        task_id: task.id, student_id: student.id, submitted_at: now.toISOString(), is_late: false,
        payload: validation.payload, review_status: 'unchecked', review_note: null, reviewed_by: null, reviewed_at: null,
        updated_at: now.toISOString(),
      }, { Prefer: 'resolution=merge-duplicates,return=representation' });
      return { ok: true, submission: saved?.[0] };
    } catch (error) {
      if (error.status === 404 || error.status === 409) {
        let detail;
        try { detail = JSON.parse(error.detail || '{}'); } catch { detail = {}; }
        if (['PT404', 'PT409'].includes(detail.code) &&
          ['task_not_found', 'not_open', 'deadline_passed', 'task_excused'].includes(detail.message)) {
          fail(detail.message, error.status);
        }
      }
      throw error;
    }
  }
  async function reviewDaily(session, body) {
    requireAdmin(session);
    const ids = (Array.isArray(body.submissionIds) ? body.submissionIds : []).filter(uuid).slice(0, 500);
    const note = String(body.note || '').trim().slice(0, 1000);
    if (!ids.length || !['ok', 'returned', 'unchecked'].includes(body.decision)) fail('invalid_request');
    if (body.decision === 'returned' && !note) fail('note_required');
    const config = await loadConfig();
    const students = await loadOnlineStudents(config);
    if (!students.length) return { ok: true, updated: [] };
    const updated = await store('PATCH', `online_managed_daily_submissions?id=in.(${ids.join(',')})&student_id=in.(${students.map(s => q(s.id)).join(',')})`, {
      review_status: body.decision, review_note: note || null, reviewed_by: session.username || 'admin',
      reviewed_at: clock().toISOString(), updated_at: clock().toISOString(),
    }, { Prefer: 'return=representation' });
    return { ok: true, updated: updated || [] };
  }
  return { prepare, loadExemptions, loadDailyTasks, dailySubmissions, studentTask, requestExemption, decideExemption, submitDaily, reviewDaily };
}
module.exports = { createStage2 };
