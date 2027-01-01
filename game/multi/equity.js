"use strict";

const { cardId, scoreIds } = require("./fastEval");

/** Rough 0-1 strength of two hole cards, only used to tell strong starting hands from weak ones. */
function holeStrength(a, b) {
  const high = Math.max(a >> 2, b >> 2);
  const low = Math.min(a >> 2, b >> 2);
  if (high === low) return Math.min(1, 0.5 + high / 24);
  const suited = (a & 3) === (b & 3);
  const gap = high - low;
  return (high * 1.6 + low) / 40 + (suited ? 0.06 : 0) + (gap === 1 ? 0.05 : gap === 2 ? 0.02 : 0);
}

/**
 * Chance of winning at showdown (a split counts as its share), by dealing the unknown cards
 * at random. `opponents` holds one number per live opponent: how many hands to look at and
 * keep the strongest of, so 1 is "any two cards" and 3 is "somebody who raised". `seen` names
 * one hole card of an opponent where it is known, in the same order.
 */
function estimateEquity({ hole, board = [], opponents, trials = 260, random = Math.random, seen = [] }) {
  if (!opponents.length) return 1;
  const known = [...hole, ...board].map(cardId);
  // A card that was seen there and has moved since is no longer theirs.
  const theirs = opponents.map((_looks, at) => (seen[at] ? cardId(seen[at]) : -1))
    .map((id, at, all) => (known.includes(id) || all.indexOf(id) < at ? -1 : id));
  const rest = [];
  for (let id = 0; id < 52; id += 1) if (!known.includes(id) && !theirs.includes(id)) rest.push(id);
  const [mineA, mineB, ...boardIds] = known;
  const seven = new Array(7);
  let won = 0;

  for (let trial = 0; trial < trials; trial += 1) {
    let left = rest.length;
    const draw = () => {
      const at = Math.floor(random() * left);
      left -= 1;
      const id = rest[at];
      rest[at] = rest[left];
      rest[left] = id;
      return id;
    };
    const putBack = (id) => {
      // The card sits somewhere in the used tail; swap it to the edge and reopen that slot.
      const at = rest.indexOf(id, left);
      rest[at] = rest[left];
      rest[left] = id;
      left += 1;
    };
    const hands = opponents.map((looks, at) => {
      const open = theirs[at];
      if (open >= 0) {
        let kept = draw();
        for (let look = 1; look < looks; look += 1) {
          const other = draw();
          const better = holeStrength(open, other) > holeStrength(open, kept);
          putBack(better ? kept : other);
          if (better) kept = other;
        }
        return [open, kept];
      }
      let best = [draw(), draw()];
      for (let look = 1; look < looks; look += 1) {
        const other = [draw(), draw()];
        const [keep, drop] = holeStrength(other[0], other[1]) > holeStrength(best[0], best[1])
          ? [other, best] : [best, other];
        drop.forEach(putBack);
        best = keep;
      }
      return best;
    });
    for (let i = 0; i < 5; i += 1) seven[i + 2] = i < boardIds.length ? boardIds[i] : draw();
    seven[0] = mineA;
    seven[1] = mineB;
    const mine = scoreIds(seven);
    let shared = 1;
    let beaten = false;
    for (const [a, b] of hands) {
      seven[0] = a;
      seven[1] = b;
      const score = scoreIds(seven);
      if (score > mine) {
        beaten = true;
        break;
      }
      if (score === mine) shared += 1;
    }
    if (!beaten) won += 1 / shared;
  }
  return won / trials;
}

module.exports = { estimateEquity, holeStrength };
