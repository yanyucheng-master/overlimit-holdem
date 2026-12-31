const assert = require("node:assert/strict");

async function stable(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finite = document.getAnimations().filter((animation) =>
      animation.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.all(finite.map((animation) => animation.finished.catch(() => {})));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function selectLobbyMode(page, gameMode, skillMode) {
  await page.locator("#screen-auth.active").waitFor();
  await page.locator(`[data-lobby-mode-card="${skillMode}"]`).click();
  const modifier = page.locator("#lobby-overdrive");
  if ((await modifier.getAttribute("aria-checked") === "true") !== (gameMode === "overdrive")) await modifier.click();
  assert.equal(await page.locator(`[data-lobby-mode-card="${skillMode}"]`).getAttribute("aria-checked"), "true");
  assert.equal(await modifier.getAttribute("aria-checked"), String(gameMode === "overdrive"));
}

/** A friend match first asks where the host wants to sit; at the table unless told otherwise. */
async function pressLobbyAction(page, action) {
  await page.locator(`[data-room-action="${action}"]`).click();
  if (action === "create") await page.locator("#btn-duel-create").click();
}

async function startLobbyAction(page, gameMode, skillMode, action) {
  await selectLobbyMode(page, gameMode, skillMode);
  await pressLobbyAction(page, action);
}

async function openLobbyLab(page) {
  await page.locator('[data-lobby-mode-card="abyss"]').click();
  await page.locator("#btn-open-skill-lab").click();
  await page.locator("#screen-skill-lab.active").waitFor();
}

async function editLobbyName(page, value) {
  await page.locator("#btn-edit-name").click();
  await page.locator("#nickname-input").fill(value);
  await page.locator("#btn-save-name").click();
  await page.locator("#nickname-modal").waitFor({ state: "hidden" });
}

// The lobby must fit in one viewport. Inspect every hit target at scroll zero;
// scrolling a clipped control into view would conceal a layout regression.
async function auditLobbyLayout(page, viewport) {
  if (viewport) await page.setViewportSize(viewport);
  await page.evaluate(() => window.scrollTo(0, 0));
  await stable(page);
  const geometry = await page.evaluate(() => {
    const auth = document.getElementById("screen-auth");
    const box = (node) => node.getBoundingClientRect();
    const seen = (node) => { const rect = box(node); return rect.width > 1 && rect.height > 1 && getComputedStyle(node).visibility !== "hidden" && !node.closest("[inert]"); };
    const name = (node) => node.id || node.dataset.lobbyModeCard || node.textContent.trim() || node.className;
    // Everything a player reads or presses, one against the other. The two mode cards lie on
    // the table like a pair of hole cards, so they may touch each other and nothing else.
    const parts = [...auth.querySelectorAll(".lobby-logo, .brand-title, button, .lobby-loadout-skills > *, .skill-entry-copy > *, .skill-entry-go")].filter(seen);
    const card = (node) => node.matches("[data-lobby-mode-card]");
    const overlaps = parts.flatMap((node, i) => parts.slice(i + 1).filter((other) => {
      if (node.contains(other) || other.contains(node) || (card(node) && card(other))) return false;
      const [a, b] = [box(node), box(other)];
      return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    }).map((other) => `${name(node)} / ${name(other)}`));
    // The words of a mode card stand below its sign. Measured without the tilt of the card.
    auth.querySelectorAll("[data-lobby-mode-card]").forEach((mode) => {
      const [index, words] = [mode.querySelector(".mode-index"), mode.querySelector(".mode-copy")];
      const sign = Math.max(...[...index.querySelectorAll(".icon-box")].map((node) => index.offsetTop + node.offsetTop + node.offsetHeight));
      if (words.offsetTop < sign - 1) overlaps.push(`sign / words of ${name(mode)}`);
    });
    const clippedParts = parts.filter((node) => {
      const rect = box(node);
      return rect.left < -1 || rect.right > innerWidth + 1 || rect.top < -1 || rect.bottom > innerHeight + 1;
    }).map(name);
    const textClipped = [...auth.querySelectorAll(".lobby-mode-card strong, .lobby-mode-desc, .lobby-mode-card small, .lobby-overdrive strong, .lobby-overdrive small, .skill-entry-copy > *, .button span, .nav-link")]
      .filter((node) => seen(node) && (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1) && getComputedStyle(node).display !== "inline")
      .map(name);
    return {
      width: innerWidth, height: innerHeight, touch: matchMedia("(pointer: coarse)").matches,
      overflowX: document.documentElement.scrollWidth > innerWidth + 1 || document.body.scrollWidth > innerWidth + 1,
      pageScrolls: document.documentElement.scrollHeight > innerHeight + 1,
      overlaps, textClipped, clippedParts,
    };
  });
  const inaccessible = [];
  const controls = page.locator("#screen-auth button");
  for (let i = 0; i < await controls.count(); i++) {
    const node = controls.nth(i);
    if (!(await node.isVisible()) || await node.evaluate((target) => Boolean(target.closest("[inert]")))) continue;
    const result = await node.evaluate((target, smallest) => {
      const r = target.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { name: target.id || target.textContent.trim(), reachable: r.left >= -1 && r.right <= innerWidth + 1
        && r.top >= -1 && r.bottom <= innerHeight + 1 && r.height >= smallest && Boolean(hit && target.contains(hit)) };
    }, geometry.touch ? 43.5 : 36);
    if (!result.reachable) inaccessible.push(result.name);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  return { ...geometry, inaccessible, ok: !geometry.overflowX && !geometry.pageScrolls && !geometry.overlaps.length
    && !geometry.textClipped.length && !geometry.clippedParts.length && !inaccessible.length };
}

module.exports = { pressLobbyAction, stable, selectLobbyMode, startLobbyAction, openLobbyLab, editLobbyName, auditLobbyLayout };
