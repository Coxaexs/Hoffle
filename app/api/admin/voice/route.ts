import { adminVoiceRooms, adminVoiceState, setVoiceRegion } from "@/lib/admin-tools";
import { bindings } from "@/lib/storage";
import { loadVoiceRegions } from "@/lib/voice-region-store";
import { requireInstanceAdmin } from "../guard";

export const dynamic = "force-dynamic";

/** This Hoffle's voice servers, and every voice room with the one it uses. */
export async function GET(request: Request) {
  const gate = await requireInstanceAdmin(request);
  if ("response" in gate) return gate.response;
  return Response.json(await adminVoiceState(gate.db, bindings()));
}

/** `{ channelId, region }`: a region's id, or "auto". */
export async function PATCH(request: Request) {
  const gate = await requireInstanceAdmin(request);
  if ("response" in gate) return gate.response;
  const body = (await request.json().catch(() => ({}))) as { channelId?: unknown; region?: unknown };
  const { regions } = await loadVoiceRegions(gate.db, bindings());
  const region = body.region === "auto" ? null : regions.find((one) => one.id === body.region);
  if (typeof body.channelId !== "string" || region === undefined) {
    return Response.json({ error: "Pick a voice room and a server." }, { status: 400 });
  }
  const ok = await setVoiceRegion(gate.db, body.channelId, region, gate.user);
  if (!ok) return Response.json({ error: "No such voice room." }, { status: 404 });
  return Response.json({ rooms: await adminVoiceRooms(gate.db, regions) });
}
