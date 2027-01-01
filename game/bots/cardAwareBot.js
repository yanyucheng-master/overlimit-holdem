"use strict";

/**
 * Local opponent that looks at its cards: it deals the unknown cards at random to see how often
 * it wins, compares that with the price of calling, and adds some personality. It plays the bot
 * seats, 1v1 practice, and stands in for an AI player whenever the API is not available.
 *
 * A "view" only holds what the seat itself may see:
 *   { hole, board, legal, pot, currentBet, streetBet, chips, bigBlind, overdrive,
 *     opponents: [{ chips, raises }] }   (live opponents only)
 */
const { estimateEquity } = require("../multi/equity");
const { createDeck } = require("../../utils/deck");

const BY_CODE = new Map(createDeck().map((card) => [card.code, card]));
const cardOf = (code) => BY_CODE.get(code) || null;

/** tight: how much better than the price a call has to be. All values 0-1. */
const STYLES = Object.freeze({
  steady: Object.freeze({ tight: 0.45, aggression: 0.5, bluff: 0.07 }),
  careful: Object.freeze({ tight: 0.8, aggression: 0.4, bluff: 0.03 }),
  bold: Object.freeze({ tight: 0.2, aggression: 0.85, bluff: 0.18 }),
  loose: Object.freeze({ tight: 0.05, aggression: 0.35, bluff: 0.06 }),
  tricky: Object.freeze({ tight: 0.4, aggression: 0.6, bluff: 0.22 }),
});

function viewEquity(view, random) {
  return estimateEquity({
    hole: view.hole,
    board: view.board,
    // In a high-impact deal about half the table holds strong cards, so nobody is "any two".
    opponents: view.opponents.map((seat) => Math.min(4, 1 + (seat.raises || 0) + (view.overdrive ? 1 : 0))),
    random,
    // At the multiplayer table: a hole card that a skill has shown.
    seen: view.duel ? [] : view.opponents.map((seat) => cardOf(view.knownHoles?.[seat.seat]?.at(-1))),
  });
}

function decideLocally(view, { style = STYLES.steady, random = Math.random, equity = null } = {}) {
  const { actions, toCall, minRaiseTo, maxRaiseTo } = view.legal;
  const can = (action) => actions.includes(action);
  // Folding can be forbidden (Intimidation in 1v1), so take the cheapest thing that is allowed.
  const passive = ["check", "fold", "call", "allin"].find(can) || actions[0];
  if (!view.opponents.length || view.hole.length !== 2) return { action: passive };

  const win = equity ?? viewEquity(view, random);
  const rivals = view.opponents.length;
  const fair = 1 / (rivals + 1);
  // 0 = an average hand for this many players, 1 = the nuts.
  const edge = (win - fair) / (1 - fair);
  const behind = Math.max(0, ...view.opponents.map((seat) => seat.chips));
  const stack = Math.min(view.chips, behind + toCall);

  const raiseTo = (potShare) => {
    if (!can("raise")) return can("allin") && edge > 0.35 ? { action: "allin" } : null;
    const wanted = view.currentBet + Math.round((view.pot + toCall) * potShare);
    const step = Math.max(1, Math.round(view.bigBlind / 2));
    const target = Math.max(minRaiseTo, Math.round(wanted / step) * step);
    const cost = target - view.streetBet;
    // Leaving a few chips behind helps nobody: go all in, but only with a hand that wants it.
    if (cost >= view.chips * 0.6) return edge > 0.3 && can("allin") ? { action: "allin" } : null;
    return { action: "raise", amount: Math.min(target, maxRaiseTo) };
  };
  const size = 0.45 + random() * 0.45;

  if (toCall === 0) {
    const valueBet = edge > 0.16 + style.tight * 0.14 && random() < 0.35 + style.aggression * 0.6;
    const bluff = random() < style.bluff / rivals;
    return ((valueBet || bluff) && raiseTo(bluff && !valueBet ? 0.5 : size)) || { action: "check" };
  }

  const price = toCall / (view.pot + toCall);
  const risk = Math.min(1, toCall / Math.max(1, stack));
  const needed = price + style.tight * 0.07 + risk * (0.03 + style.tight * 0.08);
  // Short stacks cannot wait: with ten big blinds or less, a good hand goes in.
  const short = view.chips + view.streetBet <= view.bigBlind * 10 && !view.board.length;
  if (short && edge > 0.12 + style.tight * 0.1 && can("allin")) return { action: "allin" };

  if (win < needed) {
    const cheap = risk < 0.12;
    return (cheap && random() < style.bluff * 0.5 && raiseTo(0.6)) || { action: passive };
  }
  const reraise = edge > 0.3 + style.tight * 0.12 && random() < 0.2 + style.aggression * 0.6;
  return (reraise && raiseTo(size)) || { action: can("call") ? "call" : "allin" };
}

module.exports = { STYLES, decideLocally, viewEquity };
