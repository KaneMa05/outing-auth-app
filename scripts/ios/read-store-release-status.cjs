'use strict';

const { createPrivateKey, sign } = require('node:crypto');

function token() {
  const { RONPARK_ASC_KEY_ID: keyId, RONPARK_ASC_ISSUER_ID: issuer,
    RONPARK_ASC_PRIVATE_KEY_B64: encodedKey } = process.env;
  if (!keyId || !issuer || !encodedKey) throw Error('App Store Connect credential is unavailable');
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'ES256', kid: keyId, typ: 'JWT' });
  const payload = encode({ iss: issuer, iat: now, exp: now + 180, aud: 'appstoreconnect-v1' });
  const unsigned = header + '.' + payload;
  const key = createPrivateKey(Buffer.from(encodedKey, 'base64'));
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return unsigned + '.' + signature.toString('base64url');
}

async function readStatus() {
  const headers = { Authorization: 'Bearer ' + token() };
  const api = async (pathname, params) => {
    const url = new URL(pathname, 'https://api.appstoreconnect.apple.com');
    url.search = new URLSearchParams(params);
    const response = await fetch(url, { headers, method: 'GET', redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Error('App Store Connect ' + pathname + ' HTTP ' + response.status);
    return response.json();
  };
  const appId = '6827374000';
  const [versions, builds] = await Promise.all([
    api('/v1/apps/' + appId + '/appStoreVersions', { 'filter[platform]': 'IOS', include: 'build', limit: '12' }),
    api('/v1/builds', { 'filter[app]': appId, include: 'preReleaseVersion', sort: '-uploadedDate', limit: '15' }),
  ]);
  const buildNumbers = new Map((versions.included || []).map((record) => [record.id, record.attributes.version]));
  const trains = new Map((builds.included || []).map((record) => [record.id, record.attributes.version]));
  console.log(JSON.stringify({
    versions: versions.data.map(({ attributes, relationships }) => ({
      version: attributes.versionString,
      state: attributes.appVersionState || attributes.appStoreState,
      build: buildNumbers.get(relationships?.build?.data?.id),
    })),
    builds: builds.data.map(({ attributes, relationships }) => ({
      version: trains.get(relationships?.preReleaseVersion?.data?.id),
      build: attributes.version,
      state: attributes.processingState,
    })),
  }));
}

readStatus().catch((error) => { console.error(error.message); process.exitCode = 1; });
