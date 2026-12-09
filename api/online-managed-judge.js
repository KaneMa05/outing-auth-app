'use strict';
const { timingSafeEqual } = require('node:crypto');

function authorized(req, secret) {
  if (typeof secret !== 'string' || secret.length < 32) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(typeof req.headers?.authorization === 'string' ? req.headers.authorization : '');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
function createHandler(deps = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).json({ ok: false, error: 'method_not_allowed' });
    }
    if (!authorized(req, deps.secret ?? process.env.CRON_SECRET)) return res.status(401).json({ ok: false, error: 'unauthorized' });
    try {
      const service = deps.service || require('./online-managed.js')._private.createService();
      return res.status(200).json(await service.judgeAll());
    } catch (error) {
      // 응답은 일반화하고, 원인은 Vercel 로그에만 남긴다(학생 정보·DB 상세는 남기지 않는다).
      console.error('online_managed_judge_failed', error?.status || '', String(error?.message || 'unknown').slice(0, 120));
      return res.status(503).json({ ok: false, error: 'online_managed_unavailable' });
    }
  };
}
module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.authorized = authorized;
