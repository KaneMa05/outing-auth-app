const CACHE_NAME = "outing-auth-app-v691-offline-roster-copy";
const APP_SHELL = [
  "/shared.js?v=20261218-roster-count",
  "/student-photo-admin.css?v=20261217-photo-card-details",
  "/student-photo-admin.js?v=20261217-photo-card-details",
  "/styles.css?v=20261217-inline-student-history",
  "/teacher-students.js?v=20261218-offline-signup",
  "/teacher.js?v=20261217-cohort-history",
  "/teacher-grades.js?v=20261217-cohort-history",
  "/teacher-students.js?v=20261217-cohort-history",
  "/student-photo-admin.js?v=20261217-photo-status",
  "/shared.js?v=20261217-roster-removal",
  "/teacher.js?v=20261217-roster-removal",
  "/teacher-students.js?v=20261217-roster-removal",
  "/app.js?v=20261218-offline-roster-copy",
  "/shared.js?v=20261218-offline-first-login",
  "/online-managed.js?v=20261217-offline-header",
  "/online-managed.css?v=20261217-offline-header",
  "/styles.css?v=20261217-study-cafe-admin-pan",
  "/teacher.js?v=20261217-person-history",
  "/styles.css?v=20261217-study-cafe-admin-controls",
  "/teacher.js?v=20261217-study-cafe-admin-controls",
  "/styles.css?v=20261217-study-cafe-admin",
  "/study-cafe-3d.css?v=20261217-study-cafe-admin",
  "/teacher.js?v=20261217-study-cafe-admin",
  "/study-cafe-3d.js?v=20261217-study-cafe-admin",
  "/study-cafe-bot-admin.js?v=20261217-study-cafe-admin",
  "/shared.js?v=20261216-admin-cohort-default",
  "/online-managed.js?v=20261216-om-evidence",
  "/online-managed-admin.js?v=20261216-om-evidence",
  "/app.js?v=20261217-ox-solved",
  "/app.js?v=20261217-ox-resume",
  "/app.js?v=20261216-seat-release-copy",
  "/shared.js?v=20261216-cafe-no-pull",
  "/app.js?v=20261216-lecture-mypage-payment",
  "/online-managed.js?v=20261216-lecture-mypage-payment",
  "/app.js?v=20261216-lecture-mypage",
  "/online-managed.js?v=20261216-lecture-mypage",
  "/online-managed.css?v=20261216-lecture-mypage",
  "/app.js?v=20261216-online-managed-transfer",
  "/teacher-students.js?v=20261217-person-history",
  "/app.js?v=20261216-online-managed-application",
  "/shared.js?v=20261216-number-conversion",
  "/teacher-students.js?v=20261216-number-conversion",
  "/app.js?v=20261216-interview-closed",
  "/app.js?v=20261215-master-logout",
  "/styles.css?v=20261215-enrollment-ended",
  "/shared.js?v=20261215-enrollment-ended",
  "/app.js?v=20261215-enrollment-ended",
  "/teacher.js?v=20261215-enrollment-ended",
  "/teacher-students.js?v=20261215-enrollment-ended",
  "/app.js?v=20261215-cafe3d-saver-edges",
  "/study-cafe-3d.js?v=20261215-cafe3d-saver-edges",
  "/study-cafe-3d.css?v=20261215-cafe3d-saver-edges",
  "/online-managed.js?v=20261215-home-study-cafe",
  "/online-managed.css?v=20261215-home-study-cafe",
  "/app.js?v=20261215-cafe3d-open",
  "/study-cafe-3d.js?v=20261215-cafe3d-welcome-copy",
  "/study-cafe-3d.js?v=20261215-cafe3d-open",
  "/app.js?v=20261215-cafe-pause-clean",
  "/online-managed.js?v=20261215-home-assignment-status",
  "/study-cafe-3d.js?v=20261215-cafe3d-loading",
  "/study-cafe-3d.css?v=20261215-cafe3d-loading",
  "/student-splash.css?v=20261215-student-splash",
  "/app.js?v=20261215-cafe3d-seat-menu",
  "/study-cafe-3d.js?v=20261215-cafe3d-seat-menu",
  "/study-cafe-3d.css?v=20261215-cafe3d-seat-menu",
  "/online-managed.js?v=20261215-cafe3d-my-goal",
  "/study-cafe-3d.js?v=20261215-cafe3d-my-goal",
  "/online-managed-rules.js?v=20261215-study-challenge",
  "/online-managed.js?v=20261215-study-challenge",
  "/online-managed-admin.js?v=20261215-study-challenge",
  "/online-managed.css?v=20261215-study-challenge",
  "/app.js?v=20261215-cafe-ios-heartbeat",
  "/study-cafe-3d.js?v=20261215-cafe3d-slogan",
  "/study-cafe-3d.js?v=20261215-cafe3d-classroom",
  "/study-cafe-3d.css?v=20261215-cafe3d-classroom",
  "/study-cafe-3d-parts.js?v=20261215-cafe3d-classroom",
  "/app.js?v=20261215-cafe-pause-trace",
  "/study-cafe-3d.js?v=20261215-cafe3d-hide-plus",
  "/app.js?v=20261215-ronpark-cafe-title",
  "/study-cafe-3d.js?v=20261215-ronpark-cafe-title",
  "/app.js?v=20261215-cafe-blur-ios",
  "/app.js?v=20261215-cafe-blur-pause",
  "/app.js?v=20261215-cafe-lecture-site",
  "/study-cafe-3d.js?v=20261215-cafe-lecture-site",
  "/styles.css?v=20261215-cafe-lecture-site",
  "/study-cafe-3d.js?v=20261215-cafe3d-items",
  "/study-cafe-3d.css?v=20261215-cafe3d-items",
  "/study-cafe-3d-parts.js?v=20261215-cafe3d-items",
  "/study-shop.js?v=20261215-cafe3d-items",
  "/study-cafe-3d.js?v=20261215-cafe3d-calm",
  "/study-cafe-3d.css?v=20261215-cafe3d-calm",
  "/app.js?v=20261214-cafe3d-awake",
  "/app.js?v=20261214-cafe3d",
  "/study-shop.js?v=20261214-cafe3d",
  "/study-cafe-3d.js?v=20261214-cafe3d",
  "/study-cafe-3d-parts.js?v=20261214-cafe3d",
  "/study-cafe-3d.css?v=20261214-cafe3d",
  "/online-managed-rules.js?v=20261214-fitness-gender",
  "/online-managed.js?v=20261214-fitness-gender",
  "/online-managed-admin.js?v=20261214-fitness-gender",
  "/app.js?v=20261214-om-cafe-badge",
  "/online-managed.js?v=20261214-om-cafe-badge",
  "/online-managed.css?v=20261214-om-cafe-badge",
  "/app.js?v=20261214-om-cafe-no-todo",
  "/app.js?v=20261214-master-mode-return",
  "/app.js?v=20261214-lecture-subjects",
  "/app.js?v=20261214-curriculum-tracks",
  "/app.js?v=20261214-curriculum-pending",
  "/app.js?v=20261211-direct-device-replacement",
  "/styles.css?v=20261214-curriculum-tracks",
  "/styles.css?v=20261211-direct-device-replacement",
  "/app.js?v=20261210-restore-dec8",
  "/shared.js?v=20261214-subject-match",
  "/shared.js?v=20261214-track-subjects",
  "/shared.js?v=20261210-restore-dec8",
  "/styles.css?v=20261210-restore-dec8",
  "/student.js?v=20261210-restore-dec8",
  "/online-managed.css?v=20261214-study-goal",
  "/online-managed.css?v=20261214-white-theme",
  "/online-managed-rules.js?v=20261214-open-cohort19",
  "/online-managed-rules.js?v=20261214-subject-match",
  "/online-managed-rules.js?v=20261214-track-subjects",
  "/online-managed-report.js?v=20261209-om-issued-reports",
  "/online-managed-curriculum.js?v=20261214-subject-match",
  "/online-managed-curriculum.js?v=20261214-curriculum-pending",
  "/online-managed.js?v=20261214-open-cohort19",
  "/online-managed.js?v=20261214-study-goal",
  "/online-managed.js?v=20261214-subject-match",
  "/online-managed.js?v=20261214-curriculum-pending",
  "/online-managed-admin.js?v=20261214-om-auto-tasks",
  "/online-managed-admin.js?v=20261214-om-study-time",
  "/student-mypage.css?v=20261207-mypage-spacing",
  "/app.js?v=20261208-photo-album",
  "/shared.js?v=20261208-photo-album",
  "/student-photo-admin.js?v=20261208-photo-album",
  "/student-photo-admin.css?v=20261208-photo-album",
  "/student-identity-photo.css?v=20261217-photo-button",
  "/student-identity-photo.js?v=20261218-offline-auto-signup",
  "/student-identity-photo.js?v=20261217-photo-button",
  "/teacher-students.js?v=20261214-managed-number-201",
  "/teacher-students.js?v=20261208-photo-later",
  "/app.js?v=20261207-private-photo",
  "/teacher-students.js?v=20261207-private-photo",
  "/app.js?v=20261120-pending-reflection",
  "/student-content-safety.js?v=20261028-safety-fallback",
  "/question-board.js?v=20261028-safety-fallback",
  "/community-guidelines.html",
  "/app.js?v=20261028-ios-lecture-edges",
  "/inquiry-board.js?v=20261028-safety-fallback",
  "/styles.css?v=20261120-pending-reflection",
  "/styles.css?v=20261209-interview-entry",
  "/styles.css?v=20261028-deletion-request",
  "/app-startup.css?v=20261126-app-reentry",
  "/app-startup.js?v=20261126-app-reentry",
  "/app-startup.js?v=20261204-android-native-v2",
  "/app.js?v=20261024-startup",
  "/app.js?v=20261027-student-login",
  "/styles.css?v=20261027-student-login",
  "/",
  "/index.html",
  "/account-deletion.html",
  "/app-privacy.html",
  "/privacy-pages.css",
  "/teacher",
  "/teacher.html",
  "/manifest.webmanifest?v=20260512-weekly-detail-flow",
  "/app-icon.png",
  "/apple-touch-icon.png",
  "/styles.css?v=20261024-interview-onboarding",
  "/study-character-fire.css?v=20260911-study-fire-guide-icon",
  "/supabase.js?v=20260514-return-photo-time",
  "/shared.js?v=20261118-interview-notices",
  "/shared.js?v=20261123-cohort19",
  "/student.js?v=20260917-grade-lookup-performance",
  "/question-board.js?v=20260902-question-board-skeleton-ui",
  "/inquiry-board.js?v=20260902-inquiry-prefetch",
  "/study-character.js?v=20260911-character-hair-fire",
  "/study-shop.js?v=20261014-menu-pressure",
  "/student-rewards.js?v=20261217-no-offline-rewards",
  "/final-scope-data.js?v=20261002-final-scope-units",
  "/final-scope-model.js?v=20260921-final-scope-admin",
  "/final-scope-admin.js?v=20260921-final-scope-admin",
  "/final-scope-admin.css?v=20260921-final-scope-admin",
  "/feedback-hub.js?v=20260911-feedback-free-only",
  "/study-record-share.js?v=20260917-study-share-fixes",
  "/manifest.webmanifest?v=20260513-student-attendance-exclude",
  "/teacher.js?v=20261014-period-read-models",
  "/study-character.js?v=20260911-character-hair",
  "/study-cafe-bot-admin.js?v=20260911-bot-admin",
  "/teacher-grades.js?v=20261217-person-history",
  "/teacher-grades.js?v=20261123-cohort19",
  "/teacher-fitness.js?v=20261001-fitness-reason",
  "/teacher-students.js?v=20261123-cohort19",
  "/teacher-settings.js?v=20261118-interview-notices",
  "/teacher-penalties.js?v=20261020-penalty-export",
  "/teacher-seats.js?v=20261216-admin-cohort-default",
  "/question-board.js?v=20260819-attendance-board-review",
  "/inquiry-board.js?v=20260828-independent-inquiries",
  "/curriculum-data.js?v=20260812-admin-builder",
  "/curriculum-admin.js?v=20261214-curriculum-tracks",
  "/criminal-law-ox-admin.js?v=20261123-cohort19",
  "/app.js?v=20261024-simple-registration",
  "/data-analytics-admin.js?v=20261001-analytics",
  "/data-analytics-admin.css?v=20261001-analytics",
  "/criminal-law-ox-admin.css?v=20260922-ox-recipient-selection",
  "/criminal-law-ox.js?v=20261217-ox-solved",
  "/ox-grade-circle.png?v=20261013-pencil",
  "/ox-grade-slash.png?v=20261013-pencil",
  "/criminal-law-ox.css?v=20261217-ox-solved",
  "/criminal-law-ox-access.js?v=20261217-ox-solved",
  "/student-device-manager.js?v=20261211-direct-device-replacement",
  "/criminal-law-ox-grants-admin.js?v=20261001-pass-only",
  "/criminal-law-ox-device-admin.js?v=20261001-pass-only",
  "/fonts/GongGothicLight.woff",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/notification-icon.png",
  "/notification-badge.png",
  "/coast-guard-eagle-emblem.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/_vercel/")
  ) return;
  if (url.pathname === "/config.js" || url.pathname === "/sw.js") {
    event.respondWith(fetch(event.request, { cache: "no-store" }));
    return;
  }

  // Startup code must not remain pinned to a pre-fix cached palette.
  // Keep cached startup files usable when the installed web app is offline.
  if (url.pathname === "/app-startup.js" || url.pathname === "/app-startup.css") {
    event.respondWith(fetch(event.request, { cache: "no-cache" }).then(async response => {
      if (response.ok) { const cache = await caches.open(CACHE_NAME); await cache.put(event.request, response.clone()); }
      return response;
    }).catch(() => caches.match(event.request)));
    return;
  }

  const isNavigation = event.request.mode === "navigate";
  const isStaticAsset = ["style", "script", "font", "image", "manifest"].includes(
    event.request.destination
  );
  if (isStaticAsset) {
    event.respondWith(
      caches.match(event.request).then(async (cached) => {
        if (cached) return cached;
        const response = await fetch(event.request);
        if (response.ok) {
          const copy = response.clone();
          const cache = await caches.open(CACHE_NAME);
          await cache.put(event.request, copy);
        }
        return response;
      })
    );
    return;
  }

  if (!isNavigation) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(self.registration.showNotification(data.title || "등록 신청 결과", {
    body: data.body || "검수 결과를 앱에서 확인해주세요.",
    icon: "/notification-icon.png",
    badge: "/notification-badge.png",
    tag: data.tag || "lecture-application-review",
    data: { url: data.url || "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
      const client = clients.find((item) => new URL(item.url).origin === self.location.origin);
      if (client) {
        if ("navigate" in client) await client.navigate(targetUrl);
        return client.focus();
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
