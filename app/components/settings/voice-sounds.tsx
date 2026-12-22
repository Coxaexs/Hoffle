"use client";

import { useState } from "react";
import { VOICE_SOUNDS, previewVoiceSound, setVoiceSoundOn, voiceSoundOn, type VoiceSoundId } from "../../lib/audio-cues";
import { useI18n } from "../../lib/i18n-context";

/** Settings → Sounds, its own tab: every call sound with a preview and an on/off switch. */
export function VoiceSounds() {
  const { t } = useI18n();
  const [on, setOn] = useState<Record<VoiceSoundId, boolean>>(
    () => Object.fromEntries(VOICE_SOUNDS.map(({ id }) => [id, voiceSoundOn(id)])) as Record<VoiceSoundId, boolean>,
  );

  const toggle = (id: VoiceSoundId) => {
    const next = !on[id];
    setVoiceSoundOn(id, next);
    setOn((current) => ({ ...current, [id]: next }));
  };

  const row = ({ id, label }: (typeof VOICE_SOUNDS)[number]) => (
    <div key={id} className="vs-sound-row">
      <div className="vs-sound-text">
        <strong>{label}</strong>
        <button type="button" className="vs-sound-preview" onClick={() => previewVoiceSound(id)}>
          {t("settings.voiceSounds.preview")}
        </button>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on[id]}
        aria-label={label}
        className={`vs-switch ${on[id] ? "on" : ""}`}
        onClick={() => toggle(id)}
      >
        <span />
      </button>
    </div>
  );

  return (
    <section className="vs-section vs-sounds-page">
      <p className="modal-hint">{t("settings.voiceSounds.lead")}</p>
      <div className="vs-sound-list">{VOICE_SOUNDS.map(row)}</div>
    </section>
  );
}
