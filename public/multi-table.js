/**
 * Multiplayer tables: the create dialog, the waiting room and the 3-6 seat table.
 * Loaded after client.js and uses its helpers (socket, t, showScreen, createCard, ...).
 * The server sends the whole visible table after every change ("table:state"), so this file
 * only draws what it was last told and never keeps a game state of its own.
 *
 * It is also what somebody in a spectator seat sees, here and at a 1v1 match (`duel`). The page
 * then borrows the place of one player at the near side; `table.watcher` tells the difference.
 */
(function initMultiTable() {
  "use strict";

  const SESSION_KEY = "overlimit_table_session_v1";
  const SEATS_KEY = "overlimit_table_seats_v1";
  const SAY_MS = 4500;
  const RAISE_UNIT = 25;
  /** Hands between two drafts: game/multi/skills/catalog.js. */
  const SKILL_PACE = { [GAME_MODE.STANDARD]: 5, [GAME_MODE.OVERDRIVE]: 3 };
  const HOTKEYS = { f: "fold", c: "call", r: "raise", a: "allin" };
  const $ = byId;
  const ui = {
    screen: $("screen-multi"), waiting: $("mt-waiting"), play: $("mt-play"), felt: $("mt-felt"), seats: $("mt-seats"),
    board: $("mt-board"), pot: $("mt-pot"), potValue: $("mt-pot-value"), sidePots: $("mt-side-pots"), result: $("mt-result"), dockResult: $("mt-dock-result"),
    blinds: $("mt-blinds"), self: $("mt-self"), selfCards: $("mt-self-cards"), selfName: $("mt-self-name"), selfChips: $("mt-self-chips"),
    selfAvatar: $("mt-self-initial"), selfNet: $("mt-self-net"), selfHand: $("mt-self-hand"), selfMarks: $("mt-self-marks"),
    selfBet: $("mt-self-bet"), selfBetValue: $("mt-self-bet-value"),
    dock: $("mt-dock"), status: $("mt-status"), here: $("btn-mt-here"), skip: $("btn-mt-skip"), openHands: $("btn-mt-open-hands"), skills: $("btn-mt-skills"), clock: $("mt-clock"),
    raiseLabel: $("mt-raise-label"), raiseValue: $("mt-raise-value"), callLabel: $("mt-call-label"), foldLabel: $("mt-fold-label"), callAmount: $("mt-call-amount"),
    allInValue: $("mt-allin-value"),
    createModal: $("mt-create-modal"), leaveModal: $("mt-leave-modal"), historyModal: $("mt-history-modal"), overModal: $("mt-over-modal"),
    actions: [...document.querySelectorAll("[data-mt-action]")], };

  let session = null; // { roomId, playerId, token }
  let table = null; // last table:state
  let results = [];
  let clockOffset = 0;
  let clockFrame = 0;
  let pendingTurn = "";
  let keyConfirm = null; // a key that wants a second press: all in, and folding when checking is free
  let moving = false; // cards that appear in this drawing are dealt, not just there
  let decks = null;
  let commitments = new Map();
  const draft = { gameMode: GAME_MODE.STANDARD, maxSeats: 6, skillsOn: false, watch: false };
  let near = null; // whose place a spectator looks from: a playerId
  const pods = new Map();
  const says = new Map();

  // —— Small helpers ——

  const amount = (value) => (value === null ? "—" : Number(value || 0).toLocaleString("en-US"));
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const scale = new window.OverlimitBetScale.BetScale($("mt-raise-scale"), (value) => { ui.raiseValue.textContent = amount(value); });
  // Which way a seat's bet lies from it, by number of players and position clockwise from you.
  // Where everybody sits, clockwise from your left. The first letter is the side (left, right,
  // top), the second how far up or along; multi-table.css has the places.
  const SLOTS = {
    wide: { 2: ["tc"], 3: ["lm", "rm"], 4: ["lm", "tc", "rm"], 5: ["lm", "tl", "tr", "rm"], 6: ["ll", "lu", "tc", "ru", "rl"] },
    small: { 2: ["tc"], 3: ["lu", "ru"], 4: ["lu", "tc", "ru"], 5: ["ll", "lu", "ru", "rl"], 6: ["ll", "lu", "tc", "ru", "rl"] },
  };
  const SIDE = { l: "left", t: "top", r: "right" };
  const smallScreen = window.matchMedia("(max-aspect-ratio: 11/10), (max-height: 520px)");
  const narrowPhone = window.matchMedia("(max-width: 350px)");
  function seatName(seat) {
    if (seat.kind === "bot" && seat.botNo) return t("multi.botName", { n: seat.botNo });
    return seat.name;
  }
  const iAmHost = () => Boolean(table && session && table.hostId === session.playerId);
  const isWatching = () => table.watcher || mySeat()?.status === "out";
  const musicBeds = new window.OverlimitTableMusic.BedKeeper();
  const mySeat = () => table?.seats[table.you] || null;
  const isPlaying = () => Boolean(table && table.phase !== "waiting");
  const isLive = (seat) => seat.status === "active" || seat.status === "allin";
  const errorText = (code) => {
    const key = `multi.err.${code}`;
    const text = t(key);
    return text === key ? t("multi.err.bad_request") : text;
  };

  /** Sends a request and resolves with the server's answer; a lost connection counts as a refusal. */
  function ask(event, payload = {}, { quiet = false } = {}) {
    if (!canSendRealtime({ notify: !quiet })) return Promise.resolve({ ok: false, error: "offline" });
    return new Promise((resolve) => {
      socket.timeout(7000).emit(event, payload, (lost, answer) => {
        const result = lost ? { ok: false, error: "timeout" } : answer;
        if (!result.ok && !quiet) showToast(errorText(result.error), "error");
        resolve(result);
      });
    });
  }

  const magic = window.OverlimitMultiSkills.create({
    table: () => table, ask, seatName, amount, make,
    placeOf: (index) => placeOf(index),
    podOf: (index) => [...pods.values()].find((pod) => pod.node.dataset.seat === String(index)) || null,
  });

  const chat = window.OverlimitGallery.createChat({ ask, describe: magic.describe });

  const identity = () => ({ playerName: getEffectivePlayerName(), playerId: state.playerId, locale: currentLocale() });

  function saveSession(next) {
    session = next;
    if (next) safeStorageSet("sessionStorage", SESSION_KEY, JSON.stringify(next));
    else safeStorageRemove("sessionStorage", SESSION_KEY);
  }

  function readSession() {
    try {
      const saved = JSON.parse(safeStorageGet("sessionStorage", SESSION_KEY, "null"));
      return saved?.roomId && saved?.token ? saved : null;
    } catch (_error) {
      return null;
    }
  }

  // —— Seats this device can take back ——

  /** Kept in localStorage: unlike the page's session, it survives closing the page. */
  function heldSeats() {
    try {
      const list = JSON.parse(safeStorageGet("localStorage", SEATS_KEY, "[]"));
      return Array.isArray(list) ? list : [];
    } catch (_error) {
      return [];
    }
  }

  function keepSeat({ roomId, playerId, token }) {
    const others = heldSeats().filter((held) => held.roomId !== roomId || held.playerId !== playerId);
    safeStorageSet("localStorage", SEATS_KEY, JSON.stringify([...others, { roomId, playerId, token }].slice(-8)));
  }

  const seatsAt = (roomId) => heldSeats().filter((held) => held.roomId === roomId)
    .map(({ playerId, token }) => ({ playerId, token }));

  // —— Entering and leaving ——

  /** The page may still remember a 1v1 room; the server has just taken us out of it. */
  function openTable(answer, resumed = false) {
    prepareManualRoomRequest();
    state.atLobby = false;
    saveSession({ roomId: answer.roomId, playerId: answer.playerId, token: answer.token });
    keepSeat(answer);
    results = answer.results || [];
    decks = null;
    closeModals();
    showScreen("multi");
    chat.refresh();
    render(null);
    if (!resumed && table?.phase === "waiting") tableMusicPlayer.accent("seated");
    if (!resumed && table?.handNo === 1 && table.phase === "pre_flop") tableMusicPlayer.accent("opening");
  }

  function clearTable() {
    table = null;
    commitments = new Map();
    pods.clear();
    ui.seats.textContent = "";
    forgetCards();
    says.forEach((timer) => clearTimeout(timer));
    says.clear();
    magic.reset();
    chat.reset();
    near = null;
    cancelAnimationFrame(clockFrame);
  }

  function closeModals() {
    [ui.createModal, ui.leaveModal, ui.historyModal, ui.overModal].forEach((modal) => setModalVisible(modal, false));
  }

  function backToLobby() {
    saveSession(null);
    clearTable();
    closeModals();
    state.atLobby = true;
    showScreen("auth");
  }

  async function createTable(practice) {
    if (state.matching) cancelMatchmaking({ silent: true });
    const buttons = [$("btn-mt-create"), $("btn-mt-practice")];
    buttons.forEach((button) => { button.disabled = true; });
    const answer = await ask("table:create", { ...identity(), ...draft, practice });
    buttons.forEach((button) => { button.disabled = false; });
    if (answer.ok) openTable(answer);
  }

  async function joinTable(roomId, password, { watch = false } = {}) {
    const answer = await ask("table:join", { ...identity(), roomId, password: password || undefined, seats: seatsAt(roomId), watch }, { quiet: true });
    endUiRequest("room");
    if (answer.ok) {
      openTable(answer);
      return;
    }
    state.atLobby = true;
    showScreen("auth");
    // No seat at the table, but there may be one beside it.
    if (!watch && (answer.error === "full" || answer.error === "started")) {
      offerToWatch(roomId, password);
      return;
    }
    if (answer.error === "password" || answer.error === "wrong_password") openJoinPasswordModal(roomId, watch);
    showToast(errorText(answer.error), "error");
  }

  let offered = null;
  function offerToWatch(roomId, password) {
    offered = { roomId, password };
    setModalVisible($("lobby-join-modal"), false);
    setModalVisible($("watch-offer-modal"), true);
    $("btn-watch-offer-go").focus({ preventScroll: true });
  }
  function closeOffer() {
    offered = null;
    setModalVisible($("watch-offer-modal"), false);
    $("btn-open-join").focus({ preventScroll: true });
  }

  /** A 1v1 room whose host watches. To play in one, the page has its own way (create_room). */
  async function createDuel() {
    const button = $("btn-duel-create");
    button.disabled = true;
    const answer = await ask("table:create", { ...identity(), duel: true, gameMode: state.gameMode, skillMode: state.skillMode });
    button.disabled = false;
    if (answer.ok) openTable(answer);
  }

  /** From a seat in a 1v1 waiting room to the one beside it. */
  async function leaveDuelSeat() {
    const answer = await ask("table:place", { to: "watch" });
    if (answer.ok) openTable(answer);
  }

  async function changePlace() {
    // A 1v1 match with skills needs a loadout, as when joining it with the code.
    if (table.watcher && table.duel && table.skillsOn && !isLoadoutConfigured()) {
      showToast(t("skill.needLab"), "error");
      return;
    }
    const answer = await ask("table:place", { to: table.watcher ? "play" : "watch" });
    // The 1v1 page has taken over; only what belongs to this one is put away.
    if (answer.ok && answer.duel) {
      saveSession(null);
      clearTable();
      closeModals();
    }
  }

  /** After a reload or a dropped connection: back to the same seat, or to the lobby if it is gone. */
  async function resumeTable() {
    const saved = session || readSession();
    if (!saved) return;
    session = saved;
    const answer = await ask("table:join", {
      ...identity(), playerId: saved.playerId, roomId: saved.roomId, reconnectToken: saved.token, resume: true,
      seats: seatsAt(saved.roomId),
    }, { quiet: true });
    if (answer.ok) openTable(answer, true);
    else if (!["offline", "timeout", "rate"].includes(answer.error)) {
      const wasOpen = ui.screen.classList.contains("active");
      backToLobby();
      if (wasOpen) showToast(t("multi.lost"), "info");
    }
  }

  function leaveTable(via) {
    if (socket.connected) socket.emit("table:leave", { via });
    backToLobby();
  }

  function askToLeave() {
    const me = table.watcher ? null : mySeat();
    const stillIn = isPlaying() && table.phase !== "game_over" && me && !me.place;
    if (!stillIn) return leaveTable("back");
    // With nobody else at the table there is nothing to come back to: it closes.
    const others = table.seats.some((seat, index) => index !== table.you && seat.kind === "human" && !seat.left);
    const body = $("mt-leave-body");
    body.dataset.i18n = others ? "multi.leaveBody" : "multi.leaveBodyAlone";
    body.textContent = t(body.dataset.i18n);
    setModalVisible(ui.leaveModal, true);
  }

  // —— Waiting room ——

  function renderWaiting() {
    const host = iAmHost();
    const { duel } = table;
    $("mt-room-id").textContent = table.roomId;
    const title = $("mt-waiting-title");
    title.dataset.i18n = duel ? "watch.duelTitle" : "multi.title";
    title.textContent = t(title.dataset.i18n);
    $("mt-waiting-note").textContent = t(duel ? "watch.duelNote" : "multi.share");
    $("mt-host-tools").classList.toggle("hidden", !host);
    $("mt-guest-note").classList.toggle("hidden", host || Boolean(duel));
    const people = duel && table.seats.some((seat) => seat.kind === "human");
    const ready = duel ? table.seats.length === 2 && !people : table.seats.length >= 3;
    $("btn-mt-start").disabled = !ready;
    $("btn-mt-start").textContent = ready ? t("multi.start") : !duel ? t("multi.startNeed")
      : table.seats.length < 2 ? t("watch.duelStartNeed", { count: 2 - table.seats.length }) : t("watch.duelStartWait");
    $("btn-mt-password").textContent = table.hasPassword ? t("wait.pwdOn") : t("wait.setPassword");

    // Both are rules of the multiplayer table; a 1v1 room is made with or without skills.
    ui.openHands.classList.toggle("hidden", Boolean(duel));
    ui.skills.classList.toggle("hidden", Boolean(duel));
    window.OverlimitGallery.renderBox($("mt-gallery"), table.gallery, {
      host, me: session?.playerId, watching: table.watcher, ask, onMove: changePlace,
      canMove: table.watcher ? table.seats.length < table.maxSeats : table.gallery?.watchers.length < table.gallery?.seats && (table.gallery.open || host),
    });

    // Everybody sees the switch, only the host can turn it. A secret match overrules it.
    const { secret } = table.gallery;
    ui.openHands.setAttribute("aria-checked", String(table.openHands && !secret));
    ui.openHands.disabled = !host || secret;
    $("mt-open-hands-note").textContent = t(secret ? "watch.openHandsSecret" : table.openHands ? "multi.openHandsOn" : "multi.openHandsOff");
    ui.skills.setAttribute("aria-checked", String(table.skillsOn));
    ui.skills.disabled = !host;
    $("mt-skills-note").textContent = t(table.skillsOn ? "multi.skillsNoteOn" : "multi.skillsNoteOff");

    const list = $("mt-waiting-seats");
    list.textContent = "";
    table.seats.forEach((seat) => {
      const row = make("li", `mt-row is-${seat.kind}`);
      row.append(avatar(seat));
      const copy = make("div", "mt-row-copy");
      copy.append(make("strong", "", seatName(seat)));
      const tags = [
        seat.playerId === table.hostId && t("multi.host"),
        seat.playerId === state.playerId && t("multi.you"),
        seat.kind === "bot" && t("multi.bot"),
        // Until the model has thought of a nickname, its real name stands in for it.
        seat.kind === "ai" && (seat.naming ? t("multi.naming") : seat.name === seat.model.name ? "AI" : seat.model.name),
        !seat.online && t("multi.offline"),
        duel && seat.kind === "human" && seat.online && !seat.ready && t("watch.building"),
      ].filter(Boolean);
      copy.append(make("small", "", listJoin(tags)));
      row.append(copy);
      if (host && seat.playerId !== session?.playerId && (seat.kind !== "human" || !seat.online)) {
        const remove = make("button", "mt-remove");
        remove.type = "button";
        remove.innerHTML = window.OverlimitIcons.ui("close");
        remove.setAttribute("aria-label", t("multi.remove", { name: seatName(seat) }));
        remove.addEventListener("click", () => ask("table:remove", { playerId: seat.playerId }));
        row.append(remove);
      }
      list.append(row);
    });
    const free = table.maxSeats - table.seats.length;
    if (free > 0) {
      const row = make("li", "mt-row is-empty");
      const seat = make("span", "seat-avatar");
      seat.innerHTML = window.OverlimitIcons.ui("plus");
      row.append(seat, make("span", "mt-row-copy", t("multi.empty", { count: free })));
      list.append(row);
    }
    renderInvites(host);
  }

  /** One button per guest the host can seat: the bot, then every model that is open. */
  function renderInvites(host) {
    const full = table.seats.length >= table.maxSeats;
    $("mt-invite").classList.toggle("hidden", !host);
    const guests = [{ payload: { kind: "bot" }, label: [t("multi.bot"), t("multi.botUse")] },
      ...table.aiModels.map((model) => ({ payload: { kind: "ai", model: model.id }, label: modelName(model) }))];
    $("mt-invite-list").replaceChildren(...guests.map(({ payload, label }) => {
      const button = guestButton(...label, () => ask("table:add", payload));
      button.disabled = full;
      button.setAttribute("aria-label", t("multi.inviteOne", { name: payload.kind === "bot" ? label[0] : label.join(" ").trim() }));
      return button;
    }));
  }

  /** The practice bot plays this seat for now: its player left, or the AI model did not answer. */
  const hasStandIn = (seat) => seat.takenOver || seat.aiLive === false;

  function paintAvatar(node, seat) {
    const sign = seat.kind === "bot" || hasStandIn(seat) ? "bot" : [...seatName(seat)][0] || "?";
    if (node.dataset.initial === sign) return;
    node.dataset.initial = sign;
    if (sign === "bot") node.innerHTML = window.OverlimitIcons.ui("bot");
    else node.textContent = sign;
  }

  function avatar(seat) {
    const node = make("span", "seat-avatar");
    node.setAttribute("aria-hidden", "true");
    paintAvatar(node, seat);
    return node;
  }

  // —— Table ——

  /**
   * Draws a row of cards. A row is only rebuilt when it holds something else; then the new
   * cards are dealt out of the middle, and hidden cards that are shown now turn over.
   */
  function renderCards(container, cards, { count = cards.length, back = false, slot = false, best = null, order } = {}) {
    const signature = [cards.map((card) => card.code).join(), count, back, slot, currentLocale()].join("|");
    if (container.dataset.signature !== signature) {
      const [codes = "", shown = "0"] = (container.dataset.signature || "").split("|");
      const before = codes.split(",");
      const turnOver = !codes && !slot && Number(shown) > 0 && cards.length > 0;
      container.dataset.signature = signature;
      container.replaceChildren(...Array.from({ length: count }, (_value, index) => (
        createCard(cards[index], { back: back && !cards[index], slot: slot && !cards[index] })
      )));
      const nodes = [...container.children];
      if (moving && turnOver) {
        nodes.forEach((node, index) => {
          node.style.setProperty("--deal-i", String(index));
          node.classList.add("is-revealed");
        });
      } else if (moving) {
        dealCards(nodes.filter((_node, index) => (cards[index] ? cards[index].code !== before[index] : back)), order, ui.board);
      }
    }
    [...container.children].forEach((node) => {
      const code = node.dataset.cardCode;
      node.classList.toggle("mt-best", Boolean(code && best?.has(code)));
      node.classList.toggle("mt-dim", Boolean(code && best && !best.has(code)));
    });
  }

  /** A new hand: every row is empty again, so the next cards are dealt even if they look the same. */
  function forgetCards() {
    [ui.board, ui.selfCards, ...[...pods.values()].map((pod) => pod.cards)].forEach((row) => { delete row.dataset.signature; });
  }

  /** Two rounds, starting left of the button, the way cards are dealt at a table. */
  const dealOrder = (seat) => (index) => ((seat - table.button - 1 + table.seats.length) % table.seats.length) + index * table.seats.length;

  function buildPod() {
    const node = make("article", "mt-seat");
    node.innerHTML = `
      <div class="mt-pod-cards"></div>
      <div class="mt-pod">
        <div class="mt-plate">
          <span class="seat-avatar" aria-hidden="true"></span>
          <div class="mt-plate-copy"><strong></strong><span class="mt-plate-line"><b class="mt-chips"></b><small class="mt-model"></small></span></div>
          <span class="mt-marks"></span>
          <button class="mt-skills-open" type="button" hidden></button>
        </div>
        <span class="mt-act"></span>
        <span class="mt-magic"></span>
        <p class="mt-say hidden" role="status"></p>
      </div>
      <span class="mt-bet"><i class="chip-mark" aria-hidden="true"></i><b></b></span>`;
    ui.seats.append(node);
    // Both the plate and the row of signs under it lead to what these skills do.
    const openSkills = () => magic.openSkillsOf(Number(node.dataset.seat));
    node.querySelector(".mt-skills-open").addEventListener("click", openSkills);
    node.querySelector(".mt-magic").addEventListener("click", openSkills);
    return {
      node, skillsOpen: node.querySelector(".mt-skills-open"),
      cards: node.querySelector(".mt-pod-cards"), plate: node.querySelector(".mt-plate"), name: node.querySelector("strong"),
      chips: node.querySelector(".mt-chips"), model: node.querySelector(".mt-model"), avatar: node.querySelector(".seat-avatar"), marks: node.querySelector(".mt-marks"), act: node.querySelector(".mt-act"),
      bet: node.querySelector(".mt-bet"), betValue: node.querySelector(".mt-bet b"), say: node.querySelector(".mt-say"), magic: node.querySelector(".mt-magic"),
    };
  }

  function actionText(last) {
    if (!last) return "";
    // The chips in front of the cards say how much. The narrowest phones have no room to say it twice.
    if (narrowPhone.matches) return t(`action.${last.action}`);
    return t(`multi.act.${last.action}`, { amount: amount(last.action === "call" ? last.paid : last.to) });
  }

  function seatNote(seat, index) {
    if (seat.place > 1) return t("multi.place", { place: seat.place });
    if (table.result && table.phase === "hand_end") {
      const won = table.result.net[index];
      const hand = table.result.hands.find((entry) => entry.seat === index);
      if (won > 0) return `+${amount(won)}`;
      if (hand) return localizeIncoming(hand.handName);
    }
    if (seat.left) return seat.lastAction ? actionText(seat.lastAction) : t("multi.left");
    if (!seat.online) return t("multi.offline");
    if (seat.lastAction) return actionText(seat.lastAction);
    if (seat.away) return t("multi.awayTag");
    return seat.streetBet ? `${t(index === table.smallBlind ? "multi.small" : "multi.big")} ${amount(seat.streetBet)}` : "";
  }

  function renderMarks(container, seat, index) {
    container.textContent = "";
    if (table.phase === "game_over") return;
    const mark = (className, text, title) => {
      const node = make("i", className, text);
      node.title = title;
      container.append(node);
    };
    if (index === table.button) mark("mt-dealer", "D", t("multi.dealer"));
    if (index === table.smallBlind) mark("mt-blind", "SB", t("multi.small"));
    if (index === table.bigBlind) mark("mt-blind", "BB", t("multi.big"));
  }

  function bestCodes() {
    if (table.phase !== "hand_end" || !table.result?.hands.length) return null;
    const winner = table.result.pots[0]?.winners[0]?.seat;
    return new Set(table.result.hands.find((hand) => hand.seat === winner)?.bestFive || []);
  }

  function renderBet(node, value, seat) {
    node.classList.toggle("is-empty", !seat.streetBet);
    // The last amount stays while it fades out, so it does not flash a zero.
    if (seat.streetBet) rollNumber(value, seat.streetBet, amount);
    else delete value.dataset.value;
  }

  function renderPods(best) {
    const count = table.seats.length;
    const slots = SLOTS[smallScreen.matches ? "small" : "wide"][count];
    const keep = new Set();
    table.seats.forEach((seat, index) => {
      if (index === table.you) return;
      const key = `${index}:${seat.playerId}:${seat.kind}`;
      keep.add(key);
      if (!pods.has(key)) pods.set(key, buildPod());
      const pod = pods.get(key);
      const won = table.phase === "hand_end" && table.result?.net[index] > 0;
      const slot = slots[(index - table.you + count) % count - 1];
      pod.node.dataset.slot = slot;
      pod.node.dataset.side = SIDE[slot[0]];
      pod.node.dataset.seat = String(index);
      pod.node.className = ["mt-seat",
        table.turn?.seat === index && "is-turn",
        seat.status === "folded" && "is-folded",
        seat.place > 1 && "is-out",
        (!seat.online || seat.left) && "is-offline",
        won && "is-winner",
      ].filter(Boolean).join(" ");
      pod.name.textContent = seatName(seat);
      rollNumber(pod.chips, seat.chips, amount);
      // An AI player can get its nickname after it sat down, so the initial follows the name.
      paintAvatar(pod.avatar, seat);
      const standIn = hasStandIn(seat) ? t("multi.standIn") : "";
      pod.model.textContent = standIn || seat.model?.tag || "";
      pod.plate.title = [seat.model?.name, standIn].filter(Boolean).join(", ");
      pod.act.textContent = seatNote(seat, index);
      const shown = won && table.result.hands.find((entry) => entry.seat === index);
      // Phones leave this out: the result line names the winning hand already.
      if (shown) pod.act.append(make("span", "mt-act-hand", localizeIncoming(shown.handName)));
      pod.act.dataset.action = seat.lastAction?.action || "";
      renderBet(pod.bet, pod.betValue, seat);
      renderMarks(pod.marks, seat, index);
      // Players who are out may also be sent folded hands; those stay up, dimmed like the seat.
      const open = seat.cards.length > 0;
      const showing = open || (isLive(seat) && seat.hasCards);
      // One card that a skill showed you lies open beside the one you do not know.
      const seen = open ? seat.cards : showing ? magic.peek(seat) : [];
      pod.cards.classList.toggle("is-open", open || seen.length > 0);
      magic.renderSeat(pod, seat, index);
      renderCards(pod.cards, seen, { count: showing ? 2 : 0, back: true, best: open && isLive(seat) ? best : null, order: dealOrder(index) });
    });
    pods.forEach((pod, key) => {
      if (keep.has(key)) return;
      pod.node.remove();
      pods.delete(key);
    });
  }

  /**
   * The pot split by all-ins, main pot first. Bets of a street still being played lie in front of
   * their players, and what nobody has matched goes back, so neither makes a side pot.
   */
  function splitPot() {
    const paid = table.seats.map((seat) => seat.totalBet - (table.turn ? seat.streetBet : 0));
    const levels = [...new Set(paid.filter((bet, index) => bet > 0 && table.seats[index].status === "allin"))].sort((a, b) => a - b);
    let floor = 0;
    return [...levels, Infinity].map((level) => {
      const shares = paid.map((bet) => Math.max(0, Math.min(bet, level) - floor));
      floor = level;
      return { total: shares.reduce((sum, share) => sum + share, 0), players: shares.filter(Boolean).length };
    }).filter((pot) => pot.players > 1).map((pot) => pot.total);
  }

  function renderCenter(best) {
    renderCards(ui.board, table.board, { count: 5, slot: true, best });
    if (table.skillsOn) magic.renderBoard(ui.board);
    const settled = table.phase === "hand_end" && table.result;
    rollNumber(ui.potValue, settled ? table.result.pot : table.pot, amount);
    const [main, ...side] = settled ? [] : splitPot();
    ui.sidePots.replaceChildren(...(side.length ? [main, ...side] : []).map((total, at) => {
      const node = make("span", "", at === 0 ? t("multi.mainShort") : t("multi.sideShort", { n: side.length > 1 ? at : "" }).trim());
      node.append(make("b", "", amount(total)));
      return node;
    }));
    const names = table.seats.map(seatName);
    const lines = settled ? resultLines(table.result, names).map((line) => make("p", "", line)) : [];
    // The table has room for three lines. What does not fit stands in the match record.
    const extra = settled ? magic.resultLines(table.result.skills, names).slice(0, Math.max(0, (isWatching() ? 2 : 3) - lines.length)) : [];
    lines.push(...extra.map((line) => make("p", "mt-skill-line", line)));
    [ui.result, ui.dockResult].forEach((node) => node.replaceChildren(...lines.map((line) => line.cloneNode(true))));
  }

  /** One line per pot; a single pot reads as a sentence with the winning hand. */
  function resultLines(result, names) {
    const handOf = (seat) => localizeIncoming(result.hands.find((hand) => hand.seat === seat)?.handName) || "";
    if (result.pots.length === 1) {
      const [pot] = result.pots;
      const [first] = pot.winners;
      if (pot.winners.length > 1) {
        return [t("multi.splitWith", { names: listJoin(pot.winners.map(({ seat }) => names[seat])), hand: handOf(first.seat), amount: amount(pot.amount) })];
      }
      // Everything in the middle can have gone back to its owners.
      const key = first.amount === 0 ? "multi.winsNothing" : result.reason === "showdown" ? "multi.winsWith" : "multi.wins";
      return [t(key, { name: names[first.seat], amount: amount(first.amount), hand: handOf(first.seat) })];
    }
    return result.pots.map((pot, at) => t("multi.potLine", {
      pot: at ? t("multi.potSide", { n: at }) : t("multi.potMain"),
      names: listJoin(pot.winners.map(({ seat }) => `${names[seat]}${handOf(seat) ? ` (${handOf(seat)})` : ""}`)),
      amount: amount(pot.amount),
    }));
  }

  function renderSelf(best) {
    const me = mySeat();
    if (!me) return;
    ui.selfName.textContent = table.watcher ? seatName(me) : me.name;
    paintAvatar(ui.selfAvatar, me);
    rollNumber(ui.selfChips, me.chips, amount);
    const net = table.phase === "hand_end" ? table.result?.net[table.you] : 0;
    ui.selfNet.textContent = net ? `${net > 0 ? "+" : "−"}${amount(Math.abs(net))}` : "";
    ui.selfNet.className = `mt-self-net ${net > 0 ? "is-up" : "is-down"}`;
    ui.selfHand.textContent = me.cards.length && table.hint ? localizeIncoming(table.hint.handName) : "";
    renderBet(ui.selfBet, ui.selfBetValue, me);
    renderMarks(ui.selfMarks, me, table.you);
    const shown = table.result?.hands.some((hand) => hand.seat === table.you);
    // A spectator of a secret match sees the back of these cards too.
    const hidden = table.watcher && !me.cards.length && me.hasCards && isLive(me);
    renderCards(ui.selfCards, me.cards, { ...(hidden ? { count: 2, back: true } : {}), best: shown ? best : null, order: dealOrder(table.you) });
    ui.self.classList.toggle("is-turn", table.turn?.seat === table.you);
    ui.self.classList.toggle("is-folded", me.status === "folded");
    ui.self.classList.toggle("is-out", me.place > 1);
    ui.self.classList.toggle("is-winner", net > 0);
  }

  function statusText() {
    const me = mySeat();
    const { turn } = table;
    if (table.watcher) {
      // The rail already shows whose turn it is.
      return table.phase === "game_over" ? "" : t(table.gallery.secret ? "watch.statusSecret" : "watch.status");
    }
    if (me.place > 1) {
      const place = t("multi.out", { place: me.place });
      if (me.status !== "out" || table.phase === "game_over") return place;
      // Whoever is let into the chat can see for themselves that the hands are open.
      return table.chat ? t("watch.out", { place: me.place }) : `${place}\n${t(table.watching ? "multi.watchOpen" : "multi.watchClosed")}`;
    }
    if (table.paused) return t("multi.paused");
    if (me.away) return t("multi.away");
    if (table.entry) return t(table.entry.price !== null ? "multi.entryAsk" : "multi.entryWait");
    if (turn?.legal) return table.magic?.cap && !table.duel ? t("multi.turnCap", { cap: amount(table.magic.cap) }) : t("game.yourTurn");
    if (turn) return t("multi.turnOf", { name: seatName(table.seats[turn.seat]) });
    if (table.phase === "hand_end") return "";
    if (table.phase === "draft") return t("multi.drafting");
    if (me.status === "folded") return t(me.magic?.marks.includes("SPECTATE") ? "multi.audience" : "multi.folded");
    if (me.status === "allin") return t("multi.allInWait");
    return table.handNo && !table.board.length ? t("multi.dealing") : "";
  }

  /**
   * What the buttons can do now. Best Audience has its say with two of them: coming in is
   * the call, staying out the fold. `entry` is that price.
   */
  function choices() {
    const entry = table.watcher ? null : table.entry?.price ?? null;
    if (entry !== null) return { entry, actions: ["fold", "call"], toCall: entry };
    return pendingTurn === table.turn?.id ? null : table.turn?.legal;
  }

  function renderDock() {
    const me = mySeat();
    const legal = choices();
    const entering = legal?.entry != null;
    const can = (action) => Boolean(socket.connected && legal?.actions.includes(action));
    ui.status.textContent = statusText();
    ui.here.classList.toggle("hidden", !me.away || me.place > 1 || table.watcher);
    ui.dock.classList.toggle("is-my-turn", Boolean(legal));
    // The dock shrinks for spectators from the next hand on: the one that beat them stays on show.
    ui.dock.classList.toggle("is-watching", isWatching());
    const talking = Boolean(table.chat && isWatching() && table.phase !== "game_over");
    ui.dock.classList.toggle("has-chat", talking);
    chat.show(talking);
    const { skip } = table;
    ui.skip.classList.toggle("hidden", !skip);
    if (skip) {
      const waiting = skip.mine && !skip.on;
      ui.skip.textContent = `${t(skip.mine ? "multi.skipStop" : "multi.skip")}${skip.needed > 1 ? ` ${skip.votes}/${skip.needed}` : ""}`;
      ui.skip.title = waiting ? t("multi.skipWait") : "";
      ui.skip.setAttribute("aria-pressed", String(skip.mine));
    }

    const passive = can("check") ? "check" : "call";
    ui.actions.forEach((button) => {
      const { mtAction } = button.dataset;
      button.disabled = !(mtAction === "call" ? can("check") || can("call") : can(mtAction));
    });
    ui.foldLabel.textContent = t(entering ? "multi.stayOut" : "action.fold");
    ui.callLabel.textContent = t(entering ? "multi.comeIn" : passive === "call" && legal?.toCall ? "action.call" : "action.check");
    ui.callAmount.textContent = can("call") ? amount(legal.toCall) : "";
    ui.allInValue.textContent = can("allin") ? amount(legal.allInTo) : "";
    const raising = can("raise");
    const word = t(table.currentBet > 0 ? "action.raiseTo" : "action.bet");
    ui.raiseLabel.textContent = word;
    const labels = ["min", "halfPot", "pot", "max"].map((name) => t(`action.${name}`));
    if (raising) {
      const pot = table.pot + legal.toCall;
      scale.open({
        amounts: [legal.minRaiseTo, table.currentBet + pot / 2, table.currentBet + pot, legal.maxRaiseTo],
        labels,
        unit: RAISE_UNIT,
        describe: (value) => `${word} ${amount(value)}`,
      });
      ui.raiseValue.textContent = amount(scale.amount);
    } else {
      scale.close(labels);
      ui.raiseValue.textContent = "";
    }
  }

  function renderTopbar() {
    const { blinds } = table;
    if (!isPlaying() || !blinds || table.phase === "game_over") {
      ui.blinds.textContent = table.phase === "waiting" ? t(table.gameMode === GAME_MODE.OVERDRIVE ? "lobby.overdrive" : "lobby.standard") : "";
      return;
    }
    const now = t("multi.blinds", { hand: table.handNo, small: amount(blinds.small), big: amount(blinds.big) });
    if (!blinds.next) { // 1v1: they never rise
      ui.blinds.replaceChildren(make("strong", "", now));
      return;
    }
    const rise = { small: amount(blinds.next.small), big: amount(blinds.next.big), count: blinds.handsLeft + 1 };
    ui.blinds.textContent = "";
    ui.blinds.append(make("strong", "", now), make("span", "", blinds.handsLeft ? t("multi.blindsNext", rise) : t("multi.blindsLast", rise)));
  }

  // —— The turn: the light on the rail and the clock ——

  function renderLight() {
    const { turn } = table;
    if (!isPlaying() || !turn) {
      lightTurn(null);
      return;
    }
    const mine = turn.seat === table.you;
    const plate = mine ? null : placeOf(turn.seat);
    lightTurn(mine || !plate ? 25 : rimPosition(plate), mine ? "self" : "other");
  }

  function runClock() {
    cancelAnimationFrame(clockFrame);
    // Coming in as Best Audience has a clock of its own.
    const turn = table?.turn || (table?.entry?.price != null && !table.watcher ? { ...table.entry, seat: table.you } : null);
    const seat = turn && table.seats[turn.seat];
    const face = turn && (turn.seat === table.you ? ui.selfAvatar : placeOf(turn.seat)?.querySelector(".seat-avatar"));
    const paint = () => {
      // Bots and AI players show that they are thinking, not a countdown.
      const timed = turn && seat.kind === "human";
      const left = timed ? Math.max(0, turn.deadline - Date.now() - clockOffset) : 0;
      const urgent = Boolean(timed && left < 7000);
      const seconds = timed ? String(Math.ceil(left / 1000)) : "";
      if (ui.clock.textContent !== seconds) ui.clock.textContent = seconds;
      ui.clock.classList.toggle("urgent", urgent);
      face?.style.setProperty("--ring", timed ? Math.min(1, left / Math.max(1, turn.deadline - turn.startedAt)).toFixed(3) : "0");
      ui.screen.classList.toggle("is-thinking", Boolean(turn && !timed));
      ui.screen.classList.toggle("is-urgent", urgent);
      $("world-table").classList.toggle("is-urgent", urgent);
      if (timed && left > 0) clockFrame = requestAnimationFrame(paint);
    };
    paint();
  }

  // —— Drawing and effects ——

  function render(event) {
    if (!table) return;
    const playing = isPlaying();
    // Skipping to the end goes by too fast for sounds, effects and cards in flight.
    const live = Boolean(event && !table.skip?.on);
    moving = live;
    if (event?.type === "hand") forgetCards();
    ui.waiting.classList.toggle("hidden", playing);
    ui.play.classList.toggle("hidden", !playing);
    $("btn-mt-history").classList.toggle("hidden", !playing);
    magic.clockOffset = clockOffset;
    ui.felt.classList.toggle("is-overdrive", table.gameMode === GAME_MODE.OVERDRIVE);
    ui.screen.classList.toggle("is-watcher", Boolean(table.watcher));
    ui.screen.classList.toggle("is-duel", Boolean(table.duel));
    window.OverlimitGallery.renderChip($("mt-watchers"), playing ? table.gallery : null);
    renderTopbar();
    if (!playing) {
      chat.show(false);
      renderWaiting();
    } else {
      const best = bestCodes();
      renderPods(best);
      renderCenter(best);
      renderSelf(best);
      renderDock();
    }
    if (table.watcher && !table.seats.length) magic.reset();
    else magic.render();
    moving = false;
    renderLight();
    runClock();
    if (table.phase === "game_over") renderGameOver();
    else setModalVisible(ui.overModal, false);
    updateAmbientAudio();
    if (live) playEvent(event);
  }

  const placeOf = (index) => (index === table.you ? ui.self.querySelector(".player-console") : ui.seats.querySelector(`[data-seat="${index}"] .mt-plate`));

  function playEvent(event) {
    if (event.type === "hand") {
      if (table.handNo === 1) tableMusicPlayer.accent("opening");
      playTone("deal");
      prepareAllInFx();
      if (event.levelUp) showToast(t("multi.levelUp", { small: amount(table.blinds.small), big: amount(table.blinds.big) }), "info");
    } else if (event.type === "action") {
      if (event.allInFx) playAllInEffect(event.allInFx);
      else playTone(event.action === "allin" ? (event.raised ? "raise" : "call") : event.action);
      if (event.paid) animateChipFlow(placeOf(event.seat), ui.pot, event.raised ? 5 : 3);
      if (event.refund) {
        animateChipFlow(ui.pot, placeOf(event.seat), 5);
        magic.play({ type: "skill", skill: "RETREAT", seat: event.seat, refund: event.refund, status: "REVEALED" });
      }
    } else if (["skill", "own_skill", "told"].includes(event.type)) {
      // Only the open event is public. Its private follow-up must not chime twice.
      if (event.type === "skill" && event.status === "SUCCESS" &&
          ["CHEAT", "DESTINY", "NULLIFICATION", "INTIMIDATION", "FAIRNESS"].includes(event.skill)) tableMusicPlayer.accent("arcana");
      magic.play(event);
      if (event.skill === "TAX") event.paid.forEach((entry) => animateChipFlow(placeOf(entry.seat), placeOf(event.seat), 4));
    } else if (event.type === "entered") {
      playTone("raise");
      event.coming.forEach((entry) => animateChipFlow(placeOf(entry.seat), ui.pot, 5));
    } else if (event.type === "draft" || event.type === "picked") {
      playTone(event.type === "draft" ? "upgrade" : "chips");
    } else if (event.type === "result" && table.watcher) {
      // Nobody at this table is you: the chips move, and only an exit has its own sound.
      flowResult();
      resultLines(table.result, table.seats.map(seatName)).forEach((text) => chat.add({ kind: "result", text }));
      if (table.result.out.length && state.settings.music > 0) tableMusicPlayer.accent("eliminated");
      else playTone("chips");
    } else if (event.type === "turn" && table.turn?.legal) {
      playTone("connect");
    } else if (event.type === "runout") {
      playTone("deal"); // the hands turn up; the shows belong to the all-ins before this
    } else if (event.type === "street") {
      playTone(event.phase);
    } else if (event.type === "result") {
      flowResult();
      if (table.chat) resultLines(table.result, table.seats.map(seatName)).forEach((text) => chat.add({ kind: "result", text }));
      const mine = table.result.net[table.you];
      const rivals = table.seats.map((seat, index) => ({ chips: seat.chips, before: seat.chips - table.result.net[index] }))
        .filter((_, index) => index !== table.you);
      const sting = window.OverlimitTableMusic.settlementSting({
        eliminated: table.result.out.includes(table.you),
        rare: table.result.reason === "showdown" && table.result.hands.some((hand) => hand.category >= 8),
        won: mine > 0 && table.result.pots.some((pot) => pot.winners.some((w) => w.seat === table.you)),
        comeback: window.OverlimitTableMusic.isComeback({
          before: mySeat().chips - mine, after: mySeat().chips, allIn: mySeat().status === "allin",
          rivalBefore: Math.max(...rivals.map((seat) => seat.before)), rivalAfter: Math.max(...rivals.map((seat) => seat.chips)),
          blind: table.blinds.big, pot: table.result.pot,
        }),
        revealed: table.result.skills?.some((line) => ["null_hole", "null_board"].includes(line.kind)),
      }) || (table.result.out.length ? "eliminated" : null);
      if (sting && state.settings.music > 0) tableMusicPlayer.accent(sting);
      else playTone(mine > 0 ? "win" : mine < 0 && mySeat().status !== "folded" ? "lose" : "chips");
    } else if (event.type === "game_over") {
      if (!state.settings.music) playTone(table.watcher || mySeat()?.place === 1 ? "win" : "lose");
    } else if (event.type === "joined") {
      playTone("connect");
    }
  }

  /** From the pot to whoever won it, then the chips that skills move from seat to seat. */
  function flowResult() {
    table.result.net.forEach((net, index) => { if (net > 0) animateChipFlow(ui.pot, placeOf(index), 7); });
    const moves = (table.result.skills || []).flatMap((line) => (line.kind === "transfer" ? [line] : line.kind === "bounty_lost" ? [{ from: line.by, to: line.target }]
      : line.kind === "bounty_won" ? line.paid.map((entry) => ({ from: line.target, to: entry.seat })) : []));
    const { handId } = table;
    setTimeout(() => { if (table?.handId === handId && table.phase === "hand_end") magic.playResult(table.result.skills); }, 900 + moves.length * 450);
    moves.forEach((line, at) => setTimeout(() => { if (table?.handId === handId) animateChipFlow(placeOf(line.from), placeOf(line.to), 5); }, 700 + at * 450));
  }

  function renderGameOver() {
    const me = table.watcher ? null : mySeat();
    const winner = table.seats.find((seat) => seat.place === 1);
    $("mt-over-title").textContent = me?.place === 1 ? t("multi.champion") : t("multi.championOther", { name: seatName(winner) });
    const list = $("mt-ranking");
    list.textContent = "";
    [...table.seats].sort((a, b) => a.place - b.place).forEach((seat) => {
      const row = make("li", seat === me ? "is-me" : "");
      row.append(make("b", "", String(seat.place)), avatar(seat), make("span", "", seatName(seat)));
      if (seat.takenOver) row.append(make("small", "", t("multi.standIn")));
      list.append(row);
    });
    // In a 1v1 match with a person in it, the two players vote on another one themselves.
    const host = iAmHost() && (!table.duel || table.canRestart);
    $("btn-mt-again").classList.toggle("hidden", !host);
    const wait = $("mt-over-wait");
    wait.classList.toggle("hidden", host);
    wait.dataset.i18n = table.duel && !table.canRestart ? "watch.waitPlayers" : "multi.waitHostAgain";
    wait.textContent = t(wait.dataset.i18n);
    renderFairness();
    showKeepName($("btn-mt-keep-name"), me?.name);
    setModalVisible(ui.overModal, true);
  }

  function renderHistory() {
    const list = $("mt-history-list");
    list.textContent = "";
    if (!results.length) list.append(make("li", "is-empty", t("multi.historyEmpty")));
    [...results].reverse().forEach((result) => {
      const row = make("li");
      const names = table.seats.map(seatName);
      const net = table.watcher ? null : result.net[table.you];
      const head = make("div", "mt-history-head");
      head.append(make("strong", "", t("multi.handNo", { hand: result.handNo })));
      if (net != null) head.append(make("b", net > 0 ? "is-up" : net < 0 ? "is-down" : "", net ? `${net > 0 ? "+" : "−"}${amount(Math.abs(net))}` : "0"));
      row.append(head);
      const cards = make("div", "mt-history-board");
      if (result.board.length) {
        renderCards(cards, result.board);
        row.append(cards);
      }
      [...resultLines(result, names), ...magic.resultLines(result.skills, names)].forEach((line) => row.append(make("p", "", line)));
      list.append(row);
    });
  }

  // —— Fairness: the decks published after the match must match the codes shown before each deal ——

  async function verifyDecks() {
    if (!decks || !window.crypto?.subtle) return;
    let checked = 0;
    let failed = 0;
    for (const deck of decks) {
      const announced = commitments.get(deck.handId);
      const hash = await sha256Hex(deck.handId + deck.mode + deck.skillMode + deck.deck + deck.nonce);
      const complete = new Set(deck.deck.split(",")).size === 52;
      // A hand played while this page was away has no earlier code to compare with.
      if (hash !== deck.commitment || !complete || (announced && announced !== deck.commitment)) failed += 1;
      else if (announced) checked += 1;
    }
    decks = { checked, failed, done: true };
    renderFairness();
  }

  function renderFairness() {
    const node = $("mt-fairness");
    if (!decks) node.textContent = "";
    else if (!decks.done) node.textContent = t("multi.fairChecking");
    else node.textContent = decks.failed ? t("multi.fairFail", { count: decks.failed }) : t("multi.fairOk", { count: decks.checked });
    node.classList.toggle("is-bad", Boolean(decks?.failed));
  }

  // —— Player input ——

  async function act(action) {
    if (table?.entry?.price != null && !table.watcher) {
      if (!["fold", "call"].includes(action)) return;
      const price = table.entry.price;
      table.entry.price = null;
      renderDock();
      const answer = await ask("table:skill", { skill: "SPECTATE", target: { enter: action === "call" } });
      if (!answer.ok && table?.entry) {
        table.entry.price = price;
        renderDock();
      }
      return;
    }
    const { turn } = table || {};
    if (!turn?.legal || pendingTurn === turn.id) return;
    const real = action === "call" && turn.legal.actions.includes("check") ? "check" : action;
    if (!turn.legal.actions.includes(real)) return;
    pendingTurn = turn.id;
    ensureAudioContext();
    renderDock();
    const answer = await ask("table:action", { action: real, amount: real === "raise" ? scale.amount : undefined, turnId: turn.id });
    if (!answer.ok) {
      pendingTurn = "";
      if (table) renderDock();
    }
  }

  function say(playerId, text) {
    const seat = table?.seats.findIndex((entry) => entry.playerId === playerId);
    const pod = [...pods.values()].find((entry) => entry.node.dataset.seat === String(seat));
    if (!pod) return;
    pod.say.textContent = text;
    pod.say.classList.remove("hidden");
    clearTimeout(says.get(playerId));
    says.set(playerId, setTimeout(() => pod.say.classList.add("hidden"), SAY_MS));
  }

  function chooseOption(name, value) {
    document.querySelectorAll(`[data-mt-${name}]`).forEach((button) => {
      const active = button.getAttribute(`data-mt-${name}`) === String(value);
      button.setAttribute("aria-checked", String(active));
      button.tabIndex = active ? 0 : -1;
    });
  }

  function syncDraft() {
    chooseOption("mode", draft.gameMode);
    chooseOption("seats", draft.maxSeats);
    chooseOption("skills", draft.skillsOn ? "on" : "off");
    document.querySelectorAll("[data-mt-place], [data-duel-place]").forEach((button) => {
      const active = (button.dataset.mtPlace || button.dataset.duelPlace) === (draft.watch ? "watch" : "play");
      button.setAttribute("aria-checked", String(active));
      button.tabIndex = active ? 0 : -1;
    });
    ["mt", "duel"].forEach((id) => {
      const hint = $(`${id}-place-hint`);
      hint.dataset.i18n = draft.watch ? "watch.besideHint" : "watch.atTableHint";
      hint.textContent = t(hint.dataset.i18n);
    });
    $("btn-mt-practice").classList.toggle("hidden", draft.watch); // practising is playing
    $("duel-create-mode").textContent = listJoin([t(state.skillMode === "abyss" ? "lobby.overlimitSkills" : "lobby.classic"), t(state.gameMode === GAME_MODE.OVERDRIVE ? "lobby.overdriveDeal" : "multi.standardHint")]);
    $("mt-skill-hint").textContent = t(draft.skillsOn ? "multi.skillsOnHint" : "multi.skillsOffHint");
    $("mt-rule-note").textContent = draft.skillsOn ? t("multi.rulesSkills", { every: SKILL_PACE[draft.gameMode] }) : t("multi.rules");
    $("mt-mode-hint").textContent = t(draft.gameMode === GAME_MODE.OVERDRIVE ? "multi.overdriveHint" : "multi.standardHint");
  }

  function closeCreate() {
    setModalVisible(ui.createModal, false);
    $("btn-open-multi").focus();
  }

  $("btn-open-multi").addEventListener("click", () => {
    Object.assign(draft, { gameMode: state.gameMode, watch: false });
    syncDraft();
    setModalVisible(ui.createModal, true);
  });
  const duelModal = $("duel-create-modal");
  const closeDuel = () => {
    setModalVisible(duelModal, false);
    document.querySelector('[data-room-action="create"]').focus({ preventScroll: true });
  };
  $("btn-duel-create-close").addEventListener("click", closeDuel);
  $("btn-duel-create").addEventListener("click", () => {
    if (state.matching) cancelMatchmaking({ silent: true });
    if (draft.watch) {
      createDuel();
      return;
    }
    setModalVisible(duelModal, false);
    startRoomAction("create", state.gameMode, state.skillMode);
  });
  document.querySelectorAll("[data-mt-place], [data-duel-place]").forEach((button) => button.addEventListener("click", () => {
    draft.watch = (button.dataset.mtPlace || button.dataset.duelPlace) === "watch";
    syncDraft();
  }));
  $("btn-watch-offer-cancel").addEventListener("click", closeOffer);
  $("btn-watch-offer-go").addEventListener("click", () => {
    const { roomId, password } = offered;
    closeOffer();
    joinTable(roomId, password, { watch: true });
  });
  $("btn-mt-create-close").addEventListener("click", closeCreate);
  $("btn-mt-create").addEventListener("click", () => createTable(false));
  $("btn-mt-practice").addEventListener("click", () => createTable(true));
  document.querySelectorAll("[data-mt-mode]").forEach((button) => button.addEventListener("click", () => {
    draft.gameMode = button.dataset.mtMode;
    syncDraft();
  }));
  document.querySelectorAll("[data-mt-seats]").forEach((button) => button.addEventListener("click", () => {
    draft.maxSeats = Number(button.dataset.mtSeats);
    syncDraft();
  }));
  document.querySelectorAll("[data-mt-skills]").forEach((button) => button.addEventListener("click", () => {
    draft.skillsOn = button.dataset.mtSkills === "on";
    syncDraft();
  }));
  document.querySelectorAll(".mt-segment").forEach((group) => group.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const options = [...group.querySelectorAll("button")];
    const next = options[(options.indexOf(document.activeElement) + step + options.length) % options.length];
    next.focus();
    next.click();
  }));

  $("btn-mt-back").addEventListener("click", askToLeave);
  $("btn-mt-stay").addEventListener("click", () => setModalVisible(ui.leaveModal, false));
  $("btn-mt-leave").addEventListener("click", () => leaveTable("dialog"));
  $("btn-mt-over-leave").addEventListener("click", () => leaveTable("over"));
  $("btn-mt-again").addEventListener("click", () => ask("table:again"));
  $("btn-mt-start").addEventListener("click", () => ask("table:start"));
  $("btn-mt-here").addEventListener("click", () => ask("table:back"));
  ui.skip.addEventListener("click", () => ask("table:skip", { on: !table?.skip?.mine }));
  ui.openHands.addEventListener("click", () => ask("table:open-hands", { on: !table.openHands }));
  ui.skills.addEventListener("click", () => ask("table:skills", { on: !table.skillsOn }));
  $("btn-mt-history").addEventListener("click", () => {
    renderHistory();
    setModalVisible(ui.historyModal, true);
  });
  $("btn-mt-history-close").addEventListener("click", () => setModalVisible(ui.historyModal, false));
  $("btn-mt-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(table.roomId);
      showToast(t("wait.copied"), "success");
    } catch (_error) {
      showToast(t("wait.copyFail", { roomId: table.roomId }), "error");
    }
  });
  const setPassword = async () => {
    const password = $("mt-password").value.trim();
    const answer = await ask("table:password", { password });
    if (!answer.ok) return;
    $("mt-password").value = "";
    showToast(t(password ? "wait.pwdSet" : "wait.pwdCleared"), "success");
  };
  $("btn-mt-password").addEventListener("click", setPassword);
  $("mt-password").addEventListener("keydown", (event) => { if (event.key === "Enter") setPassword(); });

  ui.actions.forEach((button) => button.addEventListener("click", () => act(button.dataset.mtAction)));
  window.addEventListener("resize", () => { if (table && ui.screen.classList.contains("active")) renderLight(); });
  smallScreen.addEventListener("change", () => { if (table && ui.screen.classList.contains("active")) render(null); });

  document.addEventListener("keydown", (event) => {
    const top = visibleModalLayers().at(-1);
    if (event.key === "Escape") {
      if (top === ui.createModal) closeCreate();
      else if (top === duelModal) closeDuel();
      else if (top === $("watch-offer-modal")) closeOffer();
      else if (top === ui.leaveModal || top === ui.historyModal) setModalVisible(top, false);
      else if (!top) chat.shrink();
      else magic.closeLayer(top);
      return;
    }
    if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const action = HOTKEYS[String(event.key).toLowerCase()];
    if (!action || top || !ui.screen.classList.contains("active") || isTypingTarget(document.activeElement)) return;
    const legal = table && choices();
    const button = ui.actions.find((entry) => entry.dataset.mtAction === action);
    if (!legal || button.disabled) return;
    event.preventDefault();
    // Same rule as the 1v1 table: these two want a second press of the key.
    if (action === "allin" || (action === "fold" && legal.actions.includes("check"))) {
      const again = keyConfirm?.key === action && keyConfirm.turnId === table.turn?.id && Date.now() - keyConfirm.at < 1500;
      if (!again) {
        keyConfirm = { key: action, turnId: table.turn.id, at: Date.now() };
        showToast(t(action === "allin" ? "hotkey.confirmAllIn" : "hotkey.confirmFold"), "info");
        return;
      }
    }
    keyConfirm = null;
    act(action);
  });

  // —— Server messages ——

  /**
   * A spectator has no seat. The page puts one of the players at the near side, with their cards,
   * skills and hand, and stays with them until they are out.
   */
  function borrowPlace(next) {
    next.watcher = next.you < 0;
    if (!next.watcher || !next.seats.length) return;
    let at = next.seats.findIndex((seat) => seat.playerId === near);
    if (at < 0 || next.seats[at].status === "out") {
      const from = Math.max(0, at);
      at = next.seats.map((_seat, step) => (from + step) % next.seats.length).find((index) => next.seats[index].status !== "out") ?? from;
      near = next.seats[at].playerId;
    }
    const seat = next.seats[at];
    next.you = at;
    next.hint = seat.hint || null;
    if (next.magic && seat.magic) {
      next.magic = { ...next.magic, ...(next.duel ? { energy: seat.magic.energy, cap: seat.magic.cap || next.magic.cap } : {}), skills: seat.magic.held };
    }
  }

  socket.on("table:state", (next) => {
    borrowPlace(next);
    clockOffset = next.serverNow - Date.now();
    if (next.roomId !== session?.roomId) {
      // The first state arrives just before the answer to create or join; openTable draws it.
      table = next;
      if (next.commitment) commitments.set(next.handId, next.commitment);
      return;
    }
    if (table?.roomId === next.roomId && next.seq < table.seq) return;
    if (next.turn?.id !== pendingTurn) pendingTurn = "";
    if (next.turn?.id !== table?.turn?.id) scale.reset();
    if (next.phase === "waiting") {
      results = [];
      decks = null;
      commitments = new Map();
    }
    if (next.handId && next.commitment) commitments.set(next.handId, next.commitment);
    if (next.event?.type === "result") results.push(next.result);
    table = next;
    render(next.event);
  });
  socket.on("table:say", (payload) => { if (payload.roomId === table?.roomId) say(payload.playerId, payload.text); });
  socket.on("table:chat", (payload) => {
    if (payload.roomId !== table?.roomId) return;
    chat.add(payload.line);
    // At a 1v1 match nothing else tells the page of a skill, so the line also plays its effect.
    if (table.duel && payload.line.kind === "skill" && ui.play.offsetParent) magic.playLine(payload.line);
  });
  socket.on("table:decks", (payload) => {
    if (payload.roomId !== table?.roomId) return;
    decks = payload.decks;
    renderFairness();
    verifyDecks();
  });
  socket.on("table:closed", (payload) => {
    if (!session || (payload.roomId && payload.roomId !== session.roomId)) return;
    backToLobby();
    const why = `watch.closed.${payload.reason}`;
    if (window.OverlimitI18n.has(why)) showToast(t(why), "info");
    else showToast(t(payload.reason === "replaced" ? "multi.replaced" : "multi.broken"), "error");
  });
  socket.on("connect", resumeTable);
  socket.on("disconnect", () => { if (isPlaying()) renderDock(); });

  window.OverlimitMultiTable = {
    join: joinTable,
    offerToWatch,
    openDuelCreate() {
      draft.watch = false;
      syncDraft();
      setModalVisible(duelModal, true);
      $("btn-duel-create").focus({ preventScroll: true });
    },
    /** What the 1v1 waiting room shows about the spectator seats. */
    renderDuelGallery(root, gallery, host) {
      window.OverlimitGallery.renderBox(root, gallery, {
        host, me: state.playerId, watching: false, ask, onMove: leaveDuelSeat,
        canMove: gallery?.watchers.length < gallery?.seats && (gallery.open || host),
      });
    },
    /** Picks up the saved seat without asking the server, for the layout check. */
    adoptSession() { session = readSession(); },
    get playing() { return isPlaying(); },
    get musicCue() { return window.OverlimitTableMusic.multiCue(table, musicBeds); },
    relocalize() {
      syncDraft();
      if (!table) return;
      chat.relocalize();
      pods.clear();
      ui.seats.textContent = "";
      render(null);
      if (!ui.historyModal.classList.contains("hidden")) renderHistory();
    },
  };
  syncDraft();
  if (socket.connected) resumeTable();
})();
