import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { KnowledgeFile, Project } from "@/bindings";
import { fakeState, type FakeSeed } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";

// Phase 57: project templates.

vi.setConfig({ testTimeout: 15_000 });

const file = (id: string, projectId: string, name: string, more: Partial<KnowledgeFile> = {}) => ({
  id,
  projectId,
  name,
  kind: "text" as const,
  mediaType: "text/plain",
  chars: 4200,
  tokens: 1050,
  pages: null,
  note: null,
  about: "",
  always: false,
  createdAt: 1,
  ...more,
});

const template = (id: string, name: string, more: Partial<Project> = {}): Project => ({
  id,
  name,
  description: "Turn a PDF into a Joomla site",
  instructions: "Use SP Page Builder.\nAsk before you delete.",
  archived: false,
  pinOrder: null,
  createdAt: 1,
  updatedAt: 1,
  ...more,
});

/** Project p1 with four files. */
const files: FakeSeed["setup"] = (s) => {
  s.knowledge.push(
    { file: file("k1", "p1", "rules.md"), text: "Use sections." },
    { file: file("k2", "p1", "docs/addons.md"), text: "Accordion." },
    { file: file("k3", "p1", "From chats/Client A.md"), text: "Blue logo." },
    { file: file("k4", "p1", "Fonts/sizes", { kind: "note" }), text: "16 px." },
  );
};

/** And a template with an older version of one file, and one of its own. */
const withTemplate: FakeSeed["setup"] = (s) => {
  files(s);
  s.templates.push(template("t1", "PDF to Joomla"));
  s.knowledge.push(
    { file: file("t-k1", "t1", "rules.md"), text: "Use rows." },
    { file: file("t-k2", "t1", "docs/addons.md"), text: "Accordion." },
    { file: file("t-k9", "t1", "checklist.md"), text: "Check the menu." },
  );
};

const names = (id: string) =>
  fakeState()
    .knowledge.filter((k) => k.file.projectId === id)
    .map((k) => k.file.name)
    .sort();

/** A Radix menu opens on pointer down; Enter works in jsdom too. */
async function choose(button: HTMLElement, item: string) {
  fireEvent.keyDown(button, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

async function openSave() {
  await choose(await screen.findByRole("button", { name: "Project options" }), "Save as template…");
  const dialog = await screen.findByRole("dialog", { name: "Save as template" });
  await within(dialog).findByRole("checkbox", { name: "Instructions" });
  return within(dialog);
}

describe("saving a project as a template", () => {
  it("keeps what is chosen, and leaves notes from chats out at first", async () => {
    const { location } = renderApp("/project/p1", { backend: { setup: files } });
    const dialog = await openSave();
    // No template yet: nothing to choose between.
    expect(dialog.queryByLabelText("Save to")).toBeNull();
    expect(dialog.getByRole("checkbox", { name: "rules.md" })).toBeChecked();
    expect(dialog.getByRole("checkbox", { name: "From chats, 1 file" })).not.toBeChecked();
    // A note's title is no path.
    expect(dialog.getByRole("checkbox", { name: "Fonts∕sizes" })).toBeChecked();
    // The project has no permissions of its own.
    expect(dialog.getByRole("checkbox", { name: "Permissions" })).toBeDisabled();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Fonts∕sizes" }));
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "PDF to Joomla" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save template" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open" }));
    const [saved] = fakeState().templates;
    expect(saved?.name).toBe("PDF to Joomla");
    expect(saved?.instructions).toBe(fakeState().projects[0]?.instructions);
    expect(names(saved?.id ?? "")).toEqual(["docs/addons.md", "rules.md"]);
    expect(location.pathname).toBe(`/template/${saved?.id}`);
    // It isn't a project.
    expect(fakeState().projects).toHaveLength(2);
  });

  it("updates a template, after showing what changes", async () => {
    renderApp("/project/p1", { backend: { setup: withTemplate } });
    const dialog = await openSave();
    fireEvent.change(dialog.getByLabelText("Save to"), { target: { value: "t1" } });
    const changes = await dialog.findByLabelText("Changes to the instructions");
    expect(changes).toHaveTextContent("Use SP Page Builder.");
    expect(changes).toHaveTextContent("Answer as a senior Rust");
    expect(dialog.queryByLabelText("Name")).toBeNull();
    // Only the changed file is chosen; the same one isn't listed.
    expect(dialog.getByRole("checkbox", { name: "rules.md" })).toBeChecked();
    expect(dialog.getByText(/^Changed · /)).toBeInTheDocument();
    expect(dialog.getByRole("checkbox", { name: "Fonts∕sizes" })).not.toBeChecked();
    expect(dialog.queryByRole("checkbox", { name: "docs/addons.md" })).toBeNull();
    expect(dialog.getByText("1 file is the same in the template.")).toBeInTheDocument();
    // This project's instructions are for this project only.
    fireEvent.click(dialog.getByRole("checkbox", { name: "Instructions" }));
    fireEvent.click(dialog.getByRole("button", { name: "Update template" }));
    await screen.findByText("Updated the template “PDF to Joomla”");
    expect(fakeState().templates[0]?.instructions).toMatch(/^Use SP Page Builder/);
    expect(names("t1")).toEqual(["checklist.md", "docs/addons.md", "rules.md"]);
    const rules = fakeState().knowledge.find(
      (k) => k.file.projectId === "t1" && k.file.name === "rules.md",
    );
    expect(rules?.text).toBe("Use sections.");
  });

  it("can't update with nothing chosen", async () => {
    renderApp("/project/p1", { backend: { setup: withTemplate } });
    const dialog = await openSave();
    fireEvent.change(dialog.getByLabelText("Save to"), { target: { value: "t1" } });
    fireEvent.click(await dialog.findByRole("checkbox", { name: "rules.md" }));
    fireEvent.click(dialog.getByRole("checkbox", { name: "Instructions" }));
    expect(dialog.getByRole("button", { name: "Update template" })).toBeDisabled();
  });
});

describe("a new project from a template", () => {
  it("gets a copy of what the template holds", async () => {
    const { location } = renderApp("/projects", { backend: { setup: withTemplate } });
    fireEvent.click(await screen.findByRole("button", { name: "New project" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New project" }));
    const from = await dialog.findByLabelText(/^Start from/);
    expect(from).toHaveDisplayValue("An empty project");
    fireEvent.change(from, { target: { value: "t1" } });
    expect(dialog.getByText("Copied: Instructions · 3 files")).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Client B" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create project" }));
    await waitFor(() => expect(location.pathname).toMatch(/^\/project\//));
    const made = fakeState().projects.find((p) => p.name === "Client B");
    expect(made?.instructions).toMatch(/^Use SP Page Builder/);
    expect(names(made?.id ?? "")).toHaveLength(3);
  });

  it("isn't offered one while there are no templates", async () => {
    renderApp("/projects");
    fireEvent.click(await screen.findByRole("button", { name: "New project" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New project" }));
    expect(dialog.queryByLabelText(/^Start from/)).toBeNull();
  });
});

describe("the templates on the Projects page", () => {
  it("say how to make the first one", async () => {
    renderApp("/projects");
    fireEvent.click(await screen.findByRole("button", { name: "Templates" }));
    expect(await screen.findByText("No templates yet")).toBeInTheDocument();
    // And back.
    fireEvent.click(screen.getByRole("button", { name: "Templates" }));
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeInTheDocument();
  });

  it("are searched, used, duplicated and deleted", async () => {
    const { location } = renderApp("/projects", {
      backend: {
        setup: (s) => {
          withTemplate(s);
          s.templates.push(template("t2", "Newsletter", { description: "", instructions: "" }));
        },
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Templates (2)" }));
    const list = await screen.findByRole("list", { name: "Templates" });
    expect(within(list).getByText("Instructions · 3 files")).toBeInTheDocument();
    expect(within(list).getByText("Empty")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Search templates" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "joomla" } });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Use PDF to Joomla" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    expect(await within(dialog).findByLabelText(/^Start from/)).toHaveDisplayValue("PDF to Joomla");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    await choose(screen.getByRole("button", { name: "Options for PDF to Joomla" }), "Duplicate");
    expect(
      await screen.findByRole("heading", { name: "PDF to Joomla (copy)" }),
    ).toBeInTheDocument();
    expect(location.pathname).toMatch(/^\/template\//);

    await choose(
      screen.getByRole("button", { name: "Options for PDF to Joomla (copy)" }),
      "Delete",
    );
    fireEvent.click(await screen.findByRole("button", { name: "Delete template" }));
    expect(await screen.findByRole("heading", { name: "Templates" })).toBeInTheDocument();
    expect(fakeState().templates.map((t) => t.id)).toEqual(["t1", "t2"]);
  });
});

describe("a template's page", () => {
  it("edits what the template holds, without folders and scheduled tasks", async () => {
    renderApp("/template/t1", { backend: { setup: withTemplate } });
    const instructions = await screen.findByRole("region", { name: "Instructions" });
    expect(screen.queryByRole("region", { name: "Scheduled" })).toBeNull();
    fireEvent.click(within(instructions).getByRole("button", { name: "Edit instructions" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Set instructions" }));
    fireEvent.change(dialog.getByLabelText("Project instructions"), {
      target: { value: "Use Helix." },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Save instructions" }));
    expect(await within(instructions).findByText("Use Helix.")).toBeInTheDocument();
    expect(fakeState().templates[0]?.instructions).toBe("Use Helix.");

    const context = screen.getByRole("region", { name: "Context" });
    expect(await within(context).findByText("3 files")).toBeInTheDocument();
    fireEvent.keyDown(within(context).getByRole("button", { name: "Add context" }), {
      key: "Enter",
    });
    expect(await screen.findByRole("menuitem", { name: "Upload files" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Link local folder" })).toBeNull();
  });

  it("says when there is no such template", async () => {
    renderApp("/template/gone");
    expect(await screen.findByText("Template not found")).toBeInTheDocument();
  });
});
