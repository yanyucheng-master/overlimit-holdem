/* Playing-card artwork, drawn from outlines so that a card on the page and the same
 * card inside a skill effect are identical at every size.
 *
 * client.js puts `faceUrl` / `backUrl` on the .card elements; skill-fx-engine.js paints
 * the same shapes with `paintFace` / `paintBack` into its textures. Change a shape here
 * and both follow. Ranks are outlines of Saira Semi Condensed Bold (SIL OFL 1.1). */
(function initCardArt(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.OverlimitCardArt = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildCardArt() {
  "use strict";

  const WIDTH = 100, HEIGHT = 140, RADIUS = 9;
  const PAPER = "#f7f6fc", INK = "#17162b", RED = "#d92b4b";

  // [advance width, outline], cap height 100, baseline at y = 100.
  const RANKS = Object.freeze({
    "A": [85.0, "M62.1 100 57 79.9H27.5L22.7 100H0L26.7 0H58.4L85 100ZM42.6 20.3H41.7L32 61.3H52.5Z"],
    "2": [64.2, "M21.9 81.4H64.2V100H0V86.6Q0 73.4 0.8 67.1Q1.6 60.8 4.4 56.7Q7.3 52.6 14 49.6L28.8 42.6L33.1 40.6Q36.9 38.8 38.6 37.5Q40.3 36.2 40.9 34.1Q41.6 32 41.6 28.1Q41.6 23 40.3 20.8Q39 18.6 35.9 18Q32.8 17.3 26 17.3Q17 17.3 1.6 19V1.7Q7.7 0.6 16.4 -0.3Q25 -1.2 32.3 -1.2Q42.4 -1.2 49.2 0.7Q56 2.6 60.1 8.6Q64.2 14.7 64.2 26.6Q64.2 39.5 60.7 45.7Q57.1 51.9 49.6 55.2L28.2 64.8Q26.2 65.7 25 66.4Q23.8 67.2 23.3 68.3Q22.4 69.8 22.2 72Q21.9 74.3 21.9 78.8Z"],
    "3": [64.1, "M0 98.3V81.2Q14.5 82.7 25.3 82.7Q32.1 82.7 35.3 82Q38.5 81.4 40 79Q41.4 76.6 41.4 71.1Q41.4 65.7 40.3 63.1Q39.2 60.5 36.7 59.5Q34.2 58.6 29.2 58.6H14V40.4H29.2Q33.7 40.4 36 39.6Q38.4 38.8 39.5 36.3Q40.6 33.9 40.6 28.8Q40.6 23.4 39.2 21Q37.9 18.6 34.7 18Q31.5 17.3 24.3 17.3Q13.2 17.3 0.4 18.9V1.7Q6.2 0.4 14.2 -0.4Q22.2 -1.2 28.8 -1.2Q41.6 -1.2 49.1 1.6Q56.5 4.4 59.9 10Q63.2 15.7 63.2 25Q63.2 35.6 59.5 41.2Q55.8 46.8 48 48.7V49.3Q56.2 51.3 60.2 56.5Q64.1 61.8 64.1 73.4Q64.1 83 61 89Q58 94.9 50.2 98Q42.4 101.2 28.6 101.2Q22.4 101.2 14.2 100.3Q6.1 99.4 0 98.3Z"],
    "4": [74.3, "M41.3 100V79.9H0V63.7L27.6 0H51.7L23.3 61.6H41.7L48 36.6H63.7V61.6H74.3V79.9H63.7V100Z"],
    "5": [64.0, "M24.6 82.7Q32 82.7 35.4 81.7Q38.8 80.7 40 77.9Q41.3 75.1 41.3 69Q41.3 62.8 39.9 60Q38.5 57.1 35.1 56.2Q31.7 55.4 24.1 55.4Q12.5 55.4 0.9 56.8V0H58V18.6H21.1V38.1Q27.6 37.1 36 37.1Q47.1 37.1 53.2 40.6Q59.3 44 61.6 50.5Q64 57 64 67.2Q64 79.8 61 87Q58.1 94.2 50.5 97.7Q42.9 101.2 28.6 101.2Q22.2 101.2 14.2 100.4Q6.1 99.6 0 98.4V81.2Q13.8 82.7 24.6 82.7Z"],
    "6": [70.2, "M3.2 84Q0 75 0 50.3Q0 27.5 3.6 17Q7.1 7 15 2.9Q22.8 -1.2 38.1 -1.2Q43.5 -1.2 51.2 -0.3Q59 0.6 65.6 1.9V19Q50.6 17.3 42.3 17.3Q33.1 17.3 29.1 19.2Q25.1 21.1 23.9 26.4Q22.7 31.7 22.7 44H23.7Q25.6 41.3 30 39.2Q34.4 37.1 42.9 37.1Q52.8 37.1 58.5 39.3Q64.2 41.6 67.2 47.9Q70.2 54.2 70.2 66.6Q70.2 80.1 67.4 87.4Q64.7 94.6 57.5 97.9Q50.3 101.2 36.3 101.2Q26.2 101.2 19.9 99.9Q13.7 98.5 9.6 94.9Q5.5 91.3 3.2 84ZM48.4 69.3Q48.4 62.6 47.4 59.8Q46.4 57 43.9 56.2Q41.4 55.4 35.5 55.4Q29.7 55.4 27.1 56.4Q24.6 57.4 23.8 59.8Q23 62.2 23 67.6Q23 74.9 24.1 78.1Q25.1 81.2 27.6 82.1Q30.1 83 35.5 83Q41.3 83 43.8 82.2Q46.4 81.4 47.4 78.6Q48.4 75.9 48.4 69.3Z"],
    "7": [64.5, "M8.1 100 40.7 18.6H0V0H64.5V16.7L32.7 100Z"],
    "8": [72.1, "M0 73.4Q0 61.6 3.9 56.5Q7.7 51.5 16.1 49.3V48.7Q8.3 46.8 4.6 41.3Q0.9 35.8 0.9 25Q0.9 15.6 4.2 9.9Q7.6 4.2 15.3 1.5Q23 -1.2 36 -1.2Q49.1 -1.2 56.8 1.5Q64.5 4.2 67.9 9.9Q71.2 15.6 71.2 25Q71.2 35.8 67.5 41.3Q63.8 46.8 56 48.7V49.3Q61.6 50.7 65.1 53.2Q68.6 55.7 70.3 60.5Q72.1 65.3 72.1 73.4Q72.1 83.1 69 89.1Q65.8 95.1 58 98.1Q50.1 101.2 36 101.2Q21.9 101.2 14.1 98.1Q6.2 95.1 3.1 89.1Q0 83.1 0 73.4ZM48.7 28.9Q48.7 23.3 47.8 20.8Q46.9 18.3 44.4 17.5Q41.9 16.7 36 16.7Q30.2 16.7 27.7 17.5Q25.1 18.3 24.3 20.8Q23.4 23.3 23.4 28.9Q23.4 34.4 24.3 37Q25.3 39.5 27.8 40.3Q30.4 41.1 36 41.1Q41.7 41.1 44.3 40.3Q46.8 39.5 47.7 37Q48.7 34.4 48.7 28.9ZM49.4 70.8Q49.4 64.8 48.3 62.2Q47.2 59.6 44.5 58.7Q41.9 57.8 36 57.8Q30.2 57.8 27.5 58.7Q24.9 59.6 23.8 62.2Q22.7 64.8 22.7 70.8Q22.7 76.5 23.8 79.1Q24.9 81.7 27.5 82.5Q30.2 83.3 36 83.3Q41.9 83.3 44.5 82.5Q47.2 81.7 48.3 79.1Q49.4 76.5 49.4 70.8Z"],
    "9": [70.2, "M4.7 98.1V81Q19.6 82.7 27.9 82.7Q37.1 82.7 41.1 80.8Q45.1 78.9 46.3 73.6Q47.5 68.3 47.5 56H46.7Q41.6 62.9 27.3 62.9Q17.4 62.9 11.7 60.7Q6 58.4 3 52.1Q0 45.8 0 33.4Q0 19.9 2.8 12.6Q5.5 5.4 12.7 2.1Q19.9 -1.2 33.9 -1.2Q44.5 -1.2 50.9 0.1Q57.3 1.5 61.2 5Q65.1 8.6 67.2 15.7Q68.9 21.4 69.5 29.5Q70.2 37.6 70.2 49.7Q70.2 62.4 69.2 71Q68.2 79.7 65.7 85.2Q61.9 93.9 54.1 97.5Q46.4 101.2 32.1 101.2Q26.5 101.2 18.8 100.3Q11 99.4 4.7 98.1ZM47.2 32.4Q47.2 25.1 46.1 21.9Q45.1 18.8 42.6 17.9Q40.1 17 34.7 17Q28.9 17 26.4 17.8Q23.8 18.6 22.8 21.4Q21.8 24.1 21.8 30.7Q21.8 37.4 22.8 40.2Q23.8 43 26.3 43.8Q28.8 44.6 34.7 44.6Q40.6 44.6 43.1 43.6Q45.6 42.6 46.4 40.2Q47.2 37.8 47.2 32.4Z"],
    "J": [40.1, "M17.4 63.1V0H40.1V55.4Q40.1 78.6 38 86.9Q35.9 95.2 28.4 97.5Q20.9 99.9 0 100V82.6Q9.2 82.4 12.4 81.4Q15.7 80.4 16.6 76.7Q17.4 73.1 17.4 63.1Z"],
    "Q": [79.7, "M45.8 100.7Q41.9 101.2 37.2 101.2Q19.2 101.2 11.5 96.8Q3.8 92.4 1.9 82.6Q0 72.8 0 50Q0 27.2 1.9 17.4Q3.8 7.6 11.5 3.2Q19.2 -1.2 37.2 -1.2Q55.2 -1.2 62.9 3.2Q70.6 7.6 72.6 17.4Q74.6 27.2 74.6 50Q74.6 70.2 72.9 79.9Q71.2 89.7 65.4 94.5L79.7 116V116.7H55.7ZM51.9 50Q51.9 32.6 51.1 26.5Q50.3 20.5 47.7 18.9Q45.1 17.3 37.2 17.3Q29.5 17.3 26.8 18.9Q24.1 20.5 23.4 26.5Q22.7 32.6 22.7 50Q22.7 67.4 23.4 73.5Q24.1 79.5 26.8 81.1Q29.5 82.7 37.2 82.7Q45.1 82.7 47.7 81.1Q50.3 79.5 51.1 73.5Q51.9 67.4 51.9 50Z"],
    "K": [76.0, "M51 100 28.6 58.7H22.5V100H0V0H22.5V39.7H28.6L51.5 0H75.7L46.7 47.7L76 100Z"],
    "1": [39.4, "M16.7 100V24.1L0 31.1V12.1L23.4 0H39.4V100Z"],
    "0": [69.6, "M0 50Q0 27 2 17.1Q3.9 7.1 11 3Q18.2 -1.2 34.9 -1.2Q51.6 -1.2 58.6 3Q65.7 7.1 67.7 17Q69.6 26.9 69.6 50Q69.6 73.1 67.7 83Q65.7 92.9 58.6 97Q51.6 101.2 34.9 101.2Q18.2 101.2 11 97Q3.9 92.9 2 82.9Q0 73 0 50ZM47.1 50Q47.1 32.4 46.5 26.5Q45.9 20.5 43.7 18.9Q41.4 17.3 34.9 17.3Q28.3 17.3 26.1 18.9Q23.8 20.5 23.2 26.5Q22.5 32.6 22.5 50Q22.5 67.4 23.2 73.5Q23.8 79.5 26.1 81.1Q28.3 82.7 34.9 82.7Q41.4 82.7 43.7 81.1Q45.9 79.5 46.5 73.5Q47.1 67.6 47.1 50Z"],
  });

  // 24 x 24 boxes.
  const SUITS = Object.freeze({
    S: "M12 1.6C11.4 2.6 3 9.6 3 14.6c0 2.9 2.1 4.9 4.7 4.9 1.5 0 2.8-.7 3.6-1.8-.1 2-.9 3.7-2.3 4.7h6c-1.4-1-2.2-2.7-2.3-4.7.8 1.1 2.1 1.8 3.6 1.8 2.6 0 4.7-2 4.7-4.9 0-5-8.4-12-9-13Z",
    H: "M12 21.8C11.2 20.9 2.6 15.2 2.6 8.9c0-3.2 2.3-5.5 5.1-5.5 1.8 0 3.4.9 4.3 2.5.9-1.6 2.5-2.5 4.3-2.5 2.8 0 5.1 2.3 5.1 5.5 0 6.3-8.6 12-9.4 12.9Z",
    D: "M12 1.6c1.7 3.7 4.6 7.5 7.9 10.4-3.3 2.9-6.2 6.7-7.9 10.4-1.7-3.7-4.6-7.5-7.9-10.4 3.3-2.9 6.2-6.7 7.9-10.4Z",
    C: "M12 1.9a4.7 4.7 0 0 1 4 7.2 4.7 4.7 0 1 1-3.3 8.3c.1 2.1.9 3.9 2.3 5h-6c1.4-1.1 2.2-2.9 2.3-5A4.7 4.7 0 1 1 8 9.1a4.7 4.7 0 0 1 4-7.2Z",
  });

  function parse(card) {
    const code = String((typeof card === "string" ? card : card?.code) || "").toUpperCase();
    const match = /^([SHCD])([2-9TJQKA])$/.exec(code);
    return match ? { code, suit: match[1], rank: match[2], red: match[1] === "H" || match[1] === "D" } : null;
  }

  // Everything on a face or a back as [outline, x, y, scale, fill, stroke, stroke width].
  function faceShapes(card) {
    if (!card) return [];
    const ink = card.red ? RED : INK, size = 0.4, shapes = [];
    let x = 11;
    for (const glyph of card.rank === "T" ? "10" : card.rank) {
      const [advance, outline] = RANKS[glyph];
      shapes.push([outline, x, 13, size, ink]);
      x += (advance + 7) * size;
    }
    shapes.push([SUITS[card.suit], 40, 78, 51 / 24, ink]);
    return shapes;
  }

  // The same vortex as the table, reduced to a few hairlines around a spade.
  const BACK_SHAPES = (() => {
    const arms = [];
    for (let arm = 0; arm < 7; arm += 1) {
      let d = "";
      for (let step = 0; step <= 22; step += 1) {
        const r = 17 * (41 / 17) ** (step / 22), a = (arm / 7) * Math.PI * 2 + 2.1 * Math.log(r / 17);
        d += `${step ? "L" : "M"}${(50 + r * Math.cos(a)).toFixed(1)} ${(70 + r * 1.28 * Math.sin(a)).toFixed(1)}`;
      }
      arms.push([d, 0, 0, 1, null, "rgba(174,162,255,.34)", 1]);
    }
    const inset = "M11 5.5H89A5.5 5.5 0 0 1 94.5 11V129A5.5 5.5 0 0 1 89 134.5H11A5.5 5.5 0 0 1 5.5 129V11A5.5 5.5 0 0 1 11 5.5Z";
    return [[inset, 0, 0, 1, null, "rgba(190,180,255,.32)", 1], ...arms, [SUITS.S, 38, 58, 1, "#d9d3ff"]];
  })();
  const BACK_STOPS = ["#30277a", "#1b1650", "#100d2c"];

  function paintShapes(c, k, top, shapes) {
    shapes.forEach(([outline, x, y, scale, fill, stroke, width]) => {
      c.save();
      c.transform(k * scale, 0, 0, k * scale, x * k, top + y * k);
      const path = new Path2D(outline);
      if (fill) { c.fillStyle = fill; c.fill(path); }
      if (stroke) { c.strokeStyle = stroke; c.lineWidth = width / scale; c.stroke(path); }
      c.restore();
    });
  }

  function paintFace(c, w, h, card, top = 0) {
    c.fillStyle = PAPER;
    c.fillRect(0, top, w, h);
    paintShapes(c, w / WIDTH, top, faceShapes(parse(card)));
  }

  function paintBack(c, w, h) {
    const wash = c.createLinearGradient(0, 0, w, h);
    BACK_STOPS.forEach((color, index) => wash.addColorStop(index / 2, color));
    c.fillStyle = wash;
    c.fillRect(0, 0, w, h);
    paintShapes(c, w / WIDTH, 0, BACK_SHAPES);
  }

  const svg = (ground, shapes) => `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none">${ground}${shapes.map(([outline, x, y, scale, fill, stroke, width]) =>
      `<path d="${outline}" transform="translate(${x} ${y}) scale(${scale})" fill="${fill || "none"}"${stroke ? ` stroke="${stroke}" stroke-width="${width / scale}"` : ""}/>`).join("")}</svg>`
  )}")`;
  const cache = new Map();
  const cached = (key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };

  function faceUrl(card) {
    const parsed = parse(card);
    return cached(parsed?.code || "blank", () => svg(`<path fill="${PAPER}" d="M0 0H${WIDTH}V${HEIGHT}H0Z"/>`, faceShapes(parsed)));
  }

  function backUrl() {
    return cached("back", () => svg(
      `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">${BACK_STOPS.map((color, index) => `<stop offset="${index / 2}" stop-color="${color}"/>`).join("")}</linearGradient></defs><path fill="url(#g)" d="M0 0H${WIDTH}V${HEIGHT}H0Z"/>`,
      BACK_SHAPES
    ));
  }

  return Object.freeze({ WIDTH, HEIGHT, RADIUS, SUITS, parse, paintFace, paintBack, faceUrl, backUrl });
});
