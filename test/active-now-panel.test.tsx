// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActiveNowPanel } from "@/app/components/active-now-panel";
import type { ActiveNowEntry } from "@/app/lib/active-now";

afterEach(cleanup);

const friend = (id: string) => ({ id, username: id, displayName: id, avatar: id[0], avatarUrl: null, color: "#8ad" });
const room = {
  server: { id: "s1", name: "The Writer's Journey" },
  channel: { id: "fireball", name: "FIREBALL" },
  people: ["flo", "kiwi", "scanor"].map(friend),
} as unknown as NonNullable<ActiveNowEntry["room"]>;

describe("ActiveNowPanel", () => {
  it("draws one card for friends in the same room, each opening their own chat", () => {
    const onOpenDm = vi.fn();
    const entries: ActiveNowEntry[] = [{ room, friends: [{ friend: friend("flo") }, { friend: friend("scanor") }] }];
    render(<ActiveNowPanel entries={entries} myVoiceChannelId="fireball" onJoin={vi.fn()} onOpenDm={onOpenDm} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getAllByText("FIREBALL")).toHaveLength(1);
    fireEvent.click(screen.getByText("scanor"));
    expect(onOpenDm).toHaveBeenCalledWith(expect.objectContaining({ id: "scanor" }));
  });
});
