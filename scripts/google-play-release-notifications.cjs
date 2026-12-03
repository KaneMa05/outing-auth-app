// Standalone operations job. Never imported by student APIs or native builds.
const APPS = { android: { name: 'Android · Google Play', lookup: 'https://play.google.com/store/apps/details?id=com.ronpark.study&hl=ko&gl=KR', store: 'https://play.google.com/store/apps/details?id=com.ronpark.study' } };
const STATE_BRANCH = 'codex/google-play-release-notification-state';
const VERSION = /^\d{1,6}(?:\.\d{1,6}){1,3}$/;

function version(value) {
  if (typeof value !== 'string' || !VERSION.test(value)) throw new Error('invalid_public_version');
  return value;
}

function newer(candidate, previous) {
  const a = version(candidate).split('.').map(Number), b = version(previous).split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

function parseGoogle(body) {
  // Read the target app's detail record, never recommendations or arbitrary version strings.
  // Google does not document this HTML schema: a changed/missing field must fail closed.
  const canonical = body.match(/<link\b[^>]*rel="canonical"[^>]*href="([^"]+)"/i)?.[1];
  const canonicalUrl = canonical && new URL(canonical.replace(/&amp;/g, '&'));
  if (!canonicalUrl || canonicalUrl.origin !== 'https://play.google.com'
    || canonicalUrl.pathname !== '/store/apps/details'
    || canonicalUrl.searchParams.get('id') !== 'com.ronpark.study') throw new Error('google_app_not_found');
  const script = body.match(/AF_initDataCallback\(\{key: 'ds:5', hash: '[^']*', data:([\s\S]*?), sideChannel: \{\}\}\);/);
  if (!script) throw new Error('google_metadata_changed');
  const data = JSON.parse(script[1]);
  const versions = [];
  function visit(item) {
    if (!item || typeof item !== 'object') return;
    if (!Array.isArray(item) && Object.hasOwn(item, '141')) {
      const value = item['141']?.[0]?.[0]?.[0];
      if (typeof value === 'string') versions.push(value);
    }
    for (const value of Object.values(item)) visit(value);
  }
  visit(data);
  if (versions.length !== 1) throw new Error('google_metadata_changed');
  return version(versions[0]);
}

async function observe(platform, fetcher = fetch) {
  const response = await fetcher(APPS[platform].lookup, {
    signal: AbortSignal.timeout(15000), redirect: 'error', cache: 'no-store',
  });
  if (!response.ok) throw new Error('public_store_unavailable');
  const body = await response.text();
  return parseGoogle(body);
}

function webhookUrl(value) {
  const url = new URL(String(value || '').trim());
  if (url.protocol !== 'https:' || url.hostname !== 'hooks.slack.com' || url.port
    || url.username || url.password || url.search || url.hash
    || !/^\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(url.pathname)) {
    throw new Error('invalid_slack_webhook');
  }
  return url.href;
}

function payload(platform, publicVersion, now = new Date()) {
  const time = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'medium', hour12: false,
  }).format(now);
  const text = `🚀 론박스터디 새 버전 공개\n${APPS[platform].name}\n버전: ${version(publicVersion)}\n한국 스토어에서 공개 확인\n확인 시각: ${time} (한국시간)`;
  return {
    text: `${text}\n${APPS[platform].store}`,
    blocks: [
      { type: 'section', text: { type: 'plain_text', text, emoji: true } },
      { type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: '스토어에서 확인' }, url: APPS[platform].store }] },
    ],
    unfurl_links: false, unfurl_media: false,
  };
}

async function send(webhook, message, fetcher = fetch) {
  const response = await fetcher(webhookUrl(webhook), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(message),
    signal: AbortSignal.timeout(10000), redirect: 'error',
  });
  if (!response.ok || (await response.text()).trim() !== 'ok') throw new Error('slack_delivery_unconfirmed');
}

function validateState(state) {
  if (state?.schema !== 1) throw new Error('invalid_notification_state');
  for (const platform of Object.keys(APPS)) {
    version(state[platform]?.version);
    if (state[platform].pending !== null) version(state[platform]?.pending?.version);
  }
  return state;
}

async function notify(platform, candidate, state, { save, deliver, now = () => new Date().toISOString() }) {
  validateState(state);
  if (state[platform].pending) throw new Error('pending_delivery_requires_review');
  if (!newer(candidate, state[platform].version)) return false;
  // Persist intent before delivery. An ambiguous timeout is reviewed instead of blindly resent.
  const pending = structuredClone(state);
  pending[platform].pending = { version: candidate, startedAt: now() };
  await save(pending);
  Object.assign(state, pending);
  await deliver(payload(platform, candidate));
  const completed = structuredClone(state);
  completed[platform] = { version: candidate, pending: null, notifiedAt: now() };
  await save(completed);
  Object.assign(state, completed);
  return true;
}

function github(env, fetcher = fetch) {
  const repository = env.GITHUB_REPOSITORY;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository || '') || !env.GITHUB_TOKEN) throw new Error('github_configuration_missing');
  const root = `https://api.github.com/repos/${repository}`;
  async function request(path, method = 'GET', body) {
    const response = await fetcher(root + path, {
      method, headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000), redirect: 'error',
    });
    if (!response.ok) throw new Error(`github_request_failed_${response.status}`);
    return response.json();
  }
  return {
    async load() {
      const file = await request(`/contents/state.json?ref=${encodeURIComponent(STATE_BRANCH)}`);
      if (file.encoding !== 'base64' || !file.sha) throw new Error('invalid_github_state_file');
      let sha = file.sha;
      const state = validateState(JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')));
      return { state, async save(next) {
        validateState(next);
        const result = await request('/contents/state.json', 'PUT', {
          branch: STATE_BRANCH, sha, message: 'Record store release notification state',
          content: Buffer.from(JSON.stringify(next, null, 2) + '\n').toString('base64'),
        });
        if (!result.content?.sha) throw new Error('github_state_save_unconfirmed');
        sha = result.content.sha;
      } };
    },
    async initialize(versions) {
      const state = { schema: 1, ...Object.fromEntries(Object.entries(versions).map(([platform, value]) => [platform, { version: version(value), pending: null }])) };
      validateState(state);
      // Orphan branch contains only state + deployment-disabled config, no application code.
      const tree = await request('/git/trees', 'POST', { tree: [
        { path: 'state.json', mode: '100644', type: 'blob', content: JSON.stringify(state, null, 2) + '\n' },
        { path: 'vercel.json', mode: '100644', type: 'blob', content: '{"git":{"deploymentEnabled":false}}\n' },
      ] });
      const commit = await request('/git/commits', 'POST', { message: 'Initialize store notification baseline', tree: tree.sha, parents: [] });
      // Creating an existing ref fails; never overwrite or reset notification history.
      await request('/git/refs', 'POST', { ref: `refs/heads/${STATE_BRANCH}`, sha: commit.sha });
    },
  };
}

async function main(args = process.argv.slice(2), env = process.env) {
  const mode = args[0] || '--check';
  if (args.length > 1 || !['--check', '--initialize', '--send', '--test'].includes(mode)) throw new Error('invalid_mode');
  // Check mode never reads a webhook, writes state or sends messages.
  if (mode !== '--check') webhookUrl(env.SLACK_INTERVIEW_APPLICATION_WEBHOOK_URL);
  const results = await Promise.allSettled(Object.keys(APPS).map(platform => observe(platform)));
  const versions = {}, failures = [];
  Object.keys(APPS).forEach((platform, index) => {
    const result = results[index];
    if (result.status === 'fulfilled') {
      versions[platform] = result.value;
      console.log(`${platform}: public version ${result.value}`);
    } else {
      failures.push(`${platform}: public store check failed`);
    }
  });
  if (mode === '--initialize') {
    if (failures.length) throw new Error('baseline_requires_public_version');
    await github(env).initialize(versions);
    console.log('Baseline initialized. No Slack messages sent.');
  } else if (mode === '--test') {
    if (failures.length) throw new Error('test_requires_public_version');
    await send(env.SLACK_INTERVIEW_APPLICATION_WEBHOOK_URL, {
      text: `🔔 Google Play 공개 알림 연결 테스트 · 실제 새 출시 알림 아님\n수신 채널: 면접반-앱\n현재 한국 공개 버전: Android ${versions.android}\n새 버전 공개 확인 시 이 채널에 알립니다.\n확인 표식: google-play-release-${env.GITHUB_RUN_ID || 'local'}`,
      unfurl_links: false, unfurl_media: false,
    });
    console.log('Slack acknowledged the connection test.');
  } else if (mode === '--send') {
    const { state, save } = await github(env).load();
    for (const [platform, value] of Object.entries(versions)) {
      try {
        const delivered = await notify(platform, value, state, { save, deliver: message => send(env.SLACK_INTERVIEW_APPLICATION_WEBHOOK_URL, message) });
        console.log(`${platform}: ${delivered ? 'notification acknowledged' : 'unchanged'}`);
      } catch {
        failures.push(`${platform}: notification failed; inspect persistent state before retrying`);
      }
    }
  }
  if (failures.length) throw new Error(failures.join('; '));
}

if (require.main === module) main().catch(error => {
  // Never print fetch errors, response bodies, tokens or webhook addresses.
  const safe = /^(invalid_mode|baseline_requires_public_version|test_requires_public_version|github_configuration_missing|github_request_failed_\d{3}|invalid_github_state_file|invalid_notification_state|github_state_save_unconfirmed)$/.test(error.message);
  console.error(safe ? error.message : 'Store release monitor failed. Check public store availability, configuration and pending notification state.');
  process.exitCode = 1;
});

module.exports = { APPS, STATE_BRANCH, newer, parseGoogle, observe, webhookUrl, payload, send, validateState, notify, github };
