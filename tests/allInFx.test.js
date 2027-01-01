const { io: Client } = require("socket.io-client");
const { ALL_IN_STYLES, ALL_IN_FX_OVER, ALL_IN_EFFECT_MS, allInStyleOf, allInShow } = require("../game/allInFx");
const { TableManager } = require("../game/multi/tableManager");
const { TableEngine } = require("../game/multi/tableEngine");
const { TABLE_TIMING } = require("../game/multi/tableConfig");
const { RoomManager } = require("../game/roomManager");
const { GameEngine } = require("../game/gameEngine");
const { GAME_MODE } = require("../game/gameModes");
const { SKILL_MODE } = require("../game/skillModes");
const { setPlayerLoadout } = require("../game/skills/skillEngine");
const { createAppServer } = require("../server/server");
const { createDeck } = require("../utils/deck");
const eventBus = require("../utils/eventBus");
const logger = require("../utils/logger");

/** An io that records what each socket gets, and knows which style each socket told. */
function makeIo(styles = {}) {
  const sent = [];
  return {
    sent,
    sockets: { sockets: new Map(Object.entries(styles).map(([id, allInStyle]) => [id, { data: { allInStyle } }])) },
    to: (target) => ({ emit: (event, payload) => sent.push({ target, event, payload: JSON.parse(JSON.stringify(payload)) }) }),
  };
}

describe("ALL IN 特效：谁、多大、哪一款", () => {
  test("超过 500 才播，正好 500 不播", () => {
    const io = makeIo({ s1: "ink" });
    expect(ALL_IN_FX_OVER).toBe(500);
    expect(allInShow(io, { socketId: "s1" }, 500)).toBeNull();
    expect(allInShow(io, { socketId: "s1" }, 501)).toBe("ink");
    expect(allInShow(io, { socketId: "s1" }, undefined)).toBeNull();
  });

  test("用本人告诉服务器的款式；没有说过的人随机拿一款，之后不变", () => {
    const io = makeIo({ s1: "vault", s2: "nonsense" });
    const known = { socketId: "s1" };
    expect(allInStyleOf(io, known)).toBe("vault");
    // The connection drops: the seat still knows.
    known.socketId = null;
    expect(allInStyleOf(io, known)).toBe("vault");
    [{ socketId: null }, { socketId: "s2" }].forEach((player) => {
      const first = allInStyleOf(io, player);
      expect(ALL_IN_STYLES).toContain(first);
      for (let i = 0; i < 20; i += 1) expect(allInStyleOf(io, player)).toBe(first);
    });
  });
});

describe("ALL IN 特效：双人", () => {
  const ctxs = [];
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    ctxs.splice(0).forEach(({ engine, room }) => engine.clearActionTimer(room));
    jest.useRealTimers();
  });

  function duel({ chips = [1000, 1000], styles = { s1: "eclipse", s2: "shatter" }, skills = false } = {}) {
    const io = makeIo(styles);
    const roomManager = new RoomManager({ logger, eventBus });
    const engine = new GameEngine({ io, roomManager, logger, eventBus, deckFactory: createDeck });
    const room = roomManager.createRoom(null, GAME_MODE.STANDARD, skills ? SKILL_MODE.ABYSS : SKILL_MODE.OFF);
    const [a, b] = ["s1", "s2"].map((socketId, i) => roomManager.joinRoom({ roomId: room.roomId, playerName: socketId, playerId: `P${i}`, socketId }).player);
    if (skills) {
      setPlayerLoadout(a, ["RECYCLE", "DEEP_BREATH"]);
      setPlayerLoadout(b, ["DISGUISE", "RECYCLE"]);
    }
    [a.chips, b.chips] = chips;
    engine.startHand(room);
    const ctx = { io, engine, room, a, b, actions: () => io.sent.filter(({ event }) => event === "action_made") };
    ctxs.push(ctx);
    return ctx;
  }

  test("两个人看到同一款，是全押的那个人选的；跟注全押的人播自己的", () => {
    const { engine, room, actions } = duel();
    const first = room.currentPlayerIndex, styles = ["eclipse", "shatter"];
    expect(engine.handlePlayerAction(room, first, "allin").ok).toBe(true);
    expect(actions().map(({ payload }) => payload.allInFx)).toEqual([styles[first], styles[first]]);
    expect(engine.handlePlayerAction(room, 1 - first, "call").ok).toBe(true);
    expect(actions().slice(2).map(({ payload }) => payload.allInFx)).toEqual([styles[1 - first], styles[1 - first]]);
    for (const viewer of room.players) {
      expect(engine.getRoomSnapshot(room, viewer)).toMatchObject({ allInMusic: styles[1 - first], allInMusicSeq: 2 });
    }
  });

  test("按实际押进去的数算：对手只有 300 时，再多筹码全押也不播，也不多等", () => {
    const { engine, room, actions } = duel({ chips: [1700, 300] });
    const big = 0;
    if (room.currentPlayerIndex !== big) engine.handlePlayerAction(room, room.currentPlayerIndex, "call");
    expect(engine.handlePlayerAction(room, big, "allin").ok).toBe(true);
    actions().forEach(({ payload }) => expect(payload).not.toHaveProperty("allInFx"));
    expect(room.allInPresentationEndsAt).toBe(0);
  });

  test("伪装让人看不到筹码时，那个人收不到特效，也就猜不到大小", () => {
    const { engine, room, a, b, actions } = duel({ skills: true });
    b.skillRuntime.disguiseActive = true;
    if (room.players[room.currentPlayerIndex] !== a) engine.handlePlayerAction(room, room.currentPlayerIndex, "call");
    expect(engine.handlePlayerAction(room, room.players.indexOf(a), "allin").ok).toBe(true);
    const got = Object.fromEntries(actions().slice(-2).map(({ target, payload }) => [target, payload]));
    expect(got.s1).toMatchObject({ amount: null });
    expect(got.s1).not.toHaveProperty("allInFx");
    expect(got.s1).not.toHaveProperty("allInMusicSeq");
    expect(got.s2.allInFx).toBe("eclipse");
    expect(engine.getRoomSnapshot(room, a)).not.toHaveProperty("allInMusic");
    expect(engine.getRoomSnapshot(room, b).allInMusic).toBe("eclipse");
    b.skillRuntime.disguiseActive = false;
    expect(engine.getRoomSnapshot(room, a)).not.toHaveProperty("allInMusic");
  });

  test("机器人等特效播完才回应", () => {
    const { engine, room, b } = duel();
    b.isBot = true;
    b.socketId = null;
    if (room.currentPlayerIndex !== 0) engine.handlePlayerAction(room, 1, "call");
    expect(engine.handlePlayerAction(room, 0, "allin").ok).toBe(true);
    const answers = () => room.history.filter((entry) => entry.type === "action" && entry.playerId === b.playerId).length;
    const before = answers();
    jest.advanceTimersByTime(ALL_IN_EFFECT_MS - 1);
    expect(answers()).toBe(before);
    jest.advanceTimersByTime(1);
    expect(answers()).toBe(before + 1);
  });
});

describe("ALL IN 特效：多人", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function makeTable(chips) {
    const io = makeIo({ s0: "ink", s1: "vault", s2: "royal" });
    const tables = new TableManager({ logger });
    const engine = new TableEngine({ io, tables, logger, random: () => 0 });
    const table = tables.createTable({ gameMode: "standard", maxSeats: 6 });
    [0, 1, 2].forEach((i) => tables.addHuman(table, { name: `H${i}`, playerId: `H${i}`, socketId: `s${i}` }));
    engine.start(table, "H0");
    jest.advanceTimersByTime(TABLE_TIMING.DEAL_MS);
    if (chips) table.seats.forEach((seat, i) => { seat.chips = chips[i]; });
    const play = (action, amount) => {
      const { index } = table.turn;
      expect(engine.handleAction(table, table.seats[index], { action, amount, turnId: table.turn.id })).toMatchObject({ ok: true });
      return index;
    };
    const events = (type) => io.sent.filter(({ event, payload }) => event === "table:state" && payload.event?.type === type);
    return { table, engine, play, events };
  }

  test("有人全押的当下，全桌都收到他选的那一款；摊开手牌时不再播", () => {
    const { play, events } = makeTable();
    const styles = ["ink", "vault", "royal"];
    const first = play("allin");
    expect(events("action").map(({ target, payload }) => [target, payload.event.allInFx])).toEqual([0, 1, 2].map((i) => [`s${i}`, styles[first]]));
    const second = play("allin");
    expect(events("action").slice(-3).map(({ payload }) => payload.event.allInFx)).toEqual(Array(3).fill(styles[second]));
    play("fold");
    expect(events("action").slice(-3).every(({ payload }) => !("allInFx" in payload.event))).toBe(true);
    expect(events("runout").length).toBe(3);
    events("runout").forEach(({ payload }) => expect(payload).toMatchObject({ allInMusic: styles[second], allInMusicSeq: 2 }));
    events("runout").forEach(({ payload }) => expect(payload.event).toEqual({ type: "runout" }));
  });

  test("不到 500 的全押不播，后面的牌也不多等", () => {
    const { table, play, events } = makeTable([450, 450, 450]);
    play("allin");
    play("allin");
    play("call"); // the big blind covers both
    events("action").forEach(({ payload }) => expect(payload.event).not.toHaveProperty("allInFx"));
    expect(table.board).toHaveLength(0);
    jest.advanceTimersByTime(TABLE_TIMING.RUNOUT_START_MS);
    expect(table.board).toHaveLength(3);
  });

  test("特效播完、看过手牌之后才发公共牌", () => {
    const { table, play } = makeTable();
    play("allin");
    play("allin");
    play("allin");
    jest.advanceTimersByTime(ALL_IN_EFFECT_MS + TABLE_TIMING.RUNOUT_START_MS - 1);
    expect(table.board).toHaveLength(0);
    jest.advanceTimersByTime(1);
    expect(table.board).toHaveLength(3);
  });
});

describe("ALL IN 特效：联机", () => {
  test("页面说出自己的款式，之后改了也算；乱填的不算", async () => {
    const app = createAppServer({ matchmakingAutoStart: false });
    await new Promise((resolve) => app.httpServer.listen(0, resolve));
    const client = new Client(`http://127.0.0.1:${app.httpServer.address().port}`, { transports: ["websocket"], forceNew: true });
    try {
      await new Promise((resolve) => client.once("connect", resolve));
      const player = { socketId: client.id };
      const tell = async (style) => {
        client.emit("all_in_style", { style });
        await new Promise((resolve) => client.emit("table:back", {}, resolve)); // any answer: the line is in order
        return allInStyleOf(app.io, player);
      };
      expect(await tell("shatter")).toBe("shatter");
      expect(await tell("eclipse")).toBe("eclipse");
      expect(await tell("<b>")).toBe("eclipse");
      expect(await tell({ a: 1 })).toBe("eclipse");
    } finally {
      client.close();
      app.matchmaking.queue.stop();
      app.io.close();
      await new Promise((resolve) => app.httpServer.close(resolve));
    }
  });
});

describe("ALL IN 特效：WebGL 场景", () => {
  const nothing = () => {};
  // Enough of a 2D canvas to letter a word without a browser.
  const context2d = () => new Proxy({ canvas: {}, getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).map((_v, i) => (Math.floor(i / 4) % w > w / 3 && Math.floor(i / 4) % w < w / 2 ? 255 : 0)) }), measureText: (text) => ({ width: text.length * 90, actualBoundingBoxAscent: 140 }) }, {
    get: (target, key) => (key in target ? target[key] : nothing),
    set: () => true,
  });
  let engine, show;
  beforeAll(() => {
    engine = require("../public/skill-fx-engine");
    show = require("../public/allin-fx");
    global.document = { createElement: () => ({ getContext: context2d }) };
    global.Path2D = class {};
  });
  afterAll(() => { delete global.document; delete global.Path2D; });

  function run(style, width, height) {
    const quads = new Set();
    const finite = (what, value) => [value].flat().forEach((v) => { if (typeof v === "number" && !Number.isFinite(v)) throw new Error(`${what} is ${v}`); });
    const check = (name, o) => ["x", "y", "w", "h", "rot", "alpha", "a", "b", "c", "d"].forEach((key) => finite(`${name}.${key}`, o[key]));
    const renderer = {
      cssW: width, cssH: height, scale: 1, gl: { deleteBuffer: nothing, deleteVertexArray: nothing },
      quad: (name, o) => { quads.add(name); check(name, o); },
      particles: (system, o, seconds) => finite("particles", [seconds, o.alpha ?? 1]),
      createParticles: (data) => { finite("particle data", [...data]); return {}; },
      field: (_key, w, h, build) => {
        finite("field", [w, h]);
        const values = build();
        expect(values).toHaveLength(w * h);
        finite("field data", [...values]);
        return {};
      },
      // Paint for real, into nothing.
      texture: (_key, w, h, paint) => { finite("texture", [w, h]); paint(context2d(), w, h); return {}; },
    };
    const fx = new engine.SceneContext({ stage: { renderer, board: () => ({}), boardShake: [0, 0] }, env: {}, seed: 0.37 });
    const draw = show.SCENES[style](fx);
    for (let t = 0; t <= ALL_IN_EFFECT_MS; t += 20) {
      fx.t = t;
      fx.shakeXY = [0, 0];
      draw(t, fx);
      finite(`${style} shake`, fx.shakeXY);
    }
    fx.dispose();
    return quads;
  }

  test("八款都有场景", () => {
    expect(Object.keys(show.SCENES)).toEqual([...ALL_IN_STYLES]);
  });

  test.each([...ALL_IN_STYLES])("%s 从头到尾没有无效数值，用到的材质都会预先编译", (style) => {
    [[1440, 900], [1920, 1080], [390, 844], [320, 568], [844, 390]].forEach(([width, height]) => {
      run(style, width, height).forEach((name) => expect(show.programs(style)).toContain(`quad:${name}`));
    });
  });
});
