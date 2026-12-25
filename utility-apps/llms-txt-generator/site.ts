/** A site as it goes into llms.txt, the changes to it, and the files made of it. */
import { foreignCharacters } from "./scripts";

export interface Page {
  url: string;
  title: string;
  /** One line on what the page has. */
  description: string;
  lang: string;
  /** How much text it has. */
  chars: number;
}

export interface Section {
  name: string;
  pages: Page[];
}

export interface Site {
  /** The start address. */
  start: string;
  host: string;
  title: string;
  summary: string;
  sections: Section[];
  /** Pages that matter less: the section “Optional”. */
  optional: Page[];
  /** Pages that aren't in the files. */
  out: Page[];
  skipped: Array<{ url: string; reason: string }>;
  /** Pages found but not read, because the limit was reached. */
  left: number;
  /** The site's llms.txt as it is now, when it has one. */
  current: string | null;
  /** The texts for llms-full.txt; not kept in the history when they are very long. */
  texts: Record<string, string>;
  /** Why the AI didn't sort the pages. */
  unsorted: string | null;
}

const plainName = (s: string) =>
  s
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const SEPARATOR = /\s*\|\s*|\s+[-–—]\s+/g;

/** Whether this is the site's front page. */
const isHome = (s: Site, p: Page) => p.url === s.start || new URL(p.url).pathname === "/";

/**
 * The pages' titles without the site's name at the end (“Pool - Fjord Camping” → “Pool”). The
 * name is the site's title, what the front page is called, or the part of its title that other
 * pages end with too. A shorter form of the site's title counts as well: its first word and at
 * least one more, in the same order (“Pool | Fjord Camping” for “Fjord North Camping”). The
 * front page keeps its title.
 */
export function withoutSiteName(s: Site): Site {
  const all = [...s.sections.flatMap((x) => x.pages), ...s.optional, ...s.out];
  const home = all.find((p) => isHome(s, p))?.title ?? "";
  const names = new Set([s.title, home, s.host].map(plainName).filter(Boolean));
  /** What stands after each separator, with the place of the separator. */
  const ends = (title: string) =>
    [...title.matchAll(SEPARATOR)].map((m) => ({
      at: m.index,
      end: plainName(title.slice(m.index + m[0].length)),
    }));
  for (const part of home.split(SEPARATOR).map(plainName).filter(Boolean)) {
    const same = all.filter((p) => !isHome(s, p) && ends(p.title).some((e) => e.end === part));
    if (same.length >= 2) names.add(part);
  }
  // A title with a separator is a page's title still, not a name.
  const words = s.title.split(SEPARATOR).length === 1 ? plainName(s.title).split(" ") : [];
  const shortName = (end: string): boolean => {
    const some = end.split(" ");
    let at = 0;
    for (const w of words) if (w === some[at]) at++;
    return some.length >= 2 && some[0] === words[0] && at === some.length;
  };
  const short = (p: Page): Page => {
    if (isHome(s, p)) return p;
    const found = ends(p.title);
    const cut =
      found.find((e) => names.has(e.end)) ?? found.slice(-1).find((e) => shortName(e.end));
    const title = cut && p.title.slice(0, cut.at).trim();
    return title ? { ...p, title } : p;
  };
  return {
    ...s,
    sections: s.sections.map((x) => ({ ...x, pages: x.pages.map(short) })),
    optional: s.optional.map(short),
    out: s.out.map(short),
  };
}

/**
 * Characters in a page's description that neither the page nor its language has. Null when the
 * page's text isn't here to compare with.
 */
export function strangeInPage(s: Site, p: Page): string | null {
  const text = s.texts[p.url];
  return text === undefined ? null : foreignCharacters(p.description, p.lang, [p.title, text]);
}

/** The same for what is said about the whole site: its title, summary and section names. */
export function strangeInSite(s: Site, words: string): string | null {
  const texts = Object.values(s.texts);
  if (texts.length === 0) return null;
  const all = [...s.sections.flatMap((x) => x.pages), ...s.optional, ...s.out];
  const lang = all.map((p) => p.lang).find((l) => /^(?:zh|ja|ko)\b/i.test(l)) ?? "";
  return foreignCharacters(words, lang, [...all.map((p) => p.title), ...texts]);
}

/** Where a page is: a section's number, `optional` or `out`. */
export type Place = number | "optional" | "out";

export const listOf = (s: Site, at: Place): Page[] =>
  at === "optional" ? s.optional : at === "out" ? s.out : (s.sections[at]?.pages ?? []);

function withList(s: Site, at: Place, pages: Page[]): Site {
  if (at === "optional") return { ...s, optional: pages };
  if (at === "out") return { ...s, out: pages };
  return { ...s, sections: s.sections.map((x, i) => (i === at ? { ...x, pages } : x)) };
}

export function changePage(s: Site, at: Place, index: number, patch: Partial<Page>): Site {
  return withList(
    s,
    at,
    listOf(s, at).map((p, i) => (i === index ? { ...p, ...patch } : p)),
  );
}

/** Moves a page to the end of another place. */
export function movePage(s: Site, from: Place, index: number, to: Place): Site {
  const page = listOf(s, from)[index];
  if (!page || from === to) return s;
  const without = withList(
    s,
    from,
    listOf(s, from).filter((_, i) => i !== index),
  );
  return withList(without, to, [...listOf(without, to), page]);
}

const swap = <T>(list: T[], i: number, by: 1 | -1): T[] => {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j] as T, next[i] as T];
  return next;
};

export const shiftPage = (s: Site, at: Place, index: number, by: 1 | -1): Site =>
  withList(s, at, swap(listOf(s, at), index, by));

export const shiftSection = (s: Site, index: number, by: 1 | -1): Site => ({
  ...s,
  sections: swap(s.sections, index, by),
});

export const renameSection = (s: Site, index: number, name: string): Site => ({
  ...s,
  sections: s.sections.map((x, i) => (i === index ? { ...x, name } : x)),
});

export const addSection = (s: Site, name = "New section"): Site => ({
  ...s,
  sections: [...s.sections, { name, pages: [] }],
});

/** Deletes a section; its pages are left out, not lost. */
export const removeSection = (s: Site, index: number): Site => ({
  ...s,
  sections: s.sections.filter((_, i) => i !== index),
  out: [...s.out, ...(s.sections[index]?.pages ?? [])],
});

// ---------------------------------------------------------------- files

const line = (s: string) => s.replace(/\s+/g, " ").trim();
const linkText = (s: string) => line(s).replace(/([[\]])/g, "\\$1");
const linkUrl = (s: string) => s.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s/g, "%20");

export interface FileOptions {
  /** The server sends Markdown when it is asked for. */
  markdownReady: boolean;
  /** The Optional pages are in llms-full.txt too. */
  fullOptional: boolean;
}

/** llms.txt: title, summary, sections with links and descriptions, Optional last. */
export function llmsTxt(s: Site, o: FileOptions): string {
  const list = (name: string, pages: Page[]) =>
    pages.length
      ? [
          `## ${line(name) || "Pages"}`,
          pages
            .map((p) => {
              const d = line(p.description);
              return `- [${linkText(p.title) || p.url}](${linkUrl(p.url)})${d ? `: ${d}` : ""}`;
            })
            .join("\n"),
        ]
      : [];
  return `${[
    `# ${line(s.title) || s.host}`,
    ...(line(s.summary) ? [`> ${line(s.summary)}`] : []),
    ...(o.markdownReady
      ? [
          "Every page is also available as Markdown: ask for it with the header `Accept: text/markdown`.",
        ]
      : []),
    ...s.sections.flatMap((x) => list(x.name, x.pages)),
    ...list("Optional", s.optional),
  ].join("\n\n")}\n`;
}

/** llms-full.txt: the pages' texts in the same order. */
export function llmsFull(s: Site, o: FileOptions): string {
  const pages = [
    ...s.sections.flatMap((x) => x.pages),
    ...(o.fullOptional ? s.optional : []),
  ].filter((p) => s.texts[p.url]?.trim());
  return `${[
    `# ${line(s.title) || s.host}`,
    ...(line(s.summary) ? [`> ${line(s.summary)}`] : []),
    ...pages.map((p) => `# ${line(p.title)}\n\nSource: ${p.url}\n\n${s.texts[p.url]?.trim()}`),
  ].join("\n\n---\n\n")}\n`;
}

/** A text's size, and about how many tokens it is to a model. */
export function sizeOf(text: string): string {
  const bytes = new TextEncoder().encode(text).length;
  const size =
    bytes < 1024
      ? `${bytes} bytes`
      : bytes < 1024 * 1024
        ? `${(bytes / 1024).toFixed(1)} KB`
        : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  const tokens = Math.round(text.length / 4);
  const about =
    tokens < 100
      ? tokens
      : tokens < 10_000
        ? Math.round(tokens / 100) * 100
        : Math.round(tokens / 1000) * 1000;
  return `${size}, about ${about.toLocaleString("en")} tokens`;
}

// ---------------------------------------------------------------- input

/** The addresses, one per line; throws on one that isn't a web address. */
export function sitesIn(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split("\n").map((l) => l.trim())) {
    if (!raw) continue;
    let u: URL;
    try {
      u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      throw new Error(`“${raw}” isn't a web address. Write it like https://example.com.`);
    }
    if (!/^https?:$/.test(u.protocol) || !/\.|^localhost$/.test(u.hostname)) {
      throw new Error(`“${raw}” isn't a web address. Write it like https://example.com.`);
    }
    if (!out.includes(u.href)) out.push(u.href);
  }
  return out;
}

/** Path patterns, separated by commas or lines (`blog, /shop/*` → `/blog`, `/shop/*`). */
export const patternsIn = (text: string): string[] =>
  text
    .split(/[\n,]+/)
    .map((p) => p.trim().replace(/^https?:\/\/[^/]+/, ""))
    .filter(Boolean)
    .map((p) => (/^[/*]/.test(p) ? p : `/${p}`));
