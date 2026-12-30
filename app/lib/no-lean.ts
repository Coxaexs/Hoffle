"use client";

import { useSyncExternalStore } from "react";

/**
 * People whose leaning in you do not want to see. Leaning in changes nothing
 * for you until you answer, so not showing it is all there is to refuse. Kept
 * on this device.
 */
const KEY = "hoffle-no-lean";
const NONE: ReadonlySet<string> = new Set();
let current: ReadonlySet<string> | null = null;
const listeners = new Set<() => void>();

function read(): ReadonlySet<string> {
  if (current) return current;
  if (typeof window === "undefined") return NONE;
  try {
    const list: unknown = JSON.parse(window.localStorage.getItem(KEY) || "[]");
    current = new Set(Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : []);
  } catch {
    current = new Set();
  }
  return current;
}

export function setNoLean(userId: string, refuse: boolean) {
  const next = new Set(read());
  if (refuse) next.add(userId);
  else next.delete(userId);
  current = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // Kept until the app closes.
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function useNoLean(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, read, () => NONE);
}
