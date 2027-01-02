(function initSkillFxArt(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.OverlimitSkillFxArt = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildSkillFxArt() {
  "use strict";

  /* Skill FX material library (GLSL ES 3.00).
   *
   * Every entry is one fragment shader body. The engine wraps it with HEADER and
   * draws it on a quad or a ribbon. Rules every material follows:
   *   - Output is premultiplied. alpha 0 = pure light added to the page,
   *     alpha > 0 = matter that hides the page behind it (smoke, steel, ink).
   *   - u_a..u_d are the material's own knobs, documented on each entry.
   *   - u_c0..u_c2 are its palette. Nothing here knows a skill, a card or a player.
   *   - Everything is a pure function of its uniforms, so any moment can be
   *     redrawn exactly. That is what lets the gallery scrub and tests capture.
   */

  const HEADER = `#version 300 es
precision highp float;
in vec2 v_uv; in vec2 v_p; in vec2 v_w; in vec2 v_s;
uniform vec4 u_rect; uniform vec2 u_vp;
uniform float u_time, u_alpha, u_seed;
uniform vec4 u_a, u_b, u_c, u_d;
uniform vec3 u_c0, u_c1, u_c2;
uniform sampler2D u_noise, u_tex;
uniform vec4 u_holes[8]; uniform int u_holeN;
out vec4 o;
#define PI 3.14159265
#define TAU 6.2831853
float sat(float x){ return clamp(x, 0., 1.); }
float n1(vec2 p){ return texture(u_noise, p).r; }
float w1(vec2 p){ return texture(u_noise, p).g; }
float h1(vec2 p){ return texture(u_noise, p).b; }
float n2(vec2 p){ return texture(u_noise, p).a; }
float fbm(vec2 p){ return n1(p) * .62 + n1(p * 2.07 + .37) * .26 + n1(p * 4.3 + .71) * .12; }
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
float seg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; return length(pa - ba * sat(dot(pa, ba) / dot(ba, ba))); }
vec2 hash2(vec2 p){ return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
float hash1(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }
float protectedArea(vec2 w, float soft){
  float m = 1.;
  for (int i = 0; i < 8; i++) { if (i >= u_holeN) break; vec4 h = u_holes[i]; m *= smoothstep(0., soft, box(w - h.xy, h.zw * .5, 10.)); }
  return m;
}
vec3 ramp(float x){ return x < .5 ? mix(u_c2, u_c1, x * 2.) : mix(u_c1, u_c0, x * 2. - 1.); }
`;

  const QUADS = {
    // a: falloff, intensity, solidity, vertical squash
    glow: `void main(){
  vec2 q = v_uv * 2. - 1.; q.y *= max(u_a.w, 1.);
  float r2 = dot(q, q); float g = max(0., exp(-r2 * u_a.x) - exp(-u_a.x));
  o = vec4(mix(u_c1, u_c0, g) * g * u_a.y, g * u_a.z) * u_alpha; }`,

    // Light around a card, never over its face. a: corner px, falloff px, intensity, rim; b.xy half size of the card
    halo: `void main(){
  float d = box(v_p, u_b.xy, u_a.x); float pad = u_rect.z * .5 - u_b.x; float o1 = max(0., d); float outside = smoothstep(-1.2, .6, d); float fade = smoothstep(pad, pad * .35, o1);
  float g = exp(-o1 / u_a.y); float near = exp(-o1 / (u_a.y * .3)); float rim = exp(-abs(d) / 1.5) * u_a.w;
  o = vec4((mix(u_c1, u_c0, near * .75) * g * outside * u_a.z + u_c0 * rim) * fade, 0.) * u_alpha; }`,

    // Incandescent disc. a: radius px, limb darkening, granulation
    disc: `void main(){
  float r = length(v_p) / u_a.x; float m = smoothstep(1., 1. - 2.2 / u_a.x, r); float mu = sqrt(max(0., 1. - r * r)); float g = n1(v_p / 260. + u_seed + u_time * .01) * .6 + n1(v_p / 90. - u_time * .014) * .4;
  vec3 c = mix(u_c1, u_c0, pow(mu, u_a.y)) * (1. + (g - .5) * u_a.z); o = vec4(c * m, m) * u_alpha; }`,

    // Impact flash. a: core, rays, streak length, rotation
    flash: `void main(){
  vec2 q = rot(u_a.w) * (v_uv * 2. - 1.); float r = length(q); float an = atan(q.y, q.x) / TAU;
  float edge = smoothstep(1., .55, r);
  float ray = pow(n2(vec2(an * 2. + u_seed, .31)), 4.) * 5. + pow(n2(vec2(an * 5. + u_seed, .77)), 6.) * 4.;
  float rays = ray * exp(-r * 3.4) * u_a.y;
  float core = exp(-r * r * 30.) * 3. + exp(-r * r * 6.) * .55;
  float st = exp(-abs(q.y) * 70.) * exp(-abs(q.x) * 3.2) * u_a.z + exp(-abs(q.x) * 90.) * exp(-abs(q.y) * 6.) * u_a.z * .5;
  vec3 c = u_c0 * core * u_a.x + u_c1 * (rays + st * 1.6);
  o = vec4(c * edge, core * .25 * u_a.x * edge) * u_alpha; }`,

    // Shockwave. a: radius 0..1, thickness, noise, intensity; b.x: solidity, b.y: vertical squash
    ring: `void main(){
  vec2 q = v_uv * 2. - 1.; q.y *= max(1., u_b.y); float an = atan(q.y, q.x) / TAU;
  float n = n1(vec2(an * 2. + u_seed, u_time * .06)) - .5;
  float r = length(q) + n * u_a.z; float d = (r - u_a.x) / u_a.y;
  float f = d > 0. ? exp(-d * d * 7.) : exp(-d * d * .55) * .8;
  float thin = exp(-d * d * 28.);
  float lim = smoothstep(1., .9, length(q));
  vec3 c = mix(u_c1, u_c0, sat(thin)) * f + u_c0 * thin * .9;
  o = vec4(c * u_a.w, f * u_b.x) * lim * u_alpha; }`,

    // Table dimmer. a: amount, focus radius px, softness px, minimum share inside focus; b.xy focus, b.z y scale
    dim: `void main(){
  float d = length((v_w - u_b.xy) * vec2(1., max(.01, u_b.z)));
  float v = smoothstep(u_a.y, u_a.y + u_a.z, d);
  float k = u_a.x * mix(u_a.w, 1., v) * protectedArea(v_w, 30.);
  o = vec4(u_c0 * k, k) * u_alpha; }`,

    // Light shaft falling along v. a: core width, noise, intensity, taper; b.x solidity
    beam: `void main(){
  float x = (v_uv.x * 2. - 1.) / mix(1., mix(.35, 1., v_uv.y), u_a.w);
  float n = n1(vec2(v_uv.x * 1.6 + u_seed, v_uv.y * .22 - u_time * .35)) * .7 + n1(vec2(v_uv.x * 5. + u_seed, v_uv.y * .1 - u_time * .2)) * .5;
  float b = exp(-x * x * u_a.x) * mix(1., n * 1.5, u_a.y); float core = exp(-x * x * u_a.x * 9.);
  float cap = smoothstep(0., .14, v_uv.y) * smoothstep(1., .8, v_uv.y);
  o = vec4((u_c1 * b + u_c0 * core * .9) * u_a.z, (b * .5 + core) * u_b.x) * cap * u_alpha; }`,

    // Rolling smoke body. a: density, scale, upward speed, hardness; b: shape (0 disc, 1 box), warp, rim light, swirl
    smoke: `void main(){
  vec2 q = v_uv * 2. - 1.; vec2 p = v_p / (240. * u_a.y); float t = u_time;
  p = rot(u_b.w * exp(-dot(q, q) * 1.5)) * p;
  float wx = n1(p * .9 + vec2(u_seed, t * u_a.z * .4)), wy = n1(p * .9 + vec2(.5 - t * .03, u_seed + t * u_a.z * .3));
  vec2 pp = p + (vec2(wx, wy) - .5) * u_b.y + vec2(0., t * u_a.z);
  float f = fbm(pp); float f2 = fbm(pp + vec2(.03, .045));
  float m = u_b.x < .5 ? 1. - smoothstep(.35, 1., length(q)) : (1. - smoothstep(.6, 1., abs(q.x))) * (1. - smoothstep(.5, 1., abs(q.y)));
  float dn = sat((f + m * .75 - .82) * u_a.w) * u_a.x * smoothstep(0., .2, m);
  float lit = sat((f - f2) * 7. + .35);
  vec3 c = mix(u_c0, u_c1, lit) + u_c2 * pow(sat(1. - abs(dn - .32) * 3.2), 2.) * u_b.z;
  o = vec4(c * dn, dn) * protectedArea(v_w, 30.) * u_alpha; }`,

    // Fire rising from the lower edge. a: height 0..1, intensity, horizontal scale px, turbulence; b.x side fade, b.y solidity, b.z bow, b.w base fade
    fire: `void main(){
  float y = 1. - v_uv.y; float x = v_p.x / u_a.z; float t = u_time;
  float w = (n1(vec2(x * .5 + u_seed, y * .35 + t * .28)) - .5) * u_a.w;
  float n = n1(vec2(x * .8 + w + u_seed, y * .5 + t * .62)) * .66 + n1(vec2(x * 2.1 - w * .6, y * 1.1 + t * 1.15)) * .42;
  float hgt = u_a.x * (.62 + .75 * n2(vec2(x * .33 + u_seed, t * .13)));
  float sx = abs(v_uv.x * 2. - 1.); hgt *= mix(1., 1. - sx * sx, u_b.z);
  float f = sat((n - y / max(.02, hgt) * .82 + .12) * 2.4) * smoothstep(1., 1. - u_b.x, sx) * smoothstep(0., .05, v_uv.y) * smoothstep(0., max(.001, u_b.w), y);
  vec3 c = mix(u_c2, u_c1, smoothstep(.05, .5, f)); c = mix(c, u_c0, smoothstep(.55, 1., f));
  o = vec4(c * f * u_a.y, f * u_b.y) * protectedArea(v_w, 22.) * u_alpha; }`,

    // Hexagon field. a: cell px, build 0..1, face opacity, edge power; b: impact xy (px from centre), impact age 0..1, impact power; c.x corner radius, c.y collapse
    hex: `float hexD(vec2 p){ p = abs(p); return max(dot(p, vec2(.5, .8660254)), p.x); }
void main(){
  vec2 half2 = u_rect.zw * .5; float bd = box(v_p, half2 - 6., u_c.x);
  if (bd > 6.) { o = vec4(0.); return; }
  vec2 p = v_p / u_a.x; const vec2 s = vec2(1., 1.7320508);
  vec4 hc = floor(vec4(p, p - vec2(.5, 1.)) / s.xyxy) + .5;
  vec4 h = vec4(p - hc.xy * s, p - (hc.zw + .5) * s);
  vec4 cell = dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hc.xy) : vec4(h.zw, hc.zw + .5);
  vec2 cp = cell.zw * s * u_a.x; float rnd = hash1(cell.zw + u_seed);
  float order = length(cp / half2) * .62 + rnd * .3; float on = smoothstep(order, order + .16, u_a.y * 1.12);
  on *= 1. - smoothstep(rnd * .7, rnd * .7 + .3, u_c.y);
  float pop = on * (1. - on) * 4.; float d = .5 - hexD(cell.xy);
  float edge = smoothstep(.075, .015, d) * u_a.w; float inner = smoothstep(.0, .5, d);
  float fres = exp(-max(0., -bd) / 26.) * 1.15 + .14; float line = exp(-abs(bd + 3.) / 2.2);
  float iw = length(cp - u_b.xy); float wave = u_b.z * length(u_rect.zw) * .95;
  float hit = exp(-pow((iw - wave) / 34., 2.)) * u_b.w * (1. - u_b.z) + exp(-iw / 60.) * u_b.w * pow(1. - u_b.z, 3.);
  float a = on * (edge * (.35 + fres) + (1. - inner) * u_a.z * fres + pop * .9 + hit * (.4 + edge));
  vec3 c = mix(u_c1, u_c0, sat(edge * .6 + pop + hit * .7)) * a + u_c0 * line * u_a.y * .7 * (1. - u_c.y);
  o = vec4(c, sat(a * .28)) * step(bd, 3.) * u_alpha; }`,

    // Boiling pool. a: radius px, inner clear radius px, boil, splash lobes; b: fill 0..1, vertical squash
    pool: `float surf(vec2 p, float t){
  float h = n2(p / 1500. + vec2(t * .016, -t * .011)) * 1.1 + n2(p / 820. + vec2(-t * .02, t * .017) + .3) * .5;
  float w = w1(p / 520. - vec2(t * .012, t * .02)); return h + (1. - smoothstep(.0, .3, w)) * .16 * u_a.z; }
void main(){
  float t = u_time; vec2 p = v_p * vec2(1., max(1., u_b.y)); float r = length(p); vec2 dir = p / max(r, .001);
  float big = n2(dir * .075 + u_seed + t * .004) - .5; float lobe = smoothstep(.45, .85, n2(dir * .17 + u_seed * 1.7 + .3));
  float R = u_a.x * u_b.x * (1. + big * .5) + lobe * u_a.w * 62. * u_b.x; float outer = smoothstep(R, R - 3., r);
  float inner = u_a.y > 0. ? smoothstep(u_a.y - 7., u_a.y + 5., r + (n2(dir * .1 + t * .02) - .5) * 14.) : 1.;
  float m = outer * inner; if (m < .003) { o = vec4(0.); return; }
  float e = 3.; float h0 = surf(p, t); vec2 g = vec2(h0 - surf(p + vec2(e, 0.), t), h0 - surf(p + vec2(0., e), t));
  float lip = smoothstep(R - 17., R - 1., r); g += dir * lip * .085; if (u_a.y > 0.) g -= dir * smoothstep(u_a.y + 15., u_a.y, r) * .05;
  vec3 nr = normalize(vec3(g, .05)); vec3 L = normalize(vec3(-.42, -.62, .66)); float df = sat(dot(nr, L)); vec3 hv = normalize(L + vec3(0., 0., 1.));
  float sp = pow(sat(dot(nr, hv)), 90.) * .9 + pow(sat(dot(nr, normalize(vec3(.35, .5, .8)))), 30.) * .16;
  vec3 c = mix(u_c2, u_c1, df * df * .95 + .05) + u_c0 * sp * 1.25 + u_c1 * pow(1. - nr.z, 2.) * .5;
  o = vec4(c * m, m * .97) * protectedArea(v_w, 4.) * u_alpha; }`,

    // Fractured ground. a: cell px, crack radius px, line width px, glow; b: fall front px, fall depth, epicentre xy; c.x heat
    cracks: `vec4 voro(vec2 x){
  vec2 n = floor(x), f = fract(x), mg, mr; float md = 8.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 g = vec2(float(i), float(j)); vec2 r = g + hash2(n + g) * .86 - f; float d = dot(r, r); if (d < md) { md = d; mr = r; mg = g; } }
  md = 8.;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { vec2 g = mg + vec2(float(i), float(j)); vec2 r = g + hash2(n + g) * .86 - f; if (dot(mr - r, mr - r) > .0001) md = min(md, dot(.5 * (mr + r), normalize(r - mr))); }
  return vec4(md, n + mg, 0.); }
void main(){
  vec2 w = v_w; vec2 q = w - u_b.zw; float dist = length(q * vec2(1., 1.18));
  vec2 jit = (vec2(n1(w / 340.), n1(w / 340. + .5)) - .5) * .5;
  vec4 v = voro(w / u_a.x + jit); vec2 cc = (v.yz + .5) * u_a.x; float rnd = hash1(v.yz + u_seed);
  float cd = length((cc - u_b.zw) * vec2(1., 1.18)); float reach = smoothstep(u_a.y, u_a.y - 130., dist + (rnd - .5) * 120.);
  float ed = v.x * u_a.x; float keep = protectedArea(w, 46.);
  float fall = sat((cd - u_b.x) / 260. + rnd * .35 - .2) * u_b.y * keep; fall = fall * fall * (3. - 2. * fall);
  float shrink = fall * u_a.x * .62; float gap = reach * u_a.z * (1. + fall * 2.);
  float line = smoothstep(gap + 1.6, gap * .2, ed); float voidA = smoothstep(shrink + 2., shrink - 2., ed) * step(.002, fall);
  float solid = 1. - voidA; float heat = exp(-max(0., ed - shrink) / 9.) * reach * solid; float pulse = .55 + .75 * n1(w / 300. + u_time * .22);
  float vein = line * reach * solid; vec3 lava = u_c1 * heat * pulse * u_a.w + mix(u_c1, u_c0, .55) * vein * (.5 + u_a.w * .6 + u_c.x);
  float deep = n1(w / 940. + vec2(u_time * .01, u_time * .022)) * smoothstep(.35, .75, n2(w / 4200. - vec2(0., u_time * .008))); float ember = pow(n1(w / 610. + vec2(.3, u_time * .05)), 6.) * 1.6;
  float wall = voidA * smoothstep(shrink - 15., shrink - 2., ed); vec3 pit = u_c2 + u_c1 * (deep * .2 + ember * .22) * voidA + u_c1 * wall * .42 * pulse;
  float dk = max(voidA, vein * .7); vec3 c = lava * mix(.3, 1., keep) + pit * voidA;
  o = vec4(c, dk * keep + heat * .04) * u_alpha; }`,

    // Black hole with a lensed disc. a: horizon px, disc radius px, spin, disc tilt; b.x power, b.y halo, b.z darkness around it
    hole: `void main(){
  vec2 p = v_p; float r = length(p), t = u_time * u_a.z; float rh = u_a.x;
  float sw = atan(p.y, p.x) / TAU + 5.5 / (r / rh + 1.2) + t * .28;
  float fil = n1(vec2(sw * 2., r / rh * .13 - t * .12)) * .8 + n1(vec2(sw * 5., r / rh * .22)) * .5;
  float halo = exp(-pow((r - rh * 1.34) / (rh * .3), 2.)) * (fil * 1.2 + .25) + exp(-pow((r - rh * 1.1) / (rh * .055), 2.)) * 1.5;
  vec2 q = vec2(p.x, p.y * u_a.w); float rd = length(q); float an = atan(q.y, q.x) / TAU + 4. / (rd / rh + 1.) + t * .34;
  float band = smoothstep(rh * 1.2, rh * 1.6, rd) * smoothstep(u_a.y, u_a.y * .35, rd); float dopp = 1. + .75 * p.x / max(rd, 1.);
  float disc = band * (n1(vec2(an * 2., rd / rh * .16)) * 1.3 + n1(vec2(an * 6., rd / rh * .3)) * .4) * dopp;
  float front = step(0., p.y); float dark = smoothstep(rh * 1.05, rh * .93, r) * (1. - front * sat(disc * 1.2));
  float gl = exp(-r / (u_a.y * .6)) * .22;
  vec3 c = mix(u_c1, u_c0, sat(halo * .6)) * halo * u_b.y + mix(u_c1, u_c0, sat(disc - .4)) * disc * (.35 + .8 * front) * 1.25 + u_c1 * gl;
  c *= 1. - dark; float a = max(dark, exp(-r * r / (u_a.y * u_a.y) * 2.2) * max(.5, u_b.z));
  o = vec4(c * u_b.x, a * sat(u_b.x)) * smoothstep(1., .82, length(v_uv * 2. - 1.)) * u_alpha; }`,

    // Eye. a: lid opening 0..1, pupil 0..1, look x, look y; b.x iris glow, b.y outer rays
    eye: `void main(){
  vec2 q = v_p / (u_rect.z * .5); q /= .74; float ax = abs(q.x); float arc = max(0., 1. - ax * ax); arc = pow(arc, .86) * .52;
  float up = arc * u_a.x, dn = arc * .82 * u_a.x; float lid = q.y < 0. ? up + q.y : dn - q.y;
  float inside = smoothstep(-.003, .012, lid) * step(ax, 1.); float line = exp(-abs(lid) * 58.) * smoothstep(1.03, .86, ax);
  vec2 e = q - vec2(u_a.z, u_a.w) * .2; float r = length(e), an = atan(e.y, e.x) / TAU; const float R = .4;
  float fib = pow(n1(vec2(an * 5., r * .35)), 1.6) * 1.5 + pow(n1(vec2(an * 13., r * .6 + .3)), 2.) * 1.1; float crypt = smoothstep(.35, .62, n1(vec2(an * 8., r * 1.3 + .6)));
  float iris = smoothstep(R, R - .016, r); float pr = mix(.085, .225, u_a.y); float pupil = smoothstep(pr + .01, pr - .008, r);
  float k = sat((r - pr) / (R - pr)); vec3 ic = mix(u_c0 * 1.15, u_c1, smoothstep(.05, .62, k)) * (fib * (.45 + .55 * crypt) + .05); ic *= 1. - smoothstep(.55, 1., k) * .88;
  ic += u_c0 * exp(-k * 13.) * .55 + u_c0 * exp(-pow((r - R * .97) / .012, 2.)) * .16;
  float veins = pow(n1(q * vec2(.6, 1.6) + u_seed), 5.) * smoothstep(.3, .95, ax); vec3 sclera = u_c2 * (1.15 - ax * .8) + u_c1 * veins * .9;
  vec3 c = mix(sclera, ic * u_b.x, iris); c = mix(c, vec3(.003, .001, .012), pupil); float shade = smoothstep(0., .26, up + q.y) * .75 + .25; c *= shade * smoothstep(0., .07, lid);
  float sp = smoothstep(.062, .03, length((e - vec2(-.13, -.15)) * vec2(1., 1.25))) + smoothstep(.026, .01, length(e - vec2(.11, .09))) * .5; c += vec3(1.) * sp * iris * .9;
  float ang = atan(q.y * 1.5, q.x) / TAU; float rays = pow(n2(vec2(ang * 3. + u_seed, .2 + u_time * .012)), 4.) * exp(-max(0., -lid) * 7.) * (1. - inside) * u_b.y * 6. * smoothstep(1., .62, length(v_uv * 2. - 1.));
  float lash = exp(-abs(lid + .035) * 30.) * step(lid, 0.) * .35 * smoothstep(1., .8, ax);
  vec3 oc = (mix(u_c1, u_c0, .55) * line * 1.25 + u_c1 * (rays + lash)) * smoothstep(0., .03, u_a.x);
  o = vec4(c * inside + oc, inside * .97 + line * .35) * u_alpha; }`,

    // Scanning plane with a moving front. a: front 0..1, trail, grid px, intensity; b.x axis (0 x, 1 y)
    scan: `void main(){
  float s = u_b.x < .5 ? v_uv.x : v_uv.y; float d = u_a.x - s; float front = exp(-d * d * 1800.) * step(-.02, d + .02) + exp(-abs(d) * 90.) * .6;
  float trail = step(0., d) * exp(-d / max(.01, u_a.y)); vec2 g = abs(fract(v_p / u_a.z) - .5) * 2.; float grid = smoothstep(.9, 1., max(g.x, g.y));
  float dots = step(.86, h1(floor(v_p / u_a.z) / 97. + floor(u_time * 14.) * .013)) * .7;
  float e = smoothstep(0., .04, v_uv.y) * smoothstep(1., .96, v_uv.y) * smoothstep(0., .03, v_uv.x) * smoothstep(1., .97, v_uv.x);
  float a = trail * (.1 + grid * .55 + dots * trail) + front * 1.8;
  o = vec4(mix(u_c1, u_c0, sat(front)) * a * u_a.w, front * .3 + trail * .07) * e * u_alpha; }`,

    // Water-like echo. a: phase px, wavelength px, reach px, intensity; b: origin xy (px, viewport), b.z y squash
    sonar: `void main(){
  vec2 q = (v_w - u_b.xy) * vec2(1., u_b.z); float r = length(q); float n = (n2(v_w / 3400. + u_time * .012) - .5) * 34.;
  float ph = (u_a.x - r - n) / u_a.y; float env = smoothstep(0., .12, ph) * exp(-max(0., ph) * .62) * smoothstep(u_a.z, u_a.z * .3, r);
  float s = fract(ph); float crest = exp(-s * 13.) + exp(-(1. - s) * 34.); float slope = exp(-s * 3.2);
  float caust = pow(1. - w1(v_w / 420. + vec2(u_time * .02, -u_time * .03)), 6.) * 2.;
  vec3 c = u_c0 * crest * .75 + u_c1 * (slope * .42 + crest * .5 + caust * slope * .35);
  o = vec4(c * env * u_a.w, crest * env * .1 * u_a.w) * u_alpha; }`,

    // Ink fog flooding the table. a: front 0..1, density, scale, flow; b: direction xy, edge light, swirl
    fog: `float ink(vec2 p, float t){ return n1(p * .5 + vec2(t * .006, 0.)) * .55 + n1(p + vec2(0., t * .011)) * .3 + n1(p * 2.3 - vec2(t * .017, t * .009)) * .15; }
void main(){
  vec2 w = v_w / (1050. * u_a.z); float t = u_time * u_a.w; vec2 warp = vec2(n2(w * .16 + vec2(t * .01, .2)), n2(w * .16 + vec2(.7, -t * .009))) - .5;
  vec2 p = w + warp * u_b.w * .55 - u_b.xy * t * .035; float f = ink(p, t); float f2 = ink(p + vec2(.016, .024), t); float hi = ink(p * 1.7 + .37, t * 1.3);
  float along = dot(v_uv - .5, u_b.xy) + .5; float fr = u_a.x * 1.62 - .31 - along + (f - .5) * 1.5; float m = smoothstep(0., .3, fr); float rim = smoothstep(.0, .1, fr) * smoothstep(.42, .06, fr);
  float dn = m * sat(.62 + (f - .5) * 1.7 + (hi - .5) * .8) * u_a.y * protectedArea(v_w, 34.); float lit = sat((f - f2) * 6.5 + .3) * (.45 + hi * .9);
  vec3 c = mix(u_c0, u_c1, sat(lit)) * dn + u_c2 * rim * u_b.z * (.1 + lit * .75) * dn; o = vec4(c, dn) * u_alpha; }`,

    // Crescent cut along the quad's x axis. a: draw 0..1, thickness, tail fade 0..1, chroma; b.x solidity, b.y bow
    slash: `void main(){
  float x = v_uv.x, bow = u_b.y * (4. * x * (1. - x)); float y = (v_uv.y * 2. - 1.) + bow - u_b.y * .5; float wdt = pow(sin(PI * sat(x)), .7) * u_a.y;
  float on = smoothstep(u_a.x, u_a.x - .05, x) * smoothstep(u_a.z - .3, u_a.z, x + .001);
  float core = exp(-pow(y / max(.004, wdt * .16), 2.)); float body = y > 0. ? exp(-y / max(.004, wdt)) : exp(-pow(y / max(.004, wdt * .2), 2.));
  float st = n1(vec2(x * .5 - u_time * .2, y * 1.4 + u_seed)); float tip = exp(-abs(x - u_a.x) * 36.) * step(.01, 1. - u_a.x);
  vec3 c = u_c0 * core * 2.2 + u_c1 * body * (.45 + st) + u_c2 * exp(-abs(y - wdt * u_a.w) / max(.004, wdt * .5)) * .6 * u_a.w + u_c0 * tip * core * 3.;
  o = vec4(c * on, (core + body * .35) * u_b.x * on) * u_alpha; }`,

    // Total eclipse. a: disc px, corona, rotation, ignition 0..1; b.x diamond, b.y split offset px, b.z split angle, b.w darkness
    eclipse: `void main(){
  vec2 p = v_p; float si = 0.; if (u_b.y != 0.) { vec2 nn = vec2(-sin(u_b.z), cos(u_b.z)); si = sign(dot(p, nn)); p -= vec2(cos(u_b.z), sin(u_b.z)) * u_b.y * si + nn * si * abs(u_b.y) * .22; }
  float r = length(p), R = u_a.x, an = atan(p.y, p.x) / TAU + u_a.z; float x = (r - R) / R; float t = u_time;
  float st = n1(vec2(an * 3., .1 + t * .012)) * .75 + n1(vec2(an * 9., .4 - t * .02)) * .55 + n2(vec2(an * 23., .7)) * .22; st = pow(st, 1.7);
  float cor = exp(-max(0., x) * (3.3 - st * 1.5)) * st * 1.7 + exp(-max(0., x) * 9.) * .85; float rim = exp(-abs(x) * 46.) * 2.6;
  float prom = pow(n1(vec2(an * 5. + .2, x * .5 - t * .05)), 4.) * exp(-max(0., x) * 7.) * 6.;
  float body = smoothstep(R + 1.5, R - 1.5, r); vec2 dp = p - vec2(cos(-.72), sin(-.72)) * R;
  float dia = exp(-dot(dp, dp) / (R * R * .012)) * 4. + exp(-abs(dp.y) / (R * .012)) * exp(-abs(dp.x) / (R * .85)) * 1.5;
  vec3 c = (u_c1 * cor + mix(u_c1, u_c0, .6) * rim + u_c2 * prom) * u_a.w * u_a.y * (1. - body) + u_c0 * dia * u_b.x;
  c += u_c2 * body * (.02 + .05 * n1(p / 300. + .3)) * u_a.w; float dk = max(body, u_b.w * smoothstep(0., 1., 1.));
  o = vec4(c, dk) * u_alpha; }`,

    // A cast skill rendered as a sealed core. a: size, spin, unrest, cut side (-1/0/1); b: cut angle, dissolve
    orb: `void main(){
  vec2 p = v_uv * 2. - 1.; float t = u_time; vec2 nn = vec2(-sin(u_b.x), cos(u_b.x)); float side = dot(p, nn);
  if (u_a.w != 0. && side * u_a.w < 0.) { o = vec4(0.); return; }
  float r = length(p), an = atan(p.y, p.x) / TAU; float n = fbm(vec2(an * 2. + r * .7 - t * .12, r * .5 - t * .2) + u_seed);
  float ball = smoothstep(.52, .47, r + (n - .5) * u_a.z * .22); float shell = exp(-pow((r - .47) / .045, 2.)) * 1.5;
  float a1 = exp(-pow((r - .72 - .02 * sin(an * TAU * 3. + t * 2.)) / .016, 2.)) * step(.5, fract(an * 3. + t * u_a.y * .2)); float a2 = exp(-pow((r - .84) / .009, 2.)) * step(.3, fract(an * 8. - t * u_a.y * .13));
  float in1 = pow(n, 1.6) * ball; float cut = u_a.w != 0. ? exp(-abs(side) * 34.) * step(r, .9) * 1.8 : 0.;
  float ds = smoothstep(u_b.y - .12, u_b.y + .02, n1(p * .7 + u_seed) + .02); float burn = exp(-abs(n1(p * .7 + u_seed) - u_b.y) * 26.) * step(.01, u_b.y);
  vec3 c = u_c1 * in1 * 1.7 + u_c0 * pow(in1, 3.) * 2.2 + mix(u_c1, u_c0, .5) * shell + u_c1 * (a1 + a2) * 1.2 + u_c0 * cut; float al = ball * .75;
  o = vec4(c * ds + u_c0 * burn * (ball + shell) * 1.5, al * ds) * u_alpha; }`,

    // Bolted steel plate. a: corner px, bevel px, brushed amount, heat; b.x bolts, b.y warning stripe; c: seam side (-1 top edge, 1 bottom edge)
    plate: `void main(){
  float d = box(v_p, u_rect.zw * .5 - 1., u_a.x); float m = smoothstep(1., -1., d); if (m < .01) { o = vec4(0.); return; }
  float br = n1(vec2(v_p.x / 900., v_p.y / 26.) + u_seed) * .6 + h1(vec2(v_p.x / 2200., v_p.y / 260.)) * .4; float bev = smoothstep(-u_a.y, 0., d);
  vec2 g = normalize(vec2(box(v_p + vec2(1., 0.), u_rect.zw * .5, u_a.x) - box(v_p - vec2(1., 0.), u_rect.zw * .5, u_a.x), box(v_p + vec2(0., 1.), u_rect.zw * .5, u_a.x) - box(v_p - vec2(0., 1.), u_rect.zw * .5, u_a.x)) + .0001);
  float lt = dot(g, normalize(vec2(-.55, -.85))); float sheen = pow(.5 + .5 * sin(v_uv.x * 3.1 + v_uv.y * 1.4 + u_time * .9), 6.);
  vec3 c = mix(u_c2, u_c1, .35 + br * u_a.z * .75 + sheen * .28); c += u_c0 * bev * max(0., lt) * .9; c *= 1. - bev * max(0., -lt) * .65;
  vec2 bq = abs(v_p) - (u_rect.zw * .5 - 9.); float bolt = smoothstep(3.4, 2.4, length(bq)) * u_b.x; c = mix(c, u_c0 * (.55 + .4 * dot(normalize(bq + .001), vec2(-.5, -.8))), bolt);
  float str = step(.5, fract((v_p.x + v_p.y) / 15.)) * smoothstep(8., 6., abs(v_p.y - u_c.x * (u_rect.w * .5 - 8.))) * u_b.y; c = mix(c, u_c0 * vec3(1., .74, .2), str * .75);
  float seam = exp(-abs(v_p.y - u_c.x * u_rect.w * .5) / 5.) * u_a.w; c += u_c0 * seam;
  o = vec4(c * m, m) * u_alpha; }`,

    // Straight sword, tip at +x. a: heat, glint 0..1, blood 0..1, _
    blade: `void main(){
  float L = u_rect.z, x = v_uv.x, y = v_p.y, H = u_rect.w * .5; float hilt = .2;
  float bw = H * .34 * smoothstep(1., .82, x) * mix(1.08, .86, x); float bl = smoothstep(1., -1., abs(y) - bw) * smoothstep(hilt - .002, hilt + .002, x);
  float cy = y / max(bw, .5); float face = cy < 0. ? .74 : .4; float br = n1(vec2(x * 1.3, y / 90.) + u_seed); float ful = smoothstep(.3, .2, abs(cy)) * smoothstep(.72, .6, x);
  vec3 st = u_c1 * (face + br * .22 - ful * .24) + u_c0 * exp(-pow((abs(cy) - .93) * 9., 2.)) * .85; st += u_c0 * exp(-pow((x - u_a.y * 1.5 + .2 + cy * .05) * 17., 2.)) * 1.5;
  st = mix(st, u_c2 * (.7 + br), smoothstep(1. - u_a.z, 1. - u_a.z + .22, x + (n1(vec2(x * 4., y / 60.)) - .5) * .2) * .9);
  float gx = (x - hilt) * L; float guard = smoothstep(1., -1., box(vec2(gx, y), vec2(4.5, H * .86), 3.)); float grip = smoothstep(1., -1., box(v_p - vec2(L * (.1 - .5), 0.), vec2(L * .085, H * .17), 4.)); float pom = smoothstep(1., -1., length(v_p - vec2(L * -.485, 0.)) - H * .25);
  vec3 gd = mix(vec3(.2, .13, .06), vec3(1., .82, .42), sat(.5 - y / H * .7)); vec3 gp = vec3(.12, .05, .07) * (1. + .8 * step(.5, fract(gx / 7.)));
  vec3 c = st; float m = bl; c = mix(c, gp, grip); m = max(m, grip); c = mix(c, gd, max(guard, pom)); m = max(m, max(guard, pom));
  float gl = exp(-max(0., abs(y) - bw) / 7.) * smoothstep(hilt, hilt + .05, x) * smoothstep(1.02, .9, x) * u_a.x;
  o = vec4(c * m + u_c2 * gl, m) * u_alpha; }`,

    // Ring gate used as a vault mouth. a: open 0..1, ring px, spin, depth; b.x tick count
    portal: `void main(){
  float r = length(v_p), an = atan(v_p.y, v_p.x) / TAU, R = u_a.y; float t = u_time; float hole = smoothstep(R * u_a.x, R * u_a.x - 3., r);
  float ring = smoothstep(R * .16, R * .12, abs(r - R * 1.1)) * smoothstep(0., .4, u_a.x); float tk = step(.5, fract(an * u_b.x + t * u_a.z * .1)); float gr = exp(-pow((r - R * 1.1) / (R * .05), 2.));
  float lt = .5 + .5 * cos((an + .32) * TAU); vec3 metal = mix(u_c2, u_c1, .25 + lt * .8) * (.7 + .5 * tk) + u_c0 * gr * .55;
  float depth = pow(sat(r / max(1., R * u_a.x)), 3.); float swirl = n1(vec2(an * 2. + r / R * .6 - t * .1, r / R * .35 - t * .2)); vec3 dp = u_c1 * (depth * .9 + swirl * .35) * u_a.w;
  float glow = exp(-max(0., r - R * 1.2) / (R * .3)) * .4 * u_a.x * step(R * .9, r) * smoothstep(1., .7, length(v_uv * 2. - 1.));
  o = vec4(metal * ring + dp * hole * (1. - ring) + u_c1 * glow * (1. - ring), max(ring, hole)) * u_alpha; }`,

    // Vision cone or searchlight from the quad's left edge. a: spread, intensity, stripes, softness
    cone: `void main(){
  float x = v_uv.x; float y = (v_uv.y * 2. - 1.); float w = mix(.03, 1., x) * u_a.x; float e = smoothstep(w, w * (1. - u_a.w), abs(y));
  float n = n1(vec2(x * .3 - u_time * .12, y / max(.02, w) * .4 + u_seed)); float s = .65 + .35 * sin(x * 60. - u_time * 16.) * u_a.z;
  float a = e * smoothstep(1., .55, x) * smoothstep(0., .05, x) * (.35 + n * .9) * s; o = vec4(mix(u_c1, u_c0, a * .5) * a * u_a.y, a * .1) * u_alpha; }`,

    // Radial danger spikes. a: inner px, outer px, count, sharpness; b.x life 0..1, b.y arc centre, b.z arc width
    spikes: `void main(){
  float r = length(v_p), an = atan(v_p.y, v_p.x) / TAU; float k = an * u_a.z; float id = floor(k); float rnd = hash1(vec2(id, u_seed)); float f = abs(fract(k + (rnd - .5) * .3) - .5) * 2.;
  float da = abs(fract(an - u_b.y + .5) - .5); float arc = smoothstep(u_b.z, u_b.z * .35, da); float reach = (u_a.y - u_a.x) * (.4 + rnd * .6) * mix(.35, 1., arc);
  float grow = 1. - pow(1. - sat(u_b.x * 2.6), 3.); float tail = u_a.x + reach * smoothstep(.3, 1., u_b.x); float tip = u_a.x + reach * grow;
  float along = sat((r - tail) / max(1., tip - tail)); float wid = pow(1. - along, 1.25) * .8; float m = smoothstep(wid, wid - .16, f) * step(tail, r) * step(r, tip);
  float core = smoothstep(wid * .45, 0., f) * m; float fade = 1. - smoothstep(.62, 1., u_b.x);
  o = vec4((u_c1 * m * .95 + u_c0 * core * u_a.w) * arc * fade, m * .4 * arc * fade) * u_alpha; }`,

    // Procedural threat: a smoke body with burning eyes and a mouth. a: presence 0..1, eyes 0..1, mouth 0..1, lean; b.x heat
    dread: `float ell(vec2 p, vec2 r){ float k = length(p / r); return (k - 1.) * min(r.x, r.y); }
void main(){
  vec2 q = (v_uv * 2. - 1.); q.x *= u_rect.z / u_rect.w; float t = u_time; vec2 wp = vec2(n1(q * .28 + vec2(0., t * .09)), n1(q * .28 + vec2(.5, t * .11))) - .5; vec2 p = q + wp * .34;
  float hd = ell(p - vec2(0., -.2), vec2(.4, .5)); float sh = ell(p - vec2(0., .62), vec2(1.15, .55)); float hL = ell(rot(.5) * (p - vec2(-.36, -.68)), vec2(.09, .34)), hR = ell(rot(-.5) * (p - vec2(.36, -.68)), vec2(.09, .34));
  float d = min(min(hd, sh), min(hL, hR)); float f = fbm(q * .5 + vec2(0., t * .16) + wp * .5); float body = smoothstep(.2, -.12, d + (f - .5) * .62) * u_a.x; float rim = exp(-pow((d + (f - .5) * .5 - .02) / .07, 2.)) * u_a.x;
  vec2 e = vec2(abs(q.x) - .185, q.y + .22 + abs(q.x) * .34 - .06); float slit = max(abs(e.x) / .155, abs(e.y) / (.05 * u_a.y + .001) + abs(e.x) * 2.6); float eye = smoothstep(1., .62, slit) * step(.01, u_a.y); float eg = exp(-length(e * vec2(1., 1.7)) * 9.) * u_a.y;
  float mw = .3; float mx = q.x / mw; float my = q.y - .13 - mx * mx * -.06; float open = u_a.z * .2 * max(0., 1. - mx * mx); float teeth = (abs(fract(q.x * 13.) - .5) * 2.) * .07 * u_a.z; float mouth = smoothstep(.012, -.012, abs(my) - open + teeth) * step(abs(mx), 1.) * step(.02, u_a.z);
  vec3 c = u_c2 * body * (.4 + f * .5) + u_c1 * rim * (.55 + u_b.x) * (.5 + f); vec3 fire = mix(u_c1, u_c0, sat(eye * 1.2)) ; c += fire * eye * 2.6 + u_c1 * eg * 1.5 + mix(u_c1, u_c0, .45) * mouth * 1.9 + u_c1 * exp(-abs(my) * 9.) * step(abs(mx), 1.2) * u_a.z * .5;
  float sideF = smoothstep(1., .72, abs(v_uv.x * 2. - 1.)) * smoothstep(0., .1, v_uv.y) * smoothstep(1., .82, v_uv.y);
  o = vec4(c, body * .92) * sideF * u_alpha; }`,

    // Textured label. a: reveal 0..1, burn 0..1, shine 0..1, glow; b: cut angle, cut shift px, cut side; c.x solidity, c.y dark halo
    text: `void main(){
  vec2 uv = v_uv; vec2 p = v_p;
  if (u_b.z != 0.) { vec2 nn = vec2(-sin(u_b.x), cos(u_b.x)); if (dot(p, nn) * u_b.z < 0.) { o = vec4(0.); return; } }
  vec4 tx = texture(u_tex, uv); vec2 bd = smoothstep(vec2(0.), vec2(.11, .2), uv) * smoothstep(vec2(1.), vec2(.89, .8), uv); tx.g *= bd.x * bd.y; float n = n1(p / 170. + u_seed); float rv = smoothstep(uv.x - .12, uv.x + .02, u_a.x * 1.14); float ds = u_a.y > 0. ? smoothstep(u_a.y - .02, u_a.y + .02, n * .8 + (1. - uv.y) * .22) : 1.; float ember = u_a.y > 0. ? exp(-abs(n * .8 + (1. - uv.y) * .22 - u_a.y) * 30.) : 0.;
  float fill = tx.r * ds; vec3 base = mix(u_c0, u_c1, smoothstep(.18, .86, uv.y)); float sh = exp(-pow((uv.x - u_a.z * 1.5 + .25 + (uv.y - .5) * .18) * 9., 2.));
  float edge = sat(tx.b - tx.r * .85); vec3 c = base * fill + vec3(1.) * sh * fill * .9 + u_c2 * tx.g * u_a.w * ds + u_c0 * ember * tx.r * 2.4 + u_c2 * edge * .35 * ds;
  o = vec4(c, max((fill + edge * .55 * ds) * u_c.x, sat(tx.g * 1.35 + edge) * u_c.y * ds)) * rv * u_alpha; }`,

    // Rubber stamp. a: ink 0..1, wear; b.x frame px
    stamp: `void main(){
  vec4 tx = texture(u_tex, v_uv); float w = n1(v_p / 120. + u_seed) * .7 + h1(v_p / 330. + u_seed) * .3; float wear = smoothstep(u_a.y - .1, u_a.y + .16, w); float d = abs(box(v_p, u_rect.zw * .5 - u_b.x - 3., 7.)); float fr = smoothstep(u_b.x, u_b.x - 1.6, d) + smoothstep(1.6, .4, abs(d - u_b.x - 3.5)) * .8; float m = sat(tx.r + fr) * wear * u_a.x;
  o = vec4(mix(u_c1, u_c0, w * .5) * m, m * .92) * u_alpha; }`,

    // Slot reel: a vertical strip of card faces. a: scroll, blur, strip count, brightness; b.x corner px
    reel: `void main(){
  float m = smoothstep(1., -1., box(v_p, u_rect.zw * .5, u_b.x)); vec3 c = vec3(0.); float cnt = u_a.z;
  for (int i = 0; i < 7; i++) { float k = (float(i) / 6. - .5) * u_a.y; float y = (v_uv.y + u_a.x + k); c += textureGrad(u_tex, vec2(v_uv.x, fract(y / cnt)), vec2(.004, 0.), vec2(0., .004 / cnt)).rgb; }
  c /= 7.; float cyl = 1. - pow(abs(v_uv.y * 2. - 1.), 2.6) * (.18 + min(.6, u_a.y * 1.4)); c *= cyl * u_a.w; c += u_c0 * exp(-abs(v_uv.y - .5) * 24.) * .1;
  o = vec4(c * m, m) * u_alpha; }`,

    // Horizontal gleam band. a: intensity, core px, length falloff, ripple
    bar: `void main(){
  float x = v_uv.x * 2. - 1., y = v_p.y; float f = exp(-abs(x) * u_a.z) * smoothstep(1., .92, abs(x)); float n = n1(vec2(v_p.x / 520. - u_time * .3, u_seed)); float w = u_a.y * (1. + (n - .5) * u_a.w);
  float core = exp(-pow(y / max(.4, w * .35), 2.)); float g = exp(-abs(y) / (w * 2.4)); o = vec4((u_c0 * core * 1.7 + u_c1 * g * .8) * f * u_a.x, core * .35 * f) * u_alpha; }`,

    // Rotating dial of light. a: radius px, sweep 0..1, ticks, spin; b.x ring px, b.y intensity, b.z start angle
    dial: `void main(){
  float r = length(v_p), an = fract(atan(v_p.x, -v_p.y) / TAU + 1. - u_b.z); float on = smoothstep(u_a.y, u_a.y - .015, an); float ring = exp(-pow((r - u_a.x) / u_b.x, 2.)); float head = exp(-abs(an - u_a.y) * 55.) * ring * step(.001, u_a.y) * step(u_a.y, .999);
  float ta = fract(an * u_a.z + u_time * u_a.w); float tick = smoothstep(.16, .06, abs(ta - .5) * 2. - .0) * exp(-pow((r - u_a.x * 1.17) / (u_b.x * 1.5), 2.)); float base = exp(-pow((r - u_a.x) / (u_b.x * .5), 2.)) * .16;
  vec3 c = u_c1 * (ring * on + base + tick * .55 * on) + u_c0 * (exp(-pow((r - u_a.x) / (u_b.x * .4), 2.)) * on * .9 + head * 2.); o = vec4(c * u_b.y, ring * on * .2) * u_alpha; }`,
    // A plum blossom seen from the front: five pale petals, five deep ones between them, stamens with gold heads.
    // a: open 0 (a bud)..1, let go 0..1, extra light; b: the plate it sits behind (centre, size), 0 none. c0 pale, c1 deep, c2 gold
    blossom: `const vec3 L = vec3(-.42, -.62, .66);
void leaf(inout vec4 s, vec2 p, float an, float d, vec2 r, float point, vec3 tip, vec3 base, float px){
  vec2 q = rot(an) * p; float x = (q.x - d) / r.x; float wide = r.y * (1. - point * .8 * clamp(x, -1., 1.)); float y = q.y / wide; float pw = mix(2., 1.45, point * 2. * sat(x)); float l = pow(pow(abs(x), pw) + pow(abs(y), pw), 1. / pw); float e = px / r.y * 1.2;
  float m = smoothstep(1. + e, 1. - e, l); s.rgb *= 1. - vec3(.38, .55, .5) * exp(-max(0., l - 1.) * 7.) * (1. - m);
  float along = sat(q.x / (d + r.x)); float vein = pow(.5 + .5 * cos(y / (.35 + along * .65) * 15.), 2.) * smoothstep(.12, .5, along) * smoothstep(1., .8, l);
  vec3 n = normalize(vec3(rot(-an) * vec2(-x * .55, -y * .5), 1.)); float lit = .56 + .62 * sat(dot(n, L));
  vec3 c = mix(base, tip, smoothstep(.05, .88, along)) * lit; c *= 1. - vec3(.05, .24, .17) * vein; c += tip * .24 * smoothstep(.7, .98, l) * smoothstep(.35, .9, along);
  s = vec4(c * m, m) + s * (1. - m); }
void main(){
  vec2 p = (v_uv * 2. - 1.) * 1.12; float px = 2.24 / u_rect.z, k = u_a.x, g = u_a.y; vec4 s = vec4(0.);
  for (int i = 0; i < 5; i++) { float j = float(i), h = sat(k * 1.4 - .14 - mod(j * 2., 5.) * .05); h *= h * (3. - 2. * h); if (h > 0.) leaf(s, p, (j / 5. - .25) * TAU - (1. - h) * .9 + g * (1. - j * .4), mix(.06, .53, h) + g * .3, vec2(mix(.12, .43, h), mix(.16, .45, h)) * (1. - g * .45), 0., u_c0, mix(u_c0, u_c1, .8), px); }
  for (int i = 0; i < 5; i++) { float j = float(i), h = sat(k * 1.4 - .3 - mod(j * 2., 5.) * .04); h *= h * (3. - 2. * h); if (h > 0.) leaf(s, p, (j / 5. - .15) * TAU - (1. - h) * 1.1 - g * .5, mix(.05, .33, h) + g * .2, vec2(mix(.1, .34, h), mix(.12, .215, h)) * (1. - g * .5), .5, mix(u_c1, u_c0, .3), u_c1 * .62, px); }
  float st = sat(k * 2.2 - 1.2) * (1. - g); if (st > 0.) {
    float id = mod(floor(atan(p.y, p.x) / TAU * 15. + .5) + 15., 15.); vec2 hs = hash2(vec2(id, 3.7)); float an = (id + (hs.x - .5) * .3) / 15. * TAU, len = (.2 + .2 * hs.y) * st; vec2 q = rot(an) * p;
    float f = smoothstep(.017 + px * .7, .017 - px * .7, abs(q.y)) * step(0., q.x) * smoothstep(len + px, len - px, q.x); s.rgb = mix(s.rgb, u_c2 * .9 * s.a, f);
    vec2 w = (q - vec2(len, 0.)) / .05; float hr = length(w), hm = smoothstep(1. + px / .05, 1. - px / .05, hr); vec3 hn = vec3(rot(-an) * w, sqrt(max(0., 1. - hr * hr))); float hl = sat(dot(hn, L));
    s = vec4(u_c2 * (.4 + 1.1 * hl + pow(hl, 12.) * 1.3) * hm, hm) + s * (1. - hm); float cr = length(p) / .075; float cm = smoothstep(1. + px / .075, 1. - px / .075, cr); s = vec4(mix(u_c1 * .35, u_c2, sat(.75 - cr * .6)) * cm, cm) + s * (1. - cm); }
  float bud = 1. - smoothstep(.16, .46, k); if (bud > 0.) { float br = mix(.2, .34, sat(k * 2.6)); vec2 w = p / br; float r = length(w), bm = smoothstep(1. + px / br, 1. - px / br, r) * bud; vec3 n = vec3(w, sqrt(max(0., 1. - r * r))); float d = sat(dot(n, L));
    s = vec4(u_c1 * (.22 + .95 * d) + u_c0 * pow(d, 14.) * .9, 1.) * bm + s * (1. - bm); }
  float behind = u_b.z > 0. ? smoothstep(-.6, .8, box(v_w - u_b.xy, u_b.zw * .5, u_b.w * .5)) : 1.; o = vec4(s.rgb * (1. + u_a.z), s.a) * (1. - g * g) * behind * u_alpha; }`,
  };

  // Ribbon materials: v_uv.x runs 0..1 along the ribbon, v_uv.y is -1..1 across.
  // v_s = (distance along in px, half width in px).
  const RIBBONS = {
    // a: flow, noise, core power, taper (0 none, 1 both ends)
    energy: `void main(){
  float y = v_uv.y, x = v_uv.x; float tp = mix(1., pow(sin(PI * sat(x)), .6), u_a.w); float n = n1(vec2(v_s.x / 420. - u_time * u_a.x, y * .22 + u_seed)); float n2_ = n1(vec2(v_s.x / 170. - u_time * u_a.x * 1.7, y * .4));
  float w = max(.05, tp * (.45 + n * .8)); float b = exp(-pow(y / w, 2.) * 2.2) * mix(1., n2_ * 1.7, u_a.y); float core = exp(-pow(y / (w * .22), 2.)) * u_a.z; o = vec4((u_c1 * b + u_c0 * core) * tp, (b * .25 + core * .4) * tp) * u_alpha; }`,

    // Forked electricity. a: core power, halo, flicker
    bolt: `void main(){
  float y = v_uv.y; float fl = .72 + .28 * sin(u_time * 90. + v_uv.x * 9.) * u_a.z; float core = exp(-y * y * 90.); float mid = exp(-y * y * 14.); float halo = exp(-abs(y) * 3.4) * smoothstep(1., .5, abs(y)); float e = smoothstep(0., .02, v_uv.x) * smoothstep(1., .97, v_uv.x);
  o = vec4((u_c0 * core * u_a.x * 1.6 + u_c1 * (mid * .9 + halo * u_a.y)) * fl, core * .5) * e * u_alpha; }`,

    // Iron chain, alternating face-on and edge-on links. a: heat, drawn length 0..1, link pitch in half widths; b.x wear
    chain: `float lk(vec2 p, float L, float R, float th){ p.x = max(0., abs(p.x) - L); return abs(length(p) - R) - th; }
void main(){
  if (v_uv.x > u_a.y) { o = vec4(0.); return; }
  float W = v_s.y, P = W * u_a.z; float x = v_s.x, y = v_uv.y * W; float a = mod(x, P * 2.) - P; vec2 pa = vec2(a, y);
  float dA = lk(pa, P * .34, W * .56, W * .19); float b = mod(x + P, P * 2.) - P; float dB = box(vec2(b, y), vec2(P * .62, W * .17), W * .16);
  float mA = smoothstep(.9, -.9, dA), mB = smoothstep(.9, -.9, dB); float th = W * .19; float nA = sat(1. - abs(dA + th) / th), nB = sat(1. - abs(y) / (W * .17));
  float n = n1(vec2(x / 130., y / 60.) + u_seed); float ltA = .3 + .8 * nA * sat(.75 - y / W * .8) + pow(nA, 8.) * .55; float ltB = .3 + .75 * nB * sat(.7 - y / W) + pow(nB, 8.) * .5;
  vec3 mtl = mix(u_c2, u_c1, .5 + n * .6 * u_b.x); vec3 cA = mtl * ltA, cB = mtl * ltB * .85; vec3 c = mix(cB * mB, cA, mA); float m = max(mA, mB);
  float cut = smoothstep(u_a.y, u_a.y - .015, v_uv.x); float heat = exp(-abs(v_uv.x - u_a.y) * 9.) * u_a.x; c += u_c0 * heat * m * 1.4 + u_c0 * u_a.x * m * .1;
  o = vec4(c * m, m) * cut * u_alpha; }`,

    // Hair-thin drawn thread. a: draw 0..1, tail 0..1, glow, twist
    thread: `void main(){
  float x = v_uv.x, y = v_uv.y; float on = smoothstep(u_a.x + .004, u_a.x - .02, x) * smoothstep(u_a.y - .02, u_a.y + .02, x); float head = exp(-abs(x - u_a.x) * 40.) * step(.002, u_a.x) * step(u_a.x, .998); float tw = .72 + .28 * sin(v_s.x / 7. * u_a.w);
  float core = exp(-y * y * 46.) * tw; float g = exp(-abs(y) * 4.2) * smoothstep(1., .5, abs(y)); o = vec4((u_c0 * core * 1.2 + u_c1 * g * u_a.z) * on + u_c0 * head * exp(-y * y * 9.) * 1.6, core * on * .5) * u_alpha; }`,

    // Braided cable. a: draw 0..1, heat, braid
    cable: `void main(){
  float x = v_uv.x, y = v_uv.y; float on = step(x, u_a.x); float r = sqrt(max(0., 1. - y * y)); float br = .6 + .4 * sin((v_s.x / v_s.y) * u_a.z + asin(clamp(y, -1., 1.)) * 2.); float m = smoothstep(1., .86, abs(y)); float lt = sat(.28 + r * .55 - y * .42) * br + pow(sat(1. - abs(y + .32) * 2.6), 6.) * .5;
  float hd = exp(-abs(x - u_a.x) * 16.) * u_a.y; o = vec4((mix(u_c2, u_c1, lt) + u_c0 * hd) * m, m) * on * u_alpha; }`,

    // Laser line. a: draw, core, halo, scan
    laser: `void main(){
  float x = v_uv.x, y = v_uv.y; float on = smoothstep(u_a.x + .002, u_a.x - .006, x); float core = exp(-y * y * 160.) * u_a.y; float g = exp(-abs(y) * 5.) * smoothstep(1., .4, abs(y)) * u_a.z; float p = .75 + .25 * sin(v_s.x / 9. - u_time * 40.) * u_a.w; float hd = exp(-abs(x - u_a.x) * 70.) * exp(-y * y * 12.) * step(u_a.x, .995);
  o = vec4((u_c0 * core * 1.5 + u_c1 * g) * on * p + u_c0 * hd * 2., core * .3 * on) * u_alpha; }`,

    // Speed smear behind something that moved. a: head opacity
    smear: `void main(){ float x = v_uv.x, y = v_uv.y; float b = pow(x, 1.6) * smoothstep(1., .72, abs(y)); float n = n1(vec2(v_s.x / 700. + u_seed, y * .55)); o = vec4(mix(u_c1, u_c0, x * .5) * b * (.35 + n * .9) * u_a.x, b * .12 * u_a.x) * u_alpha; }`,
    // Bark of an old bough, lit from above wherever it turns. a: drawn length 0..1, rim light, soft start 0..1;
    // b: the plate it passes behind (centre, size), 0 none. c0 rim, c1 bark, c2 shade
    bough: `void main(){
  float W = v_s.y; vec2 g = vec2(dFdx(v_uv.y), -dFdy(v_uv.y)); g /= max(length(g), 1e-5); float n = n1(vec2(v_s.x / 210., u_seed)) - .5, f = n1(vec2(v_s.x / 90., v_uv.y * .05 + u_seed * 3.1));
  float y = v_uv.y / (.72 + n * .5); float e = .8 / W; float m = smoothstep(1. + e, 1. - e, abs(y)) * smoothstep(u_a.x + .003, u_a.x - .012, v_uv.x) * smoothstep(0., max(.001, u_a.z), v_uv.x);
  y = clamp(y, -1., 1.); vec3 N = normalize(vec3(g * y, sqrt(1. - y * y) + .12)); float d = sat(dot(N, normalize(vec3(-.35, -.78, .45)))); vec3 c = mix(u_c2, u_c1, d) * (.55 + .9 * f) + u_c0 * pow(d, 5.) * u_a.y;
  float behind = u_b.z > 0. ? smoothstep(-.6, .8, box(v_w - u_b.xy, u_b.zw * .5, u_b.w * .5)) : 1.; o = vec4(c * m, m) * behind * u_alpha; }`,
  };

  // Instanced particle sprites. v_q is the sprite space, v_k the shape id.
  const PARTICLE_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_q;
layout(location=1) in vec4 i0; layout(location=2) in vec4 i1; layout(location=3) in vec4 i2; layout(location=4) in vec4 i3;
layout(location=5) in vec4 i4; layout(location=6) in vec4 i5; layout(location=7) in vec4 i6;
uniform float u_t; uniform vec2 u_vp, u_off; uniform vec4 u_fade;
out vec2 v_q; out vec4 v_col; flat out vec4 v_k; out float v_age;
// kind 0 ballistic, 1 bezier path, 2 spiral orbit
vec2 at(float age){
  float kind = mod(i0.w, 8.); float u = clamp(age / i0.y, 0., 1.);
  if (kind < .5) { float k = max(i2.z, .001); return i1.xy + i1.zw * (1. - exp(-k * age)) / k + vec2(0., .5 * i2.w * age * age) + vec2(sin(age * 7. + i0.z * 40.), cos(age * 5.3 + i0.z * 70.)) * i6.y * u; }
  if (kind < 1.5) { float e = pow(u, i2.z); vec2 p = mix(mix(i1.xy, i1.zw, e), mix(i1.zw, i2.xy, e), e); vec2 d = normalize(i2.xy - i1.xy + .001); return p + vec2(-d.y, d.x) * sin(u * 3.1416 * (1. + floor(i0.z * 3.))) * i6.y * (i0.z - .5) * 2. + vec2(0., i2.w * u * (1. - u)); }
  float e = pow(u, i2.w); float r = mix(i1.x, i2.x, e); float a = i1.y + i2.z * 6.2831853 * pow(u, 1.7); return i1.zw + vec2(cos(a), sin(a) * i2.y) * r;
}
void main(){
  float age = u_t - i0.x; float u = age / i0.y; if (age < 0. || u > 1.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 p = at(age) + u_off; float s = mix(i3.x, i3.y, u); vec2 q = a_q; vec2 l;
  if (i3.z > 0.) { vec2 v = (at(age + .006) - at(max(0., age - .006))) / .012; float sp = length(v); vec2 d = sp > .5 ? v / sp : vec2(1., 0.); float len = s + sp * i3.z; l = d * q.x * len + vec2(-d.y, d.x) * q.y * s; p -= d * (len - s) * .8; }
  else { float a = i6.z + i3.w * age; float c = cos(a), n = sin(a); l = vec2(q.x * c - q.y * n, q.x * n + q.y * c) * s; }
  vec2 n = (p + l) / u_vp * 2. - 1.; gl_Position = vec4(n.x, -n.y, 0., 1.);
  float f = smoothstep(0., max(.0001, u_fade.x), u) * (1. - smoothstep(u_fade.y, 1., u)); vec4 c = mix(i4, i5, u);
  v_q = q; v_col = vec4(c.rgb * c.a, i6.x) * f * u_fade.z; v_k = vec4(floor(i0.w / 8.), i0.z, i6.w, i6.z + i3.w * age); v_age = age; }`;

  const PARTICLE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_q; in vec4 v_col; flat in vec4 v_k; in float v_age; uniform sampler2D u_noise, u_tex; out vec4 o;
float sat(float x){ return clamp(x, 0., 1.); }
void main(){
  vec2 q = v_q; float r = length(q); int k = int(v_k.x + .5); float a = 0.; vec3 c = v_col.rgb; float solid = v_col.a;
  if (k == 0) { a = max(0., exp(-r * r * 4.2) - .015); c += v_col.rgb * exp(-r * r * 26.) * 1.4; }
  else if (k == 1) { float w = 1. - abs(q.x); a = exp(-q.y * q.y * 9.) * sat(w * 2.2) * smoothstep(-1., .7, q.x); c += v_col.rgb * exp(-q.y * q.y * 60.) * smoothstep(.0, .8, q.x) * 2.; }
  else if (k == 2) { float s = v_k.y * 6.283; vec2 p = q; float d = max(dot(p, vec2(cos(s), sin(s))) - .42, max(dot(p, vec2(cos(s + 2.3), sin(s + 2.3))) - .3, dot(p, vec2(cos(s + 4.1), sin(s + 4.1))) - .5)); a = smoothstep(.03, -.03, d); float f = .45 + .75 * sat(dot(normalize(vec3(cos(v_k.w * 1.7), sin(v_k.w * 2.3), .8)), normalize(vec3(-.4, -.7, .7)))); c = c * f + v_col.rgb * smoothstep(-.13, 0., d) * 1.1; }
  else if (k == 3) { float n = texture(u_noise, q * .17 + v_k.y + v_age * .02).r; float n2 = texture(u_noise, q * .17 + v_k.y + v_age * .02 + .025).r; a = sat((n * 1.35 + (1. - r) - .82) * 1.5) * smoothstep(1., .45, r); c *= .55 + sat((n - n2) * 9. + .4) * .75; }
  else if (k == 4) { a = exp(-pow((r - .72) / .07, 2.)); }
  else if (k == 5) { a = exp(-abs(q.x) * 14.) * exp(-abs(q.y) * 3.) + exp(-abs(q.y) * 14.) * exp(-abs(q.x) * 3.) + exp(-r * r * 40.) * 1.5; a *= smoothstep(1., .5, r); }
  else if (k == 6) { vec2 b = abs(q); a = step(max(b.x, b.y), .7); c *= .8 + .4 * step(max(b.x, b.y), .45); }
  else if (k == 7) { float g = v_k.z; vec2 cell = vec2(mod(g, 8.), floor(g / 8.)); a = texture(u_tex, (cell + clamp(q * .5 + .5, .02, .98)) / vec2(8., 4.)).r; }
  else if (k == 8) { float z = sqrt(max(0., 1. - r * r)); a = smoothstep(1., .9, r); vec3 n = vec3(q, z); c = c * (.35 + .75 * sat(dot(n, normalize(vec3(-.45, -.65, .6))))) + vec3(1., .8, .85) * pow(sat(dot(n, normalize(vec3(-.3, -.5, .8)))), 30.) * .9; }
  else if (k == 9) { float fl = abs(cos(v_k.w * 1.6 + v_age * 5.)); vec2 p = vec2(q.x / max(.12, fl), q.y); float d = length(p * vec2(1., 1.5)) - .62 + (texture(u_noise, q * .2 + v_k.y).r - .5) * .5; a = smoothstep(.04, -.04, d); c *= .55 + .6 * fl; }
  else if (k == 11) { float fl = cos(v_k.w * 1.7 + v_age * 3.4); vec2 p = vec2(q.x / max(.2, abs(fl)), q.y * 1.08); float l = length(vec2(p.x / (.78 - p.y * .2), p.y)); a = smoothstep(1., .84, l); c *= (.5 + .55 * abs(fl)) * (.72 + .45 * sat(.55 - p.y * .6)) * (1. - .14 * pow(.5 + .5 * cos(p.x * 17.), 2.)); }
  else { // chip: a short lit cylinder seen at the current flip angle
    float ph = v_k.w; float cs = cos(ph), th = .3 * abs(sin(ph)); float ay = max(.1, abs(cs)); vec2 top = vec2(q.x, (q.y + th * .5) / ay) / .86; vec2 bot = vec2(q.x, (q.y - th * .5) / ay) / .86; float rt = length(top), rb = length(bot);
    float side = max(step(abs(q.x), .86) * step(-th * .5, q.y) * step(q.y, th * .5), smoothstep(1., .97, rb)); float mt = smoothstep(1., .96, rt); a = max(mt, side); float an = atan(top.y, top.x) / 6.2831853;
    float notch = step(.7, rt) * step(.5, fract(an * 6. + .25)); float inl = smoothstep(.05, .02, abs(rt - .62)); vec3 base = v_col.rgb; vec3 tc = mix(base, vec3(.95, .93, .86) * max(max(base.r, base.g), base.b), notch * .9); tc = mix(tc, vec3(1.) * max(base.r, max(base.g, base.b)), inl * .5); tc *= .7 + .4 * sat(-top.y * .5 + .5); tc += base * smoothstep(.3, .0, abs(rt - .28)) * .35;
    float sn = step(.5, fract(q.x * 2.6 + .3)); vec3 sc = mix(base * .42, vec3(.75, .73, .7) * max(base.r, max(base.g, base.b)), sn * .8) * (.55 + .5 * sat(.8 - abs(q.x))); c = mix(sc, tc, mt); }
  o = vec4(c * a, a * solid); }`;

  const CARD_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_q;
uniform vec2 u_vp, u_off; uniform vec4 u_rect; uniform vec4 u_rot; uniform vec4 u_bend;
out vec2 v_uv; out vec2 v_p; out vec3 v_n; out float v_side;
// u_rot: x tilt, y turn, z spin, lift px. u_bend: curl x, curl y, squash y, squash x
void main(){
  vec2 l = a_q * .5 * u_rect.zw * vec2(1. - u_bend.w, 1. - u_bend.z); v_p = a_q * .5 * u_rect.zw; float z = u_bend.x * a_q.x * a_q.x * u_rect.z * .5 + u_bend.y * a_q.y * a_q.y * u_rect.w * .5;
  vec3 p = vec3(l, z); vec3 n = normalize(vec3(-u_bend.x * a_q.x * 2., -u_bend.y * a_q.y * 2., 1.)); float c = cos(u_rot.x), s = sin(u_rot.x); p.yz = vec2(p.y * c - p.z * s, p.y * s + p.z * c); n.yz = vec2(n.y * c - n.z * s, n.y * s + n.z * c);
  c = cos(u_rot.y); s = sin(u_rot.y); p.xz = vec2(p.x * c + p.z * s, -p.x * s + p.z * c); n.xz = vec2(n.x * c + n.z * s, -n.x * s + n.z * c); c = cos(u_rot.z); s = sin(u_rot.z); p.xy = vec2(p.x * c - p.y * s, p.x * s + p.y * c); n.xy = vec2(n.x * c - n.y * s, n.x * s + n.y * c);
  float w = 1. - (p.z + u_rot.w) / 1100.; vec2 g = u_rect.xy + u_off + p.xy / w; vec2 nd = g / u_vp * 2. - 1.; gl_Position = vec4(vec2(nd.x, -nd.y) * w, 0., w); v_uv = a_q * .5 + .5; v_n = n; v_side = cos(u_rot.x) * cos(u_rot.y); }`;

  const CARD_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv; in vec2 v_p; in vec3 v_n; in float v_side; uniform sampler2D u_tex, u_tex2, u_noise; uniform vec4 u_rect; uniform float u_time, u_alpha, u_seed; uniform vec4 u_a, u_b, u_c, u_d; uniform vec3 u_c0, u_c1; out vec4 o;
float sat(float x){ return clamp(x, 0., 1.); }
float box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
// a: dissolve, brighten, grey, hologram; b: ink kept, glitch px, sheen pos, edge glow; c: cut angle, cut side, weave 0..1, block reveal 0..1; d.x additive ghost
void main(){
  if (u_c.y != 0.) { vec2 nn = vec2(-sin(u_c.x), cos(u_c.x)); if (dot(v_p, nn) * u_c.y < 0.) { o = vec4(0.); return; } }
  vec2 uv = v_uv; bool front = v_side >= 0.; if (!front) uv.x = 1. - uv.x; float gl = 0.;
  if (u_b.y > 0.) { float row = floor(uv.y * 26.); float g = texture(u_noise, vec2(row / 53., floor(u_time * 24.) * .037)).b; gl = (g - .5) * step(.62, g) * u_b.y / u_rect.z; uv.x += gl; }
  vec4 t = front ? texture(u_tex, uv) : texture(u_tex2, uv);
  if (u_b.y > 0.) { float s = u_b.y * .22 / u_rect.z; t.r = front ? texture(u_tex, uv + vec2(s, 0.)).r : t.r; t.b = front ? texture(u_tex, uv - vec2(s, 0.)).b : t.b; }
  float d = box(v_p, u_rect.zw * .5, .09 * u_rect.z); float m = smoothstep(.8, -.8, d); vec3 c = t.rgb;
  if (front && u_b.x < 1.) { float ink = 1. - smoothstep(.55, .92, min(c.r, min(c.g, c.b)) + abs(c.r - c.b) * -.2); float gone = smoothstep(u_b.x - .12, u_b.x + .06, texture(u_noise, uv * .55 + u_seed).r); c = mix(c, vec3(.969, .965, .988), ink * gone); }
  float lum = dot(c, vec3(.3, .59, .11)); c = mix(c, vec3(lum) * .72, u_a.z); float lt = .74 + .3 * sat(dot(normalize(v_n) * (front ? 1. : -1.), normalize(vec3(-.35, -.5, .85)))); c *= lt; c += vec3(1.) * exp(-pow((uv.x + uv.y * .45 - u_b.z * 2.) * 6., 2.)) * .4 * step(.001, u_b.z); c *= u_a.y;
  float al = m;
  if (u_a.w > 0.) { float sc = .78 + .22 * sin(v_p.y * 2.4 - u_time * 22.); float fl = .9 + .1 * sin(u_time * 71.); vec3 hc = (u_c0 * (lum * .95 + .07) + u_c1 * smoothstep(-5., 0., d) * 1.1) * sc * fl; c = mix(c, hc, u_a.w); al = mix(m, m * (.32 + lum * .3), u_a.w); }
  if (u_c.w < 1.) { vec2 cell = floor(uv * vec2(9., 13.)); float rr = texture(u_noise, cell / 41. + u_seed).b; float on = smoothstep(rr - .05, rr + .05, u_c.w * 1.1 - .05); float edgeB = on * (1. - on) * 4.; c = c * on + u_c0 * edgeB; al *= max(on, edgeB * .6); }
  if (u_c.z < 1.) { float th = max(step(fract(uv.x * 22.), .46), step(fract(uv.y * 30.), .46)); float row = smoothstep(uv.y - .02, uv.y + .02, u_c.z * 1.35 - .17 + (fract(uv.x * 11.) - .5) * .12); float fillW = smoothstep(uv.y + .1, uv.y + .3, u_c.z * 1.5 - .12); float w = row * mix(th, 1., fillW); c = mix(u_c0 * 1.3, c, fillW) * w + u_c0 * exp(-abs(uv.y - (u_c.z * 1.35 - .17)) * 28.); al *= max(w, .0); }
  if (u_a.x > 0.) { float n = texture(u_noise, v_p / 190. + u_seed).r * .8 + texture(u_noise, v_p / 60. + u_seed).r * .25; float k = n - u_a.x * 1.12 + .02; float keep = smoothstep(-.012, .012, k); float hot = exp(-max(0., k) * 26.) * keep; c = c * (1. - sat(hot * .9)) + mix(u_c1, u_c0, sat(hot * 1.4 - .35)) * hot * 2.4; al *= keep; }
  float glow = exp(-abs(d + 1.) / 2.6) * u_b.w; vec3 rc = c * al * m + u_c0 * glow * m; float ra = al; if (u_d.x > 0.) { rc = (u_c0 * (.3 + lum * .7)) * m * u_d.x; ra = 0.; }
  o = vec4(rc, ra) * u_alpha; }`;

  const QUAD_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_q; uniform vec2 u_vp, u_off; uniform vec4 u_rect; uniform float u_rotz; out vec2 v_uv, v_p, v_w, v_s;
void main(){ vec2 l = a_q * .5 * u_rect.zw; float c = cos(u_rotz), s = sin(u_rotz); vec2 w = u_rect.xy + vec2(l.x * c - l.y * s, l.x * s + l.y * c); v_p = l; v_uv = a_q * .5 + .5; v_w = w; v_s = vec2(0.); vec2 n = (w + u_off) / u_vp * 2. - 1.; gl_Position = vec4(n.x, -n.y, 0., 1.); }`;

  const RIBBON_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 a_r; layout(location=1) in vec2 a_l; uniform vec2 u_vp, u_off; out vec2 v_uv, v_p, v_w, v_s;
void main(){ v_uv = a_r.zw; v_p = a_r.xy; v_w = a_r.xy; v_s = a_l; vec2 n = (a_r.xy + u_off) / u_vp * 2. - 1.; gl_Position = vec4(n.x, -n.y, 0., 1.); }`;

  const SCREEN_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_q; out vec2 v_uv; void main(){ v_uv = a_q * .5 + .5; gl_Position = vec4(a_q, 0., 1.); }`;

  const POST = {
    down: `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_tex; uniform vec2 u_px; uniform float u_first; out vec4 o;
vec3 g(vec2 p){ vec3 c = texture(u_tex, p).rgb; if (u_first > .5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(.25, 1.1, l); c = min(c, vec3(6.)); } return c; }
void main(){ vec3 s = g(v_uv) * 4.; s += g(v_uv + u_px * vec2(-1., -1.)) + g(v_uv + u_px * vec2(1., -1.)) + g(v_uv + u_px * vec2(-1., 1.)) + g(v_uv + u_px * vec2(1., 1.)); o = vec4(s / 8., 1.); }`,
    up: `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_tex; uniform vec2 u_px; uniform float u_first; out vec4 o;
void main(){ vec3 s = texture(u_tex, v_uv + u_px * vec2(-2., 0.)).rgb + texture(u_tex, v_uv + u_px * vec2(2., 0.)).rgb + texture(u_tex, v_uv + u_px * vec2(0., 2.)).rgb + texture(u_tex, v_uv + u_px * vec2(0., -2.)).rgb;
  s += (texture(u_tex, v_uv + u_px * vec2(-1., 1.)).rgb + texture(u_tex, v_uv + u_px).rgb + texture(u_tex, v_uv + u_px * vec2(1., -1.)).rgb + texture(u_tex, v_uv - u_px).rgb) * 2.; o = vec4(s / 12. * u_first, 1.); }`,
    final: `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_tex, u_bloom; uniform vec4 u_a; out vec4 o;
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){ vec4 s = texture(u_tex, v_uv); vec3 b = texture(u_bloom, v_uv).rgb * u_a.x; vec3 c = s.rgb + b; c = vec3(1.) - exp(-c * u_a.y); c += (h(v_uv * 917.) - .5) / 255. * step(.002, c.r + c.g + c.b); o = vec4(max(c, 0.) * u_a.z, clamp(s.a, 0., 1.) * u_a.z); }`,
  };

  const SHAPES = Object.freeze({
    glow: 0,
    spark: 1,
    shard: 2,
    smoke: 3,
    ring: 4,
    glint: 5,
    pixel: 6,
    glyph: 7,
    drop: 8,
    ash: 9,
    chip: 10,
    petal: 11,
  });
  // Atlas order used by the "glyph" sprite. The engine paints this once.
  const GLYPHS = Object.freeze([..."0123456789♠♥♣♦×+−?AKQJ½¥◆✦01▲●■◇"]);

  // Every program a scene can ask for, commonest first, for warm-up while idle.
  const PROGRAMS = Object.freeze([
    ...Object.keys(POST).map((name) => `post:${name}`),
    "particles",
    "card",
    ...["glow", "ring", "flash", "dim", "halo", "text", "orb", "bar"].map((name) => `quad:${name}`),
    "ribbon:smear",
    ...Object.keys(QUADS)
      .filter((name) => !["glow", "ring", "flash", "dim", "halo", "text", "orb", "bar"].includes(name))
      .map((name) => `quad:${name}`),
    ...Object.keys(RIBBONS)
      .filter((name) => name !== "smear")
      .map((name) => `ribbon:${name}`),
  ]);

  return Object.freeze({
    PROGRAMS,
    HEADER,
    QUADS: Object.freeze(QUADS),
    RIBBONS: Object.freeze(RIBBONS),
    POST: Object.freeze(POST),
    QUAD_VERTEX,
    RIBBON_VERTEX,
    SCREEN_VERTEX,
    PARTICLE_VERTEX,
    PARTICLE_FRAGMENT,
    CARD_VERTEX,
    CARD_FRAGMENT,
    SHAPES,
    GLYPHS,
  });
});
