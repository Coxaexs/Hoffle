import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOCS, docHref } from "./docs";
import { HELP_CHAPTERS_BY_LANG, helpHref } from "./help";
import { llmsFullTxt, llmsTxt, pageMarkdown } from "./llms";

const pages = [
  ...DOCS.map(docHref),
  ...(["tr", "en"] as const).flatMap((lang) => [helpHref(undefined, lang), ...HELP_CHAPTERS_BY_LANG[lang].map((c) => helpHref(c, lang))]),
];

describe("pages for AI assistants", () => {
  it("has markdown for every docs and manual page, without relative links", () => {
    for (const page of pages) {
      const markdown = pageMarkdown(page);
      expect(markdown, page).toBeTruthy();
      const prose = markdown!.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
      const relative = [...prose.matchAll(/\]\(([^)\s]+)/g)].map((m) => m[1]).filter((href) => !/^(https?:|mailto:|#)/.test(href));
      expect(relative, page).toEqual([]);
    }
    expect(pageMarkdown("/docs/nope")).toBeNull();
    expect(pageMarkdown("/admin")).toBeNull();
  });

  it("links only to markdown that exists", () => {
    const linked = [...llmsTxt().matchAll(/https:\/\/hoffle\.online(\/[^)\s]*)\.md\)/g)].map((m) => m[1]);
    expect(linked.length).toBeGreaterThan(20);
    for (const page of linked) expect(pageMarkdown(page), page).toBeTruthy();
  });

  it("puts the self-hosting guide and the manual in the full file", () => {
    const full = llmsFullTxt();
    expect(full).toContain("Source: https://hoffle.online/docs/self-hosting");
    expect(full).toContain("Source: https://hoffle.online/en/help/voice-chat");
  });

  // Every English chapter but one was missing from the sitemap until 2026-12-21.
  it("lists every page in the sitemap", () => {
    const sitemap = readFileSync(new URL("../../public/sitemap.xml", import.meta.url), "utf8");
    const missing = pages.filter((page) => !sitemap.includes(`<loc>https://hoffle.online${page}</loc>`));
    expect(missing).toEqual([]);
  });
});
