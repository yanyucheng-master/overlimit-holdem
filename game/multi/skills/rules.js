"use strict";

/**
 * What the skills do at a multiplayer table. Functions over the plain table object; sending,
 * timers and turns stay in tableEngine.js.
 *
 * seat.skills [{ id, ready }]  one passive and one active; ready = the first hand it can be used
 * seat.spent  ids of once-only skills this seat has used up in this match
 * seat.cover  the hand whose losses an insurance makes good
 * seat.hand   what this seat has going in the current hand
 * table.magic what concerns the whole table in the current hand
 * table.stakeCap  the most anybody may put in while nobody can fold (betting.js obeys it), or 0
 * table.issued    chips the system has handed out, less those it has taken
 */
const betting = require("../betting");
const { pickBestFive } = require("../../handEvaluator");
const { SKILL_RULES, TABLE_SKILLS } = require("./catalog");

const STREETS = new Set(["pre_flop", "flop", "turn", "river"]);
const ok = (extra = {}) => ({ ok: true, ...extra });
const no = (error) => ({ ok: false, error });

/** Nothing of the last hand is left over. The skills themselves stay. */
function clearHand(table) {
  table.stakeCap = 0;
  table.seats.forEach((seat) => { seat.hand = freshHand(); });
  table.magic = freshMagic();
  publish(table);
}

function startMatch(table) {
  table.issued = 0;
  table.seats.forEach((seat) => {
    seat.skills = [];
    seat.spent = [];
    seat.cover = 0;
    seat.offer = null;
  });
  clearHand(table);
}

function freshHand() {
  return {
    used: [], // ids, in order
    retreat: false,
    retreated: false,
    blood: false,
    desperate: false,
    shield: false, // Counter has gone off: nothing of the others works on this seat
    watching: false, // folded as Best Audience, may still come in
    executed: false, // out, whatever else would have saved them
    nullHole: -1,
    shown: [], // own cards the whole table has seen
    // What this seat has found out. It was true when it was seen and is not updated.
    notes: { holes: {}, board: {}, nullBoard: [] },
  };
}

function freshMagic() {
  return {
    nullBoard: [],
    nullShown: false,
    lastAct: -1,
    bounty: null, // { by, target }
    daggers: [], // [{ by, target }]
    openCard: false,
    sealed: false, // Fairness: no skill does anything more in this hand
    changes: [], // cards moved by skills, published with the decks after the match
    shown: [], // what the others see of each seat's skills: [{ id, left }]
  };
}

function startHand(table) {
  clearHand(table);
  const limit = Math.max(SKILL_RULES.DESPERATE_CHIPS, SKILL_RULES.DESPERATE_BLINDS * table.bigBlind);
  table.seats.forEach((seat) => {
    seat.hand.desperate = seat.status !== "out" && Boolean(holding(seat, "DESPERATION")) && seat.chips <= limit;
  });
}

const holding = (seat, id) => seat.skills.find((held) => held.id === id) || null;
const isHandOver = (table) => table.phase === "hand_end" || table.phase === "draft";

/** Hands this skill still rests, counted from the one being played, or the next one when this is over. */
function restLeft(table, held, over = isHandOver(table)) {
  const left = Math.max(0, held.ready - table.handNo - (over ? 1 : 0));
  const { rest: full, big } = TABLE_SKILLS[held.id];
  // In the hand of its use the full rest is still ahead.
  return big ? left : Math.min(left, full);
}

const rest = (table, held) => { held.ready = table.handNo + TABLE_SKILLS[held.id].rest + 1; };
/** A passive skill that is there, rested, and not switched off by Fairness. */
const isArmed = (table, seat, id) => {
  const held = holding(seat, id);
  return Boolean(held) && !table.magic.sealed && held.ready <= table.handNo;
};

// —— What the others see ——

const faceOf = (table, seat, over) => seat.skills.map((held) => ({ id: held.id, left: restLeft(table, held, over) }));

/** Everything as it is. Between hands nothing is secret. */
function publish(table, over) {
  table.magic.shown = table.seats.map((seat) => faceOf(table, seat, over));
}

/** One skill of a seat was seen at work. Whatever else the seat did stays as it was shown. */
function reveal(table, index, id) {
  const now = faceOf(table, table.seats[index]).find((face) => face.id === id);
  table.magic.shown[index] = table.magic.shown[index].flatMap((face) => (face.id === id ? (now ? [now] : []) : [face]));
}

// —— Cards ——

/** Where the cards still to come lie in the deck: { board: Map(index -> deck index), burns: Set }. */
function comingCards(table) {
  const board = new Map();
  const burns = new Set();
  let at = table.deck.length - 1;
  for (let next = table.board.length; next < 5;) {
    burns.add(at);
    at -= 1;
    const count = next === 0 ? 3 : 1;
    for (let i = 0; i < count; i += 1, at -= 1, next += 1) board.set(next, at);
  }
  return { board, burns };
}

/** Deck positions that this hand never gets to. */
function spareCards(table) {
  const { board, burns } = comingCards(table);
  const coming = new Set([...board.values(), ...burns]);
  return table.deck.map((_card, at) => at).filter((at) => !coming.has(at));
}

const boardCard = (table, index) => table.board[index] || table.deck[comingCards(table).board.get(index)] || null;

/** The cards a seat plays with, leaving out nullified ones. */
function playingCards(table, seat, nullBoard = table.magic?.nullBoard || [], nullHole = seat.hand?.nullHole ?? -1) {
  return [
    ...seat.cards.filter((_card, at) => at !== nullHole),
    ...table.board.filter((_card, at) => !nullBoard.includes(at)),
  ];
}

const SMALL_HANDS = { 1: ["高牌", 1], 2: ["一对", 2], 3: ["三条", 4], 4: ["四条", 8] };

/** The best hand so far, also when a nullified card leaves fewer than five to choose from. */
function bestHand(cards) {
  if (cards.length >= 5) return pickBestFive(cards);
  const counts = {};
  cards.forEach((card) => { counts[card.value] = (counts[card.value] || 0) + 1; });
  const sorted = Object.values(counts).sort((a, b) => b - a);
  const [handName, category] = sorted[0] === 2 && sorted[1] === 2 ? ["两对", 3] : SMALL_HANDS[sorted[0]];
  return { handName, category, bestFive: cards };
}

// —— Using skills ——

const fearCap = (table) => Math.max(SKILL_RULES.FEAR_CHIPS, SKILL_RULES.FEAR_BLINDS * table.bigBlind);

/** Everybody this skill could be aimed at right now. Counter and the like are found out by trying. */
function targetsOf(table, index, id) {
  return table.seats.map((_seat, at) => at).filter((at) => {
    const other = table.seats[at];
    if (at === index || other.status === "out") return false;
    if (id === "STEAL") return other.chips >= SKILL_RULES.STEAL_FLOOR;
    if (id === "TAX") return other.status === "folded" && other.chips > 0 && !other.hand.shield;
    if (id === "DAGGER") return betting.isLive(other) && other.handStartChips < SKILL_RULES.DAGGER_LINE;
    return betting.isLive(other);
  });
}

/** Why this seat cannot use the skill right now, or null when it can. */
function obstacle(table, index, id) {
  const seat = table.seats[index];
  const skill = TABLE_SKILLS[id];
  if (skill.passive) return "passive";
  if (!STREETS.has(table.phase) || table.revealed || !seat.cards.length) return "phase";
  if (table.magic.sealed) return "sealed";
  if (seat.hand.used.includes(id)) return "used";
  if (restLeft(table, holding(seat, id)) > 0) return "rest";
  if (skill.phases && !skill.phases.includes(table.phase)) return "phase";
  if (table.turn?.index !== index) return "turn";
  if (id === "LAST_ACT" && table.magic.lastAct >= 0) return "table";
  if (id === "BOUNTY" && table.magic.bounty) return "table";
  if (id === "OPEN_CARD" && table.magic.openCard) return "table";
  if (table.stakeCap && (id === "SPECTATE" || id === "RETREAT")) return "no_fold";
  if (id === "SPECTATE" && betting.liveSeats(table).length < 3) return "last_two";
  if (id === "TAX" && !targetsOf(table, index, id).length) return "nobody_folded";
  if ((id === "STEAL" || id === "DAGGER") && !targetsOf(table, index, id).length) return "nobody";
  if (id === "DAGGER" && seat.chips <= SKILL_RULES.DAGGER_COST) return "chips";
  if (id === "INTIMIDATION" && table.seats.some((other) => other.totalBet > fearCap(table))) return "too_deep";
  return null;
}

/** The skills of a seat the way its owner sees them. */
function options(table, index) {
  const seat = table.seats[index];
  return seat.skills.map((held) => {
    const why = obstacle(table, index, held.id);
    const { passive, big, once } = TABLE_SKILLS[held.id];
    return { id: held.id, passive, big, once, left: restLeft(table, held), usable: !why, why, ...(why ? {} : { targets: targetsOf(table, index, held.id) }) };
  });
}

const rival = (table, index, id, target) => {
  const at = Number(target.seat);
  return Number.isInteger(at) && targetsOf(table, index, id).includes(at) ? at : -1;
};
const slot = (value, size) => (Number.isInteger(value) && value >= 0 && value < size ? value : -1);
const codes = (cards) => cards.map((card) => card.code);

/** Counter stops the first skill aimed at this seat, and with it everything else for the hand. */
function guards(table, at, events, by, id) {
  const seat = table.seats[at];
  if (seat.hand.shield) return true;
  if (!isArmed(table, seat, "COUNTER")) return false;
  seat.hand.shield = true;
  rest(table, holding(seat, "COUNTER"));
  reveal(table, at, "COUNTER");
  events.push({ seat: at, skill: "COUNTER", status: "TRIGGERED", target: by, victim: id });
  return true;
}

/** Chips from one seat to another, as far as they go. */
function move(table, from, to, wanted) {
  const paid = Math.min(table.seats[from].chips, Math.max(0, Math.floor(wanted)));
  table.seats[from].chips -= paid;
  table.seats[to].chips += paid;
  return paid;
}

/** Chips the system hands out, or takes when negative. */
function issue(table, seat, amount) {
  seat.chips += amount;
  table.issued += amount;
}

/**
 * Each entry checks its target first and returns an error before anything happens, or a
 * function that does the work. The work returns { own, open, failed, keep, told }:
 * own = what only the caster is told, open = what the table is told, keep = a big skill stays,
 * told = { seat, ... } for the one it was done to.
 */
const EFFECTS = {
  RETREAT: () => ({ seat }) => { seat.hand.retreat = true; return {}; },
  BLOOD_BATTLE: () => ({ seat }) => { seat.hand.blood = true; return { open: {} }; },
  LAST_ACT: () => ({ table, index }) => { table.magic.lastAct = index; return { open: {} }; },
  /** The fold that goes with it is up to the engine. */
  SPECTATE: () => ({ seat }) => { seat.hand.watching = true; return { open: {} }; },

  RESTART: () => ({ table, seat, random }) => {
    // Only cards that would not be dealt this hand: the board to come stays as it is.
    const spare = spareCards(table);
    const from = seat.cards;
    seat.cards = from.map((card) => {
      const [at] = spare.splice(Math.min(spare.length - 1, Math.floor(random() * spare.length)), 1);
      const drawn = table.deck[at];
      table.deck[at] = card;
      return drawn;
    });
    table.magic.changes.push({ skill: "RESTART", seat: table.seats.indexOf(seat), from: codes(from), to: codes(seat.cards) });
    return { own: { from: codes(from), to: codes(seat.cards) } };
  },

  DESTINY: (table, _index, target) => {
    const code = String(target.card || "").toUpperCase();
    if (!/^[SHCD][2-9TJQKA]$/.test(code)) return "target";
    return ({ seat }) => {
      const at = table.deck.findIndex((card) => card.code === code);
      const river = comingCards(table).board.get(4);
      if (at < 0) {
        return { failed: "gone", keep: true, own: { card: code } };
      }
      const pushed = table.deck[river].code;
      [table.deck[river], table.deck[at]] = [table.deck[at], table.deck[river]];
      seat.hand.notes.board[4] = code;
      table.magic.changes.push({ skill: "DESTINY", seat: table.seats.indexOf(seat), index: 4, from: pushed, to: code });
      return { own: { card: code } };
    };
  },

  CHEAT: (table, index, target) => {
    const own = slot(target.own, 2);
    const at = target.zone === "hole" ? rival(table, index, "CHEAT", target) : -1;
    const onBoard = target.zone === "board";
    const place = onBoard ? slot(target.index, 5) : -1;
    if (own < 0 || (target.zone === "hole" ? at < 0 : onBoard ? place < 0 : target.zone !== "deck")) return "target";
    return ({ seat, random, events }) => {
      const given = seat.cards[own];
      const put = (card) => { seat.cards = seat.cards.map((old, i) => (i === own ? card : old)); };
      if (at >= 0) {
        if (guards(table, at, events, index, "CHEAT")) return { failed: "blocked", own: { zone: "hole", target: at } };
        const other = table.seats[at];
        const which = random() < 0.5 ? 0 : 1;
        const taken = other.cards[which];
        put(taken);
        other.cards = other.cards.map((old, i) => (i === which ? given : old));
        seat.hand.notes.holes[at] = [...(seat.hand.notes.holes[at] || []).filter((code) => code !== taken.code), given.code];
        table.magic.changes.push({ skill: "CHEAT", seat: index, with: at, from: given.code, to: taken.code });
        return {
          own: { zone: "hole", target: at, own, index: which, from: given.code, to: taken.code },
          told: { seat: at, by: index, index: which, from: taken.code, to: given.code },
        };
      }
      const dealt = onBoard && place < table.board.length;
      let taken;
      if (dealt) {
        taken = table.board[place];
        table.board[place] = given;
      } else {
        const spare = onBoard ? null : spareCards(table);
        const from = onBoard ? comingCards(table).board.get(place) : spare[Math.min(spare.length - 1, Math.floor(random() * spare.length))];
        taken = table.deck[from];
        table.deck[from] = given;
        if (onBoard) seat.hand.notes.board[place] = given.code;
      }
      put(taken);
      table.magic.changes.push({ skill: "CHEAT", seat: index, index: onBoard ? place : null, from: given.code, to: taken.code });
      const detail = { zone: target.zone, own, index: place, from: given.code, to: taken.code };
      // A card that changes on the table is there for everyone to see.
      return { own: detail, ...(dealt ? { open: { index: place, from: taken.code, to: given.code } } : {}) };
    };
  },

  INTEL_ONE: (table, index, target) => {
    const at = rival(table, index, "INTEL_ONE", target);
    if (at < 0) return "target";
    return ({ seat, random, events }) => {
      if (guards(table, at, events, index, "INTEL_ONE")) return { failed: "blocked", own: { zone: "hole", target: at } };
      const card = table.seats[at].cards[random() < 0.5 ? 0 : 1].code;
      seat.hand.notes.holes[at] = [...new Set([...(seat.hand.notes.holes[at] || []), card])];
      return { own: { zone: "hole", target: at, card } };
    };
  },

  NULLIFICATION: (table, index, target) => {
    if (target.zone === "board") {
      const at = slot(target.index, 5);
      if (at < 0) return "target";
      return ({ seat }) => {
        if (!table.magic.nullBoard.includes(at)) table.magic.nullBoard.push(at);
        seat.hand.notes.nullBoard.push(at);
        return { own: { zone: "board", index: at } };
      };
    }
    const at = target.zone === "hole" ? rival(table, index, "NULLIFICATION", target) : -1;
    if (at < 0) return "target";
    return ({ random, events }) => {
      if (guards(table, at, events, index, "NULLIFICATION")) return { failed: "blocked", own: { zone: "hole", target: at } };
      const other = table.seats[at];
      if (other.hand.nullHole < 0) other.hand.nullHole = random() < 0.5 ? 0 : 1;
      return { own: { zone: "hole", target: at } };
    };
  },

  BOUNTY: (table, index, target) => {
    const at = rival(table, index, "BOUNTY", target);
    if (at < 0) return "target";
    return ({ events }) => {
      if (guards(table, at, events, index, "BOUNTY")) return { failed: "blocked", open: { target: at } };
      table.magic.bounty = { by: index, target: at };
      return { open: { target: at } };
    };
  },

  STEAL: (table, index, target) => {
    const at = rival(table, index, "STEAL", target);
    if (at < 0) return "target";
    return ({ events }) => {
      if (guards(table, at, events, index, "STEAL")) return { failed: "blocked", open: { target: at } };
      return { open: { target: at, amount: move(table, at, index, SKILL_RULES.STEAL_CHIPS) } };
    };
  },

  TAX: () => ({ table, index }) => {
    const paid = targetsOf(table, index, "TAX").map((at) => ({ seat: at, amount: move(table, at, index, SKILL_RULES.TAX_CHIPS) }));
    return { open: { paid, amount: paid.reduce((sum, entry) => sum + entry.amount, 0) } };
  },

  DAGGER: (table, index, target) => {
    const at = rival(table, index, "DAGGER", target);
    if (at < 0) return "target";
    return ({ seat, events }) => {
      issue(table, seat, -SKILL_RULES.DAGGER_COST);
      if (guards(table, at, events, index, "DAGGER")) return { failed: "blocked", open: { target: at } };
      table.magic.daggers.push({ by: index, target: at });
      return { open: { target: at } };
    };
  },

  OPEN_CARD: () => ({ table, random }) => {
    table.magic.openCard = true;
    const cards = betting.liveSeats(table).filter((seat) => !seat.hand.shield).map((seat) => {
      const card = seat.cards[random() < 0.5 ? 0 : 1];
      if (!seat.hand.shown.includes(card.code)) seat.hand.shown.push(card.code);
      return { seat: table.seats.indexOf(seat), card: card.code };
    });
    return { open: { cards } };
  },

  INTIMIDATION: () => ({ table }) => {
    table.stakeCap = fearCap(table);
    return { open: { cap: table.stakeCap } };
  },

  /** What has been seen, swapped or paid stays so. Everything still to come of a skill is gone. */
  FAIRNESS: () => ({ table }) => {
    table.seats.forEach(({ hand }) => Object.assign(hand, { blood: false, retreat: false, desperate: false, shield: false, watching: false, nullHole: -1, notes: { ...hand.notes, nullBoard: [] } }));
    Object.assign(table.magic, { sealed: true, lastAct: -1, bounty: null, daggers: [], nullBoard: [] });
    table.stakeCap = 0;
    return { open: {} };
  },
};

/**
 * Uses a skill. Answers { ok, own, open, tellOwner, told, events }: own is for the caster alone, open
 * (if any) for the table, told for the seat it names, events for everybody.
 */
function use(table, index, id, target = {}, random = Math.random) {
  const seat = table.seats[index];
  const held = TABLE_SKILLS[id] && holding(seat, id);
  if (!held) return no("skill_none");
  const why = obstacle(table, index, id);
  if (why) return no(`skill_${why}`);
  const skill = TABLE_SKILLS[id];
  const run = EFFECTS[id](table, index, target);
  if (typeof run === "string") return no(`skill_${run}`);

  seat.hand.used.push(id);
  rest(table, held);
  const events = [];
  const done = run({ table, seat, index, random, events });
  if (skill.once) seat.spent.push(id);
  if ((skill.big && !done.keep) || skill.once) seat.skills = seat.skills.filter((other) => other !== held);
  // Whoever set off a Counter was seen, too.
  if (done.open || events.length) reveal(table, index, id);
  const status = done.failed ? "FAILED" : "SUCCESS";
  return ok({
    own: { skill: id, seat: index, status, ...(done.failed ? { why: done.failed } : {}), ...done.own },
    open: done.open ? { skill: id, seat: index, status, ...done.open } : null,
    // An open skill needs no word to its user on top, unless there is more to say.
    tellOwner: !done.open || Boolean(done.own),
    told: done.told || null,
    events,
  });
}

/** An extraterrestrial calls everybody who has the number, once the cards of the hand are in order. */
function alienCalls(table, random = Math.random) {
  return table.seats.flatMap((seat, at) => {
    if (seat.status === "out" || !holding(seat, "ALIEN_CALL")) return [];
    const index = Math.min(4, Math.floor(random() * 5));
    const { code } = boardCard(table, index);
    seat.hand.notes.board[index] = code;
    return [{ skill: "ALIEN_CALL", seat: at, status: "SUCCESS", zone: "board", index, card: code }];
  });
}

/** After a fold: whoever had prepared a retreat takes everything they put in this hand back. */
function retreat(seat) {
  if (!seat.hand.retreat || seat.status !== "folded") return 0;
  const back = seat.totalBet;
  seat.chips += back;
  seat.totalBet = 0;
  seat.streetBet = 0;
  seat.hand.retreated = true;
  return back;
}

// —— Best Audience: coming in at the end ——

/** What coming in costs this seat: as much as anybody still in has paid, or all it has. */
function entryPrice(table, index) {
  const seat = table.seats[index];
  const top = Math.max(0, ...betting.liveSeats(table).map((other) => other.totalBet));
  return Math.min(seat.chips, Math.max(0, top - seat.totalBet));
}

const mayEnter = (table) => table.seats.map((_seat, at) => at)
  .filter((at) => table.seats[at].hand?.watching && table.seats[at].status === "folded" && table.seats[at].chips > 0);

function enter(table, index, price) {
  const seat = table.seats[index];
  seat.chips -= price;
  seat.totalBet += price;
  seat.status = seat.chips ? "active" : "allin";
  seat.hasActed = true;
  seat.hand.watching = false;
}

// —— The end of a hand ——

/**
 * The hand split by stakes. Each layer: how much every player in it paid, and who won and lost
 * it among those still in. A layer nobody else reached has no losers.
 */
function layersOf(table, stakes, scores) {
  const levels = [...new Set(stakes.filter((stake) => stake > 0))].sort((a, b) => a - b);
  let floor = 0;
  return levels.map((level) => {
    const live = [...scores.keys()].filter((at) => stakes[at] >= level);
    const best = Math.max(...live.map((at) => scores.get(at)));
    const winners = live.filter((at) => scores.get(at) === best);
    const layer = {
      stake: level - floor,
      winners,
      losers: live.filter((at) => !winners.includes(at)),
      folded: stakes.map((_stake, at) => at).filter((at) => stakes[at] >= level && !scores.has(at)),
    };
    floor = level;
    return layer;
  }).filter((layer) => layer.winners.length);
}

/** What the winner's own skills make of a win. A protocol only counts when nothing else does. */
function winnersFactor(table, seat, category) {
  let factor = (seat.hand.blood ? SKILL_RULES.BLOOD_FACTOR : 1) * (seat.hand.desperate ? SKILL_RULES.DESPERATE_FACTOR : 1);
  const skills = [seat.hand.blood && "BLOOD_BATTLE", seat.hand.desperate && "DESPERATION"].filter(Boolean);
  if (factor === 1) {
    const protocol = seat.skills.map((held) => TABLE_SKILLS[held.id]).find((skill) => skill.protocol && skill.category === category);
    if (protocol) {
      factor = SKILL_RULES.PROTOCOL_FACTOR;
      skills.push(protocol.id);
    }
  }
  return { factor, skills };
}

/**
 * Runs after the pots are paid. `stakes` is what each seat had in them, `scores` a Map of the
 * seats still in to the strength of their hands (all equal numbers when nobody showed down).
 * Returns the lines to show. The order is part of the rules: multipliers, the sweep and who it
 * executes, Probe, Defense, the bounty, the dagger, and last the insurance.
 */
function settle(table, hand) {
  const lines = table.magic.sealed ? [] : settleSkills(table, hand);
  publish(table, true);
  return lines;
}

function settleSkills(table, { stakes, scores, categories, showdown, wonPot }) {
  const { seats, magic } = table;
  const lines = [];
  const pay = (from, to, wanted, skills, back = false) => {
    const amount = move(table, from, to, wanted);
    if (amount) lines.push({ kind: "transfer", from, to, amount, back, skills });
    return amount;
  };
  const execute = (at, by, skill) => {
    seats[at].hand.executed = true;
    lines.push({ kind: "execute", seat: at, by, skill });
  };
  const layers = layersOf(table, stakes, scores);

  settleMultipliers(table, { layers, categories, showdown, lines });

  const [main] = layers;
  if (showdown && main?.winners.length === 1 && isArmed(table, seats[main.winners[0]], "SWEEP")) {
    const [winner] = main.winners;
    [...scores.keys()].filter((at) => at !== winner).forEach((at) => {
      const left = seats[at].chips - SKILL_RULES.SWEEP_CHIPS;
      const falls = left <= SKILL_RULES.SWEEP_LINE;
      pay(at, winner, falls ? seats[at].chips : SKILL_RULES.SWEEP_CHIPS, [{ seat: winner, id: "SWEEP" }]);
      if (falls) execute(at, winner, "SWEEP");
    });
  }

  if (!showdown && table.board.length >= 3 && wonPot.size === 1) {
    const [winner] = wonPot;
    const from = table.lastFold;
    if (isArmed(table, seats[winner], "PROBE") && from >= 0 && from !== winner && !seats[from].hand.retreated
      && pay(from, winner, SKILL_RULES.PROBE_BLINDS * table.bigBlind, [{ seat: winner, id: "PROBE" }])) rest(table, holding(seats[winner], "PROBE"));
  }

  if (showdown) [...scores.keys()].filter((at) => !seats[at].hand.executed && isArmed(table, seats[at], "DEFENSE")).forEach((at) => {
    const back = new Map();
    layers.filter((layer) => layer.losers.includes(at)).forEach(({ stake, winners }) => winners.forEach((winner) => (
      back.set(winner, (back.get(winner) || 0) + (stake * SKILL_RULES.DEFENSE_SHARE) / winners.length))));
    const got = [...back].reduce((sum, [winner, amount]) => sum + pay(winner, at, amount, [{ seat: at, id: "DEFENSE" }], true), 0);
    if (got) rest(table, holding(seats[at], "DEFENSE"));
  });

  if (magic.bounty) lines.push(...settleBounty(table, { main, showdown, scores }));

  magic.daggers.forEach(({ by, target }) => {
    const other = seats[target];
    // Nobody who is out themselves takes anybody along.
    if (other.hand.executed || seats[by].hand.executed || !seats[by].chips) return;
    if (other.chips >= SKILL_RULES.DAGGER_LINE) lines.push({ kind: "dagger_miss", by, target });
    else {
      pay(target, by, other.chips, [{ seat: by, id: "DAGGER" }]);
      execute(target, by, "DAGGER");
    }
  });

  seats.forEach((seat, at) => {
    if (seat.status === "out" || seat.hand.executed) return;
    const give = (amount, why) => {
      issue(table, seat, amount);
      lines.push({ kind: "issue", seat: at, amount, why, skill: "INSURANCE" });
    };
    const loss = seat.handStartChips - seat.chips;
    if (seat.cover === table.handNo && loss > 0) give(Math.min(SKILL_RULES.INSURANCE_COVER, loss), "cover");
    if (!seat.chips && isArmed(table, seat, "INSURANCE")) {
      give(SKILL_RULES.INSURANCE_CHIPS, "revive");
      seat.cover = table.handNo + 1;
      seat.spent.push("INSURANCE");
      seat.skills = seat.skills.filter((held) => held.id !== "INSURANCE");
    }
  });

  if (showdown) {
    magic.nullShown = true;
    magic.nullBoard.forEach((index) => lines.push({ kind: "null_board", index, card: table.board[index].code }));
    seats.forEach((seat, at) => {
      if (scores.has(at) && seat.hand.nullHole >= 0) lines.push({ kind: "null_hole", seat: at, card: seat.cards[seat.hand.nullHole].code });
    });
  }
  return lines;
}

/** Everything two players owe each other is added up first, so rounding happens once. */
function settleMultipliers(table, { layers, categories, showdown, lines }) {
  const { seats } = table;
  const debts = new Map(); // "from>to" -> { owed }
  const debt = (from, to) => {
    const key = `${from}>${to}`;
    if (!debts.has(key)) debts.set(key, { from, to, owed: 0, skills: new Set() });
    return debts.get(key);
  };
  layers.forEach(({ stake, winners, losers, folded }) => {
    if (showdown && winners.length === 1) {
      const [winner] = winners;
      const own = winnersFactor(table, seats[winner], categories.get(winner));
      losers.forEach((loser) => {
        const factor = own.factor * (seats[loser].hand.blood ? SKILL_RULES.BLOOD_FACTOR : 1);
        const entry = debt(loser, winner);
        entry.owed += stake * (factor - 1);
        if (own.factor > 1) own.skills.forEach((id) => entry.skills.add(`${winner}:${id}`));
        if (seats[loser].hand.blood) entry.skills.add(`${loser}:BLOOD_BATTLE`);
      });
    }
    // Folding does not get anybody out of a Blood Battle they started themselves.
    folded.filter((at) => seats[at].hand.blood).forEach((at) => winners.forEach((winner) => {
      const entry = debt(at, winner);
      entry.owed += stake / winners.length;
      entry.skills.add(`${at}:BLOOD_BATTLE`);
    }));
  });
  debts.forEach(({ from, to, owed, skills }) => {
    const amount = owed > 0 ? move(table, from, to, owed) : 0;
    if (!amount) return;
    lines.push({ kind: "transfer", from, to, amount, back: false, skills: [...skills].map((entry) => { const [at, id] = entry.split(":"); return { seat: Number(at), id }; }) });
  });
}

/** The main pot decides whether the marked player won or lost. */
function settleBounty(table, { main, showdown, scores }) {
  const { by, target } = table.magic.bounty;
  if (!showdown || !scores.has(target) || !main) return [{ kind: "bounty_void", by, target }];
  const { winners } = main;
  if (winners.includes(target)) {
    return [{ kind: "bounty_lost", by, target, amount: move(table, by, target, SKILL_RULES.BOUNTY_FEE_BLINDS * table.bigBlind) }];
  }
  const share = (SKILL_RULES.BOUNTY_BLINDS * table.bigBlind) / winners.length;
  const paid = winners.map((seat) => ({ seat, amount: move(table, target, seat, share) }));
  // A bounty that is collected does not have to rest.
  const held = holding(table.seats[by], "BOUNTY");
  if (held) held.ready = table.handNo + 1;
  return [{ kind: "bounty_won", by, target, paid }];
}

// —— What the page is told ——

/** What is in effect on a seat for the rest of the hand. Secret ones are only listed for their owner. */
function marksOf(table, index, mine) {
  const { hand, cover } = table.seats[index];
  const { magic } = table;
  return [
    hand.blood && "BLOOD_BATTLE",
    hand.desperate && "DESPERATION",
    hand.shield && "COUNTER",
    hand.watching && "SPECTATE",
    magic.lastAct === index && "LAST_ACT",
    magic.bounty?.target === index && "BOUNTY",
    magic.daggers.some(({ target }) => target === index) && "DAGGER",
    !magic.sealed && cover > 0 && cover === table.handNo && "INSURANCE",
    mine && hand.retreat && !hand.retreated && "RETREAT",
  ].filter(Boolean);
}

/** For somebody at the table. Somebody beside it has nothing of their own; `all`: also what is still secret about the board. */
function viewOf(table, index, all = false) {
  const { magic } = table;
  const notes = table.seats[index]?.hand.notes;
  return {
    skills: notes ? options(table, index) : [],
    sealed: magic.sealed,
    cap: table.stakeCap,
    board: notes ? Object.entries(notes.board).map(([at, card]) => ({ index: Number(at), card })) : [],
    nullBoard: magic.nullShown || all ? magic.nullBoard : notes?.nullBoard || [],
  };
}

/** What `viewer` may know about seat `index`. `all`: a player who is out and watching, or a spectator (-1). */
function seatViewOf(table, index, viewer, all) {
  const seat = table.seats[index];
  const mine = index === viewer;
  const known = [...new Set([...seat.hand.shown, ...(table.seats[viewer]?.hand.notes.holes[index] || [])])];
  return {
    skills: mine || all ? faceOf(table, seat) : table.magic.shown[index],
    marks: marksOf(table, index, mine || all),
    peek: seat.status === "out" ? [] : known,
    // The page of a spectator shows one player as if it were them.
    ...(viewer < 0 ? { held: all ? options(table, index) : table.magic.shown[index].map((face) => tile(face)) } : {}),
  };
}

const tile = ({ id, left }) => {
  const { passive, big, once } = TABLE_SKILLS[id];
  return { id, passive, big, once, left, usable: false, why: null };
};

module.exports = {
  startMatch, startHand, clearHand, options, obstacle, targetsOf, use, alienCalls, retreat, settle, viewOf, seatViewOf,
  entryPrice, mayEnter, enter, playingCards, bestHand, comingCards, spareCards, boardCard, holding,
};
