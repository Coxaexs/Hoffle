/**
 * The ASCII show: pictures made of typed characters, dancing to the music.
 *
 * Three small passes a frame, all on the graphics card:
 *  1. a scene (scenes/*.ts) is drawn into a little picture, two samples across
 *     and four up each character cell, over the light still hanging from the
 *     last frame;
 *  2. each cell takes the character whose shape is most like its eight
 *     samples (glyphs.ts), so edges come out as / \ _ | and not as mush; the
 *     drop's shockwave, the glitches and the change of scene happen here, cell
 *     by cell, and typed lines (the title, the tempo) go on top;
 *  3. whoever shows it types the cells onto their surface at full sharpness
 *     (ASCII_DISPLAY): the club's LED wall, the living room's TV, a full window.
 *
 * What is on is worked out from the song (director.ts), so everyone sees the
 * same; a scene is compiled in the background before it comes on.
 */
import * as THREE from "three";
import { castScene, has, type DirectorScene } from "./director";
import { Glyphs } from "./glyphs";
import { ART_MOVES, type AlbumLook } from "@/app/lib/album-art";
import { sceneShader, type AsciiSceneDef, type AsciiSection } from "./scene-kit";
import { ASCII_SCENE_DEFS } from "./scenes";

/** The music and the moment, as the show needs them. */
export interface AsciiFrame {
  /** Seconds, any clock that only goes forward. */
  t: number;
  dt: number;
  live: boolean;
  section: AsciiSection;
  /** Beats, continuous; with no music, a slow clock. */
  beat: number;
  kick: number;
  snare: number;
  bass: number;
  vocals: number;
  melody: number;
  level: number;
  energy: number;
  kickHit: number;
  snareHit: number;
  build: number;
  /** Seconds since the last drop. */
  sinceDrop: number;
  /** Levels 0..1, low to high (any length), and the waveform -1..1 when there is one. */
  spectrum: Float32Array | null;
  wave: Float32Array | null;
  title: string | null;
  artist: string | null;
  /** Less motion: no shockwave, no glitches, no punch. */
  calm: boolean;
}

/** A line typed over the picture. */
export interface TypedLine {
  text: string;
  /** From the top. */
  row: number;
  /** From the left, or the right edge back with align "right", or the middle with "center". */
  col: number;
  align?: "left" | "right" | "center";
  /** White, or one of the show's three colours. */
  tone?: 0 | 1 | 2 | 3;
  /** 0..1. */
  light?: number;
}

export interface AsciiShowOptions {
  cols: number;
  rows: number;
  /** Width over height of the surface. */
  aspect: number;
  /** Samples per sample side: 2 is smoother, 4 times the work. */
  detail?: 1 | 2;
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const PICK = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uScene, uHeld, uShapes, uOverlay, uWords;
uniform vec2 uGrid;
uniform vec3 uColA, uColB, uColC;
uniform float uAspect, uTime, uShockAt, uShock, uGlitch, uScramble, uReveal, uWordCount, uSeed, uStrokes, uTones;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec4 light(sampler2D from, vec2 cell, float part) {
  vec2 at = vec2(mod(part, 2.0) * 0.5 + 0.25, floor(part * 0.5) * 0.25 + 0.125);
  return texture2D(from, (cell + at) / uGrid);
}
void main() {
  vec2 cell = floor(vUv * uGrid);
  vec4 typed = texelFetch(uOverlay, ivec2(cell), 0);
  if (typed.a > 0.5) {
    int tone = int(typed.g * 255.0 + 0.5);
    vec3 ink = tone == 1 ? uColA : tone == 2 ? uColB : tone == 3 ? uColC : vec3(1.0);
    gl_FragColor = vec4((ink * 0.85 + 0.15) * typed.b * 1.3, typed.r * 255.0 + 0.25);   // the quarter tells ASCII_DISPLAY to keep the glow off
    return;
  }
  // The change of scene: each cell lets go of the old picture in its own time, a wave going out from the middle.
  vec2 mid = ((cell + 0.5) / uGrid - 0.5) * vec2(uAspect, 1.0);
  float r = length(mid);
  float turnAt = 0.75 * r / length(vec2(uAspect, 1.0) * 0.5) + 0.25 * hash(cell + uSeed);
  float front = uReveal * 1.25 - turnAt;
  bool old = front < 0.0;
  // The drop's shockwave: a ring that pushes the picture out as it passes.
  float ring = exp(-pow((r - uShockAt) * 7.0, 2.0)) * uShock;
  vec2 from = cell - normalize(mid + 1e-4) * ring * vec2(9.0, 4.5);
  // A glitch: bands of rows slip sideways.
  float tick = floor(uTime * 14.0);
  float band = floor(cell.y / 2.0);
  float slip = step(1.0 - 0.45 * uGlitch, hash(vec2(band, tick))) * (hash(vec2(band, tick + 7.0)) - 0.5);
  from.x += floor(slip * uGlitch * uGrid.x * 0.3);

  float v[8];
  float most = 0.0, least = 1.0, sum = 0.0;
  vec3 colour = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec4 s = old ? light(uHeld, from, float(i)) : light(uScene, from, float(i));
    v[i] = clamp(s.a, 0.0, 1.0);
    most = max(most, v[i]);
    least = min(least, v[i]);
    sum += s.a;
    colour += s.rgb;
  }
  colour /= max(sum, 1e-3);
  // Colours part for a moment on a glitch.
  if (uGlitch > 0.02) {
    vec4 left = old ? light(uHeld, from - vec2(2.0, 0.0), 3.0) : light(uScene, from - vec2(2.0, 0.0), 3.0);
    colour = mix(colour, uColC, clamp(left.a - most, 0.0, 1.0) * uGlitch);
    most = max(most, left.a * uGlitch * 0.8);
  }
  if (most < 0.035) { gl_FragColor = vec4(0.0); return; }
  // Sharpen each cell against its own brightest part: the shape matters more than the shade.
  float grey = sum / 8.0;
  for (int i = 0; i < 8; i++) v[i] = pow(v[i] / most, 1.7) * pow(most, 0.75);
  float best = 1e9;
  int glyph = 0;
  for (int g = 0; g < 95; g++) {
    vec4 lo = texelFetch(uShapes, ivec2(g * 2, 0), 0) - vec4(v[0], v[1], v[2], v[3]);
    vec4 hi = texelFetch(uShapes, ivec2(g * 2 + 1, 0), 0) - vec4(v[4], v[5], v[6], v[7]);
    float off = dot(lo, lo) + dot(hi, hi);
    if (off < best) { best = off; glyph = g; }
  }
  // An even patch has no shape to match: it takes its shade from the old typists' ramp, a little uneven, so it
  // reads as a tone and not as rows of one letter.
  if (most - least < 0.2 * most + 0.06) {
    const int RAMP[13] = int[13](14, 14, 12, 26, 13, 27, 29, 11, 10, 79, 88, 3, 32);
    glyph = RAMP[int(clamp(grey * 12.5 + (hash(cell * 0.7) - 0.5) * 1.6, 0.0, 12.0))];
  }
  // A lit cell never goes empty: the least there is, a dot.
  if (glyph == 0 && most > 0.09) glyph = v[0] + v[1] + v[2] + v[3] > v[4] + v[5] + v[6] + v[7] ? 14 : 7;
  // Solid light spells the song's name.
  if (uWordCount > 0.5 && least > 0.42 && most - least < 0.35) {
    float at = mod(cell.x + (uGrid.y - cell.y) * 5.0, uWordCount);
    glyph = int(texelFetch(uWords, ivec2(int(at), 0), 0).r * 255.0 + 0.5);
  }
  // A picture's letters are as bright as it is there on the whole, so faces keep their shadows; a drawing's as its line.
  float shine = mix(0.3 + 0.85 * most, 0.1 + 1.2 * grey, uTones);
  // Letters tumbling: where the scenes meet, and a sprinkle of them on a glitch.
  float seam = 1.0 - smoothstep(0.0, 0.13, abs(front - 0.05));
  if (uReveal < 1.0 && seam > 0.25 || hash(cell + tick * 1.7) < uScramble * 0.25) {
    glyph = 1 + int(hash(cell * 1.3 + floor(uTime * 24.0)) * 93.0);
    colour = mix(colour, vec3(1.0), 0.45 * seam);
    shine = max(shine, seam * 0.9);
  }
  // Lines are drawn as a pen would: each cell the stroke that runs its line's way, and nothing in between.
  if (uStrokes > 0.0 && !old && glyph != 0) {
    float g[24];
    for (int y = 0; y < 6; y++) for (int x = 0; x < 4; x++)
      g[y * 4 + x] = clamp(texture2D(uScene, (from + vec2(float(x) * 0.5 - 0.25, float(y) * 0.25 - 0.125)) / uGrid).a, 0.0, 1.0);
    float xx = 0.0, yy = 0.0, xy = 0.0, high = 0.0, all8 = 1e-4;
    for (int y = 1; y < 5; y++) for (int x = 1; x < 3; x++) {
      int i = y * 4 + x;
      float dx = g[i + 1] - g[i - 1], dy = g[i + 4] - g[i - 4];
      xx += dx * dx; yy += dy * dy; xy += dx * dy;
      high += g[i] * float(y - 1); all8 += g[i];
    }
    float whole = xx + yy, sure = sqrt((xx - yy) * (xx - yy) + 4.0 * xy * xy) / max(whole, 1e-4);
    if (whole > 0.02 && sure > uStrokes) {
      float lean = 0.5 * atan(2.0 * xy, xx - yy) + 1.5707963;   // the line's own way, from level, 0..pi
      lean = mod(lean, 3.14159265);
      float steep = abs(lean - 1.5707963);                       // 0 upright, pi/2 level
      if (grey < 0.26 && most > 0.5) { gl_FragColor = vec4(0.0); return; }
      glyph = steep < 0.2 ? 92 : steep < 0.98 ? (lean < 1.5707963 ? 15 : 60) : high / all8 < 1.1 ? 63 : 13;
      shine = 0.42 + 0.85 * grey;
    }
  }
  shine *= 1.0 + ring * 1.2;
  gl_FragColor = vec4(colour * shine, float(glyph));
}
`;

interface Compiled { def: AsciiSceneDef; material: THREE.ShaderMaterial; state: "new" | "compiling" | "ready" | "broken" }

/** How long the change of scene takes, seconds; on a drop, the length of a flash. */
const REVEAL_S = 0.9;
const REVEAL_DROP_S = 0.3;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

export class AsciiShow {
  readonly glyphs = new Glyphs();
  /** For a ShaderMaterial that includes ASCII_DISPLAY. */
  readonly uniforms: Record<string, THREE.IUniform>;
  /** The scene that is on, by id (null before the first). */
  playing: string | null = null;
  /** Whether what is on is an album's own picture, which needs small letters more than readable ones. */
  get picture(): boolean {
    const def = this.playing ? this.scenes.get(this.playing)?.def : null;
    return Boolean(def?.album || def?.own);
  }

  /** Characters across and down. */
  cols: number;
  rows: number;
  private targets: THREE.WebGLRenderTarget[] = [];
  private now = 0;
  private held = 2;
  private readonly cells: THREE.WebGLRenderTarget;
  private overlayData: Uint8Array;
  private overlay: THREE.DataTexture;
  private overlayKey = "";
  private readonly wordData = new Uint8Array(64 * 4);
  private readonly wordTexture: THREE.DataTexture;
  private wordKey = "";
  private wordCount = 0;
  private readonly soundData = new Uint8Array(256 * 4);
  private readonly sound: THREE.DataTexture;
  private readonly titleCanvas = document.createElement("canvas");
  private readonly titleTexture: THREE.CanvasTexture;
  private titleKey: string | null = null;
  private coverTexture: THREE.Texture | null = null;
  private artTexture: THREE.Texture | null = null;
  /** The scene drawn for that album alone, by id; "" with none. */
  private artOwn = "";
  private readonly blank: THREE.DataTexture;
  private readonly shared: Record<string, THREE.IUniform>;
  private readonly pick: THREE.ShaderMaterial;
  private readonly scenes = new Map<string, Compiled>();
  private readonly quad: THREE.Mesh;
  private readonly stage = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private choice: string = "auto";
  private started = -1e9;
  private reveal = REVEAL_S;
  private glitch = 0;
  private lastSinceDrop = Infinity;
  private live = 0;
  private lastSnare = 0;
  private lastT = 0;
  private lastBeat = 0;
  private disposed = false;
  private detail: 1 | 2;

  constructor(options: AsciiShowOptions) {
    const { cols, rows, aspect } = options;
    this.cols = cols;
    this.rows = rows;
    this.detail = options.detail ?? 2;
    for (let i = 0; i < 3; i++) this.targets.push(this.target());
    this.cells = new THREE.WebGLRenderTarget(cols, rows, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    const data = (array: Uint8Array, width: number, height: number, filter: THREE.MagnificationTextureFilter) => {
      const texture = new THREE.DataTexture(array as Uint8Array<ArrayBuffer>, width, height, THREE.RGBAFormat);
      texture.minFilter = texture.magFilter = filter;
      texture.needsUpdate = true;
      return texture;
    };
    this.overlayData = new Uint8Array(cols * rows * 4);
    this.overlay = data(this.overlayData, cols, rows, THREE.NearestFilter);
    this.wordTexture = data(this.wordData, 64, 1, THREE.NearestFilter);
    this.sound = data(this.soundData, 256, 1, THREE.LinearFilter);
    this.blank = data(new Uint8Array(4), 1, 1, THREE.NearestFilter);
    this.titleCanvas.width = 1024;
    this.titleCanvas.height = 256;
    this.titleTexture = new THREE.CanvasTexture(this.titleCanvas);
    this.titleTexture.colorSpace = THREE.NoColorSpace;
    this.shared = {
      uAspect: { value: aspect }, uTime: { value: 0 }, uSceneTime: { value: 0 }, uSeed: { value: 0 },
      uBeat: { value: 0 }, uPhase: { value: 0 }, uBar: { value: 0 },
      uKick: { value: 0 }, uSnare: { value: 0 }, uBass: { value: 0 }, uVocals: { value: 0 }, uMelody: { value: 0 }, uLevel: { value: 0 }, uEnergy: { value: 0 },
      uKickHit: { value: 0 }, uSnareHit: { value: 0 }, uRide: { value: 0 }, uBuild: { value: 0 }, uDrop: { value: 0 }, uLive: { value: 0 },
      uColA: { value: new THREE.Color("#ff3b6b") }, uColB: { value: new THREE.Color("#3cc8ff") }, uColC: { value: new THREE.Color("#ffe14d") },
      uSound: { value: this.sound }, uTitle: { value: this.titleTexture }, uTitleAspect: { value: 4 }, uCover: { value: this.blank }, uHasCover: { value: 0 },
      uArt: { value: this.blank }, uHasArt: { value: 0 }, uArtFocus: { value: new THREE.Vector2() }, uArtMove: { value: 0 }, uArtNod: { value: new THREE.Vector4() }, uArtPivot: { value: new THREE.Vector2() }, uArtSoft: { value: 1 }, uArtTrim: { value: 1 }, uCells: { value: new THREE.Vector2(cols, rows) },
      uPrev: { value: null }, uPunch: { value: 0 },
    };
    this.pick = new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: PICK, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      uniforms: {
        uScene: { value: null }, uHeld: { value: null }, uShapes: { value: this.glyphs.shapes }, uOverlay: { value: this.overlay }, uWords: { value: this.wordTexture },
        uGrid: { value: new THREE.Vector2(cols, rows) }, uColA: this.shared.uColA, uColB: this.shared.uColB, uColC: this.shared.uColC,
        uAspect: this.shared.uAspect, uTime: this.shared.uTime, uShockAt: { value: 0 }, uShock: { value: 0 }, uGlitch: { value: 0 }, uScramble: { value: 0 },
        uReveal: { value: 1 }, uStrokes: { value: 0 }, uTones: { value: 0 }, uWordCount: { value: 0 }, uSeed: this.shared.uSeed,
      },
    });
    this.uniforms = {
      uAsciiCells: { value: this.cells.texture }, uAsciiAtlas: { value: this.glyphs.atlas }, uAsciiScene: { value: this.targets[0].texture },
      uAsciiGrid: { value: new THREE.Vector2(cols, rows) }, uAsciiUnder: { value: 0.1 },
    };
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.pick);
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
  }

  private target() {
    return new THREE.WebGLRenderTarget(this.cols * 2 * this.detail, this.rows * 4 * this.detail, {
      type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false,
    });
  }

  /** "auto" (the song chooses), or one scene's id to keep on. */
  choose(id: string) {
    this.choice = id;
  }

  colours(a: THREE.Color, b: THREE.Color, c: THREE.Color) {
    (this.shared.uColA.value as THREE.Color).copy(a);
    (this.shared.uColB.value as THREE.Color).copy(b);
    (this.shared.uColC.value as THREE.Color).copy(c);
  }

  /** The art sheet of the album the song is on (app/lib/album-art.ts), or null. */
  album(art: AlbumLook | null) {
    const image = art?.image ?? null;
    if ((this.artTexture?.image ?? null) !== image) {
      this.artTexture?.dispose();
      this.artTexture = null;
      if (image) {
        // Half of it is numbers, not colours: read as it is.
        this.artTexture = new THREE.Texture(image as HTMLImageElement);
        this.artTexture.needsUpdate = true;
      }
      this.shared.uArt.value = this.artTexture ?? this.blank;
      this.shared.uHasArt.value = this.artTexture ? 1 : 0;
    }
    this.artOwn = art?.own ?? "";
    if (!art) return;
    // Places on the cover are counted from its middle, a plain border left out.
    const kept = 1 - 2 * (art.trim ?? 0);
    const across = (x: number) => (x * 2 - 1) / kept, down = (y: number) => (1 - y * 2) / kept;
    this.shared.uArtTrim.value = kept;
    (this.shared.uArtFocus.value as THREE.Vector2).set(across(art.focus[0]), down(art.focus[1]));
    const nod = art.nod;
    (this.shared.uArtNod.value as THREE.Vector4).set(nod ? across(nod.at[0]) : 0, nod ? down(nod.at[1]) : 0, nod ? (nod.reach * 2) / kept : 0, nod?.turn ?? 0);
    (this.shared.uArtPivot.value as THREE.Vector2).set(nod ? across(nod.about[0]) : 0, nod ? down(nod.about[1]) : 0);
    this.shared.uArtMove.value = Math.max(0, ART_MOVES.indexOf(art.move));
  }

  /** The song's cover (an image this page may read: same origin or CORS), or null. */
  cover(image: TexImageSource | null) {
    if ((this.coverTexture?.image ?? null) === image) return;
    this.coverTexture?.dispose();
    this.coverTexture = null;
    if (image) {
      this.coverTexture = new THREE.Texture(image as HTMLImageElement);
      this.coverTexture.colorSpace = THREE.SRGBColorSpace;
      this.coverTexture.needsUpdate = true;
    }
    this.shared.uCover.value = this.coverTexture ?? this.blank;
    this.shared.uHasCover.value = this.coverTexture ? 1 : 0;
  }

  /** 2 for the smooth picture, 1 for a quarter of the work. */
  setDetail(detail: 1 | 2) {
    if (detail === this.detail) return;
    this.detail = detail;
    for (const target of this.targets) target.setSize(this.cols * 2 * detail, this.rows * 4 * detail);
  }

  /** Bigger letters or smaller ones, the picture carrying on: for a surface seen from near and from far. Type the lines again after. */
  setGrid(cols: number, rows: number) {
    if (cols === this.cols && rows === this.rows) return;
    this.cols = cols;
    this.rows = rows;
    for (const target of this.targets) target.setSize(cols * 2 * this.detail, rows * 4 * this.detail);
    this.cells.setSize(cols, rows);
    this.overlay.dispose();
    this.overlayData = new Uint8Array(cols * rows * 4);
    this.overlay = new THREE.DataTexture(this.overlayData as Uint8Array<ArrayBuffer>, cols, rows, THREE.RGBAFormat);
    this.overlay.minFilter = this.overlay.magFilter = THREE.NearestFilter;
    this.overlay.needsUpdate = true;
    this.overlayKey = "";
    this.pick.uniforms.uOverlay.value = this.overlay;
    (this.pick.uniforms.uGrid.value as THREE.Vector2).set(cols, rows);
    (this.uniforms.uAsciiGrid.value as THREE.Vector2).set(cols, rows);
    // The picture held for a change of scene went with the old size.
    this.started = Math.min(this.started, this.lastT - this.reveal);
  }

  /** The lines typed over the picture, in place of the last ones. */
  type(lines: readonly TypedLine[]) {
    const key = JSON.stringify(lines);
    if (key === this.overlayKey) return;
    this.overlayKey = key;
    this.overlayData.fill(0);
    for (const line of lines) {
      let chars = [...line.text.normalize("NFC")];
      const room = this.cols - 2;
      if (chars.length > room) chars = [...chars.slice(0, room - 3), ".", ".", "."];
      const start = line.align === "right" ? this.cols - line.col - chars.length : line.align === "center" ? Math.floor((this.cols - chars.length) / 2) + line.col : line.col;
      const y = this.rows - 1 - line.row;
      if (y < 0 || y >= this.rows) continue;
      // A blank either side, so the picture doesn't run into the words.
      for (let i = -1; i <= chars.length; i++) {
        const x = start + i;
        if (x < 0 || x >= this.cols) continue;
        const at = (y * this.cols + x) * 4;
        this.overlayData[at] = i < 0 || i >= chars.length ? 0 : this.glyphs.index(chars[i]);
        this.overlayData[at + 1] = line.tone ?? 0;
        this.overlayData[at + 2] = Math.round(clamp01(line.light ?? 1) * 255);
        this.overlayData[at + 3] = 255;
      }
    }
    this.overlay.needsUpdate = true;
  }

  /** One frame. Leaves the renderer as it found it. */
  render(renderer: THREE.WebGLRenderer, frame: AsciiFrame) {
    if (this.disposed) return;
    const before = { target: renderer.getRenderTarget(), autoClear: renderer.autoClear, xr: renderer.xr.enabled };
    renderer.xr.enabled = false;
    renderer.autoClear = false;

    this.lastT = frame.t;
    this.setMusic(frame);
    this.setTitle(frame.title, frame.artist);
    this.direct(renderer, frame);

    const dropped = frame.live && frame.sinceDrop < this.lastSinceDrop && frame.sinceDrop < 0.5;
    this.lastSinceDrop = frame.sinceDrop;
    if (dropped && !frame.calm) this.glitch = 1;
    // A hard snare in a drop slips a few rows.
    if (!frame.calm && frame.section === "drop" && frame.snareHit > 0.9 && this.lastSnare <= 0.9) this.glitch = Math.max(this.glitch, 0.4);
    this.lastSnare = frame.snareHit;
    this.glitch *= Math.exp(-frame.dt * 5);
    if (this.glitch < 0.02) this.glitch = 0;

    const scene = this.playing ? this.scenes.get(this.playing) : null;
    if (scene?.state === "ready") {
      const next = [0, 1, 2].find((i) => i !== this.now && i !== this.held)!;
      const u = scene.material.uniforms;
      u.uPrev.value = this.targets[this.now].texture;
      u.uTrail.value = Math.pow(scene.def.trail ?? 0, Math.min(6, frame.dt * 60));
      u.uTrailZoom.value = (scene.def.trailZoom ?? 0) * Math.min(6, frame.dt * 60);
      this.draw(renderer, scene.material, this.targets[next]);
      this.now = next;
    }
    const p = this.pick.uniforms;
    const revealed = clamp01((frame.t - this.started) / this.reveal);
    p.uScene.value = this.targets[this.now].texture;
    p.uHeld.value = this.targets[this.held].texture;
    p.uReveal.value = revealed;
    p.uShockAt.value = frame.sinceDrop * 1.9;
    p.uShock.value = frame.calm || frame.sinceDrop > 1.2 ? 0 : Math.exp(-frame.sinceDrop * 2);
    p.uGlitch.value = this.glitch;
    // The last bars of a build shake the letters loose.
    p.uScramble.value = frame.calm ? 0 : Math.max(this.glitch * 0.6, frame.build > 0.7 ? (frame.build - 0.7) * 0.9 : 0);
    p.uStrokes.value = scene?.def.strokes ?? 0;
    p.uTones.value = scene?.def.album && !scene.def.strokes ? 1 : 0;
    p.uWordCount.value = scene?.def.words && this.rows >= 26 ? this.wordCount : 0;   // with few letters, shapes matter more
    this.draw(renderer, this.pick, this.cells);
    this.uniforms.uAsciiScene.value = this.targets[revealed < 0.5 ? this.held : this.now].texture;

    renderer.setRenderTarget(before.target);
    renderer.autoClear = before.autoClear;
    renderer.xr.enabled = before.xr;
  }

  private draw(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget) {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.stage, this.camera);
  }

  private setMusic(f: AsciiFrame) {
    const s = this.shared;
    // The art sheet is read as finely as there are characters to show it, and how much shows behind them changes with the scene.
    s.uArtSoft.value = Math.max(0, Math.min(3, Math.log2(384 / (this.rows * 4)) - 0.25));
    (s.uCells.value as THREE.Vector2).set(this.cols, this.rows);
    const under = (this.playing && this.scenes.get(this.playing)?.def.under) || 0.1;
    this.uniforms.uAsciiUnder.value += (under - this.uniforms.uAsciiUnder.value) * Math.min(1, f.dt * 5);
    this.live += ((f.live ? 1 : 0) - this.live) * Math.min(1, f.dt * 1.5);
    s.uTime.value = f.t % 3600;
    s.uSceneTime.value = f.t - this.started;
    // Kept small, so a beat's fraction stays exact in a phone's shader.
    s.uBeat.value = ((f.beat % 1024) + 1024) % 1024;
    s.uPhase.value = ((f.beat % 1) + 1) % 1;
    s.uBar.value = (((f.beat / 4) % 1) + 1) % 1;
    s.uKick.value = f.kick;
    s.uSnare.value = f.snare;
    s.uBass.value = f.bass;
    s.uVocals.value = f.vocals;
    s.uMelody.value = f.melody;
    s.uLevel.value = f.level;
    s.uEnergy.value = f.energy;
    s.uKickHit.value = f.calm ? f.kickHit * 0.3 : f.kickHit;
    s.uSnareHit.value = f.calm ? f.snareHit * 0.3 : f.snareHit;
    s.uBuild.value = f.build;
    s.uDrop.value = f.live ? clamp01(1 - f.sinceDrop / 4) : 0;
    s.uLive.value = this.live;
    const pace = Math.max(0, Math.min(0.5, f.beat - this.lastBeat));
    this.lastBeat = f.beat;
    s.uRide.value += pace * 1.4 * (f.calm ? 1 : 1 + 4 * f.build * f.build + 5 * s.uDrop.value * s.uDrop.value);
    s.uPunch.value = f.calm ? 0 : 0.035 * f.kickHit * (f.section === "drop" ? 1.6 : 1);
    for (let i = 0; i < 256; i++) {
      let level = 0;
      if (f.spectrum?.length) {
        const at = (i / 255) * (f.spectrum.length - 1);
        const k = Math.floor(at);
        level = f.spectrum[k] + ((f.spectrum[k + 1] ?? f.spectrum[k]) - f.spectrum[k]) * (at - k);
      }
      const x = i / 255;
      const wave = f.wave?.length ? f.wave[Math.floor(x * (f.wave.length - 1))]
        : Math.sin(x * 31 + f.t * 9) * (0.1 + 0.4 * f.bass) * (f.live ? 1 : 0.15) + Math.sin(x * 83 - f.t * 14) * 0.25 * f.melody;
      this.soundData[i * 4] = Math.round(clamp01(level) * 255);
      this.soundData[i * 4 + 1] = Math.round(clamp01(0.5 + wave * 0.5) * 255);
      this.soundData[i * 4 + 3] = 255;
    }
    this.sound.needsUpdate = true;
  }

  private setTitle(title: string | null, artist: string | null) {
    const key = `${title}|${artist}`;
    if (key === this.titleKey) return;
    this.titleKey = key;
    // The words solid light is typed with.
    const words = `${(title || "hoffle").toUpperCase()} `.replace(/\s+/g, "*");
    if (words !== this.wordKey) {
      this.wordKey = words;
      const chars = [...words.normalize("NFC")].slice(0, 64);
      chars.forEach((char, i) => { this.wordData[i * 4] = this.glyphs.index(char); });
      this.wordCount = chars.length;
      this.wordTexture.needsUpdate = true;
    }
    const ctx = this.titleCanvas.getContext("2d")!;
    const { width: W, height: H } = this.titleCanvas;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // As big as it goes: on one line, or two when two are bigger.
    const text = (title || "HOFFLE").toUpperCase();
    const family = `"Arial Black", "Helvetica Neue", Impact, system-ui, sans-serif`;
    const width = (line: string) => { ctx.font = `900 100px ${family}`; return ctx.measureText(line).width / 100; };
    const size = (lines: string[]) => Math.min((H * 0.92) / lines.length / 0.86, ...lines.map((line) => (W * 0.97) / width(line)));
    let lines = [text];
    const parts = text.split(/\s+/);
    for (let k = 1; k < parts.length; k++) {
      const two = [parts.slice(0, k).join(" "), parts.slice(k).join(" ")];
      if (size(two) > size(lines)) lines = two;
    }
    const px = size(lines);
    ctx.font = `900 ${px}px ${family}`;
    lines.forEach((line, i) => ctx.fillText(line, W / 2, H / 2 + (i - (lines.length - 1) / 2) * px * 0.9 + px * 0.04));
    this.titleTexture.needsUpdate = true;
  }

  private compiled(id: string): Compiled | null {
    const known = this.scenes.get(id);
    if (known) return known;
    const def = ASCII_SCENE_DEFS.find((s) => s.id === id);
    if (!def) return null;
    const material = new THREE.ShaderMaterial({
      name: `ascii-${id}`, vertexShader: VERTEX, fragmentShader: sceneShader(def.glsl), depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      uniforms: { ...this.shared, uTrail: { value: 0 }, uTrailZoom: { value: 0 } },
    });
    const scene: Compiled = { def, material, state: "new" };
    this.scenes.set(id, scene);
    return scene;
  }

  /** Has the graphics card build a scene's shader ahead of time, without holding up a frame. */
  private prepare(renderer: THREE.WebGLRenderer, scene: Compiled) {
    if (scene.state !== "new") return;
    scene.state = "compiling";
    this.quad.material = scene.material;
    // Compiled for a target like the one it will draw to, or it would be built again on its first frame.
    renderer.setRenderTarget(this.targets[0]);
    renderer.compileAsync(this.stage, this.camera).then(
      () => { scene.state = "ready"; },
      () => { scene.state = "broken"; },
    );
  }

  private direct(renderer: THREE.WebGLRenderer, frame: AsciiFrame) {
    const cue = { song: frame.title ?? "", section: frame.section, beat: frame.beat, hasCover: Boolean(this.coverTexture), hasAlbum: Boolean(this.artTexture), own: this.artOwn || undefined, hasTitle: Boolean(frame.title) };
    const pinned = this.choice !== "auto" ? ASCII_SCENE_DEFS.find((s) => s.id === this.choice) : undefined;
    const list = ASCII_SCENE_DEFS as readonly DirectorScene[];
    const wanted = pinned && has(pinned, cue) ? pinned.id : castScene(list, cue);
    if (!wanted) return;
    // The one after this, so it is ready when its time comes; and one more a frame while nothing else is being built.
    const scene = this.compiled(wanted)!;
    this.prepare(renderer, scene);
    if (![...this.scenes.values()].some((s) => s.state === "compiling")) {
      const next = ASCII_SCENE_DEFS.find((s) => !this.scenes.has(s.id) && has(s, cue));
      if (next && !pinned) this.prepare(renderer, this.compiled(next.id)!);
    }
    if (wanted === this.playing || scene.state !== "ready") return;
    const drop = frame.section === "drop" && frame.sinceDrop < 1;
    // What was on stays, still, until the new picture has grown over it.
    this.held = this.now;
    this.now = [0, 1, 2].find((i) => i !== this.held)!;
    const old = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.targets[this.now]);
    renderer.clear(true, false, false);
    renderer.setClearColor(old, alpha);
    this.started = frame.t;
    this.reveal = this.playing === null ? 1.4 : drop ? REVEAL_DROP_S : REVEAL_S;
    this.shared.uSceneTime.value = 0;
    this.shared.uRide.value = 0;
    this.shared.uSeed.value = ((frame.beat * 0.137) % 1 + 1) % 1;
    this.playing = wanted;
  }

  dispose() {
    this.disposed = true;
    for (const target of this.targets) target.dispose();
    this.cells.dispose();
    for (const { material } of this.scenes.values()) material.dispose();
    this.pick.dispose();
    this.quad.geometry.dispose();
    this.glyphs.dispose();
    this.coverTexture?.dispose();
    this.artTexture?.dispose();
    for (const texture of [this.overlay, this.wordTexture, this.sound, this.titleTexture, this.blank]) texture.dispose();
  }
}
