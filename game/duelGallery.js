"use strict";

const { GalleryDesk, GALLERY_RULES } = require("./gallery");
const { isSkillEnabled } = require("./skillModes");
const { getSkillDefinition } = require("./skills/definitions");
const {
  TOP_SECRET_STATE, getEnergyCap, getRealEnergy, getPublicSkillSummary, getPublicRoomSkillSnapshot,
} = require("./skills/skillState");

const WAITING_TTL_MS = 60 * 1000;
const PLAYING_TTL_MS = 5 * 60 * 1000;
const STREETS = new Set(["pre_flop", "flop", "turn", "river"]);

/** What is in effect for one player this hand, secret or not. */
const RUNNING = [
  ["breathArmed", "DEEP_BREATH"], ["bloodBattleActive", "BLOOD_BATTLE"], ["desperationActive", "DESPERATION"],
  ["defenseActive", "DEFENSE"], ["counterArmed", "COUNTER"], ["deadEndActive", "DEAD_END"],
  ["retreatActive", "RETREAT"], ["probeActive", "PROBE"], ["disguiseActive", "DISGUISE"],
];

const codes = (value) => [value].flat().filter(Boolean);

/** The part of a skill's audit that a spectator is told. */
function factsOf(room, entry) {
  const audit = entry.audit || {};
  switch (entry.skillId) {
    case "INTEL_ONE":
      return audit.cardCode ? { zone: audit.zone === "future" ? "board" : "hole", index: audit.boardIndex, cards: [audit.cardCode] } : {};
    case "CHEAT":
      return audit.to ? { from: codes(audit.from.cardCode), to: codes(audit.to.cardCode) } : {};
    case "RESTART":
    case "FORTUNE":
      return audit.to ? { from: codes(audit.from), to: codes(audit.to) } : {};
    case "DESTINY":
      return { cards: codes(audit.targetCardCode) };
    case "NULLIFICATION": {
      const last = (room.skillState?.nullifications || []).at(-1);
      return entry.status === "SUCCESS" && last ? { zone: last.type === "hole" ? "hole" : "board", index: last.boardIndex, cards: codes(last.cardCode) } : {};
    }
    case "STEAL":
      return { amount: audit.take };
    case "LOAN":
      return audit.mode === "chip" ? { amount: audit.take } : audit.gained ? { energy: audit.gained } : {};
    case "ENDGAME":
      return audit.unmatched ? { amount: audit.unmatched } : {};
    default:
      return {};
  }
}

/**
 * The spectator seats of a 1v1 room. The two players never notice this file: it only reads the
 * room and tells the spectators, in the same words as a multiplayer table ("table:state"), so
 * that the page shows both kinds of match with one table.
 */
class DuelGallery {
  constructor({ io, roomManager, gameEngine, logger, ai = null, ttl = {} }) {
    this.io = io;
    this.rooms = roomManager;
    this.engine = gameEngine;
    this.ai = ai;
    this.desk = new GalleryDesk({
      io,
      logger,
      ttl: (room) => (room.handNo ? ttl.playing ?? PLAYING_TTL_MS : ttl.waiting ?? WAITING_TTL_MS),
      changed: (room) => this.peopleChanged(room),
      returned: (room) => { this.engine.resumeIdle(room); this.peopleChanged(room); },
      left: (room) => this.afterLeaving(room),
    });
  }

  /** Strangers who were matched have not agreed to an audience. */
  allows(room) {
    return room.matchSource !== "quick";
  }

  /** Who watches, for the players; null where nobody can. */
  viewOf(room) {
    return this.allows(room) ? room.gallery.view() : null;
  }

  isWatched(room) {
    return room.gallery.online.length > 0;
  }

  findWatcher(socketId) {
    for (const room of this.rooms.rooms.values()) {
      const watcher = room.gallery.bySocket(socketId);
      if (watcher) return { room, watcher };
    }
    return null;
  }

  /** The players see who is there; the spectators get a fresh table. */
  peopleChanged(room) {
    if (this.rooms.getRoom(room.roomId) !== room) return;
    this.rooms.updateOwner(room);
    this.engine.broadcastRoomState(room);
  }

  afterLeaving(room) {
    if (this.rooms.getRoom(room.roomId) !== room) return;
    if (!room.gallery.watchers.length && room.players.every((player) => player.isBot)) {
      this.rooms.destroyRoom(room.roomId);
      return;
    }
    this.peopleChanged(room);
  }

  /** The room is gone, for whatever reason. */
  roomClosed(room, reason) {
    room.gallery.clearTimers();
    room.gallery.online.forEach((watcher) => this.desk.sendTo(watcher, "table:closed", { roomId: room.roomId, reason }));
    room.gallery.watchers = [];
  }

  say(room, watcher, text) {
    this.desk.write(room, { kind: "say", playerId: watcher.playerId, name: watcher.name, text });
    return { ok: true };
  }

  report(room, line) {
    this.desk.write(room, {
      handNo: room.handNo, duel: true, names: room.players.map((player) => player.name), bots: this.botNumbers(room), ...line,
    });
  }

  /** Every activation the skill engine writes down, secret ones included. */
  skillUsed(room, entry) {
    // An alert that did not go off is no event, and neither is energy handed back at the end.
    if (["MISSED", "REFUNDED"].includes(entry.status)) return;
    if (room.gallery.secret && entry.secret) return;
    this.report(room, {
      kind: "skill", skill: entry.skillId, seat: room.players.findIndex((player) => player.playerId === entry.casterId),
      status: entry.status, passive: entry.kind === "passive", ...(this.hidesChips(room) ? {} : factsOf(room, entry)),
    });
  }

  /** The practice bot has no name of its own; the page counts them. */
  botNumbers(room) {
    return room.players.map((player, index) => (player.isBot && !player.aiModel ? index + 1 : 0));
  }

  // —— What the spectators see ——

  /** The result is stored a moment before the room itself counts the hand as over; it is told once both are. */
  resultReady(room) {
    room.gallery.resultDue = true;
  }

  sendResult(room) {
    if (!room.gallery.resultDue) return;
    room.gallery.resultDue = false;
    this.send(room, { type: "result" });
  }

  /** Disguise keeps the chips from one of the players. In a secret match the spectators do not see them either. */
  hidesChips(room) {
    return room.gallery.secret && room.players.some((player) => player.skillRuntime?.disguiseActive);
  }

  /** `event` is what just happened, in the words of the multiplayer table. */
  send(room, event = null) {
    const { online } = room.gallery;
    if (event?.type === "hand") room.gallery.music = null;
    if (event?.type === "hand" && room.handNo === 1) room.gallery.results = [];
    if (this.hidesChips(room) && event?.type === "action") {
      const { allInFx, ...shown } = event;
      event = { ...shown, action: shown.action === "allin" ? "raise" : shown.action, paid: 0, to: null };
    }
    if (event?.allInFx) {
      const { music } = room.gallery;
      room.gallery.music = { style: event.allInFx, seq: (music?.seq || 0) + 1 };
    }
    if (event?.type === "result") {
      const result = this.resultOf(room);
      room.gallery.results.push({ ...result, names: room.players.map((player) => player.name) });
      if (room.gallery.results.length > GALLERY_RULES.RESULTS_KEEP) room.gallery.results.shift();
      this.reportSettlement(room);
    }
    room.gallery.stateSeq = (room.gallery.stateSeq || 0) + 1;
    online.forEach((watcher) => this.desk.sendTo(watcher, "table:state", this.snapshot(room, event)));
  }

  reportSettlement(room) {
    const { winner, skillSettlement } = room.lastHandResult;
    const effects = (skillSettlement?.effects || []).filter((effect) => effect.skillId);
    if (!winner || !effects.length || this.hidesChips(room)) return;
    const at = room.players.findIndex((player) => player.playerId === winner);
    this.report(room, {
      kind: "effects",
      effects: effects.map(({ skillId, factor, amount, source }) => ({ skill: skillId, factor, amount, seat: source === "opponent" ? 1 - at : at })),
    });
  }

  phaseOf(room) {
    if (room.phase === "game_over") return "game_over";
    if (!room.handNo) return "waiting";
    if (room.phase === "showdown") return "river"; // the last look before an execution
    return STREETS.has(room.phase) ? room.phase : "hand_end";
  }

  actionsOf(room) {
    const start = room.history.findLastIndex((entry) => entry.type === "hand_start");
    const log = room.history.slice(start + 1).filter((entry) => entry.type === "action");
    return room.players.map((player) => {
      const last = log.findLast((entry) => entry.playerId === player.playerId);
      if (!last || (last.street !== room.phase && STREETS.has(room.phase) && !["fold", "allin"].includes(last.action))) return null;
      const opened = last.street !== "pre_flop" && log.find((entry) => entry.street === last.street && entry.raised) === last;
      return { action: last.action === "raise" && opened ? "bet" : last.action, to: last.to, paid: last.amount };
    });
  }

  resultOf(room) {
    const result = room.lastHandResult;
    const seatOf = (playerId) => room.players.findIndex((player) => player.playerId === playerId);
    const { pot, tie, reason } = result;
    const masked = this.hidesChips(room);
    const winners = result.winner ? [{ seat: seatOf(result.winner), amount: masked ? null : pot }]
      : tie && pot > 0 ? [0, 1].map((seat) => ({ seat, amount: masked ? null : Math.floor(pot / 2) })) : [];
    return {
      handNo: result.handNo,
      handId: result.handId,
      reason: reason === "showdown" ? "showdown" : "fold",
      pot: masked ? null : pot,
      refund: null,
      pots: winners.length ? [{ amount: masked ? null : pot, eligible: [0, 1], winners }] : [],
      board: result.communityCards,
      hands: reason !== "showdown" ? [] : result.players.map((detail) => ({
        seat: seatOf(detail.playerId), handName: detail.handName, category: detail.handRank || 0, bestFive: (detail.bestFive || []).map((card) => card.code),
      })),
      net: room.players.map((player) => (masked ? null : player.chips - player.handStartChips)),
      out: room.players.flatMap((player, index) => (player.chips <= 0 ? [index] : [])),
    };
  }

  magicOf(player, secret) {
    const runtime = player.skillRuntime;
    const tile = (id) => {
      const skill = getSkillDefinition(id);
      return { id, cost: skill?.energyCost || 0, passive: !skill?.energyCost, big: false, left: null, usable: false, why: null };
    };
    if (secret) {
      // Exactly what the opponent is told.
      const { knownSkills, publicEffects, abyssEnergy, energyCap } = getPublicSkillSummary(player);
      return {
        count: knownSkills.length, marks: publicEffects.filter((id) => RUNNING.some(([flag, skill]) => skill === id && runtime[flag])), peek: [], known: knownSkills,
        gains: [], sideBet: null, energy: abyssEnergy, cap: energyCap, held: knownSkills.map(tile),
      };
    }
    const marks = RUNNING.filter(([flag]) => runtime[flag]).map(([, id]) => id);
    if (runtime.topSecretState === TOP_SECRET_STATE.ACTIVE_LOCKED) marks.push("TOP_SECRET");
    const held = runtime.equippedSkillIds.map(tile);
    return {
      count: held.length, marks, peek: [], known: [], gains: [], sideBet: null,
      energy: getRealEnergy(player), cap: getEnergyCap(player), skills: held.map((skill) => skill.id), held,
    };
  }

  snapshot(room, event = null) {
    const phase = this.phaseOf(room);
    const inHand = !["waiting", "game_over"].includes(phase);
    const skillsOn = isSkillEnabled(room.skillMode);
    const ended = phase === "hand_end";
    const actions = this.actionsOf(room);
    const bots = this.botNumbers(room);
    const timed = STREETS.has(room.phase) && !room.presentationBarrier && !room.idle && room.players[room.currentPlayerIndex];
    const { music } = room.gallery;
    const { secret } = room.gallery;
    const masked = this.hidesChips(room);
    const revealed = ended && room.lastHandResult?.reason === "showdown";
    const openNulls = secret && room.skillState ? getPublicRoomSkillSnapshot(room).nullifiedCommunityCardIds : null;
    const nulls = (room.skillState?.nullifications || []).filter((entry) => entry.type === "board" && (!openNulls || openNulls.includes(entry.cardCode))).map((entry) => entry.boardIndex);
    const seen = (player) => inHand && (!secret || (revealed && player.status !== "folded"));
    const over = phase === "game_over" ? room.lastGameOverPayload : null;
    return {
      roomId: room.roomId,
      seq: room.gallery.stateSeq || 0,
      serverNow: Date.now(),
      event,
      duel: true,
      gameMode: room.gameMode,
      phase,
      maxSeats: 2,
      hasPassword: Boolean(room.password),
      openHands: true,
      skillsOn,
      draft: null,
      magic: skillsOn && inHand ? { energy: 0, cap: 8, skills: [], guard: null, big: [], gains: [], sideBet: null, bounty: null, board: [], nullBoard: nulls, reads: [] } : null,
      ...(skillsOn && inHand ? { skillPool: [], skillInfo: {}, skillRules: { every: 0, keep: 0, held: 4, sideBet: [0, 0] } } : {}),
      watching: inHand && !secret,
      skip: null,
      gallery: room.gallery.view(),
      chat: true,
      hostId: room.ownerPlayerId,
      canRestart: Boolean(over) && room.players.every((player) => player.isBot),
      aiModels: this.ai?.models || [],
      you: -1,
      handNo: room.handNo,
      handId: room.handId || null,
      ...(inHand && !ended && music && !masked ? { allInMusic: music.style, allInMusicSeq: music.seq } : {}),
      blinds: room.handNo ? { level: 1, small: room.smallBlind, big: room.bigBlind, handsLeft: 0, next: null } : null,
      button: room.dealerIndex,
      smallBlind: room.dealerIndex,
      bigBlind: 1 - room.dealerIndex,
      board: room.communityCards,
      pot: masked ? null : room.pot,
      pots: [],
      currentBet: masked ? null : room.currentBet,
      revealed,
      paused: Boolean(room.idle) || (inHand && room.phase === "waiting"),
      commitment: room.deckCommitment || null,
      turn: timed && room.actionDeadline ? {
        seat: room.currentPlayerIndex, id: room.turnId, startedAt: room.lastActionAt, deadline: room.actionDeadline, legal: null,
      } : null,
      result: ended && room.lastHandResult ? this.resultOf(room) : null,
      hint: null,
      seats: room.players.map((player, index) => {
        const lost = over ? over.winner !== player.playerId : ended && player.chips <= 0;
        const status = player.status === "folded" ? "folded" : player.isAllIn && !masked ? "allin" : player.status === "out" ? "out" : "active";
        return {
          playerId: player.playerId,
          name: player.name,
          kind: player.aiModel ? "ai" : player.isBot ? "bot" : "human",
          model: player.aiModel || null,
          naming: false,
          botNo: bots[index],
          aiLive: player.aiModel ? true : null,
          takenOver: false,
          online: player.isBot || Boolean(player.socketId),
          away: false,
          left: false,
          ready: !skillsOn || player.isBot || Boolean(player.skillRuntime?.loadoutConfirmed),
          chips: masked ? null : player.chips,
          place: lost ? 2 : over ? 1 : 0,
          status,
          streetBet: masked ? null : player.streetBet,
          totalBet: masked ? null : player.totalBet,
          lastAction: !inHand || !actions[index] ? null : masked ? { action: actions[index].action === "allin" ? "raise" : actions[index].action, to: null, paid: null } : actions[index],
          hasCards: inHand && player.cards.length > 0,
          cards: seen(player) ? player.cards : [],
          ...(seen(player) && player.cards.length ? { hint: this.engine.buildHandHint(player, room.communityCards, room) } : {}),
          ...(skillsOn && inHand && player.skillRuntime ? { magic: this.magicOf(player, secret) } : {}),
        };
      }),
    };
  }
}

module.exports = { DuelGallery };
