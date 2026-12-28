/** Every scene the ASCII show can put on, by id. */
import type { AsciiSceneDef } from "../scene-kit";
import { ALBUM_SCENES } from "./album";
import { CHARACTER_SCENES } from "./characters";
import { SONG_SCENES } from "./song";
import { WORLD_SCENES } from "./worlds";

export const ASCII_SCENE_DEFS: readonly AsciiSceneDef[] = [...CHARACTER_SCENES, ...WORLD_SCENES, ...SONG_SCENES, ...ALBUM_SCENES];
