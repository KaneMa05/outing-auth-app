// Local HTTP simulation only. No production URLs, credentials or student photos.
// Exercises the real handler, validation, REST client and Storage client. These
// timings measure this machine + mocked upstream, not Supabase capacity.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { createHandler, _private } = require('../api/student-identity-photo');
const { requestStore } = require('../lib/student-content-safety');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function read(req) { const chunks = []; for await (const chunk of req) chunks.push(chunk); return Buffer.concat(chunks); }
async function listen(server) { await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); return `http://127.0.0.1:${server.address().port}`; }
async function close(server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
const json = (res, value, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
function paddedPhoto(size) {
  const photo = fs.readFileSync('tests/fixtures/student-identity-photo-demo.jpg');
  const comments = []; let remaining = size - photo.length;
  while (remaining > 0) {
    const length = Math.min(remaining, 65537);
    assert(length >= 4);
    const comment = Buffer.alloc(length, 0x31);
    comment[0] = 0xff; comment[1] = 0xfe; comment.writeUInt16BE(length - 2, 2);
    comments.push(comment); remaining -= length;
  }
  return Buffer.concat([photo.subarray(0, 2), ...comments, photo.subarray(2)]);
}

test('50/100/200 simultaneous photo uploads remain isolated and preserve parallel attendance reads (local mock)', async () => {
  const previous = Object.fromEntries(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'STUDENT_IDENTITY_PHOTO_REQUIRED'].map(key => [key, process.env[key]]));
  let counters, saved = new Map();
  const upstream = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const bytes = await read(req);
      await delay(url.pathname.startsWith('/storage/') ? 25 : 10);
      if (url.pathname === '/rest/v1/rpc/validate_student_device') {
        counters.deviceValidations++;
        const body = JSON.parse(bytes);
        const valid = body.p_device_token_hash === crypto.createHash('sha256').update('local-token-' + body.p_student_id).digest('hex');
        return json(res, { valid });
      }
      if (url.pathname === '/rest/v1/students') {
        counters.studentReads++;
        return json(res, [{ id: url.searchParams.get('id').slice(3), student_category: 'offline' }]);
      }
      if (url.pathname === '/rest/v1/attendance_checks') {
        counters.attendanceReads++;
        return json(res, [{ id: 'local-arrival' }]);
      }
      if (url.pathname === '/storage/v1/bucket/student-identity-photos') {
        counters.bucketChecks++;
        return json(res, { public: false });
      }
      const object = /^\/storage\/v1\/object\/student-identity-photos\/([A-Za-z0-9_-]+)\/photo.jpg$/.exec(url.pathname);
      if (object && req.method === 'POST') {
        counters.uploads++; counters.bytes += bytes.length;
        assert.equal(req.headers['x-upsert'], 'true');
        saved.set(object[1], bytes);
        return json(res, { Key: object[1] + '/photo.jpg' });
      }
      counters.unexpected++;
      json(res, { error: 'unexpected_local_route' }, 500);
    } catch (error) { json(res, { error: error.message }, 500); }
  });
  const handler = createHandler();
  const gateway = http.createServer((req, res) => {
    res.status = code => { res.statusCode = code; return res; };
    res.json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
    handler(req, res);
  });
  try {
    process.env.SUPABASE_URL = await listen(upstream);
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'local-simulation-key';
    process.env.STUDENT_IDENTITY_PHOTO_REQUIRED = 'true';
    const base = await listen(gateway), photo = paddedPhoto(200 * 1024);
    const dataUrl = 'data:image/jpeg;base64,' + photo.toString('base64');
    assert.deepEqual(_private.validatePhoto(dataUrl), photo);
    const batches = [];
    for (const concurrency of [50, 100, 200]) {
      counters = { deviceValidations: 0, studentReads: 0, attendanceReads: 0, bucketChecks: 0, uploads: 0, bytes: 0, unexpected: 0 };
      saved = new Map();
      const started = performance.now();
      const uploads = Array.from({ length: concurrency }, async (_, i) => {
        const studentId = 'local-' + i, start = performance.now();
        const response = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'upload', studentId, deviceToken: 'local-token-' + studentId, dataUrl }) });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { ok: true, registered: true });
        return performance.now() - start;
      });
      // Concurrent ordinary REST reads ensure the handler does not synchronously
      // serialize all I/O while photos are uploading.
      const attendance = Array.from({ length: 20 }, async () => {
        const start = performance.now();
        assert.deepEqual(await requestStore('GET', 'attendance_checks?student_id=eq.local-0&select=id&limit=1'), [{ id: 'local-arrival' }]);
        return performance.now() - start;
      });
      const [times, attendanceTimes] = await Promise.all([Promise.all(uploads), Promise.all(attendance)]);
      times.sort((a, b) => a - b);
      assert.equal(saved.size, concurrency);
      for (const bytes of saved.values()) assert.deepEqual(bytes, photo);
      assert.equal(counters.deviceValidations, concurrency);
      assert.equal(counters.studentReads, concurrency);
      assert.equal(counters.uploads, concurrency);
      assert.equal(counters.attendanceReads, 20);
      assert.equal(counters.unexpected, 0);
      const round = value => Math.round(value);
      batches.push({ concurrency, success: concurrency, failed: 0, photoBytes: photo.length, elapsedMs: round(performance.now() - started), uploadP50Ms: round(times[Math.ceil(times.length * 0.5) - 1]), uploadP95Ms: round(times[Math.ceil(times.length * 0.95) - 1]), attendanceMaxMs: round(Math.max(...attendanceTimes)), upstream: { ...counters } });
    }
    const report = { scope: 'LOCAL MOCK ONLY: real API and HTTP clients; artificial REST 10ms / Storage 25ms. Not a production capacity or latency guarantee.', batches };
    fs.mkdirSync('.tmp', { recursive: true });
    fs.writeFileSync('.tmp/student-photo-load-report.json', JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
  } finally {
    await Promise.all([close(gateway), close(upstream)]);
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
