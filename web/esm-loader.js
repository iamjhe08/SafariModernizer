// ES module loader for Safari 15.1 (no import maps, no lookbehind).
// Native module scripts that fail because they import bare names like
// "react" are re-run here: sources are rewritten into functions and
// executed through the tweak's native side, which isn't blocked by the
// page's Content Security Policy. Modules that work natively are reused
// through import(), so nothing runs twice.
import { transformModule, quickScan, quickDeps, isBare } from './esm-transform.js';
import { timed } from './safety.js';
import { smlog, stackWhere } from './debug.js';

export function startModuleLoader(bridge) {
  if (window.__smesm) return;
  window.__smesm = 1;
  if (typeof HTMLScriptElement !== 'undefined' && HTMLScriptElement.supports && HTMLScriptElement.supports('importmap')) return;

  const R = new Map();            // url -> record
  // Files Safari failed to import natively on an earlier visit: go straight to the
  // rewritten copy next time instead of fetching and failing again (about 50 per page on claude.ai)
  const BAD_KEY = 'sm-native-bad';
  const bad = new Set();
  try { JSON.parse(localStorage.getItem(BAD_KEY) || '[]').forEach((u) => bad.add(u)); } catch (e) {}
  const FAST = true;
  const saveBad = (u) => {
    bad.add(u);
    try { localStorage.setItem(BAD_KEY, JSON.stringify(Array.from(bad).slice(-400))); } catch (e) {}
  };
  const map = { imports: {}, scopes: {} };
  let mapRead = false;

  // ---------- import map ----------
  function normKey(k, base) {
    if (isBare(k) && !/^(\/|\.\/|\.\.\/)/.test(k)) return k;
    try { return new URL(k, base).href; } catch (e) { return k; }
  }
  function readMaps() {
    mapRead = true;
    document.querySelectorAll('script[type="importmap"]').forEach((s) => {
      let j; try { j = JSON.parse(s.textContent); } catch (e) { smlog('bad import map: ' + e.message); return; }
      const base = document.baseURI;
      const add = (src, dst) => {
        for (const k in src || {}) {
          try { dst[normKey(k, base)] = new URL(src[k], base).href; } catch (e) {}
        }
      };
      add(j.imports, map.imports);
      for (const sc in j.scopes || {}) {
        const key = new URL(sc, base).href;
        map.scopes[key] = map.scopes[key] || {};
        add(j.scopes[sc], map.scopes[key]);
      }
    });
  }
  function lookup(key, table) {
    if (Object.prototype.hasOwnProperty.call(table, key)) return table[key];
    let best = null;
    for (const p in table) if (p.endsWith('/') && key.startsWith(p) && (!best || p.length > best.length)) best = p;
    return best ? table[best] + key.slice(best.length) : null;
  }
  function resolve(spec, parent) {
    if (!mapRead) readMaps();
    const key = isBare(spec) ? spec : new URL(spec, parent).href;
    const scopes = Object.keys(map.scopes).filter((s) => parent.startsWith(s)).sort((a, b) => b.length - a.length);
    for (const s of scopes) { const r = lookup(key, map.scopes[s]); if (r) return r; }
    const r = lookup(key, map.imports);
    if (r) return r;
    if (isBare(spec)) throw new TypeError('Module name "' + spec + '" is not in the import map');
    return key;
  }

  // ---------- fetching + transforming ----------
  function decodeDataURL(url) {
    const comma = url.indexOf(',');
    const meta = url.slice(5, comma), body = url.slice(comma + 1);
    if (/;base64$/i.test(meta)) {
      const bin = atob(body);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }
    return decodeURIComponent(body);
  }
  function getText(url, kind) {
    if (/^data:/i.test(url)) return Promise.resolve({ raw: decodeDataURL(url) });
    // kind 'jsraw' is never cached, so it always returns the file itself
    if (bridge) return bridge.postMessage({ op: 'get', kind: kind || 'js', url });
    return fetch(url).then((r) => r.text()).then((t) => ({ raw: t }));
  }
  function remember(url, info) {
    if (/^data:/i.test(url)) return;
    if (bridge) { try { bridge.postMessage({ op: 'put', kind: 'js', url, data: JSON.stringify(info) }); } catch (e) {} }
  }
  const label = (u) => (/^data:/i.test(u) ? 'data: module' : u.replace(/^https?:\/\//, '').slice(0, 100));
  // Full parse + rewrite only when the quick scan can't rule it out
  // A webpack/rspack runtime that exports __webpack_require__ and loads code
  // chunks with import(): see patchRuntimes.
  const WP_RE = /\bas\s+__webpack_require__\s*\}/;
  function analyze(src, url) {
    const res = analyze2(src, url);
    if (res && WP_RE.test(src) && /\.f\.j\s*=/.test(src)) res.wp = true;
    return res;
  }
  function analyze2(src, url) {
    const quick = timed('module scan ' + label(url), () => quickScan(src), smlog);
    if (quick) return quick;
    // Parsing a multi-MB bundle here freezes the page for many seconds
    // (ChatGPT's is 5.5 MB). Let Safari run those as they are.
    if (src.length > 1500000) {
      smlog('module too big to check here, left to Safari: ' + label(url) + ' (' + Math.round(src.length / 1024) + ' KB)');
      return quickDeps(src);
    }
    return timed('module rewrite ' + Math.round(src.length / 1024) + ' KB ' + label(url), () => transformModule(src, url), smlog);
  }
  // A module that the quick scan passed but turns out to need running here
  function ensureCode(rec) {
    if (rec.info.code) return Promise.resolve();
    const src = rec.inline != null ? Promise.resolve({ raw: rec.inline }) : getText(rec.url, 'jsraw');
    return src.then((r) => {
      const raw = r.raw != null ? r.raw : null;
      if (raw == null) throw new Error('no source for ' + label(rec.url));
      rec.info = timed('module rewrite ' + label(rec.url), () => transformModule(raw, rec.url), smlog);
    });
  }
  function info(rec) {
    if (rec.info) return Promise.resolve(rec.info);
    if (rec.inline != null) return Promise.resolve(rec.info = analyze(rec.inline, rec.url));
    return getText(rec.url).then((r) => {
      if (r && r.data) return (rec.info = JSON.parse(r.data));
      const i = analyze(r.raw, rec.url);
      remember(rec.url, i);
      return (rec.info = i);
    });
  }

  function rec(url) {
    let r = R.get(url);
    if (!r) { r = { url, deps: null, ns: null }; R.set(url, r); }
    return r;
  }

  // Load a whole graph's info (breadth-first, so import cycles can't deadlock)
  function loadOne(url) {
    const r = rec(url);
    if (r.loading) return r.loading;
    r.loading = info(r).then((i) => {
      r.deps = i.deps.map((s) => resolve(s, r.base || r.url));
      // a URL-like specifier remapped by the import map also needs us
      if (!i.needsSelf) r.remap = i.deps.some((s, k) => !isBare(s) && r.deps[k] !== new URL(s, r.base || r.url).href);
      return r.deps;
    });
    return r.loading;
  }
  async function loadGraph(url) {
    const seenUrls = new Set([url]);
    let wave = [url];
    while (wave.length) {
      const results = await Promise.all(wave.map(loadOne));
      const next = [];
      results.forEach((deps) => deps.forEach((d) => { if (!seenUrls.has(d)) { seenUrls.add(d); next.push(d); } }));
      wave = next;
    }
  }

  function needs(url, stack) {
    const r = R.get(url);
    if (r.needs != null) return r.needs;
    if (stack.has(url)) return false;
    stack.add(url);
    const kids = r.deps.map((d) => needs(d, stack));   // every dep, so each gets its own answer
    const v = !!((FAST && bad.has(url)) || r.info.needsSelf || r.remap || kids.some(Boolean));
    stack.delete(url);
    if (!stack.size || v) r.needs = v;
    return v;
  }

  // ---------- webpack chunk loading ----------
  // Sites like GitHub run their webpack runtime as a normal module, which
  // Safari runs itself. It loads code chunks with import(); those chunks use
  // names from the import map ("react"), which Safari 15 can't resolve, so the
  // React parts of the page (menus, settings) never load. Point the runtime's
  // chunk loader at this loader instead.
  function installChunk(wr, ns) {
    const mods = ns.__webpack_modules__ || ns.__webpack_esm_modules__ || ns.modules || {};
    for (const k in mods) if (Object.prototype.hasOwnProperty.call(mods, k)) wr.m[k] = mods[k];
    const rt = ns.__rspack_esm_runtime || ns.__webpack_esm_runtime__ || ns.runtime;
    if (typeof rt === 'function') rt(wr);
  }
  function patchRuntime(wr, base) {
    if (!wr || !wr.f || typeof wr.f.j !== 'function' || wr.__smPatched) return;
    wr.__smPatched = true;
    const orig = wr.f.j;
    const done = new Map();   // chunk id -> promise
    wr.f.j = function (id, promises) {
      if (done.has(id)) { promises.push(done.get(id)); return; }
      const before = promises.length;
      orig.call(this, id, promises);
      if (promises.length === before) return;      // already part of the runtime
      const nativeTry = promises.splice(before)[0];
      if (nativeTry && nativeTry.catch) nativeTry.catch(() => {});
      const url = new URL('./' + wr.u(id), base).href;
      const p = dynImport(url, base).then((ns) => { installChunk(wr, ns); }, (e) => { done.delete(id); throw e; });
      done.set(id, p);
      promises.push(p);
    };
    smlog('webpack chunks now load through the module loader');
  }
  function patchRuntimes() {
    R.forEach((r) => {
      if (!r.info || !r.info.wp || r.wpTried || !r.deps) return;
      if (needs(r.url, new Set())) return;     // runs through this loader already
      r.wpTried = true;
      import(r.url).then((ns) => patchRuntime(ns.__webpack_require__, r.url)).catch(() => {});
    });
  }

  // ---------- defining + running ----------
  window.__smdefine = function (url, fn) { const r = R.get(url); if (r) r.fn = fn; };

  function define(r) {
    if (r.defining) return r.defining;
    r.defining = ensureCode(r).then(() => defineNow(r));
    return r.defining;
  }
  function defineNow(r) {
    const code = r.info.code;
    // kept so the page log can show the code at a line named in an error stack
    try { const l = window.__smEvals || (window.__smEvals = []); if (l.length < 80) l.push({ name: r.url, code }); } catch (e) {}
    return (bridge
      ? bridge.postMessage({ op: 'eval', code })
      : Promise.resolve((0, eval)(code))
    ).then(() => { if (!r.fn) throw new Error('module did not define: ' + r.url); });
  }

  function makeNs(r) {
    if (r.ns) return r.ns;
    const ns = Object.create(null);
    try { Object.defineProperty(ns, Symbol.toStringTag, { value: 'Module' }); } catch (e) {}
    return (r.ns = ns);
  }

  // Fetch and define every rewritten module of a graph at once. Running them (their
  // order matters) stays one by one, but waiting for each one's code in turn was slow.
  function prewarm(url) {
    const r = R.get(url);
    if (!r || r.warmed) return;
    r.warmed = true;
    if (r.needs && r.info) define(r).catch(() => {});
    (r.deps || []).forEach(prewarm);
  }

  // Modules this page ran rewritten are remembered. Next visit, once the page has
  // settled, they are fetched and set up in the background (not run), so the first
  // message doesn't wait for dozens of them at the moment it is sent.
  const WARM_KEY = 'sm-warm-list';
  let warmList = [];
  try { warmList = JSON.parse(localStorage.getItem(WARM_KEY) || '[]'); } catch (e) {}
  const warmSeen = new Set(warmList);
  let warmTimer = 0;
  function noteWarm(url) {
    if (/^data:|#sm-inline/.test(url) || warmSeen.has(url)) return;
    warmSeen.add(url);
    warmList.push(url);
    if (warmList.length > 220) warmList = warmList.slice(-220);
    clearTimeout(warmTimer);
    warmTimer = setTimeout(() => { try { localStorage.setItem(WARM_KEY, JSON.stringify(warmList)); } catch (e) {} }, 3000);
  }
  function warmUp() {
    const todo = warmList.slice().filter((u) => !R.has(u) || !R.get(u).warmed);
    let i = 0, count = 0;
    const step = () => {
      if (i >= todo.length) { if (count) smlog('background setup done for ' + count + ' modules'); return; }
      const batch = todo.slice(i, i += 5);
      Promise.all(batch.map((u) => loadGraph(u).then(() => { if (R.get(u) && R.get(u).info) { needs(u, new Set()); prewarm(u); count++; } }).catch(() => {}))).then(() => setTimeout(step, 120));
    };
    step();
  }
  const kick = () => setTimeout(warmUp, 1500);
  if (FAST) { if (document.readyState === 'complete') kick(); else window.addEventListener('load', kick, { once: true }); }

  async function run(url) {
    const r = R.get(url);
    if (window.__smTraceRun && window.__smTraceRun++ < 60) smlog('run ' + url.split('/').pop() + ' needs=' + r.needs + ' deps=' + (r.deps ? r.deps.length : 'none'));
    if (r.running && !r.finished) return r.ns;   // cycle: hand back the partly filled namespace
    if (r.done) return r.done;
    if (!r.needs) {
      r.done = import(url).catch((e) => {
        smlog('native import failed, running shimmed: ' + url.split('/').pop() + ' (' + e.message + ')');
        saveBad(url);
        r.needs = true; r.done = null; return run(url);
      });
      return r.done;
    }
    if (FAST) { prewarm(url); noteWarm(url); }
    r.running = true;
    const ns = makeNs(r);
    const t0 = performance.now();
    r.done = (async () => {
      // Like real modules: bind the exports first, then run the imports, then the body.
      // A module that imports one still being set up (a cycle) sees its exports already.
      const depNs = [];
      for (let k = 0; k < r.deps.length; k++) {
        const d = R.get(r.deps[k]);
        depNs[k] = d && d.needs ? makeNs(d) : await run(r.deps[k]);
      }
      await define(r);
      const lateStars = [];
      const exportFn = (getters, stars) => {
        for (const k in getters) Object.defineProperty(ns, k, { get: getters[k], enumerable: true, configurable: true });
        stars.forEach((k) => lateStars.push(k));
      };
      let open, fail;
      const gate = new Promise((res, rej) => { open = res; fail = rej; });
      const meta = { url: r.inline != null ? document.baseURI : r.url, resolve: (s) => resolve(s, r.base || r.url) };
      const dyn = (spec) => dynImport(spec, r.base || r.url);
      const body = r.fn(depNs, exportFn, meta, dyn, gate);     // runs up to the gate
      body.catch(() => {});
      try {
        for (let k = 0; k < r.deps.length; k++) {
          const d = R.get(r.deps[k]);
          if (d && d.needs) await run(r.deps[k]);
        }
        lateStars.forEach((k) => {
          const src = depNs[k];
          for (const key in src) {
            if (key === 'default' || Object.prototype.hasOwnProperty.call(ns, key)) continue;
            Object.defineProperty(ns, key, { get: () => src[key], enumerable: true, configurable: true });
          }
        });
        open();
      } catch (e) { fail(e); throw e; }
      await body;
      r.finished = true;
      const dt = Math.round(performance.now() - t0);
      if (dt > 400) smlog('slow module (' + dt + ' ms incl. its imports): ' + url.split('/').pop().slice(0, 50));
      return ns;
    })();
    return r.done;
  }

  async function dynImport(spec, parent) {
    const url = resolve(String(spec), parent);
    await loadGraph(url);
    needs(url, new Set());
    return run(url);
  }

  // ---------- roots ----------
  const seen = new WeakSet();
  let rootQueue = Promise.resolve();
  let inlineN = 0;

  // Safari reports a module file whose imports need the page's import map as a
  // failed load, and the page reacts (retry, then "couldn't load some features").
  // When the tweak runs that module itself, hold that report back and say "load"
  // once the tweak's run succeeded; if it fails too, pass the failure on.
  const finish = (script, ok) => {
    if (ok === true) script.__smOk = 1;
    if (ok === false) script.__smBad = 1;
    if (!script.__smErrSeen || script.__smSent) return;
    if (!script.__smOk && !script.__smBad) return;
    script.__smSent = 1;
    clearTimeout(script.__smTimer);
    try {
      if (script.__smOk) { script.dispatchEvent(new Event('load')); smlog('told the page its module loaded (' + (script.src || '').split('/').pop().slice(0, 40) + ')'); }
      else { script.__smPass = 1; script.dispatchEvent(new Event('error')); }
    } catch (e) {}
  };

  async function root(script) {
    if (seen.has(script)) return;
    seen.add(script);
    let url;
    if (script.src) { url = script.src; if (/^data:/i.test(url)) rec(url).base = document.baseURI; }
    else {
      url = document.baseURI.split('#')[0] + '#sm-inline-' + (inlineN++);
      const r = rec(url);
      r.inline = script.textContent;
      r.base = document.baseURI;
    }
    // Fetch right away, but run one page script at a time, in the order they
    // arrived (like real module scripts). Two graphs run side by side would let
    // the second one read a shared module (webpack's core) before it is set up.
    const loading = loadGraph(url);
    loading.catch(() => {});
    const turn = rootQueue;
    let release;
    rootQueue = new Promise((res) => { release = res; });
    try {
      await turn;
      await loading;
      const r = R.get(url);
      if (!needs(url, new Set())) {
        // Safari ran it natively, unless this tag already failed: then it's
        // a file too big to check up front that Safari can't parse
        if (!script.__smFailed) { patchRuntimes(); return; }
        r.needs = true;
      }
      // define everything this graph needs in parallel, then run in order
      const todo = [];
      const walk = (u, s) => { if (s.has(u)) return; s.add(u); const x = R.get(u); if (x.needs) todo.push(x); x.deps.forEach((d) => walk(d, s)); };
      walk(url, new Set());
      await Promise.all(todo.map((x) => define(x).catch(() => {})));
      await run(url);
      smlog('ran module graph: ' + (script.src ? script.src.split('/').pop() : 'inline') + ' (' + todo.length + ' modules)');
      patchRuntimes();
      finish(script, true);
    } catch (e) {
      finish(script, false);
      const label = script.src ? (/^data:/i.test(script.src) ? 'inline data: module' : script.src.split('/').pop().slice(0, 80)) : 'inline';
      smlog(('module failed: ' + label + ': ' + (e && e.message) + stackWhere(e)).slice(0, 1500));
    } finally { release(); }
  }

  async function scanAll() {
    const list = [...document.querySelectorAll('script[type="module"]')];
    for (const s of list) await root(s);
  }

  // Only step in when Safari can't run the page's modules itself: there is
  // an import map (Safari 16.4), or a module failed to parse. Checking every
  // module of a big app (ChatGPT: hundreds, several MB) costs many seconds.
  let active = false;
  const activate = (why) => {
    if (active) return;
    active = true;
    smlog('module loader on: ' + why);
    scanAll();
  };
  const check = () => { if (document.querySelector('script[type="importmap"]')) activate('page has an import map'); };
  window.addEventListener('error', (e) => {
    if (!e) return;
    // Safari 15 reports a module file it can't parse only as a plain "error"
    // event on its <script type="module">, with no message (loadout.tf)
    const t = e.target;
    if (t && t !== window && t.localName === 'script') {
      if (t.type === 'module' && t.src && !t.__smPass && (active || document.querySelector('script[type="importmap"]'))) {
        // hold the report back until the tweak has tried the module itself
        t.__smFailed = 1;
        t.__smErrSeen = 1;
        e.stopImmediatePropagation();
        e.preventDefault();
        if (!active) activate('a module file failed (' + t.src.split('/').pop().slice(0, 60) + ')');
        else root(t);
        clearTimeout(t.__smTimer);
        t.__smTimer = setTimeout(() => finish(t, false), 20000);
        finish(t);
        return;
      }
      if (t.type === 'module' && t.src) t.__smFailed = 1;
      if (!active && t.type === 'module' && t.src) activate('a module file failed (' + t.src.split('/').pop().slice(0, 60) + ')');
      return;
    }
    if (active || !(e.error instanceof SyntaxError || /SyntaxError|Unexpected|Invalid regular expression|module specifier/i.test(String(e.message)))) return;
    if (!document.querySelector('script[type="module"]')) return;
    activate('a module failed to load (' + String(e.message).slice(0, 60) + ')');
  }, true);

  // Native module scripts run after parsing; start right after that.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check);
  else setTimeout(check, 0);

  new MutationObserver((muts) => {
    if (document.readyState === 'loading') return;
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1 || n.localName !== 'script') continue;
      if (n.type === 'importmap') activate('page added an import map');
      else if (active && n.type === 'module') root(n);
    }
  }).observe(document, { childList: true, subtree: true });

  // Some pages load their own chunks through a global helper instead of
  // import() in each file (claude.ai: window.$lk$.import). Safari 15.1 rejects a
  // chunk it can't parse (regex lookbehind, class static blocks), and the page
  // answers with "couldn't load some features". When that happens, run the chunk
  // through this loader instead and hand the page its module object.
  (function () {
    const done = new WeakSet();
    let failedLogged = 0, okLogged = 0, calls = 0, pend = 0;
    const baseURL = () => { const s = document.querySelector('script[type="module"][src]'); return s ? s.src : document.baseURI; };
    const looksUnparsable = (err) => err instanceof SyntaxError || /SyntaxError|Unexpected|regular expression|Importing a module script failed/i.test(String((err && err.message) || err));
    const wrapFn = (f) => {
      if (typeof f !== 'function' || f.__smWrapped || f.__smw) return f;
      const w = function (spec) {
        let p;
        const nm = String(spec).split('/').pop().slice(0, 50);
        let settled = false;
        if (calls++ < 14) smlog('chunk import called: ' + nm);
        try { p = f.apply(this, arguments); } catch (err) { p = Promise.reject(err); }
        Promise.resolve(p).then(() => { settled = true; }, () => { settled = true; });
        setTimeout(() => { if (!settled && pend++ < 8) smlog('chunk import STILL PENDING after 4s: ' + nm); }, 4000);
        if (okLogged < 10) Promise.resolve(p).then(() => { if (okLogged++ < 10) smlog('chunk import ok: ' + String(spec).split('/').pop().slice(0, 50)); }, () => {});
        return Promise.resolve(p).catch((err) => {
          if (failedLogged++ < 6) smlog('chunk import rejected: ' + String(spec).split('/').pop().slice(0, 50) + ' (' + String((err && err.name) || '') + ': ' + String((err && err.message) || err).slice(0, 80) + ')');
          if (typeof spec !== 'string' || !looksUnparsable(err)) throw err;
          smlog('chunk failed natively, running it through the tweak: ' + spec.split('/').pop().slice(0, 50) + ' (' + String((err && err.message) || err).slice(0, 60) + ')');
          return dynImport(spec, baseURL());
        });
      };
      w.__smWrapped = 1;
      return w;
    };
    const hook = (o) => {
      if (!o || typeof o !== 'object' || done.has(o)) return;
      done.add(o);
      smlog('hooked the page\'s chunk loader ($lk$.import is ' + typeof o.import + ')');
      let fn = wrapFn(o.import);
      try {
        Object.defineProperty(o, 'import', { configurable: true, enumerable: true, get: () => fn, set: (v) => { fn = wrapFn(v); } });
      } catch (e) { try { o.import = fn; } catch (e2) {} }
    };
    try {
      if (typeof window.__smChunkReadyResolve === 'function') {
        window.__smChunkReadyResolve((spec, err) => {
          smlog('chunk failed natively, running it through the tweak: ' + String(spec).split('/').pop().slice(0, 50) + ' (' + String((err && err.message) || err).slice(0, 60) + ')');
          return dynImport(spec, baseURL());
        });
        smlog('chunk fallback ready');
      }
    } catch (e) {}
    let cur = window.$lk$;
    try {
      Object.defineProperty(window, '$lk$', { configurable: true, enumerable: true, get: () => cur, set: (v) => { cur = v; try { hook(v); } catch (e) {} } });
    } catch (e) { /* already a plain global: hooked below instead */ }
    try { if (cur !== undefined) hook(cur); } catch (e) {}
    // in case the page creates it a little later in some other way
    const again = () => { try { if (window.$lk$ !== undefined) hook(window.$lk$); } catch (e) {} };
    setTimeout(again, 0);
    document.addEventListener('DOMContentLoaded', again);
    // poll for a while: also catches the helper being swapped in some other way
    let polls = 0;
    const iv = setInterval(() => {
      again();
      try {
        const o = window.$lk$;
        if (o && typeof o === 'object' && typeof o.import === 'function' && !o.import.__smWrapped && !o.import.__smw) {
          const w = wrapFn(o.import);
          try { Object.defineProperty(o, 'import', { configurable: true, enumerable: true, writable: true, value: w }); } catch (e) { try { o.import = w; } catch (e2) {} }
          if (!o.import.__smWrapped && !o.import.__smw) {
            // the page's object is locked: stand in for the whole global instead
            const px = new Proxy({}, {
              get: (t, k) => (k === 'import' ? w : Reflect.get(o, k)),
              set: (t, k, v) => Reflect.set(o, k, v),
              has: (t, k) => k in o,
              ownKeys: () => Reflect.ownKeys(o),
              getOwnPropertyDescriptor: (t, k) => { const d = Reflect.getOwnPropertyDescriptor(o, k); if (d) { d.configurable = true; if ('value' in d) d.value = k === 'import' ? w : d.value; } return d; },
              deleteProperty: (t, k) => Reflect.deleteProperty(o, k),
            });
            done.add(px);
            let ok = false;
            try { cur = px; ok = window.$lk$ === px; } catch (e) {}
            if (!ok) { try { window.$lk$ = px; ok = window.$lk$ === px; } catch (e) {} }
            smlog('replaced $lk$ with a stand-in: ' + (ok ? 'yes' : 'NO, could not'));
            clearInterval(iv);
            return;
          }
          smlog('wrapped $lk$.import late (poll)');
        }
      } catch (e) {}
      if (++polls > 200) clearInterval(iv);
    }, 50);
    // modulepreload links that fail
    let linkErrs = 0;
    addEventListener('error', (ev) => {
      try { const t = ev.target; if (t && t.tagName === 'LINK' && linkErrs++ < 8) smlog('preload link failed: ' + String(t.href).split('/').pop()); } catch (e) {}
    }, true);
  })();
}
