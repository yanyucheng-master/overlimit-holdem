const { GAME_MODE } = require("../game/gameModes");
const { SKILL_MODE } = require("../game/skillModes");
const { RoomManager } = require("../game/roomManager");
const { GameEngine } = require("../game/gameEngine");
const { AiService, readSkill } = require("../game/ai/aiService");
const { readAiConfig } = require("../game/ai/config");
const { validateLoadout, setPlayerLoadout } = require("../game/skills/skillEngine");
const { getSkillDefinition, isActiveSkill } = require("../game/skills/definitions");
const { BUILDS, pickAiLoadout, duelSkillView, toEngineTarget } = require("../game/skills/duelAi");
const { STYLES } = require("../game/bots/cardAwareBot");
const { getValidActions } = require("../game/pokerLogic");
const { createDeck } = require("../utils/deck");
const logger = require("../utils/logger");
const eventBus = require("../utils/eventBus");

const CARDS = Object.fromEntries(createDeck().map((card) => [card.code, card]));

/** A room with skills: seat 0 is a person, seat 1 an AI player. `answer` is what the model says each turn. */
function duel({ answer = '{"action":"call"}', build, human = ["DEEP_BREATH"], gameMode = GAME_MODE.STANDARD } = {}) {
  const asked = [];
  const errors = [];
  const quiet = { info() {}, warn() {}, error: (...args) => errors.push(args) };
  const ai = new AiService({
    logger: quiet,
    config: readAiConfig({ GAME_AI_API_KEY: "k" }),
    fetchImpl: async (_url, { body }) => {
      const { messages } = JSON.parse(body);
      asked.push(messages);
      const content = typeof answer === "function" ? answer(JSON.parse(messages[1].content), asked.length) : answer;
      return content ? { ok: true, json: async () => ({ choices: [{ message: { content } }] }) } : { ok: false, status: 500, json: async () => ({}) };
    },
  });
  const sent = [];
  const io = { to: (target) => ({ emit: (event, payload) => sent.push({ target, event, payload }) }) };
  const roomManager = new RoomManager({ logger, eventBus });
  const engine = new GameEngine({ io, roomManager, logger: quiet, eventBus, ai });
  const room = roomManager.createRoom(null, gameMode, SKILL_MODE.ABYSS);
  const { player } = roomManager.joinRoom({ roomId: room.roomId, playerName: "人", playerId: "P", socketId: "s1" });
  setPlayerLoadout(player, human);
  const { bot } = roomManager.addBotPlayer(room, "DeepSeek", ai.find("deepseek"));
  if (build) setPlayerLoadout(bot, build);
  return { ai, asked, errors, sent, engine, room, player, bot };
}

/** Puts the AI player on turn with known cards. */
function aiTurn(game, { street = "flop", energy = 8, hole = ["SA", "HA"], board = ["C3", "D9", "HK"] } = {}) {
  const { engine, room, player, bot } = game;
  engine.tryStartGame(room);
  engine.clearActionTimer(room);
  const deck = createDeck();
  const take = (code) => deck.splice(deck.findIndex((card) => card.code === code), 1)[0];
  bot.cards = hole.map(take);
  player.cards = ["S5", "D7"].map(take);
  room.communityCards = (street === "pre_flop" ? [] : board).map(take);
  room.deck = deck;
  room.phase = street;
  room.currentPlayerIndex = 1;
  bot.skillRuntime.abyssEnergy = energy;
}

const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
const pass = async (ms) => { jest.advanceTimersByTime(ms); await flush(); };
const chips = (room) => room.players.reduce((sum, player) => sum + player.chips, room.pot);

beforeEach(() => jest.useFakeTimers({ doNotFake: ["performance"] }));
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("AI 玩家的构筑", () => {
  test("每套都合法，每种打法都有；高爆换成大牌型的协议", () => {
    expect(Object.keys(BUILDS).sort()).toEqual(Object.keys(STYLES).sort());
    Object.values(BUILDS).flat().forEach((build) => expect(validateLoadout(build)).toMatchObject({ ok: true }));
    Object.keys(BUILDS).forEach((style) => BUILDS[style].forEach((_build, at) => {
      const picked = pickAiLoadout({ style, gameMode: GAME_MODE.OVERDRIVE, random: () => (at + 0.5) / BUILDS[style].length });
      expect(validateLoadout(picked)).toMatchObject({ ok: true });
      expect(picked.join()).not.toMatch(/PROTOCOL_PAIR|TWO_PAIR/);
    }));
    expect(new Set(Array.from({ length: 200 }, () => pickAiLoadout().join())).size).toBeGreaterThan(8);
  });

  test("入座就自动确认；对手只看到「已确认」，看不到内容", () => {
    const { engine, room, sent, bot } = duel();
    engine.tryStartGame(room);
    expect(room.handNo).toBe(1);
    expect(Object.values(BUILDS).flat()).toContainEqual(bot.skillRuntime.equippedSkillIds);
    const mine = sent.filter((entry) => entry.target === "s1" && entry.event === "skill:state").at(-1).payload;
    expect(mine.players[1]).toMatchObject({ loadoutConfirmed: true, buildHidden: true, knownSkills: [] });
    engine.abortPendingRoomWork(room);
  });
});

describe("模型用技能", () => {
  test("同一次回答里先发动技能再下注，只问一次", async () => {
    const game = duel({ answer: '{"action":"raise","amount":300,"skill":"BLOOD_BATTLE"}', build: ["BLOOD_BATTLE", "PROTOCOL_PAIR"] });
    aiTurn(game);
    game.engine.emitTurn(game.room);
    await pass(800);
    expect(game.bot.skillRuntime).toMatchObject({ bloodBattleActive: true, abyssEnergy: 5 });
    expect(game.room.currentPlayerIndex).toBe(1);
    await pass(1200);
    expect(game.bot.streetBet).toBeGreaterThanOrEqual(300);
    expect(game.room.currentPlayerIndex).toBe(0);
    expect(game.asked).toHaveLength(1);
    const told = JSON.parse(game.asked[0][1].content);
    expect(told.skills).toEqual([{ id: "BLOOD_BATTLE", cost: 3, effect: expect.stringContaining("翻倍") }]);
    expect(told.alwaysOn).toEqual([{ id: "PROTOCOL_PAIR", effect: expect.stringContaining("×2") }]);
    expect(told.opponents[0]).toMatchObject({ energyAfterLastHand: 4 });
  });

  test("只告诉它座位上能看到的：没有对手的底牌、构筑和实时能量", async () => {
    const game = duel({ build: ["INTEL_ONE", "RETREAT", "BLOOD_BATTLE"], human: ["DEFENSE", "RESTART"] });
    aiTurn(game);
    game.player.skillRuntime.abyssEnergy = 1;
    game.player.skillRuntime.defenseActive = true;
    game.engine.emitTurn(game.room);
    await pass(800);
    const text = JSON.stringify(game.asked[0]);
    expect(text).not.toMatch(/5♠|7♦|DEFENSE|RESTART/);
    expect(JSON.parse(game.asked[0][1].content).opponents[0].energyAfterLastHand).toBe(4);
  });

  test("情报和灵视的结果下次告诉它", () => {
    const game = duel({ build: ["INTEL_ONE", "CLAIRVOYANCE", "DESPERATION"] });
    aiTurn(game, { energy: 8 });
    const { engine, room, bot } = game;
    const use = (skillId, target) => expect(engine.skillEngine.requestUse(room, bot, { skillId, target: toEngineTarget(room, bot, skillId, target) })).toMatchObject({ ok: true, status: "SUCCESS" });
    use("INTEL_ONE", { zone: "board", index: 4 });
    use("CLAIRVOYANCE", {});
    const view = duelSkillView(room, 1, engine.skillEngine);
    expect(view.knownBoard).toEqual([{ index: 4, card: expect.stringMatching(/^[SHCD]/) }]);
    expect(view.reads).toEqual([{ target: 0, energy: 4, skills: [] }]);
    expect(view.skills.every((skill) => !skill.usable)).toBe(true);
    engine.abortPendingRoomWork(room);
  });

  test("对手开了伪装，就不把任何筹码数字告诉它", async () => {
    const game = duel({ build: ["BLOOD_BATTLE"], human: ["DISGUISE"] });
    aiTurn(game);
    game.player.skillRuntime.disguiseActive = true;
    game.engine.emitTurn(game.room);
    await pass(800);
    const told = JSON.parse(game.asked[0][1].content);
    ["pot", "toCall", "potOdds", "minRaiseTo", "bigBlind"].forEach((key) => expect(told).not.toHaveProperty(key));
    expect(told.you).not.toHaveProperty("chips");
    expect(Object.keys(told.opponents[0]).sort()).toEqual(["energyAfterLastHand", "seat"]);
    expect(told.note).toContain("看不到");
  });

  test.each([["DEAD_END", ["DEAD_END", "PROBE"]], ["ENDGAME", ["ENDGAME", "RETREAT"]]])("%s 自己结束下注，不会再多下一注", async (skill, build) => {
    const game = duel({ answer: JSON.stringify({ action: "raise", amount: 200, skill }), build });
    aiTurn(game);
    const before = chips(game.room);
    const act = jest.spyOn(game.engine, "handlePlayerAction");
    game.engine.emitTurn(game.room);
    await pass(800);
    expect(game.room.skillState.skillActionLog.at(-1)).toMatchObject({ skillId: skill, status: "SUCCESS" });
    for (let i = 0; i < 12 && game.room.handNo === 1 && game.room.currentPlayerIndex === 1; i += 1) await pass(500);
    const own = act.mock.calls.filter(([, index]) => index === 1).map(([, , action]) => action);
    expect(own).toEqual(skill === "DEAD_END" ? ["allin"] : []);
    expect(chips(game.room)).toBe(before);
    expect(game.errors).toEqual([]);
    game.engine.abortPendingRoomWork(game.room);
  });

  test("被反制时技能落空，注照下；用不了的技能不影响下注", async () => {
    const game = duel({ answer: '{"action":"check","skill":"BLOOD_BATTLE"}', build: ["BLOOD_BATTLE"], human: ["COUNTER"] });
    aiTurn(game);
    game.player.skillRuntime.counterArmed = true;
    game.engine.emitTurn(game.room);
    await pass(800);
    await pass(1200);
    expect(game.bot.skillRuntime).toMatchObject({ bloodBattleActive: false, lockedThisHand: true });
    expect(game.room.currentPlayerIndex).toBe(0);
    expect(readSkill({ skill: "BLOOD_BATTLE" }, duelSkillView(game.room, 1, game.engine.skillEngine))).toBeNull();
    game.engine.abortPendingRoomWork(game.room);
  });

  test("千术的目标：对手底牌、已发和未发的公共牌、牌堆；没说换哪张就换小的", () => {
    const room = { communityCards: ["C3", "D9", "HK"] };
    const me = { cards: [CARDS.SA, CARDS.D4] };
    expect(toEngineTarget(room, me, "CHEAT", { zone: "hole", index: 1, own: 0 })).toEqual({ ownIndex: 0, zone: "opponent", index: 1 });
    expect(toEngineTarget(room, me, "CHEAT", { zone: "board", index: 2 })).toEqual({ ownIndex: 1, zone: "community", index: 2 });
    expect(toEngineTarget(room, me, "CHEAT", { zone: "board", index: 3 })).toEqual({ ownIndex: 1, zone: "future", index: 3 });
    expect(toEngineTarget(room, me, "CHEAT", {})).toEqual({ ownIndex: 1, zone: "deck_random" });
    expect(toEngineTarget(room, me, "NULLIFICATION", { zone: "board", index: 0 })).toEqual({ mode: "board", boardIndex: 0 });
  });

  test("每个主动技能都有中英文说明，而且说的是双人的规则", async () => {
    const ids = [...new Set(Object.values(BUILDS).flat(2))];
    const { buildMessages } = require("../game/ai/prompt");
    for (const locale of ["zh-CN", "en-US"]) {
      const game = duel({ build: ["BLOOD_BATTLE"] });
      aiTurn(game);
      const view = { ...game.engine.botView(game.room, 1, getValidActions(game.room, 1)), ...duelSkillView(game.room, 1, game.engine.skillEngine) };
      const active = ids.filter((id) => isActiveSkill(getSkillDefinition(id)));
      const told = JSON.parse(buildMessages({ ...view, skills: active.map((id) => ({ id, cost: 1, usable: true })), passives: ids.filter((id) => !active.includes(id)) }, 0.5, null, locale)[1].content);
      expect(told.skills).toHaveLength(active.length);
      [...told.skills, ...told.alwaysOn].forEach((skill) => expect(skill.effect).toEqual(expect.any(String)));
      expect(told.skills.find((skill) => skill.id === "DEFENSE").effect).toMatch(/减半|halved/);
      game.engine.abortPendingRoomWork(game.room);
    }
  });
});

describe("模型没有回应", () => {
  const everyBuild = Object.values(BUILDS).flat();
  test.each(everyBuild.map((build) => [build.join("+"), build]))("本地机器人接手，带着 %s 打几场不会卡住", async (_name, build) => {
    let used = 0;
    let hands = 0;
    for (let match = 0; match < 3; match += 1) {
      const game = duel({ answer: null, build, human: ["DEEP_BREATH", "BLOOD_BATTLE"] });
      const { engine, room, player, bot, errors } = game;
      const use = jest.spyOn(engine.skillEngine, "requestUse");
      engine.tryStartGame(room);
      let stuck = 0;
      let last = "";
      for (let step = 0; step < 1500 && room.phase !== "game_over"; step += 1) {
        if (room.players[room.currentPlayerIndex] === player && !room.presentationBarrier && !room.skillState?.endgameWindow) {
          const { validActions } = getValidActions(room, 0);
          const pick = validActions[Math.floor(Math.random() * validActions.length)];
          if (pick) engine.handlePlayerAction(room, 0, pick, room.currentBet + 100);
        }
        await pass(700);
        const now = `${room.handNo}|${room.phase}|${room.turnId}|${room.presentationBarrier?.id}`;
        stuck = now === last ? stuck + 1 : 0;
        last = now;
        expect(stuck).toBeLessThan(60);
      }
      expect(errors).toEqual([]);
      expect(room.players.reduce((sum, seat) => sum + seat.chips, room.pot)).toBe(2000);
      used += use.mock.calls.filter(([, who]) => who === bot).length;
      hands += room.handNo;
      engine.abortPendingRoomWork(room);
      use.mockRestore();
    }
    expect(hands).toBeGreaterThan(2);
    if (build.some((id) => ["DEEP_BREATH", "DEFENSE", "STEAL"].includes(id))) expect(used).toBeGreaterThan(0);
  }, 60000);
});
