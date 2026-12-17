const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

const appSource = read("app.js");
const onlineManagedSource = read("online-managed.js");
const sharedSource = read("shared.js");
const indexSource = read("index.html");
const teacherStudentsSource = read("teacher-students.js");
const studentsApiSource = read("api/students.js");
const studyCafeApiSource = read("api/study-cafe.js");
const roomsApiSource = read("api/study-cafe-rooms.js");
const schemaSource = read("supabase/schema.sql");
const migrationSource = read("supabase/add-student-categories.sql");
const studyCafeAccessMigrationSource = read("supabase/expand-study-cafe-category-access.sql");

for (const category of ["offline", "online_managed", "lecture"]) {
  assert.match(schemaSource, new RegExp(`'${category}'`));
  assert.match(migrationSource, new RegExp(`'${category}'`));
}
assert.match(schemaSource, /add column if not exists student_category text/);
assert.match(schemaSource, /add column if not exists cohort smallint/);
assert.match(migrationSource, /when id like '2%' then 'lecture'/);
assert.match(migrationSource, /when class_name like '%온라인%' then 'online_managed'/);
assert.match(migrationSource, /alter column student_category set not null/);
assert.match(migrationSource, /grant select \(student_category, cohort\) on public\.students to anon/);
assert.doesNotMatch(migrationSource, /grant (?:insert|update) \(student_category, cohort\) on public\.students to anon/);
const studentSelectGrant = schemaSource.match(/grant select \([\s\S]*?\) on public\.students to anon;/)?.[0] || "";
assert.match(studentSelectGrant, /student_category/);
assert.match(studentSelectGrant, /cohort/);
const registrationEventsTable = schemaSource.match(/create table if not exists public\.student_registration_events \([\s\S]*?\n\);/)?.[0] || "";
assert.doesNotMatch(registrationEventsTable, /board_type/);

assert.match(sharedSource, /function getStudentCategory\(student\)/);
assert.match(sharedSource, /if \(id\.startsWith\("2"\) \|\| \/\^9\\d\{5\}\$\/\.test\(id\)\) return "lecture"/);
assert.match(sharedSource, /return \["online_managed", "lecture"\]\.includes\(getStudentCategory\(student\)\)/);
assert.match(sharedSource, /student_category: getStudentCategory\(student\)/);

assert.match(appSource, /offline: new Set\(\["home", "student", "student-verify", "student-return", "student-done", "attendance", "grades", "mypage", "push-settings", "other-settings", "notifications", "notices"\]\)/);
assert.match(appSource, /online_managed: new Set\(\["home", "study-todo", "study-cafe", "study-character", "study-shop", "feedback", "grades", "mypage", "push-settings", "other-settings", "notifications", "notices"\]\)/);
assert.match(appSource, /lecture: new Set\(\["home", "curriculum", "study-todo", "study-cafe", "feedback", "question-board", "inquiry-board", "study-ranking", "study-timer", "study-character", "study-shop", "mypage", "faq", "push-settings", "other-settings", "notifications", "notices"\]\)/);
assert.match(appSource, /category === "online_managed" && !isOnlineManagedStudyCafeEnabled\(\)/);
assert.match(appSource, /function defaultRoute\(\) \{\s*return "home";/);
assert.match(appSource, /visibleLectureTabs = new Set\(\["home", "study-todo", "study-cafe", "mypage"\]\)/);
assert.match(appSource, /category === "online_managed" && isOnlineManagedStudyCafeEnabled\(\)/);
assert.match(appSource, /const onlineMode = lectureMode \|\| onlineManagedMode/);
assert.match(appSource, /classList\.toggle\("student-online-managed-tasks-mode", onlineManagedWhite\)/);
assert.match(appSource, /const onlineManagedMode = category === "online_managed" && isOnlineManagedStudyCafeEnabled\(\)\s*&& \["study-cafe"/);
assert.match(appSource, /classList\.toggle\("student-online-managed-mode", onlineManagedMode\)/);
assert.match(appSource, /!isOnlineStudentExperience\(student\) \? renderStudentOutingHistoryButton\(student\.id\) : null/);
assert.match(appSource, /if \(category === "lecture"\) return renderGroupedStudentMypage\(student, \{ lecture: true \}\)/);
assert.match(onlineManagedSource, /lecture \? "정보 수정은 ‘문의하기’를 이용해주세요\." : "정보 수정은 사무실에 문의해주세요\."/);
assert.match(appSource, /button\("정보 수정", "mini-btn", "button", \(\) => notify\("정보 수정은 사무실에 문의해주세요\."\)\)/);
const registrationTrackOptions = appSource.match(/const COAST_GUARD_TRACK_OPTIONS = \[[\s\S]*?\n\];/)?.[0] || "";
for (const removedTrack of [
  "경찰직 - 구급(순경)",
  "경찰직 - 정보통신 전산(순경)",
  "경찰직 - 정보통신 통신(순경)",
  "일반직 - 해양오염방제 환경",
  "일반직 - 해양오염방제 화공",
]) {
  assert.doesNotMatch(registrationTrackOptions, new RegExp(removedTrack.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
}

const studyFooter = indexSource.match(/<footer class="student-footer-menu study-cafe-footer-menu"[\s\S]*?<\/footer>/)?.[0] || "";
const normalFooter = indexSource.match(/<footer class="student-footer-menu normal-student-footer"[\s\S]*?<\/footer>/)?.[0] || "";
assert.match(normalFooter, /data-route="home"[\s\S]*?data-route="study-todo"[\s\S]*?data-route="study-cafe"[\s\S]*?data-route="grades"[\s\S]*?data-route="mypage"/);
assert.match(normalFooter, /data-route="study-todo" hidden/);
assert.match(read("styles.css"), /body\.student-online-managed-mode \.normal-student-footer\s*\{[^}]*grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
for (const route of ["home", "study-todo", "study-cafe", "mypage"]) {
  assert.match(studyFooter, new RegExp(`data-route="${route}"`));
}
for (const route of ["question-board", "study-ranking", "study-timer"]) {
  assert.doesNotMatch(studyFooter, new RegExp(`data-route="${route}"`));
}
for (const route of ["study-timer", "study-ranking", "notices"]) {
  assert.match(appSource, new RegExp(`renderLectureHomeShortcut\\("${route}"`));
}
assert.doesNotMatch(appSource, /renderLectureHomeShortcut\("question-board"/);
assert.match(appSource, /renderQuestionBoardHomePreview\(student\)/);
assert.match(studyFooter, /data-study-cafe-back[\s\S]*?hidden/);
assert.match(studyFooter, /data-route="study-character" hidden/);

assert.match(teacherStudentsSource, /studentNumber < 1 \|\| studentNumber > 999/);
assert.doesNotMatch(teacherStudentsSource, /studentCategory === "online_managed" \? 200 : 1/);
assert.match(teacherStudentsSource, /openStudentCategoryEditModal/);
assert.match(sharedSource, /clientRosterRows = rosterRows\.map\(\(\{ student_category, cohort, \.\.\.row \}\) => row\)/);
assert.match(teacherStudentsSource, /clientRows = rows\.map\(\(\{ student_category, cohort, \.\.\.row \}\) => row\)/);
assert.match(studentsApiSource, /student_category: studentCategory/);
assert.match(studyCafeApiSource, /\["online_managed", "lecture"\]\.includes\(category\)/);
assert.match(roomsApiSource, /\["online_managed", "lecture"\]\.includes\(category\)/);
assert.match(studyCafeAccessMigrationSource, /drop constraint if exists study_cafe_profiles_student_id_check/);
assert.match(studyCafeAccessMigrationSource, /student_category in \('online_managed', 'lecture'\)/);
assert.doesNotMatch(studyCafeAccessMigrationSource, /p_student_id not like '2%'/);

console.log("student category tests passed");
