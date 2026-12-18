// Settings and iOS version handed over by the tweak's native side.
// The tweak adds a tiny script before everything else that sets
// window.__smEnv = { v, ios, on, mode, css, helpers, anchor, esm, scriptfix,
//                    gesture, syslog, freeze }
// (see SMEnvScript in Tweak.x). Each feature flag is on unless it is false,
// so pages without the native side (tests, bookmarklet) get everything.

const E = (typeof window !== 'undefined' && window.__smEnv) || {};

export const env = E;
export const flag = (name) => E[name] !== false;

// iOS version as a number (17.4), or 0 when unknown
export const iosVersion = +E.ios || 0;

// iOS 15 (or unknown): the Safari 15 workarounds for security-policy bugs
// and strict-dynamic are needed. Safari 16 and newer handle those natively.
export const legacy = !iosVersion || iosVersion < 16;

export const version = E.v || '2.0.0';
