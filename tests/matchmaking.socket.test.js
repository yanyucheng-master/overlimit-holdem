const { io: Client } = require("socket.io-client");
const { createAppServer } = require("../server/server");
const { GAME_MODE } = require("../game/gameModes");
const { SKILL_MODE } = require("../game/skillModes");
const { CROSS_WAIT_MS } = require("../game/matchmakingQueue");

function waitFor(socket, event, predicate = () => true, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`timeout waiting ${event}`));
    }, timeout);
    function onEvent(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, onEvent);
      resolve(payload);
    }
    socket.on(event, onEvent);
  });
}

describe("matchmaking socket integration", () => {
  let httpServer;
  let baseUrl;
  let matchmaking;
  let roomManager;
  const clients = [];

  beforeAll(async () => {
    const appServer = createAppServer({
      reconnectTtlMs: 600,
      matchmakingAutoStart: false,
    });
    httpServer = appServer.httpServer;
    matchmaking = appServer.matchmaking;
    roomManager = appServer.roomManager;
    await new Promise((resolve) => httpServer.listen(0, resolve));
    baseUrl = `http://localhost:${httpServer.address().port}`;
  });

  afterEach(() => {
    while (clients.length) {
      const c = clients.pop();
      try {
        c.close();
      } catch (_error) {
        // ignore
      }
    }
  });

  afterAll(async () => {
    matchmaking?.queue.stop();
    await new Promise((resolve) => httpServer.close(resolve));
  });

  async function connectAll(count) {
    const list = Array.from({ length: count }, () => new Client(baseUrl, { transports: ["websocket"] }));
    clients.push(...list);
    await Promise.all(list.map((client) => waitFor(client, "connect")));
    return list;
  }

  function collectErrors(list) {
    const errors = [];
    list.forEach((client) => client.on("match:error", (payload) => errors.push(payload.message)));
    return errors;
  }

  async function queueOne(client, playerId, { skillMode = SKILL_MODE.OFF, resumeEntryId } = {}) {
    const queued = waitFor(client, "match:queued");
    client.emit("match:queue", {
      playerName: playerId,
      playerId,
      gameMode: GAME_MODE.STANDARD,
      skillMode,
      hasSkillLoadout: skillMode === SKILL_MODE.ABYSS,
      resumeEntryId,
    });
    return queued;
  }

  async function queueAll(people) {
    for (const [client, playerId] of people) await queueOne(client, playerId);
  }

  async function matchPair(...people) {
    await queueAll(people);
    const joined = Promise.all(people.map(([client]) => waitFor(client, "room_joined")));
    matchmaking.queue.scan();
    return (await joined)[0];
  }

  test("同赛道两人匹配后自动建房并进桌", async () => {
    const c1 = new Client(baseUrl, { transports: ["websocket"] });
    const c2 = new Client(baseUrl, { transports: ["websocket"] });
    clients.push(c1, c2);
    await Promise.all([waitFor(c1, "connect"), waitFor(c2, "connect")]);

    const queued1 = waitFor(c1, "match:queued");
    const queued2 = waitFor(c2, "match:queued");
    c1.emit("match:queue", {
      playerName: "A",
      playerId: "MATCH_A",
      gameMode: GAME_MODE.STANDARD,
      skillMode: SKILL_MODE.OFF,
      hasSkillLoadout: false,
    });
    c2.emit("match:queue", {
      playerName: "B",
      playerId: "MATCH_B",
      gameMode: GAME_MODE.STANDARD,
      skillMode: SKILL_MODE.OFF,
      hasSkillLoadout: false,
    });
    await Promise.all([queued1, queued2]);

    const joined1 = waitFor(c1, "room_joined");
    const joined2 = waitFor(c2, "room_joined");
    matchmaking.queue.scan();
    const j1 = await joined1;
    await joined2;
    expect(j1.matchSource).toBe("quick");
    expect(j1.players.length).toBe(2);
  });

  // 以前成局后会把这对玩家锁 30 秒：期间再一起排队，双方每 0.5 秒收到一次「匹配冲突」。
  test("刚匹配过的两人离开后，马上再排就能重新匹配到一起", async () => {
    const [c1, c2] = await connectAll(2);
    const errors = collectErrors([c1, c2]);
    const first = await matchPair([c1, "AGAIN_A"], [c2, "AGAIN_B"]);

    const left = waitFor(c2, "player_left");
    c1.emit("leave_room");
    await left;
    const second = await matchPair([c1, "AGAIN_A"], [c2, "AGAIN_B"]);

    expect(second.roomId).not.toBe(first.roomId);
    expect(second.players.map((player) => player.playerId).sort()).toEqual(["AGAIN_A", "AGAIN_B"]);
    expect(errors).toEqual([]);
  });

  // 三个人两两之间都被锁住时，一次扫描会永远停不下来，整个服务器随之卡死。
  test("两两刚匹配过的三个人再一起排队，也能正常配出两人", async () => {
    const [a, b, c] = await connectAll(3);
    const people = [[a, "TRIO_A"], [b, "TRIO_B"], [c, "TRIO_C"]];
    const errors = collectErrors([a, b, c]);
    for (const [x, y] of [[0, 1], [0, 2], [1, 2]]) {
      await matchPair(people[x], people[y]);
      const left = waitFor(people[y][0], "player_left");
      people[x][0].emit("leave_room");
      await left;
      people[y][0].emit("leave_room");
      await waitFor(people[y][0], "left_room").catch(() => null);
    }

    await queueAll(people);
    const joined = Promise.all([a, b].map((client) => waitFor(client, "room_joined")));
    matchmaking.queue.scan();
    const rooms = (await joined).map((payload) => payload.roomId);
    expect(rooms[0]).toBe(rooms[1]);
    expect(matchmaking.queue.isQueued("TRIO_C")).toBe(true);
    expect(errors).toEqual([]);
  }, 15000);

  // 网络断开后，服务器最久要 40 秒才发现旧连接已经失效，这期间仍可能给它配好对手。
  describe("排队时掉线，重连后带着原来的排队编号再排", () => {
    async function matchWhileAway(playerId, options) {
      const [stale, rival, back] = await connectAll(3);
      const { entryId } = await queueOne(stale, playerId, options);
      await queueOne(rival, `${playerId}_B`, options);
      const joined = waitFor(rival, "room_joined");
      matchmaking.queue.scan();
      return { stale, rival, back, entryId, roomId: (await joined).roomId };
    }

    test("掉线期间已经配好对手：直接回到那一桌，继续打", async () => {
      const { stale, rival, back, entryId, roomId } = await matchWhileAway("BACK");
      const events = [waitFor(back, "match:found"), waitFor(back, "room_joined"), waitFor(back, "your_cards"),
        waitFor(rival, "player_reconnected"), waitFor(stale, "left_room")];
      back.emit("match:queue", {
        playerName: "BACK", playerId: "BACK", gameMode: GAME_MODE.STANDARD, skillMode: SKILL_MODE.OFF, resumeEntryId: entryId,
      });
      const [found, joined, dealt] = await Promise.all(events);

      expect([found.roomId, joined.roomId]).toEqual([roomId, roomId]);
      expect(joined).toMatchObject({ playerId: "BACK", matchSource: "quick", handNo: 1, reconnectToken: expect.any(String) });
      expect(dealt.cards).toHaveLength(2);
      expect(matchmaking.queue.isQueued("BACK")).toBe(false);

      // 服务器后来才发现旧连接断了，这时座位已经是新连接的，不能算掉线。
      const dropped = jest.fn();
      rival.on("player_disconnected", dropped);
      stale.close();
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(dropped).not.toHaveBeenCalled();
    });

    test.each([SKILL_MODE.OFF, SKILL_MODE.ABYSS])("对手已经走了（%s）：重新排队，不会被送回空房间", async (skillMode) => {
      const playerId = `ALONE_${skillMode.toUpperCase()}`;
      const { rival, back, entryId } = await matchWhileAway(playerId, { skillMode });
      const left = waitFor(rival, "left_room");
      rival.emit("leave_room");
      await left;
      await queueOne(back, playerId, { skillMode, resumeEntryId: entryId });
      expect(matchmaking.queue.isQueued(playerId)).toBe(true);
    });

    test("那一局已经结束：重新排队，不会被送回结算画面", async () => {
      const { back, entryId, roomId } = await matchWhileAway("LATE");
      roomManager.getRoom(roomId).phase = "game_over";
      await queueOne(back, "LATE", { resumeEntryId: entryId });
      expect(matchmaking.queue.isQueued("LATE")).toBe(true);
    });

    test("只知道玩家标识的人拿不到座位", async () => {
      const { stale, back } = await matchWhileAway("OWNER");
      const replaced = jest.fn();
      stale.on("left_room", replaced);
      await queueOne(back, "OWNER");
      await queueOne(back, "OWNER", { resumeEntryId: "0123456789abcdef" });
      expect(replaced).not.toHaveBeenCalled();
    });

    test("服务器还没发现掉线：旧连接让出队列，不会占着位置再被配一次", async () => {
      const [stale, back, rival] = await connectAll(3);
      const { entryId } = await queueOne(stale, "MOVED");
      await queueOne(back, "MOVED", { resumeEntryId: entryId });
      const ghost = jest.fn();
      stale.on("room_joined", ghost);
      const joined = waitFor(back, "room_joined");
      await queueOne(rival, "MOVED_B");
      matchmaking.queue.scan();
      expect((await joined).players.map((player) => player.playerId).sort()).toEqual(["MOVED", "MOVED_B"]);
      expect(ghost).not.toHaveBeenCalled();
    });
  });

  test("匹配房禁止陌生人 join_room", async () => {
    const c1 = new Client(baseUrl, { transports: ["websocket"] });
    const c2 = new Client(baseUrl, { transports: ["websocket"] });
    const stranger = new Client(baseUrl, { transports: ["websocket"] });
    clients.push(c1, c2, stranger);
    await Promise.all([
      waitFor(c1, "connect"),
      waitFor(c2, "connect"),
      waitFor(stranger, "connect"),
    ]);

    const queued1 = waitFor(c1, "match:queued");
    const queued2 = waitFor(c2, "match:queued");
    c1.emit("match:queue", {
      playerName: "A",
      playerId: "BLOCK_A",
      gameMode: GAME_MODE.STANDARD,
      skillMode: SKILL_MODE.OFF,
    });
    c2.emit("match:queue", {
      playerName: "B",
      playerId: "BLOCK_B",
      gameMode: GAME_MODE.STANDARD,
      skillMode: SKILL_MODE.OFF,
    });
    await Promise.all([queued1, queued2]);
    const joinedPromise = waitFor(c1, "room_joined");
    matchmaking.queue.scan();
    const joined = await joinedPromise;
    stranger.emit("join_room", {
      roomId: joined.roomId,
      playerName: "X",
      playerId: "BLOCK_X",
    });
    await expect(waitFor(stranger, "join_error")).resolves.toEqual(
      expect.objectContaining({ message: "匹配房间不可直接加入" })
    );
  });

  test("跨赛道邀请只邀 B", async () => {
    const cA = new Client(baseUrl, { transports: ["websocket"] });
    const cB = new Client(baseUrl, { transports: ["websocket"] });
    clients.push(cA, cB);
    await Promise.all([waitFor(cA, "connect"), waitFor(cB, "connect")]);

    const queuedA = waitFor(cA, "match:queued");
    const queuedB = waitFor(cB, "match:queued");
    cA.emit("match:queue", {
      playerName: "A",
      playerId: "CROSS_A",
      gameMode: GAME_MODE.STANDARD,
      skillMode: SKILL_MODE.OFF,
      hasSkillLoadout: false,
    });
    cB.emit("match:queue", {
      playerName: "B",
      playerId: "CROSS_B",
      gameMode: GAME_MODE.OVERDRIVE,
      skillMode: SKILL_MODE.ABYSS,
      hasSkillLoadout: true,
    });
    await Promise.all([queuedA, queuedB]);
    await new Promise((resolve) => setTimeout(resolve, CROSS_WAIT_MS + 50));
    const invitePromise = waitFor(cB, "match:invite");
    matchmaking.queue.scan();
    const invite = await invitePromise;
    expect(invite.targetSkillMode).toBe(SKILL_MODE.OFF);
  }, 15000);
});
