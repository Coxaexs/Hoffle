"use client";

import { useState } from "react";
import { Gamepad2, Monitor, X } from "lucide-react";
import { useDismiss } from "../hooks/use-dismiss";
import { canCapture, saveCapture, type CaptureChoice } from "../lib/capture-card";
import { useI18n } from "../lib/i18n-context";
import { CaptureCardFields } from "./capture-card-fields";
import {
  makeScreenQuality,
  SCREEN_FRAMERATES,
  SCREEN_RESOLUTIONS,
  screenQualityParts,
  type ScreenShareQuality,
} from "../hooks/use-voice";

type ShareSource = "screen" | "capture";
const SOURCE_KEY = "huddle:share-source";

function savedSource(): ShareSource {
  try {
    return canCapture() && localStorage.getItem(SOURCE_KEY) === "capture" ? "capture" : "screen";
  } catch {
    return "screen";
  }
}

/**
 * Picks how to share before the browser's own picker opens: resolution and
 * frame rate on their own, film mode on top, and whether sound comes along.
 * Or a capture card instead of the screen, which has no picker of its own.
 */
export function ScreenShareSetup({
  quality,
  onQuality,
  film,
  onFilm,
  audio,
  onAudio,
  onStart,
  onStartCapture,
  monitor = false,
  onMonitor,
  onClose,
  className = "",
}: {
  quality: ScreenShareQuality;
  onQuality: (quality: ScreenShareQuality) => void;
  film: boolean;
  onFilm: (film: boolean) => void;
  audio: boolean;
  onAudio: (audio: boolean) => void;
  onStart: () => void;
  /** Shares a capture card. Without it the panel only offers the screen. */
  onStartCapture?: (choice: CaptureChoice) => void;
  /** Whether you hear the capture card yourself. */
  monitor?: boolean;
  onMonitor?: (on: boolean) => void;
  onClose: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  useDismiss(true, onClose);
  const { height, fps } = screenQualityParts(quality);
  const [source, setSourceState] = useState<ShareSource>(savedSource);
  const [choice, setChoice] = useState<CaptureChoice>({ videoId: "", audioId: "" });
  const offersCapture = Boolean(onStartCapture) && canCapture();
  const capturing = offersCapture && source === "capture";
  const setSource = (next: ShareSource) => {
    setSourceState(next);
    try {
      localStorage.setItem(SOURCE_KEY, next);
    } catch {}
  };
  const chip = (selected: boolean) =>
    `screen-setup-chip px-2 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
      selected
        ? "selected bg-[var(--lavender)] text-white shadow-sm"
        : "bg-[var(--line)]/50 text-[var(--ink)] hover:bg-[var(--line)]"
    }`;
  return (
    <div
      className={`screen-share-setup p-3.5 rounded-2xl bg-[var(--panel)] border border-[var(--line)] shadow-2xl flex flex-col gap-3 ${className}`}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex items-center justify-between">
        <div className="screen-setup-title flex items-center gap-1.5 font-bold text-xs text-[var(--ink)]">
          <Monitor size={14} className="text-[var(--lavender)]" />
          <span>{t("voice.screenSetup.title")}</span>
        </div>
        <button
          type="button"
          className="screen-setup-close text-[var(--muted)] hover:text-[var(--ink)] p-1 rounded-md transition-colors cursor-pointer"
          onClick={onClose}
          aria-label={t("common.close")}
        >
          <X size={14} />
        </button>
      </div>

      {offersCapture && (
        <div className="flex gap-1.5" role="radiogroup" aria-label={t("voice.captureSetup.source")}>
          {(["screen", "capture"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={source === option}
              className={`${chip(source === option)} flex-auto whitespace-nowrap`}
              onClick={() => setSource(option)}
            >
              {t(option === "screen" ? "voice.captureSetup.screen" : "voice.captureSetup.card")}
            </button>
          ))}
        </div>
      )}

      {capturing && <CaptureCardFields choice={choice} onChoice={setChoice} />}

      <div className="flex flex-col gap-1.5" role="radiogroup" aria-label={t("voice.screenSetup.resolution")}>
        <span className="screen-setup-label text-[11px] font-semibold text-[var(--muted)] uppercase tracking-wider">
          {t("voice.screenSetup.resolution")}
        </span>
        <div className="grid grid-cols-4 gap-1.5">
          {SCREEN_RESOLUTIONS.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={height === option}
              className={chip(height === option)}
              onClick={() => onQuality(makeScreenQuality(option, fps))}
            >
              {option}p
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5" role="radiogroup" aria-label={t("voice.screenSetup.frameRate")}>
        <span className="screen-setup-label text-[11px] font-semibold text-[var(--muted)] uppercase tracking-wider">
          {t("voice.screenSetup.frameRate")}
        </span>
        <div className="grid grid-cols-4 gap-1.5">
          {SCREEN_FRAMERATES.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={fps === option}
              className={chip(fps === option)}
              onClick={() => onQuality(makeScreenQuality(height, option))}
            >
              {t("voice.screenSetup.fps", { fps: option })}
            </button>
          ))}
        </div>
      </div>

      {(!capturing || choice.audioId) && (
        <div className="screen-setup-options p-2.5 rounded-xl bg-[var(--line)]/30 border border-[var(--line)] flex flex-col gap-2">
          {capturing ? (
            <label className="flex items-start gap-2 cursor-pointer text-xs font-semibold text-[var(--ink)] select-none">
              <input
                type="checkbox"
                checked={monitor}
                onChange={(event) => onMonitor?.(event.target.checked)}
                className="accent-[var(--lavender)] rounded mt-0.5"
              />
              <span>
                {t("voice.captureSetup.monitor")}
                <small className="block text-[10px] font-normal text-[var(--muted)] leading-tight">
                  {t("voice.captureSetup.monitorDesc")}
                </small>
              </span>
            </label>
          ) : (
            <>
              <label className="flex items-start gap-2 cursor-pointer text-xs font-semibold text-[var(--ink)] select-none">
                <input
                  type="checkbox"
                  checked={film}
                  onChange={(event) => {
                    onFilm(event.target.checked);
                    // Films are shot at 24: switching film mode on picks it for you.
                    if (event.target.checked && fps !== 24) onQuality(makeScreenQuality(height, 24));
                  }}
                  className="accent-[var(--lavender)] rounded mt-0.5"
                />
                <span>
                  {t("voice.screenSetup.filmMode")}
                  <small className="block text-[10px] font-normal text-[var(--muted)] leading-tight">
                    {t("voice.screenSetup.filmModeDesc")}
                  </small>
                </span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer text-xs font-semibold text-[var(--ink)] select-none">
                <input
                  type="checkbox"
                  checked={audio}
                  onChange={(event) => onAudio(event.target.checked)}
                  className="accent-[var(--lavender)] rounded mt-0.5"
                />
                <span>
                  {t("voice.screenSetup.shareAudio")}
                  <small className="block text-[10px] font-normal text-[var(--muted)] leading-tight">
                    {t("voice.screenSetup.shareAudioDesc")}
                  </small>
                </span>
              </label>
            </>
          )}
        </div>
      )}

      <button
        type="button"
        className="screen-setup-start w-full py-2 px-3 rounded-xl bg-[var(--lavender)] text-white text-xs font-bold hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2 shadow-md cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        disabled={capturing && !choice.videoId}
        onClick={() => {
          if (!capturing) return onStart();
          saveCapture(choice);
          onStartCapture?.(choice);
        }}
      >
        {capturing ? <Gamepad2 size={14} /> : <Monitor size={14} />}
        <span>{t("voice.screenSetup.start")}</span>
      </button>
    </div>
  );
}
