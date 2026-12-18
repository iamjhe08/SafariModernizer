// Work around Safari 15.1 refusing scripts that carry the page's correct
// nonce. Seen on YouTube and Gemini: Safari 15.1 rejects nonces containing
// "-" or "_" (valid in the standard) and mishandles several policies sent in
// one header. The site authorised these scripts; Safari just fails to match.
//
// At the first script with a nonce, test once: does a script with this
// nonce actually run? If not, every inline script that carries exactly the
// page's nonce is run by the tweak itself, in page order. Scripts without the
// page's nonce are never run, so protection against injected code stays.
import { smlog } from './debug.js';
import { getLevel } from './safety.js';
import { bigString } from './bigstrings.js';

let pageNonce = '';
let broken = null;          // null = not tested yet
let evalOK = null;
let count = 0;
const bridge = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.__smcss;
const nativeAppend = Node.prototype.appendChild;
const nativeRemove = Node.prototype.removeChild;

const isClassicJS = (s) => {
  const t = (s.getAttribute('type') || '').trim().toLowerCase();
  return !t || t === 'text/javascript' || t === 'application/javascript' || t === 'text/ecmascript' || t === 'application/ecmascript';
};
const nonceOf = (s) => s.nonce || s.getAttribute('nonce') || '';

function test() {
  if (broken !== null || !pageNonce) return broken;
  try {
    window.__smNonceProbe = 0;
    const p = document.createElement('script');
    p.setAttribute('nonce', pageNonce);
    p.__smProbe = 1;
    p.text = 'window.__smNonceProbe=1';
    const parent = document.head || document.documentElement;
    nativeAppend.call(parent, p);
    broken = window.__smNonceProbe !== 1;
    nativeRemove.call(parent, p);
  } catch (e) { broken = false; }
  if (broken) {
    try { evalOK = (0, eval)('1') === 1; } catch (e) { evalOK = false; }
    smlog('Safari refuses this site\'s own script nonce' + (/[-_]/.test(pageNonce) ? ' (it contains - or _)' : '') +
      '; the tweak runs the site\'s nonce-carrying scripts itself' + (evalOK ? '' : ' (through the native side)'));
  }
  return broken;
}

// Scripts the tweak runs itself go through one queue, so they keep the
// page's order even when one has to be downloaded first.
const queue = [];
let busy = false;
function enqueue(job) { queue.push(job); pump(); }
async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) { const j = queue.shift(); try { await j(); } catch (e) {} }
  busy = false;
}
// A deferred script runs before the page's DOMContentLoaded (and window load)
// in a real browser, so whatever it hooks onto them still gets called. Scripts
// the tweak runs itself come later, after those events: listeners they add
// would never fire. Record them while the script runs and call them after it.
let dclFired = false, loadFired = false;
const lateOn = [];
function watchLate() {
  // cheap: just note when the page became ready (the patch itself waits until
  // the tweak first has to run a script natively)
  try {
    document.addEventListener('DOMContentLoaded', () => { dclFired = true; }, true);
    window.addEventListener('load', () => { loadFired = true; }, true);
    if (document.readyState === 'complete') { dclFired = loadFired = true; }
    else if (document.readyState === 'interactive') dclFired = true;
  } catch (e) {}
}
let wrapped = false;
function wrapLate() {
  if (wrapped) return;
  wrapped = true;
  try {
    const wrap = (tg) => {
      const orig = tg.addEventListener;
      Object.defineProperty(tg, 'addEventListener', { configurable: true, writable: true, value: function (type, fn) {
        try {
          if (window.__smIn && fn && ((type === 'DOMContentLoaded' && dclFired) || (type === 'load' && this === window && loadFired))) lateOn.push({ t: this, type, fn });
        } catch (e) {}
        return orig.apply(this, arguments);
      } });
    };
    wrap(document); wrap(window);
  } catch (e) {}
}
function replayLate() {
  if (!lateOn.length) return;
  const list = lateOn.splice(0);
  smlog('called ' + list.length + ' listener(s) added too late for ' + list.map((x) => x.type).filter((v, i, a) => a.indexOf(v) === i).join('/') + ' (script ran after the page was ready)');
  setTimeout(() => {
    list.forEach((x) => {
      try {
        const ev = new Event(x.type, { bubbles: x.type === 'DOMContentLoaded' });
        if (typeof x.fn === 'function') x.fn.call(x.t, ev); else if (x.fn && typeof x.fn.handleEvent === 'function') x.fn.handleEvent(ev);
      } catch (e) { setTimeout(() => { throw e; }); }
    });
  }, 0);
}

// Some pages insert a script as inline text and use what it defines on the very
// next line (Google's BotGuard). A browser runs it at once; the tweak can only
// run it a moment later. So when the page's own data names that script's
// address, fetch and run it ahead of the page, and skip the later copy.
const preRan = new Set();
const preSeen = new Set();
const keyOf = (c) => c.length + ':' + c.slice(0, 120) + c.slice(-120);
function scanAhead(text) {
  try {
    // Google carries its BotGuard script as a long text string in the page's
    // data; the page builds an inline script from it and uses it at once
    if (bridge && text.length > 30000 && text.indexOf('botguard') >= 0) {
      const vm = bigString(text, 20000, '.botguard');
      if (vm && !preSeen.has(keyOf(vm))) {
        preSeen.add(keyOf(vm));
        queue.unshift(async () => {
          await evalCode(vm, document.createElement('script'), location.href.split('#')[0] + '#botguard');
          preRan.add(keyOf(vm));   // only now: later copies are skipped
          smlog('ran ahead of the page: the BotGuard script from the page data (' + vm.length + ' chars)');
        });
        pump();
      }
    }
    if (!bridge || text.length < 50 || text.indexOf('google.com') < 0) return;
    const flat = text.replace(/\\\//g, '/').replace(/\\u002[fF]/g, '/').replace(/\\x2[fF]/g, '/');
    const re = /(?:https?:)?\/\/www\.google\.com\/js\/(?:bg|th)\/[\w-]+\.js/g;
    let m;
    while ((m = re.exec(flat)) && preSeen.size < 3) {
      const u = m[0].indexOf('//') === 0 ? location.protocol + m[0] : m[0];
      if (preSeen.has(u)) continue;
      preSeen.add(u);
      queue.unshift(async () => {
        const code = await download(u);
        if (code == null) { smlog('could not fetch ' + u.replace(/^https?:\/\//, '').slice(0, 70)); return; }
        await evalCode(code, document.createElement('script'), u);
        preRan.add(keyOf(code));
        smlog('ran ahead of the page: ' + u.replace(/^https?:\/\//, '').slice(0, 60) + ' (' + code.length + ' chars)');
      });
      pump();
    }
  } catch (e) {}
}

function evalCode(code, s, name) {
  if (evalOK) {
    let cs = false;
    try { Object.defineProperty(document, 'currentScript', { configurable: true, get: () => s }); cs = true; } catch (e) {}
    try { (0, eval)(code + '\n//# sourceURL=' + name); }
    catch (e) { smlog('site script failed: ' + e.name + ': ' + String(e.message).slice(0, 120)); setTimeout(() => { throw e; }); }
    finally { if (cs) try { delete document.currentScript; } catch (e) {} }
    return Promise.resolve();
  }
  if (!bridge) return Promise.resolve();
  // Through the native side the page would see no current script: scripts
  // that read document.currentScript (Google's sign-in does) then fail. Set it
  // for the duration of the run, and name the code so errors point at it.
  try {
    if (!s.src && preRan.has(keyOf(code))) { smlog('skipped a copy of a script already run ahead of the page (' + code.length + ' chars)'); return Promise.resolve(); }
    if (!s.src) scanAhead(code);
    wrapLate();
    if (!window.__smDiag) try {
      Object.defineProperty(window, '__smDiag', { configurable: true, value: (ca, d) => {
        try {
          let keys = [], what = '';
          try { keys = Object.keys(ca); } catch (e) {}
          try { what = typeof ca[d]; } catch (e) { what = 'unreadable'; }
          let bg = '';
          try { bg = typeof window.botguard + (window.botguard ? '/bg:' + typeof window.botguard.bg : ''); } catch (e) {}
          smlog('Ye: looked up [' + String(d).slice(0, 60) + '] (' + what + '); table is ' + (ca === window ? 'window' : 'another object') + ' with ' + keys.length + ' entries; window.botguard: ' + bg);
        } catch (e) {}
      } });
    } catch (e) {}
    window.__smCS = s;
    const pre = "window.__smIn=1;(function(){try{Object.defineProperty(document,'currentScript',{configurable:true,get:function(){return window.__smCS||null}})}catch(e){}})();\n";
    const done = () => { try { delete document.currentScript; } catch (e) {} window.__smCS = null; window.__smIn = 0; replayLate(); };
    // an inline script whose text is still arriving: wait for the rest (a cut
    // may fall on a statement boundary and run without any error)
    if (!s.src && !isComplete(s)) {
      return new Promise((res) => {
        let n = 0;
        const t = setInterval(() => {
          if (isComplete(s) || ++n > 100) { clearInterval(t); res(evalCode(s.text || code, s, name)); }
        }, 30);
      });
    }
    if (!s.src && s.text) code = s.text;
    // Diagnostic only: when Google's module lookup fails ("Ye"), record what it
    // looked for and what its table held, so the log can say which file was missing
    const diag = (c) => c.indexOf('Error("Ye")') < 0 ? c : c.replace(/if\(!(_\.\w+)\[(\w+)\]\)throw (this\.\w+\.\w+)\(25\),(\s*)Error\("Ye"\)/, (m, ca, d, aa, ws) =>
      'if(!' + ca + '[' + d + '])throw ' + aa + '(25),' + ws + '(window.__smDiag&&window.__smDiag(' + ca + ',' + d + ')),Error("Ye")');
    const run = (c0) => {
      const c = diag(c0);
      // kept so the page log can show the code at a line named in an error stack
      try { const l = window.__smEvals || (window.__smEvals = []); if (l.length < 40) l.push({ name, code: pre + c }); } catch (e) {}
      return bridge.postMessage({ op: 'eval', code: pre + c + '\n;void 0;window.__smIn=0;\n//# sourceURL=' + name });
    };
    const fail = (err, c, again) => {
      smlog('native run failed: ' + String(err && err.message || err).slice(0, 160) + ' [' + name.replace(/^https?:\/\//, '').slice(0, 50) + ', ' + c.length + ' chars, ends: ' + JSON.stringify(c.slice(-40)) + ']');
      // an inline script whose text was still arriving when it was read
      if (again && !s.src && s.text && s.text !== c) return run(s.text).catch((e2) => fail(e2, s.text, false));
    };
    return run(code).catch((e) => fail(e, code, true)).then(done, done);
  } catch (e) { return Promise.resolve(); }
}

// Script files the site allowed with its nonce but Safari's nonce bug
// refuses (Google's account menu and sign-in pages): the tweak downloads and
// runs them, in page order. Only when the refusal came from the nonce policy
// alone: if another of the site's policies (a host allowlist) also refused
// the file, it is left alone.
const origin = (u) => { try { return new URL(u, location.href).origin; } catch (e) { return ''; } };
const refusals = new Map();   // origin -> [policy text of each refusal]
const nonceOnly = (url, n) => {
  const list = refusals.get(origin(url)) || [];
  return !!n && list.length > 0 && list.every((pol) => pol.indexOf("'nonce-" + n + "'") !== -1);
};
let extLogged = 0;
async function download(url) {
  try {
    if (bridge) {
      const r = await bridge.postMessage({ op: 'get', kind: 'jsraw', url });
      return r && r.raw != null ? r.raw : null;
    }
    return await fetch(url, { credentials: 'omit' }).then((r) => (r.ok ? r.text() : null));
  } catch (e) { return null; }
}
async function runFile(s) {
  const code = await download(s.src);
  if (code == null) { smlog('could not download refused script ' + s.src.replace(/^https?:\/\//, '').slice(0, 90)); return false; }
  await evalCode(code, s, s.src);
  if (extLogged < 14) { const mm = /\/m=([^/?]+)/.exec(s.src); smlog('ran file #' + (extLogged + 1) + ': ' + (mm ? 'm=' + mm[1].slice(0, 120) : '...' + s.src.replace(/^https?:\/\//, '').slice(-50)) + ' (' + code.length + ' chars)'); }
  if (!extLogged++) smlog('ran script files Safari refused despite the site\'s nonce (' + s.src.replace(/^https?:\/\//, '').slice(0, 60) + ')');
  return true;
}
const pageNonceFor = (s) => {
  if (getLevel() >= 4 || s.__smRan || !s.src || !isClassicJS(s)) return false;
  const n = nonceOf(s);
  if (!n) return false;
  if (!pageNonce) pageNonce = n;
  return n === pageNonce && !!test();
};

// Script files the page adds itself (module loaders): once Safari has shown
// it refuses this site's files only over the nonce, don't let it try. Hold
// the file, run it, then report "load" like the browser would.
export function interceptExternal(s) {
  if (!pageNonceFor(s) || !nonceOnly(s.src, pageNonce)) return false;
  s.__smRan = 1;
  const type = s.getAttribute('type');
  s.setAttribute('type', 'text/sm-held');
  enqueue(async () => {
    const ok = await runFile(s);
    if (type == null) s.removeAttribute('type'); else s.setAttribute('type', type);
    try { s.dispatchEvent(new Event(ok ? 'load' : 'error')); } catch (e) {}
  });
  return true;
}

// Script files in the page's HTML: keep the queue in page order. Wait for
// the file's outcome before running later inline scripts.
function gateParserFile(s) {
  if (document.readyState !== 'loading' || s.async || s.defer || !pageNonceFor(s)) return;
  s.__smGate = 1;
  enqueue(() => new Promise((resolve) => {
    let done = false;
    const fin = () => { if (!done) { done = true; resolve(); } };
    s.addEventListener('load', fin, { once: true });
    s.addEventListener('error', () => {
      setTimeout(async () => {
        if (!s.__smRan && nonceOnly(s.src, nonceOf(s))) { s.__smRan = 1; await runFile(s); }
        fin();
      }, 150);
    }, { once: true });
    setTimeout(fin, 8000);
  }));
}

function runOne(s) {
  if (s.__smRan || s.__smProbe) return;
  s.__smRan = 1;
  const code = s.text || '';
  if (!code.trim()) return;
  count++;
  if (busy || queue.length || !evalOK) {
    const name = location.href.split('#')[0] + '#inline-' + count;
    enqueue(() => evalCode(code, s, name));
    return;
  }
  if (evalOK) {
    // Scripts may read document.currentScript (for data-* settings on the tag)
    let cs = false;
    try { Object.defineProperty(document, 'currentScript', { configurable: true, get: () => s }); cs = true; } catch (e) {}
    try { (0, eval)(code + '\n//# sourceURL=' + location.href.split('#')[0] + '#inline-' + count); }
    catch (e) {
      // Text still arriving: try again once the parser has moved past it
      if (e instanceof SyntaxError && document.readyState === 'loading' && !s.__smRetry) {
        s.__smRetry = 1; s.__smRan = 0; count--;
        pending.unshift(s);
        return;
      }
      smlog('site script failed: ' + e.name + ': ' + String(e.message).slice(0, 120));
      setTimeout(() => { throw e; });
    } finally {
      if (cs) try { delete document.currentScript; } catch (e) {}
    }
  }
}

// Called for every script element the page gets, in order
export function nonceCandidate(s) {
  if (getLevel() >= 4 || s.__smProbe || s.__smRan) return;
  if (s.getAttribute('src') || !isClassicJS(s)) return;
  const n = nonceOf(s);
  if (!n) return;
  if (!pageNonce) pageNonce = n;
  if (n !== pageNonce) return;          // only the site's own nonce
  if (test()) runOne(s);
}

// A script from the page's HTML can be seen while its text is still
// arriving (big inline scripts come in pieces). It is complete once the
// parser has moved past it (something follows it) or the page is parsed.
const pending = [];
// The parser has finished a script once something follows it, or the page is
// parsed. Nodes added elsewhere (by the page or this tweak) say nothing about it.
const isComplete = (s) => !!s.nextSibling || document.readyState !== 'loading' || !s.isConnected ||
  (s.parentNode === document.head && !!document.body);
const closed = (s) => isComplete(s);
function flush(all) {
  while (pending.length && (all || closed(pending[0]))) {
    const s = pending.shift();
    nonceCandidate(s);
    if (pending[0] === s) break;    // text still arriving: wait for more
  }
}

export function startNonceFix() {
  watchLate();
  // Scripts from the page's HTML: the parser has already tried (and Safari
  // refused) them by the time this sees them, so run them, in order, once
  // their text is complete.
  new MutationObserver((muts) => {
    for (let i = 0; i < muts.length; i++) {
      const added = muts[i].addedNodes;
      for (let j = 0; j < added.length; j++) {
        const n = added[j];
        if (muts[i].target && muts[i].target.localName === 'script') continue;   // more text for a script
        flush(false);    // the parser moved on: earlier scripts are complete
        if (n.nodeType === 1 && n.localName === 'script' && !n.__smSeen && !n.__smQueued) {
          n.__smQueued = 1;
          if (n.getAttribute('src')) { flush(false); gateParserFile(n); }
          else pending.push(n);
        }
      }
    }
    flush(false);
  }).observe(document, { childList: true, subtree: true });
  // Safari reports the refusal right after it tried the whole script
  document.addEventListener('securitypolicyviolation', () => flush(false), true);
  document.addEventListener('securitypolicyviolation', (e) => {
    if (e.disposition === 'report' || !e.blockedURI || !/^https?:/.test(e.blockedURI)) return;
    const o = origin(e.blockedURI);
    if (!refusals.has(o)) refusals.set(o, []);
    refusals.get(o).push(String(e.originalPolicy || ''));
  }, true);
  // Other refused files (async ones, or added before the tweak knew)
  window.addEventListener('error', (e) => {
    const t = e.target;
    if (!t || t.localName !== 'script' || !t.src || t.__smGate || t.__smRan || broken === false) return;
    setTimeout(() => {
      if (t.__smRan || !nonceOnly(t.src, nonceOf(t)) || !pageNonceFor(t)) return;
      t.__smRan = 1;
      enqueue(async () => { if (await runFile(t)) { try { t.dispatchEvent(new Event('load')); } catch (x) {} } });
    }, 150);
  }, true);
  document.addEventListener('DOMContentLoaded', () => flush(true));
}
