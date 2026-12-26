import { Folder, Link2, X } from "lucide-react";
import { Tooltip } from "@/components/ui/Tooltip";
import { cn } from "@/lib/cn";
import type { FolderView } from "./folders";

/**
 * The composer's chips for folders shared with the chat. A project's folders (Phase 33) have
 * a link mark and no remove button: they are unlinked on the project page. `quiet`: without
 * boxes, for the line below the box on the start pages.
 */
export function FolderChips({
  folders,
  onRemove,
  quiet,
}: {
  folders: FolderView[];
  onRemove: (path: string) => void;
  quiet?: boolean;
}) {
  if (folders.length === 0) return null;
  return (
    <ul
      aria-label="Shared folders"
      className={cn("flex flex-wrap", quiet ? "gap-x-2" : "mb-2 gap-2")}
    >
      {folders.map((f) => (
        <li
          key={f.path}
          className={cn(
            "flex h-8 max-w-64 items-center gap-1.5 text-sm",
            quiet
              ? "min-w-0 text-fg-muted"
              : "rounded-lg border border-line bg-sunken pl-2 pr-1 text-fg",
          )}
        >
          <Folder aria-hidden className="size-4 shrink-0 text-fg-subtle" />
          <Tooltip
            label={
              f.fromProject
                ? `${f.path} · Linked to the project; unlink it on the project page`
                : f.path
            }
          >
            <span className="truncate">{f.name}</span>
          </Tooltip>
          {f.fromProject ? (
            <span className="inline-flex size-6 shrink-0 items-center justify-center text-fg-subtle">
              <Link2 aria-label="From the project" className="size-3.5" />
            </span>
          ) : (
            <button
              type="button"
              aria-label={`Stop sharing ${f.name}`}
              onClick={() => onRemove(f.path)}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-fg-subtle hover:bg-hover hover:text-fg"
            >
              <X className="size-3.5" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
