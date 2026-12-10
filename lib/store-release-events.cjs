'use strict';
const crypto = require('node:crypto');
const TABLE = 'store_release_notifications';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fail = (code, status = 503) => { throw Object.assign(new Error(code), { status }); };

async function rawBody(req, max = 65536) {
  // Do not reserialize req.body: the signature covers the original UTF-8 bytes.
  const parts = []; let bytes = 0;
  if (Number(req.headers?.['content-length']) > max) fail('request_too_large', 413);
  for await (const part of req) {
    const buffer = Buffer.isBuffer(part) ? part : Buffer.from(part);
    bytes += buffer.length;
    if (bytes > max) fail('request_too_large', 413);
    parts.push(buffer);
  }
  return Buffer.concat(parts);
}

function authenticate(raw, signature, secret) {
  if (typeof secret !== 'string' || secret.length < 32) fail('events_not_configured');
  if (typeof signature !== 'string' || !/^hmacsha256=[0-9a-f]{64}$/i.test(signature)) fail('invalid_signature', 401);
  const expected = crypto.createHmac('sha256', secret).update(raw).digest();
  if (!crypto.timingSafeEqual(expected, Buffer.from(signature.slice(11), 'hex'))) fail('invalid_signature', 401);
}

function releaseFrom(body, now = Date.now()) {
  const data = body?.data;
  if (data?.type !== 'appStoreVersionAppVersionStateUpdated') return null;
  if (!['READY_FOR_DISTRIBUTION', 'READY_FOR_SALE'].includes(data.attributes?.newValue)) return null;
  const instance = data.relationships?.instance?.data;
  if (instance?.type !== 'appStoreVersions' || !UUID.test(instance.id || '') || !UUID.test(data.id || '')) fail('invalid_event', 400);
  const at = Date.parse(data.attributes.timestamp);
  if (!Number.isFinite(at) || at > now + 300000) fail('invalid_event', 400);
  // Historical replays should not announce an old release as newly public.
  if (at < now - 30 * 86400000) return null;
  return { key: `apple:${instance.id.toLowerCase()}`, versionId: instance.id, eventId: data.id, at: new Date(at).toISOString() };
}

function validateWebhook(value) {
  let url; try { url = new URL(value); } catch { fail('slack_not_configured'); }
  if (url.protocol !== 'https:' || url.hostname !== 'hooks.slack.com' || url.port || url.username || url.password
    || url.search || url.hash || !/^\/services\/[\w-]+\/[\w-]+\/[\w-]+$/.test(url.pathname)) fail('slack_not_configured');
  return url.href;
}

async function publicVersion(event, fetcher) {
  try {
    const response = await fetcher('https://itunes.apple.com/lookup?id=6827374000&country=kr', {
      signal: AbortSignal.timeout(4000), redirect: 'error', cache: 'no-store',
    });
    if (!response.ok) return null;
    const app = (await response.json()).results?.find(item => item.trackId === 6827374000 && item.wrapperType === 'software');
    // Apple may signal release before the public lookup cache has caught up.
    if (!/^\d+(?:\.\d+){1,3}$/.test(app?.version || '')
      || !(Date.parse(app.currentVersionReleaseDate) >= Date.parse(event.at) - 300000)) return null;
    return app.version;
  } catch { return null; }
}

function messageFor(event, version) {
  const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'medium', hour12: false }).format(new Date(event.at));
  const lines = ['🚀 론박스터디 App Store 공개', '플랫폼: iPhone · iPad', ...(version ? [`버전: ${version}`] : []), 'Apple에서 새 버전의 출시 상태 변경을 알렸습니다.', `발생 시각: ${time} (한국시간)`];
  const text = lines.join('\n'), url = 'https://apps.apple.com/kr/app/id6827374000';
  return { text: `${text}\n${url}`, blocks: [
    { type: 'section', text: { type: 'plain_text', text, emoji: true } },
    { type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: 'App Store에서 확인' }, url }] },
  ], unfurl_links: false, unfurl_media: false };
}

async function deliver(event, { read, webhook, fetcher = fetch }) {
  const url = validateWebhook(webhook);
  const inserted = await read('POST', TABLE + '?on_conflict=release_key', {
    release_key: event.key, provider: 'apple', store_version_id: event.versionId,
    event_id: event.eventId, event_at: event.at, delivery_state: 'reserved',
  }, { Prefer: 'resolution=ignore-duplicates,return=representation' });
  if (!Array.isArray(inserted)) fail('notification_store_unavailable');
  if (inserted.length === 0) {
    const previous = await read('GET', TABLE + '?select=delivery_state&release_key=eq.' + encodeURIComponent(event.key) + '&limit=1');
    if (['sent', 'baseline'].includes(previous?.[0]?.delivery_state)) return 'duplicate';
    // A prior request may have reached Slack before its response was lost.
    // Keep retry failures visible for manual reconciliation; never blindly resend.
    fail('delivery_requires_review');
  }
  try {
    const version = await publicVersion(event, fetcher);
    const response = await fetcher(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(messageFor(event, version)), redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok || (await response.text()).trim() !== 'ok') fail('delivery_unconfirmed');
    const updated = await read('PATCH', TABLE + '?release_key=eq.' + encodeURIComponent(event.key) + '&delivery_state=eq.reserved', {
      delivery_state: 'sent', notified_at: new Date().toISOString(),
    }, { Prefer: 'return=representation' });
    if (!Array.isArray(updated) || updated.length !== 1) fail('delivery_unconfirmed');
    return 'sent';
  } catch {
    await read('PATCH', TABLE + '?release_key=eq.' + encodeURIComponent(event.key) + '&delivery_state=eq.reserved',
      { delivery_state: 'uncertain' }, { Prefer: 'return=minimal' }).catch(() => {});
    fail('delivery_requires_review');
  }
}

function createHandler({ env = process.env, read = (...args) => require('../api/curriculum')._private.requestSupabase(...args), fetcher = global.fetch, now = Date.now } = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); fail('method_not_allowed', 405); }
      if (env.STORE_RELEASE_EVENTS_ENABLED !== 'true') fail('events_not_configured');
      const raw = await rawBody(req);
      authenticate(raw, req.headers?.['x-apple-signature'], env.APP_STORE_RELEASE_WEBHOOK_SECRET);
      let body; try { body = JSON.parse(raw.toString('utf8')); } catch { fail('invalid_event', 400); }
      const event = releaseFrom(body, now());
      if (!event) return res.status(200).json({ ok: true, result: 'ignored' });
      const result = await deliver(event, { read, webhook: env.SLACK_INTERVIEW_APPLICATION_WEBHOOK_URL, fetcher });
      return res.status(200).json({ ok: true, result });
    } catch (error) {
      const safe = ['method_not_allowed', 'request_too_large', 'events_not_configured', 'invalid_signature', 'invalid_event', 'slack_not_configured', 'delivery_requires_review'];
      return res.status(safe.includes(error.message) ? error.status || 503 : 503).json({ ok: false, error: safe.includes(error.message) ? error.message : 'notification_unavailable' });
    }
  };
}
module.exports = { rawBody, authenticate, releaseFrom, publicVersion, messageFor, deliver, createHandler };
