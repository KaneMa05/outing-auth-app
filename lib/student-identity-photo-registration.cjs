const { requestStore } = require('./student-content-safety');
const { validatePhoto, remoteStorage } = require('../api/student-identity-photo')._private;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// Keep new students on the administrator's follow-up list when they register
// later. Deferring a photo must never block subsequent account logins.
function createPhotoRegistration({ request = requestStore, storage = remoteStorage, enabled = process.env.STUDENT_IDENTITY_PHOTO_REQUIRED === 'true' } = {}) {
  return {
    async prepare(studentId, dataUrl, defer = false) {
      if (!enabled) return null;
      const students = await request('GET', `students?id=eq.${encodeURIComponent(studentId)}&is_active=eq.true&select=id,student_category,account_type,app_registered_at&limit=1`);
      const student = students?.[0];
      if (!student || student.student_category !== 'offline' || student.account_type === 'teacher' || /^[1-9]$|^10$/.test(studentId)) return null;
      const path = `student_identity_photo_requirements?student_id=eq.${encodeURIComponent(studentId)}&select=student_id&limit=1`;
      const requirements = await request('GET', path);
      if (!requirements?.length && student.app_registered_at) return null;
      if (!requirements?.length) {
        await request('POST', 'student_identity_photo_requirements?on_conflict=student_id', { student_id: studentId }, { Prefer: 'resolution=ignore-duplicates,return=minimal' });
      }
      if (student.app_registered_at && !dataUrl) return null;
      if (defer === true && !dataUrl) return null;
      if (!dataUrl) throw fail('identity_photo_required');
      return validatePhoto(dataUrl);
    },
    async complete(studentId, bytes) {
      if (bytes) await storage('upload', studentId, bytes);
    },
  };
}
module.exports = { createPhotoRegistration };
