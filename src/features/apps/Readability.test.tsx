import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import appSource from "../../../utility-apps/readability-tone-analyzer/App.tsx?raw";
import markedSource from "../../../utility-apps/readability-tone-analyzer/Marked.tsx?raw";
import piecesSource from "../../../utility-apps/readability-tone-analyzer/pieces.ts?raw";
import reportSource from "../../../utility-apps/readability-tone-analyzer/report.ts?raw";
import sourceSource from "../../../utility-apps/readability-tone-analyzer/source.ts?raw";
import textSource from "../../../utility-apps/readability-tone-analyzer/text.ts?raw";
import { piecesOf } from "../../../utility-apps/readability-tone-analyzer/pieces";
import {
  fileToText,
  htmlToText,
  markdownToText,
} from "../../../utility-apps/readability-tone-analyzer/source";
import {
  findQuote,
  languageOf,
  numbersOf,
  partsOf,
  sentencesOf,
  syllables,
} from "../../../utility-apps/readability-tone-analyzer/text";
import { fakeHost, mountApp, type Answer } from "@/test/mountApp";

const FILES = {
  "App.tsx": appSource,
  "Marked.tsx": markedSource,
  "pieces.ts": piecesSource,
  "report.ts": reportSource,
  "source.ts": sourceSource,
  "text.ts": textSource,
};

const TEXT =
  "Poolen er opvarmet. Børnene kan låne en kano gratis, og der er en stor legeplads.\n\nReservation foretages via vores bookingsystem.";

const sentences = (t: string) => sentencesOf(t).map((s) => t.slice(s.start, s.end));

describe("Readability: the numbers", () => {
  it("counts LIX as words per sentence plus the share of long words", () => {
    // 12 words, 2 sentences, 3 words over six letters: 6 + 25 = 31.
    const n = numbersOf(
      "Katten sover trygt under bordet. Naboernes forsigtige hund ligger roligt udenfor huset.",
    );
    expect(n).toMatchObject({ words: 12, sentences: 2, longWords: 3, lix: 31, flesch: null });
    expect(numbersOf(TEXT)).toEqual(numbersOf(TEXT));
    expect(numbersOf("")).toMatchObject({ words: 0, lix: 0 });
  });

  it("gives English a Flesch score too", () => {
    const n = numbersOf("The cat sat on the mat. It was a warm day and the sun was out.");
    // 16 words, 2 sentences, 16 syllables.
    expect(n.flesch).toBe(Math.round(206.835 - 1.015 * 8 - 84.6));
    expect(["the", "table", "reading", "family", "make"].map(syllables)).toEqual([1, 2, 2, 3, 1]);
  });

  it("isn't fooled by abbreviations, dates, decimals and initials", () => {
    expect(
      sentences(
        "Vi har bl.a. hytter, telte osv. til 3.500 kr. om ugen. Åbent fra 24. december. Ring til J. Hansen! “Kom nu?” spurgte han. Slut",
      ),
    ).toEqual([
      "Vi har bl.a. hytter, telte osv. til 3.500 kr. om ugen.",
      "Åbent fra 24. december.",
      "Ring til J. Hansen!",
      "“Kom nu?”",
      "spurgte han.",
      "Slut",
    ]);
    expect(sentences("Overskrift\n\nFørste punkt\nAndet punkt.")).toHaveLength(3);
  });

  it("tells the languages apart", () => {
    expect(languageOf(TEXT)).toBe("da");
    expect(
      languageOf(
        "Das Haus ist sehr schön und die Kinder können im Garten spielen, wenn es warm ist.",
      ),
    ).toBe("de");
    expect(languageOf("The house is very nice and the children can play in the garden.")).toBe(
      "en",
    );
    expect(
      languageOf("Huset är mycket fint och barnen kan leka i trädgården när det är varmt ute."),
    ).toBe("sv");
    expect(languageOf("Hej")).toBe("");
  });

  it("splits a long text without losing any of it", () => {
    const long = Array.from({ length: 80 }, (_, i) => `Afsnit ${i}. ${"ord ".repeat(60)}`).join(
      "\n\n",
    );
    const parts = partsOf(long, 2000);
    expect(parts.join("")).toBe(long);
    expect(parts.every((p) => p.length <= 2000)).toBe(true);
    expect(parts[1]).toMatch(/^\s*Afsnit/);
    expect(partsOf("x".repeat(5000), 2000).join("")).toBe("x".repeat(5000));
  });

  it("finds a passage the model wrote with other quotes and spaces", () => {
    const t = "Han sagde: “Kom nu –  det er sent”, og gik.";
    const at = findQuote(t, '"Kom nu - det er sent"');
    expect(at && t.slice(at.start, at.end)).toBe("Kom nu –  det er sent");
    expect(findQuote(t, "noget andet")).toBeNull();
    const pieces = piecesOf(TEXT, [{ quote: "en kano gratis", problem: "p", rewrite: "r" }]);
    expect(pieces.map((p) => p.text).join("")).toBe(TEXT);
    expect(pieces.find((p) => p.suggestion === 0)?.text).toBe("en kano gratis");
  });
});

describe("Readability: getting the text", () => {
  it("takes a page's text without menus, link lists and footers", () => {
    const { title, text } = htmlToText(`<title>Hytter</title><body><nav>Menu</nav>
      <header><h1>Vores hytter</h1></header><ul><li><a href="/a">Priser</a></li><li><a href="/b">Kontakt</a></li></ul>
      <div>Løs tekst<p>Første <b>afsnit</b>.</p></div><ul><li>Med udsigt</li></ul>
      <script>x()</script><footer>CVR 123</footer></body>`);
    expect(title).toBe("Hytter");
    expect(text).toBe("Vores hytter\n\nLøs tekst\n\nFørste afsnit.\n\nMed udsigt");
  });

  it("reads Markdown and Word files", async () => {
    expect(markdownToText("# Titel\n\n- **Fed** og [link](https://a.b)\n")).toBe(
      "Titel\n\nFed og link",
    );
    const zip = new JSZip();
    zip.file(
      "word/document.xml",
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hej </w:t></w:r><w:r><w:t>verden.</w:t></w:r></w:p><w:p/><w:p><w:r><w:t>Farvel.</w:t></w:r></w:p></w:body></w:document>`,
    );
    const file = new File([await zip.generateAsync({ type: "arraybuffer" })], "a.docx");
    expect(await fileToText(file)).toBe("Hej verden.\n\nFarvel.");
  });
});

describe("Readability: the app", () => {
  const opinion = (suggestions: unknown[] = []) => ({
    tone: "Venlig",
    audience: "Familier",
    fit: "Passer godt.",
    strengths: ["Kort"],
    suggestions,
  });
  const json =
    (value: unknown): Answer =>
    () => ({ text: "", json: value, model: "m" });
  const start = async (text = TEXT) => {
    fireEvent.click(await screen.findByRole("radio", { name: "Text" }));
    fireEvent.change(screen.getByPlaceholderText(/Paste or write/), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: /^Analyze/ }));
  };
  const heavy = {
    quote: "Reservation foretages via vores bookingsystem.",
    problem: "Tung sætning",
    rewrite: "Book online.",
  };

  it("measures the text, applies a suggestion and takes it back", async () => {
    const host = fakeHost({
      "text.generate": json(
        opinion([heavy, { quote: "står her ikke", problem: "x", rewrite: "y" }]),
      ),
    });
    mountApp(FILES);
    await start();
    const lix = numbersOf(TEXT).lix;
    expect(await screen.findByText(`LIX ${lix}`)).toBeInTheDocument();
    expect(await screen.findByText("Venlig")).toBeInTheDocument();
    const asked = host.of("text.generate")[0];
    expect(asked?.prompt).toContain("write everything in Danish");
    expect(asked?.system).toContain("Don't give scores");

    // The passage that isn't in the text is left out.
    fireEvent.click(screen.getByRole("radio", { name: "Suggestions (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    const after = TEXT.replace(heavy.quote, heavy.rewrite);
    fireEvent.click(screen.getByRole("button", { name: /Copy text|Copied/ }));
    await waitFor(() => expect(host.of("app.copy")[0]?.text).toBe(after));
    expect(screen.getByText(new RegExp(`\\(was ${lix}\\)`))).toBeInTheDocument();
    await waitFor(() => expect(JSON.stringify([...host.store])).toContain('"applied":true'));

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("button", { name: "Apply" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /Copy text|Copied/ }));
    await waitFor(() => expect(host.of("app.copy")[1]?.text).toBe(TEXT));
  });

  it("judges a long text in parts, all of it", async () => {
    const host = fakeHost({ "text.generate": json(opinion()) });
    mountApp(FILES);
    const long = Array.from({ length: 60 }, (_, i) => `Afsnit ${i} ${"og ord ".repeat(50)}.`).join(
      "\n\n",
    );
    await start(long);
    await screen.findByRole("button", { name: "Analyze again" });
    const parts = partsOf(long).length;
    await waitFor(() => expect(host.of("text.generate")).toHaveLength(parts + 1));
    const sent = host
      .of("text.generate")
      .map((p) => String(p.prompt))
      .join("");
    expect(sent).toContain("Afsnit 0 ");
    expect(sent).toContain("Afsnit 59 ");
  });

  it("rewrites the text and says when that was cut off", async () => {
    fakeHost({
      "text.generate": (p, o) =>
        String(p.system).includes("Rewrite the text")
          ? { text: "Nem tekst.", model: "m", truncated: true }
          : json(opinion())(p, o),
    });
    mountApp(FILES);
    await start();
    fireEvent.click(await screen.findByRole("radio", { name: "Rewrite" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Rewrite" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Rewrite" }));
    expect(await screen.findByText("Nem tekst.")).toBeInTheDocument();
    expect(await screen.findByText("The answer isn't complete")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Result" })).getByText("Before"),
    ).toBeInTheDocument();
  });
});
