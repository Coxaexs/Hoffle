#!/usr/bin/env node
/**
 * Can search engines and AI assistants read hoffle.online? Run it after a deploy:
 *
 *   node scripts/check-ai-readable.mjs             check the live site
 *   node scripts/check-ai-readable.mjs --indexnow  and tell Bing and friends
 *                                                  about every page (ChatGPT
 *                                                  search leans on Bing)
 */
const SITE = process.env.HOFFLE_SITE || "https://hoffle.online";
const INDEXNOW_KEY = "f406daf21ec19f14574a418eb747097f"; // public by design; served at /<key>.txt
const BOTS = ["OAI-SearchBot", "GPTBot", "ChatGPT-User", "Claude-SearchBot", "ClaudeBot", "Claude-User", "PerplexityBot", "Googlebot", "bingbot"];

const problems = [];
const get = (path, agent = "hoffle-check") =>
  fetch(path.startsWith("http") ? path : SITE + path, {
    headers: { "user-agent": `Mozilla/5.0 (compatible; ${agent}/1.0)` },
    signal: AbortSignal.timeout(20_000),
  });

async function expectText(path, type, needle, agent) {
  try {
    const res = await get(path, agent);
    const body = await res.text();
    const got = res.headers.get("content-type") || "";
    if (res.status !== 200) problems.push(`${path} (${agent || "plain"}): ${res.status}`);
    else if (!got.startsWith(type)) problems.push(`${path}: is ${got}, not ${type}`);
    else if (!body.includes(needle)) problems.push(`${path} (${agent || "plain"}): "${needle}" is missing`);
  } catch (error) {
    problems.push(`${path}: ${error.message}`);
  }
}

/** Runs the jobs a few at a time, so the check never loads the server. */
async function pool(items, run, size = 6) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => {
    while (queue.length) await run(queue.shift());
  }));
}

const sitemap = await (await get("/sitemap.xml")).text();
const pages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (pages.length < 40) problems.push(`sitemap.xml lists only ${pages.length} pages`);

await pool(
  [
    ["/llms.txt", "text/plain", "# Hoffle"],
    ["/llms-full.txt", "text/plain", "Self-hosting guide"],
    ["/docs.md", "text/markdown", "docker compose up -d"],
    ["/docs/self-hosted-discord-alternatives.md", "text/markdown", "Stoat"],
    ["/en/help/voice-chat.md", "text/markdown", "#"],
    ["/robots.txt", "text/plain", "Sitemap:"],
    [`/${INDEXNOW_KEY}.txt`, "text/plain", INDEXNOW_KEY],
    ...BOTS.flatMap((bot) => [
      ["/", "text/html", "SoftwareApplication", bot],
      ["/llms.txt", "text/plain", "# Hoffle", bot],
    ]),
    ...pages.map((page) => [page.replace("https://hoffle.online", ""), "text/html", "<h1"]),
  ],
  (args) => expectText(...args),
);

console.log(`${pages.length} sitemap pages, ${BOTS.length} crawlers checked.`);
if (problems.length) {
  console.error(problems.map((p) => `  ✗ ${p}`).join("\n"));
  process.exit(1);
}
console.log("Everything is readable.");

if (process.argv.includes("--indexnow")) {
  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: "hoffle.online", key: INDEXNOW_KEY, urlList: pages }),
  });
  console.log(`IndexNow: ${res.status} ${res.statusText}`);
  if (!res.ok) process.exit(1);
}
