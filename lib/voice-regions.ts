/**
 * Voice regions: the LiveKit servers a voice room can use. An instance admin
 * lists them under Admin → Voice rooms (stored in `meta`, see
 * voice-region-store.ts). Until they do, the addresses in the environment
 * apply. "auto" always means the first region in the list.
 *
 * Nothing here has a built-in address: with none configured there are no
 * regions, and voice goes peer-to-peer. Safe to import from the browser.
 */
export interface VoiceRegion {
  /** What a channel's rtc_region stores. */
  id: string;
  name: string;
  /** wss:// address (ws:// on a home network). */
  url: string;
}
/** What members see: never needs the address. */
export type PublicVoiceRegion = Pick<VoiceRegion, "id" | "name">;

/** A region's id. The list is the instance's own, so any well-formed id may exist. */
export type RtcRegion = string;
/** A channel's setting: a region's id, or "auto". */
export type RtcRegionSetting = string;

export const MAX_VOICE_REGIONS = 12;
const ID = /^[a-z0-9][a-z0-9-]{0,23}$/;

export function isRtcRegion(value: unknown): value is RtcRegion {
  return typeof value === "string" && value !== "auto" && ID.test(value);
}

export type RegionEnv = { LIVEKIT_URL?: string; LIVEKIT_URL_TR?: string; LIVEKIT_URL_DE?: string };

/** Names for the environment's regions; `regionLabel` shows these translated. */
const ENV_NAMES = { tr: "🇹🇷 Turkey", nl: "🇳🇱 Netherlands", de: "🇩🇪 Germany" } as const;
const ENV_LABEL_KEYS = { tr: "voice.conn.regionTr", nl: "voice.conn.regionNl", de: "voice.conn.regionDe" } as const;
const SINGLE_NAME = "Voice server";

/** The regions the environment sets. A lone LIVEKIT_URL could be anywhere, so it gets a neutral name. */
export function envRegions(env: RegionEnv): VoiceRegion[] {
  const urls = {
    tr: env.LIVEKIT_URL_TR?.trim(),
    nl: env.LIVEKIT_URL?.trim(),
    de: env.LIVEKIT_URL_DE?.trim(),
  };
  const found = (["tr", "nl", "de"] as const).flatMap((id) => (urls[id] ? [{ id, name: ENV_NAMES[id] as string, url: urls[id]! }] : []));
  return found.length === 1 && found[0].id === "nl" ? [{ ...found[0], name: SINGLE_NAME }] : found;
}

/** The wanted region, or the first one for "auto" and for a region that is gone. */
export function resolveRegion(regions: VoiceRegion[], wanted: string | null | undefined): VoiceRegion | null {
  return regions.find((region) => region.id === wanted) ?? regions[0] ?? null;
}

/** The region after this one, for the "switch server" button; null with nowhere else to go. */
export function nextRegion(regions: PublicVoiceRegion[], current: string | null | undefined): PublicVoiceRegion | null {
  if (regions.length < 2) return null;
  return regions[(regions.findIndex((region) => region.id === current) + 1) % regions.length];
}

type RegionLabelKey = (typeof ENV_LABEL_KEYS)[keyof typeof ENV_LABEL_KEYS] | "voice.conn.regionSingle";

/** A region's name as shown to people: the built-in names translated, an admin's own as typed. */
export function regionLabel(region: PublicVoiceRegion, t: (key: RegionLabelKey) => string): string {
  if (region.name === SINGLE_NAME) return t("voice.conn.regionSingle");
  const id = region.id as keyof typeof ENV_NAMES;
  return Object.hasOwn(ENV_NAMES, id) && ENV_NAMES[id] === region.name ? t(ENV_LABEL_KEYS[id]) : region.name;
}

/** "wss://voice.example.com/livekit" → "voice.example.com" */
export function regionHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/** A LiveKit address as typed: https:// becomes wss://, a bare host gets wss://. Null when it is not one. */
export function normalizeRegionUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text || text.length > 300 || /\s/.test(text)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text.replace(/^http(s?):/i, "ws$1:") : `wss://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "wss:" && url.protocol !== "ws:") return null;
  if (!url.hostname || url.username || url.password || url.search || url.hash) return null;
  return url.href.replace(/\/+$/, "");
}

function idFor(name: string, taken: Set<string>): string {
  const base =
    name
      .replace(/ı/g, "i")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+/, "")
      .slice(0, 20)
      .replace(/-+$/, "") || "region";
  let id = base;
  for (let n = 2; id === "auto" || taken.has(id); n += 1) id = `${base}-${n}`;
  return id;
}

/** Checks an admin's list. Regions that were there before keep their id, so rooms stay on them. */
export function parseVoiceRegions(raw: unknown): { regions: VoiceRegion[] } | { error: string } {
  if (!Array.isArray(raw) || !raw.length) return { error: "Add at least one voice server." };
  if (raw.length > MAX_VOICE_REGIONS) return { error: `At most ${MAX_VOICE_REGIONS} voice servers.` };
  const entries = raw.map((entry) => (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>);
  const taken = new Set(entries.map((entry) => entry.id).filter(isRtcRegion));
  const used = new Set<string>();
  const urls = new Set<string>();
  const regions: VoiceRegion[] = [];
  for (const entry of entries) {
    const name = typeof entry.name === "string" ? entry.name.trim().replace(/\s+/g, " ").slice(0, 40) : "";
    if (!name) return { error: "Every voice server needs a name." };
    const url = normalizeRegionUrl(entry.url);
    if (!url) return { error: `"${name}" needs an address like wss://voice.example.com.` };
    if (urls.has(url)) return { error: `"${name}" has the same address as another voice server.` };
    urls.add(url);
    let id: string;
    if (isRtcRegion(entry.id) && !used.has(entry.id)) id = entry.id;
    else {
      id = idFor(name, taken);
      taken.add(id);
    }
    used.add(id);
    regions.push({ id, name, url });
  }
  return { regions };
}
