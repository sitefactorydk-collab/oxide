import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import appSource from "../../../utility-apps/ai-meta-tag-generator/App.tsx?raw";
import pageSource from "../../../utility-apps/ai-meta-tag-generator/page.ts?raw";
import previewSource from "../../../utility-apps/ai-meta-tag-generator/Preview.tsx?raw";
import tagsSource from "../../../utility-apps/ai-meta-tag-generator/tags.ts?raw";
import { MAX_TEXT, pageForModel, readPage } from "../../../utility-apps/ai-meta-tag-generator/page";
import {
  cutTo,
  farOff,
  fitOf,
  hasKeyword,
  ROOM,
  tagsHtml,
} from "../../../utility-apps/ai-meta-tag-generator/tags";
import { fakeHost, mountApp, type Answer } from "@/test/mountApp";

const FILES = {
  "App.tsx": appSource,
  "page.ts": pageSource,
  "Preview.tsx": previewSource,
  "tags.ts": tagsSource,
};

const HTML = `<!doctype html><html lang="da"><head>
<title> Fjord  Camping </title>
<meta name="Description" content="Camping ved fjorden.">
<meta property="og:image" content="https://ex.dk/a.jpg?x=1&amp;y=2">
<meta property="og:site_name" content="Fjord Camping">
<link rel="canonical" href="https://ex.dk/hytter">
<script>var secret = "do not send";</script></head>
<body><nav>Menu Menu</nav><main><h1>Hytter ved vandet</h1>
<p>${"Lej en hytte tæt på fjorden. ".repeat(12)}</p><h2>Priser</h2></main>
<footer>Copyright</footer></body></html>`;

// Lengths that fit.
const TITLE = "Hytter ved vandet på Fjord Camping i Hjarbæk";
const TEXT =
  "Lej en hytte tæt på fjorden og vågn op til udsigt over vandet. Plads til hele familien i alle vores hytter.";
const good = (n: number) => ({ title: `${TITLE} ${n}`, description: TEXT, reasoning: `why ${n}` });

const json = (value: unknown): Answer => {
  return (_p, { event }) => {
    event({ type: "delta", text: JSON.stringify(value) });
    return { text: "", json: value, model: "m" };
  };
};

// jsdom has no canvas: widths are estimated from the characters.
HTMLCanvasElement.prototype.getContext = () => null;

describe("Meta Tags: reading a page", () => {
  it("finds the tags, headings and main text, without scripts and menus", () => {
    const p = readPage(HTML, "https://ex.dk/hytter?ref=1");
    expect(p).toMatchObject({
      title: "Fjord Camping",
      description: "Camping ved fjorden.",
      lang: "da",
      canonical: "https://ex.dk/hytter",
      needsJavaScript: false,
      headings: [
        { level: 1, text: "Hytter ved vandet" },
        { level: 2, text: "Priser" },
      ],
    });
    expect(p.social["og:image"]).toBe("https://ex.dk/a.jpg?x=1&y=2");
    const sent = pageForModel(p);
    expect(sent).toContain("Title now: Fjord Camping");
    expect(sent).toContain("Lej en hytte");
    expect(sent).not.toMatch(/do not send|Menu|Copyright/);
  });

  it("says when only the beginning of a long text is read, and when there is hardly any", () => {
    const long = readPage(`<body><p>${"ord ".repeat(10_000)}</p></body>`);
    expect(long.text).toHaveLength(MAX_TEXT);
    expect(long.textLength).toBeGreaterThan(MAX_TEXT);
    expect(pageForModel(long)).toContain("Text (its beginning)");
    const shell = readPage(`<body><div id="root"></div><script src="a.js"></script></body>`);
    expect(shell.needsJavaScript).toBe(true);
  });
});

describe("Meta Tags: lengths and tags", () => {
  it("judges lengths by width and cuts at a word", () => {
    expect(fitOf("title", TITLE).state).toBe("good");
    expect(fitOf("title", "Hytter").state).toBe("short");
    expect(fitOf("title", TITLE.repeat(3)).state).toBe("long");
    expect(fitOf("title", " ").state).toBe("empty");
    expect(farOff("title", TITLE)).toBeNull();
    expect(farOff("title", TITLE.repeat(3))).toContain("too long");
    expect(farOff("description", "Kort.")).toContain("too short");
    const cut = cutTo(`${TITLE} ${TITLE}`, ROOM.title.font, ROOM.title.px);
    expect(cut.endsWith(" …")).toBe(true);
    expect(`${TITLE} ${TITLE}`).toContain(`${cut.slice(0, -2)} `);
  });

  it("writes escaped tags, with Open Graph and X when asked", () => {
    const page = readPage(HTML, "https://ex.dk/x");
    const s = { title: `Hytter & "telte" <nu>`, description: "Kom." };
    const plain = tagsHtml(s, page, { openGraph: false, twitter: false });
    expect(plain).toBe(
      `<title>Hytter &amp; &quot;telte&quot; &lt;nu&gt;</title>\n<meta name="description" content="Kom.">\n`,
    );
    const all = tagsHtml(s, page, { openGraph: true, twitter: true });
    expect(all).toContain(`<meta property="og:url" content="https://ex.dk/hytter">`);
    expect(all).toContain(`<meta property="og:image" content="https://ex.dk/a.jpg?x=1&amp;y=2">`);
    expect(all).toContain(`<meta name="twitter:card" content="summary_large_image">`);
    expect(hasKeyword("Hytter ved vandet", "vandet hytter")).toBe(true);
    expect(hasKeyword("Hytter ved vandet", "telt")).toBe(false);
  });
});

describe("Meta Tags: the app", () => {
  const start = async (url = "ex.dk/hytter") => {
    const input = await screen.findByPlaceholderText("https://example.com/page");
    fireEvent.change(input, { target: { value: url } });
    fireEvent.click(screen.getByRole("button", { name: /^Generate/ }));
  };
  const fetched = () => ({ url: "https://ex.dk/hytter", content: HTML, contentType: "text/html" });

  it("shows suggestions as Google would, lets them be edited and copies the tags", async () => {
    const host = fakeHost({
      "web.fetch": fetched,
      "text.generate": json({ suggestions: [good(1), good(2), good(3)] }),
    });
    mountApp(FILES);
    fireEvent.change(await screen.findByLabelText("Keyword"), { target: { value: "hytte" } });
    await start();
    expect(await screen.findByText("Suggestion 3")).toBeInTheDocument();
    expect(host.of("web.fetch")[0]).toMatchObject({ url: "https://ex.dk/hytter", format: "html" });
    const asked = host.of("text.generate");
    expect(asked).toHaveLength(1);
    expect(asked[0]?.prompt).toContain("Write in the page's own language (da)");
    expect(asked[0]?.prompt).toContain("“hytte”");
    expect(asked[0]?.prompt).not.toContain("do not send");
    expect(screen.getAllByRole("group", { name: "Google preview, desktop" })).toHaveLength(3);
    expect(screen.getAllByText("Keyword in title")).toHaveLength(3);

    // The chosen one, edited, is what is copied.
    fireEvent.click(screen.getByRole("radio", { name: "Suggestion 2" }));
    const second = screen.getByRole("radio", { name: "Suggestion 2" }).closest("section");
    fireEvent.change(within(second as HTMLElement).getByLabelText("Title"), {
      target: { value: "Min egen titel" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy HTML" }));
    await waitFor(() => expect(host.of("app.copy")).toHaveLength(1));
    expect(host.of("app.copy")[0]?.text).toContain("<title>Min egen titel</title>");

    // The page's own tags.
    fireEvent.click(screen.getByRole("radio", { name: "Page now" }));
    expect(screen.getByText("Tags on the page")).toBeInTheDocument();
    expect(screen.getAllByText("Camping ved fjorden.").length).toBeGreaterThan(0);

    // The edit is in the saved result.
    await waitFor(() => {
      const [key] = [...host.store.keys()].filter((k) => /^results:(?!off)/.test(k));
      expect(JSON.stringify(host.store.get(key ?? ""))).toContain("Min egen titel");
    });
  });

  it("has suggestions far off the length written again, once", async () => {
    const bad = { title: "Kort", description: TEXT, reasoning: "r" };
    let n = 0;
    const host = fakeHost({
      "web.fetch": fetched,
      "text.generate": (p, o) =>
        json({ suggestions: n++ === 0 ? [good(1), bad, good(3)] : [good(2)] })(p, o),
    });
    mountApp(FILES);
    await start();
    expect(await screen.findByDisplayValue(`${TITLE} 2`)).toBeInTheDocument();
    const asked = host.of("text.generate");
    expect(asked).toHaveLength(2);
    expect(asked[1]?.prompt).toContain("too short (4 characters)");
    expect(asked[1]?.prompt).toContain("These 1 suggestions");
  });

  it("adds one more like a suggestion", async () => {
    let n = 0;
    const host = fakeHost({
      "web.fetch": fetched,
      "text.generate": (p, o) => json({ suggestions: n++ === 0 ? [good(1)] : [good(9)] })(p, o),
    });
    const shown: Array<string | null> = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      shown.push(this.getAttribute("data-suggestion"));
    };
    mountApp(FILES);
    await start();
    fireEvent.click(await screen.findByRole("button", { name: "More like this" }));
    expect(await screen.findByDisplayValue(`${TITLE} 9`)).toBeInTheDocument();
    // It is at the end of the list: brought into view.
    await waitFor(() => expect(shown).toEqual(["1"]));
    expect(screen.getByDisplayValue(`${TITLE} 1`)).toBeInTheDocument();
    expect(host.of("text.generate")[1]?.prompt).toContain("The user likes this one");
  });

  it("says what is wrong with an address, and when a page needs JavaScript", async () => {
    const host = fakeHost({
      "web.fetch": () => ({
        url: "https://ex.dk/",
        content: "<title>App</title><body><div></div><script></script></body>",
        contentType: "text/html",
      }),
      "text.generate": json({ suggestions: [good(1)] }),
    });
    mountApp(FILES);
    await start("ikke en adresse");
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't a web address");
    expect(host.of("web.fetch")).toHaveLength(0);
    await start();
    expect(await screen.findByText("Hardly any text was found on this page")).toBeInTheDocument();
  });
});
