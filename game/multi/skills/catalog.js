"use strict";

/**
 * Skills at the multiplayer table: what they cost, who may see them and how they are handed out.
 * The 1v1 skills (game/skills) keep their own rules and numbers; ids are shared where the
 * skill is the same idea, so names, signs and effects can be reused by the page.
 */
const SKILL_RULES = Object.freeze({
  MAX_HELD: 3,
  OFFERS: 3,
  DRAFT_MS: 12_000,
  /** A draft before hand 1, 1 + every, 1 + 2 * every... A skill lasts `keep` hands. */
  DRAFT: Object.freeze({
    standard: Object.freeze({ every: 5, keep: 12 }),
    overdrive: Object.freeze({ every: 3, keep: 7 }),
  }),
  ENERGY_START: 4,
  ENERGY_CAP: 8,
  ENERGY_WIN: 1,
  ENERGY_SHOWDOWN_LOSS: 2,
  ENERGY_FOLD: 1,
  BREATH_BACK: 2,
  /** Part of what a defended loser put in that comes back. */
  DEFENSE_SHARE: 0.25,
  BLOOD_FACTOR: 2,
  DESPERATE_FACTOR: 3,
  DESPERATE_ENERGY: 1,
  DESPERATE_CHIPS: 200,
  DESPERATE_BLINDS: 4,
  PROTOCOL_FACTOR: 2,
  DESTINY_REFUND: 4,
  /** Energy for a side bet that comes in, by players still in the hand when it was made. */
  SIDE_BET_TWO: 3,
  SIDE_BET_MORE: 4,
  BOUNTY_BLINDS: 2,
  BOUNTY_FEE_BLINDS: 1,
  BOUNTY_ENERGY: 3,
});

const POSTFLOP = Object.freeze(["flop", "turn", "river"]);

/**
 * big: one copy per table, gone after one use. open: everybody sees it being used.
 * table: once per hand for the whole table. phases: streets it can be used on (all by default).
 */
const TABLE_SKILLS = Object.freeze(Object.fromEntries([
  { id: "DEEP_BREATH", cost: 1 },
  { id: "DEFENSE", cost: 4 },
  { id: "RETREAT", cost: 3 },
  { id: "RESTART", cost: 3 },
  { id: "INTEL_ONE", cost: 4 },
  { id: "CLAIRVOYANCE", cost: 2 },
  { id: "TOP_SECRET", cost: 3, passive: true },
  { id: "BLOOD_BATTLE", cost: 3, open: true },
  { id: "DESPERATION", cost: 0, passive: true, open: true },
  { id: "LAST_ACT", cost: 2, open: true, table: true, phases: ["pre_flop"] },
  { id: "SIDE_BET", cost: 1, phases: ["flop", "turn"] },
  { id: "BOUNTY", cost: 3, open: true, table: true },
  { id: "OPEN_CARD", cost: 4, open: true, table: true },
  { id: "DESTINY", cost: 7, big: true, phases: ["turn"] },
  { id: "CHEAT", cost: 6, big: true },
  { id: "NULLIFICATION", cost: 6, holeCost: 7, big: true, phases: POSTFLOP },
  ...[
    ["PROTOCOL_PAIR", 2], ["PROTOCOL_TWO_PAIR", 3], ["PROTOCOL_TRIPS", 4], ["PROTOCOL_STRAIGHT", 5],
    ["PROTOCOL_FLUSH", 6], ["PROTOCOL_FULL_HOUSE", 7], ["PROTOCOL_QUADS", 8],
  ].map(([id, category]) => ({ id, cost: 0, passive: true, protocol: true, category })),
].map((skill) => [skill.id, Object.freeze({
  passive: false, open: false, big: false, table: false, protocol: false, phases: null, ...skill,
})])));

/** Hand categories that hardly ever win under a deal are left out: drawing them would be a blank. */
const PROTOCOLS = Object.freeze({
  standard: Object.freeze(["PROTOCOL_PAIR", "PROTOCOL_TWO_PAIR", "PROTOCOL_TRIPS", "PROTOCOL_STRAIGHT", "PROTOCOL_FLUSH", "PROTOCOL_FULL_HOUSE"]),
  overdrive: Object.freeze(["PROTOCOL_STRAIGHT", "PROTOCOL_FLUSH", "PROTOCOL_FULL_HOUSE", "PROTOCOL_QUADS"]),
});

const BIG_SKILLS = Object.freeze(Object.values(TABLE_SKILLS).filter((skill) => skill.big).map((skill) => skill.id));
/** Every skill that can turn up under a deal, for the page where players note their guesses. */
const skillPool = (gameMode) => {
  const protocols = PROTOCOLS[gameMode] || PROTOCOLS.standard;
  return Object.values(TABLE_SKILLS).filter((skill) => !skill.protocol || protocols.includes(skill.id)).map((skill) => skill.id);
};
const draftRules = (gameMode) => SKILL_RULES.DRAFT[gameMode] || SKILL_RULES.DRAFT.standard;
const isDraftHand = (gameMode, handNo) => (handNo - 1) % draftRules(gameMode).every === 0;

module.exports = { SKILL_RULES, TABLE_SKILLS, PROTOCOLS, BIG_SKILLS, skillPool, draftRules, isDraftHand };
