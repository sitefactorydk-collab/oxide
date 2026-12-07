import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp } from "@/test/renderApp";
import { LEGACY_SETTINGS_IDS, resolveSettings, searchSettings } from "./sections";

/** The Settings dialog's left list (Phase 32). */
async function settingsNav() {
  return screen.findByRole("navigation", { name: "Settings sections" });
}

/** The entry of the page that's open. */
async function currentEntry() {
  const nav = await settingsNav();
  return within(nav).getByRole("button", { current: "page" });
}

afterEach(() => vi.restoreAllMocks());

describe("Settings list (Phase 32)", () => {
  it("has 13 entries in four groups, with Plugins leading to its page", async () => {
    const { location } = renderApp("/settings");
    const nav = await settingsNav();
    const groups = within(nav).getAllByRole("group");
    expect(groups).toHaveLength(4);
    const names = groups.map((g) =>
      within(g)
        .getAllByRole("button")
        .map((b) => b.textContent),
    );
    expect(names).toEqual([
      ["General", "Appearance", "Accounts"],
      ["Models", "Capabilities", "Permissions", "Memory", "Plugins"],
      ["Desktop app", "Usage", "Data & privacy"],
      ["Developer", "About"],
    ]);
    expect(names.flat()).toHaveLength(13);

    fireEvent.click(within(nav).getByRole("button", { name: "Plugins" }));
    await waitFor(() => expect(location.pathname).toBe("/plugins"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument(),
    );
  });

  it("maps every old section id to a page and part", () => {
    expect(Object.keys(LEGACY_SETTINGS_IDS)).toHaveLength(23);
    expect(resolveSettings("chrome")).toMatchObject({
      page: { id: "capabilities" },
      part: "chrome",
    });
    expect(resolveSettings("advanced")).toMatchObject({
      page: { id: "developer" },
      part: "python",
    });
    expect(resolveSettings("capabilities/chrome")).toMatchObject({ part: "chrome" });
    expect(resolveSettings("capabilities/nope").part).toBeUndefined();
    expect(resolveSettings("skills")).toMatchObject({ page: { id: "plugins" }, movedTo: "skills" });
    expect(resolveSettings("no-such-page").page.id).toBe("general");
    expect(resolveSettings(undefined).page.id).toBe("general");
  });

  // Every id from before Phase 32 (callers and older tests use them) opens the right page,
  // scrolled to the right part.
  it.each([
    ["general", "General", null],
    ["appearance", "Appearance", null],
    ["providers", "Models", "Providers"],
    ["models", "Models", null],
    ["connectors", "Plugins", "moved:Connectors"],
    ["web-search", "Capabilities", "Web search"],
    ["generation", "Models", "Media generation"],
    ["voice", "Models", "Voice"],
    ["desktop", "Desktop app", null],
    ["extensions", "Plugins", "moved:Extensions"],
    ["skills", "Plugins", "moved:Skills"],
    ["github", "Accounts", null],
    ["permissions", "Permissions", null],
    ["sandbox", "Capabilities", "Sandbox"],
    ["browser", "Capabilities", "Browser"],
    ["chrome", "Capabilities", "Chrome"],
    ["computer", "Capabilities", "Computer use"],
    ["memory", "Memory", null],
    ["usage", "Usage", null],
    ["data", "Data & privacy", null],
    ["developer", "Developer", null],
    ["advanced", "Developer", "Managed Python"],
    ["about", "About", null],
  ])("old id %s opens %s at %s", async (id, page, part) => {
    const seen: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      seen.push(this.id);
    });
    const { location } = renderApp(`/settings/${id}`);
    expect(await currentEntry()).toHaveTextContent(page);
    expect(location.pathname).toBe(`/settings/${id}`);
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(within(dialog).getByRole("heading", { level: 2, name: page })).toBeInTheDocument();
    if (part?.startsWith("moved:")) {
      expect(
        await within(dialog).findByText(`${part.slice(6)} moved to the Plugins page.`),
      ).toBeInTheDocument();
    } else if (part) {
      const heading = within(dialog).getByRole("heading", { level: 3, name: part });
      expect(heading).toHaveAttribute("data-flash");
      await waitFor(() => expect(seen).toContain(heading.id));
    }
  });

  it("opens /settings/capabilities/chrome scrolled to Chrome, and the jump row moves between parts", async () => {
    const seen: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      seen.push(this.id);
    });
    const { location } = renderApp("/settings/capabilities/chrome");
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await waitFor(() => expect(seen).toContain("part-chrome"));
    expect(within(dialog).getByRole("heading", { level: 3, name: "Chrome" })).toHaveAttribute(
      "data-flash",
    );
    // Every part is on the page, under its own heading, in order.
    // (Parts have their own sub-headings too; the part headings are the `part-<id>` ones.)
    expect(
      within(dialog)
        .getAllByRole("heading", { level: 3 })
        .filter((h) => h.id.startsWith("part-"))
        .map((h) => h.textContent),
    ).toEqual(["Web search", "Browser", "Chrome", "Computer use", "Sandbox"]);

    const jump = within(dialog).getByRole("navigation", { name: "On this page" });
    expect(within(jump).getByRole("button", { name: "Chrome" })).toHaveAttribute(
      "aria-current",
      "location",
    );
    fireEvent.click(within(jump).getByRole("button", { name: "Sandbox" }));
    await waitFor(() => expect(location.pathname).toBe("/settings/capabilities/sandbox"));
    await waitFor(() => expect(seen).toContain("part-sandbox"));
  });

  it("has the language under General and Python under Developer", async () => {
    renderApp("/settings/general");
    expect(await screen.findByRole("radiogroup", { name: "Language" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Your name" })).toBeInTheDocument();

    fireEvent.click(within(await settingsNav()).getByRole("button", { name: "Appearance" }));
    expect(await screen.findByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Language" })).not.toBeInTheDocument();

    fireEvent.click(within(await settingsNav()).getByRole("button", { name: "Developer" }));
    expect(
      await screen.findByRole("heading", { level: 3, name: "Managed Python" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "MCP config and server logs" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Set up Python" })).toBeInTheDocument();
    expect(await screen.findByLabelText("Config file contents")).toBeInTheDocument();
  });

  it("says what leaves this computer, with links to where it's chosen", async () => {
    const { location } = renderApp("/settings/data");
    const heading = await screen.findByRole("heading", {
      level: 3,
      name: "What leaves this computer",
    });
    const note = heading.parentElement as HTMLElement;
    expect(note).toHaveTextContent(/no telemetry/);
    fireEvent.click(within(note).getByRole("button", { name: "Permissions" }));
    await waitFor(() => expect(location.pathname).toBe("/settings/permissions"));
  });
});

describe("Settings search (Phase 32)", () => {
  it("finds parts by name, keyword and Danish word", () => {
    const first = (q: string) => {
      const hit = searchSettings(q)[0];
      return hit && `${hit.page.id}${hit.part ? `/${hit.part}` : ""}`;
    };
    expect(first("chrome")).toBe("capabilities/chrome");
    expect(first("shortcut")).toBe("desktop");
    expect(first("dictation")).toBe("models/voice");
    expect(first("genvej")).toBe("desktop");
    expect(first("nøgle")).toBe("models/providers");
    expect(first("python")).toBe("developer/python");
    expect(first("skills")).toBe("plugins");
    expect(searchSettings("zzzz")).toEqual([]);
  });

  it("replaces the list while typing; Enter opens the first result, Esc clears", async () => {
    const seen: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      seen.push(this.id);
    });
    const { location } = renderApp("/settings/general");
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    const box = within(dialog).getByRole("searchbox", { name: "Search settings" });

    // Ctrl+F focuses the search box.
    fireEvent.keyDown(within(dialog).getByRole("radiogroup", { name: "Language" }), {
      key: "f",
      ctrlKey: true,
    });
    expect(box).toHaveFocus();

    fireEvent.change(box, { target: { value: "chrome" } });
    const results = within(dialog).getByRole("list", { name: "Matching settings" });
    expect(within(results).getAllByRole("button")[0]).toHaveTextContent("Capabilities › Chrome");
    expect(within(dialog).queryByRole("group", { name: "You" })).not.toBeInTheDocument();
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(location.pathname).toBe("/settings/capabilities/chrome"));
    await waitFor(() => expect(seen).toContain("part-chrome"));
    expect(box).toHaveValue("");

    // A keyword, then a Danish word, clicked.
    fireEvent.change(box, { target: { value: "dictation" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Models › Voice" }));
    await waitFor(() => expect(location.pathname).toBe("/settings/models/voice"));
    fireEvent.change(box, { target: { value: "genvej" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Desktop app" }));
    await waitFor(() => expect(location.pathname).toBe("/settings/desktop"));

    // No match; Esc clears the search and keeps Settings open.
    fireEvent.change(box, { target: { value: "zzzz" } });
    const nav = within(dialog).getByRole("navigation", { name: "Settings sections" });
    expect(within(nav).getByRole("status")).toHaveTextContent("No settings match");
    fireEvent.keyDown(box, { key: "Escape" });
    await waitFor(() => expect(box).toHaveValue(""));
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    expect(within(dialog).getByRole("group", { name: "You" })).toBeInTheDocument();
  });
});
