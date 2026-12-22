/** The Mac desktop app's touches (desktop/src/mac-touches.js), seen from the
 *  page. Everything here does nothing in a browser and in the other shells:
 *  only the Electron app on macOS provides `window.huddle.mac`. */

export interface MacEvent {
  type: string;
  channelId?: string;
  text?: string;
  status?: "online" | "idle" | "dnd" | "invisible";
  command?: "play" | "pause" | "toggle" | "next" | "seek";
  seconds?: number;
  url?: string;
  files?: { name: string; data: Uint8Array }[];
}

export interface MacBridge {
  haptic(pattern: number): void;
  setState(state: unknown): void;
  bounce(): void;
  nowPlaying(info: { title: string; artist: string; duration: number; position: number; paused: boolean } | null): void;
  handoff(url: string): void;
  quickLook(url: string): void;
  share(item: { text?: string; url?: string; file?: string }): void;
  accent(): Promise<string | null>;
  onEvent(callback: (event: MacEvent) => void): () => void;
}

export function macShell(): MacBridge | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { huddle?: { mac?: MacBridge } }).huddle?.mac ?? null;
}

export const HAPTICS_KEY = "huddle-haptics";

export function hapticsOn(): boolean {
  try {
    return localStorage.getItem(HAPTICS_KEY) !== "off";
  } catch {
    return true;
  }
}

function tick(pattern: 0 | 1 | 2): void {
  const mac = macShell();
  if (mac && hapticsOn()) mac.haptic(pattern);
}

/** A message went off. */
export const hapticSent = () => tick(0);
/** Mute, deafen, push to talk: a switch under the finger. */
export const hapticSwitch = () => tick(2);
/** Something snapped into place. */
export const hapticSnap = () => tick(1);

/**
 * Ticks for dragging and sliders, from the document itself so every list and
 * range control has them: one each time a drag reaches a new place that would
 * take it, one on the drop, one when a slider meets an end (or 100% on a volume
 * that goes to 200%). Returns the undo.
 */
export function installHaptics(): () => void {
  if (!macShell()) return () => undefined;
  let over: Element | null = null;
  let slid = "";
  const place = (target: EventTarget | null) =>
    target instanceof Element ? (target.closest("[draggable='true']") ?? target) : null;
  // Whether a drop would be taken is known once the handlers have run.
  const after = (event: Event, then: () => void) =>
    window.setTimeout(() => {
      if (event.defaultPrevented) then();
    }, 0);
  const onStart = () => {
    over = null;
  };
  const onOver = (event: DragEvent) => {
    const at = place(event.target);
    if (!at || at === over) return;
    after(event, () => {
      if (at === over) return;
      over = at;
      tick(1);
    });
  };
  const onDrop = (event: DragEvent) => {
    over = null;
    after(event, () => tick(0));
  };
  const onInput = (event: Event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "range") return;
    const value = Number(input.value);
    const max = Number(input.max || 100);
    const snapped = value <= Number(input.min || 0) || value >= max || ((max === 200 && value === 100) || (max === 2 && value === 1));
    const key = snapped ? `${input.getAttribute("aria-label") ?? ""}:${value}` : "";
    if (snapped && key !== slid) tick(1);
    slid = key;
  };
  window.addEventListener("dragstart", onStart, true);
  window.addEventListener("dragover", onOver, true);
  window.addEventListener("drop", onDrop, true);
  window.addEventListener("input", onInput, true);
  return () => {
    window.removeEventListener("dragstart", onStart, true);
    window.removeEventListener("dragover", onOver, true);
    window.removeEventListener("drop", onDrop, true);
    window.removeEventListener("input", onInput, true);
  };
}
