import { currentUser, unauthorized } from "@/lib/auth";
import { listTickets } from "@/lib/event-night";
import { ensureSchema } from "@/lib/schema";
import { isServerMember } from "@/lib/servers";
import { bindings } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** Ticket stubs: the past nights you came to in a server. */
export async function GET(request: Request) {
  const db = bindings().DB;
  if (!db) return Response.json({ tickets: [] });
  const user = await currentUser(request);
  if (!user) return unauthorized();
  await ensureSchema(db);

  const serverId = new URL(request.url).searchParams.get("serverId") || "";
  if (!serverId || !(await isServerMember(db, serverId, user.id))) return Response.json({ tickets: [] });
  return Response.json({ tickets: await listTickets(db, serverId, user.id) });
}
