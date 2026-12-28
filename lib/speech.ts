/**
 * PatientDesk speech (https://speech.patientdesk.ai): Alania text-to-speech
 * and Duyu speech-to-text, both Turkish. Shared by the server routes and the
 * settings UI; the key (SPEECH_API_KEY) stays on the server.
 */

export const SPEECH_HOST = "voice.patientdesk.ai";

/** The speaking rates Alania accepts (since 2.5); anything outside is refused. */
export const ALANIA_SPEED_RANGE = [0.7, 1.4] as const;

/** A speed Alania accepts, to two decimals so near-equal ones share a cached answer. */
export function clampAlaniaSpeed(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  const [lo, hi] = ALANIA_SPEED_RANGE;
  return Math.round(Math.min(hi, Math.max(lo, value)) * 100) / 100;
}

/** Alania's built-in voices, as listed in its docs. The first is the default. */
export const ALANIA_VOICES = [
  { id: "alania2-f1", name: "Default", gender: "female", description: "Alania's standard voice" },
  { id: "alania2-nisa", name: "Nisa", gender: "female", description: "Gentle and playful" },
  { id: "alania2-selin", name: "Selin", gender: "female", description: "Relaxed and friendly" },
  { id: "alania2-lina", name: "Lina", gender: "female", description: "Warm and calm" },
  { id: "alania2-melisa", name: "Melisa", gender: "female", description: "Bright and energetic" },
  { id: "alania2-nil", name: "Nil", gender: "female", description: "Warm and enthusiastic" },
  { id: "alania2-oncel", name: "Öncel", gender: "male", description: "Mature and reassuring" },
  { id: "alania2-m1", name: "M1", gender: "male", description: "Alania's standard male voice" },
  { id: "alania2-emre", name: "Emre", gender: "male", description: "Smooth and thoughtful" },
  { id: "alania2-fikri", name: "Fikri", gender: "male", description: "Clear and gentle" },
  { id: "alania2-sezgin", name: "Sezgin", gender: "male", description: "Soft-spoken and breathy" },
] as const;

export type AlaniaVoiceId = (typeof ALANIA_VOICES)[number]["id"];

export const DEFAULT_ALANIA_VOICE: AlaniaVoiceId = "alania2-f1";
export const DEFAULT_ALANIA_MALE_VOICE: AlaniaVoiceId = "alania2-oncel";

export function isAlaniaVoice(value: unknown): value is AlaniaVoiceId {
  return typeof value === "string" && ALANIA_VOICES.some((voice) => voice.id === value);
}

/** Sounds Alania makes when its tag is in the text, with the Turkish spellings Hoffle takes too. */
const ALANIA_TAGS: Record<string, readonly string[]> = {
  "[laugh]": ["laugh", "gülme", "gül", "kahkaha"],
  "[sigh]": ["sigh", "iç çekme", "iç çek"],
  "[gasp]": ["gasp", "şaşırma", "şaşır"],
  "[pause]": ["pause", "duraklama", "dur"],
};

/** How many different laughs each voice has (lib/speech-sounds.ts); a message goes through them in turn. */
export const LAUGH_TAKES = 4;

const BRACKETED = /\[([\p{L} ]{2,12})\]/gu;

/** The Alania tag a bracketed word stands for, or null. "SIGH" and "İÇ ÇEKME" lower-case differently. */
function alaniaTag(word: string): string | null {
  const spellings = [word.trim().toLowerCase(), word.trim().toLocaleLowerCase("tr")];
  return Object.keys(ALANIA_TAGS).find((tag) => spellings.some((s) => ALANIA_TAGS[tag].includes(s))) ?? null;
}

/** Writes every known tag the way Alania expects it: "[Gülme]" becomes "[laugh]". */
export function normalizeSpeechTags(text: string): string {
  return text.replace(BRACKETED, (whole, word: string) => alaniaTag(word) ?? whole);
}

/** The text without those tags, for voices that would read them out as words. */
export function withoutSpeechTags(text: string): string {
  return text
    .replace(BRACKETED, (whole, word: string) => (alaniaTag(word) ? " " : whole))
    .replace(/\s+/g, " ")
    .trim();
}

/** People whose /say and /tts have no length limit. */
const LONG_SPEAKERS: ReadonlySet<string> = new Set(["kiwi", "flo", "scanor", "valholl"]);

export function isLongSpeaker(username: string | null | undefined): boolean {
  return Boolean(username && LONG_SPEAKERS.has(username.toLowerCase()));
}

/**
 * Marks a /tts message as one to read to the end. Set by the server from who
 * is posting, whatever the payload claimed, so listeners can trust it.
 */
export function withLongSpeech(payload: unknown, username: string): unknown {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const { tts, ...rest } = payload as Record<string, unknown>;
  if (!tts || typeof tts !== "object") return payload;
  const { long: _claimed, ...speech } = tts as Record<string, unknown>;
  return { ...rest, tts: isLongSpeaker(username) ? { ...speech, long: true } : speech };
}

/**
 * Splits text into what is spoken one request at a time: each tag by itself,
 * and the words between them in pieces of at most `max` characters.
 */
export function speechPieces(text: string, max: number): string[] {
  return text
    .split(/(\[(?:laugh|sigh|gasp|pause)\])/)
    .flatMap((part, i) => (i % 2 ? [part] : /[\p{L}\p{N}]/u.test(part) ? sentencePieces(part, max) : []));
}

/** Splits text at sentence ends (else spaces) into pieces of at most `max` characters. */
function sentencePieces(text: string, max: number): string[] {
  const pieces: string[] = [];
  // "[laugh]! naber": the mark belonged to the tag.
  let rest = text.trim().replace(/^[\s.,!?;:…]+/u, "");
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const sentence = Math.max(...[". ", "! ", "? ", "… "].map((end) => head.lastIndexOf(end)));
    const space = head.lastIndexOf(" ");
    const cut = sentence > max / 3 ? sentence + 1 : space > 0 ? space : max;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

/** Duyu's language setting: Turkish, or let it guess. */
export type DuyuLanguage = "tr" | "auto";

/** Longest file Duyu is sent in one go; a five-minute voice message is far smaller. */
export const MAX_TRANSCRIBE_BYTES = 12 * 1024 * 1024;

/**
 * Duyu's file transcription (POST /v1/audio/transcriptions, OpenAI-style
 * multipart). It takes the webm/opus voice messages as they are. Throws on
 * anything but a clean answer; an empty `text` means it heard no speech.
 */
export async function transcribeWithDuyu(
  key: string,
  audio: ArrayBuffer,
  options: { contentType?: string; language?: DuyuLanguage; timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<{ text: string; language: string | null }> {
  const form = new FormData();
  form.append("file", new Blob([audio], { type: options.contentType || "audio/webm" }), "voice.webm");
  form.append("language", options.language || "auto");
  const response = await (options.fetchImpl || fetch)(`https://${SPEECH_HOST}/v1/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(options.timeoutMs ?? 45_000),
  });
  if (!response.ok) throw new Error(`Duyu answered ${response.status}`);
  const data = (await response.json()) as { text?: unknown; language?: unknown };
  return {
    text: typeof data.text === "string" ? data.text.trim() : "",
    language: typeof data.language === "string" ? data.language : null,
  };
}
