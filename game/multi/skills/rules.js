"use strict";

/**
 * What the skills do at a multiplayer table. Functions over the plain table object; sending,
 * timers and turns stay in tableEngine.js.
 *
 * seat.energy, seat.skills [{ id, until }]  last for the match
 * seat.shownEnergy   what the others see: the energy at the end of the last hand
 * seat.openSkills    ids the whole table has seen this seat use, for as long as it holds them
 * seat.hand   what this seat has going in the current hand
 * table.magic what concerns the whole table in the current hand
 */
const betting = require("../betting");
const { pickBestFive } = require("../../handEvaluator");
const { scoreCards } = require("../fastEval");
const { SKILL_RULES, TABLE_SKILLS, BIG_SKILLS } = require("./catalog");

const STREETS = new Set(["pre_flop", "flop", "turn", "river"]);
const ok = (extra = {}) => ({ ok: true, ...extra });
const no = (error) => ({ ok: false, error });

/** Nothing of the last hand is left over. Energy and the skills themselves stay. */
function clearHand(table) {
  table.seats.forEach((seat) => { seat.hand = freshHand(); });
  table.magic = freshMagic(table);
}

function startMatch(table) {
  table.seats.forEach((seat) => {
    seat.energy = SKILL_RULES.ENERGY_START;
    seat.shownEnergy = SKILL_RULES.ENERGY_START;
    seat.skills = [];
    seat.openSkills = [];
    seat.lastExpired = null;
    seat.offer = null;
  });
  clearHand(table);
}

function freshHand() {
  return {
    used: [], // ids, in order
    breath: false,
    defense: false,
    retreat: false,
    retreated: false,
    blood: false,
    desperate: false,
    guard: "armed", // Top Secret: armed | off | active
    nullHole: -1,
    sideBet: null, // { seat, reward }
    shown: [], // own cards the whole table has seen
    // What this seat has found out. It was true when it was seen and is not updated.
    notes: { holes: {}, board: {}, nullBoard: [], reads: [] },
    gains: [], // energy at the end of the hand: [{ why, amount }]
  };
}

function freshMagic(table) {
  const held = table.seats.flatMap((seat) => seat.skills.map((entry) => entry.id));
  return {
    nullBoard: [],
    nullShown: false,
    lastAct: -1,
    bounty: null, // { by, target }
    openCard: false,
    changes: [], // cards moved by skills, published with the decks after the match
    // Others see these as they stood when the hand began: a secret skill that leaves its
    // owner's hand must not give itself away by changing a number.
    counts: table.seats.map((seat) => seat.skills.length),
    big: BIG_SKILLS.filter((id) => held.includes(id)),
  };
}

function startHand(table) {
  clearHand(table);
  const limit = Math.max(SKILL_RULES.DESPERATE_CHIPS, SKILL_RULES.DESPERATE_BLINDS * table.bigBlind);
  table.seats.forEach((seat) => {
    if (seat.status !== "out" && holding(seat, "DESPERATION") && seat.chips <= limit) {
      seat.hand.desperate = true;
      showSkill(seat, "DESPERATION");
    }
  });
}

const holding = (seat, id) => seat.skills.some((held) => held.id === id);

/** The table has seen that this seat holds the skill. A big one is gone once it is used, so it does not count. */
function showSkill(seat, id) {
  if (!TABLE_SKILLS[id].big && holding(seat, id) && !seat.openSkills.includes(id)) seat.openSkills.push(id);
}

function gainEnergy(seat, amount, why) {
  const before = seat.energy;
  seat.energy = Math.min(SKILL_RULES.ENERGY_CAP, before + amount);
  if (why && seat.energy > before) seat.hand.gains.push({ why, amount: seat.energy - before });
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

const scoreOf = (table, seat) => scoreCards(playingCards(table, seat));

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

/** Why this seat cannot use the skill right now, or null when it can. */
function obstacle(table, index, id) {
  const seat = table.seats[index];
  const skill = TABLE_SKILLS[id];
  if (skill.passive) return "passive";
  if (!STREETS.has(table.phase) || table.revealed || !seat.cards.length) return "phase";
  if (seat.hand.used.includes(id)) return "used";
  if (skill.phases && !skill.phases.includes(table.phase)) return "phase";
  if (id === "SIDE_BET") {
    if (table.seats.filter((other) => other.status !== "out").length < 3) return "last_two";
  } else if (table.turn?.index !== index) return "turn";
  if (id === "LAST_ACT" && table.magic.lastAct >= 0) return "table";
  if (id === "BOUNTY" && table.magic.bounty) return "table";
  if (id === "OPEN_CARD" && table.magic.openCard) return "table";
  if (seat.energy < skill.cost) return "energy";
  return null;
}

/** The skills of a seat the way its owner sees them. */
function options(table, index) {
  const seat = table.seats[index];
  const left = (held) => held.until - table.handNo + (table.phase === "hand_end" || table.phase === "draft" ? 0 : 1);
  return seat.skills.map((held) => {
    const why = obstacle(table, index, held.id);
    const { cost, passive, big, holeCost } = TABLE_SKILLS[held.id];
    return { id: held.id, cost, holeCost, passive, big, left: left(held), usable: !why, why };
  });
}

const rival = (table, index, target) => {
  const at = Number(target.seat);
  return Number.isInteger(at) && at !== index && table.seats[at] && betting.isLive(table.seats[at]) ? at : -1;
};
const slot = (value, size) => (Number.isInteger(value) && value >= 0 && value < size ? value : -1);

/** Top Secret stops a look at, or a strike against, this seat's hole cards. Pays by itself. */
function guards(table, seat, events) {
  if (!holding(seat, "TOP_SECRET") && seat.hand.guard !== "active") return false;
  if (seat.hand.guard === "active") return true;
  const { cost } = TABLE_SKILLS.TOP_SECRET;
  if (seat.hand.guard !== "armed" || seat.energy < cost) return false;
  seat.energy -= cost;
  seat.hand.guard = "active";
  seat.hand.used.push("TOP_SECRET");
  seat.hand.breath = false;
  events.push({ seat: table.seats.indexOf(seat), skill: "TOP_SECRET", status: "TRIGGERED" });
  return true;
}

/**
 * Each entry checks its target first and returns an error before anything is paid, or a
 * function that does the work. The work returns { own, open, failed, keep }:
 * own = what only the caster is told, open = what the table is told, keep = a big skill stays.
 */
const EFFECTS = {
  DEEP_BREATH: () => ({ seat }) => { seat.hand.breath = true; return {}; },
  DEFENSE: () => ({ seat }) => { seat.hand.defense = true; return {}; },
  RETREAT: () => ({ seat }) => { seat.hand.retreat = true; return {}; },
  BLOOD_BATTLE: () => ({ seat }) => { seat.hand.blood = true; return { open: {} }; },
  LAST_ACT: () => ({ table, index }) => { table.magic.lastAct = index; return { open: {} }; },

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
        gainEnergy(seat, SKILL_RULES.DESTINY_REFUND);
        return { failed: "gone", keep: true, own: { card: code, refund: SKILL_RULES.DESTINY_REFUND } };
      }
      const pushed = table.deck[river].code;
      [table.deck[river], table.deck[at]] = [table.deck[at], table.deck[river]];
      seat.hand.notes.board[4] = code;
      table.magic.changes.push({ skill: "DESTINY", seat: table.seats.indexOf(seat), index: 4, from: pushed, to: code });
      return { own: { card: code } };
    };
  },

  CHEAT: (table, _index, target) => {
    const own = slot(target.own, 2);
    const onBoard = target.zone === "board";
    const index = onBoard ? slot(target.index, 5) : -1;
    if (own < 0 || (onBoard ? index < 0 : target.zone !== "deck")) return "target";
    return ({ seat, random }) => {
      const given = seat.cards[own];
      const at = table.seats.indexOf(seat);
      const dealt = onBoard && index < table.board.length;
      let taken;
      if (dealt) {
        taken = table.board[index];
        table.board[index] = given;
      } else {
        const spare = onBoard ? null : spareCards(table);
        const from = onBoard ? comingCards(table).board.get(index) : spare[Math.min(spare.length - 1, Math.floor(random() * spare.length))];
        taken = table.deck[from];
        table.deck[from] = given;
        if (onBoard) seat.hand.notes.board[index] = given.code;
      }
      seat.cards = seat.cards.map((card, i) => (i === own ? taken : card));
      table.magic.changes.push({ skill: "CHEAT", seat: at, index: onBoard ? index : null, from: given.code, to: taken.code });
      const detail = { zone: target.zone, own, index, from: given.code, to: taken.code };
      // A card that changes on the table is there for everyone to see.
      return { own: detail, ...(dealt ? { open: { index, from: taken.code, to: given.code } } : {}) };
    };
  },

  INTEL_ONE: (table, index, target) => {
    if (target.zone === "board") {
      const at = slot(target.index, 5);
      if (at < table.board.length) return "target";
      return ({ seat }) => {
        const card = boardCard(table, at).code;
        seat.hand.notes.board[at] = card;
        return { own: { zone: "board", index: at, card } };
      };
    }
    const at = target.zone === "hole" ? rival(table, index, target) : -1;
    if (at < 0) return "target";
    return ({ seat, random, events }) => {
      if (guards(table, table.seats[at], events)) return { failed: "blocked", own: { zone: "hole", target: at } };
      const card = table.seats[at].cards[random() < 0.5 ? 0 : 1].code;
      seat.hand.notes.holes[at] = [...new Set([...(seat.hand.notes.holes[at] || []), card])];
      return { own: { zone: "hole", target: at, card } };
    };
  },

  CLAIRVOYANCE: (table, index, target) => {
    const at = rival(table, index, target);
    if (at < 0) return "target";
    return ({ seat }) => {
      const other = table.seats[at];
      const read = { target: at, energy: other.energy, skills: other.skills.map((held) => held.id), used: [...other.hand.used] };
      seat.hand.notes.reads.push(read);
      return { own: read };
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
    const at = target.zone === "hole" ? rival(table, index, target) : -1;
    if (at < 0) return "target";
    return ({ random, events }) => {
      const other = table.seats[at];
      if (guards(table, other, events)) return { failed: "blocked", own: { zone: "hole", target: at } };
      if (other.hand.nullHole < 0) other.hand.nullHole = random() < 0.5 ? 0 : 1;
      return { own: { zone: "hole", target: at } };
    };
  },

  SIDE_BET: (table, index, target) => {
    const at = Number(target.seat);
    const me = table.seats[index];
    // Still in the hand means betting on yourself: anyone else could be helped to win by folding.
    const allowed = betting.isLive(me) ? at === index : rival(table, index, target) === at;
    if (!Number.isInteger(at) || !allowed) return "target";
    return ({ seat }) => {
      const reward = betting.liveSeats(table).length === 2 ? SKILL_RULES.SIDE_BET_TWO : SKILL_RULES.SIDE_BET_MORE;
      seat.hand.sideBet = { seat: at, reward };
      return { own: { target: at, reward } };
    };
  },

  BOUNTY: (table, index, target) => {
    const at = rival(table, index, target);
    if (at < 0) return "target";
    return () => { table.magic.bounty = { by: index, target: at }; return { open: { target: at } }; };
  },

  OPEN_CARD: () => ({ table, index, random, events }) => {
    table.magic.openCard = true;
    const cards = [];
    betting.liveSeats(table).forEach((seat) => {
      const at = table.seats.indexOf(seat);
      if (at !== index && guards(table, seat, events)) return;
      const card = seat.cards[random() < 0.5 ? 0 : 1];
      if (!seat.hand.shown.includes(card.code)) seat.hand.shown.push(card.code);
      cards.push({ seat: at, card: card.code });
    });
    return { open: { cards } };
  },
};

const codes = (cards) => cards.map((card) => card.code);

/**
 * Uses a skill. Answers { ok, own, open, tellOwner, events }: own is for the caster alone, open
 * (if any) for the table, events for the seats they name.
 */
function use(table, index, id, target = {}, random = Math.random) {
  const seat = table.seats[index];
  if (!TABLE_SKILLS[id] || !holding(seat, id)) return no("skill_none");
  const why = obstacle(table, index, id);
  if (why) return no(`skill_${why}`);
  const skill = TABLE_SKILLS[id];
  const cost = target.zone === "hole" && skill.holeCost ? skill.holeCost : skill.cost;
  if (seat.energy < cost) return no("skill_energy");
  const run = EFFECTS[id](table, index, target);
  if (typeof run === "string") return no(`skill_${run}`);

  seat.energy -= cost;
  seat.hand.used.push(id);
  seat.hand.breath = false;
  const events = [];
  const done = run({ table, seat, index, random, events });
  if (skill.big && !done.keep) seat.skills = seat.skills.filter((held) => held.id !== id);
  if (done.open) showSkill(seat, id);
  const status = done.failed ? "FAILED" : "SUCCESS";
  return ok({
    own: { skill: id, seat: index, status, ...(done.failed ? { why: done.failed } : {}), ...done.own },
    open: done.open ? { skill: id, seat: index, status, ...done.open } : null,
    // An open skill needs no word to its user on top, unless there is more to say.
    tellOwner: !done.open || Boolean(done.own),
    events,
  });
}

/** Top Secret can be switched off once per hand, at any time, to save the energy. */
function lowerGuard(table, index) {
  const seat = table.seats[index];
  if (!holding(seat, "TOP_SECRET") || !STREETS.has(table.phase) || seat.status === "out") return no("skill_phase");
  if (seat.hand.guard !== "armed") return no("skill_used");
  seat.hand.guard = "off";
  return ok();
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
 * Moves chips between players only, and returns the lines to show.
 */
function settle(table, { stakes, scores, categories, showdown, wonPot }) {
  const { seats, magic } = table;
  const lines = [];
  const move = (from, to, wanted) => {
    const paid = Math.min(seats[from].chips, Math.max(0, Math.floor(wanted)));
    seats[from].chips -= paid;
    seats[to].chips += paid;
    return paid;
  };
  const layers = layersOf(table, stakes, scores);

  // Everything two players owe each other is added up first, so rounding happens once.
  const debts = new Map(); // "from>to" -> { owed, back }
  const debt = (from, to) => {
    const key = `${from}>${to}`;
    if (!debts.has(key)) debts.set(key, { from, to, owed: 0, back: 0, skills: new Set() });
    return debts.get(key);
  };
  layers.forEach(({ stake, winners, losers, folded }) => {
    if (showdown && winners.length === 1) {
      const [winner] = winners;
      const own = winnersFactor(table, seats[winner], categories.get(winner));
      losers.forEach((loser) => {
        const factor = own.factor * (seats[loser].hand.blood ? SKILL_RULES.BLOOD_FACTOR : 1);
        const kept = seats[loser].hand.defense ? 1 - SKILL_RULES.DEFENSE_SHARE : 1;
        const entry = debt(loser, winner);
        entry.owed += stake * factor * kept - stake;
        entry.back += seats[loser].hand.defense ? stake * factor * (1 - kept) : 0;
        if (own.factor > 1) own.skills.forEach((id) => entry.skills.add(`${winner}:${id}`));
        if (seats[loser].hand.blood) entry.skills.add(`${loser}:BLOOD_BATTLE`);
        if (seats[loser].hand.defense) entry.skills.add(`${loser}:DEFENSE`);
      });
    }
    // Folding does not get anybody out of a Blood Battle they started themselves.
    folded.filter((at) => seats[at].hand.blood).forEach((at) => winners.forEach((winner) => {
      const entry = debt(at, winner);
      entry.owed += stake / winners.length;
      entry.skills.add(`${at}:BLOOD_BATTLE`);
    }));
  });
  // Money that comes back goes first: a defended player may owe somebody else.
  const list = [...debts.values()].sort((a, b) => a.owed - b.owed);
  list.forEach(({ from, to, owed, skills }) => {
    if (!skills.size || !owed) return;
    const amount = owed > 0 ? move(from, to, owed) : move(to, from, -owed);
    const [payer, taker] = owed > 0 ? [from, to] : [to, from];
    if (!amount) return;
    const named = [...skills].map((entry) => { const [at, id] = entry.split(":"); return { seat: Number(at), id }; });
    named.forEach((entry) => showSkill(seats[entry.seat], entry.id));
    lines.push({ kind: "transfer", from: payer, to: taker, amount, back: owed < 0, skills: named });
  });

  if (magic.bounty) lines.push(...settleBounty(table, { layers, showdown, scores, move }));
  if (showdown) {
    magic.nullShown = true;
    magic.nullBoard.forEach((index) => lines.push({ kind: "null_board", index, card: table.board[index].code }));
    seats.forEach((seat, at) => {
      if (scores.has(at) && seat.hand.nullHole >= 0) lines.push({ kind: "null_hole", seat: at, card: seat.cards[seat.hand.nullHole].code });
    });
  }

  seats.forEach((seat, at) => {
    if (seat.status === "out") return;
    const { hand } = seat;
    const won = wonPot.has(at);
    if (hand.breath) gainEnergy(seat, SKILL_RULES.BREATH_BACK, "DEEP_BREATH");
    if (won && hand.desperate) gainEnergy(seat, SKILL_RULES.DESPERATE_ENERGY, "DESPERATION");
    if (hand.sideBet && wonPot.has(hand.sideBet.seat)) gainEnergy(seat, hand.sideBet.reward, "SIDE_BET");
    if (hand.retreated) return;
    if (won) gainEnergy(seat, SKILL_RULES.ENERGY_WIN, "hand");
    else gainEnergy(seat, scores.has(at) && showdown ? SKILL_RULES.ENERGY_SHOWDOWN_LOSS : SKILL_RULES.ENERGY_FOLD, "hand");
  });
  // Published once everything is settled, and not touched again until the next hand is over.
  seats.forEach((seat) => { seat.shownEnergy = seat.energy; });
  return lines;
}

/** The main pot decides whether the marked player won or lost. */
function settleBounty(table, { layers, showdown, scores, move }) {
  const { by, target } = table.magic.bounty;
  if (!showdown || !scores.has(target) || !layers.length) return [{ kind: "bounty_void", by, target }];
  const [{ winners }] = layers;
  if (winners.includes(target)) {
    return [{ kind: "bounty_lost", by, target, amount: move(by, target, SKILL_RULES.BOUNTY_FEE_BLINDS * table.bigBlind) }];
  }
  const share = (SKILL_RULES.BOUNTY_BLINDS * table.bigBlind) / winners.length;
  const paid = winners.map((seat) => ({ seat, amount: move(target, seat, share) }));
  gainEnergy(table.seats[by], SKILL_RULES.BOUNTY_ENERGY, "BOUNTY");
  return [{ kind: "bounty_won", by, target, paid }];
}

// —— What the page is told ——

/** Marks on a seat for the rest of the hand. Secret ones are only listed for their owner. */
function marksOf(table, index, mine) {
  const { hand } = table.seats[index];
  const { magic } = table;
  return [
    hand.blood && "BLOOD_BATTLE",
    hand.desperate && "DESPERATION",
    magic.lastAct === index && "LAST_ACT",
    magic.bounty?.target === index && "BOUNTY",
    mine && hand.breath && "DEEP_BREATH",
    mine && hand.defense && "DEFENSE",
    mine && hand.retreat && !hand.retreated && "RETREAT",
    mine && hand.sideBet && "SIDE_BET",
    mine && hand.guard === "active" && "TOP_SECRET",
  ].filter(Boolean);
}

function viewOf(table, index) {
  const seat = table.seats[index];
  const { magic } = table;
  const notes = seat.hand.notes;
  return {
    energy: seat.energy,
    cap: SKILL_RULES.ENERGY_CAP,
    skills: options(table, index),
    guard: holding(seat, "TOP_SECRET") ? seat.hand.guard : null,
    big: magic.big,
    gains: table.phase === "hand_end" ? seat.hand.gains : [],
    sideBet: seat.hand.sideBet,
    bounty: magic.bounty,
    board: Object.entries(notes.board).map(([at, card]) => ({ index: Number(at), card })),
    nullBoard: magic.nullShown ? magic.nullBoard : notes.nullBoard,
    reads: notes.reads,
  };
}

/** The same for somebody in a spectator seat: nothing of their own. `all`: also what is still secret about the board. */
function watchView(table, all) {
  const { magic } = table;
  return {
    energy: 0,
    cap: SKILL_RULES.ENERGY_CAP,
    skills: [],
    guard: null,
    big: magic.big,
    gains: [],
    sideBet: null,
    bounty: magic.bounty,
    board: [],
    nullBoard: all || magic.nullShown ? magic.nullBoard : [],
    reads: [],
  };
}

const openTile = (id) => ({ id, cost: TABLE_SKILLS[id].cost, holeCost: TABLE_SKILLS[id].holeCost, passive: TABLE_SKILLS[id].passive, big: false, left: null, usable: false, why: null });

/** What `viewer` may know about the skills of seat `index`. `all`: a player who is out and watching, or a spectator (-1). */
function seatViewOf(table, index, viewer, all) {
  const seat = table.seats[index];
  const mine = index === viewer;
  const known = [...new Set([...seat.hand.shown, ...(table.seats[viewer]?.hand.notes.holes[index] || [])])];
  return {
    count: table.phase === "draft" || table.phase === "hand_end" ? seat.skills.length : table.magic.counts[index],
    marks: marksOf(table, index, mine || all),
    peek: seat.status === "out" ? [] : known,
    energy: mine || all ? seat.energy : seat.shownEnergy,
    known: seat.openSkills,
    ...(all ? { skills: seat.skills.map((held) => held.id) } : {}),
    // The spectators also see the tiles, the energy just gained and a side bet, as its owner does.
    ...(viewer < 0 && all ? { held: options(table, index), gains: table.phase === "hand_end" ? seat.hand.gains : [], sideBet: seat.hand.sideBet } : {}),
    // In a secret match those are only the skills everybody knows of.
    ...(viewer < 0 && !all ? { held: seat.openSkills.map((id) => openTile(id)), gains: [], sideBet: null } : {}),
  };
}

module.exports = {
  startMatch, startHand, clearHand, options, obstacle, use, lowerGuard, retreat, settle, viewOf, watchView, seatViewOf,
  playingCards, scoreOf, bestHand, comingCards, spareCards, boardCard, holding, gainEnergy,
};
