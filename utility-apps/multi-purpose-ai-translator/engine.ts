/** Translating passages with the model, many in one request, each one checked. */
import { check, readableText, type Unit } from "./doc";

export interface Term {
  word: string;
  /** How it is translated; empty: it stays as it is. */
  to: string;
}

export interface Rules {
  target: string;
  /** The style's instruction. */
  style: string;
  /** What the user added for this text. */
  extra: string;
  glossary: Term[];
}

export type Ask = (
  o: { system: string; prompt: string },
  onText: (all: string) => void,
) => Promise<{ text: string; truncated: boolean }>;

const BATCH_CHARS = 3200;
const BATCH_UNITS = 40;
/** How much of the text before a portion goes along with it, so the words stay the same. */
const BEFORE_CHARS = 700;

const has = (text: string, word: string) =>
  text.toLocaleLowerCase().includes(word.toLocaleLowerCase());

/** The words of the glossary that are in a text, as an instruction. */
export function glossaryFor(text: string, glossary: Term[]): string {
  const lines = glossary
    .filter((t) => t.word.trim() && has(text, t.word.trim()))
    .map((t) =>
      t.to.trim()
        ? `- “${t.word.trim()}” is “${t.to.trim()}” (in the form the sentence needs)`
        : `- “${t.word.trim()}” stays as it is`,
    );
  return lines.length ? `These words:\n${lines.join("\n")}` : "";
}

export function systemFor(r: Rules, html: boolean): string {
  return [
    `You are a professional translator. You translate into ${r.target}.`,
    r.style.trim() && `Style: ${r.style.trim()}`,
    `The passages are numbered with lines like @@1@@. Answer with every passage's translation, each under its own line with the same number, in the same order. No comments, no notes, nothing else.
- Translate everything, completely. Leave nothing out and add nothing.
- Keep line breaks, Markdown and capital letters in headings the way the passage has them.
- These stay exactly as they are: placeholders such as %s, %1$d, {name} and \${x}, shortcodes in square brackets, addresses, code, and codes like &nbsp;.
- A passage that is already in ${r.target} is repeated unchanged.`,
    html &&
      "- Marks like <1>…</1> and <2/> stand for formatting and links. Each of them must be in the translation exactly once, around the words with the same meaning.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The numbered passages in an answer. `complete`: the last one is finished too. */
export function parseAnswer(answer: string, count: number, complete: boolean): Map<number, string> {
  const out = new Map<number, string>();
  const marks = [...answer.matchAll(/^[ \t]*@@[ \t]*(\d+)[ \t]*@@[ \t]*/gm)];
  marks.forEach((m, i) => {
    const n = Number(m[1]);
    const next = marks[i + 1];
    if (n < 1 || n > count || out.has(n) || (!next && !complete)) return;
    const text = answer.slice(m.index + m[0].length, next?.index).replace(/^\n+|\s+$/g, "");
    if (text) out.set(n, text);
  });
  // One passage alone may come without its number.
  if (marks.length === 0 && count === 1 && complete && answer.trim()) out.set(1, answer.trim());
  return out;
}

/** Passages with the same text, once. */
interface Job {
  units: number[];
  unit: Unit;
  /** What was wrong the first time. */
  wrong?: string;
}

function batches(jobs: Job[], chars: number): Job[][] {
  const out: Job[][] = [];
  let size = 0;
  for (const j of jobs) {
    const last = out[out.length - 1];
    if (!last || size + j.unit.source.length > chars || last.length >= BATCH_UNITS) {
      out.push([j]);
      size = j.unit.source.length;
    } else {
      last.push(j);
      size += j.unit.source.length;
    }
  }
  return out;
}

/** Keeps what the passage starts and ends with: .po files need the same line breaks. */
function fitted(u: Unit, target: string): string {
  if (u.form !== "po" && u.form !== "json" && u.form !== "cdata") return target;
  const start = /^\s*/.exec(u.source)?.[0] ?? "";
  const end = /\s*$/.exec(u.source)?.[0] ?? "";
  return u.source.trim() ? start + target.trim() + end : target;
}

/**
 * Translates the passages with these numbers. `put` gets each translation as soon as it is
 * there. What is missing or fails its check is asked for once more, in smaller portions; then
 * it is left with its problem.
 */
export async function translate(
  units: Unit[],
  which: number[],
  rules: Rules,
  ask: Ask,
  put: (index: number, target: string | null, problem?: string) => void,
  progress: (done: number, of: number) => void,
): Promise<void> {
  const same = new Map<string, Job>();
  for (const i of which) {
    const unit = units[i];
    if (!unit) continue;
    const key = `${unit.source}\u0000${JSON.stringify(unit.tags ?? "")}`;
    const job = same.get(key);
    if (job) job.units.push(i);
    else same.set(key, { units: [i], unit });
  }
  const keepWords = rules.glossary
    .filter((t) => t.word.trim() && !t.to.trim())
    .map((t) => t.word.trim());
  const own = [rules.extra, ...rules.glossary.map((t) => t.to)];
  const jobs = [...same.values()];
  const system = systemFor(
    rules,
    jobs.some((j) => j.unit.tags),
  );
  /** The translations as they are now: those that were there, and those made here. */
  const targets = units.map((u) => (u.problem ? null : u.target));
  let done = 0;
  progress(0, jobs.length);

  /** The passages just before this one with their translations, or "". */
  const before = (first: number): string => {
    const pairs: string[] = [];
    let room = BEFORE_CHARS;
    for (let i = first - 1; i >= 0 && first - i <= 12; i--) {
      const u = units[i];
      const target = targets[i];
      // A gap would make the end of another place look like the text before.
      if (!u || !target) break;
      const source = readableText(u.source, u.tags);
      const size = source.length + target.length;
      if (size > room && pairs.length > 0) break;
      const end = (s: string) => (s.length > room / 2 ? `…${s.slice(-room / 2)}` : s);
      pairs.unshift(`${end(source)}\n→ ${end(readableText(target, u.tags))}`);
      room -= size;
      if (room <= 0) break;
    }
    return pairs.length
      ? `This comes right before and is translated already. Don't translate it again, but use the same words for the same things:\n\n${pairs.join("\n\n")}`
      : "";
  };

  const round = async (list: Job[], chars: number, final: boolean): Promise<Job[]> => {
    const again: Job[] = [];
    for (const batch of batches(list, chars)) {
      const taken = new Set<number>();
      const take = (n: number, text: string) => {
        const job = batch[n - 1];
        if (!job || taken.has(n)) return;
        taken.add(n);
        const target = fitted(job.unit, text);
        const problem = check(job.unit, target, keepWords, rules.target, own);
        if (problem && !final) {
          job.wrong = problem;
          again.push(job);
        } else {
          done++;
          progress(done, jobs.length);
        }
        job.units.forEach((i) => {
          targets[i] = problem ? null : target;
          put(i, target, problem);
        });
      };
      const text = batch.map((j) => j.unit.source).join("\n");
      const hints = batch.flatMap((j, i) =>
        j.unit.hint && j.unit.form !== "csv" ? [`${i + 1}: ${j.unit.hint}`] : [],
      );
      const wrong = batch.flatMap((j, i) => (j.wrong ? [`${i + 1}: ${j.wrong}`] : []));
      const prompt = [
        rules.extra.trim() && `For this text: ${rules.extra.trim()}`,
        before(batch[0]?.units[0] ?? 0),
        glossaryFor(text, rules.glossary),
        hints.length && `Where they are used:\n${hints.join("\n")}`,
        wrong.length && `Last time something was wrong. Get it right now:\n${wrong.join("\n")}`,
        `Translate into ${rules.target}:\n\n${batch
          .map((j, i) => `@@${i + 1}@@\n${j.unit.source.trim()}`)
          .join("\n\n")}`,
      ]
        .filter(Boolean)
        .join("\n\n");
      const r = await ask({ system, prompt }, (all) => {
        for (const [n, t] of parseAnswer(all, batch.length, false)) take(n, t);
      });
      for (const [n, t] of parseAnswer(r.text, batch.length, !r.truncated)) take(n, t);
      batch.forEach((job, i) => {
        if (taken.has(i + 1)) return;
        if (final) {
          done++;
          job.units.forEach((u) => put(u, null, "The model left this out"));
        } else again.push(job);
      });
    }
    return again;
  };

  const rest = await round(jobs, BATCH_CHARS, false);
  if (rest.length) await round(rest, BATCH_CHARS / 3, true);
  progress(jobs.length, jobs.length);
}
