import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const authState = {
  user: { id: "u1", display_name: "Ana" } as Record<string, unknown> | null,
};

vi.mock("@/lib/auth", () => ({
  currentUser: async () => authState.user,
  unauthorized: () => Response.json({ error: "Unauthorized" }, { status: 401 }),
}));

vi.mock("@/lib/storage", () => ({
  bindings: () => ({ MUSIC_HELPER_BASE_URL: "http://helper.local:8731" }),
}));

import { POST as startHls } from "@/app/api/(features)/youtube/hls/start/route";
import { GET as getHlsFile, HEAD as headHlsFile } from "@/app/api/(features)/youtube/hls/[session]/[file]/route";
import { startYouTubeHls } from "@/app/lib/youtube-hls";
import { isHlsPlaylistUrl } from "@/app/lib/watch-source";

function postStart(body: Record<string, unknown>) {
  return startHls(
    new Request("http://chat.example/hangout/api/youtube/hls/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function getFile(session: string, file: string, method: "GET" | "HEAD" = "GET") {
  const req = new Request(`http://chat.example/hangout/api/youtube/hls/${session}/${file}`, { method });
  const handler = method === "HEAD" ? headHlsFile : getHlsFile;
  return handler(req, { params: Promise.resolve({ session, file }) });
}

beforeEach(() => {
  authState.user = { id: "u1", display_name: "Ana" };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/youtube/hls/start", () => {
  it("requires an authenticated user", async () => {
    authState.user = null;
    const res = await postStart({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
    expect(res.status).toBe(401);
  });

  it("rejects empty input, leading dash, and overly long strings", async () => {
    expect((await postStart({})).status).toBe(400);
    expect((await postStart({ url: "   " })).status).toBe(400);
    expect((await postStart({ url: "--exec=rm -rf /" })).status).toBe(400);
    expect((await postStart({ query: "-f best" })).status).toBe(400);
    expect((await postStart({ url: "a".repeat(501) })).status).toBe(400);
  });

  it("forwards valid requests to the music helper and returns a /hangout HLS streamUrl", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) =>
      Response.json({
        ok: true,
        id: "dQw4w9WgXcQ",
        sessionId: "dQw4w9WgXcQ_1a2b3c4d",
        title: "Rick Astley",
        duration: 213,
        stream_path: "/watch/hls/dQw4w9WgXcQ_1a2b3c4d/index.m3u8",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await postStart({
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      startAt: 30,
      maxBitrateMbps: 4,
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toEqual({
      ok: true,
      id: "dQw4w9WgXcQ",
      sessionId: "dQw4w9WgXcQ_1a2b3c4d",
      title: "Rick Astley",
      duration: 213,
      streamUrl: "/hangout/api/youtube/hls/dQw4w9WgXcQ_1a2b3c4d/index.m3u8",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://helper.local:8731/watch/hls/start");
    expect(JSON.parse(String(init.body))).toEqual({
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      startAt: 30,
      maxBitrateMbps: 4,
    });
  });

  it("rejects unsafe sessionId values from upstream", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          ok: true,
          id: "abc",
          sessionId: "../evil",
          title: "Bad",
        }),
      ),
    );
    const res = await postStart({ url: "https://youtu.be/dQw4w9WgXcQ" });
    expect(res.status).toBe(502);
  });
});

describe("GET/HEAD /api/youtube/hls/[session]/[file]", () => {
  it("requires authentication", async () => {
    authState.user = null;
    const res = await getFile("sess_1234", "index.m3u8");
    expect(res.status).toBe(401);
  });

  it("rejects path traversal and invalid filenames", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect((await getFile("../etc", "index.m3u8")).status).toBe(400);
    expect((await getFile("ab", "index.m3u8")).status).toBe(400);
    expect((await getFile("sess_1234", "../secret.m3u8")).status).toBe(400);
    expect((await getFile("sess_1234", "foo..bar.ts")).status).toBe(400);
    expect((await getFile("sess_1234", "video.mp4")).status).toBe(400);
    expect((await getFile("sess_1234", "passwd")).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("proxies .m3u8 playlists with proper Content-Type and Cache-Control: no-cache", async () => {
    const playlist = "#EXTM3U\n#EXT-X-TARGETDURATION:4\nseg_00000.ts\n";
    const fetchMock = vi.fn(async (..._args: unknown[]) => new Response(playlist, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await getFile("dQw4w9WgXcQ_1a2b", "index.m3u8");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/vnd.apple.mpegurl");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(await res.text()).toBe(playlist);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://helper.local:8731/watch/hls/dQw4w9WgXcQ_1a2b/index.m3u8",
    );
  });

  it("proxies .ts and .m4s segments with correct MIME types and supports HEAD", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array([0x47, 0x40, 0x11]), { status: 200 })),
    );

    const tsRes = await getFile("dQw4w9WgXcQ_1a2b", "seg_00000.ts");
    expect(tsRes.status).toBe(200);
    expect(tsRes.headers.get("content-type")).toBe("video/mp2t");

    const m4sRes = await getFile("dQw4w9WgXcQ_1a2b", "seg_00001.m4s");
    expect(m4sRes.status).toBe(200);
    expect(m4sRes.headers.get("content-type")).toBe("video/iso.segment");

    const headRes = await getFile("dQw4w9WgXcQ_1a2b", "seg_00000.ts", "HEAD");
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("content-type")).toBe("video/mp2t");
    expect(await headRes.text()).toBe("");
  });
});

describe("startYouTubeHls client helper", () => {
  it("returns HLS stream metadata on success", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) =>
      Response.json({
        ok: true,
        id: "dQw4w9WgXcQ",
        sessionId: "dQw4w9WgXcQ_abcd",
        title: "Demo Video",
        duration: 180,
        streamUrl: "/hangout/api/youtube/hls/dQw4w9WgXcQ_abcd/index.m3u8",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await startYouTubeHls("https://youtu.be/dQw4w9WgXcQ", { maxBitrateMbps: 6 });
    expect(result).toEqual({
      streamUrl: "/hangout/api/youtube/hls/dQw4w9WgXcQ_abcd/index.m3u8",
      title: "Demo Video",
      id: "dQw4w9WgXcQ",
      sessionId: "dQw4w9WgXcQ_abcd",
      duration: 180,
      mode: "hls",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/hangout/api/youtube/hls/start");
  });

  it("falls back to /api/youtube/download when HLS start returns 404 or 501", async () => {
    for (const status of [404, 501, 500]) {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(Response.json({ error: "Not implemented" }, { status }))
        .mockResolvedValueOnce(
          Response.json({
            ok: true,
            id: "dQw4w9WgXcQ",
            title: "Fallback Video",
            duration: 120,
            streamUrl: "/hangout/api/youtube/stream/dQw4w9WgXcQ.mp4",
          }),
        );
      vi.stubGlobal("fetch", fetchMock);

      const result = await startYouTubeHls("https://youtu.be/dQw4w9WgXcQ");
      expect(result).toEqual({
        streamUrl: "/hangout/api/youtube/stream/dQw4w9WgXcQ.mp4",
        title: "Fallback Video",
        id: "dQw4w9WgXcQ",
        duration: 120,
        mode: "download",
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[0]?.[0]).toBe("/hangout/api/youtube/hls/start");
      expect(fetchMock.mock.calls[1]?.[0]).toBe("/hangout/api/youtube/download");
    }
  });

  it("falls back to /api/youtube/download when HLS start throws a network error", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          id: "abc12345678",
          title: "Recovered",
          streamUrl: "/hangout/api/youtube/stream/abc12345678.mp4",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await startYouTubeHls("lofi beats");
    expect(result.mode).toBe("download");
    expect(result.streamUrl).toBe("/hangout/api/youtube/stream/abc12345678.mp4");
  });

  it("does not fall back on 401 unauthorized", async () => {
    const fetchMock = vi.fn(async () => Response.json({ error: "Unauthorized" }, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(startYouTubeHls("https://youtu.be/dQw4w9WgXcQ")).rejects.toThrow(/Unauthorized/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("isHlsPlaylistUrl", () => {
  it("detects .m3u8 URLs including /hangout/api/youtube/hls paths", () => {
    expect(isHlsPlaylistUrl("/hangout/api/youtube/hls/abc_1234/index.m3u8")).toBe(true);
    expect(isHlsPlaylistUrl("https://cdn.example.com/live/master.M3U8?token=1")).toBe(true);
    expect(isHlsPlaylistUrl("/hangout/api/youtube/stream/dQw4w9WgXcQ.mp4")).toBe(false);
    expect(isHlsPlaylistUrl("")).toBe(false);
  });
});
