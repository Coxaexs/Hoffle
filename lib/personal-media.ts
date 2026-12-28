/**
 * Personal Jellyfin / Emby library connector for Watch Together.
 *
 * Lets any signed-in user connect their own Jellyfin or Emby server, browse
 * their libraries, and start a film in the room through a signed HLS proxy
 * without ever leaking their server URL or API token to other viewers.
 *
 * Uses WebCrypto (`crypto.subtle`) exclusively so it runs identically in
 * Cloudflare Workers (`workerd`) and Node.js.
 */

import { CONVERSION_QUALITY, PARTY_USER_AGENT, partyDevice, partySession } from "./jellyfin-proxy";
import { bindings } from "./storage";

export type MediaServerKind = "jellyfin" | "emby";
export type PersonalMediaQuality = "8" | "4" | "2" | "original";

export const VALID_PERSONAL_QUALITIES: readonly PersonalMediaQuality[] = ["8", "4", "2", "original"];
export const STREAM_TOKEN_TTL_SECONDS = 12 * 60 * 60;

export interface UserMediaServerRow {
  user_id: string;
  kind: MediaServerKind;
  server_url: string;
  encrypted_token: string;
  media_user_id: string | null;
  server_name: string | null;
  updated_at: number;
}

export interface PersonalMediaConfig {
  kind: MediaServerKind;
  serverUrl: string;
  token: string;
  mediaUserId: string | null;
  serverName: string | null;
}

export interface MediaLibraryFolder {
  id: string;
  name: string;
  collectionType?: string;
}

export interface MediaItem {
  id: string;
  name: string;
  type: string;
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  overview?: string;
  runTimeTicks?: number;
  productionYear?: number;
  hasPoster: boolean;
}

export interface StreamTokenPayload {
  ownerUserId: string;
  itemId: string;
  session: string;
  quality: PersonalMediaQuality;
  exp: number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_HLS_FILE_RE = /^(?:master\.m3u8|main\.m3u8|live\.m3u8|(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:m3u8|ts|m4s|mp4))$/;
const SAFE_TICKS_RE = /^\d{1,20}$/;
const SAFE_INT_RE = /^-?\d{1,6}$/;

function getSecret(): string {
  const env = bindings() ?? {};
  return env.SESSION_SECRET?.trim() || env.AUTH_SECRET?.trim() || "hoffle-personal-media-dev";
}

export function allowsPrivateMediaServers(isAdmin?: boolean): boolean {
  if (isAdmin) return true;
  const flag = bindings()?.ALLOW_PRIVATE_MEDIA_SERVERS?.trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "yes";
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64url.length % 4)) % 4);
  return base64ToBytes(padded);
}

async function deriveAesKey(): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(getSecret()),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: textEncoder.encode("hoffle-personal-media-aes-v1"),
      info: textEncoder.encode("token-encryption"),
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function deriveHmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(`personal-media-stream:${getSecret()}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/** Encrypts a personal Jellyfin/Emby API token as `v1:<iv_b64>:<ct_b64>`. */
export async function encryptMediaToken(plaintext: string): Promise<string> {
  const key = await deriveAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    textEncoder.encode(plaintext),
  );
  return `v1:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(ciphertext))}`;
}

/** Decrypts a `v1:<iv_b64>:<ct_b64>` token encrypted by `encryptMediaToken`. */
export async function decryptMediaToken(encoded: string): Promise<string> {
  const parts = encoded.split(":");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted media token format.");
  }
  const iv = base64ToBytes(parts[1]);
  const ciphertext = base64ToBytes(parts[2]);
  if (iv.length !== 12 || ciphertext.length === 0) {
    throw new Error("Corrupted encrypted media token.");
  }
  const key = await deriveAesKey();
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    ciphertext as BufferSource,
  );
  return textDecoder.decode(plainBuf);
}

function isPrivateIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  // IPv4 dotted quad
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    return isPrivateIpv4Octets(Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]), Number(ipv4[4]));
  }

  // IPv6 checks
  if (host.includes(":")) {
    if (host === "::" || host === "::1" || host === "0:0:0:0:0:0:0:1" || host === "0:0:0:0:0:0:0:0") {
      return true;
    }
    // IPv4-mapped IPv6 in dotted form: ::ffff:127.0.0.1
    const mappedDotted = /^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (mappedDotted) {
      return isPrivateIpv4Octets(
        Number(mappedDotted[1]),
        Number(mappedDotted[2]),
        Number(mappedDotted[3]),
        Number(mappedDotted[4]),
      );
    }
    // IPv4-mapped IPv6 normalized by WHATWG URL to hex: ::ffff:7f00:1
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
    }
    // Unique local fc00::/7 (fc.. / fd..)
    if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
    // Link-local fe80::/10 (fe80..febf)
    if (/^fe[89ab][0-9a-f]:/.test(host)) return true;
    return false;
  }

  // Require a dotted public domain name (rejects bare intranet names like "jellyfin" or "metadata")
  if (!host.includes(".")) return true;

  return false;
}

/**
 * Validates and normalizes a personal Jellyfin/Emby server URL with SSRF protection.
 * Accepts `https://` public hosts, or `http://` and private hosts only when `allowPrivate` is true.
 */
export function validateMediaServerUrl(
  rawUrl: string,
  allowPrivate = false,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return { ok: false, error: "Server URL is required." };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid server URL (e.g. https://media.example.com)." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "Server URL must not contain embedded credentials." };
  }

  if (parsed.protocol === "https:") {
    // Always allowed as a scheme.
  } else if (parsed.protocol === "http:") {
    if (!allowPrivate) {
      return { ok: false, error: "Only https:// media server URLs are allowed." };
    }
  } else {
    return { ok: false, error: "Server URL must use https://." };
  }

  if (!allowPrivate && isPrivateHost(parsed.hostname)) {
    return { ok: false, error: "Private, loopback, or local network addresses are not allowed." };
  }

  // Strip Jellyfin/Emby web client suffixes when users paste the browser URL
  // (e.g. https://example.com/jellyfin/web/ or .../web/index.html#!/home).
  const cleanPath = parsed.pathname
    .replace(/\/web(?:\/index\.html)?\/?$/i, "")
    .replace(/\/+$/, "");
  return { ok: true, url: `${parsed.origin}${cleanPath}` };
}

/**
 * How every request to a personal server signs in. The Authorization header is
 * the one Jellyfin always takes: with legacy authorization switched off it
 * refuses X-Emby-Token and `api_key`, which Emby still wants.
 */
export function mediaAuthHeaders(token?: string): Record<string, string> {
  const authParts = [
    'Client="Huddle"',
    'Device="Huddle Watch Together"',
    'DeviceId="huddle-personal-connector"',
    'Version="1.0.0"',
  ];
  if (token) authParts.push(`Token="${token}"`);
  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `MediaBrowser ${authParts.join(", ")}`,
    "User-Agent": PARTY_USER_AGENT,
  };
  if (token) headers["X-Emby-Token"] = token;
  return headers;
}

/** Authenticates against Jellyfin/Emby using username and password. */
export async function authenticateMediaServer(
  baseUrl: string,
  username: string,
  password: string,
): Promise<{ token: string; mediaUserId: string; serverName: string }> {
  const res = await fetch(`${baseUrl}/Users/AuthenticateByName`, {
    method: "POST",
    headers: {
      ...mediaAuthHeaders(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ Username: username, Pw: password }),
    signal: AbortSignal.timeout(12_000),
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error("Invalid username or password for media server.");
  }
  if (!res.ok) {
    throw new Error(`Media server authentication failed (${res.status}).`);
  }

  const data = (await res.json()) as {
    AccessToken?: string;
    User?: { Id?: string };
    ServerId?: string;
  };
  const token = data.AccessToken?.trim();
  const mediaUserId = data.User?.Id?.trim();
  if (!token || !mediaUserId) {
    throw new Error("Media server did not return an access token.");
  }

  let serverName = new URL(baseUrl).hostname;
  try {
    const infoRes = await fetch(`${baseUrl}/System/Info`, {
      headers: mediaAuthHeaders(token),
      signal: AbortSignal.timeout(8_000),
    });
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { ServerName?: string };
      if (info.ServerName?.trim()) serverName = info.ServerName.trim();
    }
  } catch {
    // Non-fatal: fallback to hostname
  }

  return { token, mediaUserId, serverName };
}

/** Verifies a direct Jellyfin/Emby API key via `/System/Info` and `/Users`. */
export async function verifyMediaServerApiKey(
  baseUrl: string,
  apiKey: string,
): Promise<{ token: string; mediaUserId: string | null; serverName: string }> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) throw new Error("API key is required.");

  const infoRes = await fetch(`${baseUrl}/System/Info`, {
    headers: mediaAuthHeaders(trimmedKey),
    signal: AbortSignal.timeout(12_000),
  });
  if (infoRes.status === 401 || infoRes.status === 403) {
    throw new Error("Media server rejected the API key.");
  }
  if (!infoRes.ok) {
    throw new Error(`Could not reach media server (${infoRes.status}).`);
  }
  const info = (await infoRes.json()) as { ServerName?: string };
  const serverName = info.ServerName?.trim() || new URL(baseUrl).hostname;

  let mediaUserId: string | null = null;
  const usersRes = await fetch(`${baseUrl}/Users`, {
    headers: mediaAuthHeaders(trimmedKey),
    signal: AbortSignal.timeout(10_000),
  });
  if (usersRes.ok) {
    const users = (await usersRes.json()) as Array<{
      Id?: string;
      Policy?: { IsAdministrator?: boolean; IsDisabled?: boolean };
    }>;
    if (Array.isArray(users) && users.length > 0) {
      const preferred =
        users.find((u) => u.Id && !u.Policy?.IsDisabled && u.Policy?.IsAdministrator) ||
        users.find((u) => u.Id && !u.Policy?.IsDisabled) ||
        users.find((u) => u.Id);
      mediaUserId = preferred?.Id ?? null;
    }
  }

  return { token: trimmedKey, mediaUserId, serverName };
}

async function resolveMediaUserId(config: PersonalMediaConfig): Promise<string> {
  if (config.mediaUserId) return config.mediaUserId;
  const res = await fetch(`${config.serverUrl}/Users`, {
    headers: mediaAuthHeaders(config.token),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Could not list media server users (${res.status}).`);
  const users = (await res.json()) as Array<{ Id?: string }>;
  const id = users.find((u) => u.Id)?.Id;
  if (!id) throw new Error("No user profile found on the media server.");
  return id;
}

/** Lists top-level media library views (Movies, TV Shows, etc.). */
export async function listMediaLibraries(config: PersonalMediaConfig): Promise<MediaLibraryFolder[]> {
  const mediaUserId = await resolveMediaUserId(config);
  const res = await fetch(
    `${config.serverUrl}/Users/${encodeURIComponent(mediaUserId)}/Views`,
    {
      headers: mediaAuthHeaders(config.token),
      signal: AbortSignal.timeout(12_000),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch media libraries (${res.status}).`);
  }
  const data = (await res.json()) as {
    Items?: Array<{ Id?: string; Name?: string; CollectionType?: string }>;
  };
  return (data.Items ?? [])
    .filter((item): item is { Id: string; Name: string; CollectionType?: string } => Boolean(item.Id && item.Name))
    .map((item) => ({
      id: item.Id,
      name: item.Name,
      ...(item.CollectionType ? { collectionType: item.CollectionType } : {}),
    }));
}

/** Lists movies, shows, episodes, or videos from the connected personal server. */
export async function listMediaItems(
  config: PersonalMediaConfig,
  opts: { parentId?: string; searchTerm?: string; limit?: number; startIndex?: number } = {},
): Promise<{ items: MediaItem[]; totalRecordCount: number }> {
  const mediaUserId = await resolveMediaUserId(config);
  const limit = Math.min(Math.max(Math.floor(opts.limit ?? 48), 1), 100);
  const startIndex = Math.max(Math.floor(opts.startIndex ?? 0), 0);

  const params = new URLSearchParams({
    IncludeItemTypes: "Movie,Series,Episode,Video",
    Recursive: "true",
    Fields: "Overview,RunTimeTicks,ProductionYear,ImageTags",
    SortBy: "SortName",
    SortOrder: "Ascending",
    Limit: String(limit),
    StartIndex: String(startIndex),
  });
  if (opts.parentId && SAFE_ID_RE.test(opts.parentId)) {
    params.set("ParentId", opts.parentId);
  }
  if (opts.searchTerm?.trim()) {
    params.set("SearchTerm", opts.searchTerm.trim().slice(0, 120));
  }

  const res = await fetch(
    `${config.serverUrl}/Users/${encodeURIComponent(mediaUserId)}/Items?${params}`,
    {
      headers: mediaAuthHeaders(config.token),
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch media items (${res.status}).`);
  }

  const data = (await res.json()) as {
    TotalRecordCount?: number;
    Items?: Array<{
      Id?: string;
      Name?: string;
      Type?: string;
      SeriesName?: string;
      ParentIndexNumber?: number;
      IndexNumber?: number;
      Overview?: string;
      RunTimeTicks?: number;
      ProductionYear?: number;
      ImageTags?: { Primary?: string };
    }>;
  };

  const items: MediaItem[] = (data.Items ?? [])
    .filter((item): item is NonNullable<typeof item> & { Id: string; Name: string } => Boolean(item.Id && item.Name))
    .map((item) => ({
      id: item.Id,
      name: item.Name,
      type: item.Type || "Video",
      ...(item.SeriesName ? { seriesName: item.SeriesName } : {}),
      ...(typeof item.ParentIndexNumber === "number" ? { seasonNumber: item.ParentIndexNumber } : {}),
      ...(typeof item.IndexNumber === "number" ? { episodeNumber: item.IndexNumber } : {}),
      ...(item.Overview ? { overview: item.Overview.slice(0, 300) } : {}),
      ...(typeof item.RunTimeTicks === "number" ? { runTimeTicks: item.RunTimeTicks } : {}),
      ...(typeof item.ProductionYear === "number" ? { productionYear: item.ProductionYear } : {}),
      hasPoster: Boolean(item.ImageTags?.Primary),
    }));

  return {
    items,
    totalRecordCount: typeof data.TotalRecordCount === "number" ? data.TotalRecordCount : items.length,
  };
}

/** Fetches a poster image from the user's media server so browsers never see tokens or CORS errors. */
export async function fetchMediaPoster(
  config: PersonalMediaConfig,
  itemId: string,
  maxWidth = 320,
): Promise<Response> {
  if (!SAFE_ID_RE.test(itemId)) {
    return new Response("Invalid item id", { status: 400 });
  }
  const width = Math.min(Math.max(Math.floor(maxWidth), 64), 800);
  const res = await fetch(
    `${config.serverUrl}/Items/${encodeURIComponent(itemId)}/Images/Primary?maxWidth=${width}&quality=85`,
    {
      headers: { ...mediaAuthHeaders(config.token), Accept: "image/*" },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!res.ok) {
    return new Response("Poster not found", { status: res.status === 404 ? 404 : 502 });
  }
  return new Response(res.body, {
    status: 200,
    headers: {
      "content-type": res.headers.get("content-type") || "image/jpeg",
      "cache-control": "private, max-age=3600",
    },
  });
}

function randomSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0"))
    .join("")
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 14);
}

/** Creates an HMAC-SHA256 signed opaque stream token (12h expiry) for room playback. */
export async function createShareSession(
  ownerUserId: string,
  itemId: string,
  quality: PersonalMediaQuality = "4",
  nowMs = Date.now(),
): Promise<{ token: string; session: string; exp: number }> {
  if (!SAFE_ID_RE.test(itemId)) {
    throw new Error("Invalid media item ID.");
  }
  const safeQuality: PersonalMediaQuality = VALID_PERSONAL_QUALITIES.includes(quality) ? quality : "4";
  const session = randomSessionId();
  const exp = Math.floor(nowMs / 1000) + STREAM_TOKEN_TTL_SECONDS;
  const payload: StreamTokenPayload = {
    ownerUserId,
    itemId,
    session,
    quality: safeQuality,
    exp,
  };
  const encodedPayload = bytesToBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const key = await deriveHmacKey();
  const sigBuf = await crypto.subtle.sign("HMAC", key, textEncoder.encode(encodedPayload));
  const encodedSig = bytesToBase64Url(new Uint8Array(sigBuf));
  return { token: `${encodedPayload}.${encodedSig}`, session, exp };
}

/** Verifies an HMAC-SHA256 signed stream token and checks expiry. */
export async function verifyShareToken(
  token: string,
  nowMs = Date.now(),
): Promise<StreamTokenPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [encodedPayload, encodedSig] = parts;
  let sigBytes: Uint8Array;
  try {
    sigBytes = base64UrlToBytes(encodedSig);
  } catch {
    return null;
  }
  const key = await deriveHmacKey();
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes as BufferSource,
    textEncoder.encode(encodedPayload),
  );
  if (!valid) return null;

  try {
    const parsed = JSON.parse(textDecoder.decode(base64UrlToBytes(encodedPayload))) as Partial<StreamTokenPayload>;
    if (
      typeof parsed.ownerUserId !== "string" ||
      !parsed.ownerUserId ||
      typeof parsed.itemId !== "string" ||
      !SAFE_ID_RE.test(parsed.itemId) ||
      typeof parsed.session !== "string" ||
      !parsed.session ||
      typeof parsed.quality !== "string" ||
      !VALID_PERSONAL_QUALITIES.includes(parsed.quality as PersonalMediaQuality) ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (parsed.exp <= Math.floor(nowMs / 1000)) return null;
    return parsed as StreamTokenPayload;
  } catch {
    return null;
  }
}

/**
 * Builds the upstream Jellyfin/Emby HLS URL for a shared room session.
 * Uses a single `DeviceId` and `PlaySessionId` so the personal server only
 * transcodes once for all viewers in the room. The token is not in it: send
 * mediaAuthHeaders along.
 */
export function buildPersonalUpstreamUrl(
  config: PersonalMediaConfig,
  payload: StreamTokenPayload,
  file: string,
  query: URLSearchParams,
): string | null {
  if (!file || file.includes("..") || !SAFE_HLS_FILE_RE.test(file)) return null;
  if (!SAFE_ID_RE.test(payload.itemId)) return null;

  const requestedSource = query.get("MediaSourceId") || payload.itemId;
  const mediaSource = SAFE_ID_RE.test(requestedSource) ? requestedSource : payload.itemId;

  const qualityParams =
    payload.quality === "original"
      ? {}
      : CONVERSION_QUALITY[payload.quality];

  const params = new URLSearchParams({
    MediaSourceId: mediaSource,
    PlaySessionId: partySession(payload.session, payload.quality),
    DeviceId: partyDevice(payload.session),
    VideoCodec: "h264",
    AudioCodec: "aac",
    TranscodingMaxAudioChannels: "2",
    SegmentContainer: "ts",
    ...qualityParams,
  });

  for (const tickKey of ["runtimeTicks", "actualSegmentLengthTicks", "StartTimeTicks"]) {
    const val = query.get(tickKey);
    if (val && SAFE_TICKS_RE.test(val)) params.set(tickKey, val);
  }
  for (const intKey of ["VideoStreamIndex", "AudioStreamIndex", "SegmentLength"]) {
    const val = query.get(intKey);
    if (val && SAFE_INT_RE.test(val)) params.set(intKey, val);
  }

  return `${config.serverUrl}/Videos/${encodeURIComponent(payload.itemId)}/${file}?${params}`;
}

/**
 * Rewrites an HLS playlist from a personal Jellyfin/Emby server so that:
 * 1. Any `api_key` / `ApiKey` query parameters are stripped (never leaked to viewers).
 * 2. Absolute `/Videos/<itemId>/...` paths become relative so `hls.js` routes
 *    all sub-playlists and segments back through our signed proxy.
 * 3. Trick-play image streams are omitted.
 */
export function rewriteHlsPlaylist(playlist: string, itemId: string): string {
  const escapedId = itemId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const absPrefixRe = new RegExp(`^(?:https?:\\/\\/[^/]+)?(?:\\/[^?#]*)?\\/Videos\\/${escapedId}\\/`, "i");

  const stripSecretsFromUri = (rawUri: string): string => {
    let uri = rawUri.replace(absPrefixRe, "");
    const qIdx = uri.indexOf("?");
    if (qIdx >= 0) {
      const path = uri.slice(0, qIdx);
      const sp = new URLSearchParams(uri.slice(qIdx + 1));
      sp.delete("api_key");
      sp.delete("ApiKey");
      sp.delete("apiKey");
      sp.delete("DeviceId");
      sp.delete("PlaySessionId");
      const qs = sp.toString();
      uri = qs ? `${path}?${qs}` : path;
    }
    return uri;
  };

  return playlist
    .split("\n")
    .filter((line) => !line.startsWith("#EXT-X-IMAGE-STREAM-INF"))
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        // Rewrite URI="..." attributes inside HLS tags (e.g. #EXT-X-MAP, #EXT-X-MEDIA)
        return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => `URI="${stripSecretsFromUri(uri)}"`);
      }
      return stripSecretsFromUri(trimmed);
    })
    .join("\n");
}

// ---- D1 persistence helpers ----

export async function getUserMediaServer(
  db: D1Database,
  userId: string,
): Promise<UserMediaServerRow | null> {
  return db
    .prepare(
      `SELECT user_id, kind, server_url, encrypted_token, media_user_id, server_name, updated_at
         FROM user_media_servers
        WHERE user_id = ?`,
    )
    .bind(userId)
    .first<UserMediaServerRow>();
}

export async function getDecryptedMediaConfig(
  db: D1Database,
  userId: string,
): Promise<PersonalMediaConfig | null> {
  const row = await getUserMediaServer(db, userId);
  if (!row) return null;
  const token = await decryptMediaToken(row.encrypted_token);
  return {
    kind: row.kind === "emby" ? "emby" : "jellyfin",
    serverUrl: row.server_url,
    token,
    mediaUserId: row.media_user_id,
    serverName: row.server_name,
  };
}

export async function upsertUserMediaServer(
  db: D1Database,
  row: Omit<UserMediaServerRow, "updated_at">,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO user_media_servers
         (user_id, kind, server_url, encrypted_token, media_user_id, server_name, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         kind = excluded.kind,
         server_url = excluded.server_url,
         encrypted_token = excluded.encrypted_token,
         media_user_id = excluded.media_user_id,
         server_name = excluded.server_name,
         updated_at = excluded.updated_at`,
    )
    .bind(
      row.user_id,
      row.kind,
      row.server_url,
      row.encrypted_token,
      row.media_user_id,
      row.server_name,
      Date.now(),
    )
    .run();
}

export async function deleteUserMediaServer(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare("DELETE FROM user_media_servers WHERE user_id = ?")
    .bind(userId)
    .run();
}
