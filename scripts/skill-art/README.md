# 技能图片的源文件

`public/assets/skills/` 里的 43 张图片都从这里来。每张图是一个用代码搭的三维场景，用 Blender 的 Python 模块渲染，再做一次后期。没有用生成图片的模型，也没有外部素材；牌面、牌背和黑桃用的就是游戏自己的 `public/card-art.js`。

## 准备

- Python 3.13，`pip install bpy==5.3.1 opencv-python-headless numpy svgelements scikit-image`
- Node 和 `rsvg-convert`（Debian/Ubuntu 的包名是 `librsvg2-bin`），只在第一次画贴图时用

## 改一张图

```
python render.py DESTINY --draft     # 草图，约 10 秒，只写到 out/
python render.py DESTINY             # 成品，两核约 1 分钟，写进 public/assets/skills/
python render.py DESTINY --finish    # 场景不变，只重做背景、火花和调色
```

技能编号和场景名的对应在 `names.py`。

| 文件 | 内容 |
|---|---|
| `loadout.py` | 构筑页的 25 个技能，每个一个函数 |
| `protocols.py` | 9 个协议：同一套黑底金字的牌，亮的是要凑的牌型 |
| `multi.py` | 只在多人牌桌出现的 9 个技能 |
| `finals.py` | 每张图的后期：背景颜色、火花、光芒 |
| `pieces.py` | 几个场景共用的东西：金属、筹码、牌、箭头、宝石、玻璃 |
| `sculpt.py` | 像捏泥一样做脸和头：把简单形体融在一起、挖掉一块，再变成网格（恐吓） |
| `kit.py`、`outlines.py`、`post.py` | 底层：灯光、材质、几何、后期算法 |
| `textures.mjs` | 牌面、金箔蒙版和三张纸，画到 `tex/` |

`tex/`、`raw/`、`out/` 是中间文件，不进仓库。

## 构图

- 物体放在 XY 平面上，朝 +Z，大约占 -1 到 1；镜头比这个范围宽 1.245 倍，所以四周总有余地。
- 成品 540×479。主体的中心在高度 45.5% 处，下面 25% 会被名字盖住，左上角是负载，右上角是能量或「被动」。这三处不要放重要的东西，协议的右上角尤其要空。
- 同一张图也裁成方形小图用，缩到 30 像素左右仍要认得出，所以每张只放一个主体。
- 风格：暗色金属加会发光的晶石，金色点缀；背景是带技能颜色的烟，不用纯黑；金色的物体放在冷色背景上。相邻的技能背景颜色要分开。
- 图里不写字，中英文共用。
- 线稿在 `public/icons.js`，和图片画的是同一个东西，改一个要改另一个。
