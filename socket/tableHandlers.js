"use strict";

const { TABLE_CONFIG } = require("../game/multi/tableConfig");
const logger = require("../utils/logger");
const { INPUT_LIMITS, readText, readGameMode, readSkillMode, safePayload, parseIdentity } = require("./input");

const ACTIONS = new Set(["fold", "check", "call", "raise", "allin"]);
/** Which button the page says was pressed to leave; only used in the log. */
const LEAVE_BUTTONS = new Set(["back", "dialog", "over"]);

/** The seats this device remembers holding: [{ playerId, token }]. */
function readHeldSeats(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 8).filter((held) => typeof held?.playerId === "string" && typeof held.token === "string");
}

/**
 * table:* events of one connection. Every request is answered through the Socket.IO
 * acknowledgement: { ok: true, ... } or { ok: false, error: code }, and the page words the code.
 *
 * They serve the multiplayer tables and the spectator seats of both kinds of room. Playing 1v1
 * has its own events in socketHandlers.js.
 */
function registerTableHandlers({ socket, tables, engine, duels, roomManager, gameEngine, ai, allowRate, leaveOtherRooms, enterDuel }) {
  const reply = (ack, payload) => { if (typeof ack === "function") ack(payload); };
  const fail = (error) => ({ ok: false, error });
  const on = (event, bucket, run) => {
    socket.on(event, (rawPayload, ack) => {
      const done = typeof rawPayload === "function" ? rawPayload : ack;
      if (!allowRate(bucket, null)) return reply(done, fail("rate"));
      return reply(done, run(safePayload(rawPayload)) || { ok: true });
    });
  };
  const mine = () => tables.findBySocket(socket.id);

  /**
   * Where this connection is: { table, seat }, { table, watcher } or { room, watcher }, with the
   * person as `me` and the owner of the spectator seats as `desk`. A 1v1 player is not included.
   */
  function whereabouts() {
    const seated = mine();
    if (seated) return { ...seated, me: seated.seat, desk: engine.desk };
    const beside = tables.findWatcher(socket.id);
    if (beside) return { ...beside, me: beside.watcher, desk: engine.desk };
    const duel = duels?.findWatcher(socket.id);
    return duel ? { ...duel, me: duel.watcher, desk: duels.desk } : null;
  }

  /** The seat in a 1v1 room that has not begun, for the few things its waiting room asks for here. */
  function duelSeat() {
    const found = roomManager?.getRoomBySocket(socket.id);
    return found ? { room: found.room, me: found.room.players[found.playerIndex], desk: duels.desk } : null;
  }

  /** Runs for the host of a room that has not started, wherever the host sits. */
  const asHost = (run, found = whereabouts()) => {
    if (!found) return fail("no_table");
    const { table, room, me } = found;
    if (table ? table.phase !== "waiting" : room.handNo > 0) return fail("started");
    if ((table ? table.hostId : room.ownerPlayerId) !== me.playerId) return fail("not_host");
    return run(found);
  };
  /** The same for what only a multiplayer table has. */
  const asTableHost = (run) => asHost(({ table, me }) => (table ? run(table, me) : fail("bad_request")));

  function leaveTable(reason = "switched") {
    const found = whereabouts();
    if (found?.seat) engine.leave(found.table, found.seat, reason);
    else if (found) found.desk.leave(found.table || found.room, found.watcher, reason);
  }

  const seated = (table, seat) => ({
    ok: true, roomId: table.roomId, playerId: seat.playerId, token: seat.token, results: table.results,
  });
  const beside = (room, watcher) => ({ ...seated(room, watcher), results: room.results || room.gallery.results, watching: true });

  on("table:create", "room", (payload) => {
    const identity = parseIdentity(payload);
    const gameMode = readGameMode(payload.gameMode);
    const password = readText(payload.password, { label: "房间密码", max: INPUT_LIMITS.password });
    if (!identity.ok || !gameMode.ok || !password.ok) return fail("bad_request");
    const person = { name: identity.playerName, playerId: identity.playerId, socketId: socket.id };
    const locale = payload.locale === "en-US" ? "en-US" : "zh-CN";

    // A 1v1 room is only made here by somebody who wants to watch it.
    if (payload.duel === true) {
      const skillMode = readSkillMode(payload.skillMode);
      if (!skillMode.ok || !duels) return fail("bad_request");
      leaveOtherRooms();
      leaveTable();
      const room = roomManager.createRoom(password.value || null, gameMode.value, skillMode.value, { locale });
      const watcher = duels.desk.join(room, person);
      room.ownerPlayerId = watcher.playerId;
      duels.send(room);
      return beside(room, watcher);
    }

    const maxSeats = Number(payload.maxSeats);
    if (!Number.isInteger(maxSeats) || maxSeats < TABLE_CONFIG.MIN_SEATS || maxSeats > TABLE_CONFIG.MAX_SEATS) return fail("bad_request");
    leaveOtherRooms();
    leaveTable();
    const table = tables.createTable({
      gameMode: gameMode.value,
      maxSeats,
      password: password.value || null,
      locale,
      skillsOn: payload.skillsOn === true,
    });
    if (!table) return fail("busy");
    if (payload.watch === true) {
      const watcher = engine.desk.join(table, person);
      table.hostId = watcher.playerId;
      engine.sendState(table);
      return beside(table, watcher);
    }
    const { seat } = tables.addHuman(table, person);
    if (payload.practice === true) {
      while (table.seats.length < table.maxSeats) tables.addBot(table);
      engine.start(table, seat.playerId);
    } else {
      engine.sendState(table);
    }
    return seated(table, seat);
  });

  on("table:join", "room", (payload) => {
    const identity = parseIdentity(payload);
    const roomId = readText(payload.roomId, { label: "房间号", max: INPUT_LIMITS.roomId, required: true, uppercase: true });
    const password = readText(payload.password, { label: "房间密码", max: INPUT_LIMITS.password });
    if (!identity.ok || !roomId.ok || !password.ok) return fail("bad_request");
    const refuse = (error) => {
      logger.info("TABLE", "加入牌桌被拒", { roomId: roomId.value, playerId: identity.playerId, error, resume: payload.resume === true, watch: payload.watch === true });
      return fail(error);
    };
    const table = tables.get(roomId.value);
    const room = table ? null : duels && roomManager.getRoom(roomId.value);
    if (!table && !room) return refuse("no_table");
    const desk = table ? engine.desk : duels.desk;
    const { gallery } = table || room;
    const person = { name: identity.playerName, playerId: identity.playerId, socketId: socket.id };

    // Proof of an earlier seat: the page's own token, or one this device kept after the page was closed.
    const seatOf = (playerId, token) => (token
      ? table?.seats.find((seat) => seat.token && seat.playerId === playerId && seat.token === token) || gallery.byToken(playerId, token)
      : undefined);
    let held = seatOf(identity.playerId, identity.reconnectToken);
    if (!held) {
      const kept = readHeldSeats(payload.seats).map((ticket) => seatOf(ticket.playerId, ticket.token)).filter(Boolean);
      // A kept token never takes a seat from a page that is still sitting in it.
      held = kept.find((seat) => !seat.socketId);
      if (!held && kept.length && (payload.watch === true || (table && table.phase !== "waiting"))) return refuse("seat_busy");
    }
    if (held) {
      const previous = held.socketId;
      if (previous !== socket.id) {
        leaveOtherRooms();
        leaveTable();
        if (previous) desk.sendTo(held, "table:closed", { roomId: roomId.value, reason: "replaced" });
      }
      if (held.kind === "watcher") {
        desk.reconnect(table || room, held, socket.id);
        return beside(table || room, held);
      }
      engine.reconnect(table, held, socket.id);
      return seated(table, held);
    }
    // One person cannot play and look at everybody's cards at the same time.
    const taken = (table || room).seats || room.players;
    if (payload.resume === true || [...taken, ...gallery.watchers].some((other) => (other.token || other.reconnectToken) && other.playerId === identity.playerId)) {
      return refuse(payload.watch === true ? "watch_player" : "reconnect");
    }
    const lock = (table || room).password;
    if (room && !duels.allows(room)) return refuse(payload.watch === true ? "watch_off" : "no_table");
    if (lock && lock !== password.value) return refuse(password.value ? "wrong_password" : "password");
    if (payload.watch === true) {
      const why = desk.refusal(table || room);
      if (why) return refuse(why);
      leaveOtherRooms();
      leaveTable();
      const watcher = desk.join(table || room, person);
      if (table) engine.sendState(table, { type: "joined" });
      else duels.peopleChanged(room);
      return beside(table || room, watcher);
    }
    if (!table) return refuse("no_table"); // to play 1v1 the page uses join_room
    if (table.phase !== "waiting") return refuse("started");
    if (table.seats.length >= table.maxSeats) return refuse("full");
    leaveOtherRooms();
    leaveTable();
    const joined = tables.addHuman(table, person);
    if (!joined.ok) return joined;
    engine.sendState(table, { type: "joined" });
    return seated(table, joined.seat);
  });

  on("table:leave", "response", (payload) => leaveTable(LEAVE_BUTTONS.has(payload.via) ? `asked:${payload.via}` : "asked"));

  // Between a seat at the table and one beside it, as long as nothing has been dealt.
  on("table:place", "response", (payload) => {
    if (payload.to !== "watch" && payload.to !== "play") return fail("bad_request");
    const found = whereabouts();
    if (found?.table) {
      const { me, table } = found;
      const done = engine.changePlace(table, me, payload.to);
      return done.ok ? { ...seated(table, me), watching: payload.to === "watch" } : done;
    }
    if (payload.to === "watch") return leaveDuelSeat();
    if (!found) return fail("no_table");
    const { room, watcher } = found;
    if (room.handNo > 0) return fail("started");
    if (room.players.length >= 2) return fail("full");
    // The 1v1 page takes over from here, as if its own join had just been answered.
    // The seat beside the table is only given up afterwards, or a host would lose the room in between.
    const joined = roomManager.joinRoom({
      roomId: room.roomId, password: room.password, playerName: watcher.name, playerId: watcher.playerId, socketId: socket.id,
    });
    if (!joined.ok) return fail("full");
    room.gallery.remove(watcher);
    enterDuel(joined);
    return { ok: true, duel: true };
  });

  /** A player of a 1v1 room that has not begun would rather watch. */
  function leaveDuelSeat() {
    const found = duelSeat();
    if (!found) return fail("no_table");
    const { room, me } = found;
    if (room.handNo > 0) return fail("started");
    if (!duels.allows(room) || (!room.gallery.open && room.ownerPlayerId !== me.playerId)) return fail("watch_off");
    const watcher = duels.desk.join(room, { playerId: me.playerId, name: me.name, token: me.reconnectToken, socketId: socket.id });
    if (!watcher) return fail("watch_full");
    roomManager.removePlayerBySocket(socket.id);
    socket.leave(room.roomId);
    room.phase = "waiting"; // a skill room may have been waiting for this player's build
    duels.peopleChanged(room);
    return beside(room, watcher);
  }

  on("table:chat", "chat", (payload) => {
    const found = whereabouts();
    if (!found) return fail("no_table");
    const text = readText(payload.text, { label: "消息", max: INPUT_LIMITS.chat, required: true });
    if (!text.ok) return fail("bad_request");
    return found.table ? engine.say(found.table, found.me, text.value) : duels.say(found.room, found.watcher, text.value);
  });

  /** Everything said so far, for a page that has just been let in. */
  on("table:chat-log", "response", () => {
    const found = whereabouts();
    if (!found) return fail("no_table");
    if (found.table && !engine.canChat(found.table, found.me)) return fail("illegal");
    return { ok: true, lines: (found.table || found.room).gallery.chat };
  });

  on("table:watch-open", "response", (payload) => asHost(({ table, room, desk }) => {
    if (typeof payload.on !== "boolean") return fail("bad_request");
    if (room && !duels.allows(room)) return fail("bad_request");
    desk.setOpen(table || room, payload.on);
    return null;
  }, whereabouts() || duelSeat()));

  /** Whoever watches sees no more than the table does. Fixed once the match begins. */
  on("table:secret", "response", (payload) => asHost(({ table, room }) => {
    if (typeof payload.on !== "boolean") return fail("bad_request");
    if (room && !duels.allows(room)) return fail("bad_request");
    (table || room).gallery.secret = payload.on;
    if (table) engine.sendState(table);
    else gameEngine.broadcastRoomState(room);
    return null;
  }, whereabouts() || duelSeat()));

  on("table:add", "response", (payload) => asHost(({ table, room }) => {
    const model = payload.kind === "ai" ? ai?.find(payload.model) : null;
    if (payload.kind === "ai" && !model) return fail("ai_off");
    if (room) {
      const added = roomManager.addBotPlayer(room, model?.name, model);
      if (!added.ok) return fail("full");
      gameEngine.broadcastRoomState(room);
      if (model) gameEngine.nameAiPlayer(room, added.bot);
      gameEngine.tryStartGame(room); // with a person already waiting, this was the second seat
      return null;
    }
    const added = tables.addBot(table, { model });
    if (!added.ok) return added;
    engine.sendState(table, { type: "joined" });
    if (model) engine.nameAi(table, added.seat);
    return null;
  }));

  // The host clears seats for others: bots, AI players, people whose connection is gone, and spectators.
  on("table:remove", "response", (payload) => asHost(({ table, room, me, desk }) => {
    const watcher = (table || room).gallery.byId(payload.playerId);
    if (watcher && watcher !== me) {
      desk.dismiss(table || room, watcher);
      return null;
    }
    const people = table ? table.seats : room.players;
    const seat = people.find((candidate) => candidate.playerId === payload.playerId);
    if (!seat || seat === me || seat.socketId) return fail("bad_request");
    if (table) {
      tables.removeSeat(table, seat);
      engine.sendState(table);
    } else {
      roomManager.clearPlayerDisconnectTimer(seat);
      room.players = room.players.filter((player) => player !== seat);
      room.phase = "waiting";
      gameEngine.broadcastRoomState(room);
    }
    return null;
  }, whereabouts() || duelSeat()));

  on("table:password", "response", (payload) => asHost(({ table, room }) => {
    const password = readText(payload.password, { label: "房间密码", max: INPUT_LIMITS.password });
    if (!password.ok) return fail("bad_request");
    (table || room).password = password.value || null;
    if (table) engine.sendState(table);
    else gameEngine.broadcastRoomState(room);
    return null;
  }));

  on("table:open-hands", "response", (payload) => asTableHost((table) => {
    if (typeof payload.on !== "boolean") return fail("bad_request");
    table.openHands = payload.on;
    engine.sendState(table);
    return null;
  }));

  on("table:skills", "response", (payload) => asTableHost((table) => {
    if (typeof payload.on !== "boolean") return fail("bad_request");
    table.skillsOn = payload.on;
    engine.sendState(table);
    return null;
  }));

  on("table:start", "response", () => asHost(({ table, room, me }) => (table ? engine.start(table, me.playerId) : gameEngine.startBots(room))));

  on("table:action", "action", (payload) => {
    const found = mine();
    if (!found) return fail("no_table");
    if (!ACTIONS.has(payload.action)) return fail("illegal");
    const done = engine.handleAction(found.table, found.seat, payload);
    return done.ok ? null : done;
  });

  on("table:pick", "action", (payload) => {
    const found = mine();
    return found ? engine.pickSkill(found.table, found.seat, payload.at) : fail("no_table");
  });

  on("table:skill", "action", (payload) => {
    const found = mine();
    if (!found) return fail("no_table");
    const done = engine.handleSkill(found.table, found.seat, payload);
    return done.ok ? null : done;
  });

  on("table:back", "response", () => {
    const found = mine();
    if (!found) return fail("no_table");
    engine.comeBack(found.table, found.seat);
    return null;
  });

  on("table:skip", "response", (payload) => {
    const found = whereabouts();
    if (!found?.table) return fail("no_table");
    if (typeof payload.on !== "boolean") return fail("bad_request");
    return engine.setSkip(found.table, found.me, payload.on);
  });

  on("table:again", "response", () => {
    const found = whereabouts();
    if (!found) return fail("no_table");
    const { table, room, me } = found;
    if (table) return engine.playAgain(table, me.playerId);
    return room.ownerPlayerId === me.playerId ? gameEngine.reopenForGallery(room) : fail("not_host");
  });

  socket.on("disconnect", () => {
    const found = whereabouts();
    if (found?.seat) engine.disconnect(found.table, found.seat);
    else if (found) found.desk.disconnect(found.table || found.room, found.watcher);
  });

  return { leaveTable };
}

module.exports = { registerTableHandlers };
