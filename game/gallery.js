"use strict";

const crypto = require("crypto");

const GALLERY_RULES = Object.freeze({
  SEATS: 3,
  CHAT_MAX: 120,
  /** Lines that a page gets when it opens the chat. */
  CHAT_KEEP: 80,
  RESULTS_KEEP: 60,
});

/**
 * The spectator seats of one room, 1v1 or multiplayer, and their chat. Whoever sits here sees
 * every hand, so nothing said here may ever reach somebody who still plays.
 *
 * `secret` is the host's choice, off by default and fixed once the match begins: then nobody who
 * watches, from here or after losing, is sent more than the whole table can see.
 */
class Gallery {
  constructor() {
    this.open = true;
    this.secret = false;
    this.watchers = [];
    this.chat = [];
    this.lineNo = 0;
    this.results = []; // 1v1 only; a multiplayer table keeps its own
  }

  get full() {
    return this.watchers.length >= GALLERY_RULES.SEATS;
  }

  get online() {
    return this.watchers.filter((watcher) => watcher.socketId);
  }

  add({ playerId, name, token, socketId }) {
    const watcher = {
      kind: "watcher",
      playerId: playerId || `P${crypto.randomBytes(5).toString("hex").toUpperCase()}`,
      name: name || `player${this.watchers.length + 1}`,
      token: token || crypto.randomBytes(12).toString("hex"),
      socketId,
      disconnectTimer: null,
      skip: false,
    };
    this.watchers.push(watcher);
    return watcher;
  }

  remove(watcher) {
    clearTimeout(watcher.disconnectTimer);
    watcher.disconnectTimer = null;
    this.watchers = this.watchers.filter((other) => other !== watcher);
  }

  bySocket(socketId) {
    return this.watchers.find((watcher) => watcher.socketId === socketId) || null;
  }

  byToken(playerId, token) {
    return token ? this.watchers.find((watcher) => watcher.playerId === playerId && watcher.token === token) || null : null;
  }

  byId(playerId) {
    return this.watchers.find((watcher) => watcher.playerId === playerId) || null;
  }

  /** What everybody in the room may know: who watches. */
  view() {
    return {
      open: this.open,
      secret: this.secret,
      seats: GALLERY_RULES.SEATS,
      watchers: this.watchers.map(({ playerId, name, socketId }) => ({ playerId, name, online: Boolean(socketId) })),
    };
  }

  /** Adds a line: { kind: "say", playerId, name, text } or something that happened on the table. */
  write(line) {
    const entry = { n: this.lineNo += 1, ...line };
    this.chat.push(entry);
    if (this.chat.length > GALLERY_RULES.CHAT_KEEP) this.chat.shift();
    return entry;
  }

  clearTimers() {
    this.watchers.forEach((watcher) => clearTimeout(watcher.disconnectTimer));
  }
}

/**
 * People coming to and leaving the spectator seats, the same for both kinds of room. What it
 * means for the room is up to the owner:
 * changed(room)  somebody came or went          returned(room)  somebody is back at the page
 * left(room)     a seat was given up for good   ttl(room)       how long a lost page may take
 */
class GalleryDesk {
  constructor({ io, logger, changed, returned, left, ttl }) {
    Object.assign(this, { io, logger, changed, returned, left, ttl });
  }

  note(room, watcher, message, extra = {}) {
    this.logger.info("GALLERY", message, { roomId: room.roomId, playerId: watcher.playerId, ...extra });
  }

  /** Why nobody can sit down here right now, or null. */
  refusal(room) {
    const { gallery } = room;
    if (!gallery.open) return "watch_off";
    if (!gallery.full) return null;
    return gallery.watchers.some((watcher) => this.canGiveWay(room, watcher)) ? null : "watch_full";
  }

  /** An empty chair whose page is gone may be taken, but not that of the host. */
  canGiveWay(room, watcher) {
    return !watcher.socketId && watcher.playerId !== (room.hostId || room.ownerPlayerId);
  }

  join(room, identity) {
    const { gallery } = room;
    if (gallery.full) {
      const gone = gallery.watchers.find((watcher) => this.canGiveWay(room, watcher));
      if (!gone) return null;
      gallery.remove(gone);
    }
    const watcher = gallery.add(identity);
    this.note(room, watcher, "坐进旁观席");
    return watcher;
  }

  reconnect(room, watcher, socketId) {
    clearTimeout(watcher.disconnectTimer);
    watcher.disconnectTimer = null;
    watcher.socketId = socketId;
    this.note(room, watcher, "旁观者重连");
    this.returned(room);
  }

  disconnect(room, watcher) {
    watcher.socketId = null;
    this.note(room, watcher, "旁观者掉线");
    clearTimeout(watcher.disconnectTimer);
    watcher.disconnectTimer = setTimeout(() => {
      watcher.disconnectTimer = null;
      if (!watcher.socketId && room.gallery.watchers.includes(watcher)) this.leave(room, watcher, "offline_timeout");
    }, this.ttl(room));
    watcher.disconnectTimer.unref?.();
    this.changed(room);
  }

  leave(room, watcher, reason = "asked") {
    this.note(room, watcher, "离开旁观席", { reason });
    room.gallery.remove(watcher);
    this.left(room);
  }

  /** The host asked somebody to go, or closed the spectator seats. */
  dismiss(room, watcher) {
    this.sendTo(watcher, "table:closed", { roomId: room.roomId, reason: "watch_removed" });
    this.leave(room, watcher, "removed");
  }

  /** Closing the seats also clears them. The host may stay: the room is theirs. */
  setOpen(room, on) {
    const { gallery } = room;
    gallery.open = on;
    if (!on) {
      const host = room.hostId || room.ownerPlayerId;
      gallery.watchers.filter((watcher) => watcher.playerId !== host).forEach((watcher) => {
        this.sendTo(watcher, "table:closed", { roomId: room.roomId, reason: "watch_removed" });
        gallery.remove(watcher);
      });
    }
    this.changed(room);
  }

  sendTo(viewer, name, payload) {
    if (viewer.socketId) this.io.to(viewer.socketId).emit(name, payload);
  }

  /** `readers`: everybody who may read along, never anybody who still plays. */
  write(room, line, readers = room.gallery.online) {
    const entry = room.gallery.write(line);
    readers.forEach((reader) => this.sendTo(reader, "table:chat", { roomId: room.roomId, line: entry }));
    return entry;
  }
}

module.exports = { Gallery, GalleryDesk, GALLERY_RULES };
