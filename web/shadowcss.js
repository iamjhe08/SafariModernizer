// Fix CSS that lives inside web components: <style> tags in shadow roots,
// and constructed stylesheets (sheet.replaceSync / replace) that components
// share through adoptedStyleSheets. Layers are flattened in place, since a
// shadow tree is its own cascade.
import { needsFix, transform } from './cssfix-entry.js';
import { smlog } from './debug.js';
import { timed } from './safety.js';

export function startShadowCss() {
  const done = new WeakMap(); // style element -> text we wrote

  const memo = new Map();   // components share the same CSS text; rewrite it once
  const fixText = (css) => {
    if (!css || !needsFix(css)) return css;
    if (memo.has(css)) return memo.get(css);
    let out = css;
    try { out = timed('component CSS rewrite ' + Math.round(css.length / 1024) + ' KB', () => transform(css, document.baseURI), smlog); }
    catch (e) { smlog('shadow CSS fix failed: ' + e.message); }
    if (memo.size > 500) memo.clear();
    memo.set(css, out);
    return out;
  };

  const fixStyle = (st) => {
    const text = st.textContent;
    if (!text || done.get(st) === text) return;
    const out = fixText(text);
    done.set(st, out);
    if (out !== text) st.textContent = out;
  };

  const scan = (root) => {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('style').forEach(fixStyle);
  };

  const watch = (root) => {
    if (!root || root.__smWatched) return;
    root.__smWatched = true;
    scan(root);
    new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'characterData') {
          const p = m.target.parentNode;
          if (p && p.localName === 'style') fixStyle(p);
          continue;
        }
        if (m.target && m.target.localName === 'style') fixStyle(m.target);
        m.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return;
          if (n.localName === 'style') fixStyle(n); else scan(n);
        });
      }
    }).observe(root, { childList: true, subtree: true, characterData: true });
  };

  // every shadow root, whether a component made it or it came from
  // server-rendered <template shadowrootmode>
  window.__smOnShadowRoot = watch;
  const origAttach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function () {
    const r = origAttach.apply(this, arguments);
    try { watch(r); } catch (e) {}
    return r;
  };
  // roots that already exist (declarative ones made before this ran)
  const sweep = () => document.querySelectorAll('*').forEach((el) => { const r = el.shadowRoot; if (r) watch(r); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sweep);
  else sweep();

  // constructed stylesheets
  const P = window.CSSStyleSheet && CSSStyleSheet.prototype;
  if (P && P.replaceSync) {
    const rs = P.replaceSync;
    P.replaceSync = function (text) { return rs.call(this, fixText(String(text))); };
  }
  if (P && P.replace) {
    const rp = P.replace;
    P.replace = function (text) { return rp.call(this, fixText(String(text))); };
  }

  // Rules that page scripts add one at a time (sheet.insertRule). Safari 15
  // throws a SyntaxError for @layer, @property, nesting and so on, and that
  // error can stop the page's own code half way through drawing the UI.
  // Try the rule as written, then the rewritten form, and if Safari still
  // refuses, skip the rule instead of throwing.
  const hookInsert = (proto, owner) => {
    if (!proto || !proto.insertRule || proto.insertRule.__sm) return;
    const orig = proto.insertRule;
    const wrapped = function (rule, index) {
      try { return orig.apply(this, arguments); }
      catch (e) {
        if (!e || e.name !== 'SyntaxError' || typeof rule !== 'string') throw e;
        const at = index == null ? undefined : index;
        let parts = null;
        try { parts = splitRules(fixText(rule)); } catch (x) { parts = null; }
        if (parts && parts.length && !(parts.length === 1 && parts[0] === rule.trim())) {
          let pos = at, first = -1, ok = 0;
          for (const part of parts) {
            try {
              const i = orig.call(this, part, pos === undefined ? this.cssRules.length : pos);
              if (first < 0) first = i;
              if (pos !== undefined) pos = i + 1;
              ok++;
            } catch (x2) { /* this piece is not valid here either */ }
          }
          if (ok) return first;
        }
        smlog('skipped a CSS rule Safari cannot read (' + owner + '.insertRule): ' + rule.slice(0, 80));
        return at === undefined ? 0 : at;
      }
    };
    wrapped.__sm = 1;
    proto.insertRule = wrapped;
  };
  hookInsert(P, 'CSSStyleSheet');
  hookInsert(window.CSSGroupingRule && CSSGroupingRule.prototype, 'CSSGroupingRule');
}

// Split CSS text into its top-level rules (so each can go through insertRule)
export function splitRules(css) {
  const out = [];
  let depth = 0, start = 0, q = null;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === '/' && css[i + 1] === '*') { const e = css.indexOf('*/', i + 2); i = e < 0 ? css.length : e + 1; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { out.push(css.slice(start, i + 1).trim()); start = i + 1; } }
    else if (c === ';' && depth === 0) { out.push(css.slice(start, i + 1).trim()); start = i + 1; }
  }
  const rest = css.slice(start).trim();
  if (rest) out.push(rest);
  return out.filter(Boolean);
}
