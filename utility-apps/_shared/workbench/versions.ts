/** A plugin's version number, which stands in several of its files. */
import { escapeRegExp } from "./text";
import type { PluginFile, VersionPlace } from "./types";

const NUMBER = String.raw`\d+(?:\.\d+)*(?:[-.]?(?:alpha|beta|rc|dev)[-.]?\d*)?`;

/** The numbers that stand after `lead` in a file. */
export function versionIn(file: PluginFile | undefined, lead: RegExp): VersionPlace[] {
  if (!file?.content) return [];
  const flags = [...new Set(`${lead.flags}g`)].join("");
  const find = new RegExp(`(?:${lead.source})(?<v>${NUMBER})`, flags);
  return [...file.content.matchAll(find)].map((m) => ({
    path: file.path,
    value: m.groups?.v ?? "",
    at: m.index + m[0].length - (m.groups?.v?.length ?? 0),
  }));
}

/** PHP by its name; Drupal has some under names of its own. */
export const PHP_FILE = /\.(php|module|install|theme|profile|inc)$/i;
const OTHERS = /(^|\/)(vendor|node_modules|libs?|libraries)\//i;

/**
 * The version numbers in a plugin's PHP files: `const VERSION`, and `define`d or `const` names
 * made from its slug (`own`, in upper case: `C10_FAQ` → `C10_FAQ_VERSION`). Others, like the
 * lowest PHP version it needs or a library's version, aren't its own. An `@version` in a
 * comment counts when it is the same as the plugin's (`main`).
 */
export function phpVersions(files: PluginFile[], own: string, main: string): VersionPlace[] {
  const name = `(?:${own ? `${escapeRegExp(own)}_|` : ""}PLUGIN_|ADDON_|WIDGET_)?VERSION`;
  const constant = new RegExp(String.raw`\bconst\s+(?:string\s+)?${name}\s*=\s*['"]`);
  const defined = new RegExp(String.raw`\bdefine\s*\(\s*['"]${name}['"]\s*,\s*['"]`);
  const comment = /^[ \t]*\*[ \t]*@version[ \t]+/m;
  return files
    .filter((f) => PHP_FILE.test(f.path) && !OTHERS.test(f.path))
    .flatMap((f) => [
      ...versionIn(f, constant),
      ...versionIn(f, defined),
      ...versionIn(f, comment).filter((p) => p.value === main),
    ]);
}

/** What is wrong when the places don't agree, or null. */
export function versionProblem(places: VersionPlace[]): string | null {
  if (new Set(places.map((p) => p.value)).size < 2) return null;
  const list = places.map((p) => `${p.path} has ${p.value}`).join(", ");
  return `The version isn't the same everywhere: ${list}.`;
}

/** The files with the new version in every place: path → text. */
export function withVersion(
  files: PluginFile[],
  places: VersionPlace[],
  to: string,
): Map<string, string> {
  const out = new Map<string, string>();
  // From the end, so the places before it stay where they are.
  for (const p of [...places].sort((a, b) => b.at - a.at)) {
    const text = out.get(p.path) ?? files.find((f) => f.path === p.path)?.content;
    if (!text || p.value === to) continue;
    out.set(p.path, text.slice(0, p.at) + to + text.slice(p.at + p.value.length));
  }
  return out;
}

/** The next version: `1.4.2` → `1.4.3`, `1.5.0` or `2.0.0`. */
export function nextVersion(v: string, part: "patch" | "minor" | "major"): string {
  const [major = 0, minor = 0, patch = 0] = (v.match(/\d+/g) ?? []).map(Number);
  if (part === "major") return `${major + 1}.0.0`;
  if (part === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export const validVersion = (v: string) => new RegExp(`^${NUMBER}$`, "i").test(v);
