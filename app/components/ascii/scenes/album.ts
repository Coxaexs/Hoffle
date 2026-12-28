/**
 * The album the song came out on, brought to life. These are drawn from its art
 * sheet (app/lib/album-art.ts): the cover, the same with what stands in front
 * painted out, how near each part is, how much ink, and which way its lines run.
 */
import type { AsciiSceneDef } from "../scene-kit";

const ART = /* glsl */ `
/** One of the sheet's four pictures at q, the cover's own square being -1..1 (less the plain border it may have). */
vec3 sheetAt(vec2 q, vec2 part, float soft) { float e = 0.0013 * exp2(soft); return textureLod(uArt, clamp(q * uArtTrim * 0.25 + 0.25, e, 0.5 - e) + part, soft).rgb; }
/** Read no finer than the characters can show, or thin lines turn to noise: near is how many times closer than the whole cover. */
float reading = 1.0, haze = 0.0;
float softness(float near) { return max(uArtSoft - log2(max(near, 0.3)), 0.0) + haze; }
vec3 sheet(vec2 q, vec2 part) { return sheetAt(q, part, softness(reading)); }
vec3 front(vec2 q) { return pow(sheet(q, vec2(0.0, 0.5)), vec3(2.2)); }
vec3 behind(vec2 q) { return pow(sheet(q, vec2(0.5, 0.5)), vec3(2.2)); }
/** x how near, y the cover's ink, z the ink with the front painted out. */
vec3 told(vec2 q) { return sheet(q, vec2(0.0)); }
/** xy which way its lines run, away from the subject; z its outlines. */
vec3 lines(vec2 q) { vec3 l = sheet(q, vec2(0.5, 0.0)); return vec3(l.x * 2.0 - 1.0, 1.0 - l.y * 2.0, l.z); }
bool within(vec2 q) { return max(abs(q.x), abs(q.y)) < 1.0; }
/** The cover goes on past its edges as in two mirrors, so its place has no end. */
vec2 onward(vec2 q) { return 1.0 - abs(mod(q + 1.0, 4.0) - 2.0); }
/** A colour at full strength, to be dimmed by the ink. */
vec3 full(vec3 c) {
  c = (c + 0.004) / (max(max(c.r, max(c.g, c.b)), 0.02) + 0.004);
  // Paint, not chalk: what colour there is, brought out.
  return clamp(mix(vec3(dot(c, vec3(0.3, 0.6, 0.1))), c, 1.55), 0.0, 1.0);
}
/** Ink with its darks let go dark and its lights full. */
float press(float ink) { return smoothstep(0.14, 0.95, ink) * 0.8 + ink * ink * 0.2; }
/** The same, but a plain bright patch steps back, so that what is drawn on it stands out and a white sleeve is not a wall of @s. */
float drawn(float ink, float edge) { float k = press(ink); return k * mix(1.0, 0.56 + 0.44 * smoothstep(0.02, 0.4, edge), smoothstep(0.45, 0.85, k)); }
/** Ink with what is small in it brought out against what is round it: eyes, a mouth, folds. */
float crisp(float ink, vec2 q) { return clamp(ink + 1.1 * (ink - sheetAt(q, vec2(0.0), softness(reading) + 2.6).g), 0.0, 1.0); }
/** The part of it that keeps time (uArtNod: its middle, reach and turn; uArtPivot: what it turns about), down on the beat and up again. */
vec2 nod(vec2 q) {
  if (uArtNod.z <= 0.0) return q;
  float mask = smoothstep(1.0, 0.62, length((q - uArtNod.xy) / uArtNod.z));
  float down = exp(-uPhase * 4.5) * smoothstep(0.0, 0.08, uPhase) * 1.25;
  return uArtPivot + turn(uArtNod.w * mask * (down * (0.45 + 0.75 * uKick) + 0.08 * sin(uBeat * PI)) * uLive) * (q - uArtPivot);
}
/** The cover's way of moving, as a nudge to where it is read: far is how much of it reaches this part. */
vec2 stir(vec2 q, float far) {
  vec2 from = q - uArtFocus;
  float r = length(from);
  if (uArtMove == 2) return normalize(from + 1e-4) * sin(r * 13.0 - uBeat * PI) * 0.03 * far * (0.4 + uBass) / (0.6 + r);
  if (uArtMove == 3) return vec2(sin(q.y * 5.0 + uBeat * PI * 0.5), 0.6 * sin(q.x * 4.0 - uBeat * PI * 0.25)) * 0.04 * far * (0.4 + uMelody);
  if (uArtMove == 4) { float a = 0.3 * far * sin(uBeat * TAU / 16.0) * exp(-r) + 0.12 * uKickHit * far * exp(-r * 2.0); return turn(a) * from - from; }
  if (uArtMove == 5) return vec2(0.012 * sin(q.y * 9.0 + uBeat), 0.05 * uKickHit * hash1(floor(q.x * 24.0))) * far;
  if (uArtMove == 6) { float band = floor(q.y * 11.0); float t = floor(uBeat * 2.0); return vec2((hash2(vec2(band, t)) - 0.5) * 0.32 * step(0.72, hash2(vec2(band + 9.0, t))) * (0.25 + uSnareHit), 0.0); }
  return vec2(0.0);
}
/** What stands behind, its front painted out, moving the way the cover moves; it goes on past the cover's edges. */
vec4 place(vec2 q) {
  // Past the edges it goes out of focus: its light and shapes go on, but no writing back to front.
  haze = 3.2 * smoothstep(0.0, 0.3, max(abs(q.x), abs(q.y)) - 1.0);
  vec2 at = onward(q + stir(q, 1.0));
  vec3 c; float ink;
  if (uArtMove == 1) {
    // Its lines run: two copies carried along them, the one fading in as the other fades out.
    vec2 home = onward(q);
    vec2 way = lines(home).xy * 0.34;
    float a = fract(uRide * 0.22), b = fract(a + 0.5), w = abs(a * 2.0 - 1.0);
    vec2 qa = at - way * (a - 0.5), qb = at - way * (b - 0.5);
    c = mix(behind(qa), behind(qb), w); ink = mix(told(qa).z, told(qb).z, w);
    ink *= 0.75 + 2.4 * length(way) * pow(0.5 + 0.5 * sin(length(q - uArtFocus) * 9.0 - uRide * 3.0), 3.0);
  } else { c = behind(at); ink = told(at).z; }
  if (uArtMove == 5) {
    // Something falls through the air of it.
    vec2 g = vec2(q.x * 44.0, q.y * 4.0 + uRide * (0.9 + hash1(floor(q.x * 44.0)) * 1.3));
    ink = max(ink, step(0.93, hash2(floor(g))) * smoothstep(1.0, 0.1, fract(g.y)) * smoothstep(0.0, 0.1, fract(g.y)) * 0.6);
  }
  vec4 here = vec4(full(c), mix(drawn(ink, lines(at).z), 0.1 + 0.9 * ink, min(haze, 1.0)));
  haze = 0.0;
  return here;
}
/** A thin white beam once a bar, and flecks of light on the snare. */
vec4 sparkle(vec4 col, vec2 q, vec2 p) {
  float beam = exp(-pow((q.x * 0.8 - q.y * 0.6 - (uBar * 4.2 - 2.1)) * 14.0, 2.0)) * uLive;
  col.rgb *= 1.0 + 0.9 * beam;
  return over(col, lit(vec3(1.0), step(1.0 - 0.006 * uSnareHit, hash2(floor(p * 40.0) + floor(uBeat * 4.0))) * 0.7));
}
/** The cover with what stands in front standing out: lean is which way we look past it, swell how far it comes at us. */
vec4 relief(vec2 q, vec2 lean, float swell, vec4 col) {
  // In from the front until the relief is met.
  for (int i = 0; i < 22; i++) {
    float h = 1.0 - float(i) / 22.0;
    vec2 at = q + lean * (h - 0.35);
    at = uArtFocus + (at - uArtFocus) / mix(1.0, swell, h);
    if (!within(at)) continue;
    at = nod(at + stir(at, 1.0 - h) * step(0.05, 1.0 - h));
    vec3 d = told(at);
    // At its own edges it lies down into the place round it, so no frame shows.
    float hem = smoothstep(1.0, 0.86, max(abs(at.x), abs(at.y)));
    if (d.x * hem < h) continue;
    if (d.x * hem - h > 0.16 && i > 0) break;   // behind its edge: the painted-out picture shows
    float e = 0.03 / max(reading, 1.0);
    vec2 slope = vec2(told(at + vec2(e, 0.0)).x - told(at - vec2(e, 0.0)).x, told(at + vec2(0.0, e)).x - told(at - vec2(0.0, e)).x);
    float side = dot(slope, vec2(cos(uBeat * TAU / 8.0), sin(uBeat * TAU / 8.0)));
    vec3 l = lines(at);
    float ink = drawn(crisp(d.y, at), l.z);
    // The far parts of the front layer run and glow with the backdrop.
    float far = 1.0 - smoothstep(0.2, 0.55, d.x);
    // A light goes round it, once in two bars: one side of everything lit, the other let go.
    ink = ink * (0.92 + 0.35 * uKickHit * d.x) * (1.0 - clamp(side * 1.5, -0.4, 0.6));
    float rim = l.z * (0.06 + 0.3 * uSnareHit + 0.5 * uDrop) * d.x;
    vec4 hit = vec4(mix(full(front(at)) * ink, vec3(1.0), clamp(rim, 0.0, 0.6)), clamp(ink + rim, 0.0, 1.0));
    return uArtMove == 1 || uArtMove == 5 ? mix(hit, col * 1.1, far * 0.7) : hit;
  }
  return col;
}
/** It gathers out of dust when it comes on, and shivers to dust in a build. */
vec2 dusty(vec2 q) {
  float dust = exp(-uSceneTime * 2.6) + 0.05 * uBuild * uBuild;
  vec2 grain = floor(q * 46.0);
  return q + (vec2(hash2(grain), hash2(grain + 31.0)) - 0.5) * dust * 0.9;
}
`;

/** The cover as a place, as wide as the screen: what stands in front stands out, the camera sways round it and moves in, its lines run. */
const ALBUM: AsciiSceneDef = {
  id: "album", album: true, trail: 0.12, under: 0.3,
  suits: { idle: 1, intro: 3, groove: 2, breakdown: 3, build: 1, drop: 1 },
  glsl: /* glsl */ `${ART}
vec4 scene(vec2 p) {
  // On an upright screen the cover fills the width.
  p /= min(uAspect, 1.0);
  float wide = max(uAspect, 1.0);
  // Eight bars: the whole cover, then in to what it is of, and back out.
  float in1 = smoothstep(0.15, 0.55, fract(uBeat / 32.0)) * (1.0 - smoothstep(0.86, 1.0, fract(uBeat / 32.0)));
  float zoom = mix(1.0, 0.62, in1) * (1.0 - 0.035 * uKickHit);
  reading = 1.0 / zoom;
  vec2 q = dusty(p * zoom + uArtFocus * 0.8 * in1 * (1.0 - zoom) * 1.6);
  vec2 lean = vec2(sin(uBeat * TAU / 16.0), 0.55 * cos(uBeat * TAU / 12.0)) * (0.15 + 0.08 * uBass);
  vec4 back = place(q + lean * 0.12);
  // Out in the wings its place is lit by the sound, a column of it for each part of the spectrum: up from the ground, out
  // from the middle or down from above, each album its own way.
  float past = max(abs(q.x) - 1.0, 0.0), x = clamp(past / max(wide - 1.0, 0.3), 0.0, 1.0);
  float n = floor(uCells.x * (1.0 - 1.0 / wide) * 0.5 / 5.0);
  float level = spectrum((floor(x * n) + 0.5) / n);
  float way = floor(hash1(uArtFocus.x * 91.0 + uArtFocus.y * 37.0) * 3.0);
  float up = way < 0.5 ? q.y * 0.5 + 0.5 : way < 1.5 ? abs(q.y) : 0.5 - q.y * 0.5, top = 0.1 + level * (way < 1.5 ? 0.8 : 1.0) * uLive;
  float lamp = mix(0.42, 1.25, smoothstep(0.02, -0.02, up - top)) + 0.9 * smoothstep(0.03, 0.0, abs(up - top)) * uLive;
  // A grey sleeve's wings are only fog: they keep back.
  float tint = max(back.r, max(back.g, back.b)) - min(back.r, min(back.g, back.b));
  back.a *= mix(1.0, mix(0.5, 1.0, smoothstep(0.08, 0.4, tint)), smoothstep(0.0, 0.3, past));
  back.a = max(back.a, 0.1 * smoothstep(0.0, 0.1, past)) * mix(1.0, lamp * (1.0 - 0.3 * x), smoothstep(0.0, 0.3, past));
  back.a = clamp(back.a, 0.0, 1.0);
  vec4 col = relief(q, lean, 1.0 + 0.1 * uBass + 0.06 * uKickHit, vec4(back.rgb * back.a, back.a) * 0.9);
  return sparkle(col, q, p) * (0.92 + 0.12 * uLevel);
}
` };

/** Up close: the cover as wide as the screen, looked over a part at a time, a new part every two bars. */
const CLOSE: AsciiSceneDef = {
  id: "close", album: true, variation: true, trail: 0.1, under: 0.26,
  suits: { idle: 1, intro: 1, groove: 3, breakdown: 2, build: 2, drop: 2 },
  glsl: /* glsl */ `${ART}
vec4 scene(vec2 p) {
  float wide = max(uAspect, 1.0);
  p /= min(uAspect, 1.0);
  // Each shot starts somewhere of its own and drifts; every other one is of what the cover is of.
  float shot = floor(uBeat / 8.0), go = fract(uBeat / 8.0);
  float r1 = hash1(shot * 1.7 + 3.0), r2 = hash1(shot * 2.3 + 11.0), r3 = hash1(shot * 3.1 + 5.0);
  bool subject = mod(shot, 2.0) < 1.0;
  float near = wide * (subject ? mix(1.12, 1.4, r3) : mix(1.05, 1.9, r3));
  near *= 1.0 + 0.09 * go + 0.03 * uKickHit;
  vec2 room = max(vec2(1.0) - vec2(wide, 1.0) / near, vec2(0.0));        // how far the camera may go before the edge shows
  vec2 at = subject ? uArtFocus + vec2(0.0, 0.1) : mix(vec2(r1, r2) * 2.0 - 1.0, uArtFocus, 0.45);
  at += (vec2(r2, r1) - 0.5) * 0.34 * (go - 0.5) * (subject ? 0.6 : 1.6);
  at = clamp(at, -room, room);
  reading = near;
  vec2 q = p / near + at;
  // The cut: rows of it slide into place.
  float cut = exp(-go * 26.0) * uLive;
  q.x += (hash2(vec2(floor(p.y * 9.0), shot)) - 0.5) * cut * 0.8;
  q = dusty(q);
  vec2 lean = vec2(sin(uBeat * TAU / 16.0 + shot), 0.5 * cos(uBeat * TAU / 12.0)) * (0.11 + 0.06 * uBass);
  vec4 back = place(q + lean * 0.12);
  vec4 col = relief(q, lean, 1.0 + 0.07 * uBass + 0.05 * uKickHit, vec4(back.rgb * back.a, back.a) * 0.9);
  return sparkle(col, p * 0.6, p) * (0.95 + 0.12 * uLevel + 0.4 * cut);
}
` };

/** The cover ploughed into lines, one behind the other: they rise where it is near and bright, and the sound runs along them. */
const RIDGES: AsciiSceneDef = {
  id: "ridges", album: true, variation: true, trail: 0, under: 0.1, strokes: 0.3,
  suits: { idle: 1, intro: 2, groove: 2, breakdown: 3, build: 3, drop: 1 },
  glsl: /* glsl */ `${ART}
vec4 scene(vec2 p) {
  p /= min(uAspect, 1.0);
  float wide = max(uAspect, 1.0);
  // As many lines as there are rows to keep them apart.
  float gap = 2.0 / floor(clamp(uCells.y * 0.48 * min(uAspect, 1.0), 12.0, 50.0)), thick = 0.95 / (uCells.y * min(uAspect, 1.0));
  float high = 1.0 / min(uAspect, 1.0);
  float sway = 0.1 * sin(uBeat * TAU / 32.0);
  float tall = (0.3 + 0.08 * uKickHit + 0.12 * uDrop) * smoothstep(0.0, 1.6, uSceneTime);
  vec4 col = vec4(0.0);
  float low = floor((p.y + 1.12) / gap);
  // From the furthest line this could be on to the nearest: each hides what it stands in front of.
  for (int i = -1; i <= 11; i++) {
    float k = low - float(i);
    float y0 = k * gap - 1.12;
    vec2 q = vec2((p.x + sway * (y0 - 0.2)) * (1.02 - 0.05 * y0), y0 * 1.02 + 0.06);
    if (q.y > high || q.y < -high - 0.25) continue;
    // On a tall screen the ground goes on above and below it.
    float past = max(max(abs(q.x), high > 1.0 ? abs(q.y) : 0.0) - 1.0, 0.0);
    vec2 at = nod(onward(q));
    haze = 2.6 * smoothstep(0.0, 0.3, past);
    vec3 d = told(at);
    float in1 = smoothstep(0.12, 0.0, past);
    float ink = mix(d.z, d.y, in1);
    float h = mix(d.z * 0.35, d.x * 0.62 + d.y * 0.38, in1);
    // Outside it the ground is the sound's: low notes by the cover, high ones far out.
    float x = clamp(past / max(max(wide, high) - 1.0, 0.3), 0.0, 1.0);
    float sound = spectrum(x) * (0.55 + 0.45 * sin(q.x * 38.0 + k * 2.1 - uBeat * PI)) * (1.0 - in1) * uLive;
    h = h * tall * mix(0.6, 1.0, in1) + sound * 0.3 * (high > 1.0 ? 0.6 : exp(-pow((q.y + 0.15) * 1.6, 2.0)));
    h += 0.018 * uBass * sin(q.x * 6.0 - uBeat * PI + k * 0.35);
    float d1 = p.y - (y0 + h);
    if (d1 > thick) continue;
    float line = smoothstep(thick, thick * 0.35, abs(d1));
    vec3 c = mix(full(behind(at)), full(front(at)), in1);
    // Light runs down through the lines with the bar.
    float run = exp(-pow((fract(k * gap * 0.25 + uBar) - 0.5) * 9.0, 2.0)) * uLive;
    float light = (0.2 + 1.1 * press(ink)) * mix(0.62, 1.0, in1) * (1.0 + 0.6 * run + 0.35 * uKickHit * h * 3.0) + sound * 0.5;
    col = vec4(c * light * line, line * clamp(0.35 + light, 0.0, 1.0) * smoothstep(0.03, 0.12, light));
    if (line < 0.05) col = vec4(c * light * 0.05, 0.0);
    if (d1 < -thick) { col = vec4(0.0); }
  }
  return col;
}
` };

/** A row of prints of it, each in two of its colours; on every beat another is given all of them and steps forward. */
const PRINTS: AsciiSceneDef = {
  id: "prints", album: true, variation: true, trail: 0.1, under: 0.3,
  suits: { groove: 2, build: 2, drop: 3 },
  glsl: /* glsl */ `${ART}
vec4 scene(vec2 p) {
  // Each about as wide as it is tall: three on the club's wall, two on a television, one above the other on a phone.
  vec2 n = uAspect > 1.0 ? vec2(floor(uAspect * 1.12 + 0.05), 1.0) : vec2(1.0, floor(1.12 / uAspect + 0.05));
  vec2 span = vec2(uAspect, 1.0) * 2.0 / n;
  vec2 cell = floor((p + vec2(uAspect, 1.0)) / span);
  float i = cell.x + cell.y, count = n.x + n.y - 1.0;
  vec2 q = p + vec2(uAspect, 1.0) - (cell + 0.5) * span;
  float beat = floor(uBeat), turnOf = mod(floor(beat * 0.5) * 2.0 + mod(beat, 2.0), count);
  bool on = abs(turnOf - i) < 0.5;
  float hit = on ? exp(-uPhase * 3.0) * uLive : 0.0;
  // They come up one after the other.
  float rise = smoothstep(0.0, 0.35, uSceneTime - i * 0.18);
  q.y += (1.0 - rise) * 2.2 * (mod(i, 2.0) < 0.5 ? 1.0 : -1.0);
  vec2 edge = span * 0.5 - abs(q);
  float size = max(span.x, span.y) * 0.5;
  // As much of the cover as fits, about what it is of; every other one is looked at from nearer.
  float near = size * (mod(i + floor(uBeat / 16.0), 2.0) < 0.5 ? 1.02 : 1.35) * (1.0 + 0.07 * hit);
  vec2 room = max(vec2(1.0) - span * 0.5 / near, vec2(0.0));
  reading = near;
  vec2 at = q / near + clamp(uArtFocus, -room, room);
  vec2 lean = vec2(sin(uBeat * TAU / 16.0 + i * 2.1), 0.4) * 0.08;
  vec4 back = place(at + lean * 0.1);
  vec4 col = relief(at, lean, 1.0 + 0.12 * hit, vec4(back.rgb * back.a, back.a) * 0.9);
  float ink = clamp(col.a, 0.0, 1.0);
  // Two colours: the ground in the one, what is drawn in the other, in steps as a print has.
  float step3 = floor(ink * 3.99) / 3.0;
  float k = (i + floor(uBeat / 8.0)) / 3.0;
  vec3 ground = full(pal(k)), top = full(pal(k + 0.334));
  ground *= ground; top = mix(top * top, vec3(1.0), 0.12 + 0.3 * step(0.99, step3));
  vec4 print = vec4(mix(ground * 0.42, top, smoothstep(0.2, 0.7, step3)) * (0.42 + 0.58 * step3), 0.3 + 0.62 * step3);
  col = mix(print, vec4(col.rgb * 1.15, col.a), on ? smoothstep(0.0, 0.08, uPhase) * (1.0 - smoothstep(0.86, 1.0, uPhase) * 0.6) * uLive : 0.0);
  col *= smoothstep(0.0, 0.03, min(edge.x, edge.y) - 0.012) * rise;
  return col * (0.9 + 0.25 * hit);
}
` };

/** Flying into the cover for ever: its front goes past you, and behind it stands the cover again. */
const DIVE: AsciiSceneDef = {
  id: "dive", album: true, trail: 0.35, trailZoom: 0.02, under: 0.26,
  suits: { drop: 3, build: 3, groove: 1 },
  glsl: /* glsl */ `${ART}
vec4 scene(vec2 p) {
  p = turn(0.22 * sin(uBeat * TAU / 32.0) + 0.1 * uDrop) * p;
  p -= vec2(sin(uBeat * TAU / 16.0), cos(uBeat * TAU / 24.0)) * 0.05;
  float z = uRide * 0.16;
  float go = fract(z);
  // All round it the light of the place it leads to, breathing with the bass.
  vec4 col = place(p * 0.8 + sign(p) * smoothstep(0.7, 1.4, abs(p.x)) * vec2(0.6, 0.0));
  col = vec4(col.rgb, 1.0) * col.a * (0.3 + 0.3 * uBass + 0.25 * uKickHit) * smoothstep(0.4, 1.6, length(p));
  // From the furthest copy to the nearest.
  for (int i = 5; i >= 0; i--) {
    float depth = float(i) + 1.0 - go;                      // 0 at the glass, 6 far off
    float size = 0.9 * max(1.0, uAspect * 0.62) * pow(1.9, 2.1 - depth);
    vec2 q = p / size + uArtFocus * smoothstep(1.6, 0.0, depth);
    if (!within(q)) continue;
    reading = size;
    q = nod(q);
    vec3 d = told(q);
    // As it comes at you its background goes first, then all but what stood nearest.
    float gone = smoothstep(2.6, 0.3, depth) * 1.12;
    float here = smoothstep(gone - 0.08, gone + 0.04, d.x + 0.02);
    float fog = smoothstep(6.0, 2.4, depth);
    float frame = smoothstep(0.955, 0.975, max(abs(q.x), abs(q.y))) * (1.0 - smoothstep(0.6, 1.0, gone));
    float edge = smoothstep(0.1, 0.0, abs(d.x + 0.02 - gone)) * step(0.05, gone);
    float ink = clamp(drawn(crisp(d.y, q), lines(q).z) * (0.85 + 0.35 * uKickHit) + lines(q).z * 0.25 * uSnareHit, 0.0, 1.0) * fog;
    vec3 c = mix(full(front(q)), uColC, edge * 0.7);
    ink = max(ink, edge * 0.9 * here * fog);
    col = mix(col, vec4(c * ink, ink), here);
    col = over(col, lit(mix(pal(0.33 * (floor(z) + float(i))), vec3(1.0), 0.25), frame * fog * (0.5 + 0.5 * uKickHit)));
  }
  return col;
}
` };

/**
 * Tame Impala's Currents: a steel ball rolling away up a field of lines that all run to one far point. They crowd
 * aside to let it by; behind it they are stirred up, and what is under them shows, molten.
 */
const CURRENTS: AsciiSceneDef = {
  id: "currents", own: "currents", trail: 0, under: 0.07, strokes: 0.2,
  suits: { intro: 3, groove: 3, breakdown: 2, build: 2, drop: 3 },
  glsl: /* glsl */ `
vec4 scene(vec2 p) {
  p /= min(uAspect, 1.0);
  float wide = max(uAspect, 1.0);
  p.x += 0.05 * wide * sin(uBeat * TAU / 48.0);
  float R = 0.41 * (1.0 + 0.05 * uKickHit);
  vec2 ball = vec2(0.02 * wide, -0.04 + 0.025 * sin(uBeat * TAU / 8.0));
  // The far point: up over the top, set so that the ball's own line leans as a backslash does.
  float vy = 3.5;
  vec2 far = vec2(ball.x - 0.52 * (vy - ball.y), vy);
  float dist = far.y - p.y;
  float lane = (p.x - far.x) / dist, mine = (ball.x - far.x) / (far.y - ball.y);
  // As many lines as the letters can keep apart: three or four of them to a line at the foot.
  float K = floor(clamp(uCells.x * (vy + 1.0) / (2.0 * wide) / 3.7, 24.0, 110.0));

  vec2 up = normalize(far - ball), side = vec2(up.y, -up.x);
  vec2 q = p - ball;
  float ahead = dot(q, up), across = dot(q, side), behind = -ahead;
  float swell = uBass * 0.5 + uDrop * 1.3 + 0.35 * uKickHit;
  // The narrow hot channel it leaves, wandering as it goes.
  float snake = (0.13 * sin(behind * 5.2 - uRide * 1.1) + 0.05 * sin(behind * 11.0 - uRide * 1.9)) * smoothstep(0.1, 1.0, behind);
  float gap = mix(0.055, 0.085, uBass) * (1.0 + 0.8 * uDrop) * smoothstep(-R * 0.4, R * 0.6, behind);
  float clear = R * (ahead > 0.0 ? exp(-pow(ahead / (R * 1.25), 2.0)) : max(exp(-pow(behind / (R * 1.05), 2.0)), 0.0));
  float a = across - snake;
  float hole = max(clear, gap);
  float before = sign(a) * sqrt(max(a * a - hole * hole, 0.0));
  float push = before - across;
  // Stirred lines: each has a wiggle of its own, handed on down the wake, strongest by the channel.
  float stir = smoothstep(0.05, 0.45, behind) * smoothstep(behind * 0.62 + R * 1.15, behind * 0.2 + R * 0.35, abs(across));
  vec2 w = vec2(across * 3.4, behind * 1.5 - uRide * 0.55);
  float n = fbm2(w * 1.7 + 3.0 * vec2(noise2(w * 0.9), noise2(w * 0.9 + 17.0)));
  push += (n - 0.47) * (0.72 + 0.6 * swell) * stir;
  // A ripple runs out over the still ones from every kick.
  float r = length(q);
  push += 0.008 * uKickHit * sin(r * 16.0 - uPhase * 14.0) * exp(-r * 0.9) * (1.0 - stir);
  lane += push * dot(side, vec2(1.0, 0.0)) * 1.08 / dist;
  lane += 0.0016 * sin(dist * 9.0 + p.x * 1.6 - uBeat * PI / 4.0) * (1.0 + 2.0 * uBass);

  float f = fract((lane - mine) * K + 0.5), k = floor((lane - mine) * K + 0.5);
  float ridge = smoothstep(0.46, 0.14, abs(f - 0.5));
  // Lit from the left and near, going down into the dark over the top right.
  float near = smoothstep(vy - 0.9, vy + 1.0, dist);
  float left = smoothstep(0.62 * wide, -0.95 * wide, p.x + 0.35 * p.y);
  float dome = 0.98 - 0.3 * pow(max(p.x / wide + 0.52, 0.0), 2.0) + 0.02 * spectrum(clamp(p.x / wide * 0.5 + 0.5, 0.0, 1.0)) * uLive;
  float sky = smoothstep(dome, dome - 0.42, p.y);
  vec3 c = mix(vec3(0.17, 0.09, 0.62), vec3(0.42, 0.17, 0.86), near);
  c = mix(c, vec3(0.93, 0.72, 0.98), left * left * (0.35 + 0.65 * near));
  float light = (0.32 + 0.34 * near + 0.42 * left * near) * sky;
  // Light runs away down the lines, each in its own time; the voice brings up the ones it likes.
  float run = fract(dist * 0.28 + uRide * 0.16 + hash1(k) * 1.0);
  light *= 0.78 + 0.6 * pow(run, 6.0) + 0.3 * uVocals * step(0.8, hash1(k + floor(uBeat)));
  light *= 1.0 + 0.5 * uDrop + 0.35 * stir * (0.5 + n);
  float ink = ridge * clamp(0.5 + 0.55 * light, 0.0, 1.0) * smoothstep(0.02, 0.3, sky);
  vec4 col = vec4(c * light * 1.5 * ridge, ink);
  // Its own line, red hot down to it.
  if (ahead > R * 0.7) {
    float red = smoothstep(0.052 + 0.016 * uKickHit, 0.02, abs(across + (lane - mine) * 0.0)) * sky;
    float beat = 0.75 + 0.6 * exp(-pow(fract(uBeat * 0.5) * 2.6 - (ahead - R) - 0.1, 2.0) * 9.0) + 0.3 * uKickHit;
    col = over(col, vec4(vec3(1.0, 0.055, 0.07) * beat * red, red));
  }
  // Behind, in the channel: red, then orange, then gold.
  float hot = smoothstep(gap * 1.25, gap * 0.7, abs(a)) * smoothstep(R * 0.75, R * 1.05, behind);
  vec3 melt = mix(mix(vec3(1.0, 0.08, 0.12), vec3(1.0, 0.36, 0.05), smoothstep(R, 0.75, behind)), vec3(1.0, 0.78, 0.08), smoothstep(0.7, 1.25, behind));
  float boil = 0.78 + 0.35 * noise2(vec2(a * 22.0, behind * 9.0 - uRide * 3.0)) + 0.35 * uKickHit;
  col = over(col, vec4(melt * hot * boil, hot * (0.55 + 0.4 * noise2(vec2(a * 30.0, behind * 12.0 - uRide * 3.5)))));
  // The dark it stands in, then the ball: chrome, with the field, the sky and the red line in it.
  col *= smoothstep(R * 0.98, R * 1.2, length(q + vec2(0.02, 0.045)));
  if (r < R) {
    vec3 nn = vec3(q / R, sqrt(max(1.0 - r * r / (R * R), 0.0)));
    vec3 re = reflect(vec3(0.0, 0.0, -1.0), nn);
    float ground = smoothstep(0.12, -0.12, re.y - 0.15);
    // The lines, drawn in to its middle and rolling under.
    float bands = smoothstep(0.1, 0.75, sin((nn.y * 1.2 + 0.25 * nn.x * nn.x) * 26.0 / (0.55 + nn.z) + uRide * 1.7));
    float l = ground * bands * (0.3 + 0.3 * (1.0 - nn.z)) + (1.0 - ground) * 0.07;
    vec3 c2 = mix(vec3(0.72, 0.68, 0.85), vec3(0.62, 0.42, 0.95), 0.5 * ground * (1.0 - left));
    // A window's light on its shoulder, long and soft edged, and a rim.
    vec2 h = turn(-0.5) * (nn.xy - vec2(-0.33, 0.36));
    float shoulder = smoothstep(1.0, 0.45, length(h / vec2(0.6, 0.34)));
    l += shoulder * (0.95 + 0.3 * uKickHit);
    l += 0.4 * pow(1.0 - nn.z, 3.0) * smoothstep(0.4, -0.7, nn.x + nn.y * 0.4);
    vec3 cc = mix(c2, vec3(1.0), clamp(shoulder * 1.3, 0.0, 1.0));
    float redIn = smoothstep(0.16, 0.05, abs(dot(nn.xy, side))) * smoothstep(0.72, 0.95, dot(nn.xy, up)) + smoothstep(0.24, 0.05, abs(dot(nn.xy, side) - 0.1)) * smoothstep(0.7, 0.96, -dot(nn.xy, up));
    cc = mix(cc, dot(nn.xy, up) > 0.0 ? vec3(1.0, 0.1, 0.1) : vec3(1.0, 0.3, 0.12), clamp(redIn, 0.0, 1.0));
    l = max(l, redIn * 0.85);
    col = vec4(cc * l, clamp(l, 0.0, 1.0));
  }
  return col;
}
` };

/** Tame Impala's The Slow Rush: the red room the desert has got into. The sand creeps, the door keeps time. */
const ROOM: AsciiSceneDef = {
  id: "room", own: "room", trail: 0, under: 0.1, strokes: 0.3,
  suits: { intro: 3, groove: 3, breakdown: 3, build: 2, drop: 3 },
  glsl: /* glsl */ `
const vec2 CORNER = vec2(1.45, 4.3);   // where the two walls meet: x, z
const float TOP = 2.75;
/** The sand's height: banked under the window and by the door, moving in slow waves. */
float sand(vec2 g) {
  float bank = 0.62 * exp(-dot((g - vec2(-1.5, 4.5)) * vec2(0.75, 0.8), (g - vec2(-1.5, 4.5)) * vec2(0.75, 0.8))) + 0.72 * exp(-dot((g - vec2(1.7, 3.0)) * vec2(0.9, 1.1), (g - vec2(1.7, 3.0)) * vec2(0.9, 1.1)));
  float roll = 0.11 * sin(g.x * 1.3 + g.y * 0.9 - uRide * 0.18) + 0.07 * sin(g.x * 0.7 - g.y * 2.1 + uRide * 0.13 + 1.0);
  float surge = (0.1 * uBass + 0.3 * uDrop) * sin(g.y * 2.2 + g.x * 0.6 - uRide * 0.9) * smoothstep(4.5, 2.0, g.y);
  return -0.12 + bank + roll * (1.0 + 0.5 * uMelody) + surge;
}
/** The window at a spot on the back wall: 0 wall, 1 frame, 2 glass. */
float window(vec2 w) {
  vec2 q = w - vec2(-1.5, 1.32);
  float d = q.y > 0.0 ? length(q) - 0.74 : max(abs(q.x) - 0.74, -q.y - 1.3);
  return d < -0.09 ? 2.0 : d < 0.0 ? 1.0 : 0.0;
}
/** Each piece comes down into place in its turn, on the beats after the scene starts. */
float landed(float k) { return smoothstep(0.0, 0.3, uSceneTime - 0.25 - k * 0.38); }
vec4 scene(vec2 p) {
  p /= min(uAspect, 1.0);
  vec3 ro = vec3(-0.35 + 0.14 * sin(uBeat * TAU / 64.0), 1.12, -0.35 + 0.12 * sin(uBeat * TAU / 48.0));
  float zoom = 1.42 + 0.05 * uKickHit;
  vec3 rd = normalize(vec3(p.x + 0.02, p.y * 1.0 + 0.03, zoom));
  rd.xz = turn(0.07 + 0.05 * sin(uBeat * TAU / 80.0)) * rd.xz;
  float edge = uCells.x / (2.0 * max(uAspect, 1.0));   // letters to a unit of p
  // The walls and the ceiling.
  float ta = (CORNER.y - ro.z) / max(rd.z, 1e-4), tb = rd.x > 1e-4 ? (CORNER.x - ro.x) / rd.x : 1e4, tl = rd.x < -1e-4 ? (-4.9 - ro.x) / rd.x : 1e4;
  float tc = rd.y > 1e-4 ? (TOP - ro.y) / rd.y : 1e4;
  float t = min(min(ta, tb), min(tc, tl));
  vec3 h = ro + rd * t;
  vec3 c = vec3(0.0); float ink = 0.0, light = 0.0;
  // How near the wall is to the window's light.
  float day = exp(-0.32 * dot(h - vec3(-1.5, 1.2, 4.3), h - vec3(-1.5, 1.2, 4.3)));
  vec3 red = vec3(0.86, 0.045, 0.02);
  if (t == tc) {
    // Boards running to the corner.
    float s = fract((h.x - h.z * 0.35) * 4.2);
    ink = smoothstep(0.42, 0.16, abs(s - 0.5)); light = 0.3 + 0.35 * day; c = red * 0.75; ink *= landed(2.0);
  } else {
    bool back = t == ta;
    float along = back ? h.x : h.z;
    // Papered in upright lines, as many as the letters can keep apart.
    float lines = exp2(floor(log2(clamp(edge / (abs(dFdx(along)) / max(abs(dFdx(p.x)), 1e-6) + 1e-4) / 2.2, 2.0, 64.0))));
    float s = fract(along * lines);
    ink = smoothstep(0.48, 0.2, abs(s - 0.5));
    float bar = spectrum(back ? clamp((h.x + 4.9) / 6.4, 0.0, 1.0) : clamp((4.3 - h.z) / 4.0, 0.0, 1.0));
    light = 0.42 + 0.5 * day + 0.45 * smoothstep(0.05, 0.0, h.y - 0.4 - bar * 1.9) * uLive * 0.8 + 0.1 * uKickHit;
    light *= smoothstep(-0.2, 0.5, h.y) * 0.4 + 0.6;
    c = mix(red, vec3(1.0, 0.2, 0.05), day * 0.6);
    ink *= back ? landed(0.0) : t == tb ? landed(1.0) : landed(0.0);
    if (!back) light *= 0.72;
    if (back) {
      float w = window(h.xy);
      vec2 q = h.xy - vec2(-1.5, 1.32);
      if (w > 1.5) {
        // Day outside: sky over a pale desert, clouds going by; glazing bars across it.
        float land = 0.28 + 0.06 * sin(h.x * 4.0 + 1.0);
        vec3 out1 = q.y > land ? mix(vec3(0.62, 0.82, 0.9), vec3(0.2, 0.46, 0.62), smoothstep(land, 0.75, q.y)) : vec3(1.0, 0.84, 0.6);
        out1 = mix(out1, vec3(1.0), smoothstep(0.52, 0.75, fbm2(vec2(q.x * 2.5 - uRide * 0.05, q.y * 5.0))) * step(land, q.y));
        float bars = min(min(abs(q.x), abs(abs(q.x) - 0.38)), min(abs(q.y - 0.02), abs(q.y + 0.52) + (abs(q.x) > 9.0 ? 1.0 : 0.0)));
        float glaze = smoothstep(0.018, 0.034, bars);
        c = mix(vec3(0.95, 0.22, 0.06), out1, glaze); light = mix(0.7, 0.92 + 0.2 * uKickHit, glaze); ink = mix(0.55, q.y > land ? 0.66 : 0.9, glaze) ;
        ink *= landed(3.0); if (landed(3.0) < 0.5) c = vec3(0.0);
      } else if (w > 0.5) { c = vec3(1.0, 0.3, 0.08); light = 0.95; ink = 0.85 * landed(3.0); }
    } else if (t == tb) {
      // The doorway, a lit room beyond it, and sand coming through.
      vec2 q = vec2(h.z - 3.05, h.y - 0.75);
      float d = max(abs(q.x) - 0.52, abs(q.y) - 0.98);
      if (d < 0.0) {
        float in1 = max(abs(q.x + 0.12) - 0.2, abs(q.y - 0.05) - 0.42);
        c = in1 < 0.0 ? vec3(1.0, 0.8, 0.78) : vec3(0.55, 0.06, 0.03); light = in1 < 0.0 ? 0.95 : 0.35; ink = (in1 < 0.0 ? 0.92 : 0.3) * landed(4.0);
      } else if (d < 0.09) { c = vec3(1.0, 0.42, 0.12); light = 0.9; ink = 0.8 * landed(4.0); }
    }
  }
  vec4 col = vec4(c * light, 1.0) * ink; col.a = clamp(ink, 0.0, 1.0);
  // The door: slams on the beat and falls open again.
  float open = 1.25 * smoothstep(0.0, 0.75, uPhase) * (1.0 - smoothstep(0.86, 1.0, uPhase)) * uLive + 0.7 * (1.0 - uLive) + 0.08;
  vec3 hinge = vec3(CORNER.x - 0.02, 0.0, 3.57);
  vec3 leaf = vec3(-sin(open), 0.0, -cos(open)), nl = vec3(leaf.z, 0.0, -leaf.x);
  float td = dot(hinge - ro, nl) / dot(rd, nl);
  if (td > 0.0 && td < t + 0.05) {
    vec3 at = ro + rd * td; float along = dot(at - hinge, leaf);
    if (along > 0.0 && along < 1.02 && at.y < 1.73 && at.y > -0.3) {
      vec2 e = vec2(min(along, 1.02 - along), 1.73 - at.y);
      float board = smoothstep(0.42, 0.15, abs(fract(at.y * 7.0) - 0.5));
      float rim = step(min(e.x, e.y), 0.06);
      float k = max(board * 0.75, rim);
      col = mix(col, vec4(vec3(1.0, 0.42, 0.1) * (0.6 + 0.35 * rim) * k, k), landed(5.0)); t = td;
    }
  }
  // The sand.
  if (rd.y < 0.22) {
    float near = 0.5, was = 0.0, hit = -1.0;
    for (int i = 0; i < 44; i++) {
      vec3 at = ro + rd * near;
      if (near > t + 0.15) break;
      float over1 = at.y - sand(at.xz);
      if (over1 < 0.0) { hit = mix(was, near, 0.5); break; }
      was = near; near += max(over1 * 0.6, 0.035);
    }
    if (hit > 0.0 && hit < t + 0.02) {
      for (int i = 0; i < 4; i++) { vec3 at = ro + rd * hit; float o = at.y - sand(at.xz); hit += o * 0.5; }
      vec3 at = ro + rd * hit; vec2 g = at.xz;
      float e = 0.05;
      vec3 n = normalize(vec3(sand(g - vec2(e, 0)) - sand(g + vec2(e, 0)), 2.0 * e, sand(g - vec2(0, e)) - sand(g + vec2(0, e))));
      // Sunlight through the window: back along the sun to the wall, and is that glass?
      vec3 sun = normalize(vec3(-0.12, 0.62, 1.0));
      float back = (CORNER.y - at.z) / sun.z; vec2 w = (at + sun * back).xy;
      float lit1 = window(w) > 1.5 ? 1.0 : 0.0;
      // Wind ripples, close as the letters allow, lying across the slope and creeping.
      float fine = floor(clamp(edge * zoom / hit * 0.17, 2.0, 9.0));
      float wobble = 0.35 * noise2(g * 1.6) + 0.25 * sin(g.x * 1.1 + 0.6) + 0.9 * at.y;
      float ripple = fract((g.y * 0.85 + g.x * 0.22 + wobble) * fine - uRide * 0.22);
      float ridge = smoothstep(0.46, 0.14, abs(ripple - 0.5));
      float facing = max(dot(n, normalize(vec3(-0.55, 0.5, 0.65))), 0.0);
      float l = 0.26 + 0.6 * facing * facing + lit1 * 0.75 * (0.9 + 0.3 * uKickHit) + 0.25 * day;
      l *= smoothstep(0.2, 1.6, hit) * 0.45 + 0.55;
      // A crest of light rolls towards you with the bar.
      l *= 1.0 + 0.8 * exp(-pow(hit - (5.0 - 5.2 * uBar), 2.0) * 7.0) * uLive;
      vec3 s = mix(vec3(0.62, 0.17, 0.07), vec3(1.0, 0.52, 0.24), clamp(facing * 0.9, 0.0, 1.0)); s = mix(s, vec3(1.0, 0.82, 0.55), lit1 * 0.8);
      float k = ridge * clamp(0.45 + l * 0.6, 0.0, 1.0);
      col = mix(col, vec4(s * l * ridge, k), landed(at.x < 0.2 ? 6.0 : 7.0));
    }
  }
  // Grains on the wind, from the window across the room.
  vec2 g = vec2(p.x * 30.0 - uRide * (7.0 + 14.0 * uDrop), p.y * 22.0 + 2.0 * sin(p.x * 3.0 + uRide * 0.4));
  float grain = step(0.988 - 0.02 * uSnareHit - 0.03 * uDrop, hash2(floor(g))) * smoothstep(0.55, -0.2, p.y) * uLive;
  return over(col, lit(vec3(1.0, 0.78, 0.5), grain * 0.24));
}
` };

/** Green Day's American Idiot: the fist with the heart for a grenade, and behind it a whole crowd of them, thrown up on the beat. */
const FISTS: AsciiSceneDef = {
  id: "fists", own: "fists", album: true, trail: 0.2, under: 0.24,
  suits: { idle: 1, intro: 2, groove: 3, breakdown: 1, build: 3, drop: 3 },
  glsl: /* glsl */ `${ART}
/** The hand alone, cut out of the cover: its light, or nothing. */
vec4 fist(vec2 q, float near, float squeeze) {
  if (q.x < -0.42 || q.x > 0.98 || q.y > 0.97 || q.y < -1.0) return vec4(0.0);
  // The lettering up the left and the label at the foot stay behind.
  if (q.x < 0.0 - 0.42 * smoothstep(-0.1, -1.0, q.y) || q.x > 0.42 && q.y < -0.62) return vec4(0.0);
  reading = near;
  // The heart swells in the hand.
  vec2 heart = vec2(0.36, 0.5);
  q = heart + (q - heart) / (1.0 + squeeze * smoothstep(0.62, 0.1, length(q - heart)));
  vec3 c = front(q), l = lines(q);
  float red = smoothstep(0.05, 0.2, c.r - max(c.g, c.b)), white = smoothstep(0.12, 0.4, min(c.r, min(c.g, c.b)));
  float ink = max(white * (0.5 + 0.5 * smoothstep(0.0, 0.5, l.z)), red * 0.8);
  return vec4(mix(vec3(1.0, 0.97, 0.92), vec3(1.0, 0.03, 0.02), red), max(red, white)) * vec4(vec3(ink), 1.0);
}
vec4 scene(vec2 p) {
  p /= min(uAspect, 1.0);
  float wide = max(uAspect, 1.0), beat = floor(uBeat);
  // The night behind them, red from below, lit up by the kick.
  float ember = smoothstep(0.7, -1.3, p.y + 0.18 * noise2(vec2(p.x * 2.4, uRide * 0.4)));
  vec4 col = lit(vec3(0.75, 0.02, 0.02), ember * (0.2 + 0.3 * uKickHit + 0.25 * uDrop));
  // From the back rows to the one in front.
  for (int row = 3; row >= 0; row--) {
    float k = float(row);
    float size = row == 0 ? 0.98 : 0.72 / (0.55 + 0.52 * k);
    float gap = row == 0 ? 99.0 : size * 1.18;
    float x = p.x + (row == 0 ? 0.32 * smoothstep(1.0, 1.6, wide) + 0.3 * smoothstep(1.6, 1.0, wide) : gap * 0.5 * k + 0.1 * k * sin(uBeat * TAU / 32.0));
    float i = row == 0 ? 0.0 : floor(x / gap + 0.5);
    float r1 = hash2(vec2(i, k * 7.0)), r2 = hash2(vec2(i + 31.0, k * 3.0));
    // Every fist goes up on a beat of its own; on a drop, all of them.
    float mine = row == 0 ? 1.0 : max(step(0.5, fract(r1 + beat * 0.5)), uDrop);
    float thrown = exp(-uPhase * 3.4) * smoothstep(0.0, 0.07, uPhase) * mine * uLive;
    float up = row == 0 ? -0.03 + 0.09 * thrown : -0.42 + 0.17 * k + 0.12 * r2 + (0.2 + 0.1 * uDrop) * thrown;
    float rise = smoothstep(0.0, 0.5, uSceneTime - 0.16 * (3.0 - k) - r1 * 0.3);
    vec2 q = vec2(x - i * gap, p.y - up + (1.0 - rise) * 1.6) / size;
    if (row > 0 && r2 > 0.5) q.x = -q.x;
    q = turn((r1 - 0.5) * 0.3 * min(k, 1.0) + 0.05 * sin(uBeat * PI * 0.5 + r2 * 6.0)) * q;
    vec4 hand = fist(q + vec2(0.32, 0.0), size, 0.14 * thrown + 0.05 * uKickHit);
    float dim = row == 0 ? 1.0 : 0.62 / (0.7 + 0.45 * k) * (1.0 + 0.5 * thrown);
    // An edge of dark round each, so they stand apart.
    col = mix(col, vec4(hand.rgb * dim, max(hand.r, hand.g) * dim), hand.a);
  }
  // Blood runs from the heart: drops down the wall in lanes, faster on a drop.
  float lane = floor(p.x * 26.0), r = hash1(lane + 3.0);
  float drop1 = fract(r + uRide * (0.06 + 0.07 * r));
  float y = 0.9 - 2.3 * drop1;
  float bead = smoothstep(0.02, 0.0, abs(fract(p.x * 26.0) - 0.5) * 0.04) * step(0.8, hash1(lane + 40.0)) * smoothstep(0.0, 0.03, p.y - y) * smoothstep(0.26, 0.0, p.y - y);
  col = over(col, lit(vec3(1.0, 0.03, 0.02), bead * 0.7 * uLive));
  return sparkle(col, p, p);
}
` };

/** mor ve ötesi's Sirenler (the album Tünel is on): down a tunnel under the sea, its walls the cover's coral and scales, the band at the end of it. */
const SIRENS: AsciiSceneDef = {
  id: "sirens", own: "sirens", album: true, trail: 0.18, under: 0.3,
  suits: { idle: 2, intro: 3, groove: 3, breakdown: 3, build: 3, drop: 3 },
  glsl: /* glsl */ `${ART}
vec4 scene(vec2 p) {
  p /= min(uAspect, 1.0);
  float wide = max(uAspect, 1.0);
  // The current takes hold of everything, a little.
  p += vec2(sin(p.y * 3.0 + uBeat * PI * 0.25), 0.7 * cos(p.x * 2.2 - uBeat * PI * 0.25)) * 0.02 * (0.6 + uBass);
  vec2 mid = vec2(0.09 * sin(uBeat * TAU / 32.0), 0.05 * cos(uBeat * TAU / 24.0));
  vec2 m = p - mid;
  // As wide a mouth as the screen is.
  float stretch = mix(1.0, wide * 0.72, 0.62);
  vec2 e = vec2(m.x / stretch, m.y);
  float r = length(e), a = atan(e.y, e.x);
  // The end of it: open enough to see them, breathing with the bass, rough at its rim.
  float hole = (0.8 + 0.04 * uBass + 0.05 * uKickHit + 0.1 * uDrop) * (1.0 + 0.07 * sin(a * 5.0 + 1.0) + 0.04 * sin(a * 11.0 - uBeat * PI * 0.125));
  hole *= smoothstep(-0.2, 1.5, uSceneTime);
  // The walls: the foot of the cover, wrapped round and coming at us.
  float deep = 0.62 / max(r, 0.05);
  float z = deep + uRide * 0.11;
  float round1 = a / PI * 3.0 + 0.35 * deep * sin(uBeat * TAU / 64.0);
  vec2 w = vec2(1.0 - abs(mod(round1 + 1.0, 4.0) - 2.0), -0.42 + 0.52 * (1.0 - abs(mod(z * 2.6 + 1.0, 4.0) - 2.0)));
  reading = 0.8;
  float ink = crisp(told(w).y, w);
  vec3 c = full(front(w));
  float out1 = smoothstep(hole, hole + 0.9, r);
  // Rings of light come up the tunnel on the beat, red from where they are, blue by the time they reach us.
  float ring = exp(-pow((fract(deep * 1.15 + uBeat * 0.5) - 0.5) * 6.0, 2.0)) * uLive;
  vec3 lamp = mix(vec3(1.0, 0.04, 0.07), vec3(0.1, 0.42, 1.0), smoothstep(0.0, 0.42, out1));
  c = mix(c, lamp, 0.62);
  float light = drawn(ink, lines(w).z) * (0.8 + 1.5 * ring + 0.45 * uKickHit) + 0.12 + 0.3 * ring;
  light *= 1.0 - 0.45 * smoothstep(0.55, 1.0, out1);
  // Light through water, playing on them.
  float net = abs(noise2(vec2(a * 5.0, z * 9.0) + uTime * 0.35) - 0.5) + abs(noise2(vec2(a * 9.0 + 7.0, z * 14.0) - uTime * 0.3) - 0.5);
  light += 0.35 * smoothstep(0.16, 0.02, net) * (0.5 + uMelody);
  vec4 col = vec4(c * light, clamp(light, 0.0, 1.0));
  // The band, in the light at the end; closer every eight bars.
  float in1 = 0.5 - 0.5 * cos(uBeat * TAU / 64.0);
  float near = mix(1.02, 1.5, in1) * (1.0 + 0.04 * uKickHit);
  vec2 look = vec2(0.02, 0.3) * smoothstep(1.0, 1.35, near) + vec2(0.0, 0.06);
  vec2 q = m / near + look;
  if (r < hole * 1.05 && within(q)) {
    reading = near;
    q = dusty(q);
    vec2 lean = vec2(sin(uBeat * TAU / 16.0), 0.5 * cos(uBeat * TAU / 12.0)) * 0.1;
    vec4 red = vec4(vec3(0.8, 0.02, 0.05), 1.0) * (0.1 + 0.16 * uKickHit + 0.1 * uBass) * smoothstep(1.0, 0.2, length(q - vec2(0.05, 0.2)));
    vec4 back = place(q);
    back = max(vec4(back.rgb * back.a, back.a) * 0.85, red);
    vec4 band = relief(q, lean, 1.0 + 0.07 * uBass + 0.05 * uKickHit, back);
    col = mix(col, band, smoothstep(hole * 1.02, hole * 0.9, r) * smoothstep(1.0, 0.94, max(abs(q.x), abs(q.y))));
  } else if (r < hole) col *= 0.25;
  // Bubbles going up past us, more of them on a build.
  for (int i = 0; i < 2; i++) {
    float k = float(i), size = 5.0 + 4.0 * k;
    vec2 g = p * size + vec2(sin(p.y * 4.0 + uBeat * 0.7 + k * 2.0) * 0.4, -uRide * (0.5 + 0.35 * k) * 2.0);
    vec2 id = floor(g); float r1 = hash2(id + k * 17.0);
    float d = length(fract(g) - 0.5 - 0.25 * (vec2(r1, hash2(id + 5.0)) - 0.5)), big = 0.12 + 0.2 * hash2(id + 9.0);
    float bubble = step(0.95 - 0.15 * uBuild, r1) * (smoothstep(0.07, 0.0, abs(d - big)) * 0.8 + smoothstep(0.07, 0.0, length(fract(g) - 0.5 + vec2(0.08, -0.1))) );
    col = over(col, lit(vec3(0.62, 0.86, 1.0), min(bubble, 1.0) * 0.75));
  }
  return col * (0.95 + 0.12 * uLevel);
}
` };

/** Arctic Monkeys' AM: its white wave on black, sent out by the song itself. */
const AM: AsciiSceneDef = {
  id: "am", own: "am", trail: 0.25, under: 0.12, strokes: 0.25,
  suits: { intro: 3, groove: 3, breakdown: 3, build: 3, drop: 3 },
  glsl: /* glsl */ `
vec4 scene(vec2 p) {
  float x = p.x / uAspect;
  vec4 col = vec4(0.0);
  // The one on the cover, a beat between two notes; more of them behind it, in the show's colours, on a build or a drop.
  for (int i = 3; i >= 0; i--) {
    float k = float(i);
    float show = i == 0 ? 1.0 : clamp(0.25 * uKickHit + uBuild + uDrop * 1.4 - 0.2 * k, 0.0, 0.8);
    if (show < 0.02) continue;
    float at = x * (1.0 + 0.05 * k);
    float swell = abs(cos((at * 1.5 - 0.5 + 0.03 * sin(uBeat * TAU / 16.0)) * PI));
    float level = 0.16 + 0.84 * spectrum(abs(at) * 0.9);
    float tall = (0.1 + 0.62 * swell) * mix(1.0, level * 1.35, 0.6 * uLive) * (1.0 + 0.3 * uKickHit + 0.3 * k * uDrop) * smoothstep(1.02, 0.9, abs(at));
    float turns = 15.0 * max(uAspect, 1.0) * 0.5;
    float ph = at * turns * PI - uRide * 2.2 + k * 0.7;
    float y = sin(ph) * tall;
    // How far from the line itself, not just above it: steep parts stay as thin as the crests.
    float steep = cos(ph) * tall * turns * PI / uAspect * 0.8;
    float d = abs(p.y - y) / sqrt(1.0 + steep * steep);
    float line = smoothstep(0.034, 0.012, d);
    col = over(col, lit(i == 0 ? vec3(1.0) : pal(k * 0.33), line * show));
  }
  return col;
}
` };

/** The Strokes' Is This It, the blue sleeve: tracks of particles, thrown out of a hit and curling away. */
const TRACKS: AsciiSceneDef = {
  id: "tracks", own: "tracks", trail: 0.8, trailZoom: 0.003, under: 0.35,
  suits: { intro: 3, groove: 3, breakdown: 3, build: 3, drop: 3 },
  glsl: /* glsl */ `
vec4 scene(vec2 p) {
  vec4 col = lit(vec3(0.03, 0.16, 0.75), 0.13 + 0.1 * exp(-dot(p, p) * 0.7) + 0.12 * uBass * exp(-dot(p, p) * 2.0));
  // Straight ones pass through, all one way.
  for (int i = 0; i < 9; i++) {
    float k = float(i);
    vec2 n = turn(1.45 + 0.16 * (hash1(k) - 0.5)) * vec2(1.0, 0.0);
    float off = (hash1(k + 20.0) * 2.0 - 1.0) * uAspect;
    float d = abs(dot(p - vec2(off, 0.0), vec2(-n.y, n.x)));
    float along = fract(p.y * 0.3 - uRide * (0.12 + 0.1 * hash1(k + 5.0)) + hash1(k + 9.0));
    col = over(col, lit(vec3(0.35, 0.75, 1.0), smoothstep(0.022, 0.004, d) * (0.16 + 0.84 * pow(along, 5.0))));
  }
  // Curling ones start where something was hit, on the kick, and wind up as they slow.
  for (int i = 0; i < 12; i++) {
    float k = float(i);
    float life = uBeat / 4.0 + k / 12.0, born = floor(life), age = fract(life);
    float r1 = hash2(vec2(k, mod(born, 64.0))), r2 = hash2(vec2(k + 40.0, mod(born, 64.0)));
    vec2 from = vec2((floor(r1 * 4.0) - 1.5) * 0.42 * uAspect, (r2 - 0.5) * 0.9);
    float side = r1 > 0.5 ? 1.0 : -1.0;
    vec2 q = turn(-(k * 2.4 + r2 * 6.0)) * (p - from);
    q.y *= side;
    // A spiral round its own middle, from its outside in.
    float big = 0.28 + 0.6 * r2;
    vec2 m = q - vec2(0.0, big);
    float a = atan(m.x, -m.y); a = a < 0.0 ? a + TAU : a;
    float r = length(m), best = 9.0, turnAt = 0.0;
    for (int j = 0; j < 3; j++) { float th = a + TAU * float(j); float d = abs(r - big * exp(-0.16 * th)); if (d < best) { best = d; turnAt = th; } }
    float head = age * 17.0;
    float drawn = step(turnAt, head) * smoothstep(1.0, 0.7, age);
    float tip = exp(-pow((turnAt - head) * 2.5, 2.0));
    col = over(col, lit(mix(mix(vec3(1.0, 0.72, 0.12), vec3(0.3, 1.0, 0.7), r1 * step(0.6, r2)), vec3(1.0), tip * 0.8), smoothstep(0.026, 0.006, best) * drawn * (0.62 + 0.3 * uLevel + tip)));
    col = over(col, lit(vec3(1.0, 0.95, 0.8), smoothstep(0.09, 0.0, length(p - from)) * exp(-age * 9.0)));
  }
  return col;
}
` };

/** Beach House's Depression Cherry: a sleeve of red velvet, so a curtain of it, breathing. */
const VELVET: AsciiSceneDef = {
  id: "velvet", own: "velvet", title: true, trail: 0.3, under: 0.5,
  suits: { intro: 3, groove: 3, breakdown: 3, build: 3, drop: 3 },
  glsl: /* glsl */ `
float folds(vec2 p) {
  float x = p.x + 0.1 * sin(p.y * 1.7 + uBeat * PI / 8.0) + 0.05 * sin(p.y * 3.1 - uBeat * PI / 4.0) * (0.5 + uMelody);
  float gather = 1.0 + 0.16 * p.y;
  float hem = 0.07 * uBass * sin(p.x * 3.0 - uBeat * PI);
  return 0.55 * sin(x * 7.0 * gather + hem * 6.0) + 0.3 * sin(x * 12.3 * gather + 1.3 + p.y * 0.6) + 0.22 * sin(x * 3.1 - uBeat * PI / 16.0);
}
vec4 scene(vec2 p) {
  float letter = 0.0, across = uAspect;
  vec2 t = p;
  if (uAspect < 1.0) { t = vec2(p.y, -p.x) / uAspect; across = 1.0 / uAspect; }
  float size = min(0.8 * across / uTitleAspect, 0.6);
  // The name pressed into the cloth: it bends with the folds and comes up with the voice.
  float h = folds(p);
  vec2 uv = (t + vec2(0.03 * h, 0.02 * h)) / size; uv = vec2(uv.x / uTitleAspect, uv.y) * 0.5 + 0.5;
  if (all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)))) letter = smoothstep(0.3, 0.7, texture2D(uTitle, uv).r);
  float e = 0.02;
  float slope = (folds(p + vec2(e, 0.0)) - folds(p - vec2(e, 0.0))) / (2.0 * e);
  // Velvet is bright where it turns away from you, dark where it faces you.
  float n = slope * 0.16;
  float sheen = pow(abs(n) / sqrt(1.0 + n * n), 1.4);
  float lamp = exp(-pow(length(p - vec2(sin(uBeat * TAU / 32.0) * uAspect * 0.6, 0.35)) * 0.75, 2.0));
  float light = 0.08 + sheen * (0.5 + 0.75 * lamp) * (0.8 + 0.35 * uKickHit) + 0.12 * lamp * (0.5 + 0.5 * h);
  vec3 red = mix(vec3(0.72, 0.015, 0.05), vec3(1.0, 0.2, 0.22), clamp(sheen * lamp * 1.5, 0.0, 1.0));
  vec4 col = lit(red, light);
  return over(col, lit(vec3(1.0, 0.84, 0.76), letter * (0.6 + 0.3 * uVocals + 0.12 * h)));
}
` };

/** Cigarettes After Sex: a black sleeve with small white letters; smoke goes up from under them. */
const SMOKE: AsciiSceneDef = {
  id: "smoke", own: "smoke", trail: 0.55, under: 0.4,
  suits: { intro: 3, groove: 3, breakdown: 3, build: 3, drop: 3 },
  glsl: /* glsl */ `
vec4 scene(vec2 p) {
  float up = (p.y + 1.0) * 0.5, t = uTime * 0.22;
  float sum = 0.0;
  for (int i = 0; i < 3; i++) {
    float k = float(i);
    float x0 = (k - 1.0) * 0.62 * min(uAspect, 1.7);
    // It leaves the ember as a thread, then the air takes hold of it.
    float loose = smoothstep(0.12, 1.0, up);
    float bend = (fbm2(vec2(up * 1.7 - t * 1.6 + k * 7.0, t * 0.5 + k)) - 0.47) * 2.6 * loose * (1.0 + 0.5 * uBass);
    float wide = 0.012 + 0.34 * loose * loose;
    float x = p.x - x0 - bend;
    float curl = fbm2(vec2(x * 4.0 / (0.3 + loose) + k * 3.0, up * 3.4 - t * 3.0));
    float sheet = exp(-x * x / (wide * wide));
    float strands = pow(0.5 + 0.5 * sin(x * 15.0 / (0.4 + loose) + curl * 9.0), 2.2);
    sum += sheet * mix(1.0, strands, 0.75 * loose) * (1.1 - 0.72 * up) * (0.75 + 0.35 * uVocals);
    float ember = smoothstep(0.075, 0.0, length((p - vec2(x0, -0.97)) * vec2(1.0, 1.4)));
    sum += ember * 0.01;
  }
  vec4 col = lit(vec3(0.86, 0.88, 0.95), min(sum, 1.0) * 0.95);
  for (int i = 0; i < 3; i++) {
    float x0 = (float(i) - 1.0) * 0.62 * min(uAspect, 1.7);
    float ember = smoothstep(0.1, 0.0, length((p - vec2(x0, -0.96)) * vec2(1.0, 1.3)));
    col = over(col, lit(vec3(1.0, 0.3, 0.08), ember * (0.7 + 0.5 * uKickHit)));
  }
  return col;
}
` };

export const ALBUM_SCENES: readonly AsciiSceneDef[] = [ALBUM, CLOSE, RIDGES, PRINTS, DIVE, FISTS, SIRENS, CURRENTS, ROOM, AM, TRACKS, VELVET, SMOKE];
