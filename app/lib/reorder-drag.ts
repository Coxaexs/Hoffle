/**
 * Dragging a row of a list with the pointer: a small threshold, a ghost under
 * the pointer, an insertion line, autoscroll at the edges and Escape to cancel.
 * Mouse and pen only, so a finger still scrolls the list.
 */
import { hapticSent, hapticSnap } from "./mac-shell";

const THRESHOLD = 5;
const EDGE = 44;
const MAX_SPEED = 14;

export interface DragPreview {
  /** The insertion line, in viewport coordinates. */
  line?: { left: number; top: number; width: number } | null;
  /** An element to mark as the thing being dropped into. */
  into?: Element | null;
}

export interface ReorderOptions<T> {
  /** The element that scrolls the list. */
  scroller: HTMLElement;
  /** What the ghost under the pointer looks like. */
  ghost: HTMLElement;
  plan: (x: number, y: number) => (DragPreview & { value: T }) | null;
  drop: (value: T) => void;
}

interface Start {
  button: number;
  pointerType: string;
  pointerId: number;
  clientX: number;
  clientY: number;
  target: EventTarget | null;
  currentTarget: HTMLElement;
}

export function startReorder<T>(start: Start, options: () => ReorderOptions<T> | null): void {
  if (start.button !== 0 || start.pointerType === "touch") return;
  const source = start.currentTarget;
  const target = start.target as Element | null;
  // A row's own buttons, and anything with a drag of its own, keep the press.
  const own = target?.closest('[draggable="true"], [role="button"], input, a');
  if (own && own !== source && source.contains(own)) return;

  let x = start.clientX;
  let y = start.clientY;
  let active: ReorderOptions<T> | null = null;
  let ghost: HTMLElement | null = null;
  let line: HTMLElement | null = null;
  let into: Element | null = null;
  let value: { value: T } | null = null;
  // Where the drop would land, for one trackpad tick per new place (Mac app).
  let place: string | undefined;
  let frame = 0;
  const grab = { x: 0, y: 0 };
  const origin = { x: 0, y: 0 };

  const mark = (next: Element | null) => {
    if (into === next) return;
    into?.removeAttribute("data-reorder-into");
    next?.setAttribute("data-reorder-into", "");
    into = next;
  };

  const update = () => {
    if (!active || !ghost || !line) return;
    ghost.style.transform = `translate(${x - grab.x - origin.x}px, ${y - grab.y - origin.y}px)`;
    const box = active.scroller.getBoundingClientRect();
    const inside = x >= box.left - 24 && x <= box.right + 24 && y >= box.top - 40 && y <= box.bottom + 40;
    const plan = inside ? active.plan(x, y) : null;
    value = plan ? { value: plan.value } : null;
    if (plan) {
      // The line's height on screen moves with scrolling; the place does not.
      const next = JSON.stringify(plan.value, (key, field: unknown) => (key === "lineY" ? undefined : field));
      if (place !== undefined && next !== place) hapticSnap();
      place = next;
    }
    mark(plan?.into ?? null);
    line.hidden = !plan?.line;
    if (plan?.line) {
      line.style.left = `${plan.line.left}px`;
      line.style.top = `${Math.min(box.bottom - 2, Math.max(box.top, plan.line.top - 1.5))}px`;
      line.style.width = `${plan.line.width}px`;
    }
  };

  const scroll = () => {
    if (!active) return;
    const box = active.scroller.getBoundingClientRect();
    const push = y < box.top + EDGE ? y - (box.top + EDGE) : y > box.bottom - EDGE ? y - (box.bottom - EDGE) : 0;
    if (push) {
      const before = active.scroller.scrollTop;
      active.scroller.scrollTop += Math.max(-MAX_SPEED, Math.min(MAX_SPEED, push / 3));
      if (active.scroller.scrollTop !== before) update();
    }
    frame = requestAnimationFrame(scroll);
  };

  const begin = () => {
    active = options();
    if (!active) return finish(false);
    const box = active.ghost.getBoundingClientRect();
    grab.x = start.clientX - box.left;
    grab.y = Math.min(box.height, Math.max(0, start.clientY - box.top));
    ghost = active.ghost.cloneNode(true) as HTMLElement;
    for (const node of [ghost, ...ghost.querySelectorAll("*")]) {
      for (const name of node.getAttributeNames()) if (name.startsWith("data-reorder") || name === "id") node.removeAttribute(name);
    }
    ghost.classList.add("reorder-ghost");
    ghost.setAttribute("aria-hidden", "true");
    ghost.style.width = `${box.width}px`;
    ghost.style.height = `${box.height}px`;
    // Beside the original, so the list's own styles reach the copy.
    (active.ghost.closest("aside") ?? document.body).appendChild(ghost);
    ghost.style.left = "0px";
    ghost.style.top = "0px";
    const placed = ghost.getBoundingClientRect();
    origin.x = placed.left;
    origin.y = placed.top;
    line = document.body.appendChild(document.createElement("div"));
    line.className = "reorder-line";
    source.setAttribute("data-reorder-dragging", "");
    document.body.classList.add("reordering");
    window.getSelection()?.removeAllRanges();
    update();
    frame = requestAnimationFrame(scroll);
  };

  function finish(commit: boolean) {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("blur", cancel);
    cancelAnimationFrame(frame);
    if (!active) return;
    const done = active;
    active = null;
    ghost?.remove();
    line?.remove();
    mark(null);
    source.removeAttribute("data-reorder-dragging");
    document.body.classList.remove("reordering");
    // The release would otherwise click whatever is under the pointer.
    const swallow = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("click", swallow, true);
    window.addEventListener("pointerup", () => setTimeout(() => window.removeEventListener("click", swallow, true)), { once: true });
    if (commit) {
      setTimeout(() => window.removeEventListener("click", swallow, true));
      if (value) {
        hapticSent();
        done.drop(value.value);
      }
    }
  }

  function move(event: PointerEvent) {
    if (event.pointerId !== start.pointerId) return;
    if (!(event.buttons & 1)) return finish(false);
    x = event.clientX;
    y = event.clientY;
    if (active) update();
    else if (Math.hypot(x - start.clientX, y - start.clientY) >= THRESHOLD) begin();
  }
  function up(event: PointerEvent) {
    if (event.pointerId === start.pointerId) finish(true);
  }
  function cancel() {
    finish(false);
  }
  function key(event: KeyboardEvent) {
    if (event.key !== "Escape" || !active) return;
    event.preventDefault();
    event.stopPropagation();
    finish(false);
  }

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
  window.addEventListener("blur", cancel);
}
