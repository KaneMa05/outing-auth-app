// 실제 크롬에서 인강·MBT 이동과 복귀 확인을 검사한다. 서버와 인강 사이트는 가짜로 대신한다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const source = read('app.js');
function extract(text, name) {
  const start = text.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `missing function ${name}`);
  return text.slice(start, text.indexOf('\n}', start) + 2);
}
const functions = ['isStudyCafeExternalEnabled', 'canStartStudyCafeExternalVisit', 'loadStudyCafeExternalStatus', 'startStudyCafeExternalVisit',
  'closeStudyCafeExternalModal', 'showStudyCafeExternalModal'].map(name => extract(source, name)).join('\n');

const setup = `
  const STUDY_CAFE_LECTURE_SITE_URL = 'https://lecture.test/'; let managed = true; const isStudyCafe3dEnabled = () => managed;
  let studyCafeExternalStudentId = '', studyCafeExternalAvailable = false, studyCafeExternalVisit = null, studyCafeTimerActionPending = false;
  const studyCafePreviewState = { running: true, paused: false, selectedSeatId: 'seat-1', subject: '헌법', idleSince: 0 };
  const calls = [], notices = []; let reply = {}, resumed = 0, hidden = false;
  Object.defineProperty(document, 'visibilityState', { get: () => hidden ? 'hidden' : 'visible' });
  const setHidden = value => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); };
  let shift = 0; const realNow = Date.now.bind(Date); Date.now = () => realNow() + shift;
  const getAuthedStudent = () => ({ id: '20001' }), isStudyCafeRoute = () => true, notify = m => notices.push(m);
  const isStudyCafeTimerRecoveryRequired = () => false, beginStudyCafeLocalSessionMutation = () => {}, finishStudyCafeLocalSessionMutation = () => {};
  const getStudyCafeElapsedMs = () => 1000, commitCurrentStudySubjectElapsed = () => {}, renderStudyCafeStateUpdate = () => {};
  const invalidateStudyTimerStatsCache = () => {}, requestStudyCafeRemoteRefresh = () => {};
  const beginStudyCafeTimer = async () => { resumed += 1; };
  const requestStudyCafeAction = async (action, payload) => { calls.push({ action, ...payload }); return reply[action]; };
  const mutateStudyCafeRemote = requestStudyCafeAction;
`;

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><body></body>' }));
    const visit = { id: 'v1', subject: '헌법', maxSeconds: 5400, elapsedSeconds: 0 };
    const open = async reply => {
      const page = await context.newPage();
      page.on('pageerror', error => { throw error; });
      await page.goto('https://app.test/');
      await page.addStyleTag({ content: read('styles.css') });
      await page.addScriptTag({ content: `${extract(read('shared.js'), 'el')}\n${extract(read('shared.js'), 'button')}\n${setup}\n${functions}` });
      await page.evaluate(value => { reply = value; return loadStudyCafeExternalStatus(); }, reply);
      return page;
    };

    // 정상 흐름: 이동 → 잠깐 확인 → 다시 이동 → 복귀 후 더하기
    let page = await open({ external_status: { ok: true, visit: null }, external_start: { ok: true, visit }, external_finish: { ok: true, creditedSeconds: 2520 } });
    assert.equal(await page.evaluate(() => canStartStudyCafeExternalVisit()), true);
    await page.evaluate(() => startStudyCafeExternalVisit());
    assert.deepEqual(await page.evaluate(() => [studyCafePreviewState.running, studyCafePreviewState.paused, studyCafePreviewState.idleSince > Date.now() + 5000000]), [false, true, true]);
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'external-go.png') });
    const [site] = await Promise.all([context.waitForEvent('page'), page.click('text=인강 사이트 열기')]);
    assert.equal(site.url(), 'https://lecture.test/');
    await page.evaluate(() => { setHidden(true); shift += 10 * 60000; setHidden(false); setHidden(true); shift += 32 * 60000; setHidden(false); shift += 60 * 60000; });
    assert.match(await page.textContent('.study-cafe-external-modal p'), /헌법 42분을/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'external-back.png') });
    await page.click('text=네, 공부했어요');
    await page.waitForFunction(() => notices.length);
    const sent = await page.evaluate(() => calls.at(-1));
    assert.equal(sent.action, 'external_finish'); assert.equal(sent.visitId, 'v1');
    assert.ok(sent.seconds >= 2520 && sent.seconds < 2530, '돌아온 뒤 화면을 켜둔 시간은 빼야 한다');
    assert.match(await page.evaluate(() => notices[0]), /42분/);
    assert.equal(await page.locator('.study-cafe-external-modal').count(), 0);

    // 취소하면 0분으로 닫고 타이머를 다시 켠다.
    await page.evaluate(() => { studyCafePreviewState.running = true; return startStudyCafeExternalVisit(); });
    await page.click('text=취소하고 계속 공부'); await page.waitForFunction(() => resumed === 1);
    assert.equal(await page.evaluate(() => calls.at(-1).seconds), 0);

    // 앱이 종료됐다 켜져도 확인 창이 다시 나오고, 저장 실패 시 창을 유지한다.
    page = await open({ external_status: { ok: true, visit: { ...visit, elapsedSeconds: 9000 } }, external_finish: { ok: false, error: 'network_error' } });
    assert.match(await page.textContent('.study-cafe-external-modal p'), /90분을/);
    await page.click('text=네, 공부했어요'); await page.waitForFunction(() => notices.length);
    assert.equal(await page.locator('.study-cafe-external-modal button:enabled').count(), 2);

    // 온라인 관리반이 아니면 서버에 묻지도 않고 버튼도 없다.
    page = await open({ external_status: { ok: true, visit: null } });
    await page.evaluate(() => { managed = false; studyCafeExternalStudentId = ''; calls.length = 0; return loadStudyCafeExternalStatus(); });
    assert.deepEqual(await page.evaluate(() => [canStartStudyCafeExternalVisit(), calls.length]), [false, 0]);

    // 서버 기능이 없으면 버튼도 반복 요청도 없다.
    page = await open({ external_status: { ok: false, httpStatus: 503 } });
    await page.evaluate(() => loadStudyCafeExternalStatus());
    assert.deepEqual(await page.evaluate(() => [canStartStudyCafeExternalVisit(), calls.length]), [false, 1]);
    console.log('study cafe external visit browser checks passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
