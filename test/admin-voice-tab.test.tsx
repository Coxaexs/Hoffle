// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VoiceTab } from "@/app/admin/voice-tab";
import { apiFetch } from "@/app/lib/client";
import { expectNoA11yViolations } from "./a11y";

vi.mock("@/app/lib/client", () => ({ apiFetch: vi.fn() }));
const api = vi.mocked(apiFetch);
const STATE = {
  regions: [
    { id: "tr", name: "Istanbul", url: "wss://tr.example" },
    { id: "de", name: "Frankfurt", url: "wss://de.example" },
  ],
  source: "saved",
  keys: true,
  rooms: [{ id: "v1", name: "Lounge", serverId: "s1", server: "Crew", region: "auto" }],
};

beforeEach(() => {
  api.mockReset();
  api.mockResolvedValue(STATE);
});
afterEach(cleanup);

describe("VoiceTab", () => {
  it("adds a server, makes another one automatic, and saves them in that order", async () => {
    const { container } = render(<VoiceTab />);
    await screen.findByDisplayValue("Istanbul");
    await expectNoA11yViolations(container);
    fireEvent.click(screen.getByRole("button", { name: "Make automatic" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a voice server" }));
    fireEvent.change(screen.getByLabelText("Name of voice server 3"), { target: { value: "Paris" } });
    fireEvent.change(screen.getByLabelText("Address of voice server 3"), { target: { value: "paris.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith("/api/admin/voice/regions", expect.objectContaining({ method: "PUT" })));
    const sent = JSON.parse(String(api.mock.calls.at(-1)![1]!.body)) as { regions: { id?: string; name: string }[] };
    expect(sent.regions.map((region) => [region.id, region.name])).toEqual([["de", "Frankfurt"], ["tr", "Istanbul"], [undefined, "Paris"]]);
    expect(await screen.findByText(/^Saved\./)).toBeTruthy();
  });

  it("says when a server refuses the key", async () => {
    render(<VoiceTab />);
    await screen.findByDisplayValue("Istanbul");
    api.mockResolvedValueOnce({ result: "wrong-key" });
    fireEvent.click(screen.getAllByRole("button", { name: "Check" })[0]);
    expect(await screen.findByText(/refuses this Hoffle's key/)).toBeTruthy();
  });
});
