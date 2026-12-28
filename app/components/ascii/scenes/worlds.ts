/** Where the ASCII wall goes: places and machines to fly through. */
import type { AsciiSceneDef } from "../scene-kit";

/** A black hole: light is bent on its way past, so the far side of the disk stands up over the top of the shadow and hangs under it. */
const BLACKHOLE: AsciiSceneDef = {
  id: "blackhole", trail: 0.62,
  suits: { breakdown: 3, idle: 2, intro: 1 },
  glsl: /* glsl */ `
/** The disk's light and thickness where a ray goes through it. Each ring turns at its own speed, the inner ones fastest. */
vec2 gas(vec2 q, float r) {
  float lane = floor(r * 2.6);
  float h = hash1(lane + 3.0);
  float a = atan(q.y, q.x) + uBeat * 1.9 * pow(3.0 / r, 1.5);
  float streak = 0.5 + 0.5 * sin(a * (1.0 + floor(h * 3.0)) + h * 40.0);
  streak *= 0.6 + 0.4 * sin(a * (4.0 + floor(h * 5.0)) - h * 17.0);
  // Arms wound into the hole, across all the rings.
  float arm = 0.5 + 0.5 * sin(atan(q.y, q.x) * 3.0 + log(r) * 11.0 + uBeat * 0.7);
  streak = streak * 0.6 + arm * arm * 0.75;
  float groove = smoothstep(0.0, 0.25, fract(r * 2.6)) * (0.6 + 0.4 * hash1(lane + 11.0));
  float edge = smoothstep(2.7, 3.2, r) * smoothstep(13.5, 7.0, r);
  float light = pow(3.5 / r, 2.1) * (0.3 + 1.7 * streak) * groove + 1.6 * smoothstep(3.9, 3.0, r);
  // The bass rolls outwards through the gas, a ring a beat; a kick throws a hot one.
  float roll = exp(-pow(r - 2.8 - 9.5 * uPhase, 2.0) * 1.2);
  light *= 0.85 + 0.5 * uBass + roll * (0.7 * uBass + 2.2 * uKickHit);
  return vec2(light, clamp(edge * (0.55 + 0.42 * groove), 0.0, 1.0)) * vec2(edge, 1.0);
}
vec4 scene(vec2 p) {
  p *= max(1.0, 2.1 / uAspect);
  p = turn(0.16 + 0.05 * sin(uTime * 0.11)) * p;
  float yaw = uTime * 0.035;
  float up = 0.13 + 0.05 * sin(uTime * 0.17);
  vec3 ro = 20.0 * vec3(cos(up) * sin(yaw), sin(up), cos(up) * cos(yaw));
  vec3 f = -normalize(ro), s = normalize(cross(f, vec3(0, 1, 0))), u = cross(s, f);
  vec3 v = normalize(f * 3.2 + s * p.x + u * (p.y - 0.02));
  vec3 momentum = cross(ro, v);
  float h2 = dot(momentum, momentum), miss = sqrt(h2);
  vec3 x = ro + v * 5.5;
  vec3 col = vec3(0.0);
  float ink = 0.0, seen = 1.0;
  bool fell = false;
  for (int i = 0; i < 60; i++) {
    float r = length(x);
    if (r < 1.02) { fell = true; break; }
    if (r > 16.0 && dot(x, v) > 0.0 || seen < 0.03) break;
    float dt = clamp(0.15 * r, 0.1, 1.6);
    v -= 1.5 * h2 * x / (r * r * r * r * r) * dt;
    vec3 y = x + v * dt;
    if (x.y * y.y < 0.0) {
      vec3 at = mix(x, y, x.y / (x.y - y.y));
      float d = length(at.xz);
      if (d > 2.7 && d < 13.5) {
        vec2 g = gas(at.xz, d);
        // The side coming at us is the brighter one.
        vec2 way = vec2(-at.z, at.x) / d * 0.78 / sqrt(d * 0.6);
        float beam = pow(1.0 / max(1.0 + dot(way, normalize(v).xz), 0.3), 2.1);
        float hot = g.x * beam;
        float light = 1.0 - exp(-hot * 2.8);
        // White-hot at the inner edge, cooling to the bass's deep colour at the rim.
        vec3 c = mix(uColA, uColC, smoothstep(0.45, 0.92, light) * smoothstep(9.5, 5.0, d));
        c = mix(c, vec3(1.0), max(smoothstep(4.6, 3.3, d), 0.6 * smoothstep(0.95, 1.0, light)) * smoothstep(0.4, 0.9, light));
        col += seen * g.y * c * light;
        ink += seen * g.y * light;
        seen *= 1.0 - g.y * 0.9;
      }
    }
    x = y;
  }
  // The photon ring: light that went once round before it got away.
  float ring = exp(-pow((miss - 2.66) / 0.075, 2.0)) * (0.75 + 0.25 * uBass) * seen;
  col += mix(uColC, vec3(1.0), 0.8) * ring;
  ink += ring;
  if (!fell && miss > 2.6) {
    vec3 d = normalize(v);
    vec2 sky = vec2(atan(d.x, d.z), asin(clamp(d.y, -1.0, 1.0))) * 34.0;
    vec2 cell = floor(sky);
    float pick = hash2(cell + 5.0);
    vec2 off = sky - cell - 0.3 - 0.4 * vec2(hash2(cell + 1.0), hash2(cell + 2.0));
    float star = step(0.94, pick) * smoothstep(0.34, 0.05, length(off)) * (0.35 + 0.65 * fract(pick * 531.0)) * seen;
    star *= 0.75 + 0.25 * sin(uTime * 3.0 + pick * 900.0);
    col += mix(uColB, vec3(1.0), 0.5) * star;
    ink += star;
  }
  // A drop lights the jets.
  float jet = uDrop * exp(-abs(p.x) * (9.0 - 5.0 * abs(p.y))) * smoothstep(0.35, 0.8, abs(p.y)) * (0.6 + 0.4 * sin(abs(p.y) * 30.0 - uTime * 40.0)) * seen;
  col += mix(uColB, vec3(1.0), 0.4) * jet;
  return vec4(col, clamp(ink + jet, 0.0, 1.0));
}
` };

/** A record on a deck, seen low from the side: the grooves stand up in rings with the music and the needle rides them. */
const VINYL: AsciiSceneDef = {
  id: "vinyl", trail: 0.35,
  suits: { groove: 3, intro: 2, idle: 2 },
  glsl: /* glsl */ `
const float RINGS = 9.0;
/** How high ring i stands, 0 the innermost: the bass out at the rim, the hats by the label. */
float lift(float i) {
  float x = (i + 0.5) / RINGS;
  float roll = exp(-pow(x - uPhase * 1.4, 2.0) * 22.0) * uKickHit;
  return 0.012 + 0.34 * pow(spectrum(0.95 - x * 0.93), 1.15) * (0.35 + 0.65 * x) * uLive + 0.15 * roll * (0.3 + 0.7 * x) + 0.012 * (1.0 - uLive) * (1.0 + sin(uBeat * 2.0 - i));
}
/** A ray and a capsule: the distance, or -1. */
float capsule(vec3 ro, vec3 rd, vec3 a, vec3 b, float r) {
  vec3 ba = b - a, oa = ro - a;
  float baba = dot(ba, ba), bard = dot(ba, rd), baoa = dot(ba, oa), rdoa = dot(rd, oa), oaoa = dot(oa, oa);
  float qa = baba - bard * bard, qb = baba * rdoa - baoa * bard, qc = baba * oaoa - baoa * baoa - r * r * baba;
  float h = qb * qb - qa * qc;
  if (h < 0.0) return -1.0;
  float t = (-qb - sqrt(h)) / max(qa, 1e-5);
  float y = baoa + t * bard;
  if (y > 0.0 && y < baba) return t;
  vec3 oc = y <= 0.0 ? oa : ro - b;
  qb = dot(rd, oc); qc = dot(oc, oc) - r * r; h = qb * qb - qc;
  return h > 0.0 ? -qb - sqrt(h) : -1.0;
}
vec4 scene(vec2 p) {
  p *= max(1.0, 2.15 / uAspect);
  float yaw = 0.32 * sin(uBeat * TAU / 48.0) - 0.12, up = 0.5 + 0.06 * sin(uBeat * TAU / 64.0);
  vec3 ro = 5.0 * vec3(cos(up) * sin(yaw), sin(up), cos(up) * cos(yaw)) + vec3(0.12, 0.0, 0.0);
  vec3 f = normalize(vec3(0.12, 0.02, 0.1) - ro), s = normalize(cross(f, vec3(0, 1, 0))), u = cross(s, f);
  vec3 rd = normalize(f * 5.6 + s * p.x + u * p.y);
  vec3 sun = normalize(vec3(-0.55, 0.8, 0.12));
  float best = 1e5, spin = uBeat * TAU / 4.0;
  vec4 col = vec4(0.0);

  // The deck: a slab with a bright rim, the record's shadow on it, a level meter along its front.
  vec3 half3 = vec3(1.62, 0.11, 1.16), mid = vec3(0.17, -0.2, 0.0);
  vec3 m = 1.0 / (abs(rd) + 1e-5) * sign(rd + 1e-9), n0 = m * (ro - mid), k = abs(m) * half3;
  vec3 t1 = -n0 - k, t2 = -n0 + k;
  float tn = max(max(t1.x, t1.y), t1.z), tf = min(min(t2.x, t2.y), t2.z);
  if (tn < tf && tn > 0.0) {
    best = tn;
    vec3 q = ro + rd * tn - mid;
    vec2 rim = half3.xz - abs(q.xz);
    if (t1.y >= tn - 1e-4) {
      float shade = smoothstep(1.0, 1.22, length(q.xz + mid.xz - vec2(0.13, 0.03)));
      float light = 0.5 * shade * exp(-dot(q.xz + vec2(1.5, 0.9), q.xz + vec2(1.5, 0.9)) * 0.55) * (0.75 + 0.25 * uBass);
      vec3 c = mix(uColB, vec3(1.0), 0.15);
      float edge = smoothstep(0.05, 0.02, min(rim.x, rim.y));
      col = lit(mix(c, vec3(1.0), edge * 0.4), max(light, edge * 0.85));
    } else if (t1.z >= tn - 1e-4) {
      float x = (q.x / half3.x) * 0.5 + 0.5;
      float level = spectrum((floor(x * 40.0) + 0.5) / 40.0);
      float on = step(0.3, fract(x * 40.0)) * smoothstep(0.02, 0.0, abs(q.y) - 0.055);
      float light = on * (0.12 + 0.88 * level);
      col = lit(mix(uColA, uColC, x), max(light, 0.5 * smoothstep(0.085, 0.1, q.y)));
    } else col = lit(uColB, 0.16);
  }
  // The platter's edge, with its strobe dots running round.
  vec2 o = ro.xz, d2 = rd.xz;
  float qa = dot(d2, d2), qb = dot(o, d2), oo = dot(o, o);
  float disc = qb * qb - qa * (oo - 1.05 * 1.05);
  if (disc > 0.0) {
    float t = (-qb - sqrt(disc)) / qa, y = ro.y + rd.y * t;
    if (y < -0.0 && y > -0.1 && t < best) {
      best = t;
      vec3 q = ro + rd * t;
      float dots = step(0.5, fract((atan(q.z, q.x) - spin) / TAU * 60.0));
      col = lit(mix(uColC, vec3(1.0), 0.5), 0.25 + 0.6 * dots);
    }
  }
  float top = -ro.y / rd.y;
  if (top > 0.0 && top < best) {
    vec3 q = ro + rd * top;
    float r = length(q.xz);
    if (r < 1.05) {
      best = top;
      col = lit(uColB, 0.0);
      if (r < 0.36) {
        // The label turns with the record.
        vec2 at = turn(-spin) * q.xz / 0.36;
        vec3 c = texture2D(uCover, vec2(at.x, -at.y) * 0.5 + 0.5).rgb;
        float l = pow(dot(c, vec3(0.3, 0.6, 0.1)), 0.6);
        vec4 art = vec4(c / max(max(c.r, max(c.g, c.b)), 0.05) * (0.15 + 0.85 * l), 0.15 + 0.85 * l);
        float wedge = step(0.0, sin(atan(at.y, at.x) * 2.0));
        vec4 plain = lit(mix(uColA, mix(uColC, vec3(1.0), 0.3), wedge), 0.5 + 0.5 * wedge);
        col = mix(plain, art, uHasCover);
        if (length(at) > 0.88) col = lit(mix(uColC, vec3(1.0), 0.5), 0.9);
        if (length(at) < 0.13) col = vec4(0.0);
        if (length(at) < 0.06) col = lit(vec3(1.0), 1.0);
      }
    }
  }
  // The rings, each a short tube standing on the record.
  for (int i = 0; i < 9; i++) {
    float r0 = 0.4 + 0.066 * float(i), r1 = r0 + 0.056, h = lift(float(i));
    float t = (h - ro.y) / rd.y;
    vec3 q = ro + rd * t;
    float r = length(q.xz);
    float tall = clamp((h - 0.02) * 5.0, 0.0, 1.0);
    vec3 tint = pal(0.02 + float(i) / RINGS * 0.62);
    if (t > 0.0 && t < best && r > r0 && r < r1) {
      best = t;
      // Light on grooves: two bright fans that stay put while the record turns under them.
      vec3 along = vec3(-q.z, 0.0, q.x) / r, hv = normalize(sun - rd);
      float g = dot(along, hv);
      float a = atan(q.z, q.x) - spin;
      float fan = pow(max(1.0 - g * g, 0.0), 26.0) * (0.8 + 0.2 * sin(a * 3.0));
      float base = 0.05 + 0.03 * sin(a * 2.0 + float(i));
      float light = min(base + 0.85 * fan + 0.75 * tall, 1.05);
      col = lit(mix(tint, vec3(1.0), clamp(0.8 * fan + 0.18 * tall, 0.0, 0.85)), light);
    }
    for (int side = 0; side < 2; side++) {
      float rr = side == 0 ? r1 : r0;
      float dd = qb * qb - qa * (oo - rr * rr);
      if (dd <= 0.0) continue;
      float tt = (-qb + (side == 0 ? -1.0 : 1.0) * sqrt(dd)) / qa;
      float y = ro.y + rd.y * tt;
      if (tt > 0.0 && tt < best && y > 0.0 && y < h) {
        best = tt;
        vec3 w = ro + rd * tt;
        float turnLight = 0.6 + 0.4 * dot(w.xz / rr * (side == 0 ? 1.0 : -1.0), normalize(vec2(-0.8, 0.6)));
        col = lit(tint, (0.1 + 0.8 * pow(y / h, 1.5)) * turnLight * (0.25 + 0.75 * tall));
      }
    }
  }
  // The arm, its needle riding the ring under it.
  float ride = lift(6.0);
  vec3 pivot = vec3(1.42, 0.2, -0.7), elbow = vec3(1.2, 0.2, 0.28), tip = vec3(0.72, ride + 0.07, 0.42);
  vec3 bits[4];
  bits[0] = pivot + vec3(0.03, 0.0, -0.22); bits[1] = elbow; bits[2] = tip; bits[3] = tip + normalize(tip - elbow) * 0.13;
  for (int i = 0; i < 3; i++) {
    float t = capsule(ro, rd, bits[i], bits[i + 1], i == 2 ? 0.055 : 0.03);
    if (t > 0.0 && t < best) { best = t; col = lit(vec3(1.0), i == 2 ? 0.95 : 0.85); }
  }
  float post = capsule(ro, rd, pivot + vec3(0.0, -0.3, 0.0), pivot, 0.12);
  if (post > 0.0 && post < best) { vec3 w = ro + rd * post - pivot; best = post; col = lit(mix(uColB, vec3(1.0), 0.5), 0.35 + 0.6 * clamp(-w.x * 6.0, 0.0, 1.0)); }
  else if (best < 1e4) {
    // Its shadow.
    vec3 w = ro + rd * (best - 0.002);
    if (w.y < pivot.y - 0.03) for (int i = 0; i < 3; i++) if (capsule(w, sun, bits[i], bits[i + 1], 0.045) > 0.02) col *= 0.3;
  }
  return col;
}
` };

/** Down a twisting tunnel: ribs standing in from the walls, panels between them lit by the sound, dark between. */
const TUNNEL: AsciiSceneDef = {
  id: "tunnel", trail: 0.6, trailZoom: 0.02,
  suits: { build: 3, drop: 3, groove: 1 },
  glsl: /* glsl */ `
float gRide;
/** One of the three colours, whole: halfway between two of them is often grey. */
vec3 pure(float k) { k = mod(k, 3.0); return k < 0.5 ? uColA : k < 1.5 ? uColB : uColC; }
vec2 bend(float z) { return vec2(sin(z * 0.13) * 1.5, cos(z * 0.17) * 0.8); }
/** Where a point is in the tunnel: across the flats, round the walls (0..8), along. */
vec3 place(vec3 q) {
  vec2 c = (q.xy - bend(q.z)) * vec2(0.72, 1.0);
  c = turn(q.z * 0.09 + 0.5 * sin(uBeat * TAU / 32.0)) * c;
  float a = atan(c.y, c.x) / TAU * 8.0 + 8.0;
  float k = floor(a + 0.5);
  float w = k * TAU / 8.0;
  return vec3(dot(c, vec2(cos(w), sin(w))), a + 0.5, q.z);
}
float wide(float z) { return 1.0 + 1.1 * uDrop * uDrop * (0.6 + 0.4 * sin(z * 1.7)); }
float shape(vec3 q) {
  vec3 w = place(q);
  float R = wide(floor(w.z / 1.4));
  float rib = abs(fract(w.z / 1.4) - 0.5) * 1.4 - 0.065;
  return min(R - w.x, max(rib, R - 0.17 - w.x));
}
vec4 scene(vec2 p) {
  // A steady ride, leaning forward through a build; the drop throws us on.
  gRide = uRide + 64.0;
  vec2 here = bend(gRide), next = bend(gRide + 3.0);
  vec3 ro = vec3(here, gRide);
  vec3 f = normalize(vec3(next - here, 3.0)), s = normalize(cross(vec3(0, 1, 0), f)), u = cross(f, s);
  p = turn(0.25 * sin(uBeat * TAU / 24.0)) * p;
  vec3 rd = normalize(f * (1.5 - 0.6 * uBuild) + s * p.x + u * p.y);
  float t = 0.35;
  bool hit = false;
  for (int i = 0; i < 48; i++) {
    float d = shape(ro + rd * t);
    if (d < 0.004 * t) { hit = true; break; }
    t += d * 0.82;
    if (t > 26.0) break;
  }
  vec3 q = ro + rd * t;
  vec3 w = place(q);
  float bay = floor(w.z / 1.4), R = wide(bay), along = fract(w.z / 1.4);
  float fog = exp(-max(t - 1.0, 0.0) * 0.13);
  vec4 col = vec4(0.0);
  // The kick runs away from us down the ribs.
  float wavefront = exp(-pow((t - uPhase * 15.0) * 0.45, 2.0)) * (0.4 + uKickHit);
  vec3 tint = pure(floor(bay / 2.0));
  if (hit) {
    float level = spectrum(fract(bay * 0.137 + 0.03));
    if (w.x < R - 0.03) {
      bool face = abs(along - 0.5) * 1.4 > 0.055;
      float lip = smoothstep(0.03 + 0.012 * t, 0.0, w.x - (R - 0.17));
      float light = face ? 0.03 + 0.9 * lip : 0.75;
      light *= 0.35 + 0.75 * level + 1.0 * wavefront + 0.4 * uBuild;
      col = lit(mix(tint, vec3(1.0), clamp((face ? lip * 0.7 * smoothstep(0.6, 2.5, t) : 0.0) + wavefront * 0.06, 0.0, 0.9)), min(light, 1.05) * mix(fog, 1.0, 0.12));
    } else {
      float k = mod(floor(w.y), 8.0), across = fract(w.y);
      float pick = hash2(vec2(k, mod(bay, 97.0)) + 0.5);
      float on = spectrum(pick * 0.95);
      on = max(on * on * 1.3, step(0.8, hash2(vec2(k + 9.0, mod(bay, 97.0) + floor(uBeat)))) * (0.3 + 0.7 * (1.0 - uPhase)));
      float pane = step(0.12, across) * step(across, 0.88) * smoothstep(0.1, 0.13, abs(along - 0.5));
      float slats = 0.55 + 0.45 * step(0.4, fract(across * 5.0));
      float light = pane * slats * (0.02 + on * (0.95 + 0.5 * uDrop) + 0.35 * wavefront);
      col = lit(mix(pure(floor(pick * 3.0)), vec3(1.0), 0.1 * on), min(light, 1.05) * fog);
      // A strip of light down each corner, in dashes that show the speed.
      float corner = min(across, 1.0 - across);
      float strip = smoothstep(0.035 + 0.008 * t, 0.015, corner) * step(0.3, fract(w.z * 1.43 + k * 0.5));
      col = over(col, lit(mix(uColC, vec3(1.0), 0.5), strip * (0.55 + 0.45 * uKickHit + 0.4 * uBuild) * mix(fog, 1.0, 0.2)));
    }
  }
  // The light at the end of it.
  float end = exp(-max(26.0 - t, 0.0) * 0.22) * (0.5 + 0.5 * uKick + uBuild);
  col = over(col, lit(mix(uColC, vec3(1.0), 0.6), clamp(end, 0.0, 1.0)));
  // The drop bursts it open: beams from the far end, streaming past.
  float a = atan(p.y, p.x) / TAU * 26.0 + 26.0, beam = hash1(mod(floor(a), 26.0) + 3.0), far = length(p);
  float flash = uDrop * uDrop * step(0.45, beam) * smoothstep(0.42, 0.1, abs(fract(a) - 0.5)) * step(0.35, fract(beam * 9.0 + far * 0.9 - uTime * (2.0 + 2.0 * beam)));
  flash = max(flash * smoothstep(0.1, 0.5, far), uDrop * smoothstep(0.34, 0.2, far));
  return over(col, lit(mix(pure(floor(beam * 31.0)), vec3(1.0), 0.75 * smoothstep(0.5, 0.15, far)), flash * 0.95));
}
` };

/** A night flight down the avenue of a city whose towers are the spectrum, into a huge low sun. */
const CITY: AsciiSceneDef = {
  id: "city", trail: 0.4,
  suits: { groove: 2, idle: 2, breakdown: 1 },
  glsl: /* glsl */ `
float tower(vec2 c) {
  float side = abs(c.x);
  if (side < 0.5) return 0.0;
  float h = hash2(vec2(c.x, mod(c.y, 211.0)) + 0.7);
  float up = spectrum(clamp((side - 1.0) / 9.0 + (h - 0.5) * 0.12, 0.0, 1.0));
  float row = clamp((side - 1.0) / 4.0, 0.0, 1.0);
  return 0.75 + 0.35 * h + 2.6 * h * h * row + up * (0.5 + 1.3 * h) * (0.35 + row) * (0.3 + 0.7 * uLive);
}
vec4 sky(vec2 p, vec2 sun) {
  float r = length(p - sun), size = 0.62 + 0.03 * uKickHit;
  float y = (p.y - sun.y) / size;
  vec4 col = vec4(0.0);
  vec2 cell = floor(p * 14.0);
  float pick = hash2(cell + 3.0);
  float star = step(0.95, pick) * smoothstep(0.3, 0.05, length(fract(p * 14.0) - 0.5)) * smoothstep(0.1, 0.5, p.y);
  col = lit(mix(uColB, vec3(1.0), 0.6), star * 0.6);
  col = over(col, lit(uColA, 0.42 * exp(-max(r - size, 0.0) * 4.5)));
  if (r < size) {
    float cut = y < 0.25 ? step(0.12 + 0.5 * clamp(0.25 - y, 0.0, 1.0), fract(y * 5.5 - uBeat * 0.25)) : 1.0;
    float light = (0.72 + 0.28 * clamp(y + 0.5, 0.0, 1.0)) * cut;
    col = lit(mix(mix(uColA, uColC, clamp(y * 0.8 + 0.55, 0.0, 1.0)), vec3(1.0), 0.25 * clamp(y + 0.3, 0.0, 1.0)), light);
  }
  return col;
}
vec4 scene(vec2 p) {
  float sway = sin(uBeat * TAU / 32.0);
  vec3 ro = vec3(0.34 * sway, 1.45 + 0.22 * sin(uBeat * TAU / 48.0), uBeat * 0.55);
  vec2 q = turn(-0.1 * cos(uBeat * TAU / 32.0)) * p;
  vec3 rd = normalize(vec3(q.x - 0.06 * sway, q.y - 0.02, 1.6));
  vec4 back = sky(q, vec2(0.06 * sway, 0.3));
  // From block to block, front to back.
  vec2 cell = floor(ro.xz + 0.5), dir = sign(rd.xz + 1e-6), inv = 1.0 / max(abs(rd.xz), vec2(1e-4));
  vec2 side = (dir * (cell - ro.xz) + 0.5) * inv;
  float down = rd.y < -1e-4 ? -ro.y / rd.y : 1e5;
  float t = 0.0;
  for (int i = 0; i < 44; i++) {
    float h = tower(cell);
    if (h > 0.0) {
      float wide = 0.24 + 0.15 * hash2(vec2(cell.x + 5.0, mod(cell.y, 211.0)));
      vec3 b = vec3(cell.x, h * 0.5, cell.y), e = vec3(wide, h * 0.5, wide);
      vec3 m = vec3(dir.x, rd.y < 0.0 ? -1.0 : 1.0, dir.y) / max(abs(rd), vec3(1e-4));
      vec3 n = m * (ro - b), k = abs(m) * e, a = -n - k, z = -n + k;
      float tn = max(max(a.x, a.y), a.z), tf = min(min(z.x, z.y), z.z);
      if (tn < tf && tn > 0.0) {
        vec3 at = ro + rd * tn;
        float fog = exp(-tn * 0.085);
        float w = 0.02 + 0.009 * tn;
        float level = spectrum(clamp((abs(cell.x) - 1.0) / 9.0, 0.0, 1.0));
        vec3 tint = pal(0.08 + abs(cell.x) * 0.075);
        if (a.y >= tn - 1e-4) return lit(mix(tint, vec3(1.0), 0.35), (0.3 + 0.5 * level) * fog * smoothstep(0.5, 4.0, tn) + 0.05);
        bool front = a.z >= tn - 1e-4;
        float across = front ? at.x - cell.x : at.z - cell.y;
        float edge = max(smoothstep(w, w * 0.4, wide - abs(across)) * 0.55, smoothstep(w * 1.6, w * 0.6, h - at.y));
        vec2 pane = vec2((across + wide) / wide * 3.0, at.y * 11.0);
        vec2 id = floor(pane), in2 = fract(pane);
        float pick = hash3(vec3(id, dot(cell, vec2(7.0, 13.0)) + (front ? 0.0 : 3.0)));
        float on = step(0.62 - 0.35 * level, pick) * step(0.22, in2.x) * step(0.3, in2.y);
        on *= mix(1.0, 0.5, smoothstep(6.0, 14.0, tn));
        float light = max(on * (0.5 + 0.5 * fract(pick * 71.0)) * (front ? 0.85 : 1.0), edge * (0.6 + 0.5 * level));
        // The sun at the end of the avenue catches the walls along it.
        light = max(light, front ? 0.03 : 0.16);
        return lit(mix(mix(tint, uColC, 0.6 * on), vec3(1.0), edge * 0.4), light * mix(fog, 1.0, 0.1));
      }
    }
    t = min(side.x, side.y);
    if (t > down || t > 40.0) break;
    if (side.x < side.y) { side.x += inv.x; cell.x += dir.x; } else { side.y += inv.y; cell.y += dir.y; }
  }
  if (down < 60.0) {
    vec2 g = ro.xz + rd.xz * down;
    float fog = exp(-down * 0.06), w = 0.03 + 0.012 * down;
    float side2 = abs(g.x);
    // Traffic down the avenue: white towards us, red away, a pulse of it on each beat.
    float lane = min(abs(side2 - 0.18), abs(side2 - 0.42));
    float away = g.x > 0.0 ? 1.0 : -1.0;
    float dash = smoothstep(0.35, 0.75, sin((g.y - away * uBeat) * PI + floor(side2 * 3.4) * 2.0) * 0.5 + 0.5);
    float cars = smoothstep(w, w * 0.3, lane) * (0.25 + 0.75 * dash) * step(side2, 0.6);
    vec4 col = lit(g.x > 0.0 ? uColA : mix(uColC, vec3(1.0), 0.6), cars * (0.6 + 0.4 * uKickHit + 0.2 * uBass) * mix(fog, 1.0, 0.3));
    vec2 st = abs(fract(g) - 0.5);
    float cross2 = smoothstep(w * 1.2, 0.0, 0.5 - max(st.x * step(0.6, side2), st.y)) * 0.5;
    return over(col, lit(uColB, cross2 * fog * (0.5 + 0.8 * uBass)));
  }
  return back;
}
` };

/** Ridge lines stacked back to front, each hiding what is behind it, a huge sun going down behind them all. */
const WAVES: AsciiSceneDef = {
  id: "waves", trail: 0.45,
  suits: { breakdown: 3, intro: 2, groove: 1 },
  glsl: /* glsl */ `
/** The land's height on line id at x: its own peaks, raised by the part of the sound over them. */
float land(float x, float id, float depth) {
  float k = mod(id, 128.0);
  float mid = exp(-x * x * 0.16);
  float peaks = noise2(vec2(x * 1.9 + hash1(k) * 6.0, k * 0.63));
  float fine = noise2(vec2(x * 5.5 + 40.0, k * 1.7));
  float part = spectrum(clamp(abs(x + 0.35 * sin(k * 0.5)) * 0.24, 0.0, 1.0));
  float ring = exp(-pow(depth - uPhase * 1.3, 2.0) * 16.0) * uKickHit;
  float h = peaks * peaks * (0.75 + 0.5 * fine);
  return mid * h * (0.45 + 1.25 * part * uLive + 0.5 * ring) + 0.05 * wave(fract(x * 0.16 + 0.5)) * uLive * mid;
}
vec4 scene(vec2 p) {
  const float LINES = 19.0;
  float scroll = uBeat * 0.5;
  float into = fract(scroll);
  vec4 col = vec4(0.0);
  // Front to back: the first ridge above this point hides the rest.
  for (int i = 0; i < 19; i++) {
    float n = float(i) + 1.0 - into;
    float depth = clamp(n / LINES, 0.0, 1.0);
    float z = 1.0 + depth * 3.2;
    float id = float(i) + floor(scroll);
    float x = p.x * z * 0.62 + 0.4 * sin(uBeat * TAU / 64.0);
    float foot = 0.12 - 1.42 / z * 0.98 + 0.12;
    float scale = 2.0 / z;
    float y = foot + land(x, id, depth) * scale;
    float e = 0.03;
    // Well clear above it: on to the next. The slope keeps the line as thin on a cliff as on the flat.
    if (p.y > y + 0.45) continue;
    if (p.y < y - 0.45) return vec4(0.0);
    float slope = (land(x + e, id, depth) - land(x - e, id, depth)) / (2.0 * e) * scale * z * 0.62;
    float off = (p.y - y) / sqrt(1.0 + slope * slope);
    float thick = 0.034 - 0.014 * depth;
    float line = smoothstep(thick, thick * 0.35, abs(off));
    float high = clamp((y - foot) / scale * 1.6, 0.0, 1.0);
    if (line > 0.0) {
      vec3 c = mix(mix(uColB, uColA, depth), vec3(1.0), 0.15 + 0.6 * high);
      float fade = smoothstep(0.0, 0.12, depth + 0.05) * smoothstep(1.0, 0.9, depth);
      col = lit(c, line * (0.5 + 0.5 * high + 0.25 * uKickHit * exp(-pow(depth - uPhase * 1.3, 2.0) * 16.0)) * fade);
      return col;
    }
    if (p.y < y) return vec4(0.0);
  }
  vec2 sun = p - vec2(0.0, 0.3);
  float size = 0.68 + 0.02 * uBass + 0.04 * uKickHit;
  float r = length(sun), y = sun.y / size;
  if (r < size) {
    float cut = y < 0.35 ? step(0.1 + 0.45 * clamp(0.35 - y, 0.0, 1.0), fract(y * 5.0 + uBeat * 0.125)) : 1.0;
    return lit(mix(mix(uColA, uColC, clamp(y * 0.9 + 0.5, 0.0, 1.0)), vec3(1.0), 0.3 * clamp(y, 0.0, 1.0)), cut * (0.7 + 0.3 * clamp(y + 0.5, 0.0, 1.0)));
  }
  col = lit(uColA, 0.34 * exp(-(r - size) * 5.0));
  vec2 cell = floor(p * 13.0);
  float pick = hash2(cell + 9.0);
  float star = step(0.955, pick) * smoothstep(0.32, 0.05, length(fract(p * 13.0) - 0.5)) * (0.4 + 0.6 * sin(uTime * 2.0 + pick * 700.0) * 0.5 + 0.3);
  return over(col, lit(mix(uColB, vec3(1.0), 0.6), star * 0.7));
}
` };

/** A glossy knot that turns into the famous turning donut and back; the drop breaks it in pieces and they come home. */
const KNOT: AsciiSceneDef = {
  id: "knot", trail: 0.45,
  suits: { groove: 2, drop: 2, idle: 1 },
  glsl: /* glsl */ `
const float PIECES = 14.0;
float gRound, gApart, gFat;
/** The distance to the knot (y: how far round it we are, 0..1). */
vec2 knot(vec3 q) {
  float a = atan(q.z, q.x);
  float slot = floor((a / TAU + 0.5) * PIECES);
  float mid = ((slot + 0.5) / PIECES - 0.5) * TAU;
  float border = 1e3;
  if (gApart > 0.001) {
    // Its piece has flown out from the middle, up or down, and tumbled a little.
    float h = hash1(slot + 2.0);
    vec3 out3 = vec3(cos(mid), 0.0, sin(mid));
    float width = length(q.xz) * sin(min(PI / PIECES, 1.5));
    border = width - abs(dot(q, vec3(-sin(mid), 0.0, cos(mid)))) + 0.04;
    q -= out3 * gApart * (0.5 + 0.9 * h) + vec3(0.0, gApart * (hash1(slot + 7.0) - 0.5) * 1.6, 0.0);
    a = atan(q.z, q.x);
  }
  float r = length(q.xz);
  vec2 c = vec2(r - 1.0, q.y);
  c = turn(a * 1.5) * c;
  float along = a / TAU + (c.x > 0.0 ? 0.5 : 0.0);
  c.x = abs(c.x) - 0.42 * gRound;
  float d = (length(c) - gFat) * mix(0.9, 0.62, gRound);
  if (gApart > 0.001) {
    float da = abs(mod(a - mid + PI, TAU) - PI) * r;
    d = max(d, da - (PI / PIECES) * r * (1.0 - 0.35 * min(gApart * 2.0, 1.0)));
    d = min(d, max(border, 0.04));
  }
  return vec2(d, along);
}
/** One turning body, on the screen at p, as light and ink; no ink where it isn't. */
vec4 body(vec2 p, float spin) {
  // It mostly shows its face, leaning from side to side, and goes right over once in a while.
  float flip = smoothstep(0.0, 1.0, clamp((mod(uBeat, 32.0) - 24.0) / 8.0, 0.0, 1.0)) * TAU;
  float ax = PI * 0.5 + 0.62 * sin(uBeat * TAU / 16.0 + spin) + flip * (spin == 0.0 ? 1.0 : -1.0), az = (spin < 0.0 ? -1.0 : 1.0) * uBeat * TAU / 24.0 + spin;
  mat2 X = turn(ax), Y = turn(az);
  vec3 ro = vec3(0.0, 0.0, 5.3 + 1.7 * uDrop * uDrop), rd = normalize(vec3(p, -3.3));
  ro.yz = X * ro.yz; rd.yz = X * rd.yz; ro.xz = Y * ro.xz; rd.xz = Y * rd.xz;
  float bound = 1.75 + 1.6 * gApart;
  float b = dot(ro, rd), h = b * b - dot(ro, ro) + bound * bound;
  if (h < 0.0) return vec4(0.0);
  float t = -b - sqrt(h), far = -b + sqrt(h);
  bool hit = false;
  vec2 d = vec2(0.0);
  for (int i = 0; i < 48; i++) {
    d = knot(ro + rd * t);
    if (d.x < 0.004) { hit = true; break; }
    t += d.x;
    if (t > far) break;
  }
  if (!hit) return vec4(0.0);
  vec3 key = normalize(vec3(-0.6, 0.75, 0.6)), fill = normalize(vec3(0.9, -0.35, 0.15));
  key.yz = X * key.yz; key.xz = Y * key.xz; fill.yz = X * fill.yz; fill.xz = Y * fill.xz;
  vec3 q = ro + rd * t;
  vec2 e = vec2(1.0, -1.0) * 0.004;
  vec3 n = e.xyy * knot(q + e.xyy).x + e.yyx * knot(q + e.yyx).x + e.yxy * knot(q + e.yxy).x + e.xxx * knot(q + e.xxx).x;
  n /= max(length(n), 1e-6);
  float dif = max(dot(n, key), 0.0), back = max(dot(n, fill), 0.0);
  float gloss = pow(max(dot(reflect(rd, n), key), 0.0), 22.0);
  float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
  vec3 tint = pal(d.y + uBeat / 32.0 + spin * 0.1);
  float light = 0.06 + 0.7 * dif * dif + 0.42 * dif;
  float edge = 0.35 * back * back + 0.4 * rim;
  return vec4(tint * light + mix(uColB, vec3(1.0), 0.2) * edge + gloss * 1.1, clamp(light + edge + gloss, 0.04, 1.0));
}
vec4 scene(vec2 p) {
  // Mostly the knot; for a few bars in every sixteen, the donut.
  float round1 = smoothstep(-0.75, -0.35, cos(uBeat * TAU / 64.0));
  float swell = 1.0 + 0.13 * uKickHit + 0.05 * uBass;
  gApart = 0.72 * uDrop * uDrop + 0.05 * uBuild * (1.0 + sin(uTime * 50.0)) * 0.5;
  float r = length(p);
  // Rings go out behind it on the kick.
  float ring = exp(-pow((r - 0.9 - uPhase * 2.4) * 22.0, 2.0)) * (0.35 * uKick + 0.65 * uKickHit + 0.3 * uBass * (1.0 - uPhase));
  vec4 col = lit(uColB, ring);
  // What was holding it together, let go: a star in the middle, throwing rays.
  float ray = pow(0.5 + 0.5 * sin(atan(p.y, p.x + 1e-5) * 9.0 + uBeat * 0.8), 6.0);
  float star = uDrop * uDrop * (exp(-r * r * 14.0) * 1.6 + ray * exp(-r * 1.1) * (0.45 + 0.55 * uKickHit));
  col = over(col, lit(mix(uColC, vec3(1.0), clamp(1.1 - r * 1.6, 0.0, 0.9)), min(star, 1.0)));
  gRound = round1;
  gFat = mix(0.42, 0.225, gRound) * swell;
  vec4 it = body(p, 0.0);
  if (it.a > 0.0) return it;
  // On either side a small one, turning the other way: donuts beside the knot, knots beside the donut.
  float room = uAspect - 1.05, side = p.x < 0.0 ? -1.0 : 1.0;
  float size = min(room * 0.4, 0.62);
  vec2 at = vec2(side * (1.05 + room * 0.52 + 0.2 * uDrop * uDrop), 0.16 * side * sin(uBeat * TAU / 16.0));
  if (size < 0.15 || length(p - at) > size * 1.6) return col;
  gRound = 1.0 - round1;
  gFat = mix(0.42, 0.225, gRound) * swell;
  it = body((p - at) / size, side * 1.3);
  return it.a > 0.0 ? it * 0.85 : col;
}
` };

/** Flames up the whole wall, higher with the song's energy, leaping on the kick, throwing sparks. */
const FIRE: AsciiSceneDef = {
  id: "fire", trail: 0.7,
  suits: { drop: 3, build: 2 },
  glsl: /* glsl */ `
vec4 scene(vec2 p) {
  float y = p.y * 0.5 + 0.5, t = uTime;
  float tall = 0.38 + 0.3 * uEnergy + 0.1 * uBass + 0.2 * uBuild + 0.2 * uDrop;
  vec3 ember = mix(vec3(1.0, 0.07, 0.02), uColA, 0.28), flame = mix(vec3(1.0, 0.32, 0.02), uColA, 0.1), core = mix(vec3(1.0, 0.72, 0.16), uColC, 0.14);
  vec4 col = vec4(0.0);
  // Three rows of tongues, the back one tallest and reddest; the front one is the white-hot one.
  for (int row = 0; row < 3; row++) {
    float k = float(row);
    float reach = tall * (1.12 - 0.27 * k);
    float x = p.x * (1.5 + 0.45 * k) + k * 3.7 + 40.0;
    x += (noise2(vec2(x * 0.7, y * 2.4 - t * 2.1 + k * 5.0)) - 0.5) * (0.25 + 1.9 * y);
    float f = 1.0 - y / 0.1;
    for (int j = -1; j <= 1; j++) {
      float id = floor(x) + float(j);
      float h = hash1(id + k * 17.0);
      float high = reach * (0.35 + 1.0 * noise2(vec2(id * 7.3 + k, t * 1.5))) + 0.28 * uKickHit * hash1(id + k * 9.0 + floor(uBeat)) + 0.14 * spectrum(h);
      float v = y / max(high, 0.05);
      if (v >= 1.0) continue;
      float wide = 0.85 * pow(1.0 - v, 0.75) * (0.6 + 0.7 * noise2(vec2(id * 3.1, y * 5.0 - t * 3.6)));
      f = max(f, 1.0 - abs(x - id - 0.5 - (h - 0.5) * 0.5) / max(wide, 0.02));
    }
    // Each row stands clear of the one behind it.
    col *= 1.0 - 0.75 * smoothstep(-0.3, 0.0, f);
    if (f > 0.0) {
      float lick = noise2(vec2(x * 2.2, y * 3.0 - t * 3.2 + k));
      float heat = f * 0.8 + 0.35 * (1.0 - y / reach) + (lick - 0.5) * 1.1 + 0.16 * k - 0.16;
      vec3 c = mix(ember, flame, smoothstep(0.1, 0.5, heat));
      c = mix(c, core, smoothstep(0.45, 0.85, heat));
      c = mix(c, vec3(1.0, 0.97, 0.85), smoothstep(0.95, 1.3, heat));
      col = over(col, vec4(c, 1.0) * clamp(0.16 + 0.95 * heat, 0.1, 1.0));
    }
  }
  for (int i = 0; i < 2; i++) {
    float k = float(i);
    vec2 s = vec2(p.x * (5.0 + 2.0 * k) + 0.9 * sin(y * 5.0 + t * 1.3 + k * 2.0), y * (3.0 + k) - t * (1.6 + 0.7 * k));
    vec2 cell = floor(s);
    float pick = hash2(cell + k * 31.0);
    vec2 off = (fract(s) - 0.25 - 0.5 * vec2(hash2(cell + 3.0), hash2(cell + 8.0))) / vec2(5.0 + 2.0 * k, 6.0 + 2.0 * k);
    float spark = step(0.8 - 0.15 * uKickHit, pick) * smoothstep(0.022, 0.008, length(off)) * smoothstep(1.15, 0.5, y);
    col = over(col, lit(core, spark));
  }
  return col;
}
` };

export const WORLD_SCENES: readonly AsciiSceneDef[] = [BLACKHOLE, VINYL, TUNNEL, CITY, WAVES, KNOT, FIRE];
