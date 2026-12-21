/**
 * The LiveKit server API, for the hub's sweep (see livekit-sweep.ts): which
 * rooms exist on each region and who is in them, and removing or silencing a
 * participant. Every call is best effort — a region that does not answer is
 * skipped, and the next sweep tries again.
 */

import { RoomServiceClient, type ParticipantPermission } from "livekit-server-sdk";
import type { LiveKitRoomView } from "./livekit-sweep";
import { loadVoiceRegions } from "./voice-region-store";
import type { RegionEnv } from "./voice-regions";

type LiveKitEnv = RegionEnv & {
  LIVEKIT_API_KEY?: string;
  LIVEKIT_API_SECRET?: string;
};

/** A LiveKit room on one region, with the client that reaches it. */
export interface RegionRoom extends LiveKitRoomView {
  client: RoomServiceClient;
}

/** One client per configured region, keyed by its API address; none without keys. */
export async function liveKitClients(env: LiveKitEnv, db: D1Database | null | undefined): Promise<RoomServiceClient[]> {
  const key = env.LIVEKIT_API_KEY?.trim();
  const secret = env.LIVEKIT_API_SECRET?.trim();
  if (!key || !secret) return [];
  const hosts = new Set((await loadVoiceRegions(db, env)).regions.map((region) => apiHost(region.url)));
  return [...hosts].map((host) => new RoomServiceClient(host, key, secret));
}

const apiHost = (url: string) => url.replace(/^ws(s?):\/\//i, "http$1://");

export type LiveKitCheck = "ok" | "wrong-key" | "no-answer" | "no-keys";
const CHECK_TIMEOUT_MS = 6000;

/** Whether a LiveKit answers at this address and accepts this Hoffle's key. */
export async function checkLiveKit(env: LiveKitEnv, url: string): Promise<LiveKitCheck> {
  const key = env.LIVEKIT_API_KEY?.trim();
  const secret = env.LIVEKIT_API_SECRET?.trim();
  if (!key || !secret) return "no-keys";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      new RoomServiceClient(apiHost(url), key, secret).listRooms(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), CHECK_TIMEOUT_MS);
      }),
    ]);
    return "ok";
  } catch (error) {
    return (error as { status?: number } | null)?.status === 401 ? "wrong-key" : "no-answer";
  } finally {
    clearTimeout(timer);
  }
}

const STANDARD_PARTICIPANT = 0;

/** Every occupied room on every region, with its ordinary participants. */
export async function liveKitRooms(clients: RoomServiceClient[], only?: Set<string>): Promise<RegionRoom[]> {
  const perRegion = await Promise.all(
    clients.map(async (client) => {
      const rooms = await client.listRooms(only ? [...only] : undefined).catch(() => []);
      return Promise.all(
        rooms
          .filter((room) => room.numParticipants > 0)
          .map(async (room) => {
            const people = await client.listParticipants(room.name).catch(() => []);
            return {
              client,
              name: room.name,
              participants: people
                .filter((person) => person.kind === STANDARD_PARTICIPANT)
                .map((person) => ({
                  identity: person.identity,
                  joinedAt: Number(person.joinedAtMs) || Number(person.joinedAt) * 1000,
                  canPublish: person.permission?.canPublish === true,
                })),
            };
          }),
      );
    }),
  );
  return perRegion.flat();
}

export async function removeFromLiveKit(client: RoomServiceClient, room: string, identity: string): Promise<void> {
  await client.removeParticipant(room, identity).catch(() => undefined);
}

/** Keeps them listening; a seat later allowed to speak is given it back by `permitInLiveKit`. */
export async function silenceInLiveKit(client: RoomServiceClient, room: string, identity: string): Promise<void> {
  await client
    .updateParticipant(room, identity, { permission: { canPublish: false, canSubscribe: true, canPublishData: true } })
    .catch(() => undefined);
}

/**
 * Gives a connected participant these permissions in place, so a seat brought
 * on stage or server-unmuted can publish without reconnecting. True once the
 * region it sits on took the change; false when it is connected nowhere (the
 * caller then falls back to a fresh token and a reconnect).
 */
export async function permitInLiveKit(
  clients: RoomServiceClient[],
  room: string,
  identity: string,
  permission: Partial<ParticipantPermission>,
): Promise<boolean> {
  const taken = await Promise.all(
    clients.map((client) =>
      client.updateParticipant(room, identity, { permission }).then(
        () => true,
        () => false,
      ),
    ),
  );
  return taken.includes(true);
}
