"use client";

import { useEffect, useRef, useState } from "react";
import { Ear, RotateCcw, X } from "lucide-react";
import { useDismiss } from "../hooks/use-dismiss";
import { useHearYourself } from "../hooks/use-hear-yourself";
import { useI18n } from "../lib/i18n-context";
import { readMicSettings, requestMicSettings, type MicSettings } from "../lib/mic-chain";
import type { VoiceEffect } from "../lib/voice-effects";
import {
  presetFor, TWEAK_RANGE, tweakDefaults, tweaksFor, VOICE_GROUPS, VOICE_PRESETS,
  type VoiceGroup, type VoiceTweak,
} from "../lib/voice-presets";
import { CharacterVoicePanel } from "./settings/character-voice";
import "../voice-changer.css";

/** Every voice to pick from: the presets, and the two built by hand. */
const TILES: Array<{ id: VoiceEffect; group: VoiceGroup; emoji: string }> = [
  ...VOICE_PRESETS.map(({ id, group, emoji }) => ({ id, group, emoji })),
  { id: "singer", group: "studio", emoji: "🎤" },
  { id: "character", group: "creatures", emoji: "🎲" },
];

type Key = Parameters<ReturnType<typeof useI18n>["t"]>[0];

/**
 * The voice changer: a grid of voices, the picked one's sliders, and a button
 * to hear yourself. In Settings it steers the settings it is given; in a call
 * it is `VoiceChangerPopover` below.
 */
export function VoiceChanger({ settings, onChange, micId, hearing, onHear, inCall }: {
  settings: MicSettings;
  onChange: (next: Partial<MicSettings>) => void;
  micId: string;
  hearing: boolean;
  onHear: () => void;
  inCall: boolean;
}) {
  const { t } = useI18n();
  const [group, setGroup] = useState<VoiceGroup | "all">("all");
  const picked = settings.voiceEffect;
  const preset = presetFor(picked);
  const tweak = settings.voiceTweaks?.[picked] ?? {};
  const label = (id: VoiceEffect) => t(`settings.voice.effects.${id}.label` as Key);

  const setTweak = (next: VoiceTweak | null) => {
    const all = { ...settings.voiceTweaks };
    if (next) all[picked] = next;
    else delete all[picked];
    onChange({ voiceTweaks: all });
  };

  const tile = (id: VoiceEffect, emoji: string) => (
    <button
      key={id}
      type="button"
      className={`voice-tile${picked === id ? " on" : ""}`}
      aria-pressed={picked === id}
      title={t(`settings.voice.effects.${id}.hint` as Key)}
      onClick={() => onChange({ voiceEffect: id })}
    >
      <span className="voice-tile-face" aria-hidden="true">{emoji}</span>
      <span className="voice-tile-name">{label(id)}</span>
    </button>
  );

  return (
    <div className="voice-changer">
      <div className="voice-changer-top">
        <button type="button" className={`voice-hear${hearing ? " on" : ""}`} aria-pressed={hearing} onClick={onHear}>
          <Ear size={14} />
          {hearing ? t("voiceChanger.stopHearing") : t("voiceChanger.hear")}
        </button>
        <small>
          {hearing
            ? `${t("voiceChanger.hearing")}${inCall ? ` ${t("voiceChanger.hearingInCall")}` : ""}`
            : picked === "none" ? t("voiceChanger.pick") : t("voiceChanger.everyone")}
        </small>
      </div>

      <div className="voice-groups" role="group" aria-label={t("voiceChanger.kinds")}>
        {(["all", ...VOICE_GROUPS] as const).map((id) => (
          <button key={id} type="button" className={group === id ? "on" : ""} aria-pressed={group === id} onClick={() => setGroup(id)}>
            {t(`voiceChanger.group.${id}` as Key)}
          </button>
        ))}
      </div>

      <div className="voice-tiles">
        {tile("none", "🙂")}
        {TILES.filter((one) => group === "all" || one.group === group).map((one) => tile(one.id, one.emoji))}
      </div>

      {picked !== "none" && (
        <div className="voice-knobs">
          <div className="voice-knobs-head">
            <span>
              <strong>{label(picked)}</strong>
              <small>{t(`settings.voice.effects.${picked}.hint` as Key)}</small>
            </span>
            {preset && Object.keys(tweak).length > 0 && (
              <button type="button" onClick={() => setTweak(null)}>
                <RotateCcw size={12} /> {t("voiceChanger.reset")}
              </button>
            )}
          </div>
          {preset && tweaksFor(preset).map((key) => {
            const value = tweak[key] ?? tweakDefaults(preset)[key];
            return (
              <label key={key} className="voice-knob">
                <span>
                  {t(`voiceChanger.knob.${key}` as Key)}
                  <b>{key === "pitch" || key === "body" ? `${value > 0 ? "+" : ""}${value}` : `${value}%`}</b>
                </span>
                <input
                  type="range"
                  {...TWEAK_RANGE[key]}
                  value={value}
                  onChange={(event) => setTweak({ ...tweak, [key]: Number(event.target.value) })}
                />
                <small aria-hidden="true">
                  <span>{t(`voiceChanger.knob.${key}.low` as Key)}</span>
                  <span>{t(`voiceChanger.knob.${key}.high` as Key)}</span>
                </small>
              </label>
            );
          })}
          {picked === "character" && <CharacterVoicePanel settings={settings} onChange={onChange} micId={micId} />}
        </div>
      )}
    </div>
  );
}

/**
 * The voice changer over a call: opened from the voice bar or the stage's
 * menu, so a voice can be swapped without leaving the room for Settings.
 */
export function VoiceChangerPopover({ onClose, onMicTestHold, className = "" }: {
  onClose: () => void;
  onMicTestHold?: (active: boolean) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const boxRef = useRef<HTMLDivElement>(null);
  const [settings, setSettings] = useState<MicSettings>(() => readMicSettings());
  const { hearing, error, toggle, update, audioRef } = useHearYourself({
    inCall: true,
    hold: onMicTestHold,
    micError: t("settings.voice.micOpenError"),
  });
  useDismiss(true, onClose);
  // A press outside closes it too, except on the button that opened it, which
  // would then only open it again.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onPress = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target || boxRef.current?.contains(target) || target.closest(".voice-changer-toggle")) return;
      closeRef.current();
    };
    document.addEventListener("pointerdown", onPress);
    return () => document.removeEventListener("pointerdown", onPress);
  }, []);

  const change = (next: Partial<MicSettings>) => {
    // The running call picks this up; the check has a chain of its own.
    setSettings(requestMicSettings(next));
    update(next);
  };

  return (
    <div ref={boxRef} className={`voice-changer-popover ${className}`} role="dialog" aria-label={t("voiceChanger.title")}>
      <div className="voice-changer-title">
        <strong>{t("voiceChanger.title")}</strong>
        <button type="button" onClick={onClose} aria-label={t("voiceChanger.close")} title={t("voiceChanger.close")}><X size={15} /></button>
      </div>
      <VoiceChanger settings={settings} onChange={change} micId="" hearing={hearing} onHear={() => void toggle()} inCall />
      {error && <small className="mic-record-error">{error}</small>}
      <audio ref={audioRef} hidden />
    </div>
  );
}
