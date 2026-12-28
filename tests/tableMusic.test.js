const { Director, Player, ONCE_SECONDS, PIECES, THEME_FRAMES, multiCue } = require("../public/table-music");
const { ALL_IN_STYLES } = require("../game/allInFx");
const { bedCue, resultCue, settlementSting, isComeback, BedKeeper, SCORES, ENTRY, THEME_START } = require("../public/table-music");

describe("situational scores", () => {
  const seats = [{ status: "active", chips: 900 }, { status: "folded" }, { status: "active" }];
  const table = { phase: "flop", roomId: "R", handId: "H", seats, you: 0, blinds: { big: 50 }, pot: 75 };
  test("rotates in five-hand blocks and never measures hidden chips", () => {
    const hand = { live: true, pot: 600, blind: 50, chips: 200 };
    expect(bedCue(hand).scene).toBe("stakes");
    expect(bedCue({ ...hand, pot: 599 }).scene).toBe("pressure");
    expect(bedCue({ ...hand, hidden: true, handNo: 5 }).scene).toBe("daily");
    expect(bedCue({ ...hand, hidden: true, handNo: 6 }).scene).toBe("undercurrent");
    expect(bedCue({ ...hand, live: false, handNo: 11 }).scene).toBe("daily");
    expect(bedCue({ ...hand, live: false, gameMode: "overdrive" }).scene).toBe("overdrive");
  });
  test("eliminations, not folds, determine the final two; draft and placement override the last hand", () => {
    expect(multiCue(table).scene).toBe("daily");
    const duel = { ...table, seats: [seats[0], { status: "out", place: 3 }, seats[2]] };
    expect(multiCue(duel).scene).toBe("duel");
    expect(multiCue({ ...duel, phase: "draft", allInMusic: "ink" }).scene).toBe("draft");
    expect(multiCue({ ...duel, allInMusic: "vault", pot: 1000 }).theme).toBe("vault");
    const done = { ...duel, phase: "game_over", seats: [{ place: 1 }, { place: 3 }, { place: 2 }] };
    expect(multiCue(done)).toEqual(resultCue(true, "R", "H"));
    expect(multiCue({ ...done, you: 1 }).scene).toBe("defeat");
  });
  test("one settlement accent, with a personal elimination taking priority", () => {
    expect(settlementSting({ revealed: true, rare: true, eliminated: true })).toBe("eliminated");
    expect(settlementSting({ revealed: true, rare: true })).toBe("rare");
    expect(settlementSting({ revealed: true })).toBe("arcana");
    expect(settlementSting({ comeback: true, won: false })).toBeNull();
    expect(settlementSting({ won: true })).toBeNull();
    expect(settlementSting({ comeback: true, won: true })).toBe("comeback");
  });
  test("a comeback needs a short all-in, or one big pot that overturns a clear deficit", () => {
    const steal = { before: 180, after: 255, rivalBefore: 1820, rivalAfter: 1745, pot: 75, blind: 50 };
    expect(isComeback(steal)).toBe(false);
    expect(isComeback({ ...steal, after: 360, rivalAfter: 1640, pot: 360, allIn: true })).toBe(true);
    expect(isComeback({ before: 700, after: 1300, rivalBefore: 1300, rivalAfter: 700, pot: 1200, blind: 50 })).toBe(true);
    expect(isComeback({ before: 1200, after: 1800, rivalBefore: 800, rivalAfter: 200, pot: 1200, blind: 50 })).toBe(false);
    expect(isComeback({ before: 990, after: 1310, rivalBefore: 1010, rivalAfter: 690, pot: 640, blind: 50 })).toBe(false);
    expect(isComeback({ before: 600, after: 950, rivalBefore: 1400, rivalAfter: 1050, pot: 700, blind: 50 })).toBe(false);
    expect(isComeback({ pot: 900, blind: 50, allIn: true })).toBe(false);
  });
  test("a situational bed lasts through its settlement and is decided again by the next hand", () => {
    const beds = new BedKeeper();
    const at = (hand, facts) => beds.cue({ live: true, blind: 50, pot: 75, chips: 900, handNo: 1, ...facts }, hand).scene;
    expect(at("1", { chips: 180 })).toBe("pressure");
    expect(at("1", { live: false })).toBe("pressure");
    expect(at("2", { chips: 150 })).toBe("pressure");
    expect(at("2", { chips: 100, pot: 600 })).toBe("stakes");
    expect(at("2", { chips: 100, pot: 100 })).toBe("stakes");
    expect(at("2", { live: false })).toBe("stakes");
    expect(at("3", {})).toBe("daily");
    expect(at("3", { pot: 700 })).toBe("stakes");
    beds.release(); // An all-in took over this hand.
    expect(at("3", { live: false })).toBe("daily");
    const all = { ...table, pot: 900 };
    expect(multiCue(all, beds).scene).toBe("stakes");
    expect(multiCue({ ...all, allInMusic: "ink" }, beds).theme).toBe("ink");
    expect(multiCue({ ...all, allInMusic: "ink", phase: "hand_end", result: {} }, beds).scene).toBe("daily");
  });
  test("all published files, loop regions and master lengths match the manifest", () => {
    const { scores } = require("../public/assets/audio/provenance.json");
    expect(Object.keys(scores)).toHaveLength(15);
    for (const [key, spec] of Object.entries(scores)) {
      expect(spec.frames).toBe(SCORES[key]);
      expect(spec.loopStart).toBe(Math.round((ENTRY[key] || 0) * 48000));
      expect(spec.file).toBe(PIECES[key] + ".mp3");
      const bytes = require("fs").readFileSync(require("path").join(__dirname, "../public/assets/audio", spec.file));
      expect(require("crypto").createHash("sha256").update(bytes).digest("hex")).toBe(spec.sha256);
    }
  });
});

function director() {
  const changes = [];
  const values = new Map();
  const storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) };
  const music = new Director({ onChange: (cue) => changes.push(cue), storage });
  music.beginHand("ROOM", "HAND1", { handNo: 1 });
  return { music, changes, storage };
}

describe("public table music scene selection", () => {
  test.each(ALL_IN_STYLES)("the %s theme replaces the prior show and survives reconnects", (style) => {
    const { music } = director();
    const spec = require("../public/assets/audio/provenance.json").pieces[style];
    expect(THEME_FRAMES[style]).toBe(spec.frames);
    expect(PIECES[style] + ".mp3").toBe(spec.fallback.file);
    music.action({ action: "allin" });
    const small = music.cue;
    music.action({ action: "allin", allInFx: "vault", allInMusicSeq: 1 });
    const first = music.cue;
    expect(first.key).not.toBe(small.key);
    music.action({ action: "call", allInFx: style, allInMusicSeq: 2 });
    const latest = music.cue;
    expect(latest.theme).toBe(style);
    expect(latest.key).not.toBe(first.key);
    const snapshot = { roomId: "ROOM", handId: "HAND1", allInMusic: style, allInMusicSeq: 2, phase: "river" };
    music.action({ action: "allin" });
    music.snapshot({ ...snapshot, allInMusic: "vault", allInMusicSeq: 1 });
    music.snapshot(snapshot);
    expect(music.cue).toBe(latest);
    const restored = new Director();
    restored.snapshot(snapshot);
    expect(restored.cue).toEqual(latest);
    expect(multiCue(snapshot)).toEqual(latest);
    expect(multiCue({ ...snapshot, skip: { on: true } }).scene).toBe("daily");
    expect(multiCue({ ...snapshot, phase: "hand_end" }).scene).toBe("daily");
    music.activateEndgame();
    expect(music.cue.scene).toBe("endgame");
    music.finishHand();
    music.beginHand("ROOM", "HAND2");
    music.action({ action: "allin" });
    expect(music.cue.theme).toBeUndefined();
  });

  test("a hidden or malformed style cannot select a track", () => {
    const { music } = director();
    music.action({ action: "allin", allInFx: "ink", playerId: "B" }, { playerId: "A", chipViewHidden: true });
    music.snapshot({ roomId: "ROOM", handId: "HAND1", chipViewHidden: true, allInMusic: "ink" });
    expect(music.cue.scene).toBe("daily");
    music.action({ action: "allin", allInFx: "__proto__" });
    expect(music.cue.theme).toBeUndefined();
  });
  test("ENDGAME overrides ALL IN, and expiry returns to daily for the rest of this hand", () => {
    const { music } = director();
    music.action({ playerId: "A", action: "allin" });
    expect(music.cue.scene).toBe("allin");
    music.resolved({ skillId: "ENDGAME", publicData: { endgame: true } });
    expect(music.cue).toMatchObject({ scene: "endgame", playOpening: true });
    music.skillState({ endgameActive: false });
    music.snapshot({ roomId: "ROOM", handId: "HAND1", handNo: 1, phase: "river", players: [{ isAllIn: true }] });
    music.action({ playerId: "A", action: "allin" });
    music.skillState({ endgameActive: true });
    expect(music.cue.scene).toBe("daily");
    music.beginHand("ROOM", "HAND2", { handNo: 2 });
    music.action({ playerId: "A", action: "allin" });
    expect(music.cue.scene).toBe("allin");
  });

  test("execution showdown holds D5; hand_result defeats every late active snapshot", () => {
    const { music } = director();
    music.skillState({ endgameActive: true });
    music.snapshot({ roomId: "ROOM", handId: "HAND1", handNo: 1, phase: "showdown",
      presentationBarrier: { kind: "ENDGAME_EXECUTION" }, skillState: { endgameActive: true } });
    expect(music.cue.scene).toBe("endgame");
    music.finishHand({ handNo: 1 });
    music.skillState({ endgameActive: true });
    music.resolved({ skillId: "ENDGAME", publicData: { endgame: true } });
    music.snapshot({ roomId: "ROOM", handId: "HAND1", handNo: 1, phase: "showdown",
      skillState: { endgameActive: true }, players: [{ isAllIn: true }] });
    expect(music.cue.scene).toBe("daily");
  });

  test("duplicate snapshots, skill results and same-hand starts never redeclare", () => {
    const { music, changes } = director();
    music.skillState({ endgameActive: true });
    const count = changes.length;
    music.beginHand("ROOM", "HAND1");
    music.resolved({ skillId: "ENDGAME", publicData: { endgame: true } });
    music.snapshot({ roomId: "ROOM", handId: "HAND1", handNo: 1, phase: "river", skillState: { endgameActive: true } });
    expect(changes).toHaveLength(count);
  });

  test("counter, failed use and the ENDGAME selection window do not trigger music", () => {
    const { music } = director();
    music.skillState({ endgameWindow: { playerId: "A" }, endgameActive: false });
    music.resolved({ skillId: "COUNTER", publicData: { countered: "ENDGAME" } });
    music.resolved({ skillId: "ENDGAME", publicData: {} });
    expect(music.cue.scene).toBe("daily");
  });

  test("concealed opponent ALL IN is not inferred from amounts or chips", () => {
    const { music } = director();
    music.action({ playerId: "B", action: "allin", declaredAction: "allin", amount: 999,
      playerChips: [{ playerId: "B", chips: 0, isAllIn: false }] }, { playerId: "A", chipViewHidden: true });
    expect(music.cue.scene).toBe("daily");
    music.action({ playerId: "B", action: "call", forcePublicAllIn: true }, { playerId: "A", chipViewHidden: true });
    expect(music.cue.scene).toBe("allin");
  });

  test("public call-to-zero and own ALL IN still trigger C2", () => {
    const { music } = director();
    music.action({ playerId: "A", action: "call", playerChips: [{ isAllIn: true }] }, { chipViewHidden: true, playerId: "A" });
    expect(music.cue.scene).toBe("allin");
  });

  test("restoration skips declaration and preserves terminal/expiry latch across reload", () => {
    const { music, storage } = director();
    music.skillState({ endgameActive: true });
    const restored = new Director({ storage });
    restored.snapshot({ roomId: "ROOM", handId: "HAND1", handNo: 1, phase: "showdown", skillState: { endgameActive: true } });
    expect(restored.cue).toMatchObject({ scene: "endgame", playOpening: false });
    restored.finishHand({ handNo: 1 });
    const finished = new Director({ storage });
    finished.snapshot({ roomId: "ROOM", handId: "HAND1", handNo: 1, phase: "showdown", skillState: { endgameActive: true } });
    expect(finished.cue.scene).toBe("daily");
  });

  test("late old-hand packets cannot undo a new hand; daily continues across hands", () => {
    const { music, changes } = director();
    const count = changes.length;
    music.beginHand("ROOM", "HAND2", { handNo: 2 });
    expect(changes).toHaveLength(count);
    music.action({ action: "allin" });
    music.finishHand({ handNo: 1 });
    music.snapshot({ roomId: "ROOM", handId: "HAND1", handNo: 1, phase: "end" });
    music.beginHand("ROOM", "HAND1");
    expect(music.cue.scene).toBe("allin");
    expect(music.handId).toBe("HAND2");
  });
});

function fakeContext() {
  const starts = [];
  return { state: "running", currentTime: 0, destination: {}, starts,
    createGain: () => ({ gain: { value: 0.35, setValueAtTime() {}, linearRampToValueAtTime() {},
      setTargetAtTime() {}, cancelScheduledValues() {} }, connect() {}, disconnect() {} }),
    createBufferSource: () => {
      const source = { connect() {}, disconnect() {}, stop: jest.fn(),
        start: (when, offset) => starts.push({ source, when, offset }) };
      return source;
    },
    decodeAudioData: async () => ({ duration: 10 }),
    resume: async () => {},
  };
}
const flush = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
const environment = { atTable: true, connected: true, visible: true, volume: 35 };
const endgame = { scene: "endgame", key: "endgame:ROOM:HAND", playOpening: true };

function cachedPlayer() {
  const context = fakeContext();
  const player = new Player({ getContext: () => context, fetchAudio: async () => { throw new Error("unused prefetch"); } });
  for (const [key, duration] of Object.entries({ daily: 152, allin: 54, endgameOnce: ONCE_SECONDS, endgameLoop: 42.664625 })) {
    player.cache.set(key, { buffer: { duration }, format: "flac" });
  }
  return { context, player };
}

describe("music transport", () => {
  test("a slow second show keeps the first audible and muting stops both", async () => {
    const { player, context } = cachedPlayer();
    player.cache.set("ink", { buffer: { duration: 52 }, format: "mp3" });
    const show = (theme) => multiCue({ roomId: "R", handId: "H", allInMusic: theme });
    player.setEnvironment(environment, show("ink"));
    await flush();
    const original = context.starts[0].source;
    let finish;
    player.fetchAudio = () => new Promise((resolve) => { finish = resolve; });
    player.setScene(show("vault"));
    expect(original.stop).not.toHaveBeenCalled();
    expect(player.bridge.nodes[0]).toBe(original);
    finish({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) });
    await flush();
    expect(original.stop).toHaveBeenCalled();
    expect(player.playing.theme).toBe("vault");
    player.setScene(show("royal"));
    player.setEnvironment({ volume: 0 });
    expect(context.starts[1].source.stop).toHaveBeenCalled();
    finish({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) });
    await flush();
    expect(context.starts).toHaveLength(2);
    expect(player.bridge).toBeNull();
  });
  test("the lobby fetches only the first table bed and sounds until that bed is ready", async () => {
    const { player, context } = cachedPlayer();
    player.cache.delete("daily");
    player.cache.set("lobby", { buffer: { duration: 75 }, format: "mp3" });
    let finish;
    player.fetchAudio = jest.fn(() => new Promise((resolve) => { finish = resolve; }));
    player.setEnvironment({ ...environment, atTable: false, atLobby: true }, { scene: "lobby", key: "lobby" });
    await flush();
    expect(player.fetchAudio.mock.calls.map(([url]) => url)).toEqual(["./assets/audio/b-velvet-gambit-loop.mp3"]);
    player.setEnvironment({ nextBed: "overdrive" });
    expect(player.fetchAudio.mock.calls.at(-1)[0]).toMatch("score-overdrive.mp3");
    const { source } = context.starts[0];
    player.setEnvironment({ atTable: true, atLobby: false }, { scene: "daily", key: "daily" });
    await flush();
    expect(source.stop).not.toHaveBeenCalled();
    finish({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) });
    await flush();
    expect(source.stop).toHaveBeenCalled();
    expect(player.playing.formats.daily).toBe("mp3");
    // Muting must also cut the old piece while it is still dissolving.
    expect(player.fading.size).toBe(1);
    player.setEnvironment({ volume: 0 });
    expect(source.stop).toHaveBeenLastCalledWith(expect.closeTo(0.03));
  });
  test("themes with a late peak open on that bar and still wrap through the full loop", async () => {
    const { player, context } = cachedPlayer();
    for (const [theme, start] of Object.entries(THEME_START)) {
      const duration = THEME_FRAMES[theme] / 48000;
      player.cache.set(theme, { buffer: { duration }, format: "mp3" });
      player.setEnvironment(environment, multiCue({ roomId: "R", handId: theme, allInMusic: theme }));
      await flush();
      expect(context.starts.at(-1).offset).toBeCloseTo(start);
      expect(player.getStatus().position).toBe(0);
      context.currentTime += duration;
      player.setEnvironment({ visible: false });
      player.setEnvironment({ visible: true });
      await flush();
      expect(context.starts.at(-1).offset).toBeCloseTo(start - 0.03);
    }
    player.pause();
  });
  test("draft plays once and a result repeats only after its opening", async () => {
    const { player, context } = cachedPlayer();
    for (const scene of ["draft", "victory", "defeat"]) {
      player.cache.set(scene, { buffer: { duration: SCORES[scene] / 48000 }, format: "mp3" });
      player.setEnvironment(environment, { scene, key: scene });
      await flush();
      const { source } = context.starts.at(-1);
      expect(source.loop).toBe(scene !== "draft");
      expect(source.loopStart).toBe(ENTRY[scene]);
      expect(source.loopEnd).toBe(ENTRY[scene] ? SCORES[scene] / 48000 : undefined);
    }
    player.pause();
  });
  test("switching previews and replaying a selection restores the original music position", async () => {
    const { player, context } = cachedPlayer();
    player.cache.delete("daily");
    player.cache.delete("allin");
    player.setEnvironment(environment, endgame);
    await flush();
    context.currentTime = 4;
    const position = player.currentPosition();
    for (const [n, theme] of ["ink", "vault", "vault"].entries()) {
      player.cache.set(theme, { buffer: { duration: 60 }, format: "mp3" });
      player.setScene({ scene: "allin", theme, key: "preview:" + n, preview: true });
      await flush();
      expect(player.getStatus()).toMatchObject({ state: "playing", theme, position: 0 });
      context.currentTime += 2;
    }
    player.setScene(endgame);
    await flush();
    expect(player.getStatus()).toMatchObject({ state: "playing", scene: "endgame" });
    expect(player.currentPosition()).toBeCloseTo(position);
  });
  test("unavailable theme falls back to C2 without reporting the missing title", async () => {
    const { player } = cachedPlayer();
    player.setEnvironment(environment, multiCue({ roomId: "R", handId: "H", allInMusic: "ink" }));
    await flush();
    expect(player.getStatus()).toMatchObject({ state: "playing", theme: null, formats: { allin: "flac" } });
  });
  test("D5 schedules once then the loop at the exact boundary on the audio clock", async () => {
    const { context, player } = cachedPlayer();
    player.setScene(endgame);
    player.setEnvironment(environment);
    await flush();
    expect(context.starts).toHaveLength(2);
    const [once, loop] = context.starts;
    expect(once.source.loop).toBe(false);
    expect(loop.source.loop).toBe(true);
    expect(loop.when - once.when).toBe(ONCE_SECONDS);
    const count = context.starts.length;
    player.setScene(endgame);
    player.setEnvironment({ volume: 50 });
    expect(context.starts).toHaveLength(count);
    expect(player.cache.size).toBeLessThanOrEqual(4);
    player.pause();
  });

  test("background and mute preserve time and never reintroduce the slow opening", async () => {
    const { context, player } = cachedPlayer();
    player.setScene(endgame);
    player.setEnvironment(environment);
    await flush();
    context.currentTime = 18;
    player.setEnvironment({ visible: false });
    const paused = player.getStatus().position;
    context.currentTime = 70;
    expect(player.getStatus().position).toBe(paused);
    player.setEnvironment({ visible: true });
    await flush();
    expect(context.starts).toHaveLength(3);
    expect(context.starts[2].source.loop).toBe(true);
    expect(context.starts[2].offset).toBeCloseTo(paused - ONCE_SECONDS);
    player.setEnvironment({ volume: 0 });
    expect(player.getStatus().state).toBe("off");
    player.setEnvironment({ volume: 35 });
    await flush();
    expect(context.starts[3].source.loop).toBe(true);
    player.pause();
  });

  test("paused opening resumes its remaining portion and keeps the boundary continuous", async () => {
    const { context, player } = cachedPlayer();
    player.setScene(endgame);
    player.setEnvironment(environment);
    await flush();
    context.currentTime = 2;
    player.setEnvironment({ connected: false });
    const offset = player.getStatus().position;
    player.setEnvironment({ connected: true });
    await flush();
    const [once, loop] = context.starts.slice(2);
    expect(once.offset).toBeCloseTo(offset);
    expect(loop.when - once.when).toBeCloseTo(ONCE_SECONDS - offset);
    player.pause();
  });

  test("superseded download/decode cannot play D5 after hand completion", async () => {
    const context = fakeContext();
    let finish;
    const promise = new Promise((resolve) => { finish = resolve; });
    context.decodeAudioData = () => promise;
    const player = new Player({ getContext: () => context,
      fetchAudio: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }) });
    player.setScene(endgame);
    player.setEnvironment(environment);
    await flush();
    player.cache.set("daily", { buffer: { duration: 152 }, format: "flac" });
    player.setScene({ scene: "daily", key: "daily" });
    await flush();
    finish({ duration: 10 });
    await flush();
    expect(context.starts).toHaveLength(1);
    expect(player.getStatus()).toMatchObject({ state: "playing", scene: "daily" });
    player.pause();
  });

  test("off, outside and locked gesture never fetch; failure has an explicit retry", async () => {
    const context = fakeContext();
    let unlocked = false, available = false;
    const fetchAudio = jest.fn(async () => ({ ok: available, status: 404, arrayBuffer: async () => new ArrayBuffer(1) }));
    const player = new Player({ getContext: () => unlocked ? context : null, fetchAudio });
    player.setEnvironment({ ...environment, volume: 0 });
    player.setEnvironment({ volume: 35, atTable: false });
    player.setEnvironment({ atTable: true });
    expect(fetchAudio).not.toHaveBeenCalled();
    expect(player.getStatus().state).toBe("gesture");
    unlocked = true;
    player.unlock();
    await flush();
    expect(player.getStatus().state).toBe("failed");
    available = true;
    player.retry();
    await flush();
    expect(player.getStatus().state).toBe("playing");
    player.setEnvironment({ volume: 0 });
    expect(player.playing).toBeNull();
  });

  test("unsupported FLAC decoding falls back to the packaged MP3", async () => {
    const context = fakeContext();
    const fetchAudio = jest.fn(async (url) => ({ ok: true, arrayBuffer: async () => new Uint8Array([url.endsWith(".flac") ? 0 : 1]).buffer }));
    context.decodeAudioData = async (bytes) => {
      if (new Uint8Array(bytes)[0] === 0) throw new Error("Unsupported FLAC");
      return { duration: 152 };
    };
    const player = new Player({ getContext: () => context, fetchAudio });
    player.setEnvironment(environment);
    await flush();
    expect(player.getStatus().formats.daily).toBe("mp3");
    expect(player.getStatus().state).toBe("playing");
    player.pause();
  });

  test("compatibility decoding removes MP3 tail padding without changing musical tempo", async () => {
    const context = fakeContext();
    context.createBuffer = (channels, length, sampleRate) => ({ numberOfChannels: channels, length, sampleRate,
      duration: length / sampleRate, copyToChannel: jest.fn() });
    context.decodeAudioData = async (bytes) => {
      if (new Uint8Array(bytes)[0] === 0) throw new Error("Unsupported FLAC");
      return { duration: 620975 / 48000, length: 620975, sampleRate: 48000, numberOfChannels: 2,
        getChannelData: () => new Float32Array(620975) };
    };
    const player = new Player({ getContext: () => context,
      fetchAudio: async (url) => ({ ok: true, arrayBuffer: async () => new Uint8Array([url.endsWith(".flac") ? 0 : 1]).buffer }) });
    const result = await player.load("endgameOnce", context, new AbortController().signal);
    expect(result.buffer.length).toBe(620945);
    expect(result.buffer.duration).toBe(ONCE_SECONDS);
    expect(result.buffer.copyToChannel).toHaveBeenCalledTimes(2);
  });
});
