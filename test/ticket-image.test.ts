import { describe, expect, it } from "vitest";
import { wrapLines } from "@/app/lib/ticket-image";

const wrap = (text: string, width: number, lines = 9) => wrapLines(text, width, lines, (part) => Array.from(part).length);

describe("wrapLines", () => {
  it("breaks between words, and inside one that is too long", () => {
    expect(wrap("one two three", 7)).toEqual(["one two", "three"]);
    expect(wrap("see abcdefghij ok", 5)).toEqual(["see", "abcde", "fghij", "ok"]);
    expect(wrap("  ", 5)).toEqual([]);
  });
  it("cuts what does not fit, inside the width", () => {
    expect(wrap("one two three four", 7, 2)).toEqual(["one two", "three…"]);
    expect(wrap("aaaaa bbbbb ccccc", 5, 2)).toEqual(["aaaaa", "bbbb…"]);
  });
});
