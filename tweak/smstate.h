// Compact copy of the main switches that fits in one 64-bit number. Settings
// stores it with notify_set_state and the tweak reads it back with
// notify_get_state. The notification service is reachable from sandboxed
// apps, where reading another app's preference files is not.
#import <Foundation/Foundation.h>
#import <notify.h>

#define SM_STATE_NAME "com.t4mag0.safarimodernizer.state"

// bit order for the on/off switches (bit 0 = first)
static inline NSArray<NSString *> *SMStateBoolKeys(void) {
    return @[ @"enabled", @"poly", @"css", @"helpers", @"anchor", @"esm", @"scriptfix", @"shake", @"hold", @"syslog", @"freeze", @"crashGuard",
              @"app.com.apple.mobilesafari", @"app.com.apple.SafariViewService", @"app.com.visionnova.icab.mobileapp",
              @"app.org.mozilla.ios.Firefox", @"app.com.google.chrome.ios", @"app.com.brave.ios.browser",
              @"app.com.microsoft.msedge", @"app.com.duckduckgo.mobile.ios", @"app.com.alohabrowser.alohabrowser",
              @"app.com.atebits.Tweetie2", @"app.com.facebook.Facebook", @"app.com.facebook.Messenger", @"app.com.burbn.instagram",
              @"app.com.reddit.Reddit", @"app.com.hammerandchisel.discord", @"app.ph.telegra.Telegraph", @"app.com.google.Gmail" ];
}
// shake and hold (debug report to the clipboard) and syslog are off unless switched on
static inline BOOL SMStateBoolDefault(NSString *k) { return !([k isEqualToString:@"syslog"] || [k isEqualToString:@"shake"] || [k isEqualToString:@"hold"]); }
static inline NSArray<NSString *> *SMStateUAModes(void) { return @[ @"modern", @"safari26", @"real", @"custom" ]; }
static inline NSArray<NSString *> *SMStateUADevices(void) { return @[ @"auto", @"iphone", @"desktop" ]; }

static inline uint64_t SMPackState(NSDictionary *p) {
    uint64_t s = 1ULL << 63;
    NSArray *keys = SMStateBoolKeys();
    for (NSUInteger i = 0; i < keys.count; i++) {
        id v = p[keys[i]];
        BOOL on = [v respondsToSelector:@selector(boolValue)] ? [v boolValue] : SMStateBoolDefault(keys[i]);
        if (on) s |= 1ULL << i;
    }
    s |= (uint64_t)[[p[@"siteScope"] description] isEqualToString:@"listed"] << 40;
    NSUInteger ua = [SMStateUAModes() indexOfObject:[p[@"uaMode"] description] ?: @"modern"]; if (ua == NSNotFound) ua = 0;
    s |= (uint64_t)ua << 41;
    NSUInteger dv = [SMStateUADevices() indexOfObject:[p[@"uaDevice"] description] ?: @"auto"]; if (dv == NSNotFound) dv = 0;
    s |= (uint64_t)dv << 43;
    NSInteger dm = [p[@"defaultMode"] respondsToSelector:@selector(integerValue)] ? [p[@"defaultMode"] integerValue] : 0;
    s |= (uint64_t)MAX(0, MIN(3, dm)) << 45;
    return s;
}

static inline NSDictionary *SMUnpackState(uint64_t s) {
    if (!(s >> 63)) return nil;
    NSMutableDictionary *d = [NSMutableDictionary dictionary];
    NSArray *keys = SMStateBoolKeys();
    for (NSUInteger i = 0; i < keys.count; i++) d[keys[i]] = @(((s >> i) & 1) != 0);
    d[@"siteScope"] = ((s >> 40) & 1) ? @"listed" : @"all";
    d[@"uaMode"] = SMStateUAModes()[(s >> 41) & 3];
    NSUInteger dv = (s >> 43) & 3; d[@"uaDevice"] = SMStateUADevices()[MIN(dv, 2UL)];
    d[@"defaultMode"] = @((s >> 45) & 3);
    return d;
}
