import { currentUser, unauthorized } from "@/lib/auth";
import { bindings } from "@/lib/storage";

export const dynamic = "force-dynamic";

const SESSION_RE = /^[A-Za-z0-9_-]{4,64}$/;
const FILE_RE = /^[A-Za-z0-9_.-]{1,64}\.(m3u8|ts|m4s)$/;

function contentTypeFor(file: string): string {
  if (file.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
  if (file.endsWith(".m4s")) return "video/iso.segment";
  return "video/mp2t";
}

export const HEAD = GET;

export async function GET(
  request: Request,
  context: { params: Promise<{ session: string; file: string }> },
) {
  const user = await currentUser(request);
  if (!user) return unauthorized();

  const { session, file } = await context.params;
  if (!SESSION_RE.test(session) || !FILE_RE.test(file) || file.includes("..")) {
    return new Response("Invalid HLS segment path", { status: 400 });
  }

  const helperBase = bindings().MUSIC_HELPER_BASE_URL?.trim() || "http://127.0.0.1:8731";
  const upstreamUrl = `${helperBase}/watch/hls/${session}/${file}`;

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method: "GET",
      signal: AbortSignal.timeout(15000),
    });

    if (!upstreamRes.ok) {
      return new Response("HLS segment not found", { status: upstreamRes.status });
    }

    const resHeaders = new Headers();
    const contentLength = upstreamRes.headers.get("content-length");
    if (contentLength) resHeaders.set("content-length", contentLength);

    resHeaders.set("content-type", contentTypeFor(file));
    if (file.endsWith(".m3u8")) {
      resHeaders.set("cache-control", "no-cache");
    } else {
      resHeaders.set(
        "cache-control",
        upstreamRes.headers.get("cache-control") || "public, max-age=3600",
      );
    }

    return new Response(request.method === "HEAD" ? null : upstreamRes.body, {
      status: upstreamRes.status,
      headers: resHeaders,
    });
  } catch (error) {
    console.error("youtube hls proxy failed", error);
    return new Response("HLS proxy error", { status: 502 });
  }
}
