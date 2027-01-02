const { io: Client } = require("socket.io-client");
const { createAppServer } = require("../server/server");
const { AiService } = require("../game/ai/aiService");
const { readAiConfig } = require("../game/ai/config");
const logger = require("../utils/logger");

const FAST = { ACTION_MS: 4000, BOT_THINK_MS: 5, SKIP_STEP_MS: 2, DEAL_MS: 5, STREET_MS: 5, ALL_IN_FX_MS: 5, RUNOUT_START_MS: 5, RUNOUT_STREET_MS: 5, FOLD_RESULT_MS: 40, SHOWDOWN_RESULT_MS: 40, SKIP_RESULT_MS: 2, DRAFT_MS: 3000, DRAFT_END_MS: 5, SKILL_LINE_MS: 5, RECONNECT_TTL_MS: 400, WAITING_RECONNECT_TTL_MS: 400 };

describe("旁观席", () => {
  let app;
  let url;
  let asked = 0;
  const clients = [];
  const ai = new AiService({
    logger,
    config: readAiConfig({ GAME_AI_API_KEY: "sk-test" }),
    fetchImpl: async (_url, { body }) => {
      const naming = JSON.parse(body).messages.length === 1;
      if (!naming) asked += 1;
      const content = naming ? '{"players":[{"name":"夜鸦","style":"tricky","voice":"-"}]}' : '{"action":"call"}';
      return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
    },
  });

  beforeAll(async () => {
    app = createAppServer({ matchmakingAutoStart: false, tableTiming: FAST, ai, galleryTtl: { waiting: 400, playing: 5000 } });
    await new Promise((resolve) => app.httpServer.listen(0, resolve));
    url = `http://127.0.0.1:${app.httpServer.address().port}`;
  });
  afterEach(() => { clients.splice(0).forEach((client) => client.close()); });
  afterAll(async () => {
    [...app.tables.tables.values()].forEach((table) => app.tables.destroy(table));
    [...app.roomManager.rooms.keys()].forEach((id) => app.roomManager.destroyRoom(id));
    app.matchmaking.queue.stop();
    app.io.close();
    await new Promise((resolve) => app.httpServer.close(resolve));
  });

  async function connect(playerId) {
    const client = new Client(url, { transports: ["websocket"], forceNew: true });
    clients.push(client);
    Object.assign(client, { playerId, heard: [], lines: [], closed: null });
    client.onAny((event, payload) => {
      client.heard.push([event, payload]);
      if (event === "table:state") client.state = payload;
      if (event === "table:chat") client.lines.push(payload.line);
      if (event === "table:closed") client.closed = payload.reason;
      if (event === "room_joined") client.room = payload;
      if (event === "room_state") client.roomState = payload;
      if (event === "player_turn") client.turn = payload;
    });
    await new Promise((resolve) => client.once("connect", resolve));
    client.ask = (event, payload = {}) => client.timeout(2000).emitWithAck(event, { playerName: playerId, playerId, ...payload });
    return client;
  }
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (check, what = "condition", limit = 3000) => {
    for (let waited = 0; waited < limit; waited += 5) {
      if (check()) return;
      await pause(5);
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  const said = (client) => client.lines.filter((line) => line.kind === "say").map((line) => line.text);
  /** Every card code in anything this page was ever sent, by the name of the message. */
  const sentCards = (client) => JSON.stringify(client.heard.filter(([event]) => event !== "table:decks"));

  /** Host and guest play a three-seat table with a bot; both people are on turn for seconds, so it stands still. */
  async function openTable(extra = {}) {
    const [host, guest] = [await connect("HOST"), await connect("GUEST")];
    const { roomId } = await host.ask("table:create", { maxSeats: 3, gameMode: "standard", ...extra });
    await guest.ask("table:join", { roomId });
    await host.ask("table:add", { kind: "bot" });
    return { host, guest, roomId, table: app.tables.get(roomId) };
  }

  describe("多人牌桌", () => {
    test("最多三人，重名身份、关闭和密码都会被拒", async () => {
      const { host, roomId, table } = await openTable({ password: "88" }).catch(() => ({})) || {};
      expect(table).toBeTruthy();
      const watchers = [];
      for (const id of ["W1", "W2", "W3", "W4"]) watchers.push(await connect(id));
      expect(await watchers[0].ask("table:join", { roomId, watch: true })).toEqual({ ok: false, error: "password" });
      for (const one of watchers.slice(0, 3)) expect(await one.ask("table:join", { roomId, watch: true, password: "88" })).toMatchObject({ ok: true, watching: true });
      expect(await watchers[3].ask("table:join", { roomId, watch: true, password: "88" })).toEqual({ ok: false, error: "watch_full" });
      const twin = await connect("HOST");
      expect(await twin.ask("table:join", { roomId, watch: true, password: "88" })).toEqual({ ok: false, error: "watch_player" });
      await until(() => host.state.gallery.watchers.length === 3, "three spectators");
      expect(host.state.gallery.watchers.map((watcher) => watcher.name)).toEqual(["W1", "W2", "W3"]);
      expect(JSON.stringify(host.state.gallery)).not.toMatch(/token/);

      expect(await watchers[0].ask("table:watch-open", { on: false })).toEqual({ ok: false, error: "not_host" });
      expect(await host.ask("table:remove", { playerId: "W2" })).toEqual({ ok: true });
      await until(() => watchers[1].closed === "watch_removed", "the one who was sent away");
      expect(await host.ask("table:watch-open", { on: false })).toEqual({ ok: true });
      await until(() => watchers[0].closed === "watch_removed", "the seats to be cleared");
      expect(host.state.gallery).toMatchObject({ open: false, watchers: [] });
      expect(await watchers[3].ask("table:join", { roomId, watch: true, password: "88" })).toEqual({ ok: false, error: "watch_off" });
    });

    test("看到所有手牌；打牌的人收不到手牌、聊天和技能播报", async () => {
      const { host, guest, roomId, table } = await openTable({ skillsOn: true });
      const watcher = await connect("W1");
      await watcher.ask("table:join", { roomId, watch: true });
      expect(await watcher.ask("table:open-hands", { on: false })).toEqual({ ok: false, error: "not_host" });
      await host.ask("table:open-hands", { on: false }); // a rule about players who are out, not about these seats
      await host.ask("table:start");
      await until(() => host.state.draft?.offer && guest.state.draft?.offer, "the draft");
      expect(watcher.state.draft.offer).toBeNull();
      await host.ask("table:pick", { at: 0 });
      await guest.ask("table:pick", { at: 0 });
      await until(() => [host, guest].some((one) => one.state.turn?.legal), "a turn");
      await until(() => watcher.state.turn, "the spectator's view");

      expect(watcher.state).toMatchObject({ you: -1, watching: true, chat: true });
      expect(watcher.state.seats.map((seat) => seat.cards.length)).toEqual([2, 2, 2]);
      expect(watcher.state.seats.map((seat) => seat.magic.skills.map((held) => held.id))).toEqual(table.seats.map((seat) => seat.skills.map((held) => held.id)));
      expect(watcher.state.seats.every((seat) => seat.hint && seat.magic.held)).toBe(true);
      expect(watcher.lines.filter((line) => line.kind === "pick")).toHaveLength(3);

      // A secret skill, used by whoever is on turn.
      const user = [host, guest].find((one) => one.state.turn?.legal);
      const seat = table.seats[user.state.you];
      const other = user === host ? guest : host;
      seat.skills = [{ id: "RESTART", ready: 1 }];
      const before = other.heard.length;
      expect(await user.ask("table:skill", { skill: "RESTART" })).toEqual({ ok: true });
      const report = () => watcher.lines.find((line) => line.kind === "skill" && line.skill === "RESTART" && line.seat === user.state.you); // somebody may have drafted it as well
      await until(report, "the report");
      expect(report()).toMatchObject({ status: "SUCCESS", to: seat.cards.map((card) => card.code) });
      await until(() => watcher.state.seats[user.state.you].cards[0].code === seat.cards[0].code, "the new cards");
      expect(other.heard.slice(before)).toEqual([]);

      expect(await watcher.ask("table:chat", { text: "HOST 拿着一对 A" })).toEqual({ ok: true });
      await until(() => said(watcher).length === 1, "the line");
      expect(await host.ask("table:chat", { text: "你们在聊什么" })).toEqual({ ok: false, error: "illegal" });
      expect(await host.ask("table:chat-log")).toEqual({ ok: false, error: "illegal" });
      await pause(30);
      for (const player of [host, guest]) {
        expect(player.heard.filter(([event]) => event === "table:chat")).toEqual([]);
        expect(sentCards(player)).not.toMatch(/一对 A/);
        const own = player.state.you;
        player.heard.filter(([event]) => event === "table:state").forEach(([, state]) => state.seats.forEach((entry, index) => {
          if (index !== own) expect(entry).toMatchObject({ cards: [] });
          expect(entry.magic?.held).toBeUndefined();
          expect(entry.hint).toBeUndefined();
        }));
      }
      expect(await watcher.ask("table:action", { action: "fold", turnId: table.turn.id })).toEqual({ ok: false, error: "no_table" });
      expect(await watcher.ask("table:chat", { text: "x".repeat(121) })).toEqual({ ok: false, error: "bad_request" });
      expect(await watcher.ask("table:chat", { text: "  " })).toEqual({ ok: false, error: "bad_request" });
    });

    test("保密模式：旁观席和出局的人只收到全桌都知道的东西", async () => {
      const { host, guest, roomId, table } = await openTable({ skillsOn: true });
      const watcher = await connect("W1");
      await watcher.ask("table:join", { roomId, watch: true });
      expect(host.state.gallery.secret).toBe(false);
      expect(await watcher.ask("table:secret", { on: true })).toEqual({ ok: false, error: "not_host" });
      expect(await host.ask("table:secret", { on: "yes" })).toEqual({ ok: false, error: "bad_request" });
      expect(await host.ask("table:secret", { on: true })).toEqual({ ok: true });
      await until(() => watcher.state.gallery.secret && guest.state.gallery.secret, "everybody to be told");
      await host.ask("table:start");
      await until(() => host.state.draft?.offer && guest.state.draft?.offer, "the draft");
      table.seats[2].skills = []; // the bot sometimes acts first, and an open skill of its own would be told too
      await host.ask("table:pick", { at: 0 });
      await guest.ask("table:pick", { at: 0 });
      await until(() => [host, guest].some((one) => one.state.turn?.legal) && watcher.state.turn, "a turn");
      expect(await host.ask("table:secret", { on: false })).toEqual({ ok: false, error: "started" });

      const user = [host, guest].find((one) => one.state.turn?.legal);
      const at = user.state.you;
      const before = watcher.heard.length;
      Object.assign(table.seats[at], { skills: [{ id: "RESTART", ready: 1 }, { id: "BLOOD_BATTLE", ready: 1 }] });
      const old = table.seats[at].cards.map((card) => card.code);
      expect(await user.ask("table:skill", { skill: "RESTART" })).toEqual({ ok: true });
      await pause(30);
      expect(watcher.heard.slice(before)).toEqual([]); // not even that something happened
      expect(await user.ask("table:skill", { skill: "BLOOD_BATTLE" })).toEqual({ ok: true });
      await until(() => watcher.lines.some((line) => line.skill === "BLOOD_BATTLE"), "the open skill");
      expect(watcher.lines.map((line) => line.skill)).toEqual(["BLOOD_BATTLE"]);
      expect(watcher.state).toMatchObject({ watching: false, chat: true });
      expect(watcher.state.seats.map((seat) => [seat.cards.length, seat.hasCards, seat.hint])).toEqual(Array(3).fill([0, true, undefined]));
      // What everybody holds is no secret. That Restart was used is, until the hand is over.
      expect(watcher.state.seats[at].magic.marks).toEqual(["BLOOD_BATTLE"]);
      expect(watcher.state.seats[at].magic.skills.find((held) => held.id === "RESTART")?.left || 0).toBe(0);
      const hands = [...old, ...table.seats.flatMap((seat) => seat.cards.map((card) => card.code))];
      hands.forEach((code) => expect(sentCards(watcher)).not.toContain(`"${code}"`));
      expect((await watcher.ask("table:chat-log")).lines.filter((line) => line.kind !== "say").map((line) => line.skill)).toEqual(["BLOOD_BATTLE"]);

      // Folded hands stay secret after the showdown, and from players who are out, even with only a bot left.
      clearTimeout(table.timer);
      table.turn = null;
      table.seats.forEach((seat) => { seat.chips += seat.totalBet; seat.totalBet = 0; seat.streetBet = 0; });
      table.seats[2].chips += table.seats[0].chips + table.seats[1].chips - 100;
      Object.assign(table.seats[0], { chips: 100, kind: "bot", token: null, socketId: null });
      Object.assign(table.seats[1], { chips: 0, place: 3 });
      table.seats[0].left = true;
      table.draftedFor = table.handNo + 1;
      guest.heard.length = 0;
      app.tableEngine.beginHand(table);
      await until(() => guest.state.phase === "pre_flop" && guest.state.chat, "the chat for somebody who is out");
      expect(app.tableEngine.peopleLeft(table)).toBe(false);
      expect(guest.state.seats.map((seat) => seat.cards.length)).toEqual([0, 0, 0]);
      await until(() => table.phase === "game_over", "the end", 20000); // two bots play it out: three hands as a rule, now and then thirty
      const finals = [...watcher.heard, ...guest.heard].filter(([event, state]) => event === "table:state" && state.seats);
      finals.forEach(([, state]) => state.seats.forEach((seat) => {
        if (seat.cards.length) expect(state.revealed && seat.status !== "folded").toBe(true);
      }));
      await pause(30);
      expect(watcher.heard.filter(([event]) => event === "table:decks")).toEqual([]);
    }, 25000);

    test("还能回到座位的人不能换去旁观；出局且能看牌的人进得了聊天", async () => {
      const { host, guest, roomId, table } = await openTable();
      const watcher = await connect("W1");
      await watcher.ask("table:join", { roomId, watch: true });
      await host.ask("table:start");
      await until(() => guest.state?.phase === "pre_flop", "the match");
      const token = table.seats[1].token;
      await guest.ask("table:leave");
      const again = await connect("GUEST-2");
      // The device remembers its seat: it gets that one back, with its own cards only.
      const back = await again.ask("table:join", { roomId, watch: true, seats: [{ playerId: "GUEST", token }] });
      expect(back).toMatchObject({ ok: true, playerId: "GUEST" });
      expect(back.watching).toBeUndefined();
      await until(() => again.state?.you === 1, "the old seat");
      const twin = await connect("GUEST-3");
      expect(await twin.ask("table:join", { roomId, watch: true, seats: [{ playerId: "GUEST", token }] })).toEqual({ ok: false, error: "seat_busy" });

      // Put the guest out between two hands.
      clearTimeout(table.timer);
      table.turn = null;
      table.seats.forEach((seat) => { seat.chips += seat.totalBet; seat.totalBet = 0; seat.streetBet = 0; });
      table.seats[0].chips += table.seats[1].chips;
      Object.assign(table.seats[1], { chips: 0, place: 3 });
      app.tableEngine.beginHand(table);
      await until(() => again.state.chat === true, "the way into the chat");
      expect(await again.ask("table:chat", { text: "我出局了" })).toEqual({ ok: true });
      await until(() => said(watcher).includes("我出局了"), "the line");
      expect((await again.ask("table:chat-log")).lines.at(-1)).toMatchObject({ kind: "say", name: expect.any(String), text: "我出局了" });
      expect(said(host)).toEqual([]);

      // The host has closed the hands to players who are out: then the chat is closed to them as well.
      table.openHands = false;
      app.tableEngine.sendState(table);
      await until(() => again.state.chat === false, "the chat to close");
      expect(await again.ask("table:chat", { text: "还在吗" })).toEqual({ ok: false, error: "illegal" });
      await watcher.ask("table:chat", { text: "只有旁观席" });
      await until(() => said(watcher).includes("只有旁观席"), "the spectator's line");
      expect(said(again)).not.toContain("只有旁观席");
    });

    test("房主旁观：开全机器人局、快进、再来一场，离开就关桌", async () => {
      const host = await connect("HOST");
      const { roomId, watching } = await host.ask("table:create", { maxSeats: 3, gameMode: "standard", watch: true });
      expect(watching).toBe(true);
      const table = app.tables.get(roomId);
      expect(table).toMatchObject({ hostId: "HOST", seats: [] });
      expect(await host.ask("table:start")).toEqual({ ok: false, error: "need_players" });
      for (let i = 0; i < 3; i += 1) expect(await host.ask("table:add", { kind: "bot" })).toEqual({ ok: true });
      expect(await host.ask("table:place", { to: "play" })).toEqual({ ok: false, error: "full" });
      expect(await host.ask("table:start")).toEqual({ ok: true });
      await until(() => host.state.skip, "the skip button");
      expect(host.state.skip).toMatchObject({ votes: 0, needed: 1 });
      await host.ask("table:skip", { on: true });
      await until(() => host.state.phase === "game_over", "the end");
      expect(await host.ask("table:again")).toEqual({ ok: true });
      await until(() => host.state.phase === "waiting", "the waiting room");
      await host.ask("table:remove", { playerId: table.seats[0].playerId });
      expect(await host.ask("table:place", { to: "play" })).toMatchObject({ ok: true, watching: false });
      await until(() => host.state.you === 2, "a seat at the table");
      expect(await host.ask("table:place", { to: "watch" })).toMatchObject({ ok: true, watching: true });
      expect(table.hostId).toBe("HOST");
      await host.ask("table:leave");
      expect(app.tables.get(roomId)).toBeNull();
    });

    test("旁观者掉线能回来，逾时才让出席位；没人在看就暂停", async () => {
      const host = await connect("HOST");
      const { roomId, token } = await host.ask("table:create", { maxSeats: 3, gameMode: "standard", watch: true });
      for (let i = 0; i < 3; i += 1) await host.ask("table:add", { kind: "bot" });
      await host.ask("table:start");
      const table = app.tables.get(roomId);
      host.close();
      await until(() => table.paused, "the pause");
      const back = await connect("HOST");
      expect(await back.ask("table:join", { roomId, reconnectToken: token, resume: true })).toMatchObject({ ok: true, watching: true });
      await until(() => !table.paused && back.state?.phase !== "hand_end", "the next hand");
      back.close();
      await until(() => !app.tables.get(roomId), "the table to close");
    });
  });

  describe("1v1", () => {
    async function openDuel(extra = {}) {
      const host = await connect("HOST");
      host.emit("create_room", { playerName: "HOST", playerId: "HOST", gameMode: "standard", skillMode: "off", ...extra });
      await until(() => host.room, "the room");
      return { host, roomId: host.room.roomId, room: app.roomManager.getRoom(host.room.roomId) };
    }
    const joinDuel = async (id, roomId) => {
      const client = await connect(id);
      client.emit("join_room", { roomId, playerName: id, playerId: id });
      return client;
    };

    test("旁观者看到双方手牌，玩家看不到对方手牌和聊天", async () => {
      const { host, roomId, room } = await openDuel();
      const watcher = await connect("W1");
      expect(await watcher.ask("table:join", { roomId, watch: true })).toMatchObject({ ok: true, watching: true });
      await until(() => host.roomState?.gallery.watchers.length === 1, "the host to be told");
      const guest = await joinDuel("GUEST", roomId);
      await until(() => watcher.state?.seats.every((seat) => seat.cards.length === 2) && watcher.state.turn, "both hands");
      expect(watcher.state).toMatchObject({ duel: true, you: -1, phase: "pre_flop", hostId: "HOST", chat: true });
      expect(watcher.state.seats.map((seat) => seat.cards.map((card) => card.code))).toEqual(room.players.map((player) => player.cards.map((card) => card.code)));
      await watcher.ask("table:chat", { text: "GUEST 要输" });
      await until(() => said(watcher).length === 1, "the line");

      const [first, second] = room.currentPlayerIndex === 0 ? [host, guest] : [guest, host];
      const theirs = room.players[room.currentPlayerIndex].cards;
      first.emit("player_action", { action: "fold", handId: room.handId, turnId: room.turnId });
      await until(() => watcher.state.phase === "hand_end" && watcher.state.result, "the result");
      expect(watcher.state.result).toMatchObject({ reason: "fold", pot: 75 });
      expect(watcher.state.result.net.reduce((sum, net) => sum + net, 0)).toBe(0);
      expect(watcher.heard.some(([event, state]) => event === "table:state" && state.event?.type === "result")).toBe(true);
      theirs.forEach((card) => expect(sentCards(second)).not.toContain(`"${card.code}"`));
      [host, guest].forEach((player) => expect(sentCards(player)).not.toMatch(/GUEST 要输/));
      expect(await guest.ask("table:chat", { text: "喂" })).toEqual({ ok: false, error: "no_table" });
      expect(await guest.ask("table:watch-open", { on: false })).toMatchObject({ ok: false });
    });

    test("秘密技能只播报给旁观席，构筑也只有旁观席能看到", async () => {
      const { host, roomId, room } = await openDuel({ skillMode: "abyss" });
      const watcher = await connect("W1");
      await watcher.ask("table:join", { roomId, watch: true });
      const guest = await joinDuel("GUEST", roomId);
      await until(() => guest.room, "the guest");
      host.emit("skill:loadout:set", { skillIds: ["RESTART", "DEEP_BREATH"] });
      guest.emit("skill:loadout:set", { skillIds: ["DEEP_BREATH"] });
      await until(() => watcher.state?.turn && watcher.state.seats[0].magic, "the match");
      expect(watcher.state.seats.map((seat) => seat.magic.skills)).toEqual([["RESTART", "DEEP_BREATH"], ["DEEP_BREATH"]]);
      const at = room.currentPlayerIndex;
      expect(at).toBe(0); // the host deals first, and has the skill
      const [user, other] = [host, guest];
      const before = other.heard.length;
      user.emit("skill:use", { skillId: "RESTART", target: {}, requestId: "r1", handId: room.handId, turnId: room.turnId, phase: room.phase });
      await until(() => watcher.lines.some((line) => line.skill === "RESTART"), "the report");
      const line = watcher.lines.find((entry) => entry.skill === "RESTART");
      expect(line).toMatchObject({ duel: true, seat: at, status: "SUCCESS", to: room.players[at].cards.map((card) => card.code) });
      await until(() => watcher.state.seats[at].cards[0].code === room.players[at].cards[0].code, "the new cards");
      const leaked = JSON.stringify(other.heard.slice(before));
      expect(leaked).not.toMatch(/RESTART/);
      line.to.forEach((code) => expect(leaked).not.toContain(`"${code}"`));
    });

    test("保密模式：1v1 的旁观者看不到手牌、构筑和秘密技能，摊牌才亮", async () => {
      const { host, roomId, room } = await openDuel({ skillMode: "abyss" });
      const watcher = await connect("W1");
      await watcher.ask("table:join", { roomId, watch: true });
      expect(await host.ask("table:secret", { on: true })).toEqual({ ok: true });
      await until(() => host.roomState?.gallery.secret, "the switch");
      const guest = await joinDuel("GUEST", roomId);
      await until(() => guest.room, "the guest");
      host.emit("skill:loadout:set", { skillIds: ["RESTART", "BLOOD_BATTLE"] });
      guest.emit("skill:loadout:set", { skillIds: ["DISGUISE"] });
      await until(() => watcher.state?.turn && watcher.state.seats[0].magic, "the match");
      const hands = room.players.flatMap((player) => player.cards.map((card) => card.code));
      const use = (client, skillId) => client.emit("skill:use", { skillId, target: {}, requestId: skillId, handId: room.handId, turnId: room.turnId, phase: room.phase });
      use(host, "RESTART");
      await until(() => room.players[0].skillRuntime.skillUsesThisHand.RESTART, "the secret skill");
      hands.push(...room.players[0].cards.map((card) => card.code));
      await pause(30);
      expect(watcher.lines).toEqual([]);
      expect(watcher.state.seats.map((seat) => [seat.cards.length, seat.hasCards, seat.hint])).toEqual([[0, true, undefined], [0, true, undefined]]);
      expect(watcher.state.seats[0].magic).toMatchObject({ energy: 4, known: [], held: [] }); // the last public number, not what is left
      hands.forEach((code) => expect(sentCards(watcher)).not.toContain(`"${code}"`));
      expect(JSON.stringify(watcher.heard)).not.toMatch(/RESTART|BLOOD_BATTLE|DISGUISE/);

      // Disguise hides the chips from one player, so the spectators must not know them either.
      host.emit("player_action", { action: "call", handId: room.handId, turnId: room.turnId });
      await until(() => room.currentPlayerIndex === 1 && watcher.state.turn?.seat === 1, "the other turn");
      room.players[1].skillRuntime.abyssEnergy = 8;
      use(guest, "DISGUISE");
      await until(() => watcher.lines.some((line) => line.skill === "DISGUISE"), "the open skill");
      await until(() => watcher.state.pot === null, "the masked table");
      expect(watcher.state.seats.map((seat) => [seat.chips, seat.streetBet, seat.totalBet])).toEqual([[null, null, null], [null, null, null]]);

      // Down to the showdown: only then the cards.
      const played = watcher.heard.length;
      for (let i = 0; i < 12 && room.phase !== "end"; i += 1) {
        const { turnId } = room;
        [host, guest][room.currentPlayerIndex].emit("player_action", { action: "check", handId: room.handId, turnId });
        await until(() => room.turnId !== turnId || room.phase === "end", "the next turn");
      }
      await until(() => watcher.state.phase === "hand_end", "the showdown");
      expect(watcher.state.seats.map((seat) => seat.cards.map((card) => card.code))).toEqual(room.players.map((player) => player.cards.map((card) => card.code)));
      expect(watcher.state.result).toMatchObject({ reason: "showdown", pot: null, net: [null, null] });
      watcher.heard.slice(played).filter(([event, state]) => event === "table:state" && state.phase !== "hand_end")
        .forEach(([, state]) => expect(state.seats.map((seat) => seat.cards.length)).toEqual([0, 0]));
    }, 15000);

    test("房主在牌桌和旁观席之间换，不丢房主", async () => {
      const { host, roomId, room } = await openDuel();
      const watcher = await connect("W1");
      await watcher.ask("table:join", { roomId, watch: true });
      expect(await host.ask("table:place", { to: "watch" })).toMatchObject({ ok: true, watching: true });
      expect(room).toMatchObject({ ownerPlayerId: "HOST", players: [] });
      expect(await watcher.ask("table:place", { to: "play" })).toEqual({ ok: true, duel: true });
      await until(() => watcher.room?.roomId === roomId, "the 1v1 page");
      expect(room.ownerPlayerId).toBe("HOST");
      expect(await host.ask("table:watch-open", { on: false })).toEqual({ ok: true });
      expect(room.gallery.watchers).toHaveLength(1); // the host may stay
      expect(await host.ask("table:place", { to: "play" })).toEqual({ ok: true, duel: true });
      await until(() => room.handNo === 1, "the match, now that both seats are taken");
      expect(room.ownerPlayerId).toBe("HOST");
    });

    test("两个 AI：房主开始才打，没人看就停下并且不再调用接口", async () => {
      const host = await connect("HOST");
      const { roomId, token } = await host.ask("table:create", { duel: true, gameMode: "standard", skillMode: "off" });
      const room = app.roomManager.getRoom(roomId);
      expect(await host.ask("table:start")).toEqual({ ok: false, error: "need_two" });
      expect(await host.ask("table:add", { kind: "ai", model: "deepseek" })).toEqual({ ok: true });
      expect(await host.ask("table:add", { kind: "ai", model: "deepseek" })).toEqual({ ok: true });
      expect(await host.ask("table:add", { kind: "bot" })).toEqual({ ok: false, error: "full" });
      await pause(50);
      expect(room.handNo).toBe(0);
      expect(await host.ask("table:start")).toEqual({ ok: true });
      await until(() => host.state.handNo === 1 && asked > 0, "the first move");
      host.close();
      await until(() => room.idle, "the pause");
      const calls = asked;
      await pause(200);
      expect(asked).toBe(calls);
      const back = await connect("HOST");
      expect(await back.ask("table:join", { roomId, reconnectToken: token, resume: true })).toMatchObject({ ok: true, watching: true });
      await until(() => asked > calls, "the next move");
      await back.ask("table:leave");
      expect(app.roomManager.getRoom(roomId)).toBeUndefined();
    }, 15000);

    test("满座的房间提示可以旁观；快速匹配的房间不行", async () => {
      const { roomId } = await openDuel();
      await joinDuel("GUEST", roomId);
      await until(() => app.roomManager.getRoom(roomId).handNo === 1, "the match");
      const late = await joinDuel("LATE", roomId);
      await until(() => late.heard.some(([event]) => event === "join_error"), "the refusal");
      expect(late.heard.find(([event]) => event === "join_error")[1]).toMatchObject({ code: "ROOM_FULL", roomId });
      expect(await late.ask("table:join", { roomId })).toEqual({ ok: false, error: "no_table" });

      const quick = app.roomManager.createRoom(null, "standard", "off", { matchSource: "quick" });
      expect(await late.ask("table:join", { roomId: quick.roomId, watch: true })).toEqual({ ok: false, error: "watch_off" });
    });
  });
});
