"""What several scenes are made of: metals, cards and chips, arrows, cushions, light and glass."""
from kit import *
from outlines import *
from sculpt import *

D = math.radians
LEAF, DIM = (1.0, 0.56, 0.155), (0.42, 0.30, 0.16)   # metal leaf of a protocol card, lit and resting

def gold(name='gold', rough=0.26, bright=1.0, wear=0.022, dirt=0.13, scale=1.4):
    return metal(name, (0.90*bright, 0.50*bright, 0.155*bright), (1.0, 0.88, 0.56), rough=rough, wear=wear, gain=7, dirt=dirt, scale=scale, scratch=0.07)

def steel(name='steel', v=0.20, rough=0.30, wear=0.018, dirt=0.12, scale=1.5):
    return metal(name, (v, v*1.02, v*1.25), (0.95, 0.93, 1.0), rough=rough, wear=wear, gain=7, dirt=dirt, scratch=0.10, scale=scale)

def iron(name='iron', v=0.055, rough=0.34, wear=0.022, dirt=0.15, edge=(0.55, 0.54, 0.66), scale=1.5):
    return metal(name, (v, v*1.0, v*1.45), edge, rough=rough, wear=wear, gain=6, dirt=dirt, scratch=0.12, scale=scale)

def arc_block(r0, r1, a0, a1, depth, bevel, mat, z=0, n=14):
    out = [(r1*math.cos(a), r1*math.sin(a)) for a in np.linspace(a0, a1, n)]
    inn = [(r0*math.cos(a), r0*math.sin(a)) for a in np.linspace(a1, a0, n)]
    return extrude([out+inn], depth=depth, bevel=bevel, segs=2, mat=mat, z=z, name='arc')

def chip(body, insert, trim, emblem, R=1.0, T=0.30, blocks=6, suit_name='S', span=0.17, emblem_size=0.62):
    """A heavy poker chip facing +Z."""
    parts = []
    h = T/2; b = 0.045
    prof = [(0, -h+.05), (R*.66, -h+.05), (R*.70, -h), (R-b, -h), (R-b*.3, -h+b*.3), (R, -h+b), (R, h-b), (R-b*.3, h-b*.3), (R-b, h), (R*.70, h), (R*.66, h-.05), (0, h-.05)]
    o = lathe(prof, 128, mat=body, name='chip', axis='Z', smooth=30); parts.append(o)
    for i in range(blocks):
        a = 2*math.pi*i/blocks+math.pi/2
        parts.append(arc_block(R*.735, R*1.012, a-span, a+span, T*1.05, 0.022, insert))
        c = a+math.pi/blocks
        for q in (-.07, .07):
            s = sphere(0.032*R, ((R*.865)*math.cos(c+q*1.6), (R*.865)*math.sin(c+q*1.6), h-.004), trim, 20, 10, scale=(1, 1, .5)); parts.append(s)
    for r, w in ((.69, .024), (.60, .012)):
        ring = [(R*r*math.cos(a), R*r*math.sin(a), h-.03) for a in np.linspace(0, 2*math.pi, 128, endpoint=False)]
        parts.append(tube(ring, w*R, mat=trim, cyclic=True, res=6))
    if suit_name:
        parts.append(extrude(suit(suit_name, emblem_size*R), depth=0.10, bevel=0.028, segs=3, mat=emblem, z=h-.02, name='suit'))
    return parts

def card_obj(face, back=None, w=1.0, h=1.4, t=0.022, r=0.09, edge=None, name='card'):
    """Flat printed card facing +Z with its rounded rim as real geometry."""
    lp = rounded(w, h, r, 10); k = len(lp)
    vs = [(x, y, t/2) for x, y in lp]+[(x, y, -t/2) for x, y in lp]
    fs = [tuple(range(k)), tuple(range(2*k-1, k-1, -1))]+[(i, i+k, (i+1) % k+k, (i+1) % k) for i in range(k)]
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], fs); me.update()
    uv = me.uv_layers.new(name='UVMap')
    for p in me.polygons:
        p.material_index = 0 if p.index == 0 else 1 if p.index == 1 else 2
        for li in p.loop_indices:
            x, y, z = me.vertices[me.loops[li].vertex_index].co
            uv.data[li].uv = ((x/w+.5) if p.index != 1 else (.5-x/w), y/h+.5)
    ob = link(me, name, [face, back or face, edge or face], None)
    return ob

def foil(name, code, ink, lit=0.0, paper=(0.012, 0.010, 0.024), rough=0.30, sweep=None):
    """Lacquered black card, rank and suit in metal leaf that can also shine by itself."""
    m, n = material(name)
    img = bpy.data.images.load(os.path.join(HERE, 'tex', f'mask_{code}.png'), check_existing=True); img.colorspace_settings.name = 'Non-Color'
    tx = n('ShaderNodeTexImage', image=img, interpolation='Cubic', extension='EXTEND')
    uv = n('ShaderNodeUVMap'); uv.uv_map = 'UVMap'; n.t.links.new(uv.outputs[0], tx.inputs[0])
    k = tx.outputs['Color']; f = n('ShaderNodeRGBToBW', {'Color': k}).outputs[0]
    tc = n('ShaderNodeTexCoord'); nz = n('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': 5.0, 'Detail': 5.0, 'Roughness': 0.6})
    pap = n.mixc(nz.outputs[0], paper, tuple(v*3.2 for v in paper))
    em_col = n.mixc(nz.outputs[0], tuple(v*w for v, w in zip(ink, (1.0, .80, .55))), ink); em = n.math('MULTIPLY', f, lit)
    if sweep is not None:
        # a bar of light lying across the card, pale on the leaf and faint on the lacquer
        sp = n('ShaderNodeSeparateXYZ', {0: tc.outputs['Object']})
        def bar(at, wide):
            q = n.math('DIVIDE', n.math('SUBTRACT', n.math('ADD', n.math('MULTIPLY', sp.outputs['X'], .55), n.math('MULTIPLY', sp.outputs['Y'], .83)), at), wide)
            return n.math('EXPONENT', n.math('MULTIPLY', n.math('MULTIPLY', q, q), -1.0))
        g = n.math('ADD', bar(sweep, .17), n.math('MULTIPLY', bar(sweep-.62, .10), .55))
        em_col = n.mixc(g, em_col, mix(ink, WHITE, .42))
        em = n.math('ADD', n.math('MULTIPLY', em, n.math('ADD', .62, n.math('MULTIPLY', g, 3.4))), n.math('MULTIPLY', n.math('MULTIPLY', g, n.math('SUBTRACT', 1.0, f)), .030))
    p = n('ShaderNodeBsdfPrincipled', {'Base Color': n.mixc(f, pap, ink), 'Metallic': f, 'Roughness': n.math('SUBTRACT', rough+.18, n.math('MULTIPLY', f, .24)), 'Coat Weight': 0.0, 'Specular IOR Level': 0.25,
        'Emission Color': em_col, 'Emission Strength': em})
    return finish(m, n, p)

def additive(name, color, strength, fade=None):
    m, n = material(name)
    em = n('ShaderNodeEmission', {'Color': color, 'Strength': strength}); tr = n('ShaderNodeBsdfTransparent')
    ad = n('ShaderNodeAddShader'); n.t.links.new(em.outputs[0], ad.inputs[0]); n.t.links.new(tr.outputs[0], ad.inputs[1])
    return finish(m, n, ad)

def body_mesh(parts, voxel=0.014, smooth=5, mat=None, name='figure'):
    """Limbs as capsules and ellipsoids, melted into one smooth statue."""
    vs, fs = [], []
    def add(ob):
        me = ob.data; o = len(vs); mw = ob.matrix_basis
        vs.extend([tuple(mw @ v.co) for v in me.vertices]); fs.extend([tuple(i+o for i in p.vertices) for p in me.polygons]); bpy.data.objects.remove(ob)
    for p in parts:
        if p[0] == 'e':
            _, c, r, rot = p if len(p) == 4 else (*p, (0, 0, 0))
            ob = sphere(1, c, None, 28, 16, scale=r); ob.rotation_euler = rot; bpy.context.view_layer.update(); add(ob)
        else:
            _, a, b, r0, r1 = p; a, b = Vector(a), Vector(b); d = b-a; L = d.length
            prof = [(r0*math.cos(t), -r0*math.sin(t)) for t in np.linspace(math.pi/2, 0, 8)]+[(r1*math.cos(t), L+r1*math.sin(t)) for t in np.linspace(0, math.pi/2, 8)]
            ob = lathe([(max(x, 0), y) for x, y in prof], 24); ob.rotation_mode = 'QUATERNION'; ob.rotation_quaternion = d.to_track_quat('Y', 'Z'); ob.location = a; bpy.context.view_layer.update(); add(ob)
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], fs); me.update()
    o = link(me, name, mat)
    r = o.modifiers.new('r', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = voxel; r.use_smooth_shade = True
    k = o.modifiers.new('k', 'SMOOTH'); k.factor = .6; k.iterations = smooth
    return o

def heater(w=.80, top=.86, bottom=-1.0, n=26):
    """Shield outline: shallow peak on top, straight shoulders, long curve to the point."""
    R = [(0, top+.06), (w*.22, top+.015), (w*.50, top-.03), (w*.78, top-.03), (w, top+.0)]
    for i in range(1, n+1):
        u = i/n; R.append((w*(1-u**2.15)**.78 if u < 1 else 0, top+.02-(top+.02-bottom)*u))
    return R+[(-x, y) for x, y in R[::-1]][1:-1]

def dome(outline, scales, heights, mat, name='dome', center=(0, 0), smooth=30, ridge=0.0):
    """Nested copies of an outline rising toward the middle."""
    k = len(outline); vs, fs = [], []
    for s_, h in zip(scales, heights):
        for x, y in outline:
            vs.append((center[0]+(x-center[0])*s_, center[1]+(y-center[1])*s_, h-ridge*abs(x*s_)))
    for r in range(len(scales)-1):
        for i in range(k): fs.append((r*k+i, r*k+(i+1) % k, (r+1)*k+(i+1) % k, (r+1)*k+i))
    fs.append(tuple(range((len(scales)-1)*k, len(scales)*k))); fs.append(tuple(range(k-1, -1, -1)))
    return from_pydata(vs, fs, name, mat, smooth)

def star_mesh(points, R, r, h, mat, rot=0.0, name='star', back=True):
    """Cut like a gem: a ridge down every ray."""
    vs = [(0, 0, h), (0, 0, -h)]; n = points*2; R = R if isinstance(R, (list, tuple)) else [R]*points
    for i in range(n):
        a = math.pi/2+math.pi*i/points+rot; q = R[i//2] if i % 2 == 0 else r; vs.append((q*math.cos(a), q*math.sin(a), 0))
    fs = []
    for i in range(n):
        j = (i+1) % n; fs += [(0, 2+i, 2+j), (1, 2+j, 2+i)]
    o = from_pydata(vs, fs, name, mat, 1)
    m = o.modifiers.new('b', 'BEVEL'); m.width = .012; m.segments = 2; m.limit_method = 'ANGLE'; m.angle_limit = math.radians(12)
    return o

def chain(path_fn, count, mat, R=.085, w=.027, L=.060):
    """Links along a path, every second one turned a quarter."""
    for i in range(count):
        u = (i+.5)/count; p = Vector(path_fn(u)); q = (Vector(path_fn(min(1, u+.01)))-Vector(path_fn(max(0, u-.01)))).normalized()
        lk = [(R*.62*math.cos(t), (L if math.sin(t) >= 0 else -L)+R*.62*math.sin(t), 0) for t in np.linspace(0, 2*math.pi, 36, endpoint=False)]
        o = tube(lk, w, mat=mat, cyclic=True, res=5); o.rotation_mode = 'QUATERNION'
        o.rotation_quaternion = q.to_track_quat('Y', 'Z') @ Euler((0, math.radians(32+90*(i % 2)), 0)).to_quaternion(); o.location = p

def planar_uv(ob, w, h):
    me = ob.data
    while me.uv_layers: me.uv_layers.remove(me.uv_layers[0])
    uv = me.uv_layers.new(name='UVMap')
    for lp in me.loops:
        c = me.vertices[lp.vertex_index].co; uv.data[lp.index].uv = (c.x/w+.5, c.y/h+.5)

def clip(poly, p, nrm, keep):
    """Part of a polygon on one side of a line."""
    out = []; f = lambda q: keep*((q[0]-p[0])*nrm[0]+(q[1]-p[1])*nrm[1])
    for i in range(len(poly)):
        a, b = poly[i], poly[(i+1) % len(poly)]; fa, fb = f(a), f(b)
        if fa >= 0: out.append(a)
        if fa*fb < 0: t = fa/(fa-fb); out.append((a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t))
    return out

def grow(poly, k):
    """Offset an outline outward by k."""
    n_ = len(poly); out = []
    area2 = sum(poly[i][0]*poly[(i+1) % n_][1]-poly[(i+1) % n_][0]*poly[i][1] for i in range(n_)); sg = 1 if area2 > 0 else -1
    for i in range(n_):
        a, b, c = Vector(poly[i-1]), Vector(poly[i]), Vector(poly[(i+1) % n_]); e1, e2 = (b-a).normalized(), (c-b).normalized()
        n1, n2 = Vector((e1.y, -e1.x))*sg, Vector((e2.y, -e2.x))*sg; m = n1+n2; m = m/max(.35, m.length_squared/2); out.append(tuple(b+m*k*.5))
    return out

def arrow2d(L=1.0, w=.13, head=.34, hw=.30):
    """Arrow pointing right, tail at 0."""
    return [(0, -w), (L-head, -w), (L-head, -hw), (L, 0), (L-head, hw), (L-head, w), (0, w)]

def arc_arrow(R, w, a0, a1, head=.34, hw=2.0, n=40):
    """Bent arrow along a circle from a0 to a1, outline only."""
    s = 1 if a1 > a0 else -1; ah = a1-s*head; out, inn = [], []
    for a in np.linspace(a0, ah, n): out.append(((R+w)*math.cos(a), (R+w)*math.sin(a))); inn.append(((R-w)*math.cos(a), (R-w)*math.sin(a)))
    tip = (R*math.cos(a1), R*math.sin(a1)); wo, wi = ((R+w*hw)*math.cos(ah), (R+w*hw)*math.sin(ah)), ((R-w*hw)*math.cos(ah), (R-w*hw)*math.sin(ah))
    near = lambda q: (tip[0]+(q[0]-tip[0])*.055, tip[1]+(q[1]-tip[1])*.055)
    wing = [wo, near(wo), near(wi), wi]
    p = out+wing+inn[::-1]
    return p if s > 0 else p[::-1]

def faceted(outline, base, core, depth=.20, cut=.08, rim=.05, lift=.07, plate=.17):
    """A long-cut stone in a metal setting: the flanks rise to a narrow table, so each side takes its own light."""
    # inset here: on a long bend of short steps the curve's own offset throws a spike
    a = extrude([grow(outline, rim*2-.030)], depth=plate, bevel=.030, segs=2, mat=base, smooth=25, offset=0)
    b = extrude([grow(outline, -rim*.15)], depth=max(depth, cut*2+.012), bevel=cut, segs=1, mat=core, z=lift, smooth=5)
    return [a, b]

def coin(R, T, mat, rim=None, emblem=None, z=0):
    """Struck coin facing +Z."""
    h = T/2
    prof = [(0, -h*.55), (R*.80, -h*.55), (R*.84, -h), (R*.97, -h), (R, -h*.7), (R, h*.7), (R*.97, h), (R*.84, h), (R*.80, h*.55), (0, h*.55)]
    parts = [lathe(prof, 128, mat=mat, name='coin', axis='Z', smooth=28)]
    for i in range(40):
        a = 2*math.pi*i/40; parts.append(sphere(R*.022, (R*.735*math.cos(a), R*.735*math.sin(a), h*.55), mat, 10, 6, scale=(1, 1, .6)))
    if emblem: parts += [extrude(e, depth=T*.55, bevel=T*.12, segs=3, mat=rim or mat, z=h*.55, name='emblem') for e in emblem]
    return parts

def sheet_mesh(w, h, mat, fn, nx=40, ny=54, t=.012, back=None, mask=None, name='sheet'):
    """Paper: a grid bent by fn(u, v) -> (x, y, z), u and v from 0 to 1. mask(u, v) tears pieces off."""
    vs, fs, uvs = [], [], []
    for j in range(ny+1):
        for i in range(nx+1):
            u, v = i/nx, j/ny; vs.append(fn(u, v)); uvs.append((u, v))
    keep = lambda i, j: mask is None or mask((i+.5)/nx, (j+.5)/ny)
    for j in range(ny):
        for i in range(nx):
            if keep(i, j): a = j*(nx+1)+i; fs.append((a, a+1, a+nx+2, a+nx+1))
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], fs); me.update(); uv = me.uv_layers.new(name='UVMap')
    for lp in me.loops: uv.data[lp.index].uv = uvs[lp.vertex_index]
    o = link(me, name, [mat, back or mat], 180); s = o.modifiers.new('t', 'SOLIDIFY'); s.thickness = t; s.offset = 0; s.material_offset = 1 if back else 0
    return o

def waves(center, radii, span, mat, sides=(-1, 1), w=.02, tilt=0.0, z=0.0):
    """Sound: thin arcs on either side, heaviest in the middle."""
    for s in sides:
        for k, r in enumerate(radii):
            pts = [(center[0]+s*r*math.cos(a), center[1]+r*math.sin(a+tilt*s), z) for a in np.linspace(-span, span, 50)]
            tube(pts, w*(1-.10*k), mat=mat[k % len(mat)] if isinstance(mat, (list, tuple)) else mat, radii=[max(.06, math.sin(math.pi*i/49))**.7 for i in range(50)], res=5)

def silk(f, count, mats, wide=.05, rng=None, lo=.3, hi=.55, w=.006, n=44, z=.06):
    """Loose threads of light along a path f(u)."""
    rng = rng or np.random.default_rng(5)
    for s in range(count):
        a, b = rng.random()*lo, 1-rng.random()*(1-hi); o1, o2, oz = rng.normal()*wide, rng.normal()*wide, rng.normal()*z; seg = []
        for i in range(n):
            q = i/(n-1); u = a+(b-a)*q; e = math.sin(math.pi*q)**.7; p = Vector(f(u)); seg.append((p.x+o1*e, p.y+o2*e, p.z+oz))
        tube(seg, w*(.5+rng.random()), mat=mats[s % len(mats)], radii=[max(.05, math.sin(math.pi*i/(n-1))) for i in range(n)], res=2)

def inflate(lps, puff, reach, mat, step=.035, back=.35, name='puff', smooth=60, p=.55):
    """A cushion with any outline, however thin its tips: height grows with the distance from the edge."""
    from mathutils.geometry import delaunay_2d_cdt
    A_ = [np.array(l, float) for l in lps]; seg = []; vs, es = [], []
    for l in A_:
        k = len(l); o = len(vs); vs += [Vector(q) for q in l]; es += [(o+i, o+(i+1) % k) for i in range(k)]; seg.append((l, np.roll(l, -1, 0)))
    P0, P1 = np.concatenate([a for a, b in seg]), np.concatenate([b for a, b in seg])
    def dist(q):
        d = P1-P0; t = np.clip(((q[:, None]-P0)*d).sum(-1)/np.maximum((d*d).sum(-1), 1e-12), 0, 1); return np.sqrt((((P0+d*t[..., None])-q[:, None])**2).sum(-1)).min(1)
    lo, hi = P0.min(0), P0.max(0); rng = np.random.default_rng(1)
    gx, gy = np.meshgrid(np.arange(lo[0], hi[0], step), np.arange(lo[1], hi[1], step*.87)); gx = gx+(np.arange(gx.shape[0])[:, None] % 2)*step/2
    G_ = np.stack([gx.ravel(), gy.ravel()], 1); G_ = G_[dist(G_) > step*.45]; vs += [Vector(q) for q in G_]
    v, e, f, *_ = delaunay_2d_cdt(vs, es, [], 2, 1e-6); v = np.array([(q.x, q.y) for q in v])
    # keep what lies inside (odd number of crossings)
    def inside(q):
        x, y = q; a, b = P0, P1; c = (a[:, 1] > y) != (b[:, 1] > y); xs = a[:, 0]+(y-a[:, 1])/np.where(c, b[:, 1]-a[:, 1], 1)*(b[:, 0]-a[:, 0]); return (np.count_nonzero(c & (xs > x)) % 2) == 1
    f = [t for t in f if inside(v[list(t)].mean(0))]; h = (1-(1-np.clip(dist(v)/reach, 0, 1))**2)**p
    n_ = len(v); V = [(x, y, puff*z) for (x, y), z in zip(v, h)]+[(x, y, -puff*back*z-.002) for (x, y), z in zip(v, h)]
    return from_pydata(V, [tuple(t) for t in f]+[tuple(i+n_ for i in t[::-1]) for t in f], name, mat, smooth)

def along(name, stops, strength, axis='X', x0=0.0, x1=1.0, rough=.05, flank=.55):
    """Crystal whose light runs along it, from one end to the other."""
    m, n = material(name); tc = n('ShaderNodeTexCoord'); sp = n('ShaderNodeSeparateXYZ', {0: tc.outputs['Object']}); lw = n('ShaderNodeLayerWeight', {'Blend': .45})
    nz = n('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': 2.6, 'Detail': 5.0, 'Roughness': .6, 'Distortion': .8})
    f = n.math('DIVIDE', n.math('SUBTRACT', sp.outputs[axis], x0), x1-x0); f = n.math('ADD', f, n.math('MULTIPLY', n.math('SUBTRACT', nz.outputs[0], .5), .34)); f = n.math('SUBTRACT', f, n.math('MULTIPLY', lw.outputs['Facing'], flank), clamp=True)
    col = n.ramp(f, [(p_, c_) for p_, c_, _ in stops]); st = n.ramp(f, [(p_, w_) for p_, _, w_ in stops])
    return finish(m, n, n('ShaderNodeBsdfPrincipled', {'Base Color': tuple(v*.35 for v in stops[len(stops)//2][1]), 'Roughness': rough, 'Specular IOR Level': .6, 'Coat Weight': 1.0, 'Coat Roughness': .03, 'Emission Color': col, 'Emission Strength': n.math('MULTIPLY', st, strength)}))

def nebula(name, stops, strength, scale=2.2, dist=2.0):
    """Mist inside a ball: light where the noise is thick, nothing elsewhere."""
    m, n = material(name); tc = n('ShaderNodeTexCoord'); nz = n('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': scale, 'Detail': 6.0, 'Roughness': .62, 'Distortion': dist})
    f = nz.outputs[0]; em = n('ShaderNodeEmission', {'Color': n.ramp(f, [(p_, c_) for p_, c_, _ in stops]), 'Strength': n.math('MULTIPLY', n.ramp(f, [(p_, w_) for p_, _, w_ in stops]), strength)}); tr = n('ShaderNodeBsdfTransparent')
    ad = n('ShaderNodeAddShader'); n.t.links.new(em.outputs[0], ad.inputs[0]); n.t.links.new(tr.outputs[0], ad.inputs[1]); return finish(m, n, ad)

def spare(names, objs):
    """Keep these lamps off these objects: no lamp-shaped patches on glass."""
    c = bpy.data.collections.new('spared')
    for o in objs: c.objects.link(o)
    for e in c.collection_objects: e.light_linking.link_state = 'EXCLUDE'
    for l in bpy.data.objects:
        if l.type == 'LIGHT' and l.name.split('.')[0] in names: l.light_linking.receiver_collection = c

def glass(name, tint=(1, 1, 1), rough=0.02, ior=1.35, glowing=None, strength=0.0):
    m, n = material(name)
    p = n('ShaderNodeBsdfPrincipled', {'Base Color': tint, 'Roughness': rough, 'IOR': ior, 'Transmission Weight': 1.0, 'Coat Weight': .6, 'Coat Roughness': .02})
    if glowing: n.set(p, 'Emission Color', glowing); n.set(p, 'Emission Strength', strength)
    return finish(m, n, p)

def std_chip(A, name='c', strength=1.1):
    body = plastic(name+'b', (.030, .024, .050), rough=.34, coat=.6, edge=(.42, .33, .48), wear=.02)
    ins = crystal(name+'i', mix(A, (0, 0, 0), .6), mix(A, (0, 0, 0), .2), A, strength=strength, rough=.25)
    return body, ins

def fire_mat(name, low, mid, top, strength, h):
    m, n = material(name); tc = n('ShaderNodeTexCoord'); sp = n('ShaderNodeSeparateXYZ', {0: tc.outputs['Object']}); lw = n('ShaderNodeLayerWeight', {'Blend': .42})
    nz = n('ShaderNodeTexNoise', {'Vector': n('ShaderNodeMapping', {'Vector': tc.outputs['Object'], 'Scale': (3.2, 1.3, 3.2)}), 'Scale': 1.7, 'Detail': 5.0, 'Roughness': .6, 'Distortion': 1.1})
    y = n.math('ADD', n.math('DIVIDE', sp.outputs['Y'], h), n.math('MULTIPLY', n.math('SUBTRACT', nz.outputs[0], .5), .75))
    col = n.ramp(y, [(.04, low), (.42, mid), (.92, top)]); st = n.ramp(y, [(0, 1.0), (.5, .55), (1, .20)])
    rimg = n.math('POWER', lw.outputs['Facing'], 1.6)
    em = n('ShaderNodeEmission', {'Color': n.mixc(rimg, col, mix(mid, top, .4)), 'Strength': n.math('MULTIPLY', n.math('ADD', st, n.math('MULTIPLY', rimg, .35)), strength)})
    gl = n('ShaderNodeBsdfPrincipled', {'Base Color': (0, 0, 0), 'Roughness': .12, 'Specular IOR Level': .7})
    a = n('ShaderNodeAddShader'); n.t.links.new(em.outputs[0], a.inputs[0]); n.t.links.new(gl.outputs[0], a.inputs[1])
    return finish(m, n, a)

def deck():
    """Materials shared by a hand of protocol cards."""
    return dict(lit=metal('rimlit', (1.0, .62, .22), (1, .92, .66), rough=.20, wear=.02, glow=(1.0, .46, .11), glow_strength=.35),
                hot=metal('rimhot', (1.0, .70, .32), (1, .95, .75), rough=.18, wear=.02, glow=(1.0, .55, .18), glow_strength=.95),
                dark=metal('rimdark', (.28, .18, .10), (.8, .6, .35), rough=.3, wear=.02), back=plastic('bk', (.02, .016, .05), rough=.35))

def pcard(k, code, lit=.45, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0, sweep=None, rim=None, w=.022):
    f = foil(f'f{code}{lit}{len(bpy.data.materials)}', code, LEAF if lit else DIM, lit=lit, sweep=sweep)
    r = k[rim or ('lit' if lit else 'dark')]; lp = rounded(1.0, 1.4, .10, 10)
    return group([card_obj(f, k['back'], 1.0, 1.4, .03, .10, r), tube([(x, y, 0) for x, y in lp], w if lit else .014, mat=r, cyclic=True, res=6)], loc=loc, rot=tuple(D(v) for v in rot), scale=scale)

def lights(key=420, rim=1000, fill=160, card=300, sweep=260, glow_=34, at=(0, -.1, -.22)):
    world(); rig(srgb('#ffb13d'), srgb('#ff6a3a'), key=key, rim=rim, fill=fill, card=card)
    if glow_: point(at, LEAF, glow_, .1)
    area((-3.4, 2.2, 3.6), (-.4, .2, 0), size=2.2, size_y=.7, color=(1, .86, .62), power=sweep, name='sweep')

def grad_add(name, color, strength, axis='Y', x0=0.0, x1=1.0, edge=True):
    """A beam: additive, strongest at x0, gone at x1, and soft where the cone turns away."""
    m, n = material(name); tc = n('ShaderNodeTexCoord'); sp = n('ShaderNodeSeparateXYZ', {0: tc.outputs['Object']})
    f = n.math('DIVIDE', n.math('SUBTRACT', sp.outputs[axis], x0), x1-x0, clamp=True); s_ = n.math('POWER', n.math('SUBTRACT', 1.0, f, clamp=True), 1.4)
    if edge: lw = n('ShaderNodeLayerWeight', {'Blend': .5}); s_ = n.math('MULTIPLY', s_, n.math('POWER', n.math('SUBTRACT', 1.0, lw.outputs['Facing'], clamp=True), 2.2))
    em = n('ShaderNodeEmission', {'Color': color, 'Strength': n.math('MULTIPLY', s_, strength)}); tr = n('ShaderNodeBsdfTransparent'); ad = n('ShaderNodeAddShader')
    n.t.links.new(em.outputs[0], ad.inputs[0]); n.t.links.new(tr.outputs[0], ad.inputs[1]); return finish(m, n, ad)

def half(o, test):
    """Drop the faces whose centre fails the test."""
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.delete(bm, geom=[f_ for f_ in bm.faces if not test(f_.calc_center_median())], context='FACES'); bm.to_mesh(o.data); bm.free(); return o

def velvet(name, base, sheen, rough=.75, emission=None, strength=0.0):
    m, n = material(name); ao = cavity(n, .30); lw = n('ShaderNodeLayerWeight', {'Blend': .35})
    col = n.mixc(ao, tuple(v*.10 for v in base), base); col = n.mixc(n.math('MULTIPLY', n.math('POWER', lw.outputs['Facing'], 2.0), .55), col, sheen)
    p = n('ShaderNodeBsdfPrincipled', {'Base Color': col, 'Roughness': rough, 'Sheen Weight': .6, 'Sheen Roughness': .35, 'Specular IOR Level': .25})
    try: n.set(p, 'Sheen Tint', sheen)
    except Exception: pass
    if emission: n.set(p, 'Emission Color', emission); n.set(p, 'Emission Strength', strength)
    return finish(m, n, p)
