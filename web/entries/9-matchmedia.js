// matchMedia() with range syntax: "(width >= 512px)", "(width < 512px)".
// Safari 15.1 doesn't parse it: the query comes back as "not all" and never
// matches. x.com asks for exactly these to decide whether to show the bottom
// bar and the compose button, so on this Safari neither was ever drawn.
import { convertQuery, RANGE_TEST } from '../mediaq.js';

(function () {
  var orig = window.matchMedia;
  if (typeof orig !== 'function' || orig.__smRange) return;
  try {
    // Safari that understands range queries keeps its own matchMedia
    if (orig.call(window, '(width >= 1px)').media !== 'not all') return;
  } catch (e) { return; }
  var wrapped = function matchMedia(q) {
    var s = String(q);
    if (RANGE_TEST.test(s)) {
      try {
        var c = convertQuery(s);
        if (c && c !== s) return orig.call(window, c);
      } catch (e) {}
    }
    return orig.apply(window, arguments);
  };
  wrapped.__smRange = true;
  wrapped.__smNative = orig;   // feature checks (caps.js) must see the real Safari, not this fix
  try { Object.defineProperty(wrapped, 'name', { value: 'matchMedia' }); } catch (e) {}
  window.matchMedia = wrapped;
})();
