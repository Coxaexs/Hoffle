"use client";

import { apiUrl } from "./client";

export interface YouTubeHlsOptions {
  maxBitrateMbps?: number;
  startAt?: number;
}

export interface YouTubeHlsResult {
  streamUrl: string;
  title: string;
  id?: string;
  sessionId?: string;
  duration?: number;
  mode: "hls" | "download";
}

/**
 * Starts a rolling HLS YouTube stream so playback begins in ~2-3 seconds
 * without downloading the entire video first. Gracefully falls back to the
 * legacy `/api/youtube/download` endpoint if HLS is unavailable (404/501) or
 * returns an error.
 */
export async function startYouTubeHls(
  urlOrQuery: string,
  options: YouTubeHlsOptions = {},
): Promise<YouTubeHlsResult> {
  const input = urlOrQuery.trim();
  if (!input) {
    throw new Error("Missing YouTube URL or search query.");
  }

  const hlsBody: Record<string, unknown> = { url: input };
  if (typeof options.maxBitrateMbps === "number" && Number.isFinite(options.maxBitrateMbps) && options.maxBitrateMbps > 0) {
    hlsBody.maxBitrateMbps = options.maxBitrateMbps;
  }
  if (typeof options.startAt === "number" && Number.isFinite(options.startAt) && options.startAt > 0) {
    hlsBody.startAt = options.startAt;
  }

  try {
    const res = await fetch(apiUrl("/api/youtube/hls/start"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(hlsBody),
    });

    if (res.status === 401) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || "Sign in to watch this.");
    }

    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        id?: string;
        sessionId?: string;
        title?: string;
        duration?: number;
        streamUrl?: string;
      };
      if (data.ok && data.streamUrl) {
        return {
          streamUrl: data.streamUrl,
          title: data.title || input,
          id: data.id,
          sessionId: data.sessionId,
          duration: data.duration,
          mode: "hls",
        };
      }
    }
  } catch (error) {
    if (error instanceof Error && /sign in|unauthorized/i.test(error.message)) {
      throw error;
    }
    // Fall through to legacy download endpoint.
  }

  const fallbackRes = await fetch(apiUrl("/api/youtube/download"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: input }),
  });

  const fallbackData = (await fallbackRes.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    id?: string;
    title?: string;
    duration?: number;
    streamUrl?: string;
  };

  if (!fallbackRes.ok || !fallbackData.ok || !fallbackData.streamUrl) {
    throw new Error(fallbackData.error || "Failed to load YouTube video.");
  }

  return {
    streamUrl: fallbackData.streamUrl,
    title: fallbackData.title || input,
    id: fallbackData.id,
    duration: fallbackData.duration,
    mode: "download",
  };
}
