/**
 * The AI voices' worker. Built on its own by scripts/build-ai-voice-worker.mjs
 * into public/assets/voice-ai/worker.js, so the call never waits for it.
 *
 * In:  { type: "init", assets, models }
 *      { type: "open", id, port, voice: { model, who, hz }, ownHz }
 *      { type: "load", model } | { type: "voice", id, hz } | { type: "close", id }
 * Out: { type: "progress", share } | { type: "ready", model } | { type: "own", id, hz }
 *      { type: "failed", reason: "unsupported" | "download" | "slow" | "error", message, model? }
 *
 * The sound itself never passes the page: `port` goes straight to
 * public/ai-voice-worklet.js.
 */
import * as ort from "onnxruntime-web/webgpu";
import { DECODED, STEP, VoiceStream, WINDOW, type Networks } from "./stream";

/**
 * Bump when a model file changes; older downloads are deleted. Not "hoffle-…":
 * the service worker clears every cache of that name it does not know.
 */
const CACHE = "huddle-ai-voice-v1";
const FEATURES = "feat.fp16.onnx";
const PITCH = "pitch.onnx";
/** For the progress bar until the server says. */
const SIZES: Record<string, number> = { [FEATURES]: 189_079_894, [PITCH]: 135_090 };
const VOICE_SIZE = 65_000_000;

type Open = { type: "open"; id: number; port: MessagePort; voice: { model: string; who: Float32Array; hz: number }; ownHz: number };
type Request = { type: "init"; assets: string; models: string } | Open | { type: "load"; model: string } | { type: "voice"; id: number; hz: number } | { type: "close"; id: number };

const scope = self as unknown as { onmessage: ((event: MessageEvent<Request>) => void) | null; postMessage(message: unknown): void };

class Failure extends Error {
  constructor(readonly reason: string, message: string) {
    super(message);
  }
}

const fail = (error: unknown, model?: string) => scope.postMessage({ type: "failed", reason: error instanceof Failure ? error.reason : "error", model, message: error instanceof Error ? error.message : String(error ?? "") });

let models = "";
const arriving = new Map<string, { got: number; size: number }>();
const files = new Map<string, Promise<ort.InferenceSession>>();
const streams = new Map<number, { stream: VoiceStream; waiting: Float32Array[]; port: MessagePort; model: string }>();

function progress() {
  let got = 0;
  let size = 0;
  for (const one of arriving.values()) {
    got += one.got;
    size += one.size;
  }
  if (size) scope.postMessage({ type: "progress", share: Math.min(1, got / size) });
}

async function download(name: string): Promise<Uint8Array> {
  const url = `${models}/${name}`;
  let cache: Cache | null = null;
  try {
    for (const key of await caches.keys()) if (key.startsWith("huddle-ai-voice-") && key !== CACHE) await caches.delete(key);
    cache = await caches.open(CACHE);
  } catch {
    // No Cache Storage: fetched again next time.
  }
  const kept = await cache?.match(url).catch(() => undefined);
  if (kept) return new Uint8Array(await kept.arrayBuffer());

  const seen = { got: 0, size: SIZES[name] ?? VOICE_SIZE };
  arriving.set(name, seen);
  try {
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`${name}: HTTP ${response.status}`);
    const total = Number(response.headers.get("content-length"));
    if (total > 0 && !response.headers.get("content-encoding")) seen.size = total;
    const parts: Uint8Array[] = [];
    const reader = response.body.getReader();
    let told = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      seen.got += value.length;
      if (seen.got - told > 1_000_000) {
        told = seen.got;
        progress();
      }
    }
    const bytes = new Uint8Array(seen.got);
    let at = 0;
    for (const part of parts) {
      bytes.set(part, at);
      at += part.length;
    }
    try {
      await cache?.put(url, new Response(bytes));
    } catch {
      // Storage full: works for now, downloads again another day.
    }
    return bytes;
  } catch (error) {
    throw new Failure("download", String(error));
  } finally {
    seen.got = seen.size;
    progress();
  }
}

let assets = "";
let runtime: Promise<void> | null = null;
/**
 * The runtime's 26 MB of WebAssembly travels gzipped (7 MB): Hoffle's own
 * server refuses files over 25 MB. Some servers unpack a .gz on the way.
 */
function loadRuntime(): Promise<void> {
  runtime ??= (async () => {
    const response = await fetch(`${assets}/ort/ort-wasm-simd-threaded.asyncify.wasm.gz`);
    if (!response.ok) throw new Error(`runtime: HTTP ${response.status}`);
    let bytes = await response.arrayBuffer();
    const [first, second] = new Uint8Array(bytes, 0, 2);
    if (first === 0x1f && second === 0x8b) bytes = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    ort.env.wasm.wasmBinary = bytes;
  })().catch((error) => {
    runtime = null;
    throw new Failure("download", String(error));
  });
  return runtime;
}

/** The runtime cannot be started twice at once, so models are opened in turn. */
let starting: Promise<unknown> = Promise.resolve();

function model(name: string, provider: "webgpu" | "wasm"): Promise<ort.InferenceSession> {
  const known = files.get(name);
  if (known) return known;
  const opening = Promise.all([download(name), loadRuntime()]).then(([bytes]) => {
    const made = starting.then(() => ort.InferenceSession.create(bytes, { executionProviders: [provider], graphOptimizationLevel: "all", logSeverityLevel: 3 }));
    starting = made.catch(() => undefined);
    return made;
  });
  files.set(name, opening);
  // A dropped download is tried again next time, not remembered.
  opening.catch(() => files.delete(name));
  return opening;
}

let supported: Promise<void> | null = null;
/** The voices need a graphics card that does half precision; on the processor they are far too slow. */
function checkSupport(): Promise<void> {
  supported ??= (async () => {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features: { has(name: string): boolean } } | null> } }).gpu;
    const adapter = await gpu?.requestAdapter().catch(() => null);
    if (!adapter?.features.has("shader-f16")) throw new Failure("unsupported", "no WebGPU with shader-f16");
  })();
  return supported;
}

/** A voice that takes longer to work out than to say only stutters. */
function tooSlow(ms: number) {
  if (ms > STEP * 10 * 0.9) throw new Failure("slow", `${Math.round(ms)} ms for ${STEP * 10} ms of sound`);
}

const f32 = (data: Float32Array, dims: number[]) => new ort.Tensor("float32", data, dims);

async function networks(name: string): Promise<Networks> {
  await checkSupport();
  const [feat, pitch, voice] = await Promise.all([model(FEATURES, "webgpu"), model(PITCH, "wasm"), model(name, "webgpu")]);
  const low = f32(Float32Array.of(60), []);
  const high = f32(Float32Array.of(600), []);
  const read = async (tensor: ort.Tensor) => {
    const data = (await tensor.getData()) as Float32Array;
    tensor.dispose();
    return data;
  };
  return {
    feat: async (audio) => read((await feat.run({ audio: f32(audio, [1, audio.length]) })).feat),
    async pitch(audio) {
      const out = await pitch.run({ audio: f32(audio, [1, audio.length]), fmin: low, fmax: high });
      return { hz: await read(out.pitch), sure: await read(out.confidence) };
    },
    voice: async (x) => read((await voice.run({
      phone: f32(x.phone, [1, WINDOW, 768]),
      pitch: new ort.Tensor("int64", x.pitch, [1, WINDOW]),
      g: f32(x.g, [1, 256, 1]),
      noise: f32(x.noise, [1, 192, WINDOW]),
      har: f32(x.hum, [1, DECODED * 480, 1]),
    })).wav),
  };
}

const ready = new Map<string, Promise<Networks>>();
const usable = new Map<string, Networks>();
const recent: number[] = [];
let working = false;

/** One step at a time, oldest first: there is only one graphics card. */
async function work() {
  if (working) return;
  working = true;
  try {
    for (let busy = true; busy;) {
      busy = false;
      for (const [id, one] of streams) {
        const nets = usable.get(one.model);
        const input = nets && one.waiting.shift();
        if (!nets || !input) continue;
        busy = true;
        // Behind: what is late is dropped, so the delay does not grow.
        while (one.waiting.length > 2) one.waiting.shift();
        const began = performance.now();
        const { audio, quiet } = await one.stream.step(input, nets);
        if (!streams.has(id)) continue;
        one.port.postMessage(audio, [audio.buffer]);
        if (quiet) continue;
        recent.push(performance.now() - began);
        if (recent.length > 24) recent.shift();
        if (recent.length === 24) {
          const middle = [...recent].sort((a, b) => a - b)[12];
          tooSlow(middle);
        }
        if (Math.random() < 0.05 && one.stream.ownHz) scope.postMessage({ type: "own", id, hz: one.stream.ownHz, ms: Math.round(recent[recent.length - 1]) });
      }
    }
  } catch (error) {
    for (const one of streams.values()) one.port.close();
    streams.clear();
    recent.length = 0;
    fail(error);
  } finally {
    working = false;
  }
}

function load(name: string): Promise<Networks> {
  let loading = ready.get(name);
  if (!loading) {
    loading = networks(name).then(async (nets) => {
      // The first runs are slow (the card is still being told what to do), so
      // they are done on noise, before anyone is listening.
      const trial = new VoiceStream({ who: new Float32Array(256), hz: 200 });
      const noise = Float32Array.from({ length: STEP * 480 }, () => (Math.random() - 0.5) * 0.1);
      for (let i = 0; i < 4; i++) await trial.step(noise, nets);
      const began = performance.now();
      for (let i = 0; i < 4; i++) await trial.step(noise, nets);
      tooSlow((performance.now() - began) / 4);
      usable.set(name, nets);
      scope.postMessage({ type: "ready", model: name });
      return nets;
    });
    ready.set(name, loading);
    loading.catch(() => ready.delete(name));
  }
  return loading;
}

async function open(message: Open) {
  const { id, port, voice } = message;
  const one = { stream: new VoiceStream({ who: voice.who, hz: voice.hz }, message.ownHz), waiting: [] as Float32Array[], port, model: voice.model };
  streams.set(id, one);
  port.onmessage = (event: MessageEvent<Float32Array>) => {
    // What was said while the voice was still downloading is not kept.
    if (!usable.has(voice.model)) return;
    one.waiting.push(event.data);
    void work();
  };
  try {
    await load(voice.model);
  } catch (error) {
    streams.delete(id);
    fail(error, voice.model);
  }
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "init") {
    models = message.models;
    ort.env.logLevel = "error";
    ort.env.wasm.numThreads = 1;
    assets = message.assets;
    ort.env.wasm.wasmPaths = { mjs: `${assets}/ort/ort-wasm-simd-threaded.asyncify.js` };
  } else if (message.type === "open") {
    void open(message);
  } else if (message.type === "load") {
    load(message.model).catch((error) => fail(error, message.model));
  } else if (message.type === "voice") {
    const one = streams.get(message.id);
    if (one) one.stream.voice = { ...one.stream.voice, hz: message.hz };
  } else if (message.type === "close") {
    streams.get(message.id)?.port.close();
    streams.delete(message.id);
  }
};
