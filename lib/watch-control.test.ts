import { afterEach, expect, it, vi } from "vitest";
import { HuddleHub } from "./hub";
import type { WatchState } from "./lounge-shared";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class { constructor(public ctx: unknown) {} },
}));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const A = "https://cdn.example.com/a.mp4";
const B = "https://cdn.example.com/b.mp4";

/** A call with these people in it; `mods` manage the channel. */
function call(names: string[], mods: string[] = []) {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.stubGlobal("WebSocketRequestResponsePair", class {});
  vi.stubGlobal("WebSocket", { OPEN: 1 });
  const sockets = names.map((name) => {
    let attachment: Record<string, unknown> = { connectionId: `seat-${name}`, userId: name, displayName: name, voiceChannelId: "room", muted: false, deafened: false };
    return {
      name, readyState: 1, send: vi.fn(),
      deserializeAttachment: () => ({ ...attachment }),
      serializeAttachment: (value: Record<string, unknown>) => { attachment = value; },
    };
  });
  const hub = new HuddleHub({
    setWebSocketAutoResponse: vi.fn(), getWebSockets: () => sockets, waitUntil: vi.fn(),
    storage: { get: vi.fn(async () => undefined), put: vi.fn(async () => undefined), getAlarm: vi.fn(async () => null), setAlarm: vi.fn(async () => undefined) },
  } as unknown as DurableObjectState, {});
  (hub as unknown as { seatModeratesRoom: (room: string, id: string) => Promise<boolean> }).seatModeratesRoom = async (_room, id) => mods.includes(id);
  const socketOf = (name: string) => sockets.find((s) => s.name === name)!;
  const send = async (name: string, event: object) => {
    vi.advanceTimersByTime(500);
    await hub.webSocketMessage(socketOf(name) as unknown as WebSocket, JSON.stringify(event));
  };
  const set = (name: string, key: string, value: unknown) => send(name, { t: "lounge-set", key, value });
  const watch = () => (hub as unknown as { loungeShared: Record<string, { watch?: WatchState }> }).loungeShared.room?.watch;
  return { send, set, watch, socketOf };
}
const film = (url = A, more: object = {}) => ({ url, title: url, position: 0, paused: false, ...more });

it("lets only the host, moderators and helpers run the film", async () => {
  const { set, watch, socketOf } = call(["host", "guest", "mod"], ["mod"]);
  await set("host", "watch", film());
  expect(watch()).toMatchObject({ hostId: "host", control: "host", by: "host" });

  await set("guest", "watch", film(A, { paused: true, position: 50 }));
  expect(watch()).toMatchObject({ paused: false, position: 0 });
  // The refused tab is told what the room really has.
  expect(JSON.parse(socketOf("guest").send.mock.calls.at(-1)![0])).toMatchObject({ t: "lounge-shared", key: "watch", value: { paused: false } });
  await set("guest", "watch", film(B));
  await set("guest", "watch", null);
  expect(watch()?.url).toBe(A);

  await set("mod", "watch", film(A, { paused: true, position: 60 }));
  expect(watch()).toMatchObject({ paused: true, position: 60, hostId: "host", by: "host" });

  await set("guest", "watchcontrol", { helpers: ["guest"] });
  expect(watch()?.helpers).toEqual([]);
  const before = watch()!;
  await set("host", "watchcontrol", { helpers: ["guest"] });
  expect(watch()).toMatchObject({ helpers: ["guest"], at: before.at, position: before.position });
  await set("guest", "watch", film(A, { position: 70 }));
  expect(watch()).toMatchObject({ position: 70, helpers: ["guest"], hostId: "host" });
});

it("lets everyone run it when the host says so, and never takes a host from a client", async () => {
  const { set, watch } = call(["host", "guest"]);
  await set("host", "watch", film(A, { control: "everyone", hostId: "guest", helpers: ["guest"] }));
  expect(watch()).toMatchObject({ hostId: "host", control: "everyone", helpers: [] });
  // The next film is still the host's party.
  await set("guest", "watch", film(B));
  expect(watch()).toMatchObject({ url: B, hostId: "host", control: "everyone", by: "guest" });
  await set("guest", "watchcontrol", { control: "host" });
  expect(watch()?.control).toBe("everyone");
});

it("does not leave a film stuck when its host leaves", async () => {
  const { send, set, watch } = call(["host", "guest", "other"]);
  await set("host", "watch", film());
  await send("host", { t: "voice-leave" });
  await set("guest", "watch", film(A, { paused: true, position: 5 }));
  expect(watch()).toMatchObject({ paused: true, hostId: "host" });
  await set("guest", "watchcontrol", { control: "host" });
  expect(watch()?.hostId).toBe("guest");
  await set("other", "watch", null);
  expect(watch()).toBeTruthy();
});

it("lets anyone queue, but only starts the next film when one ends or a controller asks", async () => {
  const { send, set, watch } = call(["host", "guest", "other"]);
  await set("host", "watch", film());
  await set("guest", "queue", { op: "add", url: B, title: "B" });
  await set("guest", "queue", { op: "next", from: A });
  expect(watch()?.url).toBe(A);
  for (const name of ["host", "guest", "other"]) await send(name, { t: "watching", screens: [], party: true });
  // guest already said so once, before anyone was watching; two of three is enough.
  await set("other", "queue", { op: "next", from: A });
  expect(watch()).toMatchObject({ url: B, hostId: "host", by: "guest" });
});
