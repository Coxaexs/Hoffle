import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTtsEffect, clampTtsVoice, speakableText, synthesize } from "@/app/lib/tts/client";
import { ALANIA_VOICES, clampAlaniaSpeed, isLongSpeaker, LAUGH_TAKES, speechPieces, withLongSpeech, withoutSpeechTags } from "@/lib/speech";
import { speechSound } from "@/lib/speech-sounds";

function tone(seconds = 0.5, rate = 24000, hz = 220) {
  return Float32Array.from({ length: rate * seconds }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
}
const peak = (a: Float32Array) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);

describe("TTS voice effects", () => {
  it("leaves audio untouched without an effect", () => {
    const audio = tone();
    expect(applyTtsEffect(audio, 24000, "none")).toBe(audio);
    expect(applyTtsEffect(audio, 24000, undefined)).toBe(audio);
  });

  it("ring-modulates for the robot voice, at the same peak level", () => {
    const audio = tone();
    const robot = applyTtsEffect(audio, 24000, "robot");
    expect(robot).not.toBe(audio);
    expect(robot.length).toBe(audio.length);
    const differs = robot.some((x, i) => Math.abs(x - audio[i]) > 0.05);
    expect(differs).toBe(true);
    expect(peak(robot)).toBeCloseTo(peak(audio), 5);
  });

  it("only accepts known effects from a payload", () => {
    expect(clampTtsVoice({ effect: "robot" }).effect).toBe("robot");
    expect(clampTtsVoice({ effect: "<script>" }).effect).toBe("none");
    expect(clampTtsVoice({ speaker: "male" }).speaker).toBe("male");
    expect(clampTtsVoice({ speaker: "bass" }).speaker).toBe("default");
    expect(clampTtsVoice(null)).toEqual({ tempo: 1, pitch: 1, effect: "none", speaker: "default", turkish: "alania2-f1" });
  });

  it("only accepts Alania voices it knows, carrying the old male choice over", () => {
    expect(clampTtsVoice({ turkish: "alania2-sezgin" }).turkish).toBe("alania2-sezgin");
    expect(clampTtsVoice({ turkish: "alania2-m2" }).turkish).toBe("alania2-f1");
    expect(clampTtsVoice({ speaker: "male" }).turkish).toBe("alania2-oncel");
    expect(clampTtsVoice({ speaker: "male", turkish: "alania2-nil" }).turkish).toBe("alania2-nil");
  });

  it("keeps the Turkish speed inside what Alania accepts", () => {
    expect(clampAlaniaSpeed(0.6 / 1.15)).toBe(0.7);
    expect(clampAlaniaSpeed(1.3 / 0.75)).toBe(1.4);
    expect(clampAlaniaSpeed(0.9 / 0.95)).toBe(0.95);
    expect(clampAlaniaSpeed(undefined)).toBe(1);
    expect(clampAlaniaSpeed("fast")).toBe(1);
    expect(clampAlaniaSpeed(Number.NaN)).toBe(1);
  });
});

describe("speech tags", () => {
  it("keeps Alania's tags, in either language and any case", () => {
    expect(speakableText("[laugh] naber")).toBe("[laugh] naber");
    expect(speakableText("[Gülme] naber [İÇ ÇEKME] of")).toBe("[laugh] naber [sigh] of");
    expect(speakableText("[SIGH] tamam [şaşırma]")).toBe("[sigh] tamam [gasp]");
    // Read aloud from a message menu, the text is cleaned twice.
    expect(speakableText(speakableText("[kahkaha] **naber**"))).toBe("[laugh] naber");
  });

  it("still drops message styling and leaves other brackets alone", () => {
    expect(speakableText("[c=red]selam[/c] [rainbow]millet[/rainbow]")).toBe("selam millet");
    expect(speakableText("[iki kişi] geldi")).toBe("[iki kişi] geldi");
  });

  it("removes them for voices that would read them out", () => {
    expect(withoutSpeechTags("[laugh] hello [iç çek] there")).toBe("hello there");
    expect(withoutSpeechTags("[laugh]")).toBe("");
  });
});

describe("tags and long text spoken in pieces", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("splits every tag out and drops leftovers with no words", () => {
    expect(speechPieces("[laugh] naber. [sigh]! iyi [pause] sen", 400)).toEqual(["[laugh]", "naber.", "[sigh]", "iyi", "[pause]", "sen"]);
  });

  it("cuts long text at sentence ends without losing words", () => {
    const text = "Bu bir cümle. ".repeat(80).trim();
    const pieces = speechPieces(text, 400);
    expect(pieces.every((piece) => piece.length <= 400 && piece.endsWith("."))).toBe(true);
    expect(pieces.join(" ")).toBe(text);
    expect(speechPieces("a".repeat(900), 400).join("")).toBe("a".repeat(900));
  });

  it("has a take of every sound for every voice", () => {
    for (const { id } of ALANIA_VOICES) {
      for (const tag of ["[laugh]", "[sigh]", "[gasp]"]) expect(speechSound(tag, id)?.input).toBeTruthy();
    }
    expect(speechSound("naber", "alania2-f1")).toBeNull();
    for (const { id } of ALANIA_VOICES) {
      const laughs = Array.from({ length: LAUGH_TAKES }, (_, take) => JSON.stringify(speechSound("[laugh]", id, take)));
      expect(new Set(laughs).size).toBe(LAUGH_TAKES);
    }
    expect(speechSound("[sigh]", "alania2-f1", 3)).toEqual(speechSound("[sigh]", "alania2-f1"));
    expect(speechSound("[laugh]", "alania2-f1", -1)).toEqual(speechSound("[laugh]", "alania2-f1", 0));
  });

  it("joins the pieces in order, laughing differently each time", async () => {
    // Each piece answers with 100 samples of its own level.
    const levels: Record<string, number> = { bir: 1000, iki: 3000 };
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      const { text, take } = JSON.parse(init.body) as { text: string; take: number };
      asked.push(text === "[laugh]" ? `laugh ${take}` : text);
      const wav = new DataView(new ArrayBuffer(244));
      [..."RIFF"].forEach((c, i) => wav.setUint8(i, c.charCodeAt(0)));
      [..."fmt "].forEach((c, i) => wav.setUint8(12 + i, c.charCodeAt(0)));
      wav.setUint32(16, 16, true);
      wav.setUint16(22, 1, true);
      wav.setUint32(24, 1000, true);
      [..."data"].forEach((c, i) => wav.setUint8(36 + i, c.charCodeAt(0)));
      wav.setUint32(40, 200, true);
      for (let i = 0; i < 100; i++) wav.setInt16(44 + i * 2, levels[text] ?? 5000 + take * 100, true);
      return new Response(wav.buffer);
    });
    const { audio, sampleRate } = await synthesize("bir [laugh] iki [pause] [laugh] [laugh] [laugh] [laugh]", "tr");
    // Five laughs, four takes: the fifth is the first one again, not another request.
    expect(asked.sort()).toEqual(["bir", "iki", "laugh 0", "laugh 1", "laugh 2", "laugh 3"]);
    expect(sampleRate).toBe(1000);
    // Seven spoken pieces, 0.7 s of pause, and 0.15 s of breath between the eight.
    expect(audio.length).toBe(700 + 700 + 7 * 150);
    const order = [...audio].map((x) => Math.round(x * 32768)).filter((x, i, all) => x && x !== all[i - 1]);
    const laughs = [order[1], ...order.slice(3)].map((level) => (level - 5000) / 100);
    expect([order[0], order[2]]).toEqual([1000, 3000]);
    expect(laughs).toEqual([0, 1, 2, 3, 4].map((i) => (laughs[0] + i) % LAUGH_TAKES));
  });

  it("lets only the few be read past the cap, whatever the payload claims", () => {
    const tts = { lang: "tr", long: true };
    expect(withLongSpeech({ tts }, "Flo")).toEqual({ tts });
    expect(withLongSpeech({ tts, a: 1 }, "flooo")).toEqual({ a: 1, tts: { lang: "tr" } });
    expect(withLongSpeech(undefined, "flo")).toBeUndefined();
    expect(isLongSpeaker("escanor")).toBe(false);
    expect(speakableText("a".repeat(900)).length).toBe(400);
    expect(speakableText("a".repeat(900), true).length).toBe(900);
  });
});
