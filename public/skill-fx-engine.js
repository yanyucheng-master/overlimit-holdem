(function initSkillFxEngine(root, factory) {
  const artApi = root?.OverlimitSkillFxArt || (typeof require === "function" ? require("./skill-fx-art") : null);
  const api = factory(root, artApi);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.OverlimitSkillFxEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildSkillFxEngine(root, art) {
  "use strict";

  /* Skill FX engine: one transparent WebGL2 canvas over the live page.
   *
   * Scenes are immediate-mode. A scene builds its buffers once, then returns a
   * draw(t) function that must be a pure function of t (milliseconds). The engine
   * owns the clock, so any scene can be paused, scrubbed, sped up or captured.
   *
   * Scenes also act on real page elements through fx.hide / fx.pose / fx.node.
   * Those are immediate-mode too: whatever a frame does not ask for again is
   * restored, and everything is restored when the run ends or is interrupted.
   */

  const MAX_PIXELS = 2400000;
  const BLOOM_LEVELS = 5;
  const INSTANCE_FLOATS = 28;
  const HIDDEN_CLASS = "fx-taken";
  const HITCH_MS = 110;
  const MAX_LAG_MS = 700;

  // ---- math -----------------------------------------------------------------
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, k) => a + (b - a) * k;
  const ease = Object.freeze({
    linear: (x) => x,
    in2: (x) => x * x,
    in3: (x) => x * x * x,
    in5: (x) => x ** 5,
    out2: (x) => 1 - (1 - x) ** 2,
    out3: (x) => 1 - (1 - x) ** 3,
    out5: (x) => 1 - (1 - x) ** 5,
    io2: (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2),
    io3: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2),
    outExpo: (x) => (x >= 1 ? 1 : 1 - 2 ** (-10 * x)),
    outBack: (x) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2,
    inBack: (x) => 2.4 * x ** 3 - 1.4 * x * x,
    spring: (x) => 1 - Math.exp(-6 * x) * Math.cos(11 * x),
    bounce: (x) => {
      if (x < 0.36) return 7.7 * x * x;
      if (x < 0.73) {
        const y = x - 0.545;
        return 7.6 * y * y + 0.75;
      }
      if (x < 0.91) {
        const y = x - 0.82;
        return 7.6 * y * y + 0.94;
      }
      const y = x - 0.955;
      return 7.6 * y * y + 0.985;
    },
  });
  const seg = (t, a, b, e) => {
    const x = clamp((t - a) / Math.max(1e-6, b - a));
    return e ? e(x) : x;
  };
  // Rise, hold, fall. The usual visibility envelope for a layer.
  const env = (t, a, b, c, d) => seg(t, a, b, ease.out2) * (1 - seg(t, c, d, ease.in2));
  const pulse = (t, at, ms) => (t < at ? 0 : Math.exp(-(t - at) / ms));

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let r = Math.imul(a ^ (a >>> 15), 1 | a);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  const colorCache = new Map();
  function rgb(value) {
    if (Array.isArray(value)) return value;
    if (colorCache.has(value)) return colorCache.get(value);
    const hex = String(value || "#ffffff").replace("#", "");
    const n = parseInt(hex.length === 3 ? hex.replace(/./g, "$&$&") : hex, 16) || 0;
    const out = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    colorCache.set(value, out);
    return out;
  }

  // ---- renderer -------------------------------------------------------------
  function buildNoise() {
    const size = 256;
    const data = new Uint8Array(size * size * 4);
    const rnd = mulberry32(20261222);
    const perm = new Uint8Array(512);
    const base = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i -= 1) {
      const j = Math.floor(rnd() * (i + 1));
      [base[i], base[j]] = [base[j], base[i]];
    }
    for (let i = 0; i < 512; i += 1) perm[i] = base[i & 255];
    const grad = (h, x, y) => (h & 1 ? -x : x) * (h & 4 ? 1 : 0.6) + (h & 2 ? -y : y) * (h & 4 ? 0.6 : 1);
    const perlin = (x, y, period) => {
      const xi = Math.floor(x),
        yi = Math.floor(y),
        xf = x - xi,
        yf = y - yi;
      const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10),
        v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
      const X = (n) => ((n % period) + period) % period;
      const p = (a, b) => perm[perm[X(a)] + X(b)];
      return lerp(
        lerp(grad(p(xi, yi), xf, yf), grad(p(xi + 1, yi), xf - 1, yf), u),
        lerp(grad(p(xi, yi + 1), xf, yf - 1), grad(p(xi + 1, yi + 1), xf - 1, yf - 1), u),
        v,
      );
    };
    const cells = 9;
    const points = Array.from({ length: cells * cells }, () => [rnd(), rnd()]);
    const worley = (x, y) => {
      const cx = Math.floor(x),
        cy = Math.floor(y);
      let best = 9;
      for (let j = -1; j <= 1; j += 1)
        for (let i = -1; i <= 1; i += 1) {
          const gx = cx + i,
            gy = cy + j;
          const q = points[((gy + cells) % cells) * cells + ((gx + cells) % cells)];
          const dx = gx + q[0] - x,
            dy = gy + q[1] - y;
          best = Math.min(best, dx * dx + dy * dy);
        }
      return Math.sqrt(best);
    };
    for (let y = 0; y < size; y += 1)
      for (let x = 0; x < size; x += 1) {
        const u = x / size,
          v = y / size,
          o = (y * size + x) * 4;
        let f = 0,
          amp = 0.62,
          per = 5;
        for (let k = 0; k < 4; k += 1) {
          f += perlin(u * per, v * per, per) * amp;
          amp *= 0.52;
          per *= 2;
        }
        data[o] = clamp(f * 0.72 + 0.5) * 255;
        data[o + 1] = clamp(worley(u * cells, v * cells) * 0.86) * 255;
        data[o + 2] = rnd() * 255;
        data[o + 3] = clamp(perlin(u * 14, v * 14, 14) * 0.85 + 0.5) * 255;
      }
    return { size, data };
  }

  class FxRenderer {
    constructor(canvas, { allowSoftware = false } = {}) {
      this.canvas = canvas;
      this.gl = canvas.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "high-performance",
        failIfMajorPerformanceCaveat: !allowSoftware,
      });
      if (!this.gl) throw new Error("WebGL2 unavailable");
      this.programs = new Map();
      this.pending = [];
      this.textures = new Map();
      this.cssW = this.cssH = 0;
      this.scale = 1;
      this.quality = 1;
      this.init();
    }

    init() {
      const gl = this.gl;
      const float = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
      this.hdr = Boolean(float);
      this.parallel = gl.getExtension("KHR_parallel_shader_compile");
      this.aniso = gl.getExtension("EXT_texture_filter_anisotropic");
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      this.quadBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      this.quadVao = this.vao(() => {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      });
      // Cards are a small grid so they can curl.
      const nx = 8,
        ny = 10,
        grid = [];
      for (let y = 0; y < ny; y += 1)
        for (let x = 0; x < nx; x += 1) {
          const p = (i, j) => [(i / nx) * 2 - 1, (j / ny) * 2 - 1];
          grid.push(...p(x, y), ...p(x + 1, y), ...p(x, y + 1), ...p(x, y + 1), ...p(x + 1, y), ...p(x + 1, y + 1));
        }
      this.gridCount = grid.length / 2;
      const gridBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, gridBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(grid), gl.STATIC_DRAW);
      this.gridVao = this.vao(() => {
        gl.bindBuffer(gl.ARRAY_BUFFER, gridBuffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      });
      this.ribbonBuffer = gl.createBuffer();
      this.ribbonVao = this.vao(() => {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
      });
      const noise = buildNoise();
      this.noise = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.noise);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, noise.size, noise.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, noise.data);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      this.targets = null;
    }

    vao(setup) {
      const gl = this.gl;
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      setup();
      gl.bindVertexArray(null);
      return vao;
    }

    sourceFor(key) {
      const [kind, name] = key.split(":");
      if (kind === "quad") return [art.QUAD_VERTEX, art.HEADER + art.QUADS[name]];
      if (kind === "ribbon") return [art.RIBBON_VERTEX, art.HEADER + art.RIBBONS[name]];
      if (kind === "post") return [art.SCREEN_VERTEX, art.POST[name]];
      if (key === "particles") return [art.PARTICLE_VERTEX, art.PARTICLE_FRAGMENT];
      return [art.CARD_VERTEX, art.CARD_FRAGMENT];
    }

    beginProgram(key) {
      if (this.programs.has(key)) return this.programs.get(key);
      const gl = this.gl;
      const [vs, fs] = this.sourceFor(key);
      const program = gl.createProgram();
      const shaders = [
        [gl.VERTEX_SHADER, vs],
        [gl.FRAGMENT_SHADER, fs],
      ].map(([type, source]) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
        return shader;
      });
      gl.linkProgram(program);
      const entry = { key, program, shaders, ready: false, uniforms: new Map() };
      this.programs.set(key, entry);
      return entry;
    }

    program(key) {
      const entry = this.beginProgram(key);
      if (!entry.ready) {
        const gl = this.gl;
        if (!gl.getProgramParameter(entry.program, gl.LINK_STATUS) && !gl.isContextLost()) {
          const log = entry.shaders
            .map((shader) => gl.getShaderInfoLog(shader))
            .filter(Boolean)
            .join("\n");
          throw new Error(`Skill FX shader "${key}" failed: ${log || gl.getProgramInfoLog(entry.program)}`);
        }
        entry.ready = true;
      }
      return entry;
    }

    // Compile ahead of use without stalling a frame when the driver can work in parallel.
    prewarm(keys) {
      keys.forEach((key) => this.beginProgram(key));
    }

    uniform(entry, name) {
      if (!entry.uniforms.has(name)) entry.uniforms.set(name, this.gl.getUniformLocation(entry.program, name));
      return entry.uniforms.get(name);
    }

    resize(width, height, dpr) {
      const w = Math.max(1, Math.round(width)),
        h = Math.max(1, Math.round(height));
      let scale = Math.min(Number(dpr) || 1, 1.5) * this.quality;
      scale = Math.min(scale, Math.sqrt(MAX_PIXELS / (w * h)));
      const pw = Math.max(2, Math.round(w * scale)),
        ph = Math.max(2, Math.round(h * scale));
      const changed = w !== this.cssW || h !== this.cssH;
      if (this.canvas.width !== pw || this.canvas.height !== ph || !this.targets) {
        this.canvas.width = pw;
        this.canvas.height = ph;
        this.buildTargets(pw, ph);
      }
      this.cssW = w;
      this.cssH = h;
      this.scale = scale;
      return changed;
    }

    buildTargets(w, h) {
      const gl = this.gl;
      (this.targets || []).forEach((t) => {
        gl.deleteTexture(t.texture);
        gl.deleteFramebuffer(t.fbo);
      });
      const make = (tw, th) => {
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        if (this.hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, tw, th, 0, gl.RGBA, gl.HALF_FLOAT, null);
        else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        [
          [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
          [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
          [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
          [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        ].forEach(([k, v]) => gl.texParameteri(gl.TEXTURE_2D, k, v));
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        if (this.hdr && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          this.hdr = false;
          gl.deleteTexture(texture);
          gl.deleteFramebuffer(fbo);
          return make(tw, th);
        }
        return { texture, fbo, w: tw, h: th };
      };
      const list = [make(w, h)];
      for (let i = 1; i <= BLOOM_LEVELS; i += 1) list.push(make(Math.max(2, w >> i), Math.max(2, h >> i)));
      this.targets = list;
    }

    begin() {
      const gl = this.gl,
        target = this.targets[0];
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.w, target.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.off = [0, 0];
    }

    end({ bloom = 0.9, exposure = 1.25, alpha = 1 } = {}) {
      const gl = this.gl,
        T = this.targets;
      gl.disable(gl.BLEND);
      gl.bindVertexArray(this.quadVao);
      const pass = (key, source, target, first, px) => {
        const p = this.program(key);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
        gl.viewport(0, 0, target ? target.w : this.canvas.width, target ? target.h : this.canvas.height);
        gl.useProgram(p.program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, source.texture);
        gl.uniform1i(this.uniform(p, "u_tex"), 0);
        gl.uniform2f(this.uniform(p, "u_px"), px / source.w, px / source.h);
        gl.uniform1f(this.uniform(p, "u_first"), first);
        return p;
      };
      const draw = () => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      for (let i = 1; i <= BLOOM_LEVELS; i += 1) {
        pass("post:down", T[i - 1], T[i], i === 1 ? 1 : 0, 1);
        draw();
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = BLOOM_LEVELS; i > 1; i -= 1) {
        pass("post:up", T[i], T[i - 1], 0.82, 0.5);
        draw();
      }
      gl.disable(gl.BLEND);
      const p = pass("post:final", T[0], null, 0, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, T[1].texture);
      gl.uniform1i(this.uniform(p, "u_bloom"), 1);
      gl.uniform4f(this.uniform(p, "u_a"), bloom * 0.34, exposure, alpha, 0);
      draw();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(null);
    }

    clear() {
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    bindTexture(entry, name, unit, texture) {
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture || this.noise);
      gl.uniform1i(this.uniform(entry, name), unit);
    }

    common(entry, o, time) {
      const gl = this.gl;
      const v4 = (name, v) => {
        if (v) gl.uniform4f(this.uniform(entry, name), v[0] || 0, v[1] || 0, v[2] || 0, v[3] || 0);
        else gl.uniform4f(this.uniform(entry, name), 0, 0, 0, 0);
      };
      gl.uniform2f(this.uniform(entry, "u_vp"), this.cssW, this.cssH);
      gl.uniform2f(this.uniform(entry, "u_off"), this.off[0], this.off[1]);
      gl.uniform1f(this.uniform(entry, "u_time"), time);
      gl.uniform1f(this.uniform(entry, "u_alpha"), o.alpha == null ? 1 : o.alpha);
      gl.uniform1f(this.uniform(entry, "u_seed"), o.seed || 0);
      v4("u_a", o.a);
      v4("u_b", o.b);
      v4("u_c", o.c);
      v4("u_d", o.d);
      ["c0", "c1", "c2"].forEach((k) => {
        const c = rgb(o[k] || (k === "c0" ? "#ffffff" : "#000000"));
        gl.uniform3f(this.uniform(entry, "u_" + k), c[0], c[1], c[2]);
      });
    }

    quad(name, o, time, holes) {
      const alpha = o.alpha == null ? 1 : o.alpha;
      if (alpha <= 0.001 || !(o.w > 0) || !(o.h > 0)) return;
      const gl = this.gl,
        entry = this.program("quad:" + name);
      gl.useProgram(entry.program);
      this.common(entry, o, time);
      gl.uniform4f(this.uniform(entry, "u_rect"), o.x, o.y, o.w, o.h);
      gl.uniform1f(this.uniform(entry, "u_rotz"), o.rot || 0);
      const list = o.holes || holes || [];
      gl.uniform1i(this.uniform(entry, "u_holeN"), Math.min(8, list.length));
      if (list.length)
        gl.uniform4fv(
          this.uniform(entry, "u_holes[0]"),
          new Float32Array(list.slice(0, 8).flatMap((h) => [h.x, h.y, h.w + 8, h.h + 8])),
        );
      this.bindTexture(entry, "u_noise", 0, this.noise);
      this.bindTexture(entry, "u_tex", 1, o.tex);
      gl.bindVertexArray(this.quadVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    ribbon(name, pts, width, o, time) {
      const n = pts.length / 2;
      const alpha = o.alpha == null ? 1 : o.alpha;
      if (n < 2 || alpha <= 0.001) return;
      const gl = this.gl,
        entry = this.program("ribbon:" + name);
      const data = new Float32Array(n * 12);
      let s = 0;
      const lengths = new Float32Array(n);
      for (let i = 1; i < n; i += 1) {
        s += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
        lengths[i] = s;
      }
      for (let i = 0; i < n; i += 1) {
        const a = Math.max(0, i - 1),
          b = Math.min(n - 1, i + 1);
        let dx = pts[b * 2] - pts[a * 2],
          dy = pts[b * 2 + 1] - pts[a * 2 + 1];
        const len = Math.hypot(dx, dy) || 1;
        dx /= len;
        dy /= len;
        const u = s > 0 ? lengths[i] / s : i / (n - 1);
        const w = typeof width === "function" ? width(u) : width;
        for (let side = 0; side < 2; side += 1) {
          const k = side ? 1 : -1,
            j = i * 12 + side * 6;
          data[j] = pts[i * 2] - dy * w * k;
          data[j + 1] = pts[i * 2 + 1] + dx * w * k;
          data[j + 2] = u;
          data[j + 3] = k;
          data[j + 4] = lengths[i];
          data[j + 5] = w;
        }
      }
      gl.useProgram(entry.program);
      this.common(entry, o, time);
      this.bindTexture(entry, "u_noise", 0, this.noise);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
      gl.bindVertexArray(this.ribbonVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, n * 2);
    }

    card(o, time) {
      const alpha = o.alpha == null ? 1 : o.alpha;
      if (alpha <= 0.001) return;
      const gl = this.gl,
        entry = this.program("card");
      gl.useProgram(entry.program);
      this.common(
        entry,
        {
          alpha: o.alpha,
          seed: o.seed,
          c0: o.c0,
          c1: o.c1,
          a: [o.dissolve || 0, o.bright == null ? 1 : o.bright, o.grey || 0, o.holo || 0],
          b: [o.ink == null ? 1 : o.ink, o.glitch || 0, o.sheen || 0, o.edge || 0],
          c: [o.cutAngle || 0, o.cutSide || 0, o.weave == null ? 1 : o.weave, o.blocks == null ? 1 : o.blocks],
          d: [o.ghost || 0, 0, 0, 0],
        },
        time,
      );
      gl.uniform4f(this.uniform(entry, "u_rect"), o.x, o.y, o.w, o.h);
      gl.uniform4f(this.uniform(entry, "u_rot"), o.rx || 0, o.ry || 0, o.rz || 0, o.lift || 0);
      gl.uniform4f(this.uniform(entry, "u_bend"), o.bendX || 0, o.bendY || 0, o.squash || 0, o.pinch || 0);
      this.bindTexture(entry, "u_noise", 0, this.noise);
      this.bindTexture(entry, "u_tex", 1, o.face);
      this.bindTexture(entry, "u_tex2", 2, o.back);
      gl.bindVertexArray(this.gridVao);
      gl.drawArrays(gl.TRIANGLES, 0, this.gridCount);
    }

    createParticles(data) {
      const gl = this.gl,
        buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const vao = this.vao(() => {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        for (let i = 0; i < 7; i += 1) {
          gl.enableVertexAttribArray(i + 1);
          gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, INSTANCE_FLOATS * 4, i * 16);
          gl.vertexAttribDivisor(i + 1, 1);
        }
      });
      return { buffer, vao, count: data.length / INSTANCE_FLOATS };
    }

    particles(sys, o, time) {
      if (!sys || !sys.count) return;
      const gl = this.gl,
        entry = this.program("particles");
      gl.useProgram(entry.program);
      gl.uniform2f(this.uniform(entry, "u_vp"), this.cssW, this.cssH);
      gl.uniform2f(this.uniform(entry, "u_off"), this.off[0] + (o.x || 0), this.off[1] + (o.y || 0));
      gl.uniform1f(this.uniform(entry, "u_t"), time);
      const fade = sys.fade || [0.08, 0.6];
      gl.uniform4f(this.uniform(entry, "u_fade"), fade[0], fade[1], o.alpha == null ? 1 : o.alpha, 0);
      this.bindTexture(entry, "u_noise", 0, this.noise);
      this.bindTexture(entry, "u_tex", 1, sys.tex || this.glyphs());
      gl.bindVertexArray(sys.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, sys.count);
    }

    // ---- painted textures ----
    texture(key, width, height, paint, { mip = true, wrap = false } = {}) {
      if (this.textures.has(key)) return this.textures.get(key);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(2, Math.ceil(width));
      canvas.height = Math.max(2, Math.ceil(height));
      paint(canvas.getContext("2d"), canvas.width, canvas.height);
      const gl = this.gl,
        texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      if (mip) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      if (this.aniso && mip) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      this.textures.set(key, texture);
      return texture;
    }

    glyphs() {
      return this.texture("glyphs", 512, 256, (c, w, h) => {
        c.fillStyle = "#000";
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#fff";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.font = '800 50px "Saira Semi Condensed", "Barlow", "Noto Sans SC", "Segoe UI Symbol", sans-serif';
        art.GLYPHS.forEach((g, i) => c.fillText(g, (i % 8) * 64 + 32, Math.floor(i / 8) * 64 + 35));
      });
    }

    dispose() {
      const gl = this.gl;
      this.programs.forEach((entry) => gl.deleteProgram(entry.program));
      this.textures.forEach((texture) => gl.deleteTexture(texture));
      this.programs.clear();
      this.textures.clear();
    }
  }

  // ---- card artwork (matches .card in style.css) ------------------------------
  const SUITS = { S: "♠", H: "♥", C: "♣", D: "♦" };
  function parseCard(card) {
    if (!card) return null;
    const code = String(typeof card === "string" ? card : card.code || "").toUpperCase();
    const match = /^([SHCD])([2-9TJQKA])$/.exec(code);
    return match
      ? { code, suit: match[1], rank: match[2] === "T" ? "10" : match[2], red: match[1] === "H" || match[1] === "D" }
      : null;
  }
  const CARD_PX = [232, 330];
  function paintFace(c, w, h, card, top = 0) {
    const g = c.createLinearGradient(w * 0.1, top, w * 0.85, top + h);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(1, "#d9e5fd");
    c.fillStyle = g;
    c.fillRect(0, top, w, h);
    c.strokeStyle = "rgba(220,232,255,.95)";
    c.lineWidth = 5;
    c.strokeRect(2, top + 2, w - 4, h - 4);
    c.strokeStyle = "rgba(75,104,165,.18)";
    c.lineWidth = 3;
    c.beginPath();
    if (c.roundRect) c.roundRect(15, top + 15, w - 30, h - 30, 38);
    else c.rect(15, top + 15, w - 30, h - 30);
    c.stroke();
    if (!card) return;
    c.fillStyle = card.red ? "#c51f47" : "#111a35";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = `900 ${Math.round(w * 0.43)}px "Barlow", "Noto Sans SC", "Segoe UI", sans-serif`;
    c.fillText(card.rank, w / 2, top + h * 0.268);
    c.font = `900 ${Math.round(w * 0.45)}px "Barlow", "Noto Sans SC", "Segoe UI Symbol", sans-serif`;
    c.fillText(SUITS[card.suit], w / 2, top + h * 0.755);
  }
  function paintBack(c, w, h) {
    c.fillStyle = "#101635";
    c.fillRect(0, 0, w, h);
    c.save();
    c.translate(w / 2, h / 2);
    c.rotate(Math.PI / 4);
    for (let i = -20; i < 20; i += 1) {
      c.fillStyle = i % 2 ? "#11183e" : "#1a2660";
      c.fillRect(-400, i * 32, 800, 32);
    }
    c.strokeStyle = "rgba(65,232,255,.26)";
    c.lineWidth = 3;
    for (let i = -8; i < 9; i += 1) {
      c.beginPath();
      c.moveTo(-400, i * 51);
      c.lineTo(400, i * 51);
      c.stroke();
    }
    c.strokeStyle = "rgba(255,66,208,.2)";
    for (let i = -8; i < 9; i += 1) {
      c.beginPath();
      c.moveTo(i * 51, -400);
      c.lineTo(i * 51, 400);
      c.stroke();
    }
    c.restore();
    c.strokeStyle = "rgba(81,221,255,.75)";
    c.lineWidth = 6;
    c.strokeRect(3, 3, w - 6, h - 6);
    c.strokeStyle = "rgba(5,8,24,.85)";
    c.lineWidth = 11;
    c.strokeRect(11, 11, w - 22, h - 22);
    c.strokeStyle = "rgba(65,232,255,.4)";
    c.lineWidth = 3;
    c.strokeRect(17, 17, w - 34, h - 34);
  }

  // ---- scene context ----------------------------------------------------------
  // Cards are measured where they rest, not where a deal or highlight animation
  // happens to have them this frame.
  function restingRect(node) {
    const live = node.getBoundingClientRect(),
      parent = node.parentElement;
    if (!parent || !node.classList?.contains("card") || !node.offsetWidth) return live;
    const box = parent.getBoundingClientRect(),
      k = parent.offsetWidth ? box.width / parent.offsetWidth : 1;
    const inside = node.offsetParent === parent;
    const left = inside ? parent.clientLeft + node.offsetLeft : node.offsetLeft - parent.offsetLeft;
    const top = inside ? parent.clientTop + node.offsetTop : node.offsetTop - parent.offsetTop;
    return {
      left: box.left + left * k,
      top: box.top + top * k,
      width: node.offsetWidth * k,
      height: node.offsetHeight * k,
    };
  }

  class SceneContext {
    constructor(run) {
      this.run = run;
      this.r = run.stage.renderer;
      this.ease = ease;
      this.disposables = [];
      this.stops = [];
      this.boxes = new Map();
      this.holes = [];
      this.t = 0;
      this.time = 0;
      this.shakeXY = [0, 0];
      this.shakeOn = true;
      this.post = { bloom: 0.9, exposure: 1.25, alpha: 1 };
      this.w = this.r.cssW;
      this.h = this.r.cssH;
      this.mobile = this.w < 721;
      // Authored for a 1440x900 table; phones shrink gently so shapes stay readable.
      this.u = clamp(Math.min(this.w / 1180, this.h / 860), this.mobile ? 0.62 : 0.72, 1.45);
      this.seed = run.seed;
      this.random = mulberry32(Math.floor(run.seed * 1e9));
      Object.assign(this, run.env);
      // No table to shove (phones, reduced motion) means the drawing holds still too.
      this.shakeOn = this.mayShake !== false && Boolean(run.stage.board());
    }

    // ---- layout ----
    el(name) {
      return this.anchor ? this.anchor(name) : null;
    }
    box(name) {
      const key = typeof name === "string" ? name : null;
      if (key && this.boxes.has(key)) return this.boxes.get(key);
      const node = key ? this.el(key) : name;
      const base = this.run.stage.origin;
      let out = null;
      if (node && typeof node.getBoundingClientRect === "function") {
        const r = restingRect(node);
        if (r.width > 1 && r.height > 1) {
          // Undo our own shake so measuring mid-effect stays stable.
          const k = this.run.stage.boardShake;
          out = {
            x: r.left + r.width / 2 - base.x - k[0],
            y: r.top + r.height / 2 - base.y - k[1],
            w: r.width,
            h: r.height,
          };
        }
      }
      if (!out) out = { x: this.w / 2, y: this.h * 0.46, w: 120 * this.u, h: 80 * this.u, missing: true };
      out.l = out.x - out.w / 2;
      out.r = out.x + out.w / 2;
      out.t = out.y - out.h / 2;
      out.b = out.y + out.h / 2;
      if (key) this.boxes.set(key, out);
      return out;
    }
    protect(...boxes) {
      this.holes = boxes.filter((b) => b && !b.missing);
    }

    // ---- random ----
    rand(a = 1, b) {
      return b == null ? this.random() * a : a + this.random() * (b - a);
    }
    pick(list) {
      return list[Math.floor(this.random() * list.length) % list.length];
    }

    // ---- timeline ----
    hitstop(at, ms) {
      this.stops.push([at, ms]);
    }

    // ---- particles ----
    // Shared spec fields: n, at:[ms,ms], life:[ms,ms], size:[a,b], end (size multiplier), color, color2,
    // glow (intensity), solid 0..1, shape, stretch (exposure ms), spin, fade:[in,out], drift.
    pack(n, spec, place) {
      const data = new Float32Array(n * INSTANCE_FLOATS);
      const colors = (
        Array.isArray(spec.color) && typeof spec.color[0] === "string" ? spec.color : [spec.color || "#ffffff"]
      ).map(rgb);
      const ends = (
        spec.color2
          ? Array.isArray(spec.color2) && typeof spec.color2[0] === "string"
            ? spec.color2
            : [spec.color2]
          : null
      )?.map(rgb);
      const at = spec.at || [0, 0],
        life = spec.life || [500, 900],
        size = spec.size || [3, 6];
      const shape = art.SHAPES[spec.shape || "glow"] || 0;
      for (let i = 0; i < n; i += 1) {
        const o = i * INSTANCE_FLOATS,
          seed = this.random();
        const p = place(i, seed);
        const s = this.rand(size[0], size[1]) * (spec.raw ? 1 : this.u);
        const c = colors[Math.floor(this.random() * colors.length)],
          e = ends ? ends[Math.floor(this.random() * ends.length)] : c;
        const g = spec.glow == null ? 1 : spec.glow,
          g2 = spec.glow2 == null ? g : spec.glow2;
        const glyph = spec.glyphs ? art.GLYPHS.indexOf(this.pick(spec.glyphs)) : 0;
        data.set(
          [
            (p.birth == null ? this.rand(at[0], at[1]) : p.birth) / 1000,
            Math.max(0.03, (p.life == null ? this.rand(life[0], life[1]) : p.life) / 1000),
            seed,
            p.kind + shape * 8,
            p.a[0],
            p.a[1],
            p.a[2],
            p.a[3],
            p.b[0],
            p.b[1],
            p.b[2],
            p.b[3],
            s,
            s * (spec.end == null ? 0.4 : spec.end),
            (spec.stretch || 0) / 1000,
            spec.spin ? this.rand(-spec.spin, spec.spin) : 0,
            c[0],
            c[1],
            c[2],
            g,
            e[0],
            e[1],
            e[2],
            g2,
            spec.solid || 0,
            (spec.drift || 0) * this.u,
            p.rot == null ? this.rand(0, Math.PI * 2) : p.rot,
            Math.max(0, glyph),
          ],
          o,
        );
      }
      const sys = this.r.createParticles(data);
      sys.fade = spec.fade || [0.06, 0.55];
      sys.tex = spec.tex || null;
      this.disposables.push(() => {
        this.r.gl.deleteBuffer(sys.buffer);
        this.r.gl.deleteVertexArray(sys.vao);
      });
      return sys;
    }
    // Explosion / spray. angle in radians, speed px/s, gravity px/s^2.
    burst(spec) {
      const angle = spec.angle || [0, Math.PI * 2],
        speed = spec.speed || [120, 420],
        from = spec.from || {};
      return this.pack(this.count(spec.n), spec, (i, seed) => {
        const base =
          typeof spec.pos === "function"
            ? spec.pos(i, seed)
            : [spec.x + (this.rand(-1, 1) * (from.w || 0)) / 2, spec.y + (this.rand(-1, 1) * (from.h || 0)) / 2];
        const a = base[2] == null ? this.rand(angle[0], angle[1]) : base[2] + this.rand(-1, 1) * (spec.spread || 0),
          v = this.rand(speed[0], speed[1]) * this.u;
        return {
          kind: 0,
          a: [base[0], base[1], Math.cos(a) * v, Math.sin(a) * v * (spec.flat || 1)],
          b: [0, 0, spec.drag == null ? 2.4 : spec.drag, (spec.gravity || 0) * this.u],
          birth: base[3],
          rot: spec.rot,
        };
      });
    }
    // Travel from one area to another along an arc. ease > 1 accelerates into the target.
    stream(spec) {
      const A = spec.from,
        B = spec.to;
      return this.pack(this.count(spec.n), spec, (i, seed) => {
        const a =
          typeof A === "function"
            ? A(i, seed)
            : [A.x + (this.rand(-1, 1) * (A.w || 0)) / 2, A.y + (this.rand(-1, 1) * (A.h || 0)) / 2];
        const b =
          typeof B === "function"
            ? B(i, seed)
            : [B.x + (this.rand(-1, 1) * (B.w || 0)) / 2, B.y + (this.rand(-1, 1) * (B.h || 0)) / 2];
        const bend = spec.bend || [0.1, 0.35],
          k = this.rand(bend[0], bend[1]) * (spec.oneSide ? 1 : this.random() < 0.5 ? -1 : 1);
        const mx = (a[0] + b[0]) / 2 - (b[1] - a[1]) * k,
          my = (a[1] + b[1]) / 2 + (b[0] - a[0]) * k;
        return {
          kind: 1,
          a: [a[0], a[1], mx, my],
          b: [b[0], b[1], spec.ease || 1.6, (spec.lift || 0) * this.u],
          birth: a[2],
          rot: spec.rot,
        };
      });
    }
    // Orbit that tightens (or widens) around a centre.
    spiral(spec) {
      const r0 = spec.r0,
        r1 = spec.r1 || [0, 4];
      return this.pack(this.count(spec.n), spec, () => ({
        kind: 2,
        a: [this.rand(r0[0], r0[1]), this.rand(0, Math.PI * 2), spec.x, spec.y],
        b: [this.rand(r1[0], r1[1]), spec.flat || 1, this.rand(...(spec.turns || [0.6, 1.4])), spec.ease || 1.8],
      }));
    }
    count(n) {
      return Math.max(1, Math.round(n * (this.mobile ? 0.6 : 1) * (this.density || 1)));
    }
    parts(sys, o = {}) {
      this.r.particles(sys, o, (o.time == null ? this.t : o.time) / 1000);
    }

    // ---- drawing ----
    quad(name, o) {
      this.r.quad(
        name,
        o.seed == null ? { ...o, seed: this.seed } : o,
        o.time == null ? this.t / 1000 : o.time,
        this.holes,
      );
    }
    full(name, o = {}) {
      this.quad(name, { x: this.w / 2, y: this.h / 2, w: this.w + 40, h: this.h + 40, ...o });
    }
    ribbon(name, pts, width, o = {}) {
      this.r.ribbon(
        name,
        pts,
        width,
        o.seed == null ? { ...o, seed: this.seed } : o,
        o.time == null ? this.t / 1000 : o.time,
      );
    }
    line(name, x0, y0, x1, y1, width, o = {}) {
      const n = o.steps || 8,
        pts = [];
      for (let i = 0; i <= n; i += 1) pts.push(lerp(x0, x1, i / n), lerp(y0, y1, i / n));
      this.ribbon(name, pts, width, o);
    }
    curve(x0, y0, cx, cy, x1, y1, n = 28) {
      const pts = [];
      for (let i = 0; i <= n; i += 1) {
        const k = i / n,
          m = 1 - k;
        pts.push(m * m * x0 + 2 * m * k * cx + k * k * x1, m * m * y0 + 2 * m * k * cy + k * k * y1);
      }
      return pts;
    }
    // Jagged path that re-rolls `rate` times per second.
    bolt(x0, y0, x1, y1, { jag = 0.14, n = 22, rate = 18, key = 0 } = {}) {
      const rnd = mulberry32(Math.floor((this.t / 1000) * rate) * 7919 + key * 104729 + 17);
      const dx = x1 - x0,
        dy = y1 - y0,
        len = Math.hypot(dx, dy) || 1,
        nx = -dy / len,
        ny = dx / len,
        pts = [];
      let drift = 0;
      for (let i = 0; i <= n; i += 1) {
        const k = i / n,
          e = Math.sin(Math.PI * k) ** 0.6;
        drift = drift * 0.55 + (rnd() - 0.5) * 1.5;
        const o = drift * len * jag * e;
        pts.push(x0 + dx * k + nx * o, y0 + dy * k + ny * o);
      }
      return pts;
    }
    card(o) {
      const face = o.face === undefined ? null : o.face;
      this.r.card(
        {
          ...o,
          seed: o.seed == null ? this.seed : o.seed,
          face: face === null ? this.backTexture() : this.faceTexture(face),
          back: this.backTexture(),
        },
        o.time == null ? this.t / 1000 : o.time,
      );
    }
    shadow(x, y, w, h, alpha) {
      this.quad("glow", { x, y, w: w * 1.9, h: h * 1.6, a: [2.2, 0, 0.75], c0: "#000", alpha });
    }
    faceTexture(card) {
      const parsed = parseCard(card);
      return this.r.texture("face:" + (parsed?.code || "blank"), CARD_PX[0], CARD_PX[1], (c, w, h) =>
        paintFace(c, w, h, parsed),
      );
    }
    backTexture() {
      return this.r.texture("back", CARD_PX[0], CARD_PX[1], (c, w, h) => paintBack(c, w, h));
    }
    reel(codes) {
      return this.r.texture(
        "reel:" + codes.join(""),
        CARD_PX[0],
        CARD_PX[1] * codes.length,
        (c, w) => codes.forEach((code, i) => paintFace(c, w, CARD_PX[1], parseCard(code), i * CARD_PX[1])),
        { wrap: true },
      );
    }
    // Painted word. Returns { tex, w, h } in CSS px; R fill, G halo, B outline.
    label(text, { size = 64, font = "display", weight = 900, spacing = 0, tag = "" } = {}) {
      const word = String(text),
        px = Math.round(size * this.u * 10) / 10,
        k = Math.min(2, 1024 / Math.max(120, px * word.length * 0.9));
      const family =
        font === "display"
          ? '"Smiley Sans", "Saira Semi Condensed", "Noto Sans SC", sans-serif'
          : font === "digit"
            ? '"Saira Semi Condensed", "Noto Sans SC", sans-serif'
            : '"Noto Sans SC", "Barlow", sans-serif';
      // Multipliers read as one mark: the sign is drawn nearly as tall as its digits.
      const parts =
        font === "digit" && word[0] === "×"
          ? [
              ["×", 1.42, 0.07],
              [word.slice(1), 1, 0],
            ]
          : [[word, 1, 0]];
      const css = (scale) => `${weight} ${px * k * scale}px ${family}`,
        space = `${spacing * k}px`;
      const probe = labelProbe();
      if ("letterSpacing" in probe) probe.letterSpacing = space;
      const widths = parts.map(([str, scale]) => {
        probe.font = css(scale);
        return probe.measureText(str).width;
      });
      const tw = widths.reduce((sum, w) => sum + w, 0),
        pad = px * k * 0.42,
        w = tw + pad * 2,
        h = px * k * 1.24 + pad * 1.3;
      const tex = this.r.texture(`label:${css(1)}:${spacing}:${tag}:${word}`, w, h, (c, cw, ch) => {
        c.fillStyle = "#000";
        c.fillRect(0, 0, cw, ch);
        if ("letterSpacing" in c) c.letterSpacing = space;
        c.textBaseline = "middle";
        c.textAlign = "left";
        c.globalCompositeOperation = "lighter";
        const y = ch * 0.53;
        const each = (paint) => {
          let x = pad;
          parts.forEach(([str, scale, up], i) => {
            c.font = css(scale);
            paint(str, x, y - up * px * k);
            x += widths[i];
          });
        };
        c.save();
        c.shadowColor = "#0f0";
        c.shadowBlur = pad * 0.95;
        c.shadowOffsetX = cw * 2;
        c.fillStyle = "#0f0";
        each((str, x, y1) => c.fillText(str, x - cw * 2, y1));
        c.shadowBlur = pad * 0.4;
        each((str, x, y1) => c.fillText(str, x - cw * 2, y1));
        c.restore();
        c.strokeStyle = "#00f";
        c.lineJoin = "round";
        c.lineWidth = Math.max(2, px * k * 0.075);
        each((str, x, y1) => c.strokeText(str, x, y1));
        c.fillStyle = "#f00";
        each((str, x, y1) => c.fillText(str, x, y1));
      });
      return { tex, w: w / k, h: h / k, text: word };
    }
    text(label, o) {
      this.quad("text", {
        a: [1, 0, 0, 1],
        c: [1],
        ...o,
        x: o.x,
        y: o.y,
        w: label.w * (o.scale || 1),
        h: label.h * (o.scale || 1) * (o.sy || 1),
        tex: label.tex,
      });
    }

    // ---- page elements (immediate mode) ----
    hide(node) {
      if (node && node.classList) this.run.nextHidden.add(node);
    }
    pose(node, style) {
      if (!node || !node.style) return;
      const prev = this.run.nextPose.get(node);
      this.run.nextPose.set(node, prev ? { ...prev, ...style } : style);
    }
    node(key, className, tag = "div") {
      let node = this.run.nodes.get(key);
      if (!node) {
        node = document.createElement(tag);
        node.className = className;
        node.setAttribute("aria-hidden", "true");
        this.run.stage.domLayer().appendChild(node);
        this.run.nodes.set(key, node);
      }
      return node;
    }
    drop(key) {
      const node = this.run.nodes.get(key);
      if (node) {
        node.remove();
        this.run.nodes.delete(key);
      }
    }
    // Kick the whole table (and everything drawn) by a decaying shove. power in px.
    shake(at, power, ms = 260) {
      if (!this.shakeOn || this.t < at || this.t > at + ms * 5) return;
      const k = Math.exp(-(this.t - at) / ms) * power * this.u,
        a = (this.t - at) / 1000;
      this.shakeXY[0] += Math.sin(a * 91 + at) * k;
      this.shakeXY[1] += Math.cos(a * 113 + at * 0.7) * k * 0.8;
    }
    // Local reaction of one element: a shove, squeeze and flash that decays.
    jolt(node, at, { power = 6, ms = 180, scale = 0, bright = 0 } = {}) {
      if (!node || this.t < at || this.t > at + ms * 6) return;
      const k = Math.exp(-(this.t - at) / ms),
        a = (this.t - at) / 1000;
      this.pose(node, {
        translate: `${(Math.sin(a * 97 + at) * k * power * this.u).toFixed(2)}px ${(Math.cos(a * 83 + at) * k * power * 0.7 * this.u).toFixed(2)}px`,
        ...(scale ? { scale: String((1 + scale * k).toFixed(4)) } : {}),
        ...(bright ? { filter: `brightness(${(1 + bright * k).toFixed(3)})` } : {}),
      });
    }
    dispose() {
      this.disposables.forEach((fn) => fn());
      this.disposables.length = 0;
    }
  }
  let probeContext = null;
  function labelProbe() {
    probeContext = probeContext || document.createElement("canvas").getContext("2d");
    return probeContext;
  }

  // ---- stage ------------------------------------------------------------------
  class FxRun {
    constructor(stage, build, runEnv, options) {
      this.stage = stage;
      this.build = build;
      this.env = runEnv;
      this.options = options;
      this.heldFrame = false;
      this.seed = options.seed == null ? Math.random() : options.seed;
      this.rate = options.rate || 1;
      this.duration = options.duration || 2000;
      this.startedAt = null;
      this.lag = 0;
      // A restored hold opens on its last frame.
      this.base = options.from || 0;
      this.real = this.base;
      this.hidden = new Set();
      this.nextHidden = new Set();
      this.posed = new Map();
      this.nextPose = new Map();
      this.nodes = new Map();
      this.done = false;
      this.compose();
    }
    compose() {
      this.fx?.dispose();
      this.fx = new SceneContext(this);
      this.draw = this.build(this.fx) || (() => {});
      this.fx.stops.sort((a, b) => a[0] - b[0]);
    }
    get stopTotal() {
      return this.fx.stops.reduce((sum, stop) => sum + stop[1], 0);
    }
    // Milliseconds of this scene still to be shown at its current speed.
    get remaining() {
      return Math.max(0, (this.duration + this.stopTotal - this.real) / this.rate);
    }
    // Real time to scene time, with impact frames held.
    sceneTime(real) {
      let t = real;
      for (const [at, ms] of this.fx.stops) {
        if (t <= at) break;
        t = Math.max(at, t - ms);
      }
      return t;
    }
    render() {
      const fx = this.fx;
      fx.t = Math.min(this.sceneTime(this.real), this.duration);
      fx.shakeXY = [0, 0];
      this.nextHidden.clear();
      this.nextPose.clear();
      // The manager may turn a running scene (a second Blood Battle) or cut it short (Counter).
      fx.upgradeAt = this.env.upgradeAt;
      fx.post.alpha = 1;
      if (this.env.cutMs > 0) {
        if (this.cutAt == null) this.cutAt = this.real;
        fx.post.alpha = 1 - clamp((this.real - this.cutAt) / this.env.cutMs);
      }
      this.stage.renderer.off = this.stage.boardShake;
      this.draw(fx.t, fx);
      this.applyDom();
    }
    applyDom() {
      this.hidden.forEach((node) => {
        if (!this.nextHidden.has(node)) node.classList.remove(HIDDEN_CLASS);
      });
      this.nextHidden.forEach((node) => node.classList.add(HIDDEN_CLASS));
      this.hidden = new Set(this.nextHidden);
      this.posed.forEach((saved, node) => {
        if (!this.nextPose.has(node)) {
          Object.entries(saved).forEach(([k, v]) => {
            node.style[k] = v;
          });
          this.posed.delete(node);
        }
      });
      this.nextPose.forEach((style, node) => {
        const saved = this.posed.get(node) || {};
        Object.keys(saved).forEach((k) => {
          if (!(k in style)) {
            node.style[k] = saved[k];
            delete saved[k];
          }
        });
        Object.entries(style).forEach(([k, v]) => {
          if (!(k in saved)) saved[k] = node.style[k];
          node.style[k] = v;
        });
        this.posed.set(node, saved);
      });
    }
    finish() {
      if (this.done) return;
      this.done = true;
      this.nextHidden.clear();
      this.nextPose.clear();
      this.applyDom();
      this.nodes.forEach((node) => node.remove());
      this.nodes.clear();
      this.fx.dispose();
    }
  }

  class FxStage {
    constructor({ host = null, domHost = null, board = null, allowSoftware = null } = {}) {
      this.host = host;
      this.domHost = domHost || host;
      this.board = typeof board === "function" ? board : () => board;
      this.allowSoftware = allowSoftware;
      this.runs = [];
      this.renderer = null;
      this.failed = false;
      this.manual = false;
      this.raf = 0;
      this.boardShake = [0, 0];
      this.origin = { x: 0, y: 0 };
      this.slow = 0;
      this.crawl = 0;
      this.tooSlow = false;
      this.last = 0;
      this.loop = this.loop.bind(this);
    }
    get available() {
      return !this.tooSlow && Boolean(this.ensure());
    }
    ensure() {
      if (this.renderer || this.failed) return this.renderer;
      if (!this.host || typeof document === "undefined") {
        this.failed = true;
        return null;
      }
      try {
        this.canvas = document.createElement("canvas");
        this.canvas.className = "fx-canvas";
        this.canvas.setAttribute("aria-hidden", "true");
        const software = this.allowSoftware == null ? root.__OVERLIMIT_FX_SOFTWARE__ === true : this.allowSoftware;
        this.renderer = new FxRenderer(this.canvas, { allowSoftware: software });
        this.canvas.addEventListener("webglcontextlost", (event) => {
          event.preventDefault();
          this.runs.slice().forEach((run) => this.stop(run));
          this.renderer = null;
          this.failed = true;
        });
        this.canvas.addEventListener("webglcontextrestored", () => {
          this.failed = false;
          this.canvas.remove();
        });
        this.host.appendChild(this.canvas);
      } catch (_error) {
        this.renderer = null;
        this.failed = true;
        this.canvas?.remove();
      }
      return this.renderer;
    }
    domLayer() {
      return this.domHost || this.host;
    }
    // Endgame plays inside its own overlay; the single canvas moves there and back.
    attach(host) {
      if (!host || !this.available) return false;
      if (this.canvas.parentNode !== host) {
        host.appendChild(this.canvas);
        this.runs.forEach((run) => run.nodes.forEach((node) => host.appendChild(node)));
      }
      this.domHost = host;
      return true;
    }
    measure() {
      const base = this.canvas.parentNode || this.host,
        rect = base.getBoundingClientRect();
      this.origin = { x: rect.left, y: rect.top };
      return this.renderer.resize(
        rect.width || root.innerWidth,
        rect.height || root.innerHeight,
        root.devicePixelRatio || 1,
      );
    }
    play(build, runEnv = {}, options = {}) {
      if (!this.available) return null;
      this.measure();
      const run = new FxRun(this, build, runEnv, options);
      this.runs.push(run);
      this.canvas.classList.add("is-live");
      // The clock starts with the first drawn frame, however busy the page is right now.
      if (!this.manual) this.wake();
      else this.renderFrame();
      return run;
    }
    stop(run) {
      const index = this.runs.indexOf(run);
      if (index < 0) return false;
      this.runs.splice(index, 1);
      run.finish();
      if (!this.runs.length) this.rest();
      return true;
    }
    rest() {
      if (this.raf) root.cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.last = 0;
      this.setShake([0, 0]);
      this.canvas?.classList.remove("is-live");
      if (this.renderer) this.renderer.clear();
    }
    wake() {
      if (!this.raf && !this.manual) this.raf = root.requestAnimationFrame(this.loop);
    }
    loop(now) {
      this.raf = 0;
      if (!this.runs.length || this.manual) return;
      const dt = this.last ? now - this.last : 16;
      this.last = now;
      // A stalled frame (first shader use, a busy page) delays the scene instead of skipping
      // it. Only so far: a machine that is always slow has to keep real time.
      const lost = dt > HITCH_MS ? dt - 34 : 0;
      this.runs.forEach((run) => {
        if (run.startedAt == null) run.startedAt = now;
        else if (lost && run.real > 0 && run.lag < MAX_LAG_MS) {
          const wait = Math.min(lost, MAX_LAG_MS - run.lag);
          run.startedAt += wait;
          run.lag += wait;
        }
        run.real = Math.max(0, (now - run.startedAt) * run.rate + (run.base || 0));
      });
      // A scene held on its last frame has nothing left to draw until the page moves.
      const still = this.runs.every((run) => run.heldFrame);
      if (!still || this.moved()) this.renderFrame();
      this.runs.forEach((run) => {
        run.heldFrame = run.real > run.duration + run.stopTotal + 60 && !(run.env.cutMs > 0);
      });
      this.adapt(dt);
      this.wake();
    }
    moved() {
      const rect = (this.canvas.parentNode || this.host).getBoundingClientRect();
      return Math.round(rect.width) !== this.renderer.cssW || Math.round(rect.height) !== this.renderer.cssH;
    }
    // Weak GPUs drop internal resolution instead of dropping frames. One that cannot
    // draw the smallest version either is left to the still pictures.
    adapt(dt) {
      if (dt > 1000) return;
      const weight = dt > 60 ? 0.3 : 0.1;
      this.slow = this.slow * (1 - weight) + (dt > 27 ? weight : 0);
      if (this.slow > 0.62 && this.renderer.quality > 0.5) {
        this.renderer.quality = Math.max(0.5, this.renderer.quality - 0.2);
        this.slow = 0;
      } else if (this.renderer.quality <= 0.5) {
        this.crawl = dt > 95 ? this.crawl + 1 : 0;
        if (this.crawl >= 14 && root.__OVERLIMIT_FX_SOFTWARE__ !== true) this.tooSlow = true;
      }
    }
    renderFrame() {
      if (!this.renderer || !this.runs.length) return;
      if (this.measure()) this.runs.forEach((run) => run.compose());
      this.renderer.begin();
      const shake = [0, 0];
      let post = null;
      this.runs.slice().forEach((run) => {
        run.render();
        shake[0] += run.fx.shakeXY[0];
        shake[1] += run.fx.shakeXY[1];
        post = run.fx.post;
      });
      this.setShake(shake);
      this.renderer.end(post || {});
    }
    setShake(xy) {
      this.boardShake = xy;
      const board = this.board();
      if (!board || !board.style) return;
      const value = Math.abs(xy[0]) + Math.abs(xy[1]) > 0.05 ? `${xy[0].toFixed(2)}px ${xy[1].toFixed(2)}px` : "";
      if (board.style.translate !== value) board.style.translate = value;
    }
    setRate(run, rate) {
      if (!run || run.done) return;
      const now = root.performance.now();
      run.base = run.real;
      run.startedAt = now;
      run.rate = rate;
    }
    setManual(value) {
      this.manual = Boolean(value);
      if (this.manual && this.raf) {
        root.cancelAnimationFrame(this.raf);
        this.raf = 0;
      }
      if (!this.manual) {
        const now = root.performance.now();
        this.runs.forEach((run) => {
          run.base = run.real;
          run.startedAt = now;
        });
        this.wake();
      }
    }
    seek(ms) {
      this.runs.forEach((run) => {
        run.real = ms;
      });
      this.renderFrame();
    }
    // Re-measure anchors after the page moved underneath a running scene.
    refresh() {
      if (this.runs.length && this.renderer) {
        this.measure();
        this.runs.forEach((run) => run.compose());
        if (this.manual) this.renderFrame();
      }
    }
    prewarm(keys) {
      if (this.ensure()) this.renderer.prewarm(keys);
    }
    destroy() {
      this.runs.slice().forEach((run) => this.stop(run));
      this.renderer?.dispose();
      this.renderer = null;
      this.canvas?.remove();
    }
  }

  return Object.freeze({
    FxStage,
    FxRenderer,
    SceneContext,
    HIDDEN_CLASS,
    INSTANCE_FLOATS,
    clamp,
    lerp,
    ease,
    seg,
    env,
    pulse,
    mulberry32,
    rgb,
    parseCard,
  });
});
