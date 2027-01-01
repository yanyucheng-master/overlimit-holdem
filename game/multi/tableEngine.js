"use strict";

const crypto = require("crypto");
const { createShuffledDeck } = require("../../utils/deck");
const { GAME_MODE } = require("../gameModes");
const { allInShow } = require("../allInFx");
const { createDeckCommitment } = require("../deckCommitment");
const { pickBestFive } = require("../handEvaluator");
const { STYLES, decideLocally } = require("../bots/cardAwareBot");
const { GalleryDesk } = require("../gallery");
const betting = require("./betting");
const { scoreCards } = require("./fastEval");
const { generateTableOverdrive } = require("./overdriveTable");
const { TABLE_CONFIG, TABLE_TIMING, blindsForHand } = require("./tableConfig");
const { TABLE_SKILLS, draftSlot, isDraftHand } = require("./skills/catalog");
const drafts = require("./skills/draft");
const skills = require("./skills/rules");
const skillBot = require("./skills/bot");
const { SKILL_MODE } = require("../skillModes");

const NEXT_STREET = Object.freeze({ pre_flop: "flop", flop: "turn", turn: "river" });
const BETTING_PHASES = new Set(["pre_flop", "flop", "turn", "river"]);
const BOT_STYLES = ["steady", "careful", "bold", "loose", "tricky"];
const TIMEOUTS_BEFORE_AWAY = 2;

/** What the page says about a skill apart from its text, so that the numbers are written down once. */
const SKILL_INFO = Object.fromEntries(Object.values(TABLE_SKILLS).map(({ id, passive, big, once, rest }) => [id, { passive, big, once, rest }]));

const isHuman = (seat) => seat.kind === "human" && !seat.left;
const isOnline = (seat) => isHuman(seat) && Boolean(seat.socketId);
const isWatcher = (viewer) => viewer.kind === "watcher";

/**
 * Runs a multiplayer table: deals, turns, timers, settlement and elimination. The server is
 * the only judge; a player still in the match is never sent another live hand. The spectator
 * seats (gallery.js) see everything, and what is said there stays there.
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
    this.desk = new GalleryDesk({
      io,
      logger,
      ttl: (table) => this.reconnectTtl(table),
      changed: (table) => { this.tables.updateHost(table); this.sendState(table); },
      returned: (table) => (table.paused ? this.beginHand(table) : this.sendState(table)),
      left: (table) => this.afterLeaving(table),
    });
  }

  // —— Sending ——

  /** Everybody whose page is open here, in a seat or beside the table. */
  audience(table) {
    return [...table.seats.filter(isOnline), ...table.gallery.online];
  }

  sendState(table, event = null) {
    table.stateSeq += 1;
    this.audience(table).forEach((viewer) => {
      this.io.to(viewer.socketId).emit("table:state", this.snapshot(table, viewer, event));
    });
  }

  /** Something only this seat may know about, and the spectator seats. The others get no message at all, not even an empty one. */
  sendPrivately(table, seat, event) {
    if (isOnline(seat)) this.io.to(seat.socketId).emit("table:state", this.snapshot(table, seat, event));
    if (table.gallery.secret) return;
    table.gallery.online.forEach((watcher) => this.io.to(watcher.socketId).emit("table:state", this.snapshot(table, watcher, event)));
  }

  sendTo(seat, name, payload) {
    if (seat.socketId) this.io.to(seat.socketId).emit(name, payload);
  }

  sendToAll(table, name, payload) {
    this.audience(table).forEach((viewer) => this.sendTo(viewer, name, { roomId: table.roomId, ...payload }));
  }

  // —— The chat of the spectators ——

  /** The spectator seats, and players who are out and see every hand. Nobody who can still act on what is said. */
  canChat(table, viewer) {
    // In a secret match there is nothing to give away, so everybody who is out may join in.
    return isWatcher(viewer) || this.seesAllHands(table, viewer) || (table.gallery.secret && viewer.status === "out");
  }

  readers(table) {
    return this.audience(table).filter((viewer) => this.canChat(table, viewer));
  }

  say(table, viewer, text) {
    if (!this.canChat(table, viewer)) return { ok: false, error: "illegal" };
    this.desk.write(table, { kind: "say", playerId: viewer.playerId, name: viewer.name, text }, this.readers(table));
    return { ok: true };
  }

  /**
   * What a skill did, told as it happens. The names go along: seats can change hands later.
   * `open`: the whole table knows it anyway. Nothing else is told in a secret match.
   */
  report(table, line, open = false) {
    if (table.gallery.secret && !open) return;
    this.desk.write(table, { handNo: table.handNo, names: table.seats.map((seat) => seat.name), bots: table.seats.map((seat) => (seat.kind === "bot" ? seat.botNo : 0)), ...line }, this.readers(table));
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
      skillsOn: table.skillsOn,
      draft: this.draftState(table, viewer),
      entry: this.entryState(table, you),
      magic: table.skillsOn && inHand ? skills.viewOf(table, you, you < 0 && !table.gallery.secret) : null,
      ...(table.skillsOn && inHand ? { skillInfo: SKILL_INFO } : {}),
      watching: inHand && this.seesAllHands(table, viewer),
      skip: this.skipState(table, viewer),
      gallery: table.gallery.view(),
      chat: this.canChat(table, viewer),
      hostId: table.hostId,
      aiModels: this.ai?.models || [],
      you,
      handNo: table.handNo,
      handId: table.handId,
      ...(inHand && !table.result && table.allInMusic
        ? { allInMusic: table.allInMusic, allInMusicSeq: table.allInMusicSeq } : {}),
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
      hint: inHand && viewer.cards?.length ? this.handHint(table, viewer) : null,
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
        // In a secret match a hand is named when it has been shown down, not a street earlier.
        ...(you < 0 && inHand && seat.cards.length && (this.seesAllHands(table, viewer) || (table.phase === "hand_end" && table.revealed && betting.isLive(seat)))
          ? { hint: this.handHint(table, seat) } : {}),
        ...(table.skillsOn && inHand ? { magic: skills.seatViewOf(table, index, you, this.seesAllHands(table, viewer)) } : {}),
      })),
    };
  }

  /**
   * A hand is shown to its owner, and to everyone once it is tabled. Folded hands are only ever
   * shown to players who are out and to the spectator seats.
   */
  cardsFor(table, seat, viewer) {
    if (seat === viewer || (table.revealed && betting.isLive(seat)) || this.seesAllHands(table, viewer)) return seat.cards;
    return [];
  }

  /**
   * "out" starts with the hand after the one that beat them. Zero chips would not do as a test:
   * a player who is all in has none either. While other people still play, the host decides.
   * Somebody in a spectator seat has no hand to play and sees everything. A secret match comes
   * before all of that: there nobody does, not even once only bots are left.
   */
  seesAllHands(table, viewer) {
    if (table.gallery.secret) return false;
    if (isWatcher(viewer)) return true;
    return viewer.status === "out" && (table.openHands || !this.peopleLeft(table));
  }

  /** Somebody human can still win this. A lost connection does not count as gone: they may return. */
  peopleLeft(table) {
    return table.seats.some((seat) => isHuman(seat) && !seat.place);
  }

  handHint(table, seat) {
    const { cards } = seat;
    if (table.board.length < 3) {
      return cards[0].value === cards[1].value ? { handName: "口袋对子", category: 2 } : { handName: "未成牌", category: 0 };
    }
    // A card struck out in secret only changes the hint of whoever did it.
    const open = Boolean(table.magic?.nullShown);
    const { handName, category, bestFive } = skills.bestHand(table.skillsOn
      ? skills.playingCards(table, seat, open ? table.magic.nullBoard : seat.hand.notes.nullBoard, open ? seat.hand.nullHole : -1)
      : [...cards, ...table.board]);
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
    const watchers = this.audience(table);
    return watchers.length > 0 && !this.peopleLeft(table) && watchers.every((seat) => seat.skip);
  }

  /** What the skip button needs to know, or null while there is nothing to skip. */
  skipState(table, viewer) {
    if (["waiting", "game_over"].includes(table.phase) || !(isWatcher(viewer) || viewer.status === "out") || this.peopleLeft(table)) return null;
    const watchers = this.audience(table);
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
    else if (table.phase === "draft") this.checkDraft(table);
    else if (table.entry) this.checkEntry(table);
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
    table.gallery.watchers.forEach((watcher) => { watcher.skip = false; });
    table.startSeats = table.seats.length;
    table.bigBlindIndex = Math.floor(this.random() * table.seats.length);
    table.draftedFor = 0;
    if (table.skillsOn) skills.startMatch(table);
    this.beginHand(table);
    return { ok: true };
  }

  // —— Drafting skills ——

  /** Everybody still in picks one of three, all at the same time, before the next hand is dealt. */
  beginDraft(table) {
    const now = Date.now();
    table.phase = "draft";
    table.allInMusic = null;
    table.draftedFor = table.handNo + 1;
    table.draft = { startedAt: now, deadline: now + this.timing.DRAFT_MS, slot: draftSlot(table.gameMode, table.handNo + 1) };
    table.board = [];
    table.result = null;
    table.revealed = false;
    table.currentBet = 0;
    table.seats.forEach((seat) => {
      seat.cards = [];
      seat.status = seat.chips > 0 ? "active" : "out";
      seat.totalBet = 0;
      seat.streetBet = 0;
      seat.lastAction = null;
    });
    skills.clearHand(table);
    drafts.dealOffers(table, this.random);
    table.seats.filter((seat) => seat.offer && seat.kind !== "human").forEach((seat) => this.pickForBot(table, seat));
    this.sendState(table, { type: "draft" });
    this.checkDraft(table);
  }

  pickForBot(table, seat) {
    this.takeOffer(table, seat, skillBot.chooseOffer(seat.offer, this.random));
  }

  /** Everybody sees what everybody holds as soon as the draft is over. */
  takeOffer(table, seat, at) {
    const id = drafts.pick(table, seat, at);
    if (id) this.report(table, { kind: "pick", seat: table.seats.indexOf(seat), skill: id });
    return id;
  }

  draftState(table, viewer) {
    if (table.phase !== "draft") return null;
    return { ...table.draft, offer: viewer.offer || null, waiting: table.seats.filter((seat) => seat.offer).length };
  }

  pickSkill(table, seat, at) {
    if (table.phase !== "draft" || !seat.offer) return { ok: false, error: "not_turn" };
    const id = Number.isInteger(at) ? this.takeOffer(table, seat, at) : null;
    if (!id) return { ok: false, error: "illegal" };
    this.sendState(table, { type: "picked", seat: table.seats.indexOf(seat) });
    this.checkDraft(table);
    return { ok: true };
  }

  /** Ends the draft once nobody is left to wait for. Whoever is not here gets one at random. */
  checkDraft(table) {
    const slow = table.seats.filter((seat) => seat.offer);
    const here = slow.filter((seat) => isOnline(seat) && !seat.away);
    if (!here.length) {
      this.later(table, this.step(table, this.timing.DRAFT_END_MS), () => this.endDraft(table));
    } else {
      this.later(table, Math.max(0, table.draft.deadline - Date.now()), () => this.endDraft(table));
    }
  }

  endDraft(table) {
    table.seats.filter((seat) => seat.offer).forEach((seat) => {
      this.takeOffer(table, seat, Math.floor(this.random() * seat.offer.length));
    });
    table.draft = null;
    this.beginHand(table);
  }

  beginHand(table) {
    const alive = table.seats.filter((seat) => seat.chips > 0);
    if (alive.length < 2) {
      this.gameOver(table);
      return;
    }
    if (!this.audience(table).length) {
      table.paused = true;
      return;
    }
    table.paused = false;
    if (table.skillsOn && table.draftedFor !== table.handNo + 1 && isDraftHand(table.gameMode, table.handNo + 1)) {
      this.beginDraft(table);
      return;
    }
    table.handNo += 1;
    table.allInMusic = null;
    table.allInMusicSeq = 0;
    table.lastFold = -1;
    table.entry = null;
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
    if (table.skillsOn) skills.startHand(table);
    betting.startStreet(table);
    this.moveBlinds(table);
    this.deal(table);

    const { small, big } = table.blinds;
    betting.postBlind(table, table.smallBlindIndex, small);
    betting.postBlind(table, table.bigBlindIndex, big);
    table.currentBet = big;
    table.lastRaise = big;
    this.logger.info("TABLE", "新一手", { roomId: table.roomId, handNo: table.handNo, players: alive.length });
    const calls = table.skillsOn ? skills.alienCalls(table, this.random) : [];
    this.sendState(table, { type: "hand", levelUp: Boolean(before && before.level !== table.blinds.level) });
    if (table.skillsOn) {
      table.seats.forEach((seat, index) => { if (seat.hand.desperate) this.report(table, { kind: "skill", skill: "DESPERATION", seat: index, status: "TRIGGERED" }, true); });
    }
    this.later(table, this.step(table, this.timing.DEAL_MS), () => {
      calls.forEach((call) => this.tellOwner(table, call));
      this.advance(table, table.bigBlindIndex);
    });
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
    const record = createDeckCommitment({
      handId: table.handId, mode: table.gameMode, deck: table.deck, ...(table.skillsOn ? { skillMode: SKILL_MODE.ABYSS } : {}),
    });
    table.commitment = record.commitment;
    table.commitments.push({
      handNo: table.handNo,
      handId: record.handId,
      mode: record.mode,
      skillMode: record.skillMode,
      commitment: record.commitment,
      nonce: record.nonce,
      deck: record.serializedDeck,
      // Cards that skills moved afterwards; the deck above is the one that was dealt from.
      ...(table.skillsOn ? { changes: table.magic.changes } : {}),
    });
    for (let round = 0; round < 2; round += 1) order.forEach((at) => table.seats[at].cards.push(table.deck.pop()));
  }

  /** Decides what happens next after `from` has acted or cards were dealt. */
  advance(table, from) {
    if (betting.liveSeats(table).length < 2) {
      this.settle(table, "fold");
      return;
    }
    // With the hands face up there is nothing left to bet, whoever still has chips.
    const next = table.revealed ? -1 : betting.nextToAct(table, from);
    if (next >= 0) {
      this.setTurn(table, next);
      return;
    }
    table.turn = null;
    if (!table.revealed && table.phase !== "river" && betting.isBettingOver(table)) {
      // Everyone left is all in (or alone against all-ins): hands go face up, the board runs out.
      this.askAudience(table, () => {
        betting.returnUncalled(table);
        table.revealed = true;
        this.sendState(table, { type: "runout" });
        this.later(table, this.step(table, this.showLeft(table) + this.timing.RUNOUT_START_MS), () => this.nextStreet(table));
      });
      return;
    }
    const wait = this.step(table, Math.max(this.showLeft(table), table.revealed ? this.timing.RUNOUT_STREET_MS : this.timing.STREET_MS));
    this.sendState(table);
    this.later(table, wait, () => (table.phase === "river" ? this.askAudience(table, () => this.settle(table, "showdown")) : this.nextStreet(table)));
  }

  // —— Best Audience ——

  /**
   * Whoever folded as Best Audience says now whether they come in, all at the same time and before
   * any hand is shown: with the cards face up it would be no decision. Then the hand goes on.
   */
  askAudience(table, goOn) {
    const waiting = table.skillsOn && !table.revealed ? skills.mayEnter(table) : [];
    if (!waiting.length) {
      goOn();
      return;
    }
    const now = Date.now();
    table.entry = {
      startedAt: now, deadline: now + this.timing.ENTRY_MS, goOn, waiting: new Set(waiting), coming: new Set(),
      prices: new Map(waiting.map((index) => [index, skills.entryPrice(table, index)])),
    };
    waiting.filter((index) => table.seats[index].kind !== "human").forEach((index) => this.decideEntry(table, index));
    this.sendState(table, { type: "entry" });
    this.checkEntry(table);
  }

  /** Bots and AI players go by what the hand is worth; no model is asked for this. */
  decideEntry(table, index) {
    const { entry } = table;
    entry.waiting.delete(index);
    if (skillBot.wantsIn(this.viewFor(table, index), entry.prices.get(index), this.random)) entry.coming.add(index);
  }

  checkEntry(table) {
    const { entry } = table;
    const here = [...entry.waiting].some((index) => isOnline(table.seats[index]) && !table.seats[index].away);
    this.later(table, here ? Math.max(0, entry.deadline - Date.now()) : this.step(table, this.timing.STREET_MS), () => this.endEntry(table));
  }

  answerEntry(table, index, comes) {
    const { entry } = table;
    if (!entry?.waiting.has(index)) return { ok: false, error: "not_turn" };
    entry.waiting.delete(index);
    if (comes) entry.coming.add(index);
    this.sendState(table);
    this.checkEntry(table);
    return { ok: true };
  }

  /** Whoever did not answer stays where they are. */
  endEntry(table) {
    const { entry } = table;
    table.entry = null;
    const coming = [...entry.coming].sort((a, b) => a - b).map((seat) => ({ seat, amount: entry.prices.get(seat) }));
    if (!coming.length) {
      entry.goOn();
      return;
    }
    coming.forEach(({ seat, amount }) => {
      skills.enter(table, seat, amount);
      this.report(table, { kind: "skill", skill: "SPECTATE", seat, status: "TRIGGERED", amount }, true);
    });
    this.sendState(table, { type: "entered", coming });
    this.later(table, this.step(table, this.timing.ENTERED_MS), entry.goOn);
  }

  entryState(table, you) {
    const { entry } = table;
    return entry && { startedAt: entry.startedAt, deadline: entry.deadline, waiting: entry.waiting.size, price: entry.waiting.has(you) ? entry.prices.get(you) : null };
  }

  nextStreet(table) {
    table.phase = NEXT_STREET[table.phase];
    betting.startStreet(table);
    table.seats.forEach((seat) => { if (seat.status === "active") seat.lastAction = null; });
    table.deck.pop();
    const count = table.phase === "flop" ? 3 : 1;
    for (let i = 0; i < count; i += 1) table.board.push(table.deck.pop());
    this.sendState(table, { type: "street", phase: table.phase });
    // Last Act moves the end of the round from the button to whoever used it.
    const last = table.skillsOn && table.magic.lastAct >= 0 ? table.magic.lastAct : table.buttonIndex;
    this.advance(table, last);
  }

  settle(table, reason) {
    clearTimeout(table.timer);
    table.turn = null;
    const showdown = reason === "showdown";
    const refund = betting.returnUncalled(table);
    if (showdown) table.revealed = true;
    const pot = betting.potTotal(table);
    const live = table.seats.map((_seat, index) => index).filter((index) => betting.isLive(table.seats[index]));
    const playing = (seat) => (table.skillsOn ? skills.playingCards(table, seat) : [...seat.cards, ...table.board]);
    const hands = showdown ? table.seats.flatMap((seat, index) => {
      if (!betting.isLive(seat)) return [];
      const { handName, category, bestFive } = pickBestFive(playing(seat));
      return [{ seat: index, handName, category, bestFive: bestFive.map((card) => card.code) }];
    }) : [];
    const stakes = table.seats.map((seat) => seat.totalBet);
    const scoreOf = (index) => scoreCards(playing(table.seats[index]));
    const pots = betting.payPots(table, scoreOf);
    // Everybody else retreated with their chips: there is a winner, but nothing to win.
    if (!pots.length) pots.push({ amount: 0, eligible: live, winners: [{ index: live[0], amount: 0 }] });
    const skillLines = table.skillsOn ? skills.settle(table, {
      stakes,
      showdown,
      scores: new Map(live.map((index) => [index, showdown ? scoreOf(index) : 0])),
      categories: new Map(hands.map((hand) => [hand.seat, hand.category])),
      wonPot: new Set(pots.flatMap((entry) => entry.winners.map((winner) => winner.index))),
    }) : null;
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
      ...(skillLines ? { skills: skillLines } : {}),
    };
    this.assertChips(table);
    table.phase = "hand_end";
    this.markEliminated(table);
    if (table.skillsOn) drafts.clearOut(table);
    table.results.push({ ...table.result, names: table.seats.map((seat) => seat.name) });
    if (table.results.length > 60) table.results.shift();
    this.sendState(table, { type: "result" });
    if (skillLines?.length) this.report(table, { kind: "settle", lines: skillLines }, true);

    let wait = showdown ? this.timing.SHOWDOWN_RESULT_MS : this.timing.FOLD_RESULT_MS;
    if (skillLines) wait += Math.min(3, skillLines.length) * this.timing.SKILL_LINE_MS;
    if (this.isSkipping(table)) wait = Math.min(wait, this.timing.SKIP_RESULT_MS);
    this.later(table, wait, () => this.beginHand(table));
  }

  /** Only skills that say so bring chips to the table or take them away. */
  assertChips(table) {
    const total = table.seats.reduce((sum, seat) => sum + seat.chips, 0);
    if (total !== table.startSeats * TABLE_CONFIG.STARTING_STACK + (table.issued || 0)) throw new Error(`chips do not add up: ${total} with ${table.issued || 0} issued`);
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
    // The decks name every folded hand. They prove the deal to whoever played; in a secret match nobody else gets them.
    const entitled = table.gallery.secret ? table.seats.filter(isOnline) : this.audience(table);
    entitled.forEach((viewer) => this.sendTo(viewer, "table:decks", { roomId: table.roomId, decks: table.commitments }));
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
      draft: null, entry: null, magic: null, draftedFor: 0, stakeCap: 0, issued: 0,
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
    // An AI player takes longer than the show anyway, so it starts thinking right away.
    const asks = seat.kind === "ai" && this.ai;
    this.later(table, asks ? this.botThinkMs(table) : Math.max(this.botThinkMs(table), this.step(table, this.showLeft(table))), () => {
      if (asks) this.askAi(table, seat, turn.id);
      else this.playLocally(table, turn.id);
    });
  }

  botThinkMs(table) {
    return this.step(table, Math.round(this.timing.BOT_THINK_MS * (0.7 + this.random() * 0.6)));
  }

  /** How much of the all-in show is still to come. */
  showLeft(table) {
    return Math.max(0, (table.showUntil || 0) - Date.now());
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
    this.perform(table, index, betting.passiveAction(table, index));
  }

  async askAi(table, seat, turnId) {
    try {
      const view = this.viewFor(table, table.turn.index);
      // The API is only for tables where somebody is here to play or watch.
      const decision = await this.ai.decide(view, {
        model: seat.model?.id, character: seat.character, locale: table.locale, live: this.audience(table).length > 0 && !this.isSkipping(table),
      });
      if (table.turn?.id !== turnId) return;
      seat.aiLive = decision.source === "ai";
      if (decision.say) this.sendToAll(table, "table:say", { playerId: seat.playerId, text: decision.say });
      if (decision.skill) this.playSkillTurn(table, turnId, decision);
      else this.playBotTurn(table, turnId, decision);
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

  /** The local bot: skills first, one at a time, then the bet. */
  playLocally(table, turnId) {
    if (table.turn?.id !== turnId) return;
    const seat = table.seats[table.turn.index];
    const view = this.viewFor(table, table.turn.index);
    const options = { style: seat.style, random: this.random };
    if (!table.skillsOn) this.playBotTurn(table, turnId, decideLocally(view, options));
    else {
      const plan = skillBot.think(view, options);
      if (plan.skill) this.playSkillTurn(table, turnId, plan);
      else this.playBotTurn(table, turnId, plan);
    }
  }

  /** A skill, then the bet that came with it, or a fresh look at the table when there was none. */
  playSkillTurn(table, turnId, plan) {
    if (table.turn?.id !== turnId) return;
    const { index } = table.turn;
    const done = this.useSkill(table, index, plan.skill.id, plan.skill.target);
    if (table.turn?.id !== turnId) return; // the skill was the move
    if (!done.ok && !plan.action) {
      this.playBotTurn(table, turnId, decideLocally(this.viewFor(table, index), { style: table.seats[index].style, random: this.random }));
      return;
    }
    this.later(table, this.botThinkMs(table), () => (plan.action
      ? this.playBotTurn(table, turnId, plan) : this.playLocally(table, turnId)));
  }

  // —— Skills ——

  /**
   * An open skill is told to everyone. A secret one is told to its user alone: nobody else gets
   * a message, a new number or a longer clock that could give it away. Whoever set off somebody's
   * Counter is found out.
   */
  useSkill(table, index, id, target) {
    const seat = table.seats[index];
    const done = skills.use(table, index, id, target, this.random);
    if (!done.ok) return done;
    this.logger.info("TABLE", "使用技能", { roomId: table.roomId, handNo: table.handNo, playerId: seat.playerId, skill: id, status: done.own.status });
    if (table.gallery.secret) {
      if (done.open) this.report(table, { kind: "skill", ...done.open }, true);
    } else this.report(table, { kind: "skill", ...done.open, ...done.own });
    const onTurn = table.turn?.index === index && seat.kind === "human" && id !== "SPECTATE";
    if (done.open) {
      if (onTurn) table.turn.deadline = Math.max(table.turn.deadline, Date.now() + this.timing.AFTER_SKILL_MS);
      this.sendState(table, { type: "skill", ...done.open });
    }
    done.events.forEach((event) => {
      this.report(table, { kind: "skill", ...event }, true);
      this.sendState(table, { type: "skill", ...event });
    });
    if (done.tellOwner) this.sendPrivately(table, seat, { type: "own_skill", open: Boolean(done.open), ...done.own });
    if (done.told) this.sendPrivately(table, table.seats[done.told.seat], { type: "told", skill: id, ...done.told });
    if (done.open && onTurn) this.armTurn(table);
    if (id === "SPECTATE") this.perform(table, index, "fold");
    return { ok: true, own: done.own };
  }

  /** What a passive skill found out for its owner. */
  tellOwner(table, event) {
    this.report(table, { kind: "skill", ...event });
    this.sendPrivately(table, table.seats[event.seat], { type: "own_skill", ...event });
  }

  handleSkill(table, seat, { skill, target }) {
    if (!table.skillsOn) return { ok: false, error: "illegal" };
    const index = table.seats.indexOf(seat);
    const aim = target && typeof target === "object" ? target : {};
    try {
      if (table.entry) return this.answerEntry(table, index, skill === "SPECTATE" && aim.enter === true);
      const done = this.useSkill(table, index, skill, aim);
      if (done.ok) {
        seat.timeouts = 0;
        seat.away = false;
      }
      return done;
    } catch (error) {
      this.closeBroken(table, error);
      return { ok: false, error: "broken" };
    }
  }

  playBotTurn(table, turnId, decision) {
    if (table.turn?.id !== turnId) return;
    const { index } = table.turn;
    if (this.perform(table, index, decision.action, decision.amount).ok) return;
    this.perform(table, index, betting.passiveAction(table, index));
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
      ...(table.skillsOn ? this.skillViewFor(table, index) : {}),
    };
  }

  /** The part of a view that is about skills: again only what this seat knows. */
  skillViewFor(table, index) {
    const seat = table.seats[index];
    const { board, nullBoard, sealed, cap } = skills.viewOf(table, index);
    const seen = table.seats.map((_other, at) => skills.seatViewOf(table, at, index, false));
    return {
      totalBet: seat.totalBet,
      skills: skills.options(table, index),
      targets: Object.fromEntries(["STEAL", "TAX", "DAGGER"].map((id) => [id, skills.targetsOf(table, index, id).map((at) => ({ seat: at, chips: table.seats[at].chips }))])),
      players: table.seats.filter((other) => other.status !== "out").length,
      knownBoard: board,
      knownHoles: Object.fromEntries(seen.map(({ peek }, at) => [at, peek]).filter(([at, cards]) => at !== index && cards.length)),
      nullBoard,
      sealed,
      cap,
      rivals: seen.map(({ skills: held }, at) => ({ seat: at, skills: held })).filter((rival) => rival.seat !== index),
      marks: seen.flatMap(({ marks }, at) => marks.map((id) => ({ seat: at, id }))),
    };
  }

  perform(table, index, action, amount) {
    const seat = table.seats[index];
    const opens = table.currentBet === 0;
    const done = betting.applyAction(table, index, action, amount);
    if (!done.ok) return done;
    clearTimeout(table.timer);
    table.turn = null;
    if (done.action === "fold") table.lastFold = index;
    const refund = table.skillsOn && done.action === "fold" ? skills.retreat(seat) : 0;
    if (done.raised) seat.raises += 1;
    // An all-in that only calls still reads "call" in the log, so nobody mistakes it for a raise.
    // The first chips of a street are a bet, not a raise.
    seat.lastAction = { action: done.action === "raise" && opens ? "bet" : done.action, to: done.to, paid: done.paid };
    table.actionLog.push({ street: table.phase, seat: index, action: done.action, raised: done.raised, to: done.to });
    const allInFx = done.action === "allin" && !this.isSkipping(table) ? allInShow(this.io, seat, done.to) : null;
    if (allInFx) {
      table.showUntil = Date.now() + this.timing.ALL_IN_FX_MS;
      table.allInMusic = allInFx;
      table.allInMusicSeq += 1;
    } else if (done.action === "allin" && !this.isSkipping(table) && !table.allInMusic) {
      table.allInMusic = "allin";
    }
    if (refund) this.report(table, { kind: "skill", skill: "RETREAT", seat: index, status: "TRIGGERED", refund }, true);
    this.sendState(table, {
      type: "action", seat: index, action: done.action, raised: done.raised, paid: done.paid, to: done.to,
      ...(refund ? { refund } : {}), ...(allInFx ? { allInFx } : {}),
    });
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

  reconnectTtl(table) {
    return table.phase === "waiting" ? this.timing.WAITING_RECONNECT_TTL_MS : this.timing.RECONNECT_TTL_MS;
  }

  disconnect(table, seat) {
    this.note(table, seat, "玩家掉线");
    seat.socketId = null;
    seat.offlineTurns = 0;
    this.tables.clearDisconnectTimer(seat);
    seat.disconnectTimer = setTimeout(() => {
      seat.disconnectTimer = null;
      if (!seat.socketId && this.tables.get(table.roomId) === table) this.leave(table, seat, "offline_timeout");
    }, this.reconnectTtl(table));
    seat.disconnectTimer.unref?.();
    this.refreshTurn(table, seat);
    if (table.phase === "draft") this.checkDraft(table);
    if (table.entry) this.checkEntry(table);
    this.sendState(table);
  }

  reconnect(table, seat, socketId) {
    this.tables.clearDisconnectTimer(seat);
    this.note(table, seat, seat.left ? "玩家回到让出的座位" : "玩家重连");
    if (seat.left) {
      // The stand-in bot hands the seat back, with whatever chips it has by now.
      Object.assign(seat, { left: false, takenOver: false, kind: "human", skip: false });
    }
    seat.socketId = socketId;
    seat.offlineTurns = 0;
    seat.away = false;
    seat.timeouts = 0;
    this.tables.updateHost(table);
    this.refreshTurn(table, seat);
    if (table.phase === "draft") this.checkDraft(table);
    if (table.entry) this.checkEntry(table);
    if (table.paused) this.beginHand(table);
    else this.sendState(table);
    if (table.phase === "game_over") this.sendTo(seat, "table:decks", { roomId: table.roomId, decks: table.commitments });
  }

  /** Who came and went, so that a report of being thrown out can be traced afterwards. */
  note(table, seat, message, extra = {}) {
    this.logger.info("TABLE", message, {
      roomId: table.roomId, playerId: seat.playerId, phase: table.phase, handNo: table.handNo, ...extra,
    });
  }

  /** During a match the seat keeps its token, so the same device can take it back. */
  leave(table, seat, reason = "asked") {
    this.note(table, seat, "玩家离桌", { reason });
    seat.socketId = null;
    this.tables.clearDisconnectTimer(seat);
    if (table.phase === "waiting") {
      this.tables.removeSeat(table, seat);
    } else {
      seat.left = true;
      seat.away = false;
      if (table.phase !== "game_over" && seat.chips + seat.totalBet > 0) {
        // A bot plays the seat on, so the others still have a full table.
        seat.kind = "bot";
        seat.takenOver = true;
        if (seat.offer) this.pickForBot(table, seat);
        if (table.entry?.waiting.has(table.seats.indexOf(seat))) this.decideEntry(table, table.seats.indexOf(seat));
      }
      this.tables.updateHost(table);
    }
    if (this.isDeserted(table)) {
      this.tables.destroy(table);
      return;
    }
    this.refreshTurn(table, seat);
    if (table.phase === "draft") this.checkDraft(table);
    if (table.entry) this.checkEntry(table);
    this.sendState(table);
    // The one who left may have been the only one not skipping.
    this.hurryAlong(table);
  }

  /** No person has a place here any more, neither at the table nor beside it. */
  isDeserted(table) {
    return !this.tables.humans(table).length && !table.gallery.watchers.length;
  }

  /** A spectator seat was given up. */
  afterLeaving(table) {
    if (this.tables.get(table.roomId) !== table) return;
    this.tables.updateHost(table);
    if (this.isDeserted(table)) {
      this.tables.destroy(table);
      return;
    }
    this.sendState(table);
    this.hurryAlong(table);
  }

  /** Before the match anybody can change between a seat at the table and one beside it. */
  changePlace(table, person, to) {
    if (table.phase !== "waiting") return { ok: false, error: "started" };
    const { gallery } = table;
    const { playerId, name, token, socketId } = person;
    if (to === "watch" && !isWatcher(person)) {
      if (!gallery.open && playerId !== table.hostId) return { ok: false, error: "watch_off" };
      if (!this.desk.join(table, { playerId, name, token, socketId })) return { ok: false, error: "watch_full" };
      this.tables.removeSeat(table, person);
    } else if (to === "play" && isWatcher(person)) {
      const added = this.tables.addHuman(table, { playerId, name, token, socketId });
      if (!added.ok) return added;
      gallery.remove(person);
    } else return { ok: false, error: "bad_request" };
    this.sendState(table, { type: "joined" });
    return { ok: true };
  }
}

module.exports = { TableEngine, BETTING_PHASES };
