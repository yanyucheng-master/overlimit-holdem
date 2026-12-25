"use strict";

const { STYLES, decideLocally, viewEquity } = require("../bots/cardAwareBot");
const { readAiConfig } = require("./config");
const { PERSONAS, findPersona } = require("./personas");
const { buildMessages } = require("./prompt");

const DAY_MS = 24 * 60 * 60 * 1000;
const FAILURES_BEFORE_PAUSE = 4;
const PAUSE_MS = 60_000;
const SAY_LIMIT = 80;

/** First JSON object in the text; some models wrap it in a code fence. */
function readJson(text) {
  const from = String(text || "").indexOf("{");
  const to = String(text || "").lastIndexOf("}");
  if (from < 0 || to < from) return null;
  try {
    return JSON.parse(text.slice(from, to + 1));
  } catch (_error) {
    return null;
  }
}

function cleanLine(say) {
  if (typeof say !== "string") return "";
  return say.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, SAY_LIMIT);
}

/** Turns the model's answer into a legal action, or null when it cannot be used. */
function readDecision(answer, legal) {
  const word = typeof answer?.action === "string" ? answer.action.toLowerCase().replace(/[^a-z]/g, "") : "";
  // Other names for the same thing: opening is a "bet", and calling nothing is a check.
  const action = word === "bet" ? "raise" : word === "call" && legal.toCall === 0 ? "check" : word;
  if (!legal.actions.includes(action)) return null;
  const say = cleanLine(answer.say);
  if (action !== "raise") return { action, say };
  const amount = Math.round(Number(answer.amount));
  if (!Number.isFinite(amount)) return null;
  return { action, amount: Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, amount)), say };
}

/**
 * Plays the AI seats. decide() always answers in time with something legal: when the API is
 * off, slow, failing or over its daily limit, the same character's local bot decides instead.
 */
class AiService {
  constructor({ logger, config = readAiConfig(), fetchImpl = globalThis.fetch, now = Date.now, random = Math.random }) {
    this.logger = logger;
    this.config = config;
    this.fetch = fetchImpl;
    this.now = now;
    this.random = random;
    this.day = { startedAt: now(), used: 0 };
    this.running = 0;
    this.failures = 0;
    this.pausedUntil = 0;
  }

  /** Without a key the lobby does not offer AI players at all. */
  get available() {
    return Boolean(this.config.apiKey);
  }

  get timeoutMs() {
    return this.config.timeoutMs;
  }

  styleOf(personaId) {
    return findPersona(personaId)?.style || null;
  }

  /** A character that is not at the table yet, or null when all of them are. */
  pickPersona(takenIds) {
    const free = PERSONAS.filter((persona) => !takenIds.includes(persona.id));
    return free[Math.floor(this.random() * free.length)] || null;
  }

  canCall() {
    const now = this.now();
    if (now - this.day.startedAt >= DAY_MS) this.day = { startedAt: now, used: 0 };
    return this.available
      && now >= this.pausedUntil
      && this.day.used < this.config.dailyLimit
      && this.running < this.config.maxConcurrent;
  }

  async decide(view, { persona: personaId, locale, live = true }) {
    const persona = findPersona(personaId) || PERSONAS[0];
    const equity = viewEquity(view, this.random);
    if (live && this.canCall()) {
      const decision = await this.ask(view, equity, persona, locale);
      if (decision) return { ...decision, source: "ai" };
    }
    return { ...decideLocally(view, { style: STYLES[persona.style], equity, random: this.random }), say: "", source: "local" };
  }

  async ask(view, equity, persona, locale) {
    this.day.used += 1;
    this.running += 1;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), this.config.timeoutMs);
    try {
      const response = await this.fetch(`${this.config.baseUrl}/chat/completions`, {
        method: "POST",
        signal: abort.signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.config.apiKey}` },
        body: JSON.stringify({
          model: this.config.model,
          messages: buildMessages(view, equity, persona, locale),
          response_format: { type: "json_object" },
          // Thinking tokens count too, so leave room for a short thought before the answer.
          max_tokens: this.config.thinking === "off" ? 200 : 3000,
          ...(this.config.thinking === "off"
            ? { thinking: { type: "disabled" } }
            : { thinking: { type: "enabled" }, reasoning_effort: "low" }),
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      const decision = readDecision(readJson(body?.choices?.[0]?.message?.content), view.legal);
      if (!decision) throw new Error("unusable answer");
      this.failures = 0;
      return decision;
    } catch (error) {
      this.failures += 1;
      if (this.failures >= FAILURES_BEFORE_PAUSE) {
        this.failures = 0;
        this.pausedUntil = this.now() + PAUSE_MS;
      }
      // Never log the request: its headers hold the key.
      this.logger.warn("AI", "AI 决策失败，改由本地机器人代打", {
        reason: abort.signal.aborted ? "timeout" : error?.message || "error",
      });
      return null;
    } finally {
      clearTimeout(timer);
      this.running -= 1;
    }
  }
}

module.exports = { AiService, readDecision };
