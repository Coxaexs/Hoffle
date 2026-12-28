"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Play, Plus, Radio, Search, X } from "lucide-react";
import { apiFetch } from "@/app/lib/client";
import { proxiedImage } from "@/app/lib/image-proxy";
import { startYouTubeHls, type YouTubeHlsResult } from "@/app/lib/youtube-hls";
import { extractYouTubeId } from "@/app/lib/watch-video";

export interface YouTubeBrowserVideo {
  id: string;
  title: string;
  thumbnail: string;
  channelTitle: string;
  duration: string;
}

export interface WatchYouTubeSelection {
  url: string;
  title: string;
  id?: string;
  sessionId?: string;
  duration?: number;
  mode: "hls" | "download";
}

export interface WatchYouTubeBrowserProps {
  /** Called once a video's rolling HLS (or fallback) stream is ready to play immediately. */
  onPlay: (selection: WatchYouTubeSelection) => void;
  /** Optional callback to add a video to the room's watch queue. */
  onQueue?: (selection: WatchYouTubeSelection) => void;
  /** What the main button says when it does not start the video straight away. */
  playLabel?: string;
  /** Optional callback to close or go back from the YouTube browser. */
  onBack?: () => void;
  /** Optional cap for HLS video bitrate (in Mbps). */
  maxBitrateMbps?: number;
  /** Disable interactions while an external action is running. */
  disabled?: boolean;
}

interface CategoryChip {
  id: string;
  label: string;
  query: string;
}

const CATEGORY_CHIPS: readonly CategoryChip[] = [
  { id: "trending-music", label: "Trending / Music", query: "trending music videos" },
  { id: "lofi", label: "Lo-Fi", query: "lofi hip hop beats" },
  { id: "podcasts", label: "Podcasts", query: "popular video podcasts" },
  { id: "trailers", label: "Trailers", query: "official movie trailers" },
  { id: "gaming", label: "Gaming", query: "gaming highlights" },
];

export function WatchYouTubeBrowser({
  onPlay,
  onQueue,
  playLabel,
  onBack,
  maxBitrateMbps,
  disabled = false,
}: WatchYouTubeBrowserProps) {
  const [query, setQuery] = useState("");
  const [activeChip, setActiveChip] = useState<string | null>(CATEGORY_CHIPS[0].id);
  const [videos, setVideos] = useState<YouTubeBrowserVideo[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [startingAction, setStartingAction] = useState<"play" | "queue" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchTokenRef = useRef(0);

  const runSearch = async (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) {
      setVideos([]);
      setSearchError(null);
      return;
    }
    const token = ++searchTokenRef.current;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await apiFetch<{ videos?: YouTubeBrowserVideo[] }>(
        `/api/youtube/search?q=${encodeURIComponent(trimmed)}`,
      );
      if (token !== searchTokenRef.current) return;
      const list = res.videos || [];
      setVideos(list);
      if (list.length === 0) {
        setSearchError("No videos found. Try another search or paste a YouTube link.");
      }
    } catch (error) {
      if (token !== searchTokenRef.current) return;
      setVideos([]);
      setSearchError(error instanceof Error ? error.message : "YouTube search failed.");
    } finally {
      if (token === searchTokenRef.current) {
        setSearching(false);
      }
    }
  };

  // Load initial category chip results on mount.
  useEffect(() => {
    void runSearch(CATEGORY_CHIPS[0].query);
  }, []);

  // Debounced search whenever the user types in the search bar.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const trimmed = query.trim();
    if (!trimmed) return;
    debounceRef.current = setTimeout(() => {
      void runSearch(trimmed);
    }, 350);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  const toSelection = (res: YouTubeHlsResult, fallbackTitle?: string): WatchYouTubeSelection => ({
    url: res.streamUrl,
    title: res.title || fallbackTitle || "YouTube Video",
    id: res.id,
    sessionId: res.sessionId,
    duration: res.duration,
    mode: res.mode,
  });

  const handleAction = async (
    urlOrQuery: string,
    action: "play" | "queue",
    key: string,
    fallbackTitle?: string,
  ) => {
    if (disabled || startingId) return;
    setStartingId(key);
    setStartingAction(action);
    setActionError(null);
    try {
      const result = await startYouTubeHls(urlOrQuery, { maxBitrateMbps });
      const selection = toSelection(result, fallbackTitle);
      if (action === "queue" && onQueue) {
        onQueue(selection);
      } else {
        onPlay(selection);
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not start YouTube stream.");
    } finally {
      setStartingId(null);
      setStartingAction(null);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    if (extractYouTubeId(trimmed)) {
      void handleAction(trimmed, "play", "__direct_url__");
      return;
    }
    setActiveChip(null);
    void runSearch(trimmed);
  };

  const handleChipClick = (chip: CategoryChip) => {
    setActiveChip(chip.id);
    setQuery("");
    setActionError(null);
    void runSearch(chip.query);
  };

  const busy = disabled || startingId !== null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: "4px 0",
      }}
    >
      {/* Search bar */}
      <form
        onSubmit={handleSubmit}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "6px 10px",
          borderRadius: 10,
          background: "var(--panel, rgba(20, 22, 28, 0.92))",
          border: "1px solid var(--line, rgba(255, 255, 255, 0.12))",
        }}
      >
        <Search size={15} style={{ opacity: 0.6, flexShrink: 0 }} />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (e.target.value.trim()) setActiveChip(null);
            setActionError(null);
          }}
          placeholder="Search YouTube or paste a link..."
          aria-label="Search YouTube or paste a link"
          disabled={disabled}
          autoFocus
          style={{
            flex: 1,
            minWidth: 0,
            background: "transparent",
            border: "none",
            outline: "none",
            color: "inherit",
            fontSize: 13,
          }}
        />
        {searching && <Loader2 size={14} className="animate-spin" style={{ opacity: 0.7 }} />}
        {query && !searching && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setActionError(null);
            }}
            aria-label="Clear search"
            style={{
              background: "transparent",
              border: "none",
              color: "inherit",
              opacity: 0.65,
              cursor: "pointer",
              padding: 2,
              display: "inline-flex",
            }}
          >
            <X size={14} />
          </button>
        )}
      </form>

      {/* Quick category chips */}
      <div
        role="tablist"
        aria-label="YouTube categories"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 6,
        }}
      >
        {CATEGORY_CHIPS.map((chip) => {
          const isActive = activeChip === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              disabled={busy}
              onClick={() => handleChipClick(chip)}
              style={{
                padding: "4px 10px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: isActive ? 600 : 500,
                cursor: busy ? "not-allowed" : "pointer",
                border: isActive
                  ? "1px solid var(--accent, #7c5cbf)"
                  : "1px solid var(--line, rgba(255, 255, 255, 0.14))",
                background: isActive
                  ? "var(--accent, #7c5cbf)"
                  : "var(--panel, rgba(255, 255, 255, 0.05))",
                color: isActive ? "#fff" : "inherit",
                transition: "background 0.12s, border-color 0.12s",
              }}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {/* Subtle instant stream status indicator */}
      {startingId && (
        <div
          role="status"
          aria-live="polite"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "7px 10px",
            borderRadius: 8,
            fontSize: 12,
            background: "rgba(124, 92, 191, 0.16)",
            border: "1px solid rgba(124, 92, 191, 0.35)",
            color: "var(--lr-accent, #e4d4ff)",
          }}
        >
          <Loader2 size={14} className="animate-spin" style={{ flexShrink: 0 }} />
          <Radio size={13} style={{ flexShrink: 0, opacity: 0.85 }} />
          <span>
            {startingAction === "queue"
              ? "Preparing instant stream (rolling buffer) for queue..."
              : "Instant stream (rolling buffer) — starting playback..."}
          </span>
        </div>
      )}

      {(actionError || searchError) && (
        <p className="lr-note" style={{ color: "#ff6b6b", margin: 0, fontSize: 12 }}>
          {actionError || searchError}
        </p>
      )}

      {/* Clean 3-column YouTube-style grid */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))",
          gap: 14,
          maxHeight: "52vh",
          overflowY: "auto",
          paddingRight: 4,
        }}
      >
        {videos.map((video) => {
          const isCardStarting = startingId === video.id;
          const watchUrl = `https://www.youtube.com/watch?v=${video.id}`;
          return (
            <div
              key={video.id}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 8,
                minWidth: 0,
                contentVisibility: "auto",
                containIntrinsicSize: "240px 210px",
              }}
            >
              {/* 16:9 Thumbnail — click directly to play for everyone */}
              <button
                type="button"
                className="lr-media-card-btn"
                disabled={busy}
                onClick={() => void handleAction(watchUrl, "play", video.id, video.title)}
                title={`Play ${video.title} for everyone`}
                style={{
                  position: "relative",
                  width: "100%",
                  height: 0,
                  padding: "0 0 56.25% 0",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  borderRadius: 11,
                  background: "#0d0e12",
                  overflow: "hidden",
                  cursor: busy ? "wait" : "pointer",
                  display: "block",
                }}
              >
                <img
                  src={proxiedImage(video.thumbnail)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    display: "block",
                  }}
                />
                {video.duration && (
                  <span
                    style={{
                      position: "absolute",
                      right: 6,
                      bottom: 6,
                      padding: "2px 6px",
                      borderRadius: 5,
                      background: "rgba(0, 0, 0, 0.85)",
                      color: "#fff",
                      fontSize: 11,
                      fontWeight: 600,
                      lineHeight: 1.2,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {video.duration}
                  </span>
                )}
              </button>

              {/* Metadata + Actions */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  padding: "8px 9px 9px",
                  flex: 1,
                }}
              >
                <div
                  title={video.title}
                  style={{
                    fontWeight: 600,
                    fontSize: 12.5,
                    lineHeight: 1.3,
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                    minHeight: "2.6em",
                  }}
                >
                  {video.title}
                </div>
                <div
                  title={video.channelTitle}
                  style={{
                    fontSize: 11,
                    opacity: 0.68,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {video.channelTitle}
                </div>
                <div style={{ display: "flex", gap: 6, marginTop: "auto", paddingTop: 2 }}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAction(watchUrl, "play", video.id, video.title)}
                    style={{
                      flex: 1,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 5,
                      padding: "5px 8px",
                      borderRadius: 6,
                      border: "none",
                      background: "var(--accent, #7c5cbf)",
                      color: "#fff",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: busy ? "not-allowed" : "pointer",
                      opacity: busy && !isCardStarting ? 0.55 : 1,
                    }}
                  >
                    {isCardStarting && startingAction === "play" ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Play size={13} />
                    )}
                    {playLabel ?? "Play Now"}
                  </button>
                  {onQueue && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAction(watchUrl, "queue", video.id, video.title)}
                      title="Add to queue"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 4,
                        padding: "5px 8px",
                        borderRadius: 6,
                        border: "1px solid var(--line, rgba(255, 255, 255, 0.16))",
                        background: "transparent",
                        color: "inherit",
                        fontSize: 12,
                        fontWeight: 500,
                        cursor: busy ? "not-allowed" : "pointer",
                        opacity: busy && !isCardStarting ? 0.55 : 1,
                      }}
                    >
                      {isCardStarting && startingAction === "queue" ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Plus size={12} />
                      )}
                      Queue
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {onBack && (
        <div className="lr-row" style={{ marginTop: 2 }}>
          <button type="button" onClick={onBack} disabled={disabled}>
            Back
          </button>
        </div>
      )}
    </div>
  );
}
