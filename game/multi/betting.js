"use strict";

/**
 * No-limit betting for 2 to 6 seats. Pure functions over a plain "hand":
 *   { seats, buttonIndex, currentBet, lastRaise, bigBlind }
 * and seats of { chips, streetBet, totalBet, status, hasActed, actedAt }.
 * status: "active" can still bet, "allin" and "folded" cannot, "out" is not in the hand.
 * stakeCap (a skill, otherwise 0): nobody can fold, and nobody puts more than this into the hand.
 */

function isLive(seat) {
  return seat.status === "active" || seat.status === "allin";
}

function liveSeats(hand) {
  return hand.seats.filter(isLive);
}

function potTotal(hand) {
  return hand.seats.reduce((sum, seat) => sum + seat.totalBet, 0);
}

/** Next seat clockwise that passes the test, starting after `from`. */
function nextSeat(hand, from, test) {
  const count = hand.seats.length;
  for (let step = 1; step <= count; step += 1) {
    const index = (from + step) % count;
    if (test(hand.seats[index], index)) return index;
  }
  return -1;
}

function someoneElseCanBet(hand, index) {
  return hand.seats.some((seat, other) => other !== index && seat.status === "active");
}

/**
 * The street total this seat has to reach. A blind posted short still has to be called in
 * full, unless nobody else can bet any more: then only the largest live stake counts.
 */
function callTarget(hand, index) {
  if (someoneElseCanBet(hand, index)) return hand.currentBet;
  const stakes = hand.seats.filter((seat, other) => other !== index && isLive(seat)).map((seat) => seat.streetBet);
  return Math.min(hand.currentBet, Math.max(0, ...stakes));
}

/** What a seat can still put in: its chips, unless a cap ends it earlier. */
const roomOf = (hand, seat) => (hand.stakeCap ? Math.min(seat.chips, Math.max(0, hand.stakeCap - seat.totalBet)) : seat.chips);

function needsAction(hand, index) {
  const seat = hand.seats[index];
  if (seat.status !== "active" || !roomOf(hand, seat)) return false;
  if (seat.streetBet < callTarget(hand, index)) return true;
  return !seat.hasActed && someoneElseCanBet(hand, index);
}

function nextToAct(hand, from) {
  if (liveSeats(hand).length < 2) return -1;
  return nextSeat(hand, from, (_seat, index) => needsAction(hand, index));
}

/**
 * A raise is open to a seat that has not acted since the last full raise. All-ins below a full
 * raise do not reopen it, unless together they add up to one.
 */
function raiseIsOpen(hand, seat) {
  return !seat.hasActed || hand.currentBet - seat.actedAt >= hand.lastRaise;
}

function legalActions(hand, index) {
  const seat = hand.seats[index];
  const none = { actions: [], toCall: 0, minRaiseTo: 0, maxRaiseTo: 0, allInTo: 0 };
  if (!seat || !needsAction(hand, index)) return none;
  const room = roomOf(hand, seat);
  const capped = room < seat.chips;
  const allInTo = seat.streetBet + room;
  const toCall = Math.min(room, Math.max(0, callTarget(hand, index) - seat.streetBet));
  const actions = [...(hand.stakeCap ? [] : ["fold"]), toCall > 0 ? "call" : "check"];
  const mayRaise = someoneElseCanBet(hand, index) && raiseIsOpen(hand, seat) && allInTo > hand.currentBet;
  // Up to the cap is always a raise, even where that is less than a full one.
  const minRaiseTo = Math.min(hand.currentBet > 0 ? hand.currentBet + hand.lastRaise : hand.bigBlind, capped ? allInTo : Infinity);
  const canRaise = mayRaise && allInTo >= minRaiseTo;
  if (canRaise) actions.push("raise");
  if (!capped && (mayRaise || (toCall > 0 && toCall === seat.chips))) actions.push("allin");
  return {
    actions,
    toCall,
    minRaiseTo: canRaise ? minRaiseTo : 0,
    maxRaiseTo: canRaise ? allInTo : 0,
    allInTo: actions.includes("allin") ? allInTo : 0,
  };
}

/** What somebody does who is not there: the cheapest thing that is allowed. */
function passiveAction(hand, index) {
  const { actions } = legalActions(hand, index);
  return ["check", "fold", "call", "allin"].find((action) => actions.includes(action));
}

/** Nobody is left who could bet against somebody else. */
function isBettingOver(hand) {
  return hand.seats.filter((seat) => seat.status === "active" && roomOf(hand, seat)).length < 2;
}

function putIn(seat, amount) {
  const paid = Math.min(seat.chips, amount);
  seat.chips -= paid;
  seat.streetBet += paid;
  seat.totalBet += paid;
  if (seat.chips === 0) seat.status = "allin";
  return paid;
}

function postBlind(hand, index, amount) {
  return putIn(hand.seats[index], amount);
}

/** Applies one action. Returns { ok, action, paid, to }, or { ok: false, error } with an error code. */
function applyAction(hand, index, action, amount) {
  const seat = hand.seats[index];
  const legal = legalActions(hand, index);
  if (!legal.actions.includes(action)) return { ok: false, error: "illegal" };

  if (action === "fold") {
    seat.status = "folded";
    seat.hasActed = true;
    return { ok: true, action: "fold", paid: 0, to: seat.streetBet };
  }
  let target = seat.streetBet + legal.toCall;
  if (action === "raise") {
    if (!Number.isSafeInteger(amount)) return { ok: false, error: "amount" };
    if (amount < legal.minRaiseTo) return { ok: false, error: "amount" };
    if (amount > legal.maxRaiseTo) return { ok: false, error: "amount" };
    target = amount;
  }
  if (action === "allin") target = legal.allInTo;

  const paid = putIn(seat, target - seat.streetBet);
  const raisedBy = seat.streetBet - hand.currentBet;
  if (raisedBy > 0) {
    hand.currentBet = seat.streetBet;
    if (raisedBy >= hand.lastRaise) {
      hand.lastRaise = raisedBy;
      hand.seats.forEach((other) => { if (other !== seat) other.hasActed = false; });
    }
  }
  seat.hasActed = true;
  seat.actedAt = hand.currentBet;
  const shown = seat.status === "allin" ? "allin" : action;
  return { ok: true, action: shown, raised: raisedBy > 0, paid, to: seat.streetBet };
}

function startStreet(hand) {
  hand.currentBet = 0;
  hand.lastRaise = hand.bigBlind;
  hand.seats.forEach((seat) => {
    seat.streetBet = 0;
    seat.hasActed = false;
    seat.actedAt = 0;
  });
}

/** Gives back the part of the largest stake that nobody matched. */
function returnUncalled(hand) {
  const order = hand.seats.map((seat, index) => ({ seat, index })).sort((a, b) => b.seat.totalBet - a.seat.totalBet);
  const [top, second] = order;
  const amount = top.seat.totalBet - (second?.seat.totalBet || 0);
  if (amount <= 0 || !isLive(top.seat)) return null;
  top.seat.totalBet -= amount;
  top.seat.streetBet = Math.max(0, top.seat.streetBet - amount);
  top.seat.chips += amount;
  if (top.seat.status === "allin") top.seat.status = "active";
  return { index: top.index, amount };
}

/** Main pot first. Each pot lists the live seats that paid into all of it. */
function buildPots(hand) {
  const levels = [...new Set(hand.seats.map((seat) => seat.totalBet).filter((bet) => bet > 0))].sort((a, b) => a - b);
  const pots = [];
  let floor = 0;
  levels.forEach((level) => {
    const amount = hand.seats.reduce((sum, seat) => sum + Math.max(0, Math.min(seat.totalBet, level) - floor), 0);
    const eligible = hand.seats.flatMap((seat, index) => (isLive(seat) && seat.totalBet >= level ? [index] : []));
    floor = level;
    const last = pots[pots.length - 1];
    if (last && (!eligible.length || eligible.join() === last.eligible.join())) last.amount += amount;
    else pots.push({ amount, eligible });
  });
  return pots;
}

/**
 * Pays every pot to its best hand. scoreOf(index) is only asked when a pot is contested.
 * Odd chips go to the winners in seat order, starting left of the button.
 */
function payPots(hand, scoreOf) {
  const clockwise = (index) => (index - hand.buttonIndex - 1 + hand.seats.length) % hand.seats.length;
  const pots = buildPots(hand).map((pot) => {
    const scores = pot.eligible.map((index) => (pot.eligible.length > 1 ? scoreOf(index) : 0));
    const best = Math.max(...scores);
    const winners = pot.eligible.filter((_index, at) => scores[at] === best)
      .sort((a, b) => clockwise(a) - clockwise(b));
    const share = Math.floor(pot.amount / winners.length);
    const odd = pot.amount - share * winners.length;
    return {
      ...pot,
      winners: winners.map((index, at) => ({ index, amount: share + (at < odd ? 1 : 0) })),
    };
  });
  pots.forEach((pot) => pot.winners.forEach(({ index, amount }) => { hand.seats[index].chips += amount; }));
  hand.seats.forEach((seat) => {
    seat.totalBet = 0;
    seat.streetBet = 0;
  });
  return pots;
}

module.exports = {
  isLive,
  liveSeats,
  potTotal,
  nextSeat,
  needsAction,
  nextToAct,
  legalActions,
  passiveAction,
  isBettingOver,
  postBlind,
  applyAction,
  startStreet,
  returnUncalled,
  buildPots,
  payPots,
};
