"use strict";

const { TABLE_CONFIG } = require("../game/multi/tableConfig");
const logger = require("../utils/logger");
const { INPUT_LIMITS, readText, readGameMode, safePayload, parseIdentity } = require("./input");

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
 */
function registerTableHandlers({ socket, tables, engine, ai, allowRate, leaveOtherRooms }) {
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
  /** Runs for the host of a table that has not started. */
  const asHost = (run) => {
    const found = mine();
    if (!found) return fail("no_table");
    if (found.table.phase !== "waiting") return fail("started");
    if (found.table.hostId !== found.seat.playerId) return fail("not_host");
    return run(found.table, found.seat);
  };

  function leaveTable(reason = "switched") {
    const found = mine();
    if (found) engine.leave(found.table, found.seat, reason);
  }

  const seated = (table, seat) => ({
    ok: true, roomId: table.roomId, playerId: seat.playerId, token: seat.token, results: table.results,
  });

  on("table:create", "room", (payload) => {
    const identity = parseIdentity(payload);
    const gameMode = readGameMode(payload.gameMode);
    const password = readText(payload.password, { label: "房间密码", max: INPUT_LIMITS.password });
    const maxSeats = Number(payload.maxSeats);
    if (!identity.ok || !gameMode.ok || !password.ok) return fail("bad_request");
    if (!Number.isInteger(maxSeats) || maxSeats < TABLE_CONFIG.MIN_SEATS || maxSeats > TABLE_CONFIG.MAX_SEATS) return fail("bad_request");

    leaveOtherRooms();
    leaveTable();
    const table = tables.createTable({
      gameMode: gameMode.value,
      maxSeats,
      password: password.value || null,
      locale: payload.locale === "en-US" ? "en-US" : "zh-CN",
      skillsOn: payload.skillsOn === true,
    });
    if (!table) return fail("busy");
    const { seat } = tables.addHuman(table, { name: identity.playerName, playerId: identity.playerId, socketId: socket.id });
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
      logger.info("TABLE", "加入牌桌被拒", { roomId: roomId.value, playerId: identity.playerId, error, resume: payload.resume === true });
      return fail(error);
    };
    const table = tables.get(roomId.value);
    if (!table) return refuse("no_table");

    // Proof of an earlier seat: the page's own token, or one this device kept after the page was closed.
    const seatOf = (playerId, token) => token
      ? table.seats.find((seat) => seat.token && seat.playerId === playerId && seat.token === token)
      : undefined;
    let held = seatOf(identity.playerId, identity.reconnectToken);
    if (!held) {
      const kept = readHeldSeats(payload.seats).map((ticket) => seatOf(ticket.playerId, ticket.token)).filter(Boolean);
      // A kept token never takes a seat from a page that is still sitting in it.
      held = kept.find((seat) => !seat.socketId);
      if (!held && kept.length && table.phase !== "waiting") return refuse("seat_busy");
    }
    if (held) {
      const previous = held.socketId;
      if (previous !== socket.id) {
        leaveOtherRooms();
        leaveTable();
        if (previous) engine.sendTo(held, "table:closed", { roomId: table.roomId, reason: "replaced" });
      }
      engine.reconnect(table, held, socket.id);
      return seated(table, held);
    }
    if (payload.resume === true || table.seats.some((seat) => seat.token && seat.playerId === identity.playerId)) {
      return refuse("reconnect");
    }
    if (table.password && table.password !== password.value) return refuse(password.value ? "wrong_password" : "password");
    if (table.phase !== "waiting") return refuse("started");
    if (table.seats.length >= table.maxSeats) return refuse("full");
    leaveOtherRooms();
    leaveTable();
    const joined = tables.addHuman(table, { name: identity.playerName, playerId: identity.playerId, socketId: socket.id });
    if (!joined.ok) return joined;
    engine.sendState(table, { type: "joined" });
    return seated(table, joined.seat);
  });

  on("table:leave", "response", (payload) => leaveTable(LEAVE_BUTTONS.has(payload.via) ? `asked:${payload.via}` : "asked"));

  on("table:add", "response", (payload) => asHost((table) => {
    const model = payload.kind === "ai" ? ai?.find(payload.model) : null;
    if (payload.kind === "ai" && !model) return fail("ai_off");
    const added = tables.addBot(table, { model });
    if (!added.ok) return added;
    engine.sendState(table, { type: "joined" });
    if (model) engine.nameAi(table, added.seat);
    return null;
  }));

  // The host clears seats for others: bots, AI players, and people whose connection is gone.
  on("table:remove", "response", (payload) => asHost((table, host) => {
    const seat = table.seats.find((candidate) => candidate.playerId === payload.playerId);
    if (!seat || seat === host || (seat.kind === "human" && seat.socketId)) return fail("bad_request");
    tables.removeSeat(table, seat);
    engine.sendState(table);
    return null;
  }));

  on("table:password", "response", (payload) => asHost((table) => {
    const password = readText(payload.password, { label: "房间密码", max: INPUT_LIMITS.password });
    if (!password.ok) return fail("bad_request");
    table.password = password.value || null;
    engine.sendState(table);
    return null;
  }));

  on("table:open-hands", "response", (payload) => asHost((table) => {
    if (typeof payload.on !== "boolean") return fail("bad_request");
    table.openHands = payload.on;
    engine.sendState(table);
    return null;
  }));

  on("table:skills", "response", (payload) => asHost((table) => {
    if (typeof payload.on !== "boolean") return fail("bad_request");
    table.skillsOn = payload.on;
    engine.sendState(table);
    return null;
  }));

  on("table:start", "response", () => asHost((table, host) => engine.start(table, host.playerId)));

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
    const found = mine();
    if (!found) return fail("no_table");
    if (typeof payload.on !== "boolean") return fail("bad_request");
    return engine.setSkip(found.table, found.seat, payload.on);
  });

  on("table:again", "response", () => {
    const found = mine();
    return found ? engine.playAgain(found.table, found.seat.playerId) : fail("no_table");
  });

  socket.on("disconnect", () => {
    const found = mine();
    if (found) engine.disconnect(found.table, found.seat);
  });

  return { leaveTable };
}

module.exports = { registerTableHandlers };
