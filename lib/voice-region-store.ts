/**
 * Where the voice regions come from: the list saved under Admin → Voice rooms
 * (one row in `meta`), or the environment's addresses until there is one.
 * Every region uses the same LIVEKIT_API_KEY and LIVEKIT_API_SECRET.
 */
import { envRegions, parseVoiceRegions, type RegionEnv, type VoiceRegion } from "./voice-regions";

const KEY = "voice_regions";

export interface VoiceRegionList {
  regions: VoiceRegion[];
  source: "saved" | "env";
}

export async function loadVoiceRegions(db: D1Database | null | undefined, env: RegionEnv): Promise<VoiceRegionList> {
  const fallback: VoiceRegionList = { regions: envRegions(env), source: "env" };
  if (!db) return fallback;
  try {
    const row = await db.prepare("SELECT value FROM meta WHERE key = ?").bind(KEY).first<{ value: string }>();
    if (!row?.value) return fallback;
    const saved = parseVoiceRegions(JSON.parse(row.value));
    return "regions" in saved ? { regions: saved.regions, source: "saved" } : fallback;
  } catch {
    return fallback;
  }
}

/** Saves the list, or goes back to the environment's with null. */
export async function saveVoiceRegions(db: D1Database, regions: VoiceRegion[] | null): Promise<void> {
  if (!regions) {
    await db.prepare("DELETE FROM meta WHERE key = ?").bind(KEY).run();
    return;
  }
  await db
    .prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(KEY, JSON.stringify(regions))
    .run();
}
