"use strict";

const { SKILL_RULES, TABLE_SKILLS, PROTOCOLS, BIG_SKILLS, draftRules } = require("./catalog");

const PROTOCOL = "PROTOCOL";
const holds = (seat, test) => seat.skills.some((held) => test(TABLE_SKILLS[held.id]));

function shuffled(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Everything this seat could be offered now, protocols counted as one kind. */
function kindsFor(table, seat, takenBig) {
  const alive = table.seats.filter((other) => other.chips > 0);
  const average = alive.reduce((sum, other) => sum + other.chips, 0) / Math.max(1, alive.length);
  const heldIds = new Set(seat.skills.map((held) => held.id));
  const fits = (skill) => {
    if (skill.protocol || heldIds.has(skill.id) || skill.id === seat.lastExpired) return false;
    if (skill.big) return !takenBig.has(skill.id) && !holds(seat, (held) => held.big);
    if (skill.id === "DESPERATION") return seat.chips < average / 2;
    // Between the last two there is nobody left to bet on.
    if (skill.id === "SIDE_BET") return alive.length > 2;
    return true;
  };
  const kinds = Object.values(TABLE_SKILLS).filter(fits).map((skill) => skill.id);
  if (!holds(seat, (held) => held.protocol)) kinds.push(PROTOCOL);
  return kinds;
}

/**
 * Three offers for everybody with chips. A big skill exists once: it is not offered while
 * somebody holds it, and never to two players in the same draft. One big skill per offer at
 * most, so an offer always holds something the opening energy can pay for.
 */
function dealOffers(table, random = Math.random) {
  const takenBig = new Set(table.seats.flatMap((seat) => (seat.skills || []).map((held) => held.id)).filter((id) => BIG_SKILLS.includes(id)));
  const protocols = PROTOCOLS[table.gameMode] || PROTOCOLS.standard;
  table.seats.forEach((seat) => { seat.offer = null; });
  const waiting = table.seats.filter((seat) => seat.chips > 0 && seat.skills.length < SKILL_RULES.MAX_HELD);
  shuffled(waiting, random).forEach((seat) => {
    const offer = [];
    let big = false;
    for (const kind of shuffled(kindsFor(table, seat, takenBig), random)) {
      if (offer.length === SKILL_RULES.OFFERS) break;
      if (kind === PROTOCOL) {
        const free = protocols.filter((id) => id !== seat.lastExpired);
        offer.push(free[Math.min(free.length - 1, Math.floor(random() * free.length))]);
      } else if (!TABLE_SKILLS[kind].big) {
        offer.push(kind);
      } else if (!big) {
        big = true;
        takenBig.add(kind);
        offer.push(kind);
      }
    }
    seat.offer = offer;
  });
}

/** Takes offer number `at`. The skill lasts from the coming hand on. */
function pick(table, seat, at) {
  const id = seat.offer?.[at];
  if (!id) return null;
  const firstHand = table.handNo + 1;
  seat.skills.push({ id, until: firstHand + draftRules(table.gameMode).keep - 1 });
  seat.offer = null;
  return id;
}

/** Called when a hand is over: skills that have lasted their hands leave. */
function expire(table) {
  table.seats.forEach((seat) => {
    const gone = seat.chips > 0 ? seat.skills.filter((held) => held.until <= table.handNo) : seat.skills;
    if (gone.length) seat.lastExpired = gone[gone.length - 1].id;
    seat.skills = seat.skills.filter((held) => !gone.includes(held));
    seat.openSkills = seat.openSkills.filter((id) => holds(seat, (held) => held.id === id));
  });
}

module.exports = { dealOffers, pick, expire };
