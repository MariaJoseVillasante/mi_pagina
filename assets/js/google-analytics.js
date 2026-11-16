(() => {
  'use strict';

  if (window.MJVTAnalytics) return;

  const measurementId = 'G-W0ETPFC8LH';
  const disableKey = `ga-disable-${measurementId}`;
  const denied = {
    analytics_storage: 'denied',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    personalization_storage: 'denied'
  };
  let enabled = false;
  let requested = false;
  let loaded = false;
  let configured = false;

  // No Google script, consent ping or measurement is sent at startup.
  window[disableKey] = true;

  function clearCookies() {
    let cookies;
    try {
      cookies = document.cookie;
    } catch {
      return; // Cookie access can be blocked; the disable flag is already set.
    }
    const names = cookies.split(';')
      .map(cookie => cookie.trim().split('=')[0])
      .filter(name => /^_ga(?:_|$)/.test(name));
    const domains = ['']; // Also delete host-only cookies.
    const labels = window.location.hostname.split('.');
    for (let i = 0; i < labels.length - 1; i += 1) {
      domains.push(labels.slice(i).join('.'));
    }
    const paths = new Set(['/']);
    const parts = window.location.pathname.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      const path = parts.slice(0, i + 1).join('/');
      paths.add(path);
      paths.add(`${path}/`);
    }
    names.forEach(name => domains.forEach(domain => paths.forEach(path => {
      try {
        document.cookie = `${name}=; Max-Age=0; Path=${path}${domain ? `; Domain=${domain}` : ''}`;
      } catch {
        // A blocked cookie must not break the preference controls or navigation.
      }
    })));
  }

  function cleanUrl(value) {
    try {
      const url = new URL(value);
      return `${url.origin}${url.pathname}`;
    } catch {
      return '';
    }
  }

  function configure() {
    if (!enabled || !loaded || configured) return;
    configured = true;
    window.gtag('consent', 'update', { ...denied, analytics_storage: 'granted' });
    window.gtag('js', new Date());
    // config supplies the single initial page_view; never send a second one manually.
    window.gtag('config', measurementId, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_expires: 180 * 24 * 60 * 60,
      cookie_update: false,
      page_location: cleanUrl(window.location.href),
      page_referrer: cleanUrl(document.referrer)
    });
  }

  function setEnabled(accepted) {
    enabled = accepted === true;
    // Set synchronously, including when the SDK is still downloading or unloading.
    window[disableKey] = !enabled;
    if (!enabled) {
      clearCookies();
      return;
    }
    if (!requested) {
      requested = true;
      window.dataLayer = window.dataLayer || [];
      window.gtag = function gtag() { window.dataLayer.push(arguments); };
      window.gtag('consent', 'default', denied);
      const script = document.createElement('script');
      script.id = 'mjvt-ga4';
      script.async = true;
      script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
      script.onload = () => {
        loaded = true;
        configure();
      };
      // If blocked or unavailable, leave navigation working; retry on the next page.
      document.head.appendChild(script);
    }
    configure();
  }

  window.MJVTAnalytics = Object.freeze({ setEnabled });
})();
