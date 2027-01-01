const { TableManager } = require("../game/multi/tableManager");
const { TableEngine } = require("../game/multi/tableEngine");
const { TABLE_TIMING } = require("../game/multi/tableConfig");
const { SKILL_RULES, TABLE_SKILLS, BIG_SKILLS, isDraftHand, draftSlot, draftEvery } = require("../game/multi/skills/catalog");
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
function makeTable({ humans = 3, bots = 0, held = {}, holes = HOLES, board = BOARD, gameMode = "standard", draft = false, ai = null } = {}) {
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
    Object.entries(held).forEach(([index, ids]) => { table.seats[index].skills = ids.map((id) => ({ id, ready: 1 })); });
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

const total = (table) => table.seats.reduce((sum, seat) => sum + seat.chips + seat.totalBet, 0) - table.issued;
const linesOf = (table, kind) => table.result.skills.filter((line) => line.kind === kind);

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("抽取", () => {
  const seat = (chips, skills = [], spent = []) => ({ chips, skills, spent, offer: null });
  const held = (...ids) => ids.map((id) => ({ id, ready: 1 }));

  test("标准每 5 手、高爆每 3 手抽一次，主动和被动轮流", () => {
    expect([1, 2, 5, 6, 11, 16].map((hand) => isDraftHand("standard", hand))).toEqual([true, false, false, true, true, true]);
    expect([1, 3, 4, 7].map((hand) => isDraftHand("overdrive", hand))).toEqual([true, false, true, true]);
    expect([1, 6, 11, 16].map((hand) => draftSlot("standard", hand))).toEqual(["active", "passive", "active", "passive"]);
    expect([1, 4, 7, 10].map((hand) => draftSlot("overdrive", hand))).toEqual(["active", "passive", "active", "passive"]);
  });

  test("三个候选都属于同一个位置；大技能同一轮只给一个人，有人带着时不出现；用过的限定技不再出现", () => {
    for (let round = 0; round < 400; round += 1) {
      const gameMode = round % 2 ? "standard" : "overdrive";
      const slot = round % 4 < 2 ? "active" : "passive";
      const handNo = slot === "active" ? 0 : draftEvery(gameMode);
      const seats = [seat(1000, held("SWEEP", "DESTINY")), seat(1000, held("DEFENSE", "STEAL"), ["DAGGER", "INSURANCE"]), seat(1000), seat(1000), seat(200), seat(0)];
      drafts.dealOffers({ seats, gameMode, handNo });
      const offers = seats.slice(0, 5).map((entry) => entry.offer);
      expect(seats[5].offer).toBeNull();
      offers.forEach((offer, index) => {
        expect(new Set(offer).size).toBe(3);
        expect(offer.every((id) => TABLE_SKILLS[id].passive === (slot === "passive"))).toBe(true);
        expect(offer.filter((id) => TABLE_SKILLS[id].big).length).toBeLessThanOrEqual(1);
        if (index < 4) expect(offer).not.toContain("DESPERATION");
        if (gameMode === "overdrive") expect(offer.join()).not.toMatch(/PROTOCOL_(PAIR|TWO_PAIR|TRIPS)/);
        else expect(offer).not.toContain("PROTOCOL_QUADS");
      });
      const big = offers.flat().filter((id) => BIG_SKILLS.includes(id));
      expect(new Set(big).size).toBe(big.length);
      expect(big).not.toContain("DESTINY");
      expect(offers[0]).not.toContain("SWEEP");
      ["STEAL", "DEFENSE", "DAGGER", "INSURANCE"].forEach((id) => expect(offers[1]).not.toContain(id));
    }
  });

  test("只剩两个人时不出现没用的技能", () => {
    for (let round = 0; round < 60; round += 1) {
      const seats = [seat(1000), seat(1000), seat(0)];
      drafts.dealOffers({ seats, gameMode: "standard", handNo: 0 });
      expect(seats[0].offer.some((id) => TABLE_SKILLS[id].crowd)).toBe(false);
    }
  });

  test("新的顶掉同一个位置的旧技能，另一个位置不变；大技能要等 2 手", () => {
    const player = { ...seat(1000, [{ id: "SWEEP", ready: 1 }, { id: "STEAL", ready: 9 }]), offer: ["TAX", "DESTINY", "BOUNTY"] };
    expect(drafts.pick({ handNo: 10, gameMode: "standard" }, player, 1)).toBe("DESTINY");
    expect(player.skills.map((entry) => entry.id).sort()).toEqual(["DESTINY", "SWEEP"]);
    expect(player.skills.find((entry) => entry.id === "DESTINY").ready).toBe(13);
    player.offer = ["DEFENSE"];
    drafts.pick({ handNo: 15, gameMode: "standard" }, player, 0);
    expect(player.skills.map((entry) => entry.id).sort()).toEqual(["DEFENSE", "DESTINY"]);
    expect(player.skills.find((entry) => entry.id === "DEFENSE").ready).toBe(16);
  });

  test("开局抽一次：别人看不到你的候选；都选完就发牌，技能全桌公开；超时的随机拿一个", () => {
    const { engine, table, state } = makeTable({ draft: true, bots: 1 });
    expect(table.phase).toBe("draft");
    expect(state(0).draft).toMatchObject({ slot: "active", waiting: 3 }); // the bot has already chosen
    expect(state(0).draft.offer).toHaveLength(3);
    expect(state(1).draft.offer).toEqual(table.seats[1].offer);
    const { offer } = state(0).draft;
    expect(engine.pickSkill(table, table.seats[0], 7)).toMatchObject({ ok: false });
    expect(engine.pickSkill(table, table.seats[0], 1)).toEqual({ ok: true });
    expect(engine.pickSkill(table, table.seats[0], 1)).toMatchObject({ ok: false });
    expect(state(0).magic.skills).toMatchObject([{ id: offer[1] }]);
    // What was taken is not told while others are still choosing.
    expect(state(1).seats[0].magic.skills).toEqual([]);

    engine.pickSkill(table, table.seats[1], 0);
    expect(table.phase).toBe("draft");
    jest.advanceTimersByTime(TABLE_TIMING.DRAFT_MS + 1);
    expect(table.phase).toBe("pre_flop");
    expect(table.seats.map((entry) => entry.skills.length)).toEqual([1, 1, 1, 1]);
    expect(state(1).seats[0].magic.skills.map((face) => face.id)).toEqual([offer[1]]);
  });

  test("掉线的人不拖住抽取，离开的人由机器人选；出局的人清空", () => {
    const { engine, table } = makeTable({ draft: true });
    engine.pickSkill(table, table.seats[0], 0);
    engine.leave(table, table.seats[1]);
    expect(table.seats[1].skills).toHaveLength(1);
    engine.disconnect(table, table.seats[2]);
    jest.advanceTimersByTime(TABLE_TIMING.DRAFT_END_MS);
    expect(table.phase).toBe("pre_flop");
    expect(table.seats[2].skills).toHaveLength(1);
    table.seats[2].chips = 0;
    drafts.clearOut(table);
    expect(table.seats.map((entry) => entry.skills.length)).toEqual([1, 1, 0]);
  });
});

/** Everybody calls and checks until the board has this many cards. */
const toBoard = (game, cards) => {
  for (let i = 0; i < 80 && game.table.board.length < cards; i += 1) {
    if (game.table.turn) game.play(game.state(game.table.turn.index).turn.legal.actions.includes("check") ? "check" : "call");
    else jest.advanceTimersByTime(500);
  }
  if (!game.table.turn) game.street();
};
/** Starts the next hand with the same people in the same places. */
const nextHand = (game, change = {}) => {
  const { table, engine } = game;
  Object.entries(change).forEach(([index, chips]) => { table.seats[index].chips = chips; });
  table.bigBlindIndex = 0;
  engine.beginHand(table);
  jest.advanceTimersByTime(TABLE_TIMING.DEAL_MS);
};

describe("发动和冷却", () => {
  test("只能在自己的回合用，每手一次；先检查目标", () => {
    const { table, use } = makeTable({ held: { 0: ["BLOOD_BATTLE"], 2: ["SWEEP", "BOUNTY"] } });
    expect(table.turn.index).toBe(2);
    expect(use(0, "BLOOD_BATTLE")).toEqual({ ok: false, error: "skill_turn" });
    expect(use(2, "STEAL")).toEqual({ ok: false, error: "skill_none" });
    expect(use(2, "NOPE")).toEqual({ ok: false, error: "skill_none" });
    expect(use(2, "SWEEP")).toEqual({ ok: false, error: "skill_passive" });
    [{}, { seat: 2 }, { seat: 9 }, { seat: "x" }].forEach((target) => expect(use(2, "BOUNTY", target)).toEqual({ ok: false, error: "skill_target" }));
    expect(use(2, "BOUNTY", { seat: 0 })).toMatchObject({ ok: true });
    expect(use(2, "BOUNTY", { seat: 0 })).toEqual({ ok: false, error: "skill_used" });
  });

  test("冷却按手数算：冷却 2 隔 2 手才能再用；公开技能立刻显示，秘密技能到这手结束才显示", () => {
    const game = makeTable({ held: { 1: ["RESTART"], 2: ["BLOOD_BATTLE"] } });
    const { table, use, play, state, finish, engine } = game;
    const seen = (index) => state(0).seats[index].magic.skills[0].left;
    use(2, "BLOOD_BATTLE");
    expect(seen(2)).toBe(2);
    play("call"); play("call");
    use(1, "RESTART");
    engine.sendState(table);
    expect(seen(1)).toBe(0);
    expect(state(1).magic.skills[0]).toMatchObject({ left: 2, usable: false });
    finish();
    expect([seen(1), seen(2)]).toEqual([2, 2]);
    [1, 1].forEach((left, at) => {
      nextHand(game);
      expect(seen(2)).toBe(2 - at);
      expect(use(2, "BLOOD_BATTLE").ok).toBe(false);
      finish();
      expect(seen(2)).toBe(left - at);
    });
    nextHand(game);
    expect(table.turn.index).toBe(2);
    expect(use(2, "BLOOD_BATTLE")).toMatchObject({ ok: true });
  });
});

describe("保密", () => {
  test("秘密技能不给别人发任何消息，大技能离手也要等这手结束", () => {
    const game = makeTable({ held: { 2: ["NULLIFICATION"], 0: ["DEFENSE"] } });
    const { table, use, state, messages, engine, finish, play } = game;
    toBoard(game, 3);
    while (table.turn.index !== 2) play("check");
    const before = [messages(0), messages(1)];
    expect(use(2, "NULLIFICATION", { zone: "board", index: 1 })).toMatchObject({ ok: true });
    expect([messages(0), messages(1)]).toEqual(before);
    engine.sendState(table);
    expect(table.seats[2].skills).toEqual([]);
    expect(state(0).seats[2].magic).toEqual({ skills: [{ id: "NULLIFICATION", left: 0 }], marks: [], peek: [] });
    expect(state(0).magic.nullBoard).toEqual([]);
    expect(state(2).magic.nullBoard).toEqual([1]);
    finish();
    expect(state(0).seats[2].magic.skills).toEqual([]);
    expect(state(0).magic.nullBoard).toEqual([1]);
    expect(state(0).result.skills).toContainEqual({ kind: "null_board", index: 1, card: "D4" });
  });

  test("公开技能全桌都看到；出局旁观的人看到实时的", () => {
    const { table, engine, use, state, play } = makeTable({ held: { 2: ["RESTART"] }, humans: 4, holes: FOUR });
    const user = table.turn.index;
    table.seats[user].skills = [{ id: "RESTART", ready: 1 }];
    const other = (user + 1) % 4;
    table.seats[other].skills = [{ id: "BLOOD_BATTLE", ready: 1 }];
    use(user, "RESTART");
    const watcher = (user + 2) % 4;
    table.seats[watcher].status = "out";
    engine.sendState(table);
    expect(state(watcher).seats[user].magic.skills).toEqual([{ id: "RESTART", left: 2 }]);
    table.openHands = false;
    engine.sendState(table);
    expect(state(watcher).seats[user].magic.skills).toEqual([{ id: "RESTART", left: 0 }]);
    play("call");
    use(other, "BLOOD_BATTLE");
    expect(state(user).event).toMatchObject({ type: "skill", skill: "BLOOD_BATTLE", seat: other });
    expect(state(user).seats[other].magic.marks).toEqual(["BLOOD_BATTLE"]);
  });
});

describe("情报和牌", () => {
  test("情报只看底牌；反制挡下第一个，随后这手都无效，冷却 3 手", () => {
    const game = makeTable({ held: { 2: ["INTEL_ONE"], 1: ["COUNTER"] } });
    const { table, use, state, finish } = game;
    expect(use(2, "INTEL_ONE", { zone: "board", index: 4 })).toEqual({ ok: false, error: "skill_target" });
    expect(use(2, "INTEL_ONE", { seat: 1 }).own).toMatchObject({ status: "FAILED", why: "blocked" });
    // Everybody learns whom it caught.
    expect(state(0).event).toMatchObject({ type: "skill", skill: "COUNTER", status: "TRIGGERED", seat: 1, target: 2, victim: "INTEL_ONE" });
    expect(state(0).seats[2].magic.skills).toEqual([{ id: "INTEL_ONE", left: 1 }]);
    expect(state(0).seats[1].magic).toMatchObject({ skills: [{ id: "COUNTER", left: 3 }], marks: ["COUNTER"] });
    table.seats[2].skills = [{ id: "STEAL", ready: 1 }];
    expect(use(2, "STEAL", { seat: 1 })).toMatchObject({ ok: true });
    expect(table.seats[1].chips).toBe(950); // only the big blind
    finish();
    nextHand(game);
    table.seats[2].skills = [{ id: "STEAL", ready: 1 }];
    const before = table.seats[1].chips;
    use(2, "STEAL", { seat: 1 });
    expect(table.seats[1].chips).toBe(before - 50); // the trap is still resting

    const open = makeTable({ held: { 2: ["INTEL_ONE"] } });
    expect(open.use(2, "INTEL_ONE", { seat: 0 }).own).toMatchObject({ status: "SUCCESS", target: 0 });
    expect(["SA", "HA"]).toContain(open.state(2).seats[0].magic.peek[0]);
    expect(open.state(1).seats[0].magic.peek).toEqual([]);
  });

  test("外星来电：每手告诉本人一张公共牌，别人不知道", () => {
    const { state, table, finish } = makeTable({ held: { 1: ["ALIEN_CALL"] } });
    const [note] = state(1).magic.board;
    expect(state(1).magic.board).toHaveLength(1);
    expect(note.card).toBe(BOARD[note.index]);
    expect(state(0).magic.board).toEqual([]);
    expect(JSON.stringify(state(0).event)).not.toMatch(/ALIEN/);
    finish();
    expect(table.board[note.index].code).toBe(note.card);
  });

  test("重启不动将要发出的公共牌，牌仍是 52 张", () => {
    const { table, use, finish } = makeTable({ held: { 2: ["RESTART"] } });
    use(2, "RESTART");
    expect(table.seats[2].cards.map((card) => card.code)).not.toEqual(["SQ", "HQ"]);
    const all = [...table.deck, ...table.seats.flatMap((entry) => entry.cards)].map((card) => card.code);
    expect(new Set(all).size).toBe(52);
    finish();
    expect(table.board.map((card) => card.code)).toEqual(BOARD);
    const { deck, changes, ...record } = table.commitments[0];
    expect(changes).toMatchObject([{ skill: "RESTART", seat: 2, from: ["SQ", "HQ"] }]);
    expect(verifyDeckCommitment({ ...record, deck: deck.split(",") })).toBe(true);
  });

  test("天命定河牌，用一次离手；牌在别人手里时失败，技能留下，这手不能再用", () => {
    const game = makeTable({ held: { 0: ["DESTINY"], 1: ["DESTINY"] } });
    const { table, use, play, finish } = game;
    toBoard(game, 4);
    expect(use(0, "DESTINY", { card: "H2" })).toMatchObject({ ok: true, own: { card: "H2", status: "SUCCESS" } });
    expect(table.seats[0].skills).toEqual([]);
    play("check");
    expect(use(1, "DESTINY", { card: "SQ" }).own).toMatchObject({ status: "FAILED", why: "gone" });
    expect(table.seats[1].skills).toMatchObject([{ id: "DESTINY" }]);
    expect(use(1, "DESTINY", { card: "D2" })).toEqual({ ok: false, error: "skill_used" });
    finish();
    expect(table.board[4].code).toBe("H2");
  });

  test("千术：换已发的公共牌全桌看到；换对手的底牌只告诉对方", () => {
    const game = makeTable({ held: { 0: ["CHEAT"], 1: ["CHEAT"] } });
    const { table, use, play, state, messages } = game;
    toBoard(game, 3);
    while (table.turn.index !== 0) play("check");
    expect(use(0, "CHEAT", { zone: "board", index: 0, own: 1 })).toMatchObject({ ok: true });
    expect(state(2).event).toMatchObject({ type: "skill", skill: "CHEAT", index: 0, from: "C3", to: "HA" });
    expect(table.board[0].code).toBe("HA");

    const other = makeTable({ held: { 2: ["CHEAT"] } });
    const before = other.messages(1);
    const done = other.use(2, "CHEAT", { zone: "hole", seat: 0, own: 0 });
    expect(done.own).toMatchObject({ zone: "hole", target: 0, from: "SQ" });
    expect(other.messages(1)).toBe(before);
    expect(other.state(0).event).toMatchObject({ type: "told", skill: "CHEAT", by: 2, to: "SQ", from: done.own.to });
    expect(other.table.seats[0].cards.map((card) => card.code)).toContain("SQ");
    expect(other.table.seats[2].cards.map((card) => card.code)).toContain(done.own.to);
    expect(messages(2)).toBeGreaterThan(0);

    const guarded = makeTable({ held: { 2: ["CHEAT"], 0: ["COUNTER"] } });
    expect(guarded.use(2, "CHEAT", { zone: "hole", seat: 0, own: 0 }).own.status).toBe("FAILED");
    expect(guarded.table.seats[0].cards.map((card) => card.code)).toEqual(["SA", "HA"]);
    expect(guarded.table.seats[2].skills).toEqual([]);
  });

  test("零化底牌只影响那个人", () => {
    const game = makeTable({ held: { 2: ["NULLIFICATION"] }, holes: [["SA", "HJ"], ["SK", "D2"], ["SQ", "HQ"]] });
    const { table, use, play, finish } = game;
    toBoard(game, 5);
    while (table.turn.index !== 2) play("check");
    expect(use(2, "NULLIFICATION", { zone: "hole", seat: 0 })).toMatchObject({ ok: true });
    finish();
    expect(table.result.pots[0].winners[0].seat).toBe(2);
    expect(linesOf(table, "null_hole")).toHaveLength(1);
  });

  test("亮牌：没弃牌的人各亮一张，反制已经生效的人不亮", () => {
    const { table, use, state } = makeTable({ held: { 2: ["OPEN_CARD"], 1: ["COUNTER"] } });
    table.seats[1].hand.shield = true;
    use(2, "OPEN_CARD");
    expect(state(0).event.cards.map((entry) => entry.seat)).toEqual([0, 2]);
    expect(state(0).seats[2].magic.peek).toHaveLength(1);
    expect(state(0).seats[1].magic.peek).toEqual([]);
  });
});

describe("倍率和退还", () => {
  test("压轴：从翻牌起最后行动", () => {
    const game = makeTable({ held: { 0: ["LAST_ACT"], 2: ["LAST_ACT"] } });
    const { table, use, play, street } = game;
    play("call");
    expect(use(0, "LAST_ACT")).toMatchObject({ ok: true });
    play("call"); play("check"); street();
    const order = [];
    for (let i = 0; i < 3; i += 1) { order.push(table.turn.index); play("check"); }
    expect(order).toEqual([1, 2, 0]);
  });

  test("撤退：弃牌拿回全部投入，其余人继续", () => {
    const { table, use, play, finish } = makeTable({ held: { 2: ["RETREAT"] } });
    play("raise", 200); play("raise", 500); play("fold");
    use(2, "RETREAT");
    play("fold");
    finish();
    expect(table.result.net).toEqual([50, -50, 0]);
    expect(total(table)).toBe(3000);
  });

  test("血战：赢了多收一份；自己输或弃牌也多付一份；两个人都开是 ×4", () => {
    const win = makeTable({ held: { 0: ["BLOOD_BATTLE"] } });
    win.play("raise", 200);
    win.use(0, "BLOOD_BATTLE");
    win.play("call"); win.play("fold");
    win.finish();
    expect(win.table.result.net).toEqual([450, -50, -400]);
    expect(win.table.result.skills).toMatchObject([{ kind: "transfer", from: 2, to: 0, amount: 200, back: false, skills: [{ seat: 0, id: "BLOOD_BATTLE" }] }]);

    const fold = makeTable({ held: { 2: ["BLOOD_BATTLE"] } });
    fold.use(2, "BLOOD_BATTLE");
    fold.play("raise", 200); fold.play("allin"); fold.play("fold"); fold.play("fold");
    expect(fold.table.result.net).toEqual([450, -50, -400]);

    const both = makeTable({ held: { 0: ["BLOOD_BATTLE"], 2: ["BLOOD_BATTLE"] } });
    both.use(2, "BLOOD_BATTLE");
    both.play("raise", 200);
    both.use(0, "BLOOD_BATTLE");
    both.play("call"); both.play("fold");
    both.finish();
    expect(both.table.result.net).toEqual([850, -50, -800]);
    expect(total(both.table)).toBe(3000);
  });

  test("防守自动退回四分之一的投入，然后冷却；协议 ×2 不和自己的血战叠加", () => {
    const guard = makeTable({ held: { 2: ["DEFENSE"] } });
    guard.play("raise", 400); guard.play("call"); guard.play("fold");
    guard.finish();
    expect(guard.table.result.net).toEqual([350, -50, -300]);
    expect(guard.table.result.skills).toMatchObject([{ from: 0, to: 2, amount: 100, back: true }]);
    expect(guard.state(0).seats[2].magic.skills).toEqual([{ id: "DEFENSE", left: 3 }]);
    nextHand(guard);
    guard.play("raise", 200); guard.play("call"); guard.play("fold");
    guard.finish();
    expect(guard.table.result.skills).toEqual([]);

    const protocol = makeTable({ held: { 0: ["PROTOCOL_PAIR"] } });
    protocol.play("raise", 200); protocol.play("call"); protocol.play("fold");
    protocol.finish();
    expect(protocol.table.result.net).toEqual([450, -50, -400]);

    const both = makeTable({ held: { 0: ["PROTOCOL_PAIR", "BLOOD_BATTLE"] } });
    both.play("raise", 200);
    both.use(0, "BLOOD_BATTLE");
    both.play("call"); both.play("fold");
    both.finish();
    expect(both.table.result.net).toEqual([450, -50, -400]);
  });

  test("边池：倍率只按输家在赢家那一层的投入算", () => {
    const game = makeTable({ held: { 0: ["BLOOD_BATTLE"] } });
    const { table, use, play } = game;
    table.seats[0].chips = 275;
    table.seats[1].chips += 700;
    play("raise", 600);
    use(0, "BLOOD_BATTLE");
    play("allin"); play("call");
    game.finish();
    expect(table.result.skills.map((line) => [line.from, line.to, line.amount])).toEqual([[1, 0, 300], [2, 0, 300]]);
    expect(total(table)).toBe(3000);
  });

  test("绝境：开手筹码够少时赢 ×3", () => {
    const game = makeTable({ held: { 0: ["DESPERATION"] } });
    game.finish();
    nextHand(game, { 0: 200, 1: 1800, 2: 1000 });
    expect(game.state(1).seats[0].magic.marks).toEqual(["DESPERATION"]);
    game.play("raise", 150); game.play("call"); game.play("fold");
    game.finish();
    expect(game.table.result.net[0]).toBe(150 * 3 + 50);
  });

  test("悬赏：对象摊牌输了赢家多收 2 个大盲，冷却清零；对象赢了反付 1 个大盲", () => {
    const good = makeTable({ held: { 2: ["BOUNTY"] } });
    good.use(2, "BOUNTY", { seat: 1 });
    good.finish();
    expect(good.table.result.net).toEqual([200, -150, -50]);
    expect(good.state(0).seats[2].magic.skills).toEqual([{ id: "BOUNTY", left: 0 }]);

    const bad = makeTable({ held: { 2: ["BOUNTY"] } });
    bad.use(2, "BOUNTY", { seat: 0 });
    bad.finish();
    expect(bad.table.result.net).toEqual([150, -50, -100]);
    expect(bad.state(0).seats[2].magic.skills).toEqual([{ id: "BOUNTY", left: 3 }]);
  });

  test("试探：翻牌后别人都弃牌时，最后弃牌的人多付 1 个大盲；翻牌前不算", () => {
    const game = makeTable({ held: { 0: ["PROBE"] } });
    const { table, play } = game;
    toBoard(game, 3);
    while (table.turn.index !== 0) play("check");
    play("raise", 100); play("fold"); play("fold");
    expect(table.phase).toBe("hand_end");
    expect(table.result.net).toEqual([150, -50, -100]);
    expect(game.state(1).seats[0].magic.skills).toEqual([{ id: "PROBE", left: 2 }]);

    const early = makeTable({ held: { 0: ["PROBE"] } });
    early.play("fold"); early.play("raise", 200); early.play("fold");
    expect(early.table.result.skills).toEqual([]);
  });
});

describe("筹码和斩杀", () => {
  test("喜上眉梢：每个一起摊牌的人多付 100；剩下不超过 100 就全部拿走并斩杀，防守救不了", () => {
    const game = makeTable({ held: { 0: ["SWEEP"], 2: ["DEFENSE"] } });
    game.finish();
    expect(game.table.result.net).toEqual([300 - 12, -150, -150 + 12]);
    expect(linesOf(game.table, "execute")).toEqual([]);

    const kill = makeTable({ held: { 0: ["SWEEP"], 2: ["DEFENSE"] } });
    kill.play("raise", 850); kill.play("call"); kill.play("fold");
    kill.finish();
    expect(kill.table.seats[2]).toMatchObject({ chips: 0, place: 3 });
    expect(linesOf(kill.table, "execute")).toEqual([{ kind: "execute", seat: 2, by: 0, skill: "SWEEP" }]);
    expect(kill.table.result.net).toEqual([1050, -50, -1000]);
  });

  test("全下输光的人也算斩杀，商业保险救不了；没有斩杀时保险给 200，下一手的损失补回来，一场一次", () => {
    const allIn = (held) => {
      const game = makeTable({ held });
      game.play("allin"); game.play("allin"); game.play("fold");
      game.finish();
      return game;
    };
    const dead = allIn({ 0: ["SWEEP"], 2: ["INSURANCE"] });
    expect(dead.table.seats[2]).toMatchObject({ chips: 0, place: 3 });

    const saved = allIn({ 2: ["INSURANCE"] });
    const { table } = saved;
    expect(table.seats[2]).toMatchObject({ chips: 200, place: 0, skills: [], spent: ["INSURANCE"] });
    expect(linesOf(table, "issue")).toEqual([{ kind: "issue", seat: 2, amount: 200, why: "revive", skill: "INSURANCE" }]);
    expect(table.issued).toBe(200);
    nextHand(saved);
    expect(saved.state(0).seats[2].magic.marks).toEqual(["INSURANCE"]);
    saved.play("allin"); saved.play("call"); saved.play("fold");
    saved.finish();
    expect(table.seats[2].chips).toBe(200);
    expect(linesOf(table, "issue")).toMatchObject([{ seat: 2, amount: 200, why: "cover" }]);
    nextHand(saved);
    saved.play("allin"); saved.play("call"); saved.play("fold");
    saved.finish();
    expect(table.seats[2]).toMatchObject({ chips: 0, place: 3 });
    expect(total(table)).toBe(3000);
  });

  test("图穷匕见：花 200 点名开手低于 400 的人，结束时仍低于 400 就斩杀，筹码归发动者；一场一次", () => {
    const begin = () => {
      const game = makeTable({});
      game.finish();
      nextHand(game, { 0: 1000, 1: 1650, 2: 350 });
      return game;
    };
    const rich = makeTable({ held: { 2: ["DAGGER"] } });
    expect(rich.use(2, "DAGGER", { seat: 0 })).toEqual({ ok: false, error: "skill_nobody" });

    const hit = begin();
    hit.table.seats[1].skills = [{ id: "DAGGER", ready: 1 }];
    hit.play("call"); hit.play("call");
    expect(hit.use(1, "DAGGER", { seat: 0 })).toEqual({ ok: false, error: "skill_target" });
    expect(hit.use(1, "DAGGER", { seat: 2 })).toMatchObject({ ok: true });
    expect(hit.state(0).seats[2].magic.marks).toEqual(["DAGGER"]);
    expect(hit.table.seats[1]).toMatchObject({ skills: [], spent: ["DAGGER"] });
    hit.finish();
    expect(hit.table.seats[2]).toMatchObject({ chips: 0, place: 3 });
    expect(linesOf(hit.table, "execute")).toEqual([{ kind: "execute", seat: 2, by: 1, skill: "DAGGER" }]);
    expect(hit.table.seats[1].chips).toBe(1650 - 50 - 200 + 300);
    expect(hit.table.issued).toBe(-200);

    // Winning enough in the hand gets the marked player out of it.
    const miss = begin();
    miss.table.seats[2].cards = [CARDS.SA, CARDS.HA];
    miss.table.seats[0].cards = [CARDS.SQ, CARDS.HQ];
    miss.play("raise", 200); miss.play("fold");
    miss.table.seats[1].skills = [{ id: "DAGGER", ready: 1 }];
    miss.use(1, "DAGGER", { seat: 2 });
    miss.play("call");
    miss.finish();
    expect(miss.table.seats[2].chips).toBe(575);
    expect(linesOf(miss.table, "dagger_miss")).toEqual([{ kind: "dagger_miss", by: 1, target: 2 }]);
  });

  test("征税收弃牌的人，偷取只找剩 200 以上的人", () => {
    const tax = makeTable({ held: { 0: ["TAX"] } });
    expect(tax.state(2).magic.skills).toEqual([]);
    tax.play("call");
    expect(tax.use(0, "TAX")).toEqual({ ok: false, error: "skill_nobody_folded" });
    tax.play("raise", 100); tax.play("fold"); tax.play("call");
    tax.street();
    while (tax.table.turn.index !== 0) tax.play("check");
    expect(tax.use(0, "TAX").ok).toBe(true);
    expect(tax.state(1).event).toMatchObject({ skill: "TAX", amount: 50, paid: [{ seat: 1, amount: 50 }] });

    const steal = makeTable({ held: { 2: ["STEAL"] } });
    steal.table.seats[0].chips = 199;
    expect(steal.use(2, "STEAL", { seat: 0 })).toEqual({ ok: false, error: "skill_target" });
    expect(steal.use(2, "STEAL", { seat: 1 })).toMatchObject({ ok: true });
    expect(steal.table.seats[2].chips).toBe(1050);
    expect(steal.state(0).event).toMatchObject({ skill: "STEAL", target: 1, amount: 50 });
  });
});

describe("最佳观众", () => {
  const sitOut = (held = { 0: ["SPECTATE"] }) => {
    const game = makeTable({ held });
    game.play("call");
    expect(game.use(0, "SPECTATE")).toMatchObject({ ok: true });
    return game;
  };

  test("发动就弃牌；河牌圈结束后选择入场，补齐投入再摊牌", () => {
    const game = sitOut();
    const { table, state, engine } = game;
    expect(table.seats[0].status).toBe("folded");
    expect(state(1).seats[0].magic.marks).toEqual(["SPECTATE"]);
    game.play("raise", 200); game.play("call");
    toBoard(game, 5);
    game.play("check"); game.play("check");
    game.street();
    expect(state(0).entry).toMatchObject({ price: 175, waiting: 1 });
    expect(state(1).entry).toMatchObject({ price: null });
    expect(table.revealed).toBe(false);
    expect(engine.handleSkill(table, table.seats[1], { skill: "SPECTATE", target: { enter: true } }).ok).toBe(false);
    expect(engine.handleSkill(table, table.seats[0], { skill: "SPECTATE", target: { enter: true } })).toEqual({ ok: true });
    jest.advanceTimersByTime(TABLE_TIMING.STREET_MS);
    expect(state(1).event).toEqual({ type: "entered", coming: [{ seat: 0, amount: 175 }] });
    game.finish();
    expect(table.result.net).toEqual([400, -200, -200]);
  });

  test("有人全下时在亮牌之前问；不答就不入场", () => {
    const game = sitOut();
    const { table, state } = game;
    game.play("allin"); game.play("allin");
    expect(state(0).entry).toMatchObject({ price: 975 });
    expect(table.revealed).toBe(false);
    expect(state(0).seats[1].cards).toEqual([]);
    jest.advanceTimersByTime(TABLE_TIMING.ENTRY_MS);
    expect(table.revealed).toBe(true);
    game.finish();
    expect(table.result.net).toEqual([-25, 1025, -1000]);
  });

  test("只剩两个人、或这手不能弃牌时用不了；别人都弃牌就没有机会", () => {
    const game = makeTable({ held: { 0: ["SPECTATE"] } });
    game.play("fold");
    expect(game.use(0, "SPECTATE")).toEqual({ ok: false, error: "skill_last_two" });
    const gone = sitOut();
    gone.play("raise", 200); gone.play("fold");
    expect(gone.table.phase).toBe("hand_end");
    expect(gone.table.entry).toBeNull();
  });
});

describe("恐吓和公平", () => {
  test("恐吓：谁都不能弃牌，每人最多投入 200；都投满就直接发完；掉线的人跟注", () => {
    const game = makeTable({ held: { 2: ["INTIMIDATION"] } });
    const { table, state, engine } = game;
    expect(game.use(2, "INTIMIDATION")).toMatchObject({ ok: true });
    expect(state(0).magic.cap).toBe(200);
    expect(state(2).turn.legal).toMatchObject({ actions: ["call", "raise"], maxRaiseTo: 200 });
    game.play("raise", 200);
    expect(state(0).turn.legal).toMatchObject({ actions: ["call"], toCall: 175 });
    game.play("call");
    engine.disconnect(table, table.seats[1]);
    jest.advanceTimersByTime(TABLE_TIMING.OFFLINE_FIRST_TURN_MS + 1);
    expect(table.seats.map((entry) => entry.totalBet)).toEqual([200, 200, 200]);
    expect(table.revealed).toBe(true);
    game.finish();
    expect(table.result.net).toEqual([400, -200, -200]);
  });

  test("恐吓的上限跟着大盲涨；已经有人超过上限时不能发动", () => {
    const game = makeTable({ held: { 0: ["INTIMIDATION"] } });
    game.play("raise", 300);
    expect(game.use(0, "INTIMIDATION")).toEqual({ ok: false, error: "skill_too_deep" });
    const late = makeTable({ held: { 2: ["INTIMIDATION"] } });
    late.table.bigBlind = 300;
    late.use(2, "INTIMIDATION");
    expect(late.table.stakeCap).toBe(600);
  });

  test("公平：清除这手的效果，被动也失效，谁都不能再用；已经发生的不退", () => {
    const game = makeTable({ held: { 0: ["SWEEP", "FAIRNESS"], 2: ["DEFENSE", "BLOOD_BATTLE"], 1: ["STEAL"] } });
    game.use(2, "BLOOD_BATTLE");
    game.play("raise", 400);
    expect(game.use(0, "FAIRNESS")).toMatchObject({ ok: true });
    expect(game.state(1).magic.sealed).toBe(true);
    game.play("call");
    expect(game.use(1, "STEAL", { seat: 2 })).toEqual({ ok: false, error: "skill_sealed" });
    game.play("fold");
    game.finish();
    expect(game.table.result.net).toEqual([450, -50, -400]);
    expect(game.table.result.skills).toEqual([]);

    const fear = makeTable({ held: { 0: ["FAIRNESS"], 2: ["INTIMIDATION"] } });
    fear.use(2, "INTIMIDATION");
    fear.play("call");
    fear.use(0, "FAIRNESS");
    expect(fear.state(0).turn.legal.actions).toContain("fold");
  });
});

describe("机器人和模型", () => {
  test("机器人带着技能打完整场，筹码始终对得上", () => {
    jest.useRealTimers();
    const used = new Set();
    ["standard", "overdrive"].forEach((gameMode) => {
      const tables = new TableManager({ logger });
      let next = null;
      const engine = new TableEngine({ io: { to: () => ({ emit() {} }) }, tables, logger });
      engine.later = (_table, _ms, run) => { next = run; };
      engine.sendState = (_table, event) => { if (event?.type === "skill") used.add(event.skill); };
      engine.closeBroken = (_table, error) => { throw error; };
      for (let match = 0; match < 8; match += 1) {
        const table = tables.createTable({ gameMode, maxSeats: 6, skillsOn: true });
        for (let i = 0; i < 5; i += 1) tables.addBot(table);
        const { seat: watcher } = tables.addHuman(table, { name: "H", playerId: "H", socketId: "s" });
        table.hostId = "H";
        engine.start(table, "H");
        for (let steps = 0; steps < 30000 && table.phase !== "game_over"; steps += 1) {
          // The person plays like a bot, but keeps the table going by being there.
          watcher.kind = "human";
          const run = next;
          next = null;
          run();
          if (table.turn?.index === 5) { watcher.kind = "bot"; engine.playLocally(table, table.turn.id); }
          if (table.phase === "draft" && watcher.offer) engine.pickSkill(table, watcher, 0);
          expect(table.seats.every((entry) => entry.chips >= 0 && entry.skills.filter((held) => TABLE_SKILLS[held.id].passive).length <= 1 && entry.skills.length <= 2)).toBe(true);
        }
        expect(table.phase).toBe("game_over");
      }
    });
    expect(used.size).toBeGreaterThan(6);
  });

  test("机器人会用手上的技能，选得出候选", () => {
    const view = {
      seat: 0, hole: [CARDS.SA, CARDS.HA], board: [], chips: 1000, pot: 100, bigBlind: 50, players: 3, marks: [], legal: { toCall: 50 }, targets: { STEAL: [{ seat: 1, chips: 400 }, { seat: 2, chips: 900 }], TAX: [], DAGGER: [] },
      opponents: [{ seat: 1, raises: 0, chips: 400 }, { seat: 2, raises: 2, chips: 900 }],
    };
    const holds = (id) => ({ ...view, skills: [{ id, usable: true }] });
    const choose = (id, action = "call") => bot.chooseSkill(holds(id), { win: 0.6, decision: { action }, random: () => 0.5 });
    expect(choose("STEAL")).toEqual({ id: "STEAL", target: { seat: 2 } });
    expect(choose("SPECTATE")).toBeNull();
    expect(choose("SPECTATE", "fold")).toEqual({ id: "SPECTATE" });
    expect(choose("INTEL_ONE")).toEqual({ id: "INTEL_ONE", target: { seat: 2 } });
    expect([0, 1, 2]).toContain(bot.chooseOffer(["DEFENSE", "SWEEP", "PROBE"]));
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
    const game = makeTable({ ai, held: { 0: ["SWEEP"], 2: ["DEFENSE", "BOUNTY"] } });
    const { table, engine } = game;
    Object.assign(table.seats[2], { kind: "ai", model: ai.find("deepseek"), character: null });
    return Promise.resolve(engine.askAi(table, table.seats[2], table.turn.id)).then(() => {
      expect(seen).toHaveLength(1);
      const [system, user] = seen[0];
      expect(system.content).toMatch(/skill/);
      const told = JSON.parse(user.content);
      expect(told.skills.map((skill) => skill.id)).toEqual(["BOUNTY"]);
      expect(told.alwaysOn.map((skill) => skill.id)).toEqual(["DEFENSE"]);
      expect(told.opponents.find((seat) => seat.seat === 1).skills).toEqual([{ id: "SWEEP" }]);
      expect(JSON.stringify(seen[0])).not.toMatch(/energy|能量/);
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
    const R = SKILL_RULES;
    const says = (id, ...parts) => parts.forEach((part) => expect(i18n.t(`multi.sk.${id}.text`)).toContain(part));
    says("DESPERATION", `${R.DESPERATE_CHIPS} 或 ${R.DESPERATE_BLINDS} 个大盲`, `×${R.DESPERATE_FACTOR}`);
    says("BOUNTY", `多收 ${R.BOUNTY_BLINDS} 个大盲`, `付他 ${R.BOUNTY_FEE_BLINDS} 个大盲`);
    says("PROBE", `多付你 ${R.PROBE_BLINDS} 个大盲`);
    says("SWEEP", `拿走 ${R.SWEEP_CHIPS}`, `不超过 ${R.SWEEP_LINE}`);
    says("INSURANCE", `得到 ${R.INSURANCE_CHIPS}`, `最多 ${R.INSURANCE_COVER}`);
    says("DAGGER", `花 ${R.DAGGER_COST}`, `低于 ${R.DAGGER_LINE}`);
    says("TAX", `付你 ${R.TAX_CHIPS}`);
    says("STEAL", `拿走 ${R.STEAL_CHIPS}`, `不到 ${R.STEAL_FLOOR}`);
    says("INTIMIDATION", `${R.FEAR_CHIPS} 或 ${R.FEAR_BLINDS} 个大盲`);
    expect(R.DEFENSE_SHARE).toBe(0.25);
    expect(read("public/multi-table.js")).toContain(`[GAME_MODE.STANDARD]: ${draftEvery("standard")}, [GAME_MODE.OVERDRIVE]: ${draftEvery("overdrive")}`);
  });
});
