"use strict";

function number(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

/** All settings come from the environment; the key must never be written into the repository. */
function readAiConfig(env = process.env) {
  return Object.freeze({
    apiKey: (env.GAME_AI_API_KEY || "").trim(),
    baseUrl: (env.GAME_AI_BASE_URL || "https://api.deepseek.com").trim().replace(/\/+$/, ""),
    model: (env.GAME_AI_MODEL || "deepseek-flash").trim(),
    thinking: env.GAME_AI_THINKING === "off" ? "off" : "low",
    timeoutMs: number(env.GAME_AI_TIMEOUT_MS, 8_000, 1_000, 25_000),
    dailyLimit: number(env.GAME_AI_DAILY_LIMIT, 2_000, 0, 1_000_000),
    maxConcurrent: number(env.GAME_AI_MAX_CONCURRENT, 8, 1, 64),
  });
}

module.exports = { readAiConfig };
