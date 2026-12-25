const { TableManager } = require("../game/multi/tableManager");
const { TableEngine } = require("../game/multi/tableEngine");
const { TABLE_TIMING, blindsForHand } = require("../game/multi/tableConfig");
const { generateTableOverdrive, strongSeatCount } = require("../game/multi/overdriveTable");
const { isHighPotentialStartingHand } = require("../game/candidateScorer");
const { pickBestFive } = require("../game/handEvaluator");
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

function makeTable({ humans = 3, bots = 0, decks = [], gameMode = "standard", ai = null, random } = {}) {
  const inbox = new Map();
  const io = { to: (socketId) => ({ emit: (event, payload) => {
    if (!inbox.has(socketId)) inbox.set(socketId, []);
    inbox.get(socketId).push({ event, payload: JSON.parse(JSON.stringify(payload)) });
  } }) };
  const tables = new TableManager({ logger });
  const engine = new TableEngine({
    io, tables, logger, ai, random,
    ...(decks.length ? { deckFactory: () => (decks.length > 1 ? decks.shift() : [...decks[0]]) } : {}),
  });
  const table = tables.createTable({ gameMode, maxSeats: 6 });
  for (let i = 0; i < humans; i += 1) tables.addHuman(table, { name: `H${i}`, playerId: `H${i}`, socketId: `s${i}` });
  for (let i = 0; i < bots; i += 1) tables.addBot(table);
  const state = (i) => (inbox.get(`s${i}`) || []).filter((entry) => entry.event === "table:state").at(-1)?.payload;
  /** The player on turn does this. */
  const play = (action, amount) => {
    const seat = table.seats[table.turn.index];
    const done = engine.handleAction(table, seat, { action, amount, turnId: table.turn.id });
    expect(done).toMatchObject({ ok: true });
    return seat;
  };
  const begin = (bigBlindFrom = 1) => {
    // The first big blind goes to the seat after this one; the button is two seats before it.
    engine.random = () => 0;
    expect(engine.start(table, "H0")).toEqual({ ok: true });
    engine.random = random || Math.random;
    expect(table.bigBlindIndex).toBe(bigBlindFrom);
    jest.advanceTimersByTime(TABLE_TIMING.DEAL_MS);
  };
  return { engine, tables, table, inbox, state, play, begin };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("多人牌桌流程", () => {
  // Three players: big blind 1, small blind 0, button 2. Deal order: 0, 1, 2.
  test("弃牌者的底牌不发给任何人；摊牌的人亮牌；整副牌要到整场结束才公开", () => {
    const deck = stackedDeck([["SA", "HA"], ["S2", "D7"], ["SK", "HK"]], ["C3", "D4", "H9", "CJ", "CQ"]);
    const game = makeTable({ decks: [deck] });
    game.begin();
    const { table, play, state, inbox } = game;
    expect([table.smallBlindIndex, table.bigBlindIndex, table.buttonIndex]).toEqual([0, 1, 2]);
    expect(state(0).seats.map((seat) => seat.cards.length)).toEqual([2, 0, 0]);

    expect(play("raise", 200).playerId).toBe("H2");
    expect(play("call").playerId).toBe("H0");
    expect(play("fold").playerId).toBe("H1");
    for (let street = 0; street < 3; street += 1) {
      jest.advanceTimersByTime(TABLE_TIMING.STREET_MS);
      play("check");
      play("check");
    }
    jest.advanceTimersByTime(TABLE_TIMING.STREET_MS);

    expect(table.result).toMatchObject({ reason: "showdown", pot: 450, net: [250, -50, -200] });
    const seen = state(2);
    expect(seen.seats[0].cards.map((card) => card.code)).toEqual(["SA", "HA"]);
    expect(seen.seats[1].cards).toEqual([]);
    // Nothing sent to the other two, in any message so far, names the folded cards.
    const others = JSON.stringify([inbox.get("s0"), inbox.get("s2")]);
    expect(others).not.toMatch(/"S2"|"D7"/);
    expect(others).not.toMatch(/nonce/);
  });

  test("三人不同筹码全下：发完公共牌、边池分开结算、同一手出局的人按手牌开始时的筹码排名", () => {
    const deck = stackedDeck([["SA", "HA"], ["SK", "HK"], ["SQ", "HQ"]], ["C3", "D4", "H9", "C7", "D2"]);
    const { engine, table, play, begin, state } = makeTable({ decks: [deck] });
    begin();
    // Uneven stacks: 300 / 700 / 2000 before the blinds.
    [[0, 275], [1, 650], [2, 2000]].forEach(([index, chips]) => { table.seats[index].chips = chips; table.seats[index].handStartChips = [300, 700, 2000][index]; });
    play("allin");
    play("allin");
    play("allin");
    expect(state(1)).toMatchObject({ revealed: true, turn: null });
    expect(state(1).seats.every((seat) => seat.cards.length === 2)).toBe(true);
    jest.advanceTimersByTime(TABLE_TIMING.RUNOUT_START_MS + TABLE_TIMING.RUNOUT_STREET_MS * 3);
    expect(table.result.pots).toEqual([
      { amount: 900, eligible: [0, 1, 2], winners: [{ seat: 0, amount: 900 }] },
      { amount: 800, eligible: [1, 2], winners: [{ seat: 1, amount: 800 }] },
    ]);
    expect(table.result.refund).toBeNull();
    expect(table.seats.map((seat) => seat.chips)).toEqual([900, 800, 1300]);
    expect(engine.tables.get(table.roomId)).toBe(table);
  });

  test("没人连续付两次大盲，剩两人时庄家付小盲", () => {
    const { engine, table, begin } = makeTable({ humans: 4 });
    begin();
    const posted = [table.bigBlindIndex];
    const next = (chips) => {
      clearTimeout(table.timer);
      table.turn = null;
      table.seats.forEach((seat, index) => { seat.chips = chips[index]; seat.totalBet = 0; seat.place = chips[index] ? 0 : 9; });
      engine.beginHand(table);
      posted.push(table.bigBlindIndex);
      return [table.buttonIndex, table.smallBlindIndex, table.bigBlindIndex];
    };
    expect(next([1000, 1000, 1000, 1000])).toEqual([0, 1, 2]);
    // The next big blind (seat 3) busts: seat 0 is next, not seat 2 again.
    expect(next([1500, 1000, 1500, 0])).toEqual([1, 2, 0]);
    expect(next([2000, 2000, 0, 0])).toEqual([0, 0, 1]);
    expect(next([2000, 2000, 0, 0])).toEqual([1, 1, 0]);
    posted.slice(1).forEach((seat, at) => expect(seat).not.toBe(posted[at]));
  });

  test("盲注每 8 手涨一级，涨完表格后每级翻倍", () => {
    expect([1, 8, 9, 57, 65].map((hand) => blindsForHand(hand))).toEqual([
      { level: 1, small: 25, big: 50 }, { level: 1, small: 25, big: 50 }, { level: 2, small: 50, big: 100 },
      { level: 8, small: 500, big: 1000 }, { level: 9, small: 1000, big: 2000 },
    ]);
  });

  test("过期的操作、别人的回合、非法金额都被拒绝，牌局不受影响", () => {
    const { engine, table, begin, play } = makeTable();
    begin();
    const [first, second] = [table.seats[2], table.seats[0]];
    const { id } = table.turn;
    expect(engine.handleAction(table, second, { action: "call", turnId: id })).toEqual({ ok: false, error: "not_turn" });
    expect(engine.handleAction(table, first, { action: "raise", amount: "200", turnId: id })).toEqual({ ok: false, error: "amount" });
    expect(engine.handleAction(table, first, { action: "raise", amount: -5, turnId: id })).toEqual({ ok: false, error: "amount" });
    expect(engine.handleAction(table, first, { action: "check", turnId: id })).toEqual({ ok: false, error: "illegal" });
    play("call");
    expect(engine.handleAction(table, second, { action: "call", turnId: id })).toEqual({ ok: false, error: "stale" });
    expect(table.turn.index).toBe(0);
  });

  test("超时自动弃牌；连续两次后算暂离，之后很快跳过；点回来后恢复 30 秒", () => {
    const { engine, table, begin } = makeTable({ humans: 2, bots: 1, random: () => 0.5 });
    begin();
    const me = table.seats[0];
    const waitForMe = () => {
      for (let i = 0; i < 400 && table.turn?.index !== 0; i += 1) jest.advanceTimersByTime(200);
      expect(table.turn.index).toBe(0);
    };
    waitForMe();
    jest.advanceTimersByTime(TABLE_TIMING.ACTION_MS);
    expect(me).toMatchObject({ timeouts: 1, away: false });
    expect(["fold", "check"]).toContain(me.lastAction.action);
    waitForMe();
    jest.advanceTimersByTime(TABLE_TIMING.ACTION_MS);
    expect(me.away).toBe(true);
    waitForMe();
    expect(table.turn.deadline - Date.now()).toBeLessThanOrEqual(TABLE_TIMING.ABSENT_TURN_MS);
    engine.comeBack(table, me);
    expect(me.away).toBe(false);
    expect(table.turn.deadline - Date.now()).toBeGreaterThanOrEqual(TABLE_TIMING.OFFLINE_FIRST_TURN_MS);
  });

  test("掉线后自动跳过，凭令牌回到原座位；5 分钟没回来由机器人接手", () => {
    const { engine, table, begin, state } = makeTable();
    begin();
    const seat = table.seats[2];
    engine.disconnect(table, seat);
    expect(state(0).seats[2].online).toBe(false);
    expect(table.turn.deadline - Date.now()).toBeLessThanOrEqual(TABLE_TIMING.OFFLINE_FIRST_TURN_MS);
    jest.advanceTimersByTime(TABLE_TIMING.OFFLINE_FIRST_TURN_MS);
    expect(seat.status).toBe("folded");
    engine.reconnect(table, seat, "s2b");
    expect(state(0).seats[2]).toMatchObject({ online: true, kind: "human" });

    engine.disconnect(table, seat);
    jest.advanceTimersByTime(TABLE_TIMING.RECONNECT_TTL_MS);
    expect(state(0).seats[2]).toMatchObject({ kind: "bot", takenOver: true, name: "H2" });
    expect(seat.token).toBeNull();
  });

  test("房主离开后换人当房主；真人都走了就关桌", () => {
    const { engine, tables, table, begin } = makeTable({ humans: 2, bots: 2 });
    begin();
    engine.leave(table, table.seats[0]);
    expect(table.hostId).toBe("H1");
    expect(table.seats[0]).toMatchObject({ kind: "bot", takenOver: true });
    engine.leave(table, table.seats[1]);
    expect(tables.get(table.roomId)).toBeNull();
    expect(table.timer).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  });

  test("没有真人在线时打完这一手就停，回来后继续", () => {
    const { engine, table, begin } = makeTable({ humans: 1, bots: 3 });
    begin();
    const seat = table.seats[0];
    engine.disconnect(table, seat);
    jest.advanceTimersByTime(3 * 60 * 1000);
    expect(table).toMatchObject({ phase: "hand_end", paused: true });
    const hand = table.handNo;
    engine.reconnect(table, seat, "again");
    expect(table).toMatchObject({ paused: false, handNo: hand + 1 });
  });

  test.each(["standard", "overdrive"])("机器人打完整场（%s）：筹码守恒、名次完整、承诺全部可验证、可以再来一场", async (gameMode) => {
    const { engine, table, begin, state, inbox, tables } = makeTable({ humans: 1, bots: 5, gameMode });
    begin();
    tables.get(table.roomId).seats[0].away = true;
    for (let i = 0; i < 200_000 && table.phase !== "game_over"; i += 1) jest.advanceTimersByTime(400);
    expect(table.phase).toBe("game_over");
    expect(table.seats.reduce((sum, seat) => sum + seat.chips, 0)).toBe(6000);
    const places = table.seats.map((seat) => seat.place).sort();
    expect(places[0]).toBe(1);
    expect(places.filter((place) => place === 1)).toHaveLength(1);
    expect(Math.max(...places)).toBeLessThanOrEqual(6);
    expect(places.every((place) => place >= 1)).toBe(true);
    expect(state(0).event.type).toBe("game_over");

    const { decks } = inbox.get("s0").find((entry) => entry.event === "table:decks").payload;
    expect(decks).toHaveLength(table.handNo);
    decks.forEach(({ deck, ...record }) => {
      expect(verifyDeckCommitment({ ...record, deck: deck.split(",") })).toBe(true);
    });
    const announced = new Set(inbox.get("s0").filter((entry) => entry.event === "table:state").map((entry) => entry.payload.commitment));
    decks.forEach((record) => expect(announced.has(record.commitment)).toBe(true));

    expect(engine.playAgain(table, "H0")).toEqual({ ok: true });
    expect(table).toMatchObject({ phase: "waiting", handNo: 0, results: [] });
    expect(table.seats.map((seat) => seat.chips)).toEqual(Array(6).fill(1000));
    expect(engine.start(table, "H0")).toEqual({ ok: true });
  });
});

describe("多人高爆发牌", () => {
  test.each([2, 3, 4, 5, 6])("%i 人：约一半座位拿强牌，赢家至少顺子，52 张牌不重复", (seats) => {
    jest.useRealTimers();
    const strongHands = [];
    const winners = [];
    const started = process.hrtime.bigint();
    const rounds = 120;
    for (let round = 0; round < rounds; round += 1) {
      const dealOrder = Array.from({ length: seats }, (_v, index) => (index + round) % seats);
      const { deck, strongSeats } = generateTableOverdrive({ dealOrder });
      expect(new Set(deck.map((card) => card.code)).size).toBe(52);
      const pop = () => deck.pop();
      const hands = dealOrder.map(() => [pop()]);
      hands.forEach((hand) => hand.push(pop()));
      pop();
      const board = [pop(), pop(), pop()];
      pop();
      board.push(pop());
      pop();
      board.push(pop());
      expect(strongSeats).toHaveLength(strongSeatCount(seats));
      strongSeats.forEach((seat) => expect(isHighPotentialStartingHand(hands[dealOrder.indexOf(seat)])).toBe(true));
      strongHands.push(hands.filter((hand) => isHighPotentialStartingHand(hand)).length);
      winners.push(Math.max(...hands.map((hand) => pickBestFive([...hand, ...board]).category)));
    }
    const generationMs = Number(process.hrtime.bigint() - started) / 1e6 / rounds;
    expect(generationMs).toBeLessThan(40);
    expect(Math.min(...winners)).toBeGreaterThanOrEqual(5);
    const average = strongHands.reduce((sum, count) => sum + count, 0) / rounds;
    expect(average).toBeGreaterThanOrEqual(strongSeatCount(seats));
    if (seats === 6) expect(average).toBeLessThan(4.6);
  });
});
