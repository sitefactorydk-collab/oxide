import { ChevronRight, File, Folder } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { count } from "./knowledge";
import { fileTree, filesIn, type TreeFolder } from "./folderTree";

/** A file to choose; `note` is shown at the right ("2.1 kB"). */
export interface TreeFile {
  path: string;
  note: string;
}

const boxClass = "block size-4 shrink-0 accent-accent";
const line = "flex h-8 items-center gap-2 rounded-lg pr-2 hover:bg-hover";

/** Files by folder with a box each; a folder's box takes everything in it. */
export function FileTree({
  label,
  files,
  chosen,
  onChange,
  disabled,
}: {
  label: string;
  files: readonly TreeFile[];
  /** Paths. */
  chosen: ReadonlySet<string>;
  onChange: (paths: ReadonlySet<string>) => void;
  disabled?: boolean;
}) {
  const top = useMemo(() => fileTree(files, (f) => f.path), [files]);
  const set = (paths: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const p of paths) {
      if (on) next.add(p);
      else next.delete(p);
    }
    onChange(next);
  };
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="sr-only">{label}</legend>
      <Level folder={top} depth={0} chosen={chosen} onSet={set} />
    </fieldset>
  );
}

interface LevelProps {
  folder: TreeFolder<TreeFile>;
  depth: number;
  chosen: ReadonlySet<string>;
  onSet: (paths: string[], on: boolean) => void;
}

function Level({ folder, depth, chosen, onSet }: LevelProps) {
  return (
    <ul className="text-md">
      {folder.folders.map((f) => (
        <FolderLine key={f.path} folder={f} depth={depth} chosen={chosen} onSet={onSet} />
      ))}
      {folder.files.map(({ name, file }) => (
        <li key={file.path}>
          <label className={line} style={{ paddingLeft: 32 + depth * 20 }} title={file.path}>
            <input
              type="checkbox"
              aria-label={file.path}
              checked={chosen.has(file.path)}
              onChange={(e) => onSet([file.path], e.target.checked)}
              className={boxClass}
            />
            <File aria-hidden className="size-4 shrink-0 text-fg-muted" />
            <span className="min-w-0 flex-1 truncate text-fg">{name}</span>
            <span className="shrink-0 text-sm text-fg-subtle">{file.note}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

function FolderLine({ folder, depth, chosen, onSet }: LevelProps) {
  const [open, setOpen] = useState(depth === 0);
  const paths = useMemo(() => filesIn(folder).map((f) => f.path), [folder]);
  const on = paths.filter((p) => chosen.has(p)).length;
  return (
    <li>
      <div className={line} style={{ paddingLeft: 4 + depth * 20 }}>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${open ? "Close" : "Open"} ${folder.path}`}
          onClick={() => setOpen(!open)}
          className="-mr-1 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-fg-muted hover:text-fg"
        >
          <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />
        </button>
        <label className="flex min-w-0 flex-1 items-center gap-2" title={folder.path}>
          <input
            type="checkbox"
            aria-label={`${folder.path}, ${count(paths.length, "file")}`}
            ref={(el) => {
              if (el) el.indeterminate = on > 0 && on < paths.length;
            }}
            checked={on === paths.length}
            onChange={(e) => onSet(paths, e.target.checked)}
            className={boxClass}
          />
          <Folder aria-hidden className="size-4 shrink-0 text-fg-muted" />
          <span className="min-w-0 flex-1 truncate text-fg">{folder.name}</span>
          <span className="shrink-0 text-sm text-fg-subtle">
            {on > 0 && on < paths.length
              ? `${on} of ${count(paths.length, "file")}`
              : count(paths.length, "file")}
          </span>
        </label>
      </div>
      {open && <Level folder={folder} depth={depth + 1} chosen={chosen} onSet={onSet} />}
    </li>
  );
}
