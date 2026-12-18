// Isolated local-only preview; existing local state and production data are untouched.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const directory = path.join(root, '.tmp');
fs.mkdirSync(directory, { recursive: true });
const previewName = /^[a-z0-9-]+$/.test(process.env.LOCAL_STUDENT_PHOTO_PREVIEW_NAME || '') ? process.env.LOCAL_STUDENT_PHOTO_PREVIEW_NAME : 'student-photo-preview';
const file = path.join(directory, `${previewName}-state.json`);
if (!fs.existsSync(file)) {
  const now = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify({
    settings: {
      appName: '론박스터디', className: '오프라인반', studentAuthId: '18001', lastStudentId: '18001', forceLocalStudentAuth: true,
      studentProfiles: { '18001': { passwordHash: 'a'.repeat(64), deviceToken: 'local-photo-preview-device', track: '경찰직 - 공채(순경)', gender: '남', authedAt: now } },
    },
    students: [
      { id: '18001', name: '미리보기 학생', studentCategory: 'offline', cohort: '18', className: '오프라인반', isActive: true, appRegisteredAt: now },
      { id: '18002', name: '신규 가입 학생', phone: '010-0000-1802', studentCategory: 'offline', cohort: '18', className: '오프라인반', isActive: true },
    ],
  }, null, 2));
}
const previewState = JSON.parse(fs.readFileSync(file, 'utf8'));
const signupStudent = previewState.students.find(student => student.id === '18002');
if (!signupStudent?.phone && !signupStudent?.appRegisteredAt) {
  if (signupStudent) signupStudent.phone = '010-0000-1802';
  else previewState.students.push({ id:'18002',name:'신규 가입 학생',phone:'010-0000-1802',studentCategory:'offline',cohort:'18',className:'오프라인반',isActive:true });
  fs.writeFileSync(file,JSON.stringify(previewState,null,2));
}
process.env.LOCAL_STUDENT_PHOTO_PREVIEW = '1';
process.env.TEACHER_PASSWORD ||= 'local-photo-preview-only';
process.env.TEACHER_SESSION_SECRET ||= 'local-photo-preview-only-' + require('node:crypto').randomUUID();
process.env.PORT ||= '3017';
require('../local-dev-server');
