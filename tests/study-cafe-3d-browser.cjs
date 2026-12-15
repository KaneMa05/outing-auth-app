'use strict';
// 실제 앱(index.html)에 예시 데이터를 넣어 입체 스터디카페를 확인한다. 운영 API·DB에는 연결하지 않는다.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict');
const { chromium } = require('C:/Users/W11/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root = path.resolve(__dirname, '..'), out = path.join(root, '.tmp/study-cafe-3d'); fs.mkdirSync(out, { recursive: true });
const types = { '.js':'text/javascript', '.html':'text/html', '.css':'text/css', '.svg':'image/svg+xml', '.json':'application/json', '.png':'image/png', '.webp':'image/webp', '.woff2':'font/woff2', '.woff':'font/woff' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/config.js') { res.setHeader('Content-Type', types['.js']); return res.end('window.OUTING_APP_CONFIG={supabaseUrl:"",supabaseAnonKey:""};'); }
  if (p.startsWith('/api/')) { res.setHeader('Content-Type', types['.json']); return res.end('{"ok":false,"error":"local_test_only"}'); }
  const file = path.resolve(root, '.' + (p === '/' ? '/index.html' : p));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream'); fs.createReadStream(file).pipe(res);
});
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch({ channel: 'chrome' }), errors = [], missing = [];
  const open = async (width, height, { category = 'online_managed', cohort = '19', clock = false } = {}) => {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' }), page = await context.newPage();
    if (clock) await page.clock.install({ time: new Date('2026-12-14T08:00:00+09:00') });
    await page.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    page.on('dialog', d => d.accept()); page.on('pageerror', e => errors.push(e.stack.split('\n').slice(0, 3).join(' | '))); page.on('response', r => { if (r.status() === 404 && r.url().includes('study-cafe-3d')) missing.push(r.url()); });
    await page.goto(`${base}/?studentMode=online&onlineManagedTasks=1#home`);
    await page.waitForFunction('typeof render==="function" && typeof state!=="undefined" && typeof isOnlineManagedTasksStudent==="function"'); await page.waitForTimeout(700);
    await page.evaluate(({ category, cohort }) => {
      state.students = [{ id:'20000', name:'테스트 수강생', studentCategory:category, cohort, className:'테스트반', track:'경찰직 - 공채(순경)', isActive:true }];
      Object.assign(state.settings, { studentAuthId:'20000', lastStudentId:'20000', onlineManagedStudyCafeEnabled:true, studentProfiles: { '20000': { passwordHash:'local-only', deviceToken:'local-only' } } });
      studyCafeLocalFallback = true; studyCafeRemoteState.available = false; resetStudyCafeShopState(); hydrateLocalStudyCafeShop(getAuthedStudent());
      const s = getAuthedStudent(); localStorage.setItem(getStudyCafeUsageStorageKey(STUDY_CAFE_TIMER_PAUSE_GUIDE_STORAGE_KEY, s), 'true');
      const names = ['새벽수달', '부지런한펭귄', '차분한판다', '합격토끼', '집중하는여우', '느긋한하마']; STUDY_CAFE_PREVIEW_SEATS.filter(x => x.occupant).slice(0, 6).forEach((x, i) => { x.occupant.name = names[i]; x.occupant.managed = i % 2 === 0; });
      navigate('study-cafe');
    }, { category, cohort });
    await page.waitForTimeout(400); await page.evaluate(() => document.querySelectorAll('button').forEach(b => { if (b.textContent.trim() === '좋아요!') b.click(); })); await page.waitForTimeout(500);
    return page;
  };
  const shot = (p, n) => p.screenshot({ path: path.join(out, n + '.png') });
  const tapSeat = async (p, n) => { await p.evaluate(n => { const [x, z] = cafe3dSeatCell(n), [l, t] = cafe3dPoint(x, z); cafe3d.x = cafe3d.root.clientWidth / 2 - l * cafe3d.zoom; cafe3d.y = cafe3d.root.clientHeight * .45 - t * cafe3d.zoom; placeStudyCafe3d(); }, n); const b = await p.locator(`.cafe3d-seat[data-study-cafe-physical-seat-number="${n}"]`).boundingBox(); await p.touchscreen.tap(b.x + b.width * .5, b.y + b.height * .55); await p.waitForTimeout(250); };
  try {
    // 다른 수강생 유형은 기존 화면 그대로다.
    for (const options of [{ category: 'lecture' }]) { const p = await open(390, 844, options); await p.evaluate(() => navigate('study-shop')); await p.waitForTimeout(300); assert.equal(await p.getByText('핑크 헤드셋').count(), 0, '기존 화면 상점에는 새 아이템이 없다'); await p.evaluate(() => navigate('study-cafe')); await p.waitForTimeout(200); assert.equal(await p.locator('.cafe3d-page').count(), 0); assert(await p.locator('.study-cafe-room').count()); assert.equal(await p.locator('.cafe3d-visual').count(), 0); assert(await p.evaluate(() => document.body.classList.contains('student-online-mode'))); await shot(p, 'unchanged-' + (options.category || 'managed')); await p.context().close(); }
    { const p = await open(390, 844, { cohort: '18' }); assert.deepEqual(await p.locator('.cafe3d-actions button').allInnerTexts(), ['꾸미기', '더보기']); await p.context().close(); } // 랭킹·통계 권한이 없는 기수
    for (const [w, h] of [[390, 844], [320, 640], [820, 1180]]) {
      const p = await open(w, h); await shot(p, `entry-${w}`); assert(await p.locator('.cafe3d-saver').isHidden());
      assert.equal(await p.locator('.cafe3d-seat').count(), 48); assert.equal(await p.locator('.cafe3d-seat.occupied').count(), 6); assert.equal(await p.locator('.cafe3d-memo').count(), 3);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await tapSeat(p, 1); assert.match(await p.locator('.info-modal').innerText(), /새벽수달/); await shot(p, `member-${w}`); await p.evaluate('closeInfoModal()');
      { // 상태메시지가 있어도 자리 카드의 캐릭터 크기는 같고, 메시지와 겹치지 않는다
        const card = async statusMessage => { await p.evaluate(statusMessage => openStudyCafeMemberModal({ ...STUDY_CAFE_PREVIEW_SEATS.find(x => x.occupant).occupant, statusMessage }, 1), statusMessage); const r = await p.evaluate(() => { const box = q => document.querySelector(q)?.getBoundingClientRect(), s = box('.study-cafe-member-seat-scene'); return { width: s.width, gap: s.top - (box('.study-cafe-member-status-message')?.bottom ?? s.top) }; }); await p.evaluate('closeInfoModal()'); return r; };
        const plain = await card(''), message = await card('합격할 때까지 매일 열 시간씩 끝까지 버텨보자'); assert.equal(message.width, plain.width); assert(message.gap >= 0);
      }
      // 빈자리 → 과목 → 3초 → 타이머
      await tapSeat(p, 20); assert.match(await p.locator('.info-modal').innerText(), /과목/); await shot(p, `subject-${w}`);
      await p.evaluate(() => { const m = document.querySelector('.info-modal'); (m.querySelector('input[type=radio], [role=radio], .study-cafe-subject-option, .study-cafe-subject-button') || m.querySelectorAll('button')[1]).click(); });
      await p.locator('.info-modal button', { hasText: /^(확인|선택)/ }).last().click(); await p.waitForSelector('.study-cafe-countdown-overlay'); await shot(p, `countdown-${w}`);
      await p.waitForFunction(() => studyCafePreviewState.running, null, { timeout: 8000 }); await p.waitForTimeout(500);
      assert.equal(await p.locator('.cafe3d-seat.mine').getAttribute('data-study-cafe-physical-seat-number'), '20'); await shot(p, `studying-${w}`);
      { // 간단히 보기: 메뉴를 접고 시간·공부 버튼만 남기며, 다시 열 수 있고 다음에 들어와도 유지된다
        const box = () => p.evaluate(() => { const r = q => document.querySelector(q)?.getBoundingClientRect(), seen = q => { const n = document.querySelector(q); return Boolean(n && n.offsetParent); }, c = r('.cafe3d-calm'), t = document.querySelector('.cafe3d-title'); return { calm: c.width >= 44 && c.height >= 44 && c.right <= innerWidth, fits: t.scrollWidth <= t.clientWidth + 1 && (h => h.scrollWidth <= h.clientWidth && h.clientHeight < parseFloat(getComputedStyle(h).fontSize) * 2)(t.querySelector('h2')), actions: seen('.cafe3d-actions'), zoom: seen('.cafe3d-zoom'), saver: seen('.cafe3d-saver'), time: seen('.cafe3d-run time'), main: seen('.cafe3d-run .main') }; });
        assert.deepEqual(await box(), { calm: true, fits: true, actions: true, zoom: true, saver: true, time: true, main: true });
        await p.locator('.cafe3d-calm').click(); await p.waitForTimeout(150); assert.deepEqual(await box(), { calm: true, fits: true, actions: false, zoom: false, saver: true, time: true, main: true }); await shot(p, `calm-${w}`);
        await p.evaluate(() => navigate('mypage')); await p.evaluate(() => navigate('study-cafe')); await p.waitForTimeout(200); assert.equal(await p.locator('.cafe3d-calm').getAttribute('aria-pressed'), 'true');
        await p.locator('.cafe3d-calm').click(); await p.waitForTimeout(150); assert.equal((await box()).actions, true);
      }
      { // 절전 버튼: 공부 중 바로 보이고, 잘리거나 다른 버튼과 겹치지 않으며, 한 번에 켜진다
        const r = await p.evaluate(() => { const box = q => document.querySelector(q).getBoundingClientRect(), a = box('.cafe3d-saver'), n = document.querySelector('.cafe3d-saver'), hit = q => { const b = box(q); return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; }; return { w: a.width, h: a.height, left: a.left, clipped: n.scrollWidth > n.clientWidth, overlap: ['.cafe3d-zoom', '.cafe3d-dock', '.cafe3d-hud .cafe3d-actions'].some(hit) }; });
        assert(r.w >= 44 && r.h >= 44 && r.left >= 0 && !r.clipped && !r.overlap, JSON.stringify(r));
        await p.locator('.cafe3d-saver').tap(); assert.equal(await p.locator('.cafe3d-black').count(), 1); await p.locator('.cafe3d-black input').press('End'); assert.equal(await p.locator('.cafe3d-black').count(), 0);
      }
      { // 인강·MBT: 메뉴에서 시작하고, 확인 창이 공부 패널을 가리며, 취소하면 타이머가 이어진다
        const menu = () => p.locator('.cafe3d-run button', { hasText: '메뉴' }).click();
        await menu(); assert.equal(await p.locator('.cafe3d-sheet-row', { hasText: '인강·MBT' }).count(), 0); await p.evaluate('closeInfoModal()'); // 서버 준비 전에는 숨긴다
        await p.evaluate(() => { studyCafeExternalAvailable = true; window.realMutate = mutateStudyCafeRemote; mutateStudyCafeRemote = async (action, ...rest) => action === 'external_start' ? { ok: true, visit: { id: 'v1', subject: studyCafePreviewState.subject, maxSeconds: 5400, elapsedSeconds: 0 } } : action === 'external_finish' ? { ok: true, creditedSeconds: 0 } : window.realMutate(action, ...rest); });
        await menu(); await p.locator('.cafe3d-sheet-row', { hasText: '인강·MBT' }).click(); await p.waitForSelector('.study-cafe-external-modal'); await shot(p, `external-${w}`);
        assert.equal(await p.locator('.study-cafe-external-modal a').getAttribute('href'), 'https://ronpark.com/member/mypage/');
        assert.match(await p.locator('.cafe3d-run p').innerText(), /인강·MBT 공부 중/);
        assert(await p.evaluate(() => { const b = document.querySelector('.cafe3d-run .main').getBoundingClientRect(); return Boolean(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2).closest('.study-cafe-external-modal')); }));
        await p.locator('.study-cafe-external-modal button', { hasText: '취소' }).click(); await p.waitForFunction(() => studyCafePreviewState.running);
        assert.equal(await p.locator('.study-cafe-external-modal').count(), 0); assert.doesNotMatch(await p.locator('.cafe3d-run p').innerText(), /인강/);
        await p.evaluate(() => { mutateStudyCafeRemote = window.realMutate; studyCafeExternalAvailable = false; });
      }
      await p.locator('.cafe3d-run .main').click(); await p.waitForTimeout(400); assert(await p.evaluate(() => studyCafePreviewState.paused)); assert.equal(await p.locator('.mine .cafe3d-tag em').count(), 1);
      // 자리 이동: 기존 확인 창을 거치고 과목은 유지된다
      await tapSeat(p, 27); await p.locator('.info-modal button', { hasText: '좌석 이동' }).last().click(); await p.waitForTimeout(400); assert.equal(await p.locator('.cafe3d-seat.mine').getAttribute('data-study-cafe-physical-seat-number'), '27'); assert(await p.evaluate(() => Boolean(studyCafePreviewState.subject)));
      // 꾸미기: 착용한 아이템이 좌석에 바로 보인다
      await p.evaluate(() => { Object.assign(studyCafeShopState.equipment, { outfit: 'outfit_coast_guard_uniform', head: 'head_coast_guard_dress_cap', chair: 'chair_premium', desk: ['desk_lamp', 'desk_clock', 'desk_tumbler', 'desk_coast_patrol_ship'] }); renderStudyCafeStateUpdate(); }); await p.waitForTimeout(500);
      const srcs = await p.locator('.cafe3d-seat.mine img').evaluateAll(a => a.map(i => i.src)); for (const name of ['outfit_coast_guard_uniform', 'hair_default-head_coast_guard_dress_cap', 'chair_premium', 'desk_lamp-s0', 'desk_clock-s1', 'desk_tumbler-s2', 'desk_coast_patrol_ship-s3']) assert(srcs.some(s => s.includes(`/${name}.webp`)), name); await shot(p, `dressed-${w}`);
      await p.locator('.cafe3d-actions button', { hasText: '꾸미기' }).click(); await p.waitForTimeout(500); assert.equal(await p.evaluate(() => currentRoute), 'study-character'); assert(await p.locator('.cafe3d-visual').count()); await shot(p, `character-${w}`);
      await p.evaluate(() => navigate('study-shop')); await p.waitForTimeout(600); assert.equal(await p.locator('.study-shop-item-preview.is-3d').count(), 30); await shot(p, `shop-${w}`);
      for (const route of ['study-ranking', 'study-timer']) { await p.evaluate(r => navigate(r), route); await p.waitForTimeout(400); assert.equal(await p.evaluate(() => currentRoute), route); if (route === "study-ranking") assert.equal(await p.locator(".cafe3d-visual.is-portrait").count(), 3); await shot(p, `${route}-${w}`); }
      await p.evaluate(() => navigate('study-cafe')); await p.waitForTimeout(400); assert.equal(await p.locator('.cafe3d-seat').count(), 48);
      await p.locator('.cafe3d-actions button', { hasText: '더보기' }).click(); await shot(p, `more-${w}`); await p.locator('.cafe3d-sheet-row', { hasText: '불꽃' }).click(); await p.waitForTimeout(300); assert.equal(await p.locator('.study-cafe-fire-guide-card').count(), 6); await shot(p, `fire-${w}`); await p.evaluate('closeInfoModal()');
      await p.locator('.cafe3d-actions button', { hasText: '더보기' }).click(); await p.locator('.cafe3d-sheet-row', { hasText: '절전' }).click(); await p.waitForSelector('.cafe3d-black'); await shot(p, `black-${w}`);
      const theme = () => p.locator('meta[name="theme-color"]').getAttribute('content'); assert.equal(await theme(), '#050f1c'); await p.evaluate(() => render()); assert.equal(await theme(), '#050f1c', '절전 중 다시 그려도 상단·하단은 어둡다');
      const b = await p.locator('.cafe3d-black input').boundingBox(), y = b.y + b.height / 2; await p.mouse.click(b.x + b.width - 20, y); assert.equal(await p.locator('.cafe3d-black').count(), 1);
      await p.mouse.move(b.x + 30, y); await p.mouse.down(); await p.mouse.move(b.x + b.width - 4, y, { steps: 16 }); await p.mouse.up(); assert.equal(await p.locator('.cafe3d-black').count(), 0); assert.equal(await p.evaluate(() => localStorage.getItem('study-cafe-power-saving')), 'false'); assert.equal(await theme(), '#f3f7fb');
      // 끝까지 줄이면 48석과 선생님이 메뉴와 공부 패널 사이에 모두 들어온다.
      for (let i = 0; i < 8; i++) await p.evaluate(() => stepStudyCafe3dZoom(1 / 1.5));
      assert.deepEqual(await p.evaluate(() => { const top = cafe3d.hud.offsetHeight, bottom = cafe3d.dock.offsetTop; return [...cafe3d.world.querySelectorAll('.cafe3d-seat, img[src*="teacher_"]')].filter(n => { const b = n.getBoundingClientRect(); return b.left < 0 || b.right > innerWidth || b.top < top - 1 || b.bottom > bottom + 1; }).length; }), 0); await shot(p, `all-${w}`);
      assert.equal(await p.locator('.cafe3d-tag.teacher').count(), 2); assert(await p.locator('.cafe3d-zoom button[aria-label="축소"]').isDisabled()); await p.locator('.cafe3d-home').click();
      // 확대·축소, 내 자리로
      await p.locator('.cafe3d-zoom button[aria-label="축소"]').click(); await p.locator('.cafe3d-home').click(); const me = await p.locator('.cafe3d-seat.mine').boundingBox(); assert(me.x > 0 && me.x + me.width < w && me.y > 0 && me.y + me.height < h);
      // 순위만 갱신될 때 바뀌지 않은 자리는 다시 만들지 않는다
      const changed = await p.evaluate(() => { const before = [...cafe3d.cells.values()].map(c => c.node.firstChild); STUDY_CAFE_PREVIEW_OCCUPANTS[13].todaySeconds = 11000; STUDY_CAFE_PREVIEW_SEATS[12].occupant.todaySeconds = 11000; refreshStudyCafeRankingRoomView(); return [...cafe3d.cells.values()].filter((c, i) => c.node.firstChild !== before[i]).length; }); assert(changed >= 1 && changed <= 3, 'changed ' + changed);
      console.log(`${w}px 통과`); await p.context().close();
    }
    { // 온라인 관리반은 주소나 설정 없이 켜진다. 바뀐 화면 안내는 쓰던 학생에게 한 번만 뜬다
      const p = await open(390, 844), welcome = () => p.locator('.info-modal', { hasText: '스터디카페가 새로워졌어요' }).count();
      const reenter = async () => { await p.evaluate(() => { closeInfoModal(); navigate('home'); markStudyCafeAsUsed(); navigate('study-cafe'); }); await p.waitForTimeout(400); };
      assert.equal(await p.locator('.cafe3d-page').count(), 1); await reenter(); assert.equal(await welcome(), 0, '처음 쓰는 학생에게는 안내하지 않는다');
      await p.evaluate(() => localStorage.removeItem(getStudyCafeUsageStorageKey(CAFE3D_WELCOME_KEY, getAuthedStudent())));
      await reenter(); assert.equal(await welcome(), 1); await shot(p, 'welcome-390'); await reenter(); assert.equal(await welcome(), 0);
      await p.context().close();
    }
    for (const width of [390, 320]) { // 자리 정보 창: 신고·차단은 우측 상단 메뉴를 눌러야 보인다
      const p = await open(width, 700), menu = p.locator('.cafe3d-safety-menu'), report = menu.getByRole('button', { name: '신고', exact: true });
      const card = () => p.evaluate(() => { window.OUTING_APP_CONFIG.studentContentSafetyEnabled = true; openStudyCafeMemberModal({ name: '아주긴닉네임을쓰는수강생', tone: 'navy', status: 'studying', statusMessage: '오늘도 화이팅', safetyRef: 'ref', todaySeconds: 60 }, 3); });
      await card(); await p.waitForTimeout(300); assert(await report.isHidden()); await shot(p, `seat-menu-closed-${width}`);
      await menu.locator('summary').tap(); await report.waitFor(); await p.waitForTimeout(100); await shot(p, `seat-menu-open-${width}`);
      assert(await p.evaluate(() => { const a = document.querySelector('.study-cafe-member-modal').getBoundingClientRect(), b = document.querySelector('.cafe3d-safety-menu > span').getBoundingClientRect(); return b.left >= a.left && b.right <= a.right && a.right - b.right < 20; }));
      await p.locator('.study-cafe-member-info-list').tap(); await report.waitFor({ state: 'hidden' });
      for (const [name, title] of [['신고', '부적절한 콘텐츠 신고'], ['작성자 차단', '작성자 차단']]) { if (!await menu.count()) await card(); await menu.locator('summary').tap(); await menu.getByRole('button', { name, exact: true }).tap(); assert.equal(await p.locator('.student-content-safety-modal > strong').innerText(), title); }
      await p.evaluate(() => openMyStudyCafeSeatDetail()); assert.equal(await menu.count(), 0); // 내 자리에는 없다
      await p.evaluate(() => { state.students[0].studentCategory = 'lecture'; }); await card(); assert.equal(await menu.count(), 0); assert(await p.locator('.study-cafe-member-profile > .student-content-safety-actions').isVisible()); // 기존 화면은 그대로
      await p.context().close();
    }
    { // 불러오는 화면: 교실 그림이 다 올 때까지 덮고, 다시 그려도 그대로 있다가 한 번에 걷힌다
      const p = await open(390, 844), curtain = p.locator('.cafe3d-page > .study-cafe-seat-loading'); assert.equal(await curtain.count(), 0);
      await p.evaluate(() => { window.realPreview = isStudyCafeLocalPreview; isStudyCafeLocalPreview = () => false; ensureStudyCafeRemoteLoaded = async () => {}; Object.assign(studyCafeRemoteState, { room: null, loading: true, error: '' }); renderStudyCafeStateUpdate(); window.firstCurtain = document.querySelector('.study-cafe-seat-loading'); renderStudyCafeStateUpdate(); });
      assert(await p.evaluate(() => firstCurtain.isConnected && document.querySelectorAll('.study-cafe-seat-loading').length === 1)); assert(await p.locator('.cafe3d-dock').isHidden()); await p.waitForTimeout(600); await shot(p, 'loading-390');
      await p.evaluate(() => { const img = new Image(); Object.defineProperty(img, 'complete', { value: false }); window.lateImage = img; cafe3d.world.append(img); isStudyCafeLocalPreview = realPreview; Object.assign(studyCafeRemoteState, { loading: false, error: 'x' }); renderStudyCafeStateUpdate(); renderStudyCafeStateUpdate(); });
      await p.waitForTimeout(500); assert(await p.evaluate(() => firstCurtain.isConnected && !firstCurtain.matches('.leaving, .has-error')), '그림이 남아 있으면 계속 덮는다');
      await p.evaluate(() => lateImage.onload()); await p.waitForTimeout(700); assert.equal(await curtain.count(), 0); assert(await p.locator('.cafe3d-dock').isVisible());
      // 그림이 끝내 오지 않아도 3초 뒤에는 들어간다. 불러오지 못하면 다시 시도 버튼이 눌린다
      await p.evaluate(() => { isStudyCafeLocalPreview = () => false; renderStudyCafeStateUpdate(); }); await curtain.getByRole('button', { name: '다시 불러오기' }).click();
      await p.evaluate(() => { isStudyCafeLocalPreview = realPreview; renderStudyCafeStateUpdate(); }); await p.waitForTimeout(3700); assert.equal(await curtain.count(), 0);
      await p.context().close();
    }
    { // 목표 막대: 학생이 정한 목표를 쓰고, 안 정했으면 평일만 5시간, 못 읽었으면 숨긴다
      const p = await open(390, 844, { clock: true }), bar = () => p.evaluate(() => { updateStudyCafe3dClock(); const n = document.querySelector('[data-cafe3d-goal]'); return n.hidden ? '' : n.querySelector('span').textContent; });
      assert.equal(await bar(), '오늘 목표 5시간');
      await p.evaluate(() => { omState.data.studyGoal = undefined; }); assert.equal(await bar(), '');
      // 홈을 거치지 않고 들어와도 목표를 불러와 바로 보여 준다
      await p.evaluate(() => { navigate('study-ranking'); omState.data = null; omState.loadedAt = 0; omState.mockStudyGoal = { dailyMinutes: 450, weeklyMinutes: 2400 }; navigate('study-cafe'); }); await p.clock.runFor(500);
      assert.equal(await p.locator('[data-cafe3d-goal] span').first().innerText(), '오늘 목표 7시간 30분'); await shot(p, 'goal-390');
      await p.clock.setSystemTime(new Date('2026-12-19T12:00:00+09:00')); assert.equal(await bar(), '오늘 목표 7시간 30분');
      await p.evaluate(() => { omState.data.studyGoal = null; }); assert.equal(await bar(), '');
      await p.context().close();
    }
    { // 공부 중에는 화면이 저절로 꺼지지 않게 잡아 두고(검은 화면 포함), 일시정지하면 놓아준다
      const p = await open(390, 844, { clock: true }), locks = () => p.evaluate(() => window.__locks);
      await p.evaluate(() => { window.__locks = 0; Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { window.__locks++; return { released: false, async release() { this.released = true; window.__locks--; }, addEventListener() {} }; } } }); });
      await p.evaluate(() => renderStudyCafeStateUpdate()); await p.clock.runFor(500); assert.equal(await locks(), 0); assert((await p.locator('.cafe3d-tag.free').count()) > 0, '앉기 전 빈 좌석 + 표시');
      await p.evaluate(() => { Object.assign(studyCafePreviewState, { selectedSeatId: 'seat-20', subject: '형사법', running: true, startedAt: Date.now(), subjectStartedAt: Date.now(), subjectElapsedMs: {} }); renderStudyCafeStateUpdate(); }); await p.clock.runFor(500); assert.equal(await locks(), 1); assert.equal(await p.locator('.cafe3d-tag.free').count(), 0, '앉은 뒤 빈 좌석 + 숨김');
      await p.evaluate(() => setStudyCafe3dPowerSaving(true)); await p.clock.runFor(60000); assert.equal(await locks(), 1); await p.evaluate(() => setStudyCafe3dPowerSaving(false));
      await p.locator('.cafe3d-run .main').click(); await p.clock.runFor(500); assert(await p.evaluate(() => studyCafePreviewState.paused)); assert.equal(await locks(), 0);
      await p.context().close();
    }
    if (process.argv.includes('--soak')) { // (약 7분) 하루 10시간 켜두기: 1초 시계 36,000번과 15초 순위 갱신 2,400번, 서버 갱신 600번을 빨리 돌려 쌓이는 것이 없는지 본다
      const p = await open(390, 844, { clock: true }), cdp = await p.context().newCDPSession(p); await cdp.send('Performance.enable');
      await p.evaluate(() => { Object.assign(studyCafePreviewState, { selectedSeatId: 'seat-20', subject: '형사법', running: true, startedAt: Date.now(), subjectStartedAt: Date.now(), subjectElapsedMs: {} }); renderStudyCafeStateUpdate(); });
      const measure = async () => { await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage'); const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(x => [x.name, x.value])); return { nodes: m.Nodes, listeners: m.JSEventListeners, heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(1), dom: await p.evaluate(() => document.querySelectorAll('*').length) }; };
      const hour = async () => { for (let i = 0; i < 60; i++) { await p.clock.runFor(60000); await p.evaluate(() => { renderStudyCafeStateUpdate(); }); } };
      await hour(); const first = await measure(); assert(await p.evaluate(() => cafe3d.root.classList.contains('still')), '1분 무조작 정지'); assert.equal(await p.locator('.cafe3d-black').count(), 0); // 자동으로 검은 화면이 되지 않는다
      for (let i = 1; i < 10; i++) await hour(); const last = await measure(); console.log('1시간 뒤', JSON.stringify(first)); console.log('10시간 뒤', JSON.stringify(last));
      assert.match(await p.textContent('.cafe3d-run time'), /^10:0/); assert.equal(await p.evaluate(() => cafe3dFireStage(null, true)), 5);
      assert(last.dom <= first.dom + 40); assert(last.nodes <= first.nodes * 1.15 + 200); assert(last.listeners <= first.listeners * 1.15 + 50); assert(last.heapMB <= first.heapMB * 1.2 + 3);
      await p.context().close();
    }
    assert.deepEqual(errors, []); assert.deepEqual(missing, []); console.log('입체 스터디카페 앱 화면 검사 통과');
  } catch (e) { console.log('오류:', errors, missing); throw e; } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(String(e.stack).slice(0, 900)); process.exitCode = 1; });
