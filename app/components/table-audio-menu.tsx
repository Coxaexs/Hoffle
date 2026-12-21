"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { AudioLines, Compass, Crown, Headphones, RotateCcw, Settings2, Volume2, VolumeX, X } from "lucide-react";
import type { VoiceParticipant } from "@/lib/protocol";
import { clampToMap, MAP_BOUNDS, MAP_SELF, personalTableLayout, type MapPoint } from "../lib/spatial-audio";
import { useSpeaking, type SpeakingStore } from "../lib/speaking-store";
import type { HeadTrackingStatus } from "../lib/head-tracking";
import { Avatar } from "./avatar";
import { tNow } from "../lib/i18n-context";

export interface TableControls {
  tableMode: boolean;
  setTableMode: (enabled: boolean) => void;
  tableHostId: string;
  setTableHostId: (id: string) => void;
  tableSeatOrder: string[];
  tableSeatPositions: Record<string, MapPoint>;
  setTableSeatPositions: (positions: Record<string, MapPoint>) => void;
  tableSelfPosition: MapPoint;
  setTableSelfPosition: (position: MapPoint) => void;
  speakingStore: SpeakingStore;
  headTracking: boolean;
  setHeadTracking: (enabled: boolean) => void;
  headTrackingOffered: boolean;
  airpodsOffered: boolean;
  headTrackingSource: "airpods" | "webcam";
  setHeadTrackingSource: (source: "airpods" | "webcam") => void;
  spatialOutput: "headphones" | "speakers";
  setSpatialOutput: (output: "headphones" | "speakers") => void;
  headTrackingStatus: { status: HeadTrackingStatus; live: boolean };
  recenterHead: () => void;
}

/** Head tracking can be wanted, unavailable, waiting for poses, or actually running. */
export function headTrackingHint({ headTracking, headTrackingStatus, headTrackingSource, airpodsOffered }: Pick<TableControls, "headTracking" | "headTrackingStatus" | "headTrackingSource" | "airpodsOffered">): string {
  const webcam = headTrackingSource === "webcam";
  if (!headTracking) return webcam
    ? tNow("tableAudio.ht.webcamOff")
    : tNow("tableAudio.ht.airpodsOff");
  if (headTrackingStatus.status === "denied") return webcam
    ? tNow("tableAudio.ht.webcamDenied")
    : tNow("tableAudio.ht.airpodsDenied");
  if (!webcam && !airpodsOffered) return tNow("tableAudio.ht.airpodsNeedApp");
  if (headTrackingStatus.status === "unsupported") return webcam
    ? tNow("tableAudio.ht.webcamUnsupported")
    : tNow("tableAudio.ht.airpodsUnsupported");
  if (!headTrackingStatus.live) return webcam ? tNow("tableAudio.ht.webcamWaiting") : tNow("tableAudio.ht.airpodsWaiting");
  return tNow("tableAudio.ht.live");
}

/** One arrow press on a focused person, in map units. */
const NUDGE = 0.08;

const place = ({ x, y }: MapPoint) => ({ left: `${50 + x / MAP_BOUNDS.x * 50}%`, top: `${50 + y / MAP_BOUNDS.y * 50}%` });
const percent = ({ x, y }: MapPoint) => ({ x: 50 + x / MAP_BOUNDS.x * 50, y: 50 + y / MAP_BOUNDS.y * 50 });

export function TableAudioMenu({ participants, listenerId, controls, onClose }: {
  participants: VoiceParticipant[];
  listenerId: string | null;
  controls: TableControls;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const map = useRef<HTMLDivElement>(null);
  /** The pointer's offset from the dragged person's centre, so a grab doesn't jump. */
  const drag = useRef<{ id: string; pointer: number; offset: MapPoint } | null>(null);
  const [dragging, setDragging] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const speaking = useSpeaking(controls.speakingStore);
  const people = participants.filter((p) => !p.bot && !p.recorder);
  const me = people.find((p) => p.connectionId === listenerId);
  const remotes = people.filter((p) => p.connectionId !== listenerId);
  const self = controls.tableSelfPosition;
  const seats = personalTableLayout(controls.tableSeatOrder, controls.tableHostId, controls.tableSeatPositions, self);
  const nodes = [
    ...remotes.flatMap((person) => {
      const seat = seats.get(person.connectionId);
      return seat ? [{ id: person.connectionId, person, at: seat.at, gain: seat.gain as number | null }] : [];
    }),
    { id: "self", person: me, at: self, gain: null },
  ];

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const move = (id: string, to: MapPoint) => {
    const at = clampToMap(to);
    if (id === "self") controls.setTableSelfPosition(at);
    else controls.setTableSeatPositions({ ...controls.tableSeatPositions, [id]: at });
    // Moving someone means you want to hear it.
    if (!controls.tableMode) controls.setTableMode(true);
  };

  const pointerAt = (event: PointerEvent): MapPoint | null => {
    const rect = map.current?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return null;
    return {
      x: ((event.clientX - rect.left) / rect.width * 2 - 1) * MAP_BOUNDS.x,
      y: ((event.clientY - rect.top) / rect.height * 2 - 1) * MAP_BOUNDS.y,
    };
  };

  const grab = (id: string, at: MapPoint) => (event: PointerEvent<HTMLButtonElement>) => {
    const pointer = pointerAt(event);
    if (!pointer || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, pointer: event.pointerId, offset: { x: pointer.x - at.x, y: pointer.y - at.y } };
    setDragging(id);
  };
  const dragTo = (event: PointerEvent) => {
    const held = drag.current;
    const pointer = held?.pointer === event.pointerId ? pointerAt(event) : null;
    if (held && pointer) move(held.id, { x: pointer.x - held.offset.x, y: pointer.y - held.offset.y });
  };
  const release = () => { drag.current = null; setDragging(""); };

  const nudge = (id: string, at: MapPoint) => (event: KeyboardEvent) => {
    const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[event.key];
    if (!step) return;
    event.preventDefault();
    move(id, { x: at.x + step[0] * NUDGE, y: at.y + step[1] * NUDGE });
  };

  const reset = () => { controls.setTableSeatPositions({}); controls.setTableSelfPosition(MAP_SELF); };
  const mine = percent(self);

  return (
    <dialog ref={dialog} className="table-audio-dialog" aria-labelledby="table-audio-title"
      onCancel={onClose} onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
      }}>
      <header className="table-audio-header">
        <div className="table-audio-icon"><AudioLines size={22} /></div>
        <div className="table-heading">
          <h2 id="table-audio-title">{tNow("tableAudio.spatialAudio")}</h2>
          <small>{people.length === 1 ? tNow("tableAudio.onePerson") : tNow("tableAudio.people", { count: people.length })}</small>
        </div>
        <button type="button" className={`table-power ${controls.tableMode ? "active" : ""}`}
          role="switch" aria-checked={controls.tableMode} aria-label={tNow("tableAudio.spatialAudio")}
          onClick={() => controls.setTableMode(!controls.tableMode)}>
          {controls.tableMode ? <Volume2 size={16} /> : <VolumeX size={16} />}
          <span>{controls.tableMode ? tNow("tableAudio.turnOff") : tNow("tableAudio.turnOn")}</span>
        </button>
        <button type="button" className="table-icon-button" onClick={() => setSettingsOpen(!settingsOpen)}
          aria-expanded={settingsOpen} aria-label={tNow("tableAudio.settingsAria")} title={tNow("tableAudio.settingsAria")}><Settings2 size={18} /></button>
        <button type="button" className="table-icon-button" onClick={onClose} aria-label={tNow("tableAudio.closeAria")}><X size={18} /></button>
      </header>

      {settingsOpen && <div className="table-editor">
        <label className="table-field" htmlFor="table-output"><span><Headphones size={16} /> {tNow("tableAudio.listeningOn")}</span>
          <select id="table-output" value={controls.spatialOutput}
            onChange={(event) => controls.setSpatialOutput(event.target.value === "speakers" ? "speakers" : "headphones")}>
            <option value="headphones">{tNow("tableAudio.headphones")}</option>
            <option value="speakers">{tNow("tableAudio.speakers")}</option>
          </select>
          <small>{tNow("tableAudio.outputHint")}</small>
        </label>

        <label className="table-field" htmlFor="table-dm"><span><Crown size={16} /> {tNow("tableAudio.dm")}</span>
          <select id="table-dm" value={people.some((p) => p.connectionId === controls.tableHostId) ? controls.tableHostId : ""}
            onChange={(event) => {
              // A new DM takes the seat across from you, wherever they had been dragged.
              const rest = { ...controls.tableSeatPositions };
              delete rest[event.target.value];
              controls.setTableSeatPositions(rest);
              controls.setTableHostId(event.target.value);
            }}>
            <option value="">{tNow("tableAudio.noDm")}</option>
            {people.map((p) => <option key={p.connectionId} value={p.connectionId}>{p.displayName}{p.connectionId === listenerId ? tNow("tableAudio.youSuffix") : ""}</option>)}
          </select>
          <small>{tNow("tableAudio.dmHint")}</small>
        </label>

        {controls.headTrackingOffered && <section className="table-head-tracking">
          <label>
            <input type="checkbox" checked={controls.headTracking}
              onChange={(event) => controls.setHeadTracking(event.target.checked)} />
            {tNow("tableAudio.followHead")}
          </label>
          <select aria-label={tNow("tableAudio.htSourceAria")} value={controls.headTrackingSource}
            onChange={(event) => controls.setHeadTrackingSource(event.target.value === "webcam" ? "webcam" : "airpods")}>
            <option value="airpods">{tNow("tableAudio.airpodsOption")}</option>
            <option value="webcam">{tNow("tableAudio.webcamOption")}</option>
          </select>
          <small>{headTrackingHint(controls)}</small>
          {controls.headTracking && controls.headTrackingStatus.live && (
            <button type="button" className="table-reset" onClick={controls.recenterHead}>
              <Compass size={15} /> {tNow("tableAudio.faceForward")}
            </button>
          )}
        </section>}
      </div>}

      <div ref={map} className={`table-map ${controls.tableMode ? "" : "off"}`} role="group" aria-label={tNow("tableAudio.previewAria")}>
        <svg className="table-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {nodes.filter((node) => node.id !== "self").map((node) => {
            const to = percent(node.at);
            return <line key={node.id} x1={mine.x} y1={mine.y} x2={to.x} y2={to.y} vectorEffect="non-scaling-stroke" />;
          })}
        </svg>
        <span className="table-centre" aria-hidden="true">{tNow("tableAudio.centre")}</span>
        {nodes.map(({ id, person, at, gain }) => {
          const name = id === "self" ? tNow("chat.overlay.you") : person!.displayName;
          const level = gain === null ? "" : `${Math.round(gain * 100)}%`;
          const isDM = controls.tableHostId === (id === "self" ? listenerId : id);
          return (
            <button type="button" key={id}
              className={`table-node${id === "self" ? " self" : ""}${dragging === id ? " dragging" : ""}${person && speaking.has(person.connectionId) ? " speaking" : ""}`}
              style={place(at)}
              onPointerDown={grab(id, at)} onPointerMove={dragTo} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
              onKeyDown={nudge(id, at)}
              aria-label={id === "self" ? tNow("tableAudio.moveSelfAria") : tNow("tableAudio.moveAria", { name, level })}>
              <span className="table-node-face">
                {person ? <Avatar className="table-avatar" avatar={person.avatar} avatarUrl={person.avatarUrl} color={person.color} />
                  : <span className="table-avatar"><Headphones size={20} /></span>}
                {level && <span className="table-level">{level}</span>}
              </span>
              <span className="table-node-name">{isDM && <Crown size={10} />}{name}</span>
            </button>
          );
        })}
        {!remotes.length && <span className="table-empty">{tNow("tableAudio.emptySeats")}</span>}
      </div>

      <footer className="table-audio-footer">
        <span className={`table-status ${controls.tableMode ? "on" : ""}`} role="status">{controls.tableMode ? tNow("tableAudio.statusOn") : tNow("tableAudio.statusOff")}</span>
        <span className="table-hint">{tNow("tableAudio.dragHint")}</span>
        <button type="button" className="table-reset" onClick={reset}><RotateCcw size={14} /> {tNow("tableAudio.resetSeating")}</button>
      </footer>
    </dialog>
  );
}
