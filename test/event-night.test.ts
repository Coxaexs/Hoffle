import { beforeEach, describe, expect, it } from "vitest";
import { EVENT_NIGHT_TABLES } from "@/lib/event-night-tables";
import { actOnNight, clearNightStatements, listTickets, loadNight, parseNightAction, type NightAction } from "@/lib/event-night";
import { sqliteAvailable, sqliteD1 } from "./stubs/sqlite-d1";

const START = Date.parse("2026-12-26T14:00:00.000Z");
const MIN = 60_000;
const event = { id: "e1", server_id: "s1", starts_at: new Date(START).toISOString(), ends_at: null };
let db: D1Database;

const act = (user: string, input: NightAction, now = START + MIN) => actOnNight(db, event, user, input, now);
const see = (user: string, now = START + MIN) => loadNight(db, event, user, now);
const seal = (user: string, text: string) => act(user, { action: "seal", kind: "film", text }, START - 60 * MIN);

describe.skipIf(!sqliteAvailable)("event envelopes", () => {
  beforeEach(async () => {
    db = sqliteD1();
    await db.batch(
      [
        "CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT, avatar TEXT, avatar_url TEXT, color TEXT)",
        "CREATE TABLE server_members (server_id TEXT, user_id TEXT, nickname TEXT)",
        "CREATE TABLE server_events (id TEXT PRIMARY KEY, server_id TEXT, title TEXT, starts_at TEXT, ends_at TEXT)",
        "CREATE TABLE event_rsvps (event_id TEXT, user_id TEXT, status TEXT, updated_at TEXT, PRIMARY KEY (event_id, user_id))",
        ...EVENT_NIGHT_TABLES,
        "INSERT INTO users VALUES ('ada','Ada','A',NULL,'#fff'), ('bob','Bob','B',NULL,'#fff'), ('cem','Cem','C',NULL,'#fff'), ('dee','Dee','D',NULL,'#fff')",
        `INSERT INTO server_events VALUES ('e1','s1','Film Night','${event.starts_at}',NULL)`,
      ].map((sql) => db.prepare(sql)),
    );
    await seal("ada", "Alien");
    await seal("bob", "Brazil");
    await seal("cem", "Clue");
    await seal("dee", "Dune");
  });

  const everyoneButDee = async () => {
    for (const user of ["ada", "bob", "cem"]) expect(await act(user, { action: "arrive" })).toBeNull();
    expect(await act("ada", { action: "open" })).toBeNull();
  };
  const idOf = async (viewer: string, text: string) => (await see(viewer)).envelopes.find((item) => item.text === text)!.id;

  it("never tells anyone what is in a sealed envelope", async () => {
    const night = await see("ada", START - 30 * MIN);
    expect(night).toMatchObject({ sealed: { film: 4 }, envelopes: [], mine: { text: "Alien", sealed: true } });
    expect(JSON.stringify(night)).not.toMatch(/Brazil|Clue|Dune|bob|cem|dee/);
    expect((await db.prepare("SELECT status FROM event_rsvps WHERE user_id = 'ada'").first<{ status: string }>())?.status).toBe("going");
  });

  it("opens only after the start, with two people here, and only theirs", async () => {
    expect(await act("ada", { action: "arrive" }, START - 60 * MIN)).toMatch(/started/);
    expect(await act("ada", { action: "arrive" }, START - 5 * MIN)).toBeNull();
    expect(await act("ada", { action: "open" })).toMatch(/two people/);
    await act("bob", { action: "arrive" }, START - 5 * MIN);
    expect(await act("ada", { action: "open" }, START - 4 * MIN)).toMatch(/two people/);
    expect(await act("ada", { action: "open" })).toBeNull();
    expect((await see("ada")).envelopes.map((item) => item.text).sort()).toEqual(["Alien", "Brazil"]);
    // Someone who is not here learns how many, not what.
    const outside = await see("dee");
    expect(outside).toMatchObject({ openCount: 2, envelopes: [], sealed: { film: 2 } });
    expect(JSON.stringify(outside)).not.toMatch(/Alien|Brazil|Clue/);
    // Coming late opens yours too.
    await act("cem", { action: "arrive" });
    expect((await see("ada")).envelopes).toHaveLength(3);
    expect(await act("cem", { action: "seal", kind: "film", text: "Changed" })).toMatch(/already open/);
  });

  it("hides the author until you guess, once", async () => {
    await everyoneButDee();
    const id = await idOf("ada", "Brazil");
    const envelope = async () => (await see("ada")).envelopes.find((item) => item.id === id)!;
    expect(await envelope()).toMatchObject({ author: null, guessedRight: null });
    expect(await act("ada", { action: "guess", envelopeId: id, personId: "dee" })).toMatch(/didn't bring/);
    expect(await act("ada", { action: "guess", envelopeId: id, personId: "cem" })).toBeNull();
    expect(await envelope()).toMatchObject({ author: { id: "bob" }, guessedRight: false });
    expect(await act("ada", { action: "guess", envelopeId: id, personId: "bob" })).toMatch(/can't guess/);
    expect((await see("cem")).envelopes.find((item) => item.id === id)).toMatchObject({ author: null });
  });

  it("takes one vote each, never for your own, and leaves a ticket", async () => {
    await everyoneButDee();
    const [alien, brazil] = [await idOf("ada", "Alien"), await idOf("ada", "Brazil")];
    expect(await act("ada", { action: "vote", envelopeId: alien })).toMatch(/your own/);
    expect(await act("dee", { action: "vote", envelopeId: alien })).toMatch(/isn't open/);
    await act("cem", { action: "vote", envelopeId: alien });
    await act("cem", { action: "vote", envelopeId: brazil });
    await act("ada", { action: "vote", envelopeId: brazil });
    await act("cem", { action: "guess", envelopeId: brazil, personId: "bob" });

    expect(await listTickets(db, "s1", "ada", START + 60 * MIN)).toEqual([]);
    const later = START + 24 * 60 * MIN;
    const [ticket] = await listTickets(db, "s1", "ada", later);
    expect(ticket).toMatchObject({ title: "Film Night", night: { winners: [brazil], detectives: [{ id: "cem" }], sealed: { film: 1 } } });
    expect(ticket.night.envelopes.find((item) => item.id === brazil)?.votes).toBe(2);
    expect(JSON.stringify(ticket)).not.toContain("Dune");
    expect(await listTickets(db, "s1", "dee", later)).toEqual([]);
    expect(await act("ada", { action: "vote", envelopeId: brazil }, later)).toMatch(/over/);
  });

  it("seals everything again when the event moves, and forgets it when cancelled", async () => {
    await everyoneButDee();
    await db.batch(clearNightStatements(db, "e1", { keepEnvelopes: true }));
    expect(await see("ada")).toMatchObject({ opened: false, here: [], sealed: { film: 4 } });
    await db.batch(clearNightStatements(db, "e1"));
    expect(await see("ada")).toMatchObject({ sealed: {}, mine: null });
  });
});

describe("parseNightAction", () => {
  it("cleans an envelope and refuses nonsense", () => {
    expect(parseNightAction({ action: "seal", kind: "song", text: "  a \n b " })).toEqual({ action: "seal", kind: "song", text: "a b" });
    expect(parseNightAction({ action: "seal", kind: "song", text: " " })).toBeNull();
    expect(parseNightAction({ action: "seal", kind: "bomb", text: "x" })).toBeNull();
    expect(parseNightAction({ action: "vote" })).toBeNull();
    expect(parseNightAction({ action: "nope" })).toBeNull();
  });
});
