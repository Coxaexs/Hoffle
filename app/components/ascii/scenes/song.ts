/** The song itself on the ASCII wall: its name in letters as big as the wall, its cover, its sound. */
import type { AsciiSceneDef } from "../scene-kit";

/** The title as a slab of letters, lit from the side, swaying; every kick throws an echo of it back into the dark. */
const TITLE: AsciiSceneDef = {
  id: "title", title: true, words: true, trail: 0.62, trailZoom: 0.01,
  suits: { intro: 3, groove: 2, drop: 2, build: 1 },
  glsl: /* glsl */ `
float letters(vec2 q) {
  vec2 uv = vec2(q.x / uTitleAspect, q.y) * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
  return texture2D(uTitle, uv).r;
}
vec4 scene(vec2 p) {
  // On an upright screen (a phone) the title runs up it, like a poster's spine, or it would be too small to read.
  float across = uAspect;
  if (uAspect < 1.0) { p = vec2(p.y, -p.x) / uAspect; across = 1.0 / uAspect; }
  // The slab turns a little; each layer behind the front is one step into its side.
  float yaw = 0.5 * sin(uBeat * TAU / 16.0);
  float pitch = 0.22 * sin(uBeat * TAU / 11.0 + 1.0);
  float size = min(0.86 * across / uTitleAspect, 0.82) * (1.0 + 0.07 * uKickHit);
  vec4 col = vec4(0.0);
  for (int i = 11; i >= 0; i--) {
    float z = float(i) / 11.0;
    vec2 q = p - vec2(yaw, pitch) * z * 0.42;
    float persp = 1.0 + z * 0.16 + p.x * yaw * 0.22;
    q *= persp;
    q.y += 0.06 * sin(q.x * 2.2 - uBeat * PI * 0.5) * (0.4 + uBass);
    float ink = smoothstep(0.35, 0.65, letters(q / size));
    if (i == 0) {
      // A dark line round the face, so the letters stand clear of their own sides.
      vec2 e = vec2(0.035, 0.0);
      float near = max(max(letters((q + e) / size), letters((q - e) / size)), max(letters((q + e.yx) / size), letters((q - e.yx) / size)));
      col *= 1.0 - smoothstep(0.3, 0.6, near);
    }
    vec3 c = i == 0 ? mix(uColC, vec3(1.0), 0.35) : pal(0.12 + z * 0.4);
    float light = i == 0 ? 0.95 : 0.42 * (1.0 - z * 0.8);
    if (i == 0) {
      // A sheen crosses the face once a bar.
      light *= 0.95 + 0.4 * exp(-pow((q.x + q.y * 0.4) / across - (uBar * 3.0 - 1.5), 2.0) * 14.0);
    }
    col = mix(col, vec4(c * light, light), ink);
  }
  return col;
}
` };

/** The cover, typed out, standing off the wall in relief; its bright parts lift with the bass. */
const COVER: AsciiSceneDef = {
  id: "cover", cover: true, trail: 0.5,
  suits: { intro: 3, groove: 1, breakdown: 2, build: 1 },
  glsl: /* glsl */ `
vec3 art(vec2 q) { return texture2D(uCover, clamp(q * 0.5 + 0.5, 0.0, 1.0)).rgb; }
float lum(vec3 c) { return dot(c, vec3(0.3, 0.6, 0.1)); }
vec4 scene(vec2 p) {
  vec2 lean = vec2(sin(uBeat * TAU / 16.0), 0.5 * cos(uBeat * TAU / 12.0)) * 0.16;
  float lift = 0.35 + 0.65 * uBass;
  // Step in from the front until the relief is met.
  vec2 q = p * 1.06;
  float hit = -1.0;
  for (int i = 0; i < 18; i++) {
    float h = 1.0 - float(i) / 18.0;
    vec2 at = p * 1.06 + lean * h * lift;
    if (max(abs(at.x), abs(at.y)) < 1.0 && sqrt(lum(art(at))) >= h) { q = at; hit = h; break; }
  }
  if (hit < 0.0 && max(abs(q.x), abs(q.y)) > 1.0) {
    // Either side: the sound, in rows out from the cover.
    float side = (abs(p.x) - 1.0) / max(uAspect - 1.0, 0.01);
    if (side < 0.04) return vec4(0.0);
    float level = spectrum(abs(p.y));
    float bar = step(side, level * 0.95) * step(0.35, fract(p.y * 9.0 + 0.18));
    return lit(pal(0.1 + abs(p.y) * 0.5), bar * (0.9 - 0.55 * side));
  }
  vec3 c = art(q);
  float e = 0.02;
  float l = lum(c);
  float edge = length(vec2(lum(art(q + vec2(e, 0))) - lum(art(q - vec2(e, 0))), lum(art(q + vec2(0, e))) - lum(art(q - vec2(0, e)))));
  float light = clamp(pow(l, 0.62) * 0.95 + edge * 0.9, 0.0, 1.0) * (0.85 + 0.3 * uKickHit);
  return vec4(c / max(max(c.r, max(c.g, c.b)), 0.04) * light, light);
}
` };

/** The song's sound as a crown of bars round a turning ring, mirrored, with the waveform inside it. */
const PULSE: AsciiSceneDef = {
  id: "pulse", trail: 0.78, trailZoom: 0.018,
  suits: { groove: 2, drop: 2, build: 2, intro: 1 },
  glsl: /* glsl */ `
vec4 scene(vec2 p) {
  float r = length(p);
  float a = atan(p.x, p.y) + 0.12 * sin(uBeat * TAU / 16.0);
  float x = abs(a) / PI;
  float n = 34.0;
  float slot = (floor(x * n) + 0.5) / n;
  float level = spectrum(slot * 0.95);
  float base = 0.42 + 0.05 * uKickHit + 0.02 * uBuild * sin(uTime * 40.0);
  float reach = base + 0.05 + level * (0.55 + 0.5 * uDrop) * (uAspect > 1.6 ? 1.0 + 0.9 * abs(sin(a)) : 1.0);
  float gap = step(0.24, fract(x * n));
  vec4 col = vec4(0.0);
  float along = (r - base) / max(reach - base, 0.01);
  if (r > base + 0.035 && r < reach && gap > 0.5) col = lit(mix(uColA, uColB, along), 1.0 - 0.45 * along);
  float tip = smoothstep(0.03, 0.0, abs(r - reach - 0.03)) * gap * step(0.05, level);
  col = over(col, lit(mix(uColC, vec3(1.0), 0.4), tip));
  // The ring, and the sound's own line round the inside of it.
  float ring = smoothstep(0.022, 0.0, abs(r - base));
  col = over(col, lit(mix(uColC, vec3(1.0), 0.2), ring));
  float line = base * 0.62 + wave(x) * 0.22;
  col = over(col, lit(uColC, smoothstep(0.035, 0.0, abs(r - line)) * 0.9));
  float core = smoothstep(0.16 + 0.14 * uKickHit, 0.0, r);
  col = over(col, lit(mix(uColA, vec3(1.0), core * 0.5), core * (0.35 + 0.65 * uKickHit)));
  return col;
}
` };

export const SONG_SCENES: readonly AsciiSceneDef[] = [TITLE, COVER, PULSE];
