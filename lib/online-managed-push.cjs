"use strict";

// 온관반 학생에게 보내는 웹 푸시. 기존 학생 푸시(api/student-push.js)와 같은 구독 표·기기 확인·알림 설정을 쓴다.
// - 등록이 취소되지 않은 기기의 구독만, 학생이 '학습 알림'(study)을 끄지 않았을 때만 보낸다.
// - 푸시가 설정되지 않았거나 보내기에 실패해도 호출한 작업(리포트 발행 등)은 실패시키지 않는다.
const SUBSCRIPTIONS_TABLE = "student_push_subscriptions";
const SEND_BATCH_SIZE = 50;

function defaultSender() {
  const configured = Boolean(process.env.VAPID_SUBJECT && process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
  if (!configured) return null;
  const webPush = require("web-push");
  webPush.setVapidDetails(
    String(process.env.VAPID_SUBJECT).trim(),
    String(process.env.VAPID_PUBLIC_KEY).trim(),
    String(process.env.VAPID_PRIVATE_KEY).trim()
  );
  return (subscription, payload) => webPush.sendNotification({
    endpoint: subscription.endpoint,
    keys: { p256dh: subscription.p256dh, auth: subscription.auth },
  }, payload, { TTL: 60 * 60 * 24 });
}

function createPush({ store, sender }) {
  const q = encodeURIComponent;
  const chunk = (items, size) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

  async function load(table, select, ids, extra = "") {
    const rows = [];
    for (const part of chunk(ids, 100)) {
      rows.push(...((await store("GET", `${table}?student_id=in.(${part.map(q).join(",")})${extra}&select=${select}`)) || []));
    }
    return rows;
  }

  // messages: [{ studentId, title, body, url, tag }]. 반환: { sent, failed, students, skipped? }
  async function notifyStudents(messages, preference = "study") {
    const list = (messages || []).filter((m) => m && m.studentId && m.title);
    if (!list.length) return { sent: 0, failed: 0, students: 0, skipped: "no_targets" };
    let send;
    try { send = sender === undefined ? defaultSender() : sender; } catch { send = null; }
    if (!send) return { sent: 0, failed: 0, students: 0, skipped: "push_not_configured" };
    try {
      const ids = [...new Set(list.map((m) => String(m.studentId)))];
      const [subscriptions, devices] = await Promise.all([
        load(SUBSCRIPTIONS_TABLE, "id,student_id,device_token_hash,endpoint,p256dh,auth,enabled,notification_preferences", ids),
        load("student_devices", "student_id,device_token_hash", ids, "&revoked_at=is.null"),
      ]);
      const active = new Set(devices.map((row) => `${row.student_id}:${row.device_token_hash}`));
      const byStudent = new Map();
      const endpoints = new Set();
      for (const row of subscriptions) {
        if (row.enabled === false || row.notification_preferences?.[preference] === false) continue;
        if (!row.endpoint || endpoints.has(row.endpoint) || !active.has(`${row.student_id}:${row.device_token_hash}`)) continue;
        endpoints.add(row.endpoint);
        if (!byStudent.has(row.student_id)) byStudent.set(row.student_id, []);
        byStudent.get(row.student_id).push(row);
      }
      const jobs = list.flatMap((m) => (byStudent.get(String(m.studentId)) || []).map((subscription) => ({
        subscription,
        payload: JSON.stringify({ title: m.title, body: m.body || "", url: m.url || "/#home", tag: m.tag || "online-managed" }),
      })));
      let sent = 0, failed = 0;
      for (const batch of chunk(jobs, SEND_BATCH_SIZE)) {
        const results = await Promise.all(batch.map(async ({ subscription, payload }) => {
          try { await send(subscription, payload); return true; } catch (error) {
            if (error?.statusCode === 404 || error?.statusCode === 410) {
              await Promise.resolve().then(() => store("DELETE", `${SUBSCRIPTIONS_TABLE}?id=eq.${q(subscription.id)}`)).catch(() => {});
            } else {
              console.warn("online_managed_push_failed", error?.statusCode || error?.message || error);
            }
            return false;
          }
        }));
        results.forEach((ok) => { if (ok) sent += 1; else failed += 1; });
      }
      return { sent, failed, students: byStudent.size };
    } catch (error) {
      console.warn("online_managed_push_failed", error?.status || error?.message || error);
      return { sent: 0, failed: 0, students: 0, skipped: "delivery_failed" };
    }
  }

  return { notifyStudents };
}

module.exports = { createPush };
