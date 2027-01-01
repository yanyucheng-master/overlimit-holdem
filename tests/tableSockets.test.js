const { io: Client } = require("socket.io-client");
const { createAppServer } = require("../server/server");
const { AiService } = require("../game/ai/aiService");
const { readAiConfig } = require("../game/ai/config");
const logger = require("../utils/logger");

const FAST = { ACTION_MS: 4000, BOT_THINK_MS: 5, SKIP_STEP_MS: 2, DEAL_MS: 5, STREET_MS: 5, ALL_IN_FX_MS: 5, RUNOUT_START_MS: 5, RUNOUT_STREET_MS: 5, FOLD_RESULT_MS: 5, SHOWDOWN_RESULT_MS: 5, SKIP_RESULT_MS: 2 };

describe("多人牌桌的联机流程", () => {
  let app;
  let url;
  const clients = [];
  const ai = new AiService({
    logger,
    config: readAiConfig({ GAME_AI_API_KEY: "sk-test", GAME_AI_SPEECH: "on" }),
    fetchImpl: async (_url, { body }) => {
      const naming = JSON.parse(body).messages.length === 1;
      const content = naming ? '{"players":[{"name":"夜鸦","style":"tricky","voice":"点到为止"}]}' : '{"action":"call","say":"跟。"}';
      return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
    },
  });

  beforeAll(async () => {
    app = createAppServer({ matchmakingAutoStart: false, tableTiming: FAST, ai });
    await new Promise((resolve) => app.httpServer.listen(0, resolve));
    url = `http://127.0.0.1:${app.httpServer.address().port}`;
  });
  afterEach(() => { clients.splice(0).forEach((client) => client.close()); });
  afterAll(async () => {
    [...app.tables.tables.values()].forEach((table) => app.tables.destroy(table));
    app.matchmaking.queue.stop();
    app.io.close();
    await new Promise((resolve) => app.httpServer.close(resolve));
  });

  async function connect(playerId) {
    const client = new Client(url, { transports: ["websocket"], forceNew: true });
    clients.push(client);
    client.playerId = playerId;
    client.on("table:state", (state) => { client.state = state; });
    await new Promise((resolve) => client.once("connect", resolve));
    client.ask = (event, payload = {}) => client.timeout(2000).emitWithAck(event, { playerName: playerId, playerId, ...payload });
    return client;
  }
  const until = async (check, what = "condition") => {
    for (let i = 0; i < 400; i += 1) {
      if (check()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`timed out waiting for ${what}`);
  };

  test("建桌、用房间号加入、密码、加机器人和 AI、开局", async () => {
    const [host, guest] = [await connect("HOST"), await connect("GUEST")];
    const made = await host.ask("table:create", { maxSeats: 4, gameMode: "standard", password: "88" });
    expect(made).toMatchObject({ ok: true, roomId: expect.stringMatching(/^[A-Z2-9]{6}$/), token: expect.any(String) });
    expect(await guest.ask("table:join", { roomId: "ZZZZZZ" })).toEqual({ ok: false, error: "no_table" });
    expect(await guest.ask("table:join", { roomId: made.roomId })).toEqual({ ok: false, error: "password" });
    expect(await guest.ask("table:join", { roomId: made.roomId, password: "77" })).toEqual({ ok: false, error: "wrong_password" });
    expect(await guest.ask("table:join", { roomId: made.roomId.toLowerCase(), password: "88" })).toMatchObject({ ok: true });
    expect(await guest.ask("table:start")).toEqual({ ok: false, error: "not_host" });
    expect(await guest.ask("table:add", { kind: "bot" })).toEqual({ ok: false, error: "not_host" });
    expect(await host.ask("table:start")).toEqual({ ok: false, error: "need_players" });
    expect(await host.ask("table:add", { kind: "bot" })).toEqual({ ok: true });
    expect(await host.ask("table:add", { kind: "ai", model: "grok" })).toEqual({ ok: false, error: "ai_off" });
    expect(await host.ask("table:add", { kind: "ai" })).toEqual({ ok: false, error: "ai_off" });
    expect(await host.ask("table:add", { kind: "ai", model: "deepseek" })).toEqual({ ok: true });
    expect(await host.ask("table:add", { kind: "bot" })).toEqual({ ok: false, error: "full" });
    await until(() => guest.state?.seats.length === 4, "four seats");
    expect(guest.state.seats.map((seat) => seat.kind)).toEqual(["human", "human", "bot", "ai"]);
    expect(guest.state).toMatchObject({ aiModels: [{ id: "deepseek", name: "DeepSeek V4.1 Flash" }], hasPassword: true, hostId: "HOST", you: 1 });
    await until(() => guest.state.seats[3].name === "夜鸦", "the nickname");
    expect(guest.state.seats[3]).toMatchObject({ naming: false, model: { id: "deepseek", name: "DeepSeek V4.1 Flash" } });
    expect(JSON.stringify(guest.state)).not.toMatch(/点到为止|sk-test/);
    expect(await host.ask("table:remove", { playerId: "GUEST" })).toEqual({ ok: false, error: "bad_request" });
    expect(guest.state.openHands).toBe(true);
    expect(await guest.ask("table:open-hands", { on: false })).toEqual({ ok: false, error: "not_host" });
    expect(await host.ask("table:open-hands", { on: "no" })).toEqual({ ok: false, error: "bad_request" });
    expect(await host.ask("table:open-hands", { on: false })).toEqual({ ok: true });
    await until(() => guest.state.openHands === false, "the switch");

    const lines = [];
    guest.on("table:say", (line) => lines.push(line));
    expect(await host.ask("table:start")).toEqual({ ok: true });
    await until(() => [host, guest].some((client) => client.state.turn?.legal), "a human turn");
    expect(await host.ask("table:open-hands", { on: true })).toEqual({ ok: false, error: "started" });
    expect(await host.ask("table:skip", { on: true })).toEqual({ ok: false, error: "illegal" });
    const late = await connect("LATE");
    expect(await late.ask("table:join", { roomId: made.roomId, password: "88" })).toEqual({ ok: false, error: "started" });

    // Both humans keep checking or calling until the AI has spoken.
    const autoplay = (client) => client.on("table:state", (state) => {
      if (!state.turn?.legal) return;
      const { actions } = state.turn.legal;
      client.emit("table:action", { action: actions.includes("check") ? "check" : "call", turnId: state.turn.id }, () => {});
    });
    [host, guest].forEach((client) => {
      autoplay(client);
      client.listeners("table:state").at(-1)(client.state);
    });
    await until(() => lines.length > 0, "an AI line");
    expect(lines[0]).toMatchObject({ roomId: made.roomId, text: "跟。" });
  }, 15000);

  test("刷新页面凭令牌回到座位；没有令牌的人冒充不了；旧页面收到通知", async () => {
    const host = await connect("OWNER");
    const { roomId, token } = await host.ask("table:create", { maxSeats: 3, practice: true });
    await until(() => host.state?.handNo >= 1, "the first hand");
    const thief = await connect("OWNER");
    expect(await thief.ask("table:join", { roomId })).toEqual({ ok: false, error: "reconnect" });
    expect(await thief.ask("table:join", { roomId, reconnectToken: "nope", resume: true })).toEqual({ ok: false, error: "reconnect" });
    const closed = new Promise((resolve) => host.once("table:closed", resolve));
    const back = await connect("OWNER");
    expect(await back.ask("table:join", { roomId, reconnectToken: token, resume: true })).toMatchObject({ ok: true, playerId: "OWNER" });
    expect(await closed).toEqual({ roomId, reason: "replaced" });
    await until(() => back.state?.you === 0, "the seat");
    const seat = app.tables.get(roomId).seats[0];
    host.close();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(seat.socketId).toBe(back.id);
  });

  test("对局中离开后，关掉页面的同一台设备凭记下的座位回来；别人拿不走在用的座位", async () => {
    const [host, guest] = [await connect("BOSS"), await connect("AWAY")];
    const made = await host.ask("table:create", { maxSeats: 3, password: "88" });
    const { roomId } = made;
    const joined = await guest.ask("table:join", { roomId, password: "88" });
    await host.ask("table:add", { kind: "bot" });
    expect(await host.ask("table:start")).toEqual({ ok: true });
    const seats = [{ playerId: joined.playerId, token: joined.token }];
    const seat = app.tables.get(roomId).seats[1];

    // Somebody else on the same device while the seat is in use: refused, and the seat stays put.
    const second = await connect("SECOND");
    expect(await second.ask("table:join", { roomId, seats })).toEqual({ ok: false, error: "seat_busy" });
    expect(seat.socketId).toBe(guest.id);

    await guest.ask("table:leave", { via: "dialog" });
    expect(seat).toMatchObject({ left: true, kind: "bot" });
    expect(await second.ask("table:join", { roomId, password: "88", seats: [{ playerId: joined.playerId, token: "nope" }] }))
      .toEqual({ ok: false, error: "started" });
    expect(await second.ask("table:join", { roomId, password: "88", seats: "junk" })).toEqual({ ok: false, error: "started" });
    // The same page, which forgot its token, cannot take the seat on its id alone.
    expect(await guest.ask("table:join", { roomId })).toEqual({ ok: false, error: "reconnect" });

    // The page was closed and opened again: a new player id, no password, only the kept seat.
    const fresh = await connect("NEWPAGE");
    expect(await fresh.ask("table:join", { roomId, seats })).toMatchObject({ ok: true, playerId: "AWAY", token: joined.token });
    await until(() => fresh.state?.you === 1, "the old seat");
    expect(seat).toMatchObject({ left: false, kind: "human", takenOver: false, socketId: fresh.id });
    expect(fresh.state.seats[1].cards.length).toBeGreaterThanOrEqual(0);
  });

  test("技能是房主的开关，默认关；开了以后先抽技能再发牌", async () => {
    const [host, guest] = [await connect("HOST"), await connect("GUEST")];
    const made = await host.ask("table:create", { maxSeats: 3 });
    await guest.ask("table:join", { roomId: made.roomId });
    await until(() => guest.state?.seats.length === 2, "two seats");
    expect(guest.state.skillsOn).toBe(false);
    expect(await guest.ask("table:skills", { on: true })).toEqual({ ok: false, error: "not_host" });
    expect(await host.ask("table:skills", { on: 1 })).toEqual({ ok: false, error: "bad_request" });
    expect(await host.ask("table:skill", { skill: "DEFENSE" })).toEqual({ ok: false, error: "illegal" });
    expect(await host.ask("table:skills", { on: true })).toEqual({ ok: true });
    await until(() => guest.state.skillsOn === true, "the switch");
    await host.ask("table:add", { kind: "bot" });
    expect(await host.ask("table:start")).toEqual({ ok: true });
    await until(() => host.state?.phase === "draft" && guest.state?.phase === "draft", "the draft");
    expect(host.state.draft.offer).toHaveLength(3);
    expect(await host.ask("table:pick", { at: "0" })).toEqual({ ok: false, error: "illegal" });
    expect(await host.ask("table:pick", { at: 2 })).toEqual({ ok: true });
    expect(await host.ask("table:pick", { at: 1 })).toEqual({ ok: false, error: "not_turn" });
    expect(await guest.ask("table:pick", { at: 0 })).toEqual({ ok: true });
    await until(() => host.state.phase === "pre_flop", "the first hand");
    expect(host.state.magic.skills).toHaveLength(1);
    expect(host.state.magic).toMatchObject({ sealed: false, cap: 0 });
    expect(host.state.seats.every((seat) => seat.magic.skills.length === 1)).toBe(true);
    expect(await host.ask("table:skill", { skill: "NOPE" })).toEqual({ ok: false, error: "skill_none" });
  });

  test("同一个人只能在一处：进 1v1 会离开多人桌，进多人桌会离开 1v1 和匹配队列", async () => {
    const player = await connect("SOLO");
    const { roomId } = await player.ask("table:create", { maxSeats: 3 });
    const joined = new Promise((resolve) => player.once("room_joined", resolve));
    player.emit("create_room", { playerName: "SOLO", playerId: "SOLO", gameMode: "standard", skillMode: "off" });
    const room = await joined;
    expect(app.tables.get(roomId)).toBeNull();
    expect(app.roomManager.getRoom(room.roomId)).toBeDefined();

    await player.ask("table:create", { maxSeats: 3 });
    expect(app.roomManager.getRoom(room.roomId)).toBeUndefined();

    const queued = new Promise((resolve) => player.once("match:queued", resolve));
    player.emit("match:queue", { playerName: "SOLO", playerId: "SOLO", gameMode: "standard", skillMode: "off" });
    await queued;
    expect(app.matchmaking.queue.isQueued("SOLO")).toBe(true);
    await player.ask("table:create", { maxSeats: 3 });
    expect(app.matchmaking.queue.isQueued("SOLO")).toBe(false);
  });

  test("在原来的加入框里输入多人桌房间号，会得到多人桌的提示码", async () => {
    const [host, guest] = [await connect("H2"), await connect("G2")];
    const { roomId } = await host.ask("table:create", { maxSeats: 3 });
    const error = new Promise((resolve) => guest.once("join_error", resolve));
    guest.emit("join_room", { roomId, playerName: "G2", playerId: "G2" });
    expect(await error).toMatchObject({ code: "MULTI_TABLE", roomId });
  });

  test("畸形请求不会让服务器出错", async () => {
    const client = await connect("BAD");
    for (const payload of [null, 7, [], { maxSeats: "x" }, { maxSeats: 99 }, { maxSeats: 3.5 }, { maxSeats: 3, gameMode: "??" }]) {
      expect(await client.timeout(2000).emitWithAck("table:create", payload)).toEqual({ ok: false, error: "bad_request" });
    }
    client.emit("table:action");
    client.emit("table:action", { action: "constructor" });
    expect(await client.ask("table:action", { action: "constructor" })).toEqual({ ok: false, error: "no_table" });
    const { roomId } = await client.ask("table:create", { maxSeats: 3, practice: true });
    expect(await client.ask("table:action", { action: "constructor" })).toEqual({ ok: false, error: "illegal" });
    expect(app.tables.get(roomId)).not.toBeNull();
  });

  test("1v1 好友房可以邀请 AI，AI 会行动并说话；技能房也可以", async () => {
    const host = await connect("DUEL");
    const joined = new Promise((resolve) => host.once("room_joined", resolve));
    host.emit("create_room", { playerName: "DUEL", playerId: "DUEL", gameMode: "standard", skillMode: "off" });
    expect(await joined).toMatchObject({ aiModels: [{ id: "deepseek" }] });
    const spoke = new Promise((resolve) => host.once("bot_say", resolve));
    host.on("player_turn", (turn) => {
      if (turn.playerId !== "DUEL") return;
      host.emit("player_action", { action: turn.validActions.includes("check") ? "check" : "call", handId: turn.handId, turnId: turn.turnId });
    });
    host.on("room_state", (state) => { host.room = state; });
    host.emit("room:invite_ai", { model: "deepseek" });
    expect(await spoke).toMatchObject({ text: "跟。" });
    expect(host.room.players[1]).toMatchObject({ isBot: true, name: "夜鸦", aiModel: { name: "DeepSeek V4.1 Flash" } });

    const skills = new Promise((resolve) => host.once("room_joined", resolve));
    host.emit("create_room", { playerName: "DUEL", playerId: "DUEL", gameMode: "standard", skillMode: "abyss" });
    await skills;
    host.emit("skill:loadout:set", { skillIds: ["DEEP_BREATH"] });
    const again = new Promise((resolve) => host.once("bot_say", resolve));
    host.emit("room:invite_ai", { model: "deepseek" });
    await again;
    expect(host.room).toMatchObject({ skillMode: "abyss", handNo: expect.any(Number) });
    expect(host.room.players[1].skills).toMatchObject({ loadoutConfirmed: true, buildHidden: true });
    const refused = new Promise((resolve) => host.once("action_error", resolve));
    host.emit("room:invite_ai", { model: "deepseek" });
    expect(await refused).toEqual({ message: "现在不能邀请 AI" });
  }, 15000);
});
