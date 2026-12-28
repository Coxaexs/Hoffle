import { audioDevices } from "./devices";
import { screenConstraints, type ScreenShareQuality } from "./screen-quality";

/**
 * Sharing a capture card (a console, a second PC, a camera over HDMI).
 *
 * To a browser the card is two unrelated devices: a "camera" with the picture
 * and a "microphone" with the sound. This finds the two halves, and opens them
 * without the voice processing that would ruin game sound.
 */

export interface CaptureDevice {
  deviceId: string;
  groupId: string;
  label: string;
  /** Its name says capture card rather than webcam. */
  likely: boolean;
}

export interface CaptureDevices {
  video: CaptureDevice[];
  audio: CaptureDevice[];
}

/** What to share: the picture, the sound that goes with it ("" for none). */
export interface CaptureChoice {
  videoId: string;
  audioId: string;
}

const CARD_NAMES =
  /capture|captura|hdmi|\bsdi\b|elgato|cam ?link|\bhd60|\b4k60|avermedia|live ?gamer|magewell|blackmagic|decklink|intensity|ultrastudio|ripsaw|ezcap|epiphan|macrosilicon|ms2109|ms2130|^usb ?(3\.?0 ?)?video\b/i;
const CARD_AUDIO_NAMES = /digital audio/i;

/** Chromium adds the USB ids to a camera's name: "USB Video (534d:2109)". */
export function cleanDeviceLabel(label: string): string {
  return label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, "").trim();
}

/** The devices that could be a capture card, likely cards first. */
export function captureDevices(devices: MediaDeviceInfo[]): CaptureDevices {
  const byLikely = (a: CaptureDevice, b: CaptureDevice) => Number(b.likely) - Number(a.likely);
  const video = devices
    .filter((device) => device.kind === "videoinput" && device.deviceId)
    .map((device, index) => {
      const label = cleanDeviceLabel(device.label) || `Video ${index + 1}`;
      return { deviceId: device.deviceId, groupId: device.groupId, label, likely: CARD_NAMES.test(label) };
    })
    .sort(byLikely);
  const audio = audioDevices(devices)
    .filter((device) => device.kind === "microphone")
    .map(({ deviceId, groupId, label }) => {
      const clean = cleanDeviceLabel(label);
      return { deviceId, groupId, label: clean, likely: CARD_NAMES.test(clean) || CARD_AUDIO_NAMES.test(clean) };
    })
    .sort(byLikely);
  return { video, audio };
}

/** Words too common in device names to say two devices belong together. */
const COMMON_WORDS = new Set([
  "usb", "usb3", "video", "audio", "digital", "capture", "card", "device", "interface", "input", "line",
  "microphone", "mic", "mikrofon", "hdmi", "hd", "webcam", "camera", "the", "and", "pro",
]);
const words = (label: string) =>
  new Set(label.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1 && !COMMON_WORDS.has(word)));

/**
 * The audio input that carries this card's sound, or null when nothing clearly
 * matches. Never a guess between ordinary microphones: sending someone's mic
 * as the game's sound would be worse than asking.
 */
export function matchCaptureAudio(video: CaptureDevice, audio: CaptureDevice[]): CaptureDevice | null {
  const sameDevice = video.groupId ? audio.find((device) => device.groupId === video.groupId) : undefined;
  if (sameDevice) return sameDevice;
  const wanted = words(video.label);
  let best: CaptureDevice | null = null;
  let bestScore = 0;
  for (const device of audio) {
    const score = [...words(device.label)].filter((word) => wanted.has(word)).length;
    if (score > bestScore) {
      best = device;
      bestScore = score;
    }
  }
  if (best) return best;
  const likely = audio.filter((device) => device.likely);
  return video.likely && likely.length === 1 ? likely[0] : null;
}

/**
 * What to preselect: last time's card if it is plugged in, else the first
 * device that looks like one. A lone webcam is never preselected, so nobody
 * shares their face by pressing Start.
 */
export function initialCapture(devices: CaptureDevices, saved: CaptureChoice | null): CaptureChoice {
  const remembered = saved && devices.video.find((device) => device.deviceId === saved.videoId);
  const video = remembered || devices.video.find((device) => device.likely);
  if (!video) return { videoId: "", audioId: "" };
  if (remembered && (saved.audioId === "" || devices.audio.some((device) => device.deviceId === saved.audioId))) {
    return saved;
  }
  return { videoId: video.deviceId, audioId: matchCaptureAudio(video, devices.audio)?.deviceId ?? "" };
}

const CHOICE_KEY = "huddle:capture-card";

export function savedCapture(): CaptureChoice | null {
  try {
    const value = JSON.parse(localStorage.getItem(CHOICE_KEY) || "null");
    return value && typeof value.videoId === "string" && typeof value.audioId === "string"
      ? { videoId: value.videoId, audioId: value.audioId }
      : null;
  } catch {
    return null;
  }
}

export function saveCapture(choice: CaptureChoice): void {
  try {
    localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
  } catch {}
}

export function canCapture(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
}

/**
 * Lists the devices, first asking for camera access if their names are still
 * hidden. `blocked` means that was refused, so there is nothing to pick from.
 */
export async function findCaptureDevices(): Promise<{ devices: CaptureDevices; blocked: boolean }> {
  let found = await navigator.mediaDevices.enumerateDevices();
  let blocked = false;
  const cameras = found.filter((device) => device.kind === "videoinput");
  if (cameras.length > 0 && cameras.some((device) => !device.label)) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      // Firefox only names devices while one is open.
      found = await navigator.mediaDevices.enumerateDevices();
      stream.getTracks().forEach((track) => track.stop());
    } catch (error) {
      blocked = (error as DOMException)?.name === "NotAllowedError";
      found = await navigator.mediaDevices.enumerateDevices();
    }
  }
  return { devices: captureDevices(found), blocked };
}

export function captureVideoConstraints(deviceId: string, quality: ScreenShareQuality): MediaTrackConstraints {
  const { width, height, frameRate } = screenConstraints(quality);
  // Only wishes: a card offers a fixed list of modes and may have none of these.
  return {
    deviceId: { exact: deviceId },
    width: { ideal: width },
    height: { ideal: height },
    frameRate: { ideal: frameRate },
  };
}

export function captureAudioConstraints(deviceId: string): MediaTrackConstraints {
  return {
    deviceId: { exact: deviceId },
    // Made for voices: on game sound they pump, smear and fold it to mono.
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    // A plain number, still only a wish: LiveKit reads it to send stereo.
    channelCount: 2,
  };
}
