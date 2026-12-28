import { currentUser, unauthorized } from "@/lib/auth";
import { PARTY_USER_AGENT } from "@/lib/jellyfin-proxy";
import {
  buildPersonalUpstreamUrl,
  getDecryptedMediaConfig,
  rewriteHlsPlaylist,
  verifyShareToken,
} from "@/lib/personal-media";
import { ensureSchema } from "@/lib/schema";
import { bindings } from "@/lib/storage";

export const dynamic = "force-dynamic";

async function handleStream(
  request: Request,
  context: { params: Promise<{ token: string; rest: string[] }> },
): Promise<Response> {
  const user = await currentUser(request);
  if (!user) return unauthorized();

  const db = bindings().DB;
  if (!db) return new Response("Database unavailable", { status: 503 });
  await ensureSchema(db);

  const { token, rest } = await context.params;
  const payload = await verifyShareToken(token);
  if (!payload) {
    return new Response("Invalid or expired stream token", { status: 403 });
  }

  const file = Array.isArray(rest) ? rest.join("/") : "";
  const config = await getDecryptedMediaConfig(db, payload.ownerUserId);
  if (!config) {
    return new Response("Media server is no longer connected", { status: 404 });
  }

  const query = new URL(request.url).searchParams;
  const upstreamUrl = buildPersonalUpstreamUrl(config, payload, file, query);
  if (!upstreamUrl) {
    return new Response("Bad stream request", { status: 400 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers: {
        "User-Agent": PARTY_USER_AGENT,
        "X-Emby-Token": config.token,
      },
    });
  } catch {
    return new Response("Personal media server is unreachable", { status: 502 });
  }

  if (!upstream.ok) {
    return new Response("Media server refused the stream", {
      status: upstream.status === 401 || upstream.status === 403 ? 403 : 502,
    });
  }

  const isPlaylist = file.endsWith(".m3u8");
  if (request.method === "HEAD") {
    return new Response(null, {
      status: 200,
      headers: {
        "content-type": isPlaylist
          ? "application/vnd.apple.mpegurl"
          : upstream.headers.get("content-type") || "video/mp2t",
        ...(upstream.headers.get("content-length")
          ? { "content-length": upstream.headers.get("content-length")! }
          : {}),
        "cache-control": isPlaylist ? "no-store" : "private, max-age=3600",
      },
    });
  }

  if (isPlaylist) {
    const rewritten = rewriteHlsPlaylist(await upstream.text(), payload.itemId);
    return new Response(rewritten, {
      status: 200,
      headers: {
        "content-type": "application/vnd.apple.mpegurl",
        "cache-control": "no-store",
      },
    });
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "content-type": upstream.headers.get("content-type") || "video/mp2t",
      ...(upstream.headers.get("content-length")
        ? { "content-length": upstream.headers.get("content-length")! }
        : {}),
      "cache-control": "private, max-age=3600",
    },
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string; rest: string[] }> },
) {
  return handleStream(request, context);
}

export async function HEAD(
  request: Request,
  context: { params: Promise<{ token: string; rest: string[] }> },
) {
  return handleStream(request, context);
}
