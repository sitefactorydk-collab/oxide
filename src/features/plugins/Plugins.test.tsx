import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { PluginEntry } from "@/bindings";
import { fakeState } from "@/test/fakeBackend";
import { fakeBuiltInSkill, fakeExtensionsState, fakeSkill } from "@/test/fakeExtensions";
import { fakeMcpFail, fakeMcpState } from "@/test/fakeMcp";
import { renderApp } from "@/test/renderApp";
import { applyFilter, droppedKind, readFilter, writeFilter } from "./filter";

const list = (name: string) => screen.findByRole("list", { name });
const row = async (listName: string, name: string) =>
  within(await list(listName)).findByRole("listitem", { name });

async function openMenu(trigger: HTMLElement) {
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.findByRole("menu");
}

async function addMenu() {
  return openMenu(await screen.findByRole("button", { name: "Add" }));
}

describe("the Plugins page", () => {
  it("lists every kind together, with what needs attention first", async () => {
    renderApp("/plugins");
    expect(await screen.findByRole("heading", { name: "Plugins" })).toBeInTheDocument();

    // The remote server waits for a sign-in: first, with its fix.
    const docs = await row("Needs attention", "docs");
    expect(within(docs).getByText("Remote")).toBeInTheDocument();
    expect(within(docs).getByTestId("plugin-status")).toHaveTextContent("Sign-in needed");
    expect(within(docs).getByText("Sign in to connect.")).toBeInTheDocument();
    expect(within(docs).getByRole("button", { name: "Sign in" })).toBeInTheDocument();

    const everything = await row("Your plugins", "everything");
    expect(within(everything).getByText("Local")).toBeInTheDocument();
    expect(within(everything).getByTestId("plugin-status")).toHaveTextContent("Connected");
    expect(within(everything).getByText(/2 tools/)).toBeInTheDocument();
    for (const name of ["Chrome", "Browser agent", "Computer use", "Web search"]) {
      const r = await row("Your plugins", name);
      expect(within(r).getByText("Included")).toBeInTheDocument();
    }
    // Web search is set up in Settings: no switch here.
    const web = await row("Your plugins", "Web search");
    expect(within(web).queryByRole("switch")).toBeNull();
    expect(within(web).getByText(/Anthropic models only/)).toBeInTheDocument();
  });

  it("signs in from Needs attention", async () => {
    renderApp("/plugins");
    const docs = await row("Needs attention", "docs");
    fireEvent.click(within(docs).getByRole("button", { name: "Sign in" }));
    expect(await row("Your plugins", "docs")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Needs attention" })).toBeNull();
  });

  it("searches names, descriptions and tool names", async () => {
    renderApp("/plugins");
    await row("Your plugins", "everything");
    const search = screen.getByRole("searchbox", { name: "Search plugins" });
    fireEvent.change(search, { target: { value: "chrome" } });
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "everything" })).toBeNull());
    expect(await row("Your plugins", "Chrome")).toBeInTheDocument();
    // A tool's name finds its server.
    fireEvent.change(search, { target: { value: "echo" } });
    expect(await row("Your plugins", "everything")).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Chrome" })).toBeNull();
    fireEvent.change(search, { target: { value: "nothing-here" } });
    expect(await screen.findByText("Nothing matches “nothing-here”.")).toBeInTheDocument();
  });

  it("filters with the chips and the filter menu", async () => {
    renderApp("/plugins?kind=skills");
    expect(await screen.findByText("No skills yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skills" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Connectors" }));
    expect(await row("Your plugins", "everything")).toBeInTheDocument();

    const menu = await openMenu(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Off" }));
    // The open menu hides the page from assistive technology; close it first.
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "everything" })).toBeNull());
    expect(await row("Your plugins", "Browser agent")).toBeInTheDocument();
  });

  it("turns a skill off and on with its switch", async () => {
    const { client } = renderApp("/plugins?kind=skills");
    fakeSkill("web-research", "Use when the user asks to look something up");
    await act(() => client.invalidateQueries({ queryKey: ["plugins"] }));
    const r = await row("Your plugins", "web-research");
    const toggle = within(r).getByRole("switch", { name: "web-research" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    await waitFor(() => expect(fakeExtensionsState().skills[0]?.skill.enabled).toBe(false));
    await waitFor(() => expect(within(r).getByTestId("plugin-status")).toHaveTextContent("Off"));
    fireEvent.click(within(r).getByRole("switch", { name: "web-research" }));
    await waitFor(() => expect(fakeExtensionsState().skills[0]?.skill.enabled).toBe(true));
  });

  it("shows a skill's SKILL.md and files in the details panel", async () => {
    const { client } = renderApp("/plugins");
    fakeSkill("brand", "Our colours", "Teal and sand.", ["colors.md"]);
    // As a saved skill would: the skills and the list are fetched again.
    await act(() => client.invalidateQueries());
    fireEvent.click(await screen.findByRole("button", { name: "Show brand" }));
    const panel = await screen.findByRole("complementary", { name: "brand details" });
    expect(await within(panel).findByText("Teal and sand.")).toBeInTheDocument();
    expect(within(panel).getByText("colors.md")).toBeInTheDocument();
    expect(within(panel).getByRole("switch", { name: "Always include brand" })).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "Close details" }));
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "brand details" })).toBeNull(),
    );
  });

  it("customizes a skill that comes with Oxide, and goes back to Oxide's", async () => {
    const { client } = renderApp("/plugins");
    fakeBuiltInSkill("youtube-transcript", "Reads a video", "Open the transcript.");
    await act(() => client.invalidateQueries());
    const r = await row("Your plugins", "youtube-transcript");
    expect(within(r).getByText("Included")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Show youtube-transcript" }));
    const panel = within(
      await screen.findByRole("complementary", { name: "youtube-transcript details" }),
    );
    expect(await panel.findByText("Comes with Oxide")).toBeInTheDocument();
    // It has no folder, and can't be removed.
    expect(panel.queryByRole("button", { name: "Folder" })).toBeNull();
    expect(panel.queryByRole("button", { name: "Remove" })).toBeNull();

    fireEvent.click(panel.getByRole("button", { name: "View and customize" }));
    const dialog = within(await screen.findByRole("dialog", { name: "youtube-transcript" }));
    fireEvent.change(dialog.getByLabelText("Instructions (Markdown)"), {
      target: { value: "Only the times." },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Save as my version" }));
    expect(await panel.findByText("Only the times.")).toBeInTheDocument();
    expect(panel.getByText(/^Your version of a skill/)).toBeInTheDocument();

    fireEvent.click(panel.getByRole("button", { name: "Use Oxide’s version" }));
    const confirm = within(
      await screen.findByRole("dialog", { name: "Use Oxide’s version of youtube-transcript?" }),
    );
    fireEvent.click(confirm.getByRole("button", { name: "Use Oxide’s version" }));
    expect(await panel.findByText("Open the transcript.")).toBeInTheDocument();
  });

  it("turns Chrome on from its row and asks to pair it", async () => {
    renderApp("/plugins");
    const chrome = await row("Your plugins", "Chrome");
    fireEvent.click(within(chrome).getByRole("switch", { name: "Chrome" }));
    await waitFor(() => expect(fakeState().settings.capabilities.chrome).toBe("on"));
    const attention = await row("Needs attention", "Chrome");
    expect(within(attention).getByText(/Pair your Chrome/)).toBeInTheDocument();
    expect(within(attention).getByRole("button", { name: "Set up" })).toBeInTheDocument();
  });

  it("shows a failed server with its error under Needs attention", async () => {
    renderApp("/plugins");
    await row("Your plugins", "everything");
    act(() => fakeMcpFail("everything", "The command “npx” wasn’t found."));
    const failed = await row("Needs attention", "everything");
    expect(within(failed).getByTestId("plugin-status")).toHaveTextContent("Failed");
    expect(within(failed).getByText("The command “npx” wasn’t found.")).toBeInTheDocument();
    expect(within(failed).getByRole("button", { name: "Restart" })).toBeInTheDocument();
  });

  it("removes a connector but never a built-in tool", async () => {
    renderApp("/plugins");
    const chrome = await row("Your plugins", "Chrome");
    const chromeMenu = await openMenu(
      within(chrome).getByRole("button", { name: "More for Chrome" }),
    );
    expect(within(chromeMenu).queryByRole("menuitem", { name: /Remove/ })).toBeNull();
    expect(within(chromeMenu).getByRole("menuitem", { name: /Open settings/ })).toBeInTheDocument();
    fireEvent.keyDown(chromeMenu, { key: "Escape" });

    const everything = await row("Your plugins", "everything");
    const menu = await openMenu(
      within(everything).getByRole("button", { name: "More for everything" }),
    );
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Remove/ }));
    const confirm = await screen.findByRole("dialog", { name: "Remove everything?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(fakeMcpState().configs.map((c) => c.name)).not.toContain("everything"),
    );
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "everything" })).toBeNull());
  });

  it("installs a .mcpb dropped on the page", async () => {
    renderApp("/plugins");
    await row("Your plugins", "everything");
    const file = new File(["zip"], "weather.mcpb");
    fireEvent.drop(window, { dataTransfer: { files: [file], types: ["Files"] } });
    const dialog = await screen.findByRole("dialog", { name: "Install Weather" });
    fireEvent.change(within(dialog).getByLabelText(/API key/), { target: { value: "sk-1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Install" }));
    expect(await screen.findByText("Weather is installed.")).toBeInTheDocument();
    const weather = await within(await list("Your plugins")).findByRole("listitem", {
      name: "Weather",
    });
    expect(within(weather).getByText("Extension")).toBeInTheDocument();
    expect(within(weather).getByText(/1 tool/)).toBeInTheDocument();
  });

  it("starts a chat that writes a skill", async () => {
    renderApp("/plugins");
    const menu = await addMenu();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Create a skill with Oxide" }));
    const box = await screen.findByRole("textbox", { name: "Message" });
    expect((box as HTMLTextAreaElement).value).toMatch(/^Help me create a skill/);
  });

  it("opens with Ctrl+Shift+P and from the sidebar", async () => {
    renderApp("/new");
    await screen.findByRole("textbox", { name: "Message" });
    fireEvent.keyDown(window, { key: "P", code: "KeyP", ctrlKey: true, shiftKey: true });
    expect(await screen.findByRole("heading", { name: "Plugins" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Plugins" })).toHaveAttribute("aria-current", "page");
  });

  it("is where the old Settings pages lead", async () => {
    renderApp("/settings/skills");
    expect(await screen.findByText("Skills moved to the Plugins page.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Plugins" }));
    expect(await screen.findByText("No skills yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skills" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("plugin filters", () => {
  const entry = (over: Partial<PluginEntry>): PluginEntry => ({
    id: "connector:x",
    kind: "connector",
    source: "local",
    name: "x",
    description: "",
    enabled: true,
    status: "ready",
    note: null,
    problem: null,
    tools: 0,
    toolNames: [],
    icon: null,
    settings: null,
    server: "x",
    folder: null,
    canToggle: true,
    removable: true,
    registry: null,
    bundle: null,
    ...over,
  });
  const all = [
    entry({ id: "connector:git", name: "git", toolNames: ["git_log"] }),
    entry({ id: "connector:wiki", name: "wiki", source: "remote", status: "needsSignIn" }),
    entry({ id: "skill:pdf", kind: "skill", source: "skill", name: "pdf", enabled: false }),
    entry({ id: "builtIn:chrome", kind: "builtIn", source: "included", name: "Chrome" }),
  ];
  const ids = (q: string) =>
    applyFilter(all, readFilter(new URLSearchParams(q))).map((e) => e.id.split(":")[1]);

  it("reads the address and filters", () => {
    expect(ids("")).toEqual(["git", "wiki", "pdf", "chrome"]);
    expect(ids("kind=skills")).toEqual(["pdf"]);
    expect(ids("kind=connectors")).toEqual(["git", "wiki", "chrome"]);
    expect(ids("q=GIT_LOG")).toEqual(["git"]);
    expect(ids("state=off")).toEqual(["pdf"]);
    expect(ids("state=attention")).toEqual(["wiki"]);
    expect(ids("source=remote,included")).toEqual(["wiki", "chrome"]);
    // The old Settings → Extensions link: connectors from extensions.
    expect(readFilter(new URLSearchParams("kind=extensions"))).toMatchObject({
      chip: "connectors",
      sources: ["extension"],
    });
  });

  it("writes only what isn't the default", () => {
    const f = readFilter(new URLSearchParams("kind=skills&q=pdf&state=bogus"));
    expect(writeFilter(f).toString()).toBe("kind=skills&q=pdf");
    expect(droppedKind("C:/x/Weather.MCPB")).toBe("extension");
    expect(droppedKind("C:/x/pdf.skill")).toBe("skill");
    expect(droppedKind("C:/x/folder")).toBe("skill");
  });
});
