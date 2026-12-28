"use client";

import "../event-night.css";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Clapperboard, Copy, Download, Gamepad2, Heart, MapPin, Music, Pencil, ScrollText, Share2, Sparkles, type LucideIcon } from "lucide-react";
import type { EnvelopeKind, EventNight, NightPerson, NightTicket } from "@/lib/event-night";
import { apiFetch } from "../lib/client";
import { drawTicket } from "../lib/ticket-image";
import { useI18n } from "../lib/i18n-context";
import { Avatar } from "./avatar";

const KINDS: Array<[EnvelopeKind, LucideIcon]> = [
  ["film", Clapperboard],
  ["song", Music],
  ["game", Gamepad2],
  ["story", ScrollText],
  ["surprise", Sparkles],
];
const ICON = Object.fromEntries(KINDS) as Record<EnvelopeKind, LucideIcon>;

const MAX_LENGTH = 160;

function People({ people }: { people: NightPerson[] }) {
  return (
    <span className="night-people">
      {people.slice(0, 10).map((person) => (
        <span key={person.id} title={person.displayName}>
          <Avatar avatar={person.avatar} avatarUrl={person.avatarUrl} color={person.color} size={22} />
        </span>
      ))}
    </span>
  );
}

/** The closed envelopes as a fanned pile: what kind of thing is in each, never whose it is. */
function SealedPile({ sealed }: { sealed: EventNight["sealed"] }) {
  const { t } = useI18n();
  const kinds = KINDS.flatMap(([kind]) => Array.from({ length: sealed[kind] || 0 }, () => kind));
  const shown = kinds.slice(0, 7);
  return (
    <div className="night-pile" role="img" aria-label={t("night.sealedCount", { count: kinds.length })}>
      {shown.map((kind, index) => {
        const Icon = ICON[kind];
        return (
          <span
            key={index}
            className={`night-envelope ${kind}`}
            title={t(`night.kind.${kind}`)}
            style={{ "--tilt": `${((index * 37) % 11) - 5}deg` } as CSSProperties}
          >
            <i>
              <Icon size={12} />
            </i>
          </span>
        );
      })}
      {kinds.length > shown.length && <b>+{kinds.length - shown.length}</b>}
    </div>
  );
}

// No <p> in here: chat themes colour `.message p`, some with !important, and a
// ticket stub's dark ink on paper has to survive all of them.

/** The ticket as a picture: a look at it first, then share, copy or save. */
function TicketPicture({ night, title, startsAt }: { night: EventNight; title: string; startsAt: string }) {
  const { t, locale } = useI18n();
  const [picture, setPicture] = useState<{ file: File; url: string } | null>(null);
  const [state, setState] = useState<"" | "drawing" | "copied" | "failed">("");
  useEffect(() => () => {
    if (picture) URL.revokeObjectURL(picture.url);
  }, [picture]);

  async function draw() {
    setState("drawing");
    try {
      const winner = night.envelopes.find((envelope) => night.winners.includes(envelope.id));
      const shut = Object.values(night.sealed).reduce((sum, count) => sum + count, 0);
      const blob = await drawTicket(title, night, {
        date: new Date(startsAt).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }),
        came: t("night.cameCount", { count: night.here.length }),
        winnerLabel: t("night.winner"),
        winner: winner
          ? {
              // A story was told to the people there, not to wherever this picture ends up.
              text: winner.kind === "story" ? t("night.storyHidden") : winner.text,
              by: winner.author ? t("night.broughtBy", { name: winner.author.displayName }) : "",
            }
          : null,
        detective: night.detectives.length
          ? t("night.detective", { name: night.detectives.map((person) => person.displayName).join(", ") })
          : null,
        shut: shut ? t("night.stayedShut", { count: shut }) : null,
        host: window.location.host,
      });
      const file = new File([blob], `hoffle-${startsAt.slice(0, 10)}.png`, { type: "image/png" });
      setPicture({ file, url: URL.createObjectURL(blob) });
      setState("");
    } catch {
      setState("failed");
    }
  }

  if (!picture) {
    return (
      <div className="night-picture">
        <button type="button" className="events-secondary" disabled={state === "drawing"} onClick={() => void draw()}>
          <Share2 size={14} /> {t("night.picture")}
        </button>
        {state === "failed" && <span role="alert">{t("events.card.failed")}</span>}
      </div>
    );
  }
  const canShare = typeof navigator.canShare === "function" && navigator.canShare({ files: [picture.file] });
  const canCopy = typeof ClipboardItem !== "undefined" && Boolean(navigator.clipboard?.write);
  return (
    <div className="night-picture">
      <img src={picture.url} alt={t("night.pictureAlt", { title })} width={1080} height={1350} />
      <div className="night-buttons">
        {canShare && (
          <button
            type="button"
            className="events-primary"
            onClick={() => void navigator.share({ files: [picture.file] }).catch(() => undefined)}
          >
            <Share2 size={14} /> {t("night.pictureShare")}
          </button>
        )}
        {canCopy && (
          <button
            type="button"
            className="events-secondary"
            onClick={() =>
              void navigator.clipboard
                .write([new ClipboardItem({ "image/png": picture.file })])
                .then(() => setState("copied"))
                .catch(() => setState("failed"))
            }
          >
            <Copy size={14} /> {t(state === "copied" ? "night.pictureCopied" : "night.pictureCopy")}
          </button>
        )}
        <a className="events-secondary" href={picture.url} download={picture.file.name}>
          <Download size={14} /> {t("night.pictureSave")}
        </a>
      </div>
      {state === "failed" && <span role="alert">{t("events.card.failed")}</span>}
    </div>
  );
}

/** What is left of a finished night: who came, what won, who guessed best, what stayed shut. */
export function NightStub({ night, title, startsAt }: { night: EventNight; title: string; startsAt: string }) {
  const { t } = useI18n();
  const winners = night.envelopes.filter((envelope) => night.winners.includes(envelope.id));
  const shut = Object.values(night.sealed).reduce((sum, count) => sum + count, 0);
  return (
    <div className="night-ticket">
      <div className="night-stub">
        <div className="night-stub-row">
          <People people={night.here} />
          <span>{t("night.cameCount", { count: night.here.length })}</span>
        </div>
        {winners.map((envelope) => (
          <div key={envelope.id} className="night-stub-winner">
            <small>{t("night.winner")}</small>
            <strong>{envelope.text}</strong>
            {envelope.author && <span>{t("night.broughtBy", { name: envelope.author.displayName })}</span>}
          </div>
        ))}
        {night.detectives.length > 0 && (
          <div>{t("night.detective", { name: night.detectives.map((person) => person.displayName).join(", ") })}</div>
        )}
        {shut > 0 && <div className="night-muted">{t("night.stayedShut", { count: shut })}</div>}
      </div>
      {night.iAmHere && <TicketPicture night={night} title={title} startsAt={startsAt} />}
    </div>
  );
}

function SealForm({
  mine,
  busy,
  onSeal,
  onWithdraw,
  onCancel,
}: {
  mine: EventNight["mine"];
  busy: boolean;
  onSeal: (kind: EnvelopeKind, text: string) => void;
  onWithdraw: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [kind, setKind] = useState<EnvelopeKind>(mine?.kind ?? "film");
  const [text, setText] = useState(mine?.text ?? "");
  return (
    <form
      className="night-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim()) onSeal(kind, text);
      }}
    >
      <div className="night-kinds" role="group" aria-label={t("night.kindLabel")}>
        {KINDS.map(([item, Icon]) => (
          <button
            key={item}
            type="button"
            className={item === kind ? "chosen" : ""}
            aria-pressed={item === kind}
            onClick={() => setKind(item)}
          >
            <Icon size={13} aria-hidden /> {t(`night.kind.${item}`)}
          </button>
        ))}
      </div>
      <input
        value={text}
        maxLength={MAX_LENGTH}
        autoFocus
        aria-label={t("night.inside")}
        placeholder={t(`night.hint.${kind}`)}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="night-muted">{t("night.rule")}</div>
      <div className="night-buttons">
        <button type="submit" className="events-primary" disabled={busy || !text.trim()}>
          {t("night.seal")}
        </button>
        <button type="button" className="events-secondary" onClick={onCancel}>
          {t("dialog.cancel")}
        </button>
        {mine && (
          <button type="button" className="night-link" disabled={busy} onClick={onWithdraw}>
            {t("night.withdraw")}
          </button>
        )}
      </div>
    </form>
  );
}

/** The envelopes of one event, from the first one sealed to the ticket stub. `refresh` asks again. */
export function EventNightSection({
  eventId,
  title,
  startsAt,
  refresh,
  onPhase,
}: {
  eventId: string;
  title: string;
  startsAt: string;
  refresh: unknown;
  /** Told when it starts or ends, so the card around it can say so too. */
  onPhase?: (phase: EventNight["phase"]) => void;
}) {
  const { t } = useI18n();
  const [night, setNight] = useState<EventNight | null>(null);
  const [writing, setWriting] = useState(false);
  const [guessing, setGuessing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `/api/events/${encodeURIComponent(eventId)}/night`;

  const load = useCallback(async () => {
    setNight((await apiFetch<{ night: EventNight }>(path)).night);
  }, [path]);
  useEffect(() => {
    load().catch(() => undefined);
  }, [load, refresh]);

  const phase = night?.phase;
  useEffect(() => {
    if (phase) onPhase?.(phase);
  }, [phase, onPhase]);

  // Move on by itself when the doors open, it starts, or it ends.
  const nextChangeAt = night?.nextChangeAt;
  useEffect(() => {
    if (!nextChangeAt) return;
    const wait = Date.parse(nextChangeAt) - Date.now() + 500;
    if (wait > 24 * 60 * 60_000) return;
    const timer = window.setTimeout(() => void load().catch(() => undefined), Math.max(1000, wait));
    return () => window.clearTimeout(timer);
  }, [nextChangeAt, load]);

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      setNight((await apiFetch<{ night: EventNight }>(path, { method: "POST", body: JSON.stringify(body) })).night);
      setWriting(false);
      setGuessing(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("events.card.failed"));
    } finally {
      setBusy(false);
    }
  }

  if (!night) return null;
  const shut = Object.values(night.sealed).reduce((sum, count) => sum + count, 0);
  if (night.phase === "ended") return night.here.length ? <NightStub night={night} title={title} startsAt={startsAt} /> : null;

  const canArrive = night.phase !== "before" && !night.iAmHere;
  const canWrite = !night.mine || night.mine.sealed;
  const MineIcon = night.mine ? ICON[night.mine.kind] : null;
  const mostVotes = Math.max(0, ...night.envelopes.map((envelope) => envelope.votes));

  return (
    <section className="event-night" aria-label={t("night.title")}>
      {shut > 0 && (
        <div className="night-head">
          <SealedPile sealed={night.sealed} />
          <div>
            <strong>{t("night.sealedCount", { count: shut })}</strong>
            <span className="night-muted">{night.opened ? t("night.waitingOwners") : t("night.sealedUntil")}</span>
          </div>
        </div>
      )}

      {night.here.length > 0 && (
        <div className="night-here">
          <People people={night.here} />
          <span className="night-muted">{t("night.hereCount", { count: night.here.length })}</span>
        </div>
      )}

      {night.envelopes.length > 0 && (
        <ul className="night-open">
          {night.envelopes.map((envelope, index) => {
            const Icon = ICON[envelope.kind];
            const voted = night.myVote === envelope.id;
            return (
              <li
                key={envelope.id}
                className={mostVotes > 0 && envelope.votes === mostVotes ? "leading" : ""}
                style={{ "--order": index } as CSSProperties}
              >
                <i className={`night-kind ${envelope.kind}`} title={t(`night.kind.${envelope.kind}`)}>
                  <Icon size={14} />
                </i>
                <div>
                  <strong>{envelope.text}</strong>
                  {envelope.mine ? (
                    <small>{t("night.yours")}</small>
                  ) : envelope.author ? (
                    <small className={envelope.guessedRight === null ? "" : envelope.guessedRight ? "right" : "wrong"}>
                      {envelope.guessedRight === null
                        ? t("night.broughtBy", { name: envelope.author.displayName })
                        : envelope.guessedRight
                          ? t("night.guessRight", { name: envelope.author.displayName })
                          : t("night.guessWrong", { name: envelope.author.displayName })}
                    </small>
                  ) : guessing === envelope.id ? (
                    <span className="night-suspects" role="group" aria-label={t("night.whose")}>
                      {night.suspects.map((person) => (
                        <button
                          key={person.id}
                          type="button"
                          disabled={busy}
                          onClick={() => void act({ action: "guess", envelopeId: envelope.id, personId: person.id })}
                        >
                          <Avatar avatar={person.avatar} avatarUrl={person.avatarUrl} color={person.color} size={18} />
                          {person.displayName}
                        </button>
                      ))}
                    </span>
                  ) : (
                    <button type="button" className="night-link" onClick={() => setGuessing(envelope.id)}>
                      {t("night.whose")}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className={`night-vote${voted ? " chosen" : ""}`}
                  aria-pressed={voted}
                  aria-label={`${t("night.vote")}: ${envelope.text}`}
                  title={envelope.mine ? t("night.notOwn") : t("night.vote")}
                  disabled={busy || envelope.mine}
                  onClick={() => void act({ action: "vote", envelopeId: envelope.id })}
                >
                  <Heart size={14} fill={voted ? "currentColor" : "none"} /> {envelope.votes || ""}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {night.opened && !night.iAmHere && <div className="night-muted">{t("night.openedWithoutYou", { count: night.openCount })}</div>}

      {writing ? (
        <SealForm
          mine={night.mine}
          busy={busy}
          onSeal={(kind, text) => void act({ action: "seal", kind, text })}
          onWithdraw={() => void act({ action: "withdraw" })}
          onCancel={() => setWriting(false)}
        />
      ) : (
        <>
          {night.mine?.sealed && MineIcon && (
            <div className="night-mine">
              <MineIcon size={14} aria-hidden />
              <span>
                <small>{t("night.yourEnvelope")}</small> {night.mine.text}
              </span>
              <button
                type="button"
                className="events-icon-btn"
                aria-label={t("night.edit")}
                title={t("night.edit")}
                onClick={() => setWriting(true)}
              >
                <Pencil size={13} />
              </button>
            </div>
          )}
          <div className="night-buttons">
            {canArrive && (
              <button type="button" className="events-primary" disabled={busy} onClick={() => void act({ action: "arrive" })}>
                <MapPin size={14} /> {t("night.arrive")}
              </button>
            )}
            {night.canOpen && (
              <button type="button" className="events-primary" disabled={busy} onClick={() => void act({ action: "open" })}>
                {t("night.openAll")}
              </button>
            )}
            {!night.mine && canWrite && (
              <button type="button" className="events-secondary" onClick={() => setWriting(true)}>
                {t("night.bring")}
              </button>
            )}
          </div>
          {!night.mine && !shut && !night.opened && <div className="night-muted">{t("night.intro")}</div>}
          {night.iAmHere && !night.opened && !night.canOpen && <div className="night-muted">{t("night.needTwo")}</div>}
        </>
      )}
      {error && <div className="event-file-error" role="alert">{error}</div>}
    </section>
  );
}

/** "Your tickets": the past nights you came to in this server. */
export function NightTickets({ serverId }: { serverId: string }) {
  const { t, locale } = useI18n();
  const [tickets, setTickets] = useState<NightTicket[]>([]);
  useEffect(() => {
    let live = true;
    apiFetch<{ tickets: NightTicket[] }>(`/api/events/tickets?serverId=${encodeURIComponent(serverId)}`)
      .then((data) => live && setTickets(data.tickets))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [serverId]);
  if (!tickets.length) return null;
  return (
    <details className="night-tickets">
      <summary>{t("night.tickets", { count: tickets.length })}</summary>
      {tickets.map((ticket) => (
        <article key={ticket.id}>
          <header>
            <h3>{ticket.title}</h3>
            <time dateTime={ticket.startsAt}>
              {new Date(ticket.startsAt).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" })}
            </time>
          </header>
          <NightStub night={ticket.night} title={ticket.title} startsAt={ticket.startsAt} />
        </article>
      ))}
    </details>
  );
}
