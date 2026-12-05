import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fakeCatalogueState, fakeRegistryConnector } from "@/test/fakeCatalogue";
import { fakeMcpState } from "@/test/fakeMcp";
import { renderApp } from "@/test/renderApp";
import { connectorName, defaultOption, missingFields } from "./catalogue/form";

const row = async (listName: string, name: string) =>
  within(await screen.findByRole("list", { name: listName })).findByRole("listitem", { name });

async function openMenu(trigger: HTMLElement) {
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.findByRole("menu");
}

/**
 * Plugins → Add → Browse connectors…, returning the catalogue dialog. `seed` changes the fake
 * backend after `renderApp` (which resets it) and before the catalogue loads.
 */
async function openCatalogue(seed?: () => void) {
  renderApp("/plugins");
  seed?.();
  const menu = await openMenu(await screen.findByRole("button", { name: "Add" }));
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Browse connectors…" }));
  return screen.findByRole("dialog", { name: "Browse connectors" });
}

describe("the connector catalogue", () => {
  it("shows the suggestions first and searches the MCP Registry a page at a time", async () => {
    const dialog = await openCatalogue();
    const docs = await within(dialog).findByRole("region", { name: "Docs and search" });
    expect(within(docs).getByRole("listitem", { name: "Microsoft Learn" })).toBeInTheDocument();
    const c7 = within(docs).getByRole("listitem", { name: "Context7" });
    expect(within(c7).getByText("npm")).toBeInTheDocument();
    expect(within(c7).getByText("Why Context7")).toBeInTheDocument();

    // The registry waits until asked, then pages.
    expect(fakeCatalogueState().searches).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Browse the MCP Registry" }));
    const registry = within(dialog).getByRole("region", { name: "From the MCP Registry" });
    expect(within(registry).getByText(/Oxide hasn’t checked these/)).toBeInTheDocument();
    // Page 1 holds the two suggested servers, which aren't listed twice.
    await waitFor(() => expect(fakeCatalogueState().searches).toEqual([""]));
    fireEvent.click(await within(registry).findByRole("button", { name: "Show more" }));
    expect(
      await within(registry).findByRole("listitem", { name: "weather-1" }),
    ).toBeInTheDocument();
    expect(within(registry).queryByRole("listitem", { name: "Context7" })).toBeNull();

    // Searching: short queries don't reach the registry; suggestions filter as you type.
    const search = within(dialog).getByRole("searchbox", { name: "Search connectors" });
    fireEvent.change(search, { target: { value: "we" } });
    expect(await within(dialog).findByText(/Type at least 3 characters/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("region", { name: "Docs and search" })).toBeNull();
    fireEvent.change(search, { target: { value: "weather-3" } });
    expect(await within(dialog).findByRole("listitem", { name: "weather-3" })).toBeInTheDocument();
    expect(fakeCatalogueState().searches).toContain("weather-3");
  });

  it("adds a hosted server after showing its address", async () => {
    const dialog = await openCatalogue();
    const learn = await within(dialog).findByRole("listitem", { name: "Microsoft Learn" });
    fireEvent.click(within(learn).getByRole("button", { name: "Add Microsoft Learn" }));
    const form = await screen.findByRole("dialog", { name: "Add Microsoft Learn" });
    expect(within(form).getByLabelText("Name in Oxide")).toHaveValue("microsoft-learn");
    fireEvent.click(within(form).getByRole("button", { name: "Continue" }));
    const review = await screen.findByRole("dialog", { name: "Connect to this server?" });
    expect(within(review).getByText("https://learn.microsoft.com/api/mcp")).toBeInTheDocument();
    fireEvent.click(within(review).getByRole("button", { name: "Add connector" }));

    const r = await row("Your plugins", "microsoft-learn");
    expect(within(r).getByText("Remote")).toBeInTheDocument();
    expect(fakeCatalogueState().added[0]).toMatchObject({
      registryName: "com.microsoft/microsoft-learn-mcp",
      option: "remote:0",
      start: true,
      replace: null,
    });
  });

  it("shows a local server's command and runs it only when asked", async () => {
    const dialog = await openCatalogue();
    const c7 = await within(dialog).findByRole("listitem", { name: "Context7" });
    fireEvent.click(within(c7).getByRole("button", { name: "Add Context7" }));
    const form = await screen.findByRole("dialog", { name: "Add Context7" });
    // The .mcpb can't be added here, and says what to do instead.
    expect(within(form).getByText(/Add → Upload a file/)).toBeInTheDocument();
    expect(within(form).getByText(/Runs with npx/)).toBeInTheDocument();

    // A required secret.
    fireEvent.click(within(form).getByRole("button", { name: "Continue" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Fill in “CONTEXT7_API_KEY”.");
    const key = within(form).getByLabelText("CONTEXT7_API_KEY *");
    expect(key).toHaveAttribute("type", "password");
    fireEvent.change(key, { target: { value: "sk-1" } });
    expect(within(form).getByLabelText("MODE")).toHaveValue("fast");
    fireEvent.click(within(form).getByRole("button", { name: "Continue" }));

    const review = await screen.findByRole("dialog", { name: "Run this command?" });
    expect(within(review).getByTestId("registry-command")).toHaveTextContent(
      "npx -y @upstash/context7-mcp@4.9.2",
    );
    expect(within(review).getByText(/Kept in your system’s keychain/)).toHaveTextContent(
      "CONTEXT7_API_KEY",
    );
    fireEvent.click(within(review).getByRole("button", { name: "Add without starting" }));

    // It waits for the user's go-ahead on the page.
    const r = await row("Needs attention", "context7");
    expect(within(r).getByRole("button", { name: "Review" })).toBeInTheDocument();
    expect(fakeMcpState().trusted).not.toContain("context7");
    expect(fakeCatalogueState().added[0]).toMatchObject({ start: false, name: "context7" });
    expect(fakeCatalogueState().added[0]?.values["env:CONTEXT7_API_KEY"]).toBe("sk-1");
  });

  it("says when the registry is offline and the saved copy is shown", async () => {
    const dialog = await openCatalogue(() => {
      fakeCatalogueState().offline = true;
    });
    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      /can’t be reached. Showing the copy saved 3 hours ago/,
    );
    expect(within(dialog).getByRole("listitem", { name: "Context7" })).toBeInTheDocument();
  });

  it("updates a connector from the registry, keeping its saved secret", async () => {
    const { client } = renderApp("/plugins");
    const cat = fakeCatalogueState();
    fakeRegistryConnector(
      "everything",
      {
        name: "io.github.upstash/context7",
        version: "4.9.2",
        option: "package:0",
        values: { "env:MODE": "full" },
      },
      ["env:CONTEXT7_API_KEY"],
    );
    cat.latest.set("io.github.upstash/context7", "4.9.3");
    await act(() => client.invalidateQueries());
    const r = await row("Your plugins", "everything");
    fireEvent.click(await within(r).findByRole("button", { name: "Update everything to 4.9.3" }));
    const form = await screen.findByRole("dialog", { name: "Update everything to 4.9.3" });
    expect(within(form).getByLabelText("CONTEXT7_API_KEY *")).toHaveAttribute(
      "placeholder",
      "Saved — leave empty to keep it",
    );
    expect(within(form).getByLabelText("MODE")).toHaveValue("full");
    fireEvent.click(within(form).getByRole("button", { name: "Continue" }));
    const review = await screen.findByRole("dialog", { name: "Run this command?" });
    expect(within(review).getByTestId("registry-command")).toHaveTextContent("@4.9.3");
    fireEvent.click(within(review).getByRole("button", { name: "Save and start" }));
    await waitFor(() =>
      expect(cat.added[0]).toMatchObject({
        replace: "everything",
        name: "everything",
        start: true,
      }),
    );
    expect(cat.refs.get("everything")?.version).toBe("4.9.3");
    await waitFor(() =>
      expect(within(r).queryByRole("button", { name: /Update everything/ })).toBeNull(),
    );
  });

  it("sets an OAuth client for a remote server that can't register Oxide", async () => {
    renderApp("/plugins");
    const docs = await row("Needs attention", "docs");
    const menu = await openMenu(within(docs).getByRole("button", { name: "More for docs" }));
    fireEvent.click(within(menu).getByRole("menuitem", { name: "OAuth client…" }));
    const d = await screen.findByRole("dialog", { name: "OAuth client for docs" });
    expect(within(d).getByText("http://127.0.0.1:47852/callback")).toBeInTheDocument();
    fireEvent.change(within(d).getByLabelText("Client ID"), { target: { value: "my-app" } });
    fireEvent.click(within(d).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fakeCatalogueState().oauth.get("docs")).toBe("my-app"));
  });

  it("offers the catalogue when there are no connectors yet", async () => {
    const { client } = renderApp("/plugins");
    const mcp = fakeMcpState() as { configs: unknown[]; states: Map<string, unknown> };
    mcp.configs.length = 0;
    mcp.states.clear();
    await act(() => client.invalidateQueries());
    fireEvent.click(await screen.findByRole("button", { name: "Browse ready-made ones" }));
    expect(await screen.findByRole("dialog", { name: "Browse connectors" })).toBeInTheDocument();
  });
});

describe("catalogue form helpers", () => {
  const field = (key: string, over: object = {}) => ({
    key,
    target: "env" as const,
    label: key,
    description: "",
    required: true,
    secret: false,
    default: null,
    choices: [],
    format: null,
    ...over,
  });

  it("names connectors like the backend and avoids taken names", () => {
    const s = {
      name: "io.github.x/weather",
      title: "Weather — Pro!",
      description: "",
      version: "1",
      websiteUrl: null,
      repositoryUrl: null,
      icon: null,
      status: "active",
      publishedAt: null,
      updatedAt: null,
      options: [],
    };
    expect(connectorName(s)).toBe("weather-pro");
    expect(connectorName(s, ["weather-pro", "weather-pro-2"])).toBe("weather-pro-3");
    expect(connectorName({ ...s, title: null })).toBe("weather");
  });

  it("knows what's missing and which way to run first", () => {
    const fields = [
      field("a"),
      field("b", { default: "x" }),
      field("c", { secret: true }),
      field("d", { required: false }),
    ];
    expect(missingFields(fields, {}).map((f) => f.key)).toEqual(["a", "c"]);
    expect(missingFields(fields, { a: "1" }, ["c"])).toEqual([]);
    const opt = (id: string, kind: "remote" | "npm" | "unsupported") => ({
      id,
      kind,
      label: "",
      identifier: "",
      whyNot: null,
      fields: [],
    });
    expect(defaultOption([opt("p", "npm"), opt("r", "remote")])?.id).toBe("r");
    expect(defaultOption([opt("u", "unsupported")])).toBeUndefined();
  });
});
