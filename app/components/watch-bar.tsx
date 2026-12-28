"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, Film, Lock, Pause, Play, RotateCcw, RotateCw, Settings, Square, Users, Volume1, Volume2, VolumeX } from "lucide-react";
import { filmProgress } from "@/lib/lounge-shared";
import type { WatchParty } from "../hooks/use-watch-party";
import { useI18n } from "../lib/i18n-context";
import { jellyfinLink } from "../lib/stream-url";
import { roomMoment } from "../lib/watch-sync";
import { setWatchPrefs } from "../lib/watch-prefs";
import { useDismiss } from "../hooks/use-dismiss";
import { SubtitlePicker } from "./watch-subtitles";
import "../watch-party.css";

export const formatFilmTime = (seconds: number) => {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};

/** Seconds kept clear of the end of what is converted so far, so a jump lands on something that plays. */
const READY_MARGIN = 4;

/** The film's timeline. Everyone sees it move; only those with the controls can drag it. */
function Timeline({ party, ready }: { party: WatchParty; ready: number }) {
  const { t } = useI18n();
  const { watch, mayControl } = party;
  const [draft, setDraft] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [, tick] = useState(0);
  const held = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moment = watch ? roomMoment(watch) : "";

  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(id);
  }, []);
  // The room moved (our own jump arrived, or someone else's): follow it again.
  useEffect(() => { if (!held.current) setDraft(null); }, [moment]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!watch) return null;

  const film = filmProgress(watch, party.hubNow(), ready);
  const total = film.total;
  const at = draft ?? film.at;
  // Dragging sends one jump when you let go; the hub drops changes that come in a burst.
  const commit = (value: number) => {
    if (timer.current) clearTimeout(timer.current);
    party.seek(ready < total ? Math.min(value, Math.max(0, ready - READY_MARGIN)) : value);
    // If the hub said no, the timeline goes back to the room's moment.
    timer.current = setTimeout(() => setDraft(null), 1500);
  };
  const percent = (seconds: number) => `${total ? Math.min(100, (seconds / total) * 100) : 0}%`;
  const locked = !mayControl || !ready;

  return (
    <div className="watch-line">
      <div
        className={`watch-track${locked ? " is-locked" : ""}`}
        style={{ "--at": percent(at), "--ready": percent(ready) } as CSSProperties}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <input
          type="range"
          min={0}
          max={Math.max(1, Math.floor(total))}
          step={1}
          value={Math.floor(at)}
          disabled={locked}
          aria-label={t("wp.timeline")}
          aria-valuetext={`${formatFilmTime(at)} / ${total ? formatFilmTime(total) : "--:--"}`}
          onPointerDown={() => { held.current = true; }}
          onPointerUp={(event) => {
            held.current = false;
            if (draft !== null) commit(Number(event.currentTarget.value));
          }}
          onPointerCancel={() => { held.current = false; setDraft(null); }}
          onChange={(event) => {
            const value = Number(event.target.value);
            setDraft(value);
            if (held.current) return;
            // The keyboard: wait for the last press.
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => commit(value), 350);
          }}
        />
        {hover !== null && total > 0 && (
          <span className="watch-track-time" style={{ left: `${hover * 100}%` }}>{formatFilmTime(hover * total)}</span>
        )}
      </div>
      <span className="watch-time">{formatFilmTime(at)} / {total ? formatFilmTime(total) : "--:--"}</span>
    </div>
  );
}

/** Who may play, pause, seek and stop: the host's call, in the player's settings and in the film panel. */
export function WatchControlSettings({ party }: { party: WatchParty }) {
  const { t } = useI18n();
  const { watch, mayManage, hostHere, people } = party;
  if (!watch) return null;
  const everyone = watch.control === "everyone" || !watch.hostId;
  const host = watch.hostName || watch.by;
  return (
    <section className="watch-set">
      <strong>{t("wp.whoControls")}</strong>
      <div className="watch-seg" role="radiogroup" aria-label={t("wp.whoControls")}>
        <button type="button" role="radio" aria-checked={!everyone} disabled={!mayManage}
          onClick={() => { party.setControl("host"); setWatchPrefs({ control: "host" }); }}>
          <Lock size={12} /> {t("wp.hostOnly")}
        </button>
        <button type="button" role="radio" aria-checked={everyone} disabled={!mayManage}
          onClick={() => { party.setControl("everyone"); setWatchPrefs({ control: "everyone" }); }}>
          <Users size={12} /> {t("wp.everyone")}
        </button>
      </div>
      <small>
        {watch.hostId && !hostHere
          ? t("wp.hostLeft", { name: host })
          : everyone
            ? t("wp.everyoneNote")
            : t("wp.hostNote", { name: host })}
      </small>
      {!everyone && hostHere && people.length > 0 && (mayManage || Boolean(watch.helpers?.length)) && (
        <>
          <strong>{t("wp.giveControls")}</strong>
          <ul className="watch-people">
            {people.map((person) => {
              const on = Boolean(watch.helpers?.includes(person.id));
              if (!mayManage && !on) return null;
              return (
                <li key={person.id}>
                  <button type="button" role="switch" aria-checked={on} disabled={!mayManage} onClick={() => party.toggleHelper(person.id)}>
                    <span>{person.name}</span>
                    <i aria-hidden="true">{on && <Check size={12} />}</i>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

const QUALITIES = ["original", "8", "4"] as const;

/** The player's settings, for this film. */
function WatchSettings({ party, onBrowse }: { party: WatchParty; onBrowse?: () => void }) {
  const { t } = useI18n();
  const { watch, mayControl } = party;
  if (!watch) return null;
  return (
    <div className="watch-menu" role="dialog" aria-label={t("wp.settings")}>
      <WatchControlSettings party={party} />
      {jellyfinLink(watch.url) && (
        <section className="watch-set">
          <strong>{t("wp.quality")}</strong>
          <div className="watch-seg" role="radiogroup" aria-label={t("wp.quality")}>
            {QUALITIES.map((option) => (
              <button key={option} type="button" role="radio" aria-checked={(watch.quality ?? "original") === option} disabled={!mayControl} onClick={() => party.setQuality(option)}>
                {option === "original" ? t("wp.qualityOriginal") : `${option} Mbps`}
              </button>
            ))}
          </div>
          <small>{t("wp.qualityNote")}</small>
        </section>
      )}
      <div className="watch-menu-actions">
        {onBrowse && <button type="button" onClick={onBrowse}><Film size={13} /> {mayControl ? t("wp.changeFilm") : t("wp.addToQueue")}</button>}
        {mayControl && <button type="button" className="is-stop" onClick={party.stop}><Square size={12} /> {t("wp.stop")}</button>}
      </div>
    </div>
  );
}

/**
 * The film's controls, the same on the stage, in the living room and in the
 * small window: a timeline everyone can read, and buttons for those who may
 * use them. Volume and subtitles are always the viewer's own.
 */
export function WatchBar({
  party,
  ready,
  volume,
  muted,
  onVolume,
  onToggleMute,
  onBrowse,
  subtitles,
  extras,
  hidden = false,
  compact = false,
  className = "",
}: {
  party: WatchParty;
  /** Seconds of the film this player has (0: not known yet). */
  ready: number;
  /** 0..100 */
  volume?: number;
  muted?: boolean;
  onVolume?: (volume: number) => void;
  onToggleMute?: () => void;
  /** Opens the film picker and queue. */
  onBrowse?: () => void;
  /** Replaces the usual subtitle picker. */
  subtitles?: ReactNode;
  extras?: ReactNode;
  hidden?: boolean;
  /** The small window: the timeline and play, nothing else. */
  compact?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useDismiss(menu, () => setMenu(false), menuRef);
  const { watch, mayControl } = party;
  if (!watch) return null;
  const silent = Boolean(muted) || volume === 0;
  const here = () => filmProgress(watch, party.hubNow(), ready).at;
  const playLabel = watch.paused ? t("wp.play") : t("wp.pause");

  return (
    <div
      className={`watch-bar${compact ? " is-compact" : ""}${hidden && !menu ? " is-hidden" : ""} ${className}`}
      role="group"
      aria-label={t("wp.controls")}
      onClick={(event) => event.stopPropagation()}
    >
      <Timeline party={party} ready={ready} />
      <div className="watch-row">
        {mayControl ? (
          <>
            <button type="button" className="watch-btn is-play" onClick={() => party.setPaused(!watch.paused)} aria-label={playLabel} title={playLabel}>
              {watch.paused ? <Play size={compact ? 14 : 18} /> : <Pause size={compact ? 14 : 18} />}
            </button>
            {!compact && (
              <>
                <button type="button" className="watch-btn" disabled={!ready} onClick={() => party.seek(here() - 10)} aria-label={t("wp.back10")} title={t("wp.back10")}><RotateCcw size={15} /></button>
                <button type="button" className="watch-btn" disabled={!ready} onClick={() => party.seek(Math.min(here() + 10, ready))} aria-label={t("wp.forward10")} title={t("wp.forward10")}><RotateCw size={15} /></button>
              </>
            )}
          </>
        ) : (
          <span className="watch-locked" title={t("wp.lockedHint")}>
            <Lock size={12} /> <span>{watch.paused ? t("wp.pausedBy", { name: watch.hostName || watch.by }) : t("wp.lockedBy", { name: watch.hostName || watch.by })}</span>
          </span>
        )}
        {onVolume && volume !== undefined && (
          <div className="watch-volume">
            <button type="button" className="watch-btn" onClick={onToggleMute} aria-label={silent ? t("wp.unmute") : t("wp.mute")} title={silent ? t("wp.unmute") : t("wp.mute")}>
              {silent ? <VolumeX size={16} /> : volume < 50 ? <Volume1 size={16} /> : <Volume2 size={16} />}
            </button>
            <input type="range" min={0} max={100} step={1} value={silent ? 0 : Math.min(100, volume)} aria-label={t("wp.volume")} onChange={(event) => onVolume(Number(event.target.value))} />
          </div>
        )}
        <span className="watch-gap" />
        {!compact && (
          <>
            {subtitles ?? <SubtitlePicker url={watch.url} />}
            {onBrowse && (
              <button type="button" className="watch-btn has-text" onClick={onBrowse} title={t("wp.queueTitle")}>
                <Film size={15} /> <span>{t("wp.queue")}{party.queue?.films.length ? ` ${party.queue.films.length}` : ""}</span>
              </button>
            )}
            <div className="watch-menu-anchor" ref={menuRef}>
              <button type="button" className={`watch-btn${menu ? " is-on" : ""}`} onClick={() => setMenu((open) => !open)} aria-expanded={menu} aria-label={t("wp.settings")} title={t("wp.settings")}>
                <Settings size={16} />
              </button>
              {menu && <WatchSettings party={party} onBrowse={onBrowse ? () => { setMenu(false); onBrowse(); } : undefined} />}
            </div>
          </>
        )}
        {extras}
      </div>
    </div>
  );
}
