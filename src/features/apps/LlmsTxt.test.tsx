import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import appSource from "../../../utility-apps/llms-txt-generator/App.tsx?raw";
import reviewSource from "../../../utility-apps/llms-txt-generator/Review.tsx?raw";
import scriptsSource from "../../../utility-apps/_shared/scripts.ts?raw";
import siteSource from "../../../utility-apps/llms-txt-generator/site.ts?raw";
import sortSource from "../../../utility-apps/llms-txt-generator/sort.ts?raw";
import {
  llmsFull,
  llmsTxt,
  movePage,
  patternsIn,
  removeSection,
  shiftPage,
  sitesIn,
  sizeOf,
  withoutSiteName,
  type Page,
  type Site,
} from "../../../utility-apps/llms-txt-generator/site";
import { sortSite, type AskJson } from "../../../utility-apps/llms-txt-generator/sort";
import { fakeHost, mountApp, type Answer } from "@/test/mountApp";

const FILES = {
  "App.tsx": appSource,
  "Review.tsx": reviewSource,
  "scripts.ts": scriptsSource,
  "site.ts": siteSource,
  "sort.ts": sortSource,
};

const page = (n: number | string, more: Partial<Page> = {}): Page => ({
  url: `https://a.b/${n}`,
  title: `Page ${n}`,
  description: `About ${n}`,
  lang: "en",
  chars: 10,
  ...more,
});
const site = (pages: Page[], more: Partial<Site> = {}): Site => ({
  start: "https://a.b/",
  host: "a.b",
  title: "A",
  summary: "The A.",
  sections: [{ name: "Pages", pages }],
  optional: [],
  out: [],
  skipped: [],
  left: 0,
  current: null,
  texts: Object.fromEntries(pages.map((p) => [p.url, `Text of ${p.title}`])),
  unsorted: null,
  ...more,
});
const plain = { markdownReady: false, fullOptional: false };

describe("llms.txt: the files", () => {
  it("follows the convention, with Optional last", () => {
    const s = site([page(1), page("a (b)", { title: "The [new]\none", description: "" })], {
      optional: [page("old")],
      out: [page("cart")],
    });
    expect(llmsTxt(s, plain)).toBe(`# A

> The A.

## Pages

- [Page 1](https://a.b/1): About 1
- [The \\[new\\] one](https://a.b/a%20%28b%29)

## Optional

- [Page old](https://a.b/old): About old
`);
    expect(llmsTxt(s, { ...plain, markdownReady: true })).toContain("Accept: text/markdown");
  });

  it("llms-full.txt has the texts in order; Optional only when wanted, left out never", () => {
    const s = site([page(1), page(2), page(3)]);
    const moved = movePage(movePage(shiftPage(s, 0, 0, 1), 0, 2, "out"), 0, 1, "optional");
    expect(moved.sections[0]?.pages.map((p) => p.title)).toEqual(["Page 2"]);
    const full = llmsFull(moved, plain);
    expect(full).toContain("Source: https://a.b/2\n\nText of Page 2");
    expect(full).not.toContain("Text of Page 1");
    const more = llmsFull(moved, { ...plain, fullOptional: true });
    expect(more.indexOf("Page 2")).toBeLessThan(more.indexOf("Page 1"));
    expect(more).not.toContain("Text of Page 3");
    // Deleting a section loses no page.
    expect(removeSection(s, 0).out).toHaveLength(3);
  });

  it("reads addresses and path patterns, and gives sizes", () => {
    expect(sitesIn("example.com\n\nhttps://a.b/x\nexample.com")).toEqual([
      "https://example.com/",
      "https://a.b/x",
    ]);
    expect(() => sitesIn("not a site")).toThrow(/isn't a web address/);
    expect(patternsIn("blog, /shop/*\nhttps://a.b/docs/ , *.pdf")).toEqual([
      "/blog",
      "/shop/*",
      "/docs/",
      "*.pdf",
    ]);
    expect(sizeOf("x".repeat(4096))).toBe("4.0 KB, about 1,000 tokens");
  });
});

describe("llms.txt: the pages' titles", () => {
  const titles = (list: string[], title: string) =>
    withoutSiteName(
      site(
        list.map((t, i) => page(i, { title: t, url: i ? `https://a.b/${i}` : "https://a.b/" })),
        { title },
      ),
    ).sections[0]?.pages.map((p) => p.title);

  it("lose the site's name at the end, except the front page's, and are never empty", () => {
    expect(
      titles(
        [
          "Fjord Camping",
          "Pool - Fjord Camping",
          "Prices | Fjord Camping",
          "Cabins – large – Fjord Camping",
          "Fjord Camping",
          " - Fjord Camping",
          "A walk - by the sea",
          "Fjord Camping - the history",
          "Tents-Fjord Camping",
        ],
        "Fjord Camping",
      ),
    ).toEqual([
      "Fjord Camping",
      "Pool",
      "Prices",
      "Cabins – large",
      "Fjord Camping",
      " - Fjord Camping",
      "A walk - by the sea",
      "Fjord Camping - the history",
      "Tents-Fjord Camping",
    ]);
  });

  it("the name is also found in the front page's title, when other pages end with it", () => {
    const list = ["Home - Fjord Camping", "Pool - Fjord Camping", "Prices - Fjord Camping"];
    expect(titles(list, "Something else")).toEqual([list[0], "Pool", "Prices"]);
    expect(titles(["Shop - Boats", "Red - Boats"], "X")).toEqual(["Shop - Boats", "Red - Boats"]);
  });

  it("a shorter form of the name goes too, but not a place or one word of it", () => {
    const kept = [
      "Welcome",
      "Skiing | Fjord",
      "Tents | North Camping",
      "Food | Camping Fjord",
      "Cabins by Fjord Camping",
      "Fjord North | Prices",
    ];
    expect(
      titles(
        [...kept, "Pool | Fjord North", "Trips | Book now - Fjord Camping"],
        "Fjord North Camping",
      ),
    ).toEqual([...kept, "Pool", "Trips | Book now"]);
    // A page's title isn't a name.
    expect(titles(["Welcome", "Pool | Fjord North"], "Fjord | North Camping")).toEqual([
      "Welcome",
      "Pool | Fjord North",
    ]);
  });
});

describe("llms.txt: sorting with the model", () => {
  it("asks again for answers with characters the site doesn't have", async () => {
    const asked: string[] = [];
    const s = await sortSite(
      site([page(1, { lang: "da" }), page(2, { lang: "da" })]),
      async <T,>(o: { prompt: string }) => {
        asked.push(o.prompt);
        const again = o.prompt.includes("Last time");
        if (/^Page \d/m.test(o.prompt)) {
          return {
            pages: [...o.prompt.matchAll(/^Page (\d+):/gm)].map((m) => ({
              n: Number(m[1]),
              description: m[1] === "2" && !again ? "Faciliteter包括 bad" : "Fine",
              use: "main",
            })),
          } as T;
        }
        return {
          title: "A",
          summary: again ? "En plads." : "En 营地.",
          sections: [{ name: "Alt", pages: [1, 2] }],
        } as T;
      },
      () => undefined,
    );
    expect(asked).toHaveLength(4);
    expect(asked[1]).toContain("包括");
    expect(asked[1]).toMatch(/^Page 2:/);
    expect(asked[1]).not.toMatch(/^Page 1:/m);
    expect(s.sections[0]?.pages.map((p) => p.description)).toEqual(["Fine", "Fine"]);
    expect(s.summary).toBe("En plads.");
  });

  it("loses no page and takes no made-up one", async () => {
    const pages = Array.from({ length: 12 }, (_, i) => page(i + 1));
    const asked: string[] = [];
    const ask: AskJson = async <T,>(o: { prompt: string }) => {
      asked.push(o.prompt);
      const numbers = [...o.prompt.matchAll(/^Page (\d+):/gm)].map((m) => Number(m[1]));
      if (numbers.length) {
        return {
          pages: [
            ...numbers
              .filter((n) => n !== 5)
              .map((n) => ({
                n,
                description: `New ${n}`,
                use: n === 2 ? "optional" : n === 3 ? "out" : "main",
              })),
            { n: 99, description: "x", use: "main" },
          ],
        } as T;
      }
      return {
        title: "The site",
        summary: "",
        sections: [
          { name: "Guides", pages: [4, 1, 77, 4] },
          { name: "Empty", pages: [2] },
          { name: "More", pages: ["6", 1] },
        ],
      } as T;
    };
    const s = await sortSite(site(pages), ask, () => undefined);
    expect(asked).toHaveLength(3);
    expect(s.title).toBe("The site");
    expect(s.summary).toBe("The A.");
    expect(s.sections.map((x) => x.name)).toEqual(["Guides", "More", "More pages"]);
    expect(s.sections[0]?.pages.map((p) => p.title)).toEqual(["Page 4", "Page 1"]);
    expect(s.sections[2]?.pages).toHaveLength(7);
    expect(s.sections[2]?.pages[0]?.description).toBe("About 5");
    expect(s.optional.map((p) => p.title)).toEqual(["Page 2"]);
    expect(s.out.map((p) => p.title)).toEqual(["Page 3"]);
  });
});

describe("llms.txt: the app", () => {
  const crawl: Answer = (p) => ({
    pages: ["", "about", "terms"].map((x) => ({
      url: `${String(p.url)}${x}`,
      title: x ? `The ${x}` : "Home",
      content: `Text ${x}`,
      description: x === "about" ? "Its own words" : null,
      lang: "en",
      depth: 0,
    })),
    skipped: [{ url: `${String(p.url)}broken`, reason: "404" }],
    left: 7,
  });
  const json: Answer = (p) =>
    /^Page 1:/m.test(String(p.prompt))
      ? {
          json: {
            pages: [
              { n: 1, description: "The front", use: "main" },
              { n: 2, description: "Who they are", use: "main" },
              { n: 3, description: "Terms", use: "optional" },
            ],
          },
        }
      : {
          json: {
            title: "Example",
            summary: "An example.",
            sections: [{ name: "Main", pages: [1, 2] }],
          },
        };
  const start = (urls: string) => {
    fireEvent.change(screen.getByLabelText("Web address"), { target: { value: urls } });
    fireEvent.click(screen.getByRole("button", { name: "Read the website" }));
  };

  it("reads a site, lets one change everything, and saves the files", async () => {
    const host = fakeHost({
      "web.crawl": crawl,
      "web.fetch": () => ({ url: "", content: "# Old file" }),
      "text.generate": json,
    });
    mountApp(FILES);
    start("example.com");
    await waitFor(() => expect(screen.getByLabelText("Name of the site")).toHaveValue("Example"));
    await waitFor(() => expect(screen.getByLabelText("Name of the site")).toBeEnabled());
    expect(screen.getByText(/at least 7 more/)).toBeInTheDocument();
    expect(screen.getByText("1 address couldn't be read")).toBeInTheDocument();
    const main = screen.getByRole("list", { name: "Pages in Main" });
    expect(within(main).getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(within(main).getByRole("button", { name: "Move The about up" }));
    fireEvent.change(screen.getByLabelText("Title of https://example.com/about"), {
      target: { value: "About us" },
    });
    fireEvent.change(screen.getByLabelText("Section of The terms"), { target: { value: "out" } });
    fireEvent.click(screen.getByRole("button", { name: "To the files" }));
    expect(screen.getByRole("radio", { name: "On your site now" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(host.of("app.copy")).toHaveLength(1));
    expect(Object.values(host.of("app.copy")[0]!).join()).toBe(
      "# Example\n\n> An example.\n\n## Main\n\n- [About us](https://example.com/about): Who they are\n- [Home](https://example.com/): The front\n",
    );
  });

  it("marks what still has characters from another language, until it is corrected", async () => {
    fakeHost({
      "web.crawl": crawl,
      "web.fetch": () => ({ url: "", content: "" }),
      "text.generate": (p) =>
        /^Page \d/m.test(String(p.prompt))
          ? {
              json: {
                pages: [1, 2, 3].map((n) => ({
                  n,
                  description: n === 2 ? "Hvem de 包括" : "x",
                  use: "main",
                })),
              },
            }
          : { json: { title: "E", summary: "S", sections: [{ name: "Main", pages: [1, 2, 3] }] } },
    });
    mountApp(FILES);
    start("example.com");
    expect(await screen.findByText(/Chinese characters.*包括/)).toBeInTheDocument();
    const field = screen.getByLabelText("Description of https://example.com/about");
    await waitFor(() => expect(field).toBeEnabled());
    fireEvent.change(field, { target: { value: "Hvem de er" } });
    expect(screen.queryByText(/Chinese characters/)).not.toBeInTheDocument();
  });

  it("when the AI fails the pages are there, and Try again doesn't read the site again", async () => {
    let fail = true;
    const answer: Answer = (p, o) => {
      if (fail) throw { code: "failed", message: "The model isn't running" };
      return json(p, o);
    };
    const host = fakeHost({
      "web.crawl": crawl,
      "web.fetch": () => {
        throw { code: "failed", message: "404" };
      },
      "text.generate": answer,
    });
    mountApp(FILES);
    start("https://example.com/");
    await screen.findByText("The AI couldn't sort the pages");
    expect(screen.getByText(/The model isn't running/)).toBeInTheDocument();
    expect(
      within(screen.getByRole("list", { name: "Pages in Pages" })).getAllByRole("listitem"),
    ).toHaveLength(3);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByLabelText("Name of the site")).toHaveValue("Example"));
    expect(host.of("web.crawl")).toHaveLength(1);
  });
});
