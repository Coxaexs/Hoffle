import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { adminSetVoiceRegions, adminVoiceState } from "@/lib/admin-tools";
import { liveKitClients } from "@/lib/livekit-admin";
import { ensureSchema } from "@/lib/schema";
import type { User } from "@/lib/auth";
import { sqliteAvailable, sqliteD1 } from "./stubs/sqlite-d1";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/lib/hub-client", () => ({
  publishStructureChange: vi.fn(),
  publishMemberUpdate: vi.fn(),
  publishMessageEvent: vi.fn(),
}));

const KEYS = { LIVEKIT_API_KEY: "key", LIVEKIT_API_SECRET: "secret" };
const admin = { id: "u1", username: "owner", display_name: "Owner" } as User;

describe.skipIf(!sqliteAvailable)("Admin → Voice rooms", () => {
  let db: D1Database;
  // ensureSchema runs once per process, so both tests share the database.
  beforeAll(async () => {
    db = sqliteD1();
    await ensureSchema(db);
  });
  beforeEach(async () => {
    for (const table of ["channels", "meta", "audit_log"]) await db.prepare(`DELETE FROM ${table}`).run();
    for (const [id, region] of [["v1", "de"], ["v2", "nl"]]) {
      await db
        .prepare("INSERT INTO channels (id, server_id, name, kind, created_at, rtc_region) VALUES (?, 'hangout', ?, 'voice', '2026-12-21', ?)")
        .bind(id, id, region)
        .run();
    }
  });
  const regionOf = async (id: string) =>
    (await db.prepare("SELECT rtc_region FROM channels WHERE id = ?").bind(id).first<{ rtc_region: string }>())?.rtc_region;

  it("a fresh install with only its generated key talks to no voice server", async () => {
    expect(await adminVoiceState(db, KEYS)).toMatchObject({ regions: [], source: "env", keys: true });
    expect(await liveKitClients(KEYS, db)).toEqual([]);
  });

  it("a saved list replaces the environment's, and rooms on a removed server go back to auto", async () => {
    const env = { ...KEYS, LIVEKIT_URL: "wss://a.example", LIVEKIT_URL_DE: "wss://b.example" };
    await adminSetVoiceRegions(db, env, [{ id: "nl", name: "Home", url: "wss://a.example" }, { id: "paris", name: "Paris", url: "wss://p.example" }], admin);
    const state = await adminVoiceState(db, env);
    expect(state.source).toBe("saved");
    expect(state.regions.map((region) => region.name)).toEqual(["Home", "Paris"]);
    expect(await regionOf("v1")).toBe("auto");
    expect(await regionOf("v2")).toBe("nl");
    expect(await liveKitClients(env, db)).toHaveLength(2);

    await adminSetVoiceRegions(db, env, null, admin);
    expect(await adminVoiceState(db, env)).toMatchObject({ source: "env", regions: [{ id: "nl" }, { id: "de" }] });
  });
});
