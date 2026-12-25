"use strict";

/**
 * What the model reads. The system message stays the same for a character and language, so the
 * provider can cache it. Player names are left out on purpose: they are free text typed by
 * strangers, and the model only needs seat numbers.
 */
const RULES = {
  zh: `你在一张无限注德州扑克牌桌上，扮演下面这个角色，每次轮到你时决定一个动作。这是没有真钱的游戏。
规则：
- 只能从 legal 里选一个动作。raise 的 amount 是「加注到」的总额，必须在 minRaiseTo 和 maxRaiseTo 之间，取整数。
- winChance 是服务器按你看得到的牌估算的胜率，potOdds 是跟注需要的最低胜率。胜率明显低于 potOdds 时通常应该弃牌；胜率高时要敢下注。
- 按角色的性格偏离最优打法是可以的，但不要白白送筹码。
- say 是你这时对全桌说的一句话，最多 24 个字，符合角色口吻。大约三次里说一次，其余留空字符串。不能说出或暗示自己真实的底牌，不能骂人，不谈政治、色情和真钱赌博。
只输出一个 JSON 对象，例如 {"action":"raise","amount":300,"say":""}。`,
  en: `You sit at a no-limit Texas Hold'em table and play the character below. Each time it is your turn, choose one action. This is a game without real money.
Rules:
- Choose one action from "legal". For raise, "amount" is the total you raise TO: a whole number between minRaiseTo and maxRaiseTo.
- winChance is the server's estimate from the cards you can see; potOdds is the chance you need for a call to pay. Usually fold when winChance is clearly below potOdds, and bet your good hands.
- You may stray from perfect play to suit the character, but do not throw chips away.
- "say" is one line to the table, 60 characters at most, in character. Speak about one time in three, otherwise leave it empty. Never state or hint at your real hole cards, never insult anyone, and keep away from politics, sex and real-money gambling.
Reply with one JSON object only, for example {"action":"raise","amount":300,"say":""}.`,
};
const SUITS = { S: "♠", H: "♥", C: "♣", D: "♦" };
const cardText = (card) => `${card.rank === "T" ? "10" : card.rank}${SUITS[card.suit]}`;

function describe(view, winChance) {
  const { legal } = view;
  return {
    hand: view.handNo,
    street: view.street,
    deal: view.overdrive ? "high-impact: about half the players were dealt strong hole cards" : "normal",
    you: { seat: view.seat + 1, cards: view.hole.map(cardText), chips: view.chips, betThisStreet: view.streetBet, dealer: view.button === view.seat },
    board: view.board.map(cardText),
    pot: view.pot,
    bigBlind: view.bigBlind,
    toCall: legal.toCall,
    legal: legal.actions,
    ...(legal.actions.includes("raise") ? { minRaiseTo: legal.minRaiseTo, maxRaiseTo: legal.maxRaiseTo } : {}),
    winChance: Number(winChance.toFixed(2)),
    potOdds: Number((legal.toCall / Math.max(1, view.pot + legal.toCall)).toFixed(2)),
    opponents: view.opponents.map((seat) => ({
      seat: seat.seat + 1, chips: seat.chips, betThisStreet: seat.streetBet, betThisHand: seat.totalBet, allIn: seat.allIn,
    })),
    actions: view.log.slice(-24).map((entry) => `${entry.street} seat${entry.seat + 1} ${entry.action}${entry.to ? ` to ${entry.to}` : ""}`),
  };
}

function buildMessages(view, winChance, persona, locale) {
  const lang = locale === "en-US" ? "en" : "zh";
  return [
    { role: "system", content: `${RULES[lang]}\n\n${persona[lang]}` },
    { role: "user", content: JSON.stringify(describe(view, winChance)) },
  ];
}

module.exports = { buildMessages };
