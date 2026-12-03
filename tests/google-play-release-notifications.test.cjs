const { test } = require('node:test');
const assert = require('node:assert/strict');
const { newer, parseGoogle, observe, webhookUrl, payload, send, notify, github, STATE_BRANCH } = require('../scripts/google-play-release-notifications.cjs');
const baseline = () => ({ schema: 1, android: { version: '1.1.2', pending: null } });
const webhook = 'https://hooks.slack.com/services/TTEST/BINTERVIEW/test-only';
const metadata = v => ({ '141': [[[v]]] });
const html = (data, id = 'com.ronpark.study') => `<link rel="canonical" href="https://play.google.com/store/apps/details?id=${id}&amp;hl=ko"><script>AF_initDataCallback({key: 'ds:5', hash: '7', data:${JSON.stringify(data)}, sideChannel: {}});</script>`;

test('only numeric upgrades notify; unchanged versions and rollbacks stay silent', () => {
  assert.equal(newer('1.1.10', '1.1.9'), true);
  assert.equal(newer('1.1.2.0', '1.1.2'), false);
  assert.equal(newer('1.1.1', '1.1.2'), false);
  assert.throws(() => newer('1.2-beta', '1.1.2'));
});
test('public detail parser requires the target app and one unambiguous version', () => {
  assert.equal(parseGoogle(html([[], metadata('1.1.3')])), '1.1.3');
  assert.throws(() => parseGoogle(html(metadata('1.1.3'), 'wrong.app')));
  assert.throws(() => parseGoogle(html([metadata('1.1.3'), metadata('9.9.9')])));
  assert.throws(() => parseGoogle(html({ version: '1.1.3' })));
  assert.throws(() => parseGoogle(html(metadata('Varies with device'))));
  assert.equal(parseGoogle(html(metadata('1.1.3')) + '<script>"141":[[["9.9.9"]]]</script>'), '1.1.3');
});
test('store errors do not become release candidates', async () => {
  await assert.rejects(observe('android', async (url, options) => {
    assert.match(url, /gl=KR/); assert.equal(options.redirect, 'error');
    return new Response('offline', { status: 503 });
  }), /unavailable/);
});
test('Slack URL is constrained and message points to the right store with Korean time', async () => {
  assert.equal(webhookUrl(webhook), webhook);
  for (const url of ['https://evil.example/services/a/b/c', webhook + '?key=1', '']) assert.throws(() => webhookUrl(url));
  const p = payload('android', '1.1.3', new Date('2026-12-03T00:00:00Z'));
  assert.match(p.text, /Android/); assert.match(p.text, /9:00:00/);
  await send(webhook, p, async (url, options) => {
    assert.equal(options.redirect, 'error'); assert.equal(url, webhook);
    assert.equal(JSON.parse(options.body).channel, undefined); return new Response('ok');
  });
  await assert.rejects(send(webhook, p, async () => new Response('no', { status: 400 })));
});
test('notification records intent before send and suppresses duplicates afterwards', async () => {
  const state = baseline(), calls = [];
  const deps = { save: async s => calls.push(s.android.pending ? 'pending' : 'complete'), deliver: async () => calls.push('Slack') };
  assert.equal(await notify('android', '1.1.3', state, deps), true);
  assert.deepEqual(calls, ['pending', 'Slack', 'complete']);
  assert.equal(await notify('android', '1.1.3', state, deps), false);
  assert.equal(state.android.version, '1.1.3');
});
test('state write failure prevents delivery', async () => {
  const state = baseline();
  await assert.rejects(notify('android', '1.1.3', state, { save: async () => { throw Error('offline'); }, deliver: async () => assert.fail('no delivery') }));
  assert.deepEqual(state, baseline());
});
test('ambiguous delivery requires review and cannot send a second time', async () => {
  const state = baseline();
  await assert.rejects(notify('android', '1.1.3', state, { save: async () => {}, deliver: async () => { throw Error('timeout'); } }));
  assert.equal(state.android.pending.version, '1.1.3');
  await assert.rejects(notify('android', '1.1.3', state, { save: async () => assert.fail('no write'), deliver: async () => assert.fail('no resend') }), /requires_review/);
});
test('post-delivery write failure retains pending status', async () => {
  const state = baseline(); let writes = 0, sends = 0;
  await assert.rejects(notify('android', '1.1.3', state, { save: async () => { if (++writes === 2) throw Error('lost acknowledgement'); }, deliver: async () => { sends++; } }));
  assert.equal(sends, 1); assert.equal(state.android.pending.version, '1.1.3');
});
test('initialization creates an orphan branch with deployment disabled and does not reset it', async () => {
  const calls = [];
  const client = github({ GITHUB_REPOSITORY: 'owner/app', GITHUB_TOKEN: 'test-only' }, async (url, options) => {
    calls.push({ url, data: JSON.parse(options.body) }); return Response.json({ sha: 'hash' });
  });
  await client.initialize({ android: '1.1.2' });
  assert.deepEqual(calls[0].data.tree.map(x => x.path), ['state.json', 'vercel.json']);
  assert.equal(JSON.parse(calls[0].data.tree[1].content).git.deploymentEnabled, false);
  assert.deepEqual(calls[1].data.parents, []);
  assert.equal(calls[2].data.ref, 'refs/heads/' + STATE_BRANCH);
  assert.equal(JSON.stringify(calls).includes('test-only'), false);
  const exists = github({ GITHUB_REPOSITORY: 'owner/app', GITHUB_TOKEN: 'test-only' }, async url => url.endsWith('/git/refs') ? new Response('', { status: 422 }) : Response.json({ sha: 'hash' }));
  await assert.rejects(exists.initialize({ android: '1.1.2' }), /422/);
});
test('persistent updates use acknowledged SHAs and the dedicated state branch', async () => {
  const calls = [];
  const client = github({ GITHUB_REPOSITORY: 'owner/app', GITHUB_TOKEN: 'test-only' }, async (url, options) => {
    if (options.method === 'GET') return Response.json({ sha: 'initial', encoding: 'base64', content: Buffer.from(JSON.stringify(baseline())).toString('base64') });
    const data = JSON.parse(options.body); calls.push(data);
    assert.equal(data.branch, STATE_BRANCH); return Response.json({ content: { sha: 'saved-' + calls.length } });
  });
  const { state, save } = await client.load();
  await notify('android', '1.1.3', state, { save, deliver: async () => {} });
  assert.deepEqual(calls.map(x => x.sha), ['initial', 'saved-1']);
});
