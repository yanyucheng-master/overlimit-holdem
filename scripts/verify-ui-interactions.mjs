/**
 * What happens when a player presses something: the quick start, settings, the loadout page,
 * the notes about an opponent, raising and the small panels of the table, played by hand in
 * one browser, mostly against the bot. Where things stand is checked by verify-ui-onescreen.mjs.
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import runtime from "./playwright-runtime.js";
import lobby from "./lobby-test-helpers.js";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3002";
const LOADOUT = ["DEEP_BREATH", "RECYCLE", "BLOOD_BATTLE", "PROBE"];
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };

const failures = [];
let steps = 0;
async function step(name, run) {
  steps += 1;
  try { await run(); } catch (error) { failures.push(`${name}: ${error.message.split("\n").slice(0, 12).join(" ")}`); }
}

/** Runs in the page: every button in view has to be what a click in its middle reaches. */
function blockedButtons(scope) {
  return [...document.querySelectorAll(`${scope} button:not(:disabled)`)].flatMap((button) => {
    const style = getComputedStyle(button), box = button.getBoundingClientRect();
    let [left, right, top, bottom] = [Math.max(0, box.left), Math.min(innerWidth, box.right), Math.max(0, box.top), Math.min(innerHeight, box.bottom)];
    for (let node = button.parentElement; node; node = node.parentElement) {
      const clip = getComputedStyle(node), edge = node.getBoundingClientRect();
      if (clip.overflowX !== "visible") [left, right] = [Math.max(left, edge.left), Math.min(right, edge.right)];
      if (clip.overflowY !== "visible") [top, bottom] = [Math.max(top, edge.top), Math.min(bottom, edge.bottom)];
    }
    if (style.visibility === "hidden" || button.closest("[inert]") || right - left < 1 || bottom - top < 1) return [];
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return button.contains(hit) ? [] : [`${button.id || button.getAttribute("aria-label") || button.textContent.trim()} is under ${hit?.id || hit?.className || hit?.tagName}`];
  });
}
const allReachable = async (page, scope, size) => {
  if (size) await page.setViewportSize(size);
  await lobby.stable(page);
  assert.deepEqual(await page.evaluate(blockedButtons, scope), [], `buttons of ${scope} at ${JSON.stringify(size || page.viewportSize())}`);
};

const isOpen = (page, id) => page.locator(`#${id}`).evaluate((node) => !node.classList.contains("hidden"));
const focused = (page, selector) => page.waitForFunction((selector) => document.activeElement?.matches(selector), selector);
const press = (page, selector, state = "true") => page.locator(selector).click().then(() => page.waitForFunction(({ selector, state }) => document.querySelector(selector)?.getAttribute("aria-pressed") === state, { selector, state }));

async function quickStart(page) {
  const stage = "#quickstart-image-stage";
  const view = () => page.locator(stage).evaluate((node) => ({ scale: Number(node.dataset.zoomScale), x: Number(node.dataset.panX || 0), y: Number(node.dataset.panY || 0), busy: node.classList.contains("is-interacting") }));
  const status = (text) => page.waitForFunction((text) => document.getElementById("quickstart-page-status").textContent === text, text)
    .catch(async () => assert.fail(`page ${await page.locator("#quickstart-page-status").textContent()} instead of ${text}`));
  const drag = async (selector, dx, dy, from = 0.5) => {
    const box = await page.locator(selector).boundingBox();
    const x = box.x + box.width * from, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
  };
  /** Fingers are played as pointer events: [pointerId, from, to] in shares of the stage. */
  const touch = (fingers) => page.locator(stage).evaluate((node, fingers) => {
    const box = node.getBoundingClientRect();
    const fire = (type, id, [x, y], buttons) => node.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: "touch", isPrimary: id === 1, clientX: box.left + box.width * x, clientY: box.top + box.height * y, button: 0, buttons }));
    fingers.forEach(([id, from]) => fire("pointerdown", id, from, 1));
    fingers.forEach(([id, , to]) => fire("pointermove", id, to, 1));
    fingers.forEach(([id, , to]) => fire("pointerup", id, to, 0));
  }, fingers);

  await step("the quick start waits to be asked for", async () => {
    assert.equal(await isOpen(page, "quickstart-modal"), false);
    assert.equal(await page.evaluate(() => localStorage.getItem("overlimit_quickstart_v1")), null);
  });
  await step("a picture of the quick start can be zoomed and moved", async () => {
    await page.click("#btn-open-quickstart");
    await status("01 / 04");
    assert.equal(await page.locator("[data-quickstart-page]").count(), 4);
    assert.equal(await page.locator("#quickstart-modal [data-quickstart-zoom] img").count(), 5);
    await page.locator('[data-quickstart-page="1"] [data-quickstart-zoom]').click();
    await page.waitForFunction(() => document.getElementById("quickstart-image-expanded").naturalWidth > 0);
    await focused(page, "#btn-close-quickstart-image");
    assert.equal(await page.locator("#quickstart-image-title").textContent(), "翻牌前牌桌");
    assert.equal(await page.locator("#quickstart-modal").evaluate((node) => node.inert), true);
    assert.equal(await page.locator("#btn-quickstart-image-zoom-out").isDisabled(), true);
    const box = await page.locator(stage).boundingBox();
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
    await page.mouse.wheel(0, -520);
    await page.waitForFunction(() => Number(document.getElementById("quickstart-image-stage").dataset.zoomScale) > 1.5);
    const before = await view();
    await drag(stage, 64, 28);
    const after = await view();
    assert.ok(Math.abs(after.x - before.x) > 1 && !after.busy, "dragging moves the picture");
    await page.click("#btn-quickstart-image-reset");
    assert.deepEqual(await view(), { scale: 1, x: 0, y: 0, busy: false });
  });
  await step("on a phone two fingers zoom, one moves", async () => {
    await page.setViewportSize(PHONE);
    await touch([[1, [0.4, 0.5], [0.2, 0.5]], [2, [0.6, 0.5], [0.8, 0.5]]]);
    await page.waitForFunction(() => Number(document.getElementById("quickstart-image-stage").dataset.zoomScale) > 1.8);
    const before = await view();
    await touch([[1, [0.5, 0.5], [0.65, 0.55]]]);
    const after = await view();
    assert.ok(Math.abs(after.x - before.x) > 1 && !after.busy);
    await page.setViewportSize(DESKTOP);
    await page.keyboard.press("Escape");
    await focused(page, "[data-quickstart-zoom]");
    await status("01 / 04");
    await page.keyboard.press("Enter");
    await focused(page, "#btn-close-quickstart-image");
    assert.equal((await view()).scale, 1, "a picture opens at its own size");
    await page.click("#btn-close-quickstart-image");
  });
  await step("pages turn by button, key and swipe", async () => {
    await page.click("#btn-quickstart-next");
    await status("02 / 04");
    await page.keyboard.press("ArrowRight");
    await status("03 / 04");
    await lobby.stable(page);
    await drag("#quickstart-viewport", -300, 0, 0.8);
    await status("04 / 04");
    await page.waitForFunction(() => [...document.querySelectorAll('[data-quickstart-page="4"] img')].every((image) => image.complete && image.naturalWidth > 0));
    assert.equal(await page.locator("#btn-quickstart-next").textContent().then((text) => text.trim()), "开始游戏");
    await page.click("#btn-quickstart-next");
    await focused(page, "#btn-open-quickstart");
    assert.equal(await page.evaluate(() => localStorage.getItem("overlimit_quickstart_v1")), "seen");
  });
  await step("the quick start leads to the ranking of hands", async () => {
    await page.click("#btn-open-quickstart");
    await page.click('#quickstart-dots [data-quickstart-target="2"]');
    await page.click("#btn-quickstart-hands");
    await page.locator("#rules-handbook-modal:not(.hidden)").waitFor();
    assert.equal(await isOpen(page, "quickstart-modal"), false);
    await page.waitForFunction(() => document.querySelector('[data-rule-target="rule-hands"]').getAttribute("aria-current") === "true");
    await page.click("#btn-close-rules");
  });
}

async function settings(page) {
  await step("buttons are named, typed and not nested", async () => {
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("button")].filter((button) => button.getAttribute("type") !== "button" || button.querySelector("button")
      || !(button.classList.contains("hidden") || button.getAttribute("aria-label") || button.title || button.textContent.trim())).map((button) => button.outerHTML.slice(0, 120))), []);
  });
  await step("every all-in style can be tried in the settings", async () => {
    await page.click("#btn-settings");
    await page.locator("#settings-modal:not(.hidden)").waitFor();
    assert.equal(await page.locator("#btn-settings-lobby").isVisible(), false, "there is no way back to the lobby from the lobby");
    assert.equal(await page.locator('input[name="allin-style"]').count(), 8);
    await page.click("#btn-preview-allin");
    await page.locator("#flash-allin:not(.hidden)").waitFor();
    for (const style of ["verdict", "royal", "singularity", "eclipse", "ink", "shatter", "vault", "abyss"]) {
      await page.locator(`label:has(input[name="allin-style"][value="${style}"])`).click();
      // Click and look in one go: without a graphics card the first drawing can take longer than the show.
      const show = await page.evaluate(() => {
        document.getElementById("btn-preview-allin").click();
        const flash = document.getElementById("flash-allin");
        return { style: flash.dataset.allinStyle, stored: JSON.parse(localStorage.getItem("abyss_ui_settings_v2")).allInStyle, text: flash.innerText.replace(/\s+/g, " ").trim(), above: Number(getComputedStyle(flash).zIndex) > Number(getComputedStyle(document.getElementById("settings-modal")).zIndex) };
      });
      assert.deepEqual(show, { style, stored: style, text: "ALL IN", above: true });
      await page.evaluate(() => window.stopAllInEffect());
    }
    await page.click("#btn-close-settings");
  });
}

async function loadout(page) {
  const card = (id, part = ".skill-card-select") => `#skill-lab-catalog [data-skill-id="${id}"] ${part}`;
  const chosen = () => page.evaluate(() => [...document.querySelectorAll("#skill-lab-catalog .skill-card.selected")].map((node) => node.dataset.skillId).sort());
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("abyss_skill_loadout_v2") || "[]"));
  const meter = () => page.locator("#lab-load-meter").textContent().then((text) => text.match(/\d+/g).map(Number));
  const status = async () => {
    await page.locator('[data-lobby-mode-card="abyss"]').click();
    const read = async (locale) => {
      await page.click(`.lang-btn[data-locale="${locale}"]`);
      await page.waitForFunction((locale) => document.documentElement.dataset.locale === locale, locale);
      return (await page.locator("#lobby-loadout-status").textContent()).trim();
    };
    return { en: await read("en-US"), zh: await read("zh-CN") };
  };

  await step("the overdrive battery fills, shows its effects, empties and leaves nothing behind", async () => {
    const lit = () => page.locator("#screen-auth .battery-fx").evaluate((canvas) => {
      const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
      return data.some((value, i) => i % 4 === 3 && value > 0);
    });
    const cells = (full) => page.waitForFunction((full) => [...document.querySelectorAll(".battery-cells b")].every((cell) => getComputedStyle(cell, "::before").opacity === (full ? "1" : "0")), full);
    const quality = (animation) => page.evaluate((animation) => { state.settings.animation = animation; applySettings(); }, animation);
    const before = await page.evaluate(() => state.settings.animation);
    await quality("high");
    await page.click("#lobby-overdrive");
    await page.waitForTimeout(550);
    assert.equal(await lit(), true, "nothing is drawn when the battery is full");
    await cells(true);
    assert.equal(await page.evaluate(() => state.gameMode), "overdrive");
    await page.click("#lobby-overdrive");
    await cells(false);
    await page.waitForTimeout(1100);
    assert.equal(await lit(), false, "sparks stay on the canvas");
    await quality("low");
    await page.click("#lobby-overdrive");
    await cells(true);
    assert.equal(await page.locator(".battery-fx").isVisible(), false);
    assert.equal(await page.locator("#world-table.is-surging, .battery.is-surging").count(), 0, "the low tier plays the show");
    await page.click("#lobby-overdrive");
    await quality(before);
  });
  await step("static on the match button and a current round the chosen card while overdrive is on", async () => {
    const lit = (selector) => page.locator("#screen-auth").evaluate((lobby, selector) => {
      const canvas = lobby.querySelector(`${selector} > .current-fx`);
      if (!canvas?.width) return false;
      const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
      return data.some((value, i) => i % 4 === 3 && value > 0);
    }, selector);
    const [button, classic, skills] = ["#btn-find-match", '[data-lobby-mode-card="off"]', '[data-lobby-mode-card="abyss"]'];
    const shows = async (expected) => {
      let seen;
      for (let i = 0; i < 40; i++) {
        seen = [await lit(button), await lit(classic), await lit(skills)];
        if (String(seen) === String(expected)) return;
        await page.waitForTimeout(100);
      }
      assert.deepEqual(seen, expected);
    };
    const quality = (animation) => page.evaluate((animation) => { state.settings.animation = animation; applySettings(); }, animation);
    const before = await page.evaluate(() => state.settings.animation);
    await quality("high");
    await page.click(classic);
    await page.click("#lobby-overdrive");
    await shows([true, true, false]);
    await page.click(skills);
    await shows([true, false, true]);
    await page.click(classic);
    await shows([true, true, false]);
    await quality("low");
    await shows([false, false, false]);
    await quality("high");
    await shows([true, true, false]);
    await page.click("#lobby-overdrive");
    await shows([false, false, false]);
    await quality(before);
  });
  await step("the lobby says that a loadout is missing", async () => {
    assert.deepEqual(await status(), { en: "Complete your Skill Loadout", zh: "尚未完成技能配置" });
  });
  await step("the skill in focus is explained beside the catalog", async () => {
    await lobby.openLobbyLab(page);
    assert.equal(await page.locator("#skill-lab-catalog .skill-card").count(), 34);
    await page.locator(card("INTIMIDATION")).focus();
    await page.waitForFunction(() => document.getElementById("lab-detail").textContent.includes("恐吓"));
    assert.deepEqual(await chosen(), []);
    await allReachable(page, "#screen-skill-lab");
  });
  await step("every card has its picture, and the drawing where a picture cannot be had", async () => {
    await page.waitForFunction(() => [...document.querySelectorAll("#skill-lab-catalog .skill-pic")].filter((node) => node.complete && node.naturalWidth > 0).length === 34);
    const art = (part) => page.locator(`#skill-lab-catalog [data-skill-id="DESTINY"] .skill-card-art ${part}`);
    await art(".skill-pic").evaluate((node) => { node.src = "data:image/webp,"; }); // no picture at all, and nothing the console would report
    await art(".skill-icon").waitFor();
    assert.equal(await art(".skill-pic").count(), 0);
  });
  await step("crossing other skills on the way to the text does not replace it; resting on one does", async () => {
    const title = () => page.locator("#lab-detail .lab-detail-head strong").textContent();
    const middle = async (selector) => { const box = await page.locator(selector).boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
    const from = await middle(card("DEFENSE"));
    await page.mouse.move(...from);
    await page.waitForFunction(() => document.getElementById("lab-detail").textContent.includes("防守"));
    const to = await middle("#lab-detail");
    const names = new Set();
    for (let i = 1; i <= 24; i++) {
      await page.mouse.move(from[0] + (to[0] - from[0]) * i / 24, from[1] + (to[1] - from[1]) * i / 24);
      names.add(await title());
    }
    await page.waitForTimeout(400);
    names.add(await title());
    assert.deepEqual([...names], ["防守"]);
    await page.mouse.move(...await middle(card("RECYCLE")));
    await page.waitForFunction(() => document.getElementById("lab-detail").textContent.includes("回收利用"));
    assert.deepEqual(await chosen(), []);
  });
  await step("on a phone the explanation is a dialog; Escape closes it, then the page", async () => {
    await page.setViewportSize(PHONE);
    await page.locator(card("INTIMIDATION", ".skill-zoom-button")).click();
    await page.locator("#skill-preview-modal:not(.hidden)").waitFor();
    assert.equal((await page.locator("#skill-preview-title").textContent()).trim(), "恐吓");
    assert.deepEqual(await chosen(), []);
    await page.keyboard.press("Escape");
    assert.equal(await isOpen(page, "skill-preview-modal"), false);
    assert.equal(await page.locator("#screen-skill-lab.active").count(), 1);
    await page.keyboard.press("Escape");
    await page.locator("#screen-auth.active").waitFor();
    await lobby.openLobbyLab(page);
  });
  await step("a filter starts at the top of its list", async () => {
    await page.evaluate(() => { document.getElementById("skill-lab-catalog").scrollTop = 400; });
    await page.click('#skill-lab-filters [data-skill-filter="resource"]');
    const list = await page.evaluate(() => ({ top: document.getElementById("skill-lab-catalog").scrollTop, cards: document.querySelectorAll("#skill-lab-catalog .skill-card").length }));
    assert.ok(list.top === 0 && list.cards > 0 && list.cards < 34, JSON.stringify(list));
    await page.click('#skill-lab-filters [data-skill-filter="all"]');
    await page.setViewportSize(DESKTOP);
  });
  await step("one skill can be saved and is there again", async () => {
    await press(page, card("DEEP_BREATH"));
    assert.deepEqual(await meter(), [1, 8]);
    await page.click("#btn-save-loadout");
    await page.locator("#screen-auth.active").waitFor();
    assert.deepEqual(await saved(), ["DEEP_BREATH"]);
    await lobby.openLobbyLab(page);
    assert.deepEqual(await chosen(), ["DEEP_BREATH"]);
  });
  await step("what no longer fits steps back and says why", async () => {
    await page.click("#btn-clear-loadout");
    assert.equal(await page.locator("#btn-save-loadout").isDisabled(), true);
    for (const id of ["NULLIFICATION", "PROBE"]) await press(page, card(id));
    const [load] = await meter();
    const heavy = await page.evaluate((left) => state.skillCatalog.find((skill) => skill.load > left && !state.selectedLoadout.includes(skill.id)).id, 8 - load);
    assert.equal(await page.locator(`#skill-lab-catalog [data-skill-id="${heavy}"].is-blocked`).count(), 1);
    await page.click(card(heavy));
    assert.deepEqual(await chosen(), ["NULLIFICATION", "PROBE"]);
  });
  await step("the three sets are kept apart", async () => {
    await page.click("#btn-clear-loadout");
    for (const id of LOADOUT) await press(page, card(id));
    await page.click("#btn-save-loadout");
    await page.locator("#screen-auth.active").waitFor();
    await lobby.openLobbyLab(page);
    await page.locator("#lab-presets button").nth(1).click();
    assert.deepEqual(await chosen(), []);
    await press(page, card("FORTUNE"));
    await page.click("#btn-save-loadout");
    await page.locator("#screen-auth.active").waitFor();
    assert.deepEqual(await saved(), ["FORTUNE"]);
    await lobby.openLobbyLab(page);
    await page.locator("#lab-presets button").first().click();
    assert.deepEqual(await chosen(), [...LOADOUT].sort());
    await page.click("#btn-save-loadout");
    await page.locator("#screen-auth.active").waitFor();
    assert.deepEqual((await saved()).sort(), [...LOADOUT].sort());
    assert.deepEqual(await status(), { en: "Load 6/8", zh: "负载 6/8" });
  });
}

async function table(page) {
  const mine = () => page.waitForFunction(() => state.currentTurnPlayerId === state.playerId && !state.handSettling && !document.getElementById("btn-raise").disabled, null, { timeout: 90000 });
  const sent = () => page.evaluate(() => window.sentActions.splice(0));
  // What the opponent has shown by now depends on how it played, so only the guesses are looked at.
  const guesses = () => page.evaluate(() => [...document.querySelectorAll('#opponent-intel-slots .opponent-intel-tag[data-certainty="suspected"]')].map((tag) => tag.dataset.skillId));
  // The match goes on meanwhile: wait until the result of a hand has gone again.
  const clear = () => page.waitForFunction(() => !document.documentElement.classList.contains("has-modal-layer"), null, { timeout: 30000 });
  const intelLabel = () => page.locator("#btn-toggle-opponent-intel").getAttribute("aria-label");

  await step("one press starts one practice match", async () => {
    await page.locator('[data-lobby-mode-card="abyss"]').click();
    await page.evaluate(() => {
      window.sentActions = [];
      window.sentRooms = 0;
      socket.onAnyOutgoing((event, payload) => {
        if (event === "player_action") window.sentActions.push(payload);
        if (event === "create_solo_room") window.sentRooms += 1;
      });
      const button = document.querySelector('[data-room-action="solo"]');
      button.click();
      button.click();
    });
    await page.locator("#screen-game.active").waitFor({ timeout: 20000 });
    assert.equal(await page.evaluate(() => window.sentRooms), 1);
  });
  await step("a secret skill is reported once", async () => {
    await page.locator('[data-skill-use-id="PROBE"]:not(:disabled)').click({ timeout: 30000 });
    await page.waitForFunction(() => state.skillSelf?.probeActive);
    const lines = (await page.locator("#skill-log .skill-feed-entry").allInnerTexts()).filter((line) => line.includes("试探"));
    assert.equal(lines.length, 1, JSON.stringify(lines));
    assert.equal(await page.locator('#self-effects [data-effect-id="PROBE"]').count(), 1);
  });
  await step("a stop on the scale is what one press raises to", async () => {
    await mine();
    await sent();
    // The first stop above the minimum that is within reach.
    const stop = await page.evaluate(() => [...document.querySelectorAll("#raise-scale [data-stop]")].findIndex((button, index) => index > 0 && !button.disabled));
    await page.locator(`#raise-scale [data-stop="${stop}"]`).click();
    const amount = await page.evaluate((stop) => raiseScale.amounts[stop], stop);
    assert.equal(Number(await page.locator("#raise-value").textContent()), amount);
    await page.locator("#raise-input").focus();
    await page.keyboard.press("ArrowLeft");
    const lower = Number(await page.locator("#raise-value").textContent());
    assert.ok(lower < amount, `${lower} is not below ${amount}`);
    // The second press falls on a button that is already waiting for the table.
    await page.evaluate(() => { const button = document.getElementById("btn-raise"); button.click(); button.click(); });
    const actions = await sent();
    assert.deepEqual(actions.map(({ action, amount }) => [action, amount]), [["raise", lower]]);
  });
  await step("the settings lead back to the lobby, after a question", async () => {
    await clear();
    await page.click("#btn-settings");
    await page.click("#btn-settings-lobby");
    await page.locator("#leave-confirm-modal:not(.hidden)").waitFor();
    await page.click("#btn-leave-cancel");
    assert.equal(await page.locator("#screen-game.active").count(), 1);
  });
  await step("a skill on the table can be read up", async () => {
    await clear();
    assert.equal(await page.locator("#skill-bar .skill-zoom-button").count(), 4);
    await page.locator("#skill-bar .skill-zoom-button").first().click();
    await page.locator("#skill-preview-modal:not(.hidden)").waitFor();
    await page.click("#btn-skill-preview-done");
  });

  const choice = (id) => `.dossier-skill-choice[data-skill-id="${id}"]`;
  const mark = async () => {
    await page.click("#btn-mark-opponent-skills");
    await page.locator('#skill-choice-modal[data-variant="dossier"]:not(.hidden)').waitFor();
  };
  const keep = async () => {
    await page.click("#btn-skill-choice-confirm");
    await page.waitForFunction(() => document.getElementById("skill-choice-modal").classList.contains("hidden"));
  };
  await step("a suspicion is noted, replaced and dropped", async () => {
    await clear();
    await page.click("#btn-toggle-opponent-intel");
    await mark();
    assert.deepEqual((await page.locator("#skill-choice-filters [data-skill-filter]").allTextContents()).map((text) => text.trim()), ["全部", "情报", "攻击", "防御", "资源", "改牌", "协议"]);
    const shown = () => page.locator(".dossier-skill-choice:not(.is-filtered-out)").count();
    const all = await shown();
    assert.ok(await page.locator("#skill-choice-body").evaluate((body) => body.scrollHeight <= body.clientHeight + 1), "a computer shows every skill at once");
    await press(page, choice("PROBE"));
    await press(page, '#skill-choice-filters [data-skill-filter="resource"]');
    assert.ok(await shown() > 0 && await shown() < all);
    await press(page, '#skill-choice-filters [data-skill-filter="all"]');
    assert.equal(await page.locator(choice("PROBE")).getAttribute("aria-pressed"), "true", "a choice outlives the filter");
    await keep();
    assert.deepEqual(await guesses(), ["PROBE"]);
    assert.match(await intelLabel(), /推测：试探/);
    await mark();
    await press(page, choice("PROBE"), "false");
    await press(page, choice("COUNTER"));
    await keep();
    assert.deepEqual(await guesses(), ["COUNTER"]);
    await mark();
    await press(page, choice("COUNTER"), "false");
    await keep();
    assert.deepEqual(await guesses(), []);
    assert.doesNotMatch(await intelLabel(), /推测/);
  });
  await step("what is seen replaces what was suspected", async () => {
    const seen = await page.evaluate(() => {
      const opponent = getOpponent();
      const read = () => [...document.querySelectorAll('#opponent-intel-slots [data-skill-id="LOAN"]')].map((tag) => tag.dataset.certainty);
      saveSuspectedSkillIds(["LOAN"]);
      renderOpponentSkillIntel();
      const before = read();
      rememberPublicSkillIntel({ casterId: opponent.playerId, skillId: "LOAN" });
      renderOpponentSkillIntel();
      return { before, after: read() };
    });
    assert.deepEqual(seen, { before: ["suspected"], after: ["confirmed"] });
    assert.match(await intelLabel(), /已确认：.*贷款/);
  });

  // One small panel at a time; it closes the way it opened, by a press beside it and by Escape.
  const panels = { "opponent-skill-field": "#btn-toggle-opponent-intel", "skill-broadcast": "#btn-toggle-skill-feed" };
  for (const [size, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) for (const [id, opener] of Object.entries(panels)) {
    await step(`${id} opens and closes on a ${size}`, async () => {
      await page.setViewportSize(viewport);
      await clear();
      const open = () => page.locator(opener).getAttribute("aria-expanded").then((value) => value === "true");
      if (await open()) await page.click(opener);
      await page.click(opener);
      assert.equal(await open(), true);
      const box = await page.locator(`#${id}`).boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height <= viewport.height, JSON.stringify(box));
      const state = () => page.locator(`#${id}`).evaluate((node) => ({ inert: node.inert, hidden: node.getAttribute("aria-hidden") }));
      assert.deepEqual(await state(), { inert: false, hidden: "false" });
      await page.keyboard.press("Escape");
      assert.equal(await open(), false);
      await focused(page, opener);
      await page.click(opener);
      await page.click("#self-area .player-console");
      assert.equal(await open(), false, "a press beside the panel closes it");
    });
  }
  await step("the settings fit a phone during a match", async () => {
    await clear();
    await page.setViewportSize(PHONE);
    await page.click("#btn-settings");
    await lobby.stable(page);
    const box = await page.locator("#btn-settings-lobby").boundingBox();
    assert.ok(box.height >= 44 && box.y + box.height <= PHONE.height, JSON.stringify(box));
    await page.click("#btn-close-settings");
  });
  for (const size of [DESKTOP, PHONE, { width: 320, height: 568 }, { width: 844, height: 390 }, { width: 667, height: 375 }]) {
    await step(`nothing covers a button of the table at ${size.width}x${size.height}`, async () => {
      await clear();
      await allReachable(page, "#screen-game", size);
    });
  }
  await step("the all-in show takes 1.4 seconds", async () => {
    await page.setViewportSize(DESKTOP);
    const ms = await page.evaluate(() => new Promise((resolve) => {
      const flash = document.getElementById("flash-allin"), from = performance.now();
      window.playAllInEffect("verdict");
      const look = () => (flash.classList.contains("hidden") ? resolve(performance.now() - from) : requestAnimationFrame(look));
      look();
    }));
    assert.ok(ms > 1350 && ms < 2000, `${Math.round(ms)} ms`);
  });
}

const browser = await chromium.launch(runtime.chromiumLaunchOptions({ headless: true }));

/** Each part starts in a browser of its own, so one that fails does not take the next along. */
async function part(run, stored = {}) {
  const context = await browser.newContext({ viewport: DESKTOP });
  await context.addInitScript(runtime.pinZhCNLocale);
  await context.addInitScript((stored) => Object.entries(stored).forEach(([key, value]) => { if (localStorage.getItem(key) === null) localStorage.setItem(key, value); }), stored);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => failures.push(`page error: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error" && (!message.location()?.url || message.location().url.startsWith(BASE))) failures.push(`console: ${message.text()}`); });
  page.on("requestfailed", (request) => {
    // A music file still loading is dropped when the scene changes; that is not an error.
    if (request.url().startsWith(BASE) && !(request.url().includes("/assets/audio/") && request.failure()?.errorText === "net::ERR_ABORTED")) failures.push(`request: ${request.url()} ${request.failure()?.errorText}`);
  });
  try {
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => socket.connected && state.skillCatalogStatus === "ready");
    await run(page);
  } catch (error) {
    failures.push(error.stack || String(error));
  } finally {
    await context.close();
  }
}

try {
  await part(quickStart);
  await part(async (page) => {
    await settings(page);
    await step("nothing covers a button of the lobby", () => allReachable(page, "#screen-auth"));
  }, { overlimit_quickstart_v1: "seen" });
  await part(loadout, { overlimit_quickstart_v1: "seen" });
  await part(table, { overlimit_quickstart_v1: "seen", abyss_skill_loadout_v2: JSON.stringify(LOADOUT) });
} finally {
  await browser.close();
}
console.log(`interactions: ${steps} steps, ${failures.length} failed`);
failures.forEach((failure) => console.log(` - ${failure}`));
process.exit(failures.length ? 1 : 0);
