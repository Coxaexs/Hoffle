import { adminSetVoiceRegions, adminVoiceState } from "@/lib/admin-tools";
import { checkLiveKit } from "@/lib/livekit-admin";
import { bindings } from "@/lib/storage";
import { normalizeRegionUrl, parseVoiceRegions } from "@/lib/voice-regions";
import { requireInstanceAdmin } from "../../guard";

export const dynamic = "force-dynamic";

/** `{ regions: [{ id?, name, url }] }`, in order: the first is what "Automatic" uses. */
export async function PUT(request: Request) {
  const gate = await requireInstanceAdmin(request);
  if ("response" in gate) return gate.response;
  const body = (await request.json().catch(() => ({}))) as { regions?: unknown };
  const parsed = parseVoiceRegions(body?.regions);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  await adminSetVoiceRegions(gate.db, bindings(), parsed.regions, gate.user);
  return Response.json(await adminVoiceState(gate.db, bindings()));
}

/** Forgets the saved list, so the addresses in .env apply again. */
export async function DELETE(request: Request) {
  const gate = await requireInstanceAdmin(request);
  if ("response" in gate) return gate.response;
  await adminSetVoiceRegions(gate.db, bindings(), null, gate.user);
  return Response.json(await adminVoiceState(gate.db, bindings()));
}

/** `{ url }`: does a LiveKit answer there, and does it take this Hoffle's key? */
export async function POST(request: Request) {
  const gate = await requireInstanceAdmin(request);
  if ("response" in gate) return gate.response;
  const body = (await request.json().catch(() => ({}))) as { url?: unknown };
  const url = normalizeRegionUrl(body?.url);
  if (!url) return Response.json({ error: "Use an address like wss://voice.example.com." }, { status: 400 });
  return Response.json({ result: await checkLiveKit(bindings(), url) });
}
