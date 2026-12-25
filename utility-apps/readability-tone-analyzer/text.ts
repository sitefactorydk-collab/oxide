/** Reading numbers worked out in code: the same text always gets the same score. */

export interface Sentence {
  /** Where it is in the text. */
  start: number;
  end: number;
  words: number;
}

export interface Numbers {
  words: number;
  sentences: number;
  /** Words with more than six letters. */
  longWords: number;
  wordsPerSentence: number;
  /** In percent. */
  longShare: number;
  lix: number;
  /** Flesch reading ease, for English only. */
  flesch: number | null;
  /** At 220 words a minute. */
  minutes: number;
  /** Sentences of `LONG_SENTENCE` words or more. */
  longSentences: number;
}

export const LONG_SENTENCE = 25;
const WORD = /[\p{L}\p{N}]+(?:['’\-.][\p{L}\p{N}]+)*/gu;

export function wordsOf(text: string): string[] {
  return text.match(WORD) ?? [];
}

// A full stop after one of these doesn't end the sentence.
const SHORT = new Set(
  (
    "f.eks bl.a dvs ca nr kl osv mv m.m mfl m.fl evt inkl ekskl tlf stk maks min pga ift mht jf " +
    "e.g i.e etc vs mr mrs ms dr prof st no approx inc ltd fig " +
    "z.b d.h bzw usw u.a ggf inkl exkl str abs t.ex bl.a s.k resp"
  ).split(" "),
);
const MONTH =
  /^(?:jan|feb|mar|mär|maj|may|mai|apr|jun|jul|aug|sep|okt|oct|nov|dec|dez|des)\p{L}*/iu;

/** The sentences of a text. The end of a line ends one too (headings, list items). */
export function sentencesOf(text: string): Sentence[] {
  const out: Sentence[] = [];
  const push = (from: number, to: number) => {
    const raw = text.slice(from, to);
    const words = wordsOf(raw).length;
    if (!words) return;
    const lead = raw.length - raw.trimStart().length;
    out.push({ start: from + lead, end: from + raw.trimEnd().length, words });
  };
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (c === "\n") {
      push(from, i);
      from = i + 1;
      continue;
    }
    if (!".!?…".includes(c)) continue;
    // Everything that closes the sentence: more marks, quotes, brackets.
    let end = i + 1;
    while (end < text.length && /[.!?…"'”’»)\]]/.test(text[end] as string)) end++;
    if (end < text.length && !/\s/.test(text[end] as string)) continue;
    const rest = text.slice(end).trimStart();
    if (c === "." && end === i + 1) {
      const before = /(\S+)$/.exec(text.slice(Math.max(from, i - 24), i))?.[1] ?? "";
      const token = before.replace(/^[("'“«[]+/, "").toLowerCase();
      if (SHORT.has(token)) continue;
      // An initial (“J. Hansen”) or a date (“24. december”).
      if (/^\p{L}$/u.test(token)) continue;
      if (/^\d{1,2}$/.test(token) && MONTH.test(rest)) continue;
    }
    // “… it (see p. 4) goes on”: the next word would have a capital.
    if (rest && /^\p{Ll}/u.test(rest) && c !== "!" && c !== "?") continue;
    push(from, end);
    from = end;
    i = end - 1;
  }
  push(from, text.length);
  return out;
}

/** Syllables of an English word, by its groups of vowels. */
export function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 1;
  if (w.length <= 3) return 1;
  const core = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  return Math.max(1, (core.match(/[aeiouy]{1,2}/g) ?? []).length);
}

const COMMON: Record<string, string> = {
  da: "og i at det er en til på de som med for ikke der var af den har et kan vi jeg også fra eller skal hvis når",
  sv: "och i att det är en till på de som med för inte av den har ett kan vi jag också från eller ska om när",
  no: "og i at det er en til på de som med for ikke av den har et kan vi jeg også fra eller skal hvis når blir",
  de: "und die der das ist ein zu auf mit für nicht von den hat eine kann wir ich auch oder wenn sie es im dem",
  en: "and the of to in is a that it for on with as are this be not you or have from we can by an your",
  nl: "en de het een van in is dat op te met voor niet zijn die aan er ook als we bij door naar",
  fr: "et le la les des de un une est dans que pour pas sur avec qui au nous vous plus par ce",
  es: "y el la los las de un una es en que para no con por se su como más al lo del",
};
/** Letters and spellings that settle it between close languages. */
const TELL: Array<[string, RegExp]> = [
  ["sv", /[äö]/gi],
  ["de", /[äöüß]/gi],
  ["da", /[æø]|\b(?:af|hvad|meget|efter)\b/gi],
  ["no", /[æø]|\b(?:av|hva|mye|etter|ikkje)\b/gi],
];

/** The text's language as a two-letter code, or `""` when it can't be told. */
export function languageOf(text: string): string {
  const words = wordsOf(text.slice(0, 20_000)).map((w) => w.toLowerCase());
  if (words.length < 8) return "";
  let best = "";
  let most = 0;
  for (const [code, list] of Object.entries(COMMON)) {
    const set = new Set(list.split(" "));
    let score = words.filter((w) => set.has(w)).length;
    if (!score) continue;
    for (const [c, r] of TELL) {
      if (c === code) score += (text.slice(0, 20_000).match(r) ?? []).length * 0.5;
    }
    if (score > most) {
      best = code;
      most = score;
    }
  }
  return most / words.length >= 0.08 ? best : "";
}

const NAMES: Record<string, string> = {
  da: "Danish",
  sv: "Swedish",
  no: "Norwegian",
  de: "German",
  en: "English",
  nl: "Dutch",
  fr: "French",
  es: "Spanish",
};
export const languageName = (code: string) => NAMES[code] ?? "";

export function numbersOf(text: string, language = languageOf(text)): Numbers {
  const words = wordsOf(text);
  const sentences = sentencesOf(text);
  const n = words.length;
  const s = Math.max(1, sentences.length);
  const longWords = words.filter((w) => (w.match(/\p{L}/gu) ?? []).length > 6).length;
  const perSentence = n / s;
  const longShare = n ? (longWords / n) * 100 : 0;
  return {
    words: n,
    sentences: sentences.length,
    longWords,
    wordsPerSentence: perSentence,
    longShare,
    lix: n ? Math.round(perSentence + longShare) : 0,
    flesch:
      language === "en" && n
        ? Math.round(
            206.835 -
              1.015 * perSentence -
              84.6 * (words.reduce((a, w) => a + syllables(w), 0) / n),
          )
        : null,
    minutes: n / 220,
    longSentences: sentences.filter((x) => x.words >= LONG_SENTENCE).length,
  };
}

/** What a LIX number means. */
export function lixLevel(lix: number): string {
  if (lix < 25) return "Very easy";
  if (lix < 35) return "Easy";
  if (lix < 45) return "Medium";
  if (lix < 55) return "Difficult";
  return "Very difficult";
}

export function fleschLevel(f: number): string {
  if (f >= 80) return "Easy";
  if (f >= 60) return "Plain English";
  if (f >= 50) return "Fairly difficult";
  if (f >= 30) return "Difficult";
  return "Very difficult";
}

export function readingTime(minutes: number): string {
  if (minutes < 1) return `${Math.max(5, Math.round((minutes * 60) / 5) * 5)} s`;
  return `${Math.round(minutes)} min`;
}

/** The text in parts of at most `max` characters, cut between paragraphs (then sentences). */
export function partsOf(text: string, max = 8000): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    let cut = head.lastIndexOf("\n\n");
    if (cut < max / 3) cut = head.lastIndexOf("\n");
    if (cut < max / 3) cut = Math.max(head.lastIndexOf(". "), head.lastIndexOf("? ")) + 1;
    if (cut < max / 3) cut = head.lastIndexOf(" ");
    if (cut <= 0) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  out.push(rest);
  return out.filter((p) => p.trim());
}

const plain = (c: string) =>
  /\s/.test(c) ? " " : /[“”„«»]/.test(c) ? '"' : /[‘’]/.test(c) ? "'" : /[–—]/.test(c) ? "-" : c;

/** Where a quoted passage is, though spaces, quotes and dashes may be written differently. */
export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  const want = quote.trim();
  if (!want) return null;
  const at = text.indexOf(want);
  if (at >= 0) return { start: at, end: at + want.length };
  // The same comparison on a simpler form, with each character's place in the text.
  const places: number[] = [];
  let simple = "";
  for (let i = 0; i < text.length; i++) {
    const c = plain(text[i] as string);
    if (c === " " && simple.endsWith(" ")) continue;
    simple += c.toLowerCase();
    places.push(i);
  }
  const q = Array.from(want.replace(/^["“”„«»]+|["“”„«»…]+$/g, ""), plain)
    .join("")
    .replace(/ +/g, " ")
    .toLowerCase()
    .trim();
  if (q.length < 4) return null;
  const s = simple.indexOf(q);
  if (s < 0 || simple.length !== places.length) return null;
  return { start: places[s] as number, end: (places[s + q.length - 1] as number) + 1 };
}
