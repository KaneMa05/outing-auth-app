(() => {
  'use strict';
  if (window !== top || location.origin !== 'https://outing-auth-app.vercel.app') return;
  window.__ronparkOpenAIPractice = true;
  window.__ronparkPracticeNative = true;
  window.__ronparkMockTestApp = true;
  window.__ronparkInterviewRecords = true;
  window.__ronparkConsentInQuota = true;
  let quotaConsentAt = null;
  const observedQuotaDialogs = new WeakSet();
  const enhanceQuotaDialogs = () => {
    for (const dialog of document.querySelectorAll?.('dialog.ip-live-confirm') || []) {
      if (observedQuotaDialogs.has(dialog)) continue;
      observedQuotaDialogs.add(dialog);
      quotaConsentAt = null;
      attachLiveAttemptConsent(dialog, accepted => { quotaConsentAt = accepted ? Date.now() : null; });
    }
  };
  if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    new MutationObserver(() => {
      const copy = document.querySelector('[data-mock-mode="job"] p');
      if (copy?.textContent.includes('녹음과 피드백')) {
        copy.textContent = '질문을 듣고 답변한 뒤, 녹음 기록과 예시답변을 확인하세요.';
      }
      enhanceQuotaDialogs();
    }).observe(document, {childList:true, subtree:true});
  }
  Object.defineProperty(navigator, 'standalone', {value:true, configurable:true});
  // Match the existing installed-app bridge contract. Native origin/main-frame checks
  // apply again before any code exchange or authenticated practice request.
  window.webkit = {messageHandlers:{
    interviewNative:{postMessage:body => {
      const payload = {...body};delete payload.aiDataConsent;
      const age = quotaConsentAt === null ? -1 : Date.now() - quotaConsentAt;
      if (!body.entry && /^[A-Za-z0-9_-]{43}$/.test(body.code || '') && age >= 0 && age < 60000) payload.aiDataConsent = true;
      quotaConsentAt = null;
      ronparkTestBridge.postMessage(JSON.stringify({kind:'live', body:payload}));
    }},
    interviewPractice:{postMessage:body => ronparkTestBridge.postMessage(JSON.stringify({kind:'practice', body}))}
  }};
  if (typeof document !== 'undefined') {
    let lastPracticeTap = -Infinity;
    document.addEventListener('click', event => {
      const button = event.target?.closest?.('button[data-app-mock]');
      const mode = button?.dataset.appMock;
      if (!['job','personality'].includes(mode) || button.disabled) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const now = Date.now();
      if (now - lastPracticeTap < 700) return;
      lastPracticeTap = now;
      window.webkit.messageHandlers.interviewPractice.postMessage({mode});
    }, true);
  }
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin === location.origin && url.pathname.startsWith('/api/interview-')) {
      const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
      headers.set('X-Interview-Test-App', '1');
      return originalFetch(input, {...init, headers});
    }
    return originalFetch(input, init);
  };
})();
