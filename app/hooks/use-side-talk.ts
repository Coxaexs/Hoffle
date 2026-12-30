"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClientEvent, VoiceParticipant } from "@/lib/protocol";
import {
  LEAN_AGAIN_MS,
  LEAN_MS,
  SIDE_TALK_MIN_PEOPLE,
  SIDE_TALK_QUIET_MS,
  TABLE_LEVEL_DEFAULT,
  canSideTalk,
  heardQuietly,
  leaningIn,
  sideTalkWith,
} from "@/lib/side-talk";
import type { SpeakingStore } from "../lib/speaking-store";
import { useNoLean } from "../lib/no-lean";

const LEVEL_KEY = "hoffle-side-table-level";
const LEAN_KEY = "hoffle-lean-key";
const NOBODY: VoiceParticipant[] = [];

function stored(key: string): string {
  try {
    return (typeof window !== "undefined" && window.localStorage.getItem(key)) || "";
  } catch {
    return "";
  }
}
function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Not remembered across restarts.
  }
}
function storedLevel(): number {
  const value = stored(LEVEL_KEY);
  const level = Number(value);
  return value && Number.isFinite(level) ? Math.max(0, Math.min(100, level)) : TABLE_LEVEL_DEFAULT;
}

/**
 * Side talk from this seat (lib/side-talk.ts). The hub holds who is with whom,
 * so everything here is read back from the roster; this only asks for changes,
 * ends what went quiet, and says whose voices to lower.
 */
export function useSideTalk({ channelId, connectionId, stage, seats = NOBODY, send, speakingStore }: {
  channelId: string | null;
  connectionId: string | null;
  /** The room is a stage: everyone is there to hear the same people. */
  stage: boolean;
  seats: VoiceParticipant[] | undefined;
  send: (event: ClientEvent) => unknown;
  speakingStore: SpeakingStore;
}) {
  const refused = useNoLean();
  const me = channelId ? seats.find((seat) => seat.connectionId === connectionId) : undefined;
  const inSideTalk = Boolean(me?.sideTalk);
  const leaningTo = me?.leaningTo ?? null;
  const quiet = useMemo(() => heardQuietly(seats, connectionId), [seats, connectionId]);
  const withPeople = useMemo(() => sideTalkWith(seats, connectionId), [seats, connectionId]);
  // Someone you said may not lean in to you simply does not show.
  const askers = useMemo(
    () => leaningIn(seats, connectionId).filter((seat) => !refused.has(seat.id)),
    [seats, connectionId, refused],
  );
  const people = seats.filter(canSideTalk).length;
  /** Offered at all: a table to lean away from, and a hub that lets this seat. */
  const available = Boolean(me && canSideTalk(me)) && !stage && people >= SIDE_TALK_MIN_PEOPLE;

  const [tableLevel, setTableLevelState] = useState(storedLevel);
  const setTableLevel = useCallback((level: number) => {
    const next = Math.max(0, Math.min(100, Math.round(level)));
    setTableLevelState(next);
    store(LEVEL_KEY, String(next));
  }, []);

  /** When each person was last asked, by user id: the hub refuses to ask again too soon. */
  const asked = useRef(new Map<string, number>());
  /** The last person this seat was with or leaned in to, for the key. */
  const last = useRef<string | null>(null);
  if (withPeople[0]) {
    last.current = withPeople[0].connectionId;
    for (const seat of withPeople) asked.current.delete(seat.id);
  }

  const canLean = useCallback((id: string) => {
    const seat = seats.find((one) => one.connectionId === id);
    return Boolean(seat && canSideTalk(seat) && id !== connectionId);
  }, [seats, connectionId]);
  /** They were asked a moment ago and did not answer. */
  const askedLately = useCallback((id: string) => {
    const seat = seats.find((one) => one.connectionId === id);
    return Boolean(seat && Date.now() - (asked.current.get(seat.id) ?? 0) < LEAN_AGAIN_MS
      && !leaningIn(seats, connectionId).includes(seat));
  }, [seats, connectionId]);
  const lean = useCallback((id: string) => {
    if (!canLean(id) || askedLately(id)) return;
    const seat = seats.find((one) => one.connectionId === id)!;
    if (!leaningIn(seats, connectionId).includes(seat)) asked.current.set(seat.id, Date.now());
    last.current = id;
    send({ t: "side-talk", action: "lean", to: id });
  }, [canLean, askedLately, seats, connectionId, send]);
  const leave = useCallback(() => { send({ t: "side-talk", action: "leave" }); }, [send]);
  /** Takes back a lean nobody has answered, and stays in a side talk if there is one. */
  const unlean = useCallback(() => { send({ t: "side-talk", action: "unlean" }); }, [send]);

  // Nobody leaned back: sit up again.
  const leaningAt = me?.leaningAt;
  useEffect(() => {
    if (!leaningTo) return;
    const timer = window.setTimeout(unlean, LEAN_MS);
    return () => window.clearTimeout(timer);
  }, [leaningTo, leaningAt, unlean]);

  // The talk petered out: back to the table without anyone pressing anything.
  const circle = inSideTalk ? withPeople.map((seat) => seat.connectionId).sort().join(",") : "";
  useEffect(() => {
    if (!circle) return;
    const ids = ["self", ...circle.split(",")];
    const talking = () => ids.some((id) => speakingStore.get().has(id));
    let timer = 0;
    const wait = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => (talking() ? wait() : leave()), SIDE_TALK_QUIET_MS);
    };
    const unsubscribe = speakingStore.subscribe(() => { if (talking()) wait(); });
    wait();
    return () => { window.clearTimeout(timer); unsubscribe(); };
  }, [circle, speakingStore, leave]);

  // The key answers whoever is leaning in, leaves a side talk, or goes back to
  // the last person: one key for the whole thing.
  const [leanKey, setLeanKeyState] = useState(() => stored(LEAN_KEY));
  const setLeanKey = useCallback((code: string) => {
    setLeanKeyState(code);
    store(LEAN_KEY, code);
  }, []);
  const press = useRef(() => {});
  press.current = () => {
    if (askers[0]) lean(askers[0].connectionId);
    else if (inSideTalk || leaningTo) leave();
    else if (available && last.current) lean(last.current);
  };
  useEffect(() => {
    if (!leanKey || !channelId) return;
    const down = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (event.code !== leanKey || event.repeat) return;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      event.preventDefault();
      press.current();
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [leanKey, channelId]);

  const target = leaningTo ? seats.find((seat) => seat.connectionId === leaningTo) : undefined;
  return {
    available,
    /** In a side talk, or leaning in and waiting. */
    away: inSideTalk || Boolean(leaningTo),
    inSideTalk,
    withPeople,
    target,
    askers,
    quiet,
    tableLevel,
    setTableLevel,
    canLean,
    askedLately,
    lean,
    unlean,
    leave,
    leanKey,
    setLeanKey,
  };
}

export type SideTalk = ReturnType<typeof useSideTalk>;
