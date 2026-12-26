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

const OUT = process.env.MULTI_DIR || "";
const SIZES = (process.env.MULTI_SIZES || "1920x1080,1440x900,1366x768,1280x720,1280x800,1024x768,2560x1080,768x1024,390x844,375x667,360x640,320x700,844x390,667x375")
  .split(",").map((size) => size.split("x").map(Number));
if (OUT) mkdirSync(OUT, { recursive: true });
const quiet = { info() {}, warn() {}, error: (...args) => { throw new Error(`server error: ${JSON.stringify(args)}`); } };
// What each pretend model calls itself.
const NAMES = {
  "deepseek-flash": [["深水老白", "Old Fathom"], ["一线天", "Thin Line"]], "kimi-k3.1-pro": [["月下客", "Moonlit"]],
  "MiniMax-M4": [["铁算盘", "Iron Abacus"]], "grok-4.7": [["火星浪人", "Mars Drifter"]],
};
const ai = new AiService({
  logger: quiet,
  // Players are silent by default; here they talk, so that the bubbles are looked at too.
  config: readAiConfig({ GAME_AI_SPEECH: "on", GAME_AI_API_KEY: "fake", GAME_AI_KIMI_API_KEY: "fake", GAME_AI_MINIMAX_API_KEY: "fake", GAME_AI_GROK_API_KEY: "fake" }),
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
function makeState(count, moment) {
  const names = ["一二三四五六七八", "WWWWWWWWWWWWWWWW", "火星来的浪人", "机器人", "Midnight Raven", "沉舟"];
  const kinds = ["human", "human", "ai", "bot", "ai", "human"];
  const models = [null, null, ai.find("deepseek"), null, ai.find("minimax"), null];
  const holes = [["SA", "HA"], ["SK", "DT"], ["CQ", "D8"], ["C3", "C4"], ["H9", "S9"], ["D2", "H7"]];
  const out = moment.startsWith("watch");
  const show = moment === "showdown" || moment === "watched";
  const seats = Array.from({ length: count }, (_v, i) => ({
    playerId: `S${i}`, name: names[i], kind: kinds[i], model: models[i], naming: false, botNo: kinds[i] === "bot" ? 3 : 0,
    aiLive: kinds[i] === "ai" ? i !== 4 : null, takenOver: false, online: i !== 5, away: false, left: false,
    chips: out && i === 0 ? 0 : 12345 - i * 1111, place: out && i === 0 ? count : 0,
    status: out && i === 0 ? "out" : (show || out) && i === 1 ? "folded" : i === 2 ? "allin" : "active",
    streetBet: show || (out && i === 0) ? 0 : 1250, totalBet: show ? 0 : 2500,
    lastAction: { action: ["raise", "fold", "allin", "raise", "bet", "call"][i], to: 1250, paid: 1250 },
    hasCards: !out || i !== 0, cards: (out ? i !== 0 : i === 0 || (show && i !== 1)) ? hand(...holes[i]) : [],
  }));
  const id = "layout:1";
  return {
    roomId: "LAYOUT", seq: 1, serverNow: Date.now(), event: null, gameMode: "overdrive", phase: show ? "hand_end" : "river",
    openHands: true, watching: out, skip: out ? { mine: true, votes: 1, needed: 2, on: false } : null,
    maxSeats: count, hasPassword: false, hostId: "S0", aiModels: ai.models, you: 0, handNo: 27, handId: "layout",
    blinds: { level: 4, small: 100, big: 200, handsLeft: 5, next: { level: 5, small: 150, big: 300 } },
    button: 1, smallBlind: 2 % count, bigBlind: count - 1, board: hand("SQ", "HQ", "DQ", "CT", "D5"),
    pot: 15000, pots: [{ amount: 9000, eligible: [0, 2] }, { amount: 4000, eligible: [0] }, { amount: 2000, eligible: [0] }], currentBet: 1250,
    revealed: show, paused: false, commitment: null,
    turn: show ? null : { seat: out ? count - 1 : 0, id, startedAt: Date.now(), deadline: Date.now() + 30000, legal: out ? null : { actions: ["fold", "call", "raise", "allin"], toCall: 1250, minRaiseTo: 2500, maxRaiseTo: 12345, allInTo: 13595 } },
    result: show ? {
      handNo: 27, handId: "layout", reason: "showdown", pot: 15000, refund: null, board: hand("SQ", "HQ", "DQ", "CT", "D5"),
      pots: [{ amount: 11000, eligible: [0, 2], winners: [{ seat: 2, amount: 11000 }] }, { amount: 4000, eligible: [0], winners: [{ seat: 0, amount: 4000 }] }],
      hands: [{ seat: out && count > 2 ? 3 % count || 1 : 0, handName: "葫芦", category: 7, bestFive: ["SQ", "HQ", "DQ", "SA", "HA"] }, { seat: 2, handName: "四条", category: 8, bestFive: ["SQ", "HQ", "DQ", "CQ", "CT"] }],
      net: seats.map((_seat, i) => (i === 2 ? 8500 : -2500)), out: [],
    } : null,
    // Not the true hand but the longest name in English, to see that it fits.
    hint: out ? null : { handName: "三条", category: 4 }, seats,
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
    ...all(".mt-seat").map((seat) => [`seat ${seat.dataset.slot}`, [...seat.querySelectorAll(".mt-plate, .mt-marks i, .mt-act:not(:empty), .mt-bet:not(.is-empty), .mt-pod-cards .card")]]),
    ["center", all("#mt-board .card, #mt-pot, #mt-side-pots:not(:empty), #mt-result p")],
    ["yourself", all("#mt-self .player-console, #mt-self-cards .card, #mt-self-bet:not(.is-empty), #mt-self-net:not(:empty)")],
    ["actions", all("#mt-status:not(:empty), #mt-clock:not(:empty), .mt-dock button, .mt-dock input")],
    ["bar", all("#screen-multi .table-bar button, #mt-blinds > *, #btn-settings")],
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
  all(".mt-chips, .mt-model, .mt-act, .mt-bet, #mt-pot strong, .mt-dock .action-button b, .mt-dock .action-button small, #mt-self-hand, #mt-status, .mt-blinds, .mt-dock .bet-stops button").forEach((node) => {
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
  const dock = all("#mt-status, #mt-clock, .mt-dock button:not([data-stop]), .mt-dock input, #mt-raise-scale .bet-stops").filter(seen);
  dock.forEach((node, at) => dock.slice(at + 1).forEach((other) => {
    if (overlap(ink(node), ink(other))) problems.push(`${name(node)} covers ${name(other)} in the dock`);
  }));
  all(".mt-dock button:not([data-stop]), #screen-multi .table-bar button").forEach((node) => {
    if (!seen(node)) return;
    const own = box(node);
    if (own.height < 32) problems.push(`${name(node)} is only ${own.height}px high`);
    const top = document.elementFromPoint(own.left + own.width / 2, own.top + own.height / 2);
    if (!node.disabled && !node.contains(top)) problems.push(`${name(node)} is covered by ${top && name(top)}`);
  });
  return problems;
}

const server = createAppServer({ matchmakingAutoStart: false, ai, tableTiming: { BOT_THINK_MS: 60, DEAL_MS: 60, STREET_MS: 60, RUNOUT_START_MS: 120, RUNOUT_STREET_MS: 60, FOLD_RESULT_MS: 250, SHOWDOWN_RESULT_MS: 500, SKIP_STEP_MS: 5, SKIP_RESULT_MS: 20 } });
await new Promise((resolve) => server.httpServer.listen(0, "127.0.0.1", resolve));
const BASE = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch(chromiumLaunchOptions({ headless: true }));

async function open(name, { width = 1280, height = 720, locale = "zh-CN", animation = "high" } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, locale: "zh-CN", hasTouch: width < 700, isMobile: width < 700 });
  await context.addInitScript(([locale, animation, name]) => {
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
      for (const count of [2, 3, 4, 5, 6]) {
        for (const moment of ["turn", "showdown", "watching", "watched"]) {
          if (count === 2 && moment.startsWith("watch")) continue; // tables start with three seats
          await page.evaluate((next) => {
            sessionStorage.setItem("overlimit_table_session_v1", JSON.stringify({ roomId: "LAYOUT", playerId: "S0", token: "x" }));
            state.playerId = "S0";
            window.OverlimitMultiTable.adoptSession();
            showScreen("multi");
            next.serverNow = Date.now();
            socket.listeners("table:state").forEach((listener) => listener(next));
            window.OverlimitMultiTable.relocalize();
          }, makeState(count, moment));
          // Judge the resting layout, not a card that is still sliding in.
          await page.evaluate(() => document.getAnimations().forEach((animation) => {
            if (animation.effect.getComputedTiming().iterations !== Infinity) animation.finish();
          }));
          const problems = await page.evaluate(auditLayout);
          check(!problems.length, `${width}x${height} ${locale} ${count} seats ${moment}: ${[...new Set(problems)].slice(0, 4).join("; ")}`);
          if (count === 6 || count === 4) await shoot(page, `layout-${width}-${locale}-${count}-${moment}`);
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
  check((await host.locator("#mt-invite-list button").allTextContents()).join() === "机器人 练习用,DeepSeek V4.1 Flash,Kimi K3.1 Pro,MiniMax M4,Grok 4.7", "every model is offered by its real name");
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
  check(/能看到所有人的手牌/.test(await guest.locator("#mt-status").textContent()), "the spectator is told what is visible");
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

async function duel() {
  const page = await open("Duel");
  await page.click('[data-room-action="create"]');
  const invites = page.locator("#wait-ai-models button");
  await invites.first().waitFor();
  check(await invites.count() === 4, "1v1 offers every model");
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

try {
  await layouts();
  await flow();
  await watching();
  await duel();
} catch (error) {
  failures.push(error.stack || String(error));
} finally {
  await browser.close();
  [...server.tables.tables.values()].forEach((table) => server.tables.destroy(table));
  server.matchmaking.queue.stop();
  server.io.close();
}
console.log(`multi-table: ${checks} checks, ${failures.length} failed`);
failures.forEach((failure) => console.log(` - ${failure}`));
process.exit(failures.length ? 1 : 0);
