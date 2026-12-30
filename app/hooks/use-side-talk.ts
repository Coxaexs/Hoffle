"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClientEvent, VoiceParticipant } from "@/lib/protocol";
import {
  LEAN_AGAIN_MS,
  LEAN_MS,
  MURMUR_LEVEL_DEFAULT,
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
const MURMUR_KEY = "hoffle-side-murmur-level";
const LEAN_KEY = "hoffle-lean-key";
/** How long "they gathered the table" stays up. */
const GATHERED_MS = 6_000;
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
/** A level in percent, remembered on this device. */
function useLevel(key: string, usual: number): [number, (level: number) => void] {
  const [level, setLevel] = useState(() => {
    const value = stored(key);
    return value && Number.isFinite(Number(value)) ? Math.max(0, Math.min(100, Number(value))) : usual;
  });
  const change = useCallback((to: number) => {
    const next = Math.max(0, Math.min(100, Math.round(to)));
    setLevel(next);
    store(key, String(next));
  }, [key]);
  return [level, change];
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
  const withPeople = useMemo(() => sideTalkWith(seats, connectionId), [seats, connectionId]);
  const quiet = useMemo(() => {
    const ids = heardQuietly(seats, connectionId);
    // Anyone may join a side talk, but someone you keep from leaning in to you
    // does not come any closer by walking into yours.
    for (const seat of withPeople) if (refused.has(seat.id)) ids.add(seat.connectionId);
    return ids;
  }, [seats, connectionId, withPeople, refused]);
  // Someone you said may not lean in to you simply does not show.
  const askers = useMemo(
    () => leaningIn(seats, connectionId).filter((seat) => !refused.has(seat.id)),
    [seats, connectionId, refused],
  );
  const people = seats.filter(canSideTalk).length;
  /** Offered at all: a table to lean away from, and a hub that lets this seat. */
  const available = Boolean(me && canSideTalk(me)) && !stage && people >= SIDE_TALK_MIN_PEOPLE;

  const [tableLevel, setTableLevel] = useLevel(LEVEL_KEY, TABLE_LEVEL_DEFAULT);
  const [murmurLevel, setMurmurLevel] = useLevel(MURMUR_KEY, MURMUR_LEVEL_DEFAULT);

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
  /** They were asked a moment ago and did not answer. A side talk is open, so nobody in one is asked. */
  const askedLately = useCallback((id: string) => {
    const seat = seats.find((one) => one.connectionId === id);
    return Boolean(seat && !seat.sideTalk && Date.now() - (asked.current.get(seat.id) ?? 0) < LEAN_AGAIN_MS
      && !leaningIn(seats, connectionId).includes(seat));
  }, [seats, connectionId]);
  const lean = useCallback((id: string) => {
    if (!canLean(id) || askedLately(id)) return;
    const seat = seats.find((one) => one.connectionId === id)!;
    if (!seat.sideTalk && !leaningIn(seats, connectionId).includes(seat)) asked.current.set(seat.id, Date.now());
    last.current = id;
    send({ t: "side-talk", action: "lean", to: id });
  }, [canLean, askedLately, seats, connectionId, send]);
  const leave = useCallback(() => { send({ t: "side-talk", action: "leave" }); }, [send]);
  /** Takes back a lean nobody has answered, and stays in a side talk if there is one. */
  /** Calls everyone back to the table; the hub checks this seat may. */
  const gather = useCallback(() => { send({ t: "side-talk", action: "gather" }); }, [send]);
  const unlean = useCallback(() => { send({ t: "side-talk", action: "unlean" }); }, [send]);

  // Nobody leaned back: sit up again.
  const leaningAt = me?.leaningAt;
  useEffect(() => {
    if (!leaningTo) return;
    const timer = window.setTimeout(unlean, LEAN_MS);
    return () => window.clearTimeout(timer);
  }, [leaningTo, leaningAt, unlean]);

  // Whoever runs the table called everyone back: say so to the people it ended for.
  const [gatheredBy, setGatheredBy] = useState("");
  const caller = seats.reduce<VoiceParticipant | undefined>((last, seat) => ((seat.gatheredAt ?? 0) > (last?.gatheredAt ?? 0) ? seat : last), undefined);
  const gatheredAt = caller?.gatheredAt ?? 0;
  const callerName = caller && caller !== me ? caller.displayName : "";
  const lastGather = useRef<{ room: string; at: number } | null>(null);
  const wasAway = useRef(false);
  const room = me ? channelId : null;
  useEffect(() => {
    const before = lastGather.current;
    if (!room) { lastGather.current = null; return; }
    if (before?.room === room && gatheredAt <= before.at) return;
    lastGather.current = { room, at: gatheredAt };
    if (before?.room === room && wasAway.current && callerName) setGatheredBy(callerName);
  }, [room, gatheredAt, callerName]);
  const away = inSideTalk || Boolean(leaningTo);
  // After the effect above, which asks what this was before the table was gathered.
  useEffect(() => { wasAway.current = away; }, [away]);
  useEffect(() => {
    if (!gatheredBy) return;
    const timer = window.setTimeout(() => setGatheredBy(""), GATHERED_MS);
    return () => window.clearTimeout(timer);
  }, [gatheredBy]);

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
    away,
    inSideTalk,
    withPeople,
    target,
    askers,
    quiet,
    /** How loud those in `quiet` are, in percent: the table from a side talk, or a side talk from the table. */
    quietLevel: away ? tableLevel : murmurLevel,
    tableLevel,
    setTableLevel,
    murmurLevel,
    setMurmurLevel,
    /** People in side talks, for whoever runs the table and may call them back. */
    canGather: me?.runsTable ? seats.filter((seat) => seat.sideTalk) : NOBODY,
    gather,
    /** Who just called this seat back to the table. */
    gatheredBy: away ? "" : gatheredBy,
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
