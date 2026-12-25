/** Small helpers for paths, texts and names. */

const TEXT_FILE =
  /\.(php|module|install|theme|profile|inc|engine|xml|ini|js|mjs|ts|css|scss|less|json|md|txt|html?|svg|twig|ya?ml|pot?|csv|htaccess|sql|lock)$/i;
export const MAX_TEXT_BYTES = 1024 * 1024;
export const SKIPPED = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|\.git)(\/|$)/;

export const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const codeOf = (e: unknown): unknown => (e as { code?: unknown } | null)?.code;

/** A relative path that stays inside the plugin's folder, or "" (no `..`, no leading `/`). */
export function cleanPath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .filter((p) => p !== "" && p !== "." && p !== "..")
    .join("/");
}

/** The folder part of a relative path ("" at the top). */
export const dirOf = (path: string) =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

/** A path's last part. */
export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export const isText = (path: string, size: number) =>
  TEXT_FILE.test(path) && size <= MAX_TEXT_BYTES;

/** Bytes as UTF-8 text, or null when they aren't text. */
export function bytesToText(data: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return null;
  }
}

export const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Files whose text outside quotes and comments is code, where a name can't have a dash. */
const CODE_FILE = /\.(php|module|install|theme|profile|inc|engine|m?js|ts)$/i;

/** Whether a line up to this place ends in a comment or inside quotes. */
function inText(before: string): boolean {
  if (/^\s*(\/?\*|\/\/|#(?!\[))/.test(before)) return true;
  let quote = "";
  for (let i = 0; i < before.length; i++) {
    const c = before[i] ?? "";
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "/" && before[i + 1] === "/") return true;
  }
  // Between HTML tags (`<b>FAQ</b>`), but not after `->` and `=>`.
  return quote !== "" || /(^|[^-=\s])>\s*$/.test(before);
}

/** Whether the name at `at` stands in code: there it has to stay a valid name. */
function inCode(text: string, at: number, end: number, path: string): boolean {
  const left = text[at - 1] ?? "";
  const right = text[end] ?? "";
  if (/[_$\\]/.test(left) || /[_\\]/.test(right)) return true;
  if (left === "-" || right === "-" || !CODE_FILE.test(path)) return false;
  return !inText(text.slice(text.lastIndexOf("\n", at - 1) + 1, at));
}

/** Where a plugin says what it is called. */
const TITLE = /(?:Plugin Name\s*:|^\s*name\s*:|<name>|^={2,3}|^#{1,3})\s*['"]?$/i;

/**
 * Replaces each form of the old slug (and the old name) with the new one, in one go: what was
 * put in isn't looked at again. One word has the same form in several places (`faq` is the
 * folder, the text domain and the prefix of functions); then the new one depends on the place:
 * `faq-copy`, but `faq_copy_init()`.
 */
export function renamer(
  oldForms: string[],
  newForms: string[],
  oldName: string,
  newName: string,
): (text: string, path?: string) => string {
  const forms = new Map<string, string[]>();
  oldForms.forEach((f, i) => {
    if (f) forms.set(f, [...(forms.get(f) ?? []), newForms[i] ?? f]);
  });
  const name = oldName.trim() !== newName.trim() ? oldName.trim() : "";
  const edge = (c: string | undefined) => /\w/.test(c ?? "");
  const patterns = [...forms.keys()].map((f): [string, string] => {
    // Lower-case forms stand alone (`c10faq__x`, `plg_sppagebuilder_c10faq`); others may
    // follow a prefix (`SppagebuilderAddonC10faq`).
    const left = f[0] === f[0]?.toLowerCase() ? "(?<![A-Za-z0-9])" : "";
    const right = f === f.toUpperCase() ? "(?![A-Z0-9])" : "(?![a-z0-9])";
    return [f, `${left}${escapeRegExp(f)}${right}`];
  });
  if (name && !forms.has(name)) {
    patterns.push([
      name,
      `${edge(name[0]) ? "(?<!\\w)" : ""}${escapeRegExp(name)}${edge(name.at(-1)) ? "(?!\\w)" : ""}`,
    ]);
  }
  if (patterns.length === 0) return (text) => text;
  // Longer ones first, so `c10_faq` goes before `c10`.
  patterns.sort((a, b) => b[0].length - a[0].length);
  const find = new RegExp(patterns.map(([, p]) => p).join("|"), "g");
  return (text, path = "") =>
    text.replace(find, (found: string, at: number) => {
      const next = forms.get(found);
      if (!next) return newName;
      const code = inCode(text, at, at + found.length, path);
      if (found === name) {
        const before = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
        // `FAQ` is the plugin's name in a text; `faq` only where the name is given.
        const lower = found === found.toLowerCase();
        if (TITLE.test(before) || (!lower && !code && !edge(text[at + found.length]))) {
          return newName;
        }
      }
      return (code ? next.find((f) => /^\w+$/.test(f)) : undefined) ?? next[0] ?? found;
    });
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}

/** A day and time, for a list of checkpoints. */
export const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/** A request in a few words, for headings and labels. */
export function brief(s: string, max = 60): string {
  const line = s.trim().split("\n")[0] ?? "";
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
