import {
  AppWindow,
  BarChart3,
  Brain,
  Database,
  Info,
  Palette,
  Puzzle,
  ShieldCheck,
  Sparkles,
  Terminal,
  UserRound,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { translate, type MessageKey } from "@/i18n";

/**
 * Settings pages (Phase 32): 13 entries in four groups. A page shows its **parts** one after
 * the other; a part is one of the settings components of before (e.g. `capabilities/chrome`).
 * Labels and search words come from the catalogs: `settings.page.<page>`,
 * `settings.part.<part>`, `settings.keywords.<part>` (and `settings.keywords.plugins`).
 */
export type SettingsGroupId = "you" | "ai" | "app" | "bottom";

export const SETTINGS_GROUPS: SettingsGroupId[] = ["you", "ai", "app", "bottom"];

export interface SettingsPart {
  /** Unique across all pages; most are the ids of the old sections. */
  id: string;
}

export interface SettingsPage {
  id: string;
  icon: LucideIcon;
  /** One line under the page title (English, like the settings themselves). */
  blurb: string;
  group: SettingsGroupId;
  parts: SettingsPart[];
  /** A page that lives elsewhere: the entry navigates there (Plugins). */
  href?: string;
  /**
   * Each part is a single setting: the page shows them as rows of one group (no part headings,
   * no jump row); a row carries its part's `part-<id>` anchor (Phase 32b).
   */
  inline?: boolean;
}

const parts = (...ids: string[]): SettingsPart[] => ids.map((id) => ({ id }));

export const SETTINGS_PAGES: SettingsPage[] = [
  {
    id: "general",
    icon: UserRound,
    group: "you",
    blurb: "Your name and the language of the interface.",
    parts: parts("name", "language"),
    inline: true,
  },
  {
    id: "appearance",
    icon: Palette,
    group: "you",
    blurb: "Theme, chat font and how tool steps show in replies.",
    parts: parts("theme", "chat-font", "tool-steps"),
    inline: true,
  },
  {
    id: "accounts",
    icon: Users,
    group: "you",
    blurb:
      "Accounts Oxide signs in to. GitHub keeps Utility Apps in repositories: push, pull and import. Tokens live in the system keychain.",
    parts: parts("github"),
  },
  {
    id: "models",
    icon: Sparkles,
    group: "ai",
    blurb:
      "Endpoints and API keys, the models they offer and how Oxide uses them, media generation and dictation. Keys live in the system keychain.",
    parts: parts("providers", "models", "generation", "voice"),
  },
  {
    id: "capabilities",
    icon: Wrench,
    group: "ai",
    blurb:
      "What models can reach beyond the chat: web search, a browser, your own Chrome, your computer and a sandbox.",
    parts: parts("web-search", "browser", "chrome", "computer", "sandbox"),
  },
  {
    id: "permissions",
    icon: ShieldCheck,
    group: "ai",
    blurb: "What new chats may use and how much Oxide asks, with the safety check and limits.",
    parts: parts("permissions"),
  },
  {
    id: "memory",
    icon: Brain,
    group: "ai",
    blurb:
      "What Oxide remembers across chats (off by default), and how much project knowledge goes into a chat in full.",
    parts: parts("memory"),
  },
  {
    id: "plugins",
    icon: Puzzle,
    group: "ai",
    blurb: "Connectors, desktop extensions, skills and the built-in tools are on the Plugins page.",
    parts: [],
    href: "/plugins",
  },
  {
    id: "desktop",
    icon: AppWindow,
    group: "app",
    blurb: "The tray, quick entry and its shortcut, starting at login, and notifications.",
    parts: parts("desktop"),
  },
  {
    id: "usage",
    icon: BarChart3,
    group: "app",
    blurb: "Tokens your chats used, per provider, model and day, as the providers reported them.",
    parts: parts("usage"),
  },
  {
    id: "data",
    icon: Database,
    group: "app",
    blurb:
      "Where Oxide keeps your data, a full export, deleting everything, and what leaves this computer.",
    parts: parts("data", "privacy"),
  },
  {
    id: "developer",
    icon: Terminal,
    group: "bottom",
    blurb: "The MCP config file, every server's log, and the managed Python environment.",
    parts: parts("mcp", "python"),
  },
  {
    id: "about",
    icon: Info,
    group: "bottom",
    blurb: "Version information, updates and your reports.",
    parts: parts("about"),
  },
];

/** Settings sections that moved to the Plugins page (Phase 28), and its filter for each. */
export const MOVED_TO_PLUGINS: Partial<Record<string, string>> = {
  connectors: "connectors",
  extensions: "extensions",
  skills: "skills",
};

/**
 * The 23 section ids from before Phase 32 → `page` or `page/part`. Callers (`openSettings`,
 * `/settings/<id>`) keep working with them; new code uses the new ids.
 */
export const LEGACY_SETTINGS_IDS: Record<string, string> = {
  general: "general",
  appearance: "appearance",
  providers: "models/providers",
  models: "models",
  connectors: "plugins",
  "web-search": "capabilities/web-search",
  generation: "models/generation",
  voice: "models/voice",
  desktop: "desktop",
  extensions: "plugins",
  skills: "plugins",
  github: "accounts/github",
  permissions: "permissions",
  sandbox: "capabilities/sandbox",
  browser: "capabilities/browser",
  chrome: "capabilities/chrome",
  computer: "capabilities/computer",
  memory: "memory",
  usage: "usage",
  data: "data",
  developer: "developer",
  advanced: "developer/python",
  about: "about",
};

export interface SettingsTarget {
  page: SettingsPage;
  /** The part to scroll to; none for the page's top. */
  part?: string;
  /** An old Connectors/Extensions/Skills link: the Plugins filter it stands for. */
  movedTo?: string;
}

const pageById = (id: string | undefined) => SETTINGS_PAGES.find((p) => p.id === id);
const pageOfPart = (part: string) => SETTINGS_PAGES.find((p) => p.parts.some((x) => x.id === part));

/**
 * What `/settings/<a>/<b>` shows. Accepts new page ids (`capabilities`), page/part
 * (`capabilities/chrome`), part ids alone (`chrome`) and the old section ids (`advanced`).
 */
export function resolveSettings(path: string | undefined): SettingsTarget {
  const [first, second] = (path ?? "").split("/").filter(Boolean);
  const general = SETTINGS_PAGES[0] as SettingsPage;
  if (!first) return { page: general };
  const moved = MOVED_TO_PLUGINS[first];
  if (moved) return { page: pageById("plugins") ?? general, movedTo: moved };
  const page = pageById(first);
  if (page) {
    const part = page.parts.some((p) => p.id === second) ? second : undefined;
    return { page, part };
  }
  const legacy = LEGACY_SETTINGS_IDS[first];
  if (legacy) {
    const [pageId, part] = legacy.split("/");
    return { page: pageById(pageId) ?? general, part };
  }
  const owner = pageOfPart(first);
  if (owner) return { page: owner, part: first };
  return { page: general };
}

export const pageLabelKey = (id: string) => `settings.page.${id}` as MessageKey;
export const partLabelKey = (id: string) => `settings.part.${id}` as MessageKey;
export const keywordsKey = (id: string) => `settings.keywords.${id}` as MessageKey;

/** One search result: a page, or a part of it. */
export interface SettingsHit {
  page: SettingsPage;
  part?: string;
}

/** Lower-case without accents ("Søg" → "søg", "é" → "e"). */
function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** English and Danish text for a key: search works in both, whatever the interface language. */
function bothLanguages(key: MessageKey): string {
  return `${translate("en", key)} ${translate("da", key)}`;
}

function matches(haystack: string, terms: string[]): boolean {
  return terms.every((t) => haystack.includes(t));
}

/**
 * Settings search: page labels, part labels and each part's keywords, in English and Danish.
 * Names that match come before keyword matches; within each, the list's order.
 */
export function searchSettings(query: string): SettingsHit[] {
  const terms = fold(query)
    .split(/[\s,]+/)
    .filter(Boolean);
  if (terms.length === 0) return [];
  const scored: Array<SettingsHit & { score: number; order: number }> = [];
  const add = (hit: SettingsHit, score: number) =>
    scored.push({ ...hit, score, order: scored.length });
  for (const page of SETTINGS_PAGES) {
    const pageName = fold(bothLanguages(pageLabelKey(page.id)));
    const single = page.parts.length <= 1;
    if (single || page.href) {
      // One entry for the page: its name, its part's name and words.
      const words = fold(
        page.href
          ? bothLanguages(keywordsKey(page.id))
          : page.parts
              .map(
                (p) => `${bothLanguages(partLabelKey(p.id))} ${bothLanguages(keywordsKey(p.id))}`,
              )
              .join(" "),
      );
      if (matches(`${pageName} ${words}`, terms)) add({ page }, matches(pageName, terms) ? 2 : 1);
      continue;
    }
    if (matches(pageName, terms)) add({ page }, 2);
    for (const part of page.parts) {
      const name = fold(bothLanguages(partLabelKey(part.id)));
      const own = `${name} ${fold(bothLanguages(keywordsKey(part.id)))}`;
      // A part counts when its own words carry at least one term (the rest may be the page's).
      if (!terms.some((t) => own.includes(t)) || !matches(`${pageName} ${own}`, terms)) continue;
      add({ page, part: part.id }, terms.some((t) => name.includes(t)) ? 2 : 1);
    }
  }
  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map(({ page, part }) => (part ? { page, part } : { page }));
}
