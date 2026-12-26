import {
  FileCode2,
  FileText,
  Folder,
  Info,
  ListTree,
  NotebookPen,
  Pin,
  Search,
  Trash2,
  Unlink,
  X,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { commands, type KnowledgeFile, type ProjectKnowledge } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { Tooltip } from "@/components/ui/Tooltip";
import { useFileDrop } from "@/features/composer/useFileDrop";
import { errorMessage, unwrap } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { ContextAddMenu } from "./ContextAddMenu";
import {
  budgetPercent,
  contextCounts,
  count,
  fileDetails,
  formatSize,
  knowledgeSummary,
} from "./knowledge";
import { ConfirmDialog, KnowledgeFileDialog, Modal } from "./ProjectDialogs";
import {
  useDeleteKnowledgeFile,
  useProjectFolders,
  useProjectKnowledge,
  useRemoveContextItems,
  useRemoveProjectFolder,
  useSetKnowledgeAlways,
} from "./queries";
import type { ContextAdd } from "./useContextAdd";

const textButton =
  "h-7 rounded-lg px-2 text-md text-fg hover:bg-hover active:bg-active data-[state=open]:bg-active disabled:opacity-40";

function fileIcon(f: KnowledgeFile): LucideIcon {
  if (f.kind === "note") return NotebookPen;
  if (f.kind === "pdf" || /\.(md|markdown|txt)$/i.test(f.name)) return FileText;
  return FileCode2;
}

/** A line of the table: a linked folder or a file. */
interface Row {
  key: string;
  kind: "file" | "folder";
  /** The file's id or the folder's path. */
  id: string;
  name: string;
  icon: LucideIcon;
  size: string;
  details: string;
  /** More about it, on hover. */
  hint?: string;
  /** A file that goes into every chat in full. */
  always: boolean;
}

/**
 * Everything the chats of a project can read: linked folders and files in one table, with
 * search, multi-select, adding (also by dropping files) and what the files take of the budget.
 */
export function ContextWindow({
  projectId,
  add,
  open,
  onOpenChange,
}: {
  projectId: string;
  add: ContextAdd;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null);
  const change = (next: boolean) => {
    if (!next) {
      setQuery(null);
      setSelected(null);
    }
    onOpenChange(next);
  };
  const selecting = selected !== null;

  return (
    <Modal
      open={open}
      onOpenChange={change}
      title="Context"
      size="window"
      tall
      // Esc goes back one step at a time: the search, the selection, then the window.
      onEscapeKeyDown={(e) => {
        if (query === null && !selecting) return;
        e.preventDefault();
        if (query !== null) setQuery(null);
        else setSelected(null);
      }}
      actions={
        <>
          {query === null ? (
            <IconButton size="sm" label="Search context" onClick={() => setQuery("")}>
              <Search className="size-4" />
            </IconButton>
          ) : (
            <SearchField value={query} onChange={setQuery} onClose={() => setQuery(null)} />
          )}
          <button
            type="button"
            className={textButton}
            onClick={() => setSelected(selecting ? null : new Set())}
          >
            {selecting ? "Done" : "Select"}
          </button>
          <ContextAddMenu add={add}>
            <button type="button" aria-label="Add context" className={textButton}>
              Add
            </button>
          </ContextAddMenu>
        </>
      }
    >
      <ContextBody
        projectId={projectId}
        add={add}
        query={query ?? ""}
        selected={selected}
        onSelect={setSelected}
      />
    </Modal>
  );
}

function SearchField({
  value,
  onChange,
  onClose,
}: {
  value: string;
  onChange: (v: string) => void;
  onClose: () => void;
}) {
  return (
    <span className="relative flex w-52 min-w-0 items-center">
      <Search aria-hidden className="absolute left-2 size-3.5 text-fg-subtle" />
      <input
        autoFocus
        aria-label="Search context"
        placeholder="Search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-full min-w-0 rounded-lg border border-line bg-raised pl-7 pr-7 text-base text-fg outline-none focus:border-accent"
      />
      <button
        type="button"
        aria-label="Close search"
        onClick={onClose}
        className="absolute right-0.5 inline-flex size-6 items-center justify-center rounded-md text-fg-subtle hover:text-fg"
      >
        <X className="size-3.5" />
      </button>
    </span>
  );
}

function ContextBody({
  projectId,
  add,
  query,
  selected,
  onSelect,
}: {
  projectId: string;
  add: ContextAdd;
  query: string;
  selected: ReadonlySet<string> | null;
  onSelect: (s: ReadonlySet<string> | null) => void;
}) {
  const knowledge = useProjectKnowledge(projectId);
  const folders = useProjectFolders(projectId);
  const removeFile = useDeleteKnowledgeFile(projectId);
  const setAlways = useSetKnowledgeAlways(projectId);
  const unlink = useRemoveProjectFolder(projectId);
  const removeMany = useRemoveContextItems(projectId);
  const [viewing, setViewing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { addPaths, addFiles } = add;
  const dragging = useFileDrop(
    useMemo(() => ({ onPaths: addPaths, onFiles: addFiles }), [addPaths, addFiles]),
    true,
  );

  const rows = useMemo<Row[]>(
    () => [
      ...folders.data.map((f) => ({
        key: `folder:${f.path}`,
        kind: "folder" as const,
        id: f.path,
        name: f.name,
        icon: Folder,
        size: "–",
        details: "Linked folder",
        hint: f.path,
        always: false,
      })),
      ...(knowledge.data?.files ?? []).map((f) => ({
        key: `file:${f.id}`,
        kind: "file" as const,
        id: f.id,
        name: f.name,
        icon: fileIcon(f),
        size: formatSize(f.chars),
        details: fileDetails(f),
        hint: [f.name, f.about, f.note].filter(Boolean).join("\n"),
        always: f.always,
      })),
    ],
    [folders.data, knowledge.data],
  );
  const words = query.trim().toLowerCase();
  const shown = words ? rows.filter((r) => r.name.toLowerCase().includes(words)) : rows;
  const chosen = selected ? rows.filter((r) => selected.has(r.key)) : [];
  const allShown = shown.length > 0 && shown.every((r) => selected?.has(r.key));
  const files = chosen.filter((r) => r.kind === "file").map((r) => r.id);
  const paths = chosen.filter((r) => r.kind === "folder").map((r) => r.id);

  const toggle = (keys: string[], on: boolean) => {
    const next = new Set(selected);
    for (const k of keys) {
      if (on) next.add(k);
      else next.delete(k);
    }
    onSelect(next);
  };
  const failed = { onError: (e: unknown) => toast(errorMessage(e), "error") };
  const openRow = (r: Row) => {
    if (r.kind === "file") setViewing(r.id);
    else {
      void unwrap(commands.openProjectFolder(projectId, r.id)).catch((e: unknown) =>
        toast(errorMessage(e), "error"),
      );
    }
  };
  const removeChosen = () =>
    removeMany.mutate(
      { files, folders: paths },
      {
        onSuccess: (r) => {
          const done = [
            r.files > 0 && `Removed ${count(r.files, "file")}`,
            r.folders > 0 && `Unlinked ${count(r.folders, "folder")}`,
          ].filter(Boolean);
          if (done.length > 0) toast(done.join(" · "));
          for (const e of r.errors) toast(e, "error");
          onSelect(null);
        },
      },
    );

  const error = knowledge.error ?? folders.error;
  const loading = !knowledge.data || folders.isPending;

  return (
    <div className="relative -mx-3 flex min-h-0 flex-1 flex-col">
      {error && (
        <p role="alert" className="px-3 pb-3 text-base text-danger">
          {errorMessage(error)}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.length > 0 && (
          <table aria-label="Context" className="w-full table-fixed text-left text-md">
            <thead className="sticky top-0 z-10 bg-app text-sm text-fg-muted">
              <tr className="h-9 shadow-[inset_0_-1px_0_var(--ox-line)]">
                {selected && (
                  <th scope="col" className="w-9 pl-3">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      title="Select all"
                      checked={allShown}
                      disabled={shown.length === 0}
                      onChange={(e) =>
                        toggle(
                          shown.map((r) => r.key),
                          e.target.checked,
                        )
                      }
                      className="block size-4 accent-accent"
                    />
                  </th>
                )}
                <Heading className="pl-3">Name</Heading>
                <Heading className="w-[72px]">Size</Heading>
                <Heading className="w-[200px]">Details</Heading>
                <th scope="col" className="w-[68px]">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <ContextRow
                  key={r.key}
                  row={r}
                  selected={selected ? selected.has(r.key) : null}
                  onToggle={(on) => toggle([r.key], on)}
                  onOpen={() => openRow(r)}
                  onAlways={(always) => setAlways.mutate({ id: r.id, always }, failed)}
                  onRemove={() =>
                    r.kind === "file"
                      ? removeFile.mutate(r.id, failed)
                      : unlink.mutate(r.id, failed)
                  }
                />
              ))}
            </tbody>
          </table>
        )}
        {!loading && shown.length === 0 && (
          <p className="px-3 py-16 text-center text-md text-fg-muted">
            {words
              ? `Nothing here is called “${query.trim()}”.`
              : "Drop files here, or use Add for files, text and folders."}
          </p>
        )}
      </div>
      <div className="px-3 pt-4">
        {selected && (
          <div className="mb-4 flex items-center justify-between gap-3">
            <span role="status" className="text-base text-fg-muted">
              {chosen.length === 0 ? "Nothing selected" : `${chosen.length} selected`}
            </span>
            <button
              type="button"
              disabled={chosen.length === 0 || removeMany.isPending}
              onClick={() => setConfirming(true)}
              className="h-8 rounded-lg border border-line px-3 text-base text-danger hover:bg-danger-soft disabled:pointer-events-none disabled:opacity-40"
            >
              Remove selected
            </button>
          </div>
        )}
        {knowledge.data && !folders.isPending && (
          <Budget knowledge={knowledge.data} folders={folders.data.length} adding={add.adding} />
        )}
      </div>
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-raised/95">
          <p className="font-serif text-xl text-fg">Drop files to add them to Context</p>
        </div>
      )}
      <KnowledgeFileDialog fileId={viewing} onClose={() => setViewing(null)} />
      <ConfirmDialog
        stacked
        open={confirming}
        onOpenChange={setConfirming}
        title={
          paths.length === 0
            ? `Remove ${count(files.length, "file")}?`
            : files.length === 0
              ? `Unlink ${count(paths.length, "folder")}?`
              : `Remove ${count(files.length, "file")} and unlink ${count(paths.length, "folder")}?`
        }
        body={[
          files.length > 0 && "Chats in this project lose the removed files.",
          paths.length > 0 &&
            "Unlinking deletes nothing on your disk: a folder and its files stay where they are.",
        ]
          .filter(Boolean)
          .join(" ")}
        confirmLabel={files.length === 0 ? "Unlink" : "Remove"}
        onConfirm={removeChosen}
      />
    </div>
  );
}

function Heading({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <th scope="col" className={cn("font-medium", className)}>
      {children}
    </th>
  );
}

function ContextRow({
  row,
  selected,
  onToggle,
  onOpen,
  onAlways,
  onRemove,
}: {
  row: Row;
  /** `null`: not selecting. */
  selected: boolean | null;
  onToggle: (on: boolean) => void;
  onOpen: () => void;
  onAlways: (always: boolean) => void;
  onRemove: () => void;
}) {
  const Icon = row.icon;
  const folder = row.kind === "folder";
  const name = (
    <>
      <Icon aria-hidden className="size-[18px] shrink-0 text-fg-muted" />
      <span className="min-w-0 truncate text-fg">{row.name}</span>
      {folder && (
        <span aria-hidden className="shrink-0 text-sm text-fg-subtle">
          On this computer
        </span>
      )}
    </>
  );
  // Seen under the mouse and on focus.
  const shy = "opacity-0 focus-visible:opacity-100 group-hover:opacity-100";
  // The name reaches over the whole row, so a click anywhere counts.
  const reach = "flex min-w-0 items-center gap-2.5 after:absolute after:inset-0 after:content-['']";
  return (
    <tr
      title={row.hint ?? row.name}
      className="group relative h-[45px] shadow-[inset_0_-1px_0_var(--ox-line)] hover:bg-hover"
    >
      {selected !== null && (
        <td className="pl-3">
          <input
            type="checkbox"
            id={`select-${row.key}`}
            aria-label={`Select ${row.name}`}
            checked={selected}
            onChange={(e) => onToggle(e.target.checked)}
            className="block size-4 accent-accent"
          />
        </td>
      )}
      <td className="pl-3 pr-3">
        {selected !== null ? (
          <label htmlFor={`select-${row.key}`} className={reach}>
            {name}
          </label>
        ) : (
          <button
            type="button"
            aria-label={folder ? `Open ${row.name}` : row.name}
            onClick={onOpen}
            className={cn(reach, "w-full text-left")}
          >
            {name}
          </button>
        )}
      </td>
      <td className="truncate pr-2 text-base text-fg-muted">{row.size}</td>
      <td className="truncate text-base text-fg-muted">{row.details}</td>
      <td>
        {selected === null && (
          <span className="relative z-[1] flex justify-end gap-0.5 pr-1.5">
            {!folder && (
              <IconButton
                size="sm"
                label={`Always include ${row.name} in full`}
                aria-pressed={row.always}
                onClick={() => onAlways(!row.always)}
                className={cn(row.always ? "!text-accent" : shy)}
              >
                <Pin className={cn("size-3.5", row.always && "fill-current")} />
              </IconButton>
            )}
            <IconButton
              size="sm"
              label={`${folder ? "Unlink" : "Remove"} ${row.name}`}
              onClick={onRemove}
              className={shy}
            >
              {folder ? <Unlink className="size-3.5" /> : <Trash2 className="size-3.5" />}
            </IconButton>
          </span>
        )}
      </td>
    </tr>
  );
}

/** Always at the bottom: how full the budget is, and what that means for the chats. */
function Budget({
  knowledge,
  folders,
  adding,
}: {
  knowledge: ProjectKnowledge;
  folders: number;
  adding: boolean;
}) {
  const percent = knowledge.mode === "empty" ? 0 : budgetPercent(knowledge);
  const counts = contextCounts(knowledge.files.length, folders);
  return (
    <>
      <div
        role="meter"
        aria-label="Knowledge budget used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1 overflow-hidden rounded-full bg-active"
      >
        <div
          className={cn(
            "h-full rounded-full",
            knowledge.mode === "index" ? "bg-fg-subtle" : "bg-accent",
          )}
          style={{ width: `${percent}%` }}
        />
      </div>
      <div className="mt-2 flex items-start gap-1.5 text-sm text-fg-muted">
        {knowledge.mode === "index" && (
          <ListTree aria-hidden className="mt-[3px] size-3.5 shrink-0" />
        )}
        <p>
          {adding ? "Adding files… " : counts && `${counts} · `}
          <span>{knowledgeSummary(knowledge)}</span>
        </p>
        <Tooltip
          side="top"
          label="Linked folders don’t count. A pinned file goes into every chat in full."
        >
          <button
            type="button"
            aria-label="What counts towards the budget"
            className="mt-0.5 shrink-0 rounded-full text-fg-subtle hover:text-fg"
          >
            <Info className="size-4" />
          </button>
        </Tooltip>
      </div>
    </>
  );
}
