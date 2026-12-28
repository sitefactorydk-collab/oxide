import { matchPath } from "react-router";
import { describe, expect, it } from "vitest";
import { PAGE_PATHS } from "@/app/paths";
import { SETTINGS_PAGES } from "@/features/settings/sections";
import { guideLink } from "./links";
import { GUIDE_FILES, GUIDE_GROUPS, GUIDE_PAGES } from "./pages";
import { parsePage, searchGuide, slugOf } from "./parse";

/** Every link of a topic: its text and address. */
const linksIn = (body: string) =>
  [...body.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)].map((m) => ({ text: m[1]!, href: m[2]! }));

const ids = GUIDE_GROUPS.flatMap((g) => [...g.pages]) as string[];
const LIBRARY_TABS = ["artifacts", "chats", "scheduled"];

/** What is wrong with a link, or null. Settings opens General for an id it doesn't know. */
function problem(page: string, href: string): string | null {
  const link = guideLink(href);
  if (!link) return "not a link the guide knows";
  if (link.to === "web") return null;
  if (link.to === "settings") {
    const [pageId, part, more] = link.target.split("/");
    const settings = SETTINGS_PAGES.find((p) => p.id === pageId && !p.href);
    if (!settings || more) return "no such page in Settings";
    return !part || settings.parts.some((p) => p.id === part) ? null : "no such part in Settings";
  }
  if (link.to === "app") {
    const path = link.path.split("?")[0] ?? "";
    const tab = matchPath("/library/:tab", path)?.params.tab;
    if (tab && !LIBRARY_TABS.includes(tab)) return "no such tab in the library";
    return PAGE_PATHS.some((p) => matchPath(p, path)) ? null : "no such page in Oxide";
  }
  const target = GUIDE_PAGES.find((p) => p.id === (link.to === "topic" ? link.page : page));
  if (!target) return "no such topic";
  if (!link.slug) return null;
  return target.sections.some((s) => s.slug === link.slug) ? null : "no such heading";
}

describe("the guide's files", () => {
  it("has every file in the list of topics, and the other way round", () => {
    expect(Object.keys(GUIDE_FILES).sort()).toEqual([...ids].sort());
  });

  it.each(GUIDE_PAGES.map((p) => [p.id, p] as const))("%s is a proper topic", (id, page) => {
    expect(GUIDE_FILES[id]).toMatch(/^# \S/);
    expect(page.body).not.toMatch(/^# /m);
    const slugs = page.sections.flatMap((s) => s.slug ?? []);
    expect(new Set(slugs).size, "two headings with the same name").toBe(slugs.length);
  });

  it.each(GUIDE_PAGES.map((p) => [p.id, p] as const))(
    "%s has only links that lead somewhere",
    (id, page) => {
      const broken = linksIn(page.body)
        .map((l) => ({ ...l, problem: problem(id, l.href) }))
        .filter((l) => l.problem);
      expect(broken).toEqual([]);
    },
  );

  it("notices a link that leads nowhere", () => {
    expect(problem("chats", "app:/settings/nonsense")).toMatch(/Settings/);
    expect(problem("chats", "app:/settings/models/nonsense")).toMatch(/part/);
    expect(problem("chats", "app:/nonsense")).toMatch(/page in Oxide/);
    expect(problem("chats", "app:/library/nonsense")).toMatch(/tab/);
    expect(problem("chats", "nonsense.md")).toMatch(/topic/);
    expect(problem("chats", "models.md#nonsense")).toMatch(/heading/);
    expect(problem("chats", "#nonsense")).toMatch(/heading/);
    expect(problem("chats", "../README.md")).toMatch(/not a link/);
  });
});

describe("reading and searching", () => {
  it("makes anchors as GitHub does", () => {
    expect(slugOf("Auto and Manual")).toBe("auto-and-manual");
    expect(slugOf("5. Let Oxide work in a folder")).toBe("5-let-oxide-work-in-a-folder");
    expect(slugOf("What it costs, and what's left")).toBe("what-it-costs-and-whats-left");
  });

  it("splits a topic at its headings and takes the marks off", () => {
    const page = parsePage(
      "x",
      "# Title\r\n\r\nIntro **bold**.\r\n\r\n## Part\r\n- [Link](a.md)\r\n",
    );
    expect(page.title).toBe("Title");
    expect(page.sections).toEqual([
      { slug: null, level: 1, heading: "Title", text: "Intro bold." },
      { slug: "part", level: 2, heading: "Part", text: "Link" },
    ]);
  });

  const first = (q: string) => {
    const hit = searchGuide(GUIDE_PAGES, q)[0];
    return hit && `${hit.page.id}#${hit.section.slug ?? ""}`;
  };

  it("finds titles first, then headings, then text", () => {
    expect(first("permissions")).toBe("permissions#");
    expect(first("Auto")).toBe("permissions#auto-and-manual");
    expect(first("folder")).toBe("quick-start#5-let-oxide-work-in-a-folder");
    expect(first("api key")).toBe("quick-start#a-cloud-model");
    expect(searchGuide(GUIDE_PAGES, "xyzzy")).toEqual([]);
    expect(searchGuide(GUIDE_PAGES, "  ")).toEqual([]);
  });

  it("shows the words around the match", () => {
    const hit = searchGuide(GUIDE_PAGES, "_to_delete")[0];
    expect(hit?.snippet).toContain("_to_delete");
    for (const { section, snippet } of searchGuide(GUIDE_PAGES, "auto")) {
      const words = snippet.replace(/^…|…$/g, "");
      expect(` ${section.text} `).toMatch(
        new RegExp(` ${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s.,:;]`),
      );
    }
  });
});
