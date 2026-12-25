import { BookOpen, FileText, PencilLine, RefreshCw, Undo2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ai, web } from "oxide";
import {
  Button,
  CopyButton,
  EmptyState,
  Field,
  FileDrop,
  HistoryButton,
  Notice,
  Panel,
  SaveMenu,
  Segmented,
  TextArea,
  TextInput,
  ToolShell,
  useDraft,
  useHistory,
  useRun,
  type RunContext,
} from "oxide/ui";
import { Marked } from "./Marked";
import { reportHtml, reportMarkdown, type Opinion, type Result, type Suggestion } from "./report";
import { FILE_TYPES, fileToText, htmlToText } from "./source";
import {
  findQuote,
  fleschLevel,
  languageName,
  languageOf,
  lixLevel,
  numbersOf,
  partsOf,
  readingTime,
  wordsOf,
} from "./text";

type View = "overview" | "text" | "rewrite";

const SCHEMA = {
  type: "object",
  properties: {
    tone: { type: "string" },
    audience: { type: "string" },
    fit: { type: "string" },
    strengths: { type: "array", items: { type: "string" } },
    suggestions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          quote: { type: "string" },
          problem: { type: "string" },
          rewrite: { type: "string" },
        },
        required: ["quote", "problem", "rewrite"],
      },
    },
  },
  required: ["tone", "audience", "fit", "strengths", "suggestions"],
};

const SYSTEM = `You are an experienced editor. You judge how a text reads and show how to make it clearer.
Answer with JSON:
- "tone": the tone in 2 to 6 words.
- "audience": who the text is written for, in one short sentence.
- "fit": one or two sentences on how well it suits its readers.
- "strengths": 2 or 3 short points.
- "suggestions": the 3 to 6 passages that gain most from a rewrite, each with
  - "quote": the passage, copied from the text character for character: one sentence, or a part of one.
  - "problem": what is wrong with it, in one short sentence.
  - "rewrite": the words to put in place of exactly that quote, with the same meaning and no new facts.
Don't give scores or grade levels: they are measured separately.`;

/** Everything but the quotes and rewrites, which are always in the text's own language. */
function inLanguage(code: string): string {
  const name = languageName(code);
  return name
    ? `The text is in ${name}: write everything in ${name}.`
    : "Write in the text's language.";
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function opinionOf(a: Partial<Opinion>): Opinion {
  return {
    tone: str(a.tone),
    audience: str(a.audience),
    fit: str(a.fit),
    strengths: (Array.isArray(a.strengths) ? a.strengths : []).map(str).filter(Boolean),
  };
}

/** The suggestions that are about a passage the text really has, each passage once. */
function usable(text: string, list: unknown, have: Suggestion[]): Suggestion[] {
  const out: Suggestion[] = [];
  for (const raw of Array.isArray(list) ? (list as Suggestion[]) : []) {
    const at = findQuote(text, str(raw?.quote));
    const rewrite = str(raw?.rewrite);
    if (!at || !rewrite) continue;
    const quote = text.slice(at.start, at.end);
    if (quote === rewrite || [...have, ...out].some((s) => s.quote === quote)) continue;
    out.push({ quote, rewrite, problem: str(raw.problem) });
  }
  return out;
}

function Tile({ name, value, note }: { name: string; value: string; note?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-[12px] border border-line bg-raised px-3.5 py-2.5">
      <dt className="text-[12px] text-fg-muted">{name}</dt>
      <dd className="text-[18px] font-medium text-fg tabular-nums">{value}</dd>
      {note && <dd className="text-[12px] text-fg-muted">{note}</dd>}
    </div>
  );
}

/** LIX from 15 to 65, with where the text is. */
function LixScale({ lix, before }: { lix: number; before: number }) {
  const at = (n: number) => `${Math.max(0, Math.min(100, ((n - 15) / 50) * 100))}%`;
  return (
    <div className="flex flex-col gap-1.5" aria-hidden>
      <div className="relative h-2 rounded-full bg-active">
        {[25, 35, 45, 55].map((n) => (
          <span
            key={n}
            className="absolute inset-y-0 w-px bg-line-strong"
            style={{ left: at(n) }}
          />
        ))}
        {before !== lix && (
          <span
            className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-line-strong bg-app"
            style={{ left: at(before) }}
          />
        )}
        <span
          className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-app bg-accent"
          style={{ left: at(lix) }}
        />
      </div>
      <div className="flex justify-between text-[12px] text-fg-muted">
        <span>Easier</span>
        <span>Harder</span>
      </div>
    </div>
  );
}

function Overview({ r }: { r: Result }) {
  const n = useMemo(() => numbersOf(r.text, r.language), [r.text, r.language]);
  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-4">
      <Panel title="Readability">
        <div className="flex flex-col gap-3">
          <p className="flex flex-wrap items-baseline gap-x-2.5">
            <span className="text-[26px] font-medium tabular-nums">LIX {n.lix}</span>
            <span className="text-[14px]">{lixLevel(n.lix)}</span>
            {r.lixBefore !== n.lix && (
              <span className="text-[13px] text-fg-muted">was {r.lixBefore}</span>
            )}
          </p>
          <LixScale lix={n.lix} before={r.lixBefore} />
          <p className="text-[12px] text-fg-muted">
            Words per sentence plus the share of words over six letters. Measured, not guessed: the
            same text always gets the same number.
          </p>
        </div>
      </Panel>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        {n.flesch !== null && (
          <Tile name="Flesch reading ease" value={String(n.flesch)} note={fleschLevel(n.flesch)} />
        )}
        <Tile
          name="Words"
          value={n.words.toLocaleString("en")}
          note={`${readingTime(n.minutes)} to read`}
        />
        <Tile
          name="Words per sentence"
          value={n.wordsPerSentence.toFixed(1)}
          note={`${n.longSentences} of ${n.sentences} are long`}
        />
        <Tile name="Long words" value={`${Math.round(n.longShare)} %`} note="over 6 letters" />
      </dl>
      {r.opinion && (
        <Panel title="Tone and audience">
          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-[14px]">
            <dt className="text-fg-muted">Tone</dt>
            <dd>{r.opinion.tone}</dd>
            <dt className="text-fg-muted">Audience</dt>
            <dd>{r.opinion.audience}</dd>
            {r.opinion.fit && (
              <>
                <dt className="text-fg-muted">Fit</dt>
                <dd>{r.opinion.fit}</dd>
              </>
            )}
          </dl>
        </Panel>
      )}
      {r.opinion && r.opinion.strengths.length > 0 && (
        <Panel title="Strengths">
          <ul className="list-disc space-y-1.5 pl-5 text-[14px]">
            {r.opinion.strengths.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

export default function App() {
  const [d, set] = useDraft({
    from: "url" as "url" | "text",
    url: "",
    text: "",
    file: "",
    audience: "",
  });
  const run = useRun();
  const history = useHistory<Result>();
  const [result, setResult] = useState<Result | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [view, setView] = useState<View>("overview");
  const [problem, setProblem] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  // The newest result, for the steps of a run and the saving a moment later.
  const now = useRef<{ result: Result | null; id: string | null }>({ result: null, id: null });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (next: Result | null) => {
    now.current.result = next;
    setResult(next);
  };
  const change = (patch: Partial<Result>) => {
    const old = now.current.result;
    if (!old) return;
    show({ ...old, ...patch });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const { id, result: r } = now.current;
      if (id && r) history.update(id, r);
    }, 500);
  };

  const mainRef = useRef<HTMLDivElement>(null);
  /** Brings a passage and its card into view. */
  const select = (i: number, to: "text" | "card") => {
    setSelected(i);
    const el = mainRef.current?.querySelector(
      to === "text" ? `[data-spot="${i}"]` : `[data-card="${i}"]`,
    );
    el?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  };

  const read = async (c: RunContext, given?: string) => {
    if (given !== undefined) return { title: firstWords(given), url: "", text: given };
    if (d.from === "text") {
      const text = d.text.replace(/\r\n?/g, "\n").trim();
      return { title: d.file || firstWords(text), url: "", text };
    }
    c.step("Reading the page");
    const url = /^[a-z]+:\/\//i.test(d.url.trim()) ? d.url.trim() : `https://${d.url.trim()}`;
    const page = await web.fetch(url, { format: "html", signal: c.signal });
    const { title, text } = htmlToText(page.content);
    if (wordsOf(text).length < 20) {
      throw new Error(
        "Hardly any text was found on this page. It is probably built with JavaScript: copy the text and use Text.",
      );
    }
    return { title: title || page.url, url: page.url || url, text };
  };

  const analyze = (given?: string) => {
    setProblem(null);
    if (given === undefined && d.from === "url") {
      try {
        new URL(/^[a-z]+:\/\//i.test(d.url.trim()) ? d.url.trim() : `https://${d.url.trim()}`);
      } catch {
        setProblem("This isn't a web address. Write it like https://example.com/page.");
        return;
      }
    }
    const wanted = d.audience.trim();
    void run.start(async (c) => {
      const source = await read(c, given);
      const language = languageOf(source.text);
      now.current.id = null;
      setSaved(null);
      setSelected(null);
      setView("overview");
      // The numbers are there at once; the model's part follows.
      show({
        ...source,
        language,
        wanted,
        lixBefore: numbersOf(source.text, language).lix,
        opinion: null,
        suggestions: [],
        rewritten: null,
      });
      const parts = partsOf(source.text);
      const opinions: Opinion[] = [];
      const suggestions: Suggestion[] = [];
      for (const [i, part] of parts.entries()) {
        c.step(parts.length > 1 ? `Judging part ${i + 1} of ${parts.length}` : "Judging the text");
        const a = await ai.json<Partial<Opinion> & { suggestions?: unknown }>({
          system: SYSTEM,
          prompt: `${inLanguage(language)}\n${
            wanted
              ? `It should suit these readers: ${wanted}`
              : "Nobody said who it is for: judge that from the text."
          }\n\n${parts.length > 1 ? `Part ${i + 1} of ${parts.length} of the text` : "The text"}:\n\n${part}`,
          schema: SCHEMA,
          signal: c.signal,
          onProgress: (n) => c.note(`${n.toLocaleString("en")} characters`),
        });
        opinions.push(opinionOf(a));
        suggestions.push(...usable(source.text, a.suggestions, suggestions));
        const first = opinions[0] as Opinion;
        change({ opinion: first, suggestions: [...suggestions] });
        if (i === 0 && now.current.result) {
          const n = numbersOf(source.text, language);
          now.current.id = await history.add({
            title: source.title,
            note: `LIX ${n.lix} · ${n.words.toLocaleString("en")} words`,
            data: now.current.result,
          });
          setSaved(now.current.id);
        }
      }
      if (opinions.length > 1) {
        c.step("Putting the parts together");
        const whole = await ai.json<Partial<Opinion>>({
          system:
            "You put an editor's notes on the parts of one text together into one opinion of the whole text. Answer with JSON: tone (2 to 6 words), audience (one short sentence), fit (one or two sentences), strengths (2 or 3 short points).",
          prompt: `${inLanguage(language)}\n\n${JSON.stringify(opinions)}`,
          schema: {
            type: "object",
            properties: {
              tone: SCHEMA.properties.tone,
              audience: SCHEMA.properties.audience,
              fit: SCHEMA.properties.fit,
              strengths: SCHEMA.properties.strengths,
            },
            required: ["tone", "audience", "fit", "strengths"],
          },
          signal: c.signal,
        });
        const o = opinionOf(whole);
        if (o.tone) change({ opinion: o });
      }
    });
  };

  const rewrite = () => {
    const from = now.current.result;
    if (!from) return;
    const wanted = d.audience.trim();
    setView("rewrite");
    void run.start(async (c) => {
      const parts = partsOf(from.text, 6000);
      let done = "";
      for (const [i, part] of parts.entries()) {
        c.step(parts.length > 1 ? `Rewriting part ${i + 1} of ${parts.length}` : "Rewriting");
        const lead = /^\s*/.exec(part)?.[0] ?? "";
        const r = await ai.text({
          system: `You are an experienced editor. Rewrite the text so that it reads easily for its readers: shorter sentences, everyday words, active verbs. Keep the meaning, every fact, name and number, the order and the paragraphs. ${inLanguage(from.language)} Answer with the rewritten text alone.`,
          prompt: `Readers: ${wanted || "anyone; make it plain and easy"}\n\n${
            parts.length > 1 ? `Part ${i + 1} of ${parts.length}. Rewrite only this part.\n\n` : ""
          }${part.trim()}`,
          signal: c.signal,
          onText: (_piece, all) => change({ rewritten: { text: done + lead + all, wanted } }),
        });
        done += lead + r.text.trim();
        change({ rewritten: { text: done, wanted } });
        if (r.truncated) {
          c.cutOff();
          return;
        }
      }
    });
  };

  const apply = (i: number, on: boolean) => {
    const r = now.current.result;
    const s = r?.suggestions[i];
    if (!r || !s) return;
    const at = findQuote(r.text, on ? s.quote : s.rewrite);
    if (!at) return;
    change({
      text: r.text.slice(0, at.start) + (on ? s.rewrite : s.quote) + r.text.slice(at.end),
      suggestions: r.suggestions.map((x, j) => (j === i ? { ...x, applied: on } : x)),
    });
    setSelected(i);
  };

  const canRun = d.from === "url" ? d.url.trim() !== "" : wordsOf(d.text).length > 2;
  const open = result?.suggestions.filter((s) => !s.applied).length ?? 0;
  const changed = result?.suggestions.some((s) => s.applied) ?? false;
  const name = fileName(result?.title ?? "text");

  return (
    <ToolShell
      inputTitle="Text"
      inputActions={
        <HistoryButton
          history={history}
          current={saved}
          disabled={run.busy}
          onOpen={(data, id) => {
            run.clear();
            now.current.id = id;
            setSaved(id);
            show(data);
            setSelected(null);
            setView("overview");
          }}
        />
      }
      run={run}
      runLabel={result ? "Analyze again" : "Analyze"}
      canRun={canRun}
      onRun={() => analyze()}
      input={
        <>
          <Segmented
            fill
            label="Where the text comes from"
            value={d.from}
            onChange={(from) => {
              setProblem(null);
              set({ from });
            }}
            options={[
              { value: "url", label: "Web address" },
              { value: "text", label: "Text" },
            ]}
          />
          {d.from === "url" ? (
            <Field label="Web address" error={problem}>
              <TextInput
                type="url"
                inputMode="url"
                placeholder="https://example.com/article"
                value={d.url}
                onChange={(e) => set({ url: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && canRun && !run.busy)
                    analyze();
                }}
              />
            </Field>
          ) : (
            <Field
              label="Text"
              aside={d.text ? `${wordsOf(d.text).length.toLocaleString("en")} words` : undefined}
            >
              <TextArea
                rows={11}
                placeholder="Paste or write your text here"
                value={d.text}
                onChange={(e) => set({ text: e.target.value, file: "" })}
              />
            </Field>
          )}
          <FileDrop
            compact
            icon={<FileText />}
            label="Open a file"
            hint="Text, Markdown, HTML or Word (.docx)"
            accept={FILE_TYPES}
            disabled={run.busy}
            onFiles={([file]) => {
              if (!file) return;
              setProblem(null);
              fileToText(file).then(
                (text) => {
                  set({ from: "text", text, file: file.name });
                  setFileError(text ? null : `${file.name} has no text in it.`);
                },
                (e: unknown) =>
                  setFileError(
                    `${file.name} couldn't be read: ${e instanceof Error ? e.message : String(e)}`,
                  ),
              );
            }}
          />
          {fileError && (
            <Notice kind="error" onClose={() => setFileError(null)}>
              {fileError}
            </Notice>
          )}
          <Field label="Readers" hint="Optional. Who should understand it easily?">
            <TextInput
              placeholder="e.g. families with small children"
              value={d.audience}
              onChange={(e) => set({ audience: e.target.value })}
            />
          </Field>
        </>
      }
      resultTabs={
        result && (
          <Segmented
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: "overview", label: "Overview" },
              { value: "text", label: open ? `Suggestions (${open})` : "Text" },
              { value: "rewrite", label: "Rewrite" },
            ]}
          />
        )
      }
      resultActions={
        result && (
          <>
            {view === "text" && changed && (
              <Button
                size="sm"
                disabled={run.busy}
                title="Analyze the text with the changes"
                onClick={() => {
                  set({ from: "text", text: result.text, file: "" });
                  analyze(result.text);
                }}
              >
                <RefreshCw /> Check again
              </Button>
            )}
            <SaveMenu
              onError={setFileError}
              options={[
                {
                  label: "Report (Markdown)",
                  name: `${name}-readability.md`,
                  mediaType: "text/markdown",
                  data: () => reportMarkdown(result),
                },
                {
                  label: "Report (web page)",
                  name: `${name}-readability.html`,
                  mediaType: "text/html",
                  data: () => reportHtml(result),
                },
                {
                  label: view === "rewrite" && result.rewritten ? "Rewritten text" : "Text",
                  name: `${name}.txt`,
                  mediaType: "text/plain",
                  data: () =>
                    view === "rewrite" && result.rewritten ? result.rewritten.text : result.text,
                },
              ]}
            />
            <CopyButton
              label={view === "overview" ? "Copy report" : "Copy text"}
              text={() =>
                view === "overview"
                  ? reportMarkdown(result)
                  : view === "rewrite" && result.rewritten
                    ? result.rewritten.text
                    : result.text
              }
            />
          </>
        )
      }
    >
      {!result ? (
        <EmptyState icon={<BookOpen />} title="How easy is it to read?">
          Give a web address, a text or a file. You get its LIX number, its tone, and the passages
          worth changing, each with a rewrite.
        </EmptyState>
      ) : view === "overview" ? (
        <Overview r={result} />
      ) : view === "text" ? (
        <div ref={mainRef} className="@container mx-auto w-full max-w-[1200px]">
          <div className="flex flex-col gap-4 @[820px]:flex-row @[820px]:items-start">
            <Panel
              className="min-w-0 @[820px]:flex-[3]"
              title={result.title}
              actions={
                <span className="text-[12px] text-fg-muted tabular-nums">
                  LIX {numbersOf(result.text, result.language).lix}
                  {numbersOf(result.text, result.language).lix !== result.lixBefore &&
                    ` (was ${result.lixBefore})`}
                </span>
              }
            >
              <Marked
                text={result.text}
                suggestions={result.suggestions}
                selected={selected}
                onSelect={(i) => select(i, "card")}
              />
              <p className="mt-4 border-t border-line pt-2.5 text-[12px] text-fg-muted">
                Coloured: a suggestion. Dotted line: a sentence of 25 words or more.
              </p>
            </Panel>
            <ol
              aria-label="Suggestions"
              className="flex min-w-0 flex-col gap-3 @[820px]:max-w-[380px] @[820px]:flex-[2]"
            >
              {result.suggestions.map((s, i) => (
                <li
                  key={i}
                  data-card={i}
                  className={`scroll-mt-4 rounded-[12px] border bg-raised p-3.5 text-[13px] ${
                    selected === i ? "border-accent" : "border-line"
                  }`}
                >
                  <button
                    type="button"
                    className="block w-full rounded-[4px] text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                    onClick={() => select(i, "text")}
                  >
                    <span className="block font-medium">{s.problem || "Could be clearer"}</span>
                    <span
                      className={`mt-1.5 block text-fg-muted ${s.applied ? "" : "line-through decoration-fg-subtle"}`}
                    >
                      {s.applied ? "Applied: " : ""}
                      {s.applied ? s.rewrite : s.quote}
                    </span>
                    {!s.applied && <span className="mt-1.5 block">{s.rewrite}</span>}
                  </button>
                  <div className="mt-2.5 flex gap-2">
                    {s.applied ? (
                      <Button size="sm" onClick={() => apply(i, false)}>
                        <Undo2 /> Undo
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        disabled={!findQuote(result.text, s.quote)}
                        title={
                          findQuote(result.text, s.quote)
                            ? undefined
                            : "Another change already covers this passage"
                        }
                        onClick={() => apply(i, true)}
                      >
                        Apply
                      </Button>
                    )}
                  </div>
                </li>
              ))}
              {result.suggestions.length === 0 && (
                <li className="rounded-[12px] border border-line px-3.5 py-3 text-[13px] text-fg-muted">
                  {run.busy ? "The suggestions are on their way." : "There are no suggestions."}
                </li>
              )}
            </ol>
          </div>
        </div>
      ) : !result.rewritten ? (
        <EmptyState icon={<PencilLine />} title="The whole text, rewritten">
          <p>
            {d.audience.trim()
              ? `For these readers: ${d.audience.trim()}.`
              : "In plainer words. Say under Readers who it is for."}{" "}
            Your text stays as it is.
          </p>
          <Button className="mt-4" disabled={run.busy} onClick={rewrite}>
            Rewrite
          </Button>
        </EmptyState>
      ) : (
        <div className="@container mx-auto w-full max-w-[1200px]">
          <div className="grid gap-4 @[640px]:grid-cols-2">
            {(
              [
                ["Before", result.text],
                ["After", result.rewritten.text],
              ] as const
            ).map(([label, text]) => {
              const n = numbersOf(text, result.language);
              return (
                <Panel
                  key={label}
                  title={label}
                  actions={
                    <span className="text-[12px] text-fg-muted tabular-nums">
                      LIX {n.lix} · {n.words.toLocaleString("en")} words
                    </span>
                  }
                >
                  <p className="text-[14px] leading-[1.7] break-words whitespace-pre-wrap select-text">
                    {text}
                  </p>
                </Panel>
              );
            })}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" disabled={run.busy} onClick={rewrite}>
              <RefreshCw /> Rewrite again
            </Button>
          </div>
        </div>
      )}
    </ToolShell>
  );
}

function firstWords(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 70 ? `${line.slice(0, 67).trimEnd()}…` : line || "Text";
}

function fileName(title: string): string {
  return (
    title
      .replace(/\.[a-z]{2,8}$/i, "")
      .toLowerCase()
      .replace(/æ/g, "ae")
      .replace(/ø/g, "oe")
      .replace(/å/g, "aa")
      .normalize("NFD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "text"
  );
}
