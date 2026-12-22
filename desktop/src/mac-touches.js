"use strict";

/**
 * The macOS touches: trackpad haptics, the menu-bar mic, the Dock menu and
 * bounce, notification replies, Now Playing, Quick Look, the share menu,
 * Handoff, dropped files, hoffle-desktop:// links, sleep and lock.
 *
 * The page talks to it through window.huddle.mac (notify-preload.js) and hears
 * back as "mac:event" { type, ... }. On other systems setup() does nothing.
 */

const { Menu, MenuItem, Notification, ShareMenu, powerMonitor, systemPreferences, nativeImage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const isMac = process.platform === "darwin";
const STATUSES = [["online", "Online"], ["idle", "Idle"], ["dnd", "Do Not Disturb"], ["invisible", "Invisible"]];
const MAX_FILES = 10;
const MAX_FILE_BYTES = 40 * 1024 * 1024;

/** What the page last said: the call, recent DMs and menu labels. */
let state = { inCall: false, muted: false, deafened: false, dms: [], labels: {} };
let ctx = null;
/** Files and links that arrived before the page could take them. */
let waiting = [];
/** Notifications still on screen; unreferenced ones lose their events. */
const notes = new Set();

let addon;
function native() {
  if (addon !== undefined) return addon;
  addon = null;
  if (!isMac) return addon;
  const file = ctx?.app.isPackaged
    ? path.join(process.resourcesPath, "hoffle-mac.node")
    : path.join(__dirname, "../native/bin/hoffle-mac.node");
  try {
    addon = require(file);
  } catch {
    // Not built (a development run without `node native/build.js mac`).
  }
  return addon;
}

function emit(type, extra) {
  const win = ctx?.mainWindow();
  const event = { type, ...extra };
  if (!win || win.isDestroyed() || win.webContents.isLoading()) {
    if (type === "files" || type === "open" || type === "link") waiting.push(event);
    return;
  }
  win.webContents.send("mac:event", event);
}

const label = (key, fallback) => String(state.labels?.[key] || fallback);

/** The call's lines for the menu-bar item and the Dock menu. */
function callItems() {
  if (!state.inCall) return [];
  return [
    { label: label("mute", "Mute"), type: "checkbox", checked: state.muted, click: () => emit("toggle-mute") },
    { label: label("deafen", "Deafen"), type: "checkbox", checked: state.deafened, click: () => emit("toggle-deafen") },
    { label: label("leave", "Leave voice"), click: () => emit("leave") },
    { type: "separator" },
  ];
}

/** Extra lines at the top of the tray menu (main.js refreshTrayMenu). */
function trayItems() {
  return isMac ? callItems() : [];
}

function refreshMenus() {
  ctx.refreshTrayMenu();
  const tray = ctx.tray();
  // A glyph beside the menu-bar icon says the mic's state while in a call.
  tray?.setTitle(!state.inCall ? "" : state.deafened ? "🔇" : state.muted ? "🎙̸" : "🎙");
  const dms = state.dms.slice(0, 5);
  ctx.app.dock?.setMenu(Menu.buildFromTemplate([
    ...callItems(),
    ...STATUSES.map(([status, name]) => ({ label: label(status, name), click: () => emit("status", { status }) })),
    ...(dms.length ? [{ type: "separator" }] : []),
    ...dms.map((dm) => ({
      label: String(dm.name),
      click: () => {
        ctx.showMain();
        emit("open", { channelId: String(dm.id) });
      },
    })),
  ]));
}

/**
 * A message notification that can be answered. Returns false when main.js should
 * show its plain one (not a Mac, or nothing to answer).
 */
function notify({ title, body, channelId }) {
  if (!isMac || !channelId || !Notification.isSupported()) return false;
  const note = new Notification({
    title: String(title || "Hoffle"),
    body: String(body || ""),
    hasReply: true,
    replyPlaceholder: label("reply", "Reply"),
    actions: [{ type: "button", text: label("markRead", "Mark as read") }],
  });
  const id = String(channelId);
  const done = () => notes.delete(note);
  note.on("click", () => {
    done();
    ctx.showMain();
    emit("open", { channelId: id });
  });
  note.on("reply", (_event, text) => {
    done();
    emit("reply", { channelId: id, text: String(text) });
  });
  note.on("action", () => {
    done();
    emit("read", { channelId: id });
  });
  note.on("close", done);
  notes.add(note);
  if (notes.size > 30) notes.delete(notes.values().next().value);
  note.show();
  return true;
}

/** Saves a same-server file into a temporary folder, with the page's cookies. */
async function download(url) {
  const target = new URL(String(url), ctx.appUrl());
  if (target.origin !== new URL(ctx.appUrl()).origin) return null;
  const response = await ctx.mainWindow().webContents.session.fetch(target.toString());
  if (!response.ok) return null;
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > MAX_FILE_BYTES) return null;
  const name = path.basename(decodeURIComponent(target.pathname)).replace(/[^\p{L}\p{N}._ -]/gu, "").replace(/^\.+/, "").slice(-120);
  const dir = path.join(os.tmpdir(), "hoffle-preview");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name || "attachment");
  fs.writeFileSync(file, data);
  return file;
}

function openFiles(paths) {
  const files = [];
  for (const file of paths.slice(0, MAX_FILES)) {
    try {
      const info = fs.statSync(file);
      if (!info.isFile() || info.size > MAX_FILE_BYTES) continue;
      files.push({ name: path.basename(file), data: fs.readFileSync(file) });
    } catch {
      // Unreadable: skip it.
    }
  }
  if (!files.length) return;
  ctx.showMain();
  emit("files", { files });
}

/**
 * Listeners that must be in place before the app is ready: a launch by dropping
 * a file on the Dock icon, or by a link, announces itself at once.
 */
function early(app) {
  if (!isMac) return;
  const queued = [];
  let pending = null;
  app.on("open-file", (event, file) => {
    event.preventDefault();
    queued.push(file);
    clearTimeout(pending);
    // Several files dropped together arrive one by one.
    pending = setTimeout(() => app.whenReady().then(() => ctx && openFiles(queued.splice(0))), 200);
  });
  app.on("open-url", (event, url) => {
    event.preventDefault();
    app.whenReady().then(() => emit("link", { url: String(url) }));
  });
}

/** Right-click in a text box: spelling, Look Up, the edit commands and Services. */
function textMenu(win) {
  win.webContents.on("context-menu", (_event, params) => {
    if (!params.isEditable) return;
    const menu = new Menu();
    for (const word of params.dictionarySuggestions.slice(0, 5)) {
      menu.append(new MenuItem({ label: word, click: () => win.webContents.replaceMisspelling(word) }));
    }
    if (params.misspelledWord) {
      menu.append(new MenuItem({
        label: label("learn", "Learn Spelling"),
        click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      }));
      menu.append(new MenuItem({ type: "separator" }));
    }
    if (params.selectionText) {
      menu.append(new MenuItem({ label: `Look Up “${params.selectionText.slice(0, 30)}”`, click: () => win.webContents.showDefinitionForSelection() }));
      menu.append(new MenuItem({ type: "separator" }));
    }
    for (const role of ["cut", "copy", "paste", "selectAll"]) menu.append(new MenuItem({ role }));
    menu.append(new MenuItem({ type: "separator" }));
    menu.append(new MenuItem({ role: "services" }));
    menu.popup({ window: win });
  });
}

/**
 * @param {object} options app, ipcMain, mainWindow(), showMain(), tray(),
 *   refreshTrayMenu(), appUrl()
 */
function setup(options) {
  if (!isMac) return;
  ctx = options;
  const { app, ipcMain } = ctx;
  const fromPage = (event) => event.sender === ctx.mainWindow()?.webContents;
  const on = (channel, handler) => ipcMain.on(channel, (event, ...args) => fromPage(event) && handler(...args));

  native()?.onCommand((command, seconds) => emit("media", { command, seconds }));
  on("mac:haptic", (pattern) => native()?.haptic(Number(pattern) || 0));
  on("mac:now-playing", (info) => native()?.nowPlaying(info && typeof info === "object" ? info : null));
  on("mac:state", (next) => {
    state = { ...state, ...next, dms: Array.isArray(next?.dms) ? next.dms : state.dms };
    refreshMenus();
  });
  on("mac:bounce", () => {
    if (!ctx.mainWindow()?.isFocused()) app.dock?.bounce("informational");
  });
  on("mac:handoff", (url) => {
    try {
      const target = new URL(String(url));
      if (target.origin === new URL(ctx.appUrl()).origin) {
        app.setUserActivity("online.deeppixel.huddle.view", {}, target.toString());
      }
    } catch {
      // Not a web address: nothing to hand off.
    }
  });
  on("mac:quick-look", async (url) => {
    try {
      const file = await download(url);
      if (file) ctx.mainWindow().previewFile(file);
    } catch {
      // Offline or gone: nothing to show.
    }
  });
  on("mac:share", async (item) => {
    try {
      const sharingItem = {};
      if (item?.file) {
        const file = await download(item.file);
        if (file) sharingItem.filePaths = [file];
      }
      if (item?.text) sharingItem.texts = [String(item.text)];
      if (item?.url && /^https?:/.test(item.url)) sharingItem.urls = [String(item.url)];
      if (Object.keys(sharingItem).length) new ShareMenu(sharingItem).popup({ window: ctx.mainWindow() });
    } catch {
      // Nothing shareable.
    }
  });
  ipcMain.handle("mac:accent", (event) => (fromPage(event) ? `#${systemPreferences.getAccentColor().slice(0, 6)}` : null));
  ipcMain.handle("mac:ready", (event) => {
    if (!fromPage(event)) return [];
    const events = waiting;
    waiting = [];
    return events;
  });
  systemPreferences.subscribeNotification("AppleColorPreferencesChangedNotification", () => emit("accent"));

  powerMonitor.on("resume", () => emit("wake"));
  powerMonitor.on("lock-screen", () => emit("screens-off"));
  powerMonitor.on("suspend", () => emit("screens-off"));

  app.on("browser-window-created", (_event, win) => textMenu(win));
}

module.exports = { early, setup, notify, trayItems };
