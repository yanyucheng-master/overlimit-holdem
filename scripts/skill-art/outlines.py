"""SVG outlines -> 2D point loops, in icon space (y up, centred)."""
import numpy as np, re, subprocess, json, os
from svgelements import Path, Line, Move, Close

def loops(d, n=14, scale=1.0, center=(0, 0), flip=True, tol=1e-4):
    out = []
    p = Path(d)
    for sub in p.as_subpaths():
        pts = []
        for seg in Path(sub):
            if isinstance(seg, Move): pts.append((seg.end.x, seg.end.y)); continue
            k = 1 if isinstance(seg, (Line, Close)) else n
            for i in range(1, k+1):
                q = seg.point(i/k); pts.append((q.x, q.y))
        a = [pts[0]]
        for q in pts[1:]:
            if (q[0]-a[-1][0])**2+(q[1]-a[-1][1])**2 > tol**2: a.append(q)
        if (a[0][0]-a[-1][0])**2+(a[0][1]-a[-1][1])**2 < tol**2: a.pop()
        out.append([((x-center[0])*scale, (-(y-center[1]) if flip else (y-center[1]))*scale) for x, y in a])
    return out

SUITS = {
 'S': "M12 1.6C11.4 2.6 3 9.6 3 14.6c0 2.9 2.1 4.9 4.7 4.9 1.5 0 2.8-.7 3.6-1.8-.1 2-.9 3.7-2.3 4.7h6c-1.4-1-2.2-2.7-2.3-4.7.8 1.1 2.1 1.8 3.6 1.8 2.6 0 4.7-2 4.7-4.9 0-5-8.4-12-9-13Z",
 'H': "M12 21.8C11.2 20.9 2.6 15.2 2.6 8.9c0-3.2 2.3-5.5 5.1-5.5 1.8 0 3.4.9 4.3 2.5.9-1.6 2.5-2.5 4.3-2.5 2.8 0 5.1 2.3 5.1 5.5 0 6.3-8.6 12-9.4 12.9Z",
 'D': "M12 1.6c1.7 3.7 4.6 7.5 7.9 10.4-3.3 2.9-6.2 6.7-7.9 10.4-1.7-3.7-4.6-7.5-7.9-10.4 3.3-2.9 6.2-6.7 7.9-10.4Z",
 'C': "M12 1.9a4.7 4.7 0 0 1 4 7.2 4.7 4.7 0 1 1-3.3 8.3c.1 2.1.9 3.9 2.3 5h-6c1.4-1.1 2.2-2.9 2.3-5A4.7 4.7 0 1 1 8 9.1a4.7 4.7 0 0 1 4-7.2Z",
}
def suit(s, size=1.0, n=14): return loops(SUITS[s], n=n, scale=size/21.0, center=(12, 12))

def rounded(w, h, r, n=8):
    pts = []
    for cx, cy, a0 in ((w/2-r, h/2-r, 0), (-w/2+r, h/2-r, 90), (-w/2+r, -h/2+r, 180), (w/2-r, -h/2+r, 270)):
        for i in range(n+1):
            a = np.radians(a0+90*i/n); pts.append((cx+r*np.cos(a), cy+r*np.sin(a)))
    return pts

def circle(r, n=96, c=(0, 0)): return [(c[0]+r*np.cos(2*np.pi*i/n), c[1]+r*np.sin(2*np.pi*i/n)) for i in range(n)]
