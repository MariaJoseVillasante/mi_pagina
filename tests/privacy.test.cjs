// Behavioral checks with a simulated DOM. No dependencies or real Google requests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const analyticsSource = fs.readFileSync(path.join(root, 'assets/js/google-analytics.js'), 'utf8');
const consentSource = fs.readFileSync(path.join(root, 'assets/js/privacy-consent.js'), 'utf8');
const key = 'mjvt-privacy';
const disableKey = 'ga-disable-G-W0ETPFC8LH';
const lifetime = 180 * 86400000;

function environment({ stored, storageFails = false, writeFails = false, removeFails = false, cookiesFail = false, cookie = '', now = Date.now() } = {}) {
  const listeners = {};
  const timers = new Map();
  const scripts = [];
  const deletions = [];
  const storedValues = new Map(stored === undefined ? [] : [[key, stored]]);
  let clock = now;
  let cookieValue = cookie;
  let document;
  class Element {
    constructor() { this.hidden = false; this.attributes = {}; this.events = {}; this.dataset = {}; this.isConnected = true; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(type, fn) { this.events[type] = fn; }
    focus() { document.activeElement = this; }
    scrollIntoView() { this.scrolledIntoView = true; }
    prepend(element) { this.firstChild = element; }
    appendChild(element) { (this.appended || (this.appended = [])).push(element); }
    contains(element) { return Object.values(this.children || {}).includes(element); }
    querySelector(selector) { return this.children[selector]; }
    querySelectorAll(selector) { return selector === '[data-analytics]' ? [accept, reject] : []; }
    click() { this.focus(); this.events.click?.(); }
  }
  const heading = new Element();
  const state = new Element();
  const close = new Element();
  const accept = new Element(); accept.dataset.analytics = 'accept';
  const reject = new Element(); reject.dataset.analytics = 'reject';
  const footer = new Element();
  const main = new Element();
  const panel = new Element();
  const content = new Element();
  panel.children = { h2: heading, '.privacy-notice__content': content, '.privacy-notice__state': state, '.privacy-close': close, accept, reject };
  const bodyChildren = [];
  document = {
    referrer: 'https://example.org/source?email=private@example.org#secret',
    activeElement: null,
    createElement: tag => tag === 'section' ? panel : new Element(),
    querySelectorAll: selector => selector === '[data-privacy-settings]' ? [footer] : [],
    querySelector: selector => selector === 'main' ? main : footer,
    head: { appendChild: script => scripts.push(script) },
    body: { appendChild: element => bodyChildren.push(element) },
    get cookie() { if (cookiesFail) throw Error('blocked'); return cookieValue; },
    set cookie(value) {
      deletions.push({ value, disabled: window[disableKey] });
      const name = value.split('=', 1)[0];
      cookieValue = cookieValue.split(';').filter(item => item.trim().split('=')[0] !== name).join(';');
    }
  };
  const window = {
    location: { href: 'https://www.mariajosevillasante.cl/folder/index.html?email=private@example.org#secret', hostname: 'www.mariajosevillasante.cl', pathname: '/folder/index.html' },
    localStorage: {
      getItem: name => { if (storageFails) throw Error('blocked'); return storedValues.get(name) ?? null; },
      setItem: (name, value) => { if (storageFails || writeFails) throw Error('blocked'); storedValues.set(name, value); },
      removeItem: name => { if (storageFails || removeFails) throw Error('blocked'); storedValues.delete(name); }
    },
    addEventListener: (name, fn) => { listeners[name] = fn; },
    requestAnimationFrame: fn => fn(),
    setTimeout: (fn, ms) => { const id = {}; timers.set(id, { fn, ms }); return id; },
    clearTimeout: id => timers.delete(id)
  };
  class Clock extends Date { static now() { return clock; } }
  const context = vm.createContext({ window, document, URL, Date: Clock });
  const run = source => vm.runInContext(source, context);
  run(analyticsSource);
  run(consentSource);
  return {
    window, document, scripts, deletions, panel, main, accept, reject, footer, close, heading, timers, storedValues,
    storageError: content.appended[0],
    run, advance: amount => { clock += amount; },
    emit: (name, event = {}) => listeners[name](event),
    commands: () => Array.from(window.dataLayer || [], item => Array.from(item))
  };
}

function preference(analytics, savedAt = Date.now()) {
  return JSON.stringify({ version: 1, analytics, savedAt, expiresAt: savedAt + lifetime });
}

test('no choice: no SDK, dataLayer or Google consent ping; controls remain available', () => {
  const env = environment();
  assert.equal(env.scripts.length, 0);
  assert.equal(env.window.dataLayer, undefined);
  assert.equal(env.window[disableKey], true);
  assert.equal(env.panel.hidden, false);
  assert.equal(env.footer.hidden, false);
});

test('reject persists a minimal preference and stays blocked on the next page', () => {
  const env = environment();
  env.reject.click();
  const stored = env.storedValues.get(key);
  assert.deepEqual(Object.keys(JSON.parse(stored)).sort(), ['analytics', 'expiresAt', 'savedAt', 'version']);
  assert.equal(JSON.parse(stored).analytics, false);
  assert.equal(env.scripts.length, 0);
  assert.equal(env.panel.hidden, true);
  assert.equal(environment({ stored }).scripts.length, 0);
});

test('accept loads once, configures once, denies advertising and strips URL parameters', () => {
  const env = environment();
  env.accept.click();
  env.accept.click();
  assert.equal(env.scripts.length, 1);
  assert.equal(env.scripts[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-W0ETPFC8LH');
  assert.equal(env.commands().filter(item => item[0] === 'config').length, 0);
  env.scripts[0].onload();
  env.scripts[0].onload();
  const commands = env.commands();
  assert.deepEqual(commands.map(item => item[0]), ['consent', 'consent', 'js', 'config']);
  for (const type of ['ad_storage', 'ad_user_data', 'ad_personalization', 'personalization_storage']) {
    assert.equal(commands[0][2][type], 'denied');
    assert.equal(commands[1][2][type], 'denied');
  }
  assert.equal(commands[1][2].analytics_storage, 'granted');
  const config = commands[3][2];
  assert.equal(config.allow_google_signals, false);
  assert.equal(config.allow_ad_personalization_signals, false);
  assert.equal(config.cookie_expires, lifetime / 1000);
  assert.equal(config.cookie_update, false);
  assert.equal(config.page_location, 'https://www.mariajosevillasante.cl/folder/index.html');
  assert.equal(config.page_referrer, 'https://example.org/source');
});

test('withdraw during download prevents configuration; reaccept initializes once', () => {
  const env = environment();
  env.accept.click();
  env.reject.click();
  env.scripts[0].onload();
  assert.equal(env.window[disableKey], true);
  assert.equal(env.commands().filter(item => item[0] === 'config').length, 0);
  env.accept.click();
  assert.equal(env.scripts.length, 1);
  assert.equal(env.commands().filter(item => item[0] === 'config').length, 1);
});

test('withdraw after loading inhibits immediately; reaccept never duplicates config', () => {
  const env = environment();
  env.accept.click(); env.scripts[0].onload(); env.reject.click();
  assert.equal(env.window[disableKey], true);
  assert.equal(env.commands().filter(item => item[0] === 'consent').length, 2);
  env.accept.click();
  assert.equal(env.window[disableKey], false);
  assert.equal(env.commands().filter(item => item[0] === 'config').length, 1);
});

test('legacy analytics cookies are removed for host, parent domains and paths; unrelated cookies remain', () => {
  const env = environment({ cookie: '_ga=old; _ga_W0ETPFC8LH=session; necessary=keep' });
  assert.equal(env.document.cookie.trim(), 'necessary=keep');
  assert.ok(env.deletions.every(item => item.disabled));
  for (const suffix of ['Path=/', 'Domain=www.mariajosevillasante.cl', 'Domain=mariajosevillasante.cl', 'Path=/folder']) {
    assert.ok(env.deletions.some(item => item.value.includes(suffix)), suffix);
  }
});

test('storage denied: current-page choice works, and rejection still inhibits GA', () => {
  const env = environment({ storageFails: true });
  env.accept.click(); env.scripts[0].onload(); env.emit('focus');
  assert.equal(env.window[disableKey], false);
  env.reject.click(); env.emit('focus');
  assert.equal(env.window[disableKey], true);
});

test('valid accepted preference activates on another page', () => {
  const now = Date.now();
  const env = environment({ stored: preference(true, now), now });
  assert.equal(env.scripts.length, 1);
  env.scripts[0].onload();
  assert.equal(env.commands().filter(item => item[0] === 'config').length, 1);
  assert.equal(env.panel.hidden, true);
});

test('failed rejection persistence removes an older stored acceptance', () => {
  const now = Date.now();
  const env = environment({ stored: preference(true, now), now, writeFails: true });
  env.reject.click();
  assert.equal(env.window[disableKey], true);
  assert.equal(env.storedValues.has(key), false);
});

test('blocked cookie access does not break rejection or preference controls', () => {
  const env = environment({ cookiesFail: true });
  env.reject.click();
  assert.equal(env.window[disableKey], true);
  env.footer.click();
  assert.equal(env.panel.hidden, false);
});

test('malformed, expired, future, wrong-version and non-boolean preferences fail closed', () => {
  const now = Date.now();
  const valid = JSON.parse(preference(true, now));
  const cases = ['invalid', 'null', '{}',
    JSON.stringify({ ...valid, analytics: 'true' }),
    JSON.stringify({ ...valid, version: 2 }),
    JSON.stringify({ ...valid, savedAt: now + 1000 }),
    JSON.stringify({ ...valid, expiresAt: now }),
    JSON.stringify({ ...valid, expiresAt: now + lifetime + 1 })];
  for (const stored of cases) assert.equal(environment({ stored, now }).scripts.length, 0, stored);
});

test('expiry disables an open page without overflowing browser timeouts', () => {
  const now = Date.now();
  const env = environment({ stored: preference(true, now), now });
  assert.ok([...env.timers.values()].every(timer => timer.ms <= 86400000));
  env.advance(lifetime + 1); env.emit('focus');
  assert.equal(env.window[disableKey], true);
  assert.equal(env.panel.hidden, false);
  assert.equal(env.storedValues.has(key), false);
});

test('exactly 180 days: expired acceptance and rejection are deleted on the next visit', () => {
  const now = Date.now();
  for (const analytics of [true, false]) {
    const env = environment({ stored: preference(analytics, now - lifetime), now });
    assert.equal(env.storedValues.has(key), false);
    assert.equal(env.window[disableKey], true);
    assert.equal(env.panel.hidden, false);
    assert.equal(env.scripts.length, 0);
  }
});

test('timer expiry removes the record without moving focus away from the form', () => {
  const now = Date.now();
  const env = environment({ stored: preference(true, now), now });
  const editingField = { tagName: 'TEXTAREA' };
  env.document.activeElement = editingField;
  const timer = [...env.timers.values()][0];
  env.advance(lifetime);
  timer.fn();
  assert.equal(env.window[disableKey], true);
  assert.equal(env.storedValues.has(key), false);
  assert.equal(env.document.activeElement, editingField);
});

test('a new consent version deletes the old choice and asks again', () => {
  const now = Date.now();
  const old = JSON.parse(preference(true, now));
  old.version = 0;
  const env = environment({ stored: JSON.stringify(old), now });
  assert.equal(env.storedValues.has(key), false);
  assert.equal(env.scripts.length, 0);
  assert.equal(env.panel.hidden, false);
});

test('expired storage that cannot be removed never enables GA and shows an accessible error', () => {
  const now = Date.now();
  const env = environment({ stored: preference(true, now - lifetime), now, removeFails: true });
  assert.equal(env.scripts.length, 0);
  assert.equal(env.window[disableKey], true);
  assert.equal(env.storageError.hidden, false);
  assert.equal(env.storageError.attributes.role, 'status');
  assert.match(env.storageError.textContent, /No se pudieron eliminar/);
});

test('failed save keeps the inline panel open with visible error, choice and keyboard focus', () => {
  const env = environment({ writeFails: true });
  env.reject.click();
  assert.equal(env.window[disableKey], true);
  assert.equal(env.panel.hidden, false);
  assert.equal(env.storageError.hidden, false);
  assert.equal(env.storageError.attributes.tabindex, '-1');
  assert.equal(env.document.activeElement, env.storageError);
  assert.match(env.storageError.textContent, /repetirla en otra/);
  env.window.localStorage.setItem = (name, value) => env.storedValues.set(name, value);
  env.reject.click();
  assert.equal(env.storageError.hidden, true);
  assert.equal(env.panel.hidden, true);
});

test('read failures are explained visibly and the notice is in the main content flow', () => {
  const env = environment({ storageFails: true });
  assert.equal(env.main.firstChild, env.panel);
  assert.equal(env.storageError.hidden, false);
  assert.match(env.storageError.textContent, /leer tus preferencias/);
  assert.equal(env.scripts.length, 0);
});

test('other-tab rejection, storage.clear and BFCache restore use the current preference', () => {
  const now = Date.now();
  const env = environment({ stored: preference(true, now), now });
  env.storedValues.set(key, preference(false, now));
  env.emit('storage', { key });
  assert.equal(env.window[disableKey], true);
  env.storedValues.set(key, preference(true, now)); env.emit('pageshow');
  assert.equal(env.window[disableKey], false);
  env.storedValues.clear(); env.emit('storage', { key: null });
  assert.equal(env.window[disableKey], true);
});

test('preferences restore focus and repeated local scripts do not duplicate the controller', () => {
  const env = environment();
  env.reject.click(); env.footer.click();
  assert.equal(env.document.activeElement, env.heading);
  assert.equal(env.heading.scrolledIntoView, true);
  env.close.click();
  assert.equal(env.document.activeElement, env.footer);
  assert.equal(env.footer.scrolledIntoView, true);
  env.run(analyticsSource); env.run(consentSource); env.accept.click();
  assert.equal(env.scripts.length, 1);
});

test('all six content pages use ordered local scripts and offer policy/preferences without unconditional GA', () => {
  let originalFooter;
  for (const name of ['index.html', 'que-comer.html', 'calculadora-proteinas.html', 'valores-economicos.html', 'thanks.html', 'privacidad.html']) {
    const html = fs.readFileSync(path.join(root, name), 'utf8');
    assert.doesNotMatch(html, /<script[^>]+src=["']https?:\/\/(?:www\.)?(?:googletagmanager|google-analytics)\./i, name);
    for (const script of ['google-analytics.js', 'privacy-consent.js']) {
      assert.equal(html.split(`src="assets/js/${script}"`).length - 1, 1, name);
      assert.ok(html.includes(`data-cfasync="false" src="assets/js/${script}" defer`));
    }
    assert.ok(html.indexOf('google-analytics.js') < html.indexOf('privacy-consent.js'));
    assert.match(html, /<footer[\s\S]*href="\/privacidad\.html"[\s\S]*data-privacy-settings/);
    assert.equal((html.match(/href="assets\/css\/main\.min\.css(?:\?[^\"]*)?"/g) || []).length, 1);
    assert.doesNotMatch(html, /assets\/css\/privacy\.css/);
    assert.equal((html.match(/src="assets\/js\/main\.js"/g) || []).length, 1);
    const footer = html.match(/<footer\b[\s\S]*?<\/footer>/)[0]
      .replace(/ aria-current="page"/g, '').replace(/\s+/g, ' ');
    if (!originalFooter) originalFooter = footer;
    assert.equal(footer, originalFooter, `Same original footer in ${name}`);
    assert.match(html, /href="assets\/vendor\/bootstrap-icons\/bootstrap-icons.min.css"/);
  }
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(index, /action="https:\/\/formsubmit\.co\/07209e018a1f7fad06770ae123690175" method="POST"/);
  assert.match(index, /name="_next" value="https:\/\/mariajosevillasante\.cl\/thanks\.html"/);
  assert.match(index, /aria-describedby="contact-privacy"/);
  assert.ok(fs.existsSync(path.join(root, 'thanks.html')));
  assert.match(fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8'), /https:\/\/mariajosevillasante.cl\/privacidad.html/);
});

const authorizationText = 'Autorizo a María José Villasante — MJVT Estrategia Digital a tratar los datos que envío exclusivamente para responder mi consulta.';

// These inspect the HTML contract, not native browser validity or form delivery.
function contactMarkup() {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const form = html.match(/<form\b[\s\S]*?<\/form>/i)?.[0];
  assert.ok(form, 'Contact form exists');
  return form;
}

function attributes(tag) {
  const result = Object.create(null);
  const body = tag.replace(/^<\/?[\w-]+/, '').replace(/\/?>$/, '');
  for (const match of body.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    result[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return result;
}

test('contact authorization is a required unchecked native control with a separate privacy link', () => {
  const form = contactMarkup();
  const inputs = [...form.matchAll(/<input\b[^>]*>/gi)].map(match => attributes(match[0]));
  const checkboxes = inputs.filter(input => input.type === 'checkbox');
  assert.equal(checkboxes.length, 1, 'One purpose-specific authorization');
  const checkbox = checkboxes[0];
  assert.equal(checkbox.name, 'autorizacion_contacto');
  assert.equal(inputs.filter(input => input.name === checkbox.name).length, 1, 'No duplicate hidden authorization value');
  assert.equal(checkbox.value, authorizationText);
  assert.ok(checkbox.id, 'Checkbox has an id for its label');
  assert.ok(Object.hasOwn(checkbox, 'required'));
  assert.equal(Object.hasOwn(checkbox, 'checked'), false, 'No authored preselection');
  assert.equal(Object.hasOwn(checkbox, 'disabled'), false);
  assert.equal(Object.hasOwn(checkbox, 'hidden'), false);
  assert.ok(!Object.hasOwn(checkbox, 'tabindex') || Number(checkbox.tabindex) >= 0, 'Native keyboard access is preserved');
  assert.notEqual(checkbox['aria-hidden'], 'true');

  const labels = [...form.matchAll(/<label\b[^>]*>[\s\S]*?<\/label>/gi)]
    .filter(match => attributes(match[0].match(/^<label\b[^>]*>/i)[0]).for === checkbox.id);
  assert.equal(labels.length, 1, 'One associated visible label');
  const label = labels[0][0];
  assert.ok(label.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').includes(authorizationText));
  assert.doesNotMatch(label, /<a\b/i, 'Reading the policy must not toggle authorization');
  const links = [...form.matchAll(/<a\b[^>]*>/gi)].map(match => attributes(match[0]));
  assert.ok(links.some(link => link.href?.startsWith('/privacidad.html')), 'Policy link remains outside the label');

  const descriptions = (checkbox['aria-describedby'] || '').trim().split(/\s+/).filter(Boolean);
  assert.ok(descriptions.length, 'Privacy information is associated with the checkbox');
  const ids = new Set([...form.matchAll(/<\w+\b[^>]*>/g)].map(match => attributes(match[0]).id).filter(Boolean));
  for (const id of descriptions) assert.ok(ids.has(id), `Description ${id} exists in the form`);
});

test('contact consent metadata names the reviewed text and policy without disabling native validation', () => {
  const form = contactMarkup();
  const fields = [...form.matchAll(/<input\b[^>]*>/gi)].map(match => attributes(match[0]));
  for (const [name, value] of [['version_autorizacion', 'contacto-v1'], ['version_politica', '1']]) {
    const matches = fields.filter(input => input.name === name);
    assert.equal(matches.length, 1, name);
    assert.equal(matches[0].type, 'hidden', name);
    assert.equal(matches[0].value, value, name);
    assert.equal(Object.hasOwn(matches[0], 'disabled'), false, name);
  }
  const formAttributes = attributes(form.match(/^<form\b[^>]*>/i)[0]);
  assert.equal(Object.hasOwn(formAttributes, 'novalidate'), false);
  const buttons = [...form.matchAll(/<button\b[^>]*>/gi)].map(match => attributes(match[0]));
  const submitters = buttons.filter(button => !button.type || button.type === 'submit');
  assert.ok(submitters.length, 'Native submission remains available');
  for (const button of submitters) {
    assert.equal(Object.hasOwn(button, 'disabled'), false, 'Submit button stays discoverable');
    assert.equal(Object.hasOwn(button, 'formnovalidate'), false);
  }
});

function policyMain() {
  const html = fs.readFileSync(path.join(root, 'privacidad.html'), 'utf8');
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  assert.ok(main, 'The policy document has a main element');
  return main;
}

test('public policy and form retain their independent reviewed versions without requiring private files', () => {
  const inputs = [...contactMarkup().matchAll(/<input\b[^>]*>/gi)].map(match => attributes(match[0]));
  assert.equal(inputs.find(input => input.name === 'autorizacion_contacto')?.value, authorizationText);
  assert.equal(inputs.find(input => input.name === 'version_autorizacion')?.value, 'contacto-v1');
  const currentMain = policyMain();
  const visiblePolicy = currentMain.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const visibleVersion = visiblePolicy.match(/Versión (\d+)\b/)?.[1];
  assert.equal(visibleVersion, '1', 'The first public policy is version 1');
  assert.equal(visibleVersion, inputs.find(input => input.name === 'version_politica')?.value,
    'The submitted policy version matches the visible policy');
  assert.match(currentMain, /<p>Versión 1 · Vigente desde el <time datetime="2026-11-15">15 de noviembre de 2026<\/time>\.<\/p>/,
    'The authorized first release has its explicit Chilean effective date');
  assert.ok(visiblePolicy.includes('El formulario envía junto con tu consulta la declaración de autorización y las versiones de su texto y de esta política'),
    'The policy describes submission rather than an externally verified receipt');
});

test('policy index names the real headings and preserves unique existing fragment targets', () => {
  const main = policyMain();
  const sidebar = main.match(/<nav\b[^>]*class="sidebar-nav"[^>]*>([\s\S]*?)<\/nav>/i);
  assert.ok(sidebar, 'A native index is available without JavaScript');
  assert.match(sidebar[0], /aria-label="Índice de la política de privacidad"/);
  const plain = text => text.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const headings = [...main.matchAll(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/gi)]
    .map(match => ({ id: attributes('<h2 ' + match[1] + '>').id, text: plain(match[2]) }));
  const links = [...sidebar[1].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)]
    .map(match => ({ id: attributes('<a ' + match[1] + '>').href?.slice(1), text: plain(match[2]) }));
  assert.equal(headings.length, 6);
  assert.deepEqual(links, headings, 'Every index entry is an actual policy heading in order');
  const ids = [...main.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'Fragment targets are unique');
  for (const id of ['contacto', 'cookies', 'derechos']) assert.ok(ids.includes(id), 'Existing inbound fragment: ' + id);
  for (const heading of headings) assert.ok(heading.id && ids.includes(heading.id));
});

// Internal archives deliberately stay outside Git. The public contract above is
// always checked, including in a fresh clone that has no local documentation.
const historyRoot = 'docs/privacidad/';
test('optional local privacy archives match the current reviewed policy and preserve older drafts', {
  skip: !fs.existsSync(path.join(root, historyRoot)) && 'Private archives are not present in this clone'
}, () => {
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const recordedText = read(historyRoot + 'autorizacion-contacto-v1.txt').trimEnd();
  assert.equal(recordedText, authorizationText, 'The local recorded authorization is the approved text');
  assert.equal(read(historyRoot + 'politica-publica-v1-definitiva-2026-11-15.html.txt'), policyMain(),
    'The local current policy candidate preserves the complete main fragment');
  const legalBlocks = source => [...source.matchAll(/<(h[12]|p|ul)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map(match => [match[1], match[2]]);
  const current = legalBlocks(policyMain());
  const approved = legalBlocks(read(historyRoot + 'politica-publica-v1-diseno-2026-11-15.html.txt'));
  assert.equal(current.length, approved.length);
  assert.equal(current[1][0], 'p');
  // Only the version/date paragraph changes for the expressly authorized release;
  // its complete content is asserted above. Every other block stays literal.
  assert.deepEqual(current.filter((_, index) => index !== 1), approved.filter((_, index) => index !== 1),
    'Publication preserves every approved legal block except its authorized date metadata');
  const history = read(historyRoot + 'HISTORIAL.md');
  for (const name of ['politica-v1.html.txt', 'politica-v2.html.txt', 'politica-v3.html.txt', 'politica-v3-revision-2026-11-15.html.txt', 'politica-v3-seguridad-2026-11-15.html.txt', 'politica-publica-v1-prepublicacion.html.txt', 'politica-publica-v1-revision-2026-11-15.html.txt', 'politica-publica-v1-diseno-2026-11-15.html.txt', 'politica-publica-v1-definitiva-2026-11-15.html.txt', 'autorizacion-contacto-v1.txt']) {
    assert.ok(history.includes(name), `The history references ${name}`);
    assert.ok(fs.existsSync(path.join(root, historyRoot, name)), `Recorded file ${name} exists`);
  }
});

test('Pages excludes repository-only files while Git keeps source and tests separate from private notes', () => {
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const config = read('_config.yml');
  const excludeBlock = config.match(/^exclude:\s*\n((?:[ \t]+[^\n]*\n?)*)/m)?.[1];
  assert.ok(excludeBlock, 'Branch-based Jekyll has an explicit exclusion list');
  const excluded = [...excludeBlock.matchAll(/^[ \t]+-[ \t]+(?:'([^']+)'|"([^"]+)"|([^#\n]+))/gm)]
    .map(match => (match[1] ?? match[2] ?? match[3]).trim().replace(/\/$/, ''));
  for (const name of ['tests', 'README.md', 'AGENTS.md', 'docs', 'assets/scss', 'privado.txt']) {
    assert.ok(excluded.includes(name), `Pages excludes ${name}`);
  }
  assert.ok(excluded.includes('**/.DS_Store'), 'Pages excludes macOS metadata at every depth');
  for (const name of ['index.html', 'privacidad.html', 'thanks.html', 'que-comer.html', 'calculadora-proteinas.html', 'valores-economicos.html',
    'CNAME', 'robots.txt', 'sitemap.xml', 'assets/css/main.min.css',
    'assets/js/main.js', 'assets/js/google-analytics.js', 'assets/js/privacy-consent.js',
    'assets/vendor/swiper/swiper-bundle.min.js', 'assets/vendor/swiper/swiper-bundle.min.css']) {
    assert.ok(fs.existsSync(path.join(root, name)), `Published runtime resource exists: ${name}`);
    assert.ok(!excluded.some(entry => name === entry || name.startsWith(entry + '/')),
      `Pages preserves ${name}`);
  }
  assert.equal(fs.existsSync(path.join(root, '.nojekyll')), false,
    'Jekyll exclusions must not be bypassed by .nojekyll');
  const ignored = read('.gitignore').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  for (const entry of ['/AGENTS.md', '/docs/', '.DS_Store']) {
    assert.ok(ignored.includes(entry), `Private local files stay ignored: ${entry}`);
  }
  for (const entry of ['README.md', '/README.md', 'tests', '/tests', 'tests/', '/tests/']) {
    assert.equal(ignored.includes(entry), false, `Public repository files are not ignored: ${entry}`);
  }
});

test('privacy and thanks reuse the original header and styles are compiled from the SCSS graph', () => {
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const header = name => read(name).match(/<header\b[\s\S]*?<\/header>/)[0]
    .replace(/href="#/g, 'href="/#').replace(/ class="active"/g, '').replace(/\s+/g, ' ');
  for (const name of ['privacidad.html', 'thanks.html']) assert.equal(header(name), header('index.html'), name);
  for (const name of ['index.html', 'privacidad.html', 'thanks.html']) {
    assert.match(header(name), /<button type="button" class="mobile-nav-toggle/);
    assert.match(header(name), /aria-controls="navmenu-links" aria-expanded="false"/);
    assert.doesNotMatch(read(name), /privacy-page-nav|main\.min\.js/);
  }
  assert.equal(fs.existsSync(path.join(root, 'assets/css/privacy.css')), false);
  const imports = read('assets/scss/main.scss') + read('assets/scss/_sections.scss');
  for (const source of ['layouts/_privacy-consent.scss', 'sections/_privacidad.scss', 'layouts/_footer.scss', 'sections/_contacto.scss', '_accessibility.scss']) {
    assert.ok(imports.includes(`@use './${source}'`), source);
  }
  const css = read('assets/css/main.min.css');
  assert.equal((css.match(/(?:^|[{}])\.privacy-notice\{/g) || []).length, 2); // Base plus mobile padding.
  // Count base rules separately from responsive/print overrides, which now also
  // adjust the document's container without duplicating its base stylesheet.
  const selectors = [];
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@charset[^;]*;/gi, '');
  let depth = 0, start = 0;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '{') {
      if (depth === 0) selectors.push(source.slice(start, i).trim());
      depth++;
    } else if (source[i] === '}' && --depth === 0) start = i + 1;
  }
  assert.equal(selectors.filter(selector => selector === '.privacy-document').length, 1);
  assert.doesNotMatch(css, /privacy-page-nav/);
});

test('all content pages expose a native separate submenu disclosure and a usable no-script navigation contract', () => {
  const pages=['index.html','privacidad.html','thanks.html','que-comer.html','calculadora-proteinas.html','valores-economicos.html'];
  let original;
  for(const page of pages) {
    const html=fs.readFileSync(path.join(root,page),'utf8').replace(/<!--[\s\S]*?-->/g,'');
    const nav=html.match(/<nav\b[^>]*id="navmenu"[\s\S]*?<\/nav>/)?.[0];
    assert.ok(nav,'Shared navigation exists '+page);
    const dropdown=nav.match(/<li class="dropdown">([\s\S]*?)<\/ul>\s*<\/li>/)?.[1];
    assert.ok(dropdown,'Mini Soluciones submenu exists '+page);
    const parent=dropdown.match(/^\s*<a\b[^>]*>[\s\S]*?<\/a>/)?.[0];
    assert.ok(parent,'The parent remains a real section link '+page);
    assert.match(attributes(parent.match(/^\s*<a\b[^>]*>/)[0]).href,/^(?:\/)?#mini_soluciones$/);
    assert.doesNotMatch(parent,/<button\b|toggle-dropdown/,'Link and disclosure must not be nested interactive controls '+page);
    const buttons=[...dropdown.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)];
    assert.equal(buttons.length,1,'One native disclosure '+page);
    const button=attributes(buttons[0][0].match(/^<button\b[^>]*>/)[0]);
    assert.equal(button.type,'button');
    assert.ok(button.class.split(/\s+/).includes('toggle-dropdown'));
    assert.equal(button['aria-expanded'],'false','Initial state is unexpanded '+page);
    assert.ok(button['aria-label']?.trim(),'Disclosure has an accessible name '+page);
    assert.ok(!Object.hasOwn(button,'tabindex') || Number(button.tabindex)>=0,'Disclosure remains keyboard reachable '+page);
    assert.equal(button['aria-controls'],'navmenu-mini-soluciones');
    const submenu=dropdown.match(/<ul\b[^>]*>/)?.[0];
    assert.equal(attributes(submenu).id,button['aria-controls'],'Controlled submenu exists '+page);
    assert.equal(Object.hasOwn(attributes(submenu),'hidden'),false,'HTML keeps submenu available before JS '+page);
    assert.equal((dropdown.match(/<a\b/g)||[]).length,4,'Parent and three real destinations remain '+page);
    const normalized=[...nav.matchAll(/<a\b[^>]*>/g)].map(match=>attributes(match[0]).href.replace(/^#/, '/#'));
    if(!original)original=normalized;
    assert.deepEqual(normalized,original,'All six pages share the same navigation destinations '+page);
  }
});


test('thanks confirms receipt without an inert button and preserves meaningful navigation', () => {
  const html = fs.readFileSync(path.join(root, 'thanks.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  assert.ok(main, 'The confirmation has a main element');
  assert.match(main, /<h1\b[^>]*>[\s\S]*?(?:Gracias|recibid)/i, 'The confirmation is a heading');
  assert.doesNotMatch(main, /<button\b|<input\b|role=["']button["']|class=["'][^"']*\bbtn(?:-|\b)/i,
    'Confirmation content does not pretend to be an active control');
  for (const match of html.matchAll(/<a\b[^>]*>/gi)) {
    const link = attributes(match[0]);
    assert.ok(link.href && !/^(?:#$|javascript:)/i.test(link.href), 'Every authored link has a real destination');
  }
  assert.match(html, /<meta name="robots" content="noindex, follow">/, 'Thank-you stays excluded from indexing');
});

test('privacy local fragment links resolve to visible sections', () => {
  const html = fs.readFileSync(path.join(root, 'privacidad.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const ids = new Set([...html.matchAll(/<\w+\b[^>]*>/g)].map(match => attributes(match[0]).id).filter(Boolean));
  for (const match of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = attributes(match[0]).href || '';
    const fragment = href.match(/^(?:\/privacidad\.html)?#(.+)$/)?.[1];
    if (fragment) assert.ok(ids.has(decodeURIComponent(fragment)), 'Policy anchor exists: ' + href);
  }
  assert.doesNotMatch(html, /href=["'](?:\/privacidad\.html)?#pendientes["']/i);
});
