const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { ALL_IN_STYLES, ALL_IN_EFFECT_MS } = require("../game/allInFx");

const publicDir = path.join(__dirname, "..", "public");

function collectMatches(text, regex) {
  const values = [];
  for (const match of text.matchAll(regex)) values.push(match[1]);
  return values;
}

/** The ranges of characters a .woff2 can draw: its list of tables, then the cmap out of the compressed block. */
function characterRanges(file) {
  const font = fs.readFileSync(file);
  let at = 48;
  const varint = () => {
    let value = 0;
    do value = value * 128 + (font[at] & 127); while (font[at++] & 128);
    return value;
  };
  let before = 0;
  let start = -1;
  for (let left = font.readUInt16BE(12); left > 0; left -= 1) {
    const flags = font[at++];
    const [table, transform] = [flags & 63, flags >> 6];
    if (table === 63) at += 4; // a name of its own
    let size = varint();
    if ([10, 11].includes(table) ? transform !== 3 : transform !== 0) size = varint(); // glyf and loca are packed by default
    if (table === 0) start = before;
    before += size;
  }
  const cmap = zlib.brotliDecompressSync(font.subarray(at, at + font.readUInt32BE(20))).subarray(start);
  const maps = Array.from({ length: cmap.readUInt16BE(2) }, (_, i) => cmap.readUInt32BE(8 + 8 * i));
  const map = cmap.subarray(maps.find((offset) => cmap.readUInt16BE(offset) === 4));
  const bytes = map.readUInt16BE(6);
  return Array.from({ length: bytes / 2 }, (_, i) => [map.readUInt16BE(16 + bytes + 2 * i), map.readUInt16BE(14 + 2 * i)]);
}

describe("frontend DOM contract", () => {
  const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
  const client = fs.readFileSync(path.join(publicDir, "client.js"), "utf8");
  const rulebookData = fs.readFileSync(path.join(publicDir, "rulebook-data.js"), "utf8");
  const sheet = (name) => fs.readFileSync(path.join(publicDir, `${name}.css`), "utf8");
  const [base, controls, table, dialogs, allIn] = ["base", "controls", "table", "dialogs", "allin-fx"].map(sheet);
  const skillEffects = fs.readFileSync(path.join(publicDir, "skill-effects.css"), "utf8");
  const skillFxProfiles = fs.readFileSync(path.join(publicDir, "skill-fx-profiles.js"), "utf8");
  const skillFxManager = fs.readFileSync(path.join(publicDir, "skill-fx-manager.js"), "utf8");
  const skillDefinitions = fs.readFileSync(path.join(__dirname, "..", "game", "skills", "definitions.js"), "utf8");
  const catalogZh = fs.readFileSync(path.join(publicDir, "i18n", "catalog-zh-CN.js"), "utf8");

  test("HTML id 唯一", () => {
    const ids = collectMatches(html, /\bid=["']([^"']+)["']/g);
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    expect(duplicates).toEqual([]);
  });

  test("client.js 的 getElementById 引用均存在", () => {
    const htmlIds = new Set(collectMatches(html, /\bid=["']([^"']+)["']/g));
    const referenced = new Set(
      collectMatches(client, /(?:byId|getElementById)\(["']([^"']+)["']\)/g)
    );
    const missing = [...referenced].filter((id) => !htmlIds.has(id));
    expect(referenced.size).toBeGreaterThan(100);
    expect(missing).toEqual([]);
  });

  test("技能构筑玩家文案与 1–4 / 负载 8 配置保持一致", () => {
    expect(html).toMatch(/id="skill-lab-hint"[^>]*>1–4 个 · 负载 ≤ 8<\/p>/);
    expect(html).toMatch(/id="draft-status"[^>]*>选择 1–4 个技能，总负载不超过 8。<\/p>/);
    expect(html).not.toMatch(/2[–—-]4\s*个/);
    expect(client).toContain('skillLabHint: byId("skill-lab-hint")');
    expect(client).toContain("function currentSkillBuildLimits()");
    expect(client).toContain("function skillBuildRuleText");
    expect(client).toContain("el.skillLabHint.textContent = skillBuildRuleText({ compact: true })");
  });

  test("切语言会重绘动态文案且不误报连接恢复", () => {
    expect(client).toContain("function listJoin(");
    expect(client).toContain("function fillGameOverCopy(");
    expect(client).toContain("function fillMatchInviteText(");
    expect(client).toContain("function fillRematchStatus(");
    expect(client).toContain("{ relocalize: true }");
    expect(client).toContain("filterRulesHandbook(el.rulesSearch?.value || \"\")");
    expect(client).toContain("state.matchQueueGameMode");
    expect(client).toContain("opponentName: payload.opponentName || \"\"");
    expect(client).not.toContain('.join("、")');
    expect(client).not.toContain('.join("；")');
  });

  test("技能构筑卡使用目录摘要且详情继续使用简易/详细规则", () => {
    expect(skillDefinitions).toContain("const catalogSummary = skill.catalogSummary || skill.shortDescription || skill.description || \"\"");
    expect(skillDefinitions).toContain("catalogSummary: skill.catalogSummary");
    expect(client).toContain("skill.catalogSummary || skill.shortDescription || skill.description || \"\"");
    expect(client).toContain('description.className = "skill-card-copy skill-card-catalog-summary"');
    expect(client).toContain("function skillDescriptionText(skill)");
    expect(client).toContain("function skillCopy(skillOrId, field)");
    expect(client).toContain("skill.expertDescription || skill.description");
    expect(client).toContain("skill.shortDescription || skill.description");
  });

  test("所有静态按钮均声明 type 且不存在按钮嵌套", () => {
    const buttonTags = [...html.matchAll(/<button\b[^>]*>/g)].map((match) => match[0]);
    expect(buttonTags.length).toBeGreaterThan(30);
    expect(buttonTags.filter((tag) => !/\btype=["']button["']/.test(tag))).toEqual([]);

    let depth = 0;
    let nested = false;
    for (const match of html.matchAll(/<\/?button\b[^>]*>/g)) {
      if (match[0].startsWith("</")) depth -= 1;
      else {
        if (depth > 0) nested = true;
        depth += 1;
      }
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
    expect(nested).toBe(false);
    expect(html).toMatch(/id="btn-back-game"[^>]*aria-label="离开牌桌"/);
    expect(html).toMatch(/<span class="history-label"[^>]*>历史<\/span>/);
    expect(client).toContain('el.btnHandHistory.removeAttribute("data-count")');
  });

  test("每个 data-icon 都有对应的图标，只有图标的按钮都有名字", () => {
    const icons = require(path.join(publicDir, "icons.js"));
    const named = new Set(collectMatches(html, /data-icon="([^"]+)"/g));
    expect(named.size).toBeGreaterThan(8);
    named.forEach((name) => expect(icons.ui(name)).toContain("<svg"));
    [...html.matchAll(/<button\b[^>]*class="[^"]*icon-button[^"]*"[^>]*>/g)].forEach(([tag]) => expect(tag).toMatch(/aria-label="/));
  });

  test("每个技能都有一张图片，没有图片的编号退回线稿", () => {
    const icons = require(path.join(publicDir, "icons.js"));
    const { listSkillDefinitions } = require("../game/skills/definitions");
    const { TABLE_SKILLS } = require("../game/multi/skills/catalog");
    const ids = new Set([...listSkillDefinitions().map(({ id }) => id), ...Object.values(TABLE_SKILLS).map(({ id }) => id)]);
    const files = fs.readdirSync(path.join(publicDir, "assets", "skills")).sort();
    expect(files).toEqual([...icons.PICTURED_IDS].map((id) => `${id}.webp`).sort());
    ids.forEach((id) => {
      expect(icons.PICTURED_IDS).toContain(id);
      expect(icons.picture(id)).toContain(`src="./assets/skills/${id}.webp"`);
    });
    ["SIDE_BET", "UNKNOWN"].forEach((id) => expect(icons.picture(id)).toContain("<svg"));
  });

  test("手机技能局的历史按钮在播报里，桌边的历史按钮不会丢失入口", () => {
    const feed = html.slice(html.indexOf('id="skill-broadcast"'), html.indexOf('id="skill-log"'));
    expect(feed).toContain('id="btn-feed-history"');
    expect(client).toMatch(/btnFeedHistory\?\.addEventListener\("click", \(\) => \{\s*toggleTableRail\("feed"\);\s*openHandHistoryModal\(\);/);
    expect(table).toMatch(/\.game-screen:not\(\.no-skills\) #btn-hand-history \{ display: none; \}\s*\.game-screen:not\(\.no-skills\) \.feed-history \{ display: flex; \}/);
  });

  test("技能放大、四技能栏与单击加注控件已接入", () => {
    expect(html).toContain('id="skill-preview-modal"');
    expect(html).toContain('id="btn-close-skill-preview"');
    expect(html).toContain('id="raise-scale"');
    expect(html).toContain('id="deck-fx-anchor"');
    expect(client).toContain('className = "skill-zoom-button"');
    expect(client).toContain('className = "skill-selection-mark"');
    expect(client).toContain('className = "skill-slot is-"');
    expect(client).toContain('beginRealtimeRequest("action"');
    expect(client).toContain('beginRealtimeRequest("room"');
    expect(client).toContain('beginRealtimeRequest("skill"');
    expect(client).toContain("socket.connected &&");
  });

  test("牌桌结构：牌在桌上，人和按钮在桌外，操作区只管下注", () => {
    const slice = (from, close, start = html.indexOf(from)) => {
      expect(start).toBeGreaterThan(-1);
      return html.slice(start, html.indexOf(close, start) + close.length);
    };
    const centre = slice('<section class="table-center"', "</section>");
    ["phase-text", "pot-core", "community-cards", "deck-fx-anchor", "deck-stack", "skill-fx-stage-anchor", "table-effects"]
      .forEach((id) => expect(centre).toContain(`id="${id}"`));
    expect(centre).toContain('id="action-log" class="action-log sr-only"');
    expect(centre).not.toMatch(/id="(?:skill-hud|action-countdown|self-cards)"/);
    expect(centre.indexOf('id="pot-core"')).toBeLessThan(centre.indexOf('id="community-cards"'));

    const dock = slice('<section class="action-dock"', "</section>");
    ["turn-message", "action-countdown", "raise-scale", "raise-input"].forEach((id) => expect(dock).toContain(`id="${id}"`));
    expect(dock).toContain('class="poker-actions-layer"');
    expect(dock).not.toContain('id="skill-hud"');

    const feed = slice('<aside id="table-telemetry"', "</aside>");
    expect(feed).toContain('id="skill-broadcast"');
    expect(feed).toContain('id="skill-log"');
    const skills = slice('<aside id="own-skill-arsenal"', "</aside>");
    ["self-effects", "skill-hud", "skill-bar"].forEach((id) => expect(skills).toContain(`id="${id}"`));

    // What a skill effect measures: each player's extent and the free places for its line.
    ["opponent-area", "self-area"].forEach((id) => {
      const zone = slice(`<section id="${id}"`, "</section>");
      ["seat", "plate", "note"].forEach((spot) => expect(zone).toContain(`data-fx-spot="${spot}"`));
    });
  });

  test("对手构筑情报：只显示已确认与推测的技能，不泄露数量和负载", () => {
    const opponentSummaryStart = html.indexOf('id="btn-toggle-opponent-intel"');
    const opponentSummaryEnd = html.indexOf('</button>', opponentSummaryStart) + '</button>'.length;
    const opponentSummaryMarkup = html.slice(opponentSummaryStart, opponentSummaryEnd);
    expect(opponentSummaryMarkup).toContain('aria-controls="opponent-skill-field"');
    expect(opponentSummaryMarkup).toContain('id="opponent-intel-slots"');
    expect(opponentSummaryMarkup).toContain('class="opponent-intel-tags is-empty"');
    expect(opponentSummaryMarkup).not.toContain('class="is-unknown"');
    expect(opponentSummaryMarkup).not.toMatch(/<i\b/);
    expect(html).toContain('id="opponent-intel-live"');
    const intelClusterStart = html.indexOf('<div class="opponent-intel-cluster">');
    const intelClusterEnd = html.indexOf('</div>', html.indexOf('id="btn-mark-opponent-skills"'));
    const intelClusterMarkup = html.slice(intelClusterStart, intelClusterEnd);
    expect(intelClusterMarkup.indexOf('id="btn-toggle-opponent-intel"')).toBeLessThan(
      intelClusterMarkup.indexOf('id="opponent-skill-field"')
    );
    expect(intelClusterMarkup).toContain('id="opponent-skill-bar"');
    expect(intelClusterMarkup).toContain('id="btn-mark-opponent-skills"');
    expect(html).toContain('id="btn-close-opponent-intel"');
    expect(html).toContain('id="btn-close-skill-feed"');

    expect(client).toContain('el.skillBar.dataset.count = String(equippedSkillIds.length)');
    expect(client).toContain('function syncOpponentIntelSummary(opponent, known, suspected)');
    const summaryFunction = client.slice(
      client.indexOf('function syncOpponentIntelSummary'),
      client.indexOf('function renderOpponentSkillIntel')
    );
    expect(summaryFunction).not.toMatch(/\d+\s*\/\s*4/);
    expect(summaryFunction).not.toContain('负载');
    expect(summaryFunction).toContain('...confirmedIds.map');
    expect(summaryFunction).toContain('...suspectedIds.map');
    expect(summaryFunction).toContain('.filter((skillId) => !confirmedIds.includes(skillId))');
    expect(summaryFunction).toContain('"opponent-intel-tag is-" + entry.certainty');
    expect(client).toContain('function syncOpponentIntelToggleAccessibility(accessibleDetails = null)');
    expect(client).toContain('expanded ? t("intel.closeDetails") : t("intel.openDetails")');
    expect(table).toContain(".opponent-intel-tag.is-suspected::after");
    expect(client).toContain('outside(el.opponentSkillField, el.btnToggleOpponentIntel)) toggleTableRail("intel")');
    expect(client).toContain('outside(el.skillBroadcast, el.btnToggleSkillFeed)) toggleTableRail("feed")');
    expect(client).toContain('opponentEnergy: el.opponentEnergy?.closest(".skill-energy-row") || el.opponentArea');

    expect(html).toContain('class="settle-community-block"');
    expect(html).toContain('class="settle-outcome"');
    expect(html).toContain('class="settle-meta-row"');
    expect(dialogs).toMatch(/\.modal-panel \{[^}]*max-height: 100%;[^}]*overflow: auto;/);
  });

  test("选择技能目标时标题和按钮固定，只有列表滚动", () => {
    expect(dialogs).toMatch(/\.skill-command-panel \{[^}]*grid-template-rows: auto auto minmax\(0, 1fr\) auto;/);
    expect(dialogs).toMatch(/\.skill-choice-body \{[^}]*overflow-y: auto;/);
    expect(client).toContain('el.skillChoiceBody.scrollTop = 0');
    expect(client).toContain('focus({ preventScroll: true })');
  });

  test("storage failures and modal focus are handled defensively", () => {
    expect(client).toContain("function safeStorageGet");
    expect(client).toContain("function safeStorageSet");
    expect(client).not.toMatch(/\b(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)/);
    expect(client).toContain("mainContent.inert = hasModal");
    expect(client).toContain('event.key !== "Tab"');
  });

  test("四页快速入门复用大厅、规则与技能入口，实机素材均可放大查看", () => {
    const start = html.indexOf('id="quickstart-modal"');
    const end = html.indexOf('id="rules-handbook-modal"', start);
    const markup = html.slice(start, end);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect((markup.match(/data-quickstart-page="[1-4]"/g) || []).length).toBe(4);
    expect((markup.match(/data-quickstart-zoom(?:\s|>)/g) || []).length).toBe(5);
    expect((markup.match(/aria-label="放大查看/g) || []).length).toBe(5);
    expect(html).toContain('id="btn-open-quickstart"');
    expect(html).toContain('id="quickstart-page-status"');
    expect(markup).toContain('id="quickstart-image-modal"');
    expect(markup).toContain('id="quickstart-image-stage"');
    expect(markup).toContain('id="quickstart-image-expanded"');
    expect(markup).toContain('id="btn-quickstart-image-zoom-out"');
    expect(markup).toContain('id="btn-quickstart-image-reset"');
    expect(markup).toContain('id="btn-quickstart-image-zoom-in"');
    expect(markup).toContain('id="btn-close-quickstart-image"');
    expect(client).toContain('quickStart: "overlimit_quickstart_v1"');
    expect(client).toContain("function renderQuickStartPage");
    expect(client).toContain("function releaseQuickStartPointer");
    expect(client).toContain("function openQuickStartImage");
    expect(client).toContain("function closeQuickStartImage");
    expect(client).toContain("function setQuickStartImageScale");
    expect(client).toContain("function beginQuickStartImagePointer");
    expect(client).toContain('top === el.quickStartImageModal');
    expect(client).not.toContain("!hasPendingReconnect && !state.quickStartSeen");
    expect(client).toContain('el.btnOpenQuickStart?.addEventListener("click", () => openQuickStart({ page: 1 }))');
    expect(client).toContain('openRulesFromQuickStart("rule-hands")');
    expect(client).toContain("openSkillsFromQuickStart");
    expect(html).toMatch(/id="lobby-navigation"[\s\S]*id="btn-open-quickstart"/);
    expect(html).not.toContain('class="quickstart-entry"');
    expect(dialogs).toMatch(/\.quickstart-viewport \{[^}]*touch-action: pan-y;/);
    expect(dialogs).toMatch(/\.quickstart-image-stage \{[^}]*touch-action: none;/);
    [
      "shot-01-preflop.webp",
      "shot-02-flop.webp",
      "shot-03-showdown.webp",
      "shot-04-loadout.webp",
      "shot-05-skill-table.webp",
    ].forEach((filename) => {
      const asset = path.join(publicDir, "assets", "tutorial", filename);
      const enAsset = path.join(publicDir, "assets", "tutorial", "en-US", filename);
      expect(fs.existsSync(asset)).toBe(true);
      expect(fs.statSync(asset).size).toBeGreaterThan(20_000);
      expect(fs.existsSync(enAsset)).toBe(true);
      expect(fs.statSync(enAsset).size).toBeGreaterThan(20_000);
      expect(markup).toContain(`./assets/tutorial/${filename}`);
      expect(markup).toContain(`data-tutorial-src-zh="./assets/tutorial/${filename}"`);
      expect(markup).toContain(`data-tutorial-src-en="./assets/tutorial/en-US/${filename}"`);
    });
    expect(client).toContain("function applyTutorialImages");
    expect(client).toContain("function displayPlayerName");
    ["+25", "+50", "+75", "+100", "+250", "+400", "+500"].forEach((bonus) => {
      expect(markup).toContain(`<strong>${bonus}</strong>`);
    });
  });

  test("完整规则 V1.0 接入结构化数据、全文搜索与移动目录", () => {
    const dataScript = html.indexOf('<script src="./rulebook-data.js"></script>');
    const clientScript = html.indexOf('<script src="./client.js"></script>');
    expect(dataScript).toBeGreaterThan(-1);
    expect(dataScript).toBeLessThan(clientScript);
    [
      "rules-search-results",
      "rules-search-results-list",
      "btn-rules-menu",
      "rules-toc-backdrop",
      "btn-rules-top",
    ].forEach((id) => expect(html).toContain(`id="${id}"`));
    expect(client).toContain("function renderRulesHandbook");
    expect(client).toContain("function rebuildRulesSearchIndex");
    expect(client).toContain("function scrollToRulesTarget");
    expect(client).toContain("function highlightRulesTarget");
    expect(client).toContain("function setRulesTocOpen");
    expect(client).toContain('target.querySelector(".rules-chapter-heading")');
    expect(client).toContain("highlight: Boolean(query)");
    expect(client).toContain("getRulebook().sections.length !== 18");
    expect(rulebookData).toContain('id: "rule-skills"');
    expect(rulebookData).toContain('id: "rule-protocols"');
    expect(dialogs).toContain(".rules-toc.is-open");
    expect(dialogs).toMatch(/\.rules-table-wrap \{ overflow-x: auto; \}/);
    // The folded table of contents and the page agree on when there is no room for it.
    const narrow = "(max-width: 760px), (max-aspect-ratio: 11/10)";
    expect(client).toContain(`window.matchMedia("${narrow}")`);
    expect(dialogs).toContain(`@media ${narrow} {`);
  });

  test("扩大的点击区只属于按钮自己，名牌和空白不挡住牌桌", () => {
    expect(table).toMatch(/\.player-zone \{[^}]*pointer-events: none; \}/);
    expect(table).toMatch(/\.player-zone > \* \{ pointer-events: auto; \}/);
    expect(table).toMatch(/\.player-zone > \.fx-spot \{[^}]*pointer-events: none; \}/);
    expect(table).toMatch(/\.table-telemetry \{[^}]*pointer-events: none; \}/);
  });

  test("旧的专家模式、旧样式表和旧字体不再使用", () => {
    [html, client].forEach((source) => expect(source).not.toMatch(/pro-player-mode|proMode|\b(?:style|salon|table-v2|lobby-v2|loan-ui|lobby-feedback|desktop)\.(?:css|js)\b/));
    const fonts = fs.readFileSync(path.join(publicDir, "fonts", "fonts.css"), "utf8");
    expect(new Set(collectMatches(fonts, /font-family: '([^']+)'/g))).toEqual(new Set(["Barlow", "Saira Semi Condensed", "Noto Sans SC", "Smiley Sans"]));
    collectMatches(html, /<link rel="stylesheet" href="\.\/([^"]+)"/g).forEach((name) => expect(fs.existsSync(path.join(publicDir, name))).toBe(true));
  });

  test("技能名的每个字都在标题字体里；缺了就按 fonts/README.md 重新生成子集", () => {
    const copy = ["skills-zh-CN", "multi-skills"].map((name) => fs.readFileSync(path.join(publicDir, "i18n", `${name}.js`), "utf8")).join("\n");
    const names = collectMatches(copy, /(?:\bname"?: |zhProtocol\()"([^"]+)"/g);
    expect(names).toEqual(expect.arrayContaining(["深呼吸", "协议--同花顺", "喜上眉梢", "两对"]));
    const ranges = characterRanges(path.join(publicDir, "fonts", "smiley-sans-oblique-ui-subset.woff2"));
    const has = (character) => ranges.some(([first, last]) => character.codePointAt(0) >= first && character.codePointAt(0) <= last);
    expect(names.filter((name) => ![...name].every(has))).toEqual([]);
  });

  test("已发出的公共牌不会继承空牌位样式", () => {
    const renderCardRow = client.match(
      /function renderCardRow\(container, cards, options\) \{[\s\S]+?\n\}/
    )?.[0];
    expect(renderCardRow).toBeTruthy();
    expect(renderCardRow).toContain("slot: false");
    expect(renderCardRow).toContain("slot: Boolean(settings.slot)");
  });

  test("ALL IN 逻辑计时与视觉时长保持一致", () => {
    expect(client).toContain(`const ALL_IN_EFFECT_MS = ${ALL_IN_EFFECT_MS};`);
    expect(allIn).toContain(`--allin-duration: ${ALL_IN_EFFECT_MS}ms`);
  });

  test("ALL IN 提供八种可持久化样式且演出文字仅保留 ALL IN", () => {
    const styles = [...ALL_IN_STYLES];
    expect(styles).toHaveLength(8);
    expect(client).toContain(`const ALL_IN_STYLES = Object.freeze(${JSON.stringify(styles).replace(/,/g, ", ")})`);
    expect(client).toContain("ALL_IN_STYLES.includes(stored.allInStyle)");
    expect(client).toContain("document.documentElement.dataset.allinStyle");
    expect(client).toContain("el.flash.dataset.allinStyle = shown");
    styles.forEach((styleId) => {
      expect(html).toContain(`name="allin-style" value="${styleId}"`);
      expect(allIn).toContain(`[data-allin-style="${styleId}"]`);
    });

    const effectStart = html.lastIndexOf("<div", html.indexOf('id="flash-allin"'));
    const effectEnd = html.lastIndexOf("<div", html.indexOf('id="river-overload"'));
    const effectMarkup = html.slice(effectStart, effectEnd);
    const visibleText = effectMarkup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    expect(visibleText).toBe("ALL IN");
    expect(effectMarkup).not.toMatch(/[\u3400-\u9fff]/);
  });

  test("手机端 ALL IN 触觉反馈具备兼容降级", () => {
    expect(client).toContain("const ALL_IN_VIBRATION_PATTERN");
    expect(client).toContain("function playAllInHaptics()");
    expect(client).toContain('typeof navigator.vibrate !== "function"');
    expect(client).toContain('state.settings.animation === "low"');
    expect(client).toContain("navigator.vibrate(pattern)");
    expect(client).toContain("playFxHaptics(ALL_IN_VIBRATION_PATTERN)");
    expect(client).toMatch(/playAllInHaptics\(\);\s+playTone\("allin"\)/);
    expect(client).toContain("if (!preview) playAllInHaptics()");
  });

  test("V2 精确目标选择已替代旧式反制弹窗", () => {
    expect(html).not.toContain('id="skill-reaction-modal"');
    expect(client).not.toContain('socket.emit("skill:counter:skip"');
    expect(client).toContain("function openSkillTargetOptions");
    ["INTEL_ONE", "CHEAT", "NULLIFICATION", "DESTINY"].forEach((skillId) => {
      expect(client).toContain(`skillId === "${skillId}"`);
    });
    expect(html).toContain('id="btn-cancel-skill-target"');
    expect(client).toContain("function beginNullifyTargeting");
    expect(client).toContain('type: "NULLIFY_BOARD"');
    expect(client).not.toContain('variant: "nullification"');
    expect(client).toContain("is-nullify-targeting");
    expect(table).toContain("is-nullify-targeting");
    expect(html).toContain('id="opponent-skill-field"');
    expect(html).toContain('id="btn-mark-opponent-skills"');
    expect(html).toContain('id="skill-choice-filters"');
    expect(client).toContain('t("intel.remaining"');
    expect(client).toContain('skillMatchesLabFilter(skill, activeFilter)');
    expect(client).toContain("function renderOpponentSkillIntel()");
    expect(client).toContain('skillLoadout: "abyss_skill_loadout_v2"');
    expect(html).toContain('id="self-energy"');
    expect(html).toContain('id="self-energy-cap"');
    expect(html).toContain('id="opponent-visible-energy"');
    expect(html).toContain('id="settle-opp-energy"');
    expect(html).toContain('id="settle-chip-ledger"');
    expect(html).toContain('id="btn-hand-history"');
    expect(html).toContain('id="hand-history-modal"');
    expect(client).toContain("function renderSettleChipLedger");
    expect(client).toContain('t("settle.rankBonus"');
    expect(client).toContain("handRankBonusValue");
    expect(client).toContain('t("settle.rowDefense")');
    expect(client).toContain("function openHandHistoryModal()");
    expect(html).toContain('id="opponent-energy-pop"');
    expect(html).toContain('id="btn-energy-pop-confirm"');
    expect(html).toContain('id="btn-energy-pop-close"');
    expect(client).toContain("function getOpponentVisibleEnergy()");
    expect(client).toContain("function getKnownOpponentEnergy()");
    expect(client).toContain("function getConfirmedInferredEnergy()");
    expect(client).toContain("function confirmOpponentEnergyInference()");
    expect(client).toContain("function clearConfirmedInferredEnergy()");
    expect(client).toMatch(/function getOpponentVisibleEnergy\(\) \{\s*return getPublicOpponentEnergy\(\);\s*\}/);
    expect(client).toContain("state.confirmedInferredEnergy");
    expect(client).toContain("is-inferred");
    expect(client).toContain("clearConfirmedInferredEnergy()");
    expect(table).toContain(".opponent-energy-metric.is-inferred");
    expect(client).toContain("state.knownOpponentEnergy");
    expect(client).toContain("function showHandSettlementReview");
    expect(client).toContain("function fillHandSettleModal");
    expect(client).not.toContain("Math.max(0, Number(opponent");
    expect(html).toContain('id="btn-skill-preview-novice"');
    expect(html).toContain('id="btn-skill-preview-expert"');
    expect(html).toContain(">简易</button>");
    expect(html).toContain(">详细</button>");
    expect(html).not.toContain(">新手</button>");
    expect(html).not.toContain(">专家规则</button>");
    expect(client).toContain("shortDescription");
    expect(client).toContain("skillExpertText");
  });

  test("首发技能特效由数据配置驱动，公开与秘密通道保持隔离", () => {
    expect(html).toContain('id="skill-effect-layer"');
    expect(html).toContain('id="skill-fx-live"');
    expect(client).toContain("const SKILL_FX_STALE_MS = 2500");
    expect(skillFxManager).toContain("profilesApi.fxDuration");
    expect(client).toContain("function announceSkillResolved");
    expect(client).toContain("function announcePrivateSkillResult");
    expect(client).toContain("function getSkillFxManager");
    expect(client).toContain("rememberSkillFxRequest");
    expect(client).toContain("announceNullificationReveals");
    expect(client).toContain("payload.restored");
    expect(skillEffects).toContain("pointer-events: none");
    // The former broadcast cards are gone; one name plate says it on the stage.
    expect(html).not.toContain("skill-fx-public");
    expect(skillFxProfiles).toContain("PROTOCOL_SHOWDOWN_PROFILE");
    expect(skillFxProfiles).toContain('id: "DISGUISE"');
    expect(skillFxProfiles).not.toContain('id: "ENDGAME",');
    expect(skillFxManager).toContain("canRenderSkillFx");
    expect(skillFxManager).toContain("SHAKE_ALLOWLIST");
  });

  test("公平持久锁由权威手牌状态驱动，不由临时动画节点维持", () => {
    expect(html).toContain('id="self-fairness-lock"');
    expect(html).toContain('id="opponent-fairness-lock"');
    expect(html).toContain('data-i18n-attr="aria-label:intel.fairnessLockSelf title:intel.fairnessLockSelf"');
    expect(html).toContain('data-i18n-attr="aria-label:intel.fairnessLockOpponent title:intel.fairnessLockOpponent"');
    expect(client).toContain("const fairnessLocked = Boolean(enabled && state.skillState?.fairnessActive)");
    expect(client).toContain("badge.classList.toggle(\"hidden\", !fairnessLocked)");
    expect(table).toContain(".fairness-lock-badge");
  });

  test("技能选择随权威回合失效，移动技能抽屉不会穿透或污染无技能局", () => {
    expect(client).toContain("function invalidateSkillChoiceIfStale");
    expect(client).toContain("context.turnId !== (state.turnId || null)");
    expect(client).toContain("pending.type !== \"SKILL_TARGET\" && pending.type !== \"NULLIFY_BOARD\"");
    expect(client).toContain("cancelNullifyTargeting({ restoreFocus: false })");
    expect(client).toContain("closeSkillChoiceModal({ render: false, restoreFocus: false })");
    expect(client).toContain("function syncTableRailAccessibility");
    expect(client).toContain("el.opponentSkillField.inert = intelHidden");
    expect(client).toContain("el.skillBroadcast.inert = feedHidden");
    expect(client).toContain("rememberPublicSkillIntel(payload)");
    expect(html).not.toContain('id="btn-toggle-cards"');
    expect(client).toContain("renderCardRow(el.selfCards, state.myCards");
    expect(client).toContain("function applySkillRuntimeUi()");
    expect(client).toContain("container.dataset.rowSignature === signature");
    expect(table).toMatch(/\.no-skills :is\(\.table-telemetry, \.feed-tab\) \{ display: none; \}/);
    expect(table).toMatch(/\.no-skills \.own-skill-arsenal \{ display: none; \}/);
    expect(table).toMatch(/\.is-feed-open \.skill-log \{[^}]*overflow-y: auto;/);
  });

  test("技能牌堆审计包含最终牌区守恒检查", () => {
    expect(client).toContain("const finalZoneCodes = [");
    expect(client).toContain("finalZoneCodes.length === 52");
    expect(client).toContain('t("fairness.auditFail")');
    expect(catalogZh).toContain("技能审计发现牌张守恒异常");
  });

  test("设置面板提供安全返回大厅入口且设置触发器无边框", () => {
    expect(html).toContain('id="btn-settings-lobby"');
    expect(html).toContain('id="settings-navigation"');
    expect(client).toContain("el.btnSettingsLobby?.addEventListener");
    expect(base).toMatch(/\.settings-trigger \{/);
  });

  test("ALL IN 后仍完整展示按牌面分级的结算时长", () => {
    expect(client).toContain("const HAND_SETTLE_MS = 2000");
    expect(client).toContain("settleMs: totalSettleMs");
    expect(client).not.toContain("totalSettleMs - remainingEffectMs");
  });

  test("入口资源与模式选择控件存在", () => {
    expect(html).toContain('<script src="./client.js"></script>');
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('data-lobby-mode-card="off" role="radio" aria-checked="true"');
    expect(html).toContain('data-lobby-mode-card="abyss" role="radio" aria-checked="false"');
    expect(html).toMatch(/id="lobby-overdrive"[^>]*role="switch" aria-checked="false"/);
    expect((html.match(/data-lobby-mode-card=/g) || [])).toHaveLength(2);
    expect((html.match(/data-room-action=/g) || [])).toHaveLength(3);
    expect(html).not.toMatch(/protocol-card|protocol-btn|name="protocol"|name="game-mode"|name="skill-mode"|id="input-name"/);
    expect(client).not.toMatch(/protocolCards|protocolInputs|protocolButtons|inputName|selectedModeTag|selectedSkillTag/);
    expect(html).toContain('data-room-action="match"');
    expect(html).toContain('data-room-action="solo"');
    expect(html).toContain('data-room-action="create"');
    expect(html).toContain('id="btn-open-skill-lab"');
    expect(html).toContain('id="btn-open-rules"');
    expect(html).toContain('id="btn-settings-rules"');
    expect(html).toContain('id="rules-handbook-modal"');
    expect(html).toContain('id="rules-search"');
    expect(client).toContain("function openRulesHandbook");
    expect(client).toContain("function filterRulesHandbook");
    expect(html).toContain('id="screen-skill-lab"');
    expect(html).toContain('id="skill-lab-catalog"');
    expect(html).toContain('id="skill-lab-filters"');
    expect(client).toContain("function compareSkillLabOrder");
    expect(client).toContain("function visibleSkillLabCatalog");
    expect(client).toContain('label: "情报"');
    expect(client).toContain('label: "协议"');
    expect(html).toContain('data-stop="3"');
    expect(html).toContain('id="skill-draft-panel"');
    expect(html).toContain('id="skill-hud"');
    expect(html).toContain('id="join-password-modal"');
    expect(html).toContain('id="input-wait-password"');
    expect(html).toContain('id="btn-set-room-password"');
    expect(html).not.toContain('id="input-password"');
    expect(html).not.toContain('id="input-join-password"');
  });

  test("技能播报保留本人私有结果，情报看到的牌写入本机 feed", () => {
    expect(client).toContain("function rememberPrivateSkillFeed");
    expect(client).toContain("skillSelfLog");
    expect(client).toContain('t("intel.feedEmpty")');
    expect(catalogZh).toContain("暂无公开技能事件");
    expect(client).not.toContain("等待公开技能事件");
    expect(client).toContain('mine ? t("intel.me") : displayPlayerName(');
    expect(client).toContain("rememberPrivateSkillFeed({");
    expect(client).toContain("isGenericSecretSummary");
    expect(table).toContain(".skill-feed-entry.is-self");
    expect(client).toMatch(/applyAuthoritativeSkillLog[\s\S]*state\.skillRecentLog = \[\];[\s\S]*entries\.forEach\(rememberSkillFeedEntry\)/);
    expect(client).not.toMatch(/function applyAuthoritativeSkillLog[\s\S]*skillSelfLog = \[\]/);
  });
});
