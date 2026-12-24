(function initSkillFxGallery(root) {
  "use strict";

  /* Review gallery for the skill stage, opened with ?skillfx.
   *
   * It plays on the real table. Every entry feeds the client the same packets a
   * match would send, through the client's own handlers, so what is reviewed here
   * is what a match shows, disclosure rules included. Nothing is emitted. */

  if (!root || !root.document) return;
  const profilesApi = root.OVERLIMIT_SKILL_FX;
  const byId = (id) => document.getElementById(id);
  const launcher = byId("btn-skill-fx-gallery");
  const panel = byId("skill-fx-gallery");
  if (!profilesApi || !launcher || !panel) return;

  const query = new URLSearchParams(root.location?.search || "");
  const debugEnabled = query.get("skillfx") === "1"
    || query.get("skillfx") === "gallery"
    || ["localhost", "127.0.0.1", "::1"].includes(root.location?.hostname || "")
    || root.__OVERLIMIT_DEV__ === true;

  if (!debugEnabled) {
    launcher.remove();
    panel.remove();
    return;
  }

  launcher.classList.remove("hidden");
  document.documentElement.dataset.skillFxDebug = "enabled";

  const tt = (key, vars) => (root.OverlimitI18n ? root.OverlimitI18n.t(key, vars) : key);
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const ui = {
    list: byId("skill-fx-gallery-list"), branches: byId("skill-fx-gallery-branches"), side: byId("skill-fx-gallery-side"),
    quality: byId("skill-fx-gallery-quality"), status: byId("skill-fx-gallery-status"), replay: byId("btn-replay-skill-fx"),
    all: byId("btn-playall-skill-fx"), stop: byId("btn-stop-skill-fx"), fold: byId("btn-fold-skill-fx-gallery"), close: byId("btn-close-skill-fx-gallery"),
  };

  // ==== a table to act on =======================================================
  const ROOM = "FXDEMO", ME = "FX-ME", FOE = "FX-FOE";
  const card = (code) => ({ code, suit: code[0], rank: code[1], value: "23456789TJQKA".indexOf(code[1]) + 2 });
  const other = (id) => (id === ME ? FOE : ME);
  const nameOf = (id) => (id === ME ? tt("fx.you") : tt("fx.opponent"));
  const skillName = (id) => (root.OverlimitI18n?.has("skills." + id + ".name") ? tt("skills." + id + ".name") : id);
  const line = (by, id) => `${nameOf(by)} · ${skillName(id)}`;
  let table = null, serial = 0;

  /* global socket, state, applySettings, rememberSkillFxRequest, getSkillFxManager, clearSkillFxQueue,
     clearHandSettlement, clearPresentationCoordinator, showScreen */
  const feed = (name, payload) => socket.listeners(name).forEach((handler) => handler({ roomId: ROOM, ...payload }));

  function freshTable(changes = {}) {
    return {
      handId: "fx-hand-" + (serial += 1), equipped: [], debt: 0, board: ["S9", "HK", "D4"], hole: ["SA", "H7"], pot: 200, energy: 6,
      chips: { [ME]: 900, [FOE]: 900 }, effects: { [ME]: [], [FOE]: [] }, log: [], marked: [], nullified: [], hidden: false, fairness: false, ...changes,
    };
  }

  function sync() {
    const board = table.board.map(card);
    const phase = { 0: "pre_flop", 3: "flop", 4: "turn", 5: "river" }[board.length] || "flop";
    const publicSkills = (id) => ({
      loadoutConfirmed: true, abyssEnergy: table.energy, energyCap: 8, buildHidden: true, knownSkills: [], lockedThisHand: table.fairness, publicEffects: table.effects[id],
    });
    const skillState = {
      noFoldActive: false, contributionCap: null, fairnessActive: table.fairness, bettingClosed: false, disguiseActive: table.hidden, endgameWindow: null,
      endgameActive: false, nullifiedCommunityCardIds: table.nullified, recentLog: table.log,
    };
    const loan = { state: table.debt ? "BORROWED" : "AVAILABLE", borrowingLocked: false, chipDebt: table.debt, energyDebt: 0, tranches: table.debt ? [{ kind: "chip", principal: 100, amount: table.debt }] : [] };
    feed("skill:state", {
      skillMode: "abyss", room: skillState, players: [ME, FOE].map((id) => ({ playerId: id, ...publicSkills(id) })),
      self: {
        equippedSkillIds: table.equipped, loadoutConfirmed: true, buildStatus: "CONFIRMED", abyssEnergy: table.energy, visibleAbyssEnergy: table.energy, energyCap: 8, skillUsesThisHand: {}, skillUsesThisGame: {},
        skillEventsThisHand: 0, lockedThisHand: table.fairness, lockReason: null, topSecretState: table.equipped.includes("TOP_SECRET") ? "ACTIVE_LOCKED" : null, topSecretCanDisarm: false, loan, loanTotalUsesThisHand: 0, loanChipUsesThisHand: 0, loanEnergyUsesThisHand: 0, loanQuota: { maxChip: 2, maxEnergy: 1, maxTotal: 2 },
      },
    });
    feed("room_state", {
      gameMode: "standard", skillMode: "abyss", phase, handNo: 1, handId: table.handId, pot: table.pot, currentBet: 0, dealer: ME,
      currentPlayer: null, activePlayerId: null, turnId: null, actionDeadline: null, presentationBarrier: null, communityCards: board,
      chipViewHidden: table.hidden, overdriveProfile: null, hasPassword: false, skillState, nullifiedCommunityCardIds: [...table.marked, ...table.nullified],
      players: [ME, FOE].map((id) => ({
        playerId: id, name: nameOf(id), chips: table.chips[id], status: "active", streetBet: 0, totalBet: 100, isConnected: true, isBot: false, isReady: true, isAllIn: false, skills: publicSkills(id),
      })),
    });
  }

  function deal(changes) {
    clearHandSettlement();
    clearPresentationCoordinator();
    clearSkillFxQueue();
    // What the last entry revealed or logged belongs to its own table.
    state.observedSkillIdsByPlayer = {};
    state.revealedSkillIdsByPlayer = {};
    state.skillRecentLog = [];
    state.skillSelfLog = [];
    // Intelligence ends in a dialog that waits for its reader; the next entry does not.
    state.privateResultQueue = [];
    byId("skill-private-modal")?.classList.add("hidden");
    state.playerId = ME;
    state.roomId = ROOM;
    state.atLobby = false;
    state.deliberateLeave = false;
    table = freshTable(changes);
    // The client tells a new hand from a changed card by the hand it has committed to.
    state.activeCommitment = { handId: table.handId };
    feed("your_cards", { cards: table.hole.map(card) });
    sync();
    showScreen("game");
  }

  // One resolved skill, in the order the server reports it.
  function resolve(id, { by, status = "SUCCESS", secret = false, data = null, detail = null, target = null, castOf = null, then = null } = {}) {
    const requestId = "fx-request-" + (serial += 1), at = Date.now(), mine = by === ME;
    if (target || castOf) rememberSkillFxRequest(requestId, castOf || id, target || {});
    if (!secret || mine) {
      feed("skill:resolved", { requestId, skillId: id, casterId: by, status, visibility: secret ? "SECRET" : "PUBLIC", publicSummary: line(by, id), publicData: data, at });
    }
    if (mine && detail) feed("skill:private-result", { resultId: requestId + "-r", requestId, skillId: id, at, ...detail });
    then?.();
    sync();
  }
  // Results nobody asked for: instincts, luck, energy coming back.
  const unprompted = (id, detail) => { feed("skill:private-result", { resultId: "fx-result-" + (serial += 1), skillId: id, at: Date.now(), ...detail }); sync(); };
  const newHole = (codes) => { table.hole = codes; feed("your_cards", { cards: codes.map(card) }); };
  const newBoard = (codes) => { table.board = codes; feed("community_cards", { cards: codes.map(card), phase: state.phase, nullifiedCommunityCardIds: table.nullified }); };
  const move = (from, to, amount) => { table.chips[from] -= amount; table.chips[to] += amount; };

  // ==== settlements =============================================================
  const HANDS = {
    1: { board: ["S9", "HK", "D4", "C2", "SJ"], win: ["SA", "H7"], lose: ["DQ", "C8"], best: ["SA", "HK", "SJ", "S9", "H7"] },
    2: { board: ["S9", "HK", "D4", "C2", "SJ"], win: ["SK", "H7"], lose: ["DQ", "C8"], best: ["HK", "SK", "SJ", "S9", "H7"] },
    3: { board: ["S9", "HK", "D4", "C2", "SJ"], win: ["SK", "D9"], lose: ["DQ", "C8"], best: ["HK", "SK", "S9", "D9", "SJ"] },
    4: { board: ["S9", "HK", "D4", "C2", "SJ"], win: ["C9", "D9"], lose: ["DQ", "C8"], best: ["S9", "C9", "D9", "HK", "SJ"] },
    5: { board: ["S9", "HT", "D4", "CQ", "SJ"], win: ["D8", "C2"], lose: ["DA", "C7"], best: ["D8", "S9", "HT", "SJ", "CQ"] },
    6: { board: ["H9", "HK", "D4", "H2", "SJ"], win: ["HA", "H6"], lose: ["DQ", "C8"], best: ["HA", "HK", "H9", "H6", "H2"] },
    7: { board: ["S9", "HK", "D4", "CK", "SJ"], win: ["C9", "D9"], lose: ["DQ", "C8"], best: ["S9", "C9", "D9", "HK", "CK"] },
    8: { board: ["S9", "H9", "D4", "C2", "SJ"], win: ["C9", "D9"], lose: ["DQ", "C8"], best: ["S9", "H9", "C9", "D9", "SJ"] },
    9: { board: ["S9", "ST", "D4", "SQ", "SJ"], win: ["S8", "C2"], lose: ["DA", "C7"], best: ["S8", "S9", "ST", "SJ", "SQ"] },
  };
  const PROTOCOLS = ["PROTOCOL_HIGH_CARD", "PROTOCOL_PAIR", "PROTOCOL_TWO_PAIR", "PROTOCOL_TRIPS", "PROTOCOL_STRAIGHT", "PROTOCOL_FLUSH", "PROTOCOL_FULL_HOUSE", "PROTOCOL_QUADS", "PROTOCOL_STRAIGHT_FLUSH"];

  function settle(winner, { category = 2, effects = [], base = 100, reason = "showdown", nullified = [], override = false } = {}) {
    const hand = HANDS[category], loser = other(winner), tie = reason === "retreat", bonus = effects.reduce((sum, effect) => sum + (effect.factor ? 0 : effect.amount || 0), 0);
    let total = base + bonus; effects.forEach((effect) => { if (effect.factor) total = Math.floor(total * effect.factor); });
    if (tie) total = 0;
    const seat = (id) => {
      const won = id === winner && !tie, folded = reason === "fold" && !won, shown = !folded && (id === ME || reason === "showdown");
      return { playerId: id, name: nameOf(id), folded, cards: shown ? (id === winner ? hand.win : hand.lose).map(card) : [], bestFive: shown && won ? hand.best.map(card) : [], handName: "", handRank: won ? category : 1, abyssEnergy: 6 };
    };
    if (reason === "showdown") newBoard(hand.board);
    table.hole = winner === ME ? hand.win : hand.lose;
    feed("hand_result", {
      reason, handNo: 1, handId: table.handId, settleMs: 6000, pot: 200, tie, winner: tie ? null : winner, winnerName: nameOf(winner), isFinalHand: false, endgameExecution: override, endgameExecutionOverride: override,
      communityCards: table.board.map(card), nullifiedCommunityCardIds: nullified, players: [ME, FOE].map(seat),
      skillSettlement: {
        baseTransfer: base + bonus, standardPokerNet: base, otherBaseAdditive: bonus, finalTransfer: total, standardTransfer: base, realizedStandardTransfer: total, preCapStandardTransfer: total,
        finalStandardTransfer: total, totalNetChipDelta: total, lossBeforeDefense: total, desiredTransfer: total, directGain: 0, netDirectChipTransfer: 0, multiplier: 1, effects, winningHandCategory: reason === "showdown" ? category : null, winningHandName: "",
      },
    });
    table.nullified = nullified;
    sync();
    return loser;
  }

  function barrier(kind, durationMs) {
    const now = Date.now();
    return { id: "fx-barrier-" + (serial += 1), kind, handNo: 1, startedAt: now, until: now + durationMs, durationMs, serverNow: now };
  }

  // ==== the programme ===========================================================
  // [branch, needs, play(caster)]. `needs` prepares the table; "own" marks a branch
  // that only its owner is ever told about.
  const cast = (id, options = {}) => (by) => resolve(id, { by, ...options });
  const SKILLS = {
    INTIMIDATION: [["cast", {}, cast("INTIMIDATION")]],
    BLOOD_BATTLE: [
      ["cast", {}, cast("BLOOD_BATTLE")],
      ["dual", {}, async (by) => { const mark = (id) => () => { table.effects[id] = ["BLOOD_BATTLE"]; }; resolve("BLOOD_BATTLE", { by, then: mark(by) }); await pause(1750); resolve("BLOOD_BATTLE", { by: other(by), then: mark(other(by)) }); }],
    ],
    DESPERATION: [["cast", {}, (by) => { table.chips[by] = 150; table.log = [{ at: Date.now(), skillId: "DESPERATION", casterId: by, status: "TRIGGERED", publicSummary: line(by, "DESPERATION") }]; sync(); }]],
    DEFENSE: [["cast", { own: true }, cast("DEFENSE", { secret: true, detail: { message: "防守已秘密生效。" } })]],
    CHEAT: [
      ["board", {}, (by) => resolve("CHEAT", { by, target: { ownIndex: 0, zone: "community", index: 1 }, detail: { message: "千术完成：你的底牌变为 K♥" }, then: () => { if (by === ME) newHole(["HK", "H7"]); newBoard(["S9", by === ME ? "SA" : "C3", "D4"]); } })],
      ["foeCard", { own: true }, cast("CHEAT", { secret: true, target: { ownIndex: 1, zone: "opponent", index: 0 }, detail: { message: "千术完成：你的底牌变为 Q♦" }, then: () => newHole(["SA", "DQ"]) })],
      ["future", { own: true }, cast("CHEAT", { secret: true, target: { ownIndex: 0, zone: "next" }, detail: { message: "千术完成：你的底牌变为 J♣" }, then: () => newHole(["CJ", "H7"]) })],
      ["deck", { own: true }, cast("CHEAT", { secret: true, target: { ownIndex: 0, zone: "deck_random" }, detail: { message: "千术完成：你的底牌变为 7♠" }, then: () => newHole(["S7", "H7"]) })],
      ["fail", { own: true }, cast("CHEAT", { secret: true, status: "FAILED", target: { ownIndex: 1, zone: "opponent", index: 0 }, detail: { message: "目标私人底牌无法被操作。" } })],
    ],
    DEEP_BREATH: [
      ["cast", { own: true }, cast("DEEP_BREATH", { secret: true })],
      ["refund", { own: true }, () => unprompted("DEEP_BREATH", { status: "REFUNDED", amount: 2, message: "深呼吸：恢复 2 点能量。" })],
    ],
    PERCEPTION: [["cast", { own: true }, () => unprompted("PERCEPTION", { message: "感知 · 对手两张底牌不同色。", node: "flop" })]],
    INTEL_ONE: [
      ["hole", { own: true }, cast("INTEL_ONE", { secret: true, target: { zone: "opponent" }, detail: { message: "情报：对手的一张底牌是 Q♦", card: card("DQ"), zone: "opponent" } })],
      ["future", { own: true }, cast("INTEL_ONE", { secret: true, target: { zone: "future", boardIndex: 4 }, detail: { message: "情报：第 5 张公共牌将是 10♠", card: card("ST"), zone: "future", boardIndex: 4 } })],
      ["fail", { own: true }, cast("INTEL_ONE", { secret: true, status: "FAILED", target: { zone: "opponent" }, detail: { message: "未能获取目标底牌信息。" } })],
    ],
    CLAIRVOYANCE: [["cast", { own: true }, cast("CLAIRVOYANCE", { secret: true, detail: { message: "灵视：对手真实能量 5；本手已结算技能事件 3 次。", opponentEnergy: 5, events: [{}, {}, {}] } })]],
    ALERT: [["cast", { own: true }, () => unprompted("ALERT", { message: "你隐约察觉到对手做了一个秘密动作。" })]],
    PROBE: [
      ["cast", { own: true }, cast("PROBE", { secret: true, detail: { message: "试探已秘密生效。" } })],
      ["fold", {}, (by) => settle(by, { reason: "fold", category: 1, base: 100, effects: [{ skillId: "PROBE", amount: 50, source: "self" }] })],
    ],
    COUNTER: [
      ["arm", { own: true }, cast("COUNTER", { secret: true, detail: { message: "反制已秘密布置。" } })],
      ["hit", {}, (by) => resolve("COUNTER", { by, status: "TRIGGERED", castOf: by === ME ? null : "BLOOD_BATTLE" })],
    ],
    FAIRNESS: [["cast", {}, (by) => resolve("FAIRNESS", { by, then: () => { table.fairness = true; } })]],
    DEAD_END: [["cast", {}, (by) => resolve("DEAD_END", { by, data: { presentationBarrier: barrier("DEAD_END_COMMIT", 2300) }, then: () => { table.pot += table.chips[by]; table.chips[by] = 0; } })]],
    TOP_SECRET: [["cast", { own: true }, () => unprompted("TOP_SECRET", { message: "绝密已生效。" })]],
    NULLIFICATION: [
      ["board", { own: true }, cast("NULLIFICATION", { secret: true, target: { mode: "board", boardIndex: 1 }, detail: { message: "零化已秘密锁定第 2 张公共牌。" }, then: () => { table.marked = ["HK"]; } })],
      ["hole", { own: true }, cast("NULLIFICATION", { secret: true, target: { mode: "hole" }, detail: { message: "零化已秘密锁定对手一张底牌。" } })],
      ["fail", { own: true }, cast("NULLIFICATION", { secret: true, status: "FAILED", target: { mode: "hole" }, detail: { message: "未能锁定该私人底牌。" } })],
      ["reveal", {}, (by) => settle(by, { category: 2, base: 100, nullified: ["HK"] })],
    ],
    RECYCLE: [["cast", {}, (by) => { feed("skill:resolved", { skillId: "RECYCLE", casterId: by, status: "TRIGGERED", publicSummary: line(by, "RECYCLE"), at: Date.now() }); sync(); }]],
    FORTUNE: [
      ["hole", { own: true }, () => { const from = table.hole.map(card), to = ["SA", "HA"]; feed("skill:private-result", { resultId: "fx-result-" + (serial += 1), skillId: "FORTUNE", at: Date.now(), message: "强运：SA H7 → SA HA", from, to: to.map(card) }); newHole(to); sync(); }],
      ["next", { own: true }, () => { feed("skill:private-result", { resultId: "fx-result-" + (serial += 1), skillId: "FORTUNE", at: Date.now(), message: "强运改写了即将发出的公共牌：C2 → DA" }); newBoard([...table.board, "DA"]); sync(); }],
      ["energy", { own: true }, () => unprompted("FORTUNE", { message: "强运：额外恢复 1 能量。" })],
    ],
    DESTINY: [
      ["cast", { own: true, board: ["S9", "HK", "D4", "C2"] }, cast("DESTINY", { secret: true, target: { cardCode: "DA" }, detail: { message: "天命已锁定：A♦ 将成为河牌。" } })],
      ["fail", { own: true, board: ["S9", "HK", "D4", "C2"] }, cast("DESTINY", { secret: true, status: "FAILED", target: { cardCode: "DQ" }, detail: { message: "天命失败：目标牌已离开可控制牌堆。" } })],
    ],
    RESTART: [["cast", { own: true }, () => resolve("RESTART", { by: ME, secret: true, detail: { message: "重启完成：SA H7 → CQ DT", from: table.hole.map(card), to: ["CQ", "DT"].map(card) }, then: () => newHole(["CQ", "DT"]) })]],
    STEAL: [
      ["cast", {}, (by) => resolve("STEAL", { by, then: () => move(other(by), by, 100) })],
      ["takeAll", { poorFoe: true }, (by) => resolve("STEAL", { by, then: () => move(other(by), by, table.chips[other(by)]) })],
    ],
    LOAN: [
      ["chip", {}, (by) => resolve("LOAN", { by, data: { mode: "chip", take: 100 }, then: () => { table.chips[by] += 100; if (by === ME) table.debt = 150; } })],
      ["energy", { own: true }, cast("LOAN", { secret: true, target: { mode: "energy" }, detail: { message: "能量贷款：立即获得 5 点能量，应偿还 6；可主动偿还。" } })],
    ],
    RETREAT: [
      ["cast", { own: true }, cast("RETREAT", { secret: true, detail: { message: "撤退已秘密生效。" } })],
      ["fold", {}, (by) => settle(by, { reason: "retreat", category: 1 })],
    ],
    DISGUISE: [["cast", {}, (by) => resolve("DISGUISE", { by, then: () => { table.hidden = by !== ME; } })]],
  };
  const SETTLEMENTS = {
    ...Object.fromEntries(PROTOCOLS.map((id, index) => [id, [["cast", {}, (by) => settle(by, { category: index + 1, effects: [{ skillId: id, factor: 2, source: "self" }] })]]])),
    MIXED: [
      ["stack", {}, (by) => settle(by, { category: 7, base: 60, effects: [{ skillId: "PROTOCOL_FULL_HOUSE", factor: 2, source: "self" }, { skillId: "BLOOD_BATTLE", factor: 2, source: "self" }, { skillId: "DESPERATION", factor: 3, source: "self" }] })],
      ["defense", {}, (by) => settle(by, { category: 3, effects: [{ skillId: "BLOOD_BATTLE", factor: 2, source: "self" }, { skillId: "DEFENSE", factor: 0.5, source: "opponent" }] })],
      ["deadEnd", {}, (by) => settle(by, { category: 1, reason: "fold", effects: [{ skillId: "DEAD_END", factor: 3, source: "self" }] })],
    ],
  };
  const declare = (execution) => (by) => resolve("ENDGAME", { by, data: { endgame: true, execution, confiscated: 100, presentationBarrier: barrier("ENDGAME_DECLARE", 2600) } });
  const ENDGAME = {
    ENDGAME: [
      ["cast", {}, declare(false)],
      ["execution", {}, declare(true)],
      ["kill", {}, () => { feed("showdown", { endgameExecutionOverride: true, presentationBarrier: barrier("ENDGAME_EXECUTION", 2800) }); }],
    ],
  };
  // Entries that are not a single skill the caster could have equipped.
  const PASSIVE_TABLE = new Set(["MIXED"]);
  const GROUPS = [["galleryGroupSkills", SKILLS], ["galleryGroupHands", SETTLEMENTS], ["galleryGroupEndgame", ENDGAME]];
  const ENTRIES = Object.assign({}, ...GROUPS.map(([, entries]) => entries));

  // ==== playing =================================================================
  let current = { id: "INTIMIDATION", branch: 0 }, run = 0;

  const labelOf = (id) => (id === "MIXED" ? tt("modal.galleryMixed") : skillName(id));
  function busy() {
    const manager = getSkillFxManager(), hud = manager?.hud?.();
    return Boolean(manager?.activeJob || manager?.queue?.length || hud?.activeJob || hud?.queue?.length || document.querySelector(".endgame-fx:not(.hidden)"));
  }
  function report(text, tone = "") { ui.status.textContent = text; ui.status.dataset.tone = tone; }

  async function play(id = current.id, branch = current.branch, side = ui.side.value) {
    const entry = ENTRIES[id]?.[branch];
    if (!entry) return false;
    const token = (run += 1), [name, needs, act] = entry, by = side === "opponent" ? FOE : ME;
    current = { id, branch };
    paint();
    if (needs.own && by !== ME) {
      report(tt("modal.gallerySuppressed"), "suppressed");
      return false;
    }
    deal({ equipped: PASSIVE_TABLE.has(id) ? [] : [id], ...(needs.board ? { board: needs.board } : {}) });
    if (needs.poorFoe) { table.chips[other(by)] = 60; sync(); }
    report(`${labelOf(id)} · ${tt("modal.galleryBranch." + name)}`);
    // Let the deal finish, so the scene measures cards where they rest.
    await pause(520);
    if (token !== run) return false;
    await act(by);
    // Some effects wait a moment for the cards or chips they act on.
    await pause(420);
    const until = Date.now() + 12000;
    do { await pause(160); } while (token === run && Date.now() < until && busy());
    return token === run;
  }

  async function playAll() {
    for (const id of Object.keys(ENTRIES)) {
      for (let branch = 0; branch < ENTRIES[id].length; branch += 1) {
        if (ENTRIES[id][branch][1].own && ui.side.value === "opponent") continue;
        if (!(await play(id, branch))) return;
        const token = run;
        await pause(420);
        if (token !== run) return;
      }
    }
  }

  function stop() {
    run += 1;
    deal();
    report("");
  }

  // ==== panel ===================================================================
  function paint() {
    ui.list.querySelectorAll("button").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.entry === current.id)));
    ui.branches.replaceChildren(...ENTRIES[current.id].map(([name], index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = tt("modal.galleryBranch." + name);
      button.setAttribute("aria-pressed", String(index === current.branch));
      button.addEventListener("click", () => play(current.id, index));
      return button;
    }));
  }

  function buildList() {
    ui.list.replaceChildren(...GROUPS.map(([title, entries]) => {
      const group = document.createElement("li"), heading = document.createElement("h3");
      heading.textContent = tt("modal." + title);
      group.append(heading, ...Object.keys(entries).map((id) => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.entry = id;
        button.textContent = labelOf(id);
        button.style.setProperty("--fxg-tone", profilesApi.getSkillFxProfile(id)?.accent || "#ffc45a");
        button.addEventListener("click", () => play(id, 0));
        return button;
      }));
      return group;
    }));
    paint();
  }

  function setQuality(value) {
    state.settings.animation = value === "low" ? "low" : "high";
    applySettings();
  }

  function open() {
    if (state.roomId && state.roomId !== ROOM) return false;
    panel.classList.remove("hidden");
    launcher.classList.add("hidden");
    ui.quality.value = state.settings.animation === "low" ? "low" : "high";
    buildList();
    deal();
    return true;
  }

  launcher.addEventListener("click", open);
  ui.replay.addEventListener("click", () => play());
  ui.all.addEventListener("click", playAll);
  ui.stop.addEventListener("click", stop);
  ui.side.addEventListener("change", () => play());
  ui.quality.addEventListener("change", () => { setQuality(ui.quality.value); play(); });
  ui.fold.addEventListener("click", () => panel.classList.toggle("is-folded"));
  // The demo table lives in the client's own state; a reload is the clean way out.
  ui.close.addEventListener("click", () => {
    const url = new URL(root.location.href);
    url.searchParams.delete("skillfx");
    root.location.replace(url.href);
  });
  root.OverlimitSkillFxGalleryRelocalize = () => { if (!panel.classList.contains("hidden")) buildList(); };
  if (query.get("skillfx") === "gallery") root.addEventListener("load", () => setTimeout(open, 60));

  root.OverlimitSkillFxGallery = Object.freeze({
    enabled: true, open, play, playAll, stop, busy, setQuality,
    entries: () => Object.fromEntries(Object.entries(ENTRIES).map(([id, branches]) => [id, branches.map(([name, needs]) => ({ name, own: Boolean(needs.own) }))])),
  });
})(typeof window !== "undefined" ? window : null);
