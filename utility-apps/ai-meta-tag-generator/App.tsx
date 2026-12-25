import { useEffect, useRef, useState } from "react";
import { Monitor, Search, Smartphone, Sparkles } from "lucide-react";
import { ai, web } from "oxide";
import {
  Badge,
  Button,
  CodeView,
  CopyButton,
  EmptyState,
  Field,
  HistoryButton,
  Notice,
  Options,
  Panel,
  SaveMenu,
  Segmented,
  Select,
  TextArea,
  TextInput,
  Toggle,
  ToolShell,
  useDraft,
  useHistory,
  useRun,
  type RunContext,
} from "oxide/ui";
import { MAX_TEXT, pageForModel, readPage, type PageInfo } from "./page";
import { Preview, type Device } from "./Preview";
import { farOff, fitOf, hasKeyword, ROOM, tagsHtml, type Kind } from "./tags";

interface Suggestion {
  title: string;
  description: string;
  reasoning: string;
}

interface Result {
  page: PageInfo;
  suggestions: Suggestion[];
  /** The keyword they were written for. */
  keyword: string;
}

const LANGUAGES = [
  "English",
  "Danish",
  "Swedish",
  "Norwegian",
  "Finnish",
  "German",
  "Dutch",
  "French",
  "Spanish",
  "Italian",
  "Portuguese",
  "Polish",
];

const SCHEMA = {
  type: "object",
  properties: {
    suggestions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          reasoning: { type: "string" },
        },
        required: ["title", "description", "reasoning"],
      },
    },
  },
  required: ["suggestions"],
};

const ANSWER = `Answer with JSON: {"suggestions": [{"title": "…", "description": "…", "reasoning": "one sentence on why it works, in the same language as the title"}]}.`;

const SYSTEM = `You are an SEO copywriter. You write titles and meta descriptions for web pages.
- A title has 45 to 57 characters, a description 115 to 135, spaces included. Search results cut what is longer.
- Say only what the page says: no invented prices, numbers, awards or offers.
- The important words come first. Write for people: natural sentences, no lists of keywords, no capitals or exclamation marks to get attention.
- Keep the brand's name as the page writes it.`;

function rules(o: { language: string; keyword: string; comments: string }, page: PageInfo): string {
  const language =
    o.language === "page"
      ? `Write in the page's own language${page.lang ? ` (${page.lang})` : ""}.`
      : `Write in ${o.language}.`;
  return [
    language,
    o.keyword ? `Use the keyword “${o.keyword}” naturally in every title and description.` : "",
    o.comments ? `The user also wants: ${o.comments}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

const clean = (list: Suggestion[] | undefined): Suggestion[] =>
  (Array.isArray(list) ? list : [])
    .filter((s) => s && typeof s.title === "string" && typeof s.description === "string")
    .map((s) => ({
      title: s.title.trim(),
      description: s.description.trim(),
      reasoning: typeof s.reasoning === "string" ? s.reasoning.trim() : "",
    }))
    .filter((s) => s.title && s.description);

/** A text's length against the room it has: a bar and the count. */
function Meter({ kind, text }: { kind: Kind; text: string }) {
  const f = fitOf(kind, text);
  const word = { empty: "empty", short: "short", good: "good length", long: "will be cut" }[
    f.state
  ];
  return (
    <span className="flex items-center gap-2 tabular-nums">
      <span aria-hidden className="h-1 w-16 overflow-hidden rounded-full bg-active">
        <span
          className={`block h-full rounded-full ${f.state === "good" ? "bg-success" : f.state === "long" ? "bg-danger" : "bg-fg-subtle"}`}
          style={{ width: `${Math.min(100, (f.px / ROOM[kind].px) * 100)}%` }}
        />
      </span>
      {f.chars} characters, {word}
    </span>
  );
}

function PageNow({ page, device }: { page: PageInfo; device: Device }) {
  const rows: Array<[string, string]> = [
    ["Title", page.title],
    ["Description", page.description],
    ["Language", page.lang],
    ["Canonical", page.canonical],
    ["Robots", page.robots],
    ...Object.entries(page.social),
  ];
  return (
    <div className="flex flex-col gap-4">
      <Panel title="In Google now">
        <Preview
          title={page.title}
          description={page.description}
          url={page.canonical || page.url}
          site={page.social["og:site_name"]}
          device={device}
        />
      </Panel>
      <Panel title="Tags on the page">
        <dl className="grid grid-cols-[minmax(90px,auto)_1fr] gap-x-4 gap-y-2 text-[13px]">
          {rows.map(([name, value]) => (
            <div key={name} className="contents">
              <dt className="text-fg-muted">{name}</dt>
              <dd className="min-w-0 break-words">
                {value || <span className="text-fg-muted">none</span>}
              </dd>
            </div>
          ))}
        </dl>
      </Panel>
      <Panel title="What the AI read">
        <p className="mb-2 text-[12px] text-fg-muted">
          {page.textLength > page.text.length
            ? `The tags, the headings and the first ${MAX_TEXT.toLocaleString()} of ${page.textLength.toLocaleString()} characters of text.`
            : `The tags, the headings and all ${page.textLength.toLocaleString()} characters of text.`}
        </p>
        <pre className="max-h-72 overflow-y-auto font-[inherit] text-[13px] leading-relaxed whitespace-pre-wrap select-text">
          {[...page.headings.map((h) => `${"#".repeat(h.level)} ${h.text}`), "", page.text].join(
            "\n",
          )}
        </pre>
      </Panel>
    </div>
  );
}

export default function App() {
  const [d, set] = useDraft({
    from: "url" as "url" | "html",
    url: "",
    html: "",
    address: "",
    keyword: "",
    comments: "",
    language: "page",
    openGraph: true,
    twitter: false,
  });
  const run = useRun();
  const history = useHistory<Result>();
  const [result, setResult] = useState<Result | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [chosen, setChosen] = useState(0);
  const [view, setView] = useState<"suggestions" | "page" | "html">("suggestions");
  const [device, setDevice] = useState<Device>("desktop");
  const [problem, setProblem] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Edits of a saved result are saved too, a moment after the last one.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = (next: Result) => {
    setResult(next);
    if (!saved) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => history.update(saved, next), 500);
  };

  // A suggestion added at the end comes into view.
  const [show, setShow] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (show === null) return;
    list.current
      ?.querySelector(`[data-suggestion="${show}"]`)
      ?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    setShow(null);
  }, [show]);

  const canRun = d.from === "url" ? d.url.trim() !== "" : d.html.trim() !== "";
  const options = {
    language: d.language,
    keyword: d.keyword.trim(),
    comments: d.comments.trim(),
  };

  /** Asks for suggestions and has those far too long or short written again, once. */
  const write = async (c: RunContext, page: PageInfo, ask: string): Promise<Suggestion[]> => {
    const about = `The page:\n\n${pageForModel(page)}\n\n${rules(options, page)}`;
    const json = (prompt: string) =>
      ai.json<{ suggestions?: Suggestion[] }>({
        system: SYSTEM,
        prompt,
        schema: SCHEMA,
        signal: c.signal,
        onProgress: (n) => c.note(`${n.toLocaleString()} characters`),
      });
    const list = clean((await json(`${about}\n\n${ask}\n${ANSWER}`)).suggestions);
    if (list.length === 0) throw new Error("The model wrote no suggestions. Try again.");
    const off = list.flatMap((s, i) => {
      const title = farOff("title", s.title);
      const description = farOff("description", s.description);
      const why = [
        title && `the title is ${title}`,
        description && `the description is ${description}`,
      ]
        .filter(Boolean)
        .join(" and ");
      return why ? [{ i, s, why }] : [];
    });
    if (off.length === 0) return list;
    c.step("Adjusting the lengths");
    try {
      const again = clean(
        (
          await json(
            `${about}\n\nThese ${off.length} suggestions miss the length. Write each of them again, in the same order, with the same idea and the right length:\n${off
              .map((o) => JSON.stringify({ ...o.s, problem: o.why }))
              .join("\n")}\n${ANSWER}`,
          )
        ).suggestions,
      );
      off.forEach((o, n) => {
        const better = again[n];
        const old = list[o.i];
        if (!better || !old) return;
        // Each text only when it got better: a second miss is no reason to lose the first.
        list[o.i] = {
          title:
            farOff("title", old.title) && !farOff("title", better.title) ? better.title : old.title,
          description:
            farOff("description", old.description) && !farOff("description", better.description)
              ? better.description
              : old.description,
          reasoning: old.reasoning,
        };
      });
    } catch (e) {
      // The first answer is still good to use.
      if (c.signal.aborted) return list;
      console.warn("The lengths couldn't be adjusted:", e);
    }
    return list;
  };

  const generate = () => {
    setProblem(null);
    const address = (d.from === "url" ? d.url : d.address).trim();
    let url = "";
    if (address) {
      try {
        url = new URL(/^[a-z]+:\/\//i.test(address) ? address : `https://${address}`).href;
      } catch {
        setProblem("This isn't a web address. Write it like https://example.com/page.");
        return;
      }
    }
    void run.start(async (c) => {
      let html = d.html;
      if (d.from === "url") {
        c.step("Reading the page");
        const got = await web.fetch(url, { format: "html", signal: c.signal });
        html = got.content;
        url = got.url || url;
      }
      const page = readPage(html, url);
      if (!page.text && !page.title) throw new Error("There is no text on this page to work with.");
      c.step("Writing titles and descriptions");
      const suggestions = await write(
        c,
        page,
        "Write 3 different pairs of a title and a meta description for this page. Give each its own angle.",
      );
      const next = { page, suggestions, keyword: options.keyword };
      setResult(next);
      setChosen(0);
      setView("suggestions");
      setSaved(
        await history.add({
          title: page.title || page.url || "Pasted HTML",
          note: page.url.replace(/^https?:\/\/(www\.)?/, ""),
          data: next,
        }),
      );
    });
  };

  const more = (like: Suggestion) => {
    if (!result) return;
    const from = result;
    void run.start(async (c) => {
      c.step("Writing one more");
      const [extra] = await write(
        c,
        from.page,
        `The user likes this one: ${JSON.stringify({ title: like.title, description: like.description })}\nWrite 1 new suggestion in the same spirit that says it differently. Don't repeat any of these titles: ${from.suggestions.map((s) => `“${s.title}”`).join(", ")}.`,
      );
      if (!extra) return;
      change({ ...from, suggestions: [...from.suggestions, extra] });
      setChosen(from.suggestions.length);
      setView("suggestions");
      setShow(from.suggestions.length);
    });
  };

  const edit = (i: number, patch: Partial<Suggestion>) => {
    if (!result) return;
    change({
      ...result,
      suggestions: result.suggestions.map((s, j) => (j === i ? { ...s, ...patch } : s)),
    });
  };

  const pick = result?.suggestions[chosen] ?? result?.suggestions[0];
  const snippet =
    result && pick
      ? tagsHtml(pick, result.page, { openGraph: d.openGraph, twitter: d.twitter })
      : "";
  const summary = [
    d.language === "page" ? "" : d.language,
    d.openGraph ? "Open Graph" : "",
    d.twitter ? "X card" : "",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <ToolShell
      inputTitle="Page"
      inputActions={
        <HistoryButton
          history={history}
          current={saved}
          disabled={run.busy}
          onOpen={(data, id) => {
            run.clear();
            setResult(data);
            setSaved(id);
            setChosen(0);
            setView("suggestions");
          }}
        />
      }
      run={run}
      runLabel={result ? "Generate again" : "Generate"}
      canRun={canRun}
      onRun={generate}
      input={
        <>
          <Segmented
            fill
            label="Where the page comes from"
            value={d.from}
            onChange={(from) => {
              setProblem(null);
              set({ from });
            }}
            options={[
              { value: "url", label: "Web address" },
              { value: "html", label: "Paste HTML" },
            ]}
          />
          {d.from === "url" ? (
            <Field label="Web address" error={problem}>
              <TextInput
                type="url"
                inputMode="url"
                placeholder="https://example.com/page"
                value={d.url}
                onChange={(e) => set({ url: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && canRun && !run.busy)
                    generate();
                }}
              />
            </Field>
          ) : (
            <>
              <Field
                label="The page's HTML"
                hint="In your browser: right-click the page, View page source, copy it all."
                aside={
                  d.html && (
                    <button
                      type="button"
                      className="rounded-[4px] hover:text-fg"
                      onClick={() => set({ html: "" })}
                    >
                      Clear
                    </button>
                  )
                }
              >
                <TextArea
                  code
                  rows={9}
                  placeholder="<!DOCTYPE html>…"
                  value={d.html}
                  onChange={(e) => set({ html: e.target.value })}
                />
              </Field>
              <Field label="Its address" hint="Optional, for the preview." error={problem}>
                <TextInput
                  placeholder="https://example.com/page"
                  value={d.address}
                  onChange={(e) => set({ address: e.target.value })}
                />
              </Field>
            </>
          )}
          <Field label="Keyword" hint="Optional. What people should find the page by.">
            <TextInput
              placeholder="e.g. camping by the fjord"
              value={d.keyword}
              onChange={(e) => set({ keyword: e.target.value })}
            />
          </Field>
          <Field label="Wishes">
            <TextArea
              rows={3}
              placeholder="e.g. mention the free cancellation, friendly tone"
              value={d.comments}
              onChange={(e) => set({ comments: e.target.value })}
            />
          </Field>
          <Options summary={summary}>
            <Field label="Language">
              <Select
                value={d.language}
                onChange={(e) => set({ language: e.target.value })}
                options={[{ value: "page", label: "The page's own" }, ...LANGUAGES]}
              />
            </Field>
            <Toggle
              label="Open Graph tags"
              hint="For Facebook, LinkedIn and chat apps."
              checked={d.openGraph}
              onChange={(openGraph) => set({ openGraph })}
            />
            <Toggle
              label="X (Twitter) card"
              checked={d.twitter}
              onChange={(twitter) => set({ twitter })}
            />
          </Options>
        </>
      }
      resultTabs={
        result && (
          <Segmented
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: "suggestions", label: "Suggestions" },
              { value: "page", label: "Page now" },
              { value: "html", label: "HTML" },
            ]}
          />
        )
      }
      resultActions={
        result && (
          <>
            {view !== "html" && (
              <Segmented
                iconsOnly
                label="Preview for"
                value={device}
                onChange={setDevice}
                options={[
                  { value: "desktop", label: "Desktop", icon: <Monitor /> },
                  { value: "mobile", label: "Phone", icon: <Smartphone /> },
                ]}
              />
            )}
            {view === "html" && (
              <SaveMenu
                onError={setSaveError}
                options={[
                  {
                    label: "HTML",
                    name: "meta-tags.html",
                    mediaType: "text/html",
                    data: () => snippet,
                  },
                ]}
              />
            )}
            <CopyButton text={snippet} label="Copy HTML" />
          </>
        )
      }
      fill={Boolean(result) && view === "html"}
    >
      {!result ? (
        <EmptyState icon={<Search />} title="Better titles and descriptions for a page">
          Give a web address or the page&apos;s HTML. You get three suggestions as Google would show
          them. You can edit them and copy the finished tags.
        </EmptyState>
      ) : view === "html" ? (
        <CodeView name="meta-tags.html" value={snippet} />
      ) : (
        <div ref={list} className="mx-auto flex w-full max-w-[760px] flex-col gap-4">
          {saveError && (
            <Notice kind="error" onClose={() => setSaveError(null)}>
              {saveError}
            </Notice>
          )}
          {result.page.needsJavaScript && (
            <Notice kind="warning" title="Hardly any text was found on this page">
              It is probably built with JavaScript, so the suggestions rest on little. Open the page
              in your browser, press F12, copy the whole &lt;html&gt; element and use Paste HTML.
            </Notice>
          )}
          {view === "page" ? (
            <PageNow page={result.page} device={device} />
          ) : (
            result.suggestions.map((s, i) => (
              <div key={i} data-suggestion={i} className="scroll-mt-4">
                <Panel
                  className={
                    i === chosen ? "border-line-strong ring-1 ring-line-strong" : undefined
                  }
                  title={
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        name="chosen"
                        className="accent-[var(--ox-accent)]"
                        checked={i === chosen}
                        onChange={() => setChosen(i)}
                      />
                      Suggestion {i + 1}
                    </label>
                  }
                  actions={
                    <Button kind="ghost" size="sm" disabled={run.busy} onClick={() => more(s)}>
                      <Sparkles /> More like this
                    </Button>
                  }
                >
                  <div className="flex flex-col gap-4">
                    <Preview
                      title={s.title}
                      description={s.description}
                      url={result.page.canonical || result.page.url}
                      site={result.page.social["og:site_name"]}
                      device={device}
                    />
                    <Field label="Title" aside={<Meter kind="title" text={s.title} />}>
                      <TextInput
                        value={s.title}
                        onChange={(e) => edit(i, { title: e.target.value })}
                      />
                    </Field>
                    <Field
                      label="Description"
                      aside={<Meter kind="description" text={s.description} />}
                    >
                      <TextArea
                        rows={2}
                        value={s.description}
                        onChange={(e) => edit(i, { description: e.target.value })}
                      />
                    </Field>
                    {(result.keyword || s.reasoning) && (
                      <div className="flex flex-wrap items-center gap-2 text-[13px] text-fg-muted">
                        {result.keyword &&
                          (["title", "description"] as const).map((k) => {
                            const has = hasKeyword(s[k], result.keyword);
                            return (
                              <Badge key={k} tone={has ? "good" : "bad"}>
                                {has ? "Keyword in" : "No keyword in"} {k}
                              </Badge>
                            );
                          })}
                        {s.reasoning && <p className="w-full">{s.reasoning}</p>}
                      </div>
                    )}
                  </div>
                </Panel>
              </div>
            ))
          )}
        </div>
      )}
    </ToolShell>
  );
}
