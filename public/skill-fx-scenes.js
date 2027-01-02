(function initSkillFxScenes(root, factory) {
  const engine = root?.OverlimitSkillFxEngine || (typeof require === "function" ? require("./skill-fx-engine") : null);
  const api = factory(engine);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.OverlimitSkillFxScenes = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildSkillFxScenes(engine) {
  "use strict";

  /* Choreography. One function per skill: it receives the scene context, builds
   * its buffers, and returns draw(t) with t in milliseconds.
   *
   * House rules
   *  1. Act on the table. Move the real card, burn the real pot, chain the real
   *     button. A floating symbol is never the main event.
   *  2. Every scene has a wind-up, one clear hit, and an end you can read.
   *  3. Each skill owns its material and motion. Shared helpers are for light,
   *     sparks and arrivals only.
   *  4. Never draw something this viewer has not been told. Scene data comes from
   *     events the viewer received; failures look the same whatever caused them.
   *  5. The board, the pot and the action dock stay readable: protect() them from
   *     anything opaque that lasts.
   */

  const { clamp, lerp, ease, seg, env, pulse, parseCard } = engine;
  const TAU = Math.PI * 2;
  const S = {};

  // Where a line of text sits inside its own box, so a stand-in can take its exact place.
  function textPlace(node) {
    const range = document.createRange?.();
    if (!range) return { centred: true, inset: 0 };
    range.selectNodeContents(node);
    const text = range.getBoundingClientRect(),
      box = node.getBoundingClientRect(),
      off = text.left + text.width / 2 - (box.left + box.width / 2);
    return { centred: Math.abs(off) < 3, inset: text.left - box.left };
  }

  const mine = (fx, name) => fx.box(fx.side + name);
  const theirs = (fx, name) => fx.box(fx.foe + name);
  const near = (box, pad = 0) => ({ ...box, w: box.w + pad * 2, h: box.h + pad * 2 });

  // The caster's own meter. On a phone the settlement panel covers it, so whatever
  // comes back at the end of a hand lands just above its own name plate instead.
  function restMeter(fx) {
    if (!fx.settlement || !fx.mobile) return mine(fx, "Energy");
    const x = fx.w / 2,
      y = fx.h - 104 * fx.u,
      w = 100 * fx.u,
      h = 16;
    return { x, y, w, h, l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 };
  }

  // ---- shared light and arrivals ----------------------------------------------
  // Where a cast leaves the caster: the pressed skill, or the opponent's seat.
  function origin(fx) {
    if (fx.side === "self") {
      const button = fx.box("skill:" + fx.skillId);
      if (!button.missing) return button;
    }
    return mine(fx, "Panel");
  }

  // A comet of light along a curve. Returns draw(k), k 0..1.
  function comet(fx, a, b, { bend = 0.22, color = fx.accent, hot = "#ffffff", width = 9, tail = 0.42 } = {}) {
    const mx = (a.x + b.x) / 2 - (b.y - a.y) * bend,
      my = (a.y + b.y) / 2 + (b.x - a.x) * bend;
    const at = (k) => {
      const m = 1 - k;
      return [m * m * a.x + 2 * m * k * mx + k * k * b.x, m * m * a.y + 2 * m * k * my + k * k * b.y];
    };
    return (k, alpha = 1) => {
      if (k <= 0 || k >= 1.35) return;
      const head = Math.min(1, k),
        from = Math.max(0, k - tail),
        pts = [];
      if (head - from > 0.01) {
        for (let i = 0; i <= 20; i += 1) pts.push(...at(lerp(from, head, i / 20)));
        fx.ribbon("smear", pts, (u) => width * fx.u * (0.15 + u * 0.95), { c0: hot, c1: color, a: [1.7], alpha });
      }
      if (k < 1.02) {
        const p = at(head);
        fx.quad("glow", {
          x: p[0],
          y: p[1],
          w: width * 9 * fx.u,
          h: width * 9 * fx.u,
          a: [5, 1.6, 0.1],
          c0: hot,
          c1: color,
          alpha,
        });
      }
    };
  }

  function cast(fx, target, options = {}) {
    const from = origin(fx),
      draw = comet(fx, from, target, options);
    const at = options.at || 0,
      ms = options.ms || 340;
    const glow = fx.side === "self" && !fx.box("skill:" + fx.skillId).missing ? fx.el("skill:" + fx.skillId) : null;
    return (t) => {
      if (glow && t < 420) fx.pose(glow, { filter: `brightness(${(1 + 1.1 * Math.exp(-t / 150)).toFixed(3)})` });
      draw(seg(t, at, at + ms, ease.in2) * 1.35);
      const k = pulse(t, at, 130);
      if (t < at + 500)
        fx.quad("glow", {
          x: from.x,
          y: from.y,
          w: from.w * 1.3 + 40,
          h: from.h * 1.5 + 40,
          a: [3, 0.55, 0],
          c0: "#ffffff",
          c1: options.color || fx.accent,
          alpha: k,
        });
    };
  }

  // Impact light: flash, ring and sparks with one direction of travel.
  function hit(
    fx,
    x,
    y,
    at,
    {
      size = 260,
      color = fx.accent,
      hot = "#ffffff",
      ring = 1,
      flash = 1,
      sparks = 34,
      angle = null,
      speed = [160, 620],
      gravity = 260,
      squash = 1,
      ringMs = 620,
      life = [260, 760],
      shape = "spark",
    } = {},
  ) {
    const sys = sparks
      ? fx.burst({
          n: sparks,
          x,
          y,
          at: [at, at + 40],
          angle: angle || [0, TAU],
          speed,
          gravity,
          drag: 3.2,
          life,
          size: [1.5, 3.2],
          shape,
          stretch: 30,
          color: [hot, color, color],
          glow: 2.1,
          end: 0.3,
        })
      : null;
    const s = size * fx.u,
      rot = fx.rand(TAU);
    return (t) => {
      if (t < at) return;
      const k = seg(t, at, at + ringMs, ease.out3);
      if (flash)
        fx.quad("flash", {
          x,
          y,
          w: s * 1.5 * (0.7 + k * 0.6),
          h: s * 1.5 * (0.7 + k * 0.6),
          a: [flash, flash, flash, rot],
          c0: hot,
          c1: color,
          alpha: Math.exp(-(t - at) / 110),
        });
      if (ring && k < 1)
        fx.quad("ring", {
          x,
          y,
          w: s * 2,
          h: (s * 2) / squash,
          a: [0.12 + k * 0.8, 0.13 * (1 - k * 0.6), 0.05, 1.3 * ring],
          b: [0, 1],
          c0: hot,
          c1: color,
          alpha: (1 - k) ** 1.3,
        });
      if (sys) fx.parts(sys);
    };
  }

  // Dim the table so light reads, keeping named elements clear.
  function hush(fx, amount, focus, { radius = 150, soft = 460, color = "#02030a" } = {}) {
    return (k) => {
      if (k > 0.002)
        fx.full("dim", { a: [amount * k, radius * fx.u, soft * fx.u, 0.3], b: [focus.x, focus.y, 1.15], c0: color });
    };
  }

  // A bright projectile: soft tail, hot head. Used for anything thrown in a straight line.
  function streak(fx, x0, y0, x1, y1, width, { hot = "#ffffff", color = fx.accent, alpha = 1, head = 1 } = {}) {
    fx.line("smear", x0, y0, x1, y1, (k) => width * (0.12 + k * 0.88), { a: [2.6], c0: hot, c1: color, alpha });
    fx.quad("glow", {
      x: x1,
      y: y1,
      w: width * 6.4 * head,
      h: width * 6.4 * head,
      a: [5, 2, 0.15],
      c0: hot,
      c1: color,
      alpha,
    });
  }

  // Light a card from behind. Its face stays readable at any brightness.
  function halo(
    fx,
    box,
    { color = fx.accent, hot = "#ffffff", power = 1, rim = 0.6, spread = 26, scale = 1, dx = 0, dy = 0 } = {},
  ) {
    if (power <= 0.01) return;
    const w = box.w * scale,
      h = box.h * scale,
      pad = spread * 3.2 * fx.u;
    fx.quad("halo", {
      x: box.x + dx,
      y: box.y + dy,
      w: w + pad * 2,
      h: h + pad * 2,
      a: [0.09 * w, spread * fx.u, 1.15 * power, rim * Math.min(1.4, power)],
      b: [w / 2, h / 2],
      c0: hot,
      c1: color,
    });
  }

  const boardCards = (fx) =>
    Array.from({ length: 5 }, (_, i) => i)
      .filter((i) => fx.el("board:" + i)?.dataset?.cardCode)
      .map((i) => fx.box("board:" + i));
  const cardAt = (box, extra = {}) => ({ x: box.x, y: box.y, w: box.w, h: box.h, ...extra });

  // Run a displayed number from one value to another in sync with the scene.
  function counter(fx, anchorName, from, to, { at, ms = 500, color = null }) {
    const node = fx.el(anchorName);
    if (!node || !Number.isFinite(from) || !Number.isFinite(to) || from === to) return () => {};
    const style = getComputedStyle(node);
    return (t) => {
      const live = fx.el(anchorName);
      if (!live) return;
      if (t > at + ms + 260) {
        fx.drop("count:" + anchorName);
        return;
      }
      const r = fx.box(anchorName),
        k = seg(t, at, at + ms, ease.out3),
        ghost = fx.node("count:" + anchorName, "fx-counter", "span");
      fx.hide(live);
      ghost.textContent = String(Math.round(lerp(from, to, k)));
      ghost.style.cssText = `left:${r.l}px;top:${r.y}px;font:${style.fontWeight} ${style.fontSize}/1 ${style.fontFamily};letter-spacing:${style.letterSpacing};color:${t >= at && color ? color : style.color};scale:${(1 + 0.55 * pulse(t, at, 170)).toFixed(3)}`;
    };
  }

  // ==== FORCE: threat, blood, last stand, walls =================================

  // 恐吓 — something large leans over the victim, roars, and their cards end up
  // chained to the table: no folding this hand, for either side.
  S.INTIMIDATION = (fx) => {
    const panel = theirs(fx, "Panel"),
      cards = theirs(fx, "Cards"),
      centre = fx.box("pot");
    const up = fx.foe === "opponent" ? -1 : 1,
      size = 470 * fx.u,
      ROAR = 1050,
      LOCK = 2150;
    const head = clamp(cards.x, size * 0.44, fx.w - size * 0.44),
      start = { x: head, y: centre.y - up * 40 * fx.u },
      end = { x: head, y: cards.y - up * (fx.mobile ? 118 : 150) * fx.u };
    fx.protect(fx.box("community"), fx.box("dock"));
    fx.hitstop(ROAR, 90);
    fx.hitstop(LOCK, 90);
    fx.resultAt = LOCK;
    const dim = hush(fx, 0.62, end, { radius: 120, soft: 520 });
    const embers = fx.burst({
      n: 70,
      x: end.x,
      y: end.y,
      from: { w: size * 0.7, h: size * 0.5 },
      at: [300, 2500],
      angle: [-2.4, -0.7],
      speed: [40, 190],
      gravity: -60,
      drag: 1,
      life: [600, 1500],
      size: [1.4, 3.2],
      color: ["#ffb347", "#ff5a1f", "#ff2a2a"],
      glow: 2.2,
      drift: 16,
    });
    const breath = fx.burst({
      n: 90,
      x: end.x,
      y: end.y + 20 * fx.u,
      at: [ROAR, ROAR + 420],
      angle: up < 0 ? [-2.9, -0.24] : [0.24, 2.9],
      speed: [320, 980],
      drag: 2.6,
      life: [320, 820],
      size: [1.6, 3.4],
      shape: "spark",
      stretch: 36,
      color: ["#fff0b8", "#ff8a2a", "#ff3b1f"],
      glow: 2.2,
    });
    const smoke = fx.burst({
      n: 34,
      x: start.x,
      y: start.y,
      from: { w: 240, h: 90 },
      at: [0, 700],
      speed: [30, 150],
      life: [900, 1700],
      size: [40, 80],
      end: 1.9,
      shape: "smoke",
      color: "#1a0d12",
      solid: 0.85,
      spin: 0.8,
      fade: [0.25, 0.35],
    });
    // Chains cross the victim's cards, and this player's own fold button.
    const box = near(cards, 13 * fx.u),
      fold = fx.box("fold"),
      chains = [];
    const cross = (b, key) => {
      chains.push([b.l - 26, b.t - 10, b.r + 26, b.b + 10, key], [b.l - 26, b.b + 10, b.r + 26, b.t - 10, key + 1]);
    };
    cross({ l: box.x - box.w / 2, r: box.x + box.w / 2, t: box.y - box.h / 2, b: box.y + box.h / 2 }, 0);
    if (!fold.missing) cross({ l: fold.l + 18, r: fold.r - 18, t: fold.t + 4, b: fold.b - 4 }, 2);
    const lockA = hit(fx, cards.x, cards.y, LOCK, {
      size: 190,
      color: "#ff5a2a",
      hot: "#fff2cf",
      sparks: 40,
      gravity: 700,
      speed: [200, 760],
    });
    const lockB = fold.missing
      ? null
      : hit(fx, fold.x, fold.y, LOCK + 70, {
          size: 170,
          color: "#ff5a2a",
          hot: "#fff2cf",
          sparks: 26,
          gravity: 700,
          speed: [160, 560],
        });
    return (t) => {
      const show = env(t, 60, 620, 2300, 3050),
        rise = seg(t, 80, 960, ease.io3),
        roar = env(t, ROAR - 190, ROAR, ROAR + 520, ROAR + 860);
      dim(env(t, 0, 500, 2500, 3300));
      fx.parts(smoke, { alpha: 0.9 });
      const x = lerp(start.x, end.x, rise) + Math.sin(t / 23) * roar * 5,
        y = lerp(start.y, end.y, rise) + Math.cos(t / 19) * roar * 5;
      const grow = lerp(0.42, 1, rise) * (1 + roar * 0.14) * (1 + seg(t, 2300, 3100) * 0.25);
      fx.quad("dread", {
        x,
        y,
        w: size * 1.24 * grow,
        h: size * grow,
        a: [show, env(t, 330, 460, 2250, 2700), roar, 0],
        b: [0.35 + roar * 0.9],
        c0: "#fff3b5",
        c1: "#ff4a18",
        c2: "#080306",
      });
      fx.parts(embers);
      fx.parts(breath);
      if (t > ROAR - 20) {
        for (let i = 0; i < 3; i += 1) {
          const k = seg(t, ROAR + i * 110, ROAR + 620 + i * 110, ease.out2);
          if (k > 0 && k < 1)
            fx.quad("ring", {
              x,
              y: y + 24 * fx.u,
              w: 1050 * fx.u,
              h: 1050 * fx.u,
              a: [0.1 + k * 0.85, 0.07, 0.03, 0.75],
              b: [0, 1],
              c0: "#ffd9a0",
              c1: "#ff3b1f",
              alpha: (1 - k) * 0.85,
            });
        }
        fx.full("glow", { a: [1.2, 0.3, 0, 1], c0: "#ff2a12", c1: "#7a0b08", alpha: pulse(t, ROAR, 190) });
      }
      [0, 1].forEach((i) => fx.jolt(fx.el(`${fx.foe}Card:${i}`), ROAR, { power: 9 + i * 2, ms: 260 }));
      fx.jolt(fx.el(fx.foe + "Panel"), ROAR + 20, { power: 7, ms: 240 });
      chains.forEach(([x0, y0, x1, y1, key]) => {
        const at = 1560 + key * 85,
          k = seg(t, at, at + 330, ease.in3),
          out = seg(t, 2980, 3380),
          sag = Math.sin(clamp((t - at) / 700) * Math.PI) * 16 * fx.u + pulse(t, LOCK, 120) * Math.sin(t / 11) * 5;
        if (k <= 0) return;
        const pts = fx.curve(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2 + sag, x1, y1, 26);
        fx.ribbon("chain", pts, 8.5 * fx.u, {
          a: [0.25 + pulse(t, LOCK, 340) * 1.6, k, 2.5],
          b: [1],
          c0: "#ffb066",
          c1: "#b7bcc8",
          c2: "#15161c",
          alpha: 1 - out,
        });
      });
      lockA(t);
      lockB?.(t);
      fx.jolt(fx.el(fx.foe + "Cards"), LOCK, { power: 8, ms: 150, scale: -0.05 });
      if (t > LOCK) fx.jolt(fx.el("fold"), LOCK + 70, { power: 6, ms: 150, scale: -0.04, bright: 0.7 });
    };
  };

  // 血战 — the pot boils over and two blades cross in it. Everything won or lost doubles.
  S.BLOOD_BATTLE = (fx) => {
    const pot = fx.box("pot"),
      HIT = 1120,
      u = fx.u,
      R = (fx.mobile ? 88 : 104) * u,
      len = (fx.mobile ? 210 : 268) * u;
    fx.hitstop(HIT, 110);
    fx.resultAt = HIT + 60;
    fx.protect(...boardCards(fx));
    const dim = hush(fx, 0.55, pot, { radius: 130, soft: 430, color: "#0a0106" });
    const x2 = fx.label("×2", { size: 92, font: "digit" }),
      x4 = fx.label("×4", { size: 116, font: "digit" });
    const clash = hit(fx, pot.x, pot.y, HIT, {
      size: 330,
      color: "#ff2d4f",
      hot: "#fff0ea",
      sparks: 60,
      speed: [260, 1050],
      gravity: 620,
      squash: 1,
    });
    const splash = fx.burst({
      n: 60,
      x: pot.x,
      y: pot.y,
      from: { w: 40, h: 12 },
      at: [HIT, HIT + 60],
      angle: [-2.85, -0.3],
      speed: [180, 720],
      gravity: 1500,
      drag: 0.9,
      life: [520, 1100],
      size: [2.5, 8],
      end: 0.7,
      shape: "drop",
      color: ["#d3123b", "#a50a2a", "#ef2a50"],
      solid: 1,
      fade: [0.02, 0.82],
    });
    const boil = fx.burst({
      n: 34,
      x: pot.x,
      y: pot.y,
      from: { w: R * 1.3, h: R * 0.5 },
      at: [350, 2500],
      angle: [-1.9, -1.2],
      speed: [40, 150],
      gravity: 420,
      drag: 0.6,
      life: [420, 800],
      size: [2, 5],
      end: 0.6,
      shape: "drop",
      color: ["#d3123b", "#ef2a50"],
      solid: 1,
    });
    const mist = fx.burst({
      n: 20,
      x: pot.x,
      y: pot.y,
      from: { w: R, h: 30 },
      at: [HIT, HIT + 200],
      angle: [-2.6, -0.5],
      speed: [60, 240],
      life: [700, 1300],
      size: [26, 50],
      end: 2.1,
      shape: "smoke",
      color: "#8c1030",
      solid: 0.3,
      glow: 0.7,
      fade: [0.15, 0.3],
    });
    // Each caster brings a crossed pair, hilts toward their own seat.
    const seat = fx.side === "self" ? 1 : -1;
    const blades = [
      [-1, 1, 0.95, 520],
      [1, 1, 0.95, 700],
    ].map(([sx, sy, lean, at]) => ({ sx, sy: sy * seat, lean, at }));
    const second = [
      [-1, -1, 0.34, 0],
      [1, -1, 0.34, 90],
    ].map(([sx, sy, lean, at]) => ({ sx, sy: sy * seat, lean, at }));
    const drawBlade = (b, t, at, out, heat) => {
      const k = seg(t, at, at + 420, ease.in3);
      if (k <= 0) return;
      const a = Math.atan2(-b.sy * 0.86, -b.sx * b.lean),
        d = lerp(520 * u, len * 0.36, k),
        tremble = pulse(t, at + 420, 160) * Math.sin(t / 9) * 0.035;
      const sink = seg(t, out, out + 420, ease.in2) * 60 * u,
        x = pot.x - Math.cos(a) * (d - sink),
        y = pot.y - Math.sin(a) * (d - sink);
      if (k < 1)
        fx.line(
          "smear",
          x - Math.cos(a) * len * 1.2,
          y - Math.sin(a) * len * 1.2,
          x + Math.cos(a) * len * 0.4,
          y + Math.sin(a) * len * 0.4,
          13 * u,
          { a: [0.9 * k], c0: "#ffe7ea", c1: "#ff2d4f" },
        );
      fx.quad("blade", {
        x,
        y,
        w: len,
        h: 46 * u,
        rot: a + tremble,
        a: [0.25 + heat, seg(t, at + 300, at + 1100), 0.16 + seg(t, at + 420, at + 1500) * 0.42],
        c0: "#ffffff",
        c1: "#9fb0c6",
        c2: "#d30f35",
        alpha: Math.min(1, k * 3) * (1 - seg(t, out, out + 420)),
      });
    };
    return (t) => {
      const upAt = fx.upgradeAt != null ? fx.upgradeAt : fx.variant === "dual" ? HIT + 430 : Infinity,
        up = t - upAt,
        end = fx.duration + (fx.upgradeAt != null ? 1300 : 0),
        out = end - 620;
      dim(env(t, 0, 420, out, end));
      const fill = seg(t, 120, 1050, ease.out3) * (1 - seg(t, out, end - 40, ease.in2)),
        surge = pulse(t, HIT, 260) * 0.24 + (up > 0 ? pulse(t, upAt, 300) * 0.42 + seg(up, 0, 300) * 0.16 : 0);
      fx.quad("glow", {
        x: pot.x,
        y: pot.y,
        w: R * 5.4,
        h: R * 3.8,
        a: [3, 0.7, 0],
        c0: "#ff1f3a",
        c1: "#5c0214",
        alpha: fill * 0.8,
      });
      fx.quad("pool", {
        x: pot.x,
        y: pot.y + 4 * u,
        w: R * 3.6,
        h: R * 2.6,
        a: [
          R * 1.06 * (1 + surge),
          t < HIT ? pot.w * 0.56 : pot.w * 0.56 * (1 - seg(t, HIT, HIT + 90)),
          1,
          0.7 + surge * 2,
        ],
        b: [Math.max(0.02, fill), 1.42],
        c0: "#ffc9c4",
        c1: "#c40a22",
        c2: "#2c0007",
        alpha: Math.min(1, fill * 2.5),
      });
      fx.parts(boil);
      fx.parts(mist);
      blades.forEach((b) => drawBlade(b, t, b.at, out, pulse(t, HIT, 300) * 1.6));
      if (up > -80) second.forEach((b) => drawBlade(b, t, upAt - 420 + b.at, out, pulse(t, upAt, 300) * 1.8));
      clash(t);
      fx.parts(splash);
      fx.shake(HIT, 11, 190);
      const show = seg(t, HIT, HIT + 260, ease.outBack),
        fade = 1 - seg(t, out - 80, out + 260);
      if (t > HIT && up < 90)
        fx.text(x2, {
          x: pot.x,
          y: pot.y - 2 * u,
          scale: lerp(2.5, 1, show),
          a: [1, 0, seg(t, HIT + 200, HIT + 1000), 1 + pulse(t, HIT, 200) * 2],
          c0: "#fffaf4",
          c1: "#ffb0a4",
          c2: "#ff1530",
          c: [0.95],
          alpha: Math.min(1, show * 1.4) * fade * (1 - seg(up, 0, 90)),
        });
      if (up > 0) {
        fx.quad("flash", {
          x: pot.x,
          y: pot.y,
          w: 620 * u,
          h: 620 * u,
          a: [1, 1, 1, 0.4],
          c0: "#fff",
          c1: "#ff3fb0",
          alpha: pulse(t, upAt, 130),
        });
        const k = seg(up, 0, 640, ease.out3);
        if (k < 1)
          fx.quad("ring", {
            x: pot.x,
            y: pot.y,
            w: 900 * u,
            h: 620 * u,
            a: [0.1 + k * 0.82, 0.1, 0.05, 1.3],
            b: [0, 1],
            c0: "#fff",
            c1: "#ff2d8a",
            alpha: 1 - k,
          });
        fx.text(x4, {
          x: pot.x,
          y: pot.y - 2 * u,
          scale: lerp(2.2, 1, seg(up, 0, 280, ease.outBack)),
          a: [1, 0, seg(up, 200, 1000), 1.2 + pulse(t, upAt, 260) * 2.4],
          c0: "#fffaf4",
          c1: "#ff9fb8",
          c2: "#ff0f5a",
          c: [0.95],
          alpha: fade,
        });
        fx.shake(upAt, 15, 220);
      }
      fx.jolt(fx.el("pot"), HIT, { power: 7, ms: 200, scale: 0.16, bright: 0.9 });
    };
  };

  // 绝境 — a heartbeat runs along the player's own panel, fails, then the panel
  // catches fire: a win this hand pays three times.
  S.DESPERATION = (fx) => {
    const p = fx.box(fx.side),
      panel = mine(fx, "Panel"),
      u = fx.u,
      FLAT = 1000,
      IGNITE = 1420,
      up = fx.side === "self" ? -1 : 1;
    fx.hitstop(IGNITE, 90);
    fx.resultAt = IGNITE + 40;
    const dim = hush(fx, 0.62, p, { radius: 200, soft: 420, color: "#080004" });
    const x3 = fx.label("×3", { size: 104, font: "digit" }),
      tx = p.x,
      ty = up < 0 ? p.t - 74 * u : p.b + 78 * u;
    const pop = hit(fx, tx, ty, IGNITE + 60, { size: 300, color: "#ff5a2a", hot: "#fff3cf", sparks: 46, gravity: 500 });
    const embers = fx.burst({
      n: 110,
      x: p.x,
      y: p.y,
      from: { w: p.w * 0.96, h: p.h * 0.7 },
      at: [IGNITE, 2650],
      angle: [-1.95, -1.2],
      speed: [90, 420],
      gravity: -120,
      drag: 1.1,
      life: [500, 1300],
      size: [1.3, 3.4],
      color: ["#ffd36a", "#ff7a2a", "#ff3340"],
      glow: 2.2,
      drift: 14,
    });
    const beat = (x) => {
      const g = (c, w, a) => a * Math.exp(-(((x - c) / w) ** 2));
      return (
        g(-0.055, 0.02, 0.16) + g(-0.018, 0.008, -0.2) + g(0, 0.01, 1) + g(0.02, 0.009, -0.36) + g(0.075, 0.026, 0.24)
      );
    };
    const spikes = [
      [0.2, 0.9],
      [0.45, 0.55],
      [0.68, 0.26],
    ];
    return (t) => {
      dim(env(t, 0, 380, 2450, 2980));
      const sweep = seg(t, 120, FLAT + 120),
        flat = seg(t, FLAT, IGNITE),
        pts = [],
        y0 = p.y,
        amp = p.h * 0.62;
      if (t < IGNITE + 160) {
        for (let i = 0; i <= 120; i += 1) {
          const x = i / 120;
          let v = 0;
          spikes.forEach(([c, a]) => {
            v += beat(x - c) * a;
          });
          if (t > IGNITE) v += beat((x - 0.5) * 0.7) * 3.4 * pulse(t, IGNITE, 90);
          pts.push(p.l + x * p.w, y0 - v * amp);
        }
        fx.ribbon("thread", pts, 13 * u, {
          a: [sweep * 1.02, Math.max(0, sweep - 0.75) * (1 - flat), 1.4, 0],
          c0: "#fff",
          c1: "#ff2b4a",
          alpha: 1 - seg(t, IGNITE + 40, IGNITE + 160),
        });
        const h = Math.min(120, Math.floor(sweep * 120));
        fx.quad("glow", {
          x: pts[h * 2],
          y: pts[h * 2 + 1],
          w: 90 * u,
          h: 90 * u,
          a: [5, 1.7, 0],
          c0: "#fff",
          c1: "#ff2b4a",
          alpha: 1 - flat,
        });
      }
      [
        [330, 0.018],
        [585, 0.012],
        [815, 0.006],
      ].forEach(([at, k]) => {
        fx.jolt(fx.el(fx.side), at, { power: 1.4, ms: 110, scale: k * 1.4, bright: k * 16 });
        fx.quad("glow", {
          x: p.x,
          y: p.y,
          w: p.w * 1.5,
          h: p.h * 3.4,
          a: [2.4, 0.75, 0],
          c0: "#ff2b4a",
          c1: "#5e0014",
          alpha: pulse(t, at, 130) * k * 60,
        });
      });
      if (t > IGNITE) {
        const f = seg(t, IGNITE, IGNITE + 240, ease.out3) * (1 - seg(t, 2400, 2960, ease.in2)),
          hgt = 190 * u * (0.8 + pulse(t, IGNITE, 260) * 0.7),
          base = up < 0 ? p.t + 16 * u : p.b + 8 * u;
        fx.quad("glow", {
          x: p.x,
          y: p.y,
          w: p.w * 1.7,
          h: p.h * 4.4,
          a: [2.6, 0.6, 0],
          c0: "#ff7a2a",
          c1: "#7a1208",
          alpha: f,
        });
        fx.quad("fire", {
          x: p.x,
          y: base - hgt / 2,
          w: p.w * 1.05,
          h: hgt,
          a: [0.98 * f, 0.62, 120 * u, 1],
          b: [0.08, 0.1, 0.12, 0.2],
          c0: "#ffd98a",
          c1: "#ff6a1a",
          c2: "#a30f1c",
          alpha: Math.min(1, f * 2),
        });
        fx.quad("fire", {
          x: p.x,
          y: p.b - p.h * 0.36,
          w: p.w * 1.02,
          h: p.h * 0.8,
          a: [0.5 * f, 0.5, 90 * u, 1],
          b: [0.05, 0, 0],
          c0: "#ffb45a",
          c1: "#ff5a1f",
          c2: "#8a0d18",
          alpha: Math.min(1, f * 2) * 0.7,
        });
        fx.parts(embers);
        pop(t);
        fx.jolt(fx.el(fx.side), IGNITE, { power: 8, ms: 190, scale: 0.035, bright: 0.9 });
        const s = seg(t, IGNITE + 40, IGNITE + 340, ease.outBack);
        fx.text(x3, {
          x: tx,
          y: ty - 4 * u,
          scale: lerp(2.6, 1, s),
          a: [1, seg(t, 2480, 2960) * 0.95, seg(t, IGNITE + 280, IGNITE + 1080), 1.15 + pulse(t, IGNITE + 60, 240) * 2],
          c0: "#fffbe8",
          c1: "#ffd060",
          c2: "#ff3a1a",
          c: [1, 0.62],
          alpha: Math.min(1, s * 1.6),
        });
      }
    };
  };

  // 防守 — plates of light lock together over the player's own seat, then turn
  // three incoming strikes into half of what they were.
  S.DEFENSE = (fx) => {
    const p = fx.box(fx.side),
      u = fx.u,
      w = p.w + 54 * u,
      h = p.h + 62 * u,
      dir = fx.side === "self" ? 1 : -1;
    const strikes = [
      [-0.27, 1330],
      [0.24, 1540],
      [-0.02, 1760],
    ].map(([k, at], i) => ({ at, x: p.x + k * w, y: p.y - dir * h * 0.42, i }));
    fx.resultAt = 1330;
    const enter = cast(fx, p, { color: "#4cc3ff", width: 8 }),
      dim = hush(fx, 0.42, p, { radius: 220, soft: 400 });
    const hits = strikes.map((s) => ({
      ...s,
      draw: hit(fx, s.x, s.y, s.at, {
        size: 150,
        color: "#52c8ff",
        hot: "#f1fcff",
        sparks: 24,
        angle: dir > 0 ? [-2.9, -0.24] : [0.24, 2.9],
        speed: [220, 780],
        gravity: 500,
        ring: 0.7,
      }),
    }));
    return (t) => {
      dim(env(t, 60, 420, 1950, 2480));
      enter(t);
      strikes.forEach((s) => {
        const k = seg(t, s.at - 300, s.at, ease.in2),
          a = lerp(-0.5, 0.5, s.i / 2),
          sx = s.x + Math.sin(a) * 520 * u,
          sy = s.y - dir * 420 * u;
        if (k > 0 && t < s.at)
          streak(
            fx,
            lerp(sx, s.x, Math.max(0, k - 0.55)),
            lerp(sy, s.y, Math.max(0, k - 0.55)),
            lerp(sx, s.x, k),
            lerp(sy, s.y, k),
            15 * u,
            { color: "#ff2f48" },
          );
        // What gets through is half as strong and turned aside.
        const o = seg(t, s.at, s.at + 420, ease.out3);
        if (o > 0 && o < 1)
          [-1, 1].forEach((d) => {
            const ax = s.x + d * o * 230 * u,
              ay = s.y - dir * o * 90 * u;
            fx.line("smear", s.x + d * o * 120 * u, s.y - dir * o * 40 * u, ax, ay, 4.5 * u, {
              a: [1.4],
              c0: "#ffd6da",
              c1: "#ff5a6a",
              alpha: 1 - o,
            });
          });
      });
      const last = strikes.filter((s) => t >= s.at).pop(),
        age = last ? clamp((t - last.at) / 520) : 0;
      fx.quad("hex", {
        x: p.x,
        y: p.y,
        w,
        h,
        a: [(fx.mobile ? 22 : 27) * u, seg(t, 260, 1080, ease.out2), 0.2, 0.55],
        b: last ? [last.x - p.x, last.y - p.y, age, last ? 1.5 : 0] : [0, 0, 1, 0],
        c: [24 * u, seg(t, 1980, 2460)],
        c0: "#ecfbff",
        c1: "#2f9dff",
        alpha: 1,
      });
      hits.forEach((s) => s.draw(t));
      strikes.forEach((s) => fx.jolt(fx.el(fx.side), s.at, { power: 2.4, ms: 90, bright: 0.25 }));
      const seal = pulse(t, 1080, 160);
      fx.quad("glow", {
        x: p.x,
        y: p.y,
        w: w * 1.3,
        h: h * 1.7,
        a: [2.2, 0.5, 0],
        c0: "#9fe4ff",
        c1: "#1b5fff",
        alpha: seal + env(t, 1900, 2100, 2200, 2480) * 0.5,
      });
    };
  };

  // ==== CARDS: hands that move cards ============================================

  // 千术 — the chosen card is palmed, hidden among false copies, and trades places
  // with its target. Only faces this viewer already knows are ever drawn.
  S.CHEAT = (fx) => {
    const d = fx.data,
      u = fx.u,
      GO = 880,
      CROSS = 1190,
      LAND = 1500,
      FLIP = 1760;
    const ownBox = fx.box(`${fx.side}Card:${d.ownIndex || 0}`),
      zone = d.zone || "future";
    const inDeck = zone === "deck_random",
      foeCard = zone === "opponent",
      onBoard = zone === "community";
    const slot = foeCard
      ? fx.box(`${fx.foe}Card:${d.index || 0}`)
      : inDeck
        ? fx.box("deck")
        : fx.box(`board:${d.index || 0}`);
    const target = inDeck ? { ...slot, w: ownBox.w, h: ownBox.h } : slot;
    fx.resultAt = fx.failed ? 1500 : FLIP + 80;
    if (!fx.failed) fx.hitstop(CROSS, 60);
    else fx.hitstop(1330, 90);
    const mid = { x: (ownBox.x + target.x) / 2, y: (ownBox.y + target.y) / 2 },
      gap = Math.hypot(target.x - ownBox.x, target.y - ownBox.y),
      bow = clamp(gap * 0.34, 60 * u, 190 * u);
    const nx = -(target.y - ownBox.y) / (gap || 1),
      ny = (target.x - ownBox.x) / (gap || 1);
    const path = (from, to, k, side) => {
      const m = 1 - k,
        cx = (from.x + to.x) / 2 + nx * bow * side,
        cy = (from.y + to.y) / 2 + ny * bow * side;
      return [m * m * from.x + 2 * m * k * cx + k * k * to.x, m * m * from.y + 2 * m * k * cy + k * k * to.y];
    };
    const dim = hush(fx, 0.5, mid, { radius: 260 * (fx.mobile ? 0.7 : 1), soft: 420 });
    const spark = hit(fx, mid.x, mid.y, CROSS, {
      size: 210,
      color: "#ff47c8",
      hot: "#e9ffff",
      sparks: 30,
      speed: [140, 560],
    });
    const smoke = fx.burst({
      n: 22,
      x: mid.x,
      y: mid.y,
      at: [CROSS, CROSS + 80],
      speed: [30, 210],
      life: [600, 1150],
      size: [22, 44],
      end: 1.9,
      shape: "smoke",
      color: ["#5b2f8f", "#1f5f86"],
      solid: 0.45,
      glow: 0.9,
      spin: 1.2,
      fade: [0.08, 0.25],
    });
    const landA = hit(fx, target.x, target.y, LAND, {
        size: 130,
        color: "#33e8ff",
        sparks: 14,
        speed: [80, 300],
        flash: 0.5,
        ring: 0.7,
      }),
      landB = hit(fx, ownBox.x, ownBox.y, LAND, {
        size: 130,
        color: "#ff47c8",
        sparks: 14,
        speed: [80, 300],
        flash: 0.5,
        ring: 0.7,
      });
    const wall = fx.failed
      ? hit(fx, target.x, target.y, 1330, {
          size: 210,
          color: "#8fa0b8",
          hot: "#f3f7ff",
          sparks: 26,
          speed: [160, 520],
        })
      : null;
    const trail = (from, to, k, side, c0, c1) => {
      if (k <= 0.02 || k >= 1) return;
      const pts = [];
      for (let i = 0; i <= 16; i += 1) pts.push(...path(from, to, lerp(Math.max(0, k - 0.45), k, i / 16), side));
      fx.ribbon("smear", pts, ownBox.w * 0.46, { a: [1.15], c0, c1 });
    };
    return (t) => {
      const before = d.before || null,
        after = d.after ? d.after() : null,
        boardWas = d.boardBefore || null,
        boardNow = d.boardAfter ? d.boardAfter() : null;
      dim(env(t, 0, 360, 1900, 2500));
      const own = fx.el(`${fx.side}Card:${d.ownIndex || 0}`),
        there = foeCard ? fx.el(`${fx.foe}Card:${d.index || 0}`) : onBoard ? fx.el(`board:${d.index || 0}`) : null;
      const revealed = seg(t, FLIP, FLIP + 330, ease.io2),
        closing = seg(t, 160, 520, ease.io2);
      // The real cards are back under the stand-ins before those fade.
      if (t < (fx.failed ? 2300 : FLIP + 420)) {
        fx.hide(own);
        if (there && !fx.failed) fx.hide(there);
      }
      if (inDeck) {
        const a = env(t, 250, 520, 1900, 2300);
        for (let i = 5; i >= 0; i -= 1)
          fx.card({
            ...cardAt(target),
            x: target.x + i * 1.6 * u,
            y: target.y - i * 1.8 * u,
            alpha: a,
            bright: 0.72 + i * 0.05,
          });
      }
      if (zone === "future" || zone === "next")
        fx.quad("glow", {
          x: target.x,
          y: target.y,
          w: target.w * 2.6,
          h: target.h * 2.2,
          a: [3, 0.8, 0],
          c0: "#33e8ff",
          c1: "#7a2fd0",
          alpha: env(t, 380, 700, 1700, 2200),
        });
      // Three-card shuffle above the hand: two of these are lies.
      const fan = env(t, 380, 620, 800, GO + 60),
        turn = seg(t, 430, GO, ease.io2) * TAU;
      if (fan > 0.01)
        [1, 2].forEach((i) => {
          const a = turn * (i === 1 ? 1 : -1) + i * Math.PI,
            ox = Math.cos(a) * 62 * u * fan,
            oy = -34 * u * fan + Math.sin(a) * 15 * u * fan;
          fx.card({
            ...cardAt(ownBox),
            x: ownBox.x + ox,
            y: ownBox.y + oy,
            rz: Math.cos(a) * 0.22,
            ghost: 0.85 * fan,
            c0: i === 1 ? "#33e8ff" : "#ff47c8",
          });
        });
      const lift = seg(t, 40, 420, ease.out3),
        goes = fx.failed ? 0 : seg(t, GO, LAND, ease.io3),
        lob = Math.sin(clamp(goes) * Math.PI);
      if (fx.failed) {
        const out = seg(t, GO, 1330, ease.in3),
          back = seg(t, 1330, 1900, ease.out3),
          k = out * (1 - back),
          p = path(ownBox, target, k * 0.86, 1),
          flip = 1 - seg(t, 1900, 2250, ease.io2);
        trail(ownBox, target, out < 1 ? out * 0.86 : 0, 1, "#ffffff", "#33e8ff");
        const fly = 1 + 0.45 * Math.sin(clamp(k) * Math.PI);
        fx.card({
          x: p[0],
          y: p[1] - lift * 14 * u * flip,
          w: ownBox.w * fly,
          h: ownBox.h * fly,
          face: before ? before[d.ownIndex || 0] : null,
          ry: (before ? closing * flip : 1) * Math.PI,
          rz: Math.sin(back * 9) * (1 - back) * 0.7,
          lift: 90 * lift * flip,
          grey: 0.75 * pulse(t, 1330, 700),
          glitch: 26 * pulse(t, 1330, 220),
          alpha: 1 - seg(t, 2300, 2420),
        });
        const r = seg(t, 1330, 1900, ease.out3);
        if (r > 0 && r < 1)
          for (let i = 0; i < 3; i += 1)
            fx.quad("ring", {
              x: target.x,
              y: target.y,
              w: 300 * u,
              h: 340 * u,
              a: [clamp(r * 0.9 - i * 0.14, 0.02), 0.05, 0.02, 0.8],
              b: [0, 1],
              c0: "#fff",
              c1: "#8fa0b8",
              alpha: 1 - r,
            });
        wall(t);
        fx.jolt(there || null, 1330, { power: 3, ms: 130 });
        return;
      }
      trail(ownBox, target, goes, 1, "#e9ffff", "#33e8ff");
      trail(target, ownBox, goes, -1, "#ffe9fb", "#ff47c8");
      const a = path(ownBox, target, goes, 1),
        b = path(target, ownBox, goes, -1),
        up = lift * (1 - seg(t, LAND - 60, LAND));
      const mineOut =
        1 -
        seg(
          t,
          inDeck || zone === "future" || zone === "next" ? LAND + 60 : FLIP + 420,
          inDeck || zone === "future" || zone === "next" ? LAND + 420 : FLIP + 540,
        );
      const boardFace = onBoard && boardNow ? boardNow[d.index || 0] : null,
        old = before ? before[d.ownIndex || 0] : null;
      const big = 1 + 0.5 * lob,
        sizeA = lerp(1, target.w / ownBox.w, goes) * big,
        sizeB = lerp(target.w / ownBox.w, 1, goes) * big;
      // The card that left: closed in flight; on the board it opens for everyone.
      fx.card({
        x: a[0],
        y: a[1] - up * 16 * u,
        w: ownBox.w * sizeA,
        h: ownBox.h * sizeA,
        face: revealed > 0.5 && boardFace ? boardFace : old,
        ry:
          (old || boardFace ? (goes < 1 || !boardFace ? (old ? closing : 1) : 1 - revealed) : 1) * Math.PI +
          lob * TAU * 0.5 * 2,
        rz: lob * 0.5,
        lift: 130 * lob + 60 * up,
        bright: 1 + lob * 0.15,
        alpha: mineOut,
        edge: 0.9 * env(t, FLIP + 160, FLIP + 330, FLIP + 420, FLIP + 520),
        c0: "#33e8ff",
      });
      const shine = env(t, FLIP + 120, FLIP + 320, FLIP + 460, fx.duration - 120);
      if (onBoard) halo(fx, target, { color: "#33d6ff", power: shine * 1.1 });
      halo(fx, ownBox, { color: "#ff5fd0", power: shine * 1.2 });
      const arrive = seg(t, 640, GO, ease.out3);
      // A card on the table waits in its place until it is taken; a future one appears first.
      if (arrive <= 0 && !onBoard && !foeCard) return;
      const opened = onBoard && boardWas ? boardWas[d.index || 0] : null,
        got = after ? after[d.ownIndex || 0] : null,
        turnTo = fx.side === "self" && got ? 1 - revealed : 1;
      const rise = onBoard || foeCard ? 1 : arrive;
      fx.card({
        x: b[0],
        y: b[1] - arrive * 16 * u * (1 - goes),
        w: ownBox.w * sizeB,
        h: ownBox.h * sizeB,
        face: goes < 1 && opened ? opened : got,
        ry: (goes < 1 && opened ? seg(t, 640, GO + 120, ease.io2) : turnTo) * Math.PI - lob * TAU,
        rz: -lob * 0.5,
        lift: 130 * lob,
        alpha: rise * (1 - seg(t, FLIP + 430, FLIP + 540)),
        sheen: seg(t, FLIP + 260, FLIP + 900),
        c0: "#ff8be0",
      });
      spark(t);
      fx.parts(smoke);
      landA(t);
      landB(t);
    };
  };

  // ==== SENSES: breath, instinct, sight, traps ==================================

  // 深呼吸 — the table's loose light is drawn in, held, and let go. What was
  // held settles into the energy meter; the refund drops back out of it later.
  S.DEEP_BREATH = (fx) => {
    const u = fx.u,
      meter = restMeter(fx),
      p = mine(fx, "Panel"),
      teal = "#6ff0d8",
      blue = "#8fd0ff";
    if (fx.variant === "refund") {
      const n = Math.max(1, Math.min(4, Number(fx.data.amount) || 2)),
        top = meter.y - 190 * u,
        land = 760;
      fx.resultAt = land;
      const plus = fx.label("+" + (Number(fx.data.amount) || 2), { size: 58, font: "digit" });
      const drops = Array.from({ length: n }, (_, i) => ({ at: i * 130, x: meter.x + (i - (n - 1) / 2) * 26 * u }));
      const splash = hit(fx, meter.x, meter.y, land, {
        size: 150,
        color: teal,
        sparks: 26,
        speed: [80, 320],
        angle: [-2.8, -0.34],
        gravity: 620,
      });
      const rise = fx.burst({
        n: 34,
        x: meter.x,
        y: meter.y,
        from: { w: meter.w * 0.8, h: 10 },
        at: [land, 1500],
        angle: [-1.9, -1.2],
        speed: [30, 120],
        gravity: -30,
        life: [500, 1100],
        size: [2, 4.5],
        color: [teal, blue, "#fff"],
        glow: 1.7,
        drift: 10,
      });
      return (t) => {
        drops.forEach((d) => {
          const k = seg(t, 120 + d.at, land - 60 + d.at * 0.6, ease.in2);
          if (k <= 0 || k >= 1) return;
          const y = lerp(top, meter.y, k),
            s = 26 * u * (0.7 + seg(t, 0, 300) * 0.3);
          fx.line("smear", d.x, y - 70 * u * k, d.x, y, 7 * u, { a: [1.3], c0: "#fff", c1: teal });
          fx.quad("glow", {
            x: d.x,
            y,
            w: s * 4,
            h: s * 4,
            a: [4.5, 1.8, 0.1],
            c0: "#fff",
            c1: teal,
            alpha: seg(t, 100 + d.at, 220 + d.at),
          });
        });
        splash(t);
        fx.parts(rise);
        const g = env(t, land, land + 120, 1300, 1850);
        fx.quad("glow", {
          x: meter.x,
          y: meter.y,
          w: meter.w * 2 + 60,
          h: meter.h * 3 + 60,
          a: [2.6, 0.9, 0],
          c0: "#fff",
          c1: teal,
          alpha: g,
        });
        fx.jolt(fx.el(fx.side + "Energy"), land, { power: 3, ms: 150, scale: 0.12, bright: 1.1 });
        const s = seg(t, land, land + 260, ease.outBack);
        fx.text(plus, {
          x: meter.x,
          y: meter.y - lerp(10, 62, seg(t, land, 1700, ease.out3)) * u,
          scale: lerp(0.4, 1, s),
          a: [1, 0, seg(t, land + 100, land + 800), 1.1],
          c0: "#fff",
          c1: teal,
          c2: "#0fc7a8",
          c: [0.9],
          alpha: s * (1 - seg(t, 1500, 1860)),
        });
      };
    }
    const c = { x: p.x, y: fx.side === "self" ? p.t - 58 * u : p.b + 62 * u },
      HOLD = 1180,
      OUT = 1440,
      SINK = 2020;
    fx.resultAt = OUT;
    const dim = hush(fx, 0.5, c, { radius: 120, soft: 560, color: "#01060a" });
    const reach = Math.max(fx.w, fx.h) * 0.62;
    const motes = fx.stream({
      n: 190,
      from: () => {
        const a = fx.rand(TAU),
          r = fx.rand(0.45, 1) * reach;
        return [c.x + Math.cos(a) * r, c.y + Math.sin(a) * r * 0.72 - 60 * u, fx.rand(0, HOLD - 460)];
      },
      to: { x: c.x, y: c.y },
      bend: [0.16, 0.42],
      oneSide: true,
      ease: 2.6,
      life: [430, 820],
      size: [1.8, 4.6],
      end: 0.3,
      color: [teal, blue, "#a99bff", "#dffcff"],
      glow: 1.5,
      stretch: 26,
      shape: "spark",
      fade: [0.3, 0.97],
    });
    const breath = fx.burst({
      n: 30,
      x: c.x,
      y: c.y,
      at: [OUT, OUT + 420],
      angle: fx.side === "self" ? [-2.9, -0.24] : [0.24, 2.9],
      speed: [120, 620],
      drag: 1.9,
      life: [520, 900],
      size: [34, 60],
      end: 2.4,
      shape: "smoke",
      color: [teal, "#5fb8d8"],
      solid: 0.02,
      glow: 0.2,
      spin: 0.7,
      fade: [0.2, 0.25],
    });
    const drift = fx.burst({
      n: 70,
      x: c.x,
      y: c.y,
      at: [OUT, OUT + 300],
      speed: [40, 420],
      drag: 2.1,
      life: [600, 1150],
      size: [1.4, 3.6],
      color: ["#fff", teal, blue],
      glow: 1.8,
      drift: 18,
    });
    const streaks = Array.from({ length: 7 }, (_, i) => {
      const a = (i / 7) * TAU + fx.rand(-0.25, 0.25);
      return { a, r: reach * fx.rand(0.55, 0.9), at: fx.rand(40, 420), k: fx.rand(0.24, 0.42) };
    });
    const fall = comet(fx, c, meter, { bend: 0.16, color: teal, width: 8 });
    return (t) => {
      const inhale = seg(t, 60, HOLD, ease.in2),
        hold = env(t, HOLD - 140, HOLD, OUT - 40, OUT + 60),
        out = seg(t, OUT, OUT + 760, ease.out3);
      dim(env(t, 40, HOLD - 100, OUT, 2380));
      streaks.forEach((s) => {
        const k = seg(t, s.at, HOLD - 60, ease.in3),
          tail = seg(t, s.at + 260, HOLD, ease.in2);
        if (k <= 0 || tail >= 1) return;
        const x = c.x + Math.cos(s.a) * s.r,
          y = c.y + Math.sin(s.a) * s.r * 0.7,
          pts = fx.curve(x, y, (x + c.x) / 2 - (c.y - y) * s.k, (y + c.y) / 2 + (c.x - x) * s.k, c.x, c.y, 30);
        fx.ribbon("thread", pts, 15 * u, { a: [k * 1.02, tail, 1, 0], c0: "#fff", c1: teal, alpha: 0.5 });
      });
      fx.parts(motes);
      const size =
        lerp(10, 74, inhale) * u * (1 - hold * 0.5) * (1 - out) +
        (t > OUT ? 12 * u * (1 - seg(t, SINK - 60, SINK)) : 0);
      fx.quad("glow", {
        x: c.x,
        y: c.y,
        w: size * 7,
        h: size * 7,
        a: [4.4, 1.2 + hold * 1.8, 0.12],
        c0: "#fff",
        c1: teal,
        alpha: Math.min(1, inhale * 3),
      });
      if (hold > 0.01)
        fx.quad("ring", {
          x: c.x,
          y: c.y,
          w: 260 * u,
          h: 260 * u,
          a: [lerp(0.86, 0.16, seg(t, HOLD - 140, OUT, ease.io2)), 0.05, 0.02, 1.2],
          b: [0, 1],
          c0: "#fff",
          c1: blue,
          alpha: hold,
        });
      if (t > OUT) {
        for (let i = 0; i < 2; i += 1) {
          const k = seg(t, OUT + i * 150, OUT + 880 + i * 150, ease.out3);
          if (k > 0 && k < 1)
            fx.quad("ring", {
              x: c.x,
              y: c.y,
              w: 1150 * u,
              h: 780 * u,
              a: [0.06 + k * 0.88, 0.17, 0.03, 0.62 - i * 0.2],
              b: [0, 1],
              c0: "#eafffa",
              c1: teal,
              alpha: (1 - k) ** 1.4,
            });
        }
        fx.parts(breath);
        fx.parts(drift);
      }
      fall(seg(t, SINK - 340, SINK, ease.in2) * 1.35);
      fx.quad("glow", {
        x: meter.x,
        y: meter.y,
        w: meter.w * 1.8 + 50,
        h: meter.h * 2.6 + 50,
        a: [2.6, 1, 0],
        c0: "#fff",
        c1: teal,
        alpha: pulse(t, SINK, 210),
      });
      fx.jolt(fx.el(fx.side + "Energy"), SINK, { power: 2, ms: 140, scale: 0.08, bright: 0.9 });
      // The whole seat breathes with it.
      const lung = Math.sin(clamp(inhale) * Math.PI * 0.5) * (1 - seg(t, OUT, OUT + 420, ease.io2));
      if (t < OUT + 420) fx.pose(fx.el(fx.side), { scale: (1 - 0.014 * lung).toFixed(4) });
    };
  };

  // 感知 — an echo goes out from the player's own cards, crosses the board and
  // comes back changed. The answer is the sentence on the plate, true or not.
  S.PERCEPTION = (fx) => {
    const u = fx.u,
      own = mine(fx, "Cards"),
      foe = theirs(fx, "Cards"),
      board = fx.box("community"),
      PING = 260,
      TOUCH = 1230,
      BACK = 1980;
    const d1 = Math.hypot(foe.x - own.x, foe.y - own.y),
      v = d1 / (TOUCH - PING),
      reach = d1 * 1.5;
    fx.resultAt = BACK;
    const dim = hush(
      fx,
      0.4,
      { x: (own.x + foe.x) / 2, y: (own.y + foe.y) / 2 },
      { radius: 260, soft: 520, color: "#010508" },
    );
    const slots = Array.from({ length: 5 }, (_, i) => ({ box: fx.box("board:" + i), node: "board:" + i })).filter(
      (s) => !s.box.missing,
    );
    const echo = fx.stream({
      n: 46,
      from: { x: foe.x, y: foe.y, w: foe.w, h: foe.h * 0.6 },
      to: { x: own.x, y: own.y - own.h * 0.5, w: 30, h: 10 },
      at: [TOUCH + 40, BACK - 420],
      life: [380, 560],
      bend: [0.08, 0.3],
      size: [1.6, 3.6],
      shape: "spark",
      stretch: 26,
      color: ["#fff", "#c79bff", "#7d6bff"],
      glow: 2,
      ease: 1.7,
    });
    const known = hit(fx, own.x, own.y - own.h * 0.5, BACK, {
      size: 170,
      color: "#b48bff",
      sparks: 20,
      speed: [60, 260],
      flash: 0.5,
      ring: 0.7,
    });
    return (t) => {
      dim(env(t, 0, 420, 2500, 3180));
      const breath = env(t, 60, PING, PING + 60, PING + 500);
      fx.quad("glow", {
        x: own.x,
        y: own.y,
        w: own.w * 2.4,
        h: own.h * 2.4,
        a: [3, 0.8, 0],
        c0: "#eafff9",
        c1: "#2fe0c4",
        alpha: breath,
      });
      const wave = (t0, x, y, c0, c1, amp, dir) => {
        const ph = (t - t0) * v;
        if (ph > 0 && ph < reach * 1.35)
          fx.full("sonar", {
            a: [ph, 88 * u, reach, amp],
            b: [x, y, dir],
            c0,
            c1,
            alpha: 1 - seg(ph, reach * 0.95, reach * 1.35),
          });
      };
      wave(PING, own.x, own.y - 20 * u, "#eafff9", "#22d3bb", 0.82, 1);
      wave(TOUCH, foe.x, foe.y, "#f3e9ff", "#8a5cff", 0.62, 1);
      // Each card answers as the front passes it.
      slots.forEach((s) => {
        const at = PING + Math.hypot(s.box.x - own.x, s.box.y - own.y) / v;
        fx.quad("glow", {
          x: s.box.x,
          y: s.box.y,
          w: s.box.w * 2.6,
          h: s.box.h * 2.2,
          a: [3.2, 0.75, 0],
          c0: "#fff",
          c1: "#2fe0c4",
          alpha: pulse(t, at, 170),
        });
        if (t >= at) fx.jolt(fx.el(s.node), at, { power: 1.6, ms: 150, scale: 0.05 });
      });
      const lit = env(t, TOUCH - 60, TOUCH + 120, TOUCH + 520, BACK);
      fx.quad("glow", {
        x: foe.x,
        y: foe.y,
        w: foe.w * 2.1,
        h: foe.h * 2.5,
        a: [2.8, 0.9, 0],
        c0: "#e9dcff",
        c1: "#7a4dff",
        alpha: lit,
      });
      if (t > TOUCH)
        [0, 1].forEach((i) => fx.jolt(fx.el(`${fx.foe}Card:${i}`), TOUCH + i * 60, { power: 4, ms: 240, bright: 0.8 }));
      fx.parts(echo);
      known(t);
      if (board.missing) return;
      const after = pulse(t, BACK + 60, 480);
      fx.quad("bar", {
        x: board.x,
        y: (board.b + fx.box(fx.side).t) / 2,
        w: board.w * 1.8,
        h: 90 * u,
        a: [1.1, 2, 1.7, 0.6],
        c0: "#fff",
        c1: "#a27bff",
        alpha: after,
      });
    };
  };

  // A holographic card thrown up by a projector: blocks arrive, then the face sharpens.
  function hologram(fx, from, at, code, { x, y, scale = 1.75, color = "#35dcff", out = 3050, fail = false }) {
    const card = fx.box("board:0").missing ? { w: 58 * fx.u, h: 83 * fx.u } : fx.box("board:0"),
      w = card.w * scale,
      h = card.h * scale;
    const dust = fx.stream({
      n: 60,
      from: { x: from.x, y: from.y, w: from.w * 0.8, h: from.h * 0.5 },
      to: () => [x + fx.rand(-0.5, 0.5) * w, y + fx.rand(-0.5, 0.5) * h],
      at: [at - 140, at + 460],
      life: [260, 460],
      bend: [0, 0.1],
      size: [1.2, 2.8],
      end: 1,
      shape: "pixel",
      color: ["#fff", color],
      glow: 1.6,
    });
    return (t) => {
      const on = seg(t, at, at + 620),
        k = fail ? on * (1 - seg(t, at + 900, at + 1220)) : on,
        gone = seg(t, out, out + 260, ease.in2);
      if (t < at - 160) return;
      const lit = env(t, at - 160, at + 140, out - 60, out + 200) * (fail ? 1 - seg(t, at + 900, at + 1240) : 1),
        up = y < from.y ? 1 : -1;
      const ang = Math.atan2(y - from.y, x - from.x),
        len = Math.hypot(x - from.x, y - from.y) + h * 0.4;
      fx.quad("cone", {
        x: from.x + (Math.cos(ang) * len) / 2,
        y: from.y + (Math.sin(ang) * len) / 2,
        w: len,
        h: w * 1.75,
        rot: ang,
        a: [0.95, 0.55, 1, 0.55],
        c0: "#fff",
        c1: color,
        alpha: lit * 0.9,
      });
      fx.parts(dust);
      if (k > 0) {
        const sharp = fail ? 0 : seg(t, at + 520, at + 900, ease.io2),
          flicker = fail ? 0.6 + 0.4 * Math.sin(t * 0.09) * Math.sin(t * 0.031) : 1;
        fx.quad("glow", {
          x,
          y,
          w: w * 2.5,
          h: h * 1.9,
          a: [2.7, 0.42 + sharp * 0.25, 0.25],
          c0: color,
          c1: color,
          alpha: lit,
        });
        fx.card({
          x,
          y,
          w,
          h,
          face: code || null,
          ry: (code ? 0 : 0) + Math.sin(t / 420) * 0.16,
          holo: 1 - sharp * 0.78,
          blocks: k,
          c0: color,
          c1: "#bff4ff",
          bright: 1 + pulse(t, at + 700, 220) * 0.7,
          glitch: fail ? 34 * on : 22 * (1 - sharp) * on,
          sheen: seg(t, at + 800, at + 1500),
          edge: 0.8,
          alpha: flicker * (1 - gone),
          squash: gone * 0.94,
        });
        fx.quad("scan", {
          x,
          y,
          w: w * 1.24,
          h: h * 1.12,
          a: [(t * 0.00115) % 1.15, 0.22, 7 * fx.u, 0.5],
          b: [1],
          c0: "#fff",
          c1: color,
          alpha: lit * (1 - sharp * 0.6),
        });
      }
      void up;
    };
  }

  // 情报 — two scanner passes over the target, then the file is projected in the
  // open space of the table. Only this viewer sees the face, and never which hole card it was.
  S.INTEL_ONE = (fx) => {
    const u = fx.u,
      d = fx.data,
      hole = d.zone !== "future",
      at = hole ? theirs(fx, "Cards") : fx.box("board:" + (d.boardIndex || 0)),
      pot = fx.box("pot");
    const foeTop = theirs(fx, "Panel").y < fx.h / 2,
      cyan = "#35dcff",
      LOCK = 420,
      SHOW = 1300;
    fx.resultAt = fx.failed ? 1900 : SHOW + 620;
    const spot = hole
      ? { x: at.x, y: foeTop ? at.b + (fx.mobile ? 74 : 92) * u : at.t - 92 * u }
      : { x: at.x, y: at.y - at.h * (fx.mobile ? 1.35 : 1.5) };
    const enter = cast(fx, at, { color: cyan, width: 6, ms: 300 }),
      dim = hush(fx, 0.52, { x: at.x, y: (at.y + spot.y) / 2 }, { radius: 130, soft: 420, color: "#01060b" });
    const show = hologram(fx, at, SHOW, fx.failed ? null : d.card || null, {
      x: spot.x,
      y: spot.y,
      out: 2960,
      fail: fx.failed,
      color: fx.failed ? "#7d93a8" : cyan,
      scale: fx.mobile ? 1.6 : 1.85,
    });
    const pad = 14 * u,
      frame = { l: at.l - pad, r: at.r + pad, t: at.t - pad, b: at.b + pad };
    const noise = fx.failed
      ? fx.burst({
          n: 60,
          x: spot.x,
          y: spot.y,
          from: { w: 120 * u, h: 150 * u },
          at: [SHOW + 700, SHOW + 1200],
          speed: [10, 140],
          life: [200, 460],
          size: [2, 5],
          shape: "pixel",
          color: ["#c9d6e2", "#6f8296", "#fff"],
          glow: 1.1,
        })
      : null;
    return (t) => {
      dim(env(t, 0, 420, 2800, 3260));
      enter(t);
      const on = env(t, 220, LOCK, 2750, 3050),
        grow = lerp(60, 0, seg(t, 220, LOCK, ease.out3)) * u,
        L = 22 * u;
      // Corner brackets close on the target.
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].forEach(([sx, sy]) => {
        const x = (sx < 0 ? frame.l : frame.r) + sx * grow,
          y = (sy < 0 ? frame.t : frame.b) + sy * grow;
        fx.ribbon("laser", [x - sx * L, y, x, y, x, y - sy * L], 9 * u, {
          a: [1, 1, 0.8, 0],
          c0: "#fff",
          c1: fx.failed ? "#8aa0b5" : cyan,
          alpha: on,
        });
      });
      const sweep = t < 860 ? seg(t, LOCK, 860, ease.io2) : 1 - seg(t, 860, SHOW, ease.io2);
      if (t > LOCK - 20 && t < SHOW + 60) {
        fx.quad("scan", {
          x: at.x,
          y: at.y,
          w: at.w + pad * 1.6,
          h: at.h + pad * 1.6,
          a: [sweep, t < 860 ? 0.5 : -0.5, 9 * u, 1.1],
          b: [0],
          c0: "#fff",
          c1: cyan,
        });
        const x = lerp(at.l, at.r, sweep);
        fx.line("laser", x, at.t - 26 * u, x, at.b + 26 * u, 16 * u, { a: [1, 1.5, 1.2, 1], c0: "#fff", c1: cyan });
      }
      if (hole)
        [0, 1].forEach((i) => {
          const c = fx.box(`${fx.foe}Card:${i}`),
            lit = seg(t, LOCK, SHOW),
            g = env(t, LOCK, SHOW, 2700, 3000);
          fx.card({
            x: c.x,
            y: c.y,
            w: c.w,
            h: c.h,
            ry: Math.PI,
            holo: 1,
            ghost: 0.4 * lit,
            c0: cyan,
            c1: "#fff",
            glitch: fx.failed ? 14 : 5,
            alpha: g,
          });
        });
      show(t);
      if (noise) fx.parts(noise);
      if (!fx.failed)
        fx.quad("flash", {
          x: spot.x,
          y: spot.y,
          w: 460 * u,
          h: 460 * u,
          a: [0.6, 0.7, 1, 0.1],
          c0: "#fff",
          c1: cyan,
          alpha: pulse(t, SHOW + 640, 130),
        });
      void pot;
    };
  };

  // 灵视 — an eye opens over the opponent. Their true energy is read off its pupil,
  // with one light on the rim for every skill they have already resolved.
  S.CLAIRVOYANCE = (fx) => {
    const u = fx.u,
      d = fx.data,
      seat = theirs(fx, "Panel"),
      meter = theirs(fx, "Energy"),
      foeTop = seat.y < fx.h / 2,
      W = (fx.mobile ? 400 : 560) * u,
      OPEN = 620,
      READ = 1480;
    const eye = { x: fx.box(fx.foe).x, y: foeTop ? seat.b + W * 0.24 : seat.t - W * 0.24 };
    fx.resultAt = READ;
    const dim = hush(fx, 0.62, eye, { radius: 210, soft: 460, color: "#040109" });
    const count = Math.max(0, Math.min(9, Number(d.events) || 0)),
      known = d.energy != null,
      num = fx.label(known ? String(d.energy) : "?", { size: 74, font: "digit" });
    const motes = fx.spiral({
      n: 80,
      x: eye.x,
      y: eye.y,
      r0: [W * 0.4, W * 0.75],
      r1: [W * 0.08, W * 0.16],
      flat: 0.6,
      turns: [0.3, 0.9],
      at: [200, 1500],
      life: [700, 1200],
      size: [1.4, 3.4],
      color: ["#fff", "#b07bff", "#6fe9ff"],
      glow: 1.9,
      fade: [0.2, 0.8],
    });
    const read = hit(fx, eye.x, eye.y, READ, {
      size: 210,
      color: "#a86bff",
      hot: "#eafcff",
      sparks: 26,
      speed: [120, 480],
      flash: 0.55,
      ring: 0.9,
    });
    const draw = fx.stream({
      n: 40,
      from: { x: meter.x, y: meter.y, w: meter.w, h: meter.h },
      to: { x: eye.x, y: eye.y, w: 20, h: 12 },
      at: [980, READ - 260],
      life: [240, 420],
      bend: [0.05, 0.25],
      size: [1.6, 3.4],
      shape: "spark",
      stretch: 24,
      color: ["#fff", "#6fe9ff"],
      glow: 2,
      ease: 1.7,
    });
    return (t) => {
      dim(env(t, 0, 520, 2700, 3260));
      const slit = seg(t, 160, 420, ease.out3) * 0.07,
        lid =
          Math.max(slit, seg(t, 420, OPEN + 160, ease.outBack)) *
          (1 - seg(t, 2820, 3080, ease.in3)) *
          (1 - 0.92 * env(t, 1010, 1060, 1066, 1140));
      const toMeter = [clamp((meter.x - eye.x) / (W * 0.8), -1, 1), clamp((meter.y - eye.y) / (W * 0.5), -1, 1)];
      const look =
        t < 760
          ? [Math.sin(seg(t, 520, 760) * TAU) * 0.55, 0]
          : [toMeter[0] * env(t, 760, 940, 1360, READ), toMeter[1] * env(t, 760, 940, 1360, READ) * 0.8];
      fx.parts(motes);
      fx.quad("glow", {
        x: eye.x,
        y: eye.y,
        w: W * 1.9,
        h: W * 1.2,
        a: [2.6, 0.55, 0.25],
        c0: "#8a4dff",
        c1: "#2b0f66",
        alpha: clamp(lid * 1.4),
      });
      const beam = env(t, 900, 1060, READ - 80, READ + 120);
      if (beam > 0) {
        const sx = eye.x + look[0] * W * 0.08,
          sy = eye.y + look[1] * W * 0.08,
          a = Math.atan2(meter.y - sy, meter.x - sx),
          len = Math.hypot(meter.x - sx, meter.y - sy) + 30;
        fx.quad("cone", {
          x: sx + (Math.cos(a) * len) / 2,
          y: sy + (Math.sin(a) * len) / 2,
          w: len,
          h: 150 * u,
          rot: a,
          a: [0.8, 1.2, 0.5, 0.6],
          c0: "#fff",
          c1: "#a86bff",
          alpha: beam,
        });
        fx.quad("dial", {
          x: meter.x,
          y: meter.y,
          w: 130 * u,
          h: 130 * u,
          a: [42 * u, seg(t, 960, READ - 60), 24, 0.05],
          b: [3 * u, 1],
          c0: "#fff",
          c1: "#6fe9ff",
          alpha: beam,
        });
      }
      fx.quad("eye", {
        x: eye.x,
        y: eye.y,
        w: W,
        h: W,
        a: [lid, t > READ ? 1.35 : 0.28 + beam * 0.2, look[0], look[1]],
        b: [1.2, 0.5],
        c0: "#7fefff",
        c1: "#8a3dff",
        c2: "#2a1c4d",
        alpha: Math.min(1, lid * 14),
      });
      fx.parts(draw);
      fx.jolt(fx.el(fx.foe + "Energy"), 1080, { power: 3, ms: 160, bright: 0.9 });
      read(t);
      if (t > READ) {
        const s = seg(t, READ, READ + 280, ease.outBack),
          out = 1 - seg(t, 2740, 2900);
        fx.text(num, {
          x: eye.x,
          y: eye.y - 1 * u,
          scale: lerp(2, 1, s),
          a: [1, 0, seg(t, READ + 200, READ + 900), 1.25],
          c0: "#ffffff",
          c1: "#a9f2ff",
          c2: "#3fbfff",
          c: [0.3],
          alpha: Math.min(1, s * 1.5) * out,
        });
        for (let i = 0; i < count; i += 1) {
          const at = READ + 260 + i * 85,
            a = -Math.PI / 2 + (i - (count - 1) / 2) * 0.34,
            x = eye.x + Math.cos(a) * W * 0.3,
            y = eye.y + Math.sin(a) * W * 0.25;
          fx.quad("glow", {
            x,
            y,
            w: 46 * u,
            h: 46 * u,
            a: [5, 1.7 + pulse(t, at, 120) * 2, 0.1],
            c0: "#fff",
            c1: "#ff7be0",
            alpha: seg(t, at, at + 90) * out,
          });
        }
      }
    };
  };

  // 警觉 — danger spikes tear out from the player's own seat, longest toward the
  // opponent, and the screen edge flinches twice. No detail about what was hidden.
  S.ALERT = (fx) => {
    const u = fx.u,
      p = fx.box("self"),
      foe = fx.box("opponent"),
      A = 90,
      B = 330,
      dir = Math.atan2(foe.y - p.y, foe.x - p.x) / TAU;
    fx.resultAt = A;
    const tip = { x: p.x, y: p.t - 8 * u };
    const sparks = fx.burst({
      n: 34,
      x: tip.x,
      y: tip.y,
      from: { w: p.w * 0.6, h: 6 },
      at: [A, B + 80],
      angle: [-2.4, -0.74],
      speed: [200, 640],
      gravity: 500,
      life: [240, 560],
      shape: "spark",
      stretch: 30,
      size: [1.4, 3],
      color: ["#fff", "#ffc14a", "#ff5a2a"],
      glow: 2.2,
    });
    return (t) => {
      [
        [A, 1],
        [B, 1.35],
      ].forEach(([at, k]) => {
        const life = seg(t, at, at + 720, ease.out2);
        if (t < at || life >= 1) return;
        fx.quad("spikes", {
          x: tip.x,
          y: tip.y + 64 * u,
          w: 900 * u * k,
          h: 900 * u * k,
          a: [96 * u, 430 * u * k, 54, 1.5],
          b: [life, dir, 0.21],
          c0: "#fff2c4",
          c1: "#ff7a1a",
          seed: fx.seed + k,
        });
        const e = pulse(t, at, 150);
        [
          [0, fx.h / 2, 150 * u, fx.h * 1.3],
          [fx.w, fx.h / 2, 150 * u, fx.h * 1.3],
        ].forEach(([x, y, w, h]) =>
          fx.quad("glow", { x, y, w, h, a: [2.4, 0.95, 0], c0: "#ff7a2a", c1: "#a3150a", alpha: e * 0.9 }),
        );
        fx.quad("bar", {
          x: p.x,
          y: p.t,
          w: p.w * 1.3,
          h: 70 * u,
          a: [2.2, 3 * u, 1.3, 1],
          c0: "#fff",
          c1: "#ff9a2a",
          alpha: e,
        });
      });
      fx.parts(sparks);
      fx.jolt(fx.el("self"), A, { power: 5, ms: 110, bright: 0.5 });
      if (t > B) fx.jolt(fx.el("self"), B, { power: 8, ms: 130, bright: 0.7 });
      // The opponent's seat keeps a warm edge a moment longer: look there.
      const watch = env(t, B + 40, B + 260, 1150, 1760);
      fx.quad("bar", {
        x: foe.x,
        y: foe.y < p.y ? foe.b : foe.t,
        w: foe.w * 0.9,
        h: 60 * u,
        a: [1.3, 2.4 * u, 1.5, 1],
        c0: "#fff2c4",
        c1: "#ff7a1f",
        alpha: watch * (0.75 + 0.25 * Math.sin(t / 60)),
      });
    };
  };

  // 试探 — a gold dart crosses the table and sticks beside the opponent's cards.
  // If they fold with it in, it pays.
  S.PROBE = (fx) => {
    const u = fx.u,
      from = origin(fx),
      foe = theirs(fx, "Cards"),
      panel = theirs(fx, "Panel"),
      HIT = 720,
      up = foe.y < from.y ? -1 : 1;
    fx.resultAt = HIT;
    const to = { x: foe.r + 30 * u > fx.w - 44 * u ? foe.l - 24 * u : foe.r + 30 * u, y: foe.y + 6 * u },
      ang = Math.atan2(to.y - from.y, to.x - from.x),
      len = 118 * u;
    fx.hitstop(HIT, 60);
    const thud = hit(fx, to.x, to.y, HIT, {
      size: 150,
      color: "#ffc24a",
      hot: "#fffbe6",
      sparks: 30,
      angle: [ang + Math.PI - 0.9, ang + Math.PI + 0.9],
      speed: [160, 620],
      gravity: 520,
    });
    const dim = hush(fx, 0.34, to, { radius: 120, soft: 420 });
    const shimmer = fx.burst({
      n: 20,
      x: to.x,
      y: to.y,
      from: { w: 50 * u, h: 40 * u },
      at: [HIT + 200, 1700],
      speed: [6, 30],
      life: [380, 800],
      size: [3, 7],
      shape: "glint",
      color: ["#fff", "#ffd978"],
      glow: 1.4,
      spin: 1,
    });
    return (t) => {
      dim(env(t, 0, 340, 1500, 2150));
      const aim = env(t, 60, 260, 420, 520);
      fx.line("laser", from.x, from.y, to.x, to.y, 6 * u, {
        a: [seg(t, 60, 330), 0.5, 0.35, 1],
        c0: "#fff3cf",
        c1: "#ffb52e",
        alpha: aim * 0.8,
      });
      const k = seg(t, 430, HIT, ease.in3),
        sway = t > HIT ? Math.sin((t - HIT) / 21) * pulse(t, HIT, 230) * 0.2 : 0,
        gone = seg(t, 1650, 2120, ease.in2);
      const wind = seg(t, 200, 430, ease.out3) * (1 - k),
        tx = lerp(from.x, to.x, k) - Math.cos(ang) * (len * 0.46 + wind * 34 * u),
        ty = lerp(from.y, to.y, k) - Math.sin(ang) * (len * 0.46 + wind * 34 * u);
      if (k > 0.02 && k < 1)
        fx.line("smear", lerp(from.x, tx, 0.35), lerp(from.y, ty, 0.35), tx, ty, 12 * u, {
          a: [2.3],
          c0: "#fffbe6",
          c1: "#ffb52e",
        });
      if (t > 180)
        fx.quad("blade", {
          x: tx + (t > HIT ? -Math.sin(ang) * sway * len * 0.5 : 0),
          y: ty + (t > HIT ? Math.cos(ang) * sway * len * 0.5 : 0),
          w: len,
          h: 24 * u,
          rot: ang + sway,
          a: [0.7 + pulse(t, HIT, 260) * 1.6, seg(t, HIT + 120, HIT + 800), 0],
          c0: "#fffdf0",
          c1: "#e2a93a",
          c2: "#ffb52e",
          alpha: seg(t, 180, 300) * (1 - gone),
        });
      thud(t);
      fx.parts(shimmer);
      if (t > HIT) {
        fx.jolt(fx.el(fx.foe + "Panel"), HIT, { power: 6, ms: 150, bright: 0.35 });
        const r = seg(t, HIT + 60, HIT + 620, ease.out3);
        fx.quad("dial", {
          x: to.x,
          y: to.y,
          w: 150 * u,
          h: 150 * u,
          a: [lerp(16, 42, r) * u, r, 16, 0.12],
          b: [2.4 * u, 1.1],
          c0: "#fffbe6",
          c1: "#ffb52e",
          alpha: (1 - gone) * r,
        });
      }
      void panel;
      void up;
    };
  };

  // ==== LAW: traps, verdicts, voids, vaults =====================================

  // 反制 — armed: tripwires go up in front of the opponent and turn invisible.
  // Sprung: their skill flies into the wire and is cut clean in half.
  S.COUNTER = (fx) => {
    const u = fx.u,
      foe = theirs(fx, "Panel"),
      foeArea = fx.box(fx.foe),
      pot = fx.box("pot"),
      dir = foeArea.y < fx.h / 2 ? 1 : -1,
      red = "#ff2f55";
    const lineY = (dir > 0 ? foeArea.b : foeArea.t) + dir * (fx.mobile ? 58 : 84) * u,
      cx = foeArea.x,
      half = Math.min(foeArea.w * 0.52, 430 * u);
    // Emitters left and right, crossing beams between them.
    const wires = [
      [-1, -0.9, 1, 0.5],
      [-1, 0.75, 1, -0.7],
      [-1, 0.1, 1, 0.95],
      [-1, -0.35, 1, -0.95],
      [-0.72, 1.05, 0.62, -1.1],
      [0.78, 1.05, -0.55, -1.1],
    ].map(([x0, y0, x1, y1], i) => ({
      x0: cx + x0 * half,
      y0: lineY + y0 * 46 * u,
      x1: cx + x1 * half,
      y1: lineY + y1 * 46 * u,
      i,
    }));
    if (fx.variant === "arm") {
      const enter = cast(fx, { x: cx, y: lineY }, { color: red, width: 7, ms: 320 });
      fx.resultAt = 1200;
      const dim = hush(fx, 0.46, { x: cx, y: lineY }, { radius: 220, soft: 420, color: "#060006" });
      const dust = fx.burst({
        n: 40,
        x: cx,
        y: lineY,
        from: { w: half * 2, h: 90 * u },
        at: [500, 1500],
        speed: [4, 26],
        life: [500, 1000],
        size: [1, 2.4],
        color: ["#fff", red],
        glow: 1.6,
      });
      return (t) => {
        dim(env(t, 0, 380, 1500, 2150));
        enter(t);
        const fadeOut = seg(t, 1500, 1900, ease.in2),
          sweep = seg(t, 1180, 1640, ease.io2);
        wires.forEach((w) => {
          const at = 330 + w.i * 95,
            k = seg(t, at, at + 210, ease.out3);
          if (k <= 0) return;
          const lit = pulse(t, at + 200, 170) + pulse(t, 1180 + w.i * 40, 120) * 0.9;
          fx.line("laser", w.x0, w.y0, w.x1, w.y1, 11 * u, {
            a: [k, 0.42 + lit * 1.2, 0.5 + lit * 1.3, 0.7],
            c0: "#fff",
            c1: red,
            alpha: 1 - fadeOut * 0.96,
          });
          [
            [w.x0, w.y0],
            [w.x1, w.y1],
          ].forEach(([x, y], e) =>
            fx.quad("glow", {
              x,
              y,
              w: 40 * u,
              h: 40 * u,
              a: [5, 1 + lit * 1.4, 0.3],
              c0: "#ffd3da",
              c1: red,
              alpha: (e ? seg(t, at + 190, at + 230) : seg(t, at - 60, at)) * (1 - fadeOut),
            }),
          );
        });
        fx.parts(dust);
        // The trap goes invisible with one gleam travelling along it.
        if (sweep > 0 && sweep < 1)
          fx.quad("glow", {
            x: cx + (sweep * 2 - 1) * half,
            y: lineY,
            w: 260 * u,
            h: 220 * u,
            a: [3.2, 1.1, 0],
            c0: "#fff",
            c1: red,
            alpha: Math.sin(sweep * Math.PI),
          });
        if (t > 1500)
          wires.forEach((w) => {
            const g = pulse(t, 1700 + w.i * 60, 90);
            fx.quad("flash", {
              x: lerp(w.x0, w.x1, 0.5),
              y: lerp(w.y0, w.y1, 0.5),
              w: 90 * u,
              h: 90 * u,
              a: [0.4, 0, 1, 0.5],
              c0: "#fff",
              c1: red,
              alpha: g * 0.7,
            });
          });
      };
    }
    const TRIP = 760,
      CUT = 1130,
      from = { x: foe.x, y: foe.y },
      end = { x: cx, y: lineY + dir * 22 * u },
      size = 190 * u,
      cutA = -0.52 * dir;
    fx.hitstop(CUT, 130);
    fx.resultAt = CUT + 30;
    const dim = hush(fx, 0.62, end, { radius: 170, soft: 440, color: "#050008" }),
      tone = fx.side === "self" ? "#ffffff" : fx.accent;
    const name = fx.data.victimSkill ? fx.label(fx.data.victimSkill, { size: fx.mobile ? 44 : 56 }) : null;
    const spark = fx.burst({
      n: 80,
      x: end.x,
      y: end.y,
      at: [CUT, CUT + 50],
      pos: () => {
        const k = fx.rand(-1, 1);
        return [
          end.x + Math.cos(cutA) * k * 90 * u,
          end.y + Math.sin(cutA) * k * 90 * u,
          cutA + (fx.rand() < 0.5 ? 0 : Math.PI),
        ];
      },
      spread: 0.45,
      speed: [260, 1150],
      gravity: 700,
      drag: 2.4,
      life: [280, 820],
      shape: "spark",
      stretch: 34,
      size: [1.6, 3.6],
      color: ["#fff", "#ff9db0", red],
      glow: 2.4,
    });
    const shards = fx.burst({
      n: 34,
      x: end.x,
      y: end.y,
      from: { w: 90 * u, h: 90 * u },
      at: [CUT, CUT + 90],
      speed: [90, 460],
      gravity: 520,
      life: [600, 1200],
      size: [5, 14],
      end: 0.7,
      shape: "shard",
      color: [tone, "#cfe9ff", red],
      solid: 0.7,
      glow: 0.8,
      spin: 8,
      fade: [0.02, 0.7],
    });
    const seal = fx.box(fx.foe + "Skills");
    return (t) => {
      dim(env(t, 0, 420, 2100, 2650));
      const fly = seg(t, 160, TRIP + 60, ease.io2),
        hold = seg(t, TRIP, CUT),
        wob = Math.sin(t / 13) * 5 * u * hold * (t < CUT ? 1 : 0);
      const x = lerp(from.x, end.x, fly) + wob,
        y = lerp(from.y, end.y, fly);
      // Wires are only visible once touched.
      const alarm = env(t, TRIP - 40, TRIP + 40, CUT + 40, CUT + 420);
      wires.forEach((w) =>
        fx.line("laser", w.x0, w.y0, w.x1, w.y1, 14 * u, {
          a: [1, 1.8, 1.5, 0.6],
          c0: "#fff",
          c1: red,
          alpha: alarm * (0.55 + 0.45 * Math.sin(t / 26 + w.i * 2)),
        }),
      );
      if (t < CUT) {
        if (fly > 0 && fly < 1)
          fx.line(
            "smear",
            lerp(from.x, end.x, Math.max(0, fly - 0.5)),
            lerp(from.y, end.y, Math.max(0, fly - 0.5)),
            x,
            y,
            size * 0.26,
            { a: [1.2], c0: "#fff", c1: tone },
          );
        fx.quad("orb", {
          x,
          y,
          w: size,
          h: size,
          a: [1, 3, 0.4 + hold * 2.4, 0],
          b: [0, 0],
          c0: "#fff",
          c1: "#6fb8ff",
          alpha: seg(t, 60, 260),
        });
        if (name)
          fx.text(name, {
            x,
            y: y + size * 0.56,
            a: [1, 0, 0, 0.9],
            c0: "#fff",
            c1: "#bfe0ff",
            c2: "#3a8bff",
            c: [0.9],
            alpha: seg(t, 200, 420),
          });
      } else {
        const sep = seg(t, CUT, 2350, ease.out3) * 120 * u,
          fall = ((t - CUT) / 1000) ** 2 * 170 * u,
          gone = seg(t, CUT + 260, 2150);
        [-1, 1].forEach((s) => {
          const ox = -Math.sin(cutA) * s * sep,
            oy = Math.cos(cutA) * s * sep + fall,
            r = ((s * (t - CUT)) / 1000) * 0.5;
          fx.quad("orb", {
            x: end.x + ox,
            y: end.y + oy,
            w: size,
            h: size,
            rot: r,
            a: [1, 0.6, 0.6, s],
            b: [cutA, gone],
            c0: "#ffe1e6",
            c1: "#6fb8ff",
          });
          if (name)
            fx.text(name, {
              x: end.x + ox * 0.8,
              y: end.y + size * 0.56 + oy * 0.9,
              rot: r * 0.7,
              a: [1, gone, 0, 0.7],
              b: [cutA, 0, s],
              c0: "#fff",
              c1: "#ff9db0",
              c2: red,
              c: [0.9],
            });
        });
        fx.parts(shards);
      }
      const draw = seg(t, CUT - 90, CUT + 20, ease.out2),
        tail = seg(t, CUT + 40, CUT + 460, ease.in2) * 1.35;
      if (t > CUT - 90 && tail < 1.35)
        fx.quad("slash", {
          x: end.x,
          y: end.y,
          w: 980 * u,
          h: 210 * u,
          rot: cutA,
          a: [draw * 1.06, 0.3, tail, 0.7],
          b: [0.35, 0.12],
          c0: "#fff",
          c1: red,
          c2: "#7fdcff",
        });
      fx.quad("flash", {
        x: end.x,
        y: end.y,
        w: 620 * u,
        h: 620 * u,
        a: [0.9, 0.8, 1.3, cutA],
        c0: "#fff",
        c1: red,
        alpha: pulse(t, CUT, 95),
      });
      fx.parts(spark);
      fx.jolt(fx.el(fx.foe + "Panel"), CUT, { power: 9, ms: 190, bright: 0.3 });
      // The rest of their skills go dark for this hand.
      const lock = seg(t, 1520, 1700, ease.out3);
      if (lock > 0 && !seal.missing) {
        const out = 1 - seg(t, 2300, 2660);
        fx.quad("slash", {
          x: seal.x,
          y: seal.y,
          w: seal.w * 1.35,
          h: 90 * u,
          rot: -0.12,
          a: [lock * 1.06, 0.4, 0, 0],
          b: [0.3, 0.05],
          c0: "#fff",
          c1: red,
          c2: red,
          alpha: out,
        });
        fx.jolt(fx.el(fx.foe + "Skills"), 1600, { power: 5, ms: 150 });
        fx.quad("bar", {
          x: seal.x,
          y: seal.y,
          w: seal.w * 1.5,
          h: seal.h * 1.2,
          a: [0.7, 3, 1.2, 1],
          c0: "#fff",
          c1: red,
          alpha: pulse(t, 1600, 200),
        });
      }
    };
  };

  // 公平 — a golden balance hangs over the table, swings, and slams level.
  // Colour drains out of everything pending, and both skill racks are sealed.
  S.FAIRNESS = (fx) => {
    const u = fx.u,
      pot = fx.box("pot"),
      LEVEL = 1480,
      SEAL = 1860,
      gold = "#ffc45a",
      pv = { x: pot.x, y: pot.t - (fx.mobile ? 34 : 62) * u },
      L = Math.min(fx.w * 0.4, 370 * u),
      hang = (fx.mobile ? 92 : 128) * u;
    fx.hitstop(LEVEL, 120);
    fx.resultAt = LEVEL + 40;
    fx.protect(...boardCards(fx));
    const dim = hush(fx, 0.6, { x: pv.x, y: pv.y + 80 * u }, { radius: 260, soft: 460, color: "#0a0703" });
    const gong = hit(fx, pv.x, pv.y, LEVEL, {
      size: 300,
      color: gold,
      hot: "#fffbe9",
      sparks: 40,
      speed: [160, 700],
      gravity: 380,
    });
    const tiltTo = fx.side === "self" ? 1 : -1,
      orbs = [
        [-0.26, "#5fd8ff"],
        [0.24, "#ff6fd0"],
        [0.02, "#9d7bff"],
      ].map(([x, c], i) => ({ x, c, side: i === 1 ? -1 : 1, i }));
    const dust = fx.burst({
      n: 60,
      x: pv.x,
      y: pv.y,
      from: { w: L * 2.1, h: 40 * u },
      at: [300, 1400],
      angle: [1.2, 1.9],
      speed: [10, 60],
      gravity: 60,
      life: [700, 1300],
      size: [1.2, 3],
      color: ["#fff6d8", gold],
      glow: 1.6,
    });
    const ashes = fx.burst({
      n: 70,
      x: 0,
      y: 0,
      pos: (i) => [pv.x + (i % 2 ? 1 : -1) * L + fx.rand(-40, 40) * u, pv.y + hang + fx.rand(-26, 10) * u],
      at: [LEVEL, LEVEL + 140],
      angle: [-2.6, -0.5],
      speed: [40, 240],
      gravity: -20,
      life: [600, 1200],
      size: [3, 7],
      shape: "ash",
      color: ["#d9d4c8", "#b9b2a2"],
      glow: 0.9,
      solid: 0.6,
      spin: 4,
    });
    const racks = ["selfSkills", "opponentSkills"].map((n) => ({ n, b: fx.box(n) })).filter((r) => !r.b.missing),
      eq = fx.label("=", { size: 54, font: "digit" });
    const seals = racks.map((r) =>
      hit(fx, r.b.x, r.b.y, SEAL, {
        size: 130,
        color: gold,
        hot: "#fffbe9",
        sparks: 18,
        speed: [80, 360],
        gravity: 500,
      }),
    );
    return (t) => {
      const rise = seg(t, 80, 620, ease.out3),
        out = seg(t, 2900, 3420, ease.in2),
        a = 1 - out;
      dim(env(t, 0, 480, 2800, 3450));
      const swing =
        t < LEVEL
          ? tiltTo *
            0.27 *
            seg(t, 420, 760, ease.io2) *
            Math.cos((t - 760) / 210) *
            (0.55 + 0.45 * seg(t, 760, LEVEL)) *
            (1 - seg(t, LEVEL - 110, LEVEL, ease.in3))
          : Math.sin((t - LEVEL) / 34) * 0.018 * pulse(t, LEVEL, 120);
      fx.quad("beam", {
        x: pv.x,
        y: pv.y + 40 * u,
        w: 190 * u,
        h: 640 * u,
        a: [7, 0.9, 0.17 + pulse(t, LEVEL, 240) * 1.1, 0],
        b: [0.02],
        c0: "#fff1c9",
        c1: gold,
        alpha: rise * a,
      });
      const ends = [-1, 1].map((s) => {
        const k = seg(t, 240, 640, ease.out3) * L;
        return { s, x: pv.x + Math.cos(swing) * k * s, y: pv.y + Math.sin(swing) * k * s };
      });
      fx.parts(dust, { alpha: a });
      if (t > 240) {
        fx.line(
          "cable",
          ends[0].x,
          ends[0].y,
          ends[1].x,
          ends[1].y,
          (k) => (4.2 + 4.4 * (1 - Math.abs(k * 2 - 1))) * u,
          { a: [1, 0, 0], c0: "#fff", c1: "#ffe2a0", c2: "#7a4a12", steps: 24, alpha: a },
        );
        ends.forEach((e) => {
          const py = e.y + hang,
            pw = (fx.mobile ? 66 : 92) * u,
            on = seg(t, 520, 760) * a;
          [-1, 1].forEach((d) =>
            fx.line("thread", e.x, e.y, e.x + d * pw * 0.82, py, 5 * u, {
              a: [1.05, 0, 0.6, 0],
              c0: "#ffeec0",
              c1: gold,
              alpha: on * 0.9,
            }),
          );
          fx.quad("glow", {
            x: e.x,
            y: py,
            w: pw * 3.2,
            h: pw * 1.7,
            a: [3, 0.42, 0],
            c0: "#fff",
            c1: gold,
            alpha: on,
          });
          // Dish: a lit rim over a shallow bowl.
          for (let r = 0; r < 4; r += 1)
            fx.ribbon(
              "cable",
              fx.curve(
                e.x - pw * (1 - r * 0.13),
                py + r * 2 * u,
                e.x,
                py + (46 - r * 6) * u,
                e.x + pw * (1 - r * 0.13),
                py + r * 2 * u,
                26,
              ),
              (k) => (4.4 - r * 0.6) * u * (0.35 + 0.65 * Math.sin(k * Math.PI)),
              { a: [1, 0, 0], c0: "#fff", c1: r ? "#e2a640" : "#ffe9ae", c2: "#6d4210", alpha: on },
            );
          fx.line("cable", e.x - pw * 1.04, py, e.x + pw * 1.04, py, 3.2 * u, {
            a: [1, 0, 0],
            c0: "#fff",
            c1: "#fff0c2",
            c2: "#8a5a18",
            alpha: on,
          });
          fx.quad("glow", { x: e.x, y: e.y, w: 44 * u, h: 44 * u, a: [5, 1.5, 0.4], c0: "#fff", c1: gold, alpha: on });
        });
        // What is weighed: skills still pending on either side. None of it survives.
        orbs.forEach((o) => {
          const e = ends[o.side > 0 ? 1 : 0],
            k = seg(t, 620 + o.i * 80, 900 + o.i * 80, ease.outBack),
            gone = seg(t, LEVEL, LEVEL + 420);
          if (k > 0 && gone < 1)
            fx.quad("orb", {
              x: e.x + o.x * 130 * u,
              y: e.y + hang - 26 * u * k - (o.i === 2 ? 26 : 0) * u,
              w: 74 * u * k,
              h: 74 * u * k,
              a: [1, 2, 0.5, 0],
              b: [0, gone],
              c0: "#fff",
              c1: t > LEVEL ? "#cfc9ba" : o.c,
              alpha: a,
            });
        });
        fx.quad("glow", {
          x: pv.x,
          y: pv.y,
          w: 90 * u,
          h: 90 * u,
          a: [4.4, 1.7, 0.5],
          c0: "#fff",
          c1: gold,
          alpha: rise * a,
        });
      }
      gong(t);
      fx.parts(ashes);
      fx.shake(LEVEL, 7, 170);
      if (t > LEVEL) {
        for (let i = 0; i < 3; i += 1) {
          const k = seg(t, LEVEL + i * 120, LEVEL + 900 + i * 120, ease.out3);
          if (k > 0 && k < 1)
            fx.quad("bar", {
              x: pv.x,
              y: pv.y + (i - 1) * 0.1,
              w: fx.w * 1.5 * (0.4 + k),
              h: 120 * u,
              a: [1.5 * (1 - k), 3 * u, 1.3, 0.5],
              c0: "#fff",
              c1: gold,
            });
        }
        // Real desaturation of the page underneath, spreading from the pivot.
        const r = seg(t, LEVEL, LEVEL + 720, ease.out2) * Math.hypot(fx.w, fx.h),
          back = seg(t, 2450, 3300, ease.io2);
        if (back < 1) {
          const g = fx.node("grey", "fx-grey");
          g.style.cssText = `backdrop-filter:grayscale(${(0.94 * (1 - back)).toFixed(3)}) brightness(${(1 - 0.06 * (1 - back)).toFixed(3)});clip-path:circle(${r.toFixed(0)}px at ${pv.x}px ${pv.y}px)`;
          const edge = seg(t, LEVEL, LEVEL + 720);
          if (edge < 1)
            fx.quad("ring", {
              x: pv.x,
              y: pv.y,
              w: r * 2.3,
              h: r * 2.3,
              a: [0.87, 0.05, 0.01, 0.8],
              b: [0, 1],
              c0: "#fff",
              c1: "#ffe9b8",
              alpha: 1 - edge,
            });
        } else fx.drop("grey");
      }
      racks.forEach((r, i) => {
        const k = seg(t, SEAL - 260, SEAL, ease.in3);
        if (k <= 0) return;
        const s = lerp(2.4, 1, k),
          q = r.b,
          bw = Math.min(q.w * 0.62, 190 * u);
        [-1, 1].forEach((d) =>
          fx.line("cable", q.x - bw, q.y - d * q.h * 0.34, q.x + bw, q.y + d * q.h * 0.34, 5.5 * u, {
            a: [seg(t, SEAL - 160, SEAL + 60, ease.out3), 1.2 * pulse(t, SEAL, 200), 1.6],
            c0: "#fff",
            c1: "#ffd98c",
            c2: "#6b3f0e",
            alpha: a,
          }),
        );
        fx.quad("orb", {
          x: q.x,
          y: q.y,
          w: 92 * u * s,
          h: 92 * u * s,
          a: [1, 0.6, 0.1, 0],
          b: [0, 0],
          c0: "#fff6d8",
          c1: "#d8902a",
          alpha: Math.min(1, k * 2) * a,
        });
        fx.text(eq, {
          x: q.x,
          y: q.y,
          scale: s * 0.8,
          a: [1, 0, seg(t, SEAL + 100, SEAL + 800), 1],
          c0: "#fffdf2",
          c1: "#ffe6a8",
          c2: "#ffab2e",
          c: [1],
          alpha: k * a,
        });
        seals[i](t);
        fx.jolt(fx.el(r.n), SEAL, { power: 5, ms: 150, scale: -0.03 });
      });
    };
  };

  // 绝路 — the table fractures and the outer slabs drop away. Every chip the caster
  // owns goes into the pot on the island that is left, and the opponent's rack is shut.
  S.DEAD_END = (fx) => {
    const u = fx.u,
      pot = fx.box("pot"),
      chips = mine(fx, "Chips"),
      rack = theirs(fx, "Skills"),
      SLAM = 2180,
      SHUT = 1760,
      ember = "#ff5a1f";
    fx.protect(
      fx.box("self"),
      fx.box("opponent"),
      fx.box("community"),
      fx.box("pot"),
      fx.box("dock"),
      fx.box("selfSkills"),
      fx.box("turn"),
    );
    fx.hitstop(SLAM, 120);
    fx.resultAt = SLAM;
    const far = Math.hypot(fx.w, fx.h),
      dim = hush(fx, 0.5, pot, { radius: 200, soft: 520, color: "#070203" });
    const colors = ["#2f6bff", "#d92b4b", "#1c1f2b", "#e0a92e", "#e8ecf6"];
    const flood = fx.stream({
      n: 92,
      from: { x: chips.x, y: chips.y, w: chips.w + 60 * u, h: 26 * u },
      to: { x: pot.x, y: pot.y + 6 * u, w: 92 * u, h: 46 * u },
      at: [980, SLAM - 420],
      life: [420, 660],
      bend: [0.05, 0.3],
      ease: 1.5,
      lift: -260,
      size: [9, 13],
      end: 1,
      shape: "chip",
      color: colors,
      solid: 1,
      glow: 1,
      spin: 13,
      fade: [0.02, 0.985],
    });
    const pile = fx.burst({
      n: 60,
      x: pot.x,
      y: pot.y,
      from: { w: 60 * u, h: 20 * u },
      at: [SLAM, SLAM + 40],
      angle: [-2.9, -0.24],
      speed: [140, 680],
      gravity: 1500,
      drag: 1,
      life: [620, 1050],
      size: [8, 13],
      end: 1,
      shape: "chip",
      color: colors,
      solid: 1,
      glow: 1,
      spin: 15,
      fade: [0.01, 0.86],
    });
    const embers = fx.burst({
      n: 120,
      x: fx.w / 2,
      y: fx.h * 0.6,
      from: { w: fx.w, h: fx.h * 0.8 },
      at: [500, 2900],
      angle: [-1.9, -1.2],
      speed: [40, 220],
      gravity: -70,
      drag: 0.8,
      life: [700, 1500],
      size: [1.2, 3.2],
      color: ["#ffc06a", ember, "#ff2f1a"],
      glow: 2,
      drift: 16,
    });
    const rubble = fx.burst({
      n: 60,
      x: fx.w / 2,
      y: fx.h / 2,
      pos: () => {
        const a = fx.rand(TAU),
          r = fx.rand(0.3, 0.6) * far;
        return [pot.x + Math.cos(a) * r, pot.y + Math.sin(a) * r * 0.7];
      },
      at: [800, 1700],
      angle: [-2.4, -0.7],
      speed: [30, 160],
      gravity: 700,
      life: [500, 1000],
      size: [4, 13],
      end: 0.7,
      shape: "shard",
      color: ["#2a2440", "#3b335e", "#1a1730"],
      solid: 1,
      glow: 1,
      spin: 5,
    });
    const slam = hit(fx, pot.x, pot.y, SLAM, {
      size: 420,
      color: ember,
      hot: "#fff0d0",
      sparks: 80,
      speed: [240, 1150],
      gravity: 520,
      squash: 1.3,
    });
    const shut = rack.missing
      ? null
      : hit(fx, rack.x, rack.y, SHUT, {
          size: 170,
          color: ember,
          hot: "#fff0d0",
          sparks: 30,
          speed: [120, 520],
          gravity: 700,
        });
    return (t) => {
      const spread = seg(t, 80, 900, ease.out2),
        heal = seg(t, 2920, 3520, ease.io2),
        depth = seg(t, 560, 1650, ease.io2) * (1 - heal);
      dim(env(t, 0, 500, 2850, 3560));
      fx.full("cracks", {
        a: [(fx.mobile ? 78 : 112) * u, spread * far * 0.86, 1.7, 0.42 * (1 - heal)],
        b: [lerp(far * 0.62, 235 * u, seg(t, 560, 1900, ease.io2)), depth, pot.x, pot.y + 40 * u],
        c: [pulse(t, 90, 380) * 1.6 + pulse(t, SLAM, 260) * 1.8],
        c0: "#ffdca0",
        c1: ember,
        c2: "#050206",
        alpha: 1 - heal,
      });
      fx.parts(rubble, { alpha: 1 - heal });
      fx.parts(embers, { alpha: 1 - heal });
      fx.parts(flood);
      slam(t);
      fx.parts(pile);
      const pour = env(t, 980, 1200, SLAM - 100, SLAM);
      fx.quad("glow", {
        x: chips.x,
        y: chips.y,
        w: 240 * u,
        h: 150 * u,
        a: [3, 0.55, 0],
        c0: "#fff",
        c1: ember,
        alpha: pour,
      });
      fx.quad("glow", {
        x: pot.x,
        y: pot.y,
        w: 330 * u,
        h: 250 * u,
        a: [3, 0.4 + pulse(t, SLAM, 300) * 2, 0],
        c0: "#fff",
        c1: ember,
        alpha: Math.max(pour, pulse(t, SLAM, 500)),
      });
      [120, 620, 980, 1320].forEach((at, i) => fx.shake(at, 3 + i * 0.8, 130));
      fx.shake(SLAM, 18, 230);
      fx.jolt(fx.el("pot"), SLAM, { power: 5, ms: 220, scale: 0.24, bright: 1.2 });
      if (t > 1500 && t < SLAM) fx.pose(fx.el("pot"), { scale: (1 + 0.05 * Math.abs(Math.sin(t / 38))).toFixed(3) });
      if (shut) {
        const k = seg(t, SHUT - 190, SHUT, ease.in3),
          out = seg(t, 2940, 3280, ease.in3);
        if (k > 0) {
          const w = rack.w + 12 * u,
            h = rack.h / 2 + 8 * u,
            gap = (1 - k + out) * (h + 34 * u);
          [-1, 1].forEach((s) =>
            fx.quad("plate", {
              x: rack.x,
              y: rack.y + s * (h / 2 + gap),
              w,
              h,
              a: [6 * u, 5 * u, 1, 0.5 + pulse(t, SHUT, 240) * 2.4],
              b: [1, 1],
              c: [-s],
              c0: "#ffd9b0",
              c1: "#5b6472",
              c2: "#10141d",
              alpha: Math.min(1, k * 2.5) * (1 - out),
            }),
          );
        }
        shut(t);
        fx.jolt(fx.el(fx.foe + "Skills"), SHUT, { power: 6, ms: 160 });
      }
    };
  };

  // 绝密 — something reaches for the player's hand; two steel shutters slam over it
  // and the attempt breaks on them. Shown to the owner only.
  S.TOP_SECRET = (fx) => {
    const u = fx.u,
      c = fx.box("selfCards"),
      foe = fx.box("opponent"),
      SHUT = 640,
      STAMP = 1010,
      w = c.w + 26 * u,
      h = c.h / 2 + 11 * u,
      red = "#ff3b3b";
    fx.hitstop(SHUT, 70);
    fx.resultAt = STAMP;
    const clang = hit(fx, c.x, c.y, SHUT, { size: 200, color: "#ffb04a", hot: "#fff6de", sparks: 0 });
    const seam = fx.burst({
      n: 64,
      x: 0,
      y: 0,
      pos: () => {
        const k = fx.rand(-1, 1);
        return [c.x + k * w * 0.5, c.y, (k > 0 ? 0 : Math.PI) + fx.rand(-0.5, 0.5)];
      },
      at: [SHUT, SHUT + 60],
      speed: [120, 720],
      gravity: 900,
      life: [240, 720],
      size: [1.3, 3.1],
      shape: "spark",
      stretch: 30,
      color: ["#fff", "#ffd07a", "#ff7a2a"],
      glow: 2.4,
    });
    const shatter = fx.burst({
      n: 40,
      x: c.x + 20 * u,
      y: c.t - 6 * u,
      at: [SHUT, SHUT + 60],
      angle: [-2.7, -0.44],
      speed: [140, 620],
      gravity: 420,
      life: [300, 800],
      size: [3, 9],
      shape: "shard",
      color: ["#c9a6ff", "#ff7aa8", "#fff"],
      glow: 1.3,
      solid: 0.4,
      spin: 9,
    });
    const word = fx.label(fx.data.stamp || "绝密", { size: fx.data.stamp && fx.data.stamp.length > 4 ? 26 : 43 }),
      len = Math.hypot(foe.x - c.x, foe.b - c.t);
    return (t) => {
      // A probing beam from across the table, stopped cold.
      const reach = seg(t, 90, SHUT - 30, ease.io2),
        broken = seg(t, SHUT, SHUT + 220);
      if (t > 60 && broken < 1) {
        const pts = fx.curve(
          foe.x,
          foe.y < c.y ? foe.b : foe.t,
          (foe.x + c.x) / 2 + 120 * u,
          (foe.y + c.y) / 2,
          c.x + 16 * u,
          c.t + 4 * u,
          34,
        );
        fx.ribbon("thread", pts, 16 * u, {
          a: [reach * 1.02, broken, 1.2, 0],
          c0: "#fff",
          c1: "#c08bff",
          alpha: 1 - broken,
        });
      }
      fx.quad("glow", {
        x: c.x,
        y: c.y,
        w: c.w * 2.3,
        h: c.h * 2,
        a: [2.8, 0.7, 0],
        c0: "#fff",
        c1: red,
        alpha: env(t, 200, 420, SHUT, SHUT + 200) * (0.5 + 0.5 * Math.sin(t / 34)),
      });
      const k = seg(t, SHUT - 170, SHUT, ease.in3),
        open = seg(t, 2060, 2440, ease.io3),
        gap = (1 - k + open) * (h + 60 * u);
      if (k > 0 && open < 1)
        [-1, 1].forEach((s) => {
          const cut = Math.max(0, gap - 40 * u) / (h + 20 * u);
          fx.quad("plate", {
            x: c.x,
            y: c.y + s * (h / 2 + gap),
            w,
            h,
            a: [7 * u, 5 * u, 1, 0.06 + pulse(t, SHUT, 240) * 2.8],
            b: [1, 0],
            c: [-s],
            c0: "#ffe2bd",
            c1: "#4d5767",
            c2: "#12171f",
            alpha: Math.min(1, k * 2) * (1 - clamp(cut)),
          });
        });
      clang(t);
      fx.parts(seam);
      fx.parts(shatter);
      fx.jolt(fx.el("selfCards"), SHUT, { power: 4, ms: 130 });
      const s = seg(t, STAMP - 130, STAMP, ease.in3);
      if (s > 0 && open < 0.7)
        fx.quad("stamp", {
          x: c.x,
          y: c.y,
          w: word.w * 1.02 * lerp(2.3, 1, s),
          h: word.h * lerp(2.3, 1, s),
          rot: -0.16,
          tex: word.tex,
          a: [Math.min(1, s * 1.4), 0.2],
          b: [3 * u],
          c0: "#ff8a78",
          c1: "#ff2a34",
          alpha: 1 - seg(t, 2040, 2200),
        });
      if (t > STAMP) {
        const r = seg(t, STAMP, STAMP + 420, ease.out3);
        fx.quad("ring", {
          x: c.x,
          y: c.y,
          w: 300 * u,
          h: 220 * u,
          a: [0.2 + r * 0.7, 0.08, 0.03, 0.9],
          b: [0, 1],
          c0: "#fff",
          c1: red,
          alpha: 1 - r,
        });
        fx.jolt(fx.el("selfCards"), STAMP, { power: 5, ms: 110 });
      }
      void len;
    };
  };

  // 零化 — a small black hole opens on the target. The print is pulled off the card
  // and the hole folds shut inside it. On reveal, the ink never comes back.
  S.NULLIFICATION = (fx) => {
    const u = fx.u,
      d = fx.data,
      reveal = fx.variant === "reveal",
      failed = fx.failed,
      hole = d.mode === "hole" || failed,
      OPEN = reveal ? 240 : 520,
      SUCK = reveal ? 640 : 1000,
      SHUT = reveal ? 1500 : failed ? 1620 : 2080;
    fx.resultAt = SHUT;
    const place = fx.settlement && d.card ? "settleCard:" + d.card : "board:" + (d.boardIndex || 0),
      at = hole ? theirs(fx, "Cards") : fx.box(place),
      node = hole ? null : fx.el(place),
      code = hole ? null : d.card || null,
      core = { x: at.x, y: at.y - (hole ? 0 : at.h * 0.06) };
    const R = (hole ? 32 : 29) * u,
      violet = "#8f6bff",
      dim = hush(fx, reveal ? 0.34 : 0.56, core, { radius: 120, soft: 420, color: "#03010a" }),
      enter = reveal ? () => {} : cast(fx, core, { color: violet, width: 7, ms: 420 });
    const fall = fx.spiral({
      n: 130,
      x: core.x,
      y: core.y,
      r0: [70 * u, 210 * u],
      r1: [2, R * 0.8],
      flat: 0.5,
      turns: [0.6, 1.7],
      at: [OPEN, SHUT - 420],
      life: [420, 860],
      size: [1.3, 3.4],
      end: 0.3,
      color: ["#fff", violet, "#5fe0ff"],
      glow: 1.9,
      fade: [0.25, 0.92],
    });
    const ink = code
      ? fx.spiral({
          n: 70,
          x: core.x,
          y: core.y,
          r0: [10 * u, at.h * 0.6],
          r1: [1, 4],
          flat: 0.9,
          turns: [0.5, 1.2],
          at: [SUCK, SHUT - 340],
          life: [260, 520],
          size: [2, 5],
          end: 0.2,
          shape: "ash",
          color: parseCard(code)?.red ? ["#c51f47", "#8b1030"] : ["#1b2550", "#0c1330"],
          solid: 1,
          glow: 1,
          spin: 6,
          fade: [0.05, 0.95],
        })
      : null;
    const snap = hit(
      fx,
      core.x,
      core.y,
      SHUT,
      failed
        ? { size: 200, color: "#8fa0b8", hot: "#f3f7ff", sparks: 24, speed: [140, 480] }
        : { size: 190, color: violet, hot: "#f3eeff", sparks: 26, speed: [80, 420] },
    );
    return (t) => {
      dim(env(t, 0, 420, SHUT + 200, fx.duration - 80));
      enter(t);
      // When it cannot get a grip the hole gutters and closes on nothing.
      const open = seg(t, OPEN, SUCK, ease.outBack),
        shut = seg(t, SHUT - 190, SHUT, ease.in3),
        gutter = failed ? 0.62 + 0.3 * Math.sin(t / 37) * Math.sin(t / 13) : 1,
        power = clamp(open) * (1 - shut) * gutter,
        pull = failed ? 0 : seg(t, SUCK, SHUT - 260, ease.in2);
      if (code && node) {
        // The print comes back unless the page itself already marks the card for this viewer.
        const back =
            reveal || fx.el(place)?.classList.contains("nullified") ? 0 : seg(t, SHUT + 140, SHUT + 620, ease.io2),
          inkLeft = Math.max(1 - pull * 1.15, back),
          squeeze = power * pull;
        if (t > OPEN && t < fx.duration - (reveal ? 420 : 140)) {
          fx.hide(fx.el(place));
          fx.card({
            ...cardAt(at),
            face: code,
            ink: clamp(inkLeft, 0, 1),
            rz: squeeze * 0.09 * Math.sin(t / 60),
            bendX: -squeeze * 0.2,
            bendY: -squeeze * 0.28,
            pinch: squeeze * 0.12,
            squash: squeeze * 0.12,
            grey: pull * 0.35 * (1 - back),
            bright: 1 - pull * 0.25 * (1 - back),
          });
        }
      } else if (hole && power > 0)
        [0, 1].forEach((i) => {
          const c = fx.box(`${fx.foe}Card:${i}`),
            el = fx.el(`${fx.foe}Card:${i}`);
          fx.pose(el, {
            translate: `${((core.x - c.x) * 0.16 * power * pull).toFixed(2)}px 0px`,
            scale: (1 - 0.08 * power * pull).toFixed(4),
          });
        });
      fx.parts(fall);
      if (ink) fx.parts(ink);
      if (power > 0) {
        const r = R * (0.4 + 0.6 * power) * (1 + pull * 0.35);
        fx.quad("hole", {
          x: core.x,
          y: core.y,
          w: r * 14,
          h: r * 14,
          rot: -0.24,
          a: [r, r * 4.2, 1.2, 3.1],
          b: [power * 0.8, 0.85, 0.94],
          c0: "#e9ddff",
          c1: violet,
          alpha: Math.min(1, power * 2),
        });
      }
      snap(t);
      if (failed) {
        [0, 1].forEach((i) => fx.jolt(fx.el(`${fx.foe}Card:${i}`), SHUT, { power: 3, ms: 140 }));
        const r = seg(t, SHUT, SHUT + 570, ease.out3);
        if (r > 0 && r < 1)
          for (let i = 0; i < 3; i += 1)
            fx.quad("ring", {
              x: core.x,
              y: core.y,
              w: 340 * u,
              h: 300 * u,
              a: [clamp(r * 0.9 - i * 0.14, 0.02), 0.05, 0.02, 0.8],
              b: [0, 1],
              c0: "#fff",
              c1: "#8fa0b8",
              alpha: 1 - r,
            });
      } else if (t > SHUT) {
        // The mark that stays: an empty ring struck through.
        const k = seg(t, SHUT, SHUT + 300, ease.out3),
          out = 1 - seg(t, fx.duration - 520, fx.duration - 40),
          s = 34 * u;
        fx.quad("ring", {
          x: core.x,
          y: at.y,
          w: s * 2.6,
          h: s * 2.6,
          a: [0.62, 0.11, 0, 1.5],
          b: [0, 1],
          c0: "#fff",
          c1: violet,
          alpha: k * out,
        });
        fx.line("laser", at.x - s * 0.95 * k, at.y + s * 0.95 * k, at.x + s * 0.95 * k, at.y - s * 0.95 * k, 8 * u, {
          a: [1, 1.2, 0.9, 0],
          c0: "#fff",
          c1: violet,
          alpha: k * out,
        });
      }
    };
  };

  // 回收利用 — the wreck of a failed skill runs backwards: shards rise, knit into
  // the core they came from, and slot into the energy meter.
  S.RECYCLE = (fx) => {
    const u = fx.u,
      p = mine(fx, "Panel"),
      meter = restMeter(fx),
      dir = p.y > fx.h / 2 ? -1 : 1,
      WHOLE = 1280,
      SLOT = 1840,
      amber = "#ffb24a",
      green = "#6dffb0";
    fx.resultAt = SLOT;
    // At the end of a hand the settlement panel is open: stay beside the meter and off the figures.
    const c = fx.settlement
        ? { x: clamp(meter.x, 90 * u, fx.w - 90 * u), y: meter.y + dir * (fx.mobile ? 92 : 150) * u }
        : { x: p.x, y: (dir < 0 ? p.t : p.b) + dir * (fx.mobile ? 46 : 74) * u },
      small = fx.settlement ? (fx.mobile ? 0.55 : 0.72) : 1;
    // Authored as an explosion, played from its end to its beginning.
    const BLAST = 1000,
      wreck = fx.burst({
        n: 120,
        x: c.x,
        y: c.y,
        at: [0, 10],
        speed: [90 * small, 640 * small],
        gravity: 520 * small,
        drag: 1.5,
        life: [1300, 1700],
        size: [6, 19],
        end: 0.9,
        shape: "shard",
        color: ["#8f9bb0", amber, "#c9d3e6", "#5b6478"],
        solid: 0.85,
        glow: 0.8,
        spin: 7,
        fade: [0.0, 0.96],
      });
    const dust = fx.burst({
      n: 60,
      x: c.x,
      y: c.y,
      at: [0, 60],
      speed: [40, 420],
      drag: 1.8,
      life: [1200, 1600],
      size: [1.2, 3],
      color: [amber, "#fff"],
      glow: 1.8,
      fade: [0, 0.9],
    });
    const knit = hit(fx, c.x, c.y, WHOLE, {
        size: 190,
        color: green,
        hot: "#f3fff9",
        sparks: 22,
        speed: [60, 260],
        ring: 0.9,
      }),
      send = comet(fx, c, meter, { bend: dir * 0.2, color: green, width: 9 });
    const land = hit(fx, meter.x, meter.y, SLOT, {
        size: 140,
        color: green,
        hot: "#f3fff9",
        sparks: 24,
        speed: [80, 340],
        angle: [-2.8, -0.34],
        gravity: 520,
      }),
      dim = hush(fx, 0.34, c, { radius: 150, soft: 420 });
    return (t) => {
      dim(env(t, 0, 320, 1700, 2300));
      const rewind = seg(t, 260, WHOLE, ease.in3),
        at = BLAST * (1 - rewind) + 6,
        show = seg(t, 0, 200);
      if (t < WHOLE) {
        fx.parts(wreck, { time: at, alpha: show });
        fx.parts(dust, { time: at, alpha: show * 0.9 });
      }
      // Clock hand running the wrong way.
      const dial = env(t, 180, 420, WHOLE, WHOLE + 220);
      fx.quad("dial", {
        x: c.x,
        y: c.y,
        w: 330 * u * small,
        h: 330 * u * small,
        a: [116 * u * small, 1 - rewind * 0.999, 36, -0.12 - rewind * 0.6],
        b: [2.6 * u, 0.9],
        c0: "#fff",
        c1: amber,
        alpha: dial,
      });
      const made = seg(t, WHOLE - 60, WHOLE + 160, ease.outBack),
        go = seg(t, SLOT - 330, SLOT, ease.in3);
      if (made > 0 && go < 0.06)
        fx.quad("orb", {
          x: c.x,
          y: c.y,
          w: 118 * u * made * (1 - go * 6),
          h: 118 * u * made * (1 - go * 6),
          a: [1, 2.6, 0.3, 0],
          b: [0, 0],
          c0: "#fff",
          c1: green,
        });
      knit(t);
      send(go * 1.35);
      land(t);
      fx.jolt(fx.el(fx.side + "Energy"), SLOT, { power: 3, ms: 150, scale: 0.12, bright: 1.1 });
      fx.quad("glow", {
        x: meter.x,
        y: meter.y,
        w: meter.w * 2 + 50,
        h: meter.h * 3 + 50,
        a: [2.6, 1, 0],
        c0: "#fff",
        c1: green,
        alpha: env(t, SLOT, SLOT + 90, SLOT + 160, 2380),
      });
    };
  };

  // Neutral public result: something was settled, and this viewer may know no more.
  S.RESULT = (fx) => {
    const u = fx.u,
      c = fx.box("pot"),
      ice = "#9fd8e6";
    return (t) => {
      const k = seg(t, 80, 760, ease.out3),
        out = 1 - seg(t, 1150, 1720, ease.in2);
      fx.quad("dial", {
        x: c.x,
        y: c.y,
        w: 300 * u,
        h: 300 * u,
        a: [74 * u, k, 28, 0.03],
        b: [2.4 * u, 0.95],
        c0: "#fff",
        c1: ice,
        alpha: out,
      });
      const r = seg(t, 700, 1350, ease.out3);
      if (r > 0 && r < 1)
        fx.quad("ring", {
          x: c.x,
          y: c.y,
          w: 520 * u,
          h: 520 * u,
          a: [0.28 + r * 0.6, 0.05, 0.01, 0.7],
          b: [0, 1],
          c0: "#fff",
          c1: ice,
          alpha: 1 - r,
        });
      fx.quad("glow", {
        x: c.x,
        y: c.y,
        w: 230 * u,
        h: 230 * u,
        a: [3, 0.7, 0],
        c0: "#fff",
        c1: ice,
        alpha: pulse(t, 740, 240),
      });
      fx.jolt(fx.el("pot"), 740, { power: 0, ms: 160, scale: 0.08, bright: 0.5 });
    };
  };

  // ==== FATE AND CHIPS: luck, weaving, loans, escapes ===========================

  const DECK = [..."SHCD"].flatMap((s) => [..."23456789TJQKA"].map((r) => s + r));

  // 强运 — cards spin like slot reels and stop on the better one. The resource
  // version flips a coin over the energy meter: one point back.
  S.FORTUNE = (fx) => {
    const u = fx.u,
      d = fx.data,
      gold = "#ffc93e",
      pale = "#fff6c8";
    if (fx.variant === "resource" || d.node === "resource") {
      const meter = restMeter(fx),
        LAND = 1080,
        plus = fx.label("+1", { size: 58, font: "digit" });
      fx.resultAt = LAND;
      const ping = hit(fx, meter.x, meter.y, LAND, {
        size: 150,
        color: gold,
        hot: pale,
        sparks: 34,
        angle: [-2.9, -0.24],
        speed: [90, 380],
        gravity: 640,
      });
      const glitter = fx.burst({
        n: 40,
        x: meter.x,
        y: meter.y,
        at: [LAND, LAND + 300],
        angle: [-2.6, -0.5],
        speed: [30, 220],
        gravity: 60,
        life: [500, 900],
        size: [3, 8],
        shape: "glint",
        color: [pale, gold],
        glow: 1.7,
        spin: 2,
      });
      return (t) => {
        fx.quad("glow", {
          x: meter.x,
          y: meter.y,
          w: 170 * u,
          h: 120 * u,
          a: [3, 1, 0],
          c0: pale,
          c1: gold,
          alpha: pulse(t, 130, 170),
        });
        // The flip itself: a chip spun by hand, since its turn rate has to land face up.
        if (t > 140 && t < LAND) {
          const s = (t - 140) / 1000,
            y = meter.y - (935 * s - 985 * s * s) * u,
            turn = Math.cos(((t - 140) / (LAND - 140)) * Math.PI * 9);
          fx.quad("orb", {
            x: meter.x,
            y,
            w: 78 * u,
            h: 78 * u * Math.max(0.1, Math.abs(turn)),
            a: [1, 0.2, 0, 0],
            b: [0, 0],
            c0: pale,
            c1: "#e8a01f",
          });
          fx.quad("glow", {
            x: meter.x,
            y,
            w: 150 * u,
            h: 150 * u,
            a: [4, 0.8 + Math.max(0, turn) * 0.9, 0],
            c0: pale,
            c1: gold,
          });
        }
        ping(t);
        fx.parts(glitter);
        fx.jolt(fx.el(fx.side + "Energy"), LAND, { power: 3, ms: 150, scale: 0.13, bright: 1.1 });
        const s = seg(t, LAND, LAND + 260, ease.outBack);
        fx.text(plus, {
          x: meter.x,
          y: meter.y - lerp(12, 64, seg(t, LAND, 2000, ease.out3)) * u,
          scale: lerp(0.4, 1, s),
          a: [1, 0, seg(t, LAND + 120, LAND + 800), 1.1],
          c0: "#fffdf0",
          c1: gold,
          c2: "#ff9a1f",
          c: [0.95],
          alpha: s * (1 - seg(t, 1800, 2160)),
        });
      };
    }
    const next = d.node === "next",
      from = d.from || [],
      to = d.to || [],
      slots = [];
    if (next)
      slots.push({
        box: fx.box("board:" + (d.boardIndex || 0)),
        node: () => fx.el("board:" + (d.boardIndex || 0)),
        a: from[0],
        b: to[0],
      });
    else
      [0, 1].forEach((i) => {
        if (!from[i] || !to[i] || from[i] !== to[i])
          slots.push({
            box: fx.box(`${fx.side}Card:${i}`),
            node: () => fx.el(`${fx.side}Card:${i}`),
            a: from[i],
            b: to[i],
          });
      });
    const list = slots.map((s, i) => {
      const strip = [s.a || fx.pick(DECK), ...Array.from({ length: 7 }, () => fx.pick(DECK)), s.b || fx.pick(DECK)];
      return { ...s, strip, stop: 1640 + i * 460, turns: 3 + i };
    });
    const c = list.length
        ? { x: list.reduce((m, s) => m + s.box.x, 0) / list.length, y: list[0].box.y }
        : fx.box(fx.side + "Cards"),
      LAST = list.length ? list[list.length - 1].stop : 1600;
    fx.resultAt = LAST;
    fx.hitstop(LAST, 70);
    const dim = hush(fx, 0.48, c, { radius: 150, soft: 440, color: "#080502" });
    const wins = list.map((s) =>
      hit(fx, s.box.x, s.box.y, s.stop, {
        size: 190,
        color: gold,
        hot: pale,
        sparks: 28,
        speed: [200, 640],
        gravity: 620,
        flash: 0,
      }),
    );
    const coins = fx.burst({
      n: 46,
      x: c.x,
      y: c.y,
      from: { w: 60 * u, h: 20 * u },
      at: [LAST, LAST + 160],
      angle: [-2.6, -0.54],
      speed: [260, 820],
      gravity: 1500,
      drag: 0.7,
      life: [760, 1200],
      size: [7, 12],
      end: 1,
      shape: "chip",
      color: ["#ffc93e", "#f0a51f", "#ffe08a"],
      solid: 1,
      glow: 1.1,
      spin: 15,
      fade: [0.02, 0.85],
    });
    const clover = fx.burst({
      n: 34,
      x: c.x,
      y: c.y,
      at: [LAST, LAST + 300],
      speed: [40, 330],
      gravity: 40,
      life: [600, 1150],
      size: [4, 11],
      shape: "glint",
      color: [pale, gold, "#9dffb8"],
      glow: 1.7,
      spin: 2,
    });
    return (t) => {
      dim(env(t, 0, 340, 2600, 3140));
      if (t > LAST)
        fx.quad("flash", {
          x: c.x,
          y: c.y,
          w: 820 * u,
          h: 820 * u,
          a: [0, 0.8, 0.35, t / 2600],
          c0: pale,
          c1: gold,
          alpha: env(t, LAST, LAST + 60, LAST + 240, LAST + 940),
        });
      // Lever pull: light runs around the reel windows before they move.
      list.forEach((s, i) => {
        const b = s.box,
          node = s.node(),
          go = 380 + i * 60,
          w = b.w,
          h = b.h;
        if (!node || t > LAST + 780) return;
        const k = seg(t, go, s.stop),
          v = k < 1 ? (k < 0.12 ? k / 0.12 : 1 - seg(k, 0.55, 1, ease.in2) * 0.93) : 0,
          dist = s.turns * s.strip.length + 1;
        // Constant speed, then a long mechanical brake with one tick past the stop.
        const pos = k < 0.6 ? dist * 0.78 * (k / 0.6) ** 1.25 : lerp(dist * 0.78, dist, ease.out3(seg(k, 0.6, 1))),
          settle = Math.sin(seg(t, s.stop, s.stop + 260) * Math.PI) * 0.09;
        if (t < LAST + 640) fx.hide(node);
        // The windows swell while they spin so the stop can be read from anywhere on screen.
        const tex = fx.reel(s.strip),
          grow = lerp(1, fx.mobile ? 1.25 : 1.42, env(t, 120, 420, LAST + 260, LAST + 640)),
          pop = grow * (1 + pulse(t, s.stop, 170) * 0.16),
          frame = env(t, 60, 300, LAST + 320, LAST + 640);
        const x = c.x + (b.x - c.x) * grow * 1.06,
          y = b.y - (grow - 1) * h * 0.5 * (b.y > fx.h / 2 ? 1 : -1),
          W = w * pop,
          H = h * pop,
          stopped = t > s.stop;
        fx.quad("glow", {
          x,
          y,
          w: W * 2.9,
          h: H * 2.3,
          a: [3, 0.6 + pulse(t, s.stop, 300) * 1.4, 0.35],
          c0: gold,
          c1: "#ff9a1f",
          alpha: frame,
        });
        fx.quad("reel", {
          x,
          y,
          w: W,
          h: H,
          tex,
          a: [
            -(pos + settle) + s.strip.length * 40,
            clamp(v * 0.62),
            s.strip.length,
            stopped ? 0.94 + pulse(t, s.stop, 120) * 0.7 : 0.7,
          ],
          b: [0.09 * W],
          c0: "#000",
          alpha: 1 - seg(t, LAST + 640, LAST + 770),
        });
        [-1, 1].forEach((e) =>
          fx.quad("bar", {
            x,
            y: y + e * (H / 2 + 6 * u),
            w: W * 1.9,
            h: 24 * u,
            a: [1.2, 1.6 * u, 2, 0.4],
            c0: pale,
            c1: gold,
            alpha: frame,
          }),
        );
        const lamp = Math.floor(t / 70) % 5,
          edge = i === 0 ? [-1] : i === list.length - 1 ? [1] : [];
        (list.length === 1 ? [-1, 1] : edge).forEach((e) => {
          for (let j = 0; j < 5; j += 1)
            fx.quad("glow", {
              x: x + e * (W / 2 + 9 * u),
              y: y + (j - 2) * H * 0.21,
              w: 20 * u,
              h: 20 * u,
              a: [5, j === lamp || stopped ? 1.9 : 0.4, 0.2],
              c0: pale,
              c1: gold,
              alpha: frame,
            });
        });
      });
      wins.forEach((w) => w(t));
      fx.parts(coins);
      fx.parts(clover);
    };
  };

  // 天命 — stars light over the river, threads are pulled between them and woven
  // into one named card, which drops into the last slot and is sealed there.
  S.DESTINY = (fx) => {
    const u = fx.u,
      d = fx.data,
      slot = fx.box("board:4"),
      pot = fx.box("pot"),
      foe = fx.box("opponent"),
      WEAVE = 1050,
      DONE = 1960,
      SEAL = 2520,
      gold = "#ffd76a",
      ice = "#b9d4ff";
    const sky = Math.max(foe.b + 26 * u, slot.t - 330 * u),
      c = { x: clamp(slot.x, 110 * u, fx.w - 110 * u), y: lerp(sky, slot.t, fx.mobile ? 0.56 : 0.5) },
      W = slot.w * 1.72,
      H = slot.h * 1.72;
    fx.resultAt = fx.failed ? 1900 : SEAL;
    if (!fx.failed) fx.hitstop(SEAL, 80);
    const span = Math.min(fx.w * 0.42, 330 * u),
      stars = Array.from({ length: 11 }, (_, i) => {
        const a = Math.PI + (i / 10) * Math.PI,
          r = i % 2 ? 1 : 0.74;
        return {
          x: clamp(c.x + Math.cos(a) * span * r, 26, fx.w - 26),
          y: Math.max(sky - 20 * u, c.y - 30 * u + Math.sin(a) * 128 * u * r) + fx.rand(-10, 10) * u,
          at: 120 + i * 62,
          i,
        };
      });
    const dim = hush(fx, 0.62, c, { radius: 190, soft: 470, color: "#02040d" });
    const night = fx.burst({
      n: 90,
      x: c.x,
      y: c.y - 60 * u,
      from: { w: span * 2.7, h: 330 * u },
      at: [0, 900],
      speed: [1, 10],
      life: [1200, 2300],
      size: [1, 3.4],
      shape: "glint",
      color: ["#fff", ice, gold],
      glow: 1.4,
      fade: [0.3, 0.6],
    });
    const seal = hit(fx, slot.x, slot.y, SEAL, {
      size: 200,
      color: gold,
      hot: "#fffdf0",
      sparks: 36,
      speed: [100, 460],
      gravity: 260,
    });
    const lint = fx.burst({
      n: 60,
      x: c.x,
      y: c.y,
      from: { w: W, h: H },
      at: fx.failed ? [1500, 1900] : [DONE - 120, DONE + 100],
      angle: fx.failed ? [0.6, 2.5] : [0, TAU],
      speed: [20, 160],
      gravity: fx.failed ? 260 : 0,
      life: [500, 1100],
      size: [1.2, 3.6],
      shape: fx.failed ? "ash" : "glow",
      color: fx.failed ? ["#8d97ad", "#5f6a82"] : ["#fff", gold],
      solid: fx.failed ? 0.6 : 0,
      glow: fx.failed ? 0.8 : 1.8,
      spin: 4,
    });
    return (t) => {
      dim(env(t, 0, 520, 2850, 3440));
      fx.parts(night);
      stars.forEach((s) => {
        const on = seg(t, s.at, s.at + 180),
          out = 1 - seg(t, DONE + 200, DONE + 620);
        fx.quad("flash", {
          x: s.x,
          y: s.y,
          w: 84 * u,
          h: 84 * u,
          a: [0.35, 0.25, 0.8, 0.2],
          c0: "#fff",
          c1: s.i % 2 ? gold : ice,
          alpha: on * out * (0.75 + 0.25 * Math.sin(t / 130 + s.i)),
        });
      });
      // Threads run from every star to the edge of the cloth.
      stars.forEach((s) => {
        const at = 480 + s.i * 55,
          k = seg(t, at, at + 460, ease.io2),
          snapAt = 1380 + ((s.i * 37) % 11) * 42,
          snapped = fx.failed ? seg(t, snapAt, snapAt + 150) : seg(t, DONE - 60, DONE + 260, ease.in2);
        if (k <= 0 || snapped >= 1) return;
        const side = (s.i - 5) / 5,
          ex = c.x + side * W * 0.5,
          ey = c.y - H * 0.5 + (t > WEAVE ? seg(t, WEAVE, DONE) * H * 0.96 : 0),
          slack = fx.failed && t > snapAt ? (t - snapAt) * 0.5 : 0;
        const pts = fx.curve(
          s.x,
          s.y,
          (s.x + ex) / 2,
          (s.y + ey) / 2 + 22 * u + slack + Math.sin(t / 90 + s.i) * 3,
          ex,
          ey,
          22,
        );
        fx.ribbon("thread", pts, 7 * u, {
          a: [k * 1.03, snapped, 0.75 + pulse(t, snapAt, 80) * (fx.failed ? 2 : 0), 2],
          c0: "#fff",
          c1: s.i % 2 ? gold : ice,
          alpha: 1 - snapped * 0.5,
        });
        if (fx.failed)
          fx.quad("flash", {
            x: (s.x + ex) / 2,
            y: (s.y + ey) / 2,
            w: 110 * u,
            h: 110 * u,
            a: [0.6, 0.4, 1, s.i],
            c0: "#fff",
            c1: ice,
            alpha: pulse(t, snapAt, 70),
          });
      });
      const weave = seg(t, WEAVE, fx.failed ? WEAVE + 1500 : DONE, ease.linear),
        broke = fx.failed ? seg(t, 1500, 2150) : 0,
        drop = fx.failed ? 0 : seg(t, 2140, SEAL, ease.in3);
      if (weave > 0 && t < (fx.failed ? 2200 : SEAL + 440)) {
        const hide = seg(t, SEAL + 120, SEAL + 420),
          x = lerp(c.x, slot.x, drop),
          y = lerp(c.y, slot.y, drop) - Math.sin(drop * Math.PI) * 26 * u;
        fx.quad("glow", {
          x,
          y,
          w: W * 2.6 * lerp(1, 0.62, drop),
          h: H * 2 * lerp(1, 0.62, drop),
          a: [2.7, 0.55 + pulse(t, DONE, 260), 0.15],
          c0: "#fff",
          c1: gold,
          alpha: Math.min(1, weave * 3) * (1 - broke) * (1 - hide),
        });
        fx.card({
          x,
          y,
          w: lerp(W, slot.w, drop),
          h: lerp(H, slot.h, drop),
          face: d.card || null,
          ry:
            Math.sin(t / 520) * 0.1 * (1 - drop) +
            (t > SEAL + 40 ? seg(t, SEAL + 40, SEAL + 300, ease.io2) * Math.PI : 0),
          rx: -drop * (1 - drop) * 1.4,
          weave: Math.min(1, weave),
          dissolve: broke,
          sheen: seg(t, DONE, DONE + 620),
          edge: 0.6 + pulse(t, DONE, 240) * 1.4,
          c0: gold,
          c1: "#ff9a3a",
          bright: 1 + pulse(t, DONE, 200) * 0.8,
          lift: 70 * (1 - drop),
          alpha: 1 - hide,
        });
      }
      fx.parts(lint);
      if (!fx.failed) {
        seal(t);
        const k = seg(t, SEAL, SEAL + 380, ease.out3),
          out = 1 - seg(t, 3080, 3460);
        if (k > 0) {
          fx.quad("dial", {
            x: slot.x,
            y: slot.y,
            w: 190 * u,
            h: 190 * u,
            a: [54 * u, k, 12, 0.04],
            b: [2.6 * u, 1.15],
            c0: "#fff",
            c1: gold,
            alpha: out,
          });
          fx.quad("glow", {
            x: slot.x,
            y: slot.y,
            w: slot.w * 2.6,
            h: slot.h * 2.1,
            a: [2.8, 0.75, 0],
            c0: "#fff",
            c1: gold,
            alpha: out * k,
          });
        }
      }
      void pot;
    };
  };

  // 重启 — both cards switch off like an old tube, their light goes back into the
  // deck, the deck riffles, and two new cards switch on.
  S.RESTART = (fx) => {
    const u = fx.u,
      d = fx.data,
      own = [0, 1].map((i) => fx.box(`${fx.side}Card:${i}`)),
      deck = fx.box("deck"),
      cyan = "#59f0ff",
      OFF = 520,
      RIFF = 980,
      OUT = 1760,
      ON = 2140;
    const hub = { x: clamp(deck.x, 120 * u, fx.w - 120 * u), y: deck.y };
    fx.resultAt = ON + 260;
    const dim = hush(
      fx,
      0.5,
      { x: (own[0].x + hub.x) / 2, y: (own[0].y + hub.y) / 2 },
      { radius: 330 * (fx.mobile ? 0.6 : 1), soft: 420, color: "#010608" },
    );
    const goes = own.map((b, i) => comet(fx, b, hub, { bend: 0.12 + i * 0.1, color: cyan, width: 7 })),
      backs = own.map((b, i) => comet(fx, hub, b, { bend: 0.16 + i * 0.1, color: "#ff7bd8", width: 7 }));
    const pops = own.map((b, i) =>
      hit(fx, b.x, b.y, ON + i * 90, { size: 130, color: cyan, sparks: 14, speed: [60, 280], ring: 0.6, flash: 0 }),
    );
    const pix = fx.burst({
      n: 70,
      x: 0,
      y: 0,
      pos: (i) => [own[i % 2].x + fx.rand(-0.5, 0.5) * own[0].w, own[i % 2].y + fx.rand(-0.5, 0.5) * own[0].h],
      at: [OFF - 160, OFF + 40],
      speed: [10, 120],
      life: [200, 460],
      size: [1.6, 3.6],
      shape: "pixel",
      color: ["#fff", cyan, "#ff5fd0"],
      glow: 1.5,
    });
    const N = 14,
      cw = Math.max(own[0].w, 44) * 1.25,
      ch = (cw * own[0].h) / own[0].w;
    return (t) => {
      const before = d.from || null,
        after = d.to || null;
      dim(env(t, 0, 380, 2520, 3040));
      if (t < ON + 720) own.forEach((_, i) => fx.hide(fx.el(`${fx.side}Card:${i}`)));
      own.forEach((b, i) => {
        // Tube off: the picture folds to a line, the line folds to a dot.
        const s = i * 70,
          fold = seg(t, 200 + s, OFF - 90 + s, ease.in3),
          line = seg(t, OFF - 110 + s, OFF + 90 + s, ease.in3);
        if (fold < 1 || line < 1) {
          if (fold < 1)
            fx.card({
              ...cardAt(b),
              face: before ? before[i] : null,
              squash: fold * 0.985,
              glitch: 10 + 46 * fold,
              bright: 1 + fold * 2.2,
              ry: before ? 0 : Math.PI,
              grey: fold * 0.4,
            });
          if (fold > 0.6)
            fx.quad("bar", {
              x: b.x,
              y: b.y,
              w: b.w * 2.6 * (1 - line) + 14 * u,
              h: 60 * u,
              a: [2.6, 2.2 * u, 1.1, 0],
              c0: "#fff",
              c1: cyan,
              alpha: seg(fold, 0.6, 1) * (1 - line * 0.4),
            });
        }
        goes[i](seg(t, OFF + 60 + s, RIFF - 60 + s * 0.5, ease.io2) * 1.35);
        backs[i](seg(t, OUT + s, ON + s, ease.io2) * 1.35);
      });
      fx.parts(pix);
      // Riffle: two half-decks bridge and fall together.
      const show = env(t, RIFF - 260, RIFF - 60, OUT + 60, OUT + 300);
      if (show > 0) {
        const split = env(t, RIFF - 60, RIFF + 140, RIFF + 260, OUT - 160),
          merge = seg(t, RIFF + 200, OUT - 120);
        fx.quad("glow", {
          x: hub.x,
          y: hub.y,
          w: 360 * u,
          h: 300 * u,
          a: [2.8, 0.5, 0.2],
          c0: cyan,
          c1: "#1b4dff",
          alpha: show,
        });
        for (let j = 0; j < N; j += 1) {
          const side = j % 2 ? 1 : -1,
            fall = seg(merge, (j / N) * 0.8, (j / N) * 0.8 + 0.2, ease.in2),
            open = split * (1 - fall);
          fx.card({
            x: hub.x + side * open * cw * 0.86,
            y: hub.y - j * 1.5 * u + (1 - fall) * open * -14 * u,
            w: cw,
            h: ch,
            ry: Math.PI + side * open * 0.62,
            rz: side * open * 0.2,
            bendX: open * 0.5,
            lift: open * 60 + j,
            alpha: show,
            bright: 0.72 + 0.28 * (j / N),
          });
        }
        const whirl = seg(t, OUT - 160, OUT + 20);
        if (whirl > 0 && whirl < 1)
          fx.quad("ring", {
            x: hub.x,
            y: hub.y,
            w: 330 * u,
            h: 330 * u,
            a: [0.2 + whirl * 0.7, 0.08, 0.04, 1],
            b: [0, 1],
            c0: "#fff",
            c1: cyan,
            alpha: 1 - whirl,
          });
      }
      own.forEach((b, i) => {
        const at = ON + i * 90,
          line = seg(t, at - 60, at + 60, ease.out3),
          open = seg(t, at + 40, at + 300, ease.out5),
          end = 1 - seg(t, ON + 720, ON + 850);
        if (line <= 0) return;
        if (open < 1)
          fx.quad("bar", {
            x: b.x,
            y: b.y,
            w: b.w * 2.6 * line,
            h: 60 * u,
            a: [2.6, 2.2 * u, 1.1, 0],
            c0: "#fff",
            c1: cyan,
            alpha: 1 - open,
          });
        if (open > 0) {
          fx.card({
            ...cardAt(b),
            face: after ? after[i] : null,
            ry: after ? 0 : Math.PI,
            squash: (1 - open) * 0.985,
            glitch: 40 * (1 - seg(t, at + 60, at + 520)),
            bright: 0.96 + pulse(t, at + 60, 130) * 1.5,
            sheen: seg(t, at + 320, at + 900),
            alpha: end,
          });
          fx.quad("scan", {
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            a: [seg(t, at + 60, at + 460), 0.3, 5 * u, 0.8],
            b: [1],
            c0: "#fff",
            c1: cyan,
            alpha: end,
          });
          fx.quad("glow", {
            x: b.x,
            y: b.y,
            w: b.w * 2.8,
            h: b.h * 2.2,
            a: [3, 0.55, 0],
            c0: cyan,
            c1: "#1b7dff",
            alpha: pulse(t, at + 40, 150),
          });
        }
      });
      pops.forEach((p) => p(t));
    };
  };

  // Chips arriving somewhere, as a readable stream of real chips.
  const CHIP_COLORS = ["#2f6bff", "#d92b4b", "#e0a92e", "#e8ecf6", "#7a35d8"];

  // 偷取 — a grapnel bites into the opponent's stack and hauls the chips home.
  S.STEAL = (fx) => {
    const u = fx.u,
      d = fx.data,
      from = mine(fx, "Panel"),
      to = mine(fx, "Chips"),
      mark = theirs(fx, "Chips"),
      BITE = 620,
      HAUL = 960,
      HOME = 1620,
      orange = "#ff8a3a";
    fx.hitstop(BITE, 90);
    fx.resultAt = HOME;
    const base = { x: from.x, y: from.y < mark.y ? from.b : from.t },
      dir = Math.sign(mark.y - base.y) || -1,
      ang = Math.atan2(mark.y - base.y, mark.x - base.x),
      dim = hush(fx, 0.5, mark, { radius: 150, soft: 480, color: "#080302" });
    const bite = hit(fx, mark.x, mark.y, BITE, {
      size: 170,
      color: orange,
      hot: "#fff4e2",
      sparks: 36,
      angle: [ang + Math.PI - 1, ang + Math.PI + 1],
      speed: [180, 700],
      gravity: 700,
    });
    const loot = fx.stream({
      n: 34,
      from: { x: mark.x, y: mark.y, w: mark.w + 20 * u, h: 16 * u },
      to: { x: to.x, y: to.y, w: to.w, h: 10 },
      at: [HAUL - 60, HOME - 420],
      life: [400, 560],
      bend: [0.03, 0.18],
      ease: 1.8,
      lift: -dir * 60,
      size: [9, 13],
      end: 1,
      shape: "chip",
      color: CHIP_COLORS,
      solid: 1,
      glow: 1,
      spin: 12,
      fade: [0.03, 0.98],
    });
    const spill = fx.burst({
      n: 18,
      x: mark.x,
      y: mark.y,
      at: [BITE, BITE + 60],
      angle: [-2.7, -0.44],
      speed: [120, 420],
      gravity: 1300,
      life: [600, 950],
      size: [7, 11],
      end: 1,
      shape: "chip",
      color: CHIP_COLORS,
      solid: 1,
      glow: 1,
      spin: 13,
      fade: [0.02, 0.85],
    });
    const land = hit(fx, to.x, to.y, HOME, {
      size: 150,
      color: orange,
      hot: "#fff4e2",
      sparks: 22,
      angle: [-2.9, -0.24],
      speed: [80, 360],
      gravity: 600,
    });
    const amount = Math.max(0, Number(d.amount) || 0),
      minus = amount && !d.hidden ? fx.label("−" + amount, { size: 44, font: "digit" }) : null,
      plus = amount && !d.hidden ? fx.label("+" + amount, { size: 50, font: "digit" }) : null;
    const foeCount = d.hidden
        ? () => {}
        : counter(fx, fx.foe + "Chips", d.foeFrom, d.foeTo, { at: HAUL, ms: 520, color: "#ff6a5a" }),
      ownCount = d.hidden
        ? () => {}
        : counter(fx, fx.side + "Chips", d.ownFrom, d.ownTo, { at: HOME - 260, ms: 520, color: "#ffd98a" });
    const ruin = d.kill
      ? fx.burst({
          n: 60,
          x: theirs(fx, "Panel").x,
          y: theirs(fx, "Panel").y,
          from: { w: theirs(fx, "Panel").w, h: theirs(fx, "Panel").h },
          at: [HAUL + 500, HAUL + 640],
          speed: [40, 380],
          gravity: 760,
          life: [600, 1200],
          size: [5, 16],
          shape: "shard",
          color: ["#2a3450", "#53618a", orange],
          solid: 0.9,
          glow: 0.9,
          spin: 7,
        })
      : null;
    return (t) => {
      dim(env(t, 0, 340, 2050, 2720));
      foeCount(t);
      ownCount(t);
      const out = seg(t, 180, BITE, ease.in2),
        back = seg(t, HAUL, HOME, ease.in2),
        taut = env(t, BITE, BITE + 30, HAUL, HAUL + 60),
        k = out * (1 - back);
      if (k > 0.01) {
        const hx = lerp(base.x, mark.x, k),
          hy = lerp(base.y, mark.y, k),
          sag =
            (t < BITE ? Math.sin(k * Math.PI) * 46 * u : (1 - taut) * back * 30 * u) + taut * Math.sin(t / 9) * 2.4 * u;
        const pts = fx.curve(base.x, base.y, (base.x + hx) / 2 + sag, (base.y + hy) / 2, hx, hy, 30);
        fx.ribbon("cable", pts, 4.6 * u, {
          a: [1, 0.4 + pulse(t, BITE, 220) * 2, 2.4],
          c0: "#fff",
          c1: "#e7b98c",
          c2: "#4a2411",
        });
        // Three claws: open in flight, shut on the bite.
        const shut = t < BITE ? 0.95 - 0.25 * k : 0.34,
          a = Math.atan2(hy - base.y, hx - base.x);
        [-1, 0, 1].forEach((c) => {
          const ca = a + c * shut,
            L = 34 * u,
            mx = hx + Math.cos(ca) * L * 0.62,
            my = hy + Math.sin(ca) * L * 0.62;
          fx.ribbon(
            "cable",
            fx.curve(
              hx - Math.cos(a) * 14 * u,
              hy - Math.sin(a) * 14 * u,
              mx + Math.cos(ca + c * 0.8) * 9 * u,
              my + Math.sin(ca + c * 0.8) * 9 * u,
              hx + Math.cos(a + c * shut * 0.36) * L,
              hy + Math.sin(a + c * shut * 0.36) * L,
              12,
            ),
            (q) => (5.6 - q * 3.6) * u,
            { a: [1, 0.5, 0], c0: "#fff", c1: "#f3d2ae", c2: "#5a3016" },
          );
        });
        fx.quad("glow", { x: hx, y: hy, w: 90 * u, h: 90 * u, a: [4, 0.8, 0], c0: "#fff", c1: orange });
        if (t < BITE)
          fx.line("smear", lerp(base.x, hx, 0.45), lerp(base.y, hy, 0.45), hx, hy, 20 * u, {
            a: [1.3],
            c0: "#fff",
            c1: orange,
          });
      }
      bite(t);
      fx.parts(spill);
      fx.parts(loot);
      land(t);
      if (ruin) fx.parts(ruin);
      fx.jolt(fx.el(fx.foe + "Panel"), BITE, { power: 10, ms: 170, bright: 0.35 });
      if (t > HAUL && t < HOME)
        fx.pose(fx.el(fx.foe + "Panel"), {
          translate: `0px ${(-dir * 5 * u * (1 - seg(t, HAUL, HAUL + 420))).toFixed(2)}px`,
        });
      fx.jolt(fx.el(fx.side + "Panel"), HOME, { power: 4, ms: 140, bright: 0.35 });
      if (d.kill && t > HAUL + 500)
        fx.pose(fx.el(fx.foe + "Panel"), {
          filter: `grayscale(${seg(t, HAUL + 500, HAUL + 760).toFixed(2)}) brightness(.55)`,
        });
      const lab = (l, x, y, at, c1, c2, up) => {
        if (!l || t < at) return;
        const s = seg(t, at, at + 240, ease.outBack);
        fx.text(l, {
          x,
          y: y + up * lerp(6, 44, seg(t, at, at + 900, ease.out3)) * u,
          scale: lerp(0.4, 1, s),
          a: [1, 0, seg(t, at + 100, at + 700), 1],
          c0: "#fffaf2",
          c1,
          c2,
          c: [0.95, 0.3],
          alpha: s * (1 - seg(t, at + 780, at + 1080)),
        });
      };
      lab(minus, mark.r + 54 * u, mark.y, HAUL, "#ff9a86", "#ff3b2a", mark.y < fx.h / 2 ? 1 : -1);
      lab(plus, to.r + 60 * u, to.y, HOME, "#ffd98a", orange, to.y < fx.h / 2 ? 1 : -1);
    };
  };

  // 贷款 — a vault mouth irises open and pays out. A red line of debt is tied to
  // the account before it closes.
  S.LOAN = (fx) => {
    const u = fx.u,
      d = fx.data,
      energy = fx.variant === "energy",
      to = mine(fx, energy ? "Energy" : "Chips"),
      seat = fx.box(fx.side),
      inward = seat.y > fx.h / 2 ? -1 : 1,
      tone = energy ? "#4fd8ff" : "#ffbf4a",
      hot = energy ? "#e9fbff" : "#fff3cf",
      OPEN = 620,
      PAY = 860,
      DONE = 1640,
      TIE = 1880;
    const gate = {
        x: energy ? to.x + (fx.mobile ? 90 : 190) * u : fx.box("community").r + (fx.mobile ? -40 : 90) * u,
        y: energy ? to.y + inward * 150 * u : (seat.y + fx.box("community").y) / 2 + inward * 6 * u,
      },
      R = (fx.mobile ? 58 : 78) * u;
    fx.resultAt = DONE;
    const enter = cast(fx, gate, { color: tone, width: 7, ms: 320 }),
      dim = hush(fx, 0.46, gate, { radius: 190, soft: 420, color: "#050302" });
    const pay = fx.stream({
      n: energy ? 34 : 60,
      from: { x: gate.x, y: gate.y, w: R * 0.9, h: R * 0.9 },
      to: { x: to.x, y: to.y, w: to.w, h: 12 },
      at: [PAY, DONE - 420],
      life: [380, 560],
      bend: [0.08, 0.3],
      oneSide: true,
      ease: 1.7,
      size: energy ? [5, 9] : [9, 13],
      end: energy ? 0.6 : 1,
      shape: energy ? "glow" : "chip",
      color: energy ? ["#fff", tone, "#7d8bff"] : CHIP_COLORS,
      solid: energy ? 0 : 1,
      glow: energy ? 1.8 : 1,
      spin: 12,
      fade: [0.05, 0.98],
    });
    const glitter = fx.burst({
      n: 40,
      x: gate.x,
      y: gate.y,
      at: [OPEN, DONE],
      speed: [30, 210],
      life: [400, 900],
      size: [2, 6],
      shape: "glint",
      color: [hot, tone],
      glow: 1.5,
      spin: 2,
    });
    const land = hit(fx, to.x, to.y, PAY + 420, {
        size: 130,
        color: tone,
        hot,
        sparks: 24,
        angle: [-2.9, -0.24],
        speed: [70, 320],
        gravity: 560,
        ring: 0.6,
      }),
      knot = hit(fx, to.r + 22 * u, to.y, TIE, {
        size: 110,
        color: "#ff2f45",
        hot: "#ffe3e6",
        sparks: 18,
        speed: [60, 280],
        gravity: 400,
      });
    const plus = d.amount && !d.hidden ? fx.label("+" + d.amount, { size: 54, font: "digit" }) : null,
      owed = d.repay && !d.hidden ? fx.label("−" + d.repay, { size: 36, font: "digit" }) : null,
      count =
        energy || d.hidden
          ? () => {}
          : counter(fx, fx.side + "Chips", d.from, d.to, { at: PAY + 380, ms: 620, color: "#ffd98a" });
    return (t) => {
      dim(env(t, 0, 380, 2000, 2800));
      enter(t);
      count(t);
      const open = seg(t, 330, OPEN + 160, ease.outBack) * (1 - seg(t, 2080, 2460, ease.in3));
      if (open > 0.01) {
        fx.quad("glow", {
          x: gate.x,
          y: gate.y,
          w: R * 7,
          h: R * 7,
          a: [3, 0.75, 0.2],
          c0: hot,
          c1: tone,
          alpha: open,
        });
        fx.quad("portal", {
          x: gate.x,
          y: gate.y,
          w: R * 3.6,
          h: R * 3.6,
          rot: seg(t, 330, OPEN) * 1.4,
          a: [open, R, 2.4, 1.3],
          b: [24],
          c0: hot,
          c1: energy ? "#5fb8ff" : "#d79a35",
          c2: energy ? "#0c2338" : "#33200a",
          alpha: Math.min(1, open * 3),
        });
        const beam = env(t, PAY - 120, PAY, DONE - 120, DONE + 60),
          a = Math.atan2(to.y - gate.y, to.x - gate.x),
          len = Math.hypot(to.x - gate.x, to.y - gate.y);
        fx.quad("cone", {
          x: gate.x + (Math.cos(a) * len) / 2,
          y: gate.y + (Math.sin(a) * len) / 2,
          w: len,
          h: R * 2.4,
          rot: a,
          a: [0.9, 0.5, 0, 0.8],
          c0: hot,
          c1: tone,
          alpha: beam,
        });
      }
      fx.parts(glitter);
      fx.parts(pay);
      land(t);
      fx.jolt(fx.el(fx.side + (energy ? "Energy" : "Chips")), PAY + 420, {
        power: 3,
        ms: 160,
        scale: 0.1,
        bright: 0.8,
      });
      if (plus && t > PAY + 420) {
        const s = seg(t, PAY + 420, PAY + 660, ease.outBack);
        fx.text(plus, {
          x: to.x + (energy ? 0 : 92 * u),
          y: to.y + inward * lerp(6, 50, seg(t, PAY + 420, 2300, ease.out3)) * u,
          scale: lerp(0.4, 1, s),
          a: [1, 0, seg(t, PAY + 600, PAY + 1300), 1.1],
          c0: "#fffdf2",
          c1: hot,
          c2: tone,
          c: [0.95, 0.3],
          alpha: s * (1 - seg(t, 2150, 2450)),
        });
      }
      // The debt: a red line drawn from the vault, knotted beside the balance.
      const line = seg(t, DONE - 60, TIE, ease.io2),
        out = 1 - seg(t, 2500, 2860);
      if (line > 0) {
        const pts = fx.curve(
          gate.x,
          gate.y,
          (gate.x + to.r) / 2 + 40 * u,
          (gate.y + to.y) / 2 - inward * 40 * u,
          to.r + 22 * u,
          to.y,
          30,
        );
        fx.ribbon("thread", pts, 9 * u, {
          a: [line * 1.02, seg(t, 2080, 2560) * 0.98, 1.1, 1.4],
          c0: "#ffd3d8",
          c1: "#ff2436",
          alpha: out,
        });
      }
      knot(t);
      if (owed && t > TIE - 40) {
        const s = seg(t, TIE - 40, TIE + 180, ease.outBack);
        fx.text(owed, {
          x: to.r + 66 * u,
          y: to.y - inward * 2 * u,
          rot: -0.07,
          scale: lerp(1.8, 1, s),
          a: [1, 0, 0, 1],
          c0: "#fff0f1",
          c1: "#ff5a68",
          c2: "#ff1c30",
          c: [1, 0.55],
          alpha: Math.min(1, s * 1.4) * out,
        });
      }
    };
  };

  // 撤退 — armed: runway lights come on from the pot to the player's seat. Used:
  // the hand rewinds, and every chip flies back to whoever put it in.
  S.RETREAT = (fx) => {
    const u = fx.u,
      d = fx.data,
      blue = "#7fd0ff";
    if (fx.variant === "return") {
      // The refund is shown on the settlement panel when that is what the players are looking at.
      const S0 = fx.settlement,
        first = (...names) => names.find((n) => !fx.box(n).missing),
        panel = S0 ? fx.box("settlePanel") : null,
        side = (s) => ({ x: panel.x + s * panel.w * 0.36, y: panel.b - panel.h * 0.2, w: 90 * u, h: 24 });
      const from = S0 ? first("settleTotal", "settleLedger", "settleHeader") || "settlePanel" : "pot",
        pot = fx.box(from),
        names = S0 ? [first("settleSelf"), first("settleOpponent")] : ["selfChips", "opponentChips"],
        a = names[0] ? fx.box(names[0]) : side(-1),
        b = names[1] ? fx.box(names[1]) : side(1),
        hits = S0 ? names : ["selfPanel", "opponentPanel"],
        GO = 760,
        HOME = 1780;
      fx.resultAt = HOME;
      if (!S0) fx.protect(...boardCards(fx));
      const dim = hush(fx, 0.5, pot, { radius: 170, soft: 480, color: "#01050b" }),
        mk = (to) =>
          fx.stream({
            n: 44,
            from: { x: pot.x, y: pot.y, w: 70 * u, h: 26 * u },
            to: { x: to.x, y: to.y, w: to.w + 20 * u, h: 12 },
            at: [GO, HOME - 440],
            life: [420, 600],
            bend: [0.05, 0.24],
            ease: 1.35,
            size: [9, 13],
            end: 1,
            shape: "chip",
            color: CHIP_COLORS,
            solid: 1,
            glow: 1,
            spin: -12,
            fade: [0.04, 0.98],
          }),
        flows = [mk(a), mk(b)],
        lands = [a, b].map((q) =>
          hit(fx, q.x, q.y, HOME - 200, {
            size: 130,
            color: blue,
            sparks: 18,
            angle: [-2.9, -0.24],
            speed: [70, 300],
            gravity: 560,
            ring: 0.6,
          }),
        );
      const counts =
        d.hidden || S0
          ? []
          : [
              counter(fx, "potValue", d.potFrom, d.potTo, { at: GO, ms: HOME - GO - 160, color: blue }),
              counter(fx, "selfChips", d.selfFrom, d.selfTo, { at: HOME - 480, ms: 520, color: blue }),
              counter(fx, "opponentChips", d.opponentFrom, d.opponentTo, { at: HOME - 480, ms: 520, color: blue }),
            ];
      return (t) => {
        dim(env(t, 0, 320, 2000, 2540));
        counts.forEach((c) => c(t));
        // Tape rewinding: the dial runs backwards while tracking lines roll up the table.
        const tape = env(t, 120, 380, HOME - 200, HOME + 120);
        fx.quad("dial", {
          x: pot.x,
          y: pot.y,
          w: 360 * u,
          h: 360 * u,
          a: [104 * u, 1 - seg(t, 260, HOME - 60, ease.io2) * 0.999, 40, -0.22],
          b: [3 * u, 1.05],
          c0: "#fff",
          c1: blue,
          alpha: tape,
        });
        for (let i = 0; i < 4; i += 1) {
          const y = fx.h * (1 - ((t / 900 + i * 0.27) % 1));
          fx.quad("bar", {
            x: fx.w / 2,
            y,
            w: fx.w * 1.4,
            h: 90 * u,
            a: [0.42, 1.3 * u, 0.5, 1.6],
            c0: "#fff",
            c1: blue,
            alpha: tape,
          });
        }
        fx.quad("glow", {
          x: pot.x,
          y: pot.y,
          w: 300 * u,
          h: 240 * u,
          a: [3, 0.9, 0],
          c0: "#fff",
          c1: blue,
          alpha: env(t, GO - 160, GO, HOME - 420, HOME - 100),
        });
        if (t > GO && t < HOME - 260) fx.pose(fx.el(from), { scale: (1 - 0.1 * seg(t, GO, HOME - 300)).toFixed(3) });
        flows.forEach((f) => fx.parts(f));
        lands.forEach((l) => l(t));
        hits.forEach((n) => n && fx.jolt(fx.el(n), HOME - 200, { power: 3, ms: 130, bright: 0.35 }));
      };
    }
    const pot = fx.box("pot"),
      seat = mine(fx, "Panel"),
      up = seat.y > fx.h / 2 ? -1 : 1,
      start = { x: pot.x, y: up < 0 ? Math.max(pot.b, fx.box("community").b) + 6 * u : pot.t - 6 * u },
      end = { x: seat.x, y: up < 0 ? fx.box(fx.side).t - 6 * u : fx.box(fx.side).b + 6 * u },
      N = fx.mobile ? 5 : 6,
      GATE = 1180;
    fx.resultAt = GATE;
    const dim = hush(
        fx,
        0.44,
        { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
        { radius: 210, soft: 420, color: "#01050b" },
      ),
      arrive = hit(fx, end.x, end.y, GATE, {
        size: 170,
        color: blue,
        sparks: 24,
        angle: up < 0 ? [-2.8, -0.34] : [0.34, 2.8],
        speed: [60, 340],
        ring: 0.8,
        flash: 0.6,
        squash: 2.4,
      });
    return (t) => {
      dim(env(t, 0, 340, 1700, 2240));
      const out = 1 - seg(t, 1720, 2200),
        gate = seg(t, GATE - 260, GATE + 120, ease.out3);
      // Pairs of lights, wider toward the seat, like a runway seen from the pilot's side.
      for (let i = 0; i < N; i += 1) {
        const k = i / (N - 1),
          at = 180 + i * 120,
          on = seg(t, at, at + 110),
          x = lerp(start.x, end.x, k),
          y = lerp(start.y, end.y, k),
          half = lerp(34, fx.mobile ? 108 : 176, k) * u,
          chase = Math.max(0, 1 - Math.abs((((t - 700) / 420) % 1.35) - k) * 5) * (t > 700 ? 1 : 0);
        [-1, 1].forEach((s) => {
          const L = lerp(16, 34, k) * u,
            px = x + s * half;
          fx.line("laser", px, y, px - s * L, y + -up * L * 0.62, 9 * u, {
            a: [1, 0.9 + chase * 1.4, 0.8 + chase * 1.6, 0],
            c0: "#fff",
            c1: blue,
            alpha: on * out,
          });
          fx.quad("glow", {
            x: px,
            y,
            w: lerp(44, 74, k) * u,
            h: lerp(44, 74, k) * u,
            a: [5, 1.1 + chase * 1.7 + pulse(t, at + 60, 140) * 2, 0.15],
            c0: "#fff",
            c1: i === N - 1 ? "#8dffb4" : blue,
            alpha: on * out,
          });
        });
        if (i < N - 1) {
          const cx = x,
            cy = lerp(start.y, end.y, (i + 0.5) / (N - 1));
          fx.quad("glow", {
            x: cx,
            y: cy,
            w: 26 * u,
            h: 60 * u,
            a: [4, 0.55 + chase, 0],
            c0: "#fff",
            c1: blue,
            alpha: on * out,
          });
        }
      }
      if (gate > 0) {
        const W = (fx.mobile ? 250 : 400) * u * gate;
        fx.quad("bar", {
          x: end.x,
          y: end.y,
          w: W * 1.3,
          h: 80 * u,
          a: [1.9, 2.6 * u, 1, 0.3],
          c0: "#fff",
          c1: "#8dffb4",
          alpha: out,
        });
        fx.quad("cone", {
          x: end.x,
          y: end.y + up * 70 * u,
          w: 150 * u,
          h: W * 1.1,
          rot: up < 0 ? -Math.PI / 2 : Math.PI / 2,
          a: [0.9, 0.42, 0, 0.7],
          c0: "#fff",
          c1: "#8dffb4",
          alpha: gate * out,
        });
      }
      arrive(t);
      fx.jolt(fx.el(fx.side), GATE, { power: 2, ms: 140, bright: 0.25 });
    };
  };

  // 伪装 — ink rolls across the table and drowns the figures. The caster keeps
  // their own view; the other side watches the numbers go under.
  S.DISGUISE = (fx) => {
    const u = fx.u,
      victim = fx.side === "opponent",
      seat = fx.box(fx.side),
      dir = seat.y > fx.h / 2 ? -1 : 1,
      FULL = 1180,
      teal = "#4fe3d4";
    const names = ["selfChips", "opponentChips", "selfBet", "opponentBet", "potValue", "callAmount"],
      fields = names.map((n) => ({ n, el: fx.el(n), box: fx.box(n) })).filter((f) => f.el && !f.box.missing),
      shown = fields.map((f) => String(f.el.textContent || ""));
    fx.protect(...boardCards(fx).slice(0, 5), fx.box("selfCards"), fx.box("dock"));
    fx.resultAt = FULL;
    const motes = fx.burst({
      n: 80,
      x: fx.w / 2,
      y: seat.y,
      from: { w: fx.w * 0.9, h: 60 * u },
      at: [100, 1500],
      angle: dir < 0 ? [-2.2, -0.9] : [0.9, 2.2],
      speed: [120, 520],
      life: [700, 1400],
      size: [1.2, 3.4],
      color: [teal, "#a77bff", "#fff"],
      glow: 1.7,
      drift: 30,
    });
    const digits = fields.map((f) =>
      fx.burst({
        n: 16,
        x: f.box.x,
        y: f.box.y,
        from: { w: f.box.w + 14 * u, h: f.box.h },
        at: [FULL - 260, FULL + 260],
        angle: dir < 0 ? [-2.2, -0.9] : [0.9, 2.2],
        speed: [20, 130],
        life: [420, 900],
        size: [6, 11],
        end: 0.7,
        shape: "glyph",
        glyphs: [..."0123456789"],
        rot: 0,
        color: [teal, "#d8c9ff"],
        glow: 1.3,
        spin: 1.4,
      }),
    );
    const styles = fields.map((f) => {
      const s = getComputedStyle(f.el);
      return `font:${s.fontWeight} ${s.fontSize}/1 ${s.fontFamily};letter-spacing:${s.letterSpacing}`;
    });
    return (t) => {
      const front = seg(t, 80, FULL + 160, ease.io2),
        clear = seg(t, 1950, 3000, ease.io2);
      fx.full("fog", {
        a: [front, 0.93, 1, 1],
        b: [0, dir, 1.5 * (1 - clear), 0.8],
        c0: "#07040f",
        c1: "#4b3590",
        c2: teal,
        alpha: 1 - clear,
      });
      fx.parts(motes, { alpha: 1 - clear });
      fields.forEach((f, i) => {
        const at = FULL - 520 + Math.abs(f.box.y - seat.y) * 0.45,
          scramble = t > at && t < at + 900;
        fx.quad("glow", {
          x: f.box.x,
          y: f.box.y,
          w: f.box.w * 2 + 60 * u,
          h: f.box.h * 2 + 40 * u,
          a: [2.6, 0.55, 0.2],
          c0: "#fff",
          c1: teal,
          alpha: env(t, at, at + 200, at + 600, at + 960),
        });
        if (scramble) {
          fx.hide(f.el);
          const g = fx.node("scr" + i, "fx-counter", "span"),
            k = (t - at) / 900,
            tick = Math.floor(t / 46);
          // The caster's own copy resolves back to the truth; the victim's sinks into dashes.
          g.textContent = shown[i].replace(/[0-9]/g, (ch, j) =>
            victim
              ? k > 0.45 + j * 0.12
                ? "—"
                : String((tick * 7 + j * 3 + i) % 10)
              : k > 0.5 + j * 0.1
                ? ch
                : String((tick * 7 + j * 3 + i) % 10),
          );
          g.style.cssText = `left:${f.box.l}px;top:${f.box.y}px;${styles[i]};color:${teal};text-shadow:0 0 12px ${teal};opacity:${victim ? (1 - k * 0.5).toFixed(2) : 1}`;
        } else if (t > at + 900) {
          const g = fx.run.nodes.get("scr" + i);
          if (g) {
            g.remove();
            fx.run.nodes.delete("scr" + i);
          }
        }
        fx.parts(digits[i]);
      });
    };
  };

  // ==== SETTLEMENT: the winning hand, then every multiplier, on the real ledger ==

  const SUIT_LIGHT = {
    S: ["#e9f0ff", "#6f8dff"],
    C: ["#e2fff0", "#35d08a"],
    H: ["#ffe6ec", "#ff3f63"],
    D: ["#fff0e2", "#ff8a3a"],
  };
  const RANKS = "23456789TJQKA";
  const rankOf = (code) => RANKS.indexOf(code[1]);

  // Winning cards on screen, sorted low to high, grouped by rank.
  function winningCards(fx, codes) {
    const cards = codes
      .map((code) => ({ code, box: fx.box("settleCard:" + code), node: () => fx.el("settleCard:" + code) }))
      .filter((c) => !c.box.missing)
      .sort((a, b) => rankOf(a.code) - rankOf(b.code));
    const groups = new Map();
    cards.forEach((c) => {
      if (!groups.has(c.code[1])) groups.set(c.code[1], []);
      groups.get(c.code[1]).push(c);
    });
    return {
      cards,
      groups: [...groups.values()].sort((a, b) => b.length - a.length || rankOf(b[0].code) - rankOf(a[0].code)),
    };
  }
  const middle = (list) => ({
    x: list.reduce((s, c) => s + c.box.x, 0) / list.length,
    y: list.reduce((s, c) => s + c.box.y, 0) / list.length,
  });

  // One card answering: it rises out of the panel, flares and settles back.
  function rise(fx, card, at, { ms = 900, lift = 13, color, scale = 0.16 } = {}) {
    const box = card.box;
    return (t) => {
      const node = card.node();
      if (!node || t < at) return;
      const k = seg(t, at, at + 150, ease.out3) * (1 - seg(t, at + ms, at + ms + 360, ease.io2));
      if (k > 0.001)
        fx.pose(node, {
          translate: `0px ${(-lift * k * fx.u).toFixed(2)}px`,
          scale: (1 + scale * k).toFixed(4),
          zIndex: "5",
        });
      halo(fx, box, {
        color,
        power: 0.75 * k + pulse(t, at, 170) * 1.6,
        spread: 22,
        scale: 1 + scale * k,
        dy: -lift * k * fx.u,
      });
    };
  }

  // 协议 ×9 — each names its hand by how the real winning cards behave.
  const PROTOCOLS = {
    // 高牌: one card, one shaft of light, everything else in the dark.
    1: (fx, w, c) => {
      const top = w.cards[w.cards.length - 1],
        b = top.box,
        u = fx.u,
        up = rise(fx, top, 420, { ms: 1000, lift: 20, scale: 0.24, color: c[1] }),
        motes = fx.burst({
          n: 50,
          x: b.x,
          y: b.y - 60 * u,
          from: { w: b.w, h: 260 * u },
          at: [250, 1300],
          angle: [1.4, 1.75],
          speed: [10, 60],
          life: [500, 1100],
          size: [1, 3],
          color: ["#fff", c[1]],
          glow: 1.6,
        }),
        pop = hit(fx, b.x, b.y, 430, { size: 210, color: c[1], sparks: 22, speed: [120, 420], flash: 0 });
      return {
        hit: 430,
        draw: (t) => {
          const k = env(t, 160, 430, 1350, 1700);
          fx.full("dim", { a: [0.6 * k, b.h * 0.6, 160 * u, 0], b: [b.x, b.y, 0.8], c0: "#02030a" });
          fx.quad("beam", {
            x: b.x,
            y: b.t - 14 * u - fx.h * 0.44,
            w: b.w * 3.2,
            h: fx.h * 0.98,
            a: [4.4, 0.55, 0.5 + pulse(t, 430, 220), 0.8],
            b: [0.02],
            c0: "#fff",
            c1: c[1],
            alpha: k,
          });
          fx.quad("bar", {
            x: b.x,
            y: b.b + 8 * u,
            w: b.w * 5,
            h: 46 * u,
            a: [1.2 * k, 2 * u, 2, 0.4],
            c0: "#fff",
            c1: c[1],
          });
          fx.parts(motes, { alpha: k });
          up(t);
          pop(t);
        },
      };
    },
    // 对子: two of a kind throw an arc at each other and clap.
    2: (fx, w, c) => {
      const [a, b] = w.groups[0],
        m = middle([a, b]),
        u = fx.u,
        HIT = 560,
        clap = hit(fx, m.x, m.y, HIT, {
          size: 230,
          color: c[1],
          sparks: 40,
          speed: [160, 700],
          flash: 0.35,
          ring: 1.3,
        }),
        ra = rise(fx, a, 260, { color: c[1] }),
        rb = rise(fx, b, 330, { color: c[1] });
      return {
        hit: HIT,
        draw: (t) => {
          ra(t);
          rb(t);
          const k = env(t, 300, 420, 1150, 1450);
          if (k > 0)
            for (let i = 0; i < 2; i += 1)
              fx.ribbon(
                "bolt",
                fx.bolt(a.box.x, a.box.y, b.box.x, b.box.y, { key: i, jag: 0.12, rate: 20 }),
                (13 - i * 4) * u,
                { a: [1.1, 0.9, 1], c0: "#fff", c1: c[1], alpha: k * (i ? 0.7 : 1) },
              );
          clap(t);
          const r = seg(t, HIT, HIT + 200, ease.out3) * (1 - seg(t, 1200, 1500));
          [a, b].forEach((x) =>
            fx.quad("dial", {
              x: x.box.x,
              y: x.box.y - 13 * u,
              w: 170 * u,
              h: 170 * u,
              a: [56 * u, r, 2, 0.4],
              b: [2.4 * u, 0.9],
              c0: "#fff",
              c1: c[1],
              alpha: r,
            }),
          );
        },
      };
    },
    // 两对: two arcs, two colours, crossing.
    3: (fx, w, c) => {
      const [p, q] = w.groups,
        u = fx.u,
        m = middle([...p, ...q]),
        HIT = 820,
        cross = hit(fx, m.x, m.y, HIT, {
          size: 250,
          color: c[1],
          sparks: 40,
          speed: [160, 680],
          flash: 0.35,
          ring: 1.3,
        }),
        tones = [c[1], c[2]],
        rs = [...p, ...q].map((x, i) =>
          rise(fx, x, i < 2 ? 220 + i * 70 : 520 + i * 40, { color: tones[i < 2 ? 0 : 1], ms: 1000 }),
        );
      return {
        hit: HIT,
        draw: (t) => {
          rs.forEach((r) => r(t));
          [p, q].forEach((g, i) => {
            const k = env(t, 260 + i * 300, 360 + i * 300, 1350, 1650),
              bend = (i ? 1 : -1) * 70 * u,
              [a, b] = g;
            if (k <= 0) return;
            fx.ribbon(
              "energy",
              fx.curve(a.box.x, a.box.y, (a.box.x + b.box.x) / 2, (a.box.y + b.box.y) / 2 + bend, b.box.x, b.box.y, 30),
              15 * u,
              { a: [2.6, 0.7, 1.3, 0.4], c0: "#fff", c1: tones[i], alpha: k },
            );
            fx.ribbon("bolt", fx.bolt(a.box.x, a.box.y, b.box.x, b.box.y, { key: i * 7, jag: 0.1 }), 9 * u, {
              a: [0.9, 0.7, 1],
              c0: "#fff",
              c1: tones[i],
              alpha: k * 0.8,
            });
          });
          cross(t);
        },
      };
    },
    // 三条: three points close a triangle.
    4: (fx, w, c) => {
      const g = w.groups[0],
        m = middle(g),
        u = fx.u,
        HIT = 900,
        burst = hit(fx, m.x, m.y, HIT, {
          size: 280,
          color: c[1],
          sparks: 46,
          speed: [200, 740],
          flash: 0.22,
          ring: 1.3,
        }),
        rs = g.map((x, i) => rise(fx, x, 200 + i * 150, { color: c[1], ms: 1100 })),
        tri = [...g].sort(
          (a, b) => Math.atan2(a.box.y - m.y, a.box.x - m.x) - Math.atan2(b.box.y - m.y, b.box.x - m.x),
        );
      return {
        hit: HIT,
        draw: (t) => {
          rs.forEach((r) => r(t));
          const out = 1 - seg(t, 1450, 1750);
          tri.forEach((a, i) => {
            const b = tri[(i + 1) % 3],
              k = seg(t, 330 + i * 160, 560 + i * 160, ease.io2);
            if (k > 0)
              fx.line("laser", a.box.x, a.box.y, b.box.x, b.box.y, 15 * u, {
                a: [k, 1.2 + pulse(t, HIT, 200) * 2, 1 + pulse(t, HIT, 260) * 2, 0.4],
                c0: "#fff",
                c1: c[1],
                alpha: out,
              });
          });
          const d = seg(t, 760, 1100, ease.outBack);
          fx.quad("dial", {
            x: m.x,
            y: m.y,
            w: 330 * u * d,
            h: 330 * u * d,
            a: [92 * u * d, seg(t, 760, HIT), 3, 0.35],
            b: [3 * u, 1.1],
            c0: "#fff",
            c1: c[1],
            alpha: out * Math.min(1, d),
          });
          burst(t);
        },
      };
    },
    // 顺子: lightning climbs the ranks, one card after another.
    5: (fx, w, c) => {
      const list = w.cards,
        u = fx.u,
        STEP = 165,
        HIT = 260 + STEP * (list.length - 1),
        last = list[list.length - 1].box,
        end = hit(fx, last.x, last.y, HIT, {
          size: 260,
          color: c[1],
          sparks: 44,
          speed: [200, 760],
          flash: 0,
          ring: 1.3,
        }),
        rs = list.map((x, i) => rise(fx, x, 260 + i * STEP, { color: c[1], ms: 1250 - i * 100, lift: 8 + i * 4 })),
        pops = list.map((x, i) =>
          hit(fx, x.box.x, x.box.y, 260 + i * STEP, {
            size: 110,
            color: c[1],
            sparks: 10,
            speed: [120, 340],
            flash: 0,
            ring: 0.6,
          }),
        );
      return {
        hit: HIT,
        draw: (t) => {
          rs.forEach((r) => r(t));
          pops.forEach((p) => p(t));
          for (let i = 1; i < list.length; i += 1) {
            const a = list[i - 1].box,
              b = list[i].box,
              at = 260 + (i - 1) * STEP,
              k = env(t, at, at + 60, 1350, 1650);
            if (k > 0) {
              fx.ribbon("bolt", fx.bolt(a.x, a.y, b.x, b.y, { key: i, jag: 0.1, rate: 22 }), 13 * u, {
                a: [1.2 + pulse(t, at + 60, 120) * 2, 0.9, 1],
                c0: "#fff",
                c1: c[1],
                alpha: k,
              });
            }
          }
          end(t);
        },
      };
    },
    // 同花: one suit floods the panel in its own colour.
    6: (fx, w) => {
      const suit = w.cards[0]?.code[0] || "S",
        c = SUIT_LIGHT[suit],
        glyph = { S: "♠", H: "♥", C: "♣", D: "♦" }[suit],
        b = fx.box("settleBoard"),
        u = fx.u,
        HIT = 900,
        rs = w.cards.map((x) => rise(fx, x, 360 + ((x.box.x - b.l) / b.w) * 520, { color: c[1], ms: 1050 })),
        rain = fx.burst({
          n: 84,
          x: 0,
          y: 0,
          pos: () => {
            const k = fx.rand();
            return [b.l + k * b.w, b.b - fx.rand() * b.h * 0.5, null, 260 + k * 560 + fx.rand(120)];
          },
          angle: [-1.85, -1.3],
          speed: [60, 300],
          gravity: -20,
          drag: 1,
          life: [600, 1250],
          size: [7, 17],
          end: 0.8,
          shape: "glyph",
          glyphs: [glyph],
          rot: 0,
          spin: 0.5,
          color: c,
          glow: 1.5,
          drift: 14,
        }),
        end = hit(fx, b.x, b.y, HIT, {
          size: 320,
          color: c[1],
          sparks: 30,
          speed: [200, 740],
          squash: 1.8,
          flash: 0.2,
          ring: 1.2,
        });
      return {
        hit: HIT,
        draw: (t) => {
          const f = seg(t, 240, HIT, ease.io2),
            out = 1 - seg(t, 1350, 1700);
          fx.quad("scan", {
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            a: [f * 1.08, 0.7, 16 * u, 0.9],
            b: [0],
            c0: c[0],
            c1: c[1],
            alpha: out,
          });
          fx.quad("glow", {
            x: lerp(b.l, b.r, f),
            y: b.y,
            w: 260 * u,
            h: b.h * 1.9,
            a: [3, 1, 0],
            c0: "#fff",
            c1: c[1],
            alpha: out * (1 - seg(t, HIT, HIT + 160)),
          });
          fx.parts(rain);
          rs.forEach((r) => r(t));
          end(t);
          fx.quad("glow", {
            x: b.x,
            y: b.y,
            w: b.w * 1.4,
            h: b.h * 1.7,
            a: [2.2, 0.55, 0],
            c0: c[1],
            c1: c[1],
            alpha: pulse(t, HIT, 420),
          });
        },
      };
    },
    // 葫芦: a ring of three and a ring of two dock together.
    7: (fx, w, c) => {
      const [three, two] = w.groups,
        u = fx.u,
        A = middle(three),
        B = middle(two),
        m = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 },
        HIT = 1060,
        dock = hit(fx, m.x, m.y, HIT, {
          size: 330,
          color: c[1],
          sparks: 60,
          speed: [220, 860],
          flash: 0.28,
          ring: 1.4,
        }),
        rs = [...three, ...two].map((x, i) =>
          rise(fx, x, i < 3 ? 200 + i * 90 : 520 + (i - 3) * 90, { color: i < 3 ? c[1] : c[2], ms: 1200 }),
        );
      return {
        hit: HIT,
        draw: (t) => {
          rs.forEach((r) => r(t));
          const go = seg(t, 760, HIT, ease.in3),
            out = 1 - seg(t, 1550, 1850),
            spin = t / 900;
          [
            [A, 3, c[1], 200],
            [B, 2, c[2], 520],
          ].forEach(([p, n, tone, at]) => {
            const k = seg(t, at + 100, at + 420, ease.outBack),
              x = lerp(p.x, m.x, go),
              y = lerp(p.y, m.y, go),
              R = (n === 3 ? 118 : 76) * u * k;
            if (k <= 0) return;
            fx.quad("dial", {
              x,
              y,
              w: R * 3.2,
              h: R * 3.2,
              a: [R, seg(t, at + 100, at + 460), n * 4, n === 3 ? 0.3 : -0.45],
              b: [(n === 3 ? 4 : 3.2) * u, 1.15 + pulse(t, HIT, 300) * 1.6],
              c0: "#fff",
              c1: tone,
              alpha: out,
            });
            for (let i = 0; i < n; i += 1) {
              const a = spin * (n === 3 ? 1 : -1.6) + (i / n) * TAU;
              fx.quad("glow", {
                x: x + Math.cos(a) * R,
                y: y + Math.sin(a) * R,
                w: 66 * u,
                h: 66 * u,
                a: [5, 1.8, 0.1],
                c0: "#fff",
                c1: tone,
                alpha: out,
              });
            }
          });
          [...three, ...two].forEach((x, i) => {
            const k = env(t, 700, 860, HIT, HIT + 120);
            fx.line("thread", x.box.x, x.box.y, m.x, m.y, 7 * u, {
              a: [1.03, 0, 1, 0],
              c0: "#fff",
              c1: i < 3 ? c[1] : c[2],
              alpha: k,
            });
          });
          dock(t);
          fx.shake(HIT, 6, 150);
        },
      };
    },
    // 四条: four pillars go up and the panel feels it.
    8: (fx, w, c) => {
      const g = w.groups[0],
        u = fx.u,
        HIT = 960,
        m = middle(g),
        rs = g.map((x, i) => rise(fx, x, 200 + i * 170, { color: c[1], ms: 1500 - i * 130, lift: 18, scale: 0.2 })),
        boom = hit(fx, m.x, m.y, HIT, {
          size: 420,
          color: c[1],
          sparks: 70,
          speed: [260, 1040],
          squash: 1.6,
          flash: 0.25,
          ring: 1.4,
        }),
        dust = fx.burst({
          n: 110,
          x: m.x,
          y: m.y,
          pos: (i) => {
            const b = g[i % g.length].box;
            return [
              b.x + fx.rand(-0.6, 0.6) * b.w,
              b.b - fx.rand(b.h),
              null,
              200 + (i % g.length) * 170 + fx.rand(700),
            ];
          },
          angle: [-1.72, -1.42],
          speed: [220, 760],
          drag: 1.2,
          life: [420, 900],
          size: [1.4, 3.4],
          shape: "spark",
          stretch: 26,
          color: ["#fff", c[1], c[2]],
          glow: 2,
        });
      return {
        hit: HIT,
        draw: (t) => {
          const out = 1 - seg(t, 1650, 1950);
          g.forEach((x, i) => {
            const at = 200 + i * 170,
              k = seg(t, at, at + 170, ease.out3),
              b = x.box;
            if (k <= 0) return;
            fx.quad("beam", {
              x: b.x,
              y: b.t - 10 * u - fx.h * 0.44 * k,
              w: b.w * 2.4,
              h: fx.h * 0.98 * k,
              a: [5, 0.6, 0.55 + pulse(t, at, 160) * 1.6 + pulse(t, HIT, 260) * 1.4, 0],
              b: [0.03],
              c0: "#fff",
              c1: c[1],
              alpha: out,
            });
            fx.quad("ring", {
              x: b.x,
              y: b.b,
              w: 210 * u,
              h: 90 * u,
              a: [0.2 + seg(t, at, at + 420, ease.out3) * 0.7, 0.12, 0.04, 1.2],
              b: [0, 1],
              c0: "#fff",
              c1: c[1],
              alpha: 1 - seg(t, at, at + 460),
            });
            fx.shake(at, 4, 90);
          });
          fx.parts(dust, { alpha: out });
          rs.forEach((r) => r(t));
          boom(t);
          fx.shake(HIT, 12, 200);
        },
      };
    },
    // 同花顺: a serpent of light threads all five and crowns the last.
    9: (fx, w, c) => {
      const list = w.cards,
        u = fx.u,
        suit = SUIT_LIGHT[list[0]?.code[0] || "S"],
        HIT = 1240,
        pts = list.map((x) => x.box),
        last = pts[pts.length - 1],
        rs = list.map((x, i) =>
          rise(fx, x, 260 + i * 210, { color: i % 2 ? suit[1] : c[1], ms: 1700 - i * 190, lift: 16, scale: 0.2 }),
        );
      const path = [];
      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i],
          b = pts[i + 1],
          s = i % 2 ? 1 : -1;
        for (let j = 0; j <= 18; j += 1) {
          const k = j / 18,
            wv = Math.sin(k * Math.PI) * 44 * u * s;
          path.push(lerp(a.x, b.x, k), lerp(a.y, b.y, k) + wv);
        }
      }
      const nodes = path.length / 2,
        crown = hit(fx, last.x, last.y, HIT, {
          size: 440,
          color: c[1],
          hot: "#fffbe2",
          sparks: 90,
          speed: [260, 1100],
          flash: 0,
          ring: 1.4,
        }),
        stars = fx.burst({
          n: 90,
          x: last.x,
          y: last.y,
          at: [HIT, HIT + 380],
          speed: [60, 620],
          gravity: 90,
          drag: 1.9,
          life: [700, 1500],
          size: [4, 13],
          shape: "glint",
          color: ["#fff", c[1], suit[1], c[2]],
          glow: 1.8,
          spin: 2,
        });
      return {
        hit: HIT,
        draw: (t) => {
          rs.forEach((r) => r(t));
          const head = seg(t, 200, HIT, ease.io2),
            tail = seg(t, 760, 1750, ease.in2) * 0.9,
            out = 1 - seg(t, 1800, 2150);
          const a = Math.floor(tail * (nodes - 1)),
            b = Math.max(a + 2, Math.ceil(head * (nodes - 1)));
          if (head > 0.01) {
            const cut = path.slice(a * 2, (b + 1) * 2);
            fx.ribbon("energy", cut, (k) => (6 + 20 * k) * u, {
              a: [3.4, 0.8, 1.6, 0],
              c0: "#fff",
              c1: c[1],
              alpha: out,
            });
            fx.ribbon("energy", cut, (k) => (16 + 34 * k) * u, {
              a: [2.2, 1, 0.2, 0.2],
              c0: "#fff",
              c1: suit[1],
              alpha: out * 0.6,
            });
            const hx = path[b * 2] ?? last.x,
              hy = path[b * 2 + 1] ?? last.y;
            if (t < HIT)
              fx.quad("flash", {
                x: hx,
                y: hy,
                w: 200 * u,
                h: 200 * u,
                a: [0.45, 0.6, 0.9, t / 300],
                c0: "#fff",
                c1: c[1],
              });
          }
          fx.quad("flash", {
            x: last.x,
            y: last.y,
            w: 900 * u,
            h: 900 * u,
            a: [0, 0.9, 0.4, t / 2600],
            c0: "#fff6d8",
            c1: c[1],
            alpha: env(t, HIT, HIT + 60, HIT + 300, HIT + 900),
          });
          crown(t);
          fx.parts(stars);
          fx.shake(HIT, 9, 190);
        },
      };
    },
  };
  const PROTOCOL_MS = { 1: 1500, 2: 1500, 3: 1650, 4: 1700, 5: 1750, 6: 1700, 7: 1900, 8: 2000, 9: 2150 };
  const PROTOCOL_COLORS = {
    1: ["#fff", "#cfe0ff", "#7fa6ff"],
    2: ["#fff", "#4fd8ff", "#7d8bff"],
    3: ["#fff", "#4fd8ff", "#ff5fd0"],
    4: ["#fff", "#5dffc0", "#4fd8ff"],
    5: ["#fff", "#ffd24a", "#ff8a3a"],
    6: ["#fff", "#ff4f7a", "#ff9a5a"],
    7: ["#fff", "#c07bff", "#4fd8ff"],
    8: ["#fff", "#ff7a2a", "#ffd24a"],
    9: ["#fff", "#ffd24a", "#ff5fd0"],
  };

  // How long the ledger needs. The client asks before it schedules the event.
  const BEAT = 640,
    TAIL = 760;
  function settlementMs(settlement) {
    const effects = settlement?.effects || [],
      showdown = effects.some((e) => /^PROTOCOL_/.test(e.skillId)) ? PROTOCOL_MS[settlement.category] || 1500 : 0;
    return showdown + Math.max(1, effects.length) * BEAT + TAIL;
  }

  // Each multiplier strikes the running total in its own material.
  const STRIKES = {
    BLOOD_BATTLE: (fx, s, at) => {
      const u = fx.u,
        drops = fx.burst({
          n: 40,
          x: s.x,
          y: s.y,
          at: [at, at + 40],
          angle: [-2.9, -0.24],
          speed: [140, 640],
          gravity: 1300,
          life: [420, 860],
          size: [2, 6],
          end: 0.6,
          shape: "drop",
          color: ["#d3123b", "#8f0a24"],
          solid: 1,
          fade: [0.02, 0.8],
        });
      return {
        color: "#ff2d4f",
        c0: "#fffaf4",
        c1: "#ffb0a4",
        draw: (t) => {
          const k = seg(t, at - 110, at + 10, ease.out2),
            tail = seg(t, at + 30, at + 360, ease.in2) * 1.35;
          if (k > 0 && tail < 1.35)
            fx.quad("slash", {
              x: s.x,
              y: s.y,
              w: 560 * u,
              h: 130 * u,
              rot: -0.42,
              a: [k * 1.06, 0.34, tail, 0.5],
              b: [0.3, 0.14],
              c0: "#fff",
              c1: "#ff2d4f",
              c2: "#ff9db0",
            });
          const f = env(t, at, at + 120, at + 420, at + 680);
          fx.quad("pool", {
            x: s.x,
            y: s.y,
            w: 340 * u,
            h: 210 * u,
            a: [66 * u, 0, 1, 0.9],
            b: [Math.max(0.05, f), 1.7],
            c0: "#ffc9c4",
            c1: "#c40a22",
            c2: "#2c0007",
            alpha: f,
          });
          fx.parts(drops);
        },
      };
    },
    DESPERATION: (fx, s, at) => ({
      color: "#ff6a1a",
      c0: "#fffbe8",
      c1: "#ffd060",
      draw: (t) => {
        const u = fx.u,
          f = env(t, at - 20, at + 110, at + 380, at + 700),
          h = 170 * u * (0.8 + pulse(t, at, 200) * 0.6);
        if (f > 0)
          fx.quad("fire", {
            x: s.x,
            y: s.y + 26 * u - h / 2,
            w: 300 * u,
            h,
            a: [0.98 * f, 0.85, 90 * u, 1],
            b: [0.5, 0.12, 0.7, 0.16],
            c0: "#ffd98a",
            c1: "#ff6a1a",
            c2: "#a30f1c",
            alpha: Math.min(1, f * 2),
          });
      },
    }),
    DEAD_END: (fx, s, at) => {
      const u = fx.u,
        b = fx.box("settlePanel");
      return {
        color: "#ff5a1f",
        c0: "#fff6e2",
        c1: "#ffc27a",
        draw: (t) => {
          const k = seg(t, at, at + 260, ease.out3),
            out = 1 - seg(t, at + 420, at + 760);
          if (k > 0 && out > 0)
            fx.quad("cracks", {
              x: b.x,
              y: b.y,
              w: b.w - 6,
              h: b.h - 6,
              a: [70 * u, k * 420 * u, 1.6, 0.42 * out],
              b: [9999, 0, s.x, s.y],
              c: [pulse(t, at, 220) * 1.8],
              c0: "#ffdca0",
              c1: "#ff5a1f",
              c2: "#050206",
              alpha: out,
            });
          fx.shake(at, 8, 130);
        },
      };
    },
    DEFENSE: (fx, s, at) => ({
      color: "#3fa9ff",
      c0: "#f4fcff",
      c1: "#a9e2ff",
      half: true,
      draw: (t) => {
        const u = fx.u,
          k = seg(t, at - 240, at - 20, ease.out3),
          c = seg(t, at + 380, at + 660),
          age = clamp((t - at) / 460);
        if (k > 0 && c < 1)
          fx.quad("hex", {
            x: s.x,
            y: s.y,
            w: 330 * u,
            h: 128 * u,
            a: [22 * u, k, 0.3, 0.8],
            b: [0, 0, age, t > at ? 1.5 : 0],
            c: [20 * u, c],
            c0: "#ecfbff",
            c1: "#2f9dff",
          });
      },
    }),
    PROBE: (fx, s, at) => {
      const u = fx.u,
        coins = fx.burst({
          n: 22,
          x: s.x,
          y: s.y,
          at: [at, at + 50],
          angle: [-2.7, -0.44],
          speed: [180, 560],
          gravity: 1400,
          life: [520, 900],
          size: [7, 11],
          end: 1,
          shape: "chip",
          color: ["#ffc93e", "#f0a51f", "#ffe08a"],
          solid: 1,
          glow: 1,
          spin: 14,
          fade: [0.02, 0.85],
        });
      return {
        color: "#ffb52e",
        c0: "#fffdf0",
        c1: "#ffe08a",
        draw: (t) => {
          const k = seg(t, at - 200, at, ease.in3),
            out = 1 - seg(t, at + 340, at + 620),
            a = -0.5,
            L = 120 * u,
            x = lerp(s.x + 420 * u, s.x + 62 * u, k),
            y = lerp(s.y - 230 * u, s.y - 34 * u, k),
            w = t > at ? Math.sin((t - at) / 21) * pulse(t, at, 170) * 0.2 : 0;
          if (k > 0)
            fx.quad("blade", {
              x,
              y,
              w: L,
              h: 24 * u,
              rot: Math.PI + a + w,
              a: [0.8, seg(t, at, at + 400), 0],
              c0: "#fffdf0",
              c1: "#e2a93a",
              c2: "#ffb52e",
              alpha: Math.min(1, k * 3) * out,
            });
          fx.parts(coins);
        },
      };
    },
    PROTOCOL: (fx, s, at) => ({
      color: "#ffc93e",
      c0: "#fffdf0",
      c1: "#ffe08a",
      draw: (t) => {
        const u = fx.u;
        fx.quad("flash", {
          x: s.x,
          y: s.y,
          w: 520 * u,
          h: 520 * u,
          a: [0, 0.5, 0.5, t / 2000],
          c0: "#fff6d8",
          c1: "#ffb52e",
          alpha: env(t, at, at + 50, at + 200, at + 620),
        });
      },
    }),
  };

  S.SETTLEMENT = (fx) => {
    const u = fx.u,
      st = fx.data.settlement || {},
      effects = st.effects || [],
      ledger = fx.box("settleLedger"),
      total = fx.box("settleTotal"),
      panel = fx.box("settlePanel");
    const protocol = effects.find((e) => /^PROTOCOL_/.test(e.skillId)),
      category = Number(st.category) || 1,
      cards = protocol ? winningCards(fx, st.cards || []) : null;
    const colors =
      category === 6 && cards?.cards[0]
        ? ["#fff", ...SUIT_LIGHT[cards.cards[0].code[0]].slice().reverse()]
        : PROTOCOL_COLORS[category] || PROTOCOL_COLORS[1];
    // A hand whose cards are not all on screen (reconnect, hidden) still gets its multiplier.
    const need = { 1: 1, 2: 2, 3: 4, 4: 3, 5: 5, 6: 5, 7: 5, 8: 4, 9: 5 }[category] || 1,
      big =
        cards &&
        cards.cards.length >= need &&
        (category === 1 ||
          category === 5 ||
          category === 6 ||
          category === 9 ||
          cards.groups[0].length >= Math.min(4, { 2: 2, 3: 2, 4: 3, 7: 3, 8: 4 }[category] || 1));
    const show = big ? PROTOCOLS[category](fx, cards, colors) : null,
      showMs = protocol ? PROTOCOL_MS[category] || 1500 : 0;
    const spot = ledger.missing
        ? { x: panel.x, y: panel.y }
        : {
            x: fx.mobile ? ledger.x + ledger.w * 0.24 : ledger.x + ledger.w * 0.12,
            y: ledger.y + (total.missing ? 0 : -(ledger.b - total.t) * 0.34),
          },
      target = total.missing ? spot : total;
    const beats = effects.map((e, i) => {
      const id = /^PROTOCOL_/.test(e.skillId) ? "PROTOCOL" : e.skillId,
        at = showMs + 210 + i * BEAT,
        make = STRIKES[id] || STRIKES.PROTOCOL,
        strike = make(fx, spot, at),
        text = e.amount ? "+" + e.amount : Number(e.factor) < 1 ? "½" : "×" + (Number(e.factor) || 2);
      return {
        ...e,
        at,
        strike,
        label: fx.label(text, { size: 96, font: "digit" }),
        blow: hit(fx, spot.x, spot.y, at, {
          size: 190,
          color: strike.color,
          sparks: 30,
          speed: [200, 640],
          gravity: 460,
          ring: 1,
          flash: 0.16,
        }),
        land: hit(fx, target.x, target.y, at + 430, {
          size: 110,
          color: strike.color,
          sparks: 14,
          speed: [60, 280],
          angle: [-2.9, -0.24],
          gravity: 420,
          ring: 0.6,
          flash: 0.45,
        }),
        send: comet(fx, spot, target, { bend: 0.1, color: strike.color, width: 8 }),
      };
    });
    const run = Array.isArray(st.running) ? st.running : null,
      node = fx.el("settleTotal"),
      final = node ? String(node.textContent || "") : "",
      style = node ? getComputedStyle(node) : null,
      digits = run && /\d+/.test(final),
      place = node ? textPlace(node) : null,
      endAt = beats.length ? beats[beats.length - 1].at + 430 : 0;
    fx.resultAt = beats[0]?.at || 0;
    beats.forEach((b) => fx.hitstop(b.at, 45));
    return (t) => {
      if (show && t < showMs + 200) show.draw(t);
      beats.forEach((b) => {
        if (t < b.at - 260 || t > b.at + 1100) return;
        // The matching ledger line lights as its effect is applied.
        const line = b.step == null ? null : fx.box("settleStep:" + b.step),
          g = env(t, b.at - 160, b.at, b.at + 380, b.at + 720);
        if (line && !line.missing) {
          fx.quad("bar", {
            x: line.x,
            y: line.y,
            w: line.w * 1.05,
            h: line.h * 3,
            a: [0.75, 2.2 * u, 0.9, 1],
            c0: "#fff",
            c1: b.strike.color,
            alpha: g,
          });
          fx.pose(fx.el("settleStep:" + b.step), { color: b.strike.c1, translate: `${(6 * g * u).toFixed(1)}px 0px` });
        }
        b.strike.draw(t);
        b.blow(t);
        const s = seg(t, b.at - 60, b.at + 120, ease.outBack),
          go = seg(t, b.at + 330, b.at + 450, ease.in3);
        if (s > 0 && go < 1)
          fx.text(b.label, {
            x: lerp(spot.x, target.x, go),
            y: lerp(spot.y, target.y, go),
            scale: lerp(2.4, 1, s) * (1 - go * 0.72),
            a: [1, 0, seg(t, b.at + 40, b.at + 420), 0.8 + pulse(t, b.at, 160) * 1.2],
            c0: b.strike.c0,
            c1: b.strike.c1,
            c2: b.strike.color,
            c: [1, 0.85],
            alpha: Math.min(1, s * 1.6) * (1 - go * 0.6),
          });
        b.send(go * 1.35);
        b.land(t);
      });
      // The total climbs with every hit and ends on the number the server sent.
      if (digits && t < endAt + 200) {
        const done = beats.filter((b) => t >= b.at + 430).length,
          value = t >= endAt ? null : run[Math.min(done, run.length - 1)],
          g = fx.node("total", "fx-counter", "span"),
          k = beats.reduce((m, b) => Math.max(m, pulse(t, b.at + 430, 130)), 0);
        fx.hide(fx.el("settleTotal"));
        g.textContent = value == null ? final : final.replace(/\d+(?!.*\d)/, String(value));
        g.style.cssText = `${place.centred ? `left:${total.x}px;translate:-50% -50%;transform-origin:50% 50%` : `left:${total.l + place.inset}px`};top:${total.y}px;font:${style.fontWeight} ${style.fontSize}/1 ${style.fontFamily};letter-spacing:${style.letterSpacing};color:${done ? beats[done - 1].strike.c1 : style.color};scale:${(1 + 0.5 * k).toFixed(3)}`;
      } else fx.drop("total");
    };
  };

  // ==== ENDGAME: runs in its own overlay, outside the ordinary manager ===========

  const GOLD_END = { rim: "#fff3c8", glow: "#ffae33", deep: "#c2360c", word: ["#fff8dc", "#ffb63f", "#ff7a14"] };
  const BLOOD_END = { rim: "#ffd9cc", glow: "#ff1d24", deep: "#7a0008", word: ["#fff4ee", "#ff6a58", "#ff0f1c"] };

  // Two half-words set as one, or stacked when a long word meets a narrow screen.
  function setWords(fx, words, size, c) {
    const la = fx.label(words[0], { size }),
      lb = fx.label(words[1], { size }),
      pad = size * fx.u * 0.84,
      wa = la.w - pad,
      wb = lb.w - pad,
      gap = size * fx.u * 0.05,
      total = wa + wb + gap,
      k = Math.min(1, (fx.w * 0.86) / total);
    return {
      la,
      lb,
      k,
      a: { x: c.x + (-total / 2 + wa / 2) * k, y: c.y },
      b: { x: c.x + (total / 2 - wb / 2) * k, y: c.y },
    };
  }

  function slam(fx, label, x, y, at, p, { scale = 1, from = 3.1, cut = null } = {}) {
    return (t, split = 0) => {
      const s = seg(t, at - 110, at + 30, ease.in3),
        set = pulse(t, at + 30, 170);
      if (s <= 0) return;
      const draw = (side) => {
        const ox = side ? Math.cos(cut) * split * side : 0,
          oy = side ? Math.sin(cut) * split * side : 0;
        fx.text(label, {
          x: x + ox,
          y: y + oy,
          scale: scale * lerp(from, 1, s) * (1 + set * 0.05),
          a: [1, 0, seg(t, at + 260, at + 1300), 0.95 + set * 2.6],
          b: side ? [cut, 0, side] : [0, 0, 0],
          c0: p.word[0],
          c1: p.word[1],
          c2: p.word[2],
          c: [1, 0.35],
          alpha: Math.min(1, s * 1.5),
        });
      };
      if (split) {
        draw(-1);
        draw(1);
      } else draw(0);
    };
  }

  // 终局 — the table's light goes out, the moon closes over the last sun, and the
  // word is struck across it. Ends on a frame that can hold for as long as needed.
  S.ENDGAME_DECLARE = (fx) => {
    const u = fx.u,
      p = fx.data.execution ? BLOOD_END : GOLD_END,
      c = { x: fx.w / 2, y: fx.h * (fx.mobile ? 0.44 : 0.46) },
      R = Math.min(fx.w * 0.27, fx.h * 0.2, 210 * u),
      DARK = 520,
      TOTAL = 1040,
      words = fx.data.words || ["终", "局"],
      A = 1300,
      B = 1520;
    fx.hitstop(TOTAL, 90);
    const set = setWords(fx, words, 172, c),
      pa = set.a,
      pb = set.b,
      wa = slam(fx, set.la, pa.x, pa.y, A, p, { scale: set.k }),
      wb = slam(fx, set.lb, pb.x, pb.y, B, p, { scale: set.k });
    const ha = hit(fx, pa.x, pa.y, A + 20, {
        size: 330,
        color: p.glow,
        hot: p.rim,
        sparks: 46,
        speed: [240, 1100],
        gravity: 700,
        flash: 0.42,
      }),
      hb = hit(fx, pb.x, pb.y, B + 20, {
        size: 380,
        color: p.glow,
        hot: p.rim,
        sparks: 60,
        speed: [260, 1250],
        gravity: 700,
        flash: 0.42,
      });
    const embers = fx.burst({
        n: 150,
        x: c.x,
        y: fx.h * 1.02,
        from: { w: fx.w * 1.1, h: 60 },
        at: [TOTAL, 2500],
        angle: [-1.85, -1.3],
        speed: [120, 520],
        gravity: -30,
        drag: 0.6,
        life: [1100, 2400],
        size: [1.2, 3.6],
        color: [p.rim, p.glow, p.deep],
        glow: 2,
        drift: 26,
      }),
      infall = fx.spiral({
        n: 170,
        x: c.x,
        y: c.y,
        r0: [R * 2.2, Math.max(fx.w, fx.h) * 0.75],
        r1: [R * 0.9, R * 1.1],
        flat: 0.8,
        turns: [0.25, 0.7],
        at: [60, TOTAL - 320],
        life: [420, 900],
        size: [1.2, 3.6],
        color: ["#fff", p.glow, "#8fb4ff"],
        glow: 1.7,
        stretch: 18,
        shape: "spark",
        fade: [0.25, 0.95],
      });
    return (t) => {
      const night = seg(t, 0, DARK, ease.io2),
        lit = seg(t, TOTAL, TOTAL + 260, ease.out3),
        breathe = 1 + 0.05 * Math.sin(t / 420);
      fx.full("dim", {
        a: [0.965 * night, 0, Math.max(fx.w, fx.h) * lerp(1.25, 0.28, night), lerp(0.1, 1, seg(t, 160, DARK + 200))],
        b: [c.x, c.y, 1],
        c0: fx.data.execution ? "#060002" : "#040205",
      });
      fx.parts(infall);
      // The last sun, then the disc that takes it.
      const cover = seg(t, 380, TOTAL, ease.io2),
        sun = seg(t, 200, 460, ease.out3) * (1 - seg(t, TOTAL - 40, TOTAL + 60)),
        mx = c.x + (1 - cover) * R * 2.5,
        my = c.y - (1 - cover) * R * 0.7;
      if (sun > 0) {
        fx.quad("glow", {
          x: c.x,
          y: c.y,
          w: R * 8,
          h: R * 8,
          a: [5, 1.1, 0],
          c0: p.rim,
          c1: p.glow,
          alpha: sun * (1 - cover * 0.6),
        });
        fx.quad("disc", {
          x: c.x,
          y: c.y,
          w: R * 2.1,
          h: R * 2.1,
          a: [R * 0.985, 0.55, 0.5],
          c0: "#fffdf2",
          c1: p.glow,
          alpha: sun,
        });
      }
      fx.quad("eclipse", {
        x: t < TOTAL ? mx : c.x,
        y: t < TOTAL ? my : c.y,
        w: R * 9,
        h: R * 9,
        a: [
          R,
          (1.05 + pulse(t, TOTAL, 320) * 1.6 + pulse(t, B, 240) * 0.7) * breathe,
          t / 60000,
          Math.max(0.0001, lit),
        ],
        b: [pulse(t, TOTAL - 60, 260) * 1.3, 0, 0, 0],
        c0: p.rim,
        c1: p.glow,
        c2: p.deep,
        alpha: seg(t, 330, 480),
      });
      if (t > TOTAL) {
        const k = seg(t, TOTAL, TOTAL + 900, ease.out3);
        if (k < 1)
          fx.quad("ring", {
            x: c.x,
            y: c.y,
            w: Math.max(fx.w, fx.h) * 1.7,
            h: Math.max(fx.w, fx.h) * 1.7,
            a: [0.1 + k * 0.85, 0.07, 0.02, 1.4],
            b: [0, 1],
            c0: p.rim,
            c1: p.glow,
            alpha: 1 - k,
          });
        fx.quad("bar", {
          x: c.x,
          y: c.y,
          w: fx.w * 1.5,
          h: 260 * u,
          a: [1.7 * pulse(t, TOTAL, 420) + 0.12, 3 * u, 1.1, 0.3],
          c0: p.rim,
          c1: p.glow,
        });
        fx.full("glow", { a: [1.4, 0.55, 0], c0: p.glow, c1: p.deep, alpha: pulse(t, TOTAL, 210) });
      }
      fx.parts(embers);
      wa(t);
      wb(t);
      ha(t);
      hb(t);
      fx.shake(TOTAL, 9, 200);
      fx.shake(A, 13, 140);
      fx.shake(B, 17, 190);
    };
  };

  // 斩杀 — one stroke through the eclipse. The sun, the dark and the word all part
  // along the same line and stay parted.
  S.ENDGAME_KILL = (fx) => {
    const u = fx.u,
      p = BLOOD_END,
      c = { x: fx.w / 2, y: fx.h * (fx.mobile ? 0.44 : 0.46) },
      R = Math.min(fx.w * 0.27, fx.h * 0.2, 210 * u),
      CUT = 560,
      ang = -0.3,
      words = fx.data.words || ["斩", "杀"],
      A = 1060,
      B = 1290,
      far = Math.hypot(fx.w, fx.h);
    fx.hitstop(CUT, 170);
    const set = setWords(fx, words, 188, c),
      pa = set.a,
      pb = set.b,
      wa = slam(fx, set.la, pa.x, pa.y, A, p, { cut: ang, scale: set.k }),
      wb = slam(fx, set.lb, pb.x, pb.y, B, p, { cut: ang, scale: set.k });
    const ha = hit(fx, pa.x, pa.y, A + 20, {
        size: 340,
        color: p.glow,
        hot: p.rim,
        sparks: 50,
        speed: [260, 1200],
        gravity: 800,
        flash: 0.42,
      }),
      hb = hit(fx, pb.x, pb.y, B + 20, {
        size: 420,
        color: p.glow,
        hot: p.rim,
        sparks: 70,
        speed: [280, 1400],
        gravity: 800,
        flash: 0.42,
      });
    const along = (k) => [c.x + Math.cos(ang) * k * far * 0.5, c.y + Math.sin(ang) * k * far * 0.5],
      spray = fx.burst({
        n: 190,
        x: c.x,
        y: c.y,
        pos: () => {
          const q = along(fx.rand(-1, 1));
          return [q[0], q[1], ang + ((fx.rand() < 0.5 ? -1 : 1) * Math.PI) / 2, CUT + fx.rand(60)];
        },
        spread: 0.7,
        speed: [160, 1300],
        gravity: 560,
        drag: 2,
        life: [340, 1200],
        shape: "spark",
        stretch: 34,
        size: [1.5, 3.8],
        color: ["#fff", "#ffb0a4", p.glow],
        glow: 2.4,
      });
    const ash = fx.burst({
      n: 120,
      x: c.x,
      y: c.y,
      from: { w: fx.w, h: fx.h },
      at: [CUT, 2500],
      angle: [-2, -1.1],
      speed: [20, 130],
      gravity: -16,
      life: [900, 2000],
      size: [2, 6],
      shape: "ash",
      color: ["#ff6a52", "#8d1a20", "#d9c8c4"],
      glow: 1.1,
      solid: 0.5,
      spin: 3,
    });
    return (t) => {
      const night = seg(t, 0, 260),
        part = seg(t, CUT + 20, CUT + 420, ease.out5) * 46 * u + seg(t, CUT + 420, 2700) * 9 * u,
        beat = pulse(t, 90, 120) + pulse(t, 300, 120);
      fx.full("dim", { a: [0.97 * night, 0, 1, 1], b: [c.x, c.y, 1], c0: "#050001" });
      fx.quad("eclipse", {
        x: c.x,
        y: c.y,
        w: R * 9,
        h: R * 9,
        a: [R * (1 + beat * 0.03), 0.9 + beat * 0.6 + pulse(t, CUT, 300) * 1.4, t / 60000, 1],
        b: [0, t > CUT ? part : 0, ang, 0],
        c0: p.rim,
        c1: p.glow,
        c2: p.deep,
        alpha: seg(t, 0, 160),
      });
      // The wound: a blinding seam that narrows but never closes.
      if (t > CUT - 90) {
        const k = seg(t, CUT - 90, CUT, ease.in2),
          q0 = along(-1),
          q1 = along(lerp(-1, 1, k)),
          hold = 0.34 + pulse(t, CUT, 260) * 2.6;
        fx.line("laser", q0[0], q0[1], q1[0], q1[1], (20 + pulse(t, CUT, 200) * 60) * u, {
          a: [1, 1.4 * hold + 0.4, 1.2 * hold, 0],
          c0: "#fff",
          c1: p.glow,
          steps: 20,
        });
        if (t < CUT + 500)
          fx.quad("slash", {
            x: c.x,
            y: c.y,
            w: far * 1.1,
            h: 340 * u,
            rot: ang,
            a: [k * 1.06, 0.3, seg(t, CUT + 30, CUT + 480, ease.in2) * 1.35, 0.6],
            b: [0.4, 0.1],
            c0: "#fff",
            c1: p.glow,
            c2: "#ffb0a4",
          });
      }
      fx.full("glow", { a: [0.6, 1.2, 0.5], c0: "#fff", c1: p.glow, alpha: pulse(t, CUT, 70) });
      fx.parts(spray);
      fx.parts(ash);
      wa(t, t > A + 30 ? seg(t, A + 30, A + 200, ease.out3) * 9 * u : 0.001);
      wb(t, t > B + 30 ? seg(t, B + 30, B + 200, ease.out3) * 9 * u : 0.001);
      ha(t);
      hb(t);
      fx.shake(CUT, 22, 220);
      fx.shake(A, 14, 140);
      fx.shake(B, 20, 220);
    };
  };

  const PROTOCOL = /^PROTOCOL_/;
  // ==== ONLY AT THE MULTIPLAYER TABLE ============================================

  // 压轴 — the turn runs round the whole table as a light, passes everybody by, and
  // comes to rest on the caster: a curtain of light drops there and stays lit.
  S.LAST_ACT = (fx) => {
    const u = fx.u,
      me = mine(fx, "Panel"),
      mid = fx.box("center"),
      REST = 1500;
    fx.resultAt = REST;
    fx.hitstop(REST, 70);
    const cx = mid.x,
      cy = lerp(mid.y, fx.h / 2, 0.4),
      rx = Math.max(160 * u, Math.abs(me.x - cx), fx.w * 0.3),
      ry = Math.max(120 * u, Math.abs(me.y - cy), fx.h * 0.24),
      home = Math.atan2((me.y - cy) / ry, (me.x - cx) / rx),
      at = (k) => {
        // One lap clockwise that ends on the caster; the circle tightens onto the seat itself.
        const a = home - TAU * (1 - k),
          near2 = seg(k, 0.86, 1, ease.io2);
        return [lerp(cx + Math.cos(a) * rx, me.x, near2), lerp(cy + Math.sin(a) * ry, me.y, near2)];
      };
    const dim = hush(fx, 0.5, me, { radius: 130, soft: 460, color: "#0a0312" }),
      land = hit(fx, me.x, me.y, REST, { size: 210, color: "#ff8fd0", hot: "#fff2fb", sparks: 30, speed: [90, 460], gravity: 200 });
    const dust = fx.burst({
      n: 34, x: me.x, y: me.y - 60 * u, from: { w: me.w * 0.8, h: 120 * u }, at: [REST, REST + 700], angle: [1.2, 1.95], speed: [12, 60],
      life: [600, 1100], size: [2, 5], shape: "glint", color: ["#fff", "#ffc4e8", "#c5b4ff"], glow: 1.3, spin: 1,
    });
    return (t) => {
      dim(env(t, 0, 380, 2150, 2750));
      const k = seg(t, 160, REST, ease.io2);
      if (k > 0 && k < 1) {
        const pts = [],
          from = Math.max(0, k - 0.2);
        for (let i = 0; i <= 26; i += 1) pts.push(...at(lerp(from, k, i / 26)));
        fx.ribbon("smear", pts, (q) => (1.5 + q * 11) * u, { a: [2.1], c0: "#fff2fb", c1: "#ff6fc4" });
        const [x, y] = at(k);
        fx.quad("glow", { x, y, w: 120 * u, h: 120 * u, a: [5, 1.8, 0.15], c0: "#fff", c1: "#ff8fd0" });
      }
      if (t > REST - 120) {
        const drop = seg(t, REST - 120, REST + 120, ease.out3),
          fade = 1 - seg(t, 2300, 2760, ease.in2),
          high = 420 * u;
        fx.quad("beam", {
          x: me.x, y: me.y + me.h / 2 - (high * drop) / 2, w: me.w * 1.15, h: high * drop, a: [2.4, 0.5, 0.42 + pulse(t, REST, 260), 0.2], b: [0.04],
          c0: "#fff0fa", c1: "#c65fff", alpha: fade,
        });
        fx.quad("dial", {
          x: me.x, y: me.y, w: 230 * u, h: 230 * u, a: [lerp(40, 88, drop) * u, seg(t, REST, REST + 520, ease.out3), 12, 0.1], b: [2.6 * u, 1.1],
          c0: "#fff", c1: "#ff8fd0", alpha: fade * 0.9,
        });
      }
      fx.parts(dust);
      land(t);
      fx.jolt(fx.el(fx.side + "Panel"), REST, { power: 5, ms: 170, bright: 0.5 });
    };
  };

  // 押宝 — a small stack of light leaves your hand, hops over and is set down on
  // the player you believe in; a ring closes round it, and the bet is on.
  S.SIDE_BET = (fx) => {
    const u = fx.u,
      from = mine(fx, "Energy"),
      own = fx.data.self === true,
      seat = own ? mine(fx, "Panel") : theirs(fx, "Panel"),
      DOWN = 900,
      up = from.y > seat.y ? 1 : -1;
    fx.resultAt = DOWN;
    const to = { x: seat.x, y: seat.y },
      dim = hush(fx, 0.34, to, { radius: 120, soft: 420, color: "#0a0702" }),
      tap = hit(fx, to.x, to.y, DOWN, { size: 140, color: "#ffc23d", hot: "#fffbe6", sparks: 24, angle: [-2.9, -0.24], speed: [90, 420], gravity: 620 });
    const chips = fx.stream({
      n: 16, from: { x: from.x, y: from.y, w: 26 * u, h: 8 }, to: { x: to.x, y: to.y, w: 40 * u, h: 12 * u }, at: [160, DOWN - 420], life: [400, 430],
      bend: [0.06, 0.2], ease: 1.5, lift: up * 70, size: [9, 13], end: 1, shape: "chip", color: ["#ffd166", "#fff0c2", "#56e8ff"], solid: 1, glow: 1, spin: 11, fade: [0.04, 0.97],
    });
    const glints = fx.burst({
      n: 18, x: to.x, y: to.y, from: { w: seat.w * 0.7, h: seat.h }, at: [DOWN + 160, 1750], speed: [6, 34], life: [380, 760], size: [3, 7],
      shape: "glint", color: ["#fff", "#ffe08a"], glow: 1.4, spin: 1,
    });
    return (t) => {
      dim(env(t, 0, 300, 1700, 2250));
      fx.quad("glow", { x: from.x, y: from.y, w: from.w * 1.5 + 50 * u, h: from.h * 1.8 + 40 * u, a: [3, 0.8, 0], c0: "#fff", c1: "#ffd166", alpha: env(t, 0, 140, 300, 620) });
      fx.parts(chips);
      tap(t);
      if (t > DOWN) {
        const k = seg(t, DOWN, DOWN + 620, ease.out3),
          gone = seg(t, 1760, 2240, ease.in2);
        [[1, 0.05], [0.72, -0.09]].forEach(([scale, spin], i) =>
          fx.quad("dial", {
            x: to.x, y: to.y, w: 260 * u, h: 260 * u, a: [lerp(130, 74, k) * scale * u, k, i ? 8 : 24, spin], b: [2.4 * u, 1.1, i * 1.3],
            c0: "#fffbe6", c1: i ? "#56e8ff" : "#ffc23d", alpha: (1 - gone) * k,
          }),
        );
        halo(fx, seat, { color: "#ffc23d", power: 0.75 * (1 - gone) * k, rim: 0.7, spread: 20 });
      }
      fx.parts(glints);
      fx.jolt(fx.el((own ? fx.side : fx.foe) + "Panel"), DOWN, { power: 4, ms: 150, bright: 0.4 });
    };
  };

  // 悬赏 — four hooks of hot iron swing in on the target's plate and close, a brand
  // is pressed on it, and the price stays burning in the air.
  S.BOUNTY = (fx) => {
    const u = fx.u,
      mark = theirs(fx, "Panel"),
      from = origin(fx),
      LOCK = 760,
      BRAND = 1240,
      ember = "#ff7a35";
    fx.resultAt = BRAND;
    fx.hitstop(BRAND, 90);
    const dim = hush(fx, 0.52, mark, { radius: 130, soft: 440, color: "#0b0402" }),
      clamp1 = hit(fx, mark.x, mark.y, LOCK, { size: 130, color: ember, hot: "#ffe9cf", sparks: 16, flash: 0.5, speed: [120, 420] }),
      brand = hit(fx, mark.x, mark.y, BRAND, { size: 230, color: ember, hot: "#fff3e0", sparks: 46, speed: [160, 720], gravity: 720 });
    const smoke = fx.burst({
      n: 20, x: mark.x, y: mark.y, from: { w: mark.w * 0.7, h: 14 * u }, at: [BRAND, BRAND + 620], angle: [-1.9, -1.24], speed: [30, 110], drag: 1.2,
      life: [800, 1300], size: [18, 40], end: 2, shape: "smoke", color: ["#3a2118", "#55301f"], solid: 0.4, glow: 0.4, fade: [0.2, 0.5],
    });
    const ash = fx.burst({
      n: 36, x: mark.x, y: mark.y, from: { w: mark.w, h: mark.h }, at: [BRAND, 2300], angle: [-2.4, -0.74], speed: [30, 150], drag: 1.4, life: [500, 1000],
      size: [2, 5], shape: "ash", color: ["#ffd9a0", ember, "#ff4a26"], glow: 1.8, spin: 4,
    });
    const throwIt = comet(fx, from, mark, { color: ember, hot: "#ffe9cf", width: 8, bend: 0.12 });
    return (t) => {
      dim(env(t, 0, 340, 2250, 2850));
      throwIt(seg(t, 40, 520, ease.in2) * 1.35);
      const shut = seg(t, 360, LOCK, ease.in3),
        gone = seg(t, 2350, 2820, ease.in2),
        kick = pulse(t, BRAND, 200),
        gap = lerp(150, 9, shut) * u + kick * 12 * u;
      if (t > 360)
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
          const x = mark.x + sx * (mark.w / 2 + gap),
            y = mark.y + sy * (mark.h / 2 + gap),
            L = 30 * u;
          fx.ribbon("cable", [x - sx * L, y, x - sx * L * 0.5, y, x, y, x, y, x, y - sy * L * 0.4, x, y - sy * L * 0.8], 5 * u, {
            a: [1, 0.5 + kick * 2, 0], c0: "#fff", c1: "#ffc08a", c2: "#4a1c0c", alpha: seg(t, 360, 520) * (1 - gone),
          });
        });
      clamp1(t);
      if (t > BRAND) {
        const cool = seg(t, BRAND, BRAND + 900, ease.out2);
        halo(fx, mark, { color: ember, hot: "#fff0d8", power: (1.5 - cool) * (1 - gone), rim: 1.1, spread: 26 });
        [0.5, -0.5].forEach((turn, i) =>
          fx.quad("slash", {
            x: mark.x, y: mark.y, w: mark.w * 1.25, h: 74 * u, rot: turn * 0.5, a: [seg(t, BRAND + i * 90, BRAND + 190 + i * 90) * 1.06, 0.3, cool * 0.55, 0.2], b: [0.3, 0.06],
            c0: "#fff3e0", c1: ember, c2: "#ff3a1f", alpha: (1 - seg(t, BRAND + 700, BRAND + 1250)) * 0.9,
          }),
        );
      }
      fx.parts(smoke);
      fx.parts(ash);
      brand(t);
      fx.jolt(fx.el(fx.foe + "Panel"), BRAND, { power: 9, ms: 220, bright: 0.45 });
    };
  };

  // 亮牌 — a bar of light sweeps across the table; under it one card of everybody
  // still in lifts off the cloth, turns over, and lies down face up.
  S.OPEN_CARD = (fx) => {
    const u = fx.u,
      SWEEP = [260, 1250],
      REST = 2420;
    // The card itself where the page shows it; without one, a card back over each hand.
    const seats = (fx.data.cards || []).map((entry) => ({ face: entry.card, node: entry.node, box: fx.box(entry.node?.() || null) })).filter(({ box }) => !box.missing);
    if (!seats.length) [mine(fx, "Cards"), theirs(fx, "Cards")].forEach((box) => seats.push({ face: null, node: null, box: { ...box, w: Math.min(box.w, 70 * u), h: Math.min(box.w, 70 * u) * 1.4 } }));
    const left = Math.min(...seats.map(({ box }) => box.x)) - 160 * u,
      right = Math.max(...seats.map(({ box }) => box.x)) + 160 * u;
    fx.resultAt = 1500;
    const cards = seats.map(({ face, node, box }) => {
      const when = lerp(SWEEP[0], SWEEP[1], clamp((box.x - left) / Math.max(1, right - left)));
      return {
        face, node, when, x: box.x, y: box.y, w: box.w, h: box.h,
        glints: fx.burst({ n: 14, x: box.x, y: box.y, from: { w: box.w, h: box.h }, at: [when + 260, when + 440], speed: [40, 220], life: [360, 760], size: [3, 7], shape: "glint", color: ["#fff", "#9ff4ff"], glow: 1.7, spin: 2 }),
      };
    });
    const dim = hush(fx, 0.42, { x: fx.w / 2, y: fx.h * 0.45 }, { radius: 420, soft: 520, color: "#02080c" });
    return (t) => {
      dim(env(t, 0, 320, 2050, 2600));
      const k = seg(t, SWEEP[0], SWEEP[1]);
      if (k > 0 && k < 1)
        fx.quad("beam", { x: lerp(left, right, k), y: fx.h / 2, w: 150 * u, h: fx.h * 1.1, a: [6, 0.3, 0.7, 0], b: [0.02], c0: "#fff", c1: "#59dfff", alpha: env(k, 0, 0.12, 0.86, 1) });
      cards.forEach((card, i) => {
        // The page has turned the card already: keep it covered until it has turned here.
        const real = card.node?.();
        if (real && t < REST) fx.hide(real);
        if (t > REST + 60) return;
        const up = seg(t, card.when - 60, card.when + 260, ease.out3) * (1 - seg(t, card.when + 620, card.when + 980, ease.io2)),
          turn = seg(t, card.when + 60, card.when + 480, ease.io2),
          y = card.y - up * 20 * u,
          grow = 1 + 0.42 * up,
          lit = up + pulse(t, card.when + 480, 420) * 0.6;
        halo(fx, { x: card.x, y, w: card.w * grow, h: card.h * grow }, { color: "#59dfff", power: 0.85 * lit, rim: 0.6, spread: 18 });
        if (card.face || t > card.when - 60)
          fx.card({
            x: card.x, y, w: card.w * grow, h: card.h * grow, face: card.face, ry: card.face ? (1 - turn) * Math.PI : 0, rz: Math.sin(t / 220 + i) * 0.03 * up,
            alpha: card.face ? 1 : env(t, card.when - 60, card.when + 60, 1900, REST),
          });
        fx.parts(card.glints);
      });
    };
  };

  // Every seat that pays: the real place where the page knows it, otherwise the other side.
  function payersOf(fx) {
    const seats = (fx.data.payers || []).map((node) => fx.box(node() || null)).filter((box) => !box.missing);
    return seats.length ? seats : [theirs(fx, "Panel")];
  }
  /** Real chips from every payer to one place. */
  function collect(fx, seats, to, at, until, { lift = 70, each = 15 } = {}) {
    return seats.map((seat, i) =>
      fx.stream({
        n: each, from: { x: seat.x, y: seat.y, w: seat.w * 0.5, h: 14 * fx.u }, to: { x: to.x, y: to.y, w: Math.max(30 * fx.u, to.w), h: 10 }, at: [at + i * 50, until - 460],
        life: [420, 560], bend: [0.05, 0.2], ease: 1.7, lift: seat.y < to.y ? lift : -lift, size: [9, 13], end: 1, shape: "chip", color: CHIP_COLORS, solid: 1, glow: 1, spin: 11, fade: [0.03, 0.97],
      }),
    );
  }

  // 征税 — a seal of hot wax is struck on every seat that has folded, one blow for all,
  // and their chips walk over the cloth to the collector.
  S.TAX = (fx) => {
    const u = fx.u,
      seats = payersOf(fx),
      to = mine(fx, "Chips"),
      STAMP = 860,
      HOME = 1900,
      gold = "#ffc83d";
    fx.resultAt = HOME;
    fx.hitstop(STAMP, 90);
    const chips = collect(fx, seats, to, 1060, HOME + 60),
      dim = hush(fx, 0.42, to, { radius: 180, soft: 620, color: "#0a0602" }),
      blows = seats.map((seat) => hit(fx, seat.x, seat.y, STAMP, { size: 150, color: "#ff7a3a", hot: "#fff2d8", sparks: 18, speed: [90, 420], gravity: 520, flash: 0.6 })),
      land = hit(fx, to.x, to.y, HOME, { size: 170, color: gold, hot: "#fffbe6", sparks: 28, angle: [-2.9, -0.24], speed: [90, 420], gravity: 600 }),
      sum = Number(fx.data.amount) ? fx.label("+" + fx.data.amount, { size: 48, font: "digit" }) : null,
      up = to.y > fx.h / 2 ? -1 : 1;
    return (t) => {
      dim(env(t, 0, 320, 2100, 2760));
      seats.forEach((seat, i) => {
        const fall = seg(t, 300 + i * 30, STAMP, ease.in3),
          gone = seg(t, 1500, 2100, ease.in2),
          size = lerp(330, 118, fall) * u;
        // The seal comes down: a heavy ring with ticks that locks on the seat.
        [[1, 20, 0.16, gold], [0.62, 6, -0.3, "#ff6b4a"]].forEach(([k, ticks, spin, color]) =>
          fx.quad("dial", {
            x: seat.x, y: seat.y, w: size * 2.4, h: size * 2.4, a: [size * 0.5 * k, 1, ticks, spin * (1 - fall)], b: [3.4 * u, 1.1 + pulse(t, STAMP, 220), i],
            c0: "#fff6dc", c1: color, alpha: seg(t, 300, 520) * (1 - gone),
          }),
        );
        if (t > STAMP) halo(fx, seat, { color: "#ff7a3a", hot: "#ffe9c2", power: 1.1 * (1 - seg(t, STAMP, 1900)), rim: 0.8, spread: 20 });
        fx.parts(chips[i]);
      });
      blows.forEach((blow) => blow(t));
      land(t);
      if (sum && t > HOME - 80)
        fx.text(sum, { x: to.x, y: to.y + up * (52 + 26 * seg(t, HOME, 2760, ease.out3)) * u, scale: lerp(0.5, 1, seg(t, HOME - 80, HOME + 120, ease.out3)), a: [1, 0, seg(t, HOME + 60, HOME + 620), 0.9], c0: "#fffdf0", c1: "#ffd35a", c2: "#ff9a2e", c: [1, 0.4], alpha: 1 - seg(t, 2480, 2780, ease.in2) });
      fx.jolt(fx.el(fx.side + "Panel"), HOME, { power: 4, ms: 150, bright: 0.45 });
    };
  };

  // 图穷匕见 — a map is unrolled across the table, calm and slow. At its very end lies
  // the dagger, and it is already in the air.
  S.DAGGER = (fx) => {
    const u = fx.u,
      from = mine(fx, "Panel"),
      mark = theirs(fx, "Panel"),
      OPEN = 980,
      STAB = 1480,
      red = "#ff3048",
      ang = Math.atan2(mark.y - from.y, mark.x - from.x),
      far = Math.hypot(mark.x - from.x, mark.y - from.y),
      reach = Math.min(far * 0.62, 560 * u),
      at = (d) => [from.x + Math.cos(ang) * d, from.y + Math.sin(ang) * d],
      len = 190 * u;
    fx.resultAt = STAB;
    fx.hitstop(STAB, 130);
    const dim = hush(fx, 0.56, mark, { radius: 130, soft: 500, color: "#070203" }),
      stab = hit(fx, mark.x, mark.y, STAB, { size: 250, color: red, hot: "#fff0ea", sparks: 54, angle: [ang - 1.1, ang + 1.1], speed: [200, 980], gravity: 420 }),
      dust = fx.burst({
        n: 30, x: (from.x + at(reach)[0]) / 2, y: (from.y + at(reach)[1]) / 2, from: { w: reach * 0.7, h: 50 * u }, at: [240, OPEN], speed: [8, 50], life: [500, 1000],
        size: [2, 4], shape: "glint", color: ["#fff3d2", "#e0c284"], glow: 1, spin: 1,
      });
    return (t) => {
      dim(env(t, 0, 420, 2300, 3020));
      const open = seg(t, 160, OPEN, ease.io2),
        burn = seg(t, OPEN + 80, STAB + 200, ease.in2),
        end = Math.max(1, reach * open),
        mid = at(44 * u + end / 2);
      if (burn < 1) {
        fx.quad("plate", { x: mid[0], y: mid[1], w: end, h: 84 * u, rot: ang, a: [3, 2, 0.25, 0.25 + burn * 1.2], b: [0, 0], c: [0], c0: "#fff4d6", c1: "#cbb183", c2: "#5a4220", alpha: seg(t, 120, 260) * (1 - burn) * 0.94 });
        // The roller still to be opened.
        const roll = at(44 * u + end);
        fx.quad("plate", { x: roll[0], y: roll[1], w: 18 * u, h: 112 * u, rot: ang, a: [8, 7, 0.1, 0.1], b: [0, 0], c: [0], c0: "#ffeec4", c1: "#a9783f", c2: "#4a2f14", alpha: seg(t, 120, 260) * (1 - burn) });
      }
      fx.parts(dust);
      if (t > OPEN - 140) {
        const wake = seg(t, OPEN - 140, OPEN + 130, ease.out3),
          fly = seg(t, OPEN + 190, STAB, ease.in3),
          gone = seg(t, 2420, 2960, ease.in2),
          tip = at(lerp(44 * u + reach, far, fly)),
          sway = t > STAB ? Math.sin((t - STAB) / 17) * 0.13 * Math.exp(-(t - STAB) / 210) : 0,
          // Drawn by its middle, the point leading.
          x = tip[0] - Math.cos(ang + sway) * len * 0.47,
          y = tip[1] - Math.sin(ang + sway) * len * 0.47;
        if (fly > 0 && fly < 1) streak(fx, ...at(lerp(44 * u + reach, far, Math.max(0, fly - 0.5))), x, y, 24 * u, { color: red, hot: "#fff", head: 0.5 });
        fx.quad("blade", { x, y, w: len, h: 46 * u, rot: ang + sway, a: [0.5 + pulse(t, STAB, 260) * 2, seg(t, OPEN - 80, OPEN + 420), t > STAB ? 0.34 : 0], c0: "#fff", c1: "#c9d2de", c2: red, alpha: wake * (1 - gone) });
      }
      if (t > STAB) {
        const live = 1 - seg(t, 2400, 2960, ease.in2);
        halo(fx, mark, { color: red, hot: "#ffd9d2", power: (0.55 + 0.35 * Math.sin(t / 130)) * live, rim: 1, spread: 24 });
      }
      stab(t);
      fx.jolt(fx.el(fx.foe + "Panel"), STAB, { power: 11, ms: 240, bright: 0.5 });
    };
  };

  // 最佳观众 — the house lights go down over the seat, two spotlights swing from it
  // onto the table, and it settles back with a little applause.
  S.SPECTATE = (fx) => {
    const u = fx.u,
      me = mine(fx, "Panel"),
      cards = mine(fx, "Cards"),
      stage = fx.box("community"),
      ON = 1100,
      pink = "#ffb5d8",
      gold = "#ffe2a0";
    fx.resultAt = ON;
    const dim = hush(fx, 0.66, stage, { radius: 300, soft: 420, color: "#06030c" }),
      far = Math.hypot(stage.x - me.x, stage.y - me.y),
      aim = Math.atan2(stage.y - me.y, stage.x - me.x),
      side = [Math.cos(aim + Math.PI / 2), Math.sin(aim + Math.PI / 2)],
      spread = Math.max(150 * u, me.w * 0.9);
    const clap = fx.burst({
      n: 46, x: me.x, y: me.y, from: { w: me.w * 1.1, h: me.h }, at: [ON, 2100], angle: [-2.3, -0.84], speed: [60, 300], gravity: 320, life: [600, 1100],
      size: [3, 7], shape: "glint", color: ["#fff", pink, gold], glow: 1.5, spin: 3,
    });
    const lit = hit(fx, stage.x, stage.y, ON, { size: 300, color: gold, hot: "#fffdf2", sparks: 0, squash: 2.2, flash: 0.4 });
    return (t) => {
      const live = env(t, 120, 620, 2100, 2660);
      dim(live);
      [-1, 1].forEach((s) => {
        const swing = (1 - seg(t, 260, ON, ease.io2)) * 0.75 * s,
          sx = me.x + side[0] * spread * s,
          sy = me.y + side[1] * spread * s,
          a = Math.atan2(stage.y - sy, stage.x - sx) + swing,
          len = far * 1.28;
        fx.quad("cone", { x: sx + (Math.cos(a) * len) / 2, y: sy + (Math.sin(a) * len) / 2, w: len, h: 330 * u, rot: a, a: [0.9, 0.85 + pulse(t, ON, 260), 0, 0.5], c0: "#fffdf2", c1: s < 0 ? pink : gold, alpha: live });
        fx.quad("glow", { x: sx, y: sy, w: 120 * u, h: 120 * u, a: [4, 1.3, 0.1], c0: "#fff", c1: s < 0 ? pink : gold, alpha: live });
      });
      lit(t);
      // The hand is kept, not thrown away.
      const keep = seg(t, ON, ON + 420, ease.out3) * (1 - seg(t, 2100, 2600));
      halo(fx, cards, { color: pink, power: 0.8 * keep, rim: 0.6, spread: 18 });
      fx.parts(clap);
      [ON + 120, ON + 330, ON + 520].forEach((beat) => fx.jolt(fx.el(fx.side + "Panel"), beat, { power: 2.4, ms: 110, bright: 0.25 }));
    };
  };

  // 外星来电 — a saucer drops out of nowhere over the place of a card still to come,
  // takes it up in its beam and lets you have a look.
  S.ALIEN_CALL = (fx) => {
    const u = fx.u,
      slot = fx.box("board:" + (fx.data.boardIndex ?? 4)),
      place = slot.missing ? fx.box("community") : slot,
      green = "#5dffa0",
      SHOW = 1540,
      high = Math.max(140 * u, Math.min(place.y - 90 * u, 250 * u)),
      hold = { x: place.x, y: place.y - high };
    fx.resultAt = SHOW;
    const dim = hush(fx, 0.46, place, { radius: 120, soft: 440, color: "#01070a" }),
      w = (slot.missing ? 62 * u : slot.w) * 1.25,
      h = w * 1.4,
      motes = fx.stream({
        n: 44, from: { x: place.x, y: place.y, w: w * 1.1, h: 20 * u }, to: { x: hold.x, y: hold.y + 20 * u, w: 40 * u, h: 8 }, at: [620, 2100], life: [420, 800], bend: [0, 0.12],
        size: [1.5, 3.4], shape: "pixel", color: ["#eafff2", green], glow: 1.7,
      });
    const ping = hit(fx, place.x, place.y, SHOW, { size: 150, color: green, hot: "#f2fff7", sparks: 20, speed: [60, 280], gravity: 0, flash: 0.5 });
    return (t) => {
      dim(env(t, 0, 340, 2300, 2900));
      const come = seg(t, 60, 560, ease.out3),
        leave = seg(t, 2380, 2860, ease.in3),
        sx = hold.x + (1 - come) * fx.w * 0.42 + Math.sin(t / 260) * 7 * u - leave * fx.w * 0.3,
        sy = hold.y - (1 - come) * 130 * u + Math.cos(t / 210) * 4 * u - leave * 220 * u,
        beam = env(t, 560, 760, 2250, 2420);
      if (beam > 0) fx.quad("cone", { x: (sx + place.x) / 2, y: (sy + place.y + h * 0.4) / 2, w: Math.hypot(place.x - sx, place.y + h * 0.4 - sy), h: w * 2.3, rot: Math.atan2(place.y + h * 0.4 - sy, place.x - sx), a: [0.95, 0.9, 0.8, 0.5], c0: "#f2fff7", c1: green, alpha: beam });
      fx.parts(motes);
      const show = seg(t, 860, SHOW, ease.out3) * (1 - seg(t, 2260, 2460, ease.in2)),
        sharp = seg(t, SHOW - 160, SHOW + 260, ease.io2);
      if (show > 0) {
        const y = place.y - 18 * u * show;
        halo(fx, { x: place.x, y, w, h }, { color: green, power: 0.9 * show, rim: 0.7, spread: 20 });
        fx.card({ x: place.x, y, w, h, face: fx.data.card || null, ry: (1 - sharp) * 1.2 + Math.sin(t / 300) * 0.1, holo: 1 - sharp * 0.85, blocks: show, c0: green, c1: "#eafff2", bright: 1 + pulse(t, SHOW, 260) * 0.7, glitch: 16 * (1 - sharp), edge: 0.8, alpha: show });
      }
      ping(t);
      // The ship: a flat hull, its lights running round, a dome.
      const hull = come * (1 - leave * 0.6);
      fx.quad("glow", { x: sx, y: sy - 15 * u, w: 74 * u, h: 62 * u, a: [2.2, 1, 0.5], c0: "#eafff2", c1: "#8d7bff", alpha: hull });
      fx.quad("disc", { x: sx, y: sy, w: 190 * u, h: 44 * u, a: [18 * u, 0.5, 0.2], c0: "#dfe6ff", c1: "#7f86c9", c2: "#2b2d5a", alpha: hull });
      for (let i = 0; i < 7; i += 1) {
        const a = (i / 7) * TAU + t / 340;
        fx.quad("glow", { x: sx + Math.cos(a) * 62 * u, y: sy + 5 * u + Math.sin(a) * 9 * u, w: 34 * u, h: 34 * u, a: [5, 1.5, 0.2], c0: "#fff", c1: i % 2 ? green : "#b6a8ff", alpha: hull * (Math.sin(a) > -0.3 ? 1 : 0.35) });
      }
      fx.ribbon("energy", fx.curve(sx - 74 * u, sy, sx, sy + 24 * u, sx + 74 * u, sy), 5 * u, { a: [1, 0.2, 1.4, 1], c0: "#fff", c1: green, alpha: hull });
    };
  };

  // 商业保险 — an umbrella of light snaps open over an empty seat, and brand-new chips
  // are counted out underneath.
  S.INSURANCE = (fx) => {
    const u = fx.u,
      me = mine(fx, "Panel"),
      to = mine(fx, "Chips"),
      OPEN = 560,
      PAID = 1120,
      blue = "#57b9ff",
      R = Math.max(112 * u, Math.min(190 * u, me.w * 0.62)),
      top = me.y - me.h / 2 - 12 * u;
    fx.resultAt = PAID;
    const dim = hush(fx, 0.5, me, { radius: 150, soft: 460, color: "#01060c" }),
      snap = hit(fx, me.x, top - R * 0.3, OPEN, { size: 180, color: blue, hot: "#f1faff", sparks: 26, angle: [-2.9, -0.24], speed: [90, 420], gravity: 380, flash: 0.5 }),
      paid = hit(fx, to.x, to.y, PAID, { size: 150, color: blue, hot: "#f1faff", sparks: 20, angle: [-2.9, -0.24], speed: [70, 320], gravity: 500 }),
      chips = fx.stream({
        n: 30, from: { x: me.x, y: top - R * 0.5, w: R, h: 10 }, to: { x: to.x, y: to.y, w: Math.max(40 * u, to.w), h: 8 }, at: [OPEN + 100, 1500], life: [360, 520], bend: [0, 0.06],
        ease: 2, size: [9, 13], end: 1, shape: "chip", color: ["#6fc8ff", "#e9f6ff", "#3f7dff"], solid: 1, glow: 1.1, spin: 9, fade: [0.05, 0.97],
      }),
      sum = Number(fx.data.amount) ? fx.label("+" + fx.data.amount, { size: 48, font: "digit" }) : null;
    return (t) => {
      dim(env(t, 0, 300, 2050, 2640));
      const open = t < OPEN ? seg(t, 260, OPEN, ease.in3) * 0.28 : lerp(0.28, 1, seg(t, OPEN, OPEN + 240, ease.out3)),
        gone = seg(t, 2150, 2620, ease.in2),
        wide = R * open,
        rim = top - R * 0.06 + (1 - open) * 30 * u,
        peak = rim - R * 0.62 * (0.7 + open * 0.3),
        live = seg(t, 200, 340) * (1 - gone);
      // Ribs from the tip to a scalloped edge; the cloth between them is light.
      const ribs = 6,
        foot = (i) => me.x + lerp(-1, 1, i / ribs) * wide;
      fx.quad("glow", { x: me.x, y: (peak + rim) / 2 + 8 * u, w: wide * 2.5, h: (rim - peak) * 2.2, a: [2.2, 0.55 + pulse(t, OPEN, 260), 0.1], c0: "#dff3ff", c1: blue, alpha: live });
      for (let i = 0; i <= ribs; i += 1) {
        fx.ribbon("energy", fx.curve(me.x, peak, me.x + (foot(i) - me.x) * 0.82, peak + (rim - peak) * 0.16, foot(i), rim), 5 * u, { a: [0.8, 0.25, 1.5, 0.3], c0: "#fff", c1: blue, alpha: live });
        if (i < ribs) fx.ribbon("energy", fx.curve(foot(i), rim, (foot(i) + foot(i + 1)) / 2, rim - 20 * u * open, foot(i + 1), rim), 4 * u, { a: [0.8, 0.25, 1.3, 0], c0: "#fff", c1: blue, alpha: live });
      }
      snap(t);
      fx.parts(chips);
      paid(t);
      halo(fx, me, { color: blue, power: 0.8 * seg(t, PAID, PAID + 200) * (1 - gone), rim: 0.8, spread: 20 });
      if (sum && t > PAID - 60)
        fx.text(sum, { x: me.x, y: peak - 24 * u, scale: lerp(0.5, 1, seg(t, PAID - 60, PAID + 140, ease.out3)), a: [1, 0, seg(t, PAID + 80, PAID + 620), 0.9], c0: "#fff", c1: "#9fdcff", c2: "#3f9dff", c: [1, 0.4], alpha: 1 - gone });
      fx.jolt(fx.el(fx.side + "Panel"), PAID, { power: 4, ms: 150, bright: 0.45 });
    };
  };

  // 喜上眉梢 — an old plum bough grows out from behind the winner's plate and its blossoms
  // open one by one. What everybody at the showdown pays lands with the last, the largest.
  S.SWEEP = (fx) => {
    const u = fx.u,
      seats = payersOf(fx),
      me = mine(fx, "Panel"),
      to = mine(fx, "Chips"),
      FIRST = 420,
      STEP = 165,
      HOME = 1640,
      LEAVE = 2460,
      rose = "#ff7fa2";
    fx.resultAt = HOME;
    fx.post.bloom = 0.7;
    // It leans towards the middle of the table. At the top edge there is no room above the plate
    // and the cards lie right under it, so there the bough hangs out to the side.
    const k = clamp(me.w / 190, 0.56, fx.mobile ? 0.85 : 1.2),
      top = me.t < 76 * k,
      lean = top || me.x > fx.w * 0.62 ? -1 : 1,
      half = (dir) => Math.min(me.w / 2, (dir > 0 ? fx.w - me.x : me.x) - 44 * k),
      wide = { 1: half(lean), "-1": half(-lean) },
      // x: part of the half plate and px beyond it; y: part of the half height and px beyond it, upwards.
      spot = ([x, dx, y, dy]) => [
        clamp(me.x + lean * (x * wide[x < 0 ? -1 : 1] + dx * k), 10, fx.w - 10),
        me.y + (top ? 1 : -1) * ((y * me.h) / 2 + dy * k),
      ];
    const figure = top
      ? {
          boughs: [
            [[[-0.5, 0, 0, 0], [0.6, 0, 0.3, 0], [1, 14, 0.3, 0], [1, 40, 0.9, 4], [1, 68, 0.7, 0], [1, 92, 1, 12], [1, 120, 1, 30]], 0, 940, 6.4, 1.9],
            [[[0.9, 0, 0.6, 0], [1, 2, 1, 14], [0.86, 0, 1, 34]], 300, 660, 3.2, 1.5],
            [[[1, 40, 0.9, 4], [1, 52, 1, 24], [1, 66, 1, 46]], 440, 820, 2.8, 1.4],
            [[[-0.7, 0, 0.4, 0], [-0.96, 0, 1, 8], [-1, -8, 1, 24]], 100, 460, 3.8, 1.6],
          ],
          blooms: [[-1, -6, 1, 22, 0.86], [0.86, 0, 1, 32, 0.84], [1, 66, 1, 46, 0.92], [1, 92, 0.5, 0, 0.9], [1, 120, 1, 30, 1], [1, 62, -0.5, 0, 0.8], [1, 14, 0.5, 0, 2.15]],
        }
      : {
          boughs: [
            [[[-1, -26, -1, -30], [-1, -4, -1, -6], [-0.66, 0, 0, 0], [-0.34, 0, 0.8, 0], [-0.1, 0, 1, 15], [0.2, 0, 1, 11], [0.52, 0, 1, 27], [0.84, 0, 1, 23], [1, 24, 1, 44], [1, 46, 1, 66]], 0, 1040, 6.8, 1.8],
            [[[-0.96, 0, -0.9, 0], [-1, -14, 0.1, 0], [-1, -2, 1, 12], [-1, 6, 1, 30]], 180, 560, 3.6, 1.5],
            [[[-0.1, 0, 1, 15], [-0.28, 0, 1, 25], [-0.44, 0, 1, 42]], 400, 720, 2.9, 1.4],
            [[[0.3, 0, 1, 15], [0.42, 0, 1, 30], [0.4, 0, 1, 46]], 720, 1020, 2.6, 1.3],
          ],
          blooms: [[-1, -14, -1, -14, 0.86], [-1, 5, 1, 27, 1], [-0.45, 0, 1, 41, 0.9], [-0.02, 0, 1, 14, 1.04], [0.4, 0, 1, 44, 0.88], [1, 46, 1, 66, 0.98], [1, -12, 1, 10, 2.3]],
        };
    // A path with the bends of old wood: straight runs, softened corners.
    const path = (keys) => {
      const at = keys.map(spot),
        pts = [];
      for (let i = 0; i < at.length - 1; i += 1) {
        const [p, q, r, s] = [i - 1, i, i + 1, i + 2].map((n) => at[clamp(n, 0, at.length - 1)]);
        for (let n = 0; n < 7; n += 1) {
          const v = n / 7;
          [0, 1].forEach((c) => pts.push((2 * v ** 3 - 3 * v * v + 1) * q[c] + (v ** 3 - 2 * v * v + v) * (r[c] - p[c]) * 0.26 + (3 * v * v - 2 * v ** 3) * r[c] + (v ** 3 - v * v) * (s[c] - q[c]) * 0.26));
        }
      }
      return [...pts, ...at[at.length - 1]];
    };
    const plate = [me.x, me.y, me.w, me.h],
      boughs = figure.boughs.map(([keys, from, until, thick, thin]) => ({ pts: path(keys), from, until, wide: (v) => lerp(thick, thin, v ** 0.7) * k, seed: fx.rand() })),
      last = figure.blooms.length - 1,
      blooms = figure.blooms.map((entry, i) => {
        const [x, y] = spot(entry);
        return { x, y, size: 56 * entry[4] * k, at: i === last ? HOME : FIRST + i * STEP, gone: LEAVE + i * 50, rot: fx.rand(TAU), seed: fx.rand() };
      }),
      crown = blooms[last],
      petal = { shape: "petal", color: ["#ffa3be", "#ff7ea4", "#ffc9d8"], solid: 1, glow: 1.15, end: 0.9, spin: 2.4, drift: 20, fade: [0.08, 0.7] },
      wind = lean > 0 ? [-0.5, 0.7] : [Math.PI - 0.7, Math.PI + 0.5],
      // Every blossom drops a few petals as it opens, the last one a shower, and all let go in the end.
      shed = fx.burst({ ...petal, n: last * 3, pos: (i) => { const b = blooms[i % last]; return [b.x, b.y, fx.rand(TAU), b.at + fx.rand(80, 300)]; }, speed: [20, 100], gravity: 44, drag: 1.2, life: [900, 1400], size: [5, 8] }),
      shower = fx.burst({ ...petal, n: 44, x: crown.x, y: crown.y, at: [HOME, HOME + 180], speed: [90, 440], gravity: 120, drag: 2, life: [900, 1450], size: [6, 11] }),
      fall = fx.burst({ ...petal, n: (last + 1) * 6, pos: (i) => { const b = blooms[i % (last + 1)]; return [b.x + fx.rand(-0.3, 0.3) * b.size, b.y + fx.rand(-0.3, 0.3) * b.size, fx.rand(...wind), b.gone + fx.rand(20, 140)]; }, speed: [60, 220], gravity: 70, drag: 1, life: [360, 500], size: [5, 9] }),
      dim = hush(fx, 0.42, me, { radius: 190, soft: 520, color: "#0b0206" }),
      chips = collect(fx, seats, to, 860, HOME, { each: 12 }),
      burst = hit(fx, crown.x, crown.y, HOME, { size: 210 * Math.min(1, k), color: rose, hot: "#fff0e2", ring: 0.7, flash: 0.35, sparks: 26, speed: [80, 420], gravity: 190 });
    return (t) => {
      dim(env(t, 0, 320, 2640, 3320));
      const gone = seg(t, LEAVE + 160, 3200, ease.in2);
      const warm = blooms.reduce((sum, b) => sum + 0.07 * seg(t, b.at, b.at + 160) + 0.1 * pulse(t, b.at, 130), 0) + 0.34 * pulse(t, HOME, 420),
        spread = 20 * u;
      fx.quad("halo", { x: me.x, y: me.y, w: me.w + spread * 7, h: me.h + spread * 7, a: [me.h / 2, spread, warm * (1 - gone), 0.5 * warm], b: [me.w / 2, me.h / 2], c0: "#fff1e4", c1: rose, alpha: 1 - gone });
      boughs.forEach((bough) => {
        const drawn = seg(t, bough.from, bough.until, (x) => x * (1.5 - 0.5 * x));
        if (drawn > 0) fx.ribbon("bough", bough.pts, bough.wide, { a: [drawn * 1.02, 0.7, 0.05], b: plate, c0: "#ffc0a6", c1: "#9c6654", c2: "#30181c", seed: bough.seed, alpha: 1 - gone });
      });
      fx.parts(shed);
      const bloom = (b, i) => {
        const big = b === crown,
          bud = seg(t, b.at - (big ? 640 : 300), b.at - (big ? 400 : 60), ease.out2);
        if (bud <= 0 || t > b.gone + 360) return;
        // The last bud swells and keeps everybody waiting.
        const ready = big ? 0.3 * seg(t, HOME - 460, HOME - 20, ease.io2) : 0,
          open = t < b.at ? ready : lerp(ready, 1, seg(t, b.at, b.at + (big ? 460 : 400), ease.out2)),
          size = b.size * bud * (big ? lerp(0.62, 1, seg(t, HOME - 30, HOME + 240, ease.out3)) : 1) * (1 + 0.16 * pulse(t, b.at + 90, 120) * seg(t, b.at, b.at + 90)),
          sway = Math.sin(t / 540 + i * 1.7);
        fx.quad("glow", { x: b.x, y: b.y, w: b.size * 2.2, h: b.size * 2.2, a: [3.4, 0.42, 0], c0: "#ffe9e4", c1: rose, alpha: pulse(t, b.at, 170) });
        fx.quad("blossom", { x: b.x + sway * 1.2 * k, y: b.y, w: size * 1.16, h: size * 1.16, rot: b.rot + sway * 0.035, a: [open, seg(t, b.gone, b.gone + 360), 0.5 * pulse(t, b.at, 200)], b: plate, c0: "#ffc4d4", c1: "#ef3f72", c2: "#ffb436", seed: b.seed });
      };
      blooms.slice(0, last).forEach(bloom);
      chips.forEach((stream) => fx.parts(stream));
      bloom(crown, last);
      burst(t);
      fx.parts(shower);
      fx.parts(fall);
      fx.jolt(fx.el(fx.side + "Panel"), HOME, { power: 3, ms: 150, bright: 0.35 });
    };
  };

  // 斩杀 — everything holds its breath, one cut goes straight through the seat, and
  // what sat there comes apart.
  S.EXECUTE = (fx) => {
    const u = fx.u,
      mark = theirs(fx, "Panel"),
      CUT = 760,
      ang = -0.34,
      red = "#ff2338",
      long = Math.max(fx.w * 0.42, 460 * u),
      along = (k) => [mark.x + Math.cos(ang) * k * long, mark.y + Math.sin(ang) * k * long];
    fx.resultAt = CUT;
    fx.hitstop(CUT, 170);
    const dim = hush(fx, 0.8, mark, { radius: 110, soft: 380, color: "#050001" }),
      blow = hit(fx, mark.x, mark.y, CUT, { size: 330, color: red, hot: "#fff", sparks: 70, speed: [220, 1200], gravity: 700 }),
      shards = fx.burst({
        n: 56, x: mark.x, y: mark.y, from: { w: mark.w, h: mark.h }, at: [CUT + 40, CUT + 160], speed: [60, 460], gravity: 820, life: [700, 1300], size: [5, 15], shape: "shard",
        color: ["#2a2540", "#5b5480", red], solid: 0.9, glow: 0.9, spin: 7,
      }),
      ash = fx.burst({
        n: 44, x: mark.x, y: mark.y, from: { w: mark.w * 1.2, h: mark.h }, at: [CUT + 200, 2400], angle: [-2.1, -1], speed: [20, 110], life: [700, 1400], size: [2, 5], shape: "ash",
        color: ["#ff8a7a", "#8d1a20", "#d9c8c4"], glow: 1.2, spin: 3,
      });
    return (t) => {
      dim(env(t, 0, 240, 2050, 2820));
      const beat = pulse(t, 120, 130) + pulse(t, 360, 130);
      halo(fx, mark, { color: red, power: 0.4 + beat * 1.3, rim: 1, spread: 22 * (1 + beat * 0.3) });
      if (t > CUT - 90) {
        const k = seg(t, CUT - 90, CUT, ease.in2),
          a = along(-1),
          b = along(lerp(-1, 1, k)),
          fade = 1 - seg(t, 1700, 2500, ease.in2);
        fx.line("laser", a[0], a[1], b[0], b[1], (9 + pulse(t, CUT, 220) * 44) * u, { a: [1, 1.5, 1.1, 0], c0: "#fff", c1: red, steps: 20, alpha: fade });
        if (t < CUT + 560)
          fx.quad("slash", { x: mark.x, y: mark.y, w: long * 2, h: 230 * u, rot: ang, a: [k * 1.06, 0.3, seg(t, CUT + 30, CUT + 520, ease.in2) * 1.3, 0.5], b: [0.4, 0.1], c0: "#fff", c1: red, c2: "#ffb0a4" });
      }
      blow(t);
      fx.parts(shards);
      fx.parts(ash);
      fx.jolt(fx.el(fx.foe + "Panel"), CUT, { power: 16, ms: 320, bright: 0.7 });
    };
  };

  function sceneFor(skillId, job = null) {
    const id = String(skillId || "").toUpperCase();
    if (job?.event?.context === "settlement" && S.SETTLEMENT && job.event.data?.settlement) return S.SETTLEMENT;
    if (PROTOCOL.test(id)) return S.SETTLEMENT || null;
    return S[id] || null;
  }

  return Object.freeze({ SCENES: S, sceneFor, settlementMs });
});
