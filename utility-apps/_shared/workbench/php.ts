/**
 * What PHP itself would stop at, found without PHP: brackets and texts that aren't closed, a
 * value or a “;” that is missing, classes a file uses without importing them, and functions a
 * class calls on itself but doesn't have. It is no parser: it reports only what is surely wrong,
 * and says nothing about the rest.
 */
import type { PluginFile } from "./types";
import { PHP_FILE } from "./versions";

/** Code of others inside a plugin: it isn't checked. */
const OTHERS =
  /(^|\/)(\.[^/]+|vendor|node_modules|bower_components|libs?|libraries|tests?|dist|build|bin|tools)\//i;

/**
 * The code of a PHP file with everything else blanked: comments, what is in texts, and the
 * HTML around it. Every character keeps its place. `open`: a text or comment that never ends.
 */
export function bare(php: string): { code: string; open?: { at: number; what: string } } {
  const out: string[] = [];
  let i = 0;
  const blank = (to: number) => {
    for (; i < to; i++) out.push(php[i] === "\n" ? "\n" : " ");
  };
  const keep = (n: number) => {
    for (const to = i + n; i < to; i++) out.push(php[i] ?? "");
  };
  /** Where a text that starts at `from` with `quote` ends: after the closing quote. */
  const textEnd = (from: number, quote: string): number => {
    for (let j = from + 1; j < php.length; j++) {
      if (php[j] === "\\") j++;
      else if (php[j] === quote) return j + 1;
      else if (quote !== "'" && php[j] === "{" && php[j + 1] === "$") {
        // "{$a["b"]}": the quotes inside belong to the code.
        let depth = 0;
        for (; j < php.length; j++) {
          const c = php[j] ?? "";
          if (c === "'" || c === '"') j = textEnd(j, c) - 1;
          else if (c === "{") depth++;
          else if (c === "}" && --depth === 0) break;
          if (j < 0) return 0;
        }
      }
    }
    return 0;
  };
  while (i < php.length) {
    // HTML, up to the next piece of PHP.
    const start = /<\?(?:php(?=\s|$)|=)/gi;
    start.lastIndex = i;
    const tag = start.exec(php);
    blank(tag ? tag.index + tag[0].length : php.length);
    while (i < php.length) {
      const c = php[i] ?? "";
      const two = php.slice(i, i + 2);
      if (two === "?>") {
        // It ends the statement.
        out.push(";", " ");
        i += 2;
        break;
      }
      if (two === "//" || (c === "#" && php[i + 1] !== "[")) {
        const end = /\n|\?>/g;
        end.lastIndex = i;
        blank(end.exec(php)?.index ?? php.length);
      } else if (two === "/*") {
        const end = php.indexOf("*/", i + 2);
        if (end < 0) return { code: out.join(""), open: { at: i, what: "a comment" } };
        blank(end + 2);
      } else if (c === "'" || c === '"' || c === "`") {
        const end = textEnd(i, c);
        if (!end) return { code: out.join(""), open: { at: i, what: "a text" } };
        keep(1);
        blank(end - 1);
        keep(1);
      } else if (two === "<<") {
        const doc = /<<<[ \t]*(["']?)([A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)\1\r?\n/y;
        doc.lastIndex = i;
        const m = doc.exec(php);
        if (!m) keep(2);
        else {
          const last = new RegExp(`^[ \\t]*${m[2] ?? ""}(?![\\w\\u0080-\\uffff])`, "gm");
          last.lastIndex = i + m[0].length;
          const close = last.exec(php);
          if (!close) return { code: out.join(""), open: { at: i, what: "a text (<<<)" } };
          out.push("'", "'");
          i += 2;
          blank(close.index + close[0].length);
        }
      } else keep(1);
    }
  }
  return { code: out.join("") };
}

/**
 * The same code without long stretches of blanks. A blanked text can be thousands of spaces, and
 * looking for names in those takes minutes. The blanks within a line go first: looking for a line
 * end from each of thousands of them is slow too.
 */
export const tight = (code: string) => code.replace(/[^\S\n]+/g, " ").replace(/\s*\n\s*/g, "\n");

const PAIRS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
/** Words that may follow a value; any other word there means that something is missing. */
const AFTER_VALUE = /^(?:as|and|or|xor|instanceof|insteadof|use|extends|implements)$/i;
/** What has a bracket and then a statement of its own: `if (…) return;`. */
const CONTROL =
  /(?<![\w$>:])(?:if|elseif|for|foreach|while|switch|declare|catch|match|function\s*&?\s*\w*|fn)\s*$/i;

/** Whether a value that ends before `at` runs into the next one: a “;” is missing. */
function runsOn(code: string, at: number): boolean {
  const next = /\s*(?:(\$)|([A-Za-z_]\w*))/y;
  next.lastIndex = at;
  const m = next.exec(code);
  return m !== null && (m[1] !== undefined || !AFTER_VALUE.test(m[2] ?? ""));
}

/** The first thing PHP would stop at, or null. */
export function syntaxProblem(php: string): { line: number; what: string } | null {
  const { code, open } = bare(php);
  const found: { at: number; what: string }[] = open
    ? [{ at: open.at, what: `${open.what} starts here and never ends` }]
    : [];
  const stack: { at: number; c: string }[] = [];
  const matches = new Set<number>();
  for (let i = 0; i < code.length; i++) {
    const c = code[i] ?? "";
    if ("([{".includes(c)) stack.push({ at: i, c });
    else if (c in PAIRS) {
      const last = stack.pop();
      if (last && last.c === PAIRS[c]) {
        const before = code.slice(Math.max(0, last.at - 80), last.at);
        const ends =
          c === ")"
            ? !CONTROL.test(before) && !/^\s*\w+\s*$/.test(code.slice(last.at + 1, i))
            : c === "]" && !before.endsWith("#");
        if (ends && runsOn(code, i + 1)) {
          found.push({ at: i, what: `a “;” or an operator is missing after “${c}”` });
          break;
        }
        // The last statement of a block needs its “;” too (an array's or match's end doesn't).
        const block = /(?:\b(?:else|try|do|finally)|\))\s*$/.test(before) && !matches.has(last.at);
        const end = c === "}" && block ? code.slice(last.at, i).trimEnd() : "";
        if (end && !/[;{}:]$/.test(end)) {
          found.push({ at: last.at + end.length - 1, what: "a “;” is missing at the end" });
          break;
        }
        // The “{” of `match (…) {`.
        if (c === ")" && /(?<![\w$>:])match\s*$/i.test(before)) {
          const next = code.slice(i + 1).search(/\S/);
          if (next >= 0) matches.add(i + 1 + next);
        }
        continue;
      }
      found.push({
        at: i,
        what: last
          ? `“${c}” doesn't fit “${last.c}” from line ${lineOf(code, last.at)}`
          : `“${c}” closes nothing`,
      });
      break;
    }
  }
  const left = stack.at(-1);
  if (found.length === 0 && left) found.push({ at: left.at, what: `“${left.c}” is never closed` });
  const rules: [RegExp, (m: RegExpExecArray) => string][] = [
    [/=>?(?=\s*[);,\]])/, (m) => `something is missing after “${m[0]}”`],
    [
      /(?<![\w$>:\\-])use\s+(?!(?:function|const)\b)[\w\\]+(?=\s+(?!as\b|insteadof\b)[A-Za-z_$])/,
      () => "a “;” is missing after this “use”",
    ],
    [/(?:->|::)(?=\s*[);,\]])/, (m) => `a name is missing after “${m[0]}”`],
  ];
  for (const [rule, what] of rules) {
    const m = rule.exec(code);
    if (m) found.push({ at: m.index, what: what(m) });
  }
  for (const m of code.matchAll(/\$\w+(?:->\w+)*|'\s*'|"\s*"/g)) {
    // `Foo::$bar`, `$$name` and `static $x` end like any other.
    if (!runsOn(code, m.index + m[0].length)) continue;
    found.push({ at: m.index, what: `a “;” or an operator is missing after “${brief(php, m)}”` });
    break;
  }
  const first = found.sort((a, b) => a.at - b.at)[0];
  return first ? { line: lineOf(php, first.at), what: first.what } : null;
}

/** The variable or text as it is written, not too long. */
const brief = (php: string, m: RegExpExecArray) => {
  const t = php.slice(m.index, m.index + m[0].length);
  return t.length > 30 ? `${t.slice(0, 29)}…` : t;
};
const lineOf = (text: string, at: number) => text.slice(0, at).split("\n").length;

const NOT_CLASSES = new Set(
  (
    "self static parent int float string bool array callable iterable object mixed void null never " +
    "true false class function fn new clone return"
  ).split(" "),
);
const DECLARES = /(?<![\w$>:\\-])(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/g;

/** Up to the bracket that closes the one at `from`. */
function inBrackets(code: string, from: number): string {
  let depth = 0;
  for (let i = from; i < code.length; i++) {
    if ("([{".includes(code[i] ?? "")) depth++;
    else if (")]}".includes(code[i] ?? "") && --depth === 0) return code.slice(from + 1, i);
  }
  return code.slice(from + 1);
}

/** The class names a file with a namespace uses as they are, without a “\”. */
function usedNames(code: string): Set<string> {
  const names = new Set<string>();
  const add = (list: string) => {
    for (const n of list.split(/[\s|&,?()]+/)) {
      if (/^[A-Za-z_]\w*$/.test(n) && !NOT_CLASSES.has(n.toLowerCase())) names.add(n);
    }
  };
  const NAME = String.raw`(?<![\w$\\>:-])([A-Za-z_]\w*)(?![\w\\])`;
  for (const m of code.matchAll(new RegExp(String.raw`\b(?:new|instanceof)\s+${NAME}`, "g"))) {
    add(m[1] ?? "");
  }
  for (const m of code.matchAll(new RegExp(String.raw`${NAME}\s*::`, "g"))) add(m[1] ?? "");
  for (const m of code.matchAll(
    /\b(?:extends|implements)\s+([\w\\,\s]+?)(?=\s*(?:\bimplements\b|\{))/g,
  )) {
    add(m[1] ?? "");
  }
  for (const m of code.matchAll(/\bcatch\s*\(([^)$]*)/g)) add(m[1] ?? "");
  for (const m of code.matchAll(/#\[\s*([A-Za-z_]\w*)(?![\w\\])/g)) add(m[1] ?? "");
  // Parameters and what a function returns.
  for (const m of code.matchAll(/\b(?:function|fn)\b\s*&?\s*\w*\s*(\()/g)) {
    const from = m.index + m[0].length - 1;
    const inside = inBrackets(code, from);
    for (const p of inside.matchAll(/([\w\\|&?()\s]+?)\s*&?\s*(?:\.\.\.)?\s*\$\w+/g)) {
      add((p[1] ?? "").replace(/\b(?:public|protected|private|readonly|final)\b/g, " "));
    }
    const after = code.slice(from + inside.length + 2);
    const returns = after.match(/^\s*(?:use\s*\([^)]*\)\s*)?:\s*([\w\\|&?()\s]+?)\s*(?:\{|;|=>)/);
    add(returns?.[1] ?? "");
  }
  for (const m of code.matchAll(
    /\b(?:public|protected|private|readonly|var)\s+((?:(?:static|readonly|public|protected|private)\s+)*)([\w\\|&?()]+)\s+\$\w+/g,
  )) {
    add(m[2] ?? "");
  }
  return names;
}

/** What a file imports with `use`, and the traits its classes use. */
function imports(code: string): { names: Set<string>; traits: string[] } {
  const names = new Set<string>();
  const traits: string[] = [];
  let depth = 0;
  let base = 0;
  const ns = code.match(/\bnamespace\s+[\w\\]+\s*\{/);
  if (ns) base = 1;
  for (const m of code.matchAll(/[{}]|(?<![\w$>:\\-])use\s+([^;({]*)(\{[^}]*\})?/g)) {
    if (m[0] === "{") depth++;
    else if (m[0] === "}") depth--;
    else {
      const list = (m[1] ?? "").trim();
      // A trait's own block: `use A, B { … }`.
      if (depth > base) traits.push(...list.split(/[\s,]+/));
      else {
        const parts = m[2] ? m[2].slice(1, -1).split(",") : list.split(",");
        for (const p of parts) {
          const name = p.trim().match(/(?:\bas\s+)?(\w+)$/)?.[1];
          if (name) names.add(name.toLowerCase());
        }
      }
    }
  }
  return { names, traits: traits.filter((t) => /^\w+$/.test(t)) };
}

/** Names a file uses that PHP can't find: not imported, and not in its own namespace. */
function strangers(files: { path: string; code: string }[]): Map<string, string[]> {
  const spaceOf = (code: string) =>
    code.match(/(?<![\w$>:\\-])namespace\s+([\w\\]+)\s*[;{]/)?.[1] ?? "";
  const own = new Map<string, Set<string>>();
  for (const f of files) {
    const space = spaceOf(f.code).toLowerCase();
    const set = own.get(space) ?? new Set<string>();
    for (const m of f.code.matchAll(DECLARES)) set.add((m[1] ?? "").toLowerCase());
    own.set(space, set);
  }
  const out = new Map<string, string[]>();
  for (const f of files) {
    const space = spaceOf(f.code).toLowerCase();
    // More than one namespace in a file is rare, and not worth a mistake.
    if (!space || (f.code.match(/(?<![\w$>:\\-])namespace\s+[\w\\]+\s*[;{]/g) ?? []).length > 1)
      continue;
    const { names, traits } = imports(f.code);
    const missing = [...usedNames(f.code), ...traits].filter(
      (n) => !names.has(n.toLowerCase()) && !own.get(space)?.has(n.toLowerCase()),
    );
    if (missing.length > 0) out.set(f.path, [...new Set(missing)]);
  }
  return out;
}

/** What a file has in front of “<?php”, when that stops PHP: a namespace has to come first. */
function inFront(php: string): string | null {
  const at = php.search(/<\?php\b/i);
  if (at <= 0) return null;
  const { code } = bare(php);
  if (!/^\s*(?:namespace\s+[\w\\]+\s*[;{]|declare\s*\(\s*strict_types)/m.test(code)) return null;
  const text = php
    .slice(0, at)
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/\s+/g, " ");
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

/** `$this->name()` in a class that has no parent, and no such function either. */
function lostCalls(files: { path: string; code: string }[]): string[] {
  const body = (code: string, at: number) => inBrackets(code, code.indexOf("{", at));
  const functions = (code: string) =>
    [...code.matchAll(/\bfunction\s*&?\s*(\w+)\s*\(/g)].map((m) => (m[1] ?? "").toLowerCase());
  const traits = new Map<string, string>();
  for (const { code } of files) {
    for (const m of code.matchAll(/(?<![\w$>:\\-])trait\s+(\w+)/g)) {
      traits.set((m[1] ?? "").toLowerCase(), body(code, m.index));
    }
  }
  const problems: string[] = [];
  for (const { path, code } of files) {
    for (const m of code.matchAll(
      /(?<![\w$>:\\-])((?:(?:abstract|final|readonly)\s+)*)class\s+(\w+)([^{;()]*)\{/g,
    )) {
      // What a parent or a class below it has isn't known.
      if (/abstract/.test(m[1] ?? "") || /\bextends\b/.test(m[3] ?? "")) continue;
      let own = body(code, m.index);
      const uses = (t: string) =>
        [...t.matchAll(/(?<=^\s*|[{};]\s*)use\s+([\w\\,\s]+)[;{]/g)].flatMap((u) =>
          (u[1] ?? "").split(",").map((n) => n.trim().split("\\").at(-1)?.toLowerCase() ?? ""),
        );
      const names = uses(own);
      if (names.some((n) => !traits.has(n) || uses(traits.get(n) ?? "").length > 0)) continue;
      if (/\bnew\b[^;(]*\bclass\b/.test(own)) continue;
      const calls = [...own.matchAll(/\$this\s*->\s*(\w+)\s*\(/g)].map((c) => c[1] ?? "");
      own += names.map((n) => traits.get(n) ?? "").join("\n");
      const has = new Set(functions(own));
      if (has.has("__call")) continue;
      const lost = [...new Set(calls)].filter((c) => !has.has(c.toLowerCase()));
      if (lost.length === 0) continue;
      problems.push(
        `${path} calls ${lost.map((c) => `$this->${c}()`).join(", ")}, which the class ${m[2] ?? ""} doesn't have.${
          lost.includes("t")
            ? " In Drupal it comes with use StringTranslationTrait; in the class."
            : ""
        }`,
      );
    }
  }
  return problems;
}

/** What is wrong in the plugin's own PHP files. */
export function phpProblems(files: Pick<PluginFile, "path" | "content">[]): string[] {
  const own = files.flatMap((f) =>
    f.content !== null && PHP_FILE.test(f.path) && !OTHERS.test(f.path)
      ? [{ path: f.path, content: f.content }]
      : [],
  );
  const problems: string[] = [];
  const sound: { path: string; code: string }[] = [];
  for (const f of own) {
    const front = inFront(f.content);
    if (front !== null) {
      problems.push(
        `${f.path}: PHP stops here: ${front ? `“${front}” stands` : "there is an empty line"} before “<?php”.`,
      );
    }
    const p = syntaxProblem(f.content);
    if (p) problems.push(`${f.path}, line ${p.line}: PHP stops here: ${p.what}.`);
    sound.push({ path: f.path, code: tight(bare(f.content).code) });
  }
  for (const [path, names] of strangers(sound)) {
    problems.push(
      `${path} uses ${names.join(", ")} without importing ${names.length === 1 ? "it" : "them"}: a “use …;” line is missing.`,
    );
  }
  return [...problems, ...lostCalls(sound)];
}
