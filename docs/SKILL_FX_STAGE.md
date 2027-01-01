# 技能动画舞台：现行说明

2026-12-23 完成，2026-12-26 随界面重做换了锚点和牌面，动作、节拍和音效没有改。34 个技能（24 个普通技能、9 个协议、终局）的动画和音效全部重做。用户的要求是：效果直接作用在牌桌上的真实牌、底池、筹码和面板；每个技能各有各的动作；比旧版更有冲击力，时长更长。旧方案见 `SKILL_FX_POLISH_PLAN.md`，已停用。

## 怎么看

- `npm start`，打开 `http://127.0.0.1:3002/?skillfx=gallery`。画廊在真实牌桌上播放，走的是客户端自己的事件处理，和对局里看到的一致。可切换视角和画质，也可以连续播放全部。
- `npm run capture:skill-fx` 给每个效果输出一张连环截图；加 `-- --film` 再输出一段带音效的视频（需要 ffmpeg）。参数写在 `scripts/capture-skill-fx.mjs` 开头。

## 文件分工（public/）

| 文件 | 职责 |
|---|---|
| `skill-fx-profiles.js` | 每个技能的时长、档位、颜色、可见范围，以及竖屏时名牌放哪一侧（`plateAway`） |
| `skill-fx-art.js` | 材质：全部 GLSL 着色器，按名字取用 |
| `skill-fx-engine.js` | WebGL2 舞台：时钟、粒子、接管和还原页面元素。牌面来自 `card-art.js`，和页面上的牌一样 |
| `skill-fx-scenes.js` | 编排：每个技能一个场景函数，协议和倍率在 `SETTLEMENT` |
| `skill-fx-audio.js` | 音效：全部实时合成，没有音频文件，每个技能一份按节拍写的谱 |
| `skill-fx-manager.js` | 是否播放、给谁看、排队、名牌、超时收尾 |
| `skill-fx-gallery.js` | 审阅画廊 |
| `client.js` | 把服务器事件变成场景数据（`skillFxSceneData`）、锚点（`skillFxAnchor`）、名牌文字（`skillFxPlateText`）；结算和终局的播放时机 |
| `skill-fx-art.css`、`skill-effects.css` | 名牌、画布、静态版本、画廊面板 |

一直生效到手牌结束的效果（血战、防守、禁止弃牌等）不归动画管，由 `client.js` 的 `renderActiveEffects` 在牌桌上显示成 `.effect-chip` 标签。

## 动画的位置

每个玩家区域里有三个看不见的元素 `.fx-spot`，在 `table.css` 里定位：

- `seat`：这位玩家的名牌加手牌，动画打在「人」身上时用。
- `plate`：说明技能的那一行字。
- `note`：旁边的小提示，例如能量恢复、警觉。

它们避开了牌和名牌。挪动名牌、手牌或操作区以后，要把对应的 `.fx-spot` 一起挪，再运行 `npm run verify:skill-fx`。

## 一次播放的过程

1. 服务器事件到达 `client.js`。公开事件走 `announceSkillResolved`，只给自己的走 `announcePrivateSkillResult`。
2. 千术、重启、强运这类会换牌的技能，先等新牌到达（`holdSkillFx`），再带着换牌前后的牌面一起播放。
3. `SkillFxManager.play` 决定能不能播、是否匿名、排队还是插队。
4. `FxStage.play` 运行场景，`OverlimitSkillFxAudio.play` 按同一份节拍发声。
5. 结束或被打断时，舞台把所有接管过的页面元素还原。

终局不经过管理器：`runEndgamePresentation` 直接把同一块画布借给终局遮罩。

## 改一个场景

场景函数先建好缓冲，再返回 `draw(t)`，`t` 是毫秒。`draw` 只能由 `t` 决定画面，不能累加状态，这样才能暂停、加速和逐帧截图。

```js
S.STEAL = (fx) => {
  const from = theirs(fx, "Chips"), to = mine(fx, "Chips");   // 真实元素的位置
  fx.hitstop(620, 90);                                          // 620 ms 处定格 90 ms
  const sparks = fx.burst({ n: 40, x: to.x, y: to.y, at: [1330, 1400] });
  return (t) => {
    fx.jolt(fx.el("opponentPanel"), 620, { power: 9 });         // 真实面板被撞一下
    fx.parts(sparks);
  };
};
```

常用的 `fx` 接口：

| 接口 | 作用 |
|---|---|
| `fx.box(名字)`、`fx.el(名字)` | 真实元素的位置、元素本身。名字见 `client.js` 的 `skillFxAnchor`；找不到时 `box.missing` 为真，场景必须仍能运行 |
| `fx.hide`、`fx.pose`、`fx.jolt` | 隐藏、移动、撞击真实元素。每帧重新声明，不再声明就自动还原 |
| `fx.quad`、`fx.full`、`fx.line`、`fx.ribbon` | 用某个材质画方块、全屏、直线、曲线 |
| `fx.card`、`fx.reel`、`fx.label`、`fx.text` | 画牌、滚动的牌面、文字 |
| `fx.burst`、`fx.stream`、`fx.spiral`、`fx.parts` | 建立粒子、绘制粒子 |
| `fx.hitstop`、`fx.shake` | 命中定格、整桌震动 |
| `fx.side`、`fx.foe`、`fx.mobile`、`fx.u`、`fx.data`、`fx.failed`、`fx.variant` | 发动者在哪一侧、手机布局、尺寸单位、场景数据、是否失败、分支 |

改了节拍，要同时改 `skill-fx-audio.js` 里同名的谱和 `HITS` 里的命中时刻。改了时长，在 `skill-fx-profiles.js` 里改 `durationMs`。

## 必须守住的规则

- 秘密技能只给发动者看。匿名结果（`RESULT`）不带身份、位置和数据，画面和声音都一样。
- 失败的画面不说明原因，被「绝密」挡下和普通失败相同。
- 场景只能画这位玩家已经收到的信息。零化的亮牌动画只认公开名单 `skillState.nullifiedCommunityCardIds`。
- 名牌的句子按观看者来写。双方读法不同的技能，另有一条 `fx.plate.…Foe` 给对手看。
- 场景拿走一张真实的牌，就要一直画着它的替身；还回去时，先让真牌出现，再让替身淡出。否则牌会闪一下。
- 重连恢复和重放的事件不播放动画。效果层不接收点击。
- 整桌震动只给血战、绝路、公平，手机上关闭。
- 服务器留给动画的时间：终局宣告 2600 ms，斩杀 2800 ms，绝路 2300 ms；结算面板 2000、4000 或 6000 ms。结算动画的长度由 `settlementMs` 控制，不能超过这个窗口。
- 多人牌桌用同一套场景，座位的对应写在 `multi-skills.js` 的 `anchor`；压轴、悬赏、亮牌、征税、图穷匕见、最佳观众、外星来电、商业保险、喜上眉梢、斩杀只在多人牌桌出现，见 `MULTI_SKILLS.md`。押宝的场景还在，暂时没有技能用它。
- 「绝密」挡下入侵时，动画只在本人底牌上播放，对手看不到。旧版在对局里不播放它。

## 画质

- 高：完整舞台。显卡吃力时先自动降低分辨率，仍然跟不上就改用静态版本。
- 低，或者浏览器没有 WebGL2：只显示名牌和目标边框，停留 1 到 1.4 秒。
- 没有显卡、只能用软件渲染时一律使用静态版本。测试脚本用 `window.__OVERLIMIT_FX_SOFTWARE__ = true` 绕过这一条。

## 检查

- `npm test`：`tests/skillFxStage.test.js` 不用显卡就能跑完每个场景的全部分支，检查有没有报错、无效坐标和没还原的元素；`tests/skillFxSystem.test.js` 检查保密、排队和时长。
- `npm run verify:skill-fx`（先启动服务器）：在真实浏览器里播放画廊全部条目，包括对手视角、手机、低画质和没有 WebGL 的情况。CI 会运行它。
- `npm run verify:top-secret-ui`：绝密按钮和它的动画。
- 以上都在没有显卡的机器上通过。真实显卡的流畅度和真实手机还没有测过。

## 旧文件

下面几个文件属于旧版，已经没有代码使用，可以删除：

- `public/assets/skill-fx-vapor-v1.png`
- `docs/art/SKILL_FX_MATERIAL_V1.md`
- `scripts/verify-skill-fx-art.mjs`、`scripts/capture-skill-fx-polish.mjs`、`scripts/capture-endgame-fx.mjs`（由 `scripts/capture-skill-fx.mjs` 取代）

## 零化的名单有两份

- `skillState.nullifiedCommunityCardIds`：已经公开的。动画只认这一份。
- `room_state.nullifiedCommunityCardIds`：牌面上的灰色「零化」标记用这一份。服务器按人发送，只含已公开的，以及这位玩家自己锁定、而且已经在牌桌上的牌（`GameEngine.getVisibleNullifiedCodes`）。还没发出的牌谁都收不到，包括发动者。

`tests/secretSkillPrivacy.test.js` 把同一手牌打两遍（发动与不发动），对比对手收到的全部数据，确认秘密技能不留痕迹。新增秘密技能时在那里加一行。
