/** A part of a topic: what stands under one heading. */
export interface GuideSection {
  /** The heading's anchor, as GitHub makes it; none for the text above the first heading. */
  slug: string | null;
  /** 2 or 3; 1 for the text above the first heading. */
  level: number;
  heading: string;
  /** Its text without Markdown, for the search. */
  text: string;
}

export interface GuidePageText {
  id: string;
  title: string;
  /** The Markdown below the title. */
  body: string;
  sections: GuideSection[];
}

/** Links, bold and code taken off. */
function plain(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "")
    .trim();
}

/** A line of text without the marks of its list, quote or table either. */
function plainLine(line: string): string {
  return plain(
    line
      .replace(/^\s*(?:[-*]|\d+\.|>)\s+/, "")
      .replace(/^\s*\|?[\s|:-]+\|?\s*$/, "")
      .replace(/\s*\|\s*/g, " "),
  );
}

/** The anchor GitHub gives a heading: "Auto and Manual" → "auto-and-manual". */
export function slugOf(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

export function parsePage(id: string, source: string): GuidePageText {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const at = lines.findIndex((l) => l.startsWith("# "));
  const title = at < 0 ? id : plain((lines[at] ?? "").slice(2));
  const rest = lines.slice(at + 1);
  const sections: GuideSection[] = [{ slug: null, level: 1, heading: title, text: "" }];
  let fenced = false;
  for (const line of rest) {
    if (line.startsWith("```")) {
      fenced = !fenced;
      continue;
    }
    const m = fenced ? null : /^(#{2,3}) (.+)$/.exec(line);
    if (m?.[1] && m[2]) {
      const heading = plain(m[2]);
      sections.push({ slug: slugOf(heading), level: m[1].length, heading, text: "" });
      continue;
    }
    const section = sections[sections.length - 1];
    const text = plainLine(line);
    if (section && text) section.text += (section.text ? " " : "") + text;
  }
  return { id, title, body: rest.join("\n").trim(), sections };
}

export interface GuideHit {
  page: GuidePageText;
  section: GuideSection;
  /** A few words of the text around the first match. */
  snippet: string;
}

const SNIPPET = 110;

function snippetOf(text: string, terms: string[]): string {
  const low = text.toLowerCase();
  const first = Math.min(...terms.map((t) => low.indexOf(t)).filter((i) => i >= 0), text.length);
  const from = first === text.length || first < SNIPPET / 2 ? 0 : text.indexOf(" ", first - 40) + 1;
  const rest = text.slice(from);
  // Cut between words, and without a full stop before the dots.
  const cut =
    rest.length > SNIPPET ? `${rest.slice(0, SNIPPET).replace(/[\s.,:;]*\s\S*$/, "")}…` : rest;
  return `${from > 0 ? "…" : ""}${cut}`;
}

/**
 * The places that have every word of the query: titles first, then headings, then text, and
 * whole words before parts of words. Within each, the guide's order.
 */
export function searchGuide(pages: GuidePageText[], query: string): GuideHit[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const hits: Array<GuideHit & { score: number }> = [];
  for (const page of pages) {
    for (const section of page.sections) {
      const heading = section.heading.toLowerCase();
      const text = section.text.toLowerCase();
      if (!terms.every((t) => heading.includes(t) || text.includes(t))) continue;
      const words = new Set(`${heading} ${text}`.split(/[^\p{L}\p{N}]+/u));
      const inHeading = terms.every((t) => heading.includes(t));
      const score =
        (inHeading ? (section.level === 1 ? 4 : 2) : 0) +
        (terms.every((t) => words.has(t)) ? 1 : 0);
      hits.push({ page, section, snippet: snippetOf(section.text, terms), score });
    }
  }
  return hits
    .sort((a, b) => b.score - a.score)
    .map(({ page, section, snippet }) => ({ page, section, snippet }));
}

/** The element id of a heading: apart from every other id in the window. */
export const headingId = (slug: string) => `guide-${slug}`;
