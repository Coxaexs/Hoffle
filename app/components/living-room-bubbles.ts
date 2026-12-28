import * as THREE from "three";

export const BUBBLE_LIFETIME_MS = 6000;
export const BUBBLE_FADE_MS = 1200;
export const BUBBLE_MAX_CHARS = 70;
export const BUBBLE_Y_OFFSET = 0.42;

const MAX_LINES = 2;
const MAX_LINE_CHARS = 36;
const CANVAS_WIDTH = 512;
const CANVAS_HEIGHT = 160;
const SPRITE_WORLD_WIDTH = 1.65;
const SPRITE_WORLD_HEIGHT = SPRITE_WORLD_WIDTH * (CANVAS_HEIGHT / CANVAS_WIDTH);

export interface SpeechBubbleOptions {
  lifetimeMs?: number;
  fadeMs?: number;
  maxChars?: number;
  yOffset?: number;
}

export interface ActiveSpeechBubble {
  userId: string;
  text: string;
  lines: string[];
  createdAt: number;
  expiresAt: number;
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  texture: THREE.CanvasTexture | null;
}

/**
 * Normalizes, truncates (with ellipsis), and wraps chat text into at most 2 lines
 * suitable for a 3D speech bubble above an avatar.
 */
export function formatBubbleLines(
  rawText: string,
  maxChars: number = BUBBLE_MAX_CHARS,
  maxLineChars: number = MAX_LINE_CHARS,
): string[] {
  const normalized = rawText.replace(/\s+/g, " ").trim();
  if (!normalized) return [];

  const truncated =
    normalized.length > maxChars
      ? `${normalized.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
      : normalized;

  if (truncated.length <= maxLineChars) {
    return [truncated];
  }

  const words = truncated.split(" ");
  const lines: string[] = [];
  let current = "";

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!current) {
      if (word.length > maxLineChars) {
        lines.push(word.slice(0, maxLineChars));
        const rest = word.slice(maxLineChars);
        if (lines.length >= MAX_LINES) {
          lines[MAX_LINES - 1] = `${lines[MAX_LINES - 1].slice(0, Math.max(1, maxLineChars - 1))}…`;
          return lines;
        }
        current = rest;
      } else {
        current = word;
      }
      continue;
    }

    if (current.length + 1 + word.length <= maxLineChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      if (lines.length >= MAX_LINES) {
        const last = lines[MAX_LINES - 1];
        if (!last.endsWith("…")) {
          lines[MAX_LINES - 1] = `${last.slice(0, Math.max(1, maxLineChars - 1)).trimEnd()}…`;
        }
        return lines;
      }
      current = word;
    }
  }

  if (current) {
    if (lines.length >= MAX_LINES) {
      const last = lines[MAX_LINES - 1];
      if (!last.endsWith("…")) {
        lines[MAX_LINES - 1] = `${last.slice(0, Math.max(1, maxLineChars - 1)).trimEnd()}…`;
      }
    } else if (current.length > maxLineChars) {
      lines.push(`${current.slice(0, Math.max(1, maxLineChars - 1)).trimEnd()}…`);
    } else {
      lines.push(current);
    }
  }

  return lines.slice(0, MAX_LINES);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function renderBubbleTexture(lines: string[]): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  let canvas: HTMLCanvasElement;
  try {
    canvas = document.createElement("canvas");
  } catch {
    return null;
  }
  if (!canvas || typeof canvas.getContext !== "function") return null;

  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;

  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext("2d");
  } catch {
    ctx = null;
  }
  if (!ctx) return null;

  ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  const fontSize = 28;
  const lineHeight = 36;
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const measuredWidths = lines.map((line) => {
    try {
      return ctx!.measureText(line).width;
    } catch {
      return line.length * 14;
    }
  });
  const maxTextWidth = Math.max(80, ...measuredWidths);

  const padX = 28;
  const padY = 18;
  const tailHeight = 14;
  const tailHalfWidth = 11;
  const boxW = Math.min(CANVAS_WIDTH - 16, Math.max(130, maxTextWidth + padX * 2));
  const boxH = lines.length * lineHeight + padY * 2;
  const boxX = (CANVAS_WIDTH - boxW) / 2;
  const boxY = Math.max(8, CANVAS_HEIGHT - tailHeight - boxH - 8);
  const radius = Math.min(24, boxH / 2);

  // Pill background
  ctx.fillStyle = "rgba(15, 16, 22, 0.84)";
  ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, radius);
  ctx.fill();
  ctx.stroke();

  // Small downward pointer tail centered under the pill
  const cx = CANVAS_WIDTH / 2;
  const tailTop = boxY + boxH - 1;
  ctx.beginPath();
  ctx.moveTo(cx - tailHalfWidth, tailTop);
  ctx.lineTo(cx, tailTop + tailHeight);
  ctx.lineTo(cx + tailHalfWidth, tailTop);
  ctx.closePath();
  ctx.fillStyle = "rgba(15, 16, 22, 0.84)";
  ctx.fill();

  // Crisp white text
  ctx.fillStyle = "#f8fafc";
  const firstLineY = boxY + padY + lineHeight / 2;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], cx, firstLineY + i * lineHeight, boxW - padX * 1.4);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Manages lightweight 3D floating speech bubble sprites above Living Room avatars.
 */
export class SpeechBubbleManager {
  private readonly parent: THREE.Object3D;
  private readonly lifetimeMs: number;
  private readonly fadeMs: number;
  private readonly maxChars: number;
  private readonly yOffset: number;
  private readonly bubbles = new Map<string, ActiveSpeechBubble>();

  constructor(parent: THREE.Object3D, options: SpeechBubbleOptions = {}) {
    this.parent = parent;
    this.lifetimeMs = options.lifetimeMs ?? BUBBLE_LIFETIME_MS;
    this.fadeMs = options.fadeMs ?? BUBBLE_FADE_MS;
    this.maxChars = options.maxChars ?? BUBBLE_MAX_CHARS;
    this.yOffset = options.yOffset ?? BUBBLE_Y_OFFSET;
  }

  /** Number of currently active speech bubbles. */
  get size(): number {
    return this.bubbles.size;
  }

  /** Returns the active bubble record for a user, if any. */
  getBubble(userId: string): ActiveSpeechBubble | undefined {
    return this.bubbles.get(userId);
  }

  /** Shows or replaces the 3D speech bubble for a user. */
  show(userId: string, text: string, now: number = Date.now()): ActiveSpeechBubble | null {
    const lines = formatBubbleLines(text, this.maxChars);
    if (lines.length === 0) return null;

    // Dispose any existing bubble for this user to prevent GPU leaks
    this.remove(userId);

    const texture = renderBubbleTexture(lines);
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: 1,
      depthTest: false,
      depthWrite: false,
    });

    const sprite = new THREE.Sprite(material);
    sprite.scale.set(SPRITE_WORLD_WIDTH, SPRITE_WORLD_HEIGHT, 1);
    sprite.renderOrder = 20;
    sprite.name = `speech-bubble-${userId}`;

    this.parent.add(sprite);

    const entry: ActiveSpeechBubble = {
      userId,
      text: lines.join("\n"),
      lines,
      createdAt: now,
      expiresAt: now + this.lifetimeMs,
      sprite,
      material,
      texture,
    };
    this.bubbles.set(userId, entry);
    return entry;
  }

  /** Removes and disposes a single user's bubble. */
  remove(userId: string): void {
    const entry = this.bubbles.get(userId);
    if (!entry) return;
    this.parent.remove(entry.sprite);
    entry.texture?.dispose();
    entry.material.dispose();
    this.bubbles.delete(userId);
  }

  /**
   * Updates positions above avatars, fades bubbles near expiry,
   * and removes/disposes expired sprites and textures.
   */
  update(
    now: number,
    anchorForUser: (userId: string) => THREE.Vector3 | null,
  ): void {
    for (const [userId, entry] of this.bubbles) {
      const remaining = entry.expiresAt - now;
      if (remaining <= 0) {
        this.remove(userId);
        continue;
      }

      const anchor = anchorForUser(userId);
      if (!anchor) {
        entry.sprite.visible = false;
        continue;
      }

      entry.sprite.visible = true;
      entry.sprite.position.set(anchor.x, anchor.y + this.yOffset, anchor.z);

      if (remaining < this.fadeMs && this.fadeMs > 0) {
        entry.material.opacity = Math.max(0, Math.min(1, remaining / this.fadeMs));
      } else {
        entry.material.opacity = 1;
      }
    }
  }

  /** Disposes all active bubbles, textures, and materials cleanly. */
  dispose(): void {
    for (const userId of Array.from(this.bubbles.keys())) {
      this.remove(userId);
    }
  }
}
