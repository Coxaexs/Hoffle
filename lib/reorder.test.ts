import { describe, expect, it } from "vitest";
import { channelSpot, placeBefore, railSpot, type ChannelGroupBox, type RailBox } from "./reorder";

const groups: ChannelGroupBox[] = [
  { id: null, top: 0, head: null, collapsed: false, rows: [{ id: "a", top: 0, bottom: 30 }, { id: "b", top: 30, bottom: 60 }] },
  { id: "c1", top: 70, head: { top: 70, bottom: 100 }, collapsed: false, rows: [{ id: "c", top: 100, bottom: 130 }] },
  { id: "c2", top: 140, head: { top: 140, bottom: 170 }, collapsed: true, rows: [] },
];

describe("channelSpot", () => {
  it("goes before or after a row by its middle", () => {
    expect(channelSpot(groups, 10, "c")).toMatchObject({ categoryId: null, beforeId: "a" });
    expect(channelSpot(groups, 20, "c")).toMatchObject({ categoryId: null, beforeId: "b" });
  });
  it("counts the gaps and the ends of lists", () => {
    expect(channelSpot(groups, 66, "c")).toMatchObject({ categoryId: null, beforeId: null });
    expect(channelSpot(groups, 80, "a")).toMatchObject({ categoryId: null, beforeId: null });
    expect(channelSpot(groups, 90, "a")).toMatchObject({ categoryId: "c1", beforeId: "c" });
    expect(channelSpot(groups, 135, "a")).toMatchObject({ categoryId: "c1", beforeId: null });
  });
  it("drops into a collapsed category, also below the list", () => {
    expect(channelSpot(groups, 150, "a")).toEqual({ categoryId: "c2", beforeId: null, lineY: null });
    expect(channelSpot(groups, 900, "a")).toEqual({ categoryId: "c2", beforeId: null, lineY: null });
  });
});

const item = (id: string, top: number, folderId: string | null = null): RailBox => ({ kind: "server", id, anchorId: id, folderId, top, bottom: top + 40 });

describe("railSpot", () => {
  const items = [item("a", 0), item("b", 50), item("c", 100)];
  it("merges only over the middle of a tile", () => {
    expect(railSpot(items, [], 70, "a", null)).toEqual({ merge: "server", id: "b" });
    expect(railSpot(items, [], 55, "a", null)).toMatchObject({ merge: null, beforeId: "b" });
    expect(railSpot(items, [], 85, "a", null)).toMatchObject({ merge: null, beforeId: "c" });
    expect(railSpot(items, [], 500, "a", null)).toMatchObject({ merge: null, beforeId: null });
  });
  it("stays in an open folder while over its strip", () => {
    const folder: RailBox = { kind: "folder", id: "f", anchorId: "x", folderId: null, top: 0, bottom: 40 };
    const open = [folder, item("x", 50, "f"), item("y", 100, "f"), item("z", 160)];
    const strips = [{ id: "f", top: 0, bottom: 146, markBottom: 40 }];
    expect(railSpot(open, strips, 134, "z", null)).toMatchObject({ beforeId: null, folderId: "f" });
    expect(railSpot(open, strips, 155, "z", null)).toMatchObject({ beforeId: null, folderId: null });
    expect(railSpot(open, strips, 52, "z", null)).toMatchObject({ beforeId: "x", folderId: "f" });
    expect(railSpot(open, strips, 4, "z", null)).toMatchObject({ beforeId: "x", folderId: null });
  });
});

describe("placeBefore", () => {
  it("moves one id", () => {
    expect(placeBefore(["a", "b", "c"], "a", "c")).toEqual(["b", "a", "c"]);
    expect(placeBefore(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
  });
});
