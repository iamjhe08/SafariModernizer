# Changelog

## 2.0.2

This update adds Aloha Browser, makes the debug gestures opt-in, and improves compatibility with RootHide.

* Added support for Aloha Browser. It can be enabled or disabled individually in Settings.
* The shake and two-finger-hold debug reports are now two separate switches in Settings, both off by default. When one is enabled, the report is copied to the clipboard and a "report copied" notice is shown, so nothing is copied unexpectedly.
* Fixed settings not reaching sandboxed apps such as Aloha after a respring, a reboot or closing Settings. SpringBoard now keeps the switches available, so shake, hold and the per-app switches work reliably.
* Fixed the per-app switches for the in-app browsers added in 2.0.1, which could not take effect in some apps.
* The RootHide package is now built with RootHide's own toolchain instead of being repackaged from the rootless build, to address the "code signature invalid" error when opening the Settings pane.
* Added an on-device report of embedded frames to the debug report.

## 2.0.1

This update resolves a page-layout regression on GitHub introduced in 2.0.0 and extends support to the built-in browsers of popular apps.

* Added support for in-app browsers in X, Facebook, Messenger, Instagram, Reddit, Discord, Telegram and Gmail. Each app can be enabled or disabled individually under Settings > Browsers and apps.
* Fixed a layout regression on GitHub where pages rendered too wide and incorrectly scaled on iOS 15. The tweak misreported support for newer width-based media queries and therefore skipped the required CSS conversion.
* Improved script loading on sites that serve modules as multiple linked files. Scripts that fail to load natively are now executed sequentially, in document order, which prevents errors caused by partially initialized dependencies.
* Renamed the package to "Safari Modernizer" and updated its icon in package managers.

## 2.0.0

A full rework: a new modern Settings pane, support for iOS 15, 16 and 17, and big fixes for claude.ai and x.com.

* New Settings look: dark banner header, card-style sections and a single mint accent (light and dark mode).
* iOS 17 and iOS 16 support. The page scripts now check what your Safari already supports and only fix what is missing, so pages keep their own modern styles. iOS 16 and 17 use a smaller polyfill bundle, and the Safari 15 security-policy workarounds (nonces, strict-dynamic) only run on iOS 15.
* New Settings pane (Settings > Safari Modernizer): enable switch, default mode, browser ID choices (Modern, Safari 26, real, custom; phone or desktop), per-browser switches, per-fix switches, log options, freeze and crash protection, reset and clear-cache buttons.
* New **My sites** list with an "Only my sites" mode: modernize just the sites you add; everything else gets Safari's own ID and no fixes. Subdomains are included automatically.
* Crash protection: if an app crashes right after launch twice in a row, the tweak stays out of it until turned back on in Settings.
* New app icon and Settings icon.
* **claude.ai now works on iOS 15**: no more "Couldn't load some features" banner, and chats, old chats and projects open and send. Google sign-in works too.
* **x.com now shows its bottom bar and compose button**, and starts without errors. It checked the screen width in a way Safari 15 can't read, so it never drew them.
* ChatGPT: fixed the broken header and shortcuts.
* Faster loading of pages the tweak has to rewrite: it remembers which files Safari 15 can't read, sets rewritten files up in parallel and in the background, and no longer redoes finished color work.
* Page log (two-finger hold, or shake the phone): lines now have time stamps and show the requests the page makes, which makes problems much easier to find.
* More modern web features work on Safari 15, such as `reportError`, `Array.fromAsync` and private-field `??=`.

## 1.0.1 (2026-10-02)

* Install is now limited to iOS 15. On iOS 16, 1.0.0 made Safari crash on launch, so package managers will no longer offer it there. iOS 16 support may come later.
* Works in other browser apps too: iCab, Firefox, Chrome, Brave, Edge and DuckDuckGo
* iCab opens again (its own screen uses code Safari 15 can't read; the tweak now fixes it)
* Calendly booking pages load instead of staying white
* loadout.tf loads with its full layout and 3D view
* Scripts Safari 15 can't read are now fixed even when they come from another site or are very large, and the fixed copy runs once, at the right point in page loading
* Added support for: slots filled from code, offscreen canvas, site file storage (`navigator.storage`), and style sheets added with `adoptedStyleSheets.push()`
* The tweak's page log is also written to the phone's system log, for debugging browsers other than Safari

## 1.0.0 (2026-10-02)

First public release.

* Modern JavaScript and web features added to every page in Safari on iOS 15
* Modern CSS rewritten for Safari 15: cascade layers, nesting, `oklch()`, `color-mix()`, light/dark colors, `:has()`, `svh`/`dvh` units, anchor positioning, container queries
* Sites using import maps run through a built-in module loader, including webpack chunk loading (GitHub)
* Workarounds for Safari 15 security-policy bugs, limited to scripts the site itself approved
* Identifies as Safari 18.6, with a per-site switch back to Safari's real ID
* Per-site modes and a log panel (two-finger hold, or `#smdebug`)
* Freeze protection
* Packages for rootless, roothide and rootful jailbreaks
