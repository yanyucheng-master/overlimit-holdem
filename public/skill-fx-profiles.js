(function initOverlimitSkillFxProfiles(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.OVERLIMIT_SKILL_FX = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildSkillFxProfiles() {
  "use strict";

  // Budgets were roughly doubled on 2026-12-22 at the user's request ("durations
  // feel too short"): every effect needs a wind-up, an action and a readable end.
  const FX_TIERS = Object.freeze({
    FX1: Object.freeze({ min: 1400, max: 2100, defaultMs: 1700 }),
    FX2: Object.freeze({ min: 1800, max: 3300, defaultMs: 2300 }),
    FX3: Object.freeze({ min: 2200, max: 3500, defaultMs: 2800 }),
    FX4: Object.freeze({ min: 2800, max: 3900, defaultMs: 3300 }),
    FX5: Object.freeze({ min: 2500, max: 3400, defaultMs: 3000 }),
  });

  const FX_PRESENTATION = Object.freeze({
    JOURNEY: "journey",
    PULSE: "pulse",
    RESULT: "result",
  });

  // A journey needs enough time for a wind-up, a hit and an end that can be read.
  // FX1 stays reserved for a pulse that starts and lands on the same target.
  const JOURNEY_MIN_MS = 1800;

  // Low quality is a still name plate and target marker. It has no motion to
  // shorten, so it stays long enough to read.
  const REDUCED_MOTION_MS = Object.freeze({
    FX1: 1000,
    FX2: 1200,
    FX3: 1300,
    FX4: 1400,
    FX5: 1400,
  });

  const VISIBILITY = Object.freeze({
    PUBLIC: "PUBLIC",
    SECRET: "SECRET",
    MIXED: "MIXED",
    RESULT: "RESULT",
  });

  const profile = (value) => Object.freeze({
    tier: "FX2",
    family: "signal",
    anchor: "board",
    impact: "board",
    visibility: VISIBILITY.PUBLIC,
    accent: "#46e6ff",
    secondary: "#a65cff",
   
    english: value.id,
    // true when the scene needs the strip beside the caster and the name plate should sit across the table.
    plateAway: false,
    sound: "signal",
    shake: "none",
    haptics: null,
    persistent: null,
    resultLabel: "RESOLVED",
    presentation: FX_PRESENTATION.JOURNEY,
    durationMs: null,
    resultDurations: null,
    ...value,
  });

  // ENDGAME is deliberately absent. Its launch animation is a separate,
  // protected presentation and must never fall through to this registry.
  const SKILL_FX_PROFILES = Object.freeze({
    DEEP_BREATH: profile({
      id: "DEEP_BREATH", name: "深呼吸", english: "DEEP BREATH",
      plateAway: true,
      tier: "FX2", durationMs: 2500,
      resultDurations: Object.freeze({ refund: Object.freeze({ min: 1700, max: 2100, defaultMs: 1900 }) }),
      family: "breath", anchor: "energy", impact: "energy", visibility: VISIBILITY.SECRET,
      accent: "#55f4db", secondary: "#42bfff", sound: "breath",
      persistent: "BREATH", resultLabel: "RESOURCE CYCLE ARMED",
    }),
    RECYCLE: profile({
      id: "RECYCLE", name: "回收利用", english: "RECYCLE",
      tier: "FX2", durationMs: 2400,
      family: "recycle", anchor: "energy", impact: "energy", accent: "#70f1c4",
      secondary: "#f4bd5e", sound: "recycle", resultLabel: "ENERGY RETURN",
    }),
    INTIMIDATION: profile({
      id: "INTIMIDATION", name: "恐吓", english: "INTIMIDATION",
      tier: "FX4", durationMs: 3400,
      family: "intimidation", anchor: "opponent", impact: "player", accent: "#ff5f76",
      secondary: "#ffad55", sound: "pressure", persistent: "NO_FOLD",
      resultLabel: "NO FOLD // CAP 500",
    }),
    DESPERATION: profile({
      id: "DESPERATION", name: "绝境", english: "DESPERATION",
      plateAway: true,
      tier: "FX3", durationMs: 3000,
      family: "desperation", anchor: "caster", impact: "player", accent: "#ff456b",
      secondary: "#ffd46c", sound: "critical", persistent: "CRITICAL",
      resultLabel: "CRITICAL MULTIPLIER",
    }),
    BLOOD_BATTLE: profile({
      id: "BLOOD_BATTLE", name: "血战", english: "BLOOD BATTLE",
      plateAway: (event) => event?.casterId !== event?.viewerId,
      tier: "FX3", durationMs: 3000,
      family: "blood", anchor: "pot", impact: "chip", accent: "#ff2d5d",
      secondary: "#d442ff", sound: "blood", shake: "soft",
      haptics: Object.freeze([38, 24, 68]), persistent: "BLOOD", resultLabel: "STAKES DOUBLED",
    }),
    DEFENSE: profile({
      id: "DEFENSE", name: "防守", english: "DEFENSE",
      plateAway: true,
      tier: "FX2", durationMs: 2500,
      family: "defense", anchor: "caster", impact: "player", visibility: VISIBILITY.SECRET,
      accent: "#59e6ff", secondary: "#7d8cff", sound: "shield",
      persistent: "DEFENSE", resultLabel: "LOSS MITIGATED",
    }),
    PERCEPTION: profile({
      id: "PERCEPTION", name: "感知", english: "PERCEPTION",
      tier: "FX2", durationMs: 3200,
      family: "perception", anchor: "board", impact: "board", visibility: VISIBILITY.SECRET,
      accent: "#63f4de", secondary: "#4aaeff", sound: "whisper",
      resultLabel: "SIGNAL ACQUIRED",
    }),
    INTEL_ONE: profile({
      id: "INTEL_ONE", name: "情报", english: "INTEL",
      tier: "FX3", durationMs: 3300,
      family: "intel", anchor: "target", impact: "card", visibility: VISIBILITY.SECRET,
      accent: "#3fe5ff", secondary: "#e6faff", sound: "scan",
      resultLabel: "TARGET READ",
    }),
    TOP_SECRET: profile({
      id: "TOP_SECRET", name: "绝密", english: "TOP SECRET",
      selfOnly: true,
      tier: "FX3", durationMs: 2600,
      family: "top-secret", anchor: "caster", impact: "card", visibility: VISIBILITY.SECRET,
      accent: "#f5c85b", secondary: "#5ee7ff", sound: "vault",
      persistent: "SEALED", resultLabel: "ACCESS DENIED",
    }),
    COUNTER: profile({
      id: "COUNTER", name: "反制", english: "COUNTER",
      tier: "FX3", durationMs: 2700,
      resultDurations: Object.freeze({ arm: Object.freeze({ min: 2100, max: 2500, defaultMs: 2300 }) }),
      family: "counter", anchor: "target", impact: "interrupt", visibility: VISIBILITY.SECRET,
      accent: "#ff5a8d", secondary: "#59e8ff", sound: "counter",
      persistent: "COUNTER", resultLabel: "SKILL INTERRUPTED",
    }),
    FAIRNESS: profile({
      id: "FAIRNESS", name: "公平", english: "FAIRNESS",
      plateAway: (event) => event?.casterId !== event?.viewerId,
      tier: "FX4", durationMs: 3500,
      family: "fairness", anchor: "players", impact: "hud", accent: "#ffe7a0",
      secondary: "#e8f7ff", sound: "reset", shake: "soft",
      haptics: Object.freeze([32, 24, 50]), persistent: "SILENCE", resultLabel: "SYSTEM RESET",
    }),
    CHEAT: profile({
      id: "CHEAT", name: "千术", english: "CHEAT",
      plateAway: (event) => String(event?.data?.zone || "") !== "opponent",
      tier: "FX3", durationMs: 3000,
      family: "cheat", anchor: "cards", impact: "card", visibility: VISIBILITY.MIXED,
      accent: "#33e8ff", secondary: "#ff47c8", sound: "swap",
      resultLabel: "CARD ROUTE ALTERED",
    }),
    DEAD_END: profile({
      id: "DEAD_END", name: "绝路", english: "DEAD END",
      plateAway: true,
      tier: "FX4", durationMs: 3600,
      family: "dead-end", anchor: "board", impact: "board", accent: "#ff3c61",
      secondary: "#ffb14c", sound: "lockdown", shake: "soft",
      haptics: Object.freeze([45, 30, 82]), persistent: "NO_EXIT", resultLabel: "NO EXIT",
    }),
    CLAIRVOYANCE: profile({
      id: "CLAIRVOYANCE", name: "灵视", english: "CLAIRVOYANCE",
      tier: "FX2", durationMs: 3300,
      family: "clairvoyance", anchor: "opponent", impact: "hud", visibility: VISIBILITY.SECRET,
      accent: "#b57aff", secondary: "#56e8ff", sound: "clairvoyance",
      resultLabel: "HIDDEN TRACE READ",
    }),
    NULLIFICATION: profile({
      id: "NULLIFICATION", name: "零化", english: "NULLIFICATION",
      tier: "FX3", durationMs: 3000,
      resultDurations: Object.freeze({ reveal: Object.freeze({ min: 2200, max: 2600, defaultMs: 2400 }) }),
      family: "nullification", anchor: "target", impact: "card", visibility: VISIBILITY.SECRET,
      accent: "#6b6cff", secondary: "#0ce8df", sound: "null",
      persistent: "NULL", resultLabel: "TARGET EXCLUDED",
    }),
    FORTUNE: profile({
      id: "FORTUNE", name: "强运", english: "FORTUNE",
      tier: "FX3", durationMs: 3200,
      resultDurations: Object.freeze({ resource: Object.freeze({ min: 2000, max: 2400, defaultMs: 2200 }) }),
      family: "fortune", anchor: "cards", impact: "card", visibility: VISIBILITY.SECRET,
      accent: "#ffd66b", secondary: "#54f0c4", sound: "fortune",
      resultLabel: "FAVORABLE BRANCH",
    }),
    DESTINY: profile({
      id: "DESTINY", name: "天命", english: "DESTINY",
      tier: "FX4", durationMs: 3500,
      family: "destiny", anchor: "river", impact: "card", visibility: VISIBILITY.SECRET,
      accent: "#ffcc62", secondary: "#ab5dff", sound: "destiny",
      persistent: "RIVER_LOCK", resultLabel: "RIVER LOCKED",
    }),
    STEAL: profile({
      id: "STEAL", name: "偷取", english: "STEAL",
      tier: "FX2", durationMs: 2800,
      family: "steal", anchor: "players", impact: "chip", visibility: VISIBILITY.PUBLIC,
      accent: "#ff8a4c", secondary: "#ffd08a", sound: "steal",
      resultLabel: "CHIPS TAKEN",
    }),
    LOAN: profile({
      id: "LOAN", name: "贷款", english: "LOAN",
      plateAway: (event) => String(event?.variant || "") === "energy",
      tier: "FX2", durationMs: 2900,
      family: "loan", anchor: "players", impact: "chip", visibility: VISIBILITY.MIXED,
      accent: "#f3ca68", secondary: "#49e5d0", sound: "loan",
      persistent: "DEBT", resultLabel: "CREDIT ROUTE OPEN",
    }),
    ALERT: profile({
      id: "ALERT", name: "警觉", english: "ALERT",
      tier: "FX1", durationMs: 1800, presentation: FX_PRESENTATION.PULSE,
     
      family: "alert", anchor: "self", impact: "hud", visibility: VISIBILITY.SECRET,
      accent: "#72f5e3", secondary: "#f1d777", sound: "alert",
      resultLabel: "HIDDEN ACTIVITY",
    }),
    RETREAT: profile({
      id: "RETREAT", name: "撤退", english: "RETREAT",
      plateAway: true,
      tier: "FX3", durationMs: 2300,
      resultDurations: Object.freeze({ return: Object.freeze({ min: 2400, max: 2800, defaultMs: 2600 }) }),
      family: "retreat", anchor: "pot", impact: "chip", visibility: VISIBILITY.SECRET,
      accent: "#55e8d4", secondary: "#8f87ff", sound: "retreat",
      persistent: "EXIT", resultLabel: "CONTRIBUTIONS RETURNED",
    }),
    RESTART: profile({
      id: "RESTART", name: "重启", english: "RESTART",
      tier: "FX3", durationMs: 3100,
      family: "restart", anchor: "cards", impact: "card", visibility: VISIBILITY.SECRET,
      accent: "#55cfff", secondary: "#c56cff", sound: "restart",
      resultLabel: "HAND REBUILT",
    }),
    PROBE: profile({
      id: "PROBE", name: "试探", english: "PROBE",
      tier: "FX2", durationMs: 2200,
      family: "probe", anchor: "opponent", impact: "player", visibility: VISIBILITY.SECRET,
      accent: "#e7c965", secondary: "#4ce5dd", sound: "probe",
      persistent: "PROBE", resultLabel: "PRESSURE MARK ARMED",
    }),
    DISGUISE: profile({
      id: "DISGUISE", name: "伪装", english: "DISGUISE",
      tier: "FX3", durationMs: 3200,
      family: "disguise", anchor: "board", impact: "hud", accent: "#9e74ff",
      secondary: "#33d8d0", sound: "veil", persistent: "MASKED",
      resultLabel: "CHIP DATA MASKED",
    }),
    // ---- only at the multiplayer table ----
    LAST_ACT: profile({
      id: "LAST_ACT", name: "压轴", english: "LAST ACT",
      tier: "FX3", durationMs: 2800,
      family: "last-act", anchor: "caster", impact: "player", accent: "#ff8fd0",
      secondary: "#8f7bff", sound: "curtain", persistent: "LAST", resultLabel: "LAST TO ACT",
    }),
    SIDE_BET: profile({
      id: "SIDE_BET", name: "押宝", english: "SIDE BET",
      tier: "FX2", durationMs: 2300,
      family: "side-bet", anchor: "target", impact: "player", visibility: VISIBILITY.SECRET,
      accent: "#ffd166", secondary: "#56e8ff", sound: "wager", persistent: "WAGER", resultLabel: "BET PLACED",
    }),
    BOUNTY: profile({
      id: "BOUNTY", name: "悬赏", english: "BOUNTY",
      tier: "FX3", durationMs: 2900,
      family: "bounty", anchor: "opponent", impact: "player", accent: "#ff7a45",
      secondary: "#ffd08a", sound: "bounty", persistent: "WANTED", resultLabel: "WANTED",
    }),
    OPEN_CARD: profile({
      id: "OPEN_CARD", name: "亮牌", english: "OPEN CARD",
      tier: "FX3", durationMs: 2700,
      family: "open-card", anchor: "players", impact: "card", accent: "#7df0ff",
      secondary: "#ffffff", sound: "reveal", resultLabel: "CARDS SHOWN",
    }),
    TAX: profile({
      id: "TAX", name: "征税", english: "TAX",
      tier: "FX3", durationMs: 2800,
      family: "tax", anchor: "players", impact: "chip", accent: "#ffd35a",
      secondary: "#ff6b4a", sound: "levy", resultLabel: "TAX COLLECTED",
    }),
    DAGGER: profile({
      id: "DAGGER", name: "图穷匕见", english: "HIDDEN DAGGER",
      tier: "FX3", durationMs: 3100,
      family: "dagger", anchor: "opponent", impact: "player", accent: "#ff4f63",
      secondary: "#e9d7ae", sound: "dagger", persistent: "MARKED", resultLabel: "MARKED",
    }),
    SPECTATE: profile({
      id: "SPECTATE", name: "最佳观众", english: "BEST AUDIENCE",
      tier: "FX3", durationMs: 2700,
      family: "audience", anchor: "caster", impact: "player", accent: "#ffb5d8",
      secondary: "#ffe9b0", sound: "audience", persistent: "AUDIENCE", resultLabel: "WATCHING",
    }),
    ALIEN_CALL: profile({
      id: "ALIEN_CALL", name: "外星来电", english: "ALIEN CALL",
      tier: "FX3", durationMs: 3000,
      family: "alien", anchor: "board", impact: "card", visibility: VISIBILITY.SECRET,
      accent: "#7dffa8", secondary: "#8d7bff", sound: "signal", resultLabel: "CARD TOLD",
    }),
    INSURANCE: profile({
      id: "INSURANCE", name: "商业保险", english: "INSURANCE",
      tier: "FX3", durationMs: 2700,
      family: "insurance", anchor: "caster", impact: "chip", accent: "#6fc8ff",
      secondary: "#ffffff", sound: "insurance", persistent: "INSURED", resultLabel: "CHIPS ISSUED",
    }),
    SWEEP: profile({
      id: "SWEEP", name: "喜上眉梢", english: "GOOD FORTUNE",
      tier: "FX3", durationMs: 2600,
      family: "fortune", anchor: "caster", impact: "chip", accent: "#ff6f8f",
      secondary: "#ffd98a", sound: "festive", resultLabel: "ALL PAY",
    }),
    // Not a skill of its own: what happens to a player whom one of them puts out of the game.
    EXECUTE: profile({
      id: "EXECUTE", name: "斩杀", english: "EXECUTED",
      tier: "FX3", durationMs: 2900,
      family: "execute", anchor: "opponent", impact: "player", accent: "#ff3546",
      secondary: "#ffe2dc", sound: "execute", haptics: Object.freeze([60, 30, 90]), resultLabel: "OUT",
    }),
  });

  const PROTOCOL_SHOWDOWN_PROFILE = profile({
    id: "PROTOCOL_SHOWDOWN", name: "协议", english: "SHOWDOWN PROTOCOL",
    tier: "FX3", durationMs: 3400,
    family: "protocol", anchor: "settlement", impact: "card", visibility: VISIBILITY.RESULT,
    accent: "#f5d779", secondary: "#65e8e1", sound: "protocol",
    resultLabel: "PROTOCOL MULTIPLIER",
  });

  const normalizeSkillId = (skillId) => String(skillId || "").trim().toUpperCase();

  function isProtocolSkillId(skillId) {
    return normalizeSkillId(skillId).startsWith("PROTOCOL_");
  }

  function getSkillFxProfile(skillId) {
    const id = normalizeSkillId(skillId);
    if (id === "ENDGAME") return null;
    if (isProtocolSkillId(id)) return PROTOCOL_SHOWDOWN_PROFILE;
    return SKILL_FX_PROFILES[id] || null;
  }

  function normalizeDisclosure(value) {
    const next = String(value || "").trim().toLowerCase();
    if (["public", "result", "self", "secret"].includes(next)) return next;
    return "public";
  }

  function canRenderSkillFx(event, selectedProfile) {
    if (!event || event.authorized === false) return false;
    const fxProfile = selectedProfile || getSkillFxProfile(event.skillId);
    if (!fxProfile) return false;
    const audience = String(event.audience || "public").toLowerCase();
    if (fxProfile.selfOnly && audience !== "self") return false;
    const disclosure = normalizeDisclosure(event.disclosure);
    if (audience === "self") return true;
    if (disclosure === "public" || disclosure === "result") return true;
    if (fxProfile.visibility === VISIBILITY.PUBLIC || fxProfile.visibility === VISIBILITY.RESULT) {
      return disclosure !== "secret" && disclosure !== "self";
    }
    return false;
  }

  function fxDuration(profileValue, quality, variant = "") {
    const selected = profileValue || FX_TIERS.FX2;
    const tier = FX_TIERS[selected.tier] || FX_TIERS.FX2;
    const variantKey = String(variant || "").trim().toLowerCase();
    const resultBudget = selected.resultDurations?.[variantKey] || null;
    const defaultMs = Number(resultBudget?.defaultMs ?? selected.durationMs ?? tier.defaultMs);
    if (quality === "low") return Math.min(REDUCED_MOTION_MS[selected.tier] || 360, defaultMs);
    if (resultBudget) {
      return Math.max(resultBudget.min, Math.min(resultBudget.max, defaultMs));
    }
    const readableMin = selected.presentation === FX_PRESENTATION.JOURNEY
      ? Math.max(tier.min, JOURNEY_MIN_MS)
      : tier.min;
    return Math.max(readableMin, Math.min(tier.max, defaultMs));
  }

  return Object.freeze({
    FX_TIERS,
    FX_PRESENTATION,
    REDUCED_MOTION_MS,
    JOURNEY_MIN_MS,
    VISIBILITY,
    SKILL_FX_PROFILES,
    PROTOCOL_SHOWDOWN_PROFILE,
    getSkillFxProfile,
    isProtocolSkillId,
    canRenderSkillFx,
    fxDuration,
  });
});
