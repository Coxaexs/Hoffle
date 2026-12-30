// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VoiceParticipant } from "@/lib/protocol";
import { tableGain } from "@/lib/side-talk";

const update = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/spatial-audio", async (original) => ({
  ...(await original<typeof import("@/app/lib/spatial-audio")>()),
  SpatialAudioPlayback: class {
    update = update;
    setHeadphones() {} setRoomShape() {} dispose() {} outputLatency() { return null; } tapStream() { return null; }
  },
}));
import { RemoteVoiceAudio } from "@/app/components/remote-voice-audio";

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }); update.mockClear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const stream = (id: string) => ({ id, getAudioTracks: () => [{ readyState: "live", enabled: true }], getVideoTracks: () => [] }) as unknown as MediaStream;
const person = (id: string, more: Partial<VoiceParticipant> = {}) =>
  ({ connectionId: id, id: `u-${id}`, username: id, displayName: id, muted: false, deafened: false, ...more }) as VoiceParticipant;

it("fades the table down and back, and leaves the side talk, music and important voices alone", () => {
  const people = [person("me"), person("ali"), person("c"), person("boss", { important: true }), person("dj", { id: "bot:music", bot: true })];
  const streams = people.slice(1).map((p) => ({ connectionId: p.connectionId, stream: stream(p.connectionId) }));
  const props = {
    streams, participants: people, listenerId: "me", enabled: false, hostId: "", seatOrder: [], seatPositions: {}, selfPosition: { x: 0, y: 0 },
    deafened: false, headTracking: false, preferenceFor: () => ({ volume: 1, muted: false }), quietLevel: 0.6,
  };
  const heard = () => Object.fromEntries(update.mock.calls.at(-1)![0].map((input: { key: string; volume: number; cutoff?: number }) => [input.key.split(":")[0], input]));
  const { rerender } = render(<RemoteVoiceAudio {...props} />);
  expect(heard().c).toMatchObject({ volume: 1, cutoff: undefined });

  const quiet = new Set(["c", "boss"]);
  rerender(<RemoteVoiceAudio {...props} quiet={quiet} />);
  // On its way, not there in one step.
  expect(heard().c.volume).toBeLessThan(1);
  expect(heard().c.volume).toBeGreaterThan(tableGain(0.6));
  for (let i = 0; i < 40; i++) act(() => { vi.advanceTimersByTime(40); });
  expect(heard().c.volume).toBeCloseTo(tableGain(0.6));
  expect(heard().c.cutoff).toBeGreaterThan(6000);
  for (const id of ["ali", "boss", "dj"]) expect(heard()[id], id).toMatchObject({ volume: 1, cutoff: undefined });

  const settled = update.mock.calls.length;
  act(() => { vi.advanceTimersByTime(2000); });
  expect(update.mock.calls.length).toBe(settled);

  rerender(<RemoteVoiceAudio {...props} />);
  for (let i = 0; i < 40; i++) act(() => { vi.advanceTimersByTime(40); });
  expect(heard().c).toMatchObject({ volume: 1, cutoff: undefined });
});

it("brings the table round behind you on headphones, and puts it back", () => {
  const people = [person("me"), person("ali"), person("c"), person("d")];
  const props = {
    streams: people.slice(1).map((p) => ({ connectionId: p.connectionId, stream: stream(p.connectionId) })),
    participants: people, listenerId: "me", enabled: false, hostId: "", seatOrder: ["ali", "c", "d"], seatPositions: {}, selfPosition: { x: 0, y: 0.3 },
    deafened: false, headTracking: false, preferenceFor: () => ({ volume: 1, muted: false }), quietLevel: 0.6,
  };
  const settle = () => { for (let i = 0; i < 40; i++) act(() => { vi.advanceTimersByTime(40); }); };
  const heard = () => {
    const [inputs, spatial] = update.mock.calls.at(-1)!;
    type Heard = { pan: number; volume: number; seat: { z: number } };
    const voices: Record<string, Heard> = Object.fromEntries(inputs.map((input: { key: string }) => [input.key.split(":")[0], input]));
    return { spatial, ali: voices.ali, c: voices.c, d: voices.d };
  };
  const { rerender } = render(<RemoteVoiceAudio {...props} />);
  expect(heard()).toMatchObject({ spatial: false, c: { pan: null } });

  const quiet = new Set(["c", "d"]);
  rerender(<RemoteVoiceAudio {...props} quiet={quiet} turned />);
  settle();
  // Behind, one to each side; the person you are talking to is left as they were.
  expect(heard().spatial).toBe(true);
  expect(heard().c.seat.z).toBeGreaterThan(0.5);
  expect(heard().d.seat.z).toBeGreaterThan(0.5);
  expect(Math.sign(heard().c.pan)).toBe(-Math.sign(heard().d.pan));
  expect(heard().ali).toMatchObject({ pan: null, seat: null, volume: 1 });

  rerender(<RemoteVoiceAudio {...props} />);
  settle();
  expect(heard()).toMatchObject({ spatial: false, c: { pan: null, volume: 1 } });

  // From the table, and on speakers, nobody moves.
  for (const still of [{ turned: false }, { turned: true, headphones: false }]) {
    rerender(<RemoteVoiceAudio {...props} quiet={quiet} {...still} />);
    settle();
    expect(heard()).toMatchObject({ spatial: false, c: { pan: null } });
  }
});
