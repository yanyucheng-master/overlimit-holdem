"use strict";

/**
 * The models a host can invite. `name` is what players see. Each one has its own environment
 * variables, all starting with `env`: _API_KEY, _BASE_URL, _MODEL, _EFFORT, _TIMEOUT_MS, _DAILY_LIMIT.
 * A model without a key is not offered. Keys must never be written into the repository.
 */
const MODELS = Object.freeze([
  {
    id: "deepseek", name: "DeepSeek V4.1 Flash", short: "DeepSeek", env: "GAME_AI",
    baseUrl: "https://api.deepseek.com", model: "deepseek-flash", effort: "low", timeoutMs: 12_000, dailyLimit: 2_000,
    extra: { thinking: { type: "enabled" }, response_format: { type: "json_object" } },
  },
  {
    // Accepts low / high / max only, so "high" is its middle level.
    id: "kimi", name: "Kimi K3.1 Pro", short: "Kimi", env: "GAME_AI_KIMI",
    baseUrl: "https://api.moonshot.cn/v1", model: "kimi-k3.1-pro", effort: "high", timeoutMs: 25_000, dailyLimit: 2_000,
    // Kimi Code membership keys may only be used in coding tools, not in a public game.
    refuseKey: /^sk-kimi-/,
  },
  {
    id: "minimax", name: "MiniMax M4", short: "MiniMax", env: "GAME_AI_MINIMAX",
    baseUrl: "https://api.minimaxi.com/v1", model: "MiniMax-M4", effort: "medium", timeoutMs: 25_000, dailyLimit: 2_000,
  },
  {
    id: "grok", name: "Grok 4.7", short: "Grok", env: "GAME_AI_GROK",
    baseUrl: "https://api.x.ai/v1", model: "grok-4.7", effort: "medium", timeoutMs: 25_000, dailyLimit: 0,
  },
]);
// A two-player turn lasts 30 seconds, so an answer has to be here before that.
const MAX_TIMEOUT_MS = 25_000;

function number(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function readAiConfig(env = process.env) {
  const text = (name, fallback = "") => (env[name] || "").trim() || fallback;
  return Object.freeze({
    maxConcurrent: number(env.GAME_AI_MAX_CONCURRENT, 8, 1, 64),
    // AI players play without talking. Set GAME_AI_SPEECH=on to let them say a line now and then.
    speech: text("GAME_AI_SPEECH").toLowerCase() === "on",
    models: MODELS.map((spec) => {
      const apiKey = text(`${spec.env}_API_KEY`);
      return Object.freeze({
        id: spec.id,
        name: spec.name,
        short: spec.short,
        extra: spec.extra || {},
        apiKey: spec.refuseKey?.test(apiKey) ? "" : apiKey,
        baseUrl: text(`${spec.env}_BASE_URL`, spec.baseUrl).replace(/\/+$/, ""),
        model: text(`${spec.env}_MODEL`, spec.model),
        effort: text(`${spec.env}_EFFORT`, spec.effort),
        timeoutMs: number(env[`${spec.env}_TIMEOUT_MS`], spec.timeoutMs, 1_000, MAX_TIMEOUT_MS),
        dailyLimit: number(env[`${spec.env}_DAILY_LIMIT`], spec.dailyLimit, 0, 1_000_000), // 0: no limit
      });
    }),
  });
}

module.exports = { readAiConfig };
