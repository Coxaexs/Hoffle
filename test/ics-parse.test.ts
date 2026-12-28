import { describe, expect, it } from "vitest";
import { buildIcs } from "@/lib/ics";
import { parseIcs } from "@/lib/ics-parse";

const wrap = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", ...lines, "END:VEVENT", "END:VCALENDAR"].join("\r\n");

describe("parseIcs", () => {
  it("reads back what Hoffle writes, folded lines and escapes included", () => {
    const description = "Bring lots of snacks! Also, still open for film ideas; think \\o/ ğüşiöç ".repeat(3).trim();
    const ics = buildIcs(
      [{ id: "e1", title: "Film Night?", description, startsAt: "2026-12-26T14:00:00.000Z", endsAt: "2026-12-26T17:00:00.000Z", serverName: "Hoffle", url: "https://chat.hoffle.online/hangout/?server=s1" }],
      { name: "Film Night?" },
    );
    const [event] = parseIcs(ics);
    expect(event).toMatchObject({
      uid: "e1@hoffle",
      title: "Film Night?",
      startsAt: "2026-12-26T14:00:00.000Z",
      endsAt: "2026-12-26T17:00:00.000Z",
      url: "https://chat.hoffle.online/hangout/?server=s1",
      allDay: false,
    });
    expect(event.description.startsWith(description)).toBe(true);
  });

  it("turns zoned times into the right instant, Outlook's zone names too", () => {
    const at = (line: string) => parseIcs(wrap("SUMMARY:x", line))[0]?.startsAt;
    expect(at("DTSTART;TZID=Europe/Istanbul:20261226T210000")).toBe("2026-12-26T18:00:00.000Z");
    expect(at('DTSTART;TZID="Turkey Standard Time":20261226T210000')).toBe("2026-12-26T18:00:00.000Z");
    expect(at("DTSTART;TZID=America/New_York:20260701T200000")).toBe("2026-07-02T00:00:00.000Z");
  });

  it("leaves out events whose hour it cannot know, and cancelled ones", () => {
    expect(parseIcs(wrap("SUMMARY:x", "DTSTART;TZID=Mars/Base:20261226T210000"))).toEqual([]);
    expect(parseIcs(wrap("SUMMARY:x", "DTSTART:20261340T210000Z"))).toEqual([]);
    expect(parseIcs(wrap("SUMMARY:x", "DTSTART:20261226T210000Z", "STATUS:CANCELLED"))).toEqual([]);
  });

  it("does not read an alarm's lines as the event's", () => {
    const [event] = parseIcs(wrap("BEGIN:VALARM", "DESCRIPTION:Reminder", "END:VALARM", "SUMMARY:Party", "DTSTART;VALUE=DATE:20261231", "DURATION:P1D"));
    expect(event).toMatchObject({ title: "Party", description: "", allDay: true });
    expect(Date.parse(event.endsAt!) - Date.parse(event.startsAt)).toBe(86_400_000);
  });

  it("only keeps web links, and ignores files that are not calendars", () => {
    expect(parseIcs(wrap("SUMMARY:x", "DTSTART:20261226T210000Z", "URL:javascript:alert(1)"))[0].url).toBe("");
    expect(parseIcs("hello BEGIN:VEVENT")).toEqual([]);
  });
});
