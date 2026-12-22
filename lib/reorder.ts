/**
 * Where a dragged channel or server would land. Pure geometry: the caller
 * measures the rows, this picks the spot, so every pixel of a list counts.
 */

export interface Box {
  top: number;
  bottom: number;
}

export interface ChannelGroupBox {
  /** Category id, null for the channels above every category. */
  id: string | null;
  top: number;
  head: Box | null;
  collapsed: boolean;
  rows: Array<Box & { id: string }>;
}

export interface ChannelSpot {
  categoryId: string | null;
  /** The channel it goes in front of, null for the end of the category. */
  beforeId: string | null;
  /** Where to draw the insertion line; null highlights the collapsed category. */
  lineY: number | null;
}

const middle = (box: Box) => (box.top + box.bottom) / 2;

export function channelSpot(groups: ChannelGroupBox[], y: number, draggedId: string): ChannelSpot | null {
  if (!groups.length) return null;
  let index = 0;
  while (index + 1 < groups.length && groups[index + 1].top <= y) index += 1;
  let group = groups[index];
  let atEnd = false;
  // The upper half of a category's heading is still the end of the one above.
  const above = groups[index - 1];
  if (group.head && !group.collapsed && above && !above.collapsed && y < middle(group.head)) {
    group = above;
    atEnd = true;
  }
  if (group.collapsed) return { categoryId: group.id, beforeId: null, lineY: null };
  const rows = group.rows.filter((row) => row.id !== draggedId);
  const at = atEnd ? rows.length : rows.filter((row) => middle(row) < y).length;
  const last = rows[rows.length - 1];
  const lineY = at < rows.length ? rows[at].top - 1 : last ? last.bottom + 1 : (group.head?.bottom ?? group.top) + 2;
  return { categoryId: group.id, beforeId: rows[at]?.id ?? null, lineY };
}

export interface RailBox extends Box {
  kind: "server" | "folder";
  id: string;
  /** The server this item starts with in server order (itself for a server). */
  anchorId: string;
  /** The open folder a server is shown in. */
  folderId: string | null;
}

export type RailSpot =
  | { merge: "server" | "folder"; id: string }
  | { merge: null; beforeId: string | null; folderId: string | null; lineY: number };

/** Only the middle of a tile merges; anywhere else reorders. */
const MERGE_EDGE = 0.3;

export function railSpot(
  items: RailBox[],
  strips: Array<Box & { id: string; markBottom: number }>,
  y: number,
  draggedId: string,
  draggedFolderId: string | null,
): RailSpot | null {
  const rest = items.filter((item) => !(item.kind === "server" && item.id === draggedId));
  if (!rest.length) return null;
  for (const item of rest) {
    const edge = (item.bottom - item.top) * MERGE_EDGE;
    if (y < item.top + edge || y > item.bottom - edge) continue;
    const own = item.kind === "folder" ? item.id === draggedFolderId : draggedFolderId !== null && item.folderId === draggedFolderId;
    if (!own) return { merge: item.kind, id: item.id };
  }
  const at = rest.filter((item) => middle(item) < y).length;
  const previous = rest[at - 1];
  const next = rest[at];
  const strip = strips.find((s) => y > s.markBottom - 12 && y <= s.bottom && previous !== undefined && (previous.id === s.id || previous.folderId === s.id));
  const folderId = strip?.id ?? null;
  const endOfStrip = folderId !== null && next?.folderId !== folderId;
  const lineY = next && !endOfStrip ? next.top - 4 : previous.bottom + 4;
  return { merge: null, beforeId: next?.anchorId ?? null, folderId, lineY };
}

/** `ids` with `id` taken out and put in front of `beforeId` (the end when null). */
export function placeBefore(ids: string[], id: string, beforeId: string | null): string[] {
  const rest = ids.filter((other) => other !== id);
  const at = beforeId === null ? -1 : rest.indexOf(beforeId);
  rest.splice(at < 0 ? rest.length : at, 0, id);
  return rest;
}
