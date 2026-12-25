/** What the kinds have in common: words for the model, and checks of PHP files. */
import type { PluginFile, PluginMeta, Settings } from "./workbench";

export const ucfirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Code of others inside a plugin: it isn't checked. */
const OTHERS =
  /(^|\/)(\.[^/]+|vendor|node_modules|bower_components|libraries|tests?|dist|build|bin|tools)\//i;
const PHP = /\.(php|module|install|theme|profile|inc)$/i;

/** A PHP file with its text. */
export type PhpFile = PluginFile & { content: string };

/** The plugin's own PHP files. */
export const phpFiles = (files: PluginFile[]): PhpFile[] =>
  files.filter((f): f is PhpFile => f.content !== null && PHP.test(f.path) && !OTHERS.test(f.path));

/** “a.php, b.php and 3 more”. */
export function some(paths: string[], most = 4): string {
  const list = paths.slice(0, most).join(", ");
  return paths.length > most ? `${list} and ${paths.length - most} more` : list;
}

/** Whether the plugin has this file, or a folder with something in it. */
export const hasPath = (files: PluginFile[], path: string) =>
  files.some((f) => f.path === path || f.path.startsWith(`${path}/`));

const TYPE = /^\s*(?:(?:abstract|final|readonly)\s+)*(?:class|interface|trait|enum)\s+(\w+)/gm;

/** The namespace and the classes a PHP file declares. */
export function declared(php: string): { namespace: string; types: string[] } {
  return {
    namespace: php.match(/^\s*(?:<\?php\s+)?namespace\s+([\w\\]+)\s*[;{]/m)?.[1] ?? "",
    types: [...php.matchAll(TYPE)].map((m) => m[1] ?? ""),
  };
}

/**
 * Classes that can't be found: in `src/` the namespace and the class have to follow the
 * folders. `prefix` is the namespace of `src/` itself.
 */
export function classProblems(files: PluginFile[], prefix: string, platform: string): string[] {
  const problems: string[] = [];
  for (const f of phpFiles(files)) {
    if (!f.path.startsWith("src/") || !f.path.endsWith(".php")) continue;
    const { namespace, types } = declared(f.content);
    if (types.length === 0) continue;
    const parts = f.path.slice(4, -4).split("/");
    const name = parts.pop() ?? "";
    const wanted = [prefix, ...parts].join("\\");
    if (namespace !== wanted) {
      problems.push(
        `${f.path}: the namespace is ${namespace || "missing"}, but ${platform} looks for ${wanted}.`,
      );
    } else if (!types.some((t) => t.toLowerCase() === name.toLowerCase())) {
      problems.push(`${f.path}: the class should be named ${name}, like the file.`);
    }
  }
  return problems;
}

/** PHP files that run when they are opened directly: all but those that only declare a class. */
export function unguarded(files: PluginFile[], guard: RegExp): string[] {
  return phpFiles(files)
    .filter((f) => {
      const code = f.content
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*(\/\/|#(?!\[)).*$/gm, "")
        .replace(/<\?php|\?>/g, "")
        .replace(/^\s*(?:use|namespace)\s[^;]*;/gm, "")
        .trim();
      return (
        code !== "" &&
        !/^return\b/.test(code) &&
        !guard.test(f.content) &&
        declared(f.content).types.length === 0
      );
    })
    .map((f) => f.path);
}

/** What is wrong with files the plugin loads by their path. */
export const early = (f: PhpFile | undefined): string[] =>
  f && /^(\uFEFF|\s+<\?php)/.test(f.content)
    ? [`${f.path} has something before “<?php”, which is sent to the browser too early.`]
    : [];

/** The plugin's author, for the instructions. */
export const authorLine = (s: Settings) =>
  [s.author.trim() || "(use a neutral placeholder)", s.authorEmail.trim(), s.authorUrl.trim()]
    .filter(Boolean)
    .join(", ");

/** What the user always wants, for the end of the instructions. */
export const always = (s: Settings) =>
  s.instructions.trim() ? `\n- The user always wants: ${s.instructions.trim()}` : "";

export const wanted = (request: string) => request || "(see the screenshots)";

/** The request to change a plugin: `what` it is, and what must stay as it is. */
export const changeRequest = (
  what: string,
  o: { meta: PluginMeta; files: PluginFile[]; request: string },
  keep: string,
) => `Change this ${what}, version ${o.meta.version || "?"}.

The plugin's files now:
${o.files
  .map((f) =>
    f.content === null
      ? `--- FILE: ${f.path} (binary or too large; kept as it is) ---`
      : `--- FILE: ${f.path} ---\n${f.content}`,
  )
  .join("\n\n")}

The change:
${wanted(o.request)}

Keep everything else as it is. ${keep} Don't change the version unless asked.`;
