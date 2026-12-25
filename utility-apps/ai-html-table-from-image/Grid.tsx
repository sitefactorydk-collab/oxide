import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { gridOf, shortRows, widthOf, type Table } from "./table";

export interface Place {
  row: number;
  col: number;
}

/**
 * The table on the screen, its cells editable: click one or press Enter on it. Enter saves,
 * Shift+Enter makes a new line, Tab goes on to the next cell, Esc leaves it as it was.
 */
export function Grid({
  table,
  selected,
  locked,
  onSelect,
  onText,
}: {
  table: Table;
  selected: Place | null;
  /** The AI is changing it: no editing now. */
  locked?: boolean;
  onSelect: (p: Place) => void;
  onText: (row: number, index: number, text: string) => void;
}) {
  const [editing, setEditing] = useState<{ row: number; index: number; text: string } | null>(null);
  const box = useRef<HTMLTableElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const grid = gridOf(table);
  const short = new Set(shortRows(table).map((s) => s.row));
  const colOf = (row: number, index: number) =>
    grid[row]?.findIndex((s) => s?.first && s.row === row && s.index === index) ?? 0;

  const key = editing ? `${editing.row}:${editing.index}` : "";
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [key]);

  const edit = (row: number, index: number) => {
    const c = table.rows[row]?.[index];
    if (!c || locked) return;
    onSelect({ row, col: colOf(row, index) });
    setEditing({ row, index, text: c.text });
  };
  const done = (save: boolean) => {
    if (!editing) return;
    if (save && editing.text !== table.rows[editing.row]?.[editing.index]?.text)
      onText(editing.row, editing.index, editing.text);
    setEditing(null);
  };
  const focusCell = (row: number, index: number) =>
    box.current?.querySelector<HTMLElement>(`[data-cell="${row}:${index}"]`)?.focus();
  const next = (by: 1 | -1) => {
    if (!editing) return;
    const all = table.rows.flatMap((r, row) => r.map((_, index) => ({ row, index })));
    const at = all.findIndex((c) => c.row === editing.row && c.index === editing.index);
    const to = all[at + by];
    done(true);
    if (to) edit(to.row, to.index);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      const { row, index } = editing ?? { row: 0, index: 0 };
      done(false);
      setTimeout(() => focusCell(row, index));
    } else if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      const { row, index } = editing ?? { row: 0, index: 0 };
      done(true);
      setTimeout(() => focusCell(row, index));
    } else if (e.key === "Tab") {
      e.preventDefault();
      next(e.shiftKey ? -1 : 1);
    }
  };

  return (
    <table ref={box} className="border-collapse text-[13px]">
      {table.caption && (
        <caption className="pb-2 text-left text-[13px] text-fg-muted">{table.caption}</caption>
      )}
      <tbody>
        {table.rows.map((cells, r) => (
          <tr key={r} className={short.has(r) ? "bg-danger-soft" : undefined}>
            {cells.map((c, i) => {
              const Tag = c.head ? "th" : "td";
              const on = editing?.row === r && editing.index === i;
              const spot = selected ? grid[selected.row]?.[selected.col] : undefined;
              const chosen = spot?.row === r && spot.index === i;
              return (
                <Tag
                  key={i}
                  data-cell={`${r}:${i}`}
                  tabIndex={0}
                  colSpan={c.colspan}
                  rowSpan={c.rowspan}
                  onClick={() => !on && edit(r, i)}
                  onFocus={(e) => {
                    if (e.target === e.currentTarget) onSelect({ row: r, col: colOf(r, i) });
                  }}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && e.key === "Enter" && !e.ctrlKey) {
                      e.preventDefault();
                      edit(r, i);
                    }
                  }}
                  style={{ textAlign: c.align || "left" }}
                  className={`relative min-w-14 cursor-text border border-line align-top font-normal whitespace-pre-wrap outline-none ${
                    c.head ? "bg-sunken font-medium" : ""
                  } ${chosen ? "ring-2 ring-accent/60 ring-inset" : ""} ${on ? "p-0" : "px-2.5 py-1.5"}`}
                >
                  {on ? (
                    <textarea
                      ref={field}
                      aria-label={`Row ${r + 1}, column ${colOf(r, i) + 1}`}
                      value={editing.text}
                      rows={editing.text.split("\n").length}
                      cols={Math.max(6, ...editing.text.split("\n").map((l) => l.length + 1))}
                      onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                      onBlur={() => done(true)}
                      onKeyDown={onKey}
                      style={{ textAlign: c.align || "left" }}
                      className="block w-full resize-none bg-raised px-2.5 py-1.5 text-[13px] text-fg outline-none"
                    />
                  ) : (
                    c.text || " "
                  )}
                </Tag>
              );
            })}
            {short.has(r) && (
              <td
                colSpan={Math.max(1, widthOf(table) - (grid[r]?.length ?? 0))}
                className="px-2.5 py-1.5 text-[12px] text-danger"
              >
                too short
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
