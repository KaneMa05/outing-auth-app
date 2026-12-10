"use strict";
// iOS 앱(론박스터디) 알림: 애플 푸시(APNs)로 보내기, 웹 푸시와 나눠 보내기, 앱 기기 등록.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const delivery = require("../lib/push-delivery.cjs");

const TOKEN = "a".repeat(64);
const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const APNS_ENV = {
  APNS_KEY_ID: "KEY1234567",
  APNS_TEAM_ID: "TEAM123456",
  APNS_BUNDLE_ID: "com.ronpark.study",
  // Vercel 환경 변수에 한 줄로 넣은 경우(\n 글자)도 읽는다.
  APNS_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).replace(/\n/g, "\\n"),
};

test("app device tokens become APNs endpoints chosen by the server", () => {
  assert.deepEqual(delivery.apnsSubscription(TOKEN.toUpperCase(), {}), {
    endpoint: `https://api.push.apple.com/3/device/${TOKEN}`,
    keys: { p256dh: "apns-native-device-no-key", auth: "apns-native" },
  });
  assert.equal(delivery.apnsSubscription(TOKEN, { APNS_ENVIRONMENT: "sandbox" }).endpoint, `https://api.sandbox.push.apple.com/3/device/${TOKEN}`);
  for (const bad of ["", "zz".repeat(32), "a".repeat(10), `${TOKEN}/../x`]) assert.equal(delivery.apnsSubscription(bad, {}), null);
  // 기존 구독 표의 제약(https 주소, 키 길이)을 그대로 통과한다.
  const sql = fs.readFileSync("supabase/add-student-push-notifications.sql", "utf8");
  assert.match(sql, /endpoint ~ '\^https:\/\/'/);
  const row = delivery.apnsSubscription(TOKEN, {});
  assert.ok(row.keys.p256dh.length >= 20 && row.keys.auth.length >= 8);
  assert.deepEqual(delivery.apnsDeviceToken(row.endpoint), { host: "https://api.push.apple.com", token: TOKEN });
  assert.equal(delivery.apnsDeviceToken("https://fcm.googleapis.com/fcm/send/abc"), null);
});

test("APNs request is signed with ES256 and carries the alert, link and collapse id", async () => {
  const calls = [];
  let clock = Date.parse("2026-12-10T00:00:00Z");
  const client = delivery.createApnsClient({ env: APNS_ENV, now: () => clock, transport: async (url, headers, body) => { calls.push({ url, headers, body: JSON.parse(body) }); return { status: 200, body: "" }; } });
  await client.send({ host: "https://api.push.apple.com", token: TOKEN }, JSON.stringify({ title: "월간 리포트가 도착했어요", body: "1회차", url: "/#notifications", tag: "online-managed-report-1" }));
  const [call] = calls;
  assert.equal(call.url, `https://api.push.apple.com/3/device/${TOKEN}`);
  assert.deepEqual(call.body, { aps: { alert: { title: "월간 리포트가 도착했어요", body: "1회차" }, sound: "default" }, url: "/#notifications", tag: "online-managed-report-1" });
  assert.equal(call.headers["apns-topic"], "com.ronpark.study");
  assert.equal(call.headers["apns-push-type"], "alert");
  assert.equal(call.headers["apns-collapse-id"], "online-managed-report-1");
  const [header, claims, signature] = call.headers.authorization.replace("bearer ", "").split(".");
  const decode = (part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  assert.deepEqual(decode(header), { alg: "ES256", kid: "KEY1234567" });
  assert.deepEqual(decode(claims), { iss: "TEAM123456", iat: Math.floor(clock / 1000) });
  assert.equal(crypto.verify("sha256", Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")), true);
  // 토큰은 40분 동안 다시 쓰고, 그 뒤에는 새로 만든다.
  clock += 10 * 60 * 1000;
  await client.send({ host: "https://api.push.apple.com", token: TOKEN }, { title: "a", body: "b" });
  assert.equal(calls[1].headers.authorization, call.headers.authorization);
  clock += 40 * 60 * 1000;
  await client.send({ host: "https://api.push.apple.com", token: TOKEN }, { title: "a", body: "b" });
  assert.notEqual(calls[2].headers.authorization, call.headers.authorization);
});

test("removed app tokens are reported as 410 so the subscription is deleted", async () => {
  const replies = [{ status: 410, body: '{"reason":"Unregistered"}' }, { status: 400, body: '{"reason":"BadDeviceToken"}' }, { status: 429, body: '{"reason":"TooManyRequests"}' }];
  const client = delivery.createApnsClient({ env: APNS_ENV, transport: async () => replies.shift() });
  const target = { host: "https://api.push.apple.com", token: TOKEN };
  await assert.rejects(client.send(target, { title: "a" }), (error) => error.statusCode === 410);
  await assert.rejects(client.send(target, { title: "a" }), (error) => error.statusCode === 410);
  await assert.rejects(client.send(target, { title: "a" }), (error) => error.statusCode === 429);
});

test("one sender routes app devices to APNs and browsers to web push", async () => {
  const web = [], apple = [];
  const webPush = { setVapidDetails() {}, async sendNotification(sub, payload) { web.push(sub.endpoint); } };
  const apns = { async send(target) { apple.push(target.token); } };
  const env = { ...APNS_ENV, VAPID_SUBJECT: "mailto:x", VAPID_PUBLIC_KEY: "p", VAPID_PRIVATE_KEY: "k" };
  const deliver = delivery.createPushDelivery({ env, webPush, apns });
  await deliver({ endpoint: delivery.apnsSubscription(TOKEN, {}).endpoint }, "{}");
  await deliver({ endpoint: "https://web.push.apple.com/abc", p256dh: "x".repeat(20), auth: "y".repeat(8) }, "{}");
  assert.deepEqual(apple, [TOKEN]);
  assert.deepEqual(web, ["https://web.push.apple.com/abc"]);
  // 애플 푸시가 설정되지 않았으면 앱 기기에는 보내지 않고, 웹 푸시는 그대로 보낸다.
  const webOnly = delivery.createPushDelivery({ env: { VAPID_SUBJECT: "mailto:x", VAPID_PUBLIC_KEY: "p", VAPID_PRIVATE_KEY: "k" }, webPush });
  await assert.rejects(webOnly({ endpoint: delivery.apnsSubscription(TOKEN, {}).endpoint }, "{}"), /apns_not_configured/);
  assert.equal(delivery.createPushDelivery({ env: {} }), null);
});

test("student-push API registers an app device token and reports nativeAvailable", async () => {
  const saved = { ...process.env };
  const originalFetch = global.fetch;
  Object.assign(process.env, { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "svc", VAPID_SUBJECT: "mailto:x", VAPID_PUBLIC_KEY: "p", VAPID_PRIVATE_KEY: "k" });
  for (const key of Object.keys(APNS_ENV)) delete process.env[key];
  const writes = [];
  global.fetch = async (url, options) => {
    if (url.includes("rpc/validate_student_device")) return { ok: true, status: 200, text: async () => JSON.stringify({ valid: true }) };
    if (options.method === "POST") writes.push(JSON.parse(options.body));
    return { ok: true, status: 200, text: async () => "" };
  };
  const handler = require("../api/student-push");
  const invoke = async (body) => {
    const res = { statusCode: 200, payload: null, setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.payload = value; return this; } };
    await handler({ method: "POST", body, headers: { "user-agent": "RonparkStudy" } }, res);
    return res;
  };
  try {
    const subscribe = { action: "subscribe", studentId: "99001", deviceToken: "device-99001", subscription: { native: "apns", token: TOKEN } };
    assert.equal((await invoke({ action: "config" })).payload.nativeAvailable, false);
    const off = await invoke(subscribe);
    assert.deepEqual([off.statusCode, off.payload.error], [503, "push_not_configured"]);
    Object.assign(process.env, APNS_ENV);
    assert.equal((await invoke({ action: "config" })).payload.nativeAvailable, true);
    const on = await invoke(subscribe);
    assert.equal(on.statusCode, 200, JSON.stringify(on.payload));
    const row = writes.find((item) => item.endpoint);
    assert.equal(row.endpoint, `https://api.push.apple.com/3/device/${TOKEN}`);
    assert.equal(row.student_id, "99001");
    const bad = await invoke({ ...subscribe, subscription: { native: "apns", token: "not-a-token" } });
    assert.deepEqual([bad.statusCode, bad.payload.error], [400, "invalid_push_subscription"]);
  } finally {
    global.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("the 마이 > 앱 알림 switch uses the app bridge inside the iOS app", () => {
  const app = fs.readFileSync("app.js", "utf8");
  assert.match(app, /window\.webkit\?\.messageHandlers\?\.studentPush/);
  assert.match(app, /callNativeStudentPush\("register"\)/);
  assert.match(app, /native: "apns", token: value/);
  const swift = fs.readFileSync("native/ios/App/Sources/RonparkStudyApp.swift", "utf8");
  assert.match(swift, /addScriptMessageHandler\(context\.coordinator, contentWorld: \.page, name: "studentPush"\)/);
  assert.match(swift, /removeScriptMessageHandler\(forName: "studentPush", contentWorld: \.page\)/);
  assert.match(swift, /@UIApplicationDelegateAdaptor\(StudentAppDelegate\.self\)/);
  const project = fs.readFileSync("native/ios/App/project.yml", "utf8");
  assert.match(project, /aps-environment: production/);
  assert.match(fs.readFileSync("native/ios/App/RonparkStudy.entitlements", "utf8"), /<key>aps-environment<\/key>\s*<string>production<\/string>/);
});

test("inside the iOS app the switch reads permission and token from the app; old app versions ask for an update", async () => {
  const vm = require("node:vm");
  const app = fs.readFileSync("app.js", "utf8");
  const start = app.indexOf("// iOS 앱(론박스터디) 안에서는 웹 푸시가 없어");
  const source = app.slice(start, app.indexOf("function buildStudentPushRequest(", start));
  const make = (bridge, extra = {}) => {
    const context = { window: { webkit: bridge ? { messageHandlers: { studentPush: bridge } } : undefined, ...extra }, navigator: {},
      studentPushNotificationState: { available: true, native: Boolean(bridge), permission: "default" },
      isIosDevice: () => true, isStandaloneWebApp: () => true };
    vm.createContext(context);
    vm.runInContext(source, context);
    return context;
  };
  const calls = [];
  const app1 = make({ postMessage: async (message) => { calls.push(message.action); return { permission: "granted", token: TOKEN }; } });
  assert.equal(vm.runInContext("canToggleStudentPushNotifications()", app1), true);
  const subscription = await vm.runInContext("getStudentPushSubscription()", app1);
  assert.deepEqual(JSON.parse(JSON.stringify(subscription.toJSON())), { native: "apns", token: TOKEN });
  assert.deepEqual(calls, ["status"]);
  app1.studentPushNotificationState.permission = "denied";
  assert.match(vm.runInContext("studentPushSettingsHint()", app1), /아이폰 설정 > 론박스터디 > 알림/);
  const denied = make({ postMessage: async () => ({ permission: "denied" }) });
  assert.equal(await vm.runInContext("getStudentPushSubscription()", denied), null);
  // 지금 스토어에 있는 앱(창구 없음): 웹 푸시도 없으니 스위치는 꺼 두고 업데이트를 안내한다.
  const old = make(null, { __ronparkBetaPracticeNative: true });
  assert.equal(vm.runInContext("canToggleStudentPushNotifications()", old), false);
  assert.match(vm.runInContext("studentPushSettingsHint()", old), /최신 버전으로 업데이트/);
});
