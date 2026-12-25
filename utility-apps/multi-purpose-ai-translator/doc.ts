/**
 * A file cut into passages: what is translated (`units`) and everything around it, which is
 * kept character for character (`pieces`). Putting the pieces together again gives the file.
 */
import { foreignCharacters } from "./scripts";

export type Kind =
  | "text"
  | "markdown"
  | "html"
  | "ini"
  | "po"
  | "json"
  | "xml"
  | "csv"
  /** A picture or PDF: translated in one go, as Markdown. */
  | "scan";

/** How a translation is written back into its place. */
type Form = "plain" | "html" | "attr" | "ini" | "po" | "json" | "xml" | "cdata" | "csv";

export interface Unit {
  /** What the model gets. In HTML, inline tags are numbers: `<1>…</1>`, `<2/>`. */
  source: string;
  /** What stands in the file now; it stays while there is no translation. */
  raw: string;
  form: Form;
  /** Where it is used (a key), as a hint for the model. */
  hint?: string;
  /** The real tags behind the numbers: number → opening (or only) tag and closing tag. */
  tags?: Array<[string, string | null]>;
  target: string | null;
  /** What to look at in the translation, or why there is none. */
  problem?: string;
}

export interface Doc {
  name: string;
  kind: Kind;
  /** Text to keep, or the number of a unit. */
  pieces: Array<string | number>;
  units: Unit[];
}

export const KINDS: Record<Kind, { label: string; ext: string; type: string }> = {
  text: { label: "Plain text", ext: "txt", type: "text/plain" },
  markdown: { label: "Markdown", ext: "md", type: "text/markdown" },
  html: { label: "HTML", ext: "html", type: "text/html" },
  ini: { label: "Joomla language file (.ini)", ext: "ini", type: "text/plain" },
  po: { label: "WordPress language file (.po)", ext: "po", type: "text/x-gettext-translation" },
  json: { label: "JSON", ext: "json", type: "application/json" },
  xml: { label: "XML", ext: "xml", type: "application/xml" },
  csv: { label: "CSV", ext: "csv", type: "text/csv" },
  scan: { label: "Picture or PDF", ext: "md", type: "text/markdown" },
};

/** Longest passage; a longer one is cut at a line or a sentence. */
export const MAX_UNIT = 2400;

/** Whether there is anything to translate: words, and not only an address or a colour. */
export function wordy(s: string): boolean {
  const t = s.replace(/&[a-z#0-9]+;/gi, " ").trim();
  if (!/\p{L}{2}|\p{Lo}/u.test(t)) return false;
  if (/^(?:https?:\/\/|www\.|mailto:|\/|\.\/|#)\S*$/i.test(t)) return false;
  if (/^\S+@\S+\.\S+$/.test(t)) return false;
  if (/^[\w./-]+\.(?:png|jpe?g|gif|svg|webp|css|js|php|html?|json|xml|pdf|ini)$/i.test(t))
    return false;
  return t.replace(GUARD, " ").match(/\p{L}{2}|\p{Lo}/u) !== null;
}

/** Things that must come through unchanged: `%s`, `{name}`, `${x}`, shortcodes, addresses. */
export const GUARD =
  /%(?:\d+\$)?[-+0#']*\d*(?:\.\d+)?[sdiufFeExXc]\b|%\(\w+\)[sd]|\$\{[^{}]+\}|\{\{[^{}]+\}\}|\{[\w.:-]+\}|\[\/[\w-]+\]|\[[\w-]+\s[^\]]*=[^\]]*\]|https?:\/\/[^\s<>"')\]]+|`[^`\n]+`/g;

export const guards = (s: string): string[] =>
  (s.match(GUARD) ?? []).map((g) => g.replace(/[.,;:!?]+$/, "")).sort();

class Builder {
  pieces: Array<string | number> = [];
  units: Unit[] = [];
  keep(s: string) {
    if (!s) return;
    const last = this.pieces.length - 1;
    if (typeof this.pieces[last] === "string") this.pieces[last] += s;
    else this.pieces.push(s);
  }
  unit(u: Omit<Unit, "target">): number {
    this.units.push({ ...u, target: null });
    this.pieces.push(this.units.length - 1);
    return this.units.length - 1;
  }
}

// ---------------------------------------------------------------- prose

/** Cuts a long passage at line ends, then sentences; the pieces together are the passage. */
export function cutLong(s: string, max = MAX_UNIT): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    let at = head.lastIndexOf("\n") + 1;
    if (at < max / 3) {
      const ends = [...head.matchAll(/[.!?…。！？]["”’»)]*(?:\s+|(?<=[。！？]))/g)];
      const last = ends[ends.length - 1];
      at = last ? last.index + last[0].length : 0;
    }
    if (at < max / 3) at = head.lastIndexOf(" ") + 1;
    if (at <= 0) at = max;
    out.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  if (rest) out.push(rest);
  return out;
}

function prose(b: Builder, text: string) {
  for (const part of cutLong(text)) {
    const [, before = "", body = "", after = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(part) ?? [];
    b.keep(before);
    if (wordy(body)) b.unit({ source: body, raw: body, form: "plain" });
    else b.keep(body);
    b.keep(after);
  }
}

/** Paragraph by paragraph; in Markdown code blocks and front matter are left alone. */
function splitProse(b: Builder, text: string, markdown: boolean) {
  let rest = text;
  if (markdown) {
    const front = /^---\n[\s\S]*?\n---\n/.exec(rest)?.[0];
    if (front) {
      b.keep(front);
      rest = rest.slice(front.length);
    }
  }
  const code = /^([ \t]*)(```+|~~~+)[^\n]*\n[\s\S]*?(?:^[ \t]*\2[ \t]*$|$(?![\s\S]))/gm;
  const chunks: Array<[string, boolean]> = [];
  let at = 0;
  if (markdown) {
    for (const m of rest.matchAll(code)) {
      chunks.push([rest.slice(at, m.index), true], [m[0], false]);
      at = m.index + m[0].length;
    }
  }
  chunks.push([rest.slice(at), true]);
  for (const [chunk, translate] of chunks) {
    if (!translate) b.keep(chunk);
    else {
      for (const p of chunk.split(/(\n[ \t]*\n\s*)/)) {
        if (p.trim()) prose(b, p);
        else b.keep(p);
      }
    }
  }
}

// ---------------------------------------------------------------- HTML

const TOKENS =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?(?:\?>|$)|<(script|style|pre|textarea|template|svg|code|kbd|samp|math)\b(?:"[^"]*"|'[^']*'|[^>"'])*>[\s\S]*?<\/\1\s*>|<[/!]?[a-zA-Z](?:"[^"]*"|'[^']*'|[^>"'])*>|[^<]+|</gi;
const INLINE = new Set(
  "a abbr b bdi bdo big br cite code data del dfn em font i img ins kbd mark math q rp rt ruby s samp small span strike strong sub sup svg time tt u var wbr".split(
    " ",
  ),
);
const VOID = new Set("br img wbr code kbd samp svg math".split(" "));
const ATTRS = /\s(alt|title|placeholder|aria-label|content|value)(\s*=\s*)("([^"]*)"|'([^']*)')/gi;

const tagName = (t: string) => /^<\/?\s*([a-zA-Z][\w:-]*)/.exec(t)?.[1]?.toLowerCase() ?? "";

/** Whether an attribute holds words people read. */
function readable(tag: string, name: string, whole: string): boolean {
  if (name === "content") {
    return (
      tag === "meta" &&
      /(?:name|property)\s*=\s*["'](?:description|keywords|og:title|og:description|og:site_name|twitter:title|twitter:description)["']/i.test(
        whole,
      )
    );
  }
  if (name === "value") {
    return tag === "input" && /type\s*=\s*["']?(?:submit|button|reset)/i.test(whole);
  }
  return true;
}

/** What an attribute's words are to the reader of the page. */
function placeOf(name: string, whole: string): string {
  if (name === "content") {
    const what = /(?:name|property)\s*=\s*["']([^"']+)["']/i.exec(whole)?.[1]?.toLowerCase() ?? "";
    if (what === "keywords") return "Keywords";
    if (what === "og:site_name") return "Name of the site";
    const field = what.endsWith("title") ? "Title" : "Description";
    return what.includes(":") ? `${field} when the page is shared` : field;
  }
  return (
    {
      alt: "Description of a picture",
      title: "Text shown when pointing at it",
      placeholder: "Example text in a field",
      "aria-label": "Name for screen readers",
      value: "Text on a button",
    }[name] ?? name
  );
}

function splitHtml(b: Builder, html: string) {
  let run: string[] = [];

  /** A tag, with its readable attributes as passages of their own. */
  const keepTag = (t: string) => {
    let at = 0;
    if (!t.startsWith("<!") && !t.startsWith("<?")) {
      const open = /^<[^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/.exec(t)?.[0] ?? t;
      for (const m of open.matchAll(ATTRS)) {
        const value = m[4] ?? m[5] ?? "";
        const name = (m[1] ?? "").toLowerCase();
        if (!wordy(value) || !readable(tagName(t), name, open)) continue;
        const from = m.index + 1 + name.length + (m[2] ?? "").length + 1;
        b.keep(t.slice(at, from));
        b.unit({ source: value, raw: value, form: "attr", hint: placeOf(name, open) });
        at = from + value.length;
      }
    }
    b.keep(t.slice(at));
  };

  const flush = () => {
    if (run.length === 0) return;
    const tokens = run;
    run = [];
    const isTag = (t: string) => t.length > 1 && t.startsWith("<");
    if (!wordy(tokens.filter((t) => !isTag(t)).join(" "))) {
      tokens.forEach((t) => (isTag(t) ? keepTag(t) : b.keep(t)));
      return;
    }
    // Spaces and lone tags at the ends stay outside.
    const outside = (t: string) =>
      isTag(t) ? VOID.has(tagName(t)) || t.startsWith("<!") || t.startsWith("<?") : !t.trim();
    let from = 0;
    let to = tokens.length;
    while (from < to && outside(tokens[from] as string)) from++;
    while (to > from && outside(tokens[to - 1] as string)) to--;
    // Pairs of tags get one number; a tag without its partner counts as a lone one.
    const pairs = new Map<number, number>();
    const stack: number[] = [];
    tokens.slice(from, to).forEach((t, at) => {
      const i = from + at;
      if (!isTag(t) || VOID.has(tagName(t)) || t.startsWith("<!") || t.startsWith("<?")) return;
      if (!t.startsWith("</")) stack.push(i);
      else {
        for (let k = stack.length - 1; k >= 0; k--) {
          if (tagName(tokens[stack[k] as number] as string) !== tagName(t)) continue;
          pairs.set(stack[k] as number, i);
          pairs.set(i, stack[k] as number);
          stack.length = k;
          break;
        }
      }
    });
    // A pair around the whole passage stays outside too.
    while (to - from > 2 && pairs.get(from) === to - 1) {
      from++;
      to--;
    }
    tokens.slice(0, from).forEach((t) => (isTag(t) ? keepTag(t) : b.keep(t)));
    const inner = tokens.slice(from, to);
    const partner = new Map([...pairs].map(([x, y]) => [x - from, y - from]));
    const tags: Array<[string, string | null]> = [];
    const number = new Map<number, number>();
    let source = "";
    inner.forEach((t, i) => {
      if (!isTag(t)) {
        source += t;
        return;
      }
      const other = partner.get(i);
      if (other !== undefined && other < i) {
        source += `</${number.get(other)}>`;
        return;
      }
      tags.push([t, other === undefined ? null : (inner[other] as string)]);
      number.set(i, tags.length);
      source += other === undefined ? `<${tags.length}/>` : `<${tags.length}>`;
    });
    const [, before = "", body = "", after = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(source) ?? [];
    b.keep(before);
    b.unit({
      // Line breaks in the code mean nothing on the page.
      source: body.replace(/\s*\n\s*/g, " "),
      raw: inner.join("").trim(),
      form: "html",
      ...(tags.length ? { tags } : {}),
    });
    b.keep(after);
    tokens.slice(to).forEach((t) => (isTag(t) ? keepTag(t) : b.keep(t)));
  };

  for (const m of html.matchAll(TOKENS)) {
    const t = m[0];
    const tag = t.length > 1 && t.startsWith("<");
    if (!tag || INLINE.has(tagName(t))) run.push(t);
    else {
      flush();
      keepTag(t);
    }
  }
  flush();
}

// ---------------------------------------------------------------- language files

function splitIni(b: Builder, text: string) {
  for (const line of text.split(/(?<=\n)/)) {
    const m = /^(\s*([^\s;#[=][^=]*?)\s*=\s*)("?)(.*?)(\3[ \t]*\r?\n?)$/s.exec(line);
    if (!m || (m[4] as string).startsWith('"')) {
      b.keep(line);
      continue;
    }
    const [, head = "", key = "", quote = "", value = "", tail = ""] = m;
    const text = value.replace(/"_QQ_"|\\"/g, '"');
    b.keep(head + quote);
    if (wordy(text)) b.unit({ source: text, raw: value, form: "ini", hint: key });
    else b.keep(value);
    b.keep(tail);
  }
}

const unquote = (s: string) =>
  s.replace(/\\(.)/g, (_, c: string) => ({ n: "\n", t: "\t", r: "\r" })[c] ?? c);
const quotePo = (s: string) =>
  `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\t/g, "\\t").replace(/\r/g, "\\r").replace(/\n/g, "\\n")}"`;

/** `onlyMissing`: entries that have a translation already keep it. */
function splitPo(b: Builder, text: string, onlyMissing: boolean, code: string) {
  const lines = text.split(/(?<=\n)/);
  const field = /^(msgctxt|msgid|msgid_plural|msgstr(?:\[\d+\])?)[ \t]+"(.*)"\s*$/s;
  const more = /^\s*"(.*)"\s*$/s;
  let ctx = "";
  let id = "";
  let plural = "";
  /** The passages of this entry: singular and plural. */
  let made: [number | null, number | null] = [null, null];
  for (let i = 0; i < lines.length;) {
    const first = lines[i] as string;
    const m = field.exec(first);
    if (!m) {
      b.keep(first);
      i++;
      continue;
    }
    let end = i + 1;
    let value = m[2] ?? "";
    for (let n = more.exec(lines[end] ?? ""); n; n = more.exec(lines[end] ?? "")) {
      value += n[1] ?? "";
      end++;
    }
    const whole = lines.slice(i, end).join("");
    i = end;
    const name = m[1] as string;
    value = unquote(value);
    if (name === "msgctxt") ctx = value;
    else if (name === "msgid") {
      id = value;
      plural = "";
      made = [null, null];
    } else if (name === "msgid_plural") plural = value;
    if (!name.startsWith("msgstr")) {
      b.keep(whole);
      continue;
    }
    if (id === "" && plural === "") {
      // The header: it names the language.
      b.keep(code ? whole.replace(/("Language:[ ]*)[^\\"]*/, `$1${code}`) : whole);
      ctx = "";
      continue;
    }
    const isPlural = plural !== "" && !/\[0\]/.test(name);
    const source = isPlural ? plural : id;
    if ((onlyMissing && value !== "") || !wordy(source)) {
      b.keep(whole);
    } else {
      const old = /^msgstr(?:\[\d+\])?[ \t]+/.exec(whole)?.[0] ?? `${name} `;
      const tail = /\r?\n?$/.exec(whole)?.[0] ?? "";
      b.keep(old);
      const known = made[isPlural ? 1 : 0];
      if (known !== null) b.pieces.push(known);
      else {
        made[isPlural ? 1 : 0] = b.unit({
          source,
          raw: whole.slice(old.length, whole.length - tail.length),
          form: "po",
          ...(ctx ? { hint: ctx } : {}),
        });
      }
      b.keep(tail);
    }
    ctx = "";
  }
}

function splitJson(b: Builder, text: string) {
  let at = 0;
  let key = "";
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
    let value: string;
    try {
      value = JSON.parse(m[0]) as string;
    } catch {
      continue;
    }
    if (/^\s*:/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 40))) {
      key = value;
      continue;
    }
    if (!wordy(value)) continue;
    b.keep(text.slice(at, m.index));
    b.unit({ source: value, raw: m[0], form: "json", ...(key ? { hint: key } : {}) });
    at = m.index + m[0].length;
  }
  b.keep(text.slice(at));
}

function splitXml(b: Builder, text: string) {
  let hint = "";
  const parts =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(?:"[^"]*"|'[^']*'|[^>"'])*>|[^<]+/g;
  for (const m of text.matchAll(parts)) {
    const t = m[0];
    const cdata = m[1];
    if (cdata !== undefined) {
      if (!wordy(cdata)) b.keep(t);
      else {
        b.keep("<![CDATA[");
        b.unit({ source: cdata, raw: cdata, form: "cdata", ...(hint ? { hint } : {}) });
        b.keep("]]>");
      }
    } else if (t.startsWith("<")) {
      if (!t.startsWith("</")) hint = /\s(?:name|key|id)\s*=\s*["']([^"']+)/.exec(t)?.[1] ?? "";
      b.keep(t);
    } else {
      const [, before = "", body = "", after = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(t) ?? [];
      b.keep(before);
      if (wordy(body)) b.unit({ source: body, raw: body, form: "xml", ...(hint ? { hint } : {}) });
      else b.keep(body);
      b.keep(after);
    }
  }
}

function splitCsv(b: Builder, text: string) {
  const line = text.split("\n")[0] ?? "";
  const count = (c: string) => line.split(c).length;
  const sep = [";", "\t", ","].sort((x, y) => count(y) - count(x))[0] as string;
  const cells = new RegExp(`"(?:[^"]|"")*"|[^${sep === "\t" ? "\\t" : sep}\\r\\n"]+`, "g");
  let at = 0;
  for (const m of text.matchAll(cells)) {
    const quoted = m[0].startsWith('"');
    const value = quoted ? m[0].slice(1, -1).replace(/""/g, '"') : m[0];
    if (!wordy(value)) continue;
    b.keep(text.slice(at, m.index));
    b.unit({ source: value, raw: m[0], form: "csv", hint: sep });
    at = m.index + m[0].length;
  }
  b.keep(text.slice(at));
}

// ---------------------------------------------------------------- together

export interface SplitOptions {
  /** In a .po file: keep the translations it has. */
  onlyMissing?: boolean;
  /** The target language's code (`da`), for `<html lang>` and .po headers. */
  code?: string;
}

export function split(name: string, kind: Kind, text: string, o: SplitOptions = {}): Doc {
  const b = new Builder();
  const code = o.code ?? "";
  if (kind === "html") {
    splitHtml(b, code ? text.replace(/(<html\b[^>]*\slang\s*=\s*["'])[^"']*/i, `$1${code}`) : text);
  } else if (kind === "ini") splitIni(b, text);
  else if (kind === "po") splitPo(b, text, o.onlyMissing !== false, code);
  else if (kind === "json") splitJson(b, text);
  else if (kind === "xml") splitXml(b, text);
  else if (kind === "csv") splitCsv(b, text);
  else splitProse(b, text, kind === "markdown");
  return { name, kind, pieces: b.pieces, units: b.units };
}

/** A document that is one passage (a picture, a summary). */
export function whole(name: string, kind: Kind, source: string): Doc {
  return {
    name,
    kind,
    pieces: [0],
    units: [{ source, raw: "", form: "plain", target: null }],
  };
}

const NUMBERED = /<(\/?)(\d+)\s*(\/?)>/g;

/** The numbers of the tags that aren't in the translation as they should be. */
export function lostTags(u: Unit, target: string): number[] {
  return (u.tags ?? []).flatMap(([, close], i) => {
    const n = i + 1;
    const seen = [...target.matchAll(NUMBERED)].filter((m) => Number(m[2]) === n);
    const fine =
      close === null
        ? seen.length === 1
        : seen.length === 2 && seen[0]?.[1] === "" && seen[1]?.[1] === "/";
    return fine ? [] : [n];
  });
}

const escapeText = (s: string) =>
  s.replace(/&(?!(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);)/gi, "&amp;").replace(/</g, "&lt;");

/** A translation as it stands in the file. */
export function write(u: Unit): string {
  const t = u.target;
  if (t === null) return u.raw;
  switch (u.form) {
    case "html": {
      const lost = new Set(lostTags(u, t));
      let out = "";
      let at = 0;
      for (const m of t.matchAll(NUMBERED)) {
        const n = Number(m[2]);
        const tag = u.tags?.[n - 1];
        out += escapeText(t.slice(at, m.index));
        // Half a pair would break the page: then the text goes without that tag.
        if (tag && !lost.has(n)) out += m[1] ? (tag[1] ?? "") : tag[0];
        at = m.index + m[0].length;
      }
      return out + escapeText(t.slice(at));
    }
    case "attr":
      return escapeText(t).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    case "ini":
      return t.replace(/\r?\n/g, " ").replace(/"/g, '\\"');
    case "po":
      return /\n(?=[\s\S])/.test(t)
        ? `""\n${t
            .split(/(?<=\n)/)
            .map(quotePo)
            .join("\n")}`
        : quotePo(t);
    case "json":
      return JSON.stringify(t);
    case "xml":
      return escapeText(t).replace(/>/g, "&gt;");
    case "cdata":
      return t.replace(/\]\]>/g, "]]]]><![CDATA[>");
    case "csv": {
      const sep = u.hint ?? ",";
      return u.raw.startsWith('"') || t.includes(sep) || /["\n\r]/.test(t)
        ? `"${t.replace(/"/g, '""')}"`
        : t;
    }
    default:
      return t;
  }
}

/** The file with the translations in place. */
export function build(d: Doc): string {
  return d.pieces.map((p) => (typeof p === "string" ? p : write(d.units[p] as Unit))).join("");
}

/**
 * What to look at in a translation: something is missing that must be there, or there are
 * characters that neither the source, the language (`into`) nor the user's own words (`also`)
 * have.
 */
export function check(
  u: Unit,
  target: string,
  keepWords: string[] = [],
  into = "",
  also: string[] = [],
): string | undefined {
  const wrong = [
    damage(u, target, keepWords),
    foreignCharacters(target, into, [u.source, ...also]),
  ];
  return wrong.filter(Boolean).join(". ") || undefined;
}

function damage(u: Unit, target: string, keepWords: string[]): string | undefined {
  if (lostTags(u, target).length) return "Some formatting or a link was lost";
  const want = guards(u.source);
  const have = guards(target);
  const gone = want.filter((g) => {
    const i = have.indexOf(g);
    if (i < 0) return true;
    have.splice(i, 1);
    return false;
  });
  if (gone.length) return `Missing or changed: ${[...new Set(gone)].join(", ")}`;
  const word = keepWords.find((w) => u.source.includes(w) && !target.includes(w));
  return word ? `“${word}” should stay as it is` : undefined;
}

/**
 * The text with the translator's notes after it. In code they are comments, so the file works
 * as before; JSON and CSV have no comments and stay without.
 */
export function withNotes(text: string, kind: Kind, notes: string): string {
  const md = notes.trim();
  if (!md || kind === "json" || kind === "csv") return text;
  const body = text.trimEnd();
  if (kind === "markdown" || kind === "scan") return `${body}\n\n---\n\n${md}\n`;
  const plain = md.replace(/^#+[ \t]+/gm, "").replace(/\*\*(.+?)\*\*/g, "$1");
  if (kind === "text") return `${body}\n\n---\n\n${plain}\n`;
  if (kind === "html" || kind === "xml") {
    // Two dashes would end the comment too early.
    return `${body}\n\n<!--\n${plain.replace(/--+/g, "–").replace(/-(?=\s*$)/, "–")}\n-->\n`;
  }
  const mark = kind === "ini" ? ";" : "#";
  return `${body}\n\n${plain
    .split("\n")
    .map((l) => `${mark} ${l}`.trimEnd())
    .join("\n")}\n`;
}

/** A passage's text without the numbers that stand for tags: for showing. */
export function readableText(s: string, tags: Unit["tags"] = []): string {
  return (
    s
      // Where the page has a line break or a picture, the words beside it are apart.
      .replace(/\s*<(\d+)\s*\/>\s*/g, (mark, n: string) =>
        ["br", "img"].includes(tagName(tags[Number(n) - 1]?.[0] ?? "")) ? " " : mark,
      )
      .replace(NUMBERED, "")
      .replace(/&nbsp;/g, " ")
      .trim()
  );
}

// ---------------------------------------------------------------- which kind

const BY_EXT: Record<string, Kind> = {
  txt: "text",
  md: "markdown",
  markdown: "markdown",
  html: "html",
  htm: "html",
  ini: "ini",
  po: "po",
  pot: "po",
  json: "json",
  xml: "xml",
  csv: "csv",
};

export const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";

export const kindOfFile = (name: string): Kind | null => BY_EXT[extOf(name)] ?? null;

/** What kind of text was pasted. */
export function kindOfText(text: string): Kind {
  const t = text.trim();
  if (/^<\?xml/i.test(t) && !/<html[\s>]/i.test(t)) return "xml";
  if (/^msgid\s+"/m.test(t) && /^msgstr/m.test(t)) return "po";
  if (/^[[{]/.test(t)) {
    try {
      JSON.parse(t);
      return "json";
    } catch {
      // Something else that starts with a bracket.
    }
  }
  const lines = t.split("\n").filter((l) => l.trim() && !/^\s*[;#[]/.test(l));
  if (
    lines.length &&
    lines.filter((l) => /^\s*[\w.-]+\s*=\s*"/.test(l)).length > lines.length * 0.8
  )
    return "ini";
  if (
    /<(?:p|div|h[1-6]|a|ul|ol|li|table|html|body|span|br|strong|em|b|i|section|img)\b[^>]*>/i.test(
      t,
    )
  )
    return "html";
  if (/^#{1,6}\s|^\s*[-*]\s+\S|\*\*\S|\[[^\]]+\]\([^)]+\)|^```/m.test(t)) return "markdown";
  return "text";
}
