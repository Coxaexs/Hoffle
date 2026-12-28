"use client";

import "../event-file-card.css";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { CalendarPlus, Check, HelpCircle, Volume2, X } from "lucide-react";
import type { PublicEvent, RsvpStatus } from "@/lib/events";
import { ICS_CARD_MAX_BYTES, parseIcs, type ParsedIcsEvent } from "@/lib/ics-parse";
import { apiFetch } from "../lib/client";
import { useI18n } from "../lib/i18n-context";
import { Avatar } from "./avatar";
import { EventNightSection } from "./event-night";
import { eventIsOpen } from "./events-panel";

/** What an event card needs from the chat around it (given by app/chat-shell.tsx). */
export interface EventCardHost {
  /** The server being read, or null in DMs: there is nowhere to put an event. */
  serverId: string | null;
  /** Bumped when events change anywhere, so cards show who is coming live. */
  refresh: number;
  voiceName: (channelId: string) => string | null;
  /** Opens the voice room to look at, without joining the call. */
  openRoom: (channelId: string) => void;
}

const EventCardContext = createContext<EventCardHost>({
  serverId: null,
  refresh: 0,
  voiceName: () => null,
  openRoom: () => undefined,
});
export const EventCardProvider = EventCardContext.Provider;

/** An .ics with more events than this is a calendar, and stays a file. */
const MAX_CARDS = 3;

export function isIcsFile(name: string): boolean {
  return /\.ics$/i.test(name);
}

/** The events in a posted .ics as cards, or `fallback` when it holds none we can show. */
export function EventFileCards({ url, name, fallback }: { url: string; name: string; fallback: ReactNode }) {
  const [events, setEvents] = useState<ParsedIcsEvent[] | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      const response = await fetch(url, { signal: stop.signal });
      if (!response.ok || Number(response.headers.get("content-length")) > ICS_CARD_MAX_BYTES) return;
      const text = await response.text();
      if (text.length <= ICS_CARD_MAX_BYTES && !stop.signal.aborted) setEvents(parseIcs(text));
    })().catch(() => undefined);
    return () => stop.abort();
  }, [url]);

  if (!events?.length || events.length > MAX_CARDS) return <>{fallback}</>;
  return (
    <>
      {events.map((event) => (
        <EventFileCard key={event.uid} file={event} url={url} name={name} />
      ))}
    </>
  );
}

/** Made by this very Hoffle: its own event, which only the server it is in can change. */
function isOurs(file: ParsedIcsEvent): boolean {
  if (!/@hoffle$/.test(file.uid)) return false;
  try {
    return new URL(file.url).host === window.location.host;
  } catch {
    return false;
  }
}

function EventFileCard({ file, url, name }: { file: ParsedIcsEvent; url: string; name: string }) {
  const { t, locale } = useI18n();
  const host = useContext(EventCardContext);
  /** undefined while asking; null when there is no such event we may see. */
  const [event, setEvent] = useState<PublicEvent | null | undefined>(undefined);
  /** Only to draw again when the night starts or ends. */
  const [, setPhase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const query = new URLSearchParams({ uid: file.uid, ...(host.serverId ? { serverId: host.serverId } : {}) });
    const data = await apiFetch<{ event: PublicEvent | null }>(`/api/events/lookup?${query}`);
    setEvent(data.event);
  }, [file.uid, host.serverId]);
  useEffect(() => {
    load().catch(() => undefined);
  }, [load, host.refresh]);

  const startsAt = event?.startsAt ?? file.startsAt;
  const start = new Date(startsAt);
  const timing = { startsAt, endsAt: event ? event.endsAt : file.endsAt };
  const ended = Date.now() >= (timing.endsAt ? Date.parse(timing.endsAt) : start.getTime() + 3 * 60 * 60_000);
  const open = eventIsOpen(timing);
  const allDay = file.allDay && !event;
  // Someone else's calendar event becomes a server event with the first yes.
  const importable = event === null && Boolean(host.serverId) && !isOurs(file) && start.getTime() > Date.now();
  const canAnswer = !ended && (Boolean(event) || importable);
  // Our own file ends with "<server> on Hoffle: <link>", which the card says better.
  const description = event ? event.description : isOurs(file) ? file.description.replace(/\n*[^\n]* on Hoffle: \S+$/, "") : file.description;
  const voice = event?.channelId ? host.voiceName(event.channelId) : null;

  async function answer(status: RsvpStatus) {
    setBusy(true);
    setError("");
    try {
      let id = event?.id;
      if (!id) {
        const made = await apiFetch<{ id: string }>("/api/events", {
          method: "POST",
          body: JSON.stringify({
            serverId: host.serverId,
            uid: file.uid,
            title: file.title,
            description: [file.description, file.location].filter(Boolean).join("\n\n"),
            startsAt: file.startsAt,
            endsAt: file.endsAt,
          }),
        });
        id = made.id;
      }
      await apiFetch(`/api/events/${id}/rsvp`, {
        method: "POST",
        body: JSON.stringify({ status: event?.myStatus === status ? null : status }),
      });
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("events.card.failed"));
    } finally {
      setBusy(false);
    }
  }

  const answers: Array<[RsvpStatus, ReactNode, string]> = [
    ["going", <Check key="i" size={14} />, t("events.rsvp.going")],
    ["maybe", <HelpCircle key="i" size={14} />, t("events.rsvp.maybe")],
    ...(event ? ([["no", <X key="i" size={14} />, t("events.rsvp.no")]] as Array<[RsvpStatus, ReactNode, string]>) : []),
  ];

  return (
    <section className={`event-file-card${ended ? " ended" : ""}`} aria-label={event?.title ?? file.title}>
      <div className="event-file-date" aria-hidden>
        <span>{start.toLocaleDateString(locale, { month: "short" })}</span>
        <b>{start.getDate()}</b>
        <span>{start.toLocaleDateString(locale, { weekday: "short" })}</span>
      </div>
      <div className="event-file-body">
        <div className={`event-file-when${open ? " open" : ""}`}>
          {ended
            ? t("events.card.ended")
            : open && start.getTime() <= Date.now()
              ? t("events.card.now")
              : start.toLocaleString(locale, {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  ...(allDay ? {} : { hour: "2-digit", minute: "2-digit" }),
                })}
        </div>
        <h4>{event?.title ?? file.title}</h4>
        {(voice || (!event && file.location && !isOurs(file))) && (
          <div className="event-file-place">
            {voice ? <Volume2 size={13} aria-hidden /> : null} {voice ?? file.location}
          </div>
        )}
        {description && <div className="event-file-description">{description}</div>}
        {event && event.attendees.length > 0 && (
          <div className="event-file-people">
            {event.attendees.slice(0, 8).map((person) => (
              <span key={person.id} className={person.status} title={person.displayName}>
                <Avatar avatar={person.avatar} avatarUrl={person.avatarUrl} color={person.color} size={22} />
              </span>
            ))}
            <small>
              {t("events.card.going", { count: event.counts.going })}
              {event.counts.maybe ? ` · ${t("events.card.maybe", { count: event.counts.maybe })}` : ""}
            </small>
          </div>
        )}
        {event === null && isOurs(file) && !ended && <div className="event-file-note">{t("events.card.elsewhere")}</div>}
        {error && <div className="event-file-error" role="alert">{error}</div>}
        <div className="event-file-actions">
          {canAnswer &&
            answers.map(([status, icon, label]) => (
              <button
                key={status}
                type="button"
                className={`events-rsvp ${status}${event?.myStatus === status ? " chosen" : ""}`}
                aria-pressed={event?.myStatus === status}
                disabled={busy}
                onClick={() => void answer(status)}
              >
                {icon} {label}
              </button>
            ))}
          {open && voice && (
            <button type="button" className="events-primary" onClick={() => host.openRoom(event!.channelId!)}>
              <Volume2 size={14} /> {t("events.card.openRoom")}
            </button>
          )}
          <a className="event-file-calendar" href={url} download={name} title={t("events.addToCalendar")} aria-label={t("events.addToCalendar")}>
            <CalendarPlus size={16} />
          </a>
        </div>
      </div>
      {event && <EventNightSection eventId={event.id} title={event.title} startsAt={event.startsAt} refresh={host.refresh} onPhase={setPhase} />}
    </section>
  );
}
