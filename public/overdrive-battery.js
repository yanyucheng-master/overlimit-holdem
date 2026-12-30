/* The overdrive switch of the lobby is a battery. The cells themselves are CSS (lobby.css);
   this file draws what flies around them, on one canvas over the launch buttons:
     charge  power streams in while the cells fill, then the shell bursts: a shock ring,
             sparks, lightning along the row, and a current that races round the match button
     hum     while it is on, a small arc now and then
     drain   the cells empty and the last sparks fall out
   As long as it is on, a current also circles the card of the chosen mode, and static
   crackles on the match button. Each has a small canvas of its own inside the element, so it tilts and lifts with
   it; both are drawn 30 times a second, and not at all under a dialog, on another screen or
   in the low tier. */
(function initOverdriveBattery(root) {
  "use strict";

  const CELLS = 5;
  const FILL_MS = 420; // the last cell is full; the same beat as --cell in lobby.css
  const RUN_MS = 560; // the current round the button
  const HOT = ["#ff3d8f", "#ff6f7d", "#ff9a5c", "#ffc873"];
  const TAU = Math.PI * 2;
  const rand = (from, to) => from + Math.random() * (to - from);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const clamp = (value) => Math.min(1, Math.max(0, value));

  function create({ row, host, target, card, rim, allowed, audio }) {
    const battery = row.querySelector(".battery");
    let canvas = null;
    let pen = null;
    let unit = 1;
    let box = null; // the battery and the button, in canvas pixels
    let live = [];
    let frame = 0;
    let last = 0;
    let humTimer = 0;
    let beats = [];
    const currents = new Map(); // element -> the current that circles it
    let turning = 0;
    let turned = 0;

    // ---- Canvas ---------------------------------------------------------------
    function measure() {
      if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.className = "battery-fx";
        canvas.setAttribute("aria-hidden", "true");
        host.append(canvas);
        pen = canvas.getContext("2d");
      }
      const area = canvas.getBoundingClientRect();
      if (!area.width || !area.height) return false;
      const scale = Math.min(root.devicePixelRatio || 1, 2);
      const [width, height] = [Math.round(area.width * scale), Math.round(area.height * scale)];
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      pen.setTransform(scale, 0, 0, scale, 0, 0);
      const place = (node) => {
        const rect = node.getBoundingClientRect();
        return { x: rect.left - area.left, y: rect.top - area.top, w: rect.width, h: rect.height, r: parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0 };
      };
      box = { area: { w: area.width, h: area.height }, shell: place(battery), button: place(target), row: place(row) };
      unit = Math.max(0.72, box.shell.w / 84);
      return true;
    }

    function add(life, draw, step = null) {
      live.push({ age: 0, life, draw, step });
      if (frame) return;
      last = performance.now();
      canvas.style.visibility = "";
      frame = requestAnimationFrame(paint);
    }

    function paint(now) {
      const dt = Math.min(48, now - last);
      last = now;
      pen.clearRect(0, 0, box.area.w, box.area.h);
      pen.globalCompositeOperation = "lighter";
      pen.lineCap = "round";
      pen.lineJoin = "round";
      live = live.filter((item) => {
        item.age += dt;
        if (item.age >= item.life) return false;
        if (item.step) item.step(dt / 1000, item);
        if (item.age >= 0) item.draw(clamp(item.age / item.life), item);
        return true;
      });
      pen.globalAlpha = 1;
      if (live.length) frame = requestAnimationFrame(paint);
      else {
        frame = 0;
        pen.clearRect(0, 0, box.area.w, box.area.h);
        canvas.style.visibility = "hidden"; // an empty sheet would still be blended every frame
      }
    }

    const at = (ms, run) => beats.push(setTimeout(run, ms));

    function clear() {
      beats.forEach(clearTimeout);
      beats = [];
      clearTimeout(humTimer);
      live = [];
    }

    // ---- Shapes ---------------------------------------------------------------
    /** A point on the edge of a rounded box, 0 to 1 clockwise from the middle of its right side. */
    function edge({ x, y, w, h, r }, part, out = 0) {
      const round = Math.min(r, w / 2, h / 2);
      const [flat, tall, bend] = [w - 2 * round, h - 2 * round, round * Math.PI / 2];
      const arc = (cx, cy, from) => (d) => {
        const angle = from + d / (round || 1);
        return [cx + Math.cos(angle) * (round + out), cy + Math.sin(angle) * (round + out)];
      };
      const parts = [
        [tall / 2, (d) => [x + w + out, y + h / 2 + d]],
        [bend, arc(x + w - round, y + h - round, 0)],
        [flat, (d) => [x + w - round - d, y + h + out]],
        [bend, arc(x + round, y + h - round, Math.PI / 2)],
        [tall, (d) => [x - out, y + h - round - d]],
        [bend, arc(x + round, y + round, Math.PI)],
        [flat, (d) => [x + round + d, y - out]],
        [bend, arc(x + w - round, y + round, -Math.PI / 2)],
        [tall / 2, (d) => [x + w + out, y + round + d]],
      ];
      let left = (((part % 1) + 1) % 1) * (2 * flat + 2 * tall + 4 * bend);
      for (const [length, point] of parts) {
        if (left <= length) return point(left);
        left -= length;
      }
      return parts[0][1](0);
    }

    function stroke(points, width, colour, alpha, ink = pen) {
      ink.beginPath();
      points.forEach(([x, y], i) => (i ? ink.lineTo(x, y) : ink.moveTo(x, y)));
      // Wide and faint, narrower, then the white-hot core: a glow without a blur filter.
      for (const [size, tint, strength] of [[7, colour, 0.12], [3.4, colour, 0.34], [1.25, "#fff4e6", 0.95]]) {
        ink.lineWidth = Math.max(0.8, width * size * unit);
        ink.strokeStyle = tint;
        ink.globalAlpha = alpha * strength;
        ink.stroke();
      }
    }

    /** Lightning from a to b: every midpoint is pushed aside, by less each time. */
    function jag(a, b, sway) {
      let points = [a, b];
      for (let push = sway; push > 1.2 * unit; push /= 2) {
        points = points.flatMap((p, i) => {
          if (!i) return [p];
          const q = points[i - 1];
          const [dx, dy] = [p[0] - q[0], p[1] - q[1]];
          const length = Math.hypot(dx, dy) || 1;
          const shift = rand(-push, push);
          return [[(p[0] + q[0]) / 2 - dy / length * shift, (p[1] + q[1]) / 2 + dx / length * shift], p];
        });
      }
      return points;
    }

    function bolt(a, b, { sway = 16, width = 1, life = 260, colour = HOT[1], forks = 0 } = {}) {
      let shape = null;
      let next = 0;
      add(life, (p, item) => {
        if (item.age >= next) { // it writhes: a new path about every 45 ms
          next = item.age + 45;
          const trunk = jag(a, b, sway * unit);
          shape = [[trunk, width]];
          for (let i = 0; i < forks; i++) {
            const from = trunk[Math.floor(rand(0.2, 0.85) * trunk.length)];
            shape.push([jag(from, [from[0] + rand(-46, 46) * unit, from[1] + rand(-26, 26) * unit], 8 * unit), width * 0.5]);
          }
        }
        const alpha = (1 - p) ** 0.7 * rand(0.72, 1);
        shape.forEach(([points, size]) => stroke(points, size, colour, alpha));
      });
    }

    function spark(x, y, angle, speed, { life = rand(320, 760), fall = 520, size = rand(0.8, 1.9), colour = pick(HOT) } = {}) {
      let [vx, vy] = [Math.cos(angle) * speed * unit, Math.sin(angle) * speed * unit];
      add(life, (p) => {
        pen.globalAlpha = (1 - p) ** 1.4;
        pen.strokeStyle = p < 0.25 ? "#fff1df" : colour;
        pen.lineWidth = size * unit * (1 - p * 0.5);
        pen.beginPath();
        pen.moveTo(x, y);
        pen.lineTo(x - vx * 0.028, y - vy * 0.028);
        pen.stroke();
      }, (dt) => {
        vx *= 1 - 2.1 * dt;
        vy += (fall * unit - vy * 1.4) * dt;
        x += vx * dt;
        y += vy * dt;
      });
    }

    function glow(x, y, radius, colour, life, strength) {
      add(life, (p) => {
        const reach = radius * unit * (0.6 + 0.4 * p);
        const light = pen.createRadialGradient(x, y, 0, x, y, reach);
        light.addColorStop(0, colour);
        light.addColorStop(1, "rgb(0 0 0 / 0)");
        pen.globalAlpha = strength * (1 - p) ** 2;
        pen.fillStyle = light;
        pen.fillRect(x - reach, y - reach, reach * 2, reach * 2);
      });
    }

    function ring(from, reach, life, colour) {
      add(life, (p) => {
        const out = reach * unit * (1 - (1 - p) ** 3);
        pen.beginPath();
        pen.roundRect(from.x - out, from.y - out, from.w + out * 2, from.h + out * 2, from.r + out);
        pen.globalAlpha = (1 - p) ** 2 * 0.85;
        pen.strokeStyle = colour;
        pen.lineWidth = (4.5 * (1 - p) + 0.6) * unit;
        pen.stroke();
      });
    }

    /** Power drawn in from around the row while the cells fill. */
    function stream(delay, centre) {
      const angle = rand(Math.PI * 0.62, Math.PI * 1.38) + (Math.random() < 0.3 ? Math.PI : 0);
      const reach = rand(70, 210) * unit;
      const from = [centre[0] + Math.cos(angle) * reach, centre[1] + Math.sin(angle) * reach * 0.55];
      const bend = rand(-34, 34) * unit;
      const colour = pick(HOT);
      const along = (p) => {
        const q = p * p;
        return [from[0] + (centre[0] - from[0]) * q, from[1] + (centre[1] - from[1]) * q + Math.sin(q * Math.PI) * bend];
      };
      add(rand(260, 380), (p) => {
        const [a, b] = [along(p), along(Math.max(0, p - 0.16))];
        pen.beginPath();
        pen.moveTo(...b);
        pen.lineTo(...a);
        pen.globalAlpha = Math.sin(Math.min(1, p * 1.15) * Math.PI) * 0.9;
        pen.strokeStyle = colour;
        pen.lineWidth = 1.7 * unit;
        pen.stroke();
      });
      live.at(-1).age = -delay;
    }

    /** The current leaves the battery, runs both ways round the button and meets itself. */
    function race() {
      const { button, shell } = box;
      const start = 0.86; // on the upper edge, under the battery
      const entry = edge(button, start);
      bolt([shell.x + shell.w * 0.45, shell.y + shell.h], entry, { sway: 9, width: 0.9, life: 240 });
      const tail = 0.13;
      [1, -1].forEach((way) => {
        add(RUN_MS, (p) => {
          const head = (1 - (1 - p) ** 1.7) * 0.5;
          const points = [];
          for (let i = 0; i <= 22; i++) {
            const back = head - tail * i / 22;
            if (back < 0) break;
            points.push(edge(button, start + way * back, i ? rand(-1.7, 1.7) * unit : 0));
          }
          if (points.length < 2) return;
          stroke(points, 0.95, way > 0 ? HOT[2] : HOT[0], p > 0.88 ? (1 - p) / 0.12 : 1);
          if (Math.random() < 0.5) spark(...points[0], rand(0, TAU), rand(30, 130), { life: rand(160, 380), size: rand(0.6, 1.2) });
        });
      });
      at(RUN_MS * 0.9, () => {
        const [x, y] = edge(button, start + 0.5);
        glow(x, y, 70, "rgb(255 120 130)", 420, 0.7);
        for (let i = 0; i < 16; i++) spark(x, y, rand(0, TAU), rand(60, 240));
        ring(button, 13, 480, HOT[1]);
      });
    }

    // ---- The current that stays -------------------------------------------------
    const LAP_MS = 3400;
    const STEPS = 18;

    function currentOn(node) {
      let current = currents.get(node);
      if (current) {
        if (!current.sheet.isConnected) node.append(current.sheet);
        return current;
      }
      const sheet = document.createElement("canvas");
      sheet.className = "current-fx";
      sheet.setAttribute("aria-hidden", "true");
      node.append(sheet);
      current = { node, sheet, pen: sheet.getContext("2d"), power: 0, wanted: 0, turn: 0, shake: [], shaken: 0, sparks: [], flares: [], wait: 0, calm: 2600 };
      currents.set(node, current);
      return current;
    }

    /** Lights the current round one element; it starts at a place on the edge and grows from there. */
    function ignite(node, from = Math.random()) {
      const current = currentOn(node);
      if (current.power <= 0) current.turn = from;
      current.wanted = 1;
      if (!turning) {
        turned = performance.now();
        turning = requestAnimationFrame(turn);
      }
    }

    function quench(node = null) {
      currents.forEach((current) => { if (!node || current.node === node) current.wanted = 0; });
    }

    /** The match button and the chosen card, and nothing else. */
    function settle() {
      currents.forEach((current) => { if (current.node !== target && current.node !== card()) current.wanted = 0; });
      ignite(target, 0.36);
      ignite(card(), 0.36);
    }

    function turn(now) {
      const dt = now - turned;
      if (dt < 30) {
        turning = requestAnimationFrame(turn);
        return;
      }
      turned = now;
      const shown = row.getClientRects().length > 0 && allowed();
      if (!shown) { // sync() lights them again
        currents.forEach((current) => {
          Object.assign(current, { power: 0, wanted: 0, sparks: [], flares: [] });
          current.pen.clearRect(0, 0, current.sheet.width, current.sheet.height);
        });
        turning = 0;
        return;
      }
      if (document.documentElement.classList.contains("has-modal-layer")) { // look again soon, draw nothing
        turning = -1;
        setTimeout(() => { turning = requestAnimationFrame(turn); }, 250);
        return;
      }
      let busy = false;
      currents.forEach((current) => { busy = circle(current, Math.min(dt, 80)) || busy; });
      turning = busy ? requestAnimationFrame(turn) : 0;
    }

    function circle(current, dt) {
      const { node, sheet, pen: ink, wanted } = current;
      const rest = current.power <= 0 && !wanted && !current.sparks.length;
      const scale = Math.min(root.devicePixelRatio || 1, 2);
      const [wide, high] = [sheet.offsetWidth, sheet.offsetHeight];
      const [width, height] = [Math.round(wide * scale), Math.round(high * scale)];
      if (sheet.width !== width || sheet.height !== height) Object.assign(sheet, { width, height });
      ink.setTransform(scale, 0, 0, scale, 0, 0);
      ink.clearRect(0, 0, wide, high);
      if (rest || !wide) return false;

      const [w, h] = [node.offsetWidth, node.offsetHeight];
      const frame = { x: (wide - w) / 2, y: (high - h) / 2, w, h, r: parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0 };
      const size = Math.max(0.72, battery.offsetWidth / 84);
      current.power = clamp(current.power + (wanted ? dt / 520 : -dt / 260));
      current.turn = (current.turn + dt / LAP_MS) % 1;
      current.shaken -= dt;
      if (current.shaken <= 0) { // the line writhes slower than it travels
        current.shaken = 60;
        current.shake = Array.from({ length: 2 * (STEPS + 1) }, () => rand(-1, 1));
      }
      const { power } = current;
      ink.globalCompositeOperation = "lighter";
      ink.lineCap = "round";
      ink.lineJoin = "round";
      // The edge itself glows a little all the way round.
      ink.beginPath();
      ink.roundRect(frame.x - size, frame.y - size, w + 2 * size, h + 2 * size, frame.r + size);
      ink.globalAlpha = power * 0.3;
      ink.strokeStyle = HOT[0];
      ink.lineWidth = 1.6 * size;
      ink.stroke();
      ink.globalAlpha = power * 0.08;
      ink.lineWidth = 7 * size;
      ink.stroke();

      if (node === target) crackle(current, frame, size, dt);
      const tail = 0.17 * power;
      (node === target ? [] : [0, 1]).forEach((side) => {
        const head = current.turn + side / 2;
        const points = [];
        for (let i = 0; i <= STEPS; i++) {
          const sway = i ? current.shake[side * (STEPS + 1) + i] * 2.3 * size : 0;
          points.push(edge(frame, head - tail * i / STEPS, 1.5 * size + sway));
        }
        // Bright at the head, gone at the end of the tail.
        for (let i = 0; i < STEPS; i += 3) {
          const fade = 1 - i / STEPS;
          stroke(points.slice(i, i + 4), 0.6 + 0.55 * fade, side ? HOT[0] : HOT[2], power * fade ** 1.3, ink);
        }
        if (Math.random() < dt / 260 * power) {
          const angle = rand(0, TAU);
          const speed = rand(25, 90) * size;
          current.sparks.push({ x: points[0][0], y: points[0][1], vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, age: 0, life: rand(180, 420), colour: pick(HOT) });
        }
      });
      current.sparks = current.sparks.filter((bit) => {
        bit.age += dt;
        if (bit.age >= bit.life) return false;
        bit.x += bit.vx * dt / 1000;
        bit.y += bit.vy * dt / 1000;
        ink.globalAlpha = 1 - bit.age / bit.life;
        ink.strokeStyle = bit.colour;
        ink.lineWidth = 1.2 * size;
        ink.beginPath();
        ink.moveTo(bit.x, bit.y);
        ink.lineTo(bit.x - bit.vx * 0.04, bit.y - bit.vy * 0.04);
        ink.stroke();
        return true;
      });
      ink.globalAlpha = 1;
      return true;
    }

    /** A short arc from one place on the edge to another close by. */
    function leap(frame, size) {
      const from = Math.random();
      const span = rand(0.025, 0.075) * pick([1, -1]);
      const rise = rand(4, 13) * size;
      return { age: 0, life: rand(110, 260), colour: pick(HOT), width: rand(0.75, 1.2), shape: () => {
        const top = edge(frame, from + span / 2, rise * rand(0.7, 1.2));
        return [[...jag(edge(frame, from, 1), top, 4 * size), ...jag(top, edge(frame, from + span, 1), 4 * size).slice(1)]];
      } };
    }

    /** A long stretch of the edge comes on and fails again, like a bad neon tube. */
    function stutter(frame, size) {
      const from = Math.random();
      const span = rand(0.22, 0.46);
      return { age: 0, life: rand(260, 420), colour: pick(HOT), width: 1.15, broken: true, glow: true, shape: () => [
        Array.from({ length: 35 }, (_unused, i) => edge(frame, from + span * i / 34, (1.2 + (i % 34 ? rand(-2.6, 2.6) : 0)) * size)),
        ...Array.from({ length: 3 }, () => {
          const root = from + span * rand(0.1, 0.9);
          return jag(edge(frame, root, 1), edge(frame, root + rand(-0.02, 0.02), rand(7, 17) * size), 4 * size);
        }),
      ] };
    }

    /** Lightning across the face, left or right of the words. */
    function slash(frame, size) {
      const x = frame.x + frame.w * (0.5 + pick([-1, 1]) * rand(0.24, 0.42));
      const lean = frame.w * rand(-0.07, 0.07);
      const [top, bottom] = [[x - lean, frame.y], [x + lean, frame.y + frame.h]];
      const reach = rand(18, 34) * pick([-1, 1]) * size;
      return { age: 0, life: rand(200, 340), colour: pick(HOT), width: 1.35, broken: true, shape: () => {
        const trunk = jag(top, bottom, 12 * size);
        const fork = trunk[Math.floor(trunk.length * rand(0.3, 0.7))];
        return [trunk, jag(fork, [fork[0] + reach, fork[1] + rand(-10, 10) * size], 6 * size)];
      } };
    }

    /**
     * The match button is not circled but charged: small arcs leap off its edge, never twice in
     * the same place, and every few seconds something bigger happens.
     */
    function crackle(current, frame, size, dt) {
      const ink = current.pen;
      if (current.wanted) {
        current.wait -= dt;
        current.calm -= dt;
        if (current.wait <= 0) {
          current.wait = rand(70, 330);
          for (let i = Math.random() < 0.35 ? 2 : 1; i > 0; i--) current.flares.push(leap(frame, size));
        }
        if (current.calm <= 0) {
          current.calm = rand(3200, 7000);
          current.flares.push(Math.random() < 0.5 ? stutter(frame, size) : slash(frame, size));
        }
      }
      current.flares = current.flares.filter((flare) => {
        flare.age += dt;
        if (flare.age >= flare.life) return false;
        const p = flare.age / flare.life;
        if (flare.broken && Math.random() < 0.28) return true; // dark for a frame
        const alpha = current.power * (1 - p) ** 0.6 * rand(0.6, 1);
        if (flare.glow) {
          ink.beginPath();
          ink.roundRect(frame.x - size, frame.y - size, frame.w + 2 * size, frame.h + 2 * size, frame.r + size);
          ink.strokeStyle = HOT[0];
          ink.globalAlpha = alpha * 0.4;
          ink.lineWidth = 5 * size;
          ink.stroke();
        }
        flare.shape().forEach((points, i) => stroke(points, flare.width * (i ? 0.6 : 1), flare.colour, alpha * (i ? 0.7 : 1), ink));
        return true;
      });
    }

    /** Where lightning strikes a card: its lower edge, or its side when it stands beside the buttons. */
    function strike(node) {
      const area = canvas.getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      if (rect.right - area.left < box.row.x) return [rect.right - area.left - 3, rect.top - area.top + rect.height * 0.62];
      return [rect.left - area.left + rect.width / 2, rect.bottom - area.top - rect.height * 0.03];
    }

    // ---- Sound ----------------------------------------------------------------
    /** Charging climbs in five steps and cracks open; draining slides down. */
    function sound(on) {
      const { context, volume } = audio() || {};
      if (!context || !(volume > 0)) return;
      const now = context.currentTime + 0.01;
      const loud = volume / 100;
      const out = context.createGain();
      out.gain.value = loud;
      out.connect(context.destination);
      const tone = (type, from, to, start, length, level) => {
        const [voice, gain] = [context.createOscillator(), context.createGain()];
        voice.type = type;
        voice.frequency.setValueAtTime(from, start);
        voice.frequency.exponentialRampToValueAtTime(to, start + length);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(level, start + Math.min(0.02, length / 3));
        gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
        voice.connect(gain).connect(out);
        voice.start(start);
        voice.stop(start + length + 0.02);
      };
      if (!on) {
        tone("triangle", 520, 70, now, 0.3, 0.06);
        return;
      }
      const full = now + FILL_MS / 1000;
      for (let i = 0; i < CELLS; i++) tone("triangle", 260 * 1.19 ** i, 300 * 1.19 ** i, now + i * 0.08, 0.09, 0.045);
      tone("sine", 60, 210, now, FILL_MS / 1000, 0.05);
      tone("sine", 150, 44, full, 0.42, 0.13);
      // The crack: a burst of noise, chopped so that it crackles.
      const noise = context.createBuffer(1, Math.round(context.sampleRate * 0.5), context.sampleRate);
      const data = noise.getChannelData(0);
      let gate = 1;
      for (let i = 0; i < data.length; i++) {
        if (i % 260 === 0) gate = Math.random() < 0.55 ? 1 : 0.12;
        data[i] = (Math.random() * 2 - 1) * gate * Math.exp(-i / data.length * 5.5);
      }
      const [source, filter, gain] = [context.createBufferSource(), context.createBiquadFilter(), context.createGain()];
      source.buffer = noise;
      filter.type = "bandpass";
      filter.frequency.value = 3200;
      filter.Q.value = 0.6;
      gain.gain.value = 0.1;
      source.connect(filter).connect(gain).connect(out);
      source.start(full);
    }

    // ---- The three states -------------------------------------------------------
    function flash(node, name) {
      if (!node) return;
      node.classList.remove(name);
      void node.getBoundingClientRect(); // restart the animation
      node.classList.add(name);
    }

    function charge() {
      flash(battery, "is-surging");
      const { shell } = box;
      const centre = [shell.x + shell.w / 2, shell.y + shell.h / 2];
      for (let i = 0; i < 46; i++) stream(rand(0, FILL_MS - 180), centre);
      for (let i = 0; i < CELLS; i++) at(40 + i * 80, () => {
        const x = shell.x + shell.w * (i + 0.6) / CELLS;
        for (let k = 0; k < 3; k++) spark(x, shell.y + 2, rand(-2.4, -0.7), rand(50, 130), { life: rand(160, 320), size: 0.9 });
      });
      at(FILL_MS, () => {
        flash(rim, "is-surging");
        glow(...centre, 170, "rgb(255 96 140)", 620, 0.75);
        glow(...centre, 64, "rgb(255 236 214)", 260, 0.95);
        ring(shell, 46, 520, HOT[3]);
        ring(shell, 92, 760, HOT[0]);
        for (let i = 0; i < 44; i++) {
          const angle = rand(0, TAU);
          spark(centre[0] + Math.cos(angle) * shell.w * 0.5, centre[1] + Math.sin(angle) * shell.h * 0.5, angle, rand(90, 420));
        }
        // Along the row to its far end, over the words that name the mode.
        bolt([shell.x, centre[1]], [box.row.x + 4 * unit, centre[1] + rand(-8, 8) * unit], { sway: 24, width: 1.15, life: 380, forks: 4, colour: HOT[0] });
        for (let i = 0; i < 3; i++) at(i * 70, () => arc(1.1, 26));
        race();
        // Up to the chosen card, which then keeps its own current.
        const hit = strike(card());
        bolt([shell.x + shell.w * 0.3, shell.y], hit, { sway: 26, width: 1.2, life: 340, forks: 3, colour: HOT[1] });
        glow(...hit, 60, "rgb(255 110 140)", 380, 0.7);
        for (let i = 0; i < 12; i++) spark(...hit, rand(0, TAU), rand(60, 220));
        ignite(card(), 0.36);
      });
      at(FILL_MS + RUN_MS * 0.9, () => ignite(target, 0.36));
      at(FILL_MS + 900, hum);
    }

    /** A small arc from one place on the shell to another. */
    function arc(width = 0.7, reach = 15) {
      const from = Math.random();
      const a = edge(box.shell, from, 1);
      const b = edge(box.shell, from + rand(0.1, 0.24), 1);
      const top = edge(box.shell, from + 0.08, rand(0.4, 1) * reach * unit);
      bolt(a, top, { sway: 5, width, life: 210, colour: pick(HOT) });
      bolt(top, b, { sway: 5, width, life: 210, colour: pick(HOT) });
      spark(...top, rand(0, TAU), rand(30, 110), { life: 300, size: 0.9 });
    }

    function hum() {
      clearTimeout(humTimer);
      humTimer = setTimeout(() => {
        if (row.getAttribute("aria-checked") !== "true" || !allowed() || !row.getClientRects().length) return; // sync() starts it again
        if (!document.hidden && !document.documentElement.classList.contains("has-modal-layer") && measure()) {
          arc();
          if (Math.random() < 0.4) at(90, () => arc());
        }
        hum();
      }, rand(1500, 3400));
    }

    function drain() {
      battery.classList.remove("is-surging");
      rim?.classList.remove("is-surging");
      const { shell } = box;
      for (let i = 0; i < CELLS; i++) at(i * 45, () => {
        const x = shell.x + shell.w * (CELLS - i - 0.4) / CELLS;
        for (let k = 0; k < 4; k++) spark(x, shell.y + shell.h, rand(0.9, 2.2), rand(20, 90), { life: rand(260, 520), colour: k % 2 ? "#b9b2ff" : HOT[0], size: 1 });
      });
    }

    return {
      /** Another mode was chosen: the current jumps across to its card. */
      jump(from) {
        if (row.getAttribute("aria-checked") !== "true" || !allowed() || from === card() || !measure()) return;
        const [a, b] = [strike(from), strike(card())];
        bolt(a, b, { sway: 20, width: 1.1, life: 300, forks: 3, colour: HOT[0] });
        for (let i = 0; i < 14; i++) spark(...b, rand(0, TAU), rand(50, 200));
      },
      /** The player has just pressed the switch. */
      play(on) {
        clear();
        quench();
        sound(on);
        if (!allowed() || !measure()) return;
        if (on) charge();
        else drain();
      },
      /** The lobby is shown again, or the quality has changed: no show, only the present state. */
      sync() {
        if (row.getAttribute("aria-checked") !== "true" || !allowed()) {
          clear();
          quench();
          return;
        }
        hum();
        settle();
      },
    };
  }

  root.OverlimitBattery = Object.freeze({ create });
})(globalThis);
