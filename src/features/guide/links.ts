import { isExternalUrl } from "@/lib/links";

/** Where a link in the guide leads. */
export type GuideLink =
  | { to: "topic"; page: string; slug: string | null }
  | { to: "heading"; slug: string }
  /** A page in Oxide: `app:/plugins`. */
  | { to: "app"; path: string }
  /** `app:/settings/models/providers` is `models/providers`. */
  | { to: "settings"; target: string }
  | { to: "web"; url: string };

export const APP_LINK = "app:";

/** Reads a link's address; `null` when it is none the guide knows. */
export function guideLink(href: string | undefined): GuideLink | null {
  if (!href) return null;
  const web: boolean = isExternalUrl(href);
  if (web) return { to: "web", url: href };
  if (href.startsWith("#")) return { to: "heading", slug: href.slice(1) };
  if (href.startsWith(`${APP_LINK}/`)) {
    const path = href.slice(APP_LINK.length);
    const settings = /^\/settings\/(.+)$/.exec(path);
    return settings?.[1] ? { to: "settings", target: settings[1] } : { to: "app", path };
  }
  const topic = /^([\w-]+)\.md(?:#(.+))?$/.exec(href);
  return topic?.[1] ? { to: "topic", page: topic[1], slug: topic[2] ?? null } : null;
}
