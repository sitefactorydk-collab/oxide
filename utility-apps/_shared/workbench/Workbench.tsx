import {
  ArrowLeft,
  Copy,
  Download,
  FilePlus,
  FolderOpen,
  FolderPlus,
  History,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { files, folder, storage, type FolderInfo } from "oxide";
import {
  Button,
  CodeView,
  CopyButton,
  EmptyState,
  IconButton,
  Notice,
  Select,
  TextInput,
  useDraft,
  useFileDrop,
  useRun,
  WorkbenchShell,
} from "oxide/ui";
import { AiPanel } from "./AiPanel";
import { Browser } from "./Browser";
import {
  changesOf,
  checkpointsOf,
  discard,
  forget,
  gonePlugins,
  moveAway,
  nameOf,
  noteAfter,
  noteUndone,
  openPaths,
  preview,
  restore,
  revive,
  snapshot,
  undoable,
  type Checkpoint,
  type CheckpointKind,
  type Gone,
} from "./checkpoints";
import { Compare } from "./Compare";
import {
  Ask,
  CheckpointsDialog,
  CloneDialog,
  GoneDialog,
  NameDialog,
  NewDialog,
  RestoreDialog,
  SettingsDialog,
  VersionDialog,
  type NewPlugin,
} from "./Dialogs";
import {
  aside,
  asPluginFiles,
  itemOf,
  loadPlugin,
  readItems,
  readZip,
  swapIn,
  zipOf,
  type ImportFile,
  type Loaded,
} from "./disk";
import { FileTree } from "./FileTree";
import { forgetLog, readLog, writeLog } from "./log";
import { phpProblems } from "./php";
import { MAX_PROMPT_FILE, planProblem, runPlan, type PlanStep } from "./plan";
import type { Question } from "./Steps";
import { baseName, brief, cleanPath, formatSize, message, renamer, when } from "./text";
import {
  capital,
  DEFAULT_SETTINGS,
  plural,
  pluginNoun,
  type Change,
  type Item,
  type LogEntry,
  type Platform,
  type PluginFile,
  type Settings,
  type VersionPlace,
} from "./types";
import { editedSince, type EditedSince } from "./undo";
import { versionProblem, withVersion } from "./versions";

type Modal =
  | { kind: "new" }
  | { kind: "settings" }
  | { kind: "gone" }
  | { kind: "checkpoints" }
  | { kind: "clone"; item: Item }
  | { kind: "delete"; item: Item }
  | { kind: "replace"; folderName: string; files: ImportFile[] }
  | { kind: "leave"; then: () => void }
  | { kind: "undo"; point: Checkpoint; changes: Change[]; edited: EditedSince[] }
  | { kind: "restore"; point: Checkpoint }
  | { kind: "version"; places: VersionPlace[] }
  | { kind: "newFile"; dir: boolean }
  | { kind: "renameFile"; path: string }
  | { kind: "deleteFile"; path: string };

/** A comparison in the place of the code. */
interface Comparing {
  /** What an AI change did, or what restoring would do. */
  kind: "change" | "restore";
  pointId: string;
  changes: Change[];
  others: string[];
}

const inside = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`);

export function Workbench({ platform: P }: { platform: Platform }) {
  const { kinds, noun, nounPlural } = P;
  const run = useRun();
  const [view, setView] = useDraft({ sort: "name" as "name" | "changed", only: false }, "browser");
  const [home, setHome] = useState<FolderInfo | null | undefined>(undefined);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [items, setItems] = useState<Item[] | null>(null);
  const [gone, setGone] = useState<Gone[]>([]);
  const [scanning, setScanning] = useState(false);
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState<Modal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // The editor.
  const [open, setOpen] = useState<string | null>(null);
  const [tree, setTree] = useState<PluginFile[]>([]);
  const [dirs, setDirs] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [request, setRequest] = useState("");
  const [shots, setShots] = useState<File[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [points, setPoints] = useState<Checkpoint[]>([]);
  const [steps, setSteps] = useState<PlanStep[]>([]);
  const [question, setQuestion] = useState<Question | null>(null);
  const [lastChanged, setLastChanged] = useState<string[]>([]);
  const [comparing, setComparing] = useState<Comparing | null>(null);
  const [pane, setPane] = useState<"files" | "main" | "side">("main");
  /** An import is being swapped in: what is set aside isn't left over. */
  const swapping = useRef(false);

  const dirty = useMemo(
    () => Object.keys(drafts).filter((p) => drafts[p] !== tree.find((f) => f.path === p)?.content),
    [drafts, tree],
  );
  /** While something works on the files, nothing else may. */
  const locked = run.busy || busy !== null;
  // For work that outlives the drawing it was started from.
  const now = useRef({ open, tree, dirs, drafts, dirty, request, settings, items });
  now.current = { open, tree, dirs, drafts, dirty, request, settings, items };
  /** The open plugin, and what to check in it. */
  const editing = useMemo(() => {
    if (!open) return null;
    const item = itemOf(kinds, open, tree, null);
    const places = item.kind.versions(item.meta, tree);
    const problems = [
      ...phpProblems(tree),
      ...item.kind.check(item.meta, tree),
      versionProblem(places),
    ];
    return { item, places, problems: problems.filter((p): p is string => p !== null) };
  }, [kinds, open, tree]);

  // ---- the folder and its plugins

  const scan = useCallback(async () => {
    setScanning(true);
    try {
      const info = await folder.get();
      setHome(info);
      if (!info || !info.exists) {
        setItems(info ? [] : null);
        return;
      }
      const found = await readItems(
        kinds,
        (name, from) => moveAway(name, from, { kind: "replace", label: "", name, version: "" }),
        () => swapping.current,
      );
      setItems(found);
      setGone(await gonePlugins(found.map((i) => i.folderName)));
    } catch (e) {
      setError(message(e));
    } finally {
      setScanning(false);
    }
  }, [kinds]);

  useEffect(() => {
    void (async () => {
      const saved = await storage.get<Partial<Settings>>("settings").catch(() => undefined);
      if (saved) setSettings({ ...DEFAULT_SETTINGS, ...saved });
      await scan();
    })();
  }, [scan]);

  /** Does something with the files, says what in the bottom line, and shows what went wrong. */
  const doing = async (what: string, work: () => Promise<void>): Promise<void> => {
    setError(null);
    setBusy(what);
    try {
      await work();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  /** Shows a plugin as it is now, in the browser's list and in the editor. Only this plugin
   * was read again. */
  const show = (folderName: string, plugin: Loaded): Item => {
    const item = itemOf(kinds, folderName, plugin.list, plugin.modified);
    setItems((old) => [...(old ?? []).filter((i) => i.folderName !== folderName), item]);
    setTree(plugin.list);
    setDirs(plugin.dirs);
    return item;
  };
  const reload = async (folderName: string) => show(folderName, await loadPlugin(folderName));
  const readPoints = async (folderName: string) => setPoints(await checkpointsOf(folderName));

  const chooseFolder = () =>
    doing("Choosing a folder…", async () => {
      const info = await folder.choose();
      if (!info) return;
      setModal(null);
      closeEditor();
      setItems(null);
      await scan();
    });

  /** `fresh`: the plugin was just made, so what older ones of its name did isn't its own. */
  const addLog = async (folderName: string, entry: Omit<LogEntry, "at">, fresh = false) => {
    const list = await writeLog(folderName, { ...entry, at: Date.now() }, fresh);
    if (folderName === now.current.open) setLog(list);
  };

  const about = (item: Item, kind: CheckpointKind, label: string) => ({
    kind,
    label,
    name: item.meta.name,
    version: item.meta.version,
  });

  /** Saves the open plugin as it is, before something changes it. */
  const checkpoint = async (
    folderName: string,
    kind: CheckpointKind,
    label: string,
    inUse?: string,
  ) => {
    const plugin = await loadPlugin(folderName);
    const item = itemOf(kinds, folderName, plugin.list, plugin.modified);
    try {
      return { plugin, point: await snapshot(folderName, plugin, about(item, kind, label), inUse) };
    } catch (e) {
      throw new Error(`No checkpoint could be made, so nothing was changed: ${message(e)}`);
    }
  };

  // ---- the editor

  const openEditor = (folderName: string) =>
    doing("Opening…", async () => {
      const plugin = await loadPlugin(folderName);
      const { kind } = show(folderName, plugin);
      now.current.open = folderName;
      setOpen(folderName);
      setDrafts({});
      setRequest("");
      setShots([]);
      setLastChanged([]);
      setComparing(null);
      setPane("main");
      const code = plugin.list.filter((f) => f.content !== null);
      const main = kind.mainFile?.(plugin.list);
      const first =
        code.find((f) => f.path === main) ??
        code.find((f) => /(admin|site)\.php$/.test(f.path)) ??
        code.find((f) => f.path.endsWith(".php")) ??
        code[0];
      setSelected(first?.path ?? null);
      setLog(await readLog(folderName));
      await readPoints(folderName);
    });

  function closeEditor() {
    setOpen(null);
    setTree([]);
    setDirs([]);
    setDrafts({});
    setSelected(null);
    setComparing(null);
    run.clear();
  }

  /** Leaves the editor, asking first when edits aren't saved. */
  const leave = (then: () => void) => {
    if (dirty.length > 0) setModal({ kind: "leave", then });
    else then();
  };

  /** Writes these unsaved edits. Nothing else is read or written. */
  const saveFiles = async (paths: string[]) => {
    const { open: folderName, drafts: texts } = now.current;
    if (!folderName) return;
    const saved = new Map<string, string>();
    for (const p of paths) {
      const text = texts[p];
      if (text === undefined) continue;
      await folder.write(`${folderName}/${p}`, text);
      saved.set(p, text);
    }
    if (saved.size === 0) return;
    const next = now.current.tree.map((f) => {
      const text = saved.get(f.path);
      return text === undefined
        ? f
        : { ...f, content: text, size: new TextEncoder().encode(text).length };
    });
    show(folderName, { list: next, dirs: now.current.dirs, modified: Date.now() });
    // What was typed while it was being written stays unsaved.
    setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([p, t]) => saved.get(p) !== t)));
  };
  const save = (paths: string[]) => doing("Saving…", () => saveFiles(paths));

  const select = (path: string) => {
    setSelected(path);
    setComparing(null);
    if (!dirs.includes(path)) setPane("main");
  };

  // ---- the AI

  const approve = (summary: string, plan: PlanStep[], signal: AbortSignal) =>
    new Promise<boolean>((resolve) => {
      const answer = (yes: boolean) => {
        setQuestion(null);
        resolve(yes);
      };
      signal.addEventListener("abort", () => answer(false), { once: true });
      setQuestion({ summary, steps: plan, answer });
    });

  /** Asks the model for a change to the open plugin. */
  const change = (asked: string, images: File[]) =>
    void run.start(async (c) => {
      const { open: folderName, settings: s } = now.current;
      if (!folderName) return;
      setError(null);
      setComparing(null);
      c.step("Preparing");
      if (now.current.dirty.length) await saveFiles(now.current.dirty);
      const plugin = await loadPlugin(folderName);
      const { kind, meta } = show(folderName, plugin);
      const sendable = plugin.list.map((f) =>
        f.content !== null && f.content.length > MAX_PROMPT_FILE ? { ...f, content: null } : f,
      );
      let point: Checkpoint | null = null;
      const r = await runPlan({
        c,
        folderName,
        settings: s,
        system: kind.system(s),
        before: plugin.list,
        base: kind.changePrompt({ meta, files: sendable, request: asked }),
        request: asked,
        editBase: (related, others) =>
          `${kind.changePrompt({ meta, files: related, request: asked })}${
            others.length
              ? `\n\nThe plugin's other files (not shown here; don't change them in this step): ${others.join(", ")}`
              : ""
          }`,
        images,
        label: `Changing ${meta.name}`,
        fresh: false,
        onSteps: setSteps,
        approve: (summary, plan) => approve(summary, plan, c.signal),
        begin: async () => {
          const made = await checkpoint(folderName, "ai", brief(asked));
          point = made.point;
          return made.plugin.list;
        },
        onWritten: async (path, content) => {
          if (point) await noteAfter(folderName, point, path, content);
        },
      });
      const made = point as Checkpoint | null;
      const failure = planProblem(r);
      if (r.changed.length > 0) {
        await addLog(folderName, {
          request: asked,
          summary:
            [r.summary, failure ? `(${failure})` : ""].filter(Boolean).join(" ") ||
            "Changed the files.",
          changed: r.labels,
          checkpoint: made?.id,
        });
        setLastChanged(r.changed);
        await reload(folderName);
        if (r.changed[0] && !r.changed[0].endsWith("(deleted)")) setSelected(r.changed[0]);
      } else {
        // Nothing came after it.
        if (made) await discard(folderName, made).catch(() => undefined);
        if (!r.error) {
          await addLog(folderName, {
            request: asked,
            summary: `${r.summary} No file needed a change.`.trim(),
            changed: [],
          });
        }
      }
      await readPoints(folderName);
      if (r.error) throw failure && r.changed.length > 0 ? new Error(failure) : r.error;
      if (now.current.request.trim() === asked) setRequest("");
      if (images.length > 0) setShots([]);
    });

  const create = (o: NewPlugin) =>
    void run.start(async (c) => {
      const { settings: s } = now.current;
      const folderName = o.kind.folderName(o.slug, o.group);
      if (now.current.items?.some((i) => i.folderName === folderName)) {
        throw new Error(`The folder ${folderName} already exists. Pick another name.`);
      }
      const r = await runPlan({
        c,
        folderName,
        settings: s,
        system: o.kind.system(s),
        before: [],
        base: o.kind.newPrompt({ ...o, settings: s }),
        request: o.request,
        images: o.images,
        label: `Making ${o.name}`,
        fresh: true,
        onSteps: setSteps,
        approve: (summary, plan) => approve(summary, plan, c.signal),
        begin: async () => [],
        onWritten: async () => undefined,
      });
      if (r.changed.length === 0) throw r.error ?? new Error("The model wrote no files.");
      const failure = planProblem(r);
      await addLog(
        folderName,
        {
          request: o.request || "(see the screenshots)",
          summary: [r.summary || `Made ${o.name}.`, failure ? `(${failure})` : ""]
            .filter(Boolean)
            .join(" "),
          changed: r.labels,
        },
        true,
      );
      await openEditor(folderName);
      setModal(null);
      setLastChanged(r.changed);
      if (failure) setError(`${failure} Ask for the missing files with Change with AI.`);
    });

  // ---- going back

  /** What an AI change did, in the place of the code. */
  const lookAt = (point: Checkpoint) =>
    doing("Comparing…", async () => {
      if (!open) return;
      const changes = await changesOf(open, point);
      setModal(null);
      setComparing({ kind: "change", pointId: point.id, changes, others: [] });
      setPane("main");
    });

  /** What restoring a checkpoint would change. */
  const compareWithNow = (point: Checkpoint) =>
    doing("Comparing…", async () => {
      if (!open) return;
      const p = await preview(open, point, await loadPlugin(open));
      setModal(null);
      setComparing({ kind: "restore", pointId: point.id, ...p });
      setPane("main");
    });

  /** Takes back an AI change (or some of its files), asking first when they were edited since. */
  const undo = (point: Checkpoint, paths = openPaths(point)) =>
    doing("Undoing…", async () => {
      if (!open) return;
      const { list } = await loadPlugin(open);
      const changes = await changesOf(open, point, paths);
      const typed = Object.fromEntries(dirty.map((p) => [p, drafts[p] ?? ""]));
      const edited = editedSince(changes, list, typed);
      if (edited.length > 0) setModal({ kind: "undo", point, changes, edited });
      else await putBack(open, point, changes, []);
    });

  /**
   * Puts files back as they were before an AI change. Those in `edited` keep the user's edits:
   * only the AI's lines go, or nothing where the two can't be told apart.
   */
  const putBack = async (
    folderName: string,
    point: Checkpoint,
    changes: Change[],
    edited: EditedSince[],
  ) => {
    const merged = new Map(edited.flatMap((e) => (e.merged ? [[e.path, e.merged] as const] : [])));
    const keep = edited.filter((e) => !e.merged).map((e) => e.path);
    const back = changes.filter((c) => !keep.includes(c.path));
    const paths = back.map((c) => c.path);
    const all = changes.length === (point.after ?? []).length;
    const names = paths.map(baseName);
    const some = names.slice(0, 3).join(", ") + (names[3] ? ` and ${names.length - 3} more` : "");
    const { plugin, point: before } = await (all
      ? checkpoint(folderName, "undo", point.label, point.id)
      : checkpoint(folderName, "file", `putting back ${some}`, point.id));
    for (const c of back) {
      const content = merged.get(c.path)?.saved ?? c.before;
      if (content !== null) await folder.write(`${folderName}/${c.path}`, content);
      else if (plugin.list.some((f) => f.path === c.path)) {
        await folder.delete(`${folderName}/${c.path}`);
      }
    }
    await noteUndone(folderName, point, paths);
    await addLog(folderName, {
      request: all ? "Undo" : `Put back ${paths.join(", ")}`,
      summary: `Put back ${all ? "the files as they were" : "as it was"} before “${point.label}”${
        keep.length > 0 ? `, except ${keep.join(", ")}` : ""
      }.`,
      changed: all ? paths : [],
      checkpoint: before.id,
    });
    setLastChanged(keep);
    // Unsaved edits in other files stay, and in these ones without the AI's lines.
    setDrafts((d) => {
      const next = Object.fromEntries(Object.entries(d).filter(([p]) => !paths.includes(p)));
      for (const [p, m] of merged) if (m.draft !== undefined) next[p] = m.draft;
      return next;
    });
    await reload(folderName);
    await readPoints(folderName);
  };

  const bringBack = (point: Checkpoint, edits: "save" | "discard") =>
    doing("Restoring…", async () => {
      if (!open) return;
      if (edits === "save") await saveFiles(dirty);
      const { list } = await loadPlugin(open);
      const item = itemOf(kinds, open, list, null);
      const left = await restore(open, point, about(item, "restore", nameOf(point)));
      setDrafts({});
      setComparing(null);
      setLastChanged([]);
      await addLog(open, {
        request: "Restore",
        summary: `Went back to the checkpoint of ${when(point.at)}: ${nameOf(point)}.`,
        changed: [],
      });
      const plugin = await loadPlugin(open);
      show(open, plugin);
      if (selected && !plugin.list.some((f) => f.path === selected)) {
        setSelected(plugin.list.find((f) => f.content !== null)?.path ?? null);
      }
      await readPoints(open);
      if (left.length > 0) {
        setError(`Too large for a checkpoint, so they are as they were: ${left.join(", ")}.`);
      }
    });

  // ---- clone, delete, import, download

  const cloneItem = async (item: Item, name: string, slug: string) => {
    const { kind, meta } = item;
    const folderName = kind.folderName(slug, meta.group);
    if (items?.some((i) => i.folderName === folderName)) {
      throw new Error(`The folder ${folderName} already exists. Pick another name.`);
    }
    const { list } = await loadPlugin(item.folderName);
    const rename = renamer(kind.slugForms(meta.slug, meta), kind.slugForms(slug), meta.name, name);
    await swapIn({
      folderName,
      noun,
      replace: false,
      write: async (into) => {
        for (const f of list) {
          await folder.write(
            `${into}/${rename(f.path)}`,
            f.content !== null
              ? rename(f.content, f.path)
              : await folder.readBytes(`${item.folderName}/${f.path}`),
          );
        }
      },
    });
    await addLog(
      folderName,
      {
        request: `Clone of ${meta.name}`,
        summary: `Copied ${item.folderName} and renamed ${meta.slug} to ${slug}.`,
        changed: [],
      },
      true,
    );
    await openEditor(folderName);
    setModal(null);
  };

  const deleteItem = (item: Item) =>
    doing("Deleting…", async () => {
      const { folderName } = item;
      // Then they are in the copy that can be restored.
      if (open === folderName) await saveFiles(dirty);
      try {
        await moveAway(folderName, folderName, about(item, "delete", ""));
      } catch (e) {
        throw new Error(`${message(e)} Nothing was deleted.`);
      }
      if (open === folderName) closeEditor();
      const rest = (now.current.items ?? []).filter((i) => i.folderName !== folderName);
      setItems(rest);
      setGone(await gonePlugins(rest.map((i) => i.folderName)));
    });

  const restoreGone = (g: Gone) =>
    doing("Restoring…", async () => {
      await revive(g.folderName, g.newest);
      await addLog(g.folderName, {
        request: "Restore",
        summary: `Brought back: ${nameOf(g.newest)}, ${when(g.newest.at)}.`,
        changed: [],
      });
      await scan();
    });

  const forgetGone = (g: Gone) =>
    doing("Deleting…", async () => {
      await forgetLog(g.folderName);
      await forget(g.folderName);
      setGone((list) => list.filter((x) => x.folderName !== g.folderName));
    });

  const writeImport = (folderName: string, list: ImportFile[], replace: boolean) =>
    doing("Importing…", async () => {
      const old = items?.find((i) => i.folderName === folderName);
      swapping.current = true;
      try {
        await swapIn({
          folderName,
          noun,
          replace,
          write: async (into) => {
            for (const f of list) await folder.write(`${into}/${f.path}`, f.data);
          },
        });
        if (replace && old) {
          // When this fails, the next look at the folder does it.
          await moveAway(folderName, aside(folderName), about(old, "replace", "")).catch(
            () => undefined,
          );
        }
      } finally {
        swapping.current = false;
      }
      await addLog(
        folderName,
        {
          request: "Import",
          summary: `Imported from a ZIP file (${plural(list.length, "file")}).`,
          changed: [],
        },
        !replace,
      );
      await openEditor(folderName);
    });

  const importZip = async (zipFile: File | undefined) => {
    if (!zipFile) return;
    setError(null);
    try {
      const { top, list } = await readZip(zipFile);
      const asFiles = asPluginFiles(list);
      const folderName = kinds.map((k) => k.importFolder(top, asFiles)).find(Boolean);
      if (!folderName) {
        throw new Error(
          kinds.length > 1
            ? `This ZIP doesn't look like one of these: ${kinds.map((k) => k.label).join(", ")}.`
            : `This ZIP doesn't look like an installable ${pluginNoun(noun)}.`,
        );
      }
      if (items?.some((i) => i.folderName.toLowerCase() === folderName.toLowerCase())) {
        setModal({ kind: "replace", folderName, files: list });
        return;
      }
      await writeImport(folderName, list, false);
    } catch (e) {
      setError(`The ZIP couldn't be imported: ${message(e)}`);
    }
  };
  const zipDrop = useFileDrop({
    accept: [".zip"],
    maxMb: 200,
    disabled: !home?.exists || open !== null || modal !== null || locked,
    onFiles: (f) => void importZip(f[0]),
  });

  const pack = async (folderName: string, list: PluginFile[]) => {
    const { kind, meta } = itemOf(kinds, folderName, list, null);
    const bytes = await zipOf(kind, folderName, meta, list);
    await files.save(kind.zipName(meta, folderName), bytes, { mediaType: "application/zip" });
  };
  const download = (item: Item) =>
    doing(`Packing ${item.meta.name}…`, async () => {
      if (item.folderName === open) await saveFiles(dirty);
      const plugin = await loadPlugin(item.folderName);
      if (item.folderName === open) show(open, plugin);
      await pack(item.folderName, plugin.list);
    });

  const setVersion = (to: string, thenDownload: boolean) =>
    doing("Setting the version…", async () => {
      if (!open) return;
      await saveFiles(dirty);
      const { plugin, point } = await checkpoint(open, "version", `setting the version to ${to}`);
      const { kind, meta } = itemOf(kinds, open, plugin.list, null);
      const next = withVersion(plugin.list, kind.versions(meta, plugin.list), to);
      if (next.size === 0) await discard(open, point);
      for (const [path, text] of next) await folder.write(`${open}/${path}`, text);
      if (next.size > 0) {
        await addLog(open, {
          request: `Version ${to}`,
          summary: `Set the version to ${to} in ${plural(next.size, "file")}.`,
          changed: [...next.keys()],
        });
      }
      await reload(open);
      await readPoints(open);
      if (thenDownload) await pack(open, (await loadPlugin(open)).list);
    });

  // ---- file actions in the editor

  const newFile = (path: string, dir: boolean) =>
    doing("Making it…", async () => {
      const clean = cleanPath(path);
      if (!open || !clean) return;
      const taken = [...tree.map((f) => f.path), ...dirs].some(
        (p) => p.toLowerCase() === clean.toLowerCase(),
      );
      if (taken) throw new Error(`${clean} is there already.`);
      if (dir) await folder.mkdir(`${open}/${clean}`);
      else await folder.write(`${open}/${clean}`, "");
      await reload(open);
      if (!dir) select(clean);
    });

  const renameFile = (from: string, to: string) =>
    doing("Renaming…", async () => {
      const clean = cleanPath(to);
      if (!open || !clean || clean === from) return;
      await folder.rename(`${open}/${from}`, `${open}/${clean}`);
      const moved = (p: string) => (inside(p, from) ? clean + p.slice(from.length) : p);
      // Unsaved edits go along.
      setDrafts((d) => Object.fromEntries(Object.entries(d).map(([p, t]) => [moved(p), t])));
      setSelected((p) => p && moved(p));
      await reload(open);
    });

  const deleteFile = (path: string) =>
    doing("Deleting…", async () => {
      if (!open) return;
      await checkpoint(open, "file", `deleting ${path}`);
      await folder.delete(`${open}/${path}`);
      setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([p]) => !inside(p, path))));
      setSelected((p) => (p && inside(p, path) ? null : p));
      await reload(open);
      await readPoints(open);
    });

  // ------------------------------------------------------------------ render

  const errorNotice = error && (
    <Notice kind="error" onClose={() => setError(null)}>
      {error}
    </Notice>
  );
  const settingsButton = (
    <IconButton label="Settings" onClick={() => setModal({ kind: "settings" })}>
      <SettingsIcon />
    </IconButton>
  );

  // No folder yet.
  if (!home?.exists) {
    return (
      <>
        <WorkbenchShell
          bar={<h1 className="text-[14px] font-medium">{capital(nounPlural)}</h1>}
          actions={settingsButton}
          notices={errorNotice}
          busy={home === undefined ? "Loading…" : busy}
        >
          {home !== undefined && (
            <EmptyState
              icon={<FolderOpen />}
              title={home ? `The folder ${home.name} is gone` : `Choose your ${nounPlural} folder`}
            >
              <p>
                Every {noun} you make or import gets a folder of its own inside it. The app reads
                and writes only there.
              </p>
              <Button
                kind="primary"
                className="mt-4"
                disabled={locked}
                onClick={() => void chooseFolder()}
              >
                <FolderOpen /> Choose folder
              </Button>
            </EmptyState>
          )}
        </WorkbenchShell>
        {modal?.kind === "settings" && dialogs()}
      </>
    );
  }

  // The browser.
  if (!open || !editing) {
    const q = query.trim().toLowerCase();
    const strangers = items?.some((i) => !i.meta.recognized) ?? false;
    const shown = (items ?? [])
      .filter((i) => i.meta.recognized || !view.only)
      .filter((i) =>
        [i.meta.name, i.folderName, i.meta.description].some((t) => t.toLowerCase().includes(q)),
      )
      .sort(
        (a, b) =>
          (view.sort === "changed" ? (b.modified ?? 0) - (a.modified ?? 0) : 0) ||
          a.meta.name.localeCompare(b.meta.name),
      );
    return (
      <>
        <WorkbenchShell
          bar={
            <>
              <h1 className="mr-1 shrink-0 text-[14px] font-medium">
                {capital(nounPlural)}
                {items && (
                  <span className="ml-1.5 font-normal text-fg-muted tabular-nums">
                    {items.length}
                  </span>
                )}
              </h1>
              <span className="relative max-w-[220px] min-w-[120px] flex-1">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute top-1.5 left-2 size-4 text-fg-muted"
                />
                <TextInput
                  aria-label={`Search ${nounPlural}`}
                  compact
                  className="pl-7"
                  placeholder="Search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </span>
              <span className="w-[128px] shrink-0">
                <Select
                  aria-label="Sort by"
                  compact
                  value={view.sort}
                  onChange={(e) => setView({ sort: e.target.value as "name" | "changed" })}
                  options={[
                    { value: "name", label: "By name" },
                    { value: "changed", label: "Last changed" },
                  ]}
                />
              </span>
              {strangers && (
                <span className="w-[128px] shrink-0">
                  <Select
                    aria-label="Show"
                    compact
                    value={view.only ? "only" : "all"}
                    onChange={(e) => setView({ only: e.target.value === "only" })}
                    options={[
                      { value: "all", label: "All folders" },
                      { value: "only", label: `Only ${nounPlural}` },
                    ]}
                  />
                </span>
              )}
            </>
          }
          actions={
            <>
              <IconButton label="Refresh" disabled={scanning || locked} onClick={() => void scan()}>
                <RefreshCw className={scanning ? "animate-spin" : ""} />
              </IconButton>
              {settingsButton}
              {items !== null && items.length > 0 && (
                <>
                  <Button size="sm" disabled={locked} onClick={zipDrop.pick}>
                    <Upload /> Import ZIP
                  </Button>
                  <Button
                    size="sm"
                    kind="primary"
                    disabled={locked}
                    onClick={() => setModal({ kind: "new" })}
                  >
                    <Plus /> New {noun}
                  </Button>
                </>
              )}
            </>
          }
          notices={
            errorNotice ||
            (zipDrop.problem && !modal && <Notice kind="warning">{zipDrop.problem}</Notice>)
          }
          busy={busy}
          status={
            <span className="truncate" title={home.path}>
              {home.path}
            </span>
          }
        >
          <Browser
            platform={P}
            folderName={home.name}
            items={items}
            shown={shown}
            gone={gone.length}
            locked={locked}
            dragging={zipDrop.over}
            onNew={() => {
              run.clear();
              setModal({ kind: "new" });
            }}
            onImport={zipDrop.pick}
            onEdit={(i) => void openEditor(i.folderName)}
            onClone={(item) => setModal({ kind: "clone", item })}
            onDownload={(i) => void download(i)}
            onDelete={(item) => setModal({ kind: "delete", item })}
            onGone={() => setModal({ kind: "gone" })}
          />
        </WorkbenchShell>
        {dialogs()}
      </>
    );
  }

  // The editor.
  const { item, places, problems } = editing;
  const { kind, meta } = item;
  const current = tree.find((f) => f.path === selected) ?? null;
  const text = current ? (drafts[current.path] ?? current.content) : null;
  const isDirty = current !== null && dirty.includes(current.path);
  const last = undoable(points);
  const comparedPoint = comparing && points.find((c) => c.id === comparing.pointId);

  const code = (): ReactNode => {
    if (comparing && comparedPoint) {
      const isChange = comparing.kind === "change";
      return (
        <Compare
          key={`${comparing.kind}-${comparing.pointId}`}
          title={isChange ? `What the AI changed: ${comparedPoint.label}` : nameOf(comparedPoint)}
          note={
            isChange
              ? undefined
              : `What restoring the checkpoint of ${when(comparedPoint.at)} would change in your files.`
          }
          changes={comparing.changes}
          others={comparing.others}
          putBack={isChange ? comparedPoint.undone : undefined}
          locked={locked}
          onPutBack={isChange ? (path) => void undo(comparedPoint, [path]) : undefined}
          onOpen={(path) => tree.some((f) => f.path === path) && select(path)}
          onClose={() => setComparing(null)}
          actions={
            !isChange && (
              <Button
                size="sm"
                disabled={locked}
                onClick={() => setModal({ kind: "restore", point: comparedPoint })}
              >
                <History /> Restore…
              </Button>
            )
          }
        />
      );
    }
    if (!current || text === null) {
      return (
        <EmptyState title={current ? current.path : "Pick a file"}>
          {current
            ? `Not a text file (${formatSize(current.size)}). It goes into the ZIP as it is.`
            : "Files you pick at the left are shown here to edit."}
        </EmptyState>
      );
    }
    return (
      <>
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line pr-2 pl-3 text-[12px]">
          <span
            title={current.path}
            className="truncate font-[family-name:var(--ox-font-mono)] text-fg-muted"
          >
            {current.path}
          </span>
          {isDirty && <span className="shrink-0 text-accent">● unsaved</span>}
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            <CopyButton iconOnly label="Copy file" text={text} />
            <Button
              size="sm"
              kind="ghost"
              disabled={!isDirty || locked}
              onClick={() =>
                setDrafts((d) =>
                  Object.fromEntries(Object.entries(d).filter(([p]) => p !== current.path)),
                )
              }
            >
              Revert
            </Button>
            <Button
              size="sm"
              title="Ctrl+S"
              disabled={!isDirty || locked}
              onClick={() => void save([current.path])}
            >
              Save
            </Button>
          </span>
        </div>
        <CodeView
          key={current.path}
          name={current.path}
          value={text}
          // While the AI writes the files, an edit could be lost.
          onChange={locked ? undefined : (v) => setDrafts((d) => ({ ...d, [current.path]: v }))}
          onSave={() => isDirty && !locked && void save([current.path])}
        />
      </>
    );
  };

  return (
    <>
      <WorkbenchShell
        pane={pane}
        onPane={setPane}
        mainTitle="Code"
        busy={busy}
        status={<span className="truncate">{dirty.length > 0 && `${dirty.length} unsaved`}</span>}
        bar={
          <>
            <IconButton
              label={`Back to ${nounPlural}`}
              disabled={locked}
              onClick={() =>
                leave(() => {
                  closeEditor();
                  void scan();
                })
              }
            >
              <ArrowLeft />
            </IconButton>
            <div className="max-w-[calc(100%-140px)] min-w-0">
              <h1 className="truncate text-[14px] leading-5 font-medium" title={meta.name}>
                {meta.name}
              </h1>
              <p
                title={open}
                className="truncate font-[family-name:var(--ox-font-mono)] text-[11px] leading-4 text-fg-muted"
              >
                {open}
              </p>
            </div>
            <Button
              size="sm"
              kind="ghost"
              title="Set the version everywhere"
              aria-label={`Version ${meta.version || "unknown"}`}
              disabled={locked}
              onClick={() => setModal({ kind: "version", places })}
            >
              {meta.version ? `v${meta.version}` : "No version"}
            </Button>
          </>
        }
        actions={
          <>
            <Button
              size="sm"
              kind="ghost"
              disabled={locked}
              onClick={() => setModal({ kind: "checkpoints" })}
            >
              <History /> Checkpoints
            </Button>
            <IconButton
              label="Clone"
              disabled={locked}
              onClick={() => leave(() => setModal({ kind: "clone", item }))}
            >
              <Copy />
            </IconButton>
            <IconButton
              label="Delete"
              disabled={locked}
              onClick={() => setModal({ kind: "delete", item })}
            >
              <Trash2 />
            </IconButton>
            <Button
              size="sm"
              title={kind.zipHelp ?? `Download as a ZIP that installs in ${kind.installsIn}`}
              disabled={locked}
              onClick={() => void download(item)}
            >
              <Download /> Download ZIP
            </Button>
          </>
        }
        notices={
          (error || problems.length > 0) && (
            <>
              {errorNotice}
              {problems.length > 0 && (
                <div className="flex items-start gap-3 rounded-[8px] bg-accent-soft py-1 pr-1 pl-3">
                  <details className="min-w-0 flex-1 py-1 text-[13px]">
                    <summary className="cursor-pointer">
                      {plural(problems.length, "thing")} to check before installing in{" "}
                      {kind.installsIn}
                    </summary>
                    <ul className="mt-1.5 list-disc pb-1 pl-5 text-fg-muted">
                      {problems.map((p) => (
                        <li key={p} className="break-words">
                          {p}
                        </li>
                      ))}
                    </ul>
                  </details>
                  <Button
                    size="sm"
                    disabled={locked}
                    onClick={() =>
                      change(
                        `Fix what would cause trouble when installing in ${kind.installsIn}:\n${problems.map((p) => `- ${p}`).join("\n")}`,
                        [],
                      )
                    }
                  >
                    <Sparkles /> Fix with AI
                  </Button>
                </div>
              )}
            </>
          )
        }
        files={{
          title: "Files",
          actions: (
            <>
              <IconButton
                label="New file"
                disabled={locked}
                onClick={() => setModal({ kind: "newFile", dir: false })}
              >
                <FilePlus />
              </IconButton>
              <IconButton
                label="New folder"
                disabled={locked}
                onClick={() => setModal({ kind: "newFile", dir: true })}
              >
                <FolderPlus />
              </IconButton>
              <IconButton
                label="Rename"
                disabled={!selected || locked}
                onClick={() => selected && setModal({ kind: "renameFile", path: selected })}
              >
                <Pencil />
              </IconButton>
              <IconButton
                label="Delete file"
                disabled={!selected || locked}
                onClick={() => selected && setModal({ kind: "deleteFile", path: selected })}
              >
                <Trash2 />
              </IconButton>
            </>
          ),
          children: (
            <FileTree
              paths={tree.map((f) => f.path)}
              dirs={dirs}
              selected={selected}
              unsaved={dirty}
              changed={lastChanged}
              onSelect={select}
            />
          ),
        }}
        side={{
          title: "Change with AI",
          actions: last && (
            <Button
              size="sm"
              kind="ghost"
              title={`Take back “${last.label}”`}
              aria-label="Undo"
              disabled={locked}
              onClick={() => void undo(last)}
            >
              <Undo2 /> Undo
            </Button>
          ),
          children: (
            <AiPanel
              noun={noun}
              example={P.changeExample ?? "add a style tab with the title color and typography"}
              log={log}
              checkpoints={points}
              request={request}
              shots={shots}
              run={run}
              steps={steps}
              question={question}
              locked={locked}
              unsaved={dirty.length > 0}
              onRequest={setRequest}
              onShots={setShots}
              onApply={() => change(request.trim(), shots)}
              onCompare={(c) => void lookAt(c)}
            />
          ),
        }}
      >
        {code()}
      </WorkbenchShell>
      {dialogs()}
    </>
  );

  // ---- dialogs

  function dialogs(): ReactNode {
    if (!modal) return null;
    const close = () => setModal(null);
    /** Closes the dialog, then does it. */
    const then = (what: () => unknown) => () => {
      close();
      void what();
    };
    switch (modal.kind) {
      case "settings":
        return (
          <SettingsDialog
            platform={P}
            settings={settings}
            home={home ?? null}
            onClose={close}
            onChooseFolder={() => leave(() => void chooseFolder())}
            onSave={(s) => {
              setSettings(s);
              void storage.set("settings", s).then(close, (e: unknown) => setError(message(e)));
            }}
          />
        );
      case "new":
        return (
          <NewDialog
            platform={P}
            items={items ?? []}
            run={run}
            steps={steps}
            question={question}
            onClose={() => {
              // What went wrong with a new one doesn't belong to the one opened next.
              if (!run.busy) run.clear();
              close();
            }}
            onCreate={create}
          />
        );
      case "clone":
        return (
          <CloneDialog
            item={modal.item}
            items={items ?? []}
            onClose={close}
            onClone={(name, slug) => cloneItem(modal.item, name, slug)}
          />
        );
      case "delete":
        return (
          <Ask
            title={`Delete ${modal.item.meta.name}?`}
            onClose={close}
            actions={
              <Button kind="danger" onClick={then(() => deleteItem(modal.item))}>
                <Trash2 /> Delete
              </Button>
            }
          >
            <p>
              The folder <span className="text-fg">{modal.item.folderName}</span> goes away with
              everything in it. You can bring it back under “deleted {nounPlural}”, below the list.
            </p>
          </Ask>
        );
      case "replace":
        return (
          <Ask
            title="Replace it?"
            onClose={close}
            actions={
              <Button
                kind="danger"
                onClick={then(() => writeImport(modal.folderName, modal.files, true))}
              >
                Replace
              </Button>
            }
          >
            <p>
              <span className="text-fg">{modal.folderName}</span> is already in your folder. Files
              that aren't in the ZIP go away. The {noun} as it is now becomes a checkpoint, so you
              can go back.
            </p>
          </Ask>
        );
      case "leave":
        return (
          <Ask
            title="Unsaved edits"
            onClose={close}
            actions={
              <>
                <Button
                  onClick={then(() => {
                    setDrafts({});
                    modal.then();
                  })}
                >
                  Discard
                </Button>
                <Button
                  kind="primary"
                  onClick={then(async () => {
                    let saved = false;
                    await doing("Saving…", async () => {
                      await saveFiles(dirty);
                      saved = true;
                    });
                    if (saved) modal.then();
                  })}
                >
                  Save all
                </Button>
              </>
            }
          >
            <p>{plural(dirty.length, "file has", "files have")} edits that aren't saved.</p>
          </Ask>
        );
      case "undo": {
        const { point, changes, edited } = modal;
        const stuck = edited.filter((e) => !e.merged).length;
        const go = (how: EditedSince[]) =>
          then(() =>
            doing("Undoing…", async () => {
              if (open) await putBack(open, point, changes, how);
            }),
          );
        return (
          <Ask
            title="Undo the AI change?"
            onClose={close}
            actions={
              <>
                {stuck < changes.length && <Button onClick={go(edited)}>Keep my edits</Button>}
                <Button kind="danger" onClick={go([])}>
                  Undo everything
                </Button>
              </>
            }
          >
            <p>
              You have edited {edited.length === 1 ? "this file" : "these files"} since.{" "}
              <b className="font-medium text-fg">Keep my edits</b> takes back only what the AI
              changed. <b className="font-medium text-fg">Undo everything</b> takes your edits back
              too.
            </p>
            <ul className="max-h-48 list-disc overflow-y-auto pl-5 text-[12px]">
              {edited.map((e) => (
                <li key={e.path}>
                  <span className="font-[family-name:var(--ox-font-mono)] text-fg">{e.path}</span>
                  {!e.merged && <span className="ml-2 text-danger">stays as it is</span>}
                </li>
              ))}
            </ul>
            {stuck > 0 && (
              <p>
                You and the AI changed the same lines there, so keeping your edits leaves{" "}
                {stuck === 1 ? "that file" : "those files"} alone.
              </p>
            )}
          </Ask>
        );
      }
      case "checkpoints":
        return (
          <CheckpointsDialog
            noun={noun}
            points={points}
            onClose={close}
            onCompare={(c) => void compareWithNow(c)}
            onRestore={(point) => setModal({ kind: "restore", point })}
          />
        );
      case "restore":
        return (
          <RestoreDialog
            point={modal.point}
            unsaved={dirty}
            look={async () => preview(open ?? "", modal.point, await loadPlugin(open ?? ""))}
            onClose={close}
            onRestore={(edits) => {
              close();
              void bringBack(modal.point, edits);
            }}
          />
        );
      case "gone":
        return (
          <GoneDialog
            platform={P}
            gone={gone}
            onClose={close}
            onRestore={(g) => {
              close();
              void restoreGone(g);
            }}
            onForget={(g) => void forgetGone(g)}
          />
        );
      case "version":
        return (
          <VersionDialog
            current={editing?.item.meta.version ?? ""}
            places={modal.places}
            onClose={close}
            onSet={(to, zip) => {
              close();
              void setVersion(to, zip);
            }}
          />
        );
      case "newFile":
        return (
          <NameDialog
            title={modal.dir ? "New folder" : "New file"}
            initial=""
            placeholder={modal.dir ? "assets/images" : "assets/css/style.css"}
            onClose={close}
            onDone={(v) => {
              close();
              void newFile(v, modal.dir);
            }}
          />
        );
      case "renameFile":
        return (
          <NameDialog
            title="Rename"
            initial={modal.path}
            placeholder=""
            onClose={close}
            onDone={(v) => {
              close();
              void renameFile(modal.path, v);
            }}
          />
        );
      case "deleteFile":
        return (
          <Ask
            title={`Delete ${modal.path}?`}
            onClose={close}
            actions={
              <Button kind="danger" onClick={then(() => deleteFile(modal.path))}>
                <Trash2 /> Delete
              </Button>
            }
          >
            <p>
              It goes out of the {noun}'s folder. A checkpoint is made first, so you can go back.
            </p>
          </Ask>
        );
    }
  }
}
