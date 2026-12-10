const crypto = require('node:crypto');
const auth = require('./teacher-auth-utils');
const { requestStore } = require('../lib/student-content-safety');

const BUCKET = 'student-identity-photos';
const MAX_BYTES = 1024 * 1024;
const bucketChecks = new Map();
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

async function authenticateStudent(body, request = requestStore) {
  const token = body.deviceToken;
  if (typeof token !== 'string' || !token || token.length > 256) throw fail('unauthorized', 401);
  const [validation, rows] = await Promise.all([
    request('POST', 'rpc/validate_student_device', {
      p_student_id: body.studentId,
      p_device_token_hash: crypto.createHash('sha256').update(token).digest('hex'),
      p_client_display_mode: null, p_client_user_agent: null,
    }),
    request('GET', `students?id=eq.${encodeURIComponent(body.studentId)}&is_active=eq.true&select=id,student_category&limit=1`),
  ]);
  if (validation?.valid !== true || !rows?.some(row => row.id === body.studentId)) throw fail('unauthorized', 401);
  return rows[0];
}

function validatePhoto(dataUrl) {
  if (typeof dataUrl !== 'string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl)) throw fail('invalid_photo');
  const bytes = Buffer.from(dataUrl.slice('data:image/jpeg;base64,'.length), 'base64');
  if (bytes.length > MAX_BYTES) throw fail('photo_too_large', 413);
  if (bytes.length < 20 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) throw fail('invalid_photo');
  // Check a JPEG frame, not just the submitted MIME type or file extension.
  let dimensions = false;
  for (let offset = 2; offset + 8 < bytes.length;) {
    if (bytes[offset++] !== 0xff) throw fail('invalid_photo');
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9) break;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) throw fail('invalid_photo');
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      const height = bytes.readUInt16BE(offset + 3), width = bytes.readUInt16BE(offset + 5);
      if (width < 16 || height < 16 || width > 1600 || height > 1600) throw fail('invalid_photo');
      dimensions = true;
    }
    offset += length;
  }
  if (!dimensions) throw fail('invalid_photo');
  return bytes;
}

function createHandler({ request = requestStore, authenticate = body => authenticateStudent(body, request), storage = remoteStorage, required = async id => process.env.STUDENT_IDENTITY_PHOTO_REQUIRED === 'true' && Boolean((await request('GET', `student_identity_photo_requirements?student_id=eq.${encodeURIComponent(id)}&select=student_id&limit=1`))?.length) } = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'method_not_allowed' }); }
    try {
      if (req.headers?.origin && new URL(req.headers.origin).host !== req.headers.host) throw fail('forbidden', 403);
      const body = await readBody(req);
      if (!['status', 'view', 'upload', 'delete', 'admin_view', 'admin_status', 'reminder_status', 'reminder_claim'].includes(body.action)) throw fail('unsupported_action');
      if (body.action === 'admin_status') {
        const session = auth.readSessionToken(auth.readCookie(req, auth.COOKIE_NAME), auth.getConfig().secret);
        if (!session) throw fail('unauthorized', 401);
        if (session.role !== 'admin') throw fail('forbidden', 403);
        const ids = body.studentIds;
        if (!Array.isArray(ids) || ids.length > 250 || ids.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id))) throw fail('invalid_student');
        if (!ids.length) return res.status(200).json({ ok: true, statuses: [] });
        const filter = `in.(${[...new Set(ids)].join(',')})`;
        const students = await request('GET', `students?id=${filter}&is_active=eq.true&student_category=eq.offline&select=id,student_category&limit=250`);
        const active = students.filter(student => ids.includes(student.id) && student.student_category === 'offline');
        if (!active.length) return res.status(200).json({ ok: true, statuses: [] });
        const [registered, requirements] = await Promise.all([
          storage('admin_status'),
          request('GET', `student_identity_photo_requirements?student_id=${filter}&select=student_id&limit=250`),
        ]);
        const registeredIds = new Set(registered), requiredIds = new Set(requirements.map(row => row.student_id));
        return res.status(200).json({ ok: true, statuses: active.map(student => ({ studentId: student.id, registered: registeredIds.has(student.id), required: requiredIds.has(student.id) })) });
      }
      if (typeof body.studentId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(body.studentId)) throw fail('invalid_student');
      if (body.action === 'admin_view') {
        const session = auth.readSessionToken(auth.readCookie(req, auth.COOKIE_NAME), auth.getConfig().secret);
        if (!session) throw fail('unauthorized', 401);
        // A teacher with students.read or wildcard permission still cannot view these photos.
        if (session.role !== 'admin') throw fail('forbidden', 403);
        const rows = await request('GET', `students?id=eq.${encodeURIComponent(body.studentId)}&is_active=eq.true&select=id,student_category&limit=1`);
        if (!rows?.some(row => row.id === body.studentId && row.student_category === 'offline')) throw fail('student_not_found', 404);
      } else {
        const student = await authenticate(body);
        if (!student) throw fail('unauthorized', 401);
        if (student.student_category !== 'offline') throw fail('forbidden', 403);
      }
      const photoRequired = ['admin_view', 'upload'].includes(body.action) ? false : await required(body.studentId);
      if (['reminder_status', 'reminder_claim'].includes(body.action)) {
        if (!photoRequired) return res.status(200).json(body.action === 'reminder_claim' ? { ok: true, showReminder: false } : { ok: true, required: false, reminderDue: false });
        const registered = Boolean(await storage('status', body.studentId));
        if (registered) return res.status(200).json(body.action === 'reminder_claim' ? { ok: true, showReminder: false } : { ok: true, required: true, registered: true, reminderDue: false });
        const [requirements, attendance] = await Promise.all([
          request('GET', `student_identity_photo_requirements?student_id=eq.${body.studentId}&select=reminder_shown_at&limit=1`),
          request('GET', `attendance_checks?student_id=eq.${body.studentId}&status=in.(present,pre_arrival_verified)&select=id&order=created_at.asc&limit=1`),
        ]);
        const due = Boolean(requirements?.length && !requirements[0].reminder_shown_at && attendance?.length);
        if (body.action === 'reminder_claim') {
          const claimed = due ? await request('PATCH', `student_identity_photo_requirements?student_id=eq.${body.studentId}&reminder_shown_at=is.null`, { reminder_shown_at: new Date().toISOString() }, { Prefer: 'return=representation' }) : [];
          return res.status(200).json({ ok: true, showReminder: Boolean(claimed?.length) });
        }
        return res.status(200).json({ ok: true, required: true, registered: false, reminderDue: due });
      }
      if (body.action === 'upload') {
        const bytes = validatePhoto(body.dataUrl);
        await storage('upload', body.studentId, bytes);
        return res.status(200).json({ ok: true, registered: true });
      }
      if (body.action === 'delete') {
        if (photoRequired) throw fail('identity_photo_required', 409);
        await storage('delete', body.studentId);
        return res.status(200).json({ ok: true, registered: false });
      }
      const photo = await storage(body.action, body.studentId);
      // Student status responses must never contain photo bytes, paths or URLs.
      return res.status(200).json({ ok: true, registered: Boolean(photo), ...(photoRequired ? { required: true } : {}), ...(['view', 'admin_view'].includes(body.action) && photo ? { dataUrl: `data:image/jpeg;base64,${photo.toString('base64')}` } : {}) });
    } catch (error) {
      return res.status(error.status || 503).json({ ok: false, error: error.status ? error.message : 'photo_unavailable' });
    }
  };
}

async function remoteStorage(action, studentId, bytes) {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw fail('photo_unavailable', 503);
  const send = async (route, options = {}, allowMissingObject = false) => {
    const response = await fetch(`${url.replace(/\/$/, '')}/storage/v1/${route}`, {
      ...options, signal: AbortSignal.timeout(15000),
      headers: { apikey: key, Authorization: `Bearer ${key}`, ...options.headers },
    });
    if (!response.ok) {
      if (allowMissingObject && [400, 404].includes(response.status)) {
        const error = await response.json().catch(() => ({}));
        if (error.code === 'NoSuchKey' || (String(error.statusCode) === '404' && error.message === 'Object not found')) return null;
      }
      throw fail('photo_unavailable', 503);
    }
    return response;
  };
  // Fail closed if the dedicated bucket has accidentally been made public.
  // Share only a currently running check in this instance. Never cache a result:
  // the next operation must detect a bucket changed to public immediately.
  const checkKey = url + ':' + crypto.createHash('sha256').update(key).digest('hex');
  let check = bucketChecks.get(checkKey);
  if (!check) {
    check = (async () => {
      const bucket = await (await send(`bucket/${BUCKET}`)).json();
      if (bucket.public !== false) throw fail('photo_unavailable', 503);
    })().finally(() => bucketChecks.delete(checkKey));
    bucketChecks.set(checkKey, check);
  }
  await check;
  if (action === 'admin_status') {
    const ids = [];
    for (let offset = 0; offset < 100000; offset += 1000) {
      const rows = await (await send(`object/list/${BUCKET}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: '', limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }) })).json();
      ids.push(...rows.filter(row => row.id === null && /^[A-Za-z0-9_-]{1,64}$/.test(row.name)).map(row => row.name));
      if (rows.length < 1000) return ids;
    }
    throw fail('photo_unavailable', 503);
  }
  const object = `${studentId}/photo.jpg`;
  if (action === 'upload') {
    await send(`object/${BUCKET}/${object}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'true', 'Cache-Control': 'no-store' }, body: bytes });
    return;
  }
  if (action === 'delete') {
    await send(`object/${BUCKET}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [object] }) });
    return;
  }
  if (action === 'status') {
    const rows = await (await send(`object/list/${BUCKET}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: `${studentId}/`, limit: 2, search: 'photo.jpg' }) })).json();
    return rows.some(row => row.name === 'photo.jpg');
  }
  const response = await send(`object/authenticated/${BUCKET}/${object}`, {}, true);
  if (!response) return null;
  return Buffer.from(await response.arrayBuffer());
}

async function readBody(req) {
  const limit = Math.ceil(MAX_BYTES * 4 / 3) + 4096;
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    if (Buffer.byteLength(JSON.stringify(req.body)) > limit) throw fail('photo_too_large', 413);
    return req.body;
  }
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk); length += buffer.length;
    if (length > limit) throw fail('photo_too_large', 413);
    chunks.push(buffer);
  }
  try { const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!body || Array.isArray(body) || typeof body !== 'object') throw Error(); return body; }
  catch { throw fail('invalid_request'); }
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports._private = { validatePhoto, remoteStorage, authenticateStudent };
