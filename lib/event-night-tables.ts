/** Tables behind lib/event-night.ts, kept apart so lib/schema.ts imports only SQL. */
export const EVENT_NIGHT_TABLES = [
  `CREATE TABLE IF NOT EXISTS event_envelopes (
     id TEXT PRIMARY KEY,
     event_id TEXT NOT NULL,
     user_id TEXT NOT NULL,
     kind TEXT NOT NULL,
     text TEXT NOT NULL,
     created_at TEXT NOT NULL,
     UNIQUE (event_id, user_id)
   )`,
  // Who came. Only the people here can open the envelopes, and only theirs open.
  `CREATE TABLE IF NOT EXISTS event_arrivals (
     event_id TEXT NOT NULL,
     user_id TEXT NOT NULL,
     arrived_at TEXT NOT NULL,
     PRIMARY KEY (event_id, user_id)
   )`,
  "CREATE INDEX IF NOT EXISTS event_arrivals_user_idx ON event_arrivals(user_id, arrived_at)",
  // A row here means the envelopes have been opened.
  `CREATE TABLE IF NOT EXISTS event_openings (
     event_id TEXT PRIMARY KEY,
     opened_by TEXT NOT NULL,
     opened_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS event_guesses (
     envelope_id TEXT NOT NULL,
     event_id TEXT NOT NULL,
     user_id TEXT NOT NULL,
     guessed_id TEXT NOT NULL,
     PRIMARY KEY (envelope_id, user_id)
   )`,
  `CREATE TABLE IF NOT EXISTS event_votes (
     event_id TEXT NOT NULL,
     user_id TEXT NOT NULL,
     envelope_id TEXT NOT NULL,
     PRIMARY KEY (event_id, user_id)
   )`,
];
