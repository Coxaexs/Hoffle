import { describe, expect, it } from "vitest";
import { applyReaction } from "../app/lib/chat/reactions";

const flo = { id: "flo", username: "flo", displayName: "Flo", avatar: "F", color: "#abc" };

describe("applyReaction", () => {
  it("leaves nothing behind when a reaction is added and taken back", () => {
    const added = applyReaction([], "👍", false, true, flo);
    expect(added[0].count).toBe(1);
    expect(applyReaction(added, "👍", false, false, flo)).toEqual([]);
  });

  it("leaves nothing behind when it is not known who took it back", () => {
    const added = applyReaction(undefined, "👍", false, true);
    expect(applyReaction(added, "👍", false, false)).toEqual([]);
  });

  it("counts each person once, whichever of the click and its echo comes first", () => {
    const once = applyReaction([], "👍", true, true, flo);
    expect(applyReaction(once, "👍", true, true, flo)[0].count).toBe(1);
    const other = { ...flo, id: "bo" };
    const two = applyReaction(once, "👍", false, true, other);
    const undone = applyReaction(two, "👍", false, false, other);
    expect(applyReaction(undone, "👍", false, false, other)[0].count).toBe(1);
  });
});
