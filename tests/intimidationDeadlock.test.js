/**
 * Intimidation forbids folding and caps both stakes at 500. Neither rule may ever
 * leave a hand waiting for an action nobody can take.
 */
const { GAME_MODE } = require("../game/gameModes");
const { SKILL_MODE } = require("../game/skillModes");
const { RoomManager } = require("../game/roomManager");
const { GameEngine, ACTION_TIMEOUT_MS } = require("../game/gameEngine");
const { createDeck } = require("../utils/deck");
const { getValidActions } = require("../game/pokerLogic");
const { setPlayerLoadout } = require("../game/skills/skillEngine");
const { PRESENTATION_KIND, PRESENTATION_DURATION_MS } = require("../game/presentationConfig");
const logger = require("../utils/logger");
const eventBus = require("../utils/eventBus");

const RUNOUT_MS = PRESENTATION_DURATION_MS[PRESENTATION_KIND.INTIMIDATION_RUNOUT];
const tables = [];

function seat({ loadoutA = ["DEEP_BREATH"], loadoutB = ["INTIMIDATION"] } = {}) {
  const emits = [];
  const io = { to: (target) => ({ emit: (event, payload) => emits.push({ target, event, payload }) }) };
  const roomManager = new RoomManager({ logger, eventBus });
  const engine = new GameEngine({ io, roomManager, logger, eventBus, deckFactory: createDeck });
  engine.skillEngine.random = () => 0.99;
  const room = roomManager.createRoom(null, GAME_MODE.STANDARD, SKILL_MODE.ABYSS);
  const [a, b] = ["A", "B"].map((name) => roomManager.joinRoom({
    roomId: room.roomId, playerName: name, playerId: `P${name}`, socketId: `s${name}`,
  }).player);
  expect(setPlayerLoadout(a, loadoutA).ok).toBe(true);
  expect(setPlayerLoadout(b, loadoutB).ok).toBe(true);
  engine.startHand(room);
  a.skillRuntime.abyssEnergy = 8;
  b.skillRuntime.abyssEnergy = 8;
  tables.push({ engine, room });
  const act = (player, action, amount) => engine.handlePlayerAction(room, room.players.indexOf(player), action, amount);
  const cast = (player, skillId) => engine.handleSkillUse(room, player, { skillId, target: {}, requestId: `${skillId}-${emits.length}` });
  return { engine, room, a, b, emits, act, cast, events: (name) => emits.filter((entry) => entry.event === name) };
}

/** A is dealer and small blind: he raises to `stake`, B calls, B opens the flop. */
function flopWithStakes(stake, loadouts) {
  const table = seat(loadouts);
  expect(table.act(table.a, "raise", stake).ok).toBe(true);
  expect(table.act(table.b, "call").ok).toBe(true);
  expect(table.room.phase).toBe("flop");
  expect(table.room.players.map((player) => player.totalBet)).toEqual([stake, stake]);
  expect(table.room.players[table.room.currentPlayerIndex]).toBe(table.b);
  return table;
}

function goOffline(player) {
  player.status = "disconnected";
  player.connected = false;
  player.disconnectedAt = Date.now();
}

const allChips = (room) => room.pot + room.players.reduce((sum, player) => sum + player.chips, 0);

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  while (tables.length) {
    const { engine, room } = tables.pop();
    engine.abortPendingRoomWork(room);
  }
  jest.useRealTimers();
});

describe("恐吓发动时双方都已投满 500", () => {
  test("演出结束后直接发完公共牌并摊牌，不会停在没人能行动的状态", () => {
    const { room, emits, cast, events, b } = flopWithStakes(500);
    const before = emits.length;
    expect(cast(b, "INTIMIDATION")).toMatchObject({ ok: true, status: "SUCCESS" });
    // Both clients learn with the cast itself that the table is on hold.
    events("skill:resolved").slice(-1).forEach(({ payload }) => {
      expect(payload).toMatchObject({ skillId: "INTIMIDATION", publicData: { presentationBarrier: { kind: "INTIMIDATION_RUNOUT" } } });
    });
    jest.advanceTimersByTime(RUNOUT_MS - 1);
    expect(room.communityCards).toHaveLength(3);
    expect(room.lastHandResult).toBeNull();
    jest.advanceTimersByTime(1);
    expect(room.communityCards).toHaveLength(5);
    expect(room.phase).toBe("end");
    expect(room.lastHandResult).toMatchObject({ reason: "showdown" });
    expect(room.skillState.settlement.standardPokerNet).toBe(500);
    expect(allChips(room)).toBe(2000);
    // Nobody is ever asked for an action that does not exist, and the cast is
    // announced before the cards it leads to.
    const after = emits.slice(before).map((entry) => entry.event);
    expect(after).not.toContain("player_turn");
    expect(after.indexOf("skill:resolved")).toBeLessThan(after.indexOf("community_cards"));
    expect(events("showdown").length).toBeGreaterThan(0);
  });

  test("下一手照常开始", () => {
    const { room, cast, b } = flopWithStakes(500);
    cast(b, "INTIMIDATION");
    jest.advanceTimersByTime(30_000);
    expect(room.handNo).toBe(2);
    expect(room.phase).toBe("pre_flop");
    expect(getValidActions(room, room.currentPlayerIndex).validActions).toContain("fold");
  });

  test("演出期间有人掉线，也照样发完", () => {
    const { room, a, b, cast } = flopWithStakes(500);
    cast(b, "INTIMIDATION");
    goOffline(a);
    jest.advanceTimersByTime(RUNOUT_MS);
    expect(room.lastHandResult.reason).toBe("showdown");
    expect(allChips(room)).toBe(2000);
  });

  test("差一点没到上限时，发动者仍然保留自己的回合", () => {
    const { room, cast, b } = flopWithStakes(450);
    expect(cast(b, "INTIMIDATION").status).toBe("SUCCESS");
    expect(room.presentationBarrier).toBeNull();
    expect(room.phase).toBe("flop");
    expect(room.players[room.currentPlayerIndex]).toBe(b);
    expect(getValidActions(room, 1).validActions).toEqual(expect.arrayContaining(["check", "allin"]));
  });

  test("被反制的恐吓不产生上限，也不会提前摊牌", () => {
    const { room, a, b, cast } = flopWithStakes(500, { loadoutA: ["COUNTER"], loadoutB: ["INTIMIDATION"] });
    a.skillRuntime.counterArmed = true;
    expect(cast(b, "INTIMIDATION")).toMatchObject({ ok: true, status: "COUNTERED" });
    expect(room.phase).toBe("flop");
    expect(room.presentationBarrier).toBeNull();
    expect(room.skillState.contributionCap).toBeNull();
    expect(getValidActions(room, 1).validActions).toEqual(expect.arrayContaining(["check", "fold"]));
  });
});

describe("恐吓期间行动者掉线", () => {
  const faced = () => {
    const table = seat({ loadoutA: ["INTIMIDATION"], loadoutB: ["DEEP_BREATH"] });
    expect(table.cast(table.a, "INTIMIDATION").status).toBe("SUCCESS");
    expect(table.act(table.a, "raise", 300).ok).toBe(true);
    return table;
  };

  test("超时后替他跟注而不是弃牌，牌局继续", () => {
    const { room, b } = faced();
    goOffline(b);
    jest.advanceTimersByTime(ACTION_TIMEOUT_MS + 10);
    expect(b.status).toBe("disconnected");
    expect(b.totalBet).toBe(300);
    expect(room.phase).toBe("flop");
    expect(allChips(room)).toBe(2000);
  });

  test("没有下注要跟时替他过牌，并一直走到摊牌", () => {
    const { room, a, b, act } = faced();
    goOffline(b);
    jest.advanceTimersByTime(ACTION_TIMEOUT_MS + 10);
    for (const phase of ["flop", "turn", "river"]) {
      expect(room.phase).toBe(phase);
      expect(room.players[room.currentPlayerIndex]).toBe(b);
      jest.advanceTimersByTime(ACTION_TIMEOUT_MS + 10);
      expect(b.totalBet).toBe(300);
      expect(act(a, "check").ok).toBe(true);
    }
    expect(room.phase).toBe("end");
    expect(room.lastHandResult.reason).toBe("showdown");
    expect(allChips(room)).toBe(2000);
  });

  test("重连后不操作，也会照常超时", () => {
    const { engine, room, b } = faced();
    goOffline(b);
    jest.advanceTimersByTime(ACTION_TIMEOUT_MS + 10);
    b.status = "active";
    b.connected = true;
    engine.restorePlayerState(room, b);
    const phase = room.phase;
    jest.advanceTimersByTime(ACTION_TIMEOUT_MS + 10);
    expect(room.players[room.currentPlayerIndex] === b && room.phase === phase).toBe(false);
  });

  test("替他跟到 500 上限时直接发牌摊牌", () => {
    const table = seat({ loadoutA: ["INTIMIDATION"], loadoutB: ["DEEP_BREATH"] });
    table.cast(table.a, "INTIMIDATION");
    expect(table.act(table.a, "raise", 500).ok).toBe(true);
    goOffline(table.b);
    jest.advanceTimersByTime(ACTION_TIMEOUT_MS + 10);
    expect(table.b.totalBet).toBe(500);
    expect(table.room.communityCards).toHaveLength(5);
    expect(table.room.lastHandResult.reason).toBe("showdown");
  });

  test("系统只能替掉线玩家做这一个动作", () => {
    const { engine, room, b } = faced();
    goOffline(b);
    expect(engine.handlePlayerAction(room, 1, "fold", undefined, { system: true }).ok).toBe(false);
    expect(engine.handlePlayerAction(room, 1, "allin", undefined, { system: true }).ok).toBe(false);
    expect(engine.handlePlayerAction(room, 1, "call").ok).toBe(false);
    expect(b.totalBet).toBe(50);
  });

  test("没有恐吓时，掉线超时仍然是弃牌", () => {
    const { room, a, b, act } = seat();
    expect(act(a, "raise", 300).ok).toBe(true);
    goOffline(b);
    jest.advanceTimersByTime(ACTION_TIMEOUT_MS + 10);
    expect(room.phase).toBe("end");
    expect(room.lastHandResult).toMatchObject({ reason: "fold", winner: a.playerId });
    expect(b.totalBet).toBe(50);
  });
});

test("计时到点时行动者已无动作可做，回合也会交出去", () => {
  const { room } = flopWithStakes(500);
  // Any future rule that caps the stakes mid-turn has to get past this too.
  room.skillState.noFoldActive = true;
  room.skillState.contributionCap = 500;
  jest.advanceTimersByTime(ACTION_TIMEOUT_MS + 10);
  expect(room.communityCards).toHaveLength(5);
  expect(room.lastHandResult.reason).toBe("showdown");
});
