/**
 * Side talk: two or three people at the table lean in and talk among
 * themselves while everyone else carries on, quieter, in the background.
 *
 * Unlike a whisper nothing here is private: every microphone still reaches the
 * whole room, everyone can see who is in a side talk, and each listener's own
 * app does the lowering. The one rule everything follows: nobody can pull you
 * away from the table but you. Leaning in to someone there changes only your
 * own sound (and how loud you are to the rest); theirs changes once they lean
 * back. A side talk already going is open: anyone may walk up and join it.
 */

/** How long an unanswered lean lasts, and how long its light shows. */
export const LEAN_MS = 10_000;
/** A tap that lands just as the light goes out still counts as an answer. */
export const LEAN_GRACE_MS = 3_000;
/** After a lean nobody answered, how long before the same person can be asked again. */
export const LEAN_AGAIN_MS = 30_000;
/** A side talk in which nobody has spoken for this long ends by itself. */
export const SIDE_TALK_QUIET_MS = 25_000;
/** With fewer people than this there is no table left to lean away from. */
export const SIDE_TALK_MIN_PEOPLE = 3;
/** From a side talk: how loud the rest of the table sounds, in percent of its usual loudness. */
export const TABLE_LEVEL_DEFAULT = 60;
/** From the table: how loud other people's side talks sound. A murmur, so the table keeps its thread. */
export const MURMUR_LEVEL_DEFAULT = 35;

/** The part of a seat side talk cares about; both the hub's and the clients' seats fit. */
export interface SideSeat {
  connectionId: string;
  /** The side talk this seat is in; everyone with the same id is in it together. */
  sideTalk?: string | null;
  /** The seat this one is leaning in to, not answered yet. */
  leaningTo?: string | null;
  /** Hub-clock ms of that lean. */
  leaningAt?: number | null;
  bot?: boolean;
  recorder?: boolean;
  discord?: boolean;
}

export type SideState = Pick<SideSeat, "sideTalk" | "leaningTo" | "leaningAt">;

/** Whether a seat can be in a side talk: a person, on a Hoffle app that can answer. */
export function canSideTalk(seat: SideSeat): boolean {
  return !seat.bot && !seat.recorder && !seat.discord;
}

/**
 * What each seat's stored state amounts to now, given who is still in the room:
 * a side talk needs two people, a lean needs its target and runs out. Read this
 * way, nothing has to be cleaned up when a seat leaves or its socket drops.
 */
export function sideStates(seats: readonly SideSeat[], now: number, window = LEAN_MS): Map<string, SideState> {
  const here = new Set(seats.map((seat) => seat.connectionId));
  const sizes = new Map<string, number>();
  for (const { sideTalk } of seats) if (sideTalk) sizes.set(sideTalk, (sizes.get(sideTalk) ?? 0) + 1);
  return new Map(seats.map((seat) => {
    const leaning = Boolean(seat.leaningTo && here.has(seat.leaningTo) && now - (seat.leaningAt ?? 0) < window);
    return [seat.connectionId, {
      sideTalk: seat.sideTalk && (sizes.get(seat.sideTalk) ?? 0) > 1 ? seat.sideTalk : null,
      leaningTo: leaning ? seat.leaningTo : null,
      leaningAt: leaning ? seat.leaningAt : null,
    }];
  }));
}

/**
 * `from` leans in to `to`. Someone in a side talk is simply joined there. When
 * `to` was already leaning this way it is the answer, and they are in a side
 * talk together; otherwise it is only a lean, and `to` stays as they were.
 * Returns the seats that change.
 */
export function leanIn(
  seats: readonly SideSeat[], from: string, to: string, now: number, newId: () => string,
): Map<string, SideState> {
  const changes = new Map<string, SideState>();
  const byId = new Map(seats.map((seat) => [seat.connectionId, seat]));
  const target = byId.get(to);
  const self = byId.get(from);
  if (!self || !target || from === to || !canSideTalk(self) || !canSideTalk(target)) return changes;

  const states = sideStates(seats, now, LEAN_MS + LEAN_GRACE_MS);
  const me = states.get(from)!;
  const them = states.get(to)!;
  if (me.sideTalk && me.sideTalk === them.sideTalk) return changes;

  // A side talk is open to whoever walks up to it.
  if (them.sideTalk) {
    changes.set(from, { sideTalk: them.sideTalk, leaningTo: null, leaningAt: null });
    return changes;
  }

  // They asked me, or they asked someone in my side talk: any of us may let them in.
  const askedMe = them.leaningTo === from;
  const askedUs = Boolean(me.sideTalk && them.leaningTo && states.get(them.leaningTo)?.sideTalk === me.sideTalk);
  if (askedMe || askedUs) {
    const joined = { sideTalk: me.sideTalk || newId(), leaningTo: null, leaningAt: null };
    changes.set(from, joined);
    changes.set(to, joined);
  } else {
    changes.set(from, { sideTalk: me.sideTalk, leaningTo: to, leaningAt: now });
  }
  return changes;
}

/** The other people in this seat's side talk. */
export function sideTalkWith<T extends SideSeat>(seats: readonly T[], id: string | null): T[] {
  const mine = seats.find((seat) => seat.connectionId === id)?.sideTalk;
  return mine ? seats.filter((seat) => seat.sideTalk === mine && seat.connectionId !== id) : [];
}

/** Who is leaning in to this seat, or to the side talk it is in, newest first. */
export function leaningIn<T extends SideSeat>(seats: readonly T[], id: string | null): T[] {
  if (!id) return [];
  const ours = new Set([id, ...sideTalkWith(seats, id).map((seat) => seat.connectionId)]);
  return seats
    .filter((seat) => seat.leaningTo && ours.has(seat.leaningTo) && !ours.has(seat.connectionId))
    .sort((a, b) => (b.leaningAt ?? 0) - (a.leaningAt ?? 0));
}

/**
 * Whose voices this listener hears turned down instead of in full.
 *
 * Leaning in or in a side talk: everyone but the people it is with. At the
 * table: only those who have turned away to talk to someone else.
 */
export function heardQuietly(seats: readonly SideSeat[], listener: string | null): Set<string> {
  const quiet = new Set<string>();
  const me = seats.find((seat) => seat.connectionId === listener);
  if (!me) return quiet;
  const target = me.leaningTo ? seats.find((seat) => seat.connectionId === me.leaningTo) : undefined;
  const away = Boolean(me.sideTalk || target);
  for (const seat of seats) {
    if (seat === me || seat.bot || seat.recorder) continue;
    const near = away
      ? (me.sideTalk && seat.sideTalk === me.sideTalk)
        || seat === target
        || (target?.sideTalk && seat.sideTalk === target.sideTalk)
      : seat.leaningTo === listener || (!seat.sideTalk && !seat.leaningTo);
    if (!near) quiet.add(seat.connectionId);
  }
  return quiet;
}

/**
 * The gain that makes a voice sound `level` (0 to 1) as loud. Loudness follows
 * roughly the 0.6 power of amplitude, so a plain 0.6 gain would hardly be
 * noticed; 60% as loud is about 7 dB down.
 */
export function tableGain(level: number): number {
  return Math.max(0, Math.min(1, level)) ** (1 / 0.6);
}

/**
 * The low-pass that goes with it: the further down the table is turned, the
 * more it sounds like the next table over. At 60% it only takes the edge off.
 */
export function tableCutoff(level: number): number {
  return 1200 * (20000 / 1200) ** Math.max(0, Math.min(1, level));
}
