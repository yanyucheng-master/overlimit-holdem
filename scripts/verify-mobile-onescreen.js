#!/usr/bin/env node
/**
 * Phones: every screen fits without scrolling the page, and what a player needs is in view,
 * large enough for a finger and not under something else. Walks through a real skill match.
 */
const { chromium } = require("playwright");
const lobby = require("./lobby-test-helpers");
const { chromiumLaunchOptions, pinZhCNLocale } = require("./playwright-runtime");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3002";
const VIEWPORTS = [
  { name: "320x700", width: 320, height: 700 },
  { name: "360x800", width: 360, height: 800 },
  { name: "375x667", width: 375, height: 667 },
  { name: "375x812", width: 375, height: 812 },
  { name: "390x844", width: 390, height: 844 },
  { name: "393x852", width: 393, height: 852 },
  { name: "412x915", width: 412, height: 915 },
  { name: "430x932", width: 430, height: 932 },
  { name: "844x390", width: 844, height: 390 },
];

// What has to be in view on each screen; `press` marks what a finger has to hit.
const NEEDED = {
  skillLab: { press: ["#btn-back-skill-lab", "#btn-save-loadout", "#btn-clear-loadout"], see: ["#skill-lab-catalog"] },
  wait: { press: ["#btn-back-wait", "#btn-copy-room", "#btn-set-room-password"], see: ["#wait-room-id"] },
  game: {
    press: ["#btn-back-game", "#btn-settings", "button[data-action='fold']", "button[data-action='allin']", "#btn-raise", "#btn-toggle-skill-feed", "#skill-bar .skill-use-btn"],
    see: [".action-dock", "#skill-hud", "#btn-toggle-opponent-intel", "#self-cards", "#community-cards", "#pot-core", "#raise-scale"],
  },
};

async function measure(page, screen) {
  await lobby.stable(page);
  return page.evaluate(({ press, see }) => {
    const { scrollHeight, clientHeight, scrollWidth, clientWidth } = document.documentElement;
    const problems = [];
    if (scrollHeight > clientHeight + 1 || scrollWidth > clientWidth + 1) problems.push(`the page scrolls: ${scrollWidth}x${scrollHeight}`);
    const check = (selector, isPress) => {
      const node = document.querySelector(selector);
      if (!node) return problems.push(`${selector} is missing`);
      const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || !rect.width || !rect.height) return problems.push(`${selector} is not shown`);
      if (rect.left < -1 || rect.right > innerWidth + 1 || rect.top < -1 || rect.bottom > innerHeight + 1) {
        problems.push(`${selector} leaves the window: ${[rect.left, rect.top, rect.right, rect.bottom].map(Math.round)}`);
      }
      if (!isPress) return undefined;
      if (Math.min(rect.width, rect.height) < 35.5) problems.push(`${selector} is only ${Math.round(rect.width)}x${Math.round(rect.height)}`);
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      if (!node.disabled && !node.contains(top)) problems.push(`${selector} is covered by ${top?.id || top?.className}`);
      return undefined;
    };
    press.forEach((selector) => check(selector, true));
    see.forEach((selector) => check(selector, false));
    return problems;
  }, NEEDED[screen]);
}

async function runViewport(browser, { name, width, height }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const failures = [];
  const report = (screen, problems) => problems.forEach((problem) => failures.push(`${name} ${screen}: ${problem}`));
  page.on("pageerror", (error) => failures.push(`${name}: page error ${error.message}`));
  await page.addInitScript(pinZhCNLocale);
  await page.addInitScript(() => localStorage.setItem("overlimit_quickstart_v1", "seen"));
  await page.goto(BASE, { waitUntil: "networkidle" });

  for (const mode of ["off", "abyss"]) {
    await lobby.selectLobbyMode(page, "standard", mode);
    const { ok, ...audit } = await lobby.auditLobbyLayout(page);
    if (!ok) failures.push(`${name} lobby (${mode}): ${JSON.stringify(audit)}`);
  }

  await lobby.openLobbyLab(page);
  await page.locator("#skill-lab-catalog .skill-card").first().waitFor();
  await page.click("#btn-clear-loadout");
  const cards = page.locator("#skill-lab-catalog .skill-card-select");
  for (let i = 0; i < 6 && await page.locator("#btn-save-loadout").isDisabled(); i += 1) await cards.nth(i).click();
  report("loadout", await measure(page, "skillLab"));
  await page.click("#btn-save-loadout");
  await page.waitForSelector("#screen-auth.active");

  await lobby.startLobbyAction(page, "standard", "off", "create");
  await page.waitForSelector("#screen-wait.active");
  report("waiting room", await measure(page, "wait"));
  await page.click("#btn-back-wait");
  await page.waitForSelector("#screen-auth.active");

  await lobby.startLobbyAction(page, "standard", "abyss", "solo");
  await page.waitForSelector("#screen-game.active", { timeout: 25000 });
  await page.locator("#self-cards .card").nth(1).waitFor();
  await page.locator("#skill-bar .skill-use-btn").first().waitFor();
  report("table", await measure(page, "game"));
  await context.close();
  return failures;
}

(async () => {
  const browser = await chromium.launch(chromiumLaunchOptions({ headless: true }));
  const failures = [];
  try {
    for (const viewport of VIEWPORTS) failures.push(...await runViewport(browser, viewport));
  } finally {
    await browser.close();
  }
  console.log(JSON.stringify({ ok: !failures.length, sizes: VIEWPORTS.length, failures }, null, 2));
  process.exit(failures.length ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(2);
});
