const socket = io();
let loanRepaymentPending = null;

const GAME_MODE = Object.freeze({
  STANDARD: "standard",
  OVERDRIVE: "overdrive",
});
const ACTIVE_PHASES = new Set(["pre_flop", "flop", "turn", "river"]);
const MATCH_IN_PROGRESS_PHASES = new Set([
  ...ACTIVE_PHASES,
  "before_turn",
  "before_river",
  "showdown",
  "end",
]);
const HAND_SETTLE_MS = 2000;
const REMATCH_TIMEOUT_MS = 10000;
// Both must stay equal to game/allInFx.js and allin-fx.css.
const ALL_IN_EFFECT_MS = 1400;
const ALL_IN_BOARD_PULSE_MS = 1600;
const ALL_IN_VIBRATION_PATTERN = Object.freeze([80, 45, 130, 55, 220]);
const ENDGAME_DECLARE_MS = 2600;
const ENDGAME_KILL_MS = 2800;
const ENDGAME_REDUCED_DYNAMIC_MS = 380;
const PRESENTATION_FAILSAFE_MS = 6500;
const ENDGAME_DECLARE_VIBRATION = Object.freeze([60, 40, 110]);
const ENDGAME_KILL_VIBRATION = Object.freeze([130, 50, 210, 60, 330]);
const SKILL_FX_STALE_MS = 2500;
const ALL_IN_STYLES = Object.freeze(["abyss", "verdict", "royal", "singularity", "eclipse", "ink", "shatter", "vault"]);
const QUICKSTART_PAGE_COUNT = 4;
const QUICKSTART_IMAGE_MIN_SCALE = 1;
const QUICKSTART_IMAGE_MAX_SCALE = 4;
const QUICKSTART_IMAGE_BUTTON_FACTOR = 1.25;
const QUICKSTART_IMAGE_WHEEL_RATE = 0.0015;
const RULEBOOK_ZH = window.OVERLIMIT_RULEBOOK_V1 || Object.freeze({ sections: [], skills: [], protocols: [] });
function getRulebook() {
  if (typeof window !== "undefined" && currentLocale() === "en-US" && window.OVERLIMIT_RULEBOOK_EN_V1) {
    return window.OVERLIMIT_RULEBOOK_EN_V1;
  }
  return RULEBOOK_ZH;
}
const RULEBOOK_DATA = RULEBOOK_ZH;
const RULEBOOK_HIGHLIGHT_MS = 2600;
const RULEBOOK_MAX_SEARCH_RESULTS = 24;
const STORAGE = Object.freeze({
  playerId: "abyss_player_id",
  reconnectToken: "abyss_reconnect_token",
  roomId: "abyss_room_id",
  playerName: "abyss_player_name",
  // Only written when the player asks to keep the name; it outlives the page, unlike the one above.
  keptName: "abyss_kept_name",
  settings: "abyss_ui_settings_v2",
  skillLoadout: "abyss_skill_loadout_v2",
  loadoutPresets: "abyss_skill_loadout_presets_v1",
  suspectedSkills: "abyss_suspected_skills_v1",
  inferredEnergy: "abyss_inferred_energy_v1",
  inferredEnergyHand: "abyss_inferred_energy_hand_v1",
  commitments: "abyss_hand_commitments_v1",
  quickStart: "overlimit_quickstart_v1",
});

function safeStorageGet(storageName, key, fallback = "") {
  try {
    const value = window[storageName]?.getItem(key);
    return value == null ? fallback : value;
  } catch (_error) {
    return fallback;
  }
}

function safeStorageSet(storageName, key, value) {
  try {
    window[storageName]?.setItem(key, String(value));
    return true;
  } catch (_error) {
    return false;
  }
}

function safeStorageRemove(storageName, key) {
  try {
    window[storageName]?.removeItem(key);
    return true;
  } catch (_error) {
    return false;
  }
}

function clampStoredNumber(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function createPlayerId() {
  if (window.crypto && window.crypto.getRandomValues) {
    const bytes = new Uint8Array(6);
    window.crypto.getRandomValues(bytes);
    return "P" + Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  return "P" + Math.random().toString(36).slice(2, 14).toUpperCase();
}

const initialPlayerId = safeStorageGet("sessionStorage", STORAGE.playerId) || createPlayerId();
const initialReconnectToken = safeStorageGet("sessionStorage", STORAGE.reconnectToken);
const initialRoomId = safeStorageGet("sessionStorage", STORAGE.roomId);
const hasPendingReconnect = Boolean(initialRoomId && initialReconnectToken);
safeStorageSet("sessionStorage", STORAGE.playerId, initialPlayerId);

function t(key, vars) {
  return window.OverlimitI18n ? window.OverlimitI18n.t(key, vars) : String(key || "");
}

function currentLocale() {
  return window.OverlimitI18n ? window.OverlimitI18n.getLocale() : "zh-CN";
}

function displayHandHint(hint) {
  if (!hint || hint === "waitingDeal") return t("game.waitingDeal");
  return localizeIncoming(hint);
}

function localizeIncoming(text) {
  if (text == null) return "";
  const raw = String(text);
  if (!raw) return raw;
  if (!window.OverlimitIncomingI18n) return raw;
  return window.OverlimitIncomingI18n.localize(raw, t, currentLocale());
}

function listSeparator(kind) {
  const english = currentLocale() === "en-US";
  if (kind === "colon") return english ? ": " : "：";
  if (kind === "semicolon") return english ? "; " : "；";
  return english ? ", " : "、";
}

function listJoin(items, kind) {
  return (Array.isArray(items) ? items : []).join(listSeparator(kind));
}

function displayPlayerName(playerOrName, fallback) {
  const name = playerOrName && typeof playerOrName === "object" ? playerOrName.name : playerOrName;
  const player = name === playerOrName ? state.players.find((entry) => entry.isBot && entry.name === name) : playerOrName;
  // An AI player goes by the nickname it gave itself; the preset practice bot has none.
  if ((player && player.isBot && !player.aiModel) || name === "超限AI") return t("game.botName");
  return (name && String(name).trim()) || fallback || "";
}

function skillCopy(skillOrId, field) {
  const skill = typeof skillOrId === "string"
    ? (state.skillCatalog.find((item) => item.id === skillOrId) || { id: skillOrId })
    : (skillOrId || {});
  const id = skill.id || "";
  const key = "skills." + id + "." + field;
  if (currentLocale() === "en-US" && id && window.OverlimitI18n?.has(key)) return t(key);
  if (field === "catalogSummary") return skill.catalogSummary || skill.shortDescription || skill.description || "";
  if (field === "shortDescription") return skill.shortDescription || skill.description || "";
  if (field === "expertDescription") return skill.expertDescription || skill.description || "";
  if (field === "name") return skill.name || id;
  return skill[field] || "";
}

function skillTagLabel(tag) {
  const map = {
    ACTIVE: "skill.tagActive",
    PASSIVE: "skill.tagPassive",
    RESOURCE: "skill.tagResource",
    INFORMATION: "skill.tagIntel",
    DEFENSE: "skill.tagDefense",
    CONTROL: "skill.tagControl",
    SETTLEMENT: "skill.tagSettle",
    SECRET: "skill.tagSecret",
    HOLE_EDIT: "skill.tagHole",
    DECK_EDIT: "skill.tagDeck",
    BOARD_EDIT: "skill.tagBoard",
    ONCE_PER_HAND: "skill.tagOnce",
    PROTOCOL: "skill.tagProtocol",
  };
  return map[tag] ? t(map[tag]) : String(tag || "");
}

function skillPhaseLabel(phase) {
  const key = "phase." + String(phase || "");
  return window.OverlimitI18n?.has(key) ? t(key) : String(phase || "");
}

function phaseLabel(phase) {
  const key = "phase." + String(phase || "");
  return window.OverlimitI18n?.has(key) ? t(key) : (PHASE_LABELS[phase] || String(phase || ""));
}

function actionLabel(action) {
  const map = {
    fold: "action.fold",
    check: "action.check",
    call: "action.call",
    bet: "action.bet",
    raise: "action.raise",
    allin: "action.allin",
    win_by_fold: "action.winByFold",
  };
  const key = map[action];
  return key && window.OverlimitI18n?.has(key) ? t(key) : (ACTION_LABELS[action] || String(action || ""));
}

function loadSettings() {
  const defaults = {
    animation: window.OverlimitVisualQuality.resolveStoredQuality(null, Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)),
    allInStyle: "abyss",
    sfx: 55,
    music: 35,
    skillExpertText: false,
    language: "zh-CN",
    languageChosen: false,
  };
  let stored = {};
  try {
    const parsed = JSON.parse(safeStorageGet("localStorage", STORAGE.settings, "{}"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed;
  } catch (_error) {
    stored = {};
  }
  const chosen = stored.languageChosen === true && (stored.language === "en-US" || stored.language === "zh-CN");
  const language = chosen
    ? stored.language
    : (window.OverlimitI18n ? window.OverlimitI18n.detectBrowserLanguage() : defaults.language);
  if (window.OverlimitI18n) window.OverlimitI18n.setLocale(language, { silent: true });
  return {
    animation: window.OverlimitVisualQuality.resolveStoredQuality(stored, defaults.animation === "low"),
    allInStyle: ALL_IN_STYLES.includes(stored.allInStyle)
      ? stored.allInStyle
      : defaults.allInStyle,
    sfx: clampStoredNumber(stored.sfx, 0, 100, defaults.sfx),
    music: clampStoredNumber(stored.music, 0, 100, defaults.music),
    skillExpertText:
      typeof stored.skillExpertText === "boolean" ? stored.skillExpertText : defaults.skillExpertText,
    language,
    languageChosen: chosen,
  };
}

function loadStoredCommitments(roomId) {
  if (!roomId) return new Map();
  try {
    const parsed = JSON.parse(safeStorageGet("sessionStorage", STORAGE.commitments, "{}"));
    if (parsed?.roomId !== roomId || !Array.isArray(parsed.records)) return new Map();
    const records = parsed.records.filter((record) =>
      record &&
      typeof record.handId === "string" &&
      record.handId.length <= 128 &&
      typeof record.commitment === "string" &&
      /^[a-f\d]{64}$/i.test(record.commitment)
    );
    return new Map(records.map((record) => [record.handId, record]));
  } catch (_error) {
    return new Map();
  }
}

const state = {
  playerId: initialPlayerId,
  reconnectToken: initialReconnectToken,
  roomId: initialRoomId,
  myName: safeStorageGet("sessionStorage", STORAGE.playerName) || safeStorageGet("localStorage", STORAGE.keptName),
  gameMode: GAME_MODE.STANDARD,
  skillMode: "off",
  skillCatalog: [],
  skillCatalogStatus: "idle",
  selectedLoadout: [],
  savedLoadout: [],
  loadoutPresets: { active: 0, builds: [[], [], []] },
  skillLabFilter: "all",
  suspectedSkillProfiles: loadSuspectedSkillProfiles(),
  suspectedSkillIds: [],
  inferredEnergyProfiles: loadInferredEnergyProfiles(),
  knownOpponentEnergy: null,
  knownOpponentEnergyHandNo: 0,
  confirmedInferredEnergy: null,
  confirmedInferredEnergyHandNo: 0,
  handSettleHistory: [],
  settleReviewFromHistory: false,
  observedSkillIdsByPlayer: {},
  revealedSkillIdsByPlayer: {},
  skillRecentLog: [],
  skillSelfLog: [],
  skillConfig: { minEquipped: 1, maxEquipped: 4, maxLoad: 8 },
  pendingRoomAction: null,
  pendingJoinRoomId: null,
  autoLoadoutSubmitted: false,
  hasPassword: false,
  isHost: false,
  skillState: null,
  skillSelf: null,
  nullifiedCommunityCardIds: [],
  pendingChoice: null,
  privateResultQueue: [],
  seenPrivateResultIds: new Set(),
  phase: "waiting",
  handNo: 0,
  players: [],
  myCards: [],
  showdownCards: {},
  bestFiveCodes: new Set(),
  winningCodes: new Set(),
  communityCards: [],
  pot: 0,
  chipViewHidden: false,
  currentBet: 0,
  dealer: null,
  currentTurnPlayerId: null,
  validActions: [],
  endgameWindow: false,
  minRaise: 0,
  maxBet: 0,
  toCall: 0,
  actionDeadline: null,
  turnId: null,
  presentationBarrier: null,
  actionCountdownRaf: 0,
  handHint: "waitingDeal",
  handCategory: 0,
  handSettling: false,
  handSettleEndAt: 0,
  handSettleRaf: 0,
  handSettleTimer: 0,
  gameOver: false,
  atLobby: !hasPendingReconnect,
  deliberateLeave: false,
  reconnecting: hasPendingReconnect,
  rematchDeadlineAt: 0,
  rematchAcceptedIds: new Set(),
  rematchRaf: 0,
  commitments: loadStoredCommitments(initialRoomId),
  activeCommitment: null,
  fairnessChecks: new Map(),
  fairnessStatus: "pending",
  settings: loadSettings(),
  uiPending: {
    room: false,
    action: false,
    skill: false,
    loadout: false,
    choice: false,
    password: false,
    match: false,
  },
  matching: false,
  matchQueuedAt: 0,
  matchEntryId: "",
  matchSocketId: "",
  matchSessionEndsAt: 0,
  matchQueueGameMode: GAME_MODE.STANDARD,
  matchQueueSkillMode: "off",
  matchWaitRaf: 0,
  pendingMatchInvite: null,
  rematchHumanCount: 0,
  matchInviteRaf: 0,
  matchSource: null,
  aiModels: [],
  quickStartPage: 1,
  quickStartSeen: safeStorageGet("localStorage", STORAGE.quickStart) === "seen",
};

function byId(id) {
  return document.getElementById(id);
}

const el = {
  auth: byId("screen-auth"),
  wait: byId("screen-wait"),
  game: byId("screen-game"),
  multi: byId("screen-multi"),
  skillLab: byId("screen-skill-lab"),
  connectionBanner: byId("connection-banner"),
  connectionBannerText: byId("connection-banner-text"),
  toastRegion: byId("toast-region"),
  chipFx: byId("chip-fx-layer"),
  skillEffectLayer: byId("skill-effect-layer"),
  skillFxLive: byId("skill-fx-live"),
  flash: byId("flash-allin"),
  flashEndgameDeclare: byId("flash-endgame-declare"),
  flashEndgameKill: byId("flash-endgame-kill"),
  riverOverload: byId("river-overload"),
  protocolBurst: byId("protocol-burst"),
  btnSettings: byId("btn-settings"),
  settingsModal: byId("settings-modal"),
  btnCloseSettings: byId("btn-close-settings"),
  settingsNavigation: byId("settings-navigation"),
  btnSettingsLobby: byId("btn-settings-lobby"),
  btnOpenRules: byId("btn-open-rules"),
  btnSettingsRules: byId("btn-settings-rules"),
  btnOpenQuickStart: byId("btn-open-quickstart"),
  quickStartModal: byId("quickstart-modal"),
  quickStartViewport: byId("quickstart-viewport"),
  quickStartTrack: byId("quickstart-track"),
  quickStartPages: [...document.querySelectorAll("[data-quickstart-page]")],
  quickStartDots: byId("quickstart-dots"),
  quickStartPageStatus: byId("quickstart-page-status"),
  btnCloseQuickStart: byId("btn-close-quickstart"),
  btnQuickStartPrev: byId("btn-quickstart-prev"),
  btnQuickStartNext: byId("btn-quickstart-next"),
  btnQuickStartCornerPrev: byId("btn-quickstart-corner-prev"),
  btnQuickStartCornerNext: byId("btn-quickstart-corner-next"),
  btnQuickStartHands: byId("btn-quickstart-hands"),
  btnQuickStartRules: byId("btn-quickstart-rules"),
  btnQuickStartSkills: byId("btn-quickstart-skills"),
  quickStartImageModal: byId("quickstart-image-modal"),
  quickStartImageStage: byId("quickstart-image-stage"),
  quickStartImageExpanded: byId("quickstart-image-expanded"),
  quickStartImageTitle: byId("quickstart-image-title"),
  quickStartImageCaption: byId("quickstart-image-caption"),
  quickStartImageScale: byId("quickstart-image-scale"),
  btnQuickStartImageZoomOut: byId("btn-quickstart-image-zoom-out"),
  btnQuickStartImageReset: byId("btn-quickstart-image-reset"),
  btnQuickStartImageZoomIn: byId("btn-quickstart-image-zoom-in"),
  btnCloseQuickStartImage: byId("btn-close-quickstart-image"),
  rulesModal: byId("rules-handbook-modal"),
  btnCloseRules: byId("btn-close-rules"),
  rulesSearch: byId("rules-search"),
  rulesSearchStatus: byId("rules-search-status"),
  rulesSearchResults: byId("rules-search-results"),
  rulesSearchResultsCount: byId("rules-search-results-count"),
  rulesSearchResultsList: byId("rules-search-results-list"),
  btnRulesMenu: byId("btn-rules-menu"),
  rulesTocBackdrop: byId("rules-toc-backdrop"),
  rulesToc: byId("rules-toc"),
  rulesArticle: byId("rules-article"),
  rulesEmpty: byId("rules-empty"),
  btnRulesTop: byId("btn-rules-top"),
  settingAnimation: byId("setting-animation"),
  settingLanguage: byId("setting-language"),
  langButtons: [...document.querySelectorAll(".lang-btn")],
  settingAllInStyles: [...document.querySelectorAll('input[name="allin-style"]')],
  btnPreviewAllIn: byId("btn-preview-allin"),
  settingSfx: byId("setting-sfx"),
  settingSfxValue: byId("setting-sfx-value"),
  settingMusic: byId("setting-music"),
  settingMusicValue: byId("setting-music-value"),
  settingMusicStatus: byId("setting-music-status"),
  btnMusicRetry: byId("btn-music-retry"),
  leaveConfirmModal: byId("leave-confirm-modal"),
  btnLeaveCancel: byId("btn-leave-cancel"),
  btnLeaveConfirm: byId("btn-leave-confirm"),
  gameOverModal: byId("game-over-modal"),
  gameOverTitle: byId("game-over-title"),
  gameOverMsg: byId("game-over-msg"),
  gameOverLoadouts: byId("game-over-loadouts"),
  rematchBox: byId("rematch-box"),
  rematchStatus: byId("rematch-status"),
  rematchCountdown: byId("rematch-countdown"),
  btnRematchYes: byId("btn-rematch-yes"),
  btnRematchNo: byId("btn-rematch-no"),
  btnBackLobby: byId("btn-back-lobby"),
  handSettleModal: byId("hand-settle-modal"),
  settleVerdict: byId("settle-verdict"),
  settleCountdownNum: byId("settle-countdown-num"),
  settleCountdown: byId("settle-countdown"),
  btnSettleClose: byId("btn-settle-close"),
  settleDetail: byId("settle-detail"),
  settleBoard: byId("settle-board"),
  settleCommunity: byId("settle-community"),
  settleSelfLabel: byId("settle-self-label"),
  settleSelfCards: byId("settle-self-cards"),
  settleSelfHand: byId("settle-self-hand"),
  settleOppLabel: byId("settle-opp-label"),
  settleOppCards: byId("settle-opp-cards"),
  settleOppHand: byId("settle-opp-hand"),
  settleHandName: byId("settle-hand-name"),
  settleChipLedger: byId("settle-chip-ledger"),
  settleChipSteps: byId("settle-chip-steps"),
  settleChipTotal: byId("settle-chip-total"),
  settleOppEnergy: byId("settle-opp-energy"),
  settleNext: byId("settle-next"),
  inputRoom: byId("input-room"),
  lobbyNavigation: byId("lobby-navigation"),
  lobbyModeCards: [...document.querySelectorAll("[data-lobby-mode-card]")],
  lobbyActions: [...document.querySelectorAll("[data-room-action]")],
  lobbyOverdrive: byId("lobby-overdrive"),
  lobbyOverdriveState: byId("lobby-overdrive-state"),
  lobbyLoadout: byId("lobby-loadout"),
  lobbyLoadoutSkills: byId("lobby-loadout-skills"),
  lobbyLoadoutStatus: byId("lobby-loadout-status"),
  lobbyPlayerName: byId("lobby-player-name"),
  nicknameModal: byId("nickname-modal"),
  nicknameInput: byId("nickname-input"),
  btnEditName: byId("btn-edit-name"),
  btnSaveName: byId("btn-save-name"),
  btnCloseName: byId("btn-close-name"),
  lobbyJoinModal: byId("lobby-join-modal"),
  btnOpenJoin: byId("btn-open-join"),
  btnCloseJoin: byId("btn-close-join"),
  btnJoin: byId("btn-join"),
  btnJoinWatch: byId("btn-join-watch"),
  waitGallery: byId("wait-gallery"),
  gameWatchers: byId("game-watchers"),
  joinPasswordModal: byId("join-password-modal"),
  matchQueueModal: byId("match-queue-modal"),
  matchQueueLane: byId("match-queue-lane"),
  matchQueueHint: document.querySelector(".match-queue-hint"),
  matchWaitSeconds: byId("match-wait-seconds"),
  btnMatchCancel: byId("btn-match-cancel"),
  matchContinueModal: byId("match-continue-modal"),
  btnMatchContinue: byId("btn-match-continue"),
  btnMatchStop: byId("btn-match-stop"),
  matchInviteModal: byId("match-invite-modal"),
  matchInviteText: byId("match-invite-text"),
  matchInviteSeconds: byId("match-invite-seconds"),
  btnMatchAccept: byId("btn-match-accept"),
  btnMatchDecline: byId("btn-match-decline"),
  modalJoinPassword: byId("modal-join-password"),
  btnJoinPasswordConfirm: byId("btn-join-password-confirm"),
  btnJoinPasswordCancel: byId("btn-join-password-cancel"),
  btnOpenSkillLab: byId("btn-open-skill-lab"),
  btnBackSkillLab: byId("btn-back-skill-lab"),
  btnSaveLoadout: byId("btn-save-loadout"),
  btnClearLoadout: byId("btn-clear-loadout"),
  skillLabCatalog: byId("skill-lab-catalog"),
  skillLabFilters: byId("skill-lab-filters"),
  skillLabHint: byId("skill-lab-hint"),
  skillLabStatus: byId("skill-lab-status"),
  labLoadMeter: byId("lab-load-meter"),
  labLoadBar: byId("lab-load-bar"),
  labSlots: byId("lab-slots"),
  labDetail: byId("lab-detail"),
  labPresets: byId("lab-presets"),
  lobbyConnection: byId("lobby-connection"),
  inputWaitPassword: byId("input-wait-password"),
  btnSetRoomPassword: byId("btn-set-room-password"),
  waitPasswordStatus: byId("wait-password-status"),
  waitPasswordPanel: byId("wait-password-panel"),
  btnBackWait: byId("btn-back-wait"),
  waitConnection: byId("wait-connection"),
  waitRoomId: byId("wait-room-id"),
  btnCopyRoom: byId("btn-copy-room"),
  waitHostName: byId("wait-host-name"),
  waitHostSlot: byId("wait-host-slot"),
  waitHostState: byId("wait-host-state"),
  waitAiInvite: byId("wait-ai-invite"),
  waitAiModels: byId("wait-ai-models"),
  waitGuestName: byId("wait-guest-name"),
  waitGuestState: byId("wait-guest-state"),
  waitModeName: byId("wait-mode-name"),
  waitHostInitial: byId("wait-host-initial"),
  waitGuestSlot: byId("wait-guest-slot"),
  waitGuestInitial: byId("wait-guest-initial"),
  btnBackGame: byId("btn-back-game"),
  gameRoomId: byId("game-room-id"),
  gameModeBadge: byId("game-mode-badge"),
  btnHandHistory: byId("btn-hand-history"),
  btnFeedHistory: byId("btn-feed-history"),
  handHistoryModal: byId("hand-history-modal"),
  handHistoryList: byId("hand-history-list"),
  handHistoryEmpty: byId("hand-history-empty"),
  btnHistoryClose: byId("btn-history-close"),
  gameConnection: byId("game-connection"),
  fairnessSummary: byId("fairness-summary"),
  stage: byId("stage"),
  worldTable: byId("world-table"),
  board: byId("board"),
  tableCenter: byId("table-center"),
  skillFxStageAnchor: byId("skill-fx-stage-anchor"),
  opponentArea: byId("opponent-area"),
  opponentName: byId("opponent-name"),
  opponentAvatar: byId("opponent-avatar"),
  opponentDealer: byId("opponent-dealer"),
  opponentEffects: byId("opponent-effects"),
  tableEffects: byId("table-effects"),
  selfEffects: byId("self-effects"),
  opponentConnection: byId("opponent-connection"),
  opponentChips: byId("opponent-chips"),
  opponentBet: byId("opponent-bet"),
  opponentVisibleEnergy: byId("opponent-visible-energy"),
  btnOpponentEnergy: byId("btn-opponent-energy"),
  opponentEnergyPop: byId("opponent-energy-pop"),
  energyPopPublic: byId("energy-pop-public"),
  energyPopClairRow: byId("energy-pop-clair-row"),
  energyPopClair: byId("energy-pop-clair"),
  energyPopInfer: byId("energy-pop-infer"),
  btnEnergyPopClose: byId("btn-energy-pop-close"),
  btnEnergyPopConfirm: byId("btn-energy-pop-confirm"),
  opponentState: byId("opponent-state"),
  opponentFairnessLock: byId("opponent-fairness-lock"),
  opponentCards: byId("opponent-cards"),
  opponentSay: byId("opponent-say"),
  phaseText: byId("phase-text"),
  actionLog: byId("action-log"),
  community: byId("community-cards"),
  currentBet: byId("current-bet"),
  potCore: byId("pot-core"),
  deckFxAnchor: byId("deck-fx-anchor"),
  deckStack: byId("deck-stack"),
  pot: byId("pot-value"),
  commitmentShort: byId("commitment-short"),
  fairnessHandId: byId("fairness-hand-id"),
  fairnessResult: byId("fairness-result"),
  skillDraftPanel: byId("skill-draft-panel"),
  draftLoadMeter: byId("draft-load-meter"),
  draftStatus: byId("draft-status"),
  skillCatalog: byId("skill-catalog"),
  btnConfirmLoadout: byId("btn-confirm-loadout"),
  skillHud: byId("skill-hud"),
  skillBoardTargetBar: byId("skill-board-target-bar"),
  btnCancelSkillTarget: byId("btn-cancel-skill-target"),
  selfEnergy: byId("self-energy"),
  selfEnergyCap: byId("self-energy-cap"),
  selfEnergyPips: byId("self-energy-pips"),
  opponentEnergy: byId("opponent-energy"),
  skillSilenceFlag: byId("skill-silence-flag"),
  selfFairnessLock: byId("self-fairness-lock"),
  ownSkillArsenal: byId("own-skill-arsenal"),
  skillBar: byId("skill-bar"),
  opponentSkillBar: byId("opponent-skill-bar"),
  opponentSkillField: byId("opponent-skill-field"),
  opponentBuildStatus: byId("opponent-build-status"),
  opponentIntelCount: byId("opponent-intel-count"),
  opponentIntelSlots: byId("opponent-intel-slots"),
  opponentIntelLive: byId("opponent-intel-live"),
  btnMarkOpponentSkills: byId("btn-mark-opponent-skills"),
  btnToggleOpponentIntel: byId("btn-toggle-opponent-intel"),
  btnCloseOpponentIntel: byId("btn-close-opponent-intel"),
  skillLog: byId("skill-log"),
  skillBroadcast: byId("skill-broadcast"),
  skillFeedCount: byId("skill-feed-count"),
  btnToggleSkillFeed: byId("btn-toggle-skill-feed"),
  btnCloseSkillFeed: byId("btn-close-skill-feed"),
  tableTelemetry: byId("table-telemetry"),
  skillChoiceModal: byId("skill-choice-modal"),
  skillChoiceStep: byId("skill-choice-step"),
  skillChoiceTitle: byId("skill-choice-title"),
  skillChoiceFilters: byId("skill-choice-filters"),
  skillChoiceText: byId("skill-choice-text"),
  skillChoiceSelection: byId("skill-choice-selection"),
  skillChoiceBody: byId("skill-choice-body"),
  btnSkillChoiceCancel: byId("btn-skill-choice-cancel"),
  btnSkillChoiceConfirm: byId("btn-skill-choice-confirm"),
  skillTip: byId("skill-tip"),
  skillPrivateModal: byId("skill-private-modal"),
  skillPrivateText: byId("skill-private-text"),
  btnSkillPrivateClose: byId("btn-skill-private-close"),
  skillPreviewModal: byId("skill-preview-modal"),
  skillPreviewIcon: byId("skill-preview-icon"),
  skillPreviewTitle: byId("skill-preview-title"),
  skillPreviewMeta: byId("skill-preview-meta"),
  skillPreviewDescription: byId("skill-preview-description"),
  skillPreviewRules: byId("skill-preview-rules"),
  btnCloseSkillPreview: byId("btn-close-skill-preview"),
  btnSkillPreviewDone: byId("btn-skill-preview-done"),
  btnSkillPreviewNovice: byId("btn-skill-preview-novice"),
  btnSkillPreviewExpert: byId("btn-skill-preview-expert"),
  selfCards: byId("self-cards"),
  selfArea: byId("self-area"),
  selfHandType: byId("self-hand-type"),
  selfName: byId("self-name"),
  selfAvatar: byId("self-avatar"),
  selfDealer: byId("self-dealer"),
  selfConnection: byId("self-connection"),
  selfChips: byId("self-chips"),
  selfBet: byId("self-bet"),
  selfState: byId("self-state"),
  actionCountdown: byId("action-countdown"),
  actionCountdownValue: byId("action-countdown-value"),
  turnKicker: byId("turn-kicker"),
  turnMessage: byId("turn-message"),
  callLabel: byId("call-label"),
  callAmount: byId("call-amount"),
  raiseValue: byId("raise-value"),
  raiseLabel: byId("raise-label"),
  raiseScale: byId("raise-scale"),
  endgameWindowActions: byId("endgame-window-actions"),
  btnEndgameFire: byId("btn-endgame-fire"),
  btnEndgameSkip: byId("btn-endgame-skip"),
  btnRaise: byId("btn-raise"),
  btnAllIn: document.querySelector('#screen-game [data-action="allin"]'),
  allInAmount: byId("allin-amount"),
  actionDock: document.querySelector("#screen-game .action-dock"),
  actionButtons: document.querySelectorAll(".action-button[data-action]"),
};

const modalLayers = [...document.querySelectorAll(".modal-layer")];
const mainContent = byId("main-content");

function visibleModalLayers() {
  return modalLayers.filter((modal) => !modal.classList.contains("hidden"));
}

function setModalVisible(modal, visible) {
  if (!modal) return;
  modal.classList.toggle("hidden", !visible);
  // The page behind has to be reachable again before focus goes back to it.
  syncModalIsolation();
  if (!visible && modal === el.settingsModal && allInMusicPreview) {
    allInMusicPreview = null;
    updateAmbientAudio();
  }
}

function modalFocusables(modal) {
  return [...modal.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
  )].filter((node) => node.getClientRects().length > 0);
}

function syncModalIsolation() {
  const visible = visibleModalLayers();
  const hasModal = visible.length > 0;
  const top = visible.at(-1);
  document.documentElement.classList.toggle("has-modal-layer", hasModal);
  if (mainContent) mainContent.inert = hasModal;
  if (el.btnSettings) el.btnSettings.inert = hasModal;
  modalLayers.forEach((modal) => {
    const hidden = modal.classList.contains("hidden");
    const covered = !hidden && modal !== top;
    modal.inert = covered || hidden;
    modal.setAttribute("aria-hidden", hidden || covered ? "true" : "false");
  });
  if (top && !top.contains(document.activeElement)) {
    requestAnimationFrame(() => {
      if (top.classList.contains("hidden") || top.contains(document.activeElement)) return;
      const target = top.querySelector("[data-autofocus]") || modalFocusables(top)[0] || top.querySelector(".modal-panel");
      if (target) {
        if (!target.hasAttribute("tabindex") && target.matches(".modal-panel")) {
          target.setAttribute("tabindex", "-1");
        }
        target.focus();
      }
    });
  }
}

if (typeof MutationObserver === "function") {
  const modalObserver = new MutationObserver(syncModalIsolation);
  modalLayers.forEach((modal) => modalObserver.observe(modal, { attributes: true, attributeFilter: ["class"] }));
}

// Enter held down repeats; a button is pressed once.
document.addEventListener("keydown", (event) => {
  if (event.repeat && event.key === "Enter" && event.target.closest?.("button")) event.preventDefault();
}, true);

document.addEventListener("keydown", (event) => {
  if (event.key !== "Tab") return;
  const top = visibleModalLayers().at(-1);
  if (!top) return;
  const focusables = modalFocusables(top);
  if (!focusables.length) {
    event.preventDefault();
    top.querySelector(".modal-panel")?.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

// One drawing for every card back: the page, the deck and the skill canvas share it.
document.documentElement.style.setProperty("--card-back", window.OverlimitCardArt.backUrl());

const PHASE_LABELS = Object.freeze({
  waiting: "等待",
  pre_flop: "翻牌前",
  flop: "翻牌",
  turn: "转牌",
  river: "河牌",
  showdown: "摊牌",
  end: "结算",
  game_over: "终局",
});

const ACTION_LABELS = Object.freeze({
  fold: "弃牌",
  check: "过牌",
  call: "跟注",
  raise: "加注",
  allin: "全押",
  win_by_fold: "赢得底池",
});

let lastHandSettlePayload = null;
let lastGameOverPayload = null;
let audioContext = null;
let overdriveBattery = null;
let musicSnapshotReady = false;
let allInMusicPreview = null;
let previewSerial = 0;
let allInEffectEndsAt = 0;
let musicHoldUntil = 0;
let musicHoldTimer = 0;
// What the public snapshots said when this hand began; see isComeback.
let musicHand = null;
const bedKeeper = new window.OverlimitTableMusic.BedKeeper();
const HEADS_UP_BLIND = 50; // Fixed BIG_BLIND in game/chipEconomy.js, no blind levels in 1v1.
let tableMusicCue = { scene: "daily", key: "daily", playOpening: false };
const tableMusicPlayer = new window.OverlimitTableMusic.Player({
  getContext: () => {
    if (!window.AudioContext && !window.webkitAudioContext) throw new Error("Web Audio unavailable");
    return ensureAudioContext();
  },
  onStatus: renderMusicStatus,
});
const tableMusicDirector = new window.OverlimitTableMusic.Director({
  onChange: (cue) => {
    tableMusicCue = cue;
    updateAmbientAudio();
  },
  storage: {
    getItem: (key) => safeStorageGet("sessionStorage", key),
    setItem: (key, value) => safeStorageSet("sessionStorage", key, value),
  },
});
let connectionBannerTimer = 0;
let connectionStatusKey = "connection.ok";
let allInEffectTimer = 0;
let allInRun = null;
let endgameDeclareTimer = 0;
let endgameKillTimer = 0;
let presentationBarrierTimer = 0;
let endgamePresentationToken = 0;
let endgamePresentationResolve = null;
let endgamePresentationPromise = Promise.resolve();
let endgameRun = null;
let endgameSound = null;
let skillFxManager = null;
let skillFxStage = null;
const skillFxRequestMeta = new Map();
const latestSkillFxMetaBySkill = new Map();
const seenPassiveSkillFxKeys = new Set();
let revealedNullificationFxCodes = new Set();
let delayedHandResultTimer = 0;
let skillPreviewReturnFocus = null;
let previewingSkill = null;
let rulesHandbookReturnFocus = null;
let rulesHandbookFromSettings = false;
let rulesHandbookRendered = false;
let rulesSearchIndex = [];
let rulesScrollFrame = 0;
let rulesHighlightTimer = 0;
let rulesReadingAnchorId = "rule-overview";
let quickStartReturnFocus = null;
let quickStartImageReturnFocus = null;
let quickStartPointer = null;
const quickStartImageView = {
  scale: QUICKSTART_IMAGE_MIN_SCALE,
  panX: 0,
  panY: 0,
};
const quickStartImagePointers = new Map();
let quickStartImageGesture = null;
let skillCatalogPromise = null;
const uiPendingTimers = new Map();
const boardPulseTimers = new Map();

function refreshPendingUi(key) {
  const offline = !socket.connected;
  if (key === "room" || key === "match") {
    const pending = state.uiPending.room || state.uiPending.match;
    el.lobbyActions.forEach((button) => {
      button.disabled = pending || offline;
      button.setAttribute("aria-busy", pending ? "true" : "false");
    });
    if (el.btnJoin) el.btnJoin.disabled = pending || offline;
    if (el.btnJoinWatch) el.btnJoinWatch.disabled = pending || offline;
    if (el.btnJoinPasswordConfirm) el.btnJoinPasswordConfirm.disabled = state.uiPending.room || offline;
  }
  if (key === "password" && el.btnSetRoomPassword) {
    el.btnSetRoomPassword.disabled = state.uiPending.password || offline;
  }
  if (key === "action") renderActions();
  if (key === "skill") renderSkillHud();
  if (key === "loadout") renderSkillDraft();
  if (key === "choice" && el.btnSkillChoiceConfirm) el.btnSkillChoiceConfirm.disabled = state.uiPending.choice || offline;
}

function beginUiRequest(key, timeoutMs = 4000) {
  if (state.uiPending[key]) return false;
  state.uiPending[key] = true;
  const oldTimer = uiPendingTimers.get(key);
  if (oldTimer) clearTimeout(oldTimer);
  uiPendingTimers.set(
    key,
    setTimeout(() => endUiRequest(key), timeoutMs)
  );
  refreshPendingUi(key);
  return true;
}

function canSendRealtime({ notify = true } = {}) {
  if (socket.connected) return true;
  if (notify) showToast(t("connection.offlineAction"), "error");
  return false;
}

function beginRealtimeRequest(key, timeoutMs = 4000) {
  return canSendRealtime() && beginUiRequest(key, timeoutMs);
}

function endUiRequest(key) {
  const timer = uiPendingTimers.get(key);
  if (timer) clearTimeout(timer);
  uiPendingTimers.delete(key);
  if (!state.uiPending[key]) return;
  state.uiPending[key] = false;
  refreshPendingUi(key);
}

function endAllUiRequests() {
  Object.keys(state.uiPending).forEach((key) => endUiRequest(key));
}

function ensureAudioContext() {
  if (!window.AudioContext && !window.webkitAudioContext) return null;
  if (!audioContext && navigator.userActivation && !navigator.userActivation.hasBeenActive) return null;
  if (!audioContext) {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    audioContext = new AudioCtor();
  }
  if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
  return audioContext;
}

function playTone(kind) {
  if (Number(state.settings.sfx) <= 0) return;
  const context = ensureAudioContext();
  if (!context) return;
  const presets = {
    deal: [440, 0.05],
    flop: [470, 0.08],
    turn: [610, 0.1],
    check: [360, 0.05],
    call: [520, 0.07],
    raise: [660, 0.09],
    chips: [760, 0.045],
    upgrade: [940, 0.12],
    fold: [220, 0.1],
    allin: [92, 0.72],
    river: [820, 0.14],
    win: [880, 0.2],
    lose: [180, 0.2],
    connect: [560, 0.08],
    disconnect: [140, 0.12],
    skill: [620, 0.14],
    blood: [78, 0.32],
    secret: [880, 0.07],
  };
  const preset = presets[kind] || [420, 0.06];
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const now = context.currentTime;
  oscillator.type = kind === "allin" || kind === "blood" ? "sawtooth" : "sine";
  oscillator.frequency.setValueAtTime(preset[0], now);
  if (kind === "allin") {
    oscillator.frequency.exponentialRampToValueAtTime(48, now + preset[1]);
  } else if (kind === "blood") {
    oscillator.frequency.exponentialRampToValueAtTime(42, now + preset[1]);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.002, Number(state.settings.sfx) / 2500), now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + preset[1]);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(now);
  oscillator.stop(now + preset[1] + 0.02);
}

// Skill sounds are synthesised against the running scene; see skill-fx-audio.js.
// Returns a handle the queue can cut short or hurry, or null when nothing plays.
function playSkillFxSound(kind, job = null) {
  const audio = window.OverlimitSkillFxAudio;
  if (!audio?.play || Number(state.settings.sfx) <= 0) return null;
  const context = ensureAudioContext();
  if (!context) return null;
  try {
    return audio.play(context, kind === "blood-upgrade" ? kind : job || kind, { volume: state.settings.sfx });
  } catch (_error) {
    return null;
  }
}

function previewAllInMusic(style) {
  if (!ALL_IN_STYLES.includes(style) || el.settingsModal.classList.contains("hidden")) return;
  if (allInEffectEndsAt > Date.now()) return;
  allInMusicPreview = {
    scene: "allin", theme: style, preview: true, key: "preview:" + (++previewSerial) + ":" + style,
    returnKey: allInMusicPreview?.returnKey || tableMusicPlayer.cue.key,
  };
  updateAmbientAudio();
}

/** Remembers both stacks as the hand began, blinds included, once they are public. */
function noteMusicHand(payload) {
  if (!payload.handId) return;
  if (musicHand?.id !== payload.handId) musicHand = { id: payload.handId };
  if (musicHand.mine || state.chipViewHidden || !["pre_flop", "flop", "turn", "river"].includes(payload.phase)) return;
  const total = (player) => Number(player?.chips) + Number(player?.totalBet);
  const mine = total(getMe()), rival = total(getOpponent());
  if (mine > 0 && rival > 0) Object.assign(musicHand, { mine, rival });
}

function headsUpComeback(payload) {
  if (!musicHand?.mine || (payload.handId && payload.handId !== musicHand.id)) return false;
  // Heads-up, the winner gains what the loser matched: half the pot.
  const half = (Number(payload.pot) || 0) / 2;
  return window.OverlimitTableMusic.isComeback({
    before: musicHand.mine, rivalBefore: musicHand.rival, after: musicHand.mine + half, rivalAfter: musicHand.rival - half,
    allIn: getMe()?.isAllIn === true || musicHand.allIn === true, pot: payload.pot, blind: HEADS_UP_BLIND,
  });
}

function updateAmbientAudio() {
  // The initial auth screen is active in the HTML before showScreen runs.
  const screen = document.body.dataset.screen || "auth";
  // An in-progress table briefly uses the waiting screen while reconnecting.
  // Keep its paused cue so ENDGAME never replays its declaration on return.
  const reconnectingTable = screen === "wait" && state.reconnecting && state.handNo > 0;
  // The multiplayer screen is a waiting room first and a table once cards are dealt.
  const multiTable = screen === "multi" && Boolean(window.OverlimitMultiTable?.playing);
  let cue = multiTable ? window.OverlimitMultiTable.musicCue
    : window.OverlimitTableMusic.cueForScreen(screen === "multi" ? "wait" : screen, tableMusicCue, { reconnectingTable });
  if (screen === "game" || reconnectingTable) {
    if (state.gameOver && lastGameOverPayload) {
      cue = window.OverlimitTableMusic.resultCue(lastGameOverPayload.winner === state.playerId, state.roomId, state.handNo);
    } else if (cue.scene === "daily") {
      cue = bedKeeper.cue({
        gameMode: state.gameMode, handNo: state.handNo, blind: HEADS_UP_BLIND,
        // Between hands the page still holds the last pot and stacks.
        live: !state.handSettling && !tableMusicDirector.terminal && musicHand?.id === tableMusicDirector.handId && ["pre_flop", "flop", "turn", "river"].includes(state.phase),
        chips: getMe()?.chips, pot: state.pot, hidden: state.chipViewHidden,
      }, tableMusicDirector.handId);
    } else bedKeeper.release();
  }
  // A heads-up call can settle in the same socket batch as the show. Let the
  // latest theme finish the on-screen animation without delaying game state.
  const current = tableMusicPlayer.cue;
  clearTimeout(musicHoldTimer);
  if (screen === "game" && tableMusicCue.scene === "daily" && !state.gameOver && current.theme && !current.preview) {
    if (allInEffectEndsAt > Date.now()) cue = current;
    else if (musicHoldUntil > Date.now() && state.settings.music > 0 && !document.hidden &&
        (tableMusicPlayer.pending || (tableMusicPlayer.playing && tableMusicPlayer.currentPosition() < 0.65))) {
      // Give a late second theme a short audible window during the same hand's
      // settlement. Neither cards nor settlement ever wait for a download.
      cue = current;
      musicHoldTimer = setTimeout(updateAmbientAudio, 100);
    }
  }
  if (allInMusicPreview && (allInMusicPreview.returnKey !== cue?.key || el.settingsModal.classList.contains("hidden"))) {
    allInMusicPreview = null;
  }
  tableMusicPlayer.setEnvironment({
    atTable: screen === "game" || reconnectingTable || multiTable,
    atLobby: cue?.scene === "lobby" || cue?.scene === "fate",
    multi: multiTable,
    nextBed: state.gameMode === GAME_MODE.OVERDRIVE ? "overdrive" : "daily",
    visible: !document.hidden,
    connected: Boolean(socket.connected && (musicSnapshotReady || multiTable)),
    volume: state.settings.music,
    allInStyle: state.settings.allInStyle,
  }, allInMusicPreview || cue);
}

function renderMusicStatus(status = tableMusicPlayer.getStatus()) {
  if (!el.settingMusicStatus) return;
  const song = status.theme ? t("music.themes." + status.theme) : t("music." + status.scene);
  el.settingMusicStatus.textContent = t("music.status." + status.state, { song });
  el.settingMusicStatus.dataset.state = status.state;
  el.settingMusicStatus.dataset.scene = status.scene;
  if (el.btnMusicRetry) el.btnMusicRetry.hidden = !["failed", "gesture"].includes(status.state);
}

document.addEventListener("pointerdown", () => tableMusicPlayer.unlock(), { passive: true });
document.addEventListener("keydown", () => tableMusicPlayer.unlock());
document.addEventListener("visibilitychange", updateAmbientAudio);
window.addEventListener("pagehide", () => tableMusicPlayer.setEnvironment({ visible: false }));
window.addEventListener("pageshow", updateAmbientAudio);

function saveSettings() {
  safeStorageSet("localStorage", STORAGE.settings, JSON.stringify(state.settings));
}

function applySettings() {
  document.documentElement.dataset.animation = state.settings.animation;
  skillFxManager?.refreshQuality();
  overdriveBattery?.sync();
  el.settingAnimation.value = state.settings.animation;
  el.settingAllInStyles.forEach((input) => {
    input.checked = input.value === state.settings.allInStyle;
  });
  if (el.settingLanguage) el.settingLanguage.value = state.settings.language === "en-US" ? "en-US" : "zh-CN";
  el.settingSfx.value = String(state.settings.sfx);
  el.settingSfxValue.textContent = String(state.settings.sfx) + "%";
  el.settingMusic.value = String(state.settings.music);
  el.settingMusicValue.textContent = String(state.settings.music) + "%";
  [el.settingSfx, el.settingMusic].forEach((slider) => slider.style.setProperty("--fill", slider.value + "%"));
  updateAmbientAudio();
  renderMusicStatus();
  if (el.game?.classList.contains("active")) renderActions();
}

function setAppLanguage(nextLocale, { chosen = true } = {}) {
  const locale = nextLocale === "en-US" ? "en-US" : "zh-CN";
  state.settings.language = locale;
  if (chosen) state.settings.languageChosen = true;
  saveSettings();
  applyLanguage();
}

function applyLanguage() {
  const locale = state.settings.language === "en-US" ? "en-US" : "zh-CN";
  if (window.OverlimitI18n) {
    window.OverlimitI18n.setLocale(locale, { silent: true });
    window.OverlimitI18n.applyDom(document);
  }
  applyTutorialImages();
  document.documentElement.lang = locale === "en-US" ? "en" : "zh-CN";
  document.documentElement.setAttribute("data-locale", locale);
  document.title = t("meta.title");
  document.body.classList.add("i18n-ready");
  [
    el.selfCards,
    el.opponentCards,
    el.community,
    el.settleCommunity,
    el.settleSelfCards,
    el.settleOppCards,
  ].forEach((node) => {
    if (node) delete node.dataset.rowSignature;
  });
  if (el.skillBar) delete el.skillBar.dataset.signature;
  if (el.skillLog) delete el.skillLog.dataset.feedSignature;
  if (el.settingLanguage) el.settingLanguage.value = locale;
  el.langButtons?.forEach((btn) => {
    const active = btn.dataset.locale === locale;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
  rulesHandbookRendered = false;
  renderLobbyLoadout();
  syncLobbySelection();
  renderSkillLabFilters();
  if (el.skillLabHint) el.skillLabHint.textContent = skillBuildRuleText({ compact: true });
  if (el.skillLab?.classList.contains("active")) renderSkillLab();
  renderState();
  renderSkillHud();
  renderOpponentSkillIntel();
  renderSkillFeed();
  renderSkillDraft();
  if (el.draftStatus && el.skillDraftPanel?.classList.contains("hidden")) {
    el.draftStatus.textContent = skillBuildRuleText();
  }
  if (state.matching && el.matchQueueLane) {
    el.matchQueueLane.textContent = laneLabel(
      state.matchQueueGameMode || state.gameMode,
      state.matchQueueSkillMode || state.skillMode
    );
  }
  fillMatchInviteText();
  if (el.gameOverModal && !el.gameOverModal.classList.contains("hidden") && lastGameOverPayload) {
    fillGameOverCopy(lastGameOverPayload);
  }
  fillRematchStatus();
  if (el.quickStartModal && !el.quickStartModal.classList.contains("hidden")) {
    renderQuickStartPage(state.quickStartPage);
  }
  if (el.quickStartImageModal && !el.quickStartImageModal.classList.contains("hidden")) {
    applyQuickStartImageView();
  }
  if (typeof window.OverlimitSkillFxGalleryRelocalize === "function") {
    window.OverlimitSkillFxGalleryRelocalize();
  }
  if (el.rulesModal && !el.rulesModal.classList.contains("hidden")) {
    renderRulesHandbook();
    filterRulesHandbook(el.rulesSearch?.value || "");
  } else if (el.rulesSearchStatus) {
    el.rulesSearchStatus.textContent = t("rules.chapters", { count: 18 });
  }
  if (el.handHistoryModal && !el.handHistoryModal.classList.contains("hidden")) renderHandHistoryList();
  if (el.handSettleModal && !el.handSettleModal.classList.contains("hidden") && lastHandSettlePayload) {
    fillHandSettleModal(lastHandSettlePayload, { review: Boolean(state.settleReviewFromHistory) });
  }
  if (previewingSkill) showSkillPreview(previewingSkill, skillPreviewReturnFocus);
  if (typeof socket !== "undefined") setConnectionUI(socket.connected, null, { relocalize: true });
  renderMusicStatus();
  window.OverlimitMultiTable?.relocalize();
}

function applyTutorialImages() {
  const locale = currentLocale();
  document.querySelectorAll("img[data-tutorial-src-en]").forEach((img) => {
    const zh = img.getAttribute("data-tutorial-src-zh") || img.getAttribute("src");
    const en = img.getAttribute("data-tutorial-src-en");
    const next = locale === "en-US" ? en : zh;
    if (next && img.getAttribute("src") !== next) img.setAttribute("src", next);
  });
  if (typeof isQuickStartImageOpen === "function" && isQuickStartImageOpen()) {
    const shot = quickStartImageReturnFocus?.closest?.("[data-quickstart-zoom]") || quickStartImageReturnFocus;
    const source = shot?.querySelector?.("img");
    if (source && el.quickStartImageExpanded) {
      el.quickStartImageExpanded.src = source.getAttribute("src") || source.src;
      el.quickStartImageExpanded.alt = source.alt || "";
      if (el.quickStartImageCaption) el.quickStartImageCaption.textContent = source.alt || el.quickStartImageCaption.textContent;
    }
  }
}

function showToast(message, tone) {
  const text = localizeIncoming(message);
  if (!text) return;
  const toast = document.createElement("div");
  toast.className = "toast " + (tone || "info");
  toast.textContent = text;
  el.toastRegion.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add("visible"));
  setTimeout(() => {
    toast.classList.remove("visible");
    setTimeout(() => toast.remove(), 220);
  }, 2600);
}

function showScreen(name) {
  const target = el[name];
  if (target?.classList.contains("active") && document.body.dataset.screen === name) return;
  [el.auth, el.wait, el.game, el.skillLab, el.multi].forEach((screen) => {
    if (screen) screen.classList.remove("active");
  });
  if (target) target.classList.add("active");
  if (name === "auth") syncLobbySelection();
  document.body.dataset.screen = name;
  hideSkillTip();
  if (name !== "game" && name !== "multi") lightTurn(null);
  updateAmbientAudio();
  if (name === "game" || name === "multi") el.toastRegion.textContent = "";
}

// The light on the rail stands in front of whoever has to act. Positions run clockwise
// round the rail from its right end: 25 is the near side, 50 the left, 75 the far side.
let turnLightAt = 25;
/**
 * The groove between rail and cloth, as a path that starts on the right and runs clockwise.
 * It is drawn for the table's real size, which changes with the window on a phone.
 */
let rimBox = { width: 0, height: 0, round: 0, inset: 0 };
function drawRim() {
  const table = el.worldTable;
  const [width, height] = [table?.offsetWidth || 0, table?.offsetHeight || 0];
  if (!width || !height) return;
  const style = getComputedStyle(table);
  const unit = width / Number(style.getPropertyValue("--tw"));
  const inset = (Number(style.getPropertyValue("--rail")) - Number(style.getPropertyValue("--lip")) / 2) * unit;
  const round = Math.min(Number(style.getPropertyValue("--round")) * unit, width / 2, height / 2) - inset;
  rimBox = { width, height, round, inset };
  const [left, top, right, bottom] = [inset, inset, width - inset, height - inset];
  const corner = (x, y) => `A${round} ${round} 0 0 1 ${x} ${y}`;
  const path = `M${right} ${height / 2}V${bottom - round}${corner(right - round, bottom)}H${left + round}${corner(left, bottom - round)}`
    + `V${top + round}${corner(left + round, top)}H${right - round}${corner(right, top + round)}Z`;
  table.querySelectorAll(".world-rim path").forEach((node) => node.setAttribute("d", path));
  table.style.setProperty("--rim", `path("${path}")`);
}

/** How far along the rail, in hundredths, the light has to stand to be in front of an element. */
function rimPosition(node) {
  const table = el.worldTable;
  const { width, height, round, inset } = rimBox;
  if (!round) return 25;
  // Where the table comes to rest; the camera may still be moving when a match begins.
  const style = getComputedStyle(table);
  const unit = width / Number(style.getPropertyValue("--tw"));
  const spot = node.getBoundingClientRect();
  const dx = spot.left + spot.width / 2 - table.offsetLeft - width / 2 - Number(style.getPropertyValue("--tx")) * unit;
  const dy = spot.top + spot.height / 2 - table.offsetTop - height / 2 - Number(style.getPropertyValue("--ty")) * unit;
  // Within one quarter: along the short side, around the corner, along the long side.
  const [flatX, flatY, arc] = [width / 2 - inset - round, height / 2 - inset - round, (Math.PI / 2) * round];
  const [outX, outY] = [Math.abs(dx) - flatX, Math.abs(dy) - flatY];
  let along;
  if (outX > 0 && outY > 0) along = flatY + Math.atan2(outY, outX) * round;
  else if (outX > outY) along = Math.min(flatY, Math.abs(dy));
  else along = flatY + arc + Math.max(0, flatX - Math.abs(dx));
  const part = (along / (flatX + flatY + arc)) * 25;
  if (dy >= 0) return dx >= 0 ? part : 50 - part;
  return dx < 0 ? 50 + part : 100 - part;
}

/** Skills and all-ins stir the nebula in the cloth for a moment. */
let awakeTimer = 0;
function wakeTable(duration = 1600) {
  clearTimeout(awakeTimer);
  el.worldTable?.classList.add("is-awake");
  awakeTimer = setTimeout(() => el.worldTable?.classList.remove("is-awake"), duration);
}

if (window.ResizeObserver && el.worldTable) new ResizeObserver(drawRim).observe(el.worldTable);
drawRim();

function lightTurn(position, who = "other") {
  if (!el.worldTable) return;
  if (position == null) {
    delete el.worldTable.dataset.turn;
    el.worldTable.classList.remove("is-urgent");
    return;
  }
  turnLightAt = position + Math.round((turnLightAt - position) / 100) * 100; // the short way round
  el.worldTable.style.setProperty("--turn-at", String(turnLightAt));
  el.worldTable.dataset.turn = who;
}

function modeInfo(mode) {
  return { name: t(mode === GAME_MODE.OVERDRIVE ? "lobby.overdrive" : "lobby.standard") };
}

function setMode(mode) {
  state.gameMode = mode === GAME_MODE.OVERDRIVE ? GAME_MODE.OVERDRIVE : GAME_MODE.STANDARD;
  document.body.classList.toggle("overdrive", state.gameMode === GAME_MODE.OVERDRIVE);
  syncLobbySelection();
}

function getMe() {
  return state.players.find((player) => player.playerId === state.playerId);
}

function getOpponent() {
  return state.players.find((player) => player.playerId !== state.playerId);
}

function getPublicOpponentEnergy() {
  const value = Number(getOpponent()?.skills?.abyssEnergy);
  return Number.isFinite(value) ? value : 0;
}

function getKnownOpponentEnergy() {
  if (Number(state.knownOpponentEnergyHandNo) !== Number(state.handNo)) return null;
  if (state.knownOpponentEnergy == null) return null;
  const value = Number(state.knownOpponentEnergy);
  return Number.isFinite(value) ? value : null;
}

function getOpponentVisibleEnergy() {
  return getPublicOpponentEnergy();
}

function getConfirmedInferredEnergy() {
  if (Number(state.confirmedInferredEnergyHandNo) !== Number(state.handNo)) return null;
  if (state.confirmedInferredEnergy == null) return null;
  const value = Number(state.confirmedInferredEnergy);
  return Number.isFinite(value) ? value : null;
}

function persistConfirmedInferredEnergy() {
  const inferred = getConfirmedInferredEnergy();
  if (inferred == null || !state.roomId) {
    safeStorageRemove("sessionStorage", STORAGE.inferredEnergyHand);
    return;
  }
  safeStorageSet("sessionStorage", STORAGE.inferredEnergyHand, JSON.stringify({
    roomId: state.roomId,
    handNo: Number(state.handNo) || 0,
    opponentId: getOpponent()?.playerId || "",
    value: inferred,
  }));
}

function clearConfirmedInferredEnergy() {
  state.confirmedInferredEnergy = null;
  state.confirmedInferredEnergyHandNo = 0;
  safeStorageRemove("sessionStorage", STORAGE.inferredEnergyHand);
}

function restoreConfirmedInferredEnergy() {
  try {
    const parsed = JSON.parse(safeStorageGet("sessionStorage", STORAGE.inferredEnergyHand, ""));
    if (!parsed || typeof parsed !== "object") return;
    if (parsed.roomId !== state.roomId) return;
    if (Number(parsed.handNo) !== Number(state.handNo)) return;
    const opponentId = getOpponent()?.playerId || "";
    if (parsed.opponentId && opponentId && parsed.opponentId !== opponentId) return;
    const value = Number(parsed.value);
    if (!Number.isFinite(value)) return;
    state.confirmedInferredEnergy = value;
    state.confirmedInferredEnergyHandNo = Number(state.handNo) || 0;
  } catch (_error) {
    // Corrupted local draft should not block the public frozen energy.
  }
}

function clearKnownOpponentEnergy() {
  state.knownOpponentEnergy = null;
  state.knownOpponentEnergyHandNo = 0;
  clearConfirmedInferredEnergy();
}

function isOpponentEnergyPopOpen() {
  return Boolean(el.opponentEnergyPop && !el.opponentEnergyPop.classList.contains("hidden"));
}

function fillOpponentEnergyPop({ resetInput = false } = {}) {
  if (!el.energyPopPublic) return;
  el.energyPopPublic.textContent = String(getPublicOpponentEnergy());
  const known = getKnownOpponentEnergy();
  const hasKnown = known != null;
  el.energyPopClairRow?.classList.toggle("hidden", !hasKnown);
  if (el.energyPopClair) el.energyPopClair.textContent = hasKnown ? String(Number(known)) : "—";
  if (resetInput && el.energyPopInfer) {
    const inferred = getConfirmedInferredEnergy();
    el.energyPopInfer.value = inferred == null ? "" : String(inferred);
  }
}

/** Puts a floating panel under a box, or over it when there is no room, always inside the window. */
function placeBeside(node, box, gap = 10) {
  const { width, height } = node.getBoundingClientRect();
  const left = Math.max(12, Math.min(window.innerWidth - width - 12, box.left + box.width / 2 - width / 2));
  const below = box.bottom + gap;
  const top = below + height + 12 <= window.innerHeight ? below : box.top - gap - height;
  node.style.left = Math.round(left) + "px";
  node.style.top = Math.round(Math.max(12, top)) + "px";
}

function closeOpponentEnergyPop() {
  el.opponentEnergyPop?.classList.add("hidden");
  el.btnOpponentEnergy?.setAttribute("aria-expanded", "false");
}

function openOpponentEnergyPop() {
  if (state.skillMode !== "abyss") return;
  fillOpponentEnergyPop({ resetInput: true });
  el.opponentEnergyPop?.classList.remove("hidden");
  const anchor = el.handSettleModal.classList.contains("hidden") ? el.btnOpponentEnergy : el.settleOppEnergy;
  placeBeside(el.opponentEnergyPop, anchor.getBoundingClientRect());
  el.btnOpponentEnergy?.setAttribute("aria-expanded", "true");
  el.energyPopInfer?.focus();
}

function toggleOpponentEnergyPop() {
  if (isOpponentEnergyPopOpen()) closeOpponentEnergyPop();
  else openOpponentEnergyPop();
}

function renderOpponentEnergy() {
  const enabled = state.skillMode === "abyss";
  const inferred = getConfirmedInferredEnergy();
  const visible = inferred != null ? inferred : getOpponentVisibleEnergy();
  const text = enabled ? String(visible) : "—";
  if (el.opponentVisibleEnergy) {
    el.opponentVisibleEnergy.textContent = text;
    el.opponentVisibleEnergy.classList.toggle("is-inferred", Boolean(enabled && inferred != null));
  }
  if (el.opponentEnergy) {
    el.opponentEnergy.textContent = text;
    el.opponentEnergy.classList.toggle("is-inferred", Boolean(enabled && inferred != null));
  }
  el.btnOpponentEnergy?.classList.toggle("hidden", !enabled);
  el.btnOpponentEnergy?.classList.toggle("is-inferred", Boolean(enabled && inferred != null));
  if (el.btnOpponentEnergy) {
    el.btnOpponentEnergy.title = inferred != null ? t("intel.energyLocal") : t("intel.energyTitle");
  }
  if (isOpponentEnergyPopOpen()) fillOpponentEnergyPop();
}

function confirmOpponentEnergyInference() {
  const raw = String(el.energyPopInfer?.value || "").trim();
  if (raw === "") {
    clearConfirmedInferredEnergy();
    renderOpponentEnergy();
    closeOpponentEnergyPop();
    return;
  }
  const value = Math.trunc(Number(raw));
  if (!Number.isFinite(value)) {
    showToast(t("intel.invalidEnergy"), "error");
    return;
  }
  state.confirmedInferredEnergy = value;
  state.confirmedInferredEnergyHandNo = Number(state.handNo) || 0;
  persistConfirmedInferredEnergy();
  renderOpponentEnergy();
  closeOpponentEnergyPop();
}

function suitText(suit) {
  return { S: "♠", H: "♥", C: "♣", D: "♦" }[suit] || "";
}

function createCard(card, options) {
  const settings = options || {};
  const node = document.createElement("div");
  node.className = "card";
  if (settings.slot) {
    node.classList.add("card-slot");
    node.setAttribute("aria-hidden", "true");
    return node;
  }
  node.setAttribute("role", "img");
  if (settings.back || !card || !card.rank) {
    node.classList.add("back");
    node.style.backgroundImage = "var(--card-back)";
    node.setAttribute("aria-label", t("a11y.hiddenHole"));
    return node;
  }
  // The face is a picture; rank and suit stay in the page as text.
  const rank = document.createElement("strong");
  const suit = document.createElement("span");
  rank.textContent = card.rank === "T" ? "10" : card.rank;
  suit.textContent = suitText(card.suit);
  node.append(rank, suit);
  node.style.backgroundImage = window.OverlimitCardArt.faceUrl(card);
  node.setAttribute("aria-label", rank.textContent + suit.textContent);
  if (card.code) node.dataset.cardCode = card.code;
  if (card.suit === "H" || card.suit === "D") node.classList.add("red");
  if (settings.nullified || (settings.nullifiedCodes || []).includes(card.code)) {
    node.classList.add("nullified");
    const badge = document.createElement("em");
    badge.className = "nullified-badge";
    badge.textContent = t("game.nullified");
    node.appendChild(badge);
  }
  return node;
}

// Cards make their hand with a line underneath while it is played, and stand in gold
// once it has won. Only classes change, so a card in motion is never rebuilt.
function markCards(container, { made = null, won = null } = {}) {
  [...container.children].forEach((node) => {
    const code = node.dataset.cardCode;
    const usable = Boolean(code) && !node.classList.contains("nullified");
    node.classList.toggle("is-made", Boolean(usable && made?.has(code)));
    node.classList.toggle("glow-gold", Boolean(usable && won?.has(code)));
  });
}

// A new hand: the three rows are empty again, so what comes next is dealt, not swapped.
function clearDealtCards() {
  [el.selfCards, el.opponentCards, el.community].forEach((row) => {
    delete row.dataset.rowSignature;
    delete row.dataset.shown;
  });
}

// New cards fly in from the deck and turn over on the way.
function dealCards(nodes, order = (index) => index, source = el.deckFxAnchor) {
  const deck = source?.getBoundingClientRect();
  if (!nodes.length || !deck?.width || state.settings.animation === "low") return;
  nodes.forEach((node, index) => {
    const rect = node.getBoundingClientRect();
    node.style.setProperty("--deal-x", Math.round(deck.left + deck.width / 2 - rect.left - rect.width / 2) + "px");
    node.style.setProperty("--deal-y", Math.round(deck.top + deck.height / 2 - rect.top - rect.height / 2) + "px");
    node.style.setProperty("--deal-i", String(order(index)));
  });
  nodes.forEach((node) => node.classList.add("is-dealt"));
}

function renderCardRow(container, cards, options) {
  if (!container) return;
  const settings = options || {};
  const list = Array.isArray(cards) ? cards : [];
  const padTo = Number(settings.padTo || 0);
  const signature = [
    list.map((card) => String(card?.code || "")).join(","),
    padTo,
    settings.slot ? "slot" : "",
    settings.back ? "back" : "",
    settings.indexed ? "indexed" : "",
    settings.targetZone || "",
    isNullifyTargeting() ? (currentSkillEnergy() >= 7 ? "nullify-hole" : "nullify") : "",
    (settings.nullifiedCodes || []).join(","),
    currentLocale(),
  ].join("|");
  if (container.dataset.rowSignature === signature) return;
  // What this hand has already put on the table: a number of cards, or "back" for hidden ones.
  const shown = container.dataset.shown || "0";
  container.dataset.rowSignature = signature;
  container.textContent = "";
  const stampTarget = (node, index) => {
    if (settings.indexed) node.dataset.boardIndex = String(index);
    if (settings.targetZone) node.dataset.nullifyZone = settings.targetZone;
    const boardTarget = isNullifyTargeting() && settings.indexed;
    const holeTarget = isNullifyTargeting() && settings.targetZone === "hole";
    if (boardTarget || holeTarget) {
      node.classList.add("is-nullify-target");
      node.setAttribute("role", "button");
      node.tabIndex = 0;
      node.removeAttribute("aria-hidden");
      if (boardTarget) {
        const existing = node.getAttribute("aria-label");
        node.setAttribute(
          "aria-label",
          existing && !node.classList.contains("card-slot")
            ? t("a11y.nullifyNamed", { label: existing })
            : t("a11y.nullifyBoardSeat", { n: index + 1 })
        );
      } else {
        node.setAttribute("aria-label", t("a11y.nullifyRandomHole"));
      }
    }
    return node;
  };
  list.forEach((card, index) => {
    const node = createCard(card, {
      ...settings,
      // `slot` describes how the missing positions are padded. A real card
      // must never inherit it, otherwise dealt community cards render as
      // empty diamond placeholders all the way through the river.
      slot: false,
      nullified: (settings.nullifiedCodes || []).includes(card?.code),
    });
    container.appendChild(stampTarget(node, index));
  });
  for (let index = list.length; index < padTo; index += 1) {
    container.appendChild(
      stampTarget(
        createCard(null, { slot: Boolean(settings.slot), back: !settings.slot }),
        index
      )
    );
  }
  container.dataset.shown = list.length ? String(list.length) : settings.slot ? "0" : "back";
  const nodes = [...container.children];
  if (settings.deal && !list.length && shown === "0") dealCards(nodes, settings.dealOrder);
  else if (settings.deal && list.length > Number(shown)) dealCards(nodes.slice(Number(shown), list.length), settings.dealOrder);
  else if (settings.reveal && list.length && shown === "back" && state.settings.animation !== "low") {
    nodes.forEach((node, index) => {
      node.style.setProperty("--deal-i", String(index));
      node.classList.add("is-revealed");
    });
  }
}

function playerStateLabel(player) {
  if (!player) return t("player.standby");
  if (player.status === "folded") return t("player.folded");
  if (player.status === "disconnected") return t("player.disconnected");
  if (player.status === "out") return t("player.out");
  if (player.isAllIn) return t("player.allIn");
  if (state.currentTurnPlayerId === player.playerId) return t("player.acting");
  return t("player.ready");
}

// Numbers count to their new value instead of jumping. The attribute holds the real one.
const numberRolls = new WeakMap();
function rollNumber(node, value, format = String) {
  const target = Math.round(Number(value));
  cancelAnimationFrame(numberRolls.get(node));
  if (value == null || !Number.isFinite(target)) {
    delete node.dataset.value;
    node.textContent = "—";
    return;
  }
  const from = Number(node.dataset.value);
  node.dataset.value = String(target);
  if (!Number.isFinite(from) || from === target || state.settings.animation === "low" || document.hidden) {
    node.textContent = format(target);
    return;
  }
  const startedAt = performance.now();
  const step = (now) => {
    const progress = Math.min(1, Math.max(0, now - startedAt) / 260);
    node.textContent = format(Math.round(from + (target - from) * (1 - (1 - progress) ** 3)));
    if (progress < 1) numberRolls.set(node, requestAnimationFrame(step));
  };
  numberRolls.set(node, requestAnimationFrame(step));
}

function fillAvatar(node, player, fallback = "?") {
  const plainBot = Boolean(player?.isBot && !player.aiModel);
  const initial = plainBot ? "bot" : [...displayPlayerName(player, fallback)][0] || fallback;
  if (node.dataset.initial === initial) return;
  node.dataset.initial = initial;
  if (plainBot) node.innerHTML = window.OverlimitIcons.ui("bot");
  else node.textContent = initial;
}

function renderSeat(player, seat) {
  const own = seat === "self";
  const area = own ? el.selfArea : el.opponentArea;
  const chips = own ? el.selfChips : el.opponentChips;
  const bet = own ? el.selfBet : el.opponentBet;
  const label = own ? el.selfState : el.opponentState;
  const connection = own ? el.selfConnection : el.opponentConnection;
  fillAvatar(own ? el.selfAvatar : el.opponentAvatar, player, own ? "·" : "?");
  rollNumber(chips, state.chipViewHidden ? null : player?.chips);
  const wager = state.chipViewHidden ? null : Number(player?.streetBet ?? 0);
  rollNumber(bet, wager);
  bet.closest(".player-bet-metric").classList.toggle("is-empty", wager === 0);
  (own ? el.selfDealer : el.opponentDealer).classList.toggle("hidden", !player || state.dealer !== player.playerId);

  // "Ready" and "acting" are already said by the light on the rail and the clock.
  const status = player?.isAllIn ? "allin" : (player?.status || "standby").toLowerCase();
  label.textContent = playerStateLabel(player);
  label.dataset.state = status;
  label.classList.toggle("is-quiet", ["active", "standby", "ready", "waiting"].includes(status));

  const offline = Boolean(player && !player.isConnected && !player.isBot);
  const text = player?.aiModel ? player.aiModel.name
    : player?.isBot ? t("game.bot") : offline ? t(own ? "game.offline" : "game.disconnected") : t("game.online");
  connection.textContent = text;
  connection.title = text;
  connection.classList.toggle("is-bot", Boolean(player?.isBot));
  connection.classList.toggle("is-model", Boolean(player?.aiModel));
  connection.classList.toggle("is-offline", offline);
  area.classList.toggle("disconnected", offline);
  area.classList.toggle("is-out-of-hand", ["folded", "out"].includes(status));
  area.classList.toggle("active-turn", Boolean(player && state.currentTurnPlayerId === player.playerId));
}

function renderPlayers() {
  const me = getMe();
  const opponent = getOpponent();
  el.selfName.textContent = me?.name || state.myName || t("game.you");
  el.opponentName.textContent = displayPlayerName(opponent, t("game.waitingOpponent"));
  renderSeat(me, "self");
  renderSeat(opponent, "opponent");
  renderOpponentEnergy();
  renderActiveEffects();
  if (el.game?.classList.contains("active")) {
    const mine = state.currentTurnPlayerId === state.playerId;
    lightTurn(!state.currentTurnPlayerId || state.handSettling ? null : mine ? 25 : 75, mine ? "self" : "other");
  }
}

// Effects that hold for this hand stand beside whoever they belong to, in words.
const OPPONENT_LASTING_EFFECTS = ["DESPERATION", "BLOOD_BATTLE", "DEAD_END", "DEFENSE"];
function renderActiveEffects() {
  const on = state.skillMode === "abyss" && !state.handSettling;
  const self = on ? state.skillSelf || {} : {};
  const room = on ? state.skillState || {} : {};
  const mine = [
    ["DEEP_BREATH", self.breathArmed], ["DEFENSE", self.defenseActive], ["COUNTER", self.counterArmed],
    ["BLOOD_BATTLE", self.bloodBattleActive], ["DESPERATION", self.desperationActive], ["DEAD_END", self.deadEndActive],
    ["RETREAT", self.retreatActive], ["PROBE", self.probeActive],
  ].filter(([, active]) => active).map(([id]) => id);
  const theirs = on ? OPPONENT_LASTING_EFFECTS.filter((id) => (getOpponent()?.skills?.publicEffects || []).includes(id)) : [];
  // Phones show the short form of these two.
  const table = [["INTIMIDATION", room.noFoldActive, "table.noFold"], ["DISGUISE", room.disguiseActive, "table.masked"]]
    .filter(([, active]) => active).map(([id, , key]) => [id, t(key), t(`${key}Short`)]);
  const fill = (node, entries) => {
    if (!node) return;
    const list = entries.map((entry) => (Array.isArray(entry) ? entry : [entry, skillCopy(entry, "name")]));
    const signature = JSON.stringify(list);
    if (node.dataset.signature === signature) return;
    node.dataset.signature = signature;
    node.replaceChildren(...list.map(([id, label, brief]) => {
      const chip = document.createElement("span");
      chip.className = "effect-chip";
      chip.dataset.effectId = id;
      chip.setAttribute("role", "listitem");
      chip.innerHTML = window.OverlimitIcons.skill(id);
      const text = document.createElement("span");
      text.textContent = label;
      if (brief) text.dataset.brief = brief;
      chip.append(text);
      paintSkill(chip, id);
      return chip;
    }));
  };
  fill(el.selfEffects, mine);
  el.game.classList.toggle("has-own-effects", mine.length > 0);
  fill(el.opponentEffects, theirs);
  fill(el.tableEffects, table);
}

function renderCards() {
  const opponent = getOpponent();
  // During play the line marks your own hand; high card alone is not worth marking.
  const made = !state.handSettling && state.handCategory > 0 ? state.bestFiveCodes : null;
  const won = state.handSettling ? state.winningCodes : null;
  renderCardRow(el.selfCards, state.myCards, { padTo: 2, deal: true, dealOrder: (index) => index * 2 });
  const showdown = state.showdownCards[opponent?.playerId] || [];
  renderCardRow(el.opponentCards, showdown, {
    padTo: 2,
    deal: !showdown.length,
    dealOrder: (index) => index * 2 + 1,
    reveal: showdown.length > 0,
    targetZone: "hole",
  });
  renderCardRow(el.community, state.communityCards, {
    padTo: 5,
    slot: true,
    deal: state.communityCards.length > 0,
    indexed: true,
    nullifiedCodes: state.nullifiedCommunityCardIds,
  });
  [el.selfCards, el.opponentCards, el.community].forEach((row) => markCards(row, { made, won }));
  renderSkillHud();
}

// The amount on the raise button is what one press raises to.
const raiseScale = new window.OverlimitBetScale.BetScale(el.raiseScale, (amount) => { el.raiseValue.textContent = String(amount); });
let raiseTurn = null; // the turn the amount was chosen for
const RAISE_UNIT = 5;
// Under Disguise a player sees no chip counts, so the scale offers fixed amounts that give
// nothing away; the server pulls whatever is sent into the legal range.
const BLIND_RAISES = [100, 300, 800, 2000];

/** Everything this player would put in, as the total for this street. */
function allInTotal() {
  const me = getMe();
  return state.chipViewHidden || !me ? "" : String(Number(me.chips || 0) + Number(me.streetBet || 0));
}

function setActionStatus(kicker, message) {
  el.turnKicker.textContent = kicker;
  el.turnMessage.textContent = message;
}

function renderActions() {
  const me = getMe();
  const setButton = (button, shown, enabled) => {
    if (!button) return;
    button.classList.toggle("hidden", !shown);
    button.disabled = !enabled;
  };
  const button = (action) => [...el.actionButtons].find((entry) => entry.dataset.action === action);
  const holds = Boolean(state.presentationBarrier);
  const myMove = Boolean(
    socket.connected
    && me?.isConnected !== false
    && state.currentTurnPlayerId === state.playerId
    && !holds
    && !state.handSettling
    && !state.gameOver
    && !state.uiPending.action
  );
  const endgameMine = myMove && Boolean(state.endgameWindow);
  const isMyTurn = myMove && !endgameMine && ACTIVE_PHASES.has(state.phase);
  el.actionDock.classList.toggle("is-my-turn", isMyTurn || endgameMine);

  el.endgameWindowActions?.classList.toggle("hidden", !endgameMine);
  if (el.btnEndgameFire) el.btnEndgameFire.disabled = !endgameMine;
  if (el.btnEndgameSkip) el.btnEndgameSkip.disabled = !endgameMine;
  el.raiseScale.classList.toggle("is-off", endgameMine);
  if (endgameMine) {
    el.actionButtons.forEach((entry) => setButton(entry, false, false));
    setActionStatus(t("game.endgameWindow"), t("game.endgameChoice"));
    return;
  }

  const can = (action) => isMyTurn && state.validActions.includes(action);
  const toCall = state.chipViewHidden
    ? 0
    : isMyTurn && Number.isFinite(state.toCall)
      ? state.toCall
      : Math.max(0, Number(state.currentBet || 0) - Number(me?.streetBet || 0));
  // The middle button is always there: "check" when it is free, "call" with its price.
  const calling = can("call") || (!can("check") && toCall > 0);
  setButton(button("fold"), true, can("fold"));
  setButton(button("check"), !calling, can("check"));
  setButton(button("call"), calling, can("call"));
  el.callLabel.textContent = t("action.call");
  el.callAmount.textContent = state.chipViewHidden || !(toCall > 0) ? "" : String(Math.min(toCall, Number(me?.chips ?? toCall)));

  const canRaise = can("raise")
    && (state.chipViewHidden || (Number(state.maxBet) > 0 && Number(state.maxBet) >= Number(state.minRaise)));
  setButton(el.btnRaise, true, canRaise);
  // Before anybody has bet, putting chips in is a bet, not a raise.
  const raiseWord = t(Number(state.currentBet) > 0 || state.chipViewHidden ? "action.raiseTo" : "action.bet");
  el.raiseLabel.textContent = raiseWord;
  if (raiseTurn !== state.turnId) {
    raiseTurn = state.turnId;
    raiseScale.reset();
  }
  const blind = Boolean(state.chipViewHidden);
  const labels = blind ? BLIND_RAISES.map(String) : ["min", "halfPot", "pot", "max"].map((name) => t(`action.${name}`));
  if (canRaise) {
    const pot = Number(state.pot || 0), bet = Number(state.currentBet || 0);
    raiseScale.open({
      amounts: blind ? BLIND_RAISES : [state.minRaise, bet + Math.max(1, Math.round(pot / 2)), bet + pot, state.maxBet].map(Number),
      labels,
      unit: RAISE_UNIT,
      describe: (amount) => `${raiseWord} ${amount}`,
    });
    el.raiseValue.textContent = String(raiseScale.amount);
  } else {
    raiseScale.close(labels);
    el.raiseValue.textContent = "";
  }

  const canAllIn = can("allin");
  setButton(el.btnAllIn, true, canAllIn);
  el.allInAmount.textContent = canAllIn ? allInTotal() : "";

  if (holds) setActionStatus(t("game.hold"), t("game.settling"));
  else if (isMyTurn) setActionStatus(t("game.yourTurn"), t("game.yourTurn"));
  else if (state.currentTurnPlayerId && state.currentTurnPlayerId !== state.playerId) {
    setActionStatus(t("game.oppTurn"), getOpponent()?.status === "disconnected" ? t("game.oppReconnect") : t("game.oppActing"));
  } else setActionStatus(t("game.hold"), state.handSettling ? t("game.settling") : "");
}

function updateActionCountdown() {
  if (state.actionCountdownRaf) cancelAnimationFrame(state.actionCountdownRaf);
  state.actionCountdownRaf = 0;
  const setUrgent = (urgent) => {
    el.actionCountdown.classList.toggle("urgent", urgent);
    el.game.classList.toggle("is-urgent", urgent);
    el.worldTable.classList.toggle("is-urgent", urgent);
  };
  if (state.presentationBarrier || !state.actionDeadline || !ACTIVE_PHASES.has(state.phase)) {
    el.actionCountdownValue.textContent = "";
    [el.selfAvatar, el.opponentAvatar].forEach((avatar) => avatar.style.setProperty("--ring", "0"));
    setUrgent(false);
    return;
  }
  const avatar = state.currentTurnPlayerId === state.playerId ? el.selfAvatar : el.opponentAvatar;
  const tick = () => {
    const remaining = Math.max(0, state.actionDeadline - Date.now());
    const seconds = String(Math.ceil(remaining / 1000));
    if (el.actionCountdownValue.textContent !== seconds) el.actionCountdownValue.textContent = seconds;
    avatar.style.setProperty("--ring", Math.min(1, remaining / 30000).toFixed(3));
    setUrgent(remaining <= 7000);
    if (remaining > 0 && ACTIVE_PHASES.has(state.phase)) {
      state.actionCountdownRaf = requestAnimationFrame(tick);
    }
  };
  tick();
}

function animatePot(value) {
  if (state.chipViewHidden) {
    rollNumber(el.pot, null);
    el.potCore.setAttribute("aria-label", t("a11y.potHidden"));
    return;
  }
  const next = Math.max(0, Number(value || 0));
  rollNumber(el.pot, next);
  el.potCore.setAttribute("aria-label", t("a11y.potValue", { amount: next }));
}

function renderMode() {
  const overdrive = state.gameMode === GAME_MODE.OVERDRIVE;
  const names = [modeInfo(state.gameMode).name, state.skillMode === "abyss" ? t("lobby.overlimitSkills") : t("lobby.noSkills")];
  el.gameModeBadge.textContent = listJoin(names);
  el.waitModeName.textContent = listJoin(names);
  document.body.classList.toggle("overdrive", overdrive);
  el.board.classList.toggle("overdrive", overdrive);
}

/** With skills on, a seat is ready once its loadout is confirmed; the seat itself says so and lights up. */
function renderWaitSeatState(slot, label, player, emptyKey) {
  const skills = state.skillMode === "abyss";
  const built = Boolean(player?.isReady && skills && player.skills?.loadoutConfirmed);
  const key = !player ? emptyKey
    : !player.isReady ? "wait.notReady"
    : !skills ? "wait.ready"
    : built ? "wait.built" : "wait.building";
  const text = t(key);
  if (label.textContent !== text) label.textContent = text;
  label.classList.toggle("muted", !player?.isReady || (skills && !built));
  slot.classList.toggle("is-built", built);
}

function renderWaitingRoom() {
  const host = state.players[0];
  const guest = state.players[1];
  el.waitRoomId.textContent = state.roomId || "——";
  el.waitHostName.textContent = displayPlayerName(host, t("wait.waitingSync"));
  renderWaitSeatState(el.waitHostSlot, el.waitHostState, host, "wait.checking");
  el.waitGuestName.textContent = displayPlayerName(guest, t("wait.waitingJoin"));
  renderWaitSeatState(el.waitGuestSlot, el.waitGuestState, guest, "wait.vacant");
  el.waitGuestSlot.classList.toggle("is-open", !guest);
  fillAvatar(el.waitHostInitial, host, "·");
  fillAvatar(el.waitGuestInitial, guest, "+");
  if (el.waitPasswordStatus) {
    el.waitPasswordStatus.textContent = state.hasPassword ? t("wait.pwdOn") : t("wait.pwdOff");
  }
  // The host may be watching; then neither player is.
  const isHost = Boolean(state.playerId && (state.hostId || host?.playerId) === state.playerId);
  window.OverlimitMultiTable?.renderDuelGallery(el.waitGallery, ["waiting", "drafting"].includes(state.phase || "waiting") && !state.handNo ? state.gallery : null, isHost);
  window.OverlimitGallery?.renderChip(el.gameWatchers, state.gallery);
  state.isHost = isHost;
  if (el.waitPasswordPanel) {
    const canSetPassword =
      !state.matchSource &&
      isHost &&
      ["waiting", "drafting"].includes(state.phase || "waiting");
    el.waitPasswordPanel.classList.toggle("hidden", !canSetPassword);
  }
  const canInviteAi = state.aiModels.length > 0 && isHost && !guest && !state.matchSource
    && state.phase === "waiting" && !state.handNo;
  el.waitAiInvite.classList.toggle("hidden", !canInviteAi);
  if (canInviteAi && el.waitAiModels.childElementCount !== state.aiModels.length) {
    el.waitAiModels.replaceChildren(...state.aiModels.map((model) => guestButton(...modelName(model), () => {
      if (canSendRealtime()) socket.emit("room:invite_ai", { model: model.id });
    })));
  }
}

/** "Kimi K3.1 Pro" as its two lines: the family, then the version. */
function modelName({ name, short }) {
  return short && name.startsWith(short) ? [short, name.slice(short.length).trim()] : [name, ""];
}

/** A guest that can be asked to the table, in both waiting rooms. */
function guestButton(title, detail, invite) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "guest-button";
  const strong = document.createElement("strong");
  strong.textContent = title;
  const small = document.createElement("small");
  small.textContent = detail;
  button.append(strong, " ", small);
  button.addEventListener("click", invite);
  return button;
}

function renderFairness() {
  const commitment = state.activeCommitment;
  const verifiedCount = [...state.fairnessChecks.values()].filter(
    (result) => result === "verified"
  ).length;
  const totalCount = state.commitments.size;
  el.commitmentShort.textContent = commitment?.commitment
    ? commitment.commitment.slice(0, 8).toUpperCase()
    : t("fairness.pendingShort");
  el.fairnessHandId.textContent = commitment?.handId ? "HAND " + commitment.handId.slice(0, 12) : "HAND —";
  const labels = {
    pending: t("fairness.pending"),
    locked: t("fairness.locked"),
    verified: t("fairness.passCount", { verified: verifiedCount, total: totalCount }),
    failed: t("fairness.failCount", { verified: verifiedCount, total: totalCount }),
  };
  el.fairnessResult.textContent = labels[state.fairnessStatus] || labels.pending;
  const summary =
    state.fairnessStatus === "verified"
      ? t("fairness.pass")
      : state.fairnessStatus === "failed"
        ? t("fairness.failShort")
        : commitment
          ? t("fairness.lockedShort")
          : t("fairness.waitLock");
  el.fairnessSummary.textContent = summary;
  el.fairnessSummary.title = labels[state.fairnessStatus] || labels.pending;
  el.fairnessSummary.dataset.status = state.fairnessStatus;
  el.fairnessSummary.classList.toggle("verified", state.fairnessStatus === "verified");
  el.fairnessSummary.classList.toggle("failed", state.fairnessStatus === "failed");
}

function refreshFairnessStatus() {
  const results = [...state.fairnessChecks.values()];
  if (results.includes("failed")) {
    state.fairnessStatus = "failed";
  } else if (state.commitments.size > 0 && results.length === state.commitments.size) {
    state.fairnessStatus = "verified";
  } else if (state.commitments.size > 0) {
    state.fairnessStatus = "locked";
  } else {
    state.fairnessStatus = "pending";
  }
}

function recordFairnessCheck(handId, result) {
  if (handId) state.fairnessChecks.set(handId, result);
  refreshFairnessStatus();
  renderFairness();
}

function renderState() {
  renderMode();
  renderWaitingRoom();
  renderPlayers();
  renderCards();
  renderActions();
  renderFairness();
  el.phaseText.textContent = phaseLabel(state.phase) || String(state.phase || "").toUpperCase();
  el.board.classList.toggle("river", state.phase === "river");
  document.body.classList.toggle("river-phase", state.phase === "river");
  el.currentBet.textContent = String(state.currentBet || 0);
  el.gameRoomId.textContent = state.roomId || "——";
  el.selfHandType.textContent = displayHandHint(state.handHint);
  animatePot(state.pot);
  updateActionCountdown();
}

function connectionStatusCopy(connected) {
  if (connected) return t("connection.ok");
  const key = connectionStatusKey && connectionStatusKey !== "connection.ok"
    ? connectionStatusKey
    : "connection.cut";
  return t(key);
}

function connectionBannerCopy(connected) {
  if (connected) return t("connection.restored");
  const key = connectionStatusKey && connectionStatusKey !== "connection.ok"
    ? connectionStatusKey
    : "connection.lost";
  return t(key);
}

function setConnectionUI(connected, _message, options = {}) {
  const relocalize = Boolean(options.relocalize);
  if (!relocalize) {
    if (connectionBannerTimer) clearTimeout(connectionBannerTimer);
    connectionBannerTimer = 0;
    if (options.messageKey) connectionStatusKey = options.messageKey;
    else if (connected) connectionStatusKey = "connection.ok";
    else connectionStatusKey = "connection.lost";
  }
  const text = connectionStatusCopy(connected);
  [el.lobbyConnection, el.waitConnection, el.gameConnection].forEach((node) => {
    if (!node) return;
    node.innerHTML = "";
    const dot = document.createElement("i");
    dot.className = "status-dot " + (connected ? "online" : "");
    if (node === el.gameConnection) {
      node.append(dot);
      node.title = text;
      node.setAttribute("aria-label", text);
    } else {
      node.append(dot, document.createTextNode(text));
    }
    node.classList.toggle("offline", !connected);
  });
  if (el.connectionBannerText) el.connectionBannerText.textContent = connectionBannerCopy(connected);
  // The queue dialog covers the banner, so it says so itself.
  if (el.matchQueueHint) el.matchQueueHint.textContent = t(connected ? "modal.matchHint" : "modal.matchHintOffline");
  if (relocalize) return;
  if (connected) {
    const wasLost = el.connectionBanner.classList.contains("offline");
    el.connectionBanner.classList.remove("offline");
    el.connectionBanner.classList.toggle("hidden", !wasLost);
    if (wasLost) connectionBannerTimer = setTimeout(() => {
      el.connectionBanner.classList.add("hidden");
      connectionBannerTimer = 0;
    }, 1100);
  } else {
    el.connectionBanner.classList.add("offline");
    el.connectionBanner.classList.remove("hidden");
  }
  Object.keys(state.uiPending).forEach((key) => refreshPendingUi(key));
  if (state.gameOver && state.rematchDeadlineAt) {
    el.btnRematchYes.disabled = !connected || state.rematchAcceptedIds.has(state.playerId);
    el.btnRematchNo.disabled = !connected;
  }
  renderActions();
  renderSkillHud();
}

function logAction(message) {
  el.actionLog.textContent = message || "";
}

function animateChipFlow(fromElement, toElement, count = 4) {
  if (state.settings.animation === "low") return;
  const fromRect = fromElement?.getBoundingClientRect();
  const toRect = toElement?.getBoundingClientRect();
  if (!fromRect || !toRect) return;
  for (let index = 0; index < count; index += 1) {
    const chip = document.createElement("span");
    chip.className = "chip-fx";
    const fromX = fromRect.left + fromRect.width * (0.35 + Math.random() * 0.3);
    const fromY = fromRect.top + fromRect.height * (0.35 + Math.random() * 0.3);
    const toX = toRect.left + toRect.width / 2;
    const toY = toRect.top + toRect.height / 2;
    chip.style.left = String(fromX) + "px";
    chip.style.top = String(fromY) + "px";
    el.chipFx.appendChild(chip);
    chip.animate(
      [
        { transform: "translate(0, 0) scale(1)", opacity: 1 },
        {
          transform:
            "translate(" + String(toX - fromX) + "px, " + String(toY - fromY) + "px) scale(.55)",
          opacity: 0.08,
        },
      ],
      { duration: 520, delay: index * 45, easing: "cubic-bezier(.2,.75,.25,1)" }
    );
    setTimeout(() => chip.remove(), 800);
  }
}

function flyChip(actorId) {
  const source = actorId === state.playerId ? el.selfArea : el.opponentArea;
  animateChipFlow(source, el.potCore, 4);
}

function awardPot(winnerId) {
  const target = winnerId === state.playerId ? el.selfArea : el.opponentArea;
  animateChipFlow(el.potCore, target, 7);
}

function pulseBoard(className, duration) {
  const previousTimer = boardPulseTimers.get(className);
  if (previousTimer) clearTimeout(previousTimer);
  const nodes = [el.board, el.worldTable];
  nodes.forEach((node) => node.classList.remove(className));
  void el.board.offsetWidth;
  nodes.forEach((node) => node.classList.add(className));
  const timer = setTimeout(() => {
    nodes.forEach((node) => node.classList.remove(className));
    boardPulseTimers.delete(className);
  }, duration || 700);
  boardPulseTimers.set(className, timer);
}

function playFxHaptics(pattern) {
  const canQueryViewport = typeof window.matchMedia === "function";
  const isTouchDevice =
    Number(navigator.maxTouchPoints || 0) > 0 ||
    (canQueryViewport &&
      (window.matchMedia("(pointer: coarse)").matches ||
        window.matchMedia("(max-width: 640px)").matches));
  if (
    !isTouchDevice ||
    (state.settings.animation === "low") ||
    document.visibilityState !== "visible" ||
    typeof navigator.vibrate !== "function"
  ) {
    return;
  }
  try {
    navigator.vibrate(pattern);
  } catch (_error) {
    // Unsupported or restricted vibration APIs should not interrupt the game.
  }
}

function playAllInHaptics() {
  playFxHaptics(ALL_IN_VIBRATION_PATTERN);
}

/** The server shows everyone the style of whoever went all in, so it has to know ours. */
function tellAllInStyle() {
  if (socket.connected) socket.emit("all_in_style", { style: state.settings.allInStyle });
}

/** The newer styles are drawn on the WebGL stage (allin-fx.js); false leaves it to allin-fx.css. */
function playAllInScene(style, preview) {
  const scene = window.OverlimitAllInFx?.SCENES[style];
  const stage = scene && state.settings.animation === "high" ? getSkillFxStage() : null;
  if (!stage) return false;
  // Compiling now would eat the show; the still version covers for it until the driver is done.
  prepareAllInFx(style);
  if (!stage.ready(window.OverlimitAllInFx.programs(style)) || !stage.attach(el.flash)) return false;
  try {
    allInRun = stage.play(scene, { mayShake: !preview }, { duration: ALL_IN_EFFECT_MS });
  } catch (_error) {
    allInRun = null;
  }
  if (!allInRun) stage.attach(el.skillEffectLayer);
  return Boolean(allInRun);
}

function stopAllInEffect() {
  if (allInEffectTimer) clearTimeout(allInEffectTimer);
  allInEffectTimer = 0;
  allInEffectEndsAt = 0;
  if (allInRun) {
    skillFxStage.stop(allInRun);
    skillFxStage.attach(el.skillEffectLayer);
    allInRun = null;
  }
  el.flash.classList.add("hidden");
  el.flash.classList.remove("is-preview", "is-stage");
  document.body.classList.remove("shake");
}

/** Plays the all-in show in the given style, or in this player's own when there is none such. */
function playAllInEffect(style, { preview = false } = {}) {
  if (preview && allInEffectEndsAt > Date.now()) return;
  if (!preview) getSkillFxManager()?.pause(ALL_IN_EFFECT_MS, { clear: true });
  stopAllInEffect();
  const shown = ALL_IN_STYLES.includes(style) ? style : state.settings.allInStyle;
  el.flash.dataset.allinStyle = shown;
  document.documentElement.dataset.allinStyle = shown;
  el.flash.classList.toggle("is-preview", preview);
  void el.flash.offsetWidth;
  el.flash.classList.remove("hidden");
  if (!preview) {
    allInEffectEndsAt = Date.now() + ALL_IN_EFFECT_MS;
    musicHoldUntil = allInEffectEndsAt + 1500;
  }
  const onStage = playAllInScene(shown, preview);
  el.flash.classList.toggle("is-stage", onStage);
  // Scenes on the stage shake the table themselves, in time with their own blows.
  if (!preview && !onStage && allowFxShake()) {
    void document.body.offsetWidth;
    document.body.classList.add("shake");
  }
  if (!preview) {
    pulseBoard("allin-overload", ALL_IN_BOARD_PULSE_MS);
    wakeTable(ALL_IN_BOARD_PULSE_MS);
  }
  allInEffectTimer = setTimeout(() => {
    stopAllInEffect();
    if (!preview) updateAmbientAudio();
  }, ALL_IN_EFFECT_MS);
  if (!preview) playAllInHaptics();
  playTone("allin");
}

function playEndgameSfx(kind, { execution = false } = {}) {
  endgameSound = playSkillFxSound(kind, {
    event: { skillId: kind === "kill" ? "ENDGAME_KILL" : "ENDGAME_DECLARE", data: { execution } },
    run: endgameRun,
  });
}

function allowFxShake() {
  return (
    state.settings.animation === "high" &&
    window.matchMedia("(min-width: 641px)").matches
  );
}

function isLiveSkillFxEvent(payload) {
  if (!payload || payload.restored || payload.replay) return false;
  const at = Number(payload.at);
  if (Number.isFinite(at) && at > 0 && Date.now() - at > SKILL_FX_STALE_MS) return false;
  return true;
}

function isPublicSkillAnnounce(payload) {
  if (!payload?.skillId || payload.skillId === "ENDGAME") return false;
  const visibility = String(payload.visibility || "").toUpperCase();
  if (visibility === "SECRET") return false;
  if (["PUBLIC", "RESULT"].includes(visibility)) return true;
  if (isGenericSecretSummary(payload.publicSummary)) return false;
  const summary = String(payload.publicSummary || "");
  if (!summary || summary.includes("隐秘") || summary.includes("秘密")) return false;
  return true;
}

function skillFxCasterLabel(casterId) {
  if (casterId === state.playerId) return t("fx.you");
  return displayPlayerName(getOpponent(), t("fx.opponent"));
}

function skillFxTierForPayload(payload, { publicEvent = false, resultOnly = false } = {}) {
  const id = String(payload?.skillId || "").toUpperCase();
  if (id === "DEFENSE" && resultOnly) return "FX3";
  if (id === "COUNTER" && !publicEvent) return "FX1";
  if (id === "PROBE" && !resultOnly) return "FX2";
  if (id === "DESPERATION") return resultOnly ? "FX3" : "FX2";
  if (id === "RETREAT" && !resultOnly) return "FX2";
  if (id === "LOAN" && String(payload?.publicData?.mode || "").toLowerCase() === "chip") return "FX3";
  return undefined;
}

// The WebGL stage draws every scene. It is created on first use, and stays unused
// at low quality or on machines without a usable GPU.
function getSkillFxStage() {
  if (!skillFxStage && window.OverlimitSkillFxEngine && el.skillEffectLayer) {
    skillFxStage = new window.OverlimitSkillFxEngine.FxStage({
      host: el.skillEffectLayer,
      board: () => (allowFxShake() ? el.stage : null),
    });
  }
  return skillFxStage;
}

function getSkillFxManager() {
  if (skillFxManager || !window.OverlimitSkillFx?.createSkillFxManager || !el.skillEffectLayer) {
    return skillFxManager;
  }
  skillFxManager = window.OverlimitSkillFx.createSkillFxManager({
    effectLayer: el.skillEffectLayer,
    stage: getSkillFxStage(),
    getAnchor: skillFxAnchor,
    getSettings: () => ({
      quality: state.settings.animation,
    }),
    getAnchors: () => ({
      board: el.board,
      tableCenter: el.skillFxStageAnchor || el.tableCenter || el.community || el.board,
      self: el.selfArea,
      opponent: el.opponentArea,
      selfEnergy: el.selfEnergy?.closest(".skill-energy-row") || el.selfArea,
      opponentEnergy: el.opponentEnergy?.closest(".skill-energy-row") || el.opponentArea,
      selfCards: el.selfCards,
      opponentCards: el.opponentCards,
      community: el.community,
      river: el.community?.querySelector('[data-board-index="4"]') || el.community,
      pot: el.potCore,
      deck: el.deckFxAnchor || el.deckStack,
      settlement: el.settleBoard || el.handSettleModal,
      target: el.community,
    }),
    playSound: (kind, job) => playSkillFxSound(kind, job),
    playHaptics: (pattern) => playFxHaptics(pattern),
    // Called once as an effect begins.
    announce: (text) => {
      if (el.skillFxLive) el.skillFxLive.textContent = text;
      if (text) wakeTable();
    },
  });
  return skillFxManager;
}

// Shaders and lettering are prepared while the table is idle, so the first skill
// of a match does not pay for them.
let skillFxPrepared = false;
function prepareSkillFx(multiTable = false) {
  if (skillFxPrepared || (state.skillMode !== "abyss" && !multiTable) || state.settings.animation !== "high") return;
  const stage = getSkillFxStage();
  if (!stage) return;
  skillFxPrepared = true;
  const later = window.requestIdleCallback
    ? (task) => window.requestIdleCallback(task, { timeout: 2500 })
    : (task) => setTimeout(task, 60);
  document.fonts?.load?.('900 48px "Smiley Sans"', "终局斩杀绝密").catch(() => {});
  document.fonts?.load?.('900 48px "Saira Semi Condensed"', "×234+50½").catch(() => {});
  // The first cue would otherwise pay for the noise beds and rooms.
  later(() => window.OverlimitSkillFxAudio?.prepare?.(Number(state.settings.sfx) > 0 ? ensureAudioContext() : null));
  const keys = window.OverlimitSkillFxArt?.PROGRAMS?.slice() || [];
  const step = () => {
    if (!keys.length) return;
    stage.prewarm(keys.splice(0, 4));
    later(step);
  };
  later(step);
}

// Anybody at the table may have picked one of the drawn all-in shows, so all of them are
// compiled while the table is idle, one at a time. They need no skills to be in play.
let allInFxPrepared = false;
function prepareAllInFx(first = state.settings.allInStyle) {
  const show = window.OverlimitAllInFx;
  if (allInFxPrepared || !show || state.settings.animation !== "high") return;
  const stage = getSkillFxStage();
  if (!stage) return;
  allInFxPrepared = true;
  show.FONTS.forEach((font) => document.fonts?.load?.(font, "ALL IN").catch(() => {}));
  const later = window.requestIdleCallback
    ? (task) => window.requestIdleCallback(task, { timeout: 4000 })
    : (task) => setTimeout(task, 200);
  const styles = Object.keys(show.SCENES).sort((a, b) => (b === first) - (a === first));
  const keys = [...new Set(styles.flatMap(show.programs))];
  const step = () => {
    if (!keys.length) return;
    stage.prewarm(keys.splice(0, 1));
    later(step);
  };
  later(step);
}

// Every page element a skill scene may touch, by name. Scenes look anchors up
// again on each frame, so a re-rendered card or number is always the live one.
function skillFxAnchor(name) {
  const [head, arg = ""] = String(name || "").split(":");
  const nth = (row, index) => row?.children?.[Number(index)] || null;
  const shown = (node) => (node && node.getClientRects().length ? node : null);
  switch (head) {
    case "table": return el.board;
    case "center": return el.skillFxStageAnchor || el.tableCenter;
    case "community": return el.community;
    case "board": return nth(el.community, arg);
    case "pot": return el.potCore;
    case "potValue": return el.pot;
    case "deck": return el.deckFxAnchor || el.deckStack;
    case "self": return el.selfArea;
    case "opponent": return el.opponentArea;
    case "selfPlate": case "selfNote": case "opponentPlate": case "opponentNote": {
      const [, side, spot] = /^(self|opponent)(Plate|Note)$/.exec(head);
      return (side === "self" ? el.selfArea : el.opponentArea)?.querySelector(`[data-fx-spot="${spot.toLowerCase()}"]`);
    }
    case "selfPanel": return el.selfArea?.querySelector(".player-console") || el.selfArea;
    case "opponentPanel": return el.opponentArea?.querySelector(".player-console") || el.opponentArea;
    case "selfCards": return el.selfCards;
    case "opponentCards": return el.opponentCards;
    case "selfCard": return nth(el.selfCards, arg);
    case "opponentCard": return nth(el.opponentCards, arg);
    case "selfChips": return el.selfChips;
    case "opponentChips": return el.opponentChips;
    case "selfBet": return el.selfBet;
    case "opponentBet": return el.opponentBet;
    case "selfEnergy": return shown(el.selfEnergy?.closest(".skill-energy-meter")) || el.selfArea;
    case "opponentEnergy": return shown(el.btnOpponentEnergy) || el.opponentArea?.querySelector(".player-console") || el.opponentArea;
    case "selfSkills": return shown(el.skillBar) || el.ownSkillArsenal;
    case "opponentSkills": return shown(el.opponentArea?.querySelector(".opponent-intel-cluster")) || el.opponentArea;
    case "skill": return shown(document.querySelector(`#skill-bar [data-skill-use-id="${arg}"]`)) || el.skillBar;
    case "fold": return shown(document.querySelector('.primary-actions [data-action="fold"]'));
    case "callAmount": return shown(byId("call-amount"));
    case "dock": return document.querySelector(".action-dock");
    case "turn": return document.querySelector(".board-turn-clock");
    case "settlePanel": return shown(el.handSettleModal?.querySelector(".modal-panel"));
    case "settleHeader": return shown(el.handSettleModal?.querySelector(".settle-header"));
    case "settleBoard": return shown(el.settleBoard);
    case "settleLedger": return shown(el.settleChipLedger);
    case "settleTotal": return shown(el.settleChipTotal);
    case "settleStep": return shown(nth(el.settleChipSteps, arg));
    case "settleSelf": return shown(el.settleSelfCards?.closest(".settle-hand"));
    case "settleOpponent": return shown(el.settleOppCards?.closest(".settle-hand"));
    case "settleOpponentEnergy": return shown(el.settleOppEnergy);
    case "settleCard": return shown(document.querySelector(`#settle-board [data-card-code="${arg}"]`));
    default: return null;
  }
}

function clearSkillFxQueue() {
  dropHeldSkillFx();
  state.cardsHandId = "";
  getSkillFxManager()?.clear();
}

function rememberSkillFxRequest(requestId, skillId, target) {
  const meta = {
    requestId,
    skillId: String(skillId || "").toUpperCase(),
    target: target && typeof target === "object" ? { ...target } : {},
    phase: state.phase,
    at: Date.now(),
  };
  skillFxRequestMeta.set(requestId, meta);
  latestSkillFxMetaBySkill.set(meta.skillId, meta);
  const cutoff = Date.now() - 15000;
  skillFxRequestMeta.forEach((entry, key) => {
    if (entry.at < cutoff) skillFxRequestMeta.delete(key);
  });
  latestSkillFxMetaBySkill.forEach((entry, key) => {
    if (entry.at < cutoff) latestSkillFxMetaBySkill.delete(key);
  });
  return meta;
}

function skillFxMetaFor(payload) {
  return skillFxRequestMeta.get(payload?.requestId)
    || latestSkillFxMetaBySkill.get(String(payload?.skillId || "").toUpperCase())
    || null;
}

function skillFxBoardTarget(index) {
  const boardIndex = Number(index);
  if (!Number.isInteger(boardIndex) || boardIndex < 0 || boardIndex > 4) return null;
  return el.community?.querySelector(`[data-board-index="${boardIndex}"]`) || null;
}

function resolveSkillFxElements(skillId, meta, payload = {}) {
  const id = String(skillId || "").toUpperCase();
  const target = meta?.target || {};
  const zone = String(target.zone || target.mode || payload.publicData?.mode || "").toLowerCase();
  const casterIsSelf = payload.casterId === state.playerId || !payload.casterId;
  const casterArea = casterIsSelf ? el.selfArea : el.opponentArea;
  const casterCards = casterIsSelf ? el.selfCards : el.opponentCards;
  const casterEnergy = casterIsSelf
    ? (el.selfEnergy?.closest(".skill-energy-row") || el.selfArea)
    : (el.opponentEnergy?.parentElement || el.opponentArea);
  const opposingArea = casterIsSelf ? el.opponentArea : el.selfArea;
  const opposingCards = casterIsSelf ? el.opponentCards : el.selfCards;
  const boardField = el.community || el.board;
  const opponentConsole = el.opponentArea?.querySelector(".player-console") || el.opponentArea;
  let targetElement = null;
  let secondaryTargetElement = null;
  if (id === "DESTINY") targetElement = skillFxBoardTarget(4);
  if (["INTEL_ONE", "NULLIFICATION"].includes(id)) {
    const index = target.boardIndex ?? target.index ?? payload.boardIndex;
    targetElement = zone === "opponent" || zone === "hole"
      ? el.opponentCards
      : skillFxBoardTarget(index);
  }
  if (id === "CHEAT") {
    if (["community", "future"].includes(zone)) targetElement = skillFxBoardTarget(target.index) || boardField;
    else if (zone === "opponent" && casterIsSelf) {
      targetElement = opposingCards?.children?.[Number(target.index)] || opposingCards;
    } else if (["next", "deck_random"].includes(zone) && casterIsSelf) {
      targetElement = el.deckFxAnchor || el.deckStack || boardField;
    } else {
      // A viewer without the caster's authorized private target metadata only
      // receives a neutral table destination. Never resolve hidden card detail.
      targetElement = casterIsSelf ? casterCards : boardField;
    }
  }
  if (["FORTUNE", "RESTART"].includes(id)) targetElement = casterCards;
  if (["DEEP_BREATH", "RECYCLE"].includes(id)) targetElement = casterEnergy;
  if (["DEFENSE", "COUNTER", "ALERT"].includes(id)) targetElement = casterArea;
  if (id === "TOP_SECRET") targetElement = casterCards || casterArea;
  // Only the public board is marked: what was sensed is in the sentence, not the place.
  if (id === "PERCEPTION") targetElement = boardField;
  if (id === "INTEL_ONE" && !targetElement) targetElement = opposingCards || opposingArea;
  if (id === "CLAIRVOYANCE") targetElement = opposingArea;
  if (id === "PROBE") targetElement = opposingArea;
  if (id === "STEAL") targetElement = casterArea;
  if (id === "LOAN") targetElement = zone === "energy" ? casterEnergy : casterArea;
  if (id === "BLOOD_BATTLE") targetElement = el.potCore;
  if (id === "RETREAT") targetElement = casterArea;
  if (id === "INTIMIDATION") targetElement = opposingArea;
  if (id === "FAIRNESS") {
    targetElement = el.ownSkillArsenal || el.selfArea;
    secondaryTargetElement = opponentConsole;
  }
  if (["DEAD_END", "DISGUISE"].includes(id)) targetElement = el.board;
  if (id === "DESPERATION") targetElement = casterArea;
  return {
    targetElement,
    secondaryTargetElement,
    variant: payload.publicData?.mode || target.mode || target.zone || "default",
    targetKey: [zone, target.boardIndex ?? target.index ?? target.ownIndex ?? ""].join(":"),
  };
}

const cardCodes = (cards) => (Array.isArray(cards) ? cards : []).map((card) => card?.code || null);

// Raw codes such as "SA" read as noise on the plate; show them as ♠A.
function readableCardCodes(text) {
  const suits = { S: "♠", H: "♥", C: "♣", D: "♦" };
  return String(text || "").replace(/\b([SHCD])([2-9TJQKA])\b/g, (_all, suit, rank) => suits[suit] + (rank === "T" ? "10" : rank));
}

// The plate already carries the skill's name, so a sentence that opens with it drops it.
function withoutSkillName(text, skillId) {
  const name = skillCopy(skillId, "name");
  const rest = name && text.startsWith(name) ? /^\s*[·：:]\s*(.+)$/.exec(text.slice(name.length)) : null;
  return rest ? rest[1] : text;
}

// The sentence under the skill name: what just changed, in the player's language.
function skillFxPlateText(payload, { message = "", refund = 0 } = {}) {
  const id = String(payload?.skillId || "").toUpperCase();
  const status = String(payload?.status || "SUCCESS").toUpperCase();
  const own = payload?.casterId === state.playerId || !payload?.casterId;
  const detail = withoutSkillName(readableCardCodes(message), id);
  if (status === "FAILED") return detail || t("fx.plate.failed");
  if (id === "DEEP_BREATH") return refund > 0 ? t("fx.plate.energyBack", { amount: refund }) : t("fx.plate.deepBreath");
  if (id === "COUNTER") {
    if (status !== "TRIGGERED") return t("fx.plate.counterArmed");
    return own ? t("fx.plate.counterHit") : t("fx.plate.counterHitFoe");
  }
  if (id === "RETREAT") return status === "REVEALED" ? t("fx.plate.retreatBack") : t("fx.plate.retreat");
  if (id === "DISGUISE") return own ? t("fx.plate.disguiseOwn") : t("fx.plate.disguiseFoe");
  if (id === "LOAN" && payload?.publicData?.mode === "chip") {
    if (payload.publicData.take == null) return t("fx.plate.loanHidden");
    if (!own) return t("fx.plate.loanFoe", { amount: payload.publicData.take });
    const debt = latestChipDebt();
    return debt
      ? t("fx.plate.loanOwed", { amount: payload.publicData.take, debt })
      : t("fx.plate.loan", { amount: payload.publicData.take });
  }
  // Where "you" and "the opponent" matter, the other side reads its own sentence.
  const plain = {
    RECYCLE: ["recycle", "recycleFoe"], DESPERATION: ["desperation", "desperationFoe"], DEAD_END: ["deadEnd", "deadEndFoe"], STEAL: ["steal", "stealFoe"],
    INTIMIDATION: ["intimidation"], BLOOD_BATTLE: ["blood"], DEFENSE: ["defense"], FAIRNESS: ["fairness"],
    RESTART: ["restart"], PROBE: ["probe"], TOP_SECRET: ["topSecret"], ALERT: ["alert"],
  }[id];
  if (plain) return t("fx.plate." + (own ? plain[0] : plain[1] || plain[0]));
  if (id === "CHEAT" && !message) return t("fx.plate.cheatBoard");
  return detail || t("fx.plate.resolved");
}

function latestChipDebt() {
  const debts = (state.skillSelf?.loan?.tranches || []).filter((debt) => debt.kind === "chip");
  return Number(debts[debts.length - 1]?.amount) || 0;
}

// What the table looked like when the event arrived. The packets that follow in
// the same tick overwrite it before the scene gets to show the change.
function skillFxSnapshot() {
  const seat = (player) => (player && !state.chipViewHidden && Number.isFinite(Number(player.chips)) ? Number(player.chips) : null);
  return {
    own: cardCodes(state.myCards),
    board: cardCodes(state.communityCards),
    self: seat(getMe()),
    opponent: seat(getOpponent()),
    hidden: Boolean(state.chipViewHidden),
  };
}

// Facts a scene may draw. Everything here was sent to this viewer; a public event
// never borrows the caster's private target.
function skillFxSceneData(payload, meta, before) {
  const id = String(payload?.skillId || "").toUpperCase();
  const mine = payload?.casterId === state.playerId || !payload?.casterId;
  const target = mine ? meta?.target || {} : {};
  const zone = String(payload?.zone || target.zone || target.mode || "").toLowerCase();
  const seats = mine ? ["self", "opponent"] : ["opponent", "self"];
  const now = skillFxSnapshot();
  switch (id) {
    case "DEEP_BREATH": return { amount: Math.max(0, Number(payload.amount) || 0) };
    case "TOP_SECRET": return { stamp: t("fx.plate.topSecretStamp") };
    case "COUNTER": return { victimSkill: mine || !meta?.skillId ? "" : skillCopy(meta.skillId, "name") };
    case "INTEL_ONE": return {
      zone: ["future", "board"].includes(zone) ? "future" : "opponent",
      boardIndex: Number(payload.boardIndex ?? target.boardIndex) || 0,
      card: payload.card?.code || null,
    };
    case "CLAIRVOYANCE": return {
      energy: payload.opponentEnergy ?? null,
      events: Array.isArray(payload.events) ? payload.events.length : 0,
    };
    case "NULLIFICATION": {
      if (zone === "hole") return { mode: "hole" };
      const boardIndex = Number(payload.boardIndex ?? target.boardIndex) || 0;
      return { mode: "board", boardIndex, card: state.communityCards[boardIndex]?.code || null };
    }
    case "DESTINY": return { card: String(target.cardCode || "").toUpperCase() || null };
    case "RESTART": return { from: cardCodes(payload.from), to: cardCodes(payload.to) };
    case "CHEAT": {
      if (!mine) {
        // The other side sees which public card changed, and nothing about the hand.
        const index = now.board.findIndex((code, i) => before?.board?.[i] && before.board[i] !== code);
        return { zone: "community", index: Math.max(0, index), boardBefore: before?.board, boardAfter: () => cardCodes(state.communityCards) };
      }
      return {
        ownIndex: Number(target.ownIndex) || 0, zone, index: Number(target.index) || 0,
        before: before?.own, after: () => cardCodes(state.myCards),
        boardBefore: before?.board, boardAfter: () => cardCodes(state.communityCards),
      };
    }
    case "FORTUNE": {
      if (payload.from && payload.to) return { node: "hole", from: cardCodes(payload.from), to: cardCodes(payload.to) };
      const swap = /([SHCD][2-9TJQKA])\s*→\s*([SHCD][2-9TJQKA])/.exec(String(payload.rawMessage || ""));
      return swap ? { node: "next", from: [swap[1]], to: [swap[2]], boardIndex: before?.board?.length || 0 } : { node: "resource" };
    }
    case "STEAL": {
      const [own, foe] = seats;
      const amount = before && now[foe] != null && before[foe] != null ? Math.max(0, before[foe] - now[foe]) : 0;
      return { amount, hidden: now.hidden, ownFrom: before?.[own], ownTo: now[own], foeFrom: before?.[foe], foeTo: now[foe], kill: now[foe] === 0 };
    }
    case "LOAN": {
      if (zone === "energy" || payload.publicData?.mode === "energy") {
        const [amount, repay] = (String(payload.rawMessage || "").match(/\d+/g) || []).map(Number);
        return { amount: amount || 0, repay: repay || 0 };
      }
      return {
        amount: payload.publicData?.take ?? 0, repay: mine ? latestChipDebt() : 0,
        hidden: payload.publicData?.take == null, from: before?.[seats[0]], to: now[seats[0]],
      };
    }
    default: return {};
  }
}

// One skill arrives as several packets of the same server tick: the resolution,
// the private detail, changed cards, new chip counts. A scene starts once it has
// what it draws. The timer only covers a packet that never comes.
const SKILL_FX_HOLD_MS = 160;
const heldSkillFx = new Map();

function holdSkillFx(key, until, play, info = {}) {
  const timer = setTimeout(() => {
    heldSkillFx.delete(key);
    play();
  }, SKILL_FX_HOLD_MS);
  heldSkillFx.set(key, { until, timer, play, ...info });
}

function takeHeldSkillFx(key) {
  const held = heldSkillFx.get(key);
  if (!held) return null;
  clearTimeout(held.timer);
  heldSkillFx.delete(key);
  return held;
}

function releaseHeldSkillFx(until) {
  [...heldSkillFx.entries()].filter(([, held]) => held.until === until).forEach(([key]) => takeHeldSkillFx(key)?.play());
}

function dropHeldSkillFx({ except = "" } = {}) {
  [...heldSkillFx.entries()].filter(([, held]) => held.until !== except).forEach(([key]) => takeHeldSkillFx(key));
}

const PRIVATE_DETAIL_SKILLS = new Set([
  "DEFENSE", "COUNTER", "INTEL_ONE", "CHEAT", "CLAIRVOYANCE", "NULLIFICATION", "DESTINY", "LOAN", "RETREAT", "RESTART", "PROBE",
]);
// These report to their owner on their own. Any other private result without a
// request belongs to a countered or aborted skill, which must not look resolved.
const UNPROMPTED_SKILLS = new Set(["FORTUNE", "PERCEPTION", "ALERT", "TOP_SECRET", "DEEP_BREATH"]);

function skillFxWaitsFor(payload, { publicEvent, isSelf }) {
  const id = String(payload.skillId || "").toUpperCase();
  const settled = ["TRIGGERED", "REVEALED", "RESULT"].includes(String(payload.status || "").toUpperCase());
  if (isSelf && payload.requestId && !settled && PRIVATE_DETAIL_SKILLS.has(id) && (!publicEvent || id === "CHEAT")) return "private";
  if (publicEvent && id === "CHEAT") return "board";
  if (id === "STEAL" || (id === "LOAN" && publicEvent)) return "state";
  return "";
}

function announceSkillResolved(payload) {
  if (!isLiveSkillFxEvent(payload) || !payload?.skillId || payload.skillId === "ENDGAME") return;
  if (!el.game?.classList.contains("active")) return;
  const publicEvent = isPublicSkillAnnounce(payload);
  const isSelf = payload.casterId === state.playerId;
  if (!publicEvent && !isSelf) return;
  if (publicEvent && ["PUBLIC", "RESULT"].includes(payload.visibility) &&
      ["SUCCESS", "REVEALED", "RESULT"].includes(payload.status) &&
      ["CHEAT", "NULLIFICATION", "DESTINY"].includes(payload.skillId)) {
    tableMusicPlayer.accent("arcana");
  }
  // Defense is revealed while standard settlement is still being calculated.
  // Its public VFX is played once from hand_result, anchored to the final chip
  // ledger, so the preliminary socket event cannot create a duplicate pulse.
  const resultOnly = ["REVEALED", "RESULT"].includes(String(payload.status || "").toUpperCase());
  if (payload.skillId === "DEFENSE" && publicEvent && resultOnly) return;
  const meta = skillFxMetaFor(payload);
  const before = skillFxSnapshot();
  const play = () => playResolvedSkillFx(payload, meta, before, { publicEvent, isSelf, resultOnly });
  const until = skillFxWaitsFor(payload, { publicEvent, isSelf });
  if (until) holdSkillFx(payload.requestId || [payload.skillId, payload.casterId, payload.at].join(":"), until, play, { payload, before });
  else play();
}

function playResolvedSkillFx(payload, meta, before, { publicEvent, isSelf, resultOnly }) {
  const id = String(payload.skillId).toUpperCase();
  const elements = resolveSkillFxElements(id, meta, payload);
  // Recycling belongs to the energy meter at the end of a hand and may not wait
  // behind, or cover, the table's own effects.
  const handEnd = id === "RECYCLE";
  // The other side's Blood Battle is already public by now, so this one makes it ×4.
  const dual = id === "BLOOD_BATTLE" && state.players.some((player) =>
    player.playerId !== payload.casterId && player.skills?.publicEffects?.includes("BLOOD_BATTLE"));
  getSkillFxManager()?.play({
    eventId: payload.eventId || null,
    requestId: payload.requestId || null,
    resultId: payload.resultId || null,
    handNo: state.handNo,
    skillId: payload.skillId,
    casterId: payload.casterId,
    viewerId: state.playerId,
    casterLabel: skillFxCasterLabel(payload.casterId),
    audience: isSelf ? "self" : "opponent",
    disclosure: publicEvent ? (resultOnly ? "result" : "public") : "self",
    status: payload.status || "SUCCESS",
    phase: state.phase,
    tier: skillFxTierForPayload(payload, { publicEvent, resultOnly }),
    resultOnly,
    revealIdentity: publicEvent && (!resultOnly || String(payload.visibility || "").toUpperCase() === "PUBLIC"),
    publicResultTitle: t("fx.plate.resultTitle"),
    publicResultLabel: t("fx.plate.resolved"),
    upgradeLabel: t("fx.plate.bloodDual"),
    effectLabel: dual ? t("fx.plate.bloodDual") : skillFxPlateText(payload),
    data: skillFxSceneData(payload, meta, before),
    lane: handEnd ? "hud" : undefined,
    context: handEnd ? "settlement" : undefined,
    at: payload.at,
    ...elements,
    ...(dual ? { variant: "dual" } : {}),
  });
}

// Returns true when an effect was accepted, so the caller can wait for it.
function announcePrivateSkillResult(payload, { afterEffect = null } = {}) {
  const id = String(payload?.skillId || "").toUpperCase();
  const held = payload?.requestId ? takeHeldSkillFx(payload.requestId) : null;
  if (!isLiveSkillFxEvent(payload) || !id || id === "ENDGAME") return false;
  if (!el.game?.classList.contains("active")) return false;
  if (!payload.requestId && !UNPROMPTED_SKILLS.has(id)) return false;
  // The private detail does not repeat the outcome; the resolution it belongs to does.
  const resolved = { ...payload, casterId: state.playerId, status: payload.status || held?.payload?.status || "SUCCESS" };
  const before = held?.before || skillFxSnapshot();
  const meta = skillFxMetaFor(resolved);
  const refund = id === "DEEP_BREATH" && String(resolved.status).toUpperCase() === "REFUNDED"
    ? Math.max(1, Number(payload.amount) || 0) : 0;
  const data = skillFxSceneData(resolved, meta, before);
  const coin = id === "FORTUNE" && data.node === "resource";
  const handEnd = refund > 0 || coin;
  const play = () => getSkillFxManager()?.play({
    eventId: payload.eventId || null,
    requestId: payload.requestId || null,
    resultId: payload.resultId || null,
    handNo: state.handNo,
    skillId: payload.skillId,
    casterId: state.playerId,
    viewerId: state.playerId,
    casterLabel: t("fx.you"),
    audience: "self",
    disclosure: "self",
    status: resolved.status,
    phase: state.phase,
    tier: skillFxTierForPayload(payload, { publicEvent: false, resultOnly: false }),
    revealIdentity: true,
    effectLabel: skillFxPlateText(resolved, { message: String(payload.message || "").trim(), refund }),
    data,
    ...resolveSkillFxElements(id, meta, resolved),
    ...skillFxVariant(id, resolved, meta, { refund, coin }),
    presentation: handEnd ? "result" : undefined,
    // One-spot effects run beside the table's own, on the seat they belong to.
    lane: handEnd || id === "ALERT" || id === "TOP_SECRET" ? "hud" : undefined,
    context: handEnd ? "settlement" : undefined,
    afterEffect,
    at: payload.at,
  }) || false;
  // A rewritten hand is announced before the new cards themselves; the lucky
  // public card is announced before it is dealt.
  const waits = data.node === "hole" && data.to.join() !== cardCodes(state.myCards).join() ? "cards" : data.node === "next" ? "board" : "";
  if (!waits) return play();
  holdSkillFx(payload.resultId || "fortune:" + payload.at, waits, play);
  return true;
}

function skillFxVariant(id, payload, meta, { refund = 0, coin = false } = {}) {
  if (refund) return { variant: "refund" };
  if (coin) return { variant: "resource" };
  if (id === "COUNTER" && String(payload.status || "").toUpperCase() !== "TRIGGERED") return { variant: "arm" };
  if (id === "RETREAT") return { variant: "arm" };
  if (id === "LOAN") return { variant: String(payload.publicData?.mode || meta?.target?.mode || "chip").toLowerCase() };
  return {};
}

function announceFreshPassiveSkillFx(entries) {
  if (!el.game?.classList.contains("active") || !Array.isArray(entries)) return;
  entries.filter((entry) => entry?.skillId === "DESPERATION").forEach((entry) => {
    // The hand number still belongs to the previous hand in the first of the two
    // packets that carry this entry, so its own timestamp is the identity.
    const key = [entry.skillId, entry.casterId, entry.at].join(":");
    if (seenPassiveSkillFxKeys.has(key) || !isLiveSkillFxEvent(entry)) return;
    seenPassiveSkillFxKeys.add(key);
    announceSkillResolved({ ...entry, status: entry.status || "TRIGGERED" });
  });
}

// Nullified community cards the table has been told about. The room snapshot also
// lists ones still locked in secret; those are nobody's effect yet.
function publicNullifiedCodes(payload) {
  const codes = payload?.skillState?.nullifiedCommunityCardIds;
  return Array.isArray(codes) ? codes : [...revealedNullificationFxCodes];
}

function announceNullificationReveals(nextCodes) {
  const codes = new Set(Array.isArray(nextCodes) ? nextCodes : []);
  if (el.game?.classList.contains("active")) {
    [...codes].filter((code) => !revealedNullificationFxCodes.has(code)).forEach((code) => {
      const index = state.communityCards.findIndex((card) => card?.code === code);
      if (index < 0) return;
      // Usually the settlement panel is already open: the card there is the one being looked at.
      const settling = state.handSettling && !el.handSettleModal.classList.contains("hidden");
      const card = settling ? skillFxAnchor("settleCard:" + code) : skillFxBoardTarget(index);
      getSkillFxManager()?.play({
        eventId: `null-reveal:${state.handNo}:${code}`,
        handNo: state.handNo,
        skillId: "NULLIFICATION",
        casterId: "PUBLIC_RESULT",
        viewerId: state.playerId,
        audience: "public",
        disclosure: "result",
        status: "REVEALED",
        tier: "FX2",
        variant: "reveal",
        resultOnly: true,
        // The card itself now carries a public 零化 mark. Who placed it stays unsaid.
        revealIdentity: true,
        effectLabel: t("fx.plate.nullReveal"),
        data: { mode: "board", boardIndex: index, card: code },
        targetElement: card || el.community,
        targetKey: String(index),
        lane: settling ? "hud" : undefined,
        context: settling ? "settlement" : undefined,
        delayMs: settling ? SETTLE_FX_DELAY_MS : 0,
      });
    });
  }
  revealedNullificationFxCodes = codes;
}

function normalizePresentationBarrier(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").trim();
  const kind = String(raw.kind || "").trim().toUpperCase();
  const until = Number(raw.until);
  const serverNow = Number(raw.serverNow);
  const durationMs = Math.max(0, Number(raw.durationMs) || 0);
  if (!id || !["ENDGAME_DECLARE", "ENDGAME_EXECUTION", "DEAD_END_COMMIT", "INTIMIDATION_RUNOUT"].includes(kind) || !Number.isFinite(until)) return null;
  const serverRemaining = Number.isFinite(serverNow)
    ? until - serverNow
    : durationMs;
  const remainingMs = Math.max(0, Math.min(PRESENTATION_FAILSAFE_MS, serverRemaining));
  return {
    id,
    kind,
    handNo: Math.max(0, Number(raw.handNo) || state.handNo || 0),
    durationMs,
    localUntil: Date.now() + remainingMs,
  };
}

function isEndgamePresentationKind(kind) {
  return kind === "ENDGAME_DECLARE" || kind === "ENDGAME_EXECUTION";
}

function presentationBarrierRemaining(barrier = state.presentationBarrier) {
  if (!barrier) return 0;
  return Math.max(0, Number(barrier.localUntil || 0) - Date.now());
}

function endgameOverlayForKind(kind) {
  return kind === "ENDGAME_EXECUTION" ? el.flashEndgameKill : el.flashEndgameDeclare;
}

// Endgame borrows the stage canvas for its own overlay and gives it back when
// the overlay closes. It never enters the ordinary skill queue.
function stopEndgameScene() {
  if (endgameSound) endgameSound.stop(140);
  endgameSound = null;
  if (!skillFxStage) return;
  if (endgameRun) skillFxStage.stop(endgameRun);
  endgameRun = null;
  skillFxStage.attach(el.skillEffectLayer);
}

function playEndgameScene(kind, node, { execution = false, durationMs = 0, still = false } = {}) {
  stopEndgameScene();
  if (allInRun) stopAllInEffect(); // there is one canvas, and the endgame needs it
  const kill = kind === "ENDGAME_EXECUTION";
  const id = kill ? "ENDGAME_KILL" : "ENDGAME_DECLARE";
  const scene = window.OverlimitSkillFxScenes?.SCENES?.[id];
  const stage = scene && state.settings.animation === "high" ? getSkillFxStage() : null;
  const nominalMs = kill ? ENDGAME_KILL_MS : ENDGAME_DECLARE_MS;
  if (!stage?.attach(node)) {
    node.dataset.renderer = "plate";
    return false;
  }
  const words = kill ? [t("fx.killA"), t("fx.killB")] : [t("fx.endgameA"), t("fx.endgameB")];
  try {
    endgameRun = stage.play(
      scene,
      { id, side: "self", data: { words, execution }, mobile: window.matchMedia("(max-width: 640px)").matches },
      { duration: nominalMs, from: still ? nominalMs * 2 : 0 }
    );
    // Impact holds add real time, so the pace is set from the whole length.
    if (endgameRun && !still) endgameRun.rate = Math.max(1, (nominalMs + endgameRun.stopTotal) / Math.max(1, durationMs || nominalMs));
  } catch (_error) {
    endgameRun = null;
  }
  node.dataset.renderer = endgameRun ? "stage" : "plate";
  if (!endgameRun) stopEndgameScene();
  return Boolean(endgameRun);
}

function hideFinishedEndgameOverlay(kind) {
  const node = endgameOverlayForKind(kind);
  if (!node || node.dataset.presentationStatus !== "finished") return;
  const wasOpen = !node.classList.contains("hidden");
  node.classList.add("hidden");
  node.classList.remove("is-result-hold", "is-restored-hold");
  if (wasOpen) stopEndgameScene();
}

function releaseLocalPresentationBarrier(expectedId = null) {
  const active = state.presentationBarrier;
  if (!active || (expectedId && active.id !== expectedId)) return false;
  if (presentationBarrierTimer) clearTimeout(presentationBarrierTimer);
  presentationBarrierTimer = 0;
  state.presentationBarrier = null;
  el.game?.classList.remove("presentation-barrier-active");
  if (isEndgamePresentationKind(active.kind)) hideFinishedEndgameOverlay(active.kind);
  renderActions();
  updateActionCountdown();
  return true;
}

function restoreEndgameBarrierHold(barrier) {
  const node = endgameOverlayForKind(barrier?.kind);
  if (!node) return;
  [el.flashEndgameDeclare, el.flashEndgameKill].forEach((candidate) => {
    if (!candidate || candidate === node) return;
    candidate.classList.add("hidden");
    candidate.classList.remove("is-result-hold", "is-restored-hold");
  });
  if (barrier.kind === "ENDGAME_DECLARE") node.dataset.mode = "declare";
  node.dataset.presentationStatus = "finished";
  node.dataset.barrierId = barrier.id;
  node.classList.remove("hidden");
  node.classList.add("is-result-hold", "is-restored-hold");
  playEndgameScene(barrier.kind, node, { still: true });
}

function syncPresentationBarrier(raw, { restored = false } = {}) {
  const next = normalizePresentationBarrier(raw);
  if (!next) {
    releaseLocalPresentationBarrier();
    return null;
  }
  if (state.presentationBarrier?.id === next.id) {
    state.presentationBarrier.localUntil = next.localUntil;
    state.presentationBarrier.durationMs = next.durationMs;
  } else {
    releaseLocalPresentationBarrier();
    state.presentationBarrier = next;
    if (restored && isEndgamePresentationKind(next.kind)) restoreEndgameBarrierHold(next);
  }
  if (presentationBarrierTimer) clearTimeout(presentationBarrierTimer);
  presentationBarrierTimer = setTimeout(
    () => releaseLocalPresentationBarrier(next.id),
    presentationBarrierRemaining(next) + 80
  );
  state.currentTurnPlayerId = null;
  state.validActions = [];
  state.endgameWindow = false;
  state.actionDeadline = null;
  state.turnId = null;
  el.game?.classList.add("presentation-barrier-active");
  renderActions();
  updateActionCountdown();
  return state.presentationBarrier;
}

function resolvePreviousEndgamePresentation() {
  endgamePresentationResolve?.();
  endgamePresentationResolve = null;
  endgamePresentationPromise = Promise.resolve();
}

function completeEndgamePresentation(token, node, kind) {
  if (token !== endgamePresentationToken || !node) return false;
  node.dataset.presentationStatus = "finished";
  node.classList.add("is-result-hold");
  if (state.presentationBarrier?.kind !== kind) hideFinishedEndgameOverlay(kind);
  resolvePreviousEndgamePresentation();
  document.dispatchEvent(new CustomEvent("overlimit:presentation", {
    detail: { stage: "fxFinished", kind, barrierId: node.dataset.barrierId || null },
  }));
  return true;
}

function runEndgamePresentation(kind, { execution = false, barrier = state.presentationBarrier } = {}) {
  const node = endgameOverlayForKind(kind);
  if (!node) return Promise.resolve();
  endgamePresentationToken += 1;
  const token = endgamePresentationToken;
  if (endgameDeclareTimer) clearTimeout(endgameDeclareTimer);
  if (endgameKillTimer) clearTimeout(endgameKillTimer);
  endgameDeclareTimer = 0;
  endgameKillTimer = 0;
  resolvePreviousEndgamePresentation();
  endgamePresentationPromise = new Promise((resolve) => {
    endgamePresentationResolve = resolve;
  });
  const nominalMs = kind === "ENDGAME_EXECUTION" ? ENDGAME_KILL_MS : ENDGAME_DECLARE_MS;
  const remainingMs = presentationBarrierRemaining(barrier);
  const fullMotionMs = Math.max(520, Math.min(nominalMs, remainingMs || nominalMs));
  const dynamicMs = (state.settings.animation === "low")
    ? Math.min(ENDGAME_REDUCED_DYNAMIC_MS, fullMotionMs)
    : fullMotionMs;
  // The overlay outlives the barrier by its release margin; ordinary effects wait for both.
  getSkillFxManager()?.pause(Math.max(dynamicMs, remainingMs) + 120, { clear: true });
  [el.flashEndgameDeclare, el.flashEndgameKill].forEach((candidate) => {
    if (!candidate) return;
    candidate.classList.add("hidden");
    candidate.classList.remove("is-result-hold", "is-restored-hold");
    candidate.dataset.presentationStatus = "idle";
  });
  if (kind === "ENDGAME_DECLARE") node.dataset.mode = execution ? "execution" : "declare";
  node.dataset.barrierId = barrier?.id || "";
  node.dataset.presentationStatus = "playing";
  void node.offsetWidth;
  node.classList.remove("hidden");
  playEndgameScene(kind, node, { execution, durationMs: fullMotionMs });
  if (kind === "ENDGAME_EXECUTION") {
    pulseBoard("endgame-kill-pulse", Math.min(2000, fullMotionMs));
    playFxHaptics(ENDGAME_KILL_VIBRATION);
    playEndgameSfx("kill");
    endgameKillTimer = setTimeout(() => {
      endgameKillTimer = 0;
      completeEndgamePresentation(token, node, kind);
    }, dynamicMs);
  } else {
    pulseBoard("endgame-declare-pulse", Math.min(1800, fullMotionMs));
    playFxHaptics(ENDGAME_DECLARE_VIBRATION);
    playEndgameSfx("declare", { execution });
    endgameDeclareTimer = setTimeout(() => {
      endgameDeclareTimer = 0;
      completeEndgamePresentation(token, node, kind);
    }, dynamicMs);
  }
  document.dispatchEvent(new CustomEvent("overlimit:presentation", {
    detail: { stage: "fxStarted", kind, barrierId: barrier?.id || null },
  }));
  return endgamePresentationPromise;
}

function playEndgameDeclare({ execution = false, barrier = state.presentationBarrier } = {}) {
  return runEndgamePresentation("ENDGAME_DECLARE", { execution, barrier });
}

function playEndgameExecution({ barrier = state.presentationBarrier } = {}) {
  return runEndgamePresentation("ENDGAME_EXECUTION", { barrier });
}

function clearPresentationCoordinator() {
  if (presentationBarrierTimer) clearTimeout(presentationBarrierTimer);
  if (endgameDeclareTimer) clearTimeout(endgameDeclareTimer);
  if (endgameKillTimer) clearTimeout(endgameKillTimer);
  presentationBarrierTimer = 0;
  endgameDeclareTimer = 0;
  endgameKillTimer = 0;
  state.presentationBarrier = null;
  endgamePresentationToken += 1;
  resolvePreviousEndgamePresentation();
  [el.flashEndgameDeclare, el.flashEndgameKill].forEach((node) => {
    if (!node) return;
    node.classList.add("hidden");
    node.classList.remove("is-result-hold", "is-restored-hold");
    node.dataset.presentationStatus = "idle";
  });
  stopEndgameScene();
  el.game?.classList.remove("presentation-barrier-active");
}

function triggerProtocolBurst() {
  if (state.gameMode !== GAME_MODE.OVERDRIVE) return;
  el.protocolBurst.classList.remove("hidden");
  pulseBoard("protocol-active", 1000);
  setTimeout(() => el.protocolBurst.classList.add("hidden"), 1200);
}

function triggerStreetEffect(phase) {
  if (phase === "river" && state.gameMode === GAME_MODE.OVERDRIVE) {
    el.riverOverload.classList.remove("hidden");
    pulseBoard("river-pulse", 850);
    playTone("river");
    setTimeout(() => el.riverOverload.classList.add("hidden"), 650);
  } else if (phase === "turn") {
    pulseBoard("turn-pulse", 650);
    playTone("turn");
  } else if (phase === "flop") {
    pulseBoard("flop-pulse", 650);
    playTone("flop");
  }
}

function shouldIgnoreSyncEvent(payload, { allowPendingJoin = false } = {}) {
  if (state.atLobby && state.deliberateLeave) return true;
  // room_joined is the server saying which room we are in now: it replaces a room we still remember.
  if (allowPendingJoin) return false;
  // Leaving/creating clears roomId; drop late events except room_joined.
  if (state.deliberateLeave && !state.roomId) return true;
  if (payload?.roomId && state.roomId && payload.roomId !== state.roomId) return true;
  return false;
}

function persistSession() {
  safeStorageSet("sessionStorage", STORAGE.playerId, state.playerId);
  if (state.reconnectToken) {
    safeStorageSet("sessionStorage", STORAGE.reconnectToken, state.reconnectToken);
  }
  if (state.roomId) safeStorageSet("sessionStorage", STORAGE.roomId, state.roomId);
  if (state.myName) safeStorageSet("sessionStorage", STORAGE.playerName, state.myName);
}

function persistCommitments() {
  if (!state.roomId || !(state.commitments instanceof Map)) return;
  const records = [...state.commitments.values()];
  safeStorageSet(
    "sessionStorage",
    STORAGE.commitments,
    JSON.stringify({ roomId: state.roomId, records })
  );
}

function clearRoomSession() {
  state.roomId = "";
  state.reconnectToken = "";
  safeStorageRemove("sessionStorage", STORAGE.roomId);
  safeStorageRemove("sessionStorage", STORAGE.reconnectToken);
}

function resetLocalRoom() {
  lastGameOverPayload = null;
  musicHoldUntil = 0;
  musicHand = null;
  bedKeeper.clear();
  musicSnapshotReady = false;
  tableMusicDirector.reset();
  updateAmbientAudio();
  clearHandSettlement();
  clearRematch();
  resetTransientUi();
  state.players = [];
  state.myCards = [];
  state.showdownCards = {};
  state.bestFiveCodes = new Set();
  state.communityCards = [];
  state.phase = "waiting";
  state.handNo = 0;
  state.pot = 0;
  state.currentBet = 0;
  state.currentTurnPlayerId = null;
  state.validActions = [];
  state.endgameWindow = false;
  state.actionDeadline = null;
  state.turnId = null;
  state.handHint = "waitingDeal";
  state.handCategory = 0;
  el.selfHandType.dataset.category = "0";
  state.gameOver = false;
  state.skillState = null;
  state.skillSelf = null;
  state.suspectedSkillIds = [];
  state.observedSkillIdsByPlayer = {};
  state.revealedSkillIdsByPlayer = {};
  clearKnownOpponentEnergy();
  state.skillRecentLog = [];
  state.skillSelfLog = [];
  state.handSettleHistory = [];
  state.settleReviewFromHistory = false;
  syncHandHistoryButton();
  if (el.skillBar) delete el.skillBar.dataset.signature;
  if (el.opponentSkillBar) delete el.opponentSkillBar.dataset.intelSignature;
  if (el.skillLog) delete el.skillLog.dataset.feedSignature;
  [el.selfCards, el.opponentCards, el.community].forEach((node) => {
    if (node) delete node.dataset.rowSignature;
  });
  state.nullifiedCommunityCardIds = [];
  revealedNullificationFxCodes = new Set();
  skillFxRequestMeta.clear();
  latestSkillFxMetaBySkill.clear();
  seenPassiveSkillFxKeys.clear();
  state.privateResultQueue = [];
  state.seenPrivateResultIds = new Set();
  state.commitments = new Map();
  safeStorageRemove("sessionStorage", STORAGE.commitments);
  state.activeCommitment = null;
  state.fairnessChecks = new Map();
  state.fairnessStatus = "pending";
  state.matchSource = null;
  state.hostId = null;
  state.gallery = null;
}

function resetTransientUi() {
  cancelNullifyTargeting({ restoreFocus: false });
  state.pendingChoice = null;
  el.opponentSkillField?.classList.remove("is-mobile-open");
  el.tableTelemetry?.classList.remove("is-feed-open");
  el.btnToggleOpponentIntel?.setAttribute("aria-expanded", "false");
  el.btnToggleSkillFeed?.setAttribute("aria-expanded", "false");
  syncTableRailAccessibility();
  stopAllInEffect();
  clearPresentationCoordinator();
  if (delayedHandResultTimer) clearTimeout(delayedHandResultTimer);
  delayedHandResultTimer = 0;
  if (state.actionCountdownRaf) cancelAnimationFrame(state.actionCountdownRaf);
  state.actionCountdownRaf = 0;
  boardPulseTimers.forEach((timer, className) => {
    clearTimeout(timer);
    [el.board, el.worldTable].forEach((node) => node.classList.remove(className));
  });
  boardPulseTimers.clear();
  modalLayers.forEach((modal) => modal.classList.add("hidden"));
  clearSkillFxQueue();
  el.riverOverload.classList.add("hidden");
  el.protocolBurst.classList.add("hidden");
  el.chipFx.textContent = "";
  document.body.classList.remove("shake", "shake-hard", "river-phase");
  try {
    navigator.vibrate?.(0);
  } catch (_error) {
    // Vibration cancellation is optional.
  }
  syncModalIsolation();
}

function emitJoin(roomId, password) {
  socket.emit("join_room", {
    roomId,
    password: password || null,
    playerName: getEffectivePlayerName(),
    playerId: state.playerId,
    reconnectToken: state.reconnectToken || undefined,
  });
}

function prepareManualRoomRequest() {
  state.deliberateLeave = true;
  state.reconnecting = false;
  state.autoLoadoutSubmitted = false;
  clearRoomSession();
  resetLocalRoom();
}

// The server moved us out of a room we did not leave ourselves.
function forgetCurrentRoom() {
  endUiRequest("loadout");
  prepareManualRoomRequest();
}

function completeReturnToLobby() {
  state.deliberateLeave = true;
  endAllUiRequests();
  cancelMatchmaking({ silent: true });
  if (state.gameOver && state.rematchDeadlineAt) {
    if (socket.connected) socket.emit("rematch_response", { accepted: false });
  }
  if (socket.connected) socket.emit("leave_room");
  resetLocalRoom();
  clearRoomSession();
  state.atLobby = true;
  showScreen("auth");
  renderState();
}

function returnToLobby() {
  const active =
    !state.gameOver &&
    (MATCH_IN_PROGRESS_PHASES.has(state.phase) || (state.phase === "waiting" && state.handNo > 0));
  if (active) {
    el.leaveConfirmModal.classList.remove("hidden");
    el.btnLeaveCancel.focus();
    return;
  }
  completeReturnToLobby();
}

function clearHandSettlement() {
  state.handSettling = false;
  state.handSettleEndAt = 0;
  if (state.handSettleRaf) cancelAnimationFrame(state.handSettleRaf);
  if (state.handSettleTimer) clearTimeout(state.handSettleTimer);
  if (delayedHandResultTimer) clearTimeout(delayedHandResultTimer);
  delayedHandResultTimer = 0;
  state.handSettleRaf = 0;
  state.handSettleTimer = 0;
  el.handSettleModal.classList.add("hidden");
  el.handSettleModal.classList.remove("is-endgame-execution");
  el.settleOppEnergy?.classList.add("hidden");
  el.settleChipLedger?.classList.add("hidden");
  el.btnSettleClose?.classList.add("hidden");
  el.settleCountdown?.classList.remove("hidden");
  el.handSettleModal.classList.remove("is-history-review");
  state.settleReviewFromHistory = false;
  closeOpponentEnergyPop();
  if (!state.presentationBarrier) hideFinishedEndgameOverlay("ENDGAME_EXECUTION");
  el.board.classList.remove("settle-dim");
  el.chipFx.classList.remove("settlement-flow");
  syncHandHistoryButton();
}

function formatChipAmount(value) {
  if (value == null || !Number.isFinite(Number(value))) return t("settle.hiddenAmount");
  return String(Math.trunc(Number(value)));
}

function settleActorLabel(source, viewerWon) {
  if (source === "self") return viewerWon ? t("fx.you") : t("fx.opponent");
  if (source === "opponent") return viewerWon ? t("fx.opponent") : t("fx.you");
  return t("settle.actorSkill");
}

function describeSettleEffect(effect, viewerWon, hideAmounts) {
  const label = t("settle.rowEffect", {
    actor: settleActorLabel(effect.source, viewerWon),
    skill: skillCopy(effect.skillId, "name") || effect.skillId,
  });
  if (effect.skillId === "DEFENSE") return [label, "½"];
  if (effect.skillId === "PROBE") return [label, hideAmounts ? "" : "+" + formatChipAmount(effect.amount)];
  const factor = Number(effect.factor);
  return [label, factor > 0 && factor !== 1 ? (factor === 0.5 ? "½" : "×" + factor) : ""];
}

function renderSettleChipLedger(payload, { hideAmounts = false, viewerWon = false } = {}) {
  if (!el.settleChipLedger || !el.settleChipSteps) return;
  const settlement = payload?.skillSettlement;
  const steps = []; // [what, how much]
  let effectStart = 0;
  const amount = (value, sign = "") => sign + formatChipAmount(value);
  if (payload?.pot != null || hideAmounts) {
    steps.push([t("settle.rowPot"), hideAmounts ? t("settle.hiddenAmount") : amount(payload.pot)]);
  }
  if (settlement && (settlement.baseTransfer != null || (settlement.effects || []).length || settlement.handRankBonusApplied)) {
    const bonus = Number(settlement.handRankBonusValue) || 0;
    if (!hideAmounts && settlement.standardPokerNet != null) steps.push([t("settle.rowStandard"), amount(settlement.standardPokerNet, "+")]);
    if (!hideAmounts && bonus > 0) {
      const rank = localizeIncoming(settlement.winningHandName) || t("hand.ranking");
      steps.push([t("settle.rowRank", { rank }), amount(bonus, "+")]);
    }
    const effects = settlement.effects || [];
    // The subtotal is only worth a line when something is about to act on it.
    if (!hideAmounts && settlement.baseTransfer != null && effects.length) {
      steps.push([t("settle.rowBase"), amount(settlement.baseTransfer)]);
    }
    effectStart = steps.length;
    effects.forEach((effect) => steps.push(describeSettleEffect(effect, viewerWon, hideAmounts)));
    if (!hideAmounts && settlement.lossBeforeDefense != null && effects.some((entry) => entry.skillId === "DEFENSE")) {
      steps.push([t("settle.rowDefense"), amount(settlement.lossBeforeDefense) + " → " + amount(settlement.desiredTransfer)]);
    }
    if (!hideAmounts && settlement.preFearCapTransfer != null) {
      steps.push([
        t("settle.rowFear", { skill: skillCopy("INTIMIDATION", "name") }),
        amount(settlement.preFearCapTransfer) + " → " + amount(settlement.preCapStandardTransfer),
      ]);
    }
    if (!hideAmounts && settlement.lossCapApplied && settlement.preCapStandardTransfer != null) {
      steps.push([t("settle.rowCap"), amount(settlement.preCapStandardTransfer)]);
    }
    if (!hideAmounts && Number(settlement.directGain) > 0) steps.push([t("settle.rowDirect"), amount(settlement.directGain, "+")]);
  } else if (payload.reason === "steal_kill") {
    steps.push([t("settle.stealKill"), ""]);
  }
  el.settleChipSteps.textContent = "";
  el.settleChipSteps.dataset.effectStart = String(effectStart);
  steps.forEach(([label, value]) => {
    const item = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = label;
    item.append(text);
    if (value) {
      const number = document.createElement("b");
      number.textContent = value;
      item.append(number);
    }
    el.settleChipSteps.appendChild(item);
  });
  const net = settlement?.finalTransfer;
  if (payload?.tie) {
    el.settleChipTotal.textContent = hideAmounts ? t("settle.splitReturn") : t("settle.splitNoMult");
  } else if (hideAmounts) {
    el.settleChipTotal.textContent = viewerWon ? t("settle.youWinHidden") : t("settle.oppWinHidden");
  } else if (net != null && Number.isFinite(Number(net))) {
    el.settleChipTotal.textContent = viewerWon
      ? t("settle.netWon", { amount: formatChipAmount(net) })
      : t("settle.netLost", { amount: formatChipAmount(net) });
  } else if (!payload?.tie && payload?.pot != null && !hideAmounts) {
    el.settleChipTotal.textContent = viewerWon
      ? t("settle.youWonPot", { amount: formatChipAmount(payload.pot) })
      : t("settle.oppWonPot", { amount: formatChipAmount(payload.pot) });
  } else {
    el.settleChipTotal.textContent = "";
  }
  // A sentence, not an amount: it is set like text.
  el.settleChipTotal.classList.toggle("is-note", !/\d/.test(el.settleChipTotal.textContent));
  el.settleChipLedger.classList.toggle("hidden", steps.length === 0 && !el.settleChipTotal.textContent);
}

function rememberHandSettlement(payload) {
  if (!payload) return;
  const handNo = Number(payload.handNo || 0);
  const entry = JSON.parse(JSON.stringify(payload));
  const list = Array.isArray(state.handSettleHistory) ? state.handSettleHistory : [];
  const index = list.findIndex((item) => Number(item.handNo) === handNo);
  if (index >= 0) list[index] = entry;
  else list.push(entry);
  list.sort((a, b) => Number(a.handNo) - Number(b.handNo));
  state.handSettleHistory = list;
  syncHandHistoryButton();
}

function syncHandHistoryButton() {
  const count = Array.isArray(state.handSettleHistory) ? state.handSettleHistory.length : 0;
  if (!el.btnHandHistory) return;
  const liveSettle = Boolean(state.handSettling && !state.settleReviewFromHistory);
  if (count) el.btnHandHistory.dataset.count = String(count);
  else el.btnHandHistory.removeAttribute("data-count");
  el.btnHandHistory.disabled = liveSettle;
  if (el.btnFeedHistory) el.btnFeedHistory.disabled = liveSettle;
  el.btnHandHistory.setAttribute(
    "aria-label",
    liveSettle ? t("settle.playingShort") : count ? t("settle.historyCount", { count }) : t("settle.historyEmpty")
  );
}

function closeHandHistoryModal() {
  el.handHistoryModal?.classList.add("hidden");
}

function renderHandHistoryList() {
  if (!el.handHistoryList) return;
  const hands = Array.isArray(state.handSettleHistory) ? state.handSettleHistory : [];
  el.handHistoryEmpty?.classList.toggle("hidden", hands.length > 0);
  el.handHistoryList.textContent = "";
  hands.slice().reverse().forEach((entry) => {
    const won = !entry.tie && entry.winner === state.playerId;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "history-item";
    const title = document.createElement("strong");
    title.textContent = t("settle.handN", {
      n: entry.handNo || "?",
      result: entry.tie ? t("settle.split") : won ? t("settle.win") : t("settle.lose"),
    });
    const detail = document.createElement("small");
    const reason = entry.reason === "fold"
      ? t("settle.reasonFold")
      : entry.reason === "showdown"
        ? t("settle.reasonShowdown")
        : entry.reason === "retreat"
          ? t("settle.reasonRetreat")
          : entry.reason === "steal_kill" ? t("settle.stealKill") : t("settle.reasonSettle");
    const potText = entry.pot == null ? t("settle.potHiddenShort") : t("settle.pot", { amount: entry.pot });
    const effects = (entry.skillSettlement?.effects || []).map((item) => skillCopy(item.skillId, "name")).filter(Boolean);
    detail.textContent = listJoin([reason, potText].concat(effects.length ? [t("settle.skillsLine", { names: effects.join(" / ") })] : []));
    button.append(title, detail);
    button.addEventListener("click", () => {
      closeHandHistoryModal();
      startHandSettlement(entry, { review: true });
    });
    el.handHistoryList.appendChild(button);
  });
}

function openHandHistoryModal() {
  if (state.handSettling && !state.settleReviewFromHistory) {
    showToast(t("settle.playing"), "info");
    return;
  }
  renderHandHistoryList();
  el.handHistoryModal?.classList.remove("hidden");
}

function updateHandSettleCountdown() {
  if (!state.handSettling || state.settleReviewFromHistory) return;
  const remaining = Math.max(0, state.handSettleEndAt - Date.now());
  el.settleCountdownNum.textContent = String(Math.ceil(remaining / 1000));
  if (remaining > 0) state.handSettleRaf = requestAnimationFrame(updateHandSettleCountdown);
}

// The show starts once the panel has opened, and has to end before it closes.
const SETTLE_FX_DELAY_MS = 460;

function settlementFxData(payload, effects) {
  const settlement = payload.skillSettlement || {};
  const winner = (payload.players || []).find((player) => player.playerId === payload.winner);
  const start = Number(el.settleChipSteps?.dataset.effectStart) || 0;
  const all = settlement.effects || [];
  const steps = effects.map((effect) => ({
    skillId: String(effect.skillId || "").toUpperCase(),
    factor: Number(effect.factor) || null,
    amount: state.chipViewHidden ? 0 : Number(effect.amount) || 0,
    step: start + all.indexOf(effect),
  }));
  // The running total: base transfer, then each effect in the order the server applied it.
  let running = null;
  if (!state.chipViewHidden && Number.isFinite(Number(settlement.baseTransfer))) {
    const bonus = steps.reduce((sum, effect) => sum + (effect.factor ? 0 : effect.amount), 0);
    let value = Number(settlement.baseTransfer) - bonus;
    running = [value, ...steps.map((effect) => {
      value = effect.factor ? Math.floor(value * effect.factor) : value + effect.amount;
      return value;
    })];
  }
  return { settlement: { effects: steps, running, category: Number(settlement.winningHandCategory) || 0, cards: cardCodes(winner?.bestFive) } };
}

function settlementPlateText(effects) {
  if (effects.length === 1) {
    // The title already names the skill; the line says what it did to this hand.
    const factor = Number(effects[0].factor), amount = Number(effects[0].amount);
    if (factor) return factor < 1 ? t("fx.plate.lossHalf") : t("fx.plate.handTimes", { factor });
    return amount && !state.chipViewHidden ? t("fx.plate.handPlus", { amount }) : t("fx.plate.resolved");
  }
  return effects.map((effect) => {
    const name = skillCopy(effect.skillId, "name");
    const factor = Number(effect.factor);
    if (!factor) return effect.amount && !state.chipViewHidden ? `${name} +${effect.amount}` : name;
    return `${name} ${factor < 1 ? "½" : "×" + factor}`;
  }).join(listSeparator());
}

function playSettlementSkillFx(payload) {
  if (!payload || state.settleReviewFromHistory || state.skillMode !== "abyss") return;
  const windowMs = Number(payload.settleMs || HAND_SETTLE_MS) + 700 - SETTLE_FX_DELAY_MS - 120;
  const effects = Array.isArray(payload.skillSettlement?.effects) ? payload.skillSettlement.effects : [];
  const winnerId = payload.winner || null;
  const loserId = (payload.players || []).find((player) => player.playerId !== winnerId)?.playerId || null;
  const settlementEffects = effects.filter((effect) => {
    const id = String(effect?.skillId || "").toUpperCase();
    return id.startsWith("PROTOCOL_")
      || ["PROBE", "DESPERATION", "BLOOD_BATTLE", "DEFENSE", "DEAD_END"].includes(id);
  });
  if (settlementEffects.length) {
    const priority = ["PROTOCOL", "DEAD_END", "BLOOD_BATTLE", "DESPERATION", "DEFENSE", "PROBE"];
    const primary = [...settlementEffects].sort((a, b) => {
      const rank = (effect) => {
        const id = String(effect?.skillId || "").toUpperCase();
        const key = id.startsWith("PROTOCOL_") ? "PROTOCOL" : id;
        const index = priority.indexOf(key);
        return index < 0 ? priority.length : index;
      };
      return rank(a) - rank(b);
    })[0];
    const compositeSkills = [...new Set(settlementEffects.map((effect) => String(effect.skillId || "").toUpperCase()))];
    const bloodCount = settlementEffects.filter((effect) => String(effect.skillId || "").toUpperCase() === "BLOOD_BATTLE").length;
    const sourceId = primary.source === "opponent" ? loserId : winnerId;
    const primaryId = String(primary.skillId || "").toUpperCase();
    const maxTier = settlementEffects.some((effect) => String(effect.skillId || "").toUpperCase() === "DEAD_END")
      ? "FX4"
      : settlementEffects.some((effect) => ["DEFENSE", "BLOOD_BATTLE", "DESPERATION"].includes(String(effect.skillId || "").toUpperCase()))
        ? "FX3"
        : settlementEffects.some((effect) => String(effect.skillId || "").toUpperCase() === "PROBE")
          ? "FX2"
          : undefined;
    const data = settlementFxData(payload, settlementEffects);
    const accepted = getSkillFxManager()?.play({
      eventId: `settlement:${payload.handNo || state.handNo}:${compositeSkills.join("+")}`,
      handNo: payload.handNo || state.handNo,
      skillId: primaryId,
      casterId: sourceId || "PUBLIC_RESULT",
      viewerId: state.playerId,
      casterLabel: sourceId ? skillFxCasterLabel(sourceId) : t("settle.fxCaster"),
      audience: "public",
      disclosure: "result",
      status: "REVEALED",
      tier: maxTier,
      context: "settlement",
      resultOnly: true,
      revealIdentity: true,
      plateTitle: settlementEffects.length > 1 ? t("fx.plate.settlement") : undefined,
      effectLabel: settlementPlateText(settlementEffects),
      variant: primaryId === "BLOOD_BATTLE" && bloodCount > 1 ? "dual" : undefined,
      compositeSkills,
      data,
      delayMs: SETTLE_FX_DELAY_MS,
      durationMs: window.OverlimitSkillFxScenes?.settlementMs(data.settlement) || 0,
      windowMs,
      targetElement: primaryId.startsWith("PROTOCOL_")
        ? (el.settleBoard || el.handSettleModal)
        : (el.settleChipLedger || el.settleBoard || el.handSettleModal),
      targetKey: compositeSkills.join("+"),
    });
    // The scene counts the total up from the base transfer. Until it takes the line
    // over, the finished number stays out of sight.
    if (accepted && data.settlement.running && state.settings.animation === "high" && getSkillFxStage()?.available) {
      el.settleChipTotal?.classList.add("is-awaiting-count");
      setTimeout(() => el.settleChipTotal?.classList.remove("is-awaiting-count"), SETTLE_FX_DELAY_MS + 90);
    }
  }
  if (payload.reason === "retreat") {
    getSkillFxManager()?.play({
      eventId: `settlement:${payload.handNo || state.handNo}:RETREAT`,
      handNo: payload.handNo || state.handNo,
      skillId: "RETREAT",
      casterId: "PUBLIC_RESULT",
      viewerId: state.playerId,
      audience: "public",
      disclosure: "result",
      status: "REVEALED",
      context: "settlement",
      resultOnly: true,
      revealIdentity: true,
      variant: "return",
      effectLabel: t("fx.plate.retreatBack"),
      delayMs: SETTLE_FX_DELAY_MS,
      windowMs,
      targetElement: el.settleChipLedger || el.handSettleModal,
    });
  }
}

function startHandSettlement(payload, { review = false } = {}) {
  if (review) {
    showHandSettlementReview(payload);
    return;
  }
  if (shouldIgnoreSyncEvent(payload)) return;
  invalidateSkillChoiceIfStale({ force: true, includeDossier: true });
  clearHandSettlement();
  el.leaveConfirmModal.classList.add("hidden");
  state.handSettling = true;
  state.settleReviewFromHistory = false;
  rememberHandSettlement(payload);
  state.phase = payload.reason === "showdown" ? "showdown" : "end";
  state.validActions = [];
  state.endgameWindow = false;
  state.currentTurnPlayerId = null;
  state.actionDeadline = null;
  state.turnId = null;
  state.handSettleEndAt = Date.now() + Number(payload.settleMs || HAND_SETTLE_MS);
  state.communityCards = payload.communityCards || state.communityCards;
  state.showdownCards = {};
  state.bestFiveCodes = new Set();
  (payload.players || []).forEach((player) => {
    if (player.cards?.length) state.showdownCards[player.playerId] = player.cards;
    (player.bestFive || []).forEach((card) => state.bestFiveCodes.add(card.code));
  });
  state.winningCodes = winningCardCodes(payload);
  clearKnownOpponentEnergy();
  (payload.players || []).forEach((detail) => {
    if (detail.abyssEnergy == null || !Number.isFinite(Number(detail.abyssEnergy))) return;
    const energy = Number(detail.abyssEnergy);
    if (detail.playerId === state.playerId) {
      state.skillSelf = { ...(state.skillSelf || {}), abyssEnergy: energy };
      return;
    }
    const player = state.players.find((entry) => entry.playerId === detail.playerId);
    if (!player) return;
    player.skills = { ...(player.skills || {}), abyssEnergy: energy };
  });
  const opponent = getOpponent();
  const won = fillHandSettleModal(payload, { review: false });
  const executionKill = Boolean(payload.endgameExecutionOverride);
  el.handSettleModal.classList.toggle("is-endgame-execution", executionKill);
  el.handSettleModal.classList.remove("hidden");
  if (!executionKill) playSettlementSkillFx(payload);
  el.board.classList.add("settle-dim");
  el.chipFx.classList.add("settlement-flow");
  syncHandHistoryButton();
  if (payload.tie) {
    awardPot(state.playerId);
    if (opponent?.playerId) awardPot(opponent.playerId);
  } else if (payload.winner) {
    awardPot(payload.winner);
  }
  updateHandSettleCountdown();
  renderState();
  const sting = window.OverlimitTableMusic.settlementSting({
    rare: payload.reason === "showdown" && payload.players?.some((p) => p.handRank >= 8 && p.bestFive?.length === 5),
    won: !payload.tie && won && !state.chipViewHidden, comeback: headsUpComeback(payload),
  });
  if (sting && !executionKill && state.settings.music > 0) tableMusicPlayer.accent(sting);
  else playTone(payload.tie || won ? "win" : "lose");
  document.dispatchEvent(new CustomEvent("overlimit:presentation", {
    detail: { stage: "settlementUiShown", kind: executionKill ? "ENDGAME_EXECUTION" : "STANDARD" },
  }));
  state.handSettleTimer = setTimeout(clearHandSettlement, Number(payload.settleMs || HAND_SETTLE_MS) + 700);
}

/** The five cards that took the pot; both hands on a split. */
function winningCardCodes(payload) {
  if (payload?.reason !== "showdown") return new Set();
  return new Set((payload.players || [])
    .filter((player) => payload.tie || player.playerId === payload.winner)
    .flatMap((player) => (player.bestFive || []).map((card) => card.code)));
}

function showHandSettlementReview(payload) {
  if (!payload) return;
  closeHandHistoryModal();
  el.leaveConfirmModal.classList.add("hidden");
  state.settleReviewFromHistory = true;
  fillHandSettleModal(payload, { review: true });
  el.handSettleModal.classList.remove("is-endgame-execution");
  el.board.classList.remove("settle-dim");
  el.chipFx.classList.remove("settlement-flow");
  el.handSettleModal.classList.remove("hidden");
}

function fillHandSettleModal(payload, { review = false } = {}) {
  lastHandSettlePayload = payload;
  const me = getMe();
  const opponent = getOpponent();
  const meDetail = (payload.players || []).find((player) => player.playerId === state.playerId);
  const opponentDetail = (payload.players || []).find((player) => player.playerId !== state.playerId);
  const won = !payload.tie && payload.winner === state.playerId;
  el.settleVerdict.textContent = payload.tie ? t("settle.split") : won ? t("settle.win") : t("settle.lose");
  el.settleVerdict.className = payload.tie ? "tie-text" : won ? "win-text" : "lose-text";
  const oppName = displayPlayerName(opponent, t("fx.opponent"));
  if (payload.reason === "steal_kill") {
    el.settleDetail.textContent = t("settle.stealKill");
  } else if (payload.reason === "fold") {
    el.settleDetail.textContent = won
      ? (payload.pot == null
        ? t("settle.foldYouWin", { name: oppName })
        : t("settle.foldYouWinAmount", { name: oppName, amount: payload.pot }))
      : (payload.pot == null
        ? t("settle.youFolded", { name: displayPlayerName(payload.winnerName, oppName) })
        : t("settle.youFoldedAmount", { name: displayPlayerName(payload.winnerName, oppName), amount: payload.pot }));
  } else if (payload.tie) {
    el.settleDetail.textContent = payload.pot == null ? t("settle.splitPot") : t("settle.potSplitAmount", { amount: payload.pot });
  } else {
    el.settleDetail.textContent = payload.pot == null
      ? t("settle.winnerWon", { name: displayPlayerName(payload.winnerName, t("settle.winner")) })
      : t("settle.winnerWonAmount", { name: displayPlayerName(payload.winnerName, t("settle.winner")), amount: payload.pot });
  }
  el.settleSelfLabel.textContent = me?.name || t("game.you");
  el.settleOppLabel.textContent = displayPlayerName(opponent, t("fx.opponent"));
  if (el.settleCommunity) delete el.settleCommunity.dataset.rowSignature;
  if (el.settleSelfCards) delete el.settleSelfCards.dataset.rowSignature;
  if (el.settleOppCards) delete el.settleOppCards.dataset.rowSignature;
  renderCardRow(el.settleCommunity, payload.communityCards || [], {
    padTo: 5,
    slot: true,
    nullifiedCodes: payload.nullifiedCommunityCardIds || [],
  });
  renderCardRow(el.settleSelfCards, meDetail?.cards || (review ? [] : state.myCards));
  // A folded hand stays closed: two backs, not an empty space.
  renderCardRow(el.settleOppCards, opponentDetail?.cards || [], { padTo: 2 });
  const best = winningCardCodes(payload);
  [el.settleCommunity, el.settleSelfCards, el.settleOppCards].forEach((row) => markCards(row, { won: best }));
  el.settleBoard.classList.toggle("has-best", best.size > 0);
  el.settleSelfCards.closest(".settle-hand").classList.toggle("is-winner", won || Boolean(payload.tie));
  el.settleOppCards.closest(".settle-hand").classList.toggle("is-winner", !won);
  el.handSettleModal.querySelector(".settle-panel").classList.toggle("is-won", won);
  el.settleSelfHand.textContent = localizeIncoming(meDetail?.handName) || "—";
  el.settleOppHand.textContent = localizeIncoming(opponentDetail?.handName) || (opponentDetail?.folded ? t("hand.folded") : t("hand.hidden"));
  const types = [];
  if (meDetail?.handName) types.push(t("settle.youPrefix", { hand: localizeIncoming(meDetail.handName) }));
  if (opponentDetail?.handName) types.push(t("settle.oppPrefix", { name: displayPlayerName(opponent, t("fx.opponent")), hand: localizeIncoming(opponentDetail.handName) }));
  el.settleHandName.textContent = listJoin(types, "semicolon");
  if (
    payload.reason === "showdown"
    && !payload.tie
    && Number(payload.skillSettlement?.handRankBonusValue) > 0
  ) {
    const bonusLine = t("settle.rankBonus", {
      rank: localizeIncoming(payload.skillSettlement.winningHandName) || t("hand.ranking"),
      amount: formatChipAmount(payload.skillSettlement.handRankBonusValue),
    });
    el.settleHandName.textContent = listJoin([el.settleHandName.textContent, bonusLine].filter(Boolean), "semicolon");
  }
  const settleEnergy = opponentDetail?.abyssEnergy;
  if (el.settleOppEnergy) {
    const showEnergy = state.skillMode === "abyss" && settleEnergy != null && Number.isFinite(Number(settleEnergy));
    el.settleOppEnergy.classList.toggle("hidden", !showEnergy);
    el.settleOppEnergy.textContent = showEnergy
      ? t("settle.oppEnergy", { value: Number(settleEnergy) })
      : t("settle.oppEnergyHidden");
  }
  renderSettleChipLedger(payload, {
    hideAmounts: Boolean(state.chipViewHidden) || (payload.pot == null && payload.reason !== "retreat"),
    viewerWon: won,
  });
  el.settleNext.textContent = review
    ? t("history.archive")
    : payload.isFinalHand ? t("settle.matchEnding") : t("game.nextHand");
  el.settleCountdown?.classList.toggle("hidden", review);
  el.btnSettleClose?.classList.toggle("hidden", !review);
  el.handSettleModal.classList.toggle("is-history-review", review);
  return won;
}

function clearRematch() {
  if (state.rematchRaf) cancelAnimationFrame(state.rematchRaf);
  state.rematchRaf = 0;
  state.rematchDeadlineAt = 0;
  state.rematchHumanCount = 0;
  state.rematchAcceptedIds = new Set();
  el.rematchBox.classList.add("hidden");
  el.btnRematchYes.disabled = false;
  el.btnRematchNo.disabled = false;
  el.btnBackLobby.classList.remove("hidden");
}

function updateRematchCountdown() {
  if (!state.rematchDeadlineAt) return;
  const remaining = Math.max(0, state.rematchDeadlineAt - Date.now());
  el.rematchCountdown.textContent = String(Math.ceil(remaining / 1000));
  if (remaining > 0) state.rematchRaf = requestAnimationFrame(updateRematchCountdown);
}

function updateRematch(payload) {
  const rematch = payload.rematch || payload;
  if (state.rematchRaf) cancelAnimationFrame(state.rematchRaf);
  state.rematchAcceptedIds = new Set((rematch.accepted || []).map((entry) => entry.playerId));
  state.rematchDeadlineAt = rematch.deadlineAt || Date.now() + (rematch.timeoutMs || REMATCH_TIMEOUT_MS);
  const humans = (rematch.players || state.players).filter((player) => !player.isBot);
  state.rematchHumanCount = humans.length;
  const mine = state.rematchAcceptedIds.has(state.playerId);
  el.btnRematchYes.disabled = mine;
  el.rematchBox.classList.remove("hidden");
  el.btnBackLobby.classList.add("hidden");
  fillRematchStatus();
  updateRematchCountdown();
}

function fillRematchStatus() {
  if (!el.rematchStatus || !state.rematchDeadlineAt) return;
  if (el.rematchBox?.classList.contains("hidden")) return;
  const total = state.rematchHumanCount || state.players.filter((player) => !player.isBot).length;
  const accepted = state.rematchAcceptedIds.size;
  const mine = state.rematchAcceptedIds.has(state.playerId);
  el.rematchStatus.textContent = mine
    ? t("modal.rematchWaiting", { accepted, total })
    : t("modal.rematchPrompt", { accepted, total });
}

function fillGameOverCopy(payload) {
  if (!payload || !el.gameOverTitle) return;
  const won = payload.winner === state.playerId;
  el.gameOverTitle.textContent = won ? t("modal.matchWin") : t("modal.matchEnd");
  el.gameOverTitle.className = won ? "win-text" : "lose-text";
  const opponent = getOpponent();
  el.gameOverMsg.textContent =
    payload.reason === "disconnect_timeout_forfeit"
      ? won
        ? t("connection.opponentTimeoutWin")
        : t("connection.timeoutLoss")
      : won
        ? t("modal.chipsGone", { name: displayPlayerName(payload.loserName || opponent, t("fx.opponent")) })
        : t("modal.wonMatch", { name: displayPlayerName(payload.winnerName || opponent, t("fx.opponent")) });
  el.gameOverLoadouts.replaceChildren(...(Array.isArray(payload.loadouts) ? payload.loadouts : []).map((entry) => {
    const owner = state.players.find((player) => player.playerId === entry.playerId);
    const row = document.createElement("div");
    row.className = "game-over-loadout";
    const name = document.createElement("span");
    name.textContent = displayPlayerName(owner || entry.name, entry.playerId);
    const build = document.createElement("div");
    build.setAttribute("role", "list");
    const ids = entry.skillIds || [];
    build.append(...ids.map((id) => skillBadge(id, { role: "listitem" })));
    if (!ids.length) build.textContent = t("modal.noneSkill");
    row.append(name, build);
    return row;
  }));
}

function showGameOver(payload) {
  if (shouldIgnoreSyncEvent(payload)) return;
  tableMusicDirector.finishHand(payload);
  invalidateSkillChoiceIfStale({ force: true, includeDossier: true });
  clearHandSettlement();
  el.leaveConfirmModal.classList.add("hidden");
  state.gameOver = true;
  state.phase = "game_over";
  state.currentTurnPlayerId = null;
  state.validActions = [];
  state.actionDeadline = null;
  state.turnId = null;
  if (Array.isArray(payload.players)) state.players = payload.players;
  lastGameOverPayload = payload;
  if (Array.isArray(payload.loadouts) && payload.loadouts.length) {
    payload.loadouts.forEach((entry) => {
      state.revealedSkillIdsByPlayer[entry.playerId] = uniqueSkillIds(entry.skillIds).slice(0, 4);
    });
  }
  fillGameOverCopy(payload);
  showKeepName(byId("btn-keep-name"), getMe()?.name);
  el.gameOverModal.classList.remove("hidden");
  if (payload.rematch) updateRematch({ rematch: payload.rematch });
  else clearRematch();
  renderState();
  updateAmbientAudio();
  if (!state.settings.music) playTone(payload.winner === state.playerId ? "win" : "lose");
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const hash = await window.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (value) => value.toString(16).padStart(2, "0")).join("");
}

async function verifyHandReveal(payload) {
  const deck = Array.isArray(payload.deck) ? payload.deck : [];
  const codes = deck
    .map((card) => typeof card === "string" ? card : card?.code)
    .filter(Boolean);
  const known = state.commitments.get(payload.handId);
  const validShape =
    codes.length === 52 &&
    new Set(codes).size === 52 &&
    codes.every((code) => /^[SHCD](?:[2-9TJQKA])$/.test(code));
  const commitment = payload.commitment || known?.commitment;
  const metadataMatches =
    known &&
    known.mode === payload.mode &&
    String(known.skillMode || "off") === String(payload.skillMode || known.skillMode || "off") &&
    known.commitment === commitment &&
    typeof payload.nonce === "string";
  if (!window.crypto?.subtle || !validShape || !metadataMatches) {
    recordFairnessCheck(payload.handId, "failed");
    showToast(t("toast.deckFail"), "error");
    return;
  }
  const serialized = codes.join(",");
  const computed = await sha256Hex(
    String(payload.handId) +
      String(payload.mode) +
      String(payload.skillMode || state.skillMode || "off") +
      serialized +
      String(payload.nonce)
  );
  const finalZoneCodes = [
    ...(payload.finalZones?.communityCards || []),
    ...(payload.finalZones?.playerCards || []).flatMap((entry) => entry.cards || []),
    ...(payload.finalZones?.remainingDeck || []),
    ...(payload.burnedCards || []),
    ...(payload.removedCards || []),
  ].map((card) => typeof card === "string" ? card : card?.code).filter(Boolean);
  const needsSkillAudit = String(payload.skillMode || "off") === "abyss";
  const zonesValid = !needsSkillAudit || (
    finalZoneCodes.length === 52 &&
    new Set(finalZoneCodes).size === 52 &&
    finalZoneCodes.every((code) => codes.includes(code))
  );
  const result = computed.toLowerCase() === String(commitment).toLowerCase() && zonesValid
    ? "verified"
    : "failed";
  recordFairnessCheck(payload.handId, result);
  showToast(
    result === "verified" && state.fairnessStatus !== "failed"
      ? t("fairness.ok")
      : result === "verified"
        ? t("fairness.mixed")
        : zonesValid ? t("fairness.fail") : t("fairness.auditFail"),
    result === "verified" && state.fairnessStatus !== "failed" ? "success" : "error"
  );
  (payload.skillActions || []).forEach((entry) => {
    const name = skillCopy(entry.skillId, "name") || entry.skillId;
    logAction(t("feed.audit", { name, status: entry.status || "SUCCESS" }));
  });
  (payload.equippedSkills || []).forEach((entry) => {
    state.revealedSkillIdsByPlayer[entry.playerId] = uniqueSkillIds(entry.skillIds).slice(0, 4);
    const owner = state.players.find((player) => player.playerId === entry.playerId);
    const names = (entry.skillIds || []).map((skillId) => skillCopy(skillId, "name") || skillId);
    if (names.length) logAction(t("feed.buildAudit", { name: displayPlayerName(owner || entry.playerId, entry.playerId), skills: names.join(" / ") }));
  });
  renderSkillHud();
}

function syncPlayers(players) {
  if (Array.isArray(players)) state.players = players;
  renderState();
}


/** Gives a node the colour of a skill's own animation. */
function paintSkill(node, skillId) {
  node.style.setProperty("--skill", window.OverlimitIcons.skillColor(skillId));
  return node;
}

/** A skill as a small square picture; the name goes to the tooltip and to screen readers. */
function skillBadge(skillId, { role = "" } = {}) {
  const badge = document.createElement("span");
  badge.className = "skill-badge";
  badge.dataset.skillId = skillId;
  badge.dataset.tipSkill = skillId;
  badge.innerHTML = window.OverlimitIcons.picture(skillId);
  if (role) badge.setAttribute("role", role);
  badge.setAttribute("aria-label", skillCopy(skillId, "name"));
  return paintSkill(badge, skillId);
}

function formatRoomLane(gameMode, skillMode) {
  const deal = gameMode === GAME_MODE.OVERDRIVE ? t("lobby.overdrive") : t("lobby.standard");
  const skill = skillMode === "abyss" ? t("lobby.overlimitSkills") : t("lobby.noSkills");
  return listJoin([deal, skill]);
}

function loadSuspectedSkillProfiles() {
  try {
    const parsed = JSON.parse(safeStorageGet("localStorage", STORAGE.suspectedSkills, "{}"));
    if (Array.isArray(parsed)) {
      return { legacy: parsed.filter((id) => typeof id === "string") };
    }
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed).map(([key, ids]) => [
        key,
        Array.isArray(ids) ? ids.filter((id) => typeof id === "string").slice(0, 4) : [],
      ])
    );
  } catch (_error) {
    return {};
  }
}

function opponentSkillProfileKey() {
  const opponent = getOpponent();
  if (!state.roomId || !opponent?.playerId) return "";
  return state.roomId + ":" + opponent.playerId;
}

function loadCurrentSuspectedSkillIds() {
  const key = opponentSkillProfileKey();
  if (!key) return [];
  const stored = state.suspectedSkillProfiles?.[key];
  return Array.isArray(stored) ? [...stored] : [];
}

function saveSuspectedSkillIds(ids) {
  const key = opponentSkillProfileKey();
  state.suspectedSkillIds = [...new Set(ids)].slice(0, 4);
  if (!key) return;
  state.suspectedSkillProfiles = {
    ...(state.suspectedSkillProfiles || {}),
    [key]: [...state.suspectedSkillIds],
  };
  safeStorageSet("localStorage", STORAGE.suspectedSkills, JSON.stringify(state.suspectedSkillProfiles));
}

function loadInferredEnergyProfiles() {
  try {
    const parsed = JSON.parse(safeStorageGet("localStorage", STORAGE.inferredEnergy, "{}"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(([, value]) => Number.isFinite(Number(value)))
        .map(([key, value]) => [key, Number(value)])
    );
  } catch (_error) {
    return {};
  }
}

function loadCurrentInferredEnergy() {
  const key = opponentSkillProfileKey();
  if (!key) return null;
  const value = Number(state.inferredEnergyProfiles?.[key]);
  return Number.isFinite(value) ? value : null;
}

function saveCurrentInferredEnergy(raw) {
  const key = opponentSkillProfileKey();
  if (!key) return;
  const text = String(raw ?? "").trim();
  const next = { ...(state.inferredEnergyProfiles || {}) };
  if (text === "") delete next[key];
  else {
    const value = Number(text);
    if (!Number.isFinite(value)) return;
    next[key] = value;
  }
  state.inferredEnergyProfiles = next;
  safeStorageSet("localStorage", STORAGE.inferredEnergy, JSON.stringify(next));
}

function skillDescriptionText(skill) {
  if (state.settings.skillExpertText) {
    return skillCopy(skill, "expertDescription") || t("skill.noDesc");
  }
  return skillCopy(skill, "shortDescription") || t("skill.noDesc");
}

function loadSavedLoadout() {
  try {
    const parsed = JSON.parse(safeStorageGet("localStorage", STORAGE.skillLoadout, "[]"));
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch (_error) {
    return [];
  }
}

function currentSkillBuildLimits() {
  return {
    minEquipped: state.skillConfig.minEquipped ?? 1,
    maxEquipped: state.skillConfig.maxEquipped || 4,
    maxLoad: state.skillConfig.maxLoad || 8,
  };
}

function skillBuildRuleText({ compact = false } = {}) {
  const { minEquipped, maxEquipped, maxLoad } = currentSkillBuildLimits();
  return compact
    ? t("lab.hint", { min: minEquipped, max: maxEquipped, maxLoad })
    : t("lab.rule", { min: minEquipped, max: maxEquipped, maxLoad });
}

function validateLoadoutIds(ids, catalog = state.skillCatalog) {
  const {
    minEquipped: min,
    maxEquipped: max,
    maxLoad,
  } = currentSkillBuildLimits();
  if (!Array.isArray(ids) || ids.length < min || ids.length > max) {
    return { ok: false, load: 0, error: t("lab.countRange", { min, max }) };
  }
  const unique = [...new Set(ids)];
  if (unique.length !== ids.length) return { ok: false, load: 0, error: t("server.duplicateSkill") };
  if (!catalog.length) {
    const error = state.skillCatalogStatus === "error" ? t("lab.catalogFail") : t("lobby.prepLoading");
    return { ok: false, load: 0, error, pendingCatalog: state.skillCatalogStatus !== "error" };
  }
  let load = 0;
  for (const id of unique) {
    const def = catalog.find((skill) => skill.id === id);
    if (!def) return { ok: false, load: 0, error: t("server.unknownSkill") };
    load += def.load || 0;
  }
  if (load > maxLoad) return { ok: false, load, error: t("lab.loadCap", { maxLoad }) };
  return { ok: true, load, skillIds: unique };
}

function isLoadoutConfigured() {
  return validateLoadoutIds(state.savedLoadout).ok;
}

function syncLobbySelection() {
  el.lobbyModeCards.forEach((card) => {
    const selected = card.dataset.lobbyModeCard === state.skillMode;
    card.setAttribute("aria-checked", String(selected));
    card.tabIndex = selected ? 0 : -1;
  });
  const overdrive = state.gameMode === GAME_MODE.OVERDRIVE;
  el.lobbyOverdrive.setAttribute("aria-checked", String(overdrive));
  el.lobbyOverdriveState.textContent = t(overdrive ? "lobby.modifierOn" : "lobby.modifierOff");
  renderLobbyLoadout();
  overdriveBattery?.sync();
}

/** The way into the skill lab. It stays in both modes; only skill matches show the build itself. */
function renderLobbyLoadout() {
  const inPlay = state.skillMode === "abyss";
  const validation = validateLoadoutIds(state.savedLoadout);
  const ready = validation.ok;
  const { maxLoad } = currentSkillBuildLimits();
  el.lobbyLoadout.classList.toggle("is-ready", ready);
  el.lobbyLoadoutSkills.replaceChildren(...(inPlay && ready ? validation.skillIds : []).map((id) => {
    const badge = skillBadge(id);
    badge.classList.add("lobby-skill-pill");
    return badge;
  }));
  el.lobbyLoadoutStatus.textContent = !inPlay ? t("lobby.loadoutClassic")
    : ready ? t("lobby.loadMeter", { load: validation.load, maxLoad })
      : state.skillCatalogStatus === "error" ? t("lobby.prepError")
        : state.skillCatalogStatus !== "ready" ? t("lobby.prepLoading")
          : state.savedLoadout.length ? validation.error : t("lobby.loadoutIncomplete");
}

function getEffectivePlayerName() {
  return String(state.myName || "").trim() || "player1";
}

function setPlayerName(value) {
  state.myName = String(value || "").trim() || "player1";
  safeStorageSet("sessionStorage", STORAGE.playerName, state.myName);
  el.lobbyPlayerName.textContent = state.myName;
  el.lobbyPlayerName.title = state.myName;
}

const lobbyModalReturnFocus = new Map();
function openLobbyModal(modal, input) {
  if (!modal.classList.contains("hidden")) return;
  lobbyModalReturnFocus.set(modal, document.activeElement);
  setModalVisible(modal, true);
  input.focus({ preventScroll: true });
}

function closeLobbyModal(modal, { restoreFocus = true } = {}) {
  setModalVisible(modal, false);
  const fallback = modal === el.nicknameModal ? el.btnEditName : el.btnOpenJoin;
  const opener = lobbyModalReturnFocus.get(modal);
  lobbyModalReturnFocus.delete(modal);
  if (restoreFocus) (opener?.isConnected && !opener.closest(".hidden, [inert]") ? opener : fallback).focus({ preventScroll: true });
}

function openNicknameEditor() {
  el.nicknameInput.value = getEffectivePlayerName();
  openLobbyModal(el.nicknameModal, el.nicknameInput);
  el.nicknameInput.select();
}

const DEFAULT_NAME = "player1";
const keptName = () => safeStorageGet("localStorage", STORAGE.keptName);
/** The name each end-of-match button offers to keep. */
const keepNameChoices = new WeakMap();

function labelKeepName(button) {
  const kept = keptName() === keepNameChoices.get(button);
  button.dataset.i18n = kept ? "keepName.done" : "keepName.button";
  button.textContent = t(button.dataset.i18n);
  button.disabled = kept;
}

/** Sets up the "keep my name" button of an end-of-match panel. */
function showKeepName(button, name) {
  if (!button) return;
  keepNameChoices.set(button, String(name || "").trim() || getEffectivePlayerName());
  labelKeepName(button);
}

function keepName(button) {
  const name = keepNameChoices.get(button);
  if (!name || name === DEFAULT_NAME) return showToast(t("keepName.isDefault", { name: DEFAULT_NAME }), "info");
  if (!safeStorageSet("localStorage", STORAGE.keptName, name)) return showToast(t("keepName.failed"), "error");
  setPlayerName(name);
  labelKeepName(button);
  showToast(t("keepName.saved", { name }), "success");
}

function saveNickname() {
  setPlayerName(el.nicknameInput.value);
  // A kept name follows later edits, or reopening the page would bring the old one back.
  if (keptName()) safeStorageSet("localStorage", STORAGE.keptName, state.myName);
  closeLobbyModal(el.nicknameModal);
}

function openLobbyJoin() {
  openLobbyModal(el.lobbyJoinModal, el.inputRoom);
}

function openSkillLab(pendingAction = null) {
  // The button is locked while the skills load, and some browsers take the focus away from it then.
  if (el.auth.classList.contains("active")) skillLabReturnFocus = document.activeElement === document.body ? el.btnOpenSkillLab : document.activeElement;
  if (pendingAction !== null || !state.pendingRoomAction) state.pendingRoomAction = pendingAction;
  const validation = validateLoadoutIds(state.savedLoadout);
  state.selectedLoadout = validation.ok ? [...state.savedLoadout] : [];
  state.loadoutPresets = loadLoadoutPresets();
  labFocusSkillId = state.selectedLoadout[0] || "";
  if (state.savedLoadout.length && !validation.ok && state.skillCatalogStatus === "ready") {
    showToast(t("lab.duplicate"), "error");
  }
  showScreen("skillLab");
  renderSkillLab();
  requestAnimationFrame(() => {
    if (el.skillLab.classList.contains("active")) el.btnBackSkillLab?.focus({ preventScroll: true });
  });
}

function closeSkillLab() {
  showScreen("auth");
  renderLobbyLoadout();
  requestAnimationFrame(() => {
    if (el.auth.classList.contains("active")) (skillLabReturnFocus?.isConnected ? skillLabReturnFocus : el.btnOpenSkillLab)?.focus({ preventScroll: true });
  });
}

function returnFromSkillLab() {
  state.pendingRoomAction = null;
  closeSkillLab();
}

/** The pictures of all skills, once the lobby has what it needs: about 1.2 MB together. */
function preloadSkillPictures() {
  const later = window.requestIdleCallback ? (task) => window.requestIdleCallback(task, { timeout: 4000 }) : (task) => setTimeout(task, 600);
  later(() => window.OverlimitIcons.preload());
}

async function ensureSkillCatalog() {
  if (state.skillCatalogStatus === "ready" && state.skillCatalog.length) return state.skillCatalog;
  if (skillCatalogPromise) return skillCatalogPromise;
  state.skillCatalogStatus = "loading";
  renderLobbyLoadout();
  skillCatalogPromise = (async () => {
    try {
      const response = await fetch("/api/skills");
      if (!response.ok) throw new Error("skill api failed");
      const data = await response.json();
      const catalog = Array.isArray(data.skills) ? data.skills : [];
      if (!catalog.length) throw new Error("empty skill catalog");
      state.skillCatalog = catalog;
      state.skillCatalogStatus = "ready";
      preloadSkillPictures();
      if (data.config) {
        state.skillConfig = {
          minEquipped: data.config.minEquipped ?? 1,
          maxEquipped: data.config.maxEquipped || 4,
          maxLoad: data.config.maxLoad || 8,
        };
      }
      return state.skillCatalog;
    } catch (_error) {
      state.skillCatalogStatus = "error";
      showToast(t("lab.catalogFail"), "error");
      return [];
    } finally {
      skillCatalogPromise = null;
      renderLobbyLoadout();
    }
  })();
  return skillCatalogPromise;
}

function waitForEndgamePresentation() {
  const pendingFx = endgamePresentationPromise;
  let failSafeTimer = 0;
  let timedOut = false;
  return Promise.race([
    pendingFx,
    new Promise((resolve) => {
      failSafeTimer = setTimeout(() => {
        timedOut = true;
        resolve();
      }, PRESENTATION_FAILSAFE_MS);
    }),
  ]).finally(() => {
    if (failSafeTimer) clearTimeout(failSafeTimer);
    if (timedOut) clearPresentationCoordinator();
  });
}

async function queueHandSettlement(payload) {
  if (shouldIgnoreSyncEvent(payload)) return;
  // Stop special music on the authoritative edge, before any local VFX wait.
  tableMusicDirector.finishHand(payload);
  // Settlement is authoritative and must never sit underneath an obsolete
  // target/dossier surface while a critical presentation finishes.
  closeSkillChoiceModal({ render: false, restoreFocus: false });
  const waitsForEndgame = Boolean(
    payload?.endgameExecutionOverride
    || state.presentationBarrier?.kind === "ENDGAME_EXECUTION"
    || el.flashEndgameKill?.dataset.presentationStatus === "playing"
  );
  // A hand_result is the authoritative release edge. The server never emits it
  // before its bounded barrier expires; the client only has to finish any
  // locally-started tail before revealing the settlement surface.
  releaseLocalPresentationBarrier();
  if (waitsForEndgame) await waitForEndgamePresentation();
  const remainingEffectMs = Math.max(0, allInEffectEndsAt - Date.now());
  if (remainingEffectMs < 120) {
    startHandSettlement(payload);
    return;
  }
  if (delayedHandResultTimer) clearTimeout(delayedHandResultTimer);
  const totalSettleMs = Number(payload.settleMs || HAND_SETTLE_MS);
  delayedHandResultTimer = setTimeout(() => {
    delayedHandResultTimer = 0;
    startHandSettlement({
      ...payload,
      settleMs: totalSettleMs,
    });
  }, remainingEffectMs);
}

const SKILL_TAG_LABELS = Object.freeze({
  ACTIVE: "主动",
  PASSIVE: "被动",
  RESOURCE: "资源系",
  INFORMATION: "情报",
  DEFENSE: "防御",
  CONTROL: "控制",
  SETTLEMENT: "结算修正",
  SECRET: "隐秘",
  HOLE_EDIT: "底牌编辑",
  DECK_EDIT: "牌堆编辑",
  BOARD_EDIT: "公共牌编辑",
  ONCE_PER_HAND: "每手限次",
  PROTOCOL: "协议",
});

const SKILL_PHASE_LABELS = Object.freeze({
  pre_flop: "翻牌前",
  flop: "翻牌",
  turn: "转牌",
  river: "河牌",
  before_turn: "转牌发出前",
  before_river: "河牌发出前",
});

function skillTypeLabel(skill) {
  const tags = new Set(skill?.tags || []);
  if (tags.has("PASSIVE")) return t("skill.passive");
  return t("skill.active");
}

function skillMetaLabels(skill) {
  const meta = [skillTypeLabel(skill), t("skill.load", { load: Number(skill.load || 0) })];
  const cost = skillCostText(skill);
  if (cost) meta.push(t("skill.energy", { cost }));
  (skill.tags || []).forEach((tag) => {
    const label = skillTagLabel(tag);
    if (label && !meta.includes(label) && ![t("skill.tagActive"), t("skill.tagPassive")].includes(label)) meta.push(label);
  });
  return meta;
}

/** When it can be used, how often, under what conditions and who gets to know, as <dt>/<dd> pairs. */
function skillRuleRows(skill) {
  const phases = (skill.allowedPhases || []).map((phase) => skillPhaseLabel(phase) || phase);
  const limits = [];
  if (skill.maxUsesPerHand != null) limits.push(t("skill.perHand", { count: skill.maxUsesPerHand }));
  if (skill.maxUsesPerGame != null) limits.push(t("skill.perGame", { count: skill.maxUsesPerGame }));
  const conditions = [];
  if (skill.requiresActionTurn) conditions.push(t("skill.yourTurnOnly"));
  if (skill.requiresFirstSkillEvent) conditions.push(t("skill.firstEvent"));
  if (skill.canBeCountered === false) conditions.push(t("skill.uncounterable"));
  return [
    [t("skill.timing"), phases.length ? phases.join(" / ") : skillTypeLabel(skill) === t("skill.passive") ? t("skill.autoWhen") : t("skill.specialWindow")],
    [t("skill.limits"), limits.length ? listJoin(limits, "semicolon") : t("skill.onlyLimits")],
    [t("skill.reqs"), conditions.length ? listJoin(conditions, "semicolon") : t("skill.noExtra")],
    [t("skill.visibility"), skill.visibility === "SECRET" ? t("skill.secretVis") : skill.visibility === "MIXED" ? t("skill.mixedVis") : t("skill.publicVis")],
  ].flatMap(([term, value]) => {
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = term;
    dd.textContent = value;
    return [dt, dd];
  });
}

/** "6/7" when the price depends on the target, "" for a passive skill that costs nothing. */
function skillCostText(skill) {
  if (skill?.energyCosts) return Object.values(skill.energyCosts).join("/");
  const passive = (skill?.tags || []).includes("PASSIVE");
  return passive && !Number(skill?.energyCost) ? "" : String(Number(skill?.energyCost || 0));
}

function syncSkillPreviewModeButtons() {
  [[el.btnSkillPreviewNovice, !state.settings.skillExpertText], [el.btnSkillPreviewExpert, Boolean(state.settings.skillExpertText)]].forEach(([button, on]) => {
    button?.classList.toggle("is-active", on);
    button?.setAttribute("aria-pressed", String(on));
  });
}

function closeSkillPreview() {
  if (!el.skillPreviewModal || el.skillPreviewModal.classList.contains("hidden")) return;
  setModalVisible(el.skillPreviewModal, false);
  previewingSkill = null;
  const target = skillPreviewReturnFocus;
  skillPreviewReturnFocus = null;
  if (target?.isConnected) target.focus();
}

function showSkillPreview(skill, trigger) {
  if (!skill || !el.skillPreviewModal) return;
  previewingSkill = skill;
  skillPreviewReturnFocus = trigger || document.activeElement;
  el.skillPreviewTitle.textContent = skillCopy(skill, "name") || skill.id || t("skill.preview");
  el.skillPreviewIcon.innerHTML = window.OverlimitIcons.picture(skill.id);
  paintSkill(el.skillPreviewIcon, skill.id);
  el.skillPreviewDescription.textContent = skillDescriptionText(skill);
  el.skillPreviewDescription.classList.toggle("is-expert", Boolean(state.settings.skillExpertText));
  el.skillPreviewMeta.textContent = "";
  syncSkillPreviewModeButtons();

  skillMetaLabels(skill).forEach((label) => {
    const chip = document.createElement("span");
    chip.textContent = label;
    el.skillPreviewMeta.appendChild(chip);
  });

  el.skillPreviewRules.replaceChildren(...skillRuleRows(skill));

  setModalVisible(el.skillPreviewModal, true);
  el.btnCloseSkillPreview?.focus();
}

function createSkillZoomButton(skill) {
  const zoom = document.createElement("button");
  zoom.type = "button";
  zoom.className = "skill-zoom-button";
  zoom.setAttribute("aria-label", t("skill.zoom", { name: skillCopy(skill, "name") }));
  zoom.innerHTML = window.OverlimitIcons.ui("info");
  zoom.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    showSkillPreview(state.skillCatalog.find((entry) => entry.id === skill.id) || skill, zoom);
  });
  return zoom;
}

/** What every card of a skill shows besides its name: load as segments, energy, and the picture. */
function skillCardFace(skill) {
  const [load, energy, art] = ["load", "energy", "art"].map((part) => {
    const node = document.createElement("span");
    node.className = `skill-card-${part}`;
    node.setAttribute("aria-hidden", "true");
    return node;
  });
  load.innerHTML = "<i></i>".repeat(Number(skill.load) || 0);
  writeCardEnergy(energy, skill);
  art.innerHTML = window.OverlimitIcons.picture(skill.id);
  return [load, energy, art];
}

function writeCardEnergy(node, skill) {
  const cost = skillCostText(skill);
  const text = cost || t("intel.passive");
  if (node.dataset.text === text) return;
  node.dataset.text = text;
  node.classList.toggle("is-passive", !cost);
  node.innerHTML = cost ? window.OverlimitIcons.ui("bolt") : "";
  node.append(text);
}

function createSkillCatalogCard(skill, { selected = false, disabled = false, onSelect } = {}) {
  const card = document.createElement("article");
  card.className = "skill-card load-" + skill.load;
  card.dataset.skillId = skill.id;
  card.setAttribute("role", "group");
  paintSkill(card, skill.id);

  const select = document.createElement("button");
  select.type = "button";
  select.className = "skill-card-select";
  select.disabled = disabled;
  const name = document.createElement("strong");
  const cost = document.createElement("small");
  const description = document.createElement("span");
  description.className = "skill-card-copy skill-card-catalog-summary";
  select.append(...skillCardFace(skill), name, cost, description);
  if (typeof onSelect === "function") select.addEventListener("click", onSelect);

  const selectedMark = document.createElement("span");
  selectedMark.className = "skill-selection-mark";
  selectedMark.setAttribute("aria-hidden", "true");
  selectedMark.textContent = t("lab.selectedMark");

  card.append(select, selectedMark, createSkillZoomButton(skill));
  updateSkillCatalogCard(card, skill, selected);
  return card;
}

function updateSkillCatalogCard(card, skill, selected, blocked = "") {
  const displayName = skillCopy(skill, "name");
  const select = card.querySelector(".skill-card-select");
  const cost = skillCostText(skill);
  const writeText = (node, value) => { if (node && node.textContent !== value) node.textContent = value; };
  card.setAttribute("aria-label", t("lab.cardAria", { name: displayName }));
  card.classList.toggle("selected", selected);
  // A skill that no longer fits steps back and says why, instead of refusing the click.
  card.classList.toggle("is-blocked", Boolean(blocked));
  select.setAttribute("aria-pressed", selected ? "true" : "false");
  select.setAttribute("aria-label", [selected ? t("lab.unequip", { name: displayName }) : t("lab.equip", { name: displayName }), blocked].filter(Boolean).join(listSeparator()));
  writeText(select.querySelector("strong"), displayName);
  writeText(select.querySelector("small"), listJoin([t("skill.load", { load: skill.load }), cost ? t("skill.energy", { cost }) : t("skill.passive")]));
  writeText(select.querySelector(".skill-card-copy"), skillCopy(skill, "catalogSummary"));
  writeCardEnergy(select.querySelector(".skill-card-energy"), skill);
  writeText(card.querySelector(".skill-selection-mark"), t("lab.selectedMark"));
  card.querySelector(".skill-zoom-button").setAttribute("aria-label", t("skill.zoom", { name: displayName }));
}

const skillLabCardNodes = new Map();
let skillLabReturnFocus = null;

function toggleLabSkill(skillId) {
  const index = state.selectedLoadout.indexOf(skillId);
  labFocusSkillId = skillId;
  if (index >= 0) state.selectedLoadout.splice(index, 1);
  else {
    const blocked = loadoutBlockReason(skillId);
    if (blocked) {
      showToast(blocked, "error");
      renderLabDetail();
      return;
    }
    state.selectedLoadout.push(skillId);
  }
  renderSkillLab();
}

/** Why this skill cannot join the build right now, or "" when it can. */
function loadoutBlockReason(skillId, ids = state.selectedLoadout) {
  if (ids.includes(skillId)) return "";
  const { maxEquipped, maxLoad } = currentSkillBuildLimits();
  if (ids.length >= maxEquipped) return t("lab.maxCount", { max: maxEquipped });
  const left = maxLoad - loadoutLoad(ids);
  return loadoutLoad([skillId]) > left ? t("lab.blockedLoad", { left }) : "";
}

// Hands that are rare even to win with once overdrive starts dealing big ones.
const OVERDRIVE_DEAD_PROTOCOLS = new Set(["PROTOCOL_HIGH_CARD", "PROTOCOL_PAIR", "PROTOCOL_TWO_PAIR", "PROTOCOL_TRIPS"]);
let labFocusSkillId = "";

function renderLabDetail() {
  const node = el.labDetail;
  const skill = state.skillCatalog.find((entry) => entry.id === labFocusSkillId)
    || state.skillCatalog.find((entry) => entry.id === state.selectedLoadout[0])
    || visibleSkillLabCatalog()[0];
  if (!node || !skill) return;
  const expert = Boolean(state.settings.skillExpertText);
  const head = document.createElement("div");
  head.className = "lab-detail-head";
  const title = document.createElement("div");
  const name = document.createElement("strong");
  name.textContent = skillCopy(skill, "name");
  const meta = document.createElement("small");
  meta.textContent = listJoin(skillMetaLabels(skill).slice(0, 3));
  title.append(name, meta);
  const badge = skillBadge(skill.id);
  delete badge.dataset.tipSkill;
  badge.setAttribute("aria-hidden", "true");
  head.append(badge, title);
  const copy = document.createElement("p");
  copy.className = "lab-detail-copy";
  copy.textContent = skillDescriptionText(skill);
  const parts = [head, copy];
  if (state.gameMode === GAME_MODE.OVERDRIVE && OVERDRIVE_DEAD_PROTOCOLS.has(skill.id)) {
    const warning = document.createElement("p");
    warning.className = "lab-detail-warning";
    warning.textContent = t("lab.overdriveProtocol");
    parts.push(warning);
  }
  const depth = document.createElement("div");
  depth.className = "segmented";
  depth.setAttribute("role", "group");
  depth.setAttribute("aria-label", t("modal.skillDetail"));
  depth.append(...[["common.novice", false], ["common.expert", true]].map(([key, value]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = t(key);
    button.setAttribute("aria-pressed", String(expert === value));
    button.addEventListener("click", () => {
      state.settings.skillExpertText = value;
      saveSettings();
      renderLabDetail();
      node.querySelector('.segmented [aria-pressed="true"]')?.focus({ preventScroll: true });
    });
    return button;
  }));
  const rules = document.createElement("dl");
  rules.className = "skill-preview-rules";
  rules.append(...skillRuleRows(skill));
  parts.push(depth, rules);
  node.replaceChildren(...parts);
  node.scrollTop = 0;
}

function renderLabBuild(load) {
  const { maxEquipped, maxLoad } = currentSkillBuildLimits();
  const shown = new Set([...el.labSlots.querySelectorAll("[data-skill-id]")].map((slot) => slot.dataset.skillId));
  el.labSlots.replaceChildren(...Array.from({ length: maxEquipped }, (_unused, index) => {
    const id = state.selectedLoadout[index];
    const item = document.createElement("li");
    const slot = document.createElement(id ? "button" : "div");
    slot.className = "lab-slot " + (id ? "is-filled" : "is-empty");
    slot.classList.toggle("is-new", Boolean(id) && !shown.has(id));
    const art = document.createElement("span");
    art.className = "lab-slot-art";
    art.innerHTML = id ? window.OverlimitIcons.picture(id) : window.OverlimitIcons.ui("plus");
    const name = document.createElement("span");
    name.className = "lab-slot-name";
    name.textContent = id ? skillCopy(id, "name") : t("lab.slotEmpty");
    slot.append(art, name);
    if (id) {
      paintSkill(slot, id);
      slot.type = "button";
      slot.dataset.skillId = id;
      slot.setAttribute("aria-label", t("lab.unequip", { name: skillCopy(id, "name") }));
      const remove = document.createElement("span");
      remove.className = "lab-slot-remove";
      remove.innerHTML = window.OverlimitIcons.ui("close");
      slot.append(remove);
      slot.addEventListener("click", () => {
        toggleLabSkill(id);
        (el.labSlots.querySelectorAll("button")[index] || skillLabCardNodes.get(id)?.querySelector(".skill-card-select"))?.focus({ preventScroll: true });
      });
    }
    item.append(slot);
    return item;
  }));
  // One segment per point of load, in the colour of the skill that uses it.
  const owners = state.selectedLoadout.flatMap((id) => Array(loadoutLoad([id])).fill(id));
  el.labLoadBar.replaceChildren(...Array.from({ length: maxLoad }, (_unused, index) => {
    const segment = document.createElement("i");
    if (owners[index]) {
      segment.className = "is-on";
      paintSkill(segment, owners[index]);
    }
    return segment;
  }));
  if (el.labLoadMeter) el.labLoadMeter.textContent = t("lab.meter", { load, maxLoad });
}

// Three builds can be kept side by side; the active one is the build that is played.
const LOADOUT_PRESET_COUNT = 3;
function loadLoadoutPresets() {
  let stored = null;
  try { stored = JSON.parse(safeStorageGet("localStorage", STORAGE.loadoutPresets, "null")); } catch (_error) { stored = null; }
  const clean = (ids) => (Array.isArray(ids) ? uniqueSkillIds(ids).slice(0, 4) : []);
  const builds = Array.from({ length: LOADOUT_PRESET_COUNT }, (_unused, index) => clean(stored?.builds?.[index]));
  const active = Math.min(LOADOUT_PRESET_COUNT - 1, Math.max(0, Math.trunc(Number(stored?.active)) || 0));
  // The saved build is the truth: older versions only knew that one.
  builds[active] = clean(state.savedLoadout);
  return { active, builds };
}

function saveLoadoutPresets(presets) {
  safeStorageSet("localStorage", STORAGE.loadoutPresets, JSON.stringify(presets));
}

function renderLabPresets() {
  const { active } = state.loadoutPresets;
  el.labPresets.replaceChildren(...state.loadoutPresets.builds.map((_build, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(index === active));
    button.tabIndex = index === active ? 0 : -1;
    button.textContent = t("lab.preset", { n: index + 1 });
    button.addEventListener("click", () => chooseLoadoutPreset(index));
    return button;
  }));
}

function chooseLoadoutPreset(index) {
  const { active, builds } = state.loadoutPresets;
  if (index === active) return;
  builds[active] = [...state.selectedLoadout];
  state.loadoutPresets.active = index;
  state.selectedLoadout = builds[index].filter((id) => state.skillCatalog.some((skill) => skill.id === id));
  labFocusSkillId = state.selectedLoadout[0] || "";
  renderSkillLab();
  el.labPresets.children[index]?.focus({ preventScroll: true });
}

const SKILL_LAB_FILTERS = Object.freeze([
  { id: "all", labelKey: "lab.filterAll" },
  { id: "intel", label: "情报", labelKey: "lab.filterIntel", tags: ["INFORMATION"] },
  {
    id: "attack",
    labelKey: "lab.filterOffense",
    ids: ["BLOOD_BATTLE", "DESPERATION", "DEAD_END", "ENDGAME", "PROBE", "INTIMIDATION"],
  },
  {
    id: "defense",
    labelKey: "lab.filterDefense",
    tags: ["DEFENSE"],
    ids: ["COUNTER", "FAIRNESS", "DISGUISE"],
  },
  { id: "resource", labelKey: "lab.filterResource", tags: ["RESOURCE"] },
  { id: "edit", labelKey: "lab.filterEdit", tags: ["HOLE_EDIT", "DECK_EDIT", "BOARD_EDIT"] },
  { id: "protocol", label: "协议", labelKey: "lab.filterProtocol", tags: ["PROTOCOL"] },
]);

function isProtocolCatalogSkill(skill) {
  return Boolean(
    skill?.tags?.includes("PROTOCOL") || String(skill?.id || "").startsWith("PROTOCOL_")
  );
}

function compareSkillLabOrder(a, b) {
  const protocolDelta = Number(isProtocolCatalogSkill(a)) - Number(isProtocolCatalogSkill(b));
  if (protocolDelta) return protocolDelta;
  const loadDelta = Number(a?.load || 0) - Number(b?.load || 0);
  if (loadDelta) return loadDelta;
  const locale = currentLocale() === "en-US" ? "en" : "zh-CN";
  return String(skillCopy(a, "name") || a?.id || "").localeCompare(String(skillCopy(b, "name") || b?.id || ""), locale);
}

function skillMatchesLabFilter(skill, filterId) {
  const filter = SKILL_LAB_FILTERS.find((entry) => entry.id === filterId) || SKILL_LAB_FILTERS[0];
  if (!filter || filter.id === "all") return true;
  const tags = new Set(skill?.tags || []);
  if ((filter.tags || []).some((tag) => tags.has(tag))) return true;
  return (filter.ids || []).includes(skill?.id);
}

function visibleSkillLabCatalog(catalog = state.skillCatalog) {
  return [...(Array.isArray(catalog) ? catalog : [])]
    .filter((skill) => skillMatchesLabFilter(skill, state.skillLabFilter || "all"))
    .sort(compareSkillLabOrder);
}

function renderSkillLabFilters() {
  if (!el.skillLabFilters) return;
  const active = state.skillLabFilter || "all";
  if (el.skillLabFilters.dataset.ready !== "1") {
    el.skillLabFilters.textContent = "";
    SKILL_LAB_FILTERS.forEach((filter) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "skill-lab-filter";
      button.dataset.skillFilter = filter.id;
      button.textContent = t(filter.labelKey);
      button.setAttribute("aria-label", t("lab.filterAria", { label: t(filter.labelKey) }));
      button.addEventListener("click", () => {
        if (state.skillLabFilter === filter.id) return;
        state.skillLabFilter = filter.id;
        renderSkillLab();
        if (el.skillLabCatalog) el.skillLabCatalog.scrollTop = 0;
      });
      el.skillLabFilters.appendChild(button);
    });
    el.skillLabFilters.dataset.ready = "1";
  }
  el.skillLabFilters.querySelectorAll("[data-skill-filter]").forEach((button) => {
    const filter = SKILL_LAB_FILTERS.find((entry) => entry.id === button.dataset.skillFilter);
    if (filter) {
      button.textContent = t(filter.labelKey);
      button.setAttribute("aria-label", t("lab.filterAria", { label: t(filter.labelKey) }));
    }
    const on = button.dataset.skillFilter === active;
    button.classList.toggle("is-active", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

function renderSkillLab() {
  if (!el.skillLabCatalog) return;
  renderSkillLabFilters();
  const validation = validateLoadoutIds(state.selectedLoadout);
  const load = loadoutLoad(state.selectedLoadout);
  const selectedNames = state.selectedLoadout
    .map((id) => skillCopy(id, "name"))
    .filter(Boolean);
  if (el.skillLabHint) el.skillLabHint.textContent = skillBuildRuleText({ compact: true });
  renderLabPresets();
  renderLabBuild(load);
  renderLabDetail();
  if (el.skillLabStatus) {
    const wrong = !validation.ok && state.selectedLoadout.length > 0;
    el.skillLabStatus.textContent = wrong ? validation.error || skillBuildRuleText()
      : selectedNames.length ? t("lab.status") : skillBuildRuleText();
    el.skillLabStatus.classList.toggle("is-wrong", wrong);
  }
  if (el.btnSaveLoadout) el.btnSaveLoadout.disabled = !validation.ok;
  const scrollTop = el.skillLabCatalog.scrollTop;
  const focused = el.skillLabCatalog.contains(document.activeElement) ? document.activeElement : null;
  const catalog = visibleSkillLabCatalog();
  const visibleIds = new Set(catalog.map((skill) => skill.id));
  for (const child of [...el.skillLabCatalog.children]) {
    if (!visibleIds.has(child.dataset.skillId)) child.remove();
  }
  for (const [id] of skillLabCardNodes) {
    if (!state.skillCatalog.some((skill) => skill.id === id)) skillLabCardNodes.delete(id);
  }
  if (!catalog.length) {
    if (state.skillCatalog.length) {
      const empty = document.createElement("p");
      empty.className = "skill-lab-filter-empty";
      empty.textContent = t("lab.emptyFilter");
      el.skillLabCatalog.appendChild(empty);
    }
    return;
  }
  let cursor = el.skillLabCatalog.firstElementChild;
  for (const skill of catalog) {
    let card = skillLabCardNodes.get(skill.id);
    if (!card) {
      card = createSkillCatalogCard(skill, { onSelect: () => toggleLabSkill(skill.id) });
      skillLabCardNodes.set(skill.id, card);
    }
    updateSkillCatalogCard(card, skill, state.selectedLoadout.includes(skill.id), loadoutBlockReason(skill.id));
    if (card !== cursor) el.skillLabCatalog.insertBefore(card, cursor);
    cursor = card.nextElementSibling;
  }
  if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
  el.skillLabCatalog.scrollTop = scrollTop;
}

function saveLoadoutFromLab() {
  const validation = validateLoadoutIds(state.selectedLoadout);
  if (!validation.ok) return showToast(validation.error || t("lab.invalid"), "error");
  state.savedLoadout = [...validation.skillIds];
  safeStorageSet("localStorage", STORAGE.skillLoadout, JSON.stringify(state.savedLoadout));
  state.loadoutPresets.builds[state.loadoutPresets.active] = [...state.savedLoadout];
  saveLoadoutPresets(state.loadoutPresets);
  renderLobbyLoadout();
  showToast(t("lab.saved"), "success");
  const pending = state.pendingRoomAction;
  state.pendingRoomAction = null;
  closeSkillLab();
  if (pending) {
    if (pending.type === "match") startMatchAction(pending.gameMode, pending.skillMode);
    else startRoomAction(pending.type, pending.gameMode, pending.skillMode);
  }
}

function requireLoadoutForSkillMode(skillMode, pendingAction) {
  if (skillMode !== "abyss") return true;
  if (isLoadoutConfigured()) return true;
  if (!beginUiRequest("room", 5000)) return false;
  state.pendingRoomAction = pendingAction;
  showToast(t("lab.needCustom"), "error");
  ensureSkillCatalog()
    .then((catalog) => {
      if (catalog.length) openSkillLab(state.pendingRoomAction || pendingAction);
    })
    .finally(() => endUiRequest("room"));
  return false;
}

function laneLabel(gameMode, skillMode) {
  return formatRoomLane(gameMode, skillMode);
}

function stopMatchWaitTimer() {
  if (state.matchWaitRaf) cancelAnimationFrame(state.matchWaitRaf);
  state.matchWaitRaf = 0;
}

function updateMatchWaitTimer() {
  if (!state.matching || !state.matchQueuedAt) return;
  const seconds = Math.floor((Date.now() - state.matchQueuedAt) / 1000);
  if (el.matchWaitSeconds) el.matchWaitSeconds.textContent = String(seconds);
  state.matchWaitRaf = requestAnimationFrame(updateMatchWaitTimer);
}

function openMatchQueueUi(gameMode, skillMode) {
  state.matching = true;
  state.matchQueueGameMode = gameMode || state.gameMode;
  state.matchQueueSkillMode = skillMode || state.skillMode;
  if (el.matchQueueLane) el.matchQueueLane.textContent = laneLabel(state.matchQueueGameMode, state.matchQueueSkillMode);
  setModalVisible(el.matchQueueModal, true);
  setModalVisible(el.matchContinueModal, false);
  syncModalIsolation();
  stopMatchWaitTimer();
  updateMatchWaitTimer();
}

function closeMatchQueueUi() {
  state.matching = false;
  state.matchQueuedAt = 0;
  state.matchEntryId = "";
  state.matchSocketId = "";
  state.matchSessionEndsAt = 0;
  stopMatchWaitTimer();
  setModalVisible(el.matchQueueModal, false);
  setModalVisible(el.matchContinueModal, false);
  syncModalIsolation();
}

function stopMatchInviteTimer() {
  if (state.matchInviteRaf) cancelAnimationFrame(state.matchInviteRaf);
  state.matchInviteRaf = 0;
}

function closeMatchInviteModal() {
  state.pendingMatchInvite = null;
  stopMatchInviteTimer();
  setModalVisible(el.matchInviteModal, false);
  syncModalIsolation();
}

function updateMatchInviteCountdown() {
  const invite = state.pendingMatchInvite;
  if (!invite) return;
  const remainingMs = Math.max(0, invite.expiresAt - Date.now());
  if (el.matchInviteSeconds) {
    el.matchInviteSeconds.textContent = String(Math.ceil(remainingMs / 1000));
  }
  if (remainingMs <= 0) {
    closeMatchInviteModal();
    return;
  }
  state.matchInviteRaf = requestAnimationFrame(updateMatchInviteCountdown);
}

function fillMatchInviteText() {
  const invite = state.pendingMatchInvite;
  if (!invite || !el.matchInviteText) return;
  el.matchInviteText.textContent = t("modal.inviteSwitch", {
    lane: laneLabel(invite.targetGameMode, invite.targetSkillMode),
    opponent: invite.opponentName ? t("modal.inviteOpponent", { name: invite.opponentName }) : "",
  });
}

function openMatchInviteModal(payload) {
  state.pendingMatchInvite = {
    inviteId: payload.inviteId,
    targetGameMode: payload.targetGameMode,
    targetSkillMode: payload.targetSkillMode,
    opponentName: payload.opponentName || "",
    expiresAt: Number(payload.expiresAt || Date.now() + 6000),
  };
  fillMatchInviteText();
  setModalVisible(el.matchInviteModal, true);
  syncModalIsolation();
  stopMatchInviteTimer();
  updateMatchInviteCountdown();
}

function cancelMatchmaking({ silent = false } = {}) {
  if (!state.matching && !state.matchQueuedAt) return;
  if (socket.connected && state.matching) {
    socket.emit("match:cancel");
  }
  closeMatchQueueUi();
  closeMatchInviteModal();
  endUiRequest("match");
    if (!silent) showToast(t("toast.matchCancel"), "success");
}

function askToKeepMatching() {
  stopMatchWaitTimer();
  closeMatchInviteModal();
  setModalVisible(el.matchQueueModal, false);
  setModalVisible(el.matchContinueModal, true);
  syncModalIsolation();
}

function sendMatchQueue(gameMode, skillMode) {
  socket.emit("match:queue", {
    playerName: getEffectivePlayerName(),
    playerId: state.playerId,
    reconnectToken: state.reconnectToken || undefined,
    gameMode,
    skillMode,
    // 跨邀进技能局需要双方有效构筑；与当前所选赛道无关
    hasSkillLoadout: isLoadoutConfigured(),
    // 重连后再排队时带上原来的编号：断线期间已经配好对手的话，服务器直接送我们回那一桌
    resumeEntryId: state.matchEntryId || undefined,
  });
}

// 服务器在断线时就把我们移出了队列。连接恢复后接着排，等待时间照算；
// 这一轮 60 秒已经过完的话，先问人还在不在，和一直在线时一样。
function resumeMatchQueue() {
  if (Date.now() >= state.matchSessionEndsAt) askToKeepMatching();
  else sendMatchQueue(state.matchQueueGameMode, state.matchQueueSkillMode);
}

function startMatchAction(gameMode, skillMode) {
  setMode(gameMode);
  setSkillMode(skillMode);
  if (!requireLoadoutForSkillMode(skillMode, { type: "match", gameMode, skillMode })) return;
  if (!beginRealtimeRequest("match", 7000)) return;

  prepareManualRoomRequest();
  state.autoLoadoutSubmitted = false;
  setPlayerName(getEffectivePlayerName());
  // 入队成功后再离开大厅态，避免入队失败时卡在非大厅状态
  sendMatchQueue(state.gameMode, state.skillMode);
}

function startRoomAction(type, gameMode, skillMode) {
  if (state.matching) cancelMatchmaking({ silent: true });
  setMode(gameMode);
  setSkillMode(skillMode);
  if (!requireLoadoutForSkillMode(skillMode, { type, gameMode, skillMode })) return;
  if (!beginRealtimeRequest("room", 7000)) return;

  prepareManualRoomRequest();
  state.autoLoadoutSubmitted = false;
  setPlayerName(getEffectivePlayerName());
  state.atLobby = false;
  if (type === "solo") {
    socket.emit("create_solo_room", {
      playerName: getEffectivePlayerName(),
      playerId: state.playerId,
      reconnectToken: state.reconnectToken || undefined,
      gameMode: state.gameMode,
      skillMode: state.skillMode,
    });
    return;
  }
  socket.emit("create_room", {
    password: null,
    playerName: getEffectivePlayerName(),
    playerId: state.playerId,
    reconnectToken: state.reconnectToken || undefined,
    gameMode: state.gameMode,
    skillMode: state.skillMode,
    locale: currentLocale(),
  });
}

function openJoinPasswordModal(roomId, watch = false) {
  closeLobbyModal(el.lobbyJoinModal, { restoreFocus: false });
  state.pendingJoinRoomId = roomId;
  state.pendingJoinWatch = watch;
  if (el.modalJoinPassword) el.modalJoinPassword.value = "";
  setModalVisible(el.joinPasswordModal, true);
  el.modalJoinPassword?.focus();
}

function closeJoinPasswordModal() {
  setModalVisible(el.joinPasswordModal, false);
  state.pendingJoinRoomId = null;
  openLobbyJoin();
}

function confirmJoinWithPassword() {
  const roomId = state.pendingJoinRoomId || (el.inputRoom.value || "").trim().toUpperCase();
  const password = (el.modalJoinPassword?.value || "").trim();
    if (!roomId) return showToast(t("toast.needRoom"), "error");
    if (!password) return showToast(t("toast.needPassword"), "error");
  if (!beginRealtimeRequest("room", 7000)) return;
  setModalVisible(el.joinPasswordModal, false);
  if (state.pendingJoinWatch) {
    window.OverlimitMultiTable.join(roomId, password, { watch: true });
    return;
  }
  prepareManualRoomRequest();
  state.autoLoadoutSubmitted = false;
  setPlayerName(getEffectivePlayerName());
  state.atLobby = false;
  emitJoin(roomId, password);
}

function maybeAutoSubmitLoadout() {
  if (state.skillMode !== "abyss") return;
  if (!["waiting", "drafting"].includes(state.phase || "waiting")) return;
  if (!isLoadoutConfigured()) return;
  const me = getMe();
  if (me?.skills?.loadoutConfirmed) return;
  if (state.autoLoadoutSubmitted) return;
  if (!beginRealtimeRequest("loadout", 5000)) return;
  state.selectedLoadout = [...state.savedLoadout];
  state.autoLoadoutSubmitted = true;
  socket.emit("skill:loadout:set", { skillIds: state.savedLoadout });
}

el.lobbyModeCards.forEach((card) => {
  card.addEventListener("click", () => setSkillMode(card.dataset.lobbyModeCard));
  card.addEventListener("keydown", (event) => {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return; // Native buttons handle Enter and Space once.
    event.preventDefault();
    if (event.repeat) return;
    const cards = el.lobbyModeCards;
    const direction = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1;
    const index = event.key === "Home" ? 0 : event.key === "End" ? cards.length - 1
      : (cards.indexOf(card) + direction + cards.length) % cards.length;
    const next = cards[index];
    setSkillMode(next.dataset.lobbyModeCard);
    next.focus({ preventScroll: true });
  });
});
overdriveBattery = window.OverlimitBattery.create({
  row: el.lobbyOverdrive,
  host: el.lobbyOverdrive.closest(".lobby-play"),
  target: byId("btn-find-match"),
  card: () => el.lobbyModeCards.find((card) => card.dataset.lobbyModeCard === state.skillMode),
  rim: el.worldTable,
  allowed: () => state.settings.animation !== "low",
  audio: () => ({ context: Number(state.settings.sfx) > 0 ? ensureAudioContext() : null, volume: Number(state.settings.sfx) }),
});
el.lobbyOverdrive.addEventListener("click", () => {
  setMode(state.gameMode === GAME_MODE.OVERDRIVE ? GAME_MODE.STANDARD : GAME_MODE.OVERDRIVE);
  overdriveBattery.play(state.gameMode === GAME_MODE.OVERDRIVE);
});
el.lobbyActions.forEach((button) => {
  button.addEventListener("click", () => {
    if (state.uiPending.room || state.uiPending.match) return;
    const { gameMode, skillMode } = state;
    const action = button.dataset.roomAction;
    if (action === "match") startMatchAction(gameMode, skillMode);
    else if (action === "create") window.OverlimitMultiTable.openDuelCreate();
    else startRoomAction(action, gameMode, skillMode);
  });
});
el.btnEditName.addEventListener("click", openNicknameEditor);
el.btnSaveName.addEventListener("click", saveNickname);
["btn-keep-name", "btn-mt-keep-name"].forEach((id) => {
  byId(id)?.addEventListener("click", (event) => keepName(event.currentTarget));
});
el.btnCloseName.addEventListener("click", () => closeLobbyModal(el.nicknameModal));
el.nicknameInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.isComposing) return;
  event.preventDefault();
  if (!event.repeat) saveNickname();
});
el.btnOpenJoin.addEventListener("click", openLobbyJoin);
el.btnCloseJoin.addEventListener("click", () => closeLobbyModal(el.lobbyJoinModal));
[el.nicknameModal, el.lobbyJoinModal].forEach((modal) => {
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeLobbyModal(modal);
  });
});
el.btnMatchCancel?.addEventListener("click", () => cancelMatchmaking());
el.btnMatchContinue?.addEventListener("click", () => {
  if (!beginRealtimeRequest("match", 7000)) return;
  setModalVisible(el.matchContinueModal, false);
  state.matchSessionEndsAt = 0;
  // 断线重连过的话，服务器的队列里已经没有我们，要重新排
  if (state.matchSocketId === socket.id) socket.emit("match:continue");
  else sendMatchQueue(state.matchQueueGameMode, state.matchQueueSkillMode);
});
el.btnMatchStop?.addEventListener("click", () => cancelMatchmaking());
el.btnMatchAccept?.addEventListener("click", () => {
  const invite = state.pendingMatchInvite;
  if (!invite) return;
  if (!beginRealtimeRequest("match", 4000)) return;
  socket.emit("match:invite:accept", { inviteId: invite.inviteId });
  closeMatchInviteModal();
});
el.btnMatchDecline?.addEventListener("click", () => {
  const invite = state.pendingMatchInvite;
  if (!invite) return;
  if (!beginRealtimeRequest("match", 4000)) return;
  socket.emit("match:invite:decline", { inviteId: invite.inviteId });
  closeMatchInviteModal();
});
el.btnJoin.addEventListener("click", () => {
  if (state.matching) cancelMatchmaking({ silent: true });
  const roomId = (el.inputRoom.value || "").trim().toUpperCase();
  if (!roomId) return showToast(t("toast.needRoom"), "error");
  if (!beginRealtimeRequest("room", 7000)) return;
  prepareManualRoomRequest();
  state.autoLoadoutSubmitted = false;
  state.pendingJoinRoomId = roomId;
  setPlayerName(getEffectivePlayerName());
  state.atLobby = false;
  emitJoin(roomId, null);
});
el.btnJoinWatch.addEventListener("click", () => {
  if (state.matching) cancelMatchmaking({ silent: true });
  const roomId = (el.inputRoom.value || "").trim().toUpperCase();
  if (!roomId) return showToast(t("toast.needRoom"), "error");
  if (!beginRealtimeRequest("room", 7000)) return;
  window.OverlimitMultiTable.join(roomId, null, { watch: true });
});
el.inputRoom?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.isComposing) return;
  event.preventDefault();
  if (!event.repeat) el.btnJoin.click();
});
el.btnJoinPasswordConfirm?.addEventListener("click", confirmJoinWithPassword);
el.btnJoinPasswordCancel?.addEventListener("click", () => {
  closeJoinPasswordModal();
  state.atLobby = true;
  showScreen("auth");
});
el.modalJoinPassword?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") confirmJoinWithPassword();
});
el.btnSetRoomPassword?.addEventListener("click", () => {
  if (!beginRealtimeRequest("password", 4000)) return;
  socket.emit("room:set_password", {
    password: (el.inputWaitPassword?.value || "").trim() || "",
  });
});
el.inputWaitPassword?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  el.btnSetRoomPassword.click();
});
el.btnOpenSkillLab?.addEventListener("click", async () => {
  if (el.btnOpenSkillLab.disabled) return;
  el.btnOpenSkillLab.disabled = true;
  try {
    const catalog = await ensureSkillCatalog();
    if (catalog.length) openSkillLab(null);
  } finally {
    el.btnOpenSkillLab.disabled = false;
  }
});
el.btnBackSkillLab?.addEventListener("click", () => {
  returnFromSkillLab();
});
el.btnSaveLoadout?.addEventListener("click", saveLoadoutFromLab);
// Looking at a skill is enough to read it; choosing it is a click. The mouse has to come to
// rest first: on its way to the text it crosses other skills, and those must not replace it.
const LAB_REST_MS = 150;
let labRestTimer = 0;
function readLabSkill(event) {
  clearTimeout(labRestTimer);
  const id = event.target.closest?.(".skill-card")?.dataset.skillId;
  if (!id || id === labFocusSkillId) return;
  labFocusSkillId = id;
  renderLabDetail();
}
["pointerover", "pointermove"].forEach((type) => el.skillLabCatalog?.addEventListener(type, (event) => {
  if (event.pointerType === "touch") return;
  clearTimeout(labRestTimer);
  labRestTimer = setTimeout(readLabSkill, LAB_REST_MS, event);
}));
["pointerleave", "pointerdown"].forEach((type) => el.skillLabCatalog?.addEventListener(type, () => clearTimeout(labRestTimer)));
el.skillLabCatalog?.addEventListener("focusin", readLabSkill);
el.labPresets?.addEventListener("keydown", (event) => {
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const count = state.loadoutPresets.builds.length;
  chooseLoadoutPreset((state.loadoutPresets.active + step + count) % count);
});
el.btnClearLoadout?.addEventListener("click", () => {
  state.selectedLoadout = [];
  renderSkillLab();
});
el.btnCopyRoom.addEventListener("click", async () => {
  if (!state.roomId || el.btnCopyRoom.disabled) return;
  el.btnCopyRoom.disabled = true;
  try {
    await navigator.clipboard.writeText(state.roomId);
    showToast(t("wait.copied"), "success");
  } catch (_error) {
    showToast(t("wait.copyFail", { roomId: state.roomId }), "error");
  } finally {
    el.btnCopyRoom.disabled = false;
  }
});
el.btnBackWait.addEventListener("click", returnToLobby);
el.btnBackGame.addEventListener("click", returnToLobby);
el.btnBackLobby.addEventListener("click", returnToLobby);

el.actionButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const action = button.dataset.action;
    if (!action || button.disabled) return;
    const payload = {
      action,
      handId: state.activeCommitment?.handId || null,
      turnId: state.turnId,
    };
    if (action === "raise") payload.amount = raiseScale.amount;
    if (!beginRealtimeRequest("action", 3000)) return;
    ensureAudioContext();
    if (isNullifyTargeting()) cancelNullifyTargeting({ restoreFocus: false });
    socket.emit("player_action", payload);
  });
});

// —— 技能提示：鼠标悬停、键盘聚焦或长按任何带 data-tip-skill 的图标 ——
const SKILL_TIP_DELAY_MS = 140;
const SKILL_TIP_PRESS_MS = 420;
let skillTipTimer = 0;
let skillTipHost = null;
let skillTipPressed = false;
let skillTipCast = null; // 刚用鼠标打出的技能：指针离开之前不再弹说明，免得挡住动画

function hideSkillTip() {
  clearTimeout(skillTipTimer);
  skillTipHost = null;
  if (el.skillTip) el.skillTip.hidden = true;
}

function showSkillTip(host) {
  const skill = state.skillCatalog.find((entry) => entry.id === host.dataset.tipSkill);
  if (!skill || !host.isConnected || !host.getClientRects().length) return;
  const cost = skillCostText(skill);
  const lines = [
    ["strong", skillCopy(skill, "name")],
    ["small", listJoin([cost ? t("skill.energy", { cost }) : t("skill.passive"), t("skill.load", { load: skill.load })])],
    ["span", skillCopy(skill, "shortDescription") || t("skill.noDesc")],
  ];
  const button = host.querySelector(".skill-use-btn");
  if (button?.dataset.reason) lines.push(["em", button.dataset.reason]);
  el.skillTip.replaceChildren(...lines.map(([tag, text]) => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (tag === "em" && !button.classList.contains("is-ready") && !button.classList.contains("is-passive")) node.className = "is-blocked";
    return node;
  }));
  el.skillTip.hidden = false;
  placeBeside(el.skillTip, host.getBoundingClientRect());
}

function requestSkillTip(host, delay) {
  if (host === skillTipHost) return;
  hideSkillTip();
  if (!host) return;
  skillTipHost = host;
  skillTipTimer = setTimeout(() => showSkillTip(host), delay);
}

const tipHostOf = (event) => event.target.closest?.("[data-tip-skill]") || null;
document.addEventListener("pointerover", (event) => {
  if (event.pointerType === "touch") return;
  const host = tipHostOf(event);
  if (host && host.dataset.tipSkill === skillTipCast) return;
  skillTipCast = null;
  requestSkillTip(host, SKILL_TIP_DELAY_MS);
});
document.addEventListener("focusin", (event) => {
  if (event.target.matches?.(":focus-visible")) requestSkillTip(tipHostOf(event), SKILL_TIP_DELAY_MS);
});
document.addEventListener("focusout", hideSkillTip);
document.addEventListener("pointerdown", (event) => {
  skillTipPressed = false;
  const host = tipHostOf(event);
  if (event.pointerType !== "touch") {
    // 还不能用的技能，说明里写着原因，按下去也留着。
    if (host?.querySelector(".skill-use-btn:disabled")) return;
    skillTipCast = host?.dataset.tipSkill || null;
    hideSkillTip();
    return;
  }
  hideSkillTip();
  if (!host) return;
  skillTipHost = host;
  skillTipTimer = setTimeout(() => {
    skillTipPressed = true;
    showSkillTip(host);
  }, SKILL_TIP_PRESS_MS);
}, { passive: true });
["pointerup", "pointercancel"].forEach((type) => document.addEventListener(type, (event) => {
  if (event.pointerType !== "touch") return;
  clearTimeout(skillTipTimer);
  if (skillTipPressed) setTimeout(hideSkillTip, 1600);
}, { passive: true }));
// A long press was a question, not an order: it must not also cast the skill.
document.addEventListener("click", (event) => {
  if (!skillTipPressed) return;
  skillTipPressed = false;
  if (!tipHostOf(event)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);
document.addEventListener("contextmenu", (event) => { if (skillTipPressed) event.preventDefault(); });

// —— 牌桌键盘快捷键 ——
// F 弃牌 · C 过牌/跟注 · R 加注（按当前加注额） · A 全押。
// 快捷键只是「点击对应按钮」：按钮不可用时不响应，所有校验仍走原有点击流程。
// 可以免费过牌时的弃牌、以及全押，需要在 1.5 秒内再按一次同一键确认，避免误触；点按钮则一下就生效。
const TABLE_HOTKEYS = Object.freeze({ f: "fold", c: "checkOrCall", r: "raise", a: "allin" });
const HOTKEY_CONFIRM_MS = 1500;
let pendingHotkeyConfirm = null;

function isTypingTarget(node) {
  if (!node || node === document.body) return false;
  if (node.isContentEditable) return true;
  if (node.tagName === "TEXTAREA" || node.tagName === "SELECT") return true;
  if (node.tagName === "INPUT") return !["range", "checkbox", "radio", "button", "submit"].includes(node.type);
  return false;
}

function hotkeyButton(action) {
  const button = document.querySelector(`#screen-game .action-button[data-action="${action}"]`);
  return button && !button.disabled && !button.classList.contains("hidden") && button.offsetParent ? button : null;
}

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  const key = String(event.key || "").toLowerCase();
  const intent = TABLE_HOTKEYS[key];
  if (!intent) return;
  if (!el.game?.classList.contains("active") || visibleModalLayers().length || isTypingTarget(document.activeElement)) return;
  const button = intent === "checkOrCall" ? hotkeyButton("check") || hotkeyButton("call") : hotkeyButton(intent);
  if (!button) return;
  event.preventDefault();
  // A key is easier to hit by accident than a button, so these two want a second press.
  if (intent === "allin" || (intent === "fold" && hotkeyButton("check"))) {
    const now = Date.now();
    const confirmed = pendingHotkeyConfirm
      && pendingHotkeyConfirm.key === key
      && pendingHotkeyConfirm.turnId === state.turnId
      && now - pendingHotkeyConfirm.at <= HOTKEY_CONFIRM_MS;
    if (!confirmed) {
      pendingHotkeyConfirm = { key, at: now, turnId: state.turnId };
      showToast(t(intent === "allin" ? "hotkey.confirmAllIn" : "hotkey.confirmFold"), "info");
      return;
    }
  }
  pendingHotkeyConfirm = null;
  button.click();
});
el.btnEndgameFire?.addEventListener("click", () => {
  if (!state.endgameWindow || el.btnEndgameFire.disabled) return;
  emitSkillUse("ENDGAME");
});
el.btnEndgameSkip?.addEventListener("click", () => {
  if (!state.endgameWindow || el.btnEndgameSkip.disabled) return;
  if (!beginRealtimeRequest("action", 3000)) return;
  socket.emit("player_action", {
    action: "skip_endgame",
    handId: state.activeCommitment?.handId || null,
    turnId: state.turnId,
  });
});
el.btnLeaveCancel.addEventListener("click", () => {
  el.leaveConfirmModal.classList.add("hidden");
  el.btnBackGame.focus();
});
el.btnLeaveConfirm.addEventListener("click", () => {
  el.leaveConfirmModal.classList.add("hidden");
  completeReturnToLobby();
});

el.btnRematchYes.addEventListener("click", () => {
  if (!canSendRealtime()) return;
  el.btnRematchYes.disabled = true;
  socket.emit("rematch_response", { accepted: true });
});
el.btnRematchNo.addEventListener("click", () => {
  if (!canSendRealtime()) return;
  el.btnRematchYes.disabled = true;
  el.btnRematchNo.disabled = true;
  socket.emit("rematch_response", { accepted: false });
});

function isQuickStartOpen() {
  return Boolean(el.quickStartModal && !el.quickStartModal.classList.contains("hidden"));
}

function isQuickStartImageOpen() {
  return Boolean(el.quickStartImageModal && !el.quickStartImageModal.classList.contains("hidden"));
}

function clampQuickStartImageScale(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return QUICKSTART_IMAGE_MIN_SCALE;
  return Math.max(QUICKSTART_IMAGE_MIN_SCALE, Math.min(QUICKSTART_IMAGE_MAX_SCALE, numeric));
}

function clampQuickStartImagePan() {
  const stage = el.quickStartImageStage;
  const image = el.quickStartImageExpanded;
  if (!stage || !image) {
    quickStartImageView.panX = 0;
    quickStartImageView.panY = 0;
    return;
  }
  const scaledWidth = image.offsetWidth * quickStartImageView.scale;
  const scaledHeight = image.offsetHeight * quickStartImageView.scale;
  const maxPanX = Math.max(0, (scaledWidth - stage.clientWidth) / 2);
  const maxPanY = Math.max(0, (scaledHeight - stage.clientHeight) / 2);
  quickStartImageView.panX = Math.max(-maxPanX, Math.min(maxPanX, quickStartImageView.panX));
  quickStartImageView.panY = Math.max(-maxPanY, Math.min(maxPanY, quickStartImageView.panY));
}

function applyQuickStartImageView() {
  const stage = el.quickStartImageStage;
  const image = el.quickStartImageExpanded;
  if (!stage || !image) return;
  quickStartImageView.scale = clampQuickStartImageScale(quickStartImageView.scale);
  clampQuickStartImagePan();
  const scale = Math.round(quickStartImageView.scale * 1000) / 1000;
  const panX = Math.round(quickStartImageView.panX * 100) / 100;
  const panY = Math.round(quickStartImageView.panY * 100) / 100;
  image.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${scale})`;
  stage.dataset.zoomScale = scale.toFixed(3);
  stage.dataset.panX = panX.toFixed(2);
  stage.dataset.panY = panY.toFixed(2);
  stage.classList.toggle("is-zoomed", scale > QUICKSTART_IMAGE_MIN_SCALE + 0.001);
  const percentage = `${Math.round(scale * 100)}%`;
  if (el.quickStartImageScale) el.quickStartImageScale.textContent = percentage;
  if (el.btnQuickStartImageReset) {
    el.btnQuickStartImageReset.setAttribute("aria-label", t("quickstart.reset", { percent: percentage }));
  }
  if (el.btnQuickStartImageZoomOut) {
    el.btnQuickStartImageZoomOut.disabled = scale <= QUICKSTART_IMAGE_MIN_SCALE + 0.001;
  }
  if (el.btnQuickStartImageZoomIn) {
    el.btnQuickStartImageZoomIn.disabled = scale >= QUICKSTART_IMAGE_MAX_SCALE - 0.001;
  }
}

function stopQuickStartImageGesture() {
  const stage = el.quickStartImageStage;
  if (stage) {
    quickStartImagePointers.forEach((_point, pointerId) => {
      try {
        if (stage.hasPointerCapture?.(pointerId)) stage.releasePointerCapture(pointerId);
      } catch (_error) {
        // The operating system can end a touch gesture before capture cleanup runs.
      }
    });
    stage.classList.remove("is-interacting");
  }
  quickStartImagePointers.clear();
  quickStartImageGesture = null;
}

function resetQuickStartImageView() {
  stopQuickStartImageGesture();
  quickStartImageView.scale = QUICKSTART_IMAGE_MIN_SCALE;
  quickStartImageView.panX = 0;
  quickStartImageView.panY = 0;
  applyQuickStartImageView();
}

function setQuickStartImageScale(value, { clientX, clientY } = {}) {
  const stage = el.quickStartImageStage;
  if (!stage) return;
  const previousScale = quickStartImageView.scale;
  const nextScale = clampQuickStartImageScale(value);
  if (Math.abs(nextScale - previousScale) < 0.0001) {
    applyQuickStartImageView();
    return;
  }
  const stageRect = stage.getBoundingClientRect();
  const focalX = Number.isFinite(clientX)
    ? clientX - (stageRect.left + stageRect.width / 2)
    : 0;
  const focalY = Number.isFinite(clientY)
    ? clientY - (stageRect.top + stageRect.height / 2)
    : 0;
  const ratio = nextScale / previousScale;
  quickStartImageView.panX = focalX - (focalX - quickStartImageView.panX) * ratio;
  quickStartImageView.panY = focalY - (focalY - quickStartImageView.panY) * ratio;
  quickStartImageView.scale = nextScale;
  applyQuickStartImageView();
}

function panQuickStartImageBy(deltaX, deltaY) {
  if (quickStartImageView.scale <= QUICKSTART_IMAGE_MIN_SCALE + 0.001) return;
  quickStartImageView.panX += Number(deltaX) || 0;
  quickStartImageView.panY += Number(deltaY) || 0;
  applyQuickStartImageView();
}

function quickStartImagePinchGeometry() {
  const points = [...quickStartImagePointers.values()].slice(0, 2);
  if (points.length < 2) return null;
  const [first, second] = points;
  return {
    distance: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
  };
}

function beginQuickStartImagePointer(event) {
  if (!isQuickStartImageOpen()) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  quickStartImagePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  try {
    el.quickStartImageStage?.setPointerCapture?.(event.pointerId);
  } catch (_error) {
    // Pointer capture is optional in older embedded mobile browsers.
  }
  el.quickStartImageStage?.classList.add("is-interacting");
  if (quickStartImagePointers.size >= 2) {
    const pinch = quickStartImagePinchGeometry();
    quickStartImageGesture = pinch ? { kind: "pinch", ...pinch } : null;
  } else {
    quickStartImageGesture = {
      kind: "pan",
      x: event.clientX,
      y: event.clientY,
    };
  }
}

function moveQuickStartImagePointer(event) {
  if (!quickStartImagePointers.has(event.pointerId)) return;
  event.preventDefault();
  quickStartImagePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (quickStartImagePointers.size >= 2) {
    const nextPinch = quickStartImagePinchGeometry();
    if (!nextPinch) return;
    if (!quickStartImageGesture || quickStartImageGesture.kind !== "pinch") {
      quickStartImageGesture = { kind: "pinch", ...nextPinch };
      return;
    }
    const previousPinch = quickStartImageGesture;
    const previousScale = quickStartImageView.scale;
    const nextScale = clampQuickStartImageScale(
      previousScale * (nextPinch.distance / previousPinch.distance)
    );
    const stageRect = el.quickStartImageStage.getBoundingClientRect();
    const stageCenterX = stageRect.left + stageRect.width / 2;
    const stageCenterY = stageRect.top + stageRect.height / 2;
    const previousFocalX = previousPinch.x - stageCenterX;
    const previousFocalY = previousPinch.y - stageCenterY;
    const nextFocalX = nextPinch.x - stageCenterX;
    const nextFocalY = nextPinch.y - stageCenterY;
    const ratio = nextScale / previousScale;
    quickStartImageView.panX = nextFocalX - (previousFocalX - quickStartImageView.panX) * ratio;
    quickStartImageView.panY = nextFocalY - (previousFocalY - quickStartImageView.panY) * ratio;
    quickStartImageView.scale = nextScale;
    applyQuickStartImageView();
    quickStartImageGesture = { kind: "pinch", ...nextPinch };
    return;
  }
  if (!quickStartImageGesture || quickStartImageGesture.kind !== "pan") {
    quickStartImageGesture = { kind: "pan", x: event.clientX, y: event.clientY };
    return;
  }
  const previous = quickStartImageGesture;
  panQuickStartImageBy(event.clientX - previous.x, event.clientY - previous.y);
  quickStartImageGesture = { kind: "pan", x: event.clientX, y: event.clientY };
}

function endQuickStartImagePointer(event) {
  if (!quickStartImagePointers.has(event.pointerId)) return;
  quickStartImagePointers.delete(event.pointerId);
  try {
    if (el.quickStartImageStage?.hasPointerCapture?.(event.pointerId)) {
      el.quickStartImageStage.releasePointerCapture(event.pointerId);
    }
  } catch (_error) {
    // Capture may already be released by the browser after a cancelled gesture.
  }
  if (quickStartImagePointers.size >= 2) {
    const pinch = quickStartImagePinchGeometry();
    quickStartImageGesture = pinch ? { kind: "pinch", ...pinch } : null;
  } else if (quickStartImagePointers.size === 1) {
    const point = [...quickStartImagePointers.values()][0];
    quickStartImageGesture = { kind: "pan", x: point.x, y: point.y };
  } else {
    quickStartImageGesture = null;
    el.quickStartImageStage?.classList.remove("is-interacting");
  }
}

function openQuickStartImage(shot, returnFocus = shot) {
  if (!isQuickStartOpen() || isQuickStartImageOpen() || !shot) return false;
  const source = shot.querySelector("img");
  if (!source || !el.quickStartImageExpanded) return false;
  const titleKey = shot.getAttribute("data-i18n-zoom-title");
  const title = titleKey ? t(titleKey) : (shot.dataset.quickstartZoomTitle || source.alt || t("quickstart.imageTitle"));
  quickStartImageReturnFocus = returnFocus && document.contains(returnFocus) ? returnFocus : shot;
  resetQuickStartImageView();
  el.quickStartImageExpanded.src = source.currentSrc || source.src;
  el.quickStartImageExpanded.alt = source.alt || title;
  if (el.quickStartImageTitle) el.quickStartImageTitle.textContent = title;
  if (el.quickStartImageCaption) el.quickStartImageCaption.textContent = source.alt || title;
  setModalVisible(el.quickStartImageModal, true);
  requestAnimationFrame(() => applyQuickStartImageView());
  el.btnCloseQuickStartImage?.focus({ preventScroll: true });
  if (document.activeElement !== el.btnCloseQuickStartImage) {
    requestAnimationFrame(() => el.btnCloseQuickStartImage?.focus({ preventScroll: true }));
  }
  return true;
}

function closeQuickStartImage({ restoreFocus = true } = {}) {
  if (!isQuickStartImageOpen()) return false;
  resetQuickStartImageView();
  setModalVisible(el.quickStartImageModal, false);
  const target = quickStartImageReturnFocus && document.contains(quickStartImageReturnFocus)
    ? quickStartImageReturnFocus
    : el.btnCloseQuickStart;
  quickStartImageReturnFocus = null;
  if (restoreFocus) requestAnimationFrame(() => target?.focus?.({ preventScroll: true }));
  return true;
}

function rememberQuickStart() {
  state.quickStartSeen = true;
  safeStorageSet("localStorage", STORAGE.quickStart, "seen");
}

function renderQuickStartPage(pageNumber) {
  const nextPage = Math.max(1, Math.min(QUICKSTART_PAGE_COUNT, Number(pageNumber) || 1));
  state.quickStartPage = nextPage;
  if (el.quickStartTrack) {
    el.quickStartTrack.style.setProperty("--quickstart-page-index", String(nextPage - 1));
  }
  el.quickStartPages.forEach((page) => {
    const active = Number(page.dataset.quickstartPage) === nextPage;
    page.inert = !active;
    page.setAttribute("aria-hidden", active ? "false" : "true");
  });
  const firstPage = nextPage === 1;
  const lastPage = nextPage === QUICKSTART_PAGE_COUNT;
  [el.btnQuickStartPrev, el.btnQuickStartCornerPrev].forEach((button) => {
    if (!button) return;
    button.disabled = firstPage;
    button.classList.toggle("is-hidden", firstPage);
    button.setAttribute("aria-hidden", firstPage ? "true" : "false");
  });
  if (el.btnQuickStartCornerNext) {
    el.btnQuickStartCornerNext.classList.toggle("is-hidden", lastPage);
    el.btnQuickStartCornerNext.disabled = lastPage;
    el.btnQuickStartCornerNext.setAttribute("aria-hidden", lastPage ? "true" : "false");
  }
  if (el.btnQuickStartNext) {
    el.btnQuickStartNext.textContent = lastPage ? t("quickstart.finish") : t("quickstart.next");
    el.btnQuickStartNext.classList.toggle("is-finish", lastPage);
  }
  if (el.quickStartPageStatus) {
    el.quickStartPageStatus.textContent = String(nextPage).padStart(2, "0") + " / 04";
  }
  el.quickStartDots?.querySelectorAll("[data-quickstart-target]").forEach((dot) => {
    const page = Number(dot.dataset.quickstartTarget);
    const active = page === nextPage;
    dot.setAttribute("aria-label", t("quickstart.pageN", { page }));
    if (active) dot.setAttribute("aria-current", "page");
    else dot.removeAttribute("aria-current");
  });
}

function openQuickStart({ page = 1, returnFocus = document.activeElement } = {}) {
  if (!el.quickStartModal || isQuickStartOpen()) return false;
  quickStartReturnFocus = returnFocus && document.contains(returnFocus) ? returnFocus : el.btnOpenQuickStart;
  renderQuickStartPage(page);
  setModalVisible(el.quickStartModal, true);
  requestAnimationFrame(() => el.btnCloseQuickStart?.focus());
  return true;
}

function closeQuickStart({ remember = true, restoreFocus = true } = {}) {
  if (!isQuickStartOpen()) return false;
  if (remember) rememberQuickStart();
  quickStartPointer = null;
  el.quickStartViewport?.classList.remove("is-dragging");
  setModalVisible(el.quickStartModal, false);
  const target = quickStartReturnFocus && document.contains(quickStartReturnFocus)
    ? quickStartReturnFocus
    : el.btnOpenQuickStart;
  quickStartReturnFocus = null;
  if (restoreFocus) requestAnimationFrame(() => target?.focus?.());
  return true;
}

function changeQuickStartPage(delta) {
  if (!isQuickStartOpen()) return false;
  const nextPage = state.quickStartPage + Number(delta || 0);
  if (nextPage < 1 || nextPage > QUICKSTART_PAGE_COUNT) return false;
  renderQuickStartPage(nextPage);
  return true;
}

function finishQuickStart() {
  closeQuickStart({ remember: true, restoreFocus: true });
}

function openRulesFromQuickStart(sectionId) {
  closeQuickStart({ remember: true, restoreFocus: false });
  el.btnOpenQuickStart?.focus();
  openRulesHandbook();
  requestAnimationFrame(() => showRulesSection(sectionId, { scroll: true }));
}

async function openSkillsFromQuickStart() {
  closeQuickStart({ remember: true, restoreFocus: false });
  el.btnOpenQuickStart?.focus();
  if (el.btnQuickStartSkills) el.btnQuickStartSkills.disabled = true;
  try {
    const catalog = await ensureSkillCatalog();
    if (catalog.length) openSkillLab(null);
  } finally {
    if (el.btnQuickStartSkills) el.btnQuickStartSkills.disabled = false;
  }
}

function releaseQuickStartPointer(event) {
  if (!quickStartPointer || event.pointerId !== quickStartPointer.pointerId) return;
  const gesture = quickStartPointer;
  quickStartPointer = null;
  try {
    if (el.quickStartViewport?.hasPointerCapture?.(event.pointerId)) {
      el.quickStartViewport.releasePointerCapture(event.pointerId);
    }
  } catch (_error) {
    // Losing capture during a browser gesture must not block page navigation.
  }
  el.quickStartViewport?.classList.remove("is-dragging");
  const deltaX = event.clientX - gesture.x;
  const deltaY = event.clientY - gesture.y;
  if (Math.abs(deltaX) < 48 || Math.abs(deltaX) < Math.abs(deltaY) * 1.2) return;
  changeQuickStartPage(deltaX < 0 ? 1 : -1);
}

el.btnOpenQuickStart?.addEventListener("click", () => openQuickStart({ page: 1 }));
el.btnCloseQuickStart?.addEventListener("click", () => closeQuickStart());
el.btnQuickStartPrev?.addEventListener("click", () => changeQuickStartPage(-1));
el.btnQuickStartCornerPrev?.addEventListener("click", () => changeQuickStartPage(-1));
el.btnQuickStartCornerNext?.addEventListener("click", () => changeQuickStartPage(1));
el.btnQuickStartNext?.addEventListener("click", () => {
  if (state.quickStartPage === QUICKSTART_PAGE_COUNT) finishQuickStart();
  else changeQuickStartPage(1);
});
el.quickStartDots?.addEventListener("click", (event) => {
  const dot = event.target.closest("[data-quickstart-target]");
  if (dot) renderQuickStartPage(Number(dot.dataset.quickstartTarget));
});
el.btnQuickStartHands?.addEventListener("click", () => openRulesFromQuickStart("rule-hands"));
el.btnQuickStartRules?.addEventListener("click", () => openRulesFromQuickStart("rule-overview"));
el.btnQuickStartSkills?.addEventListener("click", openSkillsFromQuickStart);
el.quickStartModal?.addEventListener("click", (event) => {
  const shot = event.target.closest?.("[data-quickstart-zoom]");
  if (shot) {
    event.preventDefault();
    openQuickStartImage(shot);
    return;
  }
  if (event.target === el.quickStartModal) closeQuickStart();
});
el.quickStartModal?.addEventListener("keydown", (event) => {
  if (!["Enter", " "].includes(event.key)) return;
  const shot = event.target.closest?.("[data-quickstart-zoom]");
  if (!shot) return;
  event.preventDefault();
  event.stopPropagation();
  openQuickStartImage(shot);
});
el.btnCloseQuickStartImage?.addEventListener("click", () => closeQuickStartImage());
el.quickStartImageModal?.addEventListener("click", (event) => {
  if (event.target === el.quickStartImageModal) closeQuickStartImage();
});
el.btnQuickStartImageZoomOut?.addEventListener("click", () => {
  setQuickStartImageScale(quickStartImageView.scale / QUICKSTART_IMAGE_BUTTON_FACTOR);
});
el.btnQuickStartImageZoomIn?.addEventListener("click", () => {
  setQuickStartImageScale(quickStartImageView.scale * QUICKSTART_IMAGE_BUTTON_FACTOR);
});
el.btnQuickStartImageReset?.addEventListener("click", () => resetQuickStartImageView());
el.quickStartImageExpanded?.addEventListener("load", () => {
  if (isQuickStartImageOpen()) requestAnimationFrame(() => applyQuickStartImageView());
});
el.quickStartImageStage?.addEventListener(
  "wheel",
  (event) => {
    if (!isQuickStartImageOpen()) return;
    event.preventDefault();
    const deltaUnit = event.deltaMode === 1
      ? 16
      : event.deltaMode === 2
        ? Math.max(1, el.quickStartImageStage.clientHeight)
        : 1;
    const zoomFactor = Math.exp(-event.deltaY * deltaUnit * QUICKSTART_IMAGE_WHEEL_RATE);
    setQuickStartImageScale(quickStartImageView.scale * zoomFactor, {
      clientX: event.clientX,
      clientY: event.clientY,
    });
  },
  { passive: false }
);
el.quickStartImageStage?.addEventListener("pointerdown", beginQuickStartImagePointer);
el.quickStartImageStage?.addEventListener("pointermove", moveQuickStartImagePointer);
el.quickStartImageStage?.addEventListener("pointerup", endQuickStartImagePointer);
el.quickStartImageStage?.addEventListener("pointercancel", endQuickStartImagePointer);
el.quickStartImageStage?.addEventListener("keydown", (event) => {
  if (["+", "="].includes(event.key)) {
    event.preventDefault();
    setQuickStartImageScale(quickStartImageView.scale * QUICKSTART_IMAGE_BUTTON_FACTOR);
  } else if (["-", "_"].includes(event.key)) {
    event.preventDefault();
    setQuickStartImageScale(quickStartImageView.scale / QUICKSTART_IMAGE_BUTTON_FACTOR);
  } else if (event.key === "0") {
    event.preventDefault();
    resetQuickStartImageView();
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    panQuickStartImageBy(42, 0);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    panQuickStartImageBy(-42, 0);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    panQuickStartImageBy(0, 42);
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    panQuickStartImageBy(0, -42);
  }
});
window.addEventListener("resize", () => {
  if (isQuickStartImageOpen()) requestAnimationFrame(() => applyQuickStartImageView());
});
el.quickStartViewport?.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || event.target.closest("button, a, input, select, textarea")) return;
  quickStartPointer = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
});
// A page can be swiped by its picture too: only once the finger moves is it a swipe, and a
// captured pointer no longer clicks what it started on.
el.quickStartViewport?.addEventListener("pointermove", (event) => {
  if (!quickStartPointer || event.pointerId !== quickStartPointer.pointerId || el.quickStartViewport.classList.contains("is-dragging")) return;
  if (Math.abs(event.clientX - quickStartPointer.x) < 8) return;
  try {
    el.quickStartViewport.setPointerCapture(event.pointerId);
  } catch (_error) {
    // Pointer capture is an enhancement; older embedded browsers can still swipe in bounds.
  }
  el.quickStartViewport.classList.add("is-dragging");
});
el.quickStartViewport?.addEventListener("dragstart", (event) => event.preventDefault());
el.quickStartViewport?.addEventListener("pointerup", releaseQuickStartPointer);
el.quickStartViewport?.addEventListener("pointercancel", (event) => {
  try {
    if (el.quickStartViewport?.hasPointerCapture?.(event.pointerId)) {
      el.quickStartViewport.releasePointerCapture(event.pointerId);
    }
  } catch (_error) {
    // Ignore capture cleanup failures from interrupted OS gestures.
  }
  quickStartPointer = null;
  el.quickStartViewport?.classList.remove("is-dragging");
});

function rulesSections() {
  return [...(el.rulesArticle?.querySelectorAll("[data-rule-section]") || [])];
}

function isRulesHandbookOpen() {
  return Boolean(el.rulesModal && !el.rulesModal.classList.contains("hidden"));
}

function escapeRulesText(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function normalizeRulesText(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[‐‑‒–—-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The picture a rulebook entry shares with the skill it explains ("skill-dead-end" is DEAD_END). */
function rulesSkillBadge(entryId) {
  const id = entryId === "skill-intel" ? "INTEL_ONE" : String(entryId).replace(/^skill-/, "").replace(/-/g, "_").toUpperCase();
  return `<span class="skill-badge" style="--skill:${window.OverlimitIcons.skillColor(id)}" aria-hidden="true">${window.OverlimitIcons.picture(id)}</span>`;
}

function rulebookSkillMarkup(skill) {
  const title = `${skill.number} ${skill.name} / ${skill.english}`;
  return `
    <section
      id="${escapeRulesText(skill.id)}"
      class="rules-skill-entry"
      data-rule-entry
      data-rule-entry-title="${escapeRulesText(skill.name + " / " + skill.english)}"
      data-rule-keywords="${escapeRulesText(skill.keywords || "")}"
    >
      <header class="rules-skill-heading">
        ${rulesSkillBadge(skill.id)}
        <span class="rules-skill-number">${escapeRulesText(skill.number)}</span>
        <div>
          <h4>${escapeRulesText(skill.name)} <span>/ ${escapeRulesText(skill.english)}</span></h4>
          <p>${escapeRulesText(title)}</p>
        </div>
      </header>
      <div class="rules-skill-meta">
        ${(skill.meta || []).map((item) => `<span>${escapeRulesText(item)}</span>`).join("")}
      </div>
      <div class="rules-skill-copy">${skill.content || ""}</div>
    </section>
  `;
}

function rulebookProtocolMarkup(protocol, index) {
  return `
    <section
      id="${escapeRulesText(protocol.id)}"
      class="rules-protocol-entry"
      data-rule-entry
      data-rule-entry-title="${escapeRulesText(protocol.name + " / " + protocol.english)}"
      data-rule-keywords="${escapeRulesText(protocol.hand)}"
    >
      ${rulesSkillBadge(protocol.id)}
      <span class="rules-protocol-number">${String(index + 1).padStart(2, "0")}</span>
      <div>
        <h4>${escapeRulesText(protocol.name)}</h4>
        <p>${escapeRulesText(protocol.english)}</p>
      </div>
      <strong>${escapeRulesText(protocol.hand)}</strong>
    </section>
  `;
}

function rulebookSectionMarkup(section) {
  let content = section.content || "";
  if (section.kind === "skills") {
    content = `
      <p>${t("rules.skillsIntro")}</p>
      <nav class="rules-subnav rules-skill-index" aria-label="${t("rules.skillIndex")}">
        ${getRulebook().skills.map((skill) => `
          <button type="button" data-rule-anchor-target="${escapeRulesText(skill.id)}">
            <span>${escapeRulesText(skill.number)}</span>${escapeRulesText(skill.name)}
          </button>
        `).join("")}
      </nav>
      <div class="rules-skill-list">
        ${getRulebook().skills.map(rulebookSkillMarkup).join("")}
      </div>
    `;
  } else if (section.kind === "protocols") {
    content = `
      <p>${t("rules.protocolsIntro")}</p>
      <ol class="rules-steps rules-numbered-steps">
        <li>${t("rules.proto1")}</li>
        <li>${t("rules.proto2")}</li>
        <li>${t("rules.proto3")}</li>
        <li>${t("rules.proto4")}</li>
        <li>${t("rules.proto5")}</li>
      </ol>
      <div class="rules-protocol-grid">
        ${getRulebook().protocols.map(rulebookProtocolMarkup).join("")}
      </div>
      <aside class="rules-note">${t("rules.royalNote")}</aside>
    `;
  }
  return `
    <article
      id="${escapeRulesText(section.id)}"
      class="rules-section"
      data-rule-section
      data-rule-entry
      data-rule-entry-title="${escapeRulesText(section.title)}"
      data-rule-keywords="${escapeRulesText(section.keywords || "")}"
    >
      <header class="rules-chapter-heading">
        <h3>${escapeRulesText(section.title)}</h3>
      </header>
      ${content}
    </article>
  `;
}

function rebuildRulesSearchIndex() {
  rulesSearchIndex = [];
  rulesSections().forEach((section) => {
    const data = getRulebook().sections.find((item) => item.id === section.id);
    const nestedEntries = [...section.querySelectorAll("[data-rule-entry]")].filter((entry) => entry !== section);
    const chapterTitle = data?.title || section.dataset.ruleEntryTitle || "";
    const addEntry = (entry, title, text, keywords = "") => {
      const normalizedTitle = normalizeRulesText(title);
      const normalizedText = normalizeRulesText(text);
      const normalizedKeywords = normalizeRulesText(keywords);
      rulesSearchIndex.push({
        anchorId: entry.id || section.id,
        sectionId: section.id,
        chapterNumber: data?.number || "",
        chapterTitle,
        title,
        text: String(text || "").replace(/\s+/g, " ").trim(),
        normalizedTitle,
        normalizedText,
        normalizedKeywords,
        compact: (normalizedTitle + " " + normalizedText + " " + normalizedKeywords).replace(/\s+/g, ""),
      });
    };

    addEntry(
      section,
      chapterTitle,
      nestedEntries.length ? chapterTitle : section.textContent,
      data?.keywords || section.dataset.ruleKeywords || ""
    );
    nestedEntries.forEach((entry) => {
      addEntry(
        entry,
        entry.dataset.ruleEntryTitle || entry.querySelector("h4, h5, dt, th")?.textContent || chapterTitle,
        entry.textContent,
        entry.dataset.ruleKeywords || ""
      );
    });
  });
}

function renderRulesHandbook() {
  if (rulesHandbookRendered || !el.rulesToc || !el.rulesArticle) return;
  if (getRulebook().sections.length !== 18 || getRulebook().skills.length !== 25 || getRulebook().protocols.length !== 9) {
    console.error(t("toast.rulesIncomplete"));
    return;
  }
  el.rulesToc.innerHTML = getRulebook().sections.map((section, index) => `
    <button
      type="button"
      class="${index === 0 ? "is-active" : ""}"
      data-rule-target="${escapeRulesText(section.id)}"
      ${index === 0 ? 'aria-current="true"' : ""}
    >
      <span>${escapeRulesText(section.number)}</span>
      ${escapeRulesText(section.shortTitle || section.title)}
    </button>
  `).join("");
  el.rulesArticle.innerHTML = `
    <p id="rules-empty" class="rules-empty hidden">${t("rules.searchEmpty")}</p>
    ${getRulebook().sections.map(rulebookSectionMarkup).join("")}
  `;
  el.rulesEmpty = byId("rules-empty");
  rulesHandbookRendered = true;
  rebuildRulesSearchIndex();
}

function setActiveRulesToc(sectionId) {
  let activeButton = null;
  el.rulesToc?.querySelectorAll("button[data-rule-target]").forEach((button) => {
    const active = button.dataset.ruleTarget === sectionId;
    button.classList.toggle("is-active", active);
    if (active) {
      button.setAttribute("aria-current", "true");
      activeButton = button;
    } else {
      button.removeAttribute("aria-current");
    }
  });
  if (activeButton && el.rulesToc) {
    const tocRect = el.rulesToc.getBoundingClientRect();
    const buttonRect = activeButton.getBoundingClientRect();
    if (buttonRect.top < tocRect.top + 4) {
      el.rulesToc.scrollTop -= tocRect.top + 4 - buttonRect.top;
    } else if (buttonRect.bottom > tocRect.bottom - 4) {
      el.rulesToc.scrollTop += buttonRect.bottom - tocRect.bottom + 4;
    }
  }
}

function isRulesMobileLayout() {
  return typeof window.matchMedia === "function" && window.matchMedia("(max-width: 760px), (max-aspect-ratio: 11/10)").matches;
}

function setRulesTocOpen(open) {
  const next = Boolean(open && isRulesMobileLayout());
  el.rulesToc?.classList.toggle("is-open", next);
  el.rulesTocBackdrop?.classList.toggle("is-open", next);
  if (el.btnRulesMenu) el.btnRulesMenu.setAttribute("aria-expanded", next ? "true" : "false");
  if (el.rulesTocBackdrop) el.rulesTocBackdrop.tabIndex = next ? 0 : -1;
}

function removeRulesHighlights() {
  if (rulesHighlightTimer) {
    clearTimeout(rulesHighlightTimer);
    rulesHighlightTimer = 0;
  }
  el.rulesArticle?.querySelectorAll("mark[data-rule-highlight]").forEach((mark) => {
    mark.replaceWith(document.createTextNode(mark.textContent || ""));
  });
  el.rulesArticle?.querySelectorAll(".is-rule-target-flash").forEach((target) => {
    target.classList.remove("is-rule-target-flash");
  });
}

function highlightRulesTarget(target, rawQuery) {
  if (!target) return;
  removeRulesHighlights();
  const flashTarget = target.matches("[data-rule-section]")
    ? target.querySelector(".rules-chapter-heading")
    : target.querySelector(".rules-skill-heading, h4, h5, dt") || target;
  flashTarget?.classList.add("is-rule-target-flash");
  const query = String(rawQuery || "").trim();
  let marked = false;
  if (query) {
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const parent = node.parentElement;
      const value = node.nodeValue || "";
      const index = value.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
      if (index >= 0 && parent && !parent.closest("button, mark, script, style")) {
        const before = document.createTextNode(value.slice(0, index));
        const hit = document.createElement("mark");
        hit.dataset.ruleHighlight = "true";
        hit.textContent = value.slice(index, index + query.length);
        const after = document.createTextNode(value.slice(index + query.length));
        node.replaceWith(before, hit, after);
        marked = true;
        break;
      }
      node = walker.nextNode();
    }
    if (!marked) {
      const heading = target.matches("h3, h4, h5") ? target : target.querySelector("h3, h4, h5, dt, th");
      const headingText = [...(heading?.childNodes || [])].find((child) => child.nodeType === Node.TEXT_NODE && child.nodeValue.trim());
      if (headingText) {
        const fallback = document.createElement("mark");
        fallback.dataset.ruleHighlight = "true";
        fallback.textContent = headingText.nodeValue;
        headingText.replaceWith(fallback);
      }
    }
  }
  rulesHighlightTimer = window.setTimeout(() => removeRulesHighlights(), RULEBOOK_HIGHLIGHT_MS);
}

function scrollToRulesTarget(anchorId, { behavior = "auto", query = "", highlight = true } = {}) {
  renderRulesHandbook();
  const target = byId(anchorId);
  if (!target || !el.rulesArticle) return false;
  const section = target.matches("[data-rule-section]")
    ? target
    : target.closest("[data-rule-section]");
  if (section) setActiveRulesToc(section.id);
  rulesReadingAnchorId = target.id || section?.id || rulesReadingAnchorId;
  let top = 0;
  let offsetNode = target;
  while (offsetNode && offsetNode !== el.rulesArticle) {
    top += offsetNode.offsetTop || 0;
    offsetNode = offsetNode.offsetParent;
  }
  if (offsetNode !== el.rulesArticle) {
    const articleRect = el.rulesArticle.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    top = el.rulesArticle.scrollTop + targetRect.top - articleRect.top;
  }
  el.rulesArticle.scrollTo({
    top: Math.max(0, top - 12),
    behavior: (state.settings.animation === "low") ? "auto" : behavior,
  });
  if (highlight) {
    highlightRulesTarget(target, query);
  } else {
    removeRulesHighlights();
  }
  setRulesTocOpen(false);
  return true;
}

function showRulesSection(sectionId, { scroll = false, query = "" } = {}) {
  renderRulesHandbook();
  const section = byId(sectionId);
  if (!section) return false;
  setActiveRulesToc(sectionId);
  if (scroll) scrollToRulesTarget(sectionId, { query, highlight: Boolean(query) });
  return true;
}

function makeRulesSnippet(entry, rawQuery) {
  const text = String(entry.text || entry.title || "").replace(/\s+/g, " ").trim();
  const query = String(rawQuery || "").trim();
  if (!text) return "";
  const lowerText = text.toLocaleLowerCase();
  const lowerQuery = query.toLocaleLowerCase();
  let index = lowerQuery ? lowerText.indexOf(lowerQuery) : 0;
  if (index < 0) index = 0;
  const start = Math.max(0, index - 42);
  const end = Math.min(text.length, Math.max(index + query.length + 58, start + 112));
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

function scoreRulesSearchEntry(entry, normalizedQuery, compactQuery) {
  const titleExact = entry.normalizedTitle === normalizedQuery;
  const titleStarts = entry.normalizedTitle.startsWith(normalizedQuery);
  const titleIncludes = entry.normalizedTitle.includes(normalizedQuery);
  const keywordIncludes = entry.normalizedKeywords.includes(normalizedQuery);
  const textIncludes = entry.normalizedText.includes(normalizedQuery);
  const compactIncludes = compactQuery && entry.compact.includes(compactQuery);
  if (!titleIncludes && !keywordIncludes && !textIncludes && !compactIncludes) return 0;
  if (titleExact) return 120;
  if (titleStarts) return 100;
  if (titleIncludes) return 80;
  if (keywordIncludes) return 55;
  return 30;
}

function renderRulesSearchResults(matches, rawQuery) {
  if (!el.rulesSearchResults || !el.rulesSearchResultsList) return;
  const hasQuery = Boolean(String(rawQuery || "").trim());
  el.rulesSearchResults.classList.toggle("hidden", !hasQuery);
  if (!hasQuery) {
    el.rulesSearchResultsList.innerHTML = "";
    if (el.rulesSearchResultsCount) el.rulesSearchResultsCount.textContent = t("rules.resultCount", { count: 0 });
    return;
  }
  if (el.rulesSearchResultsCount) {
    el.rulesSearchResultsCount.textContent = t("rules.resultCount", { count: matches.length });
  }
  el.rulesSearchResultsList.innerHTML = matches.length
    ? matches.map((entry) => `
        <button
          type="button"
          class="rules-search-result"
          data-rule-search-target="${escapeRulesText(entry.anchorId)}"
          data-rule-search-query="${escapeRulesText(rawQuery)}"
        >
          <span class="rules-search-result-chapter">${escapeRulesText(entry.chapterNumber)} ${escapeRulesText(entry.chapterTitle)}</span>
          <strong>${escapeRulesText(entry.title)}</strong>
          <span class="rules-search-result-snippet">${escapeRulesText(makeRulesSnippet(entry, rawQuery))}</span>
        </button>
      `).join("")
    : `<p class="rules-search-no-results">${t("rules.searchNone")}</p>`;
}

function filterRulesHandbook(rawQuery) {
  renderRulesHandbook();
  const query = String(rawQuery || "").trim();
  const normalizedQuery = normalizeRulesText(query);
  if (!normalizedQuery) {
    renderRulesSearchResults([], "");
    el.rulesEmpty?.classList.add("hidden");
    if (el.rulesSearchStatus) el.rulesSearchStatus.textContent = t("rules.chapters", { count: 18 });
    return [];
  }

  const compactQuery = normalizedQuery.replace(/\s+/g, "");
  const matches = rulesSearchIndex
    .map((entry) => ({ ...entry, score: scoreRulesSearchEntry(entry, normalizedQuery, compactQuery) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.chapterNumber.localeCompare(b.chapterNumber) || a.title.localeCompare(b.title))
    .filter((entry, index, list) => list.findIndex((candidate) => candidate.anchorId === entry.anchorId) === index)
    .slice(0, RULEBOOK_MAX_SEARCH_RESULTS);

  const chapterCount = new Set(matches.map((entry) => entry.sectionId)).size;
  if (el.rulesSearchStatus) {
    el.rulesSearchStatus.textContent = matches.length
      ? t("rules.matchesChapters", { count: matches.length, chapters: chapterCount })
      : t("rules.searchNone");
  }
  el.rulesEmpty?.classList.toggle("hidden", matches.length > 0);
  renderRulesSearchResults(matches, query);
  return matches;
}

function updateRulesScrollState() {
  if (!el.rulesArticle || !isRulesHandbookOpen()) return;
  const sections = rulesSections();
  if (!sections.length) return;
  const articleTop = el.rulesArticle.getBoundingClientRect().top;
  let active = sections[0];
  sections.forEach((section) => {
    if (section.getBoundingClientRect().top <= articleTop + 34) active = section;
  });
  const entries = [...el.rulesArticle.querySelectorAll("[data-rule-entry][id]")];
  let readingAnchor = active;
  entries.forEach((entry) => {
    if (entry.getBoundingClientRect().top <= articleTop + 40) readingAnchor = entry;
  });
  rulesReadingAnchorId = readingAnchor?.id || active.id;
  setActiveRulesToc(active.id);
  el.btnRulesTop?.classList.toggle("hidden", el.rulesArticle.scrollTop < 420);
}

function scheduleRulesScrollState() {
  if (rulesScrollFrame) return;
  rulesScrollFrame = requestAnimationFrame(() => {
    rulesScrollFrame = 0;
    updateRulesScrollState();
  });
}

function openRulesHandbook({ fromSettings = false, sectionId = "rule-overview" } = {}) {
  renderRulesHandbook();
  if (!getRulebook().sections.length) {
    showToast(t("toast.rulesFail"), "error");
    return false;
  }
  rulesHandbookFromSettings = Boolean(fromSettings);
  rulesHandbookReturnFocus = document.activeElement;
  if (fromSettings) setModalVisible(el.settingsModal, false);
  if (el.rulesSearch) el.rulesSearch.value = "";
  filterRulesHandbook("");
  setRulesTocOpen(false);
  el.rulesModal.scrollTop = 0;
  setModalVisible(el.rulesModal, true);
  requestAnimationFrame(() => {
    scrollToRulesTarget(sectionId, { behavior: "auto", highlight: false });
    el.rulesSearch?.focus();
  });
  return true;
}

function closeRulesHandbook() {
  if (!isRulesHandbookOpen()) return false;
  removeRulesHighlights();
  setRulesTocOpen(false);
  renderRulesSearchResults([], "");
  setModalVisible(el.rulesModal, false);
  const fromSettings = rulesHandbookFromSettings;
  const previous = rulesHandbookReturnFocus;
  rulesHandbookFromSettings = false;
  rulesHandbookReturnFocus = null;
  if (fromSettings) {
    el.settingsNavigation?.classList.toggle("hidden", el.auth.classList.contains("active"));
    setModalVisible(el.settingsModal, true);
    requestAnimationFrame(() => el.btnSettingsRules?.focus());
    return true;
  }
  const fallback = previous && document.contains(previous) ? previous : el.btnOpenRules || el.btnSettings;
  requestAnimationFrame(() => fallback?.focus?.());
  return true;
}

el.btnSettings.addEventListener("click", () => {
  // The multiplayer screen has its own way out, with its own warning.
  el.settingsNavigation?.classList.toggle("hidden", ["auth", "multi"].includes(document.body.dataset.screen || "auth"));
  setModalVisible(el.settingsModal, true);
  prepareAllInFx(); // so that the first preview starts at once
  el.btnCloseSettings.focus();
});
el.btnCloseSettings.addEventListener("click", () => {
  setModalVisible(el.settingsModal, false);
  el.btnSettings.focus();
});
el.btnSettingsLobby?.addEventListener("click", () => {
  setModalVisible(el.settingsModal, false);
  returnToLobby();
});
el.btnOpenRules?.addEventListener("click", () => openRulesHandbook());
el.btnSettingsRules?.addEventListener("click", () => openRulesHandbook({ fromSettings: true }));
el.btnCloseRules?.addEventListener("click", closeRulesHandbook);
el.rulesModal?.addEventListener("click", (event) => {
  if (event.target === el.rulesModal) closeRulesHandbook();
});
el.rulesSearch?.addEventListener("input", () => {
  filterRulesHandbook(el.rulesSearch.value);
});
el.rulesSearch?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  const first = el.rulesSearchResultsList?.querySelector("[data-rule-search-target]");
  if (!first) return;
  event.preventDefault();
  const targetId = first.dataset.ruleSearchTarget;
  const query = first.dataset.ruleSearchQuery || el.rulesSearch.value;
  el.rulesSearchResults?.classList.add("hidden");
  requestAnimationFrame(() => scrollToRulesTarget(targetId, { query }));
});
el.rulesToc?.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-rule-target]");
  if (!button) return;
  showRulesSection(button.dataset.ruleTarget, { scroll: true });
});
el.btnRulesMenu?.addEventListener("click", () => {
  setRulesTocOpen(!el.rulesToc?.classList.contains("is-open"));
});
el.rulesTocBackdrop?.addEventListener("click", () => setRulesTocOpen(false));
el.rulesSearchResultsList?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-rule-search-target]");
  if (!button) return;
  const targetId = button.dataset.ruleSearchTarget;
  const query = button.dataset.ruleSearchQuery || el.rulesSearch?.value || "";
  el.rulesSearchResults?.classList.add("hidden");
  requestAnimationFrame(() => scrollToRulesTarget(targetId, { query }));
});
el.rulesArticle?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-rule-anchor-target]");
  if (!button) return;
  scrollToRulesTarget(button.dataset.ruleAnchorTarget);
});
el.rulesArticle?.addEventListener("scroll", scheduleRulesScrollState, { passive: true });
el.btnRulesTop?.addEventListener("click", () => {
  scrollToRulesTarget("rule-overview", { behavior: "auto", highlight: false });
});
window.addEventListener("resize", () => {
  if (!isRulesMobileLayout()) setRulesTocOpen(false);
  const anchorId = rulesReadingAnchorId;
  requestAnimationFrame(() => {
    if (isRulesHandbookOpen()) {
      scrollToRulesTarget(anchorId, { behavior: "auto", highlight: false });
    }
    scheduleRulesScrollState();
  });
}, { passive: true });
el.btnCloseSkillPreview?.addEventListener("click", closeSkillPreview);
el.btnSkillPreviewDone?.addEventListener("click", closeSkillPreview);
el.btnSkillPreviewNovice?.addEventListener("click", () => {
  state.settings.skillExpertText = false;
  saveSettings();
  if (previewingSkill) showSkillPreview(previewingSkill, skillPreviewReturnFocus);
});
el.btnSkillPreviewExpert?.addEventListener("click", () => {
  state.settings.skillExpertText = true;
  saveSettings();
  if (previewingSkill) showSkillPreview(previewingSkill, skillPreviewReturnFocus);
});
el.skillPreviewModal?.addEventListener("click", (event) => {
  if (event.target === el.skillPreviewModal) closeSkillPreview();
});
el.settingLanguage?.addEventListener("change", () => {
  setAppLanguage(el.settingLanguage.value);
});
el.langButtons?.forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.locale) setAppLanguage(btn.dataset.locale);
  });
});
el.settingAnimation.addEventListener("change", () => {
  state.settings.animation = window.OverlimitVisualQuality.normalizeQuality(el.settingAnimation.value);
  saveSettings();
  applySettings();
});
el.settingAllInStyles.forEach((input) => {
  // A selected radio still receives click for replay, but no change event.
  input.addEventListener("click", () => previewAllInMusic(input.value));
  input.addEventListener("change", () => {
    if (!input.checked || !ALL_IN_STYLES.includes(input.value)) return;
    state.settings.allInStyle = input.value;
    saveSettings();
    applySettings();
    tellAllInStyle();
  });
});
el.btnPreviewAllIn?.addEventListener("click", () => {
  previewAllInMusic(state.settings.allInStyle);
  playAllInEffect(state.settings.allInStyle, { preview: true });
});
el.settingSfx.addEventListener("input", () => {
  state.settings.sfx = Number(el.settingSfx.value);
  saveSettings();
  applySettings();
});
el.settingMusic.addEventListener("input", () => {
  state.settings.music = Number(el.settingMusic.value);
  saveSettings();
  applySettings();
});
el.btnMusicRetry?.addEventListener("click", () => tableMusicPlayer.retry());
document.addEventListener("keydown", (event) => {
  const top = visibleModalLayers().at(-1);
  if (top === el.quickStartModal && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
    event.preventDefault();
    if (event.key === "ArrowLeft") changeQuickStartPage(-1);
    else if (event.key === "ArrowRight") changeQuickStartPage(1);
    else if (event.key === "Home") renderQuickStartPage(1);
    else renderQuickStartPage(QUICKSTART_PAGE_COUNT);
    return;
  }
  if (event.key !== "Escape") return;
  if (!top) {
    if (el.skillLab?.classList.contains("active")) {
      event.preventDefault();
      returnFromSkillLab();
      return;
    }
    if (isNullifyTargeting()) cancelNullifyTargeting();
    return;
  }
  if (top === byId("loan-debt-modal")) {
    setModalVisible(top, false);
  } else if (top === el.quickStartImageModal) {
    closeQuickStartImage();
  } else if (top === el.quickStartModal) {
    closeQuickStart();
  } else if (top === el.skillPreviewModal) {
    closeSkillPreview();
  } else if (top === el.rulesModal) {
    closeRulesHandbook();
  } else if (top === el.settingsModal) {
    setModalVisible(top, false);
    el.btnSettings.focus();
  } else if (top === el.leaveConfirmModal) {
    top.classList.add("hidden");
    el.btnBackGame.focus();
  } else if (top === el.nicknameModal || top === el.lobbyJoinModal) {
    closeLobbyModal(top);
  } else if (top === el.joinPasswordModal) {
    closeJoinPasswordModal();
    el.inputRoom.focus();
  } else if (top === el.skillChoiceModal) {
    closeSkillChoiceModal();
  } else if (top === el.skillPrivateModal) {
    top.classList.add("hidden");
  }
});

socket.on("connect", () => {
  setConnectionUI(true);
  tellAllInStyle();
  playTone("connect");
  const savedRoom = safeStorageGet("sessionStorage", STORAGE.roomId);
  const savedToken = safeStorageGet("sessionStorage", STORAGE.reconnectToken);
  if (savedRoom && savedToken && !state.deliberateLeave) {
    state.roomId = savedRoom;
    state.reconnectToken = savedToken;
    setPlayerName(safeStorageGet("sessionStorage", STORAGE.playerName) || state.myName);
    state.atLobby = false;
    state.reconnecting = true;
    showScreen("wait");
    emitJoin(savedRoom);
  } else if (state.matching) {
    resumeMatchQueue();
  }
});
socket.on("disconnect", () => {
  musicSnapshotReady = false;
  updateAmbientAudio();
  endAllUiRequests();
  closeMatchInviteModal();
  setConnectionUI(false, null, { messageKey: "connection.lost" });
  playTone("disconnect");
  state.players = state.players.map((player) =>
    player.playerId === state.playerId ? Object.assign({}, player, { isConnected: false }) : player
  );
  renderState();
});
socket.on("connect_error", () => setConnectionUI(false, null, { messageKey: "connection.retrying" }));
socket.io.on("reconnect_attempt", () => setConnectionUI(false, null, { messageKey: "connection.recovering" }));
socket.io.on("reconnect_failed", () => showToast(t("connection.reconnectFailed"), "error"));

socket.on("match:queued", (payload) => {
  endUiRequest("match");
  if (state.roomId) {
    // Queued means the server has taken us out of every room; drop the one we still show.
    forgetCurrentRoom();
    showScreen("auth");
  }
  state.atLobby = false;
  state.matchQueuedAt ||= Number(payload.queuedAt || Date.now());
  state.matchEntryId = payload.entryId || "";
  state.matchSocketId = socket.id;
  state.matchSessionEndsAt ||= Date.now() + payload.sessionEndsAt - payload.sessionStartedAt;
  if (payload.playerId) {
    state.playerId = payload.playerId;
    safeStorageSet("sessionStorage", STORAGE.playerId, state.playerId);
  }
  openMatchQueueUi(payload.gameMode || state.gameMode, payload.skillMode || state.skillMode);
});

socket.on("match:found", () => {
  closeMatchQueueUi();
  closeMatchInviteModal();
  setModalVisible(el.matchContinueModal, false);
  endUiRequest("match");
});

socket.on("match:cancelled", () => {
  closeMatchQueueUi();
  closeMatchInviteModal();
  endUiRequest("match");
  if (!state.roomId) state.atLobby = true;
});

socket.on("match:timeout", () => {
  stopMatchWaitTimer();
  closeMatchInviteModal();
});

socket.on("match:prompt_continue", askToKeepMatching);

socket.on("match:invite", (payload) => {
  openMatchInviteModal(payload);
});

socket.on("match:invite:expired", () => {
  closeMatchInviteModal();
});

socket.on("match:error", (payload) => {
  endUiRequest("match");
  const msg = String(payload?.message || t("toast.matchFail"));
  // 取消与成局竞态：已不在队列时不弹错误
  if (/未在匹配/.test(String(payload?.message || "")) && (state.roomId || !state.matching)) return;
  if (!state.matching && !state.roomId) state.atLobby = true;
  showToast(localizeIncoming(payload?.message) || t("toast.matchFail"), "error");
});

socket.on("room_created", (payload) => {
  state.roomId = payload.roomId;
  state.gameMode = payload.gameMode || state.gameMode;
  el.inputRoom.value = state.roomId;
  persistSession();
});
function applyRoomJoinedPayload(payload, { fromLobby = false } = {}) {
  state.roomId = payload.roomId;
  state.gameMode = payload.gameMode || state.gameMode;
  state.skillMode = payload.skillMode || state.skillMode;
  if (Object.prototype.hasOwnProperty.call(payload, "phase") && payload.phase) {
    state.phase = payload.phase;
  }
  if (Object.prototype.hasOwnProperty.call(payload, "handNo")) state.handNo = Number(payload.handNo || 0);
  if (Object.prototype.hasOwnProperty.call(payload, "hasPassword")) {
    state.hasPassword = Boolean(payload.hasPassword);
  }
  if (Array.isArray(payload.skillCatalog) && payload.skillCatalog.length) {
    state.skillCatalog = payload.skillCatalog;
    state.skillCatalogStatus = "ready";
  }
  state.playerId = payload.playerId || state.playerId;
  state.reconnectToken = payload.reconnectToken || state.reconnectToken;
  if (Object.prototype.hasOwnProperty.call(payload, "matchSource")) {
    state.matchSource = payload.matchSource || null;
  }
  state.aiModels = Array.isArray(payload.aiModels) ? payload.aiModels : [];
  if (Array.isArray(payload.players)) state.players = payload.players;
  if (getMe()?.name) setPlayerName(getMe().name);
  if (Object.prototype.hasOwnProperty.call(payload, "presentationBarrier")) {
    syncPresentationBarrier(payload.presentationBarrier, { restored: Boolean(payload.presentationBarrier) });
  }
  persistSession();
  if (state.phase !== "showdown" && state.phase !== "end") {
    restoreConfirmedInferredEnergy();
  }
}

function resolveLobbyScreenAfterJoin() {
  const handPhases = new Set([
    "pre_flop",
    "flop",
    "turn",
    "river",
    "showdown",
    "end",
    "before_turn",
    "before_river",
  ]);
  if (handPhases.has(state.phase)) {
    showScreen("game");
    return;
  }
  const waitingForDraft =
    state.skillMode === "abyss" && ["waiting", "drafting"].includes(state.phase || "waiting");
  if (waitingForDraft || state.players.length < 2) showScreen("wait");
  else showScreen("game");
}

socket.on("room_joined", (payload) => {
  // create/join clears roomId with deliberateLeave; must allow this event through
  if (shouldIgnoreSyncEvent(payload, { allowPendingJoin: true })) return;
  endUiRequest("room");
  const enteringFromLobby = state.atLobby || !state.roomId || state.roomId !== payload.roomId;
  // Nothing of a previous room may leak in, least of all its "loadout already sent" mark.
  if (state.roomId && state.roomId !== payload.roomId) forgetCurrentRoom();
  if (enteringFromLobby) invalidateSkillChoiceIfStale({ force: true, includeDossier: true });
  state.atLobby = false;
  state.reconnecting = false;
  state.deliberateLeave = false;
  applyRoomJoinedPayload(payload, { fromLobby: enteringFromLobby });

  if (enteringFromLobby && state.skillMode === "abyss" && !isLoadoutConfigured()) {
    showToast(t("skill.needLab"), "error");
    completeReturnToLobby();
    ensureSkillCatalog().then((catalog) => {
      if (catalog.length) openSkillLab(null);
    });
    return;
  }

  resolveLobbyScreenAfterJoin();
  if (enteringFromLobby && !state.handNo) tableMusicPlayer.accent("seated");
  maybeAutoSubmitLoadout();
  renderSkillDraft();
  renderState();
});
socket.on("room_state", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  tableMusicDirector.snapshot(payload, state.roomId);
  musicSnapshotReady = true;
  if (Object.prototype.hasOwnProperty.call(payload, "presentationBarrier")) {
    const incomingId = String(payload.presentationBarrier?.id || "");
    const restored = Boolean(incomingId && incomingId !== state.presentationBarrier?.id);
    syncPresentationBarrier(payload.presentationBarrier, { restored });
  }
  state.gameMode = payload.gameMode || state.gameMode;
  state.skillMode = payload.skillMode || state.skillMode;
  state.phase = payload.phase || state.phase;
  if (Object.prototype.hasOwnProperty.call(payload, "handNo")) {
    const nextHandNo = Number(payload.handNo || 0);
    if (nextHandNo !== state.handNo && payload.phase === "pre_flop") clearKnownOpponentEnergy();
    state.handNo = nextHandNo;
  }
  if (payload.phase === "showdown" || payload.phase === "end") {
    clearConfirmedInferredEnergy();
  }
  if (Object.prototype.hasOwnProperty.call(payload, "hasPassword")) {
    state.hasPassword = Boolean(payload.hasPassword);
  }
  state.chipViewHidden = Boolean(payload.chipViewHidden);
  el.game?.classList.toggle("chip-view-hidden", state.chipViewHidden);
  if (state.chipViewHidden) {
    state.pot = null;
    state.currentBet = null;
    state.toCall = null;
    state.minRaise = null;
    state.maxBet = null;
  } else {
    if (payload.pot != null) state.pot = payload.pot;
    if (payload.currentBet != null) state.currentBet = payload.currentBet;
  }
  state.dealer = payload.dealer || null;
  if (Object.prototype.hasOwnProperty.call(payload, "activePlayerId")) {
    state.currentTurnPlayerId = payload.activePlayerId;
  } else if (Object.prototype.hasOwnProperty.call(payload, "currentPlayer")) {
    state.currentTurnPlayerId = payload.currentPlayer;
  }
  state.communityCards = payload.communityCards || state.communityCards;
  state.nullifiedCommunityCardIds = payload.nullifiedCommunityCardIds || state.nullifiedCommunityCardIds;
  if (payload.skillState) {
    state.skillState = payload.skillState;
    state.endgameWindow = Boolean(payload.skillState.endgameWindow);
    if (Array.isArray(payload.skillState.recentLog)) {
      applyAuthoritativeSkillLog(payload.skillState.recentLog);
      payload.skillState.recentLog.forEach(rememberPublicSkillIntel);
      announceFreshPassiveSkillFx(payload.skillState.recentLog);
    }
  }
  state.players = payload.players || state.players;
  state.hostId = payload.hostId || null;
  state.gallery = payload.gallery || null;
  if (payload.phase !== "showdown" && payload.phase !== "end") {
    restoreConfirmedInferredEnergy();
  }
  if (Object.prototype.hasOwnProperty.call(payload, "actionDeadline")) {
    state.actionDeadline = payload.actionDeadline;
  }
  if (Object.prototype.hasOwnProperty.call(payload, "turnId")) {
    state.turnId = payload.turnId || null;
  }
  invalidateSkillChoiceIfStale();
  if (payload.handId && payload.deckCommitment) {
    let record = state.commitments.get(payload.handId);
    if (!record) {
      record = {
        handId: payload.handId,
        mode: payload.gameMode || state.gameMode,
        skillMode: payload.skillMode || state.skillMode || "off",
        commitment: payload.deckCommitment,
      };
      state.commitments.set(record.handId, record);
      persistCommitments();
    }
    state.activeCommitment = record;
    refreshFairnessStatus();
  }
  if (payload.phase === "game_over") state.gameOver = true;
  if (!state.atLobby) {
    const handPhases = new Set([
      "pre_flop",
      "flop",
      "turn",
      "river",
      "showdown",
      "end",
      "before_turn",
      "before_river",
      "game_over",
    ]);
    if (handPhases.has(state.phase)) showScreen("game");
    else if (state.phase === "drafting" || state.players.length < 2) showScreen("wait");
    else showScreen("game");
  }
  maybeAutoSubmitLoadout();
  renderSkillDraft();
  renderState();
  releaseHeldSkillFx("state");
  announceNullificationReveals(publicNullifiedCodes(payload));
  noteMusicHand(payload);
  updateAmbientAudio();
});
socket.on("game_started", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  const openingMatch = !state.handNo && tableMusicDirector.handId !== payload.handId;
  musicHoldUntil = 0;
  lastGameOverPayload = null;
  tableMusicDirector.beginHand(state.roomId, payload.handId);
  musicSnapshotReady = true;
  clearPresentationCoordinator();
  invalidateSkillChoiceIfStale({ force: true, includeDossier: true });
  state.gameMode = payload.gameMode || state.gameMode;
  if (payload.skillMode) state.skillMode = payload.skillMode;
  state.phase = "pre_flop";
  state.gameOver = false;
  state.turnId = null;
  clearRematch();
  el.gameOverModal.classList.add("hidden");
  el.leaveConfirmModal.classList.add("hidden");
  showScreen("game");
  if (openingMatch) tableMusicPlayer.accent("opening");
  if (state.gameMode === GAME_MODE.OVERDRIVE) triggerProtocolBurst();
});
socket.on("your_cards", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  invalidateSkillChoiceIfStale({ force: true });
  // The same packet also carries cards changed by a skill. Only a new hand may
  // wipe the table, or it would cut the very effect that shows the change.
  const handId = state.activeCommitment?.handId || "";
  const newHand = !handId || handId !== state.cardsHandId;
  state.cardsHandId = handId;
  if (newHand) {
    clearHandSettlement();
    clearPresentationCoordinator();
    dropHeldSkillFx({ except: "cards" });
    getSkillFxManager()?.clear();
    revealedNullificationFxCodes = new Set();
    seenPassiveSkillFxKeys.clear();
    state.gameOver = false;
    state.showdownCards = {};
    state.communityCards = [];
    clearDealtCards();
  }
  state.myCards = payload.cards || [];
  state.bestFiveCodes = new Set();
  state.handHint = t("hand.computing");
  state.handCategory = 0;
  el.selfHandType.dataset.category = "0";
  renderState();
  releaseHeldSkillFx("cards");
  if (newHand) {
    playTone("deal");
    prepareSkillFx();
    prepareAllInFx();
  }
});
socket.on("hand_hint", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  const previousCategory = state.handCategory;
  state.handHint = payload.handName || t("hand.none");
  state.handCategory = Number(payload.category || 0);
  state.bestFiveCodes = new Set((payload.bestFive || []).map((card) => card.code));
  el.selfHandType.dataset.category = String(state.handCategory);
  renderCards();
  el.selfHandType.textContent = displayHandHint(state.handHint);
  if (state.handCategory > previousCategory) {
    pulseBoard("hand-upgrade-" + Math.min(9, state.handCategory), 850);
    playTone("upgrade");
  }
});
socket.on("community_cards", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  const previousCount = state.communityCards.length;
  state.communityCards = payload.cards || [];
  state.phase = payload.phase || state.phase;
  if (payload.nullifiedCommunityCardIds) {
    state.nullifiedCommunityCardIds = payload.nullifiedCommunityCardIds;
  }
  if (state.communityCards.length > previousCount) {
    state.currentTurnPlayerId = null;
    state.validActions = [];
    state.actionDeadline = null;
    state.turnId = null;
  }
  invalidateSkillChoiceIfStale();
  renderState();
  releaseHeldSkillFx("board");
  announceNullificationReveals(state.nullifiedCommunityCardIds);
  if (state.communityCards.length > previousCount) triggerStreetEffect(state.phase);
});
socket.on("player_turn", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  if (!payload.refreshOnly) endUiRequest("action");
  state.currentTurnPlayerId = payload.playerId;
  state.validActions = payload.playerId === state.playerId ? payload.validActions || [] : [];
  state.endgameWindow = Boolean(payload.endgameWindow);
  state.minRaise = payload.minRaise == null ? null : Number(payload.minRaise || 0);
  state.maxBet = payload.maxBet == null ? null : Number(payload.maxBet || 0);
  state.toCall = payload.toCall == null ? null : Number(payload.toCall || 0);
  state.actionDeadline = payload.actionDeadline || null;
  state.turnId = payload.turnId || null;
  invalidateSkillChoiceIfStale();
  if (payload.handId && state.commitments.has(payload.handId)) {
    state.activeCommitment = state.commitments.get(payload.handId);
  }
  if (!payload.refreshOnly) logAction(payload.playerId === state.playerId ? t("game.yourTurnLog") : t("game.oppActing"));
  renderState();
});
socket.on("action_made", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  tableMusicDirector.action(payload, { playerId: state.playerId, chipViewHidden: state.chipViewHidden });
  endUiRequest("action");
  state.currentTurnPlayerId = null;
  state.validActions = [];
  state.endgameWindow = false;
  state.actionDeadline = null;
  state.turnId = null;
  invalidateSkillChoiceIfStale({ force: true });
  if (Array.isArray(payload.playerChips)) state.players = payload.playerChips;
  if (musicHand && getMe()?.isAllIn) musicHand.allIn = true;
  if (payload.pot === null && state.chipViewHidden) state.pot = null;
  else if (typeof payload.pot === "number") state.pot = payload.pot;
  const presentedAction = payload.forcePublicAllIn
    ? "allin"
    : payload.declaredAction === "allin" && (!state.chipViewHidden || payload.playerId === state.playerId)
      ? "allin"
      : payload.action;
  const label = actionLabel(presentedAction) || presentedAction;
  logAction(t("game.playerAction", { id: payload.playerId === state.playerId ? t("game.you") : displayPlayerName(getOpponent(), t("fx.opponent")), label: label + (payload.amount ? " " + payload.amount : "") }));
  if (["call", "raise", "allin"].includes(payload.action) && payload.amount > 0) {
    flyChip(payload.playerId);
    playTone("chips");
  }
  // The server names a style only when the all-in is big enough for the show.
  const deadEndOwnsPresentation = Boolean(payload.forcePublicAllIn && getSkillFxManager()?.isPlaying("DEAD_END"));
  if (payload.allInFx && !deadEndOwnsPresentation) playAllInEffect(payload.allInFx);
  else if (!deadEndOwnsPresentation) playTone(payload.action === "allin" ? "raise" : payload.action);
  renderState();
  updateAmbientAudio();
});
socket.on("showdown", (payload) => {
  if (shouldIgnoreSyncEvent(payload) || !payload?.endgameExecutionOverride) return;
  const barrier = syncPresentationBarrier(payload.presentationBarrier, { restored: false });
  state.phase = "showdown";
  state.currentTurnPlayerId = null;
  state.validActions = [];
  state.endgameWindow = false;
  state.actionDeadline = null;
  state.turnId = null;
  renderState();
  playEndgameExecution({ barrier });
});
socket.on("hand_result", queueHandSettlement);
socket.on("hand_history", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  const hands = Array.isArray(payload.hands) ? payload.hands : [];
  state.handSettleHistory = hands
    .filter((entry) => entry && Number.isFinite(Number(entry.handNo)))
    .sort((a, b) => Number(a.handNo) - Number(b.handNo));
  syncHandHistoryButton();
});
socket.on("game_over", showGameOver);
socket.on("rematch_update", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  if (state.gameOver) updateRematch(payload);
});
socket.on("rematch_started", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  lastGameOverPayload = null;
  invalidateSkillChoiceIfStale({ force: true, includeDossier: true });
  clearRematch();
  el.gameOverModal.classList.add("hidden");
  state.gameOver = false;
  state.phase = "waiting";
  state.handNo = 0;
  state.handSettleHistory = [];
  state.settleReviewFromHistory = false;
  closeHandHistoryModal();
  clearHandSettlement();
  state.commitments = new Map();
  state.fairnessChecks = new Map();
  state.activeCommitment = null;
  state.fairnessStatus = "pending";
  safeStorageRemove("sessionStorage", STORAGE.commitments);
  if (Array.isArray(payload.players)) state.players = payload.players;
  logAction(t("game.rematchLog"));
  renderState();
});
socket.on("hand_commitment", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  const record = {
    handId: payload.handId,
    mode: payload.mode,
    skillMode: payload.skillMode || state.skillMode || "off",
    commitment: payload.commitment,
  };
  state.commitments.set(record.handId, record);
  persistCommitments();
  state.activeCommitment = record;
  refreshFairnessStatus();
  renderFairness();
});
socket.on("hand_reveal", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  verifyHandReveal(payload).catch(() => {
    recordFairnessCheck(payload?.handId, "failed");
  });
});
socket.on("player_joined", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  if (payload.players) syncPlayers(payload.players);
  if (payload.playerId && payload.playerId !== state.playerId) {
    showToast(t("toast.playerJoined"), "success");
  }
});
socket.on("player_reconnected", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  if (payload.players) syncPlayers(payload.players);
  if (payload.playerId && payload.playerId !== state.playerId) {
    showToast(t("toast.playerRestored"), "success");
    playTone("connect");
  }
});
/** Read before the player list changes: whoever left may no longer be on it. */
const playerNameOf = (playerId) => displayPlayerName(state.players.find((player) => player.playerId === playerId), t("fx.opponent"));
socket.on("player_disconnected", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  const name = playerNameOf(payload.playerId);
  if (Array.isArray(payload.players)) syncPlayers(payload.players);
  showToast(t("toast.playerDropped", { name }), "error");
  playTone("disconnect");
});
socket.on("player_left", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  const name = playerNameOf(payload.playerId);
  if (Array.isArray(payload.players)) syncPlayers(payload.players);
  else if (payload.playerId) {
    state.players = state.players.filter((p) => p.playerId !== payload.playerId);
    renderState();
  }
  showToast(t("toast.playerLeft", { name }), "info");
});
socket.on("room_closed", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  endAllUiRequests();
  resetLocalRoom();
  clearRoomSession();
  state.atLobby = true;
  showScreen("auth");
  showToast(payload.reason === "rematch_declined" ? t("toast.roomClosedLeft") : t("toast.rematchTimeout"), "info");
});
socket.on("left_room", (payload) => {
  if (payload.reason === "session_replaced") {
    resetLocalRoom();
    clearRoomSession();
    state.atLobby = true;
    showScreen("auth");
    showToast(t("toast.sessionReplaced"), "error");
  }
});
socket.on("join_error", (payload) => {
  if (payload?.code === "MULTI_TABLE") {
    const password = (el.modalJoinPassword?.value || "").trim();
    window.OverlimitMultiTable.join(payload.roomId, password);
    return;
  }
  endUiRequest("room");
  // Both seats are taken, but there is one beside the table.
  if (payload?.code === "ROOM_FULL") {
    state.atLobby = true;
    showScreen("auth");
    window.OverlimitMultiTable.offerToWatch(payload.roomId, (el.modalJoinPassword?.value || "").trim());
    return;
  }
  const wasReconnect = state.reconnecting;
  state.reconnecting = false;
  const needsPassword =
    payload?.code === "PASSWORD_REQUIRED" ||
    String(payload?.message || "").includes("密码错误") ||
    String(payload?.message || "").includes("房间密码");
  if (needsPassword && !wasReconnect) {
    state.atLobby = true;
    showScreen("auth");
    openJoinPasswordModal(payload.roomId || state.pendingJoinRoomId || (el.inputRoom.value || "").trim().toUpperCase());
    showToast(t("toast.needPassword"), "error");
    return;
  }
  state.atLobby = true;
  if (wasReconnect) {
    resetLocalRoom();
    clearRoomSession();
    showScreen("auth");
  }
  if (!wasReconnect) {
    showScreen("auth");
    openLobbyJoin();
  }
  showToast(localizeIncoming(payload.message) || t("toast.joinFail"), "error");
});
let opponentSayTimer = 0;
socket.on("bot_say", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  el.opponentSay.textContent = payload.text;
  el.opponentSay.classList.remove("hidden");
  clearTimeout(opponentSayTimer);
  opponentSayTimer = setTimeout(() => el.opponentSay.classList.add("hidden"), 4500);
});
socket.on("room:password_updated", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  endUiRequest("password");
  state.hasPassword = Boolean(payload?.hasPassword);
  if (el.waitPasswordStatus) el.waitPasswordStatus.textContent = state.hasPassword ? t("wait.pwdOn") : t("wait.pwdOff");
  showToast(state.hasPassword ? t("wait.pwdSet") : t("wait.pwdCleared"), "success");
});
socket.on("action_error", (payload) => {
  endUiRequest("action");
  endUiRequest("password");
  showToast(payload.message || t("toast.actionFail"), "error");
});
socket.on("room_fault", (payload) => {
  const message = payload?.message || t("server.aborted");
  showToast(message, "error");
});

setPlayerName(state.myName);
if (state.roomId) el.inputRoom.value = state.roomId;
state.savedLoadout = loadSavedLoadout();
state.selectedLoadout = [...state.savedLoadout];
setMode(GAME_MODE.STANDARD);
setSkillMode("off");
// Persist the normalized two-tier choice and discard legacy visual switches.
saveSettings();
applySettings();
applyLanguage();
renderLobbyLoadout();
ensureSkillCatalog().then(() => {
  const validation = validateLoadoutIds(state.savedLoadout);
  if (state.skillCatalogStatus === "ready" && state.savedLoadout.length && !validation.ok) {
    state.selectedLoadout = [];
    showToast(t("toast.invalidBuild"), "error");
  } else {
    state.selectedLoadout = [...state.savedLoadout];
  }
  renderLobbyLoadout();
  renderSkillDraft();
});
if (hasPendingReconnect) showScreen("wait");
renderState();
syncTableRailAccessibility();
window.addEventListener("resize", syncTableRailAccessibility, { passive: true });

// 页面本身从不滚动。手机键盘收起后，浏览器可能把整页留在被推开的位置，这里推回原位。
function settlePage() {
  if (document.activeElement?.matches?.("input, textarea")) return;
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
}
window.addEventListener("scroll", settlePage, { passive: true });
document.addEventListener("focusout", () => requestAnimationFrame(settlePage));

/* ========== 深渊技能 UI ========== */
function setSkillMode(mode) {
  const from = el.lobbyModeCards.find((card) => card.dataset.lobbyModeCard === state.skillMode);
  state.skillMode = mode === "abyss" ? "abyss" : "off";
  syncLobbySelection();
  overdriveBattery?.jump(from);
}

function loadoutLoad(ids) {
  return ids.reduce((sum, id) => {
    const def = state.skillCatalog.find((s) => s.id === id);
    return sum + (def?.load || 0);
  }, 0);
}

function renderSkillDraft() {
  if (!el.skillDraftPanel) return;
  const show = state.skillMode === "abyss" && ["waiting", "drafting"].includes(state.phase || "waiting");
  el.skillDraftPanel.classList.toggle("hidden", !show);
  if (!show) return;
  const me = getMe();
  const ownSkills = state.skillSelf || me?.skills || {};
  const confirmed = Boolean(ownSkills.loadoutConfirmed);
  const invalidBuild = ownSkills.buildStatus === "INVALID_BUILD";
  const equippedIds = Array.isArray(ownSkills.equippedSkillIds)
    ? ownSkills.equippedSkillIds
    : [];
  const draftIds = confirmed && equippedIds.length ? equippedIds : state.selectedLoadout;
  const load = loadoutLoad(draftIds);
  const { minEquipped, maxEquipped, maxLoad } = currentSkillBuildLimits();
  el.skillDraftPanel.classList.toggle("is-confirmed", confirmed);
  el.draftLoadMeter.textContent = load + " / " + maxLoad;
  el.draftStatus.textContent = invalidBuild
    ? t("lab.duplicate")
    : confirmed
    ? t("wait.confirmed")
    : skillBuildRuleText();
  el.btnConfirmLoadout.disabled =
    confirmed ||
    !socket.connected ||
    state.uiPending.loadout ||
    state.selectedLoadout.length < minEquipped ||
    state.selectedLoadout.length > maxEquipped ||
    load > maxLoad;
  el.btnConfirmLoadout.classList.toggle("hidden", confirmed);
  el.skillCatalog.textContent = "";
  const visibleSkills = confirmed
    ? state.skillCatalog.filter((skill) => draftIds.includes(skill.id))
    : state.skillCatalog;
  visibleSkills.forEach((skill) => {
    const card = createSkillCatalogCard(skill, {
      selected: draftIds.includes(skill.id),
      disabled: confirmed || state.uiPending.loadout,
      onSelect: () => {
      if (confirmed) return;
      const idx = state.selectedLoadout.indexOf(skill.id);
      if (idx >= 0) state.selectedLoadout.splice(idx, 1);
      else if (state.selectedLoadout.length < maxEquipped && loadoutLoad([...state.selectedLoadout, skill.id]) <= maxLoad) {
        state.selectedLoadout.push(skill.id);
      } else {
        showToast(t("toast.loadCap"), "error");
        return;
      }
      renderSkillDraft();
      },
    });
    el.skillCatalog.appendChild(card);
  });
}

function skillAvailability(def, skills, me) {
  const tags = new Set(def?.tags || []);
  if (tags.has("PASSIVE")) return { ready: false, kind: "passive", reason: "intel.autoTrigger", cost: 0 };
  const cost = def?.id === "NULLIFICATION"
    ? Number(def.energyCosts?.board || def.energyCost || 0)
    : Number(def?.energyCost || 0);
  const handUsed = Number(skills?.skillUsesThisHand?.[def.id] || 0);
  const gameUsed = Number(skills?.skillUsesThisGame?.[def.id] || 0);
  let reason = "skill.ready";
  if (!socket.connected) reason = "skill.waitNet";
  else if (state.uiPending.skill) reason = "skill.pending";
  else if (!me || me.status === "folded" || me.status === "out") reason = "skill.exited";
  else if (Number(skills?.abyssEnergy || 0) < 0) reason = "skill.negative";
  else if (skills?.lockedThisHand || state.skillState?.fairnessActive) reason = "skill.locked";
  else if (def.id === "STEAL" && (skills?.stealTargetAvailable === false || getOpponent()?.isAllIn || getOpponent()?.chips === 0)) reason = "server.noStealTarget";
  else if (def.id === "LOAN" && skills?.loan?.borrowingLocked) reason = "loan.locked";
  else if (Array.isArray(def.allowedPhases) && def.allowedPhases.length && !def.allowedPhases.includes(state.phase)) reason = "skill.badStreet";
  else if (def.requiresActionTurn && state.currentTurnPlayerId !== state.playerId && !(def.id === "ENDGAME" && state.skillState?.endgameWindow?.playerId === state.playerId)) reason = "skill.waitTurn";
  else if (def.requiresActionTurn && me?.isAllIn && !(def.id === "ENDGAME" && state.skillState?.endgameWindow?.playerId === state.playerId)) reason = "skill.allInNoTurn";
  else if (def.requiresFirstSkillEvent && Number(skills?.skillEventsThisHand || 0) > 0) reason = "skill.firstOnly";
  else if (def.maxUsesPerHand != null && handUsed >= def.maxUsesPerHand) reason = "skill.handCap";
  else if (def.maxUsesPerGame != null && gameUsed >= def.maxUsesPerGame) reason = "skill.gameCap";
  else if (Number(skills?.abyssEnergy || 0) < cost) reason = "skill.noEnergy";
  return { ready: reason === "skill.ready", kind: "active", reason, cost };
}

function skillDefinition(skillId) {
  return state.skillCatalog.find((skill) => skill.id === skillId) || {
    id: skillId,
    name: skillId,
    load: "—",
    energyCost: "—",
    tags: [],
    description: t("skill.unsynced"),
  };
}

function uniqueSkillIds(ids) {
  return [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string"))];
}

function rememberPublicSkillIntel(entry) {
  if (!entry?.casterId || !entry?.skillId || entry.casterId === state.playerId) return;
  const current = uniqueSkillIds(state.observedSkillIdsByPlayer?.[entry.casterId]);
  if (current.includes(entry.skillId)) return;
  state.observedSkillIdsByPlayer = {
    ...(state.observedSkillIdsByPlayer || {}),
    [entry.casterId]: [...current, entry.skillId].slice(0, 4),
  };
}

function knownOpponentSkillIntel(opponent) {
  if (!opponent) return { ids: [], complete: false };
  const revealed = uniqueSkillIds(state.revealedSkillIdsByPlayer?.[opponent.playerId]);
  if (revealed.length) return { ids: revealed.slice(0, 4), complete: true };
  return {
    ids: uniqueSkillIds([
      ...(Array.isArray(opponent.skills?.knownSkills) ? opponent.skills.knownSkills : []),
      ...(Array.isArray(state.observedSkillIdsByPlayer?.[opponent.playerId])
        ? state.observedSkillIdsByPlayer[opponent.playerId]
        : []),
      ...(Array.isArray(opponent.skills?.publicEffects) ? opponent.skills.publicEffects : []),
    ]).slice(0, 4),
    complete: false,
  };
}

function createIntelSkillCard(skillId, certainty) {
  const def = skillDefinition(skillId);
  const known = certainty === "known";
  const card = document.createElement("button");
  card.type = "button";
  card.className = "intel-skill-card is-" + certainty;
  card.dataset.skillId = skillId;
  card.setAttribute("aria-label", t(known ? "intel.knownAria" : "intel.suspectedAria", { name: skillCopy(def, "name") }));
  const badge = skillBadge(skillId);
  delete badge.dataset.tipSkill;
  badge.setAttribute("aria-hidden", "true");
  const copy = document.createElement("span");
  copy.className = "intel-card-copy";
  const name = document.createElement("strong");
  name.className = "intel-card-name";
  name.textContent = skillCopy(def, "name");
  const meta = document.createElement("small");
  meta.className = "intel-card-meta";
  meta.textContent = t("intel.loadEnergy", { load: String(def.load ?? "—"), energy: skillCostText(def) || "0" });
  copy.append(name, meta);
  const source = document.createElement("span");
  source.className = "intel-card-source";
  source.textContent = t(known ? "intel.confirmed" : "intel.suspected");
  card.append(badge, copy, source);
  card.addEventListener("click", () => showSkillPreview(def, card));
  return card;
}

function syncOpponentIntelToggleAccessibility(accessibleDetails = null) {
  if (!el.btnToggleOpponentIntel) return;
  const details = accessibleDetails
    || el.btnToggleOpponentIntel.dataset.intelSummary
    || t("intel.none");
  const expanded = el.btnToggleOpponentIntel.getAttribute("aria-expanded") === "true";
  el.btnToggleOpponentIntel.dataset.intelSummary = details;
  el.btnToggleOpponentIntel.setAttribute(
    "aria-label",
    t("intel.toggleAria", {
      details,
      action: expanded ? t("intel.closeDetails") : t("intel.openDetails"),
    })
  );
}

function syncOpponentIntelSummary(opponent, known, suspected) {
  const confirmedIds = uniqueSkillIds(known?.ids).slice(0, 4);
  const suspectedIds = uniqueSkillIds(suspected)
    .filter((skillId) => !confirmedIds.includes(skillId))
    .slice(0, Math.max(0, 4 - confirmedIds.length));
  const confirmedCount = confirmedIds.length;
  const suspectedCount = suspectedIds.length;
  const entries = [
    ...confirmedIds.map((skillId) => ({ skillId, certainty: "confirmed" })),
    ...suspectedIds.map((skillId) => ({ skillId, certainty: "suspected" })),
  ];
  const summary = !opponent
    ? t("game.waitingOpponent")
    : confirmedCount && suspectedCount
      ? t("intel.confirmedSuspected", { confirmed: confirmedCount, suspected: suspectedCount })
      : confirmedCount
        ? t("intel.confirmedCount", { count: confirmedCount })
        : suspectedCount
          ? t("intel.suspectedCount", { count: suspectedCount })
          : t("intel.none");
  if (el.opponentIntelCount) el.opponentIntelCount.textContent = summary;

  const confirmedNames = confirmedIds.map((skillId) => skillCopy(skillId, "name"));
  const suspectedNames = suspectedIds.map((skillId) => skillCopy(skillId, "name"));
  const accessibleDetails = !opponent
    ? t("game.waitingOpponent")
    : entries.length
      ? [
          confirmedNames.length ? t("intel.confirmedList", { names: listJoin(confirmedNames) }) : "",
          suspectedNames.length ? t("intel.suspectedList", { names: listJoin(suspectedNames) }) : "",
        ].filter(Boolean).join(listSeparator("semicolon"))
      : t("intel.none");

  if (el.opponentIntelSlots) {
    const currentTags = [...el.opponentIntelSlots.children];
    const usedTags = new Set();
    entries.forEach((entry) => {
      const intelKey = entry.certainty + ":" + entry.skillId;
      let tag = currentTags.find((candidate) => (
        !usedTags.has(candidate) && candidate.dataset.intelKey === intelKey
      ));
      if (!tag) {
        tag = document.createElement("span");
        tag.innerHTML = window.OverlimitIcons.skill(entry.skillId);
        tag.dataset.tipSkill = entry.skillId;
        paintSkill(tag, entry.skillId);
      }
      const confirmed = entry.certainty === "confirmed";
      const semanticLabel = (confirmed ? t("intel.confirmedList", { names: skillCopy(entry.skillId, "name") }) : t("intel.suspectedList", { names: skillCopy(entry.skillId, "name") }));
      tag.className = "opponent-intel-tag is-" + entry.certainty;
      tag.dataset.intelKey = intelKey;
      tag.dataset.skillId = entry.skillId;
      tag.dataset.certainty = entry.certainty;
      tag.setAttribute("aria-label", semanticLabel);
      el.opponentIntelSlots.appendChild(tag);
      usedTags.add(tag);
    });
    currentTags.forEach((tag) => {
      if (!usedTags.has(tag)) tag.remove();
    });
    el.opponentIntelSlots.classList.toggle("is-empty", entries.length === 0);
    el.opponentIntelSlots.setAttribute(
      "aria-label",
      entries.length ? accessibleDetails : t("intel.emptySlots")
    );
  }

  if (el.btnToggleOpponentIntel) {
    el.btnToggleOpponentIntel.classList.toggle("has-intel-tags", entries.length > 0);
    syncOpponentIntelToggleAccessibility(accessibleDetails);
  }
  if (el.opponentIntelLive && el.opponentIntelLive.textContent !== accessibleDetails) {
    el.opponentIntelLive.textContent = accessibleDetails;
  }
}

function renderOpponentSkillIntel() {
  if (!el.opponentSkillBar) return;
  const opponent = getOpponent();
  const known = knownOpponentSkillIntel(opponent);
  state.suspectedSkillIds = opponent ? loadCurrentSuspectedSkillIds() : [];
  const suspected = uniqueSkillIds(state.suspectedSkillIds)
    .filter((id) => !known.ids.includes(id))
    .slice(0, Math.max(0, 4 - known.ids.length));
  const visibleCount = Math.min(4, known.ids.length + suspected.length);
  const intelSignature = [
    currentLocale(),
    opponent?.playerId || "",
    known.complete ? "1" : "0",
    known.ids.join(","),
    suspected.join(","),
  ].join("|");
  if (el.opponentSkillBar.dataset.intelSignature === intelSignature) {
    el.opponentSkillField?.classList.toggle("has-complete-build", known.complete);
    el.opponentSkillField?.classList.toggle("has-intel", visibleCount > 0);
    syncOpponentIntelSummary(opponent, known, suspected);
    return;
  }
  el.opponentSkillBar.dataset.intelSignature = intelSignature;

  el.opponentSkillBar.textContent = "";
  el.opponentSkillField?.classList.toggle("has-complete-build", known.complete);
  el.opponentSkillField?.classList.toggle("has-intel", visibleCount > 0);
  syncOpponentIntelSummary(opponent, known, suspected);

  // Nothing here says how many skills there are: that is for the player to find out.
  const combined = opponent ? [
    ...known.ids.map((id) => ({ id, certainty: "known" })),
    ...suspected.map((id) => ({ id, certainty: "suspected" })),
  ] : [];
  combined.forEach((entry) => {
    el.opponentSkillBar.appendChild(createIntelSkillCard(entry.id, entry.certainty));
  });
  if (!combined.length) {
    const empty = document.createElement("p");
    empty.className = "intel-empty";
    empty.textContent = t(opponent ? "intel.waitingIntel" : "wait.waitingJoin");
    el.opponentSkillBar.appendChild(empty);
  }
  if (!opponent) {
    if (el.opponentBuildStatus) el.opponentBuildStatus.textContent = "";
    if (el.btnMarkOpponentSkills) el.btnMarkOpponentSkills.disabled = true;
    return;
  }

  if (el.opponentBuildStatus) {
    el.opponentBuildStatus.textContent = known.complete
      ? t("intel.published")
      : known.ids.length
        ? t("intel.confirmedCount", { count: known.ids.length })
        : suspected.length
          ? t("intel.localJudge")
          : t("intel.none");
  }
  if (el.btnMarkOpponentSkills) {
    el.btnMarkOpponentSkills.disabled = known.complete || !state.skillCatalog.length;
    el.btnMarkOpponentSkills.querySelector("span:last-child").textContent = known.complete
      ? t("intel.published")
      : suspected.length
        ? t("intel.edit")
        : t("intel.mark");
  }
}

function skillFeedIdentity(entry) {
  return [
    entry?.scope || "public",
    entry?.handNo || "",
    entry?.requestId || "",
    entry?.resultId || "",
    entry?.casterId || "",
    entry?.skillId || "",
    entry?.status || "",
    entry?.publicSummary || "",
  ].join("|");
}

function isProbeActivationFeed(entry) {
  if (String(entry?.scope || "") !== "self" || String(entry?.skillId || "").toUpperCase() !== "PROBE") {
    return false;
  }
  const summary = String(entry?.publicSummary || "");
  return summary.includes("发动了「试探」") || summary.includes("试探已秘密生效");
}

function skillFeedDisplayIdentity(entry) {
  if (isProbeActivationFeed(entry)) {
    return ["self", entry?.handNo || state.handNo || "hand", "PROBE", "ARMED"].join("|");
  }
  return skillFeedIdentity(entry);
}

function isGenericSecretSummary(summary) {
  return String(summary || "").trim() === "秘密技能已结算";
}

function rememberSkillFeedEntry(entry) {
  if (!entry?.publicSummary && !entry?.skillId) return;
  if (isGenericSecretSummary(entry.publicSummary)) return;
  const normalized = {
    handNo: Number(entry.handNo || state.handNo || 0),
    requestId: entry.requestId || "",
    at: Number(entry.at || Date.now()),
    casterId: entry.casterId || null,
    skillId: entry.skillId || null,
    status: entry.status || "SUCCESS",
    publicSummary: entry.publicSummary || t("intel.feedEvent"),
    scope: "public",
  };
  const key = skillFeedIdentity(normalized);
  const existing = (state.skillRecentLog || []).find((item) => skillFeedIdentity(item) === key);
  if (existing && (!normalized.at || existing.at <= normalized.at)) {
    existing.publicSummary = normalized.publicSummary;
    existing.status = normalized.status;
    return;
  }
  state.skillRecentLog = [
    ...(state.skillRecentLog || []).filter((item) => skillFeedIdentity(item) !== key),
    normalized,
  ].slice(-8);
}

function rememberPrivateSkillFeed(payload) {
  const message = String(payload?.message || "").trim();
  if (!message) return;
  const resultId = payload.resultId ? String(payload.resultId) : "";
  const normalized = {
    handNo: Number(payload.handNo || state.handNo || 0),
    requestId: payload.requestId || "",
    at: Number(payload.at || Date.now()),
    casterId: payload.casterId || state.playerId || null,
    skillId: payload.skillId || null,
    status: payload.status || "SELF",
    publicSummary: message,
    scope: "self",
    resultId,
  };
  const list = state.skillSelfLog || [];
  if (resultId && list.some((item) => item.resultId === resultId)) return;
  const displayKey = skillFeedDisplayIdentity(normalized);
  const displayIndex = list.findIndex((item) => skillFeedDisplayIdentity(item) === displayKey);
  if (displayIndex >= 0 && isProbeActivationFeed(normalized)) {
    const next = [...list];
    const existing = next[displayIndex];
    const preferIncoming = normalized.publicSummary.includes("已秘密生效")
      || !String(existing.publicSummary || "").includes("已秘密生效");
    next[displayIndex] = {
      ...existing,
      ...normalized,
      publicSummary: preferIncoming ? normalized.publicSummary : existing.publicSummary,
    };
    state.skillSelfLog = next.slice(-16);
    return;
  }
  const key = skillFeedIdentity(normalized);
  state.skillSelfLog = [
    ...list.filter((item) => skillFeedIdentity(item) !== key),
    normalized,
  ].slice(-16);
}

function applyAuthoritativeSkillLog(entries) {
  if (!Array.isArray(entries)) return;
  state.skillRecentLog = [];
  entries.forEach(rememberSkillFeedEntry);
}

function applySkillRuntimeUi() {
  renderPlayers();
  renderActions();
  renderSkillHud();
}

function renderSkillFeed() {
  if (!el.skillLog) return;
  const merged = [...(state.skillRecentLog || []), ...(state.skillSelfLog || [])]
    .sort((left, right) => Number(left.at || 0) - Number(right.at || 0));
  const entries = merged.slice(-12).reverse();
  const feedSignature = currentLocale() + "|" + merged.map((entry) => skillFeedIdentity(entry) + "@" + Number(entry.at || 0)).join(";");
  if (el.skillLog.dataset.feedSignature === feedSignature) {
    if (el.skillFeedCount) el.skillFeedCount.textContent = merged.length ? String(merged.length) : "";
    return;
  }
  el.skillLog.dataset.feedSignature = feedSignature;
  el.skillLog.textContent = "";
  if (el.skillFeedCount) el.skillFeedCount.textContent = merged.length ? String(merged.length) : "";
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "skill-feed-empty";
    const text = document.createElement("strong");
    text.textContent = t("intel.feedEmpty");
    empty.append(text);
    el.skillLog.appendChild(empty);
    return;
  }

  entries.forEach((entry) => {
    const line = document.createElement("article");
    const mine = entry.scope === "self" || entry.casterId === state.playerId;
    const status = String(entry.status || "SUCCESS").toLowerCase();
    line.className = "skill-feed-entry is-" + status + (mine ? " is-self" : "");
    const art = document.createElement("span");
    art.className = "skill-feed-art";
    art.setAttribute("aria-hidden", "true");
    art.innerHTML = entry.skillId ? window.OverlimitIcons.skill(entry.skillId) : window.OverlimitIcons.ui("info");
    if (entry.skillId) paintSkill(line, entry.skillId);
    const copy = document.createElement("div");
    const label = document.createElement("span");
    label.className = "skill-feed-label";
    const time = Number(entry.at) > 0
      ? new Date(Number(entry.at)).toLocaleTimeString(currentLocale() === "en-US" ? "en-US" : "zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" })
      : "";
    label.textContent = [time, mine ? t("intel.me") : displayPlayerName(getOpponent(), t("fx.opponent"))].filter(Boolean).join(" ");
    const summary = document.createElement("strong");
    summary.textContent = localizeIncoming(entry.publicSummary) || t("intel.feedEvent");
    copy.append(label, summary);
    line.append(art, copy);
    el.skillLog.appendChild(line);
  });
}

function openLoanDebts() {
  renderLoanDebts();
  setModalVisible(byId("loan-debt-modal"), true);
}

function renderLoanDebts() {
  const loan = state.skillSelf?.loan;
  const debts = loan?.tranches || [];
  const visible = state.skillMode === "abyss" && debts.length > 0;
  const summary = byId("btn-loan-debts");
  summary.classList.toggle("hidden", !visible);
  byId("settle-loan").classList.toggle("hidden", !visible);
  summary.textContent = t("loan.summary", {
    debts: listJoin([["loan.chips", loan?.chipDebt], ["loan.energyPoints", loan?.energyDebt]]
      .filter(([, amount]) => amount).map(([key, amount]) => t(key, { amount }))),
  });
  summary.classList.toggle("is-locked", Boolean(loan?.borrowingLocked));
  summary.title = t(loan?.borrowingLocked ? "loan.locked" : "loan.sameHand");
  summary.setAttribute("aria-label", `${summary.textContent}. ${summary.title}. ${t("loan.repay")}`);
  const status = byId("loan-debt-status");
  status.textContent = t(!debts.length ? "loan.available" : loan.state === "DEFAULTED" ? "loan.defaulted" : loan.borrowingLocked ? "loan.locked" : "loan.sameHand");
  status.classList.toggle("is-defaulted", loan?.state === "DEFAULTED");
  const list = byId("loan-debt-list");
  const signature = JSON.stringify([currentLocale(), debts, loanRepaymentPending, socket.connected]);
  if (list.dataset.signature === signature) return;
  list.dataset.signature = signature;
  list.replaceChildren();
  debts.forEach((debt, index) => {
    const row = document.createElement("div");
    row.className = "loan-debt-row";
    row.dataset.debtId = debt.id;
    const title = document.createElement("strong");
    title.textContent = t(debt.kind === "chip" ? "loan.chipDue" : "loan.energyDue", { number: index + 1, amount: debt.amount });
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button-primary";
    button.textContent = t(loanRepaymentPending?.debtId === debt.id ? "loan.pending" : "loan.repay");
    button.disabled = !debt.canRepay || Boolean(loanRepaymentPending) || !socket.connected;
    button.setAttribute("aria-label", listJoin([title.textContent, t("loan.repay")]));
    button.addEventListener("click", () => {
      if (loanRepaymentPending || !socket.connected) return;
      // getRandomValues also works on local-network HTTP; randomUUID requires HTTPS.
      const requestId = "repay_" + Array.from(crypto.getRandomValues(new Uint32Array(4)), (value) => value.toString(16).padStart(8, "0")).join("");
      loanRepaymentPending = { requestId, debtId: debt.id };
      socket.emit("loan:repay", {
        ...loanRepaymentPending, roomId: state.roomId,
        handId: state.activeCommitment?.handId || null,
      });
      renderLoanDebts();
    });
    const details = document.createElement("small");
    details.textContent = [
      t("loan.principal", { amount: debt.principal }),
      t(debt.defaultApplied ? "loan.penalty" : debt.graceHandsRemaining === 0 ? "loan.finalWindow" : "loan.grace", { amount: debt.penalty, count: debt.graceHandsRemaining }),
      debt.fairnessAdjusted ? t("loan.fairness") : "",
      debt.blockedReason ? t("loan.errors." + debt.blockedReason) : "",
    ].filter(Boolean).join(listSeparator("semicolon"));
    row.append(title, button, details);
    list.appendChild(row);
  });
}

byId("btn-loan-debts").addEventListener("click", openLoanDebts);
byId("settle-loan").addEventListener("click", openLoanDebts);
byId("btn-loan-close").addEventListener("click", () => setModalVisible(byId("loan-debt-modal"), false));
byId("loan-debt-modal").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) setModalVisible(event.currentTarget, false);
});
socket.on("loan:repayment:result", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  if (loanRepaymentPending && payload.requestId && payload.requestId !== loanRepaymentPending.requestId) return;
  loanRepaymentPending = null;
  if (payload.loan) state.skillSelf = { ...(state.skillSelf || {}), loan: payload.loan };
  renderLoanDebts();
  showToast(payload.ok ? t("loan.repaid") : (payload.message ? localizeIncoming(payload.message) : t("loan.errors." + payload.reason)), payload.ok ? "success" : "error");
});
socket.on("loan:state", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  state.skillSelf = { ...(state.skillSelf || {}), loan: payload.loan };
  renderSkillHud();
});
socket.on("disconnect", () => { loanRepaymentPending = null; renderLoanDebts(); });

let topSecretDisarmPendingHandId = null;

socket.on("top-secret:result", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  if (payload.handId && payload.handId !== state.activeCommitment?.handId) return;
  topSecretDisarmPendingHandId = null;
  if (payload.self) state.skillSelf = payload.self;
  if (!payload.ok) showToast(t("secretGuard.unavailable"), "error");
  renderSkillHud();
});
socket.on("disconnect", () => { topSecretDisarmPendingHandId = null; renderSkillHud(); });

function renderTopSecretControl(btn, selfSkills, displayName) {
  const guard = selfSkills.topSecretState;
  const locked = guard !== "ARMED";
  const on = guard === "ARMED" || guard === "ACTIVE_LOCKED";
  const pending = topSecretDisarmPendingHandId === state.activeCommitment?.handId;
  btn.classList.add("top-secret-guard");
  btn.dataset.guard = guard || "UNAVAILABLE";
  btn.dataset.on = String(on);
  btn.disabled = !socket.connected || !selfSkills.topSecretCanDisarm || pending;
  btn.classList.remove("is-ready");
  const hint = t(guard === "ACTIVE_LOCKED" ? "secretGuard.active"
    : guard === "DISARMED_LOCKED" ? "secretGuard.off" : "secretGuard.armed");
  const label = t("secretGuard.label", { name: displayName, value: on ? "ON" : "OFF" });
  btn.dataset.reason = hint;
  btn.setAttribute("aria-label", label + ". " + hint);
  btn.classList.toggle("is-armed", on);
  // The guard is a switch for this hand: on, off, or already settled either way.
  const guardState = document.createElement("span");
  guardState.className = "skill-use-passive secret-guard-state";
  guardState.innerHTML = locked ? window.OverlimitIcons.ui("lock") : "";
  guardState.append(t(on ? "secretGuard.on" : "secretGuard.offShort"));
  btn.querySelector(".skill-use-passive")?.remove();
  btn.appendChild(guardState);
  btn.addEventListener("click", () => {
    if (btn.disabled || !state.activeCommitment?.handId) return;
    topSecretDisarmPendingHandId = state.activeCommitment.handId;
    btn.disabled = true;
    socket.emit("top-secret:disarm", {
      roomId: state.roomId, handId: state.activeCommitment.handId,
    });
  });
}

/** Skills already set for this hand: their tile stays lit until they are spent. */
function armedSkillIds(self) {
  return new Set([
    ["DEEP_BREATH", self.breathArmed], ["DEFENSE", self.defenseActive], ["COUNTER", self.counterArmed],
    ["BLOOD_BATTLE", self.bloodBattleActive], ["DESPERATION", self.desperationActive], ["DEAD_END", self.deadEndActive],
    ["RETREAT", self.retreatActive], ["PROBE", self.probeActive], ["DISGUISE", self.disguiseActive],
  ].filter(([, active]) => active).map(([id]) => id));
}

function renderSkillHud() {
  if (!el.skillHud) return;
  renderLoanDebts();
  const enabled = state.skillMode === "abyss";
  const fairnessLocked = Boolean(enabled && state.skillState?.fairnessActive);
  [el.selfFairnessLock, el.opponentFairnessLock].forEach((badge) => {
    if (!badge) return;
    badge.classList.toggle("hidden", !fairnessLocked);
    badge.setAttribute("aria-hidden", fairnessLocked ? "false" : "true");
  });
  el.game?.classList.toggle("fairness-lock-active", fairnessLocked);
  el.skillHud.classList.toggle("hidden", !enabled);
  el.board?.classList.toggle("skills-disabled", !enabled);
  el.game?.classList.toggle("no-skills", !enabled);
  el.worldTable?.classList.toggle("no-skills", !enabled);
  if (!enabled) {
    el.opponentSkillField?.classList.remove("is-mobile-open");
    el.tableTelemetry?.classList.remove("is-feed-open");
    el.btnToggleOpponentIntel?.setAttribute("aria-expanded", "false");
    el.btnToggleSkillFeed?.setAttribute("aria-expanded", "false");
  }
  syncTableRailAccessibility();
  renderOpponentSkillIntel();
  renderSkillFeed();
  if (!enabled) {
    if (el.skillBar) {
      el.skillBar.textContent = "";
      delete el.skillBar.dataset.signature;
    }
    renderOpponentEnergy();
    return;
  }
  const me = getMe();
  const selfSkills = state.skillSelf || {};
  if (topSecretDisarmPendingHandId !== state.activeCommitment?.handId || selfSkills.topSecretState !== "ARMED") {
    topSecretDisarmPendingHandId = null;
  }
  el.selfEnergy.textContent = String(selfSkills.abyssEnergy ?? 0);
  const energyCap = Number(selfSkills.energyCap || 8);
  if (el.selfEnergyCap) el.selfEnergyCap.textContent = String(energyCap);
  if (el.selfEnergyPips) {
    if (el.selfEnergyPips.childElementCount !== energyCap) el.selfEnergyPips.innerHTML = "<i></i>".repeat(Math.min(16, energyCap));
    [...el.selfEnergyPips.children].forEach((pip, index) => pip.classList.toggle("is-on", index < Number(selfSkills.abyssEnergy || 0)));
  }
  renderOpponentEnergy();
  const controlLabel = selfSkills.lockedThisHand ? t("intel.silenceLock") : "";
  el.skillSilenceFlag.textContent = controlLabel;
  el.skillSilenceFlag.classList.toggle("hidden", !controlLabel);
  const equippedSkillIds = selfSkills.equippedSkillIds || [];
  el.skillBar.dataset.count = String(equippedSkillIds.length);
  const hudSignature = equippedSkillIds.map((skillId) => {
    const def = state.skillCatalog.find((skill) => skill.id === skillId) || {
      id: skillId,
      energyCost: 0,
      tags: [],
    };
    const availability = skillAvailability(def, selfSkills, me);
    const guardSignature = skillId === "TOP_SECRET"
      ? [selfSkills.topSecretState, selfSkills.topSecretCanDisarm, topSecretDisarmPendingHandId, socket.connected].join(":") : "";
    return [currentLocale(), skillId, armedSkillIds(selfSkills).has(skillId) ? "armed" : "", availability.kind, availability.ready ? "1" : "0", availability.reason, availability.cost, guardSignature].join(":");
  }).join("|");
  if (el.skillBar.dataset.signature === hudSignature) {
    syncNullifyTargeting();
    return;
  }
  el.skillBar.dataset.signature = hudSignature;
  el.skillBar.textContent = "";
  equippedSkillIds.forEach((skillId) => {
    const def = state.skillCatalog.find((skill) => skill.id === skillId) || {
      id: skillId,
      name: skillId,
      energyCost: 0,
      tags: [],
    };
    const availability = skillAvailability(def, selfSkills, me);
    const slot = document.createElement("div");
    slot.className = "skill-slot is-" + availability.kind;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "skill-use-btn is-" + availability.kind;
    btn.dataset.skillUseId = skillId;
    btn.classList.toggle("is-ready", availability.ready);
    btn.disabled = !availability.ready;
    const reasonText = t(availability.reason);
    btn.dataset.reason = reasonText;
    slot.dataset.tipSkill = skillId;
    paintSkill(slot, skillId);
    btn.classList.toggle("is-armed", armedSkillIds(selfSkills).has(skillId));
    const isPassive = availability.kind === "passive";
    const displayName = skillCopy(def, "name");
    btn.setAttribute(
      "aria-label",
      isPassive
        ? t("skill.ariaPassive", { name: displayName, reason: reasonText })
        : t("skill.ariaActive", { name: displayName, reason: reasonText })
    );

    const art = document.createElement("span");
    art.className = "skill-use-art";
    art.innerHTML = window.OverlimitIcons.picture(skillId);
    const skillName = document.createElement("span");
    skillName.className = "skill-use-name";
    skillName.textContent = displayName;
    btn.append(art, skillName);

    if (isPassive) {
      const passiveTag = document.createElement("span");
      passiveTag.className = "skill-use-passive";
      passiveTag.textContent = t("intel.passive");
      btn.appendChild(passiveTag);
    }

    if (!isPassive) {
      const skillCost = document.createElement("span");
      skillCost.className = "skill-use-cost";
      skillCost.textContent = String(availability.cost);
      btn.appendChild(skillCost);
    }
    if (skillId === "TOP_SECRET") renderTopSecretControl(btn, selfSkills, displayName);
    else btn.addEventListener("click", () => useSkill(skillId, def));
    slot.append(btn, createSkillZoomButton(def));
    el.skillBar.appendChild(slot);
  });
  syncNullifyTargeting();
}

function emitSkillUse(skillId, target = {}) {
  if (!beginRealtimeRequest("skill", 5000)) return false;
  const requestId = "req_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
  rememberSkillFxRequest(requestId, skillId, target);
  socket.emit("skill:use", {
    skillId,
    target,
    requestId,
    handId: state.activeCommitment?.handId || null,
    turnId: state.turnId,
    phase: state.phase,
  });
  return true;
}

function cardChoiceLabel(card) {
  if (!card) return t("lab.unknownCard");
  return (card.rank === "T" ? "10" : card.rank) + suitText(card.suit);
}

function cardCodeLabel(code) {
  const suit = { S: "♠", H: "♥", C: "♣", D: "♦" }[code?.[0]] || "";
  const rank = code?.slice(1) === "T" ? "10" : code?.slice(1) || "?";
  return rank + suit;
}

function futureBoardIndexes() {
  const start = Math.max(0, Math.min(5, state.communityCards.length));
  return Array.from({ length: Math.max(0, 5 - start) }, (_unused, index) => start + index);
}

function prepareSkillChoiceModal({ variant = "default", step, confirmLabel } = {}) {
  el.skillChoiceModal.dataset.variant = variant;
  if (el.skillChoiceStep) el.skillChoiceStep.textContent = step ?? t("choice.pickTarget");
  el.skillChoiceFilters?.classList.add("hidden");
  if (el.skillChoiceFilters) el.skillChoiceFilters.textContent = "";
  el.skillChoiceText?.classList.remove("hidden");
  if (el.skillChoiceSelection) el.skillChoiceSelection.textContent = t("common.noneSelected");
  el.btnSkillChoiceConfirm.textContent = confirmLabel || t("common.confirmLaunch");
  el.btnSkillChoiceConfirm.disabled = true;
  el.skillChoiceBody.textContent = "";
}

function chooseSkillTarget(button, option) {
  el.skillChoiceBody.querySelectorAll(".is-target-selected, .selected").forEach((node) => {
    node.classList.remove("is-target-selected", "selected");
    if (node.matches("button")) node.setAttribute("aria-pressed", "false");
  });
  button.classList.add("is-target-selected", "selected");
  button.setAttribute("aria-pressed", "true");
  state.pendingChoice.payload.target = { ...option.target };
  el.btnSkillChoiceConfirm.disabled = false;
  if (el.skillChoiceSelection) el.skillChoiceSelection.textContent = option.selectionLabel || option.label;
}

function createGenericSkillChoice(option) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "skill-choice-card target-card-choice tactical-option";
  btn.setAttribute("aria-pressed", "false");
  if (option.tone) btn.dataset.tone = option.tone;
  const signal = document.createElement("span");
  signal.className = "tactical-option-signal";
  signal.innerHTML = window.OverlimitIcons.skill(state.pendingChoice?.skillId);
  paintSkill(signal, state.pendingChoice?.skillId);
  const copy = document.createElement("span");
  copy.className = "tactical-option-copy";
  const title = document.createElement("strong");
  title.textContent = option.title || option.label;
  copy.append(title);
  if (option.detail) {
    const detail = document.createElement("small");
    detail.textContent = option.detail;
    copy.append(detail);
  }
  btn.append(signal, copy);
  btn.addEventListener("click", () => chooseSkillTarget(btn, option));
  return btn;
}

function renderDestinyChoices(options) {
  const suitInfo = {
    S: { symbol: "♠", name: t("choice.spades"), tone: "black" },
    H: { symbol: "♥", name: t("choice.hearts"), tone: "red" },
    C: { symbol: "♣", name: t("choice.clubs"), tone: "black" },
    D: { symbol: "♦", name: t("choice.diamonds"), tone: "red" },
  };
  const matrix = document.createElement("div");
  matrix.className = "destiny-card-matrix";
  Object.entries(suitInfo).forEach(([suit, info]) => {
    const row = document.createElement("section");
    row.className = "destiny-suit-row";
    row.dataset.tone = info.tone;
    const label = document.createElement("header");
    label.innerHTML = "<span>" + info.symbol + "</span><strong>" + info.name + "</strong>";
    const grid = document.createElement("div");
    options.filter((option) => option.target?.cardCode?.[0] === suit).forEach((option) => {
      const code = option.target.cardCode;
      const rank = code.slice(1) === "T" ? "10" : code.slice(1);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "destiny-card-choice";
      btn.dataset.tone = info.tone;
      btn.setAttribute("aria-label", t("choice.riverAria", { label: option.label }));
      btn.setAttribute("aria-pressed", "false");
      btn.innerHTML = "<strong>" + rank + "</strong><span>" + info.symbol + "</span>";
      btn.style.backgroundImage = window.OverlimitCardArt.faceUrl(code);
      btn.addEventListener("click", () => chooseSkillTarget(btn, {
        ...option,
        selectionLabel: t("choice.riverLocked", { label: option.label }),
      }));
      grid.appendChild(btn);
    });
    row.append(label, grid);
    matrix.appendChild(row);
  });
  el.skillChoiceBody.appendChild(matrix);
}

function cheatTargetLabel(option) {
  const target = option.target || {};
  if (target.zone === "opponent") return { zone: t("choice.zoneOpp"), label: t("choice.hiddenHoleN", { n: Number(target.index || 0) + 1 }) };
  if (target.zone === "community") return { zone: t("choice.zoneBoard"), label: t("choice.seatCard", { n: Number(target.index || 0) + 1, card: cardChoiceLabel(state.communityCards[target.index]) }) };
  if (target.zone === "future") return { zone: t("choice.zoneFuture"), label: t("choice.seatN", { n: Number(target.index || 0) + 1 }) };
  if (target.zone === "next") return { zone: t("choice.zoneDeal"), label: t("choice.nextDeal") };
  return { zone: t("choice.zoneDeck"), label: t("choice.hiddenDraw") };
}

function renderCheatChoices(options) {
  const sourceIndexes = [...new Set(options.map((option) => Number(option.target?.ownIndex || 0)))];
  const shell = document.createElement("div");
  shell.className = "cheat-exchange-console";
  const sourceRail = document.createElement("div");
  sourceRail.className = "cheat-source-rail";
  const targetPanels = document.createElement("div");
  targetPanels.className = "cheat-target-panels";

  const activateSource = (ownIndex) => {
    sourceRail.querySelectorAll("button").forEach((button) => {
      const active = Number(button.dataset.ownIndex) === ownIndex;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    targetPanels.querySelectorAll(".cheat-target-panel").forEach((panel) => {
      panel.classList.toggle("is-active", Number(panel.dataset.ownIndex) === ownIndex);
    });
    targetPanels.querySelectorAll(".is-target-selected, .selected").forEach((node) => node.classList.remove("is-target-selected", "selected"));
    state.pendingChoice.payload.target = {};
    el.btnSkillChoiceConfirm.disabled = true;
    if (el.skillChoiceSelection) el.skillChoiceSelection.textContent = t("choice.swapSelected");
  };

  sourceIndexes.forEach((ownIndex, sourcePosition) => {
    const ownCard = state.myCards[ownIndex];
    const source = document.createElement("button");
    source.type = "button";
    source.className = "cheat-source-tab";
    source.dataset.ownIndex = String(ownIndex);
    source.setAttribute("role", "tab");
    source.setAttribute("aria-selected", sourcePosition === 0 ? "true" : "false");
    const miniCard = createCard(ownCard, { reveal: true });
    miniCard.classList.add("skill-source-card");
    const sourceCopy = document.createElement("span");
    sourceCopy.innerHTML = "<small>" + t("choice.swapHole") + "</small><strong>" + cardChoiceLabel(ownCard) + "</strong>";
    source.append(miniCard, sourceCopy);
    source.addEventListener("click", () => activateSource(ownIndex));
    sourceRail.appendChild(source);

    const panel = document.createElement("section");
    panel.className = "cheat-target-panel" + (sourcePosition === 0 ? " is-active" : "");
    panel.dataset.ownIndex = String(ownIndex);
    options.filter((option) => Number(option.target?.ownIndex || 0) === ownIndex).forEach((option) => {
      const targetInfo = cheatTargetLabel(option);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cheat-target-choice";
      btn.setAttribute("aria-pressed", "false");
      btn.innerHTML = "<span>" + targetInfo.zone + "</span><strong>" + targetInfo.label + "</strong><small>" + t("choice.exactSwap") + "</small>";
      btn.addEventListener("click", () => chooseSkillTarget(btn, {
        ...option,
        selectionLabel: cardChoiceLabel(ownCard) + " ↔ " + targetInfo.label,
      }));
      panel.appendChild(btn);
    });
    targetPanels.appendChild(panel);
  });

  shell.append(sourceRail, targetPanels);
  el.skillChoiceBody.appendChild(shell);
  if (sourceIndexes.length) activateSource(sourceIndexes[0]);
}

function isNullifyTargeting() {
  return state.pendingChoice?.type === "NULLIFY_BOARD";
}

function currentSkillEnergy() {
  return Number((state.skillSelf || getMe()?.skills || {}).abyssEnergy || 0);
}

function syncNullifyTargeting() {
  const on = isNullifyTargeting();
  const canHole = on && currentSkillEnergy() >= 7;
  el.game?.classList.toggle("is-nullify-targeting", on);
  el.game?.classList.toggle("can-nullify-hole", canHole);
  el.skillBoardTargetBar?.classList.toggle("hidden", !on);
  el.skillBoardTargetBar?.setAttribute("aria-hidden", on ? "false" : "true");
  document.querySelectorAll("#skill-bar .skill-use-btn").forEach((button) => {
    const active = on && button.dataset.skillUseId === "NULLIFICATION";
    button.classList.toggle("is-targeting", active);
    if (active) button.setAttribute("aria-pressed", "true");
    else button.removeAttribute("aria-pressed");
  });
}

function beginNullifyTargeting() {
  state.pendingChoice = {
    type: "NULLIFY_BOARD",
    skillId: "NULLIFICATION",
    payload: { target: {} },
    context: {
      handId: state.activeCommitment?.handId || null,
      turnId: state.turnId || null,
      phase: state.phase || null,
    },
  };
  if (el.community) delete el.community.dataset.rowSignature;
  if (el.opponentCards) delete el.opponentCards.dataset.rowSignature;
  renderCards();
  syncNullifyTargeting();
}

function cancelNullifyTargeting({ restoreFocus = true } = {}) {
  if (!isNullifyTargeting()) {
    syncNullifyTargeting();
    return false;
  }
  state.pendingChoice = null;
  if (el.community) delete el.community.dataset.rowSignature;
  if (el.opponentCards) delete el.opponentCards.dataset.rowSignature;
  syncNullifyTargeting();
  renderCards();
  if (restoreFocus) {
    requestAnimationFrame(() => {
      const target = document.querySelector('#skill-bar .skill-use-btn[data-skill-use-id="NULLIFICATION"]');
      target?.focus();
    });
  }
  return true;
}

function commitNullifyTarget(target) {
  if (!isNullifyTargeting()) return;
  if (!emitSkillUse("NULLIFICATION", target)) return;
  cancelNullifyTargeting({ restoreFocus: false });
}

function handleNullifyBoardClick(event) {
  if (!isNullifyTargeting()) return;
  const card = event.target.closest?.(".card");
  if (!card || !el.community?.contains(card)) return;
  const boardIndex = Number(card.dataset.boardIndex);
  if (!Number.isInteger(boardIndex) || boardIndex < 0 || boardIndex > 4) return;
  event.preventDefault();
  commitNullifyTarget({ mode: "board", boardIndex });
}

function handleNullifyHoleClick(event) {
  if (!isNullifyTargeting()) return;
  const card = event.target.closest?.(".card");
  if (!card || !el.opponentCards?.contains(card)) return;
  event.preventDefault();
  if (currentSkillEnergy() < 7) {
    showToast(t("toast.nullifyEnergy"), "error");
    return;
  }
  commitNullifyTarget({ mode: "hole" });
}

function openSkillTargetOptions({ skillId, title, text, options, variant = "default" }) {
  if (!options.length) {
    showToast(t("toast.noCards"), "error");
    return;
  }
  state.pendingChoice = {
    type: "SKILL_TARGET",
    skillId,
    payload: { target: {} },
    context: {
      handId: state.activeCommitment?.handId || null,
      turnId: state.turnId || null,
      phase: state.phase || null,
    },
  };
  el.skillChoiceTitle.textContent = title;
  el.skillChoiceText.textContent = text;
  prepareSkillChoiceModal({
    variant,
    step: variant === "cheat" ? t("choice.stepSelect") : variant === "destiny" ? t("choice.nameRiver") : t("choice.pickTarget"),
  });
  if (variant === "destiny") renderDestinyChoices(options);
  else if (variant === "cheat") renderCheatChoices(options);
  else options.forEach((option) => el.skillChoiceBody.appendChild(createGenericSkillChoice(option)));
  el.skillChoiceModal.classList.remove("hidden");
  el.skillChoiceBody.querySelector("button")?.focus();
}

function useSkill(skillId) {
  if (isNullifyTargeting() && skillId !== "NULLIFICATION") {
    cancelNullifyTargeting({ restoreFocus: false });
  }
  if (skillId === "INTEL_ONE") {
    const future = futureBoardIndexes();
    const options = [{ label: t("choice.readOppHole"), target: { zone: "opponent" }, tone: "intel" }];
    future.forEach((boardIndex) => options.push({
      label: t("choice.viewFuture", { n: boardIndex + 1 }),
      target: { zone: "future", boardIndex },
      tone: "intel",
    }));
    return openSkillTargetOptions({ skillId, title: t("lab.filterIntel"), text: t("choice.intelHint"), options, variant: "intel" });
  }
  if (skillId === "CHEAT") {
    const options = [];
    state.myCards.forEach((ownCard, ownIndex) => {
      [0, 1].forEach((index) => options.push({
        label: t("choice.vsOppHole", { card: cardChoiceLabel(ownCard), n: index + 1 }),
        target: { ownIndex, zone: "opponent", index },
      }));
      state.communityCards.forEach((card, index) => options.push({
        label: t("choice.vsBoard", { card: cardChoiceLabel(ownCard), n: index + 1, other: cardChoiceLabel(card) }),
        target: { ownIndex, zone: "community", index },
      }));
      futureBoardIndexes().forEach((boardIndex) => options.push({
        label: t("choice.vsFuture", { card: cardChoiceLabel(ownCard), n: boardIndex + 1 }),
        target: { ownIndex, zone: "future", index: boardIndex },
      }));
      if (futureBoardIndexes().length) options.push({
        label: t("choice.vsNext", { card: cardChoiceLabel(ownCard) }),
        target: { ownIndex, zone: "next" },
      });
      options.push({
        label: t("choice.vsHidden", { card: cardChoiceLabel(ownCard) }),
        target: { ownIndex, zone: "deck_random" },
      });
    });
    return openSkillTargetOptions({
      skillId,
      title: t("choice.cheatTitle"),
      text: t("choice.cheatHint"),
      options,
      variant: "cheat",
    });
  }
  if (skillId === "NULLIFICATION") {
    if (isNullifyTargeting()) {
      cancelNullifyTargeting();
      return;
    }
    beginNullifyTargeting();
    return;
  }
  if (skillId === "LOAN") {
    const self = state.skillSelf || getMe()?.skills || {};
    const chipUses = Number(self.loanChipUsesThisHand || 0);
    const energyUses = Number(self.loanEnergyUsesThisHand || 0);
    const quota = self.loanQuota || { maxChip: 2, maxEnergy: 1, maxTotal: 2 };
    const totalUses = chipUses + energyUses;
    const totalLeft = Math.max(0, Number(quota.maxTotal) - totalUses);
    const chipLeft = Math.min(Math.max(0, Number(quota.maxChip) - chipUses), totalLeft);
    const energyLeft = Math.min(Math.max(0, Number(quota.maxEnergy) - energyUses), totalLeft);
    if (self.loan?.borrowingLocked) {
      openLoanDebts();
      return;
    }
    const options = [];
    if (chipLeft > 0) {
      options.push({
        label: t("loan.chip", { count: chipLeft }),
        target: { mode: "chip" },
        tone: "intel",
      });
    }
    if (energyLeft > 0) {
      options.push({
        label: t("loan.energy"),
        target: { mode: "energy" },
      });
    }
    if (!options.length) {
      showToast(t("loan.handCap"), "error");
      return;
    }
    const hint = t("choice.loanHint");
    return openSkillTargetOptions({
      skillId,
      title: skillCopy("LOAN", "name"),
      text: hint,
      options,
      variant: "loan",
    });
  }
  if (skillId === "DESTINY") {
    const options = [];
    ["S", "H", "C", "D"].forEach((suit) => {
      ["A", "K", "Q", "J", "T", "9", "8", "7", "6", "5", "4", "3", "2"].forEach((rank) => {
        const cardCode = suit + rank;
        options.push({
          label: cardCodeLabel(cardCode),
          target: { cardCode },
          tone: ["H", "D"].includes(suit) ? "red" : "black",
        });
      });
    });
    return openSkillTargetOptions({
      skillId,
      title: t("choice.destinyTitle"),
      text: t("choice.destinyHint"),
      options,
      variant: "destiny",
    });
  }
  emitSkillUse(skillId);
}

function openSuspectPicker() {
  const opponent = getOpponent();
  if (!opponent) return;
  const known = knownOpponentSkillIntel(opponent);
  if (known.complete) {
    showToast(t("intel.completeHint"), "success");
    return;
  }
  const limit = Math.max(0, 4 - known.ids.length);
  const selected = new Set(
    loadCurrentSuspectedSkillIds().filter((id) => !known.ids.includes(id)).slice(0, limit)
  );
  state.pendingChoice = {
    type: "SUSPECT_SKILLS",
    skillIds: [...selected],
    knownSkillIds: [...known.ids],
    limit,
  };
  prepareSkillChoiceModal({
    variant: "dossier",
    step: "",
    confirmLabel: t("intel.saveMarks"),
  });
  el.skillChoiceTitle.textContent = t("intel.markTitle");
  el.skillChoiceText.classList.add("hidden");
  el.skillChoiceFilters?.classList.remove("hidden");
  el.btnSkillChoiceConfirm.disabled = false;

  const updateSummary = () => {
    if (el.skillChoiceSelection) {
      el.skillChoiceSelection.textContent = t("intel.remaining", { count: Math.max(0, limit - selected.size) });
    }
    grid.classList.toggle("is-full", selected.size >= limit);
  };

  const grid = document.createElement("div");
  grid.className = "dossier-skill-grid";
  let activeFilter = "all";
  const skillButtons = new Map();
  const applyFilter = () => {
    skillButtons.forEach((button, skillId) => {
      const skill = state.skillCatalog.find((entry) => entry.id === skillId);
      button.classList.toggle("is-filtered-out", !skillMatchesLabFilter(skill, activeFilter));
    });
    el.skillChoiceFilters?.querySelectorAll("[data-skill-filter]").forEach((button) => {
      const on = button.dataset.skillFilter === activeFilter;
      button.classList.toggle("is-active", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
    });
  };

  if (el.skillChoiceFilters) {
    SKILL_LAB_FILTERS.forEach((filter) => {
      const filterButton = document.createElement("button");
      filterButton.type = "button";
      filterButton.className = "skill-lab-filter";
      filterButton.dataset.skillFilter = filter.id;
      filterButton.textContent = t(filter.labelKey);
      filterButton.setAttribute("aria-label", t("lab.filterAria", { label: t(filter.labelKey) }));
      filterButton.addEventListener("click", () => {
        if (activeFilter === filter.id) return;
        activeFilter = filter.id;
        applyFilter();
        if (el.skillChoiceBody) el.skillChoiceBody.scrollTop = 0;
        grid.querySelector("button:not(:disabled):not(.is-filtered-out)")?.focus({ preventScroll: true });
      });
      el.skillChoiceFilters.appendChild(filterButton);
    });
  }

  // The cards of the loadout page, in the order they stand there.
  [...state.skillCatalog].sort(compareSkillLabOrder).forEach((skill) => {
    const btn = paintSkill(document.createElement("button"), skill.id);
    btn.type = "button";
    btn.className = "skill-card-select dossier-skill-choice";
    btn.dataset.skillId = skill.id;
    const confirmed = known.ids.includes(skill.id);
    btn.disabled = confirmed;
    btn.classList.toggle("is-confirmed", confirmed);
    btn.classList.toggle("selected", selected.has(skill.id));
    btn.setAttribute("aria-pressed", selected.has(skill.id) ? "true" : "false");
    const face = skillCardFace(skill);
    const name = document.createElement("strong");
    name.textContent = skillCopy(skill, "name");
    if (confirmed) {
      face[1].className = "skill-card-energy is-passive";
      face[1].textContent = t("intel.confirmed");
    }
    const tick = document.createElement("span");
    tick.className = "skill-selection-mark";
    tick.setAttribute("aria-hidden", "true");
    btn.setAttribute("aria-label", [
      name.textContent,
      confirmed ? t("intel.confirmed") : t("intel.loadEnergy", { load: String(skill.load ?? "—"), energy: skillCostText(skill) || "0" }),
    ].join(listSeparator()));
    btn.append(...face, name, tick);
    btn.addEventListener("click", () => {
      if (selected.has(skill.id)) {
        selected.delete(skill.id);
      } else if (selected.size >= limit) {
        showToast(t("intel.markHint"), "error");
        return;
      } else {
        selected.add(skill.id);
      }
      btn.classList.toggle("selected", selected.has(skill.id));
      btn.setAttribute("aria-pressed", selected.has(skill.id) ? "true" : "false");
      state.pendingChoice.skillIds = [...selected];
      updateSummary();
    });
    skillButtons.set(skill.id, btn);
    grid.appendChild(btn);
  });
  el.skillChoiceBody.appendChild(grid);
  applyFilter();
  updateSummary();
  el.skillChoiceModal.classList.remove("hidden");
  grid.querySelector("button:not(:disabled)")?.focus();
}

function closeSkillChoiceModal({ render = true, restoreFocus = true } = {}) {
  if (isNullifyTargeting()) cancelNullifyTargeting({ restoreFocus: false });
  const pending = state.pendingChoice;
  const wasOpen = Boolean(el.skillChoiceModal && !el.skillChoiceModal.classList.contains("hidden"));
  if (!pending && !wasOpen) return false;
  state.pendingChoice = null;
  el.skillChoiceModal.classList.add("hidden");
  delete el.skillChoiceModal.dataset.variant;
  el.btnSkillChoiceConfirm.disabled = false;
  el.btnSkillChoiceConfirm.textContent = t("common.confirmLaunch");
  if (render) renderSkillHud();
  if (restoreFocus && wasOpen) {
    requestAnimationFrame(() => {
      let target = pending?.type === "SUSPECT_SKILLS" ? el.btnMarkOpponentSkills : null;
      if (!target && pending?.skillId) {
        target = [...document.querySelectorAll("#skill-bar .skill-use-btn")]
          .find((button) => button.dataset.skillUseId === pending.skillId && !button.disabled);
      }
      if (!target) {
        target = [...document.querySelectorAll("#screen-game .action-button[data-action]")]
          .find((button) => !button.disabled && !button.classList.contains("hidden"));
      }
      target?.focus();
    });
  }
  return true;
}

function invalidateSkillChoiceIfStale({ force = false, includeDossier = false } = {}) {
  const pending = state.pendingChoice;
  if (!pending) return false;
  if (pending.type === "SUSPECT_SKILLS") {
    return force && includeDossier
      ? closeSkillChoiceModal({ render: false, restoreFocus: false })
      : false;
  }
  if (pending.type !== "SKILL_TARGET" && pending.type !== "NULLIFY_BOARD") return false;
  const context = pending.context || {};
  const currentHandId = state.activeCommitment?.handId || null;
  const stale = force
    || state.currentTurnPlayerId !== state.playerId
    || !state.validActions.length
    || context.turnId !== (state.turnId || null)
    || context.phase !== (state.phase || null)
    || (context.handId && currentHandId && context.handId !== currentHandId);
  if (!stale) return false;
  return pending.type === "NULLIFY_BOARD"
    ? cancelNullifyTargeting({ restoreFocus: false })
    : closeSkillChoiceModal({ render: false, restoreFocus: false });
}

function syncTableRailAccessibility() {
  const compact = typeof window.matchMedia === "function"
    && window.matchMedia("(max-aspect-ratio: 11/10), (max-height: 520px)").matches;
  const skillsEnabled = state.skillMode === "abyss";
  const intelOpen = Boolean(el.opponentSkillField?.classList.contains("is-mobile-open"));
  const feedOpen = Boolean(el.tableTelemetry?.classList.contains("is-feed-open"));
  const intelHidden = !skillsEnabled || !intelOpen;
  // On a wide table the last lines are always on show; elsewhere the panel has to be opened.
  const feedHidden = !skillsEnabled || (compact && !feedOpen);
  if (el.opponentSkillField) {
    el.opponentSkillField.inert = intelHidden;
    el.opponentSkillField.setAttribute("aria-hidden", intelHidden ? "true" : "false");
  }
  if (el.skillBroadcast) {
    el.skillBroadcast.inert = feedHidden;
    el.skillBroadcast.setAttribute("aria-hidden", feedHidden ? "true" : "false");
  }
  [el.btnToggleOpponentIntel, el.btnToggleSkillFeed].forEach((button) => {
    if (!button) return;
    button.setAttribute("aria-hidden", skillsEnabled ? "false" : "true");
    button.tabIndex = skillsEnabled ? 0 : -1;
  });
}

function toggleTableRail(target) {
  if (state.skillMode !== "abyss") return;
  const openingIntel = target === "intel" && !el.opponentSkillField?.classList.contains("is-mobile-open");
  const openingFeed = target === "feed" && !el.tableTelemetry?.classList.contains("is-feed-open");
  el.opponentSkillField?.classList.toggle("is-mobile-open", openingIntel);
  el.tableTelemetry?.classList.toggle("is-feed-open", openingFeed);
  el.btnToggleOpponentIntel?.setAttribute("aria-expanded", openingIntel ? "true" : "false");
  el.btnToggleSkillFeed?.setAttribute("aria-expanded", openingFeed ? "true" : "false");
  syncOpponentIntelToggleAccessibility();
  syncTableRailAccessibility();
}

el.btnConfirmLoadout?.addEventListener("click", () => {
  if (!beginRealtimeRequest("loadout", 5000)) return;
  socket.emit("skill:loadout:set", { skillIds: state.selectedLoadout });
});
el.btnSkillChoiceCancel?.addEventListener("click", () => {
  closeSkillChoiceModal();
});
el.btnCancelSkillTarget?.addEventListener("click", () => {
  cancelNullifyTargeting();
});
el.community?.addEventListener("click", handleNullifyBoardClick);
el.opponentCards?.addEventListener("click", handleNullifyHoleClick);
el.community?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  if (!event.target.closest?.(".card")) return;
  event.preventDefault();
  handleNullifyBoardClick(event);
});
el.opponentCards?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  if (!event.target.closest?.(".card")) return;
  event.preventDefault();
  handleNullifyHoleClick(event);
});
el.btnSkillChoiceConfirm?.addEventListener("click", () => {
  if (!state.pendingChoice) return;
  if (state.pendingChoice.type === "SKILL_TARGET") {
    if (!emitSkillUse(state.pendingChoice.skillId, state.pendingChoice.payload.target)) return;
    closeSkillChoiceModal();
    return;
  }
  if (state.pendingChoice.type === "SUSPECT_SKILLS") {
    saveSuspectedSkillIds(state.pendingChoice.skillIds || []);
    closeSkillChoiceModal();
  }
});
el.btnMarkOpponentSkills?.addEventListener("click", openSuspectPicker);
el.btnCloseOpponentIntel?.addEventListener("click", () => {
  if (!el.opponentSkillField?.classList.contains("is-mobile-open")) return;
  toggleTableRail("intel");
  el.btnToggleOpponentIntel?.focus({ preventScroll: true });
  if (document.activeElement !== el.btnToggleOpponentIntel) {
    requestAnimationFrame(() => el.btnToggleOpponentIntel?.focus({ preventScroll: true }));
  }
});
el.btnCloseSkillFeed?.addEventListener("click", () => {
  if (!el.tableTelemetry?.classList.contains("is-feed-open")) return;
  toggleTableRail("feed");
  el.btnToggleSkillFeed?.focus({ preventScroll: true });
  if (document.activeElement !== el.btnToggleSkillFeed) {
    requestAnimationFrame(() => el.btnToggleSkillFeed?.focus({ preventScroll: true }));
  }
});
el.btnHandHistory?.addEventListener("click", openHandHistoryModal);
// Upright phones have no room for the history in the bar; there it is part of the feed.
el.btnFeedHistory?.addEventListener("click", () => {
  toggleTableRail("feed");
  openHandHistoryModal();
});
el.btnHistoryClose?.addEventListener("click", closeHandHistoryModal);
el.btnSettleClose?.addEventListener("click", () => {
  const fromHistory = state.settleReviewFromHistory;
  clearHandSettlement();
  if (fromHistory) openHandHistoryModal();
});
el.btnOpponentEnergy?.addEventListener("click", (event) => {
  event.stopPropagation();
  toggleOpponentEnergyPop();
});
el.settleOppEnergy?.addEventListener("click", (event) => {
  event.stopPropagation();
  openOpponentEnergyPop();
});
el.btnEnergyPopClose?.addEventListener("click", closeOpponentEnergyPop);
el.btnEnergyPopConfirm?.addEventListener("click", confirmOpponentEnergyInference);
el.energyPopInfer?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    confirmOpponentEnergyInference();
  }
});
document.addEventListener("click", (event) => {
  if (isOpponentEnergyPopOpen()) {
    if (
      !el.opponentEnergyPop?.contains(event.target)
      && !el.btnOpponentEnergy?.contains(event.target)
      && !el.settleOppEnergy?.contains(event.target)
    ) {
      closeOpponentEnergyPop();
    }
  }
  // A press beside an open panel closes it.
  if (event.target.closest?.(".modal-layer")) return;
  const outside = (...nodes) => !nodes.some((node) => node?.contains(event.target));
  if (el.opponentSkillField?.classList.contains("is-mobile-open") && outside(el.opponentSkillField, el.btnToggleOpponentIntel)) toggleTableRail("intel");
  if (el.tableTelemetry?.classList.contains("is-feed-open") && outside(el.skillBroadcast, el.btnToggleSkillFeed)) toggleTableRail("feed");
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (isOpponentEnergyPopOpen()) {
    closeOpponentEnergyPop();
    return;
  }
  if (el.opponentSkillField?.classList.contains("is-mobile-open")) {
    toggleTableRail("intel");
    el.btnToggleOpponentIntel?.focus();
    return;
  }
  if (el.tableTelemetry?.classList.contains("is-feed-open")) {
    toggleTableRail("feed");
    el.btnToggleSkillFeed?.focus();
  }
});
el.btnToggleOpponentIntel?.addEventListener("click", () => toggleTableRail("intel"));
el.btnToggleSkillFeed?.addEventListener("click", () => toggleTableRail("feed"));
el.btnSkillPrivateClose?.addEventListener("click", () => {
  el.skillPrivateModal.classList.add("hidden");
  const next = state.privateResultQueue.shift();
  if (next) {
    setTimeout(() => {
      el.skillPrivateText.textContent = next;
      el.skillPrivateModal.classList.remove("hidden");
    }, 0);
  }
});

socket.on("skill:state", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  tableMusicDirector.skillState(payload.room);
  endUiRequest("skill");
  state.skillMode = payload.skillMode || state.skillMode;
  state.skillState = payload.room || state.skillState;
  state.skillSelf = payload.self || state.skillSelf;
  if (Array.isArray(payload.players)) {
    // merge energy into public players when possible
    payload.players.forEach((summary) => {
      const player = state.players.find((p) => p.playerId === summary.playerId);
      if (player) player.skills = summary;
    });
  }
  const recentLog = payload.room?.recentLog;
  if (Array.isArray(recentLog)) {
    applyAuthoritativeSkillLog(recentLog);
    recentLog.forEach(rememberPublicSkillIntel);
    announceFreshPassiveSkillFx(recentLog);
  }
  if (el.game?.classList.contains("active")) {
    applySkillRuntimeUi();
    return;
  }
  renderSkillDraft();
  renderState();
});

socket.on("skill:loadout:confirmed", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  endUiRequest("loadout");
  renderSkillDraft();
});

socket.on("skill:pending", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  logAction(localizeIncoming(payload.publicSummary) || t("skill.pending"));
});

socket.on("skill:resolved", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  tableMusicDirector.resolved(payload);
  endUiRequest("skill");
  endUiRequest("choice");
  if (isGenericSecretSummary(payload.publicSummary) && payload.casterId === state.playerId) {
    rememberPrivateSkillFeed({
      at: payload.at || Date.now(),
      casterId: payload.casterId,
      skillId: payload.skillId,
    message: t("skill.used", { name: skillCopy(payload.skillId, "name") }),
      resultId: payload.requestId ? "resolved:" + payload.requestId : "",
      status: "SELF",
    });
  } else if (payload.publicSummary) {
    logAction(localizeIncoming(payload.publicSummary));
    rememberPublicSkillIntel(payload);
    rememberSkillFeedEntry(payload);
  }
  if (payload.publicData?.nullifiedCommunityCardIds) {
    state.nullifiedCommunityCardIds = payload.publicData.nullifiedCommunityCardIds;
  }
  const barrier = payload.publicData?.presentationBarrier
    ? syncPresentationBarrier(payload.publicData.presentationBarrier, { restored: false })
    : null;
  if (payload.skillId === "ENDGAME" && payload.publicData?.endgame) {
    playEndgameDeclare({ execution: Boolean(payload.publicData.execution), barrier });
  } else {
    announceSkillResolved(payload);
  }
  applySkillRuntimeUi();
  if (payload.publicData?.nullifiedCommunityCardIds) {
    renderCards();
    announceNullificationReveals(state.nullifiedCommunityCardIds);
  }
});

socket.on("skill:failed", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  endUiRequest("skill");
  endUiRequest("choice");
  endUiRequest("loadout");
  if (payload.reason === "INVALID_BUILD") {
    state.autoLoadoutSubmitted = false;
    renderSkillDraft();
  }
  showToast(payload.message || t("skill.failedGeneric"), "error");
});

socket.on("skill:private-result", (payload) => {
  if (shouldIgnoreSyncEvent(payload)) return;
  const seen = Boolean(payload.resultId && state.seenPrivateResultIds.has(payload.resultId));
  const restored = Boolean(payload.restored || payload.replay);
  const message = localizeIncoming(payload.message) ||
    (payload.opponentEnergy != null ? t("private.oppEnergyKnown", { value: payload.opponentEnergy }) : t("private.updated"));
  rememberPrivateSkillFeed({
    ...payload,
    casterId: state.playerId,
    message,
  });
  if (payload.resultId) state.seenPrivateResultIds.add(payload.resultId);
  if (payload.skillId === "TOP_SECRET") {
    // A conditional defense only touches its owner's own cards and private feed.
    // It must not dismiss or finish an unrelated active-skill request or dialog.
    if (!seen && !restored) announcePrivateSkillResult({ ...payload, message, rawMessage: payload.message });
    applySkillRuntimeUi();
    return;
  }
  if (payload.cards) state.myCards = payload.cards;
  if (Object.prototype.hasOwnProperty.call(payload, "opponentEnergy")) {
    const known = Number(payload.opponentEnergy);
    if (Number.isFinite(known)) {
      state.knownOpponentEnergy = known;
      state.knownOpponentEnergyHandNo = state.handNo;
    }
  }
  if (!seen && !restored) {
    endUiRequest("skill");
    endUiRequest("choice");
    const needsHold =
      Boolean(payload.card) ||
      Boolean(payload.cards) ||
      Object.prototype.hasOwnProperty.call(payload, "opponentEnergy");
    const showReadout = () => {
      if (el.skillPrivateModal.classList.contains("hidden")) {
        el.skillPrivateText.textContent = localizeIncoming(message);
        el.skillPrivateModal.classList.remove("hidden");
      } else {
        state.privateResultQueue.push(message);
      }
    };
    // The effect already shows the card or the energy. The written copy waits for
    // it, and still appears at once when no effect can play.
    const shown = announcePrivateSkillResult(
      { ...payload, message, rawMessage: payload.message },
      { afterEffect: needsHold ? showReadout : null }
    );
    if (needsHold && !shown) showReadout();
  }
  if (payload.cards) renderCards();
  applySkillRuntimeUi();
});
