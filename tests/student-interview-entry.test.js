const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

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
assert.match(appSource, /function openInterviewApp\(\) \{\s*location\.assign\(isStandaloneStudentApp\(\) \? "\/interview\?app=1" : "\/interview"\);/);
assert.match(appSource, /student-interview-link", "button", openInterviewApp[\s\S]*?"면접반 이동"/);

console.log("student interview entry tests passed");
