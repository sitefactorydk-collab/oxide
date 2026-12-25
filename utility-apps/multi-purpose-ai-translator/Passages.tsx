import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { Badge, Button, IconButton, Toggle } from "oxide/ui";
import { readableText, type Doc } from "./doc";

const PAGE = 150;

/** Source and translation beside each other, passage by passage; the translation is editable. */
export function Passages({
  doc,
  busy,
  onEdit,
  onAgain,
}: {
  doc: Doc;
  busy: boolean;
  onEdit: (unit: number, text: string) => void;
  onAgain: (units: number[]) => void;
}) {
  const [only, setOnly] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const all = doc.units.map((u, i) => ({ u, i }));
  const marked = all.filter(({ u }) => u.problem);
  const list = only && marked.length ? marked : all;
  return (
    <div className="@container flex flex-col gap-3">
      {marked.length > 0 && (
        <div className="max-w-[320px]">
          <Toggle
            label={`Only those to check (${marked.length})`}
            checked={only}
            onChange={setOnly}
          />
        </div>
      )}
      {doc.units.some((u) => u.tags) && (
        <p className="text-[12px] text-fg-muted">
          Marks such as {"<1>…</1>"} stand for links and formatting. Keep them around the same
          words.
        </p>
      )}
      <ol aria-label="Passages" className="flex flex-col">
        {list.slice(0, shown).map(({ u, i }) => (
          <li
            key={i}
            className="grid gap-x-4 gap-y-1.5 border-b border-line py-2.5 last:border-b-0 @[400px]:grid-cols-[1fr_1fr_auto]"
          >
            <div className="min-w-0 pt-1">
              {u.hint && doc.kind !== "csv" && (
                <p className="mb-0.5 truncate text-[12px] text-fg-muted" title={u.hint}>
                  {u.hint}
                </p>
              )}
              <p className="text-[13px] leading-relaxed break-words whitespace-pre-wrap text-fg-muted select-text">
                {readableText(u.source, u.tags)}
              </p>
            </div>
            <div className="min-w-0">
              <textarea
                aria-label={`Translation of passage ${i + 1}`}
                value={u.target ?? ""}
                placeholder={busy ? "…" : "Not translated"}
                readOnly={busy}
                onChange={(e) => onEdit(i, e.target.value)}
                rows={1}
                className="field-sizing-content block w-full resize-none rounded-[6px] border border-transparent bg-transparent px-2 py-1 text-[13px] leading-relaxed text-fg outline-none placeholder:text-fg-subtle hover:border-line focus:border-accent"
              />
              {u.problem && (
                <p className="px-2 pt-0.5">
                  <Badge tone="bad">{u.problem}</Badge>
                </p>
              )}
            </div>
            <IconButton label="Translate this again" disabled={busy} onClick={() => onAgain([i])}>
              <RefreshCw />
            </IconButton>
          </li>
        ))}
      </ol>
      {list.length > shown && (
        <Button size="sm" className="self-center" onClick={() => setShown(shown + PAGE)}>
          Show {Math.min(PAGE, list.length - shown)} more of {list.length}
        </Button>
      )}
    </div>
  );
}
