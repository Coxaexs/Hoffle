"use client";

/**
 * The page's side of the AI voices: one worker for all of them, what state
 * each voice's download is in, and a wire from a call's worklet to the worker.
 *
 * The download is big, so it only starts when someone asks for it. After that
 * the voice loads by itself. Until it plays, and wherever it cannot (no
 * WebGPU, a slow graphics card), the older effect is heard instead.
 */
import { basePath } from "../client";
import { AI_VOICES, MODEL_MB, SHARED_MB, whoIs, type AiVoiceId } from "./voices";

export type AiVoiceState =
  | { phase: "checking" }
  /** Not on this device yet: `mb` to fetch, once. */
  | { phase: "ask"; mb: number }
  | { phase: "loading"; share: number }
  | { phase: "ready" }
  | { phase: "failed"; reason: "unsupported" | "download" | "slow" | "error" };

/** Bump with a new worker or model; see CACHE in the worker. */
const VERSION = 1;
const CACHE = "huddle-ai-voice-v1";
const SHARED = ["feat.fp16.onnx", "pitch.onnx"];

const listeners = new Set<() => void>();
const states = new Map<string, AiVoiceState>();
const CHECKING: AiVoiceState = { phase: "checking" };

interface Wire {
  id: number;
  voice: AiVoiceId;
  hz: number;
  ownHz: number;
  /** Takes the worker's end of the sound; called again for every new worker. */
  connect(port: MessagePort): void;
  onOwn?: (hz: number) => void;
  open: boolean;
}

const wires = new Map<number, Wire>();
let nextId = 1;
let worker: Worker | null = null;

const assets = () => new URL(`${basePath}/assets/voice-ai`, window.location.origin).href;
const modelsUrl = () => `${assets()}/models`;

function setState(model: string, state: AiVoiceState) {
  states.set(model, state);
  for (const listener of listeners) listener();
}

export function subscribeAiVoices(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function aiVoiceState(id: AiVoiceId): AiVoiceState {
  return states.get(AI_VOICES[id].model) ?? CHECKING;
}

/** Asked before the download is offered: nobody should fetch 255 MB for nothing. The worker looks again. */
async function supported(): Promise<boolean> {
  if (typeof Worker === "undefined" || typeof MessageChannel === "undefined" || typeof navigator === "undefined") return false;
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features: { has(name: string): boolean } } | null> } }).gpu;
  const adapter = await gpu?.requestAdapter().catch(() => null);
  return Boolean(adapter?.features.has("shader-f16"));
}

/** Looks whether the voice is on this device already; loads it if it is and somebody uses it. */
export async function checkAiVoice(id: AiVoiceId): Promise<void> {
  const { model } = AI_VOICES[id];
  const known = states.get(model);
  if (known) {
    if (known.phase === "ready" || known.phase === "loading") openWires(model);
    return;
  }
  if (!(await supported())) {
    if (!states.has(model)) setState(model, { phase: "failed", reason: "unsupported" });
    return;
  }
  let mb = SHARED_MB + MODEL_MB;
  try {
    const cache = await caches.open(CACHE);
    const has = async (name: string) => Boolean(await cache.match(`${modelsUrl()}/${name}`));
    if ((await Promise.all(SHARED.map(has))).every(Boolean)) mb -= SHARED_MB;
    if (await has(model)) mb -= MODEL_MB;
  } catch {
    // No Cache Storage: it has to be asked for every time.
  }
  if (states.has(model)) return;
  if (mb > 0) return setState(model, { phase: "ask", mb });
  fetchAiVoice(id);
}

/** Downloads the voice (or tries again) and puts it to work in the running calls. */
export function fetchAiVoice(id: AiVoiceId): void {
  const { model } = AI_VOICES[id];
  const phase = states.get(model)?.phase;
  if (phase === "loading" || phase === "ready") return;
  setState(model, { phase: "loading", share: 0 });
  if (!openWires(model)) getWorker().postMessage({ type: "load", model });
}

function openWires(model: string): boolean {
  let any = false;
  for (const wire of wires.values()) {
    if (wire.open || AI_VOICES[wire.voice].model !== model) continue;
    any = true;
    wire.open = true;
    const { port1, port2 } = new MessageChannel();
    wire.connect(port1);
    getWorker().postMessage(
      { type: "open", id: wire.id, port: port2, voice: { model, who: whoIs(wire.voice), hz: wire.hz }, ownHz: wire.ownHz },
      [port2],
    );
  }
  return any;
}

function getWorker(): Worker {
  if (worker) return worker;
  const made = new Worker(`${assets()}/worker.js?v=${VERSION}`, { type: "module" });
  worker = made;
  made.onmessage = (event: MessageEvent) => {
    const data = event.data;
    if (data.type === "progress") {
      for (const [model, state] of states) if (state.phase === "loading") setState(model, { phase: "loading", share: data.share });
    } else if (data.type === "ready") {
      setState(data.model, { phase: "ready" });
    } else if (data.type === "own") {
      wires.get(data.id)?.onOwn?.(data.hz);
    } else if (data.type === "failed") {
      failed(data.reason, data.message, data.model);
    }
  };
  made.onerror = (event) => {
    event.preventDefault();
    if (worker === made) worker = null;
    made.terminate();
    failed("error", event.message);
  };
  made.postMessage({ type: "init", assets: assets(), models: modelsUrl() });
  return made;
}

function failed(reason: "unsupported" | "download" | "slow" | "error", message: string, only?: string) {
  console.warn(`[huddle] AI voice unavailable (${reason})`, message);
  if (reason === "error" && worker) {
    // Whatever broke may have left the runtime half up: trying again starts a new one.
    worker.terminate();
    worker = null;
    only = undefined;
  }
  for (const wire of wires.values()) if (!only || AI_VOICES[wire.voice].model === only) wire.open = false;
  for (const [model, state] of states) {
    if ((!only || model === only) && (state.phase === "loading" || state.phase === "ready")) setState(model, { phase: "failed", reason });
  }
}

export interface AiVoiceWire {
  /** Hz the middle of the voice should sit at. */
  tune(hz: number): void;
  close(): void;
}

/** Puts a voice between the two ends of a worklet, now or as soon as it is on this device. */
export function wireAiVoice(voice: AiVoiceId, options: Pick<Wire, "hz" | "ownHz" | "connect" | "onOwn">): AiVoiceWire {
  const wire: Wire = { id: nextId++, voice, open: false, ...options };
  wires.set(wire.id, wire);
  void checkAiVoice(voice);
  return {
    tune(hz) {
      wire.hz = hz;
      if (wire.open) worker?.postMessage({ type: "voice", id: wire.id, hz });
    },
    close() {
      wires.delete(wire.id);
      if (wire.open) worker?.postMessage({ type: "close", id: wire.id });
    },
  };
}
