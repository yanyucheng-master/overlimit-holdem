const { BetScale } = require("../public/bet-scale");
const cardArt = require("../public/card-art");
const engine = require("fs").readFileSync(require("path").join(__dirname, "..", "public", "skill-fx-engine.js"), "utf8");

// The few parts of the page the scale touches.
function fakeScale() {
  const node = (extra = {}) => ({
    listeners: {}, dataset: {}, style: { setProperty(name, value) { this[name] = value; } }, attributes: {}, classes: new Set(), textContent: "", disabled: false, value: "0",
    addEventListener(type, handler) { this.listeners[type] = handler; },
    setAttribute(name, value) { this.attributes[name] = value; },
    get classList() { const { classes } = this; return { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: (name) => classes.has(name) }; },
    ...extra,
  });
  const input = node(), stops = [0, 1, 2, 3].map((place) => node({ dataset: { stop: String(place) } }));
  const root = node({ querySelector: () => input, querySelectorAll: () => stops });
  return { root, input, stops };
}

const LABELS = ["min", "half", "pot", "max"];
function open(amounts, options = {}) {
  const parts = fakeScale(), seen = [];
  const scale = new BetScale(parts.root, (amount) => seen.push(amount));
  scale.open({ amounts, labels: LABELS, unit: 5, describe: (amount) => `Raise to ${amount}`, ...options });
  return { ...parts, scale, seen };
}

describe("the scale for raises", () => {
  test("starts at the minimum; its four stops give exactly the four amounts", () => {
    const { scale } = open([100, 275, 450, 950]);
    expect(scale.amount).toBe(100);
    [100, 275, 450, 950].forEach((amount, place) => {
      scale.pick(place);
      expect(scale.amount).toBe(amount);
    });
  });

  test("the names of the stops follow the hand and the language, also while the scale is locked", () => {
    const { scale, stops } = open([100, 275, 450, 950]);
    scale.close(["100", "300", "800", "2000"]);
    expect(stops.map((stop) => stop.textContent)).toEqual(["100", "300", "800", "2000"]);
    scale.close();
    expect(stops.map((stop) => stop.textContent)).toEqual(["100", "300", "800", "2000"]);
    scale.close(LABELS);
    expect(stops.map((stop) => stop.textContent)).toEqual(LABELS);
    expect(stops.every((stop) => stop.disabled)).toBe(true);
  });

  test("amounts between two stops are round, in order and never outside the limits", () => {
    const { scale } = open([100, 275, 450, 950]);
    let last = 0;
    for (let place = 0; place <= 3; place += 0.01) {
      scale.pick(place);
      expect(scale.amount).toBeGreaterThanOrEqual(Math.max(100, last));
      expect(scale.amount).toBeLessThanOrEqual(950);
      expect(scale.amount % 5).toBe(0);
      last = scale.amount;
    }
    expect(last).toBe(950);
  });

  test("stops that a short stack cannot reach are held inside its limits", () => {
    const { scale } = open([200, 150, 900, 260]);
    [0, 1, 2, 3].forEach((place) => {
      scale.pick(place);
      expect(scale.amount).toBeGreaterThanOrEqual(200);
      expect(scale.amount).toBeLessThanOrEqual(260);
    });
  });

  test("a choice survives a repaint of the same turn, a new turn starts over", () => {
    const { scale } = open([100, 275, 450, 950]);
    scale.pick(2);
    scale.open({ amounts: [100, 275, 450, 950], labels: LABELS, unit: 5, describe: String });
    expect(scale.amount).toBe(450);
    scale.close();
    scale.reset();
    scale.open({ amounts: [50, 100, 200, 800], labels: LABELS, unit: 5, describe: String });
    expect(scale.amount).toBe(50);
  });

  test("nobody raises by an amount he did not choose: untouched, the scale follows the minimum", () => {
    const { scale } = open([200, 300, 400, 900]);
    scale.open({ amounts: [50, 150, 250, 900], labels: LABELS, unit: 5, describe: String });
    expect(scale.amount).toBe(50);
    scale.set(300);
    scale.open({ amounts: [50, 150, 250, 900], labels: LABELS, unit: 5, describe: String });
    expect(scale.amount).toBe(300);
  });

  test("closed it can be seen but not moved", () => {
    const { scale, input, stops } = open([100, 275, 450, 950]);
    scale.close();
    expect(input.disabled).toBe(true);
    expect(stops.every((stop) => stop.disabled)).toBe(true);
  });
});

describe("cards", () => {
  test("the page and the skill canvas draw the same card", () => {
    expect(cardArt.HEIGHT / cardArt.WIDTH).toBeCloseTo(1.4);
    expect(engine).toContain("const { paintFace, paintBack } = cardArt;");
    const [, width, height] = /const CARD_PX = \[(\d+), (\d+)\]/.exec(engine);
    expect(height / width).toBeCloseTo(1.4);
  });

  test("all 52 faces and the back can be drawn, and no two look alike", () => {
    const codes = [..."SHCD"].flatMap((suit) => [..."23456789TJQKA"].map((rank) => suit + rank));
    const urls = codes.map((code) => cardArt.faceUrl(code));
    urls.forEach((url) => expect(url).toMatch(/^url\("data:image\/svg\+xml,/));
    expect(new Set([...urls, cardArt.backUrl()]).size).toBe(53);
  });
});
