(function initOverlimitSkillFxManager(root, factory) {
  const profilesApi = root?.OVERLIMIT_SKILL_FX
    || (typeof require === "function" ? require("./skill-fx-profiles") : null);
  const qualityApi = root?.OverlimitVisualQuality
    || (typeof require === "function" ? require("./visual-quality") : null);
  const scenesApi = root?.OverlimitSkillFxScenes
    || (typeof require === "function" ? require("./skill-fx-scenes") : null);
  const api = factory(profilesApi, qualityApi, scenesApi);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.OverlimitSkillFx = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildSkillFxManager(profilesApi, qualityApi, scenesApi) {
  "use strict";

  /* Admission, disclosure, queueing and timing of skill effects.
   *
   * The manager decides whether an event may be shown to this viewer, when it
   * plays and for how long. What it looks like belongs to skill-fx-scenes.js,
   * drawn by the stage in skill-fx-engine.js. When the stage is unavailable, or
   * visual quality is low, the name plate and target marker still tell the story.
   */

  const SHAKE_ALLOWLIST = new Set(["FAIRNESS", "DEAD_END", "BLOOD_BATTLE"]);
  const MAX_DEDUPE_KEYS = 192;
  const MAX_QUEUE_LENGTH = 8;
  const RECENT_FINGERPRINT_MS = 760;
  const COUNTER_CUT_MS = 180;
  // Time a second Blood Battle needs to turn x2 into x4 on the same stage.
  const BLOOD_UPGRADE_HOLD_MS = 1300;
  // With more work waiting, the running effect wraps up faster instead of lagging the game.
  const PRESSURE_RATE = 1.7;
  // Longest an effect may overrun to catch up with stalled frames.
  const MAX_LAG_MS = 700;

  function normalizeQuality(value) {
    return qualityApi.normalizeQuality(value);
  }

  function cleanToken(value, fallback = "") {
    const text = String(value == null ? fallback : value).replace(/[\u0000-\u001f\u007f]/g, " ").trim();
    return text.slice(0, 180);
  }

  function localizedSkillName(profile) {
    const i18n = typeof window !== "undefined" ? window.OverlimitI18n : null;
    const id = profile && profile.id;
    const key = id ? "skills." + id + ".name" : "";
    if (i18n && key && i18n.has(key)) return i18n.t(key);
    return profile && profile.name ? profile.name : "";
  }

  function revealsSkillIdentity(event = {}) {
    const disclosure = String(event.disclosure || "public").toLowerCase();
    return event.revealIdentity === true
      || (!event.resultOnly && (event.audience === "self" || disclosure === "public"));
  }

  function neutralResultEvent(event = {}) {
    const publicTargetElement = isElement(event.publicTargetElement) ? event.publicTargetElement : null;
    return {
      ...event,
      // Result-only presentation must not inherit private geometry.
      targetElement: publicTargetElement,
      secondaryTargetElement: null,
      anchor: cleanToken(event.publicAnchor || "board"),
      resultTitle: cleanToken(event.publicResultTitle || "RESULT CONFIRMED"),
      effectLabel: cleanToken(event.publicResultLabel || "RESOLUTION APPLIED"),
      safeMessage: "",
      plateTitle: "",
      compositeSkills: [],
      variant: "result",
      mode: "result",
      // Scene data can hold cards, amounts and targets. None of it is public.
      data: {},
      durationMs: 0,
    };
  }

  function neutralResultProfile(profile = {}) {
    return Object.freeze({
      ...profile,
      family: "result",
      tier: "FX2",
      presentation: "result",
      durationMs: 1800,
      resultDurations: null,
      accent: "#d8e8f0",
      secondary: "#79b9c9",
      sound: "signal",
      haptics: null,
      shake: null,
      persistent: null,
      resultLabel: "RESOLUTION APPLIED",
      anchor: "board",
    });
  }

  function explicitSkillFxKey(event) {
    if (!event) return "";
    const eventId = cleanToken(event.eventId);
    if (eventId) return `event:${eventId}`;

    const requestId = cleanToken(event.requestId);
    const skillId = cleanToken(event.skillId).toUpperCase();
    if (requestId && skillId) return `request:${requestId}:${skillId}`;

    const resultId = cleanToken(event.resultId);
    if (resultId) return `result:${resultId}`;
    return "";
  }

  function semanticSkillFxKey(event) {
    if (!event) return "";
    const explicit = explicitSkillFxKey(event);
    if (explicit) return explicit;
    return `fallback:${fallbackSkillFxFingerprint(event)}`;
  }

  function fallbackSkillFxFingerprint(event) {
    return [
      cleanToken(event.handId || event.handNo || "hand"),
      cleanToken(event.casterId || "caster"),
      cleanToken(event.skillId || "skill"),
      cleanToken(event.targetKey || event.anchor || "target"),
      cleanToken(event.phase || "phase"),
      cleanToken(event.status || event.state || "SUCCESS"),
      cleanToken(event.disclosure || "public"),
      cleanToken(event.context || "table"),
      event.resultOnly ? "result" : "event",
      Number(event.sequence ?? event.at ?? 0),
    ].join("|");
  }

  function hasExplicitSkillFxId(event) {
    return Boolean(explicitSkillFxKey(event));
  }

  function isElement(value) {
    return Boolean(value && typeof value.getBoundingClientRect === "function");
  }

  function centerOf(element, fallback) {
    if (!isElement(element)) return fallback;
    const rect = element.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      width: Math.max(24, rect.width),
      height: Math.max(24, rect.height),
    };
  }

  function makeAtom(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text != null) node.textContent = cleanToken(text);
    return node;
  }

  function hashSeed(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return ((h >>> 0) % 99991) / 99991;
  }

  class SkillFxManager {
    constructor(options = {}) {
      this.options = options;
      this.effectLayer = options.effectLayer || null;
      this.stateLayer = options.stateLayer || null;
      this.stage = options.stage || null;
      this.getAnchors = typeof options.getAnchors === "function" ? options.getAnchors : () => ({});
      this.getAnchor = typeof options.getAnchor === "function"
        ? options.getAnchor
        : (name) => (this.getAnchors() || {})[name] || null;
      this.getSettings = typeof options.getSettings === "function"
        ? options.getSettings
        : () => ({ quality: "high" });
      this.playSound = typeof options.playSound === "function" ? options.playSound : () => {};
      // The layer is hidden from assistive technology; its one sentence is not.
      this.announce = typeof options.announce === "function" ? options.announce : () => {};
      this.playHaptics = typeof options.playHaptics === "function" ? options.playHaptics : () => {};
      this.onSuppressed = typeof options.onSuppressed === "function" ? options.onSuppressed : () => {};
      this.isHudLane = options.isHudLane === true;
      this.hudLane = null;
      this.mainLane = null;
      this.queue = [];
      this.busy = false;
      this.timer = 0;
      this.activeDeadline = 0;
      this.pauseUntil = 0;
      this.activeNode = null;
      this.activeJob = null;
      this.activeToken = 0;
      this.dedupeKeys = new Set();
      this.dedupeOrder = [];
      this.recentFingerprints = new Map();
      this.stateDescriptors = [];
      this.boundRefresh = () => this.refreshPositions();
      if (typeof window !== "undefined" && !this.isHudLane) {
        window.addEventListener("resize", this.boundRefresh, { passive: true });
        window.addEventListener("scroll", this.boundRefresh, { passive: true, capture: true });
      }
    }

    // Small resource effects (energy refunds, alerts, the secret guard) run beside
    // the main stage. They belong to one HUD spot and must not wait for the table.
    hud() {
      if (!this.hudLane) {
        this.hudLane = new SkillFxManager({ ...this.options, stateLayer: null, isHudLane: true });
        this.hudLane.mainLane = this;
        this.hudLane.pauseUntil = this.pauseUntil;
      }
      return this.hudLane;
    }

    settings() {
      const raw = this.getSettings() || {};
      return {
        quality: normalizeQuality(raw.quality),
      };
    }

    refreshQuality() {
      const settings = this.settings();
      if (this.effectLayer) {
        this.effectLayer.dataset.fxQuality = settings.quality;
        this.effectLayer.dataset.fxMotion = settings.quality === "low" ? "reduced" : "full";
      }
      if (this.activeJob && this.activeNode) {
        this.activeJob.settings = settings;
        this.activeNode.dataset.quality = settings.quality;
        this.activeNode.dataset.motion = settings.quality === "low" ? "reduced" : "full";
        if (settings.quality === "low") {
          this.activeNode.dataset.shake = "none";
          this.stopScene(this.activeJob);
        }
      }
      this.hudLane?.refreshQuality();
      // An active effect keeps its original deadline; visual preferences must
      // never advance a presentation barrier or replay an accepted event.
    }

    rememberKey(key) {
      if (!key || this.dedupeKeys.has(key)) return false;
      this.dedupeKeys.add(key);
      this.dedupeOrder.push(key);
      while (this.dedupeOrder.length > MAX_DEDUPE_KEYS) {
        this.dedupeKeys.delete(this.dedupeOrder.shift());
      }
      return true;
    }

    pruneRecentFingerprints(now = Date.now()) {
      this.recentFingerprints.forEach((time, key) => {
        if (now - time > 5000) this.recentFingerprints.delete(key);
      });
    }

    isRecentDuplicate(event) {
      if (hasExplicitSkillFxId(event)) return false;
      const now = Date.now();
      const fingerprint = fallbackSkillFxFingerprint(event);
      const previous = this.recentFingerprints.get(fingerprint) || 0;
      this.pruneRecentFingerprints(now);
      return now - previous < RECENT_FINGERPRINT_MS;
    }

    rememberAcceptedEvent(event, key) {
      if (!this.rememberKey(key)) return false;
      if (!hasExplicitSkillFxId(event)) {
        const now = Date.now();
        this.recentFingerprints.set(fallbackSkillFxFingerprint(event), now);
        this.pruneRecentFingerprints(now);
      }
      return true;
    }

    play(rawEvent = {}) {
      if (rawEvent.lane === "hud" && !this.isHudLane) return this.hud().play(rawEvent);
      const receivedEvent = { ...rawEvent, skillId: cleanToken(rawEvent.skillId).toUpperCase() };
      const baseProfile = profilesApi?.getSkillFxProfile?.(receivedEvent.skillId);
      if (!baseProfile || receivedEvent.skillId === "ENDGAME" || receivedEvent.restored || receivedEvent.replay) return false;
      if (!profilesApi?.canRenderSkillFx?.(receivedEvent, baseProfile)) {
        this.onSuppressed(receivedEvent, baseProfile);
        return false;
      }
      const identityRevealed = revealsSkillIdentity(receivedEvent);
      const neutralResult = receivedEvent.resultOnly === true && !identityRevealed;
      const event = neutralResult ? neutralResultEvent(receivedEvent) : receivedEvent;
      const requestedTier = cleanToken(event.tier).toUpperCase();
      const requestedPresentation = cleanToken(event.presentation).toLowerCase();
      const presentation = Object.values(profilesApi?.FX_PRESENTATION || {}).includes(requestedPresentation)
        ? requestedPresentation
        : baseProfile.presentation;
      const selectedProfile = /^FX[1-5]$/.test(requestedTier) || presentation !== baseProfile.presentation
        ? Object.freeze({
            ...baseProfile,
            ...(/^FX[1-5]$/.test(requestedTier) ? { tier: requestedTier } : {}),
            presentation,
          })
        : baseProfile;
      const profile = neutralResult ? neutralResultProfile(selectedProfile) : selectedProfile;
      const key = semanticSkillFxKey(receivedEvent);
      if (!event.force && (this.dedupeKeys.has(key) || this.isRecentDuplicate(receivedEvent))) return false;
      const settings = this.settings();
      const duration = profilesApi.fxDuration(profile, settings.quality, event.variant);
      const job = {
        event, profile, settings, duration, key, neutralResult,
        notBefore: Date.now() + Math.max(0, Number(event.delayMs) || 0),
      };
      if (profile.id === "BLOOD_BATTLE" && !neutralResult) {
        const existingBlood = this.activeJob?.profile?.id === "BLOOD_BATTLE"
          ? this.activeJob
          : this.queue.find((queued) => queued.profile.id === "BLOOD_BATTLE");
        const existingHand = cleanToken(existingBlood?.event?.handId ?? existingBlood?.event?.handNo);
        const incomingHand = cleanToken(event.handId ?? event.handNo);
        const existingContext = cleanToken(existingBlood?.event?.context);
        const incomingContext = cleanToken(event.context);
        const sameBloodWindow = (!existingHand || !incomingHand || existingHand === incomingHand)
          && (!existingContext || !incomingContext || existingContext === incomingContext);
        if (existingBlood && sameBloodWindow && existingBlood.event.casterId !== event.casterId) {
          existingBlood.event.effectLabel = event.upgradeLabel || "STAKES ×4";
          existingBlood.event.variant = "dual";
          if (existingBlood === this.activeJob && this.activeNode) {
            this.activeNode.dataset.variant = "dual";
            this.activeNode.classList.add("is-upgraded");
            const result = this.activeNode.querySelector(".skill-effect-result");
            if (result) result.textContent = existingBlood.event.effectLabel;
            if (existingBlood.run && !existingBlood.run.done) {
              existingBlood.run.env.upgradeAt = existingBlood.run.fx.t;
              existingBlood.run.duration += BLOOD_UPGRADE_HOLD_MS;
              this.playSound("blood-upgrade", existingBlood);
            }
            this.extendActiveHold(settings.quality === "low" ? 500 : BLOOD_UPGRADE_HOLD_MS);
          }
          if (!event.force) this.rememberAcceptedEvent(receivedEvent, key);
          return true;
        }
      }
      if (this.queue.length >= MAX_QUEUE_LENGTH) return false;
      const interruptsActive = profile.id === "COUNTER" && profile.tier === "FX3" && this.activeNode
        && this.activeJob?.profile?.id !== "COUNTER";
      if (interruptsActive) {
        event.targetElement = isElement(this.activeJob.event.targetElement)
          ? this.activeJob.event.targetElement
          : this.resolveTarget(this.activeJob);
        this.queue.unshift(job);
      } else {
        this.queue.push(job);
      }
      if (!event.force) this.rememberAcceptedEvent(receivedEvent, key);
      if (interruptsActive) {
        this.activeNode.classList.add("is-counter-cut");
        this.activeNode.dataset.interrupted = "true";
        this.activeDeadline = Date.now() + (settings.quality === "low" ? 90 : COUNTER_CUT_MS);
        this.activeJob.sound?.stop?.(COUNTER_CUT_MS);
        if (this.activeJob.run) this.activeJob.run.env.cutMs = COUNTER_CUT_MS;
        this.scheduleActiveFinish();
      } else if (this.busy) {
        this.compressActive();
      }
      this.pump();
      return true;
    }

    // Something else is waiting: play the rest of the running effect faster.
    compressActive() {
      const job = this.activeJob;
      if (!job || job.compressed || !job.run || job.event.context === "settlement") return;
      job.compressed = true;
      const remaining = Math.max(0, this.activeDeadline - Date.now());
      this.stage?.setRate(job.run, (job.run.rate || 1) * PRESSURE_RATE);
      if (job.sound?.retime) job.sound = job.sound.retime(job.run.fx?.t || 0, job.run.rate) || null;
      this.activeNode?.getAnimations?.({ subtree: true }).forEach((animation) => animation.updatePlaybackRate(PRESSURE_RATE));
      this.activeDeadline = Date.now() + remaining / PRESSURE_RATE;
      this.scheduleActiveFinish();
    }

    pump() {
      if (this.busy || !this.queue.length) return;
      const wait = Math.max(0, this.pauseUntil - Date.now(), (this.queue[0].notBefore || 0) - Date.now());
      if (wait > 0) {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.timer = 0;
          this.pump();
        }, wait);
        return;
      }
      const job = this.queue.shift();
      job.settings = this.settings();
      job.duration = profilesApi.fxDuration(job.profile, job.settings.quality, job.event.variant);
      if (Number(job.event.durationMs) > 0 && job.settings.quality === "high") job.duration = Number(job.event.durationMs);
      this.busy = true;
      this.activeJob = job;
      this.activeToken += 1;
      job.token = this.activeToken;
      job.finished = false;
      job.startedAt = Date.now();
      this.activeDeadline = job.startedAt + job.duration + 100;
      this.render(job);
      if (this.activeJob !== job) return;
      // Impact frames hold the scene clock, so they lengthen the real run.
      if (job.run) {
        const sceneMs = (job.duration + job.run.stopTotal) / job.run.rate;
        this.activeDeadline = job.startedAt + sceneMs + 60;
        this.setPlateTime(sceneMs);
      }
      this.scheduleActiveFinish(job.token);
    }

    scheduleActiveFinish(expectedToken = this.activeToken) {
      if (this.timer) clearTimeout(this.timer);
      const remaining = Math.max(0, this.activeDeadline - Date.now());
      this.timer = setTimeout(() => {
        // The scene clock waits out stalled frames; let it finish what it still has to show.
        const job = this.activeJob, late = job?.run && !job.run.done && !(job.run.env.cutMs > 0) ? job.run.remaining : 0;
        if (late > 40 && job.token === expectedToken && (job.lagMs || 0) < MAX_LAG_MS) {
          const extra = Math.min(late, MAX_LAG_MS - (job.lagMs || 0));
          job.lagMs = (job.lagMs || 0) + extra;
          this.activeDeadline = Date.now() + extra;
          this.scheduleActiveFinish(expectedToken);
          return;
        }
        this.finishActive(expectedToken);
      }, remaining);
    }

    extendActiveHold(ms) {
      if (!this.activeJob) return;
      const hold = Math.max(0, Number(ms) || 0);
      this.activeDeadline = Math.max(this.activeDeadline, Date.now()) + hold;
      this.setPlateTime(this.plateMs + hold * (this.activeJob.compressed ? PRESSURE_RATE : 1));
      this.scheduleActiveFinish(this.activeToken);
    }

    // The plate leaves with the scene, however long the scene turns out to be.
    setPlateTime(ms) {
      this.plateMs = ms;
      this.activeNode?.style.setProperty("--fx-duration", `${Math.round(ms)}ms`);
    }

    stopScene(job) {
      if (!job?.run) return;
      this.stage?.stop(job.run);
      job.run = null;
    }

    finishActive(expectedToken = this.activeToken) {
      const job = this.activeJob;
      if (!job || job.finished || expectedToken !== this.activeToken || job.token !== expectedToken) return false;
      job.finished = true;
      if (this.timer) clearTimeout(this.timer);
      this.timer = 0;
      this.activeDeadline = 0;
      this.stopScene(job);
      this.activeNode?.remove();
      this.activeNode = null;
      this.activeJob = null;
      this.busy = false;
      this.syncLayerOrder();
      if (typeof job.event?.onComplete === "function") job.event.onComplete(job);
      this.releaseAfterEffect(job);
      this.pump();
      return true;
    }

    // Whatever was waiting for an effect (a readout of the same facts) goes on once,
    // also when the effect was cut short or never got its turn.
    releaseAfterEffect(job) {
      const run = job?.event?.afterEffect;
      if (typeof run !== "function") return;
      job.event.afterEffect = null;
      run();
    }

    // Effects that belong to the settlement panel draw above it, in either lane.
    syncLayerOrder() {
      const main = this.mainLane || this;
      const above = [main, main.hudLane].some((lane) => lane?.activeJob?.event?.context === "settlement");
      main.effectLayer?.classList.toggle("is-settlement-active", above);
    }

    resolveTarget(job) {
      const { event, profile } = job;
      const anchors = this.getAnchors() || {};
      if (isElement(event.targetElement)) return event.targetElement;
      const anchor = event.anchor || profile.anchor;
      if (anchor === "caster") return event.casterId === event.viewerId ? anchors.self : anchors.opponent;
      if (anchor === "opponent") return anchors.opponent;
      if (anchor === "self") return anchors.self;
      if (anchor === "energy") return event.casterId === event.viewerId
        ? (anchors.selfEnergy || anchors.self)
        : (anchors.opponentEnergy || anchors.opponent);
      if (anchor === "pot") return anchors.pot || anchors.board;
      if (anchor === "deck") return anchors.deck || anchors.community || anchors.board;
      if (anchor === "river") return anchors.river || anchors.community || anchors.board;
      if (anchor === "cards") return event.casterId === event.viewerId
        ? (anchors.selfCards || anchors.self)
        : (anchors.opponentCards || anchors.opponent);
      if (anchor === "target") return anchors.target || anchors.community || anchors.board;
      if (anchor === "settlement") return anchors.settlement || anchors.pot || anchors.board;
      if (anchor === "players") return anchors.board || anchors.pot;
      return anchors[anchor] || anchors.board || this.effectLayer;
    }

    // Geometry the name plate and the low-quality marker need. Scenes measure
    // their own anchors through the stage.
    positionNode(node, target, job) {
      if (!node || !this.effectLayer) return;
      const layerRect = this.effectLayer.getBoundingClientRect();
      const fallback = {
        x: layerRect.left + layerRect.width / 2,
        y: layerRect.top + layerRect.height / 2,
        width: Math.max(120, layerRect.width * 0.22),
        height: Math.max(80, layerRect.height * 0.18),
      };
      const targetBox = centerOf(target, fallback);
      const secondaryTargetBox = centerOf(job.event.secondaryTargetElement, targetBox);
      const set = (name, value) => node.style.setProperty(name, `${value}px`);
      set("--fx-target-x", targetBox.x - layerRect.left);
      set("--fx-target-y", targetBox.y - layerRect.top);
      set("--fx-target-w", targetBox.width);
      set("--fx-target-h", targetBox.height);
      set("--fx-secondary-target-x", secondaryTargetBox.x - layerRect.left);
      set("--fx-secondary-target-y", secondaryTargetBox.y - layerRect.top);
      set("--fx-secondary-target-w", secondaryTargetBox.width);
      set("--fx-secondary-target-h", secondaryTargetBox.height);
      const plate = this.platePosition(job, layerRect);
      set("--fx-plate-x", plate.x);
      set("--fx-plate-y", plate.y);
      node.dataset.plate = plate.slot;
    }

    // The plate names who did what without covering the board: beside the caster
    // on the table, in the free strip of the header during settlement.
    platePosition(job, layerRect) {
      const local = (rect) => ({ l: rect.left - layerRect.left, t: rect.top - layerRect.top, r: rect.right - layerRect.left, b: rect.bottom - layerRect.top, x: rect.left + rect.width / 2 - layerRect.left });
      const read = (name) => { const node = this.getAnchor(name); if (!isElement(node)) return null; const rect = node.getBoundingClientRect(); return rect.width > 1 && rect.height > 1 ? local(rect) : null; };
      const { event } = job;
      const compact = layerRect.width < 721;
      if (event.context === "settlement") {
        const header = read("settleHeader");
        if (header) return { slot: "settlement", x: compact ? (header.l + header.r) / 2 + 12 : (header.l + header.r) / 2, y: (header.t + header.b) / 2 };
      }
      const board = read("community"), pot = read("pot");
      const x = board ? (compact ? layerRect.width / 2 : board.x) : layerRect.width / 2;
      if (this.isHudLane) {
        const own = event.casterId === event.viewerId, panel = read(own ? "self" : "opponent"), gap = compact ? 44 : 52;
        if (event.context === "settlement") return { slot: "hud", x: layerRect.width / 2, y: layerRect.height - gap };
        return { slot: "hud", x: panel ? panel.x : x, y: panel ? (own ? panel.t - gap : panel.b + gap) : layerRect.height * 0.7 };
      }
      const mine = event.casterId === event.viewerId || event.casterId === "PUBLIC_RESULT" || job.neutralResult === true;
      // Scenes that happen in front of the caster's own seat leave that strip to the scene.
      const away = !job.neutralResult && (typeof job.profile.plateAway === "function" ? job.profile.plateAway(event) : job.profile.plateAway === true);
      if (mine !== away) {
        const panel = read("self");
        const top = board ? board.b : layerRect.height * 0.55, bottom = panel ? panel.t : layerRect.height * 0.82;
        return { slot: "self", x, y: top + (bottom - top) * (compact ? 0.44 : 0.5) };
      }
      const panel = read("opponent");
      const top = panel ? panel.b : layerRect.height * 0.18, bottom = pot ? pot.t : layerRect.height * 0.4;
      return { slot: "opponent", x, y: top + (bottom - top) * 0.5 };
    }

    buildEffectNode(job) {
      const { event, profile, settings, duration } = job;
      const node = makeAtom("article", "skill-effect-instance");
      const revealIdentity = revealsSkillIdentity(event);
      const neutralResult = event.resultOnly === true && !revealIdentity;
      const impactType = cleanToken(neutralResult
        ? (event.publicImpact || "hud")
        : (event.impact || event.impactType
          || (profile.id === "LOAN" && String(event.variant).toLowerCase() === "energy" ? "energy" : profile.impact || "board"))).toLowerCase();
      node.dataset.skill = neutralResult ? "RESULT" : profile.id;
      node.dataset.effect = neutralResult ? "result" : profile.family;
      node.dataset.impact = impactType;
      node.dataset.tier = profile.tier;
      node.dataset.quality = settings.quality;
      node.dataset.motion = settings.quality === "low" ? "reduced" : "full";
      node.dataset.side = event.casterId === event.viewerId ? "self" : "opponent";
      node.dataset.status = cleanToken(event.status || "SUCCESS").toLowerCase();
      node.dataset.variant = cleanToken(event.variant || event.mode || "default").toLowerCase();
      node.dataset.context = cleanToken(event.context || "table").toLowerCase();
      node.dataset.presentation = cleanToken(profile.presentation || "journey").toLowerCase();
      node.dataset.shake = settings.quality === "high" && this.mayShake(job) ? "soft" : "none";
      const compositeSkills = Array.isArray(event.compositeSkills)
        ? event.compositeSkills.map((value) => cleanToken(value).toUpperCase()).filter(Boolean).slice(0, 6)
        : [];
      if (compositeSkills.length > 1) node.dataset.composite = compositeSkills.join(" ");
      node.style.setProperty("--fx-duration", `${duration}ms`);
      node.style.setProperty("--fx-accent", neutralResult ? "#d8e8f0" : profile.accent);
      node.style.setProperty("--fx-secondary", neutralResult ? "#79b9c9" : profile.secondary);

      // The low-quality marker: what was hit, without motion or a GPU.
      const makeImpact = () => makeAtom("div", "skill-effect-impact");
      node.appendChild(makeImpact());
      if (isElement(event.secondaryTargetElement)) {
        node.dataset.dualTarget = "true";
        const secondaryImpact = makeImpact();
        secondaryImpact.classList.add("skill-effect-impact-secondary");
        node.appendChild(secondaryImpact);
      }

      const caption = makeAtom("div", "skill-effect-caption");
      const identityProfile = profile.family === "protocol" && !neutralResult
        ? { ...profile, id: event.skillId } : profile;
      node.dataset.identity = revealIdentity ? "revealed" : "result-only";
      node.dataset.caption = event.stageCaption === false ? "hidden" : "visible";
      const result = cleanToken(event.effectLabel || event.safeMessage || profile.resultLabel);
      caption.append(
        makeAtom("i", "skill-effect-plate-edge"),
        makeAtom("strong", "skill-effect-title", cleanToken(event.plateTitle)
          || (revealIdentity ? localizedSkillName(identityProfile) : cleanToken(event.resultTitle || profile.resultLabel))),
        makeAtom("em", "skill-effect-result", result)
      );
      node.appendChild(caption);
      return node;
    }

    // Only three skills may shove the whole table, and Blood Battle only when it lands publicly.
    mayShake(job) {
      const { event, profile } = job;
      const eligible = profile.id !== "BLOOD_BATTLE" || event.context === "settlement" || event.resultOnly === true
        || ["REVEALED", "RESULT"].includes(cleanToken(event.status).toUpperCase())
        || cleanToken(event.disclosure || "public").toLowerCase() === "public";
      return eligible && profile.shake === "soft" && SHAKE_ALLOWLIST.has(profile.id);
    }

    sceneEnv(job) {
      const { event, profile } = job;
      const self = event.casterId === event.viewerId;
      const status = cleanToken(event.status || "SUCCESS").toUpperCase();
      return {
        anchor: (name) => this.getAnchor(name),
        // Anonymous results receive neither the origin nor its private scene data.
        event: job.neutralResult ? {} : event,
        data: job.neutralResult ? {} : event.data || {},
        skillId: job.neutralResult ? "RESULT" : event.skillId,
        profile, side: self ? "self" : "opponent", foe: self ? "opponent" : "self",
        variant: cleanToken(event.variant || event.mode || "default").toLowerCase(),
        status, failed: status === "FAILED", settlement: event.context === "settlement",
        duration: job.duration, accent: profile.accent, secondary: profile.secondary,
        mayShake: this.mayShake(job), upgradeAt: null, cutMs: 0,
      };
    }

    startScene(job) {
      if (job.settings.quality !== "high" || !this.stage?.available || !scenesApi) return null;
      const build = scenesApi.sceneFor(job.neutralResult ? "RESULT" : job.event.skillId, job);
      if (!build) return null;
      const windowMs = Number(job.event.windowMs) || 0;
      const rate = windowMs > 0 && job.duration > windowMs ? Math.min(2.2, job.duration / windowMs) : 1;
      this.stage.attach(this.effectLayer);
      return this.stage.play(build, this.sceneEnv(job), { duration: job.duration, seed: hashSeed(job.key), rate });
    }

    render(job) {
      if (!this.effectLayer) {
        this.busy = false;
        this.activeJob = null;
        this.pump();
        return;
      }
      this.effectLayer.dataset.fxQuality = job.settings.quality;
      this.effectLayer.dataset.fxMotion = job.settings.quality === "low" ? "reduced" : "full";
      this.syncLayerOrder();
      job.run = this.startScene(job);
      const node = this.buildEffectNode(job);
      node.dataset.renderer = job.run ? "stage" : "plate";
      node.style.setProperty("--fx-rate", String(job.run?.rate || 1));
      this.effectLayer.appendChild(node);
      this.activeNode = node;
      this.plateMs = job.duration;
      this.positionNode(node, this.resolveTarget(job), job);
      job.sound = this.playSound(job.profile.sound, job) || null;
      this.announce([node.querySelector(".skill-effect-title"), node.querySelector(".skill-effect-result")].map((part) => part?.textContent).filter(Boolean).join(" · "));
      if (job.settings.quality === "high" && job.profile.haptics) this.playHaptics(job.profile.haptics, job);
    }

    refreshPositions() {
      if (this.activeNode && this.activeJob) {
        this.positionNode(
          this.activeNode,
          this.resolveTarget(this.activeJob),
          this.activeJob
        );
      }
      this.positionStateMarkers();
      this.hudLane?.refreshPositions();
    }

    pause(ms, { clear = false } = {}) {
      if (clear) this.clear({ keepStates: true });
      this.pauseUntil = Math.max(this.pauseUntil, Date.now() + Math.max(0, Number(ms) || 0));
      this.hudLane?.pause(ms, { clear });
    }

    isPlaying(skillId) {
      const id = cleanToken(skillId).toUpperCase();
      return this.activeJob?.profile?.id === id || this.queue.some((job) => job.profile.id === id)
        || Boolean(this.hudLane?.isPlaying(id));
    }

    syncStates(descriptors = []) {
      if (!this.stateLayer) return;
      const safe = Array.isArray(descriptors)
        ? descriptors.filter((item) => item && item.key && isElement(item.targetElement)).slice(0, 8)
        : [];
      const signature = safe.map((item) => `${item.key}:${item.label}:${item.tone}`).join("|");
      if (this.stateLayer.dataset.signature === signature) {
        this.stateDescriptors = safe;
        this.positionStateMarkers();
        return;
      }
      this.stateLayer.dataset.signature = signature;
      this.stateDescriptors = safe;
      this.stateLayer.textContent = "";
      safe.forEach((descriptor) => {
        const marker = makeAtom("span", "skill-state-marker", descriptor.label);
        marker.dataset.stateKey = cleanToken(descriptor.key).toLowerCase();
        marker.dataset.tone = cleanToken(descriptor.tone || "cyan").toLowerCase();
        marker.setAttribute("aria-hidden", "true");
        this.stateLayer.appendChild(marker);
      });
      this.positionStateMarkers();
    }

    positionStateMarkers() {
      if (!this.stateLayer) return;
      const layerRect = this.stateLayer.getBoundingClientRect();
      [...this.stateLayer.children].forEach((marker, index) => {
        const descriptor = this.stateDescriptors[index];
        if (!descriptor) return;
        const rect = descriptor.targetElement.getBoundingClientRect();
        const offset = Number(descriptor.offset || 0);
        marker.style.setProperty("--state-x", `${rect.right - layerRect.left - 8}px`);
        marker.style.setProperty("--state-y", `${rect.top - layerRect.top + 12 + offset}px`);
      });
    }

    clear({ keepStates = false } = {}) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = 0;
      const dropped = [this.activeJob, ...this.queue].filter(Boolean);
      this.queue.length = 0;
      this.activeJob?.sound?.stop?.(60);
      this.stopScene(this.activeJob);
      this.activeNode?.remove();
      this.activeNode = null;
      this.activeJob = null;
      this.busy = false;
      this.activeToken += 1;
      this.activeDeadline = 0;
      this.pauseUntil = 0;
      this.syncLayerOrder();
      this.hudLane?.clear({ keepStates: true });
      if (!keepStates) this.syncStates([]);
      dropped.forEach((job) => this.releaseAfterEffect(job));
    }

    destroy() {
      this.clear();
      this.hudLane?.destroy();
      if (typeof window !== "undefined" && !this.isHudLane) {
        window.removeEventListener("resize", this.boundRefresh);
        window.removeEventListener("scroll", this.boundRefresh, true);
      }
    }
  }

  function createSkillFxManager(options) {
    return new SkillFxManager(options);
  }

  return Object.freeze({
    SkillFxManager,
    createSkillFxManager,
    semanticSkillFxKey,
    normalizeQuality,
    fallbackSkillFxFingerprint,
    MAX_QUEUE_LENGTH,
    COUNTER_CUT_MS,
    BLOOD_UPGRADE_HOLD_MS,
    PRESSURE_RATE,
    SHAKE_ALLOWLIST,
  });
});
