import { currentUser, unauthorized } from "@/lib/auth";
import { bindings } from "@/lib/storage";
import { loadVoiceRegions } from "@/lib/voice-region-store";
import { toPublicVoiceRegion } from "@/lib/voice-regions";

export const dynamic = "force-dynamic";

/** The voice servers a room can be set to, by name and capacity metadata only. */
export async function GET(request: Request) {
  if (!(await currentUser(request))) return unauthorized();
  const { regions } = await loadVoiceRegions(bindings().DB, bindings());
  return Response.json({ regions: regions.map(toPublicVoiceRegion) });
}
