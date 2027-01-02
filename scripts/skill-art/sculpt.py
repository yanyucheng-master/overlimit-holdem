"""Sculpting with distance fields: soft unions and cuts of simple bodies, then one mesh out of it.

A body is a function of the grid's coordinates; faces are made with c.ax, the distance from the
middle plane, so that everything set on one side stands on the other as well."""
import bpy, math
import numpy as np, cv2
from skimage import measure
from kit import link

F32 = np.float32

def mixf(a, b, h): return b*(1-h)+a*h
def union(a, b, k=0.0):
    """Together, with a fillet of about k."""
    if k <= 0: return np.minimum(a, b)
    h = np.clip(.5+.5*(b-a)/k, 0, 1); return mixf(a, b, h)-k*h*(1-h)
def cut(a, b, k=0.0):
    """a without b, the rim rounded by about k."""
    if k <= 0: return np.maximum(a, -b)
    h = np.clip(.5-.5*(a+b)/k, 0, 1); return mixf(-b, a, h)+k*h*(1-h)
def both(a, b, k=0.0): return -union(-a, -b, k)

class Clay:
    def __init__(self, lo, hi, step):
        self.lo, self.step = np.array(lo, F32), step
        self.x, self.y, self.z = (np.arange(lo[i], hi[i]+step, step, dtype=F32) for i in range(3))
        self.X, self.Y, self.Z = np.meshgrid(self.x, self.y, self.z, indexing='ij', sparse=True); self.ax = np.abs(self.X)
    # ---- bodies; side=True puts them on both sides
    def ball(self, c, r, side=False, rot=0.0):
        """An ellipsoid; rot turns it in the picture plane."""
        r = (r, r, r) if np.isscalar(r) else r; x = (self.ax if side else self.X)-F32(c[0]); y = self.Y-F32(c[1]); z = self.Z-F32(c[2])
        if rot: q, s = math.cos(rot), math.sin(rot); x, y = x*q+y*s, y*q-x*s
        k0 = np.sqrt((x/r[0])**2+(y/r[1])**2+(z/r[2])**2); k1 = np.sqrt((x/r[0]**2)**2+(y/r[1]**2)**2+(z/r[2]**2)**2)
        return (k0*(k0-1)/np.maximum(k1, 1e-6)).astype(F32)
    def tube(self, pts, radii, side=False):
        """A rope through the points, as thick as radii says."""
        pts = np.array(pts, F32); radii = np.full(len(pts), radii, F32) if np.isscalar(radii) else np.array(radii, F32); x = self.ax if side else self.X; d = None
        for a, b, ra, rb in zip(pts[:-1], pts[1:], radii[:-1], radii[1:]):
            ab = b-a; px, py, pz = x-a[0], self.Y-a[1], self.Z-a[2]; t = np.clip((px*ab[0]+py*ab[1]+pz*ab[2])/max(float(ab@ab), 1e-9), 0, 1)
            e = np.sqrt((px-t*ab[0])**2+(py-t*ab[1])**2+(pz-t*ab[2])**2)-(ra+(rb-ra)*t); d = e if d is None else np.minimum(d, e)
        return d.astype(F32)
    def slab(self, c, half, r=0.02, side=False, rot=0.0):
        """A block with rounded edges."""
        x = (self.ax if side else self.X)-F32(c[0]); y = self.Y-F32(c[1]); z = self.Z-F32(c[2])
        if rot: q, s = math.cos(rot), math.sin(rot); x, y = x*q+y*s, y*q-x*s
        q = [np.abs(v)-(h-r) for v, h in zip((x, y, z), half)]
        return (np.sqrt(sum(np.maximum(v, 0)**2 for v in q))+np.minimum(np.maximum(np.maximum(q[0], q[1]), q[2]), 0)-r).astype(F32)
    # ---- drawn in the picture plane
    def sheet(self, poly, side=False, closed=True):
        """Distance to an outline drawn in x and y, negative inside; the same at every depth."""
        sc = 1/(self.step*.5); x0, y0 = self.x[0], self.y[0]; w, h = int((self.x[-1]-x0)*sc)+2, int((self.y[-1]-y0)*sc)+2; m = np.zeros((h, w), np.uint8)
        for p in (poly if isinstance(poly[0][0], (tuple, list, np.ndarray)) else [poly]):
            q = np.round((np.array(p, float)-(x0, y0))*sc*16).astype(np.int32)
            for g in ((q, np.round((np.array(p, float)*(-1, 1)-(x0, y0))*sc*16).astype(np.int32)) if side else (q,)):
                cv2.fillPoly(m, [g], 1, shift=4) if closed else cv2.polylines(m, [g], False, 1, 1, shift=4)
        inn = cv2.distanceTransform(m, cv2.DIST_L2, 5) if closed else 0; out = cv2.distanceTransform(1-m, cv2.DIST_L2, 5)
        d = (out-inn)/sc; mx, my = np.meshgrid((self.x-x0)*sc, (self.y-y0)*sc); d = cv2.GaussianBlur(d.astype(F32), (0, 0), 1.2)
        return cv2.remap(d, mx.astype(F32), my.astype(F32), cv2.INTER_LINEAR).T[:, :, None]
    def front(self, d):
        """How far the surface d reaches towards the viewer, over x and y."""
        inside = d < 0; k = d.shape[2]-1-np.argmax(inside[:, :, ::-1], 2); hit = inside.any(2); k1 = np.minimum(k+1, d.shape[2]-1)
        a = np.take_along_axis(d, k[:, :, None], 2)[:, :, 0]; b = np.take_along_axis(d, k1[:, :, None], 2)[:, :, 0]
        z = self.z[k]+self.step*np.clip(a/np.minimum(a-b, -1e-6), 0, 1); return np.where(hit, z, self.z[0]-1).astype(F32)[:, :, None]
    def bead(self, line, top, r, lift=0.0, side=False, closed=False):
        """A cord laid on a surface along a drawn line."""
        e = np.abs(self.sheet(line, side, closed)); return (np.sqrt(e*e+(self.Z-top-lift)**2)-r).astype(F32)
    # ---- out
    def mesh(self, d, name='clay', mat=None, flat=False):
        v, f, _, _ = measure.marching_cubes(d, 0.0, spacing=(self.step,)*3, gradient_direction='ascent'); f = f[:, ::-1]; v = v+self.lo; me = bpy.data.meshes.new(name)
        me.vertices.add(len(v)); me.vertices.foreach_set('co', v.astype(F32).ravel()); me.loops.add(f.size); me.loops.foreach_set('vertex_index', f.astype(np.int32).ravel())
        me.polygons.add(len(f)); me.polygons.foreach_set('loop_start', np.arange(0, f.size, 3, dtype=np.int32)); me.polygons.foreach_set('use_smooth', np.full(len(f), not flat)); me.update(calc_edges=True); me.validate()
        if not flat:       # the field's own slope, smoother than what the triangles give
            g = np.stack(np.gradient(d.astype(F32), self.step), -1); q = np.clip((v-self.lo)/self.step, 0, np.array(d.shape)-1.001); i = q.astype(int); t = (q-i).astype(F32); n = 0
            for a in (0, 1):
                for b in (0, 1):
                    for c in (0, 1): n = n+g[i[:, 0]+a, i[:, 1]+b, i[:, 2]+c]*((t[:, 0] if a else 1-t[:, 0])*(t[:, 1] if b else 1-t[:, 1])*(t[:, 2] if c else 1-t[:, 2]))[:, None]
            n = n/np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9); me.normals_split_custom_set_from_vertices(n)
        return link(me, name, mat)

def arc(c, r, a0, a1, n=24, squash=1.0):
    """Points on a circle, angles in degrees."""
    return [(c[0]+r*math.cos(math.radians(a)), c[1]+r*squash*math.sin(math.radians(a))) for a in np.linspace(a0, a1, n)]

def spline(pts, n=12):
    """A smooth line through the points, in any number of dimensions."""
    P = [np.array(p, float) for p in pts]; out = []
    for i in range(len(P)-1):
        p0, p1, p2, p3 = P[max(i-1, 0)], P[i], P[i+1], P[min(i+2, len(P)-1)]
        for q in range(n): t = q/n; out.append(.5*((2*p1)+(p2-p0)*t+(2*p0-5*p1+4*p2-p3)*t*t+(3*p1-p0-3*p2+p3)*t**3))
    return [tuple(q) for q in out]+[tuple(P[-1])]

def crescent(line, w, tip=.6):
    """An outline around a line, w wide in the middle and pointed at its ends."""
    P = np.array(line, float); k = len(P); t = np.gradient(P, axis=0); nrm = np.stack([-t[:, 1], t[:, 0]], 1)/np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-9)
    u = np.linspace(0, 1, k); e = (w/2)*np.sin(math.pi*u)**tip; return [tuple(q) for q in P+nrm*e[:, None]]+[tuple(q) for q in (P-nrm*e[:, None])[::-1]]
