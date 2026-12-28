import { describe, expect, it } from "vitest";
import { createCornerBounce, fold } from "../app/lib/corner-bounce";

/** A repeatable stand-in for Math.random. */
const seeded = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

describe("the corner bounce", () => {
  it("really gets to the corners, all four, and turns only at a wall", () => {
    const bounce = createCornerBounce(seeded(7));
    const corners = new Set<string>();
    let before = bounce.position();
    let direction: [number, number] | null = null;
    let sinceCorner = 0;
    for (let i = 0; i < 20_000; i++) {
      const target = bounce.target();
      const hit = bounce.move(4, 470, 210);
      const p = bounce.position();
      expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x).toBeLessThanOrEqual(1);
      expect(p.y).toBeGreaterThanOrEqual(0); expect(p.y).toBeLessThanOrEqual(1);
      const heading: [number, number] = [Math.sign(Math.round((p.x - before.x) * 1e6)), Math.sign(Math.round((p.y - before.y) * 1e6))];
      if (direction && heading[0] && heading[1]) expect(heading).toEqual(direction);
      if (heading[0] && heading[1]) direction = heading;
      sinceCorner += 4;
      if (hit) {
        // Where it said it would touch (the hand reaches for this).
        expect(p.x).toBeCloseTo(target.x, 6); expect(p.y).toBeCloseTo(target.y, 6);
        expect(hit).toBe(target.wall);
        direction = null;
      }
      if (hit === "x") expect([0, 1]).toContain(Math.round(p.x * 1e6) / 1e6);
      if (hit === "y") expect([0, 1]).toContain(Math.round(p.y * 1e6) / 1e6);
      if (hit === "corner") {
        expect([0, 1]).toContain(p.x); expect([0, 1]).toContain(p.y);
        corners.add(`${p.x}${p.y}`);
        expect(sinceCorner).toBeLessThan(1600);
        sinceCorner = 0;
      }
      before = p;
    }
    expect(corners.size).toBe(4);
  });

  it("folds the mirrored grid back into the box", () => {
    expect([0, 0.25, 1, 1.25, 2, -0.25, -1, 3].map(fold)).toEqual([0, 0.25, 1, 0.75, 0, 0.25, 1, 1]);
  });

  it("copes with a box with no room in it", () => {
    const bounce = createCornerBounce(seeded(3));
    for (let i = 0; i < 50; i++) bounce.move(5, 0, 0);
    expect(Number.isFinite(bounce.position().x)).toBe(true);
  });
});
