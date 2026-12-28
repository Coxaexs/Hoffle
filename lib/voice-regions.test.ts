import { describe, expect, it } from "vitest";
import { envRegions, nextRegion, normalizeRegionUrl, parseVoiceRegions, regionLabel, resolveRegion, regionToFollow } from "./voice-regions";

const t = (key: string) => `t:${key}`;

describe("voice regions", () => {
  it("has none by default: no address is built in", () => {
    expect(envRegions({})).toEqual([]);
    expect(resolveRegion([], "auto")).toBeNull();
  });

  it("names a lone LIVEKIT_URL neutrally, and several by country with Turkey first", () => {
    const one = envRegions({ LIVEKIT_URL: "wss://voice.example.com" });
    expect(one).toEqual([{ id: "nl", name: "Voice server", url: "wss://voice.example.com" }]);
    expect(regionLabel(one[0], t)).toBe("t:voice.conn.regionSingle");
    const three = envRegions({ LIVEKIT_URL: "wss://a", LIVEKIT_URL_DE: "wss://b", LIVEKIT_URL_TR: "wss://c" });
    expect(three.map((region) => region.id)).toEqual(["tr", "nl", "de"]);
    expect(regionLabel(three[1], t)).toBe("t:voice.conn.regionNl");
    expect(regionLabel({ id: "nl", name: "Home" }, t)).toBe("Home");
  });

  it("falls back to the first region and cycles through the rest", () => {
    const list = envRegions({ LIVEKIT_URL: "wss://a", LIVEKIT_URL_DE: "wss://b" });
    expect(resolveRegion(list, "gone")?.id).toBe("nl");
    expect(resolveRegion(list, "de")?.id).toBe("de");
    expect(nextRegion(list, "nl")?.id).toBe("de");
    expect(nextRegion(list, "de")?.id).toBe("nl");
    expect(nextRegion(list.slice(0, 1), "nl")).toBeNull();
  });

  it("tidies addresses and refuses what is not one", () => {
    expect(normalizeRegionUrl(" https://voice.example.com/ ")).toBe("wss://voice.example.com");
    expect(normalizeRegionUrl("voice.example.com")).toBe("wss://voice.example.com");
    expect(normalizeRegionUrl("ws://192.168.1.5:7880")).toBe("ws://192.168.1.5:7880");
    expect(normalizeRegionUrl("wss://example.com/livekit/")).toBe("wss://example.com/livekit");
    for (const bad of ["", "ftp://x.com", "javascript:alert(1)", "wss://user:pw@x.com", "wss://x.com?a=1", "a b", 5]) {
      expect(normalizeRegionUrl(bad)).toBeNull();
    }
  });

  it("keeps known ids and makes new ones that never clash or read as auto", () => {
    const parsed = parseVoiceRegions([
      { name: "İstanbul", url: "a.example" },
      { name: "Auto", url: "b.example" },
      { id: "istanbul", name: "Old one", url: "c.example" },
      { name: "日本", url: "d.example" },
    ]);
    expect("regions" in parsed && parsed.regions.map((region) => region.id)).toEqual(["istanbul-2", "auto-2", "istanbul", "region"]);
  });

  it("explains what is wrong with a list", () => {
    expect(parseVoiceRegions([])).toHaveProperty("error");
    expect(parseVoiceRegions([{ name: "", url: "a.example" }])).toHaveProperty("error");
    expect(parseVoiceRegions([{ name: "A", url: "not a url" }])).toHaveProperty("error");
    expect(parseVoiceRegions([{ name: "A", url: "a.example" }, { name: "B", url: "https://a.example/" }])).toHaveProperty("error");
  });
});

describe("regionToFollow", () => {
  const regions = [
    { id: "tr", name: "Turkey" },
    { id: "bg", name: "Bulgaria" },
  ];

  it("takes a live call along when the room's setting changes", () => {
    expect(regionToFollow(regions, "bg", "tr")).toBe("bg");
    expect(regionToFollow(regions, "bg", "bg")).toBeNull();
  });

  it("goes back to the first region on auto, where newcomers are sent", () => {
    expect(regionToFollow(regions, "auto", "bg")).toBe("tr");
    expect(regionToFollow(regions, undefined, "bg")).toBe("tr");
    expect(regionToFollow(regions, "auto", "tr")).toBeNull();
  });

  it("stays put for a removed server, an empty list, or before connecting", () => {
    expect(regionToFollow(regions, "gone", "bg")).toBeNull();
    expect(regionToFollow([], "bg", "tr")).toBeNull();
    expect(regionToFollow(regions, "bg", null)).toBeNull();
  });
});
