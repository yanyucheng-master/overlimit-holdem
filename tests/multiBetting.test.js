const betting = require("../game/multi/betting");
const { scoreCards, categoryOf } = require("../game/multi/fastEval");
const { pickBestFive, compareEvaluatedHands } = require("../game/handEvaluator");
const { createShuffledDeck } = require("../utils/deck");

/** stacks after blinds have been posted; the button is seat 0 unless given. */
function makeHand(stacks, { button = 0, bigBlind = 50 } = {}) {
  return {
    buttonIndex: button,
    bigBlind,
    currentBet: 0,
    lastRaise: bigBlind,
    seats: stacks.map((chips) => ({ chips, streetBet: 0, totalBet: 0, status: "active", hasActed: false, actedAt: 0 })),
  };
}

function preflop(stacks, options) {
  const hand = makeHand(stacks, options);
  const headsUp = stacks.length === 2;
  const sb = headsUp ? hand.buttonIndex : (hand.buttonIndex + 1) % stacks.length;
  const bb = (sb + 1) % stacks.length;
  betting.postBlind(hand, sb, hand.bigBlind / 2);
  betting.postBlind(hand, bb, hand.bigBlind);
  hand.currentBet = hand.bigBlind;
  return { hand, bb };
}

const act = (hand, index, action, amount) => {
  const done = betting.applyAction(hand, index, action, amount);
  expect(done).toMatchObject({ ok: true });
  return done;
};

describe("多人下注规则", () => {
  test("翻牌前从大盲左手开始，大盲最后还能加注", () => {
    const { hand, bb } = preflop([1000, 1000, 1000, 1000]);
    expect([bb, betting.nextToAct(hand, bb)]).toEqual([2, 3]);
    act(hand, 3, "call");
    act(hand, 0, "call");
    act(hand, 1, "call");
    expect(betting.nextToAct(hand, 1)).toBe(2);
    expect(betting.legalActions(hand, 2)).toMatchObject({ actions: ["fold", "check", "raise", "allin"], toCall: 0, minRaiseTo: 100 });
    act(hand, 2, "check");
    expect(betting.nextToAct(hand, 2)).toBe(-1);
  });

  test("两人时庄家付小盲并先行动，翻牌后大盲先行动", () => {
    const { hand, bb } = preflop([1000, 1000]);
    expect(betting.nextToAct(hand, bb)).toBe(0);
    act(hand, 0, "call");
    act(hand, 1, "check");
    betting.startStreet(hand);
    expect(betting.nextToAct(hand, hand.buttonIndex)).toBe(1);
  });

  test("最小加注等于上一次加注的幅度", () => {
    const { hand } = preflop([1000, 1000, 1000]);
    act(hand, 0, "raise", 175);
    expect(betting.legalActions(hand, 1).minRaiseTo).toBe(300);
    expect(betting.applyAction(hand, 1, "raise", 299)).toEqual({ ok: false, error: "amount" });
    expect(betting.applyAction(hand, 1, "raise", 1001)).toEqual({ ok: false, error: "amount" });
    expect(betting.applyAction(hand, 1, "raise", 300.5)).toEqual({ ok: false, error: "amount" });
    expect(betting.applyAction(hand, 1, "check")).toEqual({ ok: false, error: "illegal" });
    act(hand, 1, "raise", 300);
    expect(betting.legalActions(hand, 2).minRaiseTo).toBe(425);
  });

  test("不足额的全下不让已经行动过的人再加注，还没行动的人可以", () => {
    const hand = makeHand([1000, 1000, 130, 1000]);
    act(hand, 1, "raise", 100);
    act(hand, 2, "allin");
    expect(betting.legalActions(hand, 3)).toMatchObject({ actions: ["fold", "call", "raise", "allin"], toCall: 130, minRaiseTo: 230 });
    act(hand, 3, "call");
    act(hand, 0, "call");
    expect(betting.nextToAct(hand, 0)).toBe(1);
    expect(betting.legalActions(hand, 1)).toMatchObject({ actions: ["fold", "call"], toCall: 30, maxRaiseTo: 0 });
    act(hand, 1, "call");
    expect(betting.nextToAct(hand, 1)).toBe(-1);
  });

  test("几次不足额全下加起来够一次加注时，重新开放加注", () => {
    const hand = makeHand([1000, 1000, 160, 200]);
    act(hand, 1, "raise", 100);
    act(hand, 2, "allin");
    act(hand, 3, "allin");
    act(hand, 0, "fold");
    expect(hand.currentBet).toBe(200);
    // 只有自己还能下注时，没有人可以加注。
    expect(betting.legalActions(hand, 1).actions).toEqual(["fold", "call"]);

    const open = makeHand([1000, 1000, 160, 200]);
    act(open, 1, "raise", 100);
    act(open, 2, "allin");
    act(open, 3, "allin");
    act(open, 0, "call");
    expect(betting.legalActions(open, 1).actions).toEqual(["fold", "call", "raise", "allin"]);
  });

  test("大盲筹码不够付盲注时，其他人仍要跟满一个大盲；只剩一人对他时只跟到他的筹码", () => {
    const { hand, bb } = preflop([1000, 1000, 30]);
    expect(betting.legalActions(hand, betting.nextToAct(hand, bb))).toMatchObject({ toCall: 50, minRaiseTo: 100 });
    act(hand, 0, "fold");
    expect(betting.legalActions(hand, 1)).toMatchObject({ actions: ["fold", "call"], toCall: 5 });
  });

  test("只剩一个人还能下注且已经跟平时，不再问他", () => {
    const hand = makeHand([400, 1000]);
    act(hand, 1, "raise", 400);
    act(hand, 0, "allin");
    expect(betting.nextToAct(hand, 0)).toBe(-1);
    betting.startStreet(hand);
    expect(betting.nextToAct(hand, 0)).toBe(-1);
  });
});

describe("边池", () => {
  test("三个不同筹码的全下：主池、边池分别结算，没人跟的部分退回", () => {
    const hand = makeHand([100, 300, 1000]);
    act(hand, 1, "allin");
    act(hand, 2, "allin");
    act(hand, 0, "allin");
    expect(betting.returnUncalled(hand)).toEqual({ index: 2, amount: 700 });
    expect(betting.buildPots(hand)).toEqual([{ amount: 300, eligible: [0, 1, 2] }, { amount: 400, eligible: [1, 2] }]);
    const pots = betting.payPots(hand, (index) => [30, 20, 10][index]);
    expect(pots.map((pot) => pot.winners)).toEqual([[{ index: 0, amount: 300 }], [{ index: 1, amount: 400 }]]);
    expect(hand.seats.map((seat) => seat.chips)).toEqual([300, 400, 700]);
  });

  test("弃牌的人投入的筹码留在池里，但他不能赢", () => {
    const hand = makeHand([1000, 1000, 1000, 80]);
    act(hand, 1, "raise", 200);
    act(hand, 2, "call");
    act(hand, 3, "allin");
    act(hand, 0, "call");
    betting.startStreet(hand);
    act(hand, 1, "raise", 100);
    act(hand, 2, "call");
    act(hand, 0, "fold");
    expect(betting.buildPots(hand)).toEqual([{ amount: 320, eligible: [1, 2, 3] }, { amount: 560, eligible: [1, 2] }]);
  });

  test("平分时多出的筹码给庄家左手起第一个赢家", () => {
    const hand = makeHand([500, 500, 500], { button: 1 });
    hand.seats.forEach((seat, index) => {
      seat.totalBet = index === 1 ? 25 : 50;
      seat.chips -= seat.totalBet;
    });
    hand.seats[1].status = "folded";
    const [pot] = betting.payPots(hand, () => 1);
    expect(pot.winners).toEqual([{ index: 2, amount: 63 }, { index: 0, amount: 62 }]);
  });
});

/** Slow but obvious settlement: hand out the pot one chip per contributor and level at a time. */
function payByLayers(seats, scores, button) {
  const won = seats.map(() => 0);
  const order = seats.map((_seat, index) => index)
    .sort((a, b) => ((a - button - 1 + seats.length) % seats.length) - ((b - button - 1 + seats.length) % seats.length));
  const live = (index) => ["active", "allin"].includes(seats[index].status);
  const groups = new Map();
  for (let level = 1; level <= Math.max(...seats.map((seat) => seat.totalBet)); level += 1) {
    const payers = order.filter((index) => seats[index].totalBet >= level);
    const claim = payers.filter(live);
    const key = claim.length ? [...claim].sort().join() : [...groups.keys()].at(-1);
    groups.set(key, (groups.get(key) || 0) + payers.length);
  }
  groups.forEach((amount, key) => {
    const claim = order.filter((index) => key.split(",").includes(String(index)));
    const best = Math.max(...claim.map((index) => scores[index]));
    const winners = claim.filter((index) => scores[index] === best);
    for (let chip = 0; chip < amount % winners.length; chip += 1) won[winners[chip]] += 1;
    winners.forEach((index) => { won[index] += Math.floor(amount / winners.length); });
  });
  return won;
}

test("随机打 3000 手：筹码守恒、每手都能结束、结算和逐个筹码分配的结果一致", () => {
  let contested = 0;
  for (let round = 0; round < 3000; round += 1) {
    const count = 2 + (round % 5);
    const stacks = Array.from({ length: count }, () => 5 + Math.floor(Math.random() * (round % 3 ? 400 : 60)));
    const total = stacks.reduce((sum, chips) => sum + chips, 0);
    const { hand, bb } = preflop(stacks, { button: round % count });
    let from = bb;
    for (let street = 0; street < 4 && betting.liveSeats(hand).length > 1; street += 1) {
      if (street) {
        betting.startStreet(hand);
        from = hand.buttonIndex;
      }
      for (let steps = 0; ; steps += 1) {
        expect(steps).toBeLessThan(200);
        const index = betting.nextToAct(hand, from);
        if (index < 0) break;
        const { actions, minRaiseTo, maxRaiseTo } = betting.legalActions(hand, index);
        const action = actions[Math.floor(Math.random() * actions.length)];
        act(hand, index, action, action === "raise" ? minRaiseTo + Math.floor(Math.random() * (maxRaiseTo - minRaiseTo + 1) * Math.random()) : undefined);
        expect(hand.seats.reduce((sum, seat) => sum + seat.chips + seat.totalBet, 0)).toBe(total);
        from = index;
      }
      const matched = hand.seats.filter((seat) => seat.status === "active").map((seat) => seat.totalBet);
      expect(new Set(matched).size).toBeLessThanOrEqual(1);
    }
    betting.returnUncalled(hand);
    const live = betting.liveSeats(hand);
    if (live.length > 1) contested += 1;
    const scores = hand.seats.map(() => Math.floor(Math.random() * 3));
    const expected = payByLayers(hand.seats, scores, hand.buttonIndex);
    const before = hand.seats.map((seat) => seat.chips);
    betting.payPots(hand, (index) => scores[index]);
    expect(hand.seats.map((seat, index) => seat.chips - before[index])).toEqual(expected);
    expect(hand.seats.reduce((sum, seat) => sum + seat.chips, 0)).toBe(total);
  }
  expect(contested).toBeGreaterThan(500);
});

test("快速比牌和正式比牌的结果完全一致（5 到 7 张）", () => {
  for (let round = 0; round < 6000; round += 1) {
    const deck = createShuffledDeck();
    const board = deck.slice(0, 3 + (round % 3));
    const [one, two] = [[...board, deck[10], deck[11]], [...board, deck[12], deck[13]]];
    const [a, b] = [pickBestFive(one), pickBestFive(two)];
    expect(Math.sign(scoreCards(one) - scoreCards(two))).toBe(compareEvaluatedHands(a, b));
    expect(categoryOf(scoreCards(one))).toBe(a.category);
  }
});
