import { describe, expect, it } from "vitest";
import { albumFinder, foldName, type AlbumEntry } from "@/app/lib/album-art";

const album = (name: string, artists: string[], songs: string[]): AlbumEntry => ({ album: name, artists, songs, colours: ["#fff", "#fff", "#fff"], focus: [0.5, 0.5], move: "breathe" });
const find = albumFinder([
  album("Is This It", ["The Strokes"], ["Is This It", "Someday", "Hard To Explain"]),
  album("Currents", ["Tame Impala"], ["Let It Happen", "The Less I Know The Better", "Eventually"]),
  album("The New Abnormal", ["The Strokes"], ["Selfless", "Ode To The Mets"]),
  album("Neogazino", ["Madrigal"], ["Dip", "Bambaşka"]),
  album("Dünya Yalan Söylüyor", ["mor ve ötesi"], ["Bir Derdim Var", "Cambaz"]),
  album("One-X", ["Three Days Grace"], ["Riot", "Never Too Late"]),
  album("Pablo Honey", ["Radiohead"], ["You", "Creep"]),
  album("American Idiot", ["Green Day"], ["Holiday / Boulevard of Broken Dreams"]),
  album("Never", ["Somebody"], ["Never"]),
  album("Sirenler", ["mor ve ötesi"], ["Sirenler", "Tünel"]),
  album("Toz Pembe", ["manifest"], ["Toz Pembe"]),
  album("manifestival", ["manifest"], ["Toz Pembe", "Snap"]),
  album("Riot!", ["Paramore"], ["Riot"]),
  album("Phone Mic Girl", ["Juliana Chahayed"], ["fly me to the moon (cover)"]),
]);
const on = (title: string, artist: string | null = null) => find(title, artist)?.album ?? null;

describe("which album a song is from", () => {
  it("is one and the same for every upload of the song", () => {
    for (const title of ["Tame Impala - The Less I Know The Better (Official Video)", "Tame Impala - The Less I Know The Better (Audio)", "The Less I Know The Better — Tame Impala"]) expect(on(title)).toBe("Currents");
    expect(on("The Less I Know The Better", "Tame Impala - Topic")).toBe("Currents");
    expect(on("Someday (Official HD Video)", "TheStrokesVEVO")).toBe("Is This It");
    expect(on("The Strokes - Ode To The Mets (Official Video)", "The Strokes")).toBe("The New Abnormal");
  });

  it("reads names however they are spelt", () => {
    expect(on("Mor ve Ötesi - Bir Derdim Var (Official Video)", "DMC")).toBe("Dünya Yalan Söylüyor");
    expect(on("MADRIGAL - BAMBASKA", "x")).toBe("Neogazino");
    expect(foldName("Ağlama Değmez Hayat  — I’m & Co.")).toBe("aglama degmez hayat im and co");
  });

  it("finds the song in quotes, with the band named twice and with nobody named", () => {
    expect(on("mor ve ötesi - ‘Tünel’ (Lirik Video)")).toBe("Sirenler");
    expect(on("mor ve ötesi - ‘Tünel’ (Lirik Video)", "mor ve ötesi")).toBe("Sirenler");
    expect(on("mor ve ötesi - mor ve ötesi - Tünel", "mor ve ötesi")).toBe("Sirenler");
    expect(on("Tünel")).toBe("Sirenler");
    expect(on("Tünel (Lirik Video)")).toBe("Sirenler");
  });

  it("does not take a song of the same name by somebody else", () => {
    expect(on("Someday", "Nickelback")).toBeNull();
    expect(on("Memphis LK - the less i know the better - Tame Impala Cover", "Memphis LK")).toBeNull();
    expect(on("The Strokes - Reptilia", "The Strokes")).toBeNull();
    expect(on("Madrigal", "Madrigal")).toBeNull();
  });

  it("takes the longest name that fits, and a cover from the album of covers", () => {
    expect(on("Three Days Grace - Never Too Late", null)).toBe("One-X");
    expect(on("fly me to the moon (cover)", "Juliana Chahayed")).toBe("Phone Mic Girl");
  });

  it("does not find a very short name in a long title", () => {
    expect(on("POV you are a sleepless taxi driver listening to a Radiohead playlist")).toBeNull();
    expect(on("Radiohead - You (Official Audio)")).toBe("Pablo Honey");
    expect(on("Madrigal - Dip | Official Music Video")).toBe("Neogazino");
  });

  it("knows both halves of a double track", () => {
    expect(on("Green Day - Boulevard Of Broken Dreams [Official Music Video]")).toBe("American Idiot");
  });

  it("goes by the name alone only when nobody is named and one artist has it", () => {
    expect(on("Let It Happen")).toBe("Currents");
    expect(on("Toz Pembe Official Music Video")).toBe("Toz Pembe");
    expect(on("Riot")).toBeNull();
    expect(on("")).toBeNull();
  });
});
