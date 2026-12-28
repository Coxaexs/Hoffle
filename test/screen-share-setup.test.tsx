// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ScreenShareSetup } from "@/app/components/screen-share-setup";
import { expectNoA11yViolations } from "./a11y";

const device = (kind: string, deviceId: string, label: string, groupId = deviceId) => ({ kind, deviceId, label, groupId });
const webcam = device("videoinput", "face", "FaceTime HD Camera");
const mic = device("audioinput", "mic", "MacBook Pro Microphone");
const card = device("videoinput", "card", "USB Video (534d:2109)", "g");
const sound = device("audioinput", "sound", "USB Digital Audio", "g");

function plugIn(devices: unknown[], getUserMedia = vi.fn()) {
  const media = Object.assign(new EventTarget(), { enumerateDevices: vi.fn(async () => devices), getUserMedia });
  Object.defineProperty(navigator, "mediaDevices", { value: media, configurable: true });
  return media;
}

function setup(props: Partial<React.ComponentProps<typeof ScreenShareSetup>> = {}) {
  const handlers = { onStart: vi.fn(), onStartCapture: vi.fn(), onMonitor: vi.fn() };
  const view = render(
    <ScreenShareSetup
      quality="1080p60" onQuality={vi.fn()} film={false} onFilm={vi.fn()} audio onAudio={vi.fn()} onClose={vi.fn()}
      {...handlers}
      {...props}
    />,
  );
  return { ...view, ...handlers };
}
const start = () => screen.getByRole<HTMLButtonElement>("button", { name: "Start Sharing" });

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "mediaDevices");
});

describe("ScreenShareSetup", () => {
  it("still shares the screen by default", () => {
    plugIn([card]);
    const { onStart, onStartCapture } = setup();
    fireEvent.click(start());
    expect(onStart).toHaveBeenCalled();
    expect(onStartCapture).not.toHaveBeenCalled();
  });

  it("shares a capture card with its own sound", async () => {
    plugIn([webcam, mic, card, sound]);
    const { onStart, onStartCapture, onMonitor, container } = setup();
    fireEvent.click(screen.getByRole("radio", { name: "Capture card" }));
    await waitFor(() => expect((screen.getByLabelText("Sound") as unknown as HTMLSelectElement).value).toBe("sound"));
    expect(screen.queryByText("Film mode")).toBeNull();
    fireEvent.click(screen.getByLabelText(/Hear it here too/));
    expect(onMonitor).toHaveBeenCalledWith(true);
    await expectNoA11yViolations(container);
    fireEvent.click(start());
    expect(onStartCapture).toHaveBeenCalledWith({ videoId: "card", audioId: "sound" });
    expect(onStart).not.toHaveBeenCalled();
  });

  it("does not start on a webcam nobody picked", async () => {
    plugIn([webcam, mic]);
    setup();
    fireEvent.click(screen.getByRole("radio", { name: "Capture card" }));
    await screen.findByText("Choose your capture card");
    expect(start().disabled).toBe(true);
  });

  it("notices a card plugged in while it is open", async () => {
    const devices: unknown[] = [mic];
    const media = plugIn(devices);
    setup();
    fireEvent.click(screen.getByRole("radio", { name: "Capture card" }));
    await screen.findByText(/No capture card found/);
    devices.push(card, sound);
    media.dispatchEvent(new Event("devicechange"));
    await waitFor(() => expect(start().disabled).toBe(false));
  });

  it("says why when camera access is blocked", async () => {
    plugIn(
      [device("videoinput", "", "")],
      vi.fn(async () => {
        throw new DOMException("no", "NotAllowedError");
      }),
    );
    setup();
    fireEvent.click(screen.getByRole("radio", { name: "Capture card" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/camera access is blocked/);
  });
});
