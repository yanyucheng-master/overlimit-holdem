"""Linear render -> finished icon: glow, backdrop, tone, sharpening."""
import numpy as np, cv2
Z = 1.245   # as in kit.py: positions below are given in the object's own square

def srgb(h):
    h = h.lstrip('#'); c = np.array([int(h[i:i+2], 16)/255 for i in (0, 2, 4)], np.float32)
    return np.where(c <= 0.04045, c/12.92, ((c+0.055)/1.055)**2.4).astype(np.float32)
def enc(x):
    x = np.clip(x, 0, 1); return np.where(x <= 0.0031308, 12.92*x, 1.055*x**(1/2.4)-0.055)
def dec(x): return np.where(x <= 0.04045, x/12.92, ((x+0.055)/1.055)**2.4)

def blur(a, s): return cv2.GaussianBlur(a, (0, 0), s, borderType=cv2.BORDER_CONSTANT) if s < 40 else cv2.resize(cv2.GaussianBlur(cv2.resize(a, None, fx=.25, fy=.25, interpolation=cv2.INTER_AREA), (0, 0), s/4, borderType=cv2.BORDER_CONSTANT), (a.shape[1], a.shape[0]), interpolation=cv2.INTER_CUBIC)

def bloom(rgb, thr=1.0, knee=0.6, scale=1.0, w=(0.30, 0.26, 0.20, 0.14)):
    l = rgb.max(-1, keepdims=True)
    f = np.clip((l-thr+knee)/(2*knee+1e-6), 0, 1)**2
    hot = rgb*np.maximum(f*0.5*(l < thr+knee), (l-thr)/np.maximum(l, 1e-5)*(l >= thr+knee))
    hot = np.minimum(hot, 14)
    k = rgb.shape[0]/Z/512*scale
    return sum(wi*blur(hot, s*k) for wi, s in zip(w, (2.2, 7, 20, 55)))

def filmic(x, exposure=1.0):
    """ACES fit: deep blacks, hot lights that go pale instead of clipping flat."""
    x = x*exposure*0.72
    m1 = np.array([[0.59719, 0.35458, 0.04823], [0.07600, 0.90834, 0.01566], [0.02840, 0.13383, 0.83777]], np.float32)
    m2 = np.array([[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]], np.float32)
    v = x @ m1.T; v = (v*(v+0.0245786)-0.000090537)/(v*(0.983729*v+0.4329510)+0.238081); return np.clip(v @ m2.T, 0, 1)

def fbm(n, octaves=6, seed=0, base=3, gain=0.55):
    r = np.random.default_rng(seed); out = np.zeros((n, n), np.float32); amp = 1; tot = 0; f = base
    for _ in range(octaves):
        g = r.random((f+3, f+3)).astype(np.float32)
        big = cv2.resize(g, (int(n*(f+3)/f), int(n*(f+3)/f)), interpolation=cv2.INTER_CUBIC)[:n, :n]
        out += big*amp; tot += amp; amp *= gain; f *= 2
        if f > n: break
    return out/tot

def warp(img, dx, dy, k):
    n = img.shape[0]; y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    return cv2.remap(img, x+(dx-0.5)*k, y+(dy-0.5)*k, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)

def backdrop(n, accent, second, seed=1, center=(0.5, 0.5), power=1.0, rays=0.0, swirl=0.6, floor=1.0):
    """The abyss behind the object: smoke that the skill's own light falls into."""
    fy, fx = np.mgrid[0:n, 0:n].astype(np.float32)/n
    x, y = (fx-.5)*Z+.5, (fy-.5)*Z+.5
    dx, dy = x-center[0], y-center[1]; r = np.sqrt(dx*dx+dy*dy)+1e-6; a = np.arctan2(dy, dx)
    s1, s2, s3 = fbm(n, 6, seed), fbm(n, 6, seed+1), fbm(n, 6, seed+2)
    smoke = warp(s3, s1, s2, n*0.55)
    smoke = np.clip((smoke-0.36)*2.9, 0, 1.4)**1.5
    arms = 0.5+0.5*np.sin(3*(a+2.1*np.log(r+0.05))+1.3*seed)      # the table's vortex, far away
    body = smoke*(1-swirl+swirl*arms)
    fall = np.exp(-(r/0.40)**2); wide = np.exp(-(r/0.78)**2)
    ac, sc = srgb(accent), srgb(second)
    img = np.zeros((n, n, 3), np.float32)
    # never black: the ground carries the skill's colour, as the tiles of the page do
    img += np.array([0.0060, 0.0050, 0.0135], np.float32)+(ac*0.020+sc*0.006)*floor
    img += (wide*0.085*floor)[..., None]*ac*power
    img += (body*(0.16+1.0*fall))[..., None]*ac*0.60*power
    img += (fall**1.4*0.26)[..., None]*ac*power
    f2 = np.exp(-(((dx+0.28)**2+(dy-0.30)**2)/0.12))
    img += (body*f2)[..., None]*sc*0.42*power
    if rays:
        rr = np.random.default_rng(seed+9); streak = np.zeros(720, np.float32)
        for _ in range(46): streak[rr.integers(0, 720)] += rr.random()**2
        streak = cv2.GaussianBlur(np.tile(streak, 3)[None], (0, 0), 2.0)[0][720:1440]
        v = np.interp((a+np.pi)/(2*np.pi)*719, np.arange(720), streak)
        img += (v*np.exp(-r/0.30)*np.clip(r/0.10, 0, 1))[..., None]*ac*rays*3
    vign = np.clip(1.10-0.62*(np.maximum(0, np.sqrt((fx-.5)**2+(fy-.5)**2)-0.26)/0.44)**1.5, 0.35, 1)
    return img*vign[..., None]

def sparks(n, color, seed=3, count=60, center=(0.5, 0.5), spread=0.42, size=(0.6, 2.4), hot=6.0, streak=0.0, inner=0.1, direction=None, cone=3.2, tip=None, curl=0.0):
    """Embers thrown out from a point: thin tails, a hot head, most of them small."""
    r = np.random.default_rng(seed); img = np.zeros((n, n, 3), np.float32)
    color = np.asarray(color, np.float32); tip = color if tip is None else np.asarray(tip, np.float32)
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    for _ in range(count):
        a = r.random()*2*np.pi if direction is None else direction+(r.random()-0.5)*cone
        far = r.random()**0.75; d = (inner+(spread-inner)*far)*n/Z
        w = (size[0]+(size[1]-size[0])*r.random()**3)*n/Z/512
        b = (0.35+0.65*r.random())*(1-0.45*far)
        L = max(streak*(0.25+1.1*r.random()**1.6)*n/Z, w)
        hx, hy = ((center[0]-.5)/Z+.5)*n+np.cos(a)*(d+L), ((center[1]-.5)/Z+.5)*n+np.sin(a)*(d+L)
        a2 = a+curl*(r.random()-.5); ux, uy = np.cos(a2), np.sin(a2)
        pad = int(L+6*w+2); x0, x1, y0, y1 = int(max(0, hx-pad)), int(min(n, hx+pad)), int(max(0, hy-pad)), int(min(n, hy+pad))
        if x1 <= x0 or y1 <= y0: continue
        X, Y = xx[y0:y1, x0:x1]-hx, yy[y0:y1, x0:x1]-hy
        t = -(X*ux+Y*uy); v = np.abs(-X*uy+Y*ux)
        k = np.clip(1-t/L, 0, 1)*(t >= 0)
        ww = w*(0.25+0.75*k)
        body = np.exp(-(v/ww)**2)*k**1.5
        head = np.exp(-((X*X+Y*Y)/(w*w*0.55)))
        img[y0:y1, x0:x1] += (b*hot)*(body[..., None]*color*0.8+head[..., None]*tip*1.3)
    return img

def flare(n, color, center=(0.5, 0.5), core=0.02, halo=0.055, power=1.0, arms=((0.0, 0.10), (1.5708, 0.07)), width=0.0045, tint=None):
    y, x = (np.mgrid[0:n, 0:n].astype(np.float32)/n-.5)*Z+.5; dx, dy = x-center[0], y-center[1]; d = np.hypot(dx, dy)
    f = np.exp(-(d/core)**2)*18+np.exp(-(d/halo)**2)*1.8
    for ang, ln in arms:
        u = dx*np.cos(ang)+dy*np.sin(ang); v = -dx*np.sin(ang)+dy*np.cos(ang)
        f = f+7*np.exp(-(v/width)**2)*np.exp(-np.abs(u)/ln)
    return power*f[..., None]*np.asarray(color, np.float32)

def paint(s, radius=3, amount=0.6):
    """Brush feel: each pixel takes the mean of the calmest of its surrounding sectors (Kuwahara),
    so surfaces break into strokes and edges stay where they are."""
    rgb = s[..., :3].astype(np.float32); n = rgb.shape[0]; R = radius
    g = cv2.GaussianBlur(rgb, (0, 0), 1.0).mean(-1)
    gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1)
    E, F, G = (cv2.GaussianBlur(v, (0, 0), 2.5) for v in (gx*gx, gx*gy, gy*gy))
    ang = 0.5*np.arctan2(2*F, E-G)+np.pi/2
    lam = np.sqrt((E-G)**2+4*F*F); an = lam/(E+G+1e-6)
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    ca, sa = np.cos(ang), np.sin(ang); al = 1+an*1.2
    num = np.zeros_like(rgb); den = np.zeros((n, n, 1), np.float32)
    for k in range(8):
        m = np.zeros_like(rgb); q = np.zeros_like(rgb); W = 0
        for rr in np.linspace(0.25, 1, 4):
            for da in (-0.30, 0, 0.30):
                t = k*np.pi/4+da; u, v = np.cos(t)*rr*R*al, np.sin(t)*rr*R/al
                w = np.exp(-1.2*rr*rr)
                smp = cv2.remap(rgb, (xx+u*ca-v*sa).astype(np.float32), (yy+u*sa+v*ca).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
                m += w*smp; q += w*smp*smp; W += w
        m /= W; var = np.abs(q/W-m*m).sum(-1, keepdims=True)
        wt = 1/(1+(255*np.sqrt(var)*0.9)**4); num += m*wt; den += wt
    o = rgb*(1-amount)+num/np.maximum(den, 1e-9)*amount
    return np.concatenate([o, s[..., 3:]], -1) if s.shape[-1] == 4 else o

def finish(raw, bg, extra=None, front=None, exposure=1.0, bloom_amt=1.0, thr=1.0, sat=1.08, contrast=1.05, sharp=0.55, lift=0.0):
    """Object, light behind it, light before it and the ground, as one picture in sRGB."""
    rgb, a = raw[..., :3].copy(), np.clip(raw[..., 3:4], 0, 1)
    if extra is not None: rgb = rgb+extra*(1-a)
    if front is not None: rgb = rgb+front
    s = enc(filmic(rgb+bloom(rgb, thr)*bloom_amt+bg*(1-a), exposure))
    l = (s*np.array([0.299, 0.587, 0.114], np.float32)).sum(-1, keepdims=True); s = np.clip(0.5+(l+(s-l)*sat-0.5)*contrast+lift, 0, 1)
    k = s.shape[0]/256; s = s+sharp*(s-cv2.GaussianBlur(s, (0, 0), 0.9*k))+0.20*sharp*(s-cv2.GaussianBlur(s, (0, 0), 5*k))
    return np.clip(s, 0, 1)
