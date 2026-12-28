"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "../lib/i18n-context";
import {
  findCaptureDevices,
  initialCapture,
  matchCaptureAudio,
  savedCapture,
  type CaptureChoice,
  type CaptureDevices,
} from "../lib/capture-card";

const selectClass =
  "w-full px-2 py-1.5 rounded-lg text-xs text-[var(--ink)] bg-[var(--panel)] border border-[var(--line)] cursor-pointer";
const labelClass = "screen-setup-label text-[11px] font-semibold text-[var(--muted)] uppercase tracking-wider";
const noteClass = "text-[11px] text-[var(--muted)] leading-snug m-0";

/** Picks the capture card and the input its sound comes in on. */
export function CaptureCardFields({
  choice,
  onChoice,
}: {
  choice: CaptureChoice;
  onChoice: (choice: CaptureChoice) => void;
}) {
  const { t } = useI18n();
  const [devices, setDevices] = useState<CaptureDevices | null>(null);
  const [blocked, setBlocked] = useState(false);
  const latest = useRef({ choice, onChoice });
  useEffect(() => {
    latest.current = { choice, onChoice };
  });

  // Follows the card being plugged in or pulled out while this is open.
  useEffect(() => {
    let gone = false;
    const look = async () => {
      const result = await findCaptureDevices().catch(() => null);
      if (gone) return;
      const found = result?.devices ?? { video: [], audio: [] };
      setDevices(found);
      setBlocked(result?.blocked ?? false);
      const { choice: current, onChoice: change } = latest.current;
      change(initialCapture(found, current.videoId ? current : savedCapture()));
    };
    void look();
    const media = navigator.mediaDevices;
    const onChange = () => void look();
    media.addEventListener?.("devicechange", onChange);
    return () => {
      gone = true;
      media.removeEventListener?.("devicechange", onChange);
    };
  }, []);

  if (!devices) return <p className={noteClass}>{t("voice.captureSetup.looking")}</p>;
  if (blocked) return <p className={noteClass} role="alert">{t("voice.captureSetup.blocked")}</p>;
  if (devices.video.length === 0) return <p className={noteClass} role="status">{t("voice.captureSetup.none")}</p>;

  return (
    <>
      <label className="flex flex-col gap-1.5">
        <span className={labelClass}>{t("voice.captureSetup.device")}</span>
        <select
          className={selectClass}
          value={choice.videoId}
          onChange={(event) => {
            const video = devices.video.find((device) => device.deviceId === event.target.value);
            onChoice({
              videoId: video?.deviceId ?? "",
              audioId: (video && matchCaptureAudio(video, devices.audio)?.deviceId) ?? "",
            });
          }}
        >
          {!choice.videoId && <option value="">{t("voice.captureSetup.choose")}</option>}
          {devices.video.map((device) => (
            <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5">
        <span className={labelClass}>{t("voice.captureSetup.sound")}</span>
        <select
          className={selectClass}
          value={choice.audioId}
          onChange={(event) => onChoice({ ...choice, audioId: event.target.value })}
        >
          <option value="">{t("voice.captureSetup.noSound")}</option>
          {devices.audio.map((device) => (
            <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
          ))}
        </select>
      </label>
      {choice.videoId && !choice.audioId && <p className={noteClass}>{t("voice.captureSetup.soundHint")}</p>}
    </>
  );
}
