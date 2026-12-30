"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { VoiceParticipant } from "@/lib/protocol";
import { tableCutoff, tableGain } from "@/lib/side-talk";
import { SpatialAudioPlayback, personalTableLayout, turnedSeat, type MapPoint, type RoomShapeName } from "../lib/spatial-audio";
import type { HeardFrom } from "../lib/living-room";
import { HEAD_RECENTER_EVENT, HeadTracker, type HeadTrackingStatus } from "../lib/head-tracking";
import { WebcamHeadTracker } from "../lib/webcam-head-tracking";
import type { SpeakingStore } from "../lib/speaking-store";
import { PRIORITY_DUCK, talkingPriorityKey } from "../lib/priority-speaker";
import { setHeardEq, setKaraokeTap, setMusicOutputLatency, setMusicStream } from "../lib/music-tap";
import { useMusicEq } from "../lib/winamp-eq-store";

/** How fast a voice moves to and from table level in a side talk: the whole way in this many ms. */
const SIDE_FADE_MS = 900;
const NOBODY: ReadonlySet<string> = new Set();

export function RemoteVoiceAudio({ streams, participants, listenerId, enabled, hostId, seatOrder, seatPositions, selfPosition, deafened, headTracking, headTrackingSource = "airpods", headphones = true, onHeadTracking, preferenceFor, streamPreferenceFor, livingRoom = null, tv = null, roomShape = "table", spatialOff = false, speakingStore, audibleSongs = "", quiet = NOBODY, quietLevel = 1, turned = false }: {
  streams: Array<{ connectionId: string; stream: MediaStream; kind?: "voice" | "camera" | "screen" | "tts" | "karaoke" }>;
  participants: VoiceParticipant[];
  listenerId: string | null;
  enabled: boolean;
  hostId: string;
  seatOrder: string[];
  seatPositions: Record<string, MapPoint>;
  selfPosition: MapPoint;
  deafened: boolean;
  headTracking: boolean;
  headTrackingSource?: "airpods" | "webcam";
  headphones?: boolean;
  onHeadTracking?: (status: HeadTrackingStatus, live: boolean) => void;
  preferenceFor: (userId: string) => { volume: number; muted: boolean };
  streamPreferenceFor?: (streamId: string, userId?: string) => { volume: number; muted: boolean };
  /** While the living room is open, where each voice is relative to you replaces the table. */
  livingRoom?: Map<string, HeardFrom> | null;
  /** Living room: the music bot plays from the TV, heard from here. */
  tv?: HeardFrom | null;
  /** Which room's reverb to use: the table's, or the Living Room theme's. */
  roomShape?: RoomShapeName;
  /** The Living Room's "spatial voices" switch is off: play everything flat, table mode included. */
  spatialOff?: boolean;
  /** Who is talking, so a Priority Speaker can lower everyone else. */
  speakingStore?: SpeakingStore;
  /** Side talk: whose voices are turned down for you, and how loud that is (0 to 1). */
  quiet?: ReadonlySet<string>;
  quietLevel?: number;
  /** You are turned to someone: on headphones those voices come from beside and behind you. */
  turned?: boolean;
  /** Connections whose karaoke song has had sound in the last few seconds (comma-joined). */
  audibleSongs?: string;
}) {
  // A string, so this re-renders only when a Priority Speaker starts or stops,
  // not on every 200 ms change in who is talking.
  const subscribe = useCallback(
    (listener: () => void) => speakingStore?.subscribe(listener) ?? (() => undefined),
    [speakingStore],
  );
  const talkingPriority = useSyncExternalStore(
    subscribe,
    () => (speakingStore ? talkingPriorityKey(participants, speakingStore.get()) : ""),
    () => "",
  );
  // The Winamp theme's equalizer, on the music bot only.
  const musicEq = useMusicEq();
  const playback = useRef<SpatialAudioPlayback | null>(null);
  // Voices drift down and round instead of jumping: how loud and how far round
  // each one is now, and a counter that brings the effect below back until all
  // have arrived.
  const levels = useRef(new Map<string, { level: number; turn: number }>());
  const levelsAt = useRef(0);
  const [fade, setFade] = useState(0);
  const status = useRef(onHeadTracking);
  status.current = onHeadTracking;
  useEffect(() => {
    playback.current = new SpatialAudioPlayback();
    playback.current.onTapChange = setKaraokeTap;
    // How late the song reaches your ears, for lining your singing up with it.
    setMusicOutputLatency(() => playback.current?.outputLatency() ?? null);
    return () => { setMusicOutputLatency(null); setKaraokeTap(null); playback.current?.dispose(); playback.current = null; };
  }, []);
  // Poses arrive tens of times a second, so they go straight to the audio graph
  // rather than through React state.
  useEffect(() => {
    if (!enabled || !headTracking) return;
    const Tracker = headTrackingSource === "webcam" ? WebcamHeadTracker : HeadTracker;
    const tracker = new Tracker(
      (pose) => playback.current?.setHeadPose(pose),
      (available, live) => status.current?.(available, live),
    );
    const recenter = () => tracker.recenter();
    window.addEventListener(HEAD_RECENTER_EVENT, recenter);
    void tracker.start();
    return () => {
      window.removeEventListener(HEAD_RECENTER_EVENT, recenter);
      tracker.stop();
      playback.current?.setHeadPose(null);
    };
  }, [enabled, headTracking, headTrackingSource]);
  useEffect(() => { playback.current?.setHeadphones(headphones); }, [headphones]);
  useEffect(() => { playback.current?.setRoomShape(roomShape); }, [roomShape]);
  // The music bot's own stream, for what dances to it (the Winamp analyser, the club's Winamp wall).
  useEffect(() => {
    const person = participants.find((p) => p.bot && p.id === "bot:music");
    const music = person && streams.find(({ connectionId, stream, kind }) => connectionId === person.connectionId && kind !== "screen"
      && stream.getAudioTracks().length > 0 && stream.getVideoTracks().length === 0 && stream.id !== person.screenStreamId);
    setMusicStream(music ? music.stream : null);
  }, [streams, participants]);
  useEffect(() => () => setMusicStream(null), []);
  useEffect(() => { setHeardEq(musicEq && musicEq.slice(1)); }, [musicEq]);
  useEffect(() => {
    const seats = personalTableLayout(seatOrder, hostId, seatPositions, selfPosition);
    const priority = new Set(talkingPriority ? talkingPriority.split(",") : []);
    // Karaoke: the lead singer sends the song on a track of its own, in time
    // with their voice. Only while that track is really here does it replace
    // the bot for us; anything else (no lead, a stale flag, a track that never
    // came) leaves the bot playing. The singer keeps the bot's, to sing to.
    const lead = participants.find((p) => p.karaokeLead && !p.muted && !p.deafened && !p.serverMuted);
    const leadSong = lead && lead.connectionId !== listenerId && audibleSongs.split(",").includes(lead.connectionId)
      ? streams.find((s) => s.connectionId === lead.connectionId && s.kind === "karaoke"
        && s.stream.getAudioTracks().some((track) => track.readyState === "live"))
      : undefined;
    // We are the lead: the bot's song, as we hear it, goes out on our song track.
    const leadHere = Boolean(participants.find((p) => p.connectionId === listenerId)?.karaokeLead);
    const botPref = preferenceFor("bot:music");
    const now = performance.now();
    // Only time spent fading counts; the first step after a quiet spell is a small one.
    const step = (levelsAt.current ? now - levelsAt.current : 40) / SIDE_FADE_MS;
    let fading = false;
    const towards = (from: number, target: number): number => {
      if (Math.abs(target - from) <= step) return target;
      fading = true;
      return from + Math.sign(target - from) * step;
    };
    const reached = new Map<string, { level: number; turn: number }>();
    /** Someone with a voice in both their mic and typed speech moves once per run. */
    const sideOf = (id: string) => {
      const known = reached.get(id);
      if (known) return known;
      const from = levels.current.get(id) ?? { level: 1, turn: 0 };
      const back = quiet.has(id) && !priority.has(id);
      const side = {
        level: towards(from.level, back ? quietLevel : 1),
        // The Living Room and speakers already put people where they are.
        turn: towards(from.turn, back && turned && headphones && !spatialOff && !livingRoom ? 1 : 0),
      };
      reached.set(id, side);
      return side;
    };
    const spatial = !spatialOff && (enabled || Boolean(livingRoom)) || Boolean(tv);
    let anyTurned = false;
    const inputs = streams.filter(({ stream }) => stream.getAudioTracks().length > 0).map(({ connectionId, stream, kind }) => {
      const person = participants.find((p) => p.connectionId === connectionId);
      const pref = person ? preferenceFor(person.id) : { volume: 1, muted: false };
      const isScreen = kind
        ? kind === "screen"
        : stream.id === person?.screenStreamId || stream.getVideoTracks().length > 0;
      const song = kind === "karaoke";
      const voice = person && !person.bot && !person.recorder && !isScreen && !song;
      const music = Boolean(person?.bot && person.id === "bot:music" && !isScreen);
      // A lead's song is the room's music: it plays from where the music does.
      const placed = music || song ? tv ?? undefined : spatialOff ? undefined : livingRoom?.get(connectionId);
      const tableSeat = !spatialOff && (voice || (kind === "tts" && person)) ? seats.get(connectionId) : undefined;
      const side = (voice && !person?.important) || (kind === "tts" && person) ? sideOf(connectionId) : { level: 1, turn: 0 };
      if (side.turn > 0) anyTurned = true;
      const seat = side.turn > 0 && !placed
        ? { ...turnedSeat(seatOrder.indexOf(connectionId), enabled && tableSeat ? tableSeat : null, side.turn), attenuation: 1, privacy: 1, cutoff: undefined, wet: undefined }
        // Without table audio only the voices behind you are placed; the rest play as always.
        : !spatial && !person?.important ? undefined
        : placed && (music || voice || (kind === "tts" && person))
        ? { pan: placed.pan, ...placed.seat, attenuation: placed.attenuation, privacy: placed.privacy, cutoff: placed.cutoff, wet: placed.wet }
        : tableSeat && { ...tableSeat, attenuation: 1, privacy: 1, cutoff: undefined, wet: undefined };

      let volume = pref.volume;
      let muted = deafened || pref.muted || Boolean(person?.muted || person?.serverMuted) || (music && Boolean(leadSong));
      // The song goes by the bot's slider, and only the lead's plays.
      if (song) {
        volume = botPref.volume;
        muted = deafened || botPref.muted || stream !== leadSong?.stream;
      }
      // /say speech is typed, so a muted mic does not silence it; a server mute does.
      if (kind === "tts") muted = deafened || pref.muted || Boolean(person?.serverMuted);

      if (isScreen) {
        const streamPref = streamPreferenceFor ? streamPreferenceFor(stream.id, person?.id) : null;
        volume = streamPref ? streamPref.volume : 1;
        // Screenshare audio stays audible even when the streamer mutes their microphone!
        // It only mutes if the watcher is deafened, the watcher muted this stream, or the audio tracks are disabled.
        const tracksDisabled = !stream.getAudioTracks().some((t) => t.enabled);
        muted = deafened || Boolean(streamPref?.muted) || tracksDisabled;
      }
      // Table mode: closer on the map is louder. An important voice keeps its level.
      if (enabled && !placed && tableSeat && !person?.important) volume *= tableSeat.gain;
      // Everyone but the Priority Speakers themselves steps back while they talk.
      if (priority.size && !priority.has(connectionId)) volume *= PRIORITY_DUCK;

      // Side talk: the rest of the table is further away, their typed speech too.
      let cutoff = seat?.cutoff;
      // The filter stays until the voice is back in place too: taking it out rebuilds the path.
      if (side.level < 1 || side.turn > 0) {
        volume *= tableGain(side.level);
        cutoff = Math.min(cutoff ?? Infinity, tableCutoff(side.level));
      }

      return {
        key: `${connectionId}:${stream.id}`, stream,
        important: Boolean(voice && person?.important && !person?.muted && !person?.serverMuted),
        volume,
        muted,
        pan: seat ? seat.pan ?? null : null,
        seat: seat ? { x: seat.x, y: seat.y, z: seat.z } : null,
        attenuation: seat?.attenuation,
        hrtfAttenuation: seat?.privacy,
        cutoff,
        wet: seat?.wet,
        eq: music || song ? musicEq : null,
        tap: music && leadHere,
      };
    });
    playback.current?.update(inputs, spatial || anyTurned);
    setKaraokeTap(leadHere ? playback.current?.tapStream() ?? null : null);
    levels.current = reached;
    levelsAt.current = fading ? now : 0;
    if (!fading) return;
    const timer = window.setTimeout(() => setFade((n) => n + 1), 40);
    return () => window.clearTimeout(timer);
  }, [fade, quiet, quietLevel, turned, headphones, streams, participants, listenerId, enabled, hostId, seatOrder, seatPositions, selfPosition, deafened, preferenceFor, streamPreferenceFor, livingRoom, tv, spatialOff, talkingPriority, musicEq, audibleSongs]);
  return null;
}
