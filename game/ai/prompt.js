"use strict";

/**
 * What the model reads. The system message stays the same for a character and language, so the
 * provider can cache it. Player names are left out on purpose: they are free text typed by
 * strangers, and the model only needs seat numbers. Lines for the table are only asked for
 * while AI speech is switched on (see config.js), so silent players cost no extra words.
 */
const RULES = {
  zh: (speech) => `你在一张无限注德州扑克牌桌上，每次轮到你时决定一个动作。这是没有真钱的游戏。
规则：
- 只能从 legal 里选一个动作。raise 的 amount 是「加注到」的总额，必须在 minRaiseTo 和 maxRaiseTo 之间，取整数。
- winChance 是服务器按你看得到的牌估算的胜率，potOdds 是跟注需要的最低胜率。胜率明显低于 potOdds 时通常应该弃牌；胜率高时要敢下注。
- 可以按自己的打法偏离最优选择，但不要白白送筹码。
${speech ? `- say 是你这时对全桌说的一句话，最多 24 个字，保持自己的说话风格。大约三次里说一次，其余留空字符串。不能说出或暗示自己真实的底牌，不能骂人，不谈政治、色情和真钱赌博。
` : ""}只输出一个 JSON 对象，例如 ${example(speech)}。`,
  en: (speech) => `You sit at a no-limit Texas Hold'em table. Each time it is your turn, choose one action. This is a game without real money.
Rules:
- Choose one action from "legal". For raise, "amount" is the total you raise TO: a whole number between minRaiseTo and maxRaiseTo.
- winChance is the server's estimate from the cards you can see; potOdds is the chance you need for a call to pay. Usually fold when winChance is clearly below potOdds, and bet your good hands.
- You may stray from perfect play to suit your own style, but do not throw chips away.
${speech ? `- "say" is one line to the table, 60 characters at most, in your own manner. Speak about one time in three, otherwise leave it empty. Never state or hint at your real hole cards, never insult anyone, and keep away from politics, sex and real-money gambling.
` : ""}Reply with one JSON object only, for example ${example(speech)}.`,
};
const example = (speech) => (speech ? '{"action":"raise","amount":300,"say":""}' : '{"action":"raise","amount":300}');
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

/** How each playing style is told to the model. The local bot that stands in plays the same style. */
const STYLE_TEXT = {
  steady: { zh: "稳健均衡，按胜率和赔率行动", en: "sound and balanced, guided by the odds" },
  careful: { zh: "只打好牌，很少诈唬，下重注多半是真有货", en: "few hands, rare bluffs, big bets mean big hands" },
  bold: { zh: "喜欢加注施压，经常诈唬", en: "loves to raise, apply pressure and bluff" },
  loose: { zh: "什么牌都想跟进去看看，很少主动加注", en: "likes to call and see what happens, seldom raises" },
  tricky: { zh: "爱设陷阱，好牌装弱，烂牌装强", en: "sets traps: strong hands played meekly, weak ones proudly" },
};

const NAMING = {
  zh: (count, speech) => `你将和真人一起坐上一张没有真钱的德州扑克牌桌。请给自己起 ${count} 个不同的牌桌昵称，每个配一种打法${speech ? "和一种说话风格" : ""}，像 ${count} 个不同的人。
- name：2 到 6 个汉字，有个性、好念。不用真实人物、品牌或模型的名字，不带编号，不涉及政治、色情和脏话。
- style：从 ${Object.keys(STYLE_TEXT).join("、")} 里选一个，尽量各不相同。
${speech ? "- voice：一句话描述说话风格，20 字以内。\n" : ""}只输出一个 JSON 对象：${players(speech)}`,
  en: (count, speech) => `You are about to join people at a Texas Hold'em table played without real money. Give yourself ${count} different table nicknames, each with a playing style${speech ? " and a way of talking" : ""}, like ${count} different people.
- "name": 3 to 14 letters, characterful and easy to say. No real people, brands or model names, no numbering, nothing political, sexual or rude.
- "style": one of ${Object.keys(STYLE_TEXT).join(", ")}; vary them as much as you can.
${speech ? '- "voice": the way of talking in one short sentence, 60 characters at most.\n' : ""}Reply with one JSON object only: ${players(speech)}`,
};
const players = (speech) => (speech ? '{"players":[{"name":"","style":"","voice":""}]}' : '{"players":[{"name":"","style":""}]}');

const langOf = (locale) => (locale === "en-US" ? "en" : "zh");

function buildMessages(view, winChance, character, locale, speech = false) {
  const lang = langOf(locale);
  const voice = speech && character?.voice;
  const self = !character ? ""
    : lang === "en" ? `\n\nYou call yourself "${character.name}". Playing style: ${STYLE_TEXT[character.style].en}.${voice ? ` Way of talking: ${voice}` : ""}`
      : `\n\n你给自己起的名字是「${character.name}」。打法：${STYLE_TEXT[character.style].zh}。${voice ? `说话风格：${voice}` : ""}`;
  return [
    { role: "system", content: `${RULES[lang](speech)}${self}` },
    { role: "user", content: JSON.stringify(describe(view, winChance)) },
  ];
}

function buildNamingMessages(count, locale, speech = false) {
  return [{ role: "user", content: NAMING[langOf(locale)](count, speech) }];
}

module.exports = { buildMessages, buildNamingMessages };
