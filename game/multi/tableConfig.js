"use strict";

const { ALL_IN_EFFECT_MS } = require("../allInFx");
const { SKILL_RULES } = require("./skills/catalog");

const TABLE_CONFIG = Object.freeze({
  MIN_SEATS: 3,
  MAX_SEATS: 6,
  STARTING_STACK: 1000,
  HANDS_PER_LEVEL: 8,
  /** [small blind, big blind]. After the last entry both double every level. */
  BLIND_LEVELS: Object.freeze([
    [25, 50], [50, 100], [75, 150], [100, 200], [150, 300], [200, 400], [300, 600], [500, 1000],
  ]),
  MAX_TABLES: 200,
});

const TABLE_TIMING = Object.freeze({
  ACTION_MS: 30_000,
  /** First turn after a connection drops: long enough for a page to come back. */
  OFFLINE_FIRST_TURN_MS: 10_000,
  /** Later turns of a player who is offline or away. */
  ABSENT_TURN_MS: 1_200,
  BOT_THINK_MS: 1_100,
  DEAL_MS: 900,
  STREET_MS: 900,
  /** While a big all-in has its show, bots hold their move and no card is dealt. */
  ALL_IN_FX_MS: ALL_IN_EFFECT_MS,
  /** Time to look at the hands that were just turned up, after the show if there is one. */
  RUNOUT_START_MS: 1_200,
  RUNOUT_STREET_MS: 1_500,
  /** Everybody picks a skill at the same time; then a moment before the cards. */
  DRAFT_MS: SKILL_RULES.DRAFT_MS,
  DRAFT_END_MS: 900,
  /** Best Audience: time to say whether to come in, and a moment to see who did. */
  ENTRY_MS: SKILL_RULES.ENTRY_MS,
  ENTERED_MS: 1_400,
  /** After an open skill its user gets at least this long to bet. */
  AFTER_SKILL_MS: 12_000,
  /** Extra time to read each line that skills add to a result. */
  SKILL_LINE_MS: 900,
  FOLD_RESULT_MS: 2_800,
  SHOWDOWN_RESULT_MS: 7_000,
  /** Everyone still watching asked to skip to the end: the longest any step or result stays up. */
  SKIP_STEP_MS: 120,
  SKIP_RESULT_MS: 600,
  RECONNECT_TTL_MS: 5 * 60 * 1000,
  WAITING_RECONNECT_TTL_MS: 60 * 1000,
});

function blindsForHand(handNo) {
  const levels = TABLE_CONFIG.BLIND_LEVELS;
  const level = Math.floor((Math.max(1, handNo) - 1) / TABLE_CONFIG.HANDS_PER_LEVEL);
  const last = levels[levels.length - 1];
  const [small, big] = levels[level]
    || last.map((value) => value * 2 ** Math.min(20, level - levels.length + 1));
  return { level: level + 1, small, big };
}

module.exports = { TABLE_CONFIG, TABLE_TIMING, blindsForHand };
