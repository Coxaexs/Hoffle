/**
 * Who is on the ASCII wall next. The choice is worked out, not rolled: from the
 * song, the part of it and the phrase it is in, so everyone in the room sees
 * the same picture at the same moment without a word sent over the wire.
 */
import type { AsciiSection } from "./scene-kit";

export interface DirectorScene {
  id: string;
  suits: Partial<Record<AsciiSection, number>>;
  cover?: boolean;
  album?: boolean;
  own?: string;
  title?: boolean;
}

export interface DirectorCue {
  /** Whose show it is: the song's title, "" with none. */
  song: string;
  section: AsciiSection;
  /** Beats, continuous. */
  beat: number;
  hasCover: boolean;
  /** Its album's art sheet is here: only the album's pictures come up. */
  hasAlbum?: boolean;
  /** The scene drawn for its album alone, by id. */
  own?: string;
  hasTitle: boolean;
}

/** Beats a scene stays on: eight bars; on a drop four, for a quick run of pictures; idle, long and slow. */
export const SCENE_BEATS: Record<AsciiSection, number> = { idle: 40, intro: 32, groove: 32, breakdown: 32, build: 32, drop: 16 };

function hashText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Whether there is what this scene draws. */
export function has(scene: DirectorScene, cue: Pick<DirectorCue, "hasCover" | "hasTitle" | "hasAlbum" | "own">): boolean {
  return (!scene.cover || cue.hasCover) && (!scene.title || cue.hasTitle) && (!scene.album || cue.hasAlbum === true) && (!scene.own || scene.own === cue.own);
}

/**
 * A shuffle of the scenes for this song and part: the best suited come first and more often. A song whose album
 * is ready keeps to that album's pictures from its first beat to its last; the other scenes are for the rest.
 */
export function lineUp(scenes: readonly DirectorScene[], cue: DirectorCue): string[] {
  const able = scenes.filter((s) => (s.suits[cue.section] ?? 0) > 0 && has(s, cue));
  const album = able.filter((s) => s.album || s.own);
  const fits = album.length ? album : able;
  const slots: Array<{ id: string; at: number }> = [];
  for (const scene of fits) {
    const times = Math.round(scene.suits[cue.section]!) * (scene.own ? 2 : 1);
    const start = (hashText(`${cue.song}|${cue.section}|${scene.id}`) % 1000) / 1000;
    // Its turns are spread evenly round the running order, starting somewhere of its own.
    for (let k = 0; k < times; k++) slots.push({ id: scene.id, at: ((start + k) / times) % 1 });
  }
  slots.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  const order: string[] = [];
  for (const slot of slots) if (order.at(-1) !== slot.id) order.push(slot.id);
  while (order.length > 1 && order[0] === order.at(-1)) order.pop();
  return order;
}

/** The scene for this moment (null: none suits). */
export function castScene(scenes: readonly DirectorScene[], cue: DirectorCue): string | null {
  const order = lineUp(scenes, cue);
  if (!order.length) return null;
  const turn = Math.floor(cue.beat / SCENE_BEATS[cue.section]);
  return order[((turn % order.length) + order.length) % order.length];
}
