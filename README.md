# 超限德州（OVERLIMIT: HOLD'EM）

网页端实时联机 Texas Hold'em 游戏：双人对局，以及 3–6 人的多人牌桌。项目采用服务端权威架构，支持标准局、高爆局、技能局（双人）、人机练习、AI 玩家、断线重连、行动倒计时、再来一局和牌堆承诺验证。

仓库：https://github.com/yanyucheng-master/overlimit-holdem

本项目定位为电子游戏与策略对战 Demo，不涉及真实货币或博彩业务。

## 本地运行

```bash
npm install
npm start
```

默认地址：`http://localhost:3002`。联机测试请用两个独立浏览器窗口；也可以在大厅创建人机房。

常用命令：

```bash
npm test
npm run verify:ui
npm run verify:interactions
npm run verify:online
npm run verify:multi-table
npm run verify:allin-fx
npm run capture:tutorial
npm run simulate:overdrive
npm run simulate:skills
npm run simulate:chip-economy
```

## 游戏模式

发牌模式与技能模式相互独立。关闭技能只代表不启用技能系统，并不代表完全原版 Texas Hold'em。《超限德州》的固定牌型奖励与基础筹码经济属于所有游戏模式共享的基础规则。

| 发牌模式 | 技能模式 | 定位 |
|---------|---------|------|
| 标准局 `standard` | 关闭 `off` | 标准发牌、不启用技能，但仍采用《超限德州》的基础筹码经济与牌型奖励规则 |
| 高爆局 `overdrive` | 关闭 `off` | 高爆发牌、不启用技能，同样采用基础筹码经济与牌型奖励 |
| 标准局 | 超限技能 `abyss` | 常规发牌 + 技能构筑 |
| 高爆局 | 超限技能 `abyss` | 高爆牌局 + 技能构筑 |

内部兼容标识仍使用 `skillMode = "abyss"` / `SKILL_MODE.ABYSS`，这不是公开品牌名。

### 标准局

- 完全随机、未经筛选的 52 张牌堆。
- 洗牌使用 Node.js `crypto` 安全随机源。
- 标准 heads-up No-Limit Texas Hold'em 下注与牌型比较规则，再加上《超限德州》的基础筹码经济与牌型奖励。

### 高爆局

高爆局保留标准下注、筹码和牌型规则，只改变服务端生成初始牌堆的方式：

1. 每手生成默认 500 个完整候选牌局。
2. 检查 52 张牌合法性和唯一性。
3. 计算双方起手潜力、最终牌型、底牌参与、公共牌直接成牌、河牌升级与反超。
4. 排除平局、弱起手、底牌不参与等不合格候选。
5. 按戏剧类型权重和高爆评分，从高分候选池中安全随机选择，而不是固定选择最高分。
6. 最终随机交换 A/B 座位，算法不读取昵称、房主、历史胜率或设备信息。

候选类型目标权重：

- 强强对抗：35%
- 河牌升级：30%
- 河牌反超：20%
- 极端爆发：15%

若严格候选不足，生成器会依次放宽为“双方至少一对”和“允许河牌影响较弱”；牌唯一、不平局、牌型正确、至少一方顺子以上及双方底牌参与仍是硬约束。最终仍失败时回退到正常安全洗牌，且循环始终有界。

### 超限技能（内部 skillMode = abyss）

- 负载上限 8，可装备 1–4 个技能，开局前构筑，开局后不可更换。
- 初始能量 4，通常上限 8；装备「天命」时个人上限为 10。
- 手牌结束：胜者 +1 能量，败者 +2，普通 Fold 按败者处理，平局双方各 +1。撤退 Fold 使用者 +0、对手 +1；公平抑制本手全部结束恢复。
- **25 个主体技能 + 9 个协议**。感知与强运概率已冻结（FROZEN_V1）。筹码贷款由系统发放 100，正常偿还系统 150。偷取每手最多夺取 75 枚未下注筹码，取光即赢整场；对手已全下时不能发动。贷款采用 V1.0 主动逐笔偿还规则：每手总计最多 2 次；借款手后欠款锁定新贷款，两手宽限后每笔筹码债务只加一次 25、能量债务只加一次 1。公平仅在违约前免利息，不免本金；无自动追缴。
- 对手开局不知道你的技能数量、总负载及具体构筑。
- 高爆局已锁定牌堆后，技能只能在其上抽/烧/移除/零化，不会重新生成候选。
- 牌堆承诺：`SHA-256(handId + dealMode + skillMode + serializedDeck + nonce)`。

### 牌型基础奖励（全模式）

牌型奖励属于游戏基础经济规则，不是技能效果。无论 `standard/overdrive` 与技能开/关，只要最终通过 Showdown 决出胜者，就发放 launch-v1 牌型基础奖励。Fold、Retreat、平局不发放。

| 牌型 | 奖励 |
|------|------|
| 高牌 | +0 |
| 一对 | +0 |
| 两对 | +0 |
| 三条 | +25 |
| 顺子 | +50 |
| 同花 | +75 |
| 葫芦 | +100 |
| 四条 | +250 |
| 同花顺 | +400 |
| 皇家同花顺 | +500 |

皇家同花顺是独立 category 10；协议 P09 同时覆盖同花顺与皇家同花顺。牌型奖励不是「自己的技能倍率」，因此不阻止 Protocol。

结算顺序：`standardPokerNet + handRankBonus + 其他基础加值（如 Probe）→ 自身合法技能倍率 → 对手产生的合法倍率 → Defense → 恐吓封顶 800（仅恐吓生效时）→ Stack Cap → 唯一整数筹码转移`。

### 对手能量公开

对手能量逐手公开、手内冻结：

- 每手结束：所有能量恢复、Fairness 抑制、Fortune 资源效果处理结束后刷新公开快照。结束阶段的私有能量偿还不会实时更新对手数字；下一手初始化前统一重算公开快照，纳入这段偿还结果，之后再次手内冻结。
- 下一手进行过程中：对手显示保持冻结，不实时变化。
- 普通对手可见：`publicEnergy = clamp(realFinalEnergy, 0, 8)`。Strong Fortune 负数显示 0；Destiny 真实 9/10 显示 8。
- 本人始终看到自己的真实当前能量，包括负数和 9/10。
- 灵视读取服务器真实当前能量，可以看到负数、9/10 与手内实时变化；这只出现在私有结果中，不会改写对手信息条上的公开冻结值。
- 普通客户端不得通过任何其他字段区分真实 0 与被遮蔽的负数 0，也不得区分真实 8 与 Destiny 被封顶后的 8。

## 多人牌桌（3–6 人）

- 可选标准或高爆，第一版没有技能，也不发牌型奖励。
- 每人 1000 筹码，打到只剩一人。盲注从 25/50 开始，每 8 手涨一级。
- 用房间号加入，空位由房主加机器人或 AI。开赛后不能加入，出局后可以旁观。
- 旁观者从出局后的下一手起能看到所有人的手牌（含弃牌）。房主可以在等待室关掉，关掉后要等真人全部出局才公开；默认开。
- 真人全部出局后牌局照常进行，AI 仍由真实模型打；所有旁观者都选「快进到结束」后，改由本地机器人快速打完。
- 另有最多 3 个旁观席，见下一节。
- 边池、未被跟注的退回、不足额全下不重开加注、奇数筹码归庄家左手起第一位赢家。
- 弃牌者的底牌不发给仍在比赛的人；每手开始发送牌堆承诺，整场结束后公开全部牌堆和 nonce。
- 轮到离线玩家时自动过牌或弃牌，5 分钟未返回由机器人接手；没有真人在线时，当前这手结束后暂停。

规则与代码结构见 `docs/MULTIPLAYER_AI_PLAN.md`。多人引擎在 `game/multi/`，与双人引擎互不影响。

## 旁观席

- 好友对局和多人牌桌各有最多 3 个旁观席，建房时、输入房间号时和等待室里都能进，开赛后也能进。快速匹配的房间不开放。
- 旁观者实时看到所有手牌、携带的技能和能量，有专属聊天区，技能发动会显示在里面。还在比赛的人收不到这些内容，但看得到谁在旁观。
- 房主可以打开保密模式（默认关）：旁观者和出局玩家都看不到未亮出和弃掉的手牌，以及任何能推出手牌的内容。
- 房主也可以坐旁观席，包括开一场全是机器人或 AI 的对局。AI 的每一步都会调用接口；没有人在看时对局暂停，不再调用。

规则、保密和代码位置见 `docs/SPECTATORS.md`。

## 界面

- 牌都在桌上，人和按钮都在桌外。整张桌子随窗口等比缩放，支持电脑、平板、竖屏手机和横放的手机，中英文都能用。
- 设置中点击任一全押特效即可试听对应配乐。全押超过 500 时，后来触发的特效和配乐会替换上一位的。小额公开全押可播放《孤注一掷》，不会打断专属曲。终局配乐优先，伪装隐藏的特效不会通过配乐泄露。
- 加注按一下就生效，旁边的刻度选金额；全押是单独的按钮。键盘 F / C / R / A 对应弃牌、过牌或跟注、加注、全押，全押和「可以过牌时弃牌」要按两次。
- 技能构筑可以存三套方案，在大厅直接看到当前这一套。
- 设计约定、文件分工和检查方法见 `docs/UI_DESIGN.md`，技能动画见 `docs/SKILL_FX_STAGE.md`。

## 机器人与 AI 玩家

- 本地机器人（`game/bots/cardAwareBot.js`）根据自己的底牌、公共牌和估算胜率下注，用于人机练习和多人补位，不调用外部接口。
- AI 玩家（`game/ai/`）由语言模型决策。房主在多人牌桌的等待室里按模型名邀请，同一个模型可以坐几个座位；双人好友房也可以邀请一个，经典和技能都行。技能房里它带一套不公开的构筑（`game/skills/duelAi.js`），在同一次回答里决定用不用技能。
- 昵称和打法由模型自己起：每个模型每种语言只问一次，之后各桌共用。座位上同时显示昵称和模型名。
- AI 玩家默认不发言，也不会向模型索要台词。服务器环境变量设 `GAME_AI_SPEECH=on` 后才会偶尔说一句，并给自己定一种说话风格。
- 模型只收到自己座位能看到的信息，只能从服务器给出的合法操作里选；超时、出错或超出当日次数时由本地机器人代打。连续失败 4 次的模型停用一分钟，不影响其他模型。
- 接口兼容 OpenAI 格式。密钥只从服务器环境变量读取，不要写进仓库。没有填密钥的模型不会出现在页面上。

| 模型 | 密钥变量 | 默认设置 |
| --- | --- | --- |
| DeepSeek V4.1 Flash | `GAME_AI_API_KEY` | 低思考，每步最多 12 秒，每天 2000 次 |
| Kimi K3.1 Pro | `GAME_AI_KIMI_API_KEY` | 中等思考（接口里的 `high`，只有 low / high / max 三档），25 秒，2000 次 |
| Kimi K3.2 Flash | 同上，可另设 `GAME_AI_KIMI_FLASH_API_KEY` | 中等思考，25 秒，2000 次 |
| MiniMax M4 | `GAME_AI_MINIMAX_API_KEY` | 中等思考，25 秒，2000 次 |
| MiniMax M3.1 Flash | 同上，可另设 `GAME_AI_MINIMAX_FLASH_API_KEY` | 中等思考，25 秒，2000 次 |
| Qwen4 Max | `GAME_AI_QWEN_API_KEY` | 低思考（只有 low / high / xhigh 三档，没有中等），25 秒，2000 次 |
| Qwen3.8 Flash | 同上，可另设 `GAME_AI_QWEN_FLASH_API_KEY` | 中等思考，25 秒，2000 次 |
| Grok 4.7 | `GAME_AI_GROK_API_KEY` | 中等思考，25 秒，不限次数 |

每个模型还可以用同样的前缀调整 `_BASE_URL`、`_MODEL`、`_EFFORT`、`_TIMEOUT_MS`（最多 25000）和 `_DAILY_LIMIT`（0 为不限），例如 `GAME_AI_KIMI_MODEL`；DeepSeek 的前缀是 `GAME_AI`，三个 Flash 的前缀是 `GAME_AI_KIMI_FLASH`、`GAME_AI_MINIMAX_FLASH` 和 `GAME_AI_QWEN_FLASH`。Flash 没有单独填密钥或接口地址时，用同一家另一个模型的；其余设置各算各的。所有模型同时进行的请求数由 `GAME_AI_MAX_CONCURRENT` 控制，默认 8。每日次数在服务重启后重新计数。

- Kimi 要用开放平台的密钥。Kimi Code 会员密钥（`sk-kimi-` 开头）只能用于编程工具，填了也不会启用。
- MiniMax 默认接国内站。国际站的密钥要另设 `GAME_AI_MINIMAX_BASE_URL=https://api.minimax.io/v1`。
- 千问用阿里云百炼的按量付费密钥，同时把 `GAME_AI_QWEN_BASE_URL` 设成创建密钥时显示的 API Host 加 `/compatible-mode/v1`，例如 `https://业务空间ID.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`。不填时用北京的旧域名。各地域的密钥和地址不通用；密钥设了 IP 白名单时，要放行服务器的出口 IP。

## 高爆评分

```text
score =
  startingHandPotentialA
  + startingHandPotentialB
  + finalHandStrengthA
  + finalHandStrengthB
  + confrontationCloseness
  + riverImpact
  + holeCardParticipation
  + dramaticProfileBonus
  - tieRisk
  - boardPlaysPenalty
  - preflopDominancePenalty
  - extremeCollisionPenalty
  - repeatedPatternPenalty
```

各评分项位于 `game/candidateScorer.js`，均为独立、可测试函数。底牌参与判断会枚举所有与最终牌力等价的最佳五张组合，避免只检查第一个组合造成误判。

## 牌堆承诺

每手开始前，服务端生成 `handId`、随机 `nonce`、模式和完整初始牌堆，并计算：

```text
SHA-256(handId + mode + skillMode + deck.map(card => card.code).join(",") + nonce)
```

开局时只发送 `handId/mode/skillMode/commitment`。摊牌手会即时发送 `nonce` 和完整初始牌堆；弃牌手为避免泄露弃牌倾向，会延迟到整场结束后统一公开。客户端把本场承诺保存在会话存储中，使用 Web Crypto 逐手重算；任一手失败后异常状态不会被后续成功结果覆盖。技能局的公开构筑、能量结算和脱敏技能操作也随 reveal 提供审计；网络载荷只包含技能、施放者、阶段和结算状态等摘要，不包含精确目标、内部失败原因或换牌前后映射，完整技能审计仅保存在服务端私有逐手记录中。

## 服务端状态机

```text
waiting
  -> pre_flop
  -> flop
  -> turn
  -> river
  -> showdown
  -> end
       -> 下一手
       -> game_over -> rematch / room_closed
```

- 双人局庄家兼小盲，pre-flop 庄家先行动。
- flop/turn/river 由非庄家先行动。
- 一方 All In 且下注已经匹配时，服务端自动发完公共牌并结算。
- 每个真人行动回合有服务器截止时间；超时可过牌时自动 Check，否则自动 Fold。
- 筹码、行动合法性、发牌和结算只由服务端修改。

## Socket.IO 协议

### 客户端到服务端

- `create_room { password?, playerName, playerId?, reconnectToken?, gameMode, skillMode }`
- `create_solo_room { playerName, playerId?, reconnectToken?, gameMode, skillMode }`
- `join_room { roomId, password?, playerName, playerId?, reconnectToken? }`
- `player_action { action, amount?, handId, turnId }`
- `skill:loadout:set { skillIds }`
- `skill:use { skillId, target?, requestId, handId, turnId, phase }`
- `skill:counter { requestId, skillId }`
- `skill:choice { ... }`
- `rematch_response { accepted }`
- `leave_room {}`

`gameMode` 为 `standard` 或 `overdrive`；`skillMode` 为 `off` 或 `abyss`。房间创建后模式不可修改。
下注操作必须回传当前 `handId + turnId`，行动窗口技能还必须回传牌局、阶段和回合上下文；服务端会拒绝网络重排、重复点击或旧页面产生的过期请求。

### 服务端到客户端

房间生命周期：

- `room_created`
- `room_joined`
- `room_state`
- `player_joined`
- `player_reconnected`
- `player_disconnected`
- `player_left`
- `left_room`
- `room_closed`
- `join_error`
- `action_error`

牌局：

- `game_started`
- `your_cards`（仅本人）
- `hand_hint`（仅本人当前已成牌型）
- `community_cards`
- `player_turn`
- `action_made`
- `showdown`
- `hand_result`
- `game_over`
- `rematch_update`
- `rematch_started`

公平验证：

- `hand_commitment { handId, mode, skillMode, commitment }`
- `hand_reveal { handId, mode, skillMode, nonce, deck, commitment, profile, equippedSkills?, skillActions? }`

## 公开房间状态

```js
{
  roomId,
  gameMode,
  phase,
  pot,
  currentBet,
  dealer,
  currentPlayer,
  activePlayerId,
  turnId,
  communityCards,
  players,
  actionDeadline,
  handId,
  deckCommitment,
  overdriveProfile
}
```

`players` 只含公开字段，例如昵称、筹码、本街下注、连接状态、准备状态和 All In 状态；不包含底牌、重连 token 或 socketId。`overdriveProfile` 在对局中只表示协议启用，不泄露候选剧情或未来牌型。

## 断线重连

- 玩家身份由 `playerId + reconnectToken` 共同验证，缺少或错误 token 都会被拒绝。
- 浏览器重新连接后会使用保存的房间号和凭证重新加入。
- 重连恢复模式、筹码、底池、当前下注、公共牌、本人底牌、行动者、剩余时间和牌堆承诺。
- 重连不会重新洗牌或重新生成高爆候选。
- 断线玩家仍是再来一局的必要参与者，在线一方不能单独开启幽灵牌局。

## UI 与可访问性

- 科技霓虹主题，中央能量核心表现底池。
- 桌面端和窄屏均提供完整下注区。
- Call 显示跟注额，Raise 显示最终下注额。
- 提供最小、半池、满池、最大快捷值和加注滑杆。
- All In 单击即提交，双方客户端都会显示纯英文全屏演出；移动设备在系统允许时提供短促震动反馈，结算弹窗会等演出结束后再出现。
- 结算展示按已公开公共牌分级：0 张 2 秒、3/4 张 4 秒、5 张 6 秒；All In 演出不占用这段展示时间。
- 手机端四技能采用 2×2 固定布局，公共牌、本人手牌和完整操作区在 320×568 起均不互相遮挡。
- 技能构筑使用高对比选中态、已选择徽标和名称摘要，放大查看不会误触选中。
- 设置支持动画强度、减少动态、音效音量、背景音乐音量、界面缩放、低性能模式和安全返回大厅。
- 系统同时尊重 `prefers-reduced-motion`。

## 项目结构

```text
server/server.js               Express + Socket.IO 服务
socket/socketHandlers.js       房间、行动、重连与限流事件
game/roomManager.js            房间和玩家生命周期
game/gameEngine.js             服务端权威牌局状态机
game/chipEconomy.js            整数筹码经济、统一转移、守恒
game/handRankBonus.js          launch-v1 牌型基础奖励
game/gameModes.js              发牌模式常量
game/skillModes.js             技能模式常量
game/skillConfig.js            能量/负载配置
game/skills/definitions.js     25 主体技能 + 9 协议定义
game/skills/skillState.js      技能运行时状态
game/skills/skillEngine.js     技能校验、反制、结算
game/candidateScorer.js        高爆候选评分
game/overdriveGenerator.js     高爆生成与分级回退
game/deckCommitment.js         SHA-256 牌堆承诺
game/pokerLogic.js             下注规则
game/handEvaluator.js          标准牌型比较（支持零化排除）
public/                        原生 HTML/CSS/JavaScript 前端
tests/                         Jest 单元与 Socket 集成测试
scripts/simulate-overdrive.js  高爆批量统计
```

## 部署

Render 配置位于 `render.yaml`：

- Build Command：`npm ci`
- Start Command：`npm start`
- Health Check：`/healthz`

房间数据保存在单进程内存中，服务重启会清空；若需要横向扩容，应增加共享状态、Socket.IO adapter 和粘性会话。
