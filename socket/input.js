"use strict";

/** Checks on everything a page sends, shared by the 1v1 rooms and the multiplayer tables. */
const { GAME_MODE, isGameMode, normalizeGameMode } = require("../game/gameModes");
const { SKILL_MODE, isSkillMode, normalizeSkillMode } = require("../game/skillModes");

const INPUT_LIMITS = Object.freeze({
  roomId: 8,
  playerName: 16,
  password: 16,
  playerId: 64,
  reconnectToken: 128,
  skillId: 64,
  requestId: 64,
  chat: 120,
});

function readText(value, { label, max, required = false, uppercase = false } = {}) {
  if (value === undefined || value === null) {
    return required ? { ok: false, error: `${label}不能为空` } : { ok: true, value: "" };
  }
  if (typeof value !== "string") return { ok: false, error: `${label}格式错误` };
  const text = value.trim();
  if (required && !text) return { ok: false, error: `${label}不能为空` };
  if (text.length > max) return { ok: false, error: `${label}长度不能超过 ${max}` };
  if (/[\u0000-\u001f\u007f]/.test(text)) return { ok: false, error: `${label}包含非法字符` };
  return { ok: true, value: uppercase ? text.toUpperCase() : text };
}

function readGameMode(value) {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: GAME_MODE.STANDARD };
  }
  if (typeof value !== "string") return { ok: false, error: "游戏模式格式错误" };
  const normalized = value.trim().toLowerCase();
  if (!isGameMode(normalized)) return { ok: false, error: "不支持的游戏模式" };
  return { ok: true, value: normalizeGameMode(normalized) };
}

function readSkillMode(value) {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: SKILL_MODE.OFF };
  }
  if (typeof value !== "string") return { ok: false, error: "技能模式格式错误" };
  const normalized = value.trim().toLowerCase();
  if (!isSkillMode(normalized)) return { ok: false, error: "不支持的技能模式" };
  return { ok: true, value: normalizeSkillMode(normalized) };
}

function safePayload(payload) {
  return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
}

function parseIdentity(payload) {
  const playerName = readText(payload.playerName, {
    label: "昵称",
    max: INPUT_LIMITS.playerName,
  });
  if (!playerName.ok) return playerName;
  const playerId = readText(payload.playerId, {
    label: "玩家标识",
    max: INPUT_LIMITS.playerId,
  });
  if (!playerId.ok) return playerId;
  if (playerId.value && !/^[A-Za-z0-9_-]+$/.test(playerId.value)) {
    return { ok: false, error: "玩家标识格式错误" };
  }
  const reconnectToken = readText(payload.reconnectToken, {
    label: "重连凭证",
    max: INPUT_LIMITS.reconnectToken,
  });
  if (!reconnectToken.ok) return reconnectToken;
  return {
    ok: true,
    playerName: playerName.value,
    playerId: playerId.value || undefined,
    reconnectToken: reconnectToken.value || undefined,
  };
}

module.exports = { INPUT_LIMITS, readText, readGameMode, readSkillMode, safePayload, parseIdentity };
