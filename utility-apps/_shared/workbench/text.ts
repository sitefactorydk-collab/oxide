/** Small helpers for paths, texts and names. */

const TEXT_FILE =
  /\.(php|xml|ini|js|mjs|ts|css|scss|less|json|md|txt|html?|svg|twig|ya?ml|pot?|csv|htaccess|sql|lock)$/i;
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

/** Replaces each form of the old slug (and the old name) with the new one. */
export function renamer(
  oldForms: string[],
  newForms: string[],
  oldName: string,
  newName: string,
): (text: string) => string {
  const pairs = oldForms
    .map((f, i) => [f, newForms[i] ?? f] as const)
    .filter(([a, b]) => a !== "" && a !== b)
    // Longer forms first, so `c10_faq` goes before `c10`.
    .sort((a, b) => b[0].length - a[0].length);
  return (text: string) => {
    let out = text;
    if (oldName.trim() && oldName !== newName) out = out.split(oldName).join(newName);
    for (const [a, b] of pairs) {
      const lower = a[0] === a[0]?.toLowerCase();
      // Lower-case forms stand alone (`c10faq__x`, `plg_sppagebuilder_c10faq`); others may
      // follow a prefix (`SppagebuilderAddonC10faq`).
      const left = lower ? "(?<![A-Za-z0-9])" : "";
      const right = a === a.toUpperCase() ? "(?![A-Z0-9])" : "(?![a-z0-9])";
      out = out.replace(new RegExp(`${left}${escapeRegExp(a)}${right}`, "g"), b);
    }
    return out;
  };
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
