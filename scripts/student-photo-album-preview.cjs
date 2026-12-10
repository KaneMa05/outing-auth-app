// Fictional students and a synthetic avatar. No production data or real photos.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const name = /^[a-z0-9-]+$/.test(process.env.LOCAL_STUDENT_PHOTO_PREVIEW_NAME || '') ? process.env.LOCAL_STUDENT_PHOTO_PREVIEW_NAME : 'student-photo-album-preview';
const directory = path.join(root, '.tmp');
const stateFile = path.join(directory, name + '-state.json');
const requirementFile = path.join(directory, name + '-requirements.json');
const photos = path.join(directory, name + '-files');
fs.mkdirSync(photos, { recursive: true });
if (!fs.existsSync(stateFile)) {
  const names = ['김도윤','이서연','박지호','최하윤','정민준','강서준','조예린','윤시우','장수빈','임건우','한지원','오현우'];
  const now = new Date().toISOString();
  const students = names.map((name, index) => ({
    id: String((index < 8 ? 18001 + index : 19001 + index - 8)), name,
    studentCategory: 'offline', cohort: index < 8 ? '18' : '19',
    className: index % 2 ? '오프라인 B반' : '오프라인 A반',
    track: '경찰직 - 공채(순경)', isActive: true, appRegisteredAt: now,
  }));
  fs.writeFileSync(stateFile, JSON.stringify({
    settings: {
      appName: '론박스터디', className: '오프라인반', forceLocalStudentAuth: true,
      studentAuthId: '18004', lastStudentId: '18004',
      studentProfiles: { '18004': { passwordHash: 'a'.repeat(64), deviceToken: 'local-photo-preview-device', track: '경찰직 - 공채(순경)', gender: '남', authedAt: now } },
    }, students,
    attendanceChecks: [{id:'00000000-0000-4000-8000-000000000004',studentId:'18004',studentName:'최하윤',className:'오프라인 B반',status:'present',checkDate:new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'}),createdAt:now}],
  }, null, 2));
  const registered = new Set([0,1,2,4,5,7,8,10]);
  fs.writeFileSync(requirementFile, JSON.stringify(students.map(student => ({student_id:student.id,created_at:now})), null, 2));
  for (let index=0;index<students.length;index++) if (registered.has(index)) {
    fs.copyFileSync(path.join(root,'tests','fixtures','student-identity-photo-demo.jpg'),path.join(photos,students[index].id+'.jpg'));
  }
}
process.env.LOCAL_STUDENT_PHOTO_PREVIEW = '1';
process.env.TEACHER_PASSWORD ||= 'local-photo-preview-only';
process.env.TEACHER_SESSION_SECRET ||= 'local-photo-preview-only-' + require('node:crypto').randomUUID();
process.env.LOCAL_STUDENT_PHOTO_PREVIEW_NAME = name;
process.env.PORT ||= '3018';
require('../local-dev-server');
