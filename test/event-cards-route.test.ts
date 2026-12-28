import { beforeEach, describe, expect, it, vi } from "vitest";
import { sqliteAvailable, sqliteD1 } from "./stubs/sqlite-d1";

const state = vi.hoisted(() => ({ db: null as D1Database | null, user: "ada" }));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/lib/storage", () => ({ bindings: () => ({ DB: state.db }) }));
vi.mock("@/lib/schema", () => ({ ensureSchema: async () => undefined }));
vi.mock("@/lib/auth", () => ({ currentUser: async () => ({ id: state.user }), unauthorized: () => new Response("", { status: 401 }) }));
vi.mock("@/lib/hub-client", () => ({ publishEventsChanged: async () => undefined, publishStructureChange: async () => undefined }));
vi.mock("@/lib/servers", () => ({
  isServerMember: async (db: D1Database, server: string, user: string) =>
    Boolean(await db.prepare("SELECT 1 AS ok FROM server_members WHERE server_id = ? AND user_id = ?").bind(server, user).first()),
}));

const { POST } = await import("@/app/api/(features)/events/route");
const { GET } = await import("@/app/api/(features)/events/lookup/route");

const startsAt = new Date(Date.now() + 86_400_000).toISOString();
const create = (body: Record<string, unknown>) =>
  POST(new Request("http://x/api/events", { method: "POST", body: JSON.stringify({ serverId: "s1", title: "Party", startsAt, ...body }) }));
const lookup = async (uid: string, serverId?: string) => {
  const response = await GET(new Request(`http://x/api/events/lookup?${new URLSearchParams({ uid, ...(serverId ? { serverId } : {}) })}`));
  return ((await response.json()) as { event: { title: string; counts: { going: number }; myStatus: string | null } | null }).event;
};

describe.skipIf(!sqliteAvailable)("events behind .ics cards", () => {
  beforeEach(async () => {
    state.user = "ada";
    state.db = sqliteD1();
    await state.db.batch(
      [
        "CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT, avatar TEXT, avatar_url TEXT, color TEXT)",
        "CREATE TABLE server_members (server_id TEXT, user_id TEXT, nickname TEXT)",
        "CREATE TABLE server_events (id TEXT PRIMARY KEY, server_id TEXT, channel_id TEXT, title TEXT, description TEXT, starts_at TEXT, ends_at TEXT, created_by TEXT, created_at TEXT)",
        "CREATE TABLE event_rsvps (event_id TEXT, user_id TEXT, status TEXT, updated_at TEXT, PRIMARY KEY (event_id, user_id))",
        "INSERT INTO users VALUES ('ada','Ada','A',NULL,'#fff'), ('bob','Bob','B',NULL,'#fff'), ('eve','Eve','E',NULL,'#fff')",
        "INSERT INTO server_members VALUES ('s1','ada',NULL), ('s1','bob',NULL), ('s2','eve',NULL)",
      ].map((sql) => state.db!.prepare(sql)),
    );
  });

  it("finds a Hoffle event by its UID, for members only", async () => {
    const { id } = (await (await create({})).json()) as { id: string };
    // No server needed: the card also works in DMs.
    expect(await lookup(`${id}@hoffle`)).toMatchObject({ title: "Party", myStatus: "going" });
    state.user = "eve";
    expect(await lookup(`${id}@hoffle`, "s1")).toBeNull();
    expect(await lookup(`${id}@hoffle`, "s2")).toBeNull();
  });

  it("adds an outside event once however many people answer it", async () => {
    expect(await lookup("abc@google.com", "s1")).toBeNull();
    expect((await create({ uid: "abc@google.com" })).status).toBe(201);
    state.user = "bob";
    expect((await create({ uid: "abc@google.com", title: "Renamed by Bob" })).status).toBe(201);
    expect(await lookup("abc@google.com", "s1")).toMatchObject({ title: "Party", counts: { going: 2 }, myStatus: "going" });
    // The same file in another server is that server's own event.
    state.user = "eve";
    expect(await lookup("abc@google.com", "s2")).toBeNull();
  });
});
