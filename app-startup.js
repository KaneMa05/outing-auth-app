/* Keep the installed app covered until authentication and its first view settle. */
(() => {
  const page = document.currentScript?.dataset.startupPage;
  const portal = page === 'interview';
  const studentPage = page === 'student';
  // This is a client capability, never an enrollment or QA grant. Version 1
  // belongs to older Play binaries and must not expose the new live route.
  if ((portal || studentPage) && /Android/i.test(navigator.userAgent || '') && location.origin === 'https://outing-auth-app.vercel.app') {
    try {
      const params = new URLSearchParams(location.search);
      if (params.get('nativeInterview') === '2') {
        sessionStorage.setItem('ronpark-android-native-v2', '1');
        const requested = params.get('nativePracticePackage');
        sessionStorage.setItem('ronpark-android-native-package', requested === 'com.ronpark.study.nativebeta' ? requested : 'com.ronpark.study');
      } else if (params.get('nativeInterview') === '1') {
        sessionStorage.removeItem('ronpark-android-native-v2');
        sessionStorage.removeItem('ronpark-android-native-package');
      }
      if (sessionStorage.getItem('ronpark-android-native-v2') === '1') {
        window.__ronparkAndroidInterviewNative = true;
        window.__ronparkAndroidNativePackage = sessionStorage.getItem('ronpark-android-native-package') === 'com.ronpark.study.nativebeta' ? 'com.ronpark.study.nativebeta' : 'com.ronpark.study';
        window.__ronparkConsentInQuota = true;
        window.__ronparkInterviewRecords = true;
      }
    } catch { /* Storage-disabled browsers keep their existing web route. */ }
  }
  let returning = false;
  try { returning = portal && sessionStorage.getItem('interview-app-return') === '1'; } catch {}
  const enabled = Boolean(window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone || document.referrer.startsWith('android-app://') || (portal && new URLSearchParams(location.search).get('app') === '1') || returning);
  if (!enabled) return;
  const root = document.documentElement;
  const nativeHandlers = window.webkit?.messageHandlers;
  const nativeIOS = Boolean(nativeHandlers?.interviewNative);
  const installedIOS = navigator.standalone === true && (nativeIOS || /iPhone|iPad|iPod/.test(navigator.userAgent || ''));
  if (studentPage && installedIOS) root.classList.add('ios-installed-app');
  let interviewReturn = false;
  // Restore the selected app before the student shell or its remote data loads.
  // Session expiry belongs to the interview login screen, not the written-course app.
  if (studentPage) {
    const studentEntry = new URLSearchParams(location.search).get('entry') === 'student';
    let interview = false;
    try {
      if (studentEntry) localStorage.removeItem('outing-interview-web-app');
      else interview = localStorage.getItem('outing-interview-web-app') === '1';
    } catch {}
    try {
      if (studentEntry) sessionStorage.removeItem('interview-app-return');
      else interview ||= sessionStorage.getItem('interview-app-return') === '1';
    } catch {}
    interviewReturn = interview;
    if (interview) {
      window.__interviewAppRedirecting = true;
      root.classList.add('app-starting-interview');
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#050f1c');
      const images = document.getElementById?.('interview-startup-images');
      if (images?.content) document.head?.appendChild(images.content.cloneNode(true));
      location.replace('/interview?app=1');
    }
  }
  if (portal) {
    root.classList.add('interview-stable-startup');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#f2f5f7');
  }
  const nativeFooter = nativeHandlers?.studentFooterLayout;
  const interviewFooterSupported = portal && (nativeFooter || !nativeIOS);
  if (installedIOS && !interviewReturn && (interviewFooterSupported || (studentPage && nativeFooter))) {
    const viewport = document.querySelector('meta[name="viewport"]');
    const originalViewport = viewport?.getAttribute('content') || 'width=device-width, initial-scale=1';
    const dockedClass = portal ? 'interview-ios-footer-docked' : 'student-lecture-ios-native-docked';
    let requested = false;
    let requestId = 0;
    const syncFooter = async () => {
      const id = ++requestId;
      const extend = requested;
      try {
        const inset = nativeFooter ? await nativeFooter.postMessage(extend) : 0;
        if (id !== requestId || !Number.isFinite(inset) || inset < 0) return;
        if (extend) root.style.setProperty('--ios-native-footer-inset', inset + 'px');
        else root.style.removeProperty('--ios-native-footer-inset');
        root.classList.toggle(dockedClass, extend);
        const viewportContent = extend ? originalViewport + ', viewport-fit=cover' : originalViewport;
        if (viewport?.getAttribute('content') !== viewportContent) viewport?.setAttribute('content', viewportContent);
      } catch { /* A detached web view can no longer answer. */ }
    };
    const setFooter = (extend) => {
      if (extend === requested) return;
      requested = extend;
      void syncFooter();
    };
    if (portal) {
      document.addEventListener('DOMContentLoaded', () => {
        const host = document.getElementById('interview-portal');
        if (!host) return;
        const update = () => setFooter(Boolean(host.querySelector('.ip-app-shell:not(.ip-app-practice) > .ip-app-footer')));
        new MutationObserver(update).observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
        update();
      }, { once: true });
    } else {
      window.__studentViewport = {
        update(category) {
          setFooter(category === 'lecture' && !document.body.classList.contains('student-interview-app-mode'));
        },
      };
    }
    if (nativeFooter) window.addEventListener('resize', () => { if (requested) void syncFooter(); });
  }
  // iOS chooses the installed app's edge colors during launch. Restore the
  // lecture appearance before painting, rather than after the roster loads.
  if (!window.__interviewAppRedirecting && studentPage && installedIOS && !nativeIOS) {
    const viewport = document.querySelector('meta[name="viewport"]');
    const statusBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    const theme = document.querySelector('meta[name="theme-color"]');
    const original = { viewport: viewport?.getAttribute('content'), statusBar: statusBar?.getAttribute('content'), theme: theme?.getAttribute('content') };
    window.__studentViewport = {
      update(category) {
        const lecture = category === 'lecture';
        root.classList.toggle('student-lecture-ios-standalone', lecture);
        if (viewport) viewport.setAttribute('content', lecture ? (original.viewport || 'width=device-width, initial-scale=1') + ', viewport-fit=cover' : original.viewport);
        if (statusBar) statusBar.setAttribute('content', lecture ? 'black-translucent' : original.statusBar);
        if (theme) theme.setAttribute('content', lecture ? '#0b2746' : original.theme);
      },
    };
    try {
      const saved = JSON.parse(localStorage.getItem('ronpark_outing_auth_v2') || 'null');
      const id = saved?.settings?.studentAuthId;
      const profile = saved?.settings?.studentProfiles?.[id];
      const student = saved?.students?.find(item => String(item.id) === String(id));
      const explicit = student?.studentCategory || student?.student_category;
      const category = ['offline', 'online_managed', 'lecture'].includes(explicit) ? explicit :
        student && (/^2/.test(String(id)) || /^9\d{5}$/.test(String(id))) ? 'lecture' : 'offline';
      window.__studentViewport.update(!interviewReturn && student && profile?.passwordHash && profile?.deviceToken ? category : 'offline');
    } catch { window.__studentViewport.update('offline'); }
  }
  root.classList.add('app-starting');
  let finished = false;
  const slow = window.setTimeout(() => {
    if (finished) return;
    const message = document.querySelector('[data-startup-message]');
    if (message) message.textContent = '연결이 지연되고 있어요. 잠시 기다리거나 다시 시도해주세요.';
    const retry = document.querySelector('[data-startup-retry]');
    if (retry) retry.hidden = false;
  }, 20000);
  document.addEventListener('click', event => {
    if (event.target.closest('[data-startup-retry]')) location.reload();
  });
  window.__appStartup = {
    finish() {
      if (finished || window.__interviewAppRedirecting) return;
      finished = true;
      window.clearTimeout(slow);
      // Paint the completed view beneath the same cover before fading it away.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        root.classList.add('app-startup-leaving');
        const overlay = document.getElementById('app-startup');
        overlay?.setAttribute('aria-hidden', 'true');
        if (overlay) overlay.inert = true;
        window.setTimeout(() => {
          root.classList.remove('app-starting', 'app-startup-leaving');
          overlay?.remove();
        }, window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 240);
      }));
    }
  };
})();
