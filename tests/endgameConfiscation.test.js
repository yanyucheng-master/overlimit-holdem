/**
 * Endgame takes the opponent's unmatched chips as a direct transfer. The matched
 * stake is still an ordinary showdown pot, whoever wins it, so every multiplier and
 * bonus works on the matched stake alone.
 */
const { GAME_MODE } = require("../game/gameModes");
const { SKILL_MODE } = require("../game/skillModes");
const { RoomManager } = require("../game/roomManager");
const { GameEngine } = require("../game/gameEngine");
const { createDeck } = require("../utils/deck");
const { setPlayerLoadout } = require("../game/skills/skillEngine");
const logger = require("../utils/logger");
const eventBus = require("../utils/eventBus");

const tables = [];
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  while (tables.length) {
    const { engine, room } = tables.pop();
    engine.abortPendingRoomWork(room);
  }
  jest.useRealTimers();
});

const BOARD = ["S7", "H4", "DK", "CT", "HJ"];
const ACES = ["SA", "HA"];
const TRASH = ["C2", "D8"];

/**
 * A (dealer, Endgame) raises to `matched`, B raises to `raiseTo`, A answers with
 * Endgame. Deal order: A B A B, burn, flop, burn, turn, burn, river.
 */
function endgameHand({ aCards, bCards, board = BOARD, loadoutB, castB = [], matched = 100, raiseTo = 400, chips = 1000 }) {
  const order = [aCards[0], bCards[0], aCards[1], bCards[1], "D2", board[0], board[1], board[2], "C3", board[3], "S2", board[4]];
  const deck = () => {
    const cards = createDeck();
    const byCode = Object.fromEntries(cards.map((card) => [card.code, card]));
    return [...cards.filter((card) => !order.includes(card.code)), ...order.map((code) => byCode[code]).reverse()];
  };
  const io = { to: () => ({ emit() {} }) };
  const roomManager = new RoomManager({ logger, eventBus });
  const engine = new GameEngine({ io, roomManager, logger, eventBus, deckFactory: deck });
  engine.skillEngine.random = () => 0.99;
  const room = roomManager.createRoom(null, GAME_MODE.STANDARD, SKILL_MODE.ABYSS);
  const [a, b] = ["A", "B"].map((name) => roomManager.joinRoom({
    roomId: room.roomId, playerName: name, playerId: `P${name}`, socketId: `s${name}`,
  }).player);
  expect(setPlayerLoadout(a, ["ENDGAME"]).ok).toBe(true);
  expect(setPlayerLoadout(b, loadoutB).ok).toBe(true);
  tables.push({ engine, room });
  engine.startHand(room);
  a.skillRuntime.abyssEnergy = 8;
  b.skillRuntime.abyssEnergy = 8;
  expect(engine.handlePlayerAction(room, 0, "raise", matched).ok).toBe(true);
  for (const skillId of castB) {
    expect(engine.handleSkillUse(room, b, { skillId, target: {}, requestId: skillId }).status).toBe("SUCCESS");
  }
  expect(engine.handlePlayerAction(room, 1, raiseTo >= chips ? "allin" : "raise", raiseTo).ok).toBe(true);
  expect(engine.handleSkillUse(room, a, { skillId: "ENDGAME", target: {}, requestId: "eg" }).status).toBe("SUCCESS");
  while (room.presentationBarrier) jest.runOnlyPendingTimers();
  return { room, a, b, settlement: room.skillState.settlement };
}

describe("终局没收之后的倍率基数", () => {
  test("被没收的一方赢下摊牌时，倍率按匹配的 100 计算", () => {
    const { a, b, settlement } = endgameHand({ aCards: TRASH, bCards: ACES, loadoutB: ["BLOOD_BATTLE"], castB: ["BLOOD_BATTLE"] });
    expect(settlement).toMatchObject({
      standardPokerNet: 100, multiplier: 2, finalStandardTransfer: 200, netDirectChipTransfer: -300, totalNetChipDelta: -100,
    });
    expect([a.chips, b.chips]).toEqual([1100, 900]);
  });

  test("被没收的一方靠协议获胜，同样按匹配的 100 翻倍", () => {
    const { a, b, settlement } = endgameHand({ aCards: TRASH, bCards: ACES, loadoutB: ["PROTOCOL_PAIR"] });
    expect(settlement).toMatchObject({ standardPokerNet: 100, multiplier: 2, finalStandardTransfer: 200 });
    expect([a.chips, b.chips]).toEqual([1100, 900]);
  });

  test("没有倍率时，双方筹码和以前一样", () => {
    const { a, b, settlement } = endgameHand({ aCards: TRASH, bCards: ACES, loadoutB: ["DEEP_BREATH"] });
    expect(settlement).toMatchObject({ standardPokerNet: 100, multiplier: 1, finalStandardTransfer: 100 });
    expect([a.chips, b.chips]).toEqual([1200, 800]);
  });

  test("牌型奖励加在匹配的 100 上，再一起翻倍", () => {
    const { a, b, settlement } = endgameHand({
      aCards: TRASH, bCards: ACES, board: ["DA", "H4", "DK", "CT", "H9"], loadoutB: ["BLOOD_BATTLE"], castB: ["BLOOD_BATTLE"],
    });
    expect(settlement).toMatchObject({ standardPokerNet: 100, handRankBonusValue: 25, baseTransfer: 125, finalStandardTransfer: 250 });
    expect([a.chips, b.chips]).toEqual([1050, 950]);
  });

  test("发动者自己赢时不变：没收的 300 是直接筹码，不进倍率", () => {
    const { a, b, settlement } = endgameHand({ aCards: ACES, bCards: TRASH, loadoutB: ["BLOOD_BATTLE"], castB: ["BLOOD_BATTLE"] });
    expect(settlement).toMatchObject({ standardPokerNet: 100, multiplier: 2, finalStandardTransfer: 200, netDirectChipTransfer: 300 });
    expect([a.chips, b.chips]).toEqual([1500, 500]);
  });
});
