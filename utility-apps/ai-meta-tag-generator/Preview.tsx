import { cutTo, ROOM } from "./tags";

export type Device = "desktop" | "mobile";

/** The address as search results show it: the site, then the folders. */
function crumbs(url: string): { site: string; path: string } {
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean);
    return {
      site: u.hostname.replace(/^www\./, ""),
      path: `${u.origin}${parts.map((p) => ` › ${decodeURIComponent(p)}`).join("")}`,
    };
  } catch {
    return { site: "example.com", path: "https://example.com" };
  }
}

/**
 * How a result looks in Google: the same cuts and proportions, in the reader's own theme.
 * On a phone the title wraps to two lines, so more of it shows.
 */
export function Preview({
  title,
  description,
  url,
  site,
  device,
}: {
  title: string;
  description: string;
  url: string;
  /** The site's name, when the page gives it. */
  site?: string;
  device: Device;
}) {
  const at = crumbs(url);
  const phone = device === "mobile";
  const name = site || at.site;
  return (
    <div
      aria-label={`Google preview, ${device}`}
      role="group"
      className={`font-[Arial,sans-serif] ${phone ? "max-w-[360px]" : "max-w-[600px]"}`}
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full border border-line bg-sunken text-[12px] text-fg-muted uppercase"
        >
          {name.slice(0, 1)}
        </span>
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[14px] text-fg">{name}</span>
          <span className="block truncate text-[12px] text-fg-muted">{at.path}</span>
        </span>
      </div>
      <p
        className={`mt-1.5 text-[color:var(--ox-shiki-token-link)] ${
          phone ? "text-[18px] leading-[24px]" : "text-[20px] leading-[26px]"
        }`}
      >
        {cutTo(title, ROOM.title.font, phone ? ROOM.title.px * 1.15 : ROOM.title.px) || "No title"}
      </p>
      <p className="mt-1 text-[14px] leading-[22px] text-fg-muted">
        {cutTo(
          description,
          ROOM.description.font,
          phone ? ROOM.description.px * 0.75 : ROOM.description.px,
        ) || "No description: Google picks a piece of the page's text."}
      </p>
    </div>
  );
}
