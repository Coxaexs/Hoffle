/**
 * The letters the ASCII show is typed with: an atlas of every printable ASCII
 * character (and, as titles need them, any other character), and the shape of
 * each one, so a cell can be given the character that looks most like the
 * picture under it: a slash on a slope, an underscore at the foot of a cell, an
 * @ where it is solid. Shapes are measured from the font this browser drew.
 */
import * as THREE from "three";

/** Printable ASCII, space first: what pictures are made of. */
export const ASCII_COUNT = 95;
const FIRST = 32;
const ATLAS_COLS = 16;
const ATLAS_ROWS = 16;
/** A cell of the atlas, in pixels: twice as tall as wide, as the cells on the wall are. */
const CELL_W = 40;
const CELL_H = 80;
const FONT = `ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace`;

export class Glyphs {
  /** The characters, white on black, ATLAS_COLS across; the first row at the top. */
  readonly atlas: THREE.CanvasTexture;
  /** Each ASCII character's ink in the 2 × 4 parts of its cell: two texels each, the bottom half then the top (left, right, left, right going up). */
  readonly shapes: THREE.DataTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly slots = new Map<string, number>();
  private next = ASCII_COUNT;

  constructor() {
    const canvas = document.createElement("canvas");
    canvas.width = ATLAS_COLS * CELL_W;
    canvas.height = ATLAS_ROWS * CELL_H;
    this.ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    this.ctx.fillStyle = "#000";
    this.ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < ASCII_COUNT; i++) this.draw(String.fromCharCode(FIRST + i), i);
    this.shapes = this.measure();
    this.atlas = new THREE.CanvasTexture(canvas);
    this.atlas.colorSpace = THREE.NoColorSpace;
    this.atlas.anisotropy = 4;
  }

  /** The atlas slot of a character; one not seen before is drawn into a free one. */
  index(char: string): number {
    const code = char.codePointAt(0) ?? FIRST;
    if (code >= FIRST && code < FIRST + ASCII_COUNT) return code - FIRST;
    const known = this.slots.get(char);
    if (known !== undefined) return known;
    if (this.next >= ATLAS_COLS * ATLAS_ROWS) { this.slots.clear(); this.next = ASCII_COUNT; }
    const slot = this.next++;
    this.slots.set(char, slot);
    this.draw(char, slot);
    this.atlas.needsUpdate = true;
    return slot;
  }

  private draw(char: string, slot: number) {
    const x = (slot % ATLAS_COLS) * CELL_W;
    const y = Math.floor(slot / ATLAS_COLS) * CELL_H;
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, CELL_W, CELL_H);
    ctx.clip();
    ctx.fillStyle = "#000";
    ctx.fillRect(x, y, CELL_W, CELL_H);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.font = `700 ${Math.round(CELL_H * 0.8)}px ${FONT}`;
    ctx.fillText(char, x + CELL_W / 2, y + CELL_H * 0.76, CELL_W);
    ctx.restore();
  }

  private measure() {
    const { data } = this.ctx.getImageData(0, 0, ATLAS_COLS * CELL_W, Math.ceil(ASCII_COUNT / ATLAS_COLS) * CELL_H);
    const stride = ATLAS_COLS * CELL_W;
    const raw = new Float32Array(ASCII_COUNT * 8);
    const most = new Float32Array(8);
    for (let i = 0; i < ASCII_COUNT; i++) {
      const x0 = (i % ATLAS_COLS) * CELL_W;
      const y0 = Math.floor(i / ATLAS_COLS) * CELL_H;
      for (let part = 0; part < 8; part++) {
        const px = x0 + (part % 2) * (CELL_W / 2);
        const py = y0 + (3 - (part >> 1)) * (CELL_H / 4);
        let sum = 0;
        for (let y = py; y < py + CELL_H / 4; y++) for (let x = px; x < px + CELL_W / 2; x++) sum += data[(y * stride + x) * 4];
        raw[i * 8 + part] = sum;
        most[part] = Math.max(most[part], sum);
      }
    }
    // Each part against the fullest any character gets there, so solid light finds the solid characters.
    const out = new Uint8Array(ASCII_COUNT * 8);
    for (let i = 0; i < raw.length; i++) out[i] = Math.round((raw[i] / (most[i % 8] || 1)) * 255);
    const texture = new THREE.DataTexture(out, ASCII_COUNT * 2, 1, THREE.RGBAFormat);
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.needsUpdate = true;
    return texture;
  }

  dispose() {
    this.atlas.dispose();
    this.shapes.dispose();
  }
}

/**
 * GLSL that types the show onto a surface: `asciiAt(uv)` is the light there. Needs the uniforms of
 * AsciiShow.uniforms (uAscii*). Written for WebGL 2 (three's ShaderMaterial).
 */
export const ASCII_DISPLAY = /* glsl */ `
uniform sampler2D uAsciiCells, uAsciiAtlas, uAsciiScene;
uniform vec2 uAsciiGrid;
uniform float uAsciiUnder;
vec3 asciiAt(vec2 uv) {
  vec2 g = uv * uAsciiGrid;
  vec2 cell = clamp(floor(g), vec2(0.0), uAsciiGrid - 1.0);
  vec2 f = clamp(g - cell, 0.0, 1.0);
  vec4 c = texelFetch(uAsciiCells, ivec2(cell), 0);
  int slot = int(c.a + 0.1);
  vec2 atlas = vec2(${ATLAS_COLS}.0, ${ATLAS_ROWS}.0);
  vec2 at = vec2(float(slot % ${ATLAS_COLS}), float(${ATLAS_ROWS - 1} - slot / ${ATLAS_COLS})) + clamp(f, 0.02, 0.98);
  float ink = textureGrad(uAsciiAtlas, at / atlas, dFdx(g) / atlas, dFdy(g) / atlas).r;
  // Behind the letters, a breath of the picture itself: the glow of the tube they are on (not behind typed lines).
  vec3 under = texture2D(uAsciiScene, uv).rgb * uAsciiUnder * step(fract(c.a), 0.1);
  return c.rgb * ink * 1.35 + under;
}
`;
