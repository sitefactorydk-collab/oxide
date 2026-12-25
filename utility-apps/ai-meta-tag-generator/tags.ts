// Lengths of titles and descriptions, and the HTML to paste.

export type Kind = "title" | "description";

/**
 * How much room Google has. It cuts by width, not by characters, and documents no fixed
 * limit; these are what its desktop results show today, so they are targets, not rules.
 */
export const ROOM: Record<Kind, { font: string; px: number; min: number }> = {
  // `min`: characters under which most of the room is unused.
  title: { font: "20px Arial, sans-serif", px: 580, min: 30 },
  description: { font: "14px Arial, sans-serif", px: 920, min: 100 },
};

let context: CanvasRenderingContext2D | null | undefined;

/** A text's width in a font, in pixels. */
export function widthOf(text: string, font: string): number {
  if (context === undefined) {
    try {
      context = document.createElement("canvas").getContext("2d");
    } catch {
      context = null;
    }
  }
  // Without a canvas: about half the font's size a character.
  if (!context) return Math.round(text.length * Number.parseFloat(font) * 0.5);
  context.font = font;
  return Math.round(context.measureText(text).width);
}

export interface Fit {
  chars: number;
  px: number;
  state: "empty" | "short" | "good" | "long";
}

export function fitOf(kind: Kind, text: string): Fit {
  const t = text.trim();
  const room = ROOM[kind];
  const px = widthOf(t, room.font);
  const state = !t ? "empty" : px > room.px ? "long" : t.length < room.min ? "short" : "good";
  return { chars: t.length, px, state };
}

/** The text as it is shown when only `px` of it fit. */
export function cutTo(text: string, font: string, px: number): string {
  const t = text.trim();
  if (widthOf(t, font) <= px) return t;
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (widthOf(`${t.slice(0, mid)} …`, font) <= px) lo = mid;
    else hi = mid - 1;
  }
  const cut = t.slice(0, lo);
  // At a word's end, as search results do.
  const space = cut.lastIndexOf(" ");
  return `${(space > lo * 0.6 ? cut.slice(0, space) : cut).trimEnd()} …`;
}

/** Off by so much that the model should write it again. */
export function farOff(kind: Kind, text: string): string | null {
  const f = fitOf(kind, text);
  if (f.px > ROOM[kind].px * 1.12) return `too long (${f.chars} characters)`;
  if (f.chars < ROOM[kind].min * 0.8) return `too short (${f.chars} characters)`;
  return null;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface TagOptions {
  openGraph: boolean;
  twitter: boolean;
}

/** The tags for a page's `<head>`. */
export function tagsHtml(
  s: { title: string; description: string },
  page: { url: string; canonical: string; social: Record<string, string> },
  o: TagOptions,
): string {
  const title = escapeHtml(s.title.trim());
  const description = escapeHtml(s.description.trim());
  const image = page.social["og:image"] ?? "";
  const url = page.canonical || page.url;
  const lines = [`<title>${title}</title>`, `<meta name="description" content="${description}">`];
  if (o.openGraph) {
    lines.push(
      `<meta property="og:title" content="${title}">`,
      `<meta property="og:description" content="${description}">`,
      `<meta property="og:type" content="${escapeHtml(page.social["og:type"] ?? "website")}">`,
    );
    if (/^https?:/.test(url)) lines.push(`<meta property="og:url" content="${escapeHtml(url)}">`);
    if (image) lines.push(`<meta property="og:image" content="${escapeHtml(image)}">`);
  }
  if (o.twitter) {
    lines.push(
      `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">`,
      `<meta name="twitter:title" content="${title}">`,
      `<meta name="twitter:description" content="${description}">`,
    );
    if (image) lines.push(`<meta name="twitter:image" content="${escapeHtml(image)}">`);
  }
  return `${lines.join("\n")}\n`;
}

/** Whether a text has the keyword in it (any case; every word of it, in any order). */
export function hasKeyword(text: string, keyword: string): boolean {
  const t = text.toLowerCase();
  const k = keyword.trim().toLowerCase();
  return t.includes(k) || k.split(/\s+/).every((w) => t.includes(w));
}
