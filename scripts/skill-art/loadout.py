"""The 25 skills of the loadout, one function each. It builds the object and its light; the finish is in finals.py."""
from pieces import *

ACCENT, SECOND = srgb('#ff2d5d'), srgb('#d442ff')     # blood

# ------------------------------------------------------------------ 警觉
def alert(res, spp):
    A, B = srgb('#72f5e3'), srgb('#f1d777')
    reset(res, spp)
    g = gold(rough=.22, wear=.02, dirt=.16); dk = iron('dk', .05, .3, edge=(.6, .7, .7))
    hot = crystal('hot', mix(A, (0, 0, .2), .6), A, mix(A, WHITE, .75), strength=5.5); em = crystal('em', mix(A, (0, 0, .2), .7), mix(A, (0, .1, .3), .3), A, strength=2.0)
    prof = [(0, .66), (.10, .655), (.235, .60), (.325, .48), (.365, .30), (.385, .08), (.415, -.12), (.485, -.31), (.60, -.44), (.665, -.515), (.665, -.565), (.615, -.585), (.54, -.51), (.43, -.36), (.36, -.18), (.33, .08), (.30, .30), (.18, .48), (0, .52)]
    P = [lathe(prof, 112, mat=g, name='bell', smooth=34)]
    for y, r, w in ((-.335, .512, .020), (-.275, .480, .010), (.335, .372, .016), (.40, .350, .009)):
        P.append(tube([(r*math.cos(t), y, r*math.sin(t)) for t in np.linspace(0, 6.2832, 96, endpoint=False)], w, mat=g, cyclic=True, res=5))
    P.append(tube([(.115*math.cos(t), .755+.115*math.sin(t), 0) for t in np.linspace(0, 6.2832, 48, endpoint=False)], .040, mat=g, cyclic=True, res=8))
    o = inflate(suit('S', .50, 18), .050, .060, em, .018, back=1.0)
    for v in o.data.vertices: v.co.z += .410-.95*v.co.x**2-.10*v.co.y
    o.location = (0, .035, 0); P.append(o)
    P.append(tube([(0, .3, 0), (.10, -.60, 0)], .030, mat=dk, res=6)); P.append(sphere(.135, (.115, -.665, 0), hot, 40, 20))
    group(P, rot=(0, 0, D(13)), loc=(.02, -.02, 0), scale=1.02)
    wv = glow('wv', mix(A, WHITE, .15), 4.2); wv2 = glow('wv2', A, 2.2)
    waves((0, .05), (.90, 1.08, 1.26), .62, [wv, wv2, wv2], w=.022)
    world()
    rig(A, B, key=420, rim=1100, fill=160, card=420)
    point((.10, -.72, .30), A, 10, .1)
    camera(size=2.34, look=(0, .03, 0), el=10)
    return 'alert'

# ------------------------------------------------------------------ 深呼吸
def breath(res, spp):
    A, B = srgb('#55f4db'), srgb('#42bfff')
    reset(res, spp)
    stone = metal('stone', (.030, .060, .075), (.35, .80, .82), rough=.42, wear=.03, gain=3, dirt=.22, scratch=.06)
    F = []
    F += [('e', (0, .655, -.020), (.124, .128, .142)), ('e', (0, .575, .030), (.090, .100, .100)), ('e', (0, .520, .052), (.056, .050, .060)), ('e', (0, .800, -.060), (.052, .044, .052)),
          ('e', (-.120, .600, -.016), (.015, .034, .022)), ('e', (.120, .600, -.016), (.015, .034, .022)), ('c', (0, .33, -.03), (0, .50, -.02), .080, .062),
          ('c', (-.24, .330, -.02), (0, .400, -.03), .066, .060), ('c', (.24, .330, -.02), (0, .400, -.03), .066, .060),
          ('c', (-.25, .325, -.01), (.25, .325, -.01), .082, .082), ('e', (-.11, .235, .035), (.155, .125, .125)), ('e', (.11, .235, .035), (.155, .125, .125)), ('e', (0, .19, -.02), (.255, .20, .13)),
          ('e', (0, .0, .0), (.190, .22, .125)), ('e', (0, -.22, .0), (.245, .14, .17))]
    for s in (-1, 1):
        F += [('e', (s*.300, .305, 0), (.118, .108, .112)), ('c', (s*.315, .28, 0), (s*.435, .02, .05), .092, .070), ('c', (s*.435, .02, .05), (s*.515, -.215, .27), .072, .046), ('e', (s*.52, -.245, .31), (.062, .038, .080)),
              ('c', (s*.15, -.27, .03), (s*.62, -.33, .24), .140, .108), ('c', (s*.62, -.34, .25), (-s*.06, -.43, .42), .098, .066), ('e', (-s*.17, -.43, .46), (.12, .050, .060))]
    fig = body_mesh(F, mat=stone); fig.location = (0, -.14, 0); fig.scale = (1.17, 1.17, 1.17)
    core = crystal('core', B, A, WHITE, strength=7); sphere(.060, (0, .155, .155), core, 24, 12)
    halo = glow('halo', mix(A, WHITE, .25), 3.0)
    tube([(.56*math.cos(t), .40+.56*math.sin(t), -.45) for t in np.linspace(0, 2*math.pi, 160, endpoint=False)], .0085, mat=halo, cyclic=True, res=4)
    tube([(.64*math.cos(t), .40+.64*math.sin(t), -.46) for t in np.linspace(math.radians(-25), math.radians(205), 120)], .004, mat=halo, res=3)
    for t in np.linspace(math.radians(-20), math.radians(200), 23):
        tube([(.67*math.cos(t), .40+.67*math.sin(t), -.46), (.705*math.cos(t), .40+.705*math.sin(t), -.46)], .006, mat=halo, res=2)
    # the breath itself: silk drawn around the body, in at the left, out at the right
    thin = additive('thin', A, .42); thin2 = additive('thin2', B, .50); hot = additive('hot', mix(A, WHITE, .5), .62)
    rng = np.random.default_rng(8)
    def swirl(a0, a1, y0, y1, r0, r1, wide, count, tilt=.0):
        for s in range(count):
            q = (rng.random()-.5)*2; w = wide*q; lo, hi = rng.random()*.22, 1-rng.random()*.22; n = 110; seg = []
            j = rng.random()*6.28
            for i in range(n):
                u = lo+(hi-lo)*i/(n-1); a = a0+(a1-a0)*u; r = r0+(r1-r0)*u+w*.55*math.sin(math.pi*u)
                y = y0+(y1-y0)*u+w*math.sin(math.pi*u)*.9+.018*math.sin(7*u+j)+tilt*math.cos(a)
                seg.append((r*math.cos(a), y, r*.62*math.sin(a)+.05))
            tube(seg, .005+.0075*rng.random()**2, mat=(thin, thin2, thin, hot)[s % 4], radii=[max(.04, math.sin(math.pi*i/(n-1))**.8) for i in range(n)], res=2)
    R = math.radians
    swirl(R(200), R(385), -.62, -.36, .98, .92, .10, 34, .06)
    swirl(R(150), R(372), -.44, .06, 1.04, .70, .075, 26, .05)
    swirl(R(215), R(330), -.84, -.72, .95, .88, .06, 14)
    world()
    rig(A, B, key=300, rim=1700, fill=140, card=260, keycol=(.72, 1.0, .96))
    area((0, 1.6, -3.0), (0, .2, 0), size=2.2, color=A, power=620, name='back')
    point((0, .15, .46), A, 5, .08)
    camera(size=2.20, look=(0.0, -.03, 0), el=-7)
    return 'breath'

# ------------------------------------------------------------------ 试探
def probe(res, spp):
    A, B = srgb('#e7c965'), srgb('#4ce5dd')
    reset(res, spp)
    g = gold(rough=.22); dk = iron('dk', .050, .28, edge=(.75, .70, .55)); body, ins = std_chip(A)
    group(chip(body, ins, g, g, T=.34), loc=(0, 0, -.30), rot=(D(-20), D(20), D(10)), scale=.66)
    ln = glow('ln', mix(B, WHITE, .25), 7); dot = glow('dot', mix(B, WHITE, .5), 16); th = glow('th', B, 2.6)
    R = .93
    lathe([(R-.065, -.07), (R+.055, -.07), (R+.075, 0), (R+.055, .07), (R-.065, .07), (R-.065, -.07)], 160, mat=dk, name='ring', axis='Z', smooth=25, close=False).location = (0, 0, .30)
    for r, w, m_ in ((R+.062, .016, g), (R-.066, .016, g), (.66, .0075, th)):
        tube([(r*math.cos(t), r*math.sin(t), .345) for t in np.linspace(0, 6.2832, 160, endpoint=False)], w, mat=m_, cyclic=True, res=5)
    for i in range(48):
        if i % 12 == 0: continue
        a = 2*math.pi*i/48; L = .055 if i % 3 else .085; box((L, .012, .03), ((R-.0)*math.cos(a), (R-.0)*math.sin(a), .37), .003, 1, g, rot=(0, 0, a))
    for k in range(4):
        a = k*math.pi/2; ca, sa = math.cos(a), math.sin(a)
        sh = [(1.17, -.070), (.72, -.040), (.60, 0), (.72, .040), (1.17, .070)]
        extrude([[(x*ca-y*sa, x*sa+y*ca) for x, y in sh]], depth=.13, bevel=.022, segs=2, mat=g, z=.34, name='prong')
        tube([(.58*ca, .58*sa, .36), (.155*ca, .155*sa, .36)], .0125, mat=ln, res=4, radii=[1, .55])
    sphere(.042, (0, 0, .36), dot, 24, 12)
    world()
    rig(A, B, key=420, rim=1000, fill=150, card=420)
    point((0, 0, .55), B, 3.4, .05)
    camera(size=2.46, look=(0, 0, 0), el=-5, az=-9)
    return 'probe'

# ------------------------------------------------------------------ 撤退
def retreat(res, spp):
    A, B = srgb('#55e8d4'), srgb('#8f87ff')
    reset(res, spp)
    st = steel('st', .22, .28, wear=.024); dk = iron('dk', .055, .28, edge=(.55, .75, .78)); g = gold(rough=.24)
    cr = crystal('cr', mix(A, (0, 0, .30), .80), mix(A, (0, .25, .45), .45), mix(A, (0, 1, .7), .20), strength=1.15, rough=.05, power=1.7)
    # the light behind the door
    m, n = material('way'); tc = n('ShaderNodeTexCoord'); sp = n('ShaderNodeSeparateXYZ', {0: tc.outputs['Object']})
    q = n.math('ADD', n.math('POWER', n.math('DIVIDE', sp.outputs['X'], .46), 2.0), n.math('POWER', n.math('DIVIDE', sp.outputs['Y'], .84), 2.0))
    nz = n('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': 2.2, 'Detail': 5.0, 'Distortion': 1.4})
    f = n.math('SUBTRACT', n.math('ADD', 1.0, n.math('MULTIPLY', n.math('SUBTRACT', nz.outputs[0], .5), .8)), q, clamp=True)
    way = finish(m, n, n('ShaderNodeEmission', {'Color': n.ramp(f, [(0, mix(A, (0, .05, .25), .6)), (.5, A), (1, mix(A, WHITE, .8))]), 'Strength': n.ramp(f, [(0, .35), (.5, .8), (1, 1.0)])}))
    way.node_tree.nodes['Emission'].inputs['Strength'].default_value = 3
    X = -.26
    G = []
    G.append(extrude([rounded(1.24, 1.92, .10, 8), rounded(.90, 1.58, .05, 6)[::-1]], depth=.34, bevel=.035, segs=3, mat=st, name='frame'))
    G.append(tube([(x, y, .175) for x, y in rounded(.98, 1.66, .07, 8)], .014, mat=glow('ln', A, 5), cyclic=True, res=4))
    G.append(box((.90, 1.58, .01), (0, 0, -.06), 0, 1, way))
    for x in (-.535, .535):
        for y in (-.72, -.24, .24, .72): G.append(sphere(.034, (x, y, .17), g, 20, 10, scale=(1, 1, .7)))
    # the leaf, thrown open toward us
    leaf = [box((.88, 1.56, .07), (.44, 0, 0), .02, 2, dk), box((.62, .56, .03), (.44, .38, .045), .02, 2, st), box((.62, .56, .03), (.44, -.38, .045), .02, 2, st), sphere(.05, (.80, 0, .085), g, 24, 12)]
    h = group(leaf, loc=(-.45, 0, .12), rot=(0, D(-118), 0)); G.append(h)
    group(G, loc=(X, 0, -.25), rot=(0, D(14), 0))
    o = faceted(arrow2d(1.22, .125, .48, .34), dk, cr, cut=.098, rim=.040, lift=.05)
    group(o, loc=(-.30, -.05, .52), rot=(D(-4), D(-16), D(5)), scale=1.06)
    add, add2 = additive('a', A, .7), additive('b', B, .7)
    rng = np.random.default_rng(2)
    for i in range(34):
        y0 = rng.normal()*.20; x0 = -.95+.5*rng.random(); L = .5+.7*rng.random()
        z0 = .30+.25*rng.random(); tube([(x0+L*u, y0-.08+.085*(x0+L*u), z0) for u in np.linspace(0, 1, 8)], .004+.006*rng.random(), mat=(add, add, add2)[i % 3], radii=[max(.05, math.sin(math.pi*u)) for u in np.linspace(0, 1, 8)], res=2)
    world()
    rig(A, B, key=420, rim=1100, fill=170, card=360)
    point((X+.1, 0, .25), A, 22, .25)
    camera(size=2.34, look=(.06, 0, 0), el=-5)
    return 'retreat'

# ------------------------------------------------------------------ 贷款
def loan(res, spp):
    A, B = srgb('#f3ca68'), srgb('#49e5d0')
    reset(res, spp)
    g = gold(rough=.22); body, ins = std_chip(B, strength=1.3)
    pa = image_mat('pa', os.path.join(HERE, 'tex', 'contract.png'), rough=.62, coat=0, darken=.74); bk = plastic('pb', (.55, .46, .30), rough=.7, coat=0)
    W_, H_ = 1.16, 1.56
    def fn(u, v):
        x, y = (u-.5)*W_, (v-.5)*H_; z = .05*math.sin(u*3.1+.4)
        if v > .90: a = (v-.90)/.10*4.4; r = .050; y = (.90-.5)*H_+r*math.sin(a); z += r*(1-math.cos(a))
        if v < .09: a = (.09-v)/.09*3.6; r = .045; y = (.09-.5)*H_-r*math.sin(a); z += r*(1-math.cos(a))
        return (x, y, z)
    P = [sheet_mesh(W_, H_, pa, fn, back=bk)]
    wax = plastic('wax', (.42, .012, .030), rough=.30, coat=.8, edge=(1, .35, .3), bump=.12)
    blob = [((.175+.020*math.sin(5*t)+.012*math.sin(9*t+1))*math.cos(t), (.175+.020*math.sin(5*t)+.012*math.sin(9*t+1))*math.sin(t)) for t in np.linspace(0, 6.2832, 60, endpoint=False)]
    s = [extrude([blob], depth=.08, bevel=.034, segs=4, mat=wax), lathe([(.115, 0), (.135, .012), (.115, .022), (.10, .0)], 48, mat=wax, axis='Z'), extrude(suit('S', .155), depth=.05, bevel=.014, segs=2, mat=wax, z=.045)]
    s[1].location.z = .035
    P.append(group(s, loc=(-.33, -.48, .085), rot=(0, 0, D(-8))))
    group(P, loc=(-.20, .10, -.20), rot=(D(-6), D(16), D(9)))
    plus = [[(-.062, .235), (-.062, .062), (-.235, .062), (-.235, -.062), (-.062, -.062), (-.062, -.235), (.062, -.235), (.062, -.062), (.235, -.062), (.235, .062), (.062, .062), (.062, .235)][::-1]]
    group(coin(.50, .15, g, emblem=[plus]), loc=(.50, -.34, .50), rot=(D(-12), D(-20), D(-6)), scale=1.02)
    for i in range(4): group(chip(body, ins, g, g, T=.34), loc=(.30+.02*(-1)**i, -.99+.118*i-.02, .02), rot=(D(-78), .5*i, 0), scale=.34)
    world()
    rig(A, B, key=430, rim=1000, fill=150, card=360)
    camera(size=2.36, look=(.04, -.07, 0), el=-6)
    return 'loan'

# ------------------------------------------------------------------ 回收利用
def recycle(res, spp):
    A, B = srgb('#70f1c4'), srgb('#f4bd5e')
    reset(res, spp)
    dk = iron('dk', .055, .28, edge=(.55, .85, .75)); g = gold(rough=.24)
    cr = crystal('cr', mix(A, (0, .1, .2), .8), mix(A, (0, .25, .15), .45), mix(A, (0, 1, .5), .15), strength=1.25, rough=.05, power=1.5)
    am = crystal('am', mix(B, (.5, .08, 0), .75), mix(B, (1, .32, 0), .45), mix(B, (1, .75, .25), .5), strength=1.9, rough=.05, power=1.3)
    P = []
    for k in range(2):
        a0 = D(172)+k*math.pi; o = arc_arrow(.80, .118, a0, a0-D(152), head=.52, hw=2.35)
        P += faceted(o, dk, cr, cut=.092, rim=.036, lift=.05)
    group(P, rot=(D(-16), D(16), 0), scale=1.04)
    Z_ = [(.17, .62), (-.36, -.08), (-.06, -.08), (-.17, -.62), (.36, .10), (.06, .10)]
    group(faceted(Z_, g, am, cut=.070, rim=.030, lift=.07), loc=(0, 0, .12), rot=(D(-8), D(12), D(-4)), scale=.92)
    a1, a2 = additive('a1', A, .6), additive('a2', B, .6); rng = np.random.default_rng(3); M = Euler((D(-16), D(16), 0)).to_matrix()
    for k in range(2):
        for i in range(26):
            r_ = .985+.16*rng.random()**1.6; b0 = D(176)+k*math.pi-rng.random()*D(40); L = D(50+80*rng.random()); z_ = .02+.10*rng.random()
            tube([M @ Vector((r_*math.cos(b0-L*u), r_*math.sin(b0-L*u), z_)) for u in np.linspace(0, 1, 40)], .0035+.006*rng.random(), mat=(a1, a1, a2)[i % 3], radii=[max(.04, math.sin(math.pi*u)) for u in np.linspace(0, 1, 40)], res=2)
    world()
    rig(A, B, key=420, rim=1100, fill=150, card=420)
    point((0, 0, .7), B, 8, .1)
    camera(size=2.40, look=(0, 0, 0), el=-3)
    return 'recycle'

# ------------------------------------------------------------------ 绝境
def desperation(res, spp):
    A, B = srgb('#ff456b'), srgb('#ffd46c')
    reset(res, spp)
    g = gold(rough=.25); body, ins = std_chip(A, strength=1.6)
    group(chip(body, ins, g, g, T=.34), loc=(0, -.76, .05), rot=(D(-62), 0, D(0)), scale=.74)
    y0 = -.70
    f1 = fire_mat('f1', srgb('#ff6a24'), srgb('#ff2340'), srgb('#a80a34'), 1.9, 1.75); f2 = fire_mat('f2', srgb('#ffb03a'), srgb('#ff6a1c'), srgb('#f0322a'), 2.5, 1.15); f3 = fire_mat('f3', srgb('#fff0b0'), srgb('#ffc83e'), srgb('#ff8a20'), 3.4, .75)
    F = {'a': "M55 0C58 24 84 42 90 76C95 106 74 126 50 127C24 127 6 108 9 80C11 64 20 55 23 41C31 47 36 55 37 66C49 52 58 28 55 0Z",
         'b': "M50 46C53 62 72 74 74 96C75 114 64 125 49 125C34 125 23 114 25 97C26 88 31 82 33 74C39 79 42 84 43 91C49 82 53 64 50 46Z",
         'c': "M49 82C51 91 61 97 61 109C61 118 56 124 49 124C42 124 36 118 37 109C38 101 46 94 49 82Z",
         'd': "M0 0C4 9 11 13 11 22C11 29 6 33 0 33C-6 33 -10 28 -9 22C-8 14 -2 10 0 0Z"}
    def fire(k, mat, sc, loc, puff, reach, c=(50, 127), rot=0.0, step=.035):
        o = inflate(loops(F[k], n=16, scale=sc, center=c), puff, reach, mat, step); o.location = loc; o.rotation_euler = (0, 0, rot); return o
    S = 1.80/127
    fire('a', f1, S, (0, y0, -.02), .20, .30); fire('b', f2, S, (.0, y0+.03, .14), .15, .20); fire('c', f3, S, (.0, y0+.05, .26), .11, .13)
    f4 = fire_mat('f4', srgb('#ffb43c'), srgb('#ff5a22'), srgb('#f0243a'), 2.6, .26)
    for x, y, sc, r_ in ((-.57, .44, .0092, 14), (.60, .72, .0076, -16), (-.27, 1.00, .0052, -8)):
        fire('d', f4, sc, (x, y, .10), .050, .085, (0, 33), D(r_), .016)
    world(horizon=(.13, .07, .10))
    rig(A, srgb('#ff7a2e'), key=330, rim=1000, fill=110, card=300)
    point((0, -.45, .55), srgb('#ff8a3a'), 26, .15)
    camera(size=2.36, look=(0, .03, 0), el=-7)
    return 'desperation'

# ------------------------------------------------------------------ 血战
def blade(L=2.02, W=0.175, T=0.088, mat=None, edgemat=None, n=40):
    """Leaf blade with a fuller. Two materials: body and ground edge."""
    def half(t):
        base = W*(1.0-0.16*math.sin(min(t/0.55, 1)*math.pi)+0.10*math.exp(-((t-0.72)/0.13)**2))
        if t > 0.76: base *= max(0.0, 1-((t-0.76)/0.24)**1.55)
        return base
    vs, fs, mi = [], [], []
    for i in range(n+1):
        t = i/n; t = t if t < .76 else .76+(t-.76)
        w, y = half(t), t*L
        th = T*(1-0.35*t)*min(1, w/(W*0.55)+0.02)
        inner = w*0.66
        rid = w*0.05
        vs += [(-w, y, 0), (-inner, y, th*0.50), (-rid, y, th), (rid, y, th), (inner, y, th*0.50), (w, y, 0),
               (inner, y, -th*0.5), (rid, y, -th), (-rid, y, -th), (-inner, y, -th*0.5)]
    k = 10
    for i in range(n):
        for q in range(k):
            a, b = i*k+q, i*k+(q+1) % k
            fs.append((a, b, b+k, a+k)); mi.append(1 if q in (0, 4, 5, 9) else 0)
    fs.append(tuple(range(k))); mi.append(0)
    me = bpy.data.meshes.new('blade'); me.from_pydata(vs, [], fs); me.update()
    for p, m in zip(me.polygons, mi): p.material_index = m
    at = me.attributes.new('glow', 'FLOAT', 'POINT')
    at.data.foreach_set('value', [1.0 if (i % k) in (0, 5) else 0.0 for i in range(len(vs))])
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    return link(me, 'blade', [mat, edgemat], 22)

def edge_steel(name, accent, strength):
    m, n = material(name)
    at = n('ShaderNodeAttribute'); at.attribute_name = 'glow'
    tc = n('ShaderNodeTexCoord')
    nz = n('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': 7.0, 'Detail': 5.0, 'Roughness': 0.6})
    g = n.math('POWER', at.outputs['Fac'], 2.6)
    sep = n('ShaderNodeSeparateXYZ', {0: tc.outputs['Object']})
    near = n.math('ABSOLUTE', n.math('SUBTRACT', sep.outputs['Y'], 0.82))
    g = n.math('MULTIPLY', g, n.ramp(near, [(0.0, 1.0), (0.45, 0.55), (1.0, 0.10)]))
    g = n.math('MULTIPLY', g, n.ramp(nz.outputs[0], [(0.32, 0.35), (0.62, 1.2)]))
    col = n.ramp(g, [(0, mix(accent, (0, 0, 0), .3)), (0.55, accent), (1.0, mix(accent, WHITE, .55))])
    p = n('ShaderNodeBsdfPrincipled', {'Base Color': (0.62, 0.60, 0.68), 'Metallic': 1.0, 'Roughness': 0.20, 'Emission Color': col, 'Emission Strength': n.math('MULTIPLY', g, strength)})
    return finish(m, n, p)

def sword(body, edge, gold, leather, gem):
    parts = [blade(mat=body, edgemat=edge)]
    # guard: two short horns sweeping toward the blade, heavier at the ends
    up, dn = [], []
    for i in range(31):
        u = i/30; x = 0.04+0.43*u; c = 0.16*u**2.0
        h = 0.066+0.040*math.exp(-((u-0.80)/0.13)**2)-0.100*max(0, (u-0.86)/0.14)**1.4
        h = max(h, 0.004)
        up.append((x, c+h*0.9)); dn.append((x, c-h))
    right = [(0, 0.09)]+up+dn[::-1]+[(0, -0.09)]
    left = [(-x, y) for x, y in right[::-1]][1:-1]
    parts.append(extrude([right+left], depth=0.19, bevel=0.034, segs=3, mat=gold, name='guard', z=0))
    parts.append(extrude([[(0, 0.17), (0.10, 0), (0, -0.17), (-0.10, 0)]], depth=0.24, bevel=0.03, segs=2, mat=gold, name='boss'))
    parts.append(extrude([[(0, 0.095), (0.055, 0), (0, -0.095), (-0.055, 0)]], depth=0.05, bevel=0.02, segs=2, mat=gem, name='gem', z=0.125))
    prof = [(0.0, -0.10)]+[(0.058+0.012*math.sin(math.pi*i/20), -0.10-0.52*i/20) for i in range(21)]+[(0.0, -0.62)]
    parts.append(lathe(prof, 40, mat=leather, name='grip'))
    for i in range(7):
        y = -0.155-0.068*i
        ring = [(0.072*math.cos(a), y+0.016*math.sin(a), 0.072*math.sin(a)) for a in np.linspace(0, 2*math.pi, 40, endpoint=False)]
        parts.append(tube(ring, 0.0125, mat=gold if i in (0, 6) else leather, cyclic=True, res=4))
    parts.append(lathe([(0, -0.60), (0.075, -0.615), (0.10, -0.66), (0.062, -0.715), (0, -0.72)], 8, mat=gold, name='pommel', smooth=10))
    p = sphere(0.062, (0, -0.755, 0), gem, 10, 6); shade(p, 1); parts.append(p)
    return parts

def blood(res=512, spp=96):
    reset(res, spp)
    body = metal('steel', (0.20, 0.205, 0.25), (0.95, 0.93, 1.0), rough=0.30, wear=0.018, gain=7, dirt=0.12, scratch=0.10, scale=1.5)
    edge = edge_steel('edge', ACCENT, 7.0)
    gold = metal('gold', (0.78, 0.43, 0.13), (1.0, 0.86, 0.52), rough=0.30, wear=0.022, gain=7, dirt=0.13, scale=1.4)
    leather = plastic('leather', (0.16, 0.018, 0.03), rough=0.5, coat=0.15, edge=(0.5, 0.10, 0.12), bump=0.25)
    gem = crystal('gem', mix(ACCENT, (0, 0, 0), .75), ACCENT, mix(ACCENT, WHITE, .6), strength=1.5)
    a = group(sword(body, edge, gold, leather, gem), loc=(-0.56, -0.60, 0.11), rot=(0.02, 0.16, math.radians(-43)), scale=0.93)
    b = group(sword(body, edge, gold, leather, gem), loc=(0.56, -0.60, -0.10), rot=(-0.02, -0.16, math.radians(43)), scale=0.93)
    world()
    rig(ACCENT, SECOND, key=300, rim=900, fill=130)
    point((0.0, 0.02, 0.42), mix(ACCENT, WHITE, .35), 16, 0.10)
    camera(size=2.42, look=(0, 0.02, 0), el=-3)
    return 'blood'

# ------------------------------------------------------------------ 防守
def defense(res, spp):
    A, B = srgb('#59e6ff'), srgb('#7d8cff')
    reset(res, spp)
    st = steel('st', .42, .27, wear=.022); g = gold(rough=.22)
    dk = metal('dk', (.050, .105, .19), (.55, .80, 1.0), rough=.30, wear=.018, gain=6, dirt=.16, scratch=.09, scale=1.4)
    core = crystal('core', (.0, .02, .14), (.004, .16, .62), (.10, .72, 1.0), strength=1.55, rough=.04, power=1.7)
    ln = glow('ln', A, 4.0)
    o = heater(); cy = -.02; S = .858
    dome(o, [1, 1.0, .955, .865, .84], [-.14, .05, .145, .145, .03], st, 'rim', (0, cy), 22)
    # the face: a roof, highest along the middle
    face = [(x*S, cy+(y-cy)*S) for x, y in o]
    ob = inflate([face], .01, .05, dk, .050, smooth=24, name='face'); right = sorted([(y, x) for x, y in face if x >= 0]); ys, xs = [q[0] for q in right], [q[1] for q in right]
    top = max(ys); n_ = len(ob.data.vertices)
    for v in ob.data.vertices:
        w = max(.02, float(np.interp(v.co.y, ys, xs))); k = max(0, 1-abs(v.co.x)/w); edge = min(1, max(0, (top-v.co.y)/.16)); v.co.z = (.045+(.255-.11*(v.co.y/.95)**2)*min(k, .15+.85*edge)) if v.index < n_//2 else -.05
    ob.data.update()
    tube([(x*.842, cy+(y-cy)*.842, .075) for x, y in o], .0115, mat=ln, cyclic=True, res=4)
    # stone and setting; both stay whole where the stem is thin
    b = inflate(suit('S', 1.06, 20), .10, .055, g, .030, smooth=60); b.location = (0, 0, .255)
    k = inflate(suit('S', .90, 20), .165, .22, core, .028, smooth=60, p=.62); k.location = (0, .0, .315)
    for i in (2, 9, 17, len(o)-17, len(o)-9, len(o)-2):
        x_, y_ = o[i]; sphere(.040, (x_*.91, cy+(y_-cy)*.91, .135), g, 24, 12, scale=(1, 1, .7))
    world()
    rig(A, B, key=520, rim=1400, fill=170, card=420)
    camera(size=2.26, look=(0, -.05, 0), el=-4, az=-11)
    return 'defense'

# ------------------------------------------------------------------ 感知
def perception(res, spp):
    A, B = srgb('#63f4de'), srgb('#4aaeff')
    reset(res, spp)
    dk = iron('dk', .055, .28, edge=(.55, .75, .80)); g = gold(rough=.24)
    gl = glass('gl', (.80, 1.0, .98), .015, 1.30)
    R0, c = .60, Vector((0, .13, 0))
    ball = sphere(R0, c, gl, 96, 48); bm = bmesh.new(); bm.from_mesh(ball.data)
    bmesh.ops.delete(bm, geom=[f_ for f_ in bm.faces if f_.calc_center_median().z < -.02], context='FACES'); bm.to_mesh(ball.data); bm.free()     # no far wall to mirror the lamps
    core = crystal('core', mix(B, (0, 0, .4), .6), mix(A, B, .45), mix(A, (.2, 1, .9), .5), strength=1.9, rough=.05, power=1.5)
    o = extrude(suit('S', .56), depth=.14, bevel=.034, segs=4, mat=core, smooth=60); o.location = c+Vector((0, .0, .22)); o.rotation_euler = (0, D(-10), 0)
    ms = nebula('ms', [(.44, mix(B, (0, 0, .5), .5), 0), (.56, B, .30), (.70, A, 1.0), (.85, mix(A, WHITE, .5), 1.7)], .62)
    for r, rot in ((.53, (0, 0, 0)), (.44, (40, 70, 20)), (.34, (80, 10, 60))): sphere(r, c, ms, 64, 32).rotation_euler = [D(v) for v in rot]
    lathe([(0, -.98), (.50, -.98), (.525, -.94), (.49, -.90), (.34, -.865), (.24, -.80), (.17, -.70), (.20, -.62), (.30, -.545), (.30, -.50), (0, -.50)], 72, mat=dk, smooth=30)
    for y, r in ((-.94, .520), (-.70, .182), (-.52, .300)): tube([(r*math.cos(t), y, r*math.sin(t)) for t in np.linspace(0, 6.2832, 72, endpoint=False)], .016, mat=g, cyclic=True, res=5)
    for k in range(4):
        a = D(45+90*k); ca, sa = math.cos(a), math.sin(a); P = []
        for u in np.linspace(0, 1, 26):
            ph = D(-78+80*u); r = (R0+.045)*math.cos(ph); P.append((c.x+r*ca, c.y+(R0+.045)*math.sin(ph), r*sa))
        tube([(.20*ca, -.56, .20*sa)]+P, .046, mat=dk, radii=[1.2]+[1.1-.95*u**1.5 for u in np.linspace(0, 1, 26)], res=7)
    wv = glow('wv', mix(A, WHITE, .12), 4.0); wv2 = glow('wv2', B, 2.6)
    waves((0, .13), (.86, 1.05, 1.24), .60, [wv, wv2, wv2], w=.021)
    world()
    rig(A, B, key=380, rim=1100, fill=170, card=330)
    spare(('key', 'card'), [ball])     # no lamp-shaped patches on the ball
    camera(size=2.34, look=(0, -.03, 0), el=-5)
    return 'perception'

# ------------------------------------------------------------------ 绝密
def secret(res, spp):
    A, B = srgb('#f5c85b'), srgb('#5ee7ff')
    reset(res, spp)
    g = gold(rough=.25, bright=1.0); dk = iron('dk', .060, .28, edge=(.75, .68, .55)); st = steel('st', .26, .22)
    key = crystal('key', mix(B, (0, 0, 0), .5), B, WHITE, strength=6.0, rough=.1)
    bk = image_mat('bk', os.path.join(HERE, 'tex', 'back.png'), rough=.32, coat=.4); ed = plastic('ed', (.75, .73, .85), rough=.4)
    d = math.radians
    group([card_obj(bk, bk, 1.0, 1.4, .03, .10, ed)], loc=(-.40, .17, -.52), rot=(0, d(8), d(17)), scale=.98)
    group([card_obj(bk, bk, 1.0, 1.4, .03, .10, ed)], loc=(.40, .17, -.58), rot=(0, d(-8), d(-17)), scale=.98)
    chain(lambda u: (-1.77+3.54*u, .715-1.41*u, -.20-.10*math.cos(6.28*u)), 18, dk)
    chain(lambda u: (-1.77+3.54*u, -.695+1.41*u, -.26-.10*math.cos(6.28*u)), 18, dk)
    L = [
        extrude([rounded(1.12, .92, .17, 10)], depth=.44, bevel=.075, segs=4, mat=g, name='lock'),
        extrude([rounded(.86, .66, .11, 10)], depth=.06, bevel=.022, segs=2, mat=dk, z=.225, name='plate'),
    ]
    L.append(lathe([(.17, 0), (.235, 0), (.235, .03), (.215, .055), (.185, .055), (.17, .03), (.17, 0)], 64, mat=g, name='esc', axis='Z', smooth=30)); L[-1].location = (0, .035, .25)
    kh = [(0.085*math.cos(t), .055+.085*math.sin(t)) for t in np.linspace(d(-58), d(238), 30)]+[(-.078, -.185), (.078, -.185)]
    L.append(extrude([kh], depth=.05, bevel=.012, segs=2, mat=key, z=.262, name='hole'))
    for x in (-.36, .36):
        for y_ in (-.255, .255): L.append(sphere(.042, (x, y_, .25), g, 24, 12, scale=(1, 1, .6)))
    sh = [(-.33, .28, 0)]+[(.33*math.cos(t), .62+.36*math.sin(t), 0) for t in np.linspace(math.pi, 0, 40)]+[(.33, .28, 0)]
    L.append(tube(sh, .098, mat=st, res=10))
    for x in (-.33, .33): L.append(lathe([(.10, 0), (.142, 0), (.142, .07), (.10, .07), (.10, 0)], 40, mat=g, smooth=30)); L[-1].location = (x, .445, 0)
    group(L, loc=(0, -.30, .15), rot=(d(-7), d(12), d(-4)), scale=.96)
    world()
    rig(A, B, key=420, rim=1000, fill=170, card=400)
    point((-.02, -.30, .86), B, 5, .06)
    camera(size=2.26, look=(0, .0, 0), el=-3)
    return 'secret'

# ------------------------------------------------------------------ 恐吓
def ember_mat(name, stops, strength, c=(0, .1), r0=.4, r1=1.2, noise_=.55, gloss=.5):
    """Fire that burns outward: stops are (distance, colour, light) from the root to the tips."""
    m, n = material(name); tc = n('ShaderNodeTexCoord'); sp = n('ShaderNodeSeparateXYZ', {0: tc.outputs['Object']}); lw = n('ShaderNodeLayerWeight', {'Blend': .42})
    nz = n('ShaderNodeTexNoise', {'Vector': n('ShaderNodeMapping', {'Vector': tc.outputs['Object'], 'Scale': (3.0, 1.5, 3.0)}), 'Scale': 1.9, 'Detail': 5.0, 'Roughness': .6, 'Distortion': 1.1})
    dx, dy = n.math('SUBTRACT', sp.outputs['X'], c[0]), n.math('SUBTRACT', sp.outputs['Y'], c[1]); r = n.math('SQRT', n.math('ADD', n.math('MULTIPLY', dx, dx), n.math('MULTIPLY', dy, dy)))
    f = n.math('ADD', n.math('DIVIDE', n.math('SUBTRACT', r, r0), r1-r0), n.math('MULTIPLY', n.math('SUBTRACT', nz.outputs[0], .5), noise_), clamp=True)
    col = n.ramp(f, [(p_, c_) for p_, c_, _ in stops]); st = n.ramp(f, [(p_, w_) for p_, _, w_ in stops]); rimg = n.math('POWER', lw.outputs['Facing'], 1.6)
    em = n('ShaderNodeEmission', {'Color': n.mixc(rimg, col, stops[-1][1]), 'Strength': n.math('MULTIPLY', n.math('ADD', st, n.math('MULTIPLY', rimg, .25)), strength)}); gl = n('ShaderNodeBsdfPrincipled', {'Base Color': (0, 0, 0), 'Roughness': .14, 'Specular IOR Level': gloss})
    a = n('ShaderNodeAddShader'); n.t.links.new(em.outputs[0], a.inputs[0]); n.t.links.new(gl.outputs[0], a.inputs[1]); return finish(m, n, a)

def tongues(c, R, count, a0, a1, L, w, rise, seed, jitter=.18):
    """Outlines of a ring of flames, each leaning upwards."""
    rng = np.random.default_rng(seed); out = []
    for i in range(count):
        a = math.radians(a0+(a1-a0)*(i+.5+jitter*(rng.random()-.5)*2)/count); l = L(a)*(.72+.56*rng.random()); d = np.array([math.cos(a), math.sin(a)]); root = np.array(c)+d*R*(.92+.1*rng.random())
        t = d*(1-rise)+np.array([0, rise]); t = t/np.linalg.norm(t); tip = root+t*l; side = np.array([-d[1], d[0]])*(.24*l)*(1 if rng.random() < .5 else -1); mid = root+d*l*.52+side
        ax = [np.array(q) for q in spline([root-d*.16, root, mid, tip], 10)]; k = len(ax); g_ = np.gradient(np.array(ax), axis=0); nr = np.stack([-g_[:, 1], g_[:, 0]], 1)/np.linalg.norm(g_, axis=1, keepdims=True)
        u = np.linspace(0, 1, k); e = w*(.75+.5*rng.random())*np.sin(math.pi*np.minimum(1, u*.94+.20)**.72)**.9*(1-u)**.30; A = np.array(ax); out.append([tuple(q) for q in A+nr*e[:, None]]+[tuple(q) for q in (A-nr*e[:, None])[::-1]])
    return out

def puffed(c, polys, z, puff, reach, back=.35):
    """Outlines blown up like a cushion."""
    d2 = c.sheet(polys); h = np.sqrt(np.maximum(1-(1-np.clip(-d2/reach, 0, 1))**2, 0)); up = (c.Z-z)-puff*h; dn = -(c.Z-z)-puff*back*h; return np.maximum(np.maximum(up, dn), d2).astype(F32)

def dread(res, spp, step=.0115):
    """恐吓, as its animation shows it: a black beast in a mane of fire, leaning over the table."""
    A, B = srgb('#ff5f76'), srgb('#ffad55')
    reset(res, spp)
    skin, n = material('skin'); tc = n('ShaderNodeTexCoord'); nz = n('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': 5.0, 'Detail': 7.0, 'Roughness': .62}); cr = n('ShaderNodeTexVoronoi', {'Vector': n('ShaderNodeVectorMath', {0: tc.outputs['Object'], 1: n('ShaderNodeVectorMath', {0: nz.outputs[1], 1: (.16, .16, .16)}, operation='MULTIPLY')}, operation='ADD'), 'Scale': 4.6}, feature='DISTANCE_TO_EDGE')
    em, bev = edge_mask(n, .03, 5.0); vein = n.math('MULTIPLY', n.ramp(cr.outputs[0], [(0, 1.0), (.035, .25), (.075, 0.0)]), n.ramp(nz.outputs[0], [(.53, 0.0), (.66, 1.0)]))
    col = n.mixc(em, (.016, .012, .018), (.12, .07, .07)); b = n('ShaderNodeBump', {'Height': n.math('SUBTRACT', nz.outputs[0], n.math('MULTIPLY', vein, .6)), 'Strength': .32, 'Distance': .03})
    finish(skin, n, n('ShaderNodeBsdfPrincipled', {'Base Color': col, 'Roughness': n.math('ADD', .22, n.math('MULTIPLY', nz.outputs[0], .28)), 'Coat Weight': .5, 'Coat Roughness': .12, 'Normal': b, 'Emission Color': srgb('#ff5a14'), 'Emission Strength': n.math('MULTIPLY', vein, 3.2)}))
    bone = plastic('bone', (.62, .50, .38), rough=.30, coat=.6, edge=(1, .86, .66), dirt=.12)
    c = Clay((-1.0, -1.02, -.45), (1.0, .95, .80), step)
    d = c.ball((0, .20, -.05), (.52, .48, .46)); d = union(d, c.ball((0, -.20, .05), (.44, .40, .38)), .14)
    d = union(d, c.tube([(.03, .085, .46), (.27, .205, .44), (.47, .375, .28), (.60, .600, .06), (.62, .80, -.10)], [.105, .115, .090, .055, .010], side=True), .07)   # the brow runs out into spikes
    d = union(d, c.tube([(0, .14, .46), (0, .36, .405), (0, .58, .24), (0, .72, .0)], [.085, .075, .065, .040]), .07); d = union(d, c.tube([(.17, .33, .40), (.21, .52, .27), (.20, .68, .02)], [.050, .050, .030], side=True), .06); d = union(d, c.tube([(.36, .44, .27), (.38, .58, .12), (.35, .70, -.08)], [.045, .042, .020], side=True), .06)   # ridges over the crown
    d = union(d, c.tube([(.53, .03, .18), (.37, -.10, .36), (.20, -.15, .44)], [.085, .105, .080], side=True), .08)       # cheekbones
    d = union(d, c.tube([(0, .16, .46), (0, .0, .56)], [.085, .095]), .07); d = union(d, c.ball((0, -.055, .585), (.115, .070, .080)), .04); d = union(d, c.ball((0, -.205, .36), (.30, .150, .24)), .08)   # snout
    d = union(d, c.tube([(.47, -.14, -.02), (.44, -.50, .04), (.26, -.74, .20), (0, -.79, .29)], [.10, .11, .11, .115], side=True), .07)      # lower jaw
    d = cut(d, c.ball((.060, -.075, .650), (.036, .026, .050), side=True), .02)
    top = c.front(d)
    for k_, (y, dip) in enumerate(((.135, .05), (.065, .06), (.0, .06))): d = cut(d, c.bead([(.0, y), (.07, y+.022), (.15, y-dip*.4)], top, .020, .008, side=True), .030)   # a snarl folds the snout
    d = cut(d, c.bead(spline([(.155, -.055), (.255, -.155), (.375, -.300)], 8), top, .030, .012, side=True), .035)
    maw = [(x, -.300+.060*math.cos(x*7.5)-.35*max(0, abs(x)-.20)**1.3) for x in np.linspace(-.40, .40, 50)]+[(x, -.645+.42*abs(x/.40)**2.6*.60) for x in np.linspace(.40, -.40, 50)]
    d = cut(d, np.maximum(c.sheet(maw), -.05-c.Z), .035)
    eye = [(.075, .030), (.150, .020), (.270, .060), (.395, .150), (.470, .265), (.330, .215), (.200, .135)]; ey = spline(eye+[eye[0]], 6); d = cut(d, np.maximum(c.sheet(ey, side=True), .12-c.Z), .018)
    P = [c.mesh(np.maximum(d, -.40-c.Z), 'head', skin)]
    # teeth: four fangs and what stands between them
    t = None
    for pts, r in (([(.215, -.290, .41), (.232, -.430, .490), (.190, -.600, .495)], (.064, .047, .004)), ([(.275, -.660, .285), (.305, -.540, .375), (.268, -.375, .405)], (.060, .044, .004)), ([(.120, -.285, .47), (.118, -.370, .49)], (.034, .006)), ([(.042, -.280, .49), (.042, -.350, .51)], (.030, .006)),
                   ([(.305, -.325, .32), (.305, -.400, .35)], (.030, .005)), ([(.165, -.690, .36), (.160, -.590, .40)], (.034, .005)), ([(.065, -.700, .39), (.063, -.620, .42)], (.030, .005))):
        q = spline(pts, 6); e = c.tube(q, np.interp(np.linspace(0, 1, len(q)), np.linspace(0, 1, len(r)), r), side=True); t = e if t is None else np.minimum(t, e)
    P.append(c.mesh(t, 'teeth', bone))
    # the furnace inside
    P.append(extrude([[(x*.47, y*.36-.44) for x, y in circle(1, 64)]], depth=.02, bevel=.004, segs=1, mat=ember_mat('throat', [(0, srgb('#ffd470'), 1.0), (.26, srgb('#ff901e'), .55), (.58, srgb('#dc2e0c'), .18), (1, srgb('#2a0305'), .015)], 5.0, c=(0, -.42), r0=.0, r1=.38, noise_=.75, gloss=0.0), z=-.012))      # in front of the fire behind the head
    lamp = ember_mat('lamp', [(0, srgb('#fff0b0'), 1.0), (.50, srgb('#ffbe3c'), .8), (1, srgb('#ff6410'), .55)], 6.5, c=(0, .02), r0=.10, r1=.50, noise_=.10)
    for s_ in (1, -1): P.append(extrude([[(x*s_, y) for x, y in ey[:-1]][::s_]], depth=.03, bevel=.004, segs=1, mat=lamp, z=.15))
    # the mane, three rings of fire
    c2 = Clay((-1.45, -1.05, -.50), (1.45, 1.45, .30), .0135); ctr = (0, .06); long = lambda k0, k1: (lambda a: k0+(k1-k0)*max(0, math.sin(a))**1.2)
    R1 = tongues(ctr, .60, 19, -58, 238, long(.34, .80), .135, .46, 3)+[circle(.66, 60, ctr)]; R2 = tongues(ctr, .58, 17, -50, 230, long(.24, .54), .105, .46, 8)+[circle(.62, 60, ctr)]; R3 = tongues(ctr, .55, 15, -40, 220, long(.16, .32), .080, .46, 13)+[circle(.58, 60, ctr)]
    P.append(c2.mesh(puffed(c2, R1, -.34, .13, .16), 'f1', ember_mat('f1', [(0, srgb('#ff7a1e'), 1.0), (.45, srgb('#ff3a1a'), .62), (1, srgb('#9a0a2c'), .26)], 2.3, c=ctr, r0=.58, r1=1.30)))
    P.append(c2.mesh(puffed(c2, R2, -.22, .11, .13), 'f2', ember_mat('f2', [(0, srgb('#ffb03a'), 1.0), (.5, srgb('#ff6a1a'), .60), (1, srgb('#ee241c'), .32)], 2.4, c=ctr, r0=.56, r1=1.06)))
    P.append(c2.mesh(puffed(c2, R3, -.12, .09, .11), 'f3', ember_mat('f3', [(0, srgb('#ffe08a'), 1.0), (.45, srgb('#ffb030'), .66), (1, srgb('#ff6a18'), .42)], 2.5, c=ctr, r0=.54, r1=.86)))
    P.append(point((0, -.47, .25), srgb('#ff8a2a'), 16, .10)); group(P, loc=(0, .095, 0), rot=(D(5), 0, 0), scale=1.13)
    world(horizon=(.07, .05, .13))
    rig(A, srgb('#7a5cff'), key=300, rim=620, fill=150, card=150)
    camera(size=2.36, look=(0, .03, 0), el=-3); return 'dread'

# ------------------------------------------------------------------ 灵视
def eye(res, spp):
    A, B = srgb('#b57aff'), srgb('#56e8ff')
    reset(res, spp)
    g = gold(rough=.22, wear=.018); dk = metal('dk', (.075, .050, .135), (.72, .55, 1.0), rough=.28, wear=.022, gain=6, dirt=.14, scratch=.08)
    gem = crystal('gem', mix(A, (0, 0, 0), .6), A, mix(A, WHITE, .5), strength=2.4, rough=.06)
    R0 = .56
    m, n = material('ball')
    tc = n('ShaderNodeTexCoord'); sp = n('ShaderNodeSeparateXYZ', {0: tc.outputs['Object']})
    x, y_ = sp.outputs['X'], sp.outputs['Y']
    r = n.math('SQRT', n.math('ADD', n.math('MULTIPLY', x, x), n.math('MULTIPLY', y_, y_)))
    th = n.math('ARCTAN2', y_, x)
    vec = n('ShaderNodeCombineXYZ', {'X': n.math('MULTIPLY', n.math('COSINE', th), 9.0), 'Y': n.math('MULTIPLY', n.math('SINE', th), 9.0), 'Z': n.math('MULTIPLY', r, 5.0)})
    fib = n('ShaderNodeTexNoise', {'Vector': vec, 'Scale': 1.5, 'Detail': 5.0, 'Roughness': .65}).outputs[0]
    fib = n.ramp(fib, [(.32, .12), (.52, .55), (.68, 1.5)])
    u = n.math('DIVIDE', r, .345)
    iris = n.ramp(u, [(0.0, WHITE), (.30, mix(A, WHITE, .72)), (.48, mix(A, (1, .25, .9), .15)), (.80, mix(A, (.10, 0, .5), .60)), (.96, (.01, 0, .035)), (1.0, (.0, .0, .0))])
    amp = n.ramp(u, [(0.0, 1.0), (.34, 1.0), (.60, .62), (.93, .26), (1.0, 0.0)])
    em = n.math('MULTIPLY', n.math('MULTIPLY', amp, fib), 7.0)
    scl = n.ramp(u, [(.0, (.02, .01, .05)), (1.0, (.02, .01, .05)), (1.0, (.30, .24, .42))])
    p = n('ShaderNodeBsdfPrincipled', {'Base Color': n.ramp(n.math('MULTIPLY', r, 2.0), [(.675, (.010, .004, .025)), (.73, (.17, .125, .27)), (1.0, (.045, .022, .10))]), 'Roughness': .22, 'Coat Weight': 1.0, 'Coat Roughness': .02, 'Emission Color': iris, 'Emission Strength': em})
    ball = finish(m, n, p); sphere(R0, (0, 0, 0), ball, 96, 64)
    pup = plastic('pup', (.002, .001, .006), rough=.15, coat=1.0)
    extrude(suit('S', .30), depth=.03, bevel=.010, segs=2, mat=pup, z=R0+.002, name='pupil')
    # lids
    def lid(W, H, up, n_=40, p=1.55):
        return [(W*math.cos(t), (H if up else -H)*abs(math.sin(t))**p*(1 if True else 0)) for t in np.linspace(math.pi, 0, n_)]
    def crescent(Wo, Ho, Wi, Hi, up):
        a = lid(Wo, Ho, up, p=1.25); b = lid(Wi, Hi, up, p=1.05); return a+b[::-1]
    def bend(ob, k=.30):
        for v in ob.data.vertices: v.co.z += .30-k*v.co.x**2-.38*v.co.y**2
        ob.data.update()
    def solid(outline, depth, bevel, mat):
        o = extrude([outline], depth=depth, bevel=bevel, segs=3, mat=mat, smooth=40)
        r_ = o.modifiers.new('r', 'REMESH'); r_.mode = 'VOXEL'; r_.voxel_size = .014; r_.use_smooth_shade = True
        o = to_mesh(o); bend(o); k = o.modifiers.new('k', 'SMOOTH'); k.factor = .5; k.iterations = 3
        return o
    solid(crescent(1.10, .74, .88, .46, True), .30, .06, dk)
    solid(crescent(1.10, .62, .88, .39, False), .26, .06, dk)
    for up, H in ((True, .46), (False, .39)):
        pts = [(x_, y, .30-.30*x_**2-.38*y**2+.125) for x_, y in lid(.895, H+.012, up, 60, 1.05)]; tube(pts, .020, mat=g, res=5)
    for up, H in ((True, .74), (False, .62)):
        pts = [(x_, y, .30-.30*x_**2-.38*y**2+.05) for x_, y in lid(1.12, H+.01, up, 60, 1.25)]; tube(pts, .026, mat=g, res=5)
    for a_, L, w in ((90, .44, .085), (63, .36, .068), (117, .36, .068), (38, .27, .052), (142, .27, .052)):
        a = math.radians(a_); r0 = .86 if a_ == 90 else .90 if abs(a_-90) < 30 else .94
        q = [(0, 0), (w, L*.30), (0, L), (-w, L*.30)]
        o = from_pydata([(0, 0, 0), (w, L*.30, 0), (0, L, 0), (-w, L*.30, 0), (0, L*.30, w*.9), (0, L*.30, -w*.9)], [(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4), (1, 0, 5), (2, 1, 5), (3, 2, 5), (0, 3, 5)], 'ray', g if abs(a_-90) < 30 else dk, 1)
        o.rotation_euler = (0, 0, a-math.pi/2); o.location = (r0*math.cos(a)*(1.0 if a_ == 90 else .95), r0*math.sin(a)*.93-.02, -.02)
    lathe([(0, -.30), (.045, -.22), (.085, -.10), (.082, -.02), (.05, .05), (0, .12)], 7, mat=gem, smooth=5).location = (0, -.80, .14)
    sphere(.048, (0, -.655, .14), g, 24, 12)
    world(horizon=(.12, .08, .24))
    rig(A, B, key=400, rim=1100, fill=200, card=360)
    point((0, 0, .95), A, 9, .1)
    camera(size=2.20, look=(0, .04, 0), el=-4)
    return 'eye'

# ------------------------------------------------------------------ 情报
def intel(res, spp):
    A, B = srgb('#3fe5ff'), srgb('#e6faff')
    reset(res, spp)
    g = gold(rough=.22); st = steel('st', .34, .22); dk = iron('dk', .06, .26, edge=(.6, .8, .9)); ed = plastic('ed', (.72, .70, .82), rough=.4)
    bk = image_mat('bk', os.path.join(HERE, 'tex', 'back.png'), rough=.30, coat=.4); fa = image_mat('fa', os.path.join(HERE, 'tex', 'HQ.png'), rough=.5, coat=0, darken=.80)
    edc = metal('edc', (.25, .65, .8), (.8, 1, 1), rough=.2, glow=A, glow_strength=.6)
    rot = (D(-6), D(13), D(9)); loc = Vector((-.22, .12, -.10))
    lp = rounded(1.0, 1.4, .10, 10)
    group([card_obj(bk, bk, 1.0, 1.4, .03, .10, ed), tube([(x, y, 0) for x, y in lp], .018, mat=edc, cyclic=True, res=6)], loc=loc, rot=rot, scale=1.10)
    # what the lens shows: the face of the same card, larger
    C = Vector((.20, -.12, .36)); R = .50
    m, n = material('seen'); im = bpy.data.images.load(os.path.join(HERE, 'tex', 'lens.png'), check_existing=True); tc = n('ShaderNodeTexCoord')
    mp = n('ShaderNodeMapping', {'Vector': tc.outputs['Object'], 'Rotation': (0, 0, D(-7)), 'Scale': (1.0, 1.0, 1.0)}); mp.inputs['Location'].default_value = (.50, .495, 0)
    tx = n('ShaderNodeTexImage', {'Vector': mp}, image=im, interpolation='Cubic', extension='EXTEND'); sp = n('ShaderNodeSeparateXYZ', {0: tc.outputs['Object']})
    r2 = n.math('DIVIDE', n.math('ADD', n.math('MULTIPLY', sp.outputs['X'], sp.outputs['X']), n.math('MULTIPLY', sp.outputs['Y'], sp.outputs['Y'])), R*R)
    shade_ = n.ramp(r2, [(0, (1, 1, 1)), (.62, (.80, .95, 1.0)), (1, (.16, .42, .55))]); c_ = n.mixc(1.0, tx.outputs['Color'], shade_, 'MULTIPLY')
    seen = finish(m, n, n('ShaderNodeBsdfPrincipled', {'Base Color': c_, 'Roughness': .5, 'Coat Weight': 1.0, 'Coat Roughness': .02, 'Emission Color': c_, 'Emission Strength': .30}))
    P = [lathe([(0, .060), (R*.5, .050), (R*.85, .022), (R, 0), (R, -.02), (0, -.02)], 96, mat=seen, axis='Z', smooth=60)]
    P.append(lathe([(R-.01, -.085), (R+.085, -.085), (R+.115, -.04), (R+.115, .05), (R+.085, .095), (R+.01, .095), (R-.02, .06), (R-.02, -.05), (R-.01, -.085)], 128, mat=st, axis='Z', smooth=25, close=False))
    for r, z in ((R+.085, .098), (R+.005, .098)): P.append(tube([(r*math.cos(t), r*math.sin(t), z) for t in np.linspace(0, 6.2832, 128, endpoint=False)], .016, mat=g, cyclic=True, res=5))
    ha = D(-47); q = Vector((math.cos(ha), math.sin(ha), 0))
    def bar(r0, r1, w0, w1, mat, bulge=0.0):
        prof = [(0, 0)]+[((w0+(w1-w0)*u+bulge*math.sin(math.pi*u)), (r1-r0)*u) for u in np.linspace(0, 1, 20)]+[(0, r1-r0)]
        o = lathe(prof, 40, mat=mat, smooth=40); o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = q.to_track_quat('Y', 'Z'); o.location = q*r0; return o
    P += [bar(R+.08, R+.26, .060, .060, g), bar(R+.24, R+.98, .082, .100, dk, .020), bar(R+.24, R+.30, .100, .100, g), bar(R+.92, R+1.0, .115, .105, g)]
    group(P, loc=C, rot=(D(-5), D(-9), 0))
    world()
    rig(A, srgb('#7d6cff'), key=400, rim=1000, fill=160, card=300)
    camera(size=2.36, look=(.04, -.04, 0), el=-3)
    return 'intel'

# ------------------------------------------------------------------ 反制
def bolt(res, spp):
    A, B = srgb('#ff5a8d'), srgb('#59e8ff')
    reset(res, spp)
    rng = np.random.default_rng(3); d = math.radians
    cr = crystal('cr', mix(A, (.2, 0, .4), .75), mix(A, (.5, 0, .25), .35), mix(A, WHITE, .18), strength=1.55, rough=.05, power=1.5)
    dk = iron('dk', .060, .26, edge=(1.0, .62, .78)); cut = glow('cut', mix(B, WHITE, .6), 10)
    P = [(.34, 1.06), (-.60, -.10), (-.10, -.10), (-.36, -1.08), (.62, .20), (.12, .20), (.52, 1.06)]
    def grow(poly, k):
        n_ = len(poly); out = []
        area2 = sum(poly[i][0]*poly[(i+1) % n_][1]-poly[(i+1) % n_][0]*poly[i][1] for i in range(n_)); sg = 1 if area2 > 0 else -1
        for i in range(n_):
            a, b, c = Vector(poly[i-1]), Vector(poly[i]), Vector(poly[(i+1) % n_]); e1, e2 = (b-a).normalized(), (c-b).normalized()
            n1, n2 = Vector((e1.y, -e1.x))*sg, Vector((e2.y, -e2.x))*sg; m = (n1+n2); m = m/max(.35, m.length_squared/2)/1; out.append(tuple(b+m*k*.5*1.0))
        return out
    ang = d(24); nrm = (-math.sin(ang), math.cos(ang)); c0 = (0.01, .045); gap = .105; slide = .14
    for keep in (1, -1):
        sh = Vector((nrm[0]*gap*keep+math.cos(ang)*slide*keep*.5, nrm[1]*gap*keep+math.sin(ang)*slide*keep*.5))
        outer = clip(grow(P, .17), c0, nrm, keep); inner = clip(P, c0, nrm, keep)
        a = extrude([outer], depth=.20, bevel=.045, segs=2, mat=dk, smooth=20); b = extrude([grow(inner, -.045)], depth=.24, bevel=.085, segs=1, mat=cr, z=.10, smooth=5)
        group([a, b], loc=(sh.x, sh.y, .05*keep), rot=(d(-5*keep), d(7), d(3*keep)))
    for i in range(34):
        t = (rng.random()-.5)*1.5; o_ = rng.normal()*.12; sz = .020+.060*rng.random()**2
        p = Vector((c0[0]+math.cos(ang)*t-math.sin(ang)*o_, c0[1]+math.sin(ang)*t+math.cos(ang)*o_, .10+.35*rng.random()))
        o = from_pydata([(0, sz*1.5, 0), (sz*.7, -sz*.5, sz*.4), (-sz*.6, -sz*.4, sz*.5), (0, -sz*.2, -sz*.7)], [(0, 1, 2), (0, 2, 3), (0, 3, 1), (1, 3, 2)], 'sh', cr if rng.random() < .7 else dk, 1)
        o.location = p; o.rotation_euler = [rng.random()*6.28 for _ in range(3)]
    bl = [(-1.9, 0), (-.6, .016), (.0, .026), (.6, .016), (1.9, 0), (.6, -.016), (0, -.026), (-.6, -.016)]
    o = extrude([bl], depth=.02, bevel=.004, segs=1, mat=cut); o.location = (c0[0], c0[1], .30); o.rotation_euler = (0, 0, ang)
    world(horizon=(.13, .07, .18))
    rig(A, srgb('#a650ff'), key=420, rim=1200, fill=170, card=420)
    for t in (-.45, .45): point((c0[0]+math.cos(ang)*t, c0[1]+math.sin(ang)*t, .55), B, 7, .06)
    camera(size=2.34, look=(0, 0, 0), el=-3, az=-8)
    return 'bolt'

# ------------------------------------------------------------------ 公平
def fair(res, spp):
    A, B = srgb('#ffe7a0'), srgb('#e8f7ff')
    reset(res, spp)
    g = gold(rough=.24, wear=.02); dk = iron('dk', .05, .3)
    gem = crystal('gem', mix(A, (0, 0, 0), .5), A, WHITE, strength=3.2)
    # column
    prof = [(0, -1.02), (.50, -1.02), (.53, -.98), (.50, -.93), (.36, -.90), (.30, -.84), (.13, -.78), (.085, -.70), (.075, -.45), (.115, -.38), (.075, -.31), (.062, .30), (.10, .37), (.13, .43), (.10, .50), (.06, .54), (0, .54)]
    lathe(prof, 64, mat=g, name='col', smooth=30)
    lathe([(0, .55), (.10, .66), (0, .84)], 6, mat=gem, name='jewel', smooth=5)
    # beam, a shallow bow with curled ends
    def y(x): return .47-0.17*(abs(x)/.70)**2.2+0.05*math.exp(-(x/.16)**2)
    xs = np.linspace(-.70, .70, 61)
    tube([(x, y(x), 0) for x in xs], 0.074, mat=g, radii=[1.25-0.62*(abs(x)/.70)**.8 for x in xs], res=8)
    parts = []
    body = plastic('b', (.030, .024, .05), rough=.34, coat=.6, edge=(.42, .33, .48)); ins = crystal('i', mix(A, (0, 0, 0), .6), mix(A, (0, 0, 0), .2), A, strength=.9, rough=.25)
    for s in (-1, 1):
        x0 = s*.70; top = y(x0)
        sphere(.072, (x0, top, 0), g, 32, 16)
        py = -.36
        bowl = [(0, -.165), (.12, -.158), (.25, -.115), (.33, -.04), (.355, .012), (.335, .016), (.31, -.03), (.235, -.095), (.11, -.135), (0, -.14)]
        b = lathe([(r_*1.06, y_*1.12) for r_, y_ in bowl], 72, mat=g, name='pan', smooth=40); b.location = (x0, py, 0)
        ring = [(x0+.366*math.cos(t), py+.014, .366*math.sin(t)) for t in np.linspace(0, 2*math.pi, 64, endpoint=False)]
        tube(ring, .022, mat=g, cyclic=True, res=5)
        for t in (math.radians(90), math.radians(208), math.radians(332)):
            tube([(x0, top-.05, 0), (x0+.34*math.cos(t), py+.01, .34*math.sin(t))], .016, mat=g, res=4)
        for i in range(3):
            c = group(chip(body, ins, g, g, R=1, T=.34, suit_name='S'), loc=(x0+(.012 if i % 2 else -.01)*s, py-.080+.092*i, 0), rot=(math.radians(-90), .4*i, 0), scale=.262)
    world()
    rig(A, srgb('#8f9bff'), key=330, rim=800, fill=110, card=420)
    point((0, .62, .45), mix(A, WHITE, .4), 10, .08)
    camera(size=2.20, look=(0, -.09, 0), el=-11)
    return 'fair'

# ------------------------------------------------------------------ 偷取
def steal(res, spp):
    A, B = srgb('#ff8a4c'), srgb('#ffd08a')
    reset(res, spp)
    body = plastic('body', (0.030, 0.024, 0.050), rough=0.34, coat=0.6, edge=(0.42, 0.33, 0.48), wear=0.02)
    ins = crystal('ins', mix(A, (0, 0, 0), .6), mix(A, (0, 0, 0), .2), mix(A, B, .30), strength=1.25, rough=0.25)
    g = gold(); em = gold('emb', 0.20, 1.0)
    c = group(chip(body, ins, g, em, T=0.34), loc=(-0.22, -0.24, 0), rot=(math.radians(-17), math.radians(17), math.radians(12)), scale=0.83)
    claw = iron('claw', 0.085, 0.27, wear=0.030, dirt=0.16, edge=(1.0, 0.72, 0.52))
    seam = glow('seam', mix(A, (1, .2, .05), .35), 5)
    nail = metal('nail', (0.50, 0.42, 0.42), (1, .93, .85), rough=0.17, wear=0.03, gain=6, scratch=0.05)
    C = Vector((-0.22, -0.24, 0))
    def finger(theta, reach, lift, size, twist=0.0):
        """Overlapping plates and a talon, over the rim and down onto the face."""
        ct, st = math.cos(theta), math.sin(theta)
        P = lambda r, z, off=0.0: C+Vector((ct*r-st*off, st*r+ct*off, z))
        ctrl = [P(2.85, -1.00), P(1.95, -0.55), P(1.52, -0.10), P(1.22, 0.36+lift), P(0.90, 0.58+lift, twist*.4), P(0.60, 0.50+lift*.6, twist*.8), P(reach, 0.19, twist)]
        path = []
        for i in range(len(ctrl)-1):
            p0, p1, p2, p3 = ctrl[max(i-1, 0)], ctrl[i], ctrl[i+1], ctrl[min(i+2, len(ctrl)-1)]
            for q in range(16):
                t = q/16; path.append(0.5*((2*p1)+(p2-p0)*t+(2*p0-5*p1+4*p2-p3)*t*t+(3*p1-p0-3*p2+p3)*t**3))
        path.append(ctrl[-1]); m = len(path)
        # plates
        cuts = [0, 24, 41, 56, 70]
        for i in range(4):
            a, b = path[cuts[i]], path[cuts[i+1]]; d = b-a; L = d.length*1.10
            r0 = (0.186, 0.168, 0.144, 0.120)[i]*size
            prof = [(0, -.01), (r0*.80, -.01), (r0*1.10, .05*L), (r0*1.13, .16*L), (r0*.98, .55*L), (r0*.80, .97*L), (r0*.66, L), (0, L)]
            o = lathe(prof, 9, mat=claw, name='plate', smooth=18)
            o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = d.to_track_quat('Y', 'Z'); o.location = a; o.scale = (1.0, 1.0, 0.82)
            mb = o.modifiers.new('b', 'BEVEL'); mb.width = 0.014; mb.segments = 2; mb.limit_method = 'ANGLE'; mb.angle_limit = math.radians(20)
            q = d.to_track_quat('Y', 'Z')
            ring = [a+q @ Vector((r0*.97*math.cos(t), .035*L, r0*.80*math.sin(t))) for t in np.linspace(0, 2*math.pi, 40, endpoint=False)]
            if i: tube(ring, 0.014, mat=seam, cyclic=True, res=4)
        tal = path[68:]; k = len(tal)
        tube(tal, 0.118*size, mat=nail, radii=[max(0.02, (1-(i/(k-1))**1.5))*(0.86+0.14*min(1, i/3)) for i in range(k)], res=8)
    for th, reach, lift, size, tw in ((math.radians(-6), .34, .00, .98, .10), (math.radians(28), .20, .06, 1.08, .05), (math.radians(60), .20, .06, 1.08, -.04), (math.radians(93), .36, .0, 0.96, -.10)):
        finger(th, reach, lift, size, tw)
    world()
    rig(A, srgb('#ff4a5c'), key=300, rim=1100, fill=150, card=420)
    area((1.9, 2.6, -1.4), (0.5, 0.5, 0.3), size=1.6, color=mix(A, B, .2), power=170, name='hand')
    point((0.02, 0.0, 0.34), mix(A, B, .4), 7, 0.12)
    camera(size=2.36, look=(0.02, 0.02, 0), el=-4)
    return 'steal'

# ------------------------------------------------------------------ 伪装
def disguise(res, spp):
    A, B = srgb('#9e74ff'), srgb('#33d8d0')
    reset(res, spp)
    lac = plastic('lac', (.085, .030, .28), rough=.30, coat=.8, edge=(.62, .48, 1.0), wear=.02, dirt=.18, bump=.10); g = gold(rough=.22)
    gem = crystal('gem', mix(B, (0, 0, .2), .6), B, mix(B, WHITE, .6), strength=3.0); eyes = None
    m, n = material('eyes'); tc = n('ShaderNodeTexCoord'); sx_ = n('ShaderNodeSeparateXYZ', {0: tc.outputs['Object']}); ln_ = n.math('SQRT', n.math('ADD', n.math('MULTIPLY', sx_.outputs['X'], sx_.outputs['X']), n.math('MULTIPLY', n.math('MULTIPLY', sx_.outputs['Y'], 1.5), n.math('MULTIPLY', sx_.outputs['Y'], 1.5))))
    u_ = n.math('DIVIDE', ln_, .10); eyes = finish(m, n, n('ShaderNodeEmission', {'Color': n.ramp(u_, [(0, mix(B, WHITE, .55)), (.40, B), (1, mix(B, (0, 0, .3), .7))]), 'Strength': n.ramp(u_, [(0, 1), (.22, .55), (.55, .10), (1, .012)])}))
    eyes.node_tree.nodes['Emission'].inputs['Strength'].default_value = 1
    H = [(0, .300), (.14, .345), (.34, .445), (.60, .520), (.86, .500), (1.06, .400), (1.02, .170), (.92, -.060), (.74, -.290), (.50, -.400), (.30, -.350), (.14, -.215), (.05, -.120), (0, -.085)]
    def smoothpath(P, k=8):
        out = []
        for i in range(len(P)-1):
            p0, p1, p2, p3 = (Vector(P[max(i-1, 0)]), Vector(P[i]), Vector(P[i+1]), Vector(P[min(i+2, len(P)-1)]))
            for q in range(k): t = q/k; out.append(tuple(.5*((2*p1)+(p2-p0)*t+(2*p0-5*p1+4*p2-p3)*t*t+(3*p1-p0-3*p2+p3)*t**3)))
        return out+[tuple(P[-1])]
    hr = smoothpath(H); outline = hr+[(-x, y) for x, y in hr[::-1]][1:-1]
    E = [(.185, .040), (.30, .145), (.47, .200), (.66, .195), (.80, .235), (.765, .110), (.66, .005), (.50, -.050), (.32, -.040)]; er = smoothpath(E+[E[0]], 6)[:-1]
    o = extrude([outline, er, [(-x, y) for x, y in er[::-1]]], depth=.085, bevel=.012, segs=2, mat=lac)
    r = o.modifiers.new('r', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = .0115; r.use_smooth_shade = True; o = to_mesh(o)
    G = lambda x, y, cx, cy, sx, sy: math.exp(-((x-cx)/sx)**2-((y-cy)/sy)**2)
    def relief(x, y):
        a = abs(x); z = -.40*x*x-.16*(y-.05)**2
        z += .21*math.exp(-(a/.105)**2)*max(0, min(1, (.36-y)/.50)); z += .085*math.exp(-((y-.235-.24*(a-.25))/.085)**2)*math.exp(-((a-.46)/.34)**4)
        z -= .075*G(a, y, .50, .080, .30, .13); z += .065*G(a, y, .56, -.205, .24, .10)
        return z
    for v in o.data.vertices: v.co.z += relief(v.co.x, v.co.y)
    o.data.update(); k = o.modifiers.new('k', 'SMOOTH'); k.factor = .5; k.iterations = 4; P = [o]
    on = lambda pts, lift=.05: [(x, y, relief(x, y)+lift) for x, y in pts]
    P.append(tube(on(outline, .030), .024, mat=g, cyclic=True, res=5))
    for s in (-1, 1):
        P.append(tube(on([(s*x, y) for x, y in er], .046), .017, mat=g, cyclic=True, res=5))
        for c0, c1, c2, c3 in (((.14, .255), (.36, .315), (.60, .440), (.90, .410)), ((.90, .410), (.985, .380), (.975, .290), (.905, .300)), ((.36, -.170), (.50, -.285), (.70, -.215), (.845, -.040)), ((.36, -.170), (.27, -.130), (.255, -.220), (.325, -.235))):
            pts = [tuple((1-t)**3*Vector(c0)+3*(1-t)**2*t*Vector(c1)+3*(1-t)*t*t*Vector(c2)+t**3*Vector(c3)) for t in np.linspace(0, 1, 26)]
            P.append(tube(on([(s*x, y) for x, y in pts], .046), .0155, mat=g, radii=[.35+.8*math.sin(math.pi*min(1, i/25*.9+.08)) for i in range(26)], res=5))
        P.append(sphere(.10, (s*.50, .075, -.16), eyes, 24, 12, scale=(2.3, .85, .3)))
    gm = star_mesh(4, [.155, .075, .155, .075], .050, .065, gem); gm.location = (0, .225, relief(0, .225)+.085); P.append(gm)
    P.append(tube([(.100*math.cos(t), .225+.170*math.sin(t), relief(0, .225)+.050) for t in np.linspace(0, 6.2832, 48, endpoint=False)], .014, mat=g, cyclic=True, res=5))
    # plumes fan out behind the brow: a shaft and two rows of barbs each
    fe = plastic('fe', (.15, .055, .50), rough=.42, coat=.3, bump=0, dirt=.05); fe2 = plastic('fe2', (.02, .30, .32), rough=.42, coat=.3, bump=0, dirt=.05); rng = np.random.default_rng(4)
    for i, (an, L, w, m_) in enumerate(((90, 1.06, .20, fe), (66, 1.02, .19, fe2), (114, 1.02, .19, fe2), (43, .96, .18, fe), (137, .96, .18, fe))):
        a = D(an); sg = 0 if an == 90 else (1 if an < 90 else -1)
        at = lambda t: Vector((.26*math.cos(a)+math.cos(a)*L*t+.16*sg*t*t, .20+math.sin(a)*L*t-.10*abs(sg)*t*t, -.12-.05*i*.5-.14*t*t))
        P.append(tube([at(t) for t in np.linspace(0, .97, 26)], .013, mat=g, radii=[1.5-1.2*i_/25 for i_ in range(26)], res=4))
        for j in range(46):
            t = .10+.88*j/45; c = at(t); d = (at(min(1, t+.01))-at(t-.01)).normalized(); sd = Vector((-d.y, d.x, 0)); ln = w*math.sin(math.pi*min(1, t*.90+.08))**.6*(.90+.2*rng.random())
            for q in (-1, 1):
                pts = [c+sd*q*ln*u+d*ln*(.35*u+.75*u*u)+Vector((0, 0, .05*math.sin(u*3.0)-.04*u)) for u in np.linspace(0, 1, 7)]
                P.append(tube(pts, .0115, mat=m_, radii=[1, 1.15, 1.15, 1.05, .9, .65, .15], res=2))
        P.append(sphere(.050, at(.97), gem, 20, 10, scale=(1, 1, .6)))
    group(P, loc=(0, -.34, 0), rot=(D(-3), D(-13), D(-5)), scale=1.08)
    world(horizon=(.12, .08, .24))
    rig(A, B, key=430, rim=1100, fill=190, card=380)
    camera(size=2.42, look=(0, .06, 0), el=-3)
    return 'disguise'

# ------------------------------------------------------------------ 重启
def restart(res, spp):
    A, B = srgb('#55cfff'), srgb('#c56cff')
    reset(res, spp)
    dk = iron('dk', .055, .28, edge=(.55, .75, .95)); ed = plastic('ed', (.72, .70, .82), rough=.4); bk = image_mat('bk', os.path.join(HERE, 'tex', 'back.png'), rough=.30, coat=.4)
    cr = crystal('cr', mix(A, (0, 0, .4), .80), mix(A, (0, .12, .9), .55), mix(A, (0, .7, 1), .20), strength=1.45, rough=.05, power=1.5)
    edc = metal('edc', (.25, .55, .8), (.8, .95, 1), rough=.2, glow=A, glow_strength=.6); edm = metal('edm', (.6, .3, .8), (1, .8, 1), rough=.2, glow=B, glow_strength=.7)
    def one(rim, loc, rot, sc):
        lp = rounded(1.0, 1.4, .10, 10); return group([card_obj(bk, bk, 1.0, 1.4, .03, .10, ed), tube([(x, y, 0) for x, y in lp], .020, mat=rim, cyclic=True, res=6)], loc=loc, rot=rot, scale=sc)
    one(edm, (.15, .035, -.08), (D(-6), D(-20), D(-15)), .66); one(edc, (-.13, -.02, .12), (D(-6), D(16), D(11)), .68)
    o = arc_arrow(.92, .098, D(62), D(62)-D(306), head=.44, hw=2.45, n=90); P = faceted(o, dk, cr, cut=.078, rim=.034, lift=.05)
    rot = (D(-15), D(15), 0); group(P, rot=rot, scale=1.0)
    a1, a2 = additive('a1', A, .6), additive('a2', B, .7); rng = np.random.default_rng(13); M = Euler(rot).to_matrix()
    silk(lambda u: M @ Vector((1.10*math.cos(D(70)-D(300)*u), 1.10*math.sin(D(70)-D(300)*u), 0)), 54, [a1, a1, a2], wide=.05, rng=rng, lo=.55, hi=.5)
    world()
    rig(A, B, key=400, rim=1100, fill=170, card=340)
    camera(size=2.46, look=(0, 0, 0), el=-3)
    return 'restart'

# ------------------------------------------------------------------ 绝路
def deadend(res, spp):
    A, B = srgb('#ff3c61'), srgb('#ffb14c')
    reset(res, spp)
    rng = np.random.default_rng(5)
    st = steel('st', .115, .36, wear=.03); dk = iron('dk', .050, .30, edge=(.8, .5, .5)); cr = crystal('cr', mix(A, (.15, 0, .08), .85), mix(A, (.6, 0, .04), .60), mix(A, (1, .05, .05), .30), strength=1.5, rough=.05, power=1.5); hot = glow('hot', mix(B, (1, .25, .05), .35), 9)
    hz = plastic('hz', (.75, .40, .06), rough=.45, coat=.2, edge=(1, .8, .4), wear=.03, dirt=.2, bump=.2)
    # a bulkhead of heavy plates, broken where the arrow hits it
    W = []
    hitx, hity = .28, .02
    for j, (y0, y1) in enumerate(((.62, 1.22), (.02, .58), (-.58, -.02), (-1.22, -.62))):
        W.append(box((.86, y1-y0, .62), (.90, (y0+y1)/2, 0), .035, 3, st))
        for x in (.60, 1.20):
            for y in (y0+.10, y1-.10): W.append(sphere(.040, (x, y, .315), dk, 20, 10, scale=(1, 1, .7)))
    W.append(box((.14, 2.5, .76), (.50, 0, 0), .03, 2, dk))
    for j in range(-6, 7):
        y = j*.205; W.append(extrude([[(.44, y-.050), (.56, y+.045), (.56, y+.130), (.44, y+.035)]], depth=.02, bevel=.004, segs=1, mat=hz, z=.388))
    for a_ in (68, 112, 20, 160, 205, 250, 292, 335):          # cracks, hot inside
        a = D(a_)+.2*(rng.random()-.5); p = Vector((.50, hity, .402)); pts = [p]
        for q in range(5): a += (rng.random()-.5)*.9; p = p+Vector((math.cos(a)*.055, math.sin(a)*.085, 0)); pts.append(Vector((min(.565, max(.435, p.x)), p.y, .402)))
        W.append(tube(pts, .012, mat=hot, radii=[1.3-1.1*i/5 for i in range(6)], res=3))
    group(W, loc=(0, 0, -.18), rot=(0, D(-27), 0))
    fl = along('fl', [(0, (.10, .0, .02), .25), (.30, (.62, .01, .05), .55), (.62, (1, .05, .06), .9), (.86, (1, .28, .06), 1.5), (1, (1, .70, .28), 2.4)], 1.5, 'X', .0, 1.34)
    o = faceted(arrow2d(1.42, .150, .52, .39), dk, fl, cut=.118, rim=.042, lift=.07, plate=.20)
    group(o, loc=(-1.12, -.02, .20), rot=(D(4), D(9), D(1)), scale=1.02)
    for i in range(40):
        a = D(180)+rng.normal()*.95; r = .10+.55*rng.random()**1.2; sz = .018+.060*rng.random()**2
        c = from_pydata([(0, sz*1.3, 0), (sz, -sz*.5, sz*.4), (-sz*.8, -sz*.6, sz*.5), (0, -sz*.2, -sz)], [(0, 1, 2), (0, 2, 3), (0, 3, 1), (1, 3, 2)], 'sh', (st, dk, hz)[i % 3], 1)
        c.location = (hitx+.05+r*math.cos(a), hity+r*math.sin(a)*1.25, .35+.45*rng.random()); c.rotation_euler = [rng.random()*6.28 for _ in range(3)]
    world(horizon=(.13, .07, .10))
    rig(A, srgb('#ff7a2e'), key=430, rim=900, fill=120, card=360)
    point((.25, .02, .55), mix(B, (1, .2, 0), .4), 20, .08)
    camera(size=2.36, look=(0, 0, 0), el=-5)
    return 'deadend'

# ------------------------------------------------------------------ 零化
def void(res, spp):
    A, B = srgb('#6b6cff'), srgb('#0ce8df')
    reset(res, spp)
    rng = np.random.default_rng(6); d = math.radians
    ink = (.72, .70, 1.0)
    face = foil('face', 'SA', ink, lit=.28, paper=(.016, .014, .040), rough=.28)
    rim = metal('rim', (.40, .40, .75), (.9, .9, 1), rough=.22, wear=.02, glow=A, glow_strength=.35)
    HR = .385
    hole = [(HR*(1+.045*math.sin(5*t+1)+.035*math.sin(11*t)+.05*(rng.random()-.5))*math.cos(t), HR*(1+.045*math.sin(5*t+1)+.035*math.sin(11*t)+.05*(rng.random()-.5))*math.sin(t)) for t in np.linspace(0, 2*math.pi, 64, endpoint=False)]
    c = extrude([rounded(1.24, 1.74, .13, 10), hole[::-1]], depth=.05, bevel=.010, segs=2, mat=face, smooth=30); planar_uv(c, 1.24, 1.74)
    parts = [c, tube([(x, y, 0) for x, y in rounded(1.24, 1.74, .13, 10)], .020, mat=rim, cyclic=True, res=6)]
    # what the hole has already taken
    for i in range(46):
        a = rng.random()*6.283; rr = HR*(.96+.55*rng.random()**1.5); sz = .030+.070*rng.random()**1.6
        k = rng.integers(3, 6); ph = rng.random()*6.28
        pl = [(sz*(.6+.6*rng.random())*math.cos(ph+6.283*j/k), sz*(.6+.6*rng.random())*math.sin(ph+6.283*j/k)) for j in range(k)]
        o = extrude([pl], depth=.030, bevel=.006, segs=1, mat=face if rng.random() < .6 else rim, smooth=10); planar_uv(o, 1.24, 1.74)
        o.location = (rr*math.cos(a), rr*math.sin(a), .07+.30*rng.random()); o.rotation_euler = (rng.normal()*.8, rng.normal()*.8, rng.random()*6.28); parts.append(o)
    bl = plastic('black', (0, 0, 0), rough=.9, coat=0); parts.append(sphere(.285, (0, 0, .0), bl, 48, 24, scale=(1, 1, .5)))
    ring = glow('ring', mix(A, WHITE, .55), 9); parts.append(tube([(.293*math.cos(t), .293*math.sin(t), .03) for t in np.linspace(0, 6.2832, 120, endpoint=False)], .010, mat=ring, cyclic=True, res=4))
    s1, s2, s3 = additive('s1', A, 1.0), additive('s2', mix(A, srgb('#a65cff'), .6), 1.0), additive('s3', B, .8)
    for i in range(120):
        a0 = rng.random()*6.283; r0 = .30+.34*rng.random()**1.3; span = 1.2+2.4*rng.random(); seg = []
        for q in range(46):
            u = q/45; r_ = r0*(1-u)**.9+.298*(1-(1-u)**.9); r_ = .298+(r0-.298)*(1-u)**1.4
            seg.append((r_*math.cos(a0+span*u), r_*math.sin(a0+span*u), .035+.10*(r0-.3)*math.sin(3*u)))
        parts.append(tube(seg, .0035+.006*rng.random()**2, mat=(s1, s2, s1, s3)[i % 4], radii=[max(.05, math.sin(math.pi*min(1, (q/45)**.8))) for q in range(46)], res=2))
    group(parts, rot=(d(-10), d(20), d(9)), loc=(0, .0, 0), scale=1.0)
    world(horizon=(.10, .09, .24))
    rig(A, srgb('#a65cff'), key=420, rim=1300, fill=180, card=260)
    point((.05, 0, .55), A, 9, .1)
    camera(size=2.24, look=(0, 0, 0), el=-2)
    return 'void'

# ------------------------------------------------------------------ 千术
def swap(res, spp):
    A, B = srgb('#33e8ff'), srgb('#ff47c8')
    reset(res, spp)
    d = math.radians; rng = np.random.default_rng(12)
    fa = image_mat('fa', os.path.join(HERE, 'tex', 'SA.png'), rough=.34, coat=.25, darken=.80); bk = image_mat('bk', os.path.join(HERE, 'tex', 'back.png'), rough=.30, coat=.4)
    ed = plastic('ed', (.72, .70, .82), rough=.4); edc = metal('edc', (.25, .65, .8), (.8, 1, 1), rough=.2, glow=A, glow_strength=.7); edm = metal('edm', (.7, .25, .6), (1, .8, 1), rough=.2, glow=B, glow_strength=.7)
    def one(m_, rim, loc, rot, sc):
        lp = rounded(1.0, 1.4, .10, 10)
        return group([card_obj(m_, bk, 1.0, 1.4, .03, .10, ed), tube([(x, y, 0) for x, y in lp], .018, mat=rim, cyclic=True, res=6)], loc=loc, rot=rot, scale=sc)
    one(bk, edm, (.34, .10, -.26), (d(-4), d(-24), d(-17)), .96)
    one(fa, edc, (-.30, -.08, .10), (d(-6), d(18), d(13)), 1.0)
    c1 = crystal('c1', mix(A, (0, 0, .4), .6), A, mix(A, WHITE, .6), strength=2.6); c2 = crystal('c2', mix(B, (.2, 0, .4), .6), B, mix(B, WHITE, .5), strength=2.6)
    a1, a2 = additive('a1', A, .7), additive('a2', B, .7)
    def arrow(t0, t1, mat, add, R_=1.0, zf=lambda u: 0):
        f = lambda u: Vector((R_*1.00*math.cos(t0+(t1-t0)*u), R_*.96*math.sin(t0+(t1-t0)*u), zf(u)))
        n_ = 70; tube([f(u) for u in np.linspace(0, .86, n_)], .060, mat=mat, radii=[max(.02, (i/(n_-1))**.7) for i in range(n_)], res=8)
        p, q = f(.84), (f(.90)-f(.84)).normalized()
        o = lathe([(0, -.02), (.165, -.05), (.150, -.0), (.02, .27), (0, .28)], 28, mat=mat, smooth=40); o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = q.to_track_quat('Y', 'Z'); o.location = p; o.scale = (1, 1, .6)
        for i in range(26):
            lo, hi = rng.random()*.3, .45+.45*rng.random(); off = rng.normal()*.055; oz = rng.normal()*.06; seg = []
            for k in range(40):
                u = lo+(hi-lo)*k/39; v = f(u); s_ = 1+off*math.sin(math.pi*k/39)**.6; seg.append((v.x*s_, v.y*s_, v.z+oz))
            tube(seg, .004+.006*rng.random(), mat=add, radii=[max(.05, math.sin(math.pi*k/39)) for k in range(40)], res=2)
    arrow(d(168), d(22), c1, a1, 1.0, lambda u: .42*math.sin(u*3.14)-.12)
    arrow(d(-12), d(-158), c2, a2, 1.0, lambda u: .42*math.sin(u*3.14)-.02)
    world(horizon=(.10, .09, .2))
    rig(A, B, key=300, rim=1000, fill=150, card=180)
    camera(size=2.40, look=(0, .0, 0), el=-3)
    return 'swap'

# ------------------------------------------------------------------ 强运
def fortune(res, spp):
    A, B = srgb('#ffd66b'), srgb('#54f0c4')
    reset(res, spp)
    g = gold(rough=.20, wear=.016, bright=1.05)
    em = crystal('em', (.0, .045, .030), (.006, .30, .10), (.10, .90, .34), strength=1.15, rough=.04, power=1.35); em2 = crystal('em2', (.0, .06, .03), (.02, .42, .12), (.35, 1, .5), strength=1.5, rough=.04, power=1.2)
    gem = crystal('gem', mix(A, (.6, .1, 0), .6), A, mix(A, WHITE, .6), strength=2.6)
    def heart(k):
        R = []
        for i in range(k+1):
            t = math.pi*i/k; x = 16*math.sin(t)**3; y = 13*math.cos(t)-5*math.cos(2*t)-2*math.cos(3*t)-math.cos(4*t); R.append((x/32.5, (y+17)/34*.96))
        return R[::-1]+[(-x, y) for x, y in R[1:-1]]           # point at the origin, lobes outward
    hb, hs = heart(11), heart(44); P = []; c = (0, .52)
    for i in range(4):
        L = []
        L.append(extrude([grow(hs[::-1], .030)], depth=.11, bevel=.036, segs=3, mat=g, z=0, smooth=40))
        L.append(dome(hb, [.96, .95, .70, .40], [.03, .075, .185, .215], em, 'leaf', c, 4))
        L.append(dome([(c[0]+(x-c[0])*.42, c[1]+(y-c[1])*.42) for x, y in heart(6)], [1, .55], [.205, .250], em2, 'table', c, 4))
        L.append(tube([(0, .05, .13), (0, .20, .175), (0, .34, .205)], .013, mat=g, radii=[1.3, 1.0, .4], res=4))
        P.append(group(L, rot=(D(-13), 0, D(45+90*i)), loc=(.040*math.cos(D(135+90*i)), .040*math.sin(D(135+90*i)), 0), scale=1.0))
    P.append(lathe([(0, .0), (.13, .0), (.145, .05), (.12, .10), (.085, .12), (0, .12)], 40, mat=g, axis='Z', smooth=30)); P[-1].location.z = .06
    P.append(star_mesh(4, .085, .046, .050, gem)); P[-1].location.z = .20
    P.append(tube([(.015+.36*u**2.6, -.05-1.16*u, -.03-.02*u) for u in np.linspace(0, 1, 50)], .046, mat=g, radii=[.75+.45*u**2.5 for u in np.linspace(0, 1, 50)], res=8))
    group(P, loc=(0, .15, 0), rot=(D(-7), D(13), D(6)), scale=1.06)
    world(horizon=(.10, .10, .14))
    rig(A, B, key=430, rim=1000, fill=130, card=380)
    camera(size=2.38, look=(0, .0, 0), el=-4)
    return 'fortune'

# ------------------------------------------------------------------ 天命
def destiny(res, spp):
    A, B = srgb('#ffcc62'), srgb('#ab5dff')
    reset(res, spp)
    g = gold(rough=.20, wear=.016, bright=1.05); dk = iron('dk', .05, .28)
    hot = crystal('hot', mix(A, (1, .2, 0), .35), A, mix(A, WHITE, .75), strength=2.0, rough=.10)
    vio = crystal('vio', mix(B, (0, 0, 0), .6), B, mix(B, WHITE, .65), strength=3.0)
    st = group([star_mesh(4, [1.02, .76, 1.02, .76], .205, .27, g)], loc=(0, 0, .0), rot=(math.radians(-6), math.radians(10), math.radians(-8)))
    group([star_mesh(4, .50, .13, .17, hot, rot=math.pi/4)], loc=(0, 0, .02), rot=(math.radians(-6), math.radians(10), math.radians(-8)))
    sphere(.115, (0, 0, .25), hot, 40, 20)
    def ring(R, w, mat, rot, ticks=0, flat=.34):
        ps = []
        prof = [(R-w, -w*flat), (R+w, -w*flat), (R+w, w*flat), (R-w, w*flat), (R-w, -w*flat)]
        ps.append(lathe(prof, 160, mat=mat, name='ring', axis='Z', smooth=25, close=False))
        for i in range(ticks):
            a = 2*math.pi*i/ticks; L = .05 if i % 3 else .10
            ps.append(box((L, .016, w*flat*2.6), (R*math.cos(a), R*math.sin(a), 0), .004, 1, mat, rot=(0, 0, a)))
        return group(ps, rot=rot)
    ring(.80, .050, g, (math.radians(66), math.radians(10), math.radians(-24)), 36)
    ring(.93, .020, dk, (math.radians(62), math.radians(-22), math.radians(30)))
    for a, R_, sz, rt in ((.55, .80, .085, (66, 10, -24)), (3.5, .93, .062, (62, -22, 30)), (5.4, .93, .045, (62, -22, 30))):
        m = Euler([math.radians(v) for v in rt]).to_matrix(); p = m @ Vector((R_*math.cos(a), R_*math.sin(a), 0)); sphere(sz, p, vio, 32, 16)
    world(horizon=(.13, .09, .24))
    rig(A, B, key=420, rim=1000, fill=180, card=420)
    point((0, 0, .8), A, 10, .1)
    camera(size=2.24, look=(0, 0, 0), el=-3)
    return 'destiny'

# ------------------------------------------------------------------ 终局
def endgame(res, spp):
    A, B = srgb('#ff9d47'), srgb('#ff4a2e')
    reset(res, spp)
    dk = iron('dk', .060, .32, edge=(.85, .62, .48)); g = gold(rough=.24); st = steel('st', .36, .22, wear=.018); rope = plastic('rope', (.20, .12, .06), rough=.8, coat=0)
    hot = glow('hot', mix(A, (1, .35, .08), .3), 7); P = []
    for s in (-1, 1):
        P.append(box((.17, 2.28, .24), (s*.66, .06, 0), .030, 3, dk)); P.append(box((.05, 1.86, .07), (s*.585, .12, .125), .010, 1, g))
        P.append(box((.30, .12, .36), (s*.66, -1.06, .02), .025, 2, g)); P.append(lathe([(0, 0), (.10, .02), (.125, .09), (.07, .17), (.10, .22), (0, .34)], 8, mat=g, smooth=10)); P[-1].location = (s*.66, 1.26, 0)
        P.append(box((.14, .62, .14), (s*.90, -.86, .0), .02, 2, dk, rot=(0, 0, D(s*32))))
    P.append(box((1.66, .20, .30), (0, 1.14, 0), .035, 3, dk)); P.append(box((1.70, .050, .34), (0, 1.255, 0), .015, 2, g)); P.append(box((1.66, .15, .32), (0, -1.06, 0), .030, 3, dk))
    P.append(lathe([(.060, -.06), (.120, -.06), (.120, -.03), (.085, 0), (.120, .03), (.120, .06), (.060, .06)], 40, mat=g, axis='Z', close=False)); P[-1].location = (0, 1.14, .21)
    P.append(tube([(-.10, 1.14, .21), (-.10, .84, .13)], .020, mat=rope, res=5)); P.append(tube([(.10, 1.14, .21), (.10, .84, .13)], .020, mat=rope, res=5))
    # the blade: a weight, a slanted plate, an edge that glows
    P.append(box((1.10, .22, .17), (0, .76, .02), .030, 3, dk)); P.append(box((.70, .05, .03), (0, .76, .115), .008, 1, g))
    top, l, r_ = .68, .12, -.40
    bl = [(-.53, l), (.53, r_), (.53, top), (-.53, top)]; P.append(extrude([bl], depth=.075, bevel=.014, segs=2, mat=st, z=.02))
    dx, dy = 1.06, r_-l; L = math.hypot(dx, dy); nx, ny = -dy/L, dx/L
    bev = [(-.53, l), (.53, r_), (.53, r_+.15), (-.53, l+.15)]; P.append(extrude([bev], depth=.085, bevel=.040, segs=1, mat=st, z=.022, smooth=5))
    P.append(tube([(-.53, l-.006, .025), (.53, r_-.006, .025)], .0175, mat=hot, res=5))
    o = extrude(suit('S', .30), depth=.03, bevel=.010, segs=2, mat=g, z=.065); o.location.x = .02; o.location.y = .33; P.append(o)
    # the block below
    for s in (1, -1):
        c = [(.58, s*.19), (.58, 0), (.185, 0)]+[(.185*math.cos(t), s*.185*math.sin(t)) for t in np.linspace(0, math.pi, 22)][1:-1]+[(-.185, 0), (-.58, 0), (-.58, s*.19)]
        ob = extrude([c if s < 0 else c[::-1]], depth=.20, bevel=.020, segs=2, mat=dk, z=.02); ob.location.y = -.74+s*.012; P.append(ob)
    for x in (-.40, .40): P.append(sphere(.040, (x, -.64, .13), g, 20, 10)); P.append(sphere(.040, (x, -.84, .13), g, 20, 10))
    group(P, loc=(0, -.06, 0), rot=(0, D(-20), 0), scale=.84)
    world(horizon=(.13, .08, .08))
    rig(A, B, key=430, rim=1300, fill=110, card=420)
    point((.0, -.28, .50), mix(A, (1, .3, 0), .4), 16, .1)
    camera(size=2.44, look=(0, .03, 0), el=6)
    return 'endgame'
