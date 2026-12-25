import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import appSource from "../../../utility-apps/ai-html-table-from-image/App.tsx?raw";
import gridSource from "../../../utility-apps/ai-html-table-from-image/Grid.tsx?raw";
import pictureSource from "../../../utility-apps/ai-html-table-from-image/Picture.tsx?raw";
import tableSource from "../../../utility-apps/ai-html-table-from-image/table.ts?raw";
import {
  addColumn,
  addRow,
  fillShortRows,
  matrixOf,
  removeColumn,
  removeRow,
  shortRows,
  tablesIn,
  toCsv,
  toHtml,
  toJson,
  toMarkdown,
  toTsv,
  widthOf,
  type Table,
} from "../../../utility-apps/ai-html-table-from-image/table";
import { fakeHost, mountApp } from "@/test/mountApp";

const FILES = {
  "App.tsx": appSource,
  "Grid.tsx": gridSource,
  "Picture.tsx": pictureSource,
  "table.ts": tableSource,
};

const HTML = `Here it is:
\`\`\`html
<table><caption>Priser</caption>
<tr><th rowspan="2">Hytte</th><th colspan="2">Pris</th></tr><tr><th>Lav</th><th>Høj</th></tr>
<tr><td onclick="x()">10 m²</td><td style="text-align: right; color: red">350,00</td><td>495,00</td></tr>
<tr><td>A &amp; "B"<br>ny linje</td><td>1;2</td><td><table><tr><td>in</td><td>ner</td></tr></table></td></tr></table>
<table><tr><td>Pool</td><td>9-20</td></tr><tr><td>Kun en</td></tr></table>`;

const [first, second] = tablesIn(HTML) as [Table, Table];
const bare = { look: "bare", className: "", responsive: false } as const;

describe("Table from Image: the data", () => {
  it("reads every table, a nested one as text of its cell, and one that was cut off", () => {
    expect(tablesIn(HTML)).toHaveLength(2);
    expect(first.caption).toBe("Priser");
    expect(widthOf(first)).toBe(3);
    expect(shortRows(first)).toEqual([]);
    expect(matrixOf(first)).toEqual([
      ["Hytte", "Pris", ""],
      ["", "Lav", "Høj"],
      ["10 m²", "350,00", "495,00"],
      ['A & "B"\nny linje', "1;2", "in ner"],
    ]);
    expect(tablesIn("<table><tr><td>1</td><td>2</td></tr><tr><td>3")).toHaveLength(1);
    expect(tablesIn("No table here.")).toEqual([]);
  });

  it("points at rows that are too short and fills them", () => {
    expect(shortRows(second)).toEqual([{ row: 1, missing: 1 }]);
    const full = fillShortRows(second);
    expect(shortRows(full)).toEqual([]);
    expect(matrixOf(full)[1]).toEqual(["Kun en", ""]);
  });

  it("adds and removes rows and columns through merged cells", () => {
    // Every change leaves a table whose rows are all as wide as it is.
    for (let i = 0; i <= 4; i++) {
      const t = addRow(first, i);
      expect(t.rows).toHaveLength(5);
      expect(shortRows(t)).toEqual([]);
      expect(matrixOf(removeRow(t, i))).toEqual(matrixOf(first));
    }
    for (let i = 0; i <= 3; i++) {
      const t = addColumn(first, i);
      expect(widthOf(t)).toBe(4);
      expect(shortRows(t)).toEqual([]);
      expect(matrixOf(removeColumn(t, i))).toEqual(matrixOf(first));
    }
    // The heading over two rows stays when its first row goes.
    expect(matrixOf(removeRow(first, 0))[0]).toEqual(["Hytte", "Lav", "Høj"]);
    expect(matrixOf(removeColumn(first, 1))[0]).toEqual(["Hytte", "Pris"]);
    expect(removeRow({ caption: "", rows: [[]] }, 0).rows).toHaveLength(1);
  });

  it("writes clean HTML in the chosen style", () => {
    const html = toHtml(first, bare);
    expect(html).toContain('<th scope="col" rowspan="2">Hytte</th>');
    expect(html).toContain('<td style="text-align: right">350,00</td>');
    expect(html).toContain("A &amp; &quot;B&quot;<br>ny linje");
    expect(html).not.toMatch(/onclick|color/);
    expect(matrixOf(tablesIn(html)[0] as Table)).toEqual(matrixOf(first));
    expect(toHtml(first, { ...bare, look: "basic" })).toContain("border-collapse: collapse");
    expect(toHtml(first, { look: "class", className: "uk-table", responsive: true })).toMatch(
      /^<div style="overflow-x: auto">\n {2}<table class="uk-table">/,
    );
  });

  it("writes CSV, Excel's clipboard text, Markdown and JSON", () => {
    expect(toCsv(first, ";").split("\r\n")[2]).toBe("10 m²;350,00;495,00");
    expect(toCsv(first)).toContain('10 m²,"350,00","495,00"');
    expect(toCsv(first, ";")).toContain('"A & ""B""\nny linje";"1;2";in ner');
    expect(toTsv(first).split("\n")[2]).toBe("10 m²\t350,00\t495,00");
    expect(toMarkdown(second)).toBe("|  |  |\n| --- | --- |\n| Pool | 9-20 |\n| Kun en |  |\n");
    expect(JSON.parse(toJson(first))[0]).toEqual({
      Hytte: "10 m²",
      "Pris / Lav": "350,00",
      "Pris / Høj": "495,00",
    });
    expect(JSON.parse(toJson(second))[0]).toEqual(["Pool", "9-20"]);
  });
});

describe("Table from Image: the app", () => {
  beforeAll(() => {
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    // jsdom loads no pictures: thumbnails fail at once instead of never.
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      configurable: true,
      set(this: HTMLImageElement, v: string) {
        this.setAttribute("src", v);
        queueMicrotask(() => this.onerror?.(new Event("error") as never));
      },
      get(this: HTMLImageElement) {
        return this.getAttribute("src") ?? "";
      },
    });
  });
  const picture = (name = "shot.png") => new File(["png"], name, { type: "image/png" });
  const paste = (files: File[], text = "") =>
    fireEvent.paste(window, { clipboardData: { files, getData: () => text } });

  it("takes a pasted screenshot, keeps both tables, and copies a corrected cell for Excel", async () => {
    const host = fakeHost({
      "text.generate": () => ({ text: HTML, model: "m", truncated: false }),
    });
    mountApp(FILES);
    await screen.findByText(/Paste a screenshot/);
    paste([new File(["x"], "a.exe", { type: "application/x-msdownload" })]);
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't a file this app can use");
    paste([picture()]);
    expect(await screen.findByText("shot.png")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Read the table" }));

    fireEvent.click(await screen.findByText("350,00"));
    const field = screen.getByRole("textbox", { name: "Row 3, column 2" });
    fireEvent.change(field, { target: { value: "360,00" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Copy for Excel" }));
    await waitFor(() => expect(host.of("app.copy")[0]?.text).toContain("10 m²\t360,00\t495,00"));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByText("350,00")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Table 2" }));
    expect(screen.getByText("Row 2 has too few columns")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add empty cells" }));
    expect(screen.queryByText("Row 2 has too few columns")).not.toBeInTheDocument();
  });

  it("reads several files, corrects a table with AI, and keeps it when the answer is cut off", async () => {
    let answer = { text: HTML, truncated: false };
    const host = fakeHost({ "text.generate": () => ({ model: "m", ...answer }) });
    mountApp(FILES);
    await screen.findByText(/Paste a screenshot/);
    paste([picture("a.png"), new File(["%PDF"], "b.pdf", { type: "application/pdf" })]);
    fireEvent.click(await screen.findByRole("button", { name: "Read 2 files" }));
    expect(await screen.findByRole("radio", { name: "Table 4" })).toBeInTheDocument();
    expect(host.of("text.generate")[0]?.images).toHaveLength(1);
    expect(host.of("text.generate")[1]?.documents).toHaveLength(1);
    await waitFor(() => expect(screen.getByRole("button", { name: "Read 2 files" })).toBeEnabled());

    const wish = screen.getByLabelText("What to correct");
    answer = { text: "<table><tr><td>half", truncated: true };
    fireEvent.change(wish, { target: { value: "prices with decimals" } });
    fireEvent.click(screen.getByRole("button", { name: "Fix with AI" }));
    expect(await screen.findByText(/nothing was changed/)).toBeInTheDocument();
    expect(screen.getByText("350,00")).toBeInTheDocument();

    answer = { text: "<table><tr><td>rettet</td></tr></table>", truncated: false };
    fireEvent.click(screen.getByRole("button", { name: "Fix with AI" }));
    expect(await screen.findByText("rettet")).toBeInTheDocument();
    const asked = host.of("text.generate").at(-1);
    expect(asked?.prompt).toContain("prices with decimals");
    expect(asked?.prompt).toContain("350,00");
    expect(screen.getByRole("radio", { name: "Table 4" })).toBeInTheDocument();
  });

  it("leaves text pasted into a field alone, also when a picture of it comes along", async () => {
    fakeHost();
    mountApp(FILES);
    await screen.findByText(/Paste a screenshot/);
    const input = document.createElement("textarea");
    document.body.append(input);
    fireEvent.paste(input, { clipboardData: { files: [picture()], getData: () => "a\tb" } });
    expect(screen.queryByText("shot.png")).not.toBeInTheDocument();
    input.remove();
  });
});
