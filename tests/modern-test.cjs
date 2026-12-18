// iOS 16/17 behaviour: CSS the engine already supports is left alone, only
// missing features (here: anchor positioning) are rewritten. Settings from
// the native side (__smEnv) can turn features or the whole tweak off.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require(path.join(__dirname, '../web/node_modules/jsdom'));
const poly = fs.readFileSync(path.join(__dirname, '../web/polyfill16.min.js'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, '../web/smfix.min.js'), 'utf8');

const files = {
  'https://site.test/app.css': '@layer base{body{color:oklch(0.7 0.1 200)}}.card{&:hover{color:red}}@media (width>=48rem){.md{display:grid}}.x:has(.y){color:light-dark(red,blue)}',
  'https://site.test/menu.css': '.btn{anchor-name:--b}.menu{position-anchor:--b;top:anchor(bottom)}',
};
const html = `<!doctype html><html><head>
<link rel="stylesheet" href="https://site.test/app.css">
<link rel="stylesheet" href="https://site.test/menu.css">
</head><body><button class="btn">b</button><div class="menu">m</div></body></html>`;

// Safari 17.4 as far as CSS goes: everything here except anchor positioning
// and light-dark() (17.5)
const MODERN = (t) => !/anchor|light-dark/.test(t);

function page(env) {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    beforeParse(w) {
      w.fetch = (u) => Promise.resolve({ text: () => Promise.resolve(files[u] || '') });
      w.CSS = { supports: MODERN, escape: (s) => s };
      w.CSSLayerBlockRule = function () {};
      w.CSSContainerRule = function () {};
      w.CSSPropertyRule = function () {};
      w.matchMedia = () => ({ matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      w.__smEnv = env;
      w.requestAnimationFrame = (f) => setTimeout(f, 16);
    },
  });
  const w = dom.window;
  w.eval(poly);
  w.eval(runtime);
  return w;
}

const styles = (w) => [...w.document.querySelectorAll('style[data-smcss]')].map((s) => s.textContent).join('\n');

// 1. iOS 17.4: app.css needs nothing but light-dark(); menu.css needs anchors
const w1 = page({ v: 'test', ios: 17.4 });
// 2. Turned off in Settings: nothing is added at all
const w2 = page({ v: 'test', ios: 17.4, on: false });
// 3. CSS fixes switched off: no rewritten styles
const w3 = page({ v: 'test', ios: 17.4, css: false });

setTimeout(() => {
  const out = styles(w1);
  // native layers, nesting, oklch and range queries are kept as written
  assert(/@layer base/.test(out), 'layers kept: ' + out);
  assert(/oklch\(/.test(out), 'oklch kept');
  assert(/&:hover/.test(out), 'nesting kept');
  assert(/width>=48rem|width >= 48rem/.test(out), 'range query kept');
  assert(/:has\(\.y\)/.test(out), ':has kept');
  // light-dark() is missing in 17.4, so it was converted
  assert(!/light-dark\(/.test(out), 'light-dark converted');
  assert.strictEqual(w1.__smmain, 1);

  assert.strictEqual(w2.__smmain, 1);
  assert.strictEqual(w2.__ls15poly, undefined, 'polyfills skipped when off');
  assert.strictEqual(styles(w2), '', 'no styles when off');

  assert.ok(!/@layer|light-dark/.test(styles(w3)), 'no CSS rewrites when CSS fixes are off');
  console.log('modern ok');
  process.exit(0);
}, 400);
