import { useEffect, useRef } from "react";
import { apiFetch } from "../../lib/client";
import { DM_HOME } from "../../lib/chat/constants";
import { encryptForDm } from "../../lib/dm-e2ee-store";
import { tNow } from "../../lib/i18n-context";
import { hapticSwitch, installHaptics, macShell, type MacEvent } from "../../lib/mac-shell";
import type { useShellComposer } from "./use-shell-composer";

const FILE_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav",
  pdf: "application/pdf", txt: "text/plain",
};

/** A file or picture a message carries, under the pointer. */
function hoveredAttachment(): string | null {
  const hovered = Array.from(document.querySelectorAll(":hover")).pop();
  const node = hovered?.closest("a[href*='/api/uploads/'], img[src*='/api/uploads/']")
    ?? hovered?.querySelector("img[src*='/api/uploads/']");
  return node?.getAttribute("href") ?? node?.getAttribute("src") ?? null;
}

/**
 * What the Mac desktop app's shell shows and asks for: the menu-bar mic, the
 * Dock menu, notification replies, Now Playing, Handoff, Quick Look, dropped
 * files, the accent colour. Does nothing anywhere else.
 */
export function useMacShell(shell: ReturnType<typeof useShellComposer>): void {
  const { voice, user, dms, activeChannelId, activeServerId, lightbox, roomPlayer, hub } = shell;
  // The listeners are installed once and read the newest shell.
  const latest = useRef(shell);
  latest.current = shell;
  const signedIn = Boolean(user);

  useEffect(() => installHaptics(), []);

  const held = useRef(voice.pttHeld);
  useEffect(() => {
    if (held.current !== voice.pttHeld) hapticSwitch();
    held.current = voice.pttHeld;
  }, [voice.pttHeld]);

  const inCall = Boolean(voice.channelId);
  const recent = dms
    .filter((dm) => !dm.hidden)
    .slice()
    .sort((a, b) => String(b.lastAt ?? "").localeCompare(String(a.lastAt ?? "")))
    .slice(0, 5)
    .map((dm) => ({ id: dm.channelId, name: dm.user.displayName || dm.user.username }));
  const recentKey = JSON.stringify(recent);
  useEffect(() => {
    if (!signedIn) return;
    macShell()?.setState({
      inCall,
      muted: voice.muted,
      deafened: voice.deafened,
      dms: JSON.parse(recentKey),
      labels: {
        mute: tNow("mac.mute"), deafen: tNow("mac.deafen"), leave: tNow("mac.leave"),
        online: tNow("mac.online"), idle: tNow("mac.idle"), dnd: tNow("mac.dnd"), invisible: tNow("mac.invisible"),
        reply: tNow("mac.reply"), markRead: tNow("mac.markRead"), learn: tNow("mac.learnSpelling"),
      },
    });
  }, [signedIn, inCall, voice.muted, voice.deafened, recentKey]);

  const track = roomPlayer?.track;
  useEffect(() => {
    const mac = macShell();
    if (!mac) return;
    mac.nowPlaying(
      roomPlayer && track
        ? {
            title: track.title,
            artist: track.artist ?? "",
            duration: track.duration ?? 0,
            position: Math.max(0, roomPlayer.positionMs + (roomPlayer.paused ? 0 : hub.serverNow() - roomPlayer.updatedAt)) / 1000,
            paused: roomPlayer.paused,
          }
        : null,
    );
    // The position moves by itself; only a new state is worth telling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id, roomPlayer?.paused, roomPlayer?.positionMs, roomPlayer?.updatedAt]);

  useEffect(() => {
    if (!activeChannelId || !signedIn) return;
    const url = new URL(window.location.href);
    url.search = "";
    if (activeServerId && activeServerId !== DM_HOME) url.searchParams.set("server", activeServerId);
    url.searchParams.set("channel", activeChannelId);
    macShell()?.handoff(url.toString());
  }, [signedIn, activeServerId, activeChannelId]);

  // Space: Quick Look on the lightbox's picture, or the attachment under the pointer.
  useEffect(() => {
    const mac = macShell();
    if (!mac) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      const typing = target?.closest("input, textarea, [contenteditable='true']") as HTMLInputElement | null;
      if (typing && (typing.value ?? typing.textContent)) return;
      if (target?.closest("button, a, video, audio, [role='button']")) return;
      const url = lightbox ? lightbox.images[lightbox.index] : hoveredAttachment();
      if (!url) return;
      event.preventDefault();
      mac.quickLook(url);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [lightbox]);

  // "Use the Mac accent colour" (Accessibility settings) is off until chosen.
  useEffect(() => {
    const mac = macShell();
    if (!mac) return;
    const apply = () => {
      const root = document.documentElement.style;
      if (localStorage.getItem("huddle-mac-accent") !== "on") {
        root.removeProperty("--lavender");
        return;
      }
      void mac.accent().then((color) => color && root.setProperty("--lavender", color));
    };
    apply();
    window.addEventListener("huddle-mac-accent", apply);
    return () => window.removeEventListener("huddle-mac-accent", apply);
  }, []);

  useEffect(() => {
    const mac = macShell();
    if (!mac || !signedIn) return;

    const open = (channelId: string) => {
      const s = latest.current;
      const server = s.servers.find((item) => item.channels.some((channel) => channel.id === channelId));
      s.setActiveServerId(server ? server.id : DM_HOME);
      s.setActiveChannelId(channelId);
      s.setStageChannelId(null);
    };

    const reply = async (channelId: string, text: string) => {
      const s = latest.current;
      try {
        const isDm = !s.servers.some((server) => server.channels.some((channel) => channel.id === channelId));
        const content = isDm ? (await encryptForDm(s.user?.id, channelId, text)).content : text;
        await apiFetch("/api/messages", { method: "POST", body: JSON.stringify({ channelId, content }) });
        s.markChannelRead(channelId);
      } catch (error) {
        s.setNotice(error instanceof Error ? error.message : tNow("mac.notSent"));
      }
    };

    const onEvent = (event: MacEvent) => {
      const s = latest.current;
      const call = s.voice;
      const player = (action: Record<string, unknown>) => {
        if (call.channelId) s.hub.send({ t: "player", channelId: call.channelId, action } as never);
      };
      switch (event.type) {
        case "toggle-mute":
          if (call.channelId) call.toggleMute();
          break;
        case "toggle-deafen":
          if (call.channelId) call.toggleDeafen();
          break;
        case "leave":
          if (call.channelId) call.leave();
          break;
        case "status":
          if (event.status) void s.savePresence({ status: event.status });
          break;
        case "open":
          if (event.channelId) open(event.channelId);
          break;
        case "reply":
          if (event.channelId && event.text?.trim()) void reply(event.channelId, event.text.trim());
          break;
        case "read":
          if (event.channelId) s.markChannelRead(event.channelId);
          break;
        case "media": {
          const paused = s.roomPlayer?.paused;
          if (event.command === "next") player({ name: "skip" });
          else if (event.command === "seek") player({ name: "seek", positionMs: Math.round((event.seconds ?? 0) * 1000) });
          else if (event.command === "toggle" || (event.command === "play") === paused) player({ name: "toggle" });
          break;
        }
        case "files":
          if (!s.activeChannelId) {
            s.setNotice(tNow("mac.openFirst"));
            break;
          }
          s.acceptAttachment(
            (event.files ?? []).map((file) => new File([file.data as BlobPart], file.name, { type: FILE_TYPES[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? "" })),
          );
          break;
        case "screens-off":
          if (call.cameraOn) call.stopCamera();
          break;
        case "accent":
          window.dispatchEvent(new Event("huddle-mac-accent"));
          break;
        case "link": {
          // hoffle-desktop://mute, deafen, leave, status/<status>, open/<channel>. A web page can
          // follow such a link too, so none of them opens the mic.
          const url = new URL(event.url ?? "hoffle-desktop://none");
          const arg = decodeURIComponent(url.pathname.replace(/^\/+|\/+$/g, ""));
          if (url.host === "mute" && call.channelId && !call.muted) call.toggleMute();
          else if (url.host === "deafen" && call.channelId && !call.deafened) call.toggleDeafen();
          else if (url.host === "leave" && call.channelId) call.leave();
          else if (url.host === "open" && arg) open(arg);
          else if (url.host === "status" && ["online", "idle", "dnd", "invisible"].includes(arg)) {
            void s.savePresence({ status: arg as "online" });
          }
          break;
        }
      }
    };
    return mac.onEvent(onEvent);
  }, [signedIn]);
}
