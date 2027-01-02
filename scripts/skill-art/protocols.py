"""The nine protocols: one family of black cards in metal leaf, each showing its hand."""
from pieces import *

# ------------------------------------------------------------------ 高牌
def highcard(res, spp):
    """One ace out of the dark, the rest stay down."""
    reset(res, spp); k = deck()
    for i, (code, x, y, a) in enumerate((('D8', -.78, .00, 24), ('C5', .78, .00, -24), ('H3', -.46, .16, 13), ('CJ', .46, .16, -13))): pcard(k, code, 0, (x, y, -.60+.06*i), (0, 0, a), .80)
    pcard(k, 'SA', .55, (0, -.03, .20), (-9, 11, 3), 1.22, sweep=.34, rim='hot')
    g = gold(rough=.20); cr = crystal('crown', (.5, .12, .0), (1, .55, .10), (1, .85, .5), strength=2.0)
    lights(glow_=46, at=(0, 0, -.25))
    camera(size=2.34, look=(0, .0, 0), el=-4); return 'highcard'

# ------------------------------------------------------------------ 对子
def pair(res, spp):
    A, B = srgb('#f5d779'), srgb('#65e8e1')
    reset(res, spp)
    leaf = (1.0, 0.56, 0.155)
    rimlit = metal('rimlit', (1.0, 0.62, 0.22), (1, .92, .66), rough=0.20, wear=0.02, glow=(1.0, .46, .11), glow_strength=0.35)
    rimdark = metal('rimdark', (0.28, 0.18, 0.10), (.8, .6, .35), rough=0.3, wear=0.02)
    back = plastic('bk', (0.02, 0.016, 0.05), rough=.35)
    def one(code, lit, loc, rot, scale, rim):
        f = foil(f'f{code}{lit}', code, leaf if lit else (0.42, 0.30, 0.16), lit=lit, sweep={'SK': .36, 'HK': .30}.get(code))
        c = card_obj(f, back, 1.0, 1.4, 0.03, 0.10, rim)
        lp = rounded(1.0, 1.4, 0.10, 10)
        t = tube([(x, y, 0) for x, y in lp], 0.022 if lit else 0.014, mat=rim, cyclic=True, res=6)
        return group([c, t], loc=loc, rot=rot, scale=scale)
    d = math.radians
    one('D7', 0, (-0.80, 0.10, -0.42), (0, d(10), d(27)), 0.80, rimdark)
    one('C3', 0, (0.82, 0.12, -0.46), (0, d(-10), d(-27)), 0.80, rimdark)
    one('S9', 0, (0.02, 0.42, -0.50), (0, 0, d(1)), 0.80, rimdark)
    one('SK', 0.50, (-0.46, -0.06, 0.02), (d(-10), d(15), d(10)), 1.0, rimlit)
    one('HK', 0.40, (0.45, -0.14, 0.17), (d(-11), d(7), d(-9)), 1.0, rimlit)
    world()
    rig(srgb('#ffb13d'), srgb('#ff6a3a'), key=420, rim=1000, fill=160, card=300)
    point((0, -0.1, -0.22), leaf, 34, 0.1)
    area((-3.4, 2.2, 3.6), (-.4, .2, 0), size=2.2, size_y=.7, color=(1, .86, .62), power=260, name='sweep')
    camera(size=2.34, look=(0.0, 0.0, 0), el=-4)
    return 'pair'

# ------------------------------------------------------------------ 两对
def twopair(res, spp):
    reset(res, spp); k = deck()
    pcard(k, 'H5', 0, (0, .46, -.50), (0, 0, 2), .76)
    pcard(k, 'SJ', .42, (-.84, .06, -.08), (-8, 16, 19), .86, sweep=.36); pcard(k, 'DJ', .36, (-.38, -.04, .08), (-9, 12, 8), .86, sweep=.30)
    pcard(k, 'H8', .36, (.28, -.10, .22), (-9, 4, -5), .86, sweep=.34); pcard(k, 'C8', .42, (.76, -.02, .36), (-8, -2, -17), .86, sweep=.28)
    lights(); camera(size=2.40, look=(0, .0, 0), el=-4); return 'twopair'

# ------------------------------------------------------------------ 三条
def trips(res, spp):
    reset(res, spp); k = deck()
    pcard(k, 'C4', 0, (-.84, .16, -.55), (0, 8, 31), .76); pcard(k, 'DJ', 0, (.84, .16, -.58), (0, -8, -31), .76)
    pcard(k, 'SQ', .42, (-.55, -.02, -.06), (-9, 15, 14), .95, sweep=.34); pcard(k, 'HQ', .44, (-.03, .02, .12), (-9, 9, 1), .95, sweep=.34); pcard(k, 'CQ', .48, (.50, -.04, .30), (-10, 4, -12), .96, sweep=.34, rim='hot')
    lights(glow_=40); camera(size=2.36, look=(0, .0, 0), el=-4); return 'trips'

# ------------------------------------------------------------------ 顺子
def straight(res, spp):
    """Five in a row, climbing."""
    reset(res, spp); k = deck(); codes = ('H5', 'S6', 'D7', 'C8', 'S9')
    for i, c in enumerate(codes):
        u = i/4; pcard(k, c, .30+.20*u, (-.86+1.72*u, -.34+.62*u, -.10+.13*i), (-8, 16-10*u, 12-10*u), .68, sweep=.34-.02*i, rim='hot' if i == 4 else 'lit')
    cr = along('ar', [(0, (.35, .08, 0), .1), (.5, (1, .42, .06), .8), (1, (1, .80, .40), 2.2)], 1.6, 'X', 0, 2.3)
    dk = iron('dk', .05, .28, edge=(.9, .7, .45))
    o = faceted(arrow2d(2.20, .055, .34, .20), dk, cr, cut=.050, rim=.022, lift=.04, plate=.10)
    group(o, loc=(-.80, -.94, .62), rot=(D(-4), D(4), D(20.5)), scale=.92)
    lights(glow_=30, at=(.3, .1, -.3)); camera(size=2.44, look=(0, -.07, 0), el=-4); return 'straight'

# ------------------------------------------------------------------ 同花
def flush(res, spp):
    """Five of one suit, the suit itself struck in gold."""
    reset(res, spp); k = deck(); codes = ('H2', 'H6', 'H9', 'HJ', 'HK')
    for i, c in enumerate(codes):
        a = 46-23*i; r = D(a+90); pcard(k, c, .28, (1.02*math.cos(r), -1.05+1.12*math.sin(r), -.34+.05*i), (-6, 6, a), .78, sweep=(.05, .24, .30, .30, .30)[i])
    g = gold(rough=.20, wear=.018, bright=1.05); ru = crystal('ru', (.10, 0, .01), (.80, .02, .06), (1, .22, .16), strength=1.5, rough=.04, power=1.4)
    parts = [extrude(suit('H', 1.10, 24), depth=.20, bevel=.050, segs=4, mat=g, smooth=40), dome(suit('H', 1.0, 9)[0], [.94, .78, .50], [.10, .195, .255], ru, 'gem', (0, .04), 12)]
    group(parts, loc=(0, -.46, .40), rot=(D(-8), D(10), 0), scale=.94)
    lights(glow_=34, at=(0, -.2, .05)); camera(size=2.42, look=(0, -.06, 0), el=-4); return 'flush'

# ------------------------------------------------------------------ 葫芦
def fullhouse(res, spp):
    """Three over two."""
    reset(res, spp); k = deck()
    pcard(k, 'S9', .30, (.36, .30, -.42), (-4, 6, -9), .82, sweep=.30); pcard(k, 'D9', .30, (.84, .15, -.34), (-4, -2, -22), .82, sweep=.26)
    pcard(k, 'CA', .42, (-.80, -.05, -.08), (-9, 16, 21), .90, sweep=.34); pcard(k, 'DA', .44, (-.38, -.16, .10), (-9, 13, 9), .90, sweep=.34); pcard(k, 'SA', .50, (.10, -.22, .28), (-10, 9, -3), .92, sweep=.36, rim='hot')
    lights(glow_=36); camera(size=2.44, look=(0, -.03, 0), el=-4); return 'fullhouse'

# ------------------------------------------------------------------ 四条
def quads(res, spp):
    """All four, square to the viewer."""
    reset(res, spp); k = deck()
    for i, (c, x, y) in enumerate((('ST', -.41, .56), ('HT', .41, .56), ('DT', -.41, -.48), ('CT', .41, -.48))):
        pcard(k, c, (.46, .46, .46, .26)[i], (x, y+.06, .06*(i % 2)), (-6+(-8 if y < 0 else 4), 9 if x < 0 else (-5 if y > 0 else 6), 2 if x*y < 0 else -2), .68, sweep=(.34, .31, .28, .12)[i], rim='hot' if i == 0 else 'lit')
    lights(glow_=60, at=(0, .10, -.10)); camera(size=2.40, look=(0, 0, 0), el=-4); return 'quads'

# ------------------------------------------------------------------ 同花顺
def straightflush(res, spp):
    """The royal fan, a star at its root."""
    reset(res, spp); k = deck(); codes = ('ST', 'SJ', 'SQ', 'SK', 'SA')
    for i, c in enumerate(codes):
        a = 44-22*i; r = D(a+90); pcard(k, c, .44+.05*(i == 4), (1.05*math.cos(r), -1.02+1.16*math.sin(r), -.20+.07*i), (-7, 7, a), .84, sweep=(.02, .24, .34, .34, .34)[i], rim='hot')
    g = metal('gs', (1.0, .58, .18), (1, .93, .68), rough=.20, wear=.02, glow=(1.0, .46, .10), glow_strength=.42); hot = crystal('hot', (.6, .16, .0), (1, .60, .16), (1, .92, .70), strength=2.4, rough=.08)
    group([star_mesh(5, .46, .20, .17, g), star_mesh(5, .24, .105, .24, hot)], loc=(0, -.56, .46), rot=(D(-8), D(10), D(4)))
    lights(rim=1300, sweep=130, glow_=40, at=(0, -.2, .0)); camera(size=2.44, look=(0, -.04, 0), el=-4); return 'straightflush'
