import { useEffect, useRef, useState } from "react";
import { useI18n } from "../lib/i18n-context";
import { createCornerBounce } from "../lib/corner-bounce";
import { BUCKET, DoodleHoffy, HAND, Kernel, REACH, SHOULDER } from "./doodle-hoffy";

/** After this long, say that it is the server and not the viewer. */
const SLOW_MS = 12_000;
/** Popcorn on the go and on the floor; past this the oldest is thrown again. */
const KERNELS = 44;
const CORNER_SPILL = 9;
const WALL_SPILL = 2;
/** He stays in the corner for a moment: he got there. */
const CORNER_PAUSE = 0.16;
const OUCH_MS = 650;
/** How far the arm is out while the wall is still far, and at most (in the drawing's units). */
const ARM_OUT = 96;
const ARM_MAX = 178;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/**
 * While the film is on its way: doodle Hoffy goes around the picture like the
 * logo on a DVD player, a hand out to where he will hit, and drops popcorn
 * when he does. He always makes the corner (lib/corner-bounce.ts).
 */
export function FilmLoading({ room = false }: { /** A little screen over the 3D living room, rather than on the picture. */ room?: boolean }) {
  const { t } = useI18n();
  const [slow, setSlow] = useState(false);
  const [ouch, setOuch] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const hoffy = useRef<HTMLDivElement | null>(null);
  const squeezed = useRef<HTMLDivElement | null>(null);
  const turn = useRef<HTMLDivElement | null>(null);
  const burst = useRef<SVGSVGElement | null>(null);
  const popcorn = useRef<HTMLDivElement | null>(null);
  const arm = useRef<SVGGElement | null>(null);
  const legs = useRef<SVGGElement | null>(null);
  const eyes = useRef<SVGGElement | null>(null);
  const bucket = useRef<SVGGElement | null>(null);
  const pile = useRef<SVGGElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const area = box.current, body = hoffy.current, press = squeezed.current, flip = turn.current;
    // Reduced motion: he stands there with his popcorn (app/hoffy.css).
    if (!area || !body || !press || !flip || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let width = 0, height = 0, scale = 1;
    const measure = () => {
      width = area.clientWidth;
      height = area.clientHeight;
      const size = clamp(Math.min(width * 0.3, height * 0.42), 54, 190);
      scale = size / REACH.width;
      body.style.width = `${size}px`;
      body.style.height = `${REACH.height * scale}px`;
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(area);

    const bounce = createCornerBounce();
    const kernels = [...(popcorn.current?.children ?? [])].map((element) => ({
      element: element as SVGSVGElement, x: 0, y: 0, vx: 0, vy: 0, turn: 0, spin: 0, rest: 0, live: false, still: false,
    }));
    const [lines, handDot] = [arm.current?.querySelectorAll("path"), arm.current?.querySelector("circle")];
    let nextKernel = 0;
    let facing = bounce.target().x >= 0.5 ? 1 : -1;
    let facingNow = facing;
    let hand = { x: SHOULDER.x + 40, y: SHOULDER.y - 60 };
    let pause = 0, full = 1, sinceHit = 9, squash = 0, squashX = false, squashY = false;
    let ouchTimer = 0, frame = 0, last = performance.now();

    const spill = (count: number, x: number, y: number, awayX: number, awayY: number) => {
      for (let i = 0; i < count && kernels.length; i++) {
        const k = kernels[nextKernel];
        nextKernel = (nextKernel + 1) % kernels.length;
        Object.assign(k, {
          x: x + (Math.random() - 0.5) * 60 * scale, y: y - Math.random() * 14 * scale,
          vx: (awayX * (0.2 + Math.random()) + (Math.random() - 0.5) * 1.1) * 330 * scale,
          vy: (awayY > 0 ? -0.45 : -0.9) * (0.15 + Math.random() * 1.3) * 620 * scale,
          turn: Math.random() * 360, spin: (Math.random() - 0.5) * 900,
          // Where it comes to rest: a little above or below the next one, so they lie in a heap.
          rest: (8 + Math.random() * 16) * scale, live: true, still: false,
        });
        k.element.style.opacity = "1";
      }
    };

    const step = (time: number) => {
      frame = requestAnimationFrame(step);
      const dt = Math.min(0.05, (time - last) / 1000);
      last = time;
      const w = REACH.width * scale, h = REACH.height * scale;
      const roomX = Math.max(0, width - w), roomY = Math.max(0, height - h);
      sinceHit += dt;
      pause -= dt;

      if (pause <= 0) {
        const touched = bounce.target();
        const hit = bounce.move(clamp(Math.hypot(roomX, roomY) * 0.44, 60, 420) * dt, roomX, roomY);
        if (hit) {
          const corner = hit === "corner";
          const left = touched.x * roomX, top = touched.y * roomY;
          squashX = hit !== "y";
          squashY = hit !== "x";
          squash = corner ? 0.2 : 0.09;
          sinceHit = 0;
          // Squeezed against what he hit, so the hand stays on it.
          press.style.transformOrigin = `${squashX ? (touched.x > 0.5 ? 100 : 0) : 50}% ${squashY ? (touched.y > 0.5 ? 100 : 0) : 50}%`;
          const mouthX = left + (facing > 0 ? BUCKET.x - REACH.left : REACH.left + REACH.width - BUCKET.x) * scale;
          spill(corner ? CORNER_SPILL : WALL_SPILL, mouthX, top + (BUCKET.y - REACH.top) * scale, squashX ? (touched.x > 0.5 ? -1 : 1) : 0, squashY && touched.y < 0.5 ? 1 : -1);
          full = Math.max(0, full - (corner ? 0.85 : 0.2));
          if (corner) {
            pause = CORNER_PAUSE;
            setOuch(true);
            window.clearTimeout(ouchTimer);
            ouchTimer = window.setTimeout(() => setOuch(false), OUCH_MS);
            if (burst.current) {
              burst.current.style.left = `${touched.x * width}px`;
              burst.current.style.top = `${touched.y * height}px`;
              burst.current.animate([{ opacity: 1, transform: "scale(.5)" }, { opacity: 1, transform: "scale(1)", offset: 0.4 }, { opacity: 0, transform: "scale(1.15)" }], { duration: 480, easing: "ease-out" });
            }
          }
        }
      }

      const at = bounce.position();
      const x = at.x * roomX, y = at.y * roomY;
      // While he is in the corner, the hand stays on it.
      const target = pause > 0 ? { ...at, wall: "corner" as const } : bounce.target();
      if (pause <= 0) {
        const ahead = target.x - at.x;
        if (Math.abs(ahead) > 1e-4) facing = ahead > 0 ? 1 : -1;
      }
      // A paper cut-out turning around.
      facingNow += clamp(facing - facingNow, -dt * 14, dt * 14);
      const squeeze = sinceHit < 0.36 ? Math.sin((sinceHit / 0.36) * Math.PI) * squash : 0;
      const sx = (squashX ? 1 - squeeze : 1 + squeeze * 0.6), sy = (squashY ? 1 - squeeze : 1 + squeeze * 0.6);
      body.style.transform = `translate(${x}px, ${y}px)`;
      press.style.transform = `scale(${sx}, ${sy})`;
      flip.style.transform = `scaleX(${facingNow})`;

      // The spot he will touch: the corner itself, or the wall beside or above him.
      const inset = (HAND + 6) * scale;
      const spotX = target.wall === "y" ? target.x * roomX + w * (facing > 0 ? 0.78 : 0.22) : target.x > 0.5 ? width - inset : inset;
      const spotY = target.wall === "x" ? target.y * roomY + h * 0.42 : target.y > 0.5 ? height - inset : inset;
      const fromLeft = (spotX - x) / scale;
      const reachX = REACH.left + (facing > 0 ? fromLeft : REACH.width - fromLeft) - SHOULDER.x;
      const reachY = REACH.top + (spotY - y) / scale - SHOULDER.y;
      const far = Math.hypot(reachX, reachY) || 1;
      const near = clamp((420 - far) / 240, 0, 1);
      const out = Math.min(far, ARM_OUT + (ARM_MAX - ARM_OUT) * near);
      const follow = Math.max(1 - Math.exp(-dt * 13), near === 1 ? 0.6 : 0);
      hand = {
        x: hand.x + (SHOULDER.x + (reachX / far) * out - hand.x) * follow,
        y: hand.y + (SHOULDER.y + (reachY / far) * out - hand.y) * follow,
      };
      const alongX = hand.x - SHOULDER.x, alongY = hand.y - SHOULDER.y;
      const slack = clamp(1 - Math.hypot(alongX, alongY) / ARM_MAX, 0, 1) * 0.5;
      const d = `M${SHOULDER.x} ${SHOULDER.y}Q${SHOULDER.x + alongX / 2 - alongY * slack} ${SHOULDER.y + alongY / 2 + alongX * slack} ${hand.x} ${hand.y}`;
      lines?.forEach((line) => line.setAttribute("d", d));
      handDot?.setAttribute("cx", `${hand.x}`);
      handDot?.setAttribute("cy", `${hand.y}`);
      eyes.current?.setAttribute("transform", `translate(${(reachX / far) * 6} ${(reachY / far) * 6})`);
      legs.current?.setAttribute("transform", `rotate(${10 + Math.sin(time / 130) * 7} 200 318)`);
      bucket.current?.setAttribute("transform", `rotate(${sinceHit < 0.6 ? Math.sin(sinceHit * 21) * (1 - sinceHit / 0.6) * squash * 90 : 0} 104 352)`);
      full = Math.min(1, full + dt * 0.55);
      pile.current?.setAttribute("transform", `translate(0 ${(1 - full) * 34})`);

      for (const k of kernels) {
        if (!k.live || (k.still && k.y === height - k.rest)) continue;
        const floor = height - k.rest;
        if (k.still) k.y = floor;
        else {
          k.vy += 1500 * scale * dt;
          k.x += k.vx * dt;
          k.y += k.vy * dt;
          k.turn += k.spin * dt;
          const edge = 14 * scale;
          if (k.x < edge || k.x > width - edge) { k.x = clamp(k.x, edge, width - edge); k.vx *= -0.5; }
          if (k.y >= floor) {
            k.y = floor;
            k.still = Math.abs(k.vy) < 130 * scale;
            k.vy *= -0.36;
            k.vx *= 0.6;
            k.spin *= 0.5;
          }
        }
        k.element.style.transform = `translate(${k.x}px, ${k.y}px) scale(${scale * 1.15}) rotate(${k.turn}deg)`;
      }
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(ouchTimer);
      resize.disconnect();
    };
  }, []);

  return (
    <div className={`film-loading${room ? " film-loading-room" : ""}`} role="status">
      <div className="film-loading-text">
        <strong>{t("voice.tiles.loadingFilm")}</strong>
        {slow && <small>{t("voice.tiles.loadingFilmSlow")}</small>}
      </div>
      <div ref={box} className="film-loading-stage" aria-hidden="true">
        <div ref={popcorn} className="film-popcorn">
          {Array.from({ length: KERNELS }, (_, i) => <svg key={i} viewBox="-20 -20 40 40"><Kernel /></svg>)}
        </div>
        <svg ref={burst} className="film-burst" viewBox="-60 -60 120 120">
          <path d="M-52 0H-34M52 0H34M0 -52V-34M0 52V34M-37 -37L-25 -25M37 -37L25 -25M-37 37L-25 25M37 37L25 25" />
        </svg>
        <div ref={hoffy} className="film-hoffy">
          <div ref={squeezed} className="film-hoffy-layer">
            <div ref={turn} className="film-hoffy-layer">
              <DoodleHoffy parts={{ arm, legs, eyes, bucket, pile }} ouch={ouch} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
