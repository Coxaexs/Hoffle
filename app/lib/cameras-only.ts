"use client";

import { useSyncExternalStore } from "react";

/**
 * "Only cameras" in a call: leave out everyone whose camera is off. The switch
 * sits in the header, the stage does the leaving out. Remembered on this device.
 */
const KEY = "huddle-cameras-only";
const listeners = new Set<() => void>();
let on: boolean | null = null;

function read(): boolean {
  if (on === null) {
    try {
      on = window.localStorage.getItem(KEY) === "on";
    } catch {
      on = false;
    }
  }
  return on;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function toggleCamerasOnly() {
  on = !read();
  try {
    window.localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // Private window: it holds until the page closes.
  }
  for (const listener of listeners) listener();
}

export function useCamerasOnly(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
