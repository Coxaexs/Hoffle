import type { EventNight, NightPerson } from "@/lib/event-night";

/** 4:5, the tallest shape feeds and chats show uncropped. */
const WIDTH = 1080;
const HEIGHT = 1350;
const PAPER = "#f3e7d1";
const INK = "#3b2a18";
const FADED = "#75603f";
const DISPLAY = "Fraunces, Georgia, serif";
const UI = '"Instrument Sans", system-ui, sans-serif';

/** The words on the ticket, already in the viewer's language. */
export interface TicketWords {
  date: string;
  came: string;
  winnerLabel: string;
  /** What won and who brought it, or null when nobody voted. */
  winner: { text: string; by: string } | null;
  detective: string | null;
  shut: string | null;
  host: string;
}

/** Breaks text into lines that fit, cutting what goes past `maxLines` with an ellipsis. */
export function wrapLines(text: string, width: number, maxLines: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  const words = text.split(/\s+/).filter(Boolean);
  for (let word of words) {
    if (line && measure(`${line} ${word}`) <= width) {
      line += ` ${word}`;
      continue;
    }
    if (line) lines.push(line);
    // One word wider than the ticket (a link, say) is broken inside.
    while (measure(word) > width) {
      const letters = Array.from(word);
      let fit = letters.length;
      while (fit > 1 && measure(letters.slice(0, fit).join("")) > width) fit--;
      if (fit === letters.length) break;
      lines.push(letters.slice(0, fit).join(""));
      word = letters.slice(fit).join("");
    }
    line = word;
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = Array.from(kept[maxLines - 1]);
  while (last.length > 1 && measure(`${last.join("")}…`) > width) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last.join("").trimEnd()}…`;
  return kept;
}

/** A picture to draw, or null: one we may not read would make the canvas unusable. */
function loadPicture(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    const give = window.setTimeout(() => resolve(null), 4000);
    image.crossOrigin = "anonymous";
    image.onload = () => {
      window.clearTimeout(give);
      resolve(image);
    };
    image.onerror = () => {
      window.clearTimeout(give);
      resolve(null);
    };
    image.src = url;
  });
}

function drawAvatar(ctx: CanvasRenderingContext2D, person: NightPerson, picture: HTMLImageElement | null, x: number, y: number, r: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r + 6, 0, Math.PI * 2);
  ctx.fillStyle = PAPER;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = person.color;
  ctx.fill();
  ctx.clip();
  if (picture?.naturalWidth) {
    const side = Math.min(picture.naturalWidth, picture.naturalHeight);
    ctx.drawImage(
      picture,
      (picture.naturalWidth - side) / 2,
      (picture.naturalHeight - side) / 2,
      side,
      side,
      x - r,
      y - r,
      r * 2,
      r * 2,
    );
  } else {
    ctx.fillStyle = "rgb(0 0 0 / 0.7)";
    ctx.font = `700 ${r}px ${UI}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(person.avatar, x, y + r * 0.06);
  }
  ctx.restore();
}

/** Draws a finished night as a ticket, for sending to people who are not on Hoffle. */
export async function drawTicket(title: string, night: EventNight, words: TicketWords): Promise<Blob> {
  const people = night.here.slice(0, 9);
  const [pictures] = await Promise.all([
    Promise.all(people.map((person) => loadPicture(person.avatarUrl))),
    ...[`600 80px ${DISPLAY}`, `italic 600 80px ${DISPLAY}`, `600 34px ${UI}`].map((font) =>
      document.fonts?.load(font).catch(() => undefined),
    ),
  ]);

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas");

  ctx.fillStyle = "#1c1729";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // The ticket, slightly turned, with a bite out of each side where the stub tears off.
  ctx.translate(WIDTH / 2, HEIGHT / 2);
  ctx.rotate((-1.6 * Math.PI) / 180);
  ctx.translate(-WIDTH / 2, -HEIGHT / 2);
  const left = 90;
  const right = WIDTH - 90;
  const top = 100;
  const bottom = HEIGHT - 100;
  const tear = 930;
  const bite = 30;
  ctx.save();
  ctx.shadowColor = "rgb(0 0 0 / 0.45)";
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 22;
  ctx.fillStyle = PAPER;
  ctx.beginPath();
  ctx.moveTo(left + 26, top);
  ctx.arcTo(right, top, right, top + 26, 26);
  ctx.arc(right, tear, bite, -Math.PI / 2, Math.PI / 2, true);
  ctx.arcTo(right, bottom, right - 26, bottom, 26);
  ctx.arcTo(left, bottom, left, bottom - 26, 26);
  ctx.arc(left, tear, bite, Math.PI / 2, -Math.PI / 2, true);
  ctx.arcTo(left, top, left + 26, top, 26);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = "rgb(59 42 24 / 0.35)";
  ctx.lineWidth = 4;
  ctx.setLineDash([4, 16]);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(left + bite + 24, tear);
  ctx.lineTo(right - bite - 24, tear);
  ctx.stroke();
  ctx.setLineDash([]);

  const x = left + 70;
  const width = right - left - 140;
  /** Writes lines down from `y` and returns where the next thing goes. */
  const write = (text: string, y: number, font: string, size: number, color: string, maxLines: number) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    let at = y;
    for (const line of wrapLines(text, width, maxLines, (part) => ctx.measureText(part).width)) {
      at += size * 1.14;
      ctx.fillText(line, x, at);
    }
    return at;
  };

  let y = write(words.date, top + 50, `600 34px ${UI}`, 34, FADED, 1);
  y = write(title, y + 8, `600 66px ${DISPLAY}`, 66, INK, 3);
  if (words.winner) {
    y = write(words.winnerLabel, y + 62, `600 34px ${UI}`, 34, FADED, 1);
    const size = words.winner.text.length > 60 ? 54 : 78;
    y = write(words.winner.text, y + 8, `600 ${size}px ${DISPLAY}`, size, "#a8323a", 4);
    write(words.winner.by, y + 20, `600 36px ${UI}`, 36, INK, 1);
  }

  const r = 42;
  people.forEach((person, index) => drawAvatar(ctx, person, pictures[index], x + r + index * 70, tear + 90, r));
  y = write(words.came, tear + 142, `600 36px ${UI}`, 36, INK, 1);
  if (words.detective) y = write(words.detective, y + 6, `500 30px ${UI}`, 30, INK, 1);
  if (words.shut) write(words.shut, y + 6, `500 30px ${UI}`, 30, FADED, 1);

  // The mark, and where this happened.
  ctx.fillStyle = FADED;
  ctx.font = `500 28px ${UI}`;
  ctx.textAlign = "right";
  ctx.fillText(words.host, right - 70, tear + 78);
  ctx.fillStyle = INK;
  ctx.font = `italic 600 92px ${DISPLAY}`;
  ctx.fillText("h", right - 70, bottom - 60);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("No picture");
  return blob;
}
