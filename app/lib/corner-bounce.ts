/**
 * The bouncing logo of an old DVD player, except that this one gets there: the
 * path is laid out backwards from a corner. Mirror the box over and over and a
 * bouncing path is a straight line, so a line to a corner of that grid is a
 * path that bounces off the walls honestly and ends exactly in a corner.
 *
 * Everything here is in box units (0..1 both ways), so the box may change size
 * while something is bouncing in it.
 */

export type Wall = "x" | "y" | "corner";
/** Where on the leg (0..1) it touches something, and what. */
interface Touch { s: number; wall: Wall }
interface Leg { from: [number, number]; to: [number, number]; touches: Touch[] }

/** Box widths and heights crossed on the way to the next corner. No common factor, or it would meet a corner sooner. */
const ROUTES: ReadonlyArray<readonly [number, number]> = [[1, 1], [2, 1], [1, 2], [2, 1], [1, 2], [3, 2]];

/** A point of the mirrored grid, back in the box. */
export function fold(u: number): number {
  const m = ((u % 2) + 2) % 2;
  return m > 1 ? 2 - m : m;
}

/** The walls crossed between two points of the grid, as parts of the way. */
function crossings(from: number, to: number): number[] {
  const out: number[] = [];
  const low = Math.min(from, to), high = Math.max(from, to);
  for (let line = Math.ceil(low); line <= high; line++) {
    const s = (line - from) / (to - from);
    if (s > 1e-6 && s < 1 - 1e-6) out.push(s);
  }
  return out;
}

function leg(from: [number, number], to: [number, number]): Leg {
  const touches: Touch[] = [
    ...crossings(from[0], to[0]).map((s) => ({ s, wall: "x" as const })),
    ...crossings(from[1], to[1]).map((s) => ({ s, wall: "y" as const })),
    { s: 1, wall: "corner" as const },
  ];
  return { from, to, touches: touches.sort((a, b) => a.s - b.s) };
}

/** Starts in the middle and heads straight for a corner, so even a short wait sees one. */
export function createCornerBounce(random: () => number = Math.random) {
  let route: readonly [number, number] = [1, 1];
  let now = leg([0.5, 0.5], [random() < 0.5 ? 0 : 1, random() < 0.5 ? 0 : 1]);
  let s = 0;
  let next = 0;

  const at = (part: number) => ({
    x: fold(now.from[0] + (now.to[0] - now.from[0]) * part),
    y: fold(now.from[1] + (now.to[1] - now.from[1]) * part),
  });

  return {
    position: () => at(s),
    /** The next thing it will touch, and where it will be then. */
    target: () => ({ ...at(now.touches[next].s), wall: now.touches[next].wall }),
    /** Moves `distance` pixels in a box of this size, stopping at the first touch, which it returns. */
    move(distance: number, width: number, height: number): Wall | null {
      const length = Math.hypot((now.to[0] - now.from[0]) * width, (now.to[1] - now.from[1]) * height);
      const touch = now.touches[next];
      s = length > 0 ? s + distance / length : 1;
      if (s < touch.s) return null;
      s = touch.s;
      if (touch.wall !== "corner") {
        next++;
        return touch.wall;
      }
      const corner = at(1);
      const [x, y] = [Math.round(corner.x), Math.round(corner.y)];
      // Straight back and forth between the same two corners is dull.
      const options = route[0] === 1 && route[1] === 1 ? ROUTES.filter((r) => r[0] !== r[1]) : ROUTES;
      route = options[Math.min(options.length - 1, Math.floor(random() * options.length))];
      now = leg([x, y], [x ? 1 - route[0] : route[0], y ? 1 - route[1] : route[1]]);
      s = 0;
      next = 0;
      return "corner";
    },
  };
}
