// Everything printed that appears in the pictures, drawn once into tex/: the game's own card faces
// and backs, masks for cards in metal leaf, and three sheets of paper. Nothing on them is a word,
// so the pictures serve every language. Needs rsvg-convert (librsvg2-bin).
import { execFileSync } from "node:child_process"; import fs from "node:fs"; import { createRequire } from "node:module"; import path from "node:path"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), tex = path.join(here, "tex");
const art = createRequire(import.meta.url)("../../public/card-art.js");
fs.mkdirSync(tex, { recursive: true });
const draw = (name, svg, w, h) => { const from = path.join(tex, `${name}.svg`); fs.writeFileSync(from, svg); execFileSync("rsvg-convert", ["-w", String(w), "-h", String(h), "-o", path.join(tex, `${name}.png`), from]); fs.unlinkSync(from); };
const face = (url) => decodeURIComponent(url.slice(url.indexOf(",") + 1, -2));

// ---- Cards --------------------------------------------------------------------------------------
const frame = '<path d="M12 5H88A7 7 0 0 1 95 12V128A7 7 0 0 1 88 135H12A7 7 0 0 1 5 128V12A7 7 0 0 1 12 5Z" fill="none" stroke="#ffffff" stroke-width="1.5"/>';
for (const suit of "SHDC") for (const rank of "23456789TJQKA") {
  const svg = face(art.faceUrl(suit + rank));
  draw(suit + rank, svg, 800, 1120);
  draw(`mask_${suit + rank}`, svg.replace(/#17162b|#d92b4b/g, "#ffffff").replace(/<path fill="[^"]*" d="M0 0H100V140H0Z"\/>/, '<path fill="#000" d="M0 0H100V140H0Z"/>').replace("</svg>", `${frame}</svg>`), 800, 1120);
}
draw("back", face(art.backUrl()), 800, 1120);

// What the magnifier shows: the corner of a face, closer than the card itself.
const [queen, heart] = [...face(art.faceUrl("HQ")).matchAll(/<path d="([^"]+)" transform=/g)].map((match) => match[1]);
draw("lens", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#f3f4fc"/><path d="${queen}" transform="translate(20 21) scale(.37)" fill="#cf1f42"/><path d="${heart}" transform="translate(42.5 41) scale(1.78)" fill="#cf1f42"/></svg>`, 900, 900);

// ---- Paper: a contract, a wanted poster, a map -----------------------------------------------------
const SPADE = "M12 1.6C11.4 2.6 3 9.6 3 14.6c0 2.9 2.1 4.9 4.7 4.9 1.5 0 2.8-.7 3.6-1.8-.1 2-.9 3.7-2.3 4.7h6c-1.4-1-2.2-2.7-2.3-4.7.8 1.1 2.1 1.8 3.6 1.8 2.6 0 4.7-2 4.7-4.9 0-5-8.4-12-9-13Z";
const save = (name, w, h, body) => draw(name, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`, w * 8, h * 8);
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const stains = (w, h, n, c) => Array.from({ length: n }, () => `<circle cx="${rnd() * w}" cy="${rnd() * h}" r="${2 + rnd() * 16}" fill="${c}" opacity="${0.03 + rnd() * 0.07}"/>`).join("");

const line = (x, y, w, t = 2.4) => `<rect x="${x}" y="${y}" width="${w}" height="${t}" rx="${t / 2}" fill="#3b2f52"/>`;
save("contract", 100, 134, `<rect width="100" height="134" fill="#efe3c6"/>${stains(100, 134, 26, "#9a7a40")}
  <rect x="6" y="6" width="88" height="122" fill="none" stroke="#a9823f" stroke-width="1.4"/><rect x="8.6" y="8.6" width="82.800" height="116.800" fill="none" stroke="#a9823f" stroke-width=".5"/>
  <g transform="translate(41.500 13) scale(.71)"><path d="${SPADE}" fill="#3b2f52"/></g>${line(26, 34, 48, 3.6)}
  ${[46, 54, 62, 70, 78].map((y, i) => line(17, y, [66, 60, 66, 52, 63][i])).join("")}${line(17, 90, 34)}
  <path d="M56 112c5-8 8-9 8-4s4 1 6-3 4 5 8 1 5-2 7-2" fill="none" stroke="#3b2f52" stroke-width="1.8" stroke-linecap="round"/>${line(54, 116, 32, 1)}`);

save("wanted", 100, 130, `<rect width="100" height="130" fill="#d9b67c"/>${stains(100, 130, 60, "#5a3512")}
  <rect x="7" y="7" width="86" height="116" fill="none" stroke="#4a2a14" stroke-width="2"/>
  <rect x="16" y="14" width="68" height="7" rx="1" fill="#4a2a14"/><rect x="28" y="25" width="44" height="3" rx="1" fill="#4a2a14"/>
  <rect x="21" y="34" width="58" height="54" fill="#c39a5c" stroke="#4a2a14" stroke-width="1.600"/>
  <path d="M28 88c1-14 8-19 14-21-5-4-7-10-6-17 1-9 7-14 14-14s13 5 14 14c1 7-1 13-6 17 6 2 13 7 14 21Z" fill="#2a1710"/><path d="M41.500 53.500c4.500-3 12.500-3 17 0-2 6-5 9.500-8.500 9.500s-6.500-3.500-8.500-9.500Z" fill="#120806"/>
  <path d="M44 55.500l4.600 1.600-4 .9ZM56 55.500l-4.600 1.600 4 .9Z" fill="#ffb15e"/>
  <rect x="24" y="96" width="52" height="4" rx="1" fill="#4a2a14"/><rect x="32" y="105" width="36" height="9" rx="1.500" fill="#4a2a14"/>`);

save("map", 150, 100, `<rect width="150" height="100" fill="#e3cf9f"/>${stains(150, 100, 60, "#7a5320")}
  <g fill="none" stroke="#6b4a26" stroke-width="1.300" stroke-linecap="round"><path d="M0 62c18-6 22 8 40 2s24-18 44-14 22 16 40 10 18-8 26-8"/><path d="M0 68c18-6 22 8 40 2s24-18 44-14 22 16 40 10 18-8 26-8"/>
  <path d="M22 34l9-15 9 15M34 34l7-11 8 11M100 30l10-16 10 16M114 30l7-11 8 11M118 88l8-12 8 12"/></g>
  <path d="M30 82C44 74 58 84 70 74s18-26 34-28" fill="none" stroke="#b3262f" stroke-width="2.400" stroke-dasharray="5 4"/><path d="M104 40l9 9M113 40l-9 9" stroke="#b3262f" stroke-width="3.400" stroke-linecap="round"/>
  <g transform="translate(66 8)" stroke="#6b4a26" stroke-width="1.200" fill="none"><circle cx="9" cy="9" r="8"/><path d="M9 0l2.400 6.600L18 9l-6.600 2.400L9 18l-2.400-6.600L0 9l6.600-2.400Z" fill="#6b4a26" opacity=".7"/></g>`);
