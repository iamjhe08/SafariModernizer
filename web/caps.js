// What this Safari's CSS engine already supports. The CSS rewriter only
// converts features that are missing, so on iOS 16 and 17 most of the
// rewriting is skipped and the page's own styles are used as they are.
// Without CSS.supports (tests, very old engines) everything counts as missing,
// which gives the full iOS 15 behaviour.
import { iosVersion } from './env.js';

const S = (t) => {
  try { return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && !!CSS.supports(t); }
  catch (e) { return false; }
};
const MQ = (q) => {
  // Ask the browser's own matchMedia: the tweak wraps it to understand range
  // queries, which would make this Safari look like it supports them.
  try {
    const f = typeof matchMedia === 'function' ? (matchMedia.__smNative || matchMedia) : null;
    return !!f && !!f.call(window, q).matches;
  }
  catch (e) { return false; }
};
const G = (name) => { try { return typeof window !== 'undefined' && typeof window[name] !== 'undefined'; } catch (e) { return false; } };

let cached = null;

export function getCaps() {
  if (cached) return cached;
  const c = {
    layer: G('CSSLayerBlockRule'),                        // Safari 15.4
    // Safari 16.5 has strict nesting only; the relaxed form sites use is 17.2
    nesting: S('selector(&)') && (!iosVersion || iosVersion >= 17.2),
    oklab: S('color: oklch(0.5 0.1 100)'),                // 15.4
    colorMix: S('color: color-mix(in srgb, red, blue)'),  // 16.2
    container: G('CSSContainerRule') || S('container-type: inline-size'), // 16
    rangeMQ: MQ('(width >= 0px)'),                        // 16.4
    anchor: S('anchor-name: --a'),                        // 26
    backdrop: S('selector(::backdrop)'),
    fileSel: S('selector(::file-selector-button)'),
    placeholder: S('selector(::placeholder)'),
    has: S('selector(:has(*))'),                          // 15.4
    focusVisible: S('selector(:focus-visible)'),          // 15.4
    lightDark: S('color: light-dark(red, blue)'),         // 17.5
    popoverOpen: S('selector(:popover-open)'),            // 17
    state: S('selector(:state(x))'),                      // 17.4
    dvh: S('height: 1dvh'),                               // 15.4
    cq: S('width: 1cqw'),                                 // 16
    overflowClip: S('overflow: clip'),                    // 16
    property: G('CSSPropertyRule'),                       // 16.4
  };
  // Unprefixed properties: only add -webkit- copies for the ones missing
  const prefix = {
    'backdrop-filter': S('backdrop-filter: blur(1px)'),
    'user-select': S('user-select: none'),
    'text-size-adjust': S('text-size-adjust: 100%'),
    'appearance': S('appearance: none'),
    'box-decoration-break': S('box-decoration-break: clone'),
    'hyphens': S('hyphens: auto'),
    'mask': S('mask: none'),
    'mask-image': S('mask-image: none'),
    'mask-size': S('mask-size: auto'),
    'mask-position': S('mask-position: 0 0'),
    'mask-repeat': S('mask-repeat: no-repeat'),
    'mask-origin': S('mask-origin: border-box'),
    'mask-clip': S('mask-clip: border-box'),
    'text-emphasis': S('text-emphasis: none'),
    'text-emphasis-color': S('text-emphasis-color: red'),
    'text-emphasis-style': S('text-emphasis-style: dot'),
    'initial-letter': S('initial-letter: 2'),
  };
  c.missingPrefix = Object.keys(prefix).filter((p) => !prefix[p]);
  // On iOS 16+ a missing -webkit-user-select or text-size-adjust copy is not
  // worth rewriting a whole stylesheet for: keep only the visible ones.
  if (iosVersion >= 16) c.missingPrefix = c.missingPrefix.filter((p) => p === 'backdrop-filter' || /^mask/.test(p));
  c.clipText = S('background-clip: text');
  cached = c;
  return c;
}

// Test helper: forget the detected values
export function resetCaps() { cached = null; }
