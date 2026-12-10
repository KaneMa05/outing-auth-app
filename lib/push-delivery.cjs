"use strict";

// 학생 알림 한 건 보내기. 구독(student_push_subscriptions 한 줄)의 endpoint로 경로를 고른다.
// - 웹 푸시(홈 화면 웹앱·Android Chrome): 기존 web-push(VAPID) 그대로.
// - iOS 앱(론박스터디): 앱 안 웹 화면에는 웹 푸시가 없어, 앱이 받은 기기 토큰으로 애플 푸시(APNs)에 보낸다.
//   구독 표를 바꾸지 않도록 endpoint를 APNs 주소(https://api.push.apple.com/3/device/<토큰>)로 저장한다.
// 실패하면 web-push처럼 statusCode가 있는 오류를 던진다(404/410이면 호출한 쪽이 구독을 지운다).
const crypto = require("crypto");

const APNS_HOSTS = Object.freeze({ production: "https://api.push.apple.com", sandbox: "https://api.sandbox.push.apple.com" });
const APNS_KEY_P256DH = "apns-native-device-no-key";
const APNS_KEY_AUTH = "apns-native";
const APNS_TOKEN_PATTERN = /^[0-9a-f]{64,200}$/i;

function isWebPushConfigured(env = process.env) {
  return Boolean(env.VAPID_SUBJECT && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

function isApnsConfigured(env = process.env) {
  return Boolean(env.APNS_KEY_ID && env.APNS_TEAM_ID && env.APNS_PRIVATE_KEY && env.APNS_BUNDLE_ID);
}

function apnsDeviceToken(endpoint) {
  const text = String(endpoint || "");
  for (const host of Object.values(APNS_HOSTS)) {
    const prefix = `${host}/3/device/`;
    if (text.startsWith(prefix) && APNS_TOKEN_PATTERN.test(text.slice(prefix.length))) return { host, token: text.slice(prefix.length) };
  }
  return null;
}

// 앱이 보낸 { native: "apns", token }을 구독 표에 넣을 모양으로 바꾼다. 서버가 주소를 정한다.
function apnsSubscription(token, env = process.env) {
  const value = String(token || "").trim().toLowerCase();
  if (!APNS_TOKEN_PATTERN.test(value)) return null;
  const host = env.APNS_ENVIRONMENT === "sandbox" ? APNS_HOSTS.sandbox : APNS_HOSTS.production;
  return { endpoint: `${host}/3/device/${value}`, keys: { p256dh: APNS_KEY_P256DH, auth: APNS_KEY_AUTH } };
}

function base64url(value) {
  return Buffer.from(value).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function createApnsClient({ env = process.env, now = () => Date.now(), transport } = {}) {
  let cached = null;
  function jwt() {
    // 애플은 토큰을 20분~1시간마다 새로 만들기를 권한다.
    if (cached && now() - cached.at < 40 * 60 * 1000) return cached.value;
    const header = base64url(JSON.stringify({ alg: "ES256", kid: String(env.APNS_KEY_ID).trim() }));
    const claims = base64url(JSON.stringify({ iss: String(env.APNS_TEAM_ID).trim(), iat: Math.floor(now() / 1000) }));
    const key = String(env.APNS_PRIVATE_KEY).replace(/\\n/g, "\n").trim();
    const signature = crypto.sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
    cached = { at: now(), value: `${header}.${claims}.${base64url(signature)}` };
    return cached.value;
  }
  async function send(target, payload, { ttlSeconds = 60 * 60 * 24 } = {}) {
    const data = typeof payload === "string" ? JSON.parse(payload) : payload || {};
    const body = JSON.stringify({
      aps: { alert: { title: String(data.title || "알림"), body: String(data.body || "") }, sound: "default" },
      url: typeof data.url === "string" ? data.url : "/#home",
      tag: typeof data.tag === "string" ? data.tag : "",
    });
    const headers = {
      authorization: `bearer ${jwt()}`,
      "apns-topic": String(env.APNS_BUNDLE_ID).trim(),
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": String(Math.floor(now() / 1000) + ttlSeconds),
    };
    if (data.tag) headers["apns-collapse-id"] = String(data.tag).slice(0, 64);
    const response = await (transport || http2Transport)(`${target.host}/3/device/${target.token}`, headers, body);
    if (response.status === 200) return { statusCode: 200 };
    let reason = "";
    try { reason = JSON.parse(response.body || "{}").reason || ""; } catch { reason = ""; }
    // 지워진 앱·다른 앱의 토큰은 다시 보내지 않게 410으로 알린다.
    const gone = response.status === 410 || ["BadDeviceToken", "DeviceTokenNotForTopic", "Unregistered"].includes(reason);
    throw Object.assign(new Error(`apns_${response.status}${reason ? `_${reason}` : ""}`), { statusCode: gone ? 410 : response.status });
  }
  return { send };
}

function http2Transport(url, headers, body) {
  const http2 = require("http2");
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const session = http2.connect(target.origin);
    session.on("error", reject);
    const request = session.request({ ":method": "POST", ":path": target.pathname, "content-type": "application/json", ...headers });
    let status = 0;
    let text = "";
    request.setEncoding("utf8");
    request.setTimeout(10000, () => request.close(http2.constants.NGHTTP2_CANCEL));
    request.on("response", (responseHeaders) => { status = Number(responseHeaders[":status"]) || 0; });
    request.on("data", (chunk) => { text += chunk; });
    request.on("end", () => { session.close(); resolve({ status, body: text }); });
    request.on("error", (error) => { session.close(); reject(error); });
    request.end(body);
  });
}

// 구독 한 줄에 맞춰 보내는 함수. 둘 다 설정되지 않았으면 null.
function createPushDelivery({ env = process.env, webPush, apns } = {}) {
  const web = isWebPushConfigured(env);
  const native = isApnsConfigured(env);
  if (!web && !native) return null;
  let webClient = null;
  if (web) {
    webClient = webPush || require("web-push");
    webClient.setVapidDetails(String(env.VAPID_SUBJECT).trim(), String(env.VAPID_PUBLIC_KEY).trim(), String(env.VAPID_PRIVATE_KEY).trim());
  }
  const apnsClient = native ? (apns || createApnsClient({ env })) : null;
  return async function deliver(subscription, payload, { TTL = 60 * 60 * 24 } = {}) {
    const target = apnsDeviceToken(subscription.endpoint);
    if (target) {
      if (!apnsClient) throw Object.assign(new Error("apns_not_configured"), { statusCode: 0 });
      return apnsClient.send(target, payload, { ttlSeconds: TTL });
    }
    if (!webClient) throw Object.assign(new Error("web_push_not_configured"), { statusCode: 0 });
    return webClient.sendNotification({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, payload, { TTL });
  };
}

module.exports = {
  createPushDelivery,
  createApnsClient,
  apnsSubscription,
  apnsDeviceToken,
  isWebPushConfigured,
  isApnsConfigured,
  APNS_HOSTS,
};
