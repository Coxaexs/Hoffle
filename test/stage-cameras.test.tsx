// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { createRef, type ComponentProps } from "react";
import type { VoiceParticipant } from "@/lib/protocol";
import { StageBody } from "../app/components/voice-stage/stage-body";
import type { VideoTile } from "../app/components/voice-stage/types";

const person = (id: string, extra: Partial<VoiceParticipant> = {}) =>
  ({ id: `u-${id}`, connectionId: id, displayName: id, avatar: id[0], color: "#abc", muted: false, joinedAt: 0, ...extra }) as VoiceParticipant;
const tile = (id: string, videoKind: "camera" | "screen", self = false): VideoTile => ({
  key: `${id}:${videoKind}`, stream: {} as MediaStream, label: `${id} · ${videoKind}`,
  self, mirrored: self, connecting: false, videoKind, remoteId: self ? undefined : id,
});
const people = [person("me"), person("valholl", { muted: true }), person("flo"), person("scanor")];
const tiles = [tile("me", "camera", true), tile("valholl", "camera"), tile("scanor", "screen")];

function show(extra: Partial<ComponentProps<typeof StageBody>> = {}) {
  const nothing = () => undefined;
  const props = {
    joined: true, channelName: "FIREBALL", viewMode: "grid", participants: people, selfSpeaking: () => false,
    speakingIds: new Set<string>(), connectionId: "me", seatTime: (p: VoiceParticipant, c: string) => <i className={c}>{p.connectionId} time</i>,
    focused: null, theater: false, windowFull: false, showFocusBar: true, focusMainRef: createRef(), wrapperRef: createRef(),
    isFullscreen: false, streamerName: "", voice: { whisperStart: nothing }, activeStreamViewers: [], videoTiles: tiles,
    camerasOnly: false, self: people[0], focusedKey: null, setFocusedKey: nothing, hideTile: nothing, needsTuneIn: () => false,
    onTuneIn: nothing, previewFor: () => null, viewersOfTile: () => [], watchPlayback: () => null, watchPaused: false,
    ...extra,
  } as unknown as ComponentProps<typeof StageBody>;
  return render(<StageBody {...props} />).container;
}
const count = (root: HTMLElement, selector: string) => root.querySelectorAll(selector).length;

describe("people on camera", () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("are one tile in the grid; a shared screen alone still leaves the picture", () => {
    const root = show();
    expect(count(root, ".video-tile")).toBe(3);
    const pictures = [...root.querySelectorAll(".avatar-tile")].map((el) => el.textContent);
    expect(pictures).toHaveLength(2);
    expect(pictures.join()).toMatch(/flo.*scanor/);
  });

  it("keep their time, muted mark and whisper button on the camera tile", () => {
    const camera = show().querySelectorAll<HTMLElement>(".video-tile")[1];
    expect(camera.textContent).toContain("valholl time");
    expect(count(camera, ".tile-muted")).toBe(1);
    expect(count(camera, ".tile-whisper")).toBe(1);
  });

  it("are one tile in the strip under a focused video", () => {
    const root = show({ focused: tiles[1], focusedKey: tiles[1].key, streamerName: "valholl" });
    expect(count(root, ".video-film-tile")).toBe(3);
    expect(count(root, ".avatar-film")).toBe(2);
    expect(root.querySelector(".voice-focus-stream-title")?.textContent).toBe("valholl's Camera");
  });

  it("are all that is left with cameras only, along with shared screens", () => {
    const root = show({ camerasOnly: true });
    expect(count(root, ".video-tile")).toBe(3);
    expect(count(root, ".avatar-tile")).toBe(0);
  });

  it("cameras only shows everyone while no camera is on", () => {
    const root = show({ camerasOnly: true, videoTiles: [tiles[2]] });
    expect(count(root, ".avatar-tile")).toBe(4);
  });
});
