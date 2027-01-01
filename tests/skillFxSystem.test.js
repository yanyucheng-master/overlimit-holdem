const fs = require("fs");
const path = require("path");

const profiles = require("../public/skill-fx-profiles");
const manager = require("../public/skill-fx-manager");
const audio = require("../public/skill-fx-audio");

const publicDir = path.join(__dirname, "..", "public");

function createQueuedFxManager() {
  const instance = new manager.SkillFxManager();
  // Keep jobs observable without a DOM. Production pump semantics are covered
  // by the Gallery verification; these tests exercise admission and identity.
  instance.busy = true;
  return instance;
}

describe("launch skill FX system contract", () => {
  test("24 non-Endgame skills of the 1v1 table and 10 of the multiplayer table, with its execution, have data-driven profiles", () => {
    const entries = Object.values(profiles.SKILL_FX_PROFILES);
    expect(entries).toHaveLength(35);
    expect(entries.map((entry) => entry.id)).not.toContain("ENDGAME");
    expect(profiles.getSkillFxProfile("ENDGAME")).toBeNull();
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(35);
  });

  test("every profile stays inside its declared FX tier budget", () => {
    Object.values(profiles.SKILL_FX_PROFILES).forEach((entry) => {
      const tier = profiles.FX_TIERS[entry.tier];
      expect(tier).toBeDefined();
      expect(tier.defaultMs).toBeGreaterThanOrEqual(tier.min);
      expect(tier.defaultMs).toBeLessThanOrEqual(tier.max);
      expect(profiles.fxDuration(entry, "high")).toBeLessThanOrEqual(tier.max);
      expect(profiles.fxDuration(entry, "high")).toBeGreaterThanOrEqual(tier.min);
      // Low quality is a still name plate: shorter than the scene, long enough to read.
      expect(profiles.fxDuration(entry, "low")).toBeGreaterThanOrEqual(900);
      expect(profiles.fxDuration(entry, "low")).toBeLessThanOrEqual(1400);
    });
  });

  test("journey readability budgets and the Deep Breath refund budget are data driven", () => {
    const deepBreath = profiles.getSkillFxProfile("DEEP_BREATH");
    const recycle = profiles.getSkillFxProfile("RECYCLE");
    const probe = profiles.getSkillFxProfile("PROBE");
    const alert = profiles.getSkillFxProfile("ALERT");
    expect(deepBreath).toMatchObject({ tier: "FX2", durationMs: 2500, presentation: "journey" });
    expect(recycle).toMatchObject({ tier: "FX2", durationMs: 2400, presentation: "journey" });
    expect(probe).toMatchObject({ tier: "FX2", durationMs: 2200, presentation: "journey" });
    expect(alert).toMatchObject({ tier: "FX1", presentation: "pulse" });
    [deepBreath, recycle, probe].forEach((profile) => {
      expect(profiles.fxDuration(profile, "high")).toBeGreaterThanOrEqual(profiles.JOURNEY_MIN_MS);
      expect(profiles.fxDuration(profile, "low")).toBeLessThan(profiles.fxDuration(profile, "high"));
    });
    expect(profiles.fxDuration(deepBreath, "high", "refund")).toBe(1900);
    expect(profiles.fxDuration(deepBreath, "low", "refund")).toBeLessThanOrEqual(1200);
    expect(profiles.fxDuration(alert, "high")).toBe(1800);
  });

  test("every effect has a wind-up before its hit and time to read what it did", () => {
    Object.values(profiles.SKILL_FX_PROFILES).forEach((entry) => {
      const duration = profiles.fxDuration(entry, "high");
      const hit = audio.hitAt({ event: { skillId: entry.id, status: "SUCCESS" } });
      if (entry.presentation !== "pulse") expect(hit).toBeGreaterThanOrEqual(600);
      expect(duration - hit).toBeGreaterThanOrEqual(500);
    });
  });

  test("approved launch hierarchy uses the intended tiers and physical anchors", () => {
    expect(profiles.getSkillFxProfile("DEEP_BREATH")).toMatchObject({ tier: "FX2", anchor: "energy", impact: "energy" });
    expect(profiles.getSkillFxProfile("PERCEPTION")).toMatchObject({ tier: "FX2", anchor: "board", impact: "board" });
    expect(profiles.getSkillFxProfile("INTEL_ONE")).toMatchObject({ tier: "FX3", anchor: "target" });
    expect(profiles.getSkillFxProfile("BLOOD_BATTLE")).toMatchObject({ tier: "FX3", anchor: "pot" });
    expect(profiles.getSkillFxProfile("DESTINY")).toMatchObject({ tier: "FX4", anchor: "river" });
    expect(profiles.getSkillFxProfile("RETREAT")).toMatchObject({ tier: "FX3", anchor: "pot" });
    expect(profiles.getSkillFxProfile("INTIMIDATION")).toMatchObject({ tier: "FX4", anchor: "opponent", impact: "player" });
    expect(profiles.getSkillFxProfile("FAIRNESS")).toMatchObject({ tier: "FX4", anchor: "players", impact: "hud" });
    expect(profiles.getSkillFxProfile("DEAD_END")).toMatchObject({ tier: "FX4", impact: "board" });
  });

  test("secret events are suppressed for ordinary opponents but public results remain visible", () => {
    const deepBreath = profiles.getSkillFxProfile("DEEP_BREATH");
    expect(profiles.canRenderSkillFx({
      skillId: "DEEP_BREATH", audience: "self", disclosure: "self",
    }, deepBreath)).toBe(true);
    expect(profiles.canRenderSkillFx({
      skillId: "DEEP_BREATH", audience: "opponent", disclosure: "secret",
    }, deepBreath)).toBe(false);
    expect(profiles.canRenderSkillFx({
      skillId: "DEFENSE", audience: "opponent", disclosure: "result",
    }, profiles.getSkillFxProfile("DEFENSE"))).toBe(true);
    expect(profiles.canRenderSkillFx({
      skillId: "TOP_SECRET", audience: "opponent", disclosure: "public",
    }, profiles.getSkillFxProfile("TOP_SECRET"))).toBe(false);
    expect(profiles.canRenderSkillFx({
      skillId: "TOP_SECRET", audience: "opponent", disclosure: "result", revealIdentity: true,
    }, profiles.getSkillFxProfile("TOP_SECRET"))).toBe(false);
    expect(profiles.canRenderSkillFx({
      skillId: "TOP_SECRET", audience: "self", disclosure: "self",
    }, profiles.getSkillFxProfile("TOP_SECRET"))).toBe(true);
    expect(profiles.canRenderSkillFx({
      skillId: "PERCEPTION", audience: "opponent", disclosure: "self", authorized: false,
    }, profiles.getSkillFxProfile("PERCEPTION"))).toBe(false);
  });

  test("all nine protocols resolve to one shared showdown template", () => {
    const protocolIds = [
      "PROTOCOL_HIGH_CARD", "PROTOCOL_PAIR", "PROTOCOL_TWO_PAIR", "PROTOCOL_TRIPS",
      "PROTOCOL_STRAIGHT", "PROTOCOL_FLUSH", "PROTOCOL_FULL_HOUSE", "PROTOCOL_QUADS",
      "PROTOCOL_STRAIGHT_FLUSH",
    ];
    protocolIds.forEach((id) => {
      expect(profiles.isProtocolSkillId(id)).toBe(true);
      expect(profiles.getSkillFxProfile(id)).toBe(profiles.PROTOCOL_SHOWDOWN_PROFILE);
    });
    expect(profiles.PROTOCOL_SHOWDOWN_PROFILE.family).toBe("protocol");
  });

  test("only the three approved skills may request table shake", () => {
    expect([...manager.SHAKE_ALLOWLIST].sort()).toEqual([
      "BLOOD_BATTLE", "DEAD_END", "FAIRNESS",
    ]);
    const requestingShake = Object.values(profiles.SKILL_FX_PROFILES)
      .filter((entry) => entry.shake !== "none")
      .map((entry) => entry.id)
      .sort();
    expect(requestingShake).toEqual([...manager.SHAKE_ALLOWLIST].sort());
  });

  test("dedupe keys preserve event/request/result semantics and never depend on translated copy", () => {
    expect(manager.semanticSkillFxKey({ eventId: "event_123", skillId: "CHEAT" })).toBe("event:event_123");
    expect(manager.semanticSkillFxKey({ requestId: "req_123", skillId: "cheat" })).toBe("request:req_123:CHEAT");
    expect(manager.semanticSkillFxKey({ resultId: "result_456", skillId: "FORTUNE" })).toBe("result:result_456");
    expect(manager.semanticSkillFxKey({
      requestId: "req_123", resultId: "private_copy", skillId: "CHEAT", status: "FAILED",
    })).toBe("request:req_123:CHEAT");
    const base = {
      handNo: 4, skillId: "ALERT", casterId: "P2", status: "TRIGGERED",
      disclosure: "self", at: 1234, targetKey: "opponent",
    };
    expect(manager.semanticSkillFxKey(base)).toBe(manager.semanticSkillFxKey({
      ...base, safeMessage: "任意玩家文案变化不应改变去重键",
    }));
    expect(manager.semanticSkillFxKey(base)).not.toBe(manager.semanticSkillFxKey({ ...base, handNo: 5 }));
    expect(manager.semanticSkillFxKey(base)).not.toBe(manager.semanticSkillFxKey({ ...base, targetKey: "river" }));
    expect(manager.semanticSkillFxKey(base)).not.toBe(manager.semanticSkillFxKey({ ...base, status: "REFUNDED" }));
  });

  test("FX-ID-01 one server event public/self delivery copies render once", () => {
    const fx = createQueuedFxManager();
    const shared = { eventId: "evt-shared", skillId: "FAIRNESS", casterId: "P1", handNo: 7 };
    expect(fx.play({ ...shared, audience: "public", disclosure: "public" })).toBe(true);
    expect(fx.play({ ...shared, audience: "self", disclosure: "self" })).toBe(false);
    expect(fx.queue).toHaveLength(1);
    expect(fx.queue[0].key).toBe("event:evt-shared");
  });

  test("FX-ID-02 matching requestId and skillId merge resolved/private delivery copies", () => {
    const fx = createQueuedFxManager();
    const resolved = {
      requestId: "probe-copy", skillId: "PROBE", casterId: "P1", handNo: 8,
      audience: "self", disclosure: "self", status: "SUCCESS",
    };
    const privateResult = {
      ...resolved, resultId: "probe-private-result", status: undefined, safeMessage: "试探已秘密生效。",
    };
    expect(fx.play(resolved)).toBe(true);
    expect(fx.play(privateResult)).toBe(false);
    expect(fx.queue).toHaveLength(1);
    expect(fx.queue[0].key).toBe("request:probe-copy:PROBE");
  });

  test("FX-ID-03 matching requestId with different skillIds remains two visual events", () => {
    const fx = createQueuedFxManager();
    const shared = { requestId: "counter-chain", handNo: 9 };
    expect(fx.play({
      ...shared, skillId: "COUNTER", casterId: "P2", audience: "opponent", disclosure: "public",
      status: "TRIGGERED",
    })).toBe(true);
    expect(fx.play({
      ...shared, skillId: "INTEL_ONE", casterId: "P1", audience: "self", disclosure: "self",
      status: "FAILED",
    })).toBe(true);
    expect(fx.queue.map((job) => job.key)).toEqual([
      "request:counter-chain:COUNTER",
      "request:counter-chain:INTEL_ONE",
    ]);
  });

  test("FX-ID-05 Deep Breath activation and independent hand-end result are both admitted", () => {
    const fx = createQueuedFxManager();
    expect(fx.play({
      requestId: "deep-breath-use", skillId: "DEEP_BREATH", casterId: "P1", handNo: 10,
      audience: "self", disclosure: "self", status: "SUCCESS",
    })).toBe(true);
    expect(fx.play({
      resultId: "deep-breath-refund", skillId: "DEEP_BREATH", casterId: "P1", handNo: 10,
      audience: "self", disclosure: "self", status: "REFUNDED", resultOnly: true,
    })).toBe(true);
    expect(fx.queue.map((job) => job.key)).toEqual([
      "request:deep-breath-use:DEEP_BREATH",
      "result:deep-breath-refund",
    ]);
  });

  test("FX-ID-06 different Loan request IDs are both admitted", () => {
    const fx = createQueuedFxManager();
    const base = {
      skillId: "LOAN", casterId: "P1", handNo: 11, audience: "self", disclosure: "self",
      phase: "pre_flop", status: "SUCCESS", targetKey: "chip",
    };
    expect(fx.play({ ...base, requestId: "loan-v2-a" })).toBe(true);
    expect(fx.play({ ...base, requestId: "loan-v2-b" })).toBe(true);
    expect(fx.queue.map((job) => job.event.requestId)).toEqual(["loan-v2-a", "loan-v2-b"]);
  });

  test("result-only jobs discard private geometry, scene data and identity, in picture and in sound", () => {
    const fx = createQueuedFxManager();
    const privateAnchor = { nodeType: 1, getBoundingClientRect: jest.fn() };
    ["CHEAT", "PERCEPTION", "FAIRNESS"].forEach((skillId) => {
      expect(fx.play({
        eventId: `neutral-geometry-${skillId}`,
        skillId, casterId: "P1", viewerId: "P2", audience: "opponent",
        disclosure: "result", resultOnly: true,
        targetElement: privateAnchor, secondaryTargetElement: privateAnchor,
        data: { card: "SA", amount: 100 }, plateTitle: skillId,
      })).toBe(true);
    });
    fx.queue.forEach((job) => {
      expect(job.event).toMatchObject({ targetElement: null, secondaryTargetElement: null, data: {}, plateTitle: "" });
      expect(job.profile).toMatchObject({ family: "result", anchor: "board", sound: "signal" });
      expect(fx.sceneEnv(job)).toMatchObject({ skillId: "RESULT", event: {}, data: {} });
      expect(audio.scoreFor(job)).toBe("RESULT");
    });
    expect(privateAnchor.getBoundingClientRect).not.toHaveBeenCalled();
  });

  test("FX-ID-07 identical fallback copies merge while different hands remain distinct", () => {
    const fx = createQueuedFxManager();
    const base = {
      skillId: "FAIRNESS", casterId: "P1", audience: "public", disclosure: "public",
      phase: "flop", status: "SUCCESS", targetKey: "board", at: 9000,
    };
    expect(fx.play({ ...base, handNo: 9 })).toBe(true);
    expect(fx.play({ ...base, handNo: 9 })).toBe(false);
    expect(fx.play({ ...base, handNo: 10 })).toBe(true);
    expect(fx.queue).toHaveLength(2);
  });

  test("FX-DEDUPE-04 different targets and result stages remain distinct", () => {
    const fx = createQueuedFxManager();
    const base = {
      handNo: 11, skillId: "NULLIFICATION", casterId: "P1", audience: "self", disclosure: "self",
      phase: "turn", at: 9100,
    };
    expect(fx.play({ ...base, targetKey: "board:3", status: "SUCCESS" })).toBe(true);
    expect(fx.play({ ...base, targetKey: "board:4", status: "SUCCESS" })).toBe(true);
    expect(fx.play({ ...base, targetKey: "board:4", status: "REVEALED", resultOnly: true })).toBe(true);
    expect(fx.queue).toHaveLength(3);
  });

  test("FX-DEDUPE-05 queue rejection does not mark an event as played", () => {
    const fx = createQueuedFxManager();
    for (let index = 0; index < manager.MAX_QUEUE_LENGTH; index += 1) {
      expect(fx.play({
        requestId: `queue-${index}`, skillId: "ALERT", casterId: "P1",
        audience: "self", disclosure: "self", handNo: 12,
      })).toBe(true);
    }
    const rejected = {
      requestId: "queue-retry", skillId: "ALERT", casterId: "P1",
      audience: "self", disclosure: "self", handNo: 12,
    };
    const rejectedKey = "request:queue-retry:ALERT";
    expect(fx.play(rejected)).toBe(false);
    expect(fx.dedupeKeys.has(rejectedKey)).toBe(false);
    fx.queue.shift();
    expect(fx.play(rejected)).toBe(true);
    expect(fx.dedupeKeys.has(rejectedKey)).toBe(true);
  });

  test("Counter enters ahead of ordinary queued work and cuts the active stage", () => {
    const fx = createQueuedFxManager();
    fx.activeJob = { profile: profiles.getSkillFxProfile("CHEAT"), event: { casterId: "P1" } };
    fx.activeDeadline = Date.now() + 1000;
    fx.activeNode = {
      dataset: { identity: "revealed" },
      classList: { add: jest.fn() },
      remove: jest.fn(),
      querySelector: jest.fn(() => null),
    };
    expect(fx.play({
      eventId: "queued-probe", skillId: "PROBE", casterId: "P1",
      audience: "self", disclosure: "self",
    })).toBe(true);
    expect(fx.play({
      eventId: "priority-counter", skillId: "COUNTER", casterId: "P2",
      audience: "self", disclosure: "self",
    })).toBe(true);
    expect(fx.queue.map((job) => job.profile.id)).toEqual(["COUNTER", "PROBE"]);
    expect(fx.activeNode.classList.add).toHaveBeenCalledWith("is-counter-cut");
    fx.clear();
  });

  test("an active Fairness instance completes and cleans up exactly once", () => {
    const fx = new manager.SkillFxManager();
    const onComplete = jest.fn();
    const remove = jest.fn();
    fx.busy = true;
    fx.activeToken = 7;
    fx.activeJob = {
      token: 7,
      finished: false,
      profile: profiles.getSkillFxProfile("FAIRNESS"),
      event: { onComplete },
    };
    fx.activeNode = { remove };
    expect(fx.finishActive(7)).toBe(true);
    expect(fx.finishActive(7)).toBe(false);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(fx.activeNode).toBeNull();
    expect(fx.activeJob).toBeNull();
  });

  test("dual Blood Battle upgrades one stage and grants a stable x4 hold", () => {
    const fx = createQueuedFxManager();
    const textNodes = { ".skill-effect-result": { textContent: "本手输赢 ×2" } };
    const run = { done: false, duration: 3000, env: {}, fx: { t: 1700 } };
    fx.playSound = jest.fn();
    fx.activeJob = {
      profile: profiles.getSkillFxProfile("BLOOD_BATTLE"),
      event: { casterId: "P1", handNo: 20, context: "table" },
      run,
    };
    fx.activeDeadline = Date.now() + 20;
    fx.plateMs = 3000;
    fx.activeNode = {
      dataset: { identity: "revealed" },
      classList: { add: jest.fn() },
      style: { setProperty: jest.fn() },
      remove: jest.fn(),
      querySelector: jest.fn((selector) => textNodes[selector] || null),
    };
    expect(fx.play({
      eventId: "blood-upgrade", skillId: "BLOOD_BATTLE", casterId: "P2",
      handNo: 20, context: "table", audience: "public", disclosure: "public", upgradeLabel: "双方血战 · 本手输赢 ×4",
    })).toBe(true);
    expect(fx.activeNode.dataset.variant).toBe("dual");
    expect(textNodes[".skill-effect-result"].textContent).toBe("双方血战 · 本手输赢 ×4");
    // The running scene turns into ×4 where it stands instead of starting over.
    expect(run.env.upgradeAt).toBe(1700);
    expect(run.duration).toBe(3000 + manager.BLOOD_UPGRADE_HOLD_MS);
    // The words ×4 stay up as long as the picture does.
    expect(fx.activeNode.style.setProperty).toHaveBeenCalledWith("--fx-duration", `${3000 + manager.BLOOD_UPGRADE_HOLD_MS}ms`);
    expect(fx.playSound).toHaveBeenCalledWith("blood-upgrade", fx.activeJob);
    expect(fx.activeDeadline - Date.now()).toBeGreaterThanOrEqual(manager.BLOOD_UPGRADE_HOLD_MS - 25);
    fx.clear();
  });

  test("CSS keeps a still version of every effect for low quality and missing WebGL", () => {
    const stageCss = fs.readFileSync(path.join(publicDir, "skill-fx-art.css"), "utf8");
    const layerCss = fs.readFileSync(path.join(publicDir, "skill-effects.css"), "utf8");
    expect(stageCss).toContain(".skill-effect-caption");
    expect(stageCss).toContain('.skill-effect-instance[data-renderer="stage"] .skill-effect-impact { display: none; }');
    expect(stageCss).toContain('[data-fx-quality="low"]');
    expect(stageCss).toContain(".fx-taken { visibility: hidden !important; }");
    expect(layerCss).toContain("pointer-events: none");
  });

  test("the debug gallery is present but production-hidden by default", () => {
    const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
    const gallery = fs.readFileSync(path.join(publicDir, "skill-fx-gallery.js"), "utf8");
    expect(html).toContain('id="skill-fx-gallery"');
    expect(html).toContain('class="skill-fx-gallery hidden"');
    expect(html).toContain('id="btn-skill-fx-gallery"');
    expect(html).toContain('class="skill-fx-gallery-launcher hidden"');
    expect(gallery).toContain('query.get("skillfx") === "1"');
    expect(gallery).toContain("launcher.remove()");
    expect(gallery).toContain("panel.remove()");
    expect(gallery).toContain('tt("modal.gallerySuppressed")');
    expect(fs.readFileSync(path.join(publicDir, "i18n", "catalog-zh-CN.js"), "utf8")).toContain("这个动作对你是秘密");
  });

  test("FX-STAGE-01 the manager places the plate and the still marker, the scene measures the rest", () => {
    const source = fs.readFileSync(path.join(publicDir, "skill-fx-manager.js"), "utf8");
    expect(source).toContain("resolveTarget(job)");
    expect(source).toContain('set("--fx-target-x"');
    expect(source).toContain('set("--fx-plate-x"');
    expect(source).toContain('makeAtom("div", "skill-effect-impact")');
    expect(source).toContain("this.stage.play(build, this.sceneEnv(job)");
  });

  test("FX-STAGE-02 Deep Breath follows through to energy", () => {
    const client = fs.readFileSync(path.join(publicDir, "client.js"), "utf8");
    expect(client).toContain("deck: el.deckFxAnchor || el.deckStack");
    expect(client).toContain('["DEEP_BREATH", "RECYCLE"].includes(id)) targetElement = casterEnergy');
    expect(profiles.getSkillFxProfile("DEEP_BREATH")).toMatchObject({ tier: "FX2", impact: "energy" });
  });

  test("FX-STAGE-03 Cheat retains an exact card target after the central stage", () => {
    const client = fs.readFileSync(path.join(publicDir, "client.js"), "utf8");
    expect(client).toContain('if (id === "CHEAT")');
    expect(client).toContain('opposingCards?.children?.[Number(target.index)]');
    expect(client).toContain("Never resolve hidden card detail");
    expect(profiles.getSkillFxProfile("CHEAT")).toMatchObject({ tier: "FX3", impact: "card" });
  });

  test("FX-STAGE-04 Nullification retains board-slot targeting", () => {
    const client = fs.readFileSync(path.join(publicDir, "client.js"), "utf8");
    expect(client).toContain('skillFxBoardTarget(index)');
    expect(client).toContain('skillFxAnchor("settleCard:" + code)');
    expect(client).toContain("targetElement: card || el.community");
    expect(profiles.getSkillFxProfile("NULLIFICATION")).toMatchObject({ impact: "card" });
  });

  test("FX-STAGE-05 Loan directs chip and energy branches to different targets", () => {
    const client = fs.readFileSync(path.join(publicDir, "client.js"), "utf8");
    expect(client).toContain('if (id === "LOAN") targetElement = zone === "energy" ? casterEnergy : casterArea');
    expect(client).toContain('payload.publicData?.take');
    expect(profiles.getSkillFxProfile("LOAN")).toMatchObject({ impact: "chip" });
  });

  test("FX-STAGE-06 Fairness uses a bilateral player HUD impact", () => {
    expect(profiles.getSkillFxProfile("FAIRNESS")).toMatchObject({ tier: "FX4", anchor: "players", impact: "hud" });
    const client = fs.readFileSync(path.join(publicDir, "client.js"), "utf8");
    expect(client).toContain("secondaryTargetElement = opponentConsole");
    const css = fs.readFileSync(path.join(publicDir, "skill-fx-art.css"), "utf8");
    expect(css).toContain(".skill-effect-impact-secondary");
  });

  test("FX-STAGE-06B Perception reads only the public board information field", () => {
    const client = fs.readFileSync(path.join(publicDir, "client.js"), "utf8");
    expect(client).toContain('if (id === "PERCEPTION") targetElement = boardField;');
    expect(profiles.getSkillFxProfile("PERCEPTION")).toMatchObject({
      anchor: "board",
      impact: "board",
      visibility: "SECRET",
    });
  });

  test("FX-STAGE-07 ordinary opponents receive no secret stage side channel", () => {
    const secretIds = ["DEEP_BREATH", "CHEAT", "PERCEPTION", "INTEL_ONE", "DEFENSE", "NULLIFICATION", "DESTINY", "RESTART"];
    secretIds.forEach((skillId) => {
      expect(profiles.canRenderSkillFx({ skillId, audience: "opponent", disclosure: "secret" }, profiles.getSkillFxProfile(skillId))).toBe(false);
    });
  });

  test("FX-STAGE-08 result-only captions use safe results unless identity is explicitly revealed", () => {
    const source = fs.readFileSync(path.join(publicDir, "skill-fx-manager.js"), "utf8");
    expect(source).toContain('node.dataset.identity = revealIdentity ? "revealed" : "result-only"');
    expect(source).toContain('resultTitle: cleanToken(event.publicResultTitle || "RESULT CONFIRMED")');
    expect(source).toContain('effectLabel: cleanToken(event.publicResultLabel || "RESOLUTION APPLIED")');
    expect(source).toContain('targetElement: publicTargetElement');
    expect(source).toContain('compositeSkills: []');
    expect(source).toContain('const profile = neutralResult ? neutralResultProfile(selectedProfile) : selectedProfile');
    expect(source).toContain('event.revealIdentity === true');
    expect(source).toContain('node.dataset.skill = neutralResult ? "RESULT" : profile.id');
    expect(source).toContain('node.dataset.effect = neutralResult ? "result" : profile.family');
  });

  test("FX-STAGE-09 what stays true for the hand stands on the table, not in the effect layer", () => {
    const source = fs.readFileSync(path.join(publicDir, "skill-fx-manager.js"), "utf8");
    const client = fs.readFileSync(path.join(publicDir, "client.js"), "utf8");
    const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
    expect(source).not.toMatch(/stateLayer|syncStates/);
    ["self-effects", "opponent-effects", "table-effects"].forEach((id) => expect(html).toContain(`id="${id}"`));
    expect(client).toContain('"effect-chip"');
  });

  test("FX-STAGE-10 Endgame remains outside the ordinary stage manager", () => {
    const fakeManager = new manager.SkillFxManager();
    expect(fakeManager.play({ skillId: "ENDGAME", force: true })).toBe(false);
    expect(profiles.getSkillFxProfile("ENDGAME")).toBeNull();
  });

  test("FX-STAGE-11 Dead End still owns the forced All In presentation", () => {
    const client = fs.readFileSync(path.join(publicDir, "client.js"), "utf8");
    expect(client).toContain('getSkillFxManager()?.isPlaying("DEAD_END")');
    expect(client).toContain("if (payload.allInFx && !deadEndOwnsPresentation) playAllInEffect(payload.allInFx);");
  });

  test("FX-STAGE-12 semantic request identities dedupe the entire stage job", () => {
    const event = { requestId: "same-request", skillId: "FAIRNESS", casterId: "P1" };
    expect(manager.semanticSkillFxKey(event)).toBe("request:same-request:FAIRNESS");
    expect(manager.semanticSkillFxKey({ ...event, safeMessage: "changed" })).toBe("request:same-request:FAIRNESS");
  });

  test("network payload mapping keeps correlation fields separate instead of forging eventId", () => {
    const client = fs.readFileSync(path.join(publicDir, "client.js"), "utf8");
    expect(client.match(/eventId: payload\.eventId \|\| null/g)).toHaveLength(2);
    expect(client.match(/requestId: payload\.requestId \|\| null/g)).toHaveLength(2);
    expect(client.match(/resultId: payload\.resultId \|\| null/g)).toHaveLength(2);
    expect(client).not.toContain("eventId: payload.eventId || payload.requestId");
    expect(client).not.toContain("eventId: payload.eventId || payload.requestId || payload.resultId");
    expect(client).toContain('if (status === "FAILED") return detail || t("fx.plate.failed")');
    // One effect, one sentence: the private detail joins the resolution it belongs to.
    expect(client).toContain("takeHeldSkillFx(payload.requestId)");
  });

  test("FX-STAGE-13 restored and replayed events never enter the stage queue", () => {
    const fakeManager = new manager.SkillFxManager();
    expect(fakeManager.play({ skillId: "FAIRNESS", restored: true, force: true })).toBe(false);
    expect(fakeManager.play({ skillId: "FAIRNESS", replay: true, force: true })).toBe(false);
  });

  test("FX-STAGE-14 reduced motion preserves stage and target impact", () => {
    const policy = fs.readFileSync(path.join(publicDir, "visual-quality.css"), "utf8");
    // The low tier cuts every animation to 1 ms, so the plate and the frame need their own time back.
    const rule = /html\[data-animation="low"\] \.skill-effect-layer \.skill-effect-caption,\s*html\[data-animation="low"\] \.skill-effect-layer \.skill-effect-impact \{\s*animation: ([\w-]+) var\(--fx-duration\) linear both !important;/.exec(policy);
    expect(rule).not.toBeNull();
    expect(fs.readFileSync(path.join(publicDir, "skill-fx-art.css"), "utf8")).toContain(`@keyframes ${rule[1]} {`);
  });

  test("FX-STAGE-15 low performance preserves central identity and target impact", () => {
    const css = fs.readFileSync(path.join(publicDir, "skill-fx-art.css"), "utf8");
    expect(css).toContain('[data-fx-quality="low"] .skill-effect-impact');
    const source = fs.readFileSync(path.join(publicDir, "skill-fx-manager.js"), "utf8");
    expect(source).toContain('if (job.settings.quality !== "high"');
  });
});
