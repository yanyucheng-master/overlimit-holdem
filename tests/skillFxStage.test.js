const fs = require("fs");
const path = require("path");

const publicDir = path.join(__dirname, "..", "public");
const read = (name) => fs.readFileSync(path.join(publicDir, name), "utf8");

// The stage only needs a canvas for text measuring and a few plain nodes, so a
// handful of stubs is enough to run every scene without a browser or a GPU.
const context2d = { measureText: (text) => ({ width: String(text).length * 30 }), font: "", letterSpacing: "0px" };
function makeNode(name, box, code = "") {
  const classes = new Set();
  return {
    name, style: {}, dataset: code ? { cardCode: code } : {}, textContent: "120",
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), has: (c) => classes.has(c) },
    getBoundingClientRect: () => ({ left: box[0], top: box[1], width: box[2], height: box[3], right: box[0] + box[2], bottom: box[1] + box[3] }),
    parentElement: null, setAttribute() {}, remove() { this.removed = true; }, appendChild(child) { child.parentNode = this; return child; },
  };
}
const art = require("../public/skill-fx-art");
const engine = require("../public/skill-fx-engine");
const scenes = require("../public/skill-fx-scenes");
const profiles = require("../public/skill-fx-profiles");
const managerApi = require("../public/skill-fx-manager");
const audio = require("../public/skill-fx-audio");

// After the modules: some of them set themselves up when they find a real page.
global.document = {
  createElement: (tag) => (tag === "canvas" ? { getContext: () => context2d, classList: { add() {}, remove() {} }, style: {} } : makeNode(tag, [0, 0, 10, 10])),
};
global.getComputedStyle = () => ({ fontWeight: "700", fontSize: "20px", fontFamily: "sans-serif", letterSpacing: "0px", color: "#fff" });

afterAll(() => { delete global.document; delete global.getComputedStyle; });

const HANDS = {
  1: ["SA", "HK", "SJ", "S9", "H7"], 2: ["HK", "SK", "SJ", "S9", "H7"], 3: ["HK", "SK", "S9", "D9", "SJ"],
  4: ["S9", "C9", "D9", "HK", "SJ"], 5: ["D8", "S9", "HT", "SJ", "CQ"], 6: ["HA", "HK", "H9", "H6", "H2"],
  7: ["S9", "C9", "D9", "HK", "CK"], 8: ["S9", "H9", "C9", "D9", "SJ"], 9: ["S8", "S9", "ST", "SJ", "SQ"],
};

function layout(width, height, board = ["S9", "HK", "D4"]) {
  const x = (k) => width * k, y = (k) => height * k, nodes = {};
  const put = (name, l, t, w, h, code) => { nodes[name] = makeNode(name, [x(l), y(t), x(w), y(h)], code); };
  put("table", 0, 0.07, 1, 0.83); put("center", 0.4, 0.45, 0.1, 0.1); put("community", 0.32, 0.48, 0.22, 0.09); put("pot", 0.41, 0.4, 0.04, 0.06); put("potValue", 0.42, 0.42, 0.03, 0.03); put("deck", 0.6, 0.48, 0.04, 0.09);
  for (let i = 0; i < 5; i += 1) put("board:" + i, 0.32 + i * 0.045, 0.48, 0.04, 0.09, board[i] || "");
  [["self", 0.78], ["opponent", 0.1]].forEach(([seat, top]) => {
    put(seat, 0.25, top, 0.36, 0.1); put(seat + "Panel", 0.25, top, 0.36, 0.1); put(seat + "Cards", 0.26, top, 0.09, 0.09); put(seat + "Chips", 0.38, top + 0.03, 0.03, 0.02); put(seat + "Bet", 0.42, top + 0.03, 0.02, 0.02);
    put(seat + "Energy", 0.13, top + 0.02, 0.04, 0.02); put(seat + "Skills", 0.02, top + 0.02, 0.15, 0.08); [0, 1].forEach((i) => put(`${seat}Card:${i}`, 0.26 + i * 0.045, top, 0.04, 0.09, seat === "self" ? ["SA", "H7"][i] : ""));
  });
  put("fold", 0.08, 0.91, 0.17, 0.06); put("dock", 0.08, 0.9, 0.7, 0.08); put("callAmount", 0.28, 0.93, 0.03, 0.02); put("turn", 0.24, 0.5, 0.04, 0.06); put("skill:PROBE", 0.03, 0.83, 0.13, 0.04);
  return nodes;
}
function settlementLayout(nodes, width, height, cards) {
  const put = (name, l, t, w, h, code) => { nodes[name] = makeNode(name, [width * l, height * t, width * w, height * h], code); };
  put("settlePanel", 0.19, 0.22, 0.62, 0.56); put("settleHeader", 0.2, 0.23, 0.6, 0.07); put("settleBoard", 0.2, 0.31, 0.6, 0.24); put("settleLedger", 0.2, 0.6, 0.6, 0.14); put("settleTotal", 0.44, 0.71, 0.1, 0.03);
  put("settleSelf", 0.21, 0.43, 0.28, 0.1); put("settleOpponent", 0.51, 0.43, 0.28, 0.1); for (let i = 0; i < 8; i += 1) put("settleStep:" + i, 0.21, 0.61 + i * 0.015, 0.3, 0.014);
  cards.forEach((code, i) => put("settleCard:" + code, 0.32 + i * 0.05, 0.33, 0.04, 0.09, code)); nodes.settleTotal.textContent = "你本手实际获得 400";
}

// Records nothing, refuses nonsense: every number handed to the GPU must be finite.
function strictRenderer(width, height) {
  const seen = { quads: new Set(), ribbons: new Set(), draws: 0, standIns: [] };
  const check = (what, value) => {
    if (typeof value === "number") { if (!Number.isFinite(value)) throw new Error(`${what} is ${value}`); } else if (Array.isArray(value)) value.forEach((v, i) => check(`${what}[${i}]`, v));
  };
  const fields = (name, o) => ["x", "y", "w", "h", "rot", "alpha", "a", "b", "c", "rx", "ry", "rz", "lift", "squash"].forEach((key) => { if (o[key] !== undefined) check(`${name}.${key}`, o[key]); });
  return {
    seen, cssW: width, cssH: height, quality: 1, off: [0, 0], gl: { deleteBuffer() {}, deleteVertexArray() {} }, resize: () => false, begin() { seen.standIns = []; }, end() {}, clear() {}, dispose() {},
    quad(name, o, time) { if (!art.QUADS[name]) throw new Error("unknown quad " + name); seen.quads.add(name); seen.draws += 1; fields(name, o); seen.watch?.(name, o, time * 1000); if (name === "text" || name === "reel" || name === "stamp") expect(o.tex).toBeTruthy(); if (name === "reel") seen.standIns.push(o); },
    ribbon(name, points, thickness, o) { if (!art.RIBBONS[name]) throw new Error("unknown ribbon " + name); seen.ribbons.add(name); seen.draws += 1; check(name + ".points", [...points]); check(name + ".width", typeof thickness === "function" ? [thickness(0), thickness(0.5), thickness(1)] : thickness); fields(name, o); },
    particles(system, o, seconds) { expect(system).toBeTruthy(); check("particles.time", seconds); if (o.alpha !== undefined) check("particles.alpha", o.alpha); seen.draws += 1; },
    card(o) { fields("card", o); seen.draws += 1; seen.standIns.push(o); }, createParticles(data) { check("particle data", [...data.slice(0, engine.INSTANCE_FLOATS * 3)]); return { data }; }, texture: (key) => ({ key }),
  };
}

function runScene(id, { side = "self", width = 1440, height = 900, board, settlement = null, nodes = null, seed = 0.37, step = 40, ...env } = {}) {
  const map = nodes || layout(width, height, board), profile = profiles.getSkillFxProfile(id) || { accent: "#d8e8f0", secondary: "#79b9c9" };
  const duration = env.duration || (settlement ? scenes.settlementMs(settlement) : profiles.fxDuration(profile, "high", env.variant || ""));
  if (settlement) settlementLayout(map, width, height, settlement.cards || []);
  const host = makeNode("layer", [0, 0, width, height]), stage = new engine.FxStage({ host, board: () => map.table || null });
  stage.canvas = { parentNode: host, classList: { add() {}, remove() {} } }; stage.renderer = strictRenderer(width, height); stage.renderer.seen.watch = env.watch; stage.manual = true;
  const build = id.startsWith("ENDGAME") ? scenes.SCENES[id] : scenes.sceneFor(id, { event: { context: settlement ? "settlement" : "table", data: settlement ? { settlement } : {} } });
  const run = stage.play(build, {
    anchor: (name) => map[name] || null, event: {}, skillId: id, profile, side, foe: side === "self" ? "opponent" : "self", variant: "default", status: "SUCCESS", failed: env.status === "FAILED",
    settlement: Boolean(settlement) || env.atSettlement === true, accent: profile.accent, secondary: profile.secondary, mayShake: true, upgradeAt: null, cutMs: 0, ...env, duration, data: settlement ? { settlement } : env.data || {},
  }, { duration, seed });
  // How solid the scene's own copy is while it keeps a real card off the table.
  const handovers = {};
  for (let ms = 0; ms <= duration + run.stopTotal + 80; ms += step) {
    stage.seek(ms);
    Object.values(map).filter((node) => /Card:|^board:/.test(node.name) && node.classList.has(engine.HIDDEN_CLASS)).forEach((node) => {
      const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
      const solid = stage.renderer.seen.standIns.filter((card) => Math.hypot(card.x - x, card.y - y) < box.width * 0.9).reduce((most, card) => Math.max(most, card.alpha ?? 1), 0);
      handovers[node.name] = { taken: handovers[node.name]?.taken ?? solid, returned: solid };
    });
  }
  const { resultAt } = run.fx, { draws } = stage.renderer.seen; stage.stop(run);
  const held = Object.values(map).filter((node) => node.classList.has(engine.HIDDEN_CLASS)).map((node) => node.name);
  const moved = Object.values(map).filter((node) => Object.values(node.style).some((value) => value)).map((node) => node.name);
  return { run, resultAt, draws, held, moved, duration, handovers };
}

const after = (codes) => () => codes;
const CASES = [
  ["INTIMIDATION"], ["BLOOD_BATTLE"], ["BLOOD_BATTLE", { variant: "dual" }], ["BLOOD_BATTLE", { upgradeAt: 1700 }], ["DESPERATION"], ["DEFENSE"],
  ["CHEAT", { data: { ownIndex: 0, zone: "community", index: 1, before: ["SA", "H7"], after: after(["HK", "H7"]), boardBefore: ["S9", "HK", "D4"], boardAfter: after(["S9", "SA", "D4"]) } }],
  ["CHEAT", { side: "opponent", data: { zone: "community", index: 1, boardBefore: ["S9", "HK", "D4"], boardAfter: after(["S9", "C3", "D4"]) } }],
  ["CHEAT", { data: { ownIndex: 1, zone: "opponent", index: 0, before: ["SA", "H7"], after: after(["SA", "DQ"]) } }], ["CHEAT", { data: { ownIndex: 0, zone: "next", index: 0, before: ["SA", "H7"], after: after(["CJ", "H7"]) } }],
  ["CHEAT", { data: { ownIndex: 0, zone: "deck_random", index: 0, before: ["SA", "H7"], after: after(["S7", "H7"]) } }], ["CHEAT", { status: "FAILED", data: { ownIndex: 1, zone: "opponent", index: 0, before: ["SA", "H7"] } }],
  ["DEEP_BREATH"], ["DEEP_BREATH", { variant: "refund", data: { amount: 2 }, atSettlement: true }], ["PERCEPTION"],
  ["INTEL_ONE", { data: { zone: "opponent", card: "DQ" } }], ["INTEL_ONE", { data: { zone: "future", boardIndex: 4, card: "ST" } }], ["INTEL_ONE", { status: "FAILED", data: { zone: "opponent", card: null } }],
  ["CLAIRVOYANCE", { data: { energy: 5, events: 3 } }], ["CLAIRVOYANCE", { data: { energy: null, events: 0 } }], ["ALERT"], ["PROBE"], ["COUNTER", { variant: "arm" }], ["COUNTER", { data: { victimSkill: "血战" } }], ["FAIRNESS"], ["DEAD_END"],
  ["TOP_SECRET", { data: { stamp: "绝密" } }], ["NULLIFICATION", { data: { mode: "board", boardIndex: 1, card: "HK" } }], ["NULLIFICATION", { data: { mode: "board", boardIndex: 4, card: null } }], ["NULLIFICATION", { data: { mode: "hole" } }],
  ["NULLIFICATION", { status: "FAILED", data: { mode: "hole" } }], ["NULLIFICATION", { variant: "reveal", data: { mode: "board", boardIndex: 1, card: "HK" } }], ["RECYCLE", { atSettlement: true }],
  ["FORTUNE", { data: { node: "hole", from: ["SA", "H7"], to: ["SA", "HA"] } }], ["FORTUNE", { data: { node: "hole", from: ["C2", "H7"], to: ["SA", "HA"] } }], ["FORTUNE", { data: { node: "next", from: ["C2"], to: ["DA"], boardIndex: 3 } }], ["FORTUNE", { variant: "resource", data: { node: "resource" }, atSettlement: true }],
  ["DESTINY", { data: { card: "DA" }, board: ["S9", "HK", "D4", "C2"] }], ["DESTINY", { status: "FAILED", data: { card: "DQ" } }], ["RESTART", { data: { from: ["SA", "H7"], to: ["CQ", "DT"] } }],
  ["STEAL", { data: { amount: 100, ownFrom: 900, ownTo: 1000, foeFrom: 900, foeTo: 800 } }], ["STEAL", { data: { amount: 60, ownFrom: 900, ownTo: 960, foeFrom: 60, foeTo: 0, kill: true } }], ["STEAL", { data: { amount: 0, hidden: true } }],
  ["LOAN", { variant: "chip", data: { amount: 100, repay: 150, from: 900, to: 1000 } }], ["LOAN", { variant: "energy", data: { amount: 5, repay: 6 } }], ["RETREAT", { variant: "arm" }], ["RETREAT", { variant: "return", data: { potFrom: 200, potTo: 0, selfFrom: 900, selfTo: 1000, opponentFrom: 900, opponentTo: 1000 } }], ["DISGUISE"],
  ["LAST_ACT"], ["SIDE_BET"], ["SIDE_BET", { side: "self", data: { self: true } }], ["BOUNTY"], ["OPEN_CARD"], ["OPEN_CARD", { data: { cards: [{ card: "HK", node: () => null }] } }],
  ["TAX", { data: { amount: 150, payers: [() => null] } }], ["TAX"], ["DAGGER"], ["SPECTATE"], ["ALIEN_CALL", { data: { boardIndex: 3, card: "HK" } }], ["INSURANCE", { data: { amount: 200 } }], ["SWEEP"], ["EXECUTE"],
];

describe("skill stage", () => {
  test("every skill, the neutral result and Endgame own a scene and a score", () => {
    Object.keys(profiles.SKILL_FX_PROFILES).forEach((id) => {
      expect(typeof scenes.sceneFor(id)).toBe("function");
      expect(audio.SCORES).toContain(id);
    });
    ["RESULT", "SETTLEMENT", "ENDGAME_DECLARE", "ENDGAME_KILL"].forEach((id) => {
      expect(typeof scenes.SCENES[id]).toBe("function");
      expect(audio.SCORES).toContain(id);
    });
    expect(audio.SCORES).toContain("blood-upgrade");
    // No two skills may share a scene: that was the first complaint about the old set.
    const own = Object.keys(profiles.SKILL_FX_PROFILES).map((id) => scenes.SCENES[id]);
    expect(new Set(own).size).toBe(own.length);
  });

  test.each(CASES.map(([id, env = {}]) => [`${id} ${env.variant || env.data?.zone || env.data?.mode || env.data?.node || ""} ${env.status || ""}`.trim(), id, env]))("%s runs on desktop and phone, from both seats, and gives everything back", (_name, id, env) => {
    [[1440, 900], [390, 844]].forEach(([width, height]) => {
      (env.side ? [env.side] : ["self", "opponent"]).forEach((side) => {
        const result = runScene(id, { ...env, side, width, height });
        expect(result.draws).toBeGreaterThan(40);
        expect(result.held).toEqual([]);
        expect(result.moved).toEqual([]);
        // The main hit leaves time to read what it did.
        expect(result.resultAt).toBeGreaterThan(0);
        expect(result.duration - result.resultAt).toBeGreaterThanOrEqual(300);
      });
    });
  });

  test("a real card never blinks when a scene takes it or gives it back", () => {
    const taken = CASES.flatMap(([id, env = {}]) => (env.side ? [env.side] : ["self", "opponent"]).flatMap((side) => {
      const { handovers } = runScene(id, { ...env, side, step: 20 });
      return Object.entries(handovers).map(([card, solid]) => ({ scene: `${id} ${env.variant || env.data?.zone || env.data?.node || ""} ${side}`, card, ...solid }));
    }));
    expect(taken.length).toBeGreaterThan(24);
    expect(taken.filter((entry) => entry.taken < 0.85 || entry.returned < 0.85)).toEqual([]);
  });

  test("scenes survive a table that has nothing to point at", () => {
    CASES.forEach(([id, env = {}]) => { expect(() => runScene(id, { ...env, nodes: {}, step: 120 })).not.toThrow(); });
  });

  // Plates as the page lays them out: below, left, top and right, on a computer and on two phones.
  test.each([
    [1536, 776, [[623, 610, 290, 52], [163, 388, 164, 48], [686, 9, 164, 48], [1209, 202, 164, 48]]],
    [390, 844, [[8, 571, 374, 46], [4, 425, 108, 46], [141, 52, 108, 46], [278, 192, 108, 46]]],
    [360, 640, [[33, 407, 294, 37], [30, 320, 85, 36], [138, 41, 85, 36], [245, 149, 85, 36]]],
  ])("plum blossoms open one by one at every seat of a %i x %i table, the largest with the chips", (width, height, plates) => {
    plates.forEach((box) => {
      const open = new Map(), nodes = { selfPanel: makeNode("selfPanel", box), selfChips: makeNode("selfChips", [box[0] + 40, box[1] + 22, 50, 16]) };
      const { resultAt } = runScene("SWEEP", { nodes, width, height, step: 20, watch: (name, o, at) => { if (name === "blossom" && o.a[0] > 0.4 && !open.has(o.seed)) open.set(o.seed, { ...o, at }); } });
      const order = [...open.values()], last = order[order.length - 1];
      expect(order).toHaveLength(7);
      order.slice(1).forEach((blossom, i) => expect(blossom.at - order[i].at).toBeGreaterThanOrEqual(120));
      order.forEach(({ x, y }) => expect(x > 0 && x < width && y > 0 && y < height).toBe(true));
      expect(last.at).toBeGreaterThanOrEqual(resultAt);
      expect(audio.hitAt({ event: { skillId: "SWEEP", status: "SUCCESS" } })).toBe(resultAt);
    });
  });

  test("all nine protocols and stacked multipliers run on the settlement panel", () => {
    Object.entries(HANDS).forEach(([category, cards]) => {
      const settlement = { category: Number(category), cards, running: [100, 200], effects: [{ skillId: "PROTOCOL_PAIR", factor: 2, step: 3 }] };
      [[1440, 900], [390, 844]].forEach(([width, height]) => {
        const result = runScene("PROTOCOL_PAIR", { settlement, width, height });
        expect(result.draws).toBeGreaterThan(40);
        expect(result.held).toEqual([]);
        expect(result.moved).toEqual([]);
      });
      // A reconnected viewer may not have the cards on screen. The multiplier still lands.
      expect(() => runScene("PROTOCOL_PAIR", { settlement: { ...settlement, cards: [] } })).not.toThrow();
    });
    const effects = [{ skillId: "PROTOCOL_FULL_HOUSE", factor: 2, step: 3 }, { skillId: "BLOOD_BATTLE", factor: 2, step: 4 }, { skillId: "DESPERATION", factor: 3, step: 5 }, { skillId: "DEFENSE", factor: 0.5, step: 6 }];
    const stacked = { category: 7, cards: HANDS[7], running: [60, 120, 240, 720, 360], effects };
    expect(runScene("PROTOCOL_FULL_HOUSE", { settlement: stacked }).draws).toBeGreaterThan(40);
    ["PROBE", "DEAD_END"].forEach((skillId) => expect(() => runScene(skillId, { settlement: { category: 0, cards: [], running: [100, 150], effects: [{ skillId, factor: skillId === "PROBE" ? null : 3, amount: 50, step: 3 }] } })).not.toThrow());
  });

  test("settlement effects fit the time the server leaves them", () => {
    const allowance = (settleMs) => settleMs + 700 - 460 - 120;
    const list = (n) => Array.from({ length: n }, (_, i) => ({ skillId: i ? "BLOOD_BATTLE" : "PROTOCOL_STRAIGHT_FLUSH" }));
    expect(scenes.settlementMs({ category: 9, effects: list(4) })).toBeLessThanOrEqual(allowance(6000));
    // A hand that ends before the flop shows its result for two seconds only.
    expect(scenes.settlementMs({ category: 0, effects: [{ skillId: "DEAD_END" }, { skillId: "PROBE" }] })).toBeLessThanOrEqual(allowance(2000));
  });

  test("Endgame runs both scenes and can open on its last frame", () => {
    ["ENDGAME_DECLARE", "ENDGAME_KILL"].forEach((id) => {
      [["终", "局"], ["EN", "DG"]].forEach((words) => {
        [[1440, 900], [390, 844]].forEach(([width, height]) => expect(runScene(id, { duration: 2700, data: { words, execution: true }, width, height }).draws).toBeGreaterThan(40));
      });
    });
    const client = read("client.js");
    expect(client).toContain("playEndgameScene(barrier.kind, node, { still: true });");
    expect(client).toContain("playEndgameScene(kind, node, { execution, durationMs: fullMotionMs });");
    expect(client.slice(client.indexOf("function clearPresentationCoordinator"), client.indexOf("function triggerProtocolBurst"))).toContain("stopEndgameScene();");
    expect(read("index.html").match(/class="endgame-word"/g)).toHaveLength(2);
  });

  test("scenes only use materials that exist and anchors the client can answer", () => {
    const source = read("skill-fx-scenes.js"), client = read("client.js");
    const quads = [...source.matchAll(/fx\.(?:quad|full)\(\s*"([a-z]+)"/g)], ribbons = [...source.matchAll(/fx\.(?:line|ribbon)\(\s*"([a-z]+)"/g)];
    expect(quads.length).toBeGreaterThan(100);
    expect(ribbons.length).toBeGreaterThan(30);
    quads.forEach(([, name]) => expect(art.QUADS).toHaveProperty(name));
    ribbons.forEach(([, name]) => expect(art.RIBBONS).toHaveProperty(name));
    [...Object.keys(art.QUADS).map((name) => "quad:" + name), ...Object.keys(art.RIBBONS).map((name) => "ribbon:" + name), "card", "particles"].forEach((key) => expect(art.PROGRAMS).toContain(key));
    const resolver = client.slice(client.indexOf("function skillFxAnchor"), client.indexOf("function clearSkillFxQueue"));
    const names = [...source.matchAll(/fx\.(?:box|el)\(\s*"([a-zA-Z]+):?"/g)].map(([, name]) => name);
    expect(names.length).toBeGreaterThan(30);
    new Set(names).forEach((name) => {
      const seat = /^(self|opponent)(Panel|Cards|Card|Chips|Bet|Energy|Skills)$/.exec(name);
      expect(resolver.includes(`case "${name}"`) || (seat && resolver.includes(`"${seat[2]}"`)) || resolver.includes(`"${name}"`)).toBe(true);
    });
  });

  test("the plate says what happened in the player's own language", () => {
    const client = read("client.js");
    const plates = ["zh-CN", "en-US"].map((locale) => { const file = read(`i18n/catalog-${locale}.js`), start = file.indexOf("      plate: {"); return file.slice(start, file.indexOf("\n      }", start)); });
    const keys = new Set([...client.matchAll(/fx\.plate\.([a-zA-Z]+)/g)].map(([, key]) => key));
    const plain = client.slice(client.indexOf("const plain = {"), client.indexOf('if (plain) return t("fx.plate." +'));
    [...plain.matchAll(/"([a-zA-Z]+)"/g)].forEach(([, key]) => keys.add(key));
    expect(keys.size).toBeGreaterThan(30);
    ["stealFoe", "deadEndFoe", "counterHitFoe", "loanFoe"].forEach((key) => expect([...keys]).toContain(key));
    keys.forEach((key) => plates.forEach((plate) => expect(plate).toMatch(new RegExp(`\\n        ${key}: "`))));
  });
});

describe("skill sound", () => {
  test("sound follows hit-stops and a hurried scene", () => {
    const clock = audio.sceneClock([[2150, 90], [1050, 90]], 1);
    expect(clock(1000)).toBe(1000);
    expect(clock(1050)).toBe(1050);
    expect(clock(1200)).toBe(1290);
    expect(clock(2200)).toBe(2380);
    expect(audio.sceneClock([[1000, 100]], 2)(1500)).toBe(800);
  });

  test("the volume slider is silent at zero and never reaches full scale", () => {
    expect(audio.volumeGain(0)).toBe(0);
    expect(audio.volumeGain(55)).toBeGreaterThan(audio.volumeGain(30));
    expect(audio.volumeGain(100)).toBeLessThan(0.7);
    expect(audio.play(null, "RESULT")).toBeNull();
  });

  test("an anonymous result sounds the same whatever caused it", () => {
    ["CHEAT", "INTEL_ONE", "TOP_SECRET", "NULLIFICATION"].forEach((skillId) => expect(audio.scoreFor({ neutralResult: true, event: { skillId } })).toBe("RESULT"));
    expect(audio.scoreFor({ event: { skillId: "PROTOCOL_PAIR", context: "settlement", data: { settlement: {} } } })).toBe("SETTLEMENT");
    expect(audio.scoreFor({ event: { skillId: "SOMETHING_NEW" } })).toBe("RESULT");
  });
});

describe("skill effects in a live match", () => {
  const client = read("client.js");

  test("cards changed by a skill do not wipe the effect that shows the change", () => {
    const handler = client.slice(client.indexOf('socket.on("your_cards"'), client.indexOf('socket.on("community_cards"'));
    expect(handler).toContain("const newHand = !handId || handId !== state.cardsHandId;");
    expect(handler).toMatch(/if \(newHand\) \{[\s\S]*getSkillFxManager\(\)\?\.clear\(\);/);
    expect(handler).toContain('releaseHeldSkillFx("cards");');
  });

  test("a passive that arrives in two packets plays once", () => {
    expect(client).toContain('const key = [entry.skillId, entry.casterId, entry.at].join(":");');
  });

  test("a nullified card is announced only once the table has been told", () => {
    expect(client).toContain("announceNullificationReveals(publicNullifiedCodes(payload));");
    const helper = client.slice(client.indexOf("function publicNullifiedCodes"), client.indexOf("function announceNullificationReveals"));
    expect(helper).toContain("payload?.skillState?.nullifiedCommunityCardIds");
  });

  describe("the name plate", () => {
    const element = ([left, top, width, height]) => ({ nodeType: 1, getBoundingClientRect: () => ({ left, top, width, height, right: left + width, bottom: top + height }) });
    const place = (rects, [width, height], options = {}) => {
      const manager = new managerApi.SkillFxManager({ getAnchor: (name) => (rects[name] ? element(rects[name]) : null), ...options });
      return (skillId, casterId, extra = {}, on = manager) => on.platePosition({ profile: profiles.getSkillFxProfile(skillId), event: { skillId, casterId, viewerId: "ME", ...extra } }, { left: 0, top: 0, width, height });
    };
    const WIDE = { selfPlate: [800, 560, 400, 2], opponentPlate: [775, 146, 390, 2], selfNote: [140, 700, 320, 2], opponentNote: [335, 146, 320, 2], settleHeader: [290, 200, 860, 60] };
    const UPRIGHT = { selfPlate: [0, 352, 390, 2], opponentPlate: [0, 168, 390, 2], selfNote: [0, 352, 390, 2], opponentNote: [0, 168, 390, 2] };

    test("stands in the free place of whoever used the skill", () => {
      const at = place(WIDE, [1440, 900]);
      expect(at("STEAL", "ME")).toEqual({ slot: "self", x: 1000, y: 561, w: 400 });
      expect(at("STEAL", "FOE")).toEqual({ slot: "opponent", x: 970, y: 147, w: 390 });
      // Beside the cards it is in nobody's way, so it never changes sides.
      ["DEEP_BREATH", "DEFENSE", "DEAD_END"].forEach((id) => expect(at(id, "ME").slot).toBe("self"));
      expect(at("STEAL", "ME", { context: "settlement" })).toEqual({ slot: "settlement", x: 720, y: 230 });
    });

    test("on an upright phone it leaves the caster's strip to scenes that happen there", () => {
      const at = place(UPRIGHT, [390, 844]);
      expect([at("STEAL", "ME").slot, at("STEAL", "FOE").slot]).toEqual(["self", "opponent"]);
      ["DEEP_BREATH", "RETREAT", "DESPERATION", "DEFENSE", "DEAD_END"].forEach((id) => expect(at(id, "ME").slot).toBe("opponent"));
      expect(at("CHEAT", "ME", { data: { zone: "community" } }).slot).toBe("opponent");
      expect(at("CHEAT", "ME", { data: { zone: "opponent" } }).slot).toBe("self");
      ["BLOOD_BATTLE", "FAIRNESS"].forEach((id) => ["ME", "FOE"].forEach((caster) => expect(at(id, caster).slot).toBe("self")));
    });

    test("a note beside it does not lie on it", () => {
      const at = place(UPRIGHT, [390, 844]);
      const main = new managerApi.SkillFxManager({ getAnchor: (name) => (UPRIGHT[name] ? element(UPRIGHT[name]) : null) });
      const hud = main.hud();
      expect(at("ALERT", "ME", {}, hud).y).toBe(353);
      main.activeNode = { dataset: { plate: "self" } };
      expect(at("ALERT", "ME", {}, hud).y).toBe(169);
    });
  });

  test("a player's zone covers the table, so what the player takes up is measured inside it", () => {
    const engine = read("skill-fx-engine.js"), manager = read("skill-fx-manager.js");
    [engine, manager].forEach((source) => expect(source).toContain(`':scope > [data-fx-spot="seat"]'`));
  });

  test("scripts load in dependency order and nothing of the old effect set is left", () => {
    const html = read("index.html"), order = ["skill-fx-profiles", "card-art", "skill-fx-art", "skill-fx-engine", "skill-fx-scenes", "skill-fx-audio", "skill-fx-manager", "skill-fx-gallery", "client"].map((name) => html.indexOf(`./${name}.js`));
    expect(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1]))).toBe(true);
    ["egd-", "egk-", "skfx-", "skill-announce"].forEach((name) => ["index.html", "table.css", "client.js"].forEach((file) => expect(read(file)).not.toContain(name)));
    expect(client).not.toContain("SKILL_FX_SOUND_PRESETS");
  });
});
