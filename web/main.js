// Page-side entry. Starts right away: debug log, heartbeat, script nonce
// support (iOS 15 only). Then, once this site's safe-mode level is known, the heavier
// features:  level 0 = all on, 1 = heavy helpers off (:has, color-mix,
// component CSS, script re-runs), 2 = also CSS rewriting and module loader
// off, 3 = only the basic polyfills and script nonces, 4 = off.
import { startDebug, smlog } from './debug.js';
import { startCssFix } from './cssfix-runtime.js';
import { startModuleLoader } from './esm-loader.js';
import { startShadowCss } from './shadowcss.js';
import { startScriptFix } from './scriptfix.js';
import { startHasEngine } from './hasengine.js';
import { startColorMix } from './colormix.js';
import { startStrictDynamic } from './strictdynamic.js';
import { config, startHeartbeat } from './safety.js';
import { startNonceFix } from './noncefix.js';
import { flag, legacy } from './env.js';
import { getCaps } from './caps.js';

(function () {
  if (window.__smmain) return;
  window.__smmain = 1;
  if (!flag('on')) {
    // Turned off in Settings, or this site isn't in "My sites": the native side
    // still switches the tab back to Safari's own ID, which needs one reload
    if (window.__smEnv && window.__smEnv.skip) config.then(function (cfg) { if (cfg && cfg.reload && window.top === window) location.reload(); });
    return;
  }
  var bridge = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.__smcss;
  try { startDebug(); } catch (e) {}
  // Pages decide whether cascade layers work by looking for CSSLayerBlockRule
  // (Safari 15.4). This tweak flattens @layer itself, so on Safari 15.0-15.3
  // it answers that check truthfully. What Safari really supports is read
  // first, so the CSS rewriter still converts layers.
  var realCaps = getCaps();
  var layerStub = false;
  if (flag('css') && !realCaps.layer && typeof CSSRule !== 'undefined') {
    try {
      ['CSSLayerBlockRule', 'CSSLayerStatementRule'].forEach(function (n) {
        var f = function () { throw new TypeError('Illegal constructor'); };
        Object.defineProperty(f, 'name', { value: n });
        f.prototype = Object.create(CSSRule.prototype, { constructor: { value: f, writable: true, configurable: true } });
        Object.defineProperty(window, n, { value: f, writable: true, configurable: true, enumerable: false });
      });
      layerStub = true;
    } catch (e) {}
  }
  if (flag('freeze')) { try { startHeartbeat(); } catch (e) {} }
  // Safari 15 security-policy workarounds; Safari 16 and newer get these right
  if (legacy) {
    try { startStrictDynamic(); } catch (e) {}
    try { startNonceFix(); } catch (e) {}
  }
  if (flag('scriptfix')) { try { startScriptFix(bridge || null); } catch (e) {} }   // waits for the site's mode itself
  config.then(function (cfg) {
    // The tab's browser ID was just switched for this site: load again with it
    if (cfg && cfg.reload && window.top === window) { location.reload(); return; }
    var level = (cfg && +cfg.safe) || 0;
    if (level > 0 && window.top === window) {
      smlog((level >= 4 ? 'tweak is OFF on this site' : 'safe mode ' + level + ' on this site') +
        (cfg.reason ? ' (' + (cfg.reason === 'set by hand' ? 'set by hand' : cfg.reason === 'default' ? 'default mode from Settings' : 'turned on after a freeze during: ' + cfg.reason) + ')' : ''));
    }
    if (layerStub && (level >= 2 || !flag('css'))) {
      try { delete window.CSSLayerBlockRule; delete window.CSSLayerStatementRule; } catch (e) {}
    }
    if (level >= 3) return;
    var caps = getCaps();
    if (level < 2 && flag('css')) { try { startCssFix(); } catch (e) {} }
    if (level < 1 && flag('css')) {
      try { startShadowCss(); } catch (e) {}
      if (flag('helpers')) {
        if (!caps.has) { try { startHasEngine(); } catch (e) {} }
        if (!caps.colorMix) { try { startColorMix(); } catch (e) {} }
      }
    }
    if (level < 2 && flag('esm')) { try { startModuleLoader(bridge || null); } catch (e) {} }
  });
})();
