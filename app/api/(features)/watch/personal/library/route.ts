import { currentUser, unauthorized } from "@/lib/auth";
import {
  createShareSession,
  fetchMediaPoster,
  getDecryptedMediaConfig,
  getUserMediaServer,
  listMediaItems,
  listMediaLibraries,
  VALID_PERSONAL_QUALITIES,
  type PersonalMediaQuality,
} from "@/lib/personal-media";
import { ensureSchema } from "@/lib/schema";
import { bindings } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await currentUser(request);
  if (!user) return unauthorized();
  const db = bindings().DB;
  if (!db) return Response.json({ error: "Database unavailable." }, { status: 503 });
  await ensureSchema(db);

  const config = await getDecryptedMediaConfig(db, user.id);
  if (!config) {
    return Response.json({ error: "No personal media server connected." }, { status: 404 });
  }

  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "items";

  try {
    if (action === "libraries") {
      const libraries = await listMediaLibraries(config);
      return Response.json({ libraries });
    }

    if (action === "poster") {
      const itemId = url.searchParams.get("itemId") || "";
      const maxWidth = Number(url.searchParams.get("maxWidth") || 320);
      return await fetchMediaPoster(config, itemId, Number.isFinite(maxWidth) ? maxWidth : 320);
    }

    const parentId = url.searchParams.get("parentId") || undefined;
    const searchTerm = url.searchParams.get("search") || undefined;
    const limitRaw = Number(url.searchParams.get("limit") || 48);
    const startRaw = Number(url.searchParams.get("startIndex") || 0);

    const result = await listMediaItems(config, {
      parentId,
      searchTerm,
      limit: Number.isFinite(limitRaw) ? limitRaw : 48,
      startIndex: Number.isFinite(startRaw) ? startRaw : 0,
    });
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to query media server.";
    return Response.json({ error: message }, { status: 502 });
  }
}

export async function POST(request: Request) {
  const user = await currentUser(request);
  if (!user) return unauthorized();
  const db = bindings().DB;
  if (!db) return Response.json({ error: "Database unavailable." }, { status: 503 });
  await ensureSchema(db);

  const row = await getUserMediaServer(db, user.id);
  if (!row) {
    return Response.json({ error: "No personal media server connected." }, { status: 404 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    itemId?: string;
    title?: string;
    quality?: string;
  };
  const itemId = String(body.itemId ?? "").trim();
  if (!itemId) {
    return Response.json({ error: "Missing media itemId." }, { status: 400 });
  }

  const quality: PersonalMediaQuality = VALID_PERSONAL_QUALITIES.includes(
    body.quality as PersonalMediaQuality,
  )
    ? (body.quality as PersonalMediaQuality)
    : "4";

  try {
    const { token, exp } = await createShareSession(user.id, itemId, quality);
    const streamUrl = `/hangout/api/watch/personal/stream/${token}/master.m3u8`;
    const title = String(body.title ?? "").trim().slice(0, 120) || "Personal Media";
    return Response.json({ ok: true, streamUrl, title, quality, exp });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create shared stream.";
    return Response.json({ error: message }, { status: 400 });
  }
}
