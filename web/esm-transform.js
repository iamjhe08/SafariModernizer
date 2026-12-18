// Turns an ES module's source into a classic-script function that our
// loader can run, so modules work on Safari 15.1 without import maps.
// Also rewrites syntax Safari 15.1 can't parse (regex lookbehind literals,
// class static blocks).
import { Parser } from 'acorn';

const isRelOrURL = (s) => /^(\/|\.\/|\.\.\/)/.test(s) || /^[a-z][a-z0-9+.-]*:/i.test(s);
export const isBare = (s) => !isRelOrURL(s);

// All nodes of a tree (a plain loop: generators are slow on big bundles)
function nodes(root) {
  const out = [], stack = [root];
  while (stack.length) {
    const n = stack.pop();
    if (!n || typeof n.type !== 'string') continue;
    out.push(n);
    for (const k in n) {
      if (k === 'loc' || k === 'start' || k === 'end' || k === 'type') continue;
      const v = n[k];
      if (Array.isArray(v)) { for (let i = v.length - 1; i >= 0; i--) if (v[i] && typeof v[i].type === 'string') stack.push(v[i]); }
      else if (v && typeof v.type === 'string') stack.push(v);
    }
  }
  return out;
}

function patternNames(p, out) {
  if (!p) return out;
  switch (p.type) {
    case 'Identifier': out.push(p.name); break;
    case 'ObjectPattern': p.properties.forEach((q) => patternNames(q.type === 'RestElement' ? q.argument : q.value, out)); break;
    case 'ArrayPattern': p.elements.forEach((e) => e && patternNames(e, out)); break;
    case 'RestElement': patternNames(p.argument, out); break;
    case 'AssignmentPattern': patternNames(p.left, out); break;
  }
  return out;
}

const nameOf = (n) => (n.type === 'Literal' ? String(n.value) : n.name);
const BAD_REGEX = /\(\?<[=!]/;

// Quick check for syntax Safari 15.1 can't parse, in classic or module code.
// A lookbehind inside a string (new RegExp(`(?<=x)`)) is fine: the RegExp
// stand-in handles it at run time. Only regex literals (/(?<=x)/) need the
// full rewrite, so look at what comes just before each hit: the nearest
// slash or quote on the same line. This avoids parsing multi-MB bundles
// (ChatGPT's) for nothing, which froze the page.
function literalLookbehind(src) {
  const re = /\(\?<[=!]/g;
  let m;
  while ((m = re.exec(src))) {
    let k = m.index - 1, stop = Math.max(0, m.index - 400), opener = '';
    for (; k >= stop; k--) {
      const c = src[k];
      if (c === '\n' || c === '\r') break;
      if ((c === '/' || c === '`' || c === '"' || c === "'") && src[k - 1] !== '\\') { opener = c; break; }
    }
    if (opener === '/' || opener === '') return true;
  }
  return false;
}
// Safari 15.1 mishandles ??= ||= &&= on private fields (this.#x ??= v leaves it
// unset), which x.com's tweet tracker relies on. a ??= b is written out as a ?? (a = b).
const PRIV_LOGICAL = /#[A-Za-z_$][\w$]*\s*(?:\?\?|\|\||&&)=/;
// claude.ai's own chunk loader (a module that sets $lk$.import) loads every feature
// file with a native import() that Safari 15.1 refuses for some of them, and its
// modules hold a private copy of that function, so it can't be hooked from outside.
// Running the loader module itself through this tweak routes those imports here.
const PAGE_LOADER = /\$lk\$\.import\s*=\s*[A-Za-z_$]/;
export function needsSyntaxFix(src) {
  return (BAD_REGEX.test(src) && literalLookbehind(src)) || /\bstatic\s*\{/.test(src) || PRIV_LOGICAL.test(src) || PAGE_LOADER.test(src);
}

function syntaxEdits(ast, src, edits) {
  let sb = 0, changed = false;
  for (const n of nodes(ast)) {
    if (n.type === 'Literal' && n.regex && (BAD_REGEX.test(n.regex.pattern) || n.regex.flags.includes('v'))) {
      edits.push({ s: n.start, e: n.end, t: '(new RegExp(' + JSON.stringify(n.regex.pattern) + ',' + JSON.stringify(n.regex.flags) + '))' });
      changed = true;
    } else if (n.type === 'AssignmentExpression' && (n.operator === '??=' || n.operator === '||=' || n.operator === '&&=') &&
      n.left.type === 'MemberExpression' && n.left.property.type === 'PrivateIdentifier' && n.left.object.type === 'ThisExpression') {
      // touch only the operator and the very end: the right side may sit in parentheses
      const L = src.slice(n.left.start, n.left.end);
      const op = src.indexOf(n.operator, n.left.end);
      if (op >= 0 && /^\s*$/.test(src.slice(n.left.end, op)) && op < n.right.start) {
        edits.push({ s: n.start, e: n.start, t: '(' });
        edits.push({ s: op, e: op + 3, t: n.operator.slice(0, -1) + ' (' + L + ' =' });
        edits.push({ s: n.end, e: n.end, t: '))' });
        changed = true;
      }
    } else if (n.type === 'StaticBlock') {
      const brace = src.indexOf('{', n.start);
      edits.push({ s: n.start, e: brace + 1, t: 'static __smsb' + (sb++) + '=(()=>{' });
      edits.push({ s: n.end - 1, e: n.end, t: '})();' });
      changed = true;
    }
  }
  return changed;
}

function apply(src, edits) {
  edits.sort((a, b) => b.s - a.s);
  let out = src;
  for (const ed of edits) out = out.slice(0, ed.s) + ed.t + out.slice(ed.e);
  return out;
}

// Quick fix for big classic scripts whose only problem is lookbehind regex
// literals (Calendly's 6 MB bundle has two, from the "marked" library).
// Finds each literal around a hit without parsing the whole file, checks it
// with the parser, and swaps in new RegExp(...), which the RegExp stand-in
// handles. Returns null when unsure (the full fix then decides).
const REGEX_BEFORE = /[(,=:[!&|?{};+\-*%<>~^]$|(?:^|[^\w$.])(?:return|typeof|case|do|else|in|of|void|yield|await|delete|throw|new)$/;
function literalAt(src, s) {
  let j = s + 1, cls = false;
  for (; j < src.length; j++) {
    const c = src[j];
    if (c === '\n' || c === '\r') return null;
    if (c === '\\') { j++; continue; }
    if (cls) { if (c === ']') cls = false; continue; }
    if (c === '[') cls = true;
    else if (c === '/') break;
  }
  if (j >= src.length) return null;
  let e = j + 1;
  while (e < src.length && /[a-z]/.test(src[e])) e++;
  return e;
}
export function fastFixScript(src) {
  if (!BAD_REGEX.test(src) || /\bstatic\s*\{/.test(src)) return null;
  const edits = [], done = new Set();
  const re = /\(\?<[=!]/g;
  let m;
  while ((m = re.exec(src))) {
    const stop = Math.max(0, m.index - 2000);
    // The literal's opening slash: nearest one that gives a valid regex
    // literal covering this hit, in a place where a regex can start. None:
    // the hit is inside a string, which is fine as it is.
    let found = false;
    for (let s = m.index - 1; s >= stop && !found; s--) {
      const c = src[s];
      if (c === '\n' || c === '\r') break;
      if (c !== '/' || src[s - 1] === '\\') continue;
      if (done.has(s)) { found = true; break; }
      const e = literalAt(src, s);
      if (!e || e <= m.index) continue;
      const before = src.slice(Math.max(0, s - 12), s).replace(/\s+$/, '');
      if (before && !REGEX_BEFORE.test(before)) continue;
      let node;
      try { node = Parser.parseExpressionAt('(' + src.slice(s, e) + ')', 0, { ecmaVersion: 'latest' }); } catch (x) { continue; }
      if (!node || node.type !== 'Literal' || !node.regex) continue;
      edits.push({ s, e, t: '(new RegExp(' + JSON.stringify(node.regex.pattern) + ',' + JSON.stringify(node.regex.flags) + '))' });
      done.add(s);
      found = true;
    }
  }
  return edits.length ? apply(src, edits) : null;
}

// Classic script: only fix syntax. Returns null when nothing to change.
export function fixScript(src) {
  if (!needsSyntaxFix(src)) return null;
  const ast = Parser.parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, allowReturnOutsideFunction: true });
  const edits = [];
  if (!syntaxEdits(ast, src, edits)) return null;
  return apply(src, edits);
}

// Quick text scan: does this module need rewriting at all? Returns
// { deps, needsSelf } without a full parse, or null when unsure.
// Specifiers inside strings or comments may show up as extra deps, which only
// costs an extra lookup; anything that looks bare or uses new syntax goes to
// the full parser.
const STATIC_SPEC = /(?:^|[;}\n\r)\s])(?:import|export)\s*(?:[\w$*{}\s,]+?\s*from\s*)?["']([^"'\n]+)["']/g;
// (not import("${x}") inside a template string: that's built at run time)
const DYN_BARE = /\bimport\s*\(\s*["'](?![./]|[a-z][a-z0-9+.-]*:|\$\{)[^"'$`]+["']\s*\)/i;

// Relative/URL dependencies only, no checks (for modules too big to parse here)
export function quickDeps(src) {
  const deps = [];
  let m;
  STATIC_SPEC.lastIndex = 0;
  while ((m = STATIC_SPEC.exec(src))) if (!isBare(m[1]) && deps.indexOf(m[1]) === -1) deps.push(m[1]);
  return { deps, needsSelf: false, code: null };
}
export function quickScan(src) {
  if (needsSyntaxFix(src) || DYN_BARE.test(src)) return null;
  const deps = [];
  let m;
  STATIC_SPEC.lastIndex = 0;
  while ((m = STATIC_SPEC.exec(src))) {
    const spec = m[1];
    if (isBare(spec)) return null;
    if (deps.indexOf(spec) === -1) deps.push(spec);
  }
  return { deps, needsSelf: false, code: null };
}

// Module -> { deps: [specifiers], needsSelf, code }
// code is: __smdefine(url, async function(__smI,__smE,__smM,__smD,__smG){...})
// Exports are defined first, then the function waits on __smG until its imports have run (like real modules, so import cycles work)
export function transformModule(src, url) {
  const ast = Parser.parse(src, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });
  const deps = [];
  const depIdx = (spec) => { let i = deps.indexOf(spec); if (i === -1) { i = deps.length; deps.push(spec); } return i; };
  const edits = [];
  const header = [];
  const getters = [];   // [exportName, jsExpression]
  const stars = [];
  let needsSelf = false;
  let def = 0;
  const bindings = new Map();   // imported local name -> live access expression

  for (const n of ast.body) {
    if (n.type === 'ImportDeclaration') {
      const i = depIdx(n.source.value);
      for (const sp of n.specifiers) {
        if (sp.type === 'ImportNamespaceSpecifier') header.push('const ' + sp.local.name + '=__smI[' + i + '];');
        else {
          const imported = sp.type === 'ImportDefaultSpecifier' ? 'default' : nameOf(sp.imported);
          bindings.set(sp.local.name, '__smI[' + i + '][' + JSON.stringify(imported) + ']');
        }
      }
      edits.push({ s: n.start, e: n.end, t: '' });
    } else if (n.type === 'ExportNamedDeclaration') {
      if (n.declaration) {
        const d = n.declaration;
        const names = d.type === 'VariableDeclaration'
          ? d.declarations.reduce((a, v) => patternNames(v.id, a), [])
          : [d.id.name];
        names.forEach((nm) => getters.push([nm, nm]));
        edits.push({ s: n.start, e: d.start, t: '' });
      } else if (n.source) {
        const i = depIdx(n.source.value);
        n.specifiers.forEach((sp) => getters.push([nameOf(sp.exported), '__smI[' + i + '][' + JSON.stringify(nameOf(sp.local)) + ']']));
        edits.push({ s: n.start, e: n.end, t: '' });
      } else {
        n.specifiers.forEach((sp) => getters.push([nameOf(sp.exported), nameOf(sp.local)]));
        edits.push({ s: n.start, e: n.end, t: '' });
      }
    } else if (n.type === 'ExportAllDeclaration') {
      const i = depIdx(n.source.value);
      if (n.exported) getters.push([nameOf(n.exported), '__smI[' + i + ']']);
      else stars.push(i);
      edits.push({ s: n.start, e: n.end, t: '' });
    } else if (n.type === 'ExportDefaultDeclaration') {
      const d = n.declaration;
      if ((d.type === 'FunctionDeclaration' || d.type === 'ClassDeclaration') && d.id) {
        getters.push(['default', d.id.name]);
        edits.push({ s: n.start, e: d.start, t: '' });
      } else {
        const v = '__smdef' + (def++);
        getters.push(['default', v]);
        edits.push({ s: n.start, e: d.start, t: 'const ' + v + '=' });
        if (d.type !== 'FunctionDeclaration' && d.type !== 'ClassDeclaration') edits.push({ s: d.end, e: d.end, t: ';' });
      }
    }
  }

  // Named imports are live bindings. Rewrite references to read through the
  // namespace, unless the same name is declared somewhere else in the module
  // (then fall back to a one-time copy, which is fine for bundler output).
  if (bindings.size) {
    // Find which names each scope declares, in one pass, so a reference to an
    // import is only left alone where a local of the same name really shadows it
    const scopes = new Map();
    const addAll = (set, pat) => patternNames(pat, []).forEach((x) => set.add(x));
    const collect = (node, fn, blk) => {
      if (!node || typeof node.type !== 'string') return;
      const t = node.type;
      if (t === 'FunctionDeclaration' || t === 'FunctionExpression' || t === 'ArrowFunctionExpression') {
        const S = new Set();
        scopes.set(node, S);
        if (node.id) { if (t === 'FunctionDeclaration') blk.add(node.id.name); else S.add(node.id.name); }
        node.params.forEach((q) => addAll(S, q));
        node.params.forEach((q) => collect(q, S, S));
        if (node.body.type === 'BlockStatement') node.body.body.forEach((c) => collect(c, S, S));
        else collect(node.body, S, S);
        return;
      }
      if (t === 'StaticBlock') {
        const S = new Set();
        scopes.set(node, S);
        node.body.forEach((c) => collect(c, S, S));
        return;
      }
      let b2 = blk;
      if (t === 'BlockStatement' || t === 'ForStatement' || t === 'ForInStatement' || t === 'ForOfStatement' || t === 'SwitchStatement') {
        b2 = new Set();
        scopes.set(node, b2);
      } else if (t === 'CatchClause') {
        b2 = new Set();
        scopes.set(node, b2);
        if (node.param) addAll(b2, node.param);
      } else if (t === 'ClassDeclaration' || t === 'ClassExpression') {
        if (node.id) {
          if (t === 'ClassDeclaration') blk.add(node.id.name);
          const K = new Set([node.id.name]);
          scopes.set(node, K);
        }
      } else if (t === 'VariableDeclaration') {
        const target = node.kind === 'var' ? fn : blk;
        node.declarations.forEach((d) => addAll(target, d.id));
      }
      for (const k in node) {
        if (k === 'start' || k === 'end' || k === 'loc' || k === 'type') continue;
        const v = node[k];
        if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) if (v[i] && typeof v[i].type === 'string') collect(v[i], fn, b2); }
        else if (v && typeof v.type === 'string') collect(v, fn, b2);
      }
    };
    const top = new Set();
    ast.body.forEach((n) => collect(n, top, top));

    const live = bindings;
    const chain = [];
    const shadowed = (name) => { for (let i = chain.length - 1; i >= 0; i--) if (chain[i].has(name)) return true; return false; };
    const visit = (node, parent, key) => {
      if (!node || typeof node.type !== 'string') return;
      if (node.type === 'ImportDeclaration' || (node.type === 'ExportNamedDeclaration' && !node.declaration)) return;
      const sc = scopes.get(node);
      if (sc) chain.push(sc);
      if (node.type === 'Property' && node.shorthand && node.value.type === 'Identifier' && live.has(node.value.name) && parent && parent.type === 'ObjectExpression' && !shadowed(node.value.name)) {
        edits.push({ s: node.start, e: node.end, t: node.key.name + ':(0,' + live.get(node.value.name) + ')' });
      } else if (node.type === 'Identifier' && live.has(node.name)) {
        const skip = shadowed(node.name) || (parent && (
          (parent.type === 'MemberExpression' && key === 'property' && !parent.computed) ||
          ((parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition') && key === 'key' && !parent.computed) ||
          parent.type === 'LabeledStatement' || parent.type === 'BreakStatement' || parent.type === 'ContinueStatement' ||
          parent.type === 'MetaProperty'));
        if (!skip) {
          const isWrite = parent && ((parent.type === 'AssignmentExpression' && key === 'left') || parent.type === 'UpdateExpression');
          edits.push({ s: node.start, e: node.end, t: isWrite ? node.name : '(0,' + live.get(node.name) + ')' });
        }
      } else {
        for (const k in node) {
          if (k === 'start' || k === 'end' || k === 'loc') continue;
          const v = node[k];
          if (Array.isArray(v)) v.forEach((c) => visit(c, node, k));
          else if (v && typeof v.type === 'string') visit(v, node, k);
        }
      }
      if (sc) chain.pop();
    };
    ast.body.forEach((n) => visit(n, ast, 'body'));
    // export getters that point at a live import
    getters.forEach((g) => { if (live.has(g[1])) g[1] = live.get(g[1]); });
  }

  // Report errors that React-style error boundaries catch: pages that show
  // "Something went wrong" otherwise hide the cause from every log
  const BOUNDARY = { getDerivedStateFromError: 1, componentDidCatch: 1 };
  const hookBoundary = (fn) => {
    if (!fn || !/Function/.test(fn.type) || !fn.body || fn.body.type !== 'BlockStatement') return;
    const p0 = fn.params[0];
    if (!p0 || p0.type !== 'Identifier') return;
    edits.push({ s: fn.body.start, e: fn.body.start + 1, t: '{try{window.__smCaught&&window.__smCaught(' + p0.name + ')}catch(_e){}' });
  };
  for (const n of nodes(ast)) {
    if ((n.type === 'MethodDefinition' || n.type === 'Property') && !n.computed && n.key && BOUNDARY[n.key.name || n.key.value] === 1) hookBoundary(n.value);
    else if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && !n.left.computed && n.left.property && BOUNDARY[n.left.property.name] === 1) hookBoundary(n.right);
    if (n.type === 'MetaProperty' && n.meta.name === 'import') {
      edits.push({ s: n.start, e: n.end, t: '__smM' });
    } else if (n.type === 'ImportExpression') {
      edits.push({ s: n.start, e: n.start + 6, t: '__smD' });
      if (n.source.type === 'Literal' && typeof n.source.value === 'string' && isBare(n.source.value)) needsSelf = true;
    }
  }
  if (syntaxEdits(ast, src, edits)) needsSelf = true;
  if (PAGE_LOADER.test(src)) needsSelf = true;
  if (deps.some(isBare)) needsSelf = true;

  const exp = '__smE({' + getters.map(([k, v]) => JSON.stringify(k) + ':()=>' + v).join(',') + '},[' + stars.join(',') + ']);';
  const body = apply(src, edits).replace(/^#!.*/, '');
  const code = '__smdefine(' + JSON.stringify(url) + ',async function(__smI,__smE,__smM,__smD,__smG){"use strict";' +
    header.join('') + exp + 'await __smG;\n' + body + '\n});void 0;';
  return { deps, needsSelf, code };
}
