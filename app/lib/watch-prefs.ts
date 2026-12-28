"use client";

import { useSyncExternalStore } from "react";
import type { WatchControl } from "@/lib/lounge-shared";

/** How this person likes their watch parties. Remembered on this device. */
export interface WatchPrefs {
  /** Who has the controls of a film they start. */
  control: WatchControl;
  /** Keep the film in a small window while they are in another channel. */
  popup: boolean;
}

const KEY = "huddle-watch-prefs";
const DEFAULTS: WatchPrefs = { control: "host", popup: true };
const listeners = new Set<() => void>();
let prefs: WatchPrefs | null = null;

export function watchPrefs(): WatchPrefs {
  if (prefs === null) {
    prefs = DEFAULTS;
    try {
      const saved = JSON.parse(window.localStorage.getItem(KEY) || "{}") as Partial<WatchPrefs>;
      prefs = { control: saved.control === "everyone" ? "everyone" : "host", popup: saved.popup !== false };
    } catch {
      // Private window or a damaged value: the defaults.
    }
  }
  return prefs;
}

export function setWatchPrefs(change: Partial<WatchPrefs>): void {
  prefs = { ...watchPrefs(), ...change };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Private window: it holds until the page closes.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useWatchPrefs(): WatchPrefs {
  return useSyncExternalStore(subscribe, watchPrefs, () => DEFAULTS);
}
