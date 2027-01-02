(function initSkillFxAudio(root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.OverlimitSkillFxAudio = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildSkillFxAudio(root) {
  "use strict";

  /* Sound for the skill stage. Nothing is loaded: every cue is synthesised from
   * the voices below and written as a score against the same beats as its scene,
   * so times here are scene milliseconds. Hit-stops and a hurried scene are folded
   * in by the clock, which is why a blow always lands with the picture.
   *
   * Pitched parts stay on C, G and the notes between them: the table music sits in
   * C, and a skill has to be able to land on any bar of it.
   *
   * Levels: a cue is mixed to peak just under full scale on its own bus. The
   * player's volume is applied once, at the end of the desk.
   */

  const TAU = Math.PI * 2;
  const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
  const lerp = (a, b, k) => a + (b - a) * k;
  function randomFrom(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ==== raw material ============================================================
  // Short recordings made once per audio device: noise colours, rooms, and the
  // small objects of a card table.
  function buildBank(ctx) {
    const sr = ctx.sampleRate,
      rnd = randomFrom(20260923);
    const make = (seconds, fill, channels = 1) => {
      const buffer = ctx.createBuffer(channels, Math.max(1, Math.ceil(seconds * sr)), sr);
      for (let c = 0; c < channels; c += 1) fill(buffer.getChannelData(c), c);
      return buffer;
    };
    // A struck object: a few decaying partials and the scrape of the strike.
    const struck = (seconds, partials, strike = 0.002, noise = 0.5) =>
      make(seconds, (d) => {
        partials.forEach(([hz, decay, amp]) => {
          const w = (TAU * hz) / sr,
            k = 2 * Math.cos(w),
            damp = Math.exp(-1 / (decay * sr)),
            phase = rnd() * TAU;
          let y0 = Math.sin(phase - w),
            y1 = Math.sin(phase),
            level = amp;
          for (let i = 0; i < d.length; i += 1) {
            d[i] += y1 * level;
            const y2 = k * y1 - y0;
            y0 = y1;
            y1 = y2;
            level *= damp;
          }
        });
        const n = Math.floor(strike * sr);
        for (let i = 0; i < n; i += 1) d[i] += (rnd() * 2 - 1) * noise * (1 - i / n) ** 2;
        let peak = 0;
        for (let i = 0; i < d.length; i += 1) peak = Math.max(peak, Math.abs(d[i]));
        const fade = Math.min(d.length, Math.floor(0.004 * sr));
        for (let i = 0; i < d.length; i += 1) d[i] = (d[i] / peak) * Math.min(1, (d.length - i) / fade);
      });
    const several = (count, build) => Array.from({ length: count }, (_, i) => build(i));
    const white = make(
      2,
      (d) => {
        for (let i = 0; i < d.length; i += 1) d[i] = rnd() * 2 - 1;
      },
      2,
    );
    const pink = make(
      3,
      (d) => {
        let a = 0,
          b = 0,
          c = 0;
        for (let i = 0; i < d.length; i += 1) {
          const w = rnd() * 2 - 1;
          a = 0.99765 * a + w * 0.099046;
          b = 0.963 * b + w * 0.2965164;
          c = 0.57 * c + w * 1.0526913;
          d[i] = (a + b + c + w * 0.1848) * 0.24;
        }
      },
      2,
    );
    const brown = make(
      3,
      (d) => {
        let v = 0;
        for (let i = 0; i < d.length; i += 1) {
          v = (v + 0.02 * (rnd() * 2 - 1)) / 1.02;
          d[i] = v * 6;
        }
      },
      2,
    );
    // Fire and electricity: sparse snaps of uneven size.
    const grit = make(
      2.4,
      (d) => {
        for (let n = 0; n < 230; n += 1) {
          const at = Math.floor(rnd() * d.length),
            size = rnd() ** 3,
            len = Math.floor((0.0006 + rnd() * 0.0036) * sr);
          for (let i = 0; i < len && at + i < d.length; i += 1)
            d[at + i] += (rnd() * 2 - 1) * (0.12 + size) * Math.exp((-i / len) * 4);
        }
      },
      2,
    );
    const room = (seconds, damping, delay) =>
      make(
        seconds,
        (d) => {
          const start = Math.floor(delay * sr);
          let low = 0;
          for (let i = start; i < d.length; i += 1) {
            const k = (i - start) / (d.length - start),
              cut = lerp(0.72, damping, Math.sqrt(k));
            low += (rnd() * 2 - 1 - low) * cut;
            d[i] = low * Math.exp(-6.2 * k) * Math.min(1, (i - start) / (0.004 * sr));
          }
          let power = 0;
          for (let i = 0; i < d.length; i += 1) power += d[i] * d[i];
          const norm = 1 / Math.sqrt(power);
          for (let i = 0; i < d.length; i += 1) d[i] *= norm;
        },
        2,
      );
    return {
      white,
      pink,
      brown,
      grit,
      room: room(0.62, 0.24, 0.006),
      hall: room(2.5, 0.07, 0.022),
      // Clay on clay: two tight clicks, no ring.
      chip: several(6, () => {
        const f = 2350 + rnd() * 900;
        return struck(
          0.06,
          [
            [f, 0.006, 1],
            [f * 1.63, 0.0045, 0.7],
            [f * 2.41, 0.003, 0.4],
            [820 + rnd() * 160, 0.008, 0.5],
          ],
          0.0016,
          0.6,
        );
      }),
      coin: several(4, () => {
        const f = 3100 + rnd() * 700;
        return struck(
          0.42,
          [
            [f, 0.12, 1],
            [f * 1.51, 0.09, 0.6],
            [f * 2.27, 0.06, 0.4],
            [f * 1.013, 0.11, 0.6],
          ],
          0.001,
          0.3,
        );
      }),
      clink: several(6, () => {
        const f = 1500 + rnd() * 900;
        return struck(
          0.2,
          [
            [f, 0.045, 1],
            [f * 1.71, 0.034, 0.8],
            [f * 2.43, 0.026, 0.7],
            [f * 3.57, 0.018, 0.5],
            [f * 0.52, 0.03, 0.7],
          ],
          0.002,
          0.8,
        );
      }),
      shard: several(6, () => {
        const f = 3000 + rnd() * 2400;
        return struck(
          0.3,
          [
            [f, 0.07, 1],
            [f * 1.33, 0.05, 0.8],
            [f * 1.87, 0.04, 0.6],
            [f * 2.31, 0.03, 0.4],
          ],
          0.0012,
          0.5,
        );
      }),
      tick: several(3, () => {
        const f = 1900 + rnd() * 400;
        return struck(
          0.03,
          [
            [f, 0.0035, 1],
            [f * 2.2, 0.002, 0.5],
          ],
          0.0008,
          0.7,
        );
      }),
      // Card stock: the edge, then the slap.
      card: several(4, () =>
        make(0.09, (d) => {
          let low = 0;
          const snap = Math.floor((0.009 + rnd() * 0.004) * sr);
          for (let i = 0; i < d.length; i += 1) {
            const t = i / sr,
              edge = Math.exp(-t / 0.006) * 0.55,
              slap = i > snap ? Math.exp(-(t - snap / sr) / 0.013) : 0;
            low += (rnd() * 2 - 1 - low) * (0.62 - 0.4 * clamp(t / 0.05));
            d[i] = low * (edge + slap) * 1.3;
          }
        }),
      ),
      stone: several(4, () =>
        make(0.34, (d) => {
          let low = 0;
          const cracks = [0, 0.018 + rnd() * 0.02, 0.05 + rnd() * 0.05];
          for (let i = 0; i < d.length; i += 1) {
            const t = i / sr;
            let e = 0;
            cracks.forEach((c, n) => {
              if (t >= c) e += Math.exp(-(t - c) / 0.03) * (1 - n * 0.28);
            });
            low += (rnd() * 2 - 1 - low) * 0.3;
            d[i] = low * e * 1.5;
          }
        }),
      ),
    };
  }

  function curve(shape) {
    const table = new Float32Array(2049);
    for (let i = 0; i < table.length; i += 1) table[i] = shape(i / 1024 - 1);
    return table;
  }
  const DRIVE = curve((x) => Math.tanh(x * 2.6) / Math.tanh(2.6));
  // Straight up to -4 dB, then rounds off below full scale.
  const CEILING = curve((x) => {
    const a = Math.abs(x),
      y = a < 0.62 ? a : 0.62 + 0.35 * Math.tanh((a - 0.62) / 0.35);
    return Math.sign(x) * y;
  });

  // ==== the desk ================================================================
  // One per AudioContext. Cues share its rooms, its glue compressor and its ceiling.
  class Desk {
    constructor(ctx, output = null) {
      this.ctx = ctx;
      this.bank = buildBank(ctx);
      this.bus = ctx.createGain();
      this.bus.gain.value = 1;
      const glue = ctx.createDynamicsCompressor();
      glue.threshold.value = -15;
      glue.knee.value = 9;
      glue.ratio.value = 3.2;
      glue.attack.value = 0.004;
      glue.release.value = 0.17;
      const ceiling = ctx.createWaveShaper();
      ceiling.curve = CEILING;
      this.level = ctx.createGain();
      this.level.gain.value = 0.3;
      this.bus.connect(glue);
      glue.connect(ceiling);
      ceiling.connect(this.level);
      this.level.connect(output || ctx.destination);
      this.rooms = {};
      [
        ["room", 0.9],
        ["hall", 1.15],
      ].forEach(([name, gain]) => {
        const send = ctx.createGain(),
          reverb = ctx.createConvolver(),
          back = ctx.createGain();
        reverb.normalize = false;
        reverb.buffer = this.bank[name];
        back.gain.value = gain;
        send.connect(reverb);
        reverb.connect(back);
        back.connect(this.bus);
        this.rooms[name] = send;
      });
    }
    setVolume(percent) {
      this.level.gain.value = volumeGain(percent);
    }
  }
  // 55 on the slider sits near -12 dBFS at the loudest moment, 100 near -6.
  function volumeGain(percent) {
    return 0.56 * clamp(Number(percent) / 100) ** 1.15;
  }

  // Inharmonic sets for struck metal and bells, as [ratio, relative decay, level].
  const METAL = {
    blade: [
      [1, 1, 0.7],
      [1.62, 0.85, 0.8],
      [2.41, 0.66, 1],
      [3.2, 0.5, 0.8],
      [4.07, 0.4, 0.6],
      [5.31, 0.28, 0.5],
    ],
    plate: [
      [1, 1, 1],
      [1.34, 0.8, 0.9],
      [1.83, 0.7, 0.8],
      [2.37, 0.5, 0.7],
      [2.95, 0.4, 0.6],
      [3.71, 0.3, 0.5],
      [5.42, 0.18, 0.4],
    ],
    gong: [
      [1, 1, 1],
      [1.19, 0.94, 0.7],
      [1.51, 0.86, 0.8],
      [2.02, 0.8, 0.7],
      [2.67, 0.62, 0.7],
      [3.02, 0.5, 0.5],
      [4.12, 0.36, 0.5],
      [5.24, 0.3, 0.5],
      [7.1, 0.24, 0.42],
      [9.83, 0.19, 0.36],
      [13.4, 0.15, 0.28],
      [17.9, 0.11, 0.2],
    ],
    bell: [
      [0.5, 1, 0.35],
      [1, 0.9, 1],
      [1.194, 0.6, 0.25],
      [2, 0.6, 0.45],
      [2.51, 0.4, 0.2],
      [3.01, 0.32, 0.2],
      [4.17, 0.2, 0.12],
    ],
    bar: [
      [1, 1, 1],
      [2.76, 0.5, 0.6],
      [5.4, 0.24, 0.35],
    ],
  };
  const VOWEL = {
    ah: [
      [730, 5, 1],
      [1090, 7, 0.6],
      [2440, 9, 0.25],
    ],
    oh: [
      [500, 5, 1],
      [840, 7, 0.5],
      [2400, 9, 0.12],
    ],
    oo: [
      [300, 4, 1],
      [760, 7, 0.3],
      [2240, 9, 0.06],
    ],
  };

  // ==== one cue =================================================================
  class Cue {
    constructor(desk, { start, clock, skipTo = 0, seed = 1, gain = 1, ...about } = {}) {
      Object.assign(this, about);
      this.desk = desk;
      this.ctx = desk.ctx;
      this.start = start;
      this.clock = clock;
      this.skipTo = skipTo;
      this.rnd = randomFrom(Math.floor(seed * 1e9) || 1);
      this.sources = [];
      this.endsAt = start;
      this.dry = this.ctx.createGain();
      this.dry.gain.value = gain;
      this.dry.connect(desk.bus);
      this.sends = {};
      Object.entries(desk.rooms).forEach(([name, node]) => {
        const send = this.ctx.createGain();
        send.gain.value = gain;
        send.connect(node);
        this.sends[name] = send;
      });
      this.sides = [-0.62, 0, 0.62].map((pan) => (pan ? this.panned(pan, this.dry) : this.dry));
      this.pick = (list) => list[Math.floor(this.rnd() * list.length) % list.length];
      this.range = (a, b) => lerp(a, b, this.rnd());
    }
    // Scene milliseconds to device seconds.
    at(ms) {
      return this.start + this.clock(ms) / 1000;
    }
    // A cue joined halfway (still pictures) drops what is already over.
    late(ms) {
      return ms < this.skipTo;
    }
    panned(pan, into) {
      const node = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
      if (!node) return into;
      node.pan.value = pan;
      node.connect(into);
      return node;
    }
    // Where a voice goes: its place in the stereo field, and how much of each room.
    place(node, { pan = 0, room = 0, hall = 0 } = {}, t0 = 0, t1 = 0) {
      let out = node;
      if (Array.isArray(pan) || pan) {
        const p = this.ctx.createStereoPanner?.();
        if (p) {
          const list = [].concat(pan);
          p.pan.setValueAtTime(list[0], t0);
          if (list.length > 1)
            list
              .slice(1)
              .forEach((v, i) => p.pan.linearRampToValueAtTime(v, lerp(t0, t1, (i + 1) / (list.length - 1))));
          node.connect(p);
          out = p;
        }
      }
      out.connect(this.dry);
      [
        ["room", room],
        ["hall", hall],
      ].forEach(([name, amount]) => {
        if (!amount) return;
        const send = this.ctx.createGain();
        send.gain.value = amount;
        out.connect(send);
        send.connect(this.sends[name]);
      });
    }
    glide(param, t0, seconds, list) {
      const f = [].concat(list);
      param.setValueAtTime(Math.max(1, f[0]), t0);
      f.slice(1).forEach((v, i) =>
        param.exponentialRampToValueAtTime(Math.max(1, v), t0 + (seconds * (i + 1)) / (f.length - 1)),
      );
    }
    // Attack, hold, fall. A swell grows like a reversed recording and is cut off.
    envelope(param, t0, peak, a, hold, fall, swell) {
      param.setValueAtTime(swell ? peak * 0.004 : 0, t0);
      if (swell) param.exponentialRampToValueAtTime(peak, t0 + a);
      else param.linearRampToValueAtTime(peak, t0 + a);
      param.setValueAtTime(peak, t0 + a + hold);
      param.setTargetAtTime(0, t0 + a + hold, Math.max(0.0025, fall / 4.2));
      return t0 + a + hold + fall * 1.45 + 0.02;
    }
    run(source, t0, t1, offset = null) {
      if (offset == null) source.start(t0);
      else source.start(t0, offset);
      source.stop(t1);
      this.sources.push(source);
      this.endsAt = Math.max(this.endsAt, t1);
      return source;
    }
    filter(type, t0, seconds, f, q = 0.8) {
      const node = this.ctx.createBiquadFilter();
      node.type = type;
      node.Q.value = q;
      this.glide(node.frequency, t0, seconds, f);
      return node;
    }
    drive(node, amount) {
      const pre = this.ctx.createGain(),
        shape = this.ctx.createWaveShaper(),
        post = this.ctx.createGain();
      pre.gain.value = amount;
      post.gain.value = 1 / Math.max(1, amount ** 0.55);
      shape.curve = DRIVE;
      node.connect(pre);
      pre.connect(shape);
      shape.connect(post);
      return post;
    }

    // ---- voices ----
    // Coloured noise through a moving filter: air, ink, fire, static, dust.
    noise(
      at,
      ms,
      {
        kind = "pink",
        type = "bandpass",
        f = 900,
        q = 0.8,
        gain = 0.3,
        a = 8,
        hold = 0,
        swell = false,
        flutter = null,
        rate = 1,
        ...place
      } = {},
    ) {
      if (this.late(at)) return;
      const t0 = this.at(at),
        s = this.at(at + ms) - t0,
        attack = Math.min(s, (a / ms) * s),
        rest = (hold / ms) * s;
      const source = this.ctx.createBufferSource();
      source.buffer = this.desk.bank[kind];
      source.loop = true;
      source.playbackRate.value = rate;
      const tone = this.filter(type, t0, s, f, q),
        amp = this.ctx.createGain(),
        end = this.envelope(amp.gain, t0, gain, attack, rest, Math.max(0.01, s - attack - rest), swell);
      source.connect(tone);
      let node = tone;
      if (flutter) {
        const am = this.ctx.createGain(),
          lfo = this.ctx.createOscillator(),
          depth = this.ctx.createGain();
        am.gain.value = 1 - flutter[1] / 2;
        lfo.type = flutter[2] || "sine";
        this.glide(lfo.frequency, t0, s, flutter[0]);
        depth.gain.value = flutter[1] / 2;
        lfo.connect(depth);
        depth.connect(am.gain);
        tone.connect(am);
        node = am;
        this.run(lfo, t0, end);
      }
      node.connect(amp);
      this.place(amp, place, t0, t0 + s);
      this.run(source, t0, end, this.rnd() * source.buffer.duration * 0.9);
    }
    // Pitched voice, optionally doubled, frequency-modulated, filtered or driven.
    tone(
      at,
      ms,
      {
        wave = "sine",
        f = 440,
        gain = 0.2,
        a = 5,
        hold = 0,
        swell = false,
        voices = 1,
        spread = 9,
        fm = null,
        vib = null,
        lp = null,
        q = 0.7,
        dirt = 0,
        ...place
      } = {},
    ) {
      if (this.late(at)) return;
      const t0 = this.at(at),
        s = this.at(at + ms) - t0,
        attack = Math.min(s, (a / ms) * s),
        rest = (hold / ms) * s,
        amp = this.ctx.createGain(),
        end = this.envelope(
          amp.gain,
          t0,
          gain / Math.sqrt(voices),
          attack,
          rest,
          Math.max(0.01, s - attack - rest),
          swell,
        );
      let into = amp;
      if (dirt) {
        const pre = this.ctx.createGain();
        this.drive(pre, dirt).connect(amp);
        into = pre;
      }
      if (lp) {
        const low = this.filter("lowpass", t0, s, lp, q);
        low.connect(into);
        into = low;
      }
      for (let i = 0; i < voices; i += 1) {
        const osc = this.ctx.createOscillator();
        osc.type = wave;
        osc.detune.value = voices > 1 ? (i / (voices - 1) - 0.5) * 2 * spread : 0;
        this.glide(osc.frequency, t0, s, f);
        if (fm) {
          const [ratio, depth, fade = 0.4] = fm,
            base = [].concat(f)[0],
            mod = this.ctx.createOscillator(),
            index = this.ctx.createGain();
          this.glide(
            mod.frequency,
            t0,
            s,
            [].concat(f).map((v) => v * ratio),
          );
          index.gain.setValueAtTime(depth * base, t0);
          index.gain.setTargetAtTime(0, t0, fade * s);
          mod.connect(index);
          index.connect(osc.frequency);
          this.run(mod, t0, end);
        }
        if (vib) {
          const lfo = this.ctx.createOscillator(),
            depth = this.ctx.createGain();
          lfo.frequency.value = vib[0];
          depth.gain.value = vib[1];
          lfo.connect(depth);
          depth.connect(osc.detune);
          this.run(lfo, t0, end);
        }
        osc.connect(into);
        this.run(osc, t0, end);
      }
      this.place(amp, place, t0, t0 + s);
    }
    // Weight. The pitch falls fast, and the drive keeps it audible on small speakers.
    boom(at, { f = [150, 44], ms = 420, gain = 0.8, drop = 0.2, click = 0.4, dirt = 2.2, ...place } = {}) {
      if (this.late(at)) return;
      const t0 = this.at(at),
        s = this.at(at + ms) - t0,
        osc = this.ctx.createOscillator(),
        amp = this.ctx.createGain(),
        end = this.envelope(amp.gain, t0, gain, 0.0015, s * 0.06, s, false);
      osc.frequency.setValueAtTime(f[0], t0);
      osc.frequency.exponentialRampToValueAtTime(f[1], t0 + s * drop);
      osc.frequency.exponentialRampToValueAtTime(f[1] * 0.8, end);
      const raw = this.ctx.createGain();
      osc.connect(raw);
      this.drive(raw, dirt).connect(amp);
      this.place(amp, place, t0, end);
      this.run(osc, t0, end);
      if (click)
        this.noise(at, 26, { kind: "white", type: "lowpass", f: [5200, 900], gain: gain * click, a: 0.6, ...place });
    }
    metal(at, set, f, { ms = 600, gain = 0.3, bright = 1, bloom = 0, ...place } = {}) {
      if (this.late(at)) return;
      const t0 = this.at(at),
        s = this.at(at + ms) - t0,
        sum = this.ctx.createGain(),
        list = METAL[set],
        total = Math.sqrt(list.reduce((v, p) => v + p[2] ** 2, 0));
      let last = t0;
      sum.gain.value = 1;
      list.forEach(([ratio, decay, level], i) => {
        const osc = this.ctx.createOscillator(),
          amp = this.ctx.createGain(),
          loud = (gain * level * (i ? bright : 1)) / total,
          a = 0.0012 + (bloom ? ((bloom / 1000) * i) / list.length : 0),
          end = this.envelope(amp.gain, t0, loud, a, 0, s * decay, false);
        osc.frequency.value = f * ratio * (1 + (this.rnd() - 0.5) * 0.004);
        osc.connect(amp);
        amp.connect(sum);
        this.run(osc, t0, end);
        last = Math.max(last, end);
      });
      this.place(sum, place, t0, last);
    }
    // Many small real objects: chips, coins, links, glass, stone.
    grains(
      name,
      at,
      span,
      count,
      { gain = 0.2, pitch = [0.9, 1.15], bend = 1, back = false, fade = null, wide = true, room = 0 } = {},
    ) {
      const list = this.desk.bank[name];
      let send = null;
      if (room) {
        send = this.ctx.createGain();
        send.gain.value = room;
        send.connect(this.sends.room);
      }
      for (let i = 0; i < count; i += 1) {
        const k = count > 1 ? i / (count - 1) : 0,
          when = at + span * k ** bend + (count > 2 ? (this.range(-0.35, 0.35) * span) / count : 0);
        if (this.late(when)) continue;
        const t0 = Math.max(this.start, this.at(when)),
          source = this.ctx.createBufferSource(),
          amp = this.ctx.createGain(),
          rate = this.range(pitch[0], pitch[1]);
        source.buffer = back ? this.reversed(name, Math.floor(this.rnd() * list.length)) : this.pick(list);
        source.playbackRate.value = rate;
        amp.gain.value = gain * this.range(0.55, 1) * (fade ? lerp(fade[0], fade[1], k) : 1);
        source.connect(amp);
        amp.connect(wide ? this.pick(this.sides) : this.dry);
        if (send) amp.connect(send);
        this.run(source, t0, t0 + source.buffer.duration / rate + 0.01);
      }
    }
    reversed(name, index) {
      const bank = this.desk.bank,
        key = "back:" + name;
      bank[key] = bank[key] || [];
      if (bank[key][index]) return bank[key][index];
      const from = bank[name][index],
        copy = this.ctx.createBuffer(1, from.length, from.sampleRate);
      copy.getChannelData(0).set(Float32Array.from(from.getChannelData(0)).reverse());
      bank[key][index] = copy;
      return copy;
    }
    // Voices singing one vowel. `breath` turns them from pitch toward air.
    choir(at, ms, notes, { vowel = "ah", gain = 0.2, a = 300, hold = 200, breath = 0.35, spread = 11, ...place } = {}) {
      if (this.late(at)) return;
      const t0 = this.at(at),
        s = this.at(at + ms) - t0,
        amp = this.ctx.createGain(),
        end = this.envelope(
          amp.gain,
          t0,
          gain,
          (a / ms) * s,
          (hold / ms) * s,
          Math.max(0.02, s - ((a + hold) / ms) * s),
          false,
        ),
        sum = this.ctx.createGain(),
        tract = this.ctx.createGain();
      sum.gain.value = 0.5 / Math.sqrt(notes.length);
      notes.forEach((f) =>
        [-1, 0.2, 1].forEach((d) => {
          const osc = this.ctx.createOscillator();
          osc.type = "sawtooth";
          osc.frequency.value = f;
          osc.detune.value = d * spread + this.range(-3, 3);
          osc.connect(sum);
          this.run(osc, t0, end);
        }),
      );
      if (breath) {
        const air = this.ctx.createBufferSource(),
          level = this.ctx.createGain();
        air.buffer = this.desk.bank.pink;
        air.loop = true;
        level.gain.value = breath;
        air.connect(level);
        level.connect(tract);
        this.run(air, t0, end, this.rnd());
      }
      sum.connect(tract);
      VOWEL[vowel].forEach(([f, q, level]) => {
        const band = this.filter("bandpass", t0, 0.01, f, q),
          g = this.ctx.createGain();
        g.gain.value = level * 2.4;
        tract.connect(band);
        band.connect(g);
        g.connect(amp);
      });
      this.place(amp, place, t0, t0 + s);
    }

    // ---- phrases used by more than one score ----
    whoosh(at, ms, { f = [500, 2600, 900], gain = 0.35, pan = 0, q = 1.1, ...place } = {}) {
      this.noise(at, ms, { kind: "pink", f, q, gain: gain * 1.5, a: ms * 0.62, pan, ...place });
      this.noise(at, ms, {
        kind: "white",
        type: "highpass",
        f: f.map((v) => v * 2.4),
        gain: gain * 0.16,
        a: ms * 0.7,
        pan,
        ...place,
      });
    }
    chime(at, notes, { step = 70, ms = 900, gain = 0.2, hall = 0.35, pan = 0 } = {}) {
      notes.forEach((f, i) => this.metal(at + i * step, "bell", f, { ms: ms * (1 + i * 0.08), gain, hall, pan }));
    }
    heart(at, gain = 0.6) {
      this.boom(at, { f: [86, 46], ms: 170, gain, click: 0.1, dirt: 3, room: 0.12 });
      this.boom(at + 118, { f: [70, 40], ms: 190, gain: gain * 0.62, click: 0.05, dirt: 3, room: 0.12 });
    }
    zap(at, ms, { f = [1500, 380], gain = 0.2, pan = 0, room = 0.1 } = {}) {
      this.tone(at, ms, {
        wave: "sawtooth",
        f,
        lp: [f[0] * 3, f[f.length - 1] * 2.4],
        gain,
        a: 2,
        pan,
        room,
        fm: [0.5, 1.2, 0.5],
      });
      this.noise(at, ms * 0.8, { kind: "grit", type: "highpass", f: 1400, gain: gain * 1.8, a: 2, pan });
    }
    fire(at, ms, gain = 0.5) {
      this.noise(at, ms, {
        kind: "brown",
        type: "lowpass",
        f: [260, 1900, 500],
        q: 0.6,
        gain: gain * 1.1,
        a: 60,
        hold: ms * 0.25,
        room: 0.15,
      });
      this.noise(at, ms, { kind: "pink", f: [700, 2400, 900], q: 0.5, gain: gain * 0.4, a: 50, hold: ms * 0.2 });
      this.noise(at + 40, ms, { kind: "grit", type: "highpass", f: 900, gain: gain * 1.5, a: 80, hold: ms * 0.45 });
    }
    slam(at, { f = 170, gain = 0.7, ms = 420, room = 0.3 } = {}) {
      this.boom(at, { f: [f, f * 0.32], ms, gain, room });
      this.metal(at, "plate", f * 1.12, { ms: ms * 1.1, gain: gain * 0.62, room });
      this.noise(at, 90, { kind: "white", f: [2600, 700], q: 0.6, gain: gain * 0.5, a: 1, room });
    }
    // Every failure ends the same way, whatever stopped it.
    refuse(at) {
      this.boom(at, { f: [138, 58], ms: 240, gain: 0.62, click: 0.5, room: 0.2 });
      [116, 123].forEach((f) =>
        this.tone(at + 10, 330, {
          wave: "sawtooth",
          f: [f, f * 0.88],
          lp: [900, 260],
          gain: 0.15,
          a: 6,
          hold: 90,
          room: 0.15,
        }),
      );
      this.noise(at + 30, 420, { kind: "pink", f: [1300, 240], gain: 0.16, a: 20 });
    }
  }

  // ==== scores ==================================================================
  const SCORES = {
    // 恐吓: something breathes in, roars, and the chains go across.
    INTIMIDATION(q) {
      const ROAR = 1050,
        LOCK = 2150;
      q.noise(0, 1040, { kind: "brown", type: "lowpass", f: [70, 260], gain: 0.7, a: 900, swell: true });
      q.tone(120, 930, { f: [38, 47], gain: 0.32, a: 800, dirt: 3 });
      q.noise(560, 480, { f: [260, 980], q: 2.4, gain: 0.5, a: 470, swell: true, room: 0.2 });
      [58, 77, 87].forEach((f, i) =>
        q.tone(ROAR - 10, 900, {
          wave: "sawtooth",
          f: [f * 1.5, f * 1.16, f * 0.8],
          voices: 2,
          spread: 24,
          vib: [27 + i * 5, 130],
          lp: [3800, 1400, 420],
          gain: 0.42,
          a: 45,
          hold: 330,
          dirt: 5,
          room: 0.2,
          hall: 0.25,
        }),
      );
      [
        [430, 4, 0.9],
        [980, 5, 0.95],
        [2400, 2.4, 0.75],
      ].forEach(([f, w, g]) =>
        q.noise(ROAR, 880, {
          kind: "pink",
          f: [f * 1.25, f, f * 0.7],
          q: w,
          gain: g,
          a: 40,
          hold: 300,
          flutter: [[34, 22], 0.85, "sawtooth"],
          hall: 0.2,
        }),
      );
      q.boom(ROAR, { f: [120, 30], ms: 900, gain: 0.9, hall: 0.3 });
      for (let i = 0; i < 4; i += 1) {
        q.grains("clink", 1560 + i * 85, 330, 8, { gain: 0.24, pitch: [0.75, 1.35], bend: 0.7, room: 0.25 });
        q.metal(1560 + i * 85 + 320, "bar", 720 + i * 90, { ms: 110, gain: 0.2, pan: i % 2 ? 0.4 : -0.4, room: 0.3 });
      }
      q.slam(LOCK, { f: 176, gain: 0.8 });
      q.grains("clink", LOCK, 220, 9, { gain: 0.24, pitch: [0.5, 0.9], room: 0.3 });
      q.slam(LOCK + 70, { f: 212, gain: 0.42, ms: 300 });
    },

    // 血战: the pot boils, two blades arrive, and they meet.
    BLOOD_BATTLE(q) {
      const HIT = 1120;
      q.noise(100, 1000, { kind: "brown", f: [130, 420], q: 1.2, gain: 0.75, a: 800, flutter: [[7, 15], 0.7] });
      for (let i = 0; i < 11; i += 1) {
        const at = 300 + i * 66 + q.range(-20, 20),
          f = q.range(130, 260);
        q.tone(at, 70, { f: [f, f * 2.2], gain: 0.13, a: 8, pan: q.range(-0.4, 0.4) });
      }
      [
        [600, -0.7, 1240],
        [780, 0.7, 1480],
      ].forEach(([at, pan, f]) => {
        q.whoosh(at, 350, { f: [420, 3600, 1500], pan: [pan, pan * 0.15], gain: 0.42 });
        q.metal(at + 325, "blade", f, { ms: 420, gain: 0.2, pan: pan * 0.4, room: 0.3 });
      });
      clash(q, HIT, 1);
      q.tone(HIT + 120, 1200, {
        wave: "sawtooth",
        f: [65.4, 61],
        voices: 2,
        lp: [420, 110],
        gain: 0.2,
        a: 60,
        hold: 200,
      });
      if (q.variant === "dual") {
        [0, 90].forEach((d, i) =>
          q.whoosh(HIT + 70 + d, 350, { f: [500, 4200, 1700], pan: i ? [0.8, 0.1] : [-0.8, -0.1], gain: 0.4 }),
        );
        clash(q, HIT + 430, 1.25);
      }
    },
    "blood-upgrade"(q) {
      clash(q, 20, 1.25);
      q.tone(150, 1100, { wave: "sawtooth", f: [58, 50], voices: 2, lp: [520, 110], gain: 0.22, a: 40, hold: 200 });
    },

    // 绝境: three weaker beats, a flat line, then ignition.
    DESPERATION(q) {
      [
        [330, 0.8],
        [585, 0.6],
        [815, 0.4],
      ].forEach(([at, g]) => {
        q.heart(at, g);
        q.tone(at, 80, { f: 1046, gain: 0.1 * (0.5 + g), a: 3, room: 0.2 });
      });
      q.tone(1000, 420, { f: 1046, gain: 0.13, a: 3, hold: 395, room: 0.15 });
      q.noise(1120, 300, { kind: "pink", f: [300, 1700], gain: 0.4, a: 295, swell: true });
      q.boom(1420, { f: [170, 36], ms: 620, gain: 0.95, room: 0.3 });
      q.fire(1420, 1150, 0.62);
      [131, 196, 262, 392].forEach((f) =>
        q.tone(1430, 980, {
          wave: "sawtooth",
          f,
          voices: 2,
          lp: [400, 2600, 500],
          gain: 0.14,
          a: 40,
          hold: 260,
          hall: 0.25,
        }),
      );
      q.metal(1470, "bell", 784, { ms: 700, gain: 0.16, hall: 0.3 });
    },

    // 防守: plates lock in place, then three blows ring off them.
    DEFENSE(q) {
      for (let i = 0; i < 9; i += 1) {
        const k = i / 8;
        q.tone(280 + i * 92, 130, {
          wave: "triangle",
          f: [520 + k * 620, 540 + k * 640],
          gain: 0.13,
          a: 2,
          pan: (i % 2 ? 1 : -1) * 0.5 * (1 - k),
          room: 0.3,
        });
        q.grains("shard", 280 + i * 92, 1, 1, { gain: 0.1, pitch: [0.7 + k * 0.3, 0.8 + k * 0.3], room: 0.3 });
      }
      [196, 294, 392].forEach((f) =>
        q.tone(260, 1750, { f, voices: 2, spread: 5, gain: 0.07, a: 800, hold: 500, hall: 0.2 }),
      );
      q.chime(1080, [587, 784], { step: 0, ms: 700, gain: 0.16 });
      [1330, 1540, 1760].forEach((at, i) => {
        q.whoosh(at - 220, 235, { f: [700, 3200, 1600], pan: [[-0.6, 0.6, 0][i], [-0.3, 0.28, 0][i]], gain: 0.26 });
        q.boom(at, { f: [190, 70], ms: 230, gain: 0.55, room: 0.2 });
        q.tone(at, 420, {
          f: [430 - i * 34, 372 - i * 34],
          fm: [1.41, 3.2, 0.22],
          gain: 0.3,
          a: 2,
          room: 0.3,
          hall: 0.15,
        });
        q.grains("shard", at, 90, 4, { gain: 0.16, pitch: [0.8, 1.2], room: 0.3 });
      });
      q.noise(1960, 520, { kind: "white", type: "highpass", f: [2400, 6400], gain: 0.05, a: 120 });
      q.grains("shard", 1980, 420, 8, { gain: 0.06, pitch: [1.2, 1.7], fade: [1, 0.2], room: 0.4 });
    },

    // 千术: palmed, shuffled, swapped.
    CHEAT(q) {
      q.grains("card", 60, 1, 1, { gain: 0.5, wide: false });
      [430, 520, 604, 684, 760, 832].forEach((at, i) =>
        q.grains("card", at, 1, 1, { gain: 0.42, pitch: [1 + i * 0.07, 1.04 + i * 0.07] }),
      );
      if (q.failed) {
        q.whoosh(890, 440, { f: [500, 2400, 1500], gain: 0.34 });
        q.refuse(1330);
        q.grains("card", 1880, 1, 1, { gain: 0.42, pitch: [0.8, 0.85], wide: false });
        return;
      }
      q.whoosh(880, 620, { f: [420, 2700, 800], pan: [-0.6, 0.6], gain: 0.3 });
      q.whoosh(900, 600, { f: [600, 3300, 1000], pan: [0.6, -0.6], gain: 0.26 });
      q.zap(1190, 240, { f: [1250, 260], gain: 0.24, room: 0.25 });
      q.noise(1190, 420, { f: [1900, 300], gain: 0.4, a: 6, room: 0.2 });
      q.boom(1190, { f: [150, 62], ms: 200, gain: 0.35, click: 0.2 });
      q.grains("card", 1500, 26, 2, { gain: 0.75, pitch: [0.72, 0.82], room: 0.2 });
      q.boom(1500, { f: [150, 80], ms: 130, gain: 0.36 });
      q.grains("card", 1840, 1, 1, { gain: 0.55, pitch: [1.1, 1.2], wide: false });
      q.chime(1880, [1568, 2093], { step: 85, ms: 620, gain: 0.13, hall: 0.4 });
    },

    // 深呼吸: in, held, out.
    DEEP_BREATH(q) {
      if (q.variant === "refund") {
        const n = clamp(Math.round(Number(q.data.amount)) || 2, 1, 4);
        for (let i = 0; i < n; i += 1) {
          q.tone(130 + i * 130, 560 - i * 52, { f: [1700, 620], gain: 0.05, a: 260 });
          q.tone(700 + i * 78, 90, { f: [640 + i * 130, 1500 + i * 220], gain: 0.2, a: 4, room: 0.3 });
        }
        q.chime(760, [523, 784, 1047].slice(0, n + 1), { step: 95, ms: 900, gain: 0.2 });
        return;
      }
      q.noise(60, 1110, { kind: "pink", f: [340, 1500], q: 1.1, gain: 0.75, a: 1095, swell: true, room: 0.15 });
      [196, 262, 392].forEach((f, i) =>
        q.tone(120, 1060, {
          wave: "triangle",
          f: [f * 0.985, f],
          voices: 2,
          gain: 0.09,
          a: 1030,
          swell: true,
          pan: (i - 1) * 0.4,
        }),
      );
      q.boom(1290, { f: [62, 44], ms: 150, gain: 0.3, click: 0 });
      q.noise(1440, 1000, { kind: "pink", f: [1250, 260], q: 0.8, gain: 0.95, a: 55, hold: 90, hall: 0.3 });
      q.noise(1440, 760, { kind: "white", type: "highpass", f: [3200, 6200], gain: 0.05, a: 60 });
      [196, 262, 392, 587].forEach((f, i) =>
        q.tone(1450, 1500, { f, voices: 2, spread: 6, gain: 0.1, a: 90, hold: 200, hall: 0.4, pan: (i - 1.5) * 0.35 }),
      );
      q.tone(2020, 110, { f: [560, 1450], gain: 0.2, a: 4, room: 0.35 });
      q.metal(2030, "bell", 784, { ms: 700, gain: 0.13, hall: 0.4 });
    },

    // 感知: an echo out, a different echo back.
    PERCEPTION(q) {
      q.tone(260, 1300, { f: [1180, 1160], gain: 0.36, a: 4, hall: 0.6 });
      q.tone(260, 500, { f: [92, 60], gain: 0.4, a: 10 });
      [640, 1020].forEach((at, i) =>
        q.tone(at, 700, { f: 1165, gain: 0.09 / (i + 1), a: 5, pan: i ? 0.5 : -0.5, hall: 0.6 }),
      );
      [590, 650, 710, 770, 830].forEach((at, i) =>
        q.tone(at, 120, { f: 1560 + i * 70, gain: 0.035, a: 4, pan: (i - 2) * 0.3, hall: 0.2 }),
      );
      q.tone(1230, 1100, { f: [880, 862], fm: [2.01, 0.5, 0.5], gain: 0.24, a: 5, hall: 0.6 });
      q.boom(1230, { f: [92, 52], ms: 260, gain: 0.35, click: 0 });
      q.noise(1400, 575, { f: [500, 2300], q: 1.8, gain: 0.34, a: 565, swell: true });
      q.tone(1420, 560, { f: [410, 820], gain: 0.1, a: 550, swell: true });
      [
        [523, 0],
        [784, 90],
      ].forEach(([f, d]) => q.metal(1980 + d, "bell", f, { ms: 1200, gain: 0.24, hall: 0.55 }));
      q.tone(1980, 700, { f: [131, 130], gain: 0.2, a: 10, hold: 80 });
    },

    // 情报: lock, two passes, a projected card.
    INTEL_ONE(q) {
      [398, 440].forEach((at) => {
        q.grains("tick", at, 1, 1, { gain: 0.45, wide: false });
        q.tone(at, 40, { wave: "square", f: 1760, lp: 4200, gain: 0.08, a: 1 });
      });
      [
        [420, 440, [230, 920], [-0.5, 0.5]],
        [860, 440, [920, 230], [0.5, -0.5]],
      ].forEach(([at, ms, f, pan]) => {
        q.tone(at, ms, { wave: "sawtooth", f, voices: 2, lp: [1100, 2400, 1100], gain: 0.16, a: 60, hold: 280, pan });
        q.noise(at, ms, { kind: "white", f: f.map((v) => v * 5), q: 5, gain: 0.3, a: 80, hold: 240, pan });
      });
      q.tone(1290, 1400, { wave: "sawtooth", f: 131, voices: 2, lp: 420, gain: 0.13, a: 50, hold: 700 });
      q.boom(1300, { f: [120, 62], ms: 200, gain: 0.35, click: 0.3 });
      for (let i = 0; i < 16; i += 1)
        q.tone(1320 + i * 34, 30, {
          wave: "square",
          f: q.pick([1320, 1568, 1760, 2093, 2637, 3136]),
          lp: 5200,
          gain: 0.045,
          a: 1,
          pan: q.range(-0.6, 0.6),
        });
      if (q.failed) {
        q.noise(1750, 520, {
          kind: "white",
          f: [2600, 1200],
          q: 0.9,
          gain: 0.3,
          a: 20,
          hold: 330,
          flutter: [31, 1, "square"],
        });
        q.refuse(2200);
        return;
      }
      [
        [1568, 0],
        [2093, 105],
      ].forEach(([f, d]) => {
        q.tone(1950 + d, 90, { f, gain: 0.2, a: 2, room: 0.2 });
        q.metal(1950 + d, "bell", f, { ms: 520, gain: 0.12, hall: 0.35 });
      });
    },

    // 灵视: an eye opens, blinks, and reads.
    CLAIRVOYANCE(q) {
      q.noise(300, 1250, {
        kind: "white",
        f: [3200, 7400],
        q: 2.4,
        gain: 0.1,
        a: 700,
        hold: 200,
        flutter: [[13, 21], 0.7],
        hall: 0.4,
      });
      q.choir(140, 1700, [131, 196, 262, 392], { vowel: "ah", gain: 0.3, a: 520, hold: 720, hall: 0.4 });
      q.tone(140, 1900, { f: [65, 66], voices: 2, gain: 0.2, a: 520, hold: 800 });
      q.noise(420, 360, { f: [700, 2800], q: 0.9, gain: 0.32, a: 230, hall: 0.2 });
      q.noise(1000, 120, { kind: "white", f: [2400, 900], q: 0.7, gain: 0.26, a: 25 });
      q.tone(900, 580, { f: [330, 990], vib: [9, 35], gain: 0.13, a: 480, hall: 0.3 });
      q.noise(960, 520, { kind: "grit", type: "highpass", f: 2200, gain: 0.22, a: 200, hold: 260 });
      q.boom(1480, { f: [140, 52], ms: 320, gain: 0.5, click: 0.2, hall: 0.2 });
      q.metal(1480, "bell", 1047, { ms: 1300, gain: 0.3, hall: 0.5 });
      q.metal(1480, "bell", 1568, { ms: 1000, gain: 0.14, hall: 0.5 });
      const count = clamp(Math.round(Number(q.data.events)) || 0, 0, 9),
        scale = [1047, 1175, 1319, 1568, 1760, 2093, 2349, 2637, 3136];
      for (let i = 0; i < count; i += 1)
        q.metal(1740 + i * 85, "bell", scale[i], {
          ms: 420,
          gain: 0.13,
          pan: (i / Math.max(1, count - 1) - 0.5) * 0.9,
          hall: 0.35,
        });
      q.noise(2620, 440, { f: [2200, 420], q: 1.2, gain: 0.16, a: 380 });
    },

    // 警觉: two flinches.
    ALERT(q) {
      [
        [90, 1, 1480],
        [330, 1.35, 1760],
      ].forEach(([at, g, f]) => {
        q.tone(at, 300, { f: [f, f * 0.97], fm: [1.414, 3.4, 0.16], gain: 0.2 * g, a: 1, room: 0.25, hall: 0.15 });
        q.noise(at, 150, { kind: "white", type: "highpass", f: [3400, 5200], gain: 0.2 * g, a: 1 });
        q.boom(at, { f: [130, 66], ms: 130, gain: 0.34 * g, click: 0.2 });
      });
      q.tone(480, 800, { f: [185, 174], fm: [1.06, 1.2, 0.7], gain: 0.1, a: 60, hall: 0.4 });
    },

    // 试探: a dart, and how long it quivers.
    PROBE(q) {
      q.tone(190, 250, { wave: "sawtooth", f: [120, 210], lp: [500, 1100], gain: 0.12, a: 220 });
      q.whoosh(430, 300, { f: [700, 4200, 2600], gain: 0.4 });
      q.boom(720, { f: [230, 92], ms: 180, gain: 0.72, click: 0.7, room: 0.25 });
      q.metal(720, "bar", 640, { ms: 90, gain: 0.34, room: 0.25 });
      q.tone(730, 480, { wave: "sawtooth", f: [98, 92], lp: [2000, 500], vib: [46, 260], gain: 0.24, a: 2, room: 0.2 });
      q.metal(880, "bell", 2093, { ms: 700, gain: 0.12, hall: 0.35 });
      q.metal(960, "bell", 2637, { ms: 600, gain: 0.08, hall: 0.35 });
    },

    // 压轴: a light runs round the room, then the curtain.
    LAST_ACT(q) {
      q.whoosh(160, 1320, { f: [380, 1500, 3200], gain: 0.34, pan: 0.5 });
      [523, 659, 784, 988].forEach((f, i) => q.metal(300 + i * 270, "bell", f, { ms: 420, gain: 0.09, hall: 0.3, pan: [0.6, 0.2, -0.4, -0.1][i] }));
      q.boom(1500, { f: [150, 48], ms: 420, gain: 0.7, room: 0.3 });
      q.choir(1500, 1150, [262, 392, 523], { vowel: "ah", gain: 0.16, a: 60, hold: 420, hall: 0.4 });
      q.chime(1560, [1047, 1319, 1568], { step: 80, ms: 800, gain: 0.12, hall: 0.4 });
    },

    // 押宝: a few chips, set down, and a click that closes it.
    SIDE_BET(q) {
      q.grains("coin", 180, 640, 12, { gain: 0.2, pitch: [0.9, 1.3], room: 0.2 });
      q.boom(900, { f: [210, 88], ms: 170, gain: 0.55, click: 0.6, room: 0.2 });
      q.grains("coin", 900, 150, 5, { gain: 0.32, pitch: [0.8, 1], room: 0.25 });
      q.metal(1180, "bar", 880, { ms: 120, gain: 0.2, room: 0.2 });
      q.chime(1240, [784, 1175], { step: 90, ms: 620, gain: 0.13 });
    },

    // 悬赏: iron swings shut, then the brand.
    BOUNTY(q) {
      q.whoosh(60, 460, { f: [300, 1500, 700], gain: 0.34 });
      [-0.5, 0.5].forEach((pan, i) => q.metal(700 + i * 60, "plate", 236 + i * 30, { ms: 320, gain: 0.28, room: 0.25, pan }));
      q.slam(1240, { f: 150, gain: 0.72, ms: 460 });
      q.noise(1240, 1050, { kind: "white", type: "highpass", f: [5200, 2100], gain: 0.2, a: 6, hold: 160, room: 0.2 });
      q.fire(1260, 1150, 0.34);
      q.tone(1240, 760, { wave: "sawtooth", f: [98, 87], voices: 2, spread: 14, lp: [1500, 320], gain: 0.2, a: 6, room: 0.2 });
    },

    // 征税: one blow of the seal, then everybody's chips.
    TAX(q) {
      q.whoosh(300, 540, { f: [320, 1500, 500], gain: 0.34 });
      q.slam(860, { f: 128, gain: 0.72, ms: 420 });
      q.metal(864, "plate", 262, { ms: 420, gain: 0.3, room: 0.25 });
      q.metal(1000, "bell", 784, { ms: 520, gain: 0.12, hall: 0.3 });
      q.grains("chip", 1080, 820, 40, { gain: 0.34, bend: 0.9, fade: [0.6, 1], room: 0.15 });
      q.boom(1900, { f: [160, 66], ms: 240, gain: 0.5, room: 0.2 });
      q.chime(1910, [1047, 1319, 1568], { step: 66, ms: 620, gain: 0.14 });
    },

    // 图穷匕见: paper unrolls, a breath, steel.
    DAGGER(q) {
      q.noise(160, 820, { kind: "pink", f: [900, 2300], q: 0.8, gain: 0.34, a: 200, hold: 420, room: 0.2 });
      for (let i = 0; i < 6; i += 1) q.grains("tick", 220 + i * 125, 1, 1, { gain: 0.16, pitch: [0.5, 0.6] });
      q.tone(880, 560, { wave: "sawtooth", f: [98, 117], voices: 2, spread: 12, lp: [300, 1300], gain: 0.17, a: 420 });
      q.metal(900, "blade", 2093, { ms: 700, gain: 0.26, hall: 0.35 });
      q.whoosh(1170, 320, { f: [900, 5200, 2400], gain: 0.44 });
      q.boom(1480, { f: [210, 52], ms: 420, gain: 0.95, click: 0.7, room: 0.25 });
      q.metal(1482, "blade", 1240, { ms: 820, gain: 0.4, room: 0.25, hall: 0.2 });
      q.tone(1490, 560, { wave: "sawtooth", f: [104, 98], lp: [1900, 400], vib: [41, 240], gain: 0.22, a: 2, room: 0.2 });
      q.heart(2050, 0.5);
    },

    // 最佳观众: two lamps click on, then applause.
    SPECTATE(q) {
      q.whoosh(240, 820, { f: [260, 900, 500], gain: 0.24 });
      [420, 640].forEach((at, i) => q.metal(at, "plate", 420 + i * 90, { ms: 140, gain: 0.26, room: 0.3, pan: i ? 0.5 : -0.5 }));
      q.boom(1100, { f: [130, 58], ms: 260, gain: 0.46, room: 0.3 });
      q.chime(1110, [784, 988, 1175, 1568], { step: 70, ms: 760, gain: 0.13, hall: 0.4 });
      for (let i = 0; i < 26; i += 1) {
        const at = 1200 + i * 38 + q.range(-14, 14);
        q.noise(at, 46, { kind: "white", f: [q.range(1100, 1900), 900], q: 0.9, gain: 0.3 * (1 - Math.abs(i - 9) / 22), a: 1, pan: q.range(-0.7, 0.7), room: 0.3 });
      }
    },

    // 外星来电: a wobbling hum comes in, a beam, and three tones.
    ALIEN_CALL(q) {
      q.tone(60, 2500, { f: [520, 330], vib: [7, 38], gain: 0.11, a: 300, hold: 1700, pan: [0.7, 0], hall: 0.35 });
      q.tone(60, 2500, { wave: "sawtooth", f: [66, 98], voices: 2, lp: [220, 520, 260], gain: 0.16, a: 300, hold: 1700 });
      q.noise(620, 900, { f: [700, 3600], q: 4, gain: 0.2, a: 420, hold: 300, hall: 0.25 });
      [[1200, 784], [1360, 1175], [1540, 1568]].forEach(([at, f]) => q.tone(at, 260, { f: [f, f * 1.01], fm: [2, 1.4, 0.3], gain: 0.16, a: 4, hall: 0.4 }));
      q.boom(1540, { f: [170, 78], ms: 200, gain: 0.42, room: 0.2 });
      q.tone(2380, 480, { f: [330, 1400], vib: [11, 60], gain: 0.1, a: 60, pan: [0, -0.7], hall: 0.4 });
    },

    // 商业保险: cloth snaps open, chips are counted.
    INSURANCE(q) {
      q.whoosh(260, 320, { f: [500, 1800, 900], gain: 0.3 });
      q.noise(560, 200, { kind: "white", f: [2600, 500], q: 0.6, gain: 0.55, a: 1, room: 0.25 });
      q.boom(560, { f: [170, 74], ms: 220, gain: 0.6, click: 0.4, room: 0.25 });
      q.grains("chip", 720, 820, 24, { gain: 0.32, bend: 1, fade: [0.7, 1], room: 0.15 });
      q.choir(1100, 1100, [262, 330, 392], { vowel: "ah", gain: 0.13, a: 80, hold: 380, hall: 0.4 });
      q.chime(1120, [784, 988, 1319, 1568], { step: 84, ms: 820, gain: 0.15, hall: 0.35 });
    },

    // 喜上眉梢: a bough stretches, every blossom rings a bell of its own, and the presents land with the last.
    SWEEP(q) {
      q.noise(20, 1000, { kind: "brown", f: [170, 460], q: 2.4, gain: 0.34, a: 420, flutter: [[11, 23], 0.6], pan: [-0.35, 0.3] });
      [523, 587, 659, 784, 880, 1047].forEach((f, i) => {
        const at = 420 + i * 165,
          pan = (i / 5 - 0.5) * 0.9;
        q.noise(at, 130, { kind: "pink", f: [1100, 3000], q: 0.8, gain: 0.13, a: 24, pan });
        q.metal(at + 20, "bell", f, { ms: 620, gain: 0.12, hall: 0.35, pan });
      });
      q.grains("chip", 1060, 600, 24, { gain: 0.27, bend: 0.9, fade: [0.5, 1], room: 0.15 });
      q.whoosh(1280, 360, { f: [500, 1900, 3600], gain: 0.24 });
      q.boom(1640, { f: [180, 74], ms: 280, gain: 0.58, room: 0.25 });
      q.metal(1642, "gong", 131, { ms: 1500, gain: 0.3, hall: 0.35 });
      q.chime(1650, [1047, 1319, 1568, 2093], { step: 76, ms: 900, gain: 0.15, hall: 0.4 });
      q.noise(2470, 760, { kind: "white", type: "highpass", f: [3000, 6400], gain: 0.045, a: 260, pan: [-0.3, 0.4] });
    },

    // 斩杀: two heartbeats, then the cut.
    EXECUTE(q) {
      q.heart(120, 0.75);
      q.heart(360, 0.9);
      q.noise(520, 230, { kind: "white", type: "highpass", f: [1800, 7000], gain: 0.28, a: 225, swell: true });
      q.noise(755, 320, { kind: "white", f: [9000, 1500], q: 0.6, gain: 0.75, a: 1, pan: [-0.7, 0.7], hall: 0.25 });
      q.metal(758, "blade", 1960, { ms: 1200, gain: 0.44, hall: 0.35 });
      q.boom(770, { f: [205, 30], ms: 900, gain: 1.05, hall: 0.3 });
      q.grains("shard", 820, 800, 22, { gain: 0.24, pitch: [0.5, 1.1], bend: 1.5, fade: [1, 0.3], room: 0.35 });
      q.metal(790, "gong", 65, { ms: 1900, gain: 0.4, hall: 0.35 });
    },

    // 亮牌: the sweep, and a card turning wherever it passes.
    OPEN_CARD(q) {
      q.whoosh(240, 1080, { f: [700, 3600, 1800], gain: 0.34, pan: 0 });
      [440, 760, 1080, 1360].forEach((at, i) => {
        q.noise(at, 110, { kind: "white", f: [1800, 4200], q: 0.8, gain: 0.26, a: 8, pan: -0.6 + i * 0.4 });
        q.metal(at + 90, "bell", [1047, 1175, 1319, 1568][i], { ms: 520, gain: 0.1, hall: 0.35, pan: -0.6 + i * 0.4 });
      });
      q.boom(1500, { f: [180, 80], ms: 190, gain: 0.42, room: 0.2 });
    },

    // 反制: six wires go up and vanish. Sprung: the alarm, then the cut.
    COUNTER(q) {
      if (q.variant === "arm") {
        for (let i = 0; i < 6; i += 1) {
          const pan = i % 2 ? 0.55 : -0.55;
          q.zap(330 + i * 95, 130, { f: [1900 + i * 110, 520 + i * 40], gain: 0.16, pan: [pan, -pan] });
          q.grains("tick", 520 + i * 95, 1, 1, { gain: 0.3, pitch: [0.8, 0.9] });
        }
        q.tone(330, 1520, {
          wave: "sawtooth",
          f: 98,
          voices: 2,
          spread: 13,
          lp: [260, 620, 160],
          gain: 0.2,
          a: 500,
          hold: 650,
        });
        q.tone(1180, 470, { f: [1900, 3100], gain: 0.07, a: 230, pan: [-0.7, 0.7], hall: 0.4 });
        q.metal(1650, "bell", 1568, { ms: 500, gain: 0.09, hall: 0.4 });
        return;
      }
      q.whoosh(150, 620, { f: [260, 1500, 900], gain: 0.34 });
      q.tone(150, 640, { f: [150, 330], fm: [1.5, 1.4, 1], gain: 0.16, a: 480 });
      for (let i = 0; i < 4; i += 1)
        q.tone(760 + i * 92, 60, {
          wave: "square",
          f: i % 2 ? 1047 : 784,
          lp: 3200,
          gain: 0.13,
          a: 1,
          hold: 34,
          room: 0.15,
        });
      q.tone(760, 380, {
        wave: "sawtooth",
        f: 117,
        voices: 2,
        spread: 18,
        lp: 1500,
        vib: [33, 90],
        gain: 0.2,
        a: 6,
        hold: 340,
      });
      q.noise(1080, 70, { kind: "white", type: "highpass", f: [2500, 9000], gain: 0.3, a: 60 });
      q.noise(1130, 260, { kind: "white", f: [6800, 900], q: 0.7, gain: 0.75, a: 1, pan: [-0.5, 0.5], room: 0.25 });
      q.metal(1130, "blade", 1720, { ms: 900, gain: 0.42, room: 0.2, hall: 0.25 });
      q.boom(1136, { f: [190, 38], ms: 560, gain: 0.95, hall: 0.2 });
      q.grains("shard", 1150, 620, 22, { gain: 0.24, pitch: [0.6, 1.3], bend: 1.6, fade: [1, 0.35], room: 0.35 });
      q.tone(1170, 760, { wave: "sawtooth", f: [540, 44], lp: [2200, 160], gain: 0.2, a: 5, hold: 200 });
      q.slam(1600, { f: 150, gain: 0.55, ms: 300 });
    },

    // 公平: a balance creaks and falls level.
    FAIRNESS(q) {
      q.choir(60, 1420, [131, 196, 262], { vowel: "oo", gain: 0.26, a: 620, hold: 650, breath: 0.2, hall: 0.4 });
      q.grains("clink", 500, 260, 6, { gain: 0.12, pitch: [0.6, 0.9], room: 0.3 });
      [
        [820, 300],
        [1140, 270],
      ].forEach(([at, f], i) =>
        q.noise(at, 260, {
          kind: "pink",
          f: [f, f * 1.5, f * 1.1],
          q: 16,
          gain: 0.8,
          a: 110,
          flutter: [[52, 74], 0.9, "sawtooth"],
          pan: i ? 0.4 : -0.4,
          room: 0.3,
        }),
      );
      q.noise(1220, 255, { kind: "pink", f: [260, 1500], gain: 0.4, a: 250, swell: true });
      q.metal(1480, "gong", 98, { ms: 2600, gain: 0.8, bloom: 60, hall: 0.35 });
      q.metal(1480, "bell", 523, { ms: 1500, gain: 0.24, hall: 0.45 });
      q.boom(1480, { f: [170, 40], ms: 700, gain: 0.9, hall: 0.2 });
      q.noise(1520, 900, { kind: "pink", type: "lowpass", f: [6200, 240], gain: 0.4, a: 20, hold: 60, hall: 0.2 });
      [-0.5, 0.5].forEach((pan, i) => {
        q.boom(1860 + i * 22, { f: [150, 62], ms: 220, gain: 0.55, pan, room: 0.3 });
        q.metal(1860 + i * 22, "plate", 196 + i * 14, { ms: 300, gain: 0.24, pan, room: 0.3 });
      });
    },

    // 绝路: the table breaks up under a flood of chips.
    DEAD_END(q) {
      q.noise(60, 2100, { kind: "brown", type: "lowpass", f: [60, 210], gain: 0.95, a: 1900, flutter: [[9, 17], 0.5] });
      [
        [120, 0.5],
        [620, 0.6],
        [980, 0.72],
        [1320, 0.82],
      ].forEach(([at, g], i) => {
        q.boom(at, { f: [104 - i * 6, 34], ms: 520, gain: g, room: 0.25 });
        q.grains("stone", at, 170, 5, { gain: 0.95 * g, pitch: [0.45, 0.95], fade: [1, 0.4], room: 0.35 });
      });
      q.grains("chip", 1000, 1120, 58, { gain: 0.46, pitch: [0.8, 1.25], bend: 0.72, fade: [0.5, 1], room: 0.15 });
      q.noise(1000, 1170, { kind: "pink", type: "highpass", f: [1600, 3200], gain: 0.13, a: 1100, swell: true });
      q.slam(1760, { f: 142, gain: 0.6, ms: 360 });
      q.boom(2180, { f: [190, 30], ms: 1100, gain: 1.15, drop: 0.13, hall: 0.3 });
      q.slam(2180, { f: 92, gain: 0.72, ms: 700 });
      q.noise(2180, 520, { kind: "pink", type: "lowpass", f: [6800, 420], gain: 1.05, a: 1, hall: 0.25 });
      q.noise(2180, 210, { kind: "white", f: [2300, 900], q: 0.5, gain: 0.5, a: 1, room: 0.3 });
      q.grains("chip", 2200, 760, 26, { gain: 0.36, pitch: [0.75, 1.3], bend: 1.7, fade: [1, 0.3], room: 0.3 });
      q.grains("stone", 2200, 700, 9, { gain: 0.6, pitch: [0.4, 0.8], bend: 1.5, fade: [1, 0.3], room: 0.4 });
      q.noise(2300, 1050, { kind: "grit", type: "highpass", f: 900, gain: 0.4, a: 60, hold: 400 });
    },

    // 绝密: something reaches in, steel comes down, a stamp follows.
    TOP_SECRET(q) {
      q.tone(80, 540, { f: [240, 610], vib: [11, 70], gain: 0.14, a: 430, hall: 0.25 });
      q.noise(80, 550, { f: [600, 2200], q: 3, gain: 0.26, a: 520, swell: true });
      q.slam(640, { f: 188, gain: 0.82, ms: 460 });
      q.metal(648, "plate", 262, { ms: 560, gain: 0.3, room: 0.4 });
      q.grains("shard", 650, 260, 9, { gain: 0.16, pitch: [0.9, 1.5], room: 0.3 });
      q.boom(1010, { f: [170, 78], ms: 210, gain: 0.75, click: 0.8, room: 0.2 });
      q.noise(1010, 90, { kind: "pink", type: "lowpass", f: [2600, 500], gain: 0.62, a: 1 });
      q.grains("clink", 2060, 1, 1, { gain: 0.22, wide: false, room: 0.3 });
      q.noise(2070, 340, { f: [520, 1000], q: 4, gain: 0.2, a: 150, flutter: [70, 0.6, "square"] });
      q.metal(2420, "bar", 540, { ms: 90, gain: 0.14, room: 0.3 });
    },

    // 零化: a hole opens, pulls, and shuts on its own silence.
    NULLIFICATION(q) {
      const reveal = q.variant === "reveal",
        OPEN = reveal ? 240 : 520,
        SUCK = reveal ? 640 : 1000,
        SHUT = reveal ? 1500 : q.failed ? 1620 : 2080,
        g = reveal ? 0.72 : 1;
      if (!reveal) q.whoosh(0, 420, { f: [500, 1900, 700], gain: 0.22 });
      q.tone(OPEN, SUCK - OPEN + 160, { f: [230, 38], gain: 0.44 * g, a: 20, dirt: 2.5, hall: 0.2 });
      q.tone(OPEN, SHUT - OPEN, {
        wave: "sawtooth",
        f: 46,
        voices: 2,
        spread: 16,
        lp: [160, 620],
        gain: 0.24 * g,
        a: SHUT - OPEN - 80,
        hold: 40,
      });
      if (q.failed) {
        q.noise(SUCK, 560, {
          f: [600, 1500, 700],
          q: 1.2,
          gain: 0.5,
          a: 260,
          hold: 120,
          flutter: [[11, 23], 1, "square"],
        });
        q.refuse(SHUT);
        return;
      }
      q.noise(OPEN + 100, SHUT - OPEN - 100, {
        kind: "white",
        f: [380, 3400],
        q: 1.3,
        gain: 0.72 * g,
        a: SHUT - OPEN - 104,
        swell: true,
      });
      [0, 1, 2].forEach((i) =>
        q.tone(SUCK + i * 90, SHUT - SUCK - i * 90, {
          f: [880 / (i + 1), 58],
          gain: 0.09 * g,
          a: 200,
          hold: SHUT - SUCK - 420 - i * 90,
          pan: (i - 1) * 0.5,
        }),
      );
      q.boom(SHUT, { f: [96, 27], ms: 520, gain: 0.95 * g, click: 0.6 });
      q.grains("tick", SHUT, 1, 1, { gain: 0.5, pitch: [0.6, 0.65], wide: false });
      q.tone(SHUT + 60, 700, { f: 2093, gain: 0.05, a: 10, hall: 0.5 });
    },

    // 回收利用: a wreck played backwards into a coin of energy.
    RECYCLE(q) {
      q.grains("shard", 120, 1120, 26, {
        gain: 0.24,
        pitch: [0.45, 1],
        bend: 0.62,
        back: true,
        fade: [0.4, 1],
        room: 0.25,
      });
      q.noise(260, 1015, { kind: "pink", f: [300, 2200], gain: 0.42, a: 1005, swell: true });
      q.tone(260, 1010, { wave: "triangle", f: [170, 700], gain: 0.13, a: 950, swell: true });
      for (let i = 0, at = 220; at < 1240; i += 1) {
        q.grains("tick", at, 1, 1, { gain: 0.26, pitch: [0.7, 0.75] });
        at += 130 * (1 - i * 0.055);
      }
      q.metal(1280, "bell", 523, { ms: 800, gain: 0.3, hall: 0.35 });
      q.boom(1280, { f: [140, 74], ms: 160, gain: 0.35, click: 0.1 });
      q.whoosh(1520, 330, { f: [700, 2800, 1500], gain: 0.24 });
      q.grains("clink", 1840, 1, 1, { gain: 0.22, pitch: [0.8, 0.85], wide: false });
      q.chime(1840, [784, 1047, 1568], { step: 62, ms: 800, gain: 0.2 });
    },

    // Something was settled; the sound says no more than the picture does.
    RESULT(q) {
      [200, 380, 560].forEach((at) => q.grains("tick", at, 1, 1, { gain: 0.2, wide: false }));
      q.tone(140, 580, { f: [220, 330], gain: 0.07, a: 520, swell: true });
      [
        [523, 0],
        [784, 60],
      ].forEach(([f, d]) => q.metal(740 + d, "bell", f, { ms: 900, gain: 0.2, hall: 0.45 }));
      q.boom(740, { f: [120, 70], ms: 150, gain: 0.24, click: 0 });
    },

    // 强运: reels, stops, coins. The small version flips one coin.
    FORTUNE(q) {
      if (q.variant === "resource" || q.data.node === "resource") {
        q.grains("coin", 140, 1, 1, { gain: 0.42, pitch: [0.8, 0.84], wide: false, room: 0.3 });
        q.noise(150, 920, { f: [2600, 3600, 2600], q: 6, gain: 0.16, a: 120, hold: 620, flutter: [[26, 13], 1] });
        q.grains("coin", 1080, 60, 2, { gain: 0.46, pitch: [0.92, 1.05], room: 0.3 });
        q.boom(1080, { f: [170, 90], ms: 120, gain: 0.32 });
        q.chime(1090, [1047, 1319], { step: 85, ms: 900, gain: 0.22 });
        return;
      }
      const single = q.data.node === "next",
        stops = q.stops?.length ? q.stops : single ? [1640] : [1640, 2100],
        LAST = stops[stops.length - 1];
      [110, 168, 226, 284].forEach((at, i) =>
        q.grains("clink", at, 1, 1, { gain: 0.16, pitch: [0.52 + i * 0.05, 0.55 + i * 0.05], wide: false }),
      );
      q.boom(372, { f: [170, 72], ms: 170, gain: 0.5, click: 0.5, room: 0.2 });
      q.metal(372, "bar", 300, { ms: 160, gain: 0.18, room: 0.3 });
      stops.forEach((stop, reel) => {
        const from = 420 + reel * 60;
        for (let at = from, i = 0; at < stop - 20 && i < 60; i += 1) {
          q.grains("tick", at, 1, 1, { gain: 0.34, pitch: [0.86 + reel * 0.12, 0.92 + reel * 0.12] });
          at += lerp(30, 148, clamp((at - (stop - 760)) / 740) ** 1.8);
        }
      });
      q.tone(400, LAST - 400, {
        wave: "triangle",
        f: [196, 392, 330],
        voices: 2,
        lp: 900,
        gain: 0.06,
        a: 200,
        hold: LAST - 800,
      });
      stops.forEach((stop, i) => {
        const last = i === stops.length - 1;
        q.boom(stop, { f: [200, 78], ms: 230, gain: last ? 0.8 : 0.6, click: 0.6, room: 0.25 });
        q.metal(stop, "bar", 392 + i * 131, { ms: 260, gain: 0.26, room: 0.3 });
        if (!last) q.metal(stop, "bell", 784, { ms: 600, gain: 0.2, hall: 0.3 });
      });
      q.chime(LAST + 10, [1047, 1319, 1568, 2093], { step: 78, ms: 1000, gain: 0.26 });
      q.grains("coin", LAST + 60, 900, 24, { gain: 0.2, pitch: [0.85, 1.35], bend: 1.35, fade: [1, 0.35], room: 0.35 });
    },

    // 天命: stars, strings, and one woven card.
    DESTINY(q) {
      const notes = [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760, 2093];
      notes.forEach((f, i) => {
        const pan = (i - 5) * 0.14;
        q.metal(120 + i * 62, "bell", f, { ms: 900, gain: 0.13, pan, hall: 0.5 });
        q.tone(480 + i * 55, 420, {
          wave: "triangle",
          f: [f * 0.502, f * 0.5],
          lp: [3200, 700],
          gain: 0.13,
          a: 2,
          pan: -pan,
          room: 0.15,
          hall: 0.25,
        });
      });
      if (q.failed) {
        [262, 330, 392].forEach((f) =>
          q.tone(1040, 1100, { f: [f, f, f * 0.84], voices: 3, spread: 16, gain: 0.08, a: 260, hold: 260, hall: 0.3 }),
        );
        for (let i = 0; i < 11; i += 1) {
          const at = 1380 + ((i * 37) % 11) * 42;
          q.tone(at, 90, {
            wave: "triangle",
            f: [1500 - i * 70, 190],
            gain: 0.17,
            a: 1,
            pan: (i - 5) * 0.14,
            room: 0.2,
          });
          q.grains("tick", at, 1, 1, { gain: 0.4, pitch: [1.2, 1.5] });
        }
        q.refuse(1880);
        return;
      }
      [262, 330, 392, 523].forEach((f, i) =>
        q.tone(1040, 1500, { f, voices: 2, spread: 7, gain: 0.08, a: 820, hold: 260, hall: 0.4, pan: (i - 1.5) * 0.4 }),
      );
      for (let i = 0; i < 7; i += 1)
        q.noise(1060 + i * 128, 120, {
          kind: "pink",
          f: [1900, 3300],
          q: 1.6,
          gain: 0.24,
          a: 60,
          pan: i % 2 ? [0.5, -0.5] : [-0.5, 0.5],
          room: 0.1,
        });
      q.chime(1960, [784, 1047], { step: 0, ms: 1100, gain: 0.18, hall: 0.5 });
      q.whoosh(2150, 370, { f: [1700, 1100, 500], gain: 0.24 });
      q.boom(2520, { f: [160, 50], ms: 420, gain: 0.72, click: 0.4, hall: 0.2 });
      q.metal(2520, "gong", 196, { ms: 1500, gain: 0.34, hall: 0.4 });
      q.chime(2520, [784, 1175, 1568], { step: 0, ms: 1300, gain: 0.16, hall: 0.5 });
      q.grains("card", 2520, 1, 1, { gain: 0.4, pitch: [0.7, 0.75], wide: false });
    },

    // 重启: two tubes off, a riffle, two tubes on.
    RESTART(q) {
      [0, 70].forEach((d, i) => {
        q.tone(200 + d, 300, { f: [3600, 90], gain: 0.16, a: 3, hold: 60, pan: i ? 0.35 : -0.35 });
        q.noise(200 + d, 260, { kind: "grit", type: "highpass", f: 2000, gain: 0.34, a: 5, hold: 120 });
        q.boom(500 + d, { f: [210, 70], ms: 120, gain: 0.34, click: 0.5 });
      });
      q.whoosh(580, 360, { f: [600, 2400, 1100], gain: 0.24, pan: [0, 0.6] });
      q.grains("card", 1020, 560, 26, { gain: 0.44, pitch: [0.95, 1.3], bend: 0.86, fade: [0.7, 1], room: 0.12 });
      q.noise(1590, 170, { kind: "pink", f: [900, 2600, 1300], q: 0.7, gain: 0.5, a: 60, room: 0.15 });
      q.whoosh(1780, 370, { f: [700, 3000, 1600], gain: 0.26, pan: [0.6, 0] });
      [0, 90].forEach((d, i) => {
        const pan = i ? 0.35 : -0.35;
        q.noise(2130 + d, 120, { kind: "white", f: [900, 5200], q: 0.7, gain: 0.34, a: 2, pan });
        q.tone(2140 + d, 520, { f: [112, 104], fm: [1, 2.6, 0.3], gain: 0.3, a: 3, pan, room: 0.2 });
        q.tone(2150 + d, 160, { f: [140, 3100], gain: 0.09, a: 90, pan });
        q.metal(2400 + d, "bell", i ? 1568 : 1319, { ms: 520, gain: 0.11, pan, hall: 0.35 });
      });
    },

    // 偷取: claw out, bite, winch in.
    STEAL(q) {
      q.whoosh(180, 440, { f: [420, 2600, 1800], gain: 0.34 });
      for (let i = 0; i < 15; i += 1)
        q.grains("tick", 190 + i * 28, 1, 1, { gain: 0.2, pitch: [0.62 + i * 0.014, 0.66 + i * 0.014] });
      q.metal(620, "bar", 470, { ms: 260, gain: 0.44, room: 0.3 });
      q.metal(626, "plate", 330, { ms: 300, gain: 0.3, room: 0.3 });
      q.boom(620, { f: [180, 68], ms: 260, gain: 0.72, click: 0.7, room: 0.2 });
      q.grains("chip", 630, 300, 11, { gain: 0.34, bend: 1.5, fade: [1, 0.4], room: 0.2 });
      for (let i = 0, at = 960; at < 1590; i += 1) {
        q.grains("clink", at, 1, 1, { gain: 0.15, pitch: [0.55 + i * 0.012, 0.6 + i * 0.012] });
        at += Math.max(26, 66 - i * 3);
      }
      q.tone(950, 670, { wave: "sawtooth", f: [62, 128], voices: 2, lp: [380, 760], gain: 0.22, a: 80, hold: 460 });
      q.grains("chip", 1330, 520, 24, { gain: 0.36, bend: 0.9, fade: [0.7, 1], room: 0.15 });
      q.boom(1620, { f: [150, 66], ms: 220, gain: 0.5, room: 0.2 });
      q.chime(1630, [1319, 1568], { step: 72, ms: 620, gain: 0.16 });
      if (q.data.kill) {
        q.grains("shard", 1470, 700, 18, { gain: 0.24, pitch: [0.5, 1], bend: 1.5, fade: [1, 0.3], room: 0.35 });
        q.tone(1470, 900, { wave: "sawtooth", f: [420, 40], lp: [1800, 120], gain: 0.22, a: 10, hold: 240 });
      }
    },

    // 贷款: a vault pays out, then ties its string.
    LOAN(q) {
      const energy = q.variant === "energy";
      q.whoosh(0, 330, { f: [600, 2000, 900], gain: 0.18 });
      q.noise(330, 330, {
        f: [340, 760],
        q: 5,
        gain: 0.34,
        a: 120,
        hold: 150,
        flutter: [[34, 52], 0.8, "square"],
        room: 0.2,
      });
      for (let i = 0; i < 7; i += 1) q.grains("clink", 350 + i * 40, 1, 1, { gain: 0.13, pitch: [0.5, 0.6] });
      q.slam(640, { f: 206, gain: 0.46, ms: 300 });
      if (energy) {
        q.tone(800, 860, {
          wave: "sawtooth",
          f: [110, 146],
          voices: 2,
          lp: [500, 1500, 500],
          gain: 0.13,
          a: 150,
          hold: 520,
        });
        for (let i = 0; i < 15; i += 1) {
          const f = 720 * 1.06 ** i;
          q.tone(1200 + i * 32, 80, { f: [f, f * 1.7], gain: 0.09, a: 3, pan: q.range(-0.5, 0.5), room: 0.25 });
        }
      } else {
        q.noise(860, 760, { kind: "pink", type: "highpass", f: 1800, gain: 0.07, a: 300, hold: 240 });
        q.grains("chip", 1180, 540, 36, { gain: 0.38, pitch: [0.85, 1.25], bend: 0.9, room: 0.15 });
      }
      q.boom(1280, { f: [150, 78], ms: 160, gain: 0.3, click: 0.2 });
      q.chime(1640, energy ? [784, 1175] : [1319, 1568], { step: 70, ms: 700, gain: 0.18 });
      q.tone(1600, 285, { wave: "sawtooth", f: [118, 236], lp: [500, 1800], gain: 0.15, a: 275, swell: true });
      [98, 104].forEach((f) =>
        q.tone(1880, 760, {
          wave: "triangle",
          f: [f * 2, f * 1.98],
          fm: [2, 1.1, 0.2],
          gain: 0.22,
          a: 2,
          room: 0.2,
          hall: 0.2,
        }),
      );
      q.boom(1880, { f: [130, 54], ms: 260, gain: 0.5, click: 0.4 });
      q.noise(2090, 340, { f: [760, 340], q: 5, gain: 0.16, a: 120, flutter: [44, 0.8, "square"] });
      q.metal(2440, "plate", 170, { ms: 260, gain: 0.2, room: 0.3 });
    },

    // 撤退: runway lights. Used: the tape runs back and everyone is paid.
    RETREAT(q) {
      if (q.variant === "return") {
        q.tone(130, 1420, {
          wave: "sawtooth",
          f: [260, 1250, 700],
          voices: 2,
          spread: 20,
          vib: [12, 60],
          lp: [900, 2600, 900],
          gain: 0.13,
          a: 300,
          hold: 800,
        });
        q.noise(130, 1440, {
          kind: "white",
          f: [1500, 3800, 2000],
          q: 2,
          gain: 0.32,
          a: 260,
          hold: 860,
          flutter: [[14, 31, 18], 1, "square"],
          pan: [0.4, -0.4],
        });
        q.grains("chip", 1080, 620, 40, { gain: 0.32, bend: 0.85, room: 0.15 });
        [
          [1560, -0.4],
          [1600, 0.4],
        ].forEach(([at, pan]) => q.boom(at, { f: [160, 72], ms: 200, gain: 0.5, pan, room: 0.2 }));
        q.chime(1780, [523, 784], { step: 0, ms: 1000, gain: 0.2 });
        return;
      }
      [294, 330, 392, 440, 523, 587].forEach((f, i) => {
        const at = 180 + i * 120;
        [-0.4, 0.4].forEach((pan) => q.tone(at, 340, { f, gain: 0.1, a: 3, pan, room: 0.2, hall: 0.15 }));
        q.grains("tick", at, 1, 1, { gain: 0.38, pitch: [0.6, 0.65], wide: false });
        q.boom(at, { f: [120, 80], ms: 80, gain: 0.2, click: 0.2 });
      });
      q.noise(860, 420, { f: [400, 1500], gain: 0.34, a: 330 });
      [262, 392, 523, 784].forEach((f) => q.metal(1180, "bell", f, { ms: 1100, gain: 0.15, hall: 0.45 }));
      q.boom(1180, { f: [130, 60], ms: 260, gain: 0.45, click: 0.2, room: 0.2 });
    },

    // 伪装: ink comes over the table and the figures go under.
    DISGUISE(q) {
      q.noise(60, 1600, {
        kind: "brown",
        type: "lowpass",
        f: [130, 760, 260],
        gain: 0.8,
        a: 1000,
        hold: 120,
        room: 0.15,
      });
      q.noise(100, 1500, {
        kind: "pink",
        f: [420, 1900, 600],
        q: 0.8,
        gain: 0.46,
        a: 950,
        pan: [-0.6, 0.6, 0],
        hall: 0.25,
      });
      q.choir(200, 2300, [98, 103.8, 146.8], { vowel: "oo", gain: 0.3, a: 900, hold: 500, breath: 0.9, hall: 0.4 });
      q.boom(1180, { f: [96, 34], ms: 760, gain: 0.7, click: 0.1, hall: 0.25 });
      for (let i = 0; i < 20; i += 1)
        q.tone(880 + i * 46, 34, {
          wave: "square",
          f: q.pick([392, 466, 554, 622, 740, 880]) * (1 - i * 0.02),
          lp: 2100,
          gain: 0.05,
          a: 1,
          pan: q.range(-0.7, 0.7),
          room: 0.15,
        });
      for (let i = 0; i < 6; i += 1)
        q.noise(500 + i * 260, 210, {
          kind: "white",
          f: q.pick([
            [2600, 4200],
            [3600, 2300],
          ]),
          q: 4,
          gain: 0.4,
          a: 90,
          pan: i % 2 ? 0.8 : -0.8,
          hall: 0.3,
        });
      q.noise(1980, 820, { kind: "pink", f: [420, 1500], gain: 0.16, a: 500 });
    },

    // 结算: the hand itself, then one blow per multiplier.
    SETTLEMENT(q) {
      const st = q.data.settlement || {},
        effects = st.effects || [],
        hand = effects.some((e) => /^PROTOCOL_/.test(e.skillId)),
        category = Number(st.category) || 1,
        show = hand ? PROTOCOL_MS[category] || 1500 : 0;
      if (hand) (HANDS[category] || HANDS[1])(q);
      effects.forEach((effect, i) => {
        const at = show + 210 + i * 640,
          id = /^PROTOCOL_/.test(effect.skillId) ? "PROTOCOL" : effect.skillId;
        (STRIKES[id] || STRIKES.PROTOCOL)(q, at, i);
        // The figure arriving at the total: one step higher each time.
        const f = [523, 659, 784, 1047, 1319, 1568][Math.min(5, i)];
        q.whoosh(at + 300, 140, { f: [900, 2600, 1800], gain: 0.16 });
        q.grains("chip", at + 430, 30, 3, { gain: 0.4, wide: false });
        q.metal(at + 430, "bell", f, { ms: 620, gain: 0.24, hall: 0.3 });
        q.boom(at + 430, { f: [170, 90], ms: 110, gain: 0.3, click: 0.3 });
      });
    },

    // 终局: the light goes out, the disc closes, the word is struck twice.
    ENDGAME_DECLARE(q) {
      const chord = q.data.execution ? [65.4, 98, 155.6] : [65.4, 98, 131];
      q.noise(0, 560, { kind: "pink", type: "lowpass", f: [5200, 90], gain: 0.7, a: 20, hold: 40 });
      q.tone(0, 620, { f: [240, 36], gain: 0.45, a: 10, dirt: 2.4 });
      q.noise(380, 655, {
        kind: "white",
        type: "highpass",
        f: [900, 3200],
        gain: 0.42,
        a: 650,
        swell: true,
        hall: 0.2,
      });
      q.tone(400, 640, { wave: "sawtooth", f: [41, 62], voices: 2, lp: [120, 900], gain: 0.3, a: 630, swell: true });
      q.metal(1040, "gong", 65.4, { ms: 3000, gain: 1, bloom: 130, hall: 0.4 });
      q.boom(1040, { f: [120, 26], ms: 1200, gain: 1, hall: 0.3 });
      q.choir(980, 2500, chord, { vowel: "ah", gain: 0.42, a: 240, hold: 1100, breath: 1.4, hall: 0.5 });
      [
        [1300, 0.95, -0.12],
        [1520, 1.2, 0.12],
      ].forEach(([at, g, pan]) => word(q, at, g, pan, 78));
      q.noise(1600, 1400, { kind: "brown", type: "lowpass", f: [420, 110], gain: 0.4, a: 200, hold: 500 });
    },
    // 斩杀: two heartbeats, one stroke, and only then the weight of it.
    ENDGAME_KILL(q) {
      q.heart(90, 0.75);
      q.heart(300, 0.9);
      q.noise(330, 200, { kind: "white", type: "highpass", f: [1800, 7000], gain: 0.3, a: 195, swell: true });
      q.noise(545, 330, { kind: "white", f: [9000, 1500], q: 0.6, gain: 0.9, a: 1, pan: [-0.8, 0.8], hall: 0.3 });
      q.metal(548, "blade", 2050, { ms: 1500, gain: 0.5, hall: 0.4 });
      q.metal(552, "blade", 1290, { ms: 1100, gain: 0.34, hall: 0.3 });
      q.boom(572, { f: [210, 25], ms: 1500, gain: 1.25, drop: 0.12, hall: 0.35 });
      q.noise(572, 900, { kind: "brown", type: "lowpass", f: [2600, 160], gain: 1.1, a: 2, hold: 60, hall: 0.3 });
      q.metal(576, "gong", 49, { ms: 3200, gain: 0.7, hall: 0.4 });
      [
        [1060, 1, -0.12],
        [1290, 1.3, 0.12],
      ].forEach(([at, g, pan]) => word(q, at, g, pan, 72));
      q.choir(1240, 2400, [65.4, 98, 131], { vowel: "oh", gain: 0.36, a: 260, hold: 900, breath: 1.5, hall: 0.5 });
      q.grains("stone", 620, 1100, 9, { gain: 0.3, pitch: [0.4, 0.8], bend: 1.4, fade: [1, 0.3], room: 0.4 });
    },
  };

  function clash(q, at, g) {
    q.metal(at, "blade", 980, { ms: 950, gain: 0.42 * g, room: 0.2, hall: 0.25 });
    q.metal(at + 4, "blade", 1530, { ms: 700, gain: 0.3 * g, room: 0.2, hall: 0.25 });
    q.noise(at, 120, { kind: "white", f: [5200, 1700], q: 0.5, gain: 0.6 * g, a: 1, room: 0.25 });
    q.boom(at, { f: [175, 36], ms: 620, gain: 0.95 * Math.min(1.15, g), hall: 0.2 });
    q.noise(at + 12, 380, { kind: "brown", f: [900, 260], q: 0.7, gain: 0.85 * g, a: 12 });
    for (let i = 0; i < 9; i += 1) {
      const f = q.range(260, 620);
      q.tone(at + 60 + q.range(0, 420), 60, { f: [f, f * 1.9], gain: 0.1, a: 4, pan: q.range(-0.7, 0.7), room: 0.2 });
    }
  }
  function word(q, at, g, pan, f) {
    q.boom(at, { f: [165, 34], ms: 620, gain: g, pan, hall: 0.25 });
    q.metal(at, "plate", f, { ms: 700, gain: 0.42 * g, pan, room: 0.3 });
    q.noise(at, 200, { kind: "pink", type: "lowpass", f: [6200, 420], gain: 0.7 * g, a: 1, pan, room: 0.3 });
  }

  // Lengths match the scenes: the ledger's own beats start where the hand ends.
  const PROTOCOL_MS = { 1: 1500, 2: 1500, 3: 1650, 4: 1700, 5: 1750, 6: 1700, 7: 1900, 8: 2000, 9: 2150 };
  const bell = (q, at, f, pan = 0, gain = 0.2) => q.metal(at, "bell", f, { ms: 900, gain, pan, hall: 0.35 });
  const payoff = (q, at, g, notes) => {
    q.boom(at, { f: [165, 52], ms: 380, gain: 0.72 * g, click: 0.4, room: 0.25 });
    q.noise(at, 260, { kind: "white", f: [5200, 1600], q: 0.5, gain: 0.26 * g, a: 1, room: 0.3 });
    notes.forEach((f) => q.metal(at, "bell", f, { ms: 1300, gain: 0.19 * g, hall: 0.45 }));
  };
  // 协议 ×9: the same key throughout, a bigger gesture for a bigger hand.
  const HANDS = {
    1(q) {
      q.tone(150, 1300, { f: [392, 393], voices: 2, gain: 0.08, a: 260, hold: 500, hall: 0.4 });
      payoff(q, 430, 0.62, [784, 1568]);
      q.noise(170, 1200, { kind: "white", type: "highpass", f: 5200, gain: 0.03, a: 300, hold: 500 });
    },
    2(q) {
      bell(q, 260, 523, -0.4);
      bell(q, 330, 523, 0.4);
      q.zap(300, 260, { f: [900, 1900], gain: 0.13 });
      payoff(q, 560, 0.72, [523, 784]);
      q.grains("card", 560, 1, 1, { gain: 0.7, pitch: [0.7, 0.75], wide: false });
    },
    3(q) {
      [
        [220, 523, -0.5],
        [290, 523, -0.2],
        [560, 659, 0.2],
        [600, 659, 0.5],
      ].forEach(([at, f, pan]) => bell(q, at, f, pan));
      q.whoosh(260, 420, { f: [500, 1900, 900], gain: 0.18, pan: [-0.6, 0.2] });
      q.whoosh(540, 300, { f: [700, 2600, 1200], gain: 0.2, pan: [0.6, -0.2] });
      payoff(q, 820, 0.8, [523, 659, 1047]);
    },
    4(q) {
      [
        [200, 523],
        [350, 659],
        [500, 784],
      ].forEach(([at, f], i) => {
        bell(q, at, f, (i - 1) * 0.5, 0.22);
        q.zap(at + 130, 220, { f: [f * 1.5, f * 3], gain: 0.1, pan: (i - 1) * 0.5 });
      });
      payoff(q, 900, 0.86, [523, 659, 784]);
    },
    5(q) {
      [523, 587, 659, 784, 880].forEach((f, i) => {
        const at = 260 + i * 165,
          pan = (i - 2) * 0.3;
        bell(q, at, f, pan, 0.22 + i * 0.015);
        q.zap(at - 60, 150, { f: [f * 1.2, f * 2.6], gain: 0.1 + i * 0.015, pan });
        q.boom(at, { f: [130 + i * 14, 74], ms: 110, gain: 0.26, click: 0.2 });
      });
      payoff(q, 920, 0.95, [523, 784, 1047]);
    },
    6(q) {
      q.noise(230, 760, { kind: "pink", f: [380, 2600], q: 0.8, gain: 0.55, a: 640, pan: [-0.8, 0.8], hall: 0.25 });
      [392, 523, 659, 784, 1047].forEach((f, i) =>
        q.tone(300 + i * 105, 900, { f, voices: 2, gain: 0.09, a: 60, hold: 260, pan: (i - 2) * 0.35, hall: 0.4 }),
      );
      payoff(q, 900, 0.95, [392, 659, 1047]);
    },
    7(q) {
      [
        [200, 392],
        [290, 523],
        [380, 659],
      ].forEach(([at, f], i) => bell(q, at, f, -0.5 + i * 0.12, 0.22));
      [
        [520, 880],
        [610, 1047],
      ].forEach(([at, f], i) => bell(q, at, f, 0.35 + i * 0.2, 0.22));
      q.whoosh(740, 330, { f: [400, 2300, 1300], gain: 0.34 });
      q.tone(560, 500, { wave: "sawtooth", f: [98, 196], voices: 2, lp: [400, 1500], gain: 0.15, a: 490, swell: true });
      payoff(q, 1060, 1.1, [392, 523, 659, 1047]);
      q.slam(1060, { f: 160, gain: 0.45, ms: 360 });
    },
    8(q) {
      [262, 330, 392, 523].forEach((f, i) => {
        const at = 200 + i * 170,
          pan = (i - 1.5) * 0.4;
        q.boom(at, { f: [130 + i * 16, 50], ms: 330, gain: 0.55 + i * 0.07, pan, room: 0.25 });
        q.metal(at, "plate", f * 0.75, { ms: 380, gain: 0.2, pan, room: 0.3 });
        bell(q, at, f * 2, pan, 0.18);
      });
      q.noise(620, 335, { kind: "white", type: "highpass", f: [900, 3600], gain: 0.26, a: 330, swell: true });
      q.boom(960, { f: [185, 32], ms: 900, gain: 1.1, hall: 0.25 });
      payoff(q, 960, 1.15, [523, 659, 784, 1047]);
    },
    9(q) {
      q.choir(120, 2100, [261.6, 392, 523.2], { vowel: "ah", gain: 0.3, a: 900, hold: 600, breath: 0.4, hall: 0.5 });
      [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568].forEach((f, i) =>
        bell(q, 240 + i * 108, f, Math.sin(i * 1.4) * 0.6, 0.17),
      );
      q.noise(240, 995, {
        kind: "white",
        type: "highpass",
        f: [1200, 5200],
        gain: 0.24,
        a: 985,
        swell: true,
        pan: [-0.5, 0.5],
      });
      q.metal(1240, "gong", 130.8, { ms: 2400, gain: 0.55, bloom: 60, hall: 0.4 });
      payoff(q, 1240, 1.2, [523, 784, 1047, 1568]);
      q.grains("coin", 1300, 700, 14, { gain: 0.14, pitch: [0.9, 1.4], bend: 1.3, fade: [1, 0.3], room: 0.3 });
    },
  };
  const STRIKES = {
    BLOOD_BATTLE(q, at) {
      q.whoosh(at - 200, 220, { f: [600, 3800, 1800], gain: 0.3 });
      q.metal(at, "blade", 1180, { ms: 620, gain: 0.32, room: 0.25 });
      q.boom(at, { f: [170, 44], ms: 380, gain: 0.8, room: 0.2 });
      q.noise(at, 240, { kind: "brown", f: [900, 280], gain: 0.7, a: 4 });
    },
    DESPERATION(q, at) {
      q.boom(at, { f: [165, 42], ms: 400, gain: 0.78, room: 0.2 });
      q.fire(at - 10, 560, 0.42);
    },
    DEAD_END(q, at) {
      q.boom(at, { f: [180, 32], ms: 640, gain: 1.05, hall: 0.2 });
      q.grains("stone", at, 240, 6, { gain: 0.6, pitch: [0.45, 0.9], fade: [1, 0.4], room: 0.35 });
      q.metal(at, "plate", 104, { ms: 420, gain: 0.3, room: 0.3 });
    },
    DEFENSE(q, at) {
      q.tone(at, 520, { f: [410, 205], fm: [1.41, 3, 0.25], gain: 0.34, a: 2, room: 0.3 });
      q.boom(at, { f: [150, 66], ms: 240, gain: 0.5, room: 0.2 });
      q.grains("shard", at, 160, 5, { gain: 0.16, room: 0.3 });
    },
    PROBE(q, at) {
      q.boom(at, { f: [190, 84], ms: 190, gain: 0.5, room: 0.2 });
      q.grains("coin", at, 260, 9, { gain: 0.24, pitch: [0.85, 1.25], bend: 1.4, room: 0.3 });
    },
    PROTOCOL(q, at) {
      q.boom(at, { f: [160, 56], ms: 300, gain: 0.7, room: 0.2 });
      [261.6, 392, 523.2, 784].forEach((f) =>
        q.tone(at, 460, {
          wave: "sawtooth",
          f,
          voices: 2,
          spread: 8,
          lp: [600, 3600, 700],
          gain: 0.1,
          a: 12,
          hold: 70,
          hall: 0.3,
        }),
      );
      q.metal(at, "bell", 1047, { ms: 700, gain: 0.18, hall: 0.35 });
    },
  };

  // Mix trims, measured offline: small skills stay small, the big ones lead.
  const TRIM = { INTEL_ONE: 1.5, RESTART: 1.4, CHEAT: 1.25, ALERT: 1.15, PERCEPTION: 0.84, FORTUNE: 0.9, RESULT: 0.85 };

  // ==== playing =================================================================
  function scoreFor(job) {
    if (typeof job === "string") return SCORES[job] ? job : "RESULT";
    if (!job || job.neutralResult) return "RESULT";
    const id = String(job.event?.skillId || job.profile?.id || "").toUpperCase();
    if (job.event?.context === "settlement" && job.event?.data?.settlement) return "SETTLEMENT";
    if (/^PROTOCOL_/.test(id)) return "SETTLEMENT";
    return SCORES[id] ? id : "RESULT";
  }

  // Scene milliseconds to real milliseconds, hit-stops and hurry included.
  function sceneClock(stops = [], rate = 1) {
    const list = stops.map(([at, ms]) => [at, ms]).sort((a, b) => a[0] - b[0]);
    return (ms) => (ms + list.reduce((sum, [at, hold]) => sum + (ms > at ? hold : 0), 0)) / rate;
  }

  function describe(job, score) {
    const event = job && typeof job === "object" ? job.event || {} : {},
      secret = !job || typeof job !== "object" || job.neutralResult;
    return {
      variant: secret ? "default" : String(event.variant || event.mode || "default").toLowerCase(),
      failed: !secret && String(event.status || "").toUpperCase() === "FAILED",
      data: secret ? {} : event.data || {},
      own: !secret && event.casterId === event.viewerId,
      score,
    };
  }

  const desks = new WeakMap();
  function deskFor(ctx, output) {
    if (!desks.has(ctx)) desks.set(ctx, new Desk(ctx, output));
    return desks.get(ctx);
  }

  /* Start a cue. `job` is the manager's job (or a score name). With a running
   * scene its stops and pace are followed; without one (still pictures) the cue
   * opens just before its main hit. Returns a handle with stop(ms), or null. */
  function play(ctx, job, { volume = 55, when = null, seed = null, stops = null, rate = null, from = null } = {}) {
    if (!ctx || !(Number(volume) > 0)) return null;
    const score = scoreFor(job),
      fx = job?.run?.fx,
      desk = deskFor(ctx);
    desk.setVolume(volume);
    const still = Boolean(job && typeof job === "object" && !job.run && stops == null),
      hit = still ? hitAt(job) : 0,
      skipTo = from == null ? Math.max(0, hit - 130) : from;
    const clock = sceneClock(stops || fx?.stops || [], rate || job?.run?.rate || 1),
      start = (when == null ? ctx.currentTime + 0.012 : when) - clock(skipTo) / 1000;
    const cue = new Cue(desk, {
      start,
      clock,
      skipTo,
      seed: seed == null ? Math.random() : seed,
      gain: TRIM[score] ?? 1,
      ...describe(job, score),
    });
    SCORES[score](cue);
    return {
      score,
      endsAt: cue.endsAt,
      // The queue may hurry a running scene; what is left of its sound follows.
      retime(ms, nextRate) {
        this.stop(45);
        return play(ctx, job, { volume, seed, stops: stops || fx?.stops || [], rate: nextRate, from: ms });
      },
      stop(ms = 120) {
        const now = ctx.currentTime,
          end = now + Math.max(0.01, ms / 1000);
        if (now >= cue.endsAt) return;
        [cue.dry, ...Object.values(cue.sends)].forEach((node) => {
          node.gain.cancelScheduledValues(now);
          node.gain.setValueAtTime(node.gain.value, now);
          node.gain.linearRampToValueAtTime(0, end);
        });
        cue.sources.forEach((source) => {
          try {
            source.stop(end + 0.01);
          } catch (_error) {
            /* already over */
          }
        });
      },
    };
  }

  // The beat a still picture should land on.
  const HITS = {
    INTIMIDATION: () => 1050,
    BLOOD_BATTLE: (q) => (q.variant === "dual" ? 1550 : 1120),
    DESPERATION: () => 1420,
    DEFENSE: () => 1330,
    CHEAT: (q) => (q.failed ? 1330 : 1500),
    DEEP_BREATH: (q) => (q.variant === "refund" ? 760 : 1440),
    PERCEPTION: () => 1980,
    INTEL_ONE: (q) => (q.failed ? 2200 : 1950),
    CLAIRVOYANCE: () => 1480,
    ALERT: () => 90,
    PROBE: () => 720,
    COUNTER: (q) => (q.variant === "arm" ? 330 : 1130),
    FAIRNESS: () => 1480,
    DEAD_END: () => 2180,
    TOP_SECRET: () => 640,
    NULLIFICATION: (q) => (q.variant === "reveal" ? 1500 : q.failed ? 1620 : 2080),
    RECYCLE: () => 1840,
    RESULT: () => 740,
    FORTUNE: (q) =>
      q.variant === "resource" || q.data.node === "resource" ? 1080 : q.data.node === "next" ? 1640 : 2100,
    DESTINY: (q) => (q.failed ? 1880 : 2520),
    RESTART: () => 2140,
    STEAL: () => 1330,
    LOAN: () => 1280,
    RETREAT: (q) => (q.variant === "return" ? 1560 : 1180),
    DISGUISE: () => 1180,
    LAST_ACT: () => 1500,
    SIDE_BET: () => 900,
    BOUNTY: () => 1240,
    OPEN_CARD: () => 1500,
    TAX: () => 860,
    DAGGER: () => 1480,
    SPECTATE: () => 1100,
    ALIEN_CALL: () => 1540,
    INSURANCE: () => 1120,
    SWEEP: () => 1640,
    EXECUTE: () => 760,
    SETTLEMENT: (q) => {
      const st = q.data.settlement || {};
      return (st.effects || []).some((e) => /^PROTOCOL_/.test(e.skillId))
        ? (PROTOCOL_MS[st.category] || 1500) + 210
        : 210;
    },
    ENDGAME_DECLARE: () => 1040,
    ENDGAME_KILL: () => 560,
  };

  function hitAt(job) {
    const score = scoreFor(job);
    return HITS[score]?.(describe(job, score)) ?? 0;
  }

  // Offline rendering, for checks and for the review film.
  async function render(job, { seconds = 5, sampleRate = 48000, ...options } = {}) {
    const Offline = root.OfflineAudioContext || root.webkitOfflineAudioContext,
      ctx = new Offline(2, Math.ceil(seconds * sampleRate), sampleRate);
    play(ctx, job, { when: 0.02, seed: 0.37, stops: [], ...options });
    return ctx.startRendering();
  }

  return Object.freeze({
    SCORES: Object.freeze(Object.keys(SCORES)),
    scoreFor,
    sceneClock,
    hitAt,
    volumeGain,
    play,
    render,
    prepare: (ctx) => {
      if (ctx) deskFor(ctx);
    },
  });
});
