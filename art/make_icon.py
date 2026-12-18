#!/usr/bin/env python3
"""Draws the SafariModernizer icon. Original artwork (MIT, like the rest of the project).
   usage: python3 make_icon.py   -> icon-1024.png, and the Settings icons in ../tweak/prefs/Resources"""
import math, os
import cairocffi as cairo

def squircle(ctx, x, y, w, h, n=5.0, steps=240):
    # superellipse, close to the iOS icon shape
    cx, cy, a, b = x + w / 2, y + h / 2, w / 2, h / 2
    for i in range(steps + 1):
        t = 2 * math.pi * i / steps
        c, s = math.cos(t), math.sin(t)
        px = cx + a * math.copysign(abs(c) ** (2 / n), c)
        py = cy + b * math.copysign(abs(s) ** (2 / n), s)
        (ctx.move_to if i == 0 else ctx.line_to)(px, py)
    ctx.close_path()

def rrect(ctx, x, y, w, h, r):
    ctx.new_sub_path()
    ctx.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    ctx.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    ctx.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    ctx.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    ctx.close_path()

def sparkle(ctx, cx, cy, r, pinch=0.16):
    # four-point star with concave sides
    pts = []
    for i in range(4):
        ang = i * math.pi / 2 - math.pi / 2
        pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    ctx.move_to(*pts[0])
    for i in range(4):
        nxt = pts[(i + 1) % 4]
        mid = (cx + (pts[i][0] + nxt[0] - 2 * cx) * pinch, cy + (pts[i][1] + nxt[1] - 2 * cy) * pinch)
        ctx.curve_to(mid[0], mid[1], mid[0], mid[1], *nxt)
    ctx.close_path()

def blob(c, x, y, r, rgb, a):
    g = cairo.RadialGradient(x, y, 0, x, y, r)
    g.add_color_stop_rgba(0, *rgb, a); g.add_color_stop_rgba(1, *rgb, 0)
    c.set_source(g); c.paint()

def draw(size, flat=False):
    S = size
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, S, S)
    c = cairo.Context(surf)
    c.scale(S / 1024.0, S / 1024.0)
    if flat: c.rectangle(0, 0, 1024, 1024)
    else: squircle(c, 0, 0, 1024, 1024)
    c.save(); c.clip_preserve()
    c.set_source_rgb(0.05, 0.06, 0.20); c.paint()            # deep indigo base
    blob(c, 150, 120, 720, (0.15, 0.45, 1.0), 0.95)          # blue
    blob(c, 900, 900, 760, (0.62, 0.26, 0.98), 0.90)         # violet
    blob(c, 120, 930, 520, (0.10, 0.80, 0.85), 0.55)         # cyan
    blob(c, 930, 90, 420, (0.95, 0.35, 0.75), 0.35)          # pink hint
    c.restore()

    # frosted-glass browser window (the hero), drawn larger
    c.save(); c.translate(512, 504); c.scale(1.16, 1.16); c.translate(-470, -510)
    wx, wy, ww, wh = 150, 250, 640, 520
    rrect(c, wx, wy + 30, ww, wh, 78); c.set_source_rgba(0.02, 0.03, 0.18, 0.40); c.fill()
    rrect(c, wx, wy, ww, wh, 78)
    gl = cairo.LinearGradient(0, wy, 0, wy + wh)
    gl.add_color_stop_rgba(0, 1, 1, 1, 0.30); gl.add_color_stop_rgba(1, 1, 1, 1, 0.12)
    c.set_source(gl); c.fill_preserve()
    c.set_source_rgba(1, 1, 1, 0.55); c.set_line_width(4); c.stroke()
    # top bar: three dots and an address pill
    for i in range(3):
        c.arc(wx + 62 + i * 46, wy + 62, 14, 0, 2 * math.pi); c.set_source_rgba(1, 1, 1, 0.85); c.fill()
    rrect(c, wx + 232, wy + 36, 360, 52, 26); c.set_source_rgba(1, 1, 1, 0.30); c.fill()
    c.set_source_rgba(1, 1, 1, 0.28); c.rectangle(wx + 30, wy + 118, ww - 60, 3); c.fill()
    # page content: a headline, two lines and two cards
    rrect(c, wx + 54, wy + 160, 300, 40, 20); c.set_source_rgba(1, 1, 1, 0.92); c.fill()
    rrect(c, wx + 54, wy + 226, 420, 26, 13); c.set_source_rgba(1, 1, 1, 0.50); c.fill()
    rrect(c, wx + 54, wy + 272, 340, 26, 13); c.set_source_rgba(1, 1, 1, 0.50); c.fill()
    for i, (r1, g1, b1, r2, g2, b2) in enumerate([(0.30, 0.78, 1.0, 0.20, 0.50, 1.0), (0.75, 0.50, 1.0, 0.55, 0.30, 0.98), (0.35, 0.95, 0.80, 0.15, 0.70, 0.95)]):
        x = wx + 54 + i * 190
        rrect(c, x, wy + 336, 168, 128, 30)
        g = cairo.LinearGradient(x, wy + 336, x + 168, wy + 464)
        g.add_color_stop_rgb(0, r1, g1, b1); g.add_color_stop_rgb(1, r2, g2, b2)
        c.set_source(g); c.fill()

    c.restore()
    # small plus badge on the window's corner
    bx, by, br = 880, 800, 98
    c.arc(bx + 4, by + 22, br, 0, 2 * math.pi); c.set_source_rgba(0.02, 0.03, 0.20, 0.42); c.fill()
    c.arc(bx, by, br + 10, 0, 2 * math.pi); c.set_source_rgba(1, 1, 1, 0.22); c.fill()
    c.arc(bx, by, br, 0, 2 * math.pi)
    bg = cairo.LinearGradient(bx - br, by - br, bx + br, by + br)
    bg.add_color_stop_rgb(0, 0.30, 0.98, 0.78); bg.add_color_stop_rgb(1, 0.10, 0.62, 0.98)
    c.set_source(bg); c.fill_preserve()
    c.set_source_rgba(1, 1, 1, 0.75); c.set_line_width(4); c.stroke()
    # glossy top edge
    c.save(); c.arc(bx, by, br - 3, 0, 2 * math.pi); c.clip()
    hg = cairo.LinearGradient(0, by - br, 0, by)
    hg.add_color_stop_rgba(0, 1, 1, 1, 0.38); hg.add_color_stop_rgba(1, 1, 1, 1, 0)
    c.rectangle(bx - br, by - br, 2 * br, br); c.set_source(hg); c.fill(); c.restore()
    # the plus
    t, L = 24, 54
    rrect(c, bx - L, by - t / 2, 2 * L, t, t / 2); c.set_source_rgb(1, 1, 1); c.fill()
    rrect(c, bx - t / 2, by - L, t, 2 * L, t / 2); c.set_source_rgb(1, 1, 1); c.fill()
    c.new_path()
    return surf

def save(surf, path, px=None):
    if px and px != surf.get_width():
        import io
        from PIL import Image
        surf.write_to_png('/tmp/_i.png')
        Image.open('/tmp/_i.png').resize((px, px), Image.LANCZOS).save(path)
    else:
        surf.write_to_png(path)

if __name__ == '__main__':
    here = os.path.dirname(os.path.abspath(__file__))
    res = os.path.join(here, '..', 'tweak', 'prefs', 'Resources')
    big = draw(1024)
    save(big, os.path.join(here, 'icon-1024.png'))
    save(draw(1024, flat=True), os.path.join(here, 'icon-1024-square.png'))
    # Settings icons (PreferenceLoader): 29pt at 1x/2x/3x, plus a 120px one for package managers
    for name, px in (('icon.png', 29), ('icon@2x.png', 58), ('icon@3x.png', 87)):
        save(draw(1024), os.path.join(res, name), px)
    save(big, os.path.join(here, 'icon-package-120.png'), 120)
    print('ok')
