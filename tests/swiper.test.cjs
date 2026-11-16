// Local vendor regression checks. Node built-ins only; no browser or network calls.
// https://github.com/nolimits4web/swiper/security/advisories/GHSA-hmx5-qpq5-p643
// Filter-bypass follow-up: https://github.com/nolimits4web/swiper/issues/8189
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const source = read('assets/vendor/swiper/swiper-bundle.min.js');
const stylesheet = read('assets/vendor/swiper/swiper-bundle.min.css');
const expectedVersion = '14.4.0';
const marker = '__mjvt_swiper_security_probe__';

function isolatedBundle() {
  // Do not inject the parent's Object, Array, or other mutable built-ins.
  const context = vm.createContext({});
  const run = script => vm.runInContext(script, context, { timeout: 2000 });
  vm.runInContext(source, context, {
    filename: 'assets/vendor/swiper/swiper-bundle.min.js',
    timeout: 2000
  });
  assert.equal(run('typeof Swiper'), 'function');
  assert.equal(run('typeof Swiper.extendDefaults'), 'function');
  return run;
}

test('local JavaScript and CSS are the same pinned Swiper release', () => {
  const version = content => content.slice(0, 500).match(/\bSwiper\s+(\d+\.\d+\.\d+)\b/)?.[1];
  assert.equal(version(source), expectedVersion, 'JavaScript vendor version');
  assert.equal(version(stylesheet), expectedVersion, 'CSS vendor version');
});

function assertSafeMerge(override) {
  const parentIndexOf = Array.prototype.indexOf;
  const parentFilter = Array.prototype.filter;
  assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, marker), false);

  const run = isolatedBundle();
  const payload = JSON.stringify({
    ['__proto__']: { [marker]: 'polluted' },
    constructor: { prototype: { [marker]: 'polluted' } },
    prototype: { [marker]: 'polluted' },
    mjvtSafeMerge: { enabled: true, nested: { count: 2 } }
  });
  const result = JSON.parse(run(`
    (() => {
      const originalIndexOf = Array.prototype.indexOf;
      const originalFilter = Array.prototype.filter;
      try {
        ${override}
        Swiper.extendDefaults(JSON.parse(${JSON.stringify(payload)}));
        const polluted = Object.prototype.hasOwnProperty.call(Object.prototype, ${JSON.stringify(marker)});
        const safe = Swiper.extendedDefaults.mjvtSafeMerge;
        return JSON.stringify({ polluted, enabled: safe.enabled, count: safe.nested.count });
      } finally {
        Array.prototype.indexOf = originalIndexOf;
        Array.prototype.filter = originalFilter;
        delete Object.prototype[${JSON.stringify(marker)}];
      }
    })()
  `));

  assert.equal(Array.prototype.indexOf, parentIndexOf, 'Parent indexOf must be unchanged');
  assert.equal(Array.prototype.filter, parentFilter, 'Parent filter must be unchanged');
  assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, marker), false, 'Parent prototype must be unchanged');
  assert.deepEqual(result, { polluted: false, enabled: true, count: 2 });
}

test('malicious merge keys are ignored while normal nested options still merge', () => {
  assertSafeMerge('');
});

test('GHSA-hmx5-qpq5-p643: overriding indexOf cannot bypass the merge guard', () => {
  assertSafeMerge('Array.prototype.indexOf = () => -1;');
});

test('incomplete-fix variant: overriding filter cannot bypass the merge guard', () => {
  assertSafeMerge('Array.prototype.filter = function () { return this; };');
});

test('the existing badge carousel keeps its responsive settings and local bundle paths', () => {
  const html = read('index.html');
  const configs = [...html.matchAll(/<script\b[^>]*class="swiper-config"[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(configs.length, 1, 'One existing carousel configuration');
  const config = JSON.parse(configs[0][1]);
  assert.equal(config.loop, false);
  assert.equal(config.speed, 600);
  assert.equal(config.slidesPerView, 'auto');
  assert.deepEqual(config.pagination, { el: '.swiper-pagination', type: 'bullets', clickable: true });
  assert.deepEqual(config.breakpoints, {
    320: { slidesPerView: 2, spaceBetween: 40 },
    480: { slidesPerView: 3, spaceBetween: 60 },
    640: { slidesPerView: 4, spaceBetween: 80 },
    992: { slidesPerView: 6, spaceBetween: 120 }
  });
  assert.ok((html.match(/class="swiper-slide"/g) || []).length >= 6, 'Enough badges for the widest breakpoint');

  for (const name of ['index.html', 'que-comer.html', 'calculadora-proteinas.html', 'valores-economicos.html', 'thanks.html']) {
    const page = read(name);
    assert.equal((page.match(/src="assets\/vendor\/swiper\/swiper-bundle\.min\.js"/g) || []).length, 1, name);
    assert.match(page, /href="assets\/vendor\/swiper\/swiper-bundle\.min\.css"/, name);
    assert.doesNotMatch(page, /(?:src|href)="https?:\/\/[^\"]*swiper/i, name);
  }
  assert.doesNotMatch(read('privacidad.html'), /(?:src|href)="assets\/vendor\/swiper\//);
});
