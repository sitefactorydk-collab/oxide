import { ArchiveRestore, Copy, Download, Pencil, Trash2, Upload, Plus } from "lucide-react";
import { Badge, Button, IconButton } from "oxide/ui";
import { plural, pluginNoun, withArticle, type Item, type Platform } from "./types";

/** The plugins in the app's folder. */
export function Browser({
  platform: P,
  folderName,
  items,
  shown,
  gone,
  locked,
  dragging,
  onNew,
  onImport,
  onEdit,
  onClone,
  onDownload,
  onDelete,
  onGone,
}: {
  platform: Platform;
  folderName: string;
  /** Null until the folder was read. */
  items: Item[] | null;
  /** Those that fit the search, in order. */
  shown: Item[];
  /** Deleted plugins that can be restored. */
  gone: number;
  locked: boolean;
  dragging: boolean;
  onNew: () => void;
  onImport: () => void;
  onEdit: (i: Item) => void;
  onClone: (i: Item) => void;
  onDownload: (i: Item) => void;
  onDelete: (i: Item) => void;
  onGone: () => void;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      <div className="mx-auto flex max-w-[1200px] flex-col gap-3">
        {dragging && (
          <p className="rounded-[12px] border border-dashed border-accent bg-accent-soft p-5 text-center text-[13px]">
            Drop a ZIP file to import it
          </p>
        )}
        {items === null ? (
          <p className="text-[13px] text-fg-muted">Reading the folder…</p>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-4 px-6 py-16 text-center">
            <P.Icon aria-hidden className="size-7 text-fg-subtle" />
            <p className="max-w-[400px] text-[13px] leading-relaxed text-fg-muted">
              No {P.nounPlural} in {folderName} yet. Make one with AI, or import an installable ZIP
              (you can also drop it here).
            </p>
            <div className="flex gap-2">
              <Button disabled={locked} onClick={onImport}>
                <Upload /> Import ZIP
              </Button>
              <Button kind="primary" disabled={locked} onClick={onNew}>
                <Plus /> New {P.noun}
              </Button>
            </div>
          </div>
        ) : shown.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-fg-muted">
            No {P.nounPlural} fit the search.
          </p>
        ) : (
          <ul
            aria-label={P.nounPlural}
            className="grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-3"
          >
            {shown.map((i) => (
              <li
                key={i.folderName}
                className="flex flex-col rounded-[12px] border border-line bg-raised p-3.5"
              >
                <div className="flex items-start gap-2">
                  <h3
                    className="min-w-0 flex-1 truncate text-[14px] font-medium"
                    title={i.meta.name}
                  >
                    {i.meta.name}
                  </h3>
                  {i.meta.version && <Badge>v{i.meta.version}</Badge>}
                </div>
                <p
                  title={i.folderName}
                  className="truncate font-[family-name:var(--ox-font-mono)] text-[11px] leading-5 text-fg-muted"
                >
                  {i.folderName}
                </p>
                <p className="mt-1 mb-3 line-clamp-2 min-h-[36px] text-[13px] leading-[18px] text-fg-muted">
                  {!i.meta.recognized
                    ? `This folder isn't ${withArticle(pluginNoun(P.noun))}.`
                    : P.kinds.length > 1
                      ? [i.kind.label, i.meta.description].filter(Boolean).join(" · ")
                      : i.meta.description}
                </p>
                <div className="mt-auto flex items-center gap-1.5">
                  <Button
                    size="sm"
                    disabled={locked}
                    aria-label={`Edit ${i.meta.name}`}
                    onClick={() => onEdit(i)}
                  >
                    <Pencil /> Edit
                  </Button>
                  <Button
                    size="sm"
                    disabled={locked}
                    aria-label={`Clone ${i.meta.name}`}
                    onClick={() => onClone(i)}
                  >
                    <Copy /> Clone
                  </Button>
                  <Button
                    size="sm"
                    disabled={locked}
                    aria-label={`Download ${i.meta.name}`}
                    title="Download as an installable ZIP"
                    onClick={() => onDownload(i)}
                  >
                    <Download /> ZIP
                  </Button>
                  <IconButton
                    label={`Delete ${i.meta.name}`}
                    disabled={locked}
                    className="ml-auto"
                    onClick={() => onDelete(i)}
                  >
                    <Trash2 />
                  </IconButton>
                </div>
              </li>
            ))}
          </ul>
        )}
        {gone > 0 && (
          <Button size="sm" kind="ghost" className="self-center" disabled={locked} onClick={onGone}>
            <ArchiveRestore /> {plural(gone, `deleted ${P.noun}`, `deleted ${P.nounPlural}`)} can be
            restored
          </Button>
        )}
      </div>
    </div>
  );
}
