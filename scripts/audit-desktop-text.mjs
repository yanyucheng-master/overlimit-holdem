// 桌面字号审计（Steam / Steam Deck 字号下限）。
//
// 在桌面 CSS 视口（默认 1280×800，即 Steam Deck；桌面版更大的窗口会整体等比放大）下，
// 依次打开大厅、设置、规则手册、技能构筑（含技能详情）、牌桌（含构筑情报）、结算面板、历史记录，
// 统计所有可见文字（包括 aria-hidden 的装饰文字）的实际渲染字号。
//
// 失败条件：
//   1. 任何文字 < 10px；
//   2. 说明性文字（含中文句读，或 ≥ 5 个含小写字母的英文单词，或 ≥ 16 个汉字）< 11.5px（下限 12px，留出动画缩放误差）；
//   3. 文字被 overflow: hidden / clip 截断。
//
// 用法：先 `npm start`，再 `npm run verify:desktop-text`。
// 环境变量：BASE_URL、DESKTOP_TEXT_SIZES（如 "[[1280,800],[1422,800]]"）、DESKTOP_TEXT_LOCALES（"zh,en"）、DESKTOP_TEXT_DIR（截图目录）。
import lobby from "./lobby-test-helpers.js";
import playwrightRuntime from "./playwright-runtime.js";
import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3002";
const SIZES = JSON.parse(process.env.DESKTOP_TEXT_SIZES || "[[1280,800]]");
const LOCALES = (process.env.DESKTOP_TEXT_LOCALES || "zh,en").split(",").map((value) => value.trim()).filter(Boolean);
const OUTPUT = path.resolve(process.env.DESKTOP_TEXT_DIR || "artifacts/desktop-text");
const MIN_TEXT_PX = 10;
const MIN_BODY_PX = 11.5;

function collectText() {
  const rows = [];
  const seen = new Set();
  const cssPath = (element) => {
    const parts = [];
    for (let node = element; node && node.nodeType === 1 && parts.length < 4; node = node.parentElement) {
      if (node.id) {
        parts.unshift(`#${node.id}`);
        break;
      }
      const classes = [...node.classList].filter((name) => !/^(is-|has-|ui-)/.test(name)).slice(0, 2);
      parts.unshift(node.tagName.toLowerCase() + (classes.length ? `.${classes.join(".")}` : ""));
    }
    return parts.join(" > ");
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent.replace(/\s+/g, " ").trim();
    const element = walker.currentNode.parentElement;
    if (!text || !element || seen.has(element)) continue;
    seen.add(element);
    if (element.closest(".sr-only,[hidden],template,script,style,noscript")) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue; // 含只给读屏用的 1px 文字
    if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) continue;
    let hidden = false;
    for (let node = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
        hidden = true;
        break;
      }
    }
    if (hidden) continue;
    const style = getComputedStyle(element);
    if (parseFloat(style.fontSize) === 0) continue; // 文字换成了图标
    const layoutHeight = element.offsetHeight || rect.height;
    const scale = layoutHeight ? rect.height / layoutHeight : 1;
    const size = parseFloat(style.fontSize) * (Number.isFinite(scale) && scale > 0 ? scale : 1);
    const clipped =
      (element.scrollWidth > element.clientWidth + 1 && ["hidden", "clip"].includes(style.overflowX) && style.textOverflow !== "ellipsis") ||
      (element.scrollHeight > element.clientHeight + 1 && ["hidden", "clip"].includes(style.overflowY) && !style.webkitLineClamp?.match(/^\d/));
    rows.push({ path: cssPath(element), text: text.slice(0, 48), size: Math.round(size * 10) / 10, clipped });
  }
  return rows;
}

function isBodyText(text) {
  const cjk = (text.match(/[㐀-鿿]/g) || []).length;
  const words = text.split(/\s+/).filter((word) => /[a-z]/.test(word)).length;
  return /[，。；！？]/.test(text) || words >= 5 || cjk >= 16;
}

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finite = document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.all(finite.map((animation) => animation.finished.catch(() => {})));
  });
  await page.waitForTimeout(200);
}

async function actionState(page) {
  return page.evaluate(() => {
    const ready = (selector) => {
      const node = document.querySelector(selector);
      return Boolean(node && !node.disabled && node.offsetParent);
    };
    const modal = document.getElementById("hand-settle-modal");
    return {
      check: ready('[data-action="check"]'),
      call: ready('[data-action="call"]'),
      street: (document.querySelector("#phase-text")?.textContent || "").trim(),
      settleOpen: Boolean(modal && !modal.classList.contains("hidden") && getComputedStyle(modal).display !== "none"),
    };
  });
}

async function passiveAction(page, state) {
  if (state.check) await page.click('[data-action="check"]').catch(() => {});
  else if (state.call) await page.click('[data-action="call"]').catch(() => {});
}

async function closeModals(page) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const open = await page.evaluate(() => [...document.querySelectorAll(".modal-layer")].some((modal) => !modal.classList.contains("hidden")));
    if (!open) return;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(350);
  }
}

await fs.mkdir(OUTPUT, { recursive: true });
const browser = await chromium.launch(playwrightRuntime.chromiumLaunchOptions({ headless: true }));
const failures = [];
const report = [];
try {
  for (const [width, height] of SIZES) {
    for (const locale of LOCALES) {
      const context = await browser.newContext({ viewport: { width, height } });
      const page = await context.newPage();
      await page.addInitScript(locale === "en" ? playwrightRuntime.pinEnUSLocale : playwrightRuntime.pinZhCNLocale);
      await page.addInitScript(() => {
        localStorage.setItem("overlimit_quickstart_v1", "seen");
        localStorage.setItem("abyss_skill_loadout_v2", JSON.stringify(["DEEP_BREATH", "RECYCLE", "BLOOD_BATTLE", "DEFENSE"]));
      });
      await page.goto(BASE, { waitUntil: "load" });
      await page.waitForTimeout(1600); // 等连接提示消失
      const screens = [];
      const snap = async (screen) => {
        await settle(page);
        const rows = await page.evaluate(collectText);
        screens.push(screen);
        rows.forEach((row) => report.push({ width, height, locale, screen, ...row }));
        await page.screenshot({ path: path.join(OUTPUT, `${screen}-${locale}-${width}x${height}.png`) });
      };
      const step = async (name, run) => {
        try {
          await run();
        } catch (error) {
          failures.push(`${width}x${height} ${locale} ${name}: 无法打开（${error.message.split("\n")[0]}）`);
        }
        await closeModals(page);
      };

      await snap("lobby");
      await step("settings", async () => {
        await page.click("#btn-settings");
        await page.locator("#settings-modal:not(.hidden)").waitFor();
        await snap("settings");
      });
      await step("rules", async () => {
        await page.click("#btn-open-rules");
        await page.locator("#rules-handbook-modal:not(.hidden)").waitFor();
        await snap("rules");
      });
      await step("lab", async () => {
        await lobby.openLobbyLab(page);
        // 右侧详情跟着焦点走；窗口太窄时改用弹窗。
        await page.locator("#skill-lab-catalog .skill-card-select").first().focus();
        await snap("lab");
        const zoom = page.locator("#skill-lab-catalog .skill-zoom-button").first();
        if (await zoom.isVisible()) {
          await zoom.click();
          await page.locator("#skill-preview-modal:not(.hidden)").waitFor();
          await snap("skill-preview");
          await page.keyboard.press("Escape");
          await page.waitForTimeout(300);
        }
        await page.keyboard.press("Escape");
        await page.waitForSelector("#screen-auth.active");
      });
      await step("table", async () => {
        await lobby.startLobbyAction(page, "standard", "abyss", "solo");
        await page.waitForSelector("#screen-game.active", { timeout: 20000 });
        for (let turn = 0; turn < 120; turn += 1) {
          await page.waitForTimeout(300);
          const state = await actionState(page);
          if ((state.check || state.call) && /^(翻牌|flop)$/i.test(state.street)) break;
          await passiveAction(page, state);
        }
        await snap("table");
        await page.click("#btn-toggle-opponent-intel");
        await snap("table-intel");
        await page.click("#btn-toggle-opponent-intel");
        let settled = false;
        for (let turn = 0; turn < 200 && !settled; turn += 1) {
          const state = await actionState(page);
          if (state.settleOpen) {
            await page.waitForTimeout(600);
            await snap("settle");
            settled = true;
            break;
          }
          await passiveAction(page, state);
          await page.waitForTimeout(250);
        }
        if (!settled) throw new Error("未等到结算面板");
        await page.waitForFunction(() => document.getElementById("hand-settle-modal")?.classList.contains("hidden"), null, { timeout: 15000 });
        await page.click("#btn-hand-history");
        await snap("history");
      });
      if (!screens.includes("settle")) failures.push(`${width}x${height} ${locale}: 未覆盖结算面板`);
      await context.close();
    }
  }
} finally {
  await browser.close();
}

const keyed = new Map();
for (const row of report) {
  const key = `${row.width}x${row.height} ${row.locale} ${row.path}`;
  const previous = keyed.get(key);
  if (!previous || row.size < previous.size) keyed.set(key, row);
}
for (const [key, row] of keyed) {
  if (row.size < MIN_TEXT_PX) failures.push(`${key}: ${row.size}px < ${MIN_TEXT_PX}px 「${row.text}」(${row.screen})`);
  else if (isBodyText(row.text) && row.size < MIN_BODY_PX) failures.push(`${key}: 说明文字 ${row.size}px < 12px 「${row.text}」(${row.screen})`);
}
for (const row of report.filter((entry) => entry.clipped)) {
  failures.push(`${row.width}x${row.height} ${row.locale} ${row.path}: 文字被截断「${row.text}」(${row.screen})`);
}

const summary = {
  ok: failures.length === 0,
  sizes: SIZES,
  locales: LOCALES,
  textElements: keyed.size,
  smallest: [...keyed.values()].sort((a, b) => a.size - b.size).slice(0, 8).map((row) => `${row.size}px 「${row.text}」`),
  failures: [...new Set(failures)],
  screenshots: OUTPUT,
};
console.log(JSON.stringify(summary, null, 2));
if (!summary.ok) process.exitCode = 1;
