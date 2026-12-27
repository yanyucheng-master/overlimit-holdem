const { TableManager } = require("../game/multi/tableManager");
const { TableEngine } = require("../game/multi/tableEngine");
const { TABLE_TIMING } = require("../game/multi/tableConfig");
const { SKILL_RULES, TABLE_SKILLS, BIG_SKILLS, isDraftHand, draftRules } = require("../game/multi/skills/catalog");
const drafts = require("../game/multi/skills/draft");
const skills = require("../game/multi/skills/rules");
const bot = require("../game/multi/skills/bot");
const { verifyDeckCommitment } = require("../game/deckCommitment");
const { createDeck } = require("../utils/deck");
const logger = require("../utils/logger");

const CARDS = Object.fromEntries(createDeck().map((card) => [card.code, card]));

/** Hole cards in deal order (left of the button first), then the board; the rest is filler. */
function stackedDeck(holes, board) {
  const named = [...holes.flat(), ...board];
  const rest = createDeck().filter((card) => !named.includes(card.code)).map((card) => card.code);
  const order = [
    ...holes.map((hole) => hole[0]), ...holes.map((hole) => hole[1]),
    rest.pop(), ...board.slice(0, 3), rest.pop(), board[3], rest.pop(), board[4], ...rest,
  ];
  return order.reverse().map((code) => CARDS[code]);
}

const BOARD = ["C3", "D4", "H9", "CJ", "S6"];
// Aces beat kings beat queens on this board. Seats 0, 1, 2 (three players) get them in this order.
const HOLES = [["SA", "HA"], ["SK", "HK"], ["SQ", "HQ"]];
const FOUR = [...HOLES, ["ST", "D8"]];

/** People only, so nothing moves unless the test says so. Skills are handed out by name. */
function makeTable({ humans = 3, bots = 0, held = {}, holes = HOLES, board = BOARD, energy = 8, gameMode = "standard", draft = false, ai = null } = {}) {
  const inbox = new Map();
  const io = { to: (socketId) => ({ emit: (event, payload) => {
    if (!inbox.has(socketId)) inbox.set(socketId, []);
    inbox.get(socketId).push({ event, payload: JSON.parse(JSON.stringify(payload)) });
  } }) };
  const tables = new TableManager({ logger });
  const engine = new TableEngine({ io, tables, logger, ai, deckFactory: () => stackedDeck(holes, board) });
  const table = tables.createTable({ gameMode, maxSeats: 6, skillsOn: true });
  for (let i = 0; i < humans; i += 1) tables.addHuman(table, { name: `H${i}`, playerId: `H${i}`, socketId: `s${i}` });
  for (let i = 0; i < bots; i += 1) tables.addBot(table);
  const keep = drafts.dealOffers;
  if (!draft) jest.spyOn(drafts, "dealOffers").mockImplementation((target) => target.seats.forEach((seat) => { seat.offer = null; }));
  engine.random = () => 0;
  engine.start(table, "H0");
  engine.random = Math.random;
  if (!draft) {
    Object.entries(held).forEach(([index, ids]) => { table.seats[index].skills = ids.map((id) => ({ id, until: 99 })); });
    table.seats.forEach((seat) => { seat.energy = energy; });
    jest.advanceTimersByTime(TABLE_TIMING.DRAFT_END_MS + TABLE_TIMING.DEAL_MS);
    drafts.dealOffers.mockRestore?.();
  }
  const state = (i) => inbox.get(`s${i}`).filter((entry) => entry.event === "table:state").at(-1).payload;
  const messages = (i) => inbox.get(`s${i}`).length;
  const play = (action, amount) => {
    const seat = table.seats[table.turn.index];
    expect(engine.handleAction(table, seat, { action, amount, turnId: table.turn.id })).toMatchObject({ ok: true });
  };
  const use = (index, skill, target) => engine.handleSkill(table, table.seats[index], { skill, target });
  const street = () => jest.advanceTimersByTime(TABLE_TIMING.STREET_MS);
  /** Checks or calls down until the hand is over. */
  const finish = () => {
    for (let i = 0; i < 80 && table.phase !== "hand_end"; i += 1) {
      if (table.turn) play(state(table.turn.index).turn.legal.actions.includes("check") ? "check" : "call");
      else jest.advanceTimersByTime(500);
    }
    expect(table.phase).toBe("hand_end");
  };
  return { engine, table, inbox, state, messages, play, use, street, finish, keep };
}

const total = (table) => table.seats.reduce((sum, seat) => sum + seat.chips + seat.totalBet, 0);

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("抽取", () => {
  test("标准每 5 手、高爆每 3 手抽一次；保留 12 手和 7 手时最多带 3 个", () => {
    expect([1, 2, 5, 6, 11, 16].map((hand) => isDraftHand("standard", hand))).toEqual([true, false, false, true, true, true]);
    expect([1, 3, 4, 7].map((hand) => isDraftHand("overdrive", hand))).toEqual([true, false, true, true]);
    ["standard", "overdrive"].forEach((mode) => {
      const { every, keep } = draftRules(mode);
      const held = [];
      for (let hand = 1; hand <= 60; hand += 1) {
        if (isDraftHand(mode, hand)) held.push(hand + keep - 1);
        expect(held.filter((until) => until >= hand).length).toBeLessThanOrEqual(SKILL_RULES.MAX_HELD);
      }
      expect(every).toBeLessThan(keep);
    });
  });

  test("大技能同一轮只给一个人，有人带着时不出现；一次最多一个；协议按发牌方式出", () => {
    for (let round = 0; round < 400; round += 1) {
      const gameMode = round % 2 ? "standard" : "overdrive";
      const seats = Array.from({ length: 6 }, (_v, i) => ({ chips: i === 5 ? 200 : 1000, skills: [], lastExpired: i === 1 ? "DEFENSE" : null, offer: null }));
      seats[0].skills = [{ id: "DESTINY", until: 9 }, { id: "PROTOCOL_FLUSH", until: 9 }];
      drafts.dealOffers({ seats, gameMode });
      const big = seats.flatMap((seat) => seat.offer).filter((id) => BIG_SKILLS.includes(id));
      expect(new Set(big).size).toBe(big.length);
      expect(big).not.toContain("DESTINY");
      expect(seats[0].offer.some((id) => TABLE_SKILLS[id].big || TABLE_SKILLS[id].protocol)).toBe(false);
      expect(seats[1].offer).not.toContain("DEFENSE");
      seats.forEach((seat, index) => {
        expect(new Set(seat.offer).size).toBe(3);
        expect(seat.offer.filter((id) => TABLE_SKILLS[id].big).length).toBeLessThanOrEqual(1);
        // Something the opening energy can pay for.
        expect(seat.offer.some((id) => TABLE_SKILLS[id].cost <= SKILL_RULES.ENERGY_START)).toBe(true);
        if (index < 5) expect(seat.offer).not.toContain("DESPERATION");
        if (gameMode === "overdrive") expect(seat.offer.join()).not.toMatch(/PROTOCOL_(PAIR|TWO_PAIR|TRIPS)/);
        else expect(seat.offer).not.toContain("PROTOCOL_QUADS");
      });
    }
    const lastTwo = [1000, 1000, 0].map((chips) => ({ chips, skills: [], offer: null }));
    for (let round = 0; round < 60; round += 1) {
      drafts.dealOffers({ seats: lastTwo, gameMode: "standard" });
      expect(lastTwo[0].offer).not.toContain("SIDE_BET");
      expect(lastTwo[2].offer).toBeNull();
    }
  });

  test("开局抽一次：别人看不到你的候选和选择；都选完就发牌，超时的随机拿一个", () => {
    const game = makeTable({ draft: true, bots: 1 });
    const { engine, table, state } = game;
    expect(table.phase).toBe("draft");
    expect(state(0).draft.offer).toHaveLength(3);
    expect(state(0).draft.waiting).toBe(3); // the bot has already chosen
    expect(state(1).draft.offer).toEqual(table.seats[1].offer);
    const [offer] = [state(0).draft.offer];
    expect(engine.pickSkill(table, table.seats[0], 7)).toMatchObject({ ok: false });
    expect(engine.pickSkill(table, table.seats[0], 1)).toEqual({ ok: true });
    expect(engine.pickSkill(table, table.seats[0], 1)).toMatchObject({ ok: false });
    expect(table.seats[0].skills).toEqual([{ id: offer[1], until: 12 }]);
    expect(state(0).magic.skills).toMatchObject([{ id: offer[1], left: 12 }]);
    expect(state(1).seats[0].magic).toEqual({ count: 1, marks: [], peek: [], energy: 4, known: [] });
    expect(JSON.stringify(state(1).seats)).not.toMatch(new RegExp(offer[1]));

    engine.pickSkill(table, table.seats[1], 0);
    expect(table.phase).toBe("draft");
    jest.advanceTimersByTime(TABLE_TIMING.DRAFT_MS + 1);
    expect(table.phase).toBe("pre_flop");
    expect(table.seats.map((seat) => seat.skills.length)).toEqual([1, 1, 1, 1]);
    expect(table.handNo).toBe(1);
  });

  test("掉线的人不拖住抽取，离开的人由机器人选", () => {
    const { engine, table } = makeTable({ draft: true });
    engine.pickSkill(table, table.seats[0], 0);
    engine.leave(table, table.seats[1]);
    expect(table.seats[1].skills).toHaveLength(1);
    engine.disconnect(table, table.seats[2]);
    jest.advanceTimersByTime(TABLE_TIMING.DRAFT_END_MS);
    expect(table.phase).toBe("pre_flop");
    expect(table.seats[2].skills).toHaveLength(1);
  });

  test("到期离手，刚到期的下一次不再出现；出局的人清空", () => {
    const table = { handNo: 12, seats: [
      { chips: 500, openSkills: ["DEFENSE", "BLOOD_BATTLE"], skills: [{ id: "DEFENSE", until: 12 }, { id: "BLOOD_BATTLE", until: 17 }] },
      { chips: 0, openSkills: ["BOUNTY"], skills: [{ id: "BOUNTY", until: 40 }] },
    ] };
    drafts.expire(table);
    // What the table knew about a skill goes with it: the same skill can be drafted again later.
    expect(table.seats[0]).toMatchObject({ skills: [{ id: "BLOOD_BATTLE" }], openSkills: ["BLOOD_BATTLE"], lastExpired: "DEFENSE" });
    expect(table.seats[1].openSkills).toEqual([]);
    expect(table.seats[1].skills).toEqual([]);
  });
});

describe("能量和发动条件", () => {
  test("赢 +1，摊牌输 +2，弃牌 +1，上限 8", () => {
    const { table, play, finish } = makeTable({ energy: 4 });
    play("call");
    play("call");
    play("check");
    jest.advanceTimersByTime(TABLE_TIMING.STREET_MS);
    play("fold"); // seat 0 holds the aces
    finish();
    expect(table.result.pots[0].winners[0].index ?? table.result.pots[0].winners[0].seat).toBe(1);
    expect(table.seats.map((seat) => seat.energy)).toEqual([5, 5, 6]);
  });

  test("只能在自己的回合用，每手一次，能量不够不行，付费前先检查目标", () => {
    const { table, use } = makeTable({ held: { 0: ["BLOOD_BATTLE"], 2: ["BLOOD_BATTLE", "BOUNTY", "INTEL_ONE", "TOP_SECRET"] }, energy: 6 });
    expect(table.turn.index).toBe(2);
    expect(use(0, "BLOOD_BATTLE")).toEqual({ ok: false, error: "skill_turn" });
    expect(use(2, "DEFENSE")).toEqual({ ok: false, error: "skill_none" });
    expect(use(2, "TOP_SECRET")).toEqual({ ok: false, error: "skill_passive" });
    [{}, { seat: 2 }, { seat: 9 }, { seat: "x" }].forEach((target) => expect(use(2, "BOUNTY", target)).toEqual({ ok: false, error: "skill_target" }));
    expect(use(2, "INTEL_ONE", { zone: "board", index: 5 })).toEqual({ ok: false, error: "skill_target" });
    expect(table.seats[2].energy).toBe(6);
    expect(use(2, "BLOOD_BATTLE")).toMatchObject({ ok: true });
    expect(use(2, "BLOOD_BATTLE")).toEqual({ ok: false, error: "skill_used" });
    expect(use(2, "INTEL_ONE", { zone: "hole", seat: 0 })).toEqual({ ok: false, error: "skill_energy" });
    expect(table.seats[2].energy).toBe(3);
  });

  test("深呼吸：之后不再用技能才回 2 点", () => {
    const { table, use, play, finish } = makeTable({ held: { 2: ["DEEP_BREATH"], 0: ["DEEP_BREATH", "DEFENSE"] }, energy: 5 });
    use(2, "DEEP_BREATH");
    play("call");
    use(0, "DEEP_BREATH");
    use(0, "DEFENSE");
    play("call");
    finish();
    expect(table.seats[2].energy).toBe(5 - 1 + 2 + 2); // breath, showdown loss
    expect(table.seats[0].energy).toBe(5 - 1 - 4 + 1);
  });
});

describe("保密", () => {
  test("秘密技能不给别人发任何消息，也不改变别人看到的数字", () => {
    const { table, use, state, messages, engine, play, finish } = makeTable({ held: { 2: ["NULLIFICATION", "DEFENSE", "RESTART"], 0: ["DEFENSE"] } });
    const before = [messages(0), messages(1)];
    expect(use(2, "RESTART")).toMatchObject({ ok: true });
    expect(use(2, "DEFENSE")).toMatchObject({ ok: true });
    expect([messages(0), messages(1)]).toEqual(before);
    engine.sendState(table);
    expect(state(0).seats[2].magic).toEqual({ count: 3, marks: [], peek: [], energy: 4, known: [] });
    expect(JSON.stringify([state(0), state(1)].map(({ skillInfo: _i, skillPool: _p, ...rest }) => rest))).not.toMatch(/RESTART/);
    expect(state(2).seats[2].magic.marks).toEqual(["DEFENSE"]);

    // A big skill leaves its owner's hand at once, but the others only see that after the hand.
    table.seats[2].energy = 8;
    play("call"); play("call"); play("check");
    jest.advanceTimersByTime(TABLE_TIMING.STREET_MS);
    play("check"); play("check");
    expect(use(2, "NULLIFICATION", { zone: "board", index: 1 })).toMatchObject({ ok: true });
    engine.sendState(table);
    expect(table.seats[2].skills.map((held) => held.id)).toEqual(["DEFENSE", "RESTART"]);
    expect(state(0).seats[2].magic.count).toBe(3);
    expect(state(0).magic).toMatchObject({ big: ["NULLIFICATION"], nullBoard: [] });
    expect(state(2).magic.nullBoard).toEqual([1]);
    finish();
    expect(state(0).magic.nullBoard).toEqual([1]);
    expect(state(0).result.skills).toContainEqual({ kind: "null_board", index: 1, card: "D4" });
  });

  test("别人的能量：每手结束公布剩余，整手不变；自己的实时；旁观的人看实时的", () => {
    const { table, use, state, engine, finish } = makeTable({ held: { 2: ["RESTART", "DEFENSE"] } });
    const shown = (viewer) => { engine.sendState(table); return state(viewer).seats[2].magic.energy; };
    expect(shown(0)).toBe(SKILL_RULES.ENERGY_START);
    use(2, "RESTART");
    use(2, "DEFENSE");
    expect(table.seats[2].energy).toBe(1);
    expect([shown(0), shown(2)]).toEqual([4, 1]);
    finish();
    // The queens became other cards, so only compare with what is really left.
    expect(table.seats[2].energy).toBeGreaterThan(1);
    expect(state(0).seats.map((seat) => seat.magic.energy)).toEqual(table.seats.map((seat) => seat.energy));
    const before = table.seats[2].energy;
    table.seats[2].energy = 0;
    expect(shown(0)).toBe(before);
    Object.assign(table.seats[1], { status: "out", place: 3, chips: 0 });
    expect(shown(1)).toBe(0);
    expect(shown(0)).toBe(before);
  });

  test("已确认的技能：公开发动或结算揭晓后全桌都知道，秘密的不算", () => {
    const { table, use, state, finish } = makeTable({ held: { 0: ["DEFENSE"], 1: ["DEFENSE"], 2: ["BLOOD_BATTLE", "RESTART"] } });
    use(2, "RESTART");
    use(2, "BLOOD_BATTLE");
    expect(state(0).seats[2].magic.known).toEqual(["BLOOD_BATTLE"]);
    table.seats[2].cards = [CARDS.SQ, CARDS.HQ];
    table.seats[1].hand.defense = true;
    finish();
    // Kings lose to the aces of seat 0, and the defense shows in the result.
    expect(state(2).seats.map((seat) => seat.magic.known)).toEqual([[], ["DEFENSE"], ["BLOOD_BATTLE"]]);
    expect(state(0).skillPool).toContain("PROTOCOL_PAIR");
    expect(state(0).skillPool).not.toContain("PROTOCOL_QUADS");
  });

  test("公开技能全桌都看到；出局旁观的人按看牌的开关决定", () => {
    const { table, engine, use, state } = makeTable({ held: { 2: ["BLOOD_BATTLE", "RETREAT"] }, humans: 4, holes: FOUR });
    const user = table.turn.index;
    table.seats[user].skills = [{ id: "BLOOD_BATTLE", until: 9 }, { id: "RETREAT", until: 9 }];
    use(user, "BLOOD_BATTLE");
    expect(state(1).event).toMatchObject({ type: "skill", skill: "BLOOD_BATTLE", seat: user });
    expect(state(1).seats[user].magic.marks).toEqual(["BLOOD_BATTLE"]);
    const watcher = (user + 1) % 4;
    table.seats[watcher].status = "out";
    engine.sendState(table);
    expect(state(watcher).seats[user].magic).toMatchObject({ skills: ["BLOOD_BATTLE", "RETREAT"], energy: 5 });
    table.openHands = false;
    engine.sendState(table);
    expect(state(watcher).seats[user].magic.skills).toBeUndefined();
  });
});

describe("情报和牌", () => {
  test("情报看底牌或未来公共牌；绝密自动付费挡住，关闭后挡不住", () => {
    const { table, engine, use, state } = makeTable({ held: { 2: ["INTEL_ONE"], 1: ["TOP_SECRET"] } });
    expect(use(2, "INTEL_ONE", { zone: "hole", seat: 1 }).own).toMatchObject({ status: "FAILED", why: "blocked" });
    expect(table.seats[1]).toMatchObject({ energy: 5, hand: { guard: "active" } });
    expect(state(1).event).toMatchObject({ type: "own_skill", skill: "TOP_SECRET", status: "TRIGGERED" });
    expect(state(2).event.card).toBeUndefined();
    table.seats[2].hand.used = [];
    table.seats[2].energy = 8;
    expect(use(2, "INTEL_ONE", { zone: "hole", seat: 0 }).own).toMatchObject({ status: "SUCCESS", target: 0 });
    expect(["SA", "HA"]).toContain(state(2).seats[0].magic.peek[0]);
    table.seats[2].hand.used = [];
    table.seats[2].energy = 8;
    expect(use(2, "INTEL_ONE", { zone: "board", index: 4 }).own.card).toBe("S6");
    expect(state(2).magic.board).toEqual([{ index: 4, card: "S6" }]);

    const second = makeTable({ held: { 2: ["INTEL_ONE"], 1: ["TOP_SECRET"] } });
    expect(second.engine.handleSkill(second.table, second.table.seats[1], { skill: "TOP_SECRET", off: true })).toEqual({ ok: true });
    expect(second.use(2, "INTEL_ONE", { zone: "hole", seat: 1 }).own.status).toBe("SUCCESS");
    expect(second.table.seats[1].energy).toBe(8);
    expect(engine).toBeTruthy();
  });

  test("灵视看能量、带着的和用过的技能", () => {
    const { table, use, play } = makeTable({ held: { 2: ["DEEP_BREATH", "RETREAT"], 0: ["CLAIRVOYANCE"] } });
    use(2, "DEEP_BREATH");
    play("call");
    expect(use(0, "CLAIRVOYANCE", { seat: 2 }).own).toMatchObject({ target: 2, energy: 7, skills: ["DEEP_BREATH", "RETREAT"], used: ["DEEP_BREATH"] });
    expect(table.seats[0].energy).toBe(6);
  });

  test("重启不动将要发出的公共牌，牌仍是 52 张", () => {
    const { table, use, finish } = makeTable({ held: { 2: ["RESTART"] } });
    use(2, "RESTART");
    expect(table.seats[2].cards.map((card) => card.code)).not.toEqual(["SQ", "HQ"]);
    const all = [...table.deck, ...table.seats.flatMap((seat) => seat.cards)].map((card) => card.code);
    expect(new Set(all).size).toBe(52);
    finish();
    expect(table.board.map((card) => card.code)).toEqual(BOARD);
    const { deck, changes, ...record } = table.commitments[0];
    expect(changes).toMatchObject([{ skill: "RESTART", seat: 2, from: ["SQ", "HQ"] }]);
    expect(verifyDeckCommitment({ ...record, deck: deck.split(",") })).toBe(true);
  });

  test("天命定河牌；牌在别人手里时失败、退 4 点、技能留下", () => {
    const { table, use, play, street, finish } = makeTable({ held: { 0: ["DESTINY"], 1: ["DESTINY"] } });
    play("call"); play("call"); play("check"); street();
    play("check"); play("check"); play("check"); street();
    expect(table.phase).toBe("turn");
    expect(use(0, "DESTINY", { card: "H2" })).toMatchObject({ ok: true, own: { card: "H2", status: "SUCCESS" } });
    expect(table.seats[0].skills).toEqual([]);
    play("check");
    expect(use(1, "DESTINY", { card: "SQ" }).own).toMatchObject({ status: "FAILED", why: "gone", refund: 4 });
    expect(table.seats[1]).toMatchObject({ energy: 5, skills: [{ id: "DESTINY" }] });
    finish();
    expect(table.board[4].code).toBe("H2");
  });

  test("千术换已发的公共牌时全桌看到牌变了；换未发的牌没人知道", () => {
    const { table, use, play, street, state, messages } = makeTable({ held: { 0: ["CHEAT"], 1: ["CHEAT"] } });
    play("call"); play("call"); play("check"); street();
    expect(use(0, "CHEAT", { zone: "board", index: 0, own: 1 })).toMatchObject({ ok: true });
    expect(state(2).event).toMatchObject({ type: "skill", skill: "CHEAT", index: 0, from: "C3", to: "HA" });
    expect(table.board[0].code).toBe("HA");
    expect(state(0).seats[0].cards.map((card) => card.code)).toEqual(["SA", "C3"]);
    play("check");
    const before = messages(2);
    expect(use(1, "CHEAT", { zone: "board", index: 4, own: 0 }).own).toMatchObject({ from: "SK", to: "S6" });
    expect(messages(2)).toBe(before);
  });

  test("零化公共牌对所有人生效，零化底牌只影响那个人", () => {
    // Without the jack pair on the board seat 2 has queens only.
    const game = makeTable({ held: { 2: ["NULLIFICATION"] }, holes: [["SA", "HJ"], ["SK", "D2"], ["SQ", "HQ"]] });
    const { table, use, play, street, finish } = game;
    play("call"); play("call"); play("check"); street();
    play("check"); play("check"); play("check"); street();
    play("check"); play("check"); play("check"); street();
    play("check"); play("check");
    expect(use(2, "NULLIFICATION", { zone: "hole", seat: 0 })).toMatchObject({ ok: true });
    expect(table.seats[2].energy).toBe(1);
    expect(table.seats[0].hand.nullHole).toBeGreaterThanOrEqual(0);
    finish();
    expect(table.result.pots[0].winners[0].seat).toBe(2);
    expect(table.result.skills.some((line) => line.kind === "null_hole" && line.seat === 0)).toBe(true);
  });

  test("亮牌：没弃牌的人各亮一张，绝密挡住", () => {
    const { table, use, state } = makeTable({ held: { 2: ["OPEN_CARD"], 1: ["TOP_SECRET"] } });
    use(2, "OPEN_CARD");
    expect(state(0).event.cards.map((entry) => entry.seat)).toEqual([0, 2]);
    expect(state(0).seats[2].magic.peek).toHaveLength(1);
    expect(state(0).seats[1].magic.peek).toEqual([]);
    expect(table.seats[1].energy).toBe(5);
  });
});

describe("行动和结算", () => {
  test("压轴：从翻牌起最后行动，每手全桌一次", () => {
    const { table, use, play, street } = makeTable({ held: { 0: ["LAST_ACT"], 2: ["LAST_ACT"] } });
    play("call");
    expect(use(0, "LAST_ACT")).toMatchObject({ ok: true });
    play("call");
    expect(skills.obstacle(table, 2, "LAST_ACT")).toBe("turn");
    play("check"); street();
    const order = [];
    for (let i = 0; i < 3; i += 1) { order.push(table.turn.index); play("check"); }
    expect(order).toEqual([1, 2, 0]);
    expect(use(0, "LAST_ACT").ok).toBe(false);
  });

  test("撤退：弃牌拿回全部投入，不得能量，其余人继续", () => {
    const { table, use, play, state, finish } = makeTable({ held: { 2: ["RETREAT"] } });
    play("raise", 200);
    play("raise", 500);
    play("fold");
    use(2, "RETREAT");
    play("fold");
    expect(state(1).event).toBeTruthy();
    expect(table.seats[2]).toMatchObject({ chips: 1000, energy: 5 });
    finish();
    expect(table.result.net).toEqual([50, -50, 0]);
    expect(total(table)).toBe(3000);
  });

  test("血战：赢了多收一份，弃牌的人不付；自己输或弃牌也多付一份", () => {
    const win = makeTable({ held: { 0: ["BLOOD_BATTLE"] } });
    win.play("raise", 200);
    win.use(0, "BLOOD_BATTLE");
    win.play("call");
    win.play("fold");
    win.finish();
    expect(win.table.result.net).toEqual([450, -50, -400]);
    expect(win.table.result.skills).toMatchObject([{ kind: "transfer", from: 2, to: 0, amount: 200, back: false, skills: [{ seat: 0, id: "BLOOD_BATTLE" }] }]);

    const lose = makeTable({ held: { 2: ["BLOOD_BATTLE"] } });
    lose.use(2, "BLOOD_BATTLE");
    lose.play("raise", 200);
    lose.play("call");
    lose.play("fold");
    lose.finish();
    expect(lose.table.result.net).toEqual([450, -50, -400]);

    const fold = makeTable({ held: { 2: ["BLOOD_BATTLE"] } });
    fold.use(2, "BLOOD_BATTLE");
    fold.play("raise", 200);
    fold.play("allin");
    fold.play("fold");
    fold.play("fold");
    expect(fold.table.result.net).toEqual([450, -50, -400]);
    expect(total(fold.table)).toBe(3000);
  });

  test("两个人都开血战是 ×4，最多付到筹码用完", () => {
    const { table, use, play, finish } = makeTable({ held: { 0: ["BLOOD_BATTLE"], 2: ["BLOOD_BATTLE"] } });
    use(2, "BLOOD_BATTLE");
    play("raise", 200);
    use(0, "BLOOD_BATTLE");
    play("call");
    play("fold");
    finish();
    expect(table.result.net).toEqual([850, -50, -800]);

    const big = makeTable({ held: { 0: ["BLOOD_BATTLE"], 2: ["BLOOD_BATTLE"] } });
    big.use(2, "BLOOD_BATTLE");
    big.play("raise", 400);
    big.use(0, "BLOOD_BATTLE");
    big.play("call");
    big.play("fold");
    big.finish();
    expect(big.table.result.net).toEqual([1050, -50, -1000]);
    expect(big.table.seats[2].place).toBe(3);
  });

  test("防守：摊牌输了拿回四分之一；协议 ×2 不和自己的血战叠加", () => {
    const guard = makeTable({ held: { 2: ["DEFENSE"] } });
    guard.use(2, "DEFENSE");
    guard.play("raise", 400);
    guard.play("call");
    guard.play("fold");
    guard.finish();
    expect(guard.table.result.net).toEqual([350, -50, -300]);
    expect(guard.table.result.skills).toMatchObject([{ from: 0, to: 2, amount: 100, back: true }]);

    const protocol = makeTable({ held: { 0: ["PROTOCOL_PAIR"] } });
    protocol.play("raise", 200);
    protocol.play("call");
    protocol.play("fold");
    protocol.finish();
    expect(protocol.table.result.net).toEqual([450, -50, -400]);

    const both = makeTable({ held: { 0: ["PROTOCOL_PAIR", "BLOOD_BATTLE"] } });
    both.play("raise", 200);
    both.use(0, "BLOOD_BATTLE");
    both.play("call");
    both.play("fold");
    both.finish();
    expect(both.table.result.net).toEqual([450, -50, -400]);
  });

  test("边池：倍率只按输家在赢家那一层的投入算", () => {
    const { table, use, play, engine } = makeTable({ held: { 0: ["BLOOD_BATTLE"] } });
    // Seat 0 (aces) is short: it wins 300 from each, kings win the rest from queens.
    table.seats[0].chips = 275;
    table.seats[1].chips += 700;
    play("raise", 600);
    use(0, "BLOOD_BATTLE");
    play("allin");
    play("call");
    for (let i = 0; i < 40 && table.phase !== "hand_end"; i += 1) {
      if (table.turn) play("check"); else jest.advanceTimersByTime(500);
    }
    // 300 from the pot layer and 300 more from each; the side pot of 300 each is not doubled.
    expect(table.result.skills.map((line) => [line.from, line.to, line.amount])).toEqual([[1, 0, 300], [2, 0, 300]]);
    expect(engine).toBeTruthy();
    expect(total(table)).toBe(3000);
  });

  test("绝境：开手筹码够少时赢 ×3，并多得 1 点能量", () => {
    const { table, play, finish, engine } = makeTable({ held: { 0: ["DESPERATION"] }, energy: 2 });
    finish();
    Object.assign(table.seats[0], { chips: 200 });
    table.seats[1].chips = 1800;
    table.seats[2].chips = 1000;
    table.bigBlindIndex = 0; // the same seats as in the first hand
    table.seats[0].energy = 2;
    engine.beginHand(table);
    jest.advanceTimersByTime(TABLE_TIMING.DEAL_MS);
    expect(table.seats[0].hand.desperate).toBe(true);
    play("raise", 150);
    play("call");
    play("fold");
    finish();
    const winner = table.result.pots[0].winners[0].seat;
    expect(winner).toBe(0);
    expect(table.result.net[0]).toBe(150 * 3 + 50);
    expect(table.seats[0].energy).toBe(4);
  });

  test("悬赏：对象摊牌输了，赢家多收 2 个大盲，发动者回 3 点；对象赢了反付 1 个大盲", () => {
    const good = makeTable({ held: { 2: ["BOUNTY"] } });
    good.use(2, "BOUNTY", { seat: 1 });
    expect(good.table.seats[2].energy).toBe(5);
    good.finish();
    expect(good.table.result.net).toEqual([200, -150, -50]);
    expect(good.table.seats[2].energy).toBe(8);

    const bad = makeTable({ held: { 2: ["BOUNTY"] } });
    bad.use(2, "BOUNTY", { seat: 0 });
    bad.finish();
    expect(bad.table.result.net).toEqual([150, -50, -100]);
    expect(bad.table.seats[2].energy).toBe(7);
  });
});

describe("押宝", () => {
  const toFlop = (game) => { game.play("call"); game.play("call"); game.play("check"); game.street(); };

  test("没弃牌只能押自己，弃牌后只能押别人；每手一次；翻牌后、河牌前", () => {
    const game = makeTable({ held: { 0: ["SIDE_BET"], 1: ["SIDE_BET"] }, energy: 4 });
    const { table, use, play, street, finish } = game;
    expect(use(0, "SIDE_BET", { seat: 0 })).toEqual({ ok: false, error: "skill_phase" });
    toFlop(game);
    expect(use(0, "SIDE_BET", { seat: 2 })).toEqual({ ok: false, error: "skill_target" });
    expect(use(0, "SIDE_BET", { seat: 0 }).own).toMatchObject({ target: 0, reward: 4 });
    expect(use(0, "SIDE_BET", { seat: 0 })).toEqual({ ok: false, error: "skill_used" });
    play("check");
    play("fold");
    // Seat 1 is out of the hand and not on turn, and may still bet on the two who are left.
    expect(use(1, "SIDE_BET", { seat: 1 })).toEqual({ ok: false, error: "skill_target" });
    expect(use(1, "SIDE_BET", { seat: 2 }).own).toMatchObject({ target: 2, reward: 3 });
    play("check");
    street();
    finish();
    expect(table.seats[0].energy).toBe(4 - 1 + 4 + 1);
    expect(table.seats[1].energy).toBe(4 - 1 + 1);
  });

  test("只剩两个人时不能发动", () => {
    const game = makeTable({ held: { 0: ["SIDE_BET"] } });
    toFlop(game);
    game.table.seats[1].status = "out";
    expect(game.use(0, "SIDE_BET", { seat: 0 })).toEqual({ ok: false, error: "skill_last_two" });
  });
});

describe("机器人和模型", () => {
  test("机器人带着技能打完整场，筹码始终守恒", () => {
    jest.useRealTimers();
    ["standard", "overdrive"].forEach((gameMode) => {
      const tables = new TableManager({ logger });
      let next = null;
      const used = new Set();
      const engine = new TableEngine({ io: { to: () => ({ emit() {} }) }, tables, logger });
      engine.later = (_table, _ms, run) => { next = run; };
      engine.sendState = (_table, event) => { if (event?.type === "skill") used.add(event.skill); };
      engine.closeBroken = (_table, error) => { throw error; };
      for (let match = 0; match < 4; match += 1) {
        const table = tables.createTable({ gameMode, maxSeats: 6, skillsOn: true });
        for (let i = 0; i < 4; i += 1) tables.addBot(table);
        const { seat } = tables.addHuman(table, { name: "H", playerId: "H", socketId: "s" });
        engine.start(table, "H");
        // The person only watches: a hand-over to the bot keeps a socket on the seat.
        seat.kind = "bot";
        jest.spyOn(engine, "beginHand");
        for (let steps = 0; steps < 20000 && table.phase !== "game_over"; steps += 1) {
          table.paused = false;
          if (!next) break;
          const run = next;
          next = null;
          // Somebody has to be online for the table to go on.
          table.seats[4].kind = "human";
          run();
          if (table.turn?.index === 4) { table.seats[4].kind = "bot"; engine.playLocally(table, table.turn.id); }
          if (table.phase === "draft" && table.seats[4].offer) engine.pickSkill(table, table.seats[4], 0);
          expect(table.seats.every((entry) => entry.skills.length <= 3 && entry.energy >= 0 && entry.energy <= 8)).toBe(true);
        }
        expect(table.phase).toBe("game_over");
      }
      expect(used.size).toBeGreaterThan(1);
    });
  });

  test("机器人选得起的才发动，弃牌后押加注最多的人", () => {
    const seat = (at, raises) => ({ seat: at, raises, chips: 900 });
    const view = { opponents: [seat(1, 0), seat(2, 2)], skills: [{ id: "SIDE_BET", usable: true }] };
    expect(bot.chooseSideBet(view, () => 0.5)).toEqual({ id: "SIDE_BET", target: { seat: 2 } });
    expect(bot.chooseSideBet({ ...view, skills: [{ id: "SIDE_BET", usable: false }] }, () => 0.5)).toBeNull();
    expect([0, 1, 2]).toContain(bot.chooseOffer(["DEFENSE", "OPEN_CARD", "CLAIRVOYANCE"]));
  });

  test("模型在同一次回答里先用技能再下注，一次调用", () => {
    const { AiService, readSkill } = require("../game/ai/aiService");
    const { readAiConfig } = require("../game/ai/config");
    const seen = [];
    const ai = new AiService({
      logger,
      config: readAiConfig({ GAME_AI_API_KEY: "k" }),
      fetchImpl: async (_url, { body }) => {
        seen.push(JSON.parse(body).messages);
        return { ok: true, json: async () => ({ choices: [{ message: { content: '{"action":"call","skill":{"id":"BOUNTY","seat":1}}' } }] }) };
      },
    });
    const game = makeTable({ ai, held: { 2: ["BOUNTY", "TOP_SECRET"] } });
    const { table, engine } = game;
    Object.assign(table.seats[2], { kind: "ai", model: ai.find("deepseek"), character: null });
    return Promise.resolve(engine.askAi(table, table.seats[2], table.turn.id)).then(() => {
      expect(seen).toHaveLength(1);
      const [system, user] = seen[0];
      expect(system.content).toMatch(/skill/);
      const told = JSON.parse(user.content);
      expect(told.skills.map((skill) => skill.id)).toEqual(["BOUNTY"]);
      expect(table.magic.bounty).toEqual({ by: 2, target: 0 });
      jest.advanceTimersByTime(2000);
      expect(table.actionLog[0]).toMatchObject({ seat: 2, action: "call" });
      const view = { skills: [{ id: "CHEAT", usable: true }, { id: "DESTINY", usable: true }] };
      expect(readSkill({ skill: { id: "cheat", own: 2, zone: "board", index: 3 } }, view)).toEqual({ id: "CHEAT", target: { own: 1, zone: "board", index: 2, seat: undefined, card: undefined } });
      expect(readSkill({ skill: { id: "DESTINY", card: "10♠" } }, view).target.card).toBe("ST");
      expect(readSkill({ skill: null }, view)).toBeNull();
      expect(readSkill({ skill: "BOUNTY" }, view)).toBeNull();
    });
  });
});

describe("文字", () => {
  const fs = require("fs");
  const path = require("path");
  const i18n = require("../public/i18n");
  const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

  test("每个技能都有中英文说明、图标和动画，规则书里的说明和技能卡一致", () => {
    const icons = require("../public/icons");
    const { getSkillFxProfile } = require("../public/skill-fx-profiles");
    const books = { "zh-CN": read("public/rulebook-data.js"), "en-US": read("public/i18n/rulebook-en-US.js") };
    Object.values(TABLE_SKILLS).forEach(({ id, protocol }) => {
      expect(icons.SKILL_IDS).toContain(id);
      expect(getSkillFxProfile(id)).toBeTruthy();
      Object.keys(books).forEach((locale) => {
        i18n.setLocale(locale, { silent: true });
        const text = i18n.t(`multi.sk.${id}.text`);
        expect(text).not.toMatch(/missing/);
        expect(i18n.t(`multi.sk.${id}.name`)).not.toMatch(/missing/);
        if (!protocol) expect(books[locale]).toContain(text);
      });
    });
    i18n.setLocale("zh-CN", { silent: true });
  });

  test("说明里的数字和规则一致", () => {
    const zh = (id) => i18n.t(`multi.sk.${id}.text`);
    expect(zh("DEEP_BREATH")).toContain(`回 ${SKILL_RULES.BREATH_BACK} 点`);
    expect(zh("DESPERATION")).toContain(`不超过 ${SKILL_RULES.DESPERATE_CHIPS} 或 ${SKILL_RULES.DESPERATE_BLINDS} 个大盲`);
    expect(zh("SIDE_BET")).toContain(`${SKILL_RULES.SIDE_BET_TWO} 或 ${SKILL_RULES.SIDE_BET_MORE} 点`);
    expect(zh("BOUNTY")).toMatch(new RegExp(`多收他 ${SKILL_RULES.BOUNTY_BLINDS} 个大盲，你回 ${SKILL_RULES.BOUNTY_ENERGY} 点能量.*付他 ${SKILL_RULES.BOUNTY_FEE_BLINDS} 个大盲`));
    expect(zh("DESTINY")).toContain(`退回 ${SKILL_RULES.DESTINY_REFUND} 点`);
    expect(zh("NULLIFICATION")).toMatch(new RegExp(`${TABLE_SKILLS.NULLIFICATION.cost} 点.*${TABLE_SKILLS.NULLIFICATION.holeCost} 点`));
    expect(SKILL_RULES.DEFENSE_SHARE).toBe(0.25);
    expect(read("public/multi-table.js")).toContain(`[GAME_MODE.STANDARD]: [${draftRules("standard").every}, ${draftRules("standard").keep}], [GAME_MODE.OVERDRIVE]: [${draftRules("overdrive").every}, ${draftRules("overdrive").keep}]`);
  });
});
