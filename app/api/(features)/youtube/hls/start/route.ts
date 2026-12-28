import { currentUser, unauthorized } from "@/lib/auth";
import { bindings } from "@/lib/storage";

export const dynamic = "force-dynamic";

const SESSION_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

export async function POST(request: Request) {
  const user = await currentUser(request);
  if (!user) return unauthorized();

  try {
    const body = (await request.json().catch(() => ({}))) as {
      url?: string;
      query?: string;
      startAt?: number;
      maxBitrateMbps?: number;
    };
    const rawUrl = String(body.url || body.query || "").trim();
    if (!rawUrl) {
      return Response.json({ error: "Missing YouTube URL or search query." }, { status: 400 });
    }
    if (rawUrl.startsWith("-") || rawUrl.length > 500) {
      return Response.json({ error: "Give a YouTube link or a few words to search for." }, { status: 400 });
    }

    const payload: Record<string, unknown> = { url: rawUrl };
    if (typeof body.startAt === "number" && Number.isFinite(body.startAt) && body.startAt >= 0) {
      payload.startAt = body.startAt;
    }
    if (
      typeof body.maxBitrateMbps === "number" &&
      Number.isFinite(body.maxBitrateMbps) &&
      body.maxBitrateMbps > 0 &&
      body.maxBitrateMbps <= 50
    ) {
      payload.maxBitrateMbps = body.maxBitrateMbps;
    }

    const helperBase = bindings().MUSIC_HELPER_BASE_URL?.trim() || "http://127.0.0.1:8731";
    const res = await fetch(`${helperBase}/watch/hls/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      id?: string;
      sessionId?: string;
      title?: string;
      duration?: number;
    };

    if (!res.ok || !data.ok || !data.sessionId || !SESSION_ID_RE.test(data.sessionId)) {
      return Response.json(
        { error: data.error || "Failed to start YouTube HLS stream." },
        { status: res.status >= 400 ? res.status : 502 },
      );
    }

    const streamUrl = `/hangout/api/youtube/hls/${data.sessionId}/index.m3u8`;
    return Response.json({
      ok: true,
      id: data.id,
      sessionId: data.sessionId,
      title: data.title,
      duration: data.duration,
      streamUrl,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to start HLS stream";
    return Response.json({ error: message }, { status: 500 });
  }
}
