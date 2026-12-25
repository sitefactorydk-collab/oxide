/** Letting the model describe and sort a site's pages, and reading its answers safely. */
import {
  strangeInPage,
  strangeInSite,
  withoutSiteName,
  type Page,
  type Section,
  type Site,
} from "./site";

export type AskJson = <T>(o: {
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
}) => Promise<T>;

const BATCH = 10;
const EXCERPT = 700;

const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const nums = (v: unknown): number[] =>
  (Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n));

const DESCRIBE = `You write the descriptions for a website's llms.txt: a file that tells AI assistants what each page has.
For each numbered page answer with
- "n": its number,
- "description": what one finds on the page, in one concrete line of at most 18 words, in the page's own language. No advertising, and don't begin with "This page".
- "use": "main" for pages with real content (information, products, articles, documentation), "optional" for pages of little use to an assistant (terms, privacy, archives, tags, news from years ago), "out" for pages without content of their own (login, cart, search, empty pages, error pages).
Go by the page's text. Don't make anything up.
Answer with JSON: {"pages": [{"n": 1, "description": "…", "use": "main"}]}.`;

const DESCRIBE_SCHEMA = {
  type: "object",
  properties: {
    pages: {
      type: "array",
      items: {
        type: "object",
        properties: {
          n: { type: "integer" },
          description: { type: "string" },
          use: { type: "string", enum: ["main", "optional", "out"] },
        },
        required: ["n", "description", "use"],
      },
    },
  },
  required: ["pages"],
};

const SORT = `You make the structure of a website's llms.txt from its list of pages.
Answer with JSON:
- "title": the name of the site or the company, short, without a slogan.
- "summary": one or two sentences on what the site is and offers, in the language of most pages.
- "sections": 2 to 7 sections by topic, the most important first. Each has a "name" (1 to 4 words, in the language of its pages) and "pages": the numbers of its pages, the most useful first. The home page comes first of all. When the site has the same pages in several languages, make sections for each language and put the language in the name.
Use every number exactly once.`;

const SORT_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    sections: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          pages: { type: "array", items: { type: "integer" } },
        },
        required: ["name", "pages"],
      },
    },
  },
  required: ["title", "summary", "sections"],
};

const path = (url: string) => {
  const u = new URL(url);
  return u.pathname + u.search;
};

/** The beginning of a page's text without its images and link addresses. */
export const excerpt = (text: string): string =>
  text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, EXCERPT);

const AGAIN = (wrong: string) =>
  `\n\nLast time your answer had ${wrong}. Write in the page's own language only.`;

/**
 * Describes and sorts the pages. Every page ends up somewhere: what the model forgets goes
 * into a section of its own. An answer with characters from a language that the site doesn't
 * have is asked for once more; what is still wrong then is marked in the review. `step` hears
 * how far it is.
 */
export async function sortSite(
  site: Site,
  ask: AskJson,
  step: (label: string, note: string | null) => void,
): Promise<Site> {
  const pages: Page[] = [...site.sections.flatMap((s) => s.pages), ...site.optional, ...site.out];
  const use = new Map<number, string>();
  const described = pages.map((p) => ({ ...p }));

  /** Describes these pages (their places in the list). */
  const describe = async (batch: number[], wrong: string) => {
    const a = await ask<{ pages?: unknown }>({
      system: DESCRIBE,
      prompt:
        batch
          .map((i) => {
            const p = pages[i] as Page;
            return `Page ${i + 1}: ${p.title}\nPath: ${path(p.url)}${
              p.description ? `\nIts own description: ${p.description}` : ""
            }\nText: ${excerpt(site.texts[p.url] ?? "") || "(none)"}`;
          })
          .join("\n\n") + (wrong && AGAIN(wrong)),
      schema: DESCRIBE_SCHEMA,
    });
    for (const x of Array.isArray(a.pages) ? (a.pages as Array<Record<string, unknown>>) : []) {
      const n = Number(x?.n) - 1;
      const page = described[n];
      if (!page || !batch.includes(n)) continue;
      page.description = str(x.description) || page.description;
      use.set(n, str(x.use));
    }
  };
  const strange = (i: number) => strangeInPage(site, described[i] as Page);
  for (let from = 0; from < pages.length; from += BATCH) {
    const batch = pages.slice(from, from + BATCH).map((_, i) => from + i);
    step("Describing the pages", `${from} of ${pages.length}`);
    await describe(batch, "");
    const again = batch.filter((i) => strange(i));
    if (again.length) await describe(again, strange(again[0] as number) ?? "");
  }
  const main = described.flatMap((_, i) =>
    ["optional", "out"].includes(use.get(i) ?? "") ? [] : [i],
  );
  const by = (what: string) => described.filter((_, i) => use.get(i) === what);
  step("Sorting them by topic", null);
  const sort = (wrong: string) =>
    ask<{ title?: unknown; summary?: unknown; sections?: unknown }>({
      system: SORT,
      prompt: `The site: ${site.host}\n\n${main
        .map((i) => {
          const p = described[i] as Page;
          return `${i + 1}. ${p.title} (${path(p.url)})${p.lang ? ` [${p.lang}]` : ""}: ${p.description}`;
        })
        .join("\n")}${wrong && AGAIN(wrong)}`,
      schema: SORT_SCHEMA,
    });
  const listed = (v: unknown) => (Array.isArray(v) ? (v as Array<Record<string, unknown>>) : []);
  let a = await sort("");
  const wrong = strangeInSite(
    site,
    [a.title, a.summary, ...listed(a.sections).map((s) => s?.name)].map(str).join(" "),
  );
  if (wrong) a = await sort(wrong);
  const free = new Set(main);
  const sections: Section[] = [];
  for (const s of listed(a.sections)) {
    const list = nums(s?.pages).flatMap((n) => {
      if (!free.delete(n - 1)) return [];
      return [described[n - 1] as Page];
    });
    if (list.length) sections.push({ name: str(s.name) || "Pages", pages: list });
  }
  const rest = [...free].map((i) => described[i] as Page);
  if (rest.length) sections.push({ name: sections.length ? "More pages" : "Pages", pages: rest });
  return withoutSiteName({
    ...site,
    title: str(a.title) || site.title,
    summary: str(a.summary) || site.summary,
    sections,
    optional: by("optional"),
    out: by("out"),
    unsorted: null,
  });
}
