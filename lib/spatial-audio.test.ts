import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SpatialAudioPlayback, TABLE_RADIUS, listenerOrientation, tableLayout, tableSeat,
  personalTableLayout, MAP_BOUNDS, MAP_SELF, MAX_SEAT_GAIN, MIN_SEAT_GAIN, IMPORTANT_VOLUME_BOOST, MAX_TABLE_PAN, ROOM_SEND, roomImpulse,
} from "../app/lib/spatial-audio";

vi.mock("../app/lib/devices", () => ({
  registerMedia: vi.fn(), unregisterMedia: vi.fn(), savedDevice: () => "",
}));
afterEach(() => vi.unstubAllGlobals());

describe("table seats", () => {
  it("keeps every voice distinct, in front, and audible in both ears for 1–30 remotes", () => {
    for (let count = 1; count <= 30; count++) {
      const seats = Array.from({ length: count }, (_, i) => tableSeat(i, count));
      expect(new Set(seats.map((s) => s.pan)).size).toBe(count);
      expect(seats.reduce((sum, s) => sum + s.pan, 0)).toBeCloseTo(0);
      for (const seat of seats) {
        expect(Math.abs(seat.pan)).toBeLessThan(MAX_TABLE_PAN);
        expect(seat.z).toBeLessThan(0);
        expect(Math.hypot(seat.x, seat.z)).toBeCloseTo(1.5);
      }
    }
  });
  it("reserves the centre for the designated host without duplicate pans", () => {
    for (let count = 2; count <= 15; count++) {
      const ids = Array.from({ length: count }, (_, i) => String(i));
      const seats = tableLayout(ids, "1");
      expect(seats.get("1")?.pan).toBe(0);
      expect(new Set([...seats.values()].map((s) => s.pan)).size).toBe(count);
    }
    expect(tableLayout([], "gone").size).toBe(0);
    expect(tableLayout(["a", "b"], "gone")).toEqual(tableLayout(["a", "b"]));
  });
});

function environment() {
  const elements: FakeAudio[] = [];
  const gains: ReturnType<typeof node>[] = [];
  const sources: ReturnType<typeof node>[] = [];
  const panners: ReturnType<typeof node>[] = [];
  const param = () => ({ value: 0, cancelAndHoldAtTime: vi.fn(), cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() });
  function node() { return { connect: vi.fn(function(this: unknown, next: unknown) { return next; }), disconnect: vi.fn(), channelCount: 2, channelCountMode: "clamped-max", gain: param(), pan: param(), positionX: param(), positionY: param(), positionZ: param(), panningModel: "equalpower", distanceModel: "inverse", refDistance: 1, maxDistance: 10000, rolloffFactor: 1 }; }
  const listener = { forwardX: param(), forwardY: param(), forwardZ: param(), upX: param(), upY: param(), upZ: param() };
  const hrtf: ReturnType<typeof node>[] = [];
  class FakeAudio {
    autoplay = false; muted = false; volume = 1; srcObject: unknown;
    play = vi.fn(async () => {}); pause = vi.fn();
    constructor() { elements.push(this); }
  }
  class FakeContext {
    state = "running"; currentTime = 0; destination = {}; onstatechange: (() => void) | null = null;
    resume = vi.fn(async () => {}); close = vi.fn(async () => {});
    createMediaStreamSource() { const n = node(); sources.push(n); return n; }
    createStereoPanner() { const n = node(); panners.push(n); return n; }
    createPanner() { const n = node(); hrtf.push(n); return n; }
    listener = listener;
    createGain() { const n = node(); gains.push(n); return n; }
  }
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("AudioContext", FakeContext);
  return { elements, gains, sources, panners, hrtf, listener };
}

it("has a single audible path, immediate bypass, deafen and clean teardown", async () => {
  const { elements, gains, sources } = environment();
  const playback = new SpatialAudioPlayback();
  const stream = { stop: vi.fn() } as unknown as MediaStream;
  const input = { key: "a", stream, volume: 0.7, muted: false, pan: -0.4 };
  playback.update([input], true);
  await Promise.resolve();
  expect(elements[0].muted).toBe(true);
  expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(0.7, 0, 0.025);
  playback.update([{ ...input, muted: true }], true);
  expect(gains[0].gain.value).toBe(0);
  expect(elements[0].muted).toBe(true);
  playback.update([input], false);
  expect(gains[0].gain.value).toBe(0);
  expect(elements[0].muted).toBe(false);
  expect(elements[0].volume).toBe(0.7);
  playback.update([], false);
  expect(sources[0].disconnect).toHaveBeenCalled();
  expect(elements[0].srcObject).toBeNull();
  playback.dispose();
});

it("plays normally when Web Audio construction fails, and bypasses non-voice streams", () => {
  const { elements, sources } = environment();
  vi.stubGlobal("AudioContext", class { constructor() { throw new Error("unavailable"); } });
  const playback = new SpatialAudioPlayback();
  playback.update([{ key: "music", stream: {} as MediaStream, volume: 1, muted: false, pan: null }], true);
  expect(elements[0].muted).toBe(false);
  expect(sources).toHaveLength(0);
  playback.dispose();
});

it("starts everyone at the automatic seats at their normal level", () => {
  const seats = personalTableLayout(["a", "b", "dm"], "dm", {});
  for (const [id, auto] of tableLayout(["a", "b", "dm"], "dm")) {
    const seat = seats.get(id)!;
    expect(seat.x).toBeCloseTo(auto.x);
    expect(seat.z).toBeCloseTo(auto.z);
    expect(seat.gain).toBeCloseTo(1);
  }
});

it("hears a dragged voice from where it sits, louder when closer", () => {
  const near = personalTableLayout(["a"], "", { a: { x: MAP_SELF.x - 0.3, y: MAP_SELF.y } }).get("a")!;
  expect(near.x).toBeCloseTo(-TABLE_RADIUS);
  expect(near.pan).toBeCloseTo(-MAX_TABLE_PAN);
  expect(near.gain).toBeGreaterThan(1);
  const behind = personalTableLayout(["a"], "", { a: { x: MAP_SELF.x, y: 1 } }, { x: 0, y: -1 }).get("a")!;
  expect(behind.z).toBeCloseTo(TABLE_RADIUS);
  expect(behind.gain).toBeLessThan(1);
});

it("turns the room around you when you move yourself", () => {
  const moved = { a: { x: 0, y: 0 } };
  expect(personalTableLayout(["a"], "", moved, { x: -0.5, y: 0 }).get("a")!.pan).toBeGreaterThan(0);
  expect(personalTableLayout(["a"], "", moved, { x: 0.5, y: 0 }).get("a")!.pan).toBeLessThan(0);
});

it("keeps bad or stacked positions usable", () => {
  const seats = personalTableLayout(["a", "b"], "", { a: { x: -20, y: NaN }, b: MAP_SELF });
  expect(seats.get("a")!.at).toEqual({ x: -MAP_BOUNDS.x, y: 0 });
  expect(seats.get("a")!.gain).toBeGreaterThanOrEqual(MIN_SEAT_GAIN);
  expect(seats.get("b")!.pan).toBe(0);
  expect(seats.get("b")!.gain).toBe(MAX_SEAT_GAIN);
});

it("centres and boosts important voices even with table mode off, then restores their seat", () => {
  const { elements, gains, panners } = environment();
  const playback = new SpatialAudioPlayback();
  const input = { key: "a", stream: {} as MediaStream, volume: 1, muted: false, pan: -0.4, important: true };
  playback.update([input], false);
  expect(elements[0].muted).toBe(true);
  expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(IMPORTANT_VOLUME_BOOST, 0, 0.025);
  expect(panners[0].pan.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, 0.06);
  expect(panners[0].channelCount).toBe(1);
  expect(panners[0].channelCountMode).toBe("explicit");
  playback.update([{ ...input, muted: true }], false);
  expect(gains[0].gain.value).toBe(0);
  expect(elements[0].muted).toBe(true);
  playback.update([{ ...input, important: false }], true);
  expect(panners[0].pan.setTargetAtTime).toHaveBeenLastCalledWith(-0.4, 0, 0.06);
  expect(panners[0].channelCount).toBe(2);
  expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 0, 0.025);
  playback.update([{ ...input, important: false }], false);
  expect(gains[0].gain.value).toBe(0);
  expect(elements[0].muted).toBe(false);
  playback.dispose();
});

it("boosts a voice past 100% through Web Audio, and hands it back to the element below", async () => {
  const { elements, gains, panners } = environment();
  const playback = new SpatialAudioPlayback();
  const input = { key: "a", stream: {} as MediaStream, volume: 1.6, muted: false, pan: -0.4 };
  playback.update([input], false);
  await Promise.resolve();
  expect(panners).toHaveLength(0);
  expect(elements[0].muted).toBe(true);
  expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(1.6, 0, 0.025);
  playback.update([{ ...input, volume: 5 }], false);
  expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(2, 0, 0.025);
  playback.update([{ ...input, volume: 0.5 }], false);
  expect(gains[0].gain.value).toBe(0);
  expect(elements[0].muted).toBe(false);
  expect(elements[0].volume).toBe(0.5);
  // Table mode swaps the boost for a panned path at the same level.
  playback.update([input], true);
  expect(panners).toHaveLength(1);
  expect(gains[1].gain.setTargetAtTime).toHaveBeenLastCalledWith(1.6, 0, 0.025);
  playback.dispose();
});

it("turns a voice down through Web Audio where the element ignores volume (iOS)", async () => {
  const { elements, gains } = environment();
  // WebKit on iOS: volume is read-only and always reads back 1.
  const Base = (globalThis as unknown as { Audio: new () => object }).Audio;
  vi.stubGlobal("Audio", class extends Base {
    constructor() {
      super();
      Object.defineProperty(this, "volume", { get: () => 1, set: () => undefined });
    }
  });
  vi.resetModules();
  const { SpatialAudioPlayback: Fresh } = await import("../app/lib/spatial-audio");
  const playback = new Fresh();
  const input = { key: "bot:music", stream: {} as MediaStream, volume: 0.25, muted: false, pan: null };
  playback.update([input], false);
  await Promise.resolve();
  expect(elements.at(-1)!.muted).toBe(true);
  expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(0.25, 0, 0.025);
  // Full volume needs no gain, so the element plays it again.
  playback.update([{ ...input, volume: 1 }], false);
  expect(gains[0].gain.value).toBe(0);
  expect(elements.at(-1)!.muted).toBe(false);
  playback.dispose();
});

it("turns the listener rather than the table, keeping the seats orthonormal", () => {
  const ahead = listenerOrientation({ yaw: 0, pitch: 0, roll: 0 });
  expect(ahead.forward.z).toBeCloseTo(-1);
  expect(ahead.up.y).toBeCloseTo(1);
  // Looking a quarter turn left points the listener at whoever sits on their left.
  const left = listenerOrientation({ yaw: Math.PI / 2, pitch: 0, roll: 0 });
  expect(left.forward.x).toBeCloseTo(-1);
  expect(left.forward.z).toBeCloseTo(0);
  const up = listenerOrientation({ yaw: 0, pitch: Math.PI / 2, roll: 0 });
  expect(up.forward.y).toBeCloseTo(1);
  for (const pose of [{ yaw: 0.7, pitch: -0.4, roll: 0.9 }, { yaw: -2.6, pitch: 1.1, roll: -0.3 }]) {
    const { forward, up: upward } = listenerOrientation(pose);
    expect(Math.hypot(forward.x, forward.y, forward.z)).toBeCloseTo(1);
    expect(Math.hypot(upward.x, upward.y, upward.z)).toBeCloseTo(1);
    expect(forward.x * upward.x + forward.y * upward.y + forward.z * upward.z).toBeCloseTo(0);
  }
});

it("swaps stereo panning for head-tracked HRTF and back again", () => {
  const { panners, hrtf, listener, sources, gains } = environment();
  const playback = new SpatialAudioPlayback();
  const seat = { x: -1.06, y: 0, z: -1.06 };
  const input = { key: "a", stream: {} as MediaStream, volume: 1, muted: false, pan: -0.45, seat };
  playback.update([input], true);
  expect(panners).toHaveLength(1);
  expect(hrtf).toHaveLength(0);

  playback.setHeadPose({ yaw: 0, pitch: 0, roll: 0 });
  // The stereo panner is replaced, but the stream's source node is reused.
  expect(hrtf).toHaveLength(1);
  expect(sources).toHaveLength(1);
  expect(panners[0].disconnect).toHaveBeenCalled();
  expect(hrtf[0].panningModel).toBe("HRTF");
  expect(hrtf[0].refDistance).toBe(TABLE_RADIUS);
  expect(hrtf[0].positionX.setTargetAtTime).toHaveBeenLastCalledWith(seat.x, 0, expect.any(Number));
  expect(listener.forwardZ.setTargetAtTime).toHaveBeenLastCalledWith(-1, 0, expect.any(Number));
  expect(gains.at(-1)?.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 0, 0.025);

  // Looking left leaves the seat alone and turns the listener towards it instead.
  playback.setHeadPose({ yaw: Math.PI / 2, pitch: 0, roll: 0 });
  expect(hrtf).toHaveLength(1);
  expect(hrtf[0].positionX.setTargetAtTime).toHaveBeenLastCalledWith(seat.x, 0, expect.any(Number));
  expect(listener.forwardX.setTargetAtTime.mock.lastCall?.[0]).toBeCloseTo(-1);

  playback.setHeadPose(null);
  expect(panners).toHaveLength(2);
  expect(hrtf[0].disconnect).toHaveBeenCalled();
  expect(panners[1].pan.setTargetAtTime).toHaveBeenLastCalledWith(-0.45, 0, 0.06);
  playback.dispose();
});

it("gives only the nearest dozen voices the binaural panner in a crowd", () => {
  const { hrtf, panners } = environment();
  const playback = new SpatialAudioPlayback();
  const inputs = Array.from({ length: 30 }, (_, i) => ({
    key: `p${i}`, stream: {} as MediaStream, volume: 1, muted: false, pan: 0, seat: { x: i + 1, y: 0, z: 0 },
  }));
  playback.setHeadPose({ yaw: 0, pitch: 0, roll: 0 });
  playback.update(inputs, true);
  expect(hrtf).toHaveLength(12);
  expect(panners).toHaveLength(18);
  playback.dispose();
});

it("keeps an important voice in front of the listener's face as they turn", () => {
  const { hrtf } = environment();
  const playback = new SpatialAudioPlayback();
  const input = { key: "a", stream: {} as MediaStream, volume: 1, muted: false, pan: -0.5, seat: { x: -1.06, y: 0, z: -1.06 }, important: true };
  playback.update([input], true);
  playback.setHeadPose({ yaw: Math.PI / 2, pitch: 0, roll: 0 });
  expect(hrtf[0].positionX.setTargetAtTime.mock.lastCall?.[0]).toBeCloseTo(-TABLE_RADIUS);
  expect(hrtf[0].positionZ.setTargetAtTime.mock.lastCall?.[0]).toBeCloseTo(0);
  playback.dispose();
});

it("gives headphone listeners HRTF and a shared room without head tracking, at unity level", () => {
  const env = environment();
  const convolvers: Array<{ buffer: unknown; connect: ReturnType<typeof vi.fn> }> = [];
  const compressors: unknown[] = [];
  const Base = (globalThis as unknown as { AudioContext: new () => object }).AudioContext;
  const param = () => ({ value: 0 });
  vi.stubGlobal("AudioContext", class extends Base {
    sampleRate = 8000;
    createBuffer(channels: number, length: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { getChannelData: (c: number) => data[c] };
    }
    createConvolver() {
      const c = { buffer: null as unknown, connect: vi.fn((n: unknown) => n), disconnect: vi.fn() };
      convolvers.push(c); return c;
    }
    createDynamicsCompressor() {
      const c = { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), connect: vi.fn((n: unknown) => n), disconnect: vi.fn() };
      compressors.push(c); return c;
    }
  });
  const playback = new SpatialAudioPlayback();
  playback.setHeadphones(true);
  const a = { key: "a", stream: {} as MediaStream, volume: 1, muted: false, pan: -0.4, seat: { x: -1, y: 0, z: -1 } };
  const b = { ...a, key: "b", stream: {} as MediaStream, pan: 0.4, seat: { x: 1, y: 0, z: -1 } };
  playback.update([a, b], true);
  expect(env.hrtf).toHaveLength(2);
  expect(env.panners).toHaveLength(0);
  // No compressor: its make-up gain would make this path louder than the
  // plain element the same voice falls back to.
  expect(compressors).toHaveLength(0);
  // One reverb for the whole table, fed by every voice.
  expect(convolvers).toHaveLength(1);
  const send = env.gains.find((g) => g.gain.value === ROOM_SEND);
  expect(send).toBeDefined();
  expect(env.gains.filter((g) => g.connect.mock.calls.some(([n]) => n === send))).toHaveLength(2);

  playback.setHeadphones(false);
  expect(env.panners).toHaveLength(2);
  playback.dispose();
});

it("builds a decaying, decorrelated room impulse", () => {
  const data = [new Float32Array(4800), new Float32Array(4800)];
  const context = { sampleRate: 8000, createBuffer: () => ({ getChannelData: (c: number) => data[c] }) } as unknown as BaseAudioContext;
  roomImpulse(context);
  expect(data[0].slice(0, 90).every((v) => v === 0)).toBe(true);
  const energy = (from: number, to: number) => data[0].slice(from, to).reduce((sum, v) => sum + v * v, 0);
  expect(energy(100, 600)).toBeGreaterThan(energy(3000, 3500) * 100);
  expect(data[0].some((v, i) => v !== data[1][i])).toBe(true);
});

it("dulls a voice at table level without table mode, and hands it back to the element after", async () => {
  const { elements, gains } = environment();
  const filters: { type: string; frequency: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> } }[] = [];
  const Base = AudioContext as unknown as new () => object;
  vi.stubGlobal("AudioContext", class extends Base {
    createBiquadFilter() {
      const filter = {
        type: "", Q: { value: 0 }, connect: (next: unknown) => next, disconnect: vi.fn(),
        frequency: { value: 0, cancelAndHoldAtTime: vi.fn(), cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() },
      };
      filters.push(filter);
      return filter;
    }
  });
  const playback = new SpatialAudioPlayback();
  const input = { key: "a", stream: {} as MediaStream, volume: 0.43, muted: false, pan: null, cutoff: 6500 };
  playback.update([input], false);
  await Promise.resolve();
  expect(filters).toHaveLength(1);
  expect(filters[0].type).toBe("lowpass");
  expect(filters[0].frequency.setTargetAtTime).toHaveBeenLastCalledWith(6500, 0, 0.08);
  expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(0.43, 0, 0.025);
  // One path only: the element must not play the same voice underneath.
  expect(elements[0].muted).toBe(true);
  playback.update([{ ...input, volume: 1, cutoff: undefined }], false);
  expect(elements[0].muted).toBe(false);
  expect(elements[0].volume).toBe(1);
  playback.dispose();
});
