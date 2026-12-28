(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.OverlimitTableMusic = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  // PCM frames at 48 kHz. Only these server-supplied style names can select a theme.
  const THEME_FRAMES = Object.freeze({
    abyss: 2679077, verdict: 3567500, royal: 3686400, singularity: 2844592,
    eclipse: 2633142, ink: 3567487, shatter: 3196300, vault: 3379200,
  });
  const isTheme = (style) => typeof style === "string" && Object.prototype.hasOwnProperty.call(THEME_FRAMES, style);
  // MP3 durations use the master frame counts. The two result files include
  // their non-repeating opening, so playback needs just one buffer each.
  const SCORES = Object.freeze({
    victory: 3143467, defeat: 2270804, overdrive: 8533329, undercurrent: 8378154,
    duel: 5595429, stakes: 3291425, fate: 4407644, draft: 576000, pressure: 4189075,
    seated: 141120, opening: 238560, eliminated: 212640, rare: 281760, arcana: 201600, comeback: 335520,
  });
  const ENTRY = { victory: 370970 / 48000, defeat: 222720 / 48000 };
  const STINGS = new Set(["seated", "opening", "eliminated", "rare", "arcana", "comeback"]);
  const BEDS = new Set(["daily", "overdrive", "undercurrent", "duel", "pressure", "stakes"]);
  const PIECES = Object.freeze({
    ...Object.fromEntries(Object.keys(SCORES).map((id) => [id, "score-" + id])),
    ...Object.fromEntries(Object.keys(THEME_FRAMES).map((id) => [id, "allin-" + id + "-loop"])),
    lobby: "l1-before-the-deal-loop",
    daily: "b-velvet-gambit-loop",
    allin: "c2-no-way-back-loop",
    endgameOnce: "d5-final-writ-once",
    endgameLoop: "d5-final-writ-loop",
  });
  const ONCE_SECONDS = 12.936354166666666;
  const PIECE_SECONDS = Object.freeze({ lobby: 75.29327083333334, daily: 152.19464583333334, allin: 53.996291666666664,
    ...Object.fromEntries(Object.entries(SCORES).map(([key, frames]) => [key, frames / 48000])),
    endgameOnce: ONCE_SECONDS, endgameLoop: 42.664625,
    ...Object.fromEntries(Object.entries(THEME_FRAMES).map(([id, frames]) => [id, frames / 48000])) });
  const MARKER = "overlimit_table_music_hand_v1";
  const LOBBY_CUE = Object.freeze({ scene: "lobby", key: "lobby", playOpening: false });
  const LOBBY_SCREENS = new Set(["auth", "wait"]);
  const score = (scene, key = scene) => ({ scene, key, playOpening: false });
  // Public hand events only select music while the table is actually visible.
  const cueForScreen = (screen, tableCue, { reconnectingTable = false } = {}) =>
    screen === "game" || (screen === "wait" && reconnectingTable) ? tableCue
      : screen === "skillLab" ? score("fate") : LOBBY_SCREENS.has(screen) ? LOBBY_CUE : null;
  const own = (value, key) => Boolean(value && Object.prototype.hasOwnProperty.call(value, key));
  const scope = (roomId, handId) => String(roomId || "") + ":" + String(handId || "");
  function allInCue(roomId, handId, theme, seq = 0) {
    const key = "allin:" + scope(roomId, handId);
    return isTheme(theme) ? { scene: "allin", key: key + ":" + seq + ":" + theme, theme, playOpening: false }
      : { scene: "allin", key, playOpening: false };
  }

  function resultCue(won, room, hand) {
    const scene = won ? "victory" : "defeat";
    return score(scene, scene + ":" + scope(room, hand));
  }

  // Use published amounts only. Folded players are still tournament survivors.
  function bedCue({ gameMode, handNo, pot, blind, chips, hidden, finalTwo, live }) {
    if (live && !hidden && blind > 0) {
      if (pot >= blind * 12) return score("stakes");
      if (chips > 0 && chips <= blind * 4) return score("pressure");
    }
    if (finalTwo) return score("duel");
    if (gameMode === "overdrive") return score("overdrive");
    return score(Math.floor((Math.max(1, handNo || 1) - 1) / 5) % 2 ? "undercurrent" : "daily");
  }

  function multiCue(table) {
    if (!table || table.phase === "waiting") return LOBBY_CUE;
    const me = table.seats?.[table.you];
    if (table.phase === "game_over") return resultCue(me?.place === 1, table.roomId, table.handId);
    if (table.skip?.on) return score("daily");
    if (table.phase === "draft") return score("draft", "draft:" + scope(table.roomId, table.handNo));
    const live = Boolean(table.handId && !table.result && table.phase !== "hand_end");
    if (live && table.allInMusic) return allInCue(table.roomId, table.handId, table.allInMusic, table.allInMusicSeq);
    return bedCue({ gameMode: table.gameMode, handNo: table.handNo, pot: table.pot, live,
      blind: table.blinds?.big, chips: me?.status === "active" ? me.chips : null,
      finalTwo: table.seats?.length > 2 && table.seats.filter((s) => !s.place && s.status !== "out").length === 2 });
  }

  function settlementSting({ rare, eliminated, won, pot, blind, recovered, revealed }) {
    if (eliminated) return "eliminated";
    if (rare) return "rare";
    if (won && (recovered || (blind > 0 && pot >= blind * 12))) return "comeback";
    return revealed ? "arcana" : null;
  }

  // Only public socket edges enter this director. It never reads the mutable UI
  // players/phase while the next hand's packets are still arriving.
  class Director {
    constructor({ onChange = () => {}, storage = null } = {}) {
      this.onChange = onChange;
      this.storage = storage;
      this.retired = new Set();
      this.reset();
    }

    reset() {
      this.roomId = "";
      this.handId = "";
      this.handNo = 0;
      this.liveHand = false;
      this.terminal = false;
      this.normalOnly = false;
      this.endgame = false;
      this.allin = false;
      this.theme = null;
      this.themeSeq = 0;
      this.opening = false;
      this.cue = null;
      this.publish();
    }

    restoreMarker() {
      try {
        const value = JSON.parse(this.storage?.getItem(MARKER) || "null");
        if (value?.scope === scope(this.roomId, this.handId)) {
          this.terminal = value.terminal === true;
          this.normalOnly = value.normalOnly === true;
          return value.openingConsumed === true;
        }
      } catch (_error) { /* Storage is optional. */ }
      return false;
    }

    persist() {
      if (!this.handId) return;
      try {
        this.storage?.setItem(MARKER, JSON.stringify({
          scope: scope(this.roomId, this.handId), terminal: this.terminal,
          normalOnly: this.normalOnly, openingConsumed: this.endgame || this.normalOnly || this.terminal,
        }));
      } catch (_error) { /* Music remains usable when storage is unavailable. */ }
    }

    beginHand(roomId, handId, { live = true, handNo = 0 } = {}) {
      if (!roomId || !handId) return false;
      const key = scope(roomId, handId);
      if (this.retired.has(key)) return false;
      if (key === scope(this.roomId, this.handId)) {
        this.handNo = Math.max(this.handNo, Number(handNo) || 0);
        return true;
      }
      if (this.handId) this.retired.add(scope(this.roomId, this.handId));
      if (this.retired.size > 16) this.retired.delete(this.retired.values().next().value);
      this.roomId = String(roomId);
      this.handId = String(handId);
      this.handNo = Number(handNo) || 0;
      this.liveHand = live;
      this.terminal = this.normalOnly = this.endgame = this.allin = this.opening = false;
      this.theme = null;
      this.themeSeq = 0;
      this.restoreMarker();
      this.publish();
      return true;
    }

    snapshot(payload, roomId) {
      if (!payload) return;
      const incomingRoom = payload.roomId || roomId;
      if (payload.handId) {
        if (incomingRoom === this.roomId && Number(payload.handNo) < this.handNo) return;
        if (!this.beginHand(incomingRoom, payload.handId, { live: false, handNo: payload.handNo })) return;
      } else if (!this.handId || incomingRoom !== this.roomId) return;
      // showdown is deliberately non-terminal: ENDGAME_EXECUTION can still be
      // holding settlement behind its public presentation barrier.
      if (["end", "game_over"].includes(payload.phase)) {
        this.finishHand(payload);
        return;
      }
      if (this.terminal) return;
      if (!payload.chipViewHidden) this.selectTheme(payload.allInMusic, payload.allInMusicSeq);
      this.publicPlayers(payload.players);
      this.skillState(payload.skillState);
      this.publish();
    }

    publicPlayers(players) {
      if (!this.handId || this.terminal || this.normalOnly || !Array.isArray(players)) return;
      if (players.some((player) => player.isAllIn === true)) this.allin = true;
      this.publish();
    }

    selectTheme(style, seq = 0) {
      if (!isTheme(style) || seq < this.themeSeq) return;
      this.theme = style;
      this.themeSeq = seq;
      this.allin = true;
    }

    action(payload, { playerId, chipViewHidden } = {}) {
      if (!this.handId || this.terminal || this.normalOnly) return;
      const disclosed = !chipViewHidden || payload.forcePublicAllIn || payload.playerId === playerId;
      // Only a visible show can replace the previous theme, even for a call to zero.
      if (!chipViewHidden) this.selectTheme(payload.allInFx, payload.allInMusicSeq);
      if (disclosed && (payload.forcePublicAllIn || payload.declaredAction === "allin" || payload.action === "allin")) {
        this.allin = true;
      }
      // This array has already been filtered for this viewer by the server.
      this.publicPlayers(payload.playerChips);
      this.publish();
    }

    skillState(value) {
      if (!this.handId || this.terminal || !own(value, "endgameActive")) return;
      if (value.endgameActive) this.activateEndgame();
      else if (this.endgame) {
        this.endgame = false;
        this.normalOnly = true;
        this.opening = false;
        this.persist();
        this.publish();
      }
    }

    resolved(payload) {
      if (payload?.skillId === "ENDGAME" && payload.publicData?.endgame === true) this.activateEndgame();
    }

    activateEndgame() {
      if (!this.handId || this.terminal || this.normalOnly || this.endgame) return;
      this.opening = this.liveHand && !this.restoreMarker();
      this.endgame = true;
      this.persist();
      this.publish();
    }

    finishHand(payload = {}) {
      if (payload.handId && payload.handId !== this.handId) return;
      if (Number(payload.handNo) > 0 && this.handNo > 0 && Number(payload.handNo) !== this.handNo) return;
      this.terminal = true;
      this.endgame = this.allin = this.opening = false;
      this.persist();
      this.publish();
    }

    publish() {
      const scene = this.endgame && !this.terminal && !this.normalOnly ? "endgame"
        : this.allin && !this.terminal && !this.normalOnly ? "allin" : "daily";
      const cue = scene === "allin" ? allInCue(this.roomId, this.handId, this.theme, this.themeSeq)
        : { scene, key: scene === "daily" ? "daily" : scene + ":" + scope(this.roomId, this.handId),
          playOpening: scene === "endgame" && this.opening };
      if (this.cue?.key === cue.key) return;
      this.cue = Object.freeze(cue);
      this.onChange(this.cue);
    }
  }

  class Player {
    constructor({ getContext, fetchAudio = (...args) => fetch(...args), onStatus = () => {}, baseUrl = "./assets/audio/" } = {}) {
      this.getContext = getContext;
      this.fetchAudio = fetchAudio;
      this.onStatus = onStatus;
      this.baseUrl = baseUrl;
      this.environment = { atTable: false, atLobby: false, visible: true, connected: false, volume: 0 };
      this.cue = { scene: "daily", key: "daily", playOpening: false };
      this.cache = new Map();
      this.encoded = new Map();
      this.revision = 0;
      this.position = 0;
      this.ambientPositions = { daily: 0, lobby: 0, overdrive: 0, undercurrent: 0, duel: 0, fate: 0 };
      this.playing = null;
      this.pending = false;
      this.failure = false;
      this.status = { state: "outside", scene: "daily" };
    }

    getStatus() {
      const theme = this.playing ? this.playing.theme : this.cue.theme;
      return { ...this.status, key: this.cue.key, theme, position: this.currentPosition(),
        phase: this.cue.scene === "endgame" && this.currentPosition() < ONCE_SECONDS ? "openingAndEntry" : "loop",
        decodedPieces: [...this.cache.keys()], formats: this.playing?.formats || {} };
    }

    report(state) {
      this.status = { state, scene: this.cue.scene };
      this.onStatus(this.getStatus());
    }

    currentPosition() {
      return this.playing
        ? this.position + Math.max(0, this.playing.context.currentTime - this.playing.startedAt)
        : this.position;
    }

    setScene(cue) {
      if (!cue || cue.key === this.cue.key) return;
      // Keep a single audible bed while the requested track loads. Never
      // promote a superseded request, even if its decoder completes last.
      const carry = !this.blockedState() && !this.cue.preview && !cue.preview &&
        (BEDS.has(this.cue.scene) || this.cue.scene === "allin") &&
        (BEDS.has(cue.scene) || cue.scene === "allin" || own(ENTRY, cue.scene));
      this.pause(carry);
      if (cue.scene === "allin" || own(ENTRY, cue.scene)) this.stopSting();
      if (cue.preview && !this.cue.preview) this.beforePreview = { key: this.cue.key, position: this.position };
      if (own(this.ambientPositions, this.cue.scene)) this.ambientPositions[this.cue.scene] = this.position;
      this.cue = cue;
      this.position = own(this.ambientPositions, cue.scene) ? this.ambientPositions[cue.scene]
        : cue.scene === "endgame" && !cue.playOpening ? ONCE_SECONDS : 0;
      if (!cue.preview) {
        if (this.beforePreview?.key === cue.key) this.position = this.beforePreview.position;
        this.beforePreview = null;
      }
      this.failure = false;
      this.reconcile();
    }

    setEnvironment(next, cue = this.cue) {
      const previousStyle = this.environment.allInStyle;
      Object.assign(this.environment, next);
      this.environment.volume = Math.max(0, Math.min(100, Number(this.environment.volume) || 0));
      // Apply screen availability and its cue together; a new cue must never
      // start with the previous screen's connection/snapshot permissions.
      if (cue && cue.key !== this.cue.key) { this.setScene(cue); return; }
      this.reconcile();
      if (previousStyle !== this.environment.allInStyle && this.playing && BEDS.has(this.cue.scene)) this.warm();
    }

    unlock() { this.reconcile(); }
    retry() { this.failure = false; this.reconcile(); }

    blockedState() {
      const value = this.environment;
      if (value.volume <= 0) return "off";
      if (!value.atTable && !value.atLobby) return "outside";
      if (!value.visible || (value.atTable && !value.connected)) return "paused";
      return null;
    }

    reconcile() {
      const blocked = this.blockedState();
      if (blocked) { this.pause(); this.report(blocked); return; }
      if (this.playing) {
        this.balance();
        return;
      }
      this.balance();
      if (this.failure) { this.report("failed"); return; }
      if (this.pending) return;
      let context;
      try { context = this.getContext?.(); } catch (_error) { this.report("unsupported"); return; }
      if (!context) { this.report("gesture"); return; }
      if (context.state === "closed") { this.report("unsupported"); return; }
      if (this.context !== context) {
        this.context = context;
        context.addEventListener?.("statechange", () => {
          if (context.state !== "running") {
            this.pause(); this.report("paused");
          } else this.reconcile();
        });
      }
      const revision = ++this.revision;
      const controller = new AbortController();
      this.controller = controller;
      this.pending = true;
      this.report("loading");
      this.start(context, revision, controller.signal).catch((error) => {
        if (revision !== this.revision || error.name === "AbortError") return;
        this.pending = false;
        if (this.bridge) this.fadeOut(this.bridge);
        this.bridge = null;
        this.failure = true;
        this.report("failed");
      });
    }

    async load(piece, context, signal) {
      if (this.cache.has(piece)) return this.cache.get(piece);
      let lastError;
      // Short hands favour the compact file. Keep the lossless master as an alternate.
      const formats = own(SCORES, piece) ? ["mp3"] : isTheme(piece) ? ["mp3", "flac"] : ["flac", "mp3"];
      for (const format of formats) {
        try {
          if (signal.aborted) throw Object.assign(new Error("Superseded"), { name: "AbortError" });
          let bytes = format === formats[0] ? this.encoded.get(piece) : null;
          if (!bytes) {
            const response = await this.fetchAudio(this.baseUrl + PIECES[piece] + "." + format, { signal });
            if (!response.ok) throw new Error("Audio HTTP " + response.status);
            bytes = await response.arrayBuffer();
          }
          let buffer = await context.decodeAudioData(bytes.slice(0));
          if (signal.aborted) throw Object.assign(new Error("Superseded"), { name: "AbortError" });
          // Chromium leaves 30 extra frames at the end of this short MP3 even
          // with a gapless header. Remove codec tail padding by master duration;
          // never stretch the music. FLAC uses the approved sample count directly.
          const frames = Math.round(PIECE_SECONDS[piece] * buffer.sampleRate);
          if (format === "mp3" && buffer.length > frames && buffer.length - frames < buffer.sampleRate * 0.05) {
            const trimmed = context.createBuffer(buffer.numberOfChannels, frames, buffer.sampleRate);
            for (let c = 0; c < buffer.numberOfChannels; c++) {
              trimmed.copyToChannel(buffer.getChannelData(c).subarray(0, frames), c);
            }
            buffer = trimmed;
          }
          const result = { buffer, format };
          if (!STINGS.has(piece)) this.cache.set(piece, result);
          return result;
        } catch (error) {
          if (signal.aborted || error.name === "AbortError") throw error;
          lastError = error;
        }
      }
      throw lastError;
    }

    async start(context, revision, signal) {
      if (context.state !== "running") await context.resume();
      if (revision !== this.revision || this.blockedState()) return;
      const theme = this.cue.scene === "allin" && isTheme(this.cue.theme) ? this.cue.theme : null;
      const keys = this.cue.scene === "endgame" ? ["endgameOnce", "endgameLoop"] : [theme || this.cue.scene];
      let loaded;
      try {
        loaded = await Promise.all(keys.map((key) => this.load(key, context, signal)));
      } catch (error) {
        if (!theme || this.cue.preview || signal.aborted || revision !== this.revision) throw error;
        keys[0] = "allin";
        loaded = [await this.load("allin", context, signal)];
      }
      if (revision !== this.revision || this.blockedState()) return;
      const gain = context.createGain();
      const at = context.currentTime + 0.03;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(this.environment.volume / 100 * (this.sting?.node ? 0.34 : 1), at + 0.12);
      gain.connect(context.destination);
      const nodes = [];
      const make = (buffer, loop, when, offset) => {
        const node = context.createBufferSource();
        node.buffer = buffer;
        node.loop = loop;
        if (own(ENTRY, this.cue.scene)) node.loopStart = ENTRY[this.cue.scene];
        node.connect(gain);
        node.start(when, offset);
        nodes.push(node);
        return node;
      };
      if (this.cue.scene === "endgame") {
        const once = loaded[0].buffer, loop = loaded[1].buffer;
        if (this.position < ONCE_SECONDS) {
          const offset = Math.min(this.position, once.duration);
          const opening = make(once, false, at, offset);
          // Schedule both buffers before playback starts: no JS callback,
          // crossfade or gain envelope interrupts the source-contiguous entry.
          make(loop, true, at + once.duration - offset, 0);
          opening.onended = () => {
            opening.disconnect();
            if (this.playing?.revision === revision) this.report("playing");
          };
        } else make(loop, true, at, (this.position - ONCE_SECONDS) % loop.duration);
      } else {
        const buffer = loaded[0].buffer;
        const entry = ENTRY[this.cue.scene] || 0;
        const offset = this.position < entry ? this.position : entry + (this.position - entry) % (buffer.duration - entry);
        make(buffer, this.cue.scene !== "draft", at, offset);
      }
      if (this.bridge) this.fadeOut(this.bridge, 0.12);
      this.bridge = null;
      this.playing = { context, gain, nodes, startedAt: at, revision, theme: isTheme(keys[0]) ? keys[0] : null,
        formats: Object.fromEntries(keys.map((key, i) => [key, loaded[i].format])) };
      this.pending = false;
      this.report("playing");
      while (this.cache.size > 4) {
        const unused = [...this.cache.keys()].find((key) => !["daily", "lobby"].includes(key) && !keys.includes(key));
        if (!unused) break;
        this.cache.delete(unused);
      }
      if (BEDS.has(this.cue.scene) && this.environment.atTable) this.warm();
    }

    warm() {
      this.warmController?.abort();
      const controller = new AbortController();
      this.warmController = controller;
      // Two low-priority workers. No speculative opponent downloads on
      // data-saver connections. Decode only the chosen theme.
      const preferred = this.environment.allInStyle;
      const pieces = ["opening", "rare", "comeback", "eliminated", "arcana"];
      if (isTheme(preferred)) pieces.unshift(preferred);
      if (!globalThis.navigator?.connection?.saveData) {
        pieces.push(...Object.keys(THEME_FRAMES).filter((key) => key !== preferred));
        if (!this.environment.multi) pieces.push("allin", "endgameOnce", "endgameLoop");
      }
      const worker = async () => {
        while (pieces.length && !controller.signal.aborted) {
          const piece = pieces.shift();
          if (this.encoded.has(piece) || this.cache.has(piece)) continue;
          try {
            const suffix = isTheme(piece) || STINGS.has(piece) ? ".mp3" : ".flac";
            const response = await this.fetchAudio(this.baseUrl + PIECES[piece] + suffix,
              { signal: controller.signal, priority: "low" });
            if (!response.ok) continue;
            const bytes = await response.arrayBuffer();
            if (!controller.signal.aborted) this.encoded.set(piece, bytes);
          } catch (_error) { /* Active requests have their own retry path. */ }
        }
      };
      worker();
      worker();
    }

    balance() {
      const active = this.playing || this.bridge;
      const level = this.environment.volume / 100;
      if (active) active.gain.gain.setTargetAtTime(level * (this.sting?.node ? 0.34 : 1), active.context.currentTime, 0.04);
      if (this.sting?.node) this.sting.gain.gain.setTargetAtTime(level, this.context.currentTime, 0.02);
    }

    stopSting() {
      const last = this.sting;
      if (!last) return;
      this.sting = null;
      last.controller.abort();
      if (last.node) this.fadeOut(last);
      this.balance();
    }

    async accent(piece) {
      const context = this.context;
      if (!STINGS.has(piece) || this.blockedState() || context?.state !== "running" || this.cue.preview ||
          (this.cue.scene === "allin" && ["arcana", "opening", "seated"].includes(piece)) ||
          this.cue.scene === "endgame" || own(ENTRY, this.cue.scene)) return;
      this.stopSting();
      const accent = { controller: new AbortController(), context };
      this.sting = accent;
      const start = Date.now();
      try {
        const { buffer } = await this.load(piece, context, accent.controller.signal);
        if (this.sting !== accent) return;
        if (this.blockedState() || Date.now() - start > 1400) { this.stopSting(); return; }
        const node = context.createBufferSource(), gain = context.createGain();
        Object.assign(accent, { node, gain, nodes: [node] });
        gain.gain.value = this.environment.volume / 100;
        node.buffer = buffer;
        node.connect(gain);
        gain.connect(context.destination);
        node.onended = () => {
          node.disconnect();
          gain.disconnect();
          if (this.sting === accent) { this.sting = null; this.balance(); }
        };
        this.balance();
        node.start(context.currentTime + 0.02);
      } catch (_error) { if (this.sting === accent) this.stopSting(); }
    }

    pause(carry = false) {
      ++this.revision;
      this.controller?.abort();
      this.warmController?.abort();
      this.pending = false;
      if (!carry) {
        this.stopSting();
        if (this.bridge) this.fadeOut(this.bridge);
        this.bridge = null;
      }
      if (!this.playing) return;
      this.position = this.currentPosition();
      if (carry) this.bridge = this.playing;
      else this.fadeOut(this.playing);
      this.playing = null;
    }

    fadeOut({ context, gain, nodes }, seconds = 0.025) {
      const now = context.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + seconds);
      for (const node of nodes) {
        node.onended = null;
        try { node.stop(now + seconds + 0.005); } catch (_error) { /* Already ended. */ }
      }
      setTimeout(() => {
        nodes.forEach((node) => node.disconnect());
        gain.disconnect();
      }, seconds * 1000 + 20);
    }
  }

  return { Director, Player, PIECES, THEME_FRAMES, ONCE_SECONDS, LOBBY_CUE, cueForScreen, multiCue,
    bedCue, resultCue, settlementSting, SCORES, ENTRY };
});
