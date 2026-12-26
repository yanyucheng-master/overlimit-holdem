"use strict";

const crypto = require("crypto");
const { createShuffledDeck } = require("../../utils/deck");
const { GAME_MODE } = require("../gameModes");
const { createDeckCommitment } = require("../deckCommitment");
const { pickBestFive } = require("../handEvaluator");
const { STYLES, decideLocally } = require("../bots/cardAwareBot");
const betting = require("./betting");
const { scoreCards } = require("./fastEval");
const { generateTableOverdrive } = require("./overdriveTable");
const { TABLE_CONFIG, TABLE_TIMING, blindsForHand } = require("./tableConfig");

const NEXT_STREET = Object.freeze({ pre_flop: "flop", flop: "turn", turn: "river" });
const BETTING_PHASES = new Set(["pre_flop", "flop", "turn", "river"]);
const BOT_STYLES = ["steady", "careful", "bold", "loose", "tricky"];
const TIMEOUTS_BEFORE_AWAY = 2;

const isHuman = (seat) => seat.kind === "human" && !seat.left;
const isOnline = (seat) => isHuman(seat) && Boolean(seat.socketId);

/**
 * Runs a multiplayer table: deals, turns, timers, settlement and elimination. The server is
 * the only judge; a player still in the match is never sent another live hand.
 */
class TableEngine {
  constructor({
    io, tables, logger, ai = null, timing = {}, deckFactory = createShuffledDeck,
    overdriveDeal = generateTableOverdrive, random = Math.random,
  }) {
    this.io = io;
    this.tables = tables;
    this.logger = logger;
    this.ai = ai;
    this.timing = { ...TABLE_TIMING, ...timing };
    this.deckFactory = deckFactory;
    this.overdriveDeal = overdriveDeal;
    this.random = random;
  }

  // —— Sending ——

  sendState(table, event = null) {
    table.stateSeq += 1;
    table.seats.forEach((seat) => {
      if (isOnline(seat)) this.io.to(seat.socketId).emit("table:state", this.snapshot(table, seat, event));
    });
  }

  sendTo(seat, name, payload) {
    if (seat.socketId) this.io.to(seat.socketId).emit(name, payload);
  }

  sendToAll(table, name, payload) {
    table.seats.filter(isOnline).forEach((seat) => this.sendTo(seat, name, { roomId: table.roomId, ...payload }));
  }

  snapshot(table, viewer, event = null) {
    const inHand = !["waiting", "game_over"].includes(table.phase);
    const you = table.seats.indexOf(viewer);
    const { turn } = table;
    return {
      roomId: table.roomId,
      seq: table.stateSeq,
      serverNow: Date.now(),
      event,
      gameMode: table.gameMode,
      phase: table.phase,
      maxSeats: table.maxSeats,
      hasPassword: Boolean(table.password),
      openHands: table.openHands,
      watching: inHand && this.seesAllHands(table, viewer),
      skip: this.skipState(table, viewer),
      hostId: table.hostId,
      aiModels: this.ai?.models || [],
      you,
      handNo: table.handNo,
      handId: table.handId,
      blinds: table.blinds && {
        ...table.blinds,
        handsLeft: TABLE_CONFIG.HANDS_PER_LEVEL - ((table.handNo - 1) % TABLE_CONFIG.HANDS_PER_LEVEL) - 1,
        next: blindsForHand(table.handNo + TABLE_CONFIG.HANDS_PER_LEVEL),
      },
      button: table.buttonIndex,
      smallBlind: table.smallBlindIndex,
      bigBlind: table.bigBlindIndex,
      board: table.board,
      pot: betting.potTotal(table),
      pots: inHand ? betting.buildPots(table) : [],
      currentBet: table.currentBet,
      revealed: table.revealed,
      paused: table.paused,
      commitment: table.commitment,
      turn: turn && {
        seat: turn.index,
        id: turn.id,
        startedAt: turn.startedAt,
        deadline: turn.deadline,
        legal: turn.index === you ? betting.legalActions(table, you) : null,
      },
      result: table.result,
      hint: inHand && viewer.cards.length ? this.handHint(viewer.cards, table.board) : null,
      seats: table.seats.map((seat, index) => ({
        playerId: seat.playerId,
        name: seat.name,
        kind: seat.kind,
        model: seat.model,
        naming: seat.naming,
        botNo: seat.botNo,
        aiLive: seat.kind === "ai" ? seat.aiLive !== false : null,
        takenOver: seat.takenOver,
        online: seat.kind !== "human" || Boolean(seat.socketId),
        away: seat.away,
        left: seat.left,
        chips: seat.chips,
        place: seat.place,
        status: seat.status,
        streetBet: seat.streetBet,
        totalBet: seat.totalBet,
        lastAction: seat.lastAction,
        hasCards: seat.cards.length > 0,
        cards: this.cardsFor(table, seat, viewer),
      })),
    };
  }

  /**
   * A hand is shown to its owner, and to everyone once it is tabled. Folded hands are only ever
   * shown to players who are out.
   */
  cardsFor(table, seat, viewer) {
    if (seat === viewer || (table.revealed && betting.isLive(seat)) || this.seesAllHands(table, viewer)) return seat.cards;
    return [];
  }

  /**
   * "out" starts with the hand after the one that beat them. Zero chips would not do as a test:
   * a player who is all in has none either. While other people still play, the host decides.
   */
  seesAllHands(table, viewer) {
    return viewer.status === "out" && (table.openHands || !this.peopleLeft(table));
  }

  /** Somebody human can still win this. A lost connection does not count as gone: they may return. */
  peopleLeft(table) {
    return table.seats.some((seat) => isHuman(seat) && !seat.place);
  }

  handHint(cards, board) {
    if (board.length < 3) {
      return cards[0].value === cards[1].value ? { handName: "口袋对子", category: 2 } : { handName: "未成牌", category: 0 };
    }
    const { handName, category, bestFive } = pickBestFive([...cards, ...board]);
    return { handName, category, bestFive: bestFive.map((card) => card.code) };
  }

  // —— Timers ——

  later(table, ms, run) {
    clearTimeout(table.timer);
    table.timer = setTimeout(() => {
      table.timer = null;
      try {
        run();
      } catch (error) {
        this.closeBroken(table, error);
      }
    }, ms);
    table.timer.unref?.();
  }

  closeBroken(table, error) {
    this.logger.error("TABLE", "多人牌桌异常，已关闭", { roomId: table.roomId, handNo: table.handNo, error: error?.stack || String(error) });
    this.sendToAll(table, "table:closed", { reason: "error" });
    this.tables.destroy(table);
  }

  // —— Watching ——

  /** Only bots and AI players are left, and everyone who is still here asked to skip to the end. */
  isSkipping(table) {
    const watchers = table.seats.filter(isOnline);
    return watchers.length > 0 && !this.peopleLeft(table) && watchers.every((seat) => seat.skip);
  }

  /** What the skip button needs to know, or null while there is nothing to skip. */
  skipState(table, viewer) {
    if (["waiting", "game_over"].includes(table.phase) || viewer.status !== "out" || this.peopleLeft(table)) return null;
    const watchers = table.seats.filter(isOnline);
    return { mine: viewer.skip, votes: watchers.filter((seat) => seat.skip).length, needed: watchers.length, on: this.isSkipping(table) };
  }

  setSkip(table, seat, on) {
    if (!this.skipState(table, seat)) return { ok: false, error: "illegal" };
    seat.skip = on;
    this.sendState(table);
    this.hurryAlong(table);
    return { ok: true };
  }

  /** Skipping has just begun: do not sit out the wait that is already running. */
  hurryAlong(table) {
    if (!this.isSkipping(table) || table.paused) return;
    if (table.turn) this.armTurn(table);
    else if (table.phase === "hand_end") this.later(table, this.timing.SKIP_RESULT_MS, () => this.beginHand(table));
  }

  /** How long one step takes: the usual time, or hardly any while skipping. */
  step(table, ms) {
    return this.isSkipping(table) ? Math.min(ms, this.timing.SKIP_STEP_MS) : ms;
  }

  // —— Match flow ——

  start(table, playerId) {
    if (table.phase !== "waiting") return { ok: false, error: "started" };
    if (table.hostId !== playerId) return { ok: false, error: "not_host" };
    if (table.seats.length < TABLE_CONFIG.MIN_SEATS) return { ok: false, error: "need_players" };
    if (table.seats.some((seat) => isHuman(seat) && !seat.socketId)) return { ok: false, error: "offline_player" };
    table.seats.forEach((seat) => {
      seat.chips = TABLE_CONFIG.STARTING_STACK;
      seat.place = 0;
      seat.skip = false;
      seat.style = STYLES[seat.character?.style] || STYLES[BOT_STYLES[Math.floor(this.random() * BOT_STYLES.length)]];
    });
    table.startSeats = table.seats.length;
    table.bigBlindIndex = Math.floor(this.random() * table.seats.length);
    this.beginHand(table);
    return { ok: true };
  }

  beginHand(table) {
    const alive = table.seats.filter((seat) => seat.chips > 0);
    if (alive.length < 2) {
      this.gameOver(table);
      return;
    }
    if (!table.seats.some(isOnline)) {
      table.paused = true;
      return;
    }
    table.paused = false;
    table.handNo += 1;
    const before = table.blinds;
    table.blinds = blindsForHand(table.handNo);
    table.bigBlind = table.blinds.big;
    table.phase = "pre_flop";
    table.board = [];
    table.revealed = false;
    table.result = null;
    table.actionLog = [];
    table.seats.forEach((seat) => {
      seat.cards = [];
      seat.status = seat.chips > 0 ? "active" : "out";
      seat.totalBet = 0;
      seat.raises = 0;
      seat.lastAction = null;
      seat.handStartChips = seat.chips;
    });
    betting.startStreet(table);
    this.moveBlinds(table);
    this.deal(table);

    const { small, big } = table.blinds;
    betting.postBlind(table, table.smallBlindIndex, small);
    betting.postBlind(table, table.bigBlindIndex, big);
    table.currentBet = big;
    table.lastRaise = big;
    this.logger.info("TABLE", "新一手", { roomId: table.roomId, handNo: table.handNo, players: alive.length });
    this.sendState(table, { type: "hand", levelUp: Boolean(before && before.level !== table.blinds.level) });
    this.later(table, this.step(table, this.timing.DEAL_MS), () => this.advance(table, table.bigBlindIndex));
  }

  /** The big blind always moves on to the next player with chips, so nobody posts it twice in a row. */
  moveBlinds(table) {
    const inHand = (seat) => seat.status !== "out";
    const before = (from) => {
      const count = table.seats.length;
      for (let step = 1; step < count; step += 1) {
        const index = (from - step + count) % count;
        if (inHand(table.seats[index])) return index;
      }
      return from;
    };
    table.bigBlindIndex = betting.nextSeat(table, table.bigBlindIndex, inHand);
    table.smallBlindIndex = before(table.bigBlindIndex);
    const headsUp = table.seats.filter(inHand).length === 2;
    table.buttonIndex = headsUp ? table.smallBlindIndex : before(table.smallBlindIndex);
  }

  deal(table) {
    const order = [];
    let index = table.buttonIndex;
    do {
      index = betting.nextSeat(table, index, (seat) => seat.status !== "out");
      order.push(index);
    } while (index !== table.buttonIndex);

    let deal = null;
    if (table.gameMode === GAME_MODE.OVERDRIVE) deal = this.overdriveDeal({ dealOrder: order });
    table.deck = deal ? deal.deck : this.deckFactory();
    table.handId = crypto.randomUUID();
    // The full deck is only published after the match: it also names the folded hands.
    const record = createDeckCommitment({ handId: table.handId, mode: table.gameMode, deck: table.deck });
    table.commitment = record.commitment;
    table.commitments.push({
      handNo: table.handNo,
      handId: record.handId,
      mode: record.mode,
      skillMode: record.skillMode,
      commitment: record.commitment,
      nonce: record.nonce,
      deck: record.serializedDeck,
    });
    for (let round = 0; round < 2; round += 1) order.forEach((at) => table.seats[at].cards.push(table.deck.pop()));
  }

  /** Decides what happens next after `from` has acted or cards were dealt. */
  advance(table, from) {
    if (betting.liveSeats(table).length < 2) {
      this.settle(table, "fold");
      return;
    }
    const next = betting.nextToAct(table, from);
    if (next >= 0) {
      this.setTurn(table, next);
      return;
    }
    table.turn = null;
    const bettingOver = table.seats.filter((seat) => seat.status === "active").length < 2;
    if (bettingOver && !table.revealed && table.phase !== "river") {
      // Everyone left is all in (or alone against all-ins): hands go face up, the board runs out.
      betting.returnUncalled(table);
      table.revealed = true;
      this.sendState(table, { type: "runout" });
      this.later(table, this.step(table, this.timing.RUNOUT_START_MS), () => this.nextStreet(table));
      return;
    }
    const wait = this.step(table, table.revealed ? this.timing.RUNOUT_STREET_MS : this.timing.STREET_MS);
    this.sendState(table);
    this.later(table, wait, () => (table.phase === "river" ? this.settle(table, "showdown") : this.nextStreet(table)));
  }

  nextStreet(table) {
    table.phase = NEXT_STREET[table.phase];
    betting.startStreet(table);
    table.seats.forEach((seat) => { if (seat.status === "active") seat.lastAction = null; });
    table.deck.pop();
    const count = table.phase === "flop" ? 3 : 1;
    for (let i = 0; i < count; i += 1) table.board.push(table.deck.pop());
    this.sendState(table, { type: "street", phase: table.phase });
    this.advance(table, table.buttonIndex);
  }

  settle(table, reason) {
    clearTimeout(table.timer);
    table.turn = null;
    const showdown = reason === "showdown";
    const refund = betting.returnUncalled(table);
    if (showdown) table.revealed = true;
    const pot = betting.potTotal(table);
    const hands = showdown ? table.seats.flatMap((seat, index) => {
      if (!betting.isLive(seat)) return [];
      const { handName, category, bestFive } = pickBestFive([...seat.cards, ...table.board]);
      return [{ seat: index, handName, category, bestFive: bestFive.map((card) => card.code) }];
    }) : [];
    const pots = betting.payPots(table, (index) => scoreCards([...table.seats[index].cards, ...table.board]));
    table.result = {
      handNo: table.handNo,
      handId: table.handId,
      reason,
      pot,
      refund: refund && { seat: refund.index, amount: refund.amount },
      pots: pots.map(({ amount, eligible, winners }) => ({
        amount, eligible, winners: winners.map((winner) => ({ seat: winner.index, amount: winner.amount })),
      })),
      board: [...table.board],
      hands,
      net: table.seats.map((seat) => seat.chips - seat.handStartChips),
      out: [],
    };
    this.assertChips(table);
    table.phase = "hand_end";
    this.markEliminated(table);
    table.results.push({ ...table.result, names: table.seats.map((seat) => seat.name) });
    if (table.results.length > 60) table.results.shift();
    this.sendState(table, { type: "result" });

    let wait = showdown ? this.timing.SHOWDOWN_RESULT_MS : this.timing.FOLD_RESULT_MS;
    if (this.isSkipping(table)) wait = Math.min(wait, this.timing.SKIP_RESULT_MS);
    this.later(table, wait, () => this.beginHand(table));
  }

  assertChips(table) {
    const total = table.seats.reduce((sum, seat) => sum + seat.chips, 0);
    if (total !== table.startSeats * TABLE_CONFIG.STARTING_STACK) throw new Error(`chips do not add up: ${total}`);
  }

  /** Several players can bust in one hand; whoever started it with more chips finishes higher. */
  markEliminated(table) {
    const busted = table.seats.filter((seat) => seat.chips === 0 && !seat.place)
      .sort((a, b) => b.handStartChips - a.handStartChips);
    const alive = table.seats.filter((seat) => seat.chips > 0).length;
    busted.forEach((seat, at) => {
      const tied = busted.findIndex((other) => other.handStartChips === seat.handStartChips);
      seat.place = alive + 1 + (tied < at ? tied : at);
      table.result.out.push(table.seats.indexOf(seat));
    });
  }

  gameOver(table) {
    clearTimeout(table.timer);
    table.timer = null;
    table.phase = "game_over";
    table.turn = null;
    table.revealed = false;
    table.seats.forEach((seat) => {
      if (seat.chips > 0) seat.place = 1;
      seat.cards = [];
    });
    this.logger.info("TABLE", "多人对局结束", { roomId: table.roomId, hands: table.handNo });
    this.sendState(table, { type: "game_over" });
    this.sendToAll(table, "table:decks", { decks: table.commitments });
  }

  /** Back to the waiting room with the same people, bots included. */
  playAgain(table, playerId) {
    if (table.phase !== "game_over") return { ok: false, error: "not_over" };
    if (table.hostId !== playerId) return { ok: false, error: "not_host" };
    table.seats.filter((seat) => seat.left || seat.takenOver || (isHuman(seat) && !seat.socketId))
      .forEach((seat) => this.tables.removeSeat(table, seat));
    table.seats.forEach((seat) => {
      Object.assign(seat, {
        chips: TABLE_CONFIG.STARTING_STACK, place: 0, cards: [], status: "active", streetBet: 0, totalBet: 0,
        lastAction: null, away: false, timeouts: 0, aiLive: null, skip: false,
      });
    });
    Object.assign(table, {
      phase: "waiting", handNo: 0, handId: null, blinds: null, board: [], result: null, results: [],
      commitment: null, commitments: [], buttonIndex: -1, smallBlindIndex: -1, bigBlindIndex: -1, currentBet: 0,
    });
    this.sendState(table, { type: "waiting" });
    return { ok: true };
  }

  // —— Turns ——

  turnLength(table, seat) {
    if (seat.kind === "ai") return (this.ai?.timeoutOf(seat.model?.id) || 0) + 2_000;
    if (seat.kind === "bot") return this.timing.BOT_THINK_MS;
    if (!seat.socketId) return seat.offlineTurns > 0 ? this.timing.ABSENT_TURN_MS : this.timing.OFFLINE_FIRST_TURN_MS;
    return seat.away ? this.timing.ABSENT_TURN_MS : this.timing.ACTION_MS;
  }

  setTurn(table, index) {
    const seat = table.seats[index];
    table.turnSeq += 1;
    const now = Date.now();
    const id = `${table.handId}:${table.turnSeq}`;
    table.turn = { index, id, startedAt: now, deadline: now + this.turnLength(table, seat) };
    this.sendState(table, { type: "turn" });
    this.armTurn(table);
  }

  armTurn(table) {
    const { turn } = table;
    const seat = table.seats[turn.index];
    if (seat.kind === "human") {
      this.later(table, Math.max(0, turn.deadline - Date.now()), () => this.turnTimedOut(table, turn.id));
      return;
    }
    this.later(table, this.botThinkMs(table), () => {
      if (seat.kind === "ai" && this.ai) this.askAi(table, seat, turn.id);
      else this.playBotTurn(table, turn.id, decideLocally(this.viewFor(table, turn.index), { style: seat.style, random: this.random }));
    });
  }

  botThinkMs(table) {
    return this.step(table, Math.round(this.timing.BOT_THINK_MS * (0.7 + this.random() * 0.6)));
  }

  turnTimedOut(table, turnId) {
    if (table.turn?.id !== turnId) return;
    const { index } = table.turn;
    const seat = table.seats[index];
    if (!seat.socketId) seat.offlineTurns += 1;
    else if (!seat.away) {
      seat.timeouts += 1;
      seat.away = seat.timeouts >= TIMEOUTS_BEFORE_AWAY;
    }
    const { actions } = betting.legalActions(table, index);
    this.perform(table, index, actions.includes("check") ? "check" : "fold");
  }

  async askAi(table, seat, turnId) {
    try {
      const view = this.viewFor(table, table.turn.index);
      // The API is only for tables where somebody is here to play or watch.
      const decision = await this.ai.decide(view, {
        model: seat.model?.id, character: seat.character, locale: table.locale, live: table.seats.some(isOnline) && !this.isSkipping(table),
      });
      if (table.turn?.id !== turnId) return;
      seat.aiLive = decision.source === "ai";
      if (decision.say) this.sendToAll(table, "table:say", { playerId: seat.playerId, text: decision.say });
      this.playBotTurn(table, turnId, decision);
    } catch (error) {
      this.closeBroken(table, error);
    }
  }

  /** Shows an AI player's own nickname as soon as the model has come up with one. */
  async nameAi(table, seat) {
    const others = () => table.seats.filter((other) => other !== seat).map((other) => other.name);
    seat.naming = true;
    this.sendState(table);
    const character = await this.ai.character(seat.model.id, table.locale, others);
    seat.naming = false;
    if (character) {
      seat.character = character;
      seat.name = character.name;
    } // Without a nickname it plays under the model's own name.
    if (table.seats.includes(seat) && this.tables.get(table.roomId) === table) this.sendState(table);
  }

  playBotTurn(table, turnId, decision) {
    if (table.turn?.id !== turnId) return;
    const { index } = table.turn;
    if (this.perform(table, index, decision.action, decision.amount).ok) return;
    const { actions } = betting.legalActions(table, index);
    this.perform(table, index, actions.includes("check") ? "check" : "fold");
  }

  /** Exactly what this seat may know, for the local bot and the AI player. */
  viewFor(table, index) {
    const seat = table.seats[index];
    const live = table.seats.map((other, at) => ({ other, at })).filter(({ other, at }) => at !== index && betting.isLive(other));
    return {
      seat: index,
      hole: seat.cards,
      board: table.board,
      street: table.phase,
      overdrive: table.gameMode === GAME_MODE.OVERDRIVE,
      legal: betting.legalActions(table, index),
      pot: betting.potTotal(table),
      currentBet: table.currentBet,
      streetBet: seat.streetBet,
      chips: seat.chips,
      bigBlind: table.bigBlind,
      button: table.buttonIndex,
      handNo: table.handNo,
      opponents: live.map(({ other, at }) => ({
        seat: at, chips: other.chips, streetBet: other.streetBet, totalBet: other.totalBet, raises: other.raises, allIn: other.status === "allin",
      })),
      log: table.actionLog,
    };
  }

  perform(table, index, action, amount) {
    const seat = table.seats[index];
    const opens = table.currentBet === 0;
    const done = betting.applyAction(table, index, action, amount);
    if (!done.ok) return done;
    clearTimeout(table.timer);
    table.turn = null;
    if (done.raised) seat.raises += 1;
    // An all-in that only calls still reads "call" in the log, so nobody mistakes it for a raise.
    // The first chips of a street are a bet, not a raise.
    seat.lastAction = { action: done.action === "raise" && opens ? "bet" : done.action, to: done.to, paid: done.paid };
    table.actionLog.push({ street: table.phase, seat: index, action: done.action, raised: done.raised, to: done.to });
    this.sendState(table, { type: "action", seat: index, action: done.action, raised: done.raised, paid: done.paid, to: done.to });
    this.advance(table, index);
    return done;
  }

  handleAction(table, seat, { action, amount, turnId }) {
    const index = table.seats.indexOf(seat);
    if (!table.turn || table.turn.index !== index) return { ok: false, error: "not_turn" };
    if (table.turn.id !== turnId) return { ok: false, error: "stale" };
    let done;
    try {
      done = this.perform(table, index, action, amount);
    } catch (error) {
      this.closeBroken(table, error);
      return { ok: false, error: "broken" };
    }
    if (done.ok) {
      seat.timeouts = 0;
      seat.away = false;
    }
    return done;
  }

  comeBack(table, seat) {
    if (!seat.away) return;
    seat.away = false;
    seat.timeouts = 0;
    this.refreshTurn(table, seat);
    this.sendState(table);
  }

  /** The player on turn just came back or dropped out: give that turn the right amount of time. */
  refreshTurn(table, seat) {
    const { turn } = table;
    if (!turn || table.seats[turn.index] !== seat) return;
    const now = Date.now();
    if (seat.kind !== "human" || !seat.socketId) turn.deadline = Math.min(turn.deadline, now + this.turnLength(table, seat));
    else turn.deadline = Math.max(turn.deadline, now + this.timing.OFFLINE_FIRST_TURN_MS);
    this.armTurn(table);
  }

  // —— People coming and going ——

  disconnect(table, seat) {
    seat.socketId = null;
    seat.offlineTurns = 0;
    const ttl = table.phase === "waiting" ? this.timing.WAITING_RECONNECT_TTL_MS : this.timing.RECONNECT_TTL_MS;
    this.tables.clearDisconnectTimer(seat);
    seat.disconnectTimer = setTimeout(() => {
      seat.disconnectTimer = null;
      if (!seat.socketId && this.tables.get(table.roomId) === table) this.leave(table, seat);
    }, ttl);
    seat.disconnectTimer.unref?.();
    this.refreshTurn(table, seat);
    this.sendState(table);
  }

  reconnect(table, seat, socketId) {
    this.tables.clearDisconnectTimer(seat);
    seat.socketId = socketId;
    seat.offlineTurns = 0;
    seat.away = false;
    seat.timeouts = 0;
    this.refreshTurn(table, seat);
    if (table.paused) this.beginHand(table);
    else this.sendState(table);
    if (table.phase === "game_over") this.sendTo(seat, "table:decks", { roomId: table.roomId, decks: table.commitments });
  }

  leave(table, seat) {
    seat.socketId = null;
    this.tables.clearDisconnectTimer(seat);
    if (table.phase === "waiting") {
      this.tables.removeSeat(table, seat);
    } else {
      seat.left = true;
      seat.away = false;
      seat.token = null;
      if (table.phase !== "game_over" && seat.chips + seat.totalBet > 0) {
        // A bot plays the seat on, so the others still have a full table.
        seat.kind = "bot";
        seat.takenOver = true;
      }
      this.tables.updateHost(table);
    }
    if (!this.tables.humans(table).length) {
      this.tables.destroy(table);
      return;
    }
    this.refreshTurn(table, seat);
    this.sendState(table);
    // The one who left may have been the only one not skipping.
    this.hurryAlong(table);
  }
}

module.exports = { TableEngine, BETTING_PHASES };
