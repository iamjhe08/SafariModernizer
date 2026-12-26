// SafariModernizer by T4MAG0 (MIT License)
// Makes newer websites work in Safari on iOS 15, 16 and 17:
//  1. Injects polyfills for missing JavaScript and web features
//     (including the Popover API and runtime lookbehind regexes).
//  2. Rewrites modern CSS (@layer, nesting, range media queries, oklch
//     colors) into CSS that Safari 15.1 understands.
//  3. Runs ES modules that need import maps (Safari 16.4) through a small
//     loader, executing them via WKWebView so the page's CSP doesn't block it.
//  4. Identifies as Safari 18.6 so sites send their modern pages.
//  5. Adds a log panel: hold two fingers on a page for 2 seconds, or add
//     #smdebug to the address, to see errors and per-site settings.
//  6. Reads its options from Settings > SafariModernizer (preference
//     bundle in prefs/) and applies changes to new pages without a restart.
//  7. Crash protection: if the app crashes right after launch twice in a
//     row, the tweak stays out of that app until turned back on in Settings.
// On iOS 16 and 17 the page scripts only fix what that Safari is missing.

#import <WebKit/WebKit.h>
#import <CommonCrypto/CommonDigest.h>
#import <objc/runtime.h>
#import <UIKit/UIKit.h>
#include "polyfill.h"
#include "polyfill16.h"
#include "smfix.h"
#include "version.h"
#import "smstate.h"

static const void *kSMInstalledKey = &kSMInstalledKey;
static const void *kSMRealUAKey = &kSMRealUAKey;   // this tab currently sends Safari's real ID
static NSString *const kSMHandlerName = @"__smcss";
static const NSUInteger kSMMaxBytes = 12 * 1024 * 1024;

static const void *kSMAppUAKey = &kSMAppUAKey;     // the ID string the app itself set, before the tweak raised its version numbers
static const void *kSMSetUAKey = &kSMSetUAKey;     // the ID string the tweak itself put on this tab
static const void *kSMScriptsKey = &kSMScriptsKey; // our WKUserScripts on this controller

@interface WKUserContentController (SMPrivate)
- (void)_removeUserScript:(WKUserScript *)userScript;
@end

#pragma mark - Settings

// Options from Settings > SafariModernizer. Written by the preference bundle
// through cfprefsd; read here at launch and again whenever it posts
// SM_NOTIFY_PREFS. Missing keys mean the default.
static NSDictionary *gPrefs;
static BOOL gActive;   // hooks installed in this app
static NSString *gBid;  // this app's bundle id

static NSString *gPrefsSrc = @"none";   // where the last read came from (shown in the page's __smEnv.dbg)

static NSDictionary *SMReadPrefs(void) {
    // 1. This app's own domain: Settings copies every setting here as "SM.<key>".
    //    An app can always read its own domain, sandbox or not.
    CFPreferencesAppSynchronize(kCFPreferencesCurrentApplication);
    CFArrayRef own = CFPreferencesCopyKeyList(kCFPreferencesCurrentApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
    if (own) {
        NSMutableDictionary *m = [NSMutableDictionary dictionary];
        for (NSString *k in (__bridge NSArray *)own) {
            if (![k hasPrefix:@"SM."]) continue;
            id v = (__bridge_transfer id)CFPreferencesCopyAppValue((__bridge CFStringRef)k, kCFPreferencesCurrentApplication);
            if (v) m[[k substringFromIndex:3]] = v;
        }
        CFRelease(own);
        if (m.count) { gPrefsSrc = @"own domain"; return m; }
    }
    // 2. The tweak's own domain (works where the sandbox allows it)
    CFStringRef domain = CFSTR(SM_DOMAIN);
    CFPreferencesAppSynchronize(domain);
    NSDictionary *d = nil;
    CFArrayRef keys = CFPreferencesCopyKeyList(domain, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
    if (keys) {
        d = (__bridge_transfer NSDictionary *)CFPreferencesCopyMultiple(keys, domain, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
        CFRelease(keys);
    }
    if (d.count) { gPrefsSrc = @"cfprefs"; return d; }
    // Fallback where the sandbox hides the domain from cfprefsd: read the file itself,
    // in the places the file can be on rootful, rootless and roothide setups
    NSArray *paths = @[ @"/var/mobile/Library/Preferences/" SM_DOMAIN ".plist",
                        @"/private/var/mobile/Library/Preferences/" SM_DOMAIN ".plist",
                        @"/var/jb/var/mobile/Library/Preferences/" SM_DOMAIN ".plist" ];
    for (NSString *p in paths) {
        d = [NSDictionary dictionaryWithContentsOfFile:p];
        if (d.count) { gPrefsSrc = [@"file:" stringByAppendingString:p]; return d; }
    }
    // Last resort: the main switches from the notification service
    static int stateTok = -1;
    if (stateTok < 0) { if (notify_register_check(SM_STATE_NAME, &stateTok) != NOTIFY_STATUS_OK) stateTok = -1; }
    if (stateTok >= 0) {
        uint64_t st = 0;
        notify_get_state(stateTok, &st);
        NSDictionary *u = SMUnpackState(st);
        if (u) { gPrefsSrc = @"notify state"; return u; }
        // Nothing published yet: ask SpringBoard to publish; the next refresh picks it up
        notify_post(SM_NOTIFY_REQUEST);
    }
    gPrefsSrc = @"none (using defaults)";
    return @{};
}

static BOOL SMPrefBool(NSString *key, BOOL def) {
    id v = gPrefs[key];
    return [v respondsToSelector:@selector(boolValue)] ? [v boolValue] : def;
}

static NSInteger SMPrefInt(NSString *key, NSInteger def) {
    id v = gPrefs[key];
    return [v respondsToSelector:@selector(integerValue)] ? [v integerValue] : def;
}

static NSString *SMPrefString(NSString *key, NSString *def) {
    id v = gPrefs[key];
    return [v isKindOfClass:[NSString class]] && [v length] ? v : def;
}

// Is the tweak on right now in this app? Checked live: the main switch and this app's switch in Settings.
static BOOL SMActive(void) {
    return SMPrefBool(@"enabled", YES) && SMPrefBool([@"app." stringByAppendingString:gBid ?: @"?"], YES);
}

// Mode for sites without their own setting: 0 Full ... 3 Basic
static NSInteger SMDefaultMode(void) { return MAX(0, MIN(3, SMPrefInt(@"defaultMode", 0))); }

// "My sites" list from Settings. An entry such as example.com also covers
// www.example.com and every other subdomain.
static BOOL SMOnlyListed(void) { return [SMPrefString(@"siteScope", @"all") isEqualToString:@"listed"]; }

static BOOL SMHostListed(NSString *host) {
    host = host.lowercaseString;
    if (!host.length) return NO;
    NSArray *sites = [gPrefs[@"sites"] isKindOfClass:[NSArray class]] ? gPrefs[@"sites"] : @[];
    for (id e in sites) {
        if (![e isKindOfClass:[NSString class]] || ![e length]) continue;
        NSString *s = [e lowercaseString];
        if ([host isEqualToString:s] || [host hasSuffix:[@"." stringByAppendingString:s]]) return YES;
    }
    return NO;
}

// Is the tweak on for this site? Pages in frames are judged by the host of the top page.
static BOOL SMSiteOn(NSString *host) { return !SMOnlyListed() || SMHostListed(host); }

#pragma mark - iOS version and browser ID

static NSOperatingSystemVersion SMOS(void) { return [NSProcessInfo processInfo].operatingSystemVersion; }

// 17.4 as a number the page scripts can compare
static double SMIOSNumber(void) {
    NSOperatingSystemVersion v = SMOS();
    return v.majorVersion + MIN(9, v.minorVersion) / 10.0;
}

static BOOL SMIsPad(void) {
    static BOOL pad, done;
    if (!done && [NSThread isMainThread]) { pad = [UIDevice currentDevice].userInterfaceIdiom == UIUserInterfaceIdiomPad; done = YES; }
    return pad;
}

// The ID string sent to sites, or nil to send the app's own.
// Sites like Google send a stripped-down page to old Safari versions based
// on this string. With the fixes in place, identify as a current Safari so
// they send their normal modern pages. Safari 26 keeps "OS 18_7" in its ID
// on purpose (Apple froze that part), so the 26 option does the same.
static NSString *SMModernUA(void) {
    if (!SMActive()) return nil;
    NSString *mode = SMPrefString(@"uaMode", @"modern");
    if ([mode isEqualToString:@"real"]) return nil;
    if ([mode isEqualToString:@"custom"]) {
        NSString *c = [SMPrefString(@"uaCustom", @"") stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        if (c.length) return c;
        mode = @"modern";
    }
    BOOL s26 = [mode isEqualToString:@"safari26"];
    NSString *ver = s26 ? @"26.2" : @"18.6", *os = s26 ? @"18_7" : @"18_6";
    NSString *device = SMPrefString(@"uaDevice", @"auto");
    BOOL desktop = [device isEqualToString:@"desktop"] || ([device isEqualToString:@"auto"] && SMIsPad());
    if (desktop)
        return [NSString stringWithFormat:@"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/%@ Safari/605.1.15", ver];
    return [NSString stringWithFormat:@"Mozilla/5.0 (iPhone; CPU iPhone OS %@ like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/%@ Mobile/15E148 Safari/604.1", os, ver];
}

// Put an ID on a tab and remember that it was ours (nil = the app's own)
static NSMutableSet<NSString *> *gOurUAs;   // every ID string the tweak has handed out

// Apps like Aloha set their own Safari-style ID (old iOS and Safari numbers plus
// their own name tag). Sites then send the old page. Raise only the iOS and
// Safari version numbers to the modern ones and keep the rest, including the
// app's tag. IDs that are not Safari-style (Chrome, Firefox and so on) are left alone.
static NSString *SMUpgradeAppUA(NSString *ua) {
    if (!ua.length) return nil;
    // Off unless asked for: on an older engine, a newer ID than the engine can back up
    // makes Google and Cloudflare treat the browser as a bot. (Not offered in Settings: Google blocked it.)
    return nil;   // kept for reference; unreachable code below is disabled
    NSString *modern = SMModernUA();
    if (!modern.length || [SMPrefString(@"uaMode", @"modern") isEqualToString:@"custom"]) return nil;
    NSRegularExpression *osRe = [NSRegularExpression regularExpressionWithPattern:@"CPU iPhone OS \\d+_\\d+(_\\d+)? like Mac OS X" options:0 error:nil];
    NSRegularExpression *verRe = [NSRegularExpression regularExpressionWithPattern:@"Version/\\d+(\\.\\d+)*" options:0 error:nil];
    NSRange all = NSMakeRange(0, ua.length);
    if (![osRe firstMatchInString:ua options:0 range:all] || ![verRe firstMatchInString:ua options:0 range:all] || [ua rangeOfString:@"Safari/"].location == NSNotFound) return nil;
    NSTextCheckingResult *mo = [osRe firstMatchInString:modern options:0 range:NSMakeRange(0, modern.length)];
    NSTextCheckingResult *mv = [verRe firstMatchInString:modern options:0 range:NSMakeRange(0, modern.length)];
    if (!mo || !mv) return nil;   // a desktop-style modern ID: nothing to copy numbers from
    NSString *out = [osRe stringByReplacingMatchesInString:ua options:0 range:all withTemplate:[modern substringWithRange:mo.range]];
    out = [verRe stringByReplacingMatchesInString:out options:0 range:NSMakeRange(0, out.length) withTemplate:[modern substringWithRange:mv.range]];
    return [out isEqualToString:ua] ? nil : out;
}

static void SMSetTabUA(WKWebView *wv, NSString *ua) {
    if (ua.length) { if (!gOurUAs) gOurUAs = [NSMutableSet set]; [gOurUAs addObject:ua]; }
    objc_setAssociatedObject(wv, kSMSetUAKey, ua, OBJC_ASSOCIATION_COPY_NONATOMIC);
    if (!ua.length) {
        // Giving the tab back to the app: its own ID if it had set one
        NSString *app = objc_getAssociatedObject(wv, kSMAppUAKey);
        objc_setAssociatedObject(wv, kSMAppUAKey, nil, OBJC_ASSOCIATION_COPY_NONATOMIC);
        if (app.length) { wv.customUserAgent = app; return; }
    }
    wv.customUserAgent = ua ?: @"";
}

#pragma mark - Fetch, cache, eval bridge

// Page-side helper calls this handler to:
//   get  {kind, url}   -> {data} (cached rewrite) or {raw} (file text)
//   put  {kind, url, data}
//   eval {code}        -> runs code in the page's own JS world for that frame
// "eval" lets the module loader run rewritten module code on sites whose
// Content Security Policy blocks eval/blob scripts. It only runs code in the
// same page and frame that asked, which that page could already run itself.
@interface SMCSSHandler : NSObject <WKScriptMessageHandlerWithReply>
@property (nonatomic, strong) NSCache<NSString *, NSString *> *cache;
@property (nonatomic, strong) NSMapTable<WKWebView *, NSMutableDictionary *> *pages;  // freeze watchdog state per tab
@property (nonatomic, strong) NSMutableDictionary *settings;                        // {safe:{host:n}, reasons:{host:stage}, events:[...]}
@property (nonatomic, copy) NSString *settingsPath;
@property (nonatomic, strong) NSTimer *watchdog;
@property (nonatomic, strong) NSURLSession *session;
@property (nonatomic, copy) NSString *diskDir;
+ (instancetype)shared;
- (void)applyTokens;
@end

@implementation SMCSSHandler

+ (instancetype)shared {
    static SMCSSHandler *h;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ h = [SMCSSHandler new]; });
    return h;
}

- (instancetype)init {
    if ((self = [super init])) {
        _cache = [NSCache new];
        _cache.totalCostLimit = 80 * 1024 * 1024;
        NSURLSessionConfiguration *cfg = [NSURLSessionConfiguration ephemeralSessionConfiguration];
        cfg.HTTPShouldSetCookies = NO;
        cfg.HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicyNever;
        cfg.timeoutIntervalForRequest = 25;
        cfg.HTTPMaximumConnectionsPerHost = 8;
        cfg.URLCache = [[NSURLCache alloc] initWithMemoryCapacity:30 * 1024 * 1024 diskCapacity:0 diskPath:nil];
        _session = [NSURLSession sessionWithConfiguration:cfg];
        NSString *caches = NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES).firstObject;
        if (caches) {
            // Rewrites saved by older versions are not reused: bump kSMCacheVer
            // whenever the CSS/JS rewriter changes its output.
            static const int kSMCacheVer = 17;
            for (int v = 1; v < kSMCacheVer; v++)
                [[NSFileManager defaultManager] removeItemAtPath:[caches stringByAppendingPathComponent:[NSString stringWithFormat:@"SafariModernizer-v%d", v]] error:nil];
            _diskDir = [caches stringByAppendingPathComponent:[NSString stringWithFormat:@"SafariModernizer-v%d", kSMCacheVer]];
            [[NSFileManager defaultManager] createDirectoryAtPath:_diskDir withIntermediateDirectories:YES attributes:nil error:nil];
            _settingsPath = [caches stringByAppendingPathComponent:@"SafariModernizer-settings.plist"];
        }
        NSDictionary *saved = _settingsPath ? [NSDictionary dictionaryWithContentsOfFile:_settingsPath] : nil;
        // Settings v2: modes set automatically by 1.8.0 were often wrong
        // (it lowered sites for freezes in the site's own code), so start fresh.
        if ([saved[@"ver"] integerValue] != 2) saved = nil;
        _settings = [NSMutableDictionary dictionary];
        _settings[@"safe"] = [NSMutableDictionary dictionaryWithDictionary:saved[@"safe"] ?: @{}];
        _settings[@"reasons"] = [NSMutableDictionary dictionaryWithDictionary:saved[@"reasons"] ?: @{}];
        _settings[@"events"] = [NSMutableArray arrayWithArray:saved[@"events"] ?: @[]];
        _settings[@"realUA"] = [NSMutableDictionary dictionaryWithDictionary:saved[@"realUA"] ?: @{}];
        _settings[@"ver"] = @2;
        for (NSString *k in @[ @"resetSitesToken", @"clearCacheToken" ]) if (saved[k]) _settings[k] = saved[k];
        [self applyTokens];
        _pages = [NSMapTable weakToStrongObjectsMapTable];
        __weak SMCSSHandler *weakSelf = self;
        _watchdog = [NSTimer scheduledTimerWithTimeInterval:3 repeats:YES block:^(NSTimer *t) { [weakSelf checkFrozen]; }];
        // Coming back to Safari: page timers were paused, so don't count that as a freeze
        [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidBecomeActiveNotification object:nil queue:nil
                                                      usingBlock:^(NSNotification *n) { [weakSelf resetBeats]; }];
    }
    return self;
}

static BOOL SMIsWebURL(NSURL *u) {
    NSString *s = u.scheme.lowercaseString;
    return u.host.length && ([s isEqualToString:@"https"] || [s isEqualToString:@"http"]);
}

// Files whose name has a long hex/base hash never change, so their rewrite
// can be kept on disk across launches.
static BOOL SMLooksImmutable(NSURL *u) {
    NSString *s = [u.lastPathComponent stringByAppendingString:(u.query ?: @"")];
    NSRegularExpression *re = [NSRegularExpression regularExpressionWithPattern:@"[0-9a-fA-F]{8,}|[A-Za-z0-9_-]{20,}" options:0 error:nil];
    return [re numberOfMatchesInString:s options:0 range:NSMakeRange(0, s.length)] > 0;
}

// Buttons in Settings: "Reset all site settings" and "Clear saved rewrites"
// store a new token; act once per token.
- (void)applyTokens {
    BOOL changed = NO;
    id rs = gPrefs[@"resetSitesToken"];
    if (rs && ![rs isEqual:self.settings[@"resetSitesToken"]]) {
        for (NSString *k in @[ @"safe", @"reasons", @"realUA" ]) [self.settings[k] removeAllObjects];
        [self.settings[@"events"] removeAllObjects];
        self.settings[@"resetSitesToken"] = rs;
        changed = YES;
    }
    id cc = gPrefs[@"clearCacheToken"];
    if (cc && ![cc isEqual:self.settings[@"clearCacheToken"]]) {
        [self.cache removeAllObjects];
        if (self.diskDir) {
            NSFileManager *fm = [NSFileManager defaultManager];
            [fm removeItemAtPath:self.diskDir error:nil];
            [fm createDirectoryAtPath:self.diskDir withIntermediateDirectories:YES attributes:nil error:nil];
        }
        self.settings[@"clearCacheToken"] = cc;
        changed = YES;
    }
    if (changed) [self saveSettings];
}

- (NSString *)diskPathForKey:(NSString *)key {
    if (!self.diskDir) return nil;
    NSData *d = [key dataUsingEncoding:NSUTF8StringEncoding];
    unsigned char md[CC_SHA1_DIGEST_LENGTH];
    CC_SHA1(d.bytes, (CC_LONG)d.length, md);
    NSMutableString *hex = [NSMutableString string];
    for (int i = 0; i < CC_SHA1_DIGEST_LENGTH; i++) [hex appendFormat:@"%02x", md[i]];
    return [self.diskDir stringByAppendingPathComponent:hex];
}

- (NSString *)cachedForKey:(NSString *)key url:(NSURL *)url {
    NSString *v = [self.cache objectForKey:key];
    if (v) return v;
    if (!SMLooksImmutable(url)) return nil;
    NSString *path = [self diskPathForKey:key];
    v = path ? [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil] : nil;
    if (v) [self.cache setObject:v forKey:key cost:v.length + 1];
    return v;
}

- (void)store:(NSString *)value key:(NSString *)key url:(NSURL *)url {
    [self.cache setObject:value forKey:key cost:value.length + 1];
    if (!SMLooksImmutable(url)) return;
    NSString *path = [self diskPathForKey:key];
    if (!path) return;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        [value writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
    });
}

#pragma mark Freeze watchdog

- (void)saveSettings {
    if (self.settingsPath) [self.settings writeToFile:self.settingsPath atomically:YES];
}

- (void)resetBeats {
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    for (WKWebView *wv in self.pages.keyEnumerator) [self.pages objectForKey:wv][@"last"] = @(now);
}

// A visible page whose heartbeat stopped for 12 s is frozen. Record what was
// running. Only when one of the tweak's own steps was running does the site
// get a lighter mode next time; a freeze inside the site's own scripts is
// just recorded, since turning tweak features off won't help it.
static BOOL SMIsSiteScript(NSString *stage) {
    return [stage hasPrefix:@"script "] || [stage hasPrefix:@"inline script"];
}

- (void)checkFrozen {
    if (!SMPrefBool(@"freeze", YES)) return;
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    for (WKWebView *wv in self.pages.keyEnumerator) {
        NSMutableDictionary *p = [self.pages objectForKey:wv];
        if ([p[@"bye"] boolValue] || ![p[@"visible"] boolValue] || [p[@"reported"] boolValue]) continue;
        if (now - [p[@"last"] doubleValue] < 12) continue;
        NSString *host = p[@"host"];
        if (!host.length) continue;
        p[@"reported"] = @YES;

        NSArray *stages = p[@"stages"] ?: @[];
        BOOL tweakStep = NO;
        for (NSString *st in stages) if (!SMIsSiteScript(st)) tweakStep = YES;
        NSMutableArray *show = [NSMutableArray array];
        for (NSInteger i = (NSInteger)stages.count - 1; i >= 0 && show.count < 3; i--) [show addObject:stages[i]];
        NSString *stage = show.count ? [show componentsJoinedByString:@" + "] : @"the site's own code (no script or tweak step open)";
        if (stages.count > 3) stage = [stage stringByAppendingFormat:@" (+%lu more)", (unsigned long)(stages.count - 3)];
        NSString *lastDone = @"";
        if (p[@"lastDone"]) lastDone = [NSString stringWithFormat:@"%@, %.0f s before the page stopped", p[@"lastDone"], MAX(0, [p[@"last"] doubleValue] - [p[@"lastDoneAt"] doubleValue])];

        NSMutableDictionary *safe = self.settings[@"safe"];
        NSInteger level = safe[host] ? [safe[host] integerValue] : SMDefaultMode();
        if (tweakStep && level < 3) {
            level += 1;
            safe[host] = @(level);
            self.settings[@"reasons"][host] = stage;
        }
        NSMutableArray *events = self.settings[@"events"];
        [events addObject:@{ @"host": host, @"stage": stage, @"lastDone": lastDone, @"level": @(level),
                             @"escalated": @(tweakStep), @"time": @(now) }];
        while (events.count > 20) [events removeObjectAtIndex:0];
        [self saveSettings];
    }
}

- (NSMutableDictionary *)pageFor:(WKWebView *)wv {
    if (!wv) return nil;
    NSMutableDictionary *p = [self.pages objectForKey:wv];
    if (!p) { p = [NSMutableDictionary dictionary]; [self.pages setObject:p forKey:wv]; }
    return p;
}

- (void)userContentController:(WKUserContentController *)ucc
      didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id reply, NSString *error))replyHandler {
    NSDictionary *body = [message.body isKindOfClass:[NSDictionary class]] ? message.body : nil;
    NSString *op = [body[@"op"] isKindOfClass:[NSString class]] ? body[@"op"] : nil;

    NSString *h = [body[@"host"] isKindOfClass:[NSString class]] ? body[@"host"] : nil;
    if ([op isEqualToString:@"beat"]) {
        NSMutableDictionary *p = [self pageFor:message.webView];
        if (message.frameInfo.isMainFrame && p) {
            if (h && ![h isEqualToString:p[@"host"]]) { [p removeObjectForKey:@"stages"]; [p removeObjectForKey:@"lastDone"]; p[@"reported"] = @NO; }
            p[@"host"] = h ?: @"";
            p[@"last"] = @([NSDate timeIntervalSinceReferenceDate]);
            p[@"visible"] = @([body[@"visible"] boolValue]);
            p[@"bye"] = @NO;
            if ([p[@"reported"] boolValue]) p[@"reported"] = @NO;
        }
        replyHandler(@YES, nil);
        return;
    }
    if ([op isEqualToString:@"stage"]) {
        NSMutableDictionary *p = [self pageFor:message.webView];
        NSString *name = [body[@"name"] isKindOfClass:[NSString class]] ? body[@"name"] : @"?";
        NSMutableArray *stages = p[@"stages"];
        if (!stages) { stages = [NSMutableArray array]; p[@"stages"] = stages; }
        if ([body[@"phase"] isEqualToString:@"start"]) {
            [stages addObject:name];
            while (stages.count > 200) [stages removeObjectAtIndex:0];
        } else {
            NSUInteger i = [stages indexOfObjectWithOptions:NSEnumerationReverse passingTest:^BOOL(id o, NSUInteger idx, BOOL *stop) { return [o isEqualToString:name]; }];
            if (i != NSNotFound) [stages removeObjectAtIndex:i];
            p[@"lastDone"] = name;
            p[@"lastDoneAt"] = @([NSDate timeIntervalSinceReferenceDate]);
        }
        replyHandler(@YES, nil);
        return;
    }
    if ([op isEqualToString:@"bye"]) {
        if (message.frameInfo.isMainFrame) [self pageFor:message.webView][@"bye"] = @YES;
        replyHandler(@YES, nil);
        return;
    }
    if ([op isEqualToString:@"cfg"]) {
        NSNumber *own = h ? self.settings[@"safe"][h] : nil;
        BOOL listedOut = h && !SMSiteOn(h);   // "Only my sites" and this one isn't in the list
        NSInteger lvl = listedOut ? 4 : (own ? own.integerValue : SMDefaultMode());
        NSString *why = own ? self.settings[@"reasons"][h] : (lvl ? @"default" : nil);
        // Per-site browser ID: switch this tab's ID if it doesn't match the
        // site's setting, then ask the page to reload once with the right one.
        NSString *modern = SMModernUA();
        BOOL wantReal = !modern || listedOut || (h ? [self.settings[@"realUA"][h] boolValue] : NO);
        BOOL reload = NO;
        WKWebView *wv = message.webView;
        if (wv && message.frameInfo.isMainFrame) {
            BOOL isReal = [objc_getAssociatedObject(wv, kSMRealUAKey) boolValue];
            NSString *mine = objc_getAssociatedObject(wv, kSMSetUAKey);
            BOOL stale = !wantReal && mine.length && ![mine isEqualToString:modern];
            if (wantReal != isReal || stale) {
                objc_setAssociatedObject(wv, kSMRealUAKey, @(wantReal), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
                SMSetTabUA(wv, wantReal ? nil : modern);
                reload = YES;
            }
        }
        replyHandler(@{ @"safe": @(lvl), @"reason": why ?: @"", @"realUA": @(wantReal), @"reload": @(reload) }, nil);
        return;
    }
    if ([op isEqualToString:@"setua"]) {
        if (h.length) {
            if ([body[@"real"] boolValue]) self.settings[@"realUA"][h] = @YES;
            else [self.settings[@"realUA"] removeObjectForKey:h];
            [self saveSettings];
        }
        replyHandler(@YES, nil);
        return;
    }
    if ([op isEqualToString:@"setsafe"]) {
        NSInteger lvl = MAX(0, MIN(4, [body[@"level"] integerValue]));
        if (h.length) {
            // Same as the default from Settings: drop the site's own setting
            if (lvl == SMDefaultMode()) { [self.settings[@"safe"] removeObjectForKey:h]; [self.settings[@"reasons"] removeObjectForKey:h]; }
            else { self.settings[@"safe"][h] = @(lvl); self.settings[@"reasons"][h] = @"set by hand"; }
            [self saveSettings];
        }
        replyHandler(@YES, nil);
        return;
    }
    if ([op isEqualToString:@"log"]) {
        NSString *msg = [body[@"msg"] isKindOfClass:[NSString class]] ? body[@"msg"] : @"";
        if (SMPrefBool(@"syslog", NO)) NSLog(@"[SafariModernizer] %@ %@: %@", [NSBundle mainBundle].bundleIdentifier, h ?: @"", msg);
        replyHandler(@YES, nil);
        return;
    }
    if ([op isEqualToString:@"events"]) {
        replyHandler(self.settings[@"events"] ?: @[], nil);
        return;
    }

    if ([op isEqualToString:@"eval"]) {
        NSString *code = [body[@"code"] isKindOfClass:[NSString class]] ? body[@"code"] : nil;
        WKWebView *wv = message.webView;
        if (!code || !wv) { replyHandler(nil, @"bad eval"); return; }
        void (^reply)(id, NSString *) = [replyHandler copy];
        [wv evaluateJavaScript:code inFrame:message.frameInfo inContentWorld:WKContentWorld.pageWorld
             completionHandler:^(id result, NSError *error) {
            if (error) {
                NSString *jm = error.userInfo[@"WKJavaScriptExceptionMessage"];
                NSNumber *jl = error.userInfo[@"WKJavaScriptExceptionLineNumber"];
                NSNumber *jc = error.userInfo[@"WKJavaScriptExceptionColumnNumber"];
                NSString *d = jm.length ? [NSString stringWithFormat:@"%@ (line %@, col %@)", jm, jl ?: @"?", jc ?: @"?"] : (error.localizedDescription ?: @"eval failed");
                reply(nil, d);
            }
            else reply(@YES, nil);
        }];
        return;
    }

    NSString *kind = [body[@"kind"] isKindOfClass:[NSString class]] ? body[@"kind"] : @"css";
    NSString *urlString = [body[@"url"] isKindOfClass:[NSString class]] ? body[@"url"] : nil;
    NSURL *url = urlString ? [NSURL URLWithString:urlString] : nil;
    if (!op || !url || !SMIsWebURL(url)) { replyHandler(nil, @"bad request"); return; }
    NSString *key = [kind stringByAppendingFormat:@":%@", urlString];

    if ([op isEqualToString:@"put"]) {
        NSString *data = [body[@"data"] isKindOfClass:[NSString class]] ? body[@"data"] : nil;
        if (data && data.length < kSMMaxBytes * 2) [self store:data key:key url:url];
        replyHandler(@YES, nil);
        return;
    }

    if (![op isEqualToString:@"get"]) { replyHandler(nil, @"bad op"); return; }

    NSString *cached = [self cachedForKey:key url:url];
    if (cached) { replyHandler(@{ @"data": cached }, nil); return; }

    BOOL wantJS = [kind isEqualToString:@"js"] || [kind isEqualToString:@"jsraw"] || [kind isEqualToString:@"cjs"];
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url];
    [req setValue:(wantJS ? @"*/*" : @"text/css,*/*;q=0.1") forHTTPHeaderField:@"Accept"];
    WKSecurityOrigin *so = message.frameInfo.securityOrigin;
    if (so.host.length) {
        NSString *origin = [NSString stringWithFormat:@"%@://%@", so.protocol ?: @"https", so.host];
        if (so.port) origin = [origin stringByAppendingFormat:@":%ld", (long)so.port];
        [req setValue:[origin stringByAppendingString:@"/"] forHTTPHeaderField:@"Referer"];
        [req setValue:origin forHTTPHeaderField:@"Origin"];
    }

    void (^reply)(id, NSString *) = [replyHandler copy];
    [[self.session dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *resp, NSError *err) {
        NSString *text = nil;
        NSHTTPURLResponse *http = [resp isKindOfClass:[NSHTTPURLResponse class]] ? (NSHTTPURLResponse *)resp : nil;
        NSString *mime = resp.MIMEType.lowercaseString ?: @"";
        NSString *path = url.path.lowercaseString;
        BOOL typeOK = wantJS
            ? ([mime containsString:@"javascript"] || [mime containsString:@"ecmascript"] || [path hasSuffix:@".js"] || [path hasSuffix:@".mjs"])
            : ([mime containsString:@"css"] || [path hasSuffix:@".css"]);
        BOOL ok = !err && data && data.length < kSMMaxBytes &&
                  (!http || (http.statusCode >= 200 && http.statusCode < 300)) && typeOK;
        if (ok) {
            text = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
            if (!text) text = [[NSString alloc] initWithData:data encoding:NSISOLatin1StringEncoding];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            if (text) reply(@{ @"raw": text }, nil);
            else reply(nil, @"fetch failed");
        });
    }] resume];
}

@end

#pragma mark - Injection

static NSString *SMString(const unsigned char *bytes, unsigned int len) {
    return [[NSString alloc] initWithBytes:bytes length:len encoding:NSUTF8StringEncoding];
}

static NSHashTable<WKUserContentController *> *gControllers;   // every controller we added scripts to
static NSHashTable<WKWebView *> *gWebViews;                   // every tab we gave an ID
static NSArray<WKUserScript *> *gScripts;

// First script on every page: hands the settings and iOS version to the
// page scripts (web/env.js).
static NSString *SMEnvSource(void) {
    NSDictionary *env = @{
        @"v": @SM_VERSION_STR,
        @"ios": @(SMIOSNumber()),
        @"on": @(SMActive()),
        @"poly": @(SMPrefBool(@"poly", YES)),
        @"css": @(SMPrefBool(@"css", YES)),
        @"helpers": @(SMPrefBool(@"helpers", YES)),
        @"anchor": @(SMPrefBool(@"anchor", YES)),
        @"esm": @(SMPrefBool(@"esm", YES)),
        @"scriptfix": @(SMPrefBool(@"scriptfix", YES)),
        @"gesture": @(SMPrefBool(@"hold", NO)),
        @"syslog": @(SMPrefBool(@"syslog", NO)),
        @"freeze": @(SMPrefBool(@"freeze", YES)),
        @"only": @(SMOnlyListed()),
        @"sites": [gPrefs[@"sites"] isKindOfClass:[NSArray class]] ? gPrefs[@"sites"] : @[],
        // what this app read from Settings, for troubleshooting
        @"dbg": @{ @"src": gPrefsSrc ?: @"?", @"keys": @(gPrefs.count), @"enabled": [gPrefs[@"enabled"] description] ?: @"unset", @"bid": gBid ?: @"?", @"rm": @([WKUserContentController instancesRespondToSelector:@selector(_removeUserScript:)]), @"ua": gOurUAs.count ? @"set" : @"never set" },
    };
    NSData *json = [NSJSONSerialization dataWithJSONObject:env options:0 error:nil];
    NSString *j = json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : @"{}";
    // "Only my sites": judge by the top page's host (frames use their parent's), and
    // mark the page as skipped so the scripts leave it alone
    // Two fingers held 1.5 s shows what this app read from Settings. Only while the tweak
    // is off: when it is on, the page log (same gesture) shows it.
    NSString *probe = SMActive() ? @"" : @"try{if(window.top===window){var pt;document.addEventListener('touchstart',function(ev){if(ev.touches.length===2){clearTimeout(pt);pt=setTimeout(function(){try{alert('SafariModernizer is OFF here. Settings read: '+JSON.stringify(window.__smEnv.dbg))}catch(x){alert('SafariModernizer: no settings')}},1500)}else clearTimeout(pt)},{passive:true});document.addEventListener('touchend',function(){clearTimeout(pt)},{passive:true})}}catch(x){}";
    return [NSString stringWithFormat:@"try{var e=%@;if(e.only){var h=location.hostname;try{if(window.top!==window&&location.ancestorOrigins&&location.ancestorOrigins.length)h=new URL(location.ancestorOrigins[location.ancestorOrigins.length-1]).hostname}catch(x){}h=h.toLowerCase();var ok=false;for(var i=0;i<e.sites.length;i++){var s=String(e.sites[i]).toLowerCase();if(s&&(h===s||h.slice(-s.length-1)==='.'+s)){ok=true;break}}if(!ok){e.on=false;e.skip=true}}Object.defineProperty(window,'__smEnv',{value:Object.freeze(e),configurable:true})}catch(x){}%@", j, probe];
}

static NSArray<WKUserScript *> *SMScripts(void) {
    if (gScripts) return gScripts;
    static NSString *poly, *fix;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        // iOS 16 and 17 get the smaller bundle built for Safari 16
        poly = SMOS().majorVersion >= 16 ? SMString(polyfill16_js, polyfill16_js_len) : SMString(polyfill_js, polyfill_js_len);
        fix = SMString(smfix_js, smfix_js_len);
    });
    // Run before any page script, in every frame, in the page's own world.
    // Settings first, then polyfills: the CSS fixer and module loader rely on some of them.
    WKUserScript *envScript = [[WKUserScript alloc] initWithSource:SMEnvSource() injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:NO];
    if (!SMActive()) {   // off: pages get nothing heavy; switching on later swaps the full set in
        gScripts = @[ envScript ];
        return gScripts;
    }
    gScripts = @[
        envScript,
        [[WKUserScript alloc] initWithSource:poly injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:NO],
        [[WKUserScript alloc] initWithSource:fix injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:NO],
    ];
    return gScripts;
}

static void SMAddScripts(WKUserContentController *ucc) {
    NSArray *list = SMScripts();
    for (WKUserScript *s in list) [ucc addUserScript:s];
    objc_setAssociatedObject(ucc, kSMScriptsKey, list, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

static void SMAddHandler(WKUserContentController *ucc) {
    @try {
        [ucc addScriptMessageHandlerWithReply:[SMCSSHandler shared]
                                 contentWorld:WKContentWorld.pageWorld
                                         name:kSMHandlerName];
    } @catch (NSException *e) {
        // already registered
    }
}

static void SMInstall(WKUserContentController *ucc) {
    if (!ucc || objc_getAssociatedObject(ucc, kSMInstalledKey)) return;
    objc_setAssociatedObject(ucc, kSMInstalledKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    @try {
        SMAddScripts(ucc);
        SMAddHandler(ucc);
        [gControllers addObject:ucc];
    } @catch (NSException *e) {
        NSLog(@"[SafariModernizer] could not add scripts: %@", e);
    }
}

// Settings changed: swap our scripts for ones with the new settings (pages
// pick them up on their next load) and update the ID of open tabs.
static void SMApplyPrefs(void) {
    gScripts = nil;
    NSArray *fresh = SMScripts();
    for (WKUserContentController *ucc in gControllers.allObjects) {
        NSArray *old = objc_getAssociatedObject(ucc, kSMScriptsKey);
        // Without the private remove call, new settings apply after the app restarts
        if (![ucc respondsToSelector:@selector(_removeUserScript:)]) continue;
        @try {
            for (WKUserScript *s in old) [ucc _removeUserScript:s];
            for (WKUserScript *s in fresh) [ucc addUserScript:s];
            objc_setAssociatedObject(ucc, kSMScriptsKey, fresh, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        } @catch (NSException *e) {}
    }
    NSString *modern = SMModernUA();
    for (WKWebView *wv in gWebViews.allObjects) {
        NSString *mine = objc_getAssociatedObject(wv, kSMSetUAKey);
        BOOL real = [objc_getAssociatedObject(wv, kSMRealUAKey) boolValue];
        if (modern.length) {
            // On (or changed ID): tabs without an ID of their own, or with one the tweak set, get the new one
            NSString *app = objc_getAssociatedObject(wv, kSMAppUAKey);
            NSString *want = app.length ? (SMUpgradeAppUA(app) ?: modern) : modern;   // an app's own tag stays
            if (!wv.customUserAgent.length || (mine.length && !real && ![mine isEqualToString:want])) {
                if (app.length) objc_setAssociatedObject(wv, kSMAppUAKey, app, OBJC_ASSOCIATION_COPY_NONATOMIC);
                SMSetTabUA(wv, want);
                if (app.length) objc_setAssociatedObject(wv, kSMAppUAKey, app, OBJC_ASSOCIATION_COPY_NONATOMIC);
            }
        } else if (mine.length && !real) {
            SMSetTabUA(wv, nil);   // off or "real": give the tab the app's own ID back
        }
    }
    [[SMCSSHandler shared] applyTokens];
}

// Re-read Settings and apply anything that changed. Called when Settings posts
// its notification and also on a timer and when the app comes back to the front,
// so a missed notification never leaves a stale switch.
static void SMRefreshPrefs(void) {
    NSDictionary *fresh = SMReadPrefs();
    if ([fresh isEqualToDictionary:gPrefs ?: @{}]) return;
    gPrefs = fresh;
    SMApplyPrefs();
}

static void SMPrefsChanged(CFNotificationCenterRef c, void *observer, CFStringRef name, const void *obj, CFDictionaryRef info) {
    dispatch_async(dispatch_get_main_queue(), ^{ SMRefreshPrefs(); });
}

// Make one tab's browser ID match the current settings. Run before each load
// so a reload always uses the right ID, even if a change was missed.
static void SMSyncTab(WKWebView *wv) {
    if (!gActive || !wv) return;
    NSString *modern = SMModernUA();
    NSString *mine = objc_getAssociatedObject(wv, kSMSetUAKey);
    BOOL real = [objc_getAssociatedObject(wv, kSMRealUAKey) boolValue];
    NSString *cur = wv.customUserAgent;
    if (modern.length) {
        if (!cur.length) SMSetTabUA(wv, modern);
        else if (!real && ![gOurUAs containsObject:cur]) {
            NSString *up = SMUpgradeAppUA(cur);
            if (up.length) { objc_setAssociatedObject(wv, kSMAppUAKey, cur, OBJC_ASSOCIATION_COPY_NONATOMIC); SMSetTabUA(wv, up); }
        }
    } else if (!real && (mine.length || (cur.length && [gOurUAs containsObject:cur]))) {
        SMSetTabUA(wv, nil);
    }
}


// ---- Native two-finger hold: opens the page log, or says why it can't ----
// This runs in Safari itself, not in the page, so a page that blocks touch
// events (or never ran our scripts) cannot hide it.
static void SMReport(WKWebView *wv);
@interface SMHoldHandler : NSObject <UIGestureRecognizerDelegate>
+ (instancetype)shared;
- (void)held:(UILongPressGestureRecognizer *)g;
@end

static UIViewController *SMTopVC(UIView *v) {
    UIWindow *win = nil;
    for (UIScene *sc in UIApplication.sharedApplication.connectedScenes) {
        if (![sc isKindOfClass:[UIWindowScene class]]) continue;
        for (UIWindow *w in ((UIWindowScene *)sc).windows) {
            if (w.isKeyWindow && w.rootViewController) { win = w; break; }
        }
        if (win) break;
    }
    UIViewController *vc = win.rootViewController ?: v.window.rootViewController;
    while (vc.presentedViewController && !vc.presentedViewController.isBeingDismissed) vc = vc.presentedViewController;
    return vc;
}

// Report text goes to the clipboard and the phone buzzes, so it still works
// if the box cannot be shown on this screen
// Success buzz = the page log was copied. Warning = the page has no log, so a
// short report was copied instead. Error = no page found.
static void SMNotify(NSString *msg, UINotificationFeedbackType kind) {
    dispatch_async(dispatch_get_main_queue(), ^{
        @try { UIPasteboard.generalPasteboard.string = msg; } @catch (id e) {}
        UINotificationFeedbackGenerator *f = [UINotificationFeedbackGenerator new];
        [f notificationOccurred:kind];
        // Never copy silently: show a short note on screen too
        @try {
            UIWindow *win = nil;
            for (UIScene *sc in UIApplication.sharedApplication.connectedScenes) {
                if (![sc isKindOfClass:[UIWindowScene class]]) continue;
                for (UIWindow *w in ((UIWindowScene *)sc).windows) if (w.isKeyWindow) { win = w; break; }
                if (win) break;
            }
            if (win) {
                UILabel *t = [UILabel new];
                t.text = @"  Safari Modernizer: report copied  ";
                t.font = [UIFont systemFontOfSize:14 weight:UIFontWeightSemibold];
                t.textColor = UIColor.whiteColor;
                t.backgroundColor = [UIColor colorWithWhite:0.1 alpha:0.9];
                t.layer.cornerRadius = 15; t.layer.masksToBounds = YES;
                [t sizeToFit];
                CGRect r = t.frame; r.size.height = 30; r.size.width += 8;
                r.origin.x = (win.bounds.size.width - r.size.width) / 2;
                r.origin.y = win.safeAreaInsets.top + 12;
                t.frame = r; t.alpha = 0;
                [win addSubview:t];
                [UIView animateWithDuration:0.2 animations:^{ t.alpha = 1; } completion:^(BOOL d) {
                    [UIView animateWithDuration:0.3 delay:1.8 options:0 animations:^{ t.alpha = 0; } completion:^(BOOL d2) { [t removeFromSuperview]; }];
                }];
            }
        } @catch (id e) {}
    });
}

@implementation SMHoldHandler
+ (instancetype)shared {
    static SMHoldHandler *h; static dispatch_once_t once;
    dispatch_once(&once, ^{ h = [SMHoldHandler new]; });
    return h;
}
- (BOOL)gestureRecognizer:(UIGestureRecognizer *)a shouldRecognizeSimultaneouslyWithGestureRecognizer:(UIGestureRecognizer *)b { return YES; }
- (void)held:(UILongPressGestureRecognizer *)g {
    if (g.state != UIGestureRecognizerStateBegan) return;
    SMReport((WKWebView *)g.view);
}
@end

// Page log if the page has it, otherwise a native box saying why not
static void SMReport(WKWebView *wv) {
    if (![wv isKindOfClass:[WKWebView class]]) return;
    NSString *host = wv.URL.host ?: @"(no page)";
    NSString *js = @"(function(){try{if(typeof window.SafariModernizerLogText==='function')return 'LOG\\n'+window.SafariModernizerLogText();"
                   "return 'nolog:'+(window.__smEnv?'env':'noenv')+':'+(typeof document.title==='string'?document.title.slice(0,60):'')}catch(e){return 'err:'+e.message}})()";
    [wv evaluateJavaScript:js completionHandler:^(id result, NSError *err) {
        if ([result isKindOfClass:[NSString class]] && [result hasPrefix:@"LOG\n"]) {
            NSString *text = [NSString stringWithFormat:@"%@\nSite: %@\nTweak enabled for this app: %@\nSettings source: %@\nApp: %@",
                              [result substringFromIndex:4], host, SMActive() ? @"yes" : @"no", gPrefsSrc ?: @"?", gBid ?: @"?"];
            SMNotify(text, UINotificationFeedbackTypeSuccess);
            return;
        }
        NSString *why = err ? [NSString stringWithFormat:@"The page would not run a script (%@).", err.localizedDescription]
                            : [NSString stringWithFormat:@"The page log is not there. Script report: %@", result];
        NSString *msg = [NSString stringWithFormat:@"%@\n\nSite: %@\nTweak enabled for this app: %@\nSettings source: %@\nApp: %@",
                         why, host, SMActive() ? @"yes" : @"no", gPrefsSrc ?: @"?", gBid ?: @"?"];
        SMNotify(msg, UINotificationFeedbackTypeWarning);
        UIAlertController *a = [UIAlertController alertControllerWithTitle:@"Safari Modernizer" message:msg preferredStyle:UIAlertControllerStyleAlert];
        [a addAction:[UIAlertAction actionWithTitle:@"Copy" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) { UIPasteboard.generalPasteboard.string = msg; }]];
        [a addAction:[UIAlertAction actionWithTitle:@"Close" style:UIAlertActionStyleCancel handler:nil]];
        UIViewController *top = SMTopVC(wv);
        if (top) [top presentViewController:a animated:YES completion:nil];
    }];
}

static const void *kSMHoldKey = &kSMHoldKey;
static void SMAddHold(WKWebView *wv) {
    if (!SMPrefBool(@"hold", NO)) return;
    if (objc_getAssociatedObject(wv, kSMHoldKey)) return;
    UILongPressGestureRecognizer *g = [[UILongPressGestureRecognizer alloc] initWithTarget:[SMHoldHandler shared] action:@selector(held:)];
    g.numberOfTouchesRequired = 2;
    g.minimumPressDuration = 1.2;
    g.allowableMovement = 30;
    g.cancelsTouchesInView = NO;
    g.delaysTouchesBegan = NO;
    g.delegate = [SMHoldHandler shared];
    [wv addGestureRecognizer:g];
    objc_setAssociatedObject(wv, kSMHoldKey, g, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}


// Shake the phone: same report, no touch needed
static WKWebView *SMFrontWebView(void) {
    WKWebView *best = nil; CGFloat bestArea = 0;
    for (WKWebView *w in gWebViews) {
        if (!w.window || w.hidden || w.alpha < 0.05) continue;
        CGRect r = [w convertRect:w.bounds toView:nil];
        CGRect vis = CGRectIntersection(r, w.window.bounds);
        CGFloat a = CGRectIsNull(vis) ? 0 : vis.size.width * vis.size.height;
        if (a > bestArea) { bestArea = a; best = w; }
    }
    return best;
}
%hook UIWindow
- (void)motionEnded:(UIEventSubtype)motion withEvent:(UIEvent *)event {
    %orig;
    if (motion == UIEventSubtypeMotionShake && SMPrefBool(@"shake", NO)) {
        WKWebView *w = SMFrontWebView();
        if (w) { SMReport(w); }
        else {
            SMNotify([NSString stringWithFormat:@"SafariModernizer: shake received, no page found. App: %@, enabled: %@", gBid ?: @"?", SMActive() ? @"yes" : @"no"], UINotificationFeedbackTypeError);
            UIAlertController *a = [UIAlertController alertControllerWithTitle:@"Safari Modernizer" message:[NSString stringWithFormat:@"Shake received, but no page was found that the tweak controls.\nApp: %@\nTweak enabled for this app: %@", gBid ?: @"?", SMActive() ? @"yes" : @"no"] preferredStyle:UIAlertControllerStyleAlert];
            [a addAction:[UIAlertAction actionWithTitle:@"Close" style:UIAlertActionStyleCancel handler:nil]];
            UIViewController *top = SMTopVC(self);
            if (top) [top presentViewController:a animated:YES completion:nil];
        }
    }
}
%end

%hook WKWebView

- (WKNavigation *)loadRequest:(NSURLRequest *)request { SMSyncTab(self); return %orig; }
- (WKNavigation *)reload { SMSyncTab(self); return %orig; }
- (WKNavigation *)reloadFromOrigin { SMSyncTab(self); return %orig; }
- (WKNavigation *)goBack { SMSyncTab(self); return %orig; }
- (WKNavigation *)goForward { SMSyncTab(self); return %orig; }

- (instancetype)initWithFrame:(CGRect)frame configuration:(WKWebViewConfiguration *)configuration {
    if (configuration) SMInstall(configuration.userContentController);
    WKWebView *wv = %orig;
    if (wv) {
        [gWebViews addObject:wv];
        SMAddHold(wv);
        NSString *ua = SMModernUA();
        if (ua && !wv.customUserAgent.length) SMSetTabUA(wv, ua);
    }
    return wv;
}

// If the app clears the custom ID string, put the modern one back.
- (void)setCustomUserAgent:(NSString *)ua {
    // The app handing back an ID the tweak made earlier (it read it from the web view)
    // counts as "default" once the tweak is off or set to the real ID
    if (ua.length && [gOurUAs containsObject:ua] && !SMModernUA() && ![objc_getAssociatedObject(self, kSMRealUAKey) boolValue]) ua = @"";
    // Empty means "the app's default": keep it on a site set to the real ID,
    // or when Settings says to send the real one
    if (ua.length && ![gOurUAs containsObject:ua] && ![objc_getAssociatedObject(self, kSMRealUAKey) boolValue]) {
        NSString *up = SMUpgradeAppUA(ua);
        if (up.length) {
            objc_setAssociatedObject(self, kSMAppUAKey, ua, OBJC_ASSOCIATION_COPY_NONATOMIC);
            if (!gOurUAs) gOurUAs = [NSMutableSet set];
            [gOurUAs addObject:up];
            objc_setAssociatedObject(self, kSMSetUAKey, up, OBJC_ASSOCIATION_COPY_NONATOMIC);
            ua = up;
        }
    }
    NSString *modern = SMModernUA();
    BOOL keepReal = !ua.length && (!modern || [objc_getAssociatedObject(self, kSMRealUAKey) boolValue]);
    if (!ua.length && !keepReal) objc_setAssociatedObject(self, kSMSetUAKey, modern, OBJC_ASSOCIATION_COPY_NONATOMIC);
    %orig((ua.length || keepReal) ? ua : modern);
}

%end

%hook WKUserContentController

// Safari sometimes clears user scripts or handlers (for example when content
// blockers reload). Put ours back so the fixes keep working.
- (void)removeAllUserScripts {
    %orig;
    if (objc_getAssociatedObject(self, kSMInstalledKey)) SMAddScripts(self);
}

- (void)removeAllScriptMessageHandlers {
    %orig;
    if (objc_getAssociatedObject(self, kSMInstalledKey)) SMAddHandler(self);
}

%end

#pragma mark - Crash protection

// Each launch counts up; running for 12 seconds or going to the background
// counts back to zero. A third launch within a minute of two launches that
// never got that far means the app is crashing at startup: the tweak then
// stays out of this app until "Turn back on" in Settings (or an update).
static NSString *gGuardPath;

static void SMGuardWrite(NSDictionary *g) { if (gGuardPath) [g writeToFile:gGuardPath atomically:YES]; }

static void SMGuardReset(void) {
    if (!gGuardPath) return;
    NSMutableDictionary *g = [NSMutableDictionary dictionaryWithContentsOfFile:gGuardPath];
    if ([g[@"count"] integerValue]) { g[@"count"] = @0; SMGuardWrite(g); }
}

static BOOL SMGuardAllowsLaunch(NSString *bid) {
    NSString *caches = NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES).firstObject;
    if (!caches) return YES;
    gGuardPath = [caches stringByAppendingPathComponent:@"SafariModernizer-launch.plist"];
    NSMutableDictionary *g = [NSMutableDictionary dictionaryWithContentsOfFile:gGuardPath] ?: [NSMutableDictionary dictionary];
    NSString *stamp = [NSString stringWithFormat:@"%s %@", SM_VERSION_STR, [NSProcessInfo processInfo].operatingSystemVersionString];
    id token = gPrefs[@"crashGuardToken"] ?: @0;
    if (![g[@"stamp"] isEqual:stamp] || ![g[@"token"] isEqual:token])
        g = [@{ @"stamp": stamp, @"token": token, @"count": @0 } mutableCopy];
    if ([g[@"tripped"] boolValue]) {
        NSLog(@"[SafariModernizer] off in %@: crash protection (turn back on in Settings)", bid);
        return NO;
    }
    NSTimeInterval now = [NSDate date].timeIntervalSince1970;
    NSInteger n = (now - [g[@"last"] doubleValue] > 60) ? 0 : [g[@"count"] integerValue];
    if (n >= 2) {
        g[@"tripped"] = @YES;
        g[@"count"] = @0;
        SMGuardWrite(g);
        NSLog(@"[SafariModernizer] %@ crashed at launch twice: tweak turned off there", bid);
        // Let Settings show it (may be refused by the sandbox; that's fine)
        NSString *key = [@"tripped." stringByAppendingString:bid];
        CFPreferencesSetAppValue((__bridge CFStringRef)key, (__bridge CFPropertyListRef)@(now), CFSTR(SM_DOMAIN));
        CFPreferencesAppSynchronize(CFSTR(SM_DOMAIN));
        return NO;
    }
    g[@"count"] = @(n + 1);
    g[@"last"] = @(now);
    SMGuardWrite(g);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 12 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ SMGuardReset(); });
    [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidEnterBackgroundNotification object:nil
                                                       queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *note) { SMGuardReset(); }];
    return YES;
}

#pragma mark - Which apps

// Loaded only into the browser apps listed in SafariModernizer.plist. Not
// every app that uses WebKit: that also loads it into WebKit's own helper
// processes, which broke Safari. Each app can be switched off in Settings.
// ---- SpringBoard: keeps the Settings copy alive for sandboxed apps ----
// Apps like Aloha cannot read the preferences file, so they read the switches
// from the notification service. That copy disappears when Settings closes and
// no app is holding it. SpringBoard runs all the time and can read the file, so
// it publishes the copy at start, whenever Settings changes, and when an app asks.
static int gHoldTok = -1;

static void SMHoldPublish(void) {
    @autoreleasepool {
        CFPreferencesAppSynchronize(CFSTR(SM_DOMAIN));
        NSMutableDictionary *p = [NSMutableDictionary dictionary];
        for (NSString *k in [SMStateBoolKeys() arrayByAddingObjectsFromArray:@[ @"siteScope", @"uaMode", @"uaDevice", @"defaultMode" ]]) {
            id v = (__bridge_transfer id)CFPreferencesCopyAppValue((__bridge CFStringRef)k, CFSTR(SM_DOMAIN));
            if (v) p[k] = v;
        }
        if (gHoldTok < 0 && notify_register_check(SM_STATE_NAME, &gHoldTok) != NOTIFY_STATUS_OK) gHoldTok = -1;
        if (gHoldTok >= 0) { notify_set_state(gHoldTok, SMPackState(p)); notify_post(SM_STATE_NAME); }
    }
}

static void SMHoldCallback(CFNotificationCenterRef c, void *o, CFStringRef n, const void *obj, CFDictionaryRef i) {
    dispatch_async(dispatch_get_main_queue(), ^{ SMHoldPublish(); });
}

%ctor {
    @autoreleasepool {
        NSString *bid = [NSBundle mainBundle].bundleIdentifier ?: @"?";
        if ([bid isEqualToString:@"com.apple.springboard"]) {
            // Nothing is hooked here; this only holds the switches for the browser apps
            SMHoldPublish();
            CFNotificationCenterRef dc = CFNotificationCenterGetDarwinNotifyCenter();
            CFNotificationCenterAddObserver(dc, NULL, SMHoldCallback, CFSTR(SM_NOTIFY_PREFS), NULL, CFNotificationSuspensionBehaviorDeliverImmediately);
            CFNotificationCenterAddObserver(dc, NULL, SMHoldCallback, CFSTR(SM_NOTIFY_REQUEST), NULL, CFNotificationSuspensionBehaviorDeliverImmediately);
            return;
        }
        gPrefs = SMReadPrefs();
        gBid = bid;
        // The hooks always go in; "off" in Settings just means nothing is injected
        // and no ID is changed, and it can be switched on again without a restart.
        if (SMPrefBool(@"crashGuard", YES) && !SMGuardAllowsLaunch(bid)) return;
        gControllers = [NSHashTable weakObjectsHashTable];
        gWebViews = [NSHashTable weakObjectsHashTable];
        NSLog(@"[SafariModernizer] %s on in %@ (iOS %@)", SM_VERSION_STR, bid, [NSProcessInfo processInfo].operatingSystemVersionString);
        %init;
        gActive = YES;
        CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(), NULL, SMPrefsChanged,
                                        CFSTR(SM_NOTIFY_PREFS), NULL, CFNotificationSuspensionBehaviorDeliverImmediately);
        [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidBecomeActiveNotification object:nil
                                                           queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *n) { SMRefreshPrefs(); }];
        static dispatch_source_t timer;
        timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
        dispatch_source_set_timer(timer, dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), 2 * NSEC_PER_SEC, 500 * NSEC_PER_MSEC);
        dispatch_source_set_event_handler(timer, ^{ SMRefreshPrefs(); });
        dispatch_resume(timer);
    }
}
