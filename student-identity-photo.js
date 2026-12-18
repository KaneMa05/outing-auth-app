// Identity photos are never placed in state, localStorage, avatars or public URLs.
const studentIdentityPhotoReminderCache = new Map();

function invalidateStudentIdentityPhotoReminder(studentId, keepExempt = false) {
  for (const [key, entry] of studentIdentityPhotoReminderCache) {
    if ((!studentId || entry.studentId === studentId) && !(keepExempt && entry.data?.required === false)) studentIdentityPhotoReminderCache.delete(key);
  }
}

async function requestStudentIdentityPhoto(action, payload = {}) {
  const student = getAuthedStudent();
  const profile = getStudentProfile(student?.id);
  const admin = action.startsWith('admin_');
  if (admin ? !isTeacherAdmin() : !student || getStudentCategory(student) !== 'offline' || !profile?.deviceToken) throw new Error('unauthorized');
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch('/api/student-identity-photo', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, action, ...(!admin ? { studentId: student.id, deviceToken: profile.deviceToken } : {}) }),
    });
    const data = await response.json();
    if (!response.ok || data.ok !== true) throw new Error(data.error || 'photo_unavailable');
    if (!admin && (getAuthedStudent()?.id !== student.id || getStudentProfile(student.id)?.deviceToken !== profile.deviceToken)) throw new Error('unauthorized');
    if (!admin && ['upload', 'delete'].includes(action)) invalidateStudentIdentityPhotoReminder(student.id);
    return data;
  } finally { window.clearTimeout(timeout); }
}

function renderStudentIdentityPhotoReminder(student) {
  if (APP_MODE !== 'student' || getStudentCategory(student) !== 'offline' || isTeacherAppAccount(student) || window.OUTING_APP_CONFIG?.studentIdentityPhotoRequired !== true) return null;
  const deviceToken = getStudentProfile(student.id)?.deviceToken;
  if (!deviceToken) return null;
  const key = student.id + ':' + deviceToken;
  const banner = el('section', { className: 'identity-photo-reminder', hidden: true }, [
    el('strong', {}, '본인 확인을 위해 사진을 등록해주세요.'),
    button('사진 등록', 'mini-btn', 'button', () => openStudentIdentityPhotoEditor(() => { if (currentRoute === 'home') render(); })),
  ]);
  let entry = studentIdentityPhotoReminderCache.get(key);
  if (!entry || (!entry.promise && entry.data?.required !== false && Date.now() - entry.loadedAt > 60000)) {
    entry = { studentId: student.id, data: null, loadedAt: 0, promise: null, claiming: false };
    studentIdentityPhotoReminderCache.set(key, entry);
    entry.promise = requestStudentIdentityPhoto('reminder_status').then(data => { entry.data = data; }).catch(() => {}).finally(() => { entry.loadedAt = Date.now(); entry.promise = null; });
  }
  const stillCurrent = () => banner.isConnected && currentRoute === 'home' && getAuthedStudent()?.id === student.id && getStudentProfile(student.id)?.deviceToken === deviceToken && studentIdentityPhotoReminderCache.get(key) === entry;
  const paint = async () => {
    if (!stillCurrent()) return;
    banner.hidden = !(entry.data?.required && entry.data.registered === false);
    if (banner.hidden || !entry.data.reminderDue || entry.claiming || hasOpenAppModal()) return;
    entry.claiming = true;
    try {
      const claim = await requestStudentIdentityPhoto('reminder_claim');
      entry.data.reminderDue = false;
      if (!claim.showReminder || !stillCurrent() || hasOpenAppModal()) return;
      openInfoModal({
        title: '본인 사진 등록', className: 'identity-photo-modal identity-photo-reminder-modal', confirmLabel: '사진 등록',
        content: el('div', { className: 'identity-photo-reminder-content' }, [
          el('p', {}, '본인 확인을 위해 사진을 등록해주세요.'),
          button('나중에', 'mini-btn', 'button', closeInfoModal),
        ]),
        onConfirm: () => openStudentIdentityPhotoEditor(() => { if (currentRoute === 'home') render(); }),
      });
    } catch { /* Keep attendance and outings available if the reminder service fails. */ }
    finally { entry.claiming = false; }
  };
  if (entry.promise) entry.promise.then(paint);
  else queueMicrotask(paint);
  return banner;
}

function renderStudentIdentityPhotoCard(student) {
  if (getStudentCategory(student) !== 'offline') return null;
  return button('', 'student-history-button-card student-settings-link identity-photo-card', 'button', () => openStudentIdentityPhotoEditor(), [
    el('div', { className: 'student-history-head' }, el('h2', {}, '사진 등록')),
    el('span', { className: 'student-settings-chevron', ariaHidden: 'true' }, '›'),
  ]);
}

function shouldRequireStudentIdentityPhoto(student) {
  return window.OUTING_APP_CONFIG?.studentIdentityPhotoRequired === true
    && getStudentCategory(student) === 'offline' && !isTeacherAppAccount(student) && !student.appRegisteredAt;
}

function renderStudentIdentityPhotoButton(file) {
  return el('label', { className: 'btn secondary identity-photo-button' }, [el('span', {}, '사진 선택'), file]);
}

function createStudentIdentityPhotoSignupField(fileId = 'student-signup-identity-photo') {
  let dataUrl = '', required = false, deferred = false, epoch = 0;
  const file = el('input', { id: fileId, type: 'file', accept: 'image/jpeg,image/png,image/webp,image/heic,image/heif', ariaLabel: '가입 본인 사진 선택', disabled: true });
  const preview = el('img', { className: 'identity-photo-selection', alt: '가입 사진 미리보기', hidden: true });
  const message = el('p', { className: 'identity-photo-message', role: 'status' });
  const deferCheckbox = el('input', { type: 'checkbox', disabled: true });
  const deferChoice = el('label', { className: 'identity-photo-defer' }, [deferCheckbox, el('span', {}, '나중에 등록')]);
  deferCheckbox.addEventListener('change', () => {
    epoch++; dataUrl = ''; deferred = deferCheckbox.checked; file.value = ''; file.disabled = !required || deferred;
    preview.hidden = true; preview.removeAttribute('src'); message.textContent = '';
  });
  const node = el('div', { className: 'identity-photo-signup', hidden: true }, [
    el('div', { className: 'identity-photo-signup-head' }, [
      el('label', { className: 'identity-photo-signup-title', htmlFor: file.id }, '본인 사진'),
      deferChoice,
    ]),
    el('p', { className: 'identity-photo-guidance' }, '본인의 증명사진 또는 얼굴이 선명하게 보이는 사진을 올려주세요.'),
    preview, renderStudentIdentityPhotoButton(file), message,
  ]);
  file.addEventListener('change', async () => {
    if (!required || deferred) return;
    const version = ++epoch;
    dataUrl = ''; preview.hidden = true; preview.removeAttribute('src');
    if (!file.files?.[0]) return;
    deferred = false; deferCheckbox.checked = false;
    file.disabled = true; message.textContent = '사진을 준비하고 있습니다.';
    try {
      const result = await prepareStudentIdentityPhoto(file.files[0]);
      if (version !== epoch || !required) return;
      dataUrl = result; preview.src = result; preview.hidden = false; message.textContent = '';
    } catch (error) { if (version === epoch) message.textContent = error.message; }
    finally { if (version === epoch) file.disabled = !required || deferred; }
  });
  return {
    node,
    setRequired(value) {
      if (required !== value) {
        epoch++; dataUrl = ''; deferred = false; deferCheckbox.checked = false; file.value = ''; preview.hidden = true; preview.removeAttribute('src'); message.textContent = '';
      }
      required = value; node.hidden = !required; file.disabled = !required || deferred; deferCheckbox.disabled = !required;
    },
    get required() { return required; },
    get deferred() { return deferred; },
    get dataUrl() { return dataUrl; },
  };
}

function openAdminStudentIdentityPhotoStatus(students) {
  if (!isTeacherAdmin()) return;
  const offline = students.filter(student => getStudentCategory(student) === 'offline' && student.isActive !== false);
  const content = el('div', { className: 'identity-photo-status-list' });
  openInfoModal({ title: '사진 미등록 학생', content, className: 'identity-photo-status-modal', confirmLabel: '닫기' });
  const load = async () => {
    content.replaceChildren(el('p', { role: 'status' }, '사진 등록 현황을 확인하고 있습니다.'));
    try {
      const statuses = [];
      for (let offset = 0; offset < offline.length; offset += 250) {
        const result = await requestStudentIdentityPhoto('admin_status', { studentIds: offline.slice(offset, offset + 250).map(student => student.id) });
        if (!content.isConnected || !isTeacherAdmin()) return;
        statuses.push(...result.statuses);
      }
      const statusById = new Map(statuses.map(status => [status.studentId, status]));
      const missing = offline.filter(student => statusById.has(student.id) && !statusById.get(student.id).registered);
      content.replaceChildren(
        el('p', {}, `미등록 ${missing.length}명`),
        missing.length ? table(['등록번호', '이름', '상태'], missing.map(student => el('tr', {}, [
          el('td', {}, student.id), el('td', {}, student.name),
          el('td', {}, el('span', { className: 'badge' }, statusById.get(student.id).required ? '등록 예정' : '미등록')),
        ]))) : el('p', {}, '사진 미등록 학생이 없습니다.'),
        button('새로고침', 'mini-btn', 'button', load),
      );
    } catch {
      if (content.isConnected) content.replaceChildren(el('p', { role: 'alert' }, '사진 등록 현황을 불러오지 못했습니다.'), button('다시 시도', 'mini-btn', 'button', load));
    }
  };
  load();
}

function openStudentIdentityPhotoEditor(onSaved = () => {}) {
  const student = getAuthedStudent();
  if (!student || getStudentCategory(student) !== 'offline') return;
  const openingRoute = currentRoute;
  let selectedPhoto = '', registeredPhoto = '', busy = false;
  const preview = el('img', { className: 'identity-photo-selection', alt: '이번에 선택한 사진 미리보기', hidden: true });
  const file = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/heic,image/heif', ariaLabel: '본인 사진 선택' });
  file.disabled = true;
  const message = el('p', { className: 'identity-photo-message', role: 'status' });
  const remove = button('등록 사진 삭제', 'mini-btn identity-photo-delete', 'button', () => {
    const { modal: deletionModal, confirmButton: deleteButton } = openInfoModal({ title: '등록 사진 삭제', content: el('p', {}, '등록한 본인 사진을 삭제할까요?'), confirmLabel: '사진 삭제', onConfirm: async () => {
      deleteButton.disabled = true;
      try { await requestStudentIdentityPhoto('delete'); if (deletionModal.isConnected) closeInfoModal(); await onSaved(); notify('등록 사진을 삭제했습니다.'); }
      catch { notify('사진을 삭제하지 못했습니다. 잠시 후 다시 시도해주세요.'); if (deleteButton.isConnected) deleteButton.disabled = false; }
    } });
  });
  remove.hidden = true;
  const content = el('div', { className: 'identity-photo-editor' }, [
    el('p', { className: 'identity-photo-guidance' }, '본인의 증명사진 또는 얼굴이 선명하게 보이는 사진을 올려주세요.'),
    preview,
    renderStudentIdentityPhotoButton(file),
    message, remove,
  ]);
  const { modal, confirmButton } = openInfoModal({ title: '본인 사진 등록', content, className: 'identity-photo-modal', confirmLabel: '사진 저장', confirmDisabled: true, onConfirm: async () => {
    if (busy || !selectedPhoto || getAuthedStudent()?.id !== student.id) return;
    busy = true; confirmButton.disabled = true; file.disabled = true; remove.disabled = true;
    message.textContent = '사진을 저장하고 있습니다.';
    try {
      await requestStudentIdentityPhoto('upload', { dataUrl: selectedPhoto });
      selectedPhoto = ''; preview.removeAttribute('src');
      await onSaved();
      if (modal.isConnected && getAuthedStudent()?.id === student.id && currentRoute === openingRoute) openStudentIdentityPhotoComplete();
      else if (modal.isConnected) closeInfoModal();
    } catch {
      message.textContent = '사진을 저장하지 못했습니다. 잠시 후 다시 시도해주세요.';
    } finally {
      busy = false; file.disabled = false; remove.disabled = false;
      confirmButton.disabled = !selectedPhoto;
    }
  } });
  file.addEventListener('change', async () => {
    selectedPhoto = ''; preview.hidden = true; preview.removeAttribute('src'); confirmButton.disabled = true;
    const image = file.files?.[0];
    if (!image) {
      if (registeredPhoto) { preview.src = registeredPhoto; preview.alt = '등록된 본인 사진'; preview.hidden = false; }
      return;
    }
    busy = true; file.disabled = true; message.textContent = '선택한 사진을 준비하고 있습니다.';
    try {
      const dataUrl = await prepareStudentIdentityPhoto(image);
      if (!modal.isConnected || getAuthedStudent()?.id !== student.id) return;
      selectedPhoto = dataUrl; preview.src = dataUrl; preview.alt = '이번에 선택한 사진 미리보기'; preview.hidden = false;
      message.textContent = '';
    } catch (error) { message.textContent = error.message; }
    finally { busy = false; file.disabled = false; confirmButton.disabled = !selectedPhoto; }
  });
  requestStudentIdentityPhoto('view').then(data => {
    if (!modal.isConnected || getAuthedStudent()?.id !== student.id) return;
    remove.hidden = !data.registered || data.required === true;
    if (data.registered) {
      modal.querySelector('.info-modal-panel > strong').textContent = '본인 사진';
      registeredPhoto = data.dataUrl; preview.src = registeredPhoto; preview.alt = '등록된 본인 사진'; preview.hidden = false;
    }
  }).catch(() => {
    if (modal.isConnected) message.textContent = '등록 사진을 불러오지 못했습니다. 다시 열어주세요.';
  }).finally(() => { file.disabled = false; });
}

function openStudentIdentityPhotoComplete() {
  const { confirmButton } = openInfoModal({
    title: '등록 완료',
    className: 'identity-photo-modal identity-photo-success-modal',
    content: el('div', { className: 'identity-photo-success-content' }, [
      el('span', { className: 'identity-photo-success-mark', ariaHidden: 'true' }, '✓'),
      el('p', {}, '사진 등록이 완료되었습니다.'),
    ]),
    confirmLabel: '확인',
  });
  confirmButton.focus({ preventScroll: true });
}

async function prepareStudentIdentityPhoto(file) {
  if (!file.type.startsWith('image/') || file.size > 10 * 1024 * 1024) throw new Error('10MB 이하의 이미지 파일을 선택해주세요.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url;
    try { await image.decode(); } catch { throw new Error('이 사진을 읽을 수 없습니다. JPG 또는 PNG 사진을 선택해주세요.'); }
    if (image.naturalWidth < 16 || image.naturalHeight < 16) throw new Error('사진이 너무 작습니다. 더 큰 사진을 선택해주세요.');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    // Compress on the device before either signup or My uploads. Keep faces
    // readable while bounding traffic; re-encoding also strips EXIF metadata.
    for (const edge of [800, 640, 512]) {
      const scale = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(16, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(16, Math.round(image.naturalHeight * scale));
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.82, 0.7, 0.58]) {
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
        const byteLength = base64.length * 3 / 4 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
        if (dataUrl.startsWith('data:image/jpeg;base64,') && byteLength <= 200 * 1024) return dataUrl;
      }
    }
    throw new Error('사진 용량이 큽니다. 다른 사진을 선택해주세요.');
  } finally { URL.revokeObjectURL(url); }
}

function openAdminStudentIdentityPhoto(studentId) {
  if (!isTeacherAdmin()) return;
  const student = findStudent(studentId);
  if (!student || getStudentCategory(student) !== 'offline') return;
  const content = el('div', { className: 'identity-photo-admin' });
  openInfoModal({ title: `${student.name} · 본인 사진`, content, className: 'identity-photo-modal', confirmLabel: '닫기' });
  const load = async () => {
    content.replaceChildren(el('p', { role: 'status' }, '등록 사진을 확인하고 있습니다.'));
    try {
      const data = await requestStudentIdentityPhoto('admin_view', { studentId });
      if (!content.isConnected || !isTeacherAdmin()) return;
      content.replaceChildren(...(data.registered ? [el('img', { className: 'identity-photo-admin-image', src: data.dataUrl, alt: `${student.name} 본인 확인 사진` })] : [el('p', {}, '아직 등록한 사진이 없습니다.')]), el('small', {}, '관리자 전용 · 수강생 확인 목적으로만 이용해주세요.'));
    } catch {
      if (content.isConnected) content.replaceChildren(el('p', { role: 'alert' }, '사진을 불러오지 못했습니다.'), button('다시 시도', 'btn secondary', 'button', load));
    }
  };
  load();
}
