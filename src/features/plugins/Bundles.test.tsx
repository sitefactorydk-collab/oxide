import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { BundleField, MarketplacePlugin, PluginEntry } from "@/bindings";
import { fakeBundleState, setFakeMarketplaceVersion } from "@/test/fakeBundles";
import { fakeMcpState } from "@/test/fakeMcp";
import { renderApp } from "@/test/renderApp";
import { initialValues, matchesPlugin, missingBundleFields } from "./bundles/form";
import { groupParts } from "./filter";

async function openMenu(trigger: HTMLElement) {
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.findByRole("menu");
}

const list = (name: string) => screen.findByRole("list", { name });

/** Plugins → Add → Plugin marketplaces…, with acme/plugins added. */
async function openMarketplaces(add = true) {
  renderApp("/plugins");
  const menu = await openMenu(await screen.findByRole("button", { name: "Add" }));
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Plugin marketplaces…" }));
  const dialog = await screen.findByRole("dialog", { name: "Plugin marketplaces" });
  if (add) {
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Marketplace to add" }), {
      target: { value: "acme/plugins" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await within(dialog).findByRole("region", { name: "Marketplace acme-tools" });
  }
  return dialog;
}

/** Installs Deploy Kit from the marketplace with a token. */
async function installDeployKit(dialog: HTMLElement, start: boolean) {
  const card = await within(dialog).findByRole("listitem", { name: "Deploy Kit" });
  fireEvent.click(within(card).getByRole("button", { name: "Install Deploy Kit" }));
  const install = await screen.findByRole("dialog", { name: "Install Deploy Kit?" });
  fireEvent.change(within(install).getByLabelText(/API token/), { target: { value: "t0ken" } });
  fireEvent.click(
    within(install).getByRole("button", {
      name: start ? "Install and start" : "Install without starting",
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: /Install Deploy Kit/ })).toBeNull(),
  );
}

describe("plugin bundles and marketplaces", () => {
  it("starts with no marketplace and adds one by its repository", async () => {
    const dialog = await openMarketplaces(false);
    expect(within(dialog).getByText("No marketplaces yet.")).toBeInTheDocument();
    // Something that can't be fetched says why.
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Marketplace to add" }), {
      target: { value: "nobody/nothing" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("wasn't found");

    fireEvent.change(within(dialog).getByRole("textbox", { name: "Marketplace to add" }), {
      target: { value: "acme/plugins" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    const market = await within(dialog).findByRole("region", { name: "Marketplace acme-tools" });
    expect(within(market).getByRole("listitem", { name: "Deploy Kit" })).toBeInTheDocument();
    const npm = within(market).getByRole("listitem", { name: "npm-thing" });
    expect(within(npm).getByText("Not supported")).toBeInTheDocument();
    expect(within(npm).getByText(/npm package/)).toBeInTheDocument();
    expect(within(npm).queryByRole("button", { name: /Install/ })).toBeNull();

    // Search narrows the list.
    fireEvent.change(within(dialog).getByRole("searchbox", { name: "Search plugins" }), {
      target: { value: "meeting" },
    });
    expect(within(market).queryByRole("listitem", { name: "Deploy Kit" })).toBeNull();
    expect(within(market).getByRole("listitem", { name: "Notes" })).toBeInTheDocument();
  });

  it("shows what a plugin brings, asks for its settings and installs its parts", async () => {
    const dialog = await openMarketplaces();
    const card = await within(dialog).findByRole("listitem", { name: "Deploy Kit" });
    fireEvent.click(within(card).getByRole("button", { name: "Install Deploy Kit" }));
    const install = await screen.findByRole("dialog", { name: "Install Deploy Kit?" });
    const adds = within(install).getByRole("region", { name: "What it adds" });
    expect(within(adds).getByText("deploy")).toBeInTheDocument();
    expect(within(adds).getByText("deploy-api")).toBeInTheDocument();
    expect(
      within(adds).getByText(/^node .*\/plugins\/acme-tools\/deploy-kit\/server\.js$/),
    ).toBeInTheDocument();
    const unused = within(install).getByRole("region", { name: "Not used by Oxide" });
    expect(within(unused).getByText("Hooks")).toBeInTheDocument();
    expect(within(install).getByText(/run these commands on your computer/)).toBeInTheDocument();
    // The choices field starts at its default; the token is required.
    expect(within(install).getByLabelText("Region")).toHaveValue("eu");
    fireEvent.click(within(install).getByRole("button", { name: "Install and start" }));
    expect(await within(install).findByRole("alert")).toHaveTextContent(
      "Fill in “API token” first.",
    );
    fireEvent.change(within(install).getByLabelText(/API token/), { target: { value: "t0ken" } });
    fireEvent.click(within(install).getByRole("button", { name: "Install and start" }));
    expect(await screen.findByText("Installed Deploy Kit.")).toBeInTheDocument();

    // Back in the marketplace it's installed; the page lists it with its parts under it.
    expect(
      await within(await within(dialog).findByRole("listitem", { name: "Deploy Kit" })).findByText(
        "Installed",
      ),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    const mine = await list("Your plugins");
    const bundle = await within(mine).findByRole("listitem", { name: "Deploy Kit" });
    expect(within(bundle).getByText("Plugin")).toBeInTheDocument();
    expect(within(bundle).getByText(/1 skill · 1 connector/)).toBeInTheDocument();
    const items = within(mine)
      .getAllByRole("listitem")
      .map((li) => li.getAttribute("aria-label"));
    const at = items.indexOf("Deploy Kit");
    expect(items.slice(at, at + 3)).toEqual(["Deploy Kit", "deploy-api", "deploy"]);
    expect(fakeMcpState().configs.map((c) => c.name)).toContain("deploy-api");
  });

  it("turns a bundle's parts off together and removes them together", async () => {
    const dialog = await openMarketplaces();
    await installDeployKit(dialog, true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    const mine = await list("Your plugins");
    const bundle = await within(mine).findByRole("listitem", { name: "Deploy Kit" });
    fireEvent.click(within(bundle).getByRole("switch", { name: "Deploy Kit" }));
    await waitFor(() =>
      expect(fakeMcpState().configs.find((c) => c.name === "deploy-api")?.enabled).toBe(false),
    );

    // A part can't be removed on its own.
    const part = within(mine).getByRole("listitem", { name: "deploy-api" });
    const partMenu = await openMenu(
      within(part).getByRole("button", { name: "More for deploy-api" }),
    );
    expect(within(partMenu).queryByRole("menuitem", { name: /Remove/ })).toBeNull();
    fireEvent.keyDown(partMenu, { key: "Escape" });

    const menu = await openMenu(
      within(bundle).getByRole("button", { name: "More for Deploy Kit" }),
    );
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Remove/ }));
    const confirm = await screen.findByRole("dialog", { name: "Remove Deploy Kit?" });
    expect(
      within(confirm).getByText(/skills and connectors are removed with it/),
    ).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(fakeBundleState().installed).toEqual([]));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Deploy Kit" })).toBeNull());
    expect(fakeMcpState().configs.map((c) => c.name)).not.toContain("deploy-api");
    expect(screen.queryByRole("listitem", { name: "deploy" })).toBeNull();
  });

  it("offers an update when the marketplace has a newer version, keeping the saved token", async () => {
    const dialog = await openMarketplaces();
    await installDeployKit(dialog, false);
    setFakeMarketplaceVersion("deploy-kit", "1.1.0");
    const market = within(dialog).getByRole("region", { name: "Marketplace acme-tools" });
    fireEvent.click(within(market).getByRole("button", { name: "Refresh acme-tools" }));
    const card = await within(dialog).findByRole("listitem", { name: "Deploy Kit" });
    fireEvent.click(await within(card).findByRole("button", { name: "Update Deploy Kit" }));
    const update = await screen.findByRole("dialog", { name: "Update Deploy Kit?" });
    expect(within(update).getByText(/Version 1\.0\.0 → 1\.1\.0/)).toBeInTheDocument();
    expect(within(update).getByLabelText(/API token/)).toHaveAttribute(
      "placeholder",
      "Saved — leave empty to keep it",
    );
    fireEvent.click(within(update).getByRole("button", { name: "Update and start" }));
    expect(await screen.findByText("Updated Deploy Kit to 1.1.0.")).toBeInTheDocument();
    expect(fakeBundleState().installed[0]?.bundle.version).toBe("1.1.0");
  });

  it("changes a bundle's settings from its menu and shows its details", async () => {
    const dialog = await openMarketplaces();
    await installDeployKit(dialog, false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    const bundle = await within(await list("Your plugins")).findByRole("listitem", {
      name: "Deploy Kit",
    });
    const menu = await openMenu(
      within(bundle).getByRole("button", { name: "More for Deploy Kit" }),
    );
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Settings…" }));
    const settings = await screen.findByRole("dialog", { name: "Deploy Kit settings" });
    expect(within(settings).queryByRole("region", { name: "What it adds" })).toBeNull();
    fireEvent.change(within(settings).getByLabelText("Region"), { target: { value: "us" } });
    fireEvent.click(within(settings).getByRole("button", { name: "Save without starting" }));
    expect(await screen.findByText("Saved the settings of Deploy Kit.")).toBeInTheDocument();
    expect(
      fakeBundleState().installed[0]?.bundle.fields.find((f) => f.key === "region")?.value,
    ).toBe("us");

    fireEvent.click(within(bundle).getByRole("button", { name: "Show Deploy Kit" }));
    const panel = await screen.findByRole("complementary", { name: "Deploy Kit details" });
    expect(within(panel).getByText("The acme-tools marketplace")).toBeInTheDocument();
    expect(within(panel).getByText("Connector: deploy-api")).toBeInTheDocument();
    expect(within(panel).getByText("kept in your keychain", { exact: false })).toBeInTheDocument();
  });

  it("installs a plugin zip dropped on the page, and a plain zip is still a skill", async () => {
    renderApp("/plugins");
    await list("Your plugins");
    const zip = new File(["zip"], "kit-plugin.zip");
    fireEvent.drop(window, { dataTransfer: { files: [zip], types: ["Files"] } });
    const install = await screen.findByRole("dialog", { name: "Install File Kit?" });
    expect(within(install).getByText(/from a file/)).toBeInTheDocument();
    fireEvent.click(within(install).getByRole("button", { name: "Install" }));
    expect(await screen.findByText("Installed File Kit.")).toBeInTheDocument();
    expect(fakeBundleState().installed[0]?.bundle.id).toBe("file-kit@file");

    const skill = new File(["zip"], "release-notes.zip");
    fireEvent.drop(window, { dataTransfer: { files: [skill], types: ["Files"] } });
    expect(await screen.findByText("Added the skill “release-notes”.")).toBeInTheDocument();
  });

  it("removing a marketplace removes what came from it", async () => {
    const dialog = await openMarketplaces();
    await installDeployKit(dialog, false);
    const market = within(dialog).getByRole("region", { name: "Marketplace acme-tools" });
    fireEvent.click(within(market).getByRole("button", { name: "Remove acme-tools" }));
    const confirm = await screen.findByRole("dialog", { name: "Remove acme-tools?" });
    expect(
      within(confirm).getByText(/The plugin you installed from it is removed too/),
    ).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
    expect(await within(dialog).findByText("No marketplaces yet.")).toBeInTheDocument();
    expect(fakeBundleState().installed).toEqual([]);
    expect(fakeMcpState().configs.map((c) => c.name)).not.toContain("deploy-api");
  });
});

describe("bundle helpers", () => {
  const field = (over: Partial<BundleField>): BundleField => ({
    key: "k",
    title: "K",
    description: "",
    kind: "string",
    required: false,
    sensitive: false,
    default: null,
    options: [],
    multiple: false,
    min: null,
    max: null,
    value: null,
    saved: false,
    ...over,
  });

  it("fills the form from saved values and defaults, never secrets", () => {
    expect(
      initialValues([
        field({ key: "a", value: "saved", default: "d" }),
        field({ key: "b", default: "d" }),
        field({ key: "c", sensitive: true, saved: true }),
      ]),
    ).toEqual({ a: "saved", b: "d", c: "" });
  });

  it("finds required options still empty", () => {
    const fields = [
      field({ key: "a", required: true }),
      field({ key: "b", required: true, default: "x" }),
      field({ key: "c", required: true, sensitive: true, saved: true }),
      field({ key: "d", required: true, sensitive: true }),
    ];
    expect(missingBundleFields(fields, {}).map((f) => f.key)).toEqual(["a", "d"]);
    expect(missingBundleFields(fields, { a: "1", d: "2" })).toEqual([]);
  });

  it("matches plugins by name, description and category", () => {
    const p: MarketplacePlugin = {
      name: "deploy-kit",
      displayName: "Deploy Kit",
      description: "Ships it",
      version: null,
      category: "devops",
      author: null,
      source: "",
      supported: true,
      whyNot: null,
      installed: null,
      update: false,
    };
    expect(matchesPlugin(p, "deploy")).toBe(true);
    expect(matchesPlugin(p, "DEVOPS ships")).toBe(true);
    expect(matchesPlugin(p, "nothing")).toBe(false);
  });

  it("puts a bundle's parts under it, and alone when the bundle isn't shown", () => {
    const e = (id: string, bundle: string | null = null) =>
      ({ id, kind: id.startsWith("bundle:") ? "bundle" : "skill", bundle }) as PluginEntry;
    const entries = [
      e("skill:a", "bundle:x@m"),
      e("bundle:x@m"),
      e("skill:b"),
      e("skill:c", "bundle:y@m"),
    ];
    expect(groupParts(entries).map((g) => [g.entry.id, g.parts.map((p) => p.id)])).toEqual([
      ["bundle:x@m", ["skill:a"]],
      ["skill:b", []],
      ["skill:c", []],
    ]);
  });
});
