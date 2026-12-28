// @vitest-environment jsdom
import React from "react";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LivingRoomChat, type RoomChatMessage } from "@/app/components/living-room-chat";
import {
  BUBBLE_FADE_MS,
  BUBBLE_LIFETIME_MS,
  BUBBLE_Y_OFFSET,
  SpeechBubbleManager,
  formatBubbleLines,
} from "@/app/components/living-room-bubbles";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeMessage(overrides: Partial<RoomChatMessage> & { id: string }): RoomChatMessage {
  return {
    authorId: "user-1",
    authorName: "Alice",
    content: "Hello room",
    createdAt: Date.now(),
    ...overrides,
  };
}

describe("LivingRoomChat", () => {
  it("hides old history on mount and shows newly arriving messages for 5 seconds", () => {
    vi.useFakeTimers();
    const base = Date.now();
    vi.setSystemTime(base);

    const initial: RoomChatMessage[] = [
      makeMessage({ id: "old-1", authorName: "OldUser", content: "Old history message", createdAt: base - 60_000 }),
    ];

    const { rerender } = render(
      React.createElement(LivingRoomChat, {
        messages: initial,
        onSend: vi.fn(),
        myUserId: "me",
      }),
    );

    // Existing history should not clutter the floating feed on mount
    expect(screen.queryByTestId("lr-chat-feed")).toBeNull();

    // Six new messages arrive -> only latest 5 shown
    const newlyArrived = Array.from({ length: 6 }, (_, i) =>
      makeMessage({ id: `new-${i}`, authorName: `User${i}`, content: `Fresh ${i}`, createdAt: base }),
    );
    rerender(
      React.createElement(LivingRoomChat, {
        messages: [...initial, ...newlyArrived],
        onSend: vi.fn(),
        myUserId: "me",
      }),
    );

    const feed = screen.getByTestId("lr-chat-feed");
    expect(feed.textContent).not.toContain("Old history message");
    expect(feed.textContent).not.toContain("Fresh 0");
    expect(feed.textContent).toContain("Fresh 1");
    expect(feed.textContent).toContain("Fresh 5");
    expect(feed.querySelectorAll(".lr-chat-feed-line").length).toBe(5);

    // After 5 seconds, toasts vanish completely
    act(() => {
      vi.advanceTimersByTime(5_500);
    });
    expect(screen.queryByTestId("lr-chat-feed")).toBeNull();
    vi.useRealTimers();
  });

  it("expands and collapses the reading drawer via click and C shortcut, tracking unread count", () => {
    const initial = [makeMessage({ id: "m-1", content: "First" })];
    const { rerender } = render(
      React.createElement(LivingRoomChat, {
        messages: initial,
        onSend: vi.fn(),
        myUserId: "me",
      }),
    );

    expect(screen.queryByTestId("lr-chat-drawer")).toBeNull();

    // New message arrives while collapsed -> unread badge appears
    rerender(
      React.createElement(LivingRoomChat, {
        messages: [
          ...initial,
          makeMessage({ id: "m-2", authorId: "other", content: "Second" }),
        ],
        onSend: vi.fn(),
        myUserId: "me",
      }),
    );
    expect(screen.getByTestId("lr-chat-unread").textContent).toBe("1");

    // Press C to expand drawer -> unread count clears
    fireEvent.keyDown(window, { key: "c" });
    expect(screen.getByTestId("lr-chat-drawer")).toBeTruthy();
    expect(screen.queryByTestId("lr-chat-unread")).toBeNull();

    // Pin drawer -> Escape should not collapse it
    fireEvent.click(screen.getByLabelText("Pin chat drawer"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("lr-chat-drawer")).toBeTruthy();

    // Press C again to collapse
    fireEvent.keyDown(window, { key: "c" });
    expect(screen.queryByTestId("lr-chat-drawer")).toBeNull();
  });

  it("opens quick-type on T or Enter, sends message, and closes on Escape", () => {
    const onSend = vi.fn();
    const onFocusChange = vi.fn();

    render(
      React.createElement(LivingRoomChat, {
        messages: [],
        onSend,
        onInputFocusChange: onFocusChange,
      }),
    );

    // Open with T
    fireEvent.keyDown(window, { key: "t" });
    const input = screen.getByLabelText("Quick chat message") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect(onFocusChange).toHaveBeenCalledWith(true);

    // Type and submit
    fireEvent.change(input, { target: { value: "  hello without mic  " } });
    fireEvent.submit(screen.getByTestId("lr-chat-quick-form"));

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith("hello without mic");
    expect(screen.queryByTestId("lr-chat-quick-form")).toBeNull();
    expect(onFocusChange).toHaveBeenLastCalledWith(false);

    // Open with Enter and close with Escape
    fireEvent.keyDown(window, { key: "Enter" });
    const input2 = screen.getByLabelText("Quick chat message") as HTMLInputElement;
    expect(document.activeElement).toBe(input2);

    fireEvent.keyDown(input2, { key: "Escape" });
    expect(screen.queryByTestId("lr-chat-quick-form")).toBeNull();
    expect(onFocusChange).toHaveBeenLastCalledWith(false);
  });

  it("passes { tts: true } when TTS (/say) toggle is enabled", () => {
    const onSend = vi.fn();
    render(
      React.createElement(LivingRoomChat, {
        messages: [],
        onSend,
      }),
    );

    fireEvent.keyDown(window, { key: "t" });
    const ttsBtn = screen.getByLabelText("Toggle TTS (/say)");
    expect(ttsBtn.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(ttsBtn);
    expect(ttsBtn.getAttribute("aria-pressed")).toBe("true");

    const input = screen.getByLabelText("Quick chat message");
    fireEvent.change(input, { target: { value: "Speak this aloud" } });
    fireEvent.submit(screen.getByTestId("lr-chat-quick-form"));

    expect(onSend).toHaveBeenCalledWith("Speak this aloud", { tts: true });
  });

  it("does not hijack T, C, Enter, or Escape while typing in another input, textarea, or contentEditable", () => {
    render(
      React.createElement(
        "div",
        null,
        React.createElement("input", { "data-testid": "external-input" }),
        React.createElement("textarea", { "data-testid": "external-textarea" }),
        React.createElement("div", {
          "data-testid": "external-ce",
          contentEditable: true,
          suppressContentEditableWarning: true,
        }),
        React.createElement(LivingRoomChat, {
          messages: [],
          onSend: vi.fn(),
        }),
      ),
    );

    const extInput = screen.getByTestId("external-input");
    extInput.focus();
    fireEvent.keyDown(extInput, { key: "t" });
    fireEvent.keyDown(extInput, { key: "c" });
    fireEvent.keyDown(extInput, { key: "Enter" });
    expect(screen.queryByTestId("lr-chat-quick-form")).toBeNull();
    expect(screen.queryByTestId("lr-chat-drawer")).toBeNull();

    const extTextarea = screen.getByTestId("external-textarea");
    extTextarea.focus();
    fireEvent.keyDown(extTextarea, { key: "t" });
    fireEvent.keyDown(extTextarea, { key: "c" });
    expect(screen.queryByTestId("lr-chat-quick-form")).toBeNull();
    expect(screen.queryByTestId("lr-chat-drawer")).toBeNull();

    const extCe = screen.getByTestId("external-ce");
    extCe.focus();
    fireEvent.keyDown(extCe, { key: "t" });
    fireEvent.keyDown(extCe, { key: "c" });
    expect(screen.queryByTestId("lr-chat-quick-form")).toBeNull();
    expect(screen.queryByTestId("lr-chat-drawer")).toBeNull();
  });
});

describe("SpeechBubbleManager", () => {
  it("wraps and truncates long messages to at most 2 lines (~70 chars with ellipsis)", () => {
    const longText =
      "This is a very long chat message that should definitely be wrapped into two lines and truncated neatly with an ellipsis";
    const lines = formatBubbleLines(longText);
    expect(lines.length).toBeLessThanOrEqual(2);
    const joined = lines.join(" ");
    expect(joined.length).toBeLessThanOrEqual(71);
    expect(joined.endsWith("…")).toBe(true);
  });

  it("manages show, positioning, fading, expiry cleanup, and dispose cleanly", () => {
    const scene = new THREE.Scene();
    const manager = new SpeechBubbleManager(scene);

    const t0 = 10_000;
    const bubble = manager.show("user-a", "Hey everyone!", t0);
    expect(bubble).not.toBeNull();
    expect(manager.size).toBe(1);
    expect(scene.children.includes(bubble!.sprite)).toBe(true);

    const anchor = new THREE.Vector3(1.5, 1.8, -2.0);

    // Mid-lifetime: full opacity, positioned above head
    manager.update(t0 + 1000, () => anchor);
    expect(bubble!.sprite.visible).toBe(true);
    expect(bubble!.sprite.position.x).toBeCloseTo(1.5);
    expect(bubble!.sprite.position.y).toBeCloseTo(1.8 + BUBBLE_Y_OFFSET);
    expect(bubble!.sprite.position.z).toBeCloseTo(-2.0);
    expect(bubble!.material.opacity).toBe(1);

    // Missing anchor hides sprite without removing it
    manager.update(t0 + 2000, () => null);
    expect(bubble!.sprite.visible).toBe(false);

    // Near expiry: smoothly fades opacity in the last BUBBLE_FADE_MS
    const halfwayFade = t0 + BUBBLE_LIFETIME_MS - BUBBLE_FADE_MS / 2;
    manager.update(halfwayFade, () => anchor);
    expect(bubble!.sprite.visible).toBe(true);
    expect(bubble!.material.opacity).toBeCloseTo(0.5, 2);

    // Past expiry: sprite removed from scene and material disposed
    const matDisposeSpy = vi.spyOn(bubble!.material, "dispose");
    manager.update(t0 + BUBBLE_LIFETIME_MS + 10, () => anchor);
    expect(manager.size).toBe(0);
    expect(scene.children.includes(bubble!.sprite)).toBe(false);
    expect(matDisposeSpy).toHaveBeenCalledTimes(1);
  });

  it("replaces existing bubble for the same user and disposes all on dispose()", () => {
    const scene = new THREE.Scene();
    const manager = new SpeechBubbleManager(scene);

    const first = manager.show("user-a", "First line", 1000)!;
    const firstDispose = vi.spyOn(first.material, "dispose");

    const second = manager.show("user-a", "Second line", 1500)!;
    expect(firstDispose).toHaveBeenCalledTimes(1);
    expect(scene.children.includes(first.sprite)).toBe(false);
    expect(scene.children.includes(second.sprite)).toBe(true);

    const other = manager.show("user-b", "Another speaker", 1500)!;
    const secondDispose = vi.spyOn(second.material, "dispose");
    const otherDispose = vi.spyOn(other.material, "dispose");

    expect(manager.size).toBe(2);
    manager.dispose();

    expect(manager.size).toBe(0);
    expect(scene.children.length).toBe(0);
    expect(secondDispose).toHaveBeenCalledTimes(1);
    expect(otherDispose).toHaveBeenCalledTimes(1);
  });
});
