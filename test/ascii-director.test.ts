import { describe, expect, it } from "vitest";
import { SCENE_BEATS, castScene, lineUp, type DirectorCue, type DirectorScene } from "@/app/components/ascii/director";
import { ASCII_SCENE_DEFS } from "@/app/components/ascii/scenes";
import { SCENE_KIT, sceneShader } from "@/app/components/ascii/scene-kit";
import { ASCII_FX, WALL_FX, cleanClubDesk } from "@/lib/club-desk";

const scenes: DirectorScene[] = [
  { id: "a", suits: { groove: 3, drop: 1 } },
  { id: "b", suits: { groove: 1 } },
  { id: "c", suits: { groove: 2, breakdown: 2 }, cover: true },
  { id: "d", suits: { groove: 1, intro: 1 }, title: true },
];
const cue = (patch: Partial<DirectorCue> = {}): DirectorCue => ({ song: "Song", section: "groove", beat: 0, hasCover: true, hasTitle: true, ...patch });

describe("who is on the ASCII wall", () => {
  it("is the same for everyone at the same moment of the same song", () => {
    for (let beat = 0; beat < 600; beat += 7) expect(castScene(scenes, cue({ beat }))).toBe(castScene([...scenes].reverse(), cue({ beat: beat + 0.001 })));
  });

  it("stays on for its phrase and then makes way for another", () => {
    const length = SCENE_BEATS.groove;
    const seen = Array.from({ length: 24 }, (_, k) => castScene(scenes, cue({ beat: k * length + 1 })));
    seen.forEach((id, k) => {
      expect(castScene(scenes, cue({ beat: k * length + length - 0.1 }))).toBe(id);
      if (k) expect(id).not.toBe(seen[k - 1]);
    });
    expect(new Set(seen)).toEqual(new Set(["a", "b", "c", "d"]));
  });

  it("only casts what suits the part, and has what it needs", () => {
    expect(lineUp(scenes, cue({ section: "drop" }))).toEqual(["a"]);
    expect(lineUp(scenes, cue({ section: "breakdown" }))).toEqual(["c"]);
    expect(castScene(scenes, cue({ section: "breakdown", hasCover: false }))).toBeNull();
    expect(lineUp(scenes, cue({ hasTitle: false }))).not.toContain("d");
  });

  it("keeps to the album's own pictures, when there are any", () => {
    const withAlbum: DirectorScene[] = [...scenes, { id: "art", suits: { groove: 2 }, album: true }, { id: "one", suits: { groove: 2 }, own: "one" }, { id: "two", suits: { groove: 3 }, own: "two" }];
    expect(lineUp(withAlbum, cue())).not.toContain("art");
    const order = lineUp(withAlbum, cue({ hasAlbum: true, own: "one" }));
    expect(order).toContain("art");
    expect(order).toContain("one");
    expect(order).not.toContain("two");   // another album's
    expect(new Set(order)).toEqual(new Set(["art", "one"]));   // and nothing that has nothing to do with it
    // One whose cover is not shown still has the scene drawn for it.
    expect(new Set(lineUp(withAlbum, cue({ hasAlbum: false, own: "one" })))).toEqual(new Set(["one"]));
    // A part of the song none of them suits is not left dark.
    expect(lineUp(withAlbum, cue({ hasAlbum: true, section: "drop" }))).toEqual(["a"]);
  });

  it("has several pictures of an album for every part of a song", () => {
    for (const section of Object.keys(SCENE_BEATS) as DirectorCue["section"][]) {
      const order = lineUp(ASCII_SCENE_DEFS, cue({ section, hasAlbum: true }));
      expect(new Set(order).size, section).toBeGreaterThan(2);
      for (const id of order) expect(ASCII_SCENE_DEFS.find((s) => s.id === id)?.album, id).toBe(true);
    }
  });

  it("copes with a beat before the song's first", () => {
    expect(castScene(scenes, cue({ beat: -40 }))).not.toBeNull();
  });
});

describe("the ASCII scenes", () => {
  it("have ids of their own, each on the light desk", () => {
    const ids = ASCII_SCENE_DEFS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ASCII_SCENE_DEFS.filter((s) => !s.own && !s.variation).map((s) => s.id).sort()).toEqual(ASCII_FX.filter((id) => id !== "auto").sort());
    expect(WALL_FX).toContain("ascii");
  });

  it("leave no part of a song dark, with no title or cover to go on", () => {
    for (const section of Object.keys(SCENE_BEATS) as DirectorCue["section"][]) {
      expect(lineUp(ASCII_SCENE_DEFS, cue({ section, hasCover: false, hasTitle: false, song: "" })).length).toBeGreaterThan(1);
    }
  });

  it("each draw through scene(), and don't redefine the kit's helpers", () => {
    const helpers = [...SCENE_KIT.matchAll(/^(?:float|vec\d|mat2)\s+(\w+)\s*\(/gm)].map((m) => m[1]);
    for (const { glsl } of ASCII_SCENE_DEFS) {
      expect(glsl).toMatch(/vec4 scene\(vec2 \w+\)/);
      for (const helper of helpers) expect(glsl).not.toMatch(new RegExp(`^(?:float|vec\\d|mat2)\\s+${helper}\\s*\\(`, "m"));
      expect(sceneShader(glsl)).toContain("void main()");
    }
  });

  it("are kept by the desk, and only known ones", () => {
    expect(cleanClubDesk({ wallFx: "ascii", asciiFx: "pulse" })).toMatchObject({ wallFx: "ascii", asciiFx: "pulse" });
    expect(cleanClubDesk({ asciiFx: "<img>" })!.asciiFx).toBe("auto");
  });
});
