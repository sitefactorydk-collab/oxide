import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import appSource from "../../../utility-apps/ai-svg-creator/App.tsx?raw";
import promptsSource from "../../../utility-apps/ai-svg-creator/prompts.ts?raw";
import svgSource from "../../../utility-apps/ai-svg-creator/svg.ts?raw";
import {
  checkSvg,
  componentName,
  fileNameOf,
  minify,
  sized,
  sizeOf,
  svgIn,
  toCss,
  toReact,
} from "../../../utility-apps/ai-svg-creator/svg";
import { fakeHost, mountApp } from "@/test/mountApp";

const FILES = { "App.tsx": appSource, "prompts.ts": promptsSource, "svg.ts": svgSource };
const svg = (inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${inner}</svg>`;

describe("SVG Creator: the code", () => {
  it("finds the SVG in an answer, adds what is missing and leaves good code as it is", () => {
    const nested = `Here:\n\`\`\`xml\n${svg(`<svg x="1"><circle r="1"/></svg><rect/>`)}\n\`\`\``;
    expect(svgIn(nested)).toBe(svg(`<svg x="1"><circle r="1"/></svg><rect/>`));
    expect(svgIn("Sorry, no.")).toBeNull();
    const good = svg("\n  <!-- a --><circle r='1'/>\n");
    expect(checkSvg(good)).toEqual({ ok: true, svg: good });
    const bare = checkSvg(
      '<svg viewBox="0 0 1 1"><use xlink:href="#a"/><path id="a" d="M0 0"/></svg>',
    );
    expect(bare.ok && bare.svg).toMatch(/xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(bare.ok && bare.svg).toContain("xmlns:xlink");
    expect(checkSvg(svg("<circle>")).ok).toBe(false);
    expect(checkSvg(svg("<title>empty</title>")).ok).toBe(false);
  });

  it("removes scripts, event handlers and everything from elsewhere", () => {
    const r = checkSvg(
      svg(
        `<script>alert(1)</script><a href="javascript:x()"><circle r="1" onclick="x()"/></a><image href="https://a.b/c.png"/><rect fill="url(https://a.b/#g)"/><path fill="url(#g)" d="M0 0"/><style>@import "https://a.b"; .a{fill:red}</style><foreignObject><p>x</p></foreignObject>`,
      ),
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.svg).not.toMatch(/script|onclick|https:\/\/a\.b|foreignObject/i);
    expect(r.svg).toContain("url(#g)");
    expect(r.svg).toContain(".a{fill:red}");
  });

  it("minifies, sizes and converts", () => {
    const code = svg(`
      <!-- note -->
      <path class="x" stroke-width="2" d="M1.23456 2  L3 4" style="fill: red; stroke-opacity: .5"/>
      <text>Hej  du</text>
    `);
    const small = minify(code);
    expect(small).not.toMatch(/note|\n/);
    expect(small).toContain('d="M1.235 2 L3 4"');
    expect(small).toContain("Hej  du");
    expect(sizeOf('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="5"/>')).toEqual({
      width: 10,
      height: 5,
    });
    expect(sized(code, 48, 48, "red")).toMatch(/width="48" height="48" color="red"/);
    expect(toCss(code)).toMatch(
      /^background-image: url\("data:image\/svg\+xml,%3Csvg [^"]*"\);\n$/,
    );
    const react = toReact(code, "min-raket");
    expect(react).toContain("export function MinRaket(props: SVGProps<SVGSVGElement>)");
    expect(react).toContain(
      '<path className="x" strokeWidth="2" d="M1.23456 2  L3 4" style={{ fill: "red", strokeOpacity: ".5" }} />',
    );
    expect(react).toContain("{...props}");
    expect(componentName("3d box")).toBe("Svg3dBox");
    expect(fileNameOf("a minimal rocket icon with a flame")).toBe("rocket-flame");
    expect(fileNameOf("Blå fjord æøå")).toBe("blaa-fjord-aeoeaa");
  });
});

describe("SVG Creator: the app", () => {
  const say = (label: string, text: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
  const answer = (text: string) => ({ text, model: "m", truncated: false });

  it("keeps every version: refines with edits, goes back and refines from there", async () => {
    const host = fakeHost({
      "text.generate": () => answer(svg('<circle r="1"/>')),
      "text.edit": (p) => ({
        content: String(p.content).replace("</svg>", '<rect width="2"/></svg>'),
        changed: true,
        edits: [],
        ranges: [],
        summary: "",
        rewritten: false,
        retried: false,
        model: "m",
      }),
    });
    mountApp(FILES);
    await screen.findByLabelText("What should it show?");
    say("What should it show?", "a red ball");
    fireEvent.click(screen.getByRole("button", { name: "Draw" }));
    await screen.findByRole("button", { name: "Version 1: a red ball" });
    expect(host.of("text.generate")[0]?.prompt).toContain("Use only currentColor");

    for (const [n, wish] of [
      [2, "add a box"],
      [3, "add another"],
    ] as const) {
      await waitFor(() => expect(screen.getByRole("button", { name: "Change it" })).toBeVisible());
      say("What should change?", wish);
      fireEvent.click(screen.getByRole("button", { name: "Change it" }));
      await screen.findByRole("button", { name: `Version ${n}: ${wish}` });
    }
    expect(String(host.of("text.edit")[1]?.content).match(/<rect/g)).toHaveLength(1);

    // Back to the first one: a change goes on from it, and nothing is lost.
    fireEvent.click(await screen.findByRole("button", { name: /^Version 1/ }));
    say("What should change?", "again");
    fireEvent.click(await screen.findByRole("button", { name: "Change it" }));
    await screen.findByRole("button", { name: "Version 4: again" });
    expect(String(host.of("text.edit")[2]?.content)).not.toContain("<rect");
    await waitFor(() => {
      const [, data] = [...host.store].find(([k]) => /^results:(?!off)/.test(k)) ?? [];
      expect((data as { versions: unknown[] }).versions).toHaveLength(4);
    });
  });

  it("draws several ideas and has faulty code repaired once", async () => {
    const answers = [svg("<circle>"), svg('<circle r="1"/>'), svg('<rect width="1"/>')];
    const host = fakeHost({ "text.generate": () => answer(answers.shift() ?? "") });
    mountApp(FILES);
    await screen.findByLabelText("What should it show?");
    say("What should it show?", "a ball");
    const ideas = screen.getByRole("radiogroup", { name: "Ideas at once" });
    fireEvent.click(Array.from(ideas.querySelectorAll("button"))[1] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Draw 2 ideas" }));
    await screen.findByRole("button", { name: /^Version 2/ });
    const asked = host.of("text.generate").map((p) => String(p.prompt));
    expect(asked).toHaveLength(3);
    expect(asked[1]).toContain("This SVG has a mistake");
    expect(asked[2]).toContain("clearly different idea");
  });

  it("goes on from the user's own SVG and saves it without scripts", async () => {
    const host = fakeHost();
    mountApp(FILES);
    await screen.findByText("Add a reference");
    const own = new File([svg('<script>x()</script><circle r="2"/>')], "Mit logo.svg", {
      type: "image/svg+xml",
    });
    fireEvent.paste(window, { clipboardData: { files: [own], getData: () => "" } });
    await screen.findByRole("button", { name: "Version 1: Mit logo.svg" });
    fireEvent.click(screen.getByRole("button", { name: "Copy SVG" }));
    await waitFor(() => expect(host.of("app.copy")).toHaveLength(1));
    expect(host.of("app.copy")[0]?.text).toContain('<circle r="2"');
    expect(host.of("app.copy")[0]?.text).not.toContain("script");
  });
});
