import { MARKDOWN_HEADERS, llmsFullTxt } from "../lib/llms";

export function GET() {
  return new Response(llmsFullTxt(), { headers: { ...MARKDOWN_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
}
