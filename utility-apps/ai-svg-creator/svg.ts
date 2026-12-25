/** Reading, cleaning and converting SVG code. */

const NS = "http://www.w3.org/2000/svg";

/** The SVG in a model's answer (fences and words around it are left out). */
export function svgIn(answer: string): string | null {
  const from = answer.search(/<svg[\s>]/i);
  if (from < 0) return null;
  const to = answer.toLowerCase().lastIndexOf("</svg>");
  return to > from ? answer.slice(from, to + 6) : answer.slice(from);
}

const URL_ATTRS = new Set(["href", "xlink:href", "src"]);

export type Checked = { ok: true; svg: string } | { ok: false; error: string };

/**
 * Checks SVG code and makes it safe to use on a page: no scripts, no event handlers, nothing
 * loaded from elsewhere. Correct code without any of that comes back as it was written.
 */
export function checkSvg(code: string): Checked {
  const raw = code
    .trim()
    .replace(/^<\?xml[\s\S]*?\?>\s*/, "")
    .replace(/^<!DOCTYPE[^>]*>\s*/i, "");
  // The namespaces are needed as a file and in an <img>; models often leave them out.
  let text = raw;
  const open = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!open) return { ok: false, error: "There is no <svg> element in the code." };
  let tag = open;
  if (!/\sxmlns\s*=/.test(tag)) tag = tag.replace(/^<svg/i, `<svg xmlns="${NS}"`);
  if (/\sxlink:/.test(text) && !/\sxmlns:xlink\s*=/.test(tag))
    tag = tag.replace(/^<svg/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
  if (tag !== open) text = text.replace(open, () => tag);

  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const wrong = doc.querySelector("parsererror");
  if (wrong) {
    const line = (wrong.textContent ?? "")
      .split("\n")
      .find((l) => /error on line|line \d+/i.test(l))
      ?.trim();
    return { ok: false, error: `The code isn't valid SVG${line ? `: ${line}` : "."}` };
  }
  const root = doc.documentElement;
  if (root.localName !== "svg") return { ok: false, error: "The code isn't an <svg> element." };

  let touched = false;
  doc.querySelectorAll("*").forEach((el) => {
    const name = el.localName.toLowerCase();
    if (["script", "foreignobject", "iframe", "object", "embed", "audio", "video"].includes(name)) {
      el.remove();
      touched = true;
      return;
    }
    for (const a of Array.from(el.attributes)) {
      const n = a.name.toLowerCase();
      const v = a.value.trim();
      const outside = URL_ATTRS.has(n) && !v.startsWith("#") && !/^data:image\/(?!svg)/i.test(v);
      if (n.startsWith("on") || outside || /url\(\s*['"]?\s*(?:https?:|\/\/)/i.test(v)) {
        el.removeAttribute(a.name);
        touched = true;
      }
    }
    if (
      name === "style" &&
      /@import|url\(\s*['"]?\s*(?:https?:|\/\/)/i.test(el.textContent ?? "")
    ) {
      el.textContent = (el.textContent ?? "")
        .replace(/@import[^;]*;?/gi, "")
        .replace(/url\(\s*['"]?\s*(?:https?:|\/\/)[^)]*\)/gi, "none");
      touched = true;
    }
  });
  if (!root.querySelector("path,circle,rect,line,polyline,polygon,ellipse,text,use,image"))
    return { ok: false, error: "Nothing is drawn in the SVG." };
  return { ok: true, svg: touched ? new XMLSerializer().serializeToString(root) : text };
}

const parse = (svg: string) => new DOMParser().parseFromString(svg, "image/svg+xml");

/** Its width and height: the viewBox, else the attributes, else 24 × 24. */
export function sizeOf(svg: string): { width: number; height: number } {
  const root = parse(svg).documentElement;
  const box = (root.getAttribute("viewBox") ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [, , w, h] = box;
  if (w && h && w > 0 && h > 0) return { width: w, height: h };
  const n = (a: string) => parseFloat(root.getAttribute(a) ?? "") || 0;
  return { width: n("width") || 24, height: n("height") || 24 };
}

/** The SVG with a fixed size and, for `currentColor`, a colour: for previews and pictures. */
export function sized(svg: string, width: number, height: number, color?: string): string {
  const doc = parse(svg);
  const root = doc.documentElement;
  if (!root.getAttribute("viewBox")) {
    const s = sizeOf(svg);
    root.setAttribute("viewBox", `0 0 ${s.width} ${s.height}`);
  }
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  if (color) root.setAttribute("color", color);
  return new XMLSerializer().serializeToString(root);
}

export const dataUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** Without comments, the spaces between elements and needless decimals. */
export function minify(svg: string): string {
  const doc = parse(svg);
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 8) child.parentNode?.removeChild(child);
      else if (child.nodeType === 3) {
        const parent = (child.parentElement?.localName ?? "").toLowerCase();
        if (["text", "tspan", "textpath"].includes(parent)) continue;
        const t = (child.nodeValue ?? "").replace(/\s+/g, " ").trim();
        if (!t) child.parentNode?.removeChild(child);
        else child.nodeValue = parent === "style" ? t.replace(/\s*([{};:,>])\s*/g, "$1") : t;
      } else walk(child);
    }
  };
  walk(doc.documentElement);
  doc.querySelectorAll("*").forEach((el) => {
    for (const a of ["d", "points", "transform"]) {
      const v = el.getAttribute(a);
      if (v === null) continue;
      el.setAttribute(
        a,
        v
          .replace(/-?\d*\.\d{4,}/g, (n) => String(Math.round(Number(n) * 1000) / 1000))
          .replace(/\s+/g, " ")
          .trim(),
      );
    }
  });
  return new XMLSerializer().serializeToString(doc.documentElement);
}

/** For a stylesheet: `background-image: url("data:…")`. */
export function toCss(svg: string): string {
  const uri = minify(svg)
    .replace(/"/g, "'")
    .replace(/%/g, "%25")
    .replace(/#/g, "%23")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E");
  return `background-image: url("data:image/svg+xml,${uri}");\n`;
}

const camel = (s: string) => s.replace(/[-:]([a-z])/g, (_, c: string) => c.toUpperCase());

/** `RocketIcon` from “rocket icon”. */
export function componentName(name: string): string {
  const s = name
    .normalize("NFD")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
  return /^[A-Z]/.test(s) ? s : `Svg${s}`;
}

/** A React component (TypeScript) that takes the attributes of an `<svg>`. */
export function toReact(svg: string, name: string): string {
  const root = parse(svg).documentElement;
  const attrs = (el: Element) =>
    Array.from(el.attributes)
      .filter((a) => a.name !== "xmlns:xlink")
      .map((a) => {
        if (a.name === "style") {
          const rules = a.value
            .split(";")
            .map((r) => {
              const i = r.indexOf(":");
              const key = r.slice(0, i).trim();
              return i < 0 || !key
                ? ""
                : `${key.startsWith("--") ? JSON.stringify(key) : camel(key.replace(/^-ms-/, "ms-"))}: ${JSON.stringify(r.slice(i + 1).trim())}`;
            })
            .filter(Boolean);
          return ` style={{ ${rules.join(", ")} }}`;
        }
        const key =
          a.name === "class"
            ? "className"
            : /^(?:aria|data)-/.test(a.name)
              ? a.name
              : camel(a.name);
        return /["{}\\\n]/.test(a.value)
          ? ` ${key}={${JSON.stringify(a.value)}}`
          : ` ${key}="${a.value}"`;
      })
      .join("");
  const write = (node: Node, pad: string): string => {
    if (node.nodeType === 3) {
      const t = (node.nodeValue ?? "").replace(/\s+/g, " ");
      if (!t.trim()) return "";
      return `${pad}{${JSON.stringify(t.trim())}}\n`;
    }
    if (!(node instanceof Element)) return "";
    const tag = node.tagName;
    if (tag === "style")
      return `${pad}<style>{${JSON.stringify((node.textContent ?? "").replace(/\s+/g, " ").trim())}}</style>\n`;
    const inner = Array.from(node.childNodes)
      .map((n) => write(n, `${pad}  `))
      .join("");
    return inner
      ? `${pad}<${tag}${attrs(node)}>\n${inner}${pad}</${tag}>\n`
      : `${pad}<${tag}${attrs(node)} />\n`;
  };
  const inner = Array.from(root.childNodes)
    .map((n) => write(n, "      "))
    .join("");
  return `import type { SVGProps } from "react";

export function ${componentName(name)}(props: SVGProps<SVGSVGElement>) {
  return (
    <svg${attrs(root)} {...props}>
${inner}    </svg>
  );
}
`;
}

/** A picture of the SVG, `side` pixels along its longer side. */
export async function toPng(svg: string, side: number, color?: string): Promise<Blob> {
  const s = sizeOf(svg);
  const k = side / Math.max(s.width, s.height);
  const width = Math.max(1, Math.round(s.width * k));
  const height = Math.max(1, Math.round(s.height * k));
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("The SVG couldn't be drawn."));
    img.src = dataUrl(sized(svg, width, height, color));
  });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("The picture couldn't be made.");
  ctx.drawImage(img, 0, 0, width, height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("The picture couldn't be made."))),
      "image/png",
    ),
  );
}

const SMALL = new Set(
  "a an the of for with and in on at by to near beside next under over icon logo svg simple minimal clean small little big en et af til med og på i der som ved under over ikon enkel enkelt lille stor".split(
    " ",
  ),
);

/** A file name from a description: “a minimal rocket icon with a flame” → `rocket-flame`. */
export function fileNameOf(description: string): string {
  const words = description
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "oe")
    .replace(/å/g, "aa")
    .normalize("NFD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const main = words.filter((w) => !SMALL.has(w));
  return (main.length ? main : words).slice(0, 3).join("-").slice(0, 40) || "drawing";
}
