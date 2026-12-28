import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPersonalUpstreamUrl,
  createShareSession,
  decryptMediaToken,
  encryptMediaToken,
  rewriteHlsPlaylist,
  validateMediaServerUrl,
  verifyShareToken,
} from "@/lib/personal-media";
import { ensureSchema } from "@/lib/schema";
import { setBindings } from "@/lib/storage";
import { sqliteAvailable, sqliteD1 } from "./stubs/sqlite-d1";
import * as personalRoute from "@/app/api/(features)/watch/personal/route";
import * as libraryRoute from "@/app/api/(features)/watch/personal/library/route";
import { safeMediaUrl } from "@/lib/lounge-shared";
import * as streamRoute from "@/app/api/(features)/watch/personal/stream/[token]/[...rest]/route";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const mockUser = vi.hoisted(() => ({ current: null as { id: string; is_admin: number } | null }));
vi.mock("@/lib/auth", () => ({
  currentUser: vi.fn(async () => mockUser.current),
  unauthorized: () => Response.json({ error: "Unauthorized" }, { status: 401 }),
}));

describe("Personal media encryption & tokens", () => {
  beforeEach(() => {
    setBindings({ SESSION_SECRET: "test-secret-for-personal-media-1234" });
  });

  afterEach(() => {
    setBindings(null);
  });

  it("encrypts and decrypts API tokens with AES-256-GCM (v1 format, unique IVs)", async () => {
    const plain = "jf_super_secret_api_token_987654321";
    const enc1 = await encryptMediaToken(plain);
    const enc2 = await encryptMediaToken(plain);

    expect(enc1).toMatch(/^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    expect(enc1).not.toBe(enc2);
    expect(enc1).not.toContain(plain);

    expect(await decryptMediaToken(enc1)).toBe(plain);
    expect(await decryptMediaToken(enc2)).toBe(plain);
  });

  it("rejects tampered ciphertext or wrong secret", async () => {
    const enc = await encryptMediaToken("secret-key");
    const parts = enc.split(":");
    const tampered = `${parts[0]}:${parts[1]}:${parts[2].slice(0, -2)}AA`;
    await expect(decryptMediaToken(tampered)).rejects.toThrow();

    setBindings({ SESSION_SECRET: "different-secret-key" });
    await expect(decryptMediaToken(enc)).rejects.toThrow();
  });

  it("signs, verifies, and expires HMAC stream tokens", async () => {
    const now = 1_700_000_000_000;
    const { token, session, exp } = await createShareSession("user-1", "abc123def456", "4", now);

    const verified = await verifyShareToken(token, now + 60_000);
    expect(verified).toEqual({
      ownerUserId: "user-1",
      itemId: "abc123def456",
      session,
      quality: "4",
      exp,
    });

    // Tampered signature rejected
    expect(await verifyShareToken(`${token.slice(0, -2)}xx`, now + 60_000)).toBeNull();
    // Malformed token rejected
    expect(await verifyShareToken("not-a-valid-token", now)).toBeNull();
    // Expired token (after 12h) rejected
    expect(await verifyShareToken(token, now + 12 * 3600 * 1000 + 5000)).toBeNull();
  });

  it("strips api_key and rewrites absolute /Videos paths in HLS playlists", () => {
    const raw = [
      "#EXTM3U",
      "#EXT-X-IMAGE-STREAM-INF:BANDWIDTH=1000,URI=\"trickplay.m3u8\"",
      "#EXT-X-STREAM-INF:BANDWIDTH=4160000",
      "/jellyfin/Videos/item123/main.m3u8?api_key=LEAKED_SECRET&MediaSourceId=item123&DeviceId=dev1",
      "#EXT-X-MAP:URI=\"https://media.example.com/Videos/item123/init.mp4?ApiKey=LEAKED\"",
    ].join("\n");

    const rewritten = rewriteHlsPlaylist(raw, "item123");
    expect(rewritten).not.toContain("LEAKED_SECRET");
    expect(rewritten).not.toContain("LEAKED");
    expect(rewritten).not.toContain("EXT-X-IMAGE-STREAM-INF");
    expect(rewritten).toContain("main.m3u8?MediaSourceId=item123");
    expect(rewritten).toContain('URI="init.mp4"');
  });

  it("builds shared upstream HLS URLs and blocks path traversal", () => {
    const config = {
      kind: "jellyfin" as const,
      serverUrl: "https://media.example.com/jellyfin",
      token: "my-secret-token",
      mediaUserId: "mu1",
      serverName: "Home",
    };
    const payload = {
      ownerUserId: "u1",
      itemId: "item12345678",
      session: "sess999",
      quality: "4" as const,
      exp: 9999999999,
    };

    const url = buildPersonalUpstreamUrl(config, payload, "hls1/main/0.ts", new URLSearchParams("runtimeTicks=10000&api_key=attacker"));
    expect(url).toContain("https://media.example.com/jellyfin/Videos/item12345678/hls1/main/0.ts?");
    // The token goes in the Authorization header: Jellyfin may refuse it in the link.
    expect(url).not.toContain("my-secret-token");
    expect(url).not.toContain("attacker");
    expect(url).toContain("PlaySessionId=sess999-4");
    expect(url).toContain("DeviceId=huddle-party-sess999");
    expect(url).toContain("VideoBitrate=4000000");

    expect(buildPersonalUpstreamUrl(config, payload, "../System/Info", new URLSearchParams())).toBeNull();
    expect(buildPersonalUpstreamUrl(config, payload, "hls1/../../etc/passwd", new URLSearchParams())).toBeNull();
  });
});

describe("SSRF URL validation", () => {
  it("allows valid public HTTPS URLs and normalizes trailing slashes", () => {
    expect(validateMediaServerUrl("https://media.example.com/")).toEqual({
      ok: true,
      url: "https://media.example.com",
    });
    expect(validateMediaServerUrl("https://media.example.com:8920/jellyfin///")).toEqual({
      ok: true,
      url: "https://media.example.com:8920/jellyfin",
    });
  });

  it("blocks HTTP, loopback, private IPs, metadata IPs, credentials, and non-HTTP schemes", () => {
    const blocked = [
      "http://media.example.com",
      "https://localhost:8096",
      "https://sub.localhost",
      "https://127.0.0.1:8096",
      "https://127.1.2.3",
      "https://10.0.0.5",
      "https://172.16.0.1",
      "https://172.31.255.255",
      "https://192.168.1.50",
      "https://169.254.169.254",
      "https://[::1]:8096",
      "https://[fc00::1]",
      "https://[fd12:3456::1]",
      "https://[fe80::1]",
      "https://[::ffff:127.0.0.1]",
      "https://user:pass@media.example.com",
      "file:///etc/passwd",
      "ftp://media.example.com",
      "https://jellyfin",
    ];
    for (const url of blocked) {
      const res = validateMediaServerUrl(url, false);
      expect(res.ok, `Expected ${url} to be blocked`).toBe(false);
    }
  });

  it("allows HTTP and private LAN URLs when allowPrivate is true", () => {
    expect(validateMediaServerUrl("http://192.168.1.50:8096/jellyfin/", true)).toEqual({
      ok: true,
      url: "http://192.168.1.50:8096/jellyfin",
    });
    expect(validateMediaServerUrl("http://localhost:8096", true)).toEqual({
      ok: true,
      url: "http://localhost:8096",
    });
    // Still rejects embedded credentials and non-http(s) schemes even when allowPrivate is true
    expect(validateMediaServerUrl("http://admin:secret@192.168.1.50:8096", true).ok).toBe(false);
    expect(validateMediaServerUrl("file:///etc/passwd", true).ok).toBe(false);
  });
});

describe.skipIf(!sqliteAvailable)("Personal media API routes", () => {
  let db: D1Database;
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    db = sqliteD1();
    await ensureSchema(db);
  });

  beforeEach(async () => {
    await db.prepare("DELETE FROM user_media_servers").run();
    setBindings({ DB: db, SESSION_SECRET: "api-route-test-secret" });
    mockUser.current = null;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setBindings(null);
    mockUser.current = null;
  });

  it("requires authentication on all personal media endpoints", async () => {
    const req = new Request("https://huddle.test/api/watch/personal");
    expect((await personalRoute.GET(req)).status).toBe(401);
    expect((await personalRoute.POST(new Request("https://huddle.test/api/watch/personal", { method: "POST" }))).status).toBe(401);
    expect((await personalRoute.DELETE(new Request("https://huddle.test/api/watch/personal", { method: "DELETE" }))).status).toBe(401);
    expect((await libraryRoute.GET(new Request("https://huddle.test/api/watch/personal/library"))).status).toBe(401);
    expect((await libraryRoute.POST(new Request("https://huddle.test/api/watch/personal/library", { method: "POST" }))).status).toBe(401);
    expect(
      (await streamRoute.GET(
        new Request("https://huddle.test/api/watch/personal/stream/tok/master.m3u8"),
        { params: Promise.resolve({ token: "tok", rest: ["master.m3u8"] }) },
      )).status,
    ).toBe(401);
  });

  it("connects, hides token on GET, mints signed stream URL, proxies HLS for another viewer, and disconnects", async () => {
    mockUser.current = { id: "owner-1", is_admin: 0 };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://media.example.com/System/Info") {
        return Response.json({ ServerName: "Alice's Jellyfin" });
      }
      if (url === "https://media.example.com/Users") {
        return Response.json([{ Id: "jf-user-1", Policy: { IsAdministrator: true } }]);
      }
      if (url.includes("/Videos/movie123/master.m3u8")) {
        // Jellyfin with legacy authorization off takes nothing but this header.
        const auth = new Headers(init?.headers).get("authorization") ?? "";
        if (!/^MediaBrowser .*Token="SECRET_API_KEY"/.test(auth)) return new Response(null, { status: 401 });
        return new Response(
          "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4160000\nmain.m3u8?api_key=SECRET_API_KEY&MediaSourceId=movie123\n",
          { status: 200, headers: { "content-type": "application/vnd.apple.mpegurl" } },
        );
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    // 1. Connect
    const connectRes = await personalRoute.POST(
      new Request("https://huddle.test/api/watch/personal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "jellyfin",
          serverUrl: "https://media.example.com/",
          apiKey: "SECRET_API_KEY",
        }),
      }),
    );
    expect(connectRes.status).toBe(200);
    const connectData = (await connectRes.json()) as Record<string, unknown>;
    expect(connectData).toMatchObject({
      ok: true,
      connected: true,
      kind: "jellyfin",
      serverUrl: "https://media.example.com",
      serverName: "Alice's Jellyfin",
    });

    // 2. GET status never returns token
    const statusRes = await personalRoute.GET(new Request("https://huddle.test/api/watch/personal"));
    const statusText = await statusRes.text();
    expect(statusText).not.toContain("SECRET_API_KEY");
    expect(JSON.parse(statusText)).toEqual({
      connected: true,
      kind: "jellyfin",
      serverUrl: "https://media.example.com",
      serverName: "Alice's Jellyfin",
    });

    // 3. Mint signed stream URL
    const shareRes = await libraryRoute.POST(
      new Request("https://huddle.test/api/watch/personal/library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: "movie123", title: "Spirited Away", quality: "4" }),
      }),
    );
    expect(shareRes.status).toBe(200);
    const shareData = (await shareRes.json()) as { streamUrl: string; title: string };
    expect(shareData.streamUrl).toMatch(/^\/hangout\/api\/watch\/personal\/stream\/[^/]+\/master\.m3u8$/);
    expect(shareData.streamUrl).not.toContain("SECRET_API_KEY");
    // The room has to accept the link, or picking a film does nothing at all.
    expect(safeMediaUrl(shareData.streamUrl)).toBe(shareData.streamUrl);

    // 4. Another signed-in room viewer fetches the proxied playlist
    mockUser.current = { id: "viewer-2", is_admin: 0 };
    const token = shareData.streamUrl.split("/")[6];
    const streamRes = await streamRoute.GET(
      new Request(`https://huddle.test${shareData.streamUrl}`),
      { params: Promise.resolve({ token, rest: ["master.m3u8"] }) },
    );
    expect(streamRes.status).toBe(200);
    const playlist = await streamRes.text();
    expect(playlist).toContain("#EXTM3U");
    expect(playlist).toContain("main.m3u8?MediaSourceId=movie123");
    expect(playlist).not.toContain("SECRET_API_KEY");

    // 5. Disconnect as owner
    mockUser.current = { id: "owner-1", is_admin: 0 };
    const delRes = await personalRoute.DELETE(
      new Request("https://huddle.test/api/watch/personal", { method: "DELETE" }),
    );
    expect(delRes.status).toBe(200);
    const afterStatus = (await (await personalRoute.GET(new Request("https://huddle.test/api/watch/personal"))).json()) as {
      connected: boolean;
    };
    expect(afterStatus.connected).toBe(false);
  });
});
