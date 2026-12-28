import type { FriendUser } from "@/lib/friends";
import type { VoiceParticipant } from "@/lib/protocol";
import type { PublicChannel, PublicServer } from "@/lib/servers";
import { liveActivity, liveSpotify, type ProfileActivity, type SpotifyActivity } from "@/lib/users";

/** What one friend is up to right now. */
export interface ActiveFriend {
  friend: FriendUser;
  /** The game or app they share, while it is still live. */
  activity?: ProfileActivity;
  /** The song they are listening to, while it is still playing. */
  song?: SpotifyActivity;
}

/** One card in the Friends page's Active Now column: a voice room with every friend in it, or one friend. */
export interface ActiveNowEntry {
  /** At least one, by name. */
  friends: ActiveFriend[];
  /** The voice room they are in, when it is in a server you are in too. */
  room?: { server: PublicServer; channel: PublicChannel; people: VoiceParticipant[] };
}

/**
 * Friends who are doing something: sitting in a voice room you can see, or
 * sharing a game or a song while online. Rooms come first because you can
 * join them, then games, then music; by name within each. Friends in the same
 * room share one entry.
 */
export function activeNow(
  friends: FriendUser[],
  online: Set<string>,
  voice: Record<string, VoiceParticipant[]>,
  servers: PublicServer[],
  now = Date.now(),
): ActiveNowEntry[] {
  const places = new Map<string, { server: PublicServer; channel: PublicChannel }>();
  for (const server of servers) {
    for (const channel of server.channels) places.set(channel.id, { server, channel });
  }
  const roomOf = new Map<string, NonNullable<ActiveNowEntry["room"]>>();
  for (const [channelId, seats] of Object.entries(voice)) {
    const place = places.get(channelId);
    if (!place) continue;
    // Two tabs of one person are one person in the room.
    const people = [...new Map(seats.filter((seat) => !seat.bot).map((seat) => [seat.id, seat])).values()];
    for (const person of people) {
      if (!roomOf.has(person.id)) roomOf.set(person.id, { ...place, people });
    }
  }

  const entries: ActiveNowEntry[] = [];
  const byRoom = new Map<string, ActiveNowEntry>();
  for (const friend of [...friends].sort((a, b) => a.displayName.localeCompare(b.displayName))) {
    const room = roomOf.get(friend.id);
    const here = online.has(friend.id);
    const activity = here ? liveActivity(friend.activity, now) : null;
    const song = here ? liveSpotify(friend.spotifyActivity, now) : null;
    if (!room && !activity && !song) continue;
    const active: ActiveFriend = { friend, ...(activity ? { activity } : {}), ...(song ? { song } : {}) };
    const shared = room && byRoom.get(room.channel.id);
    if (shared) {
      shared.friends.push(active);
      continue;
    }
    const entry: ActiveNowEntry = { friends: [active], ...(room ? { room } : {}) };
    if (room) byRoom.set(room.channel.id, entry);
    entries.push(entry);
  }
  const rank = (entry: ActiveNowEntry) => (entry.room ? 0 : entry.friends[0].activity ? 1 : 2);
  // The sort is stable, so names stay in order within each kind.
  return entries.sort((a, b) => rank(a) - rank(b));
}
