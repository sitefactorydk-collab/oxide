/** What an analysis holds, and the report made of it. */
import { fleschLevel, languageName, lixLevel, numbersOf, readingTime, type Numbers } from "./text";

export interface Suggestion {
  /** The passage, copied from the text. */
  quote: string;
  problem: string;
  /** What to write instead of the passage. */
  rewrite: string;
  applied?: boolean;
}

export interface Opinion {
  tone: string;
  audience: string;
  fit: string;
  strengths: string[];
}

export interface Result {
  title: string;
  url: string;
  /** The text now, with the applied suggestions. */
  text: string;
  /** Its LIX when it was analyzed. */
  lixBefore: number;
  language: string;
  /** Who it should be for, as the user wrote it. */
  wanted: string;
  opinion: Opinion | null;
  suggestions: Suggestion[];
  rewritten: { text: string; wanted: string } | null;
}

export function numberRows(n: Numbers): Array<[string, string]> {
  return [
    ["LIX", `${n.lix} (${lixLevel(n.lix).toLowerCase()})`],
    ...(n.flesch === null
      ? []
      : [
          ["Flesch reading ease", `${n.flesch} (${fleschLevel(n.flesch).toLowerCase()})`] as [
            string,
            string,
          ],
        ]),
    ["Words", n.words.toLocaleString("en")],
    ["Sentences", n.sentences.toLocaleString("en")],
    ["Words per sentence", n.wordsPerSentence.toFixed(1)],
    ["Long words (over 6 letters)", `${Math.round(n.longShare)} %`],
    ["Long sentences (25 words or more)", String(n.longSentences)],
    ["Reading time", readingTime(n.minutes)],
  ];
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

export function reportMarkdown(r: Result): string {
  const n = numbersOf(r.text, r.language);
  const o = r.opinion;
  const lines = [
    `# Readability: ${r.title}`,
    "",
    ...(r.url ? [r.url, ""] : []),
    "| Measure | Value |",
    "|---|---|",
    ...(r.language ? [`| Language | ${languageName(r.language)} |`] : []),
    ...numberRows(n).map(([k, v]) => `| ${k} | ${v} |`),
    ...(o ? [`| Tone | ${cell(o.tone)} |`, `| Audience | ${cell(o.audience)} |`] : []),
    "",
  ];
  if (o?.fit) lines.push(o.fit, "");
  if (o?.strengths.length) lines.push("## Strengths", "", ...o.strengths.map((s) => `- ${s}`), "");
  if (r.suggestions.length) {
    lines.push("## Suggestions", "");
    r.suggestions.forEach((s, i) =>
      lines.push(
        `${i + 1}. **${cell(s.problem)}**${s.applied ? " (applied)" : ""}`,
        `   - Now: ${cell(s.quote)}`,
        `   - Better: ${cell(s.rewrite)}`,
      ),
    );
    lines.push("");
  }
  return lines.join("\n");
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function reportHtml(r: Result): string {
  const n = numbersOf(r.text, r.language);
  const o = r.opinion;
  const rows: Array<[string, string]> = [
    ...(r.language ? [["Language", languageName(r.language)] as [string, string]] : []),
    ...numberRows(n),
    ...(o
      ? ([
          ["Tone", o.tone],
          ["Audience", o.audience],
        ] as Array<[string, string]>)
      : []),
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Readability: ${esc(r.title)}</title>
<style>
body { max-width: 46rem; margin: 3rem auto; padding: 0 1rem; font: 16px/1.6 system-ui, sans-serif; }
table { border-collapse: collapse; } td, th { padding: .35rem .9rem .35rem 0; text-align: left; border-bottom: 1px solid; }
li { margin-bottom: 1rem; } del { opacity: .7; }
</style>
</head>
<body>
<h1>Readability: ${esc(r.title)}</h1>
${r.url ? `<p>${esc(r.url)}</p>\n` : ""}<table>
${rows.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`).join("\n")}
</table>
${o?.fit ? `<p>${esc(o.fit)}</p>\n` : ""}${
    o?.strengths.length
      ? `<h2>Strengths</h2>\n<ul>\n${o.strengths.map((s) => `<li>${esc(s)}</li>`).join("\n")}\n</ul>\n`
      : ""
  }${
    r.suggestions.length
      ? `<h2>Suggestions</h2>\n<ol>\n${r.suggestions
          .map(
            (s) =>
              `<li><strong>${esc(s.problem)}</strong>${s.applied ? " (applied)" : ""}<br><del>${esc(s.quote)}</del><br><ins>${esc(s.rewrite)}</ins></li>`,
          )
          .join("\n")}\n</ol>\n`
      : ""
  }</body>
</html>
`;
}
