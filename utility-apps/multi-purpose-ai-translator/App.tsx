import {
  BookA,
  FileText,
  Image as ImageIcon,
  Languages,
  RefreshCw,
  Settings2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ai, files, storage, type FileInput } from "oxide";
import {
  Button,
  CodeView,
  CopyButton,
  EmptyState,
  Field,
  FileDrop,
  HistoryButton,
  IconButton,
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
  type SaveOption,
} from "oxide/ui";
import { GlossaryDialog, StylesDialog } from "./Dialogs";
import {
  build,
  extOf,
  KINDS,
  kindOfFile,
  kindOfText,
  split,
  whole,
  withNotes,
  type Doc,
  type Kind,
} from "./doc";
import { glossaryFor, translate, type Rules, type Term } from "./engine";
import { foreignCharacters } from "./scripts";
import { codeOf, LANGUAGES } from "./languages";
import { Passages } from "./Passages";
import { toRtf, withBreaks } from "./rtf";
import { DEFAULT_STYLES, readStyles, type Style } from "./styles";

/** Kept under this name since the first version. */
const STYLES_KEY = "instructions";
const GLOSSARY_KEY = "glossary";
const PICTURES = [".png", ".jpg", ".jpeg", ".webp"];
const ACCEPT = [
  ...[".txt", ".md", ".markdown", ".html", ".htm", ".ini", ".po", ".pot", ".json", ".xml", ".csv"],
  ...[".pdf", ...PICTURES, "image/png", "image/jpeg", "image/webp", "application/pdf"],
];

interface Result {
  docs: Doc[];
  target: string;
  /** The translator's remarks on the source. */
  notes: string;
}

interface Upload {
  id: number;
  file: File;
}

type View = "result" | "passages" | "page" | "notes";

const isPicture = (f: File) =>
  f.type.startsWith("image/") || PICTURES.includes(`.${extOf(f.name)}`);
const isPdf = (f: File) => f.type === "application/pdf" || extOf(f.name) === "pdf";

/** What a picture or PDF is to the model. */
function forModel(f: File): { images?: FileInput[]; documents?: FileInput[] } {
  if (!isPdf(f)) return { images: [f] };
  return {
    documents: [
      f.type === "application/pdf" ? f : new File([f], f.name, { type: "application/pdf" }),
    ],
  };
}

/** The page for looking at: its links lead to a new window, which its frame can't open. */
const withoutLinks = (html: string) => {
  const base = '<base target="_blank">';
  return /<head\b[^>]*>/i.test(html)
    ? html.replace(/<head\b[^>]*>/i, (head) => head + base)
    : html.replace(/^\s*(?:<!doctype[^>]*>)?/i, (start) => start + base);
};

/** Notes begin with a heading, also when the model forgot it. */
const headed = (notes: string) =>
  !notes || /^#/.test(notes) ? notes : `## Translator's notes\n\n${notes}`;

const words = (s: string) => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;

export default function App() {
  const [d, set] = useDraft({
    from: "text" as "text" | "files",
    text: "",
    treatAs: "auto" as "auto" | Kind,
    target: "English",
    recent: [] as string[],
    style: "standard",
    extra: "",
    onlyMissing: true,
    notes: false,
    notesIn: "English",
    copyNotes: true,
  });
  const run = useRun();
  const history = useHistory<Result>();
  const [styles, setStyles] = useState<Style[]>(DEFAULT_STYLES);
  const [glossary, setGlossary] = useState<Term[]>([]);
  const [dialog, setDialog] = useState<"styles" | "glossary" | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [tab, setTab] = useState(0);
  const [view, setView] = useState<View>("result");
  const [problem, setProblem] = useState<string | null>(null);
  const count = useRef(0);

  useEffect(() => {
    void storage
      .get(STYLES_KEY)
      .then((s) => s !== undefined && setStyles(readStyles(s)))
      .catch(() => undefined);
    void storage
      .get<Term[]>(GLOSSARY_KEY)
      .then((g) => Array.isArray(g) && setGlossary(g))
      .catch(() => undefined);
  }, []);
  const keepStyles = (next: Style[]) => {
    setStyles(next);
    void storage.set(STYLES_KEY, next).catch(() => undefined);
  };
  const keepGlossary = (next: Term[]) => {
    setGlossary(next);
    void storage.set(GLOSSARY_KEY, next).catch(() => undefined);
  };
  const style = styles.find((s) => s.id === d.style) ?? styles[0] ?? (DEFAULT_STYLES[0] as Style);

  // The newest result: many passages arrive between two drawings.
  const now = useRef<{ result: Result | null; id: string | null }>({ result: null, id: null });
  const frame = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saving = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(frame.current);
      clearTimeout(saving.current);
    },
    [],
  );
  const draw = () => {
    clearTimeout(frame.current);
    frame.current = undefined;
    setResult(now.current.result);
  };
  const change = (next: Result) => {
    now.current.result = next;
    frame.current ??= setTimeout(draw, 80);
  };
  const keep = () => {
    clearTimeout(saving.current);
    saving.current = setTimeout(() => {
      const { id, result: r } = now.current;
      if (id && r) history.update(id, r);
    }, 500);
  };
  const putUnit = (doc: number, unit: number, target: string | null, why?: string) => {
    const r = now.current.result;
    if (!r) return;
    change({
      ...r,
      docs: r.docs.map((x, i) =>
        i === doc
          ? {
              ...x,
              units: x.units.map((u, j) => (j === unit ? { ...u, target, problem: why } : u)),
            }
          : x,
      ),
    });
  };

  const rules = (): Rules => ({
    target: d.target.trim(),
    style: style.description,
    extra: d.extra,
    glossary,
  });

  /** Translates some passages of one document. */
  const passages = (c: RunContext, doc: number, which: number[], r: Rules, of: string) =>
    translate(
      now.current.result?.docs[doc]?.units ?? [],
      which,
      r,
      async (o, onText) => {
        const a = await ai.text({
          ...o,
          signal: c.signal,
          onText: (_piece, all) => onText(all),
        });
        return { text: a.text, truncated: a.truncated === true };
      },
      (i, target, why) => putUnit(doc, i, target, why),
      (done, all) => {
        c.step(of);
        c.note(all > 1 ? `${done} of ${all} passages` : null);
      },
    );

  /** A picture, a PDF or a summary: one answer, as Markdown. `from` goes on with a cut one. */
  const oneGo = async (
    c: RunContext,
    doc: number,
    r: Rules,
    file: File | null,
    source: string,
    from = "",
    wrong = "",
  ): Promise<void> => {
    c.step(file ? `Reading ${file.name}` : "Writing");
    const a = await ai.text({
      system: [
        `You are a professional translator. You translate into ${r.target}.`,
        `Style: ${r.style}`,
        file
          ? `Translate all the text in the file, in reading order, as Markdown: headings, lists and tables where the original has them. When text stands in separate places in a picture (a sign, a label, a caption), begin each with a short name of the place in bold, in ${r.target}.`
          : `Answer in ${r.target}, as Markdown.`,
        "Answer with the result alone: no introduction and no comments.",
      ].join("\n"),
      prompt: [
        r.extra.trim() && `For this text: ${r.extra.trim()}`,
        glossaryFor(source, r.glossary) ||
          (file && r.glossary.length
            ? glossaryFor(r.glossary.map((t) => t.word).join(" "), r.glossary)
            : ""),
        file ? `Translate this file into ${r.target}.` : `The text:\n\n${source}`,
        wrong && `Last time the answer had ${wrong}. Write it in ${r.target} alone.`,
        from &&
          `You have written the first part already. It ends like this:\n\n${from.slice(-600)}\n\nGo on from exactly there, without repeating anything.`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      ...(file ? forModel(file) : {}),
      signal: c.signal,
      onText: (_piece, all) => {
        c.note(`${words(all).toLocaleString("en")} words`);
        putUnit(doc, 0, from + all);
      },
    });
    putUnit(doc, 0, a.truncated ? from + a.text : (from + a.text).trim());
    if (a.truncated) return c.cutOff();
    // What a picture says isn't known here, so only a text can be checked.
    const strange =
      !file &&
      foreignCharacters(from + a.text, r.target, [source, r.extra, ...r.glossary.map((t) => t.to)]);
    if (!strange) return;
    if (!wrong) return oneGo(c, doc, r, file, source, from, strange);
    putUnit(doc, 0, (from + a.text).trim(), strange);
  };

  /** Remarks on the source, apart from the translation. */
  const remarks = async (c: RunContext, r: Rules) => {
    c.step("Writing the notes");
    const docs = now.current.result?.docs ?? [];
    const pairs = docs
      .flatMap((x) => x.units)
      .filter((u) => u.target)
      .map((u) => (u.source ? `${u.source}\n→ ${u.target}` : u.target))
      .join("\n\n")
      .slice(0, 16_000);
    const a = await ai.text({
      system: `You are a translator writing to the person who ordered a translation into ${r.target}. Write short notes in ${d.notesIn}. Begin with the heading “## Translator's notes”, translated into ${d.notesIn}; then a Markdown list: mistakes in the source, unclear places and how you understood them, and choices worth knowing. Only what is useful; when there is nothing, say so in one sentence.`,
      prompt: `The source and its translation:\n\n${pairs}`,
      signal: c.signal,
    });
    if (now.current.result) change({ ...now.current.result, notes: headed(a.text.trim()) });
  };

  const start = () => {
    setProblem(null);
    const r = rules();
    const list = d.from === "files" ? uploads.map((u) => u.file) : null;
    set({
      target: r.target,
      recent: [r.target, ...d.recent.filter((x) => x !== r.target)].slice(0, 5),
    });
    void run.start(async (c) => {
      c.step("Reading");
      const code = codeOf(r.target);
      const options = { onlyMissing: d.onlyMissing, code };
      const sources: Array<{ file: File | null; text: string }> = [];
      const docs: Doc[] = [];
      if (list) {
        for (const f of list) {
          if (isPdf(f) || isPicture(f)) {
            docs.push(whole(f.name, "scan", ""));
            sources.push({ file: f, text: "" });
            continue;
          }
          const text = await files.readText(f);
          docs.push(
            style.whole
              ? whole(f.name, "markdown", text)
              : split(f.name, kindOfFile(f.name) ?? kindOfText(text), text, options),
          );
          sources.push({ file: null, text });
        }
      } else {
        const kind = d.treatAs === "auto" ? kindOfText(d.text) : d.treatAs;
        docs.push(
          style.whole ? whole("Text", "markdown", d.text) : split("Text", kind, d.text, options),
        );
        sources.push({ file: null, text: d.text });
      }
      if (docs.every((x) => x.units.length === 0)) {
        throw new Error(
          docs.some((x) => x.kind === "po") && d.onlyMissing
            ? "Everything in this file is translated already. Turn off “Only what is missing” to translate it again."
            : "There is nothing to translate in it.",
        );
      }
      now.current = { result: { docs, target: r.target, notes: "" }, id: null };
      setSaved(null);
      setTab(0);
      setView("result");
      draw();
      const title = list
        ? list.map((f) => f.name).join(", ")
        : d.text
            .trim()
            .split("\n")[0]
            ?.replace(/<[^>]*>/g, " ")
            .trim() || "Text";
      now.current.id = await history.add({
        title,
        note: r.target,
        data: now.current.result as Result,
      });
      setSaved(now.current.id);
      try {
        for (const [i, doc] of docs.entries()) {
          if (docs.length > 1) setTab(i);
          const src = sources[i];
          if (doc.kind === "scan" || style.whole) {
            await oneGo(c, i, r, src?.file ?? null, src?.text ?? "");
          } else {
            const of = docs.length > 1 ? `Translating ${i + 1} of ${docs.length}` : "Translating";
            await passages(
              c,
              i,
              doc.units.map((_, n) => n),
              r,
              of,
            );
          }
        }
        if (d.notes) await remarks(c, r);
      } finally {
        // Also what had come when it was stopped or failed.
        draw();
        keep();
      }
    });
  };

  const again = (which: number[], doc = at) => {
    // The language it was made in, whatever is chosen now.
    const r = { ...rules(), target: result?.target ?? d.target };
    void run.start(async (c) => {
      try {
        await passages(c, doc, which, r, "Translating again");
      } finally {
        draw();
        keep();
      }
    });
  };

  const at = Math.min(tab, Math.max(0, (result?.docs.length ?? 1) - 1));
  const doc = result?.docs[at];
  const open = doc?.units.flatMap((u, i) => (u.target === null ? [i] : [])) ?? [];
  const toCheck = doc?.units.filter((u) => u.problem && u.target !== null).length ?? 0;
  const single = doc?.kind === "scan" || (doc?.pieces.length === 1 && doc.units[0]?.raw === "");
  const text = doc ? build(doc) : "";
  const copied = doc && d.copyNotes ? withNotes(text, doc.kind, result?.notes ?? "") : text;
  const code = result ? codeOf(result.target) || result.target.toLowerCase().slice(0, 12) : "";
  /** `side.html` → `side.da.html` */
  const nameOf = (x: Doc, ext?: string) => {
    const base = x.name.replace(/\.[^.]+$/, "") || "translation";
    const own = extOf(x.name);
    const e = ext ?? (x.kind === "scan" || !own ? KINDS[x.kind].ext : own === "pot" ? "po" : own);
    return `${x.name === "Text" ? "translation" : base}.${code}.${e}`;
  };
  const showsMarkdown = doc?.kind === "markdown" || doc?.kind === "scan";
  const isProse = showsMarkdown || doc?.kind === "text";

  const goOn = () => {
    const last = doc?.units[0]?.target ?? "";
    const file = uploads.find((u) => u.file.name === doc?.name)?.file ?? null;
    const source = doc?.units[0]?.source ?? "";
    if (!last || (doc?.kind === "scan" && !file)) return;
    const r = { ...rules(), target: result?.target ?? d.target };
    void run.start(async (c) => {
      try {
        await oneGo(c, at, r, file, source, last);
      } finally {
        draw();
        keep();
      }
    });
  };

  const canRun =
    d.target.trim() !== "" && (d.from === "text" ? d.text.trim() !== "" : uploads.length > 0);
  const kindNow = d.text.trim() ? kindOfText(d.text) : null;
  const hasPo =
    d.from === "files"
      ? uploads.some((u) => kindOfFile(u.file.name) === "po")
      : (d.treatAs === "auto" ? kindNow : d.treatAs) === "po";
  const needsVision = d.from === "files" && uploads.some((u) => isPicture(u.file));

  const saveOptions: SaveOption[] = doc
    ? [
        {
          label: KINDS[doc.kind].label.replace("Picture or PDF", "Markdown"),
          name: nameOf(doc),
          mediaType: KINDS[doc.kind].type,
          data: () => text,
        },
        ...(isProse
          ? [
              {
                label: "Rich Text (Word)",
                name: nameOf(doc, "rtf"),
                mediaType: "application/rtf",
                data: () => toRtf(text),
              },
            ]
          : []),
        ...((result?.docs.length ?? 0) > 1
          ? [
              {
                label: "All files (ZIP)",
                name: `translation.${code}.zip`,
                mediaType: "application/zip",
                data: () =>
                  files.zip(
                    (result as Result).docs.map((x, i) => ({
                      // Two files may have the same name.
                      name:
                        (result as Result).docs.findIndex((y) => nameOf(y) === nameOf(x)) === i
                          ? nameOf(x)
                          : `${i + 1}-${nameOf(x)}`,
                      data: build(x),
                    })),
                  ),
              },
            ]
          : []),
      ]
    : [];

  const views: Array<{ value: View; label: string }> = [
    { value: "result", label: doc && !isProse ? "Code" : "Translation" },
    ...(doc?.kind === "html" ? [{ value: "page" as const, label: "Page" }] : []),
    ...(doc && !single ? [{ value: "passages" as const, label: "Side by side" }] : []),
    ...(result?.notes ? [{ value: "notes" as const, label: "Notes" }] : []),
  ];
  const shownView = views.some((v) => v.value === view) ? view : "result";

  return (
    <>
      <ToolShell
        halves
        inputTitle="Source"
        needsVision={needsVision}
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
              setView("result");
            }}
          />
        }
        run={run}
        runLabel={`Translate${d.target.trim() ? ` into ${d.target.trim()}` : ""}`}
        canRun={canRun}
        onRun={start}
        onContinue={single ? goOn : undefined}
        input={
          <>
            <Segmented
              fill
              label="What to translate"
              value={d.from}
              onChange={(from) => set({ from })}
              options={[
                { value: "text", label: "Text" },
                { value: "files", label: uploads.length ? `Files (${uploads.length})` : "Files" },
              ]}
            />
            {d.from === "text" ? (
              <Field
                label="Text"
                aside={
                  d.text.trim()
                    ? `${words(d.text).toLocaleString("en")} words · ${KINDS[d.treatAs === "auto" ? (kindNow ?? "text") : d.treatAs].label}`
                    : undefined
                }
              >
                <TextArea
                  rows={12}
                  placeholder="Paste text, HTML or a language file here"
                  value={d.text}
                  onChange={(e) => set({ text: e.target.value })}
                />
              </Field>
            ) : (
              uploads.length > 0 && (
                <ul aria-label="Files" className="flex flex-col gap-1.5">
                  {uploads.map((u) => (
                    <li
                      key={u.id}
                      className="flex items-center gap-2.5 rounded-[8px] border border-line bg-raised py-1 pr-1 pl-3"
                    >
                      <span className="text-fg-muted [&_svg]:size-4">
                        {isPicture(u.file) ? <ImageIcon /> : <FileText />}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13px]" title={u.file.name}>
                        {u.file.name}
                      </span>
                      <IconButton
                        label={`Remove ${u.file.name}`}
                        disabled={run.busy}
                        onClick={() => setUploads(uploads.filter((x) => x.id !== u.id))}
                      >
                        <X />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              )
            )}
            <FileDrop
              multiple
              compact={d.from === "text" || uploads.length > 0}
              icon={<FileText />}
              label={uploads.length ? "Add more files" : "Add files"}
              hint="Text, Markdown, HTML, ini, po, JSON, XML, CSV, pictures or PDF"
              accept={ACCEPT}
              disabled={run.busy}
              onFiles={(list) => {
                setUploads((old) => [
                  ...old,
                  ...list.map((file) => ({ id: ++count.current, file })),
                ]);
                set({ from: "files" });
              }}
            />
            <Field label="Into" hint="Choose a language or write any other.">
              <TextInput
                list="languages"
                value={d.target}
                onFocus={(e) => e.target.select()}
                onChange={(e) => set({ target: e.target.value })}
              />
            </Field>
            <datalist id="languages">
              {[...new Set([...d.recent, ...LANGUAGES])].map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
            {d.recent.filter((l) => l !== d.target).length > 0 && (
              <div className="-mt-2 flex flex-wrap gap-1.5">
                {d.recent
                  .filter((l) => l !== d.target)
                  .slice(0, 4)
                  .map((l) => (
                    <Button key={l} size="sm" onClick={() => set({ target: l })}>
                      {l}
                    </Button>
                  ))}
              </div>
            )}
            <Field
              label="Style"
              aside={
                <Button size="sm" kind="ghost" onClick={() => setDialog("styles")}>
                  <Settings2 /> Styles
                </Button>
              }
            >
              <Select
                value={style.id}
                onChange={(e) => set({ style: e.target.value })}
                options={styles.map((s) => ({ value: s.id, label: s.name }))}
              />
            </Field>
            {hasPo && (
              <Toggle
                label="Only what is missing"
                hint="Texts in the .po file that have a translation keep it."
                checked={d.onlyMissing}
                onChange={(onlyMissing) => set({ onlyMissing })}
              />
            )}
            <Options
              summary={[
                glossary.length
                  ? `${glossary.length} ${glossary.length === 1 ? "word" : "words"}`
                  : "",
                d.extra.trim() ? "instructions" : "",
                d.notes ? "notes" : "",
              ]
                .filter(Boolean)
                .join(", ")}
            >
              <Button className="self-start" onClick={() => setDialog("glossary")}>
                <BookA /> Glossary{glossary.length ? ` (${glossary.length})` : ""}
              </Button>
              <Field label="Instructions for this text">
                <TextArea
                  rows={2}
                  placeholder="e.g. it is for children; keep the headings short"
                  value={d.extra}
                  onChange={(e) => set({ extra: e.target.value })}
                />
              </Field>
              {d.from === "text" && (
                <Field label="Treat the text as">
                  <Select
                    value={d.treatAs}
                    onChange={(e) => set({ treatAs: e.target.value as "auto" | Kind })}
                    options={[
                      { value: "auto", label: "Detect automatically" },
                      ...(Object.keys(KINDS) as Kind[])
                        .filter((k) => k !== "scan")
                        .map((k) => ({ value: k, label: KINDS[k].label })),
                    ]}
                  />
                </Field>
              )}
              <Toggle
                label="Notes from the translator"
                hint="On mistakes and unclear places in the source, and on choices worth knowing."
                checked={d.notes}
                onChange={(notes) => set({ notes })}
              />
              {d.notes && (
                <Field label="Notes in">
                  <TextInput
                    list="languages"
                    value={d.notesIn}
                    onChange={(e) => set({ notesIn: e.target.value })}
                  />
                </Field>
              )}
              {(d.notes || result?.notes) && (
                <Toggle
                  label="Include the notes when copying"
                  hint="After the translation; in code as comments. JSON, CSV and saved files stay without."
                  checked={d.copyNotes}
                  onChange={(copyNotes) => set({ copyNotes })}
                />
              )}
            </Options>
          </>
        }
        resultTabs={
          doc && <Segmented label="View" value={shownView} onChange={setView} options={views} />
        }
        resultActions={
          doc && (
            <>
              <SaveMenu onError={setProblem} options={saveOptions} disabled={run.busy} />
              <CopyButton
                text={() => (shownView === "notes" ? (result?.notes ?? "") : copied)}
                disabled={run.busy}
              />
            </>
          )
        }
        fill={Boolean(doc)}
      >
        {!doc || !result ? (
          <EmptyState icon={<Languages />} title="Translate texts and whole files">
            Long texts are translated passage by passage, so nothing is cut off. In web pages and
            language files only the words change; tags, keys and placeholders stay.
          </EmptyState>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            {(result.docs.length > 1 ||
              problem ||
              (!run.busy && ((open.length > 0 && !single) || toCheck > 0))) && (
              <div className="flex shrink-0 flex-col gap-2.5 border-b border-line px-4 py-2.5">
                {result.docs.length > 1 && (
                  <div className="overflow-x-auto">
                    <Segmented
                      label="Files"
                      value={String(at)}
                      onChange={(v) => setTab(Number(v))}
                      options={result.docs.map((x, i) => ({ value: String(i), label: x.name }))}
                    />
                  </div>
                )}
                {problem && (
                  <Notice kind="error" onClose={() => setProblem(null)}>
                    {problem}
                  </Notice>
                )}
                {!run.busy && open.length > 0 && !single && (
                  <Notice
                    kind="warning"
                    title={`${open.length} of ${doc.units.length} passages aren't translated`}
                    actions={
                      <Button size="sm" onClick={() => again(open)}>
                        <RefreshCw /> Translate the rest
                      </Button>
                    }
                  >
                    They are in the file as they were.
                  </Notice>
                )}
                {!run.busy && toCheck > 0 && (
                  <Notice
                    kind="warning"
                    title={`${toCheck} ${toCheck === 1 ? "passage needs" : "passages need"} a look`}
                    actions={
                      shownView !== "passages" &&
                      !single && (
                        <Button size="sm" onClick={() => setView("passages")}>
                          Show side by side
                        </Button>
                      )
                    }
                  >
                    {single
                      ? `It has ${doc.units[0]?.problem}.`
                      : "A placeholder, a link or a word that should stay has changed, or there are characters from another language in it."}
                  </Notice>
                )}
              </div>
            )}
            {shownView === "page" ? (
              <iframe
                title="The translated page"
                // Nothing in the page runs, and it can't reach the app.
                sandbox=""
                srcDoc={withoutLinks(text)}
                className="min-h-0 w-full flex-1 border-0"
                style={{ background: "#ffffff" }}
              />
            ) : shownView === "result" && !isProse ? (
              <CodeView name={`x.${KINDS[doc.kind].ext}`} value={text} />
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {shownView === "passages" ? (
                  <Passages
                    key={`${saved}-${at}`}
                    doc={doc}
                    busy={run.busy}
                    onAgain={again}
                    onEdit={(i, t) => {
                      putUnit(at, i, t);
                      draw();
                      keep();
                    }}
                  />
                ) : shownView === "notes" ? (
                  <Markdown text={result.notes} />
                ) : showsMarkdown ? (
                  <Markdown text={text} />
                ) : (
                  <p className="text-[14px] leading-[1.7] break-words whitespace-pre-wrap select-text">
                    {text}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </ToolShell>
      <StylesDialog
        open={dialog === "styles"}
        styles={styles}
        onClose={() => setDialog(null)}
        onChange={keepStyles}
        onChoose={(id) => set({ style: id })}
      />
      <GlossaryDialog
        open={dialog === "glossary"}
        terms={glossary}
        onClose={() => setDialog(null)}
        onChange={keepGlossary}
      />
    </>
  );
}

function Markdown({ text }: { text: string }) {
  return (
    <div className="space-y-3 text-[14px] leading-[1.7] break-words select-text [&_blockquote]:border-l-2 [&_blockquote]:border-line-strong [&_blockquote]:pl-3 [&_code]:font-[family-name:var(--ox-font-mono)] [&_code]:text-[13px] [&_h1]:text-[20px] [&_h1]:font-medium [&_h2]:text-[17px] [&_h2]:font-medium [&_h3]:font-medium [&_hr]:border-line [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-line [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc [&_ul]:pl-5">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        // A link would open in place of the app.
        components={{ a: ({ children, href }) => <u title={href}>{children}</u> }}
      >
        {withBreaks(text)}
      </ReactMarkdown>
    </div>
  );
}
