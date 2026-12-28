import { currentUser, unauthorized } from "@/lib/auth";
import { eventIdsForUid, getEvent } from "@/lib/events";
import { ensureSchema } from "@/lib/schema";
import { isServerMember } from "@/lib/servers";
import { bindings } from "@/lib/storage";

export const dynamic = "force-dynamic";

/**
 * The event an .ics posted in chat stands for: `uid` as the file has it, and
 * the server being read (an outside event is only known per server). Null for
 * one that is gone, never added, or in a server this person is not in.
 */
export async function GET(request: Request) {
  const db = bindings().DB;
  if (!db) return Response.json({ event: null });
  const user = await currentUser(request);
  if (!user) return unauthorized();
  await ensureSchema(db);

  const query = new URL(request.url).searchParams;
  const uid = (query.get("uid") || "").slice(0, 500);
  for (const id of await eventIdsForUid(uid, query.get("serverId"))) {
    const event = await getEvent(db, id, user.id);
    if (event && (await isServerMember(db, event.serverId, user.id))) return Response.json({ event });
  }
  return Response.json({ event: null });
}
