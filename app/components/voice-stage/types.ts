"use client";

import type { PublicVoiceRegion } from "@/lib/voice-regions";
import type { CaptureChoice } from "../../lib/capture-card";
import type { SideTalk } from "../../hooks/use-side-talk";
import type { SpeakingStore } from "../../lib/speaking-store";
import { type BackgroundMode } from "../../lib/virtual-background";
import { type ScreenShareQuality } from "../../hooks/use-voice";
import { type TableControls } from "../table-audio-menu";

export interface Sound {
  id: string;
  name: string;
  emoji: string;
  url: string;
  personal?: boolean;
}
/** The slice of the voice hook the stage needs to render and drive a call. */
export interface VoiceApi extends TableControls {
  important: boolean;
  toggleImportant: () => void;
  prioritySpeaker: boolean;
  priorityAllowed: boolean;
  togglePrioritySpeaker: () => void;
  channelId: string | null;
  muted: boolean;
  forcedMute: boolean;
  deafened: boolean;
  /** Stage rooms: this tab's hand is up, and the way to change that. */
  handRaised: boolean;
  toggleHand: () => void;
  /** Stage rooms: put a seat on stage or take it off. Moderator-only. */
  setStageSpeaker: (connectionId: string, allowed: boolean) => void;
  /** Videos this tab stopped receiving (to save data), and the switch for it. */
  hiddenVideo: Record<string, { camera: boolean; screen: boolean }>;
  setVideoHidden: (connectionId: string, which: "camera" | "screen", hidden: boolean) => void;
  speakingStore: SpeakingStore;
  /** `kind` is set for LiveKit streams, whose ids are not the sender's. */
  remoteStreams: Array<{ connectionId: string; stream: MediaStream; kind?: "voice" | "camera" | "screen" | "tts" | "karaoke" }>;
  peerStates: Record<string, string>;
  screenSharing: boolean;
  screenShareAudio?: boolean;
  setScreenShareAudio?: (enabled: boolean) => void;
  hasScreenAudio?: boolean;
  screenAudioMuted?: boolean;
  toggleScreenAudio?: () => void;
  screenQuality: ScreenShareQuality;
  setScreenQuality: (quality: ScreenShareQuality) => void;
  startScreenShare: (quality?: ScreenShareQuality, withAudio?: boolean, film?: boolean) => void | Promise<void>;
  screenFilm?: boolean;
  setScreenFilm?: (film: boolean) => void;
  stopScreenShare: () => void;
  /** Shares a capture card's picture and sound in place of the screen. */
  startCaptureShare?: (choice: CaptureChoice, quality?: ScreenShareQuality) => void | Promise<void>;
  /** What is being shared is a capture card, not the screen. */
  captureSharing?: boolean;
  /** Whether you hear the capture card yourself. */
  captureMonitor?: boolean;
  setCaptureMonitor?: (on: boolean) => void;
  cameraOn: boolean;
  cameraBackground?: BackgroundMode;
  setCameraBackground?: (mode: BackgroundMode) => void;
  cameraBlurAmount?: number;
  setCameraBlurAmount?: (amount: number) => void;
  cameraBackgroundImage?: string;
  setCameraBackgroundImage?: (imageId: string) => void;
  startCamera: () => void | Promise<void>;
  stopCamera: () => void;
  localVideos: Array<{ kind: "camera" | "screen"; stream: MediaStream }>;
  toggleMute: () => void;
  /** Whisper: hold a tile's button to send the mic to that seat only, or tap several. */
  whisperTarget?: string | null;
  whisperRouted?: string[] | null;
  whisperedBy?: Record<string, number>;
  whisperStart?: (connectionId: string) => void;
  whisperEnd?: () => void;
  whisperLatched?: string[];
  whisperLatch?: (connectionId: string) => void;
  whisperStop?: () => void;
  /** Leaning in to someone at the table (lib/side-talk.ts). */
  sideTalk?: SideTalk;
  toggleDeafen: () => void;
  /** Deafen for the length of a mic check, then put back what was there. */
  holdForMicTest?: (active: boolean) => void;
  leave: () => void;
  streamViewers?: string[];
  signalStreamWatch?: (streamerConnectionId: string, watching: boolean) => void;
  latency?: {
    rttMs: number;
    jitterMs: number;
    packetLoss: number;
    quality: "excellent" | "good" | "poor";
  };
  isSfu?: boolean;
  voiceRegion?: string | null;
  voiceRegions?: PublicVoiceRegion[];
  voiceServerHost?: string;
  micSettings?: {
    delayMs?: number;
    mode?: string;
    gainDb?: number;
    autoGain?: boolean;
    sensitivity?: number | "auto";
  };
  setMicSettings?: (settings: { delayMs?: number }) => void;
}
export interface VideoTile {
  key: string;
  stream?: MediaStream;
  watchUrl?: string;
  watchTitle?: string;
  label: string;
  self: boolean;
  mirrored: boolean;
  connecting: boolean;
  /** Remote tiles only: whose video it is and which one, for hiding it. */
  remoteId?: string;
  videoKind?: "camera" | "screen" | "watch";
  /** This viewer stopped receiving it; the sender no longer sends it here. */
  hidden?: boolean;
}