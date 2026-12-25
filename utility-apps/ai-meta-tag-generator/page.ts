// Reads a web page's HTML: the tags it has now, and the text the model should know.

export interface PageInfo {
  /** Its address, when it was read from the web. */
  url: string;
  title: string;
  description: string;
  /** The page's language (`<html lang>`), e.g. `da`. */
  lang: string;
  canonical: string;
  robots: string;
  /** `og:…` and `twitter:…` tags, by name. */
  social: Record<string, string>;
  headings: Array<{ level: number; text: string }>;
  /** The main text, at most {@link MAX_TEXT} characters of it. */
  text: string;
  /** How long the main text is in all. */
  textLength: number;
  /** Hardly any text but scripts: the page is built in the browser. */
  needsJavaScript: boolean;
}

/** The most main text the model gets: plenty to know what a page is about. */
export const MAX_TEXT = 12_000;
const MAX_HEADINGS = 40;

const SKIP = "script, style, noscript, template, svg, iframe, nav, footer, aside, form, [hidden]";
const BLOCK = new Set(
  "address article blockquote br dd div dl dt figcaption figure h1 h2 h3 h4 h5 h6 header hr li main ol p pre section table td th tr ul".split(
    " ",
  ),
);

const squeeze = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

function textOf(el: Element): string {
  let out = "";
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent ?? "").replace(/\s+/g, " ");
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const block = BLOCK.has((node as Element).tagName.toLowerCase());
    if (block) out += "\n";
    node.childNodes.forEach(walk);
    if (block) out += "\n";
  };
  walk(el);
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
}

export function readPage(html: string, url = ""): PageInfo {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const meta = (name: string) =>
    squeeze(
      Array.from(doc.querySelectorAll("meta"))
        .find((m) => (m.getAttribute("name") ?? "").toLowerCase() === name)
        ?.getAttribute("content"),
    );
  const social: Record<string, string> = {};
  doc.querySelectorAll("meta").forEach((m) => {
    const key = (m.getAttribute("property") ?? m.getAttribute("name") ?? "").toLowerCase();
    const value = squeeze(m.getAttribute("content"));
    if (/^(og|twitter):/.test(key) && value && !(key in social)) social[key] = value;
  });
  const title = squeeze(doc.querySelector("head > title, title")?.textContent);
  const scripts = doc.querySelectorAll("script").length;
  doc.querySelectorAll(SKIP).forEach((n) => n.remove());
  const headings = Array.from(doc.querySelectorAll("h1, h2, h3"))
    .map((h) => ({ level: Number(h.tagName[1]), text: squeeze(h.textContent) }))
    .filter((h) => h.text)
    .slice(0, MAX_HEADINGS);
  const main = doc.querySelector("main, [role=main]");
  const whole = doc.body ? textOf(doc.body) : "";
  const inMain = main ? textOf(main) : "";
  // A <main> with next to nothing in it isn't where the text is.
  const text = inMain.length > 200 ? inMain : whole;
  return {
    url,
    title,
    description: meta("description"),
    lang: squeeze(doc.documentElement.getAttribute("lang")),
    canonical: squeeze(doc.querySelector("link[rel~=canonical]")?.getAttribute("href")),
    robots: meta("robots"),
    social,
    headings,
    text: text.slice(0, MAX_TEXT),
    textLength: text.length,
    needsJavaScript: text.length < 200 && scripts > 0,
  };
}

/** The page as the model reads it. */
export function pageForModel(p: PageInfo): string {
  const line = (name: string, value: string) => (value ? `${name}: ${value}\n` : "");
  return [
    line("Address", p.url),
    line("Language", p.lang),
    line("Title now", p.title),
    line("Meta description now", p.description),
    line("og:site_name", p.social["og:site_name"] ?? ""),
    p.headings.length
      ? `Headings:\n${p.headings.map((h) => `${"#".repeat(h.level)} ${h.text}`).join("\n")}\n`
      : "",
    p.text ? `Text${p.textLength > p.text.length ? " (its beginning)" : ""}:\n${p.text}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
