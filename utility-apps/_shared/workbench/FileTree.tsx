import { ChevronDown, ChevronRight, File as FileIcon, Folder as FolderIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

interface TreeNode {
  name: string;
  path: string;
  dir: boolean;
  children: Map<string, TreeNode>;
}

function buildTree(paths: string[], dirs: string[]): TreeNode {
  const root: TreeNode = { name: "", path: "", dir: true, children: new Map() };
  const add = (path: string, dir: boolean) => {
    const parts = path.split("/").filter(Boolean);
    let node = root;
    parts.forEach((part, i) => {
      const p = parts.slice(0, i + 1).join("/");
      const last = i === parts.length - 1;
      let next = node.children.get(part);
      if (!next) {
        next = { name: part, path: p, dir: last ? dir : true, children: new Map() };
        node.children.set(part, next);
      }
      node = next;
    });
  };
  for (const d of dirs) add(d, true);
  for (const p of paths) add(p, false);
  return root;
}

/** A plugin's files and folders. A dot marks unsaved edits and what the AI just changed. */
export function FileTree({
  paths,
  dirs,
  selected,
  unsaved,
  changed,
  onSelect,
}: {
  paths: string[];
  dirs: string[];
  selected: string | null;
  unsaved: string[];
  changed: string[];
  onSelect: (path: string) => void;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const root = useMemo(() => buildTree(paths, dirs), [paths, dirs]);

  const row = (node: TreeNode, depth: number): ReactNode => {
    const kids = [...node.children.values()].sort((a, b) =>
      a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1,
    );
    if (!node.path) return kids.map((k) => row(k, depth));
    const active = selected === node.path;
    const open = !closed.has(node.path);
    const mark = unsaved.includes(node.path)
      ? { label: "unsaved", colour: "bg-accent" }
      : changed.includes(node.path)
        ? { label: "changed by AI", colour: "bg-success" }
        : null;
    return (
      <div key={node.path}>
        <button
          type="button"
          title={node.path}
          aria-current={active || undefined}
          aria-expanded={node.dir ? open : undefined}
          style={{ paddingLeft: depth * 12 + 6 }}
          className={`flex h-7 w-full items-center gap-1.5 rounded-[6px] pr-1.5 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
            active ? "bg-active font-medium text-fg" : "text-fg hover:bg-hover"
          }`}
          onClick={() => {
            onSelect(node.path);
            if (!node.dir) return;
            const next = new Set(closed);
            if (!next.delete(node.path)) next.add(node.path);
            setClosed(next);
          }}
        >
          {node.dir ? (
            <>
              {open ? (
                <ChevronDown aria-hidden className="size-3.5 shrink-0 text-fg-muted" />
              ) : (
                <ChevronRight aria-hidden className="size-3.5 shrink-0 text-fg-muted" />
              )}
              <FolderIcon aria-hidden className="size-4 shrink-0 text-fg-muted" />
            </>
          ) : (
            <FileIcon aria-hidden className="size-4 shrink-0 text-fg-muted" />
          )}
          <span className="truncate">{node.name}</span>
          {mark && !node.dir && (
            <span
              role="img"
              aria-label={mark.label}
              className={`ml-auto size-2 shrink-0 rounded-full ${mark.colour}`}
            />
          )}
        </button>
        {node.dir && open && kids.map((k) => row(k, depth + 1))}
      </div>
    );
  };

  return <div className="min-h-0 flex-1 overflow-y-auto p-1.5">{row(root, 0)}</div>;
}
