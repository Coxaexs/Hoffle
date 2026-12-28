/**
 * The night an event turns into. Beforehand, people coming leave a sealed
 * envelope: a film, a song, a story. Nobody sees what is inside. Once it starts
 * and at least two people are here, the envelopes of whoever came open together
 * (one whose owner stays away never does). Then everyone guesses who brought
 * what and votes for a favourite, and a ticket stub is left when it ends.
 */

export const ENVELOPE_KINDS = ["film", "song", "game", "story", "surprise"] as const;
export type EnvelopeKind = (typeof ENVELOPE_KINDS)[number];

export const ENVELOPE_MAX_LENGTH = 160;

/** Opening is something people do together. */
export const MIN_PEOPLE_TO_OPEN = 2;

/** "I'm here" is offered this long before the start. */
const ARRIVE_LEAD_MS = 15 * 60_000;

/** How long an event without an end time runs. */
const DEFAULT_LENGTH_MS = 3 * 60 * 60_000;

export interface NightPerson {
  id: string;
  displayName: string;
  avatar: string;
  avatarUrl: string | null;
  color: string;
}

export interface OpenEnvelope {
  id: string;
  kind: EnvelopeKind;
  text: string;
  votes: number;
  mine: boolean;
  /** Null until this viewer has guessed (or there is nothing to guess). */
  author: NightPerson | null;
  /** Whether the viewer's guess was right; null when they made none. */
  guessedRight: boolean | null;
}

export interface EventNight {
  phase: "before" | "arriving" | "on" | "ended";
  here: NightPerson[];
  iAmHere: boolean;
  opened: boolean;
  /** The viewer may open the envelopes right now. */
  canOpen: boolean;
  /** Envelopes still closed, by kind. Never whose they are. */
  sealed: Partial<Record<EnvelopeKind, number>>;
  mine: { kind: EnvelopeKind; text: string; sealed: boolean } | null;
  /** What was opened. Empty for anyone who is not here, until the night is over. */
  envelopes: OpenEnvelope[];
  /** How many are open, also told to people who are not here. */
  openCount: number;
  /** People an envelope could be from. */
  suspects: NightPerson[];
  myVote: string | null;
  /** Once ended: the favourites (more than one on a tie) and the best guessers. */
  winners: string[];
  detectives: NightPerson[];
  /** When the phase changes next, so the page can ask again. */
  nextChangeAt: string | null;
}

export interface NightEvent {
  id: string;
  server_id: string;
  starts_at: string;
  ends_at: string | null;
}

export interface NightTicket {
  id: string;
  title: string;
  startsAt: string;
  night: EventNight;
}

function nightEnd(event: Pick<NightEvent, "starts_at" | "ends_at">): number {
  return event.ends_at ? Date.parse(event.ends_at) : Date.parse(event.starts_at) + DEFAULT_LENGTH_MS;
}

export function nightPhase(event: Pick<NightEvent, "starts_at" | "ends_at">, now = Date.now()): EventNight["phase"] {
  const start = Date.parse(event.starts_at);
  if (now >= nightEnd(event)) return "ended";
  if (now >= start) return "on";
  return now >= start - ARRIVE_LEAD_MS ? "arriving" : "before";
}

export function parseEnvelope(body: Record<string, unknown>): { kind: EnvelopeKind; text: string } | null {
  const text = typeof body.text === "string" ? body.text.replace(/\s+/g, " ").trim().slice(0, ENVELOPE_MAX_LENGTH) : "";
  const kind = ENVELOPE_KINDS.find((item) => item === body.kind);
  return text && kind ? { kind, text } : null;
}

interface EnvelopeRow {
  id: string;
  user_id: string;
  kind: EnvelopeKind;
  text: string;
}

interface PersonRow {
  id: string;
  display_name: string;
  nickname: string | null;
  avatar: string;
  avatar_url: string | null;
  color: string;
}

/** The night as `viewerId` may see it. The caller checks membership. */
export async function loadNight(
  db: D1Database,
  event: NightEvent,
  viewerId: string,
  now = Date.now(),
): Promise<EventNight> {
  const [envelopeRows, hereRows, opening, guessRows, voteRows] = await Promise.all([
    // Ids are random, so this order says nothing about who sealed theirs first.
    db
      .prepare("SELECT id, user_id, kind, text FROM event_envelopes WHERE event_id = ? ORDER BY id")
      .bind(event.id)
      .all<EnvelopeRow>(),
    db
      .prepare(
        `SELECT u.id, u.display_name, m.nickname, u.avatar, u.avatar_url, u.color
           FROM event_arrivals a
           JOIN users u ON u.id = a.user_id
           LEFT JOIN server_members m ON m.user_id = a.user_id AND m.server_id = ?
          WHERE a.event_id = ? ORDER BY a.arrived_at, a.user_id`,
      )
      .bind(event.server_id, event.id)
      .all<PersonRow>(),
    db.prepare("SELECT opened_at FROM event_openings WHERE event_id = ?").bind(event.id).first(),
    db
      .prepare("SELECT envelope_id, user_id, guessed_id FROM event_guesses WHERE event_id = ?")
      .bind(event.id)
      .all<{ envelope_id: string; user_id: string; guessed_id: string }>(),
    db
      .prepare("SELECT user_id, envelope_id FROM event_votes WHERE event_id = ?")
      .bind(event.id)
      .all<{ user_id: string; envelope_id: string }>(),
  ]);

  const phase = nightPhase(event, now);
  const ended = phase === "ended";
  const opened = Boolean(opening);
  const here = (hereRows.results || []).map<NightPerson>((row) => ({
    id: row.id,
    displayName: row.nickname || row.display_name,
    avatar: row.avatar,
    avatarUrl: row.avatar_url,
    color: row.color,
  }));
  const person = new Map(here.map((item) => [item.id, item]));
  const iAmHere = person.has(viewerId);

  const all = envelopeRows.results || [];
  const brought = all.filter((envelope) => person.has(envelope.user_id));
  const open = opened ? brought : [];
  const openIds = new Set(open.map((envelope) => envelope.id));
  const authorOf = new Map(open.map((envelope) => [envelope.id, envelope.user_id]));
  const sealed: EventNight["sealed"] = {};
  for (const envelope of all) {
    if (!openIds.has(envelope.id)) sealed[envelope.kind] = (sealed[envelope.kind] || 0) + 1;
  }

  const votes = (voteRows.results || []).filter((vote) => openIds.has(vote.envelope_id));
  const votesFor = (id: string) => votes.filter((vote) => vote.envelope_id === id).length;
  const guesses = (guessRows.results || []).filter((guess) => openIds.has(guess.envelope_id));
  const suspects = here.filter((item) => item.id !== viewerId && open.some((envelope) => envelope.user_id === item.id));

  const envelopes =
    iAmHere || ended
      ? open.map<OpenEnvelope>((envelope) => {
          const guess = guesses.find((item) => item.envelope_id === envelope.id && item.user_id === viewerId);
          const mine = envelope.user_id === viewerId;
          // With one other person's envelope there is nobody else it could be from.
          const known = mine || ended || Boolean(guess) || suspects.length < 2;
          return {
            id: envelope.id,
            kind: envelope.kind,
            text: envelope.text,
            votes: votesFor(envelope.id),
            mine,
            author: known ? person.get(envelope.user_id)! : null,
            guessedRight: guess ? guess.guessed_id === envelope.user_id : null,
          };
        })
      : [];

  let winners: string[] = [];
  let detectives: NightPerson[] = [];
  if (ended) {
    const most = Math.max(0, ...open.map((envelope) => votesFor(envelope.id)));
    winners = most ? open.filter((envelope) => votesFor(envelope.id) === most).map((envelope) => envelope.id) : [];
    const right = new Map<string, number>();
    for (const guess of guesses) {
      if (authorOf.get(guess.envelope_id) === guess.guessed_id) right.set(guess.user_id, (right.get(guess.user_id) || 0) + 1);
    }
    const best = Math.max(0, ...right.values());
    detectives = here.filter((item) => best > 0 && right.get(item.id) === best);
  }

  const start = Date.parse(event.starts_at);
  const next = [start - ARRIVE_LEAD_MS, start, nightEnd(event)].find((time) => time > now);
  const own = all.find((envelope) => envelope.user_id === viewerId);
  return {
    phase,
    here,
    iAmHere,
    opened,
    canOpen: phase === "on" && iAmHere && !opened && here.length >= MIN_PEOPLE_TO_OPEN && brought.length > 0,
    sealed,
    mine: own ? { kind: own.kind, text: own.text, sealed: !openIds.has(own.id) } : null,
    envelopes,
    openCount: open.length,
    suspects: iAmHere && !ended ? suspects : [],
    myVote: votes.find((vote) => vote.user_id === viewerId)?.envelope_id ?? null,
    winners,
    detectives,
    nextChangeAt: next ? new Date(next).toISOString() : null,
  };
}

/** The nights this person came to in a server, latest first. */
export async function listTickets(
  db: D1Database,
  serverId: string,
  userId: string,
  now = Date.now(),
): Promise<NightTicket[]> {
  const rows = await db
    .prepare(
      `SELECT e.id, e.server_id, e.title, e.starts_at, e.ends_at
         FROM event_arrivals a JOIN server_events e ON e.id = a.event_id
        WHERE a.user_id = ? AND e.server_id = ? ORDER BY e.starts_at DESC LIMIT 12`,
    )
    .bind(userId, serverId)
    .all<NightEvent & { title: string }>();
  return Promise.all(
    (rows.results || [])
      .filter((event) => nightPhase(event, now) === "ended")
      .map(async (event) => ({
        id: event.id,
        title: event.title,
        startsAt: event.starts_at,
        night: await loadNight(db, event, userId, now),
      })),
  );
}

export type NightAction =
  | { action: "seal"; kind: EnvelopeKind; text: string }
  | { action: "withdraw" | "arrive" | "open" }
  | { action: "guess"; envelopeId: string; personId: string }
  | { action: "vote"; envelopeId: string };

/** Does one thing on the night. Returns a message for the user when it can't. */
export async function actOnNight(
  db: D1Database,
  event: NightEvent,
  userId: string,
  input: NightAction,
  now = Date.now(),
): Promise<string | null> {
  const night = await loadNight(db, event, userId, now);
  const stamp = new Date(now).toISOString();
  if (night.phase === "ended") return "That night is over.";

  const comingStatement = () =>
    db
      .prepare(
        `INSERT INTO event_rsvps (event_id, user_id, status, updated_at) VALUES (?, ?, 'going', ?)
         ON CONFLICT (event_id, user_id) DO UPDATE SET status = 'going', updated_at = excluded.updated_at
           WHERE event_rsvps.status != 'going'`,
      )
      .bind(event.id, userId, stamp);

  switch (input.action) {
    case "seal":
      if (night.mine && !night.mine.sealed) return "Your envelope is already open.";
      await db.batch([
        db
          .prepare(
            `INSERT INTO event_envelopes (id, event_id, user_id, kind, text, created_at) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (event_id, user_id) DO UPDATE SET kind = excluded.kind, text = excluded.text`,
          )
          .bind(crypto.randomUUID(), event.id, userId, input.kind, input.text, stamp),
        comingStatement(),
      ]);
      return null;
    case "withdraw":
      if (night.mine && !night.mine.sealed) return "Your envelope is already open.";
      await db.prepare("DELETE FROM event_envelopes WHERE event_id = ? AND user_id = ?").bind(event.id, userId).run();
      return null;
    case "arrive":
      if (night.phase === "before") return "It hasn't started yet.";
      await db.batch([
        db
          .prepare("INSERT OR IGNORE INTO event_arrivals (event_id, user_id, arrived_at) VALUES (?, ?, ?)")
          .bind(event.id, userId, stamp),
        comingStatement(),
      ]);
      return null;
    case "open":
      if (night.opened) return null;
      if (!night.canOpen) return "The envelopes open once it starts and two people are here.";
      await db
        .prepare("INSERT OR IGNORE INTO event_openings (event_id, opened_by, opened_at) VALUES (?, ?, ?)")
        .bind(event.id, userId, stamp)
        .run();
      return null;
    case "guess": {
      const envelope = night.envelopes.find((item) => item.id === input.envelopeId);
      // One guess each, and none once the answer is showing.
      if (!envelope || envelope.author) return "You can't guess that one.";
      if (!night.suspects.some((item) => item.id === input.personId)) return "They didn't bring an envelope.";
      await db
        .prepare("INSERT OR IGNORE INTO event_guesses (envelope_id, event_id, user_id, guessed_id) VALUES (?, ?, ?, ?)")
        .bind(envelope.id, event.id, userId, input.personId)
        .run();
      return null;
    }
    case "vote": {
      const envelope = night.envelopes.find((item) => item.id === input.envelopeId);
      if (!envelope) return "That envelope isn't open.";
      if (envelope.mine) return "You can't vote for your own.";
      await (night.myVote === envelope.id
        ? db.prepare("DELETE FROM event_votes WHERE event_id = ? AND user_id = ?").bind(event.id, userId)
        : db
            .prepare(
              `INSERT INTO event_votes (event_id, user_id, envelope_id) VALUES (?, ?, ?)
               ON CONFLICT (event_id, user_id) DO UPDATE SET envelope_id = excluded.envelope_id`,
            )
            .bind(event.id, userId, envelope.id)
      ).run();
      return null;
    }
  }
}

/** Checks an action's body. Null when it makes no sense. */
export function parseNightAction(body: Record<string, unknown>): NightAction | null {
  const id = (value: unknown) => (typeof value === "string" && value.length <= 64 ? value : "");
  switch (body.action) {
    case "seal": {
      const envelope = parseEnvelope(body);
      return envelope && { action: "seal", ...envelope };
    }
    case "withdraw":
    case "arrive":
    case "open":
      return { action: body.action };
    case "guess":
      return id(body.envelopeId) && id(body.personId)
        ? { action: "guess", envelopeId: id(body.envelopeId), personId: id(body.personId) }
        : null;
    case "vote":
      return id(body.envelopeId) ? { action: "vote", envelopeId: id(body.envelopeId) } : null;
    default:
      return null;
  }
}

/** Forgets a night: all of it for a cancelled event, all but the envelopes for a moved one. */
export function clearNightStatements(db: D1Database, eventId: string, { keepEnvelopes = false } = {}) {
  return [
    "event_arrivals",
    "event_openings",
    "event_guesses",
    "event_votes",
    ...(keepEnvelopes ? [] : ["event_envelopes"]),
  ].map((table) => db.prepare(`DELETE FROM ${table} WHERE event_id = ?`).bind(eventId));
}
