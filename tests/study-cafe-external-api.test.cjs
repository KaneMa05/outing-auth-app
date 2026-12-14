const assert = require('node:assert/strict');
const { test } = require('node:test');
process.env.SUPABASE_URL = 'https://external-test.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
const handler = require('../api/study-cafe');
const student = { id: '20001', is_active: true, student_category: 'lecture', name: 'Test' };
const visitId = '11111111-1111-4111-8111-111111111111';

async function invoke(body, { category = 'lecture', valid = true, result = { ok: true } } = {}) {
  const rpcs = [];
  const reply = (payload, status = 200) => ({ ok: status < 300, status, json: async () => payload, text: async () => JSON.stringify(payload) });
  global.fetch = async (url, options) => {
    if (url.includes('/rpc/validate_student_device')) return reply({ valid, student: { ...student, student_category: category } });
    if (url.includes('/rpc/study_cafe_external_')) { rpcs.push([url.split('/rpc/')[1], JSON.parse(options.body)]); return reply(result); }
    if (url.includes('/students?')) return reply([{ ...student, student_category: category }]);
    return reply([]);
  };
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; } };
  await handler({ method: 'POST', body: { studentId: '20001', deviceToken: 'test-token', ...body } }, res);
  return { code: res.code, body: res.body, rpcs };
}

test('external visits use the signed-in student and bounded input', async () => {
  let r = await invoke({ action: 'external_start' });
  assert.equal(r.code, 200);
  assert.deepEqual(r.rpcs, [['study_cafe_external_start', { p_student_id: '20001' }]]);
  r = await invoke({ action: 'external_finish', visitId, seconds: 1e12 });
  assert.deepEqual(r.rpcs, [['study_cafe_external_finish', { p_student_id: '20001', p_visit_id: visitId, p_seconds: 86400 }]]);
  r = await invoke({ action: 'external_finish', visitId, seconds: 'bad' });
  assert.equal(r.rpcs[0][1].p_seconds, 0);
  r = await invoke({ action: 'external_start' }, { result: { ok: false, error: 'external_limit_reached' } });
  assert.deepEqual([r.code, r.body.error], [409, 'external_limit_reached']);
});

test('invalid visits, other categories and inactive devices never reach the visit functions', async () => {
  const error = console.error; console.error = () => {};
  try {
    for (const [body, options, code] of [
      [{ action: 'external_finish', visitId: 'x' }, {}, 400],
      [{ action: 'external_start' }, { category: 'offline' }, 403],
      [{ action: 'external_start' }, { valid: false }, 403],
    ]) {
      const r = await invoke(body, options);
      assert.equal(r.code, code);
      assert.equal(r.rpcs.length, 0);
    }
  } finally { console.error = error; }
});
