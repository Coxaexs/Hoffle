"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";

export interface LivingRoomWindowProps {
  id: string;
  title: string;
  icon?: React.ReactNode;
  defaultPos: { x: number; y: number };
  width?: number;
  zIndex: number;
  onFocus: () => void;
  onClose: () => void;
  children: React.ReactNode;
}

const EDGE_MARGIN = 8;
const HEADER_HEIGHT = 40;

function clampPosition(
  pos: { x: number; y: number },
  winWidth: number,
  boundsWidth: number,
  boundsHeight: number,
): { x: number; y: number } {
  const maxX = Math.max(EDGE_MARGIN, boundsWidth - winWidth - EDGE_MARGIN);
  const maxY = Math.max(EDGE_MARGIN, boundsHeight - HEADER_HEIGHT - EDGE_MARGIN);
  return {
    x: Math.max(EDGE_MARGIN, Math.min(maxX, pos.x)),
    y: Math.max(EDGE_MARGIN, Math.min(maxY, pos.y)),
  };
}

/**
 * Floating, pointer-draggable, collapsible glass window for Living Room tools
 * (e.g. TTRPG Initiative, Character Sheet, GM Screen, Miniatures, Bard).
 */
export function LivingRoomWindow({
  id,
  title,
  icon,
  defaultPos,
  width = 330,
  zIndex,
  onFocus,
  onClose,
  children,
}: LivingRoomWindowProps) {
  const windowRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => defaultPos);
  const [collapsed, setCollapsed] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const getBounds = useCallback(() => {
    const parent = windowRef.current?.offsetParent as HTMLElement | null;
    if (parent) {
      return { width: parent.clientWidth, height: parent.clientHeight };
    }
    if (typeof window !== "undefined") {
      return { width: window.innerWidth, height: window.innerHeight };
    }
    return { width: 1280, height: 720 };
  }, []);

  const getEffectiveWidth = useCallback(() => {
    return windowRef.current?.offsetWidth || width;
  }, [width]);

  // Clamp initial position on mount and keep inside viewport on resize.
  useEffect(() => {
    const clampNow = () => {
      const bounds = getBounds();
      const winW = getEffectiveWidth();
      setPos((prev) => clampPosition(prev, winW, bounds.width, bounds.height));
    };
    clampNow();
    window.addEventListener("resize", clampNow);
    return () => window.removeEventListener("resize", clampNow);
  }, [getBounds, getEffectiveWidth]);

  const handleHeaderPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    // Ignore clicks on action buttons inside the header bar.
    if ((event.target as HTMLElement | null)?.closest("button")) return;
    if (event.button !== 0) return;
    onFocus();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pos.x,
      originY: pos.y,
    };
  };

  const handleHeaderPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    const bounds = getBounds();
    const winW = getEffectiveWidth();
    setPos(
      clampPosition(
        { x: drag.originX + dx, y: drag.originY + dy },
        winW,
        bounds.width,
        bounds.height,
      ),
    );
  };

  const handleHeaderPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      dragRef.current = null;
    }
  };

  const handleHeaderDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement | null)?.closest("button")) return;
    setCollapsed((c) => !c);
  };

  return (
    <div
      ref={windowRef}
      className={`lr-floating-window${collapsed ? " lr-floating-window-collapsed" : ""}`}
      data-window-id={id}
      role="dialog"
      aria-label={title}
      onPointerDownCapture={onFocus}
      style={{
        position: "absolute",
        left: pos.x,
        top: pos.y,
        width: `min(${width}px, calc(100% - 16px))`,
        zIndex,
        background: "rgba(15, 16, 22, 0.86)",
        WebkitBackdropFilter: "blur(12px)",
        backdropFilter: "blur(12px)",
        border: "1px solid rgba(255, 255, 255, 0.16)",
        borderRadius: 14,
        boxShadow: "0 14px 36px rgba(0, 0, 0, 0.48)",
        color: "var(--lr-ink, #f4f5f8)",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        pointerEvents: "auto",
      }}
    >
      <div
        className="lr-floating-window-head"
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        onPointerCancel={handleHeaderPointerUp}
        onDoubleClick={handleHeaderDoubleClick}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          height: HEADER_HEIGHT,
          padding: "0 10px 0 12px",
          borderBottom: collapsed ? "none" : "1px solid rgba(255, 255, 255, 0.1)",
          cursor: "grab",
          userSelect: "none",
          touchAction: "none",
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            fontSize: 13,
            fontWeight: 700,
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {icon}
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{title}</span>
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? `Expand ${title}` : `Minimize ${title}`}
            title={collapsed ? "Expand" : "Minimize"}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 24,
              height: 24,
              borderRadius: 7,
              border: 0,
              background: "rgba(255, 255, 255, 0.08)",
              color: "inherit",
              cursor: "pointer",
            }}
          >
            {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            title="Close"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 24,
              height: 24,
              borderRadius: 7,
              border: 0,
              background: "rgba(255, 255, 255, 0.08)",
              color: "inherit",
              cursor: "pointer",
            }}
          >
            <X size={14} />
          </button>
        </div>
      </div>
      {!collapsed && (
        <div
          className="lr-floating-window-body"
          style={{
            maxHeight: "72vh",
            overflowY: "auto",
            overflowX: "hidden",
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
