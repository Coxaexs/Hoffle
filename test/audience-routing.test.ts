import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_BITRATE_BPS,
  effectiveMaxBitrateBps,
  LARGE_AUDIENCE_MAX_BITRATE_BPS,
  LARGE_AUDIENCE_THRESHOLD,
  parseVoiceRegions,
  pickRegionForAudience,
  toPublicVoiceRegion,
  type VoiceRegion,
} from "@/lib/voice-regions";
import { screenEncoding } from "@/app/lib/sfu-voice";
import { sanitizeShared, watchQualityCap, type WatchState } from "@/lib/lounge-shared";

describe("pickRegionForAudience", () => {
  const tr: VoiceRegion = { id: "tr", name: "Turkey", url: "wss://tr.example.com" };
  const de: VoiceRegion = { id: "de", name: "Germany", url: "wss://de.example.com" };
  const homeByName: VoiceRegion = { id: "eu-big", name: "Home Server", url: "wss://home.example.com" };
  const homeById: VoiceRegion = { id: "home", name: "Main Node", url: "wss://home-id.example.com" };
  const flagged: VoiceRegion = {
    id: "event-1",
    name: "Event Cluster",
    url: "wss://event.example.com",
    highCapacity: true,
    maxPeople: 250,
  };

  it("returns null when no regions exist", () => {
    expect(pickRegionForAudience([], "tr", 100)).toBeNull();
  });

  it("prefers highCapacity=true region for 50+ audiences over home name fallback", () => {
    const picked = pickRegionForAudience([tr, homeById, flagged], "tr", LARGE_AUDIENCE_THRESHOLD);
    expect(picked?.id).toBe("event-1");
  });

  it("falls back to a region matching /home/i by name or id when highCapacity is not set", () => {
    expect(pickRegionForAudience([tr, de, homeByName], "tr", 120)?.id).toBe("eu-big");
    expect(pickRegionForAudience([tr, homeById, de], "de", 50)?.id).toBe("home");
  });

  it("falls back to resolveRegion when no highCapacity or home server exists", () => {
    expect(pickRegionForAudience([tr, de], "de", 150)?.id).toBe("de");
    expect(pickRegionForAudience([tr, de], "auto", 150)?.id).toBe("tr");
  });

  it("uses current/resolved region for small and medium audiences (<50)", () => {
    expect(pickRegionForAudience([tr, de, flagged], "de", 15)?.id).toBe("de");
    expect(pickRegionForAudience([tr, de, flagged], "auto", 49)?.id).toBe("tr");
  });
});

describe("parseVoiceRegions & toPublicVoiceRegion metadata", () => {
  it("preserves optional highCapacity and maxPeople while keeping legacy entries clean", () => {
    const parsed = parseVoiceRegions([
      { id: "tr", name: "Turkey", url: "wss://tr.example.com" },
      { id: "home", name: "Home", url: "wss://home.example.com", highCapacity: true, maxPeople: 200 },
    ]);
    expect("regions" in parsed).toBe(true);
    if (!("regions" in parsed)) return;

    expect(parsed.regions[0]).toEqual({ id: "tr", name: "Turkey", url: "wss://tr.example.com" });
    expect(parsed.regions[1]).toEqual({
      id: "home",
      name: "Home",
      url: "wss://home.example.com",
      highCapacity: true,
      maxPeople: 200,
    });

    const pub = toPublicVoiceRegion(parsed.regions[1]);
    expect(pub).toEqual({ id: "home", name: "Home", highCapacity: true, maxPeople: 200 });
    expect("url" in pub).toBe(false);
  });
});

describe("effectiveMaxBitrateBps", () => {
  it("caps at 4.5 Mbps when expected or live participants reach 50+", () => {
    expect(effectiveMaxBitrateBps(50)).toBe(LARGE_AUDIENCE_MAX_BITRATE_BPS);
    expect(effectiveMaxBitrateBps(150, 5)).toBe(4_500_000);
    expect(effectiveMaxBitrateBps(15, 50)).toBe(4_500_000);
    expect(effectiveMaxBitrateBps(0, 75)).toBe(4_500_000);
  });

  it("uses 5 Mbps ceiling for smaller rooms", () => {
    expect(effectiveMaxBitrateBps(15)).toBe(DEFAULT_MAX_BITRATE_BPS);
    expect(effectiveMaxBitrateBps(49, 49)).toBe(5_000_000);
  });
});

describe("screenEncoding with bitrate cap", () => {
  it("clamps 1080p60 (raw 6 Mbps) to 5 Mbps by default and 4.5 Mbps when capped for 50+", () => {
    const defaultEnc = screenEncoding("1080p60", false);
    expect(defaultEnc.maxBitrate).toBe(5_000_000);
    expect(defaultEnc.maxFramerate).toBe(60);
    expect(defaultEnc.low.encoding.maxBitrate).toBeLessThanOrEqual(defaultEnc.maxBitrate);

    const largeEnc = screenEncoding("1080p60", true, LARGE_AUDIENCE_MAX_BITRATE_BPS);
    expect(largeEnc.maxBitrate).toBe(4_500_000);
    expect(largeEnc.maxFramerate).toBe(60);
    expect(largeEnc.low.encoding.maxFramerate).toBe(60);
    expect(largeEnc.low.encoding.maxBitrate).toBe(1_000_000);
  });

  it("does not inflate lower quality presets above their natural bitrate", () => {
    expect(screenEncoding("720p30", false, 4_500_000).maxBitrate).toBe(2_000_000);
    expect(screenEncoding("1080p30", false, 4_500_000).maxBitrate).toBe(4_000_000);
  });
});

describe("watchQualityCap and WatchState metadata", () => {
  it("returns 4 Mbps for large tier or 50+ live viewers, else 8 Mbps", () => {
    expect(watchQualityCap("large")).toBe("4");
    expect(watchQualityCap("small", 50)).toBe("4");
    expect(watchQualityCap(undefined, 80)).toBe("4");
    expect(watchQualityCap("small", 12)).toBe("8");
    expect(watchQualityCap("medium", 49)).toBe("8");
    expect(watchQualityCap()).toBe("8");
  });

  it("sanitizes optional audience metadata on WatchState without breaking legacy payloads", () => {
    const watch = sanitizeShared(
      "watch",
      {
        url: "https://cdn.example.com/movie.mp4",
        title: "Movie Night",
        position: 0,
        paused: false,
        quality: "4",
        audienceTier: "large",
        expectedAudience: 120,
        maxBitrateMbps: 4.5,
      },
      "Host",
      1000,
    ) as WatchState;
    expect(watch).toMatchObject({
      quality: "4",
      audienceTier: "large",
      expectedAudience: 120,
      maxBitrateMbps: 4.5,
    });
  });
});
