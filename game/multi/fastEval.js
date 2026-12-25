"use strict";

/**
 * Scores the best five of 5 to 7 cards as one integer: a higher score wins, equal scores tie.
 * Same order as game/handEvaluator.js (checked in tests/multiFastEval.test.js), but fast enough
 * for simulations. Cards are numbers 0-51: (value - 2) * 4 + suit.
 */
const SUITS = "SHCD";
const CATEGORY_UNIT = 2 ** 20;

function cardId(card) {
  return (card.value - 2) * 4 + SUITS.indexOf(card.suit);
}

// Highest card of the best straight in a 13-bit rank mask, or 0. The wheel counts as 5-high.
const STRAIGHT_HIGH = new Uint8Array(1 << 13);
for (let mask = 0; mask < STRAIGHT_HIGH.length; mask += 1) {
  for (let high = 14; high >= 5; high -= 1) {
    const need = high === 5 ? 0b1000000001111 : 0b11111 << (high - 6);
    if ((mask & need) === need) {
      STRAIGHT_HIGH[mask] = high;
      break;
    }
  }
}

const rankCount = new Uint8Array(15);
const suitCount = new Uint8Array(4);
const suitMask = new Uint16Array(4);

function pack(category, a = 0, b = 0, c = 0, d = 0, e = 0) {
  return category * CATEGORY_UNIT + (a << 16) + (b << 12) + (c << 8) + (d << 4) + e;
}

function topRanks(category, mask) {
  const picked = [0, 0, 0, 0, 0];
  let n = 0;
  for (let value = 14; value >= 2 && n < 5; value -= 1) {
    if (mask & (1 << (value - 2))) {
      picked[n] = value;
      n += 1;
    }
  }
  return pack(category, picked[0], picked[1], picked[2], picked[3], picked[4]);
}

function scoreIds(ids, length = ids.length) {
  rankCount.fill(0);
  suitCount.fill(0);
  suitMask.fill(0);
  let ranks = 0;
  for (let i = 0; i < length; i += 1) {
    const value = (ids[i] >> 2) + 2;
    const suit = ids[i] & 3;
    const bit = 1 << (value - 2);
    rankCount[value] += 1;
    suitCount[suit] += 1;
    suitMask[suit] |= bit;
    ranks |= bit;
  }

  let flush = -1;
  for (let suit = 0; suit < 4; suit += 1) if (suitCount[suit] >= 5) flush = suit;
  if (flush >= 0) {
    const high = STRAIGHT_HIGH[suitMask[flush]];
    if (high === 14) return pack(10, 14);
    if (high) return pack(9, high);
  }

  let quad = 0;
  let trips = 0;
  let pairA = 0;
  let pairB = 0;
  for (let value = 14; value >= 2; value -= 1) {
    const count = rankCount[value];
    if (count === 4) quad = quad || value;
    else if (count === 3 && !trips) trips = value;
    else if (count >= 2) {
      if (!pairA) pairA = value;
      else if (!pairB) pairB = value;
    }
  }
  const kicker = (skipA, skipB = 0, skipC = 0) => {
    for (let value = 14; value >= 2; value -= 1) {
      if (rankCount[value] && value !== skipA && value !== skipB && value !== skipC) return value;
    }
    return 0;
  };

  if (quad) return pack(8, quad, kicker(quad));
  if (trips && pairA) return pack(7, trips, pairA);
  if (flush >= 0) return topRanks(6, suitMask[flush]);
  if (STRAIGHT_HIGH[ranks]) return pack(5, STRAIGHT_HIGH[ranks]);
  if (trips) {
    const first = kicker(trips);
    return pack(4, trips, first, kicker(trips, first));
  }
  if (pairB) return pack(3, pairA, pairB, kicker(pairA, pairB));
  if (pairA) {
    const first = kicker(pairA);
    const second = kicker(pairA, first);
    return pack(2, pairA, first, second, kicker(pairA, first, second));
  }
  return topRanks(1, ranks);
}

function scoreCards(cards) {
  return scoreIds(cards.map(cardId));
}

function categoryOf(score) {
  return Math.floor(score / CATEGORY_UNIT);
}

module.exports = { cardId, scoreIds, scoreCards, categoryOf };
