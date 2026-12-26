// Collects page errors and SafariModernizer notes. Add #smdebug to a page's
// address to see them in a panel (Safari 15 has no console on the phone).
import { getLevel, setSiteLevel, recentFreezes, getRealUA, setSiteUA } from './safety.js';
import { recentScripts } from './strictdynamic.js';
import { flag, version, iosVersion } from './env.js';

const logs = [];

// Also copy each note to the phone's system log (read with a USB log tool),
// since browsers other than Safari can't be inspected on iOS 15
let sent = 0;
function toSyslog(msg) {
  if (!flag('syslog') || sent++ > 300) return;
  try {
    const b = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.__smcss;
    if (b) b.postMessage({ op: 'log', host: location.host, msg: String(msg).slice(0, 400) }).catch(() => {});
  } catch (e) {}
}

// Repeated messages with the same key are counted instead of repeated
const byKey = new Map();
export function smlogOnce(key, msg) {
  const e = byKey.get(key);
  if (e) { e.n++; e.msg = e.base + ' (x' + e.n + ')'; render(); return; }
  const entry = { t: Date.now(), msg: String(msg), base: String(msg), n: 1 };
  byKey.set(key, entry);
  logs.push(entry);
  if (logs.length > 200) logs.shift();
  render();
  try { console.warn('[SafariModernizer] ' + msg); } catch (x) {}
  toSyslog(msg);
}

export function smlog(msg) {
  logs.push({ t: Date.now(), msg: String(msg) });
  if (logs.length > 200) logs.shift();
  render();
  try { console.warn('[SafariModernizer] ' + msg); } catch (e) {}
  toSyslog(msg);
}

let panel = null;
function wanted() { return /smdebug/i.test(location.hash); }

function render() {
  if (!panel) return;
  const list = panel.querySelector('ol');
  list.textContent = '';
  logs.forEach((l) => {
    const li = document.createElement('li');
    li.textContent = l.msg;
    list.appendChild(li);
  });
}

function fallbackCopy(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); done(); } catch (e) {}
  ta.remove();
}

function show() {
  if (panel || !document.body) return;
  panel = document.createElement('div');
  panel.setAttribute('data-smdebug', '');
  panel.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;max-height:55vh;overflow:auto;z-index:2147483647;' +
    'background:#111;color:#eee;font:12px/1.4 -apple-system,monospace;padding:10px 10px 10px 12px;border-radius:10px;box-shadow:0 4px 20px rgba(0,0,0,.5);-webkit-user-select:text;user-select:text';
  const head = document.createElement('div');
  head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-weight:600';
  head.textContent = 'Safari Modernizer log';
  const x = document.createElement('button');
  x.textContent = 'Close';
  x.style.cssText = 'font:inherit;background:#333;color:#eee;border:0;border-radius:6px;padding:4px 10px';
  x.onclick = () => { panel.remove(); panel = null; };
  const copy = document.createElement('button');
  copy.textContent = 'Copy';
  copy.style.cssText = x.style.cssText + ';margin-right:6px';
  copy.onclick = () => {
    const text = logs.map((l) => l.msg).join('\n') + (fz.textContent ? '\n' + fz.textContent : '') + '\nmode ' + getLevel() + (getRealUA() ? ', real browser ID' : '') + '\n' + location.href + '\n' + navigator.userAgent;
    const done = () => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1500); };
    try { navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done)); } catch (e) { fallbackCopy(text, done); }
  };
  const btns = document.createElement('div');
  btns.appendChild(copy);
  btns.appendChild(x);
  head.appendChild(btns);
  const ol = document.createElement('ol');
  ol.style.cssText = 'margin:0;padding-left:18px;word-break:break-word';
  panel.appendChild(head);

  // Per-site mode: 0 = all fixes, 1-2 = lighter, 3 = basic polyfills only
  const modes = document.createElement('div');
  modes.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 8px';
  const lbl = document.createElement('span');
  lbl.textContent = 'This site:';
  modes.appendChild(lbl);
  [['Full', 0], ['Light', 1], ['Lighter', 2], ['Basic', 3], ['Off', 4]].forEach(([name, n]) => {
    const b = document.createElement('button');
    b.textContent = name + (getLevel() === n ? ' \u2713' : '');
    b.style.cssText = 'font:inherit;border:0;border-radius:6px;padding:4px 9px;background:' + (getLevel() === n ? '#2f6f4f' : '#333') + ';color:#eee';
    b.onclick = () => { setSiteLevel(n).then(() => location.reload()); };
    modes.appendChild(b);
  });
  panel.appendChild(modes);

  // Browser ID this site sees: modern (Safari 18.6) or Safari's real one
  const ids = document.createElement('div');
  ids.style.cssText = modes.style.cssText;
  const lbl2 = document.createElement('span');
  lbl2.textContent = 'Browser ID:';
  ids.appendChild(lbl2);
  [['Modern', false], ['Real', true]].forEach(([name, real]) => {
    const on = getRealUA() === real;
    const b = document.createElement('button');
    b.textContent = name + (on ? ' \u2713' : '');
    b.style.cssText = 'font:inherit;border:0;border-radius:6px;padding:4px 9px;background:' + (on ? '#2f6f4f' : '#333') + ';color:#eee';
    b.onclick = () => { setSiteUA(real).then(() => location.reload()); };
    ids.appendChild(b);
  });
  panel.appendChild(ids);
  const hint = document.createElement('div');
  hint.style.cssText = 'margin:0 0 8px;color:#9aa';
  hint.textContent = 'All sites and apps: Settings \u2192 Safari Modernizer';
  panel.appendChild(hint);

  const fz = document.createElement('div');
  fz.style.cssText = 'margin:0 0 8px;color:#f0b35a';
  panel.appendChild(fz);
  recentFreezes().then((list) => {
    if (!list || !list.length) return;
    fz.textContent = 'Recent freezes: ' + list.slice(-5).reverse().map((e) =>
      e.host + ' (running: ' + (e.stage || 'unknown') + (e.lastDone ? '; last finished: ' + e.lastDone : '') +
      (e.escalated ? '; site set to mode ' + e.level : '; mode not changed') + ')').join(' \u2022 ');
  });
  panel.appendChild(ol);
  document.body.appendChild(panel);
  render();
}


// Stack text without the long query strings, and the hidden inner error that
// wrappers like Google's "Error in protected function" carry
function cleanStack(st, n) {
  return String(st || '').split('\n').slice(0, n).map((l) => l.replace(/\?[^\s:)]*/g, '?').trim()).join(' < ');
}
// For frames of code the tweak ran natively (their stack names the page, not
// the file): show the code around line:column in each such script that has it
function whereIn(stack, msg) {
  try {
    const list = window.__smEvals;
    if (!list || !list.length) return '';
    const nm = /evaluating '([^']{2,40})'/.exec(String(msg || ''));
    const needle = nm ? nm[1] : '';
    // frames of code the tweak ran itself (named after the page): line:column
    const frames = [];
    String(stack || '').split('\n').forEach((l) => {
      if (frames.length >= 2 || /user-script|native code/.test(l)) return;
      const m = /:(\d+):(\d+)\s*$/.exec(l);
      if (m) frames.push([+m[1], +m[2]]);
    });
    const out = [];
    frames.forEach(([L, C], fi) => {
      let pick = null;
      for (let i = 0; i < list.length; i++) {
        const lines = list[i].code.split('\n');
        const ln = lines[L - 1];
        if (ln === undefined || ln.length < C - 1) continue;      // this file has no such position
        if (needle && ln.slice(Math.max(0, C - 300), C + 300).indexOf(needle) >= 0) { pick = [i, ln]; break; }
        if (!pick) pick = [i, ln];
      }
      if (pick) {
        let o = '#' + fi + ' ' + list[pick[0]].name.replace(/^https?:\/\//, '').slice(-40) + ' ' + L + ':' + C + ' «' + pick[1].slice(Math.max(0, C - 130), C - 1) + '⟦' + pick[1].slice(C - 1, C + 90) + '»';
        // the property the message names, wherever it is used just before that point
        if (needle && fi === 0) {
          const ln = pick[1], seen = [];
          let at = ln.lastIndexOf(needle, C + 300);
          while (at >= 0 && at > C - 4000 && seen.length < 3) { seen.push(at); at = ln.lastIndexOf(needle, at - 1); }
          seen.forEach((x) => { o += ' ;; ' + needle + '@' + (x - C) + ' «' + ln.slice(Math.max(0, x - 110), x) + '⟦' + ln.slice(x, x + 90) + '»'; });
        }
        out.push(o);
      }
    });
    return out.length ? ' | code: ' + out.join(' ;; ') : '';
  } catch (x) { return ''; }
}
export function stackWhere(err) {
  try { return err && err.stack ? ' | ' + cleanStack(err.stack, 4).slice(0, 300) + whereIn(err.stack, err.message) : ''; } catch (e) { return ''; }
}
function causeOf(err) {
  try {
    const c = err && (err.cause || err.origin || err.error || err.originalError || err.innerError);
    if (!c || c === err) return '';
    return ' | cause: ' + (c.name || 'Error') + ': ' + String(c.message || c).slice(0, 100) + (c.stack ? ' < ' + cleanStack(c.stack, 4).slice(0, 300) + whereIn(c.stack, c.message) : '');
  } catch (x) { return ''; }
}

// Embedded pages (an artifact preview inside claude.ai, say) can't be read by
// the shake of the page around them, so each frame sends a short summary up
// to the top page, which adds it to the report.
const frameNotes = new Map();
function frameReport() {
  const WORDS = /isn.?t supported|not supported|unsupported|update to ios|ios\s*2\d|26\.2|browser.{0,20}(old|outdated)/i;
  const clip = (v, n) => String(v).replace(/\s+/g, ' ').slice(0, n);
  const around = (src, i) => src.slice(Math.max(0, i - 300), i + 400).replace(/\s+/g, ' ');
  const hits = [];
  let scanned = 0, total = 0;
  const send = () => {
    try {
      const o = { __sm: 'frame', host: location.host, href: clip(location.href, 140), t: [] };
      const T = (name, fn) => { let r; try { r = fn(); } catch (e) { r = 'ERR ' + (e && e.name); } o.t.push(name + ': ' + clip(r, 60)); };
      T('title', () => document.title);
      T('text', () => (document.body ? document.body.innerText : ''));
      T('size', () => innerWidth + 'x' + innerHeight);
      T('ua', () => navigator.userAgent.replace(/^Mozilla\/5\.0 /, ''));
      T('structuredClone/at/findLast/hasOwn', () => [typeof structuredClone, typeof [].at, typeof [].findLast, typeof Object.hasOwn].join(','));
      T('withResolvers/fromAsync/groupBy', () => [typeof Promise.withResolvers, typeof Array.fromAsync, typeof Object.groupBy].join(','));
      T('Set methods/iterator helpers', () => [typeof new Set().union, typeof (globalThis.Iterator && Iterator.prototype.map)].join(','));
      T('Segmenter/DurationFormat/Temporal', () => [typeof Intl.Segmenter, typeof Intl.DurationFormat, typeof globalThis.Temporal].join(','));
      T('CSS :has/nesting/oklch/@property', () => [CSS.supports('selector(:has(a))'), CSS.supports('selector(&)'), CSS.supports('color', 'oklch(50% .1 20)'), typeof CSS.registerProperty].join(','));
      T('CSS anchor/field-sizing/text-wrap/scope', () => [CSS.supports('anchor-name', '--a'), CSS.supports('field-sizing', 'content'), CSS.supports('text-wrap', 'balance'), typeof CSSScopeRule].join(','));
      T('view transitions/popover/dialog/webgpu', () => [typeof document.startViewTransition, 'popover' in HTMLElement.prototype, typeof HTMLDialogElement, typeof navigator.gpu].join(','));
      T('lookbehind/static block', () => { new RegExp('(?<=a)b'); try { new Function('class A{static{}}'); return 'ok'; } catch (e) { return 'regex ok, Function blocked'; } });
      o.scan = scanned + '/' + total;
      o.hits = hits.slice(0, 6);
      window.top.postMessage(o, '*');
    } catch (e) {}
  };
  const scan = () => {
    try {
      [...document.scripts].forEach((sc, n) => {
        if (sc.src) return;
        const src = sc.textContent || '', m = WORDS.exec(src);
        if (m && hits.length < 6) hits.push('inline #' + n + ' at ' + m.index + ': ' + around(src, m.index));
      });
      const urls = [...document.scripts].filter((x) => x.src).map((x) => x.src)
        .concat([...document.querySelectorAll('link[rel=modulepreload]')].map((x) => x.href)).filter((u, i, a) => a.indexOf(u) === i).slice(0, 40);
      total = urls.length;
      urls.forEach((u) => {
        fetch(u, { credentials: 'omit' }).then((r) => r.text()).then((txt) => {
          const all = new RegExp(WORDS.source, 'gi'); let m, k = 0;
          while ((m = all.exec(txt)) && k < 2) { k++; if (hits.length < 6) hits.push(u.split('/').pop().slice(0, 40) + ' at ' + m.index + ': ' + around(txt, m.index)); }
          scanned++;
        }, () => { scanned++; });
      });
    } catch (e) {}
  };
  const go = () => { send(); setTimeout(scan, 300); setTimeout(send, 2500); setTimeout(send, 6000); };
  if (document.readyState === 'complete') setTimeout(go, 800); else addEventListener('load', () => setTimeout(go, 800));
}
function frameListener() {
  addEventListener('message', (e) => {
    try {
      const d = e.data;
      if (!d || d.__sm !== 'frame' || frameNotes.size > 12 && !frameNotes.has(d.href)) return;
      frameNotes.set(d.href, {
        host: String(d.host).slice(0, 80), t: (d.t || []).slice(0, 16).map((x) => String(x).slice(0, 220)),
        scan: String(d.scan || '').slice(0, 12), hits: (d.hits || []).slice(0, 6).map((x) => String(x).slice(0, 800)),
      });
    } catch (x) {}
  });
}
let unhandledUndefined = 0;
export function startDebug() {
  if (window.top !== window) { frameReport(); return; }
  frameListener();
  smlog('Safari Modernizer ' + version + (iosVersion ? ' (iOS ' + iosVersion + ')' : '') + ' on ' + location.host);
  try { if (window.__smEnv && window.__smEnv.dbg) smlog('settings read: ' + JSON.stringify(window.__smEnv.dbg)); } catch (e) {}
  window.addEventListener('error', (e) => {
    if (e.target && e.target !== window && e.target.tagName) {
      const t = e.target;
      const u = String(t.src || t.href || '');
      const short = /^data:/i.test(u) ? 'data: URL' : u.replace(/^https?:\/\//, '').slice(0, 140);
      const extra = t.tagName === 'SCRIPT' ? ' [type=' + (t.type || 'classic') + (t.hasAttribute('nonce') || t.nonce ? ', has nonce' : ', NO nonce') + (t.async ? ', async' : '') + ']' : '';
      smlog('failed to load ' + t.tagName.toLowerCase() + ': ' + short + extra);
      return;
    }
    const f = String(e.filename || '').split('/').pop();
    const st = (e.error && e.error.stack ? ' | ' + cleanStack(e.error.stack, 4).slice(0, 300) : '') + causeOf(e.error);
    smlog('error: ' + e.message + (f ? ' (' + f.slice(0, 60) + ':' + e.lineno + ')' : '') + st);
  }, true);
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    if (r === undefined) { unhandledUndefined++; if (unhandledUndefined > 1) return; }
    const st = (r && r.stack ? ' | ' + cleanStack(r.stack, 4) + whereIn(r.stack) : '') + causeOf(r);
    smlog(('unhandled: ' + (r && (r.message || r.name) ? (r.name + ': ' + r.message) : String(r)) + st).slice(0, 2600));
  });
  // Scripts or styles blocked by the page's security policy
  // Repeats are counted. For blocked inline code, show where it came from and
  // the scripts the page added just before.
  document.addEventListener('securitypolicyviolation', (e) => {
    const pol = String(e.originalPolicy || e.violatedDirective || '');
    const polShort = (/'nonce-/.test(pol) ? 'nonce policy' : 'allowlist policy') + (/strict-dynamic/.test(pol) ? ' + strict-dynamic' : '');
    const what = e.blockedURI ? String(e.blockedURI).replace(/^https?:\/\//, '').slice(0, 100) : 'inline code or eval';
    const from = e.sourceFile ? String(e.sourceFile).replace(/^https?:\/\//, '').slice(0, 90) + ':' + e.lineNumber + ':' + e.columnNumber : 'unknown place';
    const key = 'csp|' + e.violatedDirective + '|' + what + '|' + from;
    let msg = 'blocked (' + e.violatedDirective + ', ' + polShort + (e.disposition === 'report' ? ', report only' : '') + '): ' + what + ' from ' + from + (e.sample ? ' «' + String(e.sample).slice(0, 60) + '»' : '');
    if (!e.blockedURI && !byKey.has(key)) {
      const recentOnes = recentScripts().filter((r) => Date.now() - r.t < 3000).slice(-3);
      if (recentOnes.length) msg += ' | just added: ' + recentOnes.map((r) => r.what + ' [' + r.type + ', ' + r.nonce + ']').join(' ; ');
    }
    smlogOnce(key, msg);
  }, true);
  // How this Safari handles nonces (no values are logged)
  let nonceDone = false;
  const nonceInfo = () => { if (nonceDone) return; try {
    const sc = document.createElement('script');
    const s0 = document.querySelector('script[nonce]');
    if (!s0) return;
    nonceDone = true;
    smlog('nonce support: script.nonce ' + ('nonce' in sc ? 'yes' : 'no') + ', element.nonce ' + ('nonce' in document.createElement('div') ? 'yes' : 'no') +
      '; page nonce script: attribute ' + (s0.getAttribute('nonce') ? 'visible' : 'hidden') + ', property ' + (s0.nonce ? 'set' : 'empty'));
  } catch (x) {} };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', nonceInfo); else nonceInfo();
  const check = () => { if (wanted()) show(); };
  window.SafariModernizerDebug = show;   // bookmarklet: javascript:SafariModernizerDebug()
  // Used by the native shake: everything the Copy button would copy, plus a
  // look at the page itself and a few feature checks
  window.SafariModernizerLogText = () => {
    const t0 = logs.length ? logs[0].t : 0;
    let t = logs.map((l) => '+' + ((l.t - t0) / 1000).toFixed(1) + 's ' + l.msg).join('\n') + '\nmode ' + getLevel() + (getRealUA() ? ', real browser ID' : '') + '\n' + location.href + '\n' + navigator.userAgent;
    const T = (name, fn) => { let r; try { r = fn(); } catch (e) { r = 'ERR ' + (e && e.name) + ': ' + String(e && e.message).slice(0, 60); } t += '\n  ' + name + ': ' + r; };
    t += '\n-- checks --';
    T('RegExp("(?<=a)b")', () => { const r = new RegExp('(?<=a)b'); return 'ok ' + r.source; });
    T('regex literal lookbehind in Function', () => { new Function('return /(?<=a)b/'); return 'ok'; });
    T('class static block in Function', () => { new Function('class A{static{}}'); return 'ok'; });
    T('structuredClone', () => typeof structuredClone);
    T('Array.at / findLast / Object.hasOwn', () => [typeof [].at, typeof [].findLast, typeof Object.hasOwn].join(','));
    T('Promise.withResolvers', () => typeof Promise.withResolvers);
    T('CSS :has / @layer / nesting', () => [CSS.supports('selector(:has(a))'), CSS.supports('selector(&)'), CSS.supports('color', 'oklch(50% .1 20)')].join(','));
    T('Intl.Segmenter / ResizeObserver / IntersectionObserver', () => [typeof Intl.Segmenter, typeof ResizeObserver, typeof IntersectionObserver].join(','));
    t += '\n-- page --';
    T('title', () => document.title);
    T('body text', () => (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').slice(0, 200));
    T('scripts', () => { const l = [...document.scripts]; return l.length + ' total, ' + l.filter((x) => x.type === 'module').length + ' module, ' + l.filter((x) => !x.src).length + ' inline'; });
    T('script urls', () => [...document.scripts].filter((x) => x.src).slice(0, 12).map((x) => x.src.replace(/^https?:\/\//, '').slice(0, 70) + (x.type === 'module' ? ' [m]' : '')).join(' | '));
    T('preloaded modules', () => [...document.querySelectorAll('link[rel=modulepreload]')].length);
    T('ModuleManager_initialize / WIZ_global_data', () => [typeof window._ModuleManager_initialize, typeof window.WIZ_global_data].join(','));
    // Order matters for pages that set up their modules from inline code
    t += '\n-- script order in the page --';
    [...document.scripts].slice(0, 30).forEach((sc, n) => {
      const x = sc.textContent || '';
      t += '\n  ' + n + (sc.src ? ' file ' + sc.src.replace(/^https?:\/\//, '').slice(-30) : ' inline ' + x.length + ' «' + x.trim().slice(0, 36).replace(/\s+/g, ' ') + '»') + (sc.async ? ' async' : '') + (sc.defer ? ' defer' : '') + (x.indexOf('ModuleManager') >= 0 ? ' [ModuleManager]' : '') + ((x.match(/botguard/g) || []).length ? ' [botguard x' + (x.match(/botguard/g) || []).length + ']' : '');
    });
    try {
      const S = window.__smScroll || {};
      const se = document.scrollingElement;
      t += '\n  scroll seen: events ' + (S.n || 0) + ', up ' + (S.up || 0) + ', down ' + (S.down || 0) + ', touchmove ' + (S.tm || 0) + ', last y ' + (S.y || 0) + ', scrollingElement ' + (se ? se.tagName + ' top ' + Math.round(se.scrollTop) : 'none') + ', window.scrollY ' + Math.round(window.scrollY);
    } catch (e) {}
    try {
      const fx = [];
      for (const el of document.querySelectorAll('body *')) {
        if (fx.length >= 14) break;
        const cs = getComputedStyle(el);
        if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        fx.push(el.tagName.toLowerCase() + (el.getAttribute('data-testid') ? '[' + el.getAttribute('data-testid') + ']' : '') + (el.getAttribute('role') ? '{' + el.getAttribute('role') + '}' : '') + ' ' + cs.position + ' ' + Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' op ' + cs.opacity + ' vis ' + cs.visibility + ' tf ' + (cs.transform === 'none' ? '-' : cs.transform.slice(0, 40)));
      }
      t += '\n  fixed/sticky elements (' + fx.length + ', screen ' + innerWidth + 'x' + innerHeight + '):' + fx.map((x) => '\n    ' + x).join('');
    } catch (e) {}
    try {
      const nv = [];
      for (const el of document.querySelectorAll('nav, [role=navigation], [role=tablist], [role=toolbar], [aria-label*=rimary], [data-testid*=ottom], [data-testid*=loat], [data-testid*=ompose], a[href="/compose/post"], a[href*="compose"]')) {
        if (nv.length >= 12) break;
        const cs = getComputedStyle(el), r = el.getBoundingClientRect();
        nv.push(el.tagName.toLowerCase() + (el.getAttribute('data-testid') ? '[' + el.getAttribute('data-testid') + ']' : '') + (el.getAttribute('aria-label') ? ' "' + el.getAttribute('aria-label').slice(0, 20) + '"' : '') + ' ' + cs.position + ' disp ' + cs.display + ' ' + Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' vis ' + cs.visibility + ' op ' + cs.opacity + ' pe ' + cs.pointerEvents + (el.hidden ? ' HIDDEN-attr' : '') + (el.closest('[hidden],[inert],[aria-hidden=true]') ? ' in-hidden/inert' : ''));
      }
      t += '\n  nav/compose-like elements (' + nv.length + '):' + nv.map((x) => '\n    ' + x).join('');
    } catch (e) {}
    try { const L = window.__smChunkLog || []; t += '\n  chunk loads seen by the early hook (' + L.length + '):' + L.slice(0, 50).map((x) => '\n    ' + x).join(''); } catch (e) {}
    try { const f = window.$lk$ && window.$lk$.import; t += '\n  $lk$.import: ' + typeof f + (f ? ' wrapped=' + !!f.__smWrapped + ' ' + String(f).replace(/\s+/g, ' ').slice(0, 160) : ''); } catch (e) {}
    try { t += '\n  $lk$ on the page: ' + typeof window.$lk$ + (window.$lk$ && typeof window.$lk$ === 'object' ? ' keys ' + Object.keys(window.$lk$).slice(0, 8).join(',') : ''); } catch (e) {}
    t += '\n-- where the page mentions botguard --';
    try {
      let shown = 0;
      [...document.scripts].forEach((sc, n) => {
        const x = sc.textContent || '';
        let i = -1;
        for (let k = 0; k < 3 && shown < 4; k++) {
          i = x.indexOf('botguard', i + 1);
          if (i < 0) break;
          shown++;
          t += '\n  #' + n + ' @' + i + ': ' + x.slice(Math.max(0, i - 160), i + 200).replace(/\s+/g, ' ');
        }
      });
    } catch (e) {}
    t += '\n-- order the tweak ran them --';
    try {
      (window.__smEvals || []).slice(0, 40).forEach((r, n) => {
        const x = r.code.slice(r.code.indexOf('\n') + 1);
        const isFile = /^https?:/.test(r.name) && !/#inline/.test(r.name);
        const bg = (x.match(/botguard/g) || []).length;
        t += '\n  ' + n + ' ' + (isFile ? 'file ' + (/\/m=([^/?]+)/.exec(r.name) || ['', r.name.replace(/^https?:\/\//, '').slice(-30)])[1].slice(0, 40) : 'inline') + ' ' + x.length + (x.indexOf('ModuleManager') >= 0 ? ' [ModuleManager]' : '') + (bg ? ' [botguard x' + bg + ']' : '') +
          (!isFile && x.length > 20000 ? ' head «' + x.slice(0, 70).replace(/\s+/g, ' ') + '» tail «' + x.slice(-70).replace(/\s+/g, ' ') + '»' : '');
      });
    } catch (e) {}

    // Where does the page decide the browser is too old? Search its own code.
    const KEY = /shell:held|["']held["']|["']fault["']|["']shell:[a-z]+["']/;
    const around = (src, i) => src.slice(Math.max(0, i - 450), i + 650).replace(/\s+/g, ' ');
    t += '\n-- inline script hits --';
    let hits = 0;
    [...document.scripts].forEach((sc, n) => {
      if (sc.src || hits >= 5) return;
      const src = sc.textContent || '', m = KEY.exec(src);
      if (m) { hits++; t += '\n  #' + n + ' (' + src.length + ' chars) at ' + m.index + ': ' + around(src, m.index); }
    });
    if (!hits) t += '\n  none';
    // External scripts are fetched once in the background; shake again a few seconds later
    t += '\n-- script file hits --';
    if (!window.__smScan) {
      window.__smScan = { done: 0, total: 0, out: [] };
      const urls = [...document.scripts].filter((x) => x.src && /anthropic|claude/i.test(x.src)).map((x) => x.src)
        .concat([...document.querySelectorAll('link[rel=modulepreload]')].map((x) => x.href)).filter((u, i, a) => a.indexOf(u) === i).slice(0, 40);
      window.__smScan.total = urls.length;
      urls.forEach((u) => {
        fetch(u, { credentials: 'omit' }).then((r) => r.text()).then((txt) => {
          const all = new RegExp(KEY.source, 'g'); let m, k = 0;
          while ((m = all.exec(txt)) && k < 7) { k++; window.__smScan.out.push(u.split('/').pop() + ' (' + txt.length + ' chars) at ' + m.index + ': ' + around(txt, m.index)); }
          // how the page loads its own chunks, and which files hold syntax Safari 15.1 can't parse
          const lk = /(?:[,;{(\s]|^)\$lk\$\s*[=:]|(?:var|let|const)\s+\$lk\$|window\.\$lk\$|globalThis\.\$lk\$/.exec(txt);
          if (lk) window.__smScan.out.push('$lk$ defined in ' + u.split('/').pop() + ' at ' + lk.index + ': ' + txt.slice(Math.max(0, lk.index - 120), lk.index + 260).replace(/\s+/g, ' '));
          const lb = txt.match(/\(\?<[=!]/g);
          if (lb) window.__smScan.out.push('lookbehind x' + lb.length + ' in ' + u.split('/').pop());
          window.__smScan.done++;
        }, (e) => { window.__smScan.done++; window.__smScan.out.push(u.split('/').pop() + ' fetch failed: ' + e.message); });
      });
      t += '\n  scan started for ' + urls.length + ' files: shake again in about 5 seconds for the results';
    } else {
      t += '\n  scanned ' + window.__smScan.done + ' of ' + window.__smScan.total + ' files';
      window.__smScan.out.slice(0, 26).forEach((x) => { t += '\n  ' + x; });
      if (!window.__smScan.out.length) t += '\n  no matches';
    }
    t += '\n-- embedded frames (' + frameNotes.size + ') --';
    if (!frameNotes.size) t += '\n  none reported yet: open the page, wait about 8 seconds, shake again';
    frameNotes.forEach((f) => {
      t += '\n  [' + f.host + '] scanned ' + f.scan;
      f.t.forEach((x) => { t += '\n    ' + x; });
      f.hits.forEach((x) => { t += '\n    HIT ' + x; });
    });
    return t;
  };
  // Scripts that fail to load or parse never reach window.onerror: catch them on the way
  window.addEventListener('error', (e) => {
    try {
      const el = e.target;
      if (el && el !== window && el.localName === 'script') smlog('script failed to load or parse: ' + String(el.src || '(inline)').replace(/^https?:\/\//, '').slice(0, 90) + (el.type === 'module' ? ' [module]' : ''));
    } catch (x) {}
  }, true);
  // What the page itself says when it gives up (limited, so the log stays short)
  (function () {
    let n = 0;
    ['error', 'warn'].forEach((k) => {
      const orig = console[k];
      if (typeof orig !== 'function') return;
      console[k] = function () {
        try {
          const a = Array.prototype.slice.call(arguments).map((v) => String((v && v.message) || v)).join(' ');
          if (n < 25 && a.indexOf('[SafariModernizer]') !== 0) { n++; smlog('console.' + k + ': ' + a.slice(0, 160)); }
        } catch (x) {}
        return orig.apply(this, arguments);
      };
    });
  })();

  // Scroll counters for the report
  (function () {
    const S = window.__smScroll = { n: 0, up: 0, down: 0, tm: 0, y: 0 };
    let last = 0;
    addEventListener('scroll', function () {
      const y = window.scrollY || 0;
      S.n++; if (y < last) S.up++; else if (y > last) S.down++;
      last = y; S.y = Math.round(y);
    }, { capture: true, passive: true });
    addEventListener('touchmove', function () { S.tm++; }, { capture: true, passive: true });
  })();
  // The page's own status events (claude.ai reports problems as "shell:..." / "fault" events)
  (function () {
    const orig = EventTarget.prototype.dispatchEvent;
    let n = 0;
    EventTarget.prototype.dispatchEvent = function (ev) {
      try {
        if (n < 14 && ev && typeof ev.type === 'string' && /fault|shell:|late|failed/i.test(ev.type)) {
          n++;
          let d = '';
          try { d = ev.detail !== undefined && ev.detail !== null ? ' ' + (ev.detail && ev.detail.message ? ev.detail.message : JSON.stringify(ev.detail)).slice(0, 160) : ''; } catch (x) { d = ' (detail not readable)'; }
          smlog('page event: ' + ev.type + d);
        }
      } catch (x) {}
      return orig.apply(this, arguments);
    };
  })();
  // Called from rewritten modules when an error boundary catches an error
  (function () {
    let n = 0;
    const said = new Set();
    window.__smCaught = function (err) {
      if (n >= 6) return;
      try {
        const msg = String((err && err.message) || err);
        if (said.has(msg)) return;
        said.add(msg);
        n++;
        smlog(('caught by an error boundary: ' + msg + (err && err.stack ? stackWhere(err) : '') + causeOf(err)).slice(0, 3800));
      } catch (x) {}
    };
  })();
  // Requests that fail, and errors a page reports on purpose: pages with an
  // error screen ("Something went wrong") often hide the cause from window.onerror
  (function () {
    let n = 0, api = 0;
    const note = (m) => { if (n < 20) { n++; smlog(m); } };
    const nameOf = (i) => { try { return String((i && i.url) || i).replace(/^https?:\/\//, '').split('?')[0].slice(0, 90); } catch (x) { return '?'; } };
    const f = window.fetch;
    if (typeof f === 'function') {
      let posts = 0;
      window.fetch = function (input, init) {
        const p = f.apply(this, arguments);
        try {
          const meth = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          const sent = meth !== 'GET' && posts < 12 ? ++posts : 0;
          if (sent) smlog('request ' + meth + ': ' + nameOf(input).slice(-70));
          p.then((r) => {
            if (!r) return;
            if (sent) smlog('response ' + r.status + ' ' + ((r.headers && r.headers.get('content-type')) || '').slice(0, 40) + ': ' + nameOf(input).slice(-50));
            if (!r.ok) { note('fetch ' + r.status + ': ' + nameOf(input)); return; }
            // A 200 that carries an error body is how many apps end up on their error screen
            const u = nameOf(input);
            if (api < 12 && /\/(i\/api|graphql|api)\b/.test(u) && /json/i.test((r.headers && r.headers.get('content-type')) || '')) {
              api++;
              r.clone().text().then((t) => {
                const bad = /"errors"\s*:\s*\[/.test(t);
                smlog('api ' + r.status + (bad ? ' WITH ERRORS' : ' ok') + ': ' + u.slice(-60) + (bad ? ' | ' + t.slice(0, 260) : ' (' + t.length + ' chars)'));
              }, () => {});
            }
          },
            (e) => note('fetch failed: ' + nameOf(input) + ': ' + ((e && e.message) || e)));
        } catch (x) {}
        return p;
      };
    }
    const re = window.reportError;
    if (typeof re === 'function') {
      window.reportError = function (e) {
        try { note('reportError: ' + ((e && e.message) || e) + (e && e.stack ? ' | ' + cleanStack(e.stack, 3).slice(0, 240) : '')); } catch (x) {}
        return re.apply(this, arguments);
      };
    }
  })();

  // Hold two fingers still on the page for 2 seconds to open the panel
  if (flag('gesture')) startGesture();

  // Components that fail to register or set up leave dead buttons behind
  watchComponents();
  window.addEventListener('hashchange', check);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check);
  else check();
  window.addEventListener('load', () => setTimeout(check, 500));
}

function startGesture() {
  let holdTimer = 0, startXY = null;
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2) { clearTimeout(holdTimer); return; }
    startXY = [e.touches[0].clientX, e.touches[0].clientY, e.touches[1].clientX, e.touches[1].clientY];
    clearTimeout(holdTimer);
    holdTimer = setTimeout(show, 1200);
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', (e) => {
    if (!startXY || e.touches.length !== 2) return;
    const d = Math.abs(e.touches[0].clientX - startXY[0]) + Math.abs(e.touches[0].clientY - startXY[1]) +
              Math.abs(e.touches[1].clientX - startXY[2]) + Math.abs(e.touches[1].clientY - startXY[3]);
    if (d > 30) clearTimeout(holdTimer);
  }, { passive: true, capture: true });
  ['touchend', 'touchcancel'].forEach((t) => document.addEventListener(t, () => clearTimeout(holdTimer), { passive: true, capture: true }));
}

function watchComponents() {
  try {
    const def = customElements.define;
    customElements.define = function (name) {
      try { return def.apply(this, arguments); }
      catch (e) { smlog('component ' + name + ' failed to register: ' + e.message); throw e; }
    };
  } catch (e) {}
  const report = () => {
    const missing = {};
    document.querySelectorAll('*').forEach((el) => {
      const n = el.localName;
      if (n.indexOf('-') > 0 && !customElements.get(n)) missing[n] = (missing[n] || 0) + 1;
    });
    const keys = Object.keys(missing);
    if (keys.length) smlog('components never set up (' + keys.length + '): ' + keys.slice(0, 25).map((k) => k + (missing[k] > 1 ? ' x' + missing[k] : '')).join(', '));
    else smlog('all components on the page are set up');
  };
  window.addEventListener('load', () => setTimeout(report, 4000));
}
