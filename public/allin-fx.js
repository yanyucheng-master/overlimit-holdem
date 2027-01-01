(function initAllInFx(root, factory) {
  const engine = root?.OverlimitSkillFxEngine || (typeof require === "function" ? require("./skill-fx-engine") : null);
  const cardArt = root?.OverlimitCardArt || (typeof require === "function" ? require("./card-art") : null);
  const api = factory(engine, cardArt);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.OverlimitAllInFx = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildAllInFx(engine, cardArt) {
  "use strict";

  /* The all-in shows that are drawn on the WebGL stage of the skill effects
   * (skill-fx-engine.js). Their still versions, for low quality or without WebGL, are in
   * allin-fx.css.
   *
   * A scene gets the whole screen for 1400 ms. The same rules apply as for skill scenes:
   * build everything once, then draw(t) from t alone. The page fades the last 170 ms.
   */
  const { clamp, lerp, ease, seg, env, pulse } = engine;

  const WORD = `float word(vec2 p, vec2 size){ vec2 q = p / size + .5; vec2 e = step(vec2(0.), q) * step(q, vec2(1.)); return textureLod(u_tex, q, 0.).r * e.x * e.y; }
vec3 wordAll(vec2 p, vec2 size){ vec2 q = p / size + .5; vec2 e = step(vec2(0.), q) * step(q, vec2(1.)); return textureLod(u_tex, q, 0.).rgb * e.x * e.y; }
`;

  // Same contract as the materials in skill-fx-art.js. u_tex is the lettering: R fill, G wide halo, B near halo.
  const MATERIALS = {
    // The table torn open across the middle, and the word coming up from the bottom of it.
    // a: half length of the tear px, open 0..1, half height px, tilt; b: word w h px, word scale, how far below its place px; c: word 0..1, dark over the table 0..1, flash 0..1, depth light 0..1; c0 deep light, c1 edge light, c2 rock
    allInRift: `${WORD}
float ragged(float x, float side, float k){
  float a = n1(vec2(x / 1500. + k * .37 + side * .21, .13 + k * .29 + side * .4)) - .5, b = n2(vec2(x / 620. + k * .53, side * .4 + .2 + k * .17)) - .5;
  float saw = abs(fract(x / 74. + a * 5. + k * .31) - .5) - .25, fine = abs(fract(x / 23. + b * 4. + side * .5) - .5) - .25;
  return a * 1.5 + b * .55 + saw * .34 + fine * .13; }
void main(){
  vec2 p = rot(u_a.w) * v_p; float L = u_a.x, H = u_a.z, side = p.y < 0. ? 0. : 1., t = u_time;
  float taper = pow(sat(1. - abs(p.x) / L), .6), wide = u_a.y * taper, rough = min(wide * 2.6, 1.);
  float y01 = abs(p.y) / H, h0 = H * (wide + ragged(p.x, side, 0.) * .34 * rough), s0 = abs(p.y) - h0, live = step(.001, wide), top = mix(1., smoothstep(-1., 1., s0), live); vec3 c = vec3(0.);
  if (top < 1.) {
    // Ledges of rock on the way down, the nearest first, so that what they hide is never worked out. Each is lit from below along its edge.
    float seen = 1.;
    for (int i = 1; i <= 5; i++) { float k = float(i), d = k / 6.; float h = H * (wide * (1. - d * .60) + ragged(p.x * (1. + d * .55), side, k) * .30 * rough); float s = abs(p.y) - h, body = smoothstep(-1., 1., s);
      if (body > 0.) { float grit = fbm(p / vec2(420., 260.) + k * .23); vec3 tint = mix(u_c1, u_c0, d * .95); c += seen * body * (u_c2 * (.10 + grit * .55) * (1. - d * .25) + tint * (exp(-max(s, 0.) / 2.2) * (.55 + d * .5) + exp(-max(s, 0.) / (26. - d * 10.)) * (.10 + d * .22) * (.5 + grit)) * u_c.w); }
      seen *= (1. - body) * (1. - .30 * smoothstep(-26., 0., s)); if (seen < .01) break; }
    vec3 deep = u_c0 * u_c0 * u_c0;
    if (seen > .01) {
      // The bottom: a far light under drifting haze.
      float fog = fbm(p / vec2(1500., 900.) + vec2(t * .05, -t * .16)), veil = pow(sat(fog * 1.5 - .12), 3.2); vec3 far = u_c2 * .05 + (deep * exp(-y01 * y01 * 8.) * (.16 + veil * 1.5) + u_c1 * u_c1 * exp(-y01 * y01 * 3.) * (.05 + veil * .55)) * u_c.w;
      vec2 sg = p / 38. + vec2(0., t * 9.), sh = hash2(floor(sg)); far += mix(u_c0, u_c1, sh.y) * step(.90, sh.x) * smoothstep(.13, .02, length(fract(sg) - .25 - sh * .5)) * .9 * u_c.w; c += far * seen;
    }
    // The word, still inside the tear: what closes over it, hides it.
    vec2 wp = (v_p - vec2(0., u_b.w)) / u_b.z;
    if (u_c.x > 0. && abs(wp.x) < u_b.x * .5 + 12. && abs(wp.y) < u_b.y * .5 + 4.) {
      vec2 split = vec2(2.6 + (1. - u_c.x) * 9., 0.); vec3 w = wordAll(wp, u_b.xy); float wl = word(wp - split, u_b.xy), wr = word(wp + split, u_b.xy);
      c *= 1. - sat(w.g * .9 + w.b) * .72 * u_c.x; c += (u_c0 * wl * (1. - w.r) + u_c1 * wr * (1. - w.r)) * 1.5 * u_c.x + u_c1 * w.g * .22 * u_c.x;
      if (w.r > 0.) { float low = sat(wp.y / u_b.y * 1.85 + .5), rimUp = sat(w.r - word(wp - vec2(0., 3.5), u_b.xy)), rimLow = sat(w.r - word(wp + vec2(0., 3.5), u_b.xy));
        vec3 face = mix(vec3(1.5, 1.35, 1.7), deep * .9 + vec3(.10, .42, .62), pow(low, 1.6)) * (.86 + .28 * n1(wp / vec2(900., 260.) + .3)); face = mix(face, vec3(2.6), rimUp * .8) + u_c0 * rimLow * 1.6; c = mix(c, face, w.r * u_c.x); }
    }
  }
  float a = 1.;
  if (top > 0.) {
    // The table itself.
    float e = max(s0, 0.), vein = abs(n1(p / 1050. + .17) - .5) + abs(n2(p / 760. + .6) - .5) * .35; float crack = smoothstep(.016, .002, vein) * exp(-e / (H * .55)) * rough;
    float torn = smoothstep(15. + 9. * n2(p / 130.), 9., e) * rough; vec3 skin = u_c2 * .05 * u_c.y + u_c2 * torn * (.5 + 1.3 * n2(p / vec2(90., 60.))) + u_c1 * (exp(-e / 1.6) * 2.1 + exp(-abs(e - 13.) / 1.3) * .35 * torn + exp(-e / 46.) * .30 + crack * 1.5) * rough * u_c.w;
    float cover = max(u_c.y * mix(.72, .9, exp(-e / 90.)), torn); c = mix(c, skin, top); a = mix(1., cover, top);
  }
  float line = exp(-abs(p.y - ragged(p.x, 0., 0.) * 26.) / 2.2) * smoothstep(L, L * .5, abs(p.x)); c += (mix(u_c1, vec3(1.), .55) * line * 5. + u_c1 * exp(-abs(p.y) / (H * .35)) * .9) * u_c.z;
  o = vec4(c, a) * u_alpha; }`,

    // A falling blade between two rails, the word cut through the steel.
    // a: distance above its place px, half width px, top of the blade px, edge below the middle px; b: word w h px, light in the letters 0..1, smear px; c: slope of the edge, heat of the cut 0..1, dark 0..1, rail width px; c0 hot, c1 steel, c2 shadow
    allInBlade: `${WORD}
void main(){
  vec2 p = v_p, q = p + vec2(0., u_a.x); float W = u_a.y, T = -u_a.z, rail = u_c.w; float ax = abs(p.x);
  float ed = (q.y - u_a.w - u_c.x * q.x) / sqrt(1. + u_c.x * u_c.x); // below zero: steel
  // What lies behind: black, with the red of the cut on it.
  float cut = (p.y - u_a.w - u_c.x * p.x) / sqrt(1. + u_c.x * u_c.x); float haze = fbm(p / vec2(1700., 800.) + vec2(0., -u_time * .12)); float reach = exp(-pow(ax / (W * 1.5), 2.));
  vec3 c = u_c0 * u_c.y * reach * (exp(-abs(cut) / 1.8) * 4.5 + exp(-abs(cut) / 16.) * .75 + exp(-max(cut, 0.) / 130.) * step(0., cut) * .42 * (.35 + haze * 1.3)); c += u_c0 * .05 * exp(-dot(p, p) / (W * W)) * u_c.z;
  float fall = smoothstep(.5, .0, abs(fract(p.x / 31. + n2(vec2(p.x / 500., .3)) * 2.) - .5)) * step(0., cut) * exp(-max(cut, 0.) / 210.) * pow(n1(vec2(p.x / 700., .41)), 2.); c += u_c0 * fall * .55 * u_c.y * reach;
  // rails
  float rd = abs(ax - W - rail * .55) - rail * .5; float onRail = smoothstep(.8, -.8, rd); float rx = (ax - W - rail * .55) / rail; vec3 rc = mix(u_c2, u_c1, .10 + .30 * exp(-pow((rx + .28) * 6., 2.)) + .10 * n1(vec2(p.x / 40., p.y / 1900.))) * (.45 + .35 * smoothstep(u_vp.y * .6, 0., abs(p.y))); rc += u_c0 * exp(-abs(cut) / 55.) * u_c.y * .8; c = mix(c, rc, onRail);
  // blade
  float on = smoothstep(.8, -.8, max(max(ed, T - q.y), ax - W)); float block = smoothstep(1., -1., q.y - T - u_b.y * .16); vec3 w = vec3(0.);
  if (on > 0.) {
    float br = n1(vec2(q.x / 2600., q.y / 30.)) * .55 + n1(vec2(q.x / 1300., q.y / 8.) + .3) * .45; float run = (q.x * .86 + q.y * .5) / W; float glare = exp(-pow((run + .52) * 3.4, 2.)) * .55 + exp(-pow((run - .30) * 7., 2.)) * .34 + exp(-pow((run - .44) * 24., 2.)) * .26;
    float bevel = u_b.y * .17, onBevel = smoothstep(-bevel - .8, -bevel + .8, ed); vec3 st = mix(u_c2, u_c1, .09 + br * .20 + glare * .8); st = mix(st, mix(u_c2, u_c1, .34 + br * .34 + glare * 1.25), onBevel);
    st += u_c1 * (exp(-abs(ed + bevel) / 1.1) * .55 + exp(-abs(ed) / 1.7) * 1.5); st *= 1. - .5 * exp(-max(0., -ed - bevel) / 5.) * (1. - onBevel);
    st = mix(st, mix(u_c2, u_c1, .05 + br * .12 + .16 * exp(-pow((q.y - T) / 7., 2.))), block); st *= 1. - .7 * exp(-abs(q.y - T - u_b.y * .16) / 2.5);
    vec2 rv = vec2(mod(q.x + W, W * .25) - W * .125, q.y - T - u_b.y * .08); float rr = u_b.y * .034; st = mix(st, mix(u_c2, u_c1, .25 + .55 * sat(-dot(rv / rr, vec2(.5, .8)))), smoothstep(rr + .8, rr - .8, length(rv)) * block);
    st *= 1. - .6 * smoothstep(W - 9., W, ax); st += u_c0 * u_c.y * exp(ed / 60.) * .30;
    for (int i = 0; i < 6; i++) w += wordAll(q - vec2(0., u_b.w * (float(i) / 5. - .5)), u_b.xy); w /= 6.;
    float lipLow = sat(w.r - word(q + vec2(0., 2.6), u_b.xy)), lipHigh = sat(w.r - word(q - vec2(0., 3.6), u_b.xy));
    vec3 inside = u_c2 * .05 + (u_c0 * vec3(1.9, .35, .42) * (.82 + .5 * sat(.5 - q.y / u_b.y * 1.6)) + vec3(.06, .0, .0)) * u_b.z * (1. - lipHigh * .6); st += u_c0 * w.g * .34 * u_b.z * (1. - w.r); st *= 1. - .45 * w.b * (1. - w.r); st = mix(st, inside, sat(w.r * 1.1)); st += u_c1 * lipLow * .7; c = mix(c, st, on);
  }
  o = vec4(c, max(u_c.z * .96, max(on, onRail * u_c.z))) * u_alpha; }`,

    // Five letters of solid gold on a black mirror. Real bodies: a ray is walked up to them, and what it finds there reflects a studio of lamps.
    // One unit is half a letter's height; y down. u_tex: how far it is to the outline of the letters, in units.
    // a: px in a unit, eye x y and distance; b: field w h in units, first turn s, next one s later; c: middle of the first four letters; d: of the fifth, half width of the word, where the sweeping lamp is (radians), share of the lamps that are lit 0..1; c0: where letters 1|2, 2|3, 3|4 part; c1: 4|5, dark 0..1, flash 0..1
    allInGold: `const float THICK = .20, RISE = .125, CHAMFER = .165;
float angle(float i){ float k = sat((u_time - u_b.z - i * u_b.w) / .46); k = 1. - k; return -1.5 * PI * k * k * k * k; }
float outline(vec2 p){ vec2 h = u_b.xy * .5 - .02, c = clamp(p, -h, h); return textureLod(u_tex, c / u_b.xy + .5, 0.).r + length(p - c); }
float body(vec3 p){
  float i, c, lo = -99., hi = 99.;
  if (p.x < u_c0.y) { if (p.x < u_c0.x) { i = 0.; c = u_c.x; hi = u_c0.x; } else { i = 1.; c = u_c.y; lo = u_c0.x; hi = u_c0.y; } } else if (p.x < u_c0.z) { i = 2.; c = u_c.z; lo = u_c0.y; hi = u_c0.z; } else if (p.x < u_c1.x) { i = 3.; c = u_c.w; lo = u_c0.z; hi = u_c1.x; } else { i = 4.; c = u_d.x; lo = u_c1.x; }
  vec3 q = p; q.x -= c; float a = angle(i); if (a != 0.) { float s = sin(a), k = cos(a); q.xz = vec2(k * q.x - s * q.z, s * q.x + k * q.z); }
  // Only this letter: the field of its neighbours ends where the letters part.
  float d2 = outline(vec2(q.x + c, q.y)); d2 = max(d2, max(lo - q.x - c, q.x + c - hi)); float z = abs(q.z) - THICK;
  float d = max(max(d2, z - RISE), dot(vec2(d2, z), vec2(RISE, CHAMFER) / length(vec2(RISE, CHAMFER))));
  return min(d, min(p.x - lo, hi - p.x) + .05); }
vec3 facing(vec3 p){ float e = max(.018, 1.5 / u_a.x); const vec2 k = vec2(1., -1.); return normalize(k.xyy * body(p + k.xyy * e) + k.yyx * body(p + k.yyx * e) + k.yxy * body(p + k.yxy * e) + k.xxx * body(p + k.xxx * e)); }
float lamp(float x, float half1, float soft){ return smoothstep(half1 + soft, half1 - soft, abs(x)); }
// The studio, as seen from the metal: one wide lamp overhead, tall ones at the sides, a low glow behind the eye, and a lamp that travels.
vec3 studio(vec3 r){
  float az = atan(r.x, r.z), up = -r.y; vec3 warm = vec3(1., .93, .82);
  vec3 c = vec3(.17, .15, .13) + vec3(.30, .27, .24) * smoothstep(-.25, 1., up) * .6;
  c += warm * 2.5 * lamp(up - .80, .13, .05) * smoothstep(-.9, .1, r.z + .5);
  c += warm * 1.9 * lamp(az + .98, .17, .04) * lamp(up - .12, .62, .10) + vec3(1., .96, .90) * 1.45 * lamp(az - .96, .15, .05) * lamp(up - .10, .58, .10) + warm * .5 * (lamp(az + 1.5, .20, .12) + lamp(az - 1.55, .22, .12));
  c += warm * (1.05 * lamp(up - .34, .22, .20) + .42 * lamp(up + .06, .20, .16)) * lamp(az, .62, .34);
  c += vec3(1., .97, .9) * 3.6 * (lamp(az - u_d.z - up * .35, .060, .022) + .55 * lamp(az - u_d.z - up * .35 + .17, .018, .010)) * lamp(up, .92, .08);
  float low = smoothstep(.10, .42, r.y); c = mix(c, vec3(.26, .20, .13) + warm * .75 * lamp(r.y - .70, .13, .10) + c * .12, low); return c * u_d.w + vec3(1., .9, .7) * u_c1.z * .9; }
vec3 metal(vec3 p, vec3 rd, vec3 n){
  n = normalize(n + (vec3(n1(p.xy * .11 + p.z), n2(p.xy * .09 + .4), n1(p.yx * .10 + .7)) - .5) * .022);
  vec3 r = reflect(rd, n); vec3 l = studio(normalize(r + vec3(p.x * .11, p.y * .17, 0.))); float v = sat(dot(-rd, n)), lum = dot(l, vec3(.34));
  // Gold colours what it mirrors; dim light goes round in it more often and comes out deeper.
  vec3 gold = pow(vec3(1., .735, .30), vec3(mix(1.75, .78, sat(lum * .62)))); gold = mix(gold, vec3(1.), pow(1. - v, 5.) * .30);
  float shade = mix(.55, 1., smoothstep(1.05, .2, p.y)); return l * gold * shade * 1.22; }
// Walks the ray. x: how far, or -1; y: how much of the pixel a near miss covers
vec2 walk(vec3 ro, vec3 rd, int steps, float px){
  float deep = mix(THICK + RISE + .02, .78, step(u_time, u_b.z + u_b.w * 4. + .47)); vec3 h = vec3(u_d.y + .03, 1.03, deep), m = 1. / rd, k = abs(m) * h, t1 = -m * ro - k, t2 = -m * ro + k; float t = max(max(t1.x, t1.y), max(t1.z, 0.)), far = min(min(t2.x, t2.y), t2.z); if (t > far) return vec2(-1., 0.);
  float near = 1e3, at = t; for (int i = 0; i < steps; i++) { float d = body(ro + rd * t); if (d < .0016) return vec2(t, 1.); float q = d / px; if (q < near) { near = q; at = t; } t += d * .93; if (t > far) break; }
  return vec2(at, sat(1. - near)) * vec2(near < 1. ? 1. : -1., 1.); }
void main(){
  float px = 1. / u_a.x; vec3 eye = vec3(u_a.y, u_a.z, u_a.w), to = vec3(v_p * px, 0.), rd = normalize(to - eye);
  vec3 back = vec3(.020, .016, .013) + vec3(.17, .112, .048) * exp(-dot(to.xy * vec2(.26, .44), to.xy * vec2(.26, .44))) * u_d.w; vec3 c = back; const float FLOOR = 1.035;
  // The floor: black lacquer, sharp at the foot of the letters and lost a little way down.
  if (rd.y > .0001) { float t = (FLOOR - eye.y) / rd.y; vec3 f = eye + rd * t; float off = length(f.xz * vec2(.26, .5)); c = vec3(.012, .010, .009) + vec3(.15, .094, .036) * exp(-off * off) * u_d.w; c = mix(back, c, smoothstep(26., 5., -f.z));
    vec3 rr = vec3(rd.x, -rd.y, rd.z); vec2 hit = f.z > -4. && abs(f.x) < u_d.y + 2. ? walk(f, rr, 26, px * 2.) : vec2(-1., 0.);
    if (hit.x > 0.) { vec3 q = f + rr * hit.x; vec3 m = metal(q, rr, facing(q)); c = mix(c, m * .44, hit.y * exp(-(FLOOR - q.y) * 1.25) * .95); } }
  // Two rays a pixel: polished ridges are thinner than one.
  vec3 gold = vec3(0.); float cover = 0.; for (int i = 0; i < 2; i++) { vec2 off = (float(i) - .5) * vec2(.5, .36) * px; vec3 ray = normalize(vec3(to.xy + off, 0.) - eye); vec2 hit = walk(eye, ray, 52, px * .8); if (hit.x > 0.) { vec3 p = eye + ray * hit.x; gold += metal(p, ray, facing(p)) * hit.y; cover += hit.y; } }
  c = c * (1. - cover * .5) + gold * .5;
  o = vec4(c, .985) * u_c1.y * u_alpha; }`,


    // A tilted black hole that swallows the word, shrinks to a point, and gives it back.
    // a: shadow radius px, disc 0..1, pull 0..1, word going in 0..1; b: word w h px, ring after the burst px, word coming back 0..1; c: dark 0..1, tilt, point of light 0..1, flash 0..1; d: ring light 0..1, wake 0..1, turn; c0 white-blue, c1 cyan, c2 violet
    allInHole: `${WORD}
vec3 discLight(float a, float r, float t){ float swirl = n1(vec2(a * 2. - t * .55 / max(r * .35, .4), r * .13)) * .6 + n1(vec2(a * 5. - t * 1.1 / max(r * .35, .4), r * .34 + .4)) * .55; float rings = .6 + .4 * sin(r * 15. + swirl * 5.); vec3 k = mix(u_c2, u_c1, smoothstep(3.4, 1.9, r)); k = mix(k, u_c0, smoothstep(2.1, 1.3, r) * .85); return k * pow(swirl, 1.7) * 2.3 * rings * smoothstep(1.24, 1.46, r) * smoothstep(4.1, 2.1, r); }
void main(){
  vec2 p = v_p; float R = max(u_a.x, .5), t = u_time, r = length(p) / R; mat2 T = rot(u_c.y); vec2 q = T * p / R;
  float hole = step(1., u_a.x); vec3 c = vec3(.010, .012, .032) * (1. + 2.2 * n1(p / 2100. + .2)) * u_c.x; c += u_c2 * pow(n1(rot(.6) * p / vec2(2600., 900.) + .4), 4.) * .55 * u_c.x;
  // stars, drawn out into threads towards the hole
  float lr = log(max(length(p), 1.)), an = atan(p.y, p.x) / TAU; for (int i = 0; i < 2; i++) { float fi = float(i), n = 46. + fi * 42.; vec2 g = vec2((lr + u_d.y * (.9 + fi * .5)) * (7. + fi * 3.), (an + fi * .013 + u_a.z * .05 / max(r * .2, .3)) * n); vec2 id = floor(g); id.y = mod(id.y, n); vec2 h = hash2(id + fi * 17.); vec2 f = fract(g) - vec2(.5); float thread = mix(.10, .48, sat(u_a.z * 1.6)); float thin = 1.5 * n / (TAU * max(length(p), 1.)); float s = smoothstep(thin, thin * .25, abs(f.y + (h.y - .5) * .6)) * smoothstep(thread, thread * .2, abs(f.x)) * step(.72, h.x); c += mix(u_c0, u_c1, h.y) * s * (.25 + u_a.z * .9) * (1. - u_b.w * .78) * u_c.x * smoothstep(1.1, 2.6, r * hole + (1. - hole) * 9.) * smoothstep(20., 90., length(p)); }
  // the word on its way in: drawn out along the radius and wound round the disc
  float taken = 0.; vec3 inW = vec3(0.);
  if (u_a.w > 0.) { vec2 d = T * p; d.y *= mix(1., 2.5, u_a.z * u_a.z); float Rw = u_b.x * .5, dr = length(d); float keep = mix(1., .16, u_a.z * u_a.z); float src = Rw * pow(max(dr, .01) / (Rw * keep), 1. / (1. + 2.6 * u_a.z)); float turn = u_a.z * u_a.z * 2.9 * exp(-dr / (Rw * .55)) + u_a.z * u_a.z * .7; vec2 sp = d / max(dr, .01) * src; sp = rot(-turn) * sp; sp = mix(sp, rot(-u_c.y) * sp, 1.); float jit = hash1(floor(v_w) * .371); for (int i = 0; i < 7; i++) inW += wordAll(sp * (1. + u_a.z * .19 * ((float(i) + jit) / 7. - .5)), u_b.xy); inW /= 7.; taken = inW.r * u_a.w * smoothstep(1.02, 1.25, r * hole + (1. - hole) * 9.); }
  // the hole: the far side of the disc bent over the top, the shadow, then the near side across it
  if (hole > 0. && r < 9.) { float er = length(vec2(q.x, q.y * 3.9)), ea = atan(q.y * 3.9, q.x) / TAU; float beam = 1. + .75 * clamp(-q.x / max(er, .1), -1., 1.); float arch = exp(-pow((r - 1.28) * 5.2, 2.)); float an2 = atan(q.y, q.x) / TAU; vec3 halo = (mix(u_c1, u_c0, .55) * exp(-abs(r - 1.07) * 30.) * 1.7 + mix(u_c2, u_c1, .75) * arch * (.45 + 1.1 * n1(vec2(an2 * 3. - t * .5, .3)))) * (.75 + .5 * beam); vec3 d1 = discLight(ea, er, t) * beam; float shade = smoothstep(1., 1.035, r);
    c = mix(c, c * shade, 1.); c += halo * u_a.y * shade + d1 * u_a.y * (q.y > 0. ? 1.5 : shade); }
  c *= 1. - sat(inW.g + inW.b) * .6 * u_a.w * (1. - u_a.z); c = mix(c, mix(u_c0 * 1.7 + .2, u_c1 * 2.2, u_a.z * .7), sat(taken));
  // one point, then everything at once
  float l = length(p); c += (u_c0 * 3.5 * exp(-l / 2.6) + u_c1 * exp(-l / 17.) * .9) * u_c.z + u_c0 * (exp(-l / (u_b.x * .22)) * 1.9 + exp(-abs(q.y * R) / 2.2) * exp(-abs(q.x * R) / (u_b.x * .5)) * 2.2) * u_c.w;
  if (u_d.x > 0.) { vec2 e = T * p; e.y *= 3.5; float er = length(e), rr = er / max(u_b.z, 1.), ea = atan(e.y, e.x) / TAU; float body = smoothstep(.62, .97, rr) * smoothstep(1.012, 1., rr), grain = pow(n1(vec2(ea * 3. - u_d.z, rr * 1.7)) * .7 + n1(vec2(ea * 9. - u_d.z * 1.7, rr * 4.1)) * .5, 2.); float fine = .7 + .3 * sin(rr * 150. + grain * 2.); c += (mix(u_c2, u_c1, smoothstep(.72, 1., rr)) * body * grain * fine * 2.1 + u_c0 * exp(-abs(er - u_b.z) / 3.2) * 1.3) * u_d.x; }
  vec3 w = wordAll(p, u_b.xy); float gap = 2.4 + (1. - u_b.w) * 26.; float wl = word(p - vec2(gap, 0.), u_b.xy), wr = word(p + vec2(gap, 0.), u_b.xy); float in2 = sat(u_b.w * 1.3); c *= 1. - sat(w.g * .8 + w.b) * .82 * in2; c += (u_c1 * wl + u_c2 * 1.6 * wr) * (1. - w.r) * in2 * .95 + u_c1 * w.g * .14 * in2; c = mix(c, vec3(1.45, 1.75, 1.95), w.r * in2);
  o = vec4(c, u_c.x * .975) * u_alpha; }`,

    // The moon closes over the sun and the corona shines through the letters.
    // a: sun radius px, corona 0..1, word 0..1, light shafts 0..1; b: word w h px, moon offset in radii; c: diamond 0..1, darkness 0..1, diamond angle, sunlight before totality
    allInEclipse: `${WORD}
void main(){
  vec2 p = v_p; float R = u_a.x, t = u_time; float r = length(p) / R, mr = length(p - u_b.zw * R) / R;
  float an = atan(p.y, p.x) / TAU, x = max(r - 1., 0.); float far = 1. / (1. + x * 1.6);
  float moon = smoothstep(1.018, 1.004, mr), solid = 0.; vec3 c = vec3(0.);
  if (u_a.y > 0. && moon < 1.) {
    float axis = .5 + .5 * cos((an + .07) * TAU * 2.); float bend = (n1(vec2(an, .3 + x * .05)) - .5) * .05 * x * far;
    float s1 = n1(vec2((an + bend) * 5., .13 + x * .012 - t * .008)), s2 = n2(vec2((an - bend) * 3., .47 + x * .015 + t * .009)), s3 = n1(vec2((an + bend) * 13., .81 + x * .008));
    float streak = pow(sat(s1 * .8 + s2 * .55 + s3 * .35 - .40), 1.6) * 2.1; float reach = mix(2.9, 1.0, sat(axis * .6 + streak * .5));
    float corona = exp(-x * reach) * (.07 + streak * .95) + exp(-x * 8.) * .5; corona *= mix(1., far, .35);
    float ring = exp(-abs(r - 1.) * 70.) * 1.2 + exp(-x * 30.) * .55; float flame = x > .6 ? 0. : pow(n1(vec2(an * 8. + .2, x * .5 - t * .05)), 5.) * exp(-x * 12.) * 10.;
    vec3 tint = mix(u_d.rgb, mix(u_c1, u_c0, sat(corona * 1.15 - .12)), exp(-x * .85)); c = (tint * corona * 1.2 + u_c0 * ring + u_c2 * flame) * u_a.y * (1. - moon);
  }
  if (u_c.w > 0. && r < 1.) { float mu = sqrt(1. - r * r), sun = smoothstep(1., .988, r) * (1. - moon); c += mix(vec3(1.05, .38, .08), vec3(2.3, 1.45, .74), pow(mu, .8)) * (.9 + (n1(p / 240. + t * .02) - .5) * .5) * sun * u_c.w; solid = sun; }
  float diamond = 0.; if (u_c.x > .004) { vec2 dp = p - vec2(cos(u_c.z), sin(u_c.z)) * R; float d2 = dot(dp, dp) / (R * R); vec2 dr = rot(-.5) * dp / R;
  diamond = exp(-d2 * 130.) * 7. + exp(-d2 * 9.) * .9 + exp(-abs(dr.y) * 90.) * exp(-abs(dr.x) * 2.1) * 2.6 + exp(-abs(dr.x) * 120.) * exp(-abs(dr.y) * 3.6) * 1.5; }
  // Light streaming outwards through the letters. Pixels no letter can reach skip the walk.
  vec3 w = wordAll(p, u_b.xy); float shafts = 0., weight = 1., jitter = hash1(floor(v_w) * .371); vec2 nearest = abs(p) * .53;
  if (u_a.w > 0. && nearest.x < u_b.x * .5 && nearest.y < u_b.y * .5) for (int i = 0; i < 16; i++) { float k = 1. - (float(i) + jitter) * .0293; shafts += word(p * k, u_b.xy) * weight; weight *= .897; }
  shafts *= .148; float quiet = sat(w.g * .9 + w.b * 1.1) * u_a.z;
  c *= 1. - quiet * .88; c += mix(u_c1 * vec3(1., .72, .5), u_c0, sat(shafts * .8)) * shafts * u_a.w * (1. - w.r) * (1. - w.b * .75) * .7;
  c += mix(u_c1, u_c0, .8) * diamond * u_c.x * (1. - quiet * .5);
  c = mix(c, u_c0 * 2.1 + vec3(.3), w.r * u_a.z);
  o = vec4(c, max(max(u_c.y * .97, moon * u_c.y), solid)) * u_alpha; }`,

    // A hand scroll: silk mount, paper with pale hills, and the word as it is being written.
    // u_tex here: R ink, G wide halo, B when the brush gets there. a: open half width px, roller px, writing 0..1, hills 0..1; b: word w h px, paper half height px, word centre x px; c0 paper, c1 ink, c2 silk
    allInScroll: `${WORD}
float ridge(float x, float k){ return n1(vec2(x * .21 + k * .37, k * .23)) * .62 + n1(vec2(x * .73 + k * .11, k * .57)) * .28 + n2(vec2(x * 1.9, k * .41)) * .10; }
void main(){
  vec2 p = v_p; float L = u_a.x, H = u_b.z, ax = abs(p.x), ay = abs(p.y); float edge = u_rect.w * .5 - 14.;
  float band = smoothstep(edge + .7, edge - .7, ay); float open = smoothstep(L + .7, L - .7, ax);
  float grain = n1(p / vec2(900., 620.) + .3), fibre = n2(p / vec2(410., 95.)) * .6 + n2(p / vec2(120., 330.) + .4) * .4;
  vec3 paper = u_c0 * 1.72 * (1. + (grain - .5) * .22 + (fibre - .5) * .16);
  vec2 fc = floor(p / 23.), fr = fract(p / 23.) - .5; vec2 fh = hash2(fc + 3.); float fleck = step(.88, fh.x) * smoothstep(.15, .06, length((fr - (fh - .5) * .6) * rot(fh.y * 6.) * vec2(1., 1.9)) + (n2(p / 60.) - .5) * .12);
  paper = mix(paper, vec3(1.7, 1.02, .30), fleck * .8);
  // hills in diluted ink, fading into mist below each ridge
  float hills = 0.; vec2 q = p / H; float wob = (n2(p / 210.) - .5) * .035;
  for (int i = 0; i < 3; i++) { float k = float(i); float top = .30 + k * .24 - ridge(q.x * (.62 + k * .16) + k * 5., k + 1.) * (1.15 - k * .16) + (1. - u_a.w) * .55 + wob; float d = q.y - top; hills = max(hills, smoothstep(0., .035, d) * (exp(-d * (2.7 - k * .3)) * (.20 + k * .10))); }
  hills *= (.82 + (n1(p / 300.) - .5) * .8) * u_a.w;
  vec3 c = paper * (1. - hills * vec3(.86, .80, .70));
  // the word
  vec2 wp = p - vec2(u_b.w, 0.); vec3 w = wordAll(wp + (vec2(n2(p / 420.), n2(p / 420. + .5)) - .5) * 4., u_b.xy); float inside = step(abs(wp.x), u_b.x * .5) * step(abs(wp.y), u_b.y * .5);
  float drawn = inside * smoothstep(0., .035, u_a.z * 1.04 - w.b); float stroke = sat(w.r * 1.15) * drawn; float soak = w.g * .16 * drawn * (1. - stroke);
  vec2 dc = floor(p / 46.), dr = fract(p / 46.) - .5; vec2 dh = hash2(dc + 11.); vec3 at = wordAll((dc + .5) * 46. - vec2(u_b.w, 0.), u_b.xy); float rad = (.045 + pow(dh.x, 7.) * .25) * step(.50, dh.y) * step(.06, at.g); float drop = smoothstep(rad, rad - .035, length(dr - (dh - .5) * .5)) * step(.05, rad) * step(at.b, u_a.z) * inside;
  float ink = max(max(stroke, soak), drop * .92); vec3 wet = u_c1 + vec3(.05, .055, .08) * pow(sat(n1(p / 310. + .2)), 2.5);
  c = mix(c, wet, ink);
  c *= 1. - .34 * pow(sat(ay / H), 4.);
  // silk mount above and below the paper, a gold line between them
  vec2 lat = abs(fract(vec2(p.x + p.y, p.x - p.y) / 30.) - .5); float lattice = smoothstep(.05, .015, min(lat.x, lat.y)) + smoothstep(.12, .07, max(lat.x, lat.y) - .30) * .35; float thread = .86 + .14 * sin(p.x * 1.9) * sin(p.y * 1.9);
  vec3 silk = u_c2 * (.62 + lattice * .55) * thread; float mount = smoothstep(H - .5, H + .5, ay); c = mix(c, silk, mount);
  c = mix(c, vec3(1.5, .98, .38), exp(-pow((ay - H - 3.) / 1.4, 2.)) + .5 * exp(-pow((ay - edge + 5.) / 1., 2.))); c *= 1. - .35 * smoothstep(H + 10., edge, ay) * mount;
  // rollers
  float rw = u_a.y, cx = (ax - L) / rw; float roll = step(abs(cx), 1.); float curve = sqrt(max(0., 1. - cx * cx));
  vec3 rc = vec3(.30, .13, .08) * (.10 + curve * .95) + vec3(1., .8, .6) * exp(-pow((cx + .35) * 4., 2.)) * .30; c *= 1. - .55 * exp(-max(0., L - ax) / (rw * 1.5)) * open; float m = max(open, roll); c = mix(c, rc, roll);
  float under = smoothstep(edge + 14., edge - 4., ay) * step(ax, L + rw) * .55; float a = band * m;
  o = vec4(c * a, max(a, under)) * u_alpha; }`,

    // Vermilion seal with the spade left white. a: pressed 0..1, wear
    allInSeal: `void main(){
  float s = u_rect.z * .5; float d = box(v_p, vec2(s) * .92, s * .13) + (n1(v_p / 90. + .2) - .5) * s * .12; float m = smoothstep(1.2, -1.2, d);
  float shape = texture(u_tex, v_uv).r; float frame = smoothstep(s * .035, s * .02, abs(d + s * .15)); float wear = smoothstep(u_a.y - .12, u_a.y + .1, n1(v_p / 75.) * .6 + n2(v_p / 40.) * .4);
  float ink = m * (1. - max(shape, frame * .85)) * mix(.45, 1., wear); vec3 c = mix(u_c1, u_c0, n1(v_p / 210.) * .9);
  o = vec4(c * ink, ink * .95) * u_a.x * u_alpha; }`,

    // The table seen through a pane that breaks. Shards are Voronoi cells of points laid out in rings around the blow, which is the middle of the quad.
    // a: crack front px, throw px, leaving 0..1, glass 0..1; b: word w h px, word 0..1, light before the blow 0..1; c: first ring px, word centre from the blow px, farthest corner px
    allInShatter: `${WORD}
const float N = 11.;
vec2 seedAt(vec2 id){ float j = mod(id.y, N); vec2 h = hash2(vec2(id.x * 7. + 2., j) + floor(u_seed * 61.)); float rr = u_c.x * exp2((id.x + .5 + (h.x - .5) * .86) * .74); float th = TAU * (j + .5 + (h.y - .5) * .9 + .5 * mod(id.x, 2.)) / N; return rr * vec2(cos(th), sin(th)); }
void main(){
  vec2 p = v_p; float r = length(p); float ri = max(floor(log2(max(r, 1.) / u_c.x) / .74), 0.); float turn = atan(p.y, p.x) / TAU * N;
  float best = 1e9; vec2 mid = vec2(0.), mpos = vec2(0.);
  for (int i = -1; i <= 1; i++) { float ring = ri + float(i); if (ring < 0.) continue; float j0 = floor(turn - .5 * mod(ring, 2.)); for (int j = -1; j <= 1; j++) { vec2 id = vec2(ring, j0 + float(j)); vec2 s = seedAt(id); float d = dot(s - p, s - p); if (d < best) { best = d; mid = vec2(id.x, mod(id.y, N)); mpos = s; } } }
  float ed = 1e9; vec2 en = vec2(0., 1.); float jm = floor(atan(mpos.y, mpos.x) / TAU * N);
  for (int i = -1; i <= 1; i++) { float ring = mid.x + float(i); if (ring < 0.) continue; for (int j = -2; j <= 2; j++) { vec2 s = seedAt(vec2(ring, jm + float(j))); vec2 df = s - mpos; if (dot(df, df) > .5) { vec2 nn = normalize(df); float e = dot(.5 * (mpos + s) - p, nn); if (e < ed) { ed = e; en = nn; } } } }
  float cs = length(mpos) * .42 + u_c.x * .3; vec3 rnd = vec3(hash2(mid + 5.3 + u_seed), hash1(mid + 1.7 + u_seed)); vec2 tilt = rnd.xy - .5, td = normalize(tilt + .001);
  float reached = smoothstep(0., 40., u_a.x - length(mpos) - rnd.x * 90.);
  // leaving: each shard shrinks out of its place, the middle first
  float leave = sat((u_a.z * 1.75 - length(mpos) / u_c.w * 1.05 - rnd.z * .35) / .42); leave *= leave; float cut = leave * cs * .8; float here = smoothstep(cut - .6, cut + .9, ed) * (1. - leave * leave);
  vec2 lp = p - mpos; vec2 bp = mpos + rot((rnd.z - .5) * u_a.y * .0052) * lp + tilt * u_a.y * 2. - u_c.yz;
  vec2 disp = td * (1.3 + u_a.y * .10); vec3 wg = wordAll(bp, u_b.xy); vec3 fill = vec3(word(bp + disp, u_b.xy), wg.r, word(bp - disp, u_b.xy)); float f1 = max(fill.r, max(fill.g, fill.b));
  float slope = dot(lp / cs, td); float lit = pow(sat(.46 + tilt.x * .95 - tilt.y * .70), 2.4); float gleam = smoothstep(.55, .95, sin((p.x * .82 + p.y * .57) / (120. + 60. * rnd.x) + rnd.z * 23. + slope)) * (.2 + .8 * lit);
  vec3 glass = mix(u_c2, u_c1, sat(lit * .48 + slope * .16 + .04)) * (.8 + .4 * n1(p / 1900. + rnd.xy)); glass += (u_c1 * .35 + u_c0 * .25) * gleam;
  float cover = mix(.80, .92, lit) * u_a.w; float facing = .5 + .5 * dot(en, normalize(vec2(-.55, -.83)));
  float gap = max(0., ed - cut); float bevel = exp(-gap / (2.5 + cs * .02)); float line = exp(-gap / .8) * (.25 + 1.3 * facing * facing);
  vec3 c = glass * cover; float body = .74 + .42 * rnd.z + slope * .16; c = mix(c, u_c0 * (1.35 * body + gleam * .5) * fill + glass * .3 * (1. - fill), f1 * u_b.z);
  c += u_c1 * wg.g * .10 * u_b.z * (1. - f1); c = mix(c, c * .35, exp(-gap / 3.) * (1. - facing) * .8 * u_a.w); c += u_c0 * (bevel * facing * facing * .55 + line * .8) * u_a.w; float a = max(cover, f1 * u_b.z * .96);
  c *= here; a *= here; vec3 before = u_c0 * (exp(-r / (u_c.x * .5)) * 1.8 + exp(-abs(p.y) / 1.4) * exp(-abs(p.x) / (u_c.x * 2.4)) * 1.6) * u_b.w;
  o = vec4(c * reached + before, a * reached) * u_alpha; }`,

    // Vault doors: a steel wall in two halves, a dial of three rings, a bolt with the word cut through it, light behind.
    // a: dial radius px, gap half width px, light 0..1, bolt 0..1; b: word w h px, ring angles 1 2; c: ring angle 3, seam light, heat of the snap 0..1, bolt half height px
    allInVault: `${WORD}
float metal(float a){ float k = abs(cos((a - .18) * PI * 2.)); float k2 = abs(cos((a + .11) * PI * 2.)); return .30 + .62 * pow(k, 7.) + .30 * pow(k2, 16.); }
float groove(float r, float at, float w){ return smoothstep(w, w * .25, abs(r - at)); }
void main(){
  float side = v_p.x < 0. ? -1. : 1.; float past = u_a.y - abs(v_p.x);
  if (past > 0.) { o = vec4(u_c0 * exp(-past / 30.) * .9, 0.) * u_alpha; return; }
  vec2 p = v_p - vec2(side * u_a.y, 0.); float R = u_a.x, lamp = u_a.z; vec2 L2 = normalize(vec2(-.5, -.86)); float r = length(p) / R;
  // Where the bolt lies. Each half comes in from its own side with its own half of the word.
  vec2 bh = vec2(u_b.x * .5 + u_c.w * .52, u_c.w); vec2 bp = vec2(p.x - side * (1. - u_a.w) * (u_vp.x * .5 + bh.x), p.y); float corner = u_c.w * .22; float mine = step(0., bp.x * side) * step(.001, u_a.w); float bd = box(bp, bh, corner); float on = smoothstep(.8, -.8, bd) * mine;
  vec3 c = vec3(0.);
  if (on < 1.) {
    // wall: vertical brushing, plates, rivets
    float br = n1(vec2(p.x / 34., p.y / 2600.)) * .55 + n1(vec2(p.x / 9., p.y / 1500.) + .3) * .45; float fall = exp(-dot(v_p, v_p) / (R * R * 7.)); c = mix(u_c2, u_c1, .06 + br * .30) * (.22 + .72 * fall);
    vec2 pl = vec2(R * 1.18, R * .84); vec2 g = abs(fract(p / pl + .5) - .5) * pl; float seamD = min(g.x, g.y); c *= 1. - .75 * smoothstep(3.2, 1., seamD); c += u_c1 * .16 * smoothstep(1.6, .6, abs(seamD - 3.8));
    vec2 rv = g - 15.; c = mix(c, u_c1 * (.32 + .5 * sat(dot(rv / 5., L2))), smoothstep(5.4, 4.2, length(rv)) * (.4 + .6 * fall));
    c *= 1. - .7 * smoothstep(1.16, 1., r);
    if (r < 1.02) {
      // dial: three brushed rings, each with its own marks
      float an = atan(p.y, p.x) / TAU, a1 = an + u_b.z, a2 = an + u_b.w, a3 = an + u_c.x; float onDial = smoothstep(1.004, .996, r); float ring1 = step(.80, r), ring2 = step(.57, r) * (1. - ring1), ring3 = 1. - ring1 - ring2;
      vec3 st = mix(u_c2, u_c1, sat(metal(an) + (n1(vec2(r * 3.1, .2)) - .5) * .35)) * (ring1 * 1.02 + ring2 * .78 + ring3 * .60);
      float t1 = smoothstep(.16, .10, abs(fract(a1 * 60.) - .5)) * step(.90, r) * step(r, .965) + smoothstep(.05, .035, abs(fract(a1 * 12.) - .5)) * step(.84, r) * step(r, .965);
      float t3 = smoothstep(.11, .08, abs(fract(a3 * 24.) - .5)) * step(.49, r) * step(r, .54) + smoothstep(.02, .012, abs(r - .40)) * step(.12, abs(fract(a3 * 3.) - .5));
      float slot = smoothstep(.01, 0., abs(r - .685) - .052) * (1. - step(.30, abs(fract(a2 * 8.) - .5))); st = mix(st, u_c2 * .28, sat(t1 * .85 + t3 * .7)); st = mix(st, u_c2 * .12, slot);
      float gr = groove(r, .80, .012) + groove(r, .57, .012) + groove(r, .985, .01), bev = dot(p / max(length(p), 1.), L2); st *= 1. - .85 * sat(gr);
      st += u_c1 * .5 * (groove(r, .788, .008) + groove(r, .558, .008)) * sat(-bev) + u_c1 * .6 * (groove(r, .812, .008) + groove(r, .582, .008) + groove(r, 1., .01)) * sat(bev);
      st += u_c0 * (slot * (.55 + .45 * smoothstep(.052, 0., abs(r - .685))) * 1.5 + sat(gr) * .55) * lamp + vec3(1., .82, .55) * (groove(r, .80, .02) + groove(r, .57, .02)) * u_c.z * 1.4; c = mix(c, st, onDial);
    }
    c += u_c0 * exp(-abs(r - 1.) * 9.) * .10 * lamp; c *= 1. - .62 * exp(-max(0., box(bp - vec2(0., 9.), bh, corner)) / 16.) * mine;
  }
  vec3 w = vec3(0.);
  if (on > 0.) {
    // bolt: dark bar, lit rim, the word cut through to the light
    w = wordAll(bp, u_b.xy); float up = bp.y / bh.y; float hb = n1(vec2(bp.x / 2300., bp.y / 24.)) * .6 + n1(vec2(bp.x / 900., bp.y / 7.) + .4) * .4; vec3 bc = mix(u_c2, u_c1, .03 + hb * .16 + exp(-pow((up + .42) * 2.3, 2.)) * .20) * .8;
    float lip = smoothstep(-9., 0., bd); bc += u_c1 * lip * sat(-up) * .75; bc *= 1. - lip * sat(up) * .75; bc *= 1. - .55 * exp(-abs(box(bp, bh - 9., u_c.w * .16)) / 1.3);
    float edge = sat(w.r - word(bp - vec2(2.2, 4.), u_b.xy)); bc = mix(bc, u_c2 * .06 + (u_c0 * 1.75 + vec3(.55)) * lamp + u_c1 * edge * .4, w.r); bc += u_c0 * w.g * .20 * lamp * (1. - w.r) + u_c1 * sat(w.b - w.r) * .10; c = mix(c, bc, on);
  }
  // the seam between the doors
  float sx = abs(p.x); c *= 1. - smoothstep(1.8, .7, sx) * .8 * (1. - u_c.y); c += u_c0 * (exp(-sx / 2.) * 2.6 + exp(-sx / 26.) * .5) * u_c.y;
  vec2 nearest = abs(p) * .61; if (lamp > .4 && nearest.x < u_b.x * .5 && nearest.y < u_b.y * .5) { float shaft = 0., jit = hash1(floor(v_w) * .371); for (int i = 0; i < 10; i++) shaft += word(p * (1. - (float(i) + jit + .6) * .036), u_b.xy); c += u_c0 * shaft * .034 * lamp * (1. - w.r * on); }
  o = vec4(c, 1.) * u_alpha; }`,
  };
  engine.addQuads(MATERIALS);

  // ---- lettering -------------------------------------------------------------
  /** ALL IN as a texture, `width` css px wide. pad is a share of the letter height. */
  function lettering(fx, { font, width, spacing = 0, pad = 0.5 }) {
    const text = "ALL IN",
      size = 200; // measured at a fixed size, so the box only depends on the font
    const paintAt = (c, px) => {
      c.font = font.replace("%", `${px}px`);
      if ("letterSpacing" in c) c.letterSpacing = `${(spacing * px).toFixed(2)}px`;
    };
    const probe = document.createElement("canvas").getContext("2d");
    paintAt(probe, size);
    const m = probe.measureText(text),
      ink = m.width - spacing * size, // the last letter carries its spacing along
      up = m.actualBoundingBoxAscent || size * 0.7,
      px = (size * width) / ink, // css font size
      high = (up * width) / ink,
      room = high * pad;
    const w = width + room * 2,
      h = high + room * 2,
      k = Math.min(2, 2048 / w, Math.max(1, fx.r.scale * 1.1));
    const tex = fx.r.texture(`allin:${font}:${Math.round(w)}x${Math.round(h)}@${k.toFixed(2)}`, w * k, h * k, (c, cw, ch) => {
      c.fillStyle = "#000";
      c.fillRect(0, 0, cw, ch);
      paintAt(c, px * k);
      c.textBaseline = "alphabetic";
      c.globalCompositeOperation = "lighter";
      const x = room * k,
        y = (room + high) * k;
      // A blurred copy is drawn as the shadow of letters that are off the canvas.
      const halo = (color, blur, times) => {
        c.save();
        c.shadowColor = color;
        c.shadowBlur = blur;
        c.shadowOffsetX = cw * 3;
        c.fillStyle = color;
        for (let i = 0; i < times; i += 1) c.fillText(text, x - cw * 3, y);
        c.restore();
      };
      halo("#0f0", room * k * 0.9, 2);
      halo("#00f", room * k * 0.16, 1);
      c.fillStyle = "#f00";
      c.fillText(text, x, y);
    });
    return { tex, w, h, high, width };
  }

  /* ALL IN as a distance field, for letters that have a body: every texel says how far it is to the
   * outline, in half letter heights, negative inside. One size serves every screen. */
  function solid(fx, { font, spacing = 0 }) {
    const text = "ALL IN", W = 896, PAD = 0.42;
    const probe = document.createElement("canvas").getContext("2d"),
      set = (c, px) => {
        c.font = font.replace("%", `${px}px`);
        if ("letterSpacing" in c) c.letterSpacing = `${(spacing * px).toFixed(2)}px`;
      };
    set(probe, 200);
    const m = probe.measureText(text),
      unit = (m.actualBoundingBoxAscent || 140) / 2,
      wide = (m.width - spacing * 200) / unit,
      w = wide + PAD * 2,
      h = 2 + PAD * 2,
      k = W / w, // texels in a unit
      H = Math.round(h * k),
      edge = (n) => probe.measureText(text.slice(0, n)).width / unit - wide / 2,
      // The spacing after a letter is not part of it.
      cells = [0, 1, 2, 4, 5].map((n) => [edge(n), edge(n + 1) - (spacing * 200) / unit]);
    const tex = fx.r.field(`allin:solid:${font}`, W, H, () => {
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const c = canvas.getContext("2d", { willReadFrequently: true });
      c.fillStyle = "#000";
      c.fillRect(0, 0, W, H);
      c.fillStyle = "#fff";
      set(c, (200 * k) / unit);
      c.textBaseline = "alphabetic";
      c.fillText(text, PAD * k, (PAD + 2) * k);
      const ink = c.getImageData(0, 0, W, H).data;
      const out = smooth(smooth(distances(W, H, (i) => ink[i * 4] / 255), W, H, 3), W, H, 3);
      for (let i = 0; i < out.length; i += 1) out[i] /= k;
      return out;
    });
    return { tex, w, h, half: wide / 2, middles: cells.map(([a, b]) => (a + b) / 2), parts: [0, 1, 2, 3].map((i) => (cells[i][1] + cells[i + 1][0]) / 2) };
  }

  /** Mean over (2r+1) texels both ways. A slope stays as it is; the steps of a slanted edge, which polished metal would show, go. */
  function smooth(grid, w, h, r) {
    const pass = (from, across, along, step, stride) => {
      const to = new Float32Array(from.length);
      for (let a = 0; a < across; a += 1) {
        const base = a * stride, at = (i) => from[base + clamp(i, 0, along - 1) * step];
        let sum = 0;
        for (let i = -r; i <= r; i += 1) sum += at(i);
        for (let i = 0; i < along; i += 1) {
          to[base + i * step] = sum / (2 * r + 1);
          sum += at(i + r + 1) - at(i - r);
        }
      }
      return to;
    };
    return pass(pass(grid, h, w, 1, w), w, h, w, 1);
  }

  /** Signed distance to the edge of a shape, in texels; cover(i) is how much of a texel it fills. Felzenszwalb and Huttenlocher, once inside and once outside. */
  function distances(w, h, cover) {
    const FAR = 1e9, n = w * h, out = new Float64Array(n), inn = new Float64Array(n), size = Math.max(w, h),
      f = new Float64Array(size), z = new Float64Array(size + 1), v = new Int32Array(size);
    for (let i = 0; i < n; i += 1) {
      const a = cover(i), d = 0.5 - a;
      out[i] = a >= 1 ? 0 : a <= 0 ? FAR : Math.max(0, d) ** 2;
      inn[i] = a >= 1 ? FAR : a <= 0 ? 0 : Math.max(0, -d) ** 2;
    }
    const line = (grid, from, step, count) => {
      v[0] = 0; z[0] = -FAR; z[1] = FAR; f[0] = grid[from];
      for (let q = 1, k = 0; q < count; q += 1) {
        f[q] = grid[from + q * step];
        let s;
        do {
          const r = v[k];
          s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
        } while (s <= z[k] && (k -= 1) > -1);
        k += 1; v[k] = q; z[k] = s; z[k + 1] = FAR;
      }
      for (let q = 0, k = 0; q < count; q += 1) {
        while (z[k + 1] < q) k += 1;
        grid[from + q * step] = f[v[k]] + (q - v[k]) ** 2;
      }
    };
    [out, inn].forEach((grid) => {
      for (let x = 0; x < w; x += 1) line(grid, x, w, h);
      for (let y = 0; y < h; y += 1) line(grid, y * w, 1, w);
    });
    return Float32Array.from(out, (d, i) => Math.sqrt(d) - Math.sqrt(inn[i]));
  }


  /* ALL IN written with a brush: eleven strokes, letter height 1, y down. Each is a cubic with a
   * width at the start, the middle and the end, and how dry the brush has run by then. */
  const STROKES = [
    [[0.42, -0.05, 0.36, 0.3, 0.2, 0.74, -0.06, 1.06], 0.177, 0.134, 0.05, 0.75], // A
    [[0.4, -0.02, 0.45, 0.32, 0.54, 0.72, 0.7, 1.02], 0.153, 0.207, 0.23, 0.35],
    [[0.04, 0.68, 0.24, 0.62, 0.44, 0.6, 0.72, 0.58], 0.094, 0.11, 0.05, 0.8],
    [[1.0, -0.03, 0.97, 0.3, 0.92, 0.62, 0.89, 0.97], 0.224, 0.183, 0.196, 0.3], // L
    [[0.86, 0.95, 1.02, 0.94, 1.14, 0.95, 1.32, 0.86], 0.177, 0.146, 0.05, 0.6],
    [[1.62, 0.02, 1.58, 0.34, 1.54, 0.64, 1.51, 0.98], 0.212, 0.183, 0.196, 0.45], // L
    [[1.48, 0.96, 1.66, 0.95, 1.8, 0.96, 2.02, 0.84], 0.177, 0.146, 0.04, 0.85],
    [[2.56, -0.02, 2.53, 0.32, 2.49, 0.66, 2.44, 1.02], 0.236, 0.183, 0.218, 0.4], // I
    [[2.96, 0.02, 2.93, 0.36, 2.88, 0.7, 2.83, 1.03], 0.201, 0.171, 0.138, 0.5], // N
    [[2.95, 0.0, 3.1, 0.34, 3.26, 0.7, 3.42, 1.0], 0.142, 0.195, 0.172, 0.55],
    [[3.44, 1.02, 3.49, 0.66, 3.56, 0.26, 3.7, -0.24], 0.189, 0.159, 0.02, 1],
  ];
  const cubic = (c, k) => {
    const m = 1 - k, a = m * m * m, b = 3 * m * m * k, d = 3 * m * k * k, e = k * k * k;
    return [a * c[0] + b * c[2] + d * c[4] + e * c[6], a * c[1] + b * c[3] + d * c[5] + e * c[7]];
  };

  /** The brushed word as a texture: R ink, G wide halo, B the moment the brush gets there. */
  function brushed(fx, width) {
    const X0 = -0.14, X1 = 3.76, Y0 = -0.3, Y1 = 1.12, // what the strokes reach, with their widths
      unit = width / (X1 - X0),
      room = unit * 0.3,
      w = width + room * 2,
      h = (Y1 - Y0) * unit + room * 2,
      k = Math.min(2, 2048 / w, Math.max(1, fx.r.scale * 1.1)),
      px = (x) => ((x - X0) * unit + room) * k,
      py = (y) => ((y - Y0) * unit + room) * k;
    // Writing time goes by stroke length, with a little for lifting the brush.
    const lengths = STROKES.map(([c]) => Math.hypot(c[6] - c[0], c[7] - c[1]) + 0.16),
      whole = lengths.reduce((sum, v) => sum + v, 0),
      starts = lengths.map((_v, i) => lengths.slice(0, i).reduce((sum, v) => sum + v, 0) / whole);
    const middle = [(X0 + X1) / 2, (Y0 + Y1) / 2];
    const tex = fx.r.texture(`allin:brush:${Math.round(w)}@${k.toFixed(2)}`, w * k, h * k, (c, cw, ch) => {
      const rnd = engine.mulberry32(20261227),
        layer = () => {
          const canvas = document.createElement("canvas");
          canvas.width = cw;
          canvas.height = ch;
          return canvas.getContext("2d");
        },
        ink = layer(),
        clock = layer();
      ink.lineCap = "round";
      clock.fillStyle = "#00f";
      clock.fillRect(0, 0, cw, ch);
      clock.globalCompositeOperation = "darken";
      clock.lineCap = "round";
      STROKES.forEach(([curve, w0, w1, w2, dryness], index) => {
        const STEPS = 44,
          line = Array.from({ length: STEPS + 1 }, (_v, i) => cubic(curve, i / STEPS)),
          across = line.map((_p, i) => {
            const a = line[Math.max(0, i - 1)], b = line[Math.min(STEPS, i + 1)], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            return [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
          }),
          wide = (s) => {
            // Pressed down at the start, lighter on the way, and whatever the ending asks for.
            const body = s < 0.5 ? lerp(w0, w1, ease.io2(s * 2)) : lerp(w1, w2, ease.io2(s * 2 - 1));
            return body * (0.72 + 0.28 * Math.min(1, s * 9)) * 0.5;
          };
        for (let i = 0; i < STEPS; i += 1) {
          const at = starts[index] + ((i / STEPS) * (lengths[index] - 0.16)) / whole;
          clock.strokeStyle = `rgb(0,0,${Math.round(at * 250)})`;
          clock.lineWidth = Math.max(0.1, wide(i / STEPS) * 2 + 0.09) * unit * k;
          clock.beginPath();
          clock.moveTo(px(line[i][0]), py(line[i][1]));
          clock.lineTo(px(line[i + 1][0]), py(line[i + 1][1]));
          clock.stroke();
        }
        const HAIRS = 64;
        for (let hair = 0; hair < HAIRS; hair += 1) {
          const off = (hair / (HAIRS - 1)) * 2 - 1 + (rnd() - 0.5) * 0.05,
            lag = Math.abs(off) ** 3 * 0.05 + 0.012 * rnd(),
            // The outer hairs run dry first; a dry hair skips over the paper.
            dries = 1.2 - dryness * (0.15 + 0.85 * rnd()) * (0.45 + 0.55 * Math.abs(off)),
            phase = rnd() * 100,
            fine = 0.75 + rnd() * 0.5;
          let down = false;
          ink.strokeStyle = "#f00";
          ink.beginPath();
          for (let i = 0; i <= STEPS; i += 1) {
            const s = i / STEPS,
              skip = s < lag || (s > dries && Math.sin(i * 0.9 + phase) + Math.sin(i * 0.37 + phase * 1.7) < (s - dries) * 5 - 0.9),
              reach = wide(s),
              sway = Math.sin(s * 3 + phase) * 0.004;
            if (skip) { down = false; continue; }
            const x = px(line[i][0] + across[i][0] * (off * reach + sway)), y = py(line[i][1] + across[i][1] * (off * reach + sway));
            if (down) ink.lineTo(x, y);
            else ink.moveTo(x, y);
            down = true;
          }
          ink.lineWidth = Math.max(0.8, ((w0 + w1 + w2) / 3 / HAIRS) * 2.5 * fine * unit * k);
          ink.stroke();
        }
      });
      c.fillStyle = "#000";
      c.fillRect(0, 0, cw, ch);
      c.globalCompositeOperation = "lighter";
      c.drawImage(clock.canvas, 0, 0);
      c.drawImage(ink.canvas, 0, 0);
      c.save();
      c.shadowColor = "#0f0";
      c.shadowBlur = room * k * 0.7;
      c.shadowOffsetX = cw * 2;
      c.drawImage(ink.canvas, -cw * 2, 0);
      c.restore();
    });
    /** Where the brush is after a share of the writing, from the middle of the word, and its heading. */
    const tipAt = (share) => {
      let index = STROKES.length - 1;
      while (index > 0 && starts[index] > share) index -= 1;
      const s = clamp(((share - starts[index]) * whole) / (lengths[index] - 0.16)),
        a = cubic(STROKES[index][0], s), b = cubic(STROKES[index][0], Math.min(1, s + 0.05)), z = cubic(STROKES[index][0], Math.max(0, s - 0.05));
      return [(a[0] - middle[0]) * unit, (a[1] - middle[1]) * unit, Math.atan2(b[1] - z[1], b[0] - z[0])];
    };
    return { tex, w, h, width, high: (Y1 - Y0) * unit, tipAt };
  }

  const SAIRA = '900 % "Saira Semi Condensed", "Barlow", "Noto Sans SC", sans-serif',
    BARLOW = '600 % "Barlow", "Saira Semi Condensed", sans-serif';
  const FONTS = [SAIRA, BARLOW];

  const SCENES = {
    // 深渊裂变 — the table is torn open from the middle outwards, the word comes up out of the depth, the tear shuts on it.
    abyss(fx) {
      const upright = fx.w < fx.h,
        word = lettering(fx, { font: SAIRA, width: upright ? fx.w * 0.84 : Math.min(fx.w * 0.6, fx.h * 1.12), spacing: 0.02, pad: 0.45 }),
        high = Math.min(word.high * (upright ? 1.75 : 1.5), fx.h * 0.42),
        long = (fx.w / 2) * 1.55,
        TORN = 250,
        UP = 500,
        SHUT = 1275;
      fx.post.bloom = 0.85;
      // Splinters thrown off the edges, and embers that rise out of it.
      const grit = fx.burst({
        n: 110, at: [20, 200], speed: [160, 760], drag: 1.6, gravity: 1100, life: [380, 820], size: [2.5, 9], end: 0.8, shape: "shard", spin: 9, solid: 0.9, color: ["#3a1846", "#1c1030", "#7b2a6e"], glow: 0.7,
        pos: () => { const k = fx.rand(-1, 1), up = fx.rand() < 0.5 ? -1 : 1; return [fx.w / 2 + k * fx.w * 0.5, fx.h / 2 + up * 12 * fx.u, (up * Math.PI) / 2 + fx.rand(-0.7, 0.7), 10 + Math.abs(k) * 200]; },
      });
      const embers = fx.burst({ n: 80, x: fx.w / 2, y: fx.h / 2 + high * 0.5, from: { w: fx.w * 0.8, h: high }, at: [180, 900], angle: [-1.9, -1.24], speed: [90, 420], drag: 0.8, life: [420, 900], size: [1.4, 3.6], color: ["#ff5fd0", "#5ce9ff", "#ffffff"], glow: 1.5 });
      return (t) => {
        const open = seg(t, 30, 330, ease.outBack) * (1 - seg(t, 1070, SHUT, ease.in3)),
          rise = seg(t, 190, UP, ease.out3);
        fx.shake(20, 12, 130);
        fx.shake(SHUT, 9, 60);
        fx.full("allInRift", {
          tex: word.tex,
          a: [seg(t, 0, TORN, ease.out2) * long + 1, Math.max(0, open), high, -0.055],
          b: [word.w, word.h, lerp(0.3, 1, rise) * (1 + 0.03 * seg(t, UP, 1200)), (1 - rise) * high * 0.5],
          c: [seg(t, 200, 400), seg(t, 0, 110), pulse(t, 0, 42) * 0.8 + pulse(t, SHUT - 16, 40), 0.7 + 0.5 * pulse(t, UP, 220)],
          c0: "#4fe6ff", c1: "#ff3fc4", c2: "#45205c",
          alpha: 1,
        });
        fx.parts(grit);
        if (t < SHUT) fx.parts(embers, { alpha: 1 - seg(t, 1070, SHUT) });
      };
    },

    // 猩红处刑 — a slab of steel drops between its rails and bites; the word is cut through it and lit red from behind.
    verdict(fx) {
      const upright = fx.w < fx.h,
        word = lettering(fx, { font: SAIRA, width: upright ? fx.w * 0.76 : Math.min(fx.w * 0.56, fx.h * 1.02), spacing: 0.03, pad: 0.42 }),
        half = word.width * (upright ? 0.56 : 0.6),
        top = word.high * 1.22,
        edge = word.high * 1.3,
        rail = 20 * fx.u,
        slope = 0.17,
        drop = fx.h / 2 + edge + half * slope + 30,
        HIT = 190,
        LIFT = 1130;
      fx.post.bloom = 0.8;
      fx.hitstop(HIT + 4, 50);
      const along = (k) => [fx.w / 2 + k * half, fx.h / 2 + edge + k * half * slope];
      const sparks = fx.burst({
        n: 150, speed: [260, 1500], drag: 2.1, gravity: 1000, life: [240, 760], size: [1.4, 3.4], shape: "spark", stretch: 30, color: ["#ffffff", "#ff9c86", "#ff2f4d"], glow: 2.2, spread: 0.34,
        pos: () => { const k = fx.rand(-1, 1), [x, y] = along(k); return [x, y, k < 0 ? Math.PI - 0.32 : 0.02, HIT + fx.rand(0, 50)]; },
      });
      const ash = fx.burst({ n: 46, at: [HIT, HIT + 420], angle: [-2, -1.14], speed: [40, 240], drag: 0.9, life: [500, 980], size: [1.5, 3.4], color: ["#ff4a5e", "#ff8a70"], glow: 1.3, pos: () => along(fx.rand(-1.05, 1.05)) });
      return (t) => {
        const down = seg(t, 20, HIT, ease.in3),
          kick = t > HIT ? Math.exp(-(t - HIT) / 60) * Math.abs(Math.sin((t - HIT) / 26)) * 9 * fx.u : 0,
          lift = seg(t, LIFT, 1385, ease.in3);
        fx.shake(HIT, 20, 110);
        fx.full("allInBlade", {
          tex: word.tex,
          a: [(1 - down) * drop + kick + lift * drop, half, top, edge],
          b: [word.w, word.h, seg(t, HIT + 20, HIT + 190, ease.out2) * (1 + 0.7 * pulse(t, HIT + 60, 150)) * (1 - lift), (1 - seg(t, HIT - 20, HIT)) * 90 * down],
          c: [slope, t < HIT ? 0 : (0.34 + 0.66 * pulse(t, HIT, 260)) * (1 - seg(t, 1180, 1390)), seg(t, 0, 90), rail],
          c0: "#ff1f3d", c1: "#c9c6cf", c2: "#15131a",
        });
        fx.parts(sparks);
        fx.parts(ash, { alpha: 1 - lift });
      };
    },

    // 金曜终局 — five bars of gold on a black mirror turn round one after the other, like cards, into the word; a lamp goes over them.
    royal(fx) {
      const upright = fx.w < fx.h,
        word = solid(fx, { font: SAIRA, spacing: 0.045 }),
        unit = (upright ? fx.w * 0.84 : Math.min(fx.w * 0.7, fx.h * 1.3)) / (word.half * 2),
        FIRST = 90, NEXT = 75, TURN = 460,
        LANDED = (i) => FIRST + NEXT * i + TURN * 0.62,
        LAST = LANDED(4);
      fx.post.bloom = 0.6;
      const cx = fx.w / 2, cy = fx.h / 2;
      // A few sparks of light where each letter comes to rest, and dust in the lamp.
      const glints = fx.burst({ n: 30, size: [5, 13], speed: [0, 12], life: [200, 420], end: 0.3, shape: "glint", color: ["#fff6dc", "#ffe3a0"], glow: 1.8, pos: (i) => { const k = i % 5; return [cx + (word.middles[k] + fx.rand(-0.45, 0.45)) * unit, cy + (fx.rand() < 0.5 ? -1 : 1) * fx.rand(0.82, 1) * unit, 0, LANDED(k) + fx.rand(0, 120)]; } });
      const dust = fx.burst({ n: 46, x: cx, y: cy, from: { w: word.half * 2.3 * unit, h: 2.6 * unit }, at: [LAST, LAST + 420], angle: [-2.3, -0.84], speed: [10, 90], drag: 1, life: [420, 820], size: [1, 2.6], color: ["#fff0c8", "#ffcf70"], glow: 1.1 });
      return (t) => {
        const drift = seg(t, 0, 1400, ease.out2);
        fx.shake(LAST, 4, 90);
        fx.full("allInGold", {
          tex: word.tex,
          a: [unit, lerp(3.1, -1.5, drift), lerp(-1.5, -0.75, drift), 11],
          b: [word.w, word.h, FIRST / 1000, NEXT / 1000],
          c: word.middles.slice(0, 4),
          d: [word.middles[4], word.half, lerp(-1.9, 1.7, seg(t, 500, 1230, ease.io2)), seg(t, 20, 200, ease.out2)],
          c0: word.parts.slice(0, 3),
          c1: [word.parts[3], seg(t, 0, 110), 0.5 * pulse(t, LAST, 80)],
        });
        fx.parts(glints);
        if (t > LAST) fx.parts(dust);
      };
    },


    // 零点坍缩 — a black hole drags the word in, closes to one point, holds still, and bursts.
    singularity(fx) {
      const upright = fx.w < fx.h,
        word = lettering(fx, { font: SAIRA, width: upright ? fx.w * 0.84 : Math.min(fx.w * 0.64, fx.h * 1.2), spacing: 0.02, pad: 0.45 }),
        R = Math.min(fx.w, fx.h) * (upright ? 0.15 : 0.125),
        GONE = 600,
        BANG = 700,
        cx = fx.w / 2,
        cy = fx.h / 2,
        tilt = 0.3;
      fx.post.bloom = 0.9;
      const inward = fx.spiral({ n: 130, x: cx, y: cy, r0: [R * 2, Math.max(fx.w, fx.h) * 0.5], r1: [0, 6], at: [0, 330], life: [220, 330], turns: [0.2, 0.6], ease: 2.4, flat: 0.5, size: [1.2, 3], color: ["#dffaff", "#57e6ff", "#a45cff"], glow: 1.7 });
      const out = fx.burst({ n: 150, x: cx, y: cy, at: [BANG, BANG + 20], speed: [260, 2100], flat: 0.6, drag: 2.5, life: [320, 800], size: [1.3, 3.4], shape: "spark", stretch: 28, color: ["#ffffff", "#7fefff", "#b06bff"], glow: 2 });
      return (t) => {
        const pull = seg(t, 190, 540, ease.in2),
          shrink = 1 - seg(t, 460, GONE, ease.in3),
          back = seg(t, BANG, BANG + 130, ease.out3);
        fx.shake(BANG, 15, 110);
        fx.full("allInHole", {
          tex: word.tex,
          a: [t < GONE ? R * seg(t, 10, 210, ease.outBack) * shrink : 0, seg(t, 30, 200) * (1 + 1.1 * seg(t, 380, 560)), pull, t < GONE ? seg(t, 20, 110) * (1 - seg(t, 520, 575)) : 0],
          b: [word.w, word.h, t < BANG ? 0 : lerp(0.1, 0.66, seg(t, BANG, BANG + 420, ease.outExpo)) * word.width * (1 + 0.05 * seg(t, BANG + 300, 1400)), back],
          c: [seg(t, 0, 100), tilt, seg(t, 540, GONE) * (1 - seg(t, BANG, BANG + 40)), pulse(t, BANG, 75)],
          d: [t < BANG ? 0 : 0.55 + 0.9 * pulse(t, BANG, 160), ease.in2(seg(t, 0, GONE)) * 1.5 - back * 0.5, (t - BANG) / 2600],
          c0: "#e2fbff", c1: "#3fdcff", c2: "#8a3dff",
        });
        if (t < GONE) fx.parts(inward);
        fx.parts(out);
      };
    },

    // 日蚀 — the moon slides over the sun, the last bead of light goes out, and the corona lights the word.
    eclipse(fx) {
      const upright = fx.w < fx.h,
        word = lettering(fx, { font: BARLOW, width: upright ? fx.w * 0.82 : Math.min(fx.w * 0.64, fx.h * 1.2), spacing: 0.2, pad: 0.9 }),
        // The rim passes between A and L and between I and N, so it never runs through a letter.
        R = word.width * 0.313;
      const TOTAL = 330;
      fx.post.bloom = 0.8;
      const dust = fx.burst({ n: 46, x: fx.w / 2, y: fx.h / 2, at: [TOTAL, TOTAL + 60], speed: [240, 900], drag: 2.2, life: [500, 950], size: [1.6, 3.6], shape: "glow", color: ["#fff3d6", "#ffd9a0", "#ffffff"], glow: 1.4 });
      return (t) => {
        const close = seg(t, 0, TOTAL, ease.io2),
          off = 2.15 * (1 - close),
          lit = seg(t, TOTAL - 30, TOTAL + 170, ease.out3),
          bead = pulse(t, TOTAL - 20, 130) * seg(t, TOTAL - 90, TOTAL - 20) + seg(t, 1130, 1330, ease.in2) * 0.9;
        fx.shake(TOTAL, 5, 130);
        fx.full("allInEclipse", {
          tex: word.tex,
          a: [R, lit * (1 + 0.5 * pulse(t, TOTAL, 160)), seg(t, TOTAL + 20, TOTAL + 150, ease.out2), lit * (0.9 + 0.9 * pulse(t, TOTAL + 40, 240))],
          b: [word.w, word.h, -off * 0.93, -off * 0.37],
          c: [bead, seg(t, 0, 130), t < 1000 ? 0.38 : 0.38 + Math.PI, 1 - seg(t, TOTAL - 50, TOTAL)],
          c0: "#fff6e4",
          c1: "#ffb765",
          c2: "#ff4a26",
          d: [0.3, 0.2, 0.62, 0],
        });
        fx.parts(dust);
      };
    },

    // 泼墨 — a scroll runs open, the word is written stroke by stroke, a seal comes down.
    ink(fx) {
      const upright = fx.w < fx.h,
        word = brushed(fx, upright ? fx.w * 0.86 : Math.min(fx.w * 0.6, fx.h * 1.12)),
        half = word.high * (upright ? 1.25 : 0.8),
        band = half * 2 * 1.24,
        roller = 13 * fx.u,
        cx = fx.w / 2,
        cy = fx.h / 2,
        side = word.high * (upright ? 0.46 : 0.34),
        shift = upright ? 0 : -side * 0.55,
        WRITE = [150, 640],
        STAMP = 760;
      const seal = {
        x: upright ? cx + word.width / 2 - side * 0.62 : cx + shift + word.width / 2 + side * 0.95,
        y: upright ? cy + half - side * 0.7 : cy + word.high * 0.5 - side * 0.38,
      };
      const spade = fx.r.texture("allin:seal", 192, 192, (c, w, h) => {
        c.fillStyle = "#000";
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#f00";
        c.translate(w / 2, h / 2);
        c.scale(w / 34, h / 34);
        c.translate(-12, -12);
        c.fill(new Path2D(cardArt.SUITS.S));
      });
      // Paper is matter, not light: nothing on it glows.
      fx.post.bloom = 0;
      fx.post.exposure = 1;
      const spray = fx.burst({
        n: 60, speed: [140, 620], drag: 3.4, gravity: 900, life: [220, 440], size: [1.4, 4.6], end: 0.7, shape: "drop", solid: 1, color: ["#0b0a10", "#15131d"], fade: [0.02, 0.8],
        pos: (i) => { const k = i / 60, tip = word.tipAt(k); return [cx + shift + tip[0], cy + tip[1], tip[2] + (fx.random() - 0.5) * 1.5, lerp(WRITE[0], WRITE[1], k)]; },
      });
      const dust = fx.burst({ n: 16, x: seal.x, y: seal.y, from: { w: side, h: side }, at: [STAMP, STAMP + 20], speed: [90, 320], drag: 4, life: [220, 460], size: [1.5, 3.6], shape: "drop", solid: 1, color: ["#c5281c", "#8f1710"] });
      return (t) => {
        const open = seg(t, 0, 280, ease.out3),
          shut = seg(t, 1200, 1390, ease.in3),
          press = seg(t, STAMP - 90, STAMP, ease.in3);
        fx.full("dim", { a: [0.72 * env(t, 0, 160, 1210, 1390), 0, 10, 1], b: [cx, cy, 1], c0: "#05040a" });
        fx.shake(STAMP, 7, 110);
        fx.quad("allInScroll", {
          x: cx, y: cy, w: fx.w + 60, h: band * (1 - shut) + 28,
          tex: word.tex,
          a: [open * (fx.w / 2 + roller + 40), roller, seg(t, WRITE[0], WRITE[1]), seg(t, 100, 800, ease.out3)],
          b: [word.w, word.h, half * (1 - shut) + 0.5, shift],
          c0: "#f0d1a6", c1: "#040409", c2: "#1b2350",
          alpha: 1 - seg(t, 1330, 1395),
        });
        if (shut < 0.3) fx.parts(spray);
        if (t > STAMP - 90 && shut < 0.5) {
          const size = side * lerp(1.7, 1, press);
          fx.quad("allInSeal", { x: seal.x, y: seal.y, w: size, h: size * (1 - shut), rot: -0.05, tex: spade, a: [press, 0.34], c0: "#ff3a1f", c1: "#b01408", alpha: 1 - shut * 2 });
          fx.parts(dust);
        }
      };
    },

    // 碎镜 — one blow, and the pane over the table cracks from the middle outwards; the word is held in the shards.
    shatter(fx) {
      const upright = fx.w < fx.h,
        word = lettering(fx, { font: SAIRA, width: upright ? fx.w * 0.86 : Math.min(fx.w * 0.66, fx.h * 1.24), spacing: 0.01, pad: 0.35 }),
        // The blow lands in the gap between the two words, where the smallest shards hide nothing.
        cx = fx.w / 2 + word.width * 0.135,
        cy = fx.h / 2 - word.high * 0.1,
        corner = Math.hypot(cx, Math.max(cy, fx.h - cy)),
        reach = corner + 220,
        HIT = 90,
        BREAK = 1040;
      fx.post.bloom = 0.55;
      fx.hitstop(HIT + 6, 40);
      const chips = fx.burst({ n: 64, x: cx, y: cy, from: { w: 60 * fx.u, h: 40 * fx.u }, at: [HIT, HIT + 40], speed: [260, 1300], drag: 1.9, gravity: 700, life: [420, 900], size: [3, 11], end: 0.8, shape: "shard", spin: 9, solid: 0.7, color: ["#eaf4ff", "#a9c6e8", "#6f8fb8"], glow: 0.9 });
      const fall = fx.burst({ n: 110, x: cx, y: cy, from: { w: fx.w * 0.9, h: fx.h * 0.8 }, at: [BREAK, BREAK + 130], speed: [40, 420], drag: 0.8, gravity: 1500, life: [240, 380], size: [3, 13], end: 0.7, shape: "shard", spin: 8, solid: 0.7, color: ["#f4f9ff", "#b9d2ee", "#7d9cc4"], glow: 0.9 });
      return (t) => {
        const crack = seg(t, HIT, HIT + 210, ease.out2),
          settle = 1 - seg(t, HIT + 30, HIT + 290, ease.out3),
          out = seg(t, BREAK, 1390);
        fx.shake(HIT, 15, 95);
        fx.shake(BREAK, 5, 90);
        fx.quad("allInShatter", {
          x: cx, y: cy, w: fx.w * 1.5, h: fx.h * 1.4,
          tex: word.tex,
          a: [crack * reach, 4.5 + settle * 42 + ease.in2(out) * 46, out, seg(t, HIT, HIT + 60)],
          b: [word.w, word.h, seg(t, HIT + 10, HIT + 130), env(t, 0, HIT - 10, HIT + 10, HIT + 130)],
          c: [Math.max(40, Math.min(fx.w, fx.h) * 0.075), fx.w / 2 - cx, fx.h / 2 - cy, corner],
          c0: "#f0f6ff", c1: "#5f8fd0", c2: "#050a16",
        });
        if (t > HIT - 20 && t < HIT + 190) fx.quad("flash", { x: cx, y: cy, w: fx.w * 1.3, h: fx.w * 1.3, a: [0.34, 0.4, 1, 0.3], c0: "#ffffff", c1: "#9cc4ff", alpha: pulse(t, HIT, 36) });
        fx.parts(chips);
        if (t > BREAK) fx.parts(fall);
      };
    },

    // 金库 — two steel doors slam shut, the dial finds its three numbers, the bolt drives home with the word cut into it, and it opens.
    vault(fx) {
      const upright = fx.w < fx.h,
        R = upright ? fx.w * 0.47 : fx.h * 0.41,
        word = lettering(fx, { font: SAIRA, width: upright ? fx.w * 0.68 : Math.min(fx.w * 0.52, fx.h * 0.98), spacing: 0.045, pad: 0.42 }),
        SLAM = 150,
        CLICKS = [330, 430, 530],
        BOLT = 640,
        OPEN = 1120;
      fx.post.bloom = 0.75;
      const cx = fx.w / 2,
        cy = fx.h / 2;
      const sparks = fx.burst({ n: 60, x: cx, y: cy, from: { w: 6, h: fx.h * 0.9 }, at: [SLAM, SLAM + 40], speed: [200, 900], drag: 2.2, gravity: 900, life: [220, 520], size: [5, 11], shape: "spark", stretch: 26, color: ["#ffe3b0", "#ffc46b"], glow: 1.6 });
      const motes = fx.burst({ n: 60, x: cx, y: cy, from: { w: word.width, h: word.high }, at: [BOLT, BOLT + 260], speed: [30, 260], drag: 1.6, gravity: -120, life: [420, 800], size: [1.5, 3.4], shape: "glow", color: ["#b9ffe0", "#5cf2b4"], glow: 1.3 });
      const turn = (t, at, by) => by * (1 - seg(t, SLAM + 10, at, ease.io2)) + 0.004 * Math.sin((t - at) / 9) * pulse(t, at, 34);
      return (t) => {
        const wide = fx.w / 2 + 30,
          shut = seg(t, 0, SLAM, ease.in2),
          open = seg(t, OPEN, 1385, ease.in3);
        fx.shake(SLAM, 13, 90);
        CLICKS.forEach((at) => fx.shake(at, 2.4, 45));
        fx.shake(BOLT, 8, 90);
        fx.full("allInVault", {
          tex: word.tex,
          a: [R, wide * (1 - shut) + wide * open, 0.35 * seg(t, CLICKS[2], CLICKS[2] + 60) + 0.65 * seg(t, BOLT, BOLT + 90) + 0.8 * pulse(t, BOLT, 110), seg(t, BOLT - 130, BOLT, ease.in3)],
          b: [word.w, word.h, turn(t, CLICKS[0], 0.31), turn(t, CLICKS[1], -0.44)],
          c: [turn(t, CLICKS[2], 0.62), 0.12 * seg(t, BOLT, BOLT + 60) + seg(t, OPEN - 130, OPEN, ease.in2) * 1.1, CLICKS.reduce((sum, at) => sum + pulse(t, at, 60), 0), word.high * 0.86],
          c0: "#48f0ac", c1: "#c4d0d8", c2: "#12171c",
        });
        if (t < 800) fx.parts(sparks);
        fx.parts(motes, { alpha: 1 - open });
      };
    },
  };

  // What each scene draws with, besides the shared passes.
  const SHARED = ["post:down", "post:up", "post:final", "particles"];
  const PROGRAMS = {
    abyss: ["quad:allInRift"],
    verdict: ["quad:allInBlade"],
    royal: ["quad:allInGold"],
    singularity: ["quad:allInHole"],
    eclipse: ["quad:allInEclipse"],
    ink: ["quad:dim", "quad:allInScroll", "quad:allInSeal"],
    shatter: ["quad:flash", "quad:allInShatter"],
    vault: ["quad:allInVault"],
  };

  return Object.freeze({
    SCENES: Object.freeze(SCENES),
    /** Everything one style has to have compiled before it can start without a hitch. */
    programs: (style) => [...SHARED, ...(PROGRAMS[style] || [])],
    FONTS: Object.freeze(FONTS.map((font) => font.replace("%", "48px"))),
  });
});
