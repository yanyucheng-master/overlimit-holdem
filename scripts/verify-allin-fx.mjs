/**
 * The all-in show with real pages: everybody sees the style of whoever went all in, only above
 * 500 chips, for 1.4 seconds, and the page is as it was afterwards.
 * ALLIN_DIR=some/dir also saves a picture of every style.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import runtime from "./playwright-runtime.js";
import lobby from "./lobby-test-helpers.js";

const require = createRequire(import.meta.url);
const { createAppServer } = require("../server/server.js");
const { ALL_IN_STYLES, ALL_IN_EFFECT_MS } = require("../game/allInFx.js");
const OUT = process.env.ALLIN_DIR || "";
const DRAWN = ALL_IN_STYLES.slice(4); // by allin-fx.js on the WebGL stage

const server = createAppServer({ matchmakingAutoStart: false });
await new Promise((resolve) => server.httpServer.listen(0, "127.0.0.1", resolve));
const BASE = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch(runtime.chromiumLaunchOptions({ headless: true }));
const errors = [];
if (OUT) await fs.mkdir(OUT, { recursive: true });

async function open(style, { width = 960, height = 600, animation = "high" } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript(([style, animation]) => {
    window.__OVERLIMIT_FX_SOFTWARE__ = true; // draw effects without a graphics card
    if (localStorage.getItem("abyss_ui_settings_v2")) return;
    localStorage.setItem("overlimit_quickstart_v1", "seen");
    localStorage.setItem("abyss_ui_settings_v2", JSON.stringify({ language: "zh-CN", languageChosen: true, animation, allInStyle: style, sfx: 0, music: 10 }));
  }, [style, animation]);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${style}: ${error.message}`));
  await page.goto(BASE);
  await page.waitForFunction(() => socket.connected);
  // Every show this page plays: its style, and whether the stage drew it.
  await page.evaluate(() => {
    window.__shows = [];
    window.__musicAtShow = [];
    const play = window.playAllInEffect;
    window.playAllInEffect = (...args) => {
      play(...args);
      window.__musicAtShow.push(tableMusicPlayer.getStatus().key);
      const flash = document.getElementById("flash-allin");
      window.__shows.push([flash.dataset.allinStyle, flash.classList.contains("is-stage")]);
    };
  });
  return page;
}
const shows = (page) => page.evaluate(() => window.__shows.map(([style]) => style));
const hear = (pages, style) => Promise.all(pages.map((page) => page.waitForFunction((style) => {
  const status = tableMusicPlayer.getStatus();
  return status.state === "playing" && status.scene === "allin" && status.formats[style] === "mp3";
}, style, { timeout: 10000 })));
// The server talks a lot; keep the report readable.
const log = console.log;
if (!process.env.ALLIN_LOG) console.log = () => {};
const step = async (name, run) => {
  await run();
  log(`ok  ${name}`);
};

await step("settings: click any card, replay, preview and resume the lobby", async () => {
  const page = await open("abyss");
  await page.click("#btn-settings");
  const key = () => page.evaluate(() => tableMusicPlayer.getStatus().key);
  for (const style of [...ALL_IN_STYLES, "vault"]) {
    const old = await key();
    await page.click('.allin-style-option[data-style="' + style + '"]');
    await hear([page], style);
    assert.notEqual(await key(), old);
  }
  const old = await key();
  await page.click("#btn-preview-allin");
  await hear([page], "vault");
  assert.notEqual(await key(), old);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => tableMusicPlayer.getStatus().scene === "lobby");
  await page.context().close();
});

await step("1v1: both see the style of whoever is all in, also one picked a moment ago", async () => {
  const [host, guest] = [await open("ink"), await open("verdict", { width: 390, height: 844 })];
  await lobby.startLobbyAction(host, "standard", "off", "create");
  await host.waitForFunction(() => /^[A-Z0-9]{6}$/.test(document.getElementById("wait-room-id").textContent));
  await guest.click("#btn-open-join");
  await guest.fill("#input-room", await host.locator("#wait-room-id").textContent());
  await guest.click("#btn-join");
  await Promise.all([host, guest].map((page) => page.locator("#screen-game.active").waitFor()));
  await guest.evaluate(() => { document.querySelector('input[name="allin-style"][value="vault"]').click(); });
  const own = new Map([[host, "ink"], [guest, "vault"]]);
  const onTurn = async () => {
    for (;;) for (const page of own.keys()) if (await page.locator('#screen-game [data-action="allin"]').isEnabled()) return page;
  };
  const first = await onTurn(), second = first === host ? guest : host;
  await first.click('#screen-game [data-action="allin"]');
  await Promise.all([host, guest].map((page) => page.waitForFunction(() => window.__shows.length === 1)));
  await hear([host, guest], own.get(first));
  await second.locator('#screen-game [data-action="call"]').click();
  await hear([host, guest], own.get(second));
  await Promise.all([host, guest].map((page) => page.waitForFunction(() => window.__shows.length === 2)));
  for (const page of [host, guest]) assert.deepEqual(await shows(page), [own.get(first), own.get(second)]);
  for (const page of [host, guest]) {
    const [firstKey, callKey] = await page.evaluate(() => window.__musicAtShow);
    assert.ok(firstKey.endsWith(":" + own.get(first)));
    assert.ok(callKey.endsWith(":" + own.get(second)));
    // A call can settle immediately, before the second show has disappeared.
    await page.waitForFunction(() => tableMusicPlayer.getStatus().scene !== "allin");
  }
  await Promise.all([host, guest].map((page) => page.context().close()));
});

await step("multiplayer: all three see it when it happens, a small one gets none, the turn-up adds none", async () => {
  const pages = [await open("shatter"), await open("eclipse"), await open("royal")];
  await pages[0].click("#btn-open-multi");
  await pages[0].click("#btn-mt-create");
  await pages[0].locator("#mt-waiting").waitFor();
  const code = await pages[0].locator("#mt-room-id").textContent();
  for (const page of pages.slice(1)) {
    await page.click("#btn-open-join");
    await page.fill("#input-room", code);
    await page.click("#btn-join");
    await page.locator("#mt-waiting").waitFor();
  }
  await pages[0].click("#btn-mt-start");
  const table = server.tables.get(code), styles = ["shatter", "eclipse", "royal"];
  const turn = async () => {
    while (!table.turn) await new Promise((resolve) => setTimeout(resolve, 20));
    const { index } = table.turn;
    await pages[index].locator('[data-mt-action="allin"]:enabled, [data-mt-action="call"]:enabled').first().waitFor();
    return index;
  };
  const press = async (action) => {
    const index = await turn(), before = table.turnSeq;
    await pages[index].click(`[data-mt-action="${action}"]`);
    while (table.turnSeq === before && !table.revealed) await new Promise((resolve) => setTimeout(resolve, 20));
    return index;
  };
  // The first to act has 400 left, so that one is too small; the next has the rest of it.
  const small = await turn();
  table.seats[small].chips -= 600;
  table.seats[(small + 1) % 3].chips += 600;
  await press("allin");
  await Promise.all(pages.map((page) => page.waitForFunction(() => tableMusicPlayer.getStatus().formats.allin)));
  const big = await press("allin");
  await hear(pages, styles[big]);
  await pages[big].waitForFunction(() => window.__shows.length === 1);
  const last = await press("call");
  while (table.board.length < 3) await new Promise((resolve) => setTimeout(resolve, 20));
  await Promise.all(pages.map((page) => page.waitForFunction(() => window.__shows.length >= 2)));
  for (const page of pages) assert.deepEqual(await shows(page), [styles[big], styles[last]]);
  await hear(pages, styles[last]);
  await Promise.all(pages.map((page) => page.waitForFunction(() => tableMusicPlayer.getStatus().scene !== "allin")));
  await Promise.all(pages.map((page) => page.context().close()));
});

await step("every style plays, ends on time and gives the canvas back", async () => {
  for (const [width, height] of [[1280, 720], [390, 844]]) {
    const page = await open("abyss", { width, height });
    // Until the shaders are compiled the still version stands in; wait for the real thing.
    await page.evaluate(() => prepareAllInFx());
    await page.waitForFunction((drawn) => drawn.every((style) => getSkillFxStage().ready(OverlimitAllInFx.programs(style))), DRAWN, { timeout: 60000 });
    for (const style of ALL_IN_STYLES) {
      await page.evaluate((style) => { stopAllInEffect(); window.__shows = []; window.__from = performance.now(); window.playAllInEffect(style); }, style);
      assert.deepEqual(await page.evaluate(() => window.__shows), [[style, DRAWN.includes(style)]]);
      if (OUT) {
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(OUT, `${width}-${style}.png`) });
      }
      await page.locator("#flash-allin").waitFor({ state: "hidden" });
      const after = await page.evaluate(() => ({
        ms: performance.now() - window.__from, runs: getSkillFxStage()?.runs.length || 0,
        home: !document.querySelector("#flash-allin .fx-canvas"), shake: document.body.classList.contains("shake"), moved: document.querySelector(".stage")?.style.translate || "",
      }));
      assert.ok(after.ms >= ALL_IN_EFFECT_MS - 50, `${style} ended after ${Math.round(after.ms)} ms`);
      assert.deepEqual({ ...after, ms: 0 }, { ms: 0, runs: 0, home: true, shake: false, moved: "" }, style);
    }
    await page.context().close();
  }
});

await step("low quality shows a still picture of every style", async () => {
  const page = await open("abyss", { animation: "low" });
  for (const style of ALL_IN_STYLES) {
    const seen = await page.evaluate((style) => {
      window.playAllInEffect(style);
      const text = document.querySelector("#flash-allin .allin-text"), box = text.getBoundingClientRect();
      const result = { stage: document.getElementById("flash-allin").classList.contains("is-stage"), shown: getComputedStyle(text).opacity, inside: box.left >= 0 && box.right <= innerWidth, color: getComputedStyle(text).color };
      stopAllInEffect();
      return result;
    }, style);
    assert.deepEqual({ ...seen, color: "" }, { stage: false, shown: "1", inside: true, color: "" }, style);
  }
  await page.context().close();
});

assert.deepEqual(errors, []);
await browser.close();
server.matchmaking.queue.stop();
server.io.close();
server.httpServer.close();
log("All-in shows verified.");
process.exit(0);
