/**
 * Skills on the multiplayer table: the draft, your skill bar, choosing a target, what stands
 * beside the other seats, and which effect to play. multi-table.js owns the table and calls in
 * here with every state from the server; rules and secrecy are the server's business.
 */
(function initMultiSkills() {
  "use strict";

  const $ = byId;
  const SUITS = ["S", "H", "C", "D"];
  const RANKS = [..."AKQJT98765432"];
  /** Effects that also prove who holds the skill; a bounty lies on somebody else's seat. */
  const HOLDER_MARKS = new Set(["BLOOD_BATTLE", "DESPERATION", "LAST_ACT"]);
  const MARKS_KEY = "overlimit_table_marks_v1";
  const TARGETED = new Set(["INTEL_ONE", "CLAIRVOYANCE", "NULLIFICATION", "SIDE_BET", "BOUNTY", "DESTINY", "CHEAT"]);

  // The 1v1 skills have their own texts, also where the name is the same.
  let duel = false;
  const copy = (id, field) => (duel ? skillCopy(id, field === "text" ? "shortDescription" : field) : t(`multi.sk.${id}.${field}`));
  const skillName = (id) => copy(id, "name");
  const names = (ids) => (ids.length ? listJoin(ids.map(skillName)) : t("multi.none"));
  const cardOf = (code) => ({ code, suit: code[0], rank: code[1], value: "23456789TJQKA".indexOf(code[1]) + 2 });
  const cardText = (code) => `${suitText(code[0])}${code[1] === "T" ? "10" : code[1]}`;
  const icon = (id) => window.OverlimitIcons.skill(id);
  const isLive = (seat) => seat.status === "active" || seat.status === "allin";

  /** `table()` is the last state, the rest are helpers of multi-table.js. */
  function create({ table, ask, seatName, amount, make, placeOf, podOf }) {
    const ui = {
      box: $("mt-skills"), bar: $("mt-skill-bar"), effects: $("mt-skill-effects"), energy: $("mt-energy"), cap: $("mt-energy-cap"), pips: $("mt-energy-pips"), gain: $("mt-energy-gain"), big: $("mt-big"),
      draft: $("mt-draft-modal"), offers: $("mt-draft-offers"), draftNote: $("mt-draft-note"), draftClock: $("mt-draft-clock"),
      target: $("mt-target-modal"), targetBadge: $("mt-target-badge"), targetTitle: $("mt-target-title"), targetText: $("mt-target-text"), targetFacts: $("mt-target-facts"), targetBody: $("mt-target-body"),
      marks: $("mt-mark-modal"), markTitle: $("mt-mark-title"), markFacts: $("mt-mark-facts"), markNote: $("mt-mark-note"), markGrid: $("mt-mark-grid"),
    };
    let open = null; // the skill whose dialog is up: { id, own }
    let picked = ""; // what you took in the draft that is still running
    let sent = false;
    let draftTimer = 0;
    let fx = null;
    let fxSeats = { self: null, opponent: null };
    let guesses = loadGuesses(); // { roomId, seats: { playerId: [{ id, hand }] } }
    let marking = ""; // the player whose notes are open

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
      ui.draftNote.textContent = draft.offer ? t("multi.draftNote", { keep: table().skillRules.keep })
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
      badge.innerHTML = icon(id);
      const { big } = table().skillInfo[id];
      const facts = make("small", "mt-offer-cost", costText(table().skillInfo[id]));
      const head = make("span", "mt-offer-head");
      head.append(badge, make("strong", "", skillName(id)), facts);
      node.append(head, make("span", "mt-offer-text", copy(id, "text")));
      if (big) node.append(make("em", "mt-offer-big", t("multi.draftBig")));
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
      const { energy, cap, skills } = magic;
      rollNumber(ui.energy, energy, String);
      ui.cap.textContent = `/${cap}`;
      if (ui.pips.children.length !== cap) ui.pips.replaceChildren(...Array.from({ length: cap }, () => make("i")));
      [...ui.pips.children].forEach((pip, at) => pip.classList.toggle("is-on", at < energy));
      const gained = magic.gains.reduce((sum, gain) => sum + gain.amount, 0);
      ui.gain.textContent = gained ? t("multi.gain", { amount: gained }) : "";

      const signature = [currentLocale(), table().you, duel, magic.guard, socket.connected, ...skills.map((skill) => [skill.id, skill.left, skill.usable, skill.why])].join("|");
      if (ui.bar.dataset.signature !== signature) {
        ui.bar.dataset.signature = signature;
        ui.bar.replaceChildren(...skills.map(skillTile));
        if (!skills.length) ui.bar.append(make("p", "mt-skill-none", t(table().watcher && table().gallery.secret ? "watch.noneKnown" : "multi.noSkills")));
      }
      const bigs = magic.big.join();
      if (ui.big.dataset.signature !== bigs + currentLocale()) {
        ui.big.dataset.signature = bigs + currentLocale();
        ui.big.replaceChildren(...magic.big.map((id) => {
          const node = paintSkill(make("i", "mt-big-one"), id);
          node.innerHTML = icon(id);
          node.setAttribute("role", "listitem");
          node.title = t("multi.bigOne", { name: skillName(id) });
          node.setAttribute("aria-label", node.title);
          return node;
        }));
      }
    }

    function nameTag(id) {
      const node = make("span", "skill-use-name");
      const short = `multi.sk.${id}.tile`;
      node.append(make("span", "", skillName(id)));
      node.dataset.tile = !duel && window.OverlimitI18n.has(short) ? t(short) : skillName(id).replace(/ Protocol$|^协议[^\u4e00-\u9fff]*/, "");
      return node;
    }

    // To a spectator the tiles say what a player holds, not what can be pressed.
    const whyNot = (skill) => (table().watcher ? skill.passive && t("multi.passive") : t(`multi.why.${skill.why}`));
    const leftText = (skill) => (skill.left == null ? "" : skill.left > 1 ? t("multi.skillLeft", { count: skill.left }) : t("multi.leftLast"));

    function skillTile(skill) {
      const slot = paintSkill(make("div", "skill-slot"), skill.id);
      const guarding = skill.id === "TOP_SECRET" && table().magic.guard;
      const kind = skill.passive ? "passive" : "active";
      const button = make("button", `skill-use-btn is-${kind}`);
      button.type = "button";
      button.dataset.mtSkill = skill.id;
      button.classList.toggle("is-ready", skill.usable && socket.connected);
      button.classList.toggle("is-armed", table().seats[table().you].magic.marks.includes(skill.id));
      const art = make("span", "skill-use-art");
      art.innerHTML = icon(skill.id);
      button.append(art, nameTag(skill.id));
      if (!skill.passive) button.append(make("span", "skill-use-cost", String(skill.cost)));
      if (skill.left != null) button.append(make("span", "mt-skill-left", String(skill.left)));
      const state = guarding ? t(`multi.guard.${guarding}`) : skill.usable ? t("multi.use") : whyNot(skill);
      button.title = listJoin([state, leftText(skill)].filter(Boolean));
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
      else if (id === "TOP_SECRET" && table().magic.guard === "armed" && table().seats[table().you].cards.length && table().phase !== "hand_end") openDialog(id);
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
      const { magic } = table();
      // Only what the choice depends on: a clock or a bet elsewhere must not rebuild the buttons.
      const signature = JSON.stringify([currentLocale(), table().you, open.own, open.onlyRead, skill, magic.energy, magic.guard, me().cards, table().board, table().seats.map((seat) => [isLive(seat), seat.name])]);
      if (ui.targetBody.dataset.signature === signature) return;
      ui.targetBody.dataset.signature = signature;
      paintSkill(ui.targetBadge, id).innerHTML = icon(id);
      ui.targetTitle.textContent = skillName(id);
      ui.targetText.textContent = copy(id, "text");
      const cost = skill.passive ? t("multi.passive") : skill.holeCost ? t("multi.costOr", { a: skill.cost, b: skill.holeCost }) : t("multi.cost", { cost: skill.cost });
      ui.targetFacts.textContent = listJoin([cost, leftText(skill), !skill.passive && !skill.usable && !table().watcher && whyNot(skill)].filter(Boolean));
      const parts = open.wasUsable ? choices(id) : id === "TOP_SECRET" && !open.onlyRead && magic.guard === "armed" ? [guardSwitch()] : [];
      ui.targetBody.replaceChildren(...parts);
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

    function guardSwitch() {
      return choice("button button-secondary", t("multi.guard.armed"), async () => {
        closeDialog();
        const answer = await ask("table:skill", { skill: "TOP_SECRET", off: true });
        if (answer.ok) showToast(t("multi.guard.offDone"), "info");
      });
    }

    const rivalsOf = (own) => table().seats.map((seat, index) => ({ seat, index })).filter(({ seat, index }) => index !== own && isLive(seat));
    const rivals = () => rivalsOf(table().you);

    function seatChoices(list, onPick) {
      return list.map(({ seat, index }) => choice("mt-choice-seat", [
        make("strong", "", index === table().you ? t("multi.pick.yourself") : seatName(seat)), make("span", "", amount(seat.chips)),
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
      if (id === "SIDE_BET") {
        const live = isLive(me());
        const reward = table().skillRules.sideBet[rivals().length + (live ? 1 : 0) === 2 ? 0 : 1];
        return [group(`${t("multi.pick.bet")} ${t("multi.pick.betReward", { amount: reward })}`, "is-seats", seatChoices(live ? [{ seat: me(), index: table().you }] : rivals(), (seat) => use(id, { seat })))];
      }
      if (id === "BOUNTY" || id === "CLAIRVOYANCE") return [group(t("multi.pick.rival"), "is-seats", seatChoices(rivals(), (seat) => use(id, { seat })))];
      if (id === "INTEL_ONE") {
        const parts = [group(t("multi.pick.hole"), "is-seats", seatChoices(rivals(), (seat) => use(id, { zone: "hole", seat })))];
        if (table().board.length < 5) parts.push(group(t("multi.pick.future"), "is-cards", boardChoices(table().board.length, (index) => use(id, { zone: "board", index }))));
        return parts;
      }
      if (id === "NULLIFICATION") {
        const { cost, holeCost } = mine(id);
        const parts = [group(`${t("multi.pick.board")} · ${t("multi.cost", { cost })}`, "is-cards", boardChoices(0, (index) => use(id, { zone: "board", index })))];
        const holes = seatChoices(rivals(), (seat) => use(id, { zone: "hole", seat }));
        holes.forEach((node) => { node.disabled = table().magic.energy < holeCost; });
        return [...parts, group(`${t("multi.pick.hole")} · ${t("multi.cost", { cost: holeCost })}`, "is-seats", holes)];
      }
      if (id === "CHEAT") {
        const own = me().cards.map((card, at) => {
          const node = choice("mt-choice-card", createCard(card), () => { open.own = at; renderDialog(); });
          node.setAttribute("aria-pressed", String(open.own === at));
          return node;
        });
        const deck = choice("button button-secondary mt-choice-deck", t("multi.pick.deck"), fire({ zone: "deck", own: open.own }));
        return [group(t("multi.pick.own"), "is-cards", own), group(t("multi.pick.take"), "is-cards", [...boardChoices(0, (index) => use(id, { zone: "board", own: open.own, index })), deck])];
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

    // —— Your guesses about the others ——

    function loadGuesses() {
      try {
        const saved = JSON.parse(safeStorageGet("sessionStorage", MARKS_KEY, "null"));
        if (saved?.roomId && saved.seats) return saved;
      } catch (_error) { /* a damaged note is no note */ }
      return { roomId: "", seats: {} };
    }

    const forgetGuesses = () => {
      guesses = { roomId: "", seats: {} };
      safeStorageRemove("sessionStorage", MARKS_KEY);
    };

    /** A guess lasts as long as the skill can: nobody keeps one longer than that. What is confirmed needs no guess. */
    function guessesOf(seat) {
      const { handNo, roomId, skillRules: { keep, held } } = table();
      if (guesses.roomId !== roomId || !seat.magic.count) return [];
      return (guesses.seats[seat.playerId] || [])
        .filter(({ id, hand }) => hand <= handNo + 1 && handNo < hand + keep && !seat.magic.known.includes(id))
        .slice(0, Math.max(0, held - seat.magic.known.length));
    }

    /** Not for players who are out, nor once you may see everything. */
    const canMark = (seat) => Boolean(!table().duel && seat?.magic && !seat.magic.skills && seat !== me() && seat.status !== "out" && !seat.place && table().phase !== "game_over");

    function toggleGuess(seat, id) {
      const kept = guessesOf(seat);
      const without = kept.filter((guess) => guess.id !== id);
      const { handNo, phase, roomId, skillRules: { held } } = table();
      if (without.length === kept.length) {
        if (kept.length + seat.magic.known.length >= held) {
          showToast(t("multi.markFull", { held }), "info");
          return;
        }
        without.push({ id, hand: phase === "draft" ? handNo + 1 : handNo });
      }
      guesses = { roomId, seats: { ...(guesses.roomId === roomId ? guesses.seats : {}), [seat.playerId]: without } };
      safeStorageSet("sessionStorage", MARKS_KEY, JSON.stringify(guesses));
      renderMarks();
      const index = table().seats.indexOf(seat);
      renderSeat(podOf(index), seat, index);
    }

    function openMarks(index) {
      if (!canMark(table()?.seats[index]) || table().draft) return;
      marking = table().seats[index].playerId;
      renderMarks();
      setModalVisible(ui.marks, true);
    }

    function closeMarks() {
      marking = "";
      setModalVisible(ui.marks, false);
    }

    function renderMarks() {
      if (!marking) return;
      const seat = table().seats.find((entry) => entry.playerId === marking);
      // Choosing a new skill comes first, and has a clock.
      if (!canMark(seat) || table().draft) {
        closeMarks();
        return;
      }
      const { energy, count, known } = seat.magic;
      const { keep, held } = table().skillRules;
      const chosen = guessesOf(seat).map((guess) => guess.id);
      ui.markTitle.textContent = t("multi.markTitle", { name: seatName(seat) });
      ui.markFacts.textContent = t("multi.markFacts", { energy, count });
      ui.markNote.textContent = t("multi.markNote", { held, keep });
      const pool = [currentLocale(), ...table().skillPool].join("|");
      if (ui.markGrid.dataset.pool !== pool) {
        ui.markGrid.dataset.pool = pool;
        ui.markGrid.replaceChildren(...table().skillPool.map(markChoice));
      }
      [...ui.markGrid.children].forEach((node) => {
        const { skill } = node.dataset;
        const sure = known.includes(skill);
        node.disabled = sure;
        node.classList.toggle("is-confirmed", sure);
        node.classList.toggle("selected", chosen.includes(skill));
        node.setAttribute("aria-pressed", String(sure || chosen.includes(skill)));
        node.querySelector("small").textContent = sure ? t("multi.markKnown")
          : table().skillInfo[skill].passive ? t("multi.markPassive") : costText(table().skillInfo[skill]);
      });
    }

    const costText = ({ cost, holeCost, passive }) => (passive ? t("multi.passive") : holeCost ? t("multi.costOr", { a: cost, b: holeCost }) : t("multi.cost", { cost }));

    function markChoice(id) {
      const node = make("button", "dossier-skill-choice");
      node.type = "button";
      node.dataset.skill = id;
      node.title = copy(id, "text");
      const badge = paintSkill(make("span", "skill-badge"), id);
      badge.innerHTML = icon(id);
      const words = make("span", "dossier-choice-copy");
      words.append(make("strong", "", skillName(id)), make("small"));
      node.append(badge, words);
      node.addEventListener("click", () => {
        const seat = table()?.seats.find((entry) => entry.playerId === marking);
        if (canMark(seat)) toggleGuess(seat, id);
      });
      return node;
    }

    // —— What lies on the table ——

    const markText = (id, name = "") => (window.OverlimitI18n.has(`multi.mark.${id}`) && !duel ? t(`multi.mark.${id}`, { name }) : skillName(id));

    function renderEffects() {
      const { marks } = me().magic;
      const { sideBet } = table().magic;
      const shown = table().phase === "hand_end" || table().phase === "draft" ? [] : marks;
      const signature = [currentLocale(), duel, sideBet?.seat, ...shown].join("|");
      if (ui.effects.dataset.signature === signature) return;
      ui.effects.dataset.signature = signature;
      ui.effects.replaceChildren(...shown.map((id) => {
        const chip = paintSkill(make("span", "effect-chip"), id);
        chip.dataset.mark = id;
        chip.innerHTML = icon(id);
        chip.append(make("span", "", markText(id, id === "SIDE_BET" && sideBet ? nameOf(sideBet.seat) : "")));
        chip.setAttribute("role", "listitem");
        return chip;
      }));
    }

    /**
     * Under a seat: its energy after the last hand, then its skills. Confirmed ones and your
     * guesses show their sign, the rest a blank. What is in effect right now stands at the end.
     */
    function renderSeat(pod, seat, index) {
      const node = pod.magic;
      const { magic } = seat;
      const show = magic && seat.status !== "out" && table().phase !== "game_over";
      const markable = Boolean(show && canMark(seat));
      pod.markOpen.hidden = !markable;
      node.classList.toggle("is-markable", markable);
      if (markable) {
        pod.markOpen.title = t("multi.markOpen", { name: seatName(seat) });
        pod.markOpen.setAttribute("aria-label", pod.markOpen.title);
      }
      const read = show ? table().magic?.reads.filter((entry) => entry.target === index).at(-1) || (magic.skills && { energy: magic.energy, skills: magic.skills, used: [] }) : null;
      const guessed = show && !read ? guessesOf(seat).map((guess) => guess.id) : [];
      const signature = show ? JSON.stringify([currentLocale(), duel, magic.count, magic.marks, magic.energy, magic.known, guessed, read]) : "";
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
      const facts = make("span", "mt-read");
      facts.innerHTML = window.OverlimitIcons.ui("bolt");
      facts.append(make("b", "", String((read || magic).energy)), ...(read ? read.skills.map((id) => sign(id, duel && magic.marks.includes(id) ? "is-on" : "")) : []));
      facts.title = read ? t("multi.read", { energy: read.energy, skills: names(read.skills), used: names(read.used) }) : t("multi.energyShown", { energy: magic.energy });
      facts.setAttribute("role", "img");
      facts.setAttribute("aria-label", facts.title);
      node.append(facts);
      if (!read) {
        const active = magic.marks.filter((id) => HOLDER_MARKS.has(id));
        node.append(
          ...magic.known.filter((id) => !active.includes(id)).map((id) => sign(id, "mt-known", t("multi.known", { name: skillName(id) }))),
          ...guessed.map((id) => sign(id, "mt-guess", t("multi.guess", { name: skillName(id) }))),
        );
        const blanks = Math.max(0, magic.count - magic.known.length - guessed.length);
        if (blanks) {
          const pips = make("span", "mt-count");
          pips.append(...Array.from({ length: blanks }, () => make("i")));
          pips.title = t("multi.count", { count: magic.count });
          pips.setAttribute("role", "img");
          pips.setAttribute("aria-label", pips.title);
          node.append(pips);
        }
      }
      // In a 1v1 match what is in effect is always one of the skills already shown.
      if (!duel) magic.marks.forEach((id) => node.append(sign(id, "mt-magic-mark", markText(id).trim())));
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
      if (event.refund && skill === "RETREAT") return tell("RETREAT_BACK", { name: caster, amount: amount(event.refund) });
      if (skill === "DESTINY") return tell(event.status === "FAILED" ? "DESTINY_FAILED" : "DESTINY", { card: cardText(event.card), amount: event.refund });
      if (event.status === "FAILED") return tell("BLOCKED");
      if (skill === "CHEAT") return tell(event.type === "skill" ? "CHEAT_OPEN" : "CHEAT", { from: cardText(event.from), to: cardText(event.to) });
      if (skill === "INTEL_ONE") return event.zone === "hole" ? tell("INTEL_HOLE", { name: target, card: cardText(event.card) }) : tell("INTEL_BOARD", { n: event.index + 1, card: cardText(event.card) });
      if (skill === "CLAIRVOYANCE") return tell("CLAIRVOYANCE", { name: target, energy: event.energy, skills: names(event.skills) });
      if (skill === "NULLIFICATION") return event.zone === "hole" ? tell("NULL_HOLE", { name: target }) : tell("NULL_BOARD", { n: event.index + 1 });
      if (skill === "SIDE_BET") return tell("SIDE_BET", { name: target, amount: event.reward });
      return tell(skill, { name: skill === "BOUNTY" ? target : caster });
    }

    /** What the scene of a skill draws with; only facts from the event itself. */
    function sceneData(event) {
      const board = table().board.map((card) => card.code);
      const own = (table().watcher ? table().seats[event.seat] : me()).cards.map((card) => card.code);
      const swapped = (list, index, code) => list.map((card, at) => (at === index ? code : card));
      switch (event.skill) {
        case "INTEL_ONE": return { zone: event.zone === "board" ? "future" : "opponent", boardIndex: event.index || 0, card: event.card || null };
        case "CLAIRVOYANCE": return { energy: event.energy, events: event.used.length };
        case "NULLIFICATION": return event.zone === "hole" ? { mode: "hole" } : { mode: "board", boardIndex: event.index, card: board[event.index] || null };
        case "DESTINY": return { card: event.card };
        case "RESTART": return { from: event.from, to: event.to };
        case "TOP_SECRET": return { stamp: t("fx.plate.topSecretStamp") };
        case "CHEAT": {
          if (event.type === "skill") return { zone: "community", index: event.index, boardBefore: swapped(board, event.index, event.from), boardAfter: () => board };
          const dealt = event.zone === "board" && event.index < board.length;
          return {
            ownIndex: event.own, zone: event.zone === "deck" ? "deck_random" : dealt ? "community" : "future", index: Math.max(0, event.index),
            before: swapped(own, event.own, event.from), after: () => own, boardBefore: dealt ? swapped(board, event.index, event.to) : board, boardAfter: () => board,
          };
        }
        case "OPEN_CARD": return { cards: event.cards.map((entry) => ({ card: entry.card, node: () => (entry.seat === table()?.you ? $("mt-self-cards") : podOf(entry.seat)?.cards)?.querySelector(`[data-card-code="${entry.card}"]`) })) };
        case "SIDE_BET": return { self: event.target === event.seat };
        default: return {};
      }
    }

    /** A skill that changes one of your cards on the open board is told twice; the private word is the fuller one. */
    function play(event) {
      const you = table().you;
      const secret = event.type === "own_skill";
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
        skillId: event.skill, casterId: `seat${event.seat}`, viewerId: `seat${viewer}`, handId: table().handId,
        status: event.status || "SUCCESS", audience: secret ? "self" : "public", disclosure: secret ? "self" : "public", revealIdentity: true,
        seats: sides, data, variant, plateTitle: skillName(event.skill), effectLabel: words,
        targetElement: null,
      });
      // The plate goes by; with the effects crowded out, say it in words.
      if (!played) showToast(words ? `${skillName(event.skill)}: ${words}` : skillName(event.skill), "info");
    }

    // —— For the chat of the spectators ——

    /** Who did what, in one line: { skill, text }. Seats may have changed hands since, so the line brings its names. */
    function describe(line) {
      const who = (seat) => (line.bots?.[seat] ? t("multi.botName", { n: line.bots[seat] }) : line.names[seat]);
      const { skill } = line;
      const called = (id) => (line.duel ? skillCopy(id, "name") : t(`multi.sk.${id}.name`));
      const all = line.names.map((_name, seat) => who(seat));
      if (line.kind === "pick") return { skill, text: t("watch.pick", { name: who(line.seat), skill: called(skill) }) };
      if (line.kind === "settle") return { text: resultLines(line.lines, all).join(currentLocale() === "en-US" ? "; " : "；") };
      if (line.kind === "effects") {
        const facts = line.effects.map((effect) => `${who(effect.seat)} ${called(effect.skill)} ${effect.factor ? `×${effect.factor}` : `+${amount(effect.amount)}`}`);
        return { text: t("watch.settle", { facts: listJoin(facts) }) };
      }
      const key = { SUCCESS: line.passive ? "triggered" : "used", FAILED: "failed", COUNTERED: "countered" }[line.status] || "triggered";
      const text = t(`watch.${key}`, { name: who(line.seat), skill: called(skill) });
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
      else if (target != null) facts.push(t(skill === "SIDE_BET" ? "watch.bet" : "watch.target", { name: who(target) }));
      if (line.from && line.to) facts.push(t("watch.swap", { from: list(line.from), to: list(line.to) }));
      else if (skill === "DESTINY" && cards) facts.push(t("watch.river", { card: cards }));
      else if (skill === "INTEL_ONE" && cards) facts.push(t("watch.saw", { card: cards }));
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
      /** The parts that belong to you. Called with every state. */
      render() {
        if (duel !== Boolean(table().duel)) {
          duel = Boolean(table().duel);
          if (duel) ensureSkillCatalog().then(() => { if (table()?.duel) api.render(); });
        }
        const on = Boolean(table().magic) && table().phase !== "game_over";
        document.documentElement.classList.toggle("mt-has-skills", on && (table().watcher || !me().place));
        ui.box.classList.toggle("hidden", !on || (Boolean(me().place) && !table().watcher));
        // A new match starts with a clean sheet, also at the same table.
        if (guesses.roomId && (table().phase === "waiting" || guesses.roomId !== table().roomId)) forgetGuesses();
        renderDraft();
        if (!on) {
          closeDialog();
          closeMarks();
          return;
        }
        prepareSkillFx(true);
        renderBar();
        renderEffects();
        if (open) renderDialog();
        renderMarks();
      },
      /** Leaving the table, or a new match. */
      reset() {
        clearInterval(draftTimer);
        picked = "";
        document.documentElement.classList.remove("mt-has-skills");
        delete ui.offers.dataset.offer;
        delete ui.bar.dataset.signature;
        closeDialog();
        closeMarks();
        setModalVisible(ui.draft, false);
        fx?.clear();
      },
      refreshQuality: () => fx?.refreshQuality(),
      openMarks,
      /** Escape closes whichever of these is on top. */
      closeLayer(layer) {
        if (layer === ui.target) closeDialog();
        else if (layer === ui.marks) closeMarks();
      },
    };
    $("btn-mt-target-close").addEventListener("click", closeDialog);
    $("btn-mt-mark-close").addEventListener("click", closeMarks);
    return api;
  }

  window.OverlimitMultiSkills = { create, skillName };
})();
