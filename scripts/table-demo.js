/**
 * Fixed situations on the 1v1 table for layout checks and pictures. Everything goes through the
 * client's own socket handlers, with the packets a match would send, so what is looked at is
 * what a player would see. Nothing is sent to the server.
 */

/** Runs in the page: puts `demo.table()` and `demo.settle()` on window. */
function install() {
  /* global socket, state, showScreen */
  const ME = "DEMO-ME", FOE = "DEMO-FOE", ROOM = "DEMO";
  const card = (code) => ({ code, suit: code[0], rank: code[1], value: "23456789TJQKA".indexOf(code[1]) + 2 });
  const feed = (name, payload) => socket.listeners(name).forEach((handler) => handler({ roomId: ROOM, ...payload }));
  // The longest name there can be, unless a picture asks for a nicer one.
  let names = ["Yanyu", "WWWWWWWWWWWWWWWW"], bot = false;
  // Three people watch, unless a picture is taken for the tutorial.
  const gallery = { open: true, secret: true, seats: 3, watchers: ["WWWWWWWWWWWWWWWW", "夜鸦", "Midnight Raven"].map((name, index) => ({ playerId: `W${index}`, name, online: true })) };
  let count = 0;

  function table(changes = {}) {
    const now = {
      skill: "abyss", mode: "standard", board: ["S9", "HK", "D4"], hole: ["SK", "H9"], best: ["SK", "HK", "S9", "H9", "D4"], handName: "两对", category: 3, pot: 200, chips: [850, 950], bets: [0, 0], turn: "me",
      equipped: ["DEEP_BREATH", "BLOOD_BATTLE", "PERCEPTION", "PROBE"], energy: 5, foeEnergy: 6, valid: null, foeEffects: [], known: [], self: {}, room: {}, log: [], hidden: false, status: ["active", "active"], dealer: "me", endgame: false, ...changes,
    };
    if (now.names) [names, bot] = [now.names, Boolean(now.bot)];
    Object.assign(state, { playerId: ME, roomId: ROOM, atLobby: false, deliberateLeave: false, observedSkillIdsByPlayer: {}, revealedSkillIdsByPlayer: {}, skillSelfLog: [], skillRecentLog: [], skillMode: now.skill, gameMode: now.mode });
    const handId = `demo-${count += 1}`, turnId = `turn-${count}`, deadline = Date.now() + 24000;
    state.activeCommitment = { handId };
    feed("your_cards", { cards: now.hole.map(card) });
    const phase = { 0: "pre_flop", 3: "flop", 4: "turn", 5: "river" }[now.board.length];
    const currentBet = Math.max(...now.bets), toCall = Math.max(0, currentBet - now.bets[0]);
    const who = { me: ME, foe: FOE }[now.turn] || null;
    const skillState = { noFoldActive: false, contributionCap: null, fairnessActive: false, bettingClosed: false, disguiseActive: false, endgameWindow: null, endgameActive: false, nullifiedCommunityCardIds: [], recentLog: now.log, ...now.room };
    const skills = (energy, effects, known) => ({ loadoutConfirmed: true, abyssEnergy: energy, energyCap: 8, buildHidden: true, knownSkills: known, lockedThisHand: false, publicEffects: effects });
    const player = (index, extra) => ({ playerId: [ME, FOE][index], name: names[index], chips: now.chips[index], status: now.status[index], streetBet: now.bets[index], totalBet: 100, isConnected: true, isBot: index === 1 && bot, isReady: true, isAllIn: now.chips[index] === 0, ...extra });
    if (now.skill === "abyss") {
      feed("skill:state", { skillMode: "abyss", room: skillState, players: [], self: { equippedSkillIds: now.equipped, loadoutConfirmed: true, buildStatus: "CONFIRMED", abyssEnergy: now.energy, visibleAbyssEnergy: now.energy, energyCap: 8, skillUsesThisHand: {}, skillUsesThisGame: {}, skillEventsThisHand: 0, lockedThisHand: false, topSecretState: now.equipped.includes("TOP_SECRET") ? "ARMED" : null, topSecretCanDisarm: true, loan: { state: "AVAILABLE", borrowingLocked: false, chipDebt: 0, energyDebt: 0, tranches: [] }, ...now.self } });
    }
    feed("room_state", { gameMode: now.mode, skillMode: now.skill, phase, handNo: 3, handId, pot: now.pot, currentBet, dealer: now.dealer === "me" ? ME : FOE, activePlayerId: who, turnId, actionDeadline: who ? deadline : null, presentationBarrier: null, gallery: now.names ? null : gallery, communityCards: now.board.map(card), chipViewHidden: now.hidden, skillState, nullifiedCommunityCardIds: [], players: [player(0, { skills: skills(now.energy, [], []) }), player(1, { skills: skills(now.foeEnergy, now.foeEffects, now.known) })] });
    feed("hand_hint", { handName: now.handName, category: now.category, bestFive: now.best.map(card) });
    if (who) feed("player_turn", { playerId: who, handId, turnId, validActions: who === ME ? now.valid || ["fold", toCall ? "call" : "check", "raise", "allin"] : [], minRaise: currentBet + Math.max(50, toCall), maxBet: now.chips[0] + now.bets[0], toCall, actionDeadline: deadline, endgameWindow: now.endgame });
    showScreen("game");
  }

  /** The result of a hand, by default one in your favour with every kind of line in the ledger. */
  function settle(changes = {}) {
    const now = {
      pot: 1650, bonus: 25, effects: [], board: ["S9", "HK", "D4", "C2", "SJ"], mine: ["SK", "D9"], theirs: ["DQ", "C8"], best: ["HK", "SK", "S9", "D9", "SJ"], theirBest: ["HK", "DQ", "SJ", "S9", "C8"], handNames: ["两对", "高牌"], category: 3, ...changes,
    };
    const base = now.pot / 2;
    const total = now.effects.reduce((sum, effect) => (effect.factor ? Math.floor(sum * effect.factor) : sum + effect.amount), base + now.bonus);
    const seat = (id, index, cards, best) => ({ playerId: id, name: names[index], folded: false, cards: cards.map(card), bestFive: best.map(card), handName: now.handNames[index], handRank: 1, abyssEnergy: 5 });
    feed("hand_result", { reason: "showdown", handNo: 3, handId: state.activeCommitment?.handId, settleMs: 60000, pot: now.pot, tie: false, winner: ME, winnerName: names[0], isFinalHand: false, communityCards: now.board.map(card), nullifiedCommunityCardIds: [],
      players: [seat(ME, 0, now.mine, now.best), seat(FOE, 1, now.theirs, now.theirBest)],
      skillSettlement: { baseTransfer: base + now.bonus, standardPokerNet: base, otherBaseAdditive: 0, handRankBonusValue: now.bonus, handRankBonusApplied: now.bonus > 0, winningHandName: now.handNames[0], finalTransfer: total, preCapStandardTransfer: total, lossBeforeDefense: total, desiredTransfer: total, directGain: 0, effects: now.effects, winningHandCategory: now.category } });
  }

  window.demo = { table, settle, card, feed };
}

const LOG = (at) => [
  { at: at - 60000, skillId: "BLOOD_BATTLE", casterId: "DEMO-FOE", status: "SUCCESS", publicSummary: "WWWWWWWWWWWWWWWW 宣告「血战」" },
  { at: at - 30000, skillId: "INTIMIDATION", casterId: "DEMO-FOE", status: "SUCCESS", publicSummary: "WWWWWWWWWWWWWWWW 发动「恐吓」：本手禁止弃牌，投入上限 500，输赢封顶 800" },
];

/** name -> changes for demo.table() */
const SITUATIONS = {
  quiet: {},
  // Everything at once: bets, effects on both sides and on the table, big numbers, a debt.
  busy: {
    bets: [1050, 12250], pot: 23500, chips: [11800, 10700], known: ["BLOOD_BATTLE", "INTIMIDATION"], foeEffects: ["BLOOD_BATTLE"], valid: ["call", "raise", "allin"], room: { noFoldActive: true }, log: LOG(Date.now()),
    self: { counterArmed: true, defenseActive: true, loan: { state: "BORROWED", borrowingLocked: false, chipDebt: 150, energyDebt: 6, tranches: [{ id: "a", kind: "chip", principal: 100, amount: 150 }] } },
  },
  // As many lasting effects as four skills each can leave behind.
  effects: {
    board: ["S9", "HK", "D4", "C2", "SJ"], bets: [150, 400], chips: [700, 450], pot: 750, known: ["DESPERATION", "BLOOD_BATTLE", "DEAD_END", "INTIMIDATION"], foeEffects: ["DESPERATION", "BLOOD_BATTLE", "DEAD_END"], room: { noFoldActive: true, disguiseActive: true }, hidden: true, valid: ["call", "raise", "allin"],
    self: { breathArmed: true, defenseActive: true, bloodBattleActive: true, probeActive: true },
  },
  foe: { turn: "foe", bets: [100, 0], pot: 300, chips: [750, 950] },
  river: { board: ["S9", "HK", "D4", "C2", "SJ"], mode: "overdrive" },
  shortStack: { bets: [0, 700], pot: 900, chips: [500, 0], valid: ["fold", "call", "allin"] },
  masked: { hidden: true, room: { disguiseActive: true } },
  // The plates at their fullest: the longest names of hands, the dealer's button, a state.
  folded: { status: ["folded", "disconnected"], handName: "三条", chips: [1950, 2050], turn: "none" },
  allIn: { chips: [0, 0], bets: [1950, 1950], pot: 3900, handName: "同花顺", dealer: "foe", turn: "none" },
  endgame: { equipped: ["ENDGAME", "DEEP_BREATH"], energy: 8, endgame: true, room: { endgameWindow: { playerId: "DEMO-ME" } }, valid: ["skip_endgame"] },
  fairness: { room: { fairnessActive: true }, equipped: ["TOP_SECRET", "NULLIFICATION"], self: { lockedThisHand: true } },
  classic: { skill: "off", bets: [50, 250], pot: 500 },
};

module.exports = { install, SITUATIONS };
