"use client";

import React from "react";
import { useI18n } from "../lib/i18n-context";
import { Radio, Server, ShieldAlert, Users } from "lucide-react";
import {
  audienceEstimateForTier,
  effectiveMaxBitrateBps,
  LARGE_AUDIENCE_THRESHOLD,
  pickRegionForAudience,
  type AudienceTier,
  type PublicVoiceRegion,
} from "@/lib/voice-regions";

export interface AudienceLaunchPickerProps {
  value: AudienceTier;
  onChange: (tier: AudienceTier) => void;
  regions?: PublicVoiceRegion[];
  selectedRegionId?: string | null;
  onRegionSelect?: (regionId: string) => void;
  liveCount?: number;
}

const TIER_OPTIONS: ReadonlyArray<{
  tier: AudienceTier;
  range: string;
  label: "wp.audSmall" | "wp.audMedium" | "wp.audLarge";
}> = [
  { tier: "small", range: "≤15", label: "wp.audSmall" },
  { tier: "medium", range: "15–50", label: "wp.audMedium" },
  { tier: "large", range: "50–150+", label: "wp.audLarge" },
];

function formatMbps(bps: number): string {
  const mbps = bps / 1_000_000;
  return Number.isInteger(mbps) ? String(mbps) : mbps.toFixed(1);
}

/**
 * Compact audience-size selector for starting a stream or watch party.
 * Automatically surfaces the 4–5 Mbps bitrate cap and preferred high-capacity
 * (`home`) LiveKit server for 50+ audiences.
 */
export function AudienceLaunchPicker({
  value,
  onChange,
  regions = [],
  selectedRegionId,
  onRegionSelect,
  liveCount = 0,
}: AudienceLaunchPickerProps) {
  const { t } = useI18n();
  const lockedLarge = liveCount >= LARGE_AUDIENCE_THRESHOLD;
  const effectiveTier: AudienceTier = lockedLarge ? "large" : value;
  const expectedCount = Math.max(audienceEstimateForTier(effectiveTier), liveCount);
  const recommended = pickRegionForAudience(regions, selectedRegionId, expectedCount);
  const maxBitrateBps = effectiveMaxBitrateBps(audienceEstimateForTier(effectiveTier), liveCount);
  const maxMbps = formatMbps(maxBitrateBps);

  const handleSelect = (tier: AudienceTier) => {
    if (lockedLarge && tier !== "large") return;
    onChange(tier);
    if (onRegionSelect && regions.length > 0) {
      const target = pickRegionForAudience(
        regions,
        selectedRegionId,
        Math.max(audienceEstimateForTier(tier), liveCount),
      );
      if (target) onRegionSelect(target.id);
    }
  };

  return (
    <div
      className="flex flex-col gap-2 rounded-xl border border-white/10 bg-black/30 p-2.5 text-xs text-zinc-200"
      data-testid="audience-launch-picker"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
          <Users size={13} className="text-zinc-400" />
          {t("wp.audience")}
        </span>
        {lockedLarge && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-400/30">
            <ShieldAlert size={11} />
            {t("wp.audCap")}
          </span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={t("wp.audience")}>
        {TIER_OPTIONS.map((opt) => {
          const active = effectiveTier === opt.tier;
          const disabled = lockedLarge && opt.tier !== "large";
          return (
            <button
              key={opt.tier}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => handleSelect(opt.tier)}
              className={[
                "flex flex-col items-center justify-center rounded-lg px-2 py-1.5 text-center transition",
                active
                  ? opt.tier === "large"
                    ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50"
                    : "bg-indigo-500/25 text-indigo-100 ring-1 ring-indigo-400/50"
                  : "bg-white/5 text-zinc-300 hover:bg-white/10",
                disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer",
              ].join(" ")}
            >
              <span className="text-xs font-semibold leading-tight">{opt.range}</span>
              <span className="text-[10px] text-zinc-400 leading-tight">{t(opt.label)}</span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-zinc-300">
        <span className="inline-flex items-center gap-1.5 truncate">
          <Radio size={12} className={effectiveTier === "large" ? "text-amber-400" : "text-emerald-400"} />
          <span>Max {maxMbps} Mbps</span>
          <span className="text-zinc-500">·</span>
          <Server size={12} className="text-zinc-400" />
          <span className="truncate">{t("wp.audServer", { name: recommended ? recommended.name : t("wp.audServerDefault") })}</span>
        </span>
        {recommended?.highCapacity && (
          <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
            50+
          </span>
        )}
      </div>
    </div>
  );
}
