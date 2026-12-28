import { parsePage, type GuidePageText } from "./parse";

/**
 * The User guide (Phase 56): its topics, in reading order. The text of a topic is
 * `docs/guide/<id>.md`, compiled into the app; its first heading is the title.
 */
export const GUIDE_GROUPS = [
  { label: "Start here", pages: ["quick-start"] },
  { label: "Everyday use", pages: ["chats", "projects", "library", "folders"] },
  { label: "Give Oxide more to work with", pages: ["web", "media", "plugins"] },
  { label: "Creative Studio", pages: ["apps", "games"] },
  { label: "Set it up your way", pages: ["models", "permissions", "desktop", "shortcuts"] },
  { label: "Good to have", pages: ["privacy", "troubleshooting"] },
] as const;

const FILES = import.meta.glob<string>("../../../docs/guide/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The text of every file in `docs/guide`, by topic id. */
export const GUIDE_FILES: Record<string, string> = Object.fromEntries(
  Object.entries(FILES).map(([path, text]) => [path.replace(/^.*\/|\.md$/g, ""), text]),
);

export const GUIDE_PAGES: GuidePageText[] = GUIDE_GROUPS.flatMap((g) =>
  g.pages.map((id) => parsePage(id, GUIDE_FILES[id] ?? "")),
);

/** The topic with this id; Quick start for none or one that doesn't exist. */
export function guidePage(id: string | undefined): GuidePageText {
  return GUIDE_PAGES.find((p) => p.id === id) ?? (GUIDE_PAGES[0] as GuidePageText);
}
