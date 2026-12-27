"use strict";

/**
 * Bots playing whole multiplayer matches through the real table engine, without the clock.
 *
 *   node scripts/simulate-table-skills.js draft 6 standard 400
 *     Everybody drafts as in a real match: length of a match and how often each skill is used.
 *   node scripts/simulate-table-skills.js solo 6 standard 400 BLOOD_BATTLE,DEFENSE
 *     One seat holds each named skill for the whole match (a big one until it is used) and nobody
 *     else has any; SKILL_A+SKILL_B gives it both. Prints its share of wins against the even
 *     share. Without a list: every skill in turn.
 */
const { TableManager } = require("../game/multi/tableManager");
const { TableEngine } = require("../game/multi/tableEngine");
const { TABLE_SKILLS } = require("../game/multi/skills/catalog");
const drafts = require("../game/multi/skills/draft");

const quiet = { info() {}, warn() {}, error(_area, _text, details) { throw new Error(details?.error || "engine error"); } };

class FastEngine extends TableEngine {
  constructor(options) {
    super(options);
    this.queue = null;
  }

  later(_table, _ms, run) { this.queue = run; }

  sendState(table, event) { this.onEvent?.(table, event); }

  sendPrivately(table, seat, event) { if (event) this.onEvent?.(table, event, seat); }
}

function playMatch({ seats, gameMode, skillsOn, prepare, onEvent }) {
  const tables = new TableManager({ logger: quiet });
  const engine = new FastEngine({ io: { to: () => ({ emit() {} }) }, tables, logger: quiet });
  engine.onEvent = onEvent;
  const table = tables.createTable({ gameMode, maxSeats: 7, skillsOn });
  for (let i = 0; i < seats; i += 1) tables.addBot(table);
  // The engine pauses a table nobody is at, so somebody without chips watches from the last seat.
  tables.addHuman(table, { name: "watcher", playerId: "W", socketId: "w" });
  table.hostId = "W";
  engine.beginHand = function beginHand(target) {
    const watcher = target.seats[seats];
    if (!target.handNo && !watcher.place) {
      watcher.chips = 0;
      watcher.place = seats + 1;
      target.startSeats = seats;
      target.bigBlindIndex = Math.floor(Math.random() * seats);
      prepare?.(target);
    }
    TableEngine.prototype.beginHand.call(this, target);
  };
  engine.start(table, "W");
  for (let steps = 0; table.phase !== "game_over"; steps += 1) {
    if (steps > 200_000 || !engine.queue) throw new Error(`match does not end: ${table.phase}, hand ${table.handNo}`);
    const run = engine.queue;
    engine.queue = null;
    run();
  }
  return { hands: table.handNo, winner: table.seats.findIndex((seat) => seat.place === 1), table };
}

const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const percent = (part, all) => `${((100 * part) / Math.max(1, all)).toFixed(1)}%`;

function runDraft(seats, gameMode, matches) {
  const used = {};
  const hands = [];
  const failed = {};
  let lines = 0;
  let total = 0;
  for (let i = 0; i < matches; i += 1) {
    const match = playMatch({ seats, gameMode, skillsOn: true, onEvent: (table, event) => {
      if (!["skill", "own_skill"].includes(event?.type)) {
        if (event?.type === "result") lines += table.result.skills.length;
        return;
      }
      if (event.type === "own_skill" && event.open) return;
      used[event.skill] = (used[event.skill] || 0) + 1;
      if (event.status === "FAILED") failed[event.skill] = (failed[event.skill] || 0) + 1;
    } });
    hands.push(match.hands);
    total += match.hands;
  }
  console.log(`${seats} players, ${gameMode}: median ${middle(hands)} hands, ${(lines / total).toFixed(2)} result lines per hand`);
  Object.entries(used).sort((a, b) => b[1] - a[1]).forEach(([id, count]) => (
    console.log(`  ${id.padEnd(14)} ${(count / matches).toFixed(2)} per match${failed[id] ? `, failed ${percent(failed[id], count)}` : ""}`)));
}

function runSolo(seats, gameMode, matches, ids) {
  const keep = drafts.dealOffers;
  drafts.dealOffers = (table) => table.seats.forEach((seat) => { seat.offer = null; });
  const width = (share) => 196 * Math.sqrt((share * (1 - share)) / matches);
  ids.forEach((id) => {
    const wanted = id === "none" ? [] : id.split("+");
    let wins = 0;
    let uses = 0;
    const hands = [];
    for (let i = 0; i < matches; i += 1) {
      const match = playMatch({
        seats,
        gameMode,
        skillsOn: true,
        prepare: (table) => {
          table.lone = table.seats[0];
          table.lone.skills = wanted.map((skill) => ({ id: skill, until: Infinity }));
        },
        onEvent: (table, event) => {
          if (event?.type === "own_skill" || event?.type === "skill") uses += event.seat === 0 && !(event.type === "own_skill" && event.open) ? 1 : 0;
        },
      });
      hands.push(match.hands);
      if (match.winner === 0) wins += 1;
    }
    const share = wins / matches;
    console.log(`${seats} ${gameMode} ${id.padEnd(34)} wins ${percent(wins, matches)} ±${width(share).toFixed(1)} (even ${percent(1, seats)}), ${(uses / matches).toFixed(1)} uses, median ${middle(hands)} hands`);
  });
  drafts.dealOffers = keep;
}

const [kind = "draft", seats = "6", gameMode = "standard", matches = "200", list = ""] = process.argv.slice(2);
if (kind === "solo") runSolo(Number(seats), gameMode, Number(matches), list ? list.split(",") : ["none", ...Object.keys(TABLE_SKILLS)]);
else runDraft(Number(seats), gameMode, Number(matches));
