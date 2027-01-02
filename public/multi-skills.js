/**
 * Skills on the multiplayer table: the draft, your two skills, choosing a target, what stands
 * beside the other seats, and which effect to play. multi-table.js owns the table and calls in
 * here with every state from the server; rules and secrecy are the server's business.
 *
 * A spectator of a 1v1 match looks at it through the same page (`duel`). Only there is energy.
 */
(function initMultiSkills() {
  "use strict";

  const $ = byId;
  const SUITS = ["S", "H", "C", "D"];
  const RANKS = [..."AKQJT98765432"];
  const TARGETED = new Set(["INTEL_ONE", "NULLIFICATION", "BOUNTY", "DESTINY", "CHEAT", "STEAL", "DAGGER"]);
  /** Skills that are aimed at one other player and nothing else. */
  const AT_RIVAL = new Set(["INTEL_ONE", "BOUNTY", "STEAL", "DAGGER"]);

  // The 1v1 skills have their own texts, also where the name is the same.
  let duel = false;
  const copy = (id, field) => (duel ? skillCopy(id, field === "text" ? "shortDescription" : field) : t(`multi.sk.${id}.${field}`));
  const skillName = (id) => copy(id, "name");
  const names = (ids) => (ids.length ? listJoin(ids.map(skillName)) : t("multi.none"));
  const cardOf = (code) => ({ code, suit: code[0], rank: code[1], value: "23456789TJQKA".indexOf(code[1]) + 2 });
  const cardText = (code) => `${suitText(code[0])}${code[1] === "T" ? "10" : code[1]}`;
  const icon = (id) => window.OverlimitIcons.skill(id);
  const picture = (id) => window.OverlimitIcons.picture(id);
  const isLive = (seat) => seat.status === "active" || seat.status === "allin";

  /** `table()` is the last state, the rest are helpers of multi-table.js. */
  function create({ table, ask, seatName, amount, make, placeOf, podOf }) {
    const ui = {
      box: $("mt-skills"), bar: $("mt-skill-bar"), effects: $("mt-skill-effects"), meter: $("mt-energy-row"), energy: $("mt-energy"), cap: $("mt-energy-cap"), pips: $("mt-energy-pips"),
      draft: $("mt-draft-modal"), draftTitle: $("mt-draft-title"), offers: $("mt-draft-offers"), draftNote: $("mt-draft-note"), draftClock: $("mt-draft-clock"),
      target: $("mt-target-modal"), targetBadge: $("mt-target-badge"), targetTitle: $("mt-target-title"), targetText: $("mt-target-text"), targetFacts: $("mt-target-facts"), targetBody: $("mt-target-body"),
      held: $("mt-held-modal"), heldTitle: $("mt-held-title"), heldList: $("mt-held-list"),
    };
    let open = null; // the skill whose dialog is up: { id, own }
    let picked = ""; // what you took in the draft that is still running
    let sent = false;
    let draftTimer = 0;
    let fx = null;
    let fxSeats = { self: null, opponent: null };
    let looking = ""; // the player whose skills are open

    const me = () => table().seats[table().you];
    const mine = (id) => table().magic?.skills.find((skill) => skill.id === id) || null;
    const nameOf = (index) => seatName(table().seats[index]);

    // —— Draft ——

    function renderDraft() {
      const { draft } = table();
      const choosing = Boolean(draft && !me().place && (draft.offer || picked));
      if (!draft) picked = "";
      setModalVisible(ui.draft, choosing);
      clearInterval(draftTimer);
      if (!choosing) return;
      if (draft.offer && ui.offers.dataset.offer !== `${draft.startedAt}|${draft.offer}|${currentLocale()}`) {
        ui.offers.dataset.offer = `${draft.startedAt}|${draft.offer}|${currentLocale()}`;
        sent = false;
        ui.offers.replaceChildren(...draft.offer.map(offerCard));
      }
      [...ui.offers.children].forEach((node) => {
        node.disabled = !draft.offer || sent;
        node.classList.toggle("is-picked", node.dataset.skill === picked);
      });
      ui.draftTitle.textContent = t(`multi.draftTitle.${draft.slot}`);
      const old = me().magic.skills.find((held) => table().skillInfo[held.id].passive === (draft.slot === "passive"));
      ui.draftNote.textContent = draft.offer ? (old ? t("multi.draftSwap", { name: skillName(old.id) }) : t("multi.draftNote"))
        : draft.waiting ? t("multi.draftWait", { count: draft.waiting }) : t("multi.draftDone");
      const tick = () => {
        const left = Math.max(0, Math.ceil((draft.deadline - Date.now() - api.clockOffset) / 1000));
        ui.draftClock.textContent = draft.offer ? String(left) : "";
        ui.draftClock.classList.toggle("urgent", left <= 4);
      };
      tick();
      draftTimer = setInterval(tick, 250);
    }

    function offerCard(id, at) {
      const node = paintSkill(make("button", "mt-offer"), id);
      node.type = "button";
      node.dataset.skill = id;
      const badge = make("span", "skill-badge");
      badge.innerHTML = picture(id);
      const facts = make("small", "mt-offer-cost", kindText(table().skillInfo[id]));
      const head = make("span", "mt-offer-head");
      head.append(badge, make("strong", "", skillName(id)), facts);
      node.append(head, make("span", "mt-offer-text", copy(id, "text")));
      node.addEventListener("click", async () => {
        if (sent) return;
        sent = true;
        picked = id;
        renderDraft();
        const answer = await ask("table:pick", { at });
        if (!answer.ok) {
          sent = false;
          if (!table()?.draft || table().draft.offer) picked = "";
          if (table()) renderDraft();
        }
      });
      return node;
    }

    // —— Your skills ——

    function renderBar() {
      const { magic } = table();
      const { skills } = magic;
      ui.meter.classList.toggle("hidden", !duel);
      if (duel) {
        const { energy, cap } = magic;
        rollNumber(ui.energy, energy, String);
        ui.cap.textContent = `/${cap}`;
        if (ui.pips.children.length !== cap) ui.pips.replaceChildren(...Array.from({ length: cap }, () => make("i")));
        [...ui.pips.children].forEach((pip, at) => pip.classList.toggle("is-on", at < energy));
      }
      const signature = [currentLocale(), table().you, duel, magic.sealed, socket.connected, ...skills.map((skill) => [skill.id, skill.left, skill.usable, skill.why])].join("|");
      if (ui.bar.dataset.signature === signature) return;
      ui.bar.dataset.signature = signature;
      ui.bar.replaceChildren(...skills.map(skillTile));
      if (!skills.length) ui.bar.append(make("p", "mt-skill-none", t(table().watcher && table().gallery.secret ? "watch.noneKnown" : "multi.noSkills")));
    }

    function nameTag(id) {
      const node = make("span", "skill-use-name");
      const short = `multi.sk.${id}.tile`;
      node.append(make("span", "", skillName(id)));
      node.dataset.tile = !duel && window.OverlimitI18n.has(short) ? t(short) : skillName(id).replace(/ Protocol$|^协议[^\u4e00-\u9fff]*/, "");
      return node;
    }

    /** What kind of skill it is, and how long it rests after a use. */
    const kindText = ({ passive, big, once, rest }) => t(`multi.kind.${big ? "big" : once ? (passive ? "passiveOnce" : "activeOnce") : rest ? (passive ? "passiveRest" : "activeRest") : "passive"}`, { count: rest });
    const costText = ({ cost, passive }) => (passive ? t("multi.passive") : t("multi.cost", { cost }));
    // To a spectator the tiles say what a player holds, not what can be pressed.
    const stateText = (skill) => {
      if (duel) return skill.passive ? t("multi.passive") : "";
      if (table().magic.sealed) return t("multi.why.sealed");
      if (skill.left) return t("multi.restLeft", { count: skill.left });
      return skill.passive ? t("multi.passive") : table().watcher ? t("multi.ready") : skill.usable ? t("multi.use") : t(`multi.why.${skill.why}`);
    };

    function skillTile(skill) {
      const slot = paintSkill(make("div", "skill-slot"), skill.id);
      const button = make("button", `skill-use-btn is-${skill.passive ? "passive" : "active"}`);
      button.type = "button";
      button.dataset.mtSkill = skill.id;
      button.classList.toggle("is-ready", skill.usable && socket.connected);
      button.classList.toggle("is-armed", table().seats[table().you].magic.marks.includes(skill.id));
      button.classList.toggle("is-resting", Boolean(skill.left));
      const art = make("span", "skill-use-art");
      art.innerHTML = picture(skill.id);
      button.append(art, nameTag(skill.id));
      if (duel && !skill.passive) button.append(make("span", "skill-use-cost", String(skill.cost)));
      if (skill.left) button.append(make("span", "mt-rest", String(skill.left)));
      button.title = stateText(skill);
      button.setAttribute("aria-label", [skillName(skill.id), button.title].filter(Boolean).join(", "));
      button.addEventListener("click", () => press(skill.id));
      const about = make("button", "skill-zoom-button");
      about.type = "button";
      about.innerHTML = window.OverlimitIcons.ui("info");
      about.setAttribute("aria-label", t("multi.about", { name: skillName(skill.id) }));
      about.addEventListener("click", () => openDialog(skill.id, true));
      slot.append(button, about);
      return slot;
    }

    /** One press uses a skill that needs no target. Anything else opens its dialog. */
    function press(id) {
      const skill = mine(id);
      if (!skill) return;
      if (table().watcher) openDialog(id, true);
      else if (skill.usable && !TARGETED.has(id)) use(id);
      else openDialog(id);
    }

    async function use(id, target) {
      closeDialog();
      ensureAudioContext();
      return ask("table:skill", { skill: id, target });
    }

    // —— The dialog: what a skill does, and its targets ——

    function openDialog(id, onlyRead = false) {
      open = { id, own: weakerCard(), onlyRead };
      renderDialog();
      setModalVisible(ui.target, true);
    }

    function closeDialog() {
      open = null;
      setModalVisible(ui.target, false);
    }

    const weakerCard = () => {
      const [a, b] = me().cards;
      return a && b && b.value < a.value ? 1 : 0;
    };

    function renderDialog() {
      if (!open) return;
      const { id } = open;
      const skill = mine(id);
      if (!skill || (open.wasUsable && !skill.usable)) {
        closeDialog();
        return;
      }
      open.wasUsable = skill.usable && !open.onlyRead;
      // Only what the choice depends on: a clock or a bet elsewhere must not rebuild the buttons.
      const signature = JSON.stringify([currentLocale(), table().you, open.own, open.onlyRead, skill, me().cards, table().board, table().seats.map((seat) => seat.name)]);
      if (ui.targetBody.dataset.signature === signature) return;
      ui.targetBody.dataset.signature = signature;
      paintSkill(ui.targetBadge, id).innerHTML = picture(id);
      ui.targetTitle.textContent = skillName(id);
      ui.targetText.textContent = copy(id, "text");
      const kind = duel ? costText(skill) : kindText(table().skillInfo[id]);
      ui.targetFacts.textContent = listJoin([kind, !duel && (skill.left || !skill.passive) && !skill.usable && stateText(skill)].filter(Boolean));
      ui.targetBody.replaceChildren(...(open.wasUsable ? choices(id) : []));
    }

    const group = (title, className, nodes) => {
      const node = make("div", `mt-choice ${className}`);
      node.append(make("small", "", title), ...nodes);
      return node;
    };
    const choice = (className, content, onClick, label) => {
      const node = make("button", className);
      node.type = "button";
      node.append(...[content].flat());
      if (label) node.setAttribute("aria-label", label);
      node.addEventListener("click", onClick);
      return node;
    };

    const rivalsOf = (own) => table().seats.map((seat, index) => ({ seat, index })).filter(({ seat, index }) => index !== own && isLive(seat));
    const rivals = () => rivalsOf(table().you);
    /** Whoever the skill can be aimed at, as the server has worked it out. */
    const targetsOf = (id) => mine(id).targets.map((index) => ({ seat: table().seats[index], index }));

    function seatChoices(list, onPick) {
      return list.map(({ seat, index }) => choice("mt-choice-seat", [
        make("strong", "", seatName(seat)), make("span", "", amount(seat.chips)),
      ], () => onPick(index)));
    }

    function boardChoices(from, onPick) {
      return Array.from({ length: 5 - from }, (_value, i) => i + from).map((index) => {
        const card = table().board[index];
        const known = table().magic.board.find((note) => note.index === index);
        const face = card || (known && cardOf(known.card));
        const node = face ? createCard(face) : make("span", "mt-choice-blank", String(index + 1));
        return choice("mt-choice-card", node, () => onPick(index), card ? undefined : t("multi.pick.unseen", { n: index + 1 }));
      });
    }

    function choices(id) {
      const fire = (target) => () => use(id, target);
      if (AT_RIVAL.has(id)) return [group(t(`multi.pick.${id === "STEAL" ? "player" : "rival"}`), "is-seats", seatChoices(targetsOf(id), (seat) => use(id, { seat })))];
      if (id === "NULLIFICATION") {
        return [
          group(t("multi.pick.board"), "is-cards", boardChoices(0, (index) => use(id, { zone: "board", index }))),
          group(t("multi.pick.hole"), "is-seats", seatChoices(rivals(), (seat) => use(id, { zone: "hole", seat }))),
        ];
      }
      if (id === "CHEAT") {
        const own = me().cards.map((card, at) => {
          const node = choice("mt-choice-card", createCard(card), () => { open.own = at; renderDialog(); });
          node.setAttribute("aria-pressed", String(open.own === at));
          return node;
        });
        const deck = choice("button button-secondary mt-choice-deck", t("multi.pick.deck"), fire({ zone: "deck", own: open.own }));
        return [group(t("multi.pick.own"), "is-cards", own), group(t("multi.pick.take"), "is-cards", [...boardChoices(0, (index) => use(id, { zone: "board", own: open.own, index })), deck]),
          group(t("multi.pick.hole"), "is-seats", seatChoices(rivals(), (seat) => use(id, { zone: "hole", own: open.own, seat })))];
      }
      if (id === "DESTINY") {
        const seen = new Set([...me().cards, ...table().board].map((card) => card.code));
        const grid = SUITS.flatMap((suit) => RANKS.map((rank) => {
          const code = suit + rank;
          const node = choice(`mt-choice-code ${suit === "H" || suit === "D" ? "is-red" : ""}`, cardText(code), fire({ card: code }));
          node.disabled = seen.has(code);
          return node;
        }));
        return [group(t("multi.pick.river"), "is-deck", grid)];
      }
      return [];
    }

    // —— The skills of somebody else ——

    /** Nothing to hide here: what they hold, what it does, and how long it still rests. */
    const canLook = (seat) => Boolean(!table().duel && seat?.magic?.skills.length && seat.status !== "out" && !["draft", "game_over"].includes(table().phase));

    function openSkillsOf(index) {
      if (!canLook(table()?.seats[index])) return;
      looking = table().seats[index].playerId;
      renderHeld();
      setModalVisible(ui.held, true);
    }

    function closeHeld() {
      looking = "";
      setModalVisible(ui.held, false);
    }

    function renderHeld() {
      if (!looking) return;
      const seat = table().seats.find((entry) => entry.playerId === looking);
      if (!canLook(seat)) {
        closeHeld();
        return;
      }
      const signature = JSON.stringify([currentLocale(), seat.name, seat.magic.skills, table().magic.sealed]);
      if (ui.heldList.dataset.signature === signature) return;
      ui.heldList.dataset.signature = signature;
      ui.heldTitle.textContent = t("multi.heldTitle", { name: seatName(seat) });
      ui.heldList.replaceChildren(...seat.magic.skills.map(({ id, left }) => {
        const row = paintSkill(make("li", "mt-held"), id);
        const badge = make("span", "skill-badge");
        badge.innerHTML = picture(id);
        const words = make("div");
        const state = left ? t("multi.restLeft", { count: left }) : "";
        words.append(make("strong", "", skillName(id)), make("small", "", listJoin([kindText(table().skillInfo[id]), state].filter(Boolean))), make("p", "", copy(id, "text")));
        row.append(badge, words);
        return row;
      }));
    }

    // —— What lies on the table ——

    const markText = (id, facts = {}) => (window.OverlimitI18n.has(`multi.mark.${id}`) && !duel ? t(`multi.mark.${id}`, facts) : skillName(id));

    function renderEffects() {
      const { marks } = me().magic;
      const { sealed, cap } = table().magic;
      const quiet = table().phase === "hand_end" || table().phase === "draft";
      const shown = quiet ? [] : [...marks, ...(sealed ? ["FAIRNESS"] : []), ...(!duel && cap ? ["INTIMIDATION"] : [])];
      const signature = [currentLocale(), duel, cap, ...shown.map((id) => id + Boolean(mine(id)))].join("|");
      if (ui.effects.dataset.signature === signature) return;
      ui.effects.dataset.signature = signature;
      ui.effects.replaceChildren(...shown.map((id) => {
        const chip = paintSkill(make("span", `effect-chip ${mine(id) ? "is-own" : ""}`), id);
        chip.dataset.mark = id;
        chip.innerHTML = icon(id);
        chip.append(make("span", "", markText(id, { cap: amount(cap) })));
        chip.setAttribute("role", "listitem");
        return chip;
      }));
    }

    /**
     * Under a seat: its two skills, with the hands they still rest, then what others have done to
     * it. At a 1v1 match it is the energy and the whole build.
     */
    function renderSeat(pod, seat, index) {
      const node = pod.magic;
      const { magic } = seat;
      const show = magic && seat.status !== "out" && table().phase !== "game_over";
      const open = Boolean(show && canLook(seat));
      pod.skillsOpen.hidden = !open;
      node.classList.toggle("is-open-to", open);
      if (open) {
        pod.skillsOpen.title = t("multi.heldTitle", { name: seatName(seat) });
        pod.skillsOpen.setAttribute("aria-label", pod.skillsOpen.title);
      }
      const signature = show ? JSON.stringify([currentLocale(), duel, magic]) : "";
      if (node.dataset.signature === signature) return;
      node.dataset.signature = signature;
      node.replaceChildren();
      if (!show) return;
      const sign = (id, className, title) => {
        const mark = paintSkill(make("i", className), id);
        mark.innerHTML = icon(id);
        if (title) {
          mark.title = title;
          mark.setAttribute("role", "img");
          mark.setAttribute("aria-label", title);
        }
        return mark;
      };
      if (duel) {
        const held = magic.skills || magic.known;
        const facts = make("span", "mt-read");
        facts.innerHTML = window.OverlimitIcons.ui("bolt");
        facts.append(make("b", "", String(magic.energy)), ...held.map((id) => sign(id, magic.marks.includes(id) ? "is-on" : "")));
        facts.title = t("multi.read", { energy: magic.energy, skills: names(held) });
        facts.setAttribute("role", "img");
        facts.setAttribute("aria-label", facts.title);
        node.append(facts);
        return;
      }
      magic.skills.forEach(({ id, left }) => {
        const on = magic.marks.includes(id);
        const mark = sign(id, ["mt-sign", on && "is-on", left && "is-resting"].filter(Boolean).join(" "), listJoin([skillName(id), left ? t("multi.restLeft", { count: left }) : on ? t("multi.inEffect") : ""].filter(Boolean)));
        mark.dataset.skill = id;
        if (left) mark.append(make("b", "", String(left)));
        node.append(mark);
      });
      const held = magic.skills.map((face) => face.id);
      magic.marks.filter((id) => !held.includes(id)).forEach((id) => {
        const mark = sign(id, "mt-sign is-on is-done-to", markText(id));
        mark.dataset.skill = id;
        node.append(mark);
      });
    }

    /** Cards of the board to come that you have seen, and cards that no longer count. */
    function renderBoard(row) {
      const { magic, board } = table();
      const notes = new Map((magic?.board || []).filter((note) => note.index >= board.length).map((note) => [note.index, note.card]));
      [...row.children].forEach((node, index) => {
        const code = notes.get(index);
        if (index < board.length) {
          node.classList.toggle("nullified", Boolean(magic?.nullBoard.includes(index)));
          return;
        }
        if (code && node.dataset.cardCode !== code) {
          const ghost = createCard(cardOf(code));
          ghost.classList.add("mt-ghost");
          ghost.title = t("multi.seenCard");
          node.replaceWith(ghost);
        } else if (!code && node.dataset.cardCode) node.replaceWith(createCard(null, { slot: true }));
        row.children[index].classList.toggle("nullified", Boolean(magic?.nullBoard.includes(index)));
      });
    }

    /** Hole cards of a rival that you know; the unknown one stays face down. */
    const peek = (seat) => (seat.magic?.peek || []).map(cardOf);

    // —— What skills did to the result ——

    function resultLines(lines = [], playerNames) {
      return lines.map((line) => {
        if (line.kind === "transfer") {
          const skills = listJoin([...new Set(line.skills.map((entry) => skillName(entry.id)))]);
          return t(`multi.line.${line.back ? "back" : "pay"}`, { skills, from: playerNames[line.from], to: playerNames[line.to], amount: amount(line.amount) });
        }
        if (line.kind === "execute") return t("multi.line.execute", { name: playerNames[line.seat], skill: skillName(line.skill) });
        if (line.kind === "issue") return t(`multi.line.${line.why}`, { name: playerNames[line.seat], amount: amount(line.amount) });
        if (line.kind === "null_board") return t("multi.line.null_board", { card: cardText(line.card) });
        if (line.kind === "null_hole") return t("multi.line.null_hole", { name: playerNames[line.seat], card: cardText(line.card) });
        const paid = line.paid ? line.paid.reduce((sum, entry) => sum + entry.amount, 0) : line.amount;
        return t(`multi.line.${line.kind}`, { by: playerNames[line.by], target: playerNames[line.target], amount: amount(paid) });
      });
    }

    // —— Effects ——

    /**
     * The scenes were made for two sides. Here "self" and "opponent" are whichever two seats a
     * skill is about: you on your own side where you are one of them, otherwise the target.
     */
    function anchor(name) {
      const [head, arg = ""] = String(name || "").split(":");
      const nth = (row, index) => row?.children?.[Number(index)] || null;
      const side = head.startsWith("self") ? "self" : head.startsWith("opponent") ? "opponent" : "";
      if (side) {
        const index = fxSeats[side];
        const own = index === table()?.you;
        const pod = own ? null : podOf(index);
        const part = head.slice(side.length);
        if (part === "Plate" || part === "Note") return $("mt-fx-plate");
        if (own) {
          return { "": $("mt-self"), Panel: placeOf(index), Cards: $("mt-self-cards"), Card: nth($("mt-self-cards"), arg), Chips: $("mt-self-chips"), Bet: $("mt-self-bet-value"), Energy: $("mt-energy-meter"), Skills: ui.bar }[part] || null;
        }
        if (!pod) return null;
        const cards = pod.cards.children.length ? pod.cards : pod.plate;
        return { "": pod.plate, Panel: pod.plate, Cards: cards, Card: nth(pod.cards, arg) || pod.plate, Chips: pod.chips, Bet: pod.betValue, Energy: pod.magic.children.length ? pod.magic : pod.plate, Skills: pod.magic.children.length ? pod.magic : pod.plate }[part] || null;
      }
      switch (head) {
        case "table": case "center": return $("mt-felt").querySelector(".mt-center");
        case "community": return $("mt-board");
        case "board": return nth($("mt-board"), arg);
        case "pot": return $("mt-pot");
        case "potValue": return $("mt-pot-value");
        case "deck": return $("mt-pot");
        case "skill": return ui.bar.querySelector(`[data-mt-skill="${arg}"]`) || null;
        case "fold": return document.querySelector('[data-mt-action="fold"]');
        case "callAmount": return $("mt-call-amount");
        case "dock": return $("mt-dock");
        case "turn": return $("mt-clock");
        default: return null;
      }
    }

    function manager() {
      if (fx || !window.OverlimitSkillFx?.createSkillFxManager || !el.skillEffectLayer) return fx;
      fx = window.OverlimitSkillFx.createSkillFxManager({
        effectLayer: el.skillEffectLayer,
        stage: getSkillFxStage(),
        getAnchor: (name) => {
          fxSeats = fx?.activeJob?.event.seats || fxSeats;
          return table() ? anchor(name) : null;
        },
        getSettings: () => ({ quality: state.settings.animation }),
        getAnchors: () => {
          fxSeats = fx?.activeJob?.event.seats || fxSeats;
          const names = { board: "table", tableCenter: "center", self: "selfPanel", opponent: "opponentPanel", selfEnergy: "selfEnergy", opponentEnergy: "opponentEnergy", selfCards: "selfCards", opponentCards: "opponentCards", community: "community", river: "board:4", pot: "pot", deck: "deck", target: "community" };
          return table() ? Object.fromEntries(Object.entries(names).map(([key, name]) => [key, anchor(name)])) : {};
        },
        playSound: (kind, job) => playSkillFxSound(kind, job),
        playHaptics: (pattern) => playFxHaptics(pattern),
        announce: (text) => { if (el.skillFxLive) el.skillFxLive.textContent = text; },
      });
      return fx;
    }

    /** The sentence under the name of the skill. */
    function sentence(event) {
      const { skill } = event;
      const caster = nameOf(event.seat);
      const target = event.target == null ? "" : nameOf(event.target);
      const tell = (key, facts) => t(`multi.tell.${key}`, facts);
      if (event.type === "told") return tell("CHEAT_TOLD", { name: nameOf(event.by), from: cardText(event.from), to: cardText(event.to) });
      if (event.refund && skill === "RETREAT") return tell("RETREAT_BACK", { name: caster, amount: amount(event.refund) });
      if (skill === "DESTINY") return tell(event.status === "FAILED" ? "DESTINY_FAILED" : "DESTINY", { card: cardText(event.card) });
      if (skill === "COUNTER") return tell("COUNTER", { name: caster, by: target, skill: skillName(event.victim) });
      if (event.status === "FAILED") return tell("BLOCKED", { name: target });
      if (skill === "CHEAT") return tell(event.type === "skill" ? "CHEAT_OPEN" : "CHEAT", { from: cardText(event.from), to: cardText(event.to) });
      if (skill === "INTEL_ONE") return tell("INTEL_HOLE", { name: target, card: cardText(event.card) });
      if (skill === "ALIEN_CALL") return tell("ALIEN_CALL", { n: event.index + 1, card: cardText(event.card) });
      if (skill === "NULLIFICATION") return event.zone === "hole" ? tell("NULL_HOLE", { name: target }) : tell("NULL_BOARD", { n: event.index + 1 });
      if (skill === "EXECUTE") return tell("EXECUTE", { name: target });
      return tell(skill, { name: event.target == null ? caster : target, by: caster, amount: amount(event.amount), cap: amount(event.cap) });
    }

    /** What the scene of a skill draws with; only facts from the event itself. */
    function sceneData(event) {
      const board = table().board.map((card) => card.code);
      const own = (table().watcher ? table().seats[event.seat] : me()).cards.map((card) => card.code);
      const swapped = (list, index, code) => list.map((card, at) => (at === index ? code : card));
      switch (event.skill) {
        case "INTEL_ONE": return { zone: "opponent", boardIndex: 0, card: event.card || null };
        case "ALIEN_CALL": return { boardIndex: event.index, card: event.card };
        case "NULLIFICATION": return event.zone === "hole" ? { mode: "hole" } : { mode: "board", boardIndex: event.index, card: board[event.index] || null };
        case "DESTINY": return { card: event.card };
        case "RESTART": return { from: event.from, to: event.to };
        case "COUNTER": return { victimSkill: skillName(event.victim) };
        case "STEAL": return event.status === "FAILED" ? {} : { amount: event.amount };
        case "SWEEP": case "TAX": return { amount: event.amount, payers: event.paid.map((entry) => () => placeOf(entry.seat)) };
        case "INSURANCE": return { amount: event.amount };
        case "CHEAT": {
          if (event.type === "told") return { ownIndex: event.index, zone: "opponent", index: 0, before: swapped(own, event.index, event.from), after: () => own };
          if (event.type === "skill") return { zone: "community", index: event.index, boardBefore: swapped(board, event.index, event.from), boardAfter: () => board };
          if (event.status === "FAILED") return { ownIndex: 0, zone: "opponent", index: 0, before: own };
          const dealt = event.zone === "board" && event.index < board.length;
          return {
            ownIndex: event.own, zone: { deck: "deck_random", hole: "opponent" }[event.zone] || (dealt ? "community" : "future"), index: Math.max(0, event.index),
            before: swapped(own, event.own, event.from), after: () => own, boardBefore: dealt ? swapped(board, event.index, event.to) : board, boardAfter: () => board,
          };
        }
        case "OPEN_CARD": return { cards: event.cards.map((entry) => ({ card: entry.card, node: () => (entry.seat === table()?.you ? $("mt-self-cards") : podOf(entry.seat)?.cards)?.querySelector(`[data-card-code="${entry.card}"]`) })) };
        default: return {};
      }
    }

    /** What a settled hand deserves to be seen, one thing at most: an execution before all else. */
    function playResult(lines = []) {
      const fall = lines.find((line) => line.kind === "execute");
      const saved = lines.find((line) => line.kind === "issue" && line.why === "revive");
      const swept = lines.filter((line) => line.kind === "transfer" && line.skills.some((entry) => entry.id === "SWEEP"));
      if (fall) play({ type: "skill", skill: "EXECUTE", seat: fall.by, target: fall.seat, status: "SUCCESS" });
      else if (swept.length) play({ type: "skill", skill: "SWEEP", seat: swept[0].to, paid: swept.map((line) => ({ seat: line.from })), status: "SUCCESS" });
      else if (saved) play({ type: "skill", skill: "INSURANCE", seat: saved.seat, amount: saved.amount, status: "SUCCESS" });
    }

    /** A skill that changes one of your cards on the open board is told twice; the private word is the fuller one. */
    function play(event) {
      const you = table().you;
      const secret = event.type !== "skill";
      // The owner of the skill has told the spectators already.
      if (event.type === "told" && table().watcher) return;
      if (event.type === "told") {
        show(event, { self: you, opponent: event.by }, you, true);
        return;
      }
      if (table().watcher) {
        // They get both versions of a skill told twice, and the fuller one is enough. A secret
        // skill looks to them as it does to its owner.
        if (event.skill === "CHEAT" && !secret) return;
        const other = event.target != null && event.target !== event.seat ? event.target : rivalsOf(event.seat)[0]?.index ?? you;
        const near = secret || event.seat === you ? { self: event.seat, opponent: other } : { self: other, opponent: event.seat };
        show(event, near, secret ? event.seat : you, secret);
        return;
      }
      const own = event.seat === you;
      if (own && event.skill === "CHEAT" && !secret) return;
      const other = event.target != null ? event.target : own ? rivals()[0]?.index : you;
      const sides = own ? { self: you, opponent: other ?? you } : { self: other === event.seat ? you : other, opponent: event.seat };
      show(event, sides, you, secret);
    }

    function show(event, sides, viewer, secret) {
      showScene(event, sides, viewer, secret, sceneData(event), sentence(event));
    }

    function showScene(event, sides, viewer, secret, data, words) {
      const variant = event.refund && event.skill === "RETREAT" ? "return" : data.mode || data.zone || "default";
      const played = manager()?.play({
        eventId: event.eventId || `${table().handId}:${table().seq}:${event.skill}:${event.seat}:${secret ? "own" : "all"}`,
        skillId: event.skill, casterId: `seat${event.seat ?? event.by}`, viewerId: `seat${viewer}`, handId: table().handId,
        status: event.status || "SUCCESS", audience: secret ? "self" : "public", disclosure: secret ? "self" : "public", revealIdentity: true,
        seats: sides, data, variant, plateTitle: titleOf(event.skill), effectLabel: words,
        targetElement: null,
      });
      // The plate goes by; with the effects crowded out, say it in words.
      if (!played) showToast(words ? `${titleOf(event.skill)}: ${words}` : titleOf(event.skill), "info");
    }

    /** An execution is the work of a skill, but has a name of its own. */
    const titleOf = (id) => (id === "EXECUTE" ? t("multi.execute") : skillName(id));

    // —— For the chat of the spectators ——

    const called = (line, id) => (line.duel ? skillCopy(id, "name") : t(`multi.sk.${id}.name`));

    /** Who did what, in one line: { skill, text }. Seats may have changed hands since, so the line brings its names. */
    function describe(line) {
      const who = (seat) => (line.bots?.[seat] ? t("multi.botName", { n: line.bots[seat] }) : line.names[seat]);
      const { skill } = line;
      const all = line.names.map((_name, seat) => who(seat));
      if (line.kind === "pick") return { skill, text: t("watch.pick", { name: who(line.seat), skill: called(line, skill) }) };
      if (line.kind === "settle") return { text: resultLines(line.lines, all).join(currentLocale() === "en-US" ? "; " : "；") };
      if (line.kind === "effects") {
        const facts = line.effects.map((effect) => `${who(effect.seat)} ${called(line, effect.skill)} ${effect.factor ? `×${effect.factor}` : `+${amount(effect.amount)}`}`);
        return { text: t("watch.settle", { facts: listJoin(facts) }) };
      }
      const key = { SUCCESS: line.passive ? "triggered" : "used", FAILED: "failed", COUNTERED: "countered" }[line.status] || "triggered";
      const text = t(`watch.${key}`, { name: who(line.seat), skill: called(line, skill) });
      const facts = line.status === "FAILED" || line.status === "COUNTERED" ? [] : factsOf(line, who);
      return { skill, text: facts.length ? t("watch.with", { line: text, facts: listJoin(facts) }) : text };
    }

    function factsOf(line, who) {
      const { skill, target } = line;
      const list = (value) => [value].flat().filter(Boolean).map(cardText).join(" ");
      const cards = list(line.cards && typeof line.cards[0] === "object" ? line.cards.map((entry) => entry.card) : line.cards || line.card);
      const facts = [];
      if (line.zone === "hole" && (line.duel || target != null)) facts.push(t("watch.holeOf", { name: who(line.duel ? 1 - line.seat : target) }));
      else if (line.zone === "board" && line.index != null && !line.from) facts.push(t("watch.board", { n: line.index + 1 }));
      else if (target != null) facts.push(t("watch.target", { name: who(target) }));
      if (line.victim) facts.push(called(line, line.victim));
      if (line.from && line.to) facts.push(t("watch.swap", { from: list(line.from), to: list(line.to) }));
      else if (skill === "DESTINY" && cards) facts.push(t("watch.river", { card: cards }));
      else if (["INTEL_ONE", "ALIEN_CALL"].includes(skill) && cards) facts.push(t("watch.saw", { card: cards }));
      else if (cards) facts.push(cards);
      if (line.refund && skill === "RETREAT") facts.push(t("watch.back", { amount: amount(line.refund) }));
      if (line.amount) facts.push(t("watch.chips", { amount: amount(line.amount) }));
      if (line.energy && line.duel) facts.push(t("watch.energy", { amount: line.energy }));
      return facts;
    }

    /** The effect of a skill at a 1v1 match, drawn from its line. The words are those of the chat. */
    function playLine(line) {
      if (line.status !== "SUCCESS" || line.passive) return;
      const { skill, seat } = line;
      const [card] = line.cards || [];
      const data = skill === "INTEL_ONE" ? { zone: line.zone === "board" ? "future" : "opponent", boardIndex: line.index || 0, card }
        : skill === "NULLIFICATION" ? (line.zone === "hole" ? { mode: "hole" } : { mode: "board", boardIndex: line.index, card: table().board[line.index]?.code || null })
          : skill === "DESTINY" ? { card } : skill === "RESTART" ? { from: line.from, to: line.to } : skill === "CLAIRVOYANCE" ? { energy: table().seats[1 - seat].magic?.energy, events: 0 } : null;
      // Swapping a card is drawn from both rows as they were before, which this page no longer has.
      if (skill === "CHEAT") return;
      showScene({ skill, seat, eventId: `${table().handId}:line:${line.n}`, status: "SUCCESS" }, { self: seat, opponent: 1 - seat }, seat, true, data || {}, [nameOf(seat), ...factsOf(line, (at) => nameOf(at))].join(" · "));
    }

    const api = {
      clockOffset: 0,
      describe,
      playLine,
      resultLines,
      renderSeat,
      renderBoard,
      peek,
      play,
      playResult,
      /** The parts that belong to you. Called with every state. */
      render() {
        if (duel !== Boolean(table().duel)) {
          duel = Boolean(table().duel);
          if (duel) ensureSkillCatalog().then(() => { if (table()?.duel) api.render(); });
        }
        const on = Boolean(table().magic) && table().phase !== "game_over";
        document.documentElement.classList.toggle("mt-has-skills", on && (table().watcher || !me().place));
        ui.box.classList.toggle("hidden", !on || (Boolean(me().place) && !table().watcher));
        renderDraft();
        if (!on) {
          closeDialog();
          closeHeld();
          return;
        }
        prepareSkillFx(true);
        renderBar();
        renderEffects();
        if (open) renderDialog();
        renderHeld();
      },
      /** Leaving the table, or a new match. */
      reset() {
        clearInterval(draftTimer);
        picked = "";
        document.documentElement.classList.remove("mt-has-skills");
        delete ui.offers.dataset.offer;
        delete ui.bar.dataset.signature;
        closeDialog();
        closeHeld();
        setModalVisible(ui.draft, false);
        fx?.clear();
      },
      refreshQuality: () => fx?.refreshQuality(),
      openSkillsOf,
      /** Escape closes whichever of these is on top. */
      closeLayer(layer) {
        if (layer === ui.target) closeDialog();
        else if (layer === ui.held) closeHeld();
      },
    };
    $("btn-mt-target-close").addEventListener("click", closeDialog);
    $("btn-mt-held-close").addEventListener("click", closeHeld);
    return api;
  }

  window.OverlimitMultiSkills = { create, skillName };
})();
