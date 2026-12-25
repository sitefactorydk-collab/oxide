import {
  FileText,
  Image as ImageIcon,
  Table as TableIcon,
  Undo2,
  WandSparkles,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ai, type FileInput } from "oxide";
import {
  Button,
  CodeView,
  CopyButton,
  EmptyState,
  Field,
  FileDrop,
  HistoryButton,
  IconButton,
  MenuButton,
  Notice,
  Options,
  SaveMenu,
  Segmented,
  Select,
  TextInput,
  thumbnail,
  Toggle,
  ToolShell,
  useDraft,
  useHistory,
  useRun,
} from "oxide/ui";
import { Grid, type Place } from "./Grid";
import { Picture } from "./Picture";
import {
  addColumn,
  addRow,
  fillShortRows,
  gridOf,
  removeColumn,
  removeRow,
  setText,
  shortRows,
  tablesIn,
  toCsv,
  toHtml,
  toJson,
  toMarkdown,
  toTsv,
  type HtmlStyle,
  type Table,
} from "./table";

const PDF = "application/pdf";
const ACCEPT = ["image/png", "image/jpeg", "image/webp", ".png", ".jpg", ".jpeg", ".webp", ".pdf"];

const SYSTEM = `You read tables in pictures and write them as HTML.
- Write every table you see as its own <table>, one after the other. Answer with the tables alone: no Markdown, no explanations.
- Copy every text, number, unit and sign exactly as it is written. Don't translate, round, correct or leave out anything. A cell you can't read: write [?].
- An empty cell is an empty <td></td>. Every row covers all the columns.
- Merged cells: colspan and rowspan. Headings, of columns and of rows: <th>. Everything else: <td>.
- A line break in a cell: <br>.
- Look right above each table: a title there belongs to it, as <caption>, the first thing in the <table>.
- The only style allowed is style="text-align: right" (or center) where the picture shows it.`;

interface Source {
  name: string;
  /** A small picture, kept in the history (`null` for a PDF). */
  thumb: string | null;
}

interface Result {
  sources: Source[];
  tables: Table[];
  /** Which source each table is from. */
  from: number[];
}

interface Upload {
  id: number;
  file: File;
  /** For `<img>` (`null` for a PDF). */
  url: string | null;
}

const isPdf = (f: File) => f.type === PDF || f.name.toLowerCase().endsWith(".pdf");

/** What a file is to the model: a picture or a document. */
function forModel(f: File): { images?: FileInput[]; documents?: FileInput[] } {
  return isPdf(f)
    ? { documents: [f.type === PDF ? f : new File([f], f.name, { type: PDF })] }
    : { images: [f] };
}

export default function App() {
  const [d, set] = useDraft<HtmlStyle>({ look: "bare", className: "", responsive: false });
  const run = useRun();
  const history = useHistory<Result>();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  /** The uploads the result was read from (none for one from the history). */
  const [readFrom, setReadFrom] = useState<Upload[]>([]);
  const [past, setPast] = useState<Result[]>([]);
  const [tab, setTab] = useState(0);
  const [view, setView] = useState<"table" | "html">("table");
  const [picture, setPicture] = useState(true);
  const [place, setPlace] = useState<Place | null>(null);
  const [wish, setWish] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const count = useRef(0);

  // Pictures of uploads still in use stay; the others are let go when the app closes.
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (next: Result) => {
    setResult(next);
    if (!saved) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => history.update(saved, next), 500);
  };
  /** A change that Undo takes back. */
  const change = (next: Result) => {
    if (!result) return;
    setPast((p) => [...p.slice(-49), result]);
    show(next);
  };
  const changeTable = (next: Table) =>
    result && change({ ...result, tables: result.tables.map((t, i) => (i === at ? next : t)) });

  const add = (list: File[]) =>
    setUploads((old) => [
      ...old,
      ...list.map((file) => {
        const url = isPdf(file) ? null : URL.createObjectURL(file);
        if (url) urls.current.push(url);
        return { id: ++count.current, file, url };
      }),
    ]);

  const generate = () => {
    const list = uploads;
    void run.start(async (c) => {
      const tables: Table[] = [];
      const from: number[] = [];
      const sources: Source[] = await Promise.all(
        list.map(async (u) => ({
          name: u.file.name,
          thumb: u.url ? await thumbnail(u.file, 120) : null,
        })),
      );
      let id: string | null = null;
      for (const [i, u] of list.entries()) {
        c.step(list.length > 1 ? `Reading ${i + 1} of ${list.length}` : "Reading the table");
        const r = await ai.text({
          system: SYSTEM,
          prompt: "Write the tables in this file as HTML.",
          ...forModel(u.file),
          signal: c.signal,
          onText: (_piece, all) => c.note(`${all.length.toLocaleString("en")} characters`),
        });
        if (r.truncated) c.cutOff();
        const found = tablesIn(r.text);
        tables.push(...found);
        from.push(...found.map(() => i));
        if (tables.length === 0) continue;
        const next = { sources, tables: [...tables], from: [...from] };
        setResult(next);
        if (i === 0 || !id) {
          setPast([]);
          setTab(0);
          setPlace(null);
          setView("table");
          setReadFrom(list);
          id = await history.add({
            title: list.map((x) => x.file.name).join(", "),
            note: `${tables.length} ${tables.length === 1 ? "table" : "tables"}`,
            data: next,
          });
          setSaved(id);
        } else history.update(id, next);
      }
      if (tables.length === 0) {
        throw new Error(
          "The model found no table. Try a sharper picture, or another model that sees images.",
        );
      }
    });
  };

  const at = Math.min(tab, Math.max(0, (result?.tables.length ?? 1) - 1));
  const table = result?.tables[at];
  const source = result ? (result.from[at] ?? 0) : 0;
  const upload = readFrom[source];
  const html = table ? toHtml(table, d) : "";

  const fix = () => {
    if (!table || !result || !wish.trim()) return;
    const base = result;
    void run.start(async (c) => {
      c.step("Correcting the table");
      const r = await ai.text({
        system: `${SYSTEM}\nThe user already has this table and wants something corrected. Change only that, and answer with the whole table.`,
        prompt: `${upload ? "The file shows the original.\n\n" : ""}The table now:\n\n${toHtml(
          table,
          {
            look: "bare",
            className: "",
            responsive: false,
          },
        )}\n\nWhat to correct: ${wish.trim()}`,
        ...(upload ? forModel(upload.file) : {}),
        signal: c.signal,
        onText: (_piece, all) => c.note(`${all.length.toLocaleString("en")} characters`),
      });
      // Half a table would lose rows: the old one stays.
      if (r.truncated) throw new Error("The corrected table was cut off, so nothing was changed.");
      const found = tablesIn(r.text);
      const first = found[0];
      if (!first) throw new Error("The model sent no table back, so nothing was changed.");
      change({
        ...base,
        // One table can become two (“split it after row 5”).
        tables: base.tables.flatMap((t, i) => (i === at ? found : [t])),
        from: base.from.flatMap((f, i) => (i === at ? found.map(() => f) : [f])),
      });
      setPlace(null);
      setWish("");
    });
  };

  const undo = () => {
    const last = past[past.length - 1];
    if (!last) return;
    setPast(past.slice(0, -1));
    show(last);
  };

  const width = table ? Math.max(0, ...gridOf(table).map((r) => r.length)) : 0;
  const short = table ? shortRows(table) : [];
  const here = table && place && place.row < table.rows.length && place.col < width ? place : null;
  const base = (result?.sources[source]?.name ?? "table").replace(/\.[^.]+$/, "");
  const name = `${
    base
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "table"
  }${(result?.tables.length ?? 0) > 1 ? `-${at + 1}` : ""}`;

  return (
    <ToolShell
      inputTitle="Pictures"
      needsVision
      inputActions={
        <HistoryButton
          history={history}
          current={saved}
          disabled={run.busy}
          onOpen={(data, id) => {
            run.clear();
            setResult(data);
            setSaved(id);
            setReadFrom([]);
            setPast([]);
            setTab(0);
            setPlace(null);
            setView("table");
          }}
        />
      }
      run={run}
      runLabel={uploads.length > 1 ? `Read ${uploads.length} files` : "Read the table"}
      canRun={uploads.length > 0}
      onRun={generate}
      input={
        <>
          <FileDrop
            multiple
            compact={uploads.length > 0}
            icon={<ImageIcon />}
            label={uploads.length ? "Add more" : "Paste a screenshot with Ctrl+V"}
            hint={
              uploads.length
                ? "Paste, drop or click"
                : "or drop or choose a file: PNG, JPEG, WebP or PDF, up to 10 MB"
            }
            accept={ACCEPT}
            disabled={run.busy}
            onFiles={add}
          />
          {uploads.length > 0 && (
            <ul aria-label="Files" className="flex flex-col gap-2">
              {uploads.map((u) => (
                <li
                  key={u.id}
                  className="flex items-center gap-3 rounded-[8px] border border-line bg-raised p-2"
                >
                  {u.url ? (
                    <img
                      src={u.url}
                      alt=""
                      className="h-14 w-20 shrink-0 rounded-[6px] border border-line object-cover object-top"
                    />
                  ) : (
                    <span className="flex h-14 w-20 shrink-0 items-center justify-center rounded-[6px] bg-sunken text-fg-muted">
                      <FileText className="size-5" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px]" title={u.file.name}>
                      {u.file.name}
                    </span>
                    <span className="block text-[12px] text-fg-muted">
                      {Math.max(1, Math.round(u.file.size / 1024)).toLocaleString("en")} KB
                    </span>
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
          )}
          <Options
            title="HTML options"
            summary={{ bare: "Bare", basic: "Basic style", class: "Own class" }[d.look]}
          >
            <Field label="Style">
              <Select
                value={d.look}
                onChange={(e) => set({ look: e.target.value as HtmlStyle["look"] })}
                options={[
                  { value: "bare", label: "Bare: your site's style" },
                  { value: "basic", label: "Basic: borders and padding" },
                  { value: "class", label: "Your own CSS class" },
                ]}
              />
            </Field>
            {d.look === "class" && (
              <Field label="CSS class">
                <TextInput
                  placeholder="e.g. uk-table uk-table-striped"
                  value={d.className}
                  onChange={(e) => set({ className: e.target.value })}
                />
              </Field>
            )}
            <Toggle
              label="Scrolls sideways on phones"
              checked={d.responsive}
              onChange={(responsive) => set({ responsive })}
            />
          </Options>
        </>
      }
      resultTabs={
        table && (
          <>
            <Segmented
              label="View"
              value={view}
              onChange={setView}
              options={[
                { value: "table", label: "Table" },
                { value: "html", label: "HTML" },
              ]}
            />
            {upload?.url && (
              <Button
                size="sm"
                kind="ghost"
                aria-pressed={picture}
                className={picture ? "bg-active text-fg" : undefined}
                onClick={() => setPicture(!picture)}
              >
                <ImageIcon /> Picture
              </Button>
            )}
          </>
        )
      }
      resultActions={
        table && (
          <>
            <SaveMenu
              onError={setSaveError}
              options={[
                {
                  label: "HTML",
                  name: `${name}.html`,
                  mediaType: "text/html",
                  data: () => `${html}\n`,
                },
                {
                  label: "CSV for Excel (;)",
                  name: `${name}.csv`,
                  mediaType: "text/csv",
                  // The mark at the start tells Excel that æ, ø and å are UTF-8.
                  data: () => `\uFEFF${toCsv(table, ";")}`,
                },
                {
                  label: "CSV with commas",
                  name: `${name}.csv`,
                  mediaType: "text/csv",
                  data: () => toCsv(table),
                },
                {
                  label: "Markdown",
                  name: `${name}.md`,
                  mediaType: "text/markdown",
                  data: () => toMarkdown(table),
                },
                {
                  label: "JSON",
                  name: `${name}.json`,
                  mediaType: "application/json",
                  data: () => toJson(table),
                },
              ]}
            />
            {view === "table" ? (
              <CopyButton key="excel" label="Copy for Excel" text={() => toTsv(table)} />
            ) : (
              <CopyButton key="html" label="Copy HTML" text={html} />
            )}
          </>
        )
      }
      fill={Boolean(table)}
    >
      {!table || !result ? (
        <EmptyState icon={<TableIcon />} title="From a picture to a real table">
          Take a screenshot of a table (Windows+Shift+S) and press Ctrl+V here. You can correct the
          cells beside the picture, and then copy the table for Excel or your website.
        </EmptyState>
      ) : (
        <div className="@container flex min-h-0 flex-1 flex-col">
          {(result.tables.length > 1 || saveError || short.length > 0) && (
            <div className="flex shrink-0 flex-col gap-2.5 border-b border-line px-4 py-2.5">
              {result.tables.length > 1 && (
                <div className="overflow-x-auto">
                  <Segmented
                    label="Tables"
                    value={String(at)}
                    onChange={(v) => {
                      setTab(Number(v));
                      setPlace(null);
                    }}
                    options={result.tables.map((_, i) => ({
                      value: String(i),
                      label: `Table ${i + 1}`,
                    }))}
                  />
                </div>
              )}
              {saveError && (
                <Notice kind="error" onClose={() => setSaveError(null)}>
                  {saveError}
                </Notice>
              )}
              {short.length > 0 && (
                <Notice
                  kind="warning"
                  title={
                    short.length === 1
                      ? `Row ${(short[0]?.row ?? 0) + 1} has too few columns`
                      : `Rows ${short.map((s) => s.row + 1).join(", ")} have too few columns`
                  }
                  actions={
                    <Button size="sm" onClick={() => changeTable(fillShortRows(table))}>
                      Add empty cells
                    </Button>
                  }
                >
                  Compare with the picture: a merged cell may be missing.
                </Notice>
              )}
            </div>
          )}
          {view === "html" ? (
            <CodeView name="table.html" value={html} />
          ) : (
            <>
              <div className="flex min-h-0 flex-1 flex-col @[560px]:flex-row">
                {picture && upload?.url && (
                  <div className="flex min-h-0 flex-1 border-b border-line @[560px]:border-r @[560px]:border-b-0">
                    <Picture key={upload.id} src={upload.url} name={upload.file.name} />
                  </div>
                )}
                <div className="flex min-h-0 min-w-0 flex-[1.4] flex-col">
                  <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-3">
                    <span className="min-w-0 flex-1 truncate text-[12px] text-fg-muted">
                      {table.rows.length} rows, {width} columns. Click a cell to change it.
                    </span>
                    <IconButton label="Undo" disabled={!past.length || run.busy} onClick={undo}>
                      <Undo2 />
                    </IconButton>
                    <MenuButton
                      label="Rows and columns"
                      disabled={!here || run.busy}
                      items={
                        here
                          ? [
                              {
                                label: "Add a row above",
                                onSelect: () => changeTable(addRow(table, here.row)),
                              },
                              {
                                label: "Add a row below",
                                onSelect: () => changeTable(addRow(table, here.row + 1)),
                              },
                              {
                                label: "Delete the row",
                                disabled: table.rows.length < 2,
                                onSelect: () => changeTable(removeRow(table, here.row)),
                              },
                              {
                                label: "Add a column before",
                                onSelect: () => changeTable(addColumn(table, here.col)),
                              },
                              {
                                label: "Add a column after",
                                onSelect: () => changeTable(addColumn(table, here.col + 1)),
                              },
                              {
                                label: "Delete the column",
                                disabled: width < 2,
                                onSelect: () => changeTable(removeColumn(table, here.col)),
                              },
                            ]
                          : []
                      }
                    />
                  </div>
                  <div className="min-h-0 flex-1 overflow-auto p-4">
                    <Grid
                      table={table}
                      selected={here}
                      locked={run.busy}
                      onSelect={setPlace}
                      onText={(row, index, text) => changeTable(setText(table, row, index, text))}
                    />
                  </div>
                </div>
              </div>
              <form
                className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-2.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!run.busy) fix();
                }}
              >
                <TextInput
                  aria-label="What to correct"
                  placeholder="What is wrong? e.g. the third column is prices with decimals"
                  value={wish}
                  onChange={(e) => setWish(e.target.value)}
                />
                <Button type="submit" disabled={run.busy || !wish.trim()}>
                  <WandSparkles /> Fix with AI
                </Button>
              </form>
            </>
          )}
        </div>
      )}
    </ToolShell>
  );
}
