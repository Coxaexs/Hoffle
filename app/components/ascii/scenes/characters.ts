/** Who dances on the ASCII wall: Hoffy and his backing Hoffys, a line of dancers, a singing skull, the crowd's hands. */
import type { AsciiSceneDef } from "../scene-kit";

/**
 * Hoffy, as lib/hoffy-svg.ts draws him (a hundred of its pixels to one unit
 * here), made solid and put in headphones. Two smaller Hoffys back him up,
 * one either side, going the other way.
 */
const HOFFY: AsciiSceneDef = {
  id: "hoffy", trail: 0.42,
  suits: { groove: 3, drop: 3, idle: 2, intro: 1, breakdown: 1 },
  glsl: /* glsl */ `
const vec3 WAFFLE = vec3(1.0, 0.45, 0.07), SYRUP = vec3(0.3, 0.16, 1.0), BUTTER = vec3(1.0, 0.86, 0.45);
// His joints this frame: where the body is and how it leans, the arms (in the body's space), the legs (in the room's).
vec3 at, elbowL, handL, elbowR, handR, hipL, hipR, kneeL, kneeR, footL, footR;
vec2 roll, yaw, pitch;
float squash;
const vec3 ARM_L = vec3(-1.1, -0.28, 0.05), ARM_R = vec3(1.1, -0.28, 0.05);

vec2 spin(vec2 v, vec2 cs) { return vec2(cs.x * v.x - cs.y * v.y, cs.y * v.x + cs.x * v.y); }
vec3 toBody(vec3 q) { q -= at; q.xz = spin(q.xz, yaw); q.yz = spin(q.yz, pitch); q.xy = spin(q.xy, roll); q.y /= squash; return q; }
vec3 fromBody(vec3 b) { b.y *= squash; b.xy = spin(b.xy, vec2(roll.x, -roll.y)); b.yz = spin(b.yz, vec2(pitch.x, -pitch.y)); b.xz = spin(b.xz, vec2(yaw.x, -yaw.y)); return b + at; }
vec2 bearing(float a) { return vec2(cos(a), sin(a)); }

void dance(float beat, float party) {
  float live = uLive;
  float big = mix(0.35, 1.0, live * smoothstep(0.15, 0.55, uEnergy));
  // Side to side, there on the beat and quick between; low on the beat, up between beats.
  float side = clamp(cos(beat * PI) * 1.7, -1.0, 1.0);
  float hop = abs(sin(beat * PI));
  float jump = party * hop;
  float shake = uBuild * uBuild * sin(uTime * 45.0) * 0.05;
  squash = 1.0 + (hop - 0.55) * mix(0.09, 0.16, party) * big;
  at = vec3(side * 0.13 * big + shake, hop * 0.13 * big + jump * 0.34 - 0.02 - 0.2 * uBuild, 0.0);
  roll = bearing(side * 0.17 * big);
  yaw = bearing(0.42 * sin(beat * PI * 0.25) * big + 0.12 * side);
  pitch = bearing(0.1 * (1.0 - hop) * big);
  // The arms: angles out from hanging straight down. One up, one down, swapping; both up in a drop.
  float upL = 0.5 + 0.5 * side, upR = 1.0 - upL;
  float wag = sin(beat * PI) * 0.5;
  float aL = mix(mix(0.45, 2.45, upL * big), 2.05 + 0.3 * side, party), aR = mix(mix(0.45, 2.45, upR * big), 2.05 - 0.3 * side, party);
  aL = mix(aL, 0.7 + 1.7 * uBuild + shake * 3.0, uBuild); aR = mix(aR, 0.7 + 1.7 * uBuild - shake * 3.0, uBuild);
  float bL = aL + 0.35 + wag * 0.6, bR = aR + 0.35 - wag * 0.6;
  float long1 = 0.54 + 0.12 * party;
  elbowL = ARM_L + vec3(-sin(aL), -cos(aL), 0.12) * long1; handL = elbowL + vec3(-sin(bL), -cos(bL), 0.3) * long1;
  elbowR = ARM_R + vec3(sin(aR), -cos(aR), 0.12) * long1; handR = elbowR + vec3(sin(bR), -cos(bR), 0.3) * long1;
  // The feet stay on the floor, one tapping at a time, till he jumps.
  float tap = hop * 0.2 * big * (1.0 - party);
  float turnFoot = step(1.0, mod(beat, 2.0));
  footL = vec3(-0.45 - 0.1 * jump, -1.5 + tap * turnFoot + jump * 0.45, 0.12);
  footR = vec3(0.45 + 0.1 * jump, -1.5 + tap * (1.0 - turnFoot) + jump * 0.45, 0.12);
  hipL = fromBody(vec3(-0.38, -1.05, 0.0)); hipR = fromBody(vec3(0.38, -1.05, 0.0));
  kneeL = (hipL + footL) * 0.5 + vec3(-0.08, 0.0, 0.1); kneeR = (hipR + footR) * 0.5 + vec3(0.08, 0.0, 0.1);
}

float rounded(vec2 q, vec2 b, float r) { vec2 d = abs(q) - b + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
float solid(float flat2, float z, float depth, float edge) { vec2 w = vec2(flat2, abs(z) - depth) + edge; return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - edge; }
/** The syrup's outline on the front: a sheet over the top, four drips and the bumps between. */
float drip(vec2 q, float x, float r, float low) { q.x -= x; q.y -= clamp(q.y, low, 1.0); return length(q) - r; }
float syrupLine(vec2 q) {
  float d = 0.78 - q.y;
  d = smin(d, drip(q, -0.88, 0.14, 0.24), 0.08);
  d = smin(d, drip(q, -0.13, 0.12, 0.58), 0.08);
  d = smin(d, drip(q, 0.74, 0.15, 0.32), 0.08);
  d = smin(d, length(q - vec2(-0.5, 0.8)) - 0.2, 0.08);
  return smin(d, length(q - vec2(0.27, 0.8)) - 0.22, 0.08);
}
/** The waffle's square pockets, below 0 inside one; shallow where the face is. */
float pocket(vec2 q) {
  if (max(abs(q.x), abs(q.y)) > 1.02) return 1.0;
  return rounded(mod(q, 0.51) - 0.255, vec2(0.185), 0.07);
}
/** Distance, and which part: 1 waffle, 2 syrup, 3 butter, 4 headband, 5 ear cup, 6 arm, 7 hand, 8 leg, 9 shoe. */
vec2 hoffy(vec3 q) {
  vec3 b = toBody(q);
  float shell = solid(rounded(b.xy, vec2(1.2), 0.56), b.z, 0.42, 0.15);
  float face = smoothstep(0.75, 0.5, max(abs(b.x), abs(b.y + 0.1)));
  float dent = b.z > 0.0 ? smoothstep(0.03, -0.05, pocket(b.xy)) * (1.0 - face) : 0.0;
  vec2 best = vec2(shell + dent * 0.13, 1.0);
  float d = max(shell - 0.075, syrupLine(b.xy) - 0.02);
  if (d < best.x) best = vec2(d, 2.0);
  vec3 u = b - vec3(0.04, 1.32, 0.05); u.xy = spin(u.xy, vec2(0.99, -0.14));
  d = sdRoundBox(u, vec3(0.38, 0.17, 0.3), 0.08); if (d < best.x) best = vec2(d, 3.0);
  // The band: over the top from ear to ear.
  vec2 h = vec2(abs(b.x), b.y - 0.3);
  float arch = h.y > 0.0 ? (length(h / vec2(1.36, 1.5)) - 1.0) * 1.36 : abs(h.x - 1.36) + max(-h.y - 0.1, 0.0);
  d = length(vec2(max(abs(arch) - 0.01, 0.0), max(abs(b.z) - 0.08, 0.0))) - 0.045; if (d < best.x) best = vec2(d, 4.0);
  vec3 c = vec3(b.y - 0.24, abs(b.x) - 1.36, b.z);
  d = sdCylinder(c, 0.1, 0.26) - 0.07; if (d < best.x) best = vec2(d, 5.0);
  d = min(min(sdCapsule(b, ARM_L, elbowL, 0.14), sdCapsule(b, elbowL, handL, 0.13)), min(sdCapsule(b, ARM_R, elbowR, 0.14), sdCapsule(b, elbowR, handR, 0.13)));
  if (d < best.x) best = vec2(d, 6.0);
  d = min(length(b - handL), length(b - handR)) - 0.215; if (d < best.x) best = vec2(d, 7.0);
  d = min(min(sdCapsule(q, hipL, kneeL, 0.17), sdCapsule(q, kneeL, footL, 0.16)), min(sdCapsule(q, hipR, kneeR, 0.17), sdCapsule(q, kneeR, footR, 0.16)));
  if (d < best.x) best = vec2(d, 8.0);
  d = min(sdEllipsoid(q - footL - vec3(-0.08, -0.02, 0.12), vec3(0.34, 0.17, 0.4)), sdEllipsoid(q - footR - vec3(0.08, -0.02, 0.12), vec3(0.34, 0.17, 0.4)));
  if (d < best.x) best = vec2(d, 9.0);
  return best;
}
vec3 facing(vec3 q) {
  vec2 e = vec2(0.012, -0.012);
  return normalize(e.xyy * hoffy(q + e.xyy).x + e.yyx * hoffy(q + e.yyx).x + e.yxy * hoffy(q + e.yxy).x + e.xxx * hoffy(q + e.xxx).x + 1e-6);
}
/** His face, drawn on the front of him: x how much of it is dark, y white, z tongue, w blush. */
vec4 face(vec2 q, float party) {
  vec4 f = vec4(0.0);
  vec2 e = vec2(abs(q.x) - 0.4, q.y - 0.02);
  float blink = max(smoothstep(0.93, 0.97, sin(uTime * 1.9) * 0.5 + 0.5) * smoothstep(1.0, 0.985, sin(uTime * 1.9) * 0.5 + 0.5), 0.0);
  float tall = mix(0.29, 0.035, blink);
  float open = smoothstep(0.03, -0.03, (length(e / vec2(0.2, tall)) - 1.0) * 0.2);
  // In a drop he shuts them, happy.
  float happy = smoothstep(0.1, 0.06, abs(e.y - 0.14 + e.x * e.x * 5.5)) * step(abs(e.x), 0.25);
  f.x = mix(open, happy, step(0.35, party));
  vec2 g = vec2(q.x - sign(q.x) * 0.4, e.y);
  f.y = (1.0 - step(0.35, party)) * (1.0 - blink) * max(smoothstep(0.1, 0.07, length(g - vec2(0.075, 0.12))), 0.7 * smoothstep(0.055, 0.03, length(g - vec2(-0.07, -0.12))));
  // The mouth: a smile that opens as the voice does.
  float wide = 0.24 + 0.05 * party, deep = 0.11 + 0.34 * max(uVocals * uLive, party * 0.8);
  vec2 m = q - vec2(0.0, -0.36);
  float smile = max((length(m / vec2(wide, deep)) - 1.0) * 0.2, m.y);
  f.x = max(f.x, smoothstep(0.02, -0.02, smile));
  f.z = smoothstep(0.03, -0.02, max((length((m + vec2(0.0, deep * 0.95)) / vec2(wide * 0.7, deep * 0.45)) - 1.0) * 0.15, smile + 0.025));
  f.w = smoothstep(1.0, 0.6, length((vec2(abs(q.x), q.y) - vec2(0.8, -0.24)) / vec2(0.17, 0.11)));
  return f;
}

/** One Hoffy, s times life size at c; dim for the ones behind. */
vec4 hoffyAt(vec2 p, vec2 c, float s, float beat, float dim) {
  vec2 v = (p - c) / s;
  if (abs(v.x) > 2.35 || v.y < -1.85 || v.y > 2.35) return vec4(0.0);
  float party = smoothstep(0.02, 0.35, uDrop);
  dance(beat, party);
  vec3 eye = vec3(0.0, 0.3, 8.0), ray = normalize(vec3(v, 0.0) - eye);
  float t = (0.95 - eye.z) / ray.z, end = (-0.65 - eye.z) / ray.z;
  float d = 1.0, near = 1.0;
  for (int i = 0; i < 44; i++) {
    d = hoffy(eye + ray * t).x;
    near = min(near, d);
    if (d < 0.006 || t > end) break;
    t += d * 0.85;
  }
  if (d > 0.03) return vec4(0.0);
  vec3 q = eye + ray * t;
  float part = hoffy(q).y;
  vec3 n = facing(q), b = toBody(q);
  float snug = clamp(hoffy(q + n * 0.16).x / 0.16, 0.0, 1.0);
  vec3 key = normalize(vec3(-0.55, 0.75, 0.75));
  float day = max(dot(n, key), 0.0), shine = pow(max(dot(reflect(ray, n), key), 0.0), 18.0);
  float light = (0.1 + 0.85 * day) * (0.35 + 0.65 * snug);
  vec3 col = WAFFLE;
  if (part < 1.5) {
    light = (0.5 + 0.8 * day) * (0.45 + 0.55 * snug) * mix(1.15, 0.6, smoothstep(-1.2, 1.7, b.x - b.y * 0.5));
    float in1 = smoothstep(0.03, -0.03, pocket(b.xy)) * step(0.1, b.z);
    float calmFace = smoothstep(0.75, 0.5, max(abs(b.x), abs(b.y + 0.1)));
    light *= 1.0 - in1 * mix(0.68, 0.18, calmFace);
    col = mix(col, vec3(0.9, 0.24, 0.02), in1 * 0.7);
    // The syrup's shadow on him, then the face.
    light *= mix(0.45, 1.0, smoothstep(0.0, 0.13, syrupLine(b.xy)));
    if (b.z > 0.2) {
      vec4 f = face(b.xy, party);
      col = mix(col, vec3(1.0, 0.2, 0.3), f.w * 0.8);
      light = mix(light, 0.0, f.x);
      col = mix(col, vec3(1.0), f.y); light = mix(light, 1.1, f.y);
      col = mix(col, vec3(1.0, 0.16, 0.3), f.z); light = mix(light, 0.75, f.z);
    }
  } else if (part < 2.5) { col = mix(SYRUP, vec3(1.0), shine * 0.8); light = 0.2 + 0.55 * light + shine; }
  else if (part < 3.5) { col = BUTTER; light = light * 1.15 + 0.12; }
  else if (part < 4.5) { col = vec3(0.75, 0.8, 1.0); light = 0.12 + 0.5 * light + shine; }
  else if (part < 5.5) {
    float ring = smoothstep(0.06, 0.02, abs(length(b.yz - vec2(0.24, 0.0)) - 0.2));
    col = mix(uColC, vec3(1.0), 0.25 + 0.5 * uKickHit); light = 0.25 + light * 0.6 + 0.3 * uKickHit + ring * (0.5 + uKickHit);
  } else if (part < 6.5) { col = vec3(1.0, 0.36, 0.04); light *= 0.9; }
  else if (part < 7.5) light = light * 1.1 + 0.08;
  else if (part < 8.5) { col = vec3(1.0, 0.34, 0.04); light *= 0.8; }
  else { col = mix(SYRUP, vec3(1.0), shine * 0.6); light = 0.2 + 0.7 * light + shine * 0.6; }
  // Light from behind, one colour each side.
  float edge = pow(1.0 - max(dot(n, -ray), 0.0), 2.2) * (0.7 + 0.6 * uKickHit);
  vec3 rim = mix(uColA, uColB, smoothstep(-0.3, 0.3, n.x));
  vec3 rgb = col * light * dim + rim * edge * 0.95;
  return vec4(rgb, clamp(light * dim + edge * 0.8, 0.0, 1.0));
}
/** Behind them: a slow wheel of light that bursts open in a drop, and the glow they stand in. */
vec4 stageLight(vec2 p) {
  vec2 q = p - vec2(0.0, -0.1);
  float r = length(q), a = atan(q.y, q.x);
  float blade = smoothstep(0.35, 0.85, cos(a * 9.0 + uBeat * 0.35)) * smoothstep(0.55, 1.0, r) * smoothstep(3.4, 0.9, r);
  float power = 0.05 * uLive + 0.1 * uKickHit + 0.42 * smoothstep(0.0, 0.8, uDrop) + 0.25 * uBuild * uBuild * step(0.5, fract(uBeat * 4.0));
  vec4 col = lit(pal(floor((a * 9.0 + uBeat * 0.35 + PI) / TAU) * 0.3334), blade * power);
  float floorGlow = smoothstep(0.05, 0.0, abs(p.y + 0.93)) * (0.12 + 0.5 * uKickHit + 0.2 * uBass);
  return over(col, lit(mix(uColA, uColB, 0.5 + 0.5 * p.x / uAspect), floorGlow));
}
vec4 scene(vec2 p) {
  // The view steps back in a drop, so he can jump without leaving the wall.
  float s = 0.47 - 0.055 * smoothstep(0.02, 0.35, uDrop);
  vec4 hoffys = hoffyAt(p, vec2(0.0, 1.7 * s - 0.9), s, uBeat, 1.0);
  if (hoffys.a <= 0.0) {
    // The ones behind go the other way from him, and from each other.
    float right = step(0.0, p.x), small = uAspect > 2.2 ? 0.33 : 0.22;
    hoffys = hoffyAt(p, vec2((right * 2.0 - 1.0) * uAspect * 0.67, -0.38), small, uBeat + 3.0 + right, 0.78);
  }
  return hoffys.a > 0.0 ? hoffys : stageLight(p);
}
` };

/**
 * Five people dancing (three on a narrow screen), the one in front leading.
 * Every beat has its pose, given as where the hips, hands and feet are; knees
 * and elbows follow from those. They hold a pose, then snap to the next one
 * just in time for the beat. The move changes every eight beats.
 */
const DANCERS: AsciiSceneDef = {
  id: "dancers", trail: 0.5,
  suits: { groove: 3, drop: 3, build: 2, idle: 1, intro: 1 },
  glsl: /* glsl */ `
/** Hips off their place, chest off the hips (as well as up), the hands from between the shoulders, the feet on the floor; the turn of the body. */
struct Pose { vec3 hip, chest, handL, handR, footL, footR; float yaw; };
Pose mirrored(Pose a) {
  const vec3 m = vec3(-1.0, 1.0, 1.0);
  return Pose(a.hip * m, a.chest * m, a.handR * m, a.handL * m, a.footR * m, a.footL * m, -a.yaw);
}
Pose between(Pose a, Pose b, float x) {
  return Pose(mix(a.hip, b.hip, x), mix(a.chest, b.chest, x), mix(a.handL, b.handL, x), mix(a.handR, b.handR, x), mix(a.footL, b.footL, x), mix(a.footR, b.footR, x), mix(a.yaw, b.yaw, x));
}
Pose key(float n, float who) {
  float move = mod(floor(n / 8.0) + floor(uSeed * 5.0), 5.0);
  // Some moves run down the line, each a beat after the next; in others the two sides mirror each other.
  float k = mod(move == 1.0 || move == 4.0 ? n + who : n, 4.0);
  bool odd = mod(k, 2.0) > 0.5, flip = k > 1.5;
  if (move != 1.0 && move != 4.0 && who < -0.5) flip = !flip;
  Pose a;
  if (move == 0.0) {
    // The disco point: up and out, then down across the body.
    if (!odd) a = Pose(vec3(-0.13, -0.05, 0.0), vec3(-0.05, 0.0, 0.0), vec3(-0.24, -0.4, 0.08), vec3(0.42, 0.5, 0.1), vec3(-0.2, 0.0, 0.0), vec3(0.36, 0.0, 0.1), 0.25);
    else a = Pose(vec3(0.1, -0.14, 0.0), vec3(-0.02, 0.0, 0.08), vec3(-0.24, -0.4, 0.08), vec3(-0.22, -0.42, 0.28), vec3(-0.2, 0.0, 0.0), vec3(0.3, 0.0, 0.1), -0.35);
  } else if (move == 1.0) {
    // A long lunge with both arms thrown the same way, then up tall with a clap overhead.
    if (!odd) a = Pose(vec3(-0.24, -0.2, 0.0), vec3(0.12, -0.02, 0.0), vec3(0.24, 0.46, 0.2), vec3(0.56, 0.28, 0.0), vec3(-0.46, 0.0, 0.0), vec3(0.5, 0.0, 0.0), 0.3);
    else a = Pose(vec3(0.0, 0.02, 0.0), vec3(0.0), vec3(-0.05, 0.6, 0.08), vec3(0.05, 0.6, 0.08), vec3(-0.1, 0.0, 0.0), vec3(0.1, 0.0, 0.0), 0.0);
  } else if (move == 2.0) {
    // Down in a squat with the fists up, then a star.
    if (!odd) a = Pose(vec3(0.0, -0.24, 0.0), vec3(0.0, -0.02, 0.08), vec3(-0.4, 0.3, 0.12), vec3(0.4, 0.3, 0.12), vec3(-0.36, 0.0, 0.0), vec3(0.36, 0.0, 0.0), 0.0);
    else a = Pose(vec3(0.0, 0.0, 0.0), vec3(0.0), vec3(-0.5, 0.42, 0.0), vec3(0.5, 0.42, 0.0), vec3(-0.36, 0.0, 0.0), vec3(0.36, 0.0, 0.0), 0.0);
  } else if (move == 3.0) {
    // A high kick, arms wide; then the knee tucked and the fists in.
    if (!odd) a = Pose(vec3(-0.12, 0.0, 0.0), vec3(-0.16, -0.02, 0.0), vec3(-0.56, 0.24, 0.0), vec3(0.5, 0.2, 0.05), vec3(-0.12, 0.0, 0.0), vec3(0.52, 0.76, 0.42), 0.1);
    else a = Pose(vec3(-0.03, -0.12, 0.0), vec3(0.03, -0.04, 0.06), vec3(-0.18, 0.02, 0.3), vec3(0.18, 0.02, 0.3), vec3(-0.12, 0.0, 0.0), vec3(0.2, 0.3, 0.2), -0.2);
  } else {
    // The arms as one wave, going along the line.
    if (!odd) a = Pose(vec3(0.12, -0.08, 0.0), vec3(-0.1, 0.0, 0.0), vec3(-0.5, 0.4, 0.05), vec3(0.52, -0.3, 0.05), vec3(-0.24, 0.0, 0.0), vec3(0.24, 0.0, 0.0), 0.35);
    else a = Pose(vec3(0.0, -0.16, 0.0), vec3(0.0), vec3(-0.6, 0.06, 0.05), vec3(0.6, 0.06, 0.05), vec3(-0.24, 0.0, 0.0), vec3(0.24, 0.0, 0.0), 0.0);
  }
  if (flip) a = mirrored(a);
  return a;
}

// The dancer being drawn: where every joint is.
vec3 pelvis, chest, head, hipL, hipR, armL, armR, kneeL, kneeR, elbowL, elbowR, handL, handR, footL, footR, toeL, toeR;
/** The joint halfway along a limb of two equal bones, bending the way given; pulls the end in if it's out of reach. */
vec3 joint(vec3 a, inout vec3 b, float bone, vec3 way) {
  vec3 d = b - a; float far = max(length(d), 1e-3); d /= far;
  if (far > bone * 1.99) { far = bone * 1.99; b = a + d * far; }
  way -= d * dot(way, d);
  return a + d * far * 0.5 + way / max(length(way), 1e-3) * sqrt(max(bone * bone - far * far * 0.25, 0.0));
}
void swing(inout vec3 v, float c, float s) { v.xz = vec2(c * v.x + s * v.z, c * v.z - s * v.x); }
void stand(float who) {
  float n = floor(uBeat), ph = fract(uBeat);
  float snap = smoothstep(0.42, 0.98, ph);
  Pose now = between(key(n, who), key(n + 1.0, who), snap);
  // The weight lands after each hit and comes back up.
  float land = sin(min(ph * 2.3, 1.0) * PI);
  now.hip.y -= 0.07 * land * uLive;
  // The drop: everyone off the floor with their hands in the air, down on the beat.
  float party = smoothstep(0.02, 0.3, uDrop) * uLive, hop = abs(sin(uBeat * PI)), sway = cos(uBeat * PI) * (mod(who, 2.0) < 0.5 ? 1.0 : -1.0);
  Pose jump = Pose(vec3(0.05 * sway, 0.27 * hop - 0.17, 0.0), vec3(0.09 * sway, 0.0, 0.0),
    vec3(-0.34 + 0.12 * sway, 0.55, 0.1), vec3(0.34 + 0.12 * sway, 0.55, 0.1),
    vec3(-0.26 - 0.08 * hop, 0.36 * hop, -0.12 * hop), vec3(0.26 + 0.08 * hop, 0.36 * hop, -0.12 * hop), 0.25 * sway);
  now = between(now, jump, party);
  // A build: lower and lower, shaking, the arms wound in.
  float low = smoothstep(0.0, 0.9, uBuild), shake = low * 0.03 * sin(uTime * 50.0 + who * 2.0);
  Pose crouch = Pose(vec3(shake, -0.5, 0.0), vec3(shake, -0.1, 0.22), vec3(-0.34 + shake, -0.24, 0.3), vec3(0.34 + shake, -0.24, 0.3), vec3(-0.34, 0.0, 0.0), vec3(0.34, 0.0, 0.0), 0.0);
  now = between(now, crouch, low * 0.92);
  // With no music, standing about, swaying.
  float idle = sin(uBeat * PI * 0.5 + who);
  Pose rest = Pose(vec3(0.07 * idle, -0.03, 0.0), vec3(-0.03 * idle, 0.0, 0.0), vec3(-0.3, -0.45, 0.1), vec3(0.3, -0.45 + 0.1 * idle, 0.1), vec3(-0.15, 0.0, 0.0), vec3(0.17, 0.0, 0.05), 0.3 * idle);
  now = between(rest, now, clamp(uLive * 1.2, 0.0, 1.0));

  pelvis = vec3(0.0, 0.9, 0.0) + now.hip;
  chest = pelvis + vec3(0.0, 0.5, 0.0) + now.chest;
  float c = cos(now.yaw), s = sin(now.yaw);
  vec3 across = vec3(c, 0.0, -s);
  float tilt = now.hip.x * 0.35;
  hipL = pelvis - across * 0.11 + vec3(0.0, tilt * 0.4, 0.0); hipR = pelvis + across * 0.11 - vec3(0.0, tilt * 0.4, 0.0);
  float slope = clamp((now.handR.y - now.handL.y) * 0.07, -0.05, 0.05);
  armL = chest - across * 0.21 - vec3(0.0, slope, 0.0); armR = chest + across * 0.21 + vec3(0.0, slope, 0.0);
  swing(now.handL, c, s); swing(now.handR, c, s);
  handL = chest + now.handL; handR = chest + now.handR;
  footL = now.footL + vec3(0.0, 0.08, 0.0); footR = now.footR + vec3(0.0, 0.08, 0.0);
  kneeL = joint(hipL, footL, 0.44, vec3(-0.75, 0.1, 0.7)); kneeR = joint(hipR, footR, 0.44, vec3(0.75, 0.1, 0.7));
  elbowL = joint(armL, handL, 0.31, vec3(-1.0, -0.55, -0.1)); elbowR = joint(armR, handR, 0.31, vec3(1.0, -0.55, -0.1));
  toeL = footL + vec3(-0.09, -0.03, 0.15); toeR = footR + vec3(0.09, -0.03, 0.15);
  // The head nods on the beat and looks along the higher arm.
  head = chest + vec3(now.chest.x * 0.3 + slope * 1.2, 0.29, now.chest.z * 0.6 + 0.05 * land * uLive);
}
/** Distance, and which part: 1 the top, 2 trousers, 3 skin, 4 hair, 5 shoes. */
vec2 dancer(vec3 q, float who) {
  float torso = smin(sdLimb(q, pelvis, chest - vec3(0.0, 0.08, 0.0), 0.105, 0.14), sdCapsule(q, armL, armR, 0.085), 0.07);
  vec2 best = vec2(min(torso, min(sdLimb(q, armL, elbowL, 0.082, 0.062), sdLimb(q, armR, elbowR, 0.082, 0.062))), 1.0);
  float legs = min(min(sdLimb(q, hipL, kneeL, 0.115, 0.08), sdLimb(q, kneeL, footL, 0.075, 0.09)), min(sdLimb(q, hipR, kneeR, 0.115, 0.08), sdLimb(q, kneeR, footR, 0.075, 0.09)));
  legs = smin(legs, sdCapsule(q, hipL, hipR, 0.125), 0.05);
  if (legs < best.x) best = vec2(legs, 2.0);
  float skin = min(min(sdLimb(q, elbowL, handL, 0.058, 0.044), sdLimb(q, elbowR, handR, 0.058, 0.044)), min(length(q - handL), length(q - handR)) - 0.07);
  skin = min(skin, min(sdCapsule(q, chest, head, 0.055), sdEllipsoid(q - head, vec3(0.115, 0.15, 0.125))));
  if (skin < best.x) best = vec2(skin, 3.0);
  float hair;
  vec3 h = q - head;
  float kind = mod(who + 6.0, 3.0);
  // The leader's afro, a bun, a cap.
  if (kind < 0.5) hair = max(length(h - vec3(0.0, 0.08, -0.05)) - 0.2, h.z * 0.7 - h.y);
  else if (kind < 1.5) hair = min(max(sdEllipsoid(h - vec3(0.0, 0.02, -0.03), vec3(0.14, 0.165, 0.14)), h.z - h.y * 1.2), length(h - vec3(0.0, 0.21, -0.05)) - 0.075);
  else hair = min(max(sdEllipsoid(h - vec3(0.0, 0.03, 0.0), vec3(0.14, 0.15, 0.15)), 0.04 - h.y), sdBox(h - vec3(0.0, 0.05, 0.14), vec3(0.11, 0.014, 0.1)));
  if (hair < best.x) best = vec2(hair, 4.0);
  float shoes = min(sdLimb(q, footL, toeL, 0.075, 0.055), sdLimb(q, footR, toeR, 0.075, 0.055));
  if (shoes < best.x) best = vec2(shoes, 5.0);
  return best;
}
vec3 facing(vec3 q, float who) {
  vec2 e = vec2(0.008, -0.008);
  return normalize(e.xyy * dancer(q + e.xyy, who).x + e.yyx * dancer(q + e.yyx, who).x + e.yxy * dancer(q + e.yxy, who).x + e.xxx * dancer(q + e.xxx, who).x + 1e-7);
}
/** The line of them along a ray: the front one first, so the first met is the nearest. */
vec4 line(vec3 eye, vec3 ray, float apart) {
  for (int i = 0; i < 5; i++) {
    float who = i == 0 ? 0.0 : i == 1 ? -1.0 : i == 2 ? 1.0 : i == 3 ? -2.0 : 2.0;
    vec3 place = vec3(who * apart, 0.0, 0.55 - abs(who) * 0.4);
    vec3 from = eye - place;
    vec3 q = from - ray * (from.z / ray.z);
    if (abs(place.x) > apart * 1.5 && uAspect < 2.2) continue;
    if (abs(q.x) > 0.98 || q.y < -0.15 || q.y > 2.45) continue;
    stand(who);
    float t = (0.5 - from.z) / ray.z, end = (-0.45 - from.z) / ray.z, d = 1.0;
    for (int k = 0; k < 30; k++) {
      d = dancer(from + ray * t, who).x;
      if (d < 0.005 || t > end) break;
      t += d;
    }
    if (d > 0.02) continue;
    q = from + ray * t;
    float part = dancer(q, who).y;
    vec3 n = facing(q, who);
    vec3 own = pal(0.16 + who * 0.21);
    vec3 col = part < 1.5 ? own : part < 2.5 ? mix(pal(0.5 + who * 0.21), own, 0.25) : part < 3.5 ? mix(vec3(1.0, 0.62, 0.42), own, 0.12) : part < 4.5 ? mix(uColB, vec3(1.0), 0.15) : vec3(1.0);
    float bright = part < 1.5 ? 0.95 : part < 2.5 ? 0.72 : part < 3.5 ? 1.0 : part < 4.5 ? 0.4 : 0.95;
    float day = max(dot(n, normalize(vec3(-0.5, 0.65, 0.6))), 0.0);
    float light = bright * (0.08 + 0.95 * day);
    float edge = pow(1.0 - max(dot(n, -ray), 0.0), 2.0) * (0.75 + 0.6 * uKickHit);
    vec3 rim = mix(uColA, uColB, smoothstep(-0.35, 0.35, n.x));
    float far = 1.0 - abs(who) * 0.1;
    return vec4((col * light + mix(rim, vec3(1.0), 0.15) * edge) * far, clamp(light + edge * 0.9, 0.0, 1.0) * far);
  }
  return vec4(0.0);
}
vec4 scene(vec2 p) {
  // The view steps back in a drop, for the hands in the air.
  float size = 0.8 - 0.13 * smoothstep(0.02, 0.3, uDrop) * uLive, ground = -0.8;
  float apart = uAspect > 2.2 ? uAspect * 0.385 / size : 1.35;
  vec3 eye = vec3(0.0, 0.75, 6.5), ray = normalize(vec3(p.x / size, (p.y - ground) / size, 0.0) - eye);
  vec4 col = line(eye, ray, apart);
  if (col.a > 0.0) return col;
  vec4 back = vec4(0.0);
  if (ray.y < -0.001) {
    // The floor: them again, upside down and dimmer, over squares that light with the sound.
    vec3 f = eye - ray * (eye.y / ray.y);
    if (f.z > -4.0) {
      vec2 tile = f.xz * 1.6 + vec2(0.5, 0.0);
      float on = hash2(floor(tile) + floor(uBeat) * 3.7);
      vec2 in1 = abs(fract(tile) - 0.5);
      float square = step(max(in1.x, in1.y), 0.42);
      back = lit(pal(on), square * smoothstep(0.45, 1.0, on) * (0.12 + 0.55 * uKickHit * uLive) * smoothstep(-4.0, -1.0, f.z));
      if (p.y < ground + 0.12) {
        vec4 again = line(vec3(eye.x, -eye.y, eye.z), vec3(ray.x, -ray.y, ray.z), apart);
        back = over(back, again * 0.5 * smoothstep(ground - 0.3, ground, p.y));
      }
    }
  } else {
    // A lamp above each of them.
    float x = p.x / (apart * size), who = clamp(floor(x + 0.5), uAspect > 2.2 ? -2.0 : -1.0, uAspect > 2.2 ? 2.0 : 1.0);
    float spread = 0.1 + 0.26 * (1.0 - p.y) * 0.5;
    float cone = smoothstep(spread, spread * 0.5, abs(x - who));
    back = lit(pal(0.16 + who * 0.21), cone * (0.05 + 0.16 * uKickHit + 0.14 * uDrop) * uLive * smoothstep(-1.0, 1.0, p.y));
  }
  return back;
}
` };

/**
 * A skull in headphones: it turns from side to side and nods on the beat, its
 * jaw sings the vocals, and there is a fire in its eyes that the kick stokes.
 * One hard light from high on one side does the frightening.
 */
const SKULL: AsciiSceneDef = {
  id: "skull", trail: 0.6,
  suits: { drop: 2, breakdown: 2, groove: 1, build: 1 },
  glsl: /* glsl */ `
vec2 yaw, pitch, jaw;
vec2 spin(vec2 v, vec2 cs) { return vec2(cs.x * v.x - cs.y * v.y, cs.y * v.x + cs.x * v.y); }
/** The hole an eye looked out of, slanted down to the nose: angry. */
float socket(vec3 q) {
  q -= vec3(0.32, -0.02, 0.72); q.xy = spin(q.xy, vec2(0.9, -0.43));
  return sdEllipsoid(q, vec3(0.265, 0.225, 0.42));
}
/** A row of teeth round the front of a jaw. */
float teeth(vec3 q, float tall) {
  q.z -= 0.32;
  float a = atan(q.x, max(q.z, 1e-3)), n = clamp(floor(a / 0.235 + 0.5), -4.0, 4.0) * 0.235;
  q.xz = spin(q.xz, vec2(cos(n), sin(n)));
  return sdEllipsoid(q - vec3(0.0, 0.0, 0.44), vec3(0.047, tall, 0.07));
}
/** Distance, and which part: 1 bone, 2 teeth, 3 headband, 4 ear cups. */
vec2 skull(vec3 q) {
  vec3 m = vec3(abs(q.x), q.yz);
  float d = sdEllipsoid(q - vec3(0.0, 0.42, -0.14), vec3(0.78, 0.64, 0.9));
  d = smin(d, sdEllipsoid(q - vec3(0.0, -0.1, 0.3), vec3(0.54, 0.5, 0.48)), 0.16);
  // Hollow temples, then the brow and the cheekbones standing out.
  d = -smin(-d, sdEllipsoid(m - vec3(0.86, -0.08, 0.36), vec3(0.22, 0.34, 0.36)), 0.1);
  d = smin(d, sdCapsule(m, vec3(0.1, 0.2, 0.78), vec3(0.54, 0.34, 0.5), 0.1), 0.08);
  d = smin(d, sdCapsule(m, vec3(0.34, -0.36, 0.62), vec3(0.66, -0.2, 0.32), 0.1), 0.07);
  d = smin(d, sdCapsule(m, vec3(0.66, -0.2, 0.32), vec3(0.74, -0.14, -0.1), 0.055), 0.05);
  // The upper jaw, hollow under the cheekbones.
  d = smin(d, sdEllipsoid(q - vec3(0.0, -0.54, 0.4), vec3(0.38, 0.2, 0.36)), 0.08);
  d = -smin(-d, socket(m), 0.05);
  // The nose: a hole like an upside down heart.
  vec3 nose = m - vec3(0.055, -0.29, 0.85); nose.xy = spin(nose.xy, vec2(0.93, 0.36));
  d = -smin(-d, sdEllipsoid(nose, vec3(0.075, 0.175, 0.3)), 0.03);
  vec2 best = vec2(d, 1.0);
  d = teeth(q - vec3(0.0, -0.72, 0.03), 0.13); if (d < best.x) best = vec2(d, 2.0);
  // The lower jaw swings from beside the ears.
  vec3 j = m - vec3(0.0, -0.22, -0.05); j.yz = spin(j.yz, jaw); j += vec3(0.0, -0.22, -0.05);
  d = sdLimb(j, vec3(0.0, -1.17, 0.62), vec3(0.42, -0.95, 0.2), 0.13, 0.11);
  d = smin(d, sdLimb(j, vec3(0.42, -0.95, 0.2), vec3(0.6, -0.3, -0.04), 0.12, 0.08), 0.08);
  d = smin(d, sdCapsule(j, vec3(0.0, -1.05, 0.64), vec3(0.24, -1.02, 0.54), 0.07), 0.08);
  if (d < best.x) best = vec2(d, 1.0);
  vec3 low = j; low.x = j.x * sign(q.x + 1e-5);
  d = teeth(low - vec3(0.0, -0.93, 0.01), 0.11); if (d < best.x) best = vec2(d, 2.0);
  vec2 h = vec2(m.x, q.y - 0.1);
  float arch = h.y > 0.0 ? (length(h / vec2(0.93, 1.16)) - 1.0) * 0.93 : abs(h.x - 0.93) - min(h.y, 0.0);
  d = length(vec2(max(abs(arch) - 0.01, 0.0), max(abs(q.z + 0.12) - 0.09, 0.0))) - 0.04; if (d < best.x) best = vec2(d, 3.0);
  d = sdCylinder(vec3(q.y - 0.04, m.x - 0.88, q.z + 0.12), 0.08, 0.27) - 0.06; if (d < best.x) best = vec2(d, 4.0);
  return best;
}
vec3 facing(vec3 q) {
  vec2 e = vec2(0.008, -0.008);
  return normalize(e.xyy * skull(q + e.xyy).x + e.yyx * skull(q + e.yyx).x + e.yxy * skull(q + e.yxy).x + e.xxx * skull(q + e.xxx).x + 1e-7);
}
vec3 turned(vec3 v) { v.yz = spin(v.yz, pitch); v.xz = spin(v.xz, yaw); return v; }
/** Fire either side, as high as the sound there. */
vec4 fire(vec2 p) {
  float x = abs(p.x) / uAspect;
  float high = (0.25 + 1.1 * spectrum(0.05 + x * 0.8) + 0.5 * uDrop + 0.3 * uKickHit) * uLive + 0.15;
  vec2 q = vec2(p.x * 2.2, p.y * 1.1 - uTime * 1.7);
  float lick = fbm2(q + 0.35 * sin(p.y * 4.0 + uTime * 2.0 + p.x));
  float y = (p.y + 1.0) / 2.0;
  float hot = lick * 1.7 - 0.25 - y / max(high, 0.05) * 0.75;
  float light = smoothstep(0.08, 0.6, hot) * smoothstep(0.16, 0.5, x);
  return lit(mix(uColA, uColC, smoothstep(0.35, 1.0, hot)), light * 0.6);
}
vec4 scene(vec2 p) {
  float size = 0.7;
  float hit = uKickHit * uLive;
  vec2 v = (p - vec2(0.0, 0.09 - 0.03 * hit)) / size;
  float a = 0.5 * sin(uBeat * TAU / 16.0) + 0.08 * sin(uBeat * PI * 0.5);
  yaw = vec2(cos(a), sin(a));
  float nod = 0.06 + 0.11 * hit - 0.12 * uDrop - 0.15 * uBuild;
  pitch = vec2(cos(nod), sin(nod));
  float open = 0.05 + 0.26 * smoothstep(0.1, 0.9, uVocals) * uLive + 0.1 * uDrop;
  jaw = vec2(cos(open), -sin(open));
  vec4 back = fire(p);
  if (length(v / vec2(1.3, 1.65)) > 1.0) return back;
  vec3 eye = turned(vec3(0.0, 0.0, 6.0)), ray = turned(normalize(vec3(v, -6.0)));
  float t = 4.75, d = 1.0;
  for (int i = 0; i < 46; i++) {
    d = skull(eye + ray * t).x;
    if (d < 0.004 || t > 7.2) break;
    t += d * 0.9;
  }
  if (d > 0.03) return back;
  vec3 q = eye + ray * t;
  float part = skull(q).y;
  vec3 n = facing(q), key = turned(normalize(vec3(-0.75, 0.75, 0.55)));
  // The hard shadow, and the soft dark in the hollows.
  float shade = 1.0, s = 0.06;
  for (int i = 0; i < 9; i++) { float h = skull(q + n * 0.02 + key * s).x; shade = min(shade, 9.0 * h / s); s += clamp(h, 0.05, 0.2); }
  shade = clamp(shade, 0.0, 1.0);
  float snug = clamp(skull(q + n * 0.14).x / 0.14, 0.0, 1.0);
  float light = max(dot(n, key), 0.0) * shade * 1.05 + 0.07 * snug;
  vec3 col = mix(vec3(1.0, 0.93, 0.8), uColC, 0.18);
  if (part > 1.5 && part < 2.5) light = light * 1.15 + 0.1;
  if (part > 2.5) {
    float ring = part > 3.5 ? smoothstep(0.05, 0.02, abs(length(q.yz - vec2(0.04, -0.12)) - 0.17)) : 0.0;
    col = mix(vec3(0.55, 0.6, 0.8), uColB, 0.4 + 0.6 * ring); light = 0.05 + light * 0.6 + ring * (0.6 + 0.6 * hit);
  }
  // Coals in the sockets.
  vec3 m = vec3(abs(q.x), q.yz);
  float in1 = smoothstep(0.05, 0.0, abs(socket(m))) * step(part, 1.5) * smoothstep(0.72, 0.6, q.z);
  light *= 1.0 - 0.95 * in1;
  float coal = in1 * (smoothstep(0.075, 0.02, length(m.xy - vec2(0.3, -0.05))) * 1.2 + smoothstep(0.26, 0.0, length(m.xy - vec2(0.3, -0.05))) * (0.1 + 0.75 * hit));
  float edge = pow(1.0 - max(dot(n, -ray), 0.0), 2.4) * snug * (1.0 - in1) * (0.6 + 0.6 * hit);
  vec3 side = turned(vec3(1.0, 0.0, 0.0));
  vec3 rim = mix(uColA, uColB, smoothstep(-0.2, 0.2, dot(n, side)));
  return vec4(col * light + rim * edge + mix(uColA, vec3(1.0), 0.35 * coal) * coal, clamp(light + edge * 0.85 + coal, 0.0, 1.0));
}
` };

/**
 * The crowd at the front, from behind: five of them close by and a row further in, black against
 * the glow of the stage with only their edges lit, arms pumping on the beat,
 * some filming on their phones. Flat shapes, so it costs next to nothing.
 */
const HANDS: AsciiSceneDef = {
  id: "hands", trail: 0.45,
  suits: { drop: 3, build: 3, groove: 1, breakdown: 1 },
  glsl: /* glsl */ `
float stick(vec2 q, vec2 a, vec2 b, float r1, float r2) {
  vec2 pa = q - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(r1, r2, h);
}
float slab(vec2 q, vec2 b, float r) { vec2 d = abs(q) - b + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
/** A hand, the wrist at (0, 0), up along y, about 1 tall; the thumb to the right. kind 0 open (three fingers: four would be mush), 1 a fist, 2 horns, 3 pointing. */
float hand(vec2 q, float kind) {
  float d = slab(q - vec2(0.0, 0.28), vec2(0.27, 0.27), 0.14);
  bool open = kind < 0.5, horns = kind > 1.5 && kind < 2.5;
  if (kind > 0.5) d = min(d, slab(q - vec2(0.0, 0.46), vec2(0.28, 0.14), 0.12));
  if (open || horns || kind > 2.5) d = min(d, stick(q, vec2(0.18, 0.45), vec2(0.32, 1.02), 0.09, 0.07));
  if (open || horns) d = min(d, stick(q, vec2(-0.18, 0.45), vec2(-0.38, 0.92), 0.085, 0.07));
  if (open) d = min(d, stick(q, vec2(0.0, 0.5), vec2(-0.03, 1.12), 0.09, 0.07));
  if (open || horns) d = min(d, stick(q, vec2(0.18, 0.14), vec2(0.58, 0.44), 0.09, 0.07));
  return d;
}
/** Someone, from the shoulders up: x the distance to them, y how lit the phone in their hand is there, z the distance to their hands. */
vec3 person(vec2 q, float id, float beat, bool phone) {
  float r1 = hash1(id), r2 = hash1(id + 31.7), r3 = hash1(id + 77.1);
  float pump = abs(sin(beat * PI)); pump = 1.0 - pump * pump;
  float wild = clamp(0.45 + uDrop + 0.5 * uKickHit, 0.0, 1.0) * uLive;
  float sway = 0.07 * sin(beat * PI * 0.5 + r1 * 1.5);
  q.y -= 0.07 * wild * abs(sin(beat * PI + 0.4 * r2));
  vec2 h = q - vec2(sway * 0.5, 0.31);
  float d = (length(h / vec2(0.125, 0.165)) - 1.0) * 0.14;
  // Hair: short, a ponytail swinging, a bun, a cap.
  if (r3 < 0.3) d = min(d, stick(h, vec2(0.0, 0.08), vec2(-sway * 2.0, -0.22), 0.09, 0.03));
  else if (r3 < 0.5) d = min(d, length(h - vec2(0.0, 0.2)) - 0.065);
  else if (r3 < 0.62) d = min(d, length(h - vec2(0.0, 0.05)) - 0.19);
  d = min(d, stick(q, vec2(0.0), vec2(0.0, 0.25), 0.075, 0.06));
  d = smin(d, stick(q, vec2(-0.24, -0.04), vec2(0.24, -0.04), 0.1, 0.1), 0.06);
  d = min(d, slab(q - vec2(0.0, -0.6), vec2(0.31, 0.55), 0.1));
  float glow = 0.0, palms = 1.0;
  for (int i = 0; i < 2; i++) {
    float side = i == 0 ? -1.0 : 1.0, r = hash1(id * 1.7 + side * 5.3);
    // Some keep one arm down; in a drop everyone has both up.
    if (r < 0.3 && uDrop < 0.25 && r1 > 0.35 && !phone) continue;
    bool films = phone && i == 1;
    float up = films ? 0.66 : mix(0.56, 0.86, pump * wild) + 0.06 * r2 + 0.06 * uBuild;
    vec2 a = vec2(side * 0.28, 0.0), b = vec2(side * (0.22 + 0.05 * r) + sway * (films ? 0.3 : 1.2), up);
    // Reaching up and away from us, so an arm half down only looks shorter.
    vec2 way = b - a;
    vec2 e = (a + b) * 0.5 + vec2(way.y, -way.x) * side * mix(0.12, 0.04, pump);
    d = min(d, min(stick(q, a, e, 0.085, 0.062), stick(q, e, b, 0.06, 0.042)));
    vec2 along = normalize(mix(b - e, vec2(0.0, 1.0), 0.35) + 1e-4);
    vec2 w = q - b; w = vec2(dot(w, vec2(along.y, -along.x)) * -side, dot(w, along)) / 0.25;
    if (films) {
      d = min(d, slab(w - vec2(0.0, 0.2), vec2(0.24, 0.2), 0.12) * 0.25);
      float box = slab(q - b - vec2(0.0, 0.19), vec2(0.12, 0.078), 0.02);
      d = min(d, box);
      glow = max(glow, smoothstep(-0.012, -0.03, box));
    } else palms = min(palms, hand(w, r < 0.62 ? 0.0 : r < 0.74 ? 2.0 : r < 0.8 ? 3.0 : 1.0) * 0.25);
  }
  return vec3(min(d, palms), glow, palms);
}
/** The stage's lamps, down behind the crowd, each sweeping its own way, and the haze they light. */
vec4 beams(vec2 p) {
  vec3 sum = vec3(0.0); float ink = 0.0;
  for (int i = 0; i < 7; i++) {
    float k = float(i) - 3.0;
    vec2 q = p - vec2(k * uAspect * 0.12, -0.6);
    // The whole row opens and closes like a fan, over four bars; it snaps a little each beat.
    float beat = floor(uBeat) + smoothstep(0.0, 0.5, uPhase);
    float a = k * (0.24 + 0.1 * sin(beat * TAU / 16.0)) + 0.2 * sin(beat * TAU / 8.0 + k * 0.6);
    float along = q.x * sin(a) + q.y * cos(a), off = abs(q.x * cos(a) - q.y * sin(a));
    float wide = 0.035 + max(along, 0.0) * 0.075;
    float on = smoothstep(wide, wide * 0.35, off) * smoothstep(0.0, 0.08, along) * exp(-max(along, 0.0) * 0.55);
    // In a build they flicker, faster and faster; on a kick they all flare.
    on *= mix(1.0, step(0.5, fract(uBeat * 4.0 + k * 0.5)), step(0.5, uBuild));
    on *= (0.34 + 0.3 * uLevel + 0.45 * uKickHit + 0.25 * uDrop) * (0.3 + 0.7 * uLive);
    vec3 c = i % 3 == 0 ? uColA : i % 3 == 1 ? uColB : uColC;
    sum += c * on; ink += on;
  }
  float haze = exp(-max(p.y + 0.3, 0.0) * 1.5) * exp(-p.x * p.x / (uAspect * uAspect) * 1.1) * (0.58 + 0.32 * uKickHit + 0.1 * uDrop) * (0.4 + 0.6 * uLive);
  sum += pal(0.5 + 0.33 * p.x / uAspect + uBeat / 32.0) * haze; ink += haze;
  // Paper falling after a drop.
  vec2 f = vec2(p.x * 20.0 + sin(p.y * 5.0 + uTime * 2.0) * 0.8, p.y * 11.0 + uTime * 7.0);
  float r = hash2(floor(f)); vec2 g = abs(fract(f) - 0.5);
  float bit = step(1.0 - 0.07 * smoothstep(0.0, 0.5, uDrop), r) * step(max(g.x, g.y), 0.2 + 0.2 * abs(sin(uTime * 9.0 + r * 90.0)));
  sum = mix(sum, mix(pal(r * 37.0), vec3(1.0), 0.3), bit); ink = max(ink, bit);
  return vec4(sum, clamp(ink, 0.0, 1.0));
}
vec4 scene(vec2 p) {
  vec4 col = beams(p);
  for (int row = 0; row < 2; row++) {
    bool close = row == 1;
    float size = close ? 1.5 : 0.6, apart = close ? 1.22 : 0.61, ground = close ? -1.13 : -0.66;
    vec2 q = p - vec2(close ? 0.0 : 0.305, ground);
    float n = floor(q.x / apart + 0.5);
    vec3 best = vec3(1.0, 0.0, 1.0);
    for (int j = -1; j <= 1; j++) {
      float m = n + float(j), id = m + (close ? 40.0 : 0.0) + floor(uSeed * 50.0) * 3.0;
      vec2 at = vec2(q.x - (m + 0.12 * (hash1(id + 9.1) - 0.5)) * apart, q.y - 0.1 * size * (hash1(id + 4.4) - 0.5)) / size;
      vec3 d = person(at, id, uBeat - 0.12 * hash1(id + 2.2), close && (m == -2.0 || m == 1.0));
      best = vec3(min(best.x, d.x), max(best.y, d.y), min(best.z, d.z));
    }
    float d = best.x * size;
    // Those further in are plain black on the glow; the close ones' arms and heads catch it on their edges.
    float rim = close ? smoothstep(-0.034, -0.008, d) * (0.75 + 0.4 * uKickHit) * smoothstep(-1.15, -0.5, p.y) * smoothstep(0.0, 0.05, best.z) : 0.0;
    vec3 c = mix(pal(0.17 + 0.5 * p.x / uAspect + uBeat / 32.0), vec3(1.0), 0.45);
    col = mix(col, vec4(c * rim, rim), smoothstep(0.008, -0.008, d));
    col = mix(col, vec4(0.75, 0.9, 1.0, 1.0) * (close ? 1.0 : 0.8), best.y);
  }
  return col;
}
` };

export const CHARACTER_SCENES: readonly AsciiSceneDef[] = [HOFFY, DANCERS, SKULL, HANDS];
