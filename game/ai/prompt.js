"use strict";

/**
 * What the model reads. The system message stays the same for a character and language, so the
 * provider can cache it. Player names are left out on purpose: they are free text typed by
 * strangers, and the model only needs seat numbers. Lines for the table are only asked for
 * while AI speech is switched on (see config.js), so silent players cost no extra words.
 */
const RULES = {
  zh: (speech, skills) => `你在一张无限注德州扑克牌桌上，每次轮到你时决定一个动作。这是没有真钱的游戏。
规则：
- 只能从 legal 里选一个动作。raise 的 amount 是「加注到」的总额，必须在 minRaiseTo 和 maxRaiseTo 之间，取整数。
- winChance 是服务器按你看得到的牌估算的胜率，potOdds 是跟注需要的最低胜率。胜率明显低于 potOdds 时通常应该弃牌；胜率高时要敢下注。
- 可以按自己的打法偏离最优选择，但不要白白送筹码。
${speech ? `- say 是你这时对全桌说的一句话，最多 24 个字，保持自己的说话风格。大约三次里说一次，其余留空字符串。不能说出或暗示自己真实的底牌，不能骂人，不谈政治、色情和真钱赌博。
` : ""}${rulesOf(skills, "zh")}只输出一个 JSON 对象，例如 ${example(speech, skills)}。`,
  en: (speech, skills) => `You sit at a no-limit Texas Hold'em table. Each time it is your turn, choose one action. This is a game without real money.
Rules:
- Choose one action from "legal". For raise, "amount" is the total you raise TO: a whole number between minRaiseTo and maxRaiseTo.
- winChance is the server's estimate from the cards you can see; potOdds is the chance you need for a call to pay. Usually fold when winChance is clearly below potOdds, and bet your good hands.
- You may stray from perfect play to suit your own style, but do not throw chips away.
${speech ? `- "say" is one line to the table, 60 characters at most, in your own manner. Speak about one time in three, otherwise leave it empty. Never state or hint at your real hole cards, never insult anyone, and keep away from politics, sex and real-money gambling.
` : ""}${rulesOf(skills, "en")}Reply with one JSON object only, for example ${example(speech, skills)}.`,
};
const example = (speech, skills) => {
  const extra = `${speech ? ',"say":""' : ""}${skills ? ',"skill":null' : ""}`;
  return `{"action":"raise","amount":300${extra}}`;
};
/** One line per skill, sent only for the skills a player holds. `format` shows how to aim it. */
const TABLE_SKILL_TEXT = {
  LAST_ACT: { zh: "从翻牌起每圈都由你最后行动", en: "you act last on every street from the flop on" },
  BLOOD_BATTLE: { zh: "你本手的输赢翻倍，弃牌也要多付一份；牌很强时用", en: "doubles what you win or lose this hand, and folding costs double; for very strong hands" },
  RESTART: { zh: "两张底牌换成随机新牌；动作在换牌前就要定，适合配 check 或 call", en: "swap both hole cards for random ones; your action is fixed before you see them, so pair it with check or call" },
  RETREAT: { zh: "之后弃牌时拿回本手全部投入；通常和 fold 一起用", en: "when you fold later this hand you take your whole stake back; usually paired with fold" },
  INTEL_ONE: { zh: "看一名对手的随机一张底牌；结果下次轮到你时才看到", en: "see a random hole card of one opponent; you read the result on your next turn", format: '{"id":"INTEL_ONE","seat":2}' },
  BOUNTY: { zh: "指定一名对手：他摊牌输了，赢家多收他 2 个大盲；他赢了你付他 1 个大盲", en: "name an opponent: if they lose at showdown the winner takes 2 more big blinds from them; if they win you pay them 1", format: '{"id":"BOUNTY","seat":2}' },
  OPEN_CARD: { zh: "没弃牌的人各亮一张随机底牌，包括你", en: "everyone still in shows a random hole card, you too" },
  STEAL: { zh: "拿走一名玩家 50 筹码，对方剩余不能少于 200", en: "take 50 chips from a player who has at least 200 left", format: '{"id":"STEAL","seat":2}' },
  SPECTATE: { zh: "你立刻弃牌但留着手牌，最后可以补齐投入直接摊牌；牌不够好又想看看时用。不用再写别的动作", en: "you fold at once but keep your cards, and may pay in at the very end and show down; for hands not worth a bet yet. Your action is ignored" },
  DAGGER: { zh: "花 200 筹码指定一名开手筹码低于 400 的对手：本手结束时他仍低于 400 就出局，剩下的筹码归你。整场一次", en: "pay 200 chips and name an opponent who began the hand below 400: if they are still below 400 when it ends they are out and you get their chips. Once per match", format: '{"id":"DAGGER","seat":2}' },
  TAX: { zh: "每个已经弃牌的人付你 50 筹码；弃牌的人越多越好", en: "everyone who has folded pays you 50 chips; better the more have folded" },
  DESTINY: { zh: "点名一张牌作为河牌；牌在别人手里会失败", en: "name the card that comes on the river; fails if somebody holds it", format: '{"id":"DESTINY","card":"A♠"}' },
  CHEAT: { zh: "用你的一张底牌（own 为 1 或 2）换一名对手的随机一张底牌、一张公共牌，或牌堆里的随机一张", en: "swap one of your hole cards (own is 1 or 2) for a random one of an opponent, for a board card, or for a random card of the deck", format: '{"id":"CHEAT","own":1,"zone":"hole","seat":2} / {"id":"CHEAT","own":1,"zone":"board","index":3} / {"id":"CHEAT","own":1,"zone":"deck"}' },
  NULLIFICATION: { zh: "让一张公共牌对所有人无效，或让一名对手的随机一张底牌无效", en: "strike out a board card for everyone, or a random hole card of one opponent", format: '{"id":"NULLIFICATION","zone":"board","index":3} / {"id":"NULLIFICATION","zone":"hole","seat":2}' },
  INTIMIDATION: { zh: "本手谁都不能弃牌，每人最多投入 200 或 2 个大盲；牌强时用", en: "nobody can fold this hand, and nobody puts in more than 200 or 2 big blinds; for strong hands" },
  FAIRNESS: { zh: "清除本手所有技能效果，被动也一样，之后谁都不能再用；对手的技能对你不利时用", en: "ends every skill effect of this hand, passive ones too, and nobody uses skills any more; for when the skills of others work against you" },
};
/** What works by itself at the multiplayer table. Protocols have a line of their own. */
const TABLE_PASSIVE_TEXT = {
  DESPERATION: { zh: "开手筹码不超过 200 或 4 个大盲时，摊牌赢了 ×3", en: "showdown wins count three times when you start a hand with at most 200 chips or 4 big blinds" },
  DEFENSE: { zh: "摊牌输了自动拿回四分之一的投入", en: "a quarter of your stake comes back when you lose at showdown" },
  COUNTER: { zh: "第一个指定你的技能自动失效，之后本手别人的技能对你无效", en: "the first skill aimed at you fails, and then no skill of others works on you for the hand" },
  PROBE: { zh: "翻牌后别人都弃牌让你赢时，最后弃牌的人多付你 1 个大盲", en: "when everyone folds to you after the flop, the last to fold pays you 1 more big blind" },
  SWEEP: { zh: "摊牌独赢主池时，从每个一起摊牌的人那里多拿 100；拿完剩不到 100 的直接出局", en: "when you alone win the main pot at showdown you take 100 more from everybody who showed down; whoever has 100 or less left is out" },
  ALIEN_CALL: { zh: "每手开始时告诉你一张公共牌", en: "tells you one board card at the start of every hand" },
  INSURANCE: { zh: "筹码归 0 时得到 200，下一手的损失最多补回 300。整场一次", en: "when your chips reach 0 you get 200, and losses of the next hand come back up to 300. Once per match" },
};
/** The two-player table has skills and prices of its own, and the shared ones work differently there. */
const DUEL_SKILL_TEXT = {
  DEEP_BREATH: { zh: "本手不再用别的技能，结束时回 2 点能量", en: "use no other skill this hand and get 2 energy back at the end" },
  RESTART: TABLE_SKILL_TEXT.RESTART,
  DEFENSE: { zh: "没弃牌却输了，损失减半", en: "if you lose without folding, your loss is halved" },
  RETREAT: { zh: "之后弃牌时双方各自拿回本手全部投入；通常和 fold 一起用", en: "when you fold later this hand both of you take your whole stakes back; usually paired with fold" },
  BLOOD_BATTLE: { zh: "本手输赢翻倍；牌很强时用", en: "doubles what is won or lost this hand; for very strong hands" },
  INTEL_ONE: { zh: "看对手的随机一张底牌，或一张还没发的公共牌；结果下次轮到你时才看到", en: "see a random hole card of your opponent, or a board card still to come; you read the result on your next turn", format: '{"id":"INTEL_ONE","zone":"hole"} / {"id":"INTEL_ONE","zone":"board","index":4}' },
  CLAIRVOYANCE: { zh: "看对手现在的能量和本手用过的技能；结果下次轮到你时才看到", en: "see your opponent's energy right now and the skills used this hand; you read the result on your next turn" },
  DESTINY: { zh: "点名一张牌作为河牌；牌在对手手里会失败，能量不退", en: "name the card that comes on the river; fails if your opponent holds it, and the energy is gone", format: '{"id":"DESTINY","card":"A♠"}' },
  CHEAT: { zh: "用你的一张底牌（own 为 1 或 2）换对手的一张底牌、一张公共牌，或牌堆里的随机一张", en: "swap one of your hole cards (own is 1 or 2) for one of your opponent's, for a board card, or for a random card of the deck", format: '{"id":"CHEAT","own":1,"zone":"deck"} / {"id":"CHEAT","own":1,"zone":"board","index":3} / {"id":"CHEAT","own":1,"zone":"hole","index":2}' },
  NULLIFICATION: { zh: "让一张公共牌对双方无效（6 点），或让对手的随机一张底牌无效（7 点）", en: "strike out a board card for both of you (6 energy), or a random hole card of your opponent (7)", format: '{"id":"NULLIFICATION","zone":"board","index":3} / {"id":"NULLIFICATION","zone":"hole"}' },
  INTIMIDATION: { zh: "本手谁都不能弃牌，每人最多投入 500，输赢封顶 800；牌强时用", en: "nobody can fold this hand, stakes stop at 500 each and at most 800 changes hands; for strong hands" },
  COUNTER: { zh: "埋伏：对手本手下一个主动技能失效，之后不能再用技能", en: "an ambush: your opponent's next active skill this hand fails and locks their skills" },
  FAIRNESS: { zh: "清除双方未结算的技能效果，本手都不能再用技能，也不回能量；对手已经用了厉害的技能时用", en: "clears every skill effect not yet settled, then nobody uses skills or recovers energy this hand; for when your opponent has a strong effect running" },
  DEAD_END: { zh: "立刻全押，对手本手不能再用技能；对手弃牌时你的净赢 ×3。不用再写别的动作", en: "you go all in at once and your opponent's skills are locked; if they fold you win three times the net. Your action is ignored" },
  PROBE: { zh: "对手本手弃牌时你多赢 50", en: "you win 50 more if your opponent folds this hand" },
  DISGUISE: { zh: "本手对手看不到筹码和下注的数字", en: "your opponent cannot see any chip or bet amounts this hand" },
  STEAL: { zh: "从对手剩余筹码里拿走最多 75", en: "take up to 75 chips from your opponent's stack" },
  ENDGAME: { zh: "停止下注直接摊牌，没收对手多投的部分；牌很强时用。不用再写别的动作", en: "betting stops, you keep whatever your opponent bet beyond your stake, and the hand goes to showdown; for very strong hands. Your action is ignored" },
};
/** What works by itself. Only told at the two-player table, where the build is known from the start. */
const PASSIVE_TEXT = {
  TOP_SECRET: { zh: "有人动你的底牌时自动付 3 点挡住", en: "pays 3 energy by itself to stop anyone touching your hole cards" },
  DESPERATION: { zh: "开手筹码不超过 200 时，赢了 ×3", en: "wins count three times when you start a hand with 200 chips or fewer" },
  FORTUNE: { zh: "有时自动花能量换来更好的牌", en: "sometimes spends energy by itself for better cards" },
  RECYCLE: { zh: "失败的技能退一半能量", en: "half the energy of a failed skill comes back" },
};
const PROTOCOL_TEXT = { zh: "摊牌正好以这种牌型赢时 ×2", en: "wins count twice when you win at showdown with exactly this hand" };
const DUEL_RULES_TEXT = {
  zh: `- 这一桌有技能。skills 是你现在能用的，cost 是要花的能量。想用时把它写进 skill，先生效，再执行 action；不用就写 null。没有好处就不要用，能量可以留到以后。座位号和公共牌位置都从 1 开始数。
`,
  en: `- This table has skills. "skills" lists those you can use now and what they cost in energy. To use one put it in "skill": it takes effect first, then your action. Otherwise write null. Do not use a skill for its own sake, energy keeps. Seats and board places are counted from 1.
`,
};
const TABLE_RULES_TEXT = {
  zh: `- 这一桌有技能。每人最多带一个被动和一个主动技能，所有人都看得到。skills 是你现在能用的主动技能，用完要冷却几手。想用时把它写进 skill，先生效，再执行 action；不用就写 null。alwaysOn 会自动生效。对手的技能写在 skills 里，resting 是还要冷却的手数。座位号和公共牌位置都从 1 开始数。
`,
  en: `- This table has skills. Everybody holds at most one passive and one active skill, for all to see. "skills" lists the active one you can use now; after a use it rests for some hands. To use it put it in "skill": it takes effect first, then your action. Otherwise write null. "alwaysOn" works by itself. The skills of your opponents are listed with them, "resting" is the number of hands they cannot be used. Seats and board places are counted from 1.
`,
};
const rulesOf = (skills, lang) => (skills ? (skills === "duel" ? DUEL_RULES_TEXT : TABLE_RULES_TEXT)[lang] : "");
const SUITS = { S: "♠", H: "♥", C: "♣", D: "♦" };
const codeText = (code) => `${code[1] === "T" ? "10" : code[1]}${SUITS[code[0]]}`;
const cardText = (card) => `${card.rank === "T" ? "10" : card.rank}${SUITS[card.suit]}`;

/** Usable skills and what this seat has found out. Empty at a table without skills. */
function describeSkills(view, lang) {
  if (!view.skills) return {};
  const texts = view.duel ? DUEL_SKILL_TEXT : TABLE_SKILL_TEXT;
  const always = view.duel ? view.passives : view.skills.filter((skill) => skill.passive && !view.sealed).map((skill) => skill.id);
  const ownTexts = view.duel ? PASSIVE_TEXT : TABLE_PASSIVE_TEXT;
  return {
    ...(view.duel ? { energy: view.energy } : {}),
    skills: view.skills.filter((skill) => skill.usable).map(({ id, cost }) => ({ id, ...(view.duel ? { cost } : {}), effect: texts[id][lang], ...(texts[id].format ? { format: texts[id].format } : {}) })),
    ...(always?.length ? { alwaysOn: always.map((id) => ({ id, effect: (ownTexts[id] || PROTOCOL_TEXT)[lang] })) } : {}),
    ...(view.cap ? { nobodyCanFold: true, mostAnyoneMayPutIn: view.cap } : {}),
    ...(view.marks.length ? { inEffect: view.marks.map((mark) => `seat${mark.seat + 1} ${mark.id}`) } : {}),
    ...(view.knownBoard.length ? { boardCardsYouSaw: view.knownBoard.map(({ index, card }) => `${index + 1}: ${codeText(card)}`) } : {}),
    ...(Object.keys(view.knownHoles).length ? { holeCardsYouSaw: Object.entries(view.knownHoles).map(([seat, cards]) => `seat${Number(seat) + 1}: ${cards.map(codeText).join(" ")}`) } : {}),
    ...(view.reads?.length ? { skillsYouSaw: view.reads.map((read) => `seat${read.target + 1}: energy ${read.energy}, ${read.skills.join(" ") || "none"}`) } : {}),
  };
}

/** What everybody can see of an opponent's skills. In a 1v1 match: energy as of the last hand, skills seen in use. */
function describeRival(view, seat) {
  const facts = view.rivals?.find((rival) => rival.seat === seat);
  if (!facts) return {};
  if (view.duel) return { energyAfterLastHand: facts.energy, ...(facts.known.length ? { knownSkills: facts.known } : {}) };
  return facts.skills.length ? { skills: facts.skills.map(({ id, left }) => (left ? { id, resting: left } : { id })) } : {};
}

/** Under a Disguise the player sees that there was betting, but no amounts at all. */
function describeHidden(view, winChance, lang) {
  const { legal } = view;
  return {
    hand: view.handNo,
    street: view.street,
    note: lang === "en" ? "Your opponent hid all chip and bet amounts this hand. For a raise, name any total; it is fitted to the limits."
      : "对手让你本手看不到筹码和下注的数字。加注时随意写一个总额，会自动调整到允许范围。",
    you: { seat: view.seat + 1, cards: view.hole.map(cardText), dealer: view.button === view.seat },
    board: view.board.map(cardText),
    legal: legal.actions,
    winChance: Number(winChance.toFixed(2)),
    opponents: view.opponents.map((seat) => ({ seat: seat.seat + 1, ...describeRival(view, seat.seat) })),
    ...describeSkills(view, lang),
    actions: view.log.slice(-24).map((entry) => `${entry.street} seat${entry.seat + 1} ${entry.action}`),
  };
}

function describe(view, winChance, lang) {
  if (view.chipsHidden) return describeHidden(view, winChance, lang);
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
      seat: seat.seat + 1, chips: seat.chips, betThisStreet: seat.streetBet, betThisHand: seat.totalBet, allIn: seat.allIn, ...describeRival(view, seat.seat),
    })),
    ...describeSkills(view, lang),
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
    { role: "system", content: `${RULES[lang](speech, view.skills ? (view.duel ? "duel" : "table") : "")}${self}` },
    { role: "user", content: JSON.stringify(describe(view, winChance, lang)) },
  ];
}

function buildNamingMessages(count, locale, speech = false) {
  return [{ role: "user", content: NAMING[langOf(locale)](count, speech) }];
}

module.exports = { buildMessages, buildNamingMessages };
