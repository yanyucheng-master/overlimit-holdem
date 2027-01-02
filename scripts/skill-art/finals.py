"""How each picture is finished: what stands behind the object, sparks, glow and tone."""
import inspect
from post import *

CARD = 187/166          # the card in the loadout; a little wider than high

def make(name, raw, strokes=.8):
    """The finished picture, cut so that the motif stands at 45.5 % of its height and the foot is free for the name."""
    n = raw.shape[0]; full = paint(RECIPES[name](raw, n), 3.2*n/Z/512, strokes)
    h = int(round(n/CARD)); top = min(max(0, int(round(n*.5-.455*h))), n-h); return full[top:top+h]

def blood(raw, n):
    A, B = '#ff2d5d', '#d442ff'; c = (0.5, 0.478)
    bg = backdrop(n, A, B, seed=5, center=(0.5, 0.47), power=0.85, rays=0.22)
    fr = sparks(n, srgb('#ff6a4a'), 21, 54, c, 0.40, (0.8, 2.6), 9, streak=0.12, inner=0.05, tip=srgb('#ffe0b0'), curl=0.5)
    fr += flare(n, srgb('#ff8f80'), c, 0.016, 0.05, 0.8, ((0.0, 0.07), (1.5708, 0.05)), 0.0038)
    return finish(raw, bg, front=fr, exposure=1.1)

def steal(raw, n):
    A, B = '#ff8a4c', '#ff4a5c'; c = (0.42, 0.57)
    bg = backdrop(n, A, B, seed=12, center=(0.56, 0.44), power=0.95, rays=0.12)
    ex = sparks(n, srgb('#ff7a30'), 7, 46, (0.45, 0.55), 0.46, (0.7, 2.2), 7, streak=0.10, inner=0.30, direction=2.3, cone=2.0, tip=srgb('#ffe3b0'))
    return finish(raw, bg, extra=ex, exposure=1.1)

def pair(raw, n):
    A, B = '#f5d779', '#65e8e1'
    bg = backdrop(n, '#ff9a1a', '#ff5a1a', seed=31, center=(0.5, 0.42), power=1.0, rays=0.26)
    fr = sparks(n, srgb('#ffb347'), 5, 34, (0.5, 0.52), 0.50, (0.7, 2.0), 5, streak=0.0, inner=0.30, tip=srgb('#ffe9b0'))
    return finish(raw, bg, extra=fr, exposure=1.1)

def fair(raw, n):
    A, B = '#ffe7a0', '#8f9bff'
    bg = backdrop(n, '#5a5cff', '#a65cff', seed=44, center=(0.5, 0.42), power=0.62, rays=0.0)+backdrop(n, '#ffc46a', '#ffc46a', seed=45, center=(0.5, 0.22), power=0.42, rays=0.55, floor=0.0)
    fr = flare(n, srgb('#fff0c8'), (0.5, 0.205), 0.016, 0.06, 0.8, ((0.0, 0.10), (1.5708, 0.09)), 0.0036)
    return finish(raw, bg, front=fr, exposure=1.1)

def breath(raw, n):
    A, B = '#55f4db', '#42bfff'
    bg = backdrop(n, A, B, seed=61, center=(0.5, 0.36), power=0.80, rays=0.10)
    fr = sparks(n, srgb('#7ff8ff'), 9, 46, (0.5, 0.66), 0.55, (0.6, 1.8), 5, streak=0.0, inner=0.12, direction=-1.57, cone=3.6, tip=srgb('#d8fffb'))
    return finish(raw, bg, extra=fr, exposure=1.1)

def defense(raw, n):
    A, B = '#59e6ff', '#7d8cff'
    bg = backdrop(n, A, B, seed=73, center=(0.5, 0.45), power=0.72, rays=0.12)
    return finish(raw, bg, exposure=1.1)

def destiny(raw, n):
    A, B = '#ffcc62', '#ab5dff'
    bg = backdrop(n, B, '#ff5fa8', seed=83, center=(0.5, 0.5), power=1.05, rays=0.0)+backdrop(n, A, A, seed=84, center=(0.5, 0.5), power=0.16, rays=0.9, floor=0.0)
    ex = sparks(n, srgb('#ffe6b0'), 15, 90, (0.5, 0.5), 0.66, (0.5, 1.7), 5, streak=0.0, inner=0.16)
    fr = flare(n, srgb('#ffe2a0'), (0.5, 0.49), 0.018, 0.07, 0.55, ((1.43, 0.09), (-0.14, 0.07)), 0.0040)
    return finish(raw, bg, extra=ex, front=fr, exposure=1.1)

def secret(raw, n):
    A, B = '#f5c85b', '#5ee7ff'
    bg = backdrop(n, '#2f8fd0', '#5a5cff', seed=92, center=(0.5, 0.42), power=0.72, rays=0.0)+backdrop(n, '#ffb53a', '#ffb53a', seed=93, center=(0.5, 0.62), power=0.20, rays=0.0, floor=0.0)
    return finish(raw, bg, exposure=1.1)

def eye(raw, n):
    A, B = '#b57aff', '#56e8ff'
    bg = backdrop(n, A, '#5a6cff', seed=101, center=(0.5, 0.46), power=0.80, rays=0.22)
    return finish(raw, bg, exposure=1.1)

def void(raw, n):
    A, B = '#6b6cff', '#a65cff'
    bg = backdrop(n, A, B, seed=111, center=(0.5, 0.5), power=0.85, rays=0.0)
    ex = sparks(n, srgb('#8f90ff'), 17, 50, (0.5, 0.5), 0.60, (0.5, 1.8), 5, streak=0.05, inner=0.24, curl=5.0)
    return finish(raw, bg, extra=ex, exposure=1.15)

def dread(raw, n):
    bg = backdrop(n, '#4a2cff', '#ff3a2a', seed=611, center=(0.5, 0.42), power=0.55, rays=0.0)
    ex = sparks(n, srgb('#ff8a2a'), 27, 80, (0.5, 0.60), 0.95, (0.6, 2.2), 8, streak=0.03, inner=0.28, direction=-1.57, cone=2.0, tip=srgb('#ffe6b0'), curl=1.6)
    return finish(raw, bg, extra=ex, exposure=1.05)

def bolt(raw, n):
    A, B = '#ff5a8d', '#59e8ff'; c = (0.505, 0.480)
    bg = backdrop(n, A, '#a650ff', seed=131, center=(0.5, 0.48), power=0.75, rays=0.14)
    fr = sparks(n, srgb('#8ff0ff'), 23, 44, c, 0.50, (0.6, 2.0), 7, streak=0.09, inner=0.06, direction=-0.42, cone=1.0)+sparks(n, srgb('#8ff0ff'), 24, 44, c, 0.50, (0.6, 2.0), 7, streak=0.09, inner=0.06, direction=-0.42+np.pi, cone=1.0)
    fr += flare(n, srgb('#a8f4ff'), c, 0.014, 0.05, 0.8, ((-0.42, 0.20),), 0.0036)
    return finish(raw, bg, front=fr, exposure=1.1)

def swap(raw, n):
    A, B = '#33e8ff', '#ff47c8'
    bg = backdrop(n, A, B, seed=141, center=(0.36, 0.40), power=0.50, rays=0.0)+backdrop(n, B, A, seed=142, center=(0.66, 0.62), power=0.50, rays=0.0, floor=0.0)
    return finish(raw, bg, exposure=1.1)

# ------------------------------------------------------------------ the rest of the loadout
def alert(raw, n):
    bg = backdrop(n, '#3fd6c4', '#4a7dff', seed=201, center=(0.5, 0.52), power=0.72, rays=0.0)
    return finish(raw, bg, exposure=1.1)

def probe(raw, n):
    bg = backdrop(n, '#3a5cff', '#2fb8b0', seed=211, center=(0.5, 0.5), power=0.72, rays=0.0)
    fr = flare(n, srgb('#8ff5ee'), (0.5, 0.5), 0.010, 0.04, 0.35, ((0.0, 0.05), (1.5708, 0.05)), 0.0030)
    return finish(raw, bg, front=fr, exposure=1.1)

def retreat(raw, n):
    bg = backdrop(n, '#6a5cff', '#3fc8c0', seed=221, center=(0.40, 0.5), power=0.72, rays=0.10)
    ex = sparks(n, srgb('#9ffff0'), 8, 46, (0.38, 0.5), 0.66, (0.6, 1.8), 5, streak=0.06, inner=0.18, direction=0.0, cone=1.6)
    return finish(raw, bg, extra=ex, exposure=1.08)

def loan(raw, n):
    bg = backdrop(n, '#1f9a5c', '#1f8fa3', seed=231, center=(0.46, 0.46), power=0.85, rays=0.0)
    return finish(raw, bg, exposure=1.08)

def recycle(raw, n):
    bg = backdrop(n, '#35c98f', '#2f9dff', seed=241, center=(0.5, 0.5), power=0.72, rays=0.08)
    ex = sparks(n, srgb('#b8ffdf'), 18, 40, (0.5, 0.5), 0.56, (0.6, 1.7), 4, streak=0.03, inner=0.18, curl=4.0)
    return finish(raw, bg, extra=ex, exposure=1.08)

def desperation(raw, n):
    bg = backdrop(n, '#ff2b45', '#ff7a2e', seed=251, center=(0.5, 0.56), power=0.66, rays=0.0)
    ex = sparks(n, srgb('#ff8a3a'), 29, 70, (0.5, 0.80), 0.92, (0.6, 2.1), 7, streak=0.03, inner=0.22, direction=-1.57, cone=1.5, tip=srgb('#ffe6b0'), curl=1.6)
    return finish(raw, bg, extra=ex, exposure=1.05)

def perception(raw, n):
    bg = backdrop(n, '#2f74ff', '#37c9c0', seed=261, center=(0.5, 0.44), power=0.80, rays=0.0)
    return finish(raw, bg, exposure=1.08)

def intel(raw, n):
    bg = backdrop(n, '#2fb4e0', '#5a5cff', seed=271, center=(0.46, 0.46), power=0.74, rays=0.0)
    return finish(raw, bg, exposure=1.08)

def disguise(raw, n):
    bg = backdrop(n, '#8a4cff', '#33d8d0', seed=281, center=(0.5, 0.46), power=0.78, rays=0.10)
    ex = sparks(n, srgb('#e6d6ff'), 41, 40, (0.5, 0.46), 0.62, (0.5, 1.6), 4, streak=0.0, inner=0.22)
    return finish(raw, bg, extra=ex, exposure=1.1)

def restart(raw, n):
    bg = backdrop(n, '#3f8cff', '#c56cff', seed=291, center=(0.5, 0.5), power=0.78, rays=0.0)
    return finish(raw, bg, exposure=1.08)

def deadend(raw, n):
    c = (0.63, 0.49)
    bg = backdrop(n, '#ff2f4f', '#ff7a2e', seed=301, center=(0.45, 0.5), power=0.74, rays=0.08)
    fr = sparks(n, srgb('#ff9a4a'), 31, 60, c, 0.46, (0.7, 2.4), 9, streak=0.10, inner=0.03, direction=3.14, cone=3.3, tip=srgb('#ffe6b0'), curl=0.5)+flare(n, srgb('#ffb070'), c, 0.016, 0.06, 0.75, ((1.5708, 0.07), (0.0, 0.05)), 0.0036)
    return finish(raw, bg, front=fr, exposure=1.08)

def fortune(raw, n):
    bg = backdrop(n, '#148a6c', '#1f7fb0', seed=311, center=(0.5, 0.44), power=0.72, rays=0.0)+backdrop(n, '#ffc24a', '#ffc24a', seed=312, center=(0.5, 0.44), power=0.16, rays=1.5, floor=0.0)
    ex = sparks(n, srgb('#ffe08a'), 51, 60, (0.5, 0.46), 0.66, (0.5, 1.9), 5, streak=0.0, inner=0.24, tip=srgb('#fff6d8'))
    return finish(raw, bg, extra=ex, exposure=1.1)

def endgame(raw, n):
    bg = backdrop(n, '#ff6a24', '#ff2f2f', seed=321, center=(0.5, 0.56), power=0.72, rays=0.14)
    ex = sparks(n, srgb('#ff8a3a'), 61, 50, (0.5, 0.85), 0.85, (0.6, 1.9), 6, streak=0.02, inner=0.2, direction=-1.57, cone=2.0, tip=srgb('#ffe3b0'), curl=1.5)
    return finish(raw, bg, extra=ex, exposure=1.1)

# ------------------------------------------------------------------ protocols: one amber ground, a different fire behind each hand
def proto(raw, n, seed, rays=.26, power=1.0, center=(.5, .42), second='#ff5a1a', count=34, star=None, accent='#ff9a1a'):
    bg = backdrop(n, accent, second, seed=seed, center=center, power=power, rays=rays)
    ex = sparks(n, srgb('#ffb347'), seed, count, (0.5, 0.52), 0.56, (0.7, 2.0), 5, streak=0.0, inner=0.30, tip=srgb('#ffe9b0'))
    fr = flare(n, srgb('#ffe2a0'), star, 0.014, 0.055, 0.6, ((1.5708, 0.11), (0.0, 0.10)), 0.0036) if star else None
    return finish(raw, bg, extra=ex, front=fr, exposure=1.1)

def highcard(raw, n): return proto(raw, n, 401, .42, .95)
def twopair(raw, n): return proto(raw, n, 411, .22)
def trips(raw, n): return proto(raw, n, 421, .26)
def straight(raw, n): return proto(raw, n, 431, .18, .95)
def flush(raw, n): return proto(raw, n, 441, .24, .95, second='#ff3a3a')
def fullhouse(raw, n): return proto(raw, n, 451, .24)
def quads(raw, n): return proto(raw, n, 461, .46, 1.0, (.5, .46), star=(.5, .455))
def straightflush(raw, n): return proto(raw, n, 471, .60, 1.05, (.5, .5), count=70, star=(.505, .735))

# ------------------------------------------------------------------ only at the multiplayer table
def moon(n, color, center, r, power, seed=3):
    """A pale disc far behind, with the seas on it."""
    y, x = (np.mgrid[0:n, 0:n].astype(np.float32)/n-.5)*Z+.5; d = np.hypot(x-center[0], y-center[1]); disc = 1/(1+np.exp(np.clip((d-r)/.0035, -60, 60))); halo = np.exp(-(np.maximum(0, d-r)/.10))*.16*(1-disc)
    return ((disc*(.45+.75*fbm(n, 6, seed, 4))+halo)*power)[..., None]*srgb(color)

def rain(n, color, seed=5, count=150, angle=1.86, length=.10, power=1.0):
    r = np.random.default_rng(seed); img = np.zeros((n, n), np.float32); k = n/Z
    for _ in range(count):
        x, y = r.random()*n, r.random()*n; L = length*k*(.4+r.random()); b = .2+.8*r.random()**2
        cv2.line(img, (int(x*8), int(y*8)), (int((x+L*np.cos(angle))*8), int((y+L*np.sin(angle))*8)), float(b), 1, cv2.LINE_AA, 3)
    return (cv2.GaussianBlur(img, (0, 0), .55*k/512)*power)[..., None]*srgb(color)

def dry(n, a, b, angle, soft=.02):
    """1 outside, 0 in the shelter that the line a-b throws along the rain."""
    y, x = (np.mgrid[0:n, 0:n].astype(np.float32)/n-.5)*Z+.5; t = lambda yy: (yy)/np.tan(angle)
    top = a[1]+(b[1]-a[1])*np.clip((x-a[0])/(b[0]-a[0]), 0, 1); dy = y-top; l = a[0]+t(np.maximum(dy, 0)); r_ = b[0]+t(np.maximum(dy, 0)); s = lambda v: np.clip(v/soft+.5, 0, 1)
    return (1-s(dy)*s(x-l)*s(r_-x))[..., None]

def sweep(raw, n):
    bg = backdrop(n, '#3a55ff', '#ff5f8f', seed=501, center=(0.5, 0.5), power=0.62, rays=0.0)+moon(n, '#ffe3b4', (0.635, 0.30), 0.235, 2.3)
    ex = sparks(n, srgb('#ff9ab0'), 71, 36, (0.5, 0.5), 0.66, (0.8, 2.6), 2.5, streak=0.0, inner=0.24)
    return finish(raw, bg, extra=ex, exposure=1.08)

def alien(raw, n):
    bg = backdrop(n, '#5a3cff', '#3fe08a', seed=511, center=(0.5, 0.36), power=0.78, rays=0.0)+backdrop(n, '#3fe08a', '#3fe08a', seed=512, center=(0.5, 0.78), power=0.32, rays=0.0, floor=0.0)
    ex = sparks(n, srgb('#dfe6ff'), 72, 90, (0.5, 0.3), 0.90, (0.4, 1.3), 4, streak=0.0, inner=0.20)
    return finish(raw, bg, extra=ex, exposure=1.08)

def insurance(raw, n):
    bg = backdrop(n, '#2f6bd8', '#5a5cff', seed=521, center=(0.5, 0.36), power=0.74, rays=0.0)+rain(n, '#9fd0ff', 5, 230, 1.86, .11, .60)*dry(n, (.10, .43), (.84, .40), 1.86)
    return finish(raw, bg, exposure=1.08)

def lastact(raw, n):
    bg = backdrop(n, '#8a3cff', '#ff4fa0', seed=531, center=(0.5, 0.60), power=0.80, rays=0.0)
    ex = sparks(n, srgb('#ffd0ec'), 73, 50, (0.5, 0.5), 0.34, (0.5, 1.5), 3, streak=0.0, inner=0.05)
    return finish(raw, bg, extra=ex, exposure=1.08)

def bounty(raw, n):
    bg = backdrop(n, '#d8501f', '#ff9a3a', seed=541, center=(0.46, 0.44), power=1.25, rays=0.20)
    return finish(raw, bg, exposure=1.06)

def opencard(raw, n):
    bg = backdrop(n, '#35c6ee', '#5a7bff', seed=551, center=(0.55, 0.48), power=0.72, rays=0.62)
    ex = sparks(n, srgb('#d8fbff'), 74, 50, (0.56, 0.5), 0.62, (0.6, 1.9), 6, streak=0.05, inner=0.30)
    return finish(raw, bg, extra=ex, exposure=1.06)

def spectate(raw, n):
    bg = backdrop(n, '#b0358f', '#7a4cff', seed=561, center=(0.48, 0.44), power=0.86, rays=0.0)
    return finish(raw, bg, exposure=1.06)

def dagger(raw, n):
    bg = backdrop(n, '#b01f38', '#ff6a3a', seed=571, center=(0.5, 0.46), power=0.92, rays=0.10)
    return finish(raw, bg, exposure=1.06)

def tax(raw, n):
    bg = backdrop(n, '#6a35e0', '#ff5a7a', seed=581, center=(0.5, 0.45), power=0.78, rays=0.0)+backdrop(n, '#ffc24a', '#ffc24a', seed=582, center=(0.5, 0.45), power=0.10, rays=1.2, floor=0.0)
    return finish(raw, bg, exposure=1.08)

RECIPES = {k: v for k, v in list(globals().items()) if inspect.isfunction(v) and list(inspect.signature(v).parameters) == ['raw', 'n']}
