/**
 * The ASCII show as a plain texture, for a screen in a room (the living room's
 * TV, the cinema's): the show's cells typed out into a picture any material can
 * wear, small ones for when the screen is far away included.
 */
import * as THREE from "three";
import { AsciiShow, type AsciiFrame, type TypedLine } from "./ascii-show";
import { ASCII_DISPLAY } from "./glyphs";

/** How many more characters across and down an album's picture gets than a drawing. */
const FINER = 1.4;

export class AsciiScreen {
  readonly show: AsciiShow;
  private readonly out: THREE.WebGLRenderTarget;
  private readonly material: THREE.ShaderMaterial;
  private readonly stage = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private since = 1;
  private readonly grid: readonly [number, number];

  constructor({ cols, rows, width, height, detail }: { cols: number; rows: number; width: number; height: number; detail?: 1 | 2 }) {
    this.grid = [cols, rows];
    this.show = new AsciiShow({ cols, rows, aspect: width / height, detail });
    this.out = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false, anisotropy: 4,
    });
    this.material = new THREE.ShaderMaterial({
      uniforms: this.show.uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `varying vec2 vUv;\n${ASCII_DISPLAY}\nvoid main() { gl_FragColor = vec4(min(asciiAt(vUv), vec3(2.0)), 1.0); }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
  }

  get texture(): THREE.Texture { return this.out.texture; }

  /** Whether there is a picture yet (the first scene is being built until then). */
  get ready() { return this.show.playing !== null; }

  /** One frame, at most thirty a second: a screen across the room needs no more. */
  render(renderer: THREE.WebGLRenderer, frame: AsciiFrame, lines: readonly TypedLine[]) {
    this.since += frame.dt;
    if (this.since < 1 / 31) return;
    const dt = Math.min(0.1, this.since);
    this.since = 0;
    // An album's picture is there to be recognised: more letters for it, and smaller ones. The words are laid out again for the next frame.
    const finer = this.show.picture ? FINER : 1;
    const cols = Math.round(this.grid[0] * finer), rows = Math.round(this.grid[1] * finer);
    if (cols !== this.show.cols || rows !== this.show.rows) this.show.setGrid(cols, rows);
    else this.show.type(lines);
    this.show.render(renderer, { ...frame, dt });
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(this.out);
    renderer.render(this.stage, this.camera);
    renderer.setRenderTarget(target);
  }

  dispose() {
    this.show.dispose();
    this.out.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}
