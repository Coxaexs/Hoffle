/**
 * One microphone being spoken again by another voice, 120 ms at a time.
 *
 * Each step looks at the last 800 ms: what is said (`feat`), how high
 * (`pitch`), and has the voice model say the newest part. The last 80 ms are
 * only listened to, never spoken yet: with less than that ahead of it, the
 * model guesses at sounds that have barely begun and the voice turns rough.
 *
 * Frames are 10 ms. Within the window: [0..48) context, [48..56) run-up the
 * decoder needs, [56..72) spoken (the first 4 melt into the last step's end),
 * [72..80) listened ahead.
 */

/** Frames: new ones a step, listened ahead, in the window, melted together, run-up, decoded. */
export const STEP = 12;
export const AHEAD = 8;
export const WINDOW = 80;
export const MELT = 4;
const RUN_UP = 8;
export const DECODED = STEP + AHEAD + MELT + RUN_UP;

export const RATE = 48000;
const FRAME = RATE / 100;
const FRAME16 = 160;
export const STEP_SAMPLES = STEP * FRAME;
const NOISE = 192;
/** How much of your own loud and quiet the new voice follows. */
const FOLLOW = 0.7;
/** Your rises and falls, widened: a flat voice is the quickest way to sound fake. */
const LIVELY = 1.3;

export interface Networks {
  /** 16 kHz sound in, one row of 768 numbers per 20 ms out. */
  feat(audio: Float32Array): Promise<Float32Array>;
  /** 16 kHz sound in, Hz and certainty per 16 ms out. */
  pitch(audio: Float32Array): Promise<{ hz: Float32Array; sure: Float32Array }>;
  voice(input: {
    phone: Float32Array; pitch: BigInt64Array; g: Float32Array; noise: Float32Array;
    /** The hum the voice is carved out of. */
    hum: Float32Array;
  }): Promise<Float32Array>;
}

export interface SpokenVoice {
  /** Who: 256 numbers. */
  who: Float32Array;
  /** Hz the middle of the voice sits at. */
  hz: number;
}

const mel = (hz: number) => 1127 * Math.log(1 + hz / 700);
const LOW = mel(50);
const HIGH = mel(1100);
/** The 1..255 step a pitch falls on, as the model was taught. */
export const pitchStep = (hz: number) => Math.round(Math.min(255, Math.max(1, ((mel(hz) - LOW) * 254) / (HIGH - LOW) + 1)));

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Even noise with the spread of a bell curve. */
function bell(into: Float32Array) {
  for (let i = 0; i < into.length; i += 2) {
    const r = Math.sqrt(-2 * Math.log(1 - Math.random()));
    const a = 2 * Math.PI * Math.random();
    into[i] = r * Math.cos(a);
    if (i + 1 < into.length) into[i + 1] = r * Math.sin(a);
  }
  return into;
}

function shift(array: Float32Array, by: number) {
  array.copyWithin(0, by);
}

const TAPS = 95;
/** Low-pass at 7.4 kHz, so 48 kHz sound can be thinned to 16. */
const KERNEL = (() => {
  const taps = new Float32Array(TAPS);
  let sum = 0;
  for (let i = 0; i < TAPS; i++) {
    const n = i - (TAPS - 1) / 2;
    const fc = 7400 / RATE;
    const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
    taps[i] = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (TAPS - 1)));
    sum += taps[i];
  }
  return taps.map((v) => v / sum);
})();

/** The pitch every 10 ms from one every 16 ms; NaN where nobody is singing a note. */
export function pitchFrames(hz: Float32Array, sure: Float32Array, frames: number): Float32Array {
  const out = new Float32Array(frames);
  const last = hz.length - 1;
  for (let i = 0; i < frames; i++) {
    const at = Math.min(last, i * 0.625);
    const near = Math.min(last, Math.round(at));
    if (sure[near] < 0.5) {
      out[i] = NaN;
      continue;
    }
    const low = hz[Math.floor(at)];
    const high = hz[Math.min(last, Math.floor(at) + 1)];
    // Not across a jump of an octave, where the middle is neither.
    out[i] = Math.abs(Math.log2(high / low)) > 0.15 ? hz[near] : low + (high - low) * (at % 1);
  }
  return out;
}

export class VoiceStream {
  private readonly thin = new Float32Array(TAPS - 1 + STEP_SAMPLES);
  /** 80 zeros at the end, half a frame the feature model wants. */
  private readonly heard16 = new Float32Array(WINDOW * FRAME16 + 80);
  private readonly pitchf = new Float32Array(WINDOW);
  private readonly noise = bell(new Float32Array(NOISE * WINDOW));
  private readonly hiss = bell(new Float32Array(DECODED * FRAME));
  private readonly tail = new Float32Array(MELT * FRAME);
  private phase = 0;
  private lift = 0;
  /** log2 of the middle of the speaker's own voice; 0 until it is known. */
  private middle: number;
  /** The notes it is the middle of: the last 20 seconds of them. */
  private readonly notes: number[] = [];
  /** ln of how much louder than you the new voice comes out, on the whole. */
  private balance: number | null = null;

  constructor(public voice: SpokenVoice, ownHz = 0) {
    this.middle = ownHz > 0 ? Math.log2(ownHz) : 0;
    // What an earlier call learnt counts as the first second and a half.
    if (this.middle) for (let i = 0; i < 150; i++) this.notes.push(this.middle);
    this.pitchf.fill(voice.hz);
  }

  /** The middle of the speaker's own voice, in Hz, as heard so far. */
  get ownHz() {
    return this.middle ? 2 ** this.middle : 0;
  }

  /** The next 120 ms at 48 kHz in, the same length spoken by the new voice out. */
  async step(input: Float32Array, nets: Networks): Promise<{ audio: Float32Array; quiet: boolean }> {
    this.listen(input);
    // Everything moves on by a step. The wave carries on where it was, or
    // every step would begin with a click.
    const start = WINDOW - DECODED;
    for (let i = start; i < start + STEP; i++) this.phase += this.pitchf[i] / 100;
    this.phase %= 1;
    shift(this.pitchf, STEP);
    for (let row = 0; row < NOISE; row++) this.noise.copyWithin(row * WINDOW, row * WINDOW + STEP, (row + 1) * WINDOW);
    const fresh = bell(new Float32Array(NOISE * STEP));
    for (let row = 0; row < NOISE; row++) this.noise.set(fresh.subarray(row * STEP, (row + 1) * STEP), (row + 1) * WINDOW - STEP);
    shift(this.hiss, STEP * FRAME);
    this.hiss.set(bell(new Float32Array(STEP * FRAME)), (DECODED - STEP) * FRAME);

    let peak = 0;
    for (let i = start * FRAME16; i < WINDOW * FRAME16; i++) peak = Math.max(peak, Math.abs(this.heard16[i]));
    if (peak < 1e-3) {
      // Nobody is speaking: nothing to work out, and the model would mumble.
      this.pitchf.fill(this.pitchf[WINDOW - STEP - 1], WINDOW - STEP);
      return { audio: this.melt(new Float32Array((STEP + MELT) * FRAME)), quiet: true };
    }

    const window16 = this.heard16.subarray(0, WINDOW * FRAME16);
    const [rows, notes] = await Promise.all([nets.feat(this.heard16), nets.pitch(window16)]);
    this.follow(pitchFrames(notes.hz, notes.sure, WINDOW));

    const phone = new Float32Array(WINDOW * 768);
    for (let i = 0; i < WINDOW; i++) phone.set(rows.subarray((i >> 1) * 768, ((i >> 1) + 1) * 768), i * 768);
    const pitch = new BigInt64Array(WINDOW);
    for (let i = 0; i < WINDOW; i++) pitch[i] = BigInt(pitchStep(this.pitchf[i]));
    const spoken = await nets.voice({
      phone, pitch, g: this.voice.who, noise: this.noise, hum: this.hum(),
    });
    this.level(spoken);
    return { audio: this.melt(spoken.slice(RUN_UP * FRAME, (DECODED - AHEAD) * FRAME)), quiet: false };
  }

  /**
   * A plain tone at the voice's pitch with a breath of noise. Made here rather
   * than inside the model: in the half precision a graphics card runs it with,
   * the wave drifts and the voice turns hoarse.
   */
  private hum(): Float32Array {
    const out = new Float32Array(this.hiss.length);
    let phase = this.phase;
    for (let i = 0; i < out.length; i++) {
      phase += this.pitchf[WINDOW - DECODED + Math.floor(i / FRAME)] / RATE;
      out[i] = 0.1 * Math.sin(2 * Math.PI * (phase % 1)) + 0.003 * this.hiss[i];
    }
    return out;
  }

  private listen(input: Float32Array) {
    this.thin.copyWithin(0, STEP_SAMPLES);
    this.thin.set(input, TAPS - 1);
    const end = WINDOW * FRAME16;
    const count = STEP * FRAME16;
    this.heard16.copyWithin(0, count, end);
    for (let i = 0; i < count; i++) {
      let sum = 0;
      const from = i * 3 + 2;
      for (let k = 0; k < TAPS; k++) sum += this.thin[from + k] * KERNEL[k];
      this.heard16[end - count + i] = sum;
    }
  }

  /** Your melody, around the new voice's middle. Frames already spoken stay as they were. */
  private follow(notes: Float32Array) {
    const from = WINDOW - STEP - AHEAD;
    const settled = WINDOW - AHEAD;
    for (let i = from; i < settled; i++) if (notes[i] > 0) this.notes.push(Math.log2(notes[i]));
    if (this.notes.length > 2000) this.notes.splice(0, this.notes.length - 2000);
    if (this.notes.length) {
      const now = [...this.notes].sort((a, b) => a - b)[this.notes.length >> 1];
      // Gently, so the voice never jumps while it is still finding out.
      this.middle = this.middle ? this.middle + (now - this.middle) * 0.25 : now;
    }
    let lift = this.lift;
    for (let i = from; i < WINDOW; i++) {
      if (notes[i] > 0 && this.middle) lift = clamp((Math.log2(notes[i]) - this.middle) * LIVELY, -0.9, 1);
      this.pitchf[i] = this.voice.hz * 2 ** lift;
      if (i === settled - 1) this.lift = lift;
    }
  }

  /** The model speaks at one loudness; this gives it back your loud and quiet. */
  private level(spoken: Float32Array) {
    const reach = 5;
    const first = RUN_UP - 1;
    const last = DECODED - AHEAD;
    const offset = WINDOW - DECODED;
    const loudness = (data: Float32Array, frame: number, size: number) => {
      const from = Math.max(0, (frame - reach) * size);
      const to = Math.min(data.length, (frame + reach) * size);
      let sum = 0;
      for (let i = from; i < to; i++) sum += data[i] * data[i];
      return Math.sqrt(sum / Math.max(1, to - from)) + 1e-3;
    };
    const gains: number[] = [];
    for (let f = first; f <= last + 1; f++) {
      const own = loudness(this.heard16, offset + f, FRAME16);
      const ratio = FOLLOW * Math.log(own / loudness(spoken, f, FRAME));
      if (own > 0.012) this.balance = this.balance === null ? ratio : this.balance + (ratio - this.balance) * 0.01;
      gains.push(ratio);
    }
    const even = gains.map((ratio) => clamp(Math.exp(ratio - (this.balance ?? 0)), 0.1, 3));
    for (let f = first; f <= last; f++) {
      const a = even[f - first];
      const b = even[f - first + 1];
      for (let i = 0; i < FRAME; i++) spoken[f * FRAME + i] *= a + ((b - a) * i) / FRAME;
    }
  }

  /** Joins this step onto the last and keeps its end for the next. */
  private melt(spoken: Float32Array): Float32Array {
    const length = MELT * FRAME;
    for (let i = 0; i < length; i++) {
      const rise = Math.sin(((i + 0.5) / length) * (Math.PI / 2)) ** 2;
      spoken[i] = spoken[i] * rise + this.tail[i] * (1 - rise);
    }
    this.tail.set(spoken.subarray(STEP_SAMPLES));
    return spoken.slice(0, STEP_SAMPLES);
  }
}
