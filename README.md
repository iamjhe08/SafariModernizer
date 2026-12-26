# Safari Modernizer

A jailbreak tweak that makes today's websites work, and look modern, in Safari on **iOS 15, 16 and 17**, and in some other browser apps (iCab, Firefox, Chrome, Brave, Edge, DuckDuckGo, Aloha, and the in-app browsers of X, Facebook, Messenger, Instagram, Reddit, Discord, Telegram and Gmail).

Many sites now use web features that only exist in newer Safari versions. On older iOS versions they load half-broken: blank pages, dead buttons, missing menus, wrong colors, or no styling at all. Safari Modernizer fills in only what your Safari is missing, right inside Safari, so those sites work again. On iOS 17 that is a short list (anchor-positioned menus, `light-dark()` and a few others); on iOS 15 it is a lot more.

**Free and open source** under the [MIT License](LICENSE).

## What it fixes

- **Missing JavaScript and web features:** adds them to every page (newer array and object methods, popovers, dialogs, invoker buttons, compression streams and more).
- **Modern CSS:** rewrites newer styles into ones Safari 15 understands, including cascade layers, nesting, `oklch()` and `color-mix()` colors, light/dark colors, `:has()`, viewport units (`svh`, `dvh`), anchor-positioned menus and container queries.
- **Import maps:** runs sites built on JavaScript modules with import maps (GitHub, for example), which Safari 15 can't load on its own.
- **Safari 15 security-policy bugs:** Safari 15 wrongly refuses some scripts that sites have approved. The tweak runs exactly those approved scripts, nothing else. If a site's own rules also block a script, it stays blocked.
- **Browser ID:** tells sites it is Safari 18.6, so they send their modern pages. You can switch any site back to Safari's real ID.
- **Freeze protection:** if one of the tweak's own steps ever freezes a page, that site switches to a lighter mode on the next load.

Tested on: Google, Gemini, YouTube, ChatGPT, GitHub and Reddit.

## Requirements

- iOS 15.0 to 17.x, jailbroken
- Needs PreferenceLoader (installed automatically by your package manager)
- Works on all 64-bit iPhones and iPads (arm64 and arm64e)

## Install

Download the package for your jailbreak from the [Releases](../../releases) page:

| Your jailbreak | File to install |
|---|---|
| Rootless (Dopamine, palera1n rootless) | `..._iphoneos-arm64.deb` |
| Roothide (Dopamine roothide) | `..._iphoneos-arm64e.deb` |
| Rootful (checkra1n, palera1n rootful) | `..._iphoneos-arm.deb` |

Open the file with your package manager (Sileo, Zebra or Filza), install it, then respring.

## Using it

It works automatically after install. To change anything, open **Settings > Safari Modernizer**:

- **Enabled:** one switch for everything.
- **Apply to:** *All sites* (default) or *Only my sites*. In "Only my sites" mode the tweak works only on the sites you add under **My sites** (tap **+**, type `reddit.com`). An entry also covers its subdomains, so `reddit.com` includes `old.reddit.com`. Every other site gets Safari's own browser ID and none of the fixes.
- **Default mode:** the mode used for sites you haven't set yourself (Full, Light, Lighter or Basic).
- **Browser ID:** Modern (Safari 18.6), Safari 26, the device's real ID, or your own custom string; phone or desktop type.
- **Browsers and apps:** switch the tweak off in single browsers.
- **Fixes:** turn each group of fixes on or off (JavaScript features, CSS rewriting, advanced CSS helpers, anchor menus, module loader, unreadable-script fixes).
- **Safety:** freeze protection and crash protection, plus **Turn back on in all apps**.
- **Maintenance:** reset all per-site settings, clear saved rewrites.

Changes apply to the next page you open. If the tweak does not pick up a change, close and reopen the browser.

To see what it's doing on a page, or change settings for that site:

- Hold **two fingers** still on the page for **2 seconds**, or
- add `#smdebug` to the end of the page address.

The panel shows a log of fixes and errors, plus two settings for the current site:

- **This site:** Full (all fixes), Light, Lighter, Basic, or Off. Use a lighter mode if a site misbehaves.
- **Browser ID:** Modern (Safari 18.6) or Real (Safari's own). Some sites, like YouTube, work better with Real.

The **Copy** button copies the log, which is handy for bug reports.

## Known limits

- iOS 18 and newer are not supported yet. Version 1.0.0 crashed Safari on iOS 16; 2.0.0 adds a crash guard (the tweak stays out of an app that crashes twice right after launch) and has not yet been tested on a real device on every iOS version, so report anything that misbehaves on iOS 16 and 17.
- Some sign-in pages (for example "Continue with Google" on other sites) use anti-bot checks that don't pass on iOS 15. The tweak does not try to get around them. Use another sign-in method on those sites.
- Very heavy web apps can load slower than on a newer iPhone.

## Reporting a problem

Open an [issue](../../issues) with:

1. The page address
2. What you expected and what happened
3. The log from the panel (tap **Copy**)
4. Your iOS version and jailbreak

## Building from source

You need a Mac or Linux computer with:

- [Node.js](https://nodejs.org) 18 or newer
- Python 3
- [Theos](https://theos.dev/docs/installation), with a toolchain that can build arm64e for iOS 14+ (LLVM 16 or newer)
- `dpkg-deb` and `rsync`

Then run:

```sh
export THEOS=~/theos
./build.sh
```

The packages land in `tweak/packages/`.

On Windows, install Theos inside WSL and double-click `build-windows.bat` (edit the distro name and Theos path at the top if yours differ).

The icon is drawn by `art/make_icon.py` (needs `pip install cairocffi pillow`); it also writes the Settings icons into `tweak/prefs/Resources`.

### Project layout

| Folder | What's in it |
|---|---|
| `tweak/` | The tweak itself (`Tweak.x`): adds the page scripts to Safari, fetches and caches files, runs the freeze watchdog and stores per-site settings |
| `tweak/prefs/` | The Settings pane (PreferenceLoader bundle): `Root.plist` for the options, `SMRootListController.m` for the pages and the My sites list |
| `web/` | The page scripts: polyfills (`build.mjs`, `extras.js`, `shims.js`, `entries/`) and the fixes (`main.js` and the modules it loads) |
| `tests/` | Automated tests that run the page scripts in a simulated browser (`npm test` in `web/`) |

## Credits

Made by **T4MAG0**.

Inspired by [Polyfills](https://github.com/PoomSmart/Polyfills) by [PoomSmart](https://github.com/PoomSmart), which showed how much older Safari can do with the right fixes. Thanks to PoomSmart for the inspiration, and for bringing parts of Safari Modernizer into Polyfills.

Built on many open-source projects. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); their full license texts are in [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt) and are installed with the tweak.
