/**
 * Voice (LiveKit) regions. Since 2026-12-21 there are three:
 *   tr  the Istanbul VDS, where Hoffle runs (LIVEKIT_URL_TR)
 *   nl  the home server in the Netherlands (LIVEKIT_URL)
 *   de  Oracle in Germany (LIVEKIT_URL_DE)
 * A channel's rtc_region is "auto" or one of these.
 */
export const RTC_REGIONS = ["tr", "nl", "de"] as const;
export type RtcRegion = (typeof RTC_REGIONS)[number];
export type RtcRegionSetting = "auto" | RtcRegion;

export function isRtcRegion(value: unknown): value is RtcRegion {
  return typeof value === "string" && (RTC_REGIONS as readonly string[]).includes(value);
}

export function isRtcRegionSetting(value: unknown): value is RtcRegionSetting {
  return value === "auto" || isRtcRegion(value);
}

type RegionEnv = { LIVEKIT_URL?: string; LIVEKIT_URL_TR?: string; LIVEKIT_URL_DE?: string };

/** The configured server for each region (DE keeps its old default address). */
export function livekitRegionUrls(env: RegionEnv): Partial<Record<RtcRegion, string>> {
  const urls: Partial<Record<RtcRegion, string>> = {};
  const tr = env.LIVEKIT_URL_TR?.trim();
  const nl = env.LIVEKIT_URL?.trim();
  const de = env.LIVEKIT_URL_DE?.trim() || "wss://livekit-de.hoffle.online";
  if (tr) urls.tr = tr;
  if (nl) urls.nl = nl;
  if (de) urls.de = de;
  return urls;
}

/**
 * "auto": Turkey, or the Netherlands without a TR server. Big rooms used to go
 * to Germany from 40 people on; the user turned that off on 2026-12-21 (Oracle's
 * line is slow). `people` stays so callers need not change if it comes back.
 */
export function autoRegion(urls: Partial<Record<RtcRegion, string>>, _people: number): RtcRegion {
  return urls.tr ? "tr" : "nl";
}

/** The wanted region if it has a server, otherwise the first one that does. */
export function resolveRegion(
  urls: Partial<Record<RtcRegion, string>>,
  wanted: RtcRegion,
): { region: RtcRegion; url: string } | null {
  if (urls[wanted]) return { region: wanted, url: urls[wanted]! };
  for (const region of RTC_REGIONS) if (urls[region]) return { region, url: urls[region]! };
  return null;
}

/** Which region a LiveKit address belongs to, for grants that do not say. */
export function regionFromUrl(url: string): RtcRegion {
  if (url.includes("-de.")) return "de";
  if (url.includes("-tr.")) return "tr";
  return "nl";
}

/** The region after this one, for the "switch server" button. */
export function nextRegion(current: RtcRegion | null | undefined): RtcRegion {
  const at = current ? RTC_REGIONS.indexOf(current) : -1;
  return RTC_REGIONS[(at + 1) % RTC_REGIONS.length];
}

/** English region names, for the "Connected · <region>" status line. */
export const REGION_NAME: Record<RtcRegion, string> = { tr: "Turkey", nl: "Netherlands", de: "Germany" };

/** What the connection panel shows as the voice server of each region. */
export const REGION_NODE: Record<RtcRegion, string> = {
  tr: "c-ist01-tr-vds (livekit-tr.hoffle.online)",
  nl: "c-ams08-nl-optiplex (livekit.hoffle.online)",
  de: "c-fra02-de-oracle (livekit-de.hoffle.online)",
};
