const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
const omSource = fs.readFileSync(path.join(root, "online-managed.js"), "utf8");
const styleSource = fs.readFileSync(path.join(root, "styles.css"), "utf8");

// The "면접반 등록" home banner is gone for every student screen.
assert.doesNotMatch(appSource, /renderInterviewRegistrationHomeEntry/);
assert.doesNotMatch(omSource, /renderInterviewRegistrationHomeEntry/);
assert.doesNotMatch(appSource, /student-interview-registration/);
assert.doesNotMatch(styleSource, /student-interview-registration/);
assert.doesNotMatch(appSource, /el\("strong", \{\}, "면접반 등록"\)/);

// "마이" tab keeps a way into the interview app.
const openInterviewApp = appSource.match(/function openInterviewApp\(\) \{[\s\S]*?\r?\n\}/)[0];
const tapInterview = (cohort) => {
  const calls = [];
  vm.runInNewContext(`${openInterviewApp}; openInterviewApp();`, {
    getAuthedStudent: () => ({ cohort }), getStudentCohort: (student) => String(student.cohort),
    isStandaloneStudentApp: () => true, el: (tag, props, text) => text,
    openInfoModal: ({ content }) => calls.push(content), location: { assign: (url) => calls.push(url) },
  });
  return calls;
};
// 19기는 마감 안내만 보고, 다른 기수와 기수가 없는 학생은 그대로 이동한다.
assert.deepEqual(tapInterview(19), ["현재 면접반은 마감되었습니다."]);
for (const cohort of [18, 99, ""]) assert.deepEqual(tapInterview(cohort), ["/interview?app=1"]);
assert.match(appSource, /student-interview-link", "button", openInterviewApp[\s\S]*?"면접반 이동"/);

console.log("student interview entry tests passed");
