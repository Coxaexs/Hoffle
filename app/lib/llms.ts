import { DOCS, absoluteDocMarkdown, docHref, findDoc, type Doc } from "./docs";
import { HELP_CHAPTERS_BY_LANG, HELP_TITLE_BY_LANG, helpHref, type HelpChapter, type HelpLang } from "./help";

/**
 * The site for AI assistants and other plain-text readers:
 *   /llms.txt       what Hoffle is, with links to every page (llmstxt.org)
 *   /llms-full.txt  the docs and the English manual in one file
 *   <page>.md       the markdown behind any /docs, /help or /en/help page
 * All of it comes from the same markdown as the pages, so it can't drift.
 */

const SITE = "https://hoffle.online";

export const MARKDOWN_HEADERS = {
  "Content-Type": "text/markdown; charset=utf-8",
  "Cache-Control": "public, max-age=300, s-maxage=3600",
};

const SUMMARY =
  "Hoffle is a free, open-source (AGPL-3.0) Discord alternative for friend groups: voice chat, 1080p60 screen sharing with sound, a music bot everyone hears in sync, Watch Together and D&D tools. Use it in the browser at https://chat.hoffle.online or host it yourself with Docker.";

const FACTS = [
  "Price: free. No paid tier, no ads, nothing locked.",
  "Licence: AGPL-3.0. Source: https://github.com/Coxaexs/Hoffle",
  "Runs on: any modern browser; desktop apps for Windows, macOS and Linux; phones through the browser, added to the home screen (no store apps yet).",
  "Self-hosting: Docker Compose on Linux, macOS or Windows, amd64 or arm64 (Raspberry Pi 4/5). 1 GB of RAM works, 2 GB is comfortable.",
  "Voice and video: LiveKit, included in the Docker setup. Without it, calls are peer-to-peer (up to about 8 people). Screen sharing up to 1080p at 60 fps with sound.",
  "Encryption: direct messages (1-on-1 and group) are end-to-end encrypted. Server channels are not; whoever runs the server can read them.",
  "Moving from Discord: channels, roles and permissions are copied from a server template link. Messages are not. discord.js and discord.py bots connect unchanged.",
  "Also built in: threads, forums, polls, automod, 3D dice, battlemaps, six shared 3D rooms, 17+ themes including a Windows Live Messenger-style one.",
  "Languages: English and Turkish.",
];

const INSTALL = `\`\`\`bash
git clone https://github.com/Coxaexs/Hoffle.git hoffle
cd hoffle
docker compose up -d
docker compose logs hoffle   # shows the setup code
\`\`\`

Then open http://localhost:8730 and create the first account, which becomes the owner.`;

const mdUrl = (href: string) => `${SITE}${href}.md`;
const link = (title: string, href: string, description: string) => `- [${title}](${href}): ${description}`;

export function llmsTxt(): string {
  const legal = DOCS.filter((doc) => doc.legal);
  const guides = DOCS.filter((doc) => !doc.legal);
  return [
    "# Hoffle",
    `> ${SUMMARY}`,
    FACTS.map((fact) => `- ${fact}`).join("\n"),
    "## Install",
    INSTALL,
    "## Docs",
    guides.map((doc) => link(doc.title, mdUrl(docHref(doc)), doc.description)).join("\n"),
    "## Compare",
    link("Discord vs Hoffle", `${SITE}/vs-discord`, "Discord's free plan next to Hoffle, row by row, and where Discord is the better pick."),
    "## User guide",
    HELP_CHAPTERS_BY_LANG.en.map((c) => link(c.title, mdUrl(helpHref(c, "en")), c.description)).join("\n"),
    "## Links",
    [
      link("Open Hoffle", "https://chat.hoffle.online", "The hosted app; free account, nothing to install."),
      link("Setup helper", `${SITE}/setup`, "Answers three questions and writes the settings for a self-hosted server."),
      link("D&D on Hoffle", `${SITE}/dnd`, "Dice, battlemaps and the 5e compendium."),
      link("Source code", "https://github.com/Coxaexs/Hoffle", "Repository, issues and discussions."),
      link("Desktop downloads", `${SITE}/#download`, "Windows, macOS and Linux."),
    ].join("\n"),
    "## Optional",
    [
      link("Everything in one file", `${SITE}/llms-full.txt`, "The docs and the English user guide."),
      link("Türkçe kılavuz", mdUrl("/help"), "The user guide in Turkish."),
      ...legal.map((doc) => link(doc.title, mdUrl(docHref(doc)), doc.description)),
    ].join("\n"),
  ].join("\n\n") + "\n";
}

/** Site paths in a manual chapter as full links, and clips as links to the file. */
function helpMarkdown(chapter: HelpChapter): string {
  return chapter.source
    .replace(/^::video\s+([\w-]+)\s*(?:\|\s*(.+))?$/gm, (_line, name: string, caption?: string) =>
      `[Clip: ${caption?.trim() || name}](${SITE}/help-media/video/${name}.mp4)`)
    .replace(/\]\(\/(?!\/)/g, `](${SITE}/`)
    .trim();
}

function helpIndexMarkdown(lang: HelpLang): string {
  return [
    `# ${HELP_TITLE_BY_LANG[lang]}`,
    HELP_CHAPTERS_BY_LANG[lang].map((c) => link(c.title, mdUrl(helpHref(c, lang)), c.description)).join("\n"),
  ].join("\n\n");
}

const withSource = (href: string, body: string) => `${body.trim()}\n\n---\n\nSource: ${SITE}${href}\n`;
const docMarkdown = (doc: Doc) => withSource(docHref(doc), absoluteDocMarkdown(doc));

export function llmsFullTxt(): string {
  return [
    `# Hoffle: full documentation\n\n> ${SUMMARY}\n`,
    ...DOCS.filter((doc) => !doc.legal).map(docMarkdown),
    ...HELP_CHAPTERS_BY_LANG.en.map((c) => withSource(helpHref(c, "en"), helpMarkdown(c))),
  ].join("\n\n");
}

/** The markdown for a page path such as /docs/bots, or null if it has none. */
export function pageMarkdown(path: string): string | null {
  const docs = path.match(/^\/docs(?:\/([^/]+))?$/);
  if (docs) {
    const doc = findDoc(docs[1] ?? "");
    return doc ? docMarkdown(doc) : null;
  }
  const help = path.match(/^(\/en)?\/help(?:\/([^/]+))?$/);
  if (!help) return null;
  const lang: HelpLang = help[1] ? "en" : "tr";
  if (!help[2]) return withSource(path, helpIndexMarkdown(lang));
  const chapter = HELP_CHAPTERS_BY_LANG[lang].find((c) => c.slug === help[2]);
  return chapter ? withSource(path, helpMarkdown(chapter)) : null;
}
