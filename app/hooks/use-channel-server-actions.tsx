"use client";

import type { Dispatch, DragEvent, PointerEvent as ReactPointerEvent, SetStateAction } from "react";
import type { PublicChannel, PublicServer } from "@/lib/servers";
import {
  channelKindInfo,
  channelNameRules,
  CREATABLE_CHANNEL_KINDS,
  type ChannelKind,
} from "@/lib/channel-kinds";
import {
  clampVoiceBitrate,
  VOICE_BITRATE_DEFAULT,
  VOICE_BITRATE_MAX,
  VOICE_BITRATE_MIN,
} from "@/lib/voice-quality";
import {
  createFolder,
  moveToFolder,
  removeFromFolders,
  railEntries,
  type ServerFolder,
} from "@/lib/server-folders";
import { channelSpot, placeBefore, railSpot, type ChannelSpot, type RailBox, type RailSpot } from "@/lib/reorder";
import { startReorder } from "../lib/reorder-drag";
import type { ResolvedInvite } from "../components/server-invite-card";
import {
  channelKindCopy,
  channelKindIcon,
  channelKindLabel,
} from "../components/chat/channel-kind";
import { DM_HOME } from "../lib/chat/constants";
import { withArticle } from "../lib/chat/format";
import { apiFetch } from "../lib/client";
import { tNow } from "../lib/i18n-context";
import { fetchVoiceRegions } from "../lib/use-voice-regions";
import { regionLabel, type PublicVoiceRegion } from "@/lib/voice-regions";

export function useChannelServerActions({
  activeServer,
  activeServerId,
  servers,
  setServers,
  setActiveServerId,
  setActiveChannelId,
  setServerSettingsOpen,
  setResolvedInvites,
  setNotice,
  setKindMenu,
  canManageChannels,
  serverFolders,
  setServerFolders,
  loadServerFolders,
  openFolders,
  setOpenFolders,
  setCollapsedCats,
  voiceChannelId,
  leaveVoice,
  showCustomPrompt,
  showCustomConfirm,
  openVoiceInvite,
}: {
  activeServer: PublicServer | null;
  activeServerId: string | null;
  servers: PublicServer[];
  setServers: Dispatch<SetStateAction<PublicServer[]>>;
  setActiveServerId: Dispatch<SetStateAction<string | null>>;
  setActiveChannelId: Dispatch<SetStateAction<string | null>>;
  setServerSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setResolvedInvites: Dispatch<SetStateAction<Record<string, ResolvedInvite>>>;
  setNotice: Dispatch<SetStateAction<string>>;
  setKindMenu: Dispatch<SetStateAction<{ categoryId: string | null } | null>>;
  canManageChannels: boolean;
  serverFolders: ServerFolder[];
  setServerFolders: Dispatch<SetStateAction<ServerFolder[]>>;
  loadServerFolders: () => Promise<void>;
  openFolders: Set<string>;
  setOpenFolders: Dispatch<SetStateAction<Set<string>>>;
  setCollapsedCats: Dispatch<SetStateAction<Set<string>>>;
  voiceChannelId: string | null;
  leaveVoice: () => void;
  showCustomPrompt: (options: {
    title: string;
    message?: string;
    defaultValue?: string;
    placeholder?: string;
    confirmText?: string;
    maxLength?: number;
    onConfirm: (val?: string) => void;
  }) => void;
  /** An invite that names a voice room: open it and join it. */
  openVoiceInvite?: (channelId: string, kind: string) => void;
  showCustomConfirm: (options: {
    title: string;
    message?: string;
    isDanger?: boolean;
    confirmText?: string;
    cancelText?: string;
    onConfirm: () => void;
    onCancel?: () => void;
  }) => void;
}) {
  async function leaveServer(serverId: string) {
    try {
      const data = await apiFetch<{ servers: PublicServer[] }>(
        "/api/servers/membership",
        {
          method: "POST",
          body: JSON.stringify({ action: "leave", serverId }),
        },
      );
      setServers(data.servers);
      setServerSettingsOpen(false);
      setActiveServerId(data.servers[0]?.id || DM_HOME);
      setNotice(tNow("serverAction.left"));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not leave.");
    }
  }

  async function joinServerDirect(rawInput?: string) {
    if (!rawInput?.trim()) return;
    let code = rawInput.trim();
    const shortLink = code.match(/\/i\/([A-Za-z0-9_-]+)/);
    if (shortLink) code = shortLink[1];
    else if (code.includes("?") || code.includes("/")) {
      try {
        const url = new URL(code.startsWith("http") ? code : `https://${code}`);
        code =
          url.searchParams.get("code") ||
          url.searchParams.get("servercode") ||
          url.searchParams.get("invite") ||
          url.search.slice(1) ||
          code;
      } catch {
        const qIdx = code.indexOf("?");
        if (qIdx !== -1) code = code.slice(qIdx + 1);
      }
    }
    code = code
      .replace(/^code=/i, "")
      .replace(/^servercode=/i, "")
      .replace(/^invite=/i, "")
      .trim()
      .toUpperCase();
    if (!code) return;
    try {
      const data = await apiFetch<{
        serverId: string;
        channelId?: string | null;
        servers: PublicServer[];
        alreadyMember?: boolean;
      }>("/api/servers/membership", {
        method: "POST",
        body: JSON.stringify({ action: "join", code }),
      });
      setServers(data.servers);
      setActiveServerId(data.serverId);
      // The invite's channel, when it names one; otherwise the server's usual first channel.
      const invitedChannel = data.channelId
        ? data.servers.find((s) => s.id === data.serverId)?.channels.find((c) => c.id === data.channelId)
        : undefined;
      if (invitedChannel && channelKindInfo(invitedChannel.kind).appearsAsVoice) {
        openVoiceInvite?.(invitedChannel.id, invitedChannel.kind);
      } else if (data.channelId) setActiveChannelId(data.channelId);
      setResolvedInvites((prev) => {
        const existing = prev[code];
        if (!existing) return prev;
        return {
          ...prev,
          [code]: { ...existing, isMember: true },
        };
      });
      setNotice(data.alreadyMember ? tNow("serverAction.switched") : tNow("serverAction.joined"));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not join.");
    }
  }

  async function joinServerByCode() {
    showCustomPrompt({
      title: tNow("joinServer.title"),
      message: tNow("joinServer.message"),
      placeholder: tNow("joinServer.placeholder"),
      confirmText: tNow("joinServer.confirm"),
      onConfirm: async (rawInput) => {
        await joinServerDirect(rawInput);
      },
    });
  }

  async function createChannel(
    kind: ChannelKind,
    categoryId: string | null = null,
  ) {
    if (!activeServerId || activeServerId === DM_HOME) return;
    const copy = channelKindCopy(kind);
    showCustomPrompt({
      title: copy.title,
      message: copy.message,
      placeholder: copy.placeholder,
      confirmText: tNow("createChannel.create"),
      maxLength: channelNameRules(kind).maxLength,
      onConfirm: async (name) => {
        if (!name?.trim()) return;
        try {
          const data = await apiFetch<{ channelId: string; servers: PublicServer[] }>(
            "/api/channels",
            {
              method: "POST",
              body: JSON.stringify({ serverId: activeServerId, name: name.trim(), kind, categoryId }),
            },
          );
          setServers(data.servers);
          if (channelKindInfo(kind).text) setActiveChannelId(data.channelId);
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not create it.");
        }
      },
    });
  }

  async function changeChannelKind(channel: { id: string; name: string }, kind: ChannelKind) {
    try {
      const data = await apiFetch<{ servers: PublicServer[] }>(`/api/channels/${channel.id}`, {
        method: "PATCH",
        body: JSON.stringify({ kind }),
      });
      setServers(data.servers);
      setNotice(`#${channel.name} is now ${withArticle(channelKindLabel(kind))}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not change the channel type.");
    }
  }

  function renderKindMenu(categoryId: string | null) {
    return (
      <div className="channel-kind-menu" role="menu" aria-label="Channel type">
        {CREATABLE_CHANNEL_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            role="menuitem"
            onClick={() => {
              setKindMenu(null);
              void createChannel(kind, categoryId);
            }}
          >
            <span className="flex items-center gap-2">
              {channelKindIcon(kind)} {channelKindLabel(kind)}
            </span>
          </button>
        ))}
      </div>
    );
  }

  async function renameChannel(channel: PublicChannel) {
    showCustomPrompt({
      title: "Rename Channel",
      message: `Enter a new name for ${channel.name}:`,
      defaultValue: channel.name,
      confirmText: "Save Name",
      maxLength: 25,
      onConfirm: async (name) => {
        if (!name?.trim()) return;
        try {
          const data = await apiFetch<{ servers: PublicServer[] }>(
            `/api/channels/${channel.id}`,
            { method: "PATCH", body: JSON.stringify({ name: name.trim() }) },
          );
          setServers(data.servers);
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not rename it.");
        }
      },
    });
  }

  async function editChannelTopic(channel: PublicChannel) {
    showCustomPrompt({
      title: "Edit Channel Topic",
      message: `Set topic description for #${channel.name}:`,
      defaultValue: channel.topic || "",
      placeholder: "e.g. Plans, chaos, and meme sharing",
      confirmText: "Save Topic",
      onConfirm: async (topic) => {
        try {
          const data = await apiFetch<{ servers: PublicServer[] }>(
            `/api/channels/${channel.id}`,
            { method: "PATCH", body: JSON.stringify({ topic: topic?.trim() || "" }) },
          );
          setServers(data.servers);
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not save topic.");
        }
      },
    });
  }

  async function editChannelSlowmode(channel: PublicChannel) {
    showCustomPrompt({
      title: "Set Channel Slowmode Cooldown",
      message: "Seconds each member waits between messages here (0 turns it off, up to 300). Moderators are not slowed down.",
      defaultValue: String(channel.slowmode || 0),
      placeholder: "0",
      confirmText: "Set Slowmode",
      onConfirm: async (val) => {
        const sec = Math.max(0, Math.min(300, parseInt(val || "0", 10) || 0));
        try {
          const data = await apiFetch<{ servers: PublicServer[] }>(
            `/api/channels/${channel.id}`,
            { method: "PATCH", body: JSON.stringify({ slowmode: sec }) },
          );
          setServers(data.servers);
          setNotice(sec > 0 ? `Slowmode set to ${sec}s` : "Slowmode disabled");
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not set slowmode.");
        }
      },
    });
  }

  /** Age-restricted channels ask members to confirm they are 18+ before opening. */
  async function toggleChannelNsfw(channel: PublicChannel) {
    try {
      const data = await apiFetch<{ servers: PublicServer[] }>(
        `/api/channels/${channel.id}`,
        { method: "PATCH", body: JSON.stringify({ nsfw: !channel.nsfw }) },
      );
      setServers(data.servers);
      setNotice(channel.nsfw ? `#${channel.name} is no longer age-restricted.` : `#${channel.name} is now age-restricted.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not change the age restriction.");
    }
  }

  async function editChannelBitrate(channel: PublicChannel) {
    const current = Math.round(clampVoiceBitrate(channel.bitrate) / 1000);
    showCustomPrompt({
      title: `Voice Bitrate for ${channel.name}`,
      message:
        `The most each speaker sends, in kbps (${VOICE_BITRATE_MIN / 1000}–${VOICE_BITRATE_MAX / 1000}). ` +
        `64 is clear speech; go higher for music or singing. Above 192 is for rooms of up to ` +
        `10 people: it carries more detail but no backup for lost packets, so anyone on a ` +
        `shaky connection stays at 192.`,
      defaultValue: String(current),
      placeholder: String(VOICE_BITRATE_DEFAULT / 1000),
      confirmText: "Set Bitrate",
      onConfirm: async (value) => {
        const kbps = parseInt(value || "", 10);
        if (!Number.isFinite(kbps)) return;
        const bitrate = clampVoiceBitrate(kbps * 1000);
        try {
          const data = await apiFetch<{ servers: PublicServer[] }>(
            `/api/channels/${channel.id}`,
            { method: "PATCH", body: JSON.stringify({ bitrate }) },
          );
          setServers(data.servers);
          setNotice(`Voice bitrate set to ${bitrate / 1000} kbps`);
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not set the bitrate.");
        }
      },
    });
  }

  async function toggleChannelSoundboard(channel: PublicChannel) {
    const enable = channel.soundboard === false;
    try {
      const data = await apiFetch<{ servers: PublicServer[] }>(`/api/channels/${channel.id}`, {
        method: "PATCH",
        body: JSON.stringify({ soundboard: enable }),
      });
      setServers(data.servers);
      setNotice(enable ? `Soundboard on in ${channel.name}.` : `Soundboard off in ${channel.name}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not change the soundboard.");
    }
  }

  async function editChannelRegion(channel: PublicChannel) {
    let regions: PublicVoiceRegion[];
    try {
      regions = await fetchVoiceRegions();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : tNow("channelRegion.failed"));
      return;
    }
    if (!regions.length) {
      setNotice(tNow("channelRegion.none"));
      return;
    }
    const name = (region: PublicVoiceRegion) => regionLabel(region, tNow);
    const plain = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLocaleLowerCase();
    const auto = tNow("channelMenu.region.auto");
    const current = regions.find((region) => region.id === channel.rtcRegion);
    showCustomPrompt({
      title: tNow("channelRegion.title", { channel: channel.name }),
      message: `${tNow("channelRegion.message", { first: name(regions[0]) })}\n${[auto, ...regions.map(name)].map((one) => `• ${one}`).join("\n")}`,
      defaultValue: current ? name(current) : auto,
      placeholder: auto,
      confirmText: tNow("channelRegion.confirm"),
      onConfirm: async (value) => {
        const typed = plain(value || "");
        const picked = regions.find((region) => plain(name(region)) === typed || region.id === typed);
        if (!picked && typed !== plain(auto) && typed !== "auto") {
          setNotice(tNow("channelRegion.unknown"));
          return;
        }
        try {
          const data = await apiFetch<{ servers: PublicServer[] }>(
            `/api/channels/${channel.id}`,
            { method: "PATCH", body: JSON.stringify({ rtcRegion: picked?.id ?? "auto" }) },
          );
          setServers(data.servers);
          setNotice(tNow("channelRegion.set", { channel: channel.name, region: picked ? name(picked) : auto }));
        } catch (error) {
          setNotice(error instanceof Error ? error.message : tNow("channelRegion.failed"));
        }
      },
    });
  }

  async function deleteChannel(channel: PublicChannel) {
    showCustomConfirm({
      title: `Delete '${channel.name}'?`,
      message: "Are you sure? All messages in this channel will be permanently removed.",
      isDanger: true,
      confirmText: "Delete Channel",
      onConfirm: async () => {
        try {
          const data = await apiFetch<{ servers: PublicServer[] }>(
            `/api/channels/${channel.id}`,
            { method: "DELETE" },
          );
          setServers(data.servers);
          if (voiceChannelId === channel.id) leaveVoice();
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not delete it.");
        }
      },
    });
  }

  async function editServer() {
    if (!activeServer) return;
    setServerSettingsOpen(true);
  }

  function toggleCategory(id: string) {
    setCollapsedCats((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      window.localStorage.setItem("huddle-collapsed-cats", JSON.stringify([...next]));
      return next;
    });
  }

  async function addCategory() {
    if (!activeServerId || activeServerId === DM_HOME) return;
    showCustomPrompt({
      title: "Add Category",
      message: "Enter name for the new category:",
      placeholder: "e.g. Text Channels",
      confirmText: "Create Category",
      onConfirm: async (name) => {
        if (!name?.trim()) return;
        try {
          const data = await apiFetch<{ servers: PublicServer[] }>("/api/categories", {
            method: "POST",
            body: JSON.stringify({ serverId: activeServerId, name: name.trim() }),
          });
          setServers(data.servers);
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not create it.");
        }
      },
    });
  }

  async function renameCategory(categoryId: string, current: string) {
    showCustomPrompt({
      title: "Rename Category",
      message: `Enter new name for category "${current}":`,
      defaultValue: current,
      confirmText: "Save Name",
      onConfirm: async (name) => {
        if (!name?.trim() || name.trim() === current) return;
        try {
          const data = await apiFetch<{ servers: PublicServer[] }>(
            `/api/categories/${categoryId}`,
            { method: "PATCH", body: JSON.stringify({ name: name.trim() }) },
          );
          setServers(data.servers);
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not rename it.");
        }
      },
    });
  }

  async function deleteCategory(categoryId: string, name: string) {
    showCustomConfirm({
      title: `Delete Category '${name}'?`,
      message: `Are you sure you want to delete the "${name}" category? Channels inside it will remain uncategorized.`,
      isDanger: true,
      confirmText: "Delete Category",
      onConfirm: async () => {
        try {
          const data = await apiFetch<{ servers: PublicServer[] }>(
            `/api/categories/${categoryId}`,
            { method: "DELETE" },
          );
          setServers(data.servers);
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "Could not delete it.");
        }
      },
    });
  }

  async function dropChannel(
    draggedId: string,
    targetCategoryId: string | null,
    beforeChannelId: string | null,
  ) {
    if (!activeServerId || !canManageChannels) return;
    const all = (activeServer?.channels.filter((c) => c.kind !== "dm") || []).map((c) => ({ ...c }));
    const dragged = all.find((c) => c.id === draggedId);
    if (!dragged || draggedId === beforeChannelId) return;

    const lists = new Map<string, PublicChannel[]>();
    const keyOf = (id: string | null) => id ?? "__none__";
    for (const channel of all) {
      if (channel.id === draggedId) continue;
      const key = keyOf(channel.categoryId);
      const list = lists.get(key) || [];
      list.push(channel);
      lists.set(key, list);
    }
    for (const list of lists.values()) list.sort((a, b) => a.position - b.position);

    dragged.categoryId = targetCategoryId;
    const targetKey = keyOf(targetCategoryId);
    const targetList = lists.get(targetKey) || [];
    const index = beforeChannelId ? targetList.findIndex((c) => c.id === beforeChannelId) : -1;
    if (index < 0) targetList.push(dragged);
    else targetList.splice(index, 0, dragged);
    lists.set(targetKey, targetList);

    const payload: Array<{ id: string; categoryId: string | null; position: number }> = [];
    for (const [key, list] of lists) {
      list.forEach((channel, position) => {
        payload.push({
          id: channel.id,
          categoryId: key === "__none__" ? null : key,
          position,
        });
      });
    }

    const placed = new Map(payload.map((entry) => [entry.id, entry]));
    const before = activeServer!.channels;
    if (before.every((c) => {
      const next = placed.get(c.id);
      return !next || (next.categoryId === c.categoryId && next.position === c.position);
    })) return;
    setServers((current) => current.map((server) => server.id !== activeServerId ? server : {
      ...server,
      channels: server.channels
        .map((c) => ({ ...c, ...placed.get(c.id) }))
        .sort((a, b) => a.position - b.position),
    }));

    try {
      const data = await apiFetch<{ servers: PublicServer[] }>("/api/channels/reorder", {
        method: "POST",
        body: JSON.stringify({ serverId: activeServerId, channels: payload }),
      });
      setServers(data.servers);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not reorder.");
      void apiFetch<{ servers: PublicServer[] }>("/api/servers").then((data) => setServers(data.servers)).catch(() => undefined);
    }
  }

  /** Press and drag a channel row to arrange it (lib/reorder-drag.ts). */
  function channelDragProps(channel: PublicChannel) {
    if (!canManageChannels) return {};
    return {
      "data-reorder-channel": channel.id,
      // The browser's own drag of a picture or a selection would end the gesture.
      onDragStart: (event: DragEvent<HTMLElement>) => {
        if (!(event.target as Element).closest?.('[draggable="true"]')) event.preventDefault();
      },
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
        const row = event.currentTarget;
        startReorder<ChannelSpot>(event, () => {
          const nav = row.closest<HTMLElement>(".channel-nav");
          if (!nav) return null;
          return {
            scroller: nav,
            ghost: row.querySelector<HTMLElement>(".voice-room") ?? row,
            plan: (_x, y) => {
              const elements = [...nav.querySelectorAll<HTMLElement>("[data-reorder-group]")];
              const rowsIn = (element: HTMLElement) => [...element.querySelectorAll<HTMLElement>("[data-reorder-channel]")].map((r) => {
                const box = r.getBoundingClientRect();
                return { id: r.dataset.reorderChannel!, top: box.top, bottom: box.bottom };
              });
              // The simple view has no categories drawn: one flat list, taking the neighbour's category.
              const flat = elements.length === 0;
              const groups = flat ? [{ id: null, top: 0, head: null, collapsed: false, rows: rowsIn(nav).sort((a, b) => a.top - b.top) }] : elements.map((element) => {
                const head = element.querySelector<HTMLElement>(".category-head");
                return {
                  id: element.dataset.reorderGroup || null,
                  top: element.getBoundingClientRect().top,
                  head: head?.getBoundingClientRect() ?? null,
                  collapsed: element.hasAttribute("data-collapsed"),
                  rows: rowsIn(element),
                };
              });
              const spot = channelSpot(groups, y, channel.id);
              if (!spot) return null;
              if (flat) {
                const beside = spot.beforeId ?? groups[0].rows.filter((r) => r.id !== channel.id).at(-1)?.id;
                if (!beside) return null;
                spot.categoryId = activeServer?.channels.find((c) => c.id === beside)?.categoryId ?? null;
              }
              const box = nav.getBoundingClientRect();
              return {
                value: spot,
                line: spot.lineY === null ? null : { left: box.left + 8, top: spot.lineY, width: box.width - 16 },
                into: spot.lineY === null
                  ? elements.find((element) => element.dataset.reorderGroup === spot.categoryId)?.querySelector(".category-head")
                  : null,
              };
            },
            drop: (spot) => void dropChannel(channel.id, spot.categoryId, spot.beforeId),
          };
        });
      },
    };
  }

  /** The rail's servers in the order they are drawn, folders unpacked. */
  function railOrder(): string[] {
    return railEntries(servers, serverFolders).flatMap((entry) =>
      entry.kind === "folder" ? entry.servers.map((server) => server.id) : [entry.server.id]);
  }

  async function dropServer(draggedId: string, beforeServerId: string | null) {
    if (draggedId === beforeServerId) return;
    const order = placeBefore(railOrder(), draggedId, beforeServerId);
    const byId = new Map(servers.map((s) => [s.id, s]));
    if (order.every((id, index) => servers[index]?.id === id)) return;
    setServers(order.map((id) => byId.get(id)!));

    try {
      const data = await apiFetch<{ servers: PublicServer[] }>("/api/servers/reorder", {
        method: "POST",
        body: JSON.stringify({ servers: order.map((id, position) => ({ id, position })) }),
      });
      setServers(data.servers);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not reorder.");
    }
  }

  function saveServerFolders(next: ServerFolder[]) {
    setServerFolders(next);
    void apiFetch<{ folders: ServerFolder[] }>("/api/servers/folders", {
      method: "PUT",
      body: JSON.stringify({ folders: next }),
    }).catch((error) => {
      setNotice(error instanceof Error ? error.message : "Could not save folders.");
      void loadServerFolders().catch(() => undefined);
    });
  }

  function toggleFolderOpen(folderId: string) {
    setOpenFolders((current) => {
      const next = new Set(current);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      try {
        localStorage.setItem("huddle:open-folders", JSON.stringify([...next]));
      } catch {
        // Private mode: folders just start closed next time.
      }
      return next;
    });
  }

  function folderIdOf(serverId: string): string | null {
    return serverFolders.find((folder) => folder.serverIds.includes(serverId))?.id || null;
  }

  function dropOnRail(draggedId: string, spot: RailSpot) {
    if (spot.merge !== null) {
      const targetFolder = spot.merge === "folder" ? spot.id : folderIdOf(spot.id);
      saveServerFolders(
        targetFolder
          ? moveToFolder(serverFolders, draggedId, targetFolder)
          : createFolder(serverFolders, spot.id, draggedId, crypto.randomUUID()),
      );
      if (spot.merge === "server" && targetFolder && !openFolders.has(targetFolder)) toggleFolderOpen(targetFolder);
      return;
    }
    if (spot.folderId !== folderIdOf(draggedId)) {
      saveServerFolders(
        spot.folderId
          ? moveToFolder(serverFolders, draggedId, spot.folderId)
          : removeFromFolders(serverFolders, draggedId),
      );
    }
    void dropServer(draggedId, spot.beforeId);
  }

  function serverDragProps(server: PublicServer) {
    return {
      "data-reorder-server": server.id,
      onDragStart: (event: DragEvent<HTMLElement>) => event.preventDefault(),
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
        const item = event.currentTarget;
        startReorder<RailSpot>(event, () => {
          const rail = item.closest<HTMLElement>(".rail");
          if (!rail) return null;
          const draggedFolder = folderIdOf(server.id);
          return {
            scroller: rail,
            ghost: item.querySelector<HTMLElement>(".space-mark") ?? item,
            plan: (_x, y) => {
              const elements = [...rail.querySelectorAll<HTMLElement>("[data-reorder-server], [data-reorder-folder]")];
              const items = elements.map((element): RailBox => {
                const box = element.getBoundingClientRect();
                const folderId = element.dataset.reorderFolder;
                const id = folderId ?? element.dataset.reorderServer!;
                const members = folderId ? serverFolders.find((f) => f.id === folderId)?.serverIds ?? [] : [];
                return {
                  kind: folderId ? "folder" : "server",
                  id,
                  anchorId: folderId ? servers.find((s) => s.id !== server.id && members.includes(s.id))?.id ?? id : id,
                  folderId: folderId ? null : element.closest<HTMLElement>(".rail-folder.is-open")?.querySelector<HTMLElement>("[data-reorder-folder]")?.dataset.reorderFolder ?? null,
                  top: box.top,
                  bottom: box.bottom,
                };
              });
              const strips = [...rail.querySelectorAll<HTMLElement>(".rail-folder.is-open")].map((strip) => {
                const box = strip.getBoundingClientRect();
                const mark = strip.querySelector<HTMLElement>("[data-reorder-folder]")!;
                return { id: mark.dataset.reorderFolder!, top: box.top, bottom: box.bottom, markBottom: mark.getBoundingClientRect().bottom };
              });
              const spot = railSpot(items, strips, y, server.id, draggedFolder);
              if (!spot) return null;
              const box = rail.getBoundingClientRect();
              return {
                value: spot,
                line: spot.merge ? null : { left: box.left + 11, top: spot.lineY, width: box.width - 22 },
                into: spot.merge
                  ? elements.find((e) => (spot.merge === "folder" ? e.dataset.reorderFolder : e.dataset.reorderServer) === spot.id)
                  : null,
              };
            },
            drop: (spot) => dropOnRail(server.id, spot),
          };
        });
      },
    };
  }


  return {
    leaveServer,
    joinServerDirect,
    joinServerByCode,
    createChannel,
    changeChannelKind,
    renderKindMenu,
    renameChannel,
    editChannelTopic,
    editChannelSlowmode,
    toggleChannelNsfw,
    editChannelBitrate,
    toggleChannelSoundboard,
    editChannelRegion,
    deleteChannel,
    editServer,
    toggleCategory,
    addCategory,
    renameCategory,
    deleteCategory,
    dropChannel,
    channelDragProps,
    dropServer,
    saveServerFolders,
    toggleFolderOpen,
    folderIdOf,
    serverDragProps,
  };
}
