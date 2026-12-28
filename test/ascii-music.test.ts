import { describe, expect, it } from "vitest";
import { ASCII_BANDS, AsciiMusic, type AsciiMusicFrame } from "@/app/lib/ascii-music";

interface Sound { kick?: number; bass?: number; mids?: number; highs?: number }

/** A frame of made-up sound: a thump in the lows over a steady bed, as the browser's analyser would show it. */
function bandsOf({ kick = 0, bass = 0, mids = 0, highs = 0 }: Sound): Float32Array {
  return Float32Array.from({ length: ASCII_BANDS }, (_, i) => (i < 6 ? Math.max(bass, kick) : i < 20 ? mids : highs));
}

/** A kick every beat, dying away quickly. */
const thump = (t: number, bpm: number) => Math.exp(-(t % (60 / bpm)) / 0.09);

/** Runs `seconds` of sound from `from` through it at 60 frames a second. */
function play(music: AsciiMusic, from: number, seconds: number, sound: (t: number) => Sound | null, options: { playing?: boolean; fps?: number } = {}) {
  const dt = 1 / (options.fps ?? 60);
  const frames: AsciiMusicFrame[] = [];
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    const t = from + i * dt;
    const heard = sound(t);
    // The spectrum is reused from frame to frame; keep this frame's.
    const frame = music.step(t, dt, heard && bandsOf(heard), null, options.playing ?? true);
    frames.push({ ...frame, spectrum: frame.spectrum?.slice() ?? null });
  }
  return frames;
}

const song = (bpm: number) => (t: number): Sound => ({ kick: 0.35 + 0.5 * thump(t, bpm), bass: 0.35, mids: 0.5, highs: 0.35 });
const hits = (frames: AsciiMusicFrame[]) => frames.filter((f) => f.kickHit === 1).length;

describe("the kicks and the tempo", () => {
  for (const bpm of [90, 120, 140]) {
    for (const fps of [30, 60, 144]) {
      it(`hears ${bpm} at ${fps} frames a second, one hit a kick`, () => {
        const music = new AsciiMusic();
        const frames = play(music, 0, 16, song(bpm), { fps });
        expect(music.sure).toBe(true);
        expect(Math.abs(music.bpm - bpm)).toBeLessThan(1.5);
        const later = frames.filter((f) => f.t >= 6);
        const kicks = Math.round((10 * bpm) / 60);
        expect(Math.abs(hits(later) - kicks)).toBeLessThanOrEqual(1);
      });
    }
  }

  it("lands the beat on the kick", () => {
    const frames = play(new AsciiMusic(), 0.21, 24, song(128));
    const off = frames.filter((f) => f.t > 16 && f.kickHit === 1).map((f) => Math.abs(f.beat - Math.round(f.beat)));
    expect(off.length).toBeGreaterThan(10);
    expect(Math.max(...off)).toBeLessThan(0.12);
  });

  it("assumes 120 until it has heard enough", () => {
    const music = new AsciiMusic();
    play(music, 0, 2, song(140));
    expect(music.bpm).toBe(120);
    expect(music.sure).toBe(false);
  });

  it("never runs the beat backwards, through a change of tempo, silence, a pause and music it can't hear", () => {
    const music = new AsciiMusic();
    const frames = [
      ...play(music, 0, 12, song(100)),
      ...play(music, 12, 14, song(141)),
      ...play(music, 26, 4, () => ({})),
      ...play(music, 30, 4, () => null, { playing: false }),
      ...play(music, 34, 6, () => null),
      ...play(music, 40, 12, song(87)),
    ];
    for (let i = 1; i < frames.length; i++) {
      const step = frames[i].beat - frames[i - 1].beat;
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(0.1);
    }
  });

  it("keeps every level between 0 and 1", () => {
    for (const f of play(new AsciiMusic(), 0, 10, song(120))) {
      for (const v of [f.kick, f.snare, f.bass, f.vocals, f.melody, f.level, f.energy, f.kickHit, f.snareHit, f.build, ...(f.spectrum ?? [])]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("the parts of a song", () => {
  it("goes idle in silence and when nothing plays", () => {
    const music = new AsciiMusic();
    expect(play(music, 0, 10, song(120)).at(-1)!.live).toBe(true);
    const quiet = play(music, 10, 4, () => ({})).at(-1)!;
    expect(quiet.section).toBe("idle");
    expect(quiet.live).toBe(false);
    expect(quiet.sinceDrop).toBe(Infinity);
    play(music, 14, 10, song(120));
    expect(play(music, 24, 1, () => null, { playing: false }).at(-1)!.section).toBe("idle");
  });

  it("starts with an intro, settles into a groove and stays there", () => {
    const frames = play(new AsciiMusic(), 0, 40, song(124));
    const order = frames.map((f) => f.section).filter((s, i, all) => s !== all[i - 1]);
    expect(order.filter((s) => s !== "idle")).toEqual(["intro", "groove"]);
  });

  it("calls a slam after a quiet stretch a drop, once, and counts from it", () => {
    const music = new AsciiMusic();
    play(music, 0, 16, song(120));
    const calm = play(music, 16, 8, () => ({ bass: 0.1, mids: 0.4, highs: 0.2 }));
    expect(calm.at(-1)!.section).toBe("breakdown");
    const after = play(music, 24, 10, song(120));
    const first = after.findIndex((f) => f.section === "drop");
    expect(first).toBeGreaterThanOrEqual(0);
    expect(after[first].t).toBeLessThan(24.6);
    expect(after[first].sinceDrop).toBe(0);
    expect(after.filter((f) => f.sinceDrop === 0)).toHaveLength(1);
    expect(after.at(-1)!.section).toBe("drop");
    expect(after.at(-1)!.sinceDrop).toBeCloseTo(after.at(-1)!.t - after[first].t, 1);
    expect(play(music, 34, 10, song(120)).at(-1)!.section).toBe("groove");
  });

  it("hears a build in a rise without the lows", () => {
    const music = new AsciiMusic();
    play(music, 0, 16, song(120));
    play(music, 16, 6, () => ({ bass: 0.1, mids: 0.3, highs: 0.1 }));
    const rise = play(music, 22, 8, (t) => ({ bass: 0.1, mids: 0.3 + (t - 22) * 0.06, highs: 0.1 + (t - 22) * 0.08 }));
    expect(rise.at(-1)!.section).toBe("build");
    expect(rise.at(-1)!.build).toBeGreaterThan(0.3);
    expect(play(music, 30, 2, song(120)).at(-1)!.section).toBe("drop");
  });

  it("does not call a missing kick or two a breakdown", () => {
    const music = new AsciiMusic();
    play(music, 0, 12, song(120));
    const frames = play(music, 12, 20, (t) => (t % 8 > 7 ? { ...song(120)(t), kick: 0 } : song(120)(t)));
    expect(new Set(frames.map((f) => f.section))).toEqual(new Set(["groove"]));
  });
});

describe("music this browser can't hear", () => {
  it("makes a groove of its own at 120", () => {
    const music = new AsciiMusic();
    const frames = play(music, 0, 10, () => null);
    const last = frames.at(-1)!;
    expect(last.live).toBe(true);
    expect(last.section).toBe("groove");
    expect(last.beat).toBeCloseTo(20, 0);
    expect(last.sinceDrop).toBe(Infinity);
    expect(last.spectrum!.some((v) => v > 0.1)).toBe(true);
  });

  it("rides out the tap reconnecting", () => {
    const music = new AsciiMusic();
    play(music, 0, 14, song(140));
    const gap = play(music, 14, 0.8, () => null);
    expect(new Set(gap.map((f) => f.section))).toEqual(new Set(["groove"]));
    play(music, 14.8, 1, song(140));
    expect(Math.abs(music.bpm - 140)).toBeLessThan(2);
  });
});
