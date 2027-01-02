"""Skill pictures for the game: models a scene, renders it, finishes it and writes the .webp.

    python render.py DESTINY                 one skill, final quality, into public/assets/skills/
    python render.py DESTINY,STEAL --draft   a quick look: small, only into out/
    python render.py all                     everything
    python render.py DESTINY --finish        only the finish again, from the last render
"""
import argparse, os, subprocess, time
import cv2, numpy as np
import kit, loadout, protocols, multi, finals
from names import IDS

HERE = os.path.dirname(os.path.abspath(__file__)); GAME = os.path.join(HERE, '..', '..', 'public', 'assets', 'skills')
SIZE = (540, 479)

def main():
    ask = argparse.ArgumentParser(); ask.add_argument('skills'); ask.add_argument('--draft', action='store_true'); ask.add_argument('--finish', action='store_true')
    ask.add_argument('--size', type=int); ask.add_argument('--samples', type=int); ask.add_argument('--quality', type=int, default=84); o = ask.parse_args()
    if not os.path.exists(os.path.join(HERE, 'tex', 'lens.png')): subprocess.run(['node', os.path.join(HERE, 'textures.mjs')], check=True)
    size, samples = o.size or (400 if o.draft else 800), o.samples or (36 if o.draft else 72); byid = {v: k for k, v in IDS.items()}
    os.makedirs(os.path.join(HERE, 'out'), exist_ok=True)
    for id_ in (list(byid) if o.skills == 'all' else o.skills.split(',')):
        name = byid[id_]; scene = next(getattr(m, name) for m in (loadout, protocols, multi) if name in vars(m))
        if o.finish: raw = np.load(os.path.join(HERE, 'raw', name+'.npy'))
        else: scene(size, samples); raw = kit.render(name)
        im = cv2.cvtColor((finals.make(name, raw)*255+.5).astype(np.uint8), cv2.COLOR_RGB2BGR); cv2.imwrite(os.path.join(HERE, 'out', id_+'.png'), im)
        if o.draft: continue
        small = cv2.resize(im, SIZE, interpolation=cv2.INTER_AREA); cv2.imwrite(os.path.join(GAME, id_+'.webp'), small, [cv2.IMWRITE_WEBP_QUALITY, o.quality])

if __name__ == '__main__': main()
