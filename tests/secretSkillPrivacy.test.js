const { GameEngine } = require("../game/gameEngine");
const { RoomManager } = require("../game/roomManager");
const { createDeck } = require("../utils/deck");
const { setPlayerLoadout } = require("../game/skills/skillEngine");
const logger = require("../utils/logger");
const eventBus = require("../utils/eventBus");

const STREETS = ["pre_flop", "flop", "turn", "river"];
const copy = (value) => JSON.parse(JSON.stringify(value ?? null));

function setup(loadoutA, loadoutB = ["DEEP_BREATH", "RECYCLE"]) {
  const emits = [];
  const io = { to: (target) => ({ emit: (event, payload) => emits.push({ target, event, payload: copy(payload) }) }) };
  const roomManager = new RoomManager({ logger, eventBus });
  const engine = new GameEngine({ io, roomManager, logger, eventBus, deckFactory: () => createDeck() });
  engine.skillEngine.random = () => 0.99;
  const room = roomManager.createRoom(null, "standard", "abyss");
  const a = roomManager.joinRoom({ roomId: room.roomId, playerName: "A", playerId: "PA", socketId: "sa" }).player;
  const b = roomManager.joinRoom({ roomId: room.roomId, playerName: "B", playerId: "PB", socketId: "sb" }).player;
  expect(setPlayerLoadout(a, loadoutA).ok).toBe(true);
  expect(setPlayerLoadout(b, loadoutB).ok).toBe(true);
  engine.startHand(room);
  a.skillRuntime.abyssEnergy = 8;
  b.skillRuntime.abyssEnergy = 4;
  const stop = () => {
    engine.clearActionTimer(room);
    clearTimeout(room.nextHandTimer);
  };
  // Everyone checks or calls, so a hand always walks through every street.
  const passive = () => {
    const index = room.currentPlayerIndex;
    const action = room.currentBet > room.players[index].streetBet ? "call" : "check";
    expect(engine.handlePlayerAction(room, index, action).ok).toBe(true);
  };
  const goTo = (phase) => {
    while (STREETS.includes(room.phase) && (room.phase !== phase || room.players[room.currentPlayerIndex] !== a)) passive();
  };
  const cast = (skillId, target = {}) => engine.handleSkillUse(room, a, { skillId, target, requestId: `r-${skillId}` });
  // What one client has been told since `from`, room broadcasts included.
  const told = (player, from = 0) => emits.slice(from).filter((e) => e.target === player.socketId || e.target === room.roomId);
  const marks = (player, from = 0) => told(player, from)
    .filter((e) => e.event === "room_state")
    .map((e) => e.payload.nullifiedCommunityCardIds);
  return { emits, engine, room, a, b, stop, passive, goTo, cast, told, marks };
}

describe("零化在结算公开前只有发动者知道", () => {
  test("已亮出的公共牌：发动者看得到自己的标记，对手收到的任何数据都没有", () => {
    const f = setup(["NULLIFICATION"]);
    f.goTo("flop");
    const from = f.emits.length;
    expect(f.cast("NULLIFICATION", { mode: "board", boardIndex: 1 })).toMatchObject({ status: "SUCCESS" });
    const code = f.room.communityCards[1].code;
    expect(f.marks(f.a, from).pop()).toEqual([code]);
    // A reconnect must not tell the opponent more than the live table did.
    f.engine.broadcastRoomState(f.room);
    f.engine.restorePlayerState(f.room, f.b);
    expect(f.marks(f.b, from).length).toBeGreaterThan(0);
    expect(f.marks(f.b, from).every((list) => list.length === 0)).toBe(true);
    f.stop();
  });

  test("还没发出的公共牌：连发动者也不会提前知道是哪张，发出后才标记", () => {
    const f = setup(["NULLIFICATION"]);
    f.goTo("flop");
    const from = f.emits.length;
    expect(f.cast("NULLIFICATION", { mode: "board", boardIndex: 4 })).toMatchObject({ status: "SUCCESS" });
    const [code] = f.room.skillState.nullifiedCommunityCardIds;
    expect(code).toBeTruthy();
    expect(JSON.stringify(f.told(f.a, from))).not.toContain(code);
    f.goTo("river");
    expect(f.room.communityCards[4].code).toBe(code);
    expect(f.marks(f.a, from).pop()).toEqual([code]);
    expect(f.marks(f.b, from).every((list) => list.length === 0)).toBe(true);
    f.stop();
  });

  test("摊牌结算时双方都能看到", () => {
    const f = setup(["NULLIFICATION"]);
    f.goTo("flop");
    f.cast("NULLIFICATION", { mode: "board", boardIndex: 0 });
    const code = f.room.communityCards[0].code;
    while (STREETS.includes(f.room.phase)) f.passive();
    expect(f.room.phase).toBe("end");
    expect(f.marks(f.a).pop()).toEqual([code]);
    expect(f.marks(f.b).pop()).toEqual([code]);
    f.stop();
  });

  test("公平清掉零化后，发动者的标记也随之消失", () => {
    const f = setup(["NULLIFICATION"], ["FAIRNESS"]);
    f.goTo("flop");
    f.cast("NULLIFICATION", { mode: "board", boardIndex: 1 });
    f.passive();
    expect(f.engine.handleSkillUse(f.room, f.b, { skillId: "FAIRNESS", target: {}, requestId: "fair" }).ok).toBe(true);
    expect(f.marks(f.a).pop()).toEqual([]);
    f.stop();
  });
});

describe("秘密技能不在对手收到的数据里留下痕迹", () => {
  // Plays the same hand with and without the skill and compares everything the
  // opponent is sent before settlement. Repeats of an unchanged state say nothing new.
  function opponentTranscript(skillId, target, street, use) {
    const f = setup([skillId]);
    if (skillId === "LOAN") f.a.skillRuntime.abyssEnergy = 3;
    f.goTo(street);
    if (use) expect(f.cast(skillId, target)).toMatchObject({ ok: true, status: "SUCCESS" });
    f.engine.restorePlayerState(f.room, f.b);
    while (STREETS.includes(f.room.phase)) f.passive();
    f.stop();
    const heard = f.told(f.b);
    const end = heard.findIndex((e) => ["showdown", "hand_result", "hand_reveal"].includes(e.event));
    const last = {};
    return heard.slice(0, end).map((e) => [e.event, JSON.stringify(e.payload, (key, value) => (
      ["at", "actionDeadline", "commitment", "deckCommitment"].includes(key) ? 0 : value
    )).split(f.room.roomId).join("ROOM").split(f.room.handId).join("HAND")]).filter(([event, body]) => {
      const fresh = last[event] !== body;
      last[event] = body;
      return fresh;
    });
  }

  test.each([
    ["DEEP_BREATH", {}, "flop"],
    ["DEFENSE", {}, "flop"],
    ["INTEL_ONE", { zone: "opponent" }, "flop"],
    ["INTEL_ONE", { zone: "future", boardIndex: 4 }, "flop"],
    ["COUNTER", {}, "pre_flop"],
    ["CHEAT", { ownIndex: 0, zone: "deck_random" }, "flop"],
    ["CLAIRVOYANCE", {}, "flop"],
    ["NULLIFICATION", { mode: "board", boardIndex: 1 }, "flop"],
    ["NULLIFICATION", { mode: "board", boardIndex: 4 }, "flop"],
    ["NULLIFICATION", { mode: "hole" }, "flop"],
    ["LOAN", { mode: "energy" }, "flop"],
    ["RETREAT", {}, "flop"],
    ["RESTART", {}, "flop"],
    ["PROBE", {}, "flop"],
  ])("%s %j", (skillId, target, street) => {
    expect(opponentTranscript(skillId, target, street, true)).toEqual(opponentTranscript(skillId, target, street, false));
  });
});
