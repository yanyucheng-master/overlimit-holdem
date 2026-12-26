// Plays the review gallery (?skillfx=gallery) in a real browser and checks what a
// player would notice: the right effect on the real table, a plate that can be read,
// nothing left behind. Start the server first, or point BASE_URL at a running one.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import runtime from "./playwright-runtime.js";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3002";
const ONLY = (process.env.SKILL_FX_ONLY || "").split(",").filter(Boolean);
const PHONE_SAMPLE = ["CHEAT", "STEAL", "FAIRNESS", "DEAD_END", "DISGUISE", "DESTINY", "RETREAT", "PROTOCOL_STRAIGHT_FLUSH", "MIXED", "ENDGAME"];
const FALLBACK_SAMPLE = ["BLOOD_BATTLE", "INTEL_ONE", "PROTOCOL_PAIR", "ENDGAME"];
const local = new URL(BASE);
const browser = await chromium.launch(runtime.chromiumLaunchOptions({
  headless: true, args: [`--host-resolver-rules=MAP overlimit.example ${local.hostname}`],
}));
const failures = [], played = {};

async function openPage(name, { width = 1100, height = 700, quality = "high", locale = "zh-CN", webgl = true, phone = false, path = "/?skillfx=gallery", base = BASE, waitUntil = "networkidle" } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone });
  await context.addInitScript(({ quality, locale, webgl }) => {
    // A headless browser draws on the CPU, which the game itself refuses to do.
    window.__OVERLIMIT_FX_SOFTWARE__ = true;
    if (!webgl) {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function blocked(type, ...rest) { return /webgl/.test(type) ? null : getContext.call(this, type, ...rest); };
    }
    localStorage.setItem("overlimit_quickstart_v1", "seen");
    localStorage.setItem("abyss_ui_settings_v2", JSON.stringify({ language: locale, languageChosen: true, animation: quality, sfx: 40, music: 0 }));
  }, { quality, locale, webgl });
  const page = await context.newPage();
  page.on("pageerror", (error) => failures.push(`${name}: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error" && !/404/.test(message.text())) failures.push(`${name}: ${message.text()}`); });
  await page.goto(base + path, { waitUntil });
  return { context, page };
}

// Notes every effect at the moment it is shown.
const record = () => {
  /* global getSkillFxManager */
  window.__shown = [];
  const box = (node) => { const r = node?.getBoundingClientRect(); return r && r.width ? [r.left, r.top, r.right, r.bottom] : null; };
  const main = getSkillFxManager();
  [main, main.hud()].forEach((manager) => {
    const render = manager.render.bind(manager);
    manager.render = (job) => {
      render(job);
      const node = manager.activeNode;
      window.__shown.push({
        id: job.neutralResult ? "RESULT" : job.event.skillId, renderer: node.dataset.renderer, context: node.dataset.context, sound: job.sound?.score || "",
        title: node.querySelector(".skill-effect-title").textContent, text: node.querySelector(".skill-effect-result").textContent,
        covered: Boolean(document.querySelector("#skill-private-modal:not(.hidden)")),
        plate: box(node.querySelector(".skill-effect-caption")), cards: box(document.getElementById("community-cards")), view: [innerWidth, innerHeight],
        // The ends of the plate fade out; what it says must not lie on anybody's cards.
        words: [".skill-effect-title", ".skill-effect-result"].map((part) => box(node.querySelector(part))),
        hands: ["self-cards", "opponent-cards"].map((id) => box(document.getElementById(id))),
      });
    };
  });
  document.addEventListener("overlimit:presentation", (event) => {
    if (event.detail.stage === "fxStarted") window.__shown.push({ id: "ENDGAME", kind: event.detail.kind, renderer: document.querySelector(".endgame-fx:not(.hidden)")?.dataset.renderer });
  });
};

const overlaps = (a, b) => a && b && a[0] < b[2] - 1 && a[2] > b[0] + 1 && a[1] < b[3] - 1 && a[3] > b[1] + 1;

function inspect(name, id, shown, renderer) {
  const wanted = id === "MIXED" ? /^(PROTOCOL_|BLOOD_BATTLE|DEAD_END|DEFENSE)/ : new RegExp(`^${id}$`);
  assert.ok(shown.length > 0, "nothing was shown");
  shown.forEach((effect) => {
    assert.match(effect.id, wanted);
    assert.equal(effect.renderer, renderer);
    if (effect.kind) return;
    assert.ok(effect.sound, "no sound");
    assert.equal(effect.covered, false, "a dialog covers the effect");
    [effect.title, effect.text].forEach((line) => {
      assert.ok(line.trim(), "empty line on the plate");
      assert.doesNotMatch(line, /undefined|null|NaN|\bfx\.|skills\.|\{\w+\}/, "untranslated text on the plate");
    });
    const [left, top, right, bottom] = effect.plate, [width, height] = effect.view;
    assert.ok(left >= -1 && top >= -1 && right <= width + 1 && bottom <= height + 1, `plate leaves the screen: ${effect.plate.map(Math.round)}`);
    if (effect.context !== "table") return;
    assert.equal(overlaps(effect.plate, effect.cards), false, "plate covers the public cards");
    effect.words.forEach((words) => effect.hands.forEach((hand) => assert.equal(overlaps(words, hand), false, "the plate's text covers hole cards")));
  });
  played[name] = (played[name] || 0) + 1;
}

async function playEntries(name, options, { side = "self", ids = null, renderer = "stage", firstOnly = false } = {}) {
  const { context, page } = await openPage(name, options);
  await page.waitForFunction(() => window.OverlimitSkillFxGallery && !document.getElementById("skill-fx-gallery").classList.contains("hidden"));
  await page.waitForTimeout(400);
  await page.evaluate(record);
  const entries = await page.evaluate(() => window.OverlimitSkillFxGallery.entries());
  for (const [id, branches] of Object.entries(entries)) {
    if ((ids && !ids.includes(id)) || (ONLY.length && !ONLY.includes(id))) continue;
    for (const [index, branch] of branches.entries()) {
      if (firstOnly && index) break;
      const label = `${name} ${id}/${branch.name}`;
      try {
        const result = await page.evaluate(async ([id, index, side]) => {
          window.__shown.length = 0;
          const ok = await window.OverlimitSkillFxGallery.play(id, index, side);
          return { ok, shown: window.__shown.slice(), left: document.querySelectorAll(".fx-taken, .fx-counter, .fx-grey, .skill-effect-instance").length };
        }, [id, index, side]);
        assert.equal(result.left, 0, "the effect left something behind");
        if (branch.own && side === "opponent") {
          assert.equal(result.ok, false);
          assert.deepEqual(result.shown, [], "a secret effect was shown to the other player");
        } else {
          assert.equal(result.ok, true);
          inspect(name, id, result.shown, renderer);
        }
      } catch (error) {
        failures.push(`${label}: ${error.message.split("\n")[0]}`);
      }
    }
  }
  await context.close();
  return entries;
}

async function checkPublicVisitors() {
  if (!["127.0.0.1", "localhost"].includes(local.hostname)) return;
  const { context, page } = await openPage("public", { path: "/", base: `${local.protocol}//overlimit.example:${local.port}`, waitUntil: "load" });
  const found = await page.evaluate(() => [Boolean(document.getElementById("skill-fx-gallery")), Boolean(document.getElementById("btn-skill-fx-gallery")), Boolean(window.OverlimitSkillFxGallery)]);
  if (found.some(Boolean)) failures.push(`public: the gallery is reachable without its flag (${found})`);
  await context.close();
}

try {
  const [entries] = await Promise.all([
    playEntries("desktop", {}),
    (async () => {
      await checkPublicVisitors();
      await playEntries("opponent-low-en", { quality: "low", locale: "en-US" }, { side: "opponent", renderer: "plate" });
      await playEntries("phone", { width: 390, height: 844, phone: true }, { ids: PHONE_SAMPLE, firstOnly: true });
      await playEntries("phone-sideways", { width: 844, height: 390, phone: true }, { ids: PHONE_SAMPLE, firstOnly: true });
      await playEntries("no-webgl", { webgl: false }, { ids: FALLBACK_SAMPLE, renderer: "plate", firstOnly: true });
    })(),
  ]);
  const skills = Object.keys(entries).filter((id) => !id.startsWith("PROTOCOL_") && !["MIXED", "ENDGAME"].includes(id));
  if (skills.length !== 24) failures.push(`gallery lists ${skills.length} skills instead of 24`);
  if (Object.keys(entries).filter((id) => id.startsWith("PROTOCOL_")).length !== 9) failures.push("gallery does not list all nine protocols");
} finally {
  await browser.close();
}
console.log(JSON.stringify({ ok: failures.length === 0, played, failures }, null, 2));
if (failures.length) process.exitCode = 1;
