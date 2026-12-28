"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  Film,
  Key,
  Loader2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Tv,
  Unplug,
  User,
} from "lucide-react";
import { apiFetch, apiUrl } from "../lib/client";
import type { MediaItem, MediaLibraryFolder, MediaServerKind } from "@/lib/personal-media";

export interface WatchPersonalLibraryProps {
  /** `length` is the film's length in seconds, when the library knows it. */
  onPlay: (url: string, title: string, length?: number) => void;
  onQueue?: (url: string, title: string, length?: number) => void;
  maxQuality?: "4" | "8" | "original";
  disabled?: boolean;
}

interface ConnectionStatus {
  connected: boolean;
  kind?: MediaServerKind;
  serverUrl?: string;
  serverName?: string;
}

function formatRuntime(ticks?: number): string | null {
  if (!ticks || ticks <= 0) return null;
  const totalMinutes = Math.round(ticks / 10_000_000 / 60);
  if (totalMinutes < 1) return null;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

function displayItemTitle(item: MediaItem): string {
  if (item.type === "Episode" && item.seriesName) {
    const ep =
      item.seasonNumber != null && item.episodeNumber != null
        ? ` S${item.seasonNumber}E${item.episodeNumber}`
        : "";
    return `${item.seriesName}${ep} · ${item.name}`;
  }
  return item.productionYear ? `${item.name} (${item.productionYear})` : item.name;
}

export function WatchPersonalLibrary({
  onPlay,
  onQueue,
  maxQuality = "4",
  disabled = false,
}: WatchPersonalLibraryProps) {
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  // Connect form state
  const [kind, setKind] = useState<MediaServerKind>("jellyfin");
  const [serverUrl, setServerUrl] = useState("");
  const [authMode, setAuthMode] = useState<"apikey" | "login">("apikey");
  const [apiKey, setApiKey] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Connected library browser state
  const [libraries, setLibraries] = useState<MediaLibraryFolder[]>([]);
  const [selectedLibrary, setSelectedLibrary] = useState<string>("");
  const [drillSeries, setDrillSeries] = useState<{ id: string; name: string } | null>(null);
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [browserError, setBrowserError] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await apiFetch<ConnectionStatus>("/api/watch/personal");
      setStatus(res);
    } catch {
      setStatus({ connected: false });
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  const loadLibraries = useCallback(async () => {
    try {
      const res = await apiFetch<{ libraries: MediaLibraryFolder[] }>(
        "/api/watch/personal/library?action=libraries",
      );
      setLibraries(res.libraries || []);
    } catch {
      setLibraries([]);
    }
  }, []);

  const loadItems = useCallback(async (parentId: string, searchTerm: string) => {
    setLoadingItems(true);
    setBrowserError(null);
    try {
      const params = new URLSearchParams({ action: "items", limit: "48" });
      if (parentId) params.set("parentId", parentId);
      if (searchTerm.trim()) params.set("search", searchTerm.trim());
      const res = await apiFetch<{ items: MediaItem[] }>(
        `/api/watch/personal/library?${params}`,
      );
      setItems(res.items || []);
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : "Could not load library items.");
    } finally {
      setLoadingItems(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const activeParentId = drillSeries ? drillSeries.id : selectedLibrary;

  useEffect(() => {
    if (!status?.connected) return;
    void loadLibraries();
    void loadItems(activeParentId, search);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.connected, activeParentId]);

  useEffect(() => {
    if (!status?.connected) return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      void loadItems(activeParentId, search);
    }, 350);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [search, activeParentId, status?.connected, loadItems]);

  const handleConnect = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setConnecting(true);
    try {
      const payload =
        authMode === "apikey"
          ? { kind, serverUrl: serverUrl.trim(), apiKey: apiKey.trim() }
          : { kind, serverUrl: serverUrl.trim(), username: username.trim(), password };
      const res = await apiFetch<ConnectionStatus>("/api/watch/personal", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setStatus(res);
      setApiKey("");
      setPassword("");
      setSelectedLibrary("");
      setSearch("");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Connection failed.");
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setBrowserError(null);
    try {
      await apiFetch("/api/watch/personal", { method: "DELETE" });
      setStatus({ connected: false });
      setLibraries([]);
      setItems([]);
      setSelectedLibrary("");
      setSearch("");
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : "Failed to disconnect.");
    } finally {
      setDisconnecting(false);
    }
  };

  const handlePlayItem = async (item: MediaItem, mode: "play" | "queue" = "play") => {
    if (disabled || startingId) return;
    if (item.type === "Series") {
      setDrillSeries({ id: item.id, name: item.name });
      setSearch("");
      return;
    }
    setStartingId(item.id);
    setBrowserError(null);
    try {
      const title = displayItemTitle(item);
      const res = await apiFetch<{ ok: boolean; streamUrl: string; title: string }>(
        "/api/watch/personal/library",
        {
          method: "POST",
          body: JSON.stringify({
            itemId: item.id,
            title,
            quality: maxQuality,
          }),
        },
      );
      if (!res.streamUrl) throw new Error("Failed to start personal stream.");
      const length = item.runTimeTicks ? Math.round(item.runTimeTicks / 10_000_000) : undefined;
      if (mode === "queue" && onQueue) {
        onQueue(res.streamUrl, res.title || title, length);
      } else {
        onPlay(res.streamUrl, res.title || title, length);
      }
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : "Could not start playback.");
    } finally {
      setStartingId(null);
    }
  };

  if (loadingStatus) {
    return (
      <div className="lr-note" style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 0" }}>
        <Loader2 size={14} className="animate-spin" />
        <span>Checking personal media library...</span>
      </div>
    );
  }

  if (!status?.connected) {
    return (
      <form
        onSubmit={handleConnect}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          padding: 10,
          borderRadius: 10,
          background: "rgba(255,255,255,0.04)",
          border: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <div className="lr-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
            <Server size={14} /> Connect Personal Library
          </strong>
          <div className="lr-row" style={{ gap: 4 }} role="radiogroup" aria-label="Media server type">
            {(["jellyfin", "emby"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={kind === option}
                className={kind === option ? "lr-on" : undefined}
                onClick={() => setKind(option)}
                style={{ textTransform: "capitalize" }}
              >
                {option}
              </button>
            ))}
          </div>
        </div>

        <input
          type="url"
          value={serverUrl}
          onChange={(e) => setServerUrl(e.target.value)}
          placeholder="https://media.example.com"
          aria-label="Media server URL"
          required
          disabled={connecting || disabled}
        />

        <div className="lr-row" style={{ gap: 4 }} role="tablist" aria-label="Authentication method">
          <button
            type="button"
            role="tab"
            aria-selected={authMode === "apikey"}
            className={authMode === "apikey" ? "lr-on" : undefined}
            onClick={() => setAuthMode("apikey")}
          >
            <Key size={12} /> API Key
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={authMode === "login"}
            className={authMode === "login" ? "lr-on" : undefined}
            onClick={() => setAuthMode("login")}
          >
            <User size={12} /> Username &amp; Password
          </button>
        </div>

        {authMode === "apikey" ? (
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="Paste API key from Dashboard → API Keys"
            aria-label="API Key"
            required
            disabled={connecting || disabled}
          />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username"
              aria-label="Media server username"
              required
              disabled={connecting || disabled}
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              aria-label="Media server password"
              disabled={connecting || disabled}
            />
          </div>
        )}

        <div className="lr-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <small className="lr-note" style={{ display: "inline-flex", alignItems: "center", gap: 4, margin: 0 }}>
            <Lock size={11} /> Encrypted at rest; never shared with room viewers.
          </small>
          <button type="submit" disabled={connecting || disabled || !serverUrl.trim()}>
            {connecting ? <Loader2 size={13} className="animate-spin" /> : <Server size={13} />} Connect
          </button>
        </div>

        {formError && (
          <p className="lr-note" style={{ color: "#ff6b6b", margin: 0 }}>
            {formError}
          </p>
        )}
      </form>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: 10,
        borderRadius: 10,
        background: "rgba(255,255,255,0.04)",
        border: "1px solid rgba(255,255,255,0.08)",
      }}
    >
      <div className="lr-row" style={{ justifyContent: "space-between", alignItems: "center", gap: 6 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <Server size={14} />
          <strong style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {status.serverName || "Personal Server"}
          </strong>
          <small
            style={{
              textTransform: "uppercase",
              fontSize: 10,
              padding: "1px 5px",
              borderRadius: 999,
              background: "rgba(255,255,255,0.1)",
              opacity: 0.85,
            }}
          >
            {status.kind || "jellyfin"}
          </small>
        </div>
        <div className="lr-row" style={{ gap: 4 }}>
          <button
            type="button"
            onClick={() => void loadItems(selectedLibrary, search)}
            disabled={loadingItems}
            title="Refresh library"
            aria-label="Refresh library"
          >
            <RefreshCw size={12} className={loadingItems ? "animate-spin" : undefined} />
          </button>
          <button
            type="button"
            onClick={() => void handleDisconnect()}
            disabled={disconnecting}
            title="Disconnect personal server"
          >
            {disconnecting ? <Loader2 size={12} className="animate-spin" /> : <Unplug size={12} />} Disconnect
          </button>
        </div>
      </div>

      {/* Library folder pills or Series breadcrumb */}
      {drillSeries ? (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            onClick={() => {
              setDrillSeries(null);
              setSearch("");
            }}
            style={{ padding: "3px 8px", minHeight: 26, fontSize: 11.5 }}
          >
            <ArrowLeft size={12} /> Back
          </button>
          <strong style={{ fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {drillSeries.name}
          </strong>
        </div>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }} role="tablist" aria-label="Media libraries">
          <button
            type="button"
            role="tab"
            aria-selected={selectedLibrary === ""}
            className={selectedLibrary === "" ? "lr-on" : undefined}
            onClick={() => setSelectedLibrary("")}
          >
            All
          </button>
          {libraries.map((lib) => (
            <button
              key={lib.id}
              type="button"
              role="tab"
              aria-selected={selectedLibrary === lib.id}
              className={selectedLibrary === lib.id ? "lr-on" : undefined}
              onClick={() => setSelectedLibrary(lib.id)}
            >
              {lib.name}
            </button>
          ))}
        </div>
      )}

      {/* Search bar */}
      <div className="lr-row" style={{ alignItems: "center", gap: 6 }}>
        <Search size={13} style={{ opacity: 0.65, flexShrink: 0 }} />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search movies, shows, episodes..."
          aria-label="Search personal library"
          style={{ flex: 1 }}
        />
      </div>

      {browserError && (
        <p className="lr-note" style={{ color: "#ff6b6b", margin: 0 }}>
          {browserError}
        </p>
      )}

      {/* Clean lightweight Jellyfin-style poster grid */}
      {loadingItems ? (
        <div className="lr-note" style={{ display: "flex", alignItems: "center", gap: 6, padding: "12px 0" }}>
          <Loader2 size={14} className="animate-spin" />
          <span>Loading library...</span>
        </div>
      ) : items.length === 0 ? (
        <p className="lr-note" style={{ margin: "6px 0" }}>
          No matching media items found.
        </p>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))",
            gap: 14,
            maxHeight: "52vh",
            overflowY: "auto",
            paddingRight: 4,
          }}
        >
          {items.map((item) => {
            const runtime = formatRuntime(item.runTimeTicks);
            const isStarting = startingId === item.id;
            const isSeries = item.type === "Series";
            const title = displayItemTitle(item);
            const epTag =
              item.type === "Episode" && item.seasonNumber != null && item.episodeNumber != null
                ? `S${item.seasonNumber}E${item.episodeNumber}`
                : null;
            return (
              <div
                key={item.id}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  minWidth: 0,
                  contentVisibility: "auto",
                  containIntrinsicSize: "145px 265px",
                }}
              >
                <button
                  type="button"
                  className="lr-media-card-btn"
                  disabled={disabled || Boolean(startingId)}
                  onClick={() => void handlePlayItem(item, "play")}
                  title={isSeries ? `Browse episodes of ${item.name}` : `Play ${title}`}
                  style={{
                    position: "relative",
                    width: "100%",
                    height: 0,
                    padding: "0 0 150% 0",
                    border: "1px solid rgba(255,255,255,0.08)",
                    borderRadius: 10,
                    background: "rgba(255,255,255,0.06)",
                    overflow: "hidden",
                    cursor: disabled || startingId ? "wait" : "pointer",
                    display: "block",
                  }}
                >
                  {item.hasPoster ? (
                    <img
                      src={apiUrl(
                        `/api/watch/personal/library?action=poster&itemId=${encodeURIComponent(item.id)}`,
                      )}
                      alt={item.name}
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
                  ) : (
                    <span
                      style={{
                        position: "absolute",
                        inset: 0,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: 0.45,
                      }}
                    >
                      {item.type === "Episode" || isSeries ? <Tv size={28} /> : <Film size={28} />}
                    </span>
                  )}
                  {(runtime || epTag || isSeries) && (
                    <span
                      style={{
                        position: "absolute",
                        right: 6,
                        bottom: 6,
                        padding: "2px 6px",
                        borderRadius: 5,
                        background: "rgba(0,0,0,0.82)",
                        color: "#fff",
                        fontSize: 11,
                        fontWeight: 600,
                        lineHeight: 1.2,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 2,
                      }}
                    >
                      {isStarting ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : isSeries ? (
                        <>
                          <span>Episodes</span>
                          <ChevronRight size={11} />
                        </>
                      ) : (
                        epTag || runtime
                      )}
                    </span>
                  )}
                </button>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 6, padding: "0 2px" }}>
                  <button
                    type="button"
                    className="lr-media-card-btn"
                    disabled={disabled || Boolean(startingId)}
                    onClick={() => void handlePlayItem(item, "play")}
                    title={item.name}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      padding: 0,
                      border: 0,
                      background: "transparent",
                      color: "inherit",
                      textAlign: "left",
                      cursor: disabled || startingId ? "wait" : "pointer",
                      display: "flex",
                      flexDirection: "column",
                      gap: 2,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        lineHeight: 1.3,
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      }}
                    >
                      {item.name}
                    </span>
                    <small style={{ fontSize: 11.5, opacity: 0.65 }}>
                      {[item.productionYear, isSeries ? "TV Show" : runtime].filter(Boolean).join(" · ") || item.type}
                    </small>
                  </button>
                  {!isSeries && onQueue && (
                    <button
                      type="button"
                      disabled={disabled || Boolean(startingId)}
                      onClick={() => void handlePlayItem(item, "queue")}
                      title={`Add ${item.name} to room queue`}
                      style={{
                        minHeight: 24,
                        padding: "0 6px",
                        fontSize: 11,
                        borderRadius: 6,
                        flexShrink: 0,
                      }}
                    >
                      <Plus size={12} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
