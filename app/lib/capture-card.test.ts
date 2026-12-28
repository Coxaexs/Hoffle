import { describe, expect, it } from "vitest";
import {
  captureAudioConstraints,
  captureDevices,
  cleanDeviceLabel,
  initialCapture,
  matchCaptureAudio,
} from "./capture-card";

const device = (kind: MediaDeviceKind, deviceId: string, label: string, groupId = deviceId) =>
  ({ kind, deviceId, label, groupId }) as MediaDeviceInfo;

const webcam = device("videoinput", "face", "FaceTime HD Camera");
const mic = device("audioinput", "mic", "MacBook Pro Microphone");

describe("capture cards", () => {
  it("lists cards before webcams and drops the USB ids", () => {
    const { video } = captureDevices([webcam, device("videoinput", "card", "USB Video (534d:2109)")]);
    expect(video.map((entry) => [entry.label, entry.likely])).toEqual([
      ["USB Video", true],
      ["FaceTime HD Camera", false],
    ]);
    expect(cleanDeviceLabel("Cam Link 4K (0fd9:0066)")).toBe("Cam Link 4K");
  });

  it("leaves out the default and communications aliases", () => {
    const { audio } = captureDevices([device("audioinput", "default", "Default - X"), device("audioinput", "communications", "X"), mic]);
    expect(audio.map((entry) => entry.deviceId)).toEqual(["mic"]);
  });

  it("pairs the sound by device group first", () => {
    const { video, audio } = captureDevices([
      device("videoinput", "card", "Mystery Box", "g1"),
      mic,
      device("audioinput", "sound", "Something Else", "g1"),
    ]);
    expect(matchCaptureAudio(video[0], audio)?.deviceId).toBe("sound");
  });

  it("pairs the sound by name when the groups differ", () => {
    const { video, audio } = captureDevices([
      device("videoinput", "card", "Game Capture HD60 X"),
      mic,
      device("audioinput", "sound", "Digital Audio Interface (HD60 X)"),
    ]);
    expect(matchCaptureAudio(video[0], audio)?.deviceId).toBe("sound");
  });

  it("pairs a no-name card with the only digital audio input", () => {
    const { video, audio } = captureDevices([
      device("videoinput", "card", "USB Video"),
      mic,
      device("audioinput", "sound", "USB Digital Audio"),
    ]);
    expect(matchCaptureAudio(video[0], audio)?.deviceId).toBe("sound");
  });

  it("never passes an ordinary microphone off as the card's sound", () => {
    const { video, audio } = captureDevices([
      device("videoinput", "card", "USB Video"),
      mic,
      device("audioinput", "headset", "USB Audio Device"),
    ]);
    expect(matchCaptureAudio(video[0], audio)).toBeNull();
  });

  it("does not preselect a webcam", () => {
    expect(initialCapture(captureDevices([webcam, mic]), null)).toEqual({ videoId: "", audioId: "" });
  });

  it("remembers the last card, with or without sound, and re-matches sound that is gone", () => {
    const devices = captureDevices([
      webcam,
      mic,
      device("videoinput", "card", "USB Video", "g"),
      device("audioinput", "sound", "USB Digital Audio", "g"),
    ]);
    expect(initialCapture(devices, { videoId: "face", audioId: "" })).toEqual({ videoId: "face", audioId: "" });
    expect(initialCapture(devices, { videoId: "card", audioId: "gone" })).toEqual({ videoId: "card", audioId: "sound" });
    expect(initialCapture(devices, { videoId: "gone", audioId: "mic" })).toEqual({ videoId: "card", audioId: "sound" });
  });

  it("asks for untouched stereo sound", () => {
    expect(captureAudioConstraints("sound")).toMatchObject({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 2,
    });
  });
});
