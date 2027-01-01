"use strict";

/**
 * How a local bot drafts and uses skills. It also drafts for AI players and plays their skills
 * when the model does not answer. Like the betting bot it only works from a view: the cards,
 * chips and notes its own seat may know.
 */
const { decideLocally, viewEquity, STYLES } = require("../../bots/cardAwareBot");
const { cardId, scoreIds, categoryOf } = require("../fastEval");
const { createDeck } = require("../../../utils/deck");
const { SKILL_RULES } = require("./catalog");

const DECK = createDeck();
const BY_CODE = new Map(DECK.map((card) => [card.code, card]));

/** How much a bot likes a skill, before a little chance is added. */
const TASTE = Object.freeze({
  SWEEP: 8, DEFENSE: 8, DESPERATION: 9, INSURANCE: 6, ALIEN_CALL: 6, PROBE: 6, COUNTER: 5,
  PROTOCOL_PAIR: 8, PROTOCOL_TWO_PAIR: 8, PROTOCOL_TRIPS: 4, PROTOCOL_STRAIGHT: 5, PROTOCOL_FLUSH: 5, PROTOCOL_FULL_HOUSE: 6, PROTOCOL_QUADS: 2,
  STEAL: 7, TAX: 7, BLOOD_BATTLE: 7, RETREAT: 6, SPECTATE: 6, BOUNTY: 6, INTEL_ONE: 5, RESTART: 5, LAST_ACT: 4, DAGGER: 5, OPEN_CARD: 3,
  DESTINY: 7, NULLIFICATION: 6, CHEAT: 5, INTIMIDATION: 5, FAIRNESS: 4,
});

function chooseOffer(offer, random = Math.random) {
  let best = 0;
  let top = -1;
  offer.forEach((id, at) => {
    const value = (TASTE[id] || 4) + random() * 6;
    if (value > top) { top = value; best = at; }
  });
  return best;
}

const usable = (view, id) => view.skills.some((skill) => skill.id === id && skill.usable);
const unseen = (view) => {
  const seen = new Set([...view.hole, ...view.board].map((card) => card.code));
  return DECK.filter((card) => !seen.has(card.code));
};
const handScore = (cards) => scoreIds(cards.map(cardId));

/** The river card that makes the best hand, if it is worth the price. */
function pickRiver(view) {
  const now = categoryOf(handScore([...view.hole, ...view.board]));
  let best = null;
  let top = 0;
  const taken = new Set(Object.values(view.knownHoles || {}).flat());
  unseen(view).filter((card) => !taken.has(card.code)).forEach((card) => {
    const score = handScore([...view.hole, ...view.board, card]);
    const shared = categoryOf(handScore([...view.board, card])); // what everybody would get from it
    if (score > top && categoryOf(score) > shared) { top = score; best = card; }
  });
  return best && categoryOf(top) >= 5 && categoryOf(top) > now ? best.code : null;
}

/** Chance to win with one board card struck out, or with all of them when `without` is -1. */
function strengthWithout(view, without, random, trials = 120) {
  const board = view.board.filter((_card, at) => at !== without);
  const rest = unseen(view);
  const missing = 5 - view.board.length;
  const rivals = Math.max(1, view.opponents.length);
  let won = 0;
  for (let i = 0; i < trials; i += 1) {
    const pool = [...rest];
    const draw = () => pool.splice(Math.floor(random() * pool.length), 1)[0];
    const all = [...board, ...Array.from({ length: missing }, draw)];
    const mine = handScore([...view.hole, ...all]);
    let beaten = false;
    for (let r = 0; r < rivals && !beaten; r += 1) beaten = handScore([draw(), draw(), ...all]) >= mine;
    if (!beaten) won += 1;
  }
  return won / trials;
}

function pickNull(view, random) {
  if (view.board.length < 4) return null;
  const base = strengthWithout(view, -1, random);
  let best = null;
  let top = base + 0.15;
  view.board.forEach((_card, at) => {
    const value = strengthWithout(view, at, random);
    if (value > top) { top = value; best = at; }
  });
  return best;
}

/** How far above an average hand for this many players: 0 to 1, or below 0. */
const edgeOf = (win, rivals) => {
  const fair = 1 / (rivals + 1);
  return (win - fair) / (1 - fair);
};

/**
 * The next skill to use in this turn: { id, target }, or null to go on to the betting. `win` is
 * the chance of winning and `decision` what the bot would do with its chips. A seat has one skill
 * of this kind, so the order hardly matters.
 */
function chooseSkill(view, { win, decision, random = Math.random }) {
  const can = (id) => usable(view, id);
  const rivals = view.opponents;
  if (!rivals.length) return null;
  const edge = edgeOf(win, rivals.length);
  const preflop = !view.board.length;
  const folding = decision.action === "fold";
  const { toCall } = view.legal;
  const richest = (list) => [...list].sort((a, b) => b.chips - a.chips)[0]?.seat;
  const strongest = [...rivals].sort((a, b) => b.raises - a.raises)[0].seat;
  const weaker = view.hole[0].value <= view.hole[1].value ? 0 : 1;

  if (can("STEAL")) return { id: "STEAL", target: { seat: richest(view.targets.STEAL) } };
  if (can("TAX")) {
    const payers = view.targets.TAX.length;
    if (rivals.length === 1 || view.board.length === 5 || (folding && payers >= Math.ceil((view.players - 2) / 2))) return { id: "TAX" };
  }
  if (can("DAGGER") && view.chips >= SKILL_RULES.DAGGER_COST * 2.5) return { id: "DAGGER", target: { seat: richest(view.targets.DAGGER) } };
  if (folding) {
    if (can("SPECTATE")) return { id: "SPECTATE" };
    if (can("RESTART") && preflop && toCall <= view.bigBlind * 3) return { id: "RESTART" };
    if (can("CHEAT") && view.board.length >= 3 && toCall <= view.pot * 0.5) return { id: "CHEAT", target: { zone: "hole", seat: strongest, own: weaker } };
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
  if (can("FAIRNESS") && edge < 0.15) {
    const against = view.marks.some(({ seat, id }) => (seat === view.seat ? ["BOUNTY", "DAGGER"].includes(id) : ["BLOOD_BATTLE", "DESPERATION"].includes(id)));
    if (against || view.cap) return { id: "FAIRNESS" };
  }
  if (can("INTIMIDATION") && edge > 0.2 && rivals.length >= (view.players - 1) * 0.6) return { id: "INTIMIDATION" };
  if (can("INTEL_ONE") && (rivals.length <= 2 || !preflop)) return { id: "INTEL_ONE", target: { seat: strongest } };
  if (can("BLOOD_BATTLE") && !preflop && edge > 0.32) return { id: "BLOOD_BATTLE" };
  if (can("BOUNTY") && edge > 0.2 && !preflop) return { id: "BOUNTY", target: { seat: strongest } };
  if (can("LAST_ACT") && rivals.length > 1 && random() < 0.6) return { id: "LAST_ACT" };
  if (can("OPEN_CARD") && !preflop && toCall > view.pot * 0.3 && random() < 0.5) return { id: "OPEN_CARD" };
  return null;
}

/** As Best Audience: whether the hand is worth the price of coming in, with nothing more to be bet. */
function wantsIn(view, price, random = Math.random) {
  if (!view.opponents.length || view.hole.length !== 2) return false;
  return viewEquity(view, random) > price / Math.max(1, view.pot + price) + 0.04;
}

/** What to do next: { skill } or a betting decision. A card seen ahead of time counts as dealt. The 1v1 table brings its own `choose`. */
function think(view, { style = STYLES.steady, random = Math.random, choose = chooseSkill } = {}) {
  const ahead = (view.knownBoard || []).filter(({ index }) => index >= view.board.length).map(({ card }) => BY_CODE.get(card));
  const win = viewEquity(ahead.length ? { ...view, board: [...view.board, ...ahead] } : view, random);
  const decision = decideLocally(view, { style, random, equity: win });
  const skill = view.skills?.length ? choose(view, { win, decision, random }) : null;
  return skill ? { skill } : decision;
}

module.exports = { chooseOffer, chooseSkill, wantsIn, think, pickRiver, pickNull };
