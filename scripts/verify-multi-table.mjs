/**
 * Multiplayer tables in a real browser: layout on every screen size, language and seat count,
 * then two pages playing a match through the real server. Starts its own server with a fake AI
 * provider, so it needs no key and spends nothing. Pictures go to MULTI_DIR when it is set.
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { chromiumLaunchOptions } = require("./playwright-runtime.js");
const { createAppServer } = require("../server/server.js");
const { AiService } = require("../game/ai/aiService.js");
const { readAiConfig } = require("../game/ai/config.js");
const { createDeck } = require("../utils/deck.js");
const { TABLE_SKILLS } = require("../game/multi/skills/catalog.js");
const { clearHand } = require("../game/multi/skills/rules.js");

const OUT = process.env.MULTI_DIR || "";
const SIZES = (process.env.MULTI_SIZES || "1920x1080,1440x900,1366x768,1280x720,1280x800,1024x768,2560x1080,768x1024,390x844,375x667,360x640,320x700,844x390,667x375")
  .split(",").map((size) => size.split("x").map(Number));
if (OUT) mkdirSync(OUT, { recursive: true });
const quiet = { info() {}, warn() {}, error: (...args) => { throw new Error(`server error: ${JSON.stringify(args)}`); } };
// What each pretend model calls itself.
const NAMES = {
  "deepseek-flash": [["深水老白", "Old Fathom"], ["一线天", "Thin Line"]], "kimi-k3.1-pro": [["月下客", "Moonlit"]], "kimi-k3.2-flash": [["快刀", "Quick Blade"]],
  "MiniMax-M4": [["铁算盘", "Iron Abacus"]], "MiniMax-M3.1-Flash": [["小算盘", "Pocket Abacus"]], "grok-4.7": [["火星浪人", "Mars Drifter"]],
  "qwen4-max": [["千面客", "Many Faces"]], "qwen3.8-flash": [["小千", "Little Qian"]],
};
const ai = new AiService({
  logger: quiet,
  // Players are silent by default; here they talk, so that the bubbles are looked at too.
  config: readAiConfig({ GAME_AI_SPEECH: "on", GAME_AI_API_KEY: "fake", GAME_AI_KIMI_API_KEY: "fake", GAME_AI_MINIMAX_API_KEY: "fake", GAME_AI_QWEN_API_KEY: "fake", GAME_AI_GROK_API_KEY: "fake" }),
  fetchImpl: async (_url, { body }) => {
    const { model, messages } = JSON.parse(body);
    const reply = (content) => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(content) } }] }) });
    if (messages.length === 1) {
      const zh = /昵称/.test(messages[0].content);
      return reply({ players: (NAMES[model] || []).map((name) => ({ name: zh ? name[0] : name[1], style: "steady", voice: zh ? "不紧不慢" : "Unhurried." })) });
    }
    const { legal, toCall } = JSON.parse(messages[1].content);
    const action = toCall ? (toCall > 200 && legal.includes("fold") ? "fold" : legal.includes("call") ? "call" : "allin") : "check";
    return reply({ action, say: "这池子越来越有意思了，你们都不走？" });
  },
});

let checks = 0;
const failures = [];
function check(condition, what) {
  checks += 1;
  if (!condition) failures.push(what);
}

const cards = Object.fromEntries(createDeck().map((card) => [card.code, card]));
const hand = (...codes) => codes.map((code) => cards[code]);

/**
 * A busy moment: everyone has bet, long names, big numbers, all the marks. "watching" and
 * "watched" are the same two moments for somebody who is out and sees every hand.
 */
const MARKS = [["BLOOD_BATTLE"], ["BLOOD_BATTLE", "LAST_ACT"], ["DESPERATION"], [], ["BOUNTY"], ["BLOOD_BATTLE"]];
/** What everybody holds: the longest names, at work, resting, and gone. */
const HELD = [["PROTOCOL_FULL_HOUSE", 0, "SPECTATE", 2], ["COUNTER", 3, "INTIMIDATION", 0], ["DESPERATION", 0, "SPECTATE", 2], ["INSURANCE", 0], ["DEFENSE", 2, "TAX", 5], ["ALIEN_CALL", 0, "BLOOD_BATTLE", 0]]
  .map(([a, x, b, y]) => [{ id: a, left: x }, ...(b ? [{ id: b, left: y }] : [])]);
/** Three spectators with the longest names there can be, and a chat with every kind of line. */
const GALLERY = { open: true, secret: false, seats: 3, watchers: ["WWWWWWWWWWWWWWWW", "夜鸦", "Midnight Raven"].map((name, i) => ({ playerId: `W${i}`, name, online: i !== 1 })) };
const LINES = [
  { n: 1, kind: "pick", seat: 1, skill: "PROTOCOL_FULL_HOUSE" }, { n: 2, kind: "say", playerId: "W0", name: "WWWWWWWWWWWWWWWW", text: "这把要打起来了，三个人都有牌，看谁先忍不住" },
  { n: 3, kind: "skill", seat: 0, skill: "CHEAT", status: "SUCCESS", from: "SA", to: "H7" }, { n: 4, kind: "skill", seat: 1, skill: "INTEL_ONE", status: "SUCCESS", zone: "hole", target: 0, card: "HA" },
  { n: 5, kind: "say", playerId: "W1", name: "夜鸦", text: "W".repeat(120) }, { n: 6, kind: "skill", seat: 1, skill: "NULLIFICATION", status: "FAILED" },
];
const INFO = Object.fromEntries(Object.values(TABLE_SKILLS).map(({ id, passive, big, once, rest }) => [id, { passive, big, once, rest }]));
const TILE = ({ id, left }, usable = false, why = left ? "rest" : INFO[id].passive ? "passive" : "turn") => ({ id, ...INFO[id], left, usable, why: usable ? null : why });
/** The same moment at a table with skills: full hands, marks, cards seen, a nullified card. */
function withSkills(state, moment) {
  const beside = moment.startsWith("gallery") || moment === "secret";
  const out = moment.startsWith("watch") || beside;
  const lines = [{ kind: "transfer", from: 0, to: 2, amount: 2500, back: false, skills: [{ seat: 2, id: "BLOOD_BATTLE" }] }, { kind: "execute", seat: 1, by: 2, skill: "SWEEP" }];
  const result = state.result && { ...state.result, skills: lines };
  if (state.duel) {
    // The only place that still has energy: a 1v1 match with its builds of four.
    const held = ["INTIMIDATION", "PROTOCOL_STRAIGHT_FLUSH", "NULLIFICATION", "DESPERATION"].map((id, at) => ({ id, cost: at % 2 ? 0 : 6, passive: at % 2 === 1, big: false, left: null, usable: false, why: null }));
    const shown = moment === "secret" ? held.slice(0, 1) : held;
    return {
      ...state, skillsOn: true, skillInfo: {}, result,
      magic: { energy: 0, cap: 8, skills: [], board: [], nullBoard: [4] },
      seats: state.seats.map((seat, i) => ({ ...seat, magic: { energy: 8, cap: 8, marks: i ? [] : ["BLOOD_BATTLE"], peek: [], known: shown.map((skill) => skill.id), held: shown, ...(moment === "secret" ? {} : { skills: held.map((skill) => skill.id) }) } })),
    };
  }
  return {
    ...state,
    skillsOn: true,
    skillInfo: INFO,
    magic: { skills: HELD[0].map((face) => TILE(face)), sealed: false, cap: 400, board: [], nullBoard: [4] },
    seats: state.seats.map((seat, i) => ({ ...seat, magic: {
      skills: HELD[i], marks: i === 0 ? ["SPECTATE", "BOUNTY", "DAGGER", "INSURANCE"] : MARKS[i], peek: i === 2 && !out ? ["CQ"] : [], ...(beside ? { held: HELD[i].map((face) => TILE(face)) } : {}),
    } })),
    result,
  };
}

function makeState(count, moment) {
  const names = ["一二三四五六七八", "WWWWWWWWWWWWWWWW", "火星来的浪人", "机器人", "Midnight Raven", "沉舟"];
  const kinds = ["human", "human", "ai", "bot", "ai", "human"];
  const models = [null, null, ai.find("minimax-flash"), null, ai.find("deepseek"), null]; // the longest name on a plate, then one with a stand-in
  const holes = [["SA", "HA"], ["SK", "DT"], ["CQ", "D8"], ["C3", "C4"], ["H9", "S9"], ["D2", "H7"]];
  const out = moment.startsWith("watch");
  const secret = moment === "secret";
  const beside = moment.startsWith("gallery") || secret; // in a spectator seat: everybody plays, and every card is open, or none
  const show = ["showdown", "watched", "galleryEnd"].includes(moment);
  const seats = Array.from({ length: count }, (_v, i) => ({
    playerId: `S${i}`, name: names[i], kind: kinds[i], model: models[i], naming: false, botNo: kinds[i] === "bot" ? 3 : 0,
    aiLive: kinds[i] === "ai" ? i !== 4 : null, takenOver: false, online: i !== 5, away: false, left: false,
    chips: out && i === 0 ? 0 : 12345 - i * 1111, place: out && i === 0 ? count : 0,
    status: out && i === 0 ? "out" : (show || out) && i === 1 ? "folded" : i === 2 ? "allin" : "active",
    streetBet: show || (out && i === 0) ? 0 : 1250, totalBet: show ? 0 : 2500,
    lastAction: { action: ["raise", "fold", "allin", "raise", "bet", "call"][i], to: 1250, paid: 1250 },
    hasCards: !out || i !== 0, cards: !secret && (beside || (out ? i !== 0 : i === 0 || (show && i !== 1))) ? hand(...holes[i]) : [],
  }));
  const id = "layout:1";
  return {
    roomId: "LAYOUT", seq: 1, serverNow: Date.now(), event: null, gameMode: "overdrive", phase: show ? "hand_end" : "river",
    gallery: { ...GALLERY, secret }, chat: out || beside, duel: beside && count === 2,
    openHands: true, watching: (out || beside) && !secret, skip: out || (beside && count > 2) ? { mine: true, votes: 1, needed: 2, on: false } : null,
    maxSeats: count, hasPassword: false, hostId: "S0", aiModels: ai.models, you: beside ? -1 : 0, handNo: 27, handId: "layout",
    blinds: { level: 4, small: 100, big: 200, handsLeft: 5, next: { level: 5, small: 150, big: 300 } },
    button: 1, smallBlind: 2 % count, bigBlind: count - 1, board: hand("SQ", "HQ", "DQ", "CT", "D5"),
    pot: 15000, pots: [{ amount: 9000, eligible: [0, 2] }, { amount: 4000, eligible: [0] }, { amount: 2000, eligible: [0] }], currentBet: 1250,
    revealed: show, paused: false, commitment: null,
    turn: show ? null : { seat: out ? count - 1 : 0, id, startedAt: Date.now(), deadline: Date.now() + 30000, legal: out || beside ? null : { actions: ["fold", "call", "raise", "allin"], toCall: 1250, minRaiseTo: 2500, maxRaiseTo: 12345, allInTo: 13595 } },
    result: show ? {
      handNo: 27, handId: "layout", reason: "showdown", pot: 15000, refund: null, board: hand("SQ", "HQ", "DQ", "CT", "D5"),
      pots: [{ amount: 11000, eligible: [0, 2], winners: [{ seat: 2, amount: 11000 }] }, { amount: 4000, eligible: [0], winners: [{ seat: 0, amount: 4000 }] }],
      hands: [{ seat: out && count > 2 ? 3 % count || 1 : 0, handName: "葫芦", category: 7, bestFive: ["SQ", "HQ", "DQ", "SA", "HA"] }, { seat: 2, handName: "四条", category: 8, bestFive: ["SQ", "HQ", "DQ", "CQ", "CT"] }],
      net: seats.map((_seat, i) => (i === 2 ? 8500 : -2500)), out: [],
    } : null,
    // Not the true hand but the longest name in English, to see that it fits.
    hint: out ? null : { handName: "三条", category: 4 }, seats: beside && !secret ? seats.map((seat) => ({ ...seat, hint: { handName: "三条", category: 4 } })) : seats,
  };
}

/** Everything that must stay readable: inside its area, not under something else, text not cut off. */
function auditLayout() {
  const problems = [];
  const box = (node) => node.getBoundingClientRect();
  const seen = (node) => node && box(node).width > 1 && getComputedStyle(node).visibility !== "hidden";
  const name = (node) => node.id || node.className || node.tagName;
  const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
  const page = document.documentElement;
  if (page.scrollWidth > innerWidth || page.scrollHeight > innerHeight + 1) problems.push(`page scrolls ${page.scrollWidth}x${page.scrollHeight}`);
  // Text is measured by its letters: a line that is as wide as its box covers nothing.
  const ink = (node) => {
    if (!node.matches(".mt-act, .mt-side-pots, #mt-result p, #mt-status, [data-stop]")) return box(node);
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getBoundingClientRect();
  };
  const all = (selector) => [...document.querySelectorAll(selector)];
  const parts = [
    ...all(".mt-seat").map((seat) => [`seat ${seat.dataset.slot}`, [...seat.querySelectorAll(".mt-plate, .mt-marks i, .mt-act:not(:empty), .mt-bet:not(.is-empty), .mt-pod-cards .card, .mt-magic > *")]]),
    ["center", all("#mt-board .card, #mt-pot, #mt-side-pots:not(:empty), #mt-result p")],
    ["yourself", all("#mt-self .player-console, #mt-self-cards .card, #mt-self-bet:not(.is-empty), #mt-self-net:not(:empty), #mt-skill-effects .effect-chip")],
    ["skills", all("#mt-energy-meter, #mt-skill-bar .skill-use-btn")],
    ["actions", all("#mt-status:not(:empty), #mt-clock:not(:empty), .mt-dock button:not(#btn-mt-chat-wide), .mt-dock input, #mt-chat-log")],
    ["bar", all("#screen-multi .table-bar button, #mt-blinds > *, #btn-settings, #mt-watchers")],
  ].map(([owner, nodes]) => ({ owner, nodes: nodes.filter(seen) }));
  parts.forEach(({ owner, nodes }, at) => {
    nodes.forEach((node, index) => {
      const own = ink(node);
      // A seat must not cover itself either: cards, plate, bet and note each have their own place.
      nodes.slice(index + 1).forEach((other) => {
        if (!node.contains(other) && overlap(own, ink(other))) problems.push(`${name(node)} covers ${name(other)} in ${owner}`);
      });
      if (own.left < -1 || own.right > innerWidth + 1 || own.top < -1 || own.bottom > innerHeight + 1) problems.push(`${name(node)} of ${owner} leaves the window`);
      parts.slice(at + 1).forEach((other) => other.nodes.forEach((theirs) => {
        if (overlap(own, ink(theirs))) problems.push(`${name(node)} of ${owner} covers ${name(theirs)} of ${other.owner}`);
      }));
    });
  });
  all(".mt-chips, .mt-model, .mt-act, .mt-bet, #mt-pot strong, .mt-dock .action-button b, .mt-dock .action-button small, #mt-self-hand, #mt-status, .mt-blinds, .mt-dock .bet-stops button, #mt-skill-bar .skill-use-name, #mt-energy-gain").forEach((node) => {
    if (seen(node) && node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== "inline") problems.push(`text cut off in ${name(node)}: ${node.textContent}`);
    if (seen(node) && parseFloat(getComputedStyle(node).fontSize) < 12) problems.push(`text too small in ${name(node)}`);
  });
  all(".mt-plate").forEach((plate) => {
    const chips = plate.querySelector(".mt-chips");
    [...plate.querySelectorAll(".mt-marks i")].filter(seen).forEach((mark) => {
      if (overlap(box(chips), box(mark))) problems.push(`the ${mark.textContent || mark.title} mark covers ${chips.textContent} in a plate`);
    });
  });
  // Nothing sticks out of a plate, and its name keeps some room. Phones hang the marks outside.
  all(".mt-plate, #mt-self .player-console").filter(seen).forEach((plate) => {
    const own = box(plate);
    const outside = [...plate.children].filter((part) => getComputedStyle(part).position === "absolute");
    [...plate.querySelectorAll("*")].filter((part) => !part.children.length && seen(part) && !part.matches(".sr-only") && !outside.some((other) => other.contains(part))).forEach((part) => {
      if (box(part).left < own.left + 2 || box(part).right > own.right - 2) problems.push(`${name(part)} sticks out of its plate: ${part.textContent}`);
    });
    const called = plate.querySelector("strong");
    if (called.clientWidth < Math.min(24, called.scrollWidth)) problems.push(`only ${called.clientWidth}px are left for the name ${called.textContent}`);
  });
  // The parts of the dock must not lie on top of each other either.
  const dock = all("#mt-status, #mt-clock, #mt-chat-log, .mt-dock button:not([data-stop], #btn-mt-chat-wide), .mt-dock input, #mt-raise-scale .bet-stops").filter(seen);
  dock.forEach((node, at) => dock.slice(at + 1).forEach((other) => {
    if (overlap(ink(node), ink(other))) problems.push(`${name(node)} covers ${name(other)} in the dock`);
  }));
  all(".mt-dock button:not([data-stop]), #screen-multi .table-bar button, #mt-skill-bar .skill-use-btn").forEach((node) => {
    if (!seen(node)) return;
    const own = box(node);
    if (own.height < 32) problems.push(`${name(node)} is only ${own.height}px high`);
    const top = document.elementFromPoint(own.left + own.width / 2, own.top + own.height / 2);
    if (!node.disabled && !node.contains(top)) problems.push(`${name(node)} is covered by ${top && name(top)}`);
  });
  return problems;
}

const server = createAppServer({ matchmakingAutoStart: false, ai, tableTiming: { DRAFT_END_MS: 60, SKILL_LINE_MS: 100, BOT_THINK_MS: 60, DEAL_MS: 60, STREET_MS: 60, ALL_IN_FX_MS: 60, RUNOUT_START_MS: 120, RUNOUT_STREET_MS: 60, FOLD_RESULT_MS: 250, SHOWDOWN_RESULT_MS: 500, SKIP_STEP_MS: 5, SKIP_RESULT_MS: 20 } });
await new Promise((resolve) => server.httpServer.listen(0, "127.0.0.1", resolve));
const BASE = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch(chromiumLaunchOptions({ headless: true }));

async function open(name, { width = 1280, height = 720, locale = "zh-CN", animation = "high" } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, locale: "zh-CN", hasTouch: width < 700, isMobile: width < 700 });
  await context.addInitScript(([locale, animation, name]) => {
    window.__OVERLIMIT_FX_SOFTWARE__ = true; // draw effects without a graphics card
    localStorage.setItem("abyss_ui_settings_v2", JSON.stringify({ language: locale, languageChosen: true, animation, sfx: 0, music: 0 }));
    if (!sessionStorage.getItem("abyss_player_name")) sessionStorage.setItem("abyss_player_name", name);
  }, [locale, animation, name]);
  const page = await context.newPage();
  page.on("pageerror", (error) => failures.push(`${name}: page error ${error.message}`));
  await page.goto(BASE);
  await page.waitForFunction(() => socket.connected);
  return page;
}
const shoot = (page, name) => (OUT ? page.screenshot({ path: path.join(OUT, `${name}.png`) }) : null);

async function layouts() {
  for (const [width, height] of SIZES) {
    for (const locale of ["zh-CN", "en-US"]) {
      const page = await open("layout", { width, height, locale, animation: "low" });
      for (const [count, skilled] of [2, 3, 4, 5, 6].flatMap((seats) => [[seats, false], [seats, true]])) {
        for (const moment of ["turn", "showdown", "watching", "watched", "gallery", "galleryEnd", "secret"]) {
          if (count === 2 && moment.startsWith("watch")) continue; // tables start with three seats
          await page.evaluate(([next, lines]) => {
            sessionStorage.setItem("overlimit_table_session_v1", JSON.stringify({ roomId: "LAYOUT", playerId: "S0", token: "x" }));
            state.playerId = "S0";
            window.OverlimitMultiTable.adoptSession();
            showScreen("multi");
            next.serverNow = Date.now();
            socket.listeners("table:state").forEach((listener) => listener(next));
            const names = next.seats.map((seat) => seat.name);
            lines.forEach((line) => socket.listeners("table:chat").forEach((listener) => listener({ roomId: "LAYOUT", line: { names, bots: names.map(() => 0), ...line } })));
            window.OverlimitMultiTable.relocalize();
          }, [skilled ? withSkills(makeState(count, moment), moment) : makeState(count, moment), skilled ? LINES : LINES.filter((line) => line.kind === "say")]);
          // Judge the resting layout, not a card that is still sliding in.
          await page.evaluate(() => document.getAnimations().forEach((animation) => {
            if (animation.effect.getComputedTiming().iterations !== Infinity) animation.finish();
          }));
          const problems = await page.evaluate(auditLayout);
          check(!problems.length, `${width}x${height} ${locale} ${count} seats${skilled ? " with skills" : ""} ${moment}: ${[...new Set(problems)].slice(0, 4).join("; ")}`);
          if (count === 6 || count === 4 || problems.length) await shoot(page, `layout-${width}-${locale}-${count}-${moment}${skilled ? "-skills" : ""}`);
        }
      }
      await page.context().close();
    }
  }
}

async function flow() {
  const host = await open("Host");
  const guest = await open("Guest", { width: 390, height: 844 });
  await host.click("#btn-open-multi");
  await host.click('[data-mt-seats="4"]');
  await host.click('[data-mt-mode="overdrive"]');
  await shoot(host, "flow-create");
  await host.click("#btn-mt-create");
  await host.locator("#mt-waiting").waitFor();
  const code = await host.locator("#mt-room-id").textContent();
  check(/^[A-Z2-9]{6}$/.test(code), `room code ${code}`);
  check(await host.locator("#btn-mt-start").isDisabled(), "cannot start alone");

  // The ordinary "join with a code" box also takes multiplayer codes.
  await guest.click("#btn-open-join");
  await guest.fill("#input-room", code);
  await guest.click("#btn-join");
  await guest.locator("#mt-waiting").waitFor();
  check(await guest.locator("#mt-guest-note").isVisible() && !await guest.locator("#btn-mt-start").isVisible(), "guests wait for the host");
  check((await host.locator("#mt-invite-list button").allTextContents()).join() === "机器人 练习用,DeepSeek V4.1 Flash,Kimi K3.1 Pro,Kimi K3.2 Flash,MiniMax M4,MiniMax M3.1 Flash,Qwen 4 Max,Qwen 3.8 Flash,Grok 4.7", "every model is offered by its real name");
  check(!await guest.locator("#mt-invite").isVisible(), "only the host can invite");
  await host.locator("#mt-invite-list button", { hasText: "Grok 4.7" }).click();
  await host.locator(".mt-row.is-ai", { hasText: "火星浪人" }).waitFor();
  check((await host.locator(".mt-row.is-ai small").textContent()) === "Grok 4.7", "the row shows the nickname and the model");
  await host.locator("#mt-invite-list button", { hasText: "机器人" }).click();
  await host.locator(".mt-row.is-bot").waitFor();
  check(await host.locator(".mt-row.is-empty").count() === 0, "all four seats are taken");
  check(await host.locator("#mt-invite-list button:not(:disabled)").count() === 0, "a full table takes no more guests");
  await shoot(host, "flow-waiting");
  await shoot(guest, "flow-waiting-guest");
  await host.click("#btn-mt-start");
  await Promise.all([host, guest].map((page) => page.locator("#mt-self-cards .card").nth(1).waitFor()));

  // Both people check or call when it is their turn, until the AI has said something.
  const autoplay = (page) => page.evaluate(() => {
    window.__auto = setInterval(() => {
      const call = document.querySelector('[data-mt-action="call"]');
      if (!call.disabled) call.click();
    }, 50);
  });
  await host.evaluate(() => { window.__results = []; socket.on("table:state", (next) => { if (next.event?.type === "result") window.__results.push([...document.querySelectorAll("#mt-result p")].map((line) => line.textContent)); }); });
  await autoplay(host);
  await autoplay(guest);
  await host.locator(".mt-say:not(.hidden)").first().waitFor({ timeout: 20000 });
  await shoot(host, "flow-say");
  await host.waitForFunction(() => window.__results.length > 0, null, { timeout: 20000 });
  check((await host.evaluate(() => window.__results))[0].every((line) => /赢得|平分|主池|边池/.test(line)), "the result names the winner and the amount");

  // A reload brings the guest back to the same seat.
  const before = await guest.evaluate(() => sessionStorage.getItem("overlimit_table_session_v1"));
  await guest.reload();
  await guest.waitForFunction(() => document.body.dataset.screen === "multi", null, { timeout: 8000 });
  check(await guest.evaluate(() => sessionStorage.getItem("overlimit_table_session_v1")) === before, "same seat after a reload");
  await autoplay(guest);

  // Leaving asks first, hands the seat to a bot, and does not come back.
  // A short match can be over by now; then the final dialog has the way out.
  await guest.evaluate(() => {
    const over = !document.getElementById("mt-over-modal").classList.contains("hidden");
    document.getElementById(over ? "btn-mt-over-leave" : "btn-mt-back").click();
    if (!document.getElementById("mt-leave-modal").classList.contains("hidden")) document.getElementById("btn-mt-leave").click();
  });
  await guest.waitForFunction(() => document.body.dataset.screen === "auth");
  await guest.reload();
  await guest.waitForFunction(() => socket.connected);
  await guest.waitForTimeout(300);
  check(await guest.evaluate(() => document.body.dataset.screen || "auth") === "auth", "a player who left stays in the lobby");

  await host.locator("#mt-over-modal:not(.hidden)").waitFor({ timeout: 240000 });
  await host.waitForFunction(() => /核对/.test(document.getElementById("mt-fairness").textContent) && !/正在/.test(document.getElementById("mt-fairness").textContent));
  const places = await host.locator("#mt-ranking li b").allTextContents();
  check(places.length === 4 && places[0] === "1" && !places.includes("0"), `final places ${places}`);
  check(await host.locator("#mt-fairness.is-bad").count() === 0, "every deck passes the check");
  await host.waitForTimeout(OUT ? 2200 : 0);
  await shoot(host, "flow-over");
  await host.click("#btn-mt-again");
  await host.locator("#mt-waiting:not(.hidden)").waitFor();
  check(await host.locator(".mt-row:not(.is-empty)").count() === 3, "the seat of the player who left is free again");
  await host.context().close();
  await guest.context().close();
}

/** Out of the match: what a spectator sees with people still playing, and once only bots are left. */
async function watching() {
  const host = await open("Host");
  const guest = await open("Guest", { width: 390, height: 844 });
  await host.click("#btn-open-multi");
  await host.click('[data-mt-seats="5"]');
  await host.click("#btn-mt-create");
  await host.locator("#mt-waiting").waitFor();
  const code = await host.locator("#mt-room-id").textContent();
  await guest.click("#btn-open-join");
  await guest.fill("#input-room", code);
  await guest.click("#btn-join");
  await guest.locator("#mt-waiting").waitFor();
  const theSwitch = (page) => page.locator("#btn-mt-open-hands");
  check(await theSwitch(host).getAttribute("aria-checked") === "true", "open hands start switched on");
  check(await theSwitch(guest).isDisabled(), "a guest sees the switch but cannot turn it");
  await theSwitch(host).click();
  await guest.waitForFunction(() => document.getElementById("btn-mt-open-hands").getAttribute("aria-checked") === "false");
  if (OUT) await guest.waitForTimeout(400);
  await shoot(guest, "watch-switch-off");
  await theSwitch(host).click();
  await guest.waitForFunction(() => document.getElementById("btn-mt-open-hands").getAttribute("aria-checked") === "true");
  for (let bot = 0; bot < 3; bot += 1) await host.locator("#mt-invite-list button", { hasText: "机器人" }).click();
  await host.locator(".mt-row.is-bot").nth(2).waitFor();
  await host.click("#btn-mt-start");
  await host.locator("#mt-self-cards .card").nth(1).waitFor();

  // Take chips away between two hands instead of waiting for luck.
  const table = server.tables.get(code);
  const bust = (index) => {
    const seat = table.seats[index];
    clearTimeout(table.timer);
    table.turn = null;
    table.seats.forEach((other) => { other.chips += other.totalBet; other.totalBet = 0; other.streetBet = 0; });
    table.seats[4].chips += seat.chips;
    Object.assign(seat, { chips: 0, place: table.seats.filter((other) => other.chips > 0).length + 1 });
    server.tableEngine.beginHand(table);
  };
  bust(1);
  await guest.locator("#mt-dock.is-watching").waitFor();
  await guest.waitForFunction(() => document.querySelectorAll(".mt-pod-cards.is-open").length === 4);
  check(/第 \d 名，旁观中/.test(await guest.locator("#mt-status").textContent()) && await guest.locator("#mt-chat").isVisible(), "whoever is out is told so and let into the chat");
  check(await host.locator("#mt-chat").isHidden(), "which the player still in does not have");
  check(await guest.locator("#btn-mt-skip").isHidden(), "no skipping while a person still plays");
  check(await host.locator(".mt-pod-cards.is-open").count() === 0, "the player still in sees nobody's cards");
  await shoot(guest, "watch-with-people");

  bust(0);
  for (const page of [host, guest]) await page.locator("#btn-mt-skip:not(.hidden)").waitFor();
  check(/0\/2/.test(await host.locator("#btn-mt-skip").textContent()), "the button counts the spectators");
  await shoot(host, "watch-bots");
  await shoot(guest, "watch-bots-phone");
  await host.click("#btn-mt-skip");
  await guest.waitForFunction(() => /1\/2/.test(document.getElementById("btn-mt-skip").textContent));
  await guest.click("#btn-mt-skip");
  await Promise.all([host, guest].map((page) => page.locator("#mt-over-modal:not(.hidden)").waitFor({ timeout: 60000 })));
  check(await guest.locator("#mt-fairness.is-bad").count() === 0, "every deck passes the check after skipping");
  await host.context().close();
  await guest.context().close();
}

/** A table with skills: the switch, the draft, using skills with and without a target, an effect on each kind. */
async function magic() {
  const host = await open("Host");
  const guest = await open("Guest", { width: 390, height: 844 });
  await host.click("#btn-open-multi");
  await host.click('[data-mt-seats="4"]');
  check(await host.locator('[data-mt-skills="off"]').getAttribute("aria-checked") === "true", "skills start switched off");
  await host.click('[data-mt-skills="on"]');
  check(/每 5 手抽一次技能，主动和被动轮流/.test(await host.locator("#mt-rule-note").textContent()), "the rules say how often skills come");
  await shoot(host, "skills-create");
  await host.click("#btn-mt-create");
  await host.locator("#mt-waiting").waitFor();
  const code = await host.locator("#mt-room-id").textContent();
  await guest.click("#btn-open-join");
  await guest.fill("#input-room", code);
  await guest.click("#btn-join");
  await guest.locator("#mt-waiting").waitFor();
  check(await guest.locator("#btn-mt-skills").getAttribute("aria-checked") === "true" && await guest.locator("#btn-mt-skills").isDisabled(), "guests see the switch but cannot turn it");
  for (let bot = 0; bot < 2; bot += 1) await host.locator("#mt-invite-list button", { hasText: "机器人" }).click();
  await host.locator(".mt-row.is-bot").nth(1).waitFor();
  await shoot(guest, "skills-waiting");
  await host.click("#btn-mt-start");

  for (const page of [host, guest]) await page.locator("#mt-draft-modal:not(.hidden) .mt-offer").nth(2).waitFor();
  if (OUT) await host.waitForTimeout(400);
  await shoot(host, "skills-draft");
  await shoot(guest, "skills-draft-phone");
  const wanted = await host.locator(".mt-offer").nth(1).getAttribute("data-skill");
  await host.locator(".mt-offer").nth(1).click();
  await host.locator(".mt-offer.is-picked").waitFor();
  await host.locator("#mt-draft-note", { hasText: "还有 1 人" }).waitFor({ timeout: 5000 }).catch(() => {});
  check(/还有 1 人/.test(await host.locator("#mt-draft-note").textContent()), "the draft says who is missing");
  await guest.locator(".mt-offer").first().click();
  await host.locator("#mt-self-cards .card").nth(1).waitFor();
  await host.locator("#mt-draft-modal").waitFor({ state: "hidden" });
  check(await host.locator(`[data-mt-skill="${wanted}"]`).count() === 1, "the skill that was picked is in the bar");
  check(await host.locator("#mt-energy-row").isHidden(), "there is no energy at this table");
  check(await host.locator(".mt-magic .mt-sign").count() === 3, "every other seat shows the skill it took");
  const seat = guest.locator('.mt-seat[data-seat="0"]');
  check(await seat.locator(`.mt-sign[data-skill="${wanted}"]`).count() === 1, "what somebody took is there for all to see");
  await seat.locator(".mt-skills-open").tap();
  await guest.locator("#mt-held-modal:not(.hidden) .mt-held").waitFor();
  if (OUT) await guest.waitForTimeout(400);
  await shoot(guest, "skills-held-phone");
  await guest.keyboard.press("Escape");
  await guest.locator("#mt-held-modal").waitFor({ state: "hidden" });

  // From here on the hand is set up, so that every skill gets its turn.
  const table = server.tables.get(code);
  const engine = server.tableEngine;
  const deal = (street, turn, held) => {
    clearTimeout(table.timer);
    const deck = createDeck();
    const take = (name) => deck.splice(deck.findIndex((card) => card.code === name), 1)[0];
    [["SA", "H7"], ["DQ", "C8"], ["S5", "D5"], ["HJ", "CJ"]].forEach((hole, at) => { table.seats[at].cards = hole.map(take); });
    table.board = ["S9", "HK", "D4", "C2", "SJ"].slice(0, { pre_flop: 0, flop: 3, turn: 4, river: 5 }[street]).map(take);
    Object.assign(table, { deck, phase: street, revealed: false, result: null, currentBet: 0, lastRaise: 50, issued: 0 });
    table.seats.forEach((seat) => Object.assign(seat, { status: "active", chips: 900, totalBet: 100, streetBet: 0, hasActed: false, lastAction: null, skills: [], spent: [] }));
    table.seats[turn].skills = held.map((id) => ({ id, ready: 1 }));
    clearHand(table);
    engine.setTurn(table, turn);
    clearTimeout(table.timer);
  };
  const effect = async (page, name) => {
    await page.locator(".skill-effect-instance").first().waitFor({ timeout: 4000 }).catch(() => {});
    check(await page.locator(".skill-effect-title").count() > 0, `${name} shows an effect`);
    if (OUT) { await page.waitForTimeout(900); await shoot(page, `skills-fx-${name}-1`); await page.waitForTimeout(500); await shoot(page, `skills-fx-${name}-2`); }
    await page.waitForFunction(() => !document.querySelector(".skill-effect-instance"), null, { timeout: 9000 });
  };
  const pressed = (page, id) => page.locator(`[data-mt-skill="${id}"]`).click();

  const sign = (page, index, id) => page.locator(`.mt-seat[data-seat="${index}"] .mt-sign[data-skill="${id}"]`);

  // More than two at once never happens in a match; here it saves a hand.
  deal("flop", 0, ["BLOOD_BATTLE", "BOUNTY", "INTEL_ONE"]);
  await host.locator('[data-mt-skill="BLOOD_BATTLE"].is-ready').waitFor();
  await pressed(host, "BLOOD_BATTLE");
  await guest.locator(".skill-effect-title", { hasText: "血战" }).waitFor();
  await effect(host, "BLOOD_BATTLE");
  check(/is-on/.test(await sign(guest, 0, "BLOOD_BATTLE").getAttribute("class")) && /is-resting/.test(await sign(guest, 0, "BLOOD_BATTLE").getAttribute("class")), "others see that Blood Battle is on, and that it rests");
  check(await host.locator('[data-mt-skill="BLOOD_BATTLE"] .mt-rest').textContent() === "2", "the tile counts the hands it rests");
  await pressed(host, "BOUNTY");
  await host.locator("#mt-target-modal:not(.hidden) .mt-choice-seat").nth(2).waitFor();
  await shoot(host, "skills-target-seat");
  await host.locator(".mt-choice-seat").first().click();
  await effect(guest, "BOUNTY");
  check(/被悬赏/.test(await guest.locator('#mt-skill-effects').textContent()), "the marked player is told");
  await pressed(host, "INTEL_ONE");
  check(await host.locator("#mt-target-modal .mt-choice-card").count() === 0, "Intel is about hole cards only");
  await host.locator("#mt-target-modal:not(.hidden) .mt-choice-seat").first().click();
  await host.locator(".mt-pod-cards .card[data-card-code]").first().waitFor();
  check(await guest.locator(".skill-effect-title", { hasText: "情报" }).count() === 0, "nobody else learns of a secret skill");
  check(!/is-resting/.test(await sign(guest, 0, "INTEL_ONE").getAttribute("class")), "nor that it rests, before the hand is over");
  await effect(host, "INTEL_ONE");

  deal("flop", 1, ["OPEN_CARD", "CHEAT"]);
  await guest.locator('[data-mt-skill="OPEN_CARD"].is-ready').waitFor();
  await guest.locator('[data-mt-skill="OPEN_CARD"]').tap();
  await effect(host, "OPEN_CARD");
  check(await host.locator(".mt-pod-cards.is-open").count() === 3, "one card of everybody lies open");
  await guest.locator('[data-mt-skill="CHEAT"]').tap();
  await guest.locator("#mt-target-modal:not(.hidden) .mt-choice-card").first().waitFor();
  await shoot(guest, "skills-target-cheat-phone");
  await guest.locator(".mt-choice").nth(1).locator(".mt-choice-card").first().click();
  await effect(guest, "CHEAT");

  // The victim of a swap sees both cards.
  deal("flop", 1, ["CHEAT"]);
  await guest.locator('[data-mt-skill="CHEAT"].is-ready').waitFor();
  await guest.locator('[data-mt-skill="CHEAT"]').tap();
  await guest.locator(".mt-choice").nth(2).locator(".mt-choice-seat").first().tap();
  await host.locator(".skill-effect-instance").first().waitFor();
  check(/换走了你的/.test(await host.locator(".skill-effect-instance").first().textContent()), "the victim is told what was taken");
  await effect(host, "CHEAT-told");

  deal("turn", 0, ["DESTINY", "TAX", "STEAL"]);
  Object.assign(table.seats[2], { status: "folded" });
  engine.sendState(table);
  await pressed(host, "DESTINY");
  await host.locator("#mt-target-modal:not(.hidden) .mt-choice-code").nth(51).waitFor();
  if (OUT) await host.waitForTimeout(400);
  await shoot(host, "skills-target-destiny");
  await host.locator(".mt-choice-code", { hasText: "♥2" }).click();
  await effect(host, "DESTINY");
  check(await host.locator("#mt-board .mt-ghost").getAttribute("data-card-code") === "H2", "the named river waits in its place");
  await pressed(host, "TAX");
  await effect(host, "TAX");
  check(await host.locator("#mt-self-chips").textContent() === "950", "one player had folded, one pays");
  await pressed(host, "STEAL");
  await host.locator(".mt-choice-seat").first().click();
  await effect(guest, "STEAL");

  // Counter stops what is aimed at its owner, in front of everybody.
  deal("flop", 0, ["STEAL"]);
  table.seats[1].skills = [{ id: "COUNTER", ready: 1 }];
  engine.sendState(table);
  await pressed(host, "STEAL");
  await host.locator(".mt-choice-seat").first().click();
  await guest.locator(".skill-effect-title", { hasText: "反制" }).waitFor();
  await effect(guest, "COUNTER");
  check(await host.locator("#mt-self-chips").textContent() === "900", "and the thief gets nothing");

  deal("pre_flop", 0, ["LAST_ACT", "DAGGER"]);
  Object.assign(table.seats[1], { chips: 200, handStartChips: 300 });
  engine.sendState(table);
  await pressed(host, "LAST_ACT");
  await effect(guest, "LAST_ACT");
  await pressed(host, "DAGGER");
  check(await host.locator(".mt-choice-seat").count() === 1, "the dagger points only at whoever is poor enough");
  await host.locator(".mt-choice-seat").click();
  await effect(guest, "DAGGER");
  check(/被匕首指着/.test(await guest.locator("#mt-skill-effects").textContent()), "the target knows");

  deal("pre_flop", 0, ["RETREAT"]);
  await host.locator('[data-mt-skill="RETREAT"].is-ready').waitFor();
  await pressed(host, "RETREAT");
  await host.locator('[data-mt-skill="RETREAT"].is-armed').waitFor();
  await host.locator('[data-mt-action="fold"]').click();
  await host.waitForFunction(() => document.getElementById("mt-self-chips").textContent === "1,000");
  check(true, "retreating returns the whole stake");

  // Nobody folds under Intimidation, and nobody goes above the limit.
  deal("pre_flop", 0, ["INTIMIDATION"]);
  await host.locator('[data-mt-skill="INTIMIDATION"].is-ready').waitFor();
  await pressed(host, "INTIMIDATION");
  await effect(guest, "INTIMIDATION");
  check(await host.locator('[data-mt-action="fold"]').isDisabled() && await host.locator('[data-mt-action="allin"]').isDisabled(), "folding and All In are off");
  check(/上限 200/.test(await host.locator("#mt-skill-effects").textContent()), "the limit is on the table");
  await shoot(host, "skills-fear");
  await shoot(guest, "skills-fear-phone");
  deal("flop", 0, ["FAIRNESS"]);
  await host.locator('[data-mt-skill="FAIRNESS"].is-ready').waitFor();
  await pressed(host, "FAIRNESS");
  await effect(guest, "FAIRNESS");
  check(/技能已封锁/.test(await guest.locator("#mt-skill-effects").textContent()), "everybody sees that skills are off");

  // Best Audience: out at once, and asked at the end.
  deal("pre_flop", 1, ["SPECTATE"]);
  await guest.locator('[data-mt-skill="SPECTATE"].is-ready').waitFor();
  await guest.locator('[data-mt-skill="SPECTATE"]').tap();
  await effect(guest, "SPECTATE");
  check(table.seats[1].status === "folded", "the audience has folded");
  clearTimeout(table.timer);
  Object.assign(table, { phase: "river", board: ["S9", "HK", "D4", "C2", "SJ"].map((name) => cards[name]) });
  table.seats.forEach((seat, at) => { if (at !== 1) Object.assign(seat, { hasActed: true, streetBet: 100, totalBet: 300, chips: 700 }); });
  table.currentBet = 100;
  engine.advance(table, 3);
  await guest.locator('[data-mt-action="call"]:not(:disabled)', { hasText: "入场" }).waitFor({ timeout: 6000 });
  check(/要入场摊牌吗/.test(await guest.locator("#mt-status").textContent()) && await guest.locator("#mt-call-amount").textContent() === "200", "the audience is asked, with the price");
  check(/等观众决定/.test(await host.locator("#mt-status").textContent()), "the others wait");
  await shoot(guest, "skills-entry-phone");
  await guest.locator('[data-mt-action="call"]').tap();
  await host.locator("#mt-result .mt-skill-line, .mt-dock-result:not(:empty), #mt-result:not(:empty)").first().waitFor({ timeout: 8000 });
  check(table.result?.hands.some((entry) => entry.seat === 1), "and is there at the showdown");

  // The rest of the match by itself: people take what they get and call.
  clearTimeout(table.timer);
  table.seats.forEach((seat) => Object.assign(seat, { chips: 1000, totalBet: 0, streetBet: 0, skills: [], spent: [], cover: 0 }));
  Object.assign(table, { draftedFor: 0, turn: null, entry: null, issued: 0 });
  engine.beginHand(table);
  for (const page of [host, guest]) {
    await page.evaluate(() => {
      window.__lines = [];
      socket.on("table:state", (next) => { if (next.event?.type === "result") window.__lines.push(...[...document.querySelectorAll("#mt-result .mt-skill-line")].map((line) => line.textContent)); });
      setInterval(() => {
        document.querySelector("#mt-draft-modal:not(.hidden) .mt-offer:not(:disabled)")?.click();
        const ready = document.querySelector("#mt-skill-bar .skill-use-btn.is-ready");
        if (ready && document.getElementById("mt-target-modal").classList.contains("hidden") && Math.random() < 0.3) ready.click();
        const option = [...document.querySelectorAll("#mt-target-modal:not(.hidden) #mt-target-body button:not(:disabled):not([aria-pressed])")];
        if (option.length) option[Math.floor(Math.random() * option.length)].click();
        else if (!document.getElementById("mt-target-modal").classList.contains("hidden")) document.getElementById("btn-mt-target-close").click();
        const call = document.querySelector('[data-mt-action="call"]');
        if (!call.disabled && Math.random() < 0.6) call.click();
      }, 60);
    });
  }
  await host.locator("#mt-over-modal:not(.hidden)").waitFor({ timeout: 240000 });
  const lines = await host.evaluate(() => window.__lines);
  check(lines.every((line) => !/undefined|missing|NaN|\{/.test(line)), `result lines read well: ${lines.find((line) => /undefined|missing|NaN|\{/.test(line))}`);
  await host.waitForFunction(() => /核对/.test(document.getElementById("mt-fairness").textContent) && !/正在/.test(document.getElementById("mt-fairness").textContent));
  check(await host.locator("#mt-fairness.is-bad").count() === 0, "every deck passes the check, skills or not");
  check(await host.evaluate(() => window.OverlimitI18n.missingKeys.length) === 0, `no text is missing: ${await host.evaluate(() => window.OverlimitI18n.missingKeys.join())}`);
  check(await host.locator("#mt-skills").isHidden(), "the bar leaves with the match");
  await host.context().close();
  await guest.context().close();
}

/** Leaving (or being thrown out) is not final: the same device gets its seat back with the room code. */
async function comeback() {
  const host = await open("Host");
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "zh-CN", hasTouch: true, isMobile: true });
  // No name is put in by the script here: what a reopened page shows is what was really kept.
  await context.addInitScript(() => {
    window.__OVERLIMIT_FX_SOFTWARE__ = true;
    localStorage.setItem("abyss_ui_settings_v2", JSON.stringify({ language: "zh-CN", languageChosen: true, animation: "low", sfx: 0, music: 0 }));
  });
  const visit = async () => {
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(`comeback: page error ${error.message}`));
    await page.goto(BASE);
    await page.waitForFunction(() => socket.connected);
    return page;
  };
  const join = async (page, code) => {
    await page.click("#btn-open-join");
    await page.fill("#input-room", code);
    await page.click("#btn-join");
  };
  let guest = await visit();
  await host.click("#btn-open-multi");
  await host.click('[data-mt-seats="3"]');
  await host.click("#btn-mt-create");
  await host.locator("#mt-waiting").waitFor();
  const code = await host.locator("#mt-room-id").textContent();
  await guest.click("#btn-edit-name");
  await guest.fill("#nickname-input", "アメリカ人");
  await guest.click("#btn-save-name");
  await join(guest, code);
  await guest.locator("#mt-waiting").waitFor();
  await host.locator("#mt-invite-list button", { hasText: "机器人" }).click();
  await host.locator(".mt-row.is-bot").waitFor();
  await host.click("#btn-mt-start");
  await guest.locator("#mt-self-cards .card").nth(1).waitFor();

  await guest.click("#btn-mt-back");
  check(/用这台设备输入房间号/.test(await guest.locator("#mt-leave-body").textContent()), "the dialog says the seat can be taken back");
  await shoot(guest, "comeback-leave");
  await guest.click("#btn-mt-leave");
  await guest.waitForFunction(() => document.body.dataset.screen === "auth");
  await host.waitForFunction(() => document.getElementById("mt-seats").textContent.includes("已离开"));
  check(!/\{count\}/.test(await host.locator("#mt-seats").textContent()), "the seat of a leaver reads well");
  await guest.close();

  guest = await visit();
  await join(guest, code);
  await guest.waitForFunction(() => document.body.dataset.screen === "multi", null, { timeout: 8000 });
  await guest.locator("#mt-self-cards").waitFor();
  await host.waitForFunction(() => !document.getElementById("mt-seats").textContent.includes("已离开"), null, { timeout: 8000 });
  check(true, "back in the same seat after closing the page");
  await shoot(guest, "comeback-back");

  // The end of the match offers to keep the name; asked for here without playing a whole match.
  await host.click("#btn-mt-back");
  check(/用这台设备输入房间号/.test(await host.locator("#mt-leave-body").textContent()), "with another person there, the host can come back too");
  await host.click("#btn-mt-stay");
  await guest.evaluate(() => {
    document.getElementById("mt-over-modal").classList.remove("hidden");
    showKeepName(document.getElementById("btn-mt-keep-name"), "アメリカ人");
  });
  await shoot(guest, "comeback-over");
  await guest.click("#btn-mt-keep-name");
  check(await guest.locator("#btn-mt-keep-name").isDisabled(), "the button shows the name is kept");
  check((await guest.locator("#btn-mt-keep-name").textContent()) === "昵称已保存", "and says so");
  await guest.close();
  const later = await visit();
  check((await later.locator("#lobby-player-name").textContent()) === "アメリカ人", "the kept name is there on a new page");
  await host.context().close();
  await context.close();
}

async function duel() {
  await duelWithSkills();
  const page = await open("Duel");
  await page.click('[data-room-action="create"]');
    await page.click("#btn-duel-create");
  const invites = page.locator("#wait-ai-models button");
  await invites.first().waitFor();
  check(await invites.count() === 8, "1v1 offers every model");
  await shoot(page, "duel-waiting");
  await invites.filter({ hasText: "Kimi K3.1 Pro" }).click();
  await page.waitForFunction(() => document.body.dataset.screen === "game" && state.handNo === 1);
  await page.evaluate(() => setInterval(() => {
    const button = document.querySelector('#screen-game [data-action="check"]:not(.hidden):not(:disabled), #screen-game [data-action="call"]:not(.hidden):not(:disabled)');
    button?.click();
  }, 60));
  await page.locator("#opponent-say:not(.hidden)").waitFor({ timeout: 15000 });
  check((await page.locator("#opponent-name").textContent()) === "月下客", "the AI opponent shows its nickname");
  check((await page.locator("#opponent-connection").textContent()).includes("Kimi K3.1 Pro"), "and which model it is");
  await shoot(page, "duel-say");
  await page.context().close();
}

/** Invite buttons whose words touch or cross their border, or that stick out of the window. */
const tightInvites = (page, list) => page.evaluate((list) => [...document.querySelectorAll(`${list} button`)].filter((button) => {
  const box = button.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(button);
  const words = [...range.getClientRects()].filter((rect) => rect.width);
  return box.right > innerWidth || words.some((rect) => rect.left < box.left + 1 || rect.right > box.right - 1);
}).map((button) => button.textContent), list);

/** The host's waiting room with every model on offer, on every screen. */
async function inviteList() {
  for (const [width, height] of SIZES) {
    for (const locale of ["zh-CN", "en-US"]) {
      const page = await open("Host", { width, height, locale, animation: "low" });
      await page.click("#btn-open-multi");
      await page.click("#btn-mt-create");
      await page.locator("#mt-invite-list button").nth(8).waitFor();
      const tight = await tightInvites(page, "#mt-invite-list");
      check(!tight.length, `${width}x${height} ${locale}: these invitations are too narrow: ${tight}`);
      await page.locator("#mt-invite").scrollIntoViewIfNeeded();
      await shoot(page, `invites-${width}-${locale}`);
      await page.context().close();
    }
  }
}

/** An AI player in a room with skills: it brings a hidden build, and uses it. */
async function duelWithSkills() {
  for (const [width, height] of SIZES) {
    const page = await open("Room", { width, height, animation: "low" });
    await page.evaluate(() => {
      localStorage.setItem("abyss_skill_loadout_v2", JSON.stringify(["DEEP_BREATH", "BLOOD_BATTLE"]));
    });
    await page.reload();
    await page.waitForFunction(() => socket.connected);
    await page.evaluate(() => setSkillMode("abyss"));
    await page.click('[data-room-action="create"]');
    await page.click("#btn-duel-create");
    const invites = page.locator("#wait-ai-models button");
    await invites.first().waitFor();
    check(await invites.count() === 8, `${width}x${height}: a room with skills offers every model`);
    const tight = await tightInvites(page, "#wait-ai-models");
    check(!tight.length && !await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), `${width}x${height}: the invitations fit ${tight}`);
    await shoot(page, `duel-skills-waiting-${width}`);
    if (width === SIZES[0][0]) {
      await invites.filter({ hasText: "Grok 4.7" }).click();
      await page.waitForFunction(() => document.body.dataset.screen === "game" && state.handNo === 1);
      check(await page.evaluate(() => getOpponent().skills.loadoutConfirmed && !getOpponent().skills.equippedSkillIds), "its build is there, but hidden");
      await page.evaluate(() => setInterval(() => {
        document.querySelector('#screen-game [data-action="check"]:not(.hidden):not(:disabled), #screen-game [data-action="call"]:not(.hidden):not(:disabled)')?.click();
      }, 60));
      await page.waitForFunction(() => state.handNo >= 2, null, { timeout: 60000 });
      await shoot(page, "duel-skills");
    }
    await page.context().close();
  }
}

/** The spectator seats: a host who watches, both kinds of room, the chat, and changing places. */
async function gallery() {
  const host = await open("Host");
  const phone = await open("Phone", { width: 390, height: 844 });
  const player = await open("Player");
  const enter = async (page, code, button) => {
    await page.click("#btn-open-join");
    await page.fill("#input-room", code);
    await page.click(button);
  };
  const talk = async (page, text) => {
    await page.fill("#mt-chat-input", text);
    await page.press("#mt-chat-input", "Enter");
  };

  // A table with skills whose host sits beside it.
  await host.click("#btn-open-multi");
  await host.click('[data-mt-seats="3"]');
  await host.click('[data-mt-skills="on"]');
  await host.click('[data-mt-place="watch"]');
  check(await host.locator("#btn-mt-practice").isHidden(), "practising is for players");
  await shoot(host, "gallery-create");
  await host.click("#btn-mt-create");
  await host.locator("#mt-waiting").waitFor();
  const code = await host.locator("#mt-room-id").textContent();
  check(await host.locator("#mt-host-tools").isVisible() && await host.locator(".mt-row:not(.is-empty)").count() === 0, "the host runs the room without a seat in it");
  await enter(player, code, "#btn-join");
  await player.locator("#mt-waiting").waitFor();
  for (let bot = 0; bot < 2; bot += 1) await host.locator("#mt-invite-list button", { hasText: "机器人" }).click();
  await host.locator("#btn-mt-start:not(:disabled)").waitFor();
  await enter(phone, code, "#btn-join-watch");
  await phone.locator("#mt-gallery li").nth(1).waitFor();
  await shoot(host, "gallery-waiting");
  await shoot(phone, "gallery-waiting-phone");
  await host.click("#btn-mt-start");
  await player.locator("#mt-draft-modal:not(.hidden) .mt-offer").first().click();
  await phone.waitForFunction(() => document.querySelectorAll("#mt-seats .mt-pod-cards.is-open").length === 2 && document.querySelectorAll("#mt-self-cards .card[data-card-code]").length === 2);
  check(await phone.locator("#mt-skill-bar .skill-use-btn").count() === 1 && await phone.locator("#mt-seats .mt-sign").count() >= 2, "the skills everybody holds are shown");
  await phone.fill("#mt-chat-input", "这把有戏");
  await phone.click("#btn-mt-chat-send");
  await phone.waitForFunction(() => document.getElementById("mt-chat-input").value === "");
  await talk(host, "看好左边");
  await phone.locator(".chat-say", { hasText: "看好左边" }).waitFor();
  await host.locator(".chat-say", { hasText: "这把有戏" }).waitFor();
  check(await host.locator(".chat-event.is-pick").count() === 3, "the chat tells who took which skill");
  check(/2 人旁观：Host、Phone/.test(await player.locator("#mt-watchers").getAttribute("title")), "the player sees who watches");
  check(await player.locator("#mt-chat").isHidden() && !(await player.locator("body").textContent()).includes("这把有戏"), "the player gets nothing of the chat");
  check(await player.locator("#mt-seats .mt-pod-cards.is-open").count() === 0, "nor any cards");
  await host.click("#btn-mt-chat-wide");
  await shoot(host, "gallery-chat-wide");
  await host.keyboard.press("Escape");
  await phone.reload();
  await phone.locator(".chat-say", { hasText: "这把有戏" }).waitFor({ timeout: 8000 });
  await shoot(phone, "gallery-phone");
  await player.click("#btn-mt-back");
  await player.click("#btn-mt-leave");
  await player.waitForFunction(() => document.body.dataset.screen === "auth");
  await host.locator("#btn-mt-skip:not(.hidden)").waitFor();
  check(server.tables.get(code), "the match goes on for the spectators");
  for (const page of [host, phone]) await page.click("#btn-mt-skip");
  await phone.locator("#mt-over-modal:not(.hidden)").waitFor({ timeout: 60000 });
  check(await phone.locator("#btn-mt-again").isHidden() && await host.locator("#btn-mt-again").isVisible(), "only the host opens the room again");
  for (const page of [host, phone]) await page.click("#btn-mt-over-leave");

  // The same with the secret match switched on: backs only, for the spectator as for everybody.
  await host.click("#btn-open-multi");
  await host.click('[data-mt-seats="3"]');
  await host.click('[data-mt-place="watch"]');
  await host.click("#btn-mt-create");
  await host.locator("#mt-waiting").waitFor();
  for (let bot = 0; bot < 3; bot += 1) await host.locator("#mt-invite-list button", { hasText: "机器人" }).click();
  await host.locator("#btn-mt-start:not(:disabled)").waitFor();
  check(await host.locator('#mt-gallery [data-part="secret"]').getAttribute("aria-checked") === "false", "a match is not secret unless the host says so");
  await host.click('#mt-gallery [data-part="secret"]');
  await host.locator('#mt-gallery [data-part="secret"][aria-checked="true"]').waitFor();
  check(await host.locator("#btn-mt-open-hands").isDisabled(), "it overrules open hands");
  await shoot(host, "gallery-secret-waiting");
  await host.click("#btn-mt-start");
  await host.waitForFunction(() => document.querySelectorAll("#mt-self-cards .card").length === 2);
  check(await host.locator("#mt-self-cards .card[data-card-code], #mt-seats .card[data-card-code]").count() === 0, "no hand is shown in a secret match");
  await shoot(host, "gallery-secret");
  await host.click("#btn-mt-back");
  await host.waitForFunction(() => document.body.dataset.screen === "auth");

  // 1v1: from the seat to the one beside it and back, then a match between friends.
  await host.click('[data-room-action="create"]');
  await shoot(host, "gallery-duel-create");
  await host.click("#btn-duel-create");
  await host.waitForFunction(() => document.getElementById("wait-room-id").textContent.length === 6);
  const duelCode = await host.locator("#wait-room-id").textContent();
  await enter(phone, duelCode, "#btn-join-watch");
  await host.locator("#wait-gallery li", { hasText: "Phone" }).waitFor();
  await host.locator("#wait-gallery .watch-move").click();
  await host.locator("#mt-host-tools:not(.hidden)").waitFor();
  await host.locator("#mt-gallery .watch-move").click();
  await host.locator("#screen-wait.active").waitFor();
  await host.locator("#wait-password-panel:not(.hidden)").waitFor();
  check(true, "a host who changes places twice is still the host");
  await enter(player, duelCode, "#btn-join");
  await phone.waitForFunction(() => document.querySelectorAll("#mt-seats .is-open .card, #mt-self-cards .card").length === 4);
  check(await host.locator("#opponent-cards .card[data-card-code]").count() === 0, "the players still see backs");
  await player.locator("#game-watchers:not(.hidden)").waitFor();
  check(/1 人旁观：Phone/.test(await player.locator("#game-watchers").getAttribute("title")), "and who watches");
  await shoot(phone, "gallery-duel-phone");
  const late = await open("Late");
  await enter(late, duelCode, "#btn-join");
  await late.locator("#watch-offer-modal:not(.hidden)").waitFor();
  await late.click("#btn-watch-offer-go");
  await late.locator("#mt-play:not(.hidden)").waitFor();
  check(true, "a full room offers a spectator seat");
  await late.context().close();
  await player.context().close();
  await phone.click("#btn-mt-back");
  await phone.waitForFunction(() => document.body.dataset.screen === "auth");
  await host.click("#btn-back-game");
  await host.click("#btn-leave-confirm");

  // Two AI players with skills. Then every skill there is, as the chat would report it.
  await host.waitForFunction(() => document.body.dataset.screen === "auth");
  await host.evaluate(() => setSkillMode("abyss"));
  await host.click('[data-room-action="create"]');
  await host.click('[data-duel-place="watch"]');
  await host.click("#btn-duel-create");
  await host.locator("#mt-invite-list button", { hasText: "Grok 4.7" }).click();
  await host.locator(".mt-row.is-ai").waitFor();
  await host.locator("#mt-invite-list button", { hasText: "DeepSeek" }).click();
  await host.locator("#btn-mt-start:not(:disabled)").waitFor();
  await host.click("#btn-mt-start");
  await host.locator("#mt-seats .mt-pod-cards.is-open").waitFor();
check(await host.locator("#mt-skill-bar .skill-use-btn").count() > 0, "the build of an AI player is open to spectators");
  await shoot(host, "gallery-duel-ai");
  const told = await host.evaluate(async () => {
    const skills = (await ensureSkillCatalog()).map((skill) => skill.id);
    const facts = {
      INTEL_ONE: { zone: "hole", cards: ["SA"] }, CHEAT: { from: ["S2"], to: ["HA"] }, RESTART: { from: ["S2", "S3"], to: ["HA", "HK"] }, DESTINY: { cards: ["D9"] },
      NULLIFICATION: { zone: "board", index: 1, cards: ["D9"] }, STEAL: { amount: 75 }, LOAN: { amount: 100 }, ENDGAME: { amount: 200 },
    };
    skills.forEach((skill, at) => socket.listeners("table:chat").forEach((listener) => listener({ roomId: document.getElementById("mt-room-id").textContent, line: { n: 9000 + at, kind: "skill", duel: true, names: ["甲", "乙"], bots: [0, 0], seat: at % 2, skill, status: "SUCCESS", ...facts[skill] } })));
    return [...document.querySelectorAll(".chat-event")].slice(-skills.length).map((node) => node.textContent);
  });
  check(told.length >= 25 && told.every((line) => /^[甲乙] 发动「.+」/.test(line) && !/undefined|watch\./.test(line)), `every skill is worded: ${told.find((line) => !/^[甲乙] 发动「.+」/.test(line))}`);
  check(told.some((line) => line.endsWith("：♠2 换成 ♥A")), "with the cards it moved");
  await host.waitForTimeout(3000);
  check(await host.evaluate(() => window.OverlimitI18n.missingKeys.length) === 0, `no text is missing: ${await host.evaluate(() => window.OverlimitI18n.missingKeys.join())}`);
  await host.context().close();
  await phone.context().close();
}

const parts = { layouts, inviteList, flow, watching, gallery, magic, comeback, duel };
try {
  // MULTI_ONLY=magic runs one part.
  for (const part of process.env.MULTI_ONLY ? [process.env.MULTI_ONLY] : Object.keys(parts)) await parts[part]();
} catch (error) {
  failures.push(error.stack || String(error));
} finally {
  await browser.close();
  [...server.tables.tables.values()].forEach((table) => server.tables.destroy(table));
  [...server.roomManager.rooms.keys()].forEach((id) => server.roomManager.destroyRoom(id));
  server.matchmaking.queue.stop();
  server.io.close();
}
console.log(`multi-table: ${checks} checks, ${failures.length} failed`);
failures.forEach((failure) => console.log(` - ${failure}`));
process.exit(failures.length ? 1 : 0);
