"use client";

import { useState } from "react";
import { useI18n } from "../../lib/i18n-context";
import { HAPTICS_KEY, hapticSwitch, macShell } from "../../lib/mac-shell";

/** Rows only the Mac desktop app shows, under Accessibility. */
export function MacTouchSettings() {
  const { t } = useI18n();
  const [haptics, setHaptics] = useState(() => typeof localStorage === "undefined" || localStorage.getItem(HAPTICS_KEY) !== "off");
  const [accent, setAccent] = useState(() => typeof localStorage !== "undefined" && localStorage.getItem("huddle-mac-accent") === "on");
  if (!macShell()) return null;
  const rows = [
    {
      title: t("accessibilitySettings.haptics"),
      desc: t("accessibilitySettings.hapticsDesc"),
      on: haptics,
      set: (on: boolean) => {
        localStorage.setItem(HAPTICS_KEY, on ? "on" : "off");
        setHaptics(on);
        hapticSwitch();
      },
    },
    {
      title: t("accessibilitySettings.systemAccent"),
      desc: t("accessibilitySettings.systemAccentDesc"),
      on: accent,
      set: (on: boolean) => {
        localStorage.setItem("huddle-mac-accent", on ? "on" : "off");
        setAccent(on);
        window.dispatchEvent(new Event("huddle-mac-accent"));
      },
    },
  ];
  return (
    <>
      {rows.map((row) => (
        <div key={row.title} className="flex items-center justify-between py-3 border-t border-white/10">
          <div>
            <div className="text-sm font-semibold text-white">{row.title}</div>
            <div className="text-xs text-gray-400">{row.desc}</div>
          </div>
          <label className="toggle-switch">
            <input type="checkbox" aria-label={row.title} checked={row.on} onChange={(e) => row.set(e.target.checked)} />
            <span className="toggle-slider" />
          </label>
        </div>
      ))}
    </>
  );
}
