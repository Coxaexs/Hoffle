/**
 * The voice changer's engine, running off the main thread. See
 * `app/lib/voice-effects.ts` (the graph around it) and
 * `app/lib/voice-presets.ts` (what each voice asks of it).
 *
 * Two things make a voice sound like someone else: how high it is, and how big
 * the throat and mouth it comes out of are. Moving both together is a sped-up
 * tape (a chipmunk); a man's voice only turns into a woman's when they move by
 * different amounts. So this moves them apart, by pitch-synchronous
 * overlap-add: the voice is cut into grains, one per beat of the vocal cords.
 * How close together the grains are laid down again sets the pitch; how far
 * each one is stretched or squeezed sets the size of the throat.
 *
 * The grains also carry the rest of a creature: every second one softer is a
 * growl, uneven spacing is a rasp, even spacing whatever you sing is a robot,
 * scrambled phases are a whisper, and a second set is a second voice.
 *
 * It lives in `public/` for the same reason as `mic-worklet.js`.
 */

const RATE = 48000;
/** The pitch detector's copy of the signal: 48 kHz / 4. */
const DECIMATE = 4;
const LOW_RATE = RATE / DECIMATE;
const MIN_HZ = 65;
const MAX_HZ = 620;
const MAX_TAU = Math.ceil(LOW_RATE / MIN_HZ);
const MIN_TAU = Math.floor(LOW_RATE / MAX_HZ);
/** Detector window, in low-rate samples (32 ms), and how often it runs (5.3 ms). */
const WINDOW = 384;
const HOP = 64;
const HOP_SECONDS = (HOP * DECIMATE) / RATE;
const LOW_SIZE = 4096;
const LOW_MASK = LOW_SIZE - 1;
/** How far the detector's low-pass sets its copy back, in full-rate samples. */
const LOW_DELAY = 7;

/** A dip this deep is a pitch; a shallower one still is while a note is held near it. */
const CLEAR_DIP = 0.18;
const HELD_DIP = 0.38;
/** Below this the input is breath or room, not a voice. */
const VOICED_RMS = 0.0012;

/** From a sound arriving to it leaving (40 ms): room for the longest grains and a look ahead. */
const LATENCY = 1920;
/** How far behind the newest sound its beats are marked, where there is time: the middle of the detector's window. */
const MARK_WAIT = 900;
/** Grain spacing where there is no pitch to follow: hiss, breath, silence. */
const UNVOICED_STEP = 240;
const RING = 16384;
const MASK = RING - 1;

/** What a man's and a woman's voice usually sit at, and how much smaller her throat is. */
const LOW_VOICE_HZ = 122;
const HIGH_VOICE_HZ = 205;
const HIGH_VOICE_SIZE = 1.17;

const FFT = 512;
const WHISPER_HOP = 128;

const clamp = (value, low, high) => (value < low ? low : value > high ? high : value);
const number = (value, fallback) => (Number.isFinite(value) ? value : fallback);

/** In-place radix-2 FFT of FFT points; `sign` -1 forward, 1 back (unscaled). */
const COS = new Float32Array(FFT / 2);
const SIN = new Float32Array(FFT / 2);
for (let i = 0; i < FFT / 2; i++) {
  COS[i] = Math.cos((2 * Math.PI * i) / FFT);
  SIN[i] = Math.sin((2 * Math.PI * i) / FFT);
}
function fft(re, im, sign) {
  for (let i = 1, j = 0; i < FFT; i++) {
    let bit = FFT >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const a = re[i];
      re[i] = re[j];
      re[j] = a;
      const b = im[i];
      im[i] = im[j];
      im[j] = b;
    }
  }
  for (let size = 2; size <= FFT; size <<= 1) {
    const half = size >> 1;
    const step = FFT / size;
    for (let start = 0; start < FFT; start += size) {
      for (let k = 0; k < half; k++) {
        const c = COS[k * step];
        const s = sign * SIN[k * step];
        const a = start + k;
        const b = a + half;
        const x = re[b] * c - im[b] * s;
        const y = re[b] * s + im[b] * c;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}

class VoiceFxProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};

    this.input = new Float32Array(RING);
    this.output = new Float32Array(RING);
    this.written = 0;

    // The detector: a 2-pole low-pass ahead of decimation, then a ring of 12 kHz samples.
    this.low = new Float32Array(LOW_SIZE);
    this.lowCount = 0;
    this.sinceYin = 0;
    this.diff = new Float32Array(MAX_TAU + 2);
    this.line = new Float32Array(WINDOW + MAX_TAU);
    const w = (2 * Math.PI * 1500) / RATE;
    const alpha = Math.sin(w) / (2 * 0.707);
    const a0 = 1 + alpha;
    this.b0 = (1 - Math.cos(w)) / 2 / a0;
    this.b1 = (1 - Math.cos(w)) / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
    this.period = 0; // full-rate samples, 0 while there is no pitch
    this.lastPeriod = 400;
    this.quiet = 0;

    // Grain marks on the input, one per beat of the voice: where, and whether voiced.
    this.markAt = new Float64Array(512);
    this.markPeriod = new Float32Array(512); // 0: unvoiced
    this.marks = 1;
    this.markAt[0] = 0;

    // The middle of your voice (log2 Hz), followed slowly, so a voice made to
    // sit at some height does so whoever is speaking.
    const known = number(opts.voiceHz, 0);
    this.middle = known > 0 ? Math.log2(clamp(known, 70, 350)) : 0;
    this.middleStep = known > 0 ? 0.0012 : 0.02;
    this.heard = 0;
    this.sinceTold = 0;

    this.time = 0;
    this.drift = 0;
    this.driftTo = 0;
    this.seed = 22222;
    this.whisperAt = 0;
    this.re = new Float32Array(FFT);
    this.im = new Float32Array(FFT);
    this.magnitude = new Float32Array(FFT / 2 + 2);
    this.hann = new Float32Array(FFT);
    for (let i = 0; i < FFT; i++) this.hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT);

    this.layers = [];
    this.configure(opts);
    this.port.onmessage = (event) => this.configure(event.data || {});
  }

  configure(data) {
    const voice = data.voice;
    if (!voice) return;
    this.target = number(voice.target, 0);
    this.pitch = clamp(number(voice.pitch, 0), -24, 24);
    this.size = clamp(number(voice.size, 1), 0.5, 2);
    this.melody = clamp(number(voice.melody, 1), 0, 2.5);
    this.flat = number(voice.flat, 0);
    this.rasp = clamp(number(voice.rasp, 0), 0, 1);
    this.growl = clamp(number(voice.growl, 0), 0, 1);
    this.breath = clamp(number(voice.breath, 0), 0, 1);
    this.whisper = clamp(number(voice.whisper, 0), 0, 1);
    this.vibratoHz = number(voice.vibratoHz, 0);
    this.vibrato = clamp(number(voice.vibrato, 0), 0, 12);
    this.sway = clamp(number(voice.sway, 0), 0, 12);
    const layers = [{ pitch: 0, size: 1, gain: 1, delay: 0 }];
    for (const layer of Array.isArray(voice.layers) ? voice.layers.slice(0, 4) : []) layers.push(layer);
    // Kept across a change of settings, so a slider moving never clicks.
    this.layers = layers.map((layer, index) => ({
      pitch: number(layer.pitch, 0),
      size: number(layer.size, 1),
      gain: number(layer.gain, 1),
      flat: number(layer.flat, 0),
      delay: Math.round(clamp(number(layer.delay, 0), 0, 90) * 48),
      at: this.layers[index] ? this.layers[index].at : this.layers[0] ? this.layers[0].at : 0,
      count: this.layers[index] ? this.layers[index].count : index,
      mark: 0,
    }));
  }

  /** -1..1, from a small generator of its own. */
  random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0;
    return this.seed / 2147483648;
  }

  /** YIN over the newest low-rate samples: the period in low-rate samples, or 0. */
  detect() {
    const ring = this.low;
    const start = this.lowCount - WINDOW - MAX_TAU;
    if (start < 0) return 0;
    // Laid out straight first: this loop is most of the engine's work.
    const line = this.line;
    for (let j = 0; j < WINDOW + MAX_TAU; j++) line[j] = ring[(start + j) & LOW_MASK];
    let energy = 0;
    for (let j = 0; j < WINDOW; j++) energy += line[j] * line[j];
    if (Math.sqrt(energy / WINDOW) < VOICED_RMS) return 0;

    const d = this.diff;
    let running = 0;
    let clear = 0;
    let deepest = 0;
    let depth = 1;
    d[0] = 1;
    for (let tau = 1; tau <= MAX_TAU; tau++) {
      let sum = 0;
      for (let j = 0; j < WINDOW; j += 4) {
        const a = line[j] - line[j + tau];
        const b = line[j + 1] - line[j + tau + 1];
        const c = line[j + 2] - line[j + tau + 2];
        const e = line[j + 3] - line[j + tau + 3];
        sum += a * a + b * b + c * c + e * e;
      }
      running += sum;
      d[tau] = running > 0 ? (sum * tau) / running : 1;
      if (tau > MIN_TAU + 1 && d[tau - 1] <= d[tau] && d[tau - 1] < d[tau - 2]) {
        const value = d[tau - 1];
        if (value < CLEAR_DIP) {
          clear = tau - 1;
          break;
        }
        // Rather the dip near the note already held than one an octave off.
        const near = this.period > 0 && Math.abs(Math.log2(((tau - 1) * DECIMATE) / this.period)) < 0.25;
        const weighed = near ? value - 0.12 : value;
        if (value < HELD_DIP && weighed < depth) {
          depth = weighed;
          deepest = tau - 1;
        }
      }
    }
    const best = clear || (this.period > 0 || depth < 0.26 ? deepest : 0);
    if (!best) return 0;
    const a = d[best - 1];
    const b = d[best];
    const c = best < MAX_TAU ? d[best + 1] : b;
    const bend = a - 2 * b + c;
    return best + (clear && bend > 0 ? clamp((0.5 * (a - c)) / bend, -0.5, 0.5) : 0);
  }

  analyse() {
    const tau = this.detect();
    this.time += HOP_SECONDS;
    if (tau > 0) {
      this.period = clamp(tau * DECIMATE, RATE / MAX_HZ, RATE / MIN_HZ);
      this.lastPeriod = this.period;
      this.quiet = 0;
      const height = Math.log2(RATE / this.period);
      if (!this.middle) this.middle = height;
      this.middle += height > this.middle ? this.middleStep : -this.middleStep;
      // Quick to find you, then slow enough that a question does not move it.
      this.middleStep = Math.max(0.0012, this.middleStep * 0.985);
      this.heard += HOP_SECONDS;
      this.sinceTold += HOP_SECONDS;
      if (this.heard > 3 && this.sinceTold > 2) {
        this.sinceTold = 0;
        this.port.postMessage({ type: "voice", hz: Math.round(Math.pow(2, this.middle)) });
      }
    } else if (++this.quiet > 1) {
      this.period = 0;
    }
    // A slow, aimless slide for the drunk and the dead.
    if (Math.abs(this.driftTo - this.drift) < 0.08) this.driftTo = this.random();
    this.drift += (this.driftTo - this.drift) * 0.012;
  }

  /** The low-passed input at a full-rate position, between samples. */
  lowAt(position) {
    const p = (position + LOW_DELAY) / DECIMATE;
    const i = Math.floor(p);
    const t = p - i;
    return this.low[i & LOW_MASK] * (1 - t) + this.low[(i + 1) & LOW_MASK] * t;
  }

  /**
   * Marks the next beat of the voice after the last one: about a period on,
   * where the wave looks most like it did there, leaning to its peak (so a
   * grain is centred on the beat, not beside it).
   */
  mark() {
    const last = (this.marks - 1) & 511;
    const from = this.markAt[last];
    const period = this.period;
    let at = from + UNVOICED_STEP;
    let voiced = 0;
    if (period > 0) {
      voiced = period;
      const newest = (this.lowCount - 2) * DECIMATE - LOW_DELAY;
      if (this.markPeriod[last] > 0) {
        const reach = period * 0.18;
        const back = Math.min(this.markPeriod[last], period);
        let best = -Infinity;
        let found = from + period;
        for (let offset = -reach; offset <= reach; offset += DECIMATE) {
          const candidate = from + period + offset;
          if (candidate + period * 0.25 > newest) break;
          let same = 0;
          let one = 1e-9;
          let two = 1e-9;
          for (let k = -back * 0.6; k <= back * 0.25; k += DECIMATE) {
            const a = this.lowAt(from + k);
            const b = this.lowAt(candidate + k);
            same += a * b;
            one += a * a;
            two += b * b;
          }
          const level = Math.sqrt(two / ((back * 0.85) / DECIMATE));
          const score = same / Math.sqrt(one * two)
            + 0.08 * clamp((this.sense * this.lowAt(candidate)) / (level + 1e-6), -2, 3)
            - 0.15 * Math.abs(offset / reach);
          if (score > best) {
            best = score;
            found = candidate;
          }
        }
        at = found;
      } else {
        // The voice starts here: find its first beat, and which way up it goes.
        let up = 0;
        let down = 0;
        let upAt = from + period;
        let downAt = upAt;
        for (let k = period * 0.5; k < period * 1.5; k += DECIMATE) {
          if (from + k > newest) break;
          const x = this.lowAt(from + k);
          if (x > up) {
            up = x;
            upAt = from + k;
          } else if (-x > down) {
            down = -x;
            downAt = from + k;
          }
        }
        this.sense = down > up ? -1 : 1;
        at = down > up ? downAt : upAt;
      }
    }
    const next = this.marks & 511;
    this.markAt[next] = Math.max(at, from + 32);
    this.markPeriod[next] = voiced;
    this.marks++;
  }

  /** The input between samples (4-point Hermite). */
  copy(centre, left, right, place, size, gain) {
    // `left` and `right` are the grain's halves on the input; on the way out
    // they are stretched by the size of the throat.
    const input = this.input;
    const output = this.output;
    const outLeft = left / size;
    const outRight = right / size;
    const first = Math.ceil(place - outLeft);
    const last = Math.floor(place + outRight);
    for (let i = first; i <= last; i++) {
      const offset = i - place;
      const share = offset < 0 ? offset / outLeft : offset / outRight;
      const p = centre + offset * size;
      const n = Math.floor(p);
      const t = p - n;
      const a = input[(n - 1) & MASK];
      const b = input[n & MASK];
      const c = input[(n + 1) & MASK];
      const d = input[(n + 2) & MASK];
      const c1 = 0.5 * (c - a);
      const c2 = a - 2.5 * b + 2 * c - 0.5 * d;
      const c3 = 0.5 * (d - a) + 1.5 * (b - c);
      output[i & MASK] += (((c3 * t + c2) * t + c1) * t + b) * (0.5 + 0.5 * Math.cos(Math.PI * share)) * gain;
    }
  }

  /** How the speaker's own throat compares with a man's: 1, up to a woman's 1.17. */
  ownSize() {
    if (!this.middle) return 1;
    const share = (this.middle - Math.log2(LOW_VOICE_HZ)) / Math.log2(HIGH_VOICE_HZ / LOW_VOICE_HZ);
    return Math.pow(HIGH_VOICE_SIZE, clamp(share, 0, 1.3));
  }

  /** Lays down one layer's grains up to `until`. */
  sing(layer, until, readFrom) {
    const fitted = this.target > 0;
    const own = fitted ? this.ownSize() : 1;
    const size = clamp((this.size * layer.size) / own, 0.55, 1.9);
    // Hiss is moved less than vowels: consonants stay easy to follow.
    const hissSize = Math.pow(size, 0.5);
    const middle = this.middle || Math.log2(130);
    const goal = (fitted ? Math.log2(this.target) : middle) + (this.pitch + layer.pitch) / 12;
    for (;;) {
      // The mark nearest this grain's place.
      let index = Math.max(layer.mark, this.marks - 500, 1);
      while (index + 1 < this.marks - 1 && Math.abs(this.markAt[(index + 1) & 511] - layer.at) <= Math.abs(this.markAt[index & 511] - layer.at)) index++;
      layer.mark = index;
      const here = this.markAt[index & 511];
      const period = this.markPeriod[index & 511];
      let left = here - this.markAt[(index - 1) & 511];
      let right = index + 1 < this.marks ? this.markAt[(index + 1) & 511] - here : left;
      if (period > 0) {
        left = Math.min(left, period * 1.25);
        right = Math.min(right, period * 1.25);
      }
      const grainSize = period > 0 ? size : hissSize;
      if (layer.at - Math.max(left, right) / grainSize > until) return;

      let step = UNVOICED_STEP;
      let gain = layer.gain;
      if (period > 0) {
        const height = Math.log2(RATE / period);
        let out = goal + (height - middle) * this.melody;
        if (this.flat > 0) out = Math.log2(this.flat) + (this.pitch + layer.pitch) / 12;
        if (layer.flat > 0) out = Math.log2(layer.flat) + this.pitch / 12;
        if (this.vibrato) out += (this.vibrato / 12) * Math.sin(2 * Math.PI * this.vibratoHz * this.time);
        if (this.sway) out += (this.sway / 12) * this.drift;
        step = clamp(RATE / Math.pow(2, out), 60, 1500);
        // As loud with the grains closer together or further apart.
        gain *= Math.sqrt((step * size) / period);
        if (this.growl) {
          // Every second beat held back, never quite evenly: the false cords of a growl.
          const turn = layer.count & 1 ? 1 : 0;
          gain *= 1 - this.growl * (turn ? 0.75 + 0.25 * this.random() : 0.12 * (1 + this.random()));
          if (turn) step *= 1 + this.growl * 0.07;
        }
        if (this.rasp) {
          step *= 1 + this.rasp * 0.11 * this.random();
          gain *= 1 + this.rasp * 0.4 * this.random();
        }
        gain *= 1 - this.whisper;
      } else {
        // Overlapping hiss that was resampled no longer adds up exactly.
        gain *= Math.sqrt(1 + Math.min(1, Math.abs(size - 1) * 6) * (grainSize / 0.75 - 1));
        gain *= 1 - this.whisper * 0.4;
      }
      const place = layer.at + layer.delay;
      // Never into what has already been read out.
      const room = (place - readFrom - 1) * grainSize;
      if (gain > 0.001 && room > 16) this.copy(here, Math.min(left, room), right, place, grainSize, gain);
      layer.count++;
      layer.at += step;
    }
  }

  /** Air instead of vocal cords: the same mouth shape, the phases thrown away. */
  breathe(until, readFrom) {
    const level = this.whisper + this.breath * 0.5;
    if (this.whisperAt < readFrom) this.whisperAt = readFrom + FFT;
    while (this.whisperAt - FFT / 2 < until) {
      const place = this.whisperAt;
      this.whisperAt += WHISPER_HOP;
      if (level < 0.004) continue;
      const re = this.re;
      const im = this.im;
      let energy = 0;
      for (let i = 0; i < FFT; i++) {
        re[i] = this.input[(place - FFT / 2 + i) & MASK] * this.hann[i];
        im[i] = 0;
        energy += re[i] * re[i];
      }
      if (energy < 1e-7) continue;
      fft(re, im, -1);
      const half = FFT / 2;
      for (let k = 0; k <= half; k++) this.magnitude[k] = Math.hypot(re[k], im[k]);
      const size = clamp(this.size / (this.target > 0 ? this.ownSize() : 1), 0.55, 1.9);
      re[0] = im[0] = re[half] = im[half] = 0;
      for (let k = 1; k < half; k++) {
        const from = k / size;
        const n = Math.floor(from);
        const t = from - n;
        const m = n + 1 <= half ? this.magnitude[n] * (1 - t) + this.magnitude[n + 1] * t : 0;
        // A whisper has none of the chest a voice has.
        const tilt = (k * k) / (k * k + 64) * Math.sqrt(1 + k / 22);
        const phase = Math.PI * this.random();
        re[k] = m * tilt * Math.cos(phase);
        im[k] = m * tilt * Math.sin(phase);
        re[FFT - k] = re[k];
        im[FFT - k] = -im[k];
      }
      fft(re, im, 1);
      const scale = (level * 0.85) / FFT;
      const start = Math.max(place - FFT / 2, readFrom);
      for (let i = start; i < place + FFT / 2; i++) {
        const j = i - place + FFT / 2;
        this.output[i & MASK] += re[j] * this.hann[j] * scale;
      }
    }
  }

  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    const output = outputs[0] && outputs[0][0];
    if (!output) return true;
    const frames = output.length;

    // 1. Take the input in, and keep the detector's copy up to date.
    for (let i = 0; i < frames; i++) {
      const x = input ? input[i] : 0;
      this.input[(this.written + i) & MASK] = x;
      const y = this.b0 * x + this.b1 * this.x1 + this.b0 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
      this.x2 = this.x1;
      this.x1 = x;
      this.y2 = this.y1;
      this.y1 = Math.abs(y) < 1e-15 ? 0 : y;
      if ((this.written + i) % DECIMATE === 0) {
        this.low[this.lowCount & LOW_MASK] = y;
        this.lowCount++;
        if (++this.sinceYin >= HOP) {
          this.sinceYin = 0;
          this.analyse();
        }
      }
    }
    this.written += frames;

    // 2. Mark the beats, as far as they can be told: the detector's window is
    // centred a little behind the newest sample, so marks wait for it.
    // As late as the grains allow, so a sound's first beats are not mistaken
    // for hiss and let through at your own pitch.
    for (;;) {
      const span = this.period > 0 ? this.period : UNVOICED_STEP;
      const wait = Math.max(span * 0.45 + 48, Math.min(MARK_WAIT, LATENCY - 3.5 * span));
      if (this.markAt[(this.marks - 1) & 511] + span + wait >= this.written) break;
      this.mark();
    }

    // 3. Lay down every grain that reaches into the block about to be read.
    const readFrom = this.written - frames - LATENCY;
    const readTo = readFrom + frames;
    for (const layer of this.layers) {
      if (layer.at < readFrom - RING / 4) layer.at = readFrom;
      this.sing(layer, readTo, readFrom);
    }
    this.breathe(readTo, readFrom);

    // 4. Read the block out, clearing it behind us for the next lap of the ring.
    for (let i = 0; i < frames; i++) {
      const index = (readFrom + i) & MASK;
      output[i] = readFrom + i >= 0 ? this.output[index] : 0;
      this.output[index] = 0;
    }
    return true;
  }
}

/** The leveller: how fast it listens, how far it goes, and where peaks stop. */
const LEVEL_SECONDS = 0.35;
const LEVEL_RANGE = 4;
const CEILING = 0.89;

/**
 * Keeps a changed voice as loud as your own. A growl, a cathedral or a
 * telephone all come out louder or softer than what went in, and by how much
 * depends on the voice; so the plain voice comes in beside the changed one
 * (inputs 0 and 1) and the changed one is brought to it, then kept from
 * clipping. It only learns while you talk, so echoes still die away.
 */
class VoiceLevelProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.plain = 0;
    this.changed = 0;
    this.gain = clamp(number(opts.gain, 1), 1 / LEVEL_RANGE, LEVEL_RANGE);
    this.start = this.gain;
    this.heard = 0;
    this.dip = 1;
    this.held = new Float32Array(128);
    // What is measured: the voice without its rumble, as the ear would weigh it.
    this.memory = [0, 0];
  }

  measure(samples, which) {
    let last = this.memory[which];
    let sum = 0;
    for (let i = 0; i < samples.length; i++) {
      last += (samples[i] - last) * 0.035;
      const x = samples[i] - last;
      sum += x * x;
    }
    this.memory[which] = last;
    return sum / samples.length;
  }

  process(inputs, outputs) {
    const plain = inputs[0] && inputs[0][0];
    const changed = inputs[1] && inputs[1][0];
    const output = outputs[0] && outputs[0][0];
    if (!output) return true;
    const frames = output.length;
    if (this.held.length !== frames) this.held = new Float32Array(frames);

    const before = this.gain;
    if (plain && changed) {
      const p = this.measure(plain, 0);
      const c = this.measure(changed, 1);
      if (p > 1e-5) {
        const seconds = frames / RATE;
        const share = 1 - Math.exp(-seconds / LEVEL_SECONDS);
        this.plain += (p - this.plain) * share;
        this.changed += (c - this.changed) * share;
        this.heard += seconds;
        if (this.heard > 0.25 && this.changed > 1e-9) {
          const goal = clamp(Math.sqrt(this.plain / this.changed), this.start / LEVEL_RANGE, this.start * LEVEL_RANGE);
          this.gain += (goal - this.gain) * (1 - Math.exp(-seconds / 0.25));
        }
      }
    }

    // One block held back, so the gain is already down when a peak arrives.
    let peak = 0;
    for (let i = 0; i < frames; i++) peak = Math.max(peak, Math.abs(changed ? changed[i] : 0));
    peak *= Math.max(before, this.gain);
    const need = peak > CEILING ? CEILING / peak : 1;
    const from = this.dip;
    const to = Math.min(need, this.lastNeed === undefined ? 1 : this.lastNeed, from + (1 - from) * 0.03);
    for (let i = 0; i < frames; i++) {
      const t = i / frames;
      const x = this.held[i] * (from + (to - from) * t);
      output[i] = x > 0.98 ? 0.98 : x < -0.98 ? -0.98 : x;
      this.held[i] = (changed ? changed[i] : 0) * (before + (this.gain - before) * t);
    }
    this.dip = to;
    this.lastNeed = need;
    return true;
  }
}

registerProcessor("voice-fx", VoiceFxProcessor);
registerProcessor("voice-level", VoiceLevelProcessor);
