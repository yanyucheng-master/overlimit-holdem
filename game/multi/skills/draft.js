"use strict";

const { SKILL_RULES, TABLE_SKILLS, PROTOCOLS, draftSlot } = require("./catalog");

const PROTOCOL = "PROTOCOL";
const slotOf = (id) => (TABLE_SKILLS[id].passive ? "passive" : "active");

function shuffled(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Everything this seat could be offered for the place, protocols counted as one kind. */
function kindsFor(table, seat, slot, takenBig) {
  const alive = table.seats.filter((other) => other.chips > 0);
  const average = alive.reduce((sum, other) => sum + other.chips, 0) / Math.max(1, alive.length);
  const fits = (skill) => {
    if (skill.protocol || slotOf(skill.id) !== slot || seat.skills.some((held) => held.id === skill.id)) return false;
    if (skill.big) return !takenBig.has(skill.id);
    if (skill.once && seat.spent.includes(skill.id)) return false;
    if (skill.crowd && alive.length < 3) return false;
    return skill.id !== "DESPERATION" || seat.chips < average / 2;
  };
  const kinds = Object.values(TABLE_SKILLS).filter(fits).map((skill) => skill.id);
  return slot === "passive" ? [...kinds, PROTOCOL] : kinds;
}

/**
 * Three offers for everybody with chips, all for the same place. A big skill exists once: it is not
 * offered while somebody holds it, and never to two players in the same draft. One big skill per
 * offer at most, so there is always something else to choose.
 */
function dealOffers(table, random = Math.random) {
  const slot = draftSlot(table.gameMode, table.handNo + 1);
  const takenBig = new Set(table.seats.flatMap((seat) => seat.skills.map((held) => held.id)).filter((id) => TABLE_SKILLS[id].big));
  const protocols = PROTOCOLS[table.gameMode] || PROTOCOLS.standard;
  table.seats.forEach((seat) => { seat.offer = null; });
  shuffled(table.seats.filter((seat) => seat.chips > 0), random).forEach((seat) => {
    const offer = [];
    let big = false;
    for (const kind of shuffled(kindsFor(table, seat, slot, takenBig), random)) {
      if (offer.length === SKILL_RULES.OFFERS) break;
      if (kind === PROTOCOL) {
        const free = protocols.filter((id) => !seat.skills.some((held) => held.id === id));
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

/** Takes offer number `at`. It pushes out what was in its place. `ready`: the first hand it can be used. */
function pick(table, seat, at) {
  const id = seat.offer?.[at];
  if (!id) return null;
  const firstHand = table.handNo + 1;
  const slot = slotOf(id);
  seat.skills = [...seat.skills.filter((held) => slotOf(held.id) !== slot), { id, ready: firstHand + (TABLE_SKILLS[id].big ? SKILL_RULES.BIG_WARM_UP : 0) }]
    .sort((a, b) => Number(TABLE_SKILLS[a.id].passive) - Number(TABLE_SKILLS[b.id].passive));
  seat.offer = null;
  return id;
}

/** Called when a hand is over: who is out holds nothing any more. */
function clearOut(table) {
  table.seats.forEach((seat) => { if (!seat.chips) seat.skills = []; });
}

module.exports = { dealOffers, pick, clearOut };
