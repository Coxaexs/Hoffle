/**
 * The Doodle theme's venues: every room drawn like a page of the sketchbook the
 * rest of the app is, warm paper, crayon-flat colours, wobbly ink outlines.
 *
 * Loaded only while the Doodle theme is on (hooks/use-living-room's
 * useRoomDoodle), so other themes never fetch it. Three parts, none of which
 * changes how a room is built:
 * - DOODLE_LOOK, the classic room's palette (cream dotted wallpaper, honey
 *   planks, a red rug, a purple sofa), worn through setRoomLook;
 * - paintSurface, crayon and ink canvas maps instead of the scanned wood,
 *   fabric and stone (room-surfaces' "doodle" style);
 * - DoodlePost, which replaces RoomPost's film finish with one cheap pass:
 *   ink where depth folds or colours meet, a hand's wobble in the line, paper
 *   grain, and no AO or bloom. It also flattens materials to matte crayon and
 *   pulls their colours towards the theme's six as they appear.
 */
import * as THREE from "three";
import { Effect, EffectAttribute, EffectComposer, EffectPass, RenderPass, SMAAEffect, SMAAPreset, ToneMappingEffect, ToneMappingMode } from "postprocessing";
import { LOOKS, type Look } from "./living-room-scene";
import type { Surface } from "./room-surfaces";
import type { RoomQuality } from "./room-post";

const INK = "#2a2238";
const PAPER = "#fbf7ee";
/** The theme's crayons: purple, yellow, pink, red, green, blue, and the honey wood every room has. */
const CRAYONS = ["#7d5ce6", "#f2c14e", "#e88bb0", "#d9473f", "#5b8a6e", "#5b8bd9", "#c99a64"];

export const DOODLE_LOOK: Look = {
  ...LOOKS.cozy,
  floor: ["#cf9d66", "#8a5a36"], wall: ["#f4dfb6", "#e2bf86"], wallPattern: "dots",
  wainscot: "#c48a57", trim: PAPER, ceiling: "#f6ead2", beam: "#a5714a",
  rug: ["#d9473f", "#fbf7ee", "#5b8a6e"], sofa: "#7d5ce6", sofaCushion: "#9479ec",
  pillows: ["#f2c14e", "#e88bb0", "#fbf7ee", "#5b8bd9"], blanket: ["#f2c14e", "#fbf7ee"],
  wood: "#c08452", woodDark: "#8a5a36", lamp: "#fff0c4", fireLight: "#ffc896",
  hemi: ["#fff6e4", "#c9a982", 1.05], fog: PAPER, background: PAPER,
  fairy: ["#f2c14e", "#e88bb0", "#5b8bd9", "#7d5ce6"], motes: "#fff3c4", exposure: 1.15, shark: "#5b8bd9",
};

// ---------------------------------------------------------------------------------------------
// Crayon and ink maps. Grey on near-white, so the material's own colour shows through true.

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

const grey = (v: number, a = 1) => `rgba(${v | 0},${v | 0},${v | 0},${a})`;

/** A line that is never quite straight. */
function wobbly(ctx: CanvasRenderingContext2D, rand: () => number, x0: number, y0: number, x1: number, y1: number, amount = 1.5) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  const steps = 4;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    ctx.lineTo(x0 + (x1 - x0) * t + (i < steps ? (rand() - 0.5) * amount : 0), y0 + (y1 - y0) * t + (i < steps ? (rand() - 0.5) * amount : 0));
  }
  ctx.stroke();
}

/** Short crayon strokes all leaning the same way, the way a hand colours in. */
function crayonFill(ctx: CanvasRenderingContext2D, rand: () => number, size: number, strokes: number, light: number, dark: number) {
  ctx.fillStyle = grey(light);
  ctx.fillRect(0, 0, size, size);
  ctx.lineCap = "round";
  for (let i = 0; i < strokes; i++) {
    const x = rand() * size, y = rand() * size, len = 6 + rand() * 14;
    ctx.strokeStyle = grey(dark + rand() * (light - dark), 0.35 + rand() * 0.3);
    ctx.lineWidth = 1 + rand() * 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len * 0.8, y - len * 0.6);
    ctx.stroke();
  }
}

function drawSurface(kind: Surface): HTMLCanvasElement {
  const size = kind === "floor" ? 512 : 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const rand = rng(kind.length * 977 + 13);
  if (kind === "floor") {
    // Long planks: seven rows, ends staggered, inked seams, a couple of grain squiggles each.
    const rows = 7, h = size / rows;
    for (let r = 0; r < rows; r++) {
      let x = -rand() * 300;
      while (x < size) {
        const w = 210 + rand() * 220;
        ctx.fillStyle = grey(232 + rand() * 20);
        ctx.fillRect(x, r * h, w, h);
        ctx.strokeStyle = grey(175, 0.7);
        ctx.lineWidth = 1.4;
        for (let g = 0; g < 2; g++) {
          const y = r * h + 12 + rand() * (h - 24);
          ctx.beginPath();
          ctx.moveTo(x + 10 + rand() * 20, y);
          ctx.bezierCurveTo(x + w * 0.35, y + (rand() - 0.5) * 8, x + w * 0.6, y + (rand() - 0.5) * 8, x + w - 10 - rand() * 20, y + (rand() - 0.5) * 4);
          ctx.stroke();
        }
        ctx.strokeStyle = grey(95);
        ctx.lineWidth = 2.4;
        wobbly(ctx, rand, x, r * h, x + (rand() - 0.5) * 2, r * h + h, 1.2);
        x += w;
      }
      ctx.strokeStyle = grey(95);
      ctx.lineWidth = 2.6;
      wobbly(ctx, rand, 0, r * h, size, r * h, 2);
    }
  } else if (kind === "wood" || kind === "bark") {
    // Grain drawn in a few long wavy strokes (bark: up and down, closer together).
    ctx.fillStyle = grey(244);
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = grey(190, 0.8);
    ctx.lineWidth = kind === "bark" ? 3 : 1.6;
    const lines = kind === "bark" ? 9 : 5;
    for (let i = 0; i < lines; i++) {
      const at = (i + 0.3 + rand() * 0.4) * (size / lines);
      ctx.beginPath();
      for (let s = 0; s <= 8; s++) {
        const along = (s / 8) * size;
        const off = Math.sin(s * 1.3 + i) * 4 + (rand() - 0.5) * 3;
        if (kind === "bark") ctx.lineTo(at + off, along);
        else ctx.lineTo(along, at + off);
      }
      ctx.stroke();
    }
    if (kind === "wood") {
      ctx.beginPath();
      ctx.ellipse(size * (0.3 + rand() * 0.4), size * (0.3 + rand() * 0.4), 9, 5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (kind === "stone") {
    // Pebbles, each outlined.
    ctx.fillStyle = grey(215);
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 42) {
      for (let x = (y / 42) % 2 ? -21 : 0; x < size; x += 42) {
        ctx.fillStyle = grey(238 + rand() * 14);
        ctx.strokeStyle = grey(150);
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(x + 21 + (rand() - 0.5) * 4, y + 21 + (rand() - 0.5) * 4, 17 + rand() * 3, 15 + rand() * 3, rand(), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  } else if (kind === "grass") {
    crayonFill(ctx, rand, size, 140, 240, 170);
    ctx.strokeStyle = grey(120, 0.7);
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 70; i++) {
      const x = rand() * size, y = rand() * size;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (rand() - 0.5) * 4, y - 6 - rand() * 6); ctx.stroke();
    }
  } else if (kind === "carpet") {
    crayonFill(ctx, rand, size, 260, 248, 200);
  } else {
    // Fabric, leather, plaster: a light crayon tooth.
    crayonFill(ctx, rand, size, 160, 250, 215);
  }
  return canvas;
}

const surfaceMaps = new Map<Surface, THREE.CanvasTexture>();
function surfaceMap(kind: Surface) {
  let texture = surfaceMaps.get(kind);
  if (!texture) {
    texture = new THREE.CanvasTexture(drawSurface(kind));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    surfaceMaps.set(kind, texture);
  }
  return texture;
}

/** How many tiles of a map per repeat the scans had: the drawn ones are coarser. */
const DENSITY: Partial<Record<Surface, number>> = { floor: 0.8, wood: 0.8, fabric: 0.7, carpet: 0.6, leather: 0.7, stone: 1, grass: 1.5, bark: 1 };

/** room-surfaces' painter while the Doodle theme is on. */
export function paintSurface(material: THREE.MeshStandardMaterial, kind: Surface, repeat: [number, number], detail: boolean) {
  if (detail && !material.map && kind !== "plaster") {
    const map = surfaceMap(kind).clone(); // shares the canvas: one upload, many repeats
    const k = DENSITY[kind] ?? 1;
    map.repeat.set(repeat[0] * k, repeat[1] * k);
    map.needsUpdate = true;
    material.map = map;
  }
  material.needsUpdate = true;
}

// ---------------------------------------------------------------------------------------------
// Materials: matte crayon in the theme's colours.

const crayonHsl = CRAYONS.map((hex) => new THREE.Color(hex).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace));
const hsl = { h: 0, s: 0, l: 0 };

/** Pulls a colour towards the nearest crayon's hue, firms up its saturation and lifts its darks off the ink. */
function crayon(colour: THREE.Color) {
  colour.getHSL(hsl, THREE.SRGBColorSpace);
  let { h, s, l } = hsl;
  if (s > 0.12) {
    let best = crayonHsl[0], gap = 1;
    for (const c of crayonHsl) {
      const d = Math.min(Math.abs(c.h - h), 1 - Math.abs(c.h - h));
      if (d < gap) { gap = d; best = c; }
    }
    let dh = best.h - h;
    if (dh > 0.5) dh -= 1;
    if (dh < -0.5) dh += 1;
    h = (h + dh * 0.5 + 1) % 1;
    // Wood and skin tones stay soft; the crayons proper can be bold.
    const warm = h > 0.03 && h < 0.14;
    s = Math.min(warm ? 0.46 : 0.62, Math.max(0.32, s));
  } else {
    // Greys go warm, like pencil on cream paper.
    h = 0.1;
    s = Math.max(s, 0.08);
  }
  l = Math.min(0.92, 0.2 + l * 0.76);
  colour.setHSL(h, s, l, THREE.SRGBColorSpace);
}

const dressed = new WeakSet<THREE.Material>();

/**
 * Light falls in two or three flat bands, as if coloured in, instead of a smooth
 * gradient. Only the direct light is banded (lamps, fire, the window); the soft
 * fill stays, so nothing goes black.
 */
function celShade(material: THREE.MeshStandardMaterial) {
  if (material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return material.needsUpdate = true;
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
{
  float doodleLum = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
  float doodleLevel = 0.1 + 0.16 * smoothstep(0.015, 0.09, doodleLum) + 0.12 * smoothstep(0.3, 0.6, doodleLum);
  reflectedLight.directDiffuse *= doodleLevel / max(doodleLum, 0.002);
  reflectedLight.directSpecular *= 0.0;
}`);
  };
  material.customProgramCacheKey = () => "doodle-cel";
  material.needsUpdate = true;
}

function dressMaterial(material: THREE.Material) {
  if (dressed.has(material)) return;
  dressed.add(material);
  const standard = material as THREE.MeshPhysicalMaterial;
  if (standard.isMeshStandardMaterial) {
    standard.normalMap = null;
    standard.roughnessMap = null;
    standard.metalnessMap = null;
    standard.bumpMap = null;
    standard.roughness = 1;
    standard.metalness = Math.min(standard.metalness, 0.05);
    standard.envMapIntensity = 0.4;
    if (standard.isMeshPhysicalMaterial) {
      standard.sheen = 0;
      standard.clearcoat = 0;
    }
    crayon(standard.color);
    celShade(standard);
    return;
  }
  const plain = material as THREE.MeshLambertMaterial;
  if ((plain.isMeshLambertMaterial || (plain as unknown as THREE.MeshPhongMaterial).isMeshPhongMaterial) && plain.color) crayon(plain.color);
}

/** Dresses every material under `root` that has not been yet (props and people arrive after the room). */
const paperLight = new THREE.Color("#fff4e2");
const litAlready = new WeakSet<THREE.Light>();

export function doodleScene(root: THREE.Object3D) {
  root.traverse((object) => {
    const light = object as THREE.PointLight;
    if (light.isLight && !litAlready.has(light)) {
      // Lamps and fires light the page in cream, not orange: the crayons keep their own colours.
      litAlready.add(light);
      if (!(light as unknown as THREE.AmbientLight).isAmbientLight && !(light as unknown as THREE.HemisphereLight).isHemisphereLight) light.color.lerp(paperLight, 0.6);
    }
    const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!material) return;
    if (Array.isArray(material)) material.forEach(dressMaterial);
    else dressMaterial(material);
  });
}

// ---------------------------------------------------------------------------------------------
// The ink pass.

const INK_FRAGMENT = /* glsl */ `
uniform vec3 ink;
uniform float thickness;
uniform float grain;

float doodleHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float doodleNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(doodleHash(i), doodleHash(i + vec2(1.0, 0.0)), f.x), mix(doodleHash(i + vec2(0.0, 1.0)), doodleHash(i + vec2(1.0, 1.0)), f.x), f.y);
}

// Roughly what the eye sees, for telling colours apart.
vec3 doodleSeen(vec2 uv) {
  vec3 c = texture2D(inputBuffer, uv).rgb;
  return sqrt(c / (1.0 + c));
}

// One over distance: flat on every plane across the screen, so only folds and silhouettes bend it.
float doodleW(vec2 uv) {
  return 1.0 / max(-getViewZ(readDepth(uv)), 0.01);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec2 p = uv * resolution;
  // The hand's wobble: lines drift a pixel or two along their length.
  vec2 wobble = vec2(doodleNoise(p * 0.018), doodleNoise(p * 0.018 + 31.7)) - 0.5;
  vec2 c = uv + wobble * 3.0 * texelSize;
  vec2 o = texelSize * thickness;
  vec2 o2 = vec2(o.x, -o.y);

  vec3 a = doodleSeen(c - o);
  vec3 b = doodleSeen(c + o);
  vec3 d = doodleSeen(c - o2);
  vec3 e = doodleSeen(c + o2);
  float colourEdge = length(a - b) + length(d - e);

  float w0 = doodleW(c);
  float fold = abs(doodleW(c - o) + doodleW(c + o) - 2.0 * w0) + abs(doodleW(c - o2) + doodleW(c + o2) - 2.0 * w0);
  float depthEdge = fold / w0;

  float edge = max(smoothstep(0.18, 0.32, colourEdge), smoothstep(0.012, 0.04, depthEdge));
  // Pencil pressure comes and goes.
  edge *= 0.72 + 0.28 * doodleNoise(p * 0.045 + 7.0);

  vec3 colour = inputColor.rgb;
  // Crayon on paper is never as loud as light on a screen.
  colour = mix(vec3(dot(colour, vec3(0.299, 0.587, 0.114))), colour, 0.86);
  // Paper: fine tooth plus long soft fibres.
  float tooth = doodleHash(floor(p)) - 0.5;
  float fibre = doodleNoise(p * vec2(0.06, 0.012)) - 0.5;
  colour *= 1.0 + grain * (tooth * 0.7 + fibre * 0.6);
  outputColor = vec4(mix(colour, ink, clamp(edge, 0.0, 1.0)), inputColor.a);
}
`;

class InkEffect extends Effect {
  constructor() {
    super("DoodleInk", INK_FRAGMENT, {
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, THREE.Uniform>([
        ["ink", new THREE.Uniform(new THREE.Color(INK))],
        ["thickness", new THREE.Uniform(1.2)],
        ["grain", new THREE.Uniform(0.09)],
      ]),
    });
  }

  set thickness(px: number) {
    this.uniforms.get("thickness")!.value = px;
  }
}

/**
 * In place of RoomPost while the Doodle theme is on: same shape (setQuality,
 * setSize, render, dispose). Lines are thicker on high-density screens so they
 * read the same on a phone.
 */
export class DoodlePost {
  private composer: EffectComposer;
  private inkPass: EffectPass;
  private smooth: EffectPass;
  private ink: InkEffect;
  private tier: RoomQuality = "high";
  private dressedAt = 0;
  private directToneMapping: THREE.ToneMapping;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.directToneMapping = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    this.composer.addPass(new RenderPass(scene, camera));
    this.ink = new InkEffect();
    this.inkPass = new EffectPass(camera, new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }), this.ink);
    this.composer.addPass(this.inkPass);
    this.smooth = new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.MEDIUM }));
    this.composer.addPass(this.smooth);
    this.setQuality("high");
  }

  get quality() { return this.tier; }

  setQuality(tier: RoomQuality) {
    this.tier = tier;
    // Smoothing the ink is a luxury; on the cheapest tier the line is drawn straight to the screen.
    this.smooth.enabled = tier !== "low";
    this.inkPass.renderToScreen = tier === "low";
    this.smooth.renderToScreen = tier !== "low";
    this.ink.thickness = Math.max(1, this.renderer.getPixelRatio() * 1.3);
  }

  setSize(width: number, height: number) {
    this.composer.setSize(width, height, false);
    this.ink.thickness = Math.max(1, this.renderer.getPixelRatio() * 1.3);
  }

  render(scene: THREE.Scene, _camera: THREE.Camera, dt: number) {
    const now = performance.now();
    if (now - this.dressedAt > 2000) { this.dressedAt = now; doodleScene(scene); }
    this.composer.render(dt);
  }

  dispose() {
    this.renderer.toneMapping = this.directToneMapping;
    this.composer.dispose();
  }
}
