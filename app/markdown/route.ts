import { MARKDOWN_HEADERS, pageMarkdown } from "../lib/llms";

export const dynamic = "force-dynamic";

/** /docs/bots.md and friends; the worker sends them here as ?page=/docs/bots. */
export function GET(request: Request) {
  const page = new URL(request.url).searchParams.get("page") ?? "";
  const body = pageMarkdown(page);
  if (body === null) return new Response("Not found.\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  // The page itself is the one to list and cite, not its plain-text twin.
  return new Response(body, { headers: { ...MARKDOWN_HEADERS, Link: `<https://hoffle.online${page}>; rel="canonical"` } });
}
