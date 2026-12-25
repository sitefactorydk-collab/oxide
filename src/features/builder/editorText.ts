// Text helpers of the builder's code editor.

/** The Shiki language of a file. */
export function languageOf(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    tsx: "tsx",
    ts: "typescript",
    jsx: "jsx",
    js: "javascript",
    mjs: "javascript",
    json: "json",
    css: "css",
    md: "markdown",
    html: "html",
    htm: "html",
    svg: "xml",
    xml: "xml",
    php: "php",
    // Drupal's names for PHP.
    module: "php",
    install: "php",
    theme: "php",
    profile: "php",
    inc: "php",
    engine: "php",
    ini: "ini",
    scss: "scss",
    less: "less",
    yml: "yaml",
    yaml: "yaml",
    twig: "twig",
    sql: "sql",
    po: "po",
    pot: "po",
  };
  return map[ext] ?? "text";
}

/** Too much to colour while someone types: a long file, or a minified one. */
export function isHeavy(text: string): boolean {
  return text.length > 300_000 || /[^\n]{5000}/.test(text);
}

/** What one step of indenting is in a file: a tab, or some spaces as the file has them. */
export function indentOf(path: string, text: string): string {
  let tabs = 0;
  const spaces = new Map<number, number>();
  for (const m of text.slice(0, 60_000).matchAll(/^(\t+|(?: {2})+)(?=[^\s*])/gm)) {
    const lead = m[1] ?? "";
    if (lead.startsWith("\t")) tabs++;
    else spaces.set(lead.length, (spaces.get(lead.length) ?? 0) + 1);
  }
  const lines = [...spaces.values()].reduce((a, b) => a + b, 0);
  if (tabs > lines) return "\t";
  if (lines === 0) return /\.php$/i.test(path) ? "    " : "  ";
  // Two spaces when lines are indented by 2, 6, 10 …; one stray line doesn't count.
  const odd = [...spaces].reduce((n, [len, count]) => (len % 4 === 2 ? n + count : n), 0);
  return odd > lines / 10 ? "  " : "    ";
}

/** Where `query` occurs in `text` (case-insensitive). */
export function findAll(text: string, query: string): number[] {
  if (!query) return [];
  const hay = text.toLowerCase();
  const needle = query.toLowerCase();
  const out: number[] = [];
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) {
    out.push(i);
    if (out.length >= 5000) break;
  }
  return out;
}
