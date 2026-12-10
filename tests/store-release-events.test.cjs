'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { authenticate, releaseFrom, publicVersion, messageFor, createHandler } = require('../lib/store-release-events.cjs');
const now = Date.parse('2026-12-03T06:00:00Z'), secret = 'a-long-unique-app-secret-for-tests-only';
const env = { STORE_RELEASE_EVENTS_ENABLED: 'true', APP_STORE_RELEASE_WEBHOOK_SECRET: secret,
  SLACK_INTERVIEW_APPLICATION_WEBHOOK_URL: 'https://hooks.slack.com/services/TTEST/BTEST/test-only' };
const event = (state = 'READY_FOR_DISTRIBUTION') => ({ data: {
  type: 'appStoreVersionAppVersionStateUpdated', id: '10000000-0000-0000-0000-000000000001',
  attributes: { newValue: state, oldValue: 'PROCESSING_FOR_DISTRIBUTION', timestamp: '2026-12-03T05:59:00Z' },
  relationships: { instance: { data: { type: 'appStoreVersions', id: '20000000-0000-0000-0000-000000000002' } } },
} });
const sign = raw => 'hmacsha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
function database() {
  const rows = new Map(), calls = [];
  return { rows, calls, read: async (method, path, body, headers) => {
    calls.push({ method, path, body, headers });
    if (method === 'POST') {
      if (rows.has(body.release_key)) return [];
      rows.set(body.release_key, { ...body }); return [{ ...body }];
    }
    const key = new URLSearchParams(path.split('?')[1]).get('release_key').slice(3), row = rows.get(key);
    if (method === 'GET') return row ? [{ ...row }] : [];
    if (method === 'PATCH' && row?.delivery_state === 'reserved') { Object.assign(row, body); return [{ ...row }]; }
    return [];
  } };
}
async function request(handler, body, { method = 'POST', signature, headers = {} } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body), req = Readable.from([Buffer.from(raw)]);
  req.method = method; req.headers = { 'x-apple-signature': signature ?? sign(raw), ...headers };
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await handler(req, res); return res;
}
const publicApp = (date = '2026-12-03T05:59:00Z') => Response.json({ resultCount: 1, results: [{ trackId: 6827374000, wrapperType: 'software', version: '1.1.4', currentVersionReleaseDate: date }] });

test('authenticates exact raw bytes, including whitespace and Korean characters', () => {
  const raw = Buffer.from('{ "한글": "알림" }\n');
  authenticate(raw, sign(raw), secret);
  assert.throws(() => authenticate(Buffer.from(JSON.stringify(JSON.parse(raw))), sign(raw), secret), /invalid_signature/);
  for (const bad of [undefined, 'bad', 'hmacsha256=' + '0'.repeat(64)]) assert.throws(() => authenticate(raw, bad, secret));
  assert.throws(() => authenticate(raw, sign(raw), 'short'), /not_configured/);
});

test('only released app versions normalize; review, TestFlight, pings and stale events stay silent', () => {
  assert.equal(releaseFrom(event(), now).versionId, event().data.relationships.instance.data.id);
  assert.ok(releaseFrom(event('READY_FOR_SALE'), now));
  for (const state of ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_DEVELOPER_RELEASE', 'PROCESSING_FOR_DISTRIBUTION', 'REJECTED']) assert.equal(releaseFrom(event(state), now), null);
  assert.equal(releaseFrom({ data: { type: 'webhookPings' } }, now), null);
  const stale = event(); stale.data.attributes.timestamp = '2026-10-01T00:00:00Z';
  assert.equal(releaseFrom(stale, now), null);
  const future = event(); future.data.attributes.timestamp = '2026-12-04T00:00:00Z';
  assert.throws(() => releaseFrom(future, now), /invalid_event/);
});

test('publication messages contain no private identifiers and omit a stale public version', async () => {
  const normalized = releaseFrom(event(), now);
  assert.equal(await publicVersion(normalized, async () => publicApp()), '1.1.4');
  assert.equal(await publicVersion(normalized, async () => publicApp('2026-12-01T00:00:00Z')), null);
  assert.equal(await publicVersion(normalized, async () => { throw new Error('offline'); }), null);
  const message = messageFor(normalized, '1.1.4');
  assert.match(message.text, /버전: 1.1.4/);
  assert.match(message.text, /한국시간/);
  assert.ok(!message.text.includes(normalized.versionId));
  assert.match(message.blocks[1].elements[0].url, /6827374000/);
});

test('disabled receiver, method errors and invalid signatures cause no database or Slack work', async () => {
  const options = { read: async () => assert.fail('no DB'), fetcher: async () => assert.fail('no HTTP'), now: () => now };
  assert.equal((await request(createHandler({ ...options, env: {} }), event())).code, 503);
  const handler = createHandler({ ...options, env });
  assert.equal((await request(handler, event(), { method: 'GET' })).code, 405);
  assert.equal((await request(handler, event(), { signature: 'invalid' })).code, 401);
  assert.equal((await request(handler, '{bad json')).code, 400);
  assert.equal((await request(handler, '{}', { headers: { 'content-length': 70000 } })).code, 413);
  assert.equal((await request(handler, 'x'.repeat(65537))).code, 413);
  assert.equal((await request(handler, event('IN_REVIEW'))).body.result, 'ignored');
});

test('successful release goes to existing webhook once despite duplicate or new event IDs', async () => {
  const db = database(); let slack = 0;
  const handler = createHandler({ env, read: db.read, now: () => now, fetcher: async (url, options) => {
    if (url.startsWith('https://itunes.apple.com/')) return publicApp();
    slack++; assert.equal(url, env.SLACK_INTERVIEW_APPLICATION_WEBHOOK_URL);
    assert.equal(options.redirect, 'error');
    assert.ok(!Object.hasOwn(JSON.parse(options.body), 'channel'));
    return new Response('ok');
  } });
  assert.equal((await request(handler, event())).body.result, 'sent');
  assert.equal((await request(handler, event())).body.result, 'duplicate');
  const duplicate = event(); duplicate.data.id = '30000000-0000-0000-0000-000000000003';
  assert.equal((await request(handler, duplicate)).body.result, 'duplicate');
  assert.equal(slack, 1);
  assert.equal([...db.rows.values()][0].delivery_state, 'sent');
});

test('unconfirmed delivery is retained for review and never blindly resent', async () => {
  const db = database(); let slack = 0;
  const handler = createHandler({ env, read: db.read, now: () => now, fetcher: async url => {
    if (url.startsWith('https://itunes.apple.com/')) return publicApp();
    slack++; throw new Error('timeout after Slack may have accepted');
  } });
  assert.equal((await request(handler, event())).body.error, 'delivery_requires_review');
  assert.equal([...db.rows.values()][0].delivery_state, 'uncertain');
  assert.equal((await request(handler, event())).code, 503);
  assert.equal(slack, 1);
});

test('already-public baseline versions do not produce a false new-release announcement', async () => {
  const db = database();
  db.rows.set(releaseFrom(event(), now).key, { delivery_state: 'baseline' });
  const handler = createHandler({ env, read: db.read, now: () => now, fetcher: async () => assert.fail('must not announce baseline') });
  assert.equal((await request(handler, event())).body.result, 'duplicate');
});

test('database failure prevents delivery; unavailable public lookup still allows the signed release event', async () => {
  const failing = createHandler({ env, now: () => now, read: async () => { throw new Error('store offline'); }, fetcher: async () => assert.fail('must not send') });
  assert.equal((await request(failing, event())).code, 503);
  const db = database(); let message;
  const handler = createHandler({ env, read: db.read, now: () => now, fetcher: async (url, options) => {
    if (url.startsWith('https://itunes.apple.com/')) throw new Error('lookup offline');
    message = JSON.parse(options.body); return new Response('ok');
  } });
  assert.equal((await request(handler, event())).body.result, 'sent');
  assert.ok(!message.text.includes('버전:'));
});

test('invalid configured Slack destination causes no write or outbound request', async () => {
  const handler = createHandler({ env: { ...env, SLACK_INTERVIEW_APPLICATION_WEBHOOK_URL: 'https://evil.example/webhook' }, now: () => now,
    read: async () => assert.fail('no DB'), fetcher: async () => assert.fail('no HTTP') });
  assert.equal((await request(handler, event())).body.error, 'slack_not_configured');
});

test('a concurrent duplicate cannot send while the first request is reserved', async () => {
  const db = database(); let entered, resume;
  const enteredSlack = new Promise(resolve => { entered = resolve; }), resumeSlack = new Promise(resolve => { resume = resolve; });
  const handler = createHandler({ env, read: db.read, now: () => now, fetcher: async url => {
    if (url.startsWith('https://itunes.apple.com/')) return publicApp();
    entered(); await resumeSlack; return new Response('ok');
  } });
  const first = request(handler, event()); await enteredSlack;
  const second = await request(handler, event());
  assert.equal(second.body.error, 'delivery_requires_review');
  resume(); assert.equal((await first).body.result, 'sent');
  assert.equal((await request(handler, event())).body.result, 'duplicate');
});

test('failed final acknowledgement save preserves review state after exactly one Slack attempt', async () => {
  const db = database(); let sent = 0;
  const handler = createHandler({ env, now: () => now, read: async (method, path, body, headers) => {
    if (method === 'PATCH' && body.delivery_state === 'sent') throw new Error('lost update');
    return db.read(method, path, body, headers);
  }, fetcher: async url => {
    if (url.startsWith('https://itunes.apple.com/')) return publicApp();
    sent++; return new Response('ok');
  } });
  assert.equal((await request(handler, event())).code, 503);
  assert.equal((await request(handler, event())).code, 503);
  assert.equal(sent, 1);
  assert.equal([...db.rows.values()][0].delivery_state, 'uncertain');
});
