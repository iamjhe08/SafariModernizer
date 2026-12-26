// Settings pane for SafariModernizer (Settings > SafariModernizer).
// Everything is stored in the com.t4mag0.safarimodernizer preference domain;
// the tweak (Tweak.x) reads it at launch and again after each change.
#import <UIKit/UIKit.h>
#import <Preferences/PSSpecifier.h>
#import "SMRootListController.h"
#import "SMStyle.h"
#import "version.h"
#import "smstate.h"

static void SMPost(void) {
    CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFSTR(SM_NOTIFY_PREFS), NULL, NULL, YES);
}

static id SMGet(NSString *key) {
    CFPreferencesAppSynchronize(CFSTR(SM_DOMAIN));
    return (__bridge_transfer id)CFPreferencesCopyAppValue((__bridge CFStringRef)key, CFSTR(SM_DOMAIN));
}

// Browsers can't read another app's settings (sandbox), but each can always read
// its own. So every setting is also written into each browser's own preference
// domain, as "SM.<key>", where the tweak looks first.
static NSArray<NSString *> *SMBrowserDomains(void) {
    return @[ @"com.apple.mobilesafari", @"com.apple.SafariViewService", @"com.visionnova.icab.mobileapp",
              @"org.mozilla.ios.Firefox", @"com.google.chrome.ios", @"com.brave.ios.browser",
              @"com.microsoft.msedge", @"com.duckduckgo.mobile.ios", @"com.alohabrowser.alohabrowser",
              @"com.atebits.Tweetie2", @"com.facebook.Facebook", @"com.facebook.Messenger", @"com.burbn.instagram",
              @"com.reddit.Reddit", @"com.hammerandchisel.discord", @"ph.telegra.Telegraph", @"com.google.Gmail" ];
}

static void SMMirror(NSString *key, id value) {
    NSString *k = [@"SM." stringByAppendingString:key];
    for (NSString *d in SMBrowserDomains()) {
        CFPreferencesSetAppValue((__bridge CFStringRef)k, (__bridge CFPropertyListRef)value, (__bridge CFStringRef)d);
        CFPreferencesAppSynchronize((__bridge CFStringRef)d);
    }
}

// Publish the main switches through the notification service (see smstate.h)
static void SMPublishState(void) {
    CFPreferencesAppSynchronize(CFSTR(SM_DOMAIN));
    NSMutableDictionary *p = [NSMutableDictionary dictionary];
    for (NSString *k in [SMStateBoolKeys() arrayByAddingObjectsFromArray:@[ @"siteScope", @"uaMode", @"uaDevice", @"defaultMode" ]]) {
        id v = (__bridge_transfer id)CFPreferencesCopyAppValue((__bridge CFStringRef)k, CFSTR(SM_DOMAIN));
        if (v) p[k] = v;
    }
    // Keep the registration for as long as Settings runs: the notification service
    // drops a name's state when its last registration goes away
    static int tok = -1;
    if (tok < 0 && notify_register_check(SM_STATE_NAME, &tok) != NOTIFY_STATUS_OK) tok = -1;
    if (tok >= 0) {
        notify_set_state(tok, SMPackState(p));
        notify_post(SM_STATE_NAME);
    }
}

static void SMSet(NSString *key, id value) {
    CFPreferencesSetAppValue((__bridge CFStringRef)key, (__bridge CFPropertyListRef)value, CFSTR(SM_DOMAIN));
    CFPreferencesAppSynchronize(CFSTR(SM_DOMAIN));
    SMMirror(key, value);
    SMPublishState();
}

// Copy everything already saved into the browsers' domains (settings made before this existed)
static void SMMirrorAll(void) {
    SMPublishState();
    SMMirror(@"v", @SM_VERSION_STR);   // always present, so a browser can tell the link works
    CFArrayRef keys = CFPreferencesCopyKeyList(CFSTR(SM_DOMAIN), kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
    if (!keys) return;
    for (NSString *k in (__bridge NSArray *)keys) {
        id v = SMGet(k);
        if (v) SMMirror(k, v);
    }
    CFRelease(keys);
}

// "https://www.Example.com/path" -> "www.example.com"; nil if it isn't a host name
static NSString *SMCleanHost(NSString *input) {
    NSString *s = [[input stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] lowercaseString];
    NSRange r = [s rangeOfString:@"://"];
    if (r.location != NSNotFound) s = [s substringFromIndex:NSMaxRange(r)];
    for (NSString *sep in @[ @"/", @"?", @"#" ]) { r = [s rangeOfString:sep]; if (r.location != NSNotFound) s = [s substringToIndex:r.location]; }
    r = [s rangeOfString:@"@"]; if (r.location != NSNotFound) s = [s substringFromIndex:NSMaxRange(r)];
    r = [s rangeOfString:@":"]; if (r.location != NSNotFound) s = [s substringToIndex:r.location];
    while ([s hasPrefix:@"."]) s = [s substringFromIndex:1];
    while ([s hasSuffix:@"."]) s = [s substringToIndex:s.length - 1];
    if (!s.length || [s rangeOfString:@"."].location == NSNotFound) return nil;
    NSCharacterSet *bad = [[NSCharacterSet characterSetWithCharactersInString:@"abcdefghijklmnopqrstuvwxyz0123456789-._"] invertedSet];
    return [s rangeOfCharacterFromSet:bad].location == NSNotFound ? s : nil;
}

#pragma mark - Shared look

@implementation SMBaseController

- (UITableViewStyle)tableViewStyle { return UITableViewStyleInsetGrouped; }

- (void)viewDidLoad {
    [super viewDidLoad];
    self.table.backgroundColor = SMPageColor();
    self.table.separatorColor = SMEdgeColor();
    self.view.tintColor = SMAccent();
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    self.navigationController.navigationBar.tintColor = SMAccent();
    self.view.tintColor = SMAccent();
}

- (void)viewWillDisappear:(BOOL)animated {
    [super viewWillDisappear:animated];
    self.navigationController.navigationBar.tintColor = nil;
}

- (UITableViewCell *)tableView:(UITableView *)tv cellForRowAtIndexPath:(NSIndexPath *)ip {
    UITableViewCell *cell = [super tableView:tv cellForRowAtIndexPath:ip];
    cell.backgroundColor = SMCardColor();
    cell.tintColor = SMAccent();
    SEL ctl = NSSelectorFromString(@"control");
    if ([cell respondsToSelector:ctl]) {
        id c = [cell valueForKey:@"control"];
        if ([c isKindOfClass:[UISwitch class]]) ((UISwitch *)c).onTintColor = SMAccent();
    }
    if ([self specifierAtIndexPath:ip].cellType == PSButtonCell) cell.textLabel.textColor = SMAccent();
    cell.detailTextLabel.textColor = SMSubColor();
    return cell;
}

- (void)tableView:(UITableView *)tv willDisplayHeaderView:(UIView *)v forSection:(NSInteger)sec {
    if ([v isKindOfClass:[UITableViewHeaderFooterView class]]) {
        UILabel *l = ((UITableViewHeaderFooterView *)v).textLabel;
        l.textColor = SMSubColor();
        l.font = [UIFont systemFontOfSize:12 weight:UIFontWeightBold];
    }
}

@end

#pragma mark - Main page

@implementation SMRootListController {
    SMBannerView *_banner;
    BOOL _ready;   // NO while the pane is opening: Settings may replay the last tapped row then
}

- (void)viewWillAppear:(BOOL)animated {
    _ready = NO;
    [super viewWillAppear:animated];
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    __weak SMRootListController *me = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.8 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{ SMRootListController *s = me; if (s) s->_ready = YES; });
    NSIndexPath *sel = self.table.indexPathForSelectedRow;
    if (sel) [self.table deselectRowAtIndexPath:sel animated:NO];
}

- (NSArray *)specifiers {
    if (!_specifiers) _specifiers = [self loadSpecifiersFromPlistName:@"Root" target:self];
    return _specifiers;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = @"Safari Modernizer";
    SMMirrorAll();
    SMPost();
    _banner = [[SMBannerView alloc] initWithFrame:CGRectMake(0, 0, self.view.bounds.size.width, 276)];
    self.table.tableHeaderView = _banner;
}

- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
    CGFloat w = self.table.bounds.size.width;
    if (_banner && fabs(_banner.frame.size.width - w) > 0.5) {
        _banner.frame = CGRectMake(0, 0, w, [_banner heightForWidth:w]);
        self.table.tableHeaderView = _banner;   // re-assign so the table re-measures it
    }
}

// "Custom ID" is only shown for the Custom choice; the others hide it
- (id)readPreferenceValue:(PSSpecifier *)spec {
    id v = SMGet(spec.properties[@"key"]);
    if ([spec.properties[@"key"] isEqual:@"__version"]) return @SM_VERSION_STR;
    return v ?: spec.properties[@"default"];
}

- (void)setPreferenceValue:(id)value specifier:(PSSpecifier *)spec {
    SMSet(spec.properties[@"key"], value);
    SMPost();
}

- (void)confirm:(NSString *)title message:(NSString *)msg action:(void (^)(void))go {
    if (!_ready) return;   // not a real tap
    UIAlertController *a = [UIAlertController alertControllerWithTitle:title message:msg preferredStyle:UIAlertControllerStyleAlert];
    [a addAction:[UIAlertAction actionWithTitle:@"Cancel" style:UIAlertActionStyleCancel handler:nil]];
    [a addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDestructive handler:^(UIAlertAction *x) { go(); }]];
    [self presentViewController:a animated:YES completion:nil];
}

static NSNumber *SMToken(void) { return @((long long)([NSDate date].timeIntervalSince1970 * 1000)); }

- (void)resetSites {
    [self confirm:@"Reset all site settings?" message:@"Every site goes back to the default mode and browser ID. Your \"My sites\" list stays."
           action:^{ SMSet(@"resetSitesToken", SMToken()); SMPost(); }];
}

- (void)clearCache {
    [self confirm:@"Clear saved rewrites?" message:@"Fixed copies of stylesheets and scripts are made again as you browse."
           action:^{ SMSet(@"clearCacheToken", SMToken()); SMPost(); }];
}

- (void)turnBackOn {
    if (!_ready) return;
    SMSet(@"crashGuardToken", SMToken());
    SMPost();
    UIAlertController *a = [UIAlertController alertControllerWithTitle:@"Turned back on" message:@"Reopen the apps that had stopped using the tweak." preferredStyle:UIAlertControllerStyleAlert];
    [a addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDefault handler:nil]];
    [self presentViewController:a animated:YES completion:nil];
}

@end

#pragma mark - My sites

@implementation SMSitesController {
    NSMutableArray<NSString *> *_sites;
}

- (NSMutableArray *)loadSites {
    id v = SMGet(@"sites");
    return [v isKindOfClass:[NSArray class]] ? [v mutableCopy] : [NSMutableArray array];
}

- (void)save {
    SMSet(@"sites", [_sites copy]);
    SMPost();
}

- (NSArray *)specifiers {
    if (!_specifiers) {
        _sites = [self loadSites];
        NSMutableArray *list = [NSMutableArray array];
        PSSpecifier *head = [PSSpecifier groupSpecifierWithName:@"Sites to modernize"];
        [head setProperty:(_sites.count
            ? @"Only used when \"Apply to\" is set to \"Only my sites\". An entry such as example.com also covers www.example.com and its other subdomains. Swipe to remove."
            : @"No sites yet. Tap + to add one, for example reddit.com. Only used when \"Apply to\" is set to \"Only my sites\".")
            forKey:@"footerText"];
        [list addObject:head];
        for (NSString *s in _sites) {
            PSSpecifier *sp = [PSSpecifier preferenceSpecifierNamed:s target:self set:nil get:nil detail:nil cell:PSStaticTextCell edit:nil];
            [sp setProperty:s forKey:@"site"];
            [list addObject:sp];
        }
        _specifiers = list;
    }
    return _specifiers;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = @"My sites";
    self.navigationItem.rightBarButtonItem = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemAdd target:self action:@selector(addSite)];
}

- (void)reload2 {
    _specifiers = nil;
    [self reloadSpecifiers];
}

- (void)addSite {
    UIAlertController *a = [UIAlertController alertControllerWithTitle:@"Add a site" message:@"Type the site's address, such as reddit.com" preferredStyle:UIAlertControllerStyleAlert];
    [a addTextFieldWithConfigurationHandler:^(UITextField *t) {
        t.placeholder = @"example.com";
        t.keyboardType = UIKeyboardTypeURL;
        t.autocapitalizationType = UITextAutocapitalizationTypeNone;
        t.autocorrectionType = UITextAutocorrectionTypeNo;
        t.clearButtonMode = UITextFieldViewModeWhileEditing;
    }];
    [a addAction:[UIAlertAction actionWithTitle:@"Cancel" style:UIAlertActionStyleCancel handler:nil]];
    __weak SMSitesController *me = self;
    __weak UIAlertController *wa = a;
    [a addAction:[UIAlertAction actionWithTitle:@"Add" style:UIAlertActionStyleDefault handler:^(UIAlertAction *x) {
        NSString *raw = wa.textFields.firstObject.text;
        NSString *host = SMCleanHost(raw ?: @"");
        if (!host) {
            UIAlertController *e = [UIAlertController alertControllerWithTitle:@"Not a site address" message:@"Use a name like example.com" preferredStyle:UIAlertControllerStyleAlert];
            [e addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDefault handler:nil]];
            [me presentViewController:e animated:YES completion:nil];
            return;
        }
        SMSitesController *strongMe = me;
        if (!strongMe) return;
        if (![strongMe->_sites containsObject:host]) { [strongMe->_sites addObject:host]; [strongMe->_sites sortUsingSelector:@selector(compare:)]; [strongMe save]; }
        [strongMe reload2];
    }]];
    [self presentViewController:a animated:YES completion:nil];
}

- (BOOL)tableView:(UITableView *)tv canEditRowAtIndexPath:(NSIndexPath *)ip {
    PSSpecifier *sp = [self specifierAtIndexPath:ip];
    return sp.properties[@"site"] != nil;
}

- (void)tableView:(UITableView *)tv commitEditingStyle:(UITableViewCellEditingStyle)style forRowAtIndexPath:(NSIndexPath *)ip {
    if (style != UITableViewCellEditingStyleDelete) return;
    NSString *site = [self specifierAtIndexPath:ip].properties[@"site"];
    if (!site) return;
    [_sites removeObject:site];
    [self save];
    [self reload2];
}

@end
