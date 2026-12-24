import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * The voice changer's engine (`public/voice-fx-worklet.js`), loaded into a
 * sandbox the same way as the tuner in `tune-worklet.test.ts`.
 */

const RATE = 48000;
const QUANTUM = 128;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const processors: Record<string, any> = {};

beforeAll(() => {
  const sandbox: Record<string, unknown> = {
    Math,
    Number,
    Float32Array,
    Float64Array,
    AudioWorkletProcessor: class {
      port = { postMessage() {}, onmessage: null };
    },
    registerProcessor: (name: string, cls: unknown) => {
      processors[name] = cls;
    },
  };
  createContext(sandbox);
  runInContext(readFileSync(join(import.meta.dirname, "..", "public/voice-fx-worklet.js"), "utf8"), sandbox);
});

/** A buzz through one resonance: a note with a "mouth" around `formant` Hz. */
function vowel(hz: number, formant: number, seconds: number): Float32Array {
  const out = new Float32Array(Math.floor((seconds * RATE) / QUANTUM) * QUANTUM);
  const r = Math.exp((-Math.PI * 120) / RATE);
  const a1 = 2 * r * Math.cos((2 * Math.PI * formant) / RATE);
  let y1 = 0;
  let y2 = 0;
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    phase += hz / RATE;
    const pulse = phase >= 1 ? 1 : 0;
    if (pulse) phase -= 1;
    const y = pulse + a1 * y1 - r * r * y2;
    y2 = y1;
    y1 = y;
    out[i] = y * 0.1;
  }
  return out;
}

function render(input: Float32Array, voice: object, later?: object): Float32Array {
  const processor = new processors["voice-fx"]({ processorOptions: { voice } });
  const output = new Float32Array(input.length);
  for (let i = 0; i < input.length; i += QUANTUM) {
    if (later && i === Math.floor(input.length / 2 / QUANTUM) * QUANTUM) processor.port.onmessage({ data: { voice: later } });
    const block = new Float32Array(QUANTUM);
    processor.process([[input.subarray(i, i + QUANTUM)]], [[block]]);
    output.set(block, i);
  }
  return output;
}

/** Strength of one frequency in the last half second. */
function at(signal: Float32Array, hz: number): number {
  let re = 0;
  let im = 0;
  const n = RATE / 2;
  const from = signal.length - n;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    re += signal[from + i] * w * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += signal[from + i] * w * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return Math.hypot(re, im) / n;
}

/** The note, by autocorrelation. */
function pitch(signal: Float32Array): number {
  const from = signal.length - 9600;
  let best = 0;
  let lagAt = 0;
  for (let lag = 100; lag < 900; lag++) {
    let sum = 0;
    for (let i = 0; i < 4800; i++) sum += signal[from + i] * signal[from + i + lag];
    // Clearly better, or twice the beat would do as well as the beat.
    if (sum > best * 1.1) {
      best = sum;
      lagAt = lag;
    }
  }
  return RATE / lagAt;
}

const strongest = (signal: Float32Array, note: number, low: number, high: number) => {
  let best = 0;
  let where = 0;
  for (let k = Math.ceil(low / note); k * note <= high; k++) {
    const level = at(signal, k * note);
    if (level > best) {
      best = level;
      where = k * note;
    }
  }
  return where;
};

describe("voice changer engine", () => {
  it("lets a voice through as it is when nothing is asked", () => {
    const input = vowel(120, 700, 1.5);
    const output = render(input, {});
    // Where each beat lands may sit up to half a beat off, so find the best fit.
    let best = Infinity;
    for (let delay = 1920 - 220; delay <= 1920 + 220; delay++) {
      let error = 0;
      let energy = 0;
      for (let i = RATE; i < RATE + 9600; i++) {
        error += (output[i] - input[i - delay]) ** 2;
        energy += input[i - delay] ** 2;
      }
      best = Math.min(best, error / energy);
    }
    expect(best).toBeLessThan(0.02);
  });

  it("brings any voice to the pitch a preset asks for", () => {
    for (const hz of [100, 150, 220]) {
      const out = pitch(render(vowel(hz, 700, 2), { target: 200, size: 1 }));
      expect(Math.abs(12 * Math.log2(out / 200))).toBeLessThan(0.7);
    }
  });

  it("moves the throat without moving the pitch, and the other way round", () => {
    const input = vowel(100, 1000, 2);
    const small = render(input, { size: 1.3 });
    expect(Math.abs(pitch(small) - 100)).toBeLessThan(2);
    expect(strongest(small, 100, 600, 2000)).toBeGreaterThanOrEqual(1200);
    const high = render(input, { pitch: 5 });
    const note = 100 * Math.pow(2, 5 / 12);
    expect(Math.abs(pitch(high) - note)).toBeLessThan(3);
    expect(Math.abs(strongest(high, note, 600, 2000) - 1000)).toBeLessThan(140);
  });

  it("stays finite and quiet: silence in, silence out, whatever the voice", async () => {
    const { VOICE_PRESETS, engineFor } = await import("../app/lib/voice-presets");
    const silence = new Float32Array(QUANTUM * 60);
    const input = vowel(130, 700, 0.3);
    for (const preset of VOICE_PRESETS) {
      const voice = engineFor(preset);
      if (!voice) continue;
      expect(render(silence, voice).every((x) => x === 0), preset.id).toBe(true);
      expect(render(input, voice, engineFor(preset, { pitch: 12, body: -100, strength: 200 })!).every((x) => Number.isFinite(x) && Math.abs(x) < 8), preset.id).toBe(true);
    }
  });
});

describe("voice changer leveller", () => {
  it("brings a changed voice to your own loudness and keeps peaks in", () => {
    const processor = new processors["voice-level"]({});
    const plain = vowel(120, 700, 2);
    let sum = 0;
    let own = 0;
    let peak = 0;
    for (let i = 0; i < plain.length; i += QUANTUM) {
      const dry = plain.subarray(i, i + QUANTUM);
      const block = new Float32Array(QUANTUM);
      processor.process([[dry], [dry.map((x) => x * 0.4)]], [[block]]);
      for (let j = 0; j < QUANTUM; j++) {
        peak = Math.max(peak, Math.abs(block[j]));
        if (i > plain.length / 2) {
          sum += block[j] ** 2;
          own += dry[j] ** 2;
        }
      }
    }
    expect(Math.abs(10 * Math.log10(sum / own))).toBeLessThan(1.5);
    expect(peak).toBeLessThanOrEqual(0.98);
  });
});
