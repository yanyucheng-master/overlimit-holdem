/**
 * Layout of every screen on every window size, in both languages: nothing leaves the window,
 * lies on something else, is cut off or too small to read or press. The table is looked at in
 * fixed situations (table-demo.js), so the crowded moments are always among them.
 * The multiplayer table has its own check, verify-multi-table.mjs.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import runtime from "./playwright-runtime.js";
import lobby from "./lobby-test-helpers.js";
import demo from "./table-demo.js";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3002";
const OUT = process.env.UI_DIR || "";
if (OUT) mkdirSync(OUT, { recursive: true });
const SIZES = (process.env.UI_SIZES || "1920x1080,2560x1080,1440x900,1366x768,1280x720,1180x820,1024x768,900x700,768x1024,412x915,390x844,375x667,360x640,320x700,844x390,667x375")
  .split(",").map((size) => size.split("x").map(Number));
const LOCALES = ["zh-CN", "en-US"];

let checks = 0;
const failures = [];
function report(where, problems) {
  checks += 1;
  if (problems.length) failures.push(`${where}: ${problems.join("; ")}`);
}

/**
 * Runs in the page: boxes that hide what sticks out but could be scrolled to it, by a focused
 * field or a search in the page. Everything in them would then stand beside its place, so such
 * a box needs "overflow: clip".
 */
function sliding() {
  return [...document.querySelectorAll("body *:not(svg *)")].filter((node) => {
    const style = getComputedStyle(node);
    if (node.clientWidth <= 1 || style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none") return false;
    return (style.overflowX === "hidden" && node.scrollWidth > node.clientWidth + 1) || (style.overflowY === "hidden" && node.scrollHeight > node.clientHeight + 1);
  }).map((node) => `${node.id || [...node.classList].join(".") || node.tagName} can slide out of place`);
}

/**
 * Runs in the page. `parts` is a list of [owner, selectors, options]; everything found is looked
 * at on its own and against everything of the other owners. Options: `press` things a finger has
 * to hit, `words` text measured by its letters, `apart` also apart from each other, `within`
 * the box that has to hold it.
 */
function audit({ parts, scroll = [] }) {
  const problems = new Set();
  const box = (node) => node.getBoundingClientRect();
  const seen = (node) => { const { width, height } = box(node), style = getComputedStyle(node); return width > 1 && height > 1 && style.visibility !== "hidden" && Number(style.opacity) > 0.02 && !node.closest("[inert], .sr-only"); };
  const name = (node) => node.id || node.dataset.action || [...node.classList].slice(0, 2).join(".") || node.tagName;
  const ink = (node, words) => {
    const own = box(node);
    if (!words) return own;
    const range = document.createRange();
    range.selectNodeContents(node);
    const text = range.getBoundingClientRect(), hidden = getComputedStyle(node).overflowX !== "visible";
    // The box of a line is higher than its letters, and an ellipsis ends inside its element.
    const [top, bottom] = [text.top + text.height * 0.14, text.bottom - text.height * 0.14];
    const [left, right] = hidden ? [Math.max(text.left, own.left), Math.min(text.right, own.right)] : [text.left, text.right];
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  };
  const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
  const page = document.documentElement;
  if (page.scrollWidth > innerWidth + 1 || page.scrollHeight > innerHeight + 1) problems.add(`the page scrolls: ${page.scrollWidth}x${page.scrollHeight}`);
  const all = parts.flatMap(([owner, selector, options = {}]) => [...document.querySelectorAll(selector)].filter(seen).map((node) => ({ owner, node, options, at: ink(node, options.words) })));
  // Inside a list that scrolls only what is in view counts.
  const lists = scroll.map((selector) => document.querySelector(selector)).filter(Boolean);
  const inView = ({ node, at }) => lists.every((list) => !list.contains(node) || (at.top >= box(list).top - 1 && at.bottom <= box(list).bottom + 1));
  const items = all.filter(inView);
  items.forEach((item, index) => {
    const { owner, node, options, at } = item;
    if (at.left < -1 || at.right > innerWidth + 1 || at.top < -1 || at.bottom > innerHeight + 1) problems.add(`${name(node)} (${owner}) leaves the window: ${[at.left, at.top, at.right, at.bottom].map(Math.round)}`);
    items.slice(index + 1).forEach((other) => {
      if (node.contains(other.node) || other.node.contains(node)) return;
      if (owner === other.owner && !options.apart) return;
      if (overlap(at, other.at)) problems.add(`${name(node)} (${owner}) covers ${name(other.node)} (${other.owner})`);
    });
    if (options.within) {
      const holder = box(node.closest(options.within));
      if (at.left < holder.left + 2 || at.right > holder.right - 2) problems.add(`${name(node)} (${owner}) sticks out of its ${options.within}`);
    }
    if (options.press && !node.disabled) {
      if (Math.min(at.width, at.height) < 31.5) problems.add(`${name(node)} is only ${Math.round(at.width)}x${Math.round(at.height)}`);
      const top = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
      if (!node.contains(top)) problems.add(`${name(node)} is covered by ${top ? name(top) : "nothing"}`);
    }
  });
  // Text: no letter below 12px, nothing cut off without an ellipsis of its own.
  const roots = [...new Set(items.map(({ node }) => node))];
  roots.flatMap((root) => [root, ...root.querySelectorAll("*")]).forEach((node) => {
    if (![...node.childNodes].some((child) => child.nodeType === 3 && child.data.trim()) || !seen(node)) return;
    const style = getComputedStyle(node), text = node.textContent.trim().slice(0, 24);
    if (parseFloat(style.fontSize) > 0 && parseFloat(style.fontSize) < 12) problems.add(`"${text}" is set in ${style.fontSize}`);
    if (style.display === "inline" || style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none") return;
    if (node.scrollWidth > node.clientWidth + 1 && style.overflowX !== "visible") problems.add(`"${text}" is cut off`);
  });
  return [...problems];
}

/** Runs in the page: names on the plates that have given up nearly all their room. */
function squeezed() {
  return [...document.querySelectorAll("#screen-game .player-main strong")].filter((node) => node.textContent.trim() && node.clientWidth < Math.min(24, node.scrollWidth))
    .map((node) => `only ${node.clientWidth}px are left for ${node.id}`);
}

/** Runs in the page: Chinese words that are left on an English screen. */
function untranslated(selector) {
  const words = new Set(), walker = document.createTreeWalker(document.querySelector(selector), NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const { data, parentElement } = walker.currentNode;
    if (/\p{Script=Han}/u.test(data) && parentElement.getClientRects().length && !parentElement.closest("script, style")) words.add(data.trim());
  }
  return [...words].map((word) => `"${word}" is not translated`);
}

/** Runs in the page: inside a dialog no words lie on others, leave the window or get too small. */
function wordsOf(selector) {
  const root = document.querySelector(selector), problems = new Set(), lines = [];
  const panel = root.querySelector(".modal-panel").getBoundingClientRect();
  if (panel.left < -1 || panel.top < -1 || panel.right > innerWidth + 1 || panel.bottom > innerHeight + 1) problems.add(`the dialog leaves the window: ${[panel.left, panel.top, panel.right, panel.bottom].map(Math.round)}`);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, parent = node.parentElement, style = getComputedStyle(parent);
    if (!node.data.trim() || parent.closest("[inert], .sr-only, script") || style.visibility === "hidden" || Number(style.opacity) < 0.02 || !parent.getClientRects().length) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const clips = [];
    for (let at = parent; at && at !== root; at = at.parentElement) if (getComputedStyle(at).overflowY !== "visible") clips.push(at.getBoundingClientRect());
    if (parseFloat(style.fontSize) > 0 && parseFloat(style.fontSize) < 12) problems.add(`"${node.data.trim().slice(0, 20)}" is set in ${style.fontSize}`);
    [...range.getClientRects()].forEach((box) => {
      const trim = box.height * 0.16, line = { node, left: box.left, right: box.right, top: box.top + trim, bottom: box.bottom - trim };
      if (box.width > 1 && clips.every((clip) => line.top >= clip.top - 1 && line.bottom <= clip.bottom + 1 && line.left >= clip.left - 1 && line.right <= clip.right + 1)) lines.push(line);
    });
  }
  lines.forEach((a, index) => lines.slice(index + 1).forEach((b) => {
    if (a.node !== b.node && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) problems.add(`"${a.node.data.trim().slice(0, 20)}" lies on "${b.node.data.trim().slice(0, 20)}"`);
  }));
  return [...problems];
}

const TABLE = [
  ["bar", ".screen.active .table-bar button, #btn-settings", { press: true, apart: true }],
  ["spectators", "#game-watchers"],
  ["mode", ".table-mode", { words: true }],
  ["opponent", "#opponent-area .player-console"],
  ["opponent's cards", "#opponent-cards .card"],
  ["opponent's bet", "#opponent-area .player-bet-metric:not(.is-empty)"],
  ["opponent's effects", "#opponent-effects .effect-chip", { apart: true }],
  ["intel", ".opponent-intel-summary", { press: true }],
  ["pot", "#phase-text, #pot-core > *", { words: true, apart: true }],
  ["board", "#community-cards .card", { apart: true }],
  ["deck", "#deck-stack"],
  ["table effects", "#table-effects .effect-chip", { apart: true }],
  ["feed", "#skill-log .skill-feed-entry", { apart: true }],
  ["your bet", "#self-area .player-bet-metric:not(.is-empty)"],
  ["your cards", "#self-cards .card", { apart: true }],
  ["you", "#self-area .player-console"],
  ["your effects", "#self-effects .effect-chip", { apart: true }],
  ["energy", ".skill-energy-meter, #skill-silence-flag, #self-fairness-lock, #btn-loan-debts", { apart: true }],
  ["skills", "#skill-bar .skill-use-btn", { press: true, apart: true }],
  ["status", "#turn-message", { words: true }],
  ["clock", "#action-countdown"],
  ["actions", ".action-dock .action-button", { press: true, apart: true }],
  ["raise", "#raise-input"],
  ["raise stops", "#raise-scale [data-stop]", { words: true, apart: true }],
];
// Inside the plates and tiles, where a long name or a big number could run into its neighbour.
const INSIDE = [
  ["avatar", ".seat-avatar"], ["name", ".player-main strong"], ["chips", ".player-chip-metric strong"], ["energy", ".opponent-energy-metric"], ["dealer", ".dealer-mark"],
  ["state", ".player-state:not(.is-quiet)"], ["hand", ".hand-hint"], ["lock", ".fairness-lock-badge"],
].map(([part, selector]) => [part, `#screen-game .player-console ${selector}`, { within: ".player-console" }]);
const TILE = [["name", ".skill-use-name"], ["cost", ".skill-use-cost, .skill-use-passive"], ["info", ".skill-zoom-button .icon"]];
const LAB = [
  ["bar", "#screen-skill-lab .screen-bar button, #skill-lab-title", { apart: true }],
  ["filters", "#skill-lab-filters"],
  ["catalog", "#skill-lab-catalog .skill-card", { apart: true }],
  ["build", ".lab-build-head > *, .lab-slot, #lab-load-bar", { apart: true }],
  ["status", "#skill-lab-status", { words: true }],
  ["detail", "#lab-detail > *", { apart: true }],
  ["actions", ".lab-actions .button", { press: true, apart: true }],
];
const CARD = [["name", ".skill-card strong"], ["load", ".skill-card-load"], ["energy", ".skill-card-energy"], ["info", ".skill-card .skill-zoom-button .icon"], ["mark", ".skill-card.selected .skill-selection-mark"]];
const WAIT = [
  ["bar", "#screen-wait .screen-bar button, #btn-settings", { press: true, apart: true }],
  ["room", "#wait-mode-name, #wait-title, .room-lead, #wait-room-id", { words: true, apart: true }],
  ["buttons", "#btn-copy-room, #btn-set-room-password, #input-wait-password", { apart: true }],
  ["seats", ".wait-seat", { apart: true }],
  ["password", "#wait-password-status", { words: true }],
  ["spectators", "#wait-gallery .switch, #wait-gallery li, #wait-gallery .watch-count, #wait-gallery .watch-move", { apart: true }],
];
const SETTLE = [
  ["title", "#settle-verdict, #settle-detail", { words: true, apart: true }], ["clock", ".settle-countdown"],
  ["cards", "#settle-board .card"], ["labels", "#settle-board .settle-label, #settle-board .settle-hand > strong", { words: true, apart: true }],
  ["ledger", "#settle-chip-steps li", { apart: true }], ["total", "#settle-chip-total", { words: true }], ["energy", "#settle-opp-energy"], ["next", "#settle-next", { words: true }],
];

const browser = await chromium.launch(runtime.chromiumLaunchOptions({ headless: true }));

async function open([width, height], locale) {
  const touch = Math.min(width, height) < 700;
  const context = await browser.newContext({ viewport: { width, height }, locale, hasTouch: touch, isMobile: touch });
  await context.addInitScript((locale) => {
    localStorage.setItem("overlimit_quickstart_v1", "seen");
    localStorage.setItem("abyss_skill_loadout_v2", JSON.stringify(["DEEP_BREATH", "BLOOD_BATTLE", "PERCEPTION", "PROBE"]));
    localStorage.setItem("abyss_ui_settings_v2", JSON.stringify({ language: locale, languageChosen: true, animation: "low", sfx: 0, music: 0 }));
  }, locale);
  const page = await context.newPage();
  page.on("pageerror", (error) => failures.push(`${width}x${height} ${locale}: page error ${error.message}`));
  await page.goto(BASE, { waitUntil: "networkidle" });
  return page;
}

const picture = async (page, where) => { if (OUT) await page.screenshot({ path: path.join(OUT, `${where.replace(/[^\w.-]+/g, "-")}.png`) }); };

async function look(page, where, parts, options = {}) {
  await lobby.stable(page);
  report(where, [...await page.evaluate(audit, { parts, ...options }), ...await page.evaluate(sliding)]);
  await picture(page, where);
}

async function screens(size, locale) {
  const page = await open(size, locale), at = `${size.join("x")} ${locale}`;
  for (const mode of ["off", "abyss"]) {
    await lobby.selectLobbyMode(page, "overdrive", mode);
    const result = await lobby.auditLobbyLayout(page);
    await picture(page, `${at} lobby ${mode}`);
    report(`${at} lobby ${mode}`, ["overflowX", "pageScrolls"].filter((key) => result[key]).concat(["overlaps", "textClipped", "clippedParts", "inaccessible"].flatMap((key) => result[key].map((what) => `${key} ${what}`))));
  }

  await lobby.openLobbyLab(page);
  await page.locator("#skill-lab-catalog .skill-card").first().waitFor();
  for (const ids of [[], ["NULLIFICATION", "ALERT", "DEEP_BREATH", "PROBE"]]) {
    await page.evaluate((ids) => { document.getElementById("btn-clear-loadout").click(); ids.forEach((id) => document.querySelector(`#skill-lab-catalog [data-skill-id="${id}"] .skill-card-select`).click()); }, ids);
    await look(page, `${at} loadout with ${ids.length}`, LAB, { scroll: ["#skill-lab-catalog", "#lab-detail"] });
    await look(page, `${at} loadout cards with ${ids.length}`, CARD, { scroll: ["#skill-lab-catalog"] });
    report(`${at} saving ${ids.length}`, await page.locator("#btn-save-loadout").isDisabled() === !ids.length ? [] : ["the save button does not follow the loadout"]);
  }
  await page.click("#btn-back-skill-lab");

  await lobby.startLobbyAction(page, "standard", "off", "create");
  await page.waitForSelector("#screen-wait.active");
  await page.waitForFunction(() => document.getElementById("wait-room-id").textContent.length === 6);
  await look(page, `${at} waiting room`, WAIT, { scroll: ["#screen-wait .room-scroll"] });
  // With every spectator seat taken, by the longest names there can be.
  await page.evaluate(() => {
    state.gallery = { open: true, secret: true, seats: 3, watchers: ["WWWWWWWWWWWWWWWW", "夜鸦", "MMMMMMMMMMMMMMMM"].map((name, index) => ({ playerId: `W${index}`, name, online: index !== 1 })) };
    renderState();
  });
  await look(page, `${at} waiting room with spectators`, WAIT, { scroll: ["#screen-wait .room-scroll"] });
  await page.click("#btn-back-wait");
  await page.waitForSelector("#screen-auth.active");
  await page.context().close();
}

async function dialogs(size, locale) {
  const page = await open(size, locale), at = `${size.join("x")} ${locale}`;
  const read = async (where, dialog) => {
    await lobby.stable(page);
    report(`${at} ${where}`, [...await page.evaluate(wordsOf, dialog), ...await page.evaluate(sliding)]);
    await picture(page, `${at} ${where}`);
  };
  await page.click("#btn-open-quickstart");
  for (let n = 1; n <= 4; n += 1) {
    await page.click(`#quickstart-dots [data-quickstart-target="${n}"]`);
    await read(`quick start ${n}`, "#quickstart-modal");
  }
  await page.keyboard.press("Escape");
  for (const [opener, dialog] of [["#btn-open-rules", "#rules-handbook-modal"], ["#btn-open-join", "#lobby-join-modal"], ["#btn-edit-name", "#nickname-modal"], ["#btn-open-multi", "#mt-create-modal"], ['[data-room-action="create"]', "#duel-create-modal"], ["#btn-settings", "#settings-modal"]]) {
    await page.click(opener);
    await page.locator(`${dialog}:not(.hidden)`).waitFor();
    await read(`dialog ${dialog.slice(1)}`, dialog);
    await page.keyboard.press("Escape");
    await page.locator(dialog).waitFor({ state: "hidden" });
  }
  await page.context().close();
}

async function tables(size, locale) {
  const page = await open(size, locale), at = `${size.join("x")} ${locale}`;
  await page.evaluate(demo.install);
  for (const [name, situation] of Object.entries(demo.SITUATIONS)) {
    await page.evaluate((situation) => demo.table(situation), situation);
    await look(page, `${at} table ${name}`, TABLE);
    await look(page, `${at} plates ${name}`, INSIDE);
    if (situation.skill !== "off") await look(page, `${at} tiles ${name}`, TILE);
    report(`${at} names ${name}`, await page.evaluate(squeezed));
    if (locale === "en-US") report(`${at} words ${name}`, await page.evaluate(untranslated, "#screen-game"));
  }

  await page.evaluate((situation) => demo.table(situation), demo.SITUATIONS.busy);
  for (const [name, opener, panel] of [["feed", "#btn-toggle-skill-feed", "#skill-broadcast"], ["intel", "#btn-toggle-opponent-intel", "#opponent-skill-field"], ["energy", "#btn-opponent-energy", "#opponent-energy-pop"]]) {
    await page.click(opener);
    await look(page, `${at} open ${name}`, [[name, panel], ["inside", `${panel} button:not([disabled])`, { apart: true }]]);
    await page.keyboard.press("Escape");
  }

  await page.evaluate(() => demo.settle({ effects: [{ skillId: "BLOOD_BATTLE", factor: 2, source: "self" }, { skillId: "BLOOD_BATTLE", factor: 2, source: "opponent" }, { skillId: "PROTOCOL_FULL_HOUSE", factor: 2, source: "self" }, { skillId: "DEFENSE", factor: 0.5, source: "opponent" }] }));
  await page.locator("#hand-settle-modal:not(.hidden)").waitFor();
  await look(page, `${at} settlement`, SETTLE, { scroll: [".settle-panel"] });
  report(`${at} settlement size`, await page.evaluate(() => { const panel = document.querySelector(".settle-panel"); return panel.scrollHeight > panel.clientHeight + 1 ? [`the settlement scrolls: ${panel.scrollHeight} in ${panel.clientHeight}`] : []; }));
  await page.context().close();
}

try {
  for (const size of SIZES) for (const locale of LOCALES) await Promise.all([screens(size, locale), dialogs(size, locale), tables(size, locale)]);
} catch (error) {
  failures.push(error.stack || String(error));
} finally {
  await browser.close();
}
console.log(`one screen: ${checks} checks, ${failures.length} failed`);
failures.forEach((failure) => console.log(` - ${failure}`));
process.exit(failures.length ? 1 : 0);
