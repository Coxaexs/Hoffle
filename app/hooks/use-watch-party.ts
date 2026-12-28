import { useMemo, useRef } from "react";
import {
  WATCH_HELPERS_MAX,
  mayControlWatch,
  mayManageWatch,
  watchHostHere,
  watchPosition,
  type QueueOp,
  type WatchActor,
  type WatchControl,
  type WatchPlayerReport,
  type WatchQueue,
  type WatchState,
} from "@/lib/lounge-shared";
import { moderatesWatch } from "@/lib/permissions";
import type { VoiceParticipant } from "@/lib/protocol";
import { tuneInChanged, tunedWatch, watchTileKey } from "../lib/tune-in";
import { watchPrefs } from "../lib/watch-prefs";
import type { LivingRoom } from "./use-living-room";

export type WatchStart = Omit<WatchState, "at" | "by">;

/** The film in your call: what is on, what you may do with it, and how to do it. */
export interface WatchParty {
  roomId: string | null;
  watch: WatchState | null;
  queue: WatchQueue | null;
  hubNow: () => number;
  /** You may play, pause, seek, change and stop it. */
  mayControl: boolean;
  /** You may choose who else can. */
  mayManage: boolean;
  /** Its host is in the call; without them it is everyone's. */
  hostHere: boolean;
  /** The other people in the call, who can be given the controls. */
  people: Array<{ id: string; name: string }>;
  /** Puts a film on for the room, with your usual choice of who has the controls, and tunes you in. */
  start: (film: WatchStart) => void;
  setPaused: (paused: boolean) => void;
  seek: (position: number) => void;
  setQuality: (quality: WatchState["quality"]) => void;
  stop: () => void;
  setControl: (control: WatchControl) => void;
  toggleHelper: (userId: string) => void;
  sendQueue: (op: QueueOp) => void;
  /** This player has a picture, or has run dry: the film's clock waits for the first one (applyPlayerReport). */
  report: (report: WatchPlayerReport) => void;
  /** This player reached the end: ask for the next film in the queue. */
  ended: () => void;
}

/** Asking the hub for the next film again before this long is pointless. */
const ASK_AGAIN_MS = 5000;

export function useWatchParty({ room, participants, userId, permissions, hubNow }: {
  room: LivingRoom;
  participants: VoiceParticipant[];
  userId: string | null;
  /** What this person may do in the server the call is in. */
  permissions: number;
  hubNow: () => number;
}): WatchParty {
  const { watch, queue } = room.shared;
  const { setShared, roomId } = room;
  const people = useMemo(() => {
    const names = new Map<string, string>();
    for (const person of participants) {
      if (!person.bot && !person.recorder) names.set(person.id, person.displayName);
    }
    return [...names].map(([id, name]) => ({ id, name }));
  }, [participants]);
  const askedNext = useRef({ key: "", at: 0 });

  return useMemo<WatchParty>(() => {
    const roomUserIds = people.map((person) => person.id);
    // The hub decides; this only shows the right controls.
    const actor: WatchActor = { userId: userId ?? "", moderator: moderatesWatch(permissions), roomUserIds };
    const change = (next: Partial<WatchState>) => {
      if (!watch) return;
      setShared("watch", { url: watch.url, title: watch.title, position: watchPosition(watch, hubNow()), paused: watch.paused, ...next });
    };
    return {
      roomId,
      watch,
      queue,
      hubNow,
      mayControl: mayControlWatch(watch, actor),
      mayManage: mayManageWatch(watch, actor),
      hostHere: Boolean(watch && watchHostHere(watch, roomUserIds)),
      people: people.filter((person) => person.id !== watch?.hostId),
      start: (film) => {
        if (roomId) {
          tunedWatch.add(watchTileKey(roomId));
          tuneInChanged();
        }
        setShared("watch", { control: watchPrefs().control, ...film });
      },
      setPaused: (paused) => change({ paused }),
      seek: (position) => change({ position: Math.max(0, position) }),
      setQuality: (quality) => change({ quality }),
      stop: () => setShared("watch", null),
      setControl: (control) => setShared("watchcontrol", { control }),
      toggleHelper: (id) => {
        const helpers = watch?.helpers ?? [];
        setShared("watchcontrol", {
          helpers: helpers.includes(id) ? helpers.filter((helper) => helper !== id) : [...helpers, id].slice(-WATCH_HELPERS_MAX),
        });
      },
      sendQueue: (op) => setShared("queue", op),
      report: (report) => setShared("watchplayer", report),
      ended: () => {
        const top = queue?.films[0];
        if (!watch || !top) return;
        const key = `${watch.session ?? watch.url}|${top.id}`;
        const now = Date.now();
        if (askedNext.current.key === key && now - askedNext.current.at < ASK_AGAIN_MS) return;
        askedNext.current = { key, at: now };
        setShared("queue", { op: "next", from: watch.url });
      },
    };
  }, [watch, queue, roomId, setShared, people, userId, permissions, hubNow]);
}
