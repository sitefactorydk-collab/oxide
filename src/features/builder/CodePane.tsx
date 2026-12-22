import {
  ChevronRight,
  FileCode,
  FilePlus,
  Folder,
  Pencil,
  Save,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { IconButton } from "@/components/ui/IconButton";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { CodeEditor } from "./CodeEditor";
import type { CodeSource } from "./codeSource";
import { fileTree } from "./fileTree";

/** A file being edited: what the user typed, and the saved text it started from. */
interface Buffer {
  content: string;
  base: string;
}

const failed = (e: unknown) => toast(errorMessage(e), "error");

/** Code: the files in a tree and an editor. */
export function CodePane({ source }: { source: CodeSource }) {
  const { entry, onShow, startsClosed } = source;
  const [selected, setSelected] = useState(entry);
  const [buffers, setBuffers] = useState<Record<string, Buffer>>({});
  const [naming, setNaming] = useState<null | { mode: "new" | "rename"; value: string }>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  /** Folders opened or closed by hand; the others follow the source. */
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  // Files only in a buffer are new files that aren't saved yet.
  const paths = useMemo(
    () => [...new Set([...source.paths, ...Object.keys(buffers)])],
    [source.paths, buffers],
  );
  const isClosed = (folder: string) =>
    toggled[folder] === undefined
      ? Boolean(startsClosed?.(folder)) && !selected.startsWith(folder)
      : !toggled[folder];
  const allRows = useMemo(() => fileTree(paths), [paths]);
  const closed = allRows.filter((r) => r.folder && isClosed(r.path)).map((r) => r.path);
  const rows = allRows.filter((r) => !closed.some((c) => r.path !== c && r.path.startsWith(c)));

  // The selected file went away (the AI deleted or renamed it): show the entry.
  useEffect(() => {
    if (!paths.includes(selected)) setSelected(paths.includes(entry) ? entry : (paths[0] ?? ""));
  }, [paths, selected, entry]);
  useEffect(() => {
    if (selected) onShow?.(selected);
  }, [selected, onShow]);

  const textOf = (p: string) => {
    const f = source.read(p);
    return typeof f === "object" && "text" in f ? f.text : undefined;
  };
  const file = source.read(selected);
  const isSaved = source.paths.includes(selected);
  const buffer = buffers[selected];
  const savedText = textOf(selected);
  const value = buffer?.content ?? savedText ?? "";
  const dirty = (p: string) => {
    const b = buffers[p];
    return b !== undefined && b.content !== textOf(p);
  };
  // The AI changed a file while it had unsaved edits here.
  const conflict = buffer !== undefined && savedText !== undefined && buffer.base !== savedText;

  const edit = (content: string) =>
    setBuffers((all) => ({
      ...all,
      [selected]: { content, base: all[selected]?.base ?? savedText ?? "" },
    }));

  const drop = (p: string) =>
    setBuffers((all) => {
      const next = { ...all };
      delete next[p];
      return next;
    });

  const saveCurrent = () => {
    if (!dirty(selected)) return;
    const path = selected;
    setSaving(true);
    source
      .save(path, value, isSaved ? (buffer?.base ?? savedText ?? "") : null)
      .then(() => {
        drop(path);
        toast(`Saved ${path}.`);
      })
      .catch(failed)
      .finally(() => setSaving(false));
  };

  const finishNaming = () => {
    if (!naming) return;
    const name = naming.value.trim().replace(/^\.?\/+/, "");
    setNaming(null);
    if (!name || name === selected) return;
    if (paths.includes(name)) {
      toast(`${name} exists already.`, "error");
      return;
    }
    if (naming.mode === "new") {
      setBuffers((all) => ({ ...all, [name]: { content: "", base: "" } }));
      setSelected(name);
      return;
    }
    if (!isSaved) {
      // A new file that isn't saved yet: just rename its buffer.
      setBuffers((all) => {
        const next = { ...all, [name]: all[selected] ?? { content: "", base: "" } };
        delete next[selected];
        return next;
      });
      setSelected(name);
      return;
    }
    const from = selected;
    source
      .rename(from, name)
      .then(() => {
        setBuffers((all) => {
          if (!all[from]) return all;
          const next = { ...all, [name]: all[from] };
          delete next[from];
          return next;
        });
        setSelected(name);
      })
      .catch(failed);
  };

  const deleteCurrent = () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setConfirmDelete(false);
    const path = selected;
    if (!isSaved) {
      drop(path);
      return;
    }
    source
      .remove(path)
      .then(() => drop(path))
      .catch(failed);
  };

  const fixed = source.isFixed(selected);
  const unsavedCount = paths.filter(dirty).length;

  return (
    <div className="flex min-h-0 flex-1">
      <nav
        aria-label="Files"
        className="flex w-56 shrink-0 flex-col border-r border-line bg-app text-sm"
      >
        <div className="flex h-9 items-center gap-1 border-b border-line px-2">
          <span className="flex-1 px-1 text-xs font-medium text-fg-subtle">Files</span>
          <IconButton
            size="sm"
            label="New file"
            onClick={() => setNaming({ mode: "new", value: source.newFile })}
          >
            <FilePlus className="size-4" />
          </IconButton>
        </div>
        {naming && (
          <form
            className="border-b border-line p-2"
            onSubmit={(e) => {
              e.preventDefault();
              finishNaming();
            }}
          >
            <input
              autoFocus
              aria-label={naming.mode === "new" ? "New file name" : "New name"}
              value={naming.value}
              onChange={(e) => setNaming({ ...naming, value: e.target.value })}
              onBlur={finishNaming}
              onKeyDown={(e) => e.key === "Escape" && setNaming(null)}
              className="h-7 w-full rounded-md border border-line bg-raised px-2 text-sm text-fg outline-none focus:border-accent"
            />
          </form>
        )}
        <ul className="min-h-0 flex-1 overflow-y-auto py-1">
          {rows.map((r) => (
            <li key={r.path}>
              {r.folder ? (
                <button
                  type="button"
                  aria-expanded={!closed.includes(r.path)}
                  onClick={() =>
                    setToggled((all) => ({ ...all, [r.path]: closed.includes(r.path) }))
                  }
                  className="flex h-7 w-full items-center gap-1.5 pr-2 text-left text-fg-muted hover:bg-hover"
                  style={{ paddingLeft: 8 + r.depth * 12 }}
                >
                  <Folder className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  {closed.includes(r.path) && (
                    <ChevronRight className="size-3.5 shrink-0 text-fg-subtle" />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  aria-current={r.path === selected ? "true" : undefined}
                  onClick={() => {
                    setSelected(r.path);
                    setConfirmDelete(false);
                  }}
                  className={cn(
                    "flex h-7 w-full items-center gap-1.5 pr-2 text-left hover:bg-hover",
                    r.path === selected ? "bg-active text-fg" : "text-fg-muted",
                  )}
                  style={{ paddingLeft: 8 + r.depth * 12 }}
                >
                  <FileCode className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  {dirty(r.path) && (
                    <span
                      aria-label="Unsaved"
                      className="size-1.5 shrink-0 rounded-full bg-accent"
                    />
                  )}
                </button>
              )}
            </li>
          ))}
        </ul>
        {source.note && (
          <p className="border-t border-line px-3 py-2 text-xs text-fg-subtle">{source.note}</p>
        )}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-3">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-muted">
            {selected}
          </span>
          {!fixed && selected && (
            <>
              <IconButton
                size="sm"
                label="Rename file"
                onClick={() => setNaming({ mode: "rename", value: selected })}
              >
                <Pencil className="size-3.5" />
              </IconButton>
              <IconButton
                size="sm"
                label={confirmDelete ? "Click again to delete" : "Delete file"}
                onClick={deleteCurrent}
                onBlur={() => setConfirmDelete(false)}
                className={confirmDelete ? "text-danger" : undefined}
              >
                <Trash2 className="size-3.5" />
              </IconButton>
            </>
          )}
          <button
            type="button"
            onClick={saveCurrent}
            disabled={!dirty(selected) || saving}
            title="Save (Ctrl+S)"
            className="ml-1 inline-flex h-7 items-center gap-1.5 rounded-md bg-fg px-2.5 text-xs font-medium text-app hover:opacity-90 disabled:opacity-30"
          >
            <Save className="size-3.5" />
            Save{unsavedCount > 1 ? ` (${unsavedCount} unsaved)` : ""}
          </button>
        </div>
        {conflict && (
          <div className="flex items-center gap-2 border-b border-line bg-sunken px-3 py-1.5 text-xs text-fg-muted">
            <TriangleAlert className="size-3.5 shrink-0 text-danger" />
            <span className="flex-1">The file changed while you were editing it.</span>
            <button
              type="button"
              className="text-accent hover:underline"
              onClick={() => drop(selected)}
            >
              Use the changed file
            </button>
          </div>
        )}
        {typeof file === "object" && "problem" in file && !buffer ? (
          <p className="p-6 text-sm text-fg-muted">{file.problem}</p>
        ) : file === "loading" && !buffer ? (
          <div className="flex-1" aria-busy="true" />
        ) : selected ? (
          <CodeEditor
            key={selected}
            path={selected}
            value={value}
            onChange={edit}
            onSave={saveCurrent}
          />
        ) : (
          <p className="p-6 text-sm text-fg-muted">No file selected.</p>
        )}
      </div>
    </div>
  );
}
