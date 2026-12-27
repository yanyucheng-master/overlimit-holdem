"use strict";

/**
 * How a local bot drafts and uses skills. It also drafts for AI players and plays their skills
 * when the model does not answer. Like the betting bot it only works from a view: the cards,
 * chips and notes its own seat may know.
 */
const { decideLocally, viewEquity, STYLES } = require("../../bots/cardAwareBot");
const { cardId, scoreIds, categoryOf } = require("../fastEval");
const { createDeck } = require("../../../utils/deck");

const DECK = createDeck();
const BY_CODE = new Map(DECK.map((card) => [card.code, card]));

/** How much a bot likes a skill, before a little chance is added. */
const TASTE = Object.freeze({
  DEFENSE: 8, RETREAT: 7, BLOOD_BATTLE: 7, DESPERATION: 9, LAST_ACT: 5, SIDE_BET: 5, BOUNTY: 6, OPEN_CARD: 3,
  RESTART: 5, INTEL_ONE: 5, CLAIRVOYANCE: 2, TOP_SECRET: 3, DEEP_BREATH: 4, DESTINY: 7, CHEAT: 6, NULLIFICATION: 6,
  PROTOCOL_PAIR: 8, PROTOCOL_TWO_PAIR: 8, PROTOCOL_TRIPS: 4, PROTOCOL_STRAIGHT: 5, PROTOCOL_FLUSH: 5,
  PROTOCOL_FULL_HOUSE: 6, PROTOCOL_QUADS: 2,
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

/**
 * The next skill to use in this turn: { id, target }, or null to go on to the betting. `win` is
 * the chance of winning and `decision` what the bot would do with its chips.
 */
function chooseSkill(view, { win, decision, random = Math.random }) {
  const can = (id) => usable(view, id);
  const rivals = view.opponents;
  if (!rivals.length) return null;
  const fair = 1 / (rivals.length + 1);
  const edge = (win - fair) / (1 - fair);
  const preflop = !view.board.length;
  const folding = decision.action === "fold";
  const { toCall } = view.legal;
  const stake = toCall / Math.max(1, view.chips + view.totalBet);
  const some = (list) => list[Math.min(list.length - 1, Math.floor(random() * list.length))];

  if (folding) {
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
  if (can("BOUNTY") && edge > 0.2 && !preflop) return { id: "BOUNTY", target: { seat: some(rivals).seat } };
  if (can("SIDE_BET") && edge > 0.3) return { id: "SIDE_BET", target: { seat: view.seat } };
  if (can("LAST_ACT") && rivals.length > 1 && random() < 0.5) return { id: "LAST_ACT" };
  if (can("INTEL_ONE") && view.board.length >= 3 && view.board.length < 5 && toCall > view.pot * 0.3) {
    return { id: "INTEL_ONE", target: { zone: "board", index: view.board.length } };
  }
  if (can("OPEN_CARD") && !preflop && rivals.length > 1 && toCall > view.pot * 0.3 && random() < 0.4) return { id: "OPEN_CARD" };
  if (can("CLAIRVOYANCE") && view.energy >= 6 && random() < 0.3) return { id: "CLAIRVOYANCE", target: { seat: some(rivals).seat } };
  if (can("DEEP_BREATH") && view.energy <= 6 && (preflop || random() < 0.4)) return { id: "DEEP_BREATH" };
  return null;
}

/** What to do next: { skill } or a betting decision. A card seen ahead of time counts as dealt. The 1v1 table brings its own `choose`. */
function think(view, { style = STYLES.steady, random = Math.random, choose = chooseSkill } = {}) {
  const ahead = (view.knownBoard || []).filter(({ index }) => index >= view.board.length).map(({ card }) => BY_CODE.get(card));
  const win = viewEquity(ahead.length ? { ...view, board: [...view.board, ...ahead] } : view, random);
  const decision = decideLocally(view, { style, random, equity: win });
  const skill = view.skills?.length ? choose(view, { win, decision, random }) : null;
  return skill ? { skill } : decision;
}

/** After folding: a bet on whoever has shown the most strength. */
function chooseSideBet(view, random = Math.random) {
  if (!usable(view, "SIDE_BET") || !view.opponents.length || random() < 0.15) return null;
  const top = Math.max(...view.opponents.map((seat) => seat.raises));
  const liked = view.opponents.filter((seat) => seat.raises === top);
  return { id: "SIDE_BET", target: { seat: liked[Math.min(liked.length - 1, Math.floor(random() * liked.length))].seat } };
}

module.exports = { chooseOffer, chooseSkill, chooseSideBet, think };
