import { describe, expect, it } from "vitest";
import { DECODED, pitchFrames, STEP_SAMPLES, VoiceStream, WINDOW, type Networks } from "../app/lib/ai-voice/worker/stream";

/** Stands in for the models: hears `hz`, and says back the hum it was given. */
function pretend(hz: number) {
  const seen: Array<{ phone: number; pitch: number; hum: Float32Array }> = [];
  const nets: Networks = {
    feat: async () => new Float32Array((WINDOW / 2) * 768),
    pitch: async () => ({ hz: new Float32Array(51).fill(hz), sure: new Float32Array(51).fill(hz ? 1 : 0) }),
    voice: async (input) => {
      seen.push({ phone: input.phone.length, pitch: Number(input.pitch[WINDOW - 1]), hum: input.hum.slice() });
      return input.hum.slice();
    },
  };
  return { nets, seen };
}

const tone = (step: number, hz = 120) =>
  Float32Array.from({ length: STEP_SAMPLES }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * (step * STEP_SAMPLES + i)) / 48000));

describe("an AI voice's stream", () => {
  it("gives back as much sound as it gets, without a break between the steps", async () => {
    const { nets, seen } = pretend(120);
    const stream = new VoiceStream({ who: new Float32Array(256), hz: 215 }, 120);
    const out: number[] = [];
    for (let i = 0; i < 12; i++) {
      const { audio } = await stream.step(tone(i), nets);
      expect(audio.length).toBe(STEP_SAMPLES);
      if (i >= 8) out.push(...audio);
    }
    expect(seen[0].hum.length).toBe(DECODED * 480);
    // A 215 Hz tone at 0.1 moves at most 0.003 a sample; a click would be far more.
    let jump = 0;
    let peak = 0;
    for (let i = 1; i < out.length; i++) {
      jump = Math.max(jump, Math.abs(out[i] - out[i - 1]));
      peak = Math.max(peak, Math.abs(out[i]));
    }
    expect(jump / peak).toBeLessThan(0.25);
    expect(stream.ownHz).toBeCloseTo(120, 0);
  });

  it("stays silent, and leaves the graphics card alone, while nobody speaks", async () => {
    const { nets, seen } = pretend(0);
    const stream = new VoiceStream({ who: new Float32Array(256), hz: 215 });
    const { audio, quiet } = await stream.step(new Float32Array(STEP_SAMPLES), nets);
    expect(quiet).toBe(true);
    expect(seen).toHaveLength(0);
    expect(audio.every((v) => v === 0)).toBe(true);
  });

  it("does not slide through an octave jump, and knows when there is no note", () => {
    const hz = Float32Array.of(100, 100, 200, 200);
    const frames = pitchFrames(hz, Float32Array.of(1, 1, 1, 0), 5);
    for (const value of frames.subarray(0, 4)) expect([100, 200]).toContain(Math.round(value));
    expect(Number.isNaN(pitchFrames(hz, new Float32Array(4), 2)[0])).toBe(true);
  });
});
