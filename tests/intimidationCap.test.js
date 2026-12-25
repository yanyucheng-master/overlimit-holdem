/**
 * Intimidation: stakes stop at 500, and once every multiplier is in, the hand settles at
 * no more than 800. A full stack that loses such a hand keeps 200 chips and plays on.
 */
const { GAME_MODE } = require("../game/gameModes");
const { SKILL_MODE } = require("../game/skillModes");
const { SKILL_CONFIG } = require("../game/skillConfig");
const { RoomManager } = require("../game/roomManager");
const { GameEngine } = require("../game/gameEngine");
const { createDeck } = require("../utils/deck");
const { setPlayerLoadout } = require("../game/skills/skillEngine");
const logger = require("../utils/logger");
const eventBus = require("../utils/eventBus");

const CAP = SKILL_CONFIG.FEAR_SETTLEMENT_CAP;
// Dealt as A B A B, burn, flop, burn, turn, burn, river: A makes a pair of aces, B nothing.
const PAIR_FOR_A = ["SA", "D9", "HA", "C6", "D2", "S7", "H4", "DK", "C3", "CT", "S2", "HJ"];
const PAIR_FOR_B = ["D9", "SA", "C6", "HA", "D2", "S7", "H4", "DK", "C3", "CT", "S2", "HJ"];
const tables = [];

function deal({ codes = PAIR_FOR_A, loadoutA, loadoutB, chipsA = 1000, chipsB = 1000 }) {
  const deck = createDeck();
  const top = codes.map((code) => deck.find((card) => card.code === code)).reverse();
  const stacked = [...deck.filter((card) => !codes.includes(card.code)), ...top];
  const roomManager = new RoomManager({ logger, eventBus });
  const engine = new GameEngine({
    io: { to: () => ({ emit() {} }) }, roomManager, logger, eventBus, deckFactory: () => stacked.slice(),
  });
  engine.skillEngine.random = () => 0.99;
  const room = roomManager.createRoom(null, GAME_MODE.STANDARD, SKILL_MODE.ABYSS);
  const [a, b] = ["A", "B"].map((name) => roomManager.joinRoom({
    roomId: room.roomId, playerName: name, playerId: `P${name}`, socketId: `s${name}`,
  }).player);
  expect(setPlayerLoadout(a, loadoutA).ok).toBe(true);
  expect(setPlayerLoadout(b, loadoutB).ok).toBe(true);
  a.chips = chipsA;
  b.chips = chipsB;
  engine.startHand(room);
  a.skillRuntime.abyssEnergy = 8;
  b.skillRuntime.abyssEnergy = 8;
  tables.push({ engine, room });
  const cast = (player, skillId) => {
    const result = engine.handleSkillUse(room, player, { skillId, target: {}, requestId: `${skillId}-${player.playerId}` });
    expect(result).toMatchObject({ ok: true, status: "SUCCESS" });
  };
  // A is dealer and opens for 500, B calls. At the cap the board runs out by itself.
  const showdown = () => {
    expect(engine.handlePlayerAction(room, 0, "raise", 500).ok).toBe(true);
    expect(engine.handlePlayerAction(room, 1, "call").ok).toBe(true);
    while (!room.lastHandResult) {
      expect(engine.handlePlayerAction(room, room.currentPlayerIndex, "check").ok).toBe(true);
    }
    expect(room.lastHandResult.reason).toBe("showdown");
    return room.skillState.settlement;
  };
  return { engine, room, a, b, cast, showdown };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  while (tables.length) {
    const { engine, room } = tables.pop();
    engine.abortPendingRoomWork(room);
  }
  jest.useRealTimers();
});

describe("恐吓：当手最多结算 800", () => {
  test("满筹码时协议翻倍也打不光对手：输家剩 200，下一手进入绝境", () => {
    const { room, a, b, cast, showdown } = deal({
      loadoutA: ["INTIMIDATION", "PROTOCOL_PAIR"], loadoutB: ["DESPERATION"],
    });
    cast(a, "INTIMIDATION");
    const details = showdown();

    expect(details).toMatchObject({
      standardPokerNet: 500, multiplier: 2, preFearCapTransfer: 1000, preCapStandardTransfer: CAP,
      finalStandardTransfer: CAP, finalTransfer: CAP, lossCapApplied: false,
    });
    expect([a.chips, b.chips]).toEqual([1800, 200]);
    jest.advanceTimersByTime(30_000);
    expect(room.handNo).toBe(2);
    expect(b.skillRuntime.desperationActive).toBe(true);
  });

  test("对谁都一样：发动恐吓的人输了，也最多输 800", () => {
    const { a, b, cast, showdown } = deal({
      codes: PAIR_FOR_B, loadoutA: ["INTIMIDATION"], loadoutB: ["PROTOCOL_PAIR"],
    });
    cast(a, "INTIMIDATION");
    expect(showdown().preFearCapTransfer).toBe(1000);
    expect([a.chips, b.chips]).toEqual([200, 1800]);
  });

  test("先算防守，再封顶", () => {
    const quadrupled = deal({ loadoutA: ["INTIMIDATION", "BLOOD_BATTLE"], loadoutB: ["DEFENSE", "BLOOD_BATTLE"] });
    quadrupled.cast(quadrupled.a, "INTIMIDATION");
    [quadrupled.a, quadrupled.b].forEach((player) => { player.skillRuntime.bloodBattleActive = true; });
    quadrupled.b.skillRuntime.defenseActive = true;
    expect(quadrupled.showdown()).toMatchObject({
      lossBeforeDefense: 2000, desiredTransfer: 1000, preFearCapTransfer: 1000, finalStandardTransfer: CAP,
    });

    const halved = deal({ loadoutA: ["INTIMIDATION", "PROTOCOL_PAIR"], loadoutB: ["DEFENSE"] });
    halved.cast(halved.a, "INTIMIDATION");
    halved.b.skillRuntime.defenseActive = true;
    expect(halved.showdown()).toMatchObject({ preFearCapTransfer: null, finalStandardTransfer: 500 });
  });

  test("输家不到 800 筹码时，仍然可能一手输光", () => {
    const { a, b, cast, showdown } = deal({
      loadoutA: ["INTIMIDATION", "PROTOCOL_PAIR"], loadoutB: ["DEEP_BREATH"], chipsA: 1300, chipsB: 700,
    });
    cast(a, "INTIMIDATION");
    expect(showdown()).toMatchObject({ preFearCapTransfer: 1000, preCapStandardTransfer: CAP, finalStandardTransfer: 700, lossCapApplied: true });
    expect([a.chips, b.chips]).toEqual([2000, 0]);
  });

  test("偷取是直接转移，不算在 800 里", () => {
    const { a, b, cast, showdown } = deal({
      loadoutA: ["INTIMIDATION", "PROTOCOL_PAIR", "STEAL"], loadoutB: ["DEEP_BREATH"],
    });
    cast(a, "STEAL");
    cast(a, "INTIMIDATION");
    expect(showdown()).toMatchObject({ finalStandardTransfer: CAP, finalTransfer: CAP + SKILL_CONFIG.STEAL_CHIPS });
    expect(b.chips).toBe(200 - SKILL_CONFIG.STEAL_CHIPS);
  });

  test("没有恐吓，或恐吓被公平清除后，不封顶", () => {
    const plain = deal({ loadoutA: ["PROTOCOL_PAIR"], loadoutB: ["DEEP_BREATH"] });
    expect(plain.showdown()).toMatchObject({ preFearCapTransfer: null, finalStandardTransfer: 1000 });

    const cleared = deal({ loadoutA: ["INTIMIDATION", "FAIRNESS"], loadoutB: ["DEEP_BREATH"] });
    cleared.cast(cleared.a, "INTIMIDATION");
    cleared.cast(cleared.a, "FAIRNESS");
    cleared.a.skillRuntime.bloodBattleActive = true;
    expect(cleared.showdown()).toMatchObject({ preFearCapTransfer: null, finalStandardTransfer: 1000 });
  });

  test("伪装期间看不到封顶前的数字", () => {
    const { engine, a, cast, showdown } = deal({
      loadoutA: ["INTIMIDATION", "PROTOCOL_PAIR"], loadoutB: ["DEEP_BREATH"],
    });
    cast(a, "INTIMIDATION");
    const details = showdown();
    expect(details.preFearCapTransfer).toBe(1000);
    expect(engine.maskSkillSettlementForViewer(details).preFearCapTransfer).toBeNull();
  });
});
