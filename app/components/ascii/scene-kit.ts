/**
 * What every ASCII scene is written against. A scene is one GLSL function,
 *
 *   vec4 scene(vec2 p)
 *
 * p.y runs -1 (bottom) to 1 (top), p.x from -uAspect to uAspect, (0, 0) the
 * middle. It returns light: rgb the colour (linear, about 0..1, black for
 * nothing) and a the ink, 0..1: how full the character there should be. The
 * show runs it at two samples across and four up each character cell, picks
 * each cell's character by shape, and adds the trails, the shockwave and the
 * glitches on top, so a scene only draws its subject.
 *
 * What reads well typed out: big silhouettes, black around them, strong light
 * from one side, thin bright edges, slow turning plus sharp hits on the beat.
 * What doesn't: noise everywhere, mid-grey backgrounds, small detail.
 */
export type AsciiSection = "idle" | "intro" | "groove" | "breakdown" | "build" | "drop";

export interface AsciiSceneDef {
  id: string;
  glsl: string;
  /** How well it suits each part of a song, 0 (never) to 3; a part left out counts 0. */
  suits: Partial<Record<AsciiSection, number>>;
  /** How long light hangs on the tube, 0..0.96 per 60th of a second (0: none). */
  trail?: number;
  /** The trails drift outwards from the middle (above 0) or inwards, a little each frame; about 0.01. */
  trailZoom?: number;
  /** Solid parts are typed with the song's title (or the club's name) over and over, rather than @s. */
  words?: boolean;
  /** Needs the song's cover (skipped without one). */
  cover?: boolean;
  /** Needs its album's art sheet (skipped without one). */
  album?: boolean;
  /** Another way to show the album's picture: it comes on by itself, and is not on the light desk. */
  variation?: boolean;
  /** Drawn for one album: only while that one's art sheet (its `own`) is on. */
  own?: string;
  /** A scene of lines: a cell whose picture runs one way at least this surely (0..1) is typed as a stroke, | / \\ - or _. */
  strokes?: number;
  /** How much of the picture itself shows behind the letters, 0..1 (a breath of it when left out). */
  under?: number;
  /** Needs a song's title (skipped without one). */
  title?: boolean;
}

/** Declared before each scene: the music, the colours and a few tools. */
export const SCENE_KIT = /* glsl */ `
#define PI 3.14159265
#define TAU 6.2831853
varying vec2 vUv;
uniform float uAspect;
/** Seconds; seconds since this scene came on; a random number for this showing, 0..1. */
uniform float uTime, uSceneTime, uSeed;
/** Beats, continuous (a slow clock with no music): floor() the beat, fract() how far through it. uBar: fract through the bar. */
uniform float uBeat, uPhase, uBar;
/** The parts' levels 0..1, smoothed. */
uniform float uKick, uSnare, uBass, uVocals, uMelody, uLevel, uEnergy;
/** 1 on a hit, falling away in a fraction of a second. */
uniform float uKickHit, uSnareHit;
/** 0..1 through a build; 1 at a drop, falling to 0 over four seconds; 1 with music playing, 0 idle (eased). */
uniform float uBuild, uDrop, uLive;
/** How far we have flown since this scene came on: about 1.4 a beat, faster through a build and on a drop, never back. */
uniform float uRide;
/** The show's three colours: the bass's, the chords', the voice's (linear, saturated). */
uniform vec3 uColA, uColB, uColC;
/** The music's spectrum, low to high (x 0..1, .r), and the waveform (x 0..1, .g as 0..1 round 0.5). */
uniform sampler2D uSound;
/** The song's title and artist as big letters (.r), as wide as uTitleAspect times its height. */
uniform sampler2D uTitle;
uniform float uTitleAspect;
/** The song's cover, square (sRGB decoded), and 1 when there is one. */
uniform sampler2D uCover;
uniform float uHasCover;
/** The album's art sheet, 1 when there is one, where to look on the cover (-1..1) and how it moves (ART_MOVES). */
uniform sampler2D uArt;
uniform float uHasArt;
uniform vec2 uArtFocus;
uniform int uArtMove;
/** The part of the cover that keeps time: its middle, reach and turn (a reach of 0: none), and what it turns about. */
uniform vec4 uArtNod;
uniform vec2 uArtPivot;
/** How soft to read it (a mip level) for the characters there are. */
uniform float uArtSoft;
/** How much of it is picture, 0..1: less than all when it has a plain border. */
uniform float uArtTrim;
/** Characters across and down. */
uniform vec2 uCells;

float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}
float fbm2(vec2 p) {
  float sum = 0.0, amp = 0.5;
  for (int i = 0; i < 4; i++) { sum += amp * noise2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; amp *= 0.5; }
  return sum;
}
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float sdSphere(vec3 p, float r) { return length(p) - r; }
float sdEllipsoid(vec3 p, vec3 r) { float k0 = length(p / r), k1 = length(p / (r * r)); return k0 * (k0 - 1.0) / k1; }
float sdBox(vec3 p, vec3 b) { vec3 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0); }
float sdRoundBox(vec3 p, vec3 b, float r) { return sdBox(p, b - r) - r; }
float sdTorus(vec3 p, vec2 t) { return length(vec2(length(p.xz) - t.x, p.y)) - t.y; }
float sdCapsule(vec3 p, vec3 a, vec3 b, float r) { vec3 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - r; }
/** A limb: a capsule from radius r1 at a to r2 at b. */
float sdLimb(vec3 p, vec3 a, vec3 b, float r1, float r2) { vec3 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h) - mix(r1, r2, h); }
float sdCylinder(vec3 p, float h, float r) { vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h); return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)); }
/** The show's colours round a loop, x 0..1. */
vec3 pal(float x) { x = fract(x) * 3.0; return x < 1.0 ? mix(uColA, uColB, x) : x < 2.0 ? mix(uColB, uColC, x - 1.0) : mix(uColC, uColA, x - 2.0); }
float spectrum(float x) { return texture2D(uSound, vec2(clamp(x, 0.0, 1.0), 0.5)).r; }
float wave(float x) { return texture2D(uSound, vec2(clamp(x, 0.0, 1.0), 0.5)).g * 2.0 - 1.0; }
/** A colour at a brightness, the ink to match. */
vec4 lit(vec3 colour, float light) { light = max(light, 0.0); return vec4(colour * light, clamp(light, 0.0, 1.0)); }
/** b over a, by b's ink. */
vec4 over(vec4 a, vec4 b) { return vec4(mix(a.rgb, b.rgb, b.a), max(a.a * (1.0 - b.a), b.a)); }
`;

/** Wraps a scene: the punch on the kick, and the light still hanging from the frame before. */
export const sceneShader = (glsl: string) => /* glsl */ `${SCENE_KIT}
uniform sampler2D uPrev;
uniform float uTrail, uTrailZoom, uPunch;
${glsl}
void main() {
  vec2 p = (vUv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  vec4 now = scene(p * (1.0 - uPunch));
  now = clamp(now, 0.0, 4.0);
  vec4 past = texture2D(uPrev, (vUv - 0.5) * (1.0 - uTrailZoom) + 0.5) * uTrail - 0.006;
  gl_FragColor = max(now, max(past, 0.0));
}
`;
