/** Getting plain text out of pages and files. */
import JSZip from "jszip";

const BLOCKS =
  "h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,td,th,dt,dd,figcaption,address,div,section,article";
const LEAVE_OUT =
  "script,style,noscript,template,svg,iframe,nav,header,footer,aside,form,button,select,dialog," +
  '[hidden],[aria-hidden="true"],[role="navigation"],[role="banner"],[role="contentinfo"]';

const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();

/** A page's reading text: one paragraph per block, without menus, forms and lists of links. */
export function htmlToText(html: string): { title: string; text: string } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const title = squeeze(doc.querySelector("title")?.textContent ?? "");
  const main =
    doc.querySelector("main, [role='main']") ??
    (doc.querySelectorAll("article").length === 1 ? doc.querySelector("article") : null) ??
    doc.body;
  if (!main) return { title, text: "" };
  // The article's own header has its heading: keep it.
  main.querySelectorAll("header").forEach((h) => {
    const heading = h.querySelector("h1,h2");
    if (heading) h.replaceWith(heading);
  });
  main.querySelectorAll(LEAVE_OUT).forEach((n) => n.remove());
  // Lists that are nearly only links are menus.
  main.querySelectorAll("ul,ol").forEach((list) => {
    const all = squeeze(list.textContent ?? "").length;
    const links = Array.from(list.querySelectorAll("a")).reduce(
      (n, a) => n + squeeze(a.textContent ?? "").length,
      0,
    );
    if (all && links / all > 0.8 && list.querySelectorAll("a").length > 1) list.remove();
  });
  main.querySelectorAll("br").forEach((br) => br.replaceWith(" "));
  const out: string[] = [];
  const read = (el: Element) => {
    let run = "";
    const flush = () => {
      const t = squeeze(run);
      run = "";
      if (t && out[out.length - 1] !== t) out.push(t);
    };
    el.childNodes.forEach((n) => {
      if (n instanceof Element && (n.matches(BLOCKS) || n.querySelector(BLOCKS))) {
        flush();
        read(n);
      } else run += n.textContent ?? "";
    });
    flush();
  };
  read(main);
  return { title, text: out.join("\n\n") };
}

/** Markdown without its marks. */
export function markdownToText(md: string): string {
  return md
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm, "")
    .replace(/(\*\*|__|`)(.+?)\1/g, "$2")
    .replace(/(^|\W)[*_](\S[^*_\n]*?)[*_](?=\W|$)/g, "$1$2")
    .trim();
}

/** The paragraphs of a Word file. */
async function docxToText(file: Blob): Promise<string> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) throw new Error("This isn't a Word file (.docx).");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return Array.from(doc.getElementsByTagName("w:p"))
    .map((p) =>
      Array.from(p.getElementsByTagName("*"))
        .map((n) =>
          n.tagName === "w:t"
            ? (n.textContent ?? "")
            : n.tagName === "w:tab" || n.tagName === "w:br"
              ? " "
              : "",
        )
        .join("")
        .trim(),
    )
    .filter(Boolean)
    .join("\n\n");
}

export const FILE_TYPES = [".txt", ".md", ".markdown", ".html", ".htm", ".docx"];

export async function fileToText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".docx")) return docxToText(file);
  const raw = (await file.text()).replace(/\r\n?/g, "\n");
  if (/\.html?$/.test(name)) return htmlToText(raw).text;
  if (/\.(md|markdown)$/.test(name)) return markdownToText(raw);
  return raw.trim();
}
