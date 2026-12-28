"use client";

import type { WatchParty } from "../hooks/use-watch-party";
import { LOUNGE_PANEL_CSS, WatchPanel } from "./lounge-panels";
import "../watch-party.css";

/** The film picker and queue over the voice stage: the living room's panel, without having to be in there. */
export function WatchDock({ party, roomSize, channelId, myUserId, onStarted, onClose }: {
  party: WatchParty;
  roomSize: number;
  channelId: string | null;
  myUserId: string | null;
  onStarted: () => void;
  onClose: () => void;
}) {
  return (
    <div className="watch-dock">
      <style>{LOUNGE_PANEL_CSS}</style>
      <WatchPanel party={party} roomSize={roomSize} channelId={channelId} myUserId={myUserId} onStarted={onStarted} onClose={onClose} />
    </div>
  );
}
