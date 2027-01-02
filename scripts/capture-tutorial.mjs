/**
 * Takes the five pictures of the quick start in both languages from the real screens:
 *   npm start, then npm run capture:tutorial
 * They tell one hand from the deal to the result (table-demo.js), then the skills. Run it again
 * whenever the table or the loadout page changes; the labels on pictures 1 and 2 are placed in
 * dialogs.css (.callout-*).
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import runtime from "./playwright-runtime.js";
import lobby from "./lobby-test-helpers.js";
import demo from "./table-demo.js";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3002";
const ASSETS = path.resolve(process.env.TUTORIAL_DIR || "public/assets/tutorial");
const LOADOUT = ["DEEP_BREATH", "BLOOD_BATTLE", "PERCEPTION", "PROBE"];
const HAND = { skill: "off", names: ["player1", "超限AI"], bot: true, hole: ["HK", "HQ"] };

const browser = await chromium.launch(runtime.chromiumLaunchOptions({ headless: true }));
try {
  for (const [locale, folder] of [["zh-CN", ASSETS], ["en-US", path.join(ASSETS, "en-US")]]) {
    await mkdir(folder, { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 797 }, locale });
    await context.addInitScript(({ locale, loadout }) => {
      localStorage.setItem("overlimit_quickstart_v1", "seen");
      localStorage.setItem("abyss_skill_loadout_v2", JSON.stringify(loadout));
      localStorage.setItem("abyss_ui_settings_v2", JSON.stringify({ language: locale, languageChosen: true, animation: "low", sfx: 0, music: 0 }));
      sessionStorage.setItem("abyss_player_name", "player1");
    }, { locale, loadout: LOADOUT });
    const page = await context.newPage();
    const shoot = async (name) => {
      await page.waitForFunction(() => !document.querySelector("#toast-region .toast") && [...document.querySelectorAll(".skill-pic")].every((picture) => picture.complete));
      await lobby.stable(page);
      const png = (await page.screenshot({ type: "png" })).toString("base64");
      const webp = await page.evaluate(async (png) => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const canvas = Object.assign(document.createElement("canvas"), { width: picture.width, height: picture.height });
        canvas.getContext("2d").drawImage(picture, 0, 0);
        return canvas.toDataURL("image/webp", 0.88).split(",")[1];
      }, png);
      const file = path.join(folder, `${name}.webp`);
      await writeFile(file, Buffer.from(webp, "base64"));
      console.log(`${path.relative(process.cwd(), file)} ${Math.round((await stat(file)).size / 1024)} KB`);
    };
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.locator("#connection-banner").waitFor({ state: "hidden" });

    await lobby.openLobbyLab(page);
    await page.mouse.move(2, 400); // off the cards
    await page.locator('#skill-lab-catalog [data-skill-id="BLOOD_BATTLE"] .skill-card-select').focus();
    await page.evaluate(() => document.activeElement.blur());
    await shoot("shot-04-loadout");
    await page.click("#btn-back-skill-lab");
    await page.mouse.move(2, 400);

    await page.evaluate(demo.install);
    const table = (changes) => page.evaluate((changes) => window.demo.table(changes), { ...HAND, ...changes });
    await table({ board: [], bets: [25, 50], pot: 75, chips: [975, 950], handName: "高牌", category: 0, best: [] });
    await shoot("shot-01-preflop");
    await table({ board: ["H9", "CK", "H4"], bets: [0, 100], pot: 300, chips: [900, 800], handName: "一对", category: 2, best: ["HK", "CK", "HQ", "H9", "H4"] });
    await shoot("shot-02-flop");
    await table({ skill: "abyss", hole: ["SA", "SK"], board: ["SQ", "D7", "S4"], bets: [0, 0], pot: 200, chips: [900, 900], energy: 5, foeEnergy: 4, handName: "高牌", category: 0, best: [] });
    await shoot("shot-05-skill-table");

    await table({ board: ["H9", "CK", "H4", "H2", "SJ"], bets: [0, 0], pot: 800, chips: [600, 600], handName: "同花", category: 6, best: ["HK", "HQ", "H9", "H4", "H2"] });
    await page.evaluate(() => window.demo.settle({ pot: 800, bonus: 75, board: ["H9", "CK", "H4", "H2", "SJ"], mine: ["HK", "HQ"], theirs: ["CA", "DJ"], best: ["HK", "HQ", "H9", "H4", "H2"], theirBest: ["DJ", "SJ", "CA", "CK", "H9"], handNames: ["同花", "一对"], category: 6 }));
    await page.locator("#hand-settle-modal:not(.hidden)").waitFor();
    await shoot("shot-03-showdown");
    await context.close();
  }
} finally {
  await browser.close();
}
