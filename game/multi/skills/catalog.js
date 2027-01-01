"use strict";

/**
 * Skills at the multiplayer table: how long they rest, who may see them and how they are handed out.
 * The 1v1 skills (game/skills) keep their own rules, energy and numbers; ids are shared where the
 * skill is the same idea, so names, signs and effects can be reused by the page.
 *
 * There is no energy here. Everybody sees what everybody holds: one passive and one active skill.
 */
const SKILL_RULES = Object.freeze({
  OFFERS: 3,
  DRAFT_MS: 12_000,
  /** A draft before hand 1, 1 + every, ... taking turns: active, passive, active. */
  DRAFT_EVERY: Object.freeze({ standard: 5, overdrive: 3 }),
  /** Hands a big skill rests after it was drafted. */
  BIG_WARM_UP: 2,
  /** How long those who wait as Best Audience may think about coming in. */
  ENTRY_MS: 12_000,
  /** Part of what a defended loser put in that comes back. */
  DEFENSE_SHARE: 0.25,
  BLOOD_FACTOR: 2,
  DESPERATE_FACTOR: 3,
  DESPERATE_CHIPS: 200,
  DESPERATE_BLINDS: 4,
  PROTOCOL_FACTOR: 2,
  PROBE_BLINDS: 1,
  BOUNTY_BLINDS: 2,
  BOUNTY_FEE_BLINDS: 1,
  SWEEP_CHIPS: 100,
  /** Whoever is left with no more than this after a sweep is executed. */
  SWEEP_LINE: 100,
  INSURANCE_CHIPS: 200,
  INSURANCE_COVER: 300,
  DAGGER_COST: 200,
  DAGGER_LINE: 400,
  TAX_CHIPS: 50,
  STEAL_CHIPS: 50,
  STEAL_FLOOR: 200,
  FEAR_CHIPS: 200,
  FEAR_BLINDS: 2,
});

const POSTFLOP = Object.freeze(["flop", "turn", "river"]);
const PREFLOP = Object.freeze(["pre_flop"]);

/**
 * kind: "passive" works by itself, "active" is used on your turn, "big" too, but there is one of it
 * per table and it is gone after one use. once: one use per player and match.
 * rest: hands it cannot be used after a use. open: everybody sees it being used; a skill that is not
 * only starts to rest in the eyes of the others when the hand is over.
 * table: once per hand for the whole table. phases: streets it can be used on (all by default).
 * crowd: pointless between the last two.
 */
const TABLE_SKILLS = Object.freeze(Object.fromEntries([
  { id: "DESPERATION", kind: "passive" },
  { id: "DEFENSE", kind: "passive", rest: 3 },
  { id: "COUNTER", kind: "passive", rest: 3 },
  { id: "PROBE", kind: "passive", rest: 2 },
  { id: "SWEEP", kind: "passive" },
  { id: "ALIEN_CALL", kind: "passive" },
  { id: "INSURANCE", kind: "passive", once: true },
  { id: "LAST_ACT", kind: "active", rest: 1, open: true, table: true, phases: PREFLOP },
  { id: "BLOOD_BATTLE", kind: "active", rest: 2, open: true },
  { id: "RESTART", kind: "active", rest: 2 },
  { id: "RETREAT", kind: "active", rest: 3 },
  { id: "INTEL_ONE", kind: "active", rest: 1 },
  { id: "BOUNTY", kind: "active", rest: 3, open: true, table: true },
  { id: "OPEN_CARD", kind: "active", rest: 2, open: true, table: true },
  { id: "STEAL", kind: "active", rest: 4, open: true },
  { id: "SPECTATE", kind: "active", rest: 2, open: true, phases: PREFLOP, crowd: true },
  { id: "DAGGER", kind: "active", once: true, open: true, phases: PREFLOP },
  { id: "TAX", kind: "active", rest: 5, open: true, crowd: true },
  { id: "DESTINY", kind: "big", phases: ["turn"] },
  { id: "CHEAT", kind: "big" },
  { id: "NULLIFICATION", kind: "big", phases: POSTFLOP },
  { id: "INTIMIDATION", kind: "big", open: true, phases: PREFLOP },
  { id: "FAIRNESS", kind: "big", open: true },
  ...[
    ["PROTOCOL_PAIR", 2], ["PROTOCOL_TWO_PAIR", 3], ["PROTOCOL_TRIPS", 4], ["PROTOCOL_STRAIGHT", 5],
    ["PROTOCOL_FLUSH", 6], ["PROTOCOL_FULL_HOUSE", 7], ["PROTOCOL_QUADS", 8],
  ].map(([id, category]) => ({ id, kind: "passive", protocol: true, category })),
].map((skill) => [skill.id, Object.freeze({
  rest: 0, once: false, open: false, table: false, crowd: false, protocol: false, phases: null, ...skill,
  passive: skill.kind === "passive", big: skill.kind === "big",
})])));

/** Hand categories that hardly ever win under a deal are left out: drawing them would be a blank. */
const PROTOCOLS = Object.freeze({
  standard: Object.freeze(["PROTOCOL_PAIR", "PROTOCOL_TWO_PAIR", "PROTOCOL_TRIPS", "PROTOCOL_STRAIGHT", "PROTOCOL_FLUSH", "PROTOCOL_FULL_HOUSE"]),
  overdrive: Object.freeze(["PROTOCOL_STRAIGHT", "PROTOCOL_FLUSH", "PROTOCOL_FULL_HOUSE", "PROTOCOL_QUADS"]),
});

const BIG_SKILLS = Object.freeze(Object.values(TABLE_SKILLS).filter((skill) => skill.big).map((skill) => skill.id));
const draftEvery = (gameMode) => SKILL_RULES.DRAFT_EVERY[gameMode] || SKILL_RULES.DRAFT_EVERY.standard;
const isDraftHand = (gameMode, handNo) => (handNo - 1) % draftEvery(gameMode) === 0;
/** Which of the two places the draft before this hand fills. */
const draftSlot = (gameMode, handNo) => (((handNo - 1) / draftEvery(gameMode)) % 2 ? "passive" : "active");

module.exports = { SKILL_RULES, TABLE_SKILLS, PROTOCOLS, BIG_SKILLS, draftEvery, isDraftHand, draftSlot };
