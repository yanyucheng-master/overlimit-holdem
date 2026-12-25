/**
 * Multiplayer tables: the create dialog, the waiting room and the 3-6 seat table.
 * Loaded after client.js and uses its helpers (socket, t, showScreen, createCard, ...).
 * The server sends the whole visible table after every change ("table:state"), so this file
 * only draws what it was last told and never keeps a game state of its own.
 */
(function initMultiTable() {
  "use strict";

  const SESSION_KEY = "overlimit_table_session_v1";
  const SAY_MS = 4500;
  const RAISE_STEP = 25;
  const HOTKEYS = { f: "fold", c: "call", r: "raise", a: "allin" };
  const $ = byId;
  const ui = {
    screen: $("screen-multi"), waiting: $("mt-waiting"), play: $("mt-play"), felt: $("mt-felt"), seats: $("mt-seats"),
    board: $("mt-board"), pot: $("mt-pot"), potValue: $("mt-pot-value"), sidePots: $("mt-side-pots"), result: $("mt-result"), dockResult: $("mt-dock-result"),
    blinds: $("mt-blinds"), self: $("mt-self"), selfCards: $("mt-self-cards"), selfName: $("mt-self-name"), selfChips: $("mt-self-chips"),
    selfNet: $("mt-self-net"), selfHand: $("mt-self-hand"), selfMarks: $("mt-self-marks"), selfBet: $("mt-self-bet"),
    dock: $("mt-dock"), status: $("mt-status"), here: $("btn-mt-here"), skip: $("btn-mt-skip"), openHands: $("btn-mt-open-hands"), clock: $("mt-clock"), raise: $("mt-raise"),
    raiseValue: $("mt-raise-value"), callLabel: $("mt-call-label"), callAmount: $("mt-call-amount"), allInValue: $("mt-allin-value"),
    createModal: $("mt-create-modal"), leaveModal: $("mt-leave-modal"), historyModal: $("mt-history-modal"), overModal: $("mt-over-modal"),
    actions: [...document.querySelectorAll("[data-mt-action]")], presets: [...document.querySelectorAll("[data-mt-preset]")],
  };

  let session = null; // { roomId, playerId, token }
  let table = null; // last table:state
  let results = [];
  let raiseTo = 0;
  let clockOffset = 0;
  let clockFrame = 0;
  let pendingTurn = "";
  let hotkeyConfirm = null;
  let decks = null;
  let commitments = new Map();
  const draft = { gameMode: GAME_MODE.STANDARD, maxSeats: 6 };
  const pods = new Map();
  const says = new Map();

  // —— Small helpers ——

  const amount = (value) => Number(value || 0).toLocaleString("en-US");
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  // Which way a seat's bet lies from it, by number of players and position clockwise from you.
  const SIDES = { 2: ["top"], 3: ["left", "right"], 4: ["left", "top", "right"], 5: ["left", "left", "right", "right"], 6: ["left", "left", "top", "right", "right"] };
  function seatName(seat) {
    if (seat.kind === "bot" && seat.botNo) return t("multi.botName", { n: seat.botNo });
    return seat.name;
  }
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

  // —— Entering and leaving ——

  /** The page may still remember a 1v1 room; the server has just taken us out of it. */
  function openTable(answer) {
    prepareManualRoomRequest();
    state.atLobby = false;
    saveSession({ roomId: answer.roomId, playerId: answer.playerId, token: answer.token });
    results = answer.results || [];
    decks = null;
    closeModals();
    new Image().src = "./assets/abyss-poker-table-bg.webp"; // ready before the first deal
    showScreen("multi");
    render(null);
  }

  function clearTable() {
    table = null;
    commitments = new Map();
    pods.clear();
    ui.seats.textContent = "";
    [ui.board, ui.selfCards].forEach((node) => { delete node.dataset.signature; });
    says.forEach((timer) => clearTimeout(timer));
    says.clear();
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

  async function joinTable(roomId, password) {
    const answer = await ask("table:join", { ...identity(), roomId, password: password || undefined }, { quiet: true });
    endUiRequest("room");
    if (answer.ok) {
      openTable(answer);
      return;
    }
    state.atLobby = true;
    showScreen("auth");
    if (answer.error === "password" || answer.error === "wrong_password") openJoinPasswordModal(roomId);
    showToast(errorText(answer.error), "error");
  }

  /** After a reload or a dropped connection: back to the same seat, or to the lobby if it is gone. */
  async function resumeTable() {
    const saved = session || readSession();
    if (!saved) return;
    session = saved;
    const answer = await ask("table:join", {
      ...identity(), playerId: saved.playerId, roomId: saved.roomId, reconnectToken: saved.token, resume: true,
    }, { quiet: true });
    if (answer.ok) openTable(answer);
    else if (!["offline", "timeout"].includes(answer.error)) {
      const wasOpen = ui.screen.classList.contains("active");
      backToLobby();
      if (wasOpen) showToast(t("multi.lost"), "info");
    }
  }

  function leaveTable() {
    if (socket.connected) socket.emit("table:leave");
    backToLobby();
  }

  function askToLeave() {
    const me = mySeat();
    const stillIn = isPlaying() && table.phase !== "game_over" && me && !me.place;
    if (!stillIn) leaveTable();
    else setModalVisible(ui.leaveModal, true);
  }

  // —— Waiting room ——

  function renderWaiting() {
    const host = table.seats[table.you]?.playerId === table.hostId;
    $("mt-room-id").textContent = table.roomId;
    $("mt-waiting-note").textContent = t("multi.share");
    $("mt-host-tools").classList.toggle("hidden", !host);
    $("mt-guest-note").classList.toggle("hidden", host);
    const ready = table.seats.length >= 3;
    $("btn-mt-start").disabled = !ready;
    $("btn-mt-start").textContent = ready ? t("multi.start") : t("multi.startNeed");
    $("btn-mt-password").textContent = table.hasPassword ? t("wait.pwdOn") : t("wait.setPassword");

    // Everybody sees the switch, only the host can turn it.
    ui.openHands.setAttribute("aria-checked", String(table.openHands));
    ui.openHands.disabled = !host;
    $("mt-open-hands-note").textContent = t(table.openHands ? "multi.openHandsOn" : "multi.openHandsOff");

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
      ].filter(Boolean);
      copy.append(make("small", "", tags.join(" · ")));
      row.append(copy);
      if (host && seat.playerId !== table.hostId && (seat.kind !== "human" || !seat.online)) {
        const remove = make("button", "mt-remove", "×");
        remove.type = "button";
        remove.setAttribute("aria-label", t("multi.remove", { name: seatName(seat) }));
        remove.addEventListener("click", () => ask("table:remove", { playerId: seat.playerId }));
        row.append(remove);
      }
      list.append(row);
    });
    const free = table.maxSeats - table.seats.length;
    if (free > 0) {
      const row = make("li", "mt-row is-empty");
      row.append(make("span", "mt-avatar", "+"), make("span", "mt-row-copy", t("multi.empty", { count: free })));
      list.append(row);
    }
    renderInvites(host);
  }

  /** One button per guest the host can seat: the bot, then every model that is open. */
  function renderInvites(host) {
    const full = table.seats.length >= table.maxSeats;
    $("mt-invite").classList.toggle("hidden", !host);
    const guests = [{ payload: { kind: "bot" }, label: t("multi.bot"), look: "bot" },
      ...table.aiModels.map((model) => ({ payload: { kind: "ai", model: model.id }, label: model.name, look: model.id }))];
    $("mt-invite-list").replaceChildren(...guests.map(({ payload, label, look }) => {
      const button = make("button", `mt-add is-${look}`, label);
      button.type = "button";
      button.disabled = full;
      button.setAttribute("aria-label", t("multi.inviteOne", { name: label }));
      button.addEventListener("click", () => ask("table:add", payload));
      return button;
    }));
  }

  function avatar(seat) {
    const node = make("span", `mt-avatar is-${seat.model?.id || seat.kind}`, seat.kind === "bot" && !seat.takenOver ? "⚙" : [...seatName(seat)][0] || "?");
    node.setAttribute("aria-hidden", "true");
    return node;
  }

  // —— Table ——

  function renderCards(container, cards, { count = cards.length, back = false, slot = false, best = null } = {}) {
    const signature = [cards.map((card) => card.code).join(), count, back, slot, best ? [...best].join() : "", currentLocale()].join("|");
    if (container.dataset.signature === signature) return;
    const before = (container.dataset.signature || "").split("|")[0].split(",");
    container.dataset.signature = signature;
    container.textContent = "";
    for (let index = 0; index < count; index += 1) {
      const card = cards[index];
      const node = createCard(card, { back: back && !card, slot: slot && !card });
      node.classList.remove("glow-gold");
      if (card && card.code !== before[index]) node.classList.add("mt-dealt");
      if (card && best) node.classList.add(best.has(card.code) ? "mt-best" : "mt-dim");
      container.append(node);
    }
  }

  function buildPod(seat) {
    const node = make("article", "mt-seat");
    node.innerHTML = `
      <div class="mt-pod">
        <div class="mt-pod-cards"></div>
        <div class="mt-plate">
          <span class="mt-ring"></span>
          <div class="mt-plate-copy"><strong></strong><span class="mt-plate-line"><b class="mt-chips"></b><small class="mt-model"></small></span></div>
          <span class="mt-marks"></span>
        </div>
        <span class="mt-act"></span>
        <p class="mt-say hidden" role="status"></p>
      </div>
      <span class="mt-bet"></span>`;
    node.querySelector(".mt-ring").append(avatar(seat));
    ui.seats.append(node);
    return {
      node,
      cards: node.querySelector(".mt-pod-cards"), plate: node.querySelector(".mt-plate"), name: node.querySelector("strong"),
      chips: node.querySelector(".mt-chips"), model: node.querySelector(".mt-model"), avatar: node.querySelector(".mt-avatar"), marks: node.querySelector(".mt-marks"), act: node.querySelector(".mt-act"),
      bet: node.querySelector(".mt-bet"), say: node.querySelector(".mt-say"),
    };
  }

  function actionText(last) {
    if (!last) return "";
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
    if (seat.takenOver || seat.aiLive === false) mark("mt-stand-in", t("multi.standIn"), t("multi.standIn"));
  }

  function bestCodes() {
    if (table.phase !== "hand_end" || !table.result?.hands.length) return null;
    const winner = table.result.pots[0]?.winners[0]?.seat;
    return new Set(table.result.hands.find((hand) => hand.seat === winner)?.bestFive || []);
  }

  function renderPods(best) {
    const count = table.seats.length;
    ui.felt.dataset.count = String(count);
    const keep = new Set();
    table.seats.forEach((seat, index) => {
      if (index === table.you) return;
      const key = `${index}:${seat.playerId}:${seat.kind}`;
      keep.add(key);
      if (!pods.has(key)) pods.set(key, buildPod(seat));
      const pod = pods.get(key);
      const won = table.phase === "hand_end" && table.result?.net[index] > 0;
      const position = (index - table.you + count) % count;
      pod.node.dataset.pos = String(position);
      pod.node.dataset.side = SIDES[count][position - 1];
      // The first and last seat of a full table sit low, so their speech bubbles open upwards.
      pod.node.toggleAttribute("data-low", count > 4 && (position === 1 || position === count - 1));
      pod.node.dataset.seat = String(index);
      pod.node.className = ["mt-seat",
        table.turn?.seat === index && "is-turn",
        seat.status === "folded" && "is-folded",
        seat.place > 1 && "is-out",
        (!seat.online || seat.left) && "is-offline",
        won && "is-winner",
      ].filter(Boolean).join(" ");
      pod.name.textContent = seatName(seat);
      pod.chips.textContent = amount(seat.chips);
      // An AI player can get its nickname after it sat down, so the initial follows the name.
      if (seat.kind === "ai") pod.avatar.textContent = [...seatName(seat)][0];
      pod.model.textContent = seat.model?.short || "";
      pod.plate.title = seat.model?.name || "";
      pod.act.textContent = seatNote(seat, index);
      const shown = won && table.result.hands.find((entry) => entry.seat === index);
      // Phones leave this out: the result line names the winning hand already.
      if (shown) pod.act.append(make("span", "mt-act-hand", ` · ${localizeIncoming(shown.handName)}`));
      pod.act.dataset.action = seat.lastAction?.action || "";
      pod.bet.textContent = seat.streetBet ? amount(seat.streetBet) : "";
      renderMarks(pod.marks, seat, index);
      // Players who are out may also be sent folded hands; those stay up, dimmed like the seat.
      const open = seat.cards.length > 0;
      const showing = open || (isLive(seat) && seat.hasCards);
      pod.cards.classList.toggle("is-open", open);
      renderCards(pod.cards, seat.cards, { count: showing ? 2 : 0, back: true, best: open && isLive(seat) ? best : null });
    });
    pods.forEach((pod, key) => {
      if (keep.has(key)) return;
      pod.node.remove();
      pods.delete(key);
    });
  }

  function renderCenter(best) {
    renderCards(ui.board, table.board, { count: 5, slot: true, best });
    const settled = table.phase === "hand_end" && table.result;
    ui.potValue.textContent = amount(settled ? table.result.pot : table.pot);
    ui.sidePots.textContent = "";
    // Side pots only exist once somebody is all in; before that the split says nothing.
    if (!settled && table.pots.length > 1 && table.seats.some((seat) => seat.status === "allin")) {
      table.pots.slice(1).forEach((pot) => ui.sidePots.append(make("span", "", t("multi.sidePot", { amount: amount(pot.amount) }))));
    }
    const lines = settled ? resultLines(table.result, table.seats.map(seatName)) : [];
    [ui.result, ui.dockResult].forEach((node) => node.replaceChildren(...lines.map((line) => make("p", "", line))));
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
      const key = result.reason === "showdown" ? "multi.winsWith" : "multi.wins";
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
    ui.selfName.textContent = me.name;
    ui.selfChips.textContent = amount(me.chips);
    const net = table.phase === "hand_end" ? table.result?.net[table.you] : 0;
    ui.selfNet.textContent = net ? `${net > 0 ? "+" : "−"}${amount(Math.abs(net))}` : "";
    ui.selfNet.className = net > 0 ? "is-up" : "is-down";
    ui.selfHand.textContent = me.cards.length && table.hint ? localizeIncoming(table.hint.handName) : "";
    ui.selfBet.textContent = me.streetBet ? amount(me.streetBet) : "";
    renderMarks(ui.selfMarks, me, table.you);
    const shown = table.result?.hands.some((hand) => hand.seat === table.you);
    renderCards(ui.selfCards, me.cards, { count: me.cards.length, best: shown ? best : null });
    ui.self.classList.toggle("is-turn", table.turn?.seat === table.you);
    ui.self.classList.toggle("is-folded", me.status === "folded");
    ui.self.classList.toggle("is-out", me.place > 1);
    ui.self.classList.toggle("is-winner", net > 0);
  }

  function statusText() {
    const me = mySeat();
    const { turn } = table;
    if (me.place > 1) {
      const place = t("multi.out", { place: me.place });
      if (me.status !== "out" || table.phase === "game_over") return place;
      return `${place} · ${t(table.watching ? "multi.watchOpen" : "multi.watchClosed")}`;
    }
    if (table.paused) return t("multi.paused");
    if (me.away) return t("multi.away");
    if (turn?.legal) return turn.legal.toCall ? t("multi.yourTurnCall", { amount: amount(turn.legal.toCall) }) : t("multi.yourTurn");
    if (turn) return t("multi.turnOf", { name: seatName(table.seats[turn.seat]) });
    if (table.phase === "hand_end") return "";
    if (me.status === "folded") return t("multi.folded");
    if (me.status === "allin") return t("multi.allInWait");
    return table.handNo && !table.board.length ? t("multi.dealing") : "";
  }

  function renderDock() {
    const me = mySeat();
    const legal = pendingTurn === table.turn?.id ? null : table.turn?.legal;
    const can = (action) => Boolean(socket.connected && legal?.actions.includes(action));
    ui.status.textContent = statusText();
    ui.status.classList.toggle("is-mine", Boolean(legal));
    ui.here.classList.toggle("hidden", !me.away || me.place > 1);
    ui.dock.classList.toggle("is-mine", Boolean(legal));
    // The dock shrinks for spectators from the next hand on: the one that beat them stays on show.
    ui.dock.classList.toggle("is-watching", me.status === "out");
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
    ui.callLabel.textContent = t(passive === "call" && legal?.toCall ? "action.call" : "action.check");
    ui.callAmount.textContent = can("call") ? amount(legal.toCall) : "";
    ui.allInValue.textContent = can("allin") ? amount(legal.allInTo) : "";
    const raising = can("raise");
    ui.raise.disabled = !raising;
    ui.presets.forEach((button) => { button.disabled = !raising; });
    if (raising) {
      ui.raise.min = String(legal.minRaiseTo);
      ui.raise.max = String(legal.maxRaiseTo);
      setRaise(raiseTo >= legal.minRaiseTo && raiseTo <= legal.maxRaiseTo ? raiseTo : legal.minRaiseTo);
    } else {
      ui.raise.min = "0";
      ui.raise.max = "0";
      ui.raise.value = "0";
      ui.raiseValue.textContent = "—";
    }
  }

  /** Round amounts in steps of 25, but both ends of the range stay reachable. */
  function setRaise(value) {
    const { minRaiseTo, maxRaiseTo } = table.turn.legal;
    let next = Math.round(Number(value) / RAISE_STEP) * RAISE_STEP;
    if (Number(value) >= maxRaiseTo - RAISE_STEP / 2) next = maxRaiseTo;
    raiseTo = Math.max(minRaiseTo, Math.min(maxRaiseTo, next));
    ui.raise.value = String(raiseTo);
    ui.raise.style.setProperty("--fill", `${((raiseTo - minRaiseTo) / Math.max(1, maxRaiseTo - minRaiseTo)) * 100}%`);
    ui.raiseValue.textContent = amount(raiseTo);
  }

  function renderTopbar() {
    const { blinds } = table;
    if (!isPlaying() || !blinds || table.phase === "game_over") {
      ui.blinds.textContent = table.phase === "waiting" ? t(table.gameMode === GAME_MODE.OVERDRIVE ? "lobby.overdrive" : "lobby.standard") : "";
      return;
    }
    const now = t("multi.blinds", { hand: table.handNo, small: amount(blinds.small), big: amount(blinds.big) });
    const rise = { small: amount(blinds.next.small), big: amount(blinds.next.big), count: blinds.handsLeft + 1 };
    ui.blinds.textContent = "";
    ui.blinds.append(make("strong", "", now), make("span", "", blinds.handsLeft ? t("multi.blindsNext", rise) : t("multi.blindsLast", rise)));
  }

  // —— Clock ——

  function runClock() {
    cancelAnimationFrame(clockFrame);
    const paint = () => {
      const { turn } = table || {};
      const seat = turn && table.seats[turn.seat];
      // Bots and AI players show that they are thinking, not a countdown.
      const timed = turn && seat.kind === "human";
      const left = timed ? Math.max(0, turn.deadline - Date.now() - clockOffset) : 0;
      const share = timed ? Math.min(1, left / Math.max(1, turn.deadline - turn.startedAt)) : 0;
      ui.clock.textContent = timed ? String(Math.ceil(left / 1000)) : "";
      ui.screen.style.setProperty("--mt-clock", String(share));
      ui.screen.classList.toggle("is-thinking", Boolean(turn && !timed));
      ui.screen.classList.toggle("is-urgent", Boolean(timed && left < 7000));
      if (timed && left > 0) clockFrame = requestAnimationFrame(paint);
    };
    paint();
  }

  // —— Drawing and effects ——

  function render(event) {
    if (!table) return;
    const playing = isPlaying();
    ui.waiting.classList.toggle("hidden", playing);
    ui.play.classList.toggle("hidden", !playing);
    $("btn-mt-history").classList.toggle("hidden", !playing);
    ui.felt.classList.toggle("is-overdrive", table.gameMode === GAME_MODE.OVERDRIVE);
    renderTopbar();
    if (!playing) {
      renderWaiting();
    } else {
      const best = bestCodes();
      renderPods(best);
      renderCenter(best);
      renderSelf(best);
      renderDock();
    }
    runClock();
    if (table.phase === "game_over") renderGameOver();
    else setModalVisible(ui.overModal, false);
    // Skipping to the end goes by too fast for sounds and effects.
    if (event && !table.skip?.on) playEvent(event);
    updateAmbientAudio();
  }

  const placeOf = (index) => (index === table.you ? ui.self : ui.seats.querySelector(`[data-seat="${index}"] .mt-plate`));

  function playEvent(event) {
    if (event.type === "hand") {
      playTone("deal");
      if (event.levelUp) showToast(t("multi.levelUp", { small: amount(table.blinds.small), big: amount(table.blinds.big) }), "info");
    } else if (event.type === "action") {
      playTone(event.action === "allin" ? (event.raised ? "raise" : "call") : event.action);
      if (event.paid) animateChipFlow(placeOf(event.seat), ui.pot, event.raised ? 5 : 3);
    } else if (event.type === "turn" && table.turn?.legal) {
      playTone("connect");
    } else if (event.type === "street") {
      playTone(event.phase);
    } else if (event.type === "runout") {
      playAllInEffect(null);
    } else if (event.type === "result") {
      table.result.net.forEach((net, index) => { if (net > 0) animateChipFlow(ui.pot, placeOf(index), 7); });
      const mine = table.result.net[table.you];
      playTone(mine > 0 ? "win" : mine < 0 && mySeat().status !== "folded" ? "lose" : "chips");
    } else if (event.type === "game_over") {
      playTone(mySeat()?.place === 1 ? "win" : "lose");
    } else if (event.type === "joined") {
      playTone("connect");
    }
  }

  function renderGameOver() {
    const me = mySeat();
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
    const host = me?.playerId === table.hostId;
    $("btn-mt-again").classList.toggle("hidden", !host);
    $("mt-over-wait").classList.toggle("hidden", host);
    renderFairness();
    setModalVisible(ui.overModal, true);
  }

  function renderHistory() {
    const list = $("mt-history-list");
    list.textContent = "";
    if (!results.length) list.append(make("li", "is-empty", t("multi.historyEmpty")));
    [...results].reverse().forEach((result) => {
      const row = make("li");
      const names = table.seats.map(seatName);
      const net = result.net[table.you];
      const head = make("div", "mt-history-head");
      head.append(make("strong", "", t("multi.handNo", { hand: result.handNo })));
      head.append(make("b", net > 0 ? "is-up" : net < 0 ? "is-down" : "", net ? `${net > 0 ? "+" : "−"}${amount(Math.abs(net))}` : "0"));
      row.append(head);
      const cards = make("div", "mt-history-board");
      if (result.board.length) {
        renderCards(cards, result.board);
        row.append(cards);
      }
      resultLines(result, names).forEach((line) => row.append(make("p", "", line)));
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
    const { turn } = table || {};
    if (!turn?.legal || pendingTurn === turn.id) return;
    const real = action === "call" && turn.legal.actions.includes("check") ? "check" : action;
    if (!turn.legal.actions.includes(real)) return;
    pendingTurn = turn.id;
    ensureAudioContext();
    renderDock();
    const answer = await ask("table:action", { action: real, amount: real === "raise" ? raiseTo : undefined, turnId: turn.id });
    if (!answer.ok) {
      pendingTurn = "";
      if (table) renderDock();
    }
  }

  function presetRaise(kind) {
    const { legal } = table.turn;
    const pot = table.pot + legal.toCall;
    setRaise(table.currentBet + (kind === "half" ? pot / 2 : pot));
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
    $("mt-mode-hint").textContent = t(draft.gameMode === GAME_MODE.OVERDRIVE ? "multi.overdriveHint" : "multi.standardHint");
  }

  function closeCreate() {
    setModalVisible(ui.createModal, false);
    $("btn-open-multi").focus();
  }

  $("btn-open-multi").addEventListener("click", () => {
    draft.gameMode = state.gameMode;
    syncDraft();
    setModalVisible(ui.createModal, true);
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
  $("btn-mt-leave").addEventListener("click", leaveTable);
  $("btn-mt-over-leave").addEventListener("click", leaveTable);
  $("btn-mt-again").addEventListener("click", () => ask("table:again"));
  $("btn-mt-start").addEventListener("click", () => ask("table:start"));
  $("btn-mt-here").addEventListener("click", () => ask("table:back"));
  ui.skip.addEventListener("click", () => ask("table:skip", { on: !table?.skip?.mine }));
  ui.openHands.addEventListener("click", () => ask("table:open-hands", { on: !table.openHands }));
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
  ui.raise.addEventListener("input", () => setRaise(ui.raise.value));
  ui.presets.forEach((button) => button.addEventListener("click", () => presetRaise(button.dataset.mtPreset)));

  document.addEventListener("keydown", (event) => {
    const top = visibleModalLayers().at(-1);
    if (event.key === "Escape") {
      if (top === ui.createModal) closeCreate();
      else if (top === ui.leaveModal || top === ui.historyModal) setModalVisible(top, false);
      return;
    }
    if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const action = HOTKEYS[String(event.key).toLowerCase()];
    if (!action || top || !ui.screen.classList.contains("active") || isTypingTarget(document.activeElement)) return;
    const legal = table?.turn?.legal;
    const button = ui.actions.find((entry) => entry.dataset.mtAction === action);
    if (!legal || button.disabled) return;
    event.preventDefault();
    // Same rule as the 1v1 table: all-in, and folding when checking is free, need a second press.
    if (action === "allin" || (action === "fold" && legal.actions.includes("check"))) {
      const again = hotkeyConfirm?.action === action && hotkeyConfirm.turnId === table.turn.id && Date.now() - hotkeyConfirm.at < 1500;
      if (!again) {
        hotkeyConfirm = { action, turnId: table.turn.id, at: Date.now() };
        showToast(t(action === "allin" ? "hotkey.confirmAllIn" : "hotkey.confirmFold"), "info");
        return;
      }
    }
    hotkeyConfirm = null;
    act(action);
  });

  // —— Server messages ——

  socket.on("table:state", (next) => {
    clockOffset = next.serverNow - Date.now();
    if (next.roomId !== session?.roomId) {
      // The first state arrives just before the answer to create or join; openTable draws it.
      table = next;
      if (next.commitment) commitments.set(next.handId, next.commitment);
      return;
    }
    if (table?.roomId === next.roomId && next.seq < table.seq) return;
    if (next.turn?.id !== pendingTurn) pendingTurn = "";
    if (next.turn && next.turn.id !== table?.turn?.id) raiseTo = 0;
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
  socket.on("table:decks", (payload) => {
    if (payload.roomId !== table?.roomId) return;
    decks = payload.decks;
    renderFairness();
    verifyDecks();
  });
  socket.on("table:closed", (payload) => {
    if (!session || (payload.roomId && payload.roomId !== session.roomId)) return;
    backToLobby();
    showToast(t(payload.reason === "replaced" ? "multi.replaced" : "multi.broken"), "error");
  });
  socket.on("connect", resumeTable);
  socket.on("disconnect", () => { if (isPlaying()) renderDock(); });

  window.OverlimitMultiTable = {
    join: joinTable,
    /** Picks up the saved seat without asking the server, for the layout check. */
    adoptSession() { session = readSession(); },
    get playing() { return isPlaying() && table.phase !== "game_over"; },
    relocalize() {
      syncDraft();
      if (!table) return;
      pods.clear();
      ui.seats.textContent = "";
      render(null);
      if (!ui.historyModal.classList.contains("hidden")) renderHistory();
    },
  };
  syncDraft();
  if (socket.connected) resumeTable();
})();
