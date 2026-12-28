// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app/lib/client", () => ({ apiFetch: vi.fn(async () => ({})), apiUrl: (path: string) => path }));

import { MusicPlayerLayer, closeMusicPlayer, openMusicPlayer } from "@/app/components/music-player";
import { songLines, type AsciiStageSong } from "@/app/components/ascii/ascii-stage";
import type { PlayerState } from "@/lib/protocol";

const room = "room-1";
const state: PlayerState = {
  channelId: room,
  track: { id: "t1", title: "Sigara", artist: "Şebnem Ferah", thumbnail: null, duration: 300, audioUrl: "", pageUrl: null, requestedBy: "mewis" },
  queue: [], history: [], paused: false, positionMs: 33_000, updatedAt: Date.now(), volume: 100, loop: "off",
};

function show(voiceChannelId: string | null) {
  render(
    <MusicPlayerLayer players={{ [room]: state }} voiceChannelId={voiceChannelId} voiceRooms={[{ id: room, name: "Lounge" }]} position={33_000} onSeek={() => {}} joinVoice={() => {}} />,
  );
  act(() => openMusicPlayer({ channelId: room, tab: "queue" }));
}

beforeEach(() => {
  Element.prototype.scrollTo = () => {};
  // jsdom has no canvas at all: the browser with WebGL switched off.
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { act(() => closeMusicPlayer()); cleanup(); vi.restoreAllMocks(); });

it("opens from the player for someone in the room, says so without WebGL, and Esc closes only the show", async () => {
  show(room);
  const button = screen.getByRole("button", { name: "ASCII show" });
  button.focus();
  fireEvent.click(button);
  expect((await screen.findByRole("alert", {}, { timeout: 10_000 })).textContent).toContain("WebGL");
  const view = screen.getByRole("dialog", { name: "ASCII show" });
  expect(document.activeElement).toBe(view);
  fireEvent.keyDown(view, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "ASCII show" })).toBeNull();
  expect(screen.getByRole("dialog", { name: "Music player" })).toBeTruthy();
  expect(document.activeElement).toBe(button);
}, 15_000);

it("is not offered to someone outside the room", () => {
  show(null);
  expect(screen.queryByRole("button", { name: "ASCII show" })).toBeNull();
});

it("types a bar that fills with the song, and nothing wider than the screen", () => {
  const song: AsciiStageSong = {
    title: "A title far too long to fit across the whole of one narrow screen", artist: "Şebnem Ferah", cover: null, positionMs: 75_000, durationMs: 300_000,
    playing: true, nothing: "Nothing is playing", next: "Up next: Sigara", paused: "Paused",
  };
  for (const cols of [49, 133]) {
    const lines = songLines(song, cols, 50, 1, Infinity);
    const bar = lines.find((line) => line.text.startsWith("["))!.text;
    expect(bar).toMatch(/^\[#+\.+\]$/);
    expect(bar.split("#").length - 1).toBe(Math.round((bar.length - 2) / 4));
    for (const line of lines) expect(line.col + [...line.text].length).toBeLessThanOrEqual(cols);
    expect(lines.some((line) => line.text.includes("1:15 / 5:00"))).toBe(true);
  }
});
