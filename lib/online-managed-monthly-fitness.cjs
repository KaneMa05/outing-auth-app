// 온관반 월간 체력평가: 학생이 낸 기록을 오프라인과 같은 체력평가 기록(fitness_scores)에 넣고,
// 오프라인 학생과 같은 기준(같은 평가 월 · 같은 기수 · 같은 성별)으로 종목별 순위를 계산한다.
// 환산 점수 기준은 teacher-fitness.js의 FITNESS_SCORE_RULES와 같다(교사 화면이 저장된 환산 점수를 그대로 보여 준다).
"use strict";

const Rules = require("../online-managed-rules.js");

// 이 메모가 붙은 기록만 온관반 제출로 보고 고치거나 지운다. 오프라인에서 측정한 같은 달 기록은 건드리지 않는다.
const RECORD_MEMO = "온관반 월간 체력평가 (학생 제출)";

const SCORE_RULES = {
  male: {
    sitUp: [[58, 10], [55, 9], [51, 8], [46, 7], [40, 6], [36, 5], [31, 4], [25, 3], [22, 2], [0, 1]],
    pushUp: [[58, 10], [54, 9], [50, 8], [46, 7], [42, 6], [38, 5], [33, 4], [28, 3], [23, 2], [0, 1]],
    grip: [[61, 10], [59, 9], [56, 8], [54, 7], [51, 6], [48, 5], [45, 4], [42, 3], [38, 2], [0, 1]],
  },
  female: {
    sitUp: [[55, 10], [50, 9], [45, 8], [40, 7], [35, 6], [30, 5], [25, 4], [19, 3], [13, 2], [0, 1]],
    pushUp: [[31, 10], [28, 9], [25, 8], [22, 7], [19, 6], [16, 5], [13, 4], [10, 3], [7, 2], [0, 1]],
    grip: [[40, 10], [38, 9], [36, 8], [34, 7], [31, 6], [29, 5], [27, 4], [25, 3], [22, 2], [0, 1]],
  },
};
const SCORE_KEYS = { sit_up_count: "sitUp", push_up_count: "pushUp", grip_strength: "grip" };

function normalizeGender(gender) {
  const value = String(gender || "").trim().toLowerCase();
  return ["여", "여자", "여성", "female", "f"].includes(value) ? "female" : "male";
}

function convertScores(records, gender) {
  const rules = SCORE_RULES[normalizeGender(gender)];
  const converted = {};
  Object.entries(SCORE_KEYS).forEach(([column, scoreKey]) => {
    const raw = records?.[column];
    const value = raw === null || raw === undefined || raw === "" ? NaN : Number(raw);
    const matched = Number.isFinite(value) ? rules[scoreKey].find(([min]) => value >= min) : null;
    converted[scoreKey] = matched ? matched[1] : 0;
  });
  return { converted, totalScore: Object.values(converted).reduce((sum, score) => sum + score, 0) };
}

// 학생 화면(shared.js getStudentCohort)과 같은 기수 판정.
function cohortOf(student) {
  if (!student) return "";
  if (String(student.student_category || "").trim().toLowerCase() === "lecture") return "";
  const explicit = String(student.cohort ?? "").trim();
  if (/^\d{1,2}$/.test(explicit)) return explicit;
  const id = String(student.id || "").trim();
  return /^\d{4,5}$/.test(id) ? id.slice(0, -3) : "";
}

// 학생 화면(student.js getStudentFitnessEventRank)과 같은 순위: 값이 큰 순, 같으면 학번 순.
function rankRows(rows, studentId, column) {
  const ranked = rows
    .map((row) => ({ id: String(row.student_id || "").trim(), value: Number(row[column]) }))
    .filter((row) => row.id && row.value !== null && Number.isFinite(row.value) && row.value > 0)
    .sort((a, b) => b.value - a.value || a.id.localeCompare(b.id, "ko-KR", { numeric: true }));
  const index = ranked.findIndex((row) => row.id === String(studentId));
  return { rank: index >= 0 ? index + 1 : 0, total: ranked.length };
}

function createMonthlyFitness({ store, paging, q }) {
  // 제출한 기록을 체력평가 기록에 넣는다. 결과: saved | excluded | kept_offline
  async function record(student, task, records, now) {
    if (student.fitness_excluded === true) return "excluded";
    const month = Rules.monthlyFitnessMonth(task);
    const existing = (await store("GET", `fitness_scores?assessment_month=eq.${q(month)}&student_id=eq.${q(student.id)}&select=id,memo,created_at&limit=1`))?.[0];
    if (existing && existing.memo !== RECORD_MEMO) return "kept_offline";
    const score = convertScores(records, student.gender);
    const at = now.toISOString();
    await store("POST", "fitness_scores?on_conflict=assessment_month,student_id", {
      id: existing?.id || `fitness-${month}-${student.id}`,
      assessment_month: month,
      student_id: student.id,
      student_name: student.name || "",
      gender: student.gender || null,
      cohort: cohortOf(student),
      push_up_count: records.push_up_count,
      sit_up_count: records.sit_up_count,
      grip_strength: records.grip_strength ?? null,
      converted_scores: score.converted,
      total_score: score.totalScore,
      memo: RECORD_MEMO,
      measured_at: at,
      updated_at: at,
      created_at: existing?.created_at || at,
    }, { Prefer: "resolution=merge-duplicates,return=minimal" });
    return "saved";
  }

  // 조교가 반려하면 학생이 낸 기록을 순위에서 뺀다(다시 내면 다시 들어간다).
  async function withdraw(studentId, task) {
    const month = Rules.monthlyFitnessMonth(task);
    await store("DELETE", `fitness_scores?assessment_month=eq.${q(month)}&student_id=eq.${q(studentId)}&memo=eq.${q(RECORD_MEMO)}`);
  }

  // 낸 월간 체력평가별 종목 순위. { [taskId]: { month, ranks: { column: { value, rank, total } } } }
  async function ranksFor(student, tasks, submissions) {
    const result = {};
    const targets = tasks.filter((task) => task.kind === "monthly_fitness" && submissions.some((row) => row.task_id === task.id));
    for (const task of targets) {
      const month = Rules.monthlyFitnessMonth(task);
      const rows = await paging.getAll(`fitness_scores?assessment_month=eq.${q(month)}&select=id,student_id,gender,push_up_count,sit_up_count,grip_strength`);
      const own = rows.find((row) => row.student_id === student.id);
      const ids = [...new Set(rows.map((row) => row.student_id).filter(Boolean))];
      const peers = new Map((await paging.getAllIn(ids, (list) => `students?id=in.(${list})&select=id,cohort,gender,student_category`)).map((row) => [row.id, row]));
      const cohort = cohortOf(student);
      const gender = normalizeGender(own?.gender || student.gender);
      const group = rows.filter((row) => (!cohort || cohortOf(peers.get(row.student_id) || { id: row.student_id }) === cohort)
        && normalizeGender(row.gender || peers.get(row.student_id)?.gender) === gender);
      const ranks = {};
      Rules.MONTHLY_FITNESS_ITEMS.forEach((item) => {
        ranks[item.key] = { value: own?.[item.key] ?? null, ...rankRows(group, student.id, item.key) };
      });
      result[task.id] = { month, recorded: Boolean(own), ranks };
    }
    return result;
  }

  return { record, withdraw, ranksFor };
}

module.exports = { createMonthlyFitness, convertScores, cohortOf, RECORD_MEMO };
