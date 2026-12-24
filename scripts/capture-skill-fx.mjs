// Films the review gallery frame by frame. The page's clock only moves when a frame is
// taken, so a slow machine without a GPU gives the same pictures as a fast one.
//
//   node scripts/capture-skill-fx.mjs [--only=STEAL,LOAN] [--side=opponent] [--phone] [--low]
//        [--locale=en-US] [--size=1280x720] [--cells=8] [--cell=460] [--film] [--fps=30] [--out=artifacts/skill-fx]
//
// Every effect gets a contact sheet, overview.jpg shows the strongest moment of each, and
// an effect that draws nothing fails the run.
// --film adds one numbered video with the effects' own sound; it needs ffmpeg on the PATH.
// Start the server first, or point BASE_URL at a running one.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import runtime from "./playwright-runtime.js";

const option = (name, fallback) => (process.argv.find((arg) => arg.startsWith(`--${name}=`)) || `--${name}=${fallback}`).slice(name.length + 3);
const flag = (name) => process.argv.includes(`--${name}`);
const BASE = process.env.BASE_URL || "http://127.0.0.1:3002";
const phone = flag("phone"), film = flag("film"), side = option("side", "self"), out = path.resolve(option("out", "artifacts/skill-fx"));
const [width, height] = option("size", phone ? "390x844" : "1280x720").split("x").map(Number);
const only = option("only", "").split(",").filter(Boolean), fps = film ? Number(option("fps", 30)) : 12, cells = Number(option("cells", 8)), cell = Number(option("cell", phone ? 210 : 460));
const SAMPLE_RATE = 48000;
fs.mkdirSync(out, { recursive: true });

/* Runs in the page before its own scripts. Off, it changes nothing. On, timers, frames
 * and CSS animations only advance when __tick(ms) is called. */
function virtualClock() {
  const real = {
    now: performance.now.bind(performance), date: Date.now.bind(Date), raf: requestAnimationFrame.bind(window), cancel: cancelAnimationFrame.bind(window),
    timeout: setTimeout.bind(window), clear: clearTimeout.bind(window), interval: setInterval.bind(window),
  };
  const clock = { on: false, t: 0, base: 0, date: 0, serial: 1e9, timers: new Map(), frames: new Map(), animations: new Map() };
  const own = (id) => id >= 1e9;
  const add = (fn, ms, every, args) => { const id = (clock.serial += 1), wait = Math.max(every ? 4 : 0, Number(ms) || 0); clock.timers.set(id, { at: clock.t + wait, every: every ? wait : 0, run: () => fn(...args) }); return id; };
  performance.now = () => (clock.on ? clock.base + clock.t : real.now());
  Date.now = () => (clock.on ? Math.round(clock.date + clock.t) : real.date());
  window.requestAnimationFrame = (fn) => { if (!clock.on) return real.raf(fn); const id = (clock.serial += 1); clock.frames.set(id, fn); return id; };
  window.cancelAnimationFrame = (id) => { if (own(id)) clock.frames.delete(id); else real.cancel(id); };
  window.setTimeout = (fn, ms, ...args) => (clock.on ? add(fn, ms, false, args) : real.timeout(fn, ms, ...args));
  window.setInterval = (fn, ms, ...args) => (clock.on ? add(fn, ms, true, args) : real.interval(fn, ms, ...args));
  window.clearTimeout = window.clearInterval = (id) => { if (own(id)) clock.timers.delete(id); else real.clear(id); };
  const animate = () => document.getAnimations().forEach((animation) => {
    if (!clock.animations.has(animation)) { clock.animations.set(animation, clock.t); try { animation.pause(); } catch (_error) { /* gone */ } }
    const end = animation.effect?.getComputedTiming?.().endTime ?? Infinity, at = (clock.t - clock.animations.get(animation)) * (animation.playbackRate || 1);
    try { if (at >= end && end !== Infinity) animation.finish(); else animation.currentTime = at; } catch (_error) { /* endless ones refuse a seek */ }
  });
  window.__startClock = () => { clock.base = performance.now(); clock.date = Date.now(); clock.on = true; };
  window.__tick = (ms) => {
    const goal = clock.t + ms;
    for (;;) {
      const due = [...clock.timers].filter(([, timer]) => timer.at <= goal).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due; clock.t = Math.max(clock.t, timer.at);
      if (timer.every) timer.at = clock.t + timer.every; else clock.timers.delete(id);
      timer.run();
    }
    clock.t = goal;
    const frames = [...clock.frames.values()]; clock.frames.clear(); frames.forEach((fn) => fn(clock.base + clock.t));
    animate();
    return clock.t;
  };
  window.__clockTime = () => clock.t;
}

// Runs in the page once it is ready: no panel, a number in the corner, sounds noted down.
function prepareStage(label) {
  /* global OverlimitSkillFxGallery, OverlimitSkillFxAudio, getSkillFxStage, playSkillFxSound */
  document.getElementById("skill-fx-gallery").style.display = "none";
  getSkillFxStage().adapt = () => {};
  if (label) {
    const node = document.createElement("div"); node.id = "fx-film-label";
    node.style.cssText = "position:fixed;left:14px;bottom:12px;z-index:9999;padding:5px 14px 6px;border-radius:6px;background:rgb(5 6 12/.82);color:#fff;font:600 17px/1.3 'Noto Sans SC',sans-serif;letter-spacing:.02em";
    document.body.append(node);
  }
  window.__sounds = [];
  window.playSkillFxSound = (kind, job = null) => {
    const source = kind === "blood-upgrade" ? kind : job || kind;
    window.__sounds.push({ at: window.__clockTime(), source, stops: () => (job?.run?.fx?.stops || []).slice(), rate: job?.run?.rate || 1 });
    return { score: OverlimitSkillFxAudio.scoreFor(source), endsAt: Infinity, stop() {}, retime() { return this; } };
  };
  window.__playEntry = (id, branch, seat) => { window.__sounds.length = 0; window.__done = false; const from = window.__clockTime(); OverlimitSkillFxGallery.play(id, branch, seat).then(() => { window.__done = true; }); return from; };
  // Each cue again, offline, as interleaved 16-bit samples.
  window.__renderSounds = async (rate) => {
    const list = [];
    for (const cue of window.__sounds) {
      const buffer = await OverlimitSkillFxAudio.render(cue.source, { seconds: 6.5, sampleRate: rate, stops: cue.stops(), rate: cue.rate, volume: 85 });
      const [left, right] = [buffer.getChannelData(0), buffer.getChannelData(1)], pcm = new Int16Array(left.length * 2);
      for (let i = 0; i < left.length; i += 1) { pcm[i * 2] = Math.max(-1, Math.min(1, left[i])) * 32767; pcm[i * 2 + 1] = Math.max(-1, Math.min(1, right[i])) * 32767; }
      const bytes = new Uint8Array(pcm.buffer); let text = ""; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      list.push({ at: cue.at, data: btoa(text) });
    }
    return list;
  };
}

// Lays frames out on one picture, and finds the one that differs most from the first.
async function contactSheet(page, frames, file) {
  const strongest = await page.evaluate(async ({ frames, cell }) => {
    document.body.style.cssText = "margin:0;background:#07080c;width:max-content";
    document.body.innerHTML = `<div style="display:grid;gap:6px;padding:6px;grid-template-columns:repeat(${Math.min(frames.length, cell < 300 ? 8 : 4)},${cell}px)">${frames.slice(1).map(({ ms, data }) => `<figure style="margin:0;position:relative"><img style="width:100%;display:block" src="data:image/jpeg;base64,${data}"><figcaption style="position:absolute;left:6px;top:4px;font:600 13px sans-serif;color:#fff;text-shadow:0 0 4px #000">${ms} ms</figcaption></figure>`).join("")}</div>`;
    const read = async (data) => { const image = new Image(); image.src = "data:image/jpeg;base64," + data; await image.decode(); const canvas = document.createElement("canvas"), c = canvas.getContext("2d", { willReadFrequently: true }); canvas.width = 160; canvas.height = Math.round(160 * image.height / image.width); c.drawImage(image, 0, 0, canvas.width, canvas.height); return c.getImageData(0, 0, canvas.width, canvas.height).data; };
    const still = await read(frames[0].data); let most = 0, best = frames[1].data;
    for (const frame of frames.slice(1)) { const data = await read(frame.data); let changed = 0; for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - still[i]) + Math.abs(data[i + 1] - still[i + 1]) + Math.abs(data[i + 2] - still[i + 2]) > 60) changed += 1; const share = changed / (data.length / 4); if (share > most) { most = share; best = frame.data; } }
    await Promise.all([...document.images].map((image) => image.decode()));
    return { most, best };
  }, { frames, cell });
  await page.locator("body > div").screenshot({ path: file, type: "jpeg", quality: 86 });
  return strongest;
}

function startEncoder(file) {
  const encoder = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-maxrate", "3500k", "-bufsize", "7000k", "-pix_fmt", "yuv420p", file], { stdio: ["pipe", "inherit", "inherit"] });
  return { write: (data) => new Promise((resolve) => { if (encoder.stdin.write(data)) resolve(); else encoder.stdin.once("drain", resolve); }), end: () => new Promise((resolve) => { encoder.on("close", resolve); encoder.stdin.end(); }) };
}

function writeWave(file, mix) {
  const data = Buffer.alloc(mix.length * 2), head = Buffer.alloc(44);
  mix.forEach((value, i) => data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(value))), i * 2));
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22);
  head.writeUInt32LE(SAMPLE_RATE, 24); head.writeUInt32LE(SAMPLE_RATE * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([head, data]));
}

const browser = await chromium.launch(runtime.chromiumLaunchOptions({ headless: true }));
const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone });
await context.addInitScript(virtualClock);
await context.addInitScript(({ locale, quality }) => {
  window.__OVERLIMIT_FX_SOFTWARE__ = true;
  localStorage.setItem("overlimit_quickstart_v1", "seen");
  localStorage.setItem("abyss_ui_settings_v2", JSON.stringify({ language: locale, languageChosen: true, animation: quality, sfx: 60, music: 0 }));
}, { locale: option("locale", "zh-CN"), quality: flag("low") ? "low" : "high" });
const page = await context.newPage(), sheetPage = await (await browser.newContext({ viewport: { width: Math.max(2700, cell * 4 + 60), height: 1100 } })).newPage(), failures = [];
page.on("pageerror", (error) => failures.push(error.message));
await page.goto(`${BASE}/?skillfx=gallery`, { waitUntil: "networkidle" });
await page.waitForFunction(() => window.OverlimitSkillFxGallery && !document.getElementById("skill-fx-gallery").classList.contains("hidden"));
await page.waitForTimeout(600);
const entries = await page.evaluate(() => window.OverlimitSkillFxGallery.entries());
const names = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#skill-fx-gallery-list button")].map((button) => [button.dataset.entry, button.textContent])));
const branchNames = await page.evaluate((list) => Object.fromEntries(list.map((name) => [name, window.OverlimitI18n.t("modal.galleryBranch." + name)])), [...new Set(Object.values(entries).flat().map((branch) => branch.name))]);
await page.evaluate(prepareStage, film);
await page.evaluate(() => window.__startClock());

const camera = await context.newCDPSession(page);
const shoot = async () => (await camera.send("Page.captureScreenshot", { format: "jpeg", quality: 90, optimizeForSpeed: true })).data;
const tick = (ms) => page.evaluate((ms) => [window.__tick(ms), window.__done], ms);
const encoder = film ? startEncoder(path.join(out, "picture.mp4")) : null, cues = [], report = [], highlights = [];
let filmed = 0, number = 0;

for (const [id, branches] of Object.entries(entries)) {
  number += 1;
  if (only.length && !only.includes(id)) continue;
  for (const [index, branch] of branches.entries()) {
    if (branch.own && side === "opponent") continue;
    const label = `${String(number).padStart(2, "0")}  ${names[id]}${branches.length > 1 ? " · " + branchNames[branch.name] : ""}`;
    if (film) await page.evaluate((text) => { document.getElementById("fx-film-label").textContent = text; }, label);
    const from = await page.evaluate(([id, index, side]) => window.__playEntry(id, index, side), [id, index, side]);
    // The table is dealt first; the camera starts just before the cast.
    for (let ms = 0; ms < 340; ms += 34) await tick(34);
    const frames = [], startedAt = filmed, begin = from + 340;
    for (let done = false; !done && frames.length < fps * 14;) {
      const [now, finished] = await tick(1000 / fps), data = await shoot();
      frames.push({ ms: Math.round(now - begin), data }); done = finished;
      if (encoder) await encoder.write(Buffer.from(data, "base64"));
      filmed += 1;
    }
    if (film) (await page.evaluate((rate) => window.__renderSounds(rate), SAMPLE_RATE)).forEach((cue) => cues.push({ at: startedAt / fps + (cue.at - begin) / 1000, data: Buffer.from(cue.data, "base64") }));
    const shown = frames.slice(2, -3), picked = [frames[0], ...Array.from({ length: cells }, (_, i) => shown[Math.round((i + 0.5) * shown.length / cells)] || shown[shown.length - 1])];
    const strongest = await contactSheet(sheetPage, picked, path.join(out, `${String(number).padStart(2, "0")}-${id}-${branch.name}${side === "opponent" ? "-opponent" : ""}${phone ? "-phone" : ""}.jpg`));
    if (strongest.most < 0.012) failures.push(`${id}/${branch.name}: nothing visible happened`);
    highlights.push({ label, data: strongest.best });
    report.push({ id, branch: branch.name, seconds: Number((frames.length / fps).toFixed(2)), changed: Number(strongest.most.toFixed(3)) });
    console.log(`${label}  ${(frames.length / fps).toFixed(1)}s  ${(strongest.most * 100).toFixed(0)}%`);
  }
}

if (film && filmed) {
  await encoder.end();
  const mix = new Float32Array(Math.ceil(filmed / fps * SAMPLE_RATE) * 2);
  cues.forEach(({ at, data }) => { const offset = Math.max(0, Math.round(at * SAMPLE_RATE)) * 2, samples = new Int16Array(data.buffer, data.byteOffset, data.length / 2); for (let i = 0; i < samples.length && offset + i < mix.length; i += 1) mix[offset + i] += samples[i]; });
  writeWave(path.join(out, "sound.wav"), mix);
  spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(out, "picture.mp4"), "-i", path.join(out, "sound.wav"), "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", path.join(out, "skill-fx.mp4")], { stdio: "inherit" });
  ["picture.mp4", "sound.wav"].forEach((name) => fs.rmSync(path.join(out, name)));
}
if (highlights.length) {
  await sheetPage.evaluate(async ({ highlights, cell, columns }) => {
    document.body.innerHTML = `<div style="display:grid;gap:10px;padding:10px;grid-template-columns:repeat(${columns},${cell}px)">${highlights.map(({ label, data }) => `<figure style="margin:0"><img style="width:100%;display:block" src="data:image/jpeg;base64,${data}"><figcaption style="padding:4px 2px;font:600 15px 'Noto Sans SC',sans-serif;color:#fff">${label}</figcaption></figure>`).join("")}</div>`;
    await Promise.all([...document.images].map((image) => image.decode()));
  }, { highlights, cell: phone ? 210 : 420, columns: Math.min(highlights.length, phone ? 10 : 6) });
  await sheetPage.locator("body > div").screenshot({ path: path.join(out, "overview.jpg"), type: "jpeg", quality: 86 });
}
await browser.close();
fs.writeFileSync(path.join(out, "report.json"), JSON.stringify({ ok: failures.length === 0, side, width, height, report, failures }, null, 2));
if (failures.length) { console.error(failures.join("\n")); process.exitCode = 1; }
