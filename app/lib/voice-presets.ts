/**
 * The voice changer's voices, as data: what the engine in
 * `public/voice-fx-worklet.js` is asked for, and what the sound goes through
 * after it. `voice-effects.ts` turns one of these into a running graph.
 *
 * Tuned on recordings of three men and three women, by measuring where the
 * pitch and the formants land, how loud the result is and whether a speech
 * recogniser still understands it. `middle` is the thing that makes them work
 * for everyone: a voice made to sit at 195 Hz is reached from wherever yours
 * is, so a deep voice moves far and a light one hardly at all.
 */

import type { AiVoiceId } from "./ai-voice/voices";

/** What the worklet is asked for. */
export interface EngineVoice {
  /** Hz the middle of the voice is brought to, whoever speaks. 0 or absent: moved by `pitch` alone. */
  target?: number;
  /** Semitones, on top of `target`. */
  pitch?: number;
  /** Throat size, upside down: 1 is a man's, 1.17 a woman's, 1.4 a tiny creature's, 0.8 a giant's. */
  size?: number;
  /** How much of your ups and downs is kept: 0 flat, 1 as spoken, 1.4 theatrical. */
  melody?: number;
  /** Hz: every sound on this one note (a robot). */
  flat?: number;
  /** 0..1: uneven beats, an old or worn throat. */
  rasp?: number;
  /** 0..1: every second beat held back, a growl. */
  growl?: number;
  /** 0..1: air let through with the voice. */
  breath?: number;
  /** 0..1: air instead of the voice. */
  whisper?: number;
  vibratoHz?: number;
  /** Semitones either way. */
  vibrato?: number;
  /** Semitones of slow, aimless sliding. */
  sway?: number;
  /** More voices along with the first: semitones and size relative to it, ms behind. */
  layers?: Array<{ pitch?: number; size?: number; gain: number; delay?: number; flat?: number }>;
}

/** A voice an AI model speaks with (see lib/ai-voice); `engine` stands in until it can. */
export interface RealVoice {
  voice: AiVoiceId;
}

export type Stage =
  | { do: "cut"; low?: number; high?: number }
  | { do: "eq"; type: "lowshelf" | "highshelf" | "peaking"; hz: number; db: number; q?: number }
  | { do: "squeeze"; threshold: number; ratio: number }
  | { do: "drive"; amount: number }
  | { do: "crush"; bits: number }
  | { do: "ring"; hz: number; mix: number }
  | { do: "throb"; hz: number; depth: number; rough?: boolean }
  | { do: "comb"; ms: number; feedback: number; mix: number }
  | { do: "chorus"; ms: number; depth: number; hz: number; mix: number }
  | { do: "murk"; hz: number; swing: number; rate: number }
  | { do: "echo"; ms: number; feedback: number; mix: number; dark?: number }
  | { do: "hiss"; level: number };

export interface Room {
  seconds: number;
  /** 0 bright .. 1 dark. */
  dark: number;
  /** ms before the room answers. */
  before?: number;
  /** 0..1: how much of it, and where the Echo slider starts. */
  wet: number;
}

export type VoiceGroup = "real" | "people" | "creatures" | "machines" | "places" | "studio";

export interface VoicePreset {
  id: string;
  group: VoiceGroup;
  emoji: string;
  /** Spoken by an AI voice, on devices that can. */
  real?: RealVoice;
  /** Absent: your own voice, only treated. */
  engine?: EngineVoice;
  chain?: Stage[];
  room?: Room;
}

export const VOICE_GROUPS: VoiceGroup[] = ["real", "people", "creatures", "machines", "places", "studio"];

const cut = (low?: number, high?: number): Stage => ({ do: "cut", low, high });
const shelf = (type: "lowshelf" | "highshelf", hz: number, db: number): Stage => ({ do: "eq", type, hz, db });
const bell = (hz: number, db: number, q = 1): Stage => ({ do: "eq", type: "peaking", hz, db, q });

/** What stands in for a real voice: the woman and the man below. */
const WOMAN: EngineVoice = { target: 200, size: 1.23, melody: 1.1, breath: 0.06 };
const MAN: EngineVoice = { target: 103, size: 0.93, melody: 0.9 };

export const VOICE_PRESETS = [
  // ---- spoken by an AI voice
  { id: "defne", group: "real", emoji: "👩", real: { voice: "defne" }, engine: WOMAN },
  { id: "selin", group: "real", emoji: "👩‍🦰", real: { voice: "selin" }, engine: WOMAN },
  { id: "mert", group: "real", emoji: "🧔", real: { voice: "mert" }, engine: MAN },
  { id: "kaan", group: "real", emoji: "👨", real: { voice: "kaan" }, engine: MAN },

  // ---- people
  {
    id: "woman", group: "people", emoji: "👩",
    engine: WOMAN,
    chain: [cut(120), shelf("lowshelf", 260, -2), bell(3400, 1.5), shelf("highshelf", 8000, 2)],
  },
  {
    id: "man", group: "people", emoji: "👨",
    engine: MAN,
    chain: [cut(60), shelf("lowshelf", 200, 2), shelf("highshelf", 7000, -1)],
  },
  {
    id: "kid", group: "people", emoji: "🧒",
    engine: { target: 285, size: 1.33, melody: 1.2, breath: 0.05 },
    chain: [cut(180), bell(3800, 2)],
  },
  {
    id: "grandpa", group: "people", emoji: "👴",
    engine: { target: 122, size: 1.02, melody: 0.9, rasp: 0.4, breath: 0.2, vibratoHz: 5.2, vibrato: 0.55 },
    chain: [cut(140), shelf("lowshelf", 300, -3), bell(1500, 3), shelf("highshelf", 5000, -4)],
  },
  {
    id: "grandma", group: "people", emoji: "👵",
    engine: { target: 196, size: 1.13, melody: 1.1, rasp: 0.35, breath: 0.2, vibratoHz: 5.6, vibrato: 0.7 },
    chain: [cut(180), bell(1800, 3), shelf("highshelf", 6000, -3)],
  },
  {
    id: "announcer", group: "people", emoji: "🎬",
    engine: { target: 84, size: 0.91, melody: 1.1, layers: [{ pitch: -0.08, gain: 0.3, delay: 11 }] },
    chain: [cut(45), shelf("lowshelf", 160, 5), bell(380, -3), { do: "squeeze", threshold: -30, ratio: 4 }, { do: "drive", amount: 1.5 }, bell(3200, 4), shelf("highshelf", 9000, 3)],
    room: { seconds: 1.4, dark: 0.45, before: 18, wet: 0.1 },
  },
  {
    id: "drunk", group: "people", emoji: "🥴",
    engine: { pitch: -1.5, size: 0.95, melody: 1.35, rasp: 0.15, sway: 3.2, vibratoHz: 0.8, vibrato: 0.8 },
    chain: [cut(70, 6500), { do: "chorus", ms: 14, depth: 4, hz: 0.5, mix: 0.25 }],
  },

  // ---- creatures
  {
    id: "god", group: "creatures", emoji: "⚡",
    engine: {
      target: 82, size: 0.86, melody: 0.9,
      layers: [{ pitch: -12, size: 0.92, gain: 0.5, delay: 6 }, { pitch: 0.12, size: 0.97, gain: 0.45, delay: 27 }, { pitch: 7, size: 1.02, gain: 0.12, delay: 40 }],
    },
    chain: [cut(35), shelf("lowshelf", 140, 5), bell(350, -2), { do: "squeeze", threshold: -28, ratio: 3 }, bell(3000, 4), shelf("highshelf", 8000, 4)],
    room: { seconds: 4.2, dark: 0.35, before: 45, wet: 0.34 },
  },
  {
    id: "vampire", group: "creatures", emoji: "🧛",
    engine: {
      target: 92, size: 0.92, melody: 1.45, breath: 0.16, vibratoHz: 4.4, vibrato: 0.25,
      layers: [{ pitch: -0.14, size: 0.98, gain: 0.45, delay: 24 }, { pitch: -12, size: 0.95, gain: 0.16, delay: 10 }],
    },
    chain: [cut(50), shelf("lowshelf", 180, 4), bell(500, -2), bell(2600, 3), shelf("highshelf", 7000, 2)],
    room: { seconds: 2.6, dark: 0.6, before: 30, wet: 0.24 },
  },
  {
    id: "zombie", group: "creatures", emoji: "🧟",
    engine: { target: 74, size: 0.86, melody: 0.55, growl: 0.6, rasp: 0.6, breath: 0.4, sway: 2.6, vibratoHz: 0.7, vibrato: 0.7 },
    chain: [cut(60), { do: "throb", hz: 23, depth: 0.35, rough: true }, { do: "drive", amount: 2.4 }, bell(700, 4), bell(2300, 3), cut(undefined, 5200)],
    room: { seconds: 0.9, dark: 0.7, wet: 0.1 },
  },
  {
    id: "demon", group: "creatures", emoji: "👹",
    engine: {
      target: 66, size: 0.78, melody: 0.8, growl: 0.4, rasp: 0.2,
      layers: [{ pitch: -12, size: 0.9, gain: 0.55, delay: 4 }, { pitch: 5, size: 1.12, gain: 0.3, delay: 17 }],
    },
    chain: [cut(35), { do: "drive", amount: 2.6 }, shelf("lowshelf", 150, 4), bell(2500, 5), shelf("highshelf", 7000, -2)],
    room: { seconds: 2.2, dark: 0.7, before: 20, wet: 0.2 },
  },
  {
    id: "ghost", group: "creatures", emoji: "👻",
    engine: {
      pitch: 2, size: 1.05, melody: 1.2, whisper: 0.5, vibratoHz: 3.1, vibrato: 0.6, sway: 1,
      layers: [{ pitch: 12, size: 1.08, gain: 0.2, delay: 60 }, { pitch: -0.3, gain: 0.4, delay: 85 }],
    },
    chain: [cut(240), shelf("highshelf", 5000, 3), { do: "chorus", ms: 18, depth: 5, hz: 0.3, mix: 0.4 }],
    room: { seconds: 4.8, dark: 0.3, before: 10, wet: 0.5 },
  },
  {
    id: "witch", group: "creatures", emoji: "🧙",
    engine: { target: 238, size: 1.2, melody: 1.6, rasp: 0.5, growl: 0.28, vibratoHz: 6, vibrato: 0.5 },
    chain: [cut(220), bell(1300, 5, 1.4), bell(2900, 5, 1.6), { do: "drive", amount: 1.6 }, shelf("highshelf", 7500, -2)],
    room: { seconds: 1.1, dark: 0.5, wet: 0.09 },
  },
  {
    id: "goblin", group: "creatures", emoji: "👺",
    engine: { target: 215, size: 1.36, melody: 1.4, growl: 0.5, rasp: 0.4 },
    chain: [cut(200), { do: "drive", amount: 2 }, bell(1700, 4, 1.2), shelf("highshelf", 8000, -3)],
  },
  {
    id: "orc", group: "creatures", emoji: "🐗",
    engine: { target: 78, size: 0.79, melody: 1.1, growl: 0.42, rasp: 0.15 },
    chain: [cut(45), { do: "drive", amount: 2 }, shelf("lowshelf", 170, 4), bell(2200, 4)],
    room: { seconds: 0.7, dark: 0.6, wet: 0.06 },
  },
  {
    id: "giant", group: "creatures", emoji: "🗿",
    engine: { target: 60, size: 0.72, melody: 0.85, layers: [{ pitch: -12, gain: 0.35, delay: 8 }] },
    chain: [cut(30), shelf("lowshelf", 130, 4), bell(2400, 5), shelf("highshelf", 5000, 3)],
    room: { seconds: 1.8, dark: 0.65, before: 25, wet: 0.12 },
  },
  {
    id: "chipmunk", group: "creatures", emoji: "🐿️",
    engine: { target: 390, size: 1.55, melody: 1.1 },
    chain: [cut(250)],
  },

  // ---- machines
  {
    id: "robot", group: "machines", emoji: "🤖",
    engine: { flat: 110, size: 1, layers: [{ pitch: 0.18, gain: 0.5, delay: 7 }] },
    chain: [cut(110), { do: "comb", ms: 5.2, feedback: 0.45, mix: 0.4 }, { do: "drive", amount: 1.5 }, bell(2500, 4)],
  },
  {
    id: "android", group: "machines", emoji: "🦾",
    engine: { target: 165, size: 1.05, melody: 0.25, layers: [{ pitch: 0.22, gain: 0.6, delay: 13 }, { pitch: -0.2, gain: 0.4, delay: 21 }] },
    chain: [cut(130), { do: "comb", ms: 2.3, feedback: 0.35, mix: 0.3 }, shelf("highshelf", 6000, 4)],
    room: { seconds: 0.5, dark: 0.2, wet: 0.06 },
  },
  {
    id: "synth", group: "machines", emoji: "🎹",
    engine: { flat: 110, size: 1, layers: [{ flat: 164.8, gain: 0.8 }, { flat: 220, gain: 0.7 }, { flat: 277.2, gain: 0.6 }] },
    chain: [cut(90), { do: "chorus", ms: 12, depth: 3, hz: 0.6, mix: 0.45 }, bell(3000, 3), shelf("highshelf", 7000, 4)],
    room: { seconds: 1.3, dark: 0.3, wet: 0.12 },
  },
  {
    id: "villain", group: "machines", emoji: "🪖",
    engine: { target: 76, size: 0.84, melody: 0.7, breath: 0.12, layers: [{ pitch: -0.1, gain: 0.5, delay: 12 }] },
    chain: [cut(70), { do: "comb", ms: 3.4, feedback: 0.4, mix: 0.35 }, { do: "drive", amount: 1.6 }, bell(900, 4), cut(undefined, 5500)],
    room: { seconds: 0.6, dark: 0.5, wet: 0.08 },
  },
  {
    id: "alien", group: "machines", emoji: "👽",
    engine: { target: 190, size: 1.28, melody: 1.3, vibratoHz: 7.5, vibrato: 1.1, layers: [{ pitch: 4, size: 1.1, gain: 0.4, delay: 15 }] },
    chain: [cut(170), { do: "ring", hz: 62, mix: 0.35 }, { do: "chorus", ms: 9, depth: 3, hz: 1.7, mix: 0.4 }],
    room: { seconds: 1.2, dark: 0.3, wet: 0.12 },
  },
  {
    id: "arcade", group: "machines", emoji: "👾",
    chain: [cut(180, 5000), { do: "squeeze", threshold: -30, ratio: 4 }, { do: "crush", bits: 5 }, cut(undefined, 6500)],
  },

  // ---- places and devices
  {
    id: "radio", group: "places", emoji: "📻",
    chain: [cut(420, 3000), cut(420, 3200), { do: "squeeze", threshold: -34, ratio: 8 }, { do: "drive", amount: 4 }, bell(1700, 5, 1.2), { do: "hiss", level: 0.05 }, cut(350, 3600)],
  },
  {
    id: "telephone", group: "places", emoji: "☎️",
    chain: [cut(330, 3300), cut(330, 3400), bell(1100, 3), { do: "drive", amount: 1.6 }],
  },
  {
    id: "megaphone", group: "places", emoji: "📣",
    chain: [cut(500, 4200), { do: "squeeze", threshold: -32, ratio: 6 }, { do: "drive", amount: 6 }, bell(1900, 7, 1.6), cut(450, 5000), { do: "echo", ms: 115, feedback: 0.12, mix: 0.16, dark: 2600 }],
  },
  {
    id: "gramophone", group: "places", emoji: "💿",
    chain: [cut(320, 3600), bell(1400, 5, 1.2), { do: "drive", amount: 2.2 }, { do: "hiss", level: 0.02 }],
    room: { seconds: 1.1, dark: 0.45, wet: 0.14 },
  },
  {
    id: "stadium", group: "places", emoji: "🏟️",
    chain: [cut(160, 7000), { do: "squeeze", threshold: -28, ratio: 4 }, bell(2200, 4), { do: "echo", ms: 290, feedback: 0.34, mix: 0.32, dark: 2400 }],
    room: { seconds: 2.8, dark: 0.5, before: 60, wet: 0.2 },
  },
  {
    id: "cave", group: "places", emoji: "🦇",
    chain: [cut(90), { do: "echo", ms: 370, feedback: 0.42, mix: 0.34, dark: 2000 }],
    room: { seconds: 3.6, dark: 0.65, before: 40, wet: 0.3 },
  },
  {
    id: "underwater", group: "places", emoji: "🐠",
    engine: { pitch: -1, vibratoHz: 2.6, vibrato: 0.5 },
    chain: [cut(90), { do: "murk", hz: 900, swing: 380, rate: 1.7 }, { do: "chorus", ms: 16, depth: 6, hz: 0.9, mix: 0.45 }, { do: "throb", hz: 3.3, depth: 0.22 }],
    room: { seconds: 1.3, dark: 0.8, wet: 0.14 },
  },

  // ---- studio
  {
    id: "whisper", group: "studio", emoji: "🤫",
    engine: { whisper: 1 },
    chain: [cut(150), shelf("highshelf", 6000, -3)],
  },
  {
    id: "custom", group: "studio", emoji: "🎛️",
    engine: { pitch: 0, size: 1 },
    chain: [cut(35), { do: "drive", amount: 1 }],
    room: { seconds: 1.8, dark: 0.45, before: 20, wet: 0 },
  },
] as const satisfies readonly VoicePreset[];

export type PresetId = (typeof VOICE_PRESETS)[number]["id"];

/** One voice's own settings, on top of the preset. Everything absent is as designed. */
export interface VoiceTweak {
  /** Semitones, -12..12. */
  pitch?: number;
  /** -100 (a tiny throat) .. 100 (a huge one). */
  body?: number;
  /** 0..200 %: how much of the growl, rasp, warble and grit. */
  strength?: number;
  /** 0..100: how much room around the voice. */
  echo?: number;
  /** "Make your own" only, 0..100 each. */
  growl?: number;
  rasp?: number;
  breath?: number;
  robot?: number;
  drive?: number;
}

export const TWEAK_RANGE: Record<keyof VoiceTweak, { min: number; max: number; step: number }> = {
  pitch: { min: -12, max: 12, step: 0.5 },
  body: { min: -100, max: 100, step: 5 },
  strength: { min: 0, max: 200, step: 5 },
  echo: { min: 0, max: 100, step: 1 },
  growl: { min: 0, max: 100, step: 5 },
  rasp: { min: 0, max: 100, step: 5 },
  breath: { min: 0, max: 100, step: 5 },
  robot: { min: 0, max: 100, step: 5 },
  drive: { min: 0, max: 100, step: 5 },
};

const byId = new Map<string, VoicePreset>(VOICE_PRESETS.map((preset) => [preset.id, preset]));
export const presetFor = (id: string): VoicePreset | undefined => byId.get(id);

/** How full the room is at the far end of the Echo slider. */
const FULL_ROOM = 0.7;

/** Where each slider stands for a voice nobody has touched. */
export function tweakDefaults(preset: VoicePreset): Required<VoiceTweak> {
  return { pitch: 0, body: 0, strength: 100, echo: Math.round(((preset.room?.wet ?? 0) / FULL_ROOM) * 100), growl: 0, rasp: 0, breath: 0, robot: 0, drive: 0 };
}

/** The sliders worth showing for a voice: none that would do nothing. */
export function tweaksFor(preset: VoicePreset): Array<keyof VoiceTweak> {
  if (preset.id === "custom") return ["pitch", "body", "growl", "rasp", "breath", "robot", "drive", "echo"];
  if (preset.real) return ["pitch", "echo"];
  const engine: EngineVoice = preset.engine ?? {};
  const list: Array<keyof VoiceTweak> = [];
  if (engine.whisper !== 1) list.push("pitch");
  list.push("body");
  const rough = engine.growl || engine.rasp || engine.breath || engine.vibrato || engine.sway || (engine.whisper && engine.whisper < 1);
  if (rough || preset.chain?.some((stage) => ["drive", "ring", "throb", "comb", "chorus", "murk", "echo", "hiss"].includes(stage.do))) list.push("strength");
  list.push("echo");
  return list;
}

/** Keeps a saved or hand-edited tweak within what the sliders allow. */
export function cleanTweak(raw: unknown): VoiceTweak {
  const clean: VoiceTweak = {};
  if (!raw || typeof raw !== "object") return clean;
  for (const key of Object.keys(TWEAK_RANGE) as Array<keyof VoiceTweak>) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    clean[key] = Math.min(TWEAK_RANGE[key].max, Math.max(TWEAK_RANGE[key].min, value));
  }
  return clean;
}

/** The engine's orders for a voice with its sliders where they are, or null when it can sit out. */
export function engineFor(preset: VoicePreset, tweak: VoiceTweak = {}): EngineVoice | null {
  const t = { ...tweakDefaults(preset), ...tweak };
  const base: EngineVoice = preset.engine ?? {};
  if (!preset.engine && !t.pitch && !t.body) return null;
  const much = t.strength / 100;
  const some = (value: number | undefined, most = 1) => Math.min(most, (value ?? 0) * much);
  const voice: EngineVoice = {
    ...base,
    pitch: (base.pitch ?? 0) + t.pitch,
    // A bigger body is a longer throat, so everything in it sounds lower.
    size: (base.size ?? 1) * Math.pow(2, (-t.body / 100) * 0.45),
    growl: some(base.growl),
    rasp: some(base.rasp),
    breath: some(base.breath),
    whisper: base.whisper === 1 ? 1 : some(base.whisper, 0.95),
    vibrato: some(base.vibrato, 6),
    sway: some(base.sway, 8),
  };
  if (preset.id === "custom") {
    voice.growl = t.growl / 100;
    voice.rasp = t.rasp / 100;
    voice.breath = t.breath / 100;
    voice.melody = 1 - t.robot / 100;
  }
  return voice;
}

/** 0..1: how loud the room is with the Echo slider where it is. */
export const roomLevel = (preset: VoicePreset, tweak: VoiceTweak = {}): number =>
  ((tweak.echo ?? tweakDefaults(preset).echo) / 100) * FULL_ROOM;
