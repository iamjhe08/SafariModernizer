// Extra CSS conversions for Safari 15.1.
// - dvh/svh/lvh, dvw..., container units -> viewport units
// - :state(x), :--x -> [state--x] (matches the ElementInternals polyfill)
// - overflow: clip -> adds overflow: hidden before it
// - -webkit- prefixes Safari 15 still needs
// Each conversion only runs when this Safari lacks the feature (caps.js), so
// on iOS 16 and 17 most of this is skipped.
import { getCaps } from './caps.js';

const UNIT_MAP = {
  dvh: 'vh', svh: 'vh', lvh: 'vh', dvw: 'vw', svw: 'vw', lvw: 'vw',
  dvi: 'vw', svi: 'vw', lvi: 'vw', dvb: 'vh', svb: 'vh', lvb: 'vh',
  dvmin: 'vmin', svmin: 'vmin', lvmin: 'vmin', dvmax: 'vmax', svmax: 'vmax', lvmax: 'vmax',
  cqw: 'vw', cqi: 'vw', cqh: 'vh', cqb: 'vh', cqmin: 'vmin', cqmax: 'vmax',
};
const VP_UNITS = 'dvh|svh|lvh|dvw|svw|lvw|dvi|svi|lvi|dvb|svb|lvb|dvmin|svmin|lvmin|dvmax|svmax|lvmax';
const CQ_UNITS = 'cqw|cqi|cqh|cqb|cqmin|cqmax';
let unitRe = null;
function getUnitRe() {
  if (unitRe !== null) return unitRe;
  const c = getCaps();
  const u = [];
  if (!c.dvh) u.push(VP_UNITS);
  if (!c.cq) u.push(CQ_UNITS);
  unitRe = u.length ? new RegExp('(\\d*\\.?\\d+)(' + u.join('|') + ')\\b', 'gi') : false;
  return unitRe;
}

let prefixProps = null;
const PREFIX_PROPS = { has: (p) => (prefixProps || (prefixProps = new Set(getCaps().missingPrefix))).has(p) };

function hasSibling(decl, prop) {
  let found = false;
  decl.parent.each((n) => { if (n.type === 'decl' && n.prop.toLowerCase() === prop) found = true; });
  return found;
}

export const extraCssPlugin = () => ({
  postcssPlugin: 'sm-extra-css',
  Declaration(decl) {
    if (decl.__sm) return;
    const prop = decl.prop.toLowerCase();

    // viewport-relative and container units
    const UNIT_RE = getUnitRe();
    if (UNIT_RE && UNIT_RE.test(decl.value)) {
      UNIT_RE.lastIndex = 0;
      decl.value = decl.value.replace(UNIT_RE, (m, n, u) => {
        u = u.toLowerCase();
        // iOS: 1vh is the tall viewport (toolbars hidden). The small and dynamic
        // heights come from variables the page script keeps up to date.
        if (u === 'svh' || u === 'svb') return 'calc(' + n + ' * var(--sm-svh, 1vh))';
        if (u === 'dvh' || u === 'dvb') return 'calc(' + n + ' * var(--sm-dvh, 1vh))';
        return n + UNIT_MAP[u];
      });
    }
    if (UNIT_RE) UNIT_RE.lastIndex = 0;
    const caps = getCaps();

    // overflow: clip (Safari 16)
    if (!caps.overflowClip && /^overflow(-x|-y)?$/.test(prop) && /\bclip\b/i.test(decl.value)) {
      const fb = decl.clone({ value: decl.value.replace(/\bclip\b/gi, 'hidden') });
      fb.__sm = true;
      decl.before(fb);
    }

    // background-clip: text needs the prefix for gradient text
    if (!caps.clipText && prop === 'background-clip' && /\btext\b/i.test(decl.value) && !hasSibling(decl, '-webkit-background-clip')) {
      const p = decl.clone({ prop: '-webkit-background-clip' });
      p.__sm = true;
      decl.before(p);
    }

    if (PREFIX_PROPS.has(prop) && !hasSibling(decl, '-webkit-' + prop)) {
      const p = decl.clone({ prop: '-webkit-' + prop });
      p.__sm = true;
      decl.before(p);
    }
    decl.__sm = true;
  },
  Rule(rule) {
    if (rule.__smRule) return;
    rule.__smRule = true;
    const caps = getCaps();
    // :popover-open -> the class the Popover polyfill sets
    // (skip the escaped class form ".\:popover-open", or this would loop)
    if (!caps.popoverOpen && /(^|[^\\]):popover-open\b/.test(rule.selector)) rule.selector = rule.selector.replace(/(^|[^\\]):popover-open\b/g, '$1.\\:popover-open');
    if (caps.state || !/:state\(|:--[a-zA-Z]/.test(rule.selector)) return;
    rule.selector = rule.selector
      // skip escaped colons inside class names (Tailwind's .bg-\(image\:--x\))
      .replace(/(\\*):state\(\s*([\w-]+)\s*\)/g, (m, bs, n) => (bs.length % 2 ? m : bs + '[state--' + n.replace(/^--/, '') + ']'))
      .replace(/(\\*):--([\w-]+)/g, (m, bs, n) => (bs.length % 2 ? m : bs + '[state--' + n + ']'));
  },
});

// Features that need the full CSS processor (only the ones this Safari lacks)
let needs = null;
export function extraNeeds() {
  if (needs) return needs;
  const c = getCaps();
  const parts = [];
  if (!c.dvh) parts.push('(?:\\d)(?:dv|sv|lv)(?:h|w|i|b|min|max)\\b');
  if (!c.cq) parts.push('\\dcq(?:w|h|i|b|min|max)\\b');
  if (!c.state) parts.push(':state\\(|:--[a-z]');
  if (!c.has) parts.push(':has\\(');
  if (!c.focusVisible) parts.push(':focus-visible');
  if (!c.lightDark) parts.push('light-dark\\(');
  if (!c.popoverOpen) parts.push(':popover-open');
  if (!c.overflowClip) parts.push('overflow(?:-[xy])?\\s*:\\s*clip');
  needs = parts.length ? new RegExp(parts.join('|'), 'i') : /(?!)/;
  return needs;
}
export const EXTRA_NEEDS = { test: (css) => extraNeeds().test(css) };

// Only -webkit- prefixes needed: handled with a quick text replacement
let prefixRe = null, prefixReplace = null;
function prefixSetup() {
  if (prefixRe !== null) return;
  const c = getCaps();
  const props = c.missingPrefix.filter((p) => /^(backdrop-filter|mask|mask-image|mask-size|mask-position|mask-repeat|user-select|text-size-adjust|appearance|box-decoration-break|hyphens)$/.test(p));
  const parts = [];
  if (props.length) parts.push('(?:^|[;{\\s])(?:' + props.join('|') + ')\\s*:');
  if (!c.clipText) parts.push('background-clip\\s*:\\s*text');
  prefixRe = parts.length ? new RegExp(parts.join('|'), 'i') : false;
  prefixReplace = props.length ? new RegExp('(^|[;{\\s])(' + props.join('|') + ')\\s*:([^;}]*)', 'g') : null;
}
export const PREFIX_NEEDS = { test: (css) => { prefixSetup(); return !!prefixRe && prefixRe.test(css); } };
export function fastPrefix(css) {
  prefixSetup();
  let out = css;
  if (prefixReplace) out = out.replace(prefixReplace, (m, pre, prop, val) => pre + '-webkit-' + prop + ':' + val + ';' + prop + ':' + val);
  if (!getCaps().clipText) out = out.replace(/(^|[;{\s])background-clip\s*:\s*text\b/g, '$1-webkit-background-clip:text;background-clip:text');
  return out;
}
