"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { MessageSquare, Pin, PinOff, Send, Volume2, X } from "lucide-react";

export interface RoomChatMessage {
  id: string;
  authorId: string;
  authorName: string;
  avatarUrl?: string | null;
  content: string;
  createdAt: number;
}

export interface LivingRoomChatProps {
  messages: RoomChatMessage[];
  onSend: (text: string, opts?: { tts?: boolean }) => void | Promise<void>;
  myUserId?: string | null;
  controlsHidden?: boolean;
  /** Optional callback when input focuses/blurs so 3D WASD keys pause cleanly. */
  onInputFocusChange?: (focused: boolean) => void;
}

const PASSIVE_LIMIT = 5;
const TOAST_LIFETIME_MS = 5_000;
const TOAST_FADE_MS = 1_000;

function isEditableElement(el: EventTarget | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  const ce = el.getAttribute("contenteditable");
  if (ce === "" || ce === "true") return true;
  return Boolean(
    el.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]'),
  );
}

function formatMessageTime(ts: number): string {
  try {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  } catch {
    return "";
  }
}

export function LivingRoomChat({
  messages,
  onSend,
  myUserId = null,
  controlsHidden = false,
  onInputFocusChange,
}: LivingRoomChatProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [feedHovered, setFeedHovered] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toasts, setToasts] = useState<Array<{ msg: RoomChatMessage; receivedAt: number }>>([]);
  const [now, setNow] = useState(() => Date.now());

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set(messages.map((m) => m.id)));
  const isInputFocusedRef = useRef(false);

  const notifyFocus = useCallback(
    (focused: boolean) => {
      if (isInputFocusedRef.current === focused) return;
      isInputFocusedRef.current = focused;
      onInputFocusChange?.(focused);
    },
    [onInputFocusChange],
  );

  // Track newly arriving messages: bump unread count and pop a brief 5s toast.
  // Existing history messages seeded at mount never appear as floating toasts.
  useEffect(() => {
    const seen = seenIdsRef.current;
    const arrived: RoomChatMessage[] = [];
    let addedUnread = 0;
    for (const msg of messages) {
      if (!seen.has(msg.id)) {
        seen.add(msg.id);
        arrived.push(msg);
        if (!drawerOpen && msg.authorId !== myUserId) {
          addedUnread += 1;
        }
      }
    }
    if (addedUnread > 0) {
      setUnreadCount((prev) => prev + addedUnread);
    }
    if (arrived.length > 0 && !drawerOpen) {
      const ts = Date.now();
      setNow(ts);
      setToasts((prev) => [
        ...prev,
        ...arrived.map((msg) => ({ msg, receivedAt: ts })),
      ].slice(-PASSIVE_LIMIT));
    }
  }, [messages, drawerOpen, myUserId]);

  // Clear unread count and floating toasts when drawer opens
  useEffect(() => {
    if (drawerOpen) {
      setUnreadCount(0);
      setToasts([]);
    }
  }, [drawerOpen]);

  // Auto-scroll drawer to newest message
  useEffect(() => {
    if (!drawerOpen) return;
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [drawerOpen, messages.length]);

  // Expire floating toasts after 5 seconds (paused while hovered)
  useEffect(() => {
    if (drawerOpen || toasts.length === 0 || feedHovered) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      setToasts((prev) => prev.filter((item) => t - item.receivedAt < TOAST_LIFETIME_MS));
    }, 250);
    return () => window.clearInterval(id);
  }, [drawerOpen, toasts.length, feedHovered]);

  // Focus input whenever composer opens
  useEffect(() => {
    if (!composerOpen) return;
    const el = inputRef.current;
    if (el) {
      el.focus();
    }
  }, [composerOpen]);

  // Clean up focus notification on unmount
  useEffect(() => {
    return () => {
      if (isInputFocusedRef.current) {
        isInputFocusedRef.current = false;
        onInputFocusChange?.(false);
      }
    };
  }, [onInputFocusChange]);

  const closeComposer = useCallback(() => {
    setComposerOpen(false);
    if (inputRef.current && document.activeElement === inputRef.current) {
      inputRef.current.blur();
    }
    notifyFocus(false);
  }, [notifyFocus]);

  const openComposer = useCallback(() => {
    setComposerOpen(true);
    // Focus synchronously if input is already mounted (e.g. drawer open)
    if (inputRef.current) {
      inputRef.current.focus();
    }
  }, []);

  const toggleDrawer = useCallback(() => {
    setDrawerOpen((prev) => {
      const next = !prev;
      if (!next) {
        setPinned(false);
      }
      return next;
    });
  }, []);

  // Global keyboard shortcuts: Enter / T (quick-type), C (drawer), Escape (close)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const active = document.activeElement;
      const targetIsOurInput =
        inputRef.current !== null &&
        (e.target === inputRef.current || active === inputRef.current);

      if (e.key === "Escape") {
        if (targetIsOurInput || composerOpen) {
          e.preventDefault();
          closeComposer();
          return;
        }
        if (isEditableElement(e.target) || isEditableElement(active)) {
          return;
        }
        if (drawerOpen && !pinned) {
          e.preventDefault();
          setDrawerOpen(false);
        }
        return;
      }

      // Never hijack keys while typing in any editable element
      if (isEditableElement(e.target) || isEditableElement(active)) {
        return;
      }

      const key = e.key.toLowerCase();
      if (key === "t" || e.key === "Enter") {
        e.preventDefault();
        openComposer();
        return;
      }

      if (key === "c") {
        e.preventDefault();
        toggleDrawer();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [composerOpen, drawerOpen, pinned, closeComposer, openComposer, toggleDrawer]);

  const handleSubmit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      const trimmed = draft.trim();
      if (!trimmed) {
        if (!drawerOpen) {
          closeComposer();
        }
        return;
      }

      if (ttsEnabled) {
        void onSend(trimmed, { tts: true });
      } else {
        void onSend(trimmed);
      }

      setDraft("");
      if (!drawerOpen) {
        closeComposer();
      } else if (inputRef.current) {
        inputRef.current.blur();
        notifyFocus(false);
      }
    },
    [draft, ttsEnabled, onSend, drawerOpen, closeComposer, notifyFocus],
  );

  const visibleToasts = useMemo(
    () => (feedHovered ? toasts : toasts.filter((item) => now - item.receivedAt < TOAST_LIFETIME_MS)),
    [toasts, feedHovered, now],
  );

  if (controlsHidden && !drawerOpen && !composerOpen) {
    return <style>{LIVING_ROOM_CHAT_CSS}</style>;
  }

  return (
    <>
      <style>{LIVING_ROOM_CHAT_CSS}</style>
      <div
        className={`lr-chat${drawerOpen ? " lr-chat-open" : ""}${pinned ? " lr-chat-pinned" : ""}`}
        data-testid="living-room-chat"
      >
        {drawerOpen ? (
          <section
            className="lr-chat-drawer"
            aria-label="Room chat"
            data-testid="lr-chat-drawer"
          >
            <header className="lr-chat-head">
              <button
                type="button"
                className="lr-chat-head-title"
                onClick={toggleDrawer}
                aria-expanded={true}
              >
                <MessageSquare size={14} aria-hidden="true" />
                <span>Room Chat</span>
                <small className="lr-chat-count">{messages.length}</small>
              </button>
              <div className="lr-chat-head-actions">
                <button
                  type="button"
                  className={`lr-chat-icon-btn${pinned ? " active" : ""}`}
                  onClick={() => setPinned((p) => !p)}
                  aria-pressed={pinned}
                  aria-label={pinned ? "Unpin chat drawer" : "Pin chat drawer"}
                  title={pinned ? "Unpin chat" : "Pin chat open"}
                >
                  {pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  className="lr-chat-icon-btn"
                  onClick={() => {
                    setPinned(false);
                    setDrawerOpen(false);
                  }}
                  aria-label="Collapse chat drawer"
                  title="Collapse chat (C)"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            </header>

            <div
              ref={listRef}
              className="lr-chat-history"
              role="log"
              aria-live="polite"
              aria-relevant="additions"
            >
              {messages.length === 0 ? (
                <p className="lr-chat-empty">
                  No messages yet. Press <kbd>T</kbd> or <kbd>Enter</kbd> to chat.
                </p>
              ) : (
                messages.map((msg) => {
                  const isMine = Boolean(myUserId && msg.authorId === myUserId);
                  return (
                    <div
                      key={msg.id}
                      className={`lr-chat-row${isMine ? " lr-chat-row-mine" : ""}`}
                    >
                      <div className="lr-chat-row-meta">
                        {msg.avatarUrl ? (
                          <img
                            src={msg.avatarUrl}
                            alt=""
                            className="lr-chat-avatar"
                          />
                        ) : (
                          <span className="lr-chat-avatar lr-chat-avatar-fallback" aria-hidden="true">
                            {(msg.authorName || "?").slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <strong className="lr-chat-author">{msg.authorName}</strong>
                        <time className="lr-chat-time" dateTime={new Date(msg.createdAt).toISOString()}>
                          {formatMessageTime(msg.createdAt)}
                        </time>
                      </div>
                      <p className="lr-chat-body">{msg.content}</p>
                    </div>
                  );
                })
              )}
            </div>

            <form className="lr-chat-form" onSubmit={handleSubmit}>
              <button
                type="button"
                className={`lr-chat-tts-btn${ttsEnabled ? " active" : ""}`}
                onClick={() => setTtsEnabled((v) => !v)}
                aria-pressed={ttsEnabled}
                aria-label="Toggle TTS (/say)"
                title={ttsEnabled ? "TTS (/say) ON — message will be spoken aloud" : "Enable TTS (/say) to speak aloud"}
              >
                <Volume2 size={14} aria-hidden="true" />
                <span>/say</span>
              </button>
              <input
                ref={inputRef}
                type="text"
                className="lr-chat-input"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onFocus={() => notifyFocus(true)}
                onBlur={() => notifyFocus(false)}
                placeholder={ttsEnabled ? "Speak aloud (/say)…" : "Message room…"}
                aria-label="Room chat message"
                maxLength={500}
              />
              <button
                type="submit"
                className="lr-chat-send-btn"
                aria-label="Send message"
                disabled={!draft.trim()}
              >
                <Send size={14} aria-hidden="true" />
              </button>
            </form>
          </section>
        ) : (
          <div
            className="lr-chat-passive"
            onMouseEnter={() => setFeedHovered(true)}
            onMouseLeave={() => setFeedHovered(false)}
          >
            {visibleToasts.length > 0 && (
              <div
                className="lr-chat-feed"
                role="log"
                aria-live="polite"
                aria-label="Recent room chat"
                data-testid="lr-chat-feed"
              >
                {visibleToasts.map(({ msg, receivedAt }) => {
                  const age = now - receivedAt;
                  const isFading = !feedHovered && age > TOAST_LIFETIME_MS - TOAST_FADE_MS;
                  const isMine = Boolean(myUserId && msg.authorId === myUserId);
                  return (
                    <div
                      key={msg.id}
                      className={`lr-chat-feed-line${isFading ? " lr-chat-msg-stale" : ""}${isMine ? " lr-chat-row-mine" : ""}`}
                      data-stale={isFading ? "true" : "false"}
                    >
                      <strong className="lr-chat-author">{msg.authorName}:</strong>{" "}
                      <span className="lr-chat-text">{msg.content}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {composerOpen ? (
              <form
                className="lr-chat-form lr-chat-quick-form"
                onSubmit={handleSubmit}
                data-testid="lr-chat-quick-form"
              >
                <button
                  type="button"
                  className={`lr-chat-tts-btn${ttsEnabled ? " active" : ""}`}
                  onClick={() => setTtsEnabled((v) => !v)}
                  aria-pressed={ttsEnabled}
                  aria-label="Toggle TTS (/say)"
                  title={ttsEnabled ? "TTS (/say) ON — message will be spoken aloud" : "Enable TTS (/say) to speak aloud"}
                >
                  <Volume2 size={14} aria-hidden="true" />
                  <span>/say</span>
                </button>
                <input
                  ref={inputRef}
                  type="text"
                  className="lr-chat-input"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onFocus={() => notifyFocus(true)}
                  onBlur={() => notifyFocus(false)}
                  placeholder={ttsEnabled ? "Speak aloud (/say)…" : "Type a message… (Esc to close)"}
                  aria-label="Quick chat message"
                  maxLength={500}
                />
                <button
                  type="submit"
                  className="lr-chat-send-btn"
                  aria-label="Send message"
                  disabled={!draft.trim()}
                >
                  <Send size={14} aria-hidden="true" />
                </button>
              </form>
            ) : (
              <div className="lr-chat-bar">
                <button
                  type="button"
                  className="lr-chat-pill"
                  onClick={toggleDrawer}
                  aria-expanded={false}
                  aria-label="Open chat history"
                  title="Expand chat history (C)"
                >
                  <MessageSquare size={14} aria-hidden="true" />
                  <span>Chat</span>
                  <kbd>C</kbd>
                  {unreadCount > 0 && (
                    <span className="lr-chat-badge" data-testid="lr-chat-unread">
                      {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="lr-chat-pill lr-chat-type-pill"
                  onClick={openComposer}
                  aria-label="Quick type message"
                  title="Quick type (T or Enter)"
                >
                  <span>Type…</span>
                  <kbd>T</kbd>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

export const LIVING_ROOM_CHAT_CSS = `
.lr-chat {
  position: absolute;
  left: 12px;
  bottom: 140px;
  z-index: 4;
  width: min(320px, calc(100% - 24px));
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--lr-ink, #f4f5f8);
  font-size: 13px;
  pointer-events: none;
}

.lr-chat > * {
  pointer-events: auto;
}

.lr-chat-passive {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.lr-chat-feed {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-radius: 12px;
  background: rgba(15, 16, 22, 0.72);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
}

.lr-chat-feed-line {
  line-height: 1.35;
  word-break: break-word;
  transition: opacity 0.35s ease;
}

.lr-chat-feed-line.lr-chat-msg-stale {
  opacity: 0.38;
}

.lr-chat-feed:hover .lr-chat-feed-line.lr-chat-msg-stale {
  opacity: 0.95;
}

.lr-chat-author {
  font-weight: 700;
  color: var(--lr-accent, #ffd27a);
}

.lr-chat-row-mine .lr-chat-author {
  color: #93c5fd;
}

.lr-chat-text {
  color: #f4f5f8;
}

.lr-chat-bar {
  display: flex;
  align-items: center;
  gap: 6px;
}

.lr-chat-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border-radius: 999px;
  background: rgba(15, 16, 22, 0.72);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #f4f5f8;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.lr-chat-pill:hover {
  background: rgba(24, 26, 36, 0.86);
  border-color: rgba(255, 255, 255, 0.24);
}

.lr-chat-pill kbd,
.lr-chat-empty kbd {
  font-family: inherit;
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.85);
}

.lr-chat-type-pill {
  flex: 1;
  justify-content: space-between;
  color: rgba(244, 245, 248, 0.78);
}

.lr-chat-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--lr-accent, #ffd27a);
  color: #15161f;
  font-size: 11px;
  font-weight: 800;
  line-height: 1;
}

.lr-chat-drawer {
  display: flex;
  flex-direction: column;
  width: 320px;
  max-width: 100%;
  height: 42vh;
  min-height: 220px;
  max-height: 440px;
  border-radius: 14px;
  background: rgba(15, 16, 22, 0.72);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.16);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42);
  overflow: hidden;
}

.lr-chat-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.lr-chat-head-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: transparent;
  border: 0;
  padding: 0;
  color: #f8fafc;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.lr-chat-count {
  font-size: 11px;
  font-weight: 600;
  opacity: 0.65;
}

.lr-chat-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.lr-chat-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  border: 0;
  background: rgba(255, 255, 255, 0.08);
  color: #f4f5f8;
  cursor: pointer;
}

.lr-chat-icon-btn:hover {
  background: rgba(255, 255, 255, 0.16);
}

.lr-chat-icon-btn.active {
  background: var(--lr-accent, #ffd27a);
  color: #15161f;
}

.lr-chat-history {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lr-chat-empty {
  margin: auto 0;
  text-align: center;
  font-size: 12px;
  opacity: 0.72;
}

.lr-chat-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lr-chat-row-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.lr-chat-avatar {
  width: 18px;
  height: 18px;
  border-radius: 999px;
  object-fit: cover;
  flex: none;
}

.lr-chat-avatar-fallback {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.14);
  color: #f8fafc;
  font-size: 10px;
  font-weight: 700;
}

.lr-chat-time {
  margin-left: auto;
  font-size: 10.5px;
  opacity: 0.58;
  font-variant-numeric: tabular-nums;
}

.lr-chat-body {
  margin: 0;
  padding-left: 24px;
  line-height: 1.38;
  word-break: break-word;
  color: #f4f5f8;
}

.lr-chat-form {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(10, 11, 16, 0.45);
}

.lr-chat-quick-form {
  border-top: 0;
  border-radius: 12px;
  background: rgba(15, 16, 22, 0.84);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36);
}

.lr-chat-tts-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 8px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(244, 245, 248, 0.82);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  flex: none;
}

.lr-chat-tts-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}

.lr-chat-tts-btn.active {
  background: var(--lr-accent, #ffd27a);
  border-color: transparent;
  color: #15161f;
}

.lr-chat-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(0, 0, 0, 0.35);
  color: #f8fafc;
  font: inherit;
  font-size: 12.5px;
  outline: none;
}

.lr-chat-input:focus {
  border-color: var(--lr-accent, #ffd27a);
}

.lr-chat-send-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: 0;
  background: var(--lr-accent, #ffd27a);
  color: #15161f;
  cursor: pointer;
  flex: none;
}

.lr-chat-send-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

@media (max-width: 640px) {
  .lr-chat {
    bottom: 146px;
    width: min(300px, calc(100% - 20px));
  }
}
`;
