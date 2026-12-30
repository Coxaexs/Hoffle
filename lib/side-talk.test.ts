import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HuddleHub } from "./hub";
import type { VoiceParticipant } from "./protocol";
import { heardQuietly, leanIn, leaningIn, LEAN_AGAIN_MS, LEAN_GRACE_MS, LEAN_MS, sideStates, tableCutoff, tableGain, type SideSeat } from "./side-talk";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class { constructor(public ctx: unknown) {} },
}));

const seat = (connectionId: string, more: Partial<SideSeat> = {}): SideSeat => ({ connectionId, ...more });
const quiet = (seats: SideSeat[], who: string) => [...heardQuietly(seats, who)].sort();

describe("who is heard quietly", () => {
  it("changes only the sound of the one leaning in, until the other leans back", () => {
    const table = [seat("ali", { leaningTo: "me", leaningAt: 1 }), seat("me"), seat("c"), seat("d")];
    expect(quiet(table, "ali")).toEqual(["c", "d"]);
    expect(quiet(table, "me")).toEqual([]);
    // Ali turned away from the others, so they hear Ali quieter, and only Ali.
    expect(quiet(table, "c")).toEqual(["ali"]);
  });

  it("keeps two side talks and the table apart", () => {
    const table = [seat("a", { sideTalk: "1" }), seat("b", { sideTalk: "1" }), seat("c", { sideTalk: "2" }), seat("d", { sideTalk: "2" }), seat("e"), seat("f")];
    expect(quiet(table, "a")).toEqual(["c", "d", "e", "f"]);
    expect(quiet(table, "e")).toEqual(["a", "b", "c", "d"]);
  });

  it("leaves someone still leaning in quiet for a side talk that began meanwhile", () => {
    const table = [seat("a", { sideTalk: "1" }), seat("b", { sideTalk: "1" }), seat("c", { leaningTo: "a", leaningAt: 1 }), seat("d")];
    expect(quiet(table, "a")).toEqual(["c", "d"]);
    expect(quiet(table, "c")).toEqual(["d"]);
    expect(leaningIn(table, "b").map((s) => s.connectionId)).toEqual(["c"]);
  });

  it("never lowers the music bot or a recorder", () => {
    const table = [seat("a", { sideTalk: "1" }), seat("b", { sideTalk: "1" }), seat("m", { bot: true }), seat("r", { recorder: true })];
    expect(quiet(table, "a")).toEqual([]);
  });
});

describe("leanIn", () => {
  const id = () => "new";
  it("does not touch the other person's seat", () => {
    expect([...leanIn([seat("a"), seat("b")], "a", "b", 5, id)]).toEqual([["a", { sideTalk: null, leaningTo: "b", leaningAt: 5 }]]);
  });
  it("counts an answer just after the light went out, but not a late one", () => {
    const table = [seat("a", { leaningTo: "b", leaningAt: 0 }), seat("b")];
    expect(leanIn(table, "b", "a", LEAN_MS + LEAN_GRACE_MS - 1, id).size).toBe(2);
    expect(leanIn(table, "b", "a", LEAN_MS + LEAN_GRACE_MS, id).size).toBe(1);
  });
  it("lets anyone in the side talk let a newcomer in", () => {
    const table = [seat("a", { sideTalk: "1" }), seat("b", { sideTalk: "1" }), seat("c", { leaningTo: "a", leaningAt: 0 })];
    expect(leanIn(table, "b", "c", 1, id).get("c")?.sideTalk).toBe("1");
  });
  it("lets anyone walk into a side talk, but pulls nobody out of the table", () => {
    const table = [seat("a", { sideTalk: "1" }), seat("b", { sideTalk: "1" }), seat("c"), seat("d", { sideTalk: "2" }), seat("e", { sideTalk: "2" })];
    const joined = { sideTalk: "1", leaningTo: null, leaningAt: null };
    expect([...leanIn(table, "c", "a", 1, id)]).toEqual([["c", joined]]);
    // Straight from one side talk to the other.
    expect([...leanIn(table, "d", "a", 1, id)]).toEqual([["d", joined]]);
    // Asking someone at the table over only asks.
    expect([...leanIn(table, "a", "c", 1, id)]).toEqual([["a", { sideTalk: "1", leaningTo: "c", leaningAt: 1 }]]);
  });
  it("takes someone invited by a side talk into it", () => {
    const table = [seat("a", { sideTalk: "1", leaningTo: "c", leaningAt: 0 }), seat("b", { sideTalk: "1" }), seat("c")];
    expect(leanIn(table, "c", "a", 1, id).get("c")?.sideTalk).toBe("1");
  });
  it("ignores bots, Discord seats, strangers and yourself", () => {
    const table = [seat("a"), seat("m", { bot: true }), seat("x", { discord: true })];
    for (const to of ["m", "x", "a", "nobody"]) expect(leanIn(table, "a", to, 1, id).size).toBe(0);
  });
  it("ends a side talk whose other half has gone", () => {
    expect(sideStates([seat("a", { sideTalk: "1" }), seat("b")], 0).get("a")?.sideTalk).toBeNull();
  });
});

it("turns the table down about 7 dB at 60% and only takes the edge off its tone", () => {
  expect(20 * Math.log10(tableGain(0.6))).toBeCloseTo(-7.4, 1);
  expect(tableGain(1)).toBe(1);
  expect(tableGain(0)).toBe(0);
  expect(tableCutoff(0.6)).toBeGreaterThan(6000);
  expect(tableCutoff(0.2)).toBeLessThan(2500);
});

describe("side talk in the hub", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  /** `db` answers the Game Master lookup: whoever is in `gms` holds the configured role. */
  function room(...names: string[]) { return tableWith([], ...names); }
  function tableWith(gms: string[], ...names: string[]) {
    const db = {
      prepare: (sql: string) => {
        let args: unknown[] = [];
        const statement = {
          bind: (...values: unknown[]) => { args = values; return statement; },
          first: async () => /FROM channels/.test(sql) ? { kind: "voice", server_id: "srv" }
            : /gm_role_id/.test(sql) && gms.some((gm) => args.includes(`u-${gm}`)) ? { ok: 1 } : null,
          all: async () => ({ results: [] }), run: async () => ({}),
        };
        return statement;
      },
    };
    vi.stubGlobal("WebSocketRequestResponsePair", class {});
    vi.stubGlobal("WebSocket", { OPEN: 1 });
    const sockets = names.map((name) => {
      let attachment: object = { connectionId: name, userId: `u-${name}`, displayName: name, voiceChannelId: "room", muted: false, deafened: false };
      return { readyState: 1, deserializeAttachment: () => ({ ...attachment }), serializeAttachment: (value: object) => { attachment = value; }, send: vi.fn() };
    });
    const hub = new HuddleHub({
      setWebSocketAutoResponse: vi.fn(), getWebSockets: () => sockets,
      storage: { get: vi.fn(async () => undefined), put: vi.fn(async () => undefined) },
    } as unknown as DurableObjectState, (gms.length ? { DB: db } : {}) as never);
    const say = (name: string, event: object) => hub.webSocketMessage(sockets[names.indexOf(name)] as unknown as WebSocket, JSON.stringify(event));
    const lean = (from: string, to: string) => say(from, { t: "side-talk", action: "lean", to });
    const sent = () => sockets[0].send.mock.calls.length;
    const seats = (): Record<string, VoiceParticipant> => {
      const last = sockets[0].send.mock.calls.map(([raw]) => JSON.parse(raw)).filter((event) => event.participants).at(-1);
      return Object.fromEntries(last.participants.map((p: VoiceParticipant) => [p.connectionId, p]));
    };
    return { say, lean, seats, sent, sockets };
  }

  it("shows everyone a lean, then a side talk once it is answered", async () => {
    const { lean, seats } = room("a", "b", "c");
    await lean("a", "b");
    expect(seats().a.leaningTo).toBe("b");
    expect(seats().b).not.toHaveProperty("sideTalk");
    await lean("b", "a");
    expect(seats().a.sideTalk).toBeTruthy();
    expect(seats().b.sideTalk).toBe(seats().a.sideTalk);
    expect(seats().a.leaningTo).toBeUndefined();
    expect(seats().c.sideTalk).toBeUndefined();
  });

  it("ends for both when one goes back to the table, leaves the room or drops", async () => {
    for (const end of ["leave", "voice-leave", "drop"]) {
      const { lean, say, seats, sockets } = room("a", "b", "c");
      await lean("a", "b");
      await lean("b", "a");
      if (end === "leave") await say("b", { t: "side-talk", action: "leave" });
      else if (end === "voice-leave") await say("b", { t: "voice-leave" });
      else { sockets[1].readyState = 3; await say("c", { t: "voice-state", muted: true }); }
      expect(seats().a.sideTalk, end).toBeUndefined();
    }
  });

  it("does not let someone keep lighting up a person who ignores them", async () => {
    const { lean, say, sent, seats } = room("a", "b", "c");
    await lean("a", "b");
    await say("a", { t: "side-talk", action: "unlean" });
    const before = sent();
    await lean("a", "b");
    expect(sent()).toBe(before);
    // Someone else, or the same person later, is fine.
    await lean("a", "c");
    expect(seats().a.leaningTo).toBe("c");
    vi.setSystemTime(1_000_000 + LEAN_AGAIN_MS);
    await lean("a", "b");
    expect(seats().a.leaningTo).toBe("b");
  });

  it("lets someone join, leave and join again without being let in", async () => {
    const { lean, say, seats } = room("a", "b", "c", "d");
    await lean("a", "b");
    await lean("b", "a");
    await lean("c", "a");
    expect(seats().c.sideTalk).toBe(seats().a.sideTalk);
    await say("c", { t: "side-talk", action: "leave" });
    await lean("c", "a");
    expect(seats().c.sideTalk).toBe(seats().a.sideTalk);
    // Bringing someone in from the table still waits for them.
    await lean("a", "d");
    expect(seats().d.sideTalk).toBeUndefined();
  });

  it("lets only a Game Master gather the table", async () => {
    const { lean, say, sockets } = tableWith(["dm"], "dm", "a", "b", "c", "d");
    const stored = () => sockets.map((socket) => socket.deserializeAttachment() as SideSeat & { gatheredAt?: number });
    await lean("a", "b");
    await lean("b", "a");
    await lean("c", "d");
    const gather = { t: "side-talk", action: "gather" };
    await say("c", gather);
    expect(stored().filter((one) => one.sideTalk).map((one) => one.connectionId)).toEqual(["a", "b"]);
    expect(stored()[3].leaningTo).toBe("d");
    await say("dm", gather);
    expect(stored().filter((one) => one.sideTalk || one.leaningTo)).toEqual([]);
    expect(stored()[0].gatheredAt).toBe(1_000_000);
  });

  it("does not carry a side talk into another room", async () => {
    const { lean, say, seats } = room("a", "b", "c");
    await lean("a", "b");
    await lean("b", "a");
    await say("a", { t: "voice-join", channelId: "other" });
    await say("b", { t: "voice-join", channelId: "other" });
    expect(seats().a.sideTalk).toBeUndefined();
  });

  it("drops a malformed or out-of-room lean", async () => {
    const { lean, say, sent } = room("a", "b", "c");
    const before = sent();
    await say("a", { t: "side-talk", action: "lean", to: 7 });
    await lean("a", "nobody");
    await say("a", { t: "side-talk", action: "leave" });
    expect(sent()).toBe(before);
  });
});
