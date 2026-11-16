(() => {
  'use strict';

  if (window.MJVTPrivacy || !window.MJVTAnalytics) return;

  const storageKey = 'mjvt-privacy';
  const version = 1;
  const lifetime = 180 * 24 * 60 * 60 * 1000;
  let preference = null;
  let memoryOnly = false;
  let expiryTimer;
  let returnFocus;

  function readPreference() {
    let stored;
    try {
      stored = window.localStorage.getItem(storageKey);
    } catch {
      window.MJVTAnalytics.setEnabled(false);
      showStorageError('No se pudieron leer tus preferencias guardadas.');
      return null;
    }
    if (stored === null) return null;
    try {
      return JSON.parse(stored) || {};
    } catch {
      // An invalid record is removed by apply(), after blocking Analytics.
      return {};
    }
  }

  function isValid(value) {
    const now = Date.now();
    return value && value.version === version && typeof value.analytics === 'boolean'
      && Number.isFinite(value.savedAt) && Number.isFinite(value.expiresAt)
      && value.savedAt <= now && value.expiresAt > now
      && value.expiresAt > value.savedAt && value.expiresAt - value.savedAt <= lifetime;
  }

  const panel = document.createElement('section');
  panel.id = 'privacy-preferences';
  panel.className = 'privacy-notice';
  panel.setAttribute('aria-labelledby', 'privacy-title');
  panel.hidden = true;
  panel.innerHTML = `
    <div class="privacy-notice__content">
      <h2 id="privacy-title" tabindex="-1">¿Me ayudas a mejorar este sitio?</h2>
      <p>Con tu permiso, Google Analytics me permite conocer qué páginas y herramientas reciben más visitas.
      Así puedo seguir mejorando los contenidos y creando soluciones que sean útiles para quienes visitan esta web.</p>
      <p>Tú tienes el control. Puedes rechazar las cookies analíticas y navegar normalmente,
      o cambiar tu decisión cuando quieras desde el pie de página.
      <a href="/privacidad.html">Política de privacidad</a>.</p>
      <p class="privacy-notice__state"></p>
      <div class="privacy-notice__actions">
        <button type="button" class="privacy-choice" data-analytics="accept">Aceptar analíticas</button>
        <button type="button" class="privacy-choice" data-analytics="reject">Rechazar analíticas</button>
        <button type="button" class="privacy-close" hidden>Cerrar preferencias</button>
      </div>
    </div>`;
  document.querySelector('main').prepend(panel);

  const state = panel.querySelector('.privacy-notice__state');
  const closeButton = panel.querySelector('.privacy-close');
  const storageError = document.createElement('p');
  storageError.className = 'privacy-storage-error';
  storageError.hidden = true;
  storageError.setAttribute('role', 'status');
  storageError.setAttribute('tabindex', '-1');
  panel.querySelector('.privacy-notice__content').appendChild(storageError);
  const status = document.createElement('p');
  status.className = 'privacy-status';
  status.setAttribute('role', 'status');
  document.body.appendChild(status);

  function showStorageError(reason) {
    const message = `${reason} Tu elección se respetará en esta página, pero podrías tener que repetirla en otra. Puedes seguir navegando.`;
    storageError.hidden = false;
    if (storageError.textContent !== message) storageError.textContent = message;
  }

  function render() {
    state.hidden = !preference;
    state.textContent = preference
      ? `Tu elección actual: analíticas ${preference.analytics ? 'aceptadas' : 'rechazadas'}.`
      : '';
    closeButton.hidden = !preference;
    document.querySelectorAll('[data-privacy-settings]').forEach(control => {
      control.setAttribute('aria-expanded', String(!panel.hidden));
    });
  }

  function apply(value) {
    preference = isValid(value) ? value : null;
    window.MJVTAnalytics.setEnabled(preference?.analytics === true);
    if (value && !preference) {
      // localStorage has no built-in expiry. Clean up when the site detects it.
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        showStorageError('No se pudieron eliminar las preferencias vencidas o inválidas.');
      }
    }
    window.clearTimeout(expiryTimer);
    if (preference) {
      // A single timeout cannot span 180 days; recheck at least once a day.
      expiryTimer = window.setTimeout(refresh,
        Math.min(preference.expiresAt - Date.now(), 24 * 60 * 60 * 1000));
    } else {
      panel.hidden = false;
    }
    render();
  }

  function openPreferences(control) {
    returnFocus = control;
    panel.hidden = false;
    render();
    const heading = panel.querySelector('h2');
    heading.focus({ preventScroll: true });
    // Let the newly revealed content settle and supersede pending focus scrolling.
    window.requestAnimationFrame(() => {
      if (!panel.hidden && document.activeElement === heading) {
        heading.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
    });
  }

  function closePreferences() {
    const focusWasInside = panel.contains(document.activeElement);
    panel.hidden = true;
    render();
    if (focusWasInside) {
      if (returnFocus?.isConnected) {
        returnFocus.focus({ preventScroll: true });
        returnFocus.scrollIntoView({ block: 'center', behavior: 'instant' });
      } else document.querySelector('main').focus({ preventScroll: true });
    }
  }

  panel.querySelectorAll('[data-analytics]').forEach(button => {
    button.addEventListener('click', () => {
      const analytics = button.dataset.analytics === 'accept';
      // Stop measurement before persistence, DOM updates or cookie deletion.
      if (!analytics) window.MJVTAnalytics.setEnabled(false);
      const savedAt = Date.now();
      const value = { version, analytics, savedAt, expiresAt: savedAt + lifetime };
      let persisted = true;
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(value));
      } catch {
        persisted = false;
        // Do not leave an older acceptance behind if a quota error blocks this write.
        try { window.localStorage.removeItem(storageKey); } catch { /* Storage unavailable. */ }
      }
      memoryOnly = !persisted;
      apply(value);
      if (persisted) {
        storageError.hidden = true;
        storageError.textContent = '';
        closePreferences();
        status.textContent = `${analytics ? 'Analíticas aceptadas.' : 'Analíticas rechazadas.'} Puedes cambiar tu elección en el pie de página.`;
      } else {
        status.textContent = '';
        showStorageError('No se pudieron guardar tus preferencias.');
        panel.hidden = false;
        render();
        storageError.focus();
      }
    });
  });
  closeButton.addEventListener('click', closePreferences);
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && preference) closePreferences();
  });
  document.querySelectorAll('[data-privacy-settings]').forEach(control => {
    control.hidden = false;
    control.setAttribute('aria-controls', panel.id);
    control.addEventListener('click', () => openPreferences(control));
  });
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) {
      memoryOnly = false;
      refresh();
    }
  });
  function refresh() {
    apply(memoryOnly ? preference : readPreference());
  }
  window.addEventListener('pageshow', refresh);
  window.addEventListener('focus', refresh);

  window.MJVTPrivacy = Object.freeze({ open: () => openPreferences(document.activeElement) });
  apply(readPreference());
})();
