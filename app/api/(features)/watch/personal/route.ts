import { currentUser, unauthorized } from "@/lib/auth";
import {
  allowsPrivateMediaServers,
  authenticateMediaServer,
  deleteUserMediaServer,
  encryptMediaToken,
  getUserMediaServer,
  upsertUserMediaServer,
  validateMediaServerUrl,
  verifyMediaServerApiKey,
  type MediaServerKind,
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

  const row = await getUserMediaServer(db, user.id);
  if (!row) {
    return Response.json({ connected: false });
  }
  return Response.json({
    connected: true,
    kind: row.kind === "emby" ? "emby" : "jellyfin",
    serverUrl: row.server_url,
    serverName: row.server_name || row.server_url,
  });
}

export async function POST(request: Request) {
  const user = await currentUser(request);
  if (!user) return unauthorized();
  const db = bindings().DB;
  if (!db) return Response.json({ error: "Database unavailable." }, { status: 503 });
  await ensureSchema(db);

  const body = (await request.json().catch(() => ({}))) as {
    kind?: string;
    serverUrl?: string;
    apiKey?: string;
    username?: string;
    password?: string;
  };

  const kind: MediaServerKind = body.kind === "emby" ? "emby" : "jellyfin";
  const allowPrivate = allowsPrivateMediaServers(Boolean(user.is_admin));
  const validated = validateMediaServerUrl(body.serverUrl ?? "", allowPrivate);
  if (!validated.ok) {
    return Response.json({ error: validated.error }, { status: 400 });
  }

  const apiKey = body.apiKey?.trim() || "";
  const username = body.username?.trim() || "";
  const password = body.password ?? "";

  if (!apiKey && !username) {
    return Response.json(
      { error: "Provide either an API key or a username and password." },
      { status: 400 },
    );
  }

  try {
    const authResult = apiKey
      ? await verifyMediaServerApiKey(validated.url, apiKey)
      : await authenticateMediaServer(validated.url, username, password);

    const encryptedToken = await encryptMediaToken(authResult.token);
    await upsertUserMediaServer(db, {
      user_id: user.id,
      kind,
      server_url: validated.url,
      encrypted_token: encryptedToken,
      media_user_id: authResult.mediaUserId,
      server_name: authResult.serverName,
    });

    return Response.json({
      ok: true,
      connected: true,
      kind,
      serverUrl: validated.url,
      serverName: authResult.serverName,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to connect to media server.";
    return Response.json({ error: message }, { status: 502 });
  }
}

export async function DELETE(request: Request) {
  const user = await currentUser(request);
  if (!user) return unauthorized();
  const db = bindings().DB;
  if (!db) return Response.json({ error: "Database unavailable." }, { status: 503 });
  await ensureSchema(db);

  await deleteUserMediaServer(db, user.id);
  return Response.json({ ok: true, connected: false });
}
