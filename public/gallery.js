/**
 * The spectator seats on the page: who sits there (in both waiting rooms and on both tables)
 * and the chat, which also tells about every skill as it is used. The server only sends the
 * chat to people who may see all hands. Loaded after client.js, before multi-table.js.
 */
(function initGallery() {
  "use strict";

  const CHAT_LINES = 120;
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const namesOf = (gallery) => listJoin(gallery.watchers.map((watcher) => watcher.name));

  /** The small sign beside a table's title: how many watch, and who. Players always see it. */
  function renderChip(node, gallery) {
    const count = gallery?.watchers.length || 0;
    node.classList.toggle("hidden", !count);
    if (!count) return;
    const text = t(gallery.secret ? "watch.watchingSecret" : "watch.watching", { count, names: namesOf(gallery) });
    if (node.title === text) return;
    node.title = text;
    node.setAttribute("aria-label", text);
    node.innerHTML = window.OverlimitIcons.ui("eye");
    node.append(make("b", "", String(count)));
    if (gallery.secret) node.insertAdjacentHTML("beforeend", window.OverlimitIcons.ui("lock"));
  }

  /**
   * The part of a waiting room about the spectator seats. `ask(event, payload)` sends a request;
   * `onMove` changes your own place.
   */
  function renderBox(root, gallery, { host, me, watching, canMove, ask, onMove }) {
    root.classList.toggle("hidden", !gallery);
    if (!gallery) return;
    const signature = JSON.stringify([currentLocale(), gallery, host, me, watching, canMove]);
    if (root.dataset.signature === signature) return;
    // The switch may have the focus while its own answer redraws it.
    const focused = root.contains(document.activeElement) ? document.activeElement.dataset.part : "";
    root.dataset.signature = signature;

    const switchLine = (part, on, title, note, event) => {
      const node = make("button", "switch-line");
      node.type = "button";
      node.dataset.part = part;
      node.setAttribute("role", "switch");
      node.setAttribute("aria-checked", String(on));
      node.disabled = !host;
      const words = make("span");
      words.append(make("strong", "", t(title)), make("small", "", t(note)));
      node.append(words, make("i", "switch"));
      node.addEventListener("click", () => ask(event, { on: !on }));
      return node;
    };
    const { open, secret } = gallery;
    const toggle = switchLine("open", open, "watch.open", !open ? "watch.openOff" : secret ? "watch.openSecret" : "watch.openOn", "table:watch-open");
    const secrecy = switchLine("secret", secret, "watch.secret", secret ? "watch.secretOn" : "watch.secretOff", "table:secret");

    const row = make("div", "watch-row");
    row.append(make("small", "watch-count", t("watch.seats", { count: gallery.watchers.length, max: gallery.seats })));
    const list = make("ul", "watch-list");
    gallery.watchers.forEach((watcher) => {
      const item = make("li", watcher.online ? "" : "is-offline");
      item.append(make("span", "", watcher.name));
      if (host && watcher.playerId !== me) {
        const remove = make("button", "watch-remove");
        remove.type = "button";
        remove.innerHTML = window.OverlimitIcons.ui("close");
        remove.setAttribute("aria-label", t("multi.remove", { name: watcher.name }));
        remove.addEventListener("click", () => ask("table:remove", { playerId: watcher.playerId }));
        item.append(remove);
      }
      list.append(item);
    });
    if (!gallery.watchers.length) list.append(make("li", "is-empty", t("watch.none")));
    const move = make("button", "watch-move", t(watching ? "watch.goPlay" : "watch.goBeside"));
    move.type = "button";
    move.dataset.part = "move";
    move.disabled = !canMove;
    move.addEventListener("click", onMove);
    row.append(list, move);
    root.replaceChildren(toggle, row, secrecy);
    if (focused) root.querySelector(`[data-part="${focused}"]`)?.focus({ preventScroll: true });
  }

  /** `describe(line)` words what a skill did; `ask` sends a request. */
  function createChat({ ask, describe }) {
    const ui = {
      box: byId("mt-chat"), log: byId("mt-chat-log"), form: byId("mt-chat-form"), input: byId("mt-chat-input"),
      send: byId("btn-mt-chat-send"), wide: byId("btn-mt-chat-wide"),
    };
    let lines = [];
    let shown = false;
    let loading = false;

    const atEnd = () => ui.log.scrollHeight - ui.log.scrollTop - ui.log.clientHeight < 24;

    function lineNode(line) {
      if (line.kind === "say") {
        const node = make("p", "chat-say");
        node.append(make("b", "", line.name), document.createTextNode(line.text));
        return node;
      }
      const node = make("p", `chat-event is-${line.kind}`);
      const { skill, text } = line.kind === "result" ? { text: line.text } : describe(line);
      if (!text) return null;
      if (skill) {
        paintSkill(node, skill);
        const sign = make("i", "chat-sign");
        sign.setAttribute("aria-hidden", "true");
        sign.innerHTML = window.OverlimitIcons.skill(skill);
        node.append(sign);
      }
      node.append(make("span", "", text));
      return node;
    }

    function redraw() {
      ui.log.replaceChildren(...lines.map(lineNode).filter(Boolean));
      if (!ui.log.children.length) ui.log.append(make("p", "chat-empty", t("watch.chatEmpty")));
      ui.log.scrollTop = ui.log.scrollHeight;
    }

    function add(line) {
      if (line.n && lines.some((other) => other.n === line.n)) return;
      lines.push(line);
      if (lines.length > CHAT_LINES) lines.shift();
      if (!shown) return;
      // Somebody who has scrolled up to read is left there.
      const follow = atEnd();
      ui.log.querySelector(".chat-empty")?.remove();
      const node = lineNode(line);
      if (node) {
        node.classList.add("is-new");
        ui.log.append(node);
      }
      while (ui.log.children.length > CHAT_LINES) ui.log.firstChild.remove();
      if (follow) ui.log.scrollTop = ui.log.scrollHeight;
    }

    async function load() {
      if (loading) return;
      loading = true;
      const answer = await ask("table:chat-log", {}, { quiet: true });
      loading = false;
      if (!answer.ok || !shown) return;
      const known = new Set(answer.lines.map((line) => line.n));
      lines = [...answer.lines, ...lines.filter((line) => !known.has(line.n))];
      redraw();
    }

    function setWide(on) {
      ui.box.classList.toggle("is-wide", on);
      ui.wide.setAttribute("aria-expanded", String(on));
      const label = t(on ? "watch.shrink" : "watch.expand");
      ui.wide.title = label;
      ui.wide.setAttribute("aria-label", label);
      ui.log.scrollTop = ui.log.scrollHeight;
    }

    ui.form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = ui.input.value.trim();
      if (!text || ui.send.disabled) return;
      ui.send.disabled = true;
      const answer = await ask("table:chat", { text });
      ui.send.disabled = false;
      if (answer.ok) ui.input.value = "";
      ui.input.focus({ preventScroll: true });
    });
    ui.send.addEventListener("click", () => ui.form.requestSubmit());
    ui.input.addEventListener("keydown", (event) => {
      // The table's own keys (fold, call, ...) must not see what is typed here.
      event.stopPropagation();
      if (event.key === "Escape") {
        setWide(false);
        ui.input.blur();
      }
    });
    ui.wide.addEventListener("click", () => setWide(!ui.box.classList.contains("is-wide")));

    return {
      add,
      /** Called with every state: whether you may read the chat, and whether there is room for it. */
      show(on) {
        ui.box.classList.toggle("hidden", !on);
        if (on === shown) return;
        shown = on;
        setWide(false);
        if (on) {
          redraw();
          load();
        }
      },
      /** The connection was lost for a while: fetch what was missed. */
      refresh() { if (shown) load(); },
      shrink() { setWide(false); },
      reset() {
        lines = [];
        shown = false;
        ui.input.value = "";
        ui.box.classList.add("hidden");
        setWide(false);
      },
      relocalize() {
        setWide(ui.box.classList.contains("is-wide"));
        if (shown) redraw();
      },
    };
  }

  window.OverlimitGallery = { renderChip, renderBox, createChat };
})();
