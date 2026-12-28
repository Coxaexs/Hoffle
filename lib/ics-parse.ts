/**
 * Reads the events out of an .ics file somebody posted in chat (Google, Apple,
 * Outlook or Hoffle's own, lib/ics.ts). No imports, so the browser can use it.
 *
 * Only what an event card shows. A repeating event counts as its first date,
 * and an event whose time zone nobody can resolve is left out: a card with the
 * wrong hour is worse than a plain file.
 */

export interface ParsedIcsEvent {
  uid: string;
  title: string;
  description: string;
  location: string;
  url: string;
  startsAt: string;
  endsAt: string | null;
  allDay: boolean;
}

/** Bigger files are calendars, not an event someone wants to share. */
export const ICS_CARD_MAX_BYTES = 256 * 1024;

/** Outlook writes Windows zone names; these are the ones worth knowing. */
const WINDOWS_ZONES: Record<string, string> = {
  "Turkey Standard Time": "Europe/Istanbul",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kiev",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "Pacific Standard Time": "America/Los_Angeles",
  "India Standard Time": "Asia/Kolkata",
  "Tokyo Standard Time": "Asia/Tokyo",
  "China Standard Time": "Asia/Shanghai",
  "AUS Eastern Standard Time": "Australia/Sydney",
};

function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, char: string) => (char === "n" || char === "N" ? "\n" : char)).trim();
}

/** How far `zone` is ahead of UTC at `at`, or null for a zone nobody knows. */
function zoneOffset(at: number, zone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    }).formatToParts(at);
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - at;
  } catch {
    return null;
  }
}

interface Property {
  value: string;
  params: Record<string, string>;
}

function parseDate(property: Property | undefined): { at: number; allDay: boolean } | null {
  const match = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(property?.value.trim() ?? "");
  if (!property || !match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map((part) => Number(part ?? 0));
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(wall);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23) return null;
  if (match[7]) return { at: wall, allDay: false };
  const allDay = match[4] === undefined;
  const zone = property.params.TZID;
  if (!zone) {
    // A floating time means "wherever you are".
    return { at: new Date(year, month - 1, day, hour, minute, second).getTime(), allDay };
  }
  const name = WINDOWS_ZONES[zone] ?? zone;
  const first = zoneOffset(wall, name);
  if (first === null) return null;
  // Asked again at the answer, which matters around a clock change.
  const second_ = zoneOffset(wall - first, name) ?? first;
  return { at: wall - second_, allDay };
}

function parseDuration(value: string | undefined): number | null {
  const match = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value?.trim() ?? "");
  if (!match) return null;
  const [weeks, days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  return ((((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000 || null;
}

export function parseIcs(text: string): ParsedIcsEvent[] {
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) return [];
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const events: ParsedIcsEvent[] = [];
  let current: Map<string, Property> | null = null;
  /** Inside a VALARM or another block of the event, whose lines are its own. */
  let nested = 0;
  for (const line of lines) {
    const upper = line.trim().toUpperCase();
    if (upper === "BEGIN:VEVENT") {
      current = new Map();
      nested = 0;
      continue;
    }
    if (!current) continue;
    if (upper === "END:VEVENT") {
      const event = toEvent(current);
      if (event) events.push(event);
      current = null;
      continue;
    }
    if (upper.startsWith("BEGIN:")) nested += 1;
    else if (upper.startsWith("END:")) nested -= 1;
    else if (!nested) {
      const match = /^([A-Za-z0-9-]+)((?:;[^=;:]+=(?:"[^"]*"|[^;:]*))*):(.*)$/.exec(line);
      if (!match) continue;
      const name = match[1].toUpperCase();
      if (current.has(name)) continue;
      const params: Record<string, string> = {};
      for (const param of match[2].matchAll(/;([^=;:]+)=(?:"([^"]*)"|([^;:]*))/g)) {
        params[param[1].toUpperCase()] = param[2] ?? param[3] ?? "";
      }
      current.set(name, { value: match[3], params });
    }
  }
  return events;
}

function toEvent(properties: Map<string, Property>): ParsedIcsEvent | null {
  if (properties.get("STATUS")?.value.trim().toUpperCase() === "CANCELLED") return null;
  const start = parseDate(properties.get("DTSTART"));
  const title = unescapeText(properties.get("SUMMARY")?.value ?? "").slice(0, 100);
  if (!start || !title) return null;
  const duration = parseDuration(properties.get("DURATION")?.value);
  const end = parseDate(properties.get("DTEND"))?.at ?? (duration ? start.at + duration : null);
  const url = properties.get("URL")?.value.trim() ?? "";
  return {
    uid: (properties.get("UID")?.value.trim() || `${title}|${start.at}`).slice(0, 500),
    title,
    description: unescapeText(properties.get("DESCRIPTION")?.value ?? "").slice(0, 1000),
    location: unescapeText(properties.get("LOCATION")?.value ?? "").slice(0, 200),
    url: /^https?:\/\//i.test(url) ? url : "",
    startsAt: new Date(start.at).toISOString(),
    endsAt: end !== null && end > start.at ? new Date(end).toISOString() : null,
    allDay: start.allDay,
  };
}
