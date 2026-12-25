"use client";

/**
 * Voice effects: a Web Audio graph spliced between the mic worklet and the
 * destination whose track goes on the wire (see `mic-chain.ts`).
 *
 * The voices themselves are data (`voice-presets.ts`). Each one is the voice
 * changer's engine (`public/voice-fx-worklet.js`: pitch, throat size, growls,
 * second voices), then ordinary nodes for tone, grit and room, then a leveller
 * that keeps it as loud as your own voice. Two do not fit that shape and are
 * built by hand: the singing voice (autotune) and the D&D character voice.
 *
 * Swapping effects rewires these nodes but keeps the destination, so the
 * outgoing track never changes and peers do not renegotiate mid-call.
 *
 * The noise gate runs before this, in the worklet, so a reverb tail is the
 * only thing an effect can add while you are silent.
 */

import {
  engineFor, presetFor, roomLevel, VOICE_PRESETS,
  type EngineVoice, type PresetId, type Stage, type VoicePreset, type VoiceTweak,
} from "./voice-presets";
import { wireAiVoice } from "./ai-voice/client";
import { AI_VOICES, type AiVoiceId } from "./ai-voice/voices";

export type VoiceEffect = "none" | "singer" | "character" | PresetId;

export const VOICE_EFFECT_IDS: VoiceEffect[] = ["none", ...VOICE_PRESETS.map((preset) => preset.id), "singer", "character"];

export type CharacterRace =
  | "human" | "dwarf" | "elf" | "halfling" | "gnome" | "half-orc" | "tiefling" | "dragonborn" | "goliath" | "elder" | "ghost";

export const CHARACTER_RACES: CharacterRace[] = ["human", "dwarf", "elf", "halfling", "gnome", "half-orc", "tiefling", "dragonborn", "goliath", "elder", "ghost"];

/** A character's voice: how far to move the pitch and how to shape the tone and the room. */
export interface CharacterVoice {
  race: CharacterRace;
  /** Semitones, + higher. */
  pitch: number;
  /** Throat size, upside down: above 1 smaller than your own, below 1 bigger. */
  size: number;
  /** dB: chest (low shelf at 220 Hz), presence (2.8 kHz), air (high shelf at 6 kHz). */
  low: number;
  presence: number;
  high: number;
  /** Hz: everything below is cut. */
  lowCut: number;
  /** Saturation (1 = none). */
  drive: number;
  /** A tremble in the voice, 0..0.15. */
  wobble: number;
  room: { seconds: number; decay: number; darkness: number; wet: number } | null;
  /** A second voice a few ms behind (a tiefling's, a ghost's). */
  double: { ms: number; level: number } | null;
  /** What the measuring found: the voice's middle pitch and its brightness. */
  measured?: { pitchHz: number; brightnessHz: number } | null;
}

type Preset = Omit<CharacterVoice, "race" | "measured"> & { bright: number };

/**
 * Where each race's voice sits, before your own voice is taken into account.
 * `bright` is how bright (spectral centroid, Hz) the result should sound.
 */
const PRESETS: Record<CharacterRace, Preset> = {
  human: { size: 1, pitch: 0, low: 0, presence: 1.5, high: 0, lowCut: 80, drive: 1, wobble: 0, room: null, double: null, bright: 1700 },
  dwarf: { size: 0.92, pitch: -2.5, low: 5, presence: 1, high: -3, lowCut: 60, drive: 1.4, wobble: 0, room: { seconds: 0.9, decay: 3, darkness: 0.55, wet: 0.12 }, double: null, bright: 1300 },
  elf: { size: 1.05, pitch: 1, low: -2, presence: 1, high: 3.5, lowCut: 140, drive: 1, wobble: 0, room: { seconds: 1.6, decay: 2.6, darkness: 0.3, wet: 0.1 }, double: null, bright: 2300 },
  halfling: { size: 1.12, pitch: 2.5, low: -3, presence: 3, high: 1.5, lowCut: 170, drive: 1, wobble: 0, room: null, double: null, bright: 2400 },
  gnome: { size: 1.18, pitch: 3.5, low: -4, presence: 4, high: 2, lowCut: 190, drive: 1, wobble: 0, room: null, double: null, bright: 2600 },
  "half-orc": { size: 0.88, pitch: -3, low: 6, presence: 2.5, high: -2, lowCut: 55, drive: 2, wobble: 0, room: null, double: null, bright: 1400 },
  tiefling: { size: 0.96, pitch: -1, low: 2, presence: 1, high: -2, lowCut: 80, drive: 1.2, wobble: 0, room: { seconds: 1.4, decay: 2.8, darkness: 0.6, wet: 0.14 }, double: { ms: 18, level: 0.35 }, bright: 1500 },
  dragonborn: { size: 0.84, pitch: -3.5, low: 6, presence: 2, high: -2.5, lowCut: 50, drive: 2.4, wobble: 0, room: { seconds: 1.2, decay: 3, darkness: 0.6, wet: 0.1 }, double: null, bright: 1250 },
  goliath: { size: 0.86, pitch: -2, low: 6, presence: 1, high: -1, lowCut: 50, drive: 1.3, wobble: 0, room: { seconds: 2, decay: 2.4, darkness: 0.5, wet: 0.12 }, double: null, bright: 1400 },
  elder: { size: 1, pitch: -0.5, low: -2, presence: 2, high: -1.5, lowCut: 150, drive: 1.2, wobble: 0.07, room: { seconds: 0.8, decay: 3, darkness: 0.45, wet: 0.08 }, double: null, bright: 1600 },
  ghost: { size: 1.02, pitch: -1, low: -3, presence: 0, high: 2, lowCut: 200, drive: 1, wobble: 0.04, room: { seconds: 3, decay: 2, darkness: 0.35, wet: 0.35 }, double: { ms: 26, level: 0.5 }, bright: 2000 },
};

const clampTo = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/**
 * A character's voice for this person: the race's shape, fitted to how they
 * sound. A deep voice is moved down less to be a dwarf (and more to be a
 * gnome); the result stays within what a throat can do (80-320 Hz). A bright
 * voice gets more of its top taken off to sound dark, a dull one less.
 */
export function designCharacterVoice(race: CharacterRace, measured?: { pitchHz: number; brightnessHz: number } | null): CharacterVoice {
  const preset = PRESETS[race] ?? PRESETS.human;
  const { bright, ...shape } = preset;
  let pitch = shape.pitch;
  let high = shape.high;
  if (measured && measured.pitchHz > 0) {
    const target = clampTo(measured.pitchHz * Math.pow(2, pitch / 12), 80, 320);
    pitch = 12 * Math.log2(target / measured.pitchHz);
  }
  if (measured && measured.brightnessHz > 0) {
    high = clampTo(shape.high + ((bright - measured.brightnessHz) / bright) * 8, -9, 7);
  }
  return { race, ...shape, pitch: Math.round(pitch * 10) / 10, high: Math.round(high * 10) / 10, measured: measured ?? null };
}

/**
 * Listens to you for a few seconds and finds the middle of your voice's pitch
 * (autocorrelation, 70-400 Hz) and how bright it is (spectral centroid). It all
 * happens here in the browser; nothing is recorded or sent anywhere.
 */
export async function measureVoice(deviceId: string | undefined, seconds: number, onProgress?: (share: number) => void): Promise<{ pitchHz: number; brightnessHz: number; voiced: number }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: true, autoGainControl: false },
  });
  const context = new AudioContext();
  try {
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const time = new Float32Array(analyser.fftSize);
    const freq = new Float32Array(analyser.frequencyBinCount);
    const pitches: number[] = [];
    const centroids: number[] = [];
    const rate = context.sampleRate;
    const started = performance.now();
    let frames = 0;
    while (performance.now() - started < seconds * 1000) {
      await new Promise((resolve) => setTimeout(resolve, 40));
      frames++;
      onProgress?.(Math.min(1, (performance.now() - started) / (seconds * 1000)));
      analyser.getFloatTimeDomainData(time);
      let energy = 0;
      for (const v of time) energy += v * v;
      if (Math.sqrt(energy / time.length) < 0.012) continue;
      // Pitch: the lag with the strongest normalised autocorrelation in 70-400 Hz.
      const minLag = Math.floor(rate / 400);
      const maxLag = Math.floor(rate / 70);
      let bestLag = 0;
      let best = 0;
      for (let lag = minLag; lag <= maxLag; lag++) {
        let sum = 0;
        let a = 0;
        let b = 0;
        for (let i = 0; i + lag < time.length; i++) {
          sum += time[i] * time[i + lag];
          a += time[i] * time[i];
          b += time[i + lag] * time[i + lag];
        }
        const r = sum / Math.sqrt(a * b || 1);
        if (r > best) {
          best = r;
          bestLag = lag;
        }
      }
      if (best > 0.6 && bestLag) pitches.push(rate / bestLag);
      // Brightness: where the energy sits, 100 Hz - 8 kHz.
      analyser.getFloatFrequencyData(freq);
      let weighted = 0;
      let total = 0;
      for (let k = 0; k < freq.length; k++) {
        const hz = (k * rate) / analyser.fftSize;
        if (hz < 100 || hz > 8000) continue;
        const magnitude = Math.pow(10, freq[k] / 20);
        weighted += magnitude * hz;
        total += magnitude;
      }
      if (total > 0) centroids.push(weighted / total);
    }
    const median = (values: number[]) => {
      if (!values.length) return 0;
      const sorted = [...values].sort((x, y) => x - y);
      return sorted[Math.floor(sorted.length / 2)];
    };
    return { pitchHz: Math.round(median(pitches)), brightnessHz: Math.round(median(centroids)), voiced: frames ? pitches.length / frames : 0 };
  } finally {
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
  }
}

export interface VoiceEffectGraph {
  input: AudioNode;
  output: AudioNode;
  /** The singing voice's key: the notes it pulls you onto (see camelotScale), null for any note. */
  setKey?(scale: number[] | null, offset: number): void;
  /** Anything else for the tuner: its style, the song, its melody and clock (see public/tune-worklet.js). */
  tune?(message: Record<string, unknown>): void;
  /** Moves the voice's sliders without a break in the sound. False: it has to be built again. */
  adjust?(tweak: VoiceTweak): boolean;
  dispose(): void;
}

/**
 * A key in Camelot notation ("8A", "11B") as the notes in it: pitch classes,
 * C = 0. A minor key and its relative major (8A, 8B) share their notes, so the
 * number is all that matters. Null for anything else.
 */
export function camelotScale(key?: string | null): number[] | null {
  const match = /^(\d{1,2})\s*([AB])$/i.exec((key || "").trim());
  const number = match ? Number(match[1]) : 0;
  if (number < 1 || number > 12) return null;
  // 8B is C major and each step round the wheel is a fifth (seven semitones).
  const tonic = ((((number - 8) * 7) % 12) + 12) % 12;
  return [0, 2, 4, 5, 7, 9, 11].map((step) => (tonic + step) % 12);
}

/** A decaying noise burst: a cheap, convincing room for a ConvolverNode. */
function impulse(context: BaseAudioContext, seconds: number, decay: number, darkness: number): AudioBuffer {
  const length = Math.floor(context.sampleRate * seconds);
  // The voice leaves as mono, so the room is too.
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    // One-pole low-pass: higher darkness rolls the room's top end off.
    last = last * darkness + white * (1 - darkness);
    data[i] = last * Math.pow(1 - i / length, decay);
  }
  return buffer;
}

/**
 * A room for a creature to stand in: a moment before it answers, a few first
 * reflections off the walls, then a tail that falls away evenly and gets
 * duller as it goes, the way stone and air take the top off first.
 */
function roomImpulse(context: BaseAudioContext, room: { seconds: number; dark: number; before?: number }): AudioBuffer {
  const rate = context.sampleRate;
  const before = Math.floor(((room.before ?? 0) / 1000) * rate);
  const tail = Math.floor(room.seconds * rate);
  const buffer = context.createBuffer(1, before + tail, rate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < tail; i++) {
    const t = i / tail;
    const dull = Math.min(0.97, room.dark + (0.97 - room.dark) * Math.sqrt(t) * 0.8);
    last = last * dull + (Math.random() * 2 - 1) * Math.sqrt(1 - dull * dull);
    // Fades in over the first 12 ms or so, then 60 dB down by the end.
    data[before + i] = last * Math.exp(-6.9 * t) * Math.min(1, i / (0.012 * rate));
  }
  let at = before + 0.004 * rate;
  for (let i = 0; i < 7; i++) {
    at += (0.003 + 0.007 * Math.random()) * rate * (1 + room.seconds * 0.25);
    const index = Math.floor(at);
    if (index < data.length) data[index] += (i % 2 ? -1 : 1) * 2.2 * Math.pow(0.8, i);
  }
  return buffer;
}

/** Gentle tape/valve-style saturation. */
function saturationCurve(amount: number): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

type Track = <T extends AudioNode>(node: T) => T;

/** The engine, or null where its worklet could not load (the rest of the voice still helps). */
function engineNode(context: BaseAudioContext, track: Track, voice: EngineVoice | null, voiceHz: number, onVoice?: (hz: number) => void): AudioWorkletNode | null {
  if (!voice) return null;
  try {
    const node = track(new AudioWorkletNode(context, "voice-fx", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: "explicit",
      processorOptions: { voice, voiceHz },
    }));
    if (onVoice) node.port.onmessage = (event) => {
      if (event.data?.type === "voice" && Number(event.data.hz) > 0) onVoice(Number(event.data.hz));
    };
    return node;
  } catch {
    return null;
  }
}

/**
 * An AI voice beside the effect that stands in for it. The stand-in is heard
 * until the voice speaks, and again if it ever stops; null where the voice's
 * worklet is missing.
 */
function realVoice(context: BaseAudioContext, track: Track, voice: AiVoiceId, input: AudioNode, standIn: AudioNode, options: { hz: number; ownHz: number; onOwn?: (hz: number) => void }) {
  try {
    const node = track(new AudioWorkletNode(context, "ai-voice", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: "explicit",
    }));
    const old = track(context.createGain());
    const real = track(context.createGain());
    const output = track(context.createGain());
    real.gain.value = 0;
    input.connect(node).connect(real).connect(output);
    standIn.connect(old).connect(output);
    node.port.onmessage = (event) => {
      if (typeof event.data?.playing !== "boolean") return;
      real.gain.setTargetAtTime(event.data.playing ? 1 : 0, context.currentTime, 0.03);
      old.gain.setTargetAtTime(event.data.playing ? 0 : 1, context.currentTime, 0.03);
    };
    const wire = wireAiVoice(voice, { ...options, connect: (port) => node.port.postMessage({ port }, [port]) });
    return {
      output,
      tune: (hz: number) => wire.tune(hz),
      close() {
        wire.close();
        node.port.postMessage({ stop: true });
      },
    };
  } catch {
    return null;
  }
}

/** Joins `head` to `output` at the loudness of `plain`; straight through where the worklet is missing. */
function levelled(context: BaseAudioContext, track: Track, plain: AudioNode, head: AudioNode, output: AudioNode) {
  try {
    const leveller = track(new AudioWorkletNode(context, "voice-level", {
      numberOfInputs: 2,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: "explicit",
    }));
    plain.connect(leveller, 0, 0);
    head.connect(leveller, 0, 1);
    leveller.connect(output);
  } catch {
    head.connect(output);
  }
}

const DRIVE_REACH = 4;

/** Leaves quiet speech as it is and rounds the peaks off, sooner the bigger `push` is. */
function driveCurve(push: number): Float32Array<ArrayBuffer> {
  const samples = 8193;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    const x = ((i / (samples - 1)) * 2 - 1) * DRIVE_REACH;
    curve[i] = push < 0.01 ? x : Math.tanh(x * push) / push;
  }
  return curve;
}

/** Steps and holds, like an old games console's speech. */
function crushCurve(bits: number): Float32Array<ArrayBuffer> {
  const samples = 4096;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const steps = Math.pow(2, bits - 1);
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.round(x * steps) / steps;
  }
  return curve;
}

/** A voice from `voice-presets.ts`, as nodes. */
function buildPreset(
  context: BaseAudioContext,
  preset: VoicePreset,
  first: VoiceTweak,
  track: Track,
  sources: AudioScheduledSourceNode[],
  input: AudioNode,
  output: AudioNode,
  voiceHz: number,
  onVoice?: (hz: number) => void,
  closers: Array<() => void> = [],
): (tweak: VoiceTweak) => boolean {
  // Everything a slider moves, called again with the new values.
  const knobs: Array<(tweak: VoiceTweak) => void> = [];
  const glide = (param: AudioParam, value: number) => param.setTargetAtTime(value, context.currentTime, 0.03);
  const strength = (tweak: VoiceTweak) => (tweak.strength ?? 100) / 100;

  const gain = (value: number) => {
    const node = track(context.createGain());
    node.gain.value = value;
    return node;
  };
  const filter = (type: BiquadFilterType, hz: number, q = 0.7, db = 0) => {
    const node = track(context.createBiquadFilter());
    node.type = type;
    node.frequency.value = hz;
    node.Q.value = q;
    node.gain.value = db;
    return node;
  };
  const wave = (hz: number, type: OscillatorType = "sine") => {
    const node = track(context.createOscillator());
    node.type = type;
    node.frequency.value = hz;
    node.start();
    sources.push(node);
    return node;
  };
  const noise = (seconds: number) => {
    const buffer = context.createBuffer(1, Math.floor(context.sampleRate * seconds), context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const node = track(context.createBufferSource());
    node.buffer = buffer;
    node.loop = true;
    node.start();
    sources.push(node);
    return node;
  };
  /** `head` and something made from it, side by side; the slider moves how much of the second. */
  const beside = (head: AudioNode, wet: AudioNode, mix: number): AudioNode => {
    const sum = gain(1);
    const level = gain(mix * strength(first));
    head.connect(sum);
    wet.connect(level).connect(sum);
    knobs.push((tweak) => glide(level.gain, mix * strength(tweak)));
    return sum;
  };

  const add = (head: AudioNode, stage: Stage): AudioNode => {
    switch (stage.do) {
      case "cut": {
        let last = head;
        if (stage.low) last = last.connect(filter("highpass", stage.low));
        if (stage.high) last = last.connect(filter("lowpass", stage.high));
        return last;
      }
      case "eq":
        return head.connect(filter(stage.type, stage.hz, stage.q ?? 1, stage.db));
      case "squeeze": {
        const node = track(context.createDynamicsCompressor());
        node.threshold.value = stage.threshold;
        node.ratio.value = stage.ratio;
        node.knee.value = 10;
        node.attack.value = 0.005;
        node.release.value = 0.16;
        return head.connect(node);
      }
      case "drive": {
        // The curve covers four times full scale, so a loud voice bends over
        // instead of hitting the end of the table.
        const fit = gain(1 / DRIVE_REACH);
        const node = track(context.createWaveShaper());
        const amount = (tweak: VoiceTweak) => preset.id === "custom"
          ? ((tweak.drive ?? 0) / 100) * 7
          : (stage.amount - 1) * strength(tweak);
        node.oversample = "4x";
        const shape = (tweak: VoiceTweak) => {
          node.curve = driveCurve(amount(tweak) * 4.8);
        };
        shape(first);
        knobs.push(shape);
        return head.connect(fit).connect(node);
      }
      case "crush": {
        const push = gain(2.2);
        const node = track(context.createWaveShaper());
        node.curve = crushCurve(stage.bits);
        const back = gain(1 / 2.2);
        return head.connect(push).connect(node).connect(back);
      }
      case "ring": {
        const mix = (tweak: VoiceTweak) => Math.min(1, stage.mix * strength(tweak));
        const dry = gain(1 - mix(first));
        const wet = gain(0);
        const depth = gain(mix(first) * 1.4);
        const sum = gain(1);
        wave(stage.hz).connect(depth).connect(wet.gain);
        head.connect(dry).connect(sum);
        head.connect(wet).connect(sum);
        knobs.push((tweak) => {
          glide(dry.gain, 1 - mix(tweak));
          glide(depth.gain, mix(tweak) * 1.4);
        });
        return sum;
      }
      case "throb": {
        const node = gain(1 - stage.depth * 0.5);
        const depth = gain(0);
        const set = (tweak: VoiceTweak) => Math.min(0.5, stage.depth * strength(tweak) * 0.5);
        depth.gain.value = set(first);
        if (stage.rough) {
          // Never the same twice: noise, slowed down until it gurgles.
          const swell = filter("lowpass", stage.hz, 0.7);
          const louder = gain(18);
          noise(3).connect(swell).connect(louder).connect(depth);
        } else {
          wave(stage.hz).connect(depth);
        }
        depth.connect(node.gain);
        knobs.push((tweak) => glide(depth.gain, set(tweak)));
        return head.connect(node);
      }
      case "comb": {
        const node = track(context.createDelay(0.05));
        node.delayTime.value = stage.ms / 1000;
        const again = gain(stage.feedback);
        head.connect(node);
        node.connect(again).connect(node);
        return beside(head, node, stage.mix);
      }
      case "chorus": {
        const node = track(context.createDelay(0.1));
        node.delayTime.value = stage.ms / 1000;
        const depth = gain(stage.depth / 1000);
        wave(stage.hz).connect(depth).connect(node.delayTime);
        head.connect(node);
        return beside(head, node, stage.mix);
      }
      case "murk": {
        const one = filter("lowpass", stage.hz, 1.6);
        const two = filter("lowpass", stage.hz * 1.6, 0.8);
        const swing = gain(stage.swing * strength(first));
        wave(stage.rate).connect(swing);
        swing.connect(one.frequency);
        knobs.push((tweak) => glide(swing.gain, Math.min(stage.hz * 0.8, stage.swing * strength(tweak))));
        return head.connect(one).connect(two);
      }
      case "echo": {
        const node = track(context.createDelay(1));
        node.delayTime.value = stage.ms / 1000;
        const dull = filter("lowpass", stage.dark ?? 3000);
        const again = gain(stage.feedback);
        head.connect(node);
        node.connect(dull);
        dull.connect(again).connect(node);
        return beside(head, dull, stage.mix);
      }
      case "hiss": {
        // Static that rides on the voice, so a silent room stays silent.
        const rise = track(context.createWaveShaper());
        rise.curve = new Float32Array([1, 0, 1]);
        const follow = filter("lowpass", 9);
        const level = gain(0);
        const sum = gain(1);
        head.connect(rise).connect(follow).connect(level.gain);
        const amount = gain(stage.level * 6 * strength(first));
        noise(2).connect(level).connect(amount).connect(sum);
        head.connect(sum);
        knobs.push((tweak) => glide(amount.gain, stage.level * 6 * strength(tweak)));
        return sum;
      }
    }
  };

  const engine = engineNode(context, track, engineFor(preset, first), voiceHz, onVoice);
  let head: AudioNode = engine ? input.connect(engine) : input;
  if (preset.real) {
    const { voice } = preset.real;
    const hz = (tweak: VoiceTweak) => AI_VOICES[voice].hz * Math.pow(2, (tweak.pitch ?? 0) / 12);
    const real = realVoice(context, track, voice, input, head, { hz: hz(first), ownHz: voiceHz, onOwn: onVoice });
    if (real) {
      head = real.output;
      closers.push(real.close);
      knobs.push((tweak) => real.tune(hz(tweak)));
    }
  }
  for (const stage of preset.chain ?? []) head = add(head, stage);

  const sum = gain(1);
  head.connect(sum);
  const room = track(context.createConvolver());
  room.buffer = roomImpulse(context, preset.room ?? { seconds: 1.4, dark: 0.5, before: 12 });
  const wet = gain(roomLevel(preset, first) * ROOM_GAIN);
  knobs.push((tweak) => glide(wet.gain, roomLevel(preset, tweak) * ROOM_GAIN));
  head.connect(room).connect(wet).connect(sum);
  levelled(context, track, input, sum, output);

  return (tweak) => {
    const voice = engineFor(preset, tweak);
    // A voice that needed no engine needs one now, or the other way round.
    if (Boolean(voice) !== Boolean(engineFor(preset, first))) return false;
    if (voice) engine?.port.postMessage({ voice });
    for (const knob of knobs) knob(tweak);
    return true;
  };
}

/** The convolver's own scaling leaves speech well under the dry voice; this brings the two level at 1. */
const ROOM_GAIN = 1.2;

export interface VoiceEffectOptions {
  character?: CharacterVoice | null;
  tweak?: VoiceTweak;
  /** The middle of your voice in Hz, when an earlier call learnt it. */
  voiceHz?: number;
  onVoice?: (hz: number) => void;
}

export function buildVoiceEffect(context: BaseAudioContext, effect: VoiceEffect, options: VoiceEffectOptions = {}): VoiceEffectGraph {
  const input = context.createGain();
  const output = context.createGain();
  const nodes: AudioNode[] = [input, output];
  const sources: AudioScheduledSourceNode[] = [];
  const closers: Array<() => void> = [];
  let setKey: VoiceEffectGraph["setKey"];
  let tune: VoiceEffectGraph["tune"];
  let adjust: VoiceEffectGraph["adjust"];
  const preset = presetFor(effect);
  const track = <T extends AudioNode>(node: T): T => {
    nodes.push(node);
    return node;
  };

  if (effect === "singer") {
    // The autotune first (public/tune-worklet.js, loaded with the
    // mic worklet). Where it could not load, the polish alone still helps.
    let head: AudioNode = input;
    try {
      const tuner = track(new AudioWorkletNode(context, "pitch-tune", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: "explicit",
      }));
      input.connect(tuner);
      head = tuner;
      setKey = (scale, offset) => tuner.port.postMessage({ scale, offset });
      tune = (message) => tuner.port.postMessage(message);
    } catch {
      // No tuner, then.
    }

    // The polish a vocal gets before it sits on a track: the rumble out, a
    // little less boxiness, steady dynamics, presence and air.
    const rumble = track(context.createBiquadFilter());
    rumble.type = "highpass";
    rumble.frequency.value = 90;
    rumble.Q.value = 0.7;
    const box = track(context.createBiquadFilter());
    box.type = "peaking";
    box.frequency.value = 300;
    box.Q.value = 1;
    box.gain.value = -2;
    const squeeze = track(context.createDynamicsCompressor());
    squeeze.threshold.value = -26;
    squeeze.knee.value = 12;
    squeeze.ratio.value = 3;
    squeeze.attack.value = 0.006;
    squeeze.release.value = 0.2;
    const presence = track(context.createBiquadFilter());
    presence.type = "peaking";
    presence.frequency.value = 3200;
    presence.Q.value = 0.9;
    presence.gain.value = 3;
    const air = track(context.createBiquadFilter());
    air.type = "highshelf";
    air.frequency.value = 10000;
    air.gain.value = 2.5;
    head.connect(rumble).connect(box).connect(squeeze).connect(presence).connect(air);

    // A small, quiet room: enough to sound finished, too short to hear as an
    // echo (a long plate here came across as one).
    const room = track(context.createConvolver());
    room.buffer = impulse(context, 0.45, 4, 0.4);
    const wet = track(context.createGain());
    wet.gain.value = 0.07;
    air.connect(room).connect(wet).connect(output);
    air.connect(output);
    // The compressor's squeeze, made back up.
    output.gain.value = 1.25;
  } else if (preset) {
    adjust = buildPreset(context, preset, options.tweak ?? {}, track, sources, input, output, options.voiceHz ?? 0, options.onVoice, closers);
  } else if (effect === "character") {
    const voice = options.character ?? designCharacterVoice("human");
    // Pitch and throat, each moved by what the race asks of this voice.
    const engine = Math.abs(voice.pitch) >= 0.2 || Math.abs(voice.size - 1) >= 0.02
      ? engineNode(context, track, { pitch: voice.pitch, size: voice.size }, 0)
      : null;
    const head: AudioNode = engine ? input.connect(engine) : input;
    const cut = track(context.createBiquadFilter());
    cut.type = "highpass";
    cut.frequency.value = voice.lowCut;
    cut.Q.value = 0.7;
    const chest = track(context.createBiquadFilter());
    chest.type = "lowshelf";
    chest.frequency.value = 220;
    chest.gain.value = voice.low;
    const presence = track(context.createBiquadFilter());
    presence.type = "peaking";
    presence.frequency.value = 2800;
    presence.Q.value = 0.9;
    presence.gain.value = voice.presence;
    const air = track(context.createBiquadFilter());
    air.type = "highshelf";
    air.frequency.value = 6000;
    air.gain.value = voice.high;
    head.connect(cut).connect(chest).connect(presence).connect(air);
    let last: AudioNode = air;
    if (voice.drive > 1.05) {
      const grit = track(context.createWaveShaper());
      grit.curve = saturationCurve(voice.drive);
      grit.oversample = "2x";
      last.connect(grit);
      last = grit;
    }
    if (voice.wobble > 0) {
      // An old voice's tremble: a slow swell in loudness.
      const tremble = track(context.createGain());
      tremble.gain.value = 1 - voice.wobble;
      const lfo = track(context.createOscillator());
      lfo.frequency.value = 5.5;
      const depth = track(context.createGain());
      depth.gain.value = voice.wobble;
      lfo.connect(depth).connect(tremble.gain);
      lfo.start();
      sources.push(lfo);
      last.connect(tremble);
      last = tremble;
    }
    const dry = track(context.createGain());
    dry.gain.value = 0.9;
    const mixed = track(context.createGain());
    last.connect(dry).connect(mixed);
    if (voice.double) {
      const ghost = track(context.createDelay(0.1));
      ghost.delayTime.value = voice.double.ms / 1000;
      const lfo = track(context.createOscillator());
      lfo.frequency.value = 0.3;
      const depth = track(context.createGain());
      depth.gain.value = 0.004;
      lfo.connect(depth).connect(ghost.delayTime);
      lfo.start();
      sources.push(lfo);
      const level = track(context.createGain());
      level.gain.value = voice.double.level;
      last.connect(ghost).connect(level).connect(mixed);
    }
    if (voice.room) {
      const room = track(context.createConvolver());
      room.buffer = impulse(context, voice.room.seconds, voice.room.decay, voice.room.darkness);
      const wet = track(context.createGain());
      wet.gain.value = voice.room.wet;
      last.connect(room).connect(wet).connect(mixed);
    }
    levelled(context, track, input, mixed, output);
  } else {
    input.connect(output);
  }

  return {
    input,
    output,
    setKey,
    tune,
    adjust,
    dispose() {
      for (const close of closers) close();
      for (const source of sources) {
        try {
          source.stop();
        } catch {
          // Already stopped.
        }
      }
      for (const node of nodes) {
        try {
          node.disconnect();
        } catch {
          // Already disconnected.
        }
      }
    },
  };
}
