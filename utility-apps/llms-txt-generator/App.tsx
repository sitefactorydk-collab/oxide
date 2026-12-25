import { ChevronRight, Globe, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ai, files, web, type CrawlProgress } from "oxide";
import {
  Button,
  CodeView,
  CopyButton,
  EmptyState,
  Field,
  HistoryButton,
  Notice,
  Options,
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
import { Review } from "./Review";
import {
  llmsFull,
  llmsTxt,
  patternsIn,
  sitesIn,
  sizeOf,
  withoutSiteName,
  type Page,
  type Site,
} from "./site";
import { sortSite } from "./sort";

interface Result {
  sites: Site[];
}

type View = "review" | "files";
type FileName = "llms.txt" | "llms-full.txt" | "current";

/** The texts are left out of the history above this size in all. */
const MAX_SAVED = 900_000;

const forHistory = (r: Result): Result => {
  const size = r.sites.reduce(
    (n, s) => n + Object.values(s.texts).reduce((m, t) => m + t.length, 0),
    0,
  );
  return size <= MAX_SAVED ? r : { sites: r.sites.map((s) => ({ ...s, texts: {} })) };
};

export default function App() {
  const [d, set] = useDraft({
    urls: "",
    limit: "50",
    include: "",
    exclude: "",
    markdownReady: false,
    fullOptional: false,
  });
  const run = useRun();
  const history = useHistory<Result>();
  const [result, setResult] = useState<Result | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [tab, setTab] = useState(0);
  const [view, setView] = useState<View>("review");
  const [file, setFile] = useState<FileName>("llms.txt");
  const [problem, setProblem] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** The pages as the crawl reads them. */
  const [seen, setSeen] = useState<CrawlProgress[]>([]);

  const now = useRef<{ result: Result | null; id: string | null }>({ result: null, id: null });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (next: Result) => {
    now.current.result = next;
    setResult(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const { id, result: r } = now.current;
      if (id && r) history.update(id, forHistory(r));
    }, 500);
  };
  const setSite = (index: number, site: Site) => {
    const r = now.current.result;
    if (r) show({ sites: r.sites.map((s, i) => (i === index ? site : s)) });
  };

  /** The model's part; when it fails the pages stay for sorting by hand. */
  const sort = async (c: RunContext, index: number, of: string) => {
    const site = now.current.result?.sites[index];
    if (!site) return;
    try {
      const next = await sortSite(
        site,
        (o) => ai.json({ ...o, signal: c.signal }),
        (label, note) => {
          c.step(of ? `${label} (${of})` : label);
          c.note(note);
        },
      );
      setSite(index, next);
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      if (c.signal.aborted || code === "denied") throw e;
      setSite(index, { ...site, unsorted: e instanceof Error ? e.message : String(e) });
    }
  };

  const crawl = async (c: RunContext, start: string, of: string): Promise<Site> => {
    const host = new URL(start).host;
    c.step(of ? `Reading ${host} (${of})` : `Reading ${host}`);
    setSeen([]);
    const r = await web.crawl(start, {
      maxPages: Number(d.limit),
      maxDepth: 5,
      include: patternsIn(d.include),
      exclude: patternsIn(d.exclude),
      signal: c.signal,
      onPage: (p) => {
        setSeen((old) => [...old, p]);
        c.note(`${p.read} read, ${p.waiting} to go`);
      },
    });
    const texts: Record<string, string> = {};
    const pages: Page[] = [];
    for (const p of r.pages) {
      if (texts[p.url] !== undefined || !p.content.trim()) continue;
      texts[p.url] = p.content.trim();
      pages.push({
        url: p.url,
        title: p.title?.trim() || p.url.replace(/^https?:\/\//, ""),
        description: p.description?.trim() ?? "",
        lang: p.lang?.trim() ?? "",
        chars: p.content.length,
      });
    }
    if (pages.length === 0) {
      const why = r.skipped[0];
      throw new Error(
        why
          ? `No page of ${host} could be read. ${why.url}: ${why.reason}`
          : `No page of ${host} fits. Look at “Only” and “Leave out” under Options.`,
      );
    }
    // The file the site has now, to compare with; most sites have none.
    const current = await web
      .fetch(new URL("/llms.txt", start).href, { format: "html", signal: c.signal })
      .then((p) => (/^\s*(?:<|$)/.test(p.content) ? null : p.content))
      .catch(() => null);
    return withoutSiteName({
      start,
      host,
      title: pages[0]?.title ?? host,
      summary: pages[0]?.description ?? "",
      sections: [{ name: "Pages", pages }],
      optional: [],
      out: [],
      skipped: r.skipped,
      left: r.left ?? 0,
      current,
      texts,
      unsorted: null,
    });
  };

  const start = () => {
    setProblem(null);
    let list: string[];
    try {
      list = sitesIn(d.urls);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      return;
    }
    void run.start(async (c) => {
      clearTimeout(timer.current);
      now.current = { result: null, id: null };
      setResult(null);
      setSaved(null);
      setTab(0);
      setView("review");
      setFile("llms.txt");
      const failed: string[] = [];
      for (const [i, url] of list.entries()) {
        const of = list.length > 1 ? `${i + 1} of ${list.length}` : "";
        let site: Site;
        try {
          site = await crawl(c, url, of);
        } catch (e) {
          // One site that can't be read doesn't stop the others.
          if (c.signal.aborted || (e as { code?: unknown }).code === "denied" || list.length === 1)
            throw e;
          failed.push(e instanceof Error ? e.message : String(e));
          continue;
        }
        const sites = [...(now.current.result?.sites ?? []), site];
        show({ sites });
        if (now.current.id === null) {
          now.current.id = await history.add({
            title: list.map((u) => new URL(u).host).join(", "),
            note: `${site.sections[0]?.pages.length ?? 0} pages`,
            data: forHistory({ sites }),
          });
          setSaved(now.current.id);
        }
        setTab(sites.length - 1);
        await sort(c, sites.length - 1, of);
      }
      setTab(0);
      if (failed.length) throw new Error(failed.join(" "));
    });
  };

  const at = Math.min(tab, Math.max(0, (result?.sites.length ?? 1) - 1));
  const site = result?.sites[at];
  const o = { markdownReady: d.markdownReady, fullOptional: d.fullOptional };
  const main = site?.sections.reduce((n, s) => n + s.pages.length, 0) ?? 0;
  const hasTexts = site ? Object.keys(site.texts).length > 0 : false;
  const shownFile = file === "current" && !site?.current ? "llms.txt" : file;
  const content = !site
    ? ""
    : shownFile === "llms.txt"
      ? llmsTxt(site, o)
      : shownFile === "current"
        ? (site.current ?? "")
        : hasTexts
          ? llmsFull(site, o)
          : "";
  const slug = site?.host.replace(/[^a-z0-9.-]+/gi, "-") ?? "site";
  const zip = (sites: Site[]) =>
    files.zip(
      sites.flatMap((s) => {
        const folder = sites.length > 1 ? `${s.host.replace(/[^a-z0-9.-]+/gi, "-")}/` : "";
        return [
          { name: `${folder}llms.txt`, data: llmsTxt(s, o) },
          ...(Object.keys(s.texts).length
            ? [{ name: `${folder}llms-full.txt`, data: llmsFull(s, o) }]
            : []),
        ];
      }),
    );

  return (
    <ToolShell
      inputTitle="Website"
      inputActions={
        <HistoryButton
          history={history}
          current={saved}
          disabled={run.busy}
          onOpen={(data, id) => {
            run.clear();
            now.current = { result: data, id };
            setResult(data);
            setSaved(id);
            setTab(0);
            setView("review");
            setFile("llms.txt");
          }}
        />
      }
      run={run}
      runLabel={result ? "Read it again" : "Read the website"}
      canRun={d.urls.trim() !== ""}
      onRun={start}
      input={
        <>
          <Field
            label="Web address"
            error={problem}
            hint="For several sites, one on each line. Each gets its own files."
          >
            <TextArea
              rows={3}
              placeholder="https://example.com"
              value={d.urls}
              onChange={(e) => set({ urls: e.target.value })}
            />
          </Field>
          <Field label="Most pages per site">
            <Select
              value={d.limit}
              onChange={(e) => set({ limit: e.target.value })}
              options={["10", "25", "50"]}
            />
          </Field>
          <Options
            summary={[
              d.include.trim() || d.exclude.trim() ? "chosen paths" : "",
              d.markdownReady ? "Markdown" : "",
            ]
              .filter(Boolean)
              .join(", ")}
          >
            <Field label="Only" hint="Paths, separated by commas. Empty: the whole site.">
              <TextInput
                placeholder="/docs/, /blog/"
                value={d.include}
                onChange={(e) => set({ include: e.target.value })}
              />
            </Field>
            <Field label="Leave out" hint="A star stands for anything.">
              <TextInput
                placeholder="/tag/, /*/print"
                value={d.exclude}
                onChange={(e) => set({ exclude: e.target.value })}
              />
            </Field>
            <Toggle
              label="Optional pages in llms-full.txt too"
              checked={d.fullOptional}
              onChange={(fullOptional) => set({ fullOptional })}
            />
            <Toggle
              label="The server can send Markdown"
              hint="Only when your site answers the header Accept: text/markdown. llms.txt then says so."
              checked={d.markdownReady}
              onChange={(markdownReady) => set({ markdownReady })}
            />
          </Options>
        </>
      }
      resultTabs={
        site && (
          <Segmented
            label="Step"
            value={view}
            onChange={setView}
            options={[
              { value: "review", label: "Review" },
              { value: "files", label: "Files" },
            ]}
          />
        )
      }
      resultActions={
        site &&
        (view === "review" ? (
          <Button size="sm" disabled={run.busy} onClick={() => setView("files")}>
            To the files <ChevronRight />
          </Button>
        ) : (
          <>
            <SaveMenu
              onError={setSaveError}
              disabled={run.busy}
              options={[
                {
                  label: "Both files (ZIP)",
                  name: `llms-${slug}.zip`,
                  mediaType: "application/zip",
                  data: () => zip([site]),
                },
                ...((result?.sites.length ?? 0) > 1
                  ? [
                      {
                        label: "All sites (ZIP)",
                        name: "llms-all-sites.zip",
                        mediaType: "application/zip",
                        data: () => zip(result?.sites ?? []),
                      },
                    ]
                  : []),
                {
                  label: "llms.txt",
                  name: "llms.txt",
                  mediaType: "text/plain",
                  data: () => llmsTxt(site, o),
                },
                ...(hasTexts
                  ? [
                      {
                        label: "llms-full.txt",
                        name: "llms-full.txt",
                        mediaType: "text/plain",
                        data: () => llmsFull(site, o),
                      },
                    ]
                  : []),
              ]}
            />
            <CopyButton text={() => content} disabled={!content} />
          </>
        ))
      }
      fill={Boolean(site)}
    >
      {!site || !result ? (
        run.busy || seen.length > 0 ? (
          <Crawled seen={seen} />
        ) : (
          <EmptyState icon={<Globe />} title="A guide to your website for AI assistants">
            <p>
              llms.txt lists your best pages with a line about each. llms-full.txt has their texts
              as well. Both go into your website's root folder.
            </p>
            <p className="mt-3">
              Oxide reads the site and follows its robots.txt, the AI sorts the pages, and you
              decide what goes in.
            </p>
          </EmptyState>
        )
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {(result.sites.length > 1 || site.unsorted || site.left > 0 || saveError) && (
            <div className="flex shrink-0 flex-col gap-2.5 border-b border-line px-4 py-2.5">
              {result.sites.length > 1 && (
                <div className="overflow-x-auto">
                  <Segmented
                    label="Sites"
                    value={String(at)}
                    onChange={(v) => setTab(Number(v))}
                    options={result.sites.map((s, i) => ({ value: String(i), label: s.host }))}
                  />
                </div>
              )}
              {saveError && (
                <Notice kind="error" onClose={() => setSaveError(null)}>
                  {saveError}
                </Notice>
              )}
              {site.unsorted && !run.busy && (
                <Notice
                  kind="error"
                  title="The AI couldn't sort the pages"
                  actions={
                    hasTexts && (
                      <Button size="sm" onClick={() => void run.start((c) => sort(c, at, ""))}>
                        <RefreshCw /> Try again
                      </Button>
                    )
                  }
                >
                  {site.unsorted} All the pages are in one list below: try again, or sort them
                  yourself.
                </Notice>
              )}
              {site.left > 0 && (
                <Notice kind="warning">
                  The page limit was reached; at least {site.left} more were found. “Only” and
                  “Leave out” under Options choose which pages are read.
                </Notice>
              )}
            </div>
          )}
          {view === "review" ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <Review
                key={`${saved}-${at}`}
                site={site}
                locked={run.busy}
                onChange={(next) => setSite(at, next)}
              />
            </div>
          ) : (
            <>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
                <Segmented
                  label="File"
                  value={shownFile}
                  onChange={setFile}
                  options={[
                    { value: "llms.txt", label: "llms.txt" },
                    { value: "llms-full.txt", label: "llms-full.txt" },
                    ...(site.current
                      ? [{ value: "current" as const, label: "On your site now" }]
                      : []),
                  ]}
                />
                <span className="text-[12px] text-fg-muted tabular-nums">
                  {content && sizeOf(content)}
                </span>
              </div>
              {shownFile === "llms-full.txt" && !hasTexts ? (
                <EmptyState title="The pages' texts weren't kept">
                  They were too long for the history. Read the website again to make this file.
                </EmptyState>
              ) : main === 0 && shownFile !== "current" ? (
                <EmptyState title="No pages chosen">
                  Put at least one page into a section under Review.
                </EmptyState>
              ) : (
                <CodeView name="llms.md" value={content} />
              )}
            </>
          )}
        </div>
      )}
    </ToolShell>
  );
}

/** The addresses as they are read, the newest at the top. */
function Crawled({ seen }: { seen: CrawlProgress[] }) {
  return (
    <ul aria-label="Pages read" className="mx-auto flex w-full max-w-[760px] flex-col">
      {seen.length === 0 && (
        <li className="py-2 text-[13px] text-fg-muted">Opening the website…</li>
      )}
      {[...seen].reverse().map((p) => (
        <li key={p.url} className="border-b border-line py-1.5 text-[13px] last:border-b-0">
          <span className={`block truncate ${p.skipped ? "text-fg-muted" : ""}`}>
            {p.title || p.url}
          </span>
          <span className="block truncate text-[12px] text-fg-muted">
            {p.skipped ? `Skipped: ${p.skipped}` : p.url}
          </span>
        </li>
      ))}
    </ul>
  );
}
