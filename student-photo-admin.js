const studentPhotoAlbumFilters = { query: '', cohort: '', className: '', status: 'all' };
let studentPhotoAlbumView = null;

function disposeStudentPhotoAlbum() {
  studentPhotoAlbumView?.destroy();
  studentPhotoAlbumView = null;
}

function renderStudentPhotoAlbum() {
  if (!isTeacherAdmin()) { disposeStudentPhotoAlbum(); return renderForbidden(); }
  const students = state.students.filter(student => getStudentCategory(student) === 'offline' && student.isActive !== false && !isTeacherAppAccount(student))
    .map(student => ({
      id: student.id,
      name: student.name,
      className: student.className || '',
      cohort: getStudentCohort(student),
      gender: String(student.gender || getStudentProfileForTeacher(student.id)?.gender || '').trim(),
      track: getTeacherStudentRegisteredTrack(student),
    }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id), 'ko-KR', { numeric: true }));
  const key = JSON.stringify(students);
  if (studentPhotoAlbumView?.key === key) return studentPhotoAlbumView.node;
  disposeStudentPhotoAlbum();
  let disposed = false, observer = null, active = 0, confirmedCount = null;
  const queue = [], cards = [], statuses = new Map();
  const filters = studentPhotoAlbumFilters;
  const search = el('input', { type: 'search', placeholder: '이름 · 등록번호 검색', ariaLabel: '학생 사진 검색', value: filters.query });
  const cohorts = [...new Set(students.map(student => student.cohort).filter(Boolean))].sort((a,b) => Number(b)-Number(a));
  const classes = [...new Set(students.map(student => student.className || '').filter(Boolean))].sort((a,b) => a.localeCompare(b,'ko-KR'));
  const cohort = el('select', { ariaLabel: '학생 사진 기수' }, [el('option', { value: '' }, '전체 기수'), ...cohorts.map(value => el('option', { value }, `${value}기`))]);
  const classSelect = el('select', { ariaLabel: '학생 사진 반' }, [el('option', { value: '' }, '전체 반'), ...classes.map(value => el('option', { value }, value))]);
  if (!cohorts.includes(filters.cohort)) filters.cohort = '';
  if (!classes.includes(filters.className)) filters.className = '';
  cohort.value = filters.cohort; classSelect.value = filters.className;
  const refresh = () => { disposeStudentPhotoAlbum(); if (currentRoute === 'student-photos') render(); };
  const totalCount = el('strong', {}, '—'), registeredCount = el('strong', {}, '—'), missingCount = el('strong', {}, '—');
  const metric = (label, value, style) => el('div', { className: 'student-photo-album-metric ' + style }, [el('span', {}, label), value]);
  const count = el('p', { className: 'student-photo-album-result', role: 'status' }, '사진 등록 현황을 확인하고 있습니다.');
  const grid = el('div', { className: 'student-photo-album-grid' });
  const empty = el('div', { className: 'student-photo-album-empty', hidden: true }, '조건에 맞는 학생이 없습니다.');
  const statusButtons = ['all', 'registered', 'missing'].map((value, index) => {
    const control = button(['전체', '등록 완료', '미등록'][index], 'student-photo-album-filter', 'button', () => { filters.status = value; applyFilters(); });
    control.dataset.filter = value;
    return control;
  });
  const node = el('div', { className: 'student-photo-album' }, [
    el('div', { className: 'student-photo-album-heading' }, [
      el('div', {}, [el('p', { className: 'student-photo-album-eyebrow' }, 'STUDENT ALBUM'), el('h2', {}, '학생 사진'), el('span', { className: 'student-photo-album-subtitle' }, '오프라인 수강생')]),
      button('새로고침', 'btn secondary', 'button', refresh),
    ]),
    el('div', { className: 'student-photo-album-metrics' }, [
      metric('전체 학생', totalCount, 'total'),
      metric('사진 등록', registeredCount, 'registered'), metric('미등록', missingCount, 'missing'),
    ]),
    el('section', { className: 'student-photo-album-controls', ariaLabel: '학생 사진 필터' }, [
      el('div', { className: 'student-photo-album-search' }, [search, cohort, classSelect]),
      el('div', { className: 'student-photo-album-tabs' }, statusButtons),
    ]), count, grid, empty,
  ]);
  const current = () => !disposed && isTeacherAdmin() && currentRoute === 'student-photos';
  studentPhotoAlbumView = { key, node, destroy() { disposed = true; observer?.disconnect(); queue.length = 0; grid.replaceChildren(); node.remove(); } };

  function applyFilters() {
    if (disposed) return;
    let visible = 0;
    const query = filters.query.trim().toLowerCase();
    for (const card of cards) {
      const student = card.student;
      card.node.hidden = Boolean(
        query && !`${student.name} ${student.id}`.toLowerCase().includes(query)
        || filters.cohort && student.cohort !== filters.cohort
        || filters.className && student.className !== filters.className
        || filters.status === 'registered' && !card.registered
        || filters.status === 'missing' && card.registered
      );
      if (!card.node.hidden) { visible++; if (card.registered && !card.loaded && !card.loading) observer ? observer.observe(card.node) : enqueue(card); }
    }
    for (const control of statusButtons) control.setAttribute('aria-pressed', String(control.dataset.filter === filters.status));
    if (confirmedCount !== null) {
      count.textContent = `전체 ${confirmedCount}명 중 ${visible}명`;
      empty.hidden = visible !== 0;
      empty.textContent = confirmedCount ? '조건에 맞는 학생이 없습니다.' : '등록된 오프라인 수강생이 없습니다.';
    }
  }

  function enqueue(card) {
    if (disposed || card.queued || card.loading || card.loaded || card.node.hidden) return;
    card.queued = true; queue.push(card); pump();
  }

  async function pump() {
    if (disposed || active >= 4 || !queue.length) return;
    const card = queue.shift(); card.queued = false;
    if (card.node.hidden) { pump(); return; }
    active++; card.loading = true; card.error = false;
    card.frame.replaceChildren(el('span', { className: 'student-photo-album-loading' }, '사진 불러오는 중'));
    try {
      const data = await requestStudentIdentityPhoto('admin_view', { studentId: card.student.id });
      if (!current()) return;
      if (!data.registered || !data.dataUrl) throw new Error('photo_changed');
      card.frame.replaceChildren(el('img', { src: data.dataUrl, alt: `${card.student.name} 본인 사진`, className: 'student-photo-album-image' }));
      card.loaded = true; observer?.unobserve(card.node);
    } catch {
      if (!current()) return;
      card.error = true;
      card.frame.replaceChildren(el('span', { className: 'student-photo-album-loading' }, '다시 불러오기'));
      observer?.unobserve(card.node);
    } finally { active--; card.loading = false; pump(); }
    pump();
  }

  function createCard(student) {
    const status = statuses.get(student.id);
    const registered = status?.registered === true;
    const placeholder = el('span', { className: 'student-photo-placeholder', ariaHidden: 'true' }, [el('span', { className: 'student-photo-placeholder-head' }), el('span', { className: 'student-photo-placeholder-body' })]);
    const card = { student, registered, loaded: false, loading: false, queued: false, error: false };
    card.frame = registered
      ? button('', 'student-photo-album-portrait', 'button', () => card.error ? enqueue(card) : openAdminStudentIdentityPhoto(student.id), [placeholder])
      : el('div', { className: 'student-photo-album-portrait is-missing' }, [placeholder]);
    if (registered) card.frame.setAttribute('aria-label', `${student.name} 사진 확대`);
    card.node = el('article', { className: 'student-photo-album-card', 'data-student-id': student.id }, [
      card.frame,
      el('div', { className: 'student-photo-album-caption' }, [
        el('div', { className: 'student-photo-album-name' }, [el('strong', {}, student.name), el('span', { className: 'student-photo-album-badge ' + (registered ? 'is-registered' : 'is-missing') }, registered ? '등록' : '미등록')]),
        el('span', { className: 'student-photo-album-id' }, student.id),
        el('small', {}, student.className || '오프라인반'),
        el('dl', { className: 'student-photo-album-details' }, [
          el('dt', {}, '성별'), el('dd', {}, student.gender || '미입력'),
          el('dt', {}, '직렬'), el('dd', {}, student.track || '미입력'),
        ]),
      ]),
    ]);
    return card;
  }

  async function load() {
    try {
      for (let offset = 0; offset < students.length; offset += 250) {
        const data = await requestStudentIdentityPhoto('admin_status', { studentIds: students.slice(offset, offset + 250).map(student => student.id) });
        if (!current()) return;
        for (const status of data.statuses) statuses.set(status.studentId, status);
      }
      if (!current()) return;
      // The server omits IDs that are no longer active offline students.
      const confirmedStudents = students.filter(student => statuses.has(student.id));
      const registered = confirmedStudents.filter(student => statuses.get(student.id).registered).length;
      confirmedCount = confirmedStudents.length;
      totalCount.textContent = confirmedCount + '명';
      registeredCount.textContent = registered + '명'; missingCount.textContent = (confirmedCount - registered) + '명';
      if (typeof IntersectionObserver === 'function') observer = new IntersectionObserver(entries => {
        if (!current()) return;
        for (const entry of entries) if (entry.isIntersecting) { const card = cards.find(card => card.node === entry.target); if (card) enqueue(card); }
      }, { rootMargin: '120px' });
      for (const student of confirmedStudents) { const card = createCard(student); cards.push(card); grid.appendChild(card.node); }
      applyFilters();
    } catch {
      if (current()) count.replaceChildren(el('span', {}, '사진 등록 현황을 불러오지 못했습니다. '), button('다시 시도', 'mini-btn', 'button', refresh));
    }
  }
  search.addEventListener('input', () => { filters.query = search.value; applyFilters(); });
  cohort.addEventListener('change', () => { filters.cohort = cohort.value; applyFilters(); });
  classSelect.addEventListener('change', () => { filters.className = classSelect.value; applyFilters(); });
  queueMicrotask(load);
  return node;
}
