/**
 * The music as the ASCII show needs it, worked out from nothing but what this
 * browser hears: the tap's bands and waveform (music-tap.ts) and a clock. The
 * club has the bot's own feed of beats and drops; everywhere else (the
 * full-window view, the living room's TV) this listens for them itself: a kick
 * is a jump in the lows, the tempo is the step at which the last seconds are
 * most like themselves, a drop is the lows slamming back after a stretch
 * without them.
 *
 * Nothing here reads a clock or the page: time and sound are passed in.
 */
import type { AsciiFrame } from "@/app/components/ascii/ascii-show";
import type { AsciiSection } from "@/app/components/ascii/scene-kit";

/** The bands `step` expects: this many, evenly spaced on a log scale between these. Ask the tap for `bands(out, ASCII_BAND_LOW, ASCII_BAND_HIGH)`. */
export const ASCII_BANDS = 32;
export const ASCII_BAND_LOW = 50;
export const ASCII_BAND_HIGH = 16000;

export type AsciiMusicFrame = Omit<AsciiFrame, "title" | "artist" | "calm">;

const DEFAULT_BPM = 120;
/** The tempos looked for: about an octave, so half and double time are not both on the list. */
const MIN_BPM = 75;
const MAX_BPM = 160;
/** With no music the show's clock still turns, slowly. */
const IDLE_BEATS_PER_S = 1.2;
/** Music that stops being readable for less than this (the tap reconnecting) is not a change of anything. */
const HOLD_S = 1.2;
const SILENCE_S = 1.5;
/** A section stays on at least this long, so the picture doesn't flap between two of them. */
const MIN_SECTION_S = 3;
/** How long the lows must have been away for their return to be a drop. */
const QUIET_BEFORE_DROP_S = 3;
const DROP_S = 15;
/** The tempo is read from this many seconds of hits, kept at this many samples a second, about once a second. */
const PULSE_S = 12;
const PULSE_RATE = 100;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** The share of the way to go in `dt` for something that settles in about `seconds`. */
const ease = (dt: number, seconds: number) => 1 - Math.exp(-dt / seconds);
const bandAt = (hz: number) => (Math.log(hz / ASCII_BAND_LOW) / Math.log(ASCII_BAND_HIGH / ASCII_BAND_LOW)) * ASCII_BANDS;

/** The mean level of the bands from one frequency to another. */
function mean(bands: ArrayLike<number>, lowHz: number, highHz: number): number {
  const from = Math.max(0, Math.floor(bandAt(lowHz)));
  const to = Math.min(bands.length, Math.max(from + 1, Math.round(bandAt(highHz))));
  let sum = 0;
  for (let i = from; i < to; i++) sum += bands[i];
  return sum / (to - from);
}

/** Hears hits in one part of the sound: a jump well above what jumps have been like lately. */
class Onset {
  private slow = 0;
  private usual = 0;
  private most = 0;
  private armed = true;
  private last = -Infinity;

  constructor(private readonly floor: number, private readonly gap: number) {}

  /** True on the frame a hit starts. */
  step(t: number, dt: number, level: number): boolean {
    const jump = Math.max(0, level - this.slow);
    // Follows the sound a little behind it, so a jump measures the same at any frame rate.
    this.slow += (level - this.slow) * ease(dt, 0.05);
    const bar = Math.max(this.floor, this.most * 0.45, this.usual * 2.2);
    this.usual += (jump - this.usual) * ease(dt, 1.5);
    this.most = Math.max(jump, this.most * Math.exp(-dt / 3));
    if (jump < bar * 0.5) this.armed = true;
    if (!this.armed || jump < bar || t - this.last < this.gap) return false;
    this.armed = false;
    this.last = t;
    return true;
  }
}

/** One part's level, stretched to fill 0..1 whatever the song's own loudness, up fast and down softly. */
class Part {
  value = 0;
  private low = 0.3;
  private high = 0.6;

  step(dt: number, level: number): number {
    this.low = Math.min(level, this.low + dt * 0.02);
    this.high = Math.max(level, this.high - dt * 0.012);
    const wanted = clamp01((level - this.low) / Math.max(0.22, this.high - this.low));
    this.value += (wanted - this.value) * ease(dt, wanted > this.value ? 0.03 : 0.16);
    return this.value;
  }

  rest(dt: number) {
    this.value *= Math.exp(-dt / 0.3);
  }
}

/** The last seconds of hits as a line that goes up on each one, and the tempo and the beat found in it. */
class Pulse {
  private readonly line = new Float32Array(PULSE_S * PULSE_RATE);
  private readonly echo = new Float32Array(8 * PULSE_RATE);
  private readonly slow = new Float32Array(ASCII_BANDS);
  /** Samples written, ever, and the last value. */
  private count = 0;
  private last = 0;
  private clock = 0;

  /** Adds a frame of sound. */
  hear(dt: number, bands: ArrayLike<number>) {
    let jump = 0;
    for (let i = 0; i < ASCII_BANDS; i++) {
      const level = bands[i] ?? 0;
      // The lows count for more: they carry the beat, the voice only rides it.
      jump += Math.max(0, level - this.slow[i]) * (i < 7 ? 2.5 : 1);
      this.slow[i] += (level - this.slow[i]) * ease(dt, 0.05);
    }
    // At an even rate whatever the frame rate, drawn straight from the last value to this one.
    const from = this.clock;
    this.clock += dt * PULSE_RATE;
    for (; this.count < this.clock; this.count++) {
      this.line[this.count % this.line.length] = this.last + (jump - this.last) * ((this.count - from) / (this.clock - from));
    }
    this.last = jump;
  }

  /**
   * The tempo, how surely (0..1), and how far through a beat it is now; null before there is enough to go by.
   * `trusted` is the tempo so far (0 for none): it takes a clear difference to leave it for its double or half.
   */
  find(trusted: number): { bpm: number; fit: number; phase: number } | null {
    const n = Math.min(this.count, this.line.length);
    if (n < 4 * PULSE_RATE) return null;
    const at = (back: number) => this.line[(((this.count - 1 - back) % this.line.length) + this.line.length) % this.line.length];
    let middle = 0;
    for (let i = 0; i < n; i++) middle += at(i) / n;
    const hits = new Float32Array(n);
    for (let i = 0; i < n; i++) hits[i] = at(i) - middle;
    // How like itself the line is, a while later.
    const longest = Math.min(this.echo.length, Math.floor(n * 0.6));
    for (let lag = 0; lag < longest; lag++) {
      let sum = 0;
      for (let i = lag; i < n; i++) sum += hits[i] * hits[i - lag];
      this.echo[lag] = sum / (n - lag);
    }
    if (this.echo[0] < 1e-4) return null;
    let best = 0;
    let most = -Infinity;
    let fit = 0;
    for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += 0.25) {
      const step = (60 / bpm) * PULSE_RATE;
      let sum = 0;
      let weight = 0;
      for (const beats of [1, 2, 3, 4, 8]) {
        const lag = step * beats;
        const k = Math.floor(lag);
        if (k + 1 >= longest) continue;
        const share = beats === 3 ? 0.6 : 1;
        sum += (this.echo[k] + (this.echo[k + 1] - this.echo[k]) * (lag - k)) * share;
        weight += share;
      }
      const alike = sum / weight / this.echo[0];
      // Between a tempo and its relatives, the one nearer where most music is.
      const score = alike - 0.06 * Math.abs(Math.log2(bpm / DEFAULT_BPM)) + (Math.abs(bpm - trusted) < 2 ? 0.06 : 0);
      if (score > most) { most = score; best = bpm; fit = alike; }
    }
    // The beat itself: where a comb of that tempo catches the most.
    const step = (60 / best) * PULSE_RATE;
    let phase = 0;
    let caught = -Infinity;
    for (let p = 0; p < 48; p++) {
      let sum = 0;
      for (let k = 0; k < 12; k++) {
        const i = Math.round((p / 48 + k) * step);
        if (i < n) sum += hits[i] * (1 - k / 16);
      }
      if (sum > caught) { caught = sum; phase = p / 48; }
    }
    return { bpm: best, fit, phase };
  }
}

export class AsciiMusic {
  /** The tempo as far as it is known; 120 until the kicks have made it clear. */
  bpm = DEFAULT_BPM;
  /** Whether `bpm` was heard rather than assumed. */
  sure = false;

  private beat = 0;
  /** Beats the clock still has to make up (or wait out) to land on the kicks. */
  private owed = 0;
  private section: AsciiSection = "idle";
  private sectionAt = -Infinity;
  private sinceDrop = Infinity;
  private build = 0;

  private readonly kicks = new Onset(0.045, 0.2);
  private readonly snares = new Onset(0.05, 0.16);
  private pulse = new Pulse();
  private soughtAt = 0;
  private kickCount = 0;
  private lastKick = -Infinity;
  /** A tempo heard but not yet believed, and how many times running. */
  private candidate = 0;
  private heard = 0;
  private kickHit = 0;
  private snareHit = 0;

  private readonly bass = new Part();
  private readonly vocals = new Part();
  private readonly melody = new Part();
  private level = 0;
  private energy = 0;
  /** The loudest this song has been, overall and in the lows; it fades very slowly. */
  private loudest = 0.4;
  private lowsLoudest = 0.4;
  private lowsNow = 0;
  private loudNow = 0;
  private loudLately = 0;
  /** Since when the lows have been away (null while they are here). */
  private quietSince: number | null = null;
  private quietFor = 0;

  private heardAt = -Infinity;
  private soundAt = -Infinity;
  private readonly spectrum = new Float32Array(ASCII_BANDS);

  /**
   * One frame. `bands` is the tap's 32 bands from 50 to 16000 Hz (0..1) and `wave` its waveform, both null when the
   * music can't be read here; `playing` is what the room's player says. The spectrum in the answer is reused from
   * frame to frame.
   */
  step(t: number, dt: number, bands: ArrayLike<number> | null, wave: Float32Array | null, playing: boolean): AsciiMusicFrame {
    dt = Math.min(0.1, Math.max(0, dt));
    this.kickHit *= Math.exp(-dt * 9);
    this.snareHit *= Math.exp(-dt * 11);
    this.sinceDrop += dt;

    if (playing && bands) this.listen(t, dt, bands);
    // Playing, but not to this browser: a show on a steady clock.
    else if (playing && t - this.heardAt > HOLD_S) this.imagine(t, dt);
    else this.rest(dt, playing);

    const live = this.section !== "idle";
    return {
      t, dt, live, section: this.section, beat: this.beat,
      kick: clamp01(this.kickHit * 0.75 + this.bass.value * 0.25), snare: this.snareHit,
      bass: this.bass.value, vocals: this.vocals.value, melody: this.melody.value,
      level: this.level, energy: this.energy, kickHit: this.kickHit, snareHit: this.snareHit,
      build: this.section === "build" ? this.build : 0, sinceDrop: this.sinceDrop,
      spectrum: live ? this.spectrum : null, wave: live && playing && bands ? wave : null,
    };
  }

  private listen(t: number, dt: number, bands: ArrayLike<number>) {
    if (t - this.heardAt > HOLD_S) this.forget();
    this.heardAt = t;
    const loud = mean(bands, ASCII_BAND_LOW, ASCII_BAND_HIGH);
    if (loud > 0.05) this.soundAt = t;
    const silent = t - this.soundAt > SILENCE_S;
    if (silent) {
      this.quietSince = null;
      this.quietFor = 0;
      this.rest(dt, false);
      this.spectrumTo(dt, bands);
      return;
    }
    const lows = mean(bands, 50, 150);
    const jumped = this.kicks.step(t, dt, lows);
    // A snare is the snap, not the thump: the highs jumping.
    if (this.snares.step(t, dt, mean(bands, 1800, 9000))) this.snareHit = 1;
    if (jumped) {
      this.kickHit = 1;
      this.lastKick = t;
      this.kickCount++;
    }
    this.pulse.hear(dt, bands);
    if (t - this.soughtAt > 1) {
      this.soughtAt = t;
      this.findTempo();
    }
    this.bass.step(dt, mean(bands, 50, 220));
    this.vocals.step(dt, mean(bands, 350, 2600));
    this.melody.step(dt, mean(bands, 600, 6000));

    this.loudest = Math.max(this.loudNow, this.loudest - dt * 0.002);
    this.lowsLoudest = Math.max(this.lowsNow, this.lowsLoudest - dt * 0.002);
    this.loudNow += (loud - this.loudNow) * ease(dt, 0.35);
    this.loudLately += (loud - this.loudLately) * ease(dt, 5);
    this.lowsNow += (lows - this.lowsNow) * ease(dt, 0.25);
    this.level += (clamp01(loud / Math.max(0.3, this.loudest)) - this.level) * ease(dt, 0.12);
    // The bands are in decibels: a quiet passage still reads as over half of a loud one.
    const lively = clamp01((this.loudNow / Math.max(0.3, this.loudest) - 0.5) * 2) * (t - this.lastKick < 2 ? 1 : 0.6);
    this.energy += (lively - this.energy) * ease(dt, 1.5);
    this.spectrumTo(dt, bands);

    this.direct(t, dt, jumped, lows);
    this.turn(dt, this.bpm / 60);
  }

  /** What part of the song this is. */
  private direct(t: number, dt: number, kicked: boolean, lows: number) {
    const full = Math.max(0.4, this.lowsLoudest);
    const beats = 60 / this.bpm;
    const quiet = this.lowsNow < full * 0.72 || t - this.lastKick > Math.max(2.2, beats * 4.5);
    const slam = kicked && lows > full * 0.82;
    if (slam && this.quietFor >= QUIET_BEFORE_DROP_S && this.sinceDrop > 8) {
      this.sinceDrop = 0;
      this.quietSince = null;
      this.quietFor = 0;
      this.enter("drop", t);
      return;
    }
    if (quiet) {
      this.quietSince ??= t;
      this.quietFor = t - this.quietSince;
    } else if (this.quietSince !== null) {
      this.quietSince = null;
      this.quietFor = 0;
    }
    const here = t - this.sectionAt;
    const rising = this.loudNow - this.loudLately;
    switch (this.section) {
      case "idle":
        this.enter("intro", t);
        break;
      case "intro":
        // Until the beat is there and has been for a moment, or it has gone on long enough to be the song itself.
        if (here > 4 && ((this.kickCount > 7 && !quiet) || here > 20)) this.enter(quiet ? "breakdown" : "groove", t);
        break;
      case "groove":
        if (here > MIN_SECTION_S && this.quietFor > 2) this.enter("breakdown", t);
        break;
      case "breakdown":
        if (here > MIN_SECTION_S && !quiet) this.enter("groove", t);
        // The lows still away and everything else climbing: something is coming.
        else if (here > MIN_SECTION_S && rising > 0.035) { this.build = 0; this.enter("build", t); }
        break;
      case "build":
        this.build = Math.min(1, this.build + dt / 8);
        if (here > MIN_SECTION_S && !quiet) this.enter("groove", t);
        else if (here > 14 || (here > MIN_SECTION_S && rising < -0.03)) this.enter("breakdown", t);
        break;
      case "drop":
        if (here > DROP_S) this.enter("groove", t);
        else if (here > MIN_SECTION_S && this.quietFor > 2) this.enter("breakdown", t);
        break;
    }
  }

  private enter(section: AsciiSection, t: number) {
    if (section === this.section) return;
    this.section = section;
    this.sectionAt = t;
  }

  /** Takes up the tempo and the beat the last seconds agree on, when they do. */
  private findTempo() {
    const found = this.pulse.find(this.sure ? this.bpm : 0);
    if (!found || found.fit < 0.18) return;
    if (this.sure && Math.abs(found.bpm - this.bpm) < 3) {
      this.bpm += (found.bpm - this.bpm) * 0.3;
      this.candidate = 0;
    } else if (Math.abs(found.bpm - this.candidate) < 2) {
      // A new tempo has to be heard more than once running before the clock takes it; more so with one it trusts.
      if (++this.heard < (this.sure ? 4 : 2)) return;
      this.bpm = found.bpm;
      this.sure = true;
      this.candidate = 0;
    } else {
      this.candidate = found.bpm;
      this.heard = 1;
      return;
    }
    const off = found.phase - (this.beat - Math.floor(this.beat));
    this.owed = (off - Math.round(off)) * 0.7;
  }

  /** Moves the beat clock on, catching up on what it owes the kicks by running a little fast or slow, never back. */
  private turn(dt: number, beatsPerSecond: number) {
    const step = dt * beatsPerSecond;
    const make = Math.max(-0.3 * step, Math.min(0.3 * step, this.owed));
    this.owed -= make;
    this.beat += step + make;
  }

  private spectrumTo(dt: number, bands: ArrayLike<number>) {
    for (let i = 0; i < ASCII_BANDS; i++) {
      // The quiet floor under everything taken off, so bars stand apart.
      const wanted = clamp01(((bands[i] ?? 0) - 0.18) / 0.72);
      const now = this.spectrum[i];
      this.spectrum[i] = now + (wanted - now) * ease(dt, wanted > now ? 0.02 : 0.12);
    }
  }

  /** Playing with nothing to hear: a gentle made-up song, so the picture is not dead while the room's isn't. */
  private imagine(t: number, dt: number) {
    if (this.section !== "groove" || this.sure) {
      this.forget();
      this.enter("groove", t);
    }
    const before = Math.floor(this.beat);
    this.turn(dt, DEFAULT_BPM / 60);
    const now = Math.floor(this.beat);
    if (now > before) {
      this.kickHit = 0.8;
      if (now % 2 === 1) this.snareHit = 0.6;
    }
    // Slow waves of different lengths, so eight bars don't sound like the last eight.
    const wave = (beats: number, from: number) => 0.5 + 0.5 * Math.sin((this.beat / beats + from) * 2 * Math.PI);
    const to = (part: Part, wanted: number) => { part.value += (wanted - part.value) * ease(dt, 0.12); };
    to(this.bass, 0.3 + 0.3 * wave(2, 0.1) + 0.2 * this.kickHit);
    to(this.vocals, (0.25 + 0.55 * wave(3, 0) * wave(1.3, 0.4)) * (0.5 + 0.5 * wave(64, 0.7)));
    to(this.melody, 0.3 + 0.4 * wave(8, 0.2) * wave(2.7, 0));
    this.level += (0.5 - this.level) * ease(dt, 0.8);
    this.energy += (0.45 + 0.15 * wave(64, 0.6) - this.energy) * ease(dt, 2);
    for (let i = 0; i < ASCII_BANDS; i++) {
      const x = i / (ASCII_BANDS - 1);
      const bell = (at: number, wide: number) => Math.exp(-(((x - at) / wide) ** 2));
      const wanted = this.kickHit * bell(0.05, 0.08) + this.bass.value * bell(0.17, 0.1) + this.vocals.value * 0.85 * bell(0.46, 0.13)
        + this.melody.value * 0.8 * bell(0.63, 0.16) + this.snareHit * 0.7 * bell(0.85, 0.13);
      const lively = 0.78 + 0.22 * Math.sin(t * 9 + i * 2.3);
      this.spectrum[i] += (clamp01(wanted * lively) - this.spectrum[i]) * ease(dt, 0.05);
    }
  }

  /** Nothing playing (or a gap too short to mean anything): everything settles. */
  private rest(dt: number, holding: boolean) {
    for (const part of [this.bass, this.vocals, this.melody]) part.rest(dt);
    this.level *= Math.exp(-dt / 0.4);
    this.energy *= Math.exp(-dt / 1.5);
    if (!holding) {
      this.section = "idle";
      this.sinceDrop = Infinity;
      this.build = 0;
    }
    this.turn(dt, holding ? this.bpm / 60 : IDLE_BEATS_PER_S);
    for (let i = 0; i < ASCII_BANDS; i++) this.spectrum[i] *= Math.exp(-dt / 0.3);
  }

  /** What was learnt from music that has since stopped. */
  private forget() {
    this.bpm = DEFAULT_BPM;
    this.sure = false;
    this.owed = 0;
    this.candidate = 0;
    this.kickCount = 0;
    this.pulse = new Pulse();
    this.lastKick = -Infinity;
    this.quietSince = null;
    this.quietFor = 0;
    this.loudest = this.lowsLoudest = 0.4;
    this.loudNow = this.loudLately = this.lowsNow = 0;
  }
}
