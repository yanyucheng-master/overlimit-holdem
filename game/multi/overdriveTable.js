"use strict";

/**
 * High-impact deals for 2 to 6 seats. About half the seats, picked at random, get strong hole
 * cards; the others are dealt normally. The board is chosen from a batch of candidates so
 * that strong hands collide, with the same four kinds of drama as the 1v1 dealer.
 */
const { createDeck } = require("../../utils/deck");
const { shuffle, secureRandomInt } = require("../../utils/shuffle");
const { isHighPotentialStartingHand, DRAMATIC_PROFILE, PROFILE_LABELS } = require("../candidateScorer");
const { PROFILE_WEIGHTS, weightedSecureChoice } = require("../overdriveGenerator");
const { cardId, scoreIds, categoryOf } = require("./fastEval");

const DECK = createDeck();
const CANDIDATES = 120;
const STRAIGHT = 5;
const TWO_PAIR = 3;

const STRONG_HOLES = [];
DECK.forEach((first, i) => {
  DECK.slice(i + 1).forEach((second) => {
    if (isHighPotentialStartingHand([first, second])) STRONG_HOLES.push([first, second]);
  });
});

function strongSeatCount(seats) {
  return Math.max(2, Math.ceil(seats / 2));
}

function dealCandidate(seats, strongSeats) {
  const used = new Set();
  const hands = new Array(seats);
  strongSeats.forEach((seat) => {
    let pick;
    do pick = STRONG_HOLES[secureRandomInt(STRONG_HOLES.length)];
    while (pick.some((card) => used.has(card.code)));
    pick.forEach((card) => used.add(card.code));
    hands[seat] = secureRandomInt(2) ? [...pick] : [pick[1], pick[0]];
  });
  const rest = shuffle(DECK.filter((card) => !used.has(card.code)));
  for (let seat = 0; seat < seats; seat += 1) if (!hands[seat]) hands[seat] = [rest.pop(), rest.pop()];
  const board = [rest.pop(), rest.pop(), rest.pop(), rest.pop(), rest.pop()];
  return { hands, board, rest };
}

function rate(candidate) {
  const board = candidate.board.map(cardId);
  const holes = candidate.hands.map((hand) => hand.map(cardId));
  const river = holes.map((hole) => scoreIds([...hole, ...board]));
  const turn = holes.map((hole) => scoreIds([...hole, ...board.slice(0, 4)]));
  const leader = (scores) => scores.indexOf(Math.max(...scores));
  const order = [...river].sort((a, b) => b - a);
  const [best, second] = order.map(categoryOf);
  const winner = leader(river);
  const boardOnly = scoreIds(board);
  const overtaken = leader(turn) !== winner;
  const upgraded = river.some((score, seat) => score === order[1] || seat === winner
    ? categoryOf(score) > categoryOf(turn[seat]) : false);
  const extreme = best >= 8;
  let profile = DRAMATIC_PROFILE.STRONG_CONFRONTATION;
  if (overtaken) profile = DRAMATIC_PROFILE.RIVER_OVERTAKE;
  else if (extreme) profile = DRAMATIC_PROFILE.EXTREME;
  else if (upgraded) profile = DRAMATIC_PROFILE.RIVER_UPGRADE;
  return {
    // Someone makes a straight or better, someone else has a real hand, and nobody just plays the board.
    good: order[0] !== order[1] && best >= STRAIGHT && second >= TWO_PAIR && order[1] > boardOnly,
    score: best * 6 + second * 10 - Math.abs(best - second) * 6 + (overtaken ? 18 : 0) + (upgraded ? 8 : 0),
    profile,
  };
}

/**
 * dealOrder lists the seats in the order they receive cards. The returned deck is consumed
 * with pop(), like every other deck: two rounds of hole cards, burn, flop, burn, turn, burn, river.
 */
function generateTableOverdrive({ dealOrder, candidates = CANDIDATES }) {
  const seats = dealOrder.length;
  const strong = shuffle([...Array(seats).keys()]).slice(0, strongSeatCount(seats));
  const pool = [];
  for (let i = 0; i < candidates; i += 1) {
    const candidate = dealCandidate(seats, strong);
    pool.push({ candidate, ...rate(candidate) });
  }
  const good = pool.filter((entry) => entry.good);
  const usable = good.length ? good : pool;
  const kinds = [...new Set(usable.map((entry) => entry.profile))];
  const kind = weightedSecureChoice(kinds, (profile) => PROFILE_WEIGHTS[profile]);
  const group = usable.filter((entry) => entry.profile === kind);
  const lowest = Math.min(...group.map((entry) => entry.score));
  const { candidate, profile } = weightedSecureChoice(group, (entry) => entry.score - lowest + 8);

  const { hands, board, rest } = candidate;
  const order = [
    ...hands.map((hand) => hand[0]), ...hands.map((hand) => hand[1]),
    rest.pop(), board[0], board[1], board[2], rest.pop(), board[3], rest.pop(), board[4], ...rest,
  ];
  return {
    deck: order.reverse(),
    strongSeats: strong.map((at) => dealOrder[at]),
    profile: { type: profile, label: PROFILE_LABELS[profile] },
    fallback: !good.length,
  };
}

module.exports = { generateTableOverdrive, strongSeatCount };
