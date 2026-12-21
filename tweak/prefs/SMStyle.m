#import "SMStyle.h"
#import "version.h"

static UIColor *SMDyn(UIColor *dark, UIColor *light) {
    return [UIColor colorWithDynamicProvider:^UIColor *(UITraitCollection *t) {
        return t.userInterfaceStyle == UIUserInterfaceStyleDark ? dark : light;
    }];
}
#define RGB(r, g, b) [UIColor colorWithRed:(r) / 255.0 green:(g) / 255.0 blue:(b) / 255.0 alpha:1]

UIColor *SMAccent(void)       { return SMDyn(RGB(92, 242, 208), RGB(6, 122, 98)); }
UIColor *SMAccentBright(void) { return RGB(92, 242, 208); }
UIColor *SMPageColor(void)    { return SMDyn(RGB(8, 8, 13), RGB(242, 243, 247)); }
UIColor *SMCardColor(void)    { return SMDyn(RGB(19, 19, 25), [UIColor whiteColor]); }
UIColor *SMEdgeColor(void)    { return SMDyn([UIColor colorWithWhite:1 alpha:0.09], [UIColor colorWithRed:10 / 255.0 green:10 / 255.0 blue:30 / 255.0 alpha:0.09]); }
UIColor *SMSubColor(void)     { return SMDyn(RGB(154, 154, 166), RGB(91, 93, 107)); }

#pragma mark - Banner

@interface SMDotGrid : UIView
@end
@implementation SMDotGrid
- (void)drawRect:(CGRect)rect {
    CGContextRef c = UIGraphicsGetCurrentContext();
    CGContextSetFillColorWithColor(c, [UIColor colorWithWhite:1 alpha:0.10].CGColor);
    for (CGFloat y = 7; y < self.bounds.size.height; y += 14)
        for (CGFloat x = 7; x < self.bounds.size.width; x += 14)
            CGContextFillEllipseInRect(c, CGRectMake(x - 0.8, y - 0.8, 1.6, 1.6));
}
@end

@implementation SMBannerView {
    UIView *_card;
    UIView *_window;
}

- (instancetype)initWithFrame:(CGRect)f {
    if (!(self = [super initWithFrame:f])) return nil;
    self.backgroundColor = UIColor.clearColor;

    _card = [UIView new];
    _card.backgroundColor = RGB(11, 11, 17);
    _card.layer.cornerRadius = 26;
    if (@available(iOS 13.0, *)) _card.layer.cornerCurve = kCACornerCurveContinuous;
    _card.layer.borderWidth = 1;
    _card.layer.borderColor = [UIColor colorWithWhite:1 alpha:0.10].CGColor;
    _card.clipsToBounds = YES;
    [self addSubview:_card];

    SMDotGrid *grid = [SMDotGrid new];
    grid.backgroundColor = UIColor.clearColor;
    grid.tag = 11;
    [_card addSubview:grid];

    // tilted glass browser window peeking in from the corner
    _window = [UIView new];
    _window.layer.cornerRadius = 26;
    _window.layer.borderWidth = 1.5;
    _window.layer.borderColor = [UIColor colorWithWhite:1 alpha:0.32].CGColor;
    _window.clipsToBounds = YES;
    CAGradientLayer *g = [CAGradientLayer layer];
    g.colors = @[ (id)[UIColor colorWithWhite:1 alpha:0.20].CGColor, (id)[UIColor colorWithWhite:1 alpha:0.04].CGColor ];
    g.startPoint = CGPointMake(0, 0); g.endPoint = CGPointMake(1, 1);
    g.name = @"glass";
    [_window.layer addSublayer:g];
    for (int i = 0; i < 3; i++) {
        UIView *d = [[UIView alloc] initWithFrame:CGRectMake(18 + i * 15, 16, 9, 9)];
        d.backgroundColor = [UIColor colorWithWhite:1 alpha:0.8]; d.layer.cornerRadius = 4.5; [_window addSubview:d];
    }
    NSArray *bars = @[ @[ @50, @90, @12, @0.7 ], @[ @74, @60, @8, @0.35 ] ];
    for (NSArray *b in bars) {
        UIView *v = [[UIView alloc] initWithFrame:CGRectMake(18, [b[0] floatValue], [b[1] floatValue], [b[2] floatValue])];
        v.backgroundColor = [UIColor colorWithWhite:1 alpha:[b[3] floatValue]]; v.layer.cornerRadius = [b[2] floatValue] / 2; [_window addSubview:v];
    }
    NSArray *cards = @[ @[ @18, RGB(95, 176, 255) ], @[ @62, RGB(167, 123, 250) ] ];
    for (NSArray *k in cards) {
        UIView *v = [[UIView alloc] initWithFrame:CGRectMake([k[0] floatValue], 98, 36, 24)];
        v.backgroundColor = k[1]; v.layer.cornerRadius = 8; [_window addSubview:v];
    }
    _window.transform = CGAffineTransformMakeRotation(-9 * M_PI / 180);
    [_card addSubview:_window];

    NSBundle *b = [NSBundle bundleForClass:[SMBannerView class]];
    UIImageView *icon = [[UIImageView alloc] initWithImage:[UIImage imageNamed:@"icon" inBundle:b compatibleWithTraitCollection:nil]];
    icon.tag = 12; icon.layer.cornerRadius = 14; icon.clipsToBounds = YES;
    [_card addSubview:icon];

    UILabel *kicker = [self label:@"WEB MODERNIZER TWEAK" size:12 weight:UIFontWeightBold color:RGB(154, 154, 166) tag:13];
    kicker.attributedText = [[NSAttributedString alloc] initWithString:@"WEB MODERNIZER TWEAK" attributes:@{ NSKernAttributeName: @2.4, NSFontAttributeName: kicker.font, NSForegroundColorAttributeName: RGB(154, 154, 166) }];

    UILabel *name = [self label:@"" size:31 weight:UIFontWeightHeavy color:RGB(244, 244, 248) tag:14];
    NSMutableAttributedString *as = [[NSMutableAttributedString alloc] initWithString:@"Safari Modernizer" attributes:@{ NSFontAttributeName: name.font, NSForegroundColorAttributeName: RGB(244, 244, 248), NSKernAttributeName: @(-0.6) }];
    [as appendAttributedString:[[NSAttributedString alloc] initWithString:@"." attributes:@{ NSFontAttributeName: name.font, NSForegroundColorAttributeName: SMAccentBright() }]];
    name.attributedText = as;
    name.adjustsFontSizeToFitWidth = YES; name.minimumScaleFactor = 0.7;

    [self label:@"Today\u2019s websites, on older iOS." size:17 weight:UIFontWeightRegular color:RGB(180, 180, 191) tag:15];

    UILabel *chip = [self label:@"iOS 15 to 17" size:13 weight:UIFontWeightMedium color:RGB(244, 244, 248) tag:16];
    chip.textAlignment = NSTextAlignmentCenter;
    chip.layer.cornerRadius = 15; chip.layer.borderWidth = 1;
    chip.layer.borderColor = [UIColor colorWithWhite:1 alpha:0.22].CGColor;
    chip.backgroundColor = [UIColor colorWithWhite:1 alpha:0.06];
    chip.clipsToBounds = YES;

    UILabel *by = [self label:@"" size:13 weight:UIFontWeightHeavy color:SMAccentBright() tag:17];
    by.attributedText = [[NSAttributedString alloc] initWithString:@"BY T4MAG0" attributes:@{ NSKernAttributeName: @0.8, NSFontAttributeName: by.font, NSForegroundColorAttributeName: SMAccentBright() }];
    return self;
}

- (UILabel *)label:(NSString *)t size:(CGFloat)s weight:(UIFontWeight)w color:(UIColor *)c tag:(NSInteger)tag {
    UILabel *l = [UILabel new];
    l.text = t; l.font = [UIFont systemFontOfSize:s weight:w]; l.textColor = c; l.tag = tag;
    [_card addSubview:l];
    return l;
}

- (CGFloat)heightForWidth:(CGFloat)w { return 262 + 14; }

- (void)layoutSubviews {
    [super layoutSubviews];
    CGFloat W = self.bounds.size.width - 32, H = 262;
    _card.frame = CGRectMake(16, 10, W, H);
    [_card viewWithTag:11].frame = _card.bounds;
    [[_card viewWithTag:11] setNeedsDisplay];
    _window.transform = CGAffineTransformIdentity;
    _window.frame = CGRectMake(W - 140, -34, 210, 140);
    for (CALayer *l in _window.layer.sublayers) if ([l.name isEqual:@"glass"]) l.frame = _window.bounds;
    _window.transform = CGAffineTransformMakeRotation(-9 * M_PI / 180);
    [_card viewWithTag:12].frame = CGRectMake(22, 22, 56, 56);
    [_card viewWithTag:13].frame = CGRectMake(22, 96, W - 44, 16);
    [_card viewWithTag:14].frame = CGRectMake(22, 116, W - 44, 38);
    [_card viewWithTag:15].frame = CGRectMake(22, 158, W - 44, 22);
    UILabel *chip = (UILabel *)[_card viewWithTag:16];
    [chip sizeToFit];
    chip.frame = CGRectMake(22, 192, chip.frame.size.width + 26, 30);
    [_card viewWithTag:17].frame = CGRectMake(22, 232, 140, 16);
}
@end
