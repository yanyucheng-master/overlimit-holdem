"use strict";

/**
 * Skills for the AI player of a 1v1 room: which build it brings, what it may know, how its
 * choice is handed to the skill engine, and what the local bot does when the model gives no
 * answer. The preset practice bot does not come through here.
 *
 * The multiplayer table has rules of its own (multi/skills); targets are written the way it writes them ({ zone, index, own, card }), so
 * both tables share one answer format; toEngineTarget() turns them into what the engine reads.
 */
const { GAME_MODE } = require("../gameModes");
const { getSkillDefinition, isActiveSkill } = require("./definitions");
const { getPublicSkillSummary, getRealEnergy, getEffectiveEnergyCost, isChipViewHiddenFor } = require("./skillState");
const { pickNull, pickRiver, think } = require("../multi/skills/bot");
const { STYLES } = require("../bots/cardAwareBot");

/**
 * Builds by playing style, each within the load limit of 8. Loan (debts to pay back), Alert and
 * Perception (hints in words) are left out: an AI player has no use for them yet.
 */
const BUILDS = Object.freeze({
  steady: [
    ["DEFENSE", "BLOOD_BATTLE", "DESPERATION", "DEEP_BREATH"],
    ["INTEL_ONE", "RETREAT", "BLOOD_BATTLE", "PROTOCOL_PAIR"],
    ["TOP_SECRET", "DEFENSE", "PROTOCOL_PAIR", "PROTOCOL_TWO_PAIR"],
  ],
  careful: [
    ["DEFENSE", "RETREAT", "DESPERATION", "DEEP_BREATH"],
    ["FAIRNESS", "RETREAT", "PROTOCOL_PAIR", "PROTOCOL_TWO_PAIR"],
    ["RESTART", "RETREAT", "PROTOCOL_TWO_PAIR", "DEEP_BREATH"],
  ],
  bold: [
    ["DEAD_END", "BLOOD_BATTLE", "PROBE"],
    ["INTIMIDATION", "BLOOD_BATTLE", "DESPERATION", "DEEP_BREATH"],
    ["STEAL", "BLOOD_BATTLE", "PROBE", "DEEP_BREATH"],
  ],
  loose: [
    ["RESTART", "BLOOD_BATTLE", "PROTOCOL_PAIR", "PROTOCOL_TWO_PAIR"],
    ["DESTINY", "DESPERATION", "DEEP_BREATH"],
    ["FORTUNE", "DESPERATION", "PROTOCOL_PAIR"],
  ],
  tricky: [
    ["CHEAT", "RETREAT", "PROBE"],
    ["COUNTER", "BLOOD_BATTLE", "PROBE", "DEEP_BREATH"],
    ["NULLIFICATION", "BLOOD_BATTLE", "DEEP_BREATH"],
    ["DISGUISE", "CLAIRVOYANCE", "PROBE"],
    ["ENDGAME", "RETREAT"],
  ],
});
/** Small hands hardly ever win a high-impact deal, so their protocols make way for bigger ones. */
const OVERDRIVE_SWAP = Object.freeze({ PROTOCOL_PAIR: "PROTOCOL_FLUSH", PROTOCOL_TWO_PAIR: "PROTOCOL_FULL_HOUSE" });

const pickFrom = (list, random) => list[Math.min(list.length - 1, Math.floor(random() * list.length))];

function pickAiLoadout({ style, gameMode, random = Math.random } = {}) {
  const build = pickFrom(BUILDS[style] || Object.values(BUILDS).flat(), random);
  return gameMode === GAME_MODE.OVERDRIVE ? build.map((id) => OVERDRIVE_SWAP[id] || id) : [...build];
}

// —— What it may know ——

/** A target that is always there, to ask the engine whether a skill can be used at all right now. */
const SAMPLE_TARGETS = Object.freeze({
  INTEL_ONE: { zone: "opponent" },
  NULLIFICATION: { mode: "board", boardIndex: 0 },
  DESTINY: { cardCode: "SA" },
  CHEAT: { ownIndex: 0, zone: "opponent", index: 0 },
});

const OWN_EFFECTS = Object.freeze({
  breathArmed: "DEEP_BREATH", defenseActive: "DEFENSE", counterArmed: "COUNTER", retreatActive: "RETREAT", probeActive: "PROBE",
  bloodBattleActive: "BLOOD_BATTLE", desperationActive: "DESPERATION", disguiseActive: "DISGUISE", deadEndActive: "DEAD_END",
});

/** The part of the view that is about skills: exactly what a person in this seat could see. */
function duelSkillView(room, index, skillEngine) {
  const me = room.players[index];
  const rivalIndex = index === 0 ? 1 : 0;
  const rival = room.players[rivalIndex];
  const runtime = me.skillRuntime;
  const seen = getPublicSkillSummary(rival);
  const held = runtime.equippedSkillIds.map(getSkillDefinition);
  const told = runtime.privateResults || [];
  const board = new Map(told.filter((note) => note.skillId === "INTEL_ONE" && note.zone === "future" && note.card).map((note) => [note.boardIndex, note.card.code]));
  // A river named by Destiny came later than any look at it.
  const destiny = (room.skillState?.skillActionLog || []).findLast((entry) => entry.skillId === "DESTINY" && entry.casterId === me.playerId && entry.status === "SUCCESS");
  if (destiny?.audit?.targetCardCode) board.set(4, destiny.audit.targetCardCode);
  const holes = told.filter((note) => note.skillId === "INTEL_ONE" && note.zone === "opponent" && note.card).map((note) => note.card.code);
  const look = told.findLast((note) => note.skillId === "CLAIRVOYANCE" && note.events);
  return {
    duel: true,
    chipsHidden: isChipViewHiddenFor(room, me),
    totalBet: me.totalBet,
    energy: getRealEnergy(me),
    skills: held.filter(isActiveSkill).map((skill) => ({
      id: skill.id,
      cost: getEffectiveEnergyCost(me, skill, SAMPLE_TARGETS[skill.id]),
      usable: skillEngine.validateUse(room, me, skill.id, SAMPLE_TARGETS[skill.id] || {}).ok,
    })),
    passives: held.filter((skill) => !isActiveSkill(skill)).map((skill) => skill.id),
    marks: [
      ...Object.entries(OWN_EFFECTS).filter(([flag]) => runtime[flag]).map(([, id]) => ({ seat: index, id })),
      ...seen.publicEffects.map((id) => ({ seat: rivalIndex, id })),
    ],
    noFold: Boolean(room.skillState?.noFoldActive),
    knownBoard: [...board].filter(([at]) => at >= room.communityCards.length).map(([at, card]) => ({ index: at, card })),
    knownHoles: holes.length ? { [rivalIndex]: [...new Set(holes)] } : {},
    reads: look ? [{ target: rivalIndex, energy: look.opponentEnergy, skills: look.events.map((event) => event.skillId) }] : [],
    rivals: [{ seat: rivalIndex, energy: seen.abyssEnergy, known: seen.knownSkills }],
  };
}

// —— Using a skill ——

/** Turns { zone, index, own, card } into the target the engine expects. */
function toEngineTarget(room, player, id, target = {}) {
  const { zone, index, card } = target;
  const weaker = (player.cards[1]?.value ?? 0) < (player.cards[0]?.value ?? 0) ? 1 : 0;
  const own = target.own === 0 || target.own === 1 ? target.own : weaker;
  switch (id) {
    case "INTEL_ONE": return zone === "board" ? { zone: "future", boardIndex: index } : { zone: "opponent" };
    case "NULLIFICATION": return zone === "hole" ? { mode: "hole" } : { mode: "board", boardIndex: index };
    case "DESTINY": return { cardCode: card };
    case "CHEAT":
      if (zone === "hole") return { ownIndex: own, zone: "opponent", index: index === 1 ? 1 : 0 };
      if (zone === "board") return { ownIndex: own, zone: index < room.communityCards.length ? "community" : "future", index };
      return { ownIndex: own, zone: "deck_random" };
    default: return {};
  }
}

/** What a bot does with the skills that are not about the one opponent as such. */
function chooseSharedSkill(view, { win, decision, random = Math.random }) {
  const can = (id) => view.skills.some((skill) => skill.id === id && skill.usable);
  const [rival] = view.opponents;
  const edge = win * 2 - 1;
  const preflop = !view.board.length;
  const { toCall } = view.legal;
  const stake = toCall / Math.max(1, view.chips + view.totalBet);

  if (decision.action === "fold") {
    if (can("RESTART") && preflop && toCall <= view.bigBlind * 3) return { id: "RESTART" };
    if (can("CHEAT") && view.board.length >= 3 && view.board.length < 5 && toCall <= view.pot * 0.5) {
      return { id: "CHEAT", target: { zone: "deck", own: view.hole[0].value <= view.hole[1].value ? 0 : 1 } };
    }
    if (can("RETREAT") && view.totalBet >= view.bigBlind * 2) return { id: "RETREAT" };
    return null;
  }
  if (can("DESTINY")) {
    const card = pickRiver(view);
    if (card) return { id: "DESTINY", target: { card } };
  }
  if (can("NULLIFICATION") && toCall > 0) {
    const index = pickNull(view, random);
    if (index != null) return { id: "NULLIFICATION", target: { zone: "board", index } };
  }
  if (can("BLOOD_BATTLE") && !preflop && edge > 0.32) return { id: "BLOOD_BATTLE" };
  if (can("DEFENSE") && stake >= 0.25) return { id: "DEFENSE" };
  if (can("INTEL_ONE") && view.board.length >= 3 && view.board.length < 5 && toCall > view.pot * 0.3) {
    return { id: "INTEL_ONE", target: { zone: "board", index: view.board.length } };
  }
  if (can("CLAIRVOYANCE") && view.energy >= 6 && random() < 0.3) return { id: "CLAIRVOYANCE", target: { seat: rival.seat } };
  if (can("DEEP_BREATH") && view.energy <= 6 && (preflop || random() < 0.4)) return { id: "DEEP_BREATH" };
  return null;
}

/** The skills against this one opponent come first. */
function chooseDuelSkill(view, options) {
  const { win, decision, random = Math.random } = options;
  const can = (id) => view.skills.some((skill) => skill.id === id && skill.usable);
  const edge = win * 2 - 1;
  const preflop = !view.board.length;
  const [rival] = view.opponents;
  const [facts] = view.rivals;
  if (decision.action !== "fold") {
    const against = view.marks.filter((mark) => mark.seat === rival.seat);
    if (can("ENDGAME") && !preflop && edge > 0.45) return { id: "ENDGAME" };
    if (can("DEAD_END") && (decision.action === "allin" || (edge > 0.5 && random() < 0.3))) return { id: "DEAD_END" };
    if (can("INTIMIDATION") && edge > 0.3) return { id: "INTIMIDATION" };
    if (can("STEAL") && random() < 0.7) return { id: "STEAL" };
    if (can("FAIRNESS") && against.length && edge < 0.2) return { id: "FAIRNESS" };
    if (can("COUNTER") && facts.energy >= 3 && random() < 0.4) return { id: "COUNTER" };
    if (can("PROBE") && decision.action === "raise" && !view.noFold && random() < 0.4) return { id: "PROBE" };
    if (can("DISGUISE") && random() < 0.25) return { id: "DISGUISE" };
  }
  return chooseSharedSkill(view, options);
}

/** What the local bot does in this seat next: { skill } or a bet. */
const thinkDuel = (view, { style = STYLES.steady, random = Math.random } = {}) => think(view, { style, random, choose: chooseDuelSkill });

module.exports = { BUILDS, pickAiLoadout, duelSkillView, toEngineTarget, chooseDuelSkill, thinkDuel };
