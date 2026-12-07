import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp } from "@/test/renderApp";
import { useUi } from "@/stores/ui";
import { fakeState } from "@/test/fakeBackend";
import { translate } from "@/i18n";
import { pageLabelKey, SETTINGS_PAGES } from "./sections";
import {
  DangerZone,
  NumberSetting,
  RadioRows,
  Segmented,
  SettingBlock,
  SettingRow,
  SettingsGroup,
  Toggle,
} from "./ui";

afterEach(() => vi.restoreAllMocks());

describe("settings rows (Phase 32b)", () => {
  it("a group is a named region; a row shows its name, its sentence, More and the control", () => {
    const onChange = vi.fn();
    render(
      <SettingsGroup title="Approvals" action={<button type="button">Refresh</button>}>
        <Toggle
          label="Ask before web search"
          hint="One short sentence."
          more="The longer explanation."
          checked={false}
          onChange={onChange}
        />
        <SettingRow
          label="Title model"
          description="Writes the titles."
          control={<select aria-label="Title model" />}
        >
          <p>Detail under the row</p>
        </SettingRow>
        <SettingBlock label="Always ask">
          <textarea aria-label="Tools that always ask" />
        </SettingBlock>
      </SettingsGroup>,
    );
    const group = screen.getByRole("region", { name: "Approvals" });
    expect(within(group).getByRole("heading", { level: 4, name: "Approvals" })).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: "Refresh" })).toBeInTheDocument();

    // The switch is named by the row's label and flips the value.
    const toggle = within(group).getByRole("switch", { name: "Ask before web search" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(within(group).getByText("One short sentence.")).toBeInTheDocument();
    // The longer text sits behind More (closed until opened).
    const more = within(group).getByText("The longer explanation.").closest("details");
    expect(more).not.toHaveAttribute("open");
    fireEvent.click(within(more as HTMLElement).getByText("More"));
    expect(more).toHaveAttribute("open");

    expect(within(group).getByRole("combobox", { name: "Title model" })).toBeInTheDocument();
    expect(within(group).getByText("Detail under the row")).toBeInTheDocument();
    expect(
      within(group).getByRole("textbox", { name: "Tools that always ask" }),
    ).toBeInTheDocument();
  });

  it("segmented buttons are a radio group that arrow keys move through", () => {
    function Picker() {
      const [value, setValue] = useState<"system" | "light" | "dark">("light");
      return (
        <Segmented
          label="Theme"
          iconOnly
          value={value}
          onChange={setValue}
          options={[
            { id: "system", label: "Match system", icon: <span>S</span> },
            { id: "light", label: "Light", icon: <span>L</span> },
            { id: "dark", label: "Dark", icon: <span>D</span> },
          ]}
        />
      );
    }
    render(<Picker />);
    const group = screen.getByRole("radiogroup", { name: "Theme" });
    const light = within(group).getByRole("radio", { name: "Light" });
    expect(light).toHaveAttribute("aria-checked", "true");
    // Icon-only buttons are still named, with the name as tooltip.
    expect(within(group).getByRole("radio", { name: "Dark" })).toHaveAttribute("title", "Dark");
    fireEvent.keyDown(light, { key: "ArrowRight" });
    expect(within(group).getByRole("radio", { name: "Dark" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(within(group).getByRole("radio", { name: "Match system" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.click(within(group).getByRole("radio", { name: "Light" }));
    expect(within(group).getByRole("radio", { name: "Light" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("radio rows name each choice; a number row saves clamped values", () => {
    const pick = vi.fn();
    const save = vi.fn();
    render(
      <SettingsGroup title="Limits">
        <RadioRows
          label="Workspace storage"
          value="volume"
          onChange={pick}
          options={[
            { id: "volume", label: "In Docker", hint: "Fast." },
            { id: "folder", label: "In a folder", hint: "Yours to open." },
          ]}
        />
        <NumberSetting label="CPUs" hint="Most cores." value={4} min={1} max={64} onChange={save} />
      </SettingsGroup>,
    );
    fireEvent.click(screen.getByRole("radio", { name: "In a folder" }));
    expect(pick).toHaveBeenCalledWith("folder");
    const cpus = screen.getByRole("spinbutton", { name: "CPUs" });
    fireEvent.change(cpus, { target: { value: "500" } });
    expect(screen.getByText(/Unsaved change/)).toBeInTheDocument();
    fireEvent.keyDown(cpus, { key: "Enter" });
    expect(save).toHaveBeenCalledWith(64);
  });

  it("the Danger zone is a named group of its own", () => {
    render(
      <DangerZone>
        <SettingRow label="Delete all data" control={<button type="button">Delete</button>} />
      </DangerZone>,
    );
    const zone = screen.getByRole("region", { name: "Danger zone" });
    expect(within(zone).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });
});

describe("every settings page in rows (Phase 32b)", () => {
  const pages = SETTINGS_PAGES.filter((p) => !p.href);

  // Smoke test: every page renders in both themes, under its title, with a row or block.
  const cases: Array<[string, "light" | "dark"]> = pages.flatMap((p) =>
    (["light", "dark"] as const).map((theme): [string, "light" | "dark"] => [p.id, theme]),
  );
  it.each(cases)("renders %s in the %s theme", async (id, theme) => {
    renderApp(`/settings/${id}`, { backend: { settings: { theme } } });
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe(theme));
    const page = SETTINGS_PAGES.find((p) => p.id === id);
    // The page's own title (the dialog's "Settings" title is a level-2 heading too).
    expect(
      within(dialog).getByRole("heading", { level: 2, name: translate("en", pageLabelKey(id)) }),
    ).toBeInTheDocument();
    // Every part of a page with several is on it: a heading, or (General, Appearance) a row
    // with the part's anchor.
    const parts = page && page.parts.length > 1 ? page.parts : [];
    for (const part of parts) {
      await waitFor(() => expect(dialog.querySelector(`#part-${part.id}`)).not.toBeNull());
    }
  });

  it("Appearance: theme as three icon buttons, chat font and tool steps as selects", async () => {
    renderApp("/settings/appearance", { backend: { settings: { toolSteps: "collapsed" } } });
    const theme = await screen.findByRole("radiogroup", { name: "Theme" });
    expect(
      within(theme)
        .getAllByRole("radio")
        .map((r) => r.getAttribute("aria-label")),
    ).toEqual(["Match system", "Light", "Dark"]);
    fireEvent.click(within(theme).getByRole("radio", { name: "Dark" }));
    expect(useUi.getState().theme).toBe("dark");

    const font = screen.getByRole("combobox", { name: "Chat font" });
    fireEvent.change(font, { target: { value: "sans" } });
    expect(useUi.getState().chatFont).toBe("sans");

    const steps = screen.getByRole("combobox", { name: "Show tool steps" });
    fireEvent.change(steps, { target: { value: "expanded" } });
    await waitFor(() => expect(fakeState().settings.appearance.toolSteps).toBe("expanded"));
    // One group of rows, no part headings.
    expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(0);
  });

  it("opening a part that is a row scrolls to the row and highlights it", async () => {
    const seen: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      seen.push(this.id);
    });
    renderApp("/settings/general/language");
    await waitFor(() => expect(seen).toContain("part-language"));
    const row = document.getElementById("part-language");
    expect(row).toHaveAttribute("data-flash");
  });

  it("puts the danger actions at the bottom of their pages", async () => {
    renderApp("/settings/data");
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    const zone = await within(dialog).findByRole("region", { name: "Danger zone" });
    expect(within(zone).getByRole("button", { name: "Delete all data…" })).toBeInTheDocument();
    // After every part (Your data, What leaves this computer).
    const privacy = dialog.querySelector("#part-privacy") as HTMLElement;
    expect(privacy.compareDocumentPosition(zone) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).getAllByRole("region").at(-1)).toBe(zone);

    fireEvent.click(within(dialog).getByRole("button", { name: "Developer" }));
    const python = await within(dialog).findByRole("button", { name: "Reset" });
    const devZone = within(dialog).getByRole("region", { name: "Danger zone" });
    expect(devZone).toContainElement(python);
    expect(within(dialog).getAllByRole("region").at(-1)).toBe(devZone);
  });
});
