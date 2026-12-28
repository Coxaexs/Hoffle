"use client";

import type { WatchParty } from "../hooks/use-watch-party";
import { FloatingScreenPreview } from "./floating-screen-preview";
import { WatchSurface } from "./voice-stage/tiles";
import { WatchBar } from "./watch-bar";

/** The film in a small window you can drag around, while you are in another channel. */
export function WatchPopup({ party, channelName, viewers, volume, muted, deafened, onVolume, onToggleMute, onOpen, onClose }: {
  party: WatchParty;
  channelName: string;
  viewers: Array<{ id?: string; displayName: string }>;
  /** 0..100 */
  volume: number;
  muted: boolean;
  deafened: boolean;
  onVolume: (volume: number) => void;
  onToggleMute: () => void;
  onOpen: () => void;
  onClose: () => void;
}) {
  const { watch } = party;
  if (!watch?.url) return null;
  return (
    <FloatingScreenPreview
      channelName={channelName}
      streamerName={watch.title}
      viewerCount={viewers.length}
      viewers={viewers}
      volume={volume}
      muted={muted}
      onVolumeChange={onVolume}
      onToggleMute={onToggleMute}
      onMaximize={onOpen}
      onClose={onClose}
      size={{ width: 356, height: 200 }}
      positionKey="huddle_watch_popup_pos"
      className="is-film"
      media={(
        <WatchSurface
          url={watch.url}
          state={watch}
          hubNow={party.hubNow}
          volume={deafened || muted ? 0 : volume / 100}
          audible
          onEnded={party.ended}
          onPlayer={party.report}
          controls={(ready) => <WatchBar party={party} ready={ready} compact />}
        />
      )}
    />
  );
}
