/** A table as data: read from a model's HTML, checked, edited and written in other formats. */

export type Align = "" | "left" | "center" | "right";

export interface Cell {
  /** Its text; a line break is `\n`. */
  text: string;
  head: boolean;
  align: Align;
  colspan: number;
  rowspan: number;
}

export interface Table {
  caption: string;
  rows: Cell[][];
}

export const cell = (text = "", head = false): Cell => ({
  text,
  head,
  align: "",
  colspan: 1,
  rowspan: 1,
});

const MAX_SPAN = 200;
const span = (v: string | null) => Math.max(1, Math.min(MAX_SPAN, parseInt(v ?? "1", 10) || 1));

function textOf(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll("script, style").forEach((n) => n.remove());
  // A table inside a cell: its rows as lines, its cells side by side.
  copy.querySelectorAll("table td, table th").forEach((c) => c.append(" "));
  copy.querySelectorAll("br").forEach((n) => n.replaceWith("\n"));
  copy.querySelectorAll("p, div, li, tr").forEach((n) => n.append("\n"));
  return (copy.textContent ?? "")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function alignOf(el: Element): Align {
  const a = /text-align\s*:\s*(left|center|right)/i.exec(el.getAttribute("style") ?? "")?.[1];
  return ((a ?? el.getAttribute("align") ?? "").toLowerCase() as Align) || "";
}

/** Every table in a model's answer, also one that was cut off. */
export function tablesIn(answer: string): Table[] {
  const from = answer.search(/<table[\s>]/i);
  if (from < 0) return [];
  const doc = new DOMParser().parseFromString(answer.slice(from), "text/html");
  return Array.from(doc.querySelectorAll("table"))
    .filter((t) => !t.parentElement?.closest("table"))
    .map((t) => ({
      caption: t.caption ? textOf(t.caption) : "",
      rows: Array.from(t.rows)
        .map((r) =>
          Array.from(r.cells).map((c) => {
            const align = alignOf(c);
            return {
              text: textOf(c),
              head: c.tagName === "TH",
              align: ["left", "center", "right"].includes(align) ? align : ("" as Align),
              colspan: span(c.getAttribute("colspan")),
              rowspan: span(c.getAttribute("rowspan")),
            };
          }),
        )
        .filter((r) => r.length > 0),
    }))
    .filter((t) => t.rows.length > 0);
}

/** Which cell covers a place, and whether the place is the cell's first. */
export interface Spot {
  row: number;
  index: number;
  first: boolean;
}

/** The table's places: `grid[row][column]`, merged cells counted at each place they cover. */
export function gridOf(t: Table): Array<Array<Spot | undefined>> {
  const grid: Array<Array<Spot | undefined>> = t.rows.map(() => []);
  t.rows.forEach((cells, r) => {
    let col = 0;
    cells.forEach((c, index) => {
      while (grid[r]?.[col]) col++;
      for (let y = 0; y < c.rowspan && r + y < t.rows.length; y++) {
        for (let x = 0; x < c.colspan; x++) {
          (grid[r + y] as Array<Spot | undefined>)[col + x] ??= {
            row: r,
            index,
            first: y === 0 && x === 0,
          };
        }
      }
      col += c.colspan;
    });
  });
  return grid;
}

export const widthOf = (t: Table) => Math.max(0, ...gridOf(t).map((r) => r.length));

/** Rows with fewer columns than the table: `row` and how many are `missing`. */
export function shortRows(t: Table): Array<{ row: number; missing: number }> {
  const grid = gridOf(t);
  const width = Math.max(0, ...grid.map((r) => r.length));
  return grid.flatMap((r, row) => {
    let have = 0;
    for (let c = 0; c < width; c++) if (r[c]) have++;
    return have < width ? [{ row, missing: width - have }] : [];
  });
}

/** Adds empty cells at the end of the rows that are too short. */
export function fillShortRows(t: Table): Table {
  const grid = gridOf(t);
  const short = new Map(shortRows(t).map((s) => [s.row, s.missing]));
  return {
    ...t,
    rows: t.rows.map((cells, r) => {
      const n = short.get(r) ?? 0;
      const from = grid[r]?.length ?? 0;
      // Aligned like the cell above.
      const above = (c: number): Align => {
        const s = grid[r - 1]?.[c];
        const it = s && t.rows[s.row]?.[s.index];
        return it && !it.head ? it.align : "";
      };
      const head = cells.length > 0 && cells.every((c) => c.head);
      return n
        ? [
            ...cells,
            ...Array.from({ length: n }, (_, i) => ({ ...cell("", head), align: above(from + i) })),
          ]
        : cells;
    }),
  };
}

export function setText(t: Table, row: number, index: number, text: string): Table {
  return {
    ...t,
    rows: t.rows.map((cells, r) =>
      r === row ? cells.map((c, i) => (i === index ? { ...c, text } : c)) : cells,
    ),
  };
}

const copyRows = (t: Table) => t.rows.map((r) => r.map((c) => ({ ...c })));

/** The first cell of `row` that starts at or after a column, as an index into the row. */
function indexAt(grid: ReturnType<typeof gridOf>, row: number, col: number): number {
  let n = 0;
  for (let c = 0; c < col; c++) {
    const s = grid[row]?.[c];
    if (s?.first && s.row === row) n++;
  }
  return n;
}

/** A new empty row before row `at` (`rows.length`: at the end). */
export function addRow(t: Table, at: number): Table {
  const grid = gridOf(t);
  const width = widthOf(t);
  const rows = copyRows(t);
  const fresh: Cell[] = [];
  for (let c = 0; c < width; c++) {
    const above = grid[at - 1]?.[c];
    const below = grid[at]?.[c];
    // A merged cell that goes over the place grows with it.
    if (above && below && above.row === below.row && above.index === below.index) {
      const grown = rows[above.row]?.[above.index];
      const left = grid[at]?.[c - 1];
      if (grown && !(left && left.row === above.row && left.index === above.index)) grown.rowspan++;
    } else fresh.push(cell());
  }
  rows.splice(at, 0, fresh);
  return { ...t, rows };
}

export function removeRow(t: Table, at: number): Table {
  if (t.rows.length <= 1) return t;
  const grid = gridOf(t);
  const rows = copyRows(t);
  const seen = new Set<Cell>();
  // From the right, so the places in the next row stay right while cells move into it.
  for (let c = widthOf(t) - 1; c >= 0; c--) {
    const s = grid[at]?.[c];
    const it = s && rows[s.row]?.[s.index];
    if (!s || !it || it.rowspan === 1 || seen.has(it)) continue;
    if (s.row < at) {
      seen.add(it);
      it.rowspan--;
    } else if (s.first) {
      seen.add(it);
      rows[at + 1]?.splice(indexAt(grid, at + 1, c), 0, { ...it, rowspan: it.rowspan - 1 });
    }
  }
  rows.splice(at, 1);
  return { ...t, rows };
}

/** A new empty column before column `at` (the width: at the end). */
export function addColumn(t: Table, at: number): Table {
  const grid = gridOf(t);
  const rows = copyRows(t);
  const grown = new Set<Cell>();
  t.rows.forEach((cells, r) => {
    const left = grid[r]?.[at - 1];
    const right = grid[r]?.[at];
    if (left && right && left.row === right.row && left.index === right.index) {
      const it = rows[left.row]?.[left.index];
      if (it && !grown.has(it)) {
        grown.add(it);
        it.colspan++;
      }
      return;
    }
    const head = cells.length > 0 && cells.every((c) => c.head);
    rows[r]?.splice(indexAt(grid, r, at), 0, cell("", head));
  });
  return { ...t, rows };
}

export function removeColumn(t: Table, at: number): Table {
  if (widthOf(t) <= 1) return t;
  const grid = gridOf(t);
  const rows = copyRows(t);
  const gone = new Set<Cell>();
  const seen = new Set<Cell>();
  t.rows.forEach((_, r) => {
    const s = grid[r]?.[at];
    const it = s && rows[s.row]?.[s.index];
    if (!it || seen.has(it)) return;
    seen.add(it);
    if (it.colspan > 1) it.colspan--;
    else gone.add(it);
  });
  const left = rows.map((r) => r.filter((c) => !gone.has(c)));
  return { ...t, rows: left.some((r) => r.length) ? left : rows };
}

// ---------------------------------------------------------------- formats

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface HtmlStyle {
  look: "bare" | "basic" | "class";
  className: string;
  /** In a box that scrolls sideways on narrow screens. */
  responsive: boolean;
}

/** The rows at the top that are only headings. */
export function headRows(t: Table): number {
  let n = 0;
  while (n < t.rows.length && t.rows[n]?.every((c) => c.head)) n++;
  // A merged heading can't reach out of the <thead>.
  const reach = Math.max(0, ...t.rows.slice(0, n).flatMap((r, i) => r.map((c) => i + c.rowspan)));
  return n === t.rows.length || reach > n ? 0 : n;
}

export function toHtml(t: Table, style: HtmlStyle): string {
  const basic = style.look === "basic";
  const head = headRows(t);
  const one = (c: Cell, inHead: boolean) => {
    const css = [
      ...(basic ? ["border: 1px solid #ccc", "padding: 8px"] : []),
      ...(c.align ? [`text-align: ${c.align}`] : basic && c.head ? ["text-align: left"] : []),
    ].join("; ");
    const tag = c.head ? "th" : "td";
    const attrs = [
      c.head ? ` scope="${inHead ? "col" : "row"}"` : "",
      c.colspan > 1 ? ` colspan="${c.colspan}"` : "",
      c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : "",
      css ? ` style="${css}"` : "",
    ].join("");
    return `<${tag}${attrs}>${esc(c.text).replace(/\n/g, "<br>")}</${tag}>`;
  };
  const part = (rows: Cell[][], inHead: boolean) =>
    rows.map((r) => `    <tr>${r.map((c) => one(c, inHead)).join("")}</tr>`).join("\n");
  const cls =
    style.look === "class" && style.className.trim()
      ? ` class="${esc(style.className.trim())}"`
      : "";
  const css = basic ? ' style="border-collapse: collapse; width: 100%"' : "";
  const html = [
    `<table${cls}${css}>`,
    ...(t.caption ? [`  <caption>${esc(t.caption)}</caption>`] : []),
    ...(head ? ["  <thead>", part(t.rows.slice(0, head), true), "  </thead>"] : []),
    "  <tbody>",
    part(t.rows.slice(head), false),
    "  </tbody>",
    "</table>",
  ].join("\n");
  return style.responsive
    ? `<div style="overflow-x: auto">\n${html
        .split("\n")
        .map((l) => `  ${l}`)
        .join("\n")}\n</div>`
    : html;
}

/** The texts row by row, all rows as wide as the table; a merged cell's text comes once. */
export function matrixOf(t: Table): string[][] {
  const width = widthOf(t);
  return gridOf(t).map((r) =>
    Array.from({ length: width }, (_, c) => {
      const s = r[c];
      return s?.first ? (t.rows[s.row]?.[s.index]?.text ?? "") : "";
    }),
  );
}

const quoted = (s: string, sep: string) =>
  s.includes(sep) || /["\n\r]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;

export function toCsv(t: Table, sep: "," | ";" = ","): string {
  return matrixOf(t)
    .map((r) => r.map((c) => quoted(c, sep)).join(sep))
    .join("\r\n")
    .concat("\r\n");
}

/** What Excel and other spreadsheets take from the clipboard. */
export function toTsv(t: Table): string {
  return matrixOf(t)
    .map((r) => r.map((c) => quoted(c, "\t")).join("\t"))
    .join("\n");
}

export function toMarkdown(t: Table): string {
  const m = matrixOf(t).map((r) =>
    r.map((c) => c.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, "<br>")),
  );
  const width = widthOf(t);
  const hasHead = headRows(t) > 0 || t.rows[0]?.every((c) => c.head);
  const head = hasHead ? (m[0] as string[]) : Array.from({ length: width }, () => "");
  const grid = gridOf(t);
  const line = Array.from({ length: width }, (_, c) => {
    // The alignment most cells of the column have.
    const count = { left: 0, center: 0, right: 0, "": 0 };
    grid.forEach((r) => {
      const s = r[c];
      const it = s && t.rows[s.row]?.[s.index];
      if (it && !it.head) count[it.align]++;
    });
    if (count.right > count.center && count.right > count.left + count[""]) return "---:";
    if (count.center > count.right && count.center > count.left + count[""]) return ":---:";
    return "---";
  });
  return [head, line, ...m.slice(hasHead ? 1 : 0)]
    .map((r) => `| ${r.join(" | ")} |`)
    .join("\n")
    .concat("\n");
}

/** Objects named by the heading row, or plain rows when there is none. */
export function toJson(t: Table): string {
  const m = matrixOf(t);
  const n = headRows(t);
  if (!n) return `${JSON.stringify(m, null, 2)}\n`;
  const used = new Map<string, number>();
  // Headings in several rows: “Price / Summer”. The same name twice gets a number.
  const names = Array.from({ length: widthOf(t) }, (_, c) => {
    const parts = gridOf(t)
      .slice(0, n)
      .map((r) => {
        const s = r[c];
        return (s && t.rows[s.row]?.[s.index]?.text.replace(/\s+/g, " ")) || "";
      });
    const name = [...new Set(parts)].filter(Boolean).join(" / ") || `Column ${c + 1}`;
    const seen = (used.get(name) ?? 0) + 1;
    used.set(name, seen);
    return seen > 1 ? `${name} ${seen}` : name;
  });
  return `${JSON.stringify(
    m.slice(n).map((r) => Object.fromEntries(names.map((k, c) => [k, r[c]]))),
    null,
    2,
  )}\n`;
}
