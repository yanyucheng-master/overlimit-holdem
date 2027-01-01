"use strict";

const crypto = require("crypto");
const { normalizeGameMode } = require("../gameModes");
const { Gallery } = require("../gallery");
const { TABLE_CONFIG } = require("./tableConfig");

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function randomCode(length) {
  return Array.from({ length }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join("");
}

function makeSeat(fields) {
  return {
    playerId: null,
    name: "",
    kind: "human", // human | bot | ai
    model: null, // AI seats: which model plays, and the character it made up for itself
    character: null,
    naming: false,
    botNo: 0,
    token: null,
    socketId: null,
    disconnectTimer: null,
    offlineTurns: 0,
    timeouts: 0,
    away: false,
    left: false,
    takenOver: false,
    aiLive: null,
    chips: TABLE_CONFIG.STARTING_STACK,
    place: 0,
    skip: false, // out of the match and asking to skip to the end
    // Current hand
    cards: [],
    status: "active",
    streetBet: 0,
    totalBet: 0,
    hasActed: false,
    actedAt: 0,
    raises: 0,
    lastAction: null,
    // Skills (skills/rules.js)
    skills: [],
    spent: [],
    cover: 0,
    offer: null,
    hand: null,
    ...fields,
  };
}

/** Keeps the multiplayer tables and who sits where. The rules live in tableEngine.js. */
class TableManager {
  constructor({ logger, isCodeTaken = () => false }) {
    this.logger = logger;
    this.isCodeTaken = isCodeTaken;
    this.tables = new Map();
  }

  has(code) {
    return this.tables.has(String(code || "").toUpperCase());
  }

  get(code) {
    return this.tables.get(String(code || "").toUpperCase()) || null;
  }

  createTable({ gameMode, maxSeats, password = null, locale = "zh-CN", skillsOn = false }) {
    if (this.tables.size >= TABLE_CONFIG.MAX_TABLES) return null;
    let roomId = randomCode(6);
    while (this.tables.has(roomId) || this.isCodeTaken(roomId)) roomId = randomCode(6);
    const table = {
      roomId,
      gameMode: normalizeGameMode(gameMode),
      maxSeats,
      password,
      locale,
      // Players who are out see every hand, even while other people are still playing.
      openHands: true,
      skillsOn,
      draft: null,
      draftedFor: 0,
      magic: null,
      entry: null, // whoever may still come in as Best Audience
      lastFold: -1,
      stakeCap: 0,
      issued: 0,
      hostId: null,
      phase: "waiting",
      seats: [],
      handNo: 0,
      handId: null,
      blinds: null,
      buttonIndex: -1,
      smallBlindIndex: -1,
      bigBlindIndex: -1,
      bigBlind: 0,
      currentBet: 0,
      lastRaise: 0,
      deck: [],
      board: [],
      turn: null,
      turnSeq: 0,
      revealed: false,
      actionLog: [],
      result: null,
      results: [],
      commitment: null,
      commitments: [],
      paused: false,
      timer: null,
      stateSeq: 0,
      showUntil: 0, // end of the all-in show that is playing
      gallery: new Gallery(),
    };
    this.tables.set(roomId, table);
    this.logger.info("TABLE", "多人牌桌创建", { roomId, gameMode: table.gameMode, maxSeats });
    return table;
  }

  findBySocket(socketId) {
    for (const table of this.tables.values()) {
      const seat = table.seats.find((candidate) => candidate.socketId === socketId);
      if (seat) return { table, seat };
    }
    return null;
  }

  /** The spectator seat of a connection. */
  findWatcher(socketId) {
    for (const table of this.tables.values()) {
      const watcher = table.gallery.bySocket(socketId);
      if (watcher) return { table, watcher };
    }
    return null;
  }

  humans(table) {
    return table.seats.filter((seat) => seat.kind === "human" && !seat.left);
  }

  addHuman(table, { name, playerId, socketId, token }) {
    if (table.phase !== "waiting") return { ok: false, error: "started" };
    if (table.seats.length >= table.maxSeats) return { ok: false, error: "full" };
    const seat = makeSeat({
      playerId: playerId || `P${randomCode(8)}`,
      name: name || `player${table.seats.length + 1}`,
      socketId,
      token: token || crypto.randomBytes(12).toString("hex"),
    });
    table.seats.push(seat);
    table.hostId = table.hostId || seat.playerId;
    this.logger.info("TABLE", "玩家入座", { roomId: table.roomId, playerId: seat.playerId });
    return { ok: true, seat };
  }

  addBot(table, { model = null } = {}) {
    if (table.phase !== "waiting") return { ok: false, error: "started" };
    if (table.seats.length >= table.maxSeats) return { ok: false, error: "full" };
    const taken = new Set(table.seats.map((seat) => seat.botNo));
    let botNo = 0;
    if (!model) for (botNo = 1; taken.has(botNo);) botNo += 1;
    const seat = makeSeat({
      playerId: `BOT_${randomCode(8)}`,
      kind: model ? "ai" : "bot",
      name: model ? model.name : `机器人 ${botNo}`,
      model,
      botNo,
    });
    table.seats.push(seat);
    return { ok: true, seat };
  }

  removeSeat(table, seat) {
    this.clearDisconnectTimer(seat);
    table.seats = table.seats.filter((candidate) => candidate !== seat);
    this.updateHost(table);
  }

  /** Players come first; a spectator only hosts who already did, or when nobody else is left. */
  updateHost(table) {
    const humans = this.humans(table);
    const { watchers } = table.gallery;
    if ([...humans, ...watchers].some((person) => person.playerId === table.hostId)) return;
    const next = [humans, watchers].find((people) => people.length) || [];
    table.hostId = (next.find((person) => person.socketId) || next[0])?.playerId || null;
  }

  clearDisconnectTimer(seat) {
    clearTimeout(seat.disconnectTimer);
    seat.disconnectTimer = null;
  }

  destroy(table) {
    clearTimeout(table.timer);
    table.timer = null;
    table.turn = null;
    table.phase = "closed";
    table.seats.forEach((seat) => this.clearDisconnectTimer(seat));
    table.gallery.clearTimers();
    this.tables.delete(table.roomId);
    this.logger.info("TABLE", "多人牌桌关闭", { roomId: table.roomId });
  }
}

module.exports = { TableManager, makeSeat };
