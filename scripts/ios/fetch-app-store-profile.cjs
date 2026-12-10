'use strict';
// Reads the active App Store provisioning profile by name through the App Store Connect API
// and writes it (base64) to $GITHUB_ENV as RONPARK_SIGNING_PROFILE_B64. A profile is not a
// secret; this replaces the stored copy that went stale when Push Notifications was enabled.
const fs = require('node:fs');
const { createPrivateKey, sign } = require('node:crypto');

function token(env = process.env) {
  if (!env.RONPARK_ASC_KEY_ID || !env.RONPARK_ASC_ISSUER_ID || !env.RONPARK_ASC_PRIVATE_KEY_B64) throw Error('App Store Connect credentials unavailable');
  const now = Math.floor(Date.now() / 1000);
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const input = enc({ alg: 'ES256', kid: env.RONPARK_ASC_KEY_ID, typ: 'JWT' }) + '.' + enc({ iss: env.RONPARK_ASC_ISSUER_ID, iat: now, exp: now + 180, aud: 'appstoreconnect-v1' });
  return input + '.' + sign('sha256', Buffer.from(input), { key: createPrivateKey(Buffer.from(env.RONPARK_ASC_PRIVATE_KEY_B64, 'base64')), dsaEncoding: 'ieee-p1363' }).toString('base64url');
}

function pickProfile(result, name) {
  const matches = (result.data || []).filter((p) => p.attributes?.name === name && p.attributes?.profileState === 'ACTIVE' && p.attributes?.profileType === 'IOS_APP_STORE');
  if (matches.length !== 1) throw Error(`Expected one active App Store profile named "${name}", found ${matches.length}`);
  const content = matches[0].attributes.profileContent;
  const raw = Buffer.from(content || '', 'base64');
  if (!raw.length) throw Error('Profile content is empty');
  const text = raw.toString('latin1');
  if (!text.includes('<key>aps-environment</key>')) throw Error('Profile does not include Push Notifications (aps-environment)');
  if (!text.includes('com.ronpark.study')) throw Error('Profile is not for com.ronpark.study');
  return content;
}

async function main({ fetchImpl = fetch, env = process.env } = {}) {
  const name = env.RONPARK_PROFILE_NAME;
  if (!name) throw Error('RONPARK_PROFILE_NAME is required');
  const url = new URL('/v1/profiles', 'https://api.appstoreconnect.apple.com');
  url.search = new URLSearchParams({ 'filter[name]': name, limit: '20' });
  const r = await fetchImpl(url, { headers: { Authorization: 'Bearer ' + token(env) }, redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw Error('App Store Connect HTTP ' + r.status);
  const content = pickProfile(await r.json(), name);
  if (!env.GITHUB_ENV) throw Error('GITHUB_ENV is not set');
  fs.appendFileSync(env.GITHUB_ENV, `RONPARK_SIGNING_PROFILE_B64=${content}\n`);
  console.log(`Active profile "${name}" with Push Notifications loaded`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { pickProfile, main };
