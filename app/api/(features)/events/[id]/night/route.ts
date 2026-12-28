import { currentUser, unauthorized, type User } from "@/lib/auth";
import { enforceAutomod } from "@/lib/automod";
import { actOnNight, loadNight, parseNightAction, type NightEvent } from "@/lib/event-night";
import { publishStructureChange } from "@/lib/hub-client";
import { can, Permission } from "@/lib/permissions";
import { ensureSchema } from "@/lib/schema";
import { isServerMember } from "@/lib/servers";
import { bindings } from "@/lib/storage";
import { activeUntil, timedOutResponse } from "@/lib/timeouts";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** The database, who is asking, and the event if they are in its server. */
async function nightFor(
  request: Request,
  context: Context,
): Promise<Response | { db: D1Database; user: User; event: NightEvent }> {
  const db = bindings().DB;
  if (!db) return Response.json({ error: "Message storage is not connected." }, { status: 503 });
  const user = await currentUser(request);
  if (!user) return unauthorized();
  await ensureSchema(db);
  const event = await db
    .prepare("SELECT id, server_id, starts_at, ends_at FROM server_events WHERE id = ?")
    .bind((await context.params).id)
    .first<NightEvent>();
  if (!event) return Response.json({ error: "That event is gone." }, { status: 404 });
  if (!(await isServerMember(db, event.server_id, user.id))) {
    return Response.json({ error: "You are not in that server." }, { status: 403 });
  }
  return { db, user, event };
}

export async function GET(request: Request, context: Context) {
  const found = await nightFor(request, context);
  if (found instanceof Response) return found;
  return Response.json({ night: await loadNight(found.db, found.event, found.user.id) });
}

/** Seal an envelope, say you're here, open them, guess or vote. Returns the night after it. */
export async function POST(request: Request, context: Context) {
  const found = await nightFor(request, context);
  if (found instanceof Response) return found;
  const { db, user, event } = found;

  const input = parseNightAction((await request.json().catch(() => ({}))) as Record<string, unknown>);
  if (!input) return Response.json({ error: "Write something to put in the envelope." }, { status: 400 });

  // An envelope is read by others later, so it gets the same gates as a message.
  if (input.action === "seal") {
    const member = await db
      .prepare("SELECT timeout_until FROM server_members WHERE server_id = ? AND user_id = ?")
      .bind(event.server_id, user.id)
      .first<{ timeout_until: string | null }>();
    const until = activeUntil(member?.timeout_until);
    if (until) return timedOutResponse(until);
    const refused = await enforceAutomod(db, {
      serverId: event.server_id,
      channelId: null,
      userId: user.id,
      text: input.text,
      checkRepeat: false,
      mayModerate: () => can(db, user.id, event.server_id, Permission.MODERATE),
    });
    if (refused) return refused;
  }

  const problem = await actOnNight(db, event, user.id, input);
  if (problem) return Response.json({ error: problem }, { status: 409 });
  await publishStructureChange(event.server_id);
  return Response.json({ night: await loadNight(db, event, user.id) });
}
