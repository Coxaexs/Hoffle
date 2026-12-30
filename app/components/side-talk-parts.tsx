"use client";

import type { ReactNode } from "react";
import { MessagesSquare, Volume1, X } from "lucide-react";
import type { VoiceParticipant } from "@/lib/protocol";
import type { SideTalk } from "../hooks/use-side-talk";
import { useI18n } from "../lib/i18n-context";

/** How many side talks at once get a colour of their own. */
const COLOURS = 3;

/** The side talks going on in a room, yours first. */
export function sideTalks(participants: readonly VoiceParticipant[], connectionId: string | null): string[] {
  const mine = participants.find((person) => person.connectionId === connectionId)?.sideTalk;
  const ids = [...new Set(participants.map((person) => person.sideTalk).filter((id): id is string => Boolean(id)))].sort();
  return mine ? [mine, ...ids.filter((id) => id !== mine)] : ids;
}

/** A side talk's colour: the same for everyone looking at it. */
function colourClass(participants: readonly VoiceParticipant[], id: string): string {
  return `side-talk-${sideTalks(participants, null).indexOf(id) % COLOURS}`;
}

/** The outline for a small tile beside a stream, where there is no room for the bubble. */
export function sideTalkClass(participants: readonly VoiceParticipant[], person: VoiceParticipant): string {
  return person.sideTalk ? `in-side-talk ${colourClass(participants, person.sideTalk)}` : "";
}

/**
 * The one button on a person: lean in to them, take it back while they have not
 * answered, or, once they leaned in to you, lean in too. Always in the same
 * place, so what it does next is where you just looked.
 */
export function LeanButton({ sideTalk, person, compact = false }: {
  sideTalk: SideTalk | undefined;
  person: VoiceParticipant;
  /** Beside a stream: only the answer to someone leaning in, as an icon. */
  compact?: boolean;
}) {
  const { t } = useI18n();
  const id = person.connectionId;
  if (!sideTalk?.canLean(id)) return null;
  const asking = sideTalk.askers.some((seat) => seat.connectionId === id);
  const waiting = sideTalk.target?.connectionId === id;
  if (!asking && (compact || !sideTalk.available)) return null;
  // Someone in a side talk is joined through their bubble, not on their own.
  if (!asking && !waiting && person.sideTalk) return null;

  const name = person.displayName;
  const asked = !asking && !waiting && sideTalk.askedLately(id);
  const label = asking
    ? t("sideTalk.leanBack")
    : waiting
      ? t("sideTalk.waiting")
      : sideTalk.inSideTalk ? t("sideTalk.invite") : t("sideTalk.leanIn");
  const title = asking
    ? t("sideTalk.leanBackTo", { name })
    : waiting
      ? t("sideTalk.waitingFor", { name })
      : asked
        ? t("sideTalk.askedLately")
        : sideTalk.inSideTalk ? t("sideTalk.inviteTo", { name }) : t("sideTalk.leanInTo", { name });
  return (
    <button
      type="button"
      className={`tile-lean ${asking ? "is-asking" : ""} ${waiting ? "is-waiting" : ""} ${compact ? "is-compact" : ""}`}
      title={title}
      aria-label={title}
      disabled={asked}
      onClick={(event) => {
        event.stopPropagation();
        if (waiting) sideTalk.unlean();
        else sideTalk.lean(id);
      }}
    >
      <MessagesSquare size={14} aria-hidden="true" />
      {!compact && <span>{asking && <span className="tile-lean-why">{t("sideTalk.leanedInHere")} · </span>}{label}</span>}
      {waiting && <X size={13} aria-hidden="true" />}
    </button>
  );
}

/** One slider: from a side talk, how loud the table is; from the table, how loud the side talks are. */
function Level({ sideTalk, murmur = false }: { sideTalk: SideTalk; murmur?: boolean }) {
  const { t } = useI18n();
  const hint = t(murmur ? "sideTalk.murmurLevelHint" : "sideTalk.tableLevelHint");
  const level = murmur ? sideTalk.murmurLevel : sideTalk.tableLevel;
  return (
    <label className="side-talk-level" title={hint}>
      {!murmur && <span>{t("sideTalk.table")}</span>}
      <Volume1 size={14} aria-hidden="true" />
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={level}
        aria-label={hint}
        aria-valuetext={`${level}%`}
        onChange={(event) => (murmur ? sideTalk.setMurmurLevel : sideTalk.setTableLevel)(Number(event.target.value))}
      />
    </label>
  );
}

/**
 * A side talk on the stage: its people together in one bubble. Yours carries
 * the table's level and the way back; clicking anyone else's joins it.
 */
export function SideTalkBubble({ id, sideTalk, participants, connectionId, children }: {
  id: string;
  sideTalk: SideTalk | undefined;
  participants: readonly VoiceParticipant[];
  connectionId: string | null;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const members = participants.filter((person) => person.sideTalk === id);
  const mine = members.some((person) => person.connectionId === connectionId);
  const door = members.find((person) => sideTalk?.canLean(person.connectionId));
  const canJoin = Boolean(!mine && sideTalk?.available && door);
  const join = () => { if (door) sideTalk?.lean(door.connectionId); };
  return (
    <section
      className={`side-talk-bubble ${colourClass(participants, id)} ${mine ? "is-mine" : ""} ${canJoin ? "can-join" : ""}`}
      aria-label={`${t("sideTalk.title")}: ${members.map((person) => person.displayName).join(", ")}`}
      onClick={(event) => {
        if (!canJoin || (event.target as HTMLElement).closest("button, label, .video-tile")) return;
        join();
      }}
    >
      <header>
        <span className="side-talk-name"><MessagesSquare size={15} aria-hidden="true" /> {t("sideTalk.title")}</span>
        {mine && sideTalk ? (
          <>
            <Level sideTalk={sideTalk} />
            <button type="button" className="side-talk-leave" onClick={sideTalk.leave}>{t("sideTalk.leave")}</button>
          </>
        ) : sideTalk ? (
          <>
            {!sideTalk.away && <Level sideTalk={sideTalk} murmur />}
            {canJoin && <button type="button" className="side-talk-leave" onClick={join}>{t("sideTalk.join")}</button>}
          </>
        ) : null}
      </header>
      <div className="side-talk-seats">{children}</div>
    </section>
  );
}

/**
 * The bubble's controls as a bar, for when it is not on screen: a stream fills
 * the view, or an activity does. At the table it is where a Game Master calls
 * everyone back, and where the people called back read who did.
 */
export function SideTalkBar({ sideTalk, bubbleShown = false }: { sideTalk: SideTalk | undefined; bubbleShown?: boolean }) {
  const { t } = useI18n();
  if (!sideTalk) return null;
  if (!sideTalk.away) {
    if (!sideTalk.gatheredBy && !sideTalk.canGather.length) return null;
    return (
      <div className="side-talk-bar" role="group" aria-label={t("sideTalk.title")}>
        <MessagesSquare size={15} aria-hidden="true" />
        <span className="side-talk-who" role="status">
          {sideTalk.gatheredBy
            ? t("sideTalk.gatheredBy", { name: sideTalk.gatheredBy })
            : <>{t("sideTalk.title")} · <b>{sideTalk.canGather.map((seat) => seat.displayName).join(", ")}</b></>}
        </span>
        {sideTalk.canGather.length > 0 && (
          <button type="button" className="side-talk-leave" title={t("sideTalk.gatherHint")} onClick={sideTalk.gather}>{t("sideTalk.gather")}</button>
        )}
      </div>
    );
  }
  return (
    <div className={`side-talk-bar ${bubbleShown ? "bubble-shown" : ""}`} role="group" aria-label={t("sideTalk.title")}>
      <MessagesSquare size={15} aria-hidden="true" />
      <span className="side-talk-who" role="status">
        {sideTalk.inSideTalk
          ? <>{t("sideTalk.title")} · <b>{sideTalk.withPeople.map((seat) => seat.displayName).join(", ")}</b></>
          : t("sideTalk.waitingFor", { name: sideTalk.target?.displayName ?? "" })}
      </span>
      {sideTalk.inSideTalk && <Level sideTalk={sideTalk} />}
      <button type="button" className="side-talk-leave" onClick={sideTalk.inSideTalk ? sideTalk.leave : sideTalk.unlean}>
        {sideTalk.inSideTalk ? t("sideTalk.leave") : t("sideTalk.cancel")}
      </button>
    </div>
  );
}

/** The same, one line in the sidebar, for when the call itself is not on screen. */
export function SideTalkMini({ sideTalk }: { sideTalk: SideTalk | undefined }) {
  const { t } = useI18n();
  if (!sideTalk) return null;
  const asker = sideTalk.askers[0];
  if (!asker && !sideTalk.away) {
    if (!sideTalk.gatheredBy) return null;
    return (
      <div className="side-talk-mini" role="status">
        <MessagesSquare size={13} aria-hidden="true" />
        <span className="truncate">{t("sideTalk.gatheredBy", { name: sideTalk.gatheredBy })}</span>
      </div>
    );
  }
  return (
    <div className="side-talk-mini" role="status">
      <MessagesSquare size={13} aria-hidden="true" />
      <span className="truncate">
        {asker
          ? t("sideTalk.leanedIn", { name: asker.displayName })
          : sideTalk.inSideTalk
            ? sideTalk.withPeople.map((seat) => seat.displayName).join(", ")
            : t("sideTalk.waitingFor", { name: sideTalk.target?.displayName ?? "" })}
      </span>
      <button type="button" onClick={() => (asker ? sideTalk.lean(asker.connectionId) : sideTalk.inSideTalk ? sideTalk.leave() : sideTalk.unlean())}>
        {asker ? t("sideTalk.leanBack") : sideTalk.inSideTalk ? t("sideTalk.leave") : t("sideTalk.cancel")}
      </button>
    </div>
  );
}
