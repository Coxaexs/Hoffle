/**
 * The ASCII show on a canvas of its own, filling whatever it is put in: the
 * engine (ascii-show.ts), the music as this browser hears it
 * (ascii-music.ts), the words along the bottom and the colours. The window
 * around it (ascii-view.tsx) fetches this, and three with it, when it opens.
 */
import { albumLook, type AlbumLook } from "@/app/lib/album-art";
import { has } from "./director";
import * as THREE from "three";
import { apiUrl } from "@/app/lib/client";
import { ASCII_BANDS, ASCII_BAND_HIGH, ASCII_BAND_LOW, AsciiMusic } from "@/app/lib/ascii-music";
import { openMusicReader } from "@/app/lib/music-tap";
import { AsciiShow, type TypedLine } from "./ascii-show";
import { ASCII_DISPLAY } from "./glyphs";
import { ASCII_SCENE_DEFS } from "./scenes";

/** What is playing, and the words to say about it (already in the reader's language). */
export interface AsciiStageSong {
  title: string | null;
  artist: string | null;
  cover: string | null;
  positionMs: number;
  durationMs: number;
  playing: boolean;
  /** Said in place of the title with nothing playing. */
  nothing: string;
  /** "Up next: …", or null with nothing queued. */
  next: string | null;
  /** Said beside the time while the song is paused. */
  paused: string;
}

export interface AsciiStageOptions {
  song: () => AsciiStageSong;
  calm: () => boolean;
  /** Start with the lighter picture (eco mode). */
  light: boolean;
  /** The graphics card took the canvas away. */
  onLost: () => void;
  /** Another picture came on, or how many there are to choose from changed. */
  onPicture: (at: number, of: number) => void;
}

/** A character cell, in CSS pixels: about this wide and twice as tall. A phone's are smaller, or there would be too few across to spell a title. */
const CELL_W = 9;
const CELL_W_PHONE = 8;
/** How many more letters across and down an album's picture gets than a drawing. */
const PICTURE_FINER = 1.4;
/** Kept short of a whole 60th, so a 60 Hz screen never skips and a 144 Hz one draws every other frame. */
const MIN_FRAME_MS = 11;
const TYPE_PER_S = 34;
const PALETTE_S = 40;

/** Bass, chords, voice. Each stands on black by itself, and no two are neighbours on the wheel. */
const PALETTES: ReadonlyArray<readonly [string, string, string]> = [
  ["#ff2e63", "#22d1ee", "#ffe14d"],
  ["#3d5aff", "#00e5b0", "#ff4fc8"],
  ["#ff6a1a", "#ffc83d", "#3fc1ff"],
  ["#8b3dff", "#ff4f9a", "#5ef2ff"],
  ["#00c46a", "#c6ff3d", "#ff9a3d"],
  ["#e8203a", "#ff8a2e", "#ffe07a"],
  ["#1f6bff", "#38e1ff", "#ffb02e"],
];

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const rest = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${rest}` : `${Math.floor(s / 60)}:${rest}`;
}

const cut = (text: string, room: number) => {
  const chars = [...text.normalize("NFC")];
  return chars.length <= room ? text : `${chars.slice(0, Math.max(0, room - 3)).join("").trimEnd()}...`;
};

/** The words along the bottom of a screen `cols` by `rows`, `foot` rows clear of its edge; `typed` letters of the title are in so far. */
export function songLines(song: AsciiStageSong, cols: number, rows: number, foot: number, typed: number): TypedLine[] {
  const margin = cols > 60 ? 3 : 1;
  const room = cols - margin * 2;
  const lines: TypedLine[] = [];
  let row = rows - 1 - foot;
  if (song.next) {
    lines.push({ text: cut(song.next, room), row, col: margin, light: 0.55 });
    row -= 1;
  }
  if (!song.title) {
    lines.push({ text: cut(song.nothing, room), row, col: margin, light: 0.7 });
    return lines;
  }
  const paused = song.playing ? "" : `${song.paused}  `;
  const now = clock(song.positionMs);
  const time = `${paused}${now}${song.durationMs ? ` / ${clock(song.durationMs)}` : ""}`;
  const bar = (wide: number): TypedLine => {
    const done = Math.round(Math.min(1, song.positionMs / song.durationMs) * (wide - 2));
    return { text: `[${"#".repeat(done)}${".".repeat(wide - 2 - done)}]`, row, col: margin, tone: 2 };
  };
  if (song.durationMs && room - time.length < 30) {
    // A narrow screen: the times under the ends of the bar.
    lines.push({ text: `${now}${paused && `  ${song.paused}`}`, row, col: margin }, { text: clock(song.durationMs), row, col: margin, align: "right" });
    row -= 1;
    lines.push(bar(room));
  } else {
    if (song.durationMs) lines.push(bar(room - time.length - 2));
    lines.push({ text: time, row, col: margin, align: "right" });
  }
  row -= 1;
  const title = song.title.normalize("NFC");
  // Not again when the title already names them.
  const artist = song.artist && !title.toLowerCase().includes(song.artist.toLowerCase()) ? song.artist.normalize("NFC") : null;
  const count = (text: string) => [...text].length;
  const part = (text: string, from: number) => {
    const chars = [...text];
    const shown = Math.min(chars.length, Math.max(0, typed - from));
    // The cursor, while there is more to type.
    return { text: chars.slice(0, shown).join("") + (shown < chars.length && (shown > 0 || from === 0) ? "_" : ""), any: shown > 0 || from === 0 };
  };
  if (artist && count(title) + count(artist) + 5 > room) {
    const second = part(cut(artist, room), count(title));
    if (second.any) lines.push({ text: second.text, row, col: margin, tone: 3 });
    row -= 1;
    lines.push({ text: part(cut(title, room), 0).text, row, col: margin });
  } else {
    lines.push({ text: part(cut(title, room), 0).text, row, col: margin });
    const second = artist ? part(artist, count(title)) : null;
    if (second?.any) lines.push({ text: second.text, row, col: margin + count(title) + 3, tone: 3 });
  }
  return lines;
}

export class AsciiStage {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly canvas: HTMLCanvasElement;
  private readonly reader = openMusicReader();
  private readonly music = new AsciiMusic();
  private readonly bands = new Float32Array(ASCII_BANDS);
  private readonly wave = new Float32Array(256);
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private readonly colours = [0, 1, 2].map((i) => new THREE.Color(PALETTES[0][i])) as [THREE.Color, THREE.Color, THREE.Color];
  private readonly aim = new THREE.Color();
  private readonly sizes: ResizeObserver;
  private show: AsciiShow | null = null;
  private cols = 0;
  private rows = 0;
  private foot = 0;
  private choice = "auto";
  private raf = 0;
  private resizeTimer: ReturnType<typeof setTimeout> | undefined;
  private last = 0;
  private t = 0;
  private songKey: string | null = null;
  private album: AlbumLook | null = null;
  private songAt = 0;
  private paletteFrom = 0;
  private coverUrl: string | null = null;
  private coverImage: HTMLImageElement | null = null;
  private pictureKey = "";
  private slowFor = 0;
  private light: boolean;
  private disposed = false;

  /** Throws where there is no WebGL. */
  constructor(private readonly host: HTMLElement, private readonly options: AsciiStageOptions) {
    this.light = options.light;
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("aria-hidden", "true");
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, alpha: false });
    } catch (error) {
      this.reader.close();
      throw error;
    }
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    host.appendChild(this.canvas);
    this.canvas.addEventListener("webglcontextlost", this.lost);
    document.addEventListener("visibilitychange", this.wake);
    this.fit();
    // While the window is being dragged the picture stretches; it is laid out again once that stops.
    this.sizes = new ResizeObserver(() => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => this.fit(), 180);
    });
    this.sizes.observe(host);
    this.wake();
  }

  /** "auto", "hold" to stay on the picture that is on, or a step to the one before or after it. */
  choose(what: "auto" | "hold" | "previous" | "next") {
    if (what === "auto") this.choice = "auto";
    else if (what === "hold") this.choice = this.show?.playing ?? this.choice;
    else {
      const ids = this.pictures();
      if (!ids.length) return;
      const at = ids.indexOf(this.choice === "auto" ? this.show?.playing ?? "" : this.choice);
      const to = at < 0 ? 0 : (at + (what === "next" ? 1 : ids.length - 1)) % ids.length;
      this.choice = ids[to];
    }
    this.show?.choose(this.choice);
    this.tellPicture();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.resizeTimer);
    this.sizes.disconnect();
    document.removeEventListener("visibilitychange", this.wake);
    this.canvas.removeEventListener("webglcontextlost", this.lost);
    this.reader.close();
    this.show?.dispose();
    this.show = null;
    this.quad.geometry.dispose();
    (this.quad.material as THREE.Material).dispose();
    this.renderer.dispose();
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
    this.canvas.remove();
  }

  private readonly lost = (event: Event) => {
    event.preventDefault();
    cancelAnimationFrame(this.raf);
    // Some browsers paint a lost canvas white.
    this.canvas.style.visibility = "hidden";
    this.options.onLost();
  };

  /** Runs only while the page can be seen. */
  private readonly wake = () => {
    cancelAnimationFrame(this.raf);
    if (document.hidden || this.disposed) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  };

  /** Cuts the screen into a whole number of cells; a new grid is a new show. */
  private fit() {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (this.disposed || width < 40 || height < 40) return;
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(width, height, false);
    const cell = Math.min(width, height) < 500 ? CELL_W_PHONE : CELL_W;
    const cols = Math.max(16, Math.round(width / cell));
    const rows = Math.max(12, Math.round((height * cols) / width / 2));
    // Clear of the home indicator on a phone.
    this.foot = Math.max(1, Math.ceil((parseFloat(getComputedStyle(this.host).paddingBottom) || 0) / (height / rows)));
    if (this.show && cols === this.cols && rows === this.rows) return;
    this.cols = cols;
    this.rows = rows;
    const old = this.show;
    this.show = new AsciiShow({ cols, rows, aspect: width / height, detail: this.light ? 1 : 2 });
    this.show.choose(this.choice);
    this.show.cover(this.coverImage);
    // A material of its own for each show: three keeps hold of the uniforms a material was first drawn with.
    (this.quad.material as THREE.Material).dispose();
    this.quad.material = new THREE.ShaderMaterial({
      uniforms: this.show.uniforms,
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `varying vec2 vUv;
${ASCII_DISPLAY}
void main() {
  gl_FragColor = vec4(asciiAt(vUv), 1.0);
  #include <colorspace_fragment>
}`,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    old?.dispose();
  }

  private readonly frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const gap = now - this.last;
    if (gap < MIN_FRAME_MS || !this.show) return;
    this.last = now;
    const dt = Math.min(0.1, gap / 1000);
    this.t += dt;
    this.easeOff(dt, gap);

    const song = this.options.song();
    const calm = this.options.calm();
    this.newSong(song);
    this.paint(dt, calm);
    const playing = song.playing && song.title !== null;
    const heard = playing && this.reader.bands(this.bands, ASCII_BAND_LOW, ASCII_BAND_HIGH);
    const shaped = heard && this.reader.wave(this.wave);
    const music = this.music.step(this.t, dt, heard ? this.bands : null, shaped ? this.wave : null, playing);
    // An album's picture gets more letters, and smaller ones: it is there to be recognised.
    const finer = this.show.picture ? PICTURE_FINER : 1;
    this.show.setGrid(Math.round(this.cols * finer), Math.round(this.rows * finer));
    this.typeWords(song, calm);
    this.show.render(this.renderer, { ...music, title: song.title, artist: song.artist, calm });
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
    this.tellPicture();
  };

  /** The words on a black foot of their own: between them nothing of the picture, or its letters read as part of them. */
  private typeWords(song: AsciiStageSong, calm: boolean) {
    if (!this.show) return;
    const { cols, rows } = this.show;
    const words = songLines(song, cols, rows, Math.ceil((this.foot * rows) / this.rows), calm ? Infinity : Math.floor((this.t - this.songAt) * TYPE_PER_S));
    const top = Math.min(...words.map((line) => line.row));
    const blank = Array.from({ length: rows - top }, (_, i): TypedLine => ({ text: " ".repeat(cols - 2), row: top + i, col: 1 }));
    this.show?.type([...blank, ...words]);
  }

  /** A graphics card that can't keep up gets the lighter picture. */
  private easeOff(dt: number, gap: number) {
    if (this.light || this.t < 3) return;
    this.slowFor = Math.max(0, this.slowFor + (gap > 30 ? dt : -dt * 2));
    if (this.slowFor < 2.5) return;
    this.light = true;
    this.show?.setDetail(1);
  }

  private newSong(song: AsciiStageSong) {
    const key = song.title === null ? "" : `${song.title}|${song.artist}`;
    if (key !== this.songKey) {
      const before = this.palette();
      this.songKey = key;
      this.songAt = this.t;
      this.paletteFrom = hash(key) % PALETTES.length;
      // Every song changes the colours, even when its own would be the ones already on.
      if (this.paletteFrom === before) this.paletteFrom = (before + 1) % PALETTES.length;
    }
    if (song.cover !== this.coverUrl) this.loadCover(song.cover);
  }

  private palette() {
    return (this.paletteFrom + Math.floor((this.t - this.songAt) / PALETTE_S)) % PALETTES.length;
  }

  /** The colours on their way to the palette of the moment: quickly for a new song, else over many seconds. */
  private paint(dt: number, calm: boolean) {
    // An album made ready for the show brings its cover's own colours.
    const { title, artist } = this.options.song();
    const album = albumLook(title, artist);
    this.album = album;
    this.show?.album(album);
    const wanted = album?.colours ?? PALETTES[this.palette()];
    const share = this.t < 0.2 ? 1 : 1 - Math.exp(-dt * (!calm && this.t - this.songAt < 6 ? 1.2 : 0.18));
    this.colours.forEach((colour, i) => colour.lerp(this.aim.set(wanted[i]), share));
    this.show?.colours(...this.colours);
  }

  private loadCover(url: string | null) {
    this.coverUrl = url;
    const put = (image: HTMLImageElement | null) => {
      if (this.disposed || this.coverUrl !== url) return;
      this.coverImage = image;
      this.show?.cover(image);
    };
    if (!url) { put(null); return; }
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => put(image);
    image.onerror = () => put(null);
    // Remote art goes through our cover cache, which adds the CORS a texture needs.
    image.src = /^https?:/i.test(url) && !url.startsWith(location.origin) ? apiUrl(`/api/media/cover?url=${encodeURIComponent(url)}`) : url;
  }

  /** The pictures that can be on now. */
  private pictures() {
    const titled = Boolean(this.options.song().title);
    const cue = { hasCover: Boolean(this.coverImage), hasTitle: titled, hasAlbum: Boolean(this.album?.image), own: this.album?.own };
    return ASCII_SCENE_DEFS.filter((scene) => has(scene, cue)).map((scene) => scene.id);
  }

  private tellPicture() {
    const ids = this.pictures();
    const at = ids.indexOf(this.choice === "auto" ? this.show?.playing ?? "" : this.choice) + 1;
    const key = `${at}/${ids.length}`;
    if (key === this.pictureKey) return;
    this.pictureKey = key;
    this.options.onPicture(at, ids.length);
  }
}
