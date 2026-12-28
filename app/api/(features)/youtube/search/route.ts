import { currentUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

interface YouTubeVideo {
  id: string;
  title: string;
  thumbnail: string;
  channelTitle: string;
  duration: string;
}

interface InvidiousVideo {
  videoId: string;
  title: string;
  videoThumbnails: Array<{ quality: string; url: string; width: number; height: number }>;
  author: string;
  authorId: string;
  lengthSeconds: number;
  viewCount: number;
}

function parseDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

// Invidious instances (public, no API key needed)
const INVIDIOUS_INSTANCES = [
  "https://yewtu.be",
  "https://invidious.snopyta.org",
  "https://invidious.nerdvpn.de",
  "https://yewtu.be",
];

async function fetchFromInvidious(query: string): Promise<YouTubeVideo[]> {
  for (const instance of INVIDIOUS_INSTANCES) {
    try {
      const url = `${instance}/api/v1/search?q=${encodeURIComponent(query)}&type=video&page=1`;
      const res = await fetch(url, {
        headers: { "Accept": "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const data: InvidiousVideo[] = await res.json();
      const videos: YouTubeVideo[] = (data || []).slice(0, 15).map((item: InvidiousVideo) => {
        const thumb = item.videoThumbnails?.find(t => t.quality === "high")?.url
          || item.videoThumbnails?.[0]?.url
          || `https://img.youtube.com/vi/${item.videoId}/hqdefault.jpg`;
        return {
          id: item.videoId,
          title: item.title,
          thumbnail: thumb,
          channelTitle: item.author,
          duration: parseDuration(item.lengthSeconds),
        };
      });
      return videos;
    } catch (e) {
      console.warn(`Invidious instance ${instance} failed:`, e);
      continue;
    }
  }
  return [];
}

async function fetchFromYouTubeHtml(query: string): Promise<YouTubeVideo[]> {
  try {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const marker = "var ytInitialData = ";
    const start = html.indexOf(marker);
    if (start < 0) return [];
    const jsonStart = start + marker.length;
    const end = html.indexOf(";</script>", jsonStart);
    if (end < 0) return [];
    const data = JSON.parse(html.slice(jsonStart, end)) as {
      contents?: {
        twoColumnSearchResultsRenderer?: {
          primaryContents?: {
            sectionListRenderer?: {
              contents?: Array<{
                itemSectionRenderer?: {
                  contents?: Array<{ videoRenderer?: Record<string, unknown> }>;
                };
              }>;
            };
          };
        };
      };
    };
    const sections = data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents ?? [];
    const videos: YouTubeVideo[] = [];
    for (const section of sections) {
      const items = section.itemSectionRenderer?.contents ?? [];
      for (const item of items) {
        const vr = item.videoRenderer as {
          videoId?: string;
          title?: { runs?: Array<{ text?: string }>; simpleText?: string };
          ownerText?: { runs?: Array<{ text?: string }> };
          longBylineText?: { runs?: Array<{ text?: string }> };
          lengthText?: { simpleText?: string };
          thumbnail?: { thumbnails?: Array<{ url?: string }> };
        } | undefined;
        if (!vr?.videoId) continue;
        const title = vr.title?.runs?.map((r) => r.text ?? "").join("") || vr.title?.simpleText || "";
        if (!title) continue;
        const channelTitle =
          vr.ownerText?.runs?.[0]?.text ||
          vr.longBylineText?.runs?.[0]?.text ||
          "YouTube";
        const duration = vr.lengthText?.simpleText || "LIVE";
        const thumbs = vr.thumbnail?.thumbnails;
        const thumbnail =
          thumbs?.[thumbs.length - 1]?.url ||
          `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`;
        videos.push({ id: vr.videoId, title, thumbnail, channelTitle, duration });
        if (videos.length >= 15) return videos;
      }
    }
    return videos;
  } catch (e) {
    console.warn("Direct YouTube HTML search failed:", e);
    return [];
  }
}

export async function GET(request: Request) {
  const user = await currentUser(request);
  if (!user) return unauthorized();

  const url = new URL(request.url);
  const query = url.searchParams.get("q")?.trim();
  if (!query) return Response.json({ videos: [] });

  try {
    let videos = await fetchFromYouTubeHtml(query);
    if (videos.length === 0) {
      videos = await fetchFromInvidious(query);
    }
    return Response.json({ videos });
  } catch (error) {
    console.error("YouTube search error:", error);
    return Response.json({ videos: [], error: "Search failed" }, { status: 500 });
  }
}