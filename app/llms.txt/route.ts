import { MARKDOWN_HEADERS, llmsTxt } from "../lib/llms";

export function GET() {
  return new Response(llmsTxt(), { headers: { ...MARKDOWN_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
}
