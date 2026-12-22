"use client";

import { useEffect, useState } from "react";
import type { PublicVoiceRegion } from "@/lib/voice-regions";
import { apiFetch } from "./client";

export async function fetchVoiceRegions(): Promise<PublicVoiceRegion[]> {
  return (await apiFetch<{ regions: PublicVoiceRegion[] }>("/api/voice/regions")).regions;
}

/** The last list seen, so a menu opened again shows names at once. */
let last: PublicVoiceRegion[] | null = null;

/** This Hoffle's voice servers, asked for each time `wanted` turns true; null until known. */
export function useVoiceRegions(wanted: boolean): PublicVoiceRegion[] | null {
  const [regions, setRegions] = useState(last);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    fetchVoiceRegions()
      .then((found) => {
        last = found;
        if (live) setRegions(found);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [wanted]);
  return regions;
}
