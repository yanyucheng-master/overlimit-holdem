"""The nine skills that exist only at the multiplayer table."""
from pieces import *

# ------------------------------------------------------------------ 喜上眉梢
def sweep(res, spp):
    """Plum blossom on a dark bough, a pale moon behind."""
    A, B = srgb('#ff6f8f'), srgb('#ffd98a')
    reset(res, spp); rng = np.random.default_rng(7)
    g = gold(rough=.20, wear=.016, bright=1.05); bark = metal('bark', (.060, .032, .030), (.95, .55, .40), rough=.46, wear=.035, gain=5, dirt=.22, scratch=.35, scale=1.2)
    m, n = material('petal'); uvn = n('ShaderNodeUVMap'); uvn.uv_map = 'UVMap'; sp = n('ShaderNodeSeparateXYZ', {0: uvn.outputs[0]}); lw = n('ShaderNodeLayerWeight', {'Blend': .45})
    vein = n('ShaderNodeTexWave', {'Vector': n('ShaderNodeMapping', {'Vector': uvn.outputs[0], 'Scale': (5.5, .25, 1)}), 'Scale': 1.0, 'Distortion': 2.5, 'Detail': 3.0})
    f = n.math('ADD', sp.outputs['Y'], n.math('MULTIPLY', n.math('SUBTRACT', vein.outputs[1], .5), .16))
    col = n.ramp(f, [(.0, (.30, .002, .022)), (.30, (.72, .020, .085)), (.72, (.95, .16, .25)), (1.0, (1.0, .56, .58))])
    petal_m = finish(m, n, n('ShaderNodeBsdfPrincipled', {'Base Color': col, 'Roughness': .36, 'Coat Weight': .45, 'Coat Roughness': .12, 'Subsurface Weight': .35, 'Subsurface Scale': .10, 'Subsurface Radius': (1, .25, .2), 'Emission Color': col, 'Emission Strength': n.math('ADD', .10, n.math('MULTIPLY', lw.outputs['Facing'], .45))}))
    def petal(R, cup, curl_, seed):
        r_ = np.random.default_rng(seed); ph = r_.random()*6.28; nu, nv = 22, 18; vs, fs, uvs = [], [], []
        for i in range(nu+1):
            u = i/nu; w = math.sqrt(max(0, 1-(2*(u**.86)-1)**2))**.9*.56+.02
            for j in range(nv+1):
                v = 2*j/nv-1; x = v*w; y = u*(1-.055*math.exp(-(v/.16)**2)*u**6)
                z = cup*(u**1.7)*.62+.55*cup*v*v*w*2+curl_*max(0, u-.72)**2*-4+.018*math.sin(7*v+ph)*u*u
                vs.append((x*R, y*R, z*R)); uvs.append((j/nv, u))
        for i in range(nu):
            for j in range(nv): a = i*(nv+1)+j; fs.append((a, a+1, a+nv+2, a+nv+1))
        me = bpy.data.meshes.new('petal'); me.from_pydata(vs, [], fs); me.update(); uv = me.uv_layers.new(name='UVMap')
        for lp in me.loops: uv.data[lp.index].uv = uvs[lp.vertex_index]
        o = link(me, 'petal', petal_m, 180); s_ = o.modifiers.new('t', 'SOLIDIFY'); s_.thickness = .016*R; s_.offset = 0; return o
    def blossom(R, loc, rot, cup=.62, seed=0, stamens=22):
        P = []
        for i in range(5):
            o = petal(R*(.96+.08*((i*7) % 3)/2), cup, .35, seed*10+i); o.rotation_euler = (0, D(4*(1 if i % 2 else -1)), D(72*i)); o.location.z = .012*R*(i % 2); P.append(o)
        P.append(sphere(.085*R, (0, 0, .06*R), g, 20, 10, scale=(1, 1, .7)))
        for i in range(stamens):
            a = 6.2832*i/stamens+.1*rng.random(); L = R*(.34+.16*rng.random()); h = R*(.34+.12*rng.random()); pts = [(L*u**1.25*math.cos(a), L*u**1.25*math.sin(a), h*u+.05*R) for u in np.linspace(0, 1, 9)]
            P.append(tube(pts, .0085*R/.6, mat=g, res=2)); P.append(sphere(.026*R/.6, pts[-1], g, 10, 6))
        return group(P, loc=loc, rot=tuple(D(v) for v in rot))
    def bough(pts, r0, r1, seed=0):
        r_ = np.random.default_rng(seed); P = [Vector(p) for p in pts]; out = []
        for i in range(len(P)-1):
            p0, p1, p2, p3 = P[max(i-1, 0)], P[i], P[i+1], P[min(i+2, len(P)-1)]
            for q in range(10): t = q/10; out.append(.5*((2*p1)+(p2-p0)*t+(2*p0-5*p1+4*p2-p3)*t*t+(3*p1-p0-3*p2+p3)*t**3))
        out.append(P[-1]); k = len(out); return tube(out, 1.0, mat=bark, radii=[(r0+(r1-r0)*i/(k-1))*(1+.22*(r_.random()-.5)+(.25 if i % 10 == 0 else 0)) for i in range(k)], res=7)
    bough([(-1.45, -.98, -.10), (-.95, -.62, -.05), (-.55, -.58, .0), (-.10, -.25, -.12), (.30, .12, -.16), (.62, .58, -.05), (.98, .80, .0), (1.45, 1.10, .0)], .095, .040, 1)
    bough([(-.55, -.58, 0), (-.20, -.78, .06), (.25, -.74, .08), (.62, -.92, .05), (.95, -.86, .05)], .050, .018, 2)
    bough([(.30, .12, -.16), (.20, .50, -.10), (-.08, .78, -.05), (-.12, 1.08, 0)], .042, .016, 3); bough([(.62, .58, -.05), (.95, .42, .05), (1.10, .12, .08)], .030, .012, 4)
    blossom(.66, (-.14, -.04, .20), (-14, 10, 12), .60, 1); blossom(.40, (.68, .62, .12), (-22, -18, 40), .78, 2, 16); blossom(.33, (.66, -.78, .18), (-6, 18, -25), .80, 3, 14); blossom(.24, (-.14, .98, .08), (-30, 10, 10), 1.15, 4, 10)
    for x, y, r in ((1.11, .07, .078), (.97, -.84, .066), (-.80, -.44, .074), (.02, .70, .060)):
        P = [sphere(r, (0, 0, 0), plastic(f'bud{x}', (.80, .035, .10), rough=.35, coat=.5, edge=(1, .6, .6), dirt=.08), 24, 12, scale=(1, 1.15, 1)), sphere(r*.72, (0, -r*.72, 0), bark, 16, 8)]; group(P, loc=(x, y, .10), rot=(0, 0, D(-35)))
    world(horizon=(.10, .08, .17))
    rig(A, srgb('#6f7bff'), key=430, rim=900, fill=150, card=340)
    point((-.12, -.02, .75), B, 5, .08)
    camera(size=2.36, look=(0, 0, 0), el=-3); return 'sweep'

# ------------------------------------------------------------------ 外星来电
def alien(res, spp):
    A, B = srgb('#7dffa8'), srgb('#8d7bff')
    reset(res, spp)
    st = steel('st', .30, .22, wear=.020); dk = metal('dk', (.050, .060, .110), (.55, .75, .85), rough=.26, wear=.02, gain=6, dirt=.16, scratch=.08); g = glow('lamp', mix(A, WHITE, .35), 9); ln = glow('ln', A, 5)
    bk = plastic('bk', (.72, .70, .82), rough=.4); fa = image_mat('fa', os.path.join(HERE, 'tex', 'SQ.png'), rough=.36, coat=.3, darken=.85); edc = metal('edc', (.25, .8, .5), (.8, 1, .9), rough=.2, glow=A, glow_strength=.9)
    P = [lathe([(0, -.215), (.20, -.205), (.34, -.165), (.55, -.100), (.86, -.030), (1.0, .0), (1.015, .022), (1.0, .045), (.84, .090), (.62, .150), (.46, .205), (.42, .215), (0, .215)], 128, mat=st, smooth=18)]
    P.append(lathe([(.30, -.185), (.60, -.096), (.62, -.115), (.36, -.205), (.30, -.205)], 96, mat=dk, smooth=18, close=False))
    gl = glass('dome', (.70, 1.0, .82), .02, 1.28); ball = sphere(.415, (0, .20, 0), gl, 64, 32, scale=(1, .92, 1)); bm = bmesh.new(); bm.from_mesh(ball.data); bmesh.ops.delete(bm, geom=[f_ for f_ in bm.faces if f_.calc_center_median().y < .0], context='FACES'); bm.to_mesh(ball.data); bm.free(); P.append(ball)
    # the caller, a silhouette in green light
    hd = plastic('hd', (.16, .62, .30), rough=.35, coat=.5, edge=(.7, 1, .8), dirt=.10, emission=(.10, .9, .35), strength=.55); ey = plastic('ey', (.004, .004, .010), rough=.06, coat=1.0)
    P.append(sphere(.150, (0, .375, .02), hd, 32, 20, scale=(1.0, 1.12, .92))); P.append(sphere(.085, (0, .255, .035), hd, 24, 12, scale=(.95, .9, .9)))
    for s in (-1, 1): P.append(sphere(.060, (s*.066, .345, .128), ey, 20, 12, scale=(.72, 1.15, .5))); P[-1].rotation_euler = (0, D(s*22), D(s*-24))
    P.append(tube([(.445*math.cos(t), .212, .445*math.sin(t)) for t in np.linspace(0, 6.2832, 96, endpoint=False)], .024, mat=dk, cyclic=True, res=6)); P.append(tube([(1.012*math.cos(t), .022, 1.012*math.sin(t)) for t in np.linspace(0, 6.2832, 128, endpoint=False)], .012, mat=ln, cyclic=True, res=4))
    for i in range(18):
        a = 6.2832*i/18+.1; P.append(sphere(.040, (.735*math.cos(a), .128, .735*math.sin(a)), g, 16, 10)); P.append(tube([((.735+.052*math.cos(t))*math.cos(a), .120+.0*t, (.735+.052*math.cos(t))*math.sin(a)+.052*math.sin(t)) for t in np.linspace(0, 6.28, 20, endpoint=False)], .010, mat=dk, cyclic=True, res=3))
    P.append(lathe([(0, -.212), (.19, -.208), (.17, -.235), (0, -.235)], 48, mat=g, smooth=30))
    group(P, loc=(0, .46, 0), rot=(D(17), 0, D(-7)), scale=1.0)
    bm1 = grad_add('b1', A, .60, 'Y', .30, -1.35); bm2 = grad_add('b2', mix(A, WHITE, .4), .55, 'Y', .30, -1.25)
    lathe([(.14, .25), (.70, -1.30)], 96, mat=bm1, smooth=60, close=False); lathe([(.08, .25), (.42, -1.30)], 96, mat=bm2, smooth=60, close=False)
    for y, r, w in ((-.20, .30, .005), (-.52, .43, .006), (-.86, .56, .007)): tube([(r*math.cos(t), y, r*math.sin(t)) for t in np.linspace(0, 6.2832, 96, endpoint=False)], w, mat=additive(f'r{y}', A, 1.6), cyclic=True, res=3)
    lp = rounded(1.0, 1.4, .10, 10)
    group([card_obj(fa, bk, 1.0, 1.4, .03, .10, bk), tube([(x, y, 0) for x, y in lp], .018, mat=edc, cyclic=True, res=6)], loc=(.0, -.54, .12), rot=(D(-16), D(14), D(8)), scale=.66)
    world(horizon=(.09, .08, .17))
    rig(A, B, key=400, rim=1100, fill=160, card=320)
    point((0, .0, .25), A, 14, .15); point((.10, 1.02, .22), mix(A, WHITE, .3), 7, .05); spare(('key', 'card'), [ball])
    camera(size=2.40, look=(0, -.02, 0), el=-3); return 'alien'

# ------------------------------------------------------------------ 商业保险
def insurance(res, spp):
    A, B = srgb('#6fc8ff'), WHITE
    reset(res, spp)
    g = gold(rough=.20, wear=.016); m, n = material('silk'); tc = n('ShaderNodeTexCoord'); lw = n('ShaderNodeLayerWeight', {'Blend': .4}); em_, bev = edge_mask(n, .02, 5); uvn = n('ShaderNodeUVMap'); uvn.uv_map = 'UVMap'; su = n('ShaderNodeSeparateXYZ', {0: uvn.outputs[0]})
    alt = n.ramp(su.outputs['X'], [(0, (.010, .085, .42)), (.5, (.55, .74, .95))], 'CONSTANT'); col = n.mixc(n.math('MULTIPLY', n.math('POWER', lw.outputs['Facing'], 2.5), .6), alt, A)
    silk_m = finish(m, n, n('ShaderNodeBsdfPrincipled', {'Base Color': col, 'Roughness': .30, 'Coat Weight': .6, 'Coat Roughness': .08, 'Sheen Weight': .2, 'Emission Color': col, 'Emission Strength': .10}))
    body, ins = std_chip(A, strength=1.2)
    N_, M_ = 8, 14; R, H = 1.06, .62; vs, fs, uvs = [], [], []
    seg = 16; nth = N_*seg
    for i in range(M_+1):
        u = i/M_
        for j in range(nth):
            t = j/seg; k = t-math.floor(t); sag = math.sin(math.pi*k); a = 2*math.pi*t/N_
            r = R*math.sin(u*1.50)/math.sin(1.50)*(1-.075*sag*u**1.5); y = H*(math.cos(u*1.50)-math.cos(1.50))/(1-math.cos(1.50))+.11*sag*u**3.0-.020*sag*u; vs.append((r*math.cos(a), y, r*math.sin(a)))
    for i in range(M_):
        for j in range(nth): j2 = (j+1) % nth; fs.append((i*nth+j, i*nth+j2, (i+1)*nth+j2, (i+1)*nth+j))
    me = bpy.data.meshes.new('canopy'); me.from_pydata(vs, [], fs); me.update(); uv = me.uv_layers.new(name='UVMap')
    for p_ in me.polygons:
        j = p_.index % nth; c_ = ((j//seg) % 2)*.75+.1
        for li in p_.loop_indices: uv.data[li].uv = (c_, .5)
    o = link(me, 'canopy', silk_m, 50); s_ = o.modifiers.new('t', 'SOLIDIFY'); s_.thickness = .014; P = [o]
    for k in range(N_):
        a = 2*math.pi*k/N_; rib = [(R*math.sin(u*1.50)/math.sin(1.50)*math.cos(a)*1.006, H*(math.cos(u*1.50)-math.cos(1.50))/(1-math.cos(1.50))+.012, R*math.sin(u*1.50)/math.sin(1.50)*math.sin(a)*1.006) for u in np.linspace(0, 1, 24)]; P.append(tube(rib, .014, mat=g, res=4)); P.append(sphere(.028, rib[-1], g, 14, 8))
    P.append(tube([tuple(vs[M_*nth+j]) for j in range(nth)], .010, mat=g, cyclic=True, res=3))
    P.append(lathe([(0, .0), (.045, .0), (.060, .03), (.030, .07), (.024, .17), (0, .22)], 24, mat=g, smooth=30)); P[-1].location = (0, H-.01, 0)
    hook = [(0, H-.05, 0), (0, -.72, 0)]+[(.13-.13*math.cos(t), -.72-.13*math.sin(t), 0) for t in np.linspace(0, math.pi, 20)][1:]+[(.26, -.66, 0)]; P.append(tube(hook, .030, mat=g, res=7))
    group(P, loc=(-.03, .24, 0), rot=(D(14), 0, D(12)), scale=1.0)
    for i in range(5): group(chip(body, ins, g, g, T=.34), loc=(.66+.014*(-1)**i, -1.00+.108*i, .16), rot=(D(-76), .5*i, 0), scale=.31)
    for i in range(3): group(chip(body, ins, g, g, T=.34), loc=(-.36-.012*(-1)**i, -1.00+.108*i, .16), rot=(D(-76), .7*i+.2, 0), scale=.31)
    world(horizon=(.08, .10, .19))
    rig(A, srgb('#5a6cff'), key=430, rim=1000, fill=170, card=400)
    camera(size=2.40, look=(0, .0, 0), el=-4); return 'insurance'

# ------------------------------------------------------------------ 压轴
def lastact(res, spp):
    A, B = srgb('#ff8fd0'), srgb('#8f7bff')
    reset(res, spp)
    g = gold(rough=.20, wear=.018); vel = velvet('vel', (.34, .010, .115), (1.0, .30, .52)); lin = velvet('lin', (.22, .006, .08), (.9, .25, .45)); dk = plastic('floor', (.020, .010, .040), rough=.12, coat=1.0)
    def drape(s):
        """Gathered at the side by a cord, falling open towards the middle."""
        W0 = .92
        def fn(u, v):
            y = 1.16-2.10*(1-v); t = 1-v                                   # t runs down from the rail
            k = math.exp(-((t-.60)/.17)**2); w = W0*(1-.62*k)*(1-.10*t)+.0; w = w*(1.0 if t < .60 else 1-.10*(1-k))
            x = -1.30+w*u+.05*k; z = .060*(1-.5*k)*math.sin(u*6.2832*5.5+.8*t)+.030*math.sin(u*6.2832*2.3+2.2*t)+.10*(1-u)*0; return (s*x, y, z+.10*k)
        return sheet_mesh(1, 1, vel, fn, nx=150, ny=60, t=.018)
    for s in (-1, 1):
        drape(s); y = 1.16-2.10*.60
        tube([(s*(-1.34+.40*u), y+.10*(u-.5)*-1, .16+.10*math.sin(u*3.14)) for u in np.linspace(0, 1, 20)], .036, mat=g, res=6)
        tx = s*(-1.34+.40); sphere(.058, (tx, y-.05, .17), g, 20, 12); lathe([(0, 0), (.040, 0), (.052, -.10), (.060, -.24), (0, -.24)], 18, mat=g, smooth=20).location = (tx, y-.08, .17)
    # pelmet with scallops
    top = []
    for i in range(5):
        x0 = -1.10+.55*i
        top.append(sheet_mesh(1, 1, lin, lambda u, v, x0=x0: (x0+.58*(u-.5), 1.20-.10*(1-v)-.30*(1-v)*math.sin(math.pi*u)**.8, .22+.10*math.sin(math.pi*u)+.030*math.sin((1-v)*9.5)*math.sin(math.pi*u)), nx=40, ny=26, t=.016))
        tube([(x0+.58*(u-.5), 1.10-.30*math.sin(math.pi*u)**.8, .225+.10*math.sin(math.pi*u)+.030*math.sin(9.5)*math.sin(math.pi*u)) for u in np.linspace(0, 1, 30)], .020, mat=g, res=4)
    box((3.0, .09, .30), (0, 1.20, .12), .02, 2, g)
    # the stage and what it was all for
    lathe([(0, 0), (.80, 0), (.83, -.02), (.83, -.10), (.80, -.12), (0, -.12)], 96, mat=dk, smooth=25).location = (0, -.76, 0)
    for y, r in ((-.768, .832), (-.875, .832)): tube([(r*math.cos(t), y, r*math.sin(t)) for t in np.linspace(0, 6.2832, 128, endpoint=False)], .014, mat=g, cyclic=True, res=5)
    fc = foil('fc', 'SA', LEAF, lit=.55, sweep=.34); rim_ = metal('rh', (1.0, .70, .32), (1, .95, .75), rough=.18, wear=.02, glow=(1.0, .55, .18), glow_strength=.95); bk = plastic('bk', (.02, .016, .05), rough=.35)
    lp = rounded(1.0, 1.4, .10, 10); ace = card_obj(fc, bk, 1.0, 1.4, .03, .10, rim_); group([ace, tube([(x, y, 0) for x, y in lp], .022, mat=rim_, cyclic=True, res=6)], loc=(0, -.16, .18), rot=(D(-4), D(13), D(3)), scale=.74)
    cone = grad_add('cone', mix(A, WHITE, .55), .62, 'Y', 1.10, -1.00); half(lathe([(.07, 1.20), (.74, -.76)], 96, mat=cone, smooth=60, close=False), lambda c: c.z < .0)
    cone2 = grad_add('cone2', mix(A, WHITE, .8), .55, 'Y', 1.10, -.95); half(lathe([(.04, 1.20), (.44, -.76)], 96, mat=cone2, smooth=60, close=False), lambda c: c.z < .0)
    world(horizon=(.11, .07, .16))
    rig(A, B, key=330, rim=700, fill=150, card=260)
    area((0, 2.6, .9), (0, -.6, .1), size=.5, color=mix(A, WHITE, .7), power=260, spread=60, name='spot'); point((0, -.30, -.35), A, 26, .2); spare(('spot', 'card'), [ace]+top)
    camera(size=2.40, look=(0, .03, 0), el=-5); return 'lastact'

# ------------------------------------------------------------------ 悬赏
def bounty(res, spp):
    A, B = srgb('#ff7a45'), srgb('#ffd08a')
    reset(res, spp); rng = np.random.default_rng(5)
    g = gold(rough=.20, wear=.018); pa = image_mat('pa', os.path.join(HERE, 'tex', 'wanted.png'), rough=.72, coat=0, darken=.80); bk = plastic('pb', (.45, .30, .15), rough=.8, coat=0)
    eye_ = glow('eye', mix(B, (1, .35, .05), .4), 8); W_, H_ = 1.34, 1.74
    jag = [np.interp(np.linspace(0, 1, 61), np.linspace(0, 1, 16), rng.random(16)*.030+.008) for _ in range(4)]
    def mask(u, v): i, j = int(u*60), int(v*60); return u > jag[0][j]*.9 and u < 1-jag[1][j]*.9 and v > jag[2][i]*1.3 and v < 1-jag[3][i]*.9 and not (u > .80 and v < .10+(u-.80)*.55 and v < .16)
    def fn(u, v):
        x, y = (u-.5)*W_, (v-.5)*H_; z = .035*math.sin(u*5+v*2)+.030*math.sin(v*6-1); d = max(0, (u-.5)+(.34-v)*1.0-.18); z += .55*d*d*2.2; e = max(0, (.5-u)+(.26-v)*1.0-.26); z += .9*e*e; return (x, y, z)
    P = [sheet_mesh(W_, H_, pa, fn, nx=110, ny=140, t=.012, back=bk, mask=mask)]
    # a gold nail with a spade for a head
    P += [lathe([(0, 0), (.10, 0), (.125, .02), (.125, .05), (.10, .07), (0, .07)], 48, mat=g, axis='Z', smooth=25)]; P[-1].location = (0, H_/2-.085, .045); s_ = extrude(suit('S', .155), depth=.05, bevel=.014, segs=3, mat=g); s_.location = (0, H_/2-.085, .13); P.append(s_)
    group(P, loc=(-.10, .14, -.10), rot=(D(-5), D(13), D(5)), scale=.98)
    # the price
    sp_ = [suit('S', .46)]
    group(coin(.44, .13, g, emblem=sp_), loc=(.56, -.50, .46), rot=(D(-8), D(-21), D(-8)), scale=1.0)
    for i in range(5): o = group(coin(.30, .11, g), loc=(.16+.02*(-1)**i, -.98+.10*i, .36), rot=(D(-76), .4*i, 0), scale=.98)
    for i in range(3): o = group(coin(.30, .11, g), loc=(.80-.02*(-1)**i, -1.0+.10*i, .28), rot=(D(-76), .6*i, 0), scale=.94)
    group(coin(.24, .09, g, emblem=[suit('S', .24)]), loc=(-.36, -.84, .42), rot=(D(-26), D(-16), D(16)), scale=1.0); area((.6, 1.2, 4.0), (.3, -.8, .3), size=1.4, color=(1, .86, .62), power=70, name='coins')
    world(horizon=(.12, .08, .09))
    rig(A, srgb('#ff5a3a'), key=430, rim=1000, fill=130, card=360)
    camera(size=2.36, look=(0, -.02, 0), el=-5); return 'bounty'

# ------------------------------------------------------------------ 亮牌
def opencard(res, spp):
    """Turned over in one move: backs fading behind it, the face in full light."""
    A, B = srgb('#7df0ff'), WHITE
    reset(res, spp)
    fa = image_mat('fa', os.path.join(HERE, 'tex', 'HA.png'), rough=.34, coat=.35, darken=.95); bk = image_mat('bk', os.path.join(HERE, 'tex', 'back.png'), rough=.30, coat=.4); ed = plastic('ed', (.85, .84, .92), rough=.35)
    edc = metal('edc', (.45, .90, 1.0), (.9, 1, 1), rough=.18, glow=mix(A, WHITE, .25), glow_strength=2.2); edd = metal('edd', (.20, .45, .60), (.7, .95, 1), rough=.2, glow=A, glow_strength=.5)
    lp = rounded(1.0, 1.4, .10, 10)
    def one(f_, b_, rim, loc, rot, sc, w=.020): return group([card_obj(f_, b_, 1.0, 1.4, .03, .10, ed), tube([(x, y, 0) for x, y in lp], w, mat=rim, cyclic=True, res=6)], loc=loc, rot=tuple(D(v) for v in rot), scale=sc)
    one(bk, fa, edd, (-.66, .05, -.55), (-4, 52, 6), .98, .016); one(bk, fa, edd, (-.40, .03, -.40), (-4, 74, 5), 1.02, .014)
    one(fa, bk, edc, (.16, -.02, .16), (-6, -13, -4), 1.16)
    a1, a2 = additive('a1', A, .9), additive('a2', mix(A, WHITE, .6), .9); rng = np.random.default_rng(6)
    for i in range(20):        # the turn itself
        y = (rng.random()-.5)*1.6; r = .52+.16*rng.random(); a0 = D(150+30*rng.random()); L = D(70+80*rng.random()); tube([(-.10+r*1.25*math.cos(a0-L*u), y+.10*u, -.10+r*.9*math.sin(a0-L*u)*-1) for u in np.linspace(0, 1, 30)], .0035+.006*rng.random(), mat=(a1, a1, a2)[i % 3], radii=[max(.04, math.sin(math.pi*u)) for u in np.linspace(0, 1, 30)], res=2)
    for a, r0, r1, w in ((62, 1.06, 1.30, .020), (40, 1.00, 1.26, .024), (18, .98, 1.20, .018), (80, 1.10, 1.28, .014), (-4, .98, 1.14, .012)):
        tube([(.16+r0*math.cos(D(a))*.92, -.02+r0*math.sin(D(a)), .2), (.16+r1*math.cos(D(a))*.92, -.02+r1*math.sin(D(a)), .2)], w, mat=glow(f'ray{a}', mix(A, WHITE, .45), 7), radii=[1.0, .25], res=5)
    world(horizon=(.10, .13, .19))
    rig(A, srgb('#5a8cff'), key=300, rim=1500, fill=170, card=190)
    point((.1, 0, -.35), A, 60, .2)
    camera(size=2.40, look=(.0, .0, 0), el=-3); return 'opencard'

# ------------------------------------------------------------------ 最佳观众
def spectate(res, spp):
    """Opera glasses; the table shows in them."""
    A, B = srgb('#ffb5d8'), srgb('#ffe9b0')
    reset(res, spp)
    g = gold(rough=.19, wear=.018, bright=1.03); dk = metal('en', (.110, .012, .070), (1, .55, .75), rough=.22, wear=.018, gain=6, dirt=.14, scratch=.05, coat=.8); nl = metal('nl', (.9, .78, .70), (1, 1, .95), rough=.25)
    P = []
    m, n = material('lens'); tc = n('ShaderNodeTexCoord'); sp = n('ShaderNodeSeparateXYZ', {0: tc.outputs['Object']}); rr = n.math('SQRT', n.math('ADD', n.math('MULTIPLY', sp.outputs['X'], sp.outputs['X']), n.math('MULTIPLY', sp.outputs['Y'], sp.outputs['Y']))); u = n.math('DIVIDE', rr, .40)
    nz = n('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': 3.0, 'Detail': 4.0, 'Distortion': 1.6}); dia = n.math('ADD', n.math('MULTIPLY', n.math('ADD', sp.outputs['X'], sp.outputs['Y']), .9), n.math('MULTIPLY', n.math('SUBTRACT', nz.outputs[0], .5), .5))
    col = n.ramp(n.math('ADD', dia, .5), [(.05, (.16, .01, .30)), (.45, (.80, .07, .42)), (.80, (1.0, .48, .52)), (1, (1, .85, .60))]); sh = n.ramp(u, [(0, 1.0), (.70, .70), (1.0, .06)])
    lens = finish(m, n, n('ShaderNodeBsdfPrincipled', {'Base Color': (.05, .01, .05), 'Roughness': .03, 'Coat Weight': 1.0, 'Coat Roughness': .01, 'Specular IOR Level': .9, 'Emission Color': col, 'Emission Strength': n.math('MULTIPLY', sh, 1.05)}))
    lenses = []
    for s in (-1, 1):
        Q = [lathe([(.0, -.92), (.20, -.92), (.255, -.90), (.262, -.84), (.235, -.80), (.245, -.50), (.30, -.34), (.345, -.16), (.375, -.06), (.375, .02)], 96, mat=dk, axis='Z', smooth=22, close=False)]
        Q.append(lathe([(.345, .0), (.435, .0), (.460, .03), (.460, .10), (.435, .135), (.392, .135), (.365, .09), (.345, .0)], 128, mat=g, axis='Z', smooth=25, close=False)); Q.append(lathe([(0, .065), (.18, .055), (.30, .030), (.372, .0), (.372, -.03), (0, -.03)], 96, mat=lens, axis='Z', smooth=60)); lenses.append(Q[-1])
        for z, r, w in ((-.30, .318, .016), (-.50, .250, .018), (-.84, .264, .020)): Q.append(tube([(r*math.cos(t), r*math.sin(t), z) for t in np.linspace(0, 6.2832, 72, endpoint=False)], w, mat=g, cyclic=True, res=5))
        for i in range(36): a = 6.2832*i/36; Q.append(sphere(.0165, (.448*math.cos(a), .448*math.sin(a), .118), g, 10, 6))
        e = extrude(suit('S', .30), depth=.006, bevel=.002, segs=1, mat=glow('se', (1, .92, .80), 2.6)); e.location = (-.02, .0, .066); Q.append(e)
        P.append(group(Q, loc=(s*.475, 0, 0), rot=(0, D(s*-1), 0)))
    for y, z in ((.15, -.10), (-.15, -.44)): P.append(box((.52, .085, .085), (0, y, z), .022, 3, g))
    P.append(lathe([(0, -.24), (.070, -.24), (.085, -.20), (.085, .20), (.070, .24), (0, .24)], 20, mat=g, smooth=8)); P[-1].location = (0, .0, -.26)
    for i in range(7): P.append(tube([(.088*math.cos(t), -.15+.05*i, -.26+.088*math.sin(t)) for t in np.linspace(0, 6.28, 24, endpoint=False)], .010, mat=g, cyclic=True, res=3))
    # the handle
    h = lathe([(0, 0), (.050, 0), (.062, .04), (.040, .09), (.046, .22), (.060, .52), (.066, .74), (.052, .80), (.076, .85), (.050, .91), (0, .93)], 32, mat=nl, smooth=35); ob = group([h]+[tube([(r*math.cos(t), y, r*math.sin(t)) for t in np.linspace(0, 6.28, 32, endpoint=False)], .012, mat=g, cyclic=True, res=4) for y, r in ((.04, .064), (.09, .046), (.79, .060), (.85, .078))], loc=(.84, -.20, -.10), rot=(D(6), 0, D(-163)), scale=.88); P.append(ob)
    group(P, loc=(-.13, .10, .10), rot=(D(-13), D(27), D(12)), scale=1.12)
    world(horizon=(.13, .08, .15))
    rig(A, srgb('#a65cff'), key=430, rim=1000, fill=170, card=360)
    spare(('key', 'card'), lenses)
    camera(size=2.40, look=(0, .0, 0), el=-4); return 'spectate'

# ------------------------------------------------------------------ 图穷匕见
def dagger(res, spp):
    """The map runs out and the blade shows."""
    A, B = srgb('#ff4f63'), srgb('#e9d7ae')
    reset(res, spp)
    g = gold(rough=.22, wear=.018); st = steel('st', .55, .17, wear=.014, dirt=.10); pa = image_mat('pa', os.path.join(HERE, 'tex', 'map.png'), rough=.70, coat=0, darken=.74); bk = plastic('pb', (.50, .38, .22), rough=.75, coat=0); wd = plastic('wd', (.085, .030, .018), rough=.35, coat=.6, edge=(.8, .4, .25))
    ru = crystal('ru', mix(A, (0, 0, 0), .6), A, mix(A, WHITE, .5), strength=3.0); hot = glow('hot', mix(A, (1, .1, .05), .3), 5); gr = plastic('gr', (.16, .012, .022), rough=.55, coat=.2, edge=(.8, .3, .3), bump=.3)
    W_, H_ = 1.90, 1.10; Rr = .105
    def fn(u, v):
        x, y = (u-.5)*W_, (v-.5)*H_; z = .030*math.sin(u*7+.6)+.012*math.sin(v*5)
        for side, e in ((-1, .10), (1, .035)):
            q = (e-u) if side < 0 else (u-(1-e))
            if q > 0: a = q/e*(7.5 if side < 0 else 3.4); r = Rr*(.80+.05*a/3) if side < 0 else .060; x = side*((.5-e)*W_+r*math.sin(a)); z = z+r*(1-math.cos(a))
        return (x, y, z)
    P = [sheet_mesh(W_, H_, pa, fn, nx=170, ny=30, t=.010, back=bk)]
    for x, r in ((-.5*W_+.10*W_, .060),):
        P.append(tube([(x-.0, -H_/2-.13, Rr*.82), (x-.0, H_/2+.13, Rr*.82)], r, mat=wd, res=8))
        for s in (-1, 1): P.append(lathe([(0, 0), (.075, .0), (.088, .03), (.060, .07), (.072, .10), (0, .13)], 28, mat=g, smooth=25)); P[-1].location = (x, s*(H_/2+.12), Rr*.82); P[-1].rotation_euler = (0 if s > 0 else math.pi, 0, 0)
    P.append(tube([(.5*W_-.035*W_, -H_/2-.10, .062), (.5*W_-.035*W_, H_/2+.10, .062)], .040, mat=wd, res=8))
    group(P, loc=(-.02, -.06, -.20), rot=(D(-20), D(10), D(-9)), scale=1.02)
    # the dagger, point to the lower left
    L = 1.18
    def blade(w0, mat, z, lift):
        vs = []; k = 22
        for i in range(k+1):
            u = i/k; w = w0*(1-.18*u)*(1 if u < .74 else max(.0, 1-((u-.74)/.26)**1.5)); th = .050*(1 if u < .74 else max(.05, 1-((u-.74)/.26)**1.3)); y = -L*u; vs += [(-w, y, 0), (-w*.34, y, th*.86), (0, y, th*.42), (w*.34, y, th*.86), (w, y, 0), (0, y, -th*.6)]
        fs = [(i*6+a, i*6+(a+1) % 6, (i+1)*6+(a+1) % 6, (i+1)*6+a) for i in range(k) for a in range(6)]+[tuple(range(6))]; o = from_pydata(vs, fs, 'blade', mat, 12); o.location.z = z; return o
    Dg = [blade(.118, st, 0, 0)]
    Dg.append(tube([(0, -.10, .030), (0, -.86, .024)], .0125, mat=hot, radii=[1, .3], res=4))
    gd = [(-.36, .045), (-.40, .0), (-.36, -.05), (-.13, -.035), (0, -.085), (.13, -.035), (.36, -.05), (.40, .0), (.36, .045), (.12, .06), (0, .075), (-.12, .06)]; Dg.append(extrude([gd], depth=.15, bevel=.030, segs=3, mat=g, smooth=40))
    for s in (-1, 1): Dg.append(sphere(.062, (s*.385, 0, 0), g, 24, 12))
    Dg.append(lathe([(0, .05), (.066, .05), (.060, .10), (.074, .22), (.064, .34), (.072, .44), (.055, .50), (0, .50)], 32, mat=gr, smooth=40))
    for i in range(6): y = .115+.065*i; Dg.append(tube([(.076*math.cos(t), y+.012*math.sin(t), .076*math.sin(t)) for t in np.linspace(0, 6.28, 28, endpoint=False)], .010, mat=g, cyclic=True, res=3))
    Dg.append(lathe([(0, .48), (.060, .48), (.092, .54), (.092, .58), (.055, .64), (0, .66)], 32, mat=g, smooth=25)); Dg.append(star_mesh(4, .085, .042, .060, ru)); Dg[-1].location = (0, .0, .090)
    group(Dg, loc=(.28, .33, .42), rot=(D(-6), D(20), D(-47)), scale=1.10)
    world(horizon=(.13, .09, .11))
    rig(A, srgb('#ff7a4a'), key=420, rim=1000, fill=140, card=380)
    camera(size=2.40, look=(0, .0, 0), el=-5); return 'dagger'

# ------------------------------------------------------------------ 征税
def tax(res, spp):
    """A struck coin with its rate, and everybody's chips on their way to it."""
    A, B = srgb('#ffd35a'), srgb('#ff6b4a')
    reset(res, spp); rng = np.random.default_rng(4)
    g = gold(rough=.20, wear=.018, bright=1.03); dkg = metal('dkg', (.42, .20, .055), (1, .80, .45), rough=.32, wear=.02)
    R = .80; P = coin(R, .22, g)
    P.append(lathe([(0, .0), (R*.66, .0), (R*.66, .012), (0, .012)], 96, mat=dkg, axis='Z')); P[-1].location.z = .060
    em = []
    bar = [(-.285, -.40), (-.175, -.40), (.285, .40), (.175, .40)]; em.append([bar])
    for s in (-1, 1): c = (s*.245, -s*.225); em.append([circle(.170, 48, c), circle(.080, 36, c)[::-1]])
    for e in em: P.append(extrude(e, depth=.13, bevel=.030, segs=3, mat=g, z=.10, smooth=40))
    rot = (D(-8), D(-19), D(-5)); group(P, loc=(0, .06, .10), rot=rot, scale=1.0)
    cols = [srgb('#ff4f5f'), srgb('#4f8dff'), srgb('#3fe0b0'), srgb('#c56cff')]; mats = [std_chip(c, f'c{i}', 1.3) for i, c in enumerate(cols)]
    a1 = additive('a1', A, 1.0); a2 = additive('a2', B, .9)
    for i, (a0, r0, sc, c, h) in enumerate(((203, 1.10, .215, 0, .30), (232, 1.02, .165, 3, .55), (338, 1.08, .205, 1, .32), (308, 1.04, .150, 2, .55), (150, 1.12, .150, 2, -.05), (28, 1.14, .155, 3, -.05), (268, 1.10, .130, 1, .60))):
        a = D(a0); p = Vector((r0*math.cos(a), .06+r0*math.sin(a), h)); b, n_ = mats[c]; group(chip(b, n_, g, g, T=.34), loc=p, rot=(rng.random()*1.2-.9, rng.random()*1.2-.6, rng.random()*3), scale=sc)
        for q in range(9):        # a tail of light behind every chip
            o1, o2 = rng.normal()*.035, rng.normal()*.035; pts = [(p.x+(.50*u)*math.cos(a+.55*u)+o1, p.y+(.50*u)*math.sin(a+.55*u)+o2, h-.10-.3*u) for u in np.linspace(.05, 1, 16)]; tube(pts, .005+.006*rng.random(), mat=(a1, a2)[q % 2], radii=[1-u*.95 for u in np.linspace(0, 1, 16)], res=2)
    world(horizon=(.11, .08, .20))
    rig(A, srgb('#8f6cff'), key=430, rim=1000, fill=180, card=400)
    camera(size=2.44, look=(0, .0, 0), el=-4); return 'tax'
