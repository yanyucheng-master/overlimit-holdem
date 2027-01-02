"""Small Blender kit for the skill icons: scene, materials, light, geometry helpers."""
import bpy, bmesh, math, os, sys, time
import numpy as np
from mathutils import Vector, Matrix, Euler, noise

HERE = os.path.dirname(os.path.abspath(__file__))
ZOOM = 1.245   # frame / object; finals.py cuts the square tile and the wider card out of it

# ------------------------------------------------------------------ colour
def srgb(hexstr):
    h = hexstr.lstrip('#')
    c = [int(h[i:i+2], 16)/255 for i in (0, 2, 4)]
    return tuple((v/12.92 if v <= 0.04045 else ((v+0.055)/1.055)**2.4) for v in c)

def mix(a, b, t):
    return tuple(a[i]*(1-t)+b[i]*t for i in range(3))

WHITE = (1, 1, 1)

# ------------------------------------------------------------------ scene
def reset(res=512, spp=96):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    c = s.cycles
    c.device = 'CPU'
    c.samples = spp
    c.use_adaptive_sampling = True
    c.adaptive_threshold = 0.015
    c.use_denoising = True
    c.denoiser = 'OPENIMAGEDENOISE'
    try: c.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
    except Exception: pass
    c.max_bounces = 8
    c.glossy_bounces = 5
    c.transmission_bounces = 8
    c.transparent_max_bounces = 12
    c.sample_clamp_indirect = 6
    c.blur_glossy = 0.5
    c.caustics_reflective = False
    c.caustics_refractive = False
    c.film_transparent_glass = True
    s.render.film_transparent = True
    s.render.resolution_x = s.render.resolution_y = res
    s.render.resolution_percentage = 100
    s.render.use_persistent_data = False
    s.view_settings.view_transform = 'Raw'
    s.render.image_settings.file_format = 'OPEN_EXR'
    s.render.image_settings.color_depth = '32'
    s.render.image_settings.color_mode = 'RGBA'
    w = bpy.data.worlds.new('W'); s.world = w
    return s

def camera(dist=10, lens=85, size=2.3, look=(0, 0, 0), az=0, el=0, roll=0):
    """Icon lies in the XY plane facing +Z. size = how much of the plane fills the frame."""
    cam = bpy.data.cameras.new('Cam')
    ob = bpy.data.objects.new('Cam', cam)
    bpy.context.collection.objects.link(ob)
    cam.sensor_width = 36
    cam.lens = 36*dist/(size*ZOOM)
    a, e = math.radians(az), math.radians(el)
    look = Vector(look)
    d = Vector((math.sin(a)*math.cos(e), -math.sin(e), math.cos(a)*math.cos(e)))
    ob.location = look + d*dist
    z = d.normalized(); up = Vector((0, 1, 0))
    x = up.cross(z).normalized(); y = z.cross(x)
    m = Matrix((x, y, z)).transposed().to_4x4()
    ob.matrix_world = Matrix.Translation(ob.location) @ m @ Matrix.Rotation(math.radians(roll), 4, 'Z')
    bpy.context.scene.camera = ob
    return ob

def area(loc, target=(0, 0, 0), size=2, size_y=None, color=WHITE, power=100, spread=180, name='L'):
    l = bpy.data.lights.new(name, 'AREA')
    l.shape = 'RECTANGLE' if size_y else 'DISK'
    l.size = size
    if size_y: l.size_y = size_y
    l.color = color; l.energy = power; l.spread = math.radians(spread)
    ob = bpy.data.objects.new(name, l)
    bpy.context.collection.objects.link(ob)
    ob.location = loc
    d = (Vector(target)-Vector(loc)).normalized()
    ob.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    return ob

def point(loc, color=WHITE, power=50, radius=0.05):
    l = bpy.data.lights.new('P', 'POINT'); l.color = color; l.energy = power; l.shadow_soft_size = radius
    ob = bpy.data.objects.new('P', l); bpy.context.collection.objects.link(ob); ob.location = loc
    return ob

def world(top=(0.030, 0.030, 0.055), horizon=(0.10, 0.085, 0.19), bottom=(0.012, 0.010, 0.025), strength=1.0, band=None):
    """Dark gradient so that metal always has something to mirror. Y is up in icon space."""
    w = bpy.context.scene.world
    w.use_nodes = True
    nt = w.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld'); bg = nt.nodes.new('ShaderNodeBackground')
    tc = nt.nodes.new('ShaderNodeTexCoord'); sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    mr = nt.nodes.new('ShaderNodeMapRange'); mr.inputs['From Min'].default_value = -1
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    e = ramp.color_ramp.elements
    e[0].position = 0.0; e[0].color = (*bottom, 1)
    e[1].position = 1.0; e[1].color = (*top, 1)
    m = e.new(0.52); m.color = (*horizon, 1)
    if band:
        for pos, col in band:
            n = e.new(pos); n.color = (*col, 1)
    nt.links.new(tc.outputs['Generated'], sep.inputs[0]); nt.links.new(sep.outputs['Y'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], ramp.inputs['Fac']); nt.links.new(ramp.outputs['Color'], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = strength
    nt.links.new(bg.outputs[0], out.inputs[0])

def rig(accent, second, key=420, rim=900, fill=120, card=420, keycol=(1.0, 0.955, 0.90)):
    """One light for the whole set: a warm-white key from the upper left, the skill's accent as a
    strong rim from the right and behind, violet from the abyss below."""
    area((-3.2, 4.2, 5.0), size=2.6, color=keycol, power=key, name='key')
    area((-1.2, 5.4, 1.2), size=3.4, size_y=0.5, color=keycol, power=key*0.55, name='strip')
    area((4.4, 1.6, -2.6), size=2.6, color=accent, power=rim, name='rimR')
    area((-4.2, -1.4, -2.8), size=2.4, color=second, power=rim*0.55, name='rimL')
    area((0.6, -4.6, 3.0), size=3.0, color=(0.36, 0.26, 1.0), power=fill, name='fill')
    # a wide soft card above the lens: what faces the viewer mirrors this instead of the dark
    area((-1.6, 3.4, 8.5), size=5.5, size_y=3.0, color=keycol, power=card, name='card')

# ------------------------------------------------------------------ nodes
class N:
    """Terse node-tree builder."""
    def __init__(self, mat):
        self.t = mat.node_tree
    def __call__(self, kind, inputs=None, **props):
        n = self.t.nodes.new(kind)
        for k, v in props.items(): setattr(n, k, v)
        for k, v in (inputs or {}).items(): self.set(n, k, v)
        return n
    def set(self, n, key, v):
        sock = n.inputs[key]
        if hasattr(v, 'outputs'): v = v.outputs[0]
        if isinstance(v, bpy.types.NodeSocket): self.t.links.new(v, sock)
        else:
            if sock.type == 'RGBA' and len(v) == 3: v = (*v, 1)
            sock.default_value = v
    def math(self, op, a, b=None, c=None, clamp=False):
        n = self.t.nodes.new('ShaderNodeMath'); n.operation = op; n.use_clamp = clamp
        for i, v in enumerate((a, b, c)):
            if v is not None: self.set(n, i, v)
        return n.outputs[0]
    def mixc(self, fac, a, b, mode='MIX'):
        n = self.t.nodes.new('ShaderNodeMix'); n.data_type = 'RGBA'; n.blend_type = mode
        self.set(n, 0, fac)
        for s in n.inputs:
            if s.type == 'RGBA' and s.name == 'A': self._in(s, a)
            if s.type == 'RGBA' and s.name == 'B': self._in(s, b)
        return [o for o in n.outputs if o.type == 'RGBA'][0]
    def _in(self, sock, v):
        if hasattr(v, 'outputs'): v = v.outputs[0]
        if isinstance(v, bpy.types.NodeSocket): self.t.links.new(v, sock)
        else: sock.default_value = (*v, 1) if len(v) == 3 else v
    def ramp(self, fac, stops, interp='LINEAR'):
        n = self.t.nodes.new('ShaderNodeValToRGB'); n.color_ramp.interpolation = interp
        el = n.color_ramp.elements
        while len(el) > 1: el.remove(el[-1])
        for i, (p, c) in enumerate(stops):
            c = (c, c, c) if isinstance(c, (int, float)) else c
            e = el[0] if i == 0 else el.new(p)
            e.position = p; e.color = (*c, 1)
        self.set(n, 'Fac', fac)
        return n.outputs['Color']

def material(name):
    m = bpy.data.materials.new(name); m.use_nodes = True
    m.node_tree.nodes.clear()
    return m, N(m)

def finish(m, n, shader):
    out = n('ShaderNodeOutputMaterial'); m.node_tree.links.new(shader.outputs[0] if hasattr(shader, 'outputs') else shader, out.inputs['Surface'])
    return m

def edge_mask(n, radius=0.03, gain=6.0, samples=6):
    """1 on worn edges, 0 on flats: how far a rounded normal leans from the true one."""
    bev = n('ShaderNodeBevel', samples=samples); bev.inputs['Radius'].default_value = radius
    geo = n('ShaderNodeNewGeometry')
    dot = n('ShaderNodeVectorMath', operation='DOT_PRODUCT')
    n.t.links.new(bev.outputs[0], dot.inputs[0]); n.t.links.new(geo.outputs['Normal'], dot.inputs[1])
    return n.math('MULTIPLY', n.math('SUBTRACT', 1.0, dot.outputs['Value']), gain, clamp=True), bev

def cavity(n, distance=0.25, samples=8):
    ao = n('ShaderNodeAmbientOcclusion', samples=samples); ao.inputs['Distance'].default_value = distance
    return ao.outputs['AO']

def metal(name, base, edge, rough=0.3, wear=0.03, gain=6.0, dirt=0.22, scratch=0.10, scale=1.0, aniso=0.0, coat=0.0, glow=None, glow_strength=0.0):
    """Painted-looking metal: bright worn edges, dark cavities, uneven polish."""
    m, n = material(name)
    em, bev = edge_mask(n, wear, gain)
    tc = n('ShaderNodeTexCoord')
    big = n('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': 3.2*scale, 'Detail': 6.0, 'Roughness': 0.62})
    fine = n('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': 26*scale, 'Detail': 4.0, 'Roughness': 0.7})
    mapn = n('ShaderNodeMapping', {'Vector': tc.outputs['Object'], 'Rotation': (0, 0, 0.5), 'Scale': (60*scale, 3.0*scale, 3.0*scale)})
    scr = n('ShaderNodeTexNoise', {'Vector': mapn, 'Scale': 1.0, 'Detail': 3.0, 'Roughness': 0.6})
    # wear is broken up by noise, so it reads as use and not as an outline
    e = n.math('MULTIPLY', em, n.math('ADD', 0.45, n.math('MULTIPLY', big.outputs['Fac'] if 'Fac' in big.outputs else big.outputs[0], 1.1)), clamp=True)
    ao = cavity(n, dirt)
    dark = tuple(v*0.22 for v in base)
    col = n.mixc(n.math('POWER', ao, 1.6), dark, base)
    tone = n.ramp(big.outputs[0], [(0.30, 0.62), (0.70, 1.25)])
    col = n.mixc(1.0, col, tone, 'MULTIPLY')
    col = n.mixc(e, col, edge)
    r = n.math('ADD', rough-0.10, n.math('MULTIPLY', big.outputs[0], 0.20))
    r = n.math('ADD', r, n.math('MULTIPLY', n.math('SUBTRACT', scr.outputs[0], 0.5), 0.30))
    r = n.math('SUBTRACT', r, n.math('MULTIPLY', e, 0.10), clamp=True)
    bump = n('ShaderNodeBump', {'Height': n.math('ADD', n.math('MULTIPLY', fine.outputs[0], 0.5), n.math('MULTIPLY', scr.outputs[0], 0.5)), 'Strength': scratch, 'Distance': 0.02})
    n.t.links.new(bev.outputs[0], bump.inputs['Normal'])
    p = n('ShaderNodeBsdfPrincipled', {'Base Color': col, 'Metallic': 1.0, 'Roughness': r, 'Normal': bump, 'Anisotropic': aniso, 'Coat Weight': coat, 'Coat Roughness': 0.08})
    if glow:
        n.set(p, 'Emission Color', glow); n.set(p, 'Emission Strength', glow_strength)
    return finish(m, n, p)

def crystal(name, deep, mid, hot, strength=3.0, rough=0.12, facet=0.0, power=1.0, coat=1.0, ior=1.5):
    """Lit from inside: pale in the middle, saturated where the surface turns away, glassy on top."""
    m, n = material(name)
    lw = n('ShaderNodeLayerWeight', {'Blend': 0.45})
    tc = n('ShaderNodeTexCoord')
    nz = n('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': 2.6, 'Detail': 5.0, 'Roughness': 0.6, 'Distortion': 0.8})
    f = n.math('SUBTRACT', 1.0, lw.outputs['Facing'])
    f = n.math('ADD', n.math('MULTIPLY', f, 0.86), n.math('MULTIPLY', n.math('SUBTRACT', nz.outputs[0], 0.5), 0.7), clamp=True)
    f = n.math('POWER', f, power)
    col = n.ramp(f, [(0.0, deep), (0.50, mid), (0.95, hot)])
    st = n.ramp(f, [(0.0, 0.18), (0.55, 0.55), (1.0, 1.0)])
    p = n('ShaderNodeBsdfPrincipled', {'Base Color': tuple(v*0.35 for v in mid), 'Roughness': rough, 'Specular IOR Level': 0.6, 'Coat Weight': coat, 'Coat Roughness': 0.03, 'IOR': ior,
                                        'Emission Color': col, 'Emission Strength': n.math('MULTIPLY', st, strength)})
    return finish(m, n, p)

def glow(name, color, strength):
    m, n = material(name)
    return finish(m, n, n('ShaderNodeEmission', {'Color': color, 'Strength': strength}))

def plastic(name, base, rough=0.35, coat=0.3, emission=None, strength=0.0, edge=None, wear=0.02, dirt=0.15, bump=0.05):
    m, n = material(name)
    em, bev = edge_mask(n, wear, 6.0)
    ao = cavity(n, dirt)
    tc = n('ShaderNodeTexCoord')
    nz = n('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': 9.0, 'Detail': 6.0, 'Roughness': 0.65})
    col = n.mixc(ao, tuple(v*0.25 for v in base), base)
    col = n.mixc(1.0, col, n.ramp(nz.outputs[0], [(0.3, 0.78), (0.7, 1.15)]), 'MULTIPLY')
    if edge: col = n.mixc(n.math('MULTIPLY', em, 0.75), col, edge)
    b = n('ShaderNodeBump', {'Height': nz.outputs[0], 'Strength': bump, 'Distance': 0.02}); n.t.links.new(bev.outputs[0], b.inputs['Normal'])
    p = n('ShaderNodeBsdfPrincipled', {'Base Color': col, 'Roughness': rough, 'Coat Weight': coat, 'Coat Roughness': 0.1, 'Normal': b})
    if emission: n.set(p, 'Emission Color', emission); n.set(p, 'Emission Strength', strength)
    return finish(m, n, p)

def image_mat(name, path, rough=0.3, coat=0.25, tint=None, emission_path=None, emission=(1,1,1), strength=0.0, darken=1.0):
    """A flat printed face. UVs run 0..1 over the face."""
    m, n = material(name)
    img = bpy.data.images.load(path, check_existing=True)
    tx = n('ShaderNodeTexImage', image=img, interpolation='Cubic', extension='EXTEND')
    uv = n('ShaderNodeUVMap'); uv.uv_map = 'UVMap'; n.t.links.new(uv.outputs[0], tx.inputs[0])
    col = tx.outputs['Color']
    if tint: col = n.mixc(1.0, col, tint, 'MULTIPLY')
    if darken != 1.0: col = n.mixc(1.0, col, (darken,)*3, 'MULTIPLY')
    p = n('ShaderNodeBsdfPrincipled', {'Base Color': col, 'Roughness': rough, 'Coat Weight': coat, 'Coat Roughness': 0.12})
    if emission_path:
        im2 = bpy.data.images.load(emission_path, check_existing=True); im2.colorspace_settings.name = 'Non-Color'
        t2 = n('ShaderNodeTexImage', image=im2, interpolation='Cubic', extension='EXTEND'); n.t.links.new(uv.outputs[0], t2.inputs[0])
        n.set(p, 'Emission Color', n.mixc(1.0, t2.outputs['Color'], emission, 'MULTIPLY')); n.set(p, 'Emission Strength', strength)
    return finish(m, n, p)

# ------------------------------------------------------------------ geometry
def link(me, name='o', mat=None, smooth=None):
    ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob)
    if mat:
        for mm in (mat if isinstance(mat, (list, tuple)) else [mat]): me.materials.append(mm)
    if smooth is not None: shade(ob, smooth)
    return ob

def shade(ob, angle=35):
    """Smooth across gentle creases, keep hard ones."""
    me = ob.data
    me.polygons.foreach_set('use_smooth', [True]*len(me.polygons))
    bm = bmesh.new(); bm.from_mesh(me)
    lim = math.radians(angle)
    for e in bm.edges:
        e.smooth = not (len(e.link_faces) == 2 and e.calc_face_angle(0) > lim) and len(e.link_faces) == 2
    bm.to_mesh(me); bm.free()

def from_pydata(verts, faces, name='m', mat=None, smooth=35):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in verts], [], faces); me.validate(); me.update()
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    return link(me, name, mat, smooth)

def extrude(loops, depth=0.2, bevel=0.04, segs=3, name='ex', mat=None, z=0.0, smooth=40, offset=None):
    """Solid from 2D outlines (list of point lists; inner loops are holes), rounded on both rims."""
    cu = bpy.data.curves.new(name, 'CURVE'); cu.dimensions = '2D'; cu.fill_mode = 'BOTH'
    cu.extrude = max(0.0, depth/2-bevel); cu.bevel_depth = bevel; cu.bevel_resolution = segs; cu.offset = -bevel if offset is None else offset
    for lp in loops:
        sp = cu.splines.new('POLY'); sp.points.add(len(lp)-1)
        for i, (x, y) in enumerate(lp): sp.points[i].co = (x, y, 0, 1)
        sp.use_cyclic_u = True
    ob = bpy.data.objects.new(name, cu); bpy.context.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get(); dg.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob); bpy.data.curves.remove(cu)
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    o = link(me, name, mat, smooth); o.location.z = z
    return o

def lathe(profile, steps=96, name='lathe', mat=None, smooth=35, axis='Y', close=True):
    """Turn (radius, height) pairs around an axis."""
    vs, fs = [], []
    k = len(profile)
    for i in range(steps):
        a = 2*math.pi*i/steps
        for r, h in profile:
            p = (r*math.cos(a), h, r*math.sin(a)) if axis == 'Y' else (r*math.cos(a), r*math.sin(a), h)
            vs.append(p)
    for i in range(steps):
        j = (i+1) % steps
        for q in range(k-1):
            fs.append((i*k+q, j*k+q, j*k+q+1, i*k+q+1))
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], fs); me.update()
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0) if close else None
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    return link(me, name, mat, smooth)

def tube(points, radius=0.05, name='tube', mat=None, cyclic=False, radii=None, res=10, smooth=True, resample=True):
    cu = bpy.data.curves.new(name, 'CURVE'); cu.dimensions = '3D'; cu.bevel_depth = radius; cu.bevel_resolution = res; cu.use_fill_caps = True
    sp = cu.splines.new('POLY'); sp.points.add(len(points)-1)
    for i, p in enumerate(points):
        sp.points[i].co = (*p, 1); sp.points[i].radius = radii[i] if radii is not None else 1
    sp.use_cyclic_u = cyclic; sp.use_smooth = True
    ob = bpy.data.objects.new(name, cu); bpy.context.collection.objects.link(ob)
    if mat: cu.materials.append(mat)
    return ob

def to_mesh(ob):
    dg = bpy.context.evaluated_depsgraph_get(); dg.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg)); mw = ob.matrix_world.copy(); nm = ob.name
    bpy.data.objects.remove(ob)
    o = bpy.data.objects.new(nm, me); bpy.context.collection.objects.link(o); o.matrix_world = mw
    return o

def box(size, loc=(0, 0, 0), bevel=0.03, segs=3, mat=None, name='box', rot=(0, 0, 0)):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel: bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=segs, profile=0.5, affect='EDGES')
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = link(me, name, mat, 40); o.location = loc; o.rotation_euler = rot
    return o

def sphere(r=1, loc=(0, 0, 0), mat=None, seg=64, rings=32, scale=(1, 1, 1), name='sph'):
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=r)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = link(me, name, mat, 180); o.location = loc; o.scale = scale
    return o

def group(objs, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0, name='g'):
    e = bpy.data.objects.new(name, None); bpy.context.collection.objects.link(e)
    for o in objs:
        o.parent = e
    e.location = loc; e.rotation_euler = rot
    e.scale = (scale,)*3 if isinstance(scale, (int, float)) else scale
    return e

def subdiv(ob, levels=2, render=2):
    m = ob.modifiers.new('s', 'SUBSURF'); m.levels = levels; m.render_levels = render
    return ob

# ------------------------------------------------------------------ render
def render(name, quiet=True):
    s = bpy.context.scene
    os.makedirs(os.path.join(HERE, 'raw'), exist_ok=True); path = os.path.join(HERE, 'raw', name + '.exr')
    s.render.filepath = path
    t = time.time()
    if quiet:
        sys.stdout.flush(); fd = os.dup(1); null = os.open(os.devnull, os.O_WRONLY); os.dup2(null, 1)
    try: bpy.ops.render.render(write_still=True)
    finally:
        if quiet: os.dup2(fd, 1); os.close(fd); os.close(null)
    im = bpy.data.images.load(path, check_existing=False); im.colorspace_settings.name = 'Non-Color'
    w, h = im.size; a = np.empty(w*h*4, np.float32); im.pixels.foreach_get(a)
    a = a.reshape(h, w, 4)[::-1].copy()
    bpy.data.images.remove(im); os.remove(path)
    np.save(os.path.join(HERE, 'raw', name + '.npy'), a)
    print(f'{name}: {w}px in {time.time()-t:.1f}s', flush=True)
    return a
