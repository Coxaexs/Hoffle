/**
 * Which album a song is from, and that album's art for the ASCII show. The
 * albums played most here are made ready ahead of time on Oracle's spare CPU
 * (public/ascii-albums: a list, and one art sheet for each); any other song
 * goes on as before, with its own cover.
 */
import { basePath } from "./client";

/** How a cover moves on the ASCII wall; the order is the shader's (scenes/album.ts). */
export const ART_MOVES = ["breathe", "stream", "ripple", "sway", "swirl", "fall", "glitch"] as const;
export type ArtMove = (typeof ART_MOVES)[number];

/** A part of the cover that keeps time: where it is, how far it reaches, what it turns about (all 0..1 from the top left) and how far, in radians. */
export interface ArtNod { at: readonly [number, number]; reach: number; about: readonly [number, number]; turn: number }

interface AlbumBase {
  /** Where to look on the cover, 0..1 from its top left. */
  focus: readonly [number, number];
  move: ArtMove;
  /** The scene drawn for this album alone, by id. */
  own?: string;
  nod?: ArtNod;
  /** A plain border to leave out, as a share of the cover's width on each side. */
  trim?: number;
}

export interface AlbumLook extends AlbumBase {
  /** Its art sheet; null for a cover that is not shown, only its own scene. */
  image: HTMLImageElement | null;
  /** Three of the cover's colours: the bass's, the chords', the voice's. */
  colours: readonly [string, string, string];
}

export interface AlbumEntry extends AlbumBase {
  album: string;
  artists: string[];
  songs: string[];
  colours: [string, string, string];
  /** Its sheet's file name. */
  art?: string;
}

/** Letters and digits only, no accents, single spaces: names as different people type them. */
export function foldName(text: string): string {
  return text.toLowerCase().replaceAll("ı", "i").replaceAll("&", " and ").normalize("NFKD").replace(/\p{M}|['’]/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
/** A song's name without "(feat. …)", "- Remastered 2009" and the like. */
const bare = (name: string) => foldName(name.replace(/[([][^)\]]*(?:feat|ft\.|with |from |remaster|version|bonus|edit|mix)[^)\]]*[)\]]/gi, " ").replace(/\s-\s.*(?:remaster|version|mono|stereo|edit|from ).*$/i, " ")) || foldName(name);
/** What an upload's name says about itself, not the song. */
const LABELS = /\b(?:official|music|lyrics?|lirik|visuali[sz]er|video|audio|hd|hq|4k|topic|vevo|live|klip|clip|remaster(?:ed)?)\b/g;
const SOMEONE_ELSE = /\b(?:cover|covers|karaoke|tribute|nightcore)\b/;

interface Known { entry: AlbumEntry; artists: string[]; songs: string[]; all: string }

/** The list, ready to be searched. */
export function albumFinder(list: readonly AlbumEntry[]): (title: string, artist: string | null) => AlbumEntry | null {
  const known: Known[] = list.map((entry) => ({
    entry, artists: entry.artists.map(foldName).filter(Boolean), songs: [...new Set(entry.songs.flatMap((song) => [bare(song), ...song.split(" / ").map(bare)]))].filter(Boolean),
    all: ` ${foldName([entry.album, ...entry.artists, ...entry.songs].join(" "))} `,
  }));
  return (title, artist) => {
    const by = foldName((artist ?? "").replace(/\s-\sTopic$|VEVO$/i, ""));
    const name = foldName(title);
    if (!name) return null;
    const said = ` ${name} ${by} `;
    const other = said.match(SOMEONE_ELSE)?.[0];
    let best: AlbumEntry | null = null;
    let length = 0;
    for (const album of known) {
      if (other && !album.all.includes(` ${other} `)) continue;
      for (const who of album.artists) {
        // In the title, or whose upload it is ("TheStrokesVEVO" has no spaces).
        if (!said.includes(` ${who} `) && !(who.length > 4 && by.replaceAll(" ", "") === who.replaceAll(" ", ""))) continue;
        // The artist's name is not the song's: "Madrigal - Dip" is not their song "Madrigal".
        const rest = ` ${name} `.replace(` ${who} `, "  ");
        // A very short name ("You", "505") turns up by chance in long ones: it has to be all there is.
        const alone = rest.replace(LABELS, " ").trim();
        for (const song of album.songs) if (song.length > length && (song.length > 3 ? rest.includes(` ${song} `) : alone === song)) { best = album.entry; length = song.length; }
      }
    }
    if (best || by) return best;
    // Nobody named at all: only a name that is one artist's and nobody else's.
    const plain = bare(title).replace(LABELS, " ").replace(/ +/g, " ").trim();
    const same = known.filter((album) => album.songs.includes(name) || (plain.length > 3 && album.songs.includes(plain)));
    return same.length && same.every((album) => album.artists[0] === same[0].artists[0]) ? same[0].entry : null;
  };
}

let finder: ((title: string, artist: string | null) => AlbumEntry | null) | null = null;
let asked = 0;
/** The last few albums' sheets: three rooms' worth of songs and the one before. */
const looks = new Map<string, AlbumLook | null>();
const KEPT = 4;
let last = { key: "", entry: null as AlbumEntry | null };

function load() {
  if (Date.now() - asked < 60_000) return;
  asked = Date.now();
  fetch(`${basePath}/ascii-albums/index.json`).then((answer) => (answer.ok ? answer.json() : [])).then(
    (list) => { finder = albumFinder(Array.isArray(list) ? list as AlbumEntry[] : []); },
    () => undefined,   // asked again in a minute
  );
}

/** The look of the album this song is from: null while it is loading, or when it is not one of ours. Cheap enough for every frame. */
export function albumLook(title: string | null, artist: string | null): AlbumLook | null {
  if (!title) return null;
  if (!finder) { load(); return null; }
  const key = `${title}|${artist ?? ""}`;
  if (last.key !== key) last = { key, entry: finder(title, artist) };
  const entry = last.entry;
  if (!entry) return null;
  const id = entry.art ?? entry.album;
  const have = looks.get(id);
  if (have !== undefined) return have;
  if (looks.size >= KEPT) looks.delete(looks.keys().next().value!);
  const look = (image: HTMLImageElement | null): AlbumLook => ({ image, colours: entry.colours, focus: entry.focus, move: entry.move, own: entry.own, nod: entry.nod, trim: entry.trim });
  if (!entry.art) { const made = look(null); looks.set(id, made); return made; }
  looks.set(id, null);
  const image = new Image();
  image.onload = () => { if (looks.has(id)) looks.set(id, look(image)); };
  image.src = `${basePath}/ascii-albums/${entry.art}`;
  return null;
}
