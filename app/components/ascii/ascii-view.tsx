"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Shuffle, X } from "lucide-react";
import { useEcoMode } from "@/app/lib/eco-mode";
import { isFullscreen, onFullscreenChange, toggleFullscreen } from "@/app/lib/fullscreen";
import { useI18n } from "@/app/lib/i18n-context";
import type { AsciiStage, AsciiStageSong } from "./ascii-stage";
import "../../ascii-view.css";

/**
 * The ASCII show over the whole window, for whatever the music bot is playing:
 * pictures made of typed characters that move to the song, with its name, the
 * time and what is up next typed along the bottom. Opened from the music
 * player. The engine and three are only fetched once this is on screen.
 *
 * Esc closes, the left and right arrows change the picture, F is fullscreen.
 */

export interface AsciiViewProps {
  title: string | null;
  artist: string | null;
  /** The cover's own address; it is fetched in a way a texture may use. */
  cover: string | null;
  positionMs: number;
  /** 0 when it isn't known. */
  durationMs: number;
  playing: boolean;
  nextTitle: string | null;
  onClose: () => void;
}

/** How long the controls stay after the pointer rests, and when the show opens. */
const CONTROLS_MS = 3200;
const CONTROLS_FIRST_MS = 5000;

export function AsciiView({ title, artist, cover, positionMs, durationMs, playing, nextTitle, onClose }: AsciiViewProps) {
  const { t } = useI18n();
  const eco = useEcoMode();
  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<AsciiStage | null>(null);
  const [awake, setAwake] = useState(true);
  const [full, setFull] = useState(false);
  const [auto, setAuto] = useState(true);
  const [picture, setPicture] = useState({ at: 0, of: 0 });
  const [trouble, setTrouble] = useState<"none" | "unsupported" | "lost">("none");
  const [attempt, setAttempt] = useState(0);

  const song: AsciiStageSong = {
    title, artist, cover, positionMs, durationMs, playing,
    nothing: t("music.nothingPlaying"),
    next: nextTitle ? t("ascii.upNext", { title: nextTitle }) : null,
    paused: t("ascii.paused"),
  };
  const songRef = useRef(song);
  songRef.current = song;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let gone = false;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    setAuto(true);
    void import("./ascii-stage").then(({ AsciiStage: Stage }) => {
      if (gone) return;
      try {
        stageRef.current = new Stage(host, {
          song: () => songRef.current,
          calm: () => still?.matches ?? false,
          light: eco,
          onLost: () => setTrouble("lost"),
          onPicture: (at, of) => setPicture({ at, of }),
        });
      } catch {
        // No WebGL here (switched off, or too old a graphics card).
        setTrouble("unsupported");
      }
    }, () => { if (!gone) setTrouble("lost"); });
    return () => {
      gone = true;
      stageRef.current?.dispose();
      stageRef.current = null;
    };
  }, [eco, attempt]);

  // Focus comes in, and goes back to the button that opened it.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const root = rootRef.current;
    root?.focus({ preventScroll: true });
    return () => {
      if (isFullscreen(root)) void toggleFullscreen(root);
      before?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const read = () => setFull(isFullscreen(rootRef.current));
    return onFullscreenChange(read);
  }, []);

  const wakeRef = useRef<(ms?: number) => void>(() => undefined);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    wakeRef.current = (ms = CONTROLS_MS) => {
      setAwake(true);
      clearTimeout(timer);
      timer = setTimeout(() => setAwake(false), ms);
    };
    wakeRef.current(CONTROLS_FIRST_MS);
    return () => clearTimeout(timer);
  }, []);

  const step = (what: "previous" | "next") => {
    stageRef.current?.choose(what);
    setAuto(false);
  };
  const toggleAuto = () => {
    // Off keeps the picture that is on.
    stageRef.current?.choose(auto ? "hold" : "auto");
    setAuto(!auto);
  };
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Tab") {
      // Round and round the controls, not off into the page behind.
      wakeRef.current();
      const buttons = [...(rootRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
      const at = buttons.indexOf(document.activeElement as HTMLElement);
      if (!buttons.length) return;
      event.preventDefault();
      buttons[at < 0 ? (event.shiftKey ? buttons.length - 1 : 0) : (at + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length].focus();
      return;
    }
    if (event.key === "Escape") {
      // Out of fullscreen first, where the browser leaves that to the page.
      if (isFullscreen(rootRef.current)) void toggleFullscreen(rootRef.current);
      else closeRef.current();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") step("previous");
    else if (event.key === "ArrowRight" || event.key === "ArrowDown") step("next");
    else if (event.key.toLowerCase() === "f" && !event.repeat) void toggleFullscreen(rootRef.current);
    else return;
    event.preventDefault();
    // Not also for the player or the chat underneath.
    event.stopImmediatePropagation();
    if (event.key !== "Escape") wakeRef.current();
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const shown = awake || trouble !== "none";
  return createPortal(
    <div
      ref={rootRef}
      className={`ascii-view${shown ? " awake" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={t("ascii.aria")}
      tabIndex={-1}
      onPointerMove={() => wakeRef.current()}
      onPointerDown={() => wakeRef.current()}
    >
      <div ref={hostRef} className="ascii-view-stage" />
      {trouble !== "none" && (
        <div className="ascii-view-trouble" role="alert">
          <p>{t(trouble === "lost" ? "ascii.lost" : "ascii.unsupported")}</p>
          {trouble === "lost" && (
            <button type="button" onClick={() => { setTrouble("none"); setAttempt((n) => n + 1); }}>{t("ascii.tryAgain")}</button>
          )}
        </div>
      )}
      <div className="ascii-view-controls" onFocus={() => wakeRef.current()}>
        {trouble === "none" && (
          <div className="ascii-view-group">
            <button type="button" onClick={() => step("previous")} aria-label={t("ascii.previous")} title={t("ascii.previous")}><ChevronLeft size={18} /></button>
            <span className="ascii-view-count" aria-label={t("ascii.pictureOf", { at: picture.at, of: picture.of })}>{picture.at || "-"}/{picture.of || "-"}</span>
            <button type="button" onClick={() => step("next")} aria-label={t("ascii.next")} title={t("ascii.next")}><ChevronRight size={18} /></button>
            <button type="button" className="ascii-view-auto" aria-pressed={auto} onClick={toggleAuto} title={t("ascii.autoTitle")}><Shuffle size={15} aria-hidden="true" />{t("ascii.auto")}</button>
          </div>
        )}
        <div className="ascii-view-group">
          <button type="button" onClick={() => void toggleFullscreen(rootRef.current)} aria-label={t(full ? "ascii.exitFullscreen" : "ascii.fullscreen")} title={t(full ? "ascii.exitFullscreen" : "ascii.fullscreen")}>
            {full ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
          </button>
          <button type="button" onClick={onClose} aria-label={t("ascii.close")} title={t("ascii.close")}><X size={19} /></button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
