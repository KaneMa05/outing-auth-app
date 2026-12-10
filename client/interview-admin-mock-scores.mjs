const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const statusLabels = { absent: '불참', pending: '점수 미입력' };
const scoreText = review => review.score == null ? statusLabels[review.status] ?? '점수 미입력' : `${review.score}점`;
const roundText = review => `${review.day}일차 ${review.round_label.split('/')[0]}회`;
const groupText = student => /^\d+$/.test(student.group_label) ? `${student.group_label}조` : student.group_label;

function ensureStyle() {
  if (document.querySelector('link[data-mock-score-admin-style]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('../interview-admin-mock-scores.css?v=20261210-admin-mock-results-restore', import.meta.url).href;
  link.dataset.mockScoreAdminStyle = '';
  document.head.append(link);
}

export function mountAdminMockScores(host, { request }) {
  ensureStyle();
  host.innerHTML = `<section class="ip-panel ip-admin-mock-scores">
    <h2>모의면접 성적·피드백</h2>
    <p data-score-summary role="status">명단을 불러오는 중…</p>
    <div class="ip-admin-mock-filters" hidden>
      <label>명단 검색<input type="search" data-score-search placeholder="이름, 조, 응시지역·직렬"></label>
      <label>면접관<select data-score-teacher><option value="">전체 면접관</option></select></label>
      <label>정렬<select data-score-sort><option value="roster">엑셀 명단순</option><option value="rank">전체 순위순</option></select></label>
      <label class="ip-admin-mock-ocr-filter"><input type="checkbox" data-score-ocr> 판독 확인 필요만 보기</label>
    </div>
    <section data-score-detail class="ip-admin-mock-detail" hidden></section>
    <div data-score-list></div>
  </section>`;
  const get = selector => host.querySelector(selector);
  const summary = get('[data-score-summary]');
  const filters = get('.ip-admin-mock-filters');
  const search = get('[data-score-search]');
  const teacher = get('[data-score-teacher]');
  const sort = get('[data-score-sort]');
  const needsReview = get('[data-score-ocr]');
  const list = get('[data-score-list]');
  const detail = get('[data-score-detail]');
  let students = [];
  let interviewers = [];
  let disposed = false;
  let detailRevision = 0;
  let selected = null;

  const matchesReviewFilter = review => (!teacher.value || review.interviewer === teacher.value) &&
    (!needsReview.checked || review.needs_review);

  function renderList() {
    const query = search.value.toLocaleLowerCase('ko-KR').replace(/\s/g, '');
    const rows = students.filter(student => {
      const label = `${student.name} ${groupText(student)} ${student.track}`.toLocaleLowerCase('ko-KR').replace(/\s/g, '');
      return label.includes(query) && ((!teacher.value && !needsReview.checked) || student.reviews.some(matchesReviewFilter));
    });
    if (sort.value === 'rank') rows.sort((a,b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.id - b.id);
    const scored = students.filter(student => student.rank !== null).length;
    const uncertain = students.reduce((sum, student) => sum + student.reviews.filter(review => review.needs_review).length, 0);
    const visible = query || teacher.value || needsReview.checked ? ` · 검색 결과 ${rows.length}명` : '';
    summary.textContent = `전체 ${students.length}명 · 채점 ${scored}명 · 미채점 ${students.length - scored}명 · 판독 확인 필요 ${uncertain}건${visible}`;
    if (!rows.length) {
      list.innerHTML = `<p class="ip-help">${students.length ? '조건에 맞는 수강생이 없습니다.' : '등록된 모의면접 명단이 없습니다.'}</p>`;
      return;
    }
    const teacherColumns = interviewers.map(name => `<th scope="col" class="ip-admin-mock-review-cell" data-score-interviewer="${escape(name)}" aria-label="${escape(name)} 점수">${escape(name)}</th>`).join('');
    list.innerHTML = `<div class="ip-admin-mock-scroll" role="region" aria-label="수강생별 모의면접 성적" tabindex="0"><table>
      <thead><tr><th scope="col">수강생</th><th scope="col">응시지역·직렬</th>${teacherColumns}<th scope="col">전체 평균</th>
      <th scope="col">전체 순위</th><th scope="col">채점 횟수</th><th scope="col">상세</th></tr></thead>
      <tbody>${rows.map(student => {
        const reviewerScores = interviewers.map(name => {
          const reviews = student.reviews.filter(review => review.interviewer === name);
          const scores = reviews.map(review => `<span class="ip-admin-mock-score" title="${escape(roundText(review))}">${escape(reviews.length > 1 ? `${roundText(review)} · ${scoreText(review)}` : scoreText(review))}</span>`).join('');
          return `<td class="ip-admin-mock-review-cell">${scores || '—'}</td>`;
        }).join('');
        return `<tr><th scope="row">${escape(student.name)}<small>${escape(groupText(student))}</small></th>
          <td>${escape(student.track)}</td>${reviewerScores}<td>${student.average == null ? '—' : escape(Number(student.average).toFixed(2))}</td>
          <td>${student.rank == null ? '—' : `${escape(student.rank)}위`}</td><td>${escape(student.score_count)}회</td>
          <td><button type="button" class="ip-btn" data-score-student="${escape(student.id)}" aria-label="${escape(student.name)} ${escape(groupText(student))} 상세">점수·피드백</button></td></tr>`;
      }).join('')}</tbody>
    </table></div>`;
  }

  function closeDetail({ restoreFocus = false } = {}) {
    detailRevision++;
    detail.hidden = true;
    detail.replaceChildren();
    if (restoreFocus && selected) get(`[data-score-student="${selected.id}"]`)?.focus();
    selected = null;
  }

  async function showDetail(student) {
    const revision = ++detailRevision;
    selected = student;
    detail.hidden = false;
    detail.innerHTML = `<div class="ip-admin-mock-detail-title"><h3 tabindex="-1">${escape(student.name)} · ${escape(groupText(student))}</h3>
      <button type="button" class="ip-btn" data-score-close>닫기</button></div><div data-score-reviews><p role="status">면접 기록을 불러오는 중…</p></div>`;
    detail.querySelector('h3').focus();
    const reviewsBox = detail.querySelector('[data-score-reviews]');
    try {
      const { reviews } = await request('admin_mock_score_detail', { rosterId: student.id });
      if (disposed || revision !== detailRevision) return;
      const selectedReviews = reviews.filter(matchesReviewFilter);
      reviewsBox.innerHTML = selectedReviews.length ? `<div class="ip-admin-mock-reviews">${selectedReviews.map(review => `
        <article>
          <h4>${escape(review.interviewer)} <span>${escape(scoreText(review))}</span></h4>
          <p class="ip-help">${escape(roundText(review))} · ${escape(review.time_slot)}</p>
          ${review.needs_review ? '<p class="ip-admin-mock-check">판독 확인 필요</p>' : ''}
          <p class="ip-admin-mock-feedback">${escape(review.feedback || '등록된 피드백이 없습니다.')}</p>
          ${review.notes ? `<p class="ip-help">비고 · ${escape(review.notes)}</p>` : ''}
          ${review.feedback_original && (review.needs_review || review.feedback !== review.feedback_original) ?
            `<details><summary>엑셀 원문</summary><p class="ip-admin-mock-feedback">${escape(review.feedback_original)}</p></details>` : ''}
        </article>`).join('')}</div>` : '<p class="ip-help">조회할 면접 기록이 없습니다.</p>';
    } catch {
      if (!disposed && revision === detailRevision) reviewsBox.innerHTML = '<p role="alert">면접 기록을 불러오지 못했습니다.</p><button type="button" class="ip-btn" data-score-retry-detail>다시 시도</button>';
    }
  }

  async function loadRoster() {
    try {
      ({ students } = await request('admin_mock_score_roster'));
      if (disposed) return;
      interviewers = [...new Set(students.flatMap(student => student.reviews.map(review => review.interviewer)))].sort((a,b) => a.localeCompare(b,'ko-KR'));
      for (const name of interviewers) teacher.add(new Option(name, name));
      filters.hidden = false;
      renderList();
    } catch {
      if (disposed) return;
      summary.textContent = '명단을 불러오지 못했습니다.';
      list.innerHTML = '<button type="button" class="ip-btn" data-score-retry>다시 시도</button>';
    }
  }

  function changeFilter() {
    closeDetail();
    renderList();
  }

  function onClick(event) {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-score-close')) closeDetail({ restoreFocus: true });
    else if (button.hasAttribute('data-score-retry-detail') && selected) void showDetail(selected);
    else if (button.hasAttribute('data-score-retry')) {
      button.disabled = true;
      void loadRoster();
    } else if (button.dataset.scoreStudent) {
      const student = students.find(row => row.id === Number(button.dataset.scoreStudent));
      if (student) void showDetail(student);
    }
  }

  search.addEventListener('input', changeFilter);
  teacher.addEventListener('change', changeFilter);
  sort.addEventListener('change', changeFilter);
  needsReview.addEventListener('change', changeFilter);
  host.addEventListener('click', onClick);
  return {
    ready: loadRoster(),
    canLeave: () => true,
    destroy() {
      disposed = true;
      students = [];
      closeDetail();
      host.removeEventListener('click', onClick);
      search.removeEventListener('input', changeFilter);
      teacher.removeEventListener('change', changeFilter);
      sort.removeEventListener('change', changeFilter);
      needsReview.removeEventListener('change', changeFilter);
      host.replaceChildren();
    },
  };
}
