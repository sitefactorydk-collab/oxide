import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import appSource from "../../../utility-apps/multi-purpose-ai-translator/App.tsx?raw";
import dialogsSource from "../../../utility-apps/multi-purpose-ai-translator/Dialogs.tsx?raw";
import docSource from "../../../utility-apps/multi-purpose-ai-translator/doc.ts?raw";
import engineSource from "../../../utility-apps/multi-purpose-ai-translator/engine.ts?raw";
import languagesSource from "../../../utility-apps/multi-purpose-ai-translator/languages.ts?raw";
import passagesSource from "../../../utility-apps/multi-purpose-ai-translator/Passages.tsx?raw";
import rtfSource from "../../../utility-apps/multi-purpose-ai-translator/rtf.ts?raw";
import scriptsSource from "../../../utility-apps/_shared/scripts.ts?raw";
import stylesSource from "../../../utility-apps/multi-purpose-ai-translator/styles.ts?raw";
import {
  build,
  check,
  kindOfText,
  readableText,
  split,
  type Doc,
  withNotes,
  type Kind,
  type SplitOptions,
} from "../../../utility-apps/multi-purpose-ai-translator/doc";
import {
  glossaryFor,
  translate,
  type Ask,
  type Rules,
} from "../../../utility-apps/multi-purpose-ai-translator/engine";
import { foreignCharacters } from "../../../utility-apps/_shared/scripts";
import { readStyles } from "../../../utility-apps/multi-purpose-ai-translator/styles";
import { fakeHost, mountApp, type Answer } from "@/test/mountApp";

const FILES = {
  "App.tsx": appSource,
  "Dialogs.tsx": dialogsSource,
  "Passages.tsx": passagesSource,
  "doc.ts": docSource,
  "engine.ts": engineSource,
  "languages.ts": languagesSource,
  "rtf.ts": rtfSource,
  "scripts.ts": scriptsSource,
  "styles.ts": stylesSource,
};

/** Every passage in capitals, its tag marks and placeholders untouched. */
const loud = (s: string) =>
  s.replace(
    /(<\/?\d+\/?>|%\d*\$?[sd]|\{\w+\}|&\w+;)|([^<%{&]+|.)/g,
    (_, k?: string, t?: string) => k ?? (t ?? "").toUpperCase(),
  );
const filled = (kind: Kind, text: string, o: SplitOptions = {}, by = loud): Doc => {
  const d = split("x", kind, text, o);
  return { ...d, units: d.units.map((u) => ({ ...u, target: by(u.source) })) };
};
const sources = (kind: Kind, text: string, o?: SplitOptions) =>
  split("x", kind, text, o).units.map((u) => u.source);

const HTML = `<!DOCTYPE html>
<html lang="en">
<head><title>Our shop</title><meta name="description" content="Buy things"><meta name="viewport" content="width=device-width">
<style>.a > b { color: red }</style><script>if (a < b) alert("Hello there")</script></head>
<body class="home">
  <!-- a comment -->
  <h1>Welcome &amp; hello</h1>
  <p>Read <a href="/x?a=1&b=2">our <b>new</b> guide</a> now.<br>Bye</p>
  <img src="a.png" alt='A cat'><input type="submit" value="Send"><input type="text" value="keep">
  <pre>do not touch</pre>
</body>
</html>
`;

const INI = `; Comment = "x"
[section]
COM_A_TITLE="Hello %s"
COM_A_HTML="Say \\"yes\\" to <a href='x'>it</a>"
COM_A_EMPTY=""
COM_A_NUM="12"\r
`;

const PO = `msgid ""
msgstr ""
"Language: en\\n"
"Content-Type: text/plain; charset=UTF-8\\n"

#: a.php:1
msgctxt "menu"
msgid "Open"
msgstr ""

msgid "Done already"
msgstr "Allerede"

msgid ""
"Line one\\n"
"line \\"two\\""
msgstr ""

msgid "%d file"
msgid_plural "%d files"
msgstr[0] ""
msgstr[1] ""
msgstr[2] ""
`;

const JSON_TEXT = `{
  "title": "Hello \\"you\\"",
  "id": 12, "url": "https://a.b/c",
  "list": ["One thing", "x.png"]
}`;

const XML = `<?xml version="1.0"?>
<resources><string name="hi">Hello &amp; bye</string><d><![CDATA[Some <b>text</b>]]></d><n>5</n></resources>`;

const CSV = 'sku;name;note\nA1;Red shirt;"Wash; ""cold"""\nA2;Hat;\n';

const MD = `---
title: x
---
# Title here

A paragraph with \`code\` and [a link](https://a.b).

\`\`\`js
const hello = "world";
\`\`\`

- one thing
- two things
`;

describe("Translator: files in passages", () => {
  it.each<[Kind, string]>([
    ["html", HTML],
    ["ini", INI],
    ["po", PO],
    ["json", JSON_TEXT],
    ["xml", XML],
    ["csv", CSV],
    ["markdown", MD],
    ["text", "One.\r\n\r\nTwo\n  three.\n\n\n"],
  ])("%s: without a translation the file is the same, character for character", (kind, text) => {
    expect(build(split("x", kind, text))).toBe(text);
    expect(split("x", kind, text).units.length).toBeGreaterThan(0);
    // A table can't be told from a text; it is chosen under Options.
    expect(kindOfText(text)).toBe(kind === "csv" ? "text" : kind);
  });

  it("HTML: only words change; code, addresses and links stay", () => {
    const out = build(filled("html", HTML, { code: "da" }));
    expect(out).toContain('<html lang="da">');
    expect(out).toContain("<title>OUR SHOP</title>");
    expect(out).toContain('content="BUY THINGS"');
    expect(out).toContain('content="width=device-width"');
    expect(out).toContain('alert("Hello there")');
    expect(out).toContain("<h1>WELCOME &amp; HELLO</h1>");
    expect(out).toContain('<p>READ <a href="/x?a=1&b=2">OUR <b>NEW</b> GUIDE</a> NOW.<br>BYE</p>');
    expect(out).toContain("alt='A CAT'");
    expect(out).toContain('value="SEND"');
    expect(out).toContain('value="keep"');
    expect(out).toContain("<pre>do not touch</pre>");
    expect(out).toContain("<!-- a comment -->");
  });

  it("HTML: a lost mark is noticed and never leaves half a tag", () => {
    const text = '<p>Read <a href="/x">this</a> now</p>';
    const [u] = split("x", "html", text).units;
    // Tags around everything aren't the model's business.
    expect(sources("html", "<p><b><a href='x'>All <i>of</i> it</a></b></p>")).toEqual([
      "All <1>of</1> it",
    ]);
    expect(u?.source).toBe("Read <1>this</1> now");
    expect(check(u!, "Læs <1>dette nu")).toMatch(/lost/);
    expect(check(u!, "Læs <1>dette</1> nu")).toBeUndefined();
    expect(build(filled("html", text, {}, () => "Læs <1>dette < nu"))).toBe(
      "<p>Læs dette &lt; nu</p>",
    );
  });

  it("language files: escapes, plurals, and what is translated already", () => {
    const ini = build(filled("ini", INI));
    expect(ini).toContain('COM_A_TITLE="HELLO %s"');
    expect(ini).toContain('SAY \\"YES\\" TO');
    expect(ini).toContain('COM_A_NUM="12"\r\n');
    const po = build(filled("po", PO, { code: "da" }));
    expect(po).toContain('"Language: da\\n"');
    expect(po).toContain('msgid "Open"\nmsgstr "OPEN"');
    expect(po).toContain('msgstr "Allerede"');
    expect(po).toContain('msgstr ""\n"LINE ONE\\n"\n"LINE \\"TWO\\""');
    expect(po).toContain('msgstr[0] "%d FILE"\nmsgstr[1] "%d FILES"\nmsgstr[2] "%d FILES"');
    expect(sources("po", PO)).not.toContain("Done already");
    expect(sources("po", PO, { onlyMissing: false })).toContain("Done already");
  });

  it("JSON, XML and CSV stay valid", () => {
    expect(JSON.parse(build(filled("json", JSON_TEXT)))).toEqual({
      title: 'HELLO "YOU"',
      id: 12,
      url: "https://a.b/c",
      list: ["ONE THING", "x.png"],
    });
    const xml = build(filled("xml", XML));
    expect(xml).toContain('<string name="hi">HELLO &amp; BYE</string>');
    expect(xml).toContain("<![CDATA[SOME <B>TEXT</B>]]>");
    expect(build(filled("csv", CSV, {}, (s) => (s === "Hat" ? "Hat; blå" : s)))).toContain(
      'A2;"Hat; blå";',
    );
  });

  it("Markdown: code blocks and front matter aren't translated", () => {
    const all = sources("markdown", MD).join("\n");
    expect(all).toContain("Title here");
    expect(all).not.toMatch(/const hello|title: x/);
  });
});

const rules = (r: Partial<Rules> = {}): Rules => ({
  target: "Danish",
  style: "Plain.",
  extra: "",
  glossary: [],
  ...r,
});
const passagesIn = (prompt: string) =>
  [...prompt.matchAll(/@@(\d+)@@\n([\s\S]*?)(?=\n\n@@\d+@@|$)/g)].map((m) => ({
    n: Number(m[1]),
    text: m[2] as string,
  }));

describe("Translator: characters that don't belong", () => {
  it("are found when neither the source nor the language has them", () => {
    const text = "Faciliteter包括 servicebygninger";
    expect(foreignCharacters(text, "Danish", ["Facilities include"])).toMatch(/Chinese.*包括/);
    for (const into of ["Chinese (Simplified)", "zh-Hans", "Japanese", "kinesisk", "日本語"]) {
      expect(foreignCharacters(text, into, ["Facilities"]), into).toBeNull();
    }
    // A name the source has may stay.
    expect(foreignCharacters("Baren 包括 er åben", "Danish", ["The bar 包括 is open"])).toBeNull();
    expect(foreignCharacters("Hej と dig", "Chinese", ["Hello"])).toMatch(/Japanese/);
    expect(foreignCharacters("Hej 그리고 dig", "Dansk", ["Hello"])).toMatch(/Korean/);
    expect(foreignCharacters("Bad，toilet", "Danish", ["Bath, toilet"])).toMatch(/punctuation/);
    expect(foreignCharacters("Blåbærgrød – “æøå” Ελλάδα Привет", "Danish", [""])).toBeNull();
  });
});

describe("Translator: side by side", () => {
  it("keeps the words beside a line break apart, and names attributes in plain words", () => {
    const [u] = split("x", "html", "<p>Welcome to the fjord<br>Open all <b>year</b></p>").units;
    expect(readableText(u!.source, u!.tags)).toBe("Welcome to the fjord Open all year");
    const cut = split("x", "html", "<p>Camping<wbr>plads er her</p>").units[0]!;
    expect(readableText(cut.source, cut.tags)).toBe("Campingplads er her");
    const hints = split(
      "x",
      "html",
      `<meta name="description" content="Buy things"><meta property="og:title" content="Our shop"><img alt="A cat">`,
    ).units.map((x) => x.hint);
    expect(hints).toEqual([
      "Description",
      "Title when the page is shared",
      "Description of a picture",
    ]);
  });
});

describe("Translator: notes in the copied text", () => {
  it("come after a text, and as comments in code", () => {
    const notes = "## Noter\n\n- **Ét** -- to -->";
    expect(withNotes("Hej\n", "text", notes)).toBe("Hej\n\n---\n\nNoter\n\n- Ét -- to -->\n");
    expect(withNotes("Hej", "markdown", notes)).toContain("\n---\n\n## Noter");
    const html = withNotes("<p>Hej</p>", "html", notes);
    expect(html.match(/-->/g)).toHaveLength(1);
    expect(html).toMatch(/^<p>Hej<\/p>\n\n<!--\nNoter[\s\S]*\n-->\n$/);
    expect(withNotes('A="b"', "ini", notes)).toContain("\n; Noter\n;\n; - Ét");
    expect(withNotes("{}", "json", notes)).toBe("{}");
    expect(withNotes("Hej", "text", "")).toBe("Hej");
  });
});

describe("Translator: the engine", () => {
  const run = async (text: string, ask: Ask, r = rules(), kind: Kind = "text") => {
    const d = split("x", kind, text);
    await translate(
      d.units,
      d.units.map((_, i) => i),
      r,
      ask,
      (i, target, problem) => {
        d.units[i] = { ...d.units[i]!, target, problem };
      },
      () => undefined,
    );
    return d;
  };
  const good: Ask = async ({ prompt }) => ({
    text: passagesIn(prompt)
      .map((p) => `@@${p.n}@@\n${loud(p.text)}`)
      .join("\n\n"),
    truncated: false,
  });

  it("translates a long text completely, in many requests", async () => {
    const text = Array.from(
      { length: 400 },
      (_, i) => `Paragraph number ${i} has some words in it, and here are a few more.`,
    ).join("\n\n");
    let asked = 0;
    const d = await run(text, (o, on) => (asked++, good(o, on)));
    expect(asked).toBeGreaterThan(5);
    expect(build(d)).toBe(text.toUpperCase());
  });

  it("asks once more for what is missing or damaged, then says what is wrong", async () => {
    const prompts: string[] = [];
    const d = await run("First one\n\nHello %s there\n\nThird one", async ({ prompt }) => {
      prompts.push(prompt);
      return {
        text: passagesIn(prompt)
          .filter((p) => p.text !== "First one" || prompts.length > 1)
          .filter((p) => p.text !== "Third one")
          .map((p) => `@@${p.n}@@\n${p.text.toUpperCase().replace("%S", "")}`)
          .join("\n"),
        truncated: false,
      };
    });
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("%s");
    expect(prompts[1]).toMatch(/something was wrong/);
    expect(d.units[0]).toMatchObject({ target: "FIRST ONE", problem: undefined });
    expect(d.units[1]?.problem).toContain("%s");
    expect(d.units[2]).toMatchObject({ target: null });
    expect(build(d)).toContain("Third one");
  });

  it("an answer that was cut off loses only its last passage, which is asked for again", async () => {
    let n = 0;
    const d = await run("Alpha one\n\nBeta two", async (o, on) =>
      n++ === 0 ? { text: "@@1@@\nALPHA ONE\n\n@@2@@\nBE", truncated: true } : good(o, on),
    );
    expect(build(d)).toBe("ALPHA ONE\n\nBETA TWO");
  });

  it("asks again for a passage with characters from another language, then marks it", async () => {
    const prompts: string[] = [];
    const slips: Ask = async ({ prompt }) => {
      prompts.push(prompt);
      return {
        text: passagesIn(prompt)
          .map((p) => `@@${p.n}@@\n${p.text === "Always" || prompts.length === 1 ? "包括 " : ""}ok`)
          .join("\n"),
        truncated: false,
      };
    };
    const d = await run("Once\n\nAlways", slips);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("Chinese characters");
    expect(d.units[0]).toMatchObject({ target: "ok", problem: undefined });
    expect(d.units[1]?.problem).toContain("包括");
    prompts.length = 0;
    await run("Once\n\nAlways", slips, rules({ target: "Chinese (Simplified)" }));
    expect(prompts).toHaveLength(1);
  });

  it("gives each portion the end of the one before it, and keeps that short", async () => {
    const prompts: string[] = [];
    const text = Array.from({ length: 150 }, (_, i) => `The grown-ups in tent ${i} are asleep.`);
    const d = await run(text.join("\n\n"), (o, on) => (prompts.push(o.prompt), good(o, on)));
    expect(prompts.length).toBeGreaterThan(1);
    expect(prompts[0]).not.toContain("right before");
    const first = passagesIn(prompts[1]!)[0]!;
    const n = Number(/tent (\d+)/.exec(first.text)?.[1]);
    const before = prompts[1]!.slice(0, prompts[1]!.indexOf("Translate into Danish"));
    expect(before).toContain(`tent ${n - 1} are asleep.\n→ THE GROWN-UPS IN TENT ${n - 1}`);
    expect(before.length).toBeLessThan(1200);
    // Nothing is translated twice.
    expect(prompts.flatMap((p) => passagesIn(p))).toHaveLength(150);
    expect(build(d)).toBe(text.join("\n\n").toUpperCase());
  });

  it("sends only the glossary's words that are in the text, and the same text once", async () => {
    const glossary = [
      { word: "Oxide", to: "" },
      { word: "cart", to: "kurv" },
      { word: "other", to: "x" },
    ];
    expect(glossaryFor("the Cart in Oxide", glossary)).not.toContain("other");
    const prompts: string[] = [];
    const d = await run(
      '{"a": "Buy now", "b": "Buy now", "c": "By Oxide"}',
      (o, on) => (prompts.push(o.prompt), good(o, on)),
      rules({ glossary }),
      "json",
    );
    expect(prompts[0]?.match(/Buy now/g)).toHaveLength(1);
    expect(JSON.parse(build(d))).toMatchObject({ a: "BUY NOW", b: "BUY NOW" });
    expect(d.units[2]?.problem).toContain("Oxide");
  });

  it("keeps styles from earlier versions", () => {
    expect(
      readStyles([
        { id: "summarized", name: "S", description: "d" },
        { id: "mine", name: "M", description: "e" },
      ]).map((s) => s.whole),
    ).toEqual([true, false]);
    expect(readStyles(undefined).length).toBeGreaterThan(3);
  });
});

describe("Translator: the app", () => {
  const loudly: Answer = (p) => ({
    text: passagesIn(String(p.prompt))
      .map((x) => `@@${x.n}@@\n${loud(x.text)}`)
      .join("\n\n"),
    model: "m",
    truncated: false,
  });
  const say = (label: string, text: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
  const go = () => fireEvent.click(screen.getByRole("button", { name: /^Translate into/ }));

  it("translates pasted text with a saved style, and copies the translation", async () => {
    const host = fakeHost(
      { "text.generate": loudly },
      { instructions: [{ id: "mine", name: "My style", description: "Like a pirate." }] },
    );
    mountApp(FILES);
    await screen.findByRole("option", { name: "My style" });
    say("Text", "Hello there.\n\nSecond part.");
    say("Into", "Danish");
    go();
    await screen.findByText(/HELLO THERE\./);
    expect(host.of("text.generate")[0]?.system).toContain("Like a pirate.");
    expect(host.of("text.generate")[0]?.system).toContain("Danish");
    await waitFor(() => expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(host.of("app.copy")).toHaveLength(1));
    expect(JSON.stringify(host.of("app.copy")[0])).toContain("HELLO THERE.\\n\\nSECOND PART.");
  });

  it("side by side: edit a passage and translate one again", async () => {
    let n = 0;
    const host = fakeHost({
      "text.generate": (p, o) =>
        n++ === 0 ? loudly(p, o) : { text: "@@1@@\nNy tekst", model: "m", truncated: false },
    });
    mountApp(FILES);
    say("Text", "Hello there.\n\nSecond part.");
    go();
    fireEvent.click(await screen.findByRole("radio", { name: "Side by side" }));
    const list = screen.getByRole("list", { name: "Passages" });
    await waitFor(() =>
      expect(within(list).getByLabelText("Translation of passage 2")).toHaveValue("SECOND PART."),
    );
    const again = within(list).getAllByRole("button", { name: "Translate this again" });
    await waitFor(() => expect(again[1]).toBeEnabled());
    fireEvent.change(within(list).getByLabelText("Translation of passage 1"), {
      target: { value: "Hej med dig." },
    });
    fireEvent.click(again[1]!);
    await waitFor(() =>
      expect(within(list).getByLabelText("Translation of passage 2")).toHaveValue("Ny tekst"),
    );
    // Only that one is asked for; the one before it goes along as the text it follows.
    const prompt = String(host.of("text.generate")[1]?.prompt);
    expect(passagesIn(prompt).map((p) => p.text)).toEqual(["Second part."]);
    expect(prompt).toContain("Hello there.\n→ Hej med dig.");
    expect(within(list).getByLabelText("Translation of passage 1")).toHaveValue("Hej med dig.");
  });

  it("translates files with their own names, and shows a page without running it", async () => {
    const host = fakeHost({ "text.generate": loudly });
    mountApp(FILES);
    say("Into", "Danish");
    fireEvent.drop(window, {
      dataTransfer: {
        types: ["Files"],
        files: [
          new File(["<h1>Hello page</h1>"], "side.html", { type: "text/html" }),
          new File(['A_B="Hello key"'], "en.ini", { type: "text/plain" }),
        ],
      },
    });
    await screen.findByText("side.html");
    go();
    await waitFor(() => expect(host.of("text.generate")).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled());
    fireEvent.click(screen.getByRole("radio", { name: "side.html" }));
    fireEvent.click(screen.getByRole("radio", { name: "Page" }));
    const page = screen.getByTitle("The translated page");
    expect(page).toHaveAttribute("sandbox", "");
    expect(page).toHaveAttribute("srcdoc", '<base target="_blank"><h1>HELLO PAGE</h1>');
    fireEvent.keyDown(screen.getByRole("button", { name: /Save/ }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /^HTML/ }));
    await waitFor(() => expect(host.of("files.save")[0]?.name).toBe("side.da.html"));
  });

  it("copies the notes along unless that is turned off", async () => {
    const host = fakeHost({
      "text.generate": (p, o) =>
        /ordered a translation/.test(String(p.system))
          ? { text: "- A typo in line 1", model: "m", truncated: false }
          : loudly(p, o),
    });
    mountApp(FILES);
    say("Text", "Hello there.");
    fireEvent.click(screen.getByRole("button", { name: /^Options/ }));
    fireEvent.click(screen.getByRole("switch", { name: /^Notes from the translator/ }));
    const along = screen.getByRole("switch", { name: /^Include the notes when copying/ });
    expect(along).toBeChecked();
    go();
    await screen.findByRole("radio", { name: "Notes" });
    const copy = screen.getByRole("button", { name: "Copy" });
    await waitFor(() => expect(copy).toBeEnabled());
    fireEvent.click(copy);
    await waitFor(() => expect(host.of("app.copy")).toHaveLength(1));
    expect(Object.values(host.of("app.copy")[0]!)).toContain(
      "HELLO THERE.\n\n---\n\nTranslator's notes\n\n- A typo in line 1\n",
    );
    fireEvent.click(along);
    fireEvent.click(screen.getByRole("button", { name: /^Cop/ }));
    await waitFor(() => expect(host.of("app.copy")).toHaveLength(2));
    expect(Object.values(host.of("app.copy")[1]!)).toContain("HELLO THERE.");
  });

  it("asks once more for a summary with characters from another language", async () => {
    const answers = ["En 包括 historie", "En historie"];
    const host = fakeHost({
      "text.generate": () => ({ text: answers.shift(), model: "m", truncated: false }),
    });
    mountApp(FILES);
    say("Text", "A long story.");
    say("Into", "Danish");
    say("Style", "summarized");
    go();
    await screen.findByText("En historie");
    expect(String(host.of("text.generate")[1]?.prompt)).toContain("包括");
    expect(host.of("text.generate")).toHaveLength(2);
  });

  it("goes on with a summary that was cut off", async () => {
    const answers = [
      { text: "First half", model: "m", truncated: true },
      { text: " and the rest", model: "m", truncated: false },
    ];
    const host = fakeHost({ "text.generate": () => answers.shift() });
    mountApp(FILES);
    say("Text", "A long story.");
    say("Style", "summarized");
    go();
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    await screen.findByText("First half and the rest");
    expect(String(host.of("text.generate")[1]?.prompt)).toContain("First half");
  });
});
