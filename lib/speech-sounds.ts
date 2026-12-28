/**
 * The takes Alania's voices use for a tag on its own. Left inside a sentence
 * the model mostly skips its tags, so each is spoken as a request of its own
 * and joined in. How it comes out depends on wording and seed: these were
 * picked per voice by length, loudness and what a transcriber heard. A model
 * change on PatientDesk's side makes the seeds mean nothing; the wording still
 * works then, less evenly.
 */
import type { AlaniaVoiceId } from "./speech";

export interface SpeechSound {
  input: string;
  seed: number;
  speed?: number;
}

const SOUNDS: Record<string, Record<AlaniaVoiceId, readonly SpeechSound[]>> = {
  "[laugh]": {
    "alania2-f1": [
      { input: "Ahahahaha! [laugh]", seed: 2 },
      { input: "Hihihihi! [laugh]", seed: 3 },
      { input: "Ay ahahaha! [laugh]", seed: 3 },
      { input: "Ahahahahahaha! [laugh] [laugh]", seed: 3 },
    ],
    "alania2-nisa": [
      { input: "Ahahahaha! [laugh]", seed: 1 },
      { input: "Ahahahahahaha! [laugh] [laugh]", seed: 1 },
      { input: "Hahahahaha! [laugh]", seed: 3 },
      { input: "Hihihihi! [laugh]", seed: 2 },
    ],
    "alania2-selin": [
      { input: "Ahahahaha! [laugh]", seed: 4 },
      { input: "Ahahahahahaha! [laugh] [laugh]", seed: 1 },
      { input: "[laugh] Hehehehe...", seed: 2 },
      { input: "Hihihihi! [laugh]", seed: 2 },
    ],
    "alania2-lina": [
      { input: "Ahahahaha! [laugh]", seed: 4 },
      { input: "Ahahahahahaha! [laugh] [laugh]", seed: 2 },
      { input: "Hahahahaha! [laugh]", seed: 1 },
      { input: "Hihihihi! [laugh]", seed: 3 },
    ],
    "alania2-melisa": [
      { input: "Ahahahaha! [laugh]", seed: 3 },
      { input: "Ahahahahahaha! [laugh] [laugh]", seed: 2 },
      { input: "Ay ahahaha! [laugh]", seed: 2 },
      { input: "Hihihihi! [laugh]", seed: 2 },
    ],
    "alania2-nil": [
      { input: "Ahahahaha! [laugh]", seed: 1 },
      { input: "Ahahahahahaha! [laugh] [laugh]", seed: 2 },
      { input: "Hihihihi! [laugh]", seed: 2 },
      { input: "Hahahahaha! [laugh]", seed: 1 },
    ],
    "alania2-oncel": [
      { input: "Ahahahaha! [laugh]", seed: 3 },
      { input: "Ay ahahaha! [laugh]", seed: 3 },
      { input: "Hihihihi! [laugh]", seed: 3 },
      { input: "Hahahahaha! [laugh]", seed: 1 },
    ],
    "alania2-m1": [
      { input: "Ahahahaha! [laugh]", seed: 3 },
      { input: "Ahahahahahaha! [laugh] [laugh]", seed: 1 },
      { input: "Hahahahaha! [laugh]", seed: 3 },
      { input: "Ay ahahaha! [laugh]", seed: 3 },
    ],
    "alania2-emre": [
      { input: "Ahahahaha! [laugh]", seed: 1 },
      { input: "Ahahahahahaha! [laugh] [laugh]", seed: 2 },
      { input: "Hahahahaha! [laugh]", seed: 1 },
      { input: "Hihihihi! [laugh]", seed: 1 },
    ],
    "alania2-fikri": [
      { input: "Ahahahaha! [laugh]", seed: 4 },
      { input: "Ahahahahahaha! [laugh] [laugh]", seed: 1 },
      { input: "Hahahahaha! [laugh]", seed: 2 },
      { input: "Hihihihi! [laugh]", seed: 3 },
    ],
    "alania2-sezgin": [
      { input: "Ahahahaha! [laugh]", seed: 3 },
      { input: "Ahahahahahaha! [laugh] [laugh]", seed: 3 },
      { input: "Hihihihi! [laugh]", seed: 3 },
      { input: "Hahahahaha! [laugh]", seed: 3 },
    ],
  },
  "[sigh]": {
    "alania2-f1": [{ input: "[sigh]", seed: 2 }],
    "alania2-nisa": [{ input: "[sigh] Ahh...", seed: 2 }],
    "alania2-selin": [{ input: "[sigh] Ahh...", seed: 1 }],
    "alania2-lina": [{ input: "[sigh] [sigh]", seed: 1 }],
    "alania2-melisa": [{ input: "[sigh] [sigh]", seed: 3 }],
    "alania2-nil": [{ input: "[sigh] [sigh]", seed: 2 }],
    "alania2-oncel": [{ input: "[sigh] [sigh]", seed: 3, speed: 0.7 }],
    "alania2-m1": [{ input: "[sigh] [sigh]", seed: 4, speed: 0.7 }],
    "alania2-emre": [{ input: "[sigh] [sigh]", seed: 5, speed: 0.7 }],
    "alania2-fikri": [{ input: "[sigh] [sigh]", seed: 2, speed: 0.7 }],
    "alania2-sezgin": [{ input: "[sigh] [sigh]", seed: 2 }],
  },
  "[gasp]": {
    "alania2-f1": [{ input: "[gasp] Aa!", seed: 1 }],
    "alania2-nisa": [{ input: "[gasp] Aa!", seed: 3 }],
    "alania2-selin": [{ input: "[gasp] Aa!", seed: 2 }],
    "alania2-lina": [{ input: "[gasp] Aa!", seed: 2 }],
    "alania2-melisa": [{ input: "[gasp] Aa!", seed: 1 }],
    "alania2-nil": [{ input: "[gasp] Aa!", seed: 1 }],
    "alania2-oncel": [{ input: "[gasp] Aa!", seed: 2 }],
    "alania2-m1": [{ input: "[gasp] Aa!", seed: 3 }],
    "alania2-emre": [{ input: "[gasp] Aa!", seed: 3 }],
    "alania2-fikri": [{ input: "[gasp] Aa!", seed: 1 }],
    "alania2-sezgin": [{ input: "[gasp] Aa!", seed: 3 }],
  },
};

/** The take for `text` when it is nothing but one tag, else null. `take` picks among a tag's several (laughs). */
export function speechSound(text: string, voice: AlaniaVoiceId, take: unknown = 0): SpeechSound | null {
  if (!Object.hasOwn(SOUNDS, text)) return null;
  const takes = SOUNDS[text][voice];
  return takes[typeof take === "number" && Number.isInteger(take) && take >= 0 ? take % takes.length : 0];
}
