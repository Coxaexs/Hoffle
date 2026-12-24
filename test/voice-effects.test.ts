import { afterEach, beforeEach, describe, expect, it } from "vitest";

// mic-chain reads and writes window.localStorage; the suite runs in node.
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    },
  };
});
afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe("voice effects setting", () => {
  it("defaults to no effect", async () => {
    const { readMicSettings } = await import("../app/lib/mic-chain");
    expect(readMicSettings().voiceEffect).toBe("none");
  });

  it("saves and reads back an effect", async () => {
    const { readMicSettings, writeMicSettings } = await import("../app/lib/mic-chain");
    writeMicSettings({ voiceEffect: "vampire" });
    expect(readMicSettings().voiceEffect).toBe("vampire");
    writeMicSettings({ voiceEffect: "gramophone" });
    expect(readMicSettings().voiceEffect).toBe("gramophone");
  });

  it("ignores an unknown saved value", async () => {
    const { readMicSettings } = await import("../app/lib/mic-chain");
    store.set("huddle-voice-effect", "kazoo");
    expect(readMicSettings().voiceEffect).toBe("none");
  });

  it("has a name and a hint for every voice, in both languages", async () => {
    const { VOICE_EFFECT_IDS } = await import("../app/lib/voice-effects");
    const { settingsMore: en } = await import("../lib/i18n-catalog/en/settingsMore");
    const { settingsMore: tr } = await import("../lib/i18n-catalog/tr/settingsMore");
    expect(new Set(VOICE_EFFECT_IDS).size).toBe(VOICE_EFFECT_IDS.length);
    for (const id of VOICE_EFFECT_IDS) {
      for (const part of ["label", "hint"]) {
        const key = `settings.voice.effects.${id}.${part}`;
        expect((en as Record<string, string>)[key], key).toBeTruthy();
        expect((tr as Record<string, string>)[key], key).toBeTruthy();
      }
    }
  });

  it("remembers each voice's sliders, and keeps them in range", async () => {
    const { readMicSettings, writeMicSettings } = await import("../app/lib/mic-chain");
    writeMicSettings({ voiceTweaks: { god: { echo: 10 }, zombie: { pitch: -3 } } });
    expect(readMicSettings().voiceTweaks).toEqual({ god: { echo: 10 }, zombie: { pitch: -3 } });
    store.set("huddle-voice-tweaks", JSON.stringify({ god: { pitch: 900, echo: "loud" }, kazoo: { pitch: 1 } }));
    expect(readMicSettings().voiceTweaks).toEqual({ god: { pitch: 12 } });
    store.set("huddle-voice-tweaks", "{broken");
    expect(readMicSettings().voiceTweaks).toEqual({});
  });

  it("turns the sliders into what the engine is asked for", async () => {
    const { engineFor, presetFor } = await import("../app/lib/voice-presets");
    const god = presetFor("god")!;
    expect(engineFor(god, { pitch: -2 })?.pitch).toBe(-2);
    expect(engineFor(god, { body: 50 })!.size!).toBeLessThan(engineFor(god)!.size!);
    expect(engineFor(presetFor("zombie")!, { strength: 0 })?.growl).toBe(0);
    // A telephone leaves your voice alone until you ask otherwise.
    expect(engineFor(presetFor("telephone")!)).toBeNull();
    expect(engineFor(presetFor("telephone")!, { pitch: 3 })?.pitch).toBe(3);
  });

  it("keeps a character voice, rebuilt from its race and measurement", async () => {
    const { readMicSettings, writeMicSettings } = await import("../app/lib/mic-chain");
    const { designCharacterVoice } = await import("../app/lib/voice-effects");
    const voice = designCharacterVoice("dwarf", { pitchHz: 150, brightnessHz: 2000 });
    writeMicSettings({ voiceEffect: "character", characterVoice: voice });
    const back = readMicSettings();
    expect(back.voiceEffect).toBe("character");
    expect(back.characterVoice).toEqual(voice);
    // A hand-edited value cannot push the voice past what the race allows.
    store.set("huddle-character-voice", JSON.stringify({ ...voice, pitch: -40 }));
    expect(readMicSettings().characterVoice?.pitch).toBe(voice.pitch);
    writeMicSettings({ characterVoice: null });
    expect(readMicSettings().characterVoice).toBeNull();
  });
});
