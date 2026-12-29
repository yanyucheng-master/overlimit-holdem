"use strict";

const { STYLES, decideLocally, viewEquity } = require("../bots/cardAwareBot");
const { think } = require("../multi/skills/bot");
const { thinkDuel } = require("../skills/duelAi");
const { readAiConfig } = require("./config");
const { buildMessages, buildNamingMessages } = require("./prompt");

const DAY_MS = 24 * 60 * 60 * 1000;
const FAILURES_BEFORE_PAUSE = 4;
const PAUSE_MS = 60_000;
const SAY_LIMIT = 80;
const VOICE_LIMIT = 80;
const NAMES_WANTED = 8;
const NAME_PATTERN = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ·'’-]{1,13}$/u;
// Thinking counts as output too, so leave room for it before the answer.
const MAX_TOKENS = 8_000;

/** The JSON object in the answer; some models wrap it in a code fence or put their thoughts first. */
function readJson(text) {
  const answer = String(text || "").replace(/<think>[\s\S]*?<\/think>/g, "");
  const from = answer.indexOf("{");
  const to = answer.lastIndexOf("}");
  if (from < 0 || to < from) return null;
  try {
    return JSON.parse(answer.slice(from, to + 1));
  } catch (_error) {
    return null;
  }
}

function cleanLine(text, limit = SAY_LIMIT) {
  if (typeof text !== "string") return "";
  return text.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, limit);
}

/** Turns the model's answer into a legal action, or null when it cannot be used. */
function readDecision(answer, legal, speech = false) {
  const word = typeof answer?.action === "string" ? answer.action.toLowerCase().replace(/[^a-z]/g, "") : "";
  // Other names for the same thing: opening is a "bet", and calling nothing is a check.
  const action = word === "bet" ? "raise" : word === "call" && legal.toCall === 0 ? "check" : word;
  if (!legal.actions.includes(action)) return null;
  const say = speech ? cleanLine(answer.say) : "";
  if (action !== "raise") return { action, say };
  const amount = Math.round(Number(answer.amount));
  if (!Number.isFinite(amount)) return null;
  return { action, amount: Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, amount)), say };
}

/**
 * The skill the model wants to use before it bets, or null. Seats and board places are counted
 * from 1 in the prompt. Anything unusable is dropped: the bet still stands.
 */
function readSkill(answer, view) {
  const wish = answer?.skill;
  const id = String(typeof wish === "string" ? wish : wish?.id || "").toUpperCase();
  if (!view.skills?.some((skill) => skill.id === id && skill.usable)) return null;
  const { seat, index, zone, card, own } = typeof wish === "object" ? wish : {};
  const place = (value) => (Number.isInteger(Number(value)) && value !== null && value !== "" ? Number(value) - 1 : undefined);
  return { id, target: { seat: place(seat), index: place(index), zone, card: typeof card === "string" ? toCode(card) : undefined, own: place(own) } };
}

const SUIT_LETTERS = { "♠": "S", "♥": "H", "♣": "C", "♦": "D" };
/** "10♠", "♠10" or "S10" as the engine writes it: "ST". */
function toCode(text) {
  const clean = text.trim().toUpperCase().replace(/[♠♥♣♦]/g, (sign) => SUIT_LETTERS[sign]).replace("10", "T");
  return /^[2-9TJQKA][SHCD]$/.test(clean) ? clean[1] + clean[0] : clean;
}

/** The nicknames a model made up, without any that cannot be shown at a table. */
function readCharacters(answer) {
  const seen = new Set();
  return (Array.isArray(answer?.players) ? answer.players : []).flatMap((entry) => {
    const name = cleanLine(entry?.name);
    if (!NAME_PATTERN.test(name) || seen.has(name)) return [];
    seen.add(name);
    return [{ name, style: STYLES[entry.style] ? entry.style : "steady", voice: cleanLine(entry.voice, VOICE_LIMIT) }];
  });
}

/** What a provider said about a refused request, without anything that could be part of a key. */
async function refusal(response) {
  const body = await response.json().catch(() => null);
  const message = String(body?.error?.message || body?.error?.type || body?.error || body?.base_resp?.status_msg || "");
  return `HTTP ${response.status} ${message.replace(/[\w*.-]{16,}/g, "…").slice(0, 160)}`.trim();
}

/** One model: its own daily count and its own pause, so trouble with one leaves the others playing. */
class ModelClient {
  constructor(config, { speech, logger, fetchImpl, now }) {
    this.config = config;
    this.speech = speech;
    this.logger = logger;
    this.fetch = fetchImpl;
    this.now = now;
    this.day = { startedAt: now(), used: 0 };
    this.failures = 0;
    this.pausedUntil = 0;
    this.rosters = new Map(); // locale -> promise of characters
  }

  get ready() {
    const now = this.now();
    if (now - this.day.startedAt >= DAY_MS) this.day = { startedAt: now, used: 0 };
    return now >= this.pausedUntil && (!this.config.dailyLimit || this.day.used < this.config.dailyLimit);
  }

  /** Sends one request and returns what `read` makes of the answer, or null when anything goes wrong. */
  async request(purpose, messages, effort, read) {
    const { config } = this;
    this.day.used += 1;
    const startedAt = this.now();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), config.timeoutMs);
    const details = () => ({ model: config.id, purpose, ms: this.now() - startedAt });
    try {
      const response = await this.fetch(`${config.baseUrl}/chat/completions`, {
        method: "POST",
        signal: abort.signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({ model: config.model, messages, max_tokens: MAX_TOKENS, reasoning_effort: effort, ...config.extra }),
      });
      if (!response.ok) throw new Error(await refusal(response));
      const body = await response.json();
      const result = read(readJson(body?.choices?.[0]?.message?.content));
      if (!result) throw new Error(`unusable answer (${body?.choices?.[0]?.finish_reason || "no reason"})`);
      this.failures = 0;
      this.logger.info("AI", "AI 已回应", {
        ...details(), tokensIn: body.usage?.prompt_tokens, tokensOut: body.usage?.completion_tokens,
      });
      return result;
    } catch (error) {
      this.failures += 1;
      if (this.failures >= FAILURES_BEFORE_PAUSE) {
        this.failures = 0;
        this.pausedUntil = this.now() + PAUSE_MS;
      }
      // Never log the request: its headers hold the key.
      this.logger.warn("AI", "AI 没有给出可用的回应", {
        ...details(), reason: abort.signal.aborted ? "timeout" : error?.message || "error",
      });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The characters this model made up for itself. Asked for once per language, then shared by all tables. */
  roster(locale) {
    if (!this.rosters.has(locale)) {
      const asked = this.ready
        ? this.request("names", buildNamingMessages(NAMES_WANTED, locale, this.speech), "low", (answer) => {
          const characters = readCharacters(answer);
          return characters.length ? characters : null;
        })
        : Promise.resolve(null);
      this.rosters.set(locale, asked);
      asked.then((characters) => { if (!characters) this.rosters.delete(locale); });
    }
    return this.rosters.get(locale);
  }
}

/**
 * Plays the AI seats. decide() always answers in time with something legal: when a model is
 * slow, failing, paused or over its daily limit, a local bot with the same style decides instead.
 */
class AiService {
  constructor({ logger, config = readAiConfig(), fetchImpl = globalThis.fetch, now = Date.now, random = Math.random }) {
    this.random = random;
    this.maxConcurrent = config.maxConcurrent;
    this.speech = config.speech;
    this.running = 0;
    this.clients = new Map(config.models
      .filter((model) => model.apiKey)
      .map((model) => [model.id, new ModelClient(model, { speech: config.speech, logger, fetchImpl, now })]));
  }

  /** The models that have a key, for the invite buttons. Empty: no AI players are offered. */
  get models() {
    return [...this.clients.values()].map(({ config: { id, name, short, tag } }) => ({ id, name, short, tag }));
  }

  find(modelId) {
    return this.models.find((model) => model.id === modelId) || null;
  }

  timeoutOf(modelId) {
    return this.clients.get(modelId)?.config.timeoutMs || 0;
  }

  /**
   * A nickname and playing style (and a way of talking) the model made up for itself, or null when it
   * did not come up with any. `takenNames` is read once the names are here.
   */
  async character(modelId, locale, takenNames) {
    const roster = await this.clients.get(modelId)?.roster(locale);
    const taken = new Set(takenNames());
    const free = (roster || []).filter((character) => !taken.has(character.name));
    return free[Math.floor(this.random() * free.length)] || null;
  }

  async decide(view, { model, character = null, locale, live = true }) {
    const client = this.clients.get(model);
    const equity = viewEquity(view, this.random);
    if (live && client?.ready && this.running < this.maxConcurrent) {
      this.running += 1;
      const decision = await client
        .request("turn", buildMessages(view, equity, character, locale, this.speech), client.config.effort, (answer) => {
          const read = readDecision(answer, view.legal, this.speech);
          const skill = read && readSkill(answer, view);
          return skill ? { ...read, skill } : read;
        })
        .finally(() => { this.running -= 1; });
      if (decision) return { ...decision, source: "ai" };
    }
    const style = STYLES[character?.style] || STYLES.steady;
    const plan = view.skills?.length ? (view.duel ? thinkDuel : think)(view, { style, random: this.random }) : decideLocally(view, { style, equity, random: this.random });
    return { ...plan, say: "", source: "local" };
  }
}

module.exports = { AiService, readDecision, readSkill, readCharacters };
